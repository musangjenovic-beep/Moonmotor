import { useEffect, useState, type ChangeEvent } from 'react';
import { Camera, Send, Trash2, Upload } from 'lucide-react';
import type { AnimationName, CharacterSpec, DeepPartial, FacialTargetName, InspectionReport } from '../engine';

interface ProviderStatus {
  id: string;
  label: string;
  configured: boolean;
  defaultModel: string;
  models: string[];
  envVar: string;
}

interface ToolCallEntry {
  id?: string;
  name: string;
  arguments: Record<string, unknown>;
}

interface ChatEntry {
  role: 'user' | 'assistant' | 'error';
  text: string;
  tools?: ToolCallEntry[];
}

interface AiStudioPanelProps {
  currentSpec: CharacterSpec;
  onModifyCharacter: (patch: DeepPartial<CharacterSpec>) => void;
  onSetExpression: (expr: Partial<Record<FacialTargetName, number>>) => void;
  onSetAnimation: (name: AnimationName) => void;
  onInspect: () => InspectionReport | null;
  onCaptureViewport: () => string | null;
}

const EXAMPLE_PROMPTS = [
  'Crée un garçon avec des cheveux afro bouclés, un visage arrondi, de grands yeux marron, un pull gris et un short bleu.',
  'Ajoute des lunettes, une veste en cuir noire et un sourire chaleureux.',
  'Change la coiffure en tresses longues et mets un t-shirt vert olive.',
];

export function AiStudioPanel({
  currentSpec,
  onModifyCharacter,
  onSetExpression,
  onSetAnimation,
  onInspect,
  onCaptureViewport,
}: AiStudioPanelProps) {
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [provider, setProvider] = useState('gemini');
  const [model, setModel] = useState('gemini-helium');
  const [prompt, setPrompt] = useState('');
  const [includeSnapshot, setIncludeSnapshot] = useState(true);
  const [refImage, setRefImage] = useState<{ mimeType: string; data: string; preview: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<ChatEntry[]>([]);

  useEffect(() => {
    fetch('/api/ai/providers')
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data.providers)) {
          setProviders(data.providers);
          const firstReady = data.providers.find((p: ProviderStatus) => p.configured);
          if (firstReady) {
            setProvider(firstReady.id);
            setModel(firstReady.defaultModel);
          }
        }
      })
      .catch(() => {});
  }, []);

  const selectedProvider = providers.find((p) => p.id === provider);

  const handleImagePick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      const base64 = dataUrl.split(',')[1] ?? '';
      setRefImage({ mimeType: file.type, data: base64, preview: dataUrl });
    };
    reader.readAsDataURL(file);
  };

  const runCommand = async (customPrompt?: string) => {
    const text = (customPrompt ?? prompt).trim();
    if (!text || loading) return;

    setLoading(true);
    setHistory((h) => [...h, { role: 'user', text }]);
    if (!customPrompt) setPrompt('');

    try {
      const snapshotDataUrl = includeSnapshot ? onCaptureViewport() : null;
      const snapshotBlock = snapshotDataUrl
        ? { mimeType: 'image/jpeg', data: snapshotDataUrl.split(',')[1] ?? '' }
        : undefined;

      const report = includeSnapshot ? onInspect() : null;

      const resp = await fetch('/api/ai/model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          model,
          prompt: text,
          currentSpec,
          inspectionReport: report
            ? {
                score: report.score,
                proportions: report.proportions,
                visemesCount: report.visemesPresent.length,
                issues: report.issues.filter((i) => i.severity !== 'ok'),
              }
            : undefined,
          referenceImage: refImage ? { mimeType: refImage.mimeType, data: refImage.data } : undefined,
          viewportSnapshot: snapshotBlock,
        }),
      });

      const data = await resp.json();
      if (!resp.ok) {
        setHistory((h) => [...h, { role: 'error', text: data.error || 'Erreur lors de la requête IA.' }]);
        return;
      }

      const calls: ToolCallEntry[] = Array.isArray(data.toolCalls) ? data.toolCalls : [];
      for (const call of calls) {
        if (call.name === 'modifyCharacter' && call.arguments) {
          onModifyCharacter(call.arguments as DeepPartial<CharacterSpec>);
        } else if (call.name === 'setExpression' && call.arguments) {
          onSetExpression(call.arguments as Partial<Record<FacialTargetName, number>>);
        } else if (call.name === 'setAnimation' && typeof call.arguments?.name === 'string') {
          onSetAnimation(call.arguments.name as AnimationName);
        } else if (call.name === 'inspectCharacter') {
          onInspect();
        }
      }

      setHistory((h) => [
        ...h,
        {
          role: 'assistant',
          text: data.message || 'Action exécutée sur le personnage.',
          tools: calls,
        },
      ]);
    } catch (err) {
      setHistory((h) => [
        ...h,
        { role: 'error', text: err instanceof Error ? err.message : 'Connexion serveur impossible.' },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex h-full flex-col gap-3">
      {/* Server-managed provider selection */}
      <div className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-800">
        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
          Fournisseur IA (clés gérées côté serveur)
        </div>
        <select
          value={provider}
          onChange={(e) => {
            const id = e.target.value;
            setProvider(id);
            const found = providers.find((p) => p.id === id);
            if (found) setModel(found.defaultModel);
          }}
          className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-[#1E222B] dark:text-slate-100"
        >
          {providers.length === 0 ? (
            <option value="gemini">Google Gemini (Intégré)</option>
          ) : (
            providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label} {p.configured ? '· Actif' : '· Non configuré'}
              </option>
            ))
          )}
        </select>

        {selectedProvider && (
          <select
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono-num text-[11px] text-slate-700 dark:border-slate-700 dark:bg-[#1E222B] dark:text-slate-300"
          >
            {selectedProvider.models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        )}

        <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          Les clés API restent strictement sur le serveur (variables d’environnement). L’atelier fonctionne pleinement sans IA.
        </p>
      </div>

      {/* Quick prompts */}
      <div className="space-y-1.5">
        <div className="text-[11px] text-slate-500 dark:text-slate-400">Exemples rapides</div>
        <div className="flex flex-col gap-1">
          {EXAMPLE_PROMPTS.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => setPrompt(ex)}
              className="rounded-md bg-slate-100 px-2.5 py-1.5 text-left text-[11px] leading-snug text-slate-600 hover:bg-slate-200 dark:bg-[#1E222B] dark:text-slate-300 dark:hover:bg-slate-700/70"
            >
              {ex}
            </button>
          ))}
        </div>
      </div>

      {/* History */}
      <div className="studio-scroll min-h-[120px] flex-1 space-y-2 overflow-y-auto rounded-md border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-[#12151B]">
        {history.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400 dark:text-slate-500">
            Décrivez une création ou une retouche. L’IA appellera directement les commandes de la bibliothèque sur ce même personnage.
          </div>
        ) : (
          history.map((entry, idx) => (
            <div
              key={idx}
              className={`rounded-md px-2.5 py-2 text-xs leading-relaxed ${
                entry.role === 'user'
                  ? 'bg-blue-600/12 text-slate-800 dark:text-slate-100'
                  : entry.role === 'error'
                  ? 'bg-red-500/12 text-red-700 dark:text-red-300'
                  : 'bg-white text-slate-700 dark:bg-[#1E222B] dark:text-slate-200'
              }`}
            >
              <div className="mb-0.5 text-[10px] font-medium opacity-60">
                {entry.role === 'user' ? 'Vous' : entry.role === 'error' ? 'Erreur' : 'Assistant Moonbloc'}
              </div>
              <div>{entry.text}</div>
              {entry.tools && entry.tools.length > 0 && (
                <div className="mt-1.5 border-t border-slate-200/60 pt-1 font-mono-num text-[10px] text-blue-600 dark:border-slate-700 dark:text-blue-400">
                  Commandes exécutées : {entry.tools.map((t) => t.name).join(', ')}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Reference image & snapshot options */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <label className="flex cursor-pointer items-center gap-1.5 text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={includeSnapshot}
              onChange={(e) => setIncludeSnapshot(e.target.checked)}
              className="accent-blue-600"
            />
            <Camera className="h-3.5 w-3.5" />
            Joindre capture 3D
          </label>

          <label className="flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-blue-600 hover:bg-blue-500/10 dark:text-blue-400">
            <Upload className="h-3.5 w-3.5" />
            Image réf.
            <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleImagePick} />
          </label>
        </div>

        {refImage && (
          <div className="flex items-center justify-between rounded-md bg-slate-100 p-1.5 dark:bg-[#1E222B]">
            <img src={refImage.preview} alt="Référence" className="h-9 w-9 rounded object-cover" />
            <span className="truncate px-2 text-[11px] text-slate-500">Image jointe</span>
            <button
              type="button"
              onClick={() => setRefImage(null)}
              className="rounded p-1 text-slate-500 hover:text-red-500"
              aria-label="Retirer l'image"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="flex gap-2">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                runCommand();
              }
            }}
            rows={2}
            placeholder="Ex. : Change ses cheveux en bouclés et mets un pull gris..."
            className="flex-1 resize-none rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-[#1E222B] dark:text-slate-100"
          />
          <button
            type="button"
            disabled={loading || !prompt.trim()}
            onClick={() => runCommand()}
            className="flex items-center justify-center rounded-md bg-blue-600 px-3 text-white transition-colors hover:bg-blue-500 disabled:opacity-45"
            aria-label="Envoyer"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
        {loading && (
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Analyse et appel des commandes 3D en cours...
          </div>
        )}
      </div>
    </div>
  );
}
