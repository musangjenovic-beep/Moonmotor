import { useRef, useState, type ChangeEvent } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Save, FolderOpen, Download, Upload, Trash2 } from 'lucide-react';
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
        <div className="space-y-3.5">
          <button
            type="button"
            onClick={onRunInspect}
            className="w-full rounded-md bg-blue-600 py-2 text-xs font-medium text-white hover:bg-blue-500"
          >
            Actualiser l’audit technique
          </button>

          {report && (
            <>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-md bg-slate-100 p-2.5 dark:bg-[#1E222B]">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Triangles</div>
                  <div className="font-mono-num mt-0.5 text-sm font-semibold">
                    {report.triangleCount.toLocaleString('fr-FR')}
                  </div>
                </div>
                <div className="rounded-md bg-slate-100 p-2.5 dark:bg-[#1E222B]">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Os / Doigts</div>
                  <div className="font-mono-num mt-0.5 text-sm font-semibold">
                    {report.boneCount} / {report.fingerBoneCount}
                  </div>
                </div>
                <div className="rounded-md bg-slate-100 p-2.5 dark:bg-[#1E222B]">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Visèmes</div>
                  <div className="font-mono-num mt-0.5 text-sm font-semibold">
                    {report.visemesPresent.length} / 10
                  </div>
                </div>
                <div className="rounded-md bg-slate-100 p-2.5 dark:bg-[#1E222B]">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Skinning</div>
                  <div className="font-mono-num mt-0.5 text-sm font-semibold">
                    {report.skinningCoveragePct}%
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 text-xs">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Proportions mesurées
                </div>
                <div className="flex justify-between font-mono-num text-[11px] text-slate-600 dark:text-slate-300">
                  <span>Taille : {report.proportions.totalHeightM} m</span>
                  <span>Ratio tête : 1:{(1 / report.proportions.headToBodyRatio).toFixed(1)}</span>
                </div>
              </div>

              <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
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
            </>
          )}
        </div>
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
