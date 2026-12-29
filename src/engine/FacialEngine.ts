/**
 * Moonbloc 3D Engine — Facial Engine
 * Generates named Morph Targets (Blend Shapes) for expressive faces and
 * 10 speech visemes (A, E, I, O, U, F, V, M, P, B), plus phonetic text-to-viseme
 * scheduling and Web Audio API live lip-sync analysis.
 */

import * as THREE from 'three';
import {
  ALL_FACIAL_TARGETS,
  ALL_VISEMES,
  type FacialTargetName,
  type LipSyncKeyframe,
  type LipSyncSequence,
  type VisemeKey,
} from './types';

export interface HeadMorphBounds {
  headWidth: number;
  headHeight: number;
  headDepth: number;
  mouthY: number;
  mouthZ: number;
  eyeY: number;
  eyeX: number;
  browY: number;
  cheekY: number;
}

/** Smooth radial falloff in [0..1] */
function falloff(dist: number, radius: number): number {
  const t = Math.max(0, 1 - dist / Math.max(1e-5, radius));
  return t * t * (3 - 2 * t);
}

/**
 * Populates geometry.morphAttributes.position and mesh.morphTargetDictionary
 * with all 11 expression blend shapes + 10 speech visemes.
 */
export function generateFaceMorphTargets(
  geometry: THREE.BufferGeometry,
  bounds: HeadMorphBounds
): { names: FacialTargetName[]; dictionary: Record<string, number> } {
  const pos = geometry.attributes.position as THREE.BufferAttribute;
  const count = pos.count;
  const morphAttrs: THREE.Float32BufferAttribute[] = [];
  const dictionary: Record<string, number> = {};

  const w = bounds.headWidth;
  const h = bounds.headHeight;
  const mY = bounds.mouthY;
  const mZ = bounds.mouthZ;
  const eY = bounds.eyeY;
  const eX = bounds.eyeX;
  const bY = bounds.browY;

  for (let tIdx = 0; tIdx < ALL_FACIAL_TARGETS.length; tIdx++) {
    const name = ALL_FACIAL_TARGETS[tIdx];
    const target = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      const bx = pos.getX(i);
      const by = pos.getY(i);
      const bz = pos.getZ(i);

      let dx = 0;
      let dy = 0;
      let dz = 0;

      // Only deform front face vertices (plus slight jaw follow)
      const frontMask = bz > -bounds.headDepth * 0.15 ? 1 : 0;

      if (frontMask > 0) {
        const dMouth = Math.hypot(bx / (w * 0.56), (by - mY) / (h * 0.18));
        const mouthInfluence = falloff(dMouth, 1.0);
        const upperLipMask = by >= mY ? falloff((by - mY) / (h * 0.08), 1.2) : 0;
        const lowerLipMask = by < mY ? 1 - upperLipMask : 0;
        const cornerMask = THREE.MathUtils.clamp((Math.abs(bx) - w * 0.1) / (w * 0.25), 0, 1);

        // Continuous smooth jaw region mask (eliminates horizontal cheek step crease!)
        const jawYDist = Math.max(0, by - (mY - h * 0.025));
        const jawBelow = falloff(jawYDist / (h * 0.14), 1.0);
        const jawBottomFade = falloff(Math.max(0, (mY - h * 0.26) - by) / (h * 0.14), 1.0);
        const jawMask = jawBelow * jawBottomFade;
        const jawFront = falloff(Math.abs(bx) / (w * 0.56), 1.0) * falloff(Math.max(0, bounds.headDepth * 0.08 - bz) / (bounds.headDepth * 0.3), 1.0);

        const dBrow = Math.hypot(bx / (w * 0.65), (by - bY) / (h * 0.12));
        const browInfluence = falloff(dBrow, 1.0) * (bz > bounds.headDepth * 0.15 ? 1 : 0);

        const dLeftEye = Math.hypot((bx - eX) / (w * 0.22), (by - eY) / (h * 0.095));
        const dRightEye = Math.hypot((bx + eX) / (w * 0.22), (by - eY) / (h * 0.095));

        const dLeftCheek = Math.hypot((bx - w * 0.28) / (w * 0.26), (by - bounds.cheekY) / (h * 0.16));
        const dRightCheek = Math.hypot((bx + w * 0.28) / (w * 0.26), (by - bounds.cheekY) / (h * 0.16));
        const cheekInfl = Math.max(falloff(dLeftCheek, 1.0), falloff(dRightCheek, 1.0));

        const openJaw = (amount: number) => {
          const lower = jawMask * jawFront;
          dy -= h * 0.082 * amount * lower;
          dz -= bounds.headDepth * 0.044 * amount * lower;
          // Lift upper lip cleanly & retract inner oral seam back behind the teeth/cavity
          dy += h * 0.028 * amount * mouthInfluence * upperLipMask;
          const slitX = falloff(Math.abs(bx) / (w * 0.19), 1.0);
          const slitY = falloff(Math.abs(by - mY) / (h * 0.038), 1.0);
          const slitFront = bz > mZ * 0.55 ? 1 : 0;
          const slitMask = slitX * slitY * slitFront;
          if (slitMask > 0.01) {
            dz -= bounds.headDepth * 0.125 * amount * slitMask;
            dy += (by >= mY ? 1 : -1) * h * 0.028 * amount * slitMask;
          }
        };

        switch (name) {
          case 'jawOpen':
            openJaw(1.0);
            break;
          case 'mouthOpen':
            openJaw(0.72);
            dy += h * 0.025 * mouthInfluence * upperLipMask;
            dy -= h * 0.025 * mouthInfluence * lowerLipMask;
            break;
          case 'mouthSmile':
            dy += h * 0.055 * mouthInfluence * cornerMask;
            dx += Math.sign(bx) * w * 0.055 * mouthInfluence * cornerMask;
            dz -= bounds.headDepth * 0.02 * mouthInfluence * cornerMask;
            // Subtle cheek lift
            dy += h * 0.02 * cheekInfl;
            dz += bounds.headDepth * 0.025 * cheekInfl;
            break;
          case 'mouthFrown':
            dy -= h * 0.05 * mouthInfluence * cornerMask;
            dx -= Math.sign(bx) * w * 0.018 * mouthInfluence * cornerMask;
            dz += bounds.headDepth * 0.015 * mouthInfluence * (1 - cornerMask);
            break;
          case 'mouthPucker':
            dx -= bx * 0.36 * mouthInfluence;
            dz += bounds.headDepth * 0.085 * mouthInfluence * (bz > mZ * 0.4 ? 1 : 0.4);
            dy += (mY - by) * 0.14 * mouthInfluence;
            break;
          case 'mouthWide':
            dx += Math.sign(bx) * w * 0.068 * mouthInfluence * cornerMask;
            dy += (mY - by) * 0.18 * mouthInfluence;
            break;
          case 'browUp':
            dy += h * 0.048 * browInfluence;
            break;
          case 'browFurrow':
            dy -= h * 0.036 * browInfluence;
            dx -= Math.sign(bx) * w * 0.032 * browInfluence * falloff(Math.abs(bx) / (w * 0.4), 1.0);
            break;
          case 'eyeBlinkLeft':
            if (by > eY) dy -= h * 0.036 * falloff(dLeftEye, 1.0);
            else dy += h * 0.014 * falloff(dLeftEye, 1.0);
            break;
          case 'eyeBlinkRight':
            if (by > eY) dy -= h * 0.036 * falloff(dRightEye, 1.0);
            else dy += h * 0.014 * falloff(dRightEye, 1.0);
            break;
          case 'cheekPuff':
            dx += Math.sign(bx) * w * 0.065 * cheekInfl;
            dz += bounds.headDepth * 0.075 * cheekInfl;
            break;

          // --- 10 Speech Visemes (A, E, I, O, U, F, V, M, P, B) ---
          case 'viseme_A': // wide open "ah"
            openJaw(0.92);
            dy += h * 0.028 * mouthInfluence * upperLipMask;
            dx += Math.sign(bx) * w * 0.018 * mouthInfluence * cornerMask;
            break;
          case 'viseme_E': // open mid spread "eh"
            openJaw(0.45);
            dx += Math.sign(bx) * w * 0.055 * mouthInfluence * cornerMask;
            dy += h * 0.022 * mouthInfluence * upperLipMask;
            break;
          case 'viseme_I': // narrow smile "ee"
            openJaw(0.22);
            dx += Math.sign(bx) * w * 0.072 * mouthInfluence * cornerMask;
            dy += h * 0.022 * mouthInfluence * cornerMask;
            break;
          case 'viseme_O': // rounded open "oh"
            openJaw(0.76);
            dx -= bx * 0.34 * mouthInfluence;
            dz += bounds.headDepth * 0.075 * mouthInfluence;
            break;
          case 'viseme_U': // tight rounded protrusion "oo"
            openJaw(0.28);
            dx -= bx * 0.44 * mouthInfluence;
            dz += bounds.headDepth * 0.1 * mouthInfluence;
            break;
          case 'viseme_F': // lower lip tucked toward upper teeth
            dy += h * 0.032 * mouthInfluence * lowerLipMask;
            dz -= bounds.headDepth * 0.045 * mouthInfluence * lowerLipMask;
            dy += h * 0.015 * mouthInfluence * upperLipMask;
            break;
          case 'viseme_V': // voiced F
            dy += h * 0.028 * mouthInfluence * lowerLipMask;
            dz -= bounds.headDepth * 0.038 * mouthInfluence * lowerLipMask;
            dy += h * 0.018 * mouthInfluence * upperLipMask;
            openJaw(0.1);
            break;
          case 'viseme_M': // bilabial pressed closed
            dy += (mY - by) * 0.46 * mouthInfluence;
            dz -= bounds.headDepth * 0.02 * mouthInfluence;
            break;
          case 'viseme_P': // bilabial crisp plosive
            dy += (mY - by) * 0.52 * mouthInfluence;
            dz += bounds.headDepth * 0.018 * mouthInfluence;
            break;
          case 'viseme_B': // bilabial voiced plosive
            dy += (mY - by) * 0.42 * mouthInfluence;
            dz += bounds.headDepth * 0.025 * mouthInfluence;
            dy += h * 0.01 * cheekInfl;
            break;
        }
      }

      target[i * 3] = bx + dx;
      target[i * 3 + 1] = by + dy;
      target[i * 3 + 2] = bz + dz;
    }

    const attr = new THREE.Float32BufferAttribute(target, 3);
    attr.name = name;
    morphAttrs.push(attr);
    dictionary[name] = tIdx;
  }

  geometry.morphAttributes.position = morphAttrs;
  geometry.morphTargetsRelative = false;
  return { names: [...ALL_FACIAL_TARGETS], dictionary };
}

/** Converts a French/English sentence into a timed sequence of 10-viseme keyframes */
export function textToLipSync(text: string, charsPerSecond = 13): LipSyncSequence {
  const clean = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const keyframes: LipSyncKeyframe[] = [];
  let time = 0;
  const step = 1 / Math.max(4, charsPerSecond);

  const mapChar = (ch: string, next: string): VisemeKey | null => {
    if (ch === 'o' && next === 'u') return 'U';
    if (ch === 'a') return 'A';
    if (ch === 'e') return 'E';
    if (ch === 'i' || ch === 'y') return 'I';
    if (ch === 'o') return 'O';
    if (ch === 'u' || ch === 'w') return 'U';
    if (ch === 'f') return 'F';
    if (ch === 'v') return 'V';
    if (ch === 'm') return 'M';
    if (ch === 'p') return 'P';
    if (ch === 'b') return 'B';
    // Approximate other consonants smoothly to nearest open shape
    if (/[szcdtlrn]/.test(ch)) return 'E';
    if (/[kgq]/.test(ch)) return 'A';
    return null;
  };

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1] ?? '';
    if (ch === ' ' || /[.,;:!?]/.test(ch)) {
      time += step * (ch === ' ' ? 0.55 : 1.15);
      continue;
    }
    const vis = mapChar(ch, next);
    if (vis) {
      if (ch === 'o' && next === 'u') i++;
      keyframes.push({ time, viseme: vis, weight: 0.92 });
      time += step * (/[aeiou]/.test(ch) ? 1.25 : 0.85);
    } else {
      time += step * 0.45;
    }
  }

  return {
    text,
    duration: Math.max(0.5, time + 0.25),
    keyframes,
  };
}

/** Evaluates smoothed viseme weights at time t inside a LipSyncSequence */
export function sampleLipSyncAt(
  sequence: LipSyncSequence,
  t: number
): Record<VisemeKey, number> {
  const out = {} as Record<VisemeKey, number>;
  for (const v of ALL_VISEMES) out[v] = 0;
  if (sequence.keyframes.length === 0) return out;

  const win = 0.14;
  for (const kf of sequence.keyframes) {
    const dist = Math.abs(t - kf.time);
    if (dist < win) {
      const w = falloff(dist, win) * kf.weight;
      if (w > out[kf.viseme]) out[kf.viseme] = w;
    }
  }
  return out;
}

/** Helper to map microphone / audio RMS & spectral energy to approximate visemes */
export function analyzeAudioEnergyToVisemes(
  frequencyData: Uint8Array
): Partial<Record<FacialTargetName, number>> {
  let low = 0;
  let mid = 0;
  let high = 0;
  const n = frequencyData.length;
  for (let i = 0; i < n; i++) {
    const v = frequencyData[i] / 255;
    if (i < n * 0.22) low += v;
    else if (i < n * 0.58) mid += v;
    else high += v;
  }
  low /= Math.max(1, n * 0.22);
  mid /= Math.max(1, n * 0.36);
  high /= Math.max(1, n * 0.42);
  const total = low * 0.5 + mid * 0.35 + high * 0.15;

  if (total < 0.04) {
    return { jawOpen: 0, viseme_A: 0, viseme_O: 0, viseme_E: 0, viseme_F: 0, viseme_M: 0.12 };
  }

  return {
    jawOpen: THREE.MathUtils.clamp(total * 1.15, 0, 0.85),
    viseme_A: THREE.MathUtils.clamp(mid * 1.3, 0, 0.9),
    viseme_O: THREE.MathUtils.clamp(low * 1.2, 0, 0.8),
    viseme_E: THREE.MathUtils.clamp((mid - low) * 1.4, 0, 0.7),
    viseme_F: THREE.MathUtils.clamp(high * 1.8, 0, 0.75),
    viseme_M: 0,
  };
}
