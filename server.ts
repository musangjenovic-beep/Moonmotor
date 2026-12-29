/**
 * Moonbloc 3D Engine Studio — Secure Express + Vite Server
 * Keeps all AI API keys strictly server-side (process.env).
 * Uses @google/genai Interactions API (gemini-helium) with real function calling
 * and multimodal support (reference images + 3D viewport inspection snapshots).
 */

import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { GoogleGenAI } from '@google/genai';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MAX_PROMPT_LEN = 2000;
const MAX_IMAGE_BASE64_LEN = 4_500_000; // ~3.3 MB image cap
const ALLOWED_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

interface ProviderInfo {
  id: 'gemini' | 'openai' | 'anthropic' | 'mistral';
  label: string;
  configured: boolean;
  defaultModel: string;
  models: string[];
  envVar: string;
}

function getProviderList(): ProviderInfo[] {
  return [
    {
      id: 'gemini',
      label: 'Google Gemini (Intégré)',
      configured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0),
      defaultModel: 'gemini-helium',
      models: ['gemini-helium', 'gemini-3.5-flash-lite'],
      envVar: 'GEMINI_API_KEY',
    },
    {
      id: 'openai',
      label: 'OpenAI (Serveur)',
      configured: Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY.trim().length > 0),
      defaultModel: 'gpt-4o-mini',
      models: ['gpt-4o-mini', 'gpt-4o'],
      envVar: 'OPENAI_API_KEY',
    },
    {
      id: 'anthropic',
      label: 'Anthropic Claude (Serveur)',
      configured: Boolean(process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_API_KEY.trim().length > 0),
      defaultModel: 'claude-3-5-sonnet-latest',
      models: ['claude-3-5-sonnet-latest'],
      envVar: 'ANTHROPIC_API_KEY',
    },
    {
      id: 'mistral',
      label: 'Mistral AI (Serveur)',
      configured: Boolean(process.env.MISTRAL_API_KEY && process.env.MISTRAL_API_KEY.trim().length > 0),
      defaultModel: 'mistral-small-latest',
      models: ['mistral-small-latest'],
      envVar: 'MISTRAL_API_KEY',
    },
  ];
}

// Mirror of MoonblocEngine.getCommandSchemas() for server-side tool declarations
const ENGINE_TOOLS = [
  {
    type: 'function' as const,
    name: 'modifyCharacter',
    description:
      'Modifie de façon non destructive le personnage 3D actif (tête, yeux, nez, bouche, cheveux, morphologie, vêtements, chaussures, accessoires).',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Nom du personnage.' },
        archetype: { type: 'string', enum: ['human', 'youth', 'stylized', 'fantastic'] },
        head: {
          type: 'object',
          properties: {
            skullShape: { type: 'string', enum: ['oval', 'round', 'square', 'long', 'heart'] },
            width: { type: 'number', description: '0.85 à 1.2' },
            height: { type: 'number', description: '0.85 à 1.2' },
            depth: { type: 'number', description: '0.85 à 1.2' },
            jawWidth: { type: 'number', description: '0.75 à 1.25' },
            chinLength: { type: 'number', description: '0.75 à 1.25' },
            cheekboneFullness: { type: 'number', description: '0 à 1' },
            earSize: { type: 'number', description: '0.7 à 1.4' },
          },
        },
        eyes: {
          type: 'object',
          properties: {
            size: { type: 'number', description: '0.7 à 1.4' },
            shape: { type: 'string', enum: ['almond', 'round', 'wide', 'hooded', 'narrow'] },
            color: { type: 'string', description: 'Couleur hexadécimale iris (#rrggbb).' },
            spacing: { type: 'number', description: '0.8 à 1.25' },
            browThickness: { type: 'number', description: '0.6 à 1.6' },
            browArch: { type: 'number', description: '0 à 1' },
            browColor: { type: 'string', description: 'Couleur hexadécimale sourcils.' },
          },
        },
        nose: {
          type: 'object',
          properties: {
            shape: { type: 'string', enum: ['straight', 'button', 'broad', 'aquiline', 'upturned'] },
            width: { type: 'number', description: '0.7 à 1.4' },
            length: { type: 'number', description: '0.75 à 1.3' },
            bridgeHeight: { type: 'number', description: '0.6 à 1.4' },
          },
        },
        mouth: {
          type: 'object',
          properties: {
            shape: { type: 'string', enum: ['neutral', 'full', 'thin', 'wide', 'cupid'] },
            width: { type: 'number', description: '0.75 à 1.3' },
            lipThickness: { type: 'number', description: '0.6 à 1.6' },
            lipColor: { type: 'string', description: 'Couleur hexadécimale lèvres.' },
          },
        },
        hair: {
          type: 'object',
          properties: {
            style: {
              type: 'string',
              enum: ['none', 'short_straight', 'wavy', 'bangs', 'messy', 'long_straight', 'curly', 'afro', 'braids', 'dreadlocks'],
            },
            length: { type: 'number', description: '0.4 à 1.5' },
            density: { type: 'number', description: '0.4 à 1.3' },
            volume: { type: 'number', description: '0.7 à 1.5' },
            curlSize: { type: 'number', description: '0.5 à 1.6' },
            color: { type: 'string', description: 'Couleur hexadécimale cheveux.' },
            secondaryColor: { type: 'string', description: 'Couleur hexadécimale des reflets ou pointes.' },
          },
        },
        body: {
          type: 'object',
          properties: {
            gender: { type: 'string', enum: ['male', 'female', 'neutral'], description: 'Dimorphisme anatomique homme/femme.' },
            age: { type: 'number', description: 'Âge exact en années (0.25 à 95).' },
            ageGroup: {
              type: 'string',
              enum: ['infant', 'baby', 'toddler', 'child', 'preteen', 'teen', 'young_adult', 'adult', 'elder'],
              description: 'Tranche d’âge pilotant proportions, peau et posture.',
            },
            height: { type: 'number', description: 'Taille en mètres (0.65 à 2.05).' },
            build: { type: 'string', enum: ['slim', 'average', 'athletic', 'curvy', 'broad'] },
            shoulderWidth: { type: 'number', description: '0.8 à 1.25' },
            hipWidth: { type: 'number', description: '0.8 à 1.3' },
            headScale: { type: 'number', description: '0.8 à 1.35 (laisser 1.0 pour que l’âge calcule le ratio).' },
            skinColor: { type: 'string', description: 'Couleur hexadécimale peau.' },
          },
        },
        clothing: {
          type: 'object',
          properties: {
            top: {
              type: 'object',
              properties: {
                style: { type: 'string', enum: ['none', 'tshirt', 'sweater', 'jacket'] },
                color: { type: 'string' },
                secondaryColor: { type: 'string' },
                material: { type: 'string', enum: ['fabric', 'knit', 'denim', 'leather', 'plastic'] },
                sleeveLength: { type: 'number' },
              },
            },
            bottom: {
              type: 'object',
              properties: {
                style: { type: 'string', enum: ['none', 'pants', 'shorts'] },
                color: { type: 'string' },
                material: { type: 'string', enum: ['fabric', 'knit', 'denim', 'leather'] },
                length: { type: 'number' },
              },
            },
            shoes: {
              type: 'object',
              properties: {
                style: { type: 'string', enum: ['none', 'sneakers', 'boots', 'loafers'] },
                color: { type: 'string' },
                soleColor: { type: 'string' },
              },
            },
            accessories: {
              type: 'array',
              items: { type: 'string', enum: ['glasses', 'cap', 'necklace'] },
            },
            accessoryColor: { type: 'string' },
          },
        },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'setExpression',
    description: 'Applique une expression faciale ou ouverture de bouche/mâchoire (0 à 1).',
    parameters: {
      type: 'object',
      properties: {
        jawOpen: { type: 'number' },
        mouthOpen: { type: 'number' },
        mouthSmile: { type: 'number' },
        mouthFrown: { type: 'number' },
        mouthPucker: { type: 'number' },
        browUp: { type: 'number' },
        browFurrow: { type: 'number' },
        eyeBlinkLeft: { type: 'number' },
        eyeBlinkRight: { type: 'number' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'setAnimation',
    description: 'Active une animation corporelle du squelette.',
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          enum: ['idle', 'walk', 'run', 'wave', 'talk', 'head_turn', 'interact', 'sit'],
        },
      },
      required: ['name'],
    },
  },
  {
    type: 'function' as const,
    name: 'inspectCharacter',
    description: 'Demande une inspection technique qualité du modèle 3D actif.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
];

const SYSTEM_INSTRUCTION = `Tu es l'assistant de modélisation 3D intégré à Moonbloc 3D Engine.
Tu pilotes directement le personnage 3D actif via les outils mis à ta disposition (modifyCharacter, setExpression, setAnimation, inspectCharacter).
Règles strictes :
1. Quand l'utilisateur décrit un personnage ou demande une modification, appelle réellement modifyCharacter avec uniquement les propriétés pertinentes en JSON valide (couleurs hexadécimales #rrggbb).
2. Respecte les bornes numériques des paramètres.
3. Si une capture 3D (snapshot) ou un rapport d'inspection est fourni, examine-le visuellement et corrige les incohérences éventuelles (proportions, coiffure, couleurs, contraste vêtements/peau).
4. Si la demande concerne un nourrisson, bébé, bambin, enfant, adolescent ou senior, règle body.age, body.ageGroup et body.height adapté (ex: ~0.68–0.82 pour bébé, ~1.22 pour enfant, ~1.71 pour senior), tout en gardant body.headScale à 1.0 car le moteur calcule automatiquement le ratio tête/corps. Règle aussi body.gender ("male", "female" ou "neutral").
5. Réponds en français de façon concise et claire après tes appels d'outils.`;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim().length === 0) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function validateImageBlock(
  img: unknown
): { mime_type: string; data: string } | null {
  if (!img || typeof img !== 'object') return null;
  const raw = img as { mimeType?: string; data?: string };
  if (typeof raw.mimeType !== 'string' || typeof raw.data !== 'string') return null;
  if (!ALLOWED_MIMES.has(raw.mimeType)) return null;
  const clean = raw.data.replace(/^data:image\/[a-z]+;base64,/, '').trim();
  if (clean.length === 0 || clean.length > MAX_IMAGE_BASE64_LEN) return null;
  if (!/^[A-Za-z0-9+/=]+$/.test(clean)) return null;
  return { mime_type: raw.mimeType, data: clean };
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  app.get('/api/ai/providers', (_req: Request, res: Response) => {
    res.json({ providers: getProviderList() });
  });

  app.post('/api/ai/model', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        provider?: string;
        model?: string;
        prompt?: string;
        currentSpec?: unknown;
        inspectionReport?: unknown;
        referenceImage?: unknown;
        viewportSnapshot?: unknown;
      };

      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt || prompt.length > MAX_PROMPT_LEN) {
        res.status(400).json({ error: 'Instruction textuelle vide ou trop longue.' });
        return;
      }

      const provider = body.provider ?? 'gemini';
      if (provider !== 'gemini') {
        const list = getProviderList();
        const found = list.find((p) => p.id === provider);
        if (!found || !found.configured) {
          res.status(400).json({
            error: `Le fournisseur ${provider} n’est pas configuré dans les variables d’environnement du serveur (${found?.envVar ?? 'API_KEY'}).`,
          });
          return;
        }
        // Generic OpenAI-compatible path only if configured server-side
        res.status(501).json({
          error: `L’adaptateur serveur ${provider} est déclaré mais seul Gemini est activé dans cet environnement. Utilisez Gemini ou configurez l’adaptateur.`,
        });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'La clé serveur GEMINI_API_KEY n’est pas disponible. Vérifiez Settings > Secrets.',
        });
        return;
      }

      const allowedModels = new Set(['gemini-helium', 'gemini-3.5-flash-lite']);
      const model = typeof body.model === 'string' && allowedModels.has(body.model)
        ? body.model
        : 'gemini-helium';

      const inputBlocks: Array<
        | { type: 'text'; text: string }
        | { type: 'image'; mime_type: string; data: string }
      > = [];

      const refImg = validateImageBlock(body.referenceImage);
      if (refImg) {
        inputBlocks.push({
          type: 'image',
          mime_type: refImg.mime_type,
          data: refImg.data,
        });
        inputBlocks.push({
          type: 'text',
          text: 'Image de référence fournie par l’utilisateur :',
        });
      }

      const snapImg = validateImageBlock(body.viewportSnapshot);
      if (snapImg) {
        inputBlocks.push({
          type: 'image',
          mime_type: snapImg.mime_type,
          data: snapImg.data,
        });
        inputBlocks.push({
          type: 'text',
          text: 'Capture actuelle du viewport 3D (pour inspection visuelle et correction) :',
        });
      }

      const contextParts: string[] = [];
      if (body.currentSpec && typeof body.currentSpec === 'object') {
        contextParts.push(`État actuel du personnage (JSON) :\n${JSON.stringify(body.currentSpec)}`);
      }
      if (body.inspectionReport && typeof body.inspectionReport === 'object') {
        contextParts.push(`Rapport d'inspection technique :\n${JSON.stringify(body.inspectionReport)}`);
      }
      contextParts.push(`Demande utilisateur : ${prompt}`);

      inputBlocks.push({
        type: 'text',
        text: contextParts.join('\n\n'),
      });

      const interaction = await ai.interactions.create({
        model,
        input: inputBlocks,
        system_instruction: SYSTEM_INSTRUCTION,
        tools: ENGINE_TOOLS,
        store: false,
      });

      const steps = interaction.steps ?? [];
      const toolCalls = steps
        .filter((s): s is Extract<typeof s, { type: 'function_call' }> => s.type === 'function_call')
        .map((c) => ({
          id: c.id,
          name: c.name,
          arguments: c.arguments ?? {},
        }));

      res.json({
        provider: 'gemini',
        model,
        message:
          interaction.output_text?.trim() ||
          (toolCalls.length > 0
            ? `Modifications appliquées (${toolCalls.map((t) => t.name).join(', ')}).`
            : 'Aucune modification détectée.'),
        toolCalls,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur serveur IA inconnue';
      console.error('[/api/ai/model] error:', msg);
      res.status(502).json({ error: msg });
    }
  });

  // Mount Vite dev server in development or static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Moonbloc 3D Engine server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
