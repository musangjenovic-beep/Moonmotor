/**
 * Moonbloc 3D Engine — Quality & Topology Inspection Engine
 * Audits geometry integrity, normals, human proportions, skeleton completeness,
 * skinning weight coverage, morph targets / 10 visemes, materials, textures, and performance.
 */

import * as THREE from 'three';
import { computeTopologyStats } from './GeometryEngine';
import type { BuiltCharacter } from './CharacterEngine';
import { ALL_VISEMES, type InspectionIssue, type InspectionReport, type VisemeKey } from './types';

export function inspectCharacter(built: BuiltCharacter, targetName: string): InspectionReport {
  let meshCount = 0;
  let vertexCount = 0;
  let triangleCount = 0;
  let degenerateTriangles = 0;
  let zeroLengthNormals = 0;
  let skinnedVerts = 0;
  let validWeightVerts = 0;
  const materialSet = new Set<THREE.Material>();
  const textureSet = new Set<THREE.Texture>();
  const morphNamesSet = new Set<string>();

  built.root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh && !(obj as THREE.InstancedMesh).isInstancedMesh) return;
    meshCount++;
    const geo = mesh.geometry;
    const stats = computeTopologyStats(geo);
    const mult = (obj as THREE.InstancedMesh).isInstancedMesh
      ? (obj as THREE.InstancedMesh).count
      : 1;
    vertexCount += stats.vertices * mult;
    triangleCount += stats.triangles * mult;
    degenerateTriangles += stats.degenerateTriangles;
    zeroLengthNormals += stats.zeroLengthNormals;

    if (geo.attributes.skinWeight) {
      const sw = geo.attributes.skinWeight as THREE.BufferAttribute;
      for (let i = 0; i < sw.count; i++) {
        skinnedVerts++;
        const sum = sw.getX(i) + sw.getY(i) + sw.getZ(i) + sw.getW(i);
        if (Math.abs(sum - 1.0) < 0.05) validWeightVerts++;
      }
    }

    if (mesh.morphTargetDictionary) {
      for (const name of Object.keys(mesh.morphTargetDictionary)) {
        morphNamesSet.add(name);
      }
    }

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m) continue;
      materialSet.add(m);
      const std = m as THREE.MeshStandardMaterial;
      if (std.map) textureSet.add(std.map);
      if (std.normalMap) textureSet.add(std.normalMap);
      if (std.roughnessMap) textureSet.add(std.roughnessMap);
      if (std.metalnessMap) textureSet.add(std.metalnessMap);
    }
  });

  const morphTargetNames = Array.from(morphNamesSet);
  const visemesPresent: VisemeKey[] = ALL_VISEMES.filter((v) =>
    morphNamesSet.has(`viseme_${v}`)
  );

  const skinningCoveragePct =
    skinnedVerts > 0 ? Math.round((validWeightVerts / skinnedVerts) * 100) : 0;

  const totalHeightM = built.landmarks.totalHeight;
  const headToBodyRatio = Number((built.headHeight / Math.max(0.1, totalHeightM)).toFixed(3));
  const shoulderToHeightRatio = Number(
    ((built.landmarks.shoulderX * 2) / Math.max(0.1, totalHeightM)).toFixed(3)
  );
  const armSpanM = (built.landmarks.wristX + built.landmarks.handLen) * 2;
  const armSpanToHeightRatio = Number((armSpanM / Math.max(0.1, totalHeightM)).toFixed(3));

  const issues: InspectionIssue[] = [];
  let score = 100;

  // Geometry checks
  if (degenerateTriangles > 0) {
    issues.push({
      severity: 'warning',
      area: 'geometry',
      message: `${degenerateTriangles} triangle(s) dégénéré(s) détecté(s).`,
      metric: `${degenerateTriangles}`,
    });
    score -= Math.min(12, degenerateTriangles);
  } else {
    issues.push({
      severity: 'ok',
      area: 'geometry',
      message: 'Topologie propre sans triangle dégénéré.',
      metric: `${triangleCount.toLocaleString('fr-FR')} tris`,
    });
  }

  // Normals checks
  if (zeroLengthNormals > 0) {
    issues.push({
      severity: 'warning',
      area: 'normals',
      message: `${zeroLengthNormals} normale(s) nulle(s) détectée(s).`,
      metric: `${zeroLengthNormals}`,
    });
    score -= 10;
  } else {
    issues.push({
      severity: 'ok',
      area: 'normals',
      message: 'Toutes les normales de surface sont unitaires et cohérentes.',
    });
  }

  // Proportions checks
  if (headToBodyRatio >= 0.11 && headToBodyRatio <= 0.24) {
    issues.push({
      severity: 'ok',
      area: 'proportions',
      message: 'Ratio tête/corps naturel et équilibré.',
      metric: `1:${(1 / headToBodyRatio).toFixed(1)}`,
    });
  } else {
    issues.push({
      severity: 'warning',
      area: 'proportions',
      message: 'Ratio tête/corps atypique hors plage standard (1:4.2 à 1:9).',
      metric: `1:${(1 / headToBodyRatio).toFixed(1)}`,
    });
    score -= 6;
  }

  // Skeleton checks
  const boneCount = built.rig.skeleton.bones.length;
  if (built.rig.fingerBoneCount === 30) {
    issues.push({
      severity: 'ok',
      area: 'skeleton',
      message: 'Squelette complet avec 5 doigts articulés par main.',
      metric: `${boneCount} os`,
    });
  } else {
    issues.push({
      severity: 'warning',
      area: 'skeleton',
      message: 'Nombre d’os de doigts incomplet.',
      metric: `${built.rig.fingerBoneCount}/30`,
    });
    score -= 12;
  }

  // Skinning checks
  if (skinningCoveragePct >= 99) {
    issues.push({
      severity: 'ok',
      area: 'skinning',
      message: 'Poids de skinning normalisés sur tous les sommets liés.',
      metric: `${skinningCoveragePct}%`,
    });
  } else {
    issues.push({
      severity: 'error',
      area: 'skinning',
      message: 'Couverture de skinning incomplète.',
      metric: `${skinningCoveragePct}%`,
    });
    score -= 20;
  }

  // Facial / Visemes check
  if (visemesPresent.length === 10) {
    issues.push({
      severity: 'ok',
      area: 'facial',
      message: 'Tous les 10 visèmes (A, E, I, O, U, F, V, M, P, B) sont présents.',
      metric: `${morphTargetNames.length} morphs`,
    });
  } else {
    issues.push({
      severity: 'error',
      area: 'facial',
      message: `Visèmes manquants (${visemesPresent.length}/10).`,
    });
    score -= 15;
  }

  // Materials / PBR check
  issues.push({
    severity: textureSet.size >= 3 ? 'ok' : 'warning',
    area: 'materials',
    message:
      textureSet.size >= 3
        ? 'Textures PBR (Albedo, Normal, Roughness) actives.'
        : 'Jeu de textures PBR partiel.',
    metric: `${materialSet.size} mats · ${textureSet.size} tex`,
  });

  // Performance budget
  issues.push({
    severity: triangleCount < 85000 ? 'ok' : 'warning',
    area: 'performance',
    message:
      triangleCount < 85000
        ? 'Budget temps réel optimal pour le web et Moonbloc.'
        : 'Maillage dense — surveiller les performances sur GPU modeste.',
    metric: `${meshCount} draw calls`,
  });

  // Hair-specific structural diagnostics (when HairGroup is present)
  const hairDiag = inspectHair(built);
  if (hairDiag.style !== 'none') {
    if (hairDiag.maxRootErrorMm > 6 || hairDiag.degenerateTriangles > 0 || hairDiag.zeroLengthNormals > 0) {
      issues.push({
        severity: 'warning',
        area: 'geometry',
        message: `Cheveux (${hairDiag.style}) : racine max ${hairDiag.maxRootErrorMm}mm, dégénérés=${hairDiag.degenerateTriangles}, normales nulles=${hairDiag.zeroLengthNormals}.`,
        metric: `${hairDiag.strandCount} brins · ${hairDiag.overallCoveragePct}%`,
      });
      score -= hairDiag.degenerateTriangles > 0 || hairDiag.zeroLengthNormals > 0 ? 6 : 3;
    } else {
      issues.push({
        severity: 'ok',
        area: 'geometry',
        message: `Cheveux (${hairDiag.style}) : racines ancrées (${hairDiag.meanRootErrorMm}mm moy.), topologie saine.`,
        metric: `${hairDiag.strandCount} brins · ${hairDiag.overallCoveragePct}%`,
      });
    }
  }

  return {
    timestamp: new Date().toISOString(),
    targetName,
    meshCount,
    vertexCount,
    triangleCount,
    drawCallsEstimate: meshCount,
    materialCount: materialSet.size,
    textureCount: textureSet.size,
    boneCount,
    fingerBoneCount: built.rig.fingerBoneCount,
    morphTargetNames,
    visemesPresent,
    proportions: {
      totalHeightM: Number(totalHeightM.toFixed(2)),
      headToBodyRatio,
      shoulderToHeightRatio,
      armSpanToHeightRatio,
    },
    skinningCoveragePct,
    degenerateTriangles,
    zeroLengthNormals,
    score: Math.max(0, Math.min(100, score)),
    issues,
  };
}

export interface HairDiagnosticReport {
  style: string;
  meshCount: number;
  redundantEmptyMeshes: number;
  follicleCount: number;
  strandCount: number;
  instancedCoilCount: number;
  totalTriangles: number;
  totalVertices: number;
  degenerateTriangles: number;
  zeroLengthNormals: number;
  missingVertexColors: number;
  meanRootErrorMm: number;
  maxRootErrorMm: number;
  coverageByView: {
    front: number;
    profileLeft: number;
    profileRight: number;
    back: number;
    top: number;
    nape: number;
  };
  overallCoveragePct: number;
  parentedToHeadBone: boolean;
  skeletonBonesIntact: number;
  morphTargetsIntact: number;
  passed: boolean;
  notes: string[];
}

/**
 * Quantitative hair geometry, implantation & integrity audit executed on actual built meshes.
 */
export function inspectHair(built: BuiltCharacter): HairDiagnosticReport {
  const headBone = built.rig.bonesByName.get('Head');
  const hairGroup = headBone?.getObjectByName('HairGroup') ?? built.root.getObjectByName('HairGroup');
  const emptyReport = (style: string): HairDiagnosticReport => ({
    style,
    meshCount: 0,
    redundantEmptyMeshes: 0,
    follicleCount: 0,
    strandCount: 0,
    instancedCoilCount: 0,
    totalTriangles: 0,
    totalVertices: 0,
    degenerateTriangles: 0,
    zeroLengthNormals: 0,
    missingVertexColors: 0,
    meanRootErrorMm: 0,
    maxRootErrorMm: 0,
    coverageByView: { front: 0, profileLeft: 0, profileRight: 0, back: 0, top: 0, nape: 0 },
    overallCoveragePct: 0,
    parentedToHeadBone: Boolean(headBone?.getObjectByName('HairGroup')),
    skeletonBonesIntact: built.rig.skeleton.bones.length,
    morphTargetsIntact: built.headMesh.morphTargetDictionary ? Object.keys(built.headMesh.morphTargetDictionary).length : 0,
    passed: true,
    notes: [],
  });

  if (!hairGroup) return emptyReport('none');
  const meta = hairGroup.userData.hairMeta as
    | {
        style: string;
        follicleCount: number;
        strandCount: number;
        instancedCoilCount: number;
        rootErrorsM: number[];
        coverageDirs: Array<[number, number, number]>;
      }
    | undefined;
  const style = meta?.style ?? 'unknown';
  if (style === 'none') return emptyReport('none');

  let meshCount = 0;
  let redundantEmptyMeshes = 0;
  let totalTriangles = 0;
  let totalVertices = 0;
  let degenerateTriangles = 0;
  let zeroLengthNormals = 0;
  let missingVertexColors = 0;

  hairGroup.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    const isInst = Boolean((obj as THREE.InstancedMesh).isInstancedMesh);
    if (!mesh.isMesh && !isInst) return;
    meshCount++;
    const mult = isInst ? (obj as THREE.InstancedMesh).count : 1;
    if (mult === 0 || !mesh.geometry || !mesh.geometry.attributes.position || mesh.geometry.attributes.position.count === 0) {
      redundantEmptyMeshes++;
      return;
    }
    const stats = computeTopologyStats(mesh.geometry);
    totalTriangles += stats.triangles * mult;
    totalVertices += stats.vertices * mult;
    degenerateTriangles += stats.degenerateTriangles;
    zeroLengthNormals += stats.zeroLengthNormals;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (mat?.vertexColors && !mesh.geometry.attributes.color) missingVertexColors++;
  });

  const errors = meta?.rootErrorsM ?? [];
  const meanRootErrorMm =
    errors.length > 0 ? Number(((errors.reduce((a, b) => a + b, 0) / errors.length) * 1000).toFixed(2)) : 0;
  const maxRootErrorMm =
    errors.length > 0 ? Number((Math.max(...errors) * 1000).toFixed(2)) : 0;

  // Measure actual angular coverage across 6 view sectors using real placed strand/coil directions
  const dirs = meta?.coverageDirs ?? [];
  const sectorStats = {
    front: { hits: 0, target: 22 },
    profileLeft: { hits: 0, target: 28 },
    profileRight: { hits: 0, target: 28 },
    back: { hits: 0, target: 36 },
    top: { hits: 0, target: 42 },
    nape: { hits: 0, target: 18 },
  };
  for (const [dx, dy, dz] of dirs) {
    if (dy > 0.52) sectorStats.top.hits++;
    if (dz > 0.3 && dy > 0.25) sectorStats.front.hits++;
    if (dx > 0.35 && dy > -0.15) sectorStats.profileLeft.hits++;
    if (dx < -0.35 && dy > -0.15) sectorStats.profileRight.hits++;
    if (dz < -0.25 && dy > -0.15) sectorStats.back.hits++;
    if (dz < -0.22 && dy <= 0.16) sectorStats.nape.hits++;
  }
  const pct = (hits: number, target: number) => Math.min(100, Math.round((hits / Math.max(1, target)) * 100));
  const coverageByView = {
    front: pct(sectorStats.front.hits, sectorStats.front.target),
    profileLeft: pct(sectorStats.profileLeft.hits, sectorStats.profileLeft.target),
    profileRight: pct(sectorStats.profileRight.hits, sectorStats.profileRight.target),
    back: pct(sectorStats.back.hits, sectorStats.back.target),
    top: pct(sectorStats.top.hits, sectorStats.top.target),
    nape: pct(sectorStats.nape.hits, sectorStats.nape.target),
  };
  const overallCoveragePct = Math.round(
    (coverageByView.front +
      coverageByView.profileLeft +
      coverageByView.profileRight +
      coverageByView.back +
      coverageByView.top +
      coverageByView.nape) /
      6
  );

  const notes: string[] = [];
  if (maxRootErrorMm > 4.0) notes.push(`Écart racine max élevé (${maxRootErrorMm} mm).`);
  if (degenerateTriangles > 0) notes.push(`${degenerateTriangles} triangle(s) dégénéré(s) détecté(s).`);
  if (zeroLengthNormals > 0) notes.push(`${zeroLengthNormals} normale(s) nulle(s) détectée(s).`);
  if (missingVertexColors > 0) notes.push(`${missingVertexColors} mesh(s) sans COLOR_0.`);
  if (redundantEmptyMeshes > 0) notes.push(`${redundantEmptyMeshes} mesh(s) capillaire(s) vide(s).`);

  const parentedToHeadBone = Boolean(headBone?.getObjectByName('HairGroup'));
  const skeletonBonesIntact = built.rig.skeleton.bones.length;
  const morphTargetsIntact = built.headMesh.morphTargetDictionary
    ? Object.keys(built.headMesh.morphTargetDictionary).length
    : 0;

  return {
    style,
    meshCount,
    redundantEmptyMeshes,
    follicleCount: meta?.follicleCount ?? 0,
    strandCount: meta?.strandCount ?? 0,
    instancedCoilCount: meta?.instancedCoilCount ?? 0,
    totalTriangles,
    totalVertices,
    degenerateTriangles,
    zeroLengthNormals,
    missingVertexColors,
    meanRootErrorMm,
    maxRootErrorMm,
    coverageByView,
    overallCoveragePct,
    parentedToHeadBone,
    skeletonBonesIntact,
    morphTargetsIntact,
    passed:
      degenerateTriangles === 0 &&
      zeroLengthNormals === 0 &&
      missingVertexColors === 0 &&
      redundantEmptyMeshes === 0 &&
      maxRootErrorMm <= 4.0 &&
      parentedToHeadBone &&
      skeletonBonesIntact === 55 &&
      morphTargetsIntact >= 21,
    notes,
  };
}
