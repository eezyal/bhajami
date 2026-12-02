import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  MAX_RECENTLY_PLAYED,
  MAX_USER_FAVORITES,
  mergeFavoriteIds,
  normalizeFavoriteIds,
  normalizePendingFavoriteOps,
  normalizeRecentlyPlayedIds,
  recordFavoriteDelta,
  sanitizeSyncedUserPreferences,
  type PendingFavoriteOps,
  type SyncedUserPreferences,
} from '@bhajami/shared';
import { getFirebaseClientFirestore } from './firebase-client';

const PRACTICE_PREFS_STORAGE_KEY = 'bhajami_practice_prefs_v1';
const LEGACY_RECENT_PLAYED_STORAGE_KEY = 'bhajami_recent_played_v1';

export { recordFavoriteDelta };

function recentStorageKey(uid?: string | null): string {
  return uid?.trim()
    ? `bhajami_recent_played_v1_${uid.trim()}`
    : LEGACY_RECENT_PLAYED_STORAGE_KEY;
}

export function loadLocalRecentlyPlayedIds(uid?: string | null): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw =
      window.localStorage.getItem(recentStorageKey(uid)) ??
      (uid ? window.localStorage.getItem(LEGACY_RECENT_PLAYED_STORAGE_KEY) : null);
    if (!raw) return [];
    return normalizeRecentlyPlayedIds(JSON.parse(raw), MAX_RECENTLY_PLAYED);
  } catch {
    return [];
  }
}

export function saveLocalRecentlyPlayedIds(
  ids: readonly string[],
  uid?: string | null,
): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized = JSON.stringify(normalizeRecentlyPlayedIds(ids, MAX_RECENTLY_PLAYED));
    window.localStorage.setItem(recentStorageKey(uid), normalized);
    if (!uid) {
      window.localStorage.setItem(LEGACY_RECENT_PLAYED_STORAGE_KEY, normalized);
    }
  } catch {
    // Ignore quota/private mode errors
  }
}

function storageKey(uid?: string | null): string {
  return `bhajami_liked_v1_${uid ? uid.trim() : 'guest'}`;
}

function pendingOpsKey(uid: string): string {
  return `bhajami_pending_fav_ops_v1_${uid.trim()}`;
}

function utcNowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function loadLocalLikedIds(uid?: string | null): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(storageKey(uid));
    if (!raw) return [];
    return normalizeFavoriteIds(JSON.parse(raw), MAX_USER_FAVORITES);
  } catch {
    return [];
  }
}

export function saveLocalLikedIds(ids: readonly string[], uid?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      storageKey(uid),
      JSON.stringify(normalizeFavoriteIds(ids, MAX_USER_FAVORITES)),
    );
  } catch {
    // Ignore quota/private mode errors
  }
}

export function loadPendingFavoriteOps(uid?: string | null): PendingFavoriteOps {
  if (typeof window === 'undefined' || !uid?.trim()) return { add: [], remove: [] };
  try {
    const raw = window.localStorage.getItem(pendingOpsKey(uid));
    if (!raw) return { add: [], remove: [] };
    return normalizePendingFavoriteOps(JSON.parse(raw));
  } catch {
    return { add: [], remove: [] };
  }
}

export function savePendingFavoriteOps(
  uid: string,
  ops: PendingFavoriteOps,
): void {
  if (typeof window === 'undefined' || !uid?.trim()) return;
  try {
    window.localStorage.setItem(
      pendingOpsKey(uid),
      JSON.stringify(normalizePendingFavoriteOps(ops)),
    );
  } catch {
    // Ignore quota/private mode errors
  }
}

export function loadLocalPracticePrefs(): SyncedUserPreferences {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(PRACTICE_PREFS_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeSyncedUserPreferences(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function saveLocalPracticePrefs(prefs: SyncedUserPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PRACTICE_PREFS_STORAGE_KEY,
      JSON.stringify(sanitizeSyncedUserPreferences(prefs)),
    );
  } catch {
    // Ignore quota/private mode errors
  }
}

export interface LoadedUserProfile {
  docExists: boolean;
  favorites: string[];
  remotePrefs: SyncedUserPreferences;
  remoteRecentlyPlayed: string[];
  hasRemoteRecentlyPlayed: boolean;
  hadGuestMerge: boolean;
  hadPendingOps: boolean;
  rawDoc: Record<string, unknown> | null;
}

/**
 * Loads user favorites & preferences from `users/{uid}` in a single read, applying
 * offline delta queues (`add`/`remove`) and any guest likes without resurrecting
 * bhajans unliked on other devices.
 */
export async function syncLoadUserProfile(uid: string): Promise<LoadedUserProfile> {
  const userLocal = loadLocalLikedIds(uid);
  const guestLocal = loadLocalLikedIds(null);
  const pendingOps = loadPendingFavoriteOps(uid);
  const localRecent = loadLocalRecentlyPlayedIds(uid);
  const db = getFirebaseClientFirestore();

  if (!db || !uid) {
    const localResult = mergeFavoriteIds({
      remote: userLocal,
      pendingOps,
      guestLocal,
    });
    return {
      docExists: false,
      favorites: localResult.merged,
      remotePrefs: {},
      remoteRecentlyPlayed: localRecent,
      hasRemoteRecentlyPlayed: false,
      hadGuestMerge: localResult.hadGuestMerge,
      hadPendingOps: localResult.hadPendingOps,
      rawDoc: null,
    };
  }

  try {
    const snap = await getDoc(doc(db, 'users', uid));
    const docExists = snap.exists();
    const rawData = docExists ? (snap.data() as Record<string, unknown>) : null;
    const remoteFavs = rawData ? normalizeFavoriteIds(rawData.favorites) : [];
    const mergedResult = mergeFavoriteIds({
      remote: remoteFavs,
      pendingOps,
      guestLocal,
    });
    saveLocalLikedIds(mergedResult.merged, uid);

    const rawPrefsObj =
      rawData?.preferences && typeof rawData.preferences === 'object'
        ? (rawData.preferences as Record<string, unknown>)
        : {};
    const remotePrefs = sanitizeSyncedUserPreferences({
      ...rawPrefsObj,
      ...(typeof rawData?.preferredScript === 'string' && !rawPrefsObj.preferredScript
        ? { preferredScript: rawData.preferredScript }
        : {}),
    });

    const hasRemoteRecentlyPlayed = Boolean(rawData && Array.isArray(rawData.recentlyPlayed));
    const remoteRecentlyPlayed = hasRemoteRecentlyPlayed
      ? normalizeRecentlyPlayedIds(rawData?.recentlyPlayed, MAX_RECENTLY_PLAYED)
      : [];

    return {
      docExists,
      favorites: mergedResult.merged,
      remotePrefs,
      remoteRecentlyPlayed,
      hasRemoteRecentlyPlayed,
      hadGuestMerge: mergedResult.hadGuestMerge,
      hadPendingOps: mergedResult.hadPendingOps,
      rawDoc: rawData,
    };
  } catch {
    const fallbackResult = mergeFavoriteIds({
      remote: userLocal,
      pendingOps,
      guestLocal,
    });
    return {
      docExists: true,
      favorites: fallbackResult.merged,
      remotePrefs: {},
      remoteRecentlyPlayed: localRecent,
      hasRemoteRecentlyPlayed: false,
      hadGuestMerge: fallbackResult.hadGuestMerge,
      hadPendingOps: fallbackResult.hadPendingOps,
      rawDoc: null,
    };
  }
}

/**
 * Persists user favorites & practice preferences onto `users/{uid}` without an extra
 * read-before-write `getDoc` when `docExists` is already known from profile hydration.
 */
export async function syncSaveUserProfile(params: {
  uid: string;
  docExists: boolean;
  favorites?: readonly string[];
  recentlyPlayed?: readonly string[];
  preferences?: SyncedUserPreferences;
  email?: string | null;
  displayName?: string | null;
  photoURL?: string | null;
  markLogin?: boolean;
}): Promise<{ ok: boolean; docExists: boolean }> {
  const cleanFavorites =
    params.favorites !== undefined ? normalizeFavoriteIds(params.favorites) : undefined;
  if (cleanFavorites !== undefined) {
    saveLocalLikedIds(cleanFavorites, params.uid);
  }
  const cleanRecent =
    params.recentlyPlayed !== undefined
      ? normalizeRecentlyPlayedIds(params.recentlyPlayed, MAX_RECENTLY_PLAYED)
      : undefined;
  if (cleanRecent !== undefined) {
    saveLocalRecentlyPlayedIds(cleanRecent, params.uid);
  }
  const cleanPrefs =
    params.preferences !== undefined
      ? sanitizeSyncedUserPreferences(params.preferences)
      : undefined;

  const db = getFirebaseClientFirestore();
  if (!db || !params.uid) {
    return { ok: false, docExists: params.docExists };
  }

  const buildPayload = (
    includePitchVoice: boolean,
    includeRecentlyPlayed: boolean,
  ): Record<string, unknown> => {
    const now = utcNowIso();
    const payload: Record<string, unknown> = {
      uid: params.uid,
      updatedAt: now,
    };
    if (cleanFavorites !== undefined) {
      payload.favorites = cleanFavorites;
    }
    if (includeRecentlyPlayed && cleanRecent !== undefined) {
      payload.recentlyPlayed = cleanRecent;
    }
    if (cleanPrefs && Object.keys(cleanPrefs).length > 0) {
      const nextPrefs: Record<string, unknown> = { ...cleanPrefs };
      if (!includePitchVoice) {
        delete nextPrefs.preferredPitchVoice;
      }
      payload.preferences = nextPrefs;
      if (cleanPrefs.preferredScript) {
        payload.preferredScript = cleanPrefs.preferredScript;
      }
    }
    if (params.email && params.email.length >= 3 && params.email !== 'guest@local') {
      payload.email = params.email;
    }
    if (params.displayName && params.displayName.trim().length > 0) {
      payload.displayName = params.displayName.trim().slice(0, 120);
    }
    if (params.photoURL && /^https?:\/\//i.test(params.photoURL.trim())) {
      payload.photoURL = params.photoURL.trim().slice(0, 2000);
    }
    if (params.markLogin) {
      payload.lastLoginAt = now;
    }
    if (!params.docExists) {
      payload.createdAt = now;
    }
    return payload;
  };

  try {
    const userRef = doc(db, 'users', params.uid);
    try {
      await setDoc(userRef, buildPayload(true, true), { merge: true });
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
      if (code === 'permission-denied') {
        // Fallback when running against older rules before newly added optional keys are published
        await setDoc(userRef, buildPayload(false, false), { merge: true });
      } else {
        throw err;
      }
    }
    savePendingFavoriteOps(params.uid, { add: [], remove: [] });
    return { ok: true, docExists: true };
  } catch {
    return { ok: false, docExists: params.docExists };
  }
}

/** Backwards-compatible wrapper loading only merged favorites. */
export async function syncLoadUserFavorites(uid: string): Promise<string[]> {
  const res = await syncLoadUserProfile(uid);
  return res.favorites;
}

/** Backwards-compatible wrapper saving favorites without read-before-write. */
export async function syncSaveUserFavorites(params: {
  uid: string;
  favorites: readonly string[];
  email?: string | null;
  displayName?: string | null;
  docExists?: boolean;
}): Promise<boolean> {
  const res = await syncSaveUserProfile({
    uid: params.uid,
    docExists: params.docExists ?? true,
    favorites: params.favorites,
    email: params.email,
    displayName: params.displayName,
  });
  return res.ok;
}

/**
 * Deletes the user's cloud profile (`users/{uid}`) and `users/{uid}/setlists/*` subcollection,
 * plus local cached likes for that UID.
 */
export async function deleteUserCloudData(uid: string): Promise<boolean> {
  const db = getFirebaseClientFirestore();
  if (!db || !uid) return false;
  try {
    const setlistSnap = await getDocs(collection(db, 'users', uid, 'setlists'));
    if (!setlistSnap.empty) {
      const batch = writeBatch(db);
      for (const sDoc of setlistSnap.docs) {
        batch.delete(sDoc.ref);
      }
      await batch.commit();
    }
    await deleteDoc(doc(db, 'users', uid));
    saveLocalLikedIds([], uid);
    savePendingFavoriteOps(uid, { add: [], remove: [] });
    return true;
  } catch {
    return false;
  }
}

/** Builds a clean client-side JSON export of the user's synced profile & local history. */
export function buildUserExportJson(params: {
  uid?: string | null;
  name: string;
  email: string;
  provider: string;
  favorites: readonly string[];
  preferences: SyncedUserPreferences;
  recentlyPlayedIds?: readonly string[];
}): string {
  return JSON.stringify(
    {
      exportedAt: utcNowIso(),
      account: {
        uid: params.uid ?? null,
        name: params.name,
        email: params.email,
        provider: params.provider,
      },
      preferences: params.preferences,
      favorites: normalizeFavoriteIds(params.favorites),
      recentlyPlayedIds: params.recentlyPlayedIds ?? [],
    },
    null,
    2,
  );
}
