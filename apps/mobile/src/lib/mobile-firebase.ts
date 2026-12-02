import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import * as FirebaseAuthModule from 'firebase/auth';
import {
  createUserWithEmailAndPassword,
  deleteUser,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  initializeAuth,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type Auth,
  type Persistence,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  setDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import {
  MAX_RECENTLY_PLAYED,
  mergeFavoriteIds,
  normalizeFavoriteIds,
  normalizeRecentlyPlayedIds,
  sanitizeSyncedUserPreferences,
  type SyncedUserPreferences,
} from '@bhajami/shared';
import {
  loadPendingFavoriteOps,
  loadStoredLikedIds,
  loadStoredRecentlyPlayedIds,
  savePendingFavoriteOps,
  saveStoredLikedIds,
  saveStoredRecentlyPlayedIds,
} from './mobile-storage';

export interface MobileSessionUser {
  uid: string;
  name: string;
  email: string;
  photoURL?: string | null;
  provider: 'google' | 'email';
  emailVerified: boolean;
  isAdmin?: boolean;
}

const mobileFirebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain:
    process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN ?? 'saibhajanverse.firebaseapp.com',
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID ?? 'saibhajanverse',
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
};

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;

function utcNowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function isMobileFirebaseConfigured(): boolean {
  return Boolean(mobileFirebaseConfig.apiKey && mobileFirebaseConfig.appId);
}

function getMobileFirebaseApp(): FirebaseApp | null {
  if (!isMobileFirebaseConfigured()) return null;
  if (!cachedApp) {
    cachedApp = getApps().length > 0 ? getApps()[0] : initializeApp(mobileFirebaseConfig);
  }
  return cachedApp;
}

export function getMobileFirebaseAuth(): Auth | null {
  if (cachedAuth) return cachedAuth;
  const app = getMobileFirebaseApp();
  if (!app) return null;

  if (Platform.OS === 'web') {
    cachedAuth = getAuth(app);
    return cachedAuth;
  }

  try {
    const rnModule = FirebaseAuthModule as unknown as {
      getReactNativePersistence?: (storage: typeof AsyncStorage) => Persistence;
    };
    if (typeof rnModule.getReactNativePersistence === 'function') {
      cachedAuth = initializeAuth(app, {
        persistence: rnModule.getReactNativePersistence(AsyncStorage),
      });
      return cachedAuth;
    }
  } catch {
    // Fallback to getAuth if initializeAuth already ran during Fast Refresh
  }

  cachedAuth = getAuth(app);
  return cachedAuth;
}

export function getMobileFirebaseFirestore(): Firestore | null {
  if (cachedDb) return cachedDb;
  const app = getMobileFirebaseApp();
  if (!app) return null;
  cachedDb = getFirestore(app);
  return cachedDb;
}

export function mapFirebaseUserToMobileSession(fbUser: User): MobileSessionUser {
  const email = fbUser.email || '';
  return {
    uid: fbUser.uid,
    name: fbUser.displayName || email.split('@')[0] || 'Sai Devotee',
    email,
    photoURL: fbUser.photoURL ?? null,
    provider: fbUser.providerData.some((p) => p.providerId === 'google.com')
      ? 'google'
      : 'email',
    emailVerified: fbUser.emailVerified,
    isAdmin: email.trim().toLowerCase() === 'pschax@gmail.com' && fbUser.emailVerified,
  };
}

export async function getMobileFirebaseIdToken(forceRefresh = false): Promise<string | null> {
  const auth = getMobileFirebaseAuth();
  if (!auth?.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export function formatMobileAuthError(err: unknown, fallback = 'Authentication failed'): string {
  const msg = err instanceof Error ? err.message : fallback;
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
  if (code === 'auth/unauthorized-domain' || msg.includes('auth/unauthorized-domain')) {
    return 'Google Sign-In is not authorized for this host yet. Sign in with Email / Password below or use localhost.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
    return 'Incorrect email or password. Please check your credentials and try again.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account with this email already exists. Switch to Sign In instead.';
  }
  if (code === 'auth/requires-recent-login') {
    return 'Please sign out and sign back in first before deleting your account.';
  }
  return code && !msg.includes(code) ? `${msg} (${code})` : msg;
}

export async function consumeMobileGoogleRedirect(): Promise<User | null> {
  if (Platform.OS !== 'web') return null;
  const auth = getMobileFirebaseAuth();
  if (!auth) return null;
  try {
    const res = await getRedirectResult(auth);
    return res?.user ?? null;
  } catch {
    return null;
  }
}

export async function signInMobileWithGoogle(): Promise<{
  user: MobileSessionUser | null;
  redirected?: boolean;
  error?: string;
}> {
  if (Platform.OS !== 'web') {
    return {
      user: null,
      error:
        'Google Sign-In on native iOS/Android builds requires configuring native Google OAuth client IDs. Please sign in with Email / Password below for now.',
    };
  }
  const auth = getMobileFirebaseAuth();
  if (!auth) {
    return { user: null, error: 'Firebase client keys are not configured.' };
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const cred = await signInWithPopup(auth, provider);
    return { user: mapFirebaseUserToMobileSession(cred.user) };
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      try {
        await signInWithRedirect(auth, provider);
        return { user: null, redirected: true };
      } catch (redirErr) {
        return { user: null, error: formatMobileAuthError(redirErr) };
      }
    }
    return { user: null, error: formatMobileAuthError(err) };
  }
}

export async function signInMobileWithEmail(
  email: string,
  password: string,
): Promise<{ user: MobileSessionUser | null; error?: string }> {
  const auth = getMobileFirebaseAuth();
  if (!auth) return { user: null, error: 'Firebase client keys are not configured.' };
  try {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    return { user: mapFirebaseUserToMobileSession(cred.user) };
  } catch (err) {
    return { user: null, error: formatMobileAuthError(err, 'Could not sign in') };
  }
}

export async function registerMobileWithEmail(params: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<{ user: MobileSessionUser | null; error?: string }> {
  const auth = getMobileFirebaseAuth();
  if (!auth) return { user: null, error: 'Firebase client keys are not configured.' };
  try {
    const cred = await createUserWithEmailAndPassword(
      auth,
      params.email.trim(),
      params.password,
    );
    const cleanName = params.displayName?.trim();
    if (cleanName) {
      await updateProfile(cred.user, { displayName: cleanName.slice(0, 120) }).catch(() => {});
    }
    await sendEmailVerification(cred.user).catch(() => {});
    return { user: mapFirebaseUserToMobileSession(cred.user) };
  } catch (err) {
    return { user: null, error: formatMobileAuthError(err, 'Could not create account') };
  }
}

export async function resendMobileVerificationEmail(): Promise<{ ok: boolean; message: string }> {
  const auth = getMobileFirebaseAuth();
  if (!auth?.currentUser) {
    return { ok: false, message: 'No active signed-in session.' };
  }
  try {
    await sendEmailVerification(auth.currentUser);
    return { ok: true, message: 'Verification email sent. Check your inbox.' };
  } catch (err) {
    return { ok: false, message: formatMobileAuthError(err, 'Could not send email') };
  }
}

export async function signOutMobile(): Promise<void> {
  const auth = getMobileFirebaseAuth();
  if (!auth) return;
  try {
    await signOut(auth);
  } catch {
    // Non-fatal sign-out fallback
  }
}

export async function deleteMobileAccount(uid: string): Promise<{ ok: boolean; error?: string }> {
  const db = getMobileFirebaseFirestore();
  const auth = getMobileFirebaseAuth();
  try {
    if (db && uid) {
      const setlistSnap = await getDocs(collection(db, 'users', uid, 'setlists'));
      if (!setlistSnap.empty) {
        const batch = writeBatch(db);
        for (const sDoc of setlistSnap.docs) {
          batch.delete(sDoc.ref);
        }
        await batch.commit();
      }
      await deleteDoc(doc(db, 'users', uid));
      await saveStoredLikedIds([], uid);
      await savePendingFavoriteOps(uid, { add: [], remove: [] });
    }
    if (auth?.currentUser && auth.currentUser.uid === uid) {
      await deleteUser(auth.currentUser);
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: formatMobileAuthError(err, 'Could not delete account') };
  }
}

export interface LoadedMobileUserProfile {
  docExists: boolean;
  favorites: string[];
  remotePrefs: SyncedUserPreferences;
  remoteRecentlyPlayed: string[];
  hasRemoteRecentlyPlayed: boolean;
  hadGuestMerge: boolean;
  hadPendingOps: boolean;
}

export async function syncLoadMobileUserProfile(uid: string): Promise<LoadedMobileUserProfile> {
  const [userLocal, guestLocal, pendingOps, localRecent] = await Promise.all([
    loadStoredLikedIds(uid),
    loadStoredLikedIds(null),
    loadPendingFavoriteOps(uid),
    loadStoredRecentlyPlayedIds(uid),
  ]);
  const db = getMobileFirebaseFirestore();
  if (!db || !uid) {
    const res = mergeFavoriteIds({ remote: userLocal, pendingOps, guestLocal });
    return {
      docExists: false,
      favorites: res.merged,
      remotePrefs: {},
      remoteRecentlyPlayed: localRecent,
      hasRemoteRecentlyPlayed: false,
      hadGuestMerge: res.hadGuestMerge,
      hadPendingOps: res.hadPendingOps,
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
    await saveStoredLikedIds(mergedResult.merged, uid);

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
    };
  } catch {
    const fallbackRes = mergeFavoriteIds({ remote: userLocal, pendingOps, guestLocal });
    return {
      docExists: true,
      favorites: fallbackRes.merged,
      remotePrefs: {},
      remoteRecentlyPlayed: localRecent,
      hasRemoteRecentlyPlayed: false,
      hadGuestMerge: fallbackRes.hadGuestMerge,
      hadPendingOps: fallbackRes.hadPendingOps,
    };
  }
}

export async function syncSaveMobileUserProfile(params: {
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
    await saveStoredLikedIds(cleanFavorites, params.uid);
  }
  const cleanRecent =
    params.recentlyPlayed !== undefined
      ? normalizeRecentlyPlayedIds(params.recentlyPlayed, MAX_RECENTLY_PLAYED)
      : undefined;
  if (cleanRecent !== undefined) {
    await saveStoredRecentlyPlayedIds(cleanRecent, params.uid);
  }
  const cleanPrefs =
    params.preferences !== undefined
      ? sanitizeSyncedUserPreferences(params.preferences)
      : undefined;

  const db = getMobileFirebaseFirestore();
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
        await setDoc(userRef, buildPayload(false, false), { merge: true });
      } else {
        throw err;
      }
    }
    await savePendingFavoriteOps(params.uid, { add: [], remove: [] });
    return { ok: true, docExists: true };
  } catch {
    return { ok: false, docExists: params.docExists };
  }
}
