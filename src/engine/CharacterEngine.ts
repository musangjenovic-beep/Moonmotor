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
import { buildHairGroup } from './HairEngine';
import { buildClothingParts, type BodySdfFn } from './ClothingEngine';
import {
  bindProceduralSkinWeights,
  createHumanoidSkeleton,
  type HumanoidLandmarks,
  type RigBuildResult,
} from './SkeletonEngine';
import { generateFaceMorphTargets } from './FacialEngine';
import type { CharacterSpec, FacialTargetName } from './types';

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

/** Classical balanced adult proportions (~7.45 heads tall) */
export function computeLandmarks(spec: CharacterSpec): HumanoidLandmarks {
  const H = spec.body.height;
  const buildMul =
    spec.body.build === 'slim' ? 0.88
    : spec.body.build === 'athletic' ? 1.05
    : spec.body.build === 'broad' ? 1.13
    : spec.body.build === 'curvy' ? 1.03
    : 1.0;

  const legFactor = spec.body.limbLength;
  const headUnit = (H / 7.45) * spec.body.headScale;
  const headTopY = H;
  const headBaseY = H - headUnit;
  const neckLen = headUnit * 0.4;
  const neckY = headBaseY - neckLen * 0.46;
  const headY = headBaseY + headUnit * 0.14;
  const shoulderY = headBaseY - neckLen;
  const spine2Y = shoulderY - H * 0.082;
  const spine1Y = shoulderY - H * 0.175;
  const spineY = shoulderY - H * 0.255;
  const hipsY = H * (0.505 + (legFactor - 1) * 0.08);
  const kneeY = hipsY * 0.535;
  const ankleY = H * 0.048;

  // Harmonious relaxed shoulder width
  const shoulderX = H * 0.109 * spec.body.shoulderWidth * buildMul;
  const upperArmLen = H * 0.168 * legFactor;
  const foreArmLen = H * 0.15 * legFactor;
  const handLen = H * 0.098 * Math.sqrt(spec.body.headScale * 0.65 + 0.35);

  // Relaxed natural A-pose hang with crisp arm-to-hip air gap (prevents sleeve-to-torso garment fusion!)
  const armAngle = 0.29;
  const elbowX = shoulderX + Math.sin(armAngle) * upperArmLen;
  const elbowY = shoulderY - Math.cos(armAngle) * upperArmLen;
  const wristAngle = 0.25;
  const wristX = elbowX + Math.sin(wristAngle) * foreArmLen;
  const wristY = elbowY - Math.cos(wristAngle) * foreArmLen;

  const hipX = H * 0.055 * spec.body.hipWidth * (spec.body.build === 'curvy' ? 1.12 : buildMul * 0.96);
  const footLen = H * 0.148;

  const headH = headUnit * spec.head.height;
  const headW = headUnit * 0.72 * spec.head.width;
  const headD = headUnit * 0.83 * spec.head.depth;

  return {
    hipsY, spineY, spine1Y, spine2Y, neckY, headY, headTopY,
    jawY: headBaseY + headH * 0.24,
    jawZ: headD * 0.11,
    // Classical mid-head eye placement (50% headH)
    eyeY: headBaseY + headH * 0.505 + spec.eyes.verticalOffset,
    eyeZ: headD * 0.345,
    eyeX: headW * 0.194 * spec.eyes.spacing,
    shoulderX, shoulderY, elbowX, elbowY, wristX, wristY, handLen,
    hipX, kneeY, ankleY, footLen, totalHeight: H,
  };
}

/* ============================================================================
 * 1. REFINED ANATOMICAL HEAD & FACE SDF
 * ============================================================================ */

function buildSculptedHeadSDF(
  spec: CharacterSpec,
  headW: number,
  headH: number,
  headD: number
): THREE.BufferGeometry {
  const skull = spec.head.skullShape;
  const jawMul = spec.head.jawWidth;
  const chinMul = spec.head.chinLength;
  const cheek = spec.head.cheekboneFullness;
  const forehead = spec.head.foreheadHeight;

  const eyeX = headW * 0.194 * spec.eyes.spacing;
  const eyeY = headH * 0.505 + spec.eyes.verticalOffset;

  const n = spec.nose;
  const noseW = headW * 0.084 * n.width;
  const noseTopY = headH * (0.495 + 0.032 * n.length);
  const noseTipY = headH * 0.362 + n.tipLift * headH * 0.016;
  const noseRootZ = headD * 0.368;
  const noseTipZ = headD * (0.44 + 0.044 * n.bridgeHeight);

  const m = spec.mouth;
  const mouthY = headH * 0.245 + m.verticalOffset;
  const mouthHalfW = headW * 0.158 * m.width * (m.shape === 'wide' ? 1.12 : 1.0);
  const lipT = headH * 0.018 * m.lipThickness * (m.shape === 'full' ? 1.2 : m.shape === 'thin' ? 0.72 : 1.0);

  const craniumRX = headW * 0.49 * (skull === 'round' ? 1.04 : skull === 'long' ? 0.92 : skull === 'heart' ? 1.06 : 1.0);
  const craniumRY = headH * 0.425 * (skull === 'long' ? 1.04 : skull === 'round' ? 0.96 : 1.0);
  const craniumRZ = headD * 0.5 * (skull === 'round' ? 1.02 : 1.0);
  const jawCornerX = headW * 0.342 * jawMul * (skull === 'square' ? 1.1 : skull === 'heart' ? 0.87 : 1.0);

  const sdf = (ax: number, y: number, z: number): number => {
    // Cranium & balanced occiput
    let d = sdEllipsoid(ax, y, z, 0, headH * 0.585, -headD * 0.048, craniumRX, craniumRY, craniumRZ);
    const occiput = sdEllipsoid(ax, y, z, 0, headH * 0.525, -headD * 0.165, craniumRX * 0.87, headH * 0.31, headD * 0.365);
    d = smin(d, occiput, headW * 0.12);

    // Smooth rounded forehead flowing directly into brow & nasion
    const fh = sdEllipsoid(ax, y, z, 0, headH * 0.67, headD * 0.125, craniumRX * 0.85, headH * 0.195 * forehead, headD * 0.345);
    d = smin(d, fh, headW * 0.11);

    // Very subtle temple plane flattening (no pinched dents!)
    const templeCut = sdEllipsoid(ax, y, z, headW * 0.54, headH * 0.58, headD * 0.18, headW * 0.085, headH * 0.13, headD * 0.16);
    d = smax(d, -templeCut, headW * 0.1);

    // Facial maxilla / midface plane
    const faceMask = sdEllipsoid(ax, y, z, 0, headH * 0.372, headD * 0.075, headW * 0.408, headH * 0.275, headD * 0.355);
    d = smin(d, faceMask, headW * 0.115);

    // Graceful sculpted cheekbones tapering toward ear
    const zygoma = sdRoundCone(
      ax, y, z,
      headW * 0.195, headH * 0.405, headD * 0.29,
      headW * 0.375, headH * 0.43, headD * 0.075,
      headW * (0.095 + cheek * 0.022),
      headW * (0.082 + cheek * 0.018)
    );
    d = smin(d, zygoma, headW * 0.095);

    // Soft continuous jaw ramus -> mandibular body -> rounded chin
    const jawRamus = sdRoundCone(
      ax, y, z,
      jawCornerX, headH * 0.385, -headD * 0.055,
      jawCornerX * 0.92, headH * 0.215, headD * 0.04,
      headW * 0.102, headW * 0.09
    );
    d = smin(d, jawRamus, headW * 0.085);

    const jawBody = sdRoundCone(
      ax, y, z,
      jawCornerX * 0.9, headH * 0.215, headD * 0.045,
      headW * 0.068, headH * 0.092, headD * 0.295 * chinMul,
      headW * 0.088, headW * (skull === 'square' ? 0.102 : 0.084)
    );
    d = smin(d, jawBody, headW * 0.092);

    // Smooth buccal cheek volume connecting zygoma to jawline
    const cheekPad = sdEllipsoid(ax, y, z, headW * 0.21, headH * 0.285, headD * 0.175, headW * 0.145, headH * 0.138, headD * 0.168);
    d = smin(d, cheekPad, headW * 0.095);

    // Gentle rounded chin
    const chin = sdEllipsoid(ax, y, z, 0, headH * 0.092, headD * 0.312 * chinMul, headW * (skull === 'square' ? 0.148 : 0.122), headH * 0.072, headD * 0.115);
    d = smin(d, chin, headW * 0.072);

    // Smooth perioral muzzle integrating cheeks into lips
    const muzzle = sdEllipsoid(ax, y, z, 0, mouthY + headH * 0.016, headD * 0.28, headW * 0.212, headH * 0.112, headD * 0.142);
    d = smin(d, muzzle, headW * 0.078);

    // Soft supraorbital brow ridge (flows naturally into temples & glabella)
    const brow = sdRoundCone(
      ax, y, z,
      0, eyeY + headH * 0.074, headD * 0.382,
      headW * 0.285, eyeY + headH * 0.072, headD * 0.27,
      headW * 0.06, headW * 0.05
    );
    d = smin(d, brow, headW * 0.062);

    // Smooth balanced orbital sockets (natural fleshy recess, no dark skull holes)
    const socket = sdEllipsoid(
      ax, y, z,
      eyeX, eyeY, headD * 0.422,
      headW * 0.112, headH * 0.058, headD * 0.092
    );
    d = smax(d, -socket, headW * 0.048);

    // Volumetric nose with smooth nasion bridge, soft rounded tip & subtle alar wings
    const midY = (noseTopY + noseTipY) * 0.5;
    const hump = n.shape === 'aquiline' ? headD * 0.018 : n.shape === 'button' ? -headD * 0.014 : 0;
    const noseBridge = sdRoundCone(
      ax, y, z,
      0, noseTopY, noseRootZ,
      0, midY, (noseRootZ + noseTipZ) * 0.5 + hump - headD * 0.01,
      headW * 0.054, headW * (n.shape === 'broad' ? 0.06 : 0.046)
    );
    const noseLower = sdRoundCone(
      ax, y, z,
      0, midY, (noseRootZ + noseTipZ) * 0.5 + hump - headD * 0.01,
      0, noseTipY, noseTipZ,
      headW * (n.shape === 'broad' ? 0.06 : 0.046),
      headW * (n.shape === 'broad' ? 0.07 : 0.055)
    );
    const noseTip = sdEllipsoid(ax, y, z, 0, noseTipY, noseTipZ, noseW * 0.65, headH * 0.032, headD * 0.042);
    const alar = sdEllipsoid(ax, y, z, noseW * 0.64, noseTipY - headH * 0.012, noseTipZ - headD * 0.046, noseW * 0.48, headH * 0.025, headD * 0.04);

    let noseD = smin(noseBridge, noseLower, headW * 0.034);
    noseD = smin(noseD, noseTip, headW * 0.034);
    noseD = smin(noseD, alar, headW * 0.03);
    d = smin(d, noseD, headW * 0.045);

    const nostril = sdEllipsoid(ax, y, z, noseW * 0.4, noseTipY - headH * 0.026, noseTipZ - headD * 0.042, noseW * 0.17, headH * 0.011, headD * 0.02);
    d = smax(d, -nostril, headW * 0.012);

    // Gentle philtrum groove (never pinches upper lip)
    const philtrum = sdCapsule(ax, y, z, 0, noseTipY - headH * 0.036, headD * 0.432, 0, mouthY + lipT * 1.1, headD * 0.432, headW * 0.015);
    d = smax(d, -philtrum, headW * 0.028);

    // Sculpted integrated upper & lower lips
    const upperLip = sdRoundCone(
      ax, y, z,
      0, mouthY + lipT * (m.shape === 'cupid' ? 0.72 : 0.56), headD * 0.412,
      mouthHalfW, mouthY - lipT * 0.06, headD * 0.342,
      lipT * 0.88, lipT * 0.38
    );
    const lowerLip = sdRoundCone(
      ax, y, z,
      0, mouthY - lipT * 0.66, headD * 0.408,
      mouthHalfW * 0.92, mouthY - lipT * 0.16, headD * 0.34,
      lipT * 0.98, lipT * 0.36
    );
    d = smin(d, upperLip, headW * 0.028);
    d = smin(d, lowerLip, headW * 0.028);

    // Gentle mentolabial fold flowing smoothly into chin
    const chinHollow = sdCapsule(ax, y, z, 0, mouthY - lipT * 1.9, headD * 0.425, headW * 0.09, mouthY - lipT * 1.85, headD * 0.385, headH * 0.015);
    d = smax(d, -chinHollow, headW * 0.03);

    const oralSlit = sdRoundCone(
      ax, y, z,
      0, mouthY - lipT * 0.04, headD * 0.448,
      mouthHalfW * 0.84, mouthY - lipT * 0.11, headD * 0.36,
      lipT * 0.28, lipT * 0.14
    );
    d = smax(d, -oralSlit, headW * 0.018);

    // Smooth submental plane & neck cylinder socket
    const neckSocket = sdRoundCone(
      ax, y, z,
      0, -headH * 0.085, -headD * 0.068,
      0, headH * 0.24, -headD * 0.058,
      headW * 0.29, headW * 0.31
    );
    d = smin(d, neckSocket, headW * 0.095);

    const submentalCut = sdEllipsoid(ax, y, z, 0, headH * 0.012, headD * 0.255, headW * 0.21, headH * 0.058, headD * 0.135);
    d = smax(d, -submentalCut, headW * 0.055);

    return d;
  };

  return extractSurfaceNetsSDF(sdf, {
    min: [-headW * 0.62, -headH * 0.085, -headD * 0.64],
    max: [headW * 0.62, headH * 1.07, headD * 0.62],
    resolution: [42, 48, 40],
    mirrorX: true,
    smoothIterations: 4,
    uvMode: 'spherical',
  });
}

/* ============================================================================
 * 2. HARMONIOUS SEAMLESS BODY SDF (Shared with ClothingEngine)
 * ============================================================================ */

function createBodySdf(spec: CharacterSpec, lm: HumanoidLandmarks): BodySdfFn {
  const H = lm.totalHeight;
  const buildMul =
    spec.body.build === 'slim' ? 0.87
    : spec.body.build === 'athletic' ? 1.05
    : spec.body.build === 'broad' ? 1.13
    : spec.body.build === 'curvy' ? 1.03
    : 1.0;

  const isCurvy = spec.body.build === 'curvy';
  const isAthletic = spec.body.build === 'athletic' || spec.body.build === 'broad';

  const sX = lm.shoulderX;
  const sY = lm.shoulderY;
  const chestD = H * 0.062 * spec.body.chestDepth * buildMul;
  const waistW = H * 0.07 * spec.body.waistWidth * (isCurvy ? 0.84 : buildMul * 0.93);
  const hipW = lm.hipX * 1.44;
  const neckR = H * 0.03 * (spec.body.build === 'broad' ? 1.07 : 0.98);

  const armRSh = H * 0.032 * buildMul;
  const armRBic = H * 0.029 * buildMul;
  const armRElb = H * 0.0225 * buildMul;
  const armRFor = H * 0.0245 * buildMul;
  const armRWr = H * 0.0165 * buildMul;

  const thighR = H * 0.053 * (isCurvy ? 1.1 : isAthletic ? 1.05 : buildMul);
  const kneeR = H * 0.0325 * buildMul;
  const calfR = H * 0.0365 * (isAthletic ? 1.05 : buildMul);
  const ankleR = H * 0.021 * buildMul;

  const eX = lm.elbowX;
  const eY = lm.elbowY;
  const wX = lm.wristX;
  const wY = lm.wristY;
  const hX = lm.hipX;
  const kY = lm.kneeY;
  const aY = lm.ankleY;

  return (ax: number, y: number, z: number): number => {
    // Pelvis with gentle anterior tilt for natural human S-curve
    let d = sdEllipsoid(ax, y, z, 0, lm.hipsY + H * 0.004, -H * 0.008, hipW * 0.95, H * 0.075, chestD * 0.92);
    const glute = sdEllipsoid(ax, y, z, hX * 0.68, lm.hipsY - H * 0.01, -chestD * 0.52, hX * 0.8, H * 0.058, chestD * (isCurvy ? 0.78 : 0.62));
    d = smin(d, glute, H * 0.034);

    // Lumbar waist curving gently forward
    const waist = sdEllipsoid(ax, y, z, 0, lm.spineY + H * 0.015, H * 0.006, waistW * 0.96, H * 0.076, chestD * 0.79);
    d = smin(d, waist, H * 0.05);

    // Ribcage & upper torso leaning subtly back for upright natural posture
    const ribcage = sdEllipsoid(ax, y, z, 0, lm.spine1Y + H * 0.034, -H * 0.002, waistW * 1.1, H * 0.114, chestD * 0.95);
    d = smin(d, ribcage, H * 0.054);

    const pec = sdEllipsoid(ax, y, z, sX * 0.34, lm.spine2Y + H * 0.012, chestD * (isCurvy ? 0.52 : 0.38), sX * 0.35, H * (isCurvy ? 0.05 : 0.044), chestD * (isCurvy ? 0.6 : 0.44));
    d = smin(d, pec, H * 0.038);

    const lats = sdRoundCone(ax, y, z, sX * 0.36, lm.spine1Y + H * 0.02, -chestD * 0.16, sX * 0.68, sY - H * 0.02, -chestD * 0.06, H * 0.044 * buildMul, H * 0.04 * buildMul);
    d = smin(d, lats, H * 0.048);

    // Graceful trapezius & clavicle slope (zero stiff square shoulder bar!)
    const clavicle = sdRoundCone(ax, y, z, 0, sY + H * 0.005, H * 0.015, sX * 0.86, sY - H * 0.018, -H * 0.002, H * 0.033, H * 0.028);
    d = smin(d, clavicle, H * 0.036);

    const trap = sdRoundCone(ax, y, z, sX * 0.6, sY - H * 0.016, -H * 0.01, neckR * 0.78, lm.neckY + H * 0.012, -H * 0.008, H * 0.031, neckR * 0.9);
    d = smin(d, trap, H * 0.046);

    const neck = sdRoundCone(ax, y, z, 0, sY + H * 0.012, -H * 0.006, 0, lm.headY + H * 0.032, -H * 0.008, neckR * 1.12, neckR * 0.96);
    d = smin(d, neck, H * 0.045);

    const spineGroove = sdCapsule(ax, y, z, 0, lm.spineY - H * 0.015, -chestD * 1.05, 0, sY - H * 0.02, -chestD * 1.02, H * 0.016);
    d = smax(d, -spineGroove, H * 0.024);

    // Rounded deltoid cap -> upper arm -> bicep -> forearm -> wrist
    const deltoid = sdEllipsoid(ax, y, z, sX * 0.92, sY - H * 0.016, -H * 0.004, armRSh * 1.04, armRSh * 1.14, armRSh * 1.02);
    d = smin(d, deltoid, H * 0.032);

    const upperArm = sdRoundCone(ax, y, z, sX * 0.92, sY - H * 0.016, -H * 0.004, eX, eY, -H * 0.005, armRBic, armRElb);
    d = smin(d, upperArm, H * 0.024);

    const midUAX = (sX * 0.92 + eX) * 0.5;
    const midUAY = (sY + eY) * 0.5;
    const bicep = sdEllipsoid(ax, y, z, midUAX, midUAY, H * 0.004, armRBic * 0.84, H * 0.046, armRBic * 0.88);
    d = smin(d, bicep, H * 0.022);

    const forearm = sdRoundCone(ax, y, z, eX, eY, -H * 0.005, wX, wY, H * 0.005, armRFor, armRWr);
    d = smin(d, forearm, H * 0.018);

    // Harmonious continuous legs (thigh -> quad -> knee -> gastrocnemius -> ankle)
    const thighUpper = sdRoundCone(ax, y, z, hX * 0.95, lm.hipsY - H * 0.014, 0, hX, kY, H * 0.006, thighR, kneeR);
    d = smin(d, thighUpper, H * 0.034);

    const quad = sdEllipsoid(ax, y, z, hX, THREE.MathUtils.lerp(kY, lm.hipsY, 0.54), H * 0.013, thighR * 0.86, H * 0.114, thighR * 0.88);
    d = smin(d, quad, H * 0.024);

    const knee = sdEllipsoid(ax, y, z, hX, kY, H * 0.009, kneeR * 0.94, kneeR * 1.08, kneeR * 0.94);
    d = smin(d, knee, H * 0.018);

    const calfTopY = THREE.MathUtils.lerp(aY, kY, 0.68);
    const lowerLeg = sdRoundCone(ax, y, z, hX, kY, H * 0.004, hX, aY - H * 0.014, -H * 0.002, kneeR * 0.92, ankleR);
    d = smin(d, lowerLeg, H * 0.02);

    const gastroc = sdEllipsoid(ax, y, z, hX, calfTopY, -H * 0.014, calfR * 0.88, H * 0.072, calfR * 0.98);
    d = smin(d, gastroc, H * 0.024);

    const ankleBall = sdEllipsoid(ax, y, z, hX, aY + H * 0.004, 0, ankleR * 1.12, H * 0.016, ankleR * 1.04);
    d = smin(d, ankleBall, H * 0.012);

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
  side: 1 | -1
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

    // Smooth tapered wrist bridge matching forearm radius seamlessly (no wrist bump!)
    let d = sdRoundCone(x, y, z, -L * 0.12, 0, 0, L * 0.14, -L * 0.004, 0, L * 0.118, L * 0.122);

    // Flattened organic palm slab with slight natural arch
    const palmCore = sdEllipsoid(x, y, z, L * 0.29, -L * 0.006, L * 0.004, L * 0.265, L * 0.068, L * 0.2);
    const palmMid = sdEllipsoid(x, y, z, L * 0.45, -L * 0.01, -L * 0.006, L * 0.155, L * 0.062, L * 0.228);
    d = smin(d, palmCore, L * 0.1);
    d = smin(d, palmMid, L * 0.09);

    // Soft palmar muscle cushions (no protruding wrist bump on pinky side!)
    const thenar = sdEllipsoid(x, y, z, L * 0.22, -L * 0.036, L * 0.12, L * 0.135, L * 0.048, L * 0.082);
    const hypothenar = sdEllipsoid(x, y, z, L * 0.29, -L * 0.028, -L * 0.12, L * 0.145, L * 0.038, L * 0.064);
    d = smin(d, thenar, L * 0.065);
    d = smin(d, hypothenar, L * 0.068);

    // Soft thumb web space (first dorsal interosseous muscle)
    const thumbWeb = sdRoundCone(x, y, z, L * 0.16, -L * 0.015, L * 0.14, L * 0.31, -L * 0.016, L * 0.215, L * 0.062, L * 0.046);
    d = smin(d, thumbWeb, L * 0.05);

    // Subtle cupped palm hollow on underside (never bloated like a boxing glove!)
    const palmHollow = sdEllipsoid(x, y, z, L * 0.34, -L * 0.095, -L * 0.01, L * 0.13, L * 0.04, L * 0.1);
    d = smax(d, -palmHollow, L * 0.042);

    // 5 continuous 3-phalange fingers smoothly blended into palm with soft interdigital webbing
    for (let i = 0; i < fingerChains.length; i++) {
      const fc = fingerChains[i];
      // Subtle metacarpal bridge running along the back of the palm (zero isolated knuckle balls!)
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
      // Natural smooth webbing join into the palm (larger k for thumb!)
      d = smin(d, fdDist, fc.isThumb ? L * 0.032 : L * 0.02);
    }

    return d;
  };

  const minX = side === 1 ? -L * 0.14 : -L * 1.24;
  const maxX = side === 1 ? L * 1.24 : L * 0.14;
  const skin = extractSurfaceNetsSDF(handSdf, {
    min: [minX, -L * 0.24, -L * 0.34],
    max: [maxX, L * 0.14, L * 0.42],
    resolution: [26, 18, 22],
    smoothIterations: 3,
    uvMode: 'cylindrical',
  });
  skin.applyQuaternion(alignQ);
  skin.translate(wrist.x, wrist.y, wrist.z);

  // Subtle curved dorsal fingernails seated flush on each distal tip
  const nailParts: THREE.BufferGeometry[] = [];
  for (const fc of fingerChains) {
    const nailGeo = new THREE.SphereGeometry(fc.r0 * 0.48, 8, 6);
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
  side: 1 | -1
): { skin: THREE.BufferGeometry; nails: THREE.BufferGeometry } {
  const footLen = lm.footLen;
  const footW = footLen * 0.38;
  const hx = lm.hipX * side;
  const aY = lm.ankleY;

  const toeDefs = [
    { xOff: -0.26, len: 0.2, r: 0.115 },
    { xOff: -0.07, len: 0.19, r: 0.088 },
    { xOff: 0.1, len: 0.17, r: 0.082 },
    { xOff: 0.25, len: 0.145, r: 0.074 },
    { xOff: 0.38, len: 0.12, r: 0.066 },
  ];

  const footSdf = (x: number, y: number, z: number): number => {
    const heel = sdEllipsoid(x, y, z, 0, aY * 0.42, -footLen * 0.12, footW * 0.4, aY * 0.44, footLen * 0.18);
    const instep = sdRoundCone(x, y, z, 0, aY * 1.0, -footLen * 0.02, 0, aY * 0.32, footLen * 0.34, footW * 0.34, footW * 0.46);
    const midfoot = sdRoundCone(x, y, z, 0, aY * 0.3, -footLen * 0.08, 0, aY * 0.24, footLen * 0.34, footW * 0.36, footW * 0.47);
    const ball = sdEllipsoid(x, y, z, 0, aY * 0.26, footLen * 0.38, footW * 0.48, aY * 0.26, footLen * 0.18);
    let d = smin(heel, instep, footW * 0.2);
    d = smin(d, midfoot, footW * 0.18);
    d = smin(d, ball, footW * 0.16);

    for (const t of toeDefs) {
      const tx = -t.xOff * footW * side;
      const tr = footW * t.r;
      const td = sdRoundCone(
        x, y, z,
        tx, Math.max(tr * 0.88, 0.008), footLen * 0.44,
        tx, Math.max(tr * 0.72, 0.006), footLen * (0.44 + t.len),
        tr * 0.92, tr * 0.74
      );
      d = smin(d, td, footW * 0.055);
    }

    const archCut = sdEllipsoid(x, y, z, -side * footW * 0.22, -0.002, footLen * 0.1, footW * 0.3, aY * 0.14, footLen * 0.17);
    d = smax(d, -archCut, footW * 0.08);
    d = smax(d, -y, 0.002);
    return d;
  };

  const skin = extractSurfaceNetsSDF(footSdf, {
    min: [-footW * 0.65, -0.004, -footLen * 0.35],
    max: [footW * 0.65, aY * 1.32, footLen * 0.72],
    resolution: [20, 16, 30],
    smoothIterations: 2,
    uvMode: 'cylindrical',
  });
  skin.translate(hx, 0, 0);

  const nailParts: THREE.BufferGeometry[] = [];
  for (const t of toeDefs) {
    const tx = hx - t.xOff * footW * side;
    const tr = footW * t.r;
    const nail = new THREE.SphereGeometry(tr * 0.54, 8, 6);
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

function buildSculptedEarGeometry(size: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const shell = new THREE.SphereGeometry(size * 0.34, 14, 12);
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
  parts.push(createVariableTube(helixCurve, 18, 8, (t) => Math.max(0.002, size * THREE.MathUtils.lerp(0.068, 0.095, t > 0.72 ? (t - 0.72) / 0.28 : 0.2)), true));

  const antiCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-size * 0.02, size * 0.22, size * 0.07),
    new THREE.Vector3(size * 0.1, size * 0.16, size * 0.05),
    new THREE.Vector3(size * 0.08, -size * 0.12, size * 0.05),
  ]);
  parts.push(createVariableTube(antiCurve, 10, 6, () => Math.max(0.002, size * 0.046), true));

  const lobe = new THREE.SphereGeometry(size * 0.135, 10, 8);
  lobe.scale(0.82, 1.05, 0.65);
  lobe.translate(size * 0.04, -size * 0.36, size * 0.02);
  parts.push(lobe);

  const tragus = new THREE.SphereGeometry(size * 0.065, 8, 8);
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
  headD: number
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
  const upper = createVariableTube(
    upperCurve, 22, 10,
    (t) => Math.max(rMin, thickBase * 0.52 * Math.pow(Math.sin(t * Math.PI), 0.6)),
    true
  );
  const lower = createVariableTube(
    lowerCurve, 22, 10,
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
  spec: CharacterSpec
): THREE.BufferGeometry {
  const arch = spec.eyes.browArch;
  const bThick = headH * 0.0155 * spec.eyes.browThickness;
  const browZ = Math.max(eyeZLocal + eyeRadius * 1.72, headD * 0.448);
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(side * (eyeX - eyeRadius * 1.15), eyeYLocal + eyeRadius * 1.38, browZ + headD * 0.008),
    new THREE.Vector3(side * (eyeX - eyeRadius * 0.16), eyeYLocal + eyeRadius * (1.64 + arch * 0.2), browZ + headD * 0.012),
    new THREE.Vector3(side * (eyeX + eyeRadius * 0.54), eyeYLocal + eyeRadius * (1.7 + arch * 0.32), browZ - headD * 0.018),
    new THREE.Vector3(side * (eyeX + eyeRadius * 1.38), eyeYLocal + eyeRadius * (1.36 + arch * 0.08), browZ - headD * 0.072),
  ]);
  const geo = createVariableTube(
    curve,
    18,
    10,
    (t) => Math.max(0.0018, bThick * THREE.MathUtils.lerp(1.0, 0.28, Math.pow(t, 1.3))),
    true
  );
  const yCenter = eyeYLocal + eyeRadius * 1.52;
  // Scale around (0, yCenter, browZ) so eyebrows stay flush on the brow ridge instead of pulling back into skull!
  geo.translate(0, -yCenter, -browZ);
  geo.scale(1, 0.65, 0.72);
  geo.translate(0, yCenter, browZ);
  geo.computeVertexNormals();
  return geo;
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
  headLocalOffset: number
): THREE.Group[] {
  const created: THREE.Group[] = [];
  const headBone = rig.bonesByName.get('Head')!;
  const spine2Bone = rig.bonesByName.get('Spine2')!;
  const eyeYLocal = headLocalOffset + headH * 0.505 + spec.eyes.verticalOffset;
  const eyeZLocal = headD * 0.422;
  const eyeX = headW * 0.194 * spec.eyes.spacing;

  if (spec.clothing.accessories.includes('glasses')) {
    const g = new THREE.Group();
    g.name = 'AccessoryGlasses';
    const frameMat = matEngine.createMaterial('metal', spec.clothing.accessoryColor, { roughness: 0.22, metalness: 0.9 });
    const lensMat = matEngine.createMaterial('glass', '#dbeafe');
    for (const s of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(headW * 0.118, headW * 0.01, 10, 24), frameMat);
      ring.position.set(s * eyeX, eyeYLocal, eyeZLocal + headD * 0.045);
      g.add(ring);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(headW * 0.112, 24), lensMat);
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
    const capMat = matEngine.createMaterial('fabric', spec.clothing.accessoryColor);
    const crown = new THREE.Mesh(new THREE.SphereGeometry(headW * 0.54, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.52), capMat);
    crown.scale.set(1.0, (headH / headW) * 0.65, (headD / headW) * 1.04);
    crown.position.set(0, headLocalOffset + headH * 0.64, -headD * 0.04);
    crown.castShadow = true;
    g.add(crown);
    const visor = new THREE.Mesh(new THREE.CylinderGeometry(headW * 0.44, headW * 0.48, headH * 0.025, 20, 1, false, -Math.PI * 0.42, Math.PI * 0.84), capMat);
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
    const chainMat = matEngine.createMaterial('metal', '#d4af37', { roughness: 0.2, metalness: 0.96 });
    const torus = new THREE.Mesh(new THREE.TorusGeometry(headW * 0.42, headW * 0.013, 10, 28), chainMat);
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
  matEngine: MaterialEngine
): BuiltCharacter {
  const root = new THREE.Group();
  root.name = `Character_${spec.name.replace(/\s+/g, '_')}`;

  const lm = computeLandmarks(spec);
  const H = lm.totalHeight;
  const rig = createHumanoidSkeleton(lm);
  root.add(rig.rootBone);

  const headUnit = (H / 7.45) * spec.body.headScale;
  const headH = headUnit * spec.head.height;
  const headW = headUnit * 0.72 * spec.head.width;
  const headD = headUnit * 0.83 * spec.head.depth;

  const skinMat = matEngine.createMaterial('skin', spec.body.skinColor, { roughness: Math.max(0.58, spec.body.skinRoughness) });
  // Gently blend lip color into skin tone so lips integrate naturally instead of looking painted/plastic
  const naturalLipHex = `#${new THREE.Color(spec.body.skinColor).lerp(new THREE.Color(spec.mouth.lipColor), 0.72).getHexString()}`;
  const lipMat = matEngine.createMaterial('skin', naturalLipHex, { roughness: 0.5, clearcoat: 0.08, normalScale: 0.06 });
  const lidMat = matEngine.createMaterial('skin', `#${new THREE.Color(spec.body.skinColor).multiplyScalar(0.9).getHexString()}`, { roughness: Math.min(1, spec.body.skinRoughness + 0.08), normalScale: 0.05 });
  const nailColor = new THREE.Color(spec.body.skinColor).lerp(new THREE.Color('#f4dfd6'), 0.38);
  const nailMat = matEngine.createMaterial('skin', `#${nailColor.getHexString()}`, { roughness: 0.28, clearcoat: 0.45, normalScale: 0.03 });
  const browMat = matEngine.createMaterial('hair', spec.eyes.browColor, { roughness: 0.88, metalness: 0.0, clearcoat: 0.0, normalScale: 0.2 });
  const irisTex = matEngine.getIrisTexture(spec.eyes.color);
  const eyeMat = new THREE.MeshStandardMaterial({ map: irisTex, roughness: 0.16, metalness: 0.0 });
  const corneaMat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff', transparent: true, opacity: 0.14, roughness: 0.04, clearcoat: 0.9, clearcoatRoughness: 0.04, depthWrite: false,
  });

  // --- 1. SEAMLESS BODY SDF (Shared with ClothingEngine) ---
  const bodySdf = createBodySdf(spec, lm);
  const maxBodyX = Math.max(lm.wristX + H * 0.055, lm.shoulderX + H * 0.095);
  const coreBodyGeo = extractSurfaceNetsSDF(bodySdf, {
    min: [-maxBodyX, lm.ankleY - H * 0.02, -H * 0.16],
    max: [maxBodyX, lm.headY + H * 0.03, H * 0.16],
    resolution: [42, 60, 22],
    mirrorX: true,
    smoothIterations: 4,
    uvMode: 'cylindrical',
  });

  const handL = buildHandGeometry(lm, 1);
  const handR = buildHandGeometry(lm, -1);
  const footL = buildFootGeometry(lm, 1);
  const footR = buildFootGeometry(lm, -1);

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
  const headBaseY = H - headUnit;
  const headGeo = buildSculptedHeadSDF(spec, headW, headH, headD);
  headGeo.translate(0, headBaseY, 0);

  const mouthY = headBaseY + headH * 0.245 + spec.mouth.verticalOffset;
  const morphInfo = generateFaceMorphTargets(headGeo, {
    headWidth: headW,
    headHeight: headH,
    headDepth: headD,
    mouthY,
    mouthZ: headD * 0.41,
    eyeY: lm.eyeY,
    eyeX: lm.eyeX,
    browY: lm.eyeY + headH * 0.085,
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

  // Soft integrated vermilion lip overlays seated cleanly on sculpted lip ridge
  const { upper: uLipGeo, lower: lLipGeo } = buildLipsGeometry(spec, headW, headH, headD);
  const upperLip = new THREE.Mesh(uLipGeo, lipMat);
  upperLip.name = 'UpperLip';
  upperLip.position.set(0, headLocalOffset + headH * 0.252 + spec.mouth.verticalOffset, headD * 0.415);
  headBone.add(upperLip);

  const lowerLip = new THREE.Mesh(lLipGeo, lipMat);
  lowerLip.name = 'LowerLip';
  lowerLip.position.set(0, headLocalOffset + headH * 0.237 + spec.mouth.verticalOffset, headD * 0.412);
  headBone.add(lowerLip);

  // Oral cavity, dental arches & tongue
  const cavityMat = new THREE.MeshStandardMaterial({ color: '#240b10', roughness: 0.94 });
  const cavity = new THREE.Mesh(new THREE.SphereGeometry(headW * 0.132, 16, 12), cavityMat);
  cavity.scale.set(1.18, 0.52, 0.7);
  cavity.position.set(0, headLocalOffset + headH * 0.238 + spec.mouth.verticalOffset, headD * 0.295);
  headBone.add(cavity);

  const teethMat = new THREE.MeshStandardMaterial({ color: '#f1ede4', roughness: 0.26 });
  const upperTeeth = new THREE.Mesh(buildDentalArchGeometry(headW, headH, 8, true), teethMat);
  upperTeeth.position.set(0, headLocalOffset + headH * 0.25 + spec.mouth.verticalOffset, headD * 0.288);
  headBone.add(upperTeeth);

  const lowerTeethGroup = new THREE.Group();
  lowerTeethGroup.name = 'LowerTeeth';
  lowerTeethGroup.position.set(0, headLocalOffset + headH * 0.228 + spec.mouth.verticalOffset, headD * 0.285);
  lowerTeethGroup.add(new THREE.Mesh(buildDentalArchGeometry(headW, headH, 8, false), teethMat));
  headBone.add(lowerTeethGroup);

  const tongueMat = new THREE.MeshStandardMaterial({ color: '#b05560', roughness: 0.46 });
  const tongueMesh = new THREE.Mesh(new THREE.SphereGeometry(headW * 0.074, 12, 10), tongueMat);
  tongueMesh.scale.set(1.1, 0.32, 1.3);
  tongueMesh.position.set(0, headLocalOffset + headH * 0.222 + spec.mouth.verticalOffset, headD * 0.305);
  headBone.add(tongueMesh);

  // Sculpted ears
  const earGeo = buildSculptedEarGeometry(headH * 0.19 * spec.head.earSize);
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, skinMat);
    ear.name = s > 0 ? 'LeftEar' : 'RightEar';
    ear.position.set(s * headW * 0.48, headLocalOffset + headH * 0.45, -headD * 0.048);
    ear.rotation.y = s * (0.28 + spec.head.earAngle * 0.4);
    ear.rotation.z = s * -0.05;
    ear.castShadow = true;
    headBone.add(ear);
  }

  // Balanced recessed eyes + closely hugging eyelids + feathered eyebrows
  const eyeRadius =
    headW *
    0.068 *
    THREE.MathUtils.clamp(spec.eyes.size, 0.85, 1.06) *
    (spec.eyes.shape === 'wide' ? 1.05 : spec.eyes.shape === 'narrow' ? 0.9 : 1.0);
  const eyeYLocal = headLocalOffset + headH * 0.505 + spec.eyes.verticalOffset;
  const eyeZLocal = headD * 0.345;
  const eyeX = lm.eyeX;

  const baseLidX = spec.eyes.shape === 'hooded' ? -0.24 : -0.34;
  const makeEye = (side: 1 | -1) => {
    const grp = new THREE.Group();
    grp.name = side === 1 ? 'EyeLeft' : 'EyeRight';
    grp.position.set(side * eyeX, eyeYLocal, eyeZLocal);

    const ball = new THREE.Mesh(new THREE.SphereGeometry(eyeRadius, 24, 18), eyeMat);
    ball.rotation.y = -Math.PI / 2;
    grp.add(ball);

    const cornea = new THREE.Mesh(new THREE.SphereGeometry(eyeRadius * 1.04, 20, 14), corneaMat);
    cornea.renderOrder = 2;
    grp.add(cornea);
    headBone.add(grp);

    const lidScale = spec.eyes.shape === 'almond' ? 1.12 : spec.eyes.shape === 'hooded' ? 1.15 : 1.06;
    const lidTop = new THREE.Mesh(
      new THREE.SphereGeometry(eyeRadius * 1.12, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
      lidMat
    );
    lidTop.position.set(side * eyeX, eyeYLocal, eyeZLocal);
    lidTop.rotation.x = baseLidX;
    lidTop.scale.set(lidScale, 1, 1.06);
    headBone.add(lidTop);

    const lidBot = new THREE.Mesh(
      new THREE.SphereGeometry(eyeRadius * 1.11, 20, 12, 0, Math.PI * 2, Math.PI * 0.54, Math.PI * 0.46),
      skinMat
    );
    lidBot.position.set(side * eyeX, eyeYLocal, eyeZLocal);
    lidBot.rotation.x = 0.28;
    lidBot.scale.set(lidScale, 1, 1.06);
    headBone.add(lidBot);

    const browMesh = new THREE.Mesh(
      buildSculptedBrowGeometry(side, eyeX, eyeYLocal, eyeZLocal, eyeRadius, headH, headD, spec),
      browMat
    );
    browMesh.name = side === 1 ? 'BrowLeft' : 'BrowRight';
    headBone.add(browMesh);
    return { grp, lidTop, lidBot, browMesh };
  };

  const eyeL = makeEye(1);
  const eyeR = makeEye(-1);

  const lashMat = new THREE.MeshStandardMaterial({ color: '#1b1615', roughness: 0.78 });
  for (const s of [1, -1]) {
    const lash = new THREE.Mesh(
      new THREE.TorusGeometry(eyeRadius * 1.08, eyeRadius * 0.056, 6, 18, Math.PI * 0.84),
      lashMat
    );
    lash.position.set(s * eyeX, eyeYLocal + eyeRadius * 0.14, eyeZLocal + eyeRadius * 0.44);
    lash.rotation.set(0.18, 0, Math.PI * 0.08);
    headBone.add(lash);
  }

  // --- 3. VOLUMETRIC HAIR ENGINE ---
  const hairGroup = buildHairGroup(spec, headW, headH, headD, matEngine);
  hairGroup.position.set(0, headLocalOffset, 0);
  headBone.add(hairGroup);

  // --- 4. GRAVITY-DRAPED CLOTHING ENGINE & ACCESSORIES ---
  const { group: clothingGroup, skinned: clothSkinned } = buildClothingParts(spec, lm, rig, matEngine, bodySdf);
  root.add(clothingGroup);
  const accGroups = attachAccessories(spec, rig, headW, headH, headD, matEngine, headLocalOffset);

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
