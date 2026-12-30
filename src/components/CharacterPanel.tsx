import { useState } from 'react';
import {
  AGE_GROUPS,
  DEMO_CHARACTER_PRESETS,
  ageToAgeGroup,
  getAgeGroupDefaultAge,
  getAgeGroupDefaultHeight,
  resolveAge,
  resolveBodyGender,
  type AccessoryType,
  type AgeGroup,
  type BodyBuild,
  type BodyGender,
  type BottomStyle,
  type CharacterSpec,
  type DeepPartial,
  type EyeShape,
  type HairStyle,
  type MaterialCategory,
  type MouthShape,
  type NoseShape,
  type ShoeStyle,
  type SkullShape,
  type TopStyle,
} from '../engine';

interface CharacterPanelProps {
  spec: CharacterSpec;
  onPatch: (patch: DeepPartial<CharacterSpec>) => void;
  onLoadPreset: (preset: CharacterSpec) => void;
}

type SectionKey = 'head' | 'eyes' | 'nose' | 'mouth' | 'hair' | 'body' | 'clothing';

const SECTIONS: Array<{ id: SectionKey; label: string }> = [
  { id: 'head', label: 'Tête' },
  { id: 'eyes', label: 'Yeux' },
  { id: 'nose', label: 'Nez' },
  { id: 'mouth', label: 'Bouche' },
  { id: 'hair', label: 'Cheveux' },
  { id: 'body', label: 'Corps' },
  { id: 'clothing', label: 'Tenue' },
];

function SliderRow({
  label,
  value,
  min,
  max,
  step = 0.01,
  unit = '',
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-600 dark:text-slate-300">{label}</span>
        <span className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
          {value.toFixed(step >= 0.1 ? 1 : 2)}
          {unit}
        </span>
      </div>
      <input
        type="range"
        className="studio-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </div>
  );
}

function ColorRow({
  label,
  value,
  swatches,
  onChange,
}: {
  label: string;
  value: string;
  swatches?: string[];
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-600 dark:text-slate-300">{label}</span>
        <div className="flex items-center gap-2">
          <span className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
            {value.toUpperCase()}
          </span>
          <input
            type="color"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="h-6 w-8 cursor-pointer rounded border border-slate-300 bg-transparent p-0 dark:border-slate-700"
          />
        </div>
      </div>
      {swatches && (
        <div className="flex flex-wrap gap-1.5">
          {swatches.map((hex) => (
            <button
              key={hex}
              type="button"
              onClick={() => onChange(hex)}
              title={hex}
              className={`h-5 w-5 rounded border transition-transform hover:scale-110 ${
                value.toLowerCase() === hex.toLowerCase()
                  ? 'border-blue-500 ring-1 ring-blue-500'
                  : 'border-slate-300 dark:border-slate-600'
              }`}
              style={{ backgroundColor: hex }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function SelectRow<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
}) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs text-slate-600 dark:text-slate-300">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-[#1E222B] dark:text-slate-100"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function CharacterPanel({ spec, onPatch, onLoadPreset }: CharacterPanelProps) {
  const [section, setSection] = useState<SectionKey>('head');

  const { age: currentAge, ageGroup: resolvedAgeGroup } = resolveAge(spec);
  const currentAgeGroup = spec.body.ageGroup ?? resolvedAgeGroup;
  const currentGender = resolveBodyGender(spec);

  const handleAgeGroupChange = (nextGroup: AgeGroup) => {
    const defaultAge = getAgeGroupDefaultAge(nextGroup);
    const defaultHeight = getAgeGroupDefaultHeight(nextGroup, currentGender);
    const isYouth = defaultAge < 18;
    onPatch({
      archetype: isYouth ? 'youth' : 'human',
      body: {
        ageGroup: nextGroup,
        age: defaultAge,
        height: defaultHeight,
        headScale: 1.0,
      },
    });
  };

  const handleAgeChange = (nextAge: number) => {
    const nextGroup = ageToAgeGroup(nextAge);
    onPatch({
      archetype: nextAge < 18 ? 'youth' : 'human',
      body: {
        age: nextAge,
        ageGroup: nextGroup,
      },
    });
  };

  const toggleAccessory = (acc: AccessoryType) => {
    const exists = spec.clothing.accessories.includes(acc);
    const next = exists
      ? spec.clothing.accessories.filter((a) => a !== acc)
      : [...spec.clothing.accessories, acc];
    onPatch({ clothing: { accessories: next } });
  };

  return (
    <div className="space-y-4">
      {/* Demo character presets */}
      <div className="space-y-2 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
          Personnages de démonstration
        </div>
        <div className="grid grid-cols-1 gap-1.5">
          {DEMO_CHARACTER_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => onLoadPreset(preset)}
              className={`flex items-center justify-between rounded-md px-3 py-2 text-left text-xs transition-colors ${
                spec.id === preset.id
                  ? 'bg-blue-500/12 font-medium text-blue-600 dark:text-blue-400'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-[#1E222B] dark:text-slate-300 dark:hover:bg-slate-700/60'
              }`}
            >
              <span className="truncate">{preset.name}</span>
              <span className="font-mono-num text-[10px] opacity-70">
                {preset.body.height.toFixed(2)} m
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Quick age & gender strip */}
      <div className="grid grid-cols-2 gap-2 border-b border-slate-200 pb-3.5 dark:border-slate-800">
        <SelectRow<AgeGroup>
          label="Tranche d’âge"
          value={currentAgeGroup}
          options={AGE_GROUPS.map((g) => ({ value: g.id, label: g.label }))}
          onChange={handleAgeGroupChange}
        />
        <SelectRow<BodyGender>
          label="Sexe / Morph."
          value={currentGender}
          options={[
            { value: 'male', label: 'Homme' },
            { value: 'female', label: 'Femme' },
            { value: 'neutral', label: 'Neutre' },
          ]}
          onChange={(gender) => onPatch({ body: { gender } })}
        />
      </div>

      {/* Category tabs */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200 pb-3 dark:border-slate-800">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setSection(s.id)}
            className={`whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
              section === s.id
                ? 'bg-blue-600 text-white'
                : 'bg-slate-100 text-slate-600 hover:text-slate-900 dark:bg-[#1E222B] dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* Active section controls */}
      <div className="space-y-3.5">
        {section === 'head' && (
          <>
            <SelectRow<SkullShape>
              label="Forme du crâne"
              value={spec.head.skullShape}
              options={[
                { value: 'oval', label: 'Ovale' },
                { value: 'round', label: 'Arrondi' },
                { value: 'square', label: 'Carré' },
                { value: 'long', label: 'Allongé' },
                { value: 'heart', label: 'Cœur' },
              ]}
              onChange={(skullShape) => onPatch({ head: { skullShape } })}
            />
            <SliderRow label="Largeur" value={spec.head.width} min={0.85} max={1.2} onChange={(width) => onPatch({ head: { width } })} />
            <SliderRow label="Hauteur" value={spec.head.height} min={0.85} max={1.2} onChange={(height) => onPatch({ head: { height } })} />
            <SliderRow label="Profondeur" value={spec.head.depth} min={0.85} max={1.2} onChange={(depth) => onPatch({ head: { depth } })} />
            <SliderRow label="Hauteur du front" value={spec.head.foreheadHeight} min={0.8} max={1.2} onChange={(foreheadHeight) => onPatch({ head: { foreheadHeight } })} />
            <SliderRow label="Inclinaison du front" value={spec.head.foreheadSlope ?? 0.25} min={-0.5} max={0.8} onChange={(foreheadSlope) => onPatch({ head: { foreheadSlope } })} />
            <SliderRow label="Volume pommettes" value={spec.head.cheekboneFullness} min={0} max={1} onChange={(cheekboneFullness) => onPatch({ head: { cheekboneFullness } })} />
            <SliderRow label="Largeur mâchoire" value={spec.head.jawWidth} min={0.75} max={1.25} onChange={(jawWidth) => onPatch({ head: { jawWidth } })} />
            <SliderRow label="Longueur menton" value={spec.head.chinLength} min={0.75} max={1.25} onChange={(chinLength) => onPatch({ head: { chinLength } })} />
            <SliderRow label="Taille oreilles" value={spec.head.earSize} min={0.7} max={1.4} onChange={(earSize) => onPatch({ head: { earSize } })} />
            <SliderRow label="Position oreilles" value={spec.head.earPosition ?? 0} min={-1} max={1} onChange={(earPosition) => onPatch({ head: { earPosition } })} />
            <SliderRow label="Écartement oreilles" value={spec.head.earAngle} min={0} max={1} onChange={(earAngle) => onPatch({ head: { earAngle } })} />
          </>
        )}

        {section === 'eyes' && (
          <>
            <SelectRow<EyeShape>
              label="Forme des yeux"
              value={spec.eyes.shape}
              options={[
                { value: 'almond', label: 'Amande' },
                { value: 'round', label: 'Ronds' },
                { value: 'wide', label: 'Grands ouverts' },
                { value: 'hooded', label: 'Paupière tombante' },
                { value: 'narrow', label: 'Étirés' },
              ]}
              onChange={(shape) => onPatch({ eyes: { shape } })}
            />
            <ColorRow
              label="Couleur de l’iris"
              value={spec.eyes.color}
              swatches={['#4a2c18', '#2a1a10', '#3b6d5b', '#2b5f8f', '#6b7280', '#7c5c32']}
              onChange={(color) => onPatch({ eyes: { color } })}
            />
            <SliderRow label="Taille" value={spec.eyes.size} min={0.7} max={1.4} onChange={(size) => onPatch({ eyes: { size } })} />
            <SliderRow label="Espacement" value={spec.eyes.spacing} min={0.8} max={1.25} onChange={(spacing) => onPatch({ eyes: { spacing } })} />
            <SliderRow label="Position verticale" value={spec.eyes.verticalOffset} min={-0.015} max={0.015} step={0.001} onChange={(verticalOffset) => onPatch({ eyes: { verticalOffset } })} />
            <SliderRow label="Épaisseur sourcils" value={spec.eyes.browThickness} min={0.6} max={1.6} onChange={(browThickness) => onPatch({ eyes: { browThickness } })} />
            <SliderRow label="Cambrure sourcils" value={spec.eyes.browArch} min={0} max={1} onChange={(browArch) => onPatch({ eyes: { browArch } })} />
            <ColorRow label="Couleur sourcils" value={spec.eyes.browColor} onChange={(browColor) => onPatch({ eyes: { browColor } })} />
          </>
        )}

        {section === 'nose' && (
          <>
            <SelectRow<NoseShape>
              label="Forme du nez"
              value={spec.nose.shape}
              options={[
                { value: 'straight', label: 'Droit' },
                { value: 'button', label: 'Petit / rond' },
                { value: 'broad', label: 'Large' },
                { value: 'aquiline', label: 'Aquilin' },
                { value: 'upturned', label: 'Retroussé' },
              ]}
              onChange={(shape) => onPatch({ nose: { shape } })}
            />
            <SliderRow label="Largeur" value={spec.nose.width} min={0.7} max={1.4} onChange={(width) => onPatch({ nose: { width } })} />
            <SliderRow label="Longueur" value={spec.nose.length} min={0.75} max={1.3} onChange={(length) => onPatch({ nose: { length } })} />
            <SliderRow label="Hauteur de l’arête" value={spec.nose.bridgeHeight} min={0.6} max={1.4} onChange={(bridgeHeight) => onPatch({ nose: { bridgeHeight } })} />
            <SliderRow label="Orientation pointe" value={spec.nose.tipLift} min={-0.4} max={0.6} onChange={(tipLift) => onPatch({ nose: { tipLift } })} />
          </>
        )}

        {section === 'mouth' && (
          <>
            <SelectRow<MouthShape>
              label="Forme de la bouche"
              value={spec.mouth.shape}
              options={[
                { value: 'neutral', label: 'Naturelle' },
                { value: 'full', label: 'Pulpeuse' },
                { value: 'thin', label: 'Fine' },
                { value: 'wide', label: 'Large' },
                { value: 'cupid', label: 'Arc marqué' },
              ]}
              onChange={(shape) => onPatch({ mouth: { shape } })}
            />
            <SliderRow label="Largeur" value={spec.mouth.width} min={0.75} max={1.3} onChange={(width) => onPatch({ mouth: { width } })} />
            <SliderRow label="Épaisseur des lèvres" value={spec.mouth.lipThickness} min={0.6} max={1.6} onChange={(lipThickness) => onPatch({ mouth: { lipThickness } })} />
            <SliderRow label="Position verticale" value={spec.mouth.verticalOffset} min={-0.012} max={0.012} step={0.001} onChange={(verticalOffset) => onPatch({ mouth: { verticalOffset } })} />
            <ColorRow
              label="Couleur des lèvres"
              value={spec.mouth.lipColor}
              swatches={['#8d534a', '#b56a6d', '#a95f56', '#6f423b', '#c97e7e']}
              onChange={(lipColor) => onPatch({ mouth: { lipColor } })}
            />
          </>
        )}

        {section === 'hair' && (
          <>
            <SelectRow<HairStyle>
              label="Coiffure"
              value={spec.hair.style}
              options={[
                { value: 'afro', label: 'Afro bouclé' },
                { value: 'curly', label: 'Bouclés' },
                { value: 'wavy', label: 'Ondulés' },
                { value: 'bangs', label: 'Frange' },
                { value: 'messy', label: 'Décoiffé' },
                { value: 'braids', label: 'Tresses' },
                { value: 'dreadlocks', label: 'Dreadlocks' },
                { value: 'short_straight', label: 'Courts lisses' },
                { value: 'long_straight', label: 'Longs lisses' },
                { value: 'none', label: 'Sans cheveux' },
              ]}
              onChange={(style) => onPatch({ hair: { style } })}
            />
            <ColorRow
              label="Couleur principale"
              value={spec.hair.color}
              swatches={['#1c1614', '#3b281d', '#6e472c', '#b7894f', '#9ca3af', '#9f2a2a']}
              onChange={(color) => onPatch({ hair: { color } })}
            />
            <ColorRow
              label="Reflets / pointes"
              value={spec.hair.secondaryColor ?? spec.hair.color}
              swatches={['#3a2d28', '#785038', '#9c6e42', '#d4b483', '#e5e7eb', '#c95644']}
              onChange={(secondaryColor) => onPatch({ hair: { secondaryColor } })}
            />
            <SliderRow label="Longueur" value={spec.hair.length} min={0.4} max={1.5} onChange={(length) => onPatch({ hair: { length } })} />
            <SliderRow label="Densité" value={spec.hair.density} min={0.4} max={1.3} onChange={(density) => onPatch({ hair: { density } })} />
            <SliderRow label="Volume" value={spec.hair.volume} min={0.7} max={1.5} onChange={(volume) => onPatch({ hair: { volume } })} />
            <SliderRow label="Taille des boucles" value={spec.hair.curlSize} min={0.5} max={1.6} onChange={(curlSize) => onPatch({ hair: { curlSize } })} />
          </>
        )}

        {section === 'body' && (
          <>
            <SelectRow<AgeGroup>
              label="Tranche d’âge"
              value={currentAgeGroup}
              options={AGE_GROUPS.map((g) => ({ value: g.id, label: g.label }))}
              onChange={handleAgeGroupChange}
            />
            <SliderRow label="Âge exact" value={currentAge} min={0.5} max={95} step={0.5} unit=" ans" onChange={handleAgeChange} />
            <SelectRow<BodyGender>
              label="Morphologie / Sexe"
              value={currentGender}
              options={[
                { value: 'male', label: 'Homme' },
                { value: 'female', label: 'Femme' },
                { value: 'neutral', label: 'Neutre' },
              ]}
              onChange={(gender) => onPatch({ body: { gender } })}
            />
            <SelectRow<BodyBuild>
              label="Carrure"
              value={spec.body.build}
              options={[
                { value: 'slim', label: 'Mince' },
                { value: 'average', label: 'Équilibrée' },
                { value: 'athletic', label: 'Athlétique' },
                { value: 'curvy', label: 'Courbée' },
                { value: 'broad', label: 'Large / robuste' },
              ]}
              onChange={(build) => onPatch({ body: { build } })}
            />
            <ColorRow
              label="Carnation (peau)"
              value={spec.body.skinColor}
              swatches={['#f1d2be', '#dfb49a', '#c6906f', '#a16b49', '#8d5a3b', '#5c3824']}
              onChange={(skinColor) => onPatch({ body: { skinColor } })}
            />
            <SliderRow label="Taille totale" value={spec.body.height} min={0.65} max={2.05} unit=" m" onChange={(height) => onPatch({ body: { height } })} />
            <SliderRow label="Échelle de tête" value={spec.body.headScale} min={0.85} max={1.3} onChange={(headScale) => onPatch({ body: { headScale } })} />
            <SliderRow label="Largeur épaules" value={spec.body.shoulderWidth} min={0.8} max={1.25} onChange={(shoulderWidth) => onPatch({ body: { shoulderWidth } })} />
            <SliderRow label="Profondeur torse" value={spec.body.chestDepth} min={0.8} max={1.25} onChange={(chestDepth) => onPatch({ body: { chestDepth } })} />
            <SliderRow label="Largeur taille" value={spec.body.waistWidth} min={0.75} max={1.3} onChange={(waistWidth) => onPatch({ body: { waistWidth } })} />
            <SliderRow label="Largeur hanches" value={spec.body.hipWidth} min={0.8} max={1.3} onChange={(hipWidth) => onPatch({ body: { hipWidth } })} />
            <SliderRow label="Rugosité peau" value={spec.body.skinRoughness} min={0.38} max={0.72} onChange={(skinRoughness) => onPatch({ body: { skinRoughness } })} />
          </>
        )}

        {section === 'clothing' && (
          <div className="space-y-4">
            <div className="space-y-2.5 border-b border-slate-200 pb-3.5 dark:border-slate-800">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-200">Haut</div>
              <SelectRow<TopStyle>
                label="Type"
                value={spec.clothing.top.style}
                options={[
                  { value: 'sweater', label: 'Pull' },
                  { value: 'tshirt', label: 'T-shirt' },
                  { value: 'jacket', label: 'Veste' },
                  { value: 'none', label: 'Aucun' },
                ]}
                onChange={(style) => onPatch({ clothing: { top: { style } } })}
              />
              <SelectRow<MaterialCategory>
                label="Matière"
                value={spec.clothing.top.material}
                options={[
                  { value: 'knit', label: 'Maille / Laine' },
                  { value: 'fabric', label: 'Coton' },
                  { value: 'denim', label: 'Denim' },
                  { value: 'leather', label: 'Cuir' },
                ]}
                onChange={(material) => onPatch({ clothing: { top: { material } } })}
              />
              <ColorRow label="Couleur principale" value={spec.clothing.top.color} onChange={(color) => onPatch({ clothing: { top: { color } } })} />
              <SliderRow label="Coupe (ajusté → ample)" value={spec.clothing.top.fit} min={0} max={1} onChange={(fit) => onPatch({ clothing: { top: { fit } } })} />
            </div>

            <div className="space-y-2.5 border-b border-slate-200 pb-3.5 dark:border-slate-800">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-200">Bas</div>
              <SelectRow<BottomStyle>
                label="Type"
                value={spec.clothing.bottom.style}
                options={[
                  { value: 'shorts', label: 'Short' },
                  { value: 'pants', label: 'Pantalon' },
                  { value: 'none', label: 'Aucun' },
                ]}
                onChange={(style) => onPatch({ clothing: { bottom: { style } } })}
              />
              <ColorRow label="Couleur" value={spec.clothing.bottom.color} onChange={(color) => onPatch({ clothing: { bottom: { color } } })} />
              <SliderRow label="Longueur" value={spec.clothing.bottom.length} min={0.35} max={1} onChange={(length) => onPatch({ clothing: { bottom: { length } } })} />
            </div>

            <div className="space-y-2.5 border-b border-slate-200 pb-3.5 dark:border-slate-800">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-200">Chaussures</div>
              <SelectRow<ShoeStyle>
                label="Type"
                value={spec.clothing.shoes.style}
                options={[
                  { value: 'sneakers', label: 'Baskets' },
                  { value: 'boots', label: 'Bottes' },
                  { value: 'loafers', label: 'Mocassins' },
                  { value: 'none', label: 'Pieds nus' },
                ]}
                onChange={(style) => onPatch({ clothing: { shoes: { style } } })}
              />
              <ColorRow label="Couleur" value={spec.clothing.shoes.color} onChange={(color) => onPatch({ clothing: { shoes: { color } } })} />
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-200">Accessoires</div>
              <div className="flex flex-wrap gap-1.5">
                {([
                  ['glasses', 'Lunettes'],
                  ['cap', 'Casquette'],
                  ['necklace', 'Collier'],
                ] as Array<[AccessoryType, string]>).map(([id, label]) => {
                  const active = spec.clothing.accessories.includes(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => toggleAccessory(id)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 text-slate-600 hover:text-slate-900 dark:bg-[#1E222B] dark:text-slate-400'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <ColorRow label="Couleur accessoires" value={spec.clothing.accessoryColor} onChange={(accessoryColor) => onPatch({ clothing: { accessoryColor } })} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
