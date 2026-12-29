/**
 * Moonbloc 3D Engine — Layered Procedural Hair & Strand Engine (V4)
 * - Eliminates heavy helmet/cap silhouette with tucked scalp tint + overlapping
 *   directional tapered hair ribbons, layered strands & soft volumetric curl tufts
 * - Per-strand vertex color shading (darker roots -> rich mid-shaft -> sunlit/highlight tips)
 *   supporting optional secondary highlight color & age-driven natural graying
 * - Supports 10 styles: none, short_straight, wavy, bangs, messy, long_straight,
 *   curly, afro, braids, dreadlocks
 * - Respects QualityProfile strand/tuft budgets for smooth Android rendering
 */

import * as THREE from 'three';
import {
  createHairRibbonGeometry,
  createVariableTube,
  extractSurfaceNetsSDF,
  mergeNormalizedGeometries,
  sdEllipsoid,
  smax,
  smin,
} from './GeometryEngine';
import type { MaterialEngine } from './MaterialEngine';
import { computeMorphologyProfile } from './MorphologyEngine';
import {
  DEFAULT_QUALITY_CONFIG,
  computeAdaptiveResolution,
  computeAdaptiveSegments,
  computeAdaptiveSmoothIterations,
  computeHairComplexity,
  type QualityConfig,
} from './QualityProfile';
import type { CharacterSpec } from './types';

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Deterministic smooth 3D pseudo-noise in [-1, 1] for organic tufted hair volume */
function hash3(ix: number, iy: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1;
}

function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const n000 = hash3(ix, iy, iz);
  const n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz);
  const n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1);
  const n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1);
  const n111 = hash3(ix + 1, iy + 1, iz + 1);

  const x00 = n000 + (n100 - n000) * ux;
  const x10 = n010 + (n110 - n010) * ux;
  const x01 = n001 + (n101 - n001) * ux;
  const x11 = n011 + (n111 - n011) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return y0 + (y1 - y0) * uz;
}

/** Multi-scale rounded curl tuft displacement (soft puffy clusters, zero spiky noise) */
function curlTuftField(x: number, y: number, z: number, freq: number): number {
  const c1 = Math.abs(noise3(x * freq, y * freq, z * freq));
  const c2 = Math.abs(noise3(x * freq * 2.1 + 3.7, y * freq * 2.1 - 1.9, z * freq * 2.1 + 5.1));
  return (1 - c1) * 0.65 + (1 - c2) * 0.35;
}

/**
 * Evaluates a natural human hairline boundary on the unit sphere centered at the skull:
 * (+Z = face front, +Y = crown up, -Z = nape/back)
 */
function isOnScalp(nx: number, ny: number, nz: number, recede = 0): boolean {
  if (ny > 0.5 + recede * 0.14) return true;
  if (nz > 0.14) {
    const templeDip = Math.abs(nx) > 0.42 ? -0.14 + recede * 0.18 : 0.0;
    const minY = 0.29 + (nz - 0.14) * 0.24 + templeDip + recede * 0.14;
    return ny > minY;
  }
  if (nz > -0.24) {
    return ny > 0.02 + Math.max(0, nz + 0.1) * 0.34;
  }
  return ny > -0.46;
}

/** Applies root-to-tip shading and per-strand highlight jitter as standard vertex colors (COLOR_0) */
function paintStrandVertexColors(
  geo: THREE.BufferGeometry,
  brightnessJitter: number,
  highlightBlend: number,
  rootDarkness = 0.66,
  tipLift = 1.18
): void {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute | undefined;
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  // Subtle warm sunlit or cool silver lift toward tips
  const tipTintR = 1.0 + highlightBlend * 0.16;
  const tipTintG = 1.0 + highlightBlend * 0.1;
  const tipTintB = 1.0 + highlightBlend * 0.02;

  for (let i = 0; i < count; i++) {
    const t = uv ? THREE.MathUtils.clamp(uv.getY(i), 0, 1) : 0.5;
    const grad = THREE.MathUtils.lerp(rootDarkness, tipLift, Math.pow(t, 0.78));
    const mid = grad * brightnessJitter;
    // Slight ridge highlight along ribbon center
    const uEdge = uv ? 1.0 - Math.abs(uv.getX(i) - 0.5) * 0.32 : 1.0;
    colors[i * 3] = THREE.MathUtils.clamp(mid * uEdge * tipTintR, 0.38, 1.32);
    colors[i * 3 + 1] = THREE.MathUtils.clamp(mid * uEdge * tipTintG, 0.38, 1.32);
    colors[i * 3 + 2] = THREE.MathUtils.clamp(mid * uEdge * tipTintB, 0.38, 1.32);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/** Compacts an indexed BufferGeometry so no orphaned vertices remain (zero degenerate normals) */
function compactIndexedGeometry(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute | undefined;
  const idx = geo.index;
  if (!idx) return geo;

  const remap = new Int32Array(pos.count);
  remap.fill(-1);
  const newPos: number[] = [];
  const newUv: number[] = [];
  const newIdx: number[] = [];

  for (let i = 0; i < idx.count; i++) {
    const oldI = idx.getX(i);
    let ni = remap[oldI];
    if (ni === -1) {
      ni = newPos.length / 3;
      remap[oldI] = ni;
      newPos.push(pos.getX(oldI), pos.getY(oldI), pos.getZ(oldI));
      if (uv) newUv.push(uv.getX(oldI), uv.getY(oldI));
    }
    newIdx.push(ni);
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(newPos, 3));
  if (uv) out.setAttribute('uv', new THREE.Float32BufferAttribute(newUv, 2));
  out.setIndex(newIdx);
  out.computeVertexNormals();
  geo.dispose();
  return out;
}

/** Builds a tight contoured scalp tint cap strictly tucked UNDER layered hair roots */
function buildHairlineCap(
  headW: number,
  headH: number,
  headD: number,
  mat: THREE.Material,
  quality: QualityConfig,
  recede = 0
): THREE.Mesh {
  const rx = headW * 0.492;
  const ry = headH * 0.425;
  const rz = headD * 0.498;

  const wSegs = computeAdaptiveSegments(24, 'secondary', quality, 12);
  const hSegs = computeAdaptiveSegments(16, 'secondary', quality, 8);
  let geo: THREE.BufferGeometry = new THREE.SphereGeometry(1, wSegs, hSegs);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const idx = geo.index!;
  const keepIndices: number[] = [];

  const triCount = idx.count / 3;
  for (let t = 0; t < triCount; t++) {
    const a = idx.getX(t * 3);
    const b = idx.getX(t * 3 + 1);
    const c = idx.getX(t * 3 + 2);
    const mx = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3;
    const my = (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3;
    const mz = (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3;
    const len = Math.hypot(mx, my, mz) || 1;
    if (isOnScalp(mx / len, my / len, mz / len, recede)) {
      keepIndices.push(a, b, c);
    }
  }
  geo.setIndex(keepIndices);
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(i, pos.getX(i) * rx, pos.getY(i) * ry, pos.getZ(i) * rz);
  }
  pos.needsUpdate = true;
  geo = compactIndexedGeometry(geo);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'HairScalpCap';
  mesh.position.set(0, headH * 0.578, -headD * 0.048);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Projects a normalized scalp direction to a position on the sculpted skull surface */
function scalpPoint(
  nx: number, ny: number, nz: number,
  headW: number, headH: number, headD: number,
  inset = 0.99
): THREE.Vector3 {
  return new THREE.Vector3(
    nx * headW * 0.5 * inset,
    headH * 0.578 + ny * headH * 0.43 * inset,
    -headD * 0.048 + nz * headD * 0.5 * inset
  );
}

/** Soft volumetric pillowed curl tuft (zero metallic wire springs!) */
function buildSoftCurlTuftGeometry(
  height: number,
  baseRadius: number,
  bendAmp: number,
  phase: number,
  quality: QualityConfig
): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const steps = computeAdaptiveSegments(6, 'hair', quality, 4);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = Math.sin(t * Math.PI * 1.45 + phase) * bendAmp * (0.35 + t * 0.65);
    const z = Math.cos(t * Math.PI * 1.25 + phase * 0.7) * bendAmp * 0.72 * t;
    pts.push(new THREE.Vector3(x, t * height, z));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const tubularSegs = computeAdaptiveSegments(7, 'hair', quality, 4);
  const radialSegs = computeAdaptiveSegments(6, 'hair', quality, 4);
  return createVariableTube(
    curve,
    tubularSegs,
    radialSegs,
    (t) => {
      const env = Math.sin(Math.pow(t, 0.85) * Math.PI);
      return Math.max(baseRadius * 0.34, baseRadius * (0.48 + env * 0.68));
    },
    true
  );
}

/** Builds a subtle tucked SDF hair under-volume so zero bald gaps appear between layered strands */
function buildSculptedCrownVolume(
  headW: number,
  headH: number,
  headD: number,
  opts: {
    inflateX: number;
    inflateY: number;
    inflateZ: number;
    centerYOffset: number;
    centerZOffset: number;
    tuftAmp: number;
    tuftFreq: number;
    baseResolution: [number, number, number];
    complexity: number;
    quality: QualityConfig;
    smoothIterations: number;
    recede?: number;
  }
): THREE.BufferGeometry {
  const cy = headH * (0.635 + opts.centerYOffset);
  const cz = -headD * (0.088 + opts.centerZOffset);
  const rx = headW * 0.495 * opts.inflateX;
  const ry = headH * 0.422 * opts.inflateY;
  const rz = headD * 0.505 * opts.inflateZ;
  const rec = opts.recede ?? 0;

  const faceClear = (x: number, y: number, z: number) =>
    sdEllipsoid(x, y, z, 0, headH * 0.42, headD * 0.29, headW * 0.46, headH * 0.32, headD * 0.41);

  const earClear = (x: number, y: number, z: number) =>
    sdEllipsoid(Math.abs(x), y, z, headW * 0.54, headH * 0.44, -headD * 0.04, headW * 0.145, headH * 0.15, headD * 0.17);

  const sdf = (x: number, y: number, z: number): number => {
    const main = sdEllipsoid(x, y, z, 0, cy, cz, rx, ry, rz);
    const back = sdEllipsoid(x, y, z, 0, cy - headH * 0.15, cz - headD * 0.12, rx * 0.86, ry * 0.68, rz * 0.8);
    let d = smin(main, back, headW * 0.15);

    if (opts.tuftAmp > 0) {
      const tuft = curlTuftField(x / headW, y / headH, z / headD, opts.tuftFreq);
      const frontFade = z > headD * 0.2 ? 0.55 : 1.0;
      d -= (tuft - 0.35) * opts.tuftAmp * 1.45 * frontFade;
    }

    d = smax(d, -faceClear(x, y, z), headW * 0.072);
    const frontHairlineY = headH * (0.66 + rec * 0.055 + Math.max(0, (z - headD * 0.08) / headD) * 0.13 - Math.abs(x / headW) * 0.13);
    if (z > headD * 0.04) {
      d = smax(d, frontHairlineY - y, headW * 0.052);
    } else {
      const napeY = headH * (0.31 + Math.abs(x / headW) * 0.12);
      d = smax(d, napeY - y, headW * 0.062);
    }
    d = smax(d, -earClear(x, y, z), headW * 0.055);
    return d;
  };

  const pad = Math.max(rx, ry, rz) * 0.26 + opts.tuftAmp * 2.2;
  const minPt: [number, number, number] = [-(rx + pad), Math.max(headH * 0.18, cy - ry - pad), cz - rz - pad];
  const maxPt: [number, number, number] = [rx + pad, cy + ry + pad, cz + rz + pad];
  const adaptiveRes = computeAdaptiveResolution({
    boundsSize: [maxPt[0] - minPt[0], maxPt[1] - minPt[1], maxPt[2] - minPt[2]],
    baseResolution: opts.baseResolution,
    complexity: opts.complexity,
    region: 'hair',
    config: opts.quality,
    minAxis: 14,
    maxAxis: 48,
    aspectBlend: 0.28,
  });
  return extractSurfaceNetsSDF(sdf, {
    min: minPt,
    max: maxPt,
    resolution: adaptiveRes,
    mirrorX: false,
    smoothIterations: computeAdaptiveSmoothIterations(opts.smoothIterations, opts.quality),
    uvMode: 'spherical',
  });
}

/** Generates a full procedural layered hair group anchored to the Head bone */
export function buildHairGroup(
  spec: CharacterSpec,
  headW: number,
  headH: number,
  headD: number,
  matEngine: MaterialEngine,
  quality: QualityConfig = DEFAULT_QUALITY_CONFIG
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'HairGroup';
  const h = spec.hair;
  if (h.style === 'none') return group;

  const morph = computeMorphologyProfile(spec);
  // Subtle natural receding hairline for older adults
  const recede = morph.age > 50 ? THREE.MathUtils.clamp((morph.age - 50) / 55, 0, 0.65) * (morph.gender === 'male' ? 1.0 : 0.25) : 0;

  // Natural hair base color blended gently with optional secondaryColor or graying on elders
  const baseCol = new THREE.Color(h.color);
  if (h.secondaryColor && h.secondaryColor !== h.color) {
    baseCol.lerp(new THREE.Color(h.secondaryColor), 0.14);
  }
  const hasLightHair = (baseCol.r + baseCol.g + baseCol.b) > 1.3;
  // Blend graying only if user chose a dark/medium hair on an elder (preserve explicit white/silver)
  const grayMix = !hasLightHair ? morph.naturalGraying * 0.45 : 0;
  if (grayMix > 0.02) {
    baseCol.lerp(new THREE.Color('#c8cbd0'), grayMix);
  }
  const mainHex = `#${baseCol.getHexString()}`;

  const isCoily = h.style === 'afro' || h.style === 'curly';
  const primaryMat = matEngine.createMaterial('hair', mainHex, {
    roughness: isCoily ? 0.84 : 0.62,
    metalness: 0.0,
    clearcoat: 0.0,
    normalScale: isCoily ? 0.28 : 0.36,
    sheen: isCoily ? 0.3 : 0.46,
    sheenRoughness: isCoily ? 0.84 : 0.72,
    envMapIntensity: 0.38,
    textureSize: quality.textureSize,
    vertexColors: true,
  });

  const deepColor = baseCol.clone().multiplyScalar(0.68);
  const rootMat = matEngine.createMaterial('hair', `#${deepColor.getHexString()}`, {
    roughness: 0.92,
    metalness: 0.0,
    clearcoat: 0.0,
    normalScale: 0.22,
    sheen: 0.18,
    sheenRoughness: 0.9,
    envMapIntensity: 0.22,
    textureSize: quality.textureSize,
  });

  const vol = h.volume;
  const len = h.length;
  const dens = h.density;
  const curlScale = h.curlSize;
  const hairComplexity = computeHairComplexity(h.style, vol, dens, len, curlScale);
  const tuftScale = quality.hairTuftScale;

  const rand = makeRng(
    h.style.length * 211 + Math.round(dens * 120) + Math.round(curlScale * 63) + Math.round(vol * 41)
  );

  // Subtle tucked scalp root tint (no thick bulging helmet cap!)
  group.add(buildHairlineCap(headW, headH, headD, rootMat, quality, recede));

  const sampleScalpDirs = (targetCount: number, jitter = 0.09): THREE.Vector3[] => {
    const dirs: THREE.Vector3[] = [];
    const total = Math.round(targetCount * 2.2);
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < total; i++) {
      const y = 1 - (i / Math.max(1, total - 1)) * 1.72;
      if (y < -0.56) continue;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = golden * i;
      const v = new THREE.Vector3(
        Math.cos(theta) * r + (rand() - 0.5) * jitter,
        y + (rand() - 0.5) * jitter,
        Math.sin(theta) * r + (rand() - 0.5) * jitter
      ).normalize();
      if (isOnScalp(v.x, v.y, v.z, recede)) {
        dirs.push(v);
        if (dirs.length >= targetCount) break;
      }
    }
    return dirs;
  };

  /** Helper: build overlapping layered flowing ribbons across the skull with per-strand shading */
  const buildLayeredFlowStrands = (opts: {
    name: string;
    count: number;
    segs: number;
    widthBase: number;
    thickBase: number;
    waveAmp: number;
    waveFreq: number;
    dropMul: number;
    flareMul: number;
    spreadStart?: number;
    withFringe?: boolean;
    rootTwist?: number;
    taperTip?: number;
  }) => {
    const lockGeos: THREE.BufferGeometry[] = [];
    const count = opts.count;
    for (let i = 0; i < count; i++) {
      const tier = i % 3; // 3 overlapping depth tiers break up flat card look
      const side = i % 2 === 0 ? 1 : -1;
      const u = Math.floor(i / 2) / Math.max(1, Math.floor(count / 2) - 1);
      const startAng = opts.spreadStart ?? 0.2;
      const ang = THREE.MathUtils.lerp(startAng, 0.99, u) * Math.PI * side;
      const sx = Math.sin(ang);
      const cz = Math.cos(ang);
      const layer = tier * 0.022 + (rand() - 0.5) * 0.012;
      const drop = headH * opts.dropMul * (0.86 + 0.34 * Math.sin(u * Math.PI)) * len * (0.84 + rand() * 0.26);
      const phase = rand() * Math.PI * 2;

      const p0 = scalpPoint(sx * 0.18, 0.985, cz * 0.18, headW, headH, headD, 1.04 + tier * 0.012);
      const p1 = scalpPoint(sx * 0.88, 0.66, cz * 0.88, headW, headH, headD, 1.095 + layer);
      const p2 = scalpPoint(sx * 0.99, 0.12, cz * 0.99, headW, headH, headD, 1.145 + layer);
      const p3 = new THREE.Vector3(
        sx * headW * (opts.flareMul * vol + layer + (rand() - 0.5) * 0.06) + Math.sin(phase) * opts.waveAmp,
        headH * 0.62 - drop * 0.54,
        -headD * 0.15 + cz * headD * 0.56 + Math.cos(phase) * opts.waveAmp * 0.5
      );
      const p4 = new THREE.Vector3(
        sx * headW * (opts.flareMul * 0.94 + (rand() - 0.5) * 0.16) + Math.sin(phase + opts.waveFreq) * opts.waveAmp * 1.4,
        headH * 0.78 - drop,
        -headD * 0.18 + cz * headD * 0.53 + Math.cos(phase + opts.waveFreq) * opts.waveAmp * 0.6
      );

      const g = createHairRibbonGeometry(
        new THREE.CatmullRomCurve3([p0, p1, p2, p3, p4]),
        opts.segs,
        opts.widthBase * (0.86 + rand() * 0.46),
        opts.thickBase * (0.95 + rand() * 0.3),
        (rand() - 0.5) * (opts.rootTwist ?? 0.24),
        opts.taperTip ?? 0.12
      );
      paintStrandVertexColors(g, 0.88 + rand() * 0.26, 0.25 + rand() * 0.6, 0.64, 1.18 + tier * 0.04);
      lockGeos.push(g);
    }

    // Extra dense occipital/rear crown ribbon fill so the back view shows zero bald dome
    const backFillCount = Math.max(18, Math.round(count * 0.34));
    for (let i = 0; i < backFillCount; i++) {
      const u = i / Math.max(1, backFillCount - 1);
      const ang = THREE.MathUtils.lerp(Math.PI * 0.56, Math.PI * 1.44, u);
      const sx = Math.sin(ang);
      const cz = Math.cos(ang);
      const tier = i % 2;
      const drop = headH * opts.dropMul * (0.92 + rand() * 0.2) * len;
      const phase = rand() * Math.PI * 2;
      const p0 = scalpPoint(sx * 0.16, 0.985, -0.08 + cz * 0.18, headW, headH, headD, 1.05 + tier * 0.014);
      const p1 = scalpPoint(sx * 0.85, 0.68, cz * 0.92, headW, headH, headD, 1.115 + tier * 0.02);
      const p2 = scalpPoint(sx * 0.96, 0.16, cz * 0.98, headW, headH, headD, 1.16 + tier * 0.02);
      const p3 = new THREE.Vector3(
        sx * headW * (opts.flareMul * vol * 0.92) + Math.sin(phase) * opts.waveAmp * 0.9,
        headH * 0.62 - drop * 0.52,
        -headD * 0.14 + cz * headD * 0.58 + Math.cos(phase) * opts.waveAmp * 0.4
      );
      const p4 = new THREE.Vector3(
        sx * headW * (opts.flareMul * 0.88 + (rand() - 0.5) * 0.1) + Math.sin(phase + opts.waveFreq) * opts.waveAmp * 1.25,
        headH * 0.78 - drop,
        -headD * 0.17 + cz * headD * 0.55 + Math.cos(phase + opts.waveFreq) * opts.waveAmp * 0.5
      );
      const bg = createHairRibbonGeometry(
        new THREE.CatmullRomCurve3([p0, p1, p2, p3, p4]),
        opts.segs,
        opts.widthBase * (1.05 + rand() * 0.35),
        opts.thickBase * 1.05,
        (rand() - 0.5) * 0.18,
        opts.taperTip ?? 0.12
      );
      paintStrandVertexColors(bg, 0.84 + rand() * 0.24, 0.22 + rand() * 0.55, 0.62, 1.15);
      lockGeos.push(bg);
    }

    // Optional soft tapered forehead-framing bangs / fringe
    if (opts.withFringe) {
      const fCount = Math.max(14, Math.round(30 * dens * tuftScale));
      const fSegs = computeAdaptiveSegments(9, 'hair', quality, 6, hairComplexity);
      for (let i = 0; i < fCount; i++) {
        const u = (i / Math.max(1, fCount - 1)) * 2 - 1;
        const xSpread = u * headW * 0.38;
        const sideLift = Math.abs(u) * headH * 0.055;
        const layer = (i % 2) * headD * 0.018;
        const sway = (rand() - 0.5) * headW * 0.032 + u * headW * 0.035;
        const p0 = new THREE.Vector3(xSpread * 0.55, headH * 0.94, headD * 0.08 + layer * 0.4);
        const p1 = new THREE.Vector3(xSpread * 0.86, headH * 0.78, headD * 0.35 + layer);
        const p2 = new THREE.Vector3(
          xSpread * 0.94 + sway * 0.5,
          headH * (0.625 + sideLift * 0.4 - (1 - Math.abs(u)) * 0.035),
          headD * (0.435 + layer)
        );
        const p3 = new THREE.Vector3(
          xSpread + sway,
          headH * (0.565 + sideLift - (rand() * 0.04)),
          headD * (0.42 + layer * 0.8)
        );
        const fg = createHairRibbonGeometry(
          new THREE.CatmullRomCurve3([p0, p1, p2, p3]),
          fSegs,
          headW * (0.048 + rand() * 0.02),
          headW * 0.014,
          (rand() - 0.5) * 0.14,
          0.08
        );
        paintStrandVertexColors(fg, 0.9 + rand() * 0.24, 0.35 + rand() * 0.5, 0.68, 1.2);
        lockGeos.push(fg);
      }
    }

    const merged = mergeNormalizedGeometries(lockGeos);
    lockGeos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, primaryMat);
    mesh.name = opts.name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  if (h.style === 'afro') {
    const crownScale = 1.0 + (vol - 0.5) * 0.3;
    const crownGeo = buildSculptedCrownVolume(headW, headH, headD, {
      inflateX: 1.15 * crownScale,
      inflateY: 1.14 * crownScale * (0.94 + len * 0.14),
      inflateZ: 1.14 * crownScale,
      centerYOffset: 0.075,
      centerZOffset: 0.04,
      tuftAmp: headW * 0.105 * (0.85 + curlScale * 0.3),
      tuftFreq: 3.5 / Math.max(0.65, curlScale * 0.85),
      baseResolution: [28, 26, 26],
      complexity: hairComplexity,
      quality,
      smoothIterations: 1,
      recede,
    });
    const crownMesh = new THREE.Mesh(crownGeo, rootMat);
    crownMesh.name = 'HairAfroCrownVolume';
    crownMesh.castShadow = true;
    crownMesh.receiveShadow = true;
    group.add(crownMesh);

    const tuftCount = Math.max(56, Math.round(190 * dens * tuftScale));
    const dirs = sampleScalpDirs(tuftCount, 0.18);
    const tuftGeoA = buildSoftCurlTuftGeometry(
      headH * 0.135 * (0.78 + vol * 0.25),
      headW * 0.066 * (0.85 + curlScale * 0.22),
      headW * 0.026 * curlScale,
      0.2,
      quality
    );
    const tuftGeoB = buildSoftCurlTuftGeometry(
      headH * 0.115 * (0.75 + vol * 0.22),
      headW * 0.07 * (0.82 + curlScale * 0.22),
      headW * 0.029 * curlScale,
      2.1,
      quality
    );
    paintStrandVertexColors(tuftGeoA, 1.0, 0.35, 0.72, 1.16);
    paintStrandVertexColors(tuftGeoB, 0.92, 0.2, 0.68, 1.1);

    const countA = Math.ceil(dirs.length * 0.58);
    const countB = dirs.length - countA;
    const meshA = new THREE.InstancedMesh(tuftGeoA, primaryMat, countA);
    const meshB = new THREE.InstancedMesh(tuftGeoB, primaryMat, countB);
    meshA.name = 'HairAfroSoftTuftsOuter';
    meshB.name = 'HairAfroSoftTuftsInner';
    meshA.castShadow = true;
    meshA.receiveShadow = true;
    meshB.castShadow = true;

    const up = new THREE.Vector3(0, 1, 0);
    const q = new THREE.Quaternion();
    const qSpin = new THREE.Quaternion();
    const dummy = new THREE.Object3D();
    const center = new THREE.Vector3(0, headH * 0.72, -headD * 0.125);
    const gravity = new THREE.Vector3(0, -0.2, -0.08);
    const instColor = new THREE.Color();

    let ia = 0;
    let ib = 0;
    for (let i = 0; i < dirs.length; i++) {
      const n = dirs[i];
      const rx = headW * 0.495 * 1.15 * crownScale;
      const ry = headH * 0.422 * 1.12 * crownScale;
      const rz = headD * 0.505 * 1.12 * crownScale;
      const pos = new THREE.Vector3(
        center.x + n.x * rx * (0.88 + rand() * 0.12),
        center.y + n.y * ry * (0.88 + rand() * 0.12),
        center.z + n.z * rz * (0.88 + rand() * 0.12)
      );
      if (pos.z > headD * 0.13 && pos.y < headH * 0.76) continue;
      if (pos.y < headH * 0.34) continue;

      const outDir = n.clone().addScaledVector(gravity, 1 - Math.max(0, n.y)).normalize();
      q.setFromUnitVectors(up, outDir);
      qSpin.setFromAxisAngle(outDir, rand() * Math.PI * 2);
      q.premultiply(qSpin);

      dummy.position.copy(pos);
      dummy.quaternion.copy(q);
      dummy.scale.set(0.84 + rand() * 0.54, 0.68 + rand() * 0.44, 0.84 + rand() * 0.54);
      dummy.updateMatrix();
      const tone = 0.86 + rand() * 0.28;
      instColor.setRGB(tone, tone * 0.98, tone * 0.95);

      if (i % 2 === 0 && ia < countA) {
        meshA.setMatrixAt(ia, dummy.matrix);
        meshA.setColorAt(ia++, instColor);
      } else if (ib < countB) {
        meshB.setMatrixAt(ib, dummy.matrix);
        meshB.setColorAt(ib++, instColor);
      }
    }
    meshA.count = ia;
    meshB.count = ib;
    meshA.instanceMatrix.needsUpdate = true;
    meshB.instanceMatrix.needsUpdate = true;
    if (meshA.instanceColor) meshA.instanceColor.needsUpdate = true;
    if (meshB.instanceColor) meshB.instanceColor.needsUpdate = true;
    meshA.computeBoundingSphere();
    meshB.computeBoundingSphere();
    group.add(meshA, meshB);
  } else if (h.style === 'curly') {
    const crownGeo = buildSculptedCrownVolume(headW, headH, headD, {
      inflateX: 1.04 + vol * 0.06,
      inflateY: 1.04 + vol * 0.06,
      inflateZ: 1.04 + vol * 0.06,
      centerYOffset: 0.03,
      centerZOffset: 0.04,
      tuftAmp: headW * 0.035,
      tuftFreq: 3.6,
      baseResolution: [24, 22, 22],
      complexity: hairComplexity,
      quality,
      smoothIterations: 2,
      recede,
    });
    const crownMesh = new THREE.Mesh(crownGeo, rootMat);
    crownMesh.name = 'HairCurlyCrownBase';
    crownMesh.castShadow = true;
    crownMesh.receiveShadow = true;
    group.add(crownMesh);

    const dirs = sampleScalpDirs(Math.max(54, Math.round(145 * dens * tuftScale)), 0.13);
    const curlySegs = computeAdaptiveSegments(11, 'hair', quality, 6, hairComplexity);
    const lockGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < dirs.length; i++) {
      const n = dirs[i];
      const p0 = scalpPoint(n.x, n.y, n.z, headW, headH, headD, 1.0);
      const isFront = n.z > 0.35;
      const lockLen = headH * (isFront ? 0.25 : 0.44 + (1 - n.y) * 0.2) * len * (0.76 + rand() * 0.44);
      const pts: THREE.Vector3[] = [];
      const phase = rand() * Math.PI * 2;
      const waves = 1.55 + rand() * 0.95;
      const waveAmp = headW * 0.036 * curlScale * (0.75 + rand() * 0.45);
      const sideAxis = new THREE.Vector3(-n.z, 0, n.x).normalize();
      if (sideAxis.lengthSq() < 0.01) sideAxis.set(1, 0, 0);
      for (let k = 0; k <= 7; k++) {
        const t = k / 7;
        const drop = t * lockLen;
        const flare = Math.sin(t * Math.PI * 0.85) * headW * 0.078 * vol;
        const sWave = Math.sin(phase + t * waves * Math.PI * 2) * waveAmp * (0.3 + t * 0.7);
        const bounce = Math.cos(phase + t * waves * Math.PI * 2) * waveAmp * 0.44 * t;
        pts.push(
          new THREE.Vector3(
            p0.x + n.x * (flare + bounce) + sideAxis.x * sWave,
            p0.y + n.y * headH * 0.055 * vol * (1 - t) - drop,
            p0.z + n.z * (flare + bounce) + sideAxis.z * sWave
          )
        );
      }
      const g = createHairRibbonGeometry(
        new THREE.CatmullRomCurve3(pts),
        curlySegs,
        headW * (0.044 + rand() * 0.022) * Math.max(0.8, curlScale * 0.85),
        headW * 0.018,
        (rand() - 0.5) * 0.3,
        0.14
      );
      paintStrandVertexColors(g, 0.86 + rand() * 0.28, 0.3 + rand() * 0.55, 0.62, 1.2);
      lockGeos.push(g);
    }
    const merged = mergeNormalizedGeometries(lockGeos);
    lockGeos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, primaryMat);
    mesh.name = 'HairCurlySoftLocks';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  } else if (h.style === 'wavy') {
    const crownGeo = buildSculptedCrownVolume(headW, headH, headD, {
      inflateX: 0.985 + vol * 0.015,
      inflateY: 0.985 + vol * 0.015,
      inflateZ: 0.985 + vol * 0.015,
      centerYOffset: 0.0,
      centerZOffset: 0.018,
      tuftAmp: headW * 0.014,
      tuftFreq: 3.4,
      baseResolution: [22, 20, 20],
      complexity: hairComplexity,
      quality,
      smoothIterations: 2,
      recede,
    });
    const crownMesh = new THREE.Mesh(crownGeo, rootMat);
    crownMesh.name = 'HairWavyCrownBase';
    crownMesh.castShadow = true;
    group.add(crownMesh);

    const count = Math.max(48, Math.round(118 * dens * tuftScale));
    const wavySegs = computeAdaptiveSegments(15, 'hair', quality, 9, hairComplexity);
    buildLayeredFlowStrands({
      name: 'HairWavyLayeredStrands',
      count,
      segs: wavySegs,
      widthBase: headW * 0.072,
      thickBase: headW * 0.019,
      waveAmp: headW * 0.056 * curlScale,
      waveFreq: 2.2,
      dropMul: 1.18,
      flareMul: 0.64,
      spreadStart: 0.24,
      withFringe: false,
      rootTwist: 0.34,
      taperTip: 0.12,
    });
  } else if (h.style === 'bangs') {
    const crownGeo = buildSculptedCrownVolume(headW, headH, headD, {
      inflateX: 0.985 + vol * 0.015,
      inflateY: 0.985 + vol * 0.015,
      inflateZ: 0.985 + vol * 0.015,
      centerYOffset: 0.0,
      centerZOffset: 0.018,
      tuftAmp: headW * 0.012,
      tuftFreq: 4.0,
      baseResolution: [22, 20, 20],
      complexity: hairComplexity,
      quality,
      smoothIterations: 2,
      recede: 0,
    });
    const crownMesh = new THREE.Mesh(crownGeo, rootMat);
    crownMesh.name = 'HairBangsCrownBase';
    crownMesh.castShadow = true;
    group.add(crownMesh);

    const count = Math.max(42, Math.round(98 * dens * tuftScale));
    const segs = computeAdaptiveSegments(14, 'hair', quality, 8, hairComplexity);
    buildLayeredFlowStrands({
      name: 'HairBangsLayeredStrands',
      count,
      segs,
      widthBase: headW * 0.062,
      thickBase: headW * 0.016,
      waveAmp: headW * 0.022,
      waveFreq: 1.2,
      dropMul: 1.12,
      flareMul: 0.6,
      spreadStart: 0.22,
      withFringe: true,
      rootTwist: 0.16,
      taperTip: 0.08,
    });
  } else if (h.style === 'messy' || h.style === 'short_straight') {
    const isMessy = h.style === 'messy';
    // Much trimmer under-volume so silhouette is defined by layered strands, NEVER a helmet!
    const crownGeo = buildSculptedCrownVolume(headW, headH, headD, {
      inflateX: 0.985 + vol * (isMessy ? 0.018 : 0.012),
      inflateY: 0.985 + vol * (isMessy ? 0.018 : 0.012),
      inflateZ: 0.985 + vol * (isMessy ? 0.018 : 0.012),
      centerYOffset: -0.02,
      centerZOffset: 0.014,
      tuftAmp: headW * (isMessy ? 0.016 : 0.01),
      tuftFreq: isMessy ? 4.2 : 4.8,
      baseResolution: [22, 20, 20],
      complexity: hairComplexity,
      quality,
      smoothIterations: 2,
      recede,
    });
    const crownMesh = new THREE.Mesh(crownGeo, rootMat);
    crownMesh.name = isMessy ? 'HairMessyCrownBase' : 'HairShortCrownBase';
    crownMesh.castShadow = true;
    group.add(crownMesh);

    const strandCount = Math.max(70, Math.round((isMessy ? 195 : 175) * dens * tuftScale));
    const dirs = sampleScalpDirs(strandCount, isMessy ? 0.14 : 0.08);
    const shortSegs = computeAdaptiveSegments(9, 'hair', quality, 5, hairComplexity);
    const lockGeos: THREE.BufferGeometry[] = [];
    const sweepAxis = new THREE.Vector3(isMessy ? 0.42 : 0.28, isMessy ? 0.18 : 0.08, -0.9).normalize();

    for (let i = 0; i < dirs.length; i++) {
      const n = dirs[i];
      if (n.z > 0.65 && n.y < 0.36) continue;
      const p0 = scalpPoint(n.x, n.y, n.z, headW, headH, headD, 0.995);
      const isCrown = n.y > 0.42;
      const jitterDir = isMessy
        ? new THREE.Vector3((rand() - 0.5) * 0.62, (rand() - 0.3) * 0.35, (rand() - 0.5) * 0.5)
        : new THREE.Vector3((rand() - 0.5) * 0.16, 0, (rand() - 0.5) * 0.12);
      const desired = (isCrown ? sweepAxis.clone() : new THREE.Vector3(n.x * 0.14, -0.94, n.z * 0.14))
        .add(jitterDir)
        .normalize();
      const tangent = desired.clone().addScaledVector(n, -desired.dot(n)).normalize();
      if (tangent.lengthSq() < 0.01) tangent.set(0, 0, -1);

      const length = headH * (isCrown ? (isMessy ? 0.25 : 0.22) : 0.17) * Math.min(1.25, len) * (0.78 + rand() * 0.42);
      const lift = headW * (isMessy ? 0.044 + rand() * 0.026 : 0.02 + rand() * 0.01) * vol;
      const p1 = p0.clone().addScaledVector(n, lift * 0.85).addScaledVector(tangent, length * 0.46);
      const n2 = p1.clone().sub(new THREE.Vector3(0, headH * 0.56, -headD * 0.05)).normalize();
      const tangent2 = tangent.clone().addScaledVector(n2, -tangent.dot(n2)).normalize();
      const p2 = p1.clone().addScaledVector(n2, isMessy ? lift * 0.28 : 0.004).addScaledVector(tangent2, length * 0.54);

      const g = createHairRibbonGeometry(
        new THREE.CatmullRomCurve3([p0, p1, p2]),
        shortSegs,
        headW * (isMessy ? 0.044 : 0.05) * (0.78 + rand() * 0.42),
        headW * 0.015,
        (rand() - 0.5) * (isMessy ? 0.3 : 0.12),
        isMessy ? 0.08 : 0.14
      );
      paintStrandVertexColors(g, 0.86 + rand() * 0.3, 0.3 + rand() * 0.55, 0.62, isMessy ? 1.24 : 1.18);
      lockGeos.push(g);
    }

    // Subtle wispy textured forehead fringe tufts on short/messy cuts
    const frontCount = Math.max(10, Math.round((isMessy ? 24 : 18) * dens * tuftScale));
    for (let i = 0; i < frontCount; i++) {
      const u = (i / Math.max(1, frontCount - 1)) * 2 - 1;
      const fx = u * headW * 0.36;
      const sideSweep = (isMessy ? 0.04 : 0.065) * headW;
      const p0 = new THREE.Vector3(fx * 0.72, headH * (0.9 + recede * 0.04), headD * 0.14);
      const p1 = new THREE.Vector3(fx * 0.88 + sideSweep * 0.4, headH * (0.81 + recede * 0.04), headD * 0.33);
      const p2 = new THREE.Vector3(
        fx + sideSweep + (rand() - 0.5) * headW * 0.04,
        headH * (isMessy ? 0.67 : 0.71) + Math.abs(u) * headH * 0.025,
        headD * (isMessy ? 0.425 : 0.4)
      );
      const fg = createHairRibbonGeometry(
        new THREE.CatmullRomCurve3([p0, p1, p2]),
        shortSegs,
        headW * (0.04 + rand() * 0.018),
        headW * 0.012,
        (rand() - 0.5) * 0.15,
        0.08
      );
      paintStrandVertexColors(fg, 0.88 + rand() * 0.28, 0.36 + rand() * 0.5, 0.66, 1.22);
      lockGeos.push(fg);
    }

    const merged = mergeNormalizedGeometries(lockGeos);
    lockGeos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, primaryMat);
    mesh.name = isMessy ? 'HairMessyLayeredStrands' : 'HairShortLayeredRibbons';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  } else if (h.style === 'long_straight') {
    const crownGeo = buildSculptedCrownVolume(headW, headH, headD, {
      inflateX: 0.985 + vol * 0.015,
      inflateY: 0.985 + vol * 0.015,
      inflateZ: 0.985 + vol * 0.015,
      centerYOffset: 0.0,
      centerZOffset: 0.018,
      tuftAmp: headW * 0.01,
      tuftFreq: 3.8,
      baseResolution: [22, 20, 20],
      complexity: hairComplexity,
      quality,
      smoothIterations: 2,
      recede: recede * 0.5,
    });
    const crownMesh = new THREE.Mesh(crownGeo, rootMat);
    crownMesh.name = 'HairLongCrownBase';
    crownMesh.castShadow = true;
    group.add(crownMesh);

    const count = Math.max(48, Math.round(120 * dens * tuftScale));
    const longSegs = computeAdaptiveSegments(15, 'hair', quality, 9, hairComplexity);
    buildLayeredFlowStrands({
      name: 'HairLongLayeredRibbons',
      count,
      segs: longSegs,
      widthBase: headW * 0.072,
      thickBase: headW * 0.017,
      waveAmp: headW * 0.012,
      waveFreq: 1.0,
      dropMul: 1.32,
      flareMul: 0.62,
      spreadStart: 0.24,
      withFringe: false,
      rootTwist: 0.2,
      taperTip: 0.12,
    });
  } else if (h.style === 'braids' || h.style === 'dreadlocks') {
    const isBraid = h.style === 'braids';
    const crownGeo = buildSculptedCrownVolume(headW, headH, headD, {
      inflateX: 0.972,
      inflateY: 0.972,
      inflateZ: 0.972,
      centerYOffset: -0.045,
      centerZOffset: 0.008,
      tuftAmp: headW * 0.01,
      tuftFreq: 5.5,
      baseResolution: [22, 20, 20],
      complexity: hairComplexity,
      quality,
      smoothIterations: 2,
      recede,
    });
    const crownMesh = new THREE.Mesh(crownGeo, rootMat);
    crownMesh.name = isBraid ? 'HairBraidsCrownBase' : 'HairDreadsCrownBase';
    crownMesh.castShadow = true;
    group.add(crownMesh);

    const strandGeos: THREE.BufferGeometry[] = [];
    const cuffGeos: THREE.BufferGeometry[] = [];
    const count = Math.max(34, Math.round((isBraid ? 58 : 44) * dens * tuftScale));
    const strandTubSegs = computeAdaptiveSegments(18, 'hair', quality, 10, hairComplexity);
    const strandRadSegs = computeAdaptiveSegments(7, 'hair', quality, 5, hairComplexity);
    const cuffRadSegs = computeAdaptiveSegments(10, 'secondary', quality, 6);

    for (let i = 0; i < count; i++) {
      const u = i / Math.max(1, count - 1);
      const ang = THREE.MathUtils.lerp(Math.PI * 0.12, Math.PI * 1.88, u);
      const sx = Math.sin(ang);
      const cz = Math.cos(ang);
      const drop = headH * (isBraid ? 1.15 : 0.94) * len * (0.86 + rand() * 0.26);
      const rBase = headW * (isBraid ? 0.032 : 0.042) * curlScale;

      const p0 = scalpPoint(sx * 0.16, 0.96, cz * 0.2 + 0.08, headW, headH, headD, 1.03);
      const p1 = scalpPoint(sx * 0.88, 0.56, cz * 0.9, headW, headH, headD, 1.075);
      const p2 = new THREE.Vector3(
        sx * headW * 0.58 * vol,
        headH * 0.2,
        -headD * 0.09 + cz * headD * 0.56
      );
      const p3 = new THREE.Vector3(
        sx * headW * (0.56 + (rand() - 0.5) * 0.1),
        headH * 0.8 - drop,
        -headD * 0.15 + cz * headD * 0.5
      );
      const curve = new THREE.CatmullRomCurve3([p0, p1, p2, p3]);
      const g = createVariableTube(
        curve,
        strandTubSegs,
        strandRadSegs,
        (t) =>
          Math.max(
            0.002,
            rBase *
              (isBraid ? 1 + Math.sin(t * 52) * 0.17 : 1 + Math.sin(t * 22) * 0.15) *
              (1 - t * 0.2)
          ),
        true
      );
      paintStrandVertexColors(g, 0.88 + rand() * 0.24, 0.24 + rand() * 0.45, 0.65, 1.14);
      strandGeos.push(g);

      if (isBraid && i % 3 === 1) {
        const cp = curve.getPointAt(0.84);
        const cuff = new THREE.CylinderGeometry(rBase * 1.28, rBase * 1.28, headW * 0.042, cuffRadSegs);
        cuff.translate(cp.x, cp.y, cp.z);
        cuffGeos.push(cuff);
      }
    }

    const merged = mergeNormalizedGeometries(strandGeos);
    strandGeos.forEach((g) => g.dispose());
    const strandsMesh = new THREE.Mesh(merged, primaryMat);
    strandsMesh.name = isBraid ? 'HairBraids' : 'HairDreadlocks';
    strandsMesh.castShadow = true;
    strandsMesh.receiveShadow = true;
    group.add(strandsMesh);

    if (cuffGeos.length > 0) {
      const cuffMat = matEngine.createMaterial('metal', '#d4af37', {
        roughness: 0.28,
        metalness: 0.92,
        textureSize: quality.textureSize,
      });
      const mergedCuffs = mergeNormalizedGeometries(cuffGeos);
      cuffGeos.forEach((g) => g.dispose());
      const cuffMesh = new THREE.Mesh(mergedCuffs, cuffMat);
      cuffMesh.name = 'HairBraidCuffs';
      group.add(cuffMesh);
    }
  }

  return group;
}
