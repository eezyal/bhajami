import crypto from 'node:crypto';
import {
  INDIC_TRANSLIT_LANGUAGE_TOKENS,
  computeIndicLyricsSimilarity,
  isIndicTranslitLanguage,
  transliterateIndicScriptToRoman,
  type LyricsSet,
} from '@bhajami/shared';
import { logEvent } from './logger';

export const TRANSLIT_PROMPT_SCHEMA_VERSION = 'v2';
const DEFAULT_GEMINI_TRANSLIT_MODEL = 'gemini-3.8-flash';
const DEFAULT_MIN_SIM = 0.8;
const REQUEST_TIMEOUT_MS = 25_000;

const DEVANAGARI_RE = /[\u0900-\u097F]/;
const JAPANESE_UNICODE_RE = /[\u3040-\u30FF\u4E00-\u9FFF]/;
const NON_LATIN_SCRIPT_RE = /[\u0400-\u04FF\u0600-\u06FF\u3040-\u30FF\u4E00-\u9FFF]/;
const BOILERPLATE_CTA_LINE_RE =
  /(?:click\s+on\s+the\s+link|to\s+learn\s+this\s+bhajan|subscribe\s+to\s+our|watch\s+the\s+video|https?:\/\/|www\.)/i;
const PLACEHOLDER_RE = /(?:lyrics\s+are\s+not\s+available|awaiting\s+sai\s+rhythms|lyrics\s+will\s+be\s+added)/i;

function resolveThinkingLevel(_model: string): 'medium' {
  return 'medium';
}

export function computeTranslitSourceHash(lines: readonly string[]): string {
  const filtered = lines
    .map((line) => String(line ?? '').replace(/\s+/g, ' ').trim().toLowerCase())
    .filter(Boolean);
  if (filtered.length === 0) return '';
  const payload = `${TRANSLIT_PROMPT_SCHEMA_VERSION}\n${filtered.join('\n')}`;
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex').slice(0, 12);
}

function isPlaceholderLyricsSet(item: LyricsSet): boolean {
  const joined = (item.lines ?? []).join('\n').trim();
  return !joined || PLACEHOLDER_RE.test(joined);
}

function extractPrimaryRomanLines(lyricsSets: readonly LyricsSet[]): string[] | null {
  const scored: Array<{ priority: number; lines: string[] }> = [];
  for (const item of lyricsSets) {
    if (isPlaceholderLyricsSet(item)) continue;
    const joined = (item.lines ?? []).join('\n');
    if (DEVANAGARI_RE.test(joined) || NON_LATIN_SCRIPT_RE.test(joined)) continue;
    if (!/[A-Za-z]/.test(joined)) continue;
    const lines = (item.lines ?? [])
      .map((l) => String(l ?? '').trimEnd())
      .filter((l) => l.trim() && !BOILERPLATE_CTA_LINE_RE.test(l));
    if (lines.length === 0) continue;
    const lang = String(item.language ?? '').trim().toLowerCase();
    let priority = 2;
    if (
      lang === 'original' ||
      lang === 'roman' ||
      INDIC_TRANSLIT_LANGUAGE_TOKENS.some((tok) => lang.includes(tok))
    ) {
      priority = 0;
    } else if (lang.includes('variation')) {
      priority = 1;
    } else if (/^(english|japanese|spanish|french|german|portuguese|dutch|arabic)$/i.test(lang)) {
      priority = 5;
    }
    scored.push({ priority, lines });
  }
  if (scored.length === 0) return null;
  scored.sort((a, b) => a.priority - b.priority);
  return scored[0].lines;
}

function extractPrimaryJapaneseRomanLines(
  lyricsSets: readonly LyricsSet[],
  bhajanLanguage?: string | null,
): string[] | null {
  for (const item of lyricsSets) {
    if (isPlaceholderLyricsSet(item)) continue;
    const setLang = String(item.language ?? '').trim().toLowerCase();
    if (!setLang.includes('japanese')) continue;
    const joined = (item.lines ?? []).join('\n');
    if (JAPANESE_UNICODE_RE.test(joined) || !/[A-Za-z]/.test(joined)) continue;
    const lines = (item.lines ?? [])
      .map((l) => String(l ?? '').trimEnd())
      .filter((l) => l.trim() && !BOILERPLATE_CTA_LINE_RE.test(l));
    if (lines.length > 0) return lines;
  }
  if ((bhajanLanguage ?? '').toLowerCase().includes('japanese')) {
    for (const item of lyricsSets) {
      if (isPlaceholderLyricsSet(item)) continue;
      const setLang = String(item.language ?? '').trim().toLowerCase();
      if (/(sanskrit|hindi|english|spanish|french|german|arabic)/i.test(setLang)) continue;
      const joined = (item.lines ?? []).join('\n');
      if (JAPANESE_UNICODE_RE.test(joined) || !/[A-Za-z]/.test(joined)) continue;
      const lines = (item.lines ?? [])
        .map((l) => String(l ?? '').trimEnd())
        .filter((l) => l.trim() && !BOILERPLATE_CTA_LINE_RE.test(l));
      if (lines.length > 0) return lines;
    }
  }
  return null;
}

function normalizeRoundtripForVerify(text: string): string {
  let s = String(text ?? '').toLowerCase();
  s = s.replace(/ng([kg])/g, 'n$1');
  s = s.replace(/ny([cj])/g, 'n$1');
  s = s.replace(/jny/g, 'gn');
  s = s.replace(/gy/g, 'gn');
  s = s.replace(/\bsa+i+n?\b/g, 'sai');
  s = s.replace(/\bmaan\b/g, 'ma');
  s = s.replace(/\b(me|mai|ha|hai|he)n\b/g, '$1');
  s = s.replace(/ey\b/g, 'e');
  s = s.replace(/\bomk/g, 'onk');
  s = s.replace(/sam([rvsh])/g, 'san$1');
  s = s.replace(/ru(?=[bcdfghjklmnpqrstvwxyz])/g, 'ri');
  s = s.replace(/\b[ie]+sh/g, 'ish');
  s = s.replace(/\bli[ye]+\b/g, 'liye');
  return s;
}

export function verifyDevanagariLines(
  romanLines: readonly string[],
  devaLines: readonly string[],
  minSim: number = DEFAULT_MIN_SIM,
): { ok: boolean; sim: number; reason: string } {
  if (devaLines.length !== romanLines.length || devaLines.length === 0) {
    return {
      ok: false,
      sim: 0,
      reason: `line_count_mismatch:${devaLines.length}!=${romanLines.length}`,
    };
  }

  const joined = devaLines.join('\n');
  const alphaChars = [...joined].filter((ch) => /\p{L}/u.test(ch));
  if (alphaChars.length === 0) {
    return { ok: false, sim: 0, reason: 'empty_devanagari_text' };
  }

  const devaCount = alphaChars.filter((ch) => {
    const code = ch.charCodeAt(0);
    return code >= 0x0900 && code <= 0x097f;
  }).length;
  const devaRatio = devaCount / alphaChars.length;
  if (devaRatio < 0.7) {
    return { ok: false, sim: 0, reason: `low_devanagari_ratio:${devaRatio.toFixed(2)}` };
  }

  const normRoman = romanLines.map((line) => normalizeRoundtripForVerify(line));
  const normRoundtripped = devaLines.map((line) =>
    normalizeRoundtripForVerify(transliterateIndicScriptToRoman(line)),
  );
  const sim = computeIndicLyricsSimilarity(normRoman, normRoundtripped);
  if (sim < minSim) {
    return { ok: false, sim, reason: `low_roundtrip_sim:${sim.toFixed(3)}` };
  }
  return { ok: true, sim, reason: 'ok' };
}

export function verifyJapaneseLines(
  romajiLines: readonly string[],
  jpLines: readonly string[],
): { ok: boolean; ratio: number; reason: string } {
  if (jpLines.length !== romajiLines.length || jpLines.length === 0) {
    return {
      ok: false,
      ratio: 0,
      reason: `line_count_mismatch:${jpLines.length}!=${romajiLines.length}`,
    };
  }
  const joined = jpLines.join('\n');
  const alphaChars = [...joined].filter(
    (ch) => /\p{L}/u.test(ch) || JAPANESE_UNICODE_RE.test(ch),
  );
  if (alphaChars.length === 0) {
    return { ok: false, ratio: 0, reason: 'empty_japanese_text' };
  }
  const jpCount = alphaChars.filter((ch) => JAPANESE_UNICODE_RE.test(ch)).length;
  const ratio = jpCount / alphaChars.length;
  if (ratio < 0.4) {
    return { ok: false, ratio, reason: `low_japanese_ratio:${ratio.toFixed(2)}` };
  }
  return { ok: true, ratio, reason: 'ok' };
}

function buildTransliterationPrompt(item: {
  id: string;
  title: string;
  language: string;
  lines: readonly string[];
}): string {
  const payload = [
    {
      id: item.id,
      title: item.title,
      language: item.language,
      lines: [...item.lines],
    },
  ];
  return (
    'You are an expert Indian languages scholar specializing in Sathya Sai Baba devotional bhajans across Sanskrit, Hindi, Tamil, Telugu, Kannada, Malayalam, Marathi, Nepali, Gujarati, Bengali, and Punjabi.\n' +
    "Transliterate each bhajan's informal Romanized `lines` array line-by-line into accurate Devanagari script (the canonical Indic master script used to derive regional Indian scripts).\n\n" +
    'Strict rules:\n' +
    '1. Preserve the EXACT number of lines per bhajan — never merge, split, or omit lines.\n' +
    '2. Preserve parenthetical cues verbatim (or numerals as-is), e.g., `(2)`, `(3)`, `(4)`, `[ ... ]`.\n' +
    '3. **Vowel-length heuristic (`i/u/a` vs `ee/oo/aa`)**: Use long vowels (`आ/ा`, `ई/ी`, `ऊ/ू`) ONLY when explicitly spelled long in Roman (`aa`, `ee`, `ii`, `oo`, `uu`), on the final syllable of a vowel-ending line, or unmistakable standard Sanskrit long stems (`Narayana` -> `नारायण`, `Mata` -> `माता`, `Durga` -> `दुर्गा`, `Rama` -> `राम`, `Shyama` -> `श्याम`, `Radha` -> `राधा`, `Sita` -> `सीता`, `Gopala` -> `गोपाल`, `Bhagawan` -> `भगवान्`, `Ananda` -> `आनन्द`, `Prashanti` -> `प्रशान्ति`, `Sai` -> `साईं`). For other mid-line single `i`/`u`, keep short `ि`/`ु`.\n' +
    '4. Always transliterate `Narayana` as `नारायण`.\n' +
    '5. Whenever a Roman word ends in a consonant (NOT `-a`), put an explicit Devanagari halant (`्`) on the final consonant (`Bhagawan` -> `भगवान्`, `Ram` -> `राम्`). For Tamil/Telugu/Kannada/Malayalam bhajans, capture short `e/o` vs long `ee/oo` and crisp endings cleanly (`Ganapathiye` -> `गणपतये`, `Neevey` -> `नीवे`).\n' +
    '6. Do NOT translate into Hindi or English — strictly phonetic script transliteration.\n' +
    '7. Output ONLY valid JSON matching exactly:\n' +
    '{"results": [{"id": "<id>", "lines": ["<line1>", "<line2>"]}]}\n\n' +
    'Input bhajans JSON:\n' +
    JSON.stringify(payload)
  );
}

function buildJapaneseTransliterationPrompt(item: {
  id: string;
  title: string;
  language: string;
  lines: readonly string[];
}): string {
  const payload = [
    {
      id: item.id,
      title: item.title,
      language: item.language,
      lines: [...item.lines],
    },
  ];
  return (
    'You are an expert Japanese translator and Sathya Sai Baba devotional bhajan singer.\n' +
    "Convert each Japanese bhajan's Romaji `lines` array line-by-line into natural Japanese script (Kanji + Hiragana, plus Katakana for foreign/Sanskrit devotional words).\n\n" +
    'Strict rules:\n' +
    '1. Preserve the EXACT number of lines per bhajan — never merge, split, or omit lines.\n' +
    '2. Preserve bracketed refrain cues (`[ ... ]`) and numeric cues (`(2)`, `(3)`) verbatim.\n' +
    '3. Use natural devotional Japanese Kanji+Kana (e.g., `愛の光でハート満たす`, `全ての命の神`, `サイ・ババ`).\n' +
    '4. Preserve genuine English phrases cleanly (e.g., `We Love You`).\n' +
    '5. Output ONLY valid JSON matching exactly:\n' +
    '{"results": [{"id": "<id>", "lines": ["<line1>", "<line2>"]}]}\n\n' +
    'Input bhajans JSON:\n' +
    JSON.stringify(payload)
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

function parseTransliterationJson(rawText: string, expectedId: string): string[] | null {
  let cleaned = rawText.trim();
  if (!cleaned) return null;
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }
  if (!cleaned.startsWith('{')) {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      cleaned = cleaned.slice(start, end + 1);
    }
  }
  const parsed = JSON.parse(cleaned) as { results?: Array<{ id?: unknown; lines?: unknown }> };
  const rows = Array.isArray(parsed?.results) ? parsed.results : Array.isArray(parsed) ? parsed : [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = String((row as Record<string, unknown>).id ?? '').trim();
    const lines = (row as Record<string, unknown>).lines;
    if (id === expectedId && Array.isArray(lines) && lines.every((l) => typeof l === 'string')) {
      return lines.map((l) => l.trim());
    }
  }
  return null;
}

export async function maybeAutoTransliterateLyricsSets(params: {
  bhajanId: string;
  title: string;
  language?: string | null;
  lyricsSets: readonly LyricsSet[];
  apiKey?: string;
  model?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ lyricsSets: LyricsSet[]; transliterated: boolean; reason: string }> {
  const originalSets = [...params.lyricsSets];
  if (process.env.DISABLE_INSTANT_TRANSLITERATION === 'true') {
    return { lyricsSets: originalSets, transliterated: false, reason: 'disabled' };
  }

  const apiKey = (params.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) {
    return { lyricsSets: originalSets, transliterated: false, reason: 'missing_api_key' };
  }

  const lang = String(params.language ?? '').trim().toLowerCase();
  const isIndic = isIndicTranslitLanguage(params.language);
  const isJapanese = !isIndic && lang.includes('japanese');
  if (!isIndic && !isJapanese) {
    return { lyricsSets: originalSets, transliterated: false, reason: 'non_translit_language' };
  }

  const sourceLines = isIndic
    ? extractPrimaryRomanLines(originalSets)
    : extractPrimaryJapaneseRomanLines(originalSets, params.language);
  if (!sourceLines) {
    return { lyricsSets: originalSets, transliterated: false, reason: 'no_roman_lyrics' };
  }

  const hasHumanNative = originalSets.some((s) => {
    if (isPlaceholderLyricsSet(s)) return false;
    const joined = (s.lines ?? []).join('\n');
    const matchesScript = isIndic ? DEVANAGARI_RE.test(joined) : JAPANESE_UNICODE_RE.test(joined);
    return matchesScript && String(s.source ?? '').trim().toLowerCase() !== 'ai_transliterated';
  });
  if (hasHumanNative) {
    return {
      lyricsSets: originalSets,
      transliterated: false,
      reason: isIndic ? 'human_devanagari_exists' : 'human_japanese_exists',
    };
  }

  const sourceHash = computeTranslitSourceHash(sourceLines);
  const existingAiIdx = originalSets.findIndex((s) => {
    if (isPlaceholderLyricsSet(s)) return false;
    const joined = (s.lines ?? []).join('\n');
    const matchesScript = isIndic ? DEVANAGARI_RE.test(joined) : JAPANESE_UNICODE_RE.test(joined);
    return matchesScript && String(s.source ?? '').trim().toLowerCase() === 'ai_transliterated';
  });
  if (existingAiIdx >= 0 && originalSets[existingAiIdx]?.sourceHash === sourceHash) {
    return { lyricsSets: originalSets, transliterated: false, reason: 'already_current_hash' };
  }

  const model =
    (params.model ?? process.env.GEMINI_TRANSLITERATE_MODEL ?? DEFAULT_GEMINI_TRANSLIT_MODEL).trim() ||
    DEFAULT_GEMINI_TRANSLIT_MODEL;
  const fetchFn = params.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const promptInput = isIndic
      ? buildTransliterationPrompt({
          id: params.bhajanId,
          title: params.title,
          language: params.language?.trim() || 'Sanskrit / Hindi',
          lines: sourceLines,
        })
      : buildJapaneseTransliterationPrompt({
          id: params.bhajanId,
          title: params.title,
          language: params.language?.trim() || 'Japanese',
          lines: sourceLines,
        });

    const res = await fetchFn('https://generativelanguage.googleapis.com/v1/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'Api-Revision': '2026-05-20',
      },
      body: JSON.stringify({
        model,
        input: promptInput,
        store: false,
        generation_config: {
          thinking_level: resolveThinkingLevel(model),
        },
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      logEvent('warn', {
        route: 'transliterate.maybeAutoTransliterateLyricsSets',
        errCode: 'gemini_http_error',
        httpStatus: res.status,
        docPath: `bhajans/${params.bhajanId}`,
        message: `Instant transliteration HTTP ${res.status}`,
      });
      return { lyricsSets: originalSets, transliterated: false, reason: `http_${res.status}` };
    }

    const body = (await res.json()) as unknown;
    const rawText = extractInteractionOutputText(body);
    const parsedLines = parseTransliterationJson(rawText, params.bhajanId);
    if (!parsedLines) {
      logEvent('warn', {
        route: 'transliterate.maybeAutoTransliterateLyricsSets',
        errCode: 'gemini_parse_empty',
        docPath: `bhajans/${params.bhajanId}`,
        message: 'Instant transliteration returned unparseable or missing JSON lines',
      });
      return { lyricsSets: originalSets, transliterated: false, reason: 'parse_failed' };
    }

    if (isIndic) {
      const check = verifyDevanagariLines(sourceLines, parsedLines);
      if (!check.ok) {
        logEvent('warn', {
          route: 'transliterate.maybeAutoTransliterateLyricsSets',
          errCode: 'gemini_verify_rejected',
          docPath: `bhajans/${params.bhajanId}`,
          message: `Instant transliteration rejected: ${check.reason} (sim=${check.sim.toFixed(3)})`,
        });
        return { lyricsSets: originalSets, transliterated: false, reason: check.reason };
      }
    } else {
      const check = verifyJapaneseLines(sourceLines, parsedLines);
      if (!check.ok) {
        logEvent('warn', {
          route: 'transliterate.maybeAutoTransliterateLyricsSets',
          errCode: 'gemini_verify_rejected',
          docPath: `bhajans/${params.bhajanId}`,
          message: `Instant Japanese transliteration rejected: ${check.reason} (ratio=${check.ratio.toFixed(2)})`,
        });
        return { lyricsSets: originalSets, transliterated: false, reason: check.reason };
      }
    }

    const devaLabel =
      lang.includes('sanskrit') || lang.includes('hindi') || !lang
        ? 'Sanskrit / Hindi (Devanagari)'
        : 'Devanagari';
    const nextEntry: LyricsSet = {
      language: isIndic ? devaLabel : 'Japanese (日本語)',
      script: isIndic ? 'devanagari' : 'japanese',
      lines: parsedLines,
      source: 'ai_transliterated',
      ...(sourceHash ? { sourceHash } : {}),
    };

    const nextSets = [...originalSets];
    if (existingAiIdx >= 0) {
      nextSets[existingAiIdx] = nextEntry;
    } else {
      nextSets.push(nextEntry);
    }

    return { lyricsSets: nextSets, transliterated: true, reason: 'ok' };
  } catch (err) {
    logEvent('warn', {
      route: 'transliterate.maybeAutoTransliterateLyricsSets',
      errCode: 'gemini_request_failed',
      docPath: `bhajans/${params.bhajanId}`,
      message: err instanceof Error ? err.message : 'Instant transliteration failed',
    });
    return { lyricsSets: originalSets, transliterated: false, reason: 'exception' };
  } finally {
    clearTimeout(timeout);
  }
}
