import spec from '../data/indic-phonetics.json';
import { containsIndicScript, transliterateIndicScriptToRoman } from './indic-translit';
import { indicPhoneticSkeleton } from './phonetics';
import { isSpecialOrInstrumentalTrack, normalizeRagaKey } from './recommendations';
import { hasVibeIntent, parseVibeQueryIntent, scoreEntryVibeMatch } from './raga-musicology';
import type { BhajanIndexEntry, CanonicalTempoValue } from './types';

export type BhajanSearchMatchField =
  | 'title'
  | 'alias'
  | 'raga'
  | 'deity'
  | 'language'
  | 'beat'
  | 'tempo'
  | 'lyrics';

export interface BhajanSearchMatch {
  entry: BhajanIndexEntry;
  score: number;
  matchedField: BhajanSearchMatchField;
  matchedByFuzzy?: boolean;
}

export interface BhajanRagaProximityMatch {
  entry: BhajanIndexEntry;
  ragaLabel: string;
  sharedRagaKey: string;
  score: number;
}

export interface BhajanCloseMatch {
  entry: BhajanIndexEntry;
  score: number;
  matchedTerms: string[];
  closeReason: string;
}

export interface BhajanSearchOptions {
  deity?: string;
  onlyVerified?: boolean;
  limit?: number;
  ragaLimit?: number;
  closeLimit?: number;
}

export interface BhajanSearchResult {
  results: BhajanSearchMatch[];
  totalMatches: number;
  allMatchedEntries: BhajanIndexEntry[];
  ragaProximityResults: BhajanRagaProximityMatch[];
  allRagaProximityEntries: BhajanIndexEntry[];
  totalRagaMatches: number;
  seedRagas: string[];
  ragaContextLabel: string | null;
  closeEnoughResults: BhajanCloseMatch[];
}

type SearchIntent = 'raga' | 'deity' | 'language' | 'beat' | 'tempo' | null;

type FacetAtom =
  | { kind: 'deity'; skels: string[]; label: string }
  | { kind: 'raga'; keys: string[]; label: string }
  | { kind: 'beat'; keys: string[]; label: string }
  | { kind: 'tempo'; keys: string[]; label: string }
  | { kind: 'lang'; skel: string; label: string }
  | { kind: 'compound'; atoms: FacetAtom[]; label: string };

interface ParsedFacetQuery {
  /** Top-level AND of OR-groups: every group must match; inside a group at least one branch matches. */
  groups: FacetAtom[][];
  hasExplicitOr: boolean;
}

const FIELD_RANK: Record<BhajanSearchMatchField, number> = {
  title: 6,
  alias: 5,
  raga: 4,
  deity: 4,
  language: 4,
  beat: 4,
  tempo: 4,
  lyrics: 3,
};

const FIELD_BY_CODE: Record<number, BhajanSearchMatchField> = {
  1: 'lyrics',
  2: 'beat',
  3: 'tempo',
  4: 'language',
  5: 'raga',
  6: 'deity',
  7: 'alias',
  8: 'title',
};

const CODE_LYRICS = 1;
const CODE_BEAT = 2;
const CODE_TEMPO = 3;
const CODE_LANGUAGE = 4;
const CODE_RAGA = 5;
const CODE_DEITY = 6;
const CODE_ALIAS = 7;
const CODE_TITLE = 8;

const NON_ASCII_RE = /[^\x00-\x7f]/;
const ASCII_SPLIT_RE = /[^a-z0-9]+/;
const UNICODE_SPLIT_RE = /[\s\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e\u2000-\u206f\u00a0-\u00bf]+/;

const SPECIAL_QUERY_RE =
  /\b(?:karaoke|instrumental|veena|violin|flute|sitar|nadasudha|nada\s+sudha|episode|special)\b/i;

const INTENT_RAGA_RE = /^(?:raga|ragam|raaga)\s*(?::\s*|\s+)(.+)$/i;
const INTENT_DEITY_RE = /^deity\s*(?::\s*|\s+)(.+)$/i;
const INTENT_LANG_RE = /^(?:lang|language)\s*(?::\s*|\s+)(.+)$/i;
const INTENT_BEAT_RE = /^(?:beat|beats|tala|taal|talam)\s*(?::\s*|\s+)(.+)$/i;
const INTENT_TEMPO_RE = /^(?:tempo|speed|cadence|pace)\s*(?::\s*|\s+)(.+)$/i;

const CANONICAL_TEMPO_ALIASES: Record<string, CanonicalTempoValue> = {
  s: 'Slow',
  slow: 'Slow',
  'slow speed': 'Slow',
  '1st speed': 'Slow',
  'first speed': 'Slow',
  vilambit: 'Slow',
  ms: 'Medium Slow',
  'medium slow': 'Medium Slow',
  'med slow': 'Medium Slow',
  m: 'Medium',
  medium: 'Medium',
  med: 'Medium',
  moderate: 'Medium',
  'medium speed': 'Medium',
  '2nd speed': 'Medium',
  'second speed': 'Medium',
  mf: 'Medium Fast',
  'medium fast': 'Medium Fast',
  'med fast': 'Medium Fast',
  'mid fast': 'Medium Fast',
  f: 'Fast',
  fast: 'Fast',
  'fast speed': 'Fast',
  drut: 'Fast',
  upbeat: 'Fast',
  vf: 'Very Fast',
  'very fast': 'Very Fast',
  'veryfast': 'Very Fast',
  'super fast': 'Very Fast',
  'third speed': 'Very Fast',
  '3rd speed': 'Very Fast',
  'ati drut': 'Very Fast',
};

const CANONICAL_TEMPO_TO_KEY: Record<CanonicalTempoValue, string> = {
  Slow: 'slow',
  'Medium Slow': 'medium_slow',
  Medium: 'medium',
  'Medium Fast': 'medium_fast',
  Fast: 'fast',
  'Very Fast': 'very_fast',
};

const FACET_TEMPO_PHRASE_RE =
  /\b(?:medium[\s-]*(?:slow|fast)|med[\s-]*(?:slow|fast)|very[\s-]*fast|(?:first|1st|second|2nd|third|3rd)[\s-]*speed|ati[\s-]*drut|slow|medium|fast|vilambit|drut|upbeat)\b/gi;

const UNAMBIGUOUS_TEMPO_PHRASE_RE =
  /\b(?:medium[\s-]*(?:slow|fast)|med[\s-]*(?:slow|fast)|very[\s-]*fast|(?:first|1st|second|2nd|third|3rd)[\s-]*speed|ati[\s-]*drut|vilambit|drut)\b/i;

const BEAT_FAMILY_8_RE =
  /\b(?:8[\s-]*beats?|8beat|eight[\s-]*beats?|(?:keherw|keherv|keharw|kaharw|kaherw|kehrw)[a-z]*|adi(?:\s*(?:tala|taal|talam|beat))?|adital[a-z]*)\b/i;
const BEAT_FAMILY_6_RE = /\b(?:6[\s-]*beats?|6beat|six[\s-]*beats?|dadra|dadar)\b/i;
const BEAT_FAMILY_7_RE =
  /\b(?:7[\s-]*beats?|7beat|seven[\s-]*beats?|rupak[a-z]*|misra[\s-]*chapu|mishra[\s-]*chapu|misrachapu|mishrachapu)\b/i;
const BEAT_FAMILY_10_RE =
  /\b(?:10[\s-]*beats?|10beat|ten[\s-]*beats?|jhap[\s-]*(?:taal|tala|talam|beat)|jhaptaal|jhaptal)\b/i;

const DISTINCTIVE_BEAT_TOKENS: Record<string, readonly string[]> = {
  '8_beat': ['keherv', 'kaharv', 'kaherv', 'kehrv', 'adital'],
  '6_beat': ['dadr', 'dadar'],
  '7_beat': ['rupak', 'misracapu'],
  '10_beat': ['japtal'],
};

const FACET_BEAT_PHRASE_RE =
  /\b(?:(?:8|6|7|10|eight|six|seven|ten|\d+)[\s-]*beats?|(?:8|6|7|10)beat|(?:(?:keherw|keherv|keharw|kaharw|kaherw|kehrw)[a-z]*|dadra|dadar|rupak[a-z]*|misra[\s-]*chapu|mishra[\s-]*chapu|misrachapu|mishrachapu|adital[a-z]*|jhaptaal|jhaptal)(?:\s+(?:beats?|tala|taal|talam))?|(?:adi|jhap)\s+(?:beats?|tala|taal|talam))\b/gi;

const FACET_STOP_WORDS = new Set([
  'bhajan',
  'bhajans',
  'song',
  'songs',
  'track',
  'tracks',
  'in',
  'of',
  'raga',
  'ragam',
  'raaga',
  'language',
  'lang',
  'tempo',
  'speed',
  'cadence',
  'pace',
  'with',
  'for',
]);

const IGNORED_RAGA_COMPONENT_KEYS = new Set([
  '',
  'traditional',
  'unspecified',
  'pending sai rhythms sync',
  'unknown',
  'n a',
  'na',
  'major',
  'minor',
  'major and minor',
  'harmonic minor',
  'melodic minor',
  'natural minor',
  'pentatonic',
]);

const IDF_WEIGHTS: Record<string, number> = {};
for (const [k, v] of Object.entries(spec.idfWeights ?? {})) {
  const sk = indicPhoneticSkeleton(k);
  if (sk) IDF_WEIGHTS[sk] = Number(v);
}

function getSkeletonIdf(skel: string): number {
  return IDF_WEIGHTS[skel] ?? 1.0;
}

const NEGATIVE_PAIRS = new Set<string>();
{
  const rawPairs =
    (
      spec as typeof spec & {
        indicSkeleton?: { negativePairs?: string[][] };
      }
    ).indicSkeleton?.negativePairs ?? [];
  for (const pair of rawPairs) {
    if (Array.isArray(pair) && pair.length >= 2) {
      const a = String(pair[0] || '').trim().toLowerCase();
      const b = String(pair[1] || '').trim().toLowerCase();
      if (a && b) {
        NEGATIVE_PAIRS.add(a <= b ? `${a}__${b}` : `${b}__${a}`);
      }
    }
  }
}

function isNegativePair(a: string, b: string): boolean {
  if (NEGATIVE_PAIRS.size === 0) return false;
  return NEGATIVE_PAIRS.has(a <= b ? `${a}__${b}` : `${b}__${a}`);
}

/**
 * Extracts normalized raga family keys from Sai Rhythms / Hindustani / Carnatic raga labels.
 * Handles wrappers like `Major (Mohanam / Bhoop)`, `Minor (Natabhairavi)`, and `~ Shankarabharanam / Bilawal`
 * so equivalent ragas match cleanly across the catalog.
 */
export function extractRagaFamilyKeys(ragaName?: string | null): string[] {
  if (!ragaName) return [];
  let cleaned = ragaName
    .replace(/^[~\s]+/, '')
    .replace(/\b(?:major(?:\s+and\s+minor)?|minor)\s*\(([^)]+)\)/gi, '$1')
    .replace(/[()]/g, ' ')
    .trim();
  if (!cleaned) return [];

  const parts = cleaned
    .split(/[/,;]+/)
    .map((part) => normalizeRagaKey(part))
    .filter((k) => k.length > 0 && !IGNORED_RAGA_COMPONENT_KEYS.has(k));

  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const sk = part
      .split(/\s+/)
      .map((w) => indicPhoneticSkeleton(w))
      .filter(Boolean)
      .join(' ');
    if (sk && !seen.has(sk)) {
      seen.add(sk);
      out.push(sk);
    }
  }
  return out;
}

/** Formats a clean display name for a raga (strips leading `~` noise). */
function formatCleanRagaLabel(ragaName?: string | null): string {
  return (ragaName || '').replace(/^[~\s]+/, '').trim();
}

/**
 * Extracts canonical beat / tala family keys from a beat metadata string
 * (e.g. `"8 Beat / Keherwa / Adi"` -> `['8_beat']`, `"6 Beat / Dadra"` -> `['6_beat']`,
 * `"7 Beat / Rupak / Misrachapu"` -> `['7_beat']`, `"10 Beat / Jhap Taal"` -> `['10_beat']`).
 */
export function extractBeatFamilyKeys(beat?: string | null): string[] {
  if (!beat) return [];
  const cleaned = beat.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];

  const keys: string[] = [];
  const seen = new Set<string>();
  const addKey = (key: string) => {
    if (key && !seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  };

  if (BEAT_FAMILY_8_RE.test(cleaned)) addKey('8_beat');
  if (BEAT_FAMILY_6_RE.test(cleaned)) addKey('6_beat');
  if (BEAT_FAMILY_7_RE.test(cleaned)) addKey('7_beat');
  if (BEAT_FAMILY_10_RE.test(cleaned)) addKey('10_beat');

  if (keys.length === 0) {
    const numMatches = cleaned.matchAll(/\b(\d+)[\s-]*beats?\b/gi);
    for (const m of numMatches) {
      if (m[1]) addKey(`${m[1]}_beat`);
    }
  }
  return keys;
}

/**
 * Normalizes any raw tempo/cadence label (including legacy Sai Rhythms labels like `"Third Speed"` or `"Medium, Slow"`)
 * into one of the 6 canonical speed categories, preserving `"Medium Slow"` as a first-class bucket.
 */
export function normalizeCanonicalTempo(raw?: string | null): CanonicalTempoValue | null {
  if (!raw) return null;
  const cleaned = raw
    .toLowerCase()
    .replace(/[,_/-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  return CANONICAL_TEMPO_ALIASES[cleaned] ?? null;
}

/** Extracts canonical tempo family keys (e.g. `['medium_fast']`, `['very_fast']`) from a tempo string. */
export function extractTempoFamilyKeys(tempo?: string | null): string[] {
  const canonical = normalizeCanonicalTempo(tempo);
  if (!canonical) return [];
  return [CANONICAL_TEMPO_TO_KEY[canonical]];
}

function charBitmask(s: string): number {
  let mask = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i) - 97;
    if (code >= 0 && code < 26) {
      mask |= 1 << code;
    }
  }
  return mask;
}

function popcount32(x: number): number {
  let v = x - ((x >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function isVowelChar(ch: string): boolean {
  return ch === 'a' || ch === 'e' || ch === 'i' || ch === 'o' || ch === 'u';
}

// Reusable scratch rows for zero-allocation bounded Damerau-Levenshtein
const DL_ROW0 = new Uint8Array(64);
const DL_ROW1 = new Uint8Array(64);
const DL_ROW2 = new Uint8Array(64);

function boundedDamerauDistance(a: string, b: string, maxDist: number): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  if (m > 60 || n > 60) return maxDist + 1;
  if (a === b) return 0;

  for (let j = 0; j <= n; j++) {
    DL_ROW1[j] = j;
  }

  for (let i = 1; i <= m; i++) {
    DL_ROW2[0] = i;
    let rowMin = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cb = b.charCodeAt(j - 1);
      const cost = ca === cb ? 0 : 1;
      let best = DL_ROW1[j] + 1;
      const ins = DL_ROW2[j - 1] + 1;
      const sub = DL_ROW1[j - 1] + cost;
      if (ins < best) best = ins;
      if (sub < best) best = sub;
      if (
        i > 1 &&
        j > 1 &&
        ca === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === cb
      ) {
        const trans = DL_ROW0[j - 2] + 1;
        if (trans < best) best = trans;
      }
      DL_ROW2[j] = best;
      if (best < rowMin) rowMin = best;
    }
    if (rowMin > maxDist) return maxDist + 1;
    for (let j = 0; j <= n; j++) {
      DL_ROW0[j] = DL_ROW1[j];
      DL_ROW1[j] = DL_ROW2[j];
    }
  }
  return DL_ROW1[n];
}

function splitToRawWords(text: string): string[] {
  if (!text) return [];
  if (!NON_ASCII_RE.test(text)) {
    return text.toLowerCase().split(ASCII_SPLIT_RE).filter(Boolean);
  }
  const roman = containsIndicScript(text) ? transliterateIndicScriptToRoman(text) : text;
  return roman.toLowerCase().split(UNICODE_SPLIT_RE).filter(Boolean);
}

function lowerBound(arr: readonly string[], target: string): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function addPosting(map: Map<string, number[]>, key: string, docIdx: number): void {
  if (!key) return;
  let list = map.get(key);
  if (!list) {
    list = [docIdx];
    map.set(key, list);
    return;
  }
  if (list[list.length - 1] !== docIdx) {
    list.push(docIdx);
  }
}

export interface PreparedCatalogSearchIndex {
  readonly entries: readonly BhajanIndexEntry[];
  readonly titleTokenDocs: Map<string, number[]>;
  readonly titleBigramDocs: Map<string, number[]>;
  readonly aliasTokenDocs: Map<string, number[]>;
  readonly aliasBigramDocs: Map<string, number[]>;
  readonly deityTokenDocs: Map<string, number[]>;
  readonly ragaTokenDocs: Map<string, number[]>;
  readonly ragaKeyToDocs: Map<string, number[]>;
  readonly ragaEquivalents: Map<string, Set<string>>;
  readonly langTokenDocs: Map<string, number[]>;
  readonly beatKeyToDocs: Map<string, number[]>;
  readonly beatTokenDocs: Map<string, number[]>;
  readonly tempoKeyToDocs: Map<string, number[]>;
  readonly tempoTokenDocs: Map<string, number[]>;
  readonly lyricsTokenDocs: Map<string, number[]>;
  readonly lyricsBigramDocs: Map<string, number[]>;
  readonly vocab: string[];
  readonly vocabMasks: Int32Array;
  readonly titleBigramVocab: string[];
  readonly titleLower: string[];
  readonly titleSkels: string[][];
  readonly titleFlatSkel: string[];
  readonly deityLower: string[];
  readonly entryRagaKeys: string[][];
  readonly entryDeitySkels: string[][];
  readonly entryLangSkels: string[][];
  readonly qualityBoost: Float32Array;
  readonly isSpecial: Uint8Array;
}

const INDEX_CACHE = new WeakMap<readonly BhajanIndexEntry[], PreparedCatalogSearchIndex>();

/**
 * Compiles a compact in-memory inverted + compound + raga-family + bitmask-fuzzy search index
 * once per `BhajanIndexEntry[]` reference and caches it in a `WeakMap`.
 */
export function createBhajanSearchIndex(
  entries: readonly BhajanIndexEntry[],
): PreparedCatalogSearchIndex {
  const cached = INDEX_CACHE.get(entries);
  if (cached) return cached;

  const n = entries.length;
  const wordCache = new Map<string, string>();
  const fastSkel = (rawWord: string): string => {
    let sk = wordCache.get(rawWord);
    if (sk !== undefined) return sk;
    sk = indicPhoneticSkeleton(rawWord);
    wordCache.set(rawWord, sk);
    return sk;
  };

  const titleTokenDocs = new Map<string, number[]>();
  const titleBigramDocs = new Map<string, number[]>();
  const aliasTokenDocs = new Map<string, number[]>();
  const aliasBigramDocs = new Map<string, number[]>();
  const deityTokenDocs = new Map<string, number[]>();
  const ragaTokenDocs = new Map<string, number[]>();
  const ragaKeyToDocs = new Map<string, number[]>();
  const ragaEquivalents = new Map<string, Set<string>>();
  const langTokenDocs = new Map<string, number[]>();
  const beatKeyToDocs = new Map<string, number[]>();
  const beatTokenDocs = new Map<string, number[]>();
  const tempoKeyToDocs = new Map<string, number[]>();
  const tempoTokenDocs = new Map<string, number[]>();
  const lyricsTokenDocs = new Map<string, number[]>();
  const lyricsBigramDocs = new Map<string, number[]>();

  const vocabSet = new Set<string>();
  const titleBigramSet = new Set<string>();

  const titleLower = new Array<string>(n);
  const titleSkels = new Array<string[]>(n);
  const titleFlatSkel = new Array<string>(n);
  const deityLower = new Array<string>(n);
  const entryRagaKeys = new Array<string[]>(n);
  const entryDeitySkels = new Array<string[]>(n);
  const entryLangSkels = new Array<string[]>(n);
  const qualityBoost = new Float32Array(n);
  const isSpecial = new Uint8Array(n);

  const indexCompoundPairs = (
    rawWords: readonly string[],
    skels: readonly string[],
    bigramMap: Map<string, number[]>,
    docIdx: number,
    recordTitleBigram: boolean,
  ): void => {
    for (let k = 0; k < skels.length - 1; k++) {
      const s1 = skels[k];
      const s2 = skels[k + 1];
      if (!s1 || !s2) continue;
      const g1 = s1 + s2;
      addPosting(bigramMap, g1, docIdx);
      if (recordTitleBigram) titleBigramSet.add(g1);

      const raw1 = rawWords[k];
      const raw2 = rawWords[k + 1];
      if (raw1 && raw2 && raw1.length > 3 && raw1.endsWith('a')) {
        const g2 = fastSkel(raw1 + raw2);
        if (g2 && g2 !== g1) {
          addPosting(bigramMap, g2, docIdx);
          if (recordTitleBigram) titleBigramSet.add(g2);
        }
      }
    }
  };

  for (let i = 0; i < n; i++) {
    const e = entries[i];
    const tLow = (e.title || '').toLowerCase();
    titleLower[i] = tLow;

    const dLow = (e.deity || '').toLowerCase();
    deityLower[i] = dLow;

    const special = isSpecialOrInstrumentalTrack(e);
    isSpecial[i] = special ? 1 : 0;

    qualityBoost[i] =
      (e.recordingCount > 0 ? 15 : 0) +
      (e.hasDirectAudio ? 5 : 0) +
      (e.metadataSource === 'sairhythms_verified' ? 5 : 0) -
      Math.min(tLow.length, 60) * 0.05;

    // 1. Title tokens & compounds
    const tRaw = splitToRawWords(e.title || '');
    const tSk: string[] = [];
    const tKeptRaw: string[] = [];
    for (let j = 0; j < tRaw.length; j++) {
      const sk = fastSkel(tRaw[j]);
      if (sk) {
        tSk.push(sk);
        tKeptRaw.push(tRaw[j]);
        vocabSet.add(sk);
        addPosting(titleTokenDocs, sk, i);
      }
    }
    titleSkels[i] = tSk;
    titleFlatSkel[i] = tSk.join('');
    indexCompoundPairs(tKeptRaw, tSk, titleBigramDocs, i, true);

    // 2. Slug aliases (+ custom phoneticTokens fallback)
    if (e.slugAliases && e.slugAliases.length > 0) {
      for (let a = 0; a < e.slugAliases.length; a++) {
        const aRaw = splitToRawWords(e.slugAliases[a]);
        const aSk: string[] = [];
        const aKeptRaw: string[] = [];
        for (let j = 0; j < aRaw.length; j++) {
          const sk = fastSkel(aRaw[j]);
          if (sk) {
            aSk.push(sk);
            aKeptRaw.push(aRaw[j]);
            vocabSet.add(sk);
            addPosting(aliasTokenDocs, sk, i);
          }
        }
        indexCompoundPairs(aKeptRaw, aSk, aliasBigramDocs, i, true);
      }
    }
    if (e.phoneticTokens && e.phoneticTokens.length > 0) {
      for (let p = 0; p < e.phoneticTokens.length; p++) {
        const pt = e.phoneticTokens[p];
        if (!pt) continue;
        const sk = fastSkel(pt.toLowerCase());
        if (sk) {
          vocabSet.add(sk);
          addPosting(aliasTokenDocs, sk, i);
        }
      }
    }

    // 3. Deity (+ Anjaneya <-> Hanuman established product normalization)
    const dSkels: string[] = [];
    if (e.deity) {
      const dRaw = splitToRawWords(e.deity);
      for (let j = 0; j < dRaw.length; j++) {
        const sk = fastSkel(dRaw[j]);
        if (sk) {
          dSkels.push(sk);
          vocabSet.add(sk);
          addPosting(deityTokenDocs, sk, i);
          if (sk === 'hanuman') {
            vocabSet.add('anjaney');
            addPosting(deityTokenDocs, 'anjaney', i);
          } else if (sk === 'anjaney' || sk === 'anjane') {
            vocabSet.add('hanuman');
            addPosting(deityTokenDocs, 'hanuman', i);
          }
        }
      }
    }
    entryDeitySkels[i] = dSkels;

    // 4. Raga tokens + raga family keys + bidirectional equivalence graph for paired ragas
    const rKeys = extractRagaFamilyKeys(e.ragaName);
    entryRagaKeys[i] = rKeys;
    for (let k = 0; k < rKeys.length; k++) {
      addPosting(ragaKeyToDocs, rKeys[k], i);
    }
    if (rKeys.length === 2) {
      const [rkA, rkB] = rKeys;
      if (!rkA.startsWith('misr ') && !rkB.startsWith('misr ')) {
        let setA = ragaEquivalents.get(rkA);
        if (!setA) {
          setA = new Set<string>();
          ragaEquivalents.set(rkA, setA);
        }
        setA.add(rkB);
        let setB = ragaEquivalents.get(rkB);
        if (!setB) {
          setB = new Set<string>();
          ragaEquivalents.set(rkB, setB);
        }
        setB.add(rkA);
      }
    }
    if (e.ragaName) {
      const rRaw = splitToRawWords(e.ragaName);
      for (let j = 0; j < rRaw.length; j++) {
        const sk = fastSkel(rRaw[j]);
        if (sk) {
          vocabSet.add(sk);
          addPosting(ragaTokenDocs, sk, i);
        }
      }
    }

    // 5. Language
    const lSkels: string[] = [];
    if (e.language) {
      const lRaw = splitToRawWords(e.language);
      for (let j = 0; j < lRaw.length; j++) {
        const sk = fastSkel(lRaw[j]);
        if (sk) {
          lSkels.push(sk);
          vocabSet.add(sk);
          addPosting(langTokenDocs, sk, i);
        }
      }
    }
    entryLangSkels[i] = lSkels;

    // 5b. Beat / Tala canonical families & non-colliding tala tokens
    if (e.beat) {
      const bKeys = extractBeatFamilyKeys(e.beat);
      for (let k = 0; k < bKeys.length; k++) {
        const bk = bKeys[k];
        addPosting(beatKeyToDocs, bk, i);
        const distinctive = DISTINCTIVE_BEAT_TOKENS[bk];
        if (distinctive) {
          for (let t = 0; t < distinctive.length; t++) {
            const dTok = distinctive[t];
            vocabSet.add(dTok);
            addPosting(beatTokenDocs, dTok, i);
          }
        }
      }
    }

    // 5c. Natural cadence / tempo canonical families & tokens
    if (e.tempo) {
      const canonicalTempo = normalizeCanonicalTempo(e.tempo);
      if (canonicalTempo) {
        const tKeys = extractTempoFamilyKeys(canonicalTempo);
        for (let k = 0; k < tKeys.length; k++) {
          addPosting(tempoKeyToDocs, tKeys[k], i);
        }
        const tWords = splitToRawWords(canonicalTempo);
        for (let t = 0; t < tWords.length; t++) {
          const sk = fastSkel(tWords[t]);
          if (sk) {
            vocabSet.add(sk);
            addPosting(tempoTokenDocs, sk, i);
          }
        }
      }
    }

    // 6. Lyrics / searchText snippet (first 2 lines)
    if (e.searchText) {
      const sRaw = splitToRawWords(e.searchText);
      const sSk: string[] = [];
      const sKeptRaw: string[] = [];
      for (let j = 0; j < sRaw.length; j++) {
        const sk = fastSkel(sRaw[j]);
        if (sk) {
          sSk.push(sk);
          sKeptRaw.push(sRaw[j]);
          vocabSet.add(sk);
          addPosting(lyricsTokenDocs, sk, i);
        }
      }
      indexCompoundPairs(sKeptRaw, sSk, lyricsBigramDocs, i, false);
    }
  }

  const vocab = Array.from(vocabSet).sort();
  const vocabMasks = new Int32Array(vocab.length);
  for (let i = 0; i < vocab.length; i++) {
    vocabMasks[i] = charBitmask(vocab[i]);
  }
  const titleBigramVocab = Array.from(titleBigramSet).sort();

  const prepared: PreparedCatalogSearchIndex = {
    entries,
    titleTokenDocs,
    titleBigramDocs,
    aliasTokenDocs,
    aliasBigramDocs,
    deityTokenDocs,
    ragaTokenDocs,
    ragaKeyToDocs,
    ragaEquivalents,
    langTokenDocs,
    beatKeyToDocs,
    beatTokenDocs,
    tempoKeyToDocs,
    tempoTokenDocs,
    lyricsTokenDocs,
    lyricsBigramDocs,
    vocab,
    vocabMasks,
    titleBigramVocab,
    titleLower,
    titleSkels,
    titleFlatSkel,
    deityLower,
    entryRagaKeys,
    entryDeitySkels,
    entryLangSkels,
    qualityBoost,
    isSpecial,
  };

  // Release compilation-only wordCache so browser RAM isn't pinned across sessions
  wordCache.clear();

  INDEX_CACHE.set(entries, prepared);
  return prepared;
}

interface DocAccumulator {
  mask: number;
  scores: number[];
  fields: number[];
  bestField: number;
  intentMatched: boolean;
  fuzzyUsed: boolean;
}

function passesEntryFilters(
  entry: BhajanIndexEntry,
  deityLowerStr: string,
  deityFilterLow: string,
  onlyVerified: boolean,
): boolean {
  if (onlyVerified && entry.metadataSource !== 'sairhythms_verified') {
    return false;
  }
  if (deityFilterLow && deityFilterLow !== 'all') {
    const normalizedFilter = deityFilterLow === 'anjaneya' ? 'hanuman' : deityFilterLow;
    if (
      !deityLowerStr.includes(normalizedFilter) &&
      !(normalizedFilter === 'hanuman' && deityLowerStr.includes('anjaneya'))
    ) {
      return false;
    }
  }
  return true;
}

function checkTitleSequenceMatch(
  docTitleSkels: readonly string[],
  qSkels: readonly string[],
): { prefixOrdered: boolean; ordered: boolean; contiguous: boolean } {
  if (qSkels.length === 0 || docTitleSkels.length === 0) {
    return { prefixOrdered: false, ordered: false, contiguous: false };
  }

  let prefixOrdered = docTitleSkels.length >= qSkels.length;
  if (prefixOrdered) {
    for (let i = 0; i < qSkels.length; i++) {
      const isLast = i === qSkels.length - 1;
      if (isLast) {
        if (!docTitleSkels[i].startsWith(qSkels[i])) {
          prefixOrdered = false;
          break;
        }
      } else if (docTitleSkels[i] !== qSkels[i]) {
        prefixOrdered = false;
        break;
      }
    }
  }

  let contiguous = false;
  if (qSkels.length >= 2 && docTitleSkels.length >= qSkels.length) {
    for (let start = 0; start <= docTitleSkels.length - qSkels.length; start++) {
      let ok = true;
      for (let j = 0; j < qSkels.length; j++) {
        const isLast = j === qSkels.length - 1;
        if (isLast ? !docTitleSkels[start + j].startsWith(qSkels[j]) : docTitleSkels[start + j] !== qSkels[j]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        contiguous = true;
        break;
      }
    }
  }

  let qi = 0;
  for (let di = 0; di < docTitleSkels.length && qi < qSkels.length; di++) {
    const isLast = qi === qSkels.length - 1;
    if (isLast ? docTitleSkels[di].startsWith(qSkels[qi]) : docTitleSkels[di] === qSkels[qi]) {
      qi++;
    }
  }
  const ordered = qi === qSkels.length;

  return { prefixOrdered, ordered, contiguous };
}

interface LyricsProximityResult {
  isPhraseMatch: boolean;
  isOrdered: boolean;
  interveningWords: number;
}

function countInterveningWords(spans: readonly { start: number; end: number }[]): number {
  if (spans.length === 0) return Number.POSITIVE_INFINITY;
  let minStart = Number.POSITIVE_INFINITY;
  let maxEnd = -1;
  const covered = new Set<number>();
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i];
    if (s.start < minStart) minStart = s.start;
    if (s.end > maxEnd) maxEnd = s.end;
    for (let idx = s.start; idx <= s.end; idx++) {
      covered.add(idx);
    }
  }
  const totalWidth = maxEnd - minStart + 1;
  return Math.max(0, totalWidth - covered.size);
}

/**
 * Checks whether matched multi-word query tokens appear close together inside a single
 * lyric line / segment rather than scattered across separate lines of the bhajan.
 */
function evaluateLyricsPhraseProximity(
  searchText: string,
  qRawWords: readonly string[],
  qSkels: readonly string[],
  matchedTokenIndices: readonly number[],
  allowFuzzy: boolean,
  wordCache?: ReadonlyMap<string, string>,
): LyricsProximityResult {
  const k = matchedTokenIndices.length;
  if (k < 2 || !searchText) {
    return { isPhraseMatch: true, isOrdered: true, interveningWords: 0 };
  }

  const cachedSkel = (rawWord: string): string => {
    const hit = wordCache?.get(rawWord);
    return hit !== undefined ? hit : indicPhoneticSkeleton(rawWord);
  };

  // Precompute consecutive query glued compounds once per call
  const gluedPairs: Array<{
    tiA: number;
    tiB: number;
    g1: string;
    g2: string;
    isLastPair: boolean;
  }> = [];
  for (let m = 0; m < k - 1; m++) {
    const tiA = matchedTokenIndices[m];
    const tiB = matchedTokenIndices[m + 1];
    if (tiB !== tiA + 1) continue;
    const g1 = qSkels[tiA] + qSkels[tiB];
    const g2 = cachedSkel(qRawWords[tiA] + qRawWords[tiB]);
    gluedPairs.push({
      tiA,
      tiB,
      g1,
      g2,
      isLastPair: tiB === qSkels.length - 1,
    });
  }

  const maxOrderedGap = k === 2 ? 1 : k === 3 ? 2 : Math.min(3, k - 1);
  const maxUnorderedGap = k === 2 ? 0 : 1;

  let bestOrderedGap = Number.POSITIVE_INFINITY;
  let bestUnorderedGap = Number.POSITIVE_INFINITY;

  const segments = searchText.split(/[|\n]+/);
  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const seg = segments[segIdx].trim();
    if (!seg) continue;

    const rawWords = splitToRawWords(seg);
    const segRaw: string[] = [];
    const segSk: string[] = [];
    for (let j = 0; j < rawWords.length; j++) {
      const sk = cachedSkel(rawWords[j]);
      if (sk) {
        segRaw.push(rawWords[j]);
        segSk.push(sk);
      }
    }
    if (segSk.length === 0) continue;

    const occurrences = new Map<number, Array<{ start: number; end: number }>>();
    for (let m = 0; m < k; m++) {
      occurrences.set(matchedTokenIndices[m], []);
    }

    for (let m = 0; m < k; m++) {
      const ti = matchedTokenIndices[m];
      const qSk = qSkels[ti];
      const isLast = ti === qSkels.length - 1;
      const list = occurrences.get(ti)!;

      for (let p = 0; p < segSk.length; p++) {
        const dSk = segSk[p];
        if (dSk === qSk || (isLast && qSk.length >= 3 && dSk.startsWith(qSk))) {
          list.push({ start: p, end: p });
          continue;
        }
        if (allowFuzzy && qSk.length >= 4) {
          const maxD = qSk.length >= 7 ? 2 : 1;
          if (
            Math.abs(dSk.length - qSk.length) <= maxD &&
            !isNegativePair(qSk, dSk) &&
            boundedDamerauDistance(qSk, dSk, maxD) <= maxD
          ) {
            list.push({ start: p, end: p });
          }
        }
      }

      // Split compound in doc (only check adjacent pair when combined length is compatible)
      if (qSk.length >= 4) {
        for (let p = 0; p < segSk.length - 1; p++) {
          const sumLen = segSk[p].length + segSk[p + 1].length;
          if (!isLast && Math.abs(sumLen - qSk.length) > 2) continue;
          if (isLast && sumLen + 2 < qSk.length) continue;
          const dGlued1 = segSk[p] + segSk[p + 1];
          if (dGlued1 === qSk || (isLast && dGlued1.startsWith(qSk))) {
            list.push({ start: p, end: p + 1 });
            continue;
          }
          const dGlued2 = cachedSkel(segRaw[p] + segRaw[p + 1]);
          if (dGlued2 && (dGlued2 === qSk || (isLast && dGlued2.startsWith(qSk)))) {
            list.push({ start: p, end: p + 1 });
          }
        }
      }
    }

    // Glued compound in doc (e.g. query "japo rey" matching "Japore" in lyrics)
    for (let g = 0; g < gluedPairs.length; g++) {
      const { tiA, tiB, g1, g2, isLastPair } = gluedPairs[g];
      const listA = occurrences.get(tiA)!;
      const listB = occurrences.get(tiB)!;

      for (let p = 0; p < segSk.length; p++) {
        const dSk = segSk[p];
        const exactMatch = dSk === g1 || (g2 && dSk === g2);
        const prefixMatch =
          isLastPair &&
          g1.length >= 3 &&
          (dSk.startsWith(g1) || (g2 && g2.length >= 3 && dSk.startsWith(g2)));
        if (exactMatch || prefixMatch) {
          listA.push({ start: p, end: p });
          listB.push({ start: p, end: p });
        }
      }
    }

    let allPresentInSegment = true;
    for (let m = 0; m < k; m++) {
      const list = occurrences.get(matchedTokenIndices[m])!;
      if (list.length === 0) {
        allPresentInSegment = false;
        break;
      }
      list.sort((a, b) => a.start - b.start || a.end - b.end);
    }
    if (!allPresentInSegment) continue;

    // 1. Ordered minimum window
    const starts = occurrences.get(matchedTokenIndices[0])!;
    for (let s = 0; s < starts.length; s++) {
      const chain: Array<{ start: number; end: number }> = [starts[s]];
      let prev = starts[s];
      let complete = true;
      for (let m = 1; m < k; m++) {
        const candList = occurrences.get(matchedTokenIndices[m])!;
        let picked: { start: number; end: number } | undefined;
        for (let c = 0; c < candList.length; c++) {
          const cand = candList[c];
          if (cand.start > prev.end || (cand.start === prev.start && cand.end === prev.end)) {
            picked = cand;
            break;
          }
        }
        if (!picked) {
          complete = false;
          break;
        }
        chain.push(picked);
        prev = picked;
      }
      if (complete) {
        const gap = countInterveningWords(chain);
        if (gap < bestOrderedGap) bestOrderedGap = gap;
      }
    }

    // 2. Unordered minimum covering window
    const flat: Array<{ ti: number; start: number; end: number }> = [];
    for (let m = 0; m < k; m++) {
      const ti = matchedTokenIndices[m];
      const list = occurrences.get(ti)!;
      for (let c = 0; c < list.length; c++) {
        flat.push({ ti, start: list[c].start, end: list[c].end });
      }
    }
    flat.sort((a, b) => a.start - b.start || a.end - b.end);

    const activeSpanByTi = new Map<number, { start: number; end: number }>();
    const counts = new Map<number, number>();
    let coveredDistinct = 0;
    let left = 0;
    for (let right = 0; right < flat.length; right++) {
      const itemR = flat[right];
      const prevCount = counts.get(itemR.ti) ?? 0;
      if (prevCount === 0) coveredDistinct++;
      counts.set(itemR.ti, prevCount + 1);
      activeSpanByTi.set(itemR.ti, { start: itemR.start, end: itemR.end });

      while (coveredDistinct === k && left <= right) {
        const gap = countInterveningWords(Array.from(activeSpanByTi.values()));
        if (gap < bestUnorderedGap) bestUnorderedGap = gap;

        const itemL = flat[left];
        const nextCount = (counts.get(itemL.ti) ?? 1) - 1;
        counts.set(itemL.ti, nextCount);
        if (nextCount === 0) {
          coveredDistinct--;
          activeSpanByTi.delete(itemL.ti);
        } else {
          // Restore latest remaining occurrence in [left + 1 .. right] for itemL.ti
          for (let scan = right; scan > left; scan--) {
            if (flat[scan].ti === itemL.ti) {
              activeSpanByTi.set(itemL.ti, { start: flat[scan].start, end: flat[scan].end });
              break;
            }
          }
        }
        left++;
      }
    }
  }

  const orderedPass = bestOrderedGap <= maxOrderedGap;
  const unorderedPass = bestUnorderedGap <= maxUnorderedGap;
  return {
    isPhraseMatch: orderedPass || unorderedPass,
    isOrdered: orderedPass,
    interveningWords: orderedPass ? bestOrderedGap : bestUnorderedGap,
  };
}

function resolveRagaPhraseKeys(
  phrase: string,
  index: PreparedCatalogSearchIndex,
  expandEquivalents = true,
): string[] {
  const cleanPhrase = phrase
    .replace(/^(?:raga|ragam|raaga)\s+/i, '')
    .replace(/\s+(?:raga|ragam|raaga)$/i, '')
    .trim();
  if (!cleanPhrase) return [];

  const exactKeys = extractRagaFamilyKeys(cleanPhrase);
  const matched = new Set<string>();
  for (const k of exactKeys) {
    if (index.ragaKeyToDocs.has(k)) matched.add(k);
  }

  const phraseSkels = splitToRawWords(cleanPhrase)
    .map((w) => indicPhoneticSkeleton(w))
    .filter(Boolean);

  if (phraseSkels.length > 0 && !cleanPhrase.includes('/')) {
    const joined = phraseSkels.join(' ');
    for (const rKey of index.ragaKeyToDocs.keys()) {
      if (rKey === joined || rKey.startsWith(joined + ' ') || rKey.endsWith(' ' + joined)) {
        matched.add(rKey);
      }
    }
    if (matched.size === 0 && (joined === 'bupali' || joined === 'bopali')) {
      if (index.ragaKeyToDocs.has('bup')) matched.add('bup');
    }
    if (matched.size === 0 && joined.length >= 5) {
      for (const rKey of index.ragaKeyToDocs.keys()) {
        if (Math.abs(rKey.length - joined.length) <= 1 && boundedDamerauDistance(joined, rKey, 1) <= 1) {
          matched.add(rKey);
        }
      }
    }
  }

  if (expandEquivalents && matched.size > 0) {
    for (const rk of Array.from(matched)) {
      const eqs = index.ragaEquivalents.get(rk);
      if (eqs) {
        for (const eq of eqs) {
          if (index.ragaKeyToDocs.has(eq)) matched.add(eq);
        }
      }
    }
  }

  return Array.from(matched);
}

function resolveTempoPhraseKeys(
  phrase: string,
  index: PreparedCatalogSearchIndex,
): string[] {
  const clean = phrase.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const matched = new Set<string>();
  const direct = extractTempoFamilyKeys(clean);
  for (const k of direct) {
    if ((index.tempoKeyToDocs.get(k)?.length ?? 0) > 0) matched.add(k);
  }
  if (matched.size === 0) {
    const matches = clean.match(FACET_TEMPO_PHRASE_RE);
    if (matches) {
      for (const m of matches) {
        for (const k of extractTempoFamilyKeys(m)) {
          if ((index.tempoKeyToDocs.get(k)?.length ?? 0) > 0) matched.add(k);
        }
      }
    }
  }
  return Array.from(matched);
}

function resolveBeatPhraseKeys(
  phrase: string,
  index: PreparedCatalogSearchIndex,
  allowBareBeat = false,
): string[] {
  const cleanPhrase = phrase.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleanPhrase) return [];

  const candidates = new Set<string>();
  if (BEAT_FAMILY_8_RE.test(cleanPhrase)) candidates.add('8_beat');
  if (BEAT_FAMILY_6_RE.test(cleanPhrase)) candidates.add('6_beat');
  if (BEAT_FAMILY_7_RE.test(cleanPhrase)) candidates.add('7_beat');
  if (BEAT_FAMILY_10_RE.test(cleanPhrase)) candidates.add('10_beat');

  if (allowBareBeat) {
    const bareWords = splitToRawWords(cleanPhrase);
    for (const bw of bareWords) {
      if (bw === '8' || bw === 'eight' || bw === 'adi' || bw === 'keherwa' || bw === 'keherva' || bw === 'kaharwa') {
        candidates.add('8_beat');
      } else if (bw === '6' || bw === 'six' || bw === 'dadra' || bw === 'dadar') {
        candidates.add('6_beat');
      } else if (bw === '7' || bw === 'seven' || bw === 'rupak' || bw === 'misra' || bw === 'chapu' || bw === 'misrachapu') {
        candidates.add('7_beat');
      } else if (bw === '10' || bw === 'ten' || bw === 'jhap' || bw === 'jhaptaal' || bw === 'jhaptal') {
        candidates.add('10_beat');
      } else if (/^\d+$/.test(bw)) {
        candidates.add(`${bw}_beat`);
      }
    }
  } else {
    for (const k of extractBeatFamilyKeys(cleanPhrase)) {
      candidates.add(k);
    }
  }

  return Array.from(candidates).filter((k) => (index.beatKeyToDocs.get(k)?.length ?? 0) > 0);
}

/**
 * Parses a single connector-free facet phrase (one OR-branch) into its constituent facet atoms
 * (`beat`, `tempo`, `raga`, `deity`, `lang`). Returns `null` if any non-stopword token cannot be
 * classified as a known facet (preserving title/lyrics queries that happen to contain "and"/"or"/"in").
 */
function parseFacetBranchAtoms(
  branchRaw: string,
  index: PreparedCatalogSearchIndex,
  preferLangOverDeity: boolean,
): FacetAtom[] | null {
  const atoms: FacetAtom[] = [];
  const beatKeysSet = new Set<string>();
  const beatLabels: string[] = [];

  const afterBeat = branchRaw.replace(FACET_BEAT_PHRASE_RE, (matchedPhrase) => {
    const resolved = resolveBeatPhraseKeys(matchedPhrase, index, false);
    if (resolved.length === 0) return matchedPhrase;
    for (const bk of resolved) beatKeysSet.add(bk);
    beatLabels.push(matchedPhrase.trim());
    return ' ';
  });
  if (beatKeysSet.size > 0) {
    atoms.push({
      kind: 'beat',
      keys: Array.from(beatKeysSet),
      label: beatLabels.join(', '),
    });
  }

  const tempoKeysSet = new Set<string>();
  const tempoLabels: string[] = [];
  const remaining = afterBeat.replace(FACET_TEMPO_PHRASE_RE, (matchedPhrase) => {
    const resolved = resolveTempoPhraseKeys(matchedPhrase, index);
    if (resolved.length === 0) return matchedPhrase;
    for (const tk of resolved) tempoKeysSet.add(tk);
    tempoLabels.push(matchedPhrase.trim());
    return ' ';
  });
  if (tempoKeysSet.size > 0) {
    atoms.push({
      kind: 'tempo',
      keys: Array.from(tempoKeysSet),
      label: tempoLabels.join(', '),
    });
  }

  const spaceTokens = remaining
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/^[.,;:!?"'()]+|[.,;:!?"'()]+$/g, ''))
    .filter((t) => t.length > 0 && !FACET_STOP_WORDS.has(t.toLowerCase()));

  if (spaceTokens.length === 0) {
    return atoms;
  }

  const explicitRagaCue = /\b(?:raga|ragam|raaga)\b/i.test(branchRaw);
  const tryPhraseAsRaga = (phrase: string, label: string): boolean => {
    const rk = resolveRagaPhraseKeys(phrase, index, true);
    if (rk.length === 0) return false;
    atoms.push({ kind: 'raga', keys: rk, label });
    return true;
  };

  if (!spaceTokens.some((t) => t.includes('/'))) {
    const joinedWords = splitToRawWords(spaceTokens.join(' '));
    const singleSk = joinedWords.length === 1 ? indicPhoneticSkeleton(joinedWords[0]) : '';
    const isSingleDeity = Boolean(
      singleSk && (index.deityTokenDocs.get(singleSk)?.length ?? 0) > 0,
    );
    if ((preferLangOverDeity || explicitRagaCue || !isSingleDeity) && !explicitRagaCue && spaceTokens.length === 1) {
      if (preferLangOverDeity && tryPhraseAsRaga(joinedWords.join(' '), spaceTokens.join(' '))) {
        return atoms;
      }
    }
    if (explicitRagaCue && tryPhraseAsRaga(joinedWords.join(' '), spaceTokens.join(' '))) {
      return atoms;
    }
    if (!preferLangOverDeity && !isSingleDeity && tryPhraseAsRaga(joinedWords.join(' '), spaceTokens.join(' '))) {
      return atoms;
    }
  }

  const deitySkels: string[] = [];
  const deityLabels: string[] = [];
  const leftover: string[] = [];

  for (const tok of spaceTokens) {
    if (tok.includes('/')) {
      if (tryPhraseAsRaga(tok, tok)) continue;
    }
    const rawWords = splitToRawWords(tok);
    for (const w of rawWords) {
      if (FACET_STOP_WORDS.has(w)) continue;
      const sk = indicPhoneticSkeleton(w);
      if (!sk) return null;

      const isLang = sk.length >= 3 && (index.langTokenDocs.get(sk)?.length ?? 0) > 0;
      const isDeity = (index.deityTokenDocs.get(sk)?.length ?? 0) > 0;

      if (preferLangOverDeity ? isLang : isLang && !isDeity) {
        atoms.push({ kind: 'lang', skel: sk, label: w });
      } else if (isDeity && !(preferLangOverDeity && explicitRagaCue)) {
        if (!deitySkels.includes(sk)) deitySkels.push(sk);
        deityLabels.push(w);
      } else {
        leftover.push(w);
      }
    }
  }

  if (deitySkels.length > 0) {
    atoms.push({ kind: 'deity', skels: deitySkels, label: deityLabels.join(' ') });
  }

  if (leftover.length > 0) {
    if (!tryPhraseAsRaga(leftover.join(' '), leftover.join(' '))) {
      return null;
    }
  }

  return atoms;
}

/**
 * Parses natural-language and boolean devotional facet queries like:
 *   - "Shiva Bhajans in Mohanam"
 *   - "japanese and 7 beat"
 *   - "devi and mohanam" / "devi mohanam/bhoop"
 *   - "devi or krishna" / "devi or krishna in mohanam"
 *   - "slow or medium devi" / "very fast bhajans"
 * Returns `null` for normal bhajan titles (e.g. "In Times Like This", "Hari Bhajan Bina", "Adi Narayana").
 */
function parseNaturalFacetQuery(
  rawQuery: string,
  index: PreparedCatalogSearchIndex,
): ParsedFacetQuery | null {
  const clean = rawQuery.trim().replace(/\s+/g, ' ');
  if (!clean) return null;

  const hasBooleanConjunction = /\s+(?:and|or)\s+/i.test(clean);
  if (
    /^(?:raga|ragam|raaga|deity|lang|language|beat|beats|tala|taal|talam|tempo|speed|cadence|pace)\s*:/i.test(
      clean,
    ) &&
    !hasBooleanConjunction
  ) {
    return null;
  }

  const hasFacetTrigger = /\b(?:bhajan|bhajans|song|songs|track|tracks)\b/i.test(clean);
  const hasConnector = /\s+(?:in|with)\s+/i.test(clean);
  const hasBeatCue = /\b(?:beat|beats|tala|taal|talam)\b/i.test(clean);
  const hasUnambiguousTempoCue = UNAMBIGUOUS_TEMPO_PHRASE_RE.test(clean);
  const hasSlashRagaCue = /\b[a-z]+\s*\/\s*[a-z]+\b/i.test(clean);
  const hasExplicitTrigger =
    hasFacetTrigger ||
    hasConnector ||
    hasBooleanConjunction ||
    hasBeatCue ||
    hasUnambiguousTempoCue ||
    hasSlashRagaCue;
  const wordCount = clean.split(' ').length;

  if (!hasExplicitTrigger && wordCount < 2) {
    return null;
  }

  // Explicit intent prefixes without bhajan/connector/conjunction words go to dedicated intent matcher
  if (
    /^(?:raga|ragam|raaga|deity|lang|language|beat|beats|tala|taal|talam|tempo|speed|cadence|pace)\s+/i.test(
      clean,
    ) &&
    !hasFacetTrigger &&
    !hasConnector &&
    !hasBooleanConjunction
  ) {
    return null;
  }

  const andParts = clean.split(/\s+(?:and|in|with)\s+/i);
  const groups: FacetAtom[][] = [];
  let hasExplicitOr = false;

  for (let pIdx = 0; pIdx < andParts.length; pIdx++) {
    const partRaw = andParts[pIdx].trim();
    if (!partRaw) continue;

    const orParts = partRaw
      .split(/\s+or\s+/i)
      .map((s) => s.trim())
      .filter(Boolean);
    if (orParts.length === 0) continue;

    if (orParts.length === 1) {
      const preferLang = pIdx > 0 && /\s+(?:in|with)\s+/i.test(clean);
      const branchAtoms = parseFacetBranchAtoms(orParts[0], index, preferLang);
      if (!branchAtoms) return null;
      if (branchAtoms.length === 0) continue;
      for (const atom of branchAtoms) {
        groups.push([atom]);
      }
      continue;
    }

    hasExplicitOr = true;
    const parsedBranches: FacetAtom[][] = [];
    for (let oIdx = 0; oIdx < orParts.length; oIdx++) {
      const preferLang = pIdx > 0 && oIdx === 0 && /\s+(?:in|with)\s+/i.test(clean);
      const bAtoms = parseFacetBranchAtoms(orParts[oIdx], index, preferLang);
      if (!bAtoms || bAtoms.length === 0) return null;
      parsedBranches.push(bAtoms);
    }

    // Lift shared trailing modifier from queries like "slow or medium devi" -> (slow OR medium) AND devi
    let liftedSuffix: FacetAtom[] = [];
    const lastBranch = parsedBranches[parsedBranches.length - 1];
    if (
      lastBranch.length >= 2 &&
      parsedBranches.slice(0, -1).every((b) => b.length === 1 && b[0].kind === lastBranch[0].kind)
    ) {
      liftedSuffix = lastBranch.slice(1);
      parsedBranches[parsedBranches.length - 1] = [lastBranch[0]];
    }

    // Lift shared leading modifier from queries like "devi slow or medium" -> devi AND (slow OR medium)
    let liftedPrefix: FacetAtom[] = [];
    const firstBranch = parsedBranches[0];
    if (
      firstBranch.length >= 2 &&
      parsedBranches
        .slice(1)
        .every((b) => b.length === 1 && b[0].kind === firstBranch[firstBranch.length - 1].kind)
    ) {
      liftedPrefix = firstBranch.slice(0, -1);
      parsedBranches[0] = [firstBranch[firstBranch.length - 1]];
    }

    for (const pre of liftedPrefix) groups.push([pre]);
    const orGroup: FacetAtom[] = parsedBranches.map((b) =>
      b.length === 1
        ? b[0]
        : { kind: 'compound', atoms: b, label: b.map((a) => a.label).join(' + ') },
    );
    groups.push(orGroup);
    for (const suf of liftedSuffix) groups.push([suf]);
  }

  if (groups.length === 0) return null;
  if (!hasFacetTrigger && !hasExplicitOr && groups.length < 2 && !hasBeatCue && !hasUnambiguousTempoCue) {
    return null;
  }
  if (!hasExplicitTrigger) {
    const flatAtoms = groups.flatMap((g) => g);
    const distinctKinds = new Set(
      flatAtoms.flatMap((a) => (a.kind === 'compound' ? a.atoms.map((c) => c.kind) : [a.kind])),
    );
    const hasNonDeityFacet =
      distinctKinds.has('raga') ||
      distinctKinds.has('beat') ||
      distinctKinds.has('tempo') ||
      distinctKinds.has('lang');
    if (groups.length < 2 || distinctKinds.size < 2 || !hasNonDeityFacet) {
      return null;
    }
    const cleanLow = clean.toLowerCase();
    if (index.titleLower.some((t) => t === cleanLow || t.startsWith(`${cleanLow} `))) {
      return null;
    }
  }

  return { groups, hasExplicitOr };
}

function getDocsForFacetAtom(
  atom: FacetAtom,
  index: PreparedCatalogSearchIndex,
): Set<number> {
  if (atom.kind === 'deity') {
    if (atom.skels.length === 0) return new Set();
    let base = new Set(index.deityTokenDocs.get(atom.skels[0]) ?? []);
    for (let i = 1; i < atom.skels.length; i++) {
      const next = new Set(index.deityTokenDocs.get(atom.skels[i]) ?? []);
      base = new Set([...base].filter((d) => next.has(d)));
    }
    return base;
  }
  if (atom.kind === 'raga') {
    const out = new Set<number>();
    for (const rk of atom.keys) {
      for (const d of index.ragaKeyToDocs.get(rk) ?? []) out.add(d);
    }
    return out;
  }
  if (atom.kind === 'beat') {
    const out = new Set<number>();
    for (const bk of atom.keys) {
      for (const d of index.beatKeyToDocs.get(bk) ?? []) out.add(d);
    }
    return out;
  }
  if (atom.kind === 'tempo') {
    const out = new Set<number>();
    for (const tk of atom.keys) {
      for (const d of index.tempoKeyToDocs.get(tk) ?? []) out.add(d);
    }
    return out;
  }
  if (atom.kind === 'lang') {
    return new Set(index.langTokenDocs.get(atom.skel) ?? []);
  }
  // compound: intersection of child atoms
  if (atom.atoms.length === 0) return new Set();
  const childSets = atom.atoms.map((a) => getDocsForFacetAtom(a, index));
  childSets.sort((a, b) => a.size - b.size);
  const out = new Set<number>();
  for (const d of childSets[0]) {
    let ok = true;
    for (let i = 1; i < childSets.length; i++) {
      if (!childSets[i].has(d)) {
        ok = false;
        break;
      }
    }
    if (ok) out.add(d);
  }
  return out;
}

function getDocsForOrGroup(
  group: readonly FacetAtom[],
  index: PreparedCatalogSearchIndex,
): Set<number> {
  if (group.length === 1) return getDocsForFacetAtom(group[0], index);
  const out = new Set<number>();
  for (const branch of group) {
    for (const d of getDocsForFacetAtom(branch, index)) {
      out.add(d);
    }
  }
  return out;
}

function buildSameRagaSuggestions(params: {
  index: PreparedCatalogSearchIndex;
  mainMatches: readonly BhajanSearchMatch[];
  allMainMatchIds: ReadonlySet<string>;
  deityFilterLow: string;
  onlyVerified: boolean;
  ragaLimit: number;
  facetQuery: ParsedFacetQuery | null;
  intent: SearchIntent;
  wantsSpecial: boolean;
}): {
  ragaProximityResults: BhajanRagaProximityMatch[];
  allRagaProximityEntries: BhajanIndexEntry[];
  totalRagaMatches: number;
  seedRagas: string[];
  ragaContextLabel: string | null;
} {
  const {
    index,
    mainMatches,
    allMainMatchIds,
    deityFilterLow,
    onlyVerified,
    ragaLimit,
    facetQuery,
    intent,
    wantsSpecial,
  } = params;

  const empty = {
    ragaProximityResults: [],
    allRagaProximityEntries: [],
    totalRagaMatches: 0,
    seedRagas: [],
    ragaContextLabel: null,
  };

  if (mainMatches.length === 0 || ragaLimit <= 0) {
    return empty;
  }

  // Suppress Same-Raga box for ALL generic facet or intent browse queries
  if (intent !== null || facetQuery !== null) {
    return empty;
  }

  // Show Same-Raga ONLY when at least one top search hit matched a bhajan's title, alias, or lyrics
  const topTitleOrLyricMatches = mainMatches
    .slice(0, 5)
    .filter(
      (m) =>
        m.matchedField === 'title' ||
        m.matchedField === 'alias' ||
        m.matchedField === 'lyrics',
    );
  if (topTitleOrLyricMatches.length === 0) {
    return empty;
  }

  // Gather weighted seed raga keys from top specific bhajan hits
  const ragaWeights = new Map<string, { weight: number; displayLabel: string }>();
  const seedDeities = new Set<string>();
  const seedLangs = new Set<string>();

  for (let i = 0; i < topTitleOrLyricMatches.length; i++) {
    const m = topTitleOrLyricMatches[i];
    const rankWeight = Math.max(1, 5 - i);
    const rKeys = extractRagaFamilyKeys(m.entry.ragaName);
    const label = formatCleanRagaLabel(m.entry.ragaName);
    for (const rk of rKeys) {
      const prev = ragaWeights.get(rk);
      ragaWeights.set(rk, {
        weight: (prev?.weight ?? 0) + rankWeight,
        displayLabel: prev?.displayLabel || label || rk,
      });
    }
    if (i < 3) {
      for (const w of splitToRawWords(m.entry.deity || '')) {
        const sk = indicPhoneticSkeleton(w);
        if (sk && sk !== 'universal') seedDeities.add(sk);
      }
      for (const w of splitToRawWords(m.entry.language || '')) {
        const sk = indicPhoneticSkeleton(w);
        if (sk) seedLangs.add(sk);
      }
    }
  }

  if (ragaWeights.size === 0) {
    return empty;
  }

  // Keep up to top 3 strongest seed ragas
  const rankedSeedKeys = Array.from(ragaWeights.entries())
    .sort((a, b) => b[1].weight - a[1].weight)
    .slice(0, 3);

  const candidateScores = new Map<
    number,
    { score: number; sharedRagaKey: string; ragaLabel: string }
  >();

  for (const [rKey, info] of rankedSeedKeys) {
    const docs = index.ragaKeyToDocs.get(rKey);
    if (!docs) continue;
    for (let i = 0; i < docs.length; i++) {
      const docIdx = docs[i];
      const entry = index.entries[docIdx];
      if (allMainMatchIds.has(entry.id)) continue;
      if (!passesEntryFilters(entry, index.deityLower[docIdx], deityFilterLow, onlyVerified)) {
        continue;
      }
      if (index.isSpecial[docIdx] && !wantsSpecial) continue;

      let score = info.weight * 20;
      const dSkels = index.entryDeitySkels[docIdx];
      if (dSkels.some((d) => seedDeities.has(d))) score += 18;
      const lSkels = index.entryLangSkels[docIdx];
      if (lSkels.some((l) => seedLangs.has(l))) score += 22;
      score += index.qualityBoost[docIdx];

      const prev = candidateScores.get(docIdx);
      const ragaLabel = formatCleanRagaLabel(entry.ragaName) || info.displayLabel;
      if (!prev || score > prev.score) {
        candidateScores.set(docIdx, { score, sharedRagaKey: rKey, ragaLabel });
      }
    }
  }

  if (candidateScores.size === 0) {
    return empty;
  }

  const sortedAll: BhajanRagaProximityMatch[] = Array.from(candidateScores.entries())
    .map(([docIdx, meta]) => ({
      entry: index.entries[docIdx],
      ragaLabel: meta.ragaLabel,
      sharedRagaKey: meta.sharedRagaKey,
      score: Math.round(meta.score * 100) / 100,
    }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const cmp = a.entry.title.localeCompare(b.entry.title);
      if (cmp !== 0) return cmp;
      return a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0;
    });

  // Deduplicate display labels for seedRagas
  const seedRagas: string[] = [];
  const seenLabels = new Set<string>();
  for (const [, info] of rankedSeedKeys) {
    const lbl = info.displayLabel;
    if (lbl && !seenLabels.has(lbl.toLowerCase())) {
      seenLabels.add(lbl.toLowerCase());
      seedRagas.push(lbl);
    }
  }

  const topRagaSummary = seedRagas.slice(0, 2).join(' · ');
  const ragaContextLabel = topRagaSummary
    ? `Same Raga as top results · ${topRagaSummary}`
    : null;

  return {
    ragaProximityResults: sortedAll.slice(0, ragaLimit),
    allRagaProximityEntries: sortedAll.map((m) => m.entry),
    totalRagaMatches: sortedAll.length,
    seedRagas,
    ragaContextLabel,
  };
}

function buildCloseEnoughFallback(params: {
  index: PreparedCatalogSearchIndex;
  qRawWords: readonly string[];
  qSkels: readonly string[];
  cleanQueryLower: string;
  facetQuery: ParsedFacetQuery | null;
  deityFilterLow: string;
  onlyVerified: boolean;
  closeLimit: number;
  wantsSpecial: boolean;
}): BhajanCloseMatch[] {
  const {
    index,
    qRawWords,
    qSkels,
    cleanQueryLower,
    facetQuery,
    deityFilterLow,
    onlyVerified,
    closeLimit,
    wantsSpecial,
  } = params;

  if (closeLimit <= 0) return [];

  // Case 1: Combined facet query had 0 exact intersection (e.g. "Hanuman bhajans in Hamsadhwani")
  if (facetQuery && facetQuery.groups.length >= 2) {
    const out: BhajanCloseMatch[] = [];
    const seen = new Set<number>();
    const addFacetPool = (docs: Iterable<number>, label: string, maxTake: number, bonus: number) => {
      const scoredDocs = Array.from(docs)
        .filter((docIdx) => {
          if (seen.has(docIdx)) return false;
          if (index.isSpecial[docIdx] && !wantsSpecial) return false;
          return passesEntryFilters(index.entries[docIdx], index.deityLower[docIdx], deityFilterLow, onlyVerified);
        })
        .sort((a, b) => index.qualityBoost[b] - index.qualityBoost[a])
        .slice(0, maxTake);
      for (const docIdx of scoredDocs) {
        seen.add(docIdx);
        out.push({
          entry: index.entries[docIdx],
          score: bonus + index.qualityBoost[docIdx],
          matchedTerms: [label],
          closeReason: `Matched: ${label}`,
        });
      }
    };

    const half = Math.max(2, Math.ceil(closeLimit / facetQuery.groups.length));
    for (let g = 0; g < facetQuery.groups.length; g++) {
      const group = facetQuery.groups[g];
      const groupDocs = getDocsForOrGroup(group, index);
      const groupLabel = group.map((b) => b.label).join(' or ');
      addFacetPool(groupDocs, groupLabel, half, 200 - g * 5);
    }
    return out.slice(0, closeLimit);
  }

  // Case 2: Multi-word query (>= 2 non-filler tokens) -> require >= 2 distinct matched words (at least 1 non-stopword)
  const effectivePairs: Array<{ raw: string; skel: string }> = [];
  const seenSk = new Set<string>();
  for (let i = 0; i < qSkels.length; i++) {
    const rw = qRawWords[i] || qSkels[i];
    if (FACET_STOP_WORDS.has(rw)) continue;
    const sk = qSkels[i];
    if (!sk || seenSk.has(sk)) continue;
    seenSk.add(sk);
    effectivePairs.push({ raw: rw, skel: sk });
  }

  if (effectivePairs.length >= 2) {
    const docHits = new Map<
      number,
      {
        titleTerms: Set<string>;
        otherTerms: Set<string>;
        idfSum: number;
        hasDistinctive: boolean;
      }
    >();

    const recordClose = (docIdx: number, termLabel: string, idf: number, inTitle: boolean) => {
      let rec = docHits.get(docIdx);
      if (!rec) {
        rec = { titleTerms: new Set(), otherTerms: new Set(), idfSum: 0, hasDistinctive: false };
        docHits.set(docIdx, rec);
      }
      const already = rec.titleTerms.has(termLabel) || rec.otherTerms.has(termLabel);
      if (inTitle) {
        rec.titleTerms.add(termLabel);
        rec.otherTerms.delete(termLabel);
      } else if (!rec.titleTerms.has(termLabel)) {
        rec.otherTerms.add(termLabel);
      }
      if (!already) {
        rec.idfSum += idf;
        if (idf >= 0.8) rec.hasDistinctive = true;
      }
    };

    for (const { raw, skel } of effectivePairs) {
      const idf = getSkeletonIdf(skel);
      const tDocs = index.titleTokenDocs.get(skel);
      if (tDocs) for (const d of tDocs) recordClose(d, raw, idf, true);
      const aDocs = index.aliasTokenDocs.get(skel);
      if (aDocs) for (const d of aDocs) recordClose(d, raw, idf, true);
      const lDocs = index.lyricsTokenDocs.get(skel);
      if (lDocs) for (const d of lDocs) recordClose(d, raw, idf, false);

      // Also check 1-edit fuzzy neighbors for 5+ char tokens when exact hits are sparse
      if (skel.length >= 5 && (!tDocs || tDocs.length < 3)) {
        const qMask = charBitmask(skel);
        for (let vIdx = 0; vIdx < index.vocab.length; vIdx++) {
          const cand = index.vocab[vIdx];
          if (cand === skel || Math.abs(cand.length - skel.length) > 1) continue;
          if (popcount32(qMask ^ index.vocabMasks[vIdx]) > 2) continue;
          if (isNegativePair(skel, cand)) continue;
          if (boundedDamerauDistance(skel, cand, 1) <= 1) {
            const ftDocs = index.titleTokenDocs.get(cand);
            if (ftDocs) for (const d of ftDocs) recordClose(d, raw, idf * 0.8, true);
          }
        }
      }
    }

    const candidates: BhajanCloseMatch[] = [];
    for (const [docIdx, rec] of docHits.entries()) {
      const totalMatched = rec.titleTerms.size + rec.otherTerms.size;
      if (totalMatched < 2 || !rec.hasDistinctive) continue;
      const entry = index.entries[docIdx];
      if (!passesEntryFilters(entry, index.deityLower[docIdx], deityFilterLow, onlyVerified)) {
        continue;
      }
      const matchedTerms = [...rec.titleTerms, ...rec.otherTerms];
      const score =
        rec.titleTerms.size * 120 +
        rec.otherTerms.size * 50 +
        rec.idfSum * 40 +
        index.qualityBoost[docIdx] +
        (!index.isSpecial[docIdx] && !wantsSpecial ? 10 : 0);

      candidates.push({
        entry,
        score: Math.round(score * 100) / 100,
        matchedTerms,
        closeReason: `Matched: ${matchedTerms.slice(0, 3).join(', ')}`,
      });
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title));
      return candidates.slice(0, closeLimit);
    }
  }

  // Case 3: Single-word or severe-typo near-miss (interior title substring OR wider bounded fuzzy)
  const primarySkel = effectivePairs[0]?.skel || qSkels[0] || '';
  const primaryRaw = effectivePairs[0]?.raw || qRawWords[0] || cleanQueryLower;
  if (primarySkel.length >= 4) {
    const scoredMap = new Map<number, { score: number; reason: string }>();

    // 3a. Interior substring containment in title (e.g. "natara" inside "Nataraja", "ranjani" inside "Shivaranjani")
    if (cleanQueryLower.length >= 4) {
      for (let docIdx = 0; docIdx < index.entries.length; docIdx++) {
        if (
          index.titleLower[docIdx].includes(cleanQueryLower) ||
          index.titleFlatSkel[docIdx].includes(primarySkel)
        ) {
          const entry = index.entries[docIdx];
          if (!passesEntryFilters(entry, index.deityLower[docIdx], deityFilterLow, onlyVerified)) {
            continue;
          }
          scoredMap.set(docIdx, {
            score: 180 + index.qualityBoost[docIdx],
            reason: `Contains "${primaryRaw}"`,
          });
        }
      }
    }

    // 3b. Wider bounded Damerau on title vocabulary (maxD=2 for len 5..8, maxD=3 for len >= 9)
    if (primarySkel.length >= 5 && scoredMap.size < closeLimit) {
      const maxD = primarySkel.length >= 9 ? 3 : 2;
      const qMask = charBitmask(primarySkel);
      for (let vIdx = 0; vIdx < index.vocab.length; vIdx++) {
        const cand = index.vocab[vIdx];
        if (cand === primarySkel || Math.abs(cand.length - primarySkel.length) > maxD) continue;
        if (popcount32(qMask ^ index.vocabMasks[vIdx]) > maxD * 2) continue;
        if (isNegativePair(primarySkel, cand)) continue;
        const dist = boundedDamerauDistance(primarySkel, cand, maxD);
        if (dist <= maxD) {
          const tDocs = index.titleTokenDocs.get(cand);
          if (!tDocs) continue;
          const base = 150 - dist * 25;
          for (const docIdx of tDocs) {
            const entry = index.entries[docIdx];
            if (!passesEntryFilters(entry, index.deityLower[docIdx], deityFilterLow, onlyVerified)) {
              continue;
            }
            const nextScore = base + index.qualityBoost[docIdx];
            const prev = scoredMap.get(docIdx);
            if (!prev || nextScore > prev.score) {
              scoredMap.set(docIdx, { score: nextScore, reason: 'Similar spelling in title' });
            }
          }
        }
      }
    }

    return Array.from(scoredMap.entries())
      .map(([docIdx, info]) => ({
        entry: index.entries[docIdx],
        score: Math.round(info.score * 100) / 100,
        matchedTerms: [primaryRaw],
        closeReason: info.reason,
      }))
      .sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title))
      .slice(0, closeLimit);
  }

  return [];
}

/**
 * Searches `BhajanIndexEntry` records using Indic phonetic skeletons, 9-script Unicode
 * transliteration, natural facet queries ("Shiva bhajans in Mohanam"), bidirectional
 * compound matching, live prefix typing, bounded fuzzy fallback, deterministic tiered
 * relevance ranking, same-Raga recommendations, and close-enough zero-hit fallbacks.
 */
export function searchBhajanIndexEntries(
  entries: readonly BhajanIndexEntry[],
  rawQuery: string,
  options: BhajanSearchOptions = {},
): BhajanSearchResult {
  const limit = Math.max(1, options.limit ?? 20);
  const ragaLimit = Math.max(0, options.ragaLimit ?? 6);
  const closeLimit = Math.max(0, options.closeLimit ?? 6);
  const deityFilterLow = (options.deity || 'All').trim().toLowerCase();
  const onlyVerified = options.onlyVerified === true;

  const trimmedRaw = (rawQuery || '').trim();
  if (!trimmedRaw) {
    const matched: BhajanSearchMatch[] = [];
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (passesEntryFilters(entry, (entry.deity || '').toLowerCase(), deityFilterLow, onlyVerified)) {
        matched.push({ entry, score: 0, matchedField: 'title' });
      }
    }
    return {
      results: matched.slice(0, limit),
      totalMatches: matched.length,
      allMatchedEntries: matched.map((m) => m.entry),
      ragaProximityResults: [],
      allRagaProximityEntries: [],
      totalRagaMatches: 0,
      seedRagas: [],
      ragaContextLabel: null,
      closeEnoughResults: [],
    };
  }

  const index = createBhajanSearchIndex(entries);
  const endsWithSpace = /\s$/.test(rawQuery);
  const romanizedRaw = containsIndicScript(trimmedRaw)
    ? transliterateIndicScriptToRoman(trimmedRaw)
    : trimmedRaw;

  // Step 0: Check natural multi-facet devotional queries ("Shiva bhajans in Mohanam", "keherwa beat bhajans in bhoop")
  const facetQuery = parseNaturalFacetQuery(romanizedRaw, index);
  const wantsSpecial = SPECIAL_QUERY_RE.test(romanizedRaw);

  // Step 0b: Check natural mood / time-of-day / difficulty / practice queries
  // (e.g. "morning vibe bhajans", "soul stirring shiva", "beginner ganesha", "practice karaoke")
  const vibeIntent = parseVibeQueryIntent(romanizedRaw);
  if (hasVibeIntent(vibeIntent) && !facetQuery) {
    const residual = vibeIntent.residualQuery.trim();
    if (!residual) {
      const vibeScored: BhajanSearchMatch[] = [];
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (!passesEntryFilters(entry, index.deityLower[i], deityFilterLow, onlyVerified)) {
          continue;
        }
        const vScore = scoreEntryVibeMatch(entry, vibeIntent);
        if (vScore <= 0) continue;
        const audioBonus = entry.hasDirectAudio ? 12 : entry.recordingCount > 0 ? 6 : 0;
        const score =
          Math.round(
            (700 + vScore + audioBonus + index.qualityBoost[i] + (!index.isSpecial[i] && !wantsSpecial ? 10 : 0)) *
              100,
          ) / 100;
        vibeScored.push({ entry, score, matchedField: 'raga' });
      }
      if (vibeScored.length > 0) {
        vibeScored.sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          return a.entry.title.localeCompare(b.entry.title);
        });
        return {
          results: vibeScored.slice(0, limit),
          totalMatches: vibeScored.length,
          allMatchedEntries: vibeScored.map((m) => m.entry),
          ragaProximityResults: [],
          allRagaProximityEntries: [],
          totalRagaMatches: 0,
          seedRagas: [],
          ragaContextLabel: null,
          closeEnoughResults: [],
        };
      }
    } else if (residual.toLowerCase() !== romanizedRaw.toLowerCase()) {
      const baseRes = searchBhajanIndexEntries(entries, residual, {
        ...options,
        limit: entries.length,
        ragaLimit: 0,
        closeLimit: 0,
      });
      const combined = baseRes.results
        .map((m) => {
          const vScore = scoreEntryVibeMatch(m.entry, vibeIntent);
          return vScore > 0
            ? { ...m, score: Math.round((m.score + vScore * 2.5) * 100) / 100 }
            : null;
        })
        .filter((x): x is BhajanSearchMatch => x !== null)
        .sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title));
      if (combined.length > 0) {
        return {
          results: combined.slice(0, limit),
          totalMatches: combined.length,
          allMatchedEntries: combined.map((m) => m.entry),
          ragaProximityResults: [],
          allRagaProximityEntries: [],
          totalRagaMatches: 0,
          seedRagas: [],
          ragaContextLabel: null,
          closeEnoughResults: [],
        };
      }
    }
  }

  if (facetQuery) {
    const sets = facetQuery.groups.map((g) => getDocsForOrGroup(g, index));

    let intersected: number[] = [];
    if (sets.length > 0) {
      sets.sort((a, b) => a.size - b.size);
      const smallest = sets[0];
      for (const docIdx of smallest) {
        let ok = true;
        for (let s = 1; s < sets.length; s++) {
          if (!sets[s].has(docIdx)) {
            ok = false;
            break;
          }
        }
        if (
          ok &&
          passesEntryFilters(index.entries[docIdx], index.deityLower[docIdx], deityFilterLow, onlyVerified)
        ) {
          intersected.push(docIdx);
        }
      }
    }

    const firstKind = (atom: FacetAtom): FacetAtom['kind'] =>
      atom.kind === 'compound' && atom.atoms.length > 0 ? firstKind(atom.atoms[0]) : atom.kind;
    const flatKinds = new Set(facetQuery.groups.flatMap((g) => g.map(firstKind)));
    const matchedField: BhajanSearchMatchField = flatKinds.has('raga')
      ? 'raga'
      : flatKinds.has('beat')
        ? 'beat'
        : flatKinds.has('tempo')
          ? 'tempo'
          : flatKinds.has('lang')
            ? 'language'
            : 'deity';

    const facetScored: BhajanSearchMatch[] = intersected
      .map((docIdx) => ({
        entry: entries[docIdx],
        score:
          Math.round(
            (800 +
              index.qualityBoost[docIdx] +
              (!index.isSpecial[docIdx] && !wantsSpecial ? 10 : 0)) *
              100,
          ) / 100,
        matchedField,
      }))
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const cmp = a.entry.title.localeCompare(b.entry.title);
        if (cmp !== 0) return cmp;
        return a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0;
      });

    if (facetScored.length > 0) {
      return {
        results: facetScored.slice(0, limit),
        totalMatches: facetScored.length,
        allMatchedEntries: facetScored.map((m) => m.entry),
        ragaProximityResults: [],
        allRagaProximityEntries: [],
        totalRagaMatches: 0,
        seedRagas: [],
        ragaContextLabel: null,
        closeEnoughResults: [],
      };
    }

    // 0 matches on combined facet query -> fall back to close-enough per-facet matches
    const closeEnoughResults = buildCloseEnoughFallback({
      index,
      qRawWords: splitToRawWords(romanizedRaw),
      qSkels: splitToRawWords(romanizedRaw).map((w) => indicPhoneticSkeleton(w)).filter(Boolean),
      cleanQueryLower: romanizedRaw.toLowerCase().replace(/\s+/g, ' ').trim(),
      facetQuery,
      deityFilterLow,
      onlyVerified,
      closeLimit,
      wantsSpecial,
    });
    return {
      results: [],
      totalMatches: 0,
      allMatchedEntries: [],
      ragaProximityResults: [],
      allRagaProximityEntries: [],
      totalRagaMatches: 0,
      seedRagas: [],
      ragaContextLabel: null,
      closeEnoughResults,
    };
  }

  // Detect optional natural field intent prefixes ("raga mohanam", "deity shiva", "language japanese", "beat rupak", "tempo slow")
  let intent: SearchIntent = null;
  let effectiveQuery = trimmedRaw;
  const ragaMatch = INTENT_RAGA_RE.exec(trimmedRaw);
  if (ragaMatch?.[1]?.trim()) {
    intent = 'raga';
    effectiveQuery = ragaMatch[1].trim();
  } else {
    const deityMatch = INTENT_DEITY_RE.exec(trimmedRaw);
    if (deityMatch?.[1]?.trim()) {
      intent = 'deity';
      effectiveQuery = deityMatch[1].trim();
    } else {
      const langMatch = INTENT_LANG_RE.exec(trimmedRaw);
      if (langMatch?.[1]?.trim()) {
        intent = 'language';
        effectiveQuery = langMatch[1].trim();
      } else {
        const beatMatch = INTENT_BEAT_RE.exec(trimmedRaw);
        if (beatMatch?.[1]?.trim()) {
          intent = 'beat';
          effectiveQuery = beatMatch[1].trim();
        } else {
          const tempoMatch = INTENT_TEMPO_RE.exec(trimmedRaw);
          if (tempoMatch?.[1]?.trim()) {
            intent = 'tempo';
            effectiveQuery = tempoMatch[1].trim();
          }
        }
      }
    }
  }

  const romanized = containsIndicScript(effectiveQuery)
    ? transliterateIndicScriptToRoman(effectiveQuery)
    : effectiveQuery;
  const cleanQueryLower = romanized.toLowerCase().replace(/\s+/g, ' ').trim();

  const buildKeyIntentResult = (
    keys: string[],
    keyToDocs: Map<string, number[]>,
    matchedField: BhajanSearchMatchField,
  ): BhajanSearchResult | null => {
    if (keys.length === 0) return null;
    const seenDocs = new Set<number>();
    for (const k of keys) {
      for (const docIdx of keyToDocs.get(k) ?? []) {
        seenDocs.add(docIdx);
      }
    }
    const intentScored: BhajanSearchMatch[] = [];
    for (const docIdx of seenDocs) {
      const entry = entries[docIdx];
      if (!passesEntryFilters(entry, index.deityLower[docIdx], deityFilterLow, onlyVerified)) {
        continue;
      }
      intentScored.push({
        entry,
        score:
          Math.round(
            (820 +
              index.qualityBoost[docIdx] +
              (!index.isSpecial[docIdx] && !wantsSpecial ? 10 : 0)) *
              100,
          ) / 100,
        matchedField,
      });
    }
    intentScored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const cmp = a.entry.title.localeCompare(b.entry.title);
      if (cmp !== 0) return cmp;
      return a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0;
    });
    if (intentScored.length === 0) return null;
    return {
      results: intentScored.slice(0, limit),
      totalMatches: intentScored.length,
      allMatchedEntries: intentScored.map((m) => m.entry),
      ragaProximityResults: [],
      allRagaProximityEntries: [],
      totalRagaMatches: 0,
      seedRagas: [],
      ragaContextLabel: null,
      closeEnoughResults: [],
    };
  };

  if (intent === 'beat') {
    const res = buildKeyIntentResult(
      resolveBeatPhraseKeys(romanized, index, true),
      index.beatKeyToDocs,
      'beat',
    );
    if (res) return res;
  } else if (intent === 'tempo') {
    const res = buildKeyIntentResult(
      resolveTempoPhraseKeys(romanized, index),
      index.tempoKeyToDocs,
      'tempo',
    );
    if (res) return res;
  } else if (intent === 'raga') {
    const res = buildKeyIntentResult(
      resolveRagaPhraseKeys(romanized, index, true),
      index.ragaKeyToDocs,
      'raga',
    );
    if (res) return res;
  }

  const rawWordsAll = splitToRawWords(romanized);
  const qRawWords: string[] = [];
  const qSkels: string[] = [];
  const qTrailingAStripped: boolean[] = [];

  for (let i = 0; i < rawWordsAll.length && qSkels.length < 12; i++) {
    const rw = rawWordsAll[i];
    const sk = indicPhoneticSkeleton(rw);
    if (!sk) continue;
    qRawWords.push(rw);
    qSkels.push(sk);
    const strippedA =
      rw.length > 3 &&
      rw.endsWith('a') &&
      !isVowelChar(rw[rw.length - 2]) &&
      !sk.endsWith('a');
    qTrailingAStripped.push(strippedA);
  }

  if (qSkels.length === 0) {
    return {
      results: [],
      totalMatches: 0,
      allMatchedEntries: [],
      ragaProximityResults: [],
      allRagaProximityEntries: [],
      totalRagaMatches: 0,
      seedRagas: [],
      ragaContextLabel: null,
      closeEnoughResults: [],
    };
  }

  const tokenCount = qSkels.length;
  const fullMask = (1 << tokenCount) - 1;
  const accumMap = new Map<number, DocAccumulator>();
  const tokenHasDirectHit = new Uint8Array(tokenCount);

  const recordHit = (
    docIdx: number,
    tokenBitIndices: readonly number[],
    score: number,
    fieldCode: number,
    isFuzzy: boolean,
  ): void => {
    let acc = accumMap.get(docIdx);
    if (!acc) {
      acc = {
        mask: 0,
        scores: new Array<number>(tokenCount).fill(0),
        fields: new Array<number>(tokenCount).fill(0),
        bestField: fieldCode,
        intentMatched: false,
        fuzzyUsed: isFuzzy,
      };
      accumMap.set(docIdx, acc);
    }

    for (let k = 0; k < tokenBitIndices.length; k++) {
      const ti = tokenBitIndices[k];
      acc.mask |= 1 << ti;
      if (score > acc.scores[ti]) {
        acc.scores[ti] = score;
        acc.fields[ti] = fieldCode;
      } else if (score === acc.scores[ti] && fieldCode > acc.fields[ti]) {
        acc.fields[ti] = fieldCode;
      }
    }

    if (fieldCode > acc.bestField) {
      acc.bestField = fieldCode;
    }
    if (
      (intent === 'raga' && fieldCode === CODE_RAGA) ||
      (intent === 'deity' && fieldCode === CODE_DEITY) ||
      (intent === 'language' && fieldCode === CODE_LANGUAGE) ||
      (intent === 'beat' && fieldCode === CODE_BEAT) ||
      (intent === 'tempo' && fieldCode === CODE_TEMPO)
    ) {
      acc.intentMatched = true;
    }
    if (!isFuzzy) {
      acc.fuzzyUsed = false;
    }
  };

  const applyPostingList = (
    docs: number[] | undefined,
    tokenBitIndices: readonly number[],
    score: number,
    fieldCode: number,
    isFuzzy = false,
  ): boolean => {
    if (!docs || docs.length === 0) return false;
    for (let i = 0; i < docs.length; i++) {
      recordHit(docs[i], tokenBitIndices, score, fieldCode, isFuzzy);
    }
    return true;
  };

  const ragaExactScore = intent === 'raga' ? 820 : 400;
  const deityExactScore = intent === 'deity' ? 820 : 420;
  const langExactScore = intent === 'language' ? 820 : 400;
  const beatExactScore = intent === 'beat' ? 820 : 400;
  const tempoExactScore = intent === 'tempo' ? 820 : 400;

  const lookupExactAcrossFields = (
    skel: string,
    tokenBits: readonly number[],
    scoreScale = 1.0,
    isFuzzy = false,
  ): boolean => {
    let any = false;
    if (applyPostingList(index.titleTokenDocs.get(skel), tokenBits, Math.round(750 * scoreScale), CODE_TITLE, isFuzzy)) {
      any = true;
    }
    if (applyPostingList(index.aliasTokenDocs.get(skel), tokenBits, Math.round(480 * scoreScale), CODE_ALIAS, isFuzzy)) {
      any = true;
    }
    if (applyPostingList(index.deityTokenDocs.get(skel), tokenBits, Math.round(deityExactScore * scoreScale), CODE_DEITY, isFuzzy)) {
      any = true;
    }
    if (applyPostingList(index.ragaTokenDocs.get(skel), tokenBits, Math.round(ragaExactScore * scoreScale), CODE_RAGA, isFuzzy)) {
      any = true;
    }
    if (!isFuzzy) {
      const eqRagas = index.ragaEquivalents.get(skel);
      if (eqRagas) {
        for (const eqKey of eqRagas) {
          if (
            applyPostingList(
              index.ragaKeyToDocs.get(eqKey),
              tokenBits,
              Math.round((ragaExactScore - 8) * scoreScale),
              CODE_RAGA,
              false,
            )
          ) {
            any = true;
          }
        }
      }
    }
    if (applyPostingList(index.langTokenDocs.get(skel), tokenBits, Math.round(langExactScore * scoreScale), CODE_LANGUAGE, isFuzzy)) {
      any = true;
    }
    if (applyPostingList(index.beatTokenDocs.get(skel), tokenBits, Math.round(beatExactScore * scoreScale), CODE_BEAT, isFuzzy)) {
      any = true;
    }
    if (applyPostingList(index.tempoTokenDocs.get(skel), tokenBits, Math.round(tempoExactScore * scoreScale), CODE_TEMPO, isFuzzy)) {
      any = true;
    }
    if (applyPostingList(index.lyricsTokenDocs.get(skel), tokenBits, Math.round(300 * scoreScale), CODE_LYRICS, isFuzzy)) {
      any = true;
    }
    return any;
  };

  const lookupCompoundBigramDocs = (
    glued: string,
    tokenBits: readonly number[],
    scoreScale = 1.0,
  ): boolean => {
    let any = false;
    if (applyPostingList(index.titleBigramDocs.get(glued), tokenBits, Math.round(710 * scoreScale), CODE_TITLE, false)) {
      any = true;
    }
    if (applyPostingList(index.aliasBigramDocs.get(glued), tokenBits, Math.round(460 * scoreScale), CODE_ALIAS, false)) {
      any = true;
    }
    if (applyPostingList(index.lyricsBigramDocs.get(glued), tokenBits, Math.round(290 * scoreScale), CODE_LYRICS, false)) {
      any = true;
    }
    return any;
  };

  // Phase 1: Exact skeleton + single-word compound split + active-token prefix lookups
  for (let i = 0; i < tokenCount; i++) {
    const sk = qSkels[i];
    const bits = [i];

    if (lookupExactAcrossFields(sk, bits)) {
      tokenHasDirectHit[i] = 1;
    }
    if (lookupCompoundBigramDocs(sk, bits)) {
      tokenHasDirectHit[i] = 1;
    }

    // Established deity synonym fallback (Anjaneya <-> Hanuman)
    if (sk === 'anjaney' || sk === 'anjane') {
      if (applyPostingList(index.deityTokenDocs.get('hanuman'), bits, 410, CODE_DEITY)) {
        tokenHasDirectHit[i] = 1;
      }
    } else if (sk === 'hanuman') {
      if (applyPostingList(index.deityTokenDocs.get('anjaney'), bits, 410, CODE_DEITY)) {
        tokenHasDirectHit[i] = 1;
      }
    }

    // Active-last-token prefix expansion (live search-as-you-type)
    const isLastToken = i === tokenCount - 1;
    if (isLastToken && !endsWithSpace && sk.length >= 2) {
      const strippedA = qTrailingAStripped[i];
      const startIdx = lowerBound(index.vocab, sk);
      let expanded = 0;
      const maxPrefixTerms = sk.length === 2 ? 40 : 120;

      for (let p = startIdx; p < index.vocab.length && expanded < maxPrefixTerms; p++) {
        const candidate = index.vocab[p];
        if (!candidate.startsWith(sk)) break;
        if (candidate === sk) continue;
        if (strippedA && candidate[sk.length] !== 'a') continue;

        expanded++;
        if (applyPostingList(index.titleTokenDocs.get(candidate), bits, 540, CODE_TITLE)) {
          tokenHasDirectHit[i] = 1;
        }
        applyPostingList(index.aliasTokenDocs.get(candidate), bits, 420, CODE_ALIAS);
        applyPostingList(index.deityTokenDocs.get(candidate), bits, intent === 'deity' ? 680 : 360, CODE_DEITY);
        applyPostingList(index.ragaTokenDocs.get(candidate), bits, intent === 'raga' ? 680 : 350, CODE_RAGA);
        applyPostingList(index.langTokenDocs.get(candidate), bits, intent === 'language' ? 680 : 350, CODE_LANGUAGE);
        applyPostingList(index.beatTokenDocs.get(candidate), bits, intent === 'beat' ? 680 : 350, CODE_BEAT);
        applyPostingList(index.tempoTokenDocs.get(candidate), bits, intent === 'tempo' ? 680 : 350, CODE_TEMPO);
        applyPostingList(index.lyricsTokenDocs.get(candidate), bits, 240, CODE_LYRICS);
      }

      if (sk.length >= 4 && !strippedA) {
        const bStart = lowerBound(index.titleBigramVocab, sk);
        let bExpanded = 0;
        for (let p = bStart; p < index.titleBigramVocab.length && bExpanded < 40; p++) {
          const candBigram = index.titleBigramVocab[p];
          if (!candBigram.startsWith(sk)) break;
          if (candBigram === sk) continue;
          bExpanded++;
          if (applyPostingList(index.titleBigramDocs.get(candBigram), bits, 520, CODE_TITLE)) {
            tokenHasDirectHit[i] = 1;
          }
          applyPostingList(index.aliasBigramDocs.get(candBigram), bits, 400, CODE_ALIAS);
        }
      }
    }
  }

  // Phase 2: Adjacent spaced compound gluing ("bhajo rey" -> "bajore", "mana mandir" -> "manamandir")
  if (tokenCount >= 2) {
    for (let i = 0; i < tokenCount - 1; i++) {
      const pairBits = [i, i + 1];
      const glued1 = qSkels[i] + qSkels[i + 1];
      const glued2 = indicPhoneticSkeleton(qRawWords[i] + qRawWords[i + 1]);

      if (glued1) {
        if (lookupExactAcrossFields(glued1, pairBits, 0.96)) {
          tokenHasDirectHit[i] = 1;
          tokenHasDirectHit[i + 1] = 1;
        }
        if (lookupCompoundBigramDocs(glued1, pairBits, 0.96)) {
          tokenHasDirectHit[i] = 1;
          tokenHasDirectHit[i + 1] = 1;
        }
      }
      if (glued2 && glued2 !== glued1) {
        if (lookupExactAcrossFields(glued2, pairBits, 0.96)) {
          tokenHasDirectHit[i] = 1;
          tokenHasDirectHit[i + 1] = 1;
        }
        if (lookupCompoundBigramDocs(glued2, pairBits, 0.96)) {
          tokenHasDirectHit[i] = 1;
          tokenHasDirectHit[i + 1] = 1;
        }
      }
    }
  }

  // Count strict AND hits before deciding whether to run lazy fuzzy fallback
  let fullAndCount = 0;
  for (const acc of accumMap.values()) {
    if (acc.mask === fullMask) fullAndCount++;
  }

  // Phase 3: Lazy bitmask + bounded Damerau-Levenshtein fuzzy fallback
  const shouldRunFuzzy = fullAndCount < 3;
  if (shouldRunFuzzy) {
    for (let i = 0; i < tokenCount; i++) {
      if (tokenHasDirectHit[i] && fullAndCount > 0) continue;
      const sk = qSkels[i];
      const skLen = sk.length;
      if (skLen <= 3) continue;

      const maxD = skLen >= 7 ? 2 : 1;
      const qMask = charBitmask(sk);
      const qLast = sk[skLen - 1];
      const qLastIsVowel = isVowelChar(qLast);
      const bits = [i];

      for (let vIdx = 0; vIdx < index.vocab.length; vIdx++) {
        const cand = index.vocab[vIdx];
        const cLen = cand.length;
        if (Math.abs(cLen - skLen) > maxD) continue;
        if (cand === sk) continue;
        if (popcount32(qMask ^ index.vocabMasks[vIdx]) > maxD * 2) continue;
        if (isNegativePair(sk, cand)) continue;

        if (skLen <= 6 && qLastIsVowel && isVowelChar(cand[cLen - 1]) && qLast !== cand[cLen - 1]) {
          continue;
        }

        const dist = boundedDamerauDistance(sk, cand, maxD);
        if (dist <= maxD) {
          const penaltyScale = dist === 1 ? 0.30 : 0.22;
          lookupExactAcrossFields(cand, bits, penaltyScale, true);
        }
      }
    }
  }

  // Phase 4: Combine candidates, enforce strict AND (with 3+ token soft-AND fallback), score & sort
  const minSoftTokens = tokenCount >= 3 ? Math.ceil(tokenCount * 0.7) : tokenCount;
  const fullCandidates: Array<{ docIdx: number; acc: DocAccumulator }> = [];
  const softCandidates: Array<{ docIdx: number; acc: DocAccumulator; matchedCnt: number }> = [];

  for (const [docIdx, acc] of accumMap.entries()) {
    const entry = entries[docIdx];
    if (!passesEntryFilters(entry, index.deityLower[docIdx], deityFilterLow, onlyVerified)) {
      continue;
    }
    if (acc.mask === fullMask) {
      fullCandidates.push({ docIdx, acc });
    } else if (tokenCount >= 3) {
      const cnt = popcount32(acc.mask);
      if (cnt >= minSoftTokens) {
        softCandidates.push({ docIdx, acc, matchedCnt: cnt });
      }
    }
  }

  const useSoftFallback = fullCandidates.length === 0 && softCandidates.length > 0;
  const pool = useSoftFallback
    ? softCandidates
    : fullCandidates.map((c) => ({ ...c, matchedCnt: tokenCount }));

  const hasIntentMatch = intent !== null && pool.some((item) => item.acc.intentMatched);

  const qFlatSkel = qSkels.join('');
  const scored: BhajanSearchMatch[] = [];
  const demotedLyricsDocIdxs: number[] = [];

  for (let i = 0; i < pool.length; i++) {
    const { docIdx, acc, matchedCnt } = pool[i];
    if (hasIntentMatch && !acc.intentMatched) continue;

    let tokenScoreSum = 0;
    let dominantFieldCode = CODE_LYRICS;
    let dominantTokenScore = -1;
    let titleOrAliasCount = 0;
    let facetCount = 0;
    let lyricsOnlyCount = 0;
    const matchedIndices: number[] = [];

    for (let t = 0; t < tokenCount; t++) {
      if ((acc.mask & (1 << t)) !== 0) {
        matchedIndices.push(t);
        const tf = acc.fields[t];
        if (tf === CODE_TITLE || tf === CODE_ALIAS) titleOrAliasCount++;
        else if (tf === CODE_LYRICS) lyricsOnlyCount++;
        else facetCount++;
      }
      const ts = acc.scores[t];
      const tf = acc.fields[t];
      tokenScoreSum += ts;
      if (ts > dominantTokenScore || (ts === dominantTokenScore && tf > dominantFieldCode)) {
        dominantTokenScore = ts;
        dominantFieldCode = tf;
      }
    }

    let lyricsProximityBonus = 0;
    if (
      !intent &&
      matchedCnt >= 2 &&
      (lyricsOnlyCount >= 2 ||
        (lyricsOnlyCount >= 1 && facetCount === 0 && titleOrAliasCount < matchedCnt))
    ) {
      const prox = evaluateLyricsPhraseProximity(
        entries[docIdx].searchText || '',
        qRawWords,
        qSkels,
        matchedIndices,
        acc.fuzzyUsed,
      );
      if (!prox.isPhraseMatch) {
        demotedLyricsDocIdxs.push(docIdx);
        continue;
      }
      lyricsProximityBonus =
        prox.isOrdered && prox.interveningWords === 0 ? 110 : prox.isOrdered ? 60 : 30;
    }

    let score = tokenScoreSum / tokenCount + lyricsProximityBonus;
    if (useSoftFallback) {
      score -= 250 + (tokenCount - matchedCnt) * 80;
    }

    const docTitleLow = index.titleLower[docIdx];
    const docTitleSk = index.titleSkels[docIdx];
    const docTitleFlat = index.titleFlatSkel[docIdx];

    if (!intent) {
      if (docTitleLow === cleanQueryLower) {
        score += 500;
        dominantFieldCode = CODE_TITLE;
      } else if (cleanQueryLower.length >= 2 && docTitleLow.startsWith(cleanQueryLower)) {
        score += 320;
        dominantFieldCode = CODE_TITLE;
      } else if (
        qFlatSkel.length >= 3 &&
        docTitleFlat.startsWith(qFlatSkel) &&
        !(
          tokenCount === 1 &&
          qTrailingAStripped[0] &&
          docTitleSk[0] !== qSkels[0] &&
          docTitleFlat.length > qFlatSkel.length &&
          docTitleFlat[qFlatSkel.length] !== 'a'
        )
      ) {
        score += 280;
        dominantFieldCode = CODE_TITLE;
      }

      if (dominantFieldCode === CODE_TITLE || acc.bestField === CODE_TITLE) {
        const seq = checkTitleSequenceMatch(docTitleSk, qSkels);
        if (seq.prefixOrdered) score += 160;
        else if (seq.contiguous) score += 110;
        else if (seq.ordered && tokenCount >= 2) score += 70;
      }
    } else if (acc.intentMatched) {
      score += 400;
      dominantFieldCode =
        intent === 'raga'
          ? CODE_RAGA
          : intent === 'deity'
            ? CODE_DEITY
            : intent === 'beat'
              ? CODE_BEAT
              : intent === 'tempo'
                ? CODE_TEMPO
                : CODE_LANGUAGE;
    }

    score += index.qualityBoost[docIdx];
    if (!index.isSpecial[docIdx] && !wantsSpecial) {
      score += 10;
    }

    const matchedField: BhajanSearchMatchField =
      FIELD_BY_CODE[dominantFieldCode] ?? 'title';

    scored.push({
      entry: entries[docIdx],
      score: Math.round(score * 100) / 100,
      matchedField,
      ...(acc.fuzzyUsed ? { matchedByFuzzy: true } : {}),
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const cmp = a.entry.title.localeCompare(b.entry.title);
    if (cmp !== 0) return cmp;
    return a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0;
  });

  if (scored.length > 0) {
    const allMainIds = new Set(scored.map((m) => m.entry.id));
    const ragaBox = buildSameRagaSuggestions({
      index,
      mainMatches: scored,
      allMainMatchIds: allMainIds,
      deityFilterLow,
      onlyVerified,
      ragaLimit,
      facetQuery: null,
      intent,
      wantsSpecial,
    });

    return {
      results: scored.slice(0, limit),
      totalMatches: scored.length,
      allMatchedEntries: scored.map((m) => m.entry),
      ragaProximityResults: ragaBox.ragaProximityResults,
      allRagaProximityEntries: ragaBox.allRagaProximityEntries,
      totalRagaMatches: ragaBox.totalRagaMatches,
      seedRagas: ragaBox.seedRagas,
      ragaContextLabel: ragaBox.ragaContextLabel,
      closeEnoughResults: [],
    };
  }

  const closeEnoughResults = buildCloseEnoughFallback({
    index,
    qRawWords,
    qSkels,
    cleanQueryLower,
    facetQuery: null,
    deityFilterLow,
    onlyVerified,
    closeLimit,
    wantsSpecial,
  });

  if (demotedLyricsDocIdxs.length > 0) {
    const demotedSet = new Set(demotedLyricsDocIdxs);
    const seenIds = new Set<string>();
    for (let c = 0; c < closeEnoughResults.length; c++) {
      const entryId = closeEnoughResults[c].entry.id;
      seenIds.add(entryId);
      const docIdx = entries.indexOf(closeEnoughResults[c].entry);
      if (demotedSet.has(docIdx)) {
        closeEnoughResults[c] = {
          ...closeEnoughResults[c],
          closeReason: 'Words appear separately in lyrics',
        };
      }
    }
    for (let d = 0; d < demotedLyricsDocIdxs.length && closeEnoughResults.length < closeLimit; d++) {
      const docIdx = demotedLyricsDocIdxs[d];
      const entry = entries[docIdx];
      if (!entry || seenIds.has(entry.id)) continue;
      seenIds.add(entry.id);
      closeEnoughResults.push({
        entry,
        score: 40 + index.qualityBoost[docIdx],
        matchedTerms: qRawWords.slice(0, 4),
        closeReason: 'Words appear separately in lyrics',
      });
    }
  }

  return {
    results: [],
    totalMatches: 0,
    allMatchedEntries: [],
    ragaProximityResults: [],
    allRagaProximityEntries: [],
    totalRagaMatches: 0,
    seedRagas: [],
    ragaContextLabel: null,
    closeEnoughResults,
  };
}

/** Human-readable chip label for non-title search hits (returns null for normal title hits). */
export function formatSearchMatchBadge(field: BhajanSearchMatchField): string | null {
  switch (field) {
    case 'lyrics':
      return 'Matched in Lyrics';
    case 'raga':
      return 'Matched Raga';
    case 'deity':
      return 'Matched Deity';
    case 'language':
      return 'Matched Language';
    case 'beat':
      return 'Matched Beat / Tala';
    case 'tempo':
      return 'Matched Speed / Cadence';
    case 'alias':
      return 'Matched Alias';
    case 'title':
    default:
      return null;
  }
}

export { FIELD_RANK as _SEARCH_FIELD_RANK };
