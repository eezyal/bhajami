import spec from '../data/indic-phonetics.json';
import { containsIndicScript, transliterateIndicScriptToRoman } from './indic-translit';
import { indicPhoneticSkeleton } from './phonetics';
import { isSpecialOrInstrumentalTrack } from './recommendations';
import type { BhajanIndexEntry } from './types';

export type BhajanSearchMatchField =
  | 'title'
  | 'alias'
  | 'raga'
  | 'deity'
  | 'language'
  | 'lyrics';

export interface BhajanSearchMatch {
  entry: BhajanIndexEntry;
  score: number;
  matchedField: BhajanSearchMatchField;
  matchedByFuzzy?: boolean;
}

export interface BhajanSearchOptions {
  deity?: string;
  onlyVerified?: boolean;
  limit?: number;
}

export interface BhajanSearchResult {
  results: BhajanSearchMatch[];
  totalMatches: number;
}

type SearchIntent = 'raga' | 'deity' | 'language' | null;

const FIELD_RANK: Record<BhajanSearchMatchField, number> = {
  title: 6,
  alias: 5,
  raga: 4,
  deity: 4,
  language: 4,
  lyrics: 3,
};

const FIELD_BY_CODE: Record<number, BhajanSearchMatchField> = {
  1: 'lyrics',
  2: 'language',
  3: 'raga',
  4: 'deity',
  5: 'alias',
  6: 'title',
};

const CODE_LYRICS = 1;
const CODE_LANGUAGE = 2;
const CODE_RAGA = 3;
const CODE_DEITY = 4;
const CODE_ALIAS = 5;
const CODE_TITLE = 6;

const NON_ASCII_RE = /[^\x00-\x7f]/;
const ASCII_SPLIT_RE = /[^a-z0-9]+/;
const UNICODE_SPLIT_RE = /[\s\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e\u2000-\u206f\u00a0-\u00bf]+/;

const SPECIAL_QUERY_RE =
  /\b(?:karaoke|instrumental|veena|violin|flute|sitar|nadasudha|nada\s+sudha|episode|special)\b/i;

const INTENT_RAGA_RE = /^(?:raga|ragam|raaga)\s*(?::\s*|\s+)(.+)$/i;
const INTENT_DEITY_RE = /^deity\s*(?::\s*|\s+)(.+)$/i;
const INTENT_LANG_RE = /^(?:lang|language)\s*(?::\s*|\s+)(.+)$/i;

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
  readonly langTokenDocs: Map<string, number[]>;
  readonly lyricsTokenDocs: Map<string, number[]>;
  readonly lyricsBigramDocs: Map<string, number[]>;
  readonly vocab: string[];
  readonly vocabMasks: Int32Array;
  readonly titleBigramVocab: string[];
  readonly titleLower: string[];
  readonly titleSkels: string[][];
  readonly titleFlatSkel: string[];
  readonly deityLower: string[];
  readonly qualityBoost: Float32Array;
  readonly isSpecial: Uint8Array;
}

const INDEX_CACHE = new WeakMap<readonly BhajanIndexEntry[], PreparedCatalogSearchIndex>();

/**
 * Compiles a compact in-memory inverted + compound + bitmask-fuzzy search index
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
  const langTokenDocs = new Map<string, number[]>();
  const lyricsTokenDocs = new Map<string, number[]>();
  const lyricsBigramDocs = new Map<string, number[]>();

  const vocabSet = new Set<string>();
  const titleBigramSet = new Set<string>();

  const titleLower = new Array<string>(n);
  const titleSkels = new Array<string[]>(n);
  const titleFlatSkel = new Array<string>(n);
  const deityLower = new Array<string>(n);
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
    if (e.deity) {
      const dRaw = splitToRawWords(e.deity);
      for (let j = 0; j < dRaw.length; j++) {
        const sk = fastSkel(dRaw[j]);
        if (sk) {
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

    // 4. Raga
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
    if (e.language) {
      const lRaw = splitToRawWords(e.language);
      for (let j = 0; j < lRaw.length; j++) {
        const sk = fastSkel(lRaw[j]);
        if (sk) {
          vocabSet.add(sk);
          addPosting(langTokenDocs, sk, i);
        }
      }
    }

    // 6. Lyrics / searchText snippet (first 2 lines + beat)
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
    langTokenDocs,
    lyricsTokenDocs,
    lyricsBigramDocs,
    vocab,
    vocabMasks,
    titleBigramVocab,
    titleLower,
    titleSkels,
    titleFlatSkel,
    deityLower,
    qualityBoost,
    isSpecial,
  };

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

  // Check ordered prefix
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

  // Check contiguous subsequence anywhere in title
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

  // Check general ordered subsequence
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

/**
 * Searches `BhajanIndexEntry` records using Indic phonetic skeletons, 9-script Unicode
 * transliteration, bidirectional compound matching, live prefix typing, bounded fuzzy
 * fallback, and deterministic tiered relevance ranking.
 */
export function searchBhajanIndexEntries(
  entries: readonly BhajanIndexEntry[],
  rawQuery: string,
  options: BhajanSearchOptions = {},
): BhajanSearchResult {
  const limit = Math.max(1, options.limit ?? 20);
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
    };
  }

  const index = createBhajanSearchIndex(entries);
  const endsWithSpace = /\s$/.test(rawQuery);

  // Detect optional natural field intent prefixes ("raga mohanam", "deity shiva", "language japanese")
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
      }
    }
  }

  const romanized = containsIndicScript(effectiveQuery)
    ? transliterateIndicScriptToRoman(effectiveQuery)
    : effectiveQuery;
  const cleanQueryLower = romanized.toLowerCase().replace(/\s+/g, ' ').trim();
  const wantsSpecial = SPECIAL_QUERY_RE.test(cleanQueryLower);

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
    return { results: [], totalMatches: 0 };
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
      (intent === 'language' && fieldCode === CODE_LANGUAGE)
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
    if (applyPostingList(index.langTokenDocs.get(skel), tokenBits, Math.round(langExactScore * scoreScale), CODE_LANGUAGE, isFuzzy)) {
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
        // Contrastive-vowel guard: if user finished trailing 'a' ("deva" -> "dev"),
        // only allow prefix extensions whose next char is 'a' ("devaki", not "devi")
        if (strippedA && candidate[sk.length] !== 'a') continue;

        expanded++;
        if (applyPostingList(index.titleTokenDocs.get(candidate), bits, 540, CODE_TITLE)) {
          tokenHasDirectHit[i] = 1;
        }
        applyPostingList(index.aliasTokenDocs.get(candidate), bits, 420, CODE_ALIAS);
        applyPostingList(index.deityTokenDocs.get(candidate), bits, intent === 'deity' ? 680 : 360, CODE_DEITY);
        applyPostingList(index.ragaTokenDocs.get(candidate), bits, intent === 'raga' ? 680 : 350, CODE_RAGA);
        applyPostingList(index.langTokenDocs.get(candidate), bits, intent === 'language' ? 680 : 350, CODE_LANGUAGE);
        applyPostingList(index.lyricsTokenDocs.get(candidate), bits, 240, CODE_LYRICS);
      }

      // Also prefix-match title/alias compound bigrams for partial glued typing (e.g. "bhajor" -> "bajore")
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
      // Only fuzzy-expand tokens that lacked direct hits, OR all eligible tokens when AND yielded < 3
      if (tokenHasDirectHit[i] && fullAndCount > 0) continue;
      const sk = qSkels[i];
      const skLen = sk.length;
      if (skLen <= 3) continue; // Strict no-fuzzy for short 1-3 char Indic roots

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

        // Protect contrastive final vowels on 4..6 char tokens (hare != hari, deva != devi)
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

  // If user specified an explicit field intent ("raga mohanam", "language japanese") and
  // at least one candidate matched that exact field, filter to intent-matching candidates
  const hasIntentMatch = intent !== null && pool.some((item) => item.acc.intentMatched);

  const qFlatSkel = qSkels.join('');
  const scored: BhajanSearchMatch[] = [];

  for (let i = 0; i < pool.length; i++) {
    const { docIdx, acc, matchedCnt } = pool[i];
    if (hasIntentMatch && !acc.intentMatched) continue;

    let tokenScoreSum = 0;
    let dominantFieldCode = CODE_LYRICS;
    let dominantTokenScore = -1;

    for (let t = 0; t < tokenCount; t++) {
      const ts = acc.scores[t];
      const tf = acc.fields[t];
      tokenScoreSum += ts;
      if (ts > dominantTokenScore || (ts === dominantTokenScore && tf > dominantFieldCode)) {
        dominantTokenScore = ts;
        dominantFieldCode = tf;
      }
    }

    let score = tokenScoreSum / tokenCount;
    if (useSoftFallback) {
      score -= 250 + (tokenCount - matchedCnt) * 80;
    }

    // Exact title, title prefix, and ordered skeleton bonuses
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
        intent === 'raga' ? CODE_RAGA : intent === 'deity' ? CODE_DEITY : CODE_LANGUAGE;
    }

    // Bounded quality tie-breaker (0..+35 max, never overrides relevance tiers)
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

  return {
    results: scored.slice(0, limit),
    totalMatches: scored.length,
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
    case 'alias':
      return 'Matched Alias';
    case 'title':
    default:
      return null;
  }
}

export { FIELD_RANK as _SEARCH_FIELD_RANK };
