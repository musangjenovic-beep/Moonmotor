/**
 * Moonbloc 3D Engine — Character Modeling Engine (V3 Unified SDF Anatomy)
 * Seamless organic human anatomy driven by Smooth-Minimum (smin) SDFs:
 * - Classical 7.45-head adult proportions with graceful S-curve posture
 * - Sculpted face with balanced mid-head eye placement, warm hugging eyelids,
 *   soft integrated vermilion lips, gentle jawline, cheeks, and natural nose
 * - Single-SDF continuous anatomical 5-finger hands (zero separate floating
 *   knuckle spheres or detached finger tubes!) aligned 1:1 with forearm & bones
 * - Single-SDF unified 5-toe feet resting flush at y = 0
 * - Seamless torso/shoulder/arm/leg bodySDF exported directly to ClothingEngine
 */

import * as THREE from 'three';
import {
  createVariableTube,
  extractSurfaceNetsSDF,
  mergeNormalizedGeometries,
  sdCapsule,
  sdEllipsoid,
  sdRoundCone,
  smax,
  smin,
} from './GeometryEngine';
import { MaterialEngine } from './MaterialEngine';
import {
  DEFAULT_QUALITY_CONFIG,
  computeAdaptiveResolution,
  computeAdaptiveSegments,
  computeAdaptiveSmoothIterations,
  type QualityConfig,
} from './QualityProfile';
import { buildHairGroup } from './HairEngine';
import { buildClothingParts, type BodySdfFn } from './ClothingEngine';
import {
  bindProceduralSkinWeights,
  createHumanoidSkeleton,
  type HumanoidLandmarks,
  type RigBuildResult,
} from './SkeletonEngine';
import { generateFaceMorphTargets } from './FacialEngine';
import type { BodyGender, CharacterSpec, FacialTargetName } from './types';

/** Resolves anatomical sex dimorphism from explicit body.gender or build fallback */
export function resolveBodyGender(spec: CharacterSpec): BodyGender {
  if (spec.body.gender) return spec.body.gender;
  if (spec.body.build === 'curvy') return 'female';
  return 'male';
}

export interface BuiltCharacter {
  root: THREE.Group;
  rig: RigBuildResult;
  headMesh: THREE.SkinnedMesh;
  bodyMesh: THREE.SkinnedMesh;
  eyeLeftGroup: THREE.Group;
  eyeRightGroup: THREE.Group;
  eyelidTopLeft: THREE.Mesh;
  eyelidTopRight: THREE.Mesh;
  eyelidBotLeft: THREE.Mesh;
  eyelidBotRight: THREE.Mesh;
  browLeft: THREE.Mesh;
  browRight: THREE.Mesh;
  lowerTeethGroup: THREE.Group;
  tongueMesh: THREE.Mesh;
  hairGroup: THREE.Group;
  clothingGroup: THREE.Group;
  skinnedMeshes: THREE.SkinnedMesh[];
  morphMeshes: THREE.Mesh[];
  landmarks: HumanoidLandmarks;
  headWidth: number;
  headHeight: number;
  headDepth: number;
  dispose: () => void;
}

/** Sex-dimorphic classical human proportions (~7.65 heads male, ~7.35 heads female) */
export function computeLandmarks(spec: CharacterSpec): HumanoidLandmarks {
  const H = spec.body.height;
  const gender = resolveBodyGender(spec);
  const isMale = gender === 'male';
  const isFemale = gender === 'female';

  const buildMul =
    spec.body.build === 'slim' ? 0.89
    : spec.body.build === 'athletic' ? 1.04
    : spec.body.build === 'broad' ? 1.1
    : spec.body.build === 'curvy' ? 1.01
    : 1.0;

  const legFactor = spec.body.limbLength;
  // Grounded realistic human head-to-body ratio (male ~7.35, female ~7.25)
  const headDivisor = isMale ? 7.35 : isFemale ? 7.25 : 7.3;
  const headUnit = (H / headDivisor) * spec.body.headScale;
  const headH = headUnit * spec.head.height;
  const headW = headUnit * (isMale ? 0.74 : 0.71) * spec.head.width;
  const headD = headUnit * (isMale ? 0.86 : 0.82) * spec.head.depth;

  const headTopY = H;
  const headBaseY = H - headH;
  // Clean exposed cylindrical neck (male shorter/stronger, female slightly slenderer/longer)
  const neckLen = headH * (isMale ? 0.36 : 0.4);
  const neckY = headBaseY - neckLen * 0.38;
  const headY = headBaseY + headH * 0.12;
  const shoulderY = headBaseY - neckLen * 0.94;
  const spine2Y = shoulderY - H * 0.082;
  const spine1Y = shoulderY - H * 0.172;
  const spineY = shoulderY - H * 0.258;
  const hipsY = H * ((isMale ? 0.515 : 0.505) + (legFactor - 1) * 0.075);
  const kneeY = hipsY * 0.54;
  const ankleY = H * 0.044;

  // Natural sexual dimorphism: Male broad biacromial shoulders / lean pelvis; Female softer shoulders / wider hips
  const baseShoulder = isMale ? 0.106 : isFemale ? 0.091 : 0.099;
  const shoulderX = H * baseShoulder * spec.body.shoulderWidth * buildMul;
  const upperArmLen = H * 0.17 * legFactor;
  const foreArmLen = H * 0.146 * legFactor;
  const handLen = H * (isMale ? 0.102 : 0.092) * Math.sqrt(spec.body.headScale * 0.6 + 0.4);

  // Relaxed natural standing A-pose hang
  const armAngle = isMale ? 0.23 : 0.21;
  const elbowX = shoulderX + Math.sin(armAngle) * upperArmLen;
  const elbowY = shoulderY - Math.cos(armAngle) * upperArmLen;
  const wristAngle = isMale ? 0.19 : 0.17;
  const wristX = elbowX + Math.sin(wristAngle) * foreArmLen;
  const wristY = elbowY - Math.cos(wristAngle) * foreArmLen;

  const baseHip = isMale ? 0.056 : isFemale ? 0.066 : 0.06;
  const hipX = H * baseHip * spec.body.hipWidth * (isFemale && spec.body.build === 'curvy' ? 1.05 : 1.0);
  const footLen = H * (isMale ? 0.132 : 0.122);

  return {
    hipsY, spineY, spine1Y, spine2Y, neckY, headY, headTopY,
    jawY: headBaseY + headH * 0.23,
    jawZ: headD * 0.08,
    eyeY: headBaseY + headH * (isMale ? 0.515 : 0.505) + spec.eyes.verticalOffset,
    eyeZ: headD * 0.345,
    eyeX: headW * 0.192 * spec.eyes.spacing,
    shoulderX, shoulderY, elbowX, elbowY, wristX, wristY, handLen,
    hipX, kneeY, ankleY, footLen, totalHeight: H,
  };
}

/* ============================================================================
 * 1. REFINED ANATOMICAL HEAD & FACE SDF (Strong Planar Male / Soft Female)
 * ============================================================================ */

function buildSculptedHeadSDF(
  spec: CharacterSpec,
  headW: number,
  headH: number,
  headD: number,
  quality: QualityConfig
): THREE.BufferGeometry {
  const gender = resolveBodyGender(spec);
  const isMale = gender === 'male';
  const skull = spec.head.skullShape;
  const jawMul = spec.head.jawWidth;
  const chinMul = spec.head.chinLength;
  const cheek = spec.head.cheekboneFullness;
  const forehead = spec.head.foreheadHeight;

  const eyeX = headW * 0.192 * spec.eyes.spacing;
  const eyeY = headH * (isMale ? 0.515 : 0.505) + spec.eyes.verticalOffset;

  const n = spec.nose;
  const noseW = headW * (isMale ? 0.088 : 0.076) * n.width;
  const noseTopY = headH * (isMale ? 0.512 : 0.5) + (n.length - 1) * headH * 0.02;
  const noseTipY = headH * 0.365 + n.tipLift * headH * 0.015;
  const noseRootZ = headD * (isMale ? 0.39 : 0.372);
  const noseTipZ = headD * ((isMale ? 0.488 : 0.46) + 0.036 * (n.bridgeHeight - 1));

  const m = spec.mouth;
  const mouthY = headH * 0.242 + m.verticalOffset;
  const mouthHalfW = headW * (isMale ? 0.158 : 0.146) * m.width * (m.shape === 'wide' ? 1.1 : 1.0);
  const lipT = headH * (isMale ? 0.016 : 0.018) * m.lipThickness * (m.shape === 'full' ? 1.16 : m.shape === 'thin' ? 0.74 : 1.0);

  const craniumRX = headW * 0.485 * (skull === 'round' ? 1.03 : skull === 'long' ? 0.94 : skull === 'heart' ? 1.05 : 1.0);
  const craniumRY = headH * 0.398 * (skull === 'long' ? 1.02 : skull === 'round' ? 0.97 : 1.0);
  const craniumRZ = headD * 0.49 * (skull === 'round' ? 1.02 : 1.0);

  // Key male/female fix: natural gonial corner sitting inside cheekbone width
  const gonialX = headW * (isMale ? 0.335 : 0.322) * THREE.MathUtils.clamp(jawMul, 0.88, 1.12) * (skull === 'square' ? 1.05 : skull === 'heart' ? 0.94 : 1.0);
  const gonialY = headH * (isMale ? 0.275 : 0.295);
  const chinZ = headD * (isMale ? 0.352 : 0.33) * THREE.MathUtils.clamp(chinMul, 0.9, 1.1);

  const sdf = (ax: number, y: number, z: number): number => {
    // 1. Cranium + rounded occiput (compact natural braincase, zero egghead dome!)
    let d = sdEllipsoid(ax, y, z, 0, headH * 0.568, -headD * 0.058, craniumRX, craniumRY, craniumRZ);
    const occiput = sdEllipsoid(ax, y, z, 0, headH * 0.5, -headD * 0.155, craniumRX * 0.86, headH * 0.29, headD * 0.35);
    d = smin(d, occiput, headW * 0.12);

    // 2. Upright forehead plane (balanced height, never alien domed!)
    const frontal = sdEllipsoid(ax, y, z, 0, headH * 0.648, headD * 0.155, craniumRX * 0.85, headH * 0.185 * forehead, headD * 0.3);
    d = smin(d, frontal, headW * 0.095);

    // Subtle flat temple plane framing eyebrows
    const temple = sdEllipsoid(ax, y, z, headW * 0.535, headH * 0.565, headD * 0.16, headW * 0.072, headH * 0.14, headD * 0.15);
    d = smax(d, -temple, headW * 0.078);

    // 3. Facial skeleton / maxilla cylinder (healthy full adult face plane on both sexes!)
    const midface = sdEllipsoid(ax, y, z, 0, headH * 0.39, headD * 0.09, headW * (isMale ? 0.402 : 0.388), headH * 0.275, headD * 0.34);
    d = smin(d, midface, headW * 0.095);

    // 4. Sculpted zygomatic arch
    const zygoma = sdRoundCone(
      ax, y, z,
      headW * 0.185, headH * 0.415, headD * 0.28,
      headW * (isMale ? 0.392 : 0.372), headH * 0.442, headD * 0.045,
      headW * (isMale ? 0.088 : 0.096 + cheek * 0.015),
      headW * (isMale ? 0.078 : 0.082)
    );
    d = smin(d, zygoma, headW * 0.078);

    // 5. Crisp continuous lateral cheek/masseter wall
    const jawWall = sdRoundCone(
      ax, y, z,
      headW * (isMale ? 0.365 : 0.345), headH * 0.405, headD * 0.02,
      gonialX, gonialY, -headD * 0.005,
      headW * (isMale ? 0.094 : 0.088),
      headW * (isMale ? 0.082 : 0.076)
    );
    d = smin(d, jawWall, headW * 0.08);

    // Clean mandibular body curving smoothly forward from gonial corner to chin
    const jawBody = sdRoundCone(
      ax, y, z,
      gonialX, gonialY, 0.0,
      headW * (isMale ? 0.1 : 0.072), headH * (isMale ? 0.118 : 0.128), chinZ - headD * 0.02,
      headW * (isMale ? 0.08 : 0.074),
      headW * (isMale ? 0.076 : 0.068)
    );
    d = smin(d, jawBody, headW * 0.074);

    // Healthy buccal cheek fullness (fixes gaunt sunken cheeks on both Malik and Clara!)
    const cheekFill = sdEllipsoid(
      ax, y, z,
      headW * 0.195, headH * 0.31, headD * 0.19,
      headW * (isMale ? 0.15 : 0.162),
      headH * 0.145,
      headD * (isMale ? 0.16 : 0.172)
    );
    d = smin(d, cheekFill, headW * 0.09);

    // Crisp chin projection (squared firm male, soft rounded oval female — zero witch chin!)
    const chin = sdEllipsoid(
      ax, y, z,
      0, headH * (isMale ? 0.106 : 0.132), chinZ,
      headW * (isMale ? (skull === 'square' ? 0.13 : 0.118) : 0.118),
      headH * (isMale ? 0.066 : 0.068),
      headD * (isMale ? 0.098 : 0.088)
    );
    d = smin(d, chin, headW * 0.066);

    // Firm integrated oral barrel (muzzle curves cleanly behind closed lips!)
    const muzzle = sdEllipsoid(ax, y, z, 0, mouthY + headH * 0.015, headD * 0.26, headW * 0.205, headH * 0.115, headD * 0.17);
    d = smin(d, muzzle, headW * 0.072);

    // 6. Prominent Supraorbital Brow Ridge (stronger flatter horizontal shelf on male!)
    const browRidge = sdRoundCone(
      ax, y, z,
      0, eyeY + headH * 0.068, headD * (isMale ? 0.422 : 0.388),
      headW * (isMale ? 0.275 : 0.25), eyeY + headH * 0.066, headD * (isMale ? 0.295 : 0.268),
      headW * (isMale ? 0.056 : 0.044),
      headW * (isMale ? 0.048 : 0.038)
    );
    d = smin(d, browRidge, headW * 0.052);

    // Recessed orbital sockets cleanly beneath the brow overhang
    const socket = sdEllipsoid(
      ax, y, z,
      eyeX, eyeY, headD * (isMale ? 0.41 : 0.402),
      headW * 0.106, headH * 0.052, headD * 0.092
    );
    d = smax(d, -socket, headW * 0.038);

    // 7. Structured anatomical nose (glabella -> soft nasion dip -> natural bridge -> tip -> alae)
    const nasionCut = sdEllipsoid(ax, y, z, 0, noseTopY + headH * 0.025, headD * 0.458, headW * 0.078, headH * 0.022, headD * 0.042);
    d = smax(d, -nasionCut, headW * 0.026);

    const midY = (noseTopY + noseTipY) * 0.5;
    const hump = n.shape === 'aquiline' ? headD * 0.014 : n.shape === 'button' ? -headD * 0.012 : 0;
    const bridgeR = headW * (isMale ? 0.044 : 0.036) * (n.shape === 'broad' ? 1.15 : 1.0);
    const noseBridge = sdRoundCone(
      ax, y, z,
      0, noseTopY, noseRootZ - headD * 0.008,
      0, midY, (noseRootZ + noseTipZ) * 0.5 + hump - headD * 0.006,
      bridgeR * 0.85, bridgeR * 1.0
    );
    const noseLower = sdRoundCone(
      ax, y, z,
      0, midY, (noseRootZ + noseTipZ) * 0.5 + hump - headD * 0.006,
      0, noseTipY, noseTipZ,
      bridgeR * 1.0, bridgeR * 1.12
    );
    const noseTip = sdEllipsoid(ax, y, z, 0, noseTipY, noseTipZ, noseW * 0.58, headH * 0.027, headD * 0.04);
    const alar = sdEllipsoid(ax, y, z, noseW * 0.56, noseTipY - headH * 0.011, noseTipZ - headD * 0.044, noseW * 0.44, headH * 0.023, headD * 0.036);
    let noseD = smin(noseBridge, noseLower, headW * 0.028);
    noseD = smin(noseD, noseTip, headW * 0.028);
    noseD = smin(noseD, alar, headW * 0.026);
    d = smin(d, noseD, headW * 0.04);

    // Subtle underside nostrils (never cutting dark craters on the front face)
    const nostril = sdEllipsoid(ax, y, z, noseW * 0.36, noseTipY - headH * 0.028, noseTipZ - headD * 0.044, noseW * 0.16, headH * 0.01, headD * 0.022);
    d = smax(d, -nostril, headW * 0.01);

    // 8. Soft philtrum & gently sculpted CLOSED neutral lips (zero open tooth hole!)
    const philtrum = sdCapsule(ax, y, z, 0, noseTipY - headH * 0.034, headD * 0.444, 0, mouthY + lipT * 1.2, headD * 0.438, headW * 0.011);
    d = smax(d, -philtrum, headW * 0.022);

    const upperLip = sdRoundCone(
      ax, y, z,
      0, mouthY + lipT * 0.52, headD * 0.415,
      mouthHalfW, mouthY - lipT * 0.04, headD * 0.335,
      lipT * 0.85, lipT * 0.36
    );
    const lowerLip = sdRoundCone(
      ax, y, z,
      0, mouthY - lipT * 0.62, headD * 0.408,
      mouthHalfW * 0.92, mouthY - lipT * 0.12, headD * 0.334,
      lipT * 0.94, lipT * 0.34
    );
    d = smin(d, upperLip, headW * 0.024);
    d = smin(d, lowerLip, headW * 0.024);

    // Very shallow soft lip parting crease (strictly surface shadow — never pierces to teeth!)
    const oralCrease = sdRoundCone(
      ax, y, z,
      0, mouthY - lipT * 0.04, headD * 0.448,
      mouthHalfW * 0.86, mouthY - lipT * 0.09, headD * 0.362,
      lipT * 0.14, lipT * 0.08
    );
    d = smax(d, -oralCrease, headW * 0.01);

    // Clean mentolabial fold between lower lip & projecting chin
    const chinFold = sdCapsule(ax, y, z, 0, mouthY - lipT * 1.85, headD * 0.425, headW * 0.08, mouthY - lipT * 1.8, headD * 0.388, headH * 0.013);
    d = smax(d, -chinFold, headW * 0.026);

    // 9. Clean sharp horizontal underside of jaw (CRITICAL for masculine head/neck silhouette!)
    // Tucked small neck stem only at the rear-center — NO giant swollen chin-to-chest cone!
    const submentalPlane = headH * 0.058 - y;
    const jawFrontMask = Math.max(0, Math.min(1, (z + headD * 0.04) / (headD * 0.24)));
    if (jawFrontMask > 0.01) {
      d = smax(d, submentalPlane - (1 - jawFrontMask) * headH * 0.12, headW * 0.042);
    }
    const cranialStem = sdRoundCone(
      ax, y, z,
      0, -headH * 0.085, -headD * 0.068,
      0, headH * 0.22, -headD * 0.062,
      headW * (isMale ? 0.268 : 0.225),
      headW * (isMale ? 0.278 : 0.238)
    );
    d = smin(d, cranialStem, headW * 0.045);

    return d;
  };

  const minPt: [number, number, number] = [-headW * 0.62, -headH * 0.085, -headD * 0.62];
  const maxPt: [number, number, number] = [headW * 0.62, headH * 1.06, headD * 0.62];
  return extractSurfaceNetsSDF(sdf, {
    min: minPt,
    max: maxPt,
    resolution: computeAdaptiveResolution({
      boundsSize: [maxPt[0] - minPt[0], maxPt[1] - minPt[1], maxPt[2] - minPt[2]],
      baseResolution: [44, 50, 42],
      complexity: 1.1,
      region: 'face',
      config: quality,
      minAxis: 28,
      maxAxis: 68,
      aspectBlend: 0.22,
    }),
    mirrorX: true,
    smoothIterations: computeAdaptiveSmoothIterations(3, quality),
    uvMode: 'spherical',
  });
}

/* ============================================================================
 * 2. SEX-DIMORPHIC ANATOMICAL BODY & UPRIGHT NECK SDF
 *    Male: Upright cylindrical neck + SCM tendons + Adam's apple + low traps
 *          + broad planar pecs + sternum/ab contour + V-taper + lean hips.
 *    Female: Slender neck + soft sloped traps + delicate bust + higher narrow
 *            waist + rounded iliac pelvis & glutes.
 * ============================================================================ */

function createBodySdf(spec: CharacterSpec, lm: HumanoidLandmarks): BodySdfFn {
  const H = lm.totalHeight;
  const gender = resolveBodyGender(spec);
  const isMale = gender === 'male';
  const isFemale = gender === 'female';
  const isAthletic = spec.body.build === 'athletic' || spec.body.build === 'broad';

  const buildMul =
    spec.body.build === 'slim' ? 0.89
    : spec.body.build === 'athletic' ? 1.04
    : spec.body.build === 'broad' ? 1.1
    : spec.body.build === 'curvy' ? 1.02
    : 1.0;

  const sX = lm.shoulderX;
  const sY = lm.shoulderY;
  const hX = lm.hipX;
  const chestD = H * (isMale ? 0.06 : 0.055) * spec.body.chestDepth * buildMul;
  const ribW = sX * (isMale ? 0.78 : 0.73);
  const waistW = H * (isMale ? 0.069 : 0.06) * spec.body.waistWidth * (isMale ? (isAthletic ? 0.97 : 1.0) : 0.96);
  const pelvisW = hX * (isMale ? 1.38 : 1.44);

  // Clean cylindrical neck diameter (~0.70x male head width, ~0.58x female head width)
  const neckR = H * (isMale ? 0.0325 : 0.0255) * (spec.body.build === 'broad' ? 1.05 : 1.0);
  const neckZBase = -H * 0.01;
  const neckZTop = -H * 0.002; // slight natural forward cervical pitch (~6°)

  // Realistic limb radii (solid wrists eliminating step crease!)
  const armRSh = H * (isMale ? 0.0345 : 0.027) * buildMul;
  const armRBic = H * (isMale ? 0.0295 : 0.0238) * buildMul;
  const armRElb = H * (isMale ? 0.0235 : 0.02) * buildMul;
  const armRFor = H * (isMale ? 0.0258 : 0.021) * buildMul;
  const armRWr = H * (isMale ? 0.0195 : 0.0165) * buildMul;

  const thighR = H * (isMale ? 0.051 : 0.053) * (isMale && isAthletic ? 1.04 : 1.0);
  const kneeR = H * (isMale ? 0.032 : 0.0305) * buildMul;
  const calfR = H * (isMale ? 0.0355 : 0.033) * buildMul;
  const ankleR = H * (isMale ? 0.0215 : 0.0192) * buildMul;

  const eX = lm.elbowX;
  const eY = lm.elbowY;
  const wX = lm.wristX;
  const wY = lm.wristY;
  const kY = lm.kneeY;
  const aY = lm.ankleY;

  return (ax: number, y: number, z: number): number => {
    // 1. Pelvis / Hips / Glutes (straighter/narrower on male, fuller/rounded on female)
    let d = sdEllipsoid(ax, y, z, 0, lm.hipsY + H * 0.006, -H * 0.008, pelvisW, H * (isMale ? 0.068 : 0.075), chestD * (isMale ? 0.86 : 0.94));
    const iliac = sdEllipsoid(ax, y, z, hX * 0.88, lm.hipsY + H * 0.034, -H * 0.002, hX * (isMale ? 0.6 : 0.68), H * 0.042, chestD * 0.78);
    d = smin(d, iliac, H * 0.034);

    const glute = sdEllipsoid(
      ax, y, z,
      hX * 0.66, lm.hipsY - H * 0.01, -chestD * (isMale ? 0.44 : 0.56),
      hX * (isMale ? 0.72 : 0.82),
      H * (isMale ? 0.056 : 0.064),
      chestD * (isMale ? 0.58 : 0.74)
    );
    d = smin(d, glute, H * 0.026);
    // Crisp gluteal cleft on back
    const gluteCleft = sdCapsule(ax, y, z, 0, lm.hipsY - H * 0.052, -chestD * 0.96, 0, lm.hipsY + H * 0.028, -chestD * 0.96, H * 0.01);
    d = smax(d, -gluteCleft, H * 0.016);

    // 2. Waist / Abdomen (athletic straighter taper on male, softer higher waist on female)
    const waistY = lm.spineY + H * (isMale ? 0.012 : 0.022);
    const waist = sdEllipsoid(ax, y, z, 0, waistY, H * 0.004, waistW * 1.02, H * 0.084, chestD * 0.79);
    d = smin(d, waist, H * (isMale ? 0.048 : 0.046));

    // Lower torso / obliques bridge (smooth natural hip-to-rib flow on BOTH sexes!)
    const oblique = sdRoundCone(
      ax, y, z,
      hX * 0.82, lm.hipsY + H * 0.03, 0,
      ribW * 0.84, lm.spine1Y + H * 0.035, -H * 0.002,
      waistW * (isMale ? 0.54 : 0.6), waistW * 0.58
    );
    d = smin(d, oblique, H * 0.048);

    // 3. Ribcage / Upper Torso
    const ribcage = sdEllipsoid(ax, y, z, 0, lm.spine1Y + H * 0.046, -H * 0.004, ribW, H * 0.112, chestD * 0.93);
    d = smin(d, ribcage, H * 0.048);

    if (isMale) {
      // Natural organic fan-shaped male pectorals (ZERO rectangular bricks!)
      const pecMain = sdEllipsoid(
        ax, y, z,
        sX * 0.36, lm.spine2Y + H * 0.016, chestD * 0.44,
        sX * 0.33, H * 0.046, chestD * 0.42
      );
      const pecBridge = sdRoundCone(
        ax, y, z,
        sX * 0.24, lm.spine2Y + H * 0.012, chestD * 0.42,
        sX * 0.78, sY - H * 0.022, chestD * 0.14,
        H * 0.026, H * 0.022
      );
      d = smin(d, pecMain, H * 0.036);
      d = smin(d, pecBridge, H * 0.032);

      // Very subtle sternum & linea alba shadow (soft organic planes, never harsh cuts!)
      const sternum = sdCapsule(ax, y, z, 0, lm.spine1Y + H * 0.018, chestD * 0.98, 0, lm.spine2Y + H * 0.03, chestD * 0.96, H * 0.006);
      d = smax(d, -sternum, H * 0.024);
      const lineaAlba = sdCapsule(ax, y, z, 0, lm.hipsY + H * 0.055, chestD * 0.88, 0, lm.spine1Y + H * 0.02, chestD * 0.92, H * 0.005);
      d = smax(d, -lineaAlba, H * 0.026);
      if (isAthletic) {
        const abUpper = sdEllipsoid(ax, y, z, H * 0.024, lm.spine1Y - H * 0.006, chestD * 0.5, H * 0.024, H * 0.032, chestD * 0.22);
        const abLower = sdEllipsoid(ax, y, z, H * 0.022, lm.spineY + H * 0.004, chestD * 0.47, H * 0.024, H * 0.038, chestD * 0.2);
        d = smin(d, abUpper, H * 0.028);
        d = smin(d, abLower, H * 0.028);
      }
    } else {
      // Soft natural feminine bust contour (visible natural curve in front & profile, never rigid spheres)
      const bust = sdEllipsoid(
        ax, y, z,
        sX * 0.34, lm.spine2Y + H * 0.008, chestD * 0.68,
        sX * 0.34, H * 0.052, chestD * 0.58
      );
      d = smin(d, bust, H * 0.036);
    }

    // Back: Latissimus dorsi V-taper + shoulder blades (softly blended, zero armpit diamond spike!)
    const lats = sdRoundCone(
      ax, y, z,
      ribW * 0.48, lm.spine1Y + H * 0.025, -chestD * 0.2,
      sX * 0.72, sY - H * 0.026, -chestD * 0.14,
      H * (isMale ? 0.038 : 0.03) * buildMul,
      H * (isMale ? 0.042 : 0.032) * buildMul
    );
    d = smin(d, lats, H * 0.042);

    const spineGroove = sdCapsule(ax, y, z, 0, lm.hipsY + H * 0.04, -chestD * 0.96, 0, sY - H * 0.01, -chestD * 0.96, H * 0.01);
    d = smax(d, -spineGroove, H * 0.022);

    // 4. Clavicles & LOW Trapezius (clean natural shoulder slope!)
    const clavicle = sdRoundCone(
      ax, y, z,
      H * 0.016, sY + H * 0.002, chestD * 0.28,
      sX * 0.88, sY - H * 0.006, -H * 0.002,
      H * (isMale ? 0.023 : 0.018),
      H * (isMale ? 0.024 : 0.019)
    );
    d = smin(d, clavicle, H * 0.028);

    // Trap begins gently on lower ~34% of neck
    const trapBaseY = sY + H * (isMale ? 0.034 : 0.022);
    const trap = sdRoundCone(
      ax, y, z,
      neckR * 0.9, trapBaseY, -H * 0.014,
      sX * 0.76, sY - H * 0.006, -H * 0.01,
      H * (isMale ? 0.018 : 0.014),
      H * (isMale ? 0.028 : 0.02)
    );
    d = smin(d, trap, H * 0.026);

    // 5. CLEAN UPRIGHT CYLINDRICAL NECK + SUBTLE SCM & ADAM'S APPLE
    const neck = sdRoundCone(
      ax, y, z,
      0, sY - H * 0.006, neckZBase,
      0, lm.headY + H * 0.038, neckZTop,
      neckR * 1.05, neckR * 0.95
    );
    d = smin(d, neck, H * 0.022);

    // Subtle sternocleidomastoid (SCM) V-cords framing the throat
    const scm = sdRoundCone(
      ax, y, z,
      neckR * 0.26, sY + H * 0.008, neckR * 0.78,
      neckR * 0.8, lm.headY + H * 0.02, -H * 0.012,
      H * (isMale ? 0.0065 : 0.0048),
      H * (isMale ? 0.0074 : 0.0054)
    );
    d = smin(d, scm, H * 0.014);

    // Very subtle thyroid cartilage (Adam's apple) — smooth masculine cue, never a spike!
    if (isMale) {
      const adamsApple = sdEllipsoid(
        ax, y, z,
        0, THREE.MathUtils.lerp(sY, lm.headY, 0.56), neckR * 0.82,
        H * 0.006, H * 0.0085, H * 0.0065
      );
      d = smin(d, adamsApple, H * 0.014);
    }

    // Gentle shallow suprasternal dip right between collarbones (NO deep hollow crater!)
    const sternalNotch = sdEllipsoid(ax, y, z, 0, sY + H * 0.006, chestD * 0.56, H * 0.011, H * 0.01, H * 0.012);
    d = smax(d, -sternalNotch, H * 0.018);

    // 6. Sculpted Deltoid -> Bicep/Tricep -> Elbow -> Brachioradialis Forearm -> Solid Wrist
    const deltoid = sdEllipsoid(ax, y, z, sX * 0.94, sY - H * 0.016, -H * 0.005, armRSh * 1.02, armRSh * 1.15, armRSh * 1.02);
    d = smin(d, deltoid, H * 0.028);

    const upperArm = sdRoundCone(ax, y, z, sX * 0.94, sY - H * 0.018, -H * 0.005, eX, eY, -H * 0.006, armRBic, armRElb);
    d = smin(d, upperArm, H * 0.022);

    const midUAX = (sX * 0.94 + eX) * 0.5;
    const midUAY = (sY + eY) * 0.5;
    const bicep = sdEllipsoid(ax, y, z, midUAX, midUAY, H * 0.005, armRBic * 0.86, H * 0.05, armRBic * 0.9);
    d = smin(d, bicep, H * 0.02);

    const forearm = sdRoundCone(ax, y, z, eX, eY, -H * 0.006, wX, wY, H * 0.005, armRFor, armRWr);
    d = smin(d, forearm, H * 0.016);
    const fMidX = THREE.MathUtils.lerp(eX, wX, 0.28);
    const fMidY = THREE.MathUtils.lerp(eY, wY, 0.28);
    const brachio = sdEllipsoid(ax, y, z, fMidX, fMidY, H * 0.003, armRFor * 0.92, H * 0.036, armRFor * 0.96);
    d = smin(d, brachio, H * 0.016);

    // 7. Continuous Sculpted Legs (Thigh/Quad -> Knee -> Gastrocnemius Calf -> Achilles -> Ankle)
    const thighUpper = sdRoundCone(ax, y, z, hX * 0.94, lm.hipsY - H * 0.016, 0, hX, kY, H * 0.005, thighR, kneeR);
    d = smin(d, thighUpper, H * 0.028);

    const quad = sdEllipsoid(ax, y, z, hX, THREE.MathUtils.lerp(kY, lm.hipsY, 0.54), H * 0.012, thighR * 0.86, H * 0.114, thighR * 0.88);
    d = smin(d, quad, H * 0.02);

    const knee = sdEllipsoid(ax, y, z, hX, kY, H * 0.008, kneeR * 0.92, kneeR * 1.05, kneeR * 0.92);
    d = smin(d, knee, H * 0.016);

    const calfTopY = THREE.MathUtils.lerp(aY, kY, 0.68);
    const lowerLeg = sdRoundCone(ax, y, z, hX, kY, H * 0.004, hX, aY - H * 0.01, -H * 0.002, kneeR * 0.9, ankleR);
    d = smin(d, lowerLeg, H * 0.018);

    const gastroc = sdEllipsoid(ax, y, z, hX, calfTopY, -H * 0.013, calfR * 0.88, H * 0.072, calfR * 0.98);
    d = smin(d, gastroc, H * 0.02);

    const ankleBall = sdEllipsoid(ax, y, z, hX, aY + H * 0.004, 0, ankleR * 1.08, H * 0.015, ankleR * 1.0);
    d = smin(d, ankleBall, H * 0.01);

    return d;
  };
}

/* ============================================================================
 * 3. UNIFIED SINGLE-SDF ANATOMICAL 5-FINGER HAND
 *    Aligned 1:1 with SkeletonEngine FINGER_SPECS and forearm vector.
 *    ZERO floating knuckle spheres, ZERO separate finger cylinders!
 * ============================================================================ */

const HAND_FINGER_DEFS: ReadonlyArray<{
  offsetX: number;
  offsetZ: number;
  lengths: [number, number, number];
  angleZ: number;
  angleY: number;
  r: number;
}> = [
  { offsetX: 0.22, offsetZ: 0.22, lengths: [0.22, 0.19, 0.14], angleZ: -0.26, angleY: 0.56, r: 0.066 },
  { offsetX: 0.54, offsetZ: 0.175, lengths: [0.25, 0.175, 0.135], angleZ: -0.04, angleY: 0.08, r: 0.054 },
  { offsetX: 0.565, offsetZ: 0.045, lengths: [0.28, 0.195, 0.145], angleZ: 0.0, angleY: 0.0, r: 0.056 },
  { offsetX: 0.54, offsetZ: -0.09, lengths: [0.255, 0.18, 0.135], angleZ: 0.03, angleY: -0.07, r: 0.052 },
  { offsetX: 0.495, offsetZ: -0.215, lengths: [0.2, 0.145, 0.115], angleZ: 0.06, angleY: -0.14, r: 0.044 },
];

function buildHandGeometry(
  lm: HumanoidLandmarks,
  side: 1 | -1,
  quality: QualityConfig
): { skin: THREE.BufferGeometry; nails: THREE.BufferGeometry } {
  const L = lm.handLen;
  const wrist = new THREE.Vector3(lm.wristX * side, lm.wristY, 0.005);
  const handAxis = new THREE.Vector3((lm.wristX - lm.elbowX) * side, lm.wristY - lm.elbowY, 0.01).normalize();
  const baseDir = new THREE.Vector3(side, 0, 0);
  const alignQ = new THREE.Quaternion().setFromUnitVectors(baseDir, handAxis);

  // Precompute canonical (+X = toward fingertips, +Y = dorsal back, +Z = thumb side) finger chains
  const fingerChains = HAND_FINGER_DEFS.map((fd, idx) => {
    const p0 = new THREE.Vector3(fd.offsetX * L, -0.008 * L, fd.offsetZ * L);
    const dir = new THREE.Vector3(1, 0, 0).applyEuler(new THREE.Euler(0, fd.angleY, fd.angleZ, 'XYZ')).normalize();
    const isThumb = idx === 0;
    const curl1 = isThumb ? -0.01 : -0.022;
    const curl2 = isThumb ? -0.018 : -0.038;
    const curl3 = isThumb ? -0.02 : -0.044;
    const p1 = p0.clone().addScaledVector(dir, fd.lengths[0] * L).add(new THREE.Vector3(0, curl1 * L, 0));
    const p2 = p1.clone().addScaledVector(dir, fd.lengths[1] * L).add(new THREE.Vector3(0, curl2 * L, 0));
    const p3 = p2.clone().addScaledVector(dir, fd.lengths[2] * L).add(new THREE.Vector3(0, curl3 * L, 0));
    const r0 = fd.r * L;
    return { fd, p0, p1, p2, p3, r0, isThumb };
  });

  // Single continuous watertight SDF blending wrist -> palm -> thenar/hypothenar pads ->
  // subtle metacarpal domes -> interdigital webbing -> 5 smoothly tapered curved fingers!
  const handSdf = (wx: number, y: number, z: number): number => {
    const x = wx * side;

    // Smooth tapered wrist bridge deeply overlapping forearm (eliminates visible wrist step crease!)
    let d = sdRoundCone(x, y, z, -L * 0.22, 0, 0, L * 0.14, -L * 0.004, 0, L * 0.132, L * 0.126);

    // Flattened organic palm slab with slight natural arch
    const palmCore = sdEllipsoid(x, y, z, L * 0.29, -L * 0.006, L * 0.004, L * 0.265, L * 0.068, L * 0.2);
    const palmMid = sdEllipsoid(x, y, z, L * 0.45, -L * 0.01, -L * 0.006, L * 0.155, L * 0.062, L * 0.226);
    d = smin(d, palmCore, L * 0.105);
    d = smin(d, palmMid, L * 0.09);

    // Soft palmar muscle cushions (balanced thumb base)
    const thenar = sdEllipsoid(x, y, z, L * 0.21, -L * 0.03, L * 0.105, L * 0.12, L * 0.042, L * 0.072);
    const hypothenar = sdEllipsoid(x, y, z, L * 0.29, -L * 0.028, -L * 0.12, L * 0.145, L * 0.038, L * 0.064);
    d = smin(d, thenar, L * 0.065);
    d = smin(d, hypothenar, L * 0.068);

    // Soft thumb web space (first dorsal interosseous muscle)
    const thumbWeb = sdRoundCone(x, y, z, L * 0.16, -L * 0.015, L * 0.13, L * 0.31, -L * 0.016, L * 0.205, L * 0.056, L * 0.044);
    d = smin(d, thumbWeb, L * 0.05);

    // Subtle cupped palm hollow on underside
    const palmHollow = sdEllipsoid(x, y, z, L * 0.34, -L * 0.095, -L * 0.01, L * 0.13, L * 0.04, L * 0.1);
    d = smax(d, -palmHollow, L * 0.042);

    // 5 continuous 3-phalange fingers smoothly blended into palm with soft interdigital webbing
    for (let i = 0; i < fingerChains.length; i++) {
      const fc = fingerChains[i];
      if (!fc.isThumb) {
        const meta = sdRoundCone(
          x, y, z,
          L * 0.24, L * 0.008, fc.p0.z * 0.72,
          fc.p0.x, L * 0.002, fc.p0.z,
          fc.r0 * 0.85, fc.r0 * 0.96
        );
        d = smin(d, meta, L * 0.042);
      }

      const s0 = sdRoundCone(x, y, z, fc.p0.x, fc.p0.y, fc.p0.z, fc.p1.x, fc.p1.y, fc.p1.z, fc.r0 * 0.98, fc.r0 * 0.86);
      const s1 = sdRoundCone(x, y, z, fc.p1.x, fc.p1.y, fc.p1.z, fc.p2.x, fc.p2.y, fc.p2.z, fc.r0 * 0.86, fc.r0 * 0.76);
      const s2 = sdRoundCone(x, y, z, fc.p2.x, fc.p2.y, fc.p2.z, fc.p3.x, fc.p3.y, fc.p3.z, fc.r0 * 0.76, fc.r0 * 0.62);

      let fdDist = smin(s0, s1, L * 0.016);
      fdDist = smin(fdDist, s2, L * 0.014);
      d = smin(d, fdDist, fc.isThumb ? L * 0.032 : L * 0.02);
    }

    return d;
  };

  const minX = side === 1 ? -L * 0.24 : -L * 1.24;
  const maxX = side === 1 ? L * 1.24 : L * 0.24;
  const handMin: [number, number, number] = [minX, -L * 0.24, -L * 0.34];
  const handMax: [number, number, number] = [maxX, L * 0.14, L * 0.42];
  const skin = extractSurfaceNetsSDF(handSdf, {
    min: handMin,
    max: handMax,
    resolution: computeAdaptiveResolution({
      boundsSize: [handMax[0] - handMin[0], handMax[1] - handMin[1], handMax[2] - handMin[2]],
      baseResolution: [26, 18, 22],
      complexity: 1.12,
      region: 'hands',
      config: quality,
      minAxis: 14,
      maxAxis: 42,
      aspectBlend: 0.18,
    }),
    smoothIterations: computeAdaptiveSmoothIterations(3, quality),
    uvMode: 'cylindrical',
  });
  skin.applyQuaternion(alignQ);
  skin.translate(wrist.x, wrist.y, wrist.z);

  // Subtle curved dorsal fingernails seated flush on each distal tip
  const nailW = computeAdaptiveSegments(8, 'hands', quality, 5);
  const nailH = computeAdaptiveSegments(6, 'hands', quality, 4);
  const nailParts: THREE.BufferGeometry[] = [];
  for (const fc of fingerChains) {
    const nailGeo = new THREE.SphereGeometry(fc.r0 * 0.48, nailW, nailH);
    nailGeo.scale(1.18, 0.22, 0.82);
    const localPos = fc.p2.clone().lerp(fc.p3, 0.65).add(new THREE.Vector3(0, fc.r0 * 0.56, 0));
    const localDir = fc.p3.clone().sub(fc.p2).normalize();
    const nq = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), localDir);
    nailGeo.applyQuaternion(nq);
    nailGeo.translate(localPos.x, localPos.y, localPos.z);
    if (side === -1) {
      nailGeo.scale(-1, 1, 1);
      // Reverse winding on mirrored X nail geometry
      const idx = nailGeo.index;
      if (idx) {
        for (let i = 0; i < idx.count; i += 3) {
          const b = idx.getX(i + 1);
          idx.setX(i + 1, idx.getX(i + 2));
          idx.setX(i + 2, b);
        }
        idx.needsUpdate = true;
      }
      nailGeo.computeVertexNormals();
    }
    nailGeo.applyQuaternion(alignQ);
    nailGeo.translate(wrist.x, wrist.y, wrist.z);
    nailParts.push(nailGeo);
  }
  const nails = mergeNormalizedGeometries(nailParts);
  nailParts.forEach((g) => g.dispose());
  return { skin, nails };
}

/* ============================================================================
 * 4. UNIFIED SINGLE-SDF 5-TOE ANATOMICAL FEET (Flush at y = 0)
 * ============================================================================ */

function buildFootGeometry(
  lm: HumanoidLandmarks,
  side: 1 | -1,
  quality: QualityConfig
): { skin: THREE.BufferGeometry; nails: THREE.BufferGeometry } {
  const footLen = lm.footLen;
  const footW = footLen * 0.4;
  const hx = lm.hipX * side;
  const aY = lm.ankleY;

  const toeDefs = [
    { xOff: -0.26, len: 0.18, r: 0.145 },
    { xOff: -0.07, len: 0.17, r: 0.12 },
    { xOff: 0.1, len: 0.155, r: 0.112 },
    { xOff: 0.25, len: 0.135, r: 0.104 },
    { xOff: 0.38, len: 0.115, r: 0.095 },
  ];

  // Sleek anatomical foot (natural sloping instep, solid rounded toes with zero razor fins!)
  const footSdf = (x: number, y: number, z: number): number => {
    const heel = sdEllipsoid(x, y, z, 0, aY * 0.34, -footLen * 0.1, footW * 0.34, aY * 0.36, footLen * 0.15);
    const ankleStem = sdRoundCone(x, y, z, 0, aY * 1.15, 0, 0, aY * 0.42, 0.005, footW * 0.27, footW * 0.32);
    const instep = sdRoundCone(x, y, z, 0, aY * 0.62, footLen * 0.02, 0, aY * 0.26, footLen * 0.38, footW * 0.28, footW * 0.4);
    const midfoot = sdRoundCone(x, y, z, 0, aY * 0.22, -footLen * 0.05, 0, aY * 0.2, footLen * 0.36, footW * 0.31, footW * 0.43);
    const ball = sdEllipsoid(x, y, z, 0, aY * 0.2, footLen * 0.38, footW * 0.45, aY * 0.2, footLen * 0.16);
    const toePad = sdEllipsoid(x, y, z, 0, aY * 0.18, footLen * 0.5, footW * 0.42, aY * 0.15, footLen * 0.1);
    let d = smin(heel, ankleStem, footW * 0.16);
    d = smin(d, instep, footW * 0.15);
    d = smin(d, midfoot, footW * 0.14);
    d = smin(d, ball, footW * 0.13);
    d = smin(d, toePad, footW * 0.1);

    for (const t of toeDefs) {
      const tx = -t.xOff * footW * side;
      const tr = Math.max(footW * t.r, 0.011);
      const td = sdRoundCone(
        x, y, z,
        tx, tr * 1.08, footLen * 0.44,
        tx, tr * 1.02, footLen * (0.44 + t.len),
        tr * 1.05, tr * 0.94
      );
      d = smin(d, td, footW * 0.045);
    }

    const archCut = sdEllipsoid(x, y, z, -side * footW * 0.2, -0.002, footLen * 0.1, footW * 0.24, aY * 0.09, footLen * 0.15);
    d = smax(d, -archCut, footW * 0.06);
    d = smax(d, -y, 0.002);
    return d;
  };

  const footMin: [number, number, number] = [-footW * 0.62, -0.004, -footLen * 0.32];
  const footMax: [number, number, number] = [footW * 0.62, aY * 1.24, footLen * 0.72];
  const skin = extractSurfaceNetsSDF(footSdf, {
    min: footMin,
    max: footMax,
    resolution: computeAdaptiveResolution({
      boundsSize: [footMax[0] - footMin[0], footMax[1] - footMin[1], footMax[2] - footMin[2]],
      baseResolution: [24, 20, 34],
      complexity: 0.98,
      region: 'secondary',
      config: quality,
      minAxis: 12,
      maxAxis: 40,
      aspectBlend: 0.2,
    }),
    smoothIterations: computeAdaptiveSmoothIterations(2, quality),
    uvMode: 'cylindrical',
  });
  skin.translate(hx, 0, 0);

  const toeNailW = computeAdaptiveSegments(8, 'secondary', quality, 4);
  const toeNailH = computeAdaptiveSegments(6, 'secondary', quality, 3);
  const nailParts: THREE.BufferGeometry[] = [];
  for (const t of toeDefs) {
    const tx = hx - t.xOff * footW * side;
    const tr = footW * t.r;
    const nail = new THREE.SphereGeometry(tr * 0.54, toeNailW, toeNailH);
    nail.scale(0.95, 0.22, 0.88);
    nail.translate(tx, tr * 1.35, footLen * (0.44 + t.len) - tr * 0.6);
    nailParts.push(nail);
  }
  const nails = mergeNormalizedGeometries(nailParts);
  nailParts.forEach((g) => g.dispose());
  return { skin, nails };
}

/* ============================================================================
 * 5. SCULPTED EAR, SOFT INTEGRATED LIPS, DENTAL ARCH & FEATHERED EYEBROWS
 * ============================================================================ */

function buildSculptedEarGeometry(size: number, quality: QualityConfig): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const earSeg = (n: number, min = 5) => computeAdaptiveSegments(n, 'secondary', quality, min);
  const shell = new THREE.SphereGeometry(size * 0.34, earSeg(14, 8), earSeg(12, 6));
  shell.scale(0.55, 1.3, 0.34);
  parts.push(shell);

  const helixCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-size * 0.08, size * 0.36, size * 0.04),
    new THREE.Vector3(size * 0.14, size * 0.46, 0.0),
    new THREE.Vector3(size * 0.24, size * 0.22, -size * 0.04),
    new THREE.Vector3(size * 0.22, -size * 0.14, -size * 0.04),
    new THREE.Vector3(size * 0.1, -size * 0.42, 0.0),
    new THREE.Vector3(-size * 0.04, -size * 0.38, size * 0.04),
  ]);
  parts.push(createVariableTube(helixCurve, earSeg(18, 10), earSeg(8, 5), (t) => Math.max(0.002, size * THREE.MathUtils.lerp(0.068, 0.095, t > 0.72 ? (t - 0.72) / 0.28 : 0.2)), true));

  const antiCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-size * 0.02, size * 0.22, size * 0.07),
    new THREE.Vector3(size * 0.1, size * 0.16, size * 0.05),
    new THREE.Vector3(size * 0.08, -size * 0.12, size * 0.05),
  ]);
  parts.push(createVariableTube(antiCurve, earSeg(10, 6), earSeg(6, 4), () => Math.max(0.002, size * 0.046), true));

  const lobe = new THREE.SphereGeometry(size * 0.135, earSeg(10, 6), earSeg(8, 5));
  lobe.scale(0.82, 1.05, 0.65);
  lobe.translate(size * 0.04, -size * 0.36, size * 0.02);
  parts.push(lobe);

  const tragus = new THREE.SphereGeometry(size * 0.065, earSeg(8, 5), earSeg(8, 5));
  tragus.scale(0.7, 1.15, 0.85);
  tragus.translate(-size * 0.09, -size * 0.06, size * 0.1);
  parts.push(tragus);

  const merged = mergeNormalizedGeometries(parts);
  parts.forEach((p) => p.dispose());
  return merged;
}

/** Soft low-profile vermilion lip overlays seated flush over sculpted SDF lip contours */
function buildLipsGeometry(
  spec: CharacterSpec,
  headW: number,
  headH: number,
  headD: number,
  quality: QualityConfig
): { upper: THREE.BufferGeometry; lower: THREE.BufferGeometry } {
  const m = spec.mouth;
  const mouthHalfW = headW * 0.156 * m.width * (m.shape === 'wide' ? 1.12 : 1.0);
  const thickBase = headH * 0.0175 * m.lipThickness * (m.shape === 'full' ? 1.2 : m.shape === 'thin' ? 0.72 : 1.0);

  const upperCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-mouthHalfW * 0.94, -thickBase * 0.28, -headD * 0.052),
    new THREE.Vector3(-mouthHalfW * 0.45, thickBase * 0.34, -headD * 0.008),
    new THREE.Vector3(-mouthHalfW * 0.14, thickBase * (m.shape === 'cupid' ? 0.68 : 0.48), headD * 0.012),
    new THREE.Vector3(0, thickBase * (m.shape === 'cupid' ? 0.4 : 0.46), headD * 0.015),
    new THREE.Vector3(mouthHalfW * 0.14, thickBase * (m.shape === 'cupid' ? 0.68 : 0.48), headD * 0.012),
    new THREE.Vector3(mouthHalfW * 0.45, thickBase * 0.34, -headD * 0.008),
    new THREE.Vector3(mouthHalfW * 0.94, -thickBase * 0.28, -headD * 0.052),
  ]);

  const lowerCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-mouthHalfW * 0.88, -thickBase * 0.26, -headD * 0.052),
    new THREE.Vector3(-mouthHalfW * 0.38, -thickBase * 0.56, 0),
    new THREE.Vector3(0, -thickBase * 0.68, headD * 0.012),
    new THREE.Vector3(mouthHalfW * 0.38, -thickBase * 0.56, 0),
    new THREE.Vector3(mouthHalfW * 0.88, -thickBase * 0.26, -headD * 0.052),
  ]);

  const rMin = thickBase * 0.18;
  const lipTubSegs = computeAdaptiveSegments(22, 'face', quality, 14);
  const lipRadSegs = computeAdaptiveSegments(10, 'face', quality, 6);
  const upper = createVariableTube(
    upperCurve, lipTubSegs, lipRadSegs,
    (t) => Math.max(rMin, thickBase * 0.52 * Math.pow(Math.sin(t * Math.PI), 0.6)),
    true
  );
  const lower = createVariableTube(
    lowerCurve, lipTubSegs, lipRadSegs,
    (t) => Math.max(rMin, thickBase * 0.64 * Math.pow(Math.sin(t * Math.PI), 0.52)),
    true
  );
  return { upper, lower };
}

function buildDentalArchGeometry(headW: number, headH: number, toothCount = 8, isUpper = true): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const archR = headW * 0.122;
  const toothH = headH * (isUpper ? 0.021 : 0.018);
  const toothW = headW * 0.025;
  for (let i = 0; i < toothCount; i++) {
    const u = (i / (toothCount - 1)) * 2 - 1;
    const ang = u * 0.82;
    const w = toothW * (Math.abs(u) < 0.3 && isUpper ? 1.14 : 0.92);
    const tGeo = new THREE.BoxGeometry(w, toothH, headW * 0.013);
    tGeo.rotateY(-ang);
    tGeo.translate(Math.sin(ang) * archR, 0, Math.cos(ang) * archR * 0.76);
    parts.push(tGeo);
  }
  const merged = mergeNormalizedGeometries(parts);
  parts.forEach((p) => p.dispose());
  return merged;
}

/** Smooth continuous eyebrow seated directly along the sculpted supraorbital brow ridge */
function buildSculptedBrowGeometry(
  side: 1 | -1,
  eyeX: number,
  eyeYLocal: number,
  eyeZLocal: number,
  eyeRadius: number,
  headH: number,
  headD: number,
  spec: CharacterSpec,
  quality: QualityConfig
): THREE.BufferGeometry {
  const arch = isMale(spec) ? Math.min(0.24, spec.eyes.browArch) : spec.eyes.browArch;
  const bThick = headH * (isMale(spec) ? 0.017 : 0.0125) * spec.eyes.browThickness;
  // Hug brow ridge directly (fixes floating horizontal dashes in profile!)
  const browZ = Math.max(eyeZLocal + eyeRadius * 1.05, headD * (isMale(spec) ? 0.422 : 0.408));
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(side * (eyeX - eyeRadius * 1.15), eyeYLocal + eyeRadius * (isMale(spec) ? 1.12 : 1.32), browZ + headD * 0.004),
    new THREE.Vector3(side * (eyeX - eyeRadius * 0.14), eyeYLocal + eyeRadius * ((isMale(spec) ? 1.24 : 1.56) + arch * 0.22), browZ + headD * 0.004),
    new THREE.Vector3(side * (eyeX + eyeRadius * 0.62), eyeYLocal + eyeRadius * ((isMale(spec) ? 1.24 : 1.62) + arch * 0.3), browZ - headD * 0.032),
    new THREE.Vector3(side * (eyeX + eyeRadius * 1.48), eyeYLocal + eyeRadius * ((isMale(spec) ? 1.0 : 1.28) + arch * 0.08), browZ - headD * 0.095),
  ]);
  const geo = createVariableTube(
    curve,
    computeAdaptiveSegments(18, 'face', quality, 12),
    computeAdaptiveSegments(10, 'face', quality, 6),
    (t) => Math.max(0.0018, bThick * THREE.MathUtils.lerp(1.0, 0.36, Math.pow(t, 1.35))),
    true
  );
  const yCenter = eyeYLocal + eyeRadius * 1.26;
  geo.translate(0, -yCenter, -browZ);
  geo.scale(1, 0.58, 0.45);
  geo.translate(0, yCenter, browZ);
  geo.computeVertexNormals();
  return geo;
}

function isMale(spec: CharacterSpec): boolean {
  return resolveBodyGender(spec) === 'male';
}

/* ============================================================================
 * 6. ACCESSORIES
 * ============================================================================ */

function attachAccessories(
  spec: CharacterSpec,
  rig: RigBuildResult,
  headW: number,
  headH: number,
  headD: number,
  matEngine: MaterialEngine,
  headLocalOffset: number,
  quality: QualityConfig
): THREE.Group[] {
  const created: THREE.Group[] = [];
  const headBone = rig.bonesByName.get('Head')!;
  const spine2Bone = rig.bonesByName.get('Spine2')!;
  const eyeYLocal = headLocalOffset + headH * 0.505 + spec.eyes.verticalOffset;
  const eyeZLocal = headD * 0.422;
  const eyeX = headW * 0.194 * spec.eyes.spacing;
  const accSeg = (n: number, min = 8) => computeAdaptiveSegments(n, 'secondary', quality, min);

  if (spec.clothing.accessories.includes('glasses')) {
    const g = new THREE.Group();
    g.name = 'AccessoryGlasses';
    const frameMat = matEngine.createMaterial('metal', spec.clothing.accessoryColor, { roughness: 0.22, metalness: 0.9, textureSize: quality.textureSize });
    const lensMat = matEngine.createMaterial('glass', '#dbeafe', { textureSize: quality.textureSize });
    for (const s of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(headW * 0.118, headW * 0.01, accSeg(10, 6), accSeg(24, 14)), frameMat);
      ring.position.set(s * eyeX, eyeYLocal, eyeZLocal + headD * 0.045);
      g.add(ring);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(headW * 0.112, accSeg(24, 12)), lensMat);
      lens.position.set(s * eyeX, eyeYLocal, eyeZLocal + headD * 0.045);
      g.add(lens);
      const temple = new THREE.Mesh(new THREE.BoxGeometry(headW * 0.01, headW * 0.014, headD * 0.48), frameMat);
      temple.position.set(s * (eyeX + headW * 0.118), eyeYLocal, eyeZLocal - headD * 0.18);
      g.add(temple);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(eyeX * 0.85, headW * 0.012, headW * 0.012), frameMat);
    bridge.position.set(0, eyeYLocal + headH * 0.012, eyeZLocal + headD * 0.05);
    g.add(bridge);
    headBone.add(g);
    created.push(g);
  }

  if (spec.clothing.accessories.includes('cap')) {
    const g = new THREE.Group();
    g.name = 'AccessoryCap';
    const capMat = matEngine.createMaterial('fabric', spec.clothing.accessoryColor, { textureSize: quality.textureSize });
    const crown = new THREE.Mesh(new THREE.SphereGeometry(headW * 0.54, accSeg(24, 14), accSeg(16, 8), 0, Math.PI * 2, 0, Math.PI * 0.52), capMat);
    crown.scale.set(1.0, (headH / headW) * 0.65, (headD / headW) * 1.04);
    crown.position.set(0, headLocalOffset + headH * 0.64, -headD * 0.04);
    crown.castShadow = true;
    g.add(crown);
    const visor = new THREE.Mesh(new THREE.CylinderGeometry(headW * 0.44, headW * 0.48, headH * 0.025, accSeg(20, 10), 1, false, -Math.PI * 0.42, Math.PI * 0.84), capMat);
    visor.position.set(0, headLocalOffset + headH * 0.68, headD * 0.25);
    visor.rotation.x = 0.08;
    visor.castShadow = true;
    g.add(visor);
    headBone.add(g);
    created.push(g);
  }

  if (spec.clothing.accessories.includes('necklace')) {
    const g = new THREE.Group();
    g.name = 'AccessoryNecklace';
    const chainMat = matEngine.createMaterial('metal', '#d4af37', { roughness: 0.2, metalness: 0.96, textureSize: quality.textureSize });
    const torus = new THREE.Mesh(new THREE.TorusGeometry(headW * 0.42, headW * 0.013, accSeg(10, 6), accSeg(28, 16)), chainMat);
    torus.rotation.x = Math.PI * 0.42;
    torus.position.set(0, headH * 0.34, headD * 0.14);
    g.add(torus);
    spine2Bone.add(g);
    created.push(g);
  }

  return created;
}

/* ============================================================================
 * 7. MAIN CHARACTER ASSEMBLY
 * ============================================================================ */

export function buildCharacterModel(
  spec: CharacterSpec,
  matEngine: MaterialEngine,
  quality: QualityConfig = DEFAULT_QUALITY_CONFIG
): BuiltCharacter {
  const root = new THREE.Group();
  root.name = `Character_${spec.name.replace(/\s+/g, '_')}`;

  const lm = computeLandmarks(spec);
  const H = lm.totalHeight;
  const rig = createHumanoidSkeleton(lm);
  root.add(rig.rootBone);

  const gender = resolveBodyGender(spec);
  const maleChar = gender === 'male';
  const headDivisor = maleChar ? 7.35 : gender === 'female' ? 7.25 : 7.3;
  const headUnit = (H / headDivisor) * spec.body.headScale;
  const headH = headUnit * spec.head.height;
  const headW = headUnit * (maleChar ? 0.74 : 0.71) * spec.head.width;
  const headD = headUnit * (maleChar ? 0.86 : 0.82) * spec.head.depth;
  const texSize = quality.textureSize;

  // Matte-velvet realistic human skin (eliminates oily plastic chocolate shine!)
  const skinMat = matEngine.createMaterial('skin', spec.body.skinColor, {
    roughness: Math.max(0.68, spec.body.skinRoughness),
    clearcoat: 0.0,
    sheen: 0.12,
    textureSize: texSize,
  });
  const baseSkinCol = new THREE.Color(spec.body.skinColor);
  const naturalLipTarget = baseSkinCol.clone().multiplyScalar(0.76).lerp(new THREE.Color(spec.mouth.lipColor), maleChar ? 0.38 : 0.62);
  const naturalLipHex = `#${naturalLipTarget.getHexString()}`;
  const lipMat = matEngine.createMaterial('skin', naturalLipHex, {
    roughness: maleChar ? 0.58 : 0.46,
    clearcoat: maleChar ? 0.04 : 0.12,
    normalScale: 0.05,
    textureSize: texSize,
  });
  const lidMat = matEngine.createMaterial('skin', `#${new THREE.Color(spec.body.skinColor).multiplyScalar(0.88).getHexString()}`, {
    roughness: 0.68,
    clearcoat: 0.0,
    normalScale: 0.04,
    textureSize: texSize,
  });
  const nailColor = new THREE.Color(spec.body.skinColor).lerp(new THREE.Color('#f4dfd6'), 0.36);
  const nailMat = matEngine.createMaterial('skin', `#${nailColor.getHexString()}`, { roughness: 0.32, clearcoat: 0.35, normalScale: 0.03, textureSize: texSize });
  const browMat = matEngine.createMaterial('hair', spec.eyes.browColor, {
    roughness: 0.94,
    metalness: 0.0,
    clearcoat: 0.0,
    sheen: 0.0,
    normalScale: 0.12,
    textureSize: texSize,
  });
  const irisTex = matEngine.getIrisTexture(spec.eyes.color, texSize);
  const eyeMat = new THREE.MeshStandardMaterial({ map: irisTex, roughness: 0.16, metalness: 0.0 });
  const corneaMat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff', transparent: true, opacity: 0.14, roughness: 0.04, clearcoat: 0.9, clearcoatRoughness: 0.04, depthWrite: false,
  });

  // --- 1. SEAMLESS BODY SDF (Shared with ClothingEngine) ---
  const bodySdf = createBodySdf(spec, lm);
  const maxBodyX = Math.max(lm.wristX + H * 0.055, lm.shoulderX + H * 0.095);
  const bodyMin: [number, number, number] = [-maxBodyX, lm.ankleY - H * 0.02, -H * 0.16];
  const bodyMax: [number, number, number] = [maxBodyX, lm.headY + H * 0.03, H * 0.16];
  const coreBodyGeo = extractSurfaceNetsSDF(bodySdf, {
    min: bodyMin,
    max: bodyMax,
    resolution: computeAdaptiveResolution({
      boundsSize: [bodyMax[0] - bodyMin[0], bodyMax[1] - bodyMin[1], bodyMax[2] - bodyMin[2]],
      baseResolution: [42, 60, 22],
      complexity: spec.body.build === 'athletic' || spec.body.build === 'curvy' ? 1.04 : 0.96,
      region: 'body',
      config: quality,
      minAxis: 14,
      maxAxis: 72,
      aspectBlend: 0.12,
    }),
    mirrorX: true,
    smoothIterations: computeAdaptiveSmoothIterations(4, quality),
    uvMode: 'cylindrical',
  });

  const handL = buildHandGeometry(lm, 1, quality);
  const handR = buildHandGeometry(lm, -1, quality);
  const footL = buildFootGeometry(lm, 1, quality);
  const footR = buildFootGeometry(lm, -1, quality);

  const nonFingerBones = Array.from(rig.bonesByName.keys()).filter(
    (n) => !n.includes('HandThumb') && !n.includes('HandIndex') && !n.includes('HandMiddle') && !n.includes('HandRing') && !n.includes('HandPinky')
  );
  bindProceduralSkinWeights(coreBodyGeo, rig.segments, new THREE.Vector3(), nonFingerBones, 3.3);

  const leftHandBones = ['LeftForeArm', 'LeftHand', ...['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'].flatMap((f) => [`LeftHand${f}1`, `LeftHand${f}2`, `LeftHand${f}3`])];
  const rightHandBones = ['RightForeArm', 'RightHand', ...['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'].flatMap((f) => [`RightHand${f}1`, `RightHand${f}2`, `RightHand${f}3`])];
  bindProceduralSkinWeights(handL.skin, rig.segments, new THREE.Vector3(), leftHandBones, 4.0);
  bindProceduralSkinWeights(handR.skin, rig.segments, new THREE.Vector3(), rightHandBones, 4.0);
  bindProceduralSkinWeights(handL.nails, rig.segments, new THREE.Vector3(), leftHandBones, 4.2);
  bindProceduralSkinWeights(handR.nails, rig.segments, new THREE.Vector3(), rightHandBones, 4.2);
  bindProceduralSkinWeights(footL.skin, rig.segments, new THREE.Vector3(), ['LeftLeg', 'LeftFoot', 'LeftToeBase'], 3.8);
  bindProceduralSkinWeights(footR.skin, rig.segments, new THREE.Vector3(), ['RightLeg', 'RightFoot', 'RightToeBase'], 3.8);
  bindProceduralSkinWeights(footL.nails, rig.segments, new THREE.Vector3(), ['LeftFoot', 'LeftToeBase'], 4.0);
  bindProceduralSkinWeights(footR.nails, rig.segments, new THREE.Vector3(), ['RightFoot', 'RightToeBase'], 4.0);

  const bodyMesh = new THREE.SkinnedMesh(coreBodyGeo, skinMat);
  bodyMesh.name = 'BodyMesh';
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  bodyMesh.bind(rig.skeleton);
  root.add(bodyMesh);

  const extremitySkinned: THREE.SkinnedMesh[] = [];
  const addSkinnedPart = (name: string, geo: THREE.BufferGeometry, mat: THREE.Material) => {
    const m = new THREE.SkinnedMesh(geo, mat);
    m.name = name; m.castShadow = true; m.receiveShadow = true; m.bind(rig.skeleton);
    root.add(m); extremitySkinned.push(m);
  };
  addSkinnedPart('LeftHandMesh', handL.skin, skinMat);
  addSkinnedPart('RightHandMesh', handR.skin, skinMat);
  addSkinnedPart('LeftFootMesh', footL.skin, skinMat);
  addSkinnedPart('RightFootMesh', footR.skin, skinMat);
  addSkinnedPart('LeftFingerNails', handL.nails, nailMat);
  addSkinnedPart('RightFingerNails', handR.nails, nailMat);
  addSkinnedPart('LeftToeNails', footL.nails, nailMat);
  addSkinnedPart('RightToeNails', footR.nails, nailMat);

  // --- 2. REFINED HEAD SDF + 21 MORPH TARGETS ---
  const headBaseY = H - headH;
  const headGeo = buildSculptedHeadSDF(spec, headW, headH, headD, quality);
  headGeo.translate(0, headBaseY, 0);

  const mouthY = headBaseY + headH * 0.242 + spec.mouth.verticalOffset;
  const morphInfo = generateFaceMorphTargets(headGeo, {
    headWidth: headW,
    headHeight: headH,
    headDepth: headD,
    mouthY,
    mouthZ: headD * 0.41,
    eyeY: lm.eyeY,
    eyeX: lm.eyeX,
    browY: lm.eyeY + headH * 0.075,
    cheekY: headBaseY + headH * 0.39,
  });

  bindProceduralSkinWeights(headGeo, rig.segments, new THREE.Vector3(), ['Neck', 'Head'], 4.0);
  const headMesh = new THREE.SkinnedMesh(headGeo, skinMat);
  headMesh.name = 'HeadMesh';
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  headMesh.morphTargetDictionary = morphInfo.dictionary;
  headMesh.morphTargetInfluences = new Array(morphInfo.names.length).fill(0);
  headMesh.bind(rig.skeleton);
  root.add(headMesh);

  const headBone = rig.bonesByName.get('Head')!;
  const headLocalOffset = headBaseY - lm.headY;

  // Soft closed vermilion lip overlays seated flush over sculpted lip mounds (zero teeth peeking at rest!)
  const { upper: uLipGeo, lower: lLipGeo } = buildLipsGeometry(spec, headW, headH, headD, quality);
  const upperLip = new THREE.Mesh(uLipGeo, lipMat);
  upperLip.name = 'UpperLip';
  upperLip.position.set(0, headLocalOffset + headH * 0.25 + spec.mouth.verticalOffset, headD * 0.43);
  headBone.add(upperLip);

  const lowerLip = new THREE.Mesh(lLipGeo, lipMat);
  lowerLip.name = 'LowerLip';
  lowerLip.position.set(0, headLocalOffset + headH * 0.236 + spec.mouth.verticalOffset, headD * 0.426);
  headBone.add(lowerLip);

  // Oral cavity, dental arches & tongue recessed cleanly BEHIND the closed lips (visible when jaw opens!)
  const cavityMat = new THREE.MeshStandardMaterial({ color: '#240b10', roughness: 0.94 });
  const cavity = new THREE.Mesh(
    new THREE.SphereGeometry(headW * 0.132, computeAdaptiveSegments(14, 'secondary', quality, 8), computeAdaptiveSegments(10, 'secondary', quality, 6)),
    cavityMat
  );
  cavity.scale.set(1.16, 0.52, 0.65);
  cavity.position.set(0, headLocalOffset + headH * 0.238 + spec.mouth.verticalOffset, headD * 0.295);
  headBone.add(cavity);

  const teethMat = new THREE.MeshStandardMaterial({ color: '#ebe6dc', roughness: 0.3 });
  const upperTeeth = new THREE.Mesh(buildDentalArchGeometry(headW, headH, 8, true), teethMat);
  upperTeeth.position.set(0, headLocalOffset + headH * 0.25 + spec.mouth.verticalOffset, headD * 0.292);
  headBone.add(upperTeeth);

  const lowerTeethGroup = new THREE.Group();
  lowerTeethGroup.name = 'LowerTeeth';
  lowerTeethGroup.position.set(0, headLocalOffset + headH * 0.228 + spec.mouth.verticalOffset, headD * 0.288);
  lowerTeethGroup.add(new THREE.Mesh(buildDentalArchGeometry(headW, headH, 8, false), teethMat));
  headBone.add(lowerTeethGroup);

  const tongueMat = new THREE.MeshStandardMaterial({ color: '#a84f5a', roughness: 0.52 });
  const tongueMesh = new THREE.Mesh(
    new THREE.SphereGeometry(headW * 0.072, computeAdaptiveSegments(12, 'secondary', quality, 8), computeAdaptiveSegments(8, 'secondary', quality, 6)),
    tongueMat
  );
  tongueMesh.scale.set(1.08, 0.32, 1.24);
  tongueMesh.position.set(0, headLocalOffset + headH * 0.224 + spec.mouth.verticalOffset, headD * 0.312);
  headBone.add(tongueMesh);

  // Sculpted ears seated clearly proud of the temporal skull plane
  const earGeo = buildSculptedEarGeometry(headH * 0.205 * spec.head.earSize, quality);
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, skinMat);
    ear.name = s > 0 ? 'LeftEar' : 'RightEar';
    ear.position.set(s * headW * 0.485, headLocalOffset + headH * 0.44, -headD * 0.058);
    ear.rotation.y = s * (0.28 + spec.head.earAngle * 0.34);
    ear.rotation.z = s * -0.06;
    ear.castShadow = true;
    headBone.add(ear);
  }

  // Realistic recessed eyes with calm focused natural eyelids (grazes top ~22% of iris, zero shocked stare!)
  const eyeRadius =
    headW *
    (maleChar ? 0.062 : 0.067) *
    THREE.MathUtils.clamp(spec.eyes.size, 0.88, 1.06) *
    (spec.eyes.shape === 'wide' ? 1.04 : spec.eyes.shape === 'narrow' ? 0.92 : 1.0);
  const eyeYLocal = headLocalOffset + headH * (maleChar ? 0.515 : 0.505) + spec.eyes.verticalOffset;
  const eyeZLocal = headD * 0.352;
  const eyeX = lm.eyeX;

  // Sweet-spot eyelid opening: calm, confident, alive human gaze
  const baseLidX = maleChar
    ? (spec.eyes.shape === 'hooded' ? -0.26 : -0.34)
    : (spec.eyes.shape === 'hooded' ? -0.32 : -0.4);
  const makeEye = (side: 1 | -1) => {
    const grp = new THREE.Group();
    grp.name = side === 1 ? 'EyeLeft' : 'EyeRight';
    grp.position.set(side * eyeX, eyeYLocal, eyeZLocal);

    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(eyeRadius, computeAdaptiveSegments(24, 'face', quality, 16), computeAdaptiveSegments(18, 'face', quality, 12)),
      eyeMat
    );
    ball.rotation.y = -Math.PI / 2;
    grp.add(ball);

    const cornea = new THREE.Mesh(
      new THREE.SphereGeometry(eyeRadius * 1.04, computeAdaptiveSegments(20, 'face', quality, 12), computeAdaptiveSegments(14, 'face', quality, 10)),
      corneaMat
    );
    cornea.renderOrder = 2;
    grp.add(cornea);
    headBone.add(grp);

    const lidScale = spec.eyes.shape === 'almond' ? 1.15 : spec.eyes.shape === 'hooded' ? 1.16 : 1.08;
    const lidTop = new THREE.Mesh(
      new THREE.SphereGeometry(eyeRadius * 1.13, computeAdaptiveSegments(20, 'face', quality, 12), computeAdaptiveSegments(12, 'face', quality, 8), 0, Math.PI * 2, 0, Math.PI * 0.5),
      lidMat
    );
    lidTop.position.set(side * eyeX, eyeYLocal, eyeZLocal);
    lidTop.rotation.x = baseLidX;
    lidTop.scale.set(lidScale, 1, 1.06);
    headBone.add(lidTop);

    const lidBot = new THREE.Mesh(
      new THREE.SphereGeometry(eyeRadius * 1.11, computeAdaptiveSegments(20, 'face', quality, 12), computeAdaptiveSegments(12, 'face', quality, 8), 0, Math.PI * 2, Math.PI * 0.52, Math.PI * 0.48),
      skinMat
    );
    lidBot.position.set(side * eyeX, eyeYLocal, eyeZLocal);
    lidBot.rotation.x = 0.22;
    lidBot.scale.set(lidScale, 1, 1.05);
    headBone.add(lidBot);

    const browMesh = new THREE.Mesh(
      buildSculptedBrowGeometry(side, eyeX, eyeYLocal, eyeZLocal, eyeRadius, headH, headD, spec, quality),
      browMat
    );
    browMesh.name = side === 1 ? 'BrowLeft' : 'BrowRight';
    headBone.add(browMesh);
    return { grp, lidTop, lidBot, browMesh };
  };

  const eyeL = makeEye(1);
  const eyeR = makeEye(-1);

  const lashMat = new THREE.MeshStandardMaterial({ color: '#141110', roughness: 0.9 });
  for (const s of [1, -1]) {
    const lash = new THREE.Mesh(
      new THREE.TorusGeometry(eyeRadius * 1.09, eyeRadius * 0.052, computeAdaptiveSegments(6, 'face', quality, 4), computeAdaptiveSegments(18, 'face', quality, 12), Math.PI * 0.84),
      lashMat
    );
    lash.position.set(s * eyeX, eyeYLocal + eyeRadius * 0.12, eyeZLocal + eyeRadius * 0.42);
    lash.rotation.set(0.14, 0, Math.PI * 0.08);
    headBone.add(lash);
  }

  // --- 3. VOLUMETRIC HAIR ENGINE ---
  const hairGroup = buildHairGroup(spec, headW, headH, headD, matEngine, quality);
  hairGroup.position.set(0, headLocalOffset, 0);
  headBone.add(hairGroup);

  // --- 4. GRAVITY-DRAPED CLOTHING ENGINE & ACCESSORIES ---
  const { group: clothingGroup, skinned: clothSkinned } = buildClothingParts(spec, lm, rig, matEngine, bodySdf, quality);
  root.add(clothingGroup);
  const accGroups = attachAccessories(spec, rig, headW, headH, headD, matEngine, headLocalOffset, quality);

  const skinnedMeshes: THREE.SkinnedMesh[] = [bodyMesh, headMesh, ...extremitySkinned, ...clothSkinned];
  const morphMeshes: THREE.Mesh[] = [headMesh];

  headBone.userData.lowerLipBaseY = lowerLip.position.y;
  headBone.userData.upperLipBaseY = upperLip.position.y;
  headBone.userData.lowerLip = lowerLip;
  headBone.userData.upperLip = upperLip;
  headBone.userData.lowerTeethBaseY = lowerTeethGroup.position.y;
  headBone.userData.tongueBaseY = tongueMesh.position.y;
  headBone.userData.lidTopBaseX = baseLidX;
  headBone.userData.browLeftBaseY = eyeL.browMesh.position.y;
  headBone.userData.browRightBaseY = eyeR.browMesh.position.y;
  headBone.userData.headH = headH;

  root.updateMatrixWorld(true);

  const dispose = () => {
    const mats = new Set<THREE.Material>();
    const geos = new Set<THREE.BufferGeometry>();
    root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.geometry) geos.add(m.geometry);
      if (Array.isArray(m.material)) m.material.forEach((x) => mats.add(x));
      else if (m.material) mats.add(m.material);
    });
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
    accGroups.forEach((g) => g.removeFromParent());
  };

  return {
    root, rig, headMesh, bodyMesh,
    eyeLeftGroup: eyeL.grp, eyeRightGroup: eyeR.grp,
    eyelidTopLeft: eyeL.lidTop, eyelidTopRight: eyeR.lidTop,
    eyelidBotLeft: eyeL.lidBot, eyelidBotRight: eyeR.lidBot,
    browLeft: eyeL.browMesh, browRight: eyeR.browMesh,
    lowerTeethGroup, tongueMesh, hairGroup, clothingGroup,
    skinnedMeshes, morphMeshes, landmarks: lm,
    headWidth: headW, headHeight: headH, headDepth: headD, dispose,
  };
}

export function applyFacialInfluences(
  built: BuiltCharacter,
  influences: Record<FacialTargetName, number>,
  eyeLookX = 0,
  eyeLookY = 0
): void {
  const dict = built.headMesh.morphTargetDictionary;
  const inf = built.headMesh.morphTargetInfluences;
  if (dict && inf) {
    for (const [key, val] of Object.entries(influences)) {
      const idx = dict[key];
      if (idx !== undefined) inf[idx] = THREE.MathUtils.clamp(val, 0, 1);
    }
  }

  const headBone = built.rig.bonesByName.get('Head')!;
  const headH = (headBone.userData.headH as number) || 0.22;

  const jawSum = THREE.MathUtils.clamp(
    (influences.jawOpen ?? 0) +
      (influences.mouthOpen ?? 0) * 0.72 +
      (influences.viseme_A ?? 0) * 0.88 +
      (influences.viseme_O ?? 0) * 0.72 +
      (influences.viseme_E ?? 0) * 0.42 +
      (influences.viseme_I ?? 0) * 0.2 +
      (influences.viseme_U ?? 0) * 0.26,
    0, 1.1
  );
  const spread = THREE.MathUtils.clamp(
    (influences.mouthSmile ?? 0) * 0.22 +
      (influences.mouthWide ?? 0) * 0.28 +
      (influences.viseme_I ?? 0) * 0.24 -
      (influences.mouthPucker ?? 0) * 0.34 -
      (influences.viseme_U ?? 0) * 0.38 -
      (influences.viseme_O ?? 0) * 0.24,
    -0.45, 0.45
  );

  const lowerLip = headBone.userData.lowerLip as THREE.Mesh | undefined;
  const upperLip = headBone.userData.upperLip as THREE.Mesh | undefined;
  if (lowerLip && upperLip) {
    const lBase = headBone.userData.lowerLipBaseY as number;
    const uBase = headBone.userData.upperLipBaseY as number;
    lowerLip.position.y = lBase - jawSum * headH * 0.088 + (influences.viseme_F ?? 0) * headH * 0.018;
    upperLip.position.y = uBase + jawSum * headH * 0.016;
    lowerLip.scale.set(1 + spread, 1 + (influences.viseme_O ?? 0) * 0.25, 1 + (influences.mouthPucker ?? 0) * 0.35);
    upperLip.scale.set(1 + spread, 1, 1 + (influences.mouthPucker ?? 0) * 0.35);
    const smileRot = (influences.mouthSmile ?? 0) * 0.14 - (influences.mouthFrown ?? 0) * 0.16;
    upperLip.rotation.x = -smileRot;
    lowerLip.rotation.x = smileRot;
  }

  built.lowerTeethGroup.position.y = (headBone.userData.lowerTeethBaseY as number) - jawSum * headH * 0.072;
  built.tongueMesh.position.y = (headBone.userData.tongueBaseY as number) - jawSum * headH * 0.055;

  const jawBone = built.rig.bonesByName.get('Jaw');
  if (jawBone) jawBone.rotation.x = jawSum * 0.34;

  const baseLidX = (headBone.userData.lidTopBaseX as number) ?? -0.34;
  built.eyelidTopLeft.rotation.x = THREE.MathUtils.lerp(baseLidX, 0.18, influences.eyeBlinkLeft ?? 0);
  built.eyelidTopRight.rotation.x = THREE.MathUtils.lerp(baseLidX, 0.18, influences.eyeBlinkRight ?? 0);

  const browLift = ((influences.browUp ?? 0) - (influences.browFurrow ?? 0) * 0.72) * headH * 0.034;
  const browTilt = (influences.browFurrow ?? 0) * 0.18 - (influences.browUp ?? 0) * 0.08;
  built.browLeft.position.y = ((headBone.userData.browLeftBaseY as number) ?? 0) + browLift;
  built.browRight.position.y = ((headBone.userData.browRightBaseY as number) ?? 0) + browLift;
  built.browLeft.rotation.z = -browTilt;
  built.browRight.rotation.z = browTilt;

  built.eyeLeftGroup.rotation.y = eyeLookX * 0.28;
  built.eyeRightGroup.rotation.y = eyeLookX * 0.28;
  built.eyeLeftGroup.rotation.x = -eyeLookY * 0.2;
  built.eyeRightGroup.rotation.x = -eyeLookY * 0.2;
}
