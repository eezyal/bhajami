import {
  appendDailyActivityEvent,
  clampLyricsFontSize,
  createEmptyDailyActivityLog,
  DEFAULT_MOBILE_LYRICS_FONT_SIZE,
  getUtcDateKey,
  isValidThemePreference,
  MAX_LYRICS_FONT_SIZE,
  MAX_RECENTLY_PLAYED,
  MIN_LYRICS_FONT_SIZE,
  normalizeFavoriteIds,
  normalizePendingFavoriteOps,
  normalizeRecentlyPlayedIds,
  sanitizeDailyActivityLogPayload,
  sanitizeSyncedUserPreferences,
  type ActivityAction,
  type Bhajan,
  type CatalogIndexPayload,
  type DailyActivityLog,
  type DevanagariPackPayload,
  type PendingFavoriteOps,
  type StreamMediaMode,
  type SyncedUserPreferences,
  type ThemePreference,
} from '@bhajami/shared';

interface AsyncStorageLike {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
}

const memKvFallback = new Map<string, string>();
const fallbackAsyncStorage: AsyncStorageLike = {
  getItem: async (k) => memKvFallback.get(k) ?? null,
  setItem: async (k, v) => {
    memKvFallback.set(k, v);
  },
  removeItem: async (k) => {
    memKvFallback.delete(k);
  },
};

let resolvedAsyncStorage: AsyncStorageLike | null = null;
function getAsyncStorage(): AsyncStorageLike {
  if (resolvedAsyncStorage) return resolvedAsyncStorage;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-async-storage/async-storage') as {
      default?: AsyncStorageLike;
    } & Partial<AsyncStorageLike>;
    const candidate = mod.default ?? mod;
    if (candidate && typeof candidate.getItem === 'function') {
      resolvedAsyncStorage = candidate as AsyncStorageLike;
      return resolvedAsyncStorage;
    }
  } catch {
    // Headless Node unit test fallback
  }
  resolvedAsyncStorage = fallbackAsyncStorage;
  return resolvedAsyncStorage;
}

const AsyncStorage: AsyncStorageLike = {
  getItem: (k) => getAsyncStorage().getItem(k),
  setItem: (k, v) => getAsyncStorage().setItem(k, v),
  removeItem: (k) => getAsyncStorage().removeItem(k),
};

const LIKED_IDS_KEY = 'bhajami_mobile_liked_ids_v1';
const CATALOG_INDEX_KEY = 'bhajami_mobile_catalog_index_v1';
const DEVA_PACK_KEY = 'bhajami_mobile_deva_pack_v1';
const BHAJAN_DETAIL_CACHE_KEY = 'bhajami_mobile_bhajan_cache_v1';
const ACTIVITY_LOG_KEY = 'bhajami_mobile_activity_log_v1';
export const MOBILE_BHAJAN_CACHE_MAX = 80;
const THEME_MODE_KEY = 'bhajami_mobile_theme_mode_v1';
const THEME_PREF_KEY = 'bhajami_mobile_theme_pref_v2';
const LYRICS_FONT_SIZE_KEY = 'bhajami_mobile_lyrics_font_size_v1';
const PRACTICE_PREFS_KEY = 'bhajami_mobile_practice_prefs_v1';
const RECENT_PLAYED_KEY = 'bhajami_mobile_recent_played_v1';
const MEDIA_MODE_KEY = 'bhajami_mobile_media_mode_v1';

/**
 * Minimal FileSystem interface matching `expo-file-system` so native `0.2.0` builds store
 * multi-MB catalog/deva/bhajan caches off Android's 2 MB AsyncStorage SQLite limit while
 * degrading safely on RN Web, `0.1.0` OTA installs, and Node unit tests.
 */
export interface MobileFileSystemAdapter {
  documentDirectory: string | null;
  getInfoAsync: (fileUri: string) => Promise<{ exists: boolean }>;
  makeDirectoryAsync: (fileUri: string, options?: { intermediates?: boolean }) => Promise<void>;
  readAsStringAsync: (fileUri: string) => Promise<string>;
  writeAsStringAsync: (fileUri: string, contents: string) => Promise<void>;
  deleteAsync: (fileUri: string, options?: { idempotent?: boolean }) => Promise<void>;
}

let fsAdapterOverride: MobileFileSystemAdapter | null | undefined;
let resolvedFsAdapter: MobileFileSystemAdapter | null | undefined;

export function setMobileFileSystemAdapterForTest(
  adapter: MobileFileSystemAdapter | null | undefined,
): void {
  fsAdapterOverride = adapter;
  resolvedFsAdapter = undefined;
  memBhajans.clear();
  memBhajanVersion = 0;
  memActivityLog = null;
}

function getMobileFileSystem(): MobileFileSystemAdapter | null {
  if (fsAdapterOverride !== undefined) {
    return fsAdapterOverride;
  }
  if (resolvedFsAdapter !== undefined) {
    return resolvedFsAdapter;
  }
  try {
    // Lazy require avoids crashing RN Web / Node tests / legacy 0.1.0 OTA binaries without native module.
    // Expo SDK 54 moved documentDirectory/readAsStringAsync/etc. into `expo-file-system/legacy`.
    let mod: Partial<MobileFileSystemAdapter> | null = null;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      mod = require('expo-file-system/legacy') as Partial<MobileFileSystemAdapter>;
    } catch {
      // Fall back to top-level expo-file-system for SDK 52 / custom mocks
    }
    if (!mod || typeof mod.readAsStringAsync !== 'function') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      mod = require('expo-file-system') as Partial<MobileFileSystemAdapter>;
    }
    if (
      mod &&
      typeof mod.documentDirectory === 'string' &&
      mod.documentDirectory.length > 0 &&
      typeof mod.readAsStringAsync === 'function' &&
      typeof mod.writeAsStringAsync === 'function' &&
      typeof mod.makeDirectoryAsync === 'function' &&
      typeof mod.getInfoAsync === 'function' &&
      typeof mod.deleteAsync === 'function'
    ) {
      resolvedFsAdapter = mod as MobileFileSystemAdapter;
      return resolvedFsAdapter;
    }
  } catch {
    // Fall back to AsyncStorage / memory when expo-file-system is unavailable
  }
  resolvedFsAdapter = null;
  return null;
}

function getCacheRootDir(fs: MobileFileSystemAdapter): string {
  const base = (fs.documentDirectory || '').replace(/\/+$/, '');
  return `${base}/bhajami-cache`;
}

function safeBhajanFileName(id: string): string {
  return encodeURIComponent(id.trim()).replace(/%/g, '_');
}

async function ensureDir(fs: MobileFileSystemAdapter, dirUri: string): Promise<void> {
  const info = await fs.getInfoAsync(dirUri).catch(() => ({ exists: false }));
  if (!info.exists) {
    await fs.makeDirectoryAsync(dirUri, { intermediates: true });
  }
}

async function readJsonFromFile<T>(fs: MobileFileSystemAdapter, fileUri: string): Promise<T | null> {
  try {
    const info = await fs.getInfoAsync(fileUri);
    if (!info.exists) return null;
    const raw = await fs.readAsStringAsync(fileUri);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function writeJsonToFile(
  fs: MobileFileSystemAdapter,
  dirUri: string,
  fileUri: string,
  value: unknown,
): Promise<boolean> {
  try {
    await ensureDir(fs, dirUri);
    await fs.writeAsStringAsync(fileUri, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// Bounded in-process RAM LRU (max 80 entries)
const memBhajans = new Map<string, Bhajan>();
let memBhajanVersion = 0;

function touchMemBhajan(bhajan: Bhajan, version: number): void {
  if (version > 0 && memBhajanVersion !== version) {
    memBhajanVersion = version;
  }
  if (memBhajans.has(bhajan.id)) {
    memBhajans.delete(bhajan.id);
  }
  memBhajans.set(bhajan.id, bhajan);
  while (memBhajans.size > MOBILE_BHAJAN_CACHE_MAX) {
    const oldestKey = memBhajans.keys().next().value;
    if (oldestKey === undefined) break;
    memBhajans.delete(oldestKey);
  }
}

/**
 * Caps a React state `Record<string, Bhajan>` cache to `maxEntries` (default 80),
 * preserving `pinnedIds` (active reader / playing track) while dropping oldest entries first.
 */
export function capBhajanRecordLru(
  cache: Record<string, Bhajan>,
  incoming: Bhajan,
  pinnedIds: readonly string[] = [],
  maxEntries: number = MOBILE_BHAJAN_CACHE_MAX,
): Record<string, Bhajan> {
  const pinned = new Set(pinnedIds.filter(Boolean));
  pinned.add(incoming.id);
  const next: Record<string, Bhajan> = {};
  for (const [k, v] of Object.entries(cache)) {
    if (k !== incoming.id) next[k] = v;
  }
  next[incoming.id] = incoming;

  const keys = Object.keys(next);
  if (keys.length <= maxEntries) return next;

  let toDrop = keys.length - maxEntries;
  for (const key of keys) {
    if (toDrop <= 0) break;
    if (pinned.has(key)) continue;
    delete next[key];
    toDrop--;
  }
  return next;
}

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

/**
 * Loads the last cached `CatalogIndexPayload` snapshot.
 * Prefers `FileSystem.documentDirectory` (avoiding Android's 2 MB AsyncStorage cursor limit),
 * falling back cleanly to legacy AsyncStorage on RN Web or `0.1.0` OTA installs.
 */
export async function loadCachedCatalogIndex(): Promise<CatalogIndexPayload | null> {
  const fs = getMobileFileSystem();
  if (fs) {
    const root = getCacheRootDir(fs);
    const fromDisk = await readJsonFromFile<CatalogIndexPayload>(fs, `${root}/catalog-index.v2.json`);
    if (fromDisk && Array.isArray(fromDisk.entries)) {
      return fromDisk;
    }
  }
  try {
    const raw = await AsyncStorage.getItem(CATALOG_INDEX_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CatalogIndexPayload;
    return Array.isArray(parsed?.entries) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Persists a slim `CatalogIndexPayload` snapshot into `FileSystem.documentDirectory`
 * (and clears legacy multi-MB AsyncStorage key on native), falling back to AsyncStorage on Web.
 */
export async function saveCachedCatalogIndex(payload: CatalogIndexPayload): Promise<void> {
  const fs = getMobileFileSystem();
  if (fs) {
    const root = getCacheRootDir(fs);
    const wrote = await writeJsonToFile(fs, root, `${root}/catalog-index.v2.json`, payload);
    if (wrote) {
      void AsyncStorage.removeItem(CATALOG_INDEX_KEY).catch(() => {});
      return;
    }
  }
  try {
    await AsyncStorage.setItem(CATALOG_INDEX_KEY, JSON.stringify(payload));
  } catch {
    // Non-fatal storage failure
  }
}

/**
 * Loads the lazily-fetched Tier-A2 Devanagari pack (`deva.v{N}.json`) from FileSystem or AsyncStorage.
 */
export async function loadCachedDevaPack(
  expectedVersion?: number,
): Promise<DevanagariPackPayload | null> {
  const fs = getMobileFileSystem();
  if (fs) {
    const root = getCacheRootDir(fs);
    const parsed = await readJsonFromFile<DevanagariPackPayload>(fs, `${root}/deva-pack.v1.json`);
    if (
      parsed &&
      parsed.entries &&
      typeof parsed.entries === 'object' &&
      (!expectedVersion || parsed.version === expectedVersion)
    ) {
      return parsed;
    }
  }
  try {
    const raw = await AsyncStorage.getItem(DEVA_PACK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DevanagariPackPayload;
    if (
      !parsed?.entries ||
      typeof parsed.entries !== 'object' ||
      (expectedVersion && parsed.version !== expectedVersion)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Persists the Tier-A2 Devanagari pack into FileSystem (or AsyncStorage on Web). */
export async function saveCachedDevaPack(pack: DevanagariPackPayload): Promise<void> {
  const fs = getMobileFileSystem();
  if (fs) {
    const root = getCacheRootDir(fs);
    const wrote = await writeJsonToFile(fs, root, `${root}/deva-pack.v1.json`, pack);
    if (wrote) {
      void AsyncStorage.removeItem(DEVA_PACK_KEY).catch(() => {});
      return;
    }
  }
  try {
    await AsyncStorage.setItem(DEVA_PACK_KEY, JSON.stringify(pack));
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

interface FileLruManifest {
  version: number;
  order: string[];
}

/**
 * Loads cached `Bhajan` details (up to 80 LRU entries) from `FileSystem.documentDirectory`,
 * falling back to AsyncStorage when FileSystem is unavailable.
 */
export async function loadCachedBhajanDetails(
  catalogVersion: number,
): Promise<Record<string, Bhajan>> {
  const fs = getMobileFileSystem();
  if (fs) {
    const root = getCacheRootDir(fs);
    const bhajansDir = `${root}/bhajans`;
    const manifest = await readJsonFromFile<FileLruManifest>(fs, `${root}/bhajan-lru.json`);
    if (manifest && Array.isArray(manifest.order) && manifest.order.length > 0) {
      const items: Record<string, Bhajan> = {};
      const validIds = manifest.order.slice(-MOBILE_BHAJAN_CACHE_MAX);
      await Promise.all(
        validIds.map(async (id) => {
          const doc = await readJsonFromFile<Bhajan>(
            fs,
            `${bhajansDir}/${safeBhajanFileName(id)}.json`,
          );
          if (doc && doc.id) {
            items[doc.id] = doc;
            touchMemBhajan(doc, catalogVersion || manifest.version);
          }
        }),
      );
      if (Object.keys(items).length > 0) {
        return items;
      }
    }
  }

  try {
    const raw = await AsyncStorage.getItem(BHAJAN_DETAIL_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PersistedDetailCache>;
    if (
      typeof parsed?.version !== 'number' ||
      (catalogVersion > 0 && parsed.version > catalogVersion) ||
      !parsed.items ||
      typeof parsed.items !== 'object'
    ) {
      return {};
    }
    const items: Record<string, Bhajan> = {};
    const order = Array.isArray(parsed.order)
      ? parsed.order.slice(-MOBILE_BHAJAN_CACHE_MAX)
      : Object.keys(parsed.items).slice(-MOBILE_BHAJAN_CACHE_MAX);
    for (const id of order) {
      const doc = parsed.items[id];
      if (doc && doc.id) {
        items[doc.id] = doc;
        touchMemBhajan(doc, catalogVersion || parsed.version);
      }
    }
    return items;
  } catch {
    return {};
  }
}

/** Reads a single cached `Bhajan` detail from RAM LRU or `FileSystem.documentDirectory`. */
export async function getCachedBhajanDetail(id: string): Promise<Bhajan | null> {
  const cleanId = id.trim();
  if (!cleanId) return null;
  const hit = memBhajans.get(cleanId);
  if (hit) {
    touchMemBhajan(hit, memBhajanVersion);
    return hit;
  }
  const fs = getMobileFileSystem();
  if (fs) {
    const root = getCacheRootDir(fs);
    const doc = await readJsonFromFile<Bhajan>(
      fs,
      `${root}/bhajans/${safeBhajanFileName(cleanId)}.json`,
    );
    if (doc && doc.id) {
      touchMemBhajan(doc, memBhajanVersion);
      return doc;
    }
  }
  return null;
}

/**
 * Saves a fetched `Bhajan` detail into the bounded 80-item FileSystem + RAM LRU cache
 * (falling back to AsyncStorage on Web / `0.1.0`).
 */
export async function saveCachedBhajanDetail(
  catalogVersion: number,
  bhajan: Bhajan,
): Promise<void> {
  if (!bhajan?.id) return;
  touchMemBhajan(bhajan, catalogVersion);

  const fs = getMobileFileSystem();
  if (fs) {
    const root = getCacheRootDir(fs);
    const bhajansDir = `${root}/bhajans`;
    const wroteDoc = await writeJsonToFile(
      fs,
      bhajansDir,
      `${bhajansDir}/${safeBhajanFileName(bhajan.id)}.json`,
      bhajan,
    );
    if (wroteDoc) {
      const prevManifest =
        (await readJsonFromFile<FileLruManifest>(fs, `${root}/bhajan-lru.json`)) ?? {
          version: catalogVersion,
          order: [],
        };
      const nextOrder = prevManifest.order.filter((id) => id !== bhajan.id);
      nextOrder.push(bhajan.id);
      while (nextOrder.length > MOBILE_BHAJAN_CACHE_MAX) {
        const evictId = nextOrder.shift();
        if (evictId) {
          memBhajans.delete(evictId);
          void fs
            .deleteAsync(`${bhajansDir}/${safeBhajanFileName(evictId)}.json`, { idempotent: true })
            .catch(() => {});
        }
      }
      await writeJsonToFile(fs, root, `${root}/bhajan-lru.json`, {
        version: catalogVersion || prevManifest.version,
        order: nextOrder,
      } satisfies FileLruManifest);
      void AsyncStorage.removeItem(BHAJAN_DETAIL_CACHE_KEY).catch(() => {});
      return;
    }
  }

  try {
    const raw = await AsyncStorage.getItem(BHAJAN_DETAIL_CACHE_KEY);
    let cache: PersistedDetailCache = { version: catalogVersion, order: [], items: {} };
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedDetailCache>;
      if (parsed?.items && Array.isArray(parsed.order)) {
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
    while (cache.order.length > MOBILE_BHAJAN_CACHE_MAX) {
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

/**
 * Surgically evicts ONLY the bhajan IDs modified in a catalog version bump (`changedBhajanIds`),
 * preserving all unchanged cached bhajan files and RAM LRU entries.
 */
export async function evictCachedBhajanDetails(
  changedIds: readonly string[],
  nextVersion?: number,
): Promise<string[]> {
  const uniqueIds = Array.from(
    new Set(changedIds.map((id) => (typeof id === 'string' ? id.trim() : '')).filter(Boolean)),
  );
  if (uniqueIds.length === 0) {
    if (typeof nextVersion === 'number' && nextVersion > 0) {
      memBhajanVersion = nextVersion;
    }
    return [];
  }

  const evictSet = new Set(uniqueIds);
  for (const id of uniqueIds) {
    memBhajans.delete(id);
  }
  if (typeof nextVersion === 'number' && nextVersion > 0) {
    memBhajanVersion = nextVersion;
  }

  const fs = getMobileFileSystem();
  if (fs) {
    const root = getCacheRootDir(fs);
    const bhajansDir = `${root}/bhajans`;
    await Promise.all(
      uniqueIds.map((id) =>
        fs
          .deleteAsync(`${bhajansDir}/${safeBhajanFileName(id)}.json`, { idempotent: true })
          .catch(() => {}),
      ),
    );
    const manifest = await readJsonFromFile<FileLruManifest>(fs, `${root}/bhajan-lru.json`);
    if (manifest && Array.isArray(manifest.order)) {
      await writeJsonToFile(fs, root, `${root}/bhajan-lru.json`, {
        version: nextVersion ?? manifest.version,
        order: manifest.order.filter((id) => !evictSet.has(id)),
      } satisfies FileLruManifest);
    }
    return uniqueIds;
  }

  try {
    const raw = await AsyncStorage.getItem(BHAJAN_DETAIL_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedDetailCache>;
      if (parsed?.items && Array.isArray(parsed.order)) {
        const nextItems = { ...parsed.items };
        for (const id of uniqueIds) {
          delete nextItems[id];
        }
        const nextCache: PersistedDetailCache = {
          version: nextVersion ?? parsed.version ?? 0,
          order: parsed.order.filter((id) => !evictSet.has(id)),
          items: nextItems,
        };
        await AsyncStorage.setItem(BHAJAN_DETAIL_CACHE_KEY, JSON.stringify(nextCache));
      }
    }
  } catch {
    // Non-fatal
  }

  return uniqueIds;
}

/** Clears the persisted `Bhajan` detail cache only when explicitly requested (not on normal bumps). */
export async function clearCachedBhajanDetails(): Promise<void> {
  memBhajans.clear();
  const fs = getMobileFileSystem();
  if (fs) {
    const root = getCacheRootDir(fs);
    await fs.deleteAsync(`${root}/bhajans`, { idempotent: true }).catch(() => {});
    await fs.deleteAsync(`${root}/bhajan-lru.json`, { idempotent: true }).catch(() => {});
  }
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

// ============================================================================
// Privacy-Safe Daily Activity Ring Buffer (<=100 events / <=16 KB, UTC daily roll)
// ============================================================================

let memActivityLog: DailyActivityLog | null = null;

/** Loads today's local privacy-safe activity ring buffer (auto-resets at midnight UTC). */
export async function loadMobileDailyActivityLog(now: Date = new Date()): Promise<DailyActivityLog> {
  const today = getUtcDateKey(now);
  if (memActivityLog && memActivityLog.date === today) {
    return memActivityLog;
  }
  try {
    const raw = await AsyncStorage.getItem(ACTIVITY_LOG_KEY);
    if (raw) {
      const sanitized = sanitizeDailyActivityLogPayload(JSON.parse(raw));
      if (sanitized && sanitized.date === today) {
        memActivityLog = sanitized;
        return sanitized;
      }
    }
  } catch {
    // Fall through to fresh log
  }
  memActivityLog = createEmptyDailyActivityLog(now);
  return memActivityLog;
}

/** Appends a privacy-safe allowlisted event to today's mobile activity ring buffer. */
export async function recordMobileActivityEvent(
  act: ActivityAction,
  d?: Record<string, unknown>,
  now: Date = new Date(),
): Promise<DailyActivityLog> {
  const current = await loadMobileDailyActivityLog(now);
  const next = appendDailyActivityEvent(current, { act, d }, now);
  memActivityLog = next;
  try {
    await AsyncStorage.setItem(ACTIVITY_LOG_KEY, JSON.stringify(next));
  } catch {
    // Non-fatal
  }
  return next;
}

/** Returns the synchronous in-memory snapshot of today's activity log (for ErrorBoundary). */
export function getSyncMobileDailyActivityLog(now: Date = new Date()): DailyActivityLog {
  const today = getUtcDateKey(now);
  if (memActivityLog && memActivityLog.date === today) {
    return memActivityLog;
  }
  return createEmptyDailyActivityLog(now);
}
