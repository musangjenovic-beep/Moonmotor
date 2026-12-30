import { useRef, useState, type ChangeEvent } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Save,
  FolderOpen,
  Download,
  Upload,
  Trash2,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import {
  moonbloc,
  type AnimationName,
  type CharacterSpec,
  type InspectionReport,
  type ObjectSpec,
  type SavedProject,
} from '../engine';

interface InspectionPanelProps {
  report: InspectionReport | null;
  onRunInspect: () => void;
  currentSpec: CharacterSpec;
  currentObjects: ObjectSpec[];
  currentAnimation: AnimationName;
  savedProjects: SavedProject[];
  onSaveProject: (name: string) => void;
  onLoadProject: (project: SavedProject) => void;
  onDeleteProject: (id: string) => void;
  onImportJson: (project: SavedProject) => void;
}

export function InspectionPanel({
  report,
  onRunInspect,
  currentSpec,
  currentObjects,
  currentAnimation,
  savedProjects,
  onSaveProject,
  onLoadProject,
  onDeleteProject,
  onImportJson,
}: InspectionPanelProps) {
  const [tab, setTab] = useState<'audit' | 'projects' | 'api'>('audit');
  const [projectName, setProjectName] = useState(currentSpec.name);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const exportProjectJson = () => {
    const payload: SavedProject = {
      id: `proj_${Date.now()}`,
      name: projectName.trim() || currentSpec.name,
      updatedAt: new Date().toISOString(),
      character: currentSpec,
      objects: currentObjects,
      animation: currentAnimation,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${payload.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.moonbloc.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleImportJson = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as SavedProject;
        if (parsed && parsed.character && parsed.character.head && parsed.character.body) {
          onImportJson(parsed);
        }
      } catch {
        // Ignore invalid JSON file
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const schemas = moonbloc.getCommandSchemas();

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1 dark:bg-[#1E222B]">
        {([
          ['audit', 'Inspection'],
          ['projects', 'Projets'],
          ['api', 'API / MCP'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded px-2 py-1.5 text-[11px] font-medium transition-colors ${
              tab === id
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'audit' && (
        <AuditSection report={report} onRunInspect={onRunInspect} />
      )}

      {tab === 'projects' && (
        <div className="space-y-3.5">
          <div className="space-y-2">
            <input
              type="text"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="Nom du projet..."
              className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-[#1E222B] dark:text-slate-100"
            />
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => onSaveProject(projectName.trim() || currentSpec.name)}
                className="flex items-center justify-center gap-1 rounded-md bg-blue-600 py-2 text-[11px] font-medium text-white hover:bg-blue-500"
              >
                <Save className="h-3.5 w-3.5" /> Sauver
              </button>
              <button
                type="button"
                onClick={exportProjectJson}
                className="flex items-center justify-center gap-1 rounded-md bg-slate-100 py-2 text-[11px] font-medium text-slate-700 hover:bg-slate-200 dark:bg-[#1E222B] dark:text-slate-200"
              >
                <Download className="h-3.5 w-3.5" /> JSON
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex items-center justify-center gap-1 rounded-md bg-slate-100 py-2 text-[11px] font-medium text-slate-700 hover:bg-slate-200 dark:bg-[#1E222B] dark:text-slate-200"
              >
                <Upload className="h-3.5 w-3.5" /> Importer
              </button>
              <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={handleImportJson} />
            </div>
          </div>

          <div className="space-y-1.5 border-t border-slate-200 pt-3 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Sauvegardes locales ({savedProjects.length})
            </div>
            {savedProjects.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-400">Aucun projet sauvegardé.</div>
            ) : (
              savedProjects.map((proj) => (
                <div
                  key={proj.id}
                  className="flex items-center justify-between gap-2 rounded-md bg-slate-100 px-2.5 py-2 dark:bg-[#1E222B]"
                >
                  <button
                    type="button"
                    onClick={() => onLoadProject(proj)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs text-slate-700 hover:text-blue-500 dark:text-slate-200"
                  >
                    <FolderOpen className="h-3.5 w-3.5 shrink-0 opacity-60" />
                    <span className="truncate">{proj.name}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteProject(proj.id)}
                    className="rounded p-1 text-slate-400 hover:text-red-500"
                    aria-label="Supprimer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'api' && (
        <div className="space-y-3 text-xs">
          <p className="leading-relaxed text-slate-600 dark:text-slate-300">
            La bibliothèque <span className="font-mono-num font-medium">moonbloc</span> est découplée de React et expose ses schémas JSON pour une future intégration MCP dans Moonbloc.
          </p>
          <div className="space-y-2">
            {schemas.map((s) => (
              <div
                key={s.name}
                className="rounded-md border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-[#12151B]"
              >
                <div className="font-mono-num text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                  {s.name}()
                </div>
                <div className="mt-1 text-[11px] leading-snug text-slate-600 dark:text-slate-400">
                  {s.description}
                </div>
              </div>
            ))}
          </div>
          <div className="rounded-md bg-slate-100 p-2.5 font-mono-num text-[10px] leading-relaxed text-slate-600 dark:bg-[#1E222B] dark:text-slate-300">
            moonbloc.createCharacter()<br />
            character.createHead() / setHeadShape()<br />
            character.createFace() / setEyeShape()<br />
            character.createHair() / setHairStyle()<br />
            character.createBody() / createClothing()<br />
            character.createSkeleton() / createFaceRig()<br />
            character.animate() / animateFace()<br />
            character.generateLipSync() / inspect()<br />
            character.modify() / exportGLB()
          </div>
        </div>
      )}
    </div>
  );
}

function AuditSection({
  report,
  onRunInspect,
}: {
  report: InspectionReport | null;
  onRunInspect: () => void;
}) {
  const [subPanel, setSubPanel] = useState<'summary' | 'visemes' | 'meshes' | 'hair'>('summary');
  const [defectsOnly, setDefectsOnly] = useState(true);
  const [expandedMesh, setExpandedMesh] = useState<string | null>(null);

  if (!report) {
    return (
      <div className="space-y-3">
        <button
          type="button"
          onClick={onRunInspect}
          className="w-full rounded-md bg-blue-600 py-2 text-xs font-medium text-white hover:bg-blue-500"
        >
          Lancer l’audit technique
        </button>
      </div>
    );
  }

  const passedVisemes = report.visemeTests.filter((v) => v.passed).length;
  const defectMeshes = report.meshDiagnostics.filter(
    (m) => m.degenerateTriangles > 0 || m.zeroLengthNormals > 0 || m.nonUnitNormals > 0 || m.invertedNormals > 0
  );
  const shownMeshes = defectsOnly && defectMeshes.length > 0 ? defectMeshes : report.meshDiagnostics;

  const breakdownRows = [
    { label: 'Anatomie & proportions', val: report.visualBreakdown.anatomyProportions, max: 20 },
    { label: 'Visage & bouche 3D', val: report.visualBreakdown.facialStructure, max: 25 },
    { label: 'Cheveux & couverture 3D', val: report.visualBreakdown.hairRealism, max: 25 },
    { label: 'Vêtements & matériaux PBR', val: report.visualBreakdown.clothingAndMaterials, max: 15 },
    { label: 'Nuances & peau', val: report.visualBreakdown.skinShading, max: 15 },
  ];

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={onRunInspect}
        className="w-full rounded-md bg-blue-600 py-2 text-xs font-medium text-white hover:bg-blue-500"
      >
        Actualiser l’audit complet
      </button>

      {/* Dual independent score cards */}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700/80 dark:bg-[#1E222B]">
          <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
            Santé technique
          </div>
          <div className="font-mono-num mt-0.5 flex items-baseline gap-1 text-lg font-bold text-slate-900 dark:text-white">
            <span className={report.technicalScore >= 95 ? 'text-emerald-600 dark:text-emerald-400' : report.technicalScore >= 75 ? 'text-amber-500' : 'text-red-500'}>
              {report.technicalScore}
            </span>
            <span className="text-[10px] font-normal text-slate-400">/100</span>
          </div>
          <div className="mt-1 font-mono-num text-[10px] text-slate-500 dark:text-slate-400">
            Dégénérés : {report.degenerateTriangles} · Nulles : {report.zeroLengthNormals}
          </div>
        </div>

        <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700/80 dark:bg-[#1E222B]">
          <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
            Qualité visuelle
          </div>
          <div className="font-mono-num mt-0.5 flex items-baseline gap-1 text-lg font-bold text-slate-900 dark:text-white">
            <span className={report.visualScore >= 85 ? 'text-blue-600 dark:text-blue-400' : 'text-amber-500'}>
              {report.visualScore}
            </span>
            <span className="text-[10px] font-normal text-slate-400">/100</span>
          </div>
          <div className="mt-1 font-mono-num text-[10px] text-slate-500 dark:text-slate-400">
            Skin : {report.skinningCoveragePct}% · Cheveux : {report.hairReport.surfaceCoveragePct}%
          </div>
        </div>
      </div>

      {/* Sub-navigation inside Audit */}
      <div className="grid grid-cols-4 gap-1 rounded-md bg-slate-100 p-1 dark:bg-[#12151B]">
        {([
          ['summary', 'Synthèse'],
          ['visemes', `Visèmes (${passedVisemes}/10)`],
          ['meshes', `Maillages (${report.meshDiagnostics.length})`],
          ['hair', 'Cheveux 3D'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubPanel(id)}
            className={`truncate rounded px-1.5 py-1 text-[10px] font-medium transition-colors ${
              subPanel === id
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {subPanel === 'summary' && (
        <div className="space-y-3">
          {/* Core counts */}
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <div className="rounded bg-slate-100 p-2 dark:bg-[#1E222B]">
              <div className="text-[10px] text-slate-500">Topologie globale</div>
              <div className="font-mono-num font-semibold text-slate-800 dark:text-slate-100">
                {report.triangleCount.toLocaleString('fr-FR')} tris · {report.meshCount} meshes
              </div>
            </div>
            <div className="rounded bg-slate-100 p-2 dark:bg-[#1E222B]">
              <div className="text-[10px] text-slate-500">Skinning réel</div>
              <div className="font-mono-num font-semibold text-slate-800 dark:text-slate-100">
                {report.skinningReport.boundDeformableMeshes}/{report.skinningReport.totalDeformableMeshes} liés ({report.skinningCoveragePct}%)
              </div>
            </div>
            <div className="rounded bg-slate-100 p-2 dark:bg-[#1E222B]">
              <div className="text-[10px] text-slate-500">Normales</div>
              <div className="font-mono-num font-semibold text-slate-800 dark:text-slate-100">
                0-len: {report.zeroLengthNormals} · inv: {report.invertedNormals}
              </div>
            </div>
            <div className="rounded bg-slate-100 p-2 dark:bg-[#1E222B]">
              <div className="text-[10px] text-slate-500">Proportions</div>
              <div className="font-mono-num font-semibold text-slate-800 dark:text-slate-100">
                {report.proportions.totalHeightM} m · 1:{(1 / report.proportions.headToBodyRatio).toFixed(1)}
              </div>
            </div>
          </div>

          {/* Visual realism breakdown bars */}
          <div className="space-y-1.5 rounded-md border border-slate-200/80 p-2.5 dark:border-slate-800">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Détail qualité visuelle
            </div>
            {breakdownRows.map((row) => (
              <div key={row.label} className="space-y-0.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-600 dark:text-slate-300">{row.label}</span>
                  <span className="font-mono-num text-slate-700 dark:text-slate-200">
                    {row.val}/{row.max}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    className="h-full rounded-full bg-blue-600"
                    style={{ width: `${Math.round((row.val / row.max) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          {/* Issue list */}
          <div className="space-y-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
            {report.issues.map((issue, idx) => (
              <div key={idx} className="flex items-start gap-2 text-xs">
                {issue.severity === 'ok' ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                ) : issue.severity === 'warning' ? (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                ) : (
                  <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-500" />
                )}
                <div className="min-w-0 flex-1">
                  <span className="text-slate-700 dark:text-slate-200">{issue.message}</span>
                  {issue.metric && (
                    <span className="font-mono-num ml-1.5 text-[10px] text-slate-500">
                      {issue.metric}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {subPanel === 'visemes' && (
        <div className="space-y-2">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Activation isolée de chaque morph target : déplacement des sommets, angle mâchoire et collision lèvres/dents.
          </div>
          <div className="space-y-1">
            {report.visemeTests.map((vt) => (
              <div
                key={vt.viseme}
                className="flex items-center justify-between rounded bg-slate-100 px-2 py-1.5 text-[11px] dark:bg-[#1E222B]"
              >
                <div className="flex items-center gap-1.5">
                  {vt.passed ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 shrink-0 text-red-500" />
                  )}
                  <span className="font-mono-num font-bold text-slate-800 dark:text-white">
                    {vt.viseme}
                  </span>
                  <span className="font-mono-num text-[10px] text-slate-500">
                    {vt.movedVertices}v · max {vt.maxDisplacementMm} mm
                  </span>
                </div>
                <div className="font-mono-num text-[10px] text-slate-600 dark:text-slate-300">
                  {vt.jawAngleDeg}° · Δ {vt.mouthShapeDeltaMm} mm
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {subPanel === 'meshes' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-500 dark:text-slate-400">
              {defectMeshes.length === 0
                ? 'Aucun défaut critique détecté'
                : `${defectMeshes.length} mesh(s) avec remarques`}
            </span>
            <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={defectsOnly}
                onChange={(e) => setDefectsOnly(e.target.checked)}
                className="accent-blue-600"
              />
              Défauts seuls
            </label>
          </div>

          <div className="space-y-1.5">
            {shownMeshes.map((m) => {
              const hasHardError = m.degenerateTriangles > 0 || m.zeroLengthNormals > 0 || m.nonUnitNormals > 0;
              const isOpen = expandedMesh === m.meshName;
              return (
                <div
                  key={m.meshName}
                  className="rounded border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-[#1E222B]"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedMesh(isOpen ? null : m.meshName)}
                    className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px]"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      {isOpen ? (
                        <ChevronDown className="h-3 w-3 shrink-0 text-slate-400" />
                      ) : (
                        <ChevronRight className="h-3 w-3 shrink-0 text-slate-400" />
                      )}
                      <span className="truncate font-medium text-slate-800 dark:text-slate-100">
                        {m.meshName}
                      </span>
                    </div>
                    <div className="font-mono-num flex shrink-0 items-center gap-1.5 text-[10px]">
                      <span className="text-slate-500">{m.triangles.toLocaleString('fr-FR')}t</span>
                      <span className={hasHardError ? 'font-semibold text-red-500' : m.invertedNormals > 0 ? 'text-amber-500' : 'text-emerald-500'}>
                        D:{m.degenerateTriangles} N0:{m.zeroLengthNormals} Inv:{m.invertedNormals}
                      </span>
                    </div>
                  </button>

                  {isOpen && (
                    <div className="space-y-1 border-t border-slate-200/80 px-2.5 py-2 text-[10px] text-slate-600 dark:border-slate-800 dark:text-slate-300">
                      <div>Origine probable : <span className="font-medium text-slate-800 dark:text-slate-100">{m.probableOrigin}</span></div>
                      <div className="font-mono-num">
                        Sommets : {m.vertices.toLocaleString('fr-FR')} · Micro-triangles : {m.microTriangles} · Non-unitaires : {m.nonUnitNormals}
                      </div>
                      {m.degenerateIndices.length > 0 && (
                        <div className="font-mono-num text-red-500">
                          Indices dégénérés : [{m.degenerateIndices.slice(0, 8).join(', ')}]
                        </div>
                      )}
                      {m.degeneratePositions.length > 0 && (
                        <div className="font-mono-num text-red-400">
                          Positions 3D : {m.degeneratePositions.slice(0, 3).map((p) => `(${p[0].toFixed(3)}, ${p[1].toFixed(3)}, ${p[2].toFixed(3)})`).join(' ')}
                        </div>
                      )}
                      {m.badNormalPositions.length > 0 && (
                        <div className="font-mono-num text-amber-500">
                          Normales divergentes 3D : {m.badNormalPositions.slice(0, 3).map((p) => `(${p[0].toFixed(3)}, ${p[1].toFixed(3)}, ${p[2].toFixed(3)})`).join(' ')}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {subPanel === 'hair' && (
        <div className="space-y-2.5 text-[11px]">
          <div className="grid grid-cols-2 gap-1.5">
            <div className="rounded bg-slate-100 p-2 dark:bg-[#1E222B]">
              <div className="text-[10px] text-slate-500">Couverture géodésique 3D</div>
              <div className="font-mono-num font-semibold text-slate-800 dark:text-white">
                {report.hairReport.surfaceCoveragePct}% (trous : {report.hairReport.exposedGapCount})
              </div>
            </div>
            <div className="rounded bg-slate-100 p-2 dark:bg-[#1E222B]">
              <div className="text-[10px] text-slate-500">Ancrage follicules</div>
              <div className="font-mono-num font-semibold text-slate-800 dark:text-white">
                moy {report.hairReport.meanRootErrorMm} mm (max {report.hairReport.maxRootErrorMm} mm)
              </div>
            </div>
            <div className="rounded bg-slate-100 p-2 dark:bg-[#1E222B]">
              <div className="text-[10px] text-slate-500">Mèches / Follicules</div>
              <div className="font-mono-num font-semibold text-slate-800 dark:text-white">
                {report.hairReport.strandCount} / {report.hairReport.follicleCount}
              </div>
            </div>
            <div className="rounded bg-slate-100 p-2 dark:bg-[#1E222B]">
              <div className="text-[10px] text-slate-500">Uniformité (Clumping)</div>
              <div className="font-mono-num font-semibold text-slate-800 dark:text-white">
                {report.hairReport.clumpingIndex} · note {report.hairReport.hairVisualScore}/100
              </div>
            </div>
          </div>

          <div className="space-y-1 rounded border border-slate-200 p-2 dark:border-slate-800">
            <div className="text-[10px] font-medium text-slate-500">Couverture par angle</div>
            <div className="grid grid-cols-3 gap-1 font-mono-num text-[10px]">
              <div>Face : {report.hairReport.coverageByView.front}%</div>
              <div>Profil G : {report.hairReport.coverageByView.profileLeft}%</div>
              <div>Profil D : {report.hairReport.coverageByView.profileRight}%</div>
              <div>Dos : {report.hairReport.coverageByView.back}%</div>
              <div>Dessus : {report.hairReport.coverageByView.top}%</div>
              <div>Nuque : {report.hairReport.coverageByView.nape}%</div>
            </div>
          </div>

          {report.hairReport.notes.length > 0 && (
            <div className="space-y-1 text-amber-500">
              {report.hairReport.notes.map((n, i) => (
                <div key={i}>• {n}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

