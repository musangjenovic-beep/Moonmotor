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
  if (ny > 0.52 + recede * 0.14) return true;
  if (nz > 0.14) {
    // Gently arched forehead hairline (never a flat boxy horizontal shelf above brows!)
    const centerArch = Math.max(0, 1 - Math.abs(nx) * 2.1) * 0.09;
    const templeDip = Math.abs(nx) > 0.42 ? -0.14 + recede * 0.18 : 0.0;
    const minY = 0.34 + centerArch + (nz - 0.14) * 0.24 + templeDip + recede * 0.14;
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
    // Tucked occipital lobe (never bulges past scalpPoint back surface so rear strands stay fully visible!)
    const back = sdEllipsoid(x, y, z, 0, cy - headH * 0.14, cz - headD * 0.035, rx * 0.84, ry * 0.66, rz * 0.78);
    let d = smin(main, back, headW * 0.12);

    if (opts.tuftAmp > 0) {
      const tuft = curlTuftField(x / headW, y / headH, z / headD, opts.tuftFreq);
      const frontFade = z > headD * 0.2 ? 0.55 : 1.0;
      d -= (tuft - 0.35) * opts.tuftAmp * 1.15 * frontFade;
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

  /**
   * Helper: build dense, fine, arched overlapping strands emerging from a realistic
   * longitudinal parting line + crown whorl (zero flat wide roof-shingle plates from top view!)
   */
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
    partOffset?: number; // -0.2 .. 0.2 fraction of headW
  }) => {
    const lockGeos: THREE.BufferGeometry[] = [];
    const count = opts.count;
    const partX = (opts.partOffset ?? 0.0) * headW;
    const rootShift = (opts.partOffset ?? 0.0);

    for (let i = 0; i < count; i++) {
      const tier = i % 4; // 4 staggered depth & root tiers eliminate flat shingle pattern
      const side = i % 2 === 0 ? 1 : -1;
      const sideIdx = Math.floor(i / 2);
      const sideTotal = Math.max(1, Math.floor(count / 2) - 1);
      const u = sideIdx / sideTotal; // 0 = front hairline near forehead, 1 = rear crown whorl

      // Natural staggered origin along longitudinal parting line (front hairline z=+0.52 to crown whorl z=-0.42)
      const partZNorm = THREE.MathUtils.lerp(0.52, -0.42, u) + (rand() - 0.5) * 0.065;
      const partXNorm =
        Math.min(0.4, Math.max(-0.4, rootShift + side * (0.008 + tier * 0.022 + rand() * 0.018)));
      const partYNorm = Math.sqrt(Math.max(0.32, 1 - partXNorm * partXNorm - partZNorm * partZNorm * 0.72));

      // Lateral drape direction curving smoothly outward & down around the skull
      const startAng = opts.spreadStart ?? 0.14;
      const ang = THREE.MathUtils.lerp(startAng, 0.99, u) * Math.PI * side;
      const sx = Math.sin(ang);
      const cz = Math.cos(ang);
      const layer = tier * 0.014 + (rand() - 0.5) * 0.01;
      const drop = headH * opts.dropMul * (0.86 + 0.3 * Math.sin(u * Math.PI)) * len * (0.82 + rand() * 0.32);
      const phase = rand() * Math.PI * 2;
      // Gently domed root arch (no flat horizontal box shoulders!)
      const crownLift = Math.sin(u * Math.PI) * 0.022 + 0.012 + (tier === 0 ? 0.014 : tier * 0.005);

      const p0 = scalpPoint(partXNorm, partYNorm, partZNorm, headW, headH, headD, 1.02 + tier * 0.006);
      // Soft rounded root drape hugging the parietal curve away from the parting line
      const p1 = scalpPoint(
        sx * 0.68 + partXNorm * 0.28,
        Math.max(0.56, partYNorm * 0.84 - Math.abs(sx) * 0.08),
        cz * 0.66 + partZNorm * 0.34,
        headW, headH, headD, 1.045 + crownLift + layer
      );
      const p2 = scalpPoint(sx * 0.96, 0.18 + (tier === 0 ? 0.03 : 0), cz * 0.94, headW, headH, headD, 1.11 + layer);
      const p3 = new THREE.Vector3(
        sx * headW * (opts.flareMul * vol + layer + (rand() - 0.5) * 0.065) + Math.sin(phase) * opts.waveAmp,
        headH * 0.6 - drop * 0.54,
        -headD * 0.14 + cz * headD * 0.56 + Math.cos(phase) * opts.waveAmp * 0.45
      );
      const p4 = new THREE.Vector3(
        sx * headW * (opts.flareMul * 0.93 + (rand() - 0.5) * 0.14) + Math.sin(phase + opts.waveFreq) * opts.waveAmp * 1.35,
        headH * 0.76 - drop,
        -headD * 0.18 + cz * headD * 0.53 + Math.cos(phase + opts.waveFreq) * opts.waveAmp * 0.55
      );

      const g = createHairRibbonGeometry(
        new THREE.CatmullRomCurve3([p0, p1, p2, p3, p4]),
        opts.segs,
        opts.widthBase * (0.82 + rand() * 0.48),
        opts.thickBase * (0.88 + rand() * 0.32),
        (rand() - 0.5) * (opts.rootTwist ?? 0.22),
        opts.taperTip ?? 0.09
      );
      paintStrandVertexColors(g, 0.82 + rand() * 0.34, 0.22 + rand() * 0.65, 0.58, 1.2 + tier * 0.035);
      lockGeos.push(g);
    }

    // Dense crown-whorl & occipital fan so TOP & BACK views look completely full, rounded & silky
    const backFillCount = Math.max(56, Math.round(count * 0.72));
    for (let i = 0; i < backFillCount; i++) {
      const u = i / Math.max(1, backFillCount - 1);
      const ang = THREE.MathUtils.lerp(Math.PI * 0.4, Math.PI * 1.6, u);
      const sx = Math.sin(ang);
      const cz = Math.cos(ang);
      const tier = i % 3;
      const drop = headH * opts.dropMul * (0.9 + rand() * 0.24) * len;
      const phase = rand() * Math.PI * 2;
      const whorlX = partX * 0.2 / headW + sx * (0.02 + tier * 0.045);
      const whorlZ = -0.22 + cz * (0.04 + tier * 0.055);
      const p0 = scalpPoint(whorlX, Math.sqrt(Math.max(0.38, 1 - whorlX * whorlX - whorlZ * whorlZ)), whorlZ, headW, headH, headD, 1.03 + tier * 0.008);
      const p1 = scalpPoint(sx * 0.74, 0.66 - tier * 0.04, cz * 0.84, headW, headH, headD, 1.07 + tier * 0.014);
      const p2 = scalpPoint(sx * 0.96, 0.14, cz * 0.98, headW, headH, headD, 1.125 + tier * 0.016);
      const p3 = new THREE.Vector3(
        sx * headW * (opts.flareMul * vol * 0.92) + Math.sin(phase) * opts.waveAmp * 0.9,
        headH * 0.6 - drop * 0.52,
        -headD * 0.14 + cz * headD * 0.58 + Math.cos(phase) * opts.waveAmp * 0.4
      );
      const p4 = new THREE.Vector3(
        sx * headW * (opts.flareMul * 0.88 + (rand() - 0.5) * 0.1) + Math.sin(phase + opts.waveFreq) * opts.waveAmp * 1.25,
        headH * 0.76 - drop,
        -headD * 0.17 + cz * headD * 0.55 + Math.cos(phase + opts.waveFreq) * opts.waveAmp * 0.5
      );
      const bg = createHairRibbonGeometry(
        new THREE.CatmullRomCurve3([p0, p1, p2, p3, p4]),
        opts.segs,
        opts.widthBase * (0.9 + rand() * 0.4),
        opts.thickBase * 0.95,
        (rand() - 0.5) * 0.2,
        opts.taperTip ?? 0.09
      );
      paintStrandVertexColors(bg, 0.8 + rand() * 0.3, 0.18 + rand() * 0.58, 0.56, 1.16);
      lockGeos.push(bg);
    }

    // Dense crown parting cover wisps + soft front hairline veil eliminating ANY bald diamond on top view!
    const bridgeCount = Math.max(48, Math.round(count * 0.36));
    for (let i = 0; i < bridgeCount; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const u = Math.floor(i / 2) / Math.max(1, Math.floor(bridgeCount / 2) - 1);
      const pz = THREE.MathUtils.lerp(0.56, -0.44, u);
      const px = rootShift + side * (0.004 + rand() * 0.025);
      const py = Math.sqrt(Math.max(0.32, 1 - px * px - pz * pz * 0.7));
      const p0 = scalpPoint(px, py, pz, headW, headH, headD, 1.035);
      const p1 = scalpPoint(px + side * 0.32, py * 0.94, pz - 0.04, headW, headH, headD, 1.06);
      const p2 = scalpPoint(px + side * 0.68, py * 0.66, pz - 0.1, headW, headH, headD, 1.085);
      const wisp = createHairRibbonGeometry(
        new THREE.CatmullRomCurve3([p0, p1, p2]),
        Math.max(6, Math.round(opts.segs * 0.65)),
        opts.widthBase * (0.72 + rand() * 0.32),
        opts.thickBase * 0.75,
        (rand() - 0.5) * 0.18,
        0.07
      );
      paintStrandVertexColors(wisp, 0.86 + rand() * 0.3, 0.3 + rand() * 0.55, 0.6, 1.24);
      lockGeos.push(wisp);
    }

    // Optional fine tapered forehead-framing bangs / fringe
    if (opts.withFringe) {
      const fCount = Math.max(24, Math.round(52 * dens * tuftScale));
      const fSegs = computeAdaptiveSegments(10, 'hair', quality, 6, hairComplexity);
      for (let i = 0; i < fCount; i++) {
        const u = (i / Math.max(1, fCount - 1)) * 2 - 1;
        const xSpread = u * headW * 0.38;
        const sideLift = Math.abs(u) * headH * 0.055;
        const layer = (i % 3) * headD * 0.012;
        const sway = (rand() - 0.5) * headW * 0.028 + u * headW * 0.032;
        const p0 = new THREE.Vector3(xSpread * 0.45, headH * 0.955, headD * (0.04 + (i % 2) * 0.05));
        const p1 = new THREE.Vector3(xSpread * 0.84, headH * 0.795, headD * (0.345 + layer));
        const p2 = new THREE.Vector3(
          xSpread * 0.94 + sway * 0.5,
          headH * (0.63 + sideLift * 0.4 - (1 - Math.abs(u)) * 0.035),
          headD * (0.435 + layer)
        );
        const p3 = new THREE.Vector3(
          xSpread + sway,
          headH * (0.568 + sideLift - rand() * 0.045),
          headD * (0.422 + layer * 0.8)
        );
        const fg = createHairRibbonGeometry(
          new THREE.CatmullRomCurve3([p0, p1, p2, p3]),
          fSegs,
          headW * (0.021 + rand() * 0.011),
          headW * 0.0085,
          (rand() - 0.5) * 0.14,
          0.06
        );
        paintStrandVertexColors(fg, 0.88 + rand() * 0.28, 0.35 + rand() * 0.55, 0.62, 1.24);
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
    const crownScale = 1.0 + (vol - 0.5) * 0.28;
    const crownGeo = buildSculptedCrownVolume(headW, headH, headD, {
      inflateX: 1.03 * crownScale,
      inflateY: 1.02 * crownScale * (0.94 + len * 0.12),
      inflateZ: 1.02 * crownScale,
      centerYOffset: 0.06,
      centerZOffset: 0.025,
      tuftAmp: headW * 0.065 * (0.85 + curlScale * 0.25),
      tuftFreq: 4.5 / Math.max(0.65, curlScale * 0.85),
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

    const tuftCount = Math.max(180, Math.round(440 * dens * tuftScale));
    const dirs = sampleScalpDirs(tuftCount, 0.16);
    // Dedicated forehead + lower occipital rim curl collar so zero bare dark crown band shows!
    const rimCount = Math.max(48, Math.round(88 * dens * tuftScale));
    for (let r = 0; r < rimCount; r++) {
      const ang = (r / rimCount) * Math.PI * 2;
      const nx = Math.sin(ang);
      const nz = Math.cos(ang);
      const isFront = nz > 0.1;
      const ny = isFront ? THREE.MathUtils.lerp(0.28, 0.44, nz) : THREE.MathUtils.lerp(-0.18, -0.44, -nz);
      dirs.push(new THREE.Vector3(nx * 0.92, ny + (rand() - 0.5) * 0.08, nz * 0.92).normalize());
    }
    const tuftGeoA = buildSoftCurlTuftGeometry(
      headH * 0.15 * (0.84 + vol * 0.26),
      headW * 0.072 * (0.86 + curlScale * 0.24),
      headW * 0.03 * curlScale,
      0.2,
      quality
    );
    const tuftGeoB = buildSoftCurlTuftGeometry(
      headH * 0.13 * (0.82 + vol * 0.24),
      headW * 0.076 * (0.85 + curlScale * 0.22),
      headW * 0.032 * curlScale,
      2.1,
      quality
    );
    paintStrandVertexColors(tuftGeoA, 1.0, 0.35, 0.68, 1.2);
    paintStrandVertexColors(tuftGeoB, 0.9, 0.22, 0.64, 1.15);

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
    // Aligned directly to HairAfroCrownVolume center so tufts hug the ENTIRE dome (top, forehead rim & back!)
    const center = new THREE.Vector3(0, headH * 0.655, -headD * 0.11);
    const gravity = new THREE.Vector3(0, -0.14, -0.04);
    const instColor = new THREE.Color();

    let ia = 0;
    let ib = 0;
    for (let i = 0; i < dirs.length; i++) {
      const n = dirs[i];
      const rx = headW * 0.495 * 1.06 * crownScale;
      const ry = headH * 0.422 * 1.06 * crownScale;
      const rz = headD * 0.505 * 1.06 * crownScale;
      const pos = new THREE.Vector3(
        center.x + n.x * rx * (0.94 + rand() * 0.12),
        center.y + n.y * ry * (0.94 + rand() * 0.11),
        center.z + n.z * rz * (0.94 + rand() * 0.12)
      );
      if (pos.z > headD * 0.34 && pos.y < headH * 0.56) continue;
      if (pos.y < headH * 0.18) continue;

      const outDir = n.clone().addScaledVector(gravity, 1 - Math.max(0, n.y)).normalize();
      q.setFromUnitVectors(up, outDir);
      qSpin.setFromAxisAngle(outDir, rand() * Math.PI * 2);
      q.premultiply(qSpin);

      dummy.position.copy(pos);
      dummy.quaternion.copy(q);
      dummy.scale.set(0.92 + rand() * 0.46, 0.8 + rand() * 0.44, 0.92 + rand() * 0.46);
      dummy.updateMatrix();
      const tone = 0.84 + rand() * 0.32;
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
      inflateX: 1.02 + vol * 0.04,
      inflateY: 1.02 + vol * 0.04,
      inflateZ: 1.02 + vol * 0.04,
      centerYOffset: 0.024,
      centerZOffset: 0.032,
      tuftAmp: headW * 0.028,
      tuftFreq: 4.4,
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

    const dirs = sampleScalpDirs(Math.max(92, Math.round(230 * dens * tuftScale)), 0.11);
    const curlySegs = computeAdaptiveSegments(12, 'hair', quality, 6, hairComplexity);
    const lockGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < dirs.length; i++) {
      const n = dirs[i];
      const p0 = scalpPoint(n.x, n.y, n.z, headW, headH, headD, 1.005);
      const isFront = n.z > 0.35;
      const lockLen = headH * (isFront ? 0.24 : 0.42 + (1 - n.y) * 0.2) * len * (0.74 + rand() * 0.46);
      const pts: THREE.Vector3[] = [];
      const phase = rand() * Math.PI * 2;
      const waves = 1.7 + rand() * 1.1;
      const waveAmp = headW * 0.03 * curlScale * (0.72 + rand() * 0.46);
      const sideAxis = new THREE.Vector3(-n.z, 0, n.x).normalize();
      if (sideAxis.lengthSq() < 0.01) sideAxis.set(1, 0, 0);
      for (let k = 0; k <= 8; k++) {
        const t = k / 8;
        const drop = t * lockLen;
        const flare = Math.sin(t * Math.PI * 0.85) * headW * 0.068 * vol;
        const sWave = Math.sin(phase + t * waves * Math.PI * 2) * waveAmp * (0.28 + t * 0.72);
        const bounce = Math.cos(phase + t * waves * Math.PI * 2) * waveAmp * 0.42 * t;
        pts.push(
          new THREE.Vector3(
            p0.x + n.x * (flare + bounce) + sideAxis.x * sWave,
            p0.y + n.y * headH * 0.05 * vol * (1 - t) - drop,
            p0.z + n.z * (flare + bounce) + sideAxis.z * sWave
          )
        );
      }
      const g = createHairRibbonGeometry(
        new THREE.CatmullRomCurve3(pts),
        curlySegs,
        headW * (0.025 + rand() * 0.014) * Math.max(0.75, curlScale * 0.82),
        headW * 0.011,
        (rand() - 0.5) * 0.34,
        0.1
      );
      paintStrandVertexColors(g, 0.84 + rand() * 0.3, 0.28 + rand() * 0.58, 0.58, 1.22);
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
      inflateX: 0.975 + vol * 0.012,
      inflateY: 0.975 + vol * 0.012,
      inflateZ: 0.975 + vol * 0.012,
      centerYOffset: -0.008,
      centerZOffset: 0.016,
      tuftAmp: headW * 0.01,
      tuftFreq: 4.2,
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

    const count = Math.max(88, Math.round(210 * dens * tuftScale));
    const wavySegs = computeAdaptiveSegments(15, 'hair', quality, 9, hairComplexity);
    buildLayeredFlowStrands({
      name: 'HairWavyLayeredStrands',
      count,
      segs: wavySegs,
      widthBase: headW * 0.028,
      thickBase: headW * 0.011,
      waveAmp: headW * 0.052 * curlScale,
      waveFreq: 2.3,
      dropMul: 1.18,
      flareMul: 0.62,
      spreadStart: 0.14,
      withFringe: false,
      rootTwist: 0.28,
      taperTip: 0.09,
      partOffset: 0.03,
    });
  } else if (h.style === 'bangs') {
    const crownGeo = buildSculptedCrownVolume(headW, headH, headD, {
      inflateX: 0.975 + vol * 0.012,
      inflateY: 0.975 + vol * 0.012,
      inflateZ: 0.975 + vol * 0.012,
      centerYOffset: -0.008,
      centerZOffset: 0.016,
      tuftAmp: headW * 0.009,
      tuftFreq: 4.4,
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

    const count = Math.max(84, Math.round(190 * dens * tuftScale));
    const segs = computeAdaptiveSegments(14, 'hair', quality, 8, hairComplexity);
    buildLayeredFlowStrands({
      name: 'HairBangsLayeredStrands',
      count,
      segs,
      widthBase: headW * 0.026,
      thickBase: headW * 0.01,
      waveAmp: headW * 0.022,
      waveFreq: 1.25,
      dropMul: 1.12,
      flareMul: 0.59,
      spreadStart: 0.2,
      withFringe: true,
      rootTwist: 0.16,
      taperTip: 0.07,
      partOffset: 0.0,
    });
  } else if (h.style === 'messy' || h.style === 'short_straight') {
    const isMessy = h.style === 'messy';
    const crownGeo = buildSculptedCrownVolume(headW, headH, headD, {
      inflateX: 0.942 + vol * (isMessy ? 0.01 : 0.006),
      inflateY: 0.942 + vol * (isMessy ? 0.01 : 0.006),
      inflateZ: 0.942 + vol * (isMessy ? 0.01 : 0.006),
      centerYOffset: -0.045,
      centerZOffset: -0.025,
      tuftAmp: headW * (isMessy ? 0.009 : 0.006),
      tuftFreq: isMessy ? 4.8 : 5.2,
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

    const strandCount = Math.max(150, Math.round((isMessy ? 360 : 330) * dens * tuftScale));
    const dirs = sampleScalpDirs(strandCount, isMessy ? 0.12 : 0.07);
    const shortSegs = computeAdaptiveSegments(9, 'hair', quality, 5, hairComplexity);
    const lockGeos: THREE.BufferGeometry[] = [];
    // Rear crown whorl center for natural radial growth on top of head!
    const whorlCenter = new THREE.Vector3(0.06, 0.88, -0.26).normalize();

    for (let i = 0; i < dirs.length; i++) {
      const n = dirs[i];
      if (n.z > 0.65 && n.y < 0.36) continue;
      // Start slightly proud of the tucked crown core so ALL back/side/temple strands show richly!
      const p0 = scalpPoint(n.x, n.y, n.z, headW, headH, headD, 1.02);
      const isCrown = n.y > 0.44;
      // Radial sweep from crown whorl forward/sideways + downward nape taper
      const fromWhorl = new THREE.Vector3(n.x - whorlCenter.x, 0.12, n.z - whorlCenter.z);
      const growthBase = isCrown
        ? (isMessy
            ? new THREE.Vector3(0.32 + fromWhorl.x * 0.45, 0.16, 0.28 + fromWhorl.z * 0.35)
            : new THREE.Vector3(0.24 + fromWhorl.x * 0.25, 0.08, 0.32 + fromWhorl.z * 0.3))
        : new THREE.Vector3(n.x * 0.14, -0.94, n.z * 0.14);

      const jitterDir = isMessy
        ? new THREE.Vector3((rand() - 0.5) * 0.68, (rand() - 0.28) * 0.35, (rand() - 0.5) * 0.56)
        : new THREE.Vector3((rand() - 0.5) * 0.18, 0, (rand() - 0.5) * 0.14);
      const desired = growthBase.add(jitterDir).normalize();
      const tangent = desired.clone().addScaledVector(n, -desired.dot(n)).normalize();
      if (tangent.lengthSq() < 0.01) tangent.set(0, 0, 1);

      const length = headH * (isCrown ? (isMessy ? 0.24 : 0.2) : 0.19) * Math.min(1.25, len) * (0.76 + rand() * 0.46);
      const lift = headW * (isMessy ? 0.04 + rand() * 0.022 : 0.022 + rand() * 0.01) * vol;
      const p1 = p0.clone().addScaledVector(n, lift * 0.92).addScaledVector(tangent, length * 0.46);
      const n2 = p1.clone().sub(new THREE.Vector3(0, headH * 0.56, -headD * 0.05)).normalize();
      const tangent2 = tangent.clone().addScaledVector(n2, -tangent.dot(n2)).normalize();
      const p2 = p1.clone().addScaledVector(n2, isMessy ? lift * 0.3 : lift * 0.18).addScaledVector(tangent2, length * 0.54);

      const g = createHairRibbonGeometry(
        new THREE.CatmullRomCurve3([p0, p1, p2]),
        shortSegs,
        headW * (isMessy ? 0.024 : 0.027) * (0.75 + rand() * 0.5),
        headW * 0.0095,
        (rand() - 0.5) * (isMessy ? 0.32 : 0.14),
        isMessy ? 0.07 : 0.1
      );
      paintStrandVertexColors(g, 0.84 + rand() * 0.34, 0.28 + rand() * 0.58, 0.58, isMessy ? 1.24 : 1.2);
      lockGeos.push(g);
    }

    // Fine wispy textured forehead fringe tufts on short/messy cuts
    const frontCount = Math.max(18, Math.round((isMessy ? 42 : 30) * dens * tuftScale));
    for (let i = 0; i < frontCount; i++) {
      const u = (i / Math.max(1, frontCount - 1)) * 2 - 1;
      const fx = u * headW * 0.36;
      const sideSweep = (isMessy ? 0.04 : 0.06) * headW;
      const p0 = new THREE.Vector3(fx * 0.72, headH * (0.9 + recede * 0.04), headD * 0.14);
      const p1 = new THREE.Vector3(fx * 0.88 + sideSweep * 0.4, headH * (0.81 + recede * 0.04), headD * 0.33);
      const p2 = new THREE.Vector3(
        fx + sideSweep + (rand() - 0.5) * headW * 0.036,
        headH * (isMessy ? 0.675 : 0.715) + Math.abs(u) * headH * 0.025,
        headD * (isMessy ? 0.425 : 0.4)
      );
      const fg = createHairRibbonGeometry(
        new THREE.CatmullRomCurve3([p0, p1, p2]),
        shortSegs,
        headW * (0.02 + rand() * 0.011),
        headW * 0.0075,
        (rand() - 0.5) * 0.14,
        0.06
      );
      paintStrandVertexColors(fg, 0.86 + rand() * 0.3, 0.34 + rand() * 0.54, 0.62, 1.24);
      lockGeos.push(fg);
    }

    // Dedicated lower occipital & nape fill so back/side views look full right down to the neckline!
    const napeRows = 3;
    const napePerRow = Math.max(18, Math.round(30 * dens * tuftScale));
    for (let r = 0; r < napeRows; r++) {
      const yNorm = THREE.MathUtils.lerp(0.18, -0.26, r / (napeRows - 1));
      const rowRad = Math.sqrt(Math.max(0.15, 1 - yNorm * yNorm));
      for (let i = 0; i < napePerRow; i++) {
        const u = i / Math.max(1, napePerRow - 1);
        const ang = THREE.MathUtils.lerp(Math.PI * 0.38, Math.PI * 1.62, u);
        const nx = Math.sin(ang) * rowRad;
        const nz = Math.cos(ang) * rowRad;
        const p0 = scalpPoint(nx, yNorm, nz, headW, headH, headD, 1.028);
        const lenNape = headH * THREE.MathUtils.lerp(0.22, 0.14, r / (napeRows - 1)) * (0.85 + rand() * 0.3);
        const p1 = new THREE.Vector3(
          p0.x + nx * headW * 0.02,
          p0.y - lenNape * 0.48,
          p0.z + nz * headD * 0.022
        );
        const p2 = new THREE.Vector3(
          p0.x + nx * headW * 0.012 + (rand() - 0.5) * headW * 0.014,
          p0.y - lenNape,
          p0.z + nz * headD * 0.01
        );
        const ng = createHairRibbonGeometry(
          new THREE.CatmullRomCurve3([p0, p1, p2]),
          Math.max(5, Math.round(shortSegs * 0.8)),
          headW * (isMessy ? 0.026 : 0.028) * (0.82 + rand() * 0.35),
          headW * 0.0095,
          (rand() - 0.5) * 0.12,
          0.09
        );
        paintStrandVertexColors(ng, 0.8 + rand() * 0.28, 0.2 + rand() * 0.45, 0.54, 1.12);
        lockGeos.push(ng);
      }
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
      inflateX: 0.975 + vol * 0.012,
      inflateY: 0.975 + vol * 0.012,
      inflateZ: 0.975 + vol * 0.012,
      centerYOffset: -0.008,
      centerZOffset: 0.016,
      tuftAmp: headW * 0.008,
      tuftFreq: 4.2,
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

    const count = Math.max(92, Math.round(220 * dens * tuftScale));
    const longSegs = computeAdaptiveSegments(15, 'hair', quality, 9, hairComplexity);
    buildLayeredFlowStrands({
      name: 'HairLongLayeredRibbons',
      count,
      segs: longSegs,
      widthBase: headW * 0.027,
      thickBase: headW * 0.01,
      waveAmp: headW * 0.014,
      waveFreq: 1.1,
      dropMul: 1.32,
      flareMul: 0.61,
      spreadStart: 0.22,
      withFringe: false,
      rootTwist: 0.16,
      taperTip: 0.08,
      partOffset: 0.02,
    });
  } else if (h.style === 'braids' || h.style === 'dreadlocks') {
    const isBraid = h.style === 'braids';
    const crownGeo = buildSculptedCrownVolume(headW, headH, headD, {
      inflateX: 0.968,
      inflateY: 0.968,
      inflateZ: 0.968,
      centerYOffset: -0.045,
      centerZOffset: 0.008,
      tuftAmp: headW * 0.008,
      tuftFreq: 6.0,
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
    const count = Math.max(40, Math.round((isBraid ? 64 : 48) * dens * tuftScale));
    const strandTubSegs = computeAdaptiveSegments(18, 'hair', quality, 10, hairComplexity);
    const strandRadSegs = computeAdaptiveSegments(7, 'hair', quality, 5, hairComplexity);
    const cuffRadSegs = computeAdaptiveSegments(10, 'secondary', quality, 6);

    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const u = Math.floor(i / 2) / Math.max(1, Math.floor(count / 2) - 1);
      // Clean parted cornrow roots sweeping along the scalp from a central parting line!
      const partZ = THREE.MathUtils.lerp(0.36, -0.36, u);
      const partX = side * (0.032 + (i % 3) * 0.024);
      const partY = Math.sqrt(Math.max(0.34, 1 - partX * partX - partZ * partZ * 0.72));

      // Keep front braids framing the cheeks/temples without crossing over the eyes
      const ang = THREE.MathUtils.lerp(Math.PI * 0.24, Math.PI * 0.99, u) * side;
      const sx = Math.sin(ang);
      const cz = Math.cos(ang);
      const drop = headH * (isBraid ? 1.15 : 0.94) * len * (0.86 + rand() * 0.26);
      const rBase = headW * (isBraid ? 0.028 : 0.036) * curlScale;

      const p0 = scalpPoint(partX, partY, partZ, headW, headH, headD, 1.02);
      const p1 = scalpPoint(sx * 0.86, 0.56, cz * 0.88, headW, headH, headD, 1.06);
      const p2 = new THREE.Vector3(
        sx * headW * 0.57 * vol,
        headH * 0.2,
        -headD * 0.09 + cz * headD * 0.55
      );
      const p3 = new THREE.Vector3(
        sx * headW * (0.55 + (rand() - 0.5) * 0.1),
        headH * 0.78 - drop,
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
              (isBraid ? 1 + Math.sin(t * 54) * 0.19 : 1 + Math.sin(t * 24) * 0.16) *
              (1 - t * 0.22)
          ),
        true
      );
      paintStrandVertexColors(g, 0.86 + rand() * 0.28, 0.24 + rand() * 0.45, 0.62, 1.16);
      strandGeos.push(g);

      if (isBraid && i % 4 === 1) {
        const cp = curve.getPointAt(0.84);
        const cuff = new THREE.CylinderGeometry(rBase * 1.32, rBase * 1.32, headW * 0.04, cuffRadSegs);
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
