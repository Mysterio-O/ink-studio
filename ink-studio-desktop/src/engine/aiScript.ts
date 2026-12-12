/**
 * AI script generation — OpenAI-compatible chat completions from the browser.
 * Local desktop tool: user supplies their own API key (never persisted to disk by us).
 * `fetchImpl` is injectable for tests.
 */

import { parseScriptPreset, type ParsedScriptLine } from './script';

export type AiProvider = 'openai' | 'anthropic' | 'openai-compatible';

export interface AiScriptRequest {
  topic: string;
  /** Optional episode constraints. */
  targetMinutes?: number;
  clipCount?: number;
  style?: string;
  apiKey: string;
  /** OpenAI-compatible base URL, e.g. https://api.openai.com/v1 */
  baseUrl?: string;
  model?: string;
  provider?: AiProvider;
}

export interface AiScriptResult {
  lines: ParsedScriptLine[];
  rawText: string;
  model: string;
}

export interface FetchLike {
  (url: string, init?: RequestInit): Promise<{
    ok: boolean;
    status: number;
    statusText?: string;
    text(): Promise<string>;
    json(): Promise<unknown>;
  }>;
}

export class AiScriptError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'AiScriptError';
    this.status = status;
  }
}

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-4o-mini';

export function buildScriptPrompt(req: Pick<AiScriptRequest, 'topic' | 'targetMinutes' | 'clipCount' | 'style'>): string {
  const clips = req.clipCount ?? 24;
  const minutes = req.targetMinutes ?? Math.max(1, Math.round(clips * 0.2));
  const style = req.style ?? 'documentary explainer, vivid concrete details, spoken-word voiceover';
  return [
    `You are a senior documentary YouTube scriptwriter.`,
    `Write a ${minutes}-minute ${style} script about: ${req.topic}`,
    ``,
    `OUTPUT FORMAT — one scene per line, no markdown, no commentary:`,
    `[ID | ARCHETYPE | MOTION | TRANSITION | LABEL] narration sentence`,
    ``,
    `Rules:`,
    `- Exactly ${clips} lines.`,
    `- ID alternates IMG-001, IMG-002... and every 4th–5th scene is VID-001, VID-002... (hybrid AI video).`,
    `- ARCHETYPE is one of: SCENE, MAP, DIAGRAM, SPLIT, PAIR-A, PAIR-B, PAIR-C, VID-HOOK, VID-ACTION, VID-DATA, VID-PIVOT.`,
    `- MOTION is one of: zoom-in, zoom-out, pan-right, pan-left, static-pop.`,
    `- TRANSITION is one of: dissolve, whip, pop, dip-black, cut.`,
    `- LABEL is a short 2–5 word on-screen title (ALL CAPS preferred).`,
    `- Narration is 1–2 spoken sentences per line, concrete and hooky.`,
    `- Open with a hook, end with a payoff. No stage directions.`,
  ].join('\n');
}

/** Pull `[...]` preset lines out of a model response (tolerates chat noise). */
export function extractScriptFromAiResponse(text: string): ParsedScriptLine[] {
  const raw = text || '';
  // Prefer fenced blocks if present
  const fence = raw.match(/```(?:text|plaintext)?\n([\s\S]*?)```/i);
  const body = fence ? fence[1] : raw;
  const hasHeader = /^\s*\[[^\]]+\]/m.test(body);
  const plainLines = body
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  // Reject short prose apologies ("sorry, no script") — require headers or a real multi-line draft
  if (!hasHeader && plainLines.length < 3) return [];
  return parseScriptPreset(body);
}

function normalizeBaseUrl(baseUrl?: string): string {
  const raw = (baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
  return raw.endsWith('/v1') ? raw : `${raw}/v1`;
}

/**
 * Call an OpenAI-compatible chat completions endpoint and parse preset lines.
 * Works with OpenAI, OpenRouter, Groq, local Ollama/LM Studio, etc.
 */
export async function generateScript(
  req: AiScriptRequest,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
): Promise<AiScriptResult> {
  if (!req.apiKey?.trim()) {
    throw new AiScriptError('API key is required for AI script generation');
  }
  if (!req.topic?.trim()) {
    throw new AiScriptError('Topic is required for AI script generation');
  }

  const baseUrl = normalizeBaseUrl(req.baseUrl);
  const model = req.model || DEFAULT_MODEL;
  const prompt = buildScriptPrompt(req);

  const res = await fetchImpl(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${req.apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.7,
      messages: [
        {
          role: 'system',
          content: 'You output only valid Ink Explainer Studio script preset lines.',
        },
        { role: 'user', content: prompt },
      ],
    }),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new AiScriptError(
      `AI request failed (${res.status}): ${detail.slice(0, 200) || res.statusText || 'unknown'}`,
      res.status,
    );
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    model?: string;
  };
  const content = json.choices?.[0]?.message?.content ?? '';
  const lines = extractScriptFromAiResponse(content);
  if (lines.length === 0) {
    throw new AiScriptError('AI response contained no parseable script lines');
  }

  return { lines, rawText: content, model: json.model || model };
}

/** Persist API key in localStorage (optional convenience; clear with clearAiApiKey). */
const AI_KEY_STORAGE = 'ink-studio:ai-api-key';
const AI_BASE_STORAGE = 'ink-studio:ai-base-url';
const AI_MODEL_STORAGE = 'ink-studio:ai-model';

export function saveAiCredentials(input: { apiKey?: string; baseUrl?: string; model?: string }): void {
  if (typeof localStorage === 'undefined') return;
  if (input.apiKey !== undefined) localStorage.setItem(AI_KEY_STORAGE, input.apiKey);
  if (input.baseUrl !== undefined) localStorage.setItem(AI_BASE_STORAGE, input.baseUrl);
  if (input.model !== undefined) localStorage.setItem(AI_MODEL_STORAGE, input.model);
}

export function loadAiCredentials(): { apiKey: string; baseUrl: string; model: string } {
  if (typeof localStorage === 'undefined') return { apiKey: '', baseUrl: '', model: '' };
  return {
    apiKey: localStorage.getItem(AI_KEY_STORAGE) || '',
    baseUrl: localStorage.getItem(AI_BASE_STORAGE) || '',
    model: localStorage.getItem(AI_MODEL_STORAGE) || '',
  };
}

export function clearAiCredentials(): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem(AI_KEY_STORAGE);
  localStorage.removeItem(AI_BASE_STORAGE);
  localStorage.removeItem(AI_MODEL_STORAGE);
}
