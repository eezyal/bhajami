import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  setDoc,
} from 'firebase/firestore';
import {
  buildRuleCompliantSetlistDoc,
  sanitizeUserSetlist,
  type UserSetlist,
} from '@bhajami/shared';
import { getMobileFirebaseFirestore } from './mobile-firebase';

function mobileSetlistStorageKey(uid?: string | null): string {
  return `bhajami_mobile_setlists_v1_${uid?.trim() || 'guest'}`;
}

function sortByUpdatedDesc(list: readonly UserSetlist[]): UserSetlist[] {
  return [...list].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

export async function loadMobileSetlists(uid?: string | null): Promise<UserSetlist[]> {
  try {
    const raw = await AsyncStorage.getItem(mobileSetlistStorageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const clean: UserSetlist[] = [];
    for (const item of parsed) {
      const sanitized = sanitizeUserSetlist(item);
      if (sanitized) clean.push(sanitized);
    }
    return sortByUpdatedDesc(clean);
  } catch {
    return [];
  }
}

export async function saveMobileSetlists(
  setlists: readonly UserSetlist[],
  uid?: string | null,
): Promise<void> {
  try {
    const clean = setlists
      .map((item) => sanitizeUserSetlist(item))
      .filter((item): item is UserSetlist => Boolean(item));
    await AsyncStorage.setItem(
      mobileSetlistStorageKey(uid),
      JSON.stringify(sortByUpdatedDesc(clean)),
    );
  } catch {
    // Non-fatal storage failure
  }
}

/**
 * Lazily fetches `users/{uid}/setlists` from Firestore on demand (0 startup reads).
 */
export async function syncLoadMobileSetlists(uid: string): Promise<UserSetlist[]> {
  const cached = await loadMobileSetlists(uid);
  const db = getMobileFirebaseFirestore();
  if (!db || !uid) return cached;

  try {
    const snap = await getDocs(collection(db, 'users', uid, 'setlists'));
    const remote: UserSetlist[] = [];
    for (const docSnap of snap.docs) {
      const sanitized = sanitizeUserSetlist({ id: docSnap.id, ...docSnap.data() });
      if (sanitized && !sanitized.isArchived) {
        remote.push(sanitized);
      }
    }
    const sorted = sortByUpdatedDesc(remote);
    await saveMobileSetlists(sorted, uid);
    return sorted;
  } catch {
    return cached;
  }
}

/** Saves or updates a personal `UserSetlist` in AsyncStorage and Firestore. */
export async function syncSaveMobileSetlist(
  uid: string | null | undefined,
  setlist: UserSetlist,
): Promise<{ ok: boolean; setlists: UserSetlist[] }> {
  const clean = sanitizeUserSetlist(setlist);
  const existing = await loadMobileSetlists(uid);
  if (!clean) {
    return { ok: false, setlists: existing };
  }

  const nextLocal = sortByUpdatedDesc([
    clean,
    ...existing.filter((item) => item.id !== clean.id),
  ]);
  await saveMobileSetlists(nextLocal, uid);

  const db = getMobileFirebaseFirestore();
  if (!db || !uid) {
    return { ok: true, setlists: nextLocal };
  }

  try {
    const payload = buildRuleCompliantSetlistDoc({ setlist: clean, ownerUid: uid });
    await setDoc(doc(db, 'users', uid, 'setlists', clean.id), payload, { merge: true });
    return { ok: true, setlists: nextLocal };
  } catch {
    return { ok: false, setlists: nextLocal };
  }
}

/** Deletes a personal `UserSetlist` in AsyncStorage and Firestore. */
export async function syncDeleteMobileSetlist(
  uid: string | null | undefined,
  setlistId: string,
): Promise<{ ok: boolean; setlists: UserSetlist[] }> {
  const cleanId = setlistId.trim();
  const nextLocal = (await loadMobileSetlists(uid)).filter((item) => item.id !== cleanId);
  await saveMobileSetlists(nextLocal, uid);

  const db = getMobileFirebaseFirestore();
  if (!db || !uid || !cleanId) {
    return { ok: true, setlists: nextLocal };
  }

  try {
    await deleteDoc(doc(db, 'users', uid, 'setlists', cleanId));
    return { ok: true, setlists: nextLocal };
  } catch {
    return { ok: false, setlists: nextLocal };
  }
}
