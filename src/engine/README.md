# Moonbloc 3D Engine

Bibliothèque TypeScript/Three.js indépendante (sans dépendance React) de modélisation 3D procédurale, rigging humanoïde, expressions faciales, visèmes et export GLB/GLTF.

## Modules

- `GeometryEngine.ts` : courbes de Bézier/Catmull-Rom, maillages loftés paramétriques, lathe sculpté, extrusion biseautée, subdivision lissée, déformations (bend/twist/taper/bulge/noise), fusion, découpe planaire, soudure de sommets et audit topologique.
- `MaterialEngine.ts` : synthèse 100 % procédurale de textures PBR (`CanvasTexture` Albedo sRGB, Normal, Roughness) pour peau, cheveux, tissus, maille, denim, cuir, métal brossé, bois, plastique, verre optique, pierre, nature et iris radiaux.
- `CharacterEngine.ts` : construction anatomique continue (tête, crâne paramétrique, yeux multicouches, paupières, sourcils, nez, oreilles, bouche/lèvres/dents/langue, torse, membres, mains à 5 doigts individualisés, pieds, 6 styles capillaires, vêtements ajustés et accessoires).
- `ObjectEngine.ts` : registre procédural multi-pièces couvrant 9 catégories (`buildings`, `vehicles`, `furniture`, `electronics`, `tools`, `everyday`, `animals`, `creatures`, `nature`).
- `SkeletonEngine.ts` : squelette humanoïde complet (incluant mâchoire, yeux et 30 os de doigts), skinning procédural normalisé (4 influences/sommet), solveur Two-Bone IK et reset de posture.
- `FacialEngine.ts` : 21 Morph Targets nommés (11 expressions + 10 visèmes `A, E, I, O, U, F, V, M, P, B`), séquenceur phonétique texte-vers-visèmes et analyse audio Web Audio API.
- `AnimationEngine.ts` : génération de `AnimationClip` natifs (`idle`, `walk`, `run`, `wave`, `talk`, `head_turn`, `interact`, `sit`).
- `InspectionEngine.ts` : audit de topologie, normales, proportions, squelette, skinning, visèmes, matériaux et budget temps réel.
- `Exporter.ts` : export `.glb` / `.gltf` via `GLTFExporter`.
- `MoonblocEngine.ts` : façade publique `moonbloc`, instance `CharacterInstance` et schémas JSON prêts pour exposition MCP.

## API publique principale

```ts
import { moonbloc } from './engine';

const character = moonbloc.createCharacter();
character.setHeadShape('round');
character.setEyeShape({ size: 1.18, color: '#4a2c18' });
character.setHairStyle('afro', { volume: 1.2, density: 1.15 });
character.createClothing({ top: { style: 'sweater', color: '#6b7280' } });
character.createSkeleton();
character.createFaceRig();
character.animate('walk');
character.animateFace({ mouthSmile: 0.6, jawOpen: 0.3 });
character.generateLipSync('Bonjour Moonbloc');
const report = character.inspect();
await character.exportGLB({ binary: true });

// Schémas JSON pour outils IA / futur serveur MCP
const tools = moonbloc.getCommandSchemas();
```
