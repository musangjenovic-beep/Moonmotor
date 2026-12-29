import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { CheckCircle2, AlertTriangle, Mic, MicOff, RotateCcw, Volume2 } from 'lucide-react';
import {
  ALL_VISEMES,
  analyzeAudioEnergyDetailed,
  CharacterInstance,
  extractLastPhonemeCue,
  FRENCH_EXPRESSION_PRESETS,
  type ExpressionKey,
  type ExpressionPresetId,
  type FacialTargetName,
  type MicAnalysisResult,
  type MouthDiagnosticMetrics,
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

const TEST_PHRASES = [
  { label: 'Bonjour / Surprise', text: 'Bonjour ! Oh, quelle magnifique surprise !' },
  { label: 'CH / J / O / OU', text: 'Papa boit un chocolat chaud sous la pluie.' },
  { label: 'M / P / B / F / V', text: 'Maman fabrique une belle valise bleue.' },
  { label: 'Nasales / Langue', text: 'L’enfant chante tranquillement dans le vent.' },
];

const DENTITION_LABEL: Record<MouthDiagnosticMetrics['dentitionStage'], string> = {
  infant_gums: 'Nourrisson (gencives)',
  baby_primary: 'Bébé (dents de lait)',
  child_mixed: 'Enfant (mixte)',
  adult_full: 'Adulte (arcade complète)',
  elder_full: 'Senior (arcade adulte)',
};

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
  const [activePreset, setActivePreset] = useState<ExpressionPresetId | null>('closed');
  const [speechText, setSpeechText] = useState('Bonjour ! Oh, quelle magnifique surprise !');
  const [micActive, setMicActive] = useState(false);
  const [speechCueLabel, setSpeechCueLabel] = useState<string | null>(null);
  const [diag, setDiag] = useState<MouthDiagnosticMetrics | null>(null);
  const [selectedBone, setSelectedBone] = useState('Head');
  const [boneRot, setBoneRot] = useState<[number, number, number]>([0, 0, 0]);
  const [ikReach, setIkReach] = useState(0);

  const micRef = useRef<{
    stream: MediaStream;
    ctx: AudioContext;
    raf: number;
    recognition?: { stop: () => void };
    prev?: MicAnalysisResult | null;
    cue?: string | null;
  } | null>(null);

  useEffect(() => {
    if (!character) return;
    const f = character.getFacialState();
    setInfluences(f.influences);
    setEyeLookX(f.eyeLookX);
    setEyeLookY(f.eyeLookY);
    setAutoBlink(f.autoBlink);
    setDiag(character.getMouthDiagnostics());
  }, [character]);

  // Poll live diagnostics gently during lip-sync or microphone playback
  useEffect(() => {
    if (!character) return;
    const id = window.setInterval(() => {
      const next = character.getMouthDiagnostics();
      if (next) setDiag(next);
    }, 120);
    return () => window.clearInterval(id);
  }, [character]);

  useEffect(() => {
    return () => {
      if (micRef.current) {
        cancelAnimationFrame(micRef.current.raf);
        micRef.current.recognition?.stop();
        micRef.current.stream.getTracks().forEach((t) => t.stop());
        micRef.current.ctx.close().catch(() => {});
        micRef.current = null;
      }
    };
  }, []);

  const setExpression = (key: FacialTargetName, val: number) => {
    setActivePreset(null);
    setInfluences((prev) => ({ ...prev, [key]: val }));
    character?.animateFace({ [key]: val });
    setDiag(character?.getMouthDiagnostics() ?? null);
  };

  const applyPreset = (id: ExpressionPresetId) => {
    if (!character) return;
    setActivePreset(id);
    setActiveViseme(null);
    character.applyExpressionPreset(id);
    setInfluences(character.getFacialState().influences);
    setDiag(character.getMouthDiagnostics());
  };

  const triggerViseme = (viseme: VisemeKey) => {
    const isSame = activeViseme === viseme;
    const reset: Partial<Record<FacialTargetName, number>> = { jawOpen: 0, mouthOpen: 0 };
    for (const v of ALL_VISEMES) reset[`viseme_${v}` as FacialTargetName] = 0;
    if (!isSame) reset[`viseme_${viseme}` as FacialTargetName] = 0.96;
    setActiveViseme(isSame ? null : viseme);
    setActivePreset(null);
    setInfluences((prev) => ({ ...prev, ...reset }));
    character?.animateFace(reset, undefined, isSame ? undefined : { phoneme: viseme });
    setDiag(character?.getMouthDiagnostics() ?? null);
  };

  const handleRunLipSync = (textOverride?: string) => {
    const phrase = (textOverride ?? speechText).trim();
    if (!character || !phrase) return;
    if (textOverride) setSpeechText(textOverride);
    setActiveViseme(null);
    setActivePreset(null);
    character.generateLipSync(phrase);
  };

  const toggleMicLipSync = async () => {
    if (micActive && micRef.current) {
      cancelAnimationFrame(micRef.current.raf);
      micRef.current.recognition?.stop();
      micRef.current.stream.getTracks().forEach((t) => t.stop());
      await micRef.current.ctx.close().catch(() => {});
      micRef.current = null;
      setMicActive(false);
      setSpeechCueLabel(null);
      character?.stopLipSync();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.52;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      const entry: NonNullable<typeof micRef.current> = {
        stream,
        ctx,
        raf: 0,
        prev: null,
        cue: null,
      };

      // Optional browser Web Speech API phonetic cue layer (graceful fallback when unavailable)
      const w = window as unknown as {
        SpeechRecognition?: new () => {
          lang: string;
          continuous: boolean;
          interimResults: boolean;
          onresult: ((ev: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
          onerror: (() => void) | null;
          start: () => void;
          stop: () => void;
        };
        webkitSpeechRecognition?: new () => {
          lang: string;
          continuous: boolean;
          interimResults: boolean;
          onresult: ((ev: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
          onerror: (() => void) | null;
          start: () => void;
          stop: () => void;
        };
      };
      const SpeechCtor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
      if (SpeechCtor) {
        try {
          const rec = new SpeechCtor();
          rec.lang = 'fr-FR';
          rec.continuous = true;
          rec.interimResults = true;
          rec.onresult = (ev) => {
            const lastIdx = ev.results.length - 1;
            const transcript = lastIdx >= 0 ? ev.results[lastIdx][0]?.transcript ?? '' : '';
            const cue = extractLastPhonemeCue(transcript);
            entry.cue = cue;
            setSpeechCueLabel(cue);
          };
          rec.onerror = () => {
            entry.cue = null;
          };
          rec.start();
          entry.recognition = rec;
        } catch {
          // ignore speech recognition unavailability in restricted iframes
        }
      }

      const loop = () => {
        analyser.getByteFrequencyData(data);
        const res = analyzeAudioEnergyDetailed(data, entry.prev, entry.cue);
        entry.prev = res;
        character?.animateFace(res.influences, undefined, res.articulation);
        if (micRef.current) {
          micRef.current.raf = requestAnimationFrame(loop);
        }
      };
      entry.raf = requestAnimationFrame(loop);
      micRef.current = entry;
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

      {/* Live mouth & dentition diagnostic card */}
      {diag && (
        <div className="rounded-md border border-slate-200 bg-slate-50/90 p-2.5 text-[11px] dark:border-slate-700/80 dark:bg-[#14171E]">
          <div className="mb-1.5 flex items-center justify-between font-medium text-slate-700 dark:text-slate-200">
            <span>Diagnostic buccal</span>
            <span className="font-mono-num text-blue-600 dark:text-blue-400">
              {diag.activePhoneme} · {diag.jawAngleDeg.toFixed(1)}°
            </span>
          </div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-slate-600 dark:text-slate-400">
            <div>Ouverture : <span className="font-mono-num text-slate-800 dark:text-slate-200">{diag.lipOpeningMm.toFixed(1)} mm</span></div>
            <div>Langue : <span className="text-slate-800 dark:text-slate-200">{diag.tongueState}</span></div>
            <div>Dents haut : <span className="font-mono-num text-slate-800 dark:text-slate-200">{diag.upperTeethVisiblePct}%</span></div>
            <div>Dents bas : <span className="font-mono-num text-slate-800 dark:text-slate-200">{diag.lowerTeethVisiblePct}%</span></div>
            <div className="col-span-2 truncate">
              Arcade : <span className="text-slate-800 dark:text-slate-200">{DENTITION_LABEL[diag.dentitionStage]} ({diag.toothCountPerArch}×2)</span>
            </div>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5 border-t border-slate-200/80 pt-1.5 dark:border-slate-800">
            <span className={`inline-flex items-center gap-1 ${diag.teethLipClearanceOk ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
              {diag.teethLipClearanceOk ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
              Dents/Lèvres
            </span>
            <span className={`inline-flex items-center gap-1 ${diag.tongueTeethClearanceOk ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
              {diag.tongueTeethClearanceOk ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
              Langue/Dents
            </span>
          </div>
        </div>
      )}

      {/* Sub tabs */}
      <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-1 dark:bg-[#1E222B]">
        {([
          ['face', 'Expressions'],
          ['visemes', 'Visèmes & Voix'],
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
          {/* Quick visual test states */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Tests d’ouverture & expressions
            </div>
            <div className="grid grid-cols-3 gap-1">
              {FRENCH_EXPRESSION_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className={`rounded px-1.5 py-1.5 text-[11px] font-medium transition-colors ${
                    activePreset === p.id
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-[#1E222B] dark:text-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-slate-200 pt-2.5 dark:border-slate-800">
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
                setActivePreset('closed');
                setEyeLookX(0);
                setEyeLookY(0);
                setDiag(character?.getMouthDiagnostics() ?? null);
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
              Phonèmes & visèmes (cliquez pour tester) :
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {ALL_VISEMES.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => triggerViseme(v)}
                  className={`rounded-md py-2 text-sm font-semibold transition-colors ${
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
              Synchronisation labiale française (coarticulation)
            </div>
            <div className="grid grid-cols-2 gap-1">
              {TEST_PHRASES.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => handleRunLipSync(p.text)}
                  className="rounded bg-slate-100 px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-200 dark:bg-[#1E222B] dark:text-slate-300 dark:hover:bg-slate-700"
                >
                  {p.label}
                </button>
              ))}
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
                onClick={() => handleRunLipSync()}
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
            {micActive && speechCueLabel && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Phonème détecté : <span className="font-mono-num font-semibold text-blue-500">{speechCueLabel}</span>
              </div>
            )}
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
