import type { BhajanDifficultyLevel, BhajanIndexEntry, BhajanMoodTag, BhajanTimeOfDay } from './types';

export interface RagaMusicologyEntry {
  prahar: BhajanTimeOfDay;
  rasas: BhajanMoodTag[];
  tradition: string;
  complexity: number;
  note: string;
}

export interface VibeQueryIntent {
  moods: BhajanMoodTag[];
  timesOfDay: BhajanTimeOfDay[];
  difficultyLevels: BhajanDifficultyLevel[];
  practiceOnly: boolean;
  /** Remaining non-vibe query tokens (e.g. "shiva" from "morning vibe shiva bhajans"). */
  residualQuery: string;
}

const VIBE_FILLER_WORDS = new Set([
  'vibe',
  'vibes',
  'mood',
  'bhajan',
  'bhajans',
  'song',
  'songs',
  'track',
  'tracks',
  'music',
  'for',
  'to',
  'sing',
  'singing',
  'best',
  'good',
  'nice',
  'some',
  'show',
  'me',
  'find',
  'with',
  'in',
  'of',
  'the',
]);

const TIME_SYNONYMS: ReadonlyArray<{ pattern: RegExp; time: BhajanTimeOfDay }> = [
  { pattern: /\b(?:dawn|brahma\s*muhurta|suprabhatam|sunrise|early\s+morning)\b/i, time: 'dawn' },
  { pattern: /\b(?:morning|am|wakeup|wake\s*up)\b/i, time: 'morning' },
  { pattern: /\b(?:afternoon|midday|noon)\b/i, time: 'afternoon' },
  { pattern: /\b(?:evening|dusk|sunset|sandhya|twilight|arati)\b/i, time: 'evening' },
  { pattern: /\b(?:night|late\s+night|midnight|shivaratri|akhanda)\b/i, time: 'night' },
];

const MOOD_SYNONYMS: ReadonlyArray<{ pattern: RegExp; mood: BhajanMoodTag }> = [
  { pattern: /\b(?:soul[\s-]*stirring|soulful|emotional|touching|heartfelt|tearful|poignant|yearning|deep)\b/i, mood: 'soul-stirring' },
  { pattern: /\b(?:peaceful|calm|calming|serene|gentle|soothing|tranquil|soft|relaxing)\b/i, mood: 'peaceful' },
  { pattern: /\b(?:meditative|meditation|chant|chanting|mantra|stillness|contemplative|dhyana)\b/i, mood: 'meditative' },
  { pattern: /\b(?:joyful|happy|uplifting|cheerful|celebratory|festive|bright)\b/i, mood: 'joyful' },
  { pattern: /\b(?:energetic|fast|lively|clapping|rousing|vigorous|upbeat|peppy)\b/i, mood: 'energetic' },
  { pattern: /\b(?:majestic|grand|powerful|stotra|cosmic|epic)\b/i, mood: 'majestic' },
  { pattern: /\b(?:auspicious|mangala|invocation|opening|blessing)\b/i, mood: 'auspicious' },
  { pattern: /\b(?:devotional|bhakti|reverent|prayerful)\b/i, mood: 'devotional' },
];

const DIFFICULTY_SYNONYMS: ReadonlyArray<{ pattern: RegExp; level: BhajanDifficultyLevel }> = [
  { pattern: /\b(?:beginner|beginners|easy|simple|basic|kids|children|bal\s*vikas|sse)\b/i, level: 'Beginner' },
  { pattern: /\b(?:intermediate|moderate|medium)\b/i, level: 'Intermediate' },
  { pattern: /\b(?:advanced|hard|challenging|classical|concert|complex|difficult)\b/i, level: 'Advanced' },
];

const PRACTICE_RE = /\b(?:practice|karaoke|instrumental|no\s*vocals|vocal\s*removed|backing\s*track)\b/i;

export function formatMoodTagLabel(mood: BhajanMoodTag): string {
  switch (mood) {
    case 'soul-stirring':
      return 'Soul-Stirring';
    case 'peaceful':
      return 'Peaceful';
    case 'devotional':
      return 'Devotional';
    case 'joyful':
      return 'Joyful';
    case 'energetic':
      return 'Energetic';
    case 'meditative':
      return 'Meditative';
    case 'majestic':
      return 'Majestic';
    case 'auspicious':
      return 'Auspicious';
    default:
      return mood;
  }
}

export function formatTimeOfDayLabel(time: BhajanTimeOfDay): string {
  switch (time) {
    case 'dawn':
      return 'Dawn';
    case 'morning':
      return 'Morning';
    case 'afternoon':
      return 'Afternoon';
    case 'evening':
      return 'Evening';
    case 'night':
      return 'Late Night';
    default:
      return 'Anytime';
  }
}

/**
 * Extracts natural-language vibe, time-of-day, difficulty, and practice-audio intent
 * from user search queries such as `"morning vibe bhajans"`, `"soul stirring shiva"`,
 * or `"beginner ganesha practice"`.
 */
export function parseVibeQueryIntent(rawQuery: string): VibeQueryIntent {
  let working = String(rawQuery || '').trim();
  const moods: BhajanMoodTag[] = [];
  const timesOfDay: BhajanTimeOfDay[] = [];
  const difficultyLevels: BhajanDifficultyLevel[] = [];
  let practiceOnly = false;

  for (const { pattern, time } of TIME_SYNONYMS) {
    if (pattern.test(working)) {
      if (!timesOfDay.includes(time)) timesOfDay.push(time);
      working = working.replace(new RegExp(pattern.source, 'gi'), ' ');
    }
  }
  for (const { pattern, mood } of MOOD_SYNONYMS) {
    if (pattern.test(working)) {
      if (!moods.includes(mood)) moods.push(mood);
      working = working.replace(new RegExp(pattern.source, 'gi'), ' ');
    }
  }
  for (const { pattern, level } of DIFFICULTY_SYNONYMS) {
    if (pattern.test(working)) {
      if (!difficultyLevels.includes(level)) difficultyLevels.push(level);
      working = working.replace(new RegExp(pattern.source, 'gi'), ' ');
    }
  }
  if (PRACTICE_RE.test(working)) {
    practiceOnly = true;
    working = working.replace(new RegExp(PRACTICE_RE.source, 'gi'), ' ');
  }

  const residualTokens = working
    .replace(/[^a-zA-Z0-9\u0900-\u0D7F\s]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t && !VIBE_FILLER_WORDS.has(t.toLowerCase()));

  return {
    moods,
    timesOfDay,
    difficultyLevels,
    practiceOnly,
    residualQuery: residualTokens.join(' '),
  };
}

export function hasVibeIntent(intent: VibeQueryIntent): boolean {
  return (
    intent.moods.length > 0 ||
    intent.timesOfDay.length > 0 ||
    intent.difficultyLevels.length > 0 ||
    intent.practiceOnly
  );
}

/** Computes a positive vibe relevance score (0 if no match) for an index entry against a parsed intent. */
export function scoreEntryVibeMatch(
  entry: Pick<BhajanIndexEntry, 'moodTags' | 'timeOfDay' | 'difficultyLevel' | 'hasPracticeAudio' | 'tempo'>,
  intent: VibeQueryIntent,
): number {
  let score = 0;
  if (intent.practiceOnly) {
    if (!entry.hasPracticeAudio) return 0;
    score += 40;
  }
  if (intent.timesOfDay.length > 0) {
    const tod = entry.timeOfDay;
    const match =
      (tod && intent.timesOfDay.includes(tod)) ||
      (intent.timesOfDay.includes('morning') && tod === 'dawn') ||
      (intent.timesOfDay.includes('dawn') && tod === 'morning') ||
      (intent.timesOfDay.includes('evening') && tod === 'night');
    if (!match) return 0;
    score += tod && intent.timesOfDay.includes(tod) ? 45 : 30;
  }
  if (intent.moods.length > 0) {
    const tags = entry.moodTags ?? [];
    const hitCount = intent.moods.filter((m) => tags.includes(m)).length;
    if (hitCount === 0) return 0;
    score += hitCount * 35 + (tags[0] && intent.moods.includes(tags[0]) ? 15 : 0);
  }
  if (intent.difficultyLevels.length > 0) {
    if (!entry.difficultyLevel || !intent.difficultyLevels.includes(entry.difficultyLevel)) {
      return 0;
    }
    score += 35;
  }
  return score;
}
