import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Download,
  Grid,
  Moon,
  Pause,
  Play,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import {
  ANIMATION_LABELS,
  CharacterInstance,
  DEFAULT_OBJECTS,
  DEMO_CHARACTER_PRESETS,
  moonbloc,
  type AnimationName,
  type CharacterSpec,
  type DeepPartial,
  type FacialTargetName,
  type InspectionReport,
  type ObjectSpec,
  type SavedProject,
} from './engine';
import { Viewport3D, type CameraPreset, type Viewport3DHandle } from './components/Viewport3D';
import { CharacterPanel } from './components/CharacterPanel';
import { ObjectsPanel } from './components/ObjectsPanel';
import { RigFacePanel } from './components/RigFacePanel';
import { AiStudioPanel } from './components/AiStudioPanel';
import { InspectionPanel } from './components/InspectionPanel';

type StudioTab = 'character' | 'objects' | 'rig' | 'ai' | 'inspection';

const STORAGE_KEY_PROJECTS = 'moonbloc3d_projects_v1';
const STORAGE_KEY_THEME = 'moonbloc3d_theme_v1';

const NAV_TABS: Array<{ id: StudioTab; label: string }> = [
  { id: 'character', label: 'Personnage' },
  { id: 'objects', label: 'Objets' },
  { id: 'rig', label: 'Rig & Visage' },
  { id: 'ai', label: 'Atelier IA' },
  { id: 'inspection', label: 'Inspection' },
];

const QUICK_ANIMS: AnimationName[] = ['idle', 'walk', 'run', 'wave', 'talk', 'sit'];

const CAMERA_BTNS: Array<{ id: CameraPreset; label: string }> = [
  { id: 'three_quarter', label: '3/4' },
  { id: 'front', label: 'Face' },
  { id: 'profile', label: 'Profil' },
  { id: 'back', label: 'Dos' },
  { id: 'face', label: 'Visage' },
];

function loadSavedProjects(): SavedProject[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PROJECTS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const viewportRef = useRef<Viewport3DHandle | null>(null);
  const charRef = useRef<CharacterInstance | null>(null);

  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_THEME);
      return saved ? saved === 'dark' : true;
    } catch {
      return true;
    }
  });

  const [activeTab, setActiveTab] = useState<StudioTab>('character');
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [bottomOpen, setBottomOpen] = useState(true);
  const [sceneMode, setSceneMode] = useState<'character' | 'object' | 'mixed'>('character');

  const [spec, setSpec] = useState<CharacterSpec>(DEMO_CHARACTER_PRESETS[0]);
  const [objects, setObjects] = useState<ObjectSpec[]>(DEFAULT_OBJECTS);
  const [character, setCharacter] = useState<CharacterInstance | null>(null);
  const [activeAnim, setActiveAnim] = useState<AnimationName>('idle');
  const [isPlaying, setIsPlaying] = useState(true);
  const [animSpeed, setAnimSpeed] = useState(1);
  const [animTime, setAnimTime] = useState(0);
  const [animDuration, setAnimDuration] = useState(3.2);

  const [showSkeleton, setShowSkeleton] = useState(false);
  const [wireframe, setWireframe] = useState(false);
  const [showGrid, setShowGrid] = useState(true);

  const [report, setReport] = useState<InspectionReport | null>(null);
  const [savedProjects, setSavedProjects] = useState<SavedProject[]>(() => loadSavedProjects());
  const [toast, setToast] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  // Apply Tailwind v4 .dark class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      localStorage.setItem(STORAGE_KEY_THEME, isDark ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [isDark]);

  // Initialize default procedural character once
  useEffect(() => {
    const inst = moonbloc.createCharacter(DEMO_CHARACTER_PRESETS[0]);
    charRef.current = inst;
    setCharacter(inst);
    setSpec(inst.getSpec());
    setReport(inst.inspect());
    return () => {
      moonbloc.dispose();
      charRef.current = null;
    };
  }, []);

  const handlePatchCharacter = useCallback((patch: DeepPartial<CharacterSpec>) => {
    const inst = charRef.current;
    if (!inst) return;
    inst.modify(patch);
    setSpec(inst.getSpec());
    setReport(inst.inspect());
  }, []);

  const handleLoadPreset = useCallback((preset: CharacterSpec) => {
    const inst = charRef.current;
    if (!inst) return;
    inst.modify(preset);
    setSpec(inst.getSpec());
    setReport(inst.inspect());
    setSceneMode('character');
    showToast(`Personnage chargé : ${preset.name}`);
  }, [showToast]);

  const handleSetAnimation = useCallback((name: AnimationName) => {
    const inst = charRef.current;
    if (!inst) return;
    inst.animate(name);
    setActiveAnim(name);
    setAnimDuration(inst.getAnimationDuration());
    setIsPlaying(true);
  }, []);

  const handleSetExpression = useCallback((expr: Partial<Record<FacialTargetName, number>>) => {
    charRef.current?.animateFace(expr);
  }, []);

  const handleInspect = useCallback((): InspectionReport | null => {
    const inst = charRef.current;
    if (!inst) return null;
    const r = inst.inspect();
    setReport(r);
    return r;
  }, []);

  const handleExportGLB = useCallback(async () => {
    const inst = charRef.current;
    if (!inst || exporting) return;
    setExporting(true);
    try {
      await inst.exportGLB({ binary: true, download: true });
      showToast('Export GLB téléchargé avec squelette, morph targets et animations.');
    } catch {
      showToast('Erreur lors de l’exportation GLB.');
    } finally {
      setExporting(false);
    }
  }, [exporting, showToast]);

  const handleSaveProject = useCallback(
    (name: string) => {
      const nextProj: SavedProject = {
        id: `proj_${Date.now()}`,
        name,
        updatedAt: new Date().toISOString(),
        character: spec,
        objects,
        animation: activeAnim,
      };
      const updated = [nextProj, ...savedProjects].slice(0, 20);
      setSavedProjects(updated);
      try {
        localStorage.setItem(STORAGE_KEY_PROJECTS, JSON.stringify(updated));
      } catch {
        // ignore quota errors
      }
      showToast(`Projet sauvegardé : ${name}`);
    },
    [spec, objects, activeAnim, savedProjects, showToast]
  );

  const handleLoadProject = useCallback(
    (proj: SavedProject) => {
      const inst = charRef.current;
      if (!inst) return;
      inst.modify(proj.character);
      inst.animate(proj.animation ?? 'idle');
      setSpec(inst.getSpec());
      setObjects(proj.objects ?? DEFAULT_OBJECTS);
      setActiveAnim(proj.animation ?? 'idle');
      setReport(inst.inspect());
      showToast(`Projet ouvert : ${proj.name}`);
    },
    [showToast]
  );

  const handleDeleteProject = useCallback(
    (id: string) => {
      const updated = savedProjects.filter((p) => p.id !== id);
      setSavedProjects(updated);
      try {
        localStorage.setItem(STORAGE_KEY_PROJECTS, JSON.stringify(updated));
      } catch {
        // ignore
      }
    },
    [savedProjects]
  );

  const handleUpdatePrimaryObject = useCallback((updated: ObjectSpec) => {
    setObjects((prev) => [updated, ...prev.slice(1)]);
  }, []);

  return (
    <div className="flex h-full w-full flex-col bg-[#F4F5F7] text-[#181B20] dark:bg-[#0F1115] dark:text-[#ECEEF2]">
      {/* Single-row top bar */}
      <header className="flex h-13 shrink-0 items-center justify-between gap-6 border-b border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-[#171A21]">
        <div className="text-sm font-semibold tracking-tight whitespace-nowrap shrink-0">
          Moonbloc 3D Engine
        </div>

        <nav className="flex items-center gap-1 overflow-x-auto">
          {NAV_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTab(t.id);
                setDrawerOpen(true);
                if (t.id === 'inspection') handleInspect();
              }}
              className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === t.id && drawerOpen
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-[#1E222B] dark:hover:text-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setIsDark((d) => !d)}
            className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 text-slate-600 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-[#1E222B]"
            title={isDark ? 'Passer en thème clair' : 'Passer en thème sombre'}
            aria-label="Changer de thème"
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={handleExportGLB}
            disabled={exporting}
            className="flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-500 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            {exporting ? 'Export...' : 'Exporter GLB'}
          </button>
        </div>
      </header>

      {/* Main studio body */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Dominant unobstructed 3D viewport */}
        <main className="relative flex-1 overflow-hidden">
          <Viewport3D
            ref={viewportRef}
            character={character}
            sceneObjects={objects}
            sceneMode={sceneMode}
            isDark={isDark}
            isPlaying={isPlaying}
            animSpeed={animSpeed}
            showSkeleton={showSkeleton}
            wireframe={wireframe}
            showGrid={showGrid}
            onFrameTick={(t, d) => {
              setAnimTime(t);
              setAnimDuration(d);
            }}
          />

          {/* Compact camera view selector (top-left) */}
          <div className="pointer-events-auto absolute top-3 left-3 flex items-center gap-1 rounded-md border border-slate-200/80 bg-white/95 p-1 shadow-sm dark:border-slate-700/80 dark:bg-[#171A21]/95">
            {CAMERA_BTNS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => viewportRef.current?.setCameraPreset(c.id)}
                className="whitespace-nowrap rounded px-2 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-[#1E222B] dark:hover:text-white"
              >
                {c.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setShowGrid((g) => !g)}
              title="Afficher/masquer la grille"
              className={`rounded p-1 transition-colors ${
                showGrid
                  ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400'
                  : 'text-slate-400 hover:text-slate-600'
              }`}
            >
              <Grid className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Subtle toast feedback */}
          {toast && (
            <div className="pointer-events-none absolute top-3 right-3 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 shadow-sm dark:border-slate-700 dark:bg-[#171A21] dark:text-slate-100">
              {toast}
            </div>
          )}

          {/* Drawer expand handle when closed */}
          {!drawerOpen && (
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="absolute top-3 right-3 flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-50 dark:border-slate-700 dark:bg-[#171A21] dark:text-slate-200"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Panneau
            </button>
          )}

          {/* Collapsible bottom animation & playback bar */}
          <div className="pointer-events-auto absolute bottom-3 left-1/2 flex -translate-x-1/2 flex-col items-center">
            <button
              type="button"
              onClick={() => setBottomOpen((o) => !o)}
              className="mb-1 flex items-center gap-1 rounded-t-md border border-b-0 border-slate-200 bg-white px-2.5 py-0.5 text-[10px] font-medium text-slate-500 hover:text-slate-800 dark:border-slate-700 dark:bg-[#171A21] dark:text-slate-400 dark:hover:text-slate-200"
            >
              {bottomOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
              Animations
            </button>
            {bottomOpen && (
              <div className="flex max-w-[94vw] items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-sm dark:border-slate-700 dark:bg-[#171A21]">
                <button
                  type="button"
                  onClick={() => setIsPlaying((p) => !p)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-blue-600 text-white hover:bg-blue-500"
                  aria-label={isPlaying ? 'Pause' : 'Lecture'}
                >
                  {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                </button>

                <div className="hidden items-center gap-1 sm:flex">
                  {QUICK_ANIMS.map((a) => (
                    <button
                      key={a}
                      type="button"
                      onClick={() => handleSetAnimation(a)}
                      className={`whitespace-nowrap rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                        activeAnim === a
                          ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400'
                          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-[#1E222B]'
                      }`}
                    >
                      {ANIMATION_LABELS[a].split(' ')[0]}
                    </button>
                  ))}
                </div>

                <div className="flex w-28 items-center gap-2">
                  <input
                    type="range"
                    className="studio-slider"
                    min={0}
                    max={Math.max(0.1, animDuration)}
                    step={0.01}
                    value={Math.min(animTime, animDuration)}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      setIsPlaying(false);
                      setAnimTime(val);
                      charRef.current?.setAnimationTime(val);
                    }}
                  />
                </div>

                <select
                  value={animSpeed}
                  onChange={(e) => setAnimSpeed(parseFloat(e.target.value))}
                  className="rounded border border-slate-200 bg-transparent px-1.5 py-1 font-mono-num text-[11px] text-slate-600 dark:border-slate-700 dark:text-slate-300"
                  aria-label="Vitesse d'animation"
                >
                  <option value={0.5}>0.5×</option>
                  <option value={1}>1.0×</option>
                  <option value={1.5}>1.5×</option>
                  <option value={2}>2.0×</option>
                </select>
              </div>
            )}
          </div>
        </main>

        {/* Collapsible right inspector drawer */}
        {drawerOpen && (
          <aside className="flex w-[320px] shrink-0 flex-col border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-[#171A21]">
            <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                {NAV_TABS.find((t) => t.id === activeTab)?.label}
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-[#1E222B] dark:hover:text-slate-200"
                title="Replier le panneau"
                aria-label="Replier le panneau"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <div className="studio-scroll flex-1 overflow-y-auto p-3.5">
              {activeTab === 'character' && (
                <CharacterPanel
                  spec={spec}
                  onPatch={handlePatchCharacter}
                  onLoadPreset={handleLoadPreset}
                />
              )}
              {activeTab === 'objects' && (
                <ObjectsPanel
                  objects={objects}
                  sceneMode={sceneMode}
                  onSceneModeChange={setSceneMode}
                  onUpdatePrimaryObject={handleUpdatePrimaryObject}
                />
              )}
              {activeTab === 'rig' && (
                <RigFacePanel
                  character={character}
                  showSkeleton={showSkeleton}
                  onToggleSkeleton={() => setShowSkeleton((s) => !s)}
                  wireframe={wireframe}
                  onToggleWireframe={() => setWireframe((w) => !w)}
                />
              )}
              {activeTab === 'ai' && (
                <AiStudioPanel
                  currentSpec={spec}
                  onModifyCharacter={handlePatchCharacter}
                  onSetExpression={handleSetExpression}
                  onSetAnimation={handleSetAnimation}
                  onInspect={handleInspect}
                  onCaptureViewport={() => viewportRef.current?.captureSnapshot() ?? null}
                />
              )}
              {activeTab === 'inspection' && (
                <InspectionPanel
                  report={report}
                  onRunInspect={handleInspect}
                  currentSpec={spec}
                  currentObjects={objects}
                  currentAnimation={activeAnim}
                  savedProjects={savedProjects}
                  onSaveProject={handleSaveProject}
                  onLoadProject={handleLoadProject}
                  onDeleteProject={handleDeleteProject}
                  onImportJson={handleLoadProject}
                />
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
