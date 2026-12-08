import { containsIndicScript, transliterateIndicScriptToRoman } from './indic-translit';
import { indicPhoneticSkeleton } from './phonetics';
import { searchBhajanIndexEntries } from './search';
import type { BhajanIndexEntry } from './types';
import { parseVoiceCommand, type VoiceCommandAction } from './voice-commands';

export interface VoiceLexiconReplacement {
  from: string;
  to: string;
}

export interface VoiceSnapResult {
  snappedQuery: string;
  changed: boolean;
  replacements: VoiceLexiconReplacement[];
}

export interface ResolvedVoiceCandidate {
  transcript: string;
  action: VoiceCommandAction;
  snappedQuery?: string;
  snappedFrom?: string;
  matchCount: number;
  closeCount: number;
}

interface LexiconEntry {
  term: string;
  skeleton: string;
  voiceSkeleton: string;
  weight: number;
  docFreq: number;
}

export interface CatalogVoiceLexicon {
  exactSet: Set<string>;
  bySkeleton: Map<string, LexiconEntry[]>;
  byVoiceSkeleton: Map<string, LexiconEntry[]>;
  byVoiceLen: Map<number, LexiconEntry[]>;
}

/**
 * Common English command, facet, tempo, and language tokens that must never
 * be phonetically overwritten into bhajan words during single-token snapping
 * or merged across during multi-token compound snapping.
 */
export const PROTECTED_VOICE_WORDS = new Set<string>([
  'all',
  'and',
  'or',
  'with',
  'without',
  'in',
  'by',
  'for',
  'to',
  'from',
  'my',
  'the',
  'play',
  'pause',
  'resume',
  'continue',
  'stop',
  'next',
  'skip',
  'previous',
  'prev',
  'back',
  'shuffle',
  'fast',
  'slow',
  'medium',
  'med',
  'very',
  'moderate',
  'speed',
  'tempo',
  'cadence',
  'pace',
  'drut',
  'vilambit',
  'beat',
  'beats',
  'tala',
  'taal',
  'talam',
  'raga',
  'ragam',
  'raaga',
  'deity',
  'song',
  'songs',
  'bhajan',
  'bhajans',
  'track',
  'tracks',
  'lyrics',
  'meaning',
  'script',
  'language',
  'lang',
  'projector',
  'project',
  'slideshow',
  'slides',
  'playlist',
  'liked',
  'favorite',
  'favorites',
  'favourite',
  'favourites',
  'english',
  'hindi',
  'sanskrit',
  'telugu',
  'tamil',
  'kannada',
  'malayalam',
  'marathi',
  'nepali',
  'gujarati',
  'bengali',
  'bangla',
  'punjabi',
  'odia',
  'oriya',
  'assamese',
  'japanese',
  'roman',
  'devanagari',
  'gurmukhi',
  'karaoke',
  'instrumental',
  'veena',
  'violin',
  'flute',
  'sitar',
  'episode',
  'special',
  'search',
  'find',
  'show',
]);

const LEXICON_CACHE = new WeakMap<readonly BhajanIndexEntry[], CatalogVoiceLexicon>();
const MAX_LYRIC_TERMS = 8_000;
const MAX_BUCKET_SCAN = 260;

/**
 * Produces a voice-tuned phonetic key on top of `indicPhoneticSkeleton` that also
 * folds common English speech-to-text orthography quirks (`ey$` -> `i`, hard `c` -> `k`).
 */
export function voicePhoneticSkeleton(rawWord: string): string {
  let pre = String(rawWord || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (!pre) return '';
  if (pre.length > 3 && pre.endsWith('ey')) {
    pre = `${pre.slice(0, -2)}i`;
  } else if (pre.length > 3 && pre.endsWith('ie')) {
    pre = `${pre.slice(0, -2)}i`;
  }
  pre = pre.replace(/ch/g, 'C').replace(/c(?=[aoukrtlsn]|$)/g, 'k').replace(/C/g, 'ch');
  return indicPhoneticSkeleton(pre);
}

function boundedLevenshtein(a: string, b: string, maxDist: number): number {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (la === 0) return lb;
  if (lb === 0) return la;

  let prev = new Array<number>(lb + 1);
  let curr = new Array<number>(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
}

function addWeightedTerm(
  acc: Map<string, { weight: number; docFreq: number }>,
  term: string,
  weight: number,
  seenInEntry: Set<string>,
): void {
  const clean = term.trim().toLowerCase();
  if (clean.length < 3 || !/[a-z]/.test(clean)) return;
  const existing = acc.get(clean);
  const firstInDoc = !seenInEntry.has(clean);
  if (firstInDoc) seenInEntry.add(clean);
  if (existing) {
    if (weight > existing.weight) existing.weight = weight;
    if (firstInDoc) existing.docFreq += 1;
  } else {
    acc.set(clean, { weight, docFreq: 1 });
  }
}

function tokenizeAlpha(text: string): string[] {
  const roman = containsIndicScript(text) ? transliterateIndicScriptToRoman(text) : text;
  return roman
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Builds and WeakMap-caches the normalized 4K-bhajan phonetic lexicon from the catalog index.
 */
export function buildCatalogVoiceLexicon(entries: readonly BhajanIndexEntry[]): CatalogVoiceLexicon {
  const cached = LEXICON_CACHE.get(entries);
  if (cached) return cached;

  const highAcc = new Map<string, { weight: number; docFreq: number }>();
  const lyricAcc = new Map<string, { weight: number; docFreq: number }>();

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const seenHigh = new Set<string>();
    const seenLyric = new Set<string>();

    if (entry.deity) {
      for (const tok of tokenizeAlpha(entry.deity)) {
        addWeightedTerm(highAcc, tok, 3, seenHigh);
      }
    }

    if (entry.ragaName) {
      const ragaClean = entry.ragaName.trim();
      if (ragaClean && ragaClean.toLowerCase() !== 'unspecified') {
        const variants = ragaClean.split(/[,/()]+/);
        for (const variant of variants) {
          const toks = tokenizeAlpha(variant);
          for (const tok of toks) {
            addWeightedTerm(highAcc, tok, 3, seenHigh);
          }
          if (toks.length === 2) {
            addWeightedTerm(highAcc, `${toks[0]} ${toks[1]}`, 3, seenHigh);
          }
        }
      }
    }

    const titleTokens = tokenizeAlpha(entry.title);
    for (let t = 0; t < titleTokens.length; t++) {
      addWeightedTerm(highAcc, titleTokens[t], 2, seenHigh);
      if (t + 1 < titleTokens.length) {
        const pair = `${titleTokens[t]} ${titleTokens[t + 1]}`;
        if (pair.length >= 7) {
          addWeightedTerm(highAcc, pair, 2, seenHigh);
        }
      }
    }

    const lyricSource =
      entry.romanLines && entry.romanLines.length > 0
        ? entry.romanLines.join(' ')
        : entry.searchText || '';
    if (lyricSource) {
      for (const tok of tokenizeAlpha(lyricSource)) {
        if (tok.length >= 4 && !highAcc.has(tok)) {
          addWeightedTerm(lyricAcc, tok, 1, seenLyric);
        }
      }
    }
  }

  // Merge high-weight terms + top frequent lyric terms (>= 2 occurrences)
  const sortedLyric = Array.from(lyricAcc.entries())
    .filter(([, meta]) => meta.docFreq >= 2)
    .sort((a, b) => b[1].docFreq - a[1].docFreq)
    .slice(0, MAX_LYRIC_TERMS);

  const combined = new Map<string, { weight: number; docFreq: number }>(highAcc);
  for (const [term, meta] of sortedLyric) {
    if (!combined.has(term)) {
      combined.set(term, meta);
    }
  }

  const exactSet = new Set<string>();
  const bySkeleton = new Map<string, LexiconEntry[]>();
  const byVoiceSkeleton = new Map<string, LexiconEntry[]>();
  const byVoiceLen = new Map<number, LexiconEntry[]>();

  for (const [term, meta] of combined) {
    exactSet.add(term);
    const skeleton = indicPhoneticSkeleton(term);
    const voiceSkeleton = voicePhoneticSkeleton(term);
    if (!skeleton && !voiceSkeleton) continue;

    const item: LexiconEntry = {
      term,
      skeleton,
      voiceSkeleton,
      weight: meta.weight,
      docFreq: meta.docFreq,
    };

    if (skeleton) {
      const list = bySkeleton.get(skeleton);
      if (list) list.push(item);
      else bySkeleton.set(skeleton, [item]);
    }
    if (voiceSkeleton) {
      const vList = byVoiceSkeleton.get(voiceSkeleton);
      if (vList) vList.push(item);
      else byVoiceSkeleton.set(voiceSkeleton, [item]);

      const lenList = byVoiceLen.get(voiceSkeleton.length);
      if (lenList) lenList.push(item);
      else byVoiceLen.set(voiceSkeleton.length, [item]);
    }
  }

  const sortBucket = (arr: LexiconEntry[]) =>
    arr.sort((a, b) => b.weight - a.weight || b.docFreq - a.docFreq || a.term.length - b.term.length);

  for (const list of bySkeleton.values()) sortBucket(list);
  for (const list of byVoiceSkeleton.values()) sortBucket(list);
  for (const list of byVoiceLen.values()) sortBucket(list);

  const lexicon: CatalogVoiceLexicon = {
    exactSet,
    bySkeleton,
    byVoiceSkeleton,
    byVoiceLen,
  };
  LEXICON_CACHE.set(entries, lexicon);
  return lexicon;
}

function findBestLexiconSnap(
  candidateToken: string,
  lexicon: CatalogVoiceLexicon,
  minWeight: number,
  minSim: number,
): string | null {
  if (candidateToken.length < 4) return null;
  if (lexicon.exactSet.has(candidateToken)) return candidateToken;

  const skel = indicPhoneticSkeleton(candidateToken);
  const vSkel = voicePhoneticSkeleton(candidateToken);
  if (!vSkel || vSkel.length < 3) return null;

  // 1. Exact skeleton hit
  const exactVoice = lexicon.byVoiceSkeleton.get(vSkel)?.find((e) => e.weight >= minWeight);
  if (exactVoice) return exactVoice.term;
  if (skel) {
    const exactSkel = lexicon.bySkeleton.get(skel)?.find((e) => e.weight >= minWeight);
    if (exactSkel) return exactSkel.term;
  }

  // 2. Bounded edit-distance lookup across length buckets [len-1 .. len+1]
  const targetLen = vSkel.length;
  const maxDist = targetLen >= 7 ? 2 : targetLen >= 4 ? 1 : 0;
  if (maxDist === 0) return null;

  let bestTerm: string | null = null;
  let bestScore = -1;

  for (let len = targetLen - 1; len <= targetLen + 1; len++) {
    const bucket = lexicon.byVoiceLen.get(len);
    if (!bucket) continue;
    const scanLimit = Math.min(bucket.length, MAX_BUCKET_SCAN);
    for (let i = 0; i < scanLimit; i++) {
      const entry = bucket[i];
      if (entry.weight < minWeight) continue;
      // Fast first-letter consonant compatibility check when comparing short words
      const dist = boundedLevenshtein(vSkel, entry.voiceSkeleton, maxDist);
      if (dist > maxDist) continue;
      const maxLen = Math.max(vSkel.length, entry.voiceSkeleton.length);
      const sim = 1 - dist / maxLen;
      if (sim < minSim) continue;

      const score = sim * 100 + entry.weight * 8 + Math.min(12, Math.log1p(entry.docFreq) * 2);
      if (score > bestScore) {
        bestScore = score;
        bestTerm = entry.term;
      }
    }
  }

  return bestTerm;
}

/**
 * Post-corrects a voice search query against the ~4K catalog phonetic lexicon:
 * merges split recognizer mishearings (`"charu casey"` -> `"charukesi"`,
 * `"not a raja"` -> `"nataraja"`) and snaps misheard single tokens (`"shamboo"` -> `"shambho"`).
 */
export function snapVoiceQueryToCatalog(
  rawQuery: string,
  entries: readonly BhajanIndexEntry[],
): VoiceSnapResult {
  const cleanRaw = String(rawQuery || '').trim();
  if (!cleanRaw || entries.length === 0) {
    return { snappedQuery: cleanRaw, changed: false, replacements: [] };
  }

  const tokens = tokenizeAlpha(cleanRaw);
  if (tokens.length === 0) {
    return { snappedQuery: cleanRaw, changed: false, replacements: [] };
  }

  const lexicon = buildCatalogVoiceLexicon(entries);
  const outTokens: string[] = [];
  const replacements: VoiceLexiconReplacement[] = [];

  let i = 0;
  while (i < tokens.length) {
    let matchedCompound = false;

    // 1. Multi-token merge pass (3 tokens then 2 tokens)
    for (const width of [3, 2]) {
      if (i + width > tokens.length) continue;
      const slice = tokens.slice(i, i + width);
      if (slice.some((tok) => PROTECTED_VOICE_WORDS.has(tok))) continue;
      const hasUnknown = slice.some((tok) => !lexicon.exactSet.has(tok));
      if (!hasUnknown) continue;

      const joined = slice.join('');
      if (joined.length < 6) continue;
      const snappedCompound = findBestLexiconSnap(joined, lexicon, 2, 0.72);
      if (snappedCompound) {
        const fromPhrase = slice.join(' ');
        outTokens.push(snappedCompound);
        if (snappedCompound !== fromPhrase) {
          replacements.push({ from: fromPhrase, to: snappedCompound });
        }
        i += width;
        matchedCompound = true;
        break;
      }
    }
    if (matchedCompound) continue;

    // 2. Single-token snap pass
    const tok = tokens[i];
    if (tok.length >= 4 && !PROTECTED_VOICE_WORDS.has(tok) && !lexicon.exactSet.has(tok)) {
      const snappedSingle = findBestLexiconSnap(tok, lexicon, 1, 0.74);
      if (snappedSingle && snappedSingle !== tok) {
        outTokens.push(snappedSingle);
        replacements.push({ from: tok, to: snappedSingle });
        i += 1;
        continue;
      }
    }

    outTokens.push(tok);
    i += 1;
  }

  const snappedQuery = outTokens.join(' ').trim();
  return {
    snappedQuery: snappedQuery || cleanRaw,
    changed: replacements.length > 0 && snappedQuery.toLowerCase() !== cleanRaw.toLowerCase(),
    replacements,
  };
}

function fieldBonusForScore(field: string | undefined): number {
  switch (field) {
    case 'title':
      return 35;
    case 'alias':
      return 30;
    case 'raga':
    case 'deity':
      return 25;
    default:
      return 10;
  }
}

/**
 * Evaluates multiple speech-recognition hypotheses against command grammar and the ~4K catalog
 * (via `snapVoiceQueryToCatalog` + `searchBhajanIndexEntries`), picking the strongest valid action.
 */
export function resolveBestVoiceTranscript(
  candidates: readonly string[],
  entries: readonly BhajanIndexEntry[],
): ResolvedVoiceCandidate | null {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const cand of candidates) {
    const clean = String(cand || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(clean);
  }
  if (unique.length === 0) return null;

  let best: (ResolvedVoiceCandidate & { rankScore: number }) | null = null;

  for (let idx = 0; idx < unique.length; idx++) {
    const transcript = unique[idx];
    const parsed = parseVoiceCommand(transcript);
    if (!parsed) continue;

    if (
      parsed.kind === 'playback' ||
      parsed.kind === 'projector_control' ||
      parsed.kind === 'preference' ||
      parsed.kind === 'play_liked' ||
      parsed.kind === 'play_playlist'
    ) {
      const rankScore = 1000 - idx * 5;
      if (!best || rankScore > best.rankScore) {
        best = {
          transcript,
          action: parsed,
          matchCount: 0,
          closeCount: 0,
          rankScore,
        };
      }
      continue;
    }

    const rawQuery = parsed.query;
    const snap = snapVoiceQueryToCatalog(rawQuery, entries);
    const effectiveQuery = snap.snappedQuery;
    const snappedRes = searchBhajanIndexEntries(entries, effectiveQuery, { limit: 5, closeLimit: 5 });

    let chosenQuery = effectiveQuery;
    let chosenRes = snappedRes;
    if (snap.changed && effectiveQuery.toLowerCase() !== rawQuery.toLowerCase()) {
      const rawRes = searchBhajanIndexEntries(entries, rawQuery, { limit: 5, closeLimit: 5 });
      if (rawRes.allMatchedEntries.length > snappedRes.allMatchedEntries.length && rawRes.results[0]) {
        chosenQuery = rawQuery;
        chosenRes = rawRes;
      }
    }

    const matchCount = chosenRes.allMatchedEntries.length;
    const closeCount = chosenRes.closeEnoughResults.length;
    const topMatch = chosenRes.results[0];
    const topClose = chosenRes.closeEnoughResults[0];

    let rankScore = 20 - idx * 4;
    if (matchCount > 0 && topMatch) {
      rankScore = 500 + Math.min(250, topMatch.score) + fieldBonusForScore(topMatch.matchedField) - idx * 4;
    } else if (closeCount > 0 && topClose) {
      rankScore = 150 + Math.min(100, topClose.score) - idx * 4;
    }

    const nextAction: VoiceCommandAction =
      parsed.kind === 'play_search'
        ? { ...parsed, query: chosenQuery }
        : { ...parsed, query: chosenQuery };

    if (!best || rankScore > best.rankScore) {
      best = {
        transcript,
        action: nextAction,
        snappedQuery: chosenQuery,
        snappedFrom: chosenQuery.toLowerCase() !== rawQuery.toLowerCase() ? rawQuery : undefined,
        matchCount,
        closeCount,
        rankScore,
      };
    }
  }

  if (!best) return null;
  return {
    transcript: best.transcript,
    action: best.action,
    snappedQuery: best.snappedQuery,
    snappedFrom: best.snappedFrom,
    matchCount: best.matchCount,
    closeCount: best.closeCount,
  };
}
