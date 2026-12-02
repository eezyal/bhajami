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
import { getFirebaseClientFirestore } from './firebase-client';

function setlistStorageKey(uid?: string | null): string {
  return `bhajami_setlists_v1_${uid?.trim() || 'guest'}`;
}

function sortByUpdatedDesc(list: readonly UserSetlist[]): UserSetlist[] {
  return [...list].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

export function loadLocalSetlists(uid?: string | null): UserSetlist[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(setlistStorageKey(uid));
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

export function saveLocalSetlists(setlists: readonly UserSetlist[], uid?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = setlists
      .map((item) => sanitizeUserSetlist(item))
      .filter((item): item is UserSetlist => Boolean(item));
    window.localStorage.setItem(setlistStorageKey(uid), JSON.stringify(sortByUpdatedDesc(clean)));
  } catch {
    // Non-fatal storage failure
  }
}

/**
 * Lazily loads `users/{uid}/setlists` from Firestore when the user views or edits setlists,
 * caching the result locally for offline access (`0` startup reads).
 */
export async function syncLoadUserSetlists(uid: string): Promise<UserSetlist[]> {
  const localCached = loadLocalSetlists(uid);
  const db = getFirebaseClientFirestore();
  if (!db || !uid) return localCached;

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
    saveLocalSetlists(sorted, uid);
    return sorted;
  } catch {
    return localCached;
  }
}

/** Saves or updates a personal `UserSetlist` locally and on Firestore `users/{uid}/setlists/{id}`. */
export async function syncSaveUserSetlist(
  uid: string | null | undefined,
  setlist: UserSetlist,
): Promise<{ ok: boolean; setlists: UserSetlist[] }> {
  const clean = sanitizeUserSetlist(setlist);
  const existing = loadLocalSetlists(uid);
  if (!clean) {
    return { ok: false, setlists: existing };
  }

  const nextLocal = sortByUpdatedDesc([
    clean,
    ...existing.filter((item) => item.id !== clean.id),
  ]);
  saveLocalSetlists(nextLocal, uid);

  const db = getFirebaseClientFirestore();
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

/** Deletes a personal `UserSetlist` locally and on Firestore. */
export async function syncDeleteUserSetlist(
  uid: string | null | undefined,
  setlistId: string,
): Promise<{ ok: boolean; setlists: UserSetlist[] }> {
  const cleanId = setlistId.trim();
  const nextLocal = loadLocalSetlists(uid).filter((item) => item.id !== cleanId);
  saveLocalSetlists(nextLocal, uid);

  const db = getFirebaseClientFirestore();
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
