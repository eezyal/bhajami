import { isValidThemePreference, type ThemePreference } from './themes';
import type { LyricsScriptKind } from './types';

export const MIN_LYRICS_FONT_SIZE = 14;
export const MAX_LYRICS_FONT_SIZE = 30;
export const DEFAULT_WEB_LYRICS_FONT_SIZE = 17;
export const DEFAULT_MOBILE_LYRICS_FONT_SIZE = 16;
export const MAX_USER_FAVORITES = 500;
export const UNIVERSAL_SAIRAM_NAME = 'Universal Sairam';
export const UNIVERSAL_SAIRAM_EMAIL = 'universal-sairam@bhajami.app';

export type UserPitchVoicePreference = 'both' | 'gents' | 'ladies';
export type PreferredScriptPreference = 'auto' | LyricsScriptKind;

export const VALID_LYRICS_SCRIPT_KINDS: ReadonlySet<string> = new Set<LyricsScriptKind>([
  'roman',
  'devanagari',
  'telugu',
  'tamil',
  'kannada',
  'malayalam',
  'bengali',
  'assamese',
  'gujarati',
  'odia',
  'gurmukhi',
  'arabic',
  'cyrillic',
  'japanese',
  'cjk',
  'other',
]);

export interface LyricsScriptOption {
  value: PreferredScriptPreference;
  label: string;
  shortLabel: string;
  nativeLabel: string;
}

export const LYRICS_SCRIPT_OPTIONS: ReadonlyArray<LyricsScriptOption> = [
  { value: 'auto', label: 'Auto (Roman / Default First)', shortLabel: 'Auto', nativeLabel: 'Auto' },
  { value: 'roman', label: 'Roman (English transliteration)', shortLabel: 'Roman', nativeLabel: 'Roman' },
  { value: 'devanagari', label: 'Devanagari · Hindi / Sanskrit / Marathi / Nepali (देवनागरी)', shortLabel: 'देवनागरी', nativeLabel: 'देवनागरी' },
  { value: 'telugu', label: 'Telugu (తెలుగు)', shortLabel: 'తెలుగు', nativeLabel: 'తెలుగు' },
  { value: 'tamil', label: 'Tamil (தமிழ்)', shortLabel: 'தமிழ்', nativeLabel: 'தமிழ்' },
  { value: 'kannada', label: 'Kannada (ಕನ್ನಡ)', shortLabel: 'ಕನ್ನಡ', nativeLabel: 'ಕನ್ನಡ' },
  { value: 'malayalam', label: 'Malayalam (മലയാളം)', shortLabel: 'മലയാളം', nativeLabel: 'മലയാളം' },
  { value: 'gujarati', label: 'Gujarati (ગુજરાતી)', shortLabel: 'ગુજરાતી', nativeLabel: 'ગુજરાતી' },
  { value: 'gurmukhi', label: 'Punjabi (ਪੰਜਾਬੀ)', shortLabel: 'ਪੰਜਾਬੀ', nativeLabel: 'ਪੰਜਾਬੀ' },
  { value: 'bengali', label: 'Bengali (বাংলা)', shortLabel: 'বাংলা', nativeLabel: 'বাংলা' },
  { value: 'assamese', label: 'Assamese (অসমীয়া)', shortLabel: 'অসমীয়া', nativeLabel: 'অসমীয়া' },
  { value: 'japanese', label: 'Japanese (日本語)', shortLabel: '日本語', nativeLabel: '日本語' },
];

const SCRIPT_DISPLAY_MAP: Record<string, { full: string; short: string }> = {
  devanagari: { full: 'देवनागरी (Hindi / Marathi / Nepali)', short: 'देवनागरी' },
  telugu: { full: 'తెలుగు (Telugu)', short: 'తెలుగు' },
  tamil: { full: 'தமிழ் (Tamil)', short: 'தமிழ்' },
  kannada: { full: 'ಕನ್ನಡ (Kannada)', short: 'ಕನ್ನಡ' },
  malayalam: { full: 'മലയാളം (Malayalam)', short: 'മലയാളം' },
  gujarati: { full: 'ગુજરાતી (Gujarati)', short: 'ગુજરાતી' },
  gurmukhi: { full: 'ਪੰਜਾਬੀ (Punjabi)', short: 'ਪੰਜਾਬੀ' },
  bengali: { full: 'বাংলা (Bengali)', short: 'বাংলা' },
  assamese: { full: 'অসমীয়া (Assamese)', short: 'অসমীয়া' },
  odia: { full: 'ଓଡ଼ିଆ (Odia)', short: 'ଓଡ଼ିଆ' },
  japanese: { full: '日本語 (Japanese)', short: '日本語' },
  cjk: { full: '日本語 / CJK', short: '日本語' },
};

/**
 * Formats a `LyricsSet` entry into a compact or descriptive label for script switchers.
 */
export function formatLyricsSetLabel(
  setItem: { script?: string; language?: string } | null | undefined,
  mode: 'full' | 'short' = 'full',
): string {
  if (!setItem) return 'Script';
  const script = (setItem.script || '').trim().toLowerCase();
  const lang = (setItem.language || '').trim();
  const mapped = SCRIPT_DISPLAY_MAP[script];
  if (mapped) {
    return mode === 'short' ? mapped.short : mapped.full;
  }
  if (script === 'roman') {
    if (!lang || /^(original|roman|sanskrit\s*\/\s*hindi|sanskrit|hindi)$/i.test(lang)) {
      return 'Roman';
    }
    if (/^english$/i.test(lang)) return 'English';
    if (/^spanish$/i.test(lang)) return 'Spanish';
    if (/^japanese$/i.test(lang)) {
      return mode === 'short' ? 'Romaji' : 'Romaji (Japanese)';
    }
    if (/^variation$/i.test(lang)) {
      return mode === 'short' ? 'Roman (Alt)' : 'Roman · Alternate Wording';
    }
    if (/^(tamil|telugu|kannada|malayalam|marathi|nepali|gujarati|bengali|punjabi|assamese|odia|oriya)$/i.test(lang)) {
      return mode === 'short' ? 'Roman' : `Roman (${lang})`;
    }
    return mode === 'short' ? lang.slice(0, 10) : lang;
  }
  return lang || script || 'Script';
}

const LATIN_ROMAN_LABEL_RE =
  /\(roman\)|\bromaji\b|\broman\b|\benglish\b|\bspanish\b|\bfrench\b|\bportuguese\b|\bgerman\b|\bitalian\b|\bdutch\b|\bpolish\b|\bindonesian\b|\bmalay\b|\bvariation\b/;

/**
 * Maps a UI script dropdown label or raw `LyricsScriptKind` into a canonical `LyricsScriptKind`.
 * Checks Latin/Roman markers first so labels like `"Sanskrit / Hindi (Roman)"` or `"English"`
 * never misresolve to Indic scripts.
 */
export function mapScriptLabelToKind(scriptLabel?: string | null): LyricsScriptKind | null {
  const cleaned = String(scriptLabel ?? '').trim().toLowerCase();
  if (!cleaned) return null;
  if (VALID_LYRICS_SCRIPT_KINDS.has(cleaned)) {
    return cleaned as LyricsScriptKind;
  }
  if (LATIN_ROMAN_LABEL_RE.test(cleaned)) {
    return 'roman';
  }
  if (
    cleaned.includes('devanagari') ||
    cleaned.includes('hindi') ||
    cleaned.includes('sanskrit') ||
    cleaned.includes('marathi') ||
    cleaned.includes('nepali')
  ) {
    return 'devanagari';
  }
  if (cleaned.includes('telugu')) return 'telugu';
  if (cleaned.includes('tamil')) return 'tamil';
  if (cleaned.includes('kannada')) return 'kannada';
  if (cleaned.includes('malayalam')) return 'malayalam';
  if (cleaned.includes('assamese')) return 'assamese';
  if (cleaned.includes('bengali')) return 'bengali';
  if (cleaned.includes('gujarati')) return 'gujarati';
  if (cleaned.includes('odia') || cleaned.includes('oriya')) return 'odia';
  if (cleaned.includes('gurmukhi') || cleaned.includes('punjabi')) return 'gurmukhi';
  if (cleaned.includes('japanese') || cleaned.includes('日本語')) return 'japanese';
  if (cleaned.includes('chinese') || cleaned.includes('cjk') || cleaned.includes('中文')) return 'cjk';
  if (cleaned.includes('russian') || cleaned.includes('cyrillic')) return 'cyrillic';
  if (cleaned.includes('arabic') || cleaned.includes('urdu') || cleaned.includes('farsi')) return 'arabic';
  return null;
}

const SCRIPT_KIND_FORM_CHOICES: Record<LyricsScriptKind, string> = {
  roman: 'Sanskrit / Hindi (Roman)',
  devanagari: 'Devanagari (Hindi / Sanskrit / Marathi / Nepali)',
  telugu: 'Telugu',
  tamil: 'Tamil',
  kannada: 'Kannada',
  malayalam: 'Malayalam',
  bengali: 'Bengali',
  gujarati: 'Gujarati',
  odia: 'Odia',
  gurmukhi: 'Gurmukhi (Punjabi)',
  assamese: 'Assamese',
  arabic: 'Arabic / Urdu',
  cyrillic: 'Russian (Cyrillic)',
  japanese: 'Japanese (日本語)',
  cjk: 'Chinese',
  other: 'Alternate Choir Variant',
};

/** Maps a canonical `LyricsScriptKind` to its Suggest Change form dropdown option label. */
export function scriptKindToFormChoice(kind: LyricsScriptKind): string {
  return SCRIPT_KIND_FORM_CHOICES[kind] ?? 'Alternate Choir Variant';
}

const SCRIPT_NOTICE_NAMES: Record<string, string> = {
  devanagari: 'Devanagari',
  telugu: 'Telugu',
  tamil: 'Tamil',
  kannada: 'Kannada',
  malayalam: 'Malayalam',
  gujarati: 'Gujarati',
  gurmukhi: 'Punjabi',
  bengali: 'Bengali',
  assamese: 'Assamese',
  japanese: 'Japanese',
};

/**
 * Returns a concise, non-intrusive notice when the user's global `preferredScript`
 * is an Indic/Japanese script that is not yet available on the current bhajan.
 */
export function getPreferredScriptFallbackNotice(
  lyricsSets: ReadonlyArray<{ script?: string }>,
  preferredScript?: PreferredScriptPreference | string | null,
): string | null {
  if (!Array.isArray(lyricsSets) || lyricsSets.length === 0) return null;
  const pref = (preferredScript || 'auto').trim().toLowerCase();
  if (!pref || pref === 'auto' || pref === 'roman') return null;

  const hasMatch = lyricsSets.some((item) => {
    const sc = (item.script || '').trim().toLowerCase();
    if (pref === 'japanese') return sc === 'japanese' || sc === 'cjk';
    return sc === pref;
  });
  if (hasMatch) return null;

  const displayName = SCRIPT_NOTICE_NAMES[pref] || pref;
  return `${displayName} script not yet added for this bhajan — showing Roman`;
}

export interface SyncedUserPreferences {
  theme?: ThemePreference;
  fontSize?: number;
  preferredScript?: PreferredScriptPreference;
  showMeaning?: boolean;
  preferredPitchVoice?: UserPitchVoicePreference;
}

export interface PendingFavoriteOps {
  add: string[];
  remove: string[];
}

export interface UserProfileCloudDoc {
  uid: string;
  email?: string | null;
  displayName?: string | null;
  choirDisplayName?: string | null;
  homeCenterId?: string | null;
  centerIds?: string[];
  photoURL?: string | null;
  preferredScript?: PreferredScriptPreference;
  favorites?: string[];
  recentlyPlayed?: string[];
  preferences?: SyncedUserPreferences;
  createdAt?: string;
  updatedAt?: string;
  lastLoginAt?: string;
}

/** Clamps a lyrics reader font size into the shared web & mobile range (`14..30`). */
export function clampLyricsFontSize(
  size: number,
  fallback = DEFAULT_WEB_LYRICS_FONT_SIZE,
): number {
  if (!Number.isFinite(size)) return fallback;
  return Math.min(MAX_LYRICS_FONT_SIZE, Math.max(MIN_LYRICS_FONT_SIZE, Math.round(size)));
}

/** Deduplicates, trims, and bounds a list of bhajan IDs for `users/{uid}.favorites`. */
export function normalizeFavoriteIds(
  ids: unknown,
  maxFavorites = MAX_USER_FAVORITES,
): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of ids) {
    if (typeof item !== 'string') continue;
    const clean = item.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxFavorites) break;
  }
  return out;
}

/** Sanitizes persisted offline favorite delta queues (`{ add, remove }`), keeping the latest op wins invariant. */
export function normalizePendingFavoriteOps(raw: unknown): PendingFavoriteOps {
  if (!raw || typeof raw !== 'object') return { add: [], remove: [] };
  const record = raw as { add?: unknown; remove?: unknown };
  const add = normalizeFavoriteIds(record.add);
  const addSet = new Set(add);
  const remove = normalizeFavoriteIds(record.remove).filter((id) => !addSet.has(id));
  return { add, remove };
}

/** Records a toggle (`liked = true | false`) into an offline delta queue cleanly. */
export function recordFavoriteDelta(
  ops: PendingFavoriteOps,
  bhajanId: string,
  liked: boolean,
): PendingFavoriteOps {
  const cleanId = bhajanId.trim();
  if (!cleanId) return normalizePendingFavoriteOps(ops);
  const nextAdd = ops.add.filter((id) => id !== cleanId);
  const nextRemove = ops.remove.filter((id) => id !== cleanId);
  if (liked) {
    nextAdd.push(cleanId);
  } else {
    nextRemove.push(cleanId);
  }
  return normalizePendingFavoriteOps({ add: nextAdd, remove: nextRemove });
}

/**
 * Computes authoritative merged favorites on sign-in / sync without resurrecting
 * bhajans that were unliked on another device (never blindly unions stale `userLocal`).
 */
export function mergeFavoriteIds(params: {
  remote: readonly string[];
  pendingOps?: PendingFavoriteOps | null;
  guestLocal?: readonly string[] | null;
  maxFavorites?: number;
}): {
  merged: string[];
  hadGuestMerge: boolean;
  hadPendingOps: boolean;
} {
  const maxFavorites = params.maxFavorites ?? MAX_USER_FAVORITES;
  const pending = normalizePendingFavoriteOps(params.pendingOps ?? null);
  const guest = normalizeFavoriteIds(params.guestLocal ?? [], maxFavorites);

  const removeSet = new Set(pending.remove);
  const afterRemoves = normalizeFavoriteIds(params.remote, maxFavorites).filter(
    (id) => !removeSet.has(id),
  );
  const merged = normalizeFavoriteIds([...afterRemoves, ...pending.add, ...guest], maxFavorites);

  return {
    merged,
    hadGuestMerge: guest.length > 0,
    hadPendingOps: pending.add.length > 0 || pending.remove.length > 0,
  };
}

/** Sanitizes cloud or local user preferences into valid `SyncedUserPreferences`. */
export function sanitizeSyncedUserPreferences(raw: unknown): SyncedUserPreferences {
  if (!raw || typeof raw !== 'object') return {};
  const src = raw as Record<string, unknown>;
  const out: SyncedUserPreferences = {};

  if (typeof src.theme === 'string' && isValidThemePreference(src.theme)) {
    out.theme = src.theme;
  }
  if (typeof src.fontSize === 'number' && Number.isFinite(src.fontSize)) {
    out.fontSize = clampLyricsFontSize(src.fontSize);
  }
  if (typeof src.preferredScript === 'string') {
    const cleanScript = src.preferredScript.trim().toLowerCase();
    if (cleanScript === 'auto' || VALID_LYRICS_SCRIPT_KINDS.has(cleanScript)) {
      out.preferredScript = cleanScript as PreferredScriptPreference;
    }
  }
  if (typeof src.showMeaning === 'boolean') {
    out.showMeaning = src.showMeaning;
  }
  if (
    src.preferredPitchVoice === 'both' ||
    src.preferredPitchVoice === 'gents' ||
    src.preferredPitchVoice === 'ladies'
  ) {
    out.preferredPitchVoice = src.preferredPitchVoice;
  }

  return out;
}

/**
 * Resolves preferences upon sign-in:
 * - New user (`!remoteDocExists`): promotes local guest prefs to initial cloud prefs.
 * - Returning user (`remoteDocExists`): Cloud wins per defined field, falling back to guest/local defaults.
 */
export function mergeUserPreferencesOnSignIn(params: {
  remoteDocExists: boolean;
  remotePrefs?: SyncedUserPreferences | null;
  guestPrefs?: SyncedUserPreferences | null;
}): {
  resolved: SyncedUserPreferences;
  shouldPushInitial: boolean;
} {
  const remote = sanitizeSyncedUserPreferences(params.remotePrefs ?? {});
  const guest = sanitizeSyncedUserPreferences(params.guestPrefs ?? {});

  if (!params.remoteDocExists) {
    return {
      resolved: { ...remote, ...guest },
      shouldPushInitial: Object.keys(guest).length > 0,
    };
  }

  return {
    resolved: {
      ...guest,
      ...remote,
    },
    shouldPushInitial: false,
  };
}

/** Extracts a friendly first name for personalized greetings (`"Sairam, <first_name>!"`). */
export function extractFirstName(
  displayName?: string | null,
  email?: string | null,
): string | null {
  const rawName = (displayName || '').trim();
  if (rawName) {
    const token = rawName.split(/\s+/)[0]?.replace(/[^a-zA-Z0-9\p{L}'-]/gu, '') ?? '';
    if (token) return token;
  }
  const rawEmail = (email || '').trim();
  if (rawEmail && rawEmail.includes('@')) {
    const localPart = rawEmail.split('@')[0]?.split(/[._-]+/)[0]?.trim();
    if (localPart) {
      return localPart.charAt(0).toUpperCase() + localPart.slice(1);
    }
  }
  return null;
}

/** Formats the Home greeting banner (`"Sairam, <first_name>!"` or `"Sairam !!"`). */
export function formatDevotionalGreeting(
  displayName?: string | null,
  email?: string | null,
): string {
  const first = extractFirstName(displayName, email);
  return first ? `Sairam, ${first}!` : 'Sairam !!';
}

/** Returns 1–2 uppercase initials for compact account avatar circles. */
export function getUserInitials(
  displayName?: string | null,
  email?: string | null,
): string {
  const parts = (displayName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0].charAt(0)}${parts[parts.length - 1].charAt(0)}`.toUpperCase();
  }
  if (parts.length === 1 && parts[0].length > 0) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  const cleanEmail = (email || '').trim();
  if (cleanEmail.length > 0) {
    return cleanEmail.charAt(0).toUpperCase();
  }
  return 'ॐ';
}

/**
 * Resolves which `lyricsSets` index matches the user's preferred script (`'auto'` or `LyricsScriptKind`),
 * gracefully falling back to `0` when unavailable for the current bhajan.
 */
export function pickPreferredLyricsSetIndex(
  lyricsSets: ReadonlyArray<{ script?: string; scriptKind?: string; label?: string; language?: string }>,
  preferredScript?: PreferredScriptPreference | string | null,
): number {
  if (!Array.isArray(lyricsSets) || lyricsSets.length === 0) return 0;
  const target = (preferredScript || 'auto').trim().toLowerCase();
  if (!target || target === 'auto') return 0;

  const aliases = new Set<string>([target]);
  if (target === 'roman') {
    aliases.add('english');
    aliases.add('iast');
  } else if (target === 'devanagari') {
    aliases.add('hindi');
    aliases.add('sanskrit');
  } else if (target === 'gurmukhi') {
    aliases.add('punjabi');
  }

  for (let i = 0; i < lyricsSets.length; i += 1) {
    const item = lyricsSets[i];
    const kind = (item.scriptKind || '').trim().toLowerCase();
    const script = (item.script || '').trim().toLowerCase();
    if (kind === target || script === target) return i;
    if (target === 'japanese' && (kind === 'cjk' || script === 'cjk')) return i;
  }

  for (let i = 0; i < lyricsSets.length; i += 1) {
    const item = lyricsSets[i];
    const script = (item.script || '').trim().toLowerCase();
    const label = (item.label || '').trim().toLowerCase();
    const language = (item.language || '').trim().toLowerCase();

    if (target !== 'roman' && script === 'roman') {
      continue;
    }

    for (const alias of aliases) {
      if (
        script.includes(alias) ||
        label.includes(alias) ||
        language.includes(alias)
      ) {
        return i;
      }
    }
  }

  return 0;
}
