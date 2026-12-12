import type { Bhajan, BhajanIndexEntry, RecordingSource, TrackType } from './types';

export type StreamModeKind = 'discovery' | 'for_you' | 'liked_only';

/**
 * Generates a fresh positive 31-bit random integer seed for shuffles so every
 * session, device, and user starts from a distinct random ordering.
 */
export function createRandomShuffleSeed(previousSeed?: number): number {
  const pick = (): number => {
    try {
      const cryptoObj = globalThis.crypto;
      if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
        const buf = new Uint32Array(1);
        cryptoObj.getRandomValues(buf);
        const n = (buf[0] & 0x7fffffff) || 1;
        return n;
      }
    } catch {
      // Fallback below
    }
    const mixed = ((Date.now() & 0x7fffffff) ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
    return (mixed & 0x7fffffff) || 1;
  };
  let next = pick();
  if (typeof previousSeed === 'number' && next === previousSeed) {
    next = (next % 0x7ffffffe) + 1;
    if (next === previousSeed) next = next + 1;
  }
  return next;
}
export type StreamMediaMode = 'audio' | 'video';
export type StreamLanguageFilter =
  | 'sanskrit_hindi'
  | 'english'
  | 'japanese'
  | 'tamil'
  | 'telugu'
  | 'spanish'
  | 'all';

export const STREAM_LANGUAGE_OPTIONS: ReadonlyArray<{
  value: StreamLanguageFilter;
  label: string;
  shortLabel: string;
}> = [
  { value: 'sanskrit_hindi', label: 'Sanskrit / Hindi', shortLabel: 'Sanskrit / Hindi' },
  { value: 'english', label: 'English', shortLabel: 'English' },
  { value: 'japanese', label: 'Japanese', shortLabel: 'Japanese' },
  { value: 'tamil', label: 'Tamil', shortLabel: 'Tamil' },
  { value: 'telugu', label: 'Telugu', shortLabel: 'Telugu' },
  { value: 'spanish', label: 'Spanish', shortLabel: 'Spanish' },
  { value: 'all', label: 'All Languages', shortLabel: 'All Languages' },
];

export const STREAM_BEAT_OPTIONS: ReadonlyArray<{
  value: string;
  label: string;
}> = [
  { value: '', label: 'All Beats' },
  { value: '8_beat', label: '8 Beat (Keherwa / Adi)' },
  { value: '6_beat', label: '6 Beat (Dadra)' },
  { value: '7_beat', label: '7 Beat (Rupak)' },
  { value: '10_beat', label: '10 Beat (Jhaptaal)' },
];

export const STREAM_TEMPO_OPTIONS: ReadonlyArray<{
  value: string;
  label: string;
}> = [
  { value: '', label: 'All Speeds' },
  { value: 'Slow', label: 'Slow' },
  { value: 'Medium Slow', label: 'Medium Slow' },
  { value: 'Medium', label: 'Medium' },
  { value: 'Medium Fast', label: 'Medium Fast' },
  { value: 'Fast', label: 'Fast' },
  { value: 'Very Fast', label: 'Very Fast' },
];

export function matchesStreamLanguageFilter(
  language: string | null | undefined,
  filter: StreamLanguageFilter,
): boolean {
  const raw = (language || '').trim().toLowerCase();
  switch (filter) {
    case 'all':
      return true;
    case 'sanskrit_hindi':
      return !raw || raw.includes('sanskrit') || raw.includes('hindi');
    case 'english':
      return raw.includes('english');
    case 'japanese':
      return raw.includes('japanese');
    case 'tamil':
      return raw.includes('tamil');
    case 'telugu':
      return raw.includes('telugu');
    case 'spanish':
      return raw.includes('spanish');
    default:
      return true;
  }
}

export function normalizeBeatFamilyKey(beat?: string | null): string {
  const low = (beat || '').trim().toLowerCase();
  if (!low) return '';
  if (
    low === '8_beat' ||
    /\b(?:8[\s-]*beats?|8beat|keherw|keherv|keharw|kaharw|kaherw|kehrw|adi)\b/i.test(low)
  ) {
    return '8_beat';
  }
  if (low === '6_beat' || /\b(?:6[\s-]*beats?|6beat|dadra|dadar)\b/i.test(low)) {
    return '6_beat';
  }
  if (
    low === '7_beat' ||
    /\b(?:7[\s-]*beats?|7beat|rupak|misra[\s-]*chapu|mishra[\s-]*chapu|misrachapu|mishrachapu)\b/i.test(low)
  ) {
    return '7_beat';
  }
  if (low === '10_beat' || /\b(?:10[\s-]*beats?|10beat|jhap)\b/i.test(low)) {
    return '10_beat';
  }
  return low;
}

export function normalizeTempoFilterKey(tempo?: string | null): string {
  const low = (tempo || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!low) return '';
  switch (low) {
    case 's':
    case 'slow':
      return 'slow';
    case 'ms':
    case 'medium slow':
    case 'med slow':
      return 'medium_slow';
    case 'm':
    case 'medium':
    case 'med':
    case 'moderate':
      return 'medium';
    case 'mf':
    case 'medium fast':
    case 'med fast':
      return 'medium_fast';
    case 'f':
    case 'fast':
      return 'fast';
    case 'vf':
    case 'very fast':
    case 'veryfast':
      return 'very_fast';
    default:
      return low.replace(/[^a-z0-9]+/g, '_');
  }
}

const DEITY_ALIASES: Record<string, string> = {
  anjaneya: 'hanuman',
};

function normalizeDeityToken(raw?: string | null): string {
  const low = (raw || '').trim().toLowerCase();
  if (!low) return '';
  return low
    .split(/[,;/]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => DEITY_ALIASES[part] ?? part)
    .join(', ');
}

const SPECIAL_TRACK_TITLE_RE =
  /\b(?:karaoke|instrumental|nadasudha|nada\s+sudha|on\s+veena|violin\s+instrumental|flute\s+instrumental|sitar\s+instrumental|episode\s+\d+|sama\s*[-–]\s*\d+|ramayana\s+through\s+sai\s+bhajans|100\s+million\s+views|channel\s+launching|global\s+akhanda\s+bhajan|story\s+of\s+the\s+vibhuti\s+mantra|who\s+is\s+sri\s+sathya\s+sai)\b/i;

const SPECIAL_RECORDING_RE =
  /(?:^|[\s_\-/|])(?:karaoke|gents_karaoke|ladies_karaoke|instrumental|nadasudha|nada_sudha|on_veena|on\s+veena|violin\s+instrumental)(?:$|[\s_\-./|])/i;

/**
 * Returns true when a catalog item is an instrumental, karaoke, or special non-bhajan track
 * that should be excluded from standard vocal random streams and missing-lyrics queues.
 */
export function isSpecialOrInstrumentalTrack(item: {
  title?: string | null;
  trackType?: TrackType | null;
} | null | undefined): boolean {
  if (!item) return false;
  if (
    item.trackType === 'instrumental' ||
    item.trackType === 'karaoke' ||
    item.trackType === 'special'
  ) {
    return true;
  }
  return Boolean(item.title && SPECIAL_TRACK_TITLE_RE.test(item.title));
}

const TUTOR_RECORDING_RE = /\b(?:bhajan\s+tutor|bhajan\s+classroom)\b/i;

/**
 * Returns true when an individual recording inside a bhajan entry is karaoke or instrumental.
 */
export function isKaraokeOrInstrumentalRecording(
  rec: Pick<RecordingSource, 'label' | 'externalUrl' | 'localPath'> | null | undefined,
): boolean {
  if (!rec) return false;
  const text = `${rec.label || ''} ${rec.externalUrl || ''} ${rec.localPath || ''}`;
  return SPECIAL_RECORDING_RE.test(text);
}

/**
 * Returns true when an individual recording is a Bhajan Tutor or Classroom instructional track.
 */
export function isTutorRecording(
  rec: Pick<RecordingSource, 'collection' | 'isTutor' | 'label'> | null | undefined,
): boolean {
  if (!rec) return false;
  if (rec.isTutor === true || rec.collection === 'bhajan_tutor') return true;
  return Boolean(rec.label && TUTOR_RECORDING_RE.test(rec.label));
}

export interface BhajanRecommendation {
  entry: BhajanIndexEntry;
  score: number;
  reasons: string[];
  matchedRaga?: string;
  matchedDeity?: string;
}

const IGNORED_RAGA_KEYS = new Set([
  '',
  'traditional',
  'unspecified',
  'pending sai rhythms sync',
  'unknown',
  'n/a',
]);

/**
 * Normalize a Raga label to a canonical lowercase comparison key (`""` when non-specific).
 */
export function normalizeRagaKey(raga?: string | null): string {
  if (!raga) return '';
  let cleaned = raga
    .toLowerCase()
    .replace(/^(?:raga|ragam)\s+/i, '')
    .replace(/\s+(?:raga|ragam)$/i, '')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (IGNORED_RAGA_KEYS.has(cleaned)) {
    cleaned = '';
  }
  return cleaned;
}

/**
 * Matches a candidate entry raga against a filter query, supporting multi-raga
 * compound names (e.g., `"Mohanam / Bhoop"` matching `"Bhoop"`, or
 * `"Charukeshi"` matching `"Charukesi"` / `"~ Charukeshi"`).
 */
export function matchesRagaFilter(entryRaga: string | null | undefined, filterRaga: string): boolean {
  const wanted = normalizeRagaKey(filterRaga);
  if (!wanted) return true;
  const normalizedEntry = normalizeRagaKey(entryRaga);
  if (!normalizedEntry) return false;
  if (normalizedEntry === wanted) return true;

  // Match slash-separated segments (e.g. "mohanam bhoop" or "~ charukeshi")
  const rawSegments = String(entryRaga || '')
    .split(/[\/,~()+]+/)
    .map((seg) => normalizeRagaKey(seg))
    .filter(Boolean);
  if (rawSegments.some((seg) => seg === wanted)) return true;

  // Whole-token match so short aliases like "bhoop" match "mohanam bhoop"
  const wantedTokens = wanted.split(' ').filter(Boolean);
  const entryTokens = normalizedEntry.split(' ').filter(Boolean);
  if (
    wantedTokens.length === 1 &&
    wantedTokens[0].length >= 4 &&
    entryTokens.some((tok) => tok === wantedTokens[0])
  ) {
    return true;
  }

  return false;
}

/**
 * Resolve any saved liked IDs (including old slugs in `slugAliases`) against current entries.
 */
export function resolveLikedSet(
  likedIds: readonly string[],
  entries: readonly BhajanIndexEntry[],
): Set<string> {
  const rawSet = new Set(likedIds.map((id) => id.trim()).filter(Boolean));
  const resolved = new Set<string>();
  for (const entry of entries) {
    if (
      rawSet.has(entry.id) ||
      rawSet.has(entry.slug) ||
      entry.slugAliases?.some((alias) => rawSet.has(alias))
    ) {
      resolved.add(entry.id);
    }
  }
  return resolved;
}

function makeRng(seed?: number): () => number {
  if (seed === undefined) {
    return () => Math.random();
  }
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleWithRng<T>(items: readonly T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Recommend unliked bhajans matching the user's liked Ragas, Deities, and Beats.
 * When `likedIds` produces zero liked profile entries, falls back to verified playable picks.
 */
export function computeSimilarBhajans(
  likedIds: readonly string[],
  entries: readonly BhajanIndexEntry[],
  options?: { limit?: number; onlyPlayable?: boolean; seed?: number },
): BhajanRecommendation[] {
  const limit = Math.max(1, options?.limit ?? 18);
  const onlyPlayable = options?.onlyPlayable ?? false;
  const rng = typeof options?.seed === 'number' ? makeRng(options.seed) : null;
  const likedSet = resolveLikedSet(likedIds, entries);

  const ragaCounts = new Map<string, { count: number; display: string }>();
  const deityCounts = new Map<string, number>();
  const beatCounts = new Map<string, number>();

  for (const entry of entries) {
    if (!likedSet.has(entry.id)) continue;
    const rKey = normalizeRagaKey(entry.ragaName);
    if (rKey) {
      const prev = ragaCounts.get(rKey);
      ragaCounts.set(rKey, {
        count: (prev?.count ?? 0) + 1,
        display: prev?.display ?? (entry.ragaName || rKey),
      });
    }
    const deity = normalizeDeityToken(entry.deity);
    if (deity && deity !== 'universal') {
      deityCounts.set(deity, (deityCounts.get(deity) ?? 0) + 1);
    }
    const beat = entry.beat?.trim().toLowerCase();
    if (beat) {
      beatCounts.set(beat, (beatCounts.get(beat) ?? 0) + 1);
    }
  }

  const hasPlayable = entries.some((e) => e.recordingCount > 0 && !isSpecialOrInstrumentalTrack(e));
  const candidates = entries.filter((e) => {
    if (likedSet.has(e.id)) return false;
    if (isSpecialOrInstrumentalTrack(e)) return false;
    if (onlyPlayable && hasPlayable && e.recordingCount <= 0) return false;
    return true;
  });

  if (ragaCounts.size === 0 && deityCounts.size === 0 && beatCounts.size === 0) {
    const verifiedOrPlayable = candidates.filter(
      (e) => e.recordingCount > 0 || e.metadataSource === 'sairhythms_verified',
    );
    let ordered: BhajanIndexEntry[];
    if (rng) {
      const playableVerified = verifiedOrPlayable.filter(
        (e) => e.recordingCount > 0 && e.metadataSource === 'sairhythms_verified',
      );
      const pool = playableVerified.length >= limit ? playableVerified : verifiedOrPlayable;
      ordered = shuffleWithRng(pool, rng);
    } else {
      ordered = [...verifiedOrPlayable].sort((a, b) => {
        const aVer = a.metadataSource === 'sairhythms_verified' ? 1 : 0;
        const bVer = b.metadataSource === 'sairhythms_verified' ? 1 : 0;
        if (bVer !== aVer) return bVer - aVer;
        if (b.recordingCount !== a.recordingCount) return b.recordingCount - a.recordingCount;
        return a.title.localeCompare(b.title);
      });
    }
    return ordered
      .slice(0, limit)
      .map((entry) => ({
        entry,
        score: (entry.recordingCount > 0 ? 1.0 : 0.2) + (entry.metadataSource === 'sairhythms_verified' ? 0.5 : 0),
        reasons: [
          ...(entry.ragaName ? [`Raga: ${entry.ragaName}`] : []),
          ...(entry.deity ? [`Deity: ${entry.deity}`] : []),
        ],
      }));
  }

  const scored: Array<BhajanRecommendation & { jitter?: number }> = [];
  for (const entry of candidates) {
    let score = 0;
    const reasons: string[] = [];
    let matchedRaga: string | undefined;
    let matchedDeity: string | undefined;

    const rKey = normalizeRagaKey(entry.ragaName);
    const rInfo = rKey ? ragaCounts.get(rKey) : undefined;
    if (rInfo) {
      score += 4.0 * (1 + Math.min(rInfo.count - 1, 3) * 0.25);
      matchedRaga = entry.ragaName || rInfo.display;
      reasons.push(`Same Raga: ${matchedRaga}`);
    }

    const deityLow = normalizeDeityToken(entry.deity);
    const dCount = deityLow ? deityCounts.get(deityLow) ?? 0 : 0;
    if (dCount > 0) {
      score += 2.0 * (1 + Math.min(dCount - 1, 3) * 0.2);
      matchedDeity = entry.deity;
      reasons.push(`Deity: ${entry.deity}`);
    }

    const beatLow = entry.beat?.trim().toLowerCase() || '';
    const bCount = beatLow ? beatCounts.get(beatLow) ?? 0 : 0;
    if (bCount > 0) {
      score += 1.2;
      reasons.push(`Beat: ${entry.beat}`);
    }

    if (score <= 0) continue;

    if (entry.recordingCount > 0) {
      score += 0.8;
    }
    if (entry.metadataSource === 'sairhythms_verified') {
      score += 0.4;
    }

    if (score > 1.2) {
      scored.push({
        entry,
        score: Math.round(score * 1000) / 1000,
        reasons,
        matchedRaga,
        matchedDeity,
        ...(rng ? { jitter: rng() } : {}),
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (rng && a.jitter !== undefined && b.jitter !== undefined && b.jitter !== a.jitter) {
      return b.jitter - a.jitter;
    }
    if (b.entry.recordingCount !== a.entry.recordingCount) {
      return b.entry.recordingCount - a.entry.recordingCount;
    }
    return a.entry.title.localeCompare(b.entry.title);
  });

  if (!rng) {
    return scored.slice(0, limit);
  }

  const topPool = scored
    .slice(0, Math.max(limit * 3, 54))
    .map(({ jitter: _jitter, ...rec }) => rec);
  const bandSize = 8;
  const varied: BhajanRecommendation[] = [];
  for (let i = 0; i < topPool.length; i += bandSize) {
    varied.push(...shuffleWithRng(topPool.slice(i, i + bandSize), rng));
  }
  return varied.slice(0, limit);
}

/**
 * Group similar-raga recommendations into browseable shelves by matched Raga.
 */
export function groupRecommendationsByRaga(
  recs: readonly BhajanRecommendation[],
  maxGroups = 4,
): Array<{ ragaName: string; items: BhajanRecommendation[] }> {
  const byKey = new Map<string, { ragaName: string; items: BhajanRecommendation[]; topScore: number }>();
  for (const rec of recs) {
    if (!rec.matchedRaga) continue;
    const key = normalizeRagaKey(rec.matchedRaga);
    if (!key) continue;
    const bucket = byKey.get(key);
    if (bucket) {
      bucket.items.push(rec);
      if (rec.score > bucket.topScore) bucket.topScore = rec.score;
    } else {
      byKey.set(key, { ragaName: rec.matchedRaga, items: [rec], topScore: rec.score });
    }
  }

  return Array.from(byKey.values())
    .sort((a, b) => {
      if (b.items.length !== a.items.length) return b.items.length - a.items.length;
      return b.topScore - a.topScore;
    })
    .slice(0, maxGroups)
    .map(({ ragaName, items }) => ({ ragaName, items }));
}

/**
 * Returns true if an index entry has at least one direct non-YouTube audio recording (e.g. Sai Rhythms MP3).
 */
export function entryHasDirectAudio(entry: BhajanIndexEntry): boolean {
  if (typeof entry.hasDirectAudio === 'boolean') return entry.hasDirectAudio;
  return entry.recordingCount > 0 && entry.metadataSource === 'sairhythms_verified';
}

/**
 * Build a playable-first randomized stream queue for Discovery, For You, or Liked Radio.
 * Includes all playable bhajans (both direct-audio MP3 and YouTube A/V entries) in a unified
 * stream; `pickStreamRecording` handles preferring MP3 audio or YouTube video per track.
 */
export function buildStreamQueue(
  entries: readonly BhajanIndexEntry[],
  options: {
    mode: StreamModeKind;
    likedIds: readonly string[];
    deityFilter?: string;
    deityFilters?: readonly string[];
    ragaFilter?: string;
    ragaFilters?: readonly string[];
    languageFilter?: StreamLanguageFilter;
    languageFilters?: readonly StreamLanguageFilter[];
    beatFilter?: string;
    tempoFilter?: string;
    tempoFilters?: readonly string[];
    mediaMode?: StreamMediaMode;
    includeTrackTypes?: readonly TrackType[];
    seed?: number;
  },
): BhajanIndexEntry[] {
  const rng = makeRng(options.seed);
  const deityWanted = normalizeDeityToken(options.deityFilter);
  const deityWantedList = (options.deityFilters ?? [])
    .map((d) => normalizeDeityToken(d))
    .filter((d) => Boolean(d) && d !== 'all');
  const ragaWanted = normalizeRagaKey(options.ragaFilter);
  const ragaWantedList = (options.ragaFilters ?? [])
    .map((r) => normalizeRagaKey(r))
    .filter(Boolean);
  const beatWanted = normalizeBeatFamilyKey(options.beatFilter);
  const tempoWanted = normalizeTempoFilterKey(options.tempoFilter);
  const tempoWantedList = (options.tempoFilters ?? [])
    .map((t) => normalizeTempoFilterKey(t))
    .filter(Boolean);
  const allowedTrackTypes =
    options.includeTrackTypes && options.includeTrackTypes.length > 0
      ? new Set<TrackType>(options.includeTrackTypes)
      : null;
  const languageWantedList = (options.languageFilters ?? []).filter(Boolean);
  const effectiveLangFilter: StreamLanguageFilter =
    options.languageFilter ??
    (options.mode === 'discovery' && !allowedTrackTypes ? 'sanskrit_hindi' : 'all');

  const matching = entries.filter((e) => {
    if (allowedTrackTypes) {
      const resolvedType: TrackType =
        e.trackType ?? (isSpecialOrInstrumentalTrack(e) ? 'special' : 'bhajan');
      if (!allowedTrackTypes.has(resolvedType)) return false;
    } else if (options.mode !== 'liked_only' && isSpecialOrInstrumentalTrack(e)) {
      return false;
    }
    if (languageWantedList.length > 0) {
      if (!languageWantedList.some((lf) => matchesStreamLanguageFilter(e.language, lf))) {
        return false;
      }
    } else if (!matchesStreamLanguageFilter(e.language, effectiveLangFilter)) {
      return false;
    }
    if (deityWantedList.length > 0) {
      const entryDeity = normalizeDeityToken(e.deity);
      if (!deityWantedList.some((d) => entryDeity.includes(d))) return false;
    } else if (deityWanted && deityWanted !== 'all') {
      if (!normalizeDeityToken(e.deity).includes(deityWanted)) return false;
    }
    if (ragaWantedList.length > 0) {
      if (!ragaWantedList.some((r) => matchesRagaFilter(e.ragaName, r))) return false;
    } else if (ragaWanted) {
      if (!matchesRagaFilter(e.ragaName, ragaWanted)) return false;
    }
    if (beatWanted) {
      if (normalizeBeatFamilyKey(e.beat) !== beatWanted) return false;
    }
    if (tempoWantedList.length > 0) {
      const entryTempo = normalizeTempoFilterKey(e.tempo);
      if (!tempoWantedList.includes(entryTempo)) return false;
    } else if (tempoWanted) {
      if (normalizeTempoFilterKey(e.tempo) !== tempoWanted) return false;
    }
    return true;
  });

  const playable = matching.filter((e) => e.recordingCount > 0);
  const pool = playable.length > 0 ? playable : matching;

  if (options.mode === 'liked_only') {
    const likedAllSet = resolveLikedSet(options.likedIds, matching);
    const likedMatches = matching.filter((e) => likedAllSet.has(e.id));
    const likedPlayable = likedMatches.filter((e) => e.recordingCount > 0);
    return shuffleWithRng(likedPlayable.length > 0 ? likedPlayable : likedMatches, rng);
  }

  if (options.mode === 'discovery') {
    return shuffleWithRng(pool, rng);
  }

  // 'for_you': blend ~70% similar-raga/deity picks with ~30% fresh discovery shuffles
  const recs = computeSimilarBhajans(options.likedIds, pool, { limit: 80, onlyPlayable: true }).map(
    (r) => r.entry,
  );
  const recIds = new Set(recs.map((e) => e.id));
  const discoveries = shuffleWithRng(
    pool.filter((e) => !recIds.has(e.id)),
    rng,
  );

  // Lightly shuffle top similarity bands while preserving high relevance early
  const bandSize = 6;
  const slightlyVariedRecs: BhajanIndexEntry[] = [];
  for (let i = 0; i < recs.length; i += bandSize) {
    slightlyVariedRecs.push(...shuffleWithRng(recs.slice(i, i + bandSize), rng));
  }

  const interleaved: BhajanIndexEntry[] = [];
  const seen = new Set<string>();
  let rIdx = 0;
  let dIdx = 0;
  while (rIdx < slightlyVariedRecs.length || dIdx < discoveries.length) {
    for (let k = 0; k < 2 && rIdx < slightlyVariedRecs.length; k += 1) {
      const item = slightlyVariedRecs[rIdx++];
      if (!seen.has(item.id)) {
        seen.add(item.id);
        interleaved.push(item);
      }
    }
    if (dIdx < discoveries.length) {
      const item = discoveries[dIdx++];
      if (!seen.has(item.id)) {
        seen.add(item.id);
        interleaved.push(item);
      }
    }
  }
  return interleaved;
}

/**
 * Returns playable-first, non-special bhajans sharing the active entry's Raga, excluding itself.
 */
export function computeSameRagaEntries(
  currentEntry: BhajanIndexEntry | null | undefined,
  entries: readonly BhajanIndexEntry[],
  limit = 12,
): BhajanIndexEntry[] {
  const targetRagaKey = normalizeRagaKey(currentEntry?.ragaName);
  if (!currentEntry || !targetRagaKey) return [];
  const matches = entries.filter(
    (entry) =>
      entry.id !== currentEntry.id &&
      !isSpecialOrInstrumentalTrack(entry) &&
      normalizeRagaKey(entry.ragaName) === targetRagaKey,
  );
  matches.sort((a, b) => {
    const aPlay = a.recordingCount > 0 ? 1 : 0;
    const bPlay = b.recordingCount > 0 ? 1 : 0;
    if (bPlay !== aPlay) return bPlay - aPlay;
    const aVer = a.metadataSource === 'sairhythms_verified' ? 1 : 0;
    const bVer = b.metadataSource === 'sairhythms_verified' ? 1 : 0;
    if (bVer !== aVer) return bVer - aVer;
    if (b.recordingCount !== a.recordingCount) return b.recordingCount - a.recordingCount;
    return a.title.localeCompare(b.title);
  });
  return matches.slice(0, Math.max(1, limit));
}

/**
 * Builds an ephemeral playlist queue from search or same-Raga matches.
 * Preserves input order by default, prefers playable (`recordingCount > 0`) entries,
 * deduplicates by ID, and shuffles deterministically when `shuffleSeed > 0`.
 */
export function buildTemporaryPlaylistQueue(
  entries: readonly BhajanIndexEntry[],
  options: { shuffleSeed?: number } = {},
): BhajanIndexEntry[] {
  const unique: BhajanIndexEntry[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!entry?.id || seen.has(entry.id)) continue;
    seen.add(entry.id);
    unique.push(entry);
  }
  if (unique.length === 0) return [];
  const playable = unique.filter((e) => e.recordingCount > 0);
  const pool = playable.length > 0 ? playable : unique;
  const seed = options.shuffleSeed ?? 0;
  return seed > 0 ? shuffleWithRng(pool, makeRng(seed)) : pool;
}

/** Returns true if a recording provides a direct non-YouTube audio stream or file. */
export function isDirectAudioRecording(rec: RecordingSource): boolean {
  if (rec.youtubeVideoId) return false;
  const url = rec.externalUrl?.trim() || '';
  if (url && /(?:youtube\.com|youtu\.be)/i.test(url)) return false;
  return Boolean(url || rec.localPath?.trim());
}

/** Returns true if a recording references a YouTube video (embeddable or link). */
export function isYouTubeRecording(rec: RecordingSource): boolean {
  if (rec.youtubeVideoId?.trim()) return true;
  return Boolean(rec.externalUrl && /(?:youtube\.com|youtu\.be)/i.test(rec.externalUrl));
}

/** Returns true if a recording has an audio URL/path or YouTube video reference. */
export function isPlayableRecording(rec: RecordingSource): boolean {
  return Boolean(rec.localPath?.trim() || rec.externalUrl?.trim() || rec.youtubeVideoId?.trim());
}

/**
 * Selects the optimal recording according to:
 *   1. Explicit user version selection (`preferredRecordingId`) when playable
 *   2. Admin-designated default version (`isDefault` / `bhajan.defaultRecordingId`),
 *      while respecting explicit `'video'` mode when a video option exists
 *   3. Sticky `'audio'` (direct MP3 first, preferring SSS Media Centre over Sai Rhythms)
 *      vs `'video'` (YouTube first) fallback across the unified stream queue.
 */
export function pickStreamRecording(
  bhajan: Bhajan | null | undefined,
  mediaMode: StreamMediaMode,
  preferredRecordingId?: string | null,
): {
  recording: RecordingSource | null;
  hasAudioOption: boolean;
  hasVideoOption: boolean;
  defaultRecordingId: string | null;
} {
  const recs = bhajan?.recordings ?? [];
  if (recs.length === 0) {
    return {
      recording: null,
      hasAudioOption: false,
      hasVideoOption: false,
      defaultRecordingId: null,
    };
  }

  const adminDefault =
    recs.find((r) => r.isDefault === true) ??
    (bhajan?.defaultRecordingId
      ? recs.find((r) => r.id === bhajan.defaultRecordingId)
      : undefined);
  const playableDefault = adminDefault && isPlayableRecording(adminDefault) ? adminDefault : null;

  const userPicked = preferredRecordingId
    ? recs.find((r) => r.id === preferredRecordingId && isPlayableRecording(r))
    : undefined;

  const vocalPreferred = !isSpecialOrInstrumentalTrack(bhajan ?? {});
  const candidateRecs = vocalPreferred
    ? (() => {
        const nonSpecial = recs.filter(
          (r) => !isKaraokeOrInstrumentalRecording(r) && !isTutorRecording(r),
        );
        if (nonSpecial.length > 0) return nonSpecial;
        const nonTutor = recs.filter((r) => !isTutorRecording(r));
        return nonTutor.length > 0 ? nonTutor : recs;
      })()
    : recs;

  const effectiveDefault =
    playableDefault &&
    (!isTutorRecording(playableDefault) || candidateRecs.every((r) => isTutorRecording(r)))
      ? playableDefault
      : null;

  const sssmcAudio =
    candidateRecs.find(
      (r) => isDirectAudioRecording(r) && r.collection === 'sssmediacentre_bhajan_a_day',
    ) ?? null;
  const directAudio = sssmcAudio ?? candidateRecs.find(isDirectAudioRecording) ?? null;
  const embeddableYt =
    candidateRecs.find((r) => isYouTubeRecording(r) && r.embeddable !== false) ?? null;
  const anyYt = embeddableYt ?? candidateRecs.find(isYouTubeRecording) ?? null;

  const preferred = userPicked
    ? userPicked
    : mediaMode === 'video'
      ? (effectiveDefault && isYouTubeRecording(effectiveDefault) ? effectiveDefault : null) ??
        anyYt ??
        effectiveDefault ??
        directAudio ??
        candidateRecs[0]
      : effectiveDefault ?? directAudio ?? anyYt ?? candidateRecs[0];

  return {
    recording: preferred,
    hasAudioOption: Boolean(directAudio),
    hasVideoOption: Boolean(anyYt),
    defaultRecordingId: adminDefault?.id ?? null,
  };
}
