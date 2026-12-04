import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  clampLyricsFontSize,
  DEFAULT_MOBILE_LYRICS_FONT_SIZE,
  isValidThemePreference,
  MAX_LYRICS_FONT_SIZE,
  MAX_RECENTLY_PLAYED,
  MIN_LYRICS_FONT_SIZE,
  normalizeFavoriteIds,
  normalizePendingFavoriteOps,
  normalizeRecentlyPlayedIds,
  sanitizeSyncedUserPreferences,
  type Bhajan,
  type CatalogIndexPayload,
  type PendingFavoriteOps,
  type StreamMediaMode,
  type SyncedUserPreferences,
  type ThemePreference,
} from '@bhajami/shared';

const LIKED_IDS_KEY = 'bhajami_mobile_liked_ids_v1';
const CATALOG_INDEX_KEY = 'bhajami_mobile_catalog_index_v1';
const BHAJAN_DETAIL_CACHE_KEY = 'bhajami_mobile_bhajan_cache_v1';
const BHAJAN_DETAIL_CACHE_MAX = 100;
const THEME_MODE_KEY = 'bhajami_mobile_theme_mode_v1';
const THEME_PREF_KEY = 'bhajami_mobile_theme_pref_v2';
const LYRICS_FONT_SIZE_KEY = 'bhajami_mobile_lyrics_font_size_v1';
const PRACTICE_PREFS_KEY = 'bhajami_mobile_practice_prefs_v1';
const RECENT_PLAYED_KEY = 'bhajami_mobile_recent_played_v1';
const MEDIA_MODE_KEY = 'bhajami_mobile_media_mode_v1';

function likedStorageKey(uid?: string | null): string {
  const cleanUid = uid?.trim();
  return cleanUid ? `bhajami_mobile_liked_v1_${cleanUid}` : LIKED_IDS_KEY;
}

function pendingOpsStorageKey(uid: string): string {
  return `bhajami_mobile_pending_fav_ops_v1_${uid.trim()}`;
}

/** Loads persisted favorite bhajan IDs/slugs from AsyncStorage (guest or scoped UID). */
export async function loadStoredLikedIds(uid?: string | null): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(likedStorageKey(uid));
    if (!raw) return [];
    return normalizeFavoriteIds(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** Saves favorite bhajan IDs/slugs to AsyncStorage (guest or scoped UID). */
export async function saveStoredLikedIds(ids: readonly string[], uid?: string | null): Promise<void> {
  try {
    await AsyncStorage.setItem(likedStorageKey(uid), JSON.stringify(normalizeFavoriteIds(ids)));
  } catch {
    // Non-fatal storage failure
  }
}

/** Loads queued offline favorite delta operations (`add` / `remove`) for a UID. */
export async function loadPendingFavoriteOps(uid: string): Promise<PendingFavoriteOps> {
  if (!uid?.trim()) return { add: [], remove: [] };
  try {
    const raw = await AsyncStorage.getItem(pendingOpsStorageKey(uid));
    if (!raw) return { add: [], remove: [] };
    return normalizePendingFavoriteOps(JSON.parse(raw));
  } catch {
    return { add: [], remove: [] };
  }
}

/** Saves queued offline favorite delta operations (`add` / `remove`) for a UID. */
export async function savePendingFavoriteOps(
  uid: string,
  ops: PendingFavoriteOps,
): Promise<void> {
  if (!uid?.trim()) return;
  try {
    await AsyncStorage.setItem(
      pendingOpsStorageKey(uid),
      JSON.stringify(normalizePendingFavoriteOps(ops)),
    );
  } catch {
    // Non-fatal storage failure
  }
}

/** Loads the last cached `CatalogIndexPayload` snapshot from AsyncStorage. */
export async function loadCachedCatalogIndex(): Promise<CatalogIndexPayload | null> {
  try {
    const raw = await AsyncStorage.getItem(CATALOG_INDEX_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CatalogIndexPayload;
    return Array.isArray(parsed?.entries) ? parsed : null;
  } catch {
    return null;
  }
}

/** Persists a slim `CatalogIndexPayload` snapshot in AsyncStorage for offline reloads. */
export async function saveCachedCatalogIndex(payload: CatalogIndexPayload): Promise<void> {
  try {
    await AsyncStorage.setItem(CATALOG_INDEX_KEY, JSON.stringify(payload));
  } catch {
    // Non-fatal storage failure
  }
}

/** Loads user-preferred light/dark theme mode from AsyncStorage. */
export async function loadStoredThemeMode(): Promise<'light' | 'dark' | null> {
  try {
    const raw = await AsyncStorage.getItem(THEME_MODE_KEY);
    return raw === 'light' || raw === 'dark' ? raw : null;
  } catch {
    return null;
  }
}

/** Persists light/dark theme mode in AsyncStorage. */
export async function saveStoredThemeMode(mode: 'light' | 'dark'): Promise<void> {
  try {
    await AsyncStorage.setItem(THEME_MODE_KEY, mode);
  } catch {
    // Non-fatal storage failure
  }
}

/** Loads persisted devotional theme preference (`'system'` or a `DevotionalThemeId`). */
export async function loadStoredThemePreference(): Promise<ThemePreference | null> {
  try {
    const raw = await AsyncStorage.getItem(THEME_PREF_KEY);
    if (isValidThemePreference(raw)) return raw;
    const legacy = await AsyncStorage.getItem(THEME_MODE_KEY);
    if (legacy === 'light') return 'stillness-minimal';
    if (legacy === 'dark') return 'evening-sanctuary';
    return null;
  } catch {
    return null;
  }
}

/** Persists devotional theme preference (`'system'` or `DevotionalThemeId`). */
export async function saveStoredThemePreference(pref: ThemePreference): Promise<void> {
  try {
    await AsyncStorage.setItem(THEME_PREF_KEY, pref);
  } catch {
    // Non-fatal storage failure
  }
}

/** Loads persisted lyrics reader font size (`14..30`). */
export async function loadStoredLyricsFontSize(): Promise<number | null> {
  try {
    const raw = await AsyncStorage.getItem(LYRICS_FONT_SIZE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) &&
      parsed >= MIN_LYRICS_FONT_SIZE &&
      parsed <= MAX_LYRICS_FONT_SIZE
      ? Math.round(parsed)
      : null;
  } catch {
    return null;
  }
}

/** Persists lyrics reader font size (`14..30`). */
export async function saveStoredLyricsFontSize(size: number): Promise<void> {
  try {
    await AsyncStorage.setItem(
      LYRICS_FONT_SIZE_KEY,
      String(clampLyricsFontSize(size, DEFAULT_MOBILE_LYRICS_FONT_SIZE)),
    );
  } catch {
    // Non-fatal storage failure
  }
}

/** Loads persisted practice preferences (`preferredScript`, `showMeaning`, `preferredPitchVoice`). */
export async function loadStoredPracticePrefs(): Promise<SyncedUserPreferences> {
  try {
    const raw = await AsyncStorage.getItem(PRACTICE_PREFS_KEY);
    if (!raw) return {};
    return sanitizeSyncedUserPreferences(JSON.parse(raw));
  } catch {
    return {};
  }
}

/** Persists practice preferences locally in AsyncStorage. */
export async function saveStoredPracticePrefs(prefs: SyncedUserPreferences): Promise<void> {
  try {
    await AsyncStorage.setItem(
      PRACTICE_PREFS_KEY,
      JSON.stringify(sanitizeSyncedUserPreferences(prefs)),
    );
  } catch {
    // Non-fatal storage failure
  }
}

interface PersistedDetailCache {
  version: number;
  order: string[];
  items: Record<string, Bhajan>;
}

/** Loads cached `Bhajan` details from AsyncStorage when the catalog version matches. */
export async function loadCachedBhajanDetails(
  catalogVersion: number,
): Promise<Record<string, Bhajan>> {
  try {
    const raw = await AsyncStorage.getItem(BHAJAN_DETAIL_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PersistedDetailCache>;
    if (
      typeof parsed?.version !== 'number' ||
      parsed.version !== catalogVersion ||
      !parsed.items ||
      typeof parsed.items !== 'object'
    ) {
      return {};
    }
    return parsed.items;
  } catch {
    return {};
  }
}

/** Saves a fetched `Bhajan` detail into the bounded AsyncStorage LRU cache (max 100). */
export async function saveCachedBhajanDetail(
  catalogVersion: number,
  bhajan: Bhajan,
): Promise<void> {
  if (!bhajan?.id) return;
  try {
    const raw = await AsyncStorage.getItem(BHAJAN_DETAIL_CACHE_KEY);
    let cache: PersistedDetailCache = { version: catalogVersion, order: [], items: {} };
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedDetailCache>;
      if (parsed?.version === catalogVersion && parsed.items && Array.isArray(parsed.order)) {
        cache = {
          version: catalogVersion,
          order: parsed.order.filter((id): id is string => typeof id === 'string'),
          items: { ...parsed.items },
        };
      }
    }
    cache.order = cache.order.filter((id) => id !== bhajan.id);
    cache.order.push(bhajan.id);
    cache.items[bhajan.id] = bhajan;
    while (cache.order.length > BHAJAN_DETAIL_CACHE_MAX) {
      const evictId = cache.order.shift();
      if (evictId) {
        delete cache.items[evictId];
      }
    }
    await AsyncStorage.setItem(BHAJAN_DETAIL_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Non-fatal storage failure
  }
}

/** Clears the persisted `Bhajan` detail cache (e.g. on catalog version bump). */
export async function clearCachedBhajanDetails(): Promise<void> {
  try {
    await AsyncStorage.removeItem(BHAJAN_DETAIL_CACHE_KEY);
  } catch {
    // Non-fatal storage failure
  }
}

/** Loads persisted sticky Stream media mode (`audio` Data Saver vs `video`) from AsyncStorage. */
export async function loadStoredMediaMode(): Promise<StreamMediaMode | null> {
  try {
    const raw = await AsyncStorage.getItem(MEDIA_MODE_KEY);
    return raw === 'audio' || raw === 'video' ? raw : null;
  } catch {
    return null;
  }
}

/** Persists sticky Stream media mode (`audio` vs `video`) in AsyncStorage. */
export async function saveStoredMediaMode(mode: StreamMediaMode): Promise<void> {
  try {
    await AsyncStorage.setItem(MEDIA_MODE_KEY, mode);
  } catch {
    // Non-fatal storage failure
  }
}

function recentStorageKey(uid?: string | null): string {
  const cleanUid = uid?.trim();
  return cleanUid ? `bhajami_mobile_recent_played_v1_${cleanUid}` : RECENT_PLAYED_KEY;
}

/** Loads persisted recently-played bhajan IDs from AsyncStorage (guest or scoped UID). */
export async function loadStoredRecentlyPlayedIds(uid?: string | null): Promise<string[]> {
  try {
    const raw =
      (await AsyncStorage.getItem(recentStorageKey(uid))) ??
      (uid ? await AsyncStorage.getItem(RECENT_PLAYED_KEY) : null);
    if (!raw) return [];
    return normalizeRecentlyPlayedIds(JSON.parse(raw), MAX_RECENTLY_PLAYED);
  } catch {
    return [];
  }
}

/** Persists recently-played bhajan IDs to AsyncStorage (guest or scoped UID). */
export async function saveStoredRecentlyPlayedIds(
  ids: readonly string[],
  uid?: string | null,
): Promise<void> {
  try {
    const clean = normalizeRecentlyPlayedIds(ids, MAX_RECENTLY_PLAYED);
    await AsyncStorage.setItem(recentStorageKey(uid), JSON.stringify(clean));
  } catch {
    // Non-fatal storage failure
  }
}
