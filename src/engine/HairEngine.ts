/**
 * Moonbloc 3D Engine — Volumetric Hair & Curl Engine (V3)
 * Replaces corkscrew springs with sculpted organic SDF hair crown volumes
 * layered with soft matte volumetric S-wave curl tufts and tapered locks.
 * Anchored to a natural human hairline (forehead, temples, sideburns, nape).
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
  // Soft rounded domes (1 - |noise|) create pillowed afro/curl clusters
  return (1 - c1) * 0.65 + (1 - c2) * 0.35;
}

/**
 * Evaluates a natural human hairline boundary on the unit sphere centered at the skull:
 * (+Z = face front, +Y = crown up, -Z = nape/back)
 */
function isOnScalp(nx: number, ny: number, nz: number): boolean {
  if (ny > 0.48) return true;
  if (nz > 0.14) {
    const templeDip = Math.abs(nx) > 0.42 ? -0.14 : 0.0;
    const minY = 0.3 + (nz - 0.14) * 0.22 + templeDip;
    return ny > minY;
  }
  if (nz > -0.24) {
    return ny > 0.02 + Math.max(0, nz + 0.1) * 0.34;
  }
  // Full lower nape curve so zero skin gap peeks out at the back
  return ny > -0.46;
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

/** Builds a tightly fitted contoured scalp shadow cap hiding skin through hair roots */
function buildHairlineCap(
  headW: number,
  headH: number,
  headD: number,
  mat: THREE.Material,
  quality: QualityConfig
): THREE.Mesh {
  const rx = headW * 0.502;
  const ry = headH * 0.435;
  const rz = headD * 0.508;

  // Hidden interior root cap uses 'secondary' region budget to save triangles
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
    if (isOnScalp(mx / len, my / len, mz / len)) {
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

/**
 * Builds a soft volumetric pillowed curl tuft (zero metallic wire springs!).
 * Shaped like a curved organic S-bent lock with rounded cross-section & tapered ends.
 */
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
      // Soft pillowy bulge in the middle, gently rounded tip (never needle-sharp!)
      const env = Math.sin(Math.pow(t, 0.85) * Math.PI);
      return Math.max(baseRadius * 0.34, baseRadius * (0.48 + env * 0.68));
    },
    true
  );
}

/** Builds a sculpted SDF hair crown volume that cleanly hugs the hairline and clears face/ears */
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
  }
): THREE.BufferGeometry {
  const cy = headH * (0.64 + opts.centerYOffset);
  const cz = -headD * (0.09 + opts.centerZOffset);
  const rx = headW * 0.505 * opts.inflateX;
  const ry = headH * 0.43 * opts.inflateY;
  const rz = headD * 0.515 * opts.inflateZ;

  // Generous front face & eye clearance while keeping a natural adult hairline!
  const faceClear = (x: number, y: number, z: number) =>
    sdEllipsoid(x, y, z, 0, headH * 0.42, headD * 0.29, headW * 0.46, headH * 0.32, headD * 0.41);

  const earClear = (x: number, y: number, z: number) =>
    sdEllipsoid(Math.abs(x), y, z, headW * 0.54, headH * 0.44, -headD * 0.04, headW * 0.145, headH * 0.15, headD * 0.17);

  const sdf = (x: number, y: number, z: number): number => {
    const main = sdEllipsoid(x, y, z, 0, cy, cz, rx, ry, rz);
    // Tapered upper nape volume (never a flat box cut behind the head)
    const back = sdEllipsoid(x, y, z, 0, cy - headH * 0.15, cz - headD * 0.12, rx * 0.86, ry * 0.68, rz * 0.8);
    let d = smin(main, back, headW * 0.15);

    // Rich organic rounded curl tuft lobes so silhouette reads immediately as curly hair (not a smooth helmet!)
    if (opts.tuftAmp > 0) {
      const tuft = curlTuftField(x / headW, y / headH, z / headD, opts.tuftFreq);
      const frontFade = z > headD * 0.2 ? 0.55 : 1.0;
      d -= (tuft - 0.35) * opts.tuftAmp * 1.45 * frontFade;
    }

    // Carve face, brows & eyes cleanly with a grounded natural adult hairline
    d = smax(d, -faceClear(x, y, z), headW * 0.072);
    const frontHairlineY = headH * (0.655 + Math.max(0, (z - headD * 0.08) / headD) * 0.13 - Math.abs(x / headW) * 0.14);
    if (z > headD * 0.04) {
      d = smax(d, frontHairlineY - y, headW * 0.052);
    } else {
      // Gentle curved nape hairline sitting neatly at back of skull
      const napeY = headH * (0.3 + Math.abs(x / headW) * 0.12);
      d = smax(d, napeY - y, headW * 0.062);
    }

    // Keep ears framed cleanly
    d = smax(d, -earClear(x, y, z), headW * 0.055);
    return d;
  };

  const pad = Math.max(rx, ry, rz) * 0.28 + opts.tuftAmp * 2.2;
  const minPt: [number, number, number] = [-(rx + pad), Math.max(headH * 0.16, cy - ry - pad), cz - rz - pad];
  const maxPt: [number, number, number] = [rx + pad, cy + ry + pad, cz + rz + pad];
  const boundsSize: [number, number, number] = [maxPt[0] - minPt[0], maxPt[1] - minPt[1], maxPt[2] - minPt[2]];
  const adaptiveRes = computeAdaptiveResolution({
    boundsSize,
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

/** Generates a full procedural hair group anchored to the Head bone */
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

  const isCoily = h.style === 'afro' || h.style === 'curly';
  const primaryMat = matEngine.createMaterial('hair', h.color, {
    roughness: isCoily ? 0.88 : 0.72,
    metalness: 0.0,
    clearcoat: 0.0,
    normalScale: isCoily ? 0.24 : 0.28,
    sheen: isCoily ? 0.26 : 0.36,
    sheenRoughness: 0.88,
    envMapIntensity: 0.32,
    textureSize: quality.textureSize,
  });

  const deepColor = new THREE.Color(h.color).multiplyScalar(0.76);
  const rootMat = matEngine.createMaterial('hair', `#${deepColor.getHexString()}`, {
    roughness: 0.94,
    metalness: 0.0,
    clearcoat: 0.0,
    normalScale: 0.2,
    sheen: 0.16,
    sheenRoughness: 0.92,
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

  // Subtle dark hairline root cap to eliminate any skin peeking between strands
  group.add(buildHairlineCap(headW, headH, headD, rootMat, quality));

  const sampleScalpDirs = (targetCount: number, jitter = 0.09): THREE.Vector3[] => {
    const dirs: THREE.Vector3[] = [];
    const total = Math.round(targetCount * 2.1);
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
      if (isOnScalp(v.x, v.y, v.z)) {
        dirs.push(v);
        if (dirs.length >= targetCount) break;
      }
    }
    return dirs;
  };

  if (h.style === 'afro') {
    // 1. Sculpted organic curly crown volume (zero gaps, zero corkscrew wire springs, clear forehead/brows!)
    const crownScale = 1.0 + (vol - 0.5) * 0.3;
    const crownGeo = buildSculptedCrownVolume(headW, headH, headD, {
      inflateX: 1.18 * crownScale,
      inflateY: 1.16 * crownScale * (0.94 + len * 0.14),
      inflateZ: 1.16 * crownScale,
      centerYOffset: 0.08,
      centerZOffset: 0.04,
      tuftAmp: headW * 0.1 * (0.85 + curlScale * 0.3),
      tuftFreq: 3.3 / Math.max(0.65, curlScale * 0.85),
      baseResolution: [28, 26, 26],
      complexity: hairComplexity,
      quality,
      smoothIterations: 1,
    });
    const crownMesh = new THREE.Mesh(crownGeo, rootMat);
    crownMesh.name = 'HairAfroCrownVolume';
    crownMesh.castShadow = true;
    crownMesh.receiveShadow = true;
    group.add(crownMesh);

    // 2. Lush matte volumetric curl tufts sitting proud on the crown silhouette
    const tuftCount = Math.max(48, Math.round(175 * dens * tuftScale));
    const dirs = sampleScalpDirs(tuftCount, 0.18);
    const tuftGeoA = buildSoftCurlTuftGeometry(
      headH * 0.135 * (0.78 + vol * 0.25),
      headW * 0.068 * (0.85 + curlScale * 0.22),
      headW * 0.025 * curlScale,
      0.2,
      quality
    );
    const tuftGeoB = buildSoftCurlTuftGeometry(
      headH * 0.115 * (0.75 + vol * 0.22),
      headW * 0.072 * (0.82 + curlScale * 0.22),
      headW * 0.028 * curlScale,
      2.1,
      quality
    );

    const countA = Math.ceil(dirs.length * 0.55);
    const countB = dirs.length - countA;
    const meshA = new THREE.InstancedMesh(tuftGeoA, primaryMat, countA);
    const meshB = new THREE.InstancedMesh(tuftGeoB, rootMat, countB);
    meshA.name = 'HairAfroSoftTuftsOuter';
    meshB.name = 'HairAfroSoftTuftsInner';
    meshA.castShadow = true;
    meshA.receiveShadow = true;
    meshB.castShadow = true;

    const up = new THREE.Vector3(0, 1, 0);
    const q = new THREE.Quaternion();
    const qSpin = new THREE.Quaternion();
    const dummy = new THREE.Object3D();
    const center = new THREE.Vector3(0, headH * 0.72, -headD * 0.13);
    const gravity = new THREE.Vector3(0, -0.2, -0.08);

    let ia = 0;
    let ib = 0;
    for (let i = 0; i < dirs.length; i++) {
      const n = dirs[i];
      // Seat each soft tuft slightly proud of the sculpted crown mass so fluffy curls break the silhouette!
      const rx = headW * 0.505 * 1.18 * crownScale;
      const ry = headH * 0.43 * 1.14 * crownScale;
      const rz = headD * 0.515 * 1.14 * crownScale;
      const pos = new THREE.Vector3(
        center.x + n.x * rx * (0.88 + rand() * 0.1),
        center.y + n.y * ry * (0.88 + rand() * 0.1),
        center.z + n.z * rz * (0.88 + rand() * 0.1)
      );
      // Keep forehead, eyebrows, eyes & ears cleanly uncovered!
      if (pos.z > headD * 0.12 && pos.y < headH * 0.76) continue;
      if (pos.y < headH * 0.34) continue;

      const outDir = n.clone().addScaledVector(gravity, 1 - Math.max(0, n.y)).normalize();
      q.setFromUnitVectors(up, outDir);
      qSpin.setFromAxisAngle(outDir, rand() * Math.PI * 2);
      q.premultiply(qSpin);

      dummy.position.copy(pos);
      dummy.quaternion.copy(q);
      const sx = 0.88 + rand() * 0.52;
      const sy = 0.68 + rand() * 0.42;
      const sz = 0.88 + rand() * 0.52;
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();

      if (i % 2 === 0 && ia < countA) {
        meshA.setMatrixAt(ia++, dummy.matrix);
      } else if (ib < countB) {
        meshB.setMatrixAt(ib++, dummy.matrix);
      }
    }
    meshA.count = ia;
    meshB.count = ib;
    meshA.instanceMatrix.needsUpdate = true;
    meshB.instanceMatrix.needsUpdate = true;
    meshA.computeBoundingSphere();
    meshB.computeBoundingSphere();
    group.add(meshA, meshB);
  } else if (h.style === 'curly') {
    // Soft sculpted base crown mass + cascading layered S-wave volumetric curls
    const crownGeo = buildSculptedCrownVolume(headW, headH, headD, {
      inflateX: 1.09 + vol * 0.08,
      inflateY: 1.08 + vol * 0.08,
      inflateZ: 1.08 + vol * 0.08,
      centerYOffset: 0.04,
      centerZOffset: 0.05,
      tuftAmp: headW * 0.038,
      tuftFreq: 3.4,
      baseResolution: [24, 22, 22],
      complexity: hairComplexity,
      quality,
      smoothIterations: 2,
    });
    const crownMesh = new THREE.Mesh(crownGeo, rootMat);
    crownMesh.name = 'HairCurlyCrownBase';
    crownMesh.castShadow = true;
    crownMesh.receiveShadow = true;
    group.add(crownMesh);

    const dirs = sampleScalpDirs(Math.max(40, Math.round(120 * dens * tuftScale)), 0.12);
    const curlySegs = computeAdaptiveSegments(10, 'hair', quality, 6, hairComplexity);
    const lockGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < dirs.length; i++) {
      const n = dirs[i];
      const p0 = scalpPoint(n.x, n.y, n.z, headW, headH, headD, 1.01);
      const isFront = n.z > 0.35;
      const lockLen = headH * (isFront ? 0.24 : 0.42 + (1 - n.y) * 0.2) * len * (0.76 + rand() * 0.42);
      const pts: THREE.Vector3[] = [];
      const phase = rand() * Math.PI * 2;
      const waves = 1.45 + rand() * 0.9;
      const waveAmp = headW * 0.032 * curlScale * (0.75 + rand() * 0.45);
      // Tangential side axis so locks undulate softly like real S-waves (not corkscrew springs!)
      const sideAxis = new THREE.Vector3(-n.z, 0, n.x).normalize();
      if (sideAxis.lengthSq() < 0.01) sideAxis.set(1, 0, 0);
      for (let k = 0; k <= 7; k++) {
        const t = k / 7;
        const drop = t * lockLen;
        const flare = Math.sin(t * Math.PI * 0.85) * headW * 0.068 * vol;
        const sWave = Math.sin(phase + t * waves * Math.PI * 2) * waveAmp * (0.35 + t * 0.65);
        const bounce = Math.cos(phase + t * waves * Math.PI * 2) * waveAmp * 0.42 * t;
        pts.push(
          new THREE.Vector3(
            p0.x + n.x * (flare + bounce) + sideAxis.x * sWave,
            p0.y + n.y * headH * 0.05 * vol * (1 - t) - drop,
            p0.z + n.z * (flare + bounce) + sideAxis.z * sWave
          )
        );
      }
      lockGeos.push(
        createHairRibbonGeometry(
          new THREE.CatmullRomCurve3(pts),
          curlySegs,
          headW * (0.048 + rand() * 0.018) * Math.max(0.85, curlScale * 0.85),
          headW * 0.02,
          (rand() - 0.5) * 0.25,
          0.2
        )
      );
    }
    const merged = mergeNormalizedGeometries(lockGeos);
    lockGeos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, primaryMat);
    mesh.name = 'HairCurlySoftLocks';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  } else if (h.style === 'short_straight') {
    const crownGeo = buildSculptedCrownVolume(headW, headH, headD, {
      inflateX: 1.035 + vol * 0.035,
      inflateY: 1.04 + vol * 0.035,
      inflateZ: 1.035 + vol * 0.035,
      centerYOffset: -0.015,
      centerZOffset: 0.025,
      tuftAmp: headW * 0.01,
      tuftFreq: 4.5,
      baseResolution: [24, 22, 22],
      complexity: hairComplexity,
      quality,
      smoothIterations: 2,
    });
    const crownMesh = new THREE.Mesh(crownGeo, rootMat);
    crownMesh.name = 'HairShortCrownBase';
    crownMesh.castShadow = true;
    group.add(crownMesh);

    const dirs = sampleScalpDirs(Math.max(48, Math.round(135 * dens * tuftScale)), 0.08);
    const shortSegs = computeAdaptiveSegments(8, 'hair', quality, 5, hairComplexity);
    const lockGeos: THREE.BufferGeometry[] = [];
    const sweepAxis = new THREE.Vector3(0.32, 0.08, -0.92).normalize(); // neat swept-back male contour

    for (const n of dirs) {
      // Keep temples & forehead clear without jagged root horns poking out!
      if (n.z > 0.65 && n.y < 0.36) continue;
      const p0 = scalpPoint(n.x, n.y, n.z, headW, headH, headD, 1.005);
      const isCrown = n.y > 0.45;
      const desired = isCrown ? sweepAxis : new THREE.Vector3(n.x * 0.14, -0.94, n.z * 0.14).normalize();
      // Strictly project flow onto the skull surface TANGENT so strands hug cleanly (zero spikes!)
      const tangent = desired.clone().addScaledVector(n, -desired.dot(n)).normalize();
      if (tangent.lengthSq() < 0.01) tangent.set(0, 0, -1);

      const length = headH * (isCrown ? 0.2 : 0.15) * Math.min(1.1, len) * (0.85 + rand() * 0.25);
      const p1 = p0.clone().addScaledVector(n, headW * 0.016 * vol).addScaledVector(tangent, length * 0.48);
      const n2 = p1.clone().sub(new THREE.Vector3(0, headH * 0.56, -headD * 0.05)).normalize();
      const tangent2 = tangent.clone().addScaledVector(n2, -tangent.dot(n2)).normalize();
      const p2 = p1.clone().addScaledVector(n2, headW * 0.004).addScaledVector(tangent2, length * 0.52);

      lockGeos.push(
        createHairRibbonGeometry(
          new THREE.CatmullRomCurve3([p0, p1, p2]),
          shortSegs,
          headW * 0.064 * (0.9 + rand() * 0.24),
          headW * 0.018,
          (rand() - 0.5) * 0.08,
          0.18
        )
      );
    }
    const merged = mergeNormalizedGeometries(lockGeos);
    lockGeos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, primaryMat);
    mesh.name = 'HairShortLayeredRibbons';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  } else if (h.style === 'long_straight') {
    const crownGeo = buildSculptedCrownVolume(headW, headH, headD, {
      inflateX: 1.05 + vol * 0.04,
      inflateY: 1.05 + vol * 0.04,
      inflateZ: 1.05 + vol * 0.04,
      centerYOffset: 0.03,
      centerZOffset: 0.05,
      tuftAmp: headW * 0.012,
      tuftFreq: 3.8,
      baseResolution: [22, 20, 20],
      complexity: hairComplexity,
      quality,
      smoothIterations: 2,
    });
    const crownMesh = new THREE.Mesh(crownGeo, rootMat);
    crownMesh.name = 'HairLongCrownBase';
    crownMesh.castShadow = true;
    group.add(crownMesh);

    const lockGeos: THREE.BufferGeometry[] = [];
    const count = Math.max(32, Math.round(82 * dens * tuftScale));
    const longSegs = computeAdaptiveSegments(14, 'hair', quality, 8, hairComplexity);
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const u = Math.floor(i / 2) / Math.max(1, Math.floor(count / 2) - 1);
      const ang = THREE.MathUtils.lerp(0.28, 0.99, u) * Math.PI * side;
      const sx = Math.sin(ang);
      const cz = Math.cos(ang);
      const layer = (i % 3) * 0.012;
      const drop = headH * (1.28 + 0.36 * Math.sin(u * Math.PI)) * len * (0.86 + rand() * 0.22);

      const p0 = scalpPoint(sx * 0.22, 0.98, cz * 0.22, headW, headH, headD, 1.03);
      const p1 = scalpPoint(sx * 0.88, 0.62, cz * 0.88, headW, headH, headD, 1.06 + layer);
      const p2 = scalpPoint(sx * 0.98, 0.1, cz * 0.98, headW, headH, headD, 1.11 + layer);
      const p3 = new THREE.Vector3(
        sx * headW * (0.63 * vol + layer + (rand() - 0.5) * 0.06),
        headH * 0.64 - drop * 0.54,
        -headD * 0.17 + cz * headD * 0.52
      );
      const p4 = new THREE.Vector3(
        sx * headW * (0.58 + (rand() - 0.5) * 0.16),
        headH * 0.8 - drop,
        -headD * 0.2 + cz * headD * 0.48
      );

      lockGeos.push(
        createHairRibbonGeometry(
          new THREE.CatmullRomCurve3([p0, p1, p2, p3, p4]),
          longSegs,
          headW * (0.072 + rand() * 0.022),
          headW * 0.02,
          (rand() - 0.5) * 0.22,
          0.18
        )
      );
    }
    const merged = mergeNormalizedGeometries(lockGeos);
    lockGeos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, primaryMat);
    mesh.name = 'HairLongLayeredRibbons';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  } else if (h.style === 'braids' || h.style === 'dreadlocks') {
    const isBraid = h.style === 'braids';
    const crownGeo = buildSculptedCrownVolume(headW, headH, headD, {
      inflateX: 1.02,
      inflateY: 1.01,
      inflateZ: 1.02,
      centerYOffset: -0.04,
      centerZOffset: 0.015,
      tuftAmp: headW * 0.012,
      tuftFreq: 5.5,
      baseResolution: [22, 20, 20],
      complexity: hairComplexity,
      quality,
      smoothIterations: 2,
    });
    const crownMesh = new THREE.Mesh(crownGeo, rootMat);
    crownMesh.name = isBraid ? 'HairBraidsCrownBase' : 'HairDreadsCrownBase';
    crownMesh.castShadow = true;
    group.add(crownMesh);

    const strandGeos: THREE.BufferGeometry[] = [];
    const cuffGeos: THREE.BufferGeometry[] = [];
    const count = Math.max(24, Math.round((isBraid ? 44 : 34) * dens * tuftScale));
    const strandTubSegs = computeAdaptiveSegments(18, 'hair', quality, 10, hairComplexity);
    const strandRadSegs = computeAdaptiveSegments(7, 'hair', quality, 5, hairComplexity);
    const cuffRadSegs = computeAdaptiveSegments(10, 'secondary', quality, 6);

    for (let i = 0; i < count; i++) {
      const u = i / Math.max(1, count - 1);
      const ang = THREE.MathUtils.lerp(Math.PI * 0.2, Math.PI * 1.8, u);
      const sx = Math.sin(ang);
      const cz = Math.cos(ang);
      const drop = headH * (isBraid ? 1.15 : 0.94) * len * (0.86 + rand() * 0.26);
      const rBase = headW * (isBraid ? 0.032 : 0.042) * curlScale;

      const p0 = scalpPoint(sx * 0.36, 0.72, cz * 0.56 + 0.22, headW, headH, headD, 1.0);
      const p1 = scalpPoint(sx * 0.94, 0.42, cz * 0.94, headW, headH, headD, 1.035);
      const p2 = new THREE.Vector3(
        sx * headW * 0.57 * vol,
        headH * 0.2,
        -headD * 0.1 + cz * headD * 0.54
      );
      const p3 = new THREE.Vector3(
        sx * headW * (0.56 + (rand() - 0.5) * 0.1),
        headH * 0.8 - drop,
        -headD * 0.16 + cz * headD * 0.48
      );
      const curve = new THREE.CatmullRomCurve3([p0, p1, p2, p3]);
      strandGeos.push(
        createVariableTube(
          curve,
          strandTubSegs,
          strandRadSegs,
          (t) =>
            Math.max(
              0.002,
              rBase *
                (isBraid ? 1 + Math.sin(t * 52) * 0.16 : 1 + Math.sin(t * 22) * 0.14) *
                (1 - t * 0.18)
            ),
          true
        )
      );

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
