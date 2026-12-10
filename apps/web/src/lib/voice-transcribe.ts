import { getCatalogIndex } from './catalog-store';
import { logEvent } from './logger';

export const DEFAULT_VOICE_MODEL_CHAIN = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
] as const;

export const DEFAULT_VOICE_AI_DAILY_CAP = 2_000;
export const MAX_VOICE_AUDIO_BYTES = 260 * 1024;
export const MIN_VOICE_AUDIO_BYTES = 512;
const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';
const GEMINI_API_REVISION = '2026-05-20';
const REQUEST_TIMEOUT_MS = 10_000;
const DOMAIN_HINTS_TTL_MS = 30 * 60 * 1000;
const SPEND_CAP_COOLDOWN_MS = 5 * 60 * 1000;
const RATE_LIMIT_COOLDOWN_MS = 45 * 1000;

export const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
  'audio/wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/aac',
  'audio/m4a',
  'audio/flac',
]);

const FALLBACK_DOMAIN_HINTS: { deities: string[]; ragas: string[] } = {
  deities: [
    'Sai',
    'Ganesha',
    'Shiva',
    'Rama',
    'Krishna',
    'Devi',
    'Subrahmanya',
    'Hanuman',
    'Guru',
    'Vishnu',
    'Sarva Dharma',
  ],
  ragas: [
    'Charukesi',
    'Mohanam',
    'Kalyani',
    'Shankarabharanam',
    'Bhairavi',
    'Sindhubhairavi',
    'Hamsadhwani',
    'Kambhoji',
    'Kharaharapriya',
    'Abhogi',
    'Kapi',
    'Bhoopali',
    'Yaman',
    'Darbari Kanada',
    'Madhyamavati',
    'Sivaranjani',
    'Hindolam',
    'Bilawal',
    'Keeravani',
    'Todi',
  ],
};

let cachedDomainHints: {
  expiresAt: number;
  hints: { deities: string[]; ragas: string[] };
} | null = null;

let dailyCapState: { dayKey: string; count: number } | null = null;
let upstreamCooldownState: {
  untilMs: number;
  code: 'quota_exceeded' | 'upstream_unavailable';
  reason: string;
} | null = null;

export function resetVoiceUpstreamCooldownForTests(): void {
  upstreamCooldownState = null;
}

export function resetVoiceDailyCapForTests(): void {
  dailyCapState = null;
  upstreamCooldownState = null;
}

function classifyUpstreamQuotaError(
  status: number,
  detail?: string,
): { isQuota: boolean; cooldownMs: number; reason: string } | null {
  if (status !== 429) return null;
  const text = (detail || '').toLowerCase();
  if (
    text.includes('spending cap') ||
    text.includes('spend cap') ||
    text.includes('billing') ||
    text.includes('quota')
  ) {
    return {
      isQuota: true,
      cooldownMs: SPEND_CAP_COOLDOWN_MS,
      reason: 'Indic AI voice is temporarily paused (API spend cap reached).',
    };
  }
  return {
    isQuota: true,
    cooldownMs: RATE_LIMIT_COOLDOWN_MS,
    reason: 'Indic AI voice is temporarily busy. Using Browser Voice.',
  };
}

export function getVoiceAiAvailability(nowMs = Date.now()): {
  available: boolean;
  code?: 'missing_api_key' | 'daily_cap_reached' | 'quota_exceeded' | 'upstream_unavailable';
  retryAfterSec?: number;
  reason?: string;
} {
  const apiKey = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) {
    return {
      available: false,
      code: 'missing_api_key',
      reason: 'Indic AI voice recognition is not configured on this server.',
    };
  }

  const rawEnv = process.env.VOICE_AI_DAILY_CAP;
  const parsedEnv =
    rawEnv !== undefined && rawEnv.trim() !== '' ? Number.parseInt(rawEnv.trim(), 10) : NaN;
  const cap = Number.isFinite(parsedEnv) ? Math.max(0, parsedEnv) : DEFAULT_VOICE_AI_DAILY_CAP;
  const dayKey = new Date(nowMs).toISOString().slice(0, 10);
  if (cap === 0 || (dailyCapState && dailyCapState.dayKey === dayKey && dailyCapState.count >= cap)) {
    return {
      available: false,
      code: 'daily_cap_reached',
      retryAfterSec: 300,
      reason: 'Daily Indic AI voice limit reached. Using Browser Voice.',
    };
  }

  if (upstreamCooldownState && upstreamCooldownState.untilMs > nowMs) {
    return {
      available: false,
      code: upstreamCooldownState.code,
      retryAfterSec: Math.max(1, Math.ceil((upstreamCooldownState.untilMs - nowMs) / 1000)),
      reason: upstreamCooldownState.reason,
    };
  }

  return { available: true };
}

export function checkAndIncrementVoiceDailyCap(
  capOverride?: number,
  now = new Date(),
): { allowed: boolean; count: number; cap: number } {
  const rawEnv = process.env.VOICE_AI_DAILY_CAP;
  const parsedEnv =
    rawEnv !== undefined && rawEnv.trim() !== '' ? Number.parseInt(rawEnv.trim(), 10) : NaN;
  const cap =
    typeof capOverride === 'number' && Number.isFinite(capOverride)
      ? Math.max(0, Math.floor(capOverride))
      : Number.isFinite(parsedEnv)
        ? Math.max(0, parsedEnv)
        : DEFAULT_VOICE_AI_DAILY_CAP;

  if (cap === 0) {
    return { allowed: false, count: 0, cap: 0 };
  }

  const dayKey = now.toISOString().slice(0, 10);
  if (!dailyCapState || dailyCapState.dayKey !== dayKey) {
    dailyCapState = { dayKey, count: 0 };
  }
  if (dailyCapState.count >= cap) {
    return { allowed: false, count: dailyCapState.count, cap };
  }
  dailyCapState.count += 1;
  return { allowed: true, count: dailyCapState.count, cap };
}

/**
 * Strips codec parameters (e.g. `audio/webm;codecs=opus` -> `audio/webm`) and validates
 * against supported Gemini audio MIME types.
 */
export function normalizeAudioMimeType(raw: string): string | null {
  const base = String(raw || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (!base) return null;
  const mapped =
    base === 'audio/x-m4a'
      ? 'audio/m4a'
      : base === 'audio/x-wav' || base === 'audio/wave'
        ? 'audio/wav'
        : base;
  return ALLOWED_AUDIO_MIME_TYPES.has(mapped) ? mapped : null;
}

/**
 * Builds the model fallback chain, placing `GEMINI_VOICE_MODEL` (or override) first,
 * followed by `DEFAULT_VOICE_MODEL_CHAIN`, deduplicated cleanly.
 */
export function resolveVoiceModelChain(override?: string): string[] {
  const primary = (override ?? process.env.GEMINI_VOICE_MODEL ?? '').trim();
  const raw = primary ? [primary, ...DEFAULT_VOICE_MODEL_CHAIN] : [...DEFAULT_VOICE_MODEL_CHAIN];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of raw) {
    const clean = m.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

async function getVoiceDomainPromptHints(): Promise<{ deities: string[]; ragas: string[] }> {
  const now = Date.now();
  if (cachedDomainHints && cachedDomainHints.expiresAt > now) {
    return cachedDomainHints.hints;
  }

  try {
    const catalog = await getCatalogIndex();
    const deityCounts = new Map<string, number>();
    const ragaCounts = new Map<string, number>();

    for (const entry of catalog.entries) {
      const deity = entry.deity?.trim();
      if (deity) {
        deityCounts.set(deity, (deityCounts.get(deity) ?? 0) + 1);
      }
      const raga = entry.ragaName?.trim();
      if (raga && raga.toLowerCase() !== 'unspecified') {
        ragaCounts.set(raga, (ragaCounts.get(raga) ?? 0) + 1);
      }
    }

    const deities = Array.from(deityCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([name]) => name);
    const ragas = Array.from(ragaCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 80)
      .map(([name]) => name);

    const hints = {
      deities: deities.length > 0 ? deities : FALLBACK_DOMAIN_HINTS.deities,
      ragas: ragas.length > 0 ? ragas : FALLBACK_DOMAIN_HINTS.ragas,
    };
    cachedDomainHints = { expiresAt: now + DOMAIN_HINTS_TTL_MS, hints };
    return hints;
  } catch {
    return FALLBACK_DOMAIN_HINTS;
  }
}

function buildVoiceTranscribePrompt(
  hints: { deities: string[]; ragas: string[] },
  langHint?: string,
): string {
  const cleanLangHint = langHint?.trim();
  const langLine = cleanLangHint ? `Speaker locale hint: ${cleanLangHint}.\n` : '';
  return (
    'You are an expert speech recognizer for a Sathya Sai Baba devotional bhajan catalog (bhaJamISai).\n' +
    'Listen carefully to this short voice command (which may mix English commands with Sanskrit, Hindi, Telugu, Tamil, Kannada, Malayalam, Marathi, Nepali, Gujarati, Bengali, Punjabi, or Japanese devotional words).\n' +
    langLine +
    `Known deities: ${hints.deities.join(', ')}.\n` +
    `Known ragas: ${hints.ragas.join(', ')}.\n\n` +
    'Rules:\n' +
    '1. Return ONLY valid JSON with exact keys: {"transcript":"...","alternates":["..."]}\n' +
    '2. Write `transcript` in clean Romanized text (ASCII letters), preserving English command words accurately (e.g. "Play all Charukesi songs", "Fast Ganesha bhajans", "Manasa Bhajare Guru Charanam", "Switch to Telugu", "Open projector").\n' +
    '3. Keep Indic names, deity names, raga names, and bhajan lyric phrases intact in natural Romanized spelling (never translate Sanskrit/Indic bhajan words into English words).\n' +
    '4. If unsure between two spellings, put the second spelling in `alternates` (max 3 entries).\n' +
    '5. If no speech or only silence/noise is audible, return {"transcript":"","alternates":[]}.'
  );
}

function extractInteractionOutputText(body: unknown): string {
  if (!body || typeof body !== 'object') return '';
  const rec = body as Record<string, unknown>;
  if (typeof rec.output_text === 'string' && rec.output_text.trim()) {
    return rec.output_text;
  }
  const steps = Array.isArray(rec.steps) ? rec.steps : [];
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (!step || typeof step !== 'object') continue;
    const s = step as Record<string, unknown>;
    if (s.type !== 'model_output') continue;
    const content = Array.isArray(s.content) ? s.content : [];
    const texts = content
      .map((part) => {
        if (!part || typeof part !== 'object') return '';
        const p = part as Record<string, unknown>;
        return typeof p.text === 'string' ? p.text : '';
      })
      .filter(Boolean);
    if (texts.length > 0) {
      return texts.join('\n');
    }
  }
  return '';
}

/**
 * Parses Gemini output text into `{ transcript, alternates }`, tolerating markdown fences
 * or concise plain-text responses if the model omitted JSON braces.
 */
export function parseVoiceTranscribeJson(rawText: string): {
  transcript: string;
  alternates: string[];
} {
  let cleaned = String(rawText || '').trim();
  if (!cleaned) return { transcript: '', alternates: [] };

  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }

  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1)) as {
        transcript?: unknown;
        alternates?: unknown;
      };
      const transcript =
        typeof parsed?.transcript === 'string'
          ? parsed.transcript.replace(/\s+/g, ' ').trim()
          : '';
      const alternates = Array.isArray(parsed?.alternates)
        ? parsed.alternates
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.replace(/\s+/g, ' ').trim())
            .filter((item) => item.length > 0 && item.toLowerCase() !== transcript.toLowerCase())
            .slice(0, 3)
        : [];
      return { transcript, alternates };
    } catch {
      // fall through to plain text check
    }
  }

  // Concise single-line plain fallback if model did not wrap JSON
  const singleLine = cleaned.replace(/^["'`]+|["'`]+$/g, '').replace(/\s+/g, ' ').trim();
  if (singleLine.length > 0 && singleLine.length <= 160 && !singleLine.startsWith('{')) {
    return { transcript: singleLine, alternates: [] };
  }
  return { transcript: '', alternates: [] };
}

export type VoiceTranscribeResult =
  | {
      ok: true;
      transcript: string;
      alternates: string[];
      modelUsed: string;
    }
  | {
      ok: false;
      fallbackToBrowser: boolean;
      code:
        | 'invalid_audio'
        | 'missing_api_key'
        | 'daily_cap_reached'
        | 'quota_exceeded'
        | 'upstream_unavailable';
      error: string;
      retryAfterSec?: number;
    };

function resolveVoiceGenerationConfig(
  model: string,
  includeThinkingLevel: boolean,
): Record<string, unknown> {
  const isFlashLite = model.toLowerCase().includes('flash-lite');
  const config: Record<string, unknown> = {
    max_output_tokens: isFlashLite ? 200 : 512,
  };
  if (includeThinkingLevel) {
    config.thinking_level = isFlashLite ? 'minimal' : 'low';
  }
  return config;
}

async function callGeminiVoiceInteraction(params: {
  fetchFn: typeof fetch;
  apiKey: string;
  model: string;
  audioBase64: string;
  mimeType: string;
  prompt: string;
  includeThinkingLevel: boolean;
  timeoutMs: number;
}): Promise<{ ok: true; body: unknown } | { ok: false; status: number; detail?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);

  const generationConfig = resolveVoiceGenerationConfig(
    params.model,
    params.includeThinkingLevel,
  );

  try {
    const res = await params.fetchFn(GEMINI_INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': params.apiKey,
        'Api-Revision': GEMINI_API_REVISION,
      },
      body: JSON.stringify({
        model: params.model,
        store: false,
        input: [
          {
            type: 'user_input',
            content: [
              {
                type: 'audio',
                data: params.audioBase64,
                mime_type: params.mimeType,
              },
              {
                type: 'text',
                text: params.prompt,
              },
            ],
          },
        ],
        generation_config: generationConfig,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      let detail = '';
      try {
        detail = (await res.text()).replace(/\s+/g, ' ').trim().slice(0, 240);
      } catch {
        detail = '';
      }
      return { ok: false, status: res.status, detail };
    }
    const body = (await res.json()) as unknown;
    return { ok: true, body };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      detail: err instanceof Error ? err.message.slice(0, 240) : '',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function transcribeVoiceAudio(params: {
  audioBase64: string;
  mimeType: string;
  langHint?: string;
  apiKey?: string;
  modelOverride?: string;
  dailyCap?: number;
  fetchImpl?: typeof fetch;
  domainHints?: { deities: string[]; ragas: string[] };
}): Promise<VoiceTranscribeResult> {
  const cleanMime = normalizeAudioMimeType(params.mimeType);
  if (!cleanMime) {
    return {
      ok: false,
      fallbackToBrowser: false,
      code: 'invalid_audio',
      error: 'Unsupported audio format for voice recognition.',
    };
  }

  const base64Clean = String(params.audioBase64 || '')
    .replace(/^data:[^;]+;base64,/i, '')
    .replace(/\s+/g, '');
  if (!base64Clean || !/^[A-Za-z0-9+/=]+$/.test(base64Clean)) {
    return {
      ok: false,
      fallbackToBrowser: false,
      code: 'invalid_audio',
      error: 'Invalid audio payload.',
    };
  }

  const decodedBytes = Buffer.from(base64Clean, 'base64').byteLength;
  if (decodedBytes < MIN_VOICE_AUDIO_BYTES || decodedBytes > MAX_VOICE_AUDIO_BYTES) {
    return {
      ok: false,
      fallbackToBrowser: false,
      code: 'invalid_audio',
      error:
        decodedBytes > MAX_VOICE_AUDIO_BYTES
          ? 'Voice clip is too long. Please keep commands under 8 seconds.'
          : 'Voice clip was too short or empty. Please try speaking again.',
    };
  }

  const apiKey = (params.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) {
    return {
      ok: false,
      fallbackToBrowser: true,
      code: 'missing_api_key',
      error: 'Indic AI voice recognition is not configured on this server.',
    };
  }

  const nowMs = Date.now();
  if (upstreamCooldownState && upstreamCooldownState.untilMs > nowMs) {
    return {
      ok: false,
      fallbackToBrowser: true,
      code: upstreamCooldownState.code,
      retryAfterSec: Math.max(1, Math.ceil((upstreamCooldownState.untilMs - nowMs) / 1000)),
      error: upstreamCooldownState.reason,
    };
  }

  const capCheck = checkAndIncrementVoiceDailyCap(params.dailyCap);
  if (!capCheck.allowed) {
    return {
      ok: false,
      fallbackToBrowser: true,
      code: 'daily_cap_reached',
      retryAfterSec: 300,
      error: 'Daily Indic AI voice limit reached. Switching to browser voice recognition.',
    };
  }

  const hints = params.domainHints ?? (await getVoiceDomainPromptHints());
  const prompt = buildVoiceTranscribePrompt(hints, params.langHint);
  const fetchFn = params.fetchImpl ?? fetch;
  const models = resolveVoiceModelChain(params.modelOverride);

  for (const model of models) {
    let attempt = await callGeminiVoiceInteraction({
      fetchFn,
      apiKey,
      model,
      audioBase64: base64Clean,
      mimeType: cleanMime,
      prompt,
      includeThinkingLevel: true,
      timeoutMs: REQUEST_TIMEOUT_MS,
    });

    if (!attempt.ok && attempt.status === 400) {
      attempt = await callGeminiVoiceInteraction({
        fetchFn,
        apiKey,
        model,
        audioBase64: base64Clean,
        mimeType: cleanMime,
        prompt,
        includeThinkingLevel: false,
        timeoutMs: REQUEST_TIMEOUT_MS,
      });
    }

    if (!attempt.ok) {
      const quotaInfo = classifyUpstreamQuotaError(attempt.status, attempt.detail);
      logEvent('warn', {
        route: 'voice-transcribe',
        errCode: quotaInfo ? 'gemini_quota_429' : `gemini_http_${attempt.status}`,
        httpStatus: attempt.status,
        message: `Voice transcription failed on model=${model} (status=${attempt.status})${
          attempt.detail ? `: ${attempt.detail}` : ''
        }`,
      });
      if (quotaInfo) {
        const retryAfterSec = Math.ceil(quotaInfo.cooldownMs / 1000);
        upstreamCooldownState = {
          untilMs: Date.now() + quotaInfo.cooldownMs,
          code: 'quota_exceeded',
          reason: quotaInfo.reason,
        };
        return {
          ok: false,
          fallbackToBrowser: true,
          code: 'quota_exceeded',
          retryAfterSec,
          error: quotaInfo.reason,
        };
      }
      continue;
    }

    upstreamCooldownState = null;
    const rawText = extractInteractionOutputText(attempt.body);
    const parsed = parseVoiceTranscribeJson(rawText);
    return {
      ok: true,
      transcript: parsed.transcript,
      alternates: parsed.alternates,
      modelUsed: model,
    };
  }

  return {
    ok: false,
    fallbackToBrowser: true,
    code: 'upstream_unavailable',
    retryAfterSec: 60,
    error: 'Indic AI voice recognition is temporarily unavailable.',
  };
}
