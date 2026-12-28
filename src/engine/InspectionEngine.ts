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
