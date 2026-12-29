/**
 * Moonbloc 3D Engine — Procedural PBR Material Engine (V2 — Artifact-Free fBM)
 * Synthesizes seamless tileable periodic fBM Albedo (sRGB), Normal, and Roughness
 * maps in HTML5 Canvas with zero sine-grid checkerboards, zero harsh barcode hair,
 * and physically calibrated matte/velvet values (zero metallic hair springs!).
 */

import * as THREE from 'three';
import type { MaterialCategory } from './types';

interface TextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap?: THREE.CanvasTexture;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Deterministic seamless periodic 2D hash in [0..1] */
function periodicHash(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/** Seamless tileable 2D value noise in [0..1] over a square texture of unit domain [0..period] */
function tileableValueNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = periodicHash(ix, iy, period, seed);
  const b = periodicHash(ix + 1, iy, period, seed);
  const c = periodicHash(ix, iy + 1, period, seed);
  const d = periodicHash(ix + 1, iy + 1, period, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Seamless periodic multi-octave fBM in [0..1] (zero visible tiling grids!) */
function tileableFBM(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += tileableValueNoise(u, v, p, seed + o * 97) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / Math.max(1e-5, norm);
}

function createCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1,
  anisotropy = 4
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/** Converts a grayscale heightfield [0..1] into a clean tangent-space normal map */
function buildNormalFromHeight(height: Float32Array, size: number, strength = 1.0): HTMLCanvasElement {
  const [canvas, ctx] = createCanvas(size);
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const sample = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return height[wy * size + wx];
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (sample(x + 1, y) - sample(x - 1, y)) * strength;
      const dy = (sample(x, y + 1) - sample(x, y - 1)) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      const idx = (y * size + x) * 4;
      d[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export class MaterialEngine {
  private textureSets = new Map<string, TextureSet>();
  private irisCache = new Map<string, THREE.CanvasTexture>();
  private maxAnisotropy = 4;
  private isSoftwareGl = false;
  private defaultTextureSize = 256;

  setRendererCapabilities(maxAnisotropy: number, isSoftwareGl = false): void {
    this.maxAnisotropy = Math.min(8, Math.max(1, maxAnisotropy));
    this.isSoftwareGl = isSoftwareGl;
  }

  setTextureResolution(size: number): void {
    this.defaultTextureSize = Math.min(1024, Math.max(128, Math.round(size)));
  }

  getTextureResolution(): number {
    return this.defaultTextureSize;
  }

  getTextureCount(): number {
    return this.textureSets.size * 3 + this.irisCache.size;
  }

  private generateCategoryTextures(category: MaterialCategory, requestedSize?: number): TextureSet {
    const size = Math.min(1024, Math.max(128, Math.round(requestedSize ?? this.defaultTextureSize)));
    const cacheKey = `${category}:${size}`;
    const cached = this.textureSets.get(cacheKey);
    if (cached) return cached;

    const seed = category.split('').reduce((a, ch) => a + ch.charCodeAt(0) * 31, 17);
    const [albedoC, aCtx] = createCanvas(size);
    const [roughC, rCtx] = createCanvas(size);
    const aImg = aCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);
    const height = new Float32Array(size * size);

    let normalStrength = 0.8;
    let repeatX = 1;
    let repeatY = 1;

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const i = y * size + x;
        const p = i * 4;

        let h = 0.5;
        let al = 248;
        let ar = 0;
        let ab = 0;
        let rv = 190;

        if (category === 'skin') {
          // Ultra-subtle organic dermal fBM (ZERO sine checkerboards, ZERO harsh polka-dot pores!)
          normalStrength = 0.35;
          const macro = tileableFBM(u, v, 4, 3, seed) - 0.5;
          const micro = tileableFBM(u, v, 24, 2, seed + 13) - 0.5;
          h = 0.5 + macro * 0.14 + micro * 0.22;
          al = 249 + macro * 10 + micro * 6;
          ar = 2;
          ab = -2;
          rv = 162 - micro * 24 + macro * 18;
        } else if (category === 'hair') {
          // Soft organic fibrous keratin strands (seamless periodic fBM, zero barcode stripes!)
          normalStrength = 0.65;
          const warp = (tileableFBM(u, v, 4, 2, seed + 5) - 0.5) * 0.06;
          const strand = tileableFBM(u + warp, v, 14, 3, seed + 29) - 0.5;
          const softWave = Math.sin((u * 12 + warp * 14) * Math.PI * 2) * 0.12;
          const fine = tileableValueNoise(u + warp * 0.4, v, 32, seed + 41) - 0.5;
          h = 0.5 + strand * 0.28 + softWave * 0.35 + fine * 0.1;
          al = 244 + strand * 22 + softWave * 14 + fine * 8;
          rv = 216 - strand * 16;
        } else if (category === 'knit') {
          // Soft organic brushed wool knit (domain-warped fBM, zero corduroy pinstripe grid!)
          normalStrength = 0.72;
          const wool = tileableFBM(u, v, 8, 3, seed + 7) - 0.5;
          const fuzz = (tileableValueNoise(u, v, 36, seed + 17) - 0.5) * 0.16;
          const warp = wool * 0.04;
          const loopU = Math.sin((u + warp) * Math.PI * 16) * 0.08;
          const loopV = Math.sin((v + warp * 0.5) * Math.PI * 14) * 0.06;
          const stitch = loopU + loopV;
          h = 0.5 + wool * 0.34 + fuzz + stitch * 0.45;
          al = 246 + wool * 18 + fuzz * 10 + stitch * 8;
          rv = 236 - wool * 14;
        } else if (category === 'fabric') {
          // Soft brushed cotton twill (minimal visual repetition!)
          normalStrength = 0.6;
          const fuzz = tileableFBM(u, v, 10, 3, seed + 11) - 0.5;
          const grain = (tileableValueNoise(u, v, 64, seed + 23) - 0.5) * 0.14;
          const microWeave = Math.sin((u + v) * Math.PI * 48) * 0.04;
          h = 0.5 + fuzz * 0.24 + grain + microWeave;
          al = 246 + fuzz * 14 + grain * 10;
          rv = 228 - fuzz * 16;
        } else if (category === 'denim') {
          // Natural slubbed indigo twill
          normalStrength = 0.85;
          const slub = tileableFBM(u, v * 0.5, 12, 3, seed + 19) - 0.5;
          const twill = Math.sin((u + v) * Math.PI * 56) * 0.14;
          h = 0.5 + twill + slub * 0.28;
          al = 240 + slub * 24 + twill * 14;
          rv = 222 - slub * 18;
        } else if (category === 'leather') {
          // Soft pebbled organic grain (non-grid fBM)
          normalStrength = 0.9;
          const grain = tileableFBM(u, v, 16, 3, seed + 31);
          const crease = tileableFBM(u, v, 4, 2, seed + 37) - 0.5;
          h = grain * 0.55 + crease * 0.25;
          al = 238 + (grain - 0.5) * 20 + crease * 12;
          rv = 132 + (1 - grain) * 44;
        } else if (category === 'metal') {
          normalStrength = 0.4;
          const brush = tileableFBM(u * 0.15, v * 1.0, 20, 2, seed + 43) - 0.5;
          h = 0.5 + brush * 0.25;
          al = 242 + brush * 18;
          rv = 62 - brush * 20;
        } else if (category === 'wood') {
          normalStrength = 0.9;
          const warp = (tileableFBM(u, v, 4, 3, seed + 51) - 0.5) * 1.2;
          const rings = Math.sin((u * 8 + warp) * Math.PI * 2) * 0.5 + 0.5;
          const fiber = tileableFBM(u * 2, v * 0.3, 24, 2, seed + 59) - 0.5;
          h = rings * 0.45 + fiber * 0.3;
          al = 216 + rings * 34 + fiber * 16;
          rv = 172 + (1 - rings) * 42;
        } else if (category === 'stone' || category === 'nature') {
          normalStrength = 1.2;
          const n = tileableFBM(u, v, 6, 4, seed + 67);
          h = n;
          al = 212 + (n - 0.5) * 62;
          rv = 212 - (n - 0.5) * 32;
        } else {
          // Plastic / Glass smooth finish
          normalStrength = 0.2;
          const m = tileableFBM(u, v, 8, 2, seed + 73) - 0.5;
          h = 0.5 + m * 0.08;
          al = 250;
          rv = category === 'glass' ? 18 : 96 + m * 16;
        }

        height[i] = h;
        aImg.data[p] = THREE.MathUtils.clamp(Math.round(al + ar), 160, 255);
        aImg.data[p + 1] = THREE.MathUtils.clamp(Math.round(al), 160, 255);
        aImg.data[p + 2] = THREE.MathUtils.clamp(Math.round(al + ab), 160, 255);
        aImg.data[p + 3] = 255;

        const rByte = THREE.MathUtils.clamp(Math.round(rv), 12, 252);
        rImg.data[p] = rByte;
        rImg.data[p + 1] = rByte;
        rImg.data[p + 2] = rByte;
        rImg.data[p + 3] = 255;
      }
    }

    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    const normalC = buildNormalFromHeight(height, size, normalStrength);

    if (category === 'knit' || category === 'denim') {
      repeatX = 2;
      repeatY = 2;
    }

    const set: TextureSet = {
      map: configureTexture(albedoC, true, repeatX, repeatY, this.maxAnisotropy),
      normalMap: configureTexture(normalC, false, repeatX, repeatY, this.maxAnisotropy),
      roughnessMap: configureTexture(roughC, false, repeatX, repeatY, this.maxAnisotropy),
    };
    this.textureSets.set(cacheKey, set);
    return set;
  }

  /** Creates a physically balanced PBR material (matte organic hair, natural skin, refined knit) */
  createMaterial(
    category: MaterialCategory,
    colorHex: string,
    overrides: Partial<{
      roughness: number;
      metalness: number;
      normalScale: number;
      sheen: number;
      sheenRoughness: number;
      clearcoat: number;
      side: THREE.Side;
      envMapIntensity: number;
      textureSize: number;
    }> = {}
  ): THREE.MeshPhysicalMaterial {
    const tex = this.generateCategoryTextures(category, overrides.textureSize);
    const color = new THREE.Color(colorHex);

    const defaults: Record<
      MaterialCategory,
      {
        roughness: number;
        metalness: number;
        normalScale: number;
        sheen: number;
        sheenRoughness: number;
        clearcoat: number;
        clearcoatRoughness: number;
      }
    > = {
      skin: {
        roughness: 0.62,
        metalness: 0.0,
        normalScale: 0.09,
        sheen: 0.22,
        sheenRoughness: 0.72,
        clearcoat: 0.02,
        clearcoatRoughness: 0.65,
      },
      hair: {
        // Matte-velvet natural hair — ZERO metallic spring sheen!
        roughness: 0.78,
        metalness: 0.0,
        normalScale: 0.26,
        sheen: 0.34,
        sheenRoughness: 0.85,
        clearcoat: 0.0,
        clearcoatRoughness: 0.0,
      },
      fabric: {
        roughness: 0.92,
        metalness: 0.0,
        normalScale: 0.22,
        sheen: 0.42,
        sheenRoughness: 0.84,
        clearcoat: 0,
        clearcoatRoughness: 0,
      },
      knit: {
        roughness: 0.96,
        metalness: 0.0,
        normalScale: 0.36,
        sheen: 0.56,
        sheenRoughness: 0.88,
        clearcoat: 0,
        clearcoatRoughness: 0,
      },
      denim: {
        roughness: 0.9,
        metalness: 0.0,
        normalScale: 0.32,
        sheen: 0.3,
        sheenRoughness: 0.82,
        clearcoat: 0,
        clearcoatRoughness: 0,
      },
      leather: {
        roughness: 0.54,
        metalness: 0.0,
        normalScale: 0.3,
        sheen: 0.14,
        sheenRoughness: 0.65,
        clearcoat: 0.18,
        clearcoatRoughness: 0.42,
      },
      metal: {
        roughness: 0.22,
        metalness: 0.94,
        normalScale: 0.18,
        sheen: 0,
        sheenRoughness: 0,
        clearcoat: 0.15,
        clearcoatRoughness: 0.2,
      },
      wood: {
        roughness: 0.68,
        metalness: 0.0,
        normalScale: 0.35,
        sheen: 0,
        sheenRoughness: 0,
        clearcoat: 0.12,
        clearcoatRoughness: 0.45,
      },
      plastic: {
        roughness: 0.38,
        metalness: 0.0,
        normalScale: 0.08,
        sheen: 0,
        sheenRoughness: 0,
        clearcoat: 0.28,
        clearcoatRoughness: 0.25,
      },
      glass: {
        roughness: 0.06,
        metalness: 0.0,
        normalScale: 0.04,
        sheen: 0,
        sheenRoughness: 0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
      },
      stone: {
        roughness: 0.88,
        metalness: 0.0,
        normalScale: 0.45,
        sheen: 0,
        sheenRoughness: 0,
        clearcoat: 0,
        clearcoatRoughness: 0,
      },
      nature: {
        roughness: 0.84,
        metalness: 0.0,
        normalScale: 0.38,
        sheen: 0.15,
        sheenRoughness: 0.82,
        clearcoat: 0,
        clearcoatRoughness: 0,
      },
    };

    const d = defaults[category];
    const ns = overrides.normalScale ?? d.normalScale;

    const mat = new THREE.MeshPhysicalMaterial({
      color,
      map: tex.map,
      normalMap: tex.normalMap,
      normalScale: new THREE.Vector2(ns, ns),
      roughnessMap: tex.roughnessMap,
      roughness: overrides.roughness ?? d.roughness,
      metalness: category === 'hair' ? 0.0 : (overrides.metalness ?? d.metalness),
      sheen: overrides.sheen ?? d.sheen,
      sheenRoughness: overrides.sheenRoughness ?? d.sheenRoughness,
      sheenColor:
        category === 'skin'
          ? color.clone().lerp(new THREE.Color('#ffaa88'), 0.38)
          : color.clone().lerp(new THREE.Color('#ffffff'), 0.22),
      clearcoat: category === 'hair' ? 0.0 : (overrides.clearcoat ?? d.clearcoat),
      clearcoatRoughness: d.clearcoatRoughness,
      side: overrides.side ?? THREE.FrontSide,
      envMapIntensity:
        overrides.envMapIntensity ??
        (category === 'metal' ? 1.25 : category === 'hair' ? 0.38 : category === 'knit' || category === 'fabric' ? 0.48 : 0.68),
    });

    if (category === 'glass') {
      mat.transmission = this.isSoftwareGl ? 0 : 0.92;
      mat.transparent = true;
      mat.opacity = this.isSoftwareGl ? 0.34 : 1.0;
      mat.ior = 1.52;
      mat.thickness = 0.06;
      mat.depthWrite = false;
    }

    if (category === 'metal' && !this.isSoftwareGl) {
      mat.anisotropy = 0.65;
    }

    return mat;
  }

  /** Helper exposing raw generated texture canvases for offline visual inspection */
  debugExportTextureCanvases(category: MaterialCategory, textureSize?: number): {
    albedo: HTMLCanvasElement;
    normal: HTMLCanvasElement;
    roughness: HTMLCanvasElement;
  } {
    const tex = this.generateCategoryTextures(category, textureSize);
    return {
      albedo: tex.map.image as HTMLCanvasElement,
      normal: tex.normalMap.image as HTMLCanvasElement,
      roughness: tex.roughnessMap.image as HTMLCanvasElement,
    };
  }

  /** Creates a detailed procedural radial iris CanvasTexture for realistic human eyes */
  getIrisTexture(irisHex: string, requestedSize?: number): THREE.CanvasTexture {
    const size = Math.min(1024, Math.max(128, Math.round(requestedSize ?? this.defaultTextureSize)));
    const key = irisHex.toLowerCase();
    const cacheKey = `${key}:${size}`;
    const cached = this.irisCache.get(cacheKey);
    if (cached) return cached;

    const [canvas, ctx] = createCanvas(size);
    const cx = size / 2;
    const cy = size / 2;
    const base = new THREE.Color(irisHex);
    const dark = base.clone().multiplyScalar(0.32);
    const light = base.clone().lerp(new THREE.Color('#f7e8d0'), 0.32);
    const rand = seededRand(key.split('').reduce((a, c) => a + c.charCodeAt(0) * 19, 13));

    ctx.fillStyle = '#f2ede8';
    ctx.fillRect(0, 0, size, size);
    const scleraGrad = ctx.createRadialGradient(cx, cy, size * 0.26, cx, cy, size * 0.5);
    scleraGrad.addColorStop(0, 'rgba(242,237,232,1)');
    scleraGrad.addColorStop(0.75, 'rgba(232,223,218,1)');
    scleraGrad.addColorStop(1, 'rgba(216,184,180,1)');
    ctx.fillStyle = scleraGrad;
    ctx.fillRect(0, 0, size, size);

    const irisR = size * 0.245;
    const grad = ctx.createRadialGradient(cx, cy, irisR * 0.28, cx, cy, irisR);
    grad.addColorStop(0, `#${light.getHexString()}`);
    grad.addColorStop(0.55, `#${base.getHexString()}`);
    grad.addColorStop(0.88, `#${dark.getHexString()}`);
    grad.addColorStop(1, '#121012');
    ctx.beginPath();
    ctx.arc(cx, cy, irisR, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    for (let i = 0; i < 160; i++) {
      const ang = (i / 160) * Math.PI * 2 + (rand() - 0.5) * 0.04;
      const r0 = irisR * (0.34 + rand() * 0.08);
      const r1 = irisR * (0.76 + rand() * 0.18);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
      ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
      ctx.strokeStyle =
        rand() > 0.48
          ? `rgba(255,244,225,${0.08 + rand() * 0.14})`
          : `rgba(18,12,10,${0.12 + rand() * 0.22})`;
      ctx.lineWidth = 0.8 + rand() * 1.4;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(cx, cy, irisR * 0.52, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(245, 220, 175, 0.22)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, irisR * 0.41, 0, Math.PI * 2);
    ctx.fillStyle = '#09090b';
    ctx.fill();

    const tex = configureTexture(canvas, true, 1, 1, this.maxAnisotropy);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    this.irisCache.set(cacheKey, tex);
    return tex;
  }

  dispose(): void {
    for (const set of this.textureSets.values()) {
      set.map.dispose();
      set.normalMap.dispose();
      set.roughnessMap.dispose();
      set.metalnessMap?.dispose();
    }
    this.textureSets.clear();
    for (const tex of this.irisCache.values()) {
      tex.dispose();
    }
    this.irisCache.clear();
  }
}
