/**
 * Moonbloc 3D Engine — Age & Human Morphology Engine
 * Continuous anatomical interpolation across all human life stages:
 * infant -> baby -> toddler -> child -> preteen -> teen -> young_adult -> adult -> elder.
 * Pure TypeScript, zero React/DOM dependency.
 *
 * Never performs naive uniform scaling: adapts neurocranium-to-body ratio, eye vertical
 * position & size, cheek fullness, jaw/chin growth, brow ridge, nose bridge/length,
 * ear growth, neck length/thickness, sexual dimorphism onset through puberty,
 * abdomen softness, limb/hand/foot ratios, spine stoop/kyphosis, skin maturity,
 * and natural hair graying.
 */

import * as THREE from 'three';
import type { AgeGroup, BodyGender, CharacterSpec } from './types';

export interface AgeGroupMeta {
  id: AgeGroup;
  label: string;
  defaultAge: number;
  defaultHeightM: number;
  range: [number, number];
}

export const AGE_GROUPS: AgeGroupMeta[] = [
  { id: 'infant', label: 'Nourrisson (0–1 an)', defaultAge: 0.5, defaultHeightM: 0.72, range: [0, 1] },
  { id: 'baby', label: 'Bébé (1–2 ans)', defaultAge: 1.5, defaultHeightM: 0.84, range: [1, 2.5] },
  { id: 'toddler', label: 'Tout-petit (3–5 ans)', defaultAge: 4, defaultHeightM: 1.04, range: [2.5, 5.5] },
  { id: 'child', label: 'Enfant (6–9 ans)', defaultAge: 7.5, defaultHeightM: 1.26, range: [5.5, 9.5] },
  { id: 'preteen', label: 'Pré-ado (10–12 ans)', defaultAge: 11, defaultHeightM: 1.46, range: [9.5, 12.5] },
  { id: 'teen', label: 'Adolescent (13–17 ans)', defaultAge: 15, defaultHeightM: 1.66, range: [12.5, 17.5] },
  { id: 'young_adult', label: 'Jeune adulte (18–25)', defaultAge: 22, defaultHeightM: 1.76, range: [17.5, 25.5] },
  { id: 'adult', label: 'Adulte (26–59 ans)', defaultAge: 34, defaultHeightM: 1.78, range: [25.5, 59.5] },
  { id: 'elder', label: 'Senior (60–95 ans)', defaultAge: 72, defaultHeightM: 1.71, range: [59.5, 95] },
];

export interface MorphologyProfile {
  age: number;
  ageGroup: AgeGroup;
  gender: BodyGender;
  /** Number of head heights fitting into total stature (~4.0 infant .. ~7.4 adult .. ~7.1 elder) */
  headDivisor: number;
  /** Neurocranium width & depth exaggeration (larger rounded skull on babies/children) */
  craniumScaleX: number;
  craniumScaleY: number;
  craniumScaleZ: number;
  /** Midface/lower-face vertical compactness (smaller jaw relative to cranium on young ages) */
  faceCompactness: number;
  /** Eye radius scale relative to head width */
  eyeRadiusMul: number;
  /** Eye vertical fraction inside head box (lower on infants ~0.43 .. higher on adults ~0.51) */
  eyeYRatio: number;
  /** Cheek fat pad fullness bonus (0..1) */
  cheekPadBonus: number;
  /** Jaw & gonial angle definition (0.45 baby .. 1.0 adult .. 0.88 elder) */
  jawDefinition: number;
  /** Chin projection multiplier */
  chinProjMul: number;
  /** Supraorbital brow ridge strength (0.15 infant .. 1.0 adult male) */
  browRidgeStrength: number;
  /** Nose length multiplier */
  noseLengthMul: number;
  /** Nose bridge projection multiplier */
  noseBridgeMul: number;
  /** Nose width multiplier */
  noseWidthMul: number;
  /** Ear size multiplier (slightly larger in children relative to face & elders due to growth) */
  earScaleMul: number;
  /** Neck length fraction relative to head height */
  neckLenMul: number;
  /** Neck thickness multiplier relative to stature */
  neckRadiusMul: number;
  /** Onset of sexual dimorphism (shoulders/hips/chest/bust/Adam's apple) 0..1 */
  dimorphismFactor: number;
  /** Shoulder half-width base fraction of H */
  baseShoulderFrac: number;
  /** Hip half-width base fraction of H */
  baseHipFrac: number;
  /** Hips vertical center as fraction of H (~0.45 infant .. ~0.515 adult) */
  hipsYFrac: number;
  /** Abdomen softness / rounded belly volume (babies & older adults) */
  bellySoftness: number;
  /** Limb softness/chubbiness multiplier */
  limbSoftness: number;
  /** Hand size multiplier relative to stature */
  handScaleMul: number;
  /** Foot size multiplier relative to stature */
  footScaleMul: number;
  /** Slight forward thoracic/cervical stoop in radians (elders) */
  spineStoopRad: number;
  /** Additional skin roughness shift (-0.04 baby soft .. +0.07 elder matte dry) */
  skinRoughnessDelta: number;
  /** Subtle elder/mature nasolabial depth (0..1) */
  nasolabialDepth: number;
  /** Subtle cheek/jowl gravity softening in elders (0..1) */
  jowlSoftness: number;
  /** Natural forehead inclination default (-0.3 infant bossing .. +0.35 adult male) */
  foreheadSlopeDefault: number;
  /** Posterior occipital cranial projection multiplier */
  occipitalProj: number;
  /** Parietal cranial bossing relative to frontal width */
  parietalBroadness: number;
  /** Temporal fossa concavity strength (0 infant .. 0.85 elder) */
  temporalHollow: number;
  /** Submalar/buccal hollow contrast (-0.35 infant Bichat .. +0.75 elder) */
  buccalHollow: number;
  /** Suboccipital & submental undercut crispness (0.45 infant .. 1.0 adult) */
  nuchalUndercut: number;
  /** Suggested natural hair graying blend (0..1, mostly >52 years) */
  naturalGraying: number;
  /** Animation energy multiplier (1.18 child .. 1.0 adult .. 0.68 elder) */
  motionEnergy: number;
}

interface AnchorRow {
  age: number;
  headDivisor: number;
  craniumScaleX: number;
  craniumScaleY: number;
  craniumScaleZ: number;
  faceCompactness: number;
  eyeRadiusMul: number;
  eyeYRatio: number;
  cheekPadBonus: number;
  jawDefinition: number;
  chinProjMul: number;
  browRidgeStrength: number;
  noseLengthMul: number;
  noseBridgeMul: number;
  noseWidthMul: number;
  earScaleMul: number;
  neckLenMul: number;
  neckRadiusMul: number;
  dimorphismFactor: number;
  hipsYFrac: number;
  bellySoftness: number;
  limbSoftness: number;
  handScaleMul: number;
  footScaleMul: number;
  spineStoopRad: number;
  skinRoughnessDelta: number;
  nasolabialDepth: number;
  jowlSoftness: number;
  foreheadSlopeDefault: number;
  occipitalProj: number;
  parietalBroadness: number;
  temporalHollow: number;
  buccalHollow: number;
  nuchalUndercut: number;
  naturalGraying: number;
  motionEnergy: number;
}

const ANCHORS: AnchorRow[] = [
  {
    age: 0.5, // Infant (Pixar baby appeal)
    headDivisor: 3.35,
    craniumScaleX: 1.14, craniumScaleY: 1.07, craniumScaleZ: 1.08,
    faceCompactness: 0.66,
    eyeRadiusMul: 1.28, eyeYRatio: 0.428,
    cheekPadBonus: 0.96, jawDefinition: 0.34, chinProjMul: 0.72, browRidgeStrength: 0.1,
    noseLengthMul: 0.64, noseBridgeMul: 0.58, noseWidthMul: 1.04,
    earScaleMul: 1.06,
    neckLenMul: 0.48, neckRadiusMul: 1.08,
    dimorphismFactor: 0.04,
    hipsYFrac: 0.435, bellySoftness: 0.84, limbSoftness: 1.22,
    handScaleMul: 1.14, footScaleMul: 1.12,
    spineStoopRad: 0.0, skinRoughnessDelta: -0.06,
    nasolabialDepth: 0.0, jowlSoftness: 0.0,
    foreheadSlopeDefault: -0.32, occipitalProj: 1.1, parietalBroadness: 1.12, temporalHollow: 0.0, buccalHollow: -0.42, nuchalUndercut: 0.45,
    naturalGraying: 0.0, motionEnergy: 0.92,
  },
  {
    age: 2, // Baby
    headDivisor: 3.65,
    craniumScaleX: 1.11, craniumScaleY: 1.06, craniumScaleZ: 1.06,
    faceCompactness: 0.72,
    eyeRadiusMul: 1.24, eyeYRatio: 0.442,
    cheekPadBonus: 0.82, jawDefinition: 0.42, chinProjMul: 0.78, browRidgeStrength: 0.14,
    noseLengthMul: 0.7, noseBridgeMul: 0.64, noseWidthMul: 1.02,
    earScaleMul: 1.08,
    neckLenMul: 0.58, neckRadiusMul: 1.02,
    dimorphismFactor: 0.06,
    hipsYFrac: 0.455, bellySoftness: 0.64, limbSoftness: 1.14,
    handScaleMul: 1.13, footScaleMul: 1.12,
    spineStoopRad: 0.0, skinRoughnessDelta: -0.05,
    nasolabialDepth: 0.0, jowlSoftness: 0.0,
    foreheadSlopeDefault: -0.22, occipitalProj: 1.07, parietalBroadness: 1.09, temporalHollow: 0.02, buccalHollow: -0.32, nuchalUndercut: 0.54,
    naturalGraying: 0.0, motionEnergy: 1.16,
  },
  {
    age: 4.5, // Toddler
    headDivisor: 4.05,
    craniumScaleX: 1.08, craniumScaleY: 1.04, craniumScaleZ: 1.04,
    faceCompactness: 0.79,
    eyeRadiusMul: 1.19, eyeYRatio: 0.454,
    cheekPadBonus: 0.62, jawDefinition: 0.5, chinProjMul: 0.84, browRidgeStrength: 0.2,
    noseLengthMul: 0.76, noseBridgeMul: 0.72, noseWidthMul: 0.98,
    earScaleMul: 1.1,
    neckLenMul: 0.68, neckRadiusMul: 0.96,
    dimorphismFactor: 0.1,
    hipsYFrac: 0.474, bellySoftness: 0.36, limbSoftness: 1.05,
    handScaleMul: 1.12, footScaleMul: 1.11,
    spineStoopRad: 0.0, skinRoughnessDelta: -0.04,
    nasolabialDepth: 0.0, jowlSoftness: 0.0,
    foreheadSlopeDefault: -0.1, occipitalProj: 1.05, parietalBroadness: 1.06, temporalHollow: 0.05, buccalHollow: -0.18, nuchalUndercut: 0.64,
    naturalGraying: 0.0, motionEnergy: 1.24,
  },
  {
    age: 8, // Child
    headDivisor: 4.38,
    craniumScaleX: 1.04, craniumScaleY: 1.02, craniumScaleZ: 1.02,
    faceCompactness: 0.86,
    eyeRadiusMul: 1.14, eyeYRatio: 0.466,
    cheekPadBonus: 0.44, jawDefinition: 0.58, chinProjMul: 0.9, browRidgeStrength: 0.28,
    noseLengthMul: 0.82, noseBridgeMul: 0.8, noseWidthMul: 0.96,
    earScaleMul: 1.12,
    neckLenMul: 0.78, neckRadiusMul: 0.9,
    dimorphismFactor: 0.16,
    hipsYFrac: 0.492, bellySoftness: 0.14, limbSoftness: 0.98,
    handScaleMul: 1.12, footScaleMul: 1.12,
    spineStoopRad: 0.0, skinRoughnessDelta: -0.03,
    nasolabialDepth: 0.0, jowlSoftness: 0.0,
    foreheadSlopeDefault: -0.02, occipitalProj: 1.02, parietalBroadness: 1.04, temporalHollow: 0.08, buccalHollow: -0.06, nuchalUndercut: 0.74,
    naturalGraying: 0.0, motionEnergy: 1.2,
  },
  {
    age: 12, // Preteen
    headDivisor: 4.68,
    craniumScaleX: 1.02, craniumScaleY: 1.01, craniumScaleZ: 1.01,
    faceCompactness: 0.92,
    eyeRadiusMul: 1.09, eyeYRatio: 0.474,
    cheekPadBonus: 0.34, jawDefinition: 0.66, chinProjMul: 0.94, browRidgeStrength: 0.38,
    noseLengthMul: 0.86, noseBridgeMul: 0.86, noseWidthMul: 0.95,
    earScaleMul: 1.1,
    neckLenMul: 0.86, neckRadiusMul: 0.87,
    dimorphismFactor: 0.38,
    hipsYFrac: 0.5, bellySoftness: 0.05, limbSoftness: 0.95,
    handScaleMul: 1.12, footScaleMul: 1.12,
    spineStoopRad: 0.0, skinRoughnessDelta: -0.02,
    nasolabialDepth: 0.0, jowlSoftness: 0.0,
    foreheadSlopeDefault: 0.06, occipitalProj: 1.01, parietalBroadness: 1.02, temporalHollow: 0.1, buccalHollow: 0.0, nuchalUndercut: 0.82,
    naturalGraying: 0.0, motionEnergy: 1.12,
  },
  {
    age: 16, // Teen
    headDivisor: 4.95,
    craniumScaleX: 1.0, craniumScaleY: 1.0, craniumScaleZ: 1.0,
    faceCompactness: 0.96,
    eyeRadiusMul: 1.05, eyeYRatio: 0.48,
    cheekPadBonus: 0.26, jawDefinition: 0.74, chinProjMul: 0.98, browRidgeStrength: 0.5,
    noseLengthMul: 0.9, noseBridgeMul: 0.92, noseWidthMul: 0.95,
    earScaleMul: 1.08,
    neckLenMul: 0.92, neckRadiusMul: 0.86,
    dimorphismFactor: 0.76,
    hipsYFrac: 0.506, bellySoftness: 0.0, limbSoftness: 0.96,
    handScaleMul: 1.12, footScaleMul: 1.11,
    spineStoopRad: 0.0, skinRoughnessDelta: -0.01,
    nasolabialDepth: 0.0, jowlSoftness: 0.0,
    foreheadSlopeDefault: 0.1, occipitalProj: 1.0, parietalBroadness: 1.01, temporalHollow: 0.12, buccalHollow: 0.05, nuchalUndercut: 0.88,
    naturalGraying: 0.0, motionEnergy: 1.08,
  },
  {
    age: 24, // Young adult
    headDivisor: 5.15,
    craniumScaleX: 1.0, craniumScaleY: 1.0, craniumScaleZ: 1.0,
    faceCompactness: 0.98,
    eyeRadiusMul: 1.02, eyeYRatio: 0.484,
    cheekPadBonus: 0.22, jawDefinition: 0.8, chinProjMul: 1.0, browRidgeStrength: 0.58,
    noseLengthMul: 0.92, noseBridgeMul: 0.96, noseWidthMul: 0.95,
    earScaleMul: 1.08,
    neckLenMul: 0.95, neckRadiusMul: 0.88,
    dimorphismFactor: 1.0,
    hipsYFrac: 0.51, bellySoftness: 0.0, limbSoftness: 0.98,
    handScaleMul: 1.12, footScaleMul: 1.1,
    spineStoopRad: 0.0, skinRoughnessDelta: 0.0,
    nasolabialDepth: 0.04, jowlSoftness: 0.0,
    foreheadSlopeDefault: 0.12, occipitalProj: 1.0, parietalBroadness: 1.0, temporalHollow: 0.14, buccalHollow: 0.08, nuchalUndercut: 0.92,
    naturalGraying: 0.0, motionEnergy: 1.02,
  },
  {
    age: 42, // Adult
    headDivisor: 5.2,
    craniumScaleX: 1.0, craniumScaleY: 1.0, craniumScaleZ: 1.0,
    faceCompactness: 0.99,
    eyeRadiusMul: 1.0, eyeYRatio: 0.484,
    cheekPadBonus: 0.18, jawDefinition: 0.82, chinProjMul: 1.0, browRidgeStrength: 0.62,
    noseLengthMul: 0.94, noseBridgeMul: 0.98, noseWidthMul: 0.98,
    earScaleMul: 1.1,
    neckLenMul: 0.92, neckRadiusMul: 0.9,
    dimorphismFactor: 1.0,
    hipsYFrac: 0.508, bellySoftness: 0.12, limbSoftness: 1.0,
    handScaleMul: 1.12, footScaleMul: 1.1,
    spineStoopRad: 0.012, skinRoughnessDelta: 0.015,
    nasolabialDepth: 0.18, jowlSoftness: 0.1,
    foreheadSlopeDefault: 0.14, occipitalProj: 1.0, parietalBroadness: 1.0, temporalHollow: 0.16, buccalHollow: 0.12, nuchalUndercut: 0.9,
    naturalGraying: 0.08, motionEnergy: 0.96,
  },
  {
    age: 62, // Early elder (lovable Pixar elder like Carl/Up or Geppetto)
    headDivisor: 5.05,
    craniumScaleX: 1.01, craniumScaleY: 0.99, craniumScaleZ: 1.0,
    faceCompactness: 0.98,
    eyeRadiusMul: 0.97, eyeYRatio: 0.482,
    cheekPadBonus: 0.16, jawDefinition: 0.78, chinProjMul: 0.98, browRidgeStrength: 0.68,
    noseLengthMul: 0.98, noseBridgeMul: 1.02, noseWidthMul: 1.02,
    earScaleMul: 1.16,
    neckLenMul: 0.88, neckRadiusMul: 0.92,
    dimorphismFactor: 0.9,
    hipsYFrac: 0.502, bellySoftness: 0.24, limbSoftness: 0.97,
    handScaleMul: 1.14, footScaleMul: 1.1,
    spineStoopRad: 0.055, skinRoughnessDelta: 0.035,
    nasolabialDepth: 0.34, jowlSoftness: 0.3,
    foreheadSlopeDefault: 0.16, occipitalProj: 0.99, parietalBroadness: 1.0, temporalHollow: 0.2, buccalHollow: 0.18, nuchalUndercut: 0.84,
    naturalGraying: 0.52, motionEnergy: 0.82,
  },
  {
    age: 82, // Elder
    headDivisor: 4.9,
    craniumScaleX: 1.01, craniumScaleY: 0.98, craniumScaleZ: 1.0,
    faceCompactness: 0.96,
    eyeRadiusMul: 0.95, eyeYRatio: 0.48,
    cheekPadBonus: 0.14, jawDefinition: 0.74, chinProjMul: 0.96, browRidgeStrength: 0.72,
    noseLengthMul: 1.02, noseBridgeMul: 1.04, noseWidthMul: 1.04,
    earScaleMul: 1.22,
    neckLenMul: 0.82, neckRadiusMul: 0.9,
    dimorphismFactor: 0.78,
    hipsYFrac: 0.498, bellySoftness: 0.32, limbSoftness: 0.94,
    handScaleMul: 1.15, footScaleMul: 1.1,
    spineStoopRad: 0.115, skinRoughnessDelta: 0.05,
    nasolabialDepth: 0.46, jowlSoftness: 0.46,
    foreheadSlopeDefault: 0.18, occipitalProj: 0.98, parietalBroadness: 1.0, temporalHollow: 0.24, buccalHollow: 0.22, nuchalUndercut: 0.78,
    naturalGraying: 0.88, motionEnergy: 0.68,
  },
];

export function ageToAgeGroup(age: number): AgeGroup {
  if (age < 1) return 'infant';
  if (age < 2.5) return 'baby';
  if (age < 5.5) return 'toddler';
  if (age < 9.5) return 'child';
  if (age < 12.5) return 'preteen';
  if (age < 17.5) return 'teen';
  if (age < 25.5) return 'young_adult';
  if (age < 59.5) return 'adult';
  return 'elder';
}

export function getAgeGroupDefaultAge(group: AgeGroup): number {
  return AGE_GROUPS.find((g) => g.id === group)?.defaultAge ?? 28;
}

export function getAgeGroupDefaultHeight(group: AgeGroup, gender: BodyGender = 'male'): number {
  const base = AGE_GROUPS.find((g) => g.id === group)?.defaultHeightM ?? 1.76;
  if (group === 'infant' || group === 'baby' || group === 'toddler' || group === 'child' || group === 'preteen') {
    return base;
  }
  if (gender === 'female') return Number((base - 0.11).toFixed(2));
  if (gender === 'neutral') return Number((base - 0.05).toFixed(2));
  return base;
}

export function resolveBodyGender(spec: CharacterSpec): BodyGender {
  if (spec.body.gender) return spec.body.gender;
  if (spec.body.build === 'curvy') return 'female';
  return 'male';
}

export function resolveAge(spec: CharacterSpec): { age: number; ageGroup: AgeGroup } {
  if (typeof spec.body.age === 'number' && Number.isFinite(spec.body.age)) {
    const clamped = THREE.MathUtils.clamp(spec.body.age, 0.25, 95);
    return { age: clamped, ageGroup: spec.body.ageGroup ?? ageToAgeGroup(clamped) };
  }
  if (spec.body.ageGroup) {
    return { age: getAgeGroupDefaultAge(spec.body.ageGroup), ageGroup: spec.body.ageGroup };
  }
  if (spec.archetype === 'youth') {
    return { age: 12.5, ageGroup: 'preteen' };
  }
  return { age: 28, ageGroup: 'adult' };
}

function interpolateAnchors(age: number): AnchorRow {
  if (age <= ANCHORS[0].age) return { ...ANCHORS[0], age };
  const last = ANCHORS[ANCHORS.length - 1];
  if (age >= last.age) return { ...last, age };

  for (let i = 0; i < ANCHORS.length - 1; i++) {
    const a = ANCHORS[i];
    const b = ANCHORS[i + 1];
    if (age >= a.age && age <= b.age) {
      const t = (age - a.age) / Math.max(1e-5, b.age - a.age);
      const s = t * t * (3 - 2 * t);
      const out = {} as AnchorRow;
      (Object.keys(a) as Array<keyof AnchorRow>).forEach((k) => {
        out[k] = THREE.MathUtils.lerp(a[k], b[k], s);
      });
      out.age = age;
      return out;
    }
  }
  return { ...ANCHORS[6], age };
}

export function computeMorphologyProfile(spec: CharacterSpec): MorphologyProfile {
  const gender = resolveBodyGender(spec);
  const { age, ageGroup } = resolveAge(spec);
  const row = interpolateAnchors(age);

  const isMale = gender === 'male';
  const isFemale = gender === 'female';
  const d = row.dimorphismFactor;

  // Stylized Pixar shoulder/hip appeal: sleek waist/shoulders for silhouette readability
  const neutralShoulder = 0.095;
  const adultShoulder = isMale ? 0.108 : isFemale ? 0.088 : 0.097;
  const baseShoulderFrac = THREE.MathUtils.lerp(neutralShoulder, adultShoulder, d);

  const neutralHip = 0.06;
  const adultHip = isMale ? 0.055 : isFemale ? 0.068 : 0.06;
  const baseHipFrac = THREE.MathUtils.lerp(neutralHip, adultHip, d);

  const headSexAdj = (isMale ? 0.08 : isFemale ? -0.08 : 0) * d;
  const eyeYRatio = row.eyeYRatio + (isMale ? 0.004 : isFemale ? -0.004 : 0) * d;

  return {
    age,
    ageGroup,
    gender,
    headDivisor: row.headDivisor + headSexAdj,
    craniumScaleX: row.craniumScaleX,
    craniumScaleY: row.craniumScaleY,
    craniumScaleZ: row.craniumScaleZ,
    faceCompactness: row.faceCompactness,
    eyeRadiusMul: row.eyeRadiusMul * (isFemale ? 1.0 + 0.08 * d : 1.0),
    eyeYRatio,
    cheekPadBonus: row.cheekPadBonus,
    jawDefinition: row.jawDefinition * (isMale ? 1.0 + 0.05 * d : isFemale ? 1.0 - 0.1 * d : 1.0),
    chinProjMul: row.chinProjMul * (isMale ? 1.0 + 0.03 * d : isFemale ? 1.0 - 0.04 * d : 1.0),
    browRidgeStrength: row.browRidgeStrength * (isMale ? 1.0 : isFemale ? 0.48 : 0.72),
    noseLengthMul: row.noseLengthMul,
    noseBridgeMul: row.noseBridgeMul * (isMale ? 1.0 + 0.04 * d : isFemale ? 1.0 - 0.08 * d : 1.0),
    noseWidthMul: row.noseWidthMul,
    earScaleMul: row.earScaleMul,
    neckLenMul: row.neckLenMul * (isMale ? 0.96 : isFemale ? 1.08 : 1.02),
    neckRadiusMul: row.neckRadiusMul * (isMale ? 1.0 + 0.06 * d : isFemale ? 1.0 - 0.12 * d : 1.0),
    dimorphismFactor: d,
    baseShoulderFrac,
    baseHipFrac,
    hipsYFrac: row.hipsYFrac + (isMale ? 0.004 : isFemale ? -0.005 : 0) * d,
    bellySoftness: row.bellySoftness,
    limbSoftness: row.limbSoftness,
    handScaleMul: row.handScaleMul,
    footScaleMul: row.footScaleMul,
    spineStoopRad: row.spineStoopRad,
    skinRoughnessDelta: row.skinRoughnessDelta,
    nasolabialDepth: row.nasolabialDepth,
    jowlSoftness: row.jowlSoftness,
    foreheadSlopeDefault: row.foreheadSlopeDefault + (isMale ? 0.08 : isFemale ? -0.08 : 0) * d,
    occipitalProj: row.occipitalProj,
    parietalBroadness: row.parietalBroadness,
    temporalHollow: row.temporalHollow,
    buccalHollow: row.buccalHollow + (isMale ? 0.04 : isFemale ? -0.06 : 0) * d,
    nuchalUndercut: row.nuchalUndercut,
    naturalGraying: row.naturalGraying,
    motionEnergy: row.motionEnergy,
  };
}
