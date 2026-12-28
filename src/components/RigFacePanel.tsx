import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Mic, MicOff, RotateCcw, Volume2 } from 'lucide-react';
import {
  ALL_VISEMES,
  analyzeAudioEnergyToVisemes,
  CharacterInstance,
  type ExpressionKey,
  type FacialTargetName,
  type VisemeKey,
} from '../engine';

interface RigFacePanelProps {
  character: CharacterInstance | null;
  showSkeleton: boolean;
  onToggleSkeleton: () => void;
  wireframe: boolean;
  onToggleWireframe: () => void;
}

const EXPRESSION_LABELS: Array<{ key: ExpressionKey; label: string }> = [
  { key: 'jawOpen', label: 'Ouverture mâchoire' },
  { key: 'mouthOpen', label: 'Ouverture bouche' },
  { key: 'mouthSmile', label: 'Sourire' },
  { key: 'mouthFrown', label: 'Moue / tristesse' },
  { key: 'mouthPucker', label: 'Lèvres avancées' },
  { key: 'mouthWide', label: 'Bouche étirée' },
  { key: 'browUp', label: 'Sourcils levés' },
  { key: 'browFurrow', label: 'Sourcils froncés' },
  { key: 'eyeBlinkLeft', label: 'Clignement gauche' },
  { key: 'eyeBlinkRight', label: 'Clignement droit' },
  { key: 'cheekPuff', label: 'Joues gonflées' },
];

const CONTROLLABLE_BONES = [
  'Head',
  'Neck',
  'Jaw',
  'Spine1',
  'Spine2',
  'Hips',
  'LeftArm',
  'LeftForeArm',
  'LeftHand',
  'LeftHandIndex1',
  'LeftHandMiddle1',
  'RightArm',
  'RightForeArm',
  'RightHand',
  'RightHandIndex1',
  'LeftUpLeg',
  'LeftLeg',
  'RightUpLeg',
  'RightLeg',
];

export function RigFacePanel({
  character,
  showSkeleton,
  onToggleSkeleton,
  wireframe,
  onToggleWireframe,
}: RigFacePanelProps) {
  const [subTab, setSubTab] = useState<'face' | 'visemes' | 'bones'>('face');
  const [influences, setInfluences] = useState<Record<string, number>>({});
  const [eyeLookX, setEyeLookX] = useState(0);
  const [eyeLookY, setEyeLookY] = useState(0);
  const [autoBlink, setAutoBlink] = useState(true);
  const [activeViseme, setActiveViseme] = useState<VisemeKey | null>(null);
  const [speechText, setSpeechText] = useState('Bonjour, je suis un personnage créé avec Moonbloc 3D Engine.');
  const [micActive, setMicActive] = useState(false);
  const [selectedBone, setSelectedBone] = useState('Head');
  const [boneRot, setBoneRot] = useState<[number, number, number]>([0, 0, 0]);
  const [ikReach, setIkReach] = useState(0);

  const micRef = useRef<{ stream: MediaStream; ctx: AudioContext; raf: number } | null>(null);

  useEffect(() => {
    if (!character) return;
    const f = character.getFacialState();
    setInfluences(f.influences);
    setEyeLookX(f.eyeLookX);
    setEyeLookY(f.eyeLookY);
    setAutoBlink(f.autoBlink);
  }, [character]);

  useEffect(() => {
    return () => {
      if (micRef.current) {
        cancelAnimationFrame(micRef.current.raf);
        micRef.current.stream.getTracks().forEach((t) => t.stop());
        micRef.current.ctx.close().catch(() => {});
        micRef.current = null;
      }
    };
  }, []);

  const setExpression = (key: FacialTargetName, val: number) => {
    setInfluences((prev) => ({ ...prev, [key]: val }));
    character?.animateFace({ [key]: val });
  };

  const triggerViseme = (viseme: VisemeKey) => {
    const isSame = activeViseme === viseme;
    const reset: Partial<Record<FacialTargetName, number>> = {};
    for (const v of ALL_VISEMES) reset[`viseme_${v}` as FacialTargetName] = 0;
    if (!isSame) reset[`viseme_${viseme}` as FacialTargetName] = 0.95;
    setActiveViseme(isSame ? null : viseme);
    setInfluences((prev) => ({ ...prev, ...reset }));
    character?.animateFace(reset);
  };

  const handleRunLipSync = () => {
    if (!character || !speechText.trim()) return;
    setActiveViseme(null);
    character.generateLipSync(speechText);
  };

  const toggleMicLipSync = async () => {
    if (micActive && micRef.current) {
      cancelAnimationFrame(micRef.current.raf);
      micRef.current.stream.getTracks().forEach((t) => t.stop());
      await micRef.current.ctx.close().catch(() => {});
      micRef.current = null;
      setMicActive(false);
      character?.stopLipSync();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const loop = () => {
        analyser.getByteFrequencyData(data);
        const mapped = analyzeAudioEnergyToVisemes(data);
        character?.animateFace(mapped);
        if (micRef.current) {
          micRef.current.raf = requestAnimationFrame(loop);
        }
      };
      micRef.current = { stream, ctx, raf: requestAnimationFrame(loop) };
      setMicActive(true);
    } catch {
      setMicActive(false);
    }
  };

  const updateBone = (axis: 0 | 1 | 2, deg: number) => {
    const next: [number, number, number] = [...boneRot];
    next[axis] = deg;
    setBoneRot(next);
    const rad = THREE.MathUtils.degToRad;
    character?.setBoneRotation(selectedBone, rad(next[0]), rad(next[1]), rad(next[2]));
  };

  const updateIK = (val: number) => {
    setIkReach(val);
    if (!character) return;
    if (val <= 0.01) {
      character.resetPose();
      return;
    }
    const h = character.getBuilt().landmarks.totalHeight;
    character.applyArmIK('Right', new THREE.Vector3(-0.22, h * 0.72 + val * 0.25, 0.36 + val * 0.2), val);
  };

  return (
    <div className="space-y-4">
      {/* Quick viewport debug toggles */}
      <div className="grid grid-cols-2 gap-1.5 border-b border-slate-200 pb-3.5 dark:border-slate-800">
        <button
          type="button"
          onClick={onToggleSkeleton}
          className={`rounded-md px-2.5 py-2 text-xs font-medium transition-colors ${
            showSkeleton
              ? 'bg-blue-600 text-white'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-[#1E222B] dark:text-slate-300'
          }`}
        >
          {showSkeleton ? 'Masquer les os' : 'Afficher squelette'}
        </button>
        <button
          type="button"
          onClick={onToggleWireframe}
          className={`rounded-md px-2.5 py-2 text-xs font-medium transition-colors ${
            wireframe
              ? 'bg-blue-600 text-white'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-[#1E222B] dark:text-slate-300'
          }`}
        >
          {wireframe ? 'Maillage filaire : ON' : 'Vue filaire'}
        </button>
      </div>

      {/* Sub tabs */}
      <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1 dark:bg-[#1E222B]">
        {([
          ['face', 'Expressions'],
          ['visemes', 'Visèmes (10)'],
          ['bones', 'Os & IK'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`rounded px-2 py-1.5 text-[11px] font-medium transition-colors ${
              subTab === id
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {subTab === 'face' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input
                type="checkbox"
                checked={autoBlink}
                onChange={(e) => {
                  setAutoBlink(e.target.checked);
                  character?.setAutoBlink(e.target.checked);
                }}
                className="accent-blue-600"
              />
              Clignement naturel auto
            </label>
            <button
              type="button"
              onClick={() => {
                character?.resetFace();
                setInfluences({});
                setActiveViseme(null);
                setEyeLookX(0);
                setEyeLookY(0);
              }}
              className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RotateCcw className="h-3 w-3" /> Neutre
            </button>
          </div>

          {EXPRESSION_LABELS.map(({ key, label }) => {
            const val = influences[key] ?? 0;
            return (
              <div key={key} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-300">{label}</span>
                  <span className="font-mono-num text-[11px] text-slate-500">
                    {Math.round(val * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  className="studio-slider"
                  min={0}
                  max={1}
                  step={0.01}
                  value={val}
                  onChange={(e) => setExpression(key, parseFloat(e.target.value))}
                />
              </div>
            );
          })}

          <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Direction du regard
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-300">Gauche / Droite</span>
                <span className="font-mono-num text-[11px] text-slate-500">{eyeLookX.toFixed(2)}</span>
              </div>
              <input
                type="range"
                className="studio-slider"
                min={-1}
                max={1}
                step={0.05}
                value={eyeLookX}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  setEyeLookX(v);
                  character?.animateFace({}, { x: v, y: eyeLookY });
                }}
              />
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-300">Bas / Haut</span>
                <span className="font-mono-num text-[11px] text-slate-500">{eyeLookY.toFixed(2)}</span>
              </div>
              <input
                type="range"
                className="studio-slider"
                min={-1}
                max={1}
                step={0.05}
                value={eyeLookY}
                onChange={(e) => {
                  const v = parseFloat(e.target.value);
                  setEyeLookY(v);
                  character?.animateFace({}, { x: eyeLookX, y: v });
                }}
              />
            </div>
          </div>
        </div>
      )}

      {subTab === 'visemes' && (
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Cliquez sur un phonème pour tester sa forme buccale :
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {ALL_VISEMES.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => triggerViseme(v)}
                  className={`rounded-md py-2.5 text-sm font-semibold transition-colors ${
                    activeViseme === v
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-[#1E222B] dark:text-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 border-t border-slate-200 pt-3.5 dark:border-slate-800">
            <div className="text-xs font-medium text-slate-700 dark:text-slate-200">
              Synchronisation labiale (texte → visèmes)
            </div>
            <textarea
              value={speechText}
              onChange={(e) => setSpeechText(e.target.value)}
              rows={3}
              className="w-full resize-none rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-[#1E222B] dark:text-slate-100"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleRunLipSync}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-500"
              >
                <Volume2 className="h-3.5 w-3.5" /> Lire la séquence
              </button>
              <button
                type="button"
                onClick={toggleMicLipSync}
                className={`flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                  micActive
                    ? 'bg-red-600 text-white hover:bg-red-500'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-[#1E222B] dark:text-slate-200'
                }`}
              >
                {micActive ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                {micActive ? 'Stop' : 'Micro'}
              </button>
            </div>
          </div>
        </div>
      )}

      {subTab === 'bones' && (
        <div className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs text-slate-600 dark:text-slate-300">
              Articulation sélectionnée
            </span>
            <select
              value={selectedBone}
              onChange={(e) => {
                setSelectedBone(e.target.value);
                setBoneRot([0, 0, 0]);
              }}
              className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-[#1E222B] dark:text-slate-100"
            >
              {CONTROLLABLE_BONES.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>

          {(['Axe X (Flexion)', 'Axe Y (Rotation)', 'Axe Z (Inclinaison)'] as const).map((lbl, idx) => (
            <div key={lbl} className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-slate-600 dark:text-slate-300">{lbl}</span>
                <span className="font-mono-num text-[11px] text-slate-500">
                  {boneRot[idx as 0 | 1 | 2]}°
                </span>
              </div>
              <input
                type="range"
                className="studio-slider"
                min={-80}
                max={80}
                step={1}
                value={boneRot[idx as 0 | 1 | 2]}
                onChange={(e) => updateBone(idx as 0 | 1 | 2, parseInt(e.target.value, 10))}
              />
            </div>
          ))}

          <div className="space-y-1.5 border-t border-slate-200 pt-3 dark:border-slate-800">
            <div className="flex justify-between text-xs">
              <span className="text-slate-600 dark:text-slate-300">
                Test Two-Bone IK (bras droit)
              </span>
              <span className="font-mono-num text-[11px] text-slate-500">
                {Math.round(ikReach * 100)}%
              </span>
            </div>
            <input
              type="range"
              className="studio-slider"
              min={0}
              max={1}
              step={0.02}
              value={ikReach}
              onChange={(e) => updateIK(parseFloat(e.target.value))}
            />
          </div>

          <button
            type="button"
            onClick={() => {
              character?.resetPose();
              setBoneRot([0, 0, 0]);
              setIkReach(0);
            }}
            className="flex w-full items-center justify-center gap-1.5 rounded-md bg-slate-100 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 dark:bg-[#1E222B] dark:text-slate-200"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Réinitialiser la posture
          </button>
        </div>
      )}
    </div>
  );
}
