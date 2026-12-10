import { getCatalogIndex } from './catalog-store';
import { logEvent } from './logger';

export const DEFAULT_VOICE_MODEL_CHAIN = [
  'gemini-transcribe-1',
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
] as const;

export const MAX_TRANSCRIBE_CUSTOM_VOCAB = 1_000;
export const DEFAULT_VOICE_AI_DAILY_CAP = 5_000;
export const MAX_VOICE_AUDIO_BYTES = 260 * 1024;
export const MIN_VOICE_AUDIO_BYTES = 512;
const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';
const GEMINI_TRANSCRIBE_INTERACTIONS_URL =
  'https://generativelanguage.googleapis.com/v1beta/interactions';
const GEMINI_API_REVISION = '2026-05-20';
const CLOUDFLARE_WHISPER_MODEL = '@cf/openai/whisper-large-v3-turbo';
const GROQ_TRANSCRIBE_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const GROQ_WHISPER_MODEL = 'whisper-large-v3-turbo';
const SARVAM_STT_URL = 'https://api.sarvam.ai/speech-to-text';
const SARVAM_STT_MODEL = 'saaras:v4';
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

export interface VoiceDomainHints {
  deities: string[];
  ragas: string[];
  customVocabulary?: string[];
}

const TRANSCRIBE_VOCAB_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'into',
  'your',
  'must',
  'listen',
  'popular',
  'melodious',
  'radio',
  'songs',
  'song',
  'volume',
  'part',
  'best',
  'most',
  'more',
  'very',
  'have',
  'been',
  'will',
  'about',
  'there',
  'their',
  'what',
  'when',
  'where',
  'which',
  'while',
  'within',
  'without',
  'every',
  'always',
  'never',
  'forever',
  'upon',
  'through',
  'under',
  'over',
  'here',
  'come',
  'follow',
  'call',
  'light',
  'love',
  'lord',
  'mother',
  'father',
  'sweet',
  'divine',
  'sacred',
  'holy',
  'sing',
  'play',
]);

const CORE_DEVOTIONAL_VOCAB_ANCHORS = [
  'Sai',
  'Sathya',
  'Bhajan',
  'Bhajans',
  'Raga',
  'Aarti',
  'Mangala',
  'Manasa',
  'Bhajare',
  'Charanam',
  'Akhilanda',
  'Brahmanda',
  'Govinda',
  'Gopala',
  'Vinayaka',
  'Lambodhara',
  'Vighneshwara',
  'Nataraja',
  'Narayana',
  'Shambho',
  'Vitthala',
  'Panduranga',
  'Jagadisha',
  'Subrahmanya',
  'Sairam',
  'Parameshwara',
  'Kasturi',
  'Tilakam',
  'Soham',
  'Dhyan',
];

let cachedDomainHints: {
  expiresAt: number;
  hints: VoiceDomainHints;
} | null = null;

type VoiceProviderId = 'gemini' | 'cloudflare' | 'groq' | 'sarvam';

interface ProviderCooldownEntry {
  untilMs: number;
  code: 'quota_exceeded' | 'upstream_unavailable';
  reason: string;
}

let dailyCapState: { dayKey: string; count: number } | null = null;
const providerCooldowns = new Map<VoiceProviderId, ProviderCooldownEntry>();

export function resetVoiceUpstreamCooldownForTests(): void {
  providerCooldowns.clear();
}

export function resetVoiceDailyCapForTests(): void {
  dailyCapState = null;
  providerCooldowns.clear();
}

function getProviderCooldown(provider: VoiceProviderId, nowMs = Date.now()): ProviderCooldownEntry | null {
  const entry = providerCooldowns.get(provider);
  if (!entry) return null;
  if (entry.untilMs <= nowMs) {
    providerCooldowns.delete(provider);
    return null;
  }
  return entry;
}

function setProviderCooldown(
  provider: VoiceProviderId,
  cooldownMs: number,
  code: 'quota_exceeded' | 'upstream_unavailable',
  reason: string,
): void {
  providerCooldowns.set(provider, {
    untilMs: Date.now() + cooldownMs,
    code,
    reason,
  });
}

function resolveConfiguredProviders(overrides?: {
  apiKey?: string;
  cloudflareWorkerUrl?: string;
  cloudflareWorkerSecret?: string;
  cloudflareApiToken?: string;
  cloudflareAccountId?: string;
  groqApiKey?: string;
  sarvamApiKey?: string;
}): {
  geminiKey: string;
  cloudflareWorkerUrl: string;
  cloudflareWorkerSecret: string;
  cloudflareApiToken: string;
  cloudflareAccountId: string;
  groqApiKey: string;
  sarvamApiKey: string;
  configured: VoiceProviderId[];
} {
  const geminiKey = (
    overrides?.apiKey !== undefined
      ? overrides.apiKey
      : process.env.GEMINI_VOICE_API_KEY || process.env.GEMINI_API_KEY || ''
  ).trim();
  const cloudflareWorkerUrl = (
    overrides?.cloudflareWorkerUrl !== undefined
      ? overrides.cloudflareWorkerUrl
      : process.env.CLOUDFLARE_VOICE_WORKER_URL || ''
  )
    .trim()
    .replace(/\/+$/, '');
  const cloudflareWorkerSecret = (
    overrides?.cloudflareWorkerSecret !== undefined
      ? overrides.cloudflareWorkerSecret
      : process.env.VOICE_WORKER_SECRET || ''
  ).trim();
  const cloudflareApiToken = (
    overrides?.cloudflareApiToken !== undefined
      ? overrides.cloudflareApiToken
      : process.env.CLOUDFLARE_AI_API_TOKEN || ''
  ).trim();
  const cloudflareAccountId = (
    overrides?.cloudflareAccountId !== undefined
      ? overrides.cloudflareAccountId
      : process.env.CLOUDFLARE_ACCOUNT_ID || process.env.R2_ACCOUNT_ID || ''
  ).trim();
  const groqApiKey = (
    overrides?.groqApiKey !== undefined ? overrides.groqApiKey : process.env.GROQ_API_KEY || ''
  ).trim();
  const sarvamApiKey = (
    overrides?.sarvamApiKey !== undefined
      ? overrides.sarvamApiKey
      : process.env.SARVAM_API_KEY || ''
  ).trim();

  const configured: VoiceProviderId[] = [];
  if (geminiKey) configured.push('gemini');
  if ((cloudflareWorkerUrl && cloudflareWorkerSecret) || (cloudflareApiToken && cloudflareAccountId)) {
    configured.push('cloudflare');
  }
  if (groqApiKey) configured.push('groq');
  if (sarvamApiKey) configured.push('sarvam');

  return {
    geminiKey,
    cloudflareWorkerUrl,
    cloudflareWorkerSecret,
    cloudflareApiToken,
    cloudflareAccountId,
    groqApiKey,
    sarvamApiKey,
    configured,
  };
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
    text.includes('quota') ||
    text.includes('neuron')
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
  const providers = resolveConfiguredProviders();
  if (providers.configured.length === 0) {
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

  // Available if at least one configured provider is NOT currently in cooldown
  let soonestCooldown: ProviderCooldownEntry | null = null;
  for (const id of providers.configured) {
    const cd = getProviderCooldown(id, nowMs);
    if (!cd) {
      return { available: true };
    }
    if (!soonestCooldown || cd.untilMs < soonestCooldown.untilMs) {
      soonestCooldown = cd;
    }
  }

  if (soonestCooldown) {
    return {
      available: false,
      code: soonestCooldown.code,
      retryAfterSec: Math.max(1, Math.ceil((soonestCooldown.untilMs - nowMs) / 1000)),
      reason: soonestCooldown.reason,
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

export function buildVoiceCustomVocabulary(
  entries: ReadonlyArray<{ title?: string | null; deity?: string | null; ragaName?: string | null }>,
  fallbackHints: { deities: readonly string[]; ragas: readonly string[] } = FALLBACK_DOMAIN_HINTS,
  maxTerms = MAX_TRANSCRIBE_CUSTOM_VOCAB,
): string[] {
  const limit = Math.max(1, Math.min(MAX_TRANSCRIBE_CUSTOM_VOCAB, Math.floor(maxTerms)));
  const seen = new Set<string>();
  const vocab: string[] = [];

  const pushTerm = (raw: string | null | undefined) => {
    if (vocab.length >= limit) return;
    const clean = String(raw || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean || clean.length < 2 || clean.length > 64) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    vocab.push(clean);
  };

  // 1. Deities & core devotional anchors first
  const deityCounts = new Map<string, number>();
  const ragaCounts = new Map<string, number>();
  const titleWordCounts = new Map<string, { display: string; count: number }>();

  for (const entry of entries) {
    const deity = entry.deity?.trim();
    if (deity) {
      deityCounts.set(deity, (deityCounts.get(deity) ?? 0) + 1);
    }
    const raga = entry.ragaName?.trim();
    if (raga && raga.toLowerCase() !== 'unspecified') {
      ragaCounts.set(raga, (ragaCounts.get(raga) ?? 0) + 1);
    }
    const title = entry.title?.trim();
    if (title) {
      const tokens = title.split(/[^A-Za-z]+/).filter(Boolean);
      for (const tok of tokens) {
        if (tok.length < 4 || tok.length > 32) continue;
        const lower = tok.toLowerCase();
        if (TRANSCRIBE_VOCAB_STOPWORDS.has(lower)) continue;
        const prev = titleWordCounts.get(lower);
        if (prev) {
          prev.count += 1;
        } else {
          titleWordCounts.set(lower, { display: tok, count: 1 });
        }
      }
    }
  }

  for (const [deity] of Array.from(deityCounts.entries()).sort((a, b) => b[1] - a[1])) {
    pushTerm(deity);
  }
  for (const deity of fallbackHints.deities) {
    pushTerm(deity);
  }
  for (const anchor of CORE_DEVOTIONAL_VOCAB_ANCHORS) {
    pushTerm(anchor);
  }

  // 2. All catalog ragas (typically ~250 unique ragas)
  for (const [raga] of Array.from(ragaCounts.entries()).sort((a, b) => b[1] - a[1])) {
    pushTerm(raga);
  }
  for (const raga of fallbackHints.ragas) {
    pushTerm(raga);
  }

  // 3. Fill remaining budget up to 1,000 terms with top distinct Sanskrit/Indic bhajan words
  const sortedWords = Array.from(titleWordCounts.values()).sort(
    (a, b) => b.count - a.count || b.display.length - a.display.length,
  );
  for (const item of sortedWords) {
    if (vocab.length >= limit) break;
    pushTerm(item.display);
  }

  return vocab;
}

async function getVoiceDomainPromptHints(): Promise<VoiceDomainHints> {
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
    const customVocabulary = buildVoiceCustomVocabulary(catalog.entries, FALLBACK_DOMAIN_HINTS);

    const hints: VoiceDomainHints = {
      deities: deities.length > 0 ? deities : FALLBACK_DOMAIN_HINTS.deities,
      ragas: ragas.length > 0 ? ragas : FALLBACK_DOMAIN_HINTS.ragas,
      customVocabulary,
    };
    cachedDomainHints = { expiresAt: now + DOMAIN_HINTS_TTL_MS, hints };
    return hints;
  } catch {
    return {
      ...FALLBACK_DOMAIN_HINTS,
      customVocabulary: buildVoiceCustomVocabulary([], FALLBACK_DOMAIN_HINTS),
    };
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

function isGeminiTranscribeModel(model: string): boolean {
  return model.toLowerCase().includes('transcribe');
}

function normalizeGeminiTranscribeMimeType(mimeType: string): string {
  // Gemini Transcribe 1 lists audio/m4a (not audio/mp4) for AAC/MP4 recordings from iOS Safari
  if (mimeType === 'audio/mp4') return 'audio/m4a';
  return mimeType;
}

async function callGeminiTranscribeInteraction(params: {
  fetchFn: typeof fetch;
  apiKey: string;
  model: string;
  audioBase64: string;
  mimeType: string;
  customVocabulary?: string[];
  timeoutMs: number;
}): Promise<{ ok: true; body: unknown } | { ok: false; status: number; detail?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);

  const transcriptionConfig: Record<string, unknown> = {
    language_codes: [],
    mode: { type: 'verbatim' },
  };
  if (params.customVocabulary && params.customVocabulary.length > 0) {
    transcriptionConfig.custom_vocabulary = params.customVocabulary.slice(
      0,
      MAX_TRANSCRIBE_CUSTOM_VOCAB,
    );
  }

  try {
    const res = await params.fetchFn(GEMINI_TRANSCRIBE_INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': params.apiKey,
      },
      body: JSON.stringify({
        model: params.model,
        store: false,
        input: [
          {
            type: 'audio',
            data: params.audioBase64,
            mime_type: normalizeGeminiTranscribeMimeType(params.mimeType),
          },
        ],
        generation_config: {
          transcription_config: transcriptionConfig,
        },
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

function buildWhisperDomainPrompt(hints: { deities: string[]; ragas: string[] }): string {
  const deities = hints.deities.slice(0, 12).join(', ');
  const ragas = hints.ragas.slice(0, 24).join(', ');
  return `Sai bhajan search and commands in Roman script. Deities: ${deities}. Ragas: ${ragas}. Examples: Play all Charukesi songs, Manasa Bhajare Guru Charanam, Govinda Bolo Gopala Bolo, Om Sai Ram.`;
}

function sanitizeWhisperTranscript(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.?!,\s]+|[.?!,\s]+$/g, '')
    .trim();
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();
  // Common Whisper silence-hallucination artifacts when a user taps mic without speaking
  if (
    lower === 'thank you' ||
    lower === 'thanks for watching' ||
    lower === 'thank you for watching' ||
    lower === 'you' ||
    lower.startsWith('subtitles by ') ||
    lower.startsWith('amara.org')
  ) {
    return '';
  }
  return cleaned;
}

function extensionForAudioMime(mimeType: string): string {
  switch (mimeType) {
    case 'audio/mp4':
    case 'audio/m4a':
      return 'm4a';
    case 'audio/ogg':
      return 'ogg';
    case 'audio/wav':
      return 'wav';
    case 'audio/mpeg':
    case 'audio/mp3':
      return 'mp3';
    case 'audio/aac':
      return 'aac';
    case 'audio/flac':
      return 'flac';
    default:
      return 'webm';
  }
}

async function callCloudflareWhisper(params: {
  fetchFn: typeof fetch;
  workerUrl: string;
  workerSecret: string;
  apiToken: string;
  accountId: string;
  audioBase64: string;
  initialPrompt: string;
  timeoutMs: number;
}): Promise<
  | { ok: true; transcript: string; modelUsed: string }
  | { ok: false; status: number; detail?: string }
> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);

  try {
    const useWorker = Boolean(params.workerUrl && params.workerSecret);
    const url = useWorker
      ? `${params.workerUrl}/transcribe`
      : `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
          params.accountId,
        )}/ai/run/${CLOUDFLARE_WHISPER_MODEL}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${useWorker ? params.workerSecret : params.apiToken}`,
      'User-Agent': 'bhajami-web/1.0',
    };
    const body = useWorker
      ? JSON.stringify({
          audioBase64: params.audioBase64,
          initialPrompt: params.initialPrompt,
        })
      : JSON.stringify({
          audio: params.audioBase64,
          task: 'transcribe',
          vad_filter: true,
          condition_on_previous_text: false,
          initial_prompt: params.initialPrompt,
        });

    const res = await params.fetchFn(url, {
      method: 'POST',
      headers,
      body,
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

    const payload = (await res.json()) as {
      ok?: boolean;
      transcript?: string;
      modelUsed?: string;
      result?: { text?: string };
      text?: string;
    };
    const rawText =
      typeof payload?.transcript === 'string'
        ? payload.transcript
        : typeof payload?.result?.text === 'string'
          ? payload.result.text
          : typeof payload?.text === 'string'
            ? payload.text
            : '';

    return {
      ok: true,
      transcript: sanitizeWhisperTranscript(rawText),
      modelUsed: payload?.modelUsed || CLOUDFLARE_WHISPER_MODEL,
    };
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

async function callGroqWhisper(params: {
  fetchFn: typeof fetch;
  apiKey: string;
  audioBase64: string;
  mimeType: string;
  prompt: string;
  timeoutMs: number;
}): Promise<
  | { ok: true; transcript: string; modelUsed: string }
  | { ok: false; status: number; detail?: string }
> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);

  try {
    const bytes = Buffer.from(params.audioBase64, 'base64');
    const ext = extensionForAudioMime(params.mimeType);
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: params.mimeType }), `voice.${ext}`);
    form.append('model', GROQ_WHISPER_MODEL);
    form.append('response_format', 'json');
    if (params.prompt) {
      form.append('prompt', params.prompt);
    }

    const res = await params.fetchFn(GROQ_TRANSCRIBE_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: form,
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

    const payload = (await res.json()) as { text?: string };
    return {
      ok: true,
      transcript: sanitizeWhisperTranscript(payload?.text || ''),
      modelUsed: `groq:${GROQ_WHISPER_MODEL}`,
    };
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

async function callSarvamSaaras(params: {
  fetchFn: typeof fetch;
  apiKey: string;
  audioBase64: string;
  mimeType: string;
  keyterms: string[];
  timeoutMs: number;
}): Promise<
  | { ok: true; transcript: string; modelUsed: string }
  | { ok: false; status: number; detail?: string }
> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);

  try {
    const bytes = Buffer.from(params.audioBase64, 'base64');
    const ext = extensionForAudioMime(params.mimeType);
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: params.mimeType }), `voice.${ext}`);
    form.append('model', SARVAM_STT_MODEL);
    form.append('mode', 'translit');
    if (params.keyterms.length > 0) {
      form.append('keyterms', JSON.stringify(params.keyterms.slice(0, 50)));
    }

    const res = await params.fetchFn(SARVAM_STT_URL, {
      method: 'POST',
      headers: {
        'api-subscription-key': params.apiKey,
      },
      body: form,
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

    const payload = (await res.json()) as { transcript?: string };
    return {
      ok: true,
      transcript: String(payload?.transcript || '')
        .replace(/\s+/g, ' ')
        .trim(),
      modelUsed: `sarvam:${SARVAM_STT_MODEL}`,
    };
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
  cloudflareWorkerUrl?: string;
  cloudflareWorkerSecret?: string;
  cloudflareApiToken?: string;
  cloudflareAccountId?: string;
  groqApiKey?: string;
  sarvamApiKey?: string;
  modelOverride?: string;
  dailyCap?: number;
  fetchImpl?: typeof fetch;
  domainHints?: VoiceDomainHints;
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

  const providers = resolveConfiguredProviders(params);
  if (providers.configured.length === 0) {
    return {
      ok: false,
      fallbackToBrowser: true,
      code: 'missing_api_key',
      error: 'Indic AI voice recognition is not configured on this server.',
    };
  }

  const nowMs = Date.now();
  const activeProviders = providers.configured.filter((id) => !getProviderCooldown(id, nowMs));
  if (activeProviders.length === 0) {
    let soonest: ProviderCooldownEntry | null = null;
    for (const id of providers.configured) {
      const cd = getProviderCooldown(id, nowMs);
      if (cd && (!soonest || cd.untilMs < soonest.untilMs)) {
        soonest = cd;
      }
    }
    return {
      ok: false,
      fallbackToBrowser: true,
      code: soonest?.code ?? 'quota_exceeded',
      retryAfterSec: soonest
        ? Math.max(1, Math.ceil((soonest.untilMs - nowMs) / 1000))
        : 120,
      error: soonest?.reason ?? 'Indic AI voice is temporarily paused.',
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
  const fetchFn = params.fetchImpl ?? fetch;
  let lastQuotaFailure: { retryAfterSec: number; reason: string } | null = null;

  for (const provider of activeProviders) {
    if (provider === 'gemini') {
      const prompt = buildVoiceTranscribePrompt(hints, params.langHint);
      const customVocabulary =
        hints.customVocabulary && hints.customVocabulary.length > 0
          ? hints.customVocabulary
          : buildVoiceCustomVocabulary([], hints);
      const models = resolveVoiceModelChain(params.modelOverride);

      for (const model of models) {
        const useTranscribeApi = isGeminiTranscribeModel(model);
        let attempt = useTranscribeApi
          ? await callGeminiTranscribeInteraction({
              fetchFn,
              apiKey: providers.geminiKey,
              model,
              audioBase64: base64Clean,
              mimeType: cleanMime,
              customVocabulary,
              timeoutMs: REQUEST_TIMEOUT_MS,
            })
          : await callGeminiVoiceInteraction({
              fetchFn,
              apiKey: providers.geminiKey,
              model,
              audioBase64: base64Clean,
              mimeType: cleanMime,
              prompt,
              includeThinkingLevel: true,
              timeoutMs: REQUEST_TIMEOUT_MS,
            });

        if (!attempt.ok && attempt.status === 400) {
          attempt = useTranscribeApi
            ? await callGeminiTranscribeInteraction({
                fetchFn,
                apiKey: providers.geminiKey,
                model,
                audioBase64: base64Clean,
                mimeType: cleanMime,
                customVocabulary: undefined,
                timeoutMs: REQUEST_TIMEOUT_MS,
              })
            : await callGeminiVoiceInteraction({
                fetchFn,
                apiKey: providers.geminiKey,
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
            setProviderCooldown('gemini', quotaInfo.cooldownMs, 'quota_exceeded', quotaInfo.reason);
            lastQuotaFailure = {
              retryAfterSec: Math.ceil(quotaInfo.cooldownMs / 1000),
              reason: quotaInfo.reason,
            };
            break;
          }
          continue;
        }

        providerCooldowns.delete('gemini');
        const rawText = extractInteractionOutputText(attempt.body);
        if (useTranscribeApi) {
          const transcript = sanitizeWhisperTranscript(rawText);
          return {
            ok: true,
            transcript,
            alternates: [],
            modelUsed: model,
          };
        }
        const parsed = parseVoiceTranscribeJson(rawText);
        return {
          ok: true,
          transcript: parsed.transcript,
          alternates: parsed.alternates,
          modelUsed: model,
        };
      }
      continue;
    }

    if (provider === 'cloudflare') {
      const whisperPrompt = buildWhisperDomainPrompt(hints);
      const cfAttempt = await callCloudflareWhisper({
        fetchFn,
        workerUrl: providers.cloudflareWorkerUrl,
        workerSecret: providers.cloudflareWorkerSecret,
        apiToken: providers.cloudflareApiToken,
        accountId: providers.cloudflareAccountId,
        audioBase64: base64Clean,
        initialPrompt: whisperPrompt,
        timeoutMs: REQUEST_TIMEOUT_MS,
      });
      if (cfAttempt.ok) {
        providerCooldowns.delete('cloudflare');
        return {
          ok: true,
          transcript: cfAttempt.transcript,
          alternates: [],
          modelUsed: cfAttempt.modelUsed,
        };
      }
      const quotaInfo = classifyUpstreamQuotaError(cfAttempt.status, cfAttempt.detail);
      logEvent('warn', {
        route: 'voice-transcribe',
        errCode: quotaInfo ? 'cloudflare_quota_429' : `cloudflare_http_${cfAttempt.status}`,
        httpStatus: cfAttempt.status,
        message: `Cloudflare Whisper transcription failed (status=${cfAttempt.status})${
          cfAttempt.detail ? `: ${cfAttempt.detail}` : ''
        }`,
      });
      if (quotaInfo) {
        setProviderCooldown('cloudflare', quotaInfo.cooldownMs, 'quota_exceeded', quotaInfo.reason);
        lastQuotaFailure = {
          retryAfterSec: Math.ceil(quotaInfo.cooldownMs / 1000),
          reason: quotaInfo.reason,
        };
      }
      continue;
    }

    if (provider === 'groq') {
      const whisperPrompt = buildWhisperDomainPrompt(hints);
      const groqAttempt = await callGroqWhisper({
        fetchFn,
        apiKey: providers.groqApiKey,
        audioBase64: base64Clean,
        mimeType: cleanMime,
        prompt: whisperPrompt,
        timeoutMs: REQUEST_TIMEOUT_MS,
      });
      if (groqAttempt.ok) {
        providerCooldowns.delete('groq');
        return {
          ok: true,
          transcript: groqAttempt.transcript,
          alternates: [],
          modelUsed: groqAttempt.modelUsed,
        };
      }
      const quotaInfo = classifyUpstreamQuotaError(groqAttempt.status, groqAttempt.detail);
      logEvent('warn', {
        route: 'voice-transcribe',
        errCode: quotaInfo ? 'groq_quota_429' : `groq_http_${groqAttempt.status}`,
        httpStatus: groqAttempt.status,
        message: `Groq Whisper transcription failed (status=${groqAttempt.status})${
          groqAttempt.detail ? `: ${groqAttempt.detail}` : ''
        }`,
      });
      if (quotaInfo) {
        setProviderCooldown('groq', quotaInfo.cooldownMs, 'quota_exceeded', quotaInfo.reason);
        lastQuotaFailure = {
          retryAfterSec: Math.ceil(quotaInfo.cooldownMs / 1000),
          reason: quotaInfo.reason,
        };
      }
      continue;
    }

    if (provider === 'sarvam') {
      const keyterms = [...hints.deities.slice(0, 15), ...hints.ragas.slice(0, 35)];
      const sarvamAttempt = await callSarvamSaaras({
        fetchFn,
        apiKey: providers.sarvamApiKey,
        audioBase64: base64Clean,
        mimeType: cleanMime,
        keyterms,
        timeoutMs: REQUEST_TIMEOUT_MS,
      });
      if (sarvamAttempt.ok) {
        providerCooldowns.delete('sarvam');
        return {
          ok: true,
          transcript: sarvamAttempt.transcript,
          alternates: [],
          modelUsed: sarvamAttempt.modelUsed,
        };
      }
      const quotaInfo = classifyUpstreamQuotaError(sarvamAttempt.status, sarvamAttempt.detail);
      logEvent('warn', {
        route: 'voice-transcribe',
        errCode: quotaInfo ? 'sarvam_quota_429' : `sarvam_http_${sarvamAttempt.status}`,
        httpStatus: sarvamAttempt.status,
        message: `Sarvam STT transcription failed (status=${sarvamAttempt.status})${
          sarvamAttempt.detail ? `: ${sarvamAttempt.detail}` : ''
        }`,
      });
      if (quotaInfo) {
        setProviderCooldown('sarvam', quotaInfo.cooldownMs, 'quota_exceeded', quotaInfo.reason);
        lastQuotaFailure = {
          retryAfterSec: Math.ceil(quotaInfo.cooldownMs / 1000),
          reason: quotaInfo.reason,
        };
      }
    }
  }

  if (lastQuotaFailure) {
    return {
      ok: false,
      fallbackToBrowser: true,
      code: 'quota_exceeded',
      retryAfterSec: lastQuotaFailure.retryAfterSec,
      error: lastQuotaFailure.reason,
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
