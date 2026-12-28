import {
  DEFAULT_OBJECT_VARIANTS,
  OBJECT_CATEGORY_LABELS,
  type MaterialCategory,
  type ObjectCategory,
  type ObjectSpec,
} from '../engine';

interface ObjectsPanelProps {
  objects: ObjectSpec[];
  sceneMode: 'character' | 'object' | 'mixed';
  onSceneModeChange: (mode: 'character' | 'object' | 'mixed') => void;
  onUpdatePrimaryObject: (spec: ObjectSpec) => void;
}

const CATEGORIES = Object.keys(OBJECT_CATEGORY_LABELS) as ObjectCategory[];

export function ObjectsPanel({
  objects,
  sceneMode,
  onSceneModeChange,
  onUpdatePrimaryObject,
}: ObjectsPanelProps) {
  const active = objects[0];

  const selectCategory = (category: ObjectCategory) => {
    const variant = DEFAULT_OBJECT_VARIANTS[category][0];
    onUpdatePrimaryObject({
      ...active,
      category,
      variant,
      name: variant,
      material:
        category === 'buildings' || category === 'creatures'
          ? 'stone'
          : category === 'vehicles' || category === 'electronics' || category === 'tools'
          ? 'metal'
          : category === 'nature'
          ? 'nature'
          : category === 'everyday'
          ? 'plastic'
          : 'fabric',
    });
    if (sceneMode === 'character') onSceneModeChange('object');
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
          Mode d’affichage de la scène
        </div>
        <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1 dark:bg-[#1E222B]">
          {([
            ['character', 'Personnage'],
            ['object', 'Objet seul'],
            ['mixed', 'Scène mixte'],
          ] as const).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => onSceneModeChange(m)}
              className={`rounded px-2 py-1.5 text-[11px] font-medium transition-colors ${
                sceneMode === m
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
          Catalogue procédural (9 catégories)
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => selectCategory(cat)}
              className={`rounded-md px-2.5 py-2 text-left text-xs transition-colors ${
                active?.category === cat
                  ? 'bg-blue-600 font-medium text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-[#1E222B] dark:text-slate-300 dark:hover:bg-slate-700/60'
              }`}
            >
              {OBJECT_CATEGORY_LABELS[cat]}
            </button>
          ))}
        </div>
      </div>

      {active && (
        <div className="space-y-3 border-t border-slate-200 pt-3.5 dark:border-slate-800">
          <div className="text-xs font-medium text-slate-700 dark:text-slate-200">
            Réglages : {active.name}
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs text-slate-600 dark:text-slate-300">Matériau PBR</span>
            <select
              value={active.material}
              onChange={(e) =>
                onUpdatePrimaryObject({ ...active, material: e.target.value as MaterialCategory })
              }
              className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-[#1E222B] dark:text-slate-100"
            >
              <option value="fabric">Tissu</option>
              <option value="metal">Métal brossé</option>
              <option value="wood">Bois veiné</option>
              <option value="stone">Pierre minérale</option>
              <option value="leather">Cuir grainé</option>
              <option value="plastic">Plastique</option>
              <option value="glass">Verre optique</option>
              <option value="nature">Nature / Feuillage</option>
            </select>
          </label>

          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-600 dark:text-slate-300">Couleur principale</span>
            <input
              type="color"
              value={active.primaryColor}
              onChange={(e) => onUpdatePrimaryObject({ ...active, primaryColor: e.target.value })}
              className="h-6 w-10 cursor-pointer rounded border border-slate-300 bg-transparent dark:border-slate-700"
            />
          </div>

          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-600 dark:text-slate-300">Couleur secondaire</span>
            <input
              type="color"
              value={active.secondaryColor}
              onChange={(e) => onUpdatePrimaryObject({ ...active, secondaryColor: e.target.value })}
              className="h-6 w-10 cursor-pointer rounded border border-slate-300 bg-transparent dark:border-slate-700"
            />
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-slate-600 dark:text-slate-300">Échelle</span>
              <span className="font-mono-num text-[11px] text-slate-500">
                {active.scale.toFixed(2)}×
              </span>
            </div>
            <input
              type="range"
              className="studio-slider"
              min={0.35}
              max={1.8}
              step={0.05}
              value={active.scale}
              onChange={(e) =>
                onUpdatePrimaryObject({ ...active, scale: parseFloat(e.target.value) })
              }
            />
          </div>
        </div>
      )}
    </div>
  );
}
