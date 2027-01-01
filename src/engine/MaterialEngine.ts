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
          // Creamy Pixar dermal gradient (zero harsh pores or noisy micro-speckle)
          normalStrength = 0.16;
          const macro = tileableFBM(u, v, 3, 2, seed) - 0.5;
          const meso = tileableFBM(u, v, 8, 2, seed + 7) - 0.5;
          h = 0.5 + macro * 0.12 + meso * 0.08;
          al = 250 + macro * 7 + meso * 4;
          // Warm peach-coral undertone micro-variation
          ar = 4 + macro * 4;
          ab = -2 - macro * 2;
          // Smooth satin-velvet roughness modulation
          rv = 158 + macro * 14 - meso * 8;
        } else if (category === 'hair') {
          // Silky directional keratin ribbons with soft Pixar specular sheen
          normalStrength = 0.45;
          const warp = (tileableFBM(u, v, 3, 2, seed + 5) - 0.5) * 0.032;
          const strand = tileableFBM(u + warp, v, 14, 3, seed + 29) - 0.5;
          const bundle = Math.sin((u * 12 + warp * 14) * Math.PI * 2) * 0.14;
          h = 0.5 + strand * 0.28 + bundle * 0.38;
          al = 245 + strand * 22 + bundle * 16;
          rv = 162 - strand * 22 - bundle * 18;
        } else if (category === 'knit') {
          // Soft organic brushed wool knit (domain-warped fBM, zero corduroy pinstripe grid!)
          normalStrength = 0.76;
          const wool = tileableFBM(u, v, 8, 3, seed + 7) - 0.5;
          const fuzz = (tileableValueNoise(u, v, 36, seed + 17) - 0.5) * 0.16;
          const warp = wool * 0.04;
          const loopU = Math.sin((u + warp) * Math.PI * 16) * 0.09;
          const loopV = Math.sin((v + warp * 0.5) * Math.PI * 14) * 0.07;
          const stitch = loopU + loopV;
          h = 0.5 + wool * 0.34 + fuzz + stitch * 0.45;
          al = 246 + wool * 18 + fuzz * 10 + stitch * 8;
          rv = 236 - wool * 14;
        } else if (category === 'fabric') {
          // Soft brushed cotton twill (minimal visual repetition!)
          normalStrength = 0.64;
          const fuzz = tileableFBM(u, v, 10, 3, seed + 11) - 0.5;
          const grain = (tileableValueNoise(u, v, 64, seed + 23) - 0.5) * 0.14;
          const microWeave = Math.sin((u + v) * Math.PI * 48) * 0.045;
          h = 0.5 + fuzz * 0.24 + grain + microWeave;
          al = 246 + fuzz * 14 + grain * 10;
          rv = 228 - fuzz * 16;
        } else if (category === 'denim') {
          // Natural slubbed indigo twill
          normalStrength = 0.88;
          const slub = tileableFBM(u, v * 0.5, 12, 3, seed + 19) - 0.5;
          const twill = Math.sin((u + v) * Math.PI * 56) * 0.15;
          h = 0.5 + twill + slub * 0.28;
          al = 240 + slub * 24 + twill * 14;
          rv = 222 - slub * 18;
        } else if (category === 'leather') {
          // Soft pebbled organic grain (non-grid fBM)
          normalStrength = 0.92;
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

  /** Creates a physically balanced PBR material (approximated SSS skin, velvet-sheen hair, refined fabrics) */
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
      vertexColors: boolean;
      sssStrength: number;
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
        normalScale: 0.04,
        sheen: 0.26,
        sheenRoughness: 0.68,
        clearcoat: 0.0,
        clearcoatRoughness: 0.72,
      },
      hair: {
        // Silky Pixar anisotropic sheen — zero metallic harshness
        roughness: 0.56,
        metalness: 0.0,
        normalScale: 0.18,
        sheen: 0.48,
        sheenRoughness: 0.64,
        clearcoat: 0.0,
        clearcoatRoughness: 0.0,
      },
      fabric: {
        roughness: 0.9,
        metalness: 0.0,
        normalScale: 0.2,
        sheen: 0.52,
        sheenRoughness: 0.78,
        clearcoat: 0,
        clearcoatRoughness: 0,
      },
      knit: {
        roughness: 0.94,
        metalness: 0.0,
        normalScale: 0.32,
        sheen: 0.62,
        sheenRoughness: 0.82,
        clearcoat: 0,
        clearcoatRoughness: 0,
      },
      denim: {
        roughness: 0.9,
        metalness: 0.0,
        normalScale: 0.34,
        sheen: 0.3,
        sheenRoughness: 0.82,
        clearcoat: 0,
        clearcoatRoughness: 0,
      },
      leather: {
        roughness: 0.52,
        metalness: 0.0,
        normalScale: 0.32,
        sheen: 0.14,
        sheenRoughness: 0.62,
        clearcoat: 0.2,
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
          ? color.clone().lerp(new THREE.Color('#ff9d7a'), 0.42)
          : category === 'hair'
          ? color.clone().lerp(new THREE.Color('#ffe7cc'), 0.34)
          : color.clone().lerp(new THREE.Color('#ffffff'), 0.22),
      clearcoat: category === 'hair' ? 0.0 : (overrides.clearcoat ?? d.clearcoat),
      clearcoatRoughness: d.clearcoatRoughness,
      side: overrides.side ?? THREE.FrontSide,
      vertexColors: Boolean(overrides.vertexColors),
      envMapIntensity:
        overrides.envMapIntensity ??
        (category === 'metal' ? 1.25 : category === 'hair' ? 0.42 : category === 'knit' || category === 'fabric' ? 0.48 : category === 'skin' ? 0.56 : 0.68),
    });

    // Luminous GPU-safe Subsurface Scattering for stylized Pixar skin
    if (category === 'skin' && !this.isSoftwareGl && (overrides.sssStrength ?? 0.34) > 0.01) {
      const sssVal = THREE.MathUtils.clamp(overrides.sssStrength ?? 0.34, 0, 0.58);
      // Warm coral-peach scatter tint for appealing Pixar glow across all skin tones
      const sssTint = color.clone().lerp(new THREE.Color('#ea6242'), 0.62);
      mat.customProgramCacheKey = () => `moonbloc_skin_sss_${sssVal.toFixed(2)}`;
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uSssColor = { value: sssTint };
        shader.uniforms.uSssStrength = { value: sssVal };
        shader.fragmentShader =
          `uniform vec3 uSssColor;\nuniform float uSssStrength;\n` +
          shader.fragmentShader.replace(
            '#include <lights_fragment_end>',
            `#include <lights_fragment_end>
            {
              vec3 sssN = normalize( normal );
              vec3 sssV = normalize( vViewPosition );
              float ndv = clamp( dot( sssN, sssV ), 0.0, 1.0 );
              float sssRim = pow( 1.0 - ndv, 2.1 );
              // Luminous warm subsurface wrap filling shadow terminators softly
              float lum = dot( reflectedLight.directDiffuse, vec3( 0.299, 0.587, 0.114 ) );
              float shadowMask = clamp( 1.0 - lum * 1.1, 0.22, 1.0 );
              reflectedLight.directDiffuse += uSssColor * diffuseColor.rgb * ( sssRim * shadowMask * uSssStrength + 0.068 * uSssStrength );
            }`
          );
      };
    }

    // Silky longitudinal keratin highlight band on Pixar hair clumps
    if (category === 'hair' && !this.isSoftwareGl) {
      const sheenTint = color.clone().lerp(new THREE.Color('#fff0db'), 0.48);
      mat.customProgramCacheKey = () => `moonbloc_hair_sheen_${color.getHexString()}`;
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uHairSheenTint = { value: sheenTint };
        shader.fragmentShader =
          `uniform vec3 uHairSheenTint;\n` +
          shader.fragmentShader.replace(
            '#include <lights_fragment_end>',
            `#include <lights_fragment_end>
            {
              vec3 hN = normalize( normal );
              vec3 hV = normalize( vViewPosition );
              vec3 hT = normalize( vec3( 0.0, 1.0, 0.0 ) - hN * hN.y + vec3( 0.0001 ) );
              vec3 hH = normalize( hV + vec3( 0.28, 0.72, 0.62 ) );
              float tdoth = dot( hT, hH );
              float sinTH = sqrt( max( 0.0, 1.0 - tdoth * tdoth ) );
              float specBand = pow( sinTH, 22.0 ) * 0.16;
              reflectedLight.directSpecular += uHairSheenTint * specBand;
            }`
          );
      };
    }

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

  /** Creates a detailed procedural radial iris CanvasTexture with limbal ring, stroma fibers, collarette & scleral tint */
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
    const dark = base.clone().multiplyScalar(0.28);
    const light = base.clone().lerp(new THREE.Color('#f7e8d0'), 0.38);
    const amber = base.clone().lerp(new THREE.Color('#c89246'), 0.32);
    const rand = seededRand(key.split('').reduce((a, c) => a + c.charCodeAt(0) * 19, 13));

    // Clean luminous warm sclera (Pixar style — zero bloodshot micro-veins!)
    ctx.fillStyle = '#f9f6f2';
    ctx.fillRect(0, 0, size, size);
    const scleraGrad = ctx.createRadialGradient(cx, cy, size * 0.34, cx, cy, size * 0.54);
    scleraGrad.addColorStop(0, 'rgba(249,246,242,1)');
    scleraGrad.addColorStop(0.75, 'rgba(242,237,232,1)');
    scleraGrad.addColorStop(1, 'rgba(226,205,202,1)');
    ctx.fillStyle = scleraGrad;
    ctx.fillRect(0, 0, size, size);

    // Oversized expressive Pixar iris with rich jewel saturation and crisp limbal ring
    const irisR = size * 0.335;
    const vivid = base.clone().offsetHSL(0, 0.08, 0.04);
    const grad = ctx.createRadialGradient(cx, cy, irisR * 0.22, cx, cy, irisR);
    grad.addColorStop(0, `#${amber.getHexString()}`);
    grad.addColorStop(0.32, `#${light.getHexString()}`);
    grad.addColorStop(0.64, `#${vivid.getHexString()}`);
    grad.addColorStop(0.88, `#${dark.getHexString()}`);
    grad.addColorStop(0.97, '#0c0b10');
    grad.addColorStop(1, 'rgba(18,16,22,0.62)');
    ctx.beginPath();
    ctx.arc(cx, cy, irisR, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    // Rich radial stroma fibers & soft luminosity streaks
    const fiberCount = size >= 512 ? 220 : 160;
    for (let i = 0; i < fiberCount; i++) {
      const ang = (i / fiberCount) * Math.PI * 2 + (rand() - 0.5) * 0.04;
      const r0 = irisR * (0.31 + rand() * 0.08);
      const r1 = irisR * (0.72 + rand() * 0.22);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
      ctx.lineTo(cx + Math.cos(ang + (rand() - 0.5) * 0.025) * r1, cy + Math.sin(ang + (rand() - 0.5) * 0.025) * r1);
      ctx.strokeStyle =
        rand() > 0.42
          ? `rgba(255,248,232,${0.12 + rand() * 0.18})`
          : `rgba(14,10,12,${0.12 + rand() * 0.22})`;
      ctx.lineWidth = Math.max(0.7, (size / 256) * (0.7 + rand() * 1.1));
      ctx.stroke();
    }

    // Glowing collarette ring framing pupillary zone
    ctx.beginPath();
    ctx.arc(cx, cy, irisR * 0.5, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 236, 196, 0.38)';
    ctx.lineWidth = Math.max(1.5, size * 0.008);
    ctx.stroke();

    // Crisp pupil
    ctx.beginPath();
    ctx.arc(cx, cy, irisR * 0.4, 0, Math.PI * 2);
    ctx.fillStyle = '#060609';
    ctx.fill();

    // Soft upper eyelid ambient shadow arc over sclera + top iris for natural depth
    const lidShadow = ctx.createLinearGradient(0, cy - irisR * 1.12, 0, cy - irisR * 0.22);
    lidShadow.addColorStop(0, 'rgba(38,24,26,0.28)');
    lidShadow.addColorStop(1, 'rgba(38,24,26,0)');
    ctx.fillStyle = lidShadow;
    ctx.fillRect(0, 0, size, cy);

    // Iconic bright Pixar dual cornea catchlights
    ctx.beginPath();
    ctx.ellipse(cx - irisR * 0.27, cy - irisR * 0.28, irisR * 0.15, irisR * 0.11, -0.35, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.84)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx + irisR * 0.24, cy + irisR * 0.22, irisR * 0.065, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.42)';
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

/**
 * Applies anatomically plausible chromatic zoning as standard glTF vertex colors (COLOR_0)
 * on the head mesh: warm rosy blush on cheeks/nose tip/ears, subtle brow/under-eye tonal
 * cooling, gentle jaw shadow, and elder tonal warmth variation.
 */
export function applyHeadSkinVertexColors(
  geometry: THREE.BufferGeometry,
  opts: {
    headBaseY: number;
    headW: number;
    headH: number;
    headD: number;
    eyeYLocal: number;
    eyeX: number;
    mouthYLocal: number;
    variation: number;
    age: number;
    isFemale: boolean;
  }
): void {
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  const v = Math.max(0.25, Math.min(1.0, opts.variation + 0.32));
  const cheekStrength = opts.isFemale ? 0.18 : 0.13;
  const elderFactor = THREE.MathUtils.clamp((opts.age - 48) / 38, 0, 1);

  const gauss = (d2: number, sigma: number) => Math.exp(-d2 / (2 * sigma * sigma));

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i) - opts.headBaseY;
    const z = pos.getZ(i);
    const nx = x / opts.headW;
    const ny = y / opts.headH;
    const nz = z / opts.headD;
    const ax = Math.abs(nx);

    // Base neutral white multiplier (so material.color remains exact base skin tone)
    let r = 1.0;
    let g = 1.0;
    let b = 1.0;

    // Front face mask
    const front = THREE.MathUtils.clamp((nz - 0.05) / 0.28, 0, 1);

    // Warm rosy Pixar cheek & apple blush
    const dCheek = Math.hypot((ax - 0.23) / 0.135, (ny - 0.365) / 0.088);
    const cheek = gauss(dCheek * dCheek, 1.0) * front * cheekStrength * v;
    r += cheek * 0.56;
    g -= cheek * 0.48;
    b -= cheek * 0.42;

    // Cute warm nose tip & bridge glow
    const dNose = Math.hypot(nx / 0.095, (ny - 0.365) / 0.075);
    const nose = gauss(dNose * dNose, 1.0) * front * 0.14 * v;
    r += nose * 0.55;
    g -= nose * 0.44;
    b -= nose * 0.36;

    // Soft forehead warmth/luminance lift
    const dFore = Math.hypot(nx / 0.28, (ny - 0.67) / 0.12);
    const fore = gauss(dFore * dFore, 1.0) * front * 0.065 * v;
    r += fore * 0.35;
    g += fore * 0.2;
    b -= fore * 0.04;

    // Very soft under-eye contour (halved to keep Pixar faces bright and appealing)
    const dUnder = Math.hypot((ax - opts.eyeX / opts.headW) / 0.095, (ny - (opts.eyeYLocal / opts.headH - 0.032)) / 0.036);
    const under = gauss(dUnder * dUnder, 1.0) * front * (0.04 + elderFactor * 0.04) * v;
    r -= under * 0.38;
    g -= under * 0.46;
    b -= under * 0.2;

    // Soft ambient shadow under chin / jaw plane
    const subJaw = THREE.MathUtils.clamp((0.15 - ny) / 0.14, 0, 1) * (1 - front * 0.35);
    r -= subJaw * 0.075;
    g -= subJaw * 0.095;
    b -= subJaw * 0.085;

    // Warm translucent glow around ears/sides
    const earZone = THREE.MathUtils.clamp((ax - 0.36) / 0.14, 0, 1) * gauss((ny - 0.44) * (ny - 0.44), 0.14) * 0.09 * v;
    r += earZone * 0.52;
    g -= earZone * 0.34;
    b -= earZone * 0.3;

    // Subtle lip-border warmth around mouth
    const dMouth = Math.hypot(nx / 0.15, (ny - opts.mouthYLocal / opts.headH) / 0.045);
    const mouthWarm = gauss(dMouth * dMouth, 1.0) * front * 0.075 * v;
    r += mouthWarm * 0.5;
    g -= mouthWarm * 0.38;
    b -= mouthWarm * 0.3;

    // Clean warm maturity shading (no blotchy spots)
    if (elderFactor > 0.01) {
      r += 0.015 * elderFactor;
      g -= 0.008 * elderFactor;
      b -= 0.018 * elderFactor;
    }

    colors[i * 3] = THREE.MathUtils.clamp(r, 0.76, 1.14);
    colors[i * 3 + 1] = THREE.MathUtils.clamp(g, 0.72, 1.08);
    colors[i * 3 + 2] = THREE.MathUtils.clamp(b, 0.72, 1.08);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/** Applies subtle anatomical tonal shifts to body/hands/feet skin meshes (warm knuckles, joints, subtle neck AO) */
export function applyBodySkinVertexColors(
  geometry: THREE.BufferGeometry,
  totalHeight: number,
  region: 'body' | 'hand' | 'foot' = 'body'
): void {
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const count = pos.count;
  const colors = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    let r = 1.0;
    let g = 1.0;
    let b = 1.0;

    if (region === 'body') {
      // Soft ambient shading under chin/neck and gentle warmth near chest/clavicle/joints
      const neckProx = Math.exp(-Math.pow((y - totalHeight * 0.84) / (totalHeight * 0.04), 2));
      const chestProx = Math.exp(-Math.pow((y - totalHeight * 0.73) / (totalHeight * 0.09), 2)) * (z > 0 ? 1 : 0.3);
      r += chestProx * 0.035 - neckProx * 0.04;
      g -= chestProx * 0.01 + neckProx * 0.055;
      b -= chestProx * 0.015 + neckProx * 0.045;
      // Subtle knee/elbow warmth
      const kneeProx = Math.exp(-Math.pow((y - totalHeight * 0.27) / (totalHeight * 0.045), 2));
      r += kneeProx * 0.04;
      g -= kneeProx * 0.025;
      b -= kneeProx * 0.02;
    } else if (region === 'hand') {
      // Subtle rosy warmth toward fingertips
      const tipWarm = THREE.MathUtils.clamp((Math.abs(x) - totalHeight * 0.14) / (totalHeight * 0.12), 0, 1);
      r += tipWarm * 0.045;
      g -= tipWarm * 0.028;
      b -= tipWarm * 0.02;
    } else {
      // Subtle heel/toe redness on foot
      const soleWarm = THREE.MathUtils.clamp(1.0 - y / Math.max(0.02, totalHeight * 0.03), 0, 1);
      r += soleWarm * 0.05;
      g -= soleWarm * 0.035;
      b -= soleWarm * 0.028;
    }

    colors[i * 3] = THREE.MathUtils.clamp(r, 0.78, 1.1);
    colors[i * 3 + 1] = THREE.MathUtils.clamp(g, 0.74, 1.06);
    colors[i * 3 + 2] = THREE.MathUtils.clamp(b, 0.74, 1.06);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

