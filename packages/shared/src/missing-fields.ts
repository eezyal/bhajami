import type { Bhajan, MissingFieldKey } from './types';

const MISSING_FIELD_ORDER: readonly MissingFieldKey[] = [
  'lyrics',
  'meaning',
  'gentsPitch',
  'ladiesPitch',
  'raga',
  'beat',
  'tempo',
  'notation',
  'alternateScripts',
];

/**
 * Returns true if a `lyricsSets` item is an empty stub or synthetic placeholder
 * (e.g., `"Roman (Title Seed)"` / `"(Full verses awaiting Sai Rhythms sync...)"`).
 */
export function isPlaceholderLyricsSet(
  set: { language?: string; lines?: readonly string[] } | null | undefined,
): boolean {
  if (!set || !Array.isArray(set.lines) || set.lines.length === 0) return true;
  if (typeof set.language === 'string' && /title seed/i.test(set.language)) return true;
  if (set.lines.every((l) => typeof l !== 'string' || !l.trim())) return true;
  if (set.lines.some((l) => typeof l === 'string' && /awaiting sai rhythms/i.test(l))) return true;
  return false;
}

/** Filters out empty or synthetic placeholder lyrics sets, preserving authentic lyrics. */
export function filterAuthenticLyricsSets<
  T extends { language?: string; lines?: readonly string[] },
>(sets: readonly T[] | null | undefined): T[] {
  if (!Array.isArray(sets)) return [];
  return sets.filter((s) => !isPlaceholderLyricsSet(s));
}

/** Returns true when a bhajan has authentic non-placeholder lyrics and `lyricsMissing !== true`. */
export function hasAuthenticBhajanLyrics(bhajan: Partial<Bhajan> | null | undefined): boolean {
  if (!bhajan || bhajan.lyricsMissing === true) return false;
  return filterAuthenticLyricsSets(bhajan.lyricsSets).length > 0;
}

/**
 * Computes which curated metadata or lyric fields are missing or placeholder-estimated
 * for a bhajan record, returning keys in a stable sorted order.
 */
export function getMissingBhajanFields(bhajan: Partial<Bhajan>): MissingFieldKey[] {
  const missing: MissingFieldKey[] = [];

  const authenticSets = filterAuthenticLyricsSets(bhajan.lyricsSets);
  const lyricsAbsent = bhajan.lyricsMissing === true || authenticSets.length === 0;
  if (lyricsAbsent) missing.push('lyrics');

  if (!bhajan.meaning?.trim() || bhajan.meaning.startsWith('Synced from local')) {
    missing.push('meaning');
  }

  if (!bhajan.gentsPitch || bhajan.isEstimated === true) {
    missing.push('gentsPitch');
  }

  if (!bhajan.ladiesPitch || bhajan.isEstimated === true) {
    missing.push('ladiesPitch');
  }

  const ragaName = bhajan.raga?.name?.trim() || '';
  if (
    !ragaName ||
    (/^(Traditional|Pending Sai Rhythms Sync)$/i.test(ragaName) && !bhajan.raga?.arohanam)
  ) {
    missing.push('raga');
  }

  if (!bhajan.beat?.trim() || bhajan.isEstimated === true || /\(Est\.\)/i.test(bhajan.beat)) {
    missing.push('beat');
  }

  if (!bhajan.tempo?.trim() || bhajan.isEstimated === true) {
    missing.push('tempo');
  }

  if (!bhajan.firstLineNotes?.sargam?.trim() && !bhajan.firstLineNotes?.westernInC?.trim()) {
    missing.push('notation');
  }

  if (authenticSets.length <= 1) {
    missing.push('alternateScripts');
  }

  return missing.sort((a, b) => MISSING_FIELD_ORDER.indexOf(a) - MISSING_FIELD_ORDER.indexOf(b));
}
