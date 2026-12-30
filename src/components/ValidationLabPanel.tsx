import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bone,
  CheckCircle2,
  Eye,
  Grid,
  RefreshCw,
  RotateCcw,
  Scissors,
  Smile,
  Sparkles,
  User,
  XCircle,
} from 'lucide-react';
import {
  ALL_VISEMES,
  CharacterInstance,
  FRENCH_EXPRESSION_PRESETS,
  type ExpressionPresetId,
  type FacialTargetName,
  type InspectionReport,
  type MouthDiagnosticMetrics,
  type VisemeKey,
} from '../engine';
import type { CameraPreset, LabConfig, LabViewMode } from './Viewport3D';

interface ValidationLabPanelProps {
  character: CharacterInstance | null;
  report: InspectionReport | null;
  labConfig: LabConfig;
  onChangeLabConfig: (next: LabConfig) => void;
  onSelectCamera: (preset: CameraPreset) => void;
  onRunInspect: () => void;
}

const LAB_MODES: Array<{
  id: LabViewMode;
  label: string;
  camera?: CameraPreset;
  icon: typeof User;
}> = [
  { id: 'none', label: 'Normal', camera: 'three_quarter', icon: Eye },
  { id: 'anatomy', label: 'Anatomie', camera: 'three_quarter', icon: User },
  { id: 'face', label: 'Visage', camera: 'face', icon: Smile },
  { id: 'mouth', label: 'Bouche', camera: 'mouth', icon: Smile },
  { id: 'teeth', label: 'Dents', camera: 'teeth', icon: Sparkles },
  { id: 'hair', label: 'Cheveux', camera: 'hair_front', icon: Scissors },
  { id: 'skeleton', label: 'Squelette', camera: 'three_quarter', icon: Bone },
  { id: 'skinning', label: 'Skinning', camera: 'three_quarter', icon: Grid },
  { id: 'topology', label: 'Topologie', camera: 'face', icon: AlertTriangle },
];

const QUICK_MOUTH_PRESETS: ExpressionPresetId[] = [
  'closed',
  'open_light',
  'open_medium',
  'open_wide',
  'smile_teeth',
  'laugh',
];

export function ValidationLabPanel({
  character,
  report,
  labConfig,
  onChangeLabConfig,
  onSelectCamera,
  onRunInspect,
}: ValidationLabPanelProps) {
  const [activePreset, setActivePreset] = useState<ExpressionPresetId | null>(null);
  const [activeViseme, setActiveViseme] = useState<VisemeKey | null>(null);
  const [mouthDiag, setMouthDiag] = useState<MouthDiagnosticMetrics | null>(null);

  useEffect(() => {
    if (!character) return;
    setMouthDiag(character.getMouthDiagnostics());
    const id = window.setInterval(() => {
      const m = character.getMouthDiagnostics();
      if (m) setMouthDiag(m);
    }, 150);
    return () => window.clearInterval(id);
  }, [character]);

  const setMode = (mode: LabViewMode, camera?: CameraPreset) => {
    onChangeLabConfig({ ...labConfig, mode });
    if (camera) onSelectCamera(camera);
  };

  const applyMouthPreset = (id: ExpressionPresetId) => {
    if (!character) return;
    setActivePreset(id);
    setActiveViseme(null);
    character.applyExpressionPreset(id);
    setMouthDiag(character.getMouthDiagnostics());
  };

  const triggerViseme = (v: VisemeKey) => {
    if (!character) return;
    const isSame = activeViseme === v;
    const reset: Partial<Record<FacialTargetName, number>> = { jawOpen: 0, mouthOpen: 0 };
    for (const k of ALL_VISEMES) reset[`viseme_${k}` as FacialTargetName] = 0;
    if (!isSame) reset[`viseme_${v}` as FacialTargetName] = 0.96;
    setActiveViseme(isSame ? null : v);
    setActivePreset(null);
    character.animateFace(reset, undefined, isSame ? undefined : { phoneme: v });
    setMouthDiag(character.getMouthDiagnostics());
  };

  const bones = character ? character.getBones() : [];
  const offendingMeshes = (report?.meshDiagnostics ?? []).filter(
    (m) => m.degenerateTriangles > 0 || m.zeroLengthNormals > 0 || m.invertedNormals > 0
  );

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
          <span>Modes du laboratoire 3D</span>
          {labConfig.mode !== 'none' && (
            <button
              type="button"
              onClick={() => setMode('none', 'three_quarter')}
              className="text-[10px] font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              Tout réafficher
            </button>
          )}
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {LAB_MODES.map((m) => {
            const Icon = m.icon;
            const active = labConfig.mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id, m.camera)}
                className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-2 text-[11px] font-medium transition-colors ${
                  active
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-[#1E222B] dark:text-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{m.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Mode: Normal / Anatomy / Face / Skeleton info */}
      {(labConfig.mode === 'none' || labConfig.mode === 'anatomy' || labConfig.mode === 'face' || labConfig.mode === 'skeleton') && (
        <div className="space-y-2.5 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-[#14171E]">
          <div className="font-medium text-slate-800 dark:text-slate-100">
            {labConfig.mode === 'none' && 'Rendu complet actif'}
            {labConfig.mode === 'anatomy' && 'Isolation anatomique (vêtements, cheveux & accessoires masqués)'}
            {labConfig.mode === 'face' && 'Gros plan facial & traits anatomiques'}
            {labConfig.mode === 'skeleton' && 'Squelette complet 55 os (peau semi-transparente)'}
          </div>
          {report && (
            <div className="grid grid-cols-2 gap-1.5 font-mono-num text-[11px] text-slate-600 dark:text-slate-300">
              <div>Taille : {report.proportions.totalHeightM} m</div>
              <div>Os / Doigts : {report.boneCount} / {report.fingerBoneCount}</div>
              <div>Santé tech : {report.technicalScore}/100</div>
              <div>Qualité vis. : {report.visualScore}/100</div>
            </div>
          )}
          <div className="grid grid-cols-3 gap-1">
            {([
              ['three_quarter', '3/4'],
              ['front', 'Face'],
              ['profile', 'Profil'],
              ['back', 'Dos'],
              ['face', 'Visage'],
              ['full', 'Ensemble'],
            ] as Array<[CameraPreset, string]>).map(([cam, lbl]) => (
              <button
                key={cam}
                type="button"
                onClick={() => onSelectCamera(cam)}
                className="rounded bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200 dark:bg-[#1E222B] dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Mode: Mouth & Teeth live verification */}
      {(labConfig.mode === 'mouth' || labConfig.mode === 'teeth') && (
        <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-[#14171E]">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-800 dark:text-slate-100">
              {labConfig.mode === 'teeth' ? 'Inspection dentaire & cavité' : 'Inspection buccale en direct'}
            </span>
            <button
              type="button"
              onClick={() => {
                character?.resetFace();
                setActivePreset('closed');
                setActiveViseme(null);
                setMouthDiag(character?.getMouthDiagnostics() ?? null);
              }}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
            >
              <RotateCcw className="h-3 w-3" /> Fermer
            </button>
          </div>

          {labConfig.mode === 'teeth' && (
            <label className="flex items-center justify-between rounded bg-white px-2.5 py-2 text-[11px] text-slate-700 dark:bg-[#1E222B] dark:text-slate-200">
              <span>Masquer peau et lèvres (arcades seules)</span>
              <input
                type="checkbox"
                checked={labConfig.teethIsolateShell}
                onChange={(e) =>
                  onChangeLabConfig({ ...labConfig, teethIsolateShell: e.target.checked })
                }
                className="accent-blue-600"
              />
            </label>
          )}

          <div className="space-y-1.5">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Ouvertures & sourires</div>
            <div className="grid grid-cols-3 gap-1">
              {FRENCH_EXPRESSION_PRESETS.filter((p) => QUICK_MOUTH_PRESETS.includes(p.id)).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyMouthPreset(p.id)}
                  className={`rounded px-1.5 py-1.5 text-[11px] font-medium transition-colors ${
                    activePreset === p.id
                      ? 'bg-blue-600 text-white'
                      : 'bg-white text-slate-700 hover:bg-slate-200 dark:bg-[#1E222B] dark:text-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Visèmes isolés (10 phonèmes)</div>
            <div className="grid grid-cols-5 gap-1">
              {ALL_VISEMES.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => triggerViseme(v)}
                  className={`rounded py-1.5 font-mono-num text-xs font-semibold transition-colors ${
                    activeViseme === v
                      ? 'bg-blue-600 text-white'
                      : 'bg-white text-slate-700 hover:bg-slate-200 dark:bg-[#1E222B] dark:text-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>

          {mouthDiag && (
            <div className="space-y-1 border-t border-slate-200 pt-2 text-[11px] dark:border-slate-800">
              <div className="grid grid-cols-2 gap-1 font-mono-num text-slate-600 dark:text-slate-300">
                <div>Mâchoire : {mouthDiag.jawAngleDeg.toFixed(1)}°</div>
                <div>Ouverture : {mouthDiag.lipOpeningMm.toFixed(1)} mm</div>
                <div>Dents haut : {mouthDiag.upperTeethVisiblePct}%</div>
                <div>Dents bas : {mouthDiag.lowerTeethVisiblePct}%</div>
              </div>
              <div className="flex items-center gap-3 pt-1">
                <span className={`inline-flex items-center gap-1 ${mouthDiag.teethLipClearanceOk ? 'text-emerald-500' : 'text-red-500'}`}>
                  {mouthDiag.teethLipClearanceOk ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                  Lèvres/Dents
                </span>
                <span className={`inline-flex items-center gap-1 ${mouthDiag.tongueTeethClearanceOk ? 'text-emerald-500' : 'text-red-500'}`}>
                  {mouthDiag.tongueTeethClearanceOk ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                  Langue/Dents ({mouthDiag.tongueState})
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Mode: Hair 6-angle & follicle verification */}
      {labConfig.mode === 'hair' && (
        <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-[#14171E]">
          <div className="font-semibold text-slate-800 dark:text-slate-100">
            Validation capillaire 6 angles & follicules
          </div>

          <div className="grid grid-cols-3 gap-1">
            {([
              ['hair_front', 'Face'],
              ['hair_profile_left', 'Profil G'],
              ['hair_profile_right', 'Profil D'],
              ['back', 'Dos'],
              ['top', 'Dessus'],
              ['three_quarter', '3/4'],
            ] as Array<[CameraPreset, string]>).map(([preset, lbl]) => (
              <button
                key={preset}
                type="button"
                onClick={() => onSelectCamera(preset)}
                className="rounded bg-white px-2 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-200 dark:bg-[#1E222B] dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="space-y-1.5">
            <label className="flex items-center justify-between rounded bg-white px-2.5 py-2 text-[11px] text-slate-700 dark:bg-[#1E222B] dark:text-slate-200">
              <span>Afficher capuchon / base crânienne</span>
              <input
                type="checkbox"
                checked={labConfig.hairShowCap}
                onChange={(e) =>
                  onChangeLabConfig({ ...labConfig, hairShowCap: e.target.checked })
                }
                className="accent-blue-600"
              />
            </label>
            <label className="flex items-center justify-between rounded bg-white px-2.5 py-2 text-[11px] text-slate-700 dark:bg-[#1E222B] dark:text-slate-200">
              <span>Marqueurs de follicules (racines 3D)</span>
              <input
                type="checkbox"
                checked={labConfig.hairShowFollicles}
                onChange={(e) =>
                  onChangeLabConfig({ ...labConfig, hairShowFollicles: e.target.checked })
                }
                className="accent-blue-600"
              />
            </label>
          </div>

          {report && (
            <div className="space-y-1 border-t border-slate-200 pt-2 font-mono-num text-[11px] text-slate-600 dark:border-slate-800 dark:text-slate-300">
              <div className="flex justify-between">
                <span>Couverture 3D :</span>
                <span className="font-semibold text-slate-800 dark:text-white">
                  {report.hairReport.surfaceCoveragePct}% (trous : {report.hairReport.exposedGapCount})
                </span>
              </div>
              <div className="flex justify-between">
                <span>Racines (moy / max) :</span>
                <span>{report.hairReport.meanRootErrorMm} / {report.hairReport.maxRootErrorMm} mm</span>
              </div>
              <div className="flex justify-between">
                <span>Follicules / Mèches :</span>
                <span>{report.hairReport.follicleCount} / {report.hairReport.strandCount}</span>
              </div>
              <div className="flex justify-between">
                <span>Note visuelle cheveux :</span>
                <span className="font-semibold text-blue-600 dark:text-blue-400">{report.hairReport.hairVisualScore}/100</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Mode: Skinning Heatmap */}
      {labConfig.mode === 'skinning' && (
        <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-[#14171E]">
          <div className="font-semibold text-slate-800 dark:text-slate-100">
            Carte thermique de skinning
          </div>
          <div className="grid grid-cols-2 gap-1">
            {([
              ['validity', 'Validité / Erreurs'],
              ['bone', 'Poids d’un os'],
            ] as const).map(([mId, lbl]) => (
              <button
                key={mId}
                type="button"
                onClick={() => onChangeLabConfig({ ...labConfig, skinningMode: mId })}
                className={`rounded py-1.5 text-[11px] font-medium ${
                  labConfig.skinningMode === mId
                    ? 'bg-blue-600 text-white'
                    : 'bg-white text-slate-700 dark:bg-[#1E222B] dark:text-slate-200'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {labConfig.skinningMode === 'validity' ? (
            <div className="space-y-1 text-[10px] text-slate-600 dark:text-slate-300">
              <div className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Déformable normalisé (somme = 1.0)</div>
              <div className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Poids non normalisé ou atypique</div>
              <div className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-red-500" /> Sans poids / os invalide / non lié</div>
              <div className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-blue-500" /> Sous-ensemble rigide lié à l’os parent</div>
            </div>
          ) : (
            <label className="block space-y-1">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">Os inspecté</span>
              <select
                value={labConfig.skinningBoneIndex}
                onChange={(e) =>
                  onChangeLabConfig({
                    ...labConfig,
                    skinningBoneIndex: parseInt(e.target.value, 10) || 0,
                  })
                }
                className="w-full rounded border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-[#1E222B] dark:text-slate-100"
              >
                {bones.map((b, idx) => (
                  <option key={b.name + idx} value={idx}>
                    {idx}. {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {report && (
            <div className="border-t border-slate-200 pt-2 font-mono-num text-[11px] text-slate-600 dark:border-slate-800 dark:text-slate-300">
              <div>Maillages déformables : {report.skinningReport.boundDeformableMeshes}/{report.skinningReport.totalDeformableMeshes} valides</div>
              <div>Couverture : {report.skinningReport.coveragePct}% · Sans poids : {report.skinningReport.unweightedVertices}</div>
            </div>
          )}
        </div>
      )}

      {/* Mode: Topology & 3D defect pins */}
      {labConfig.mode === 'topology' && (
        <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-[#14171E]">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-800 dark:text-slate-100">
              Inspecteur topologie & normales 3D
            </span>
            <button
              type="button"
              onClick={onRunInspect}
              className="flex items-center gap-1 rounded bg-blue-600 px-2 py-1 text-[10px] font-medium text-white hover:bg-blue-500"
            >
              <RefreshCw className="h-3 w-3" /> Analyser
            </button>
          </div>

          <div className="space-y-1.5">
            <label className="flex items-center justify-between rounded bg-white px-2.5 py-2 text-[11px] text-slate-700 dark:bg-[#1E222B] dark:text-slate-200">
              <span>Broches 3D sur défauts détectés</span>
              <input
                type="checkbox"
                checked={labConfig.topologyShowDefectPins}
                onChange={(e) =>
                  onChangeLabConfig({ ...labConfig, topologyShowDefectPins: e.target.checked })
                }
                className="accent-blue-600"
              />
            </label>
            <label className="flex items-center justify-between rounded bg-white px-2.5 py-2 text-[11px] text-slate-700 dark:bg-[#1E222B] dark:text-slate-200">
              <span>Vecteurs de normales (visage & main)</span>
              <input
                type="checkbox"
                checked={labConfig.topologyShowNormals}
                onChange={(e) =>
                  onChangeLabConfig({ ...labConfig, topologyShowNormals: e.target.checked })
                }
                className="accent-blue-600"
              />
            </label>
            <label className="flex items-center justify-between rounded bg-white px-2.5 py-2 text-[11px] text-slate-700 dark:bg-[#1E222B] dark:text-slate-200">
              <span>Affichage filaire</span>
              <input
                type="checkbox"
                checked={labConfig.topologyWireframe}
                onChange={(e) =>
                  onChangeLabConfig({ ...labConfig, topologyWireframe: e.target.checked })
                }
                className="accent-blue-600"
              />
            </label>
          </div>

          {report && (
            <div className="space-y-1.5 border-t border-slate-200 pt-2 text-[11px] dark:border-slate-800">
              <div className={`flex items-center gap-1.5 font-medium ${report.degenerateTriangles === 0 && report.zeroLengthNormals === 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}`}>
                {report.degenerateTriangles === 0 && report.zeroLengthNormals === 0 ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>
                  {report.degenerateTriangles} dégénérés · {report.zeroLengthNormals} normales nulles · {report.invertedNormals} divergentes
                </span>
              </div>

              {offendingMeshes.length > 0 && (
                <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                  {offendingMeshes.map((m) => (
                    <div key={m.meshName} className="rounded bg-white px-2 py-1 text-[10px] dark:bg-[#1E222B]">
                      <div className="flex justify-between font-medium text-slate-800 dark:text-slate-100">
                        <span className="truncate">{m.meshName}</span>
                        <span className="font-mono-num text-amber-500">
                          D:{m.degenerateTriangles} N0:{m.zeroLengthNormals} Inv:{m.invertedNormals}
                        </span>
                      </div>
                      <div className="text-slate-500">{m.probableOrigin}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
