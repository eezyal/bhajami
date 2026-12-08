import { getAdminAuth, getAdminFirestore } from './firebase-admin';

interface DocRefLike {
  exists?: boolean;
  delete: () => Promise<unknown>;
}

interface DocSnapLike {
  id: string;
  exists?: boolean;
  ref: DocRefLike;
}

interface QuerySnapLike {
  empty: boolean;
  docs: DocSnapLike[];
}

interface WriteBatchLike {
  delete: (ref: DocRefLike) => void;
  commit: () => Promise<unknown>;
}

export interface AccountDeletionDbLike {
  collection: (name: string) => {
    doc: (id: string) => {
      get: () => Promise<{ exists: boolean }>;
      delete: () => Promise<unknown>;
      collection: (sub: string) => {
        doc: (subId: string) => {
          get: () => Promise<{ exists: boolean }>;
          delete: () => Promise<unknown>;
        };
        get: () => Promise<QuerySnapLike>;
      };
    };
    where: (field: string, op: '==', value: string) => {
      get: () => Promise<QuerySnapLike>;
    };
    get: () => Promise<QuerySnapLike>;
  };
  batch: () => WriteBatchLike;
}

export interface AccountDeletionAuthLike {
  deleteUser: (uid: string) => Promise<void>;
}

export interface AccountDeletionSummary {
  ok: true;
  uid: string;
  deletedSetlists: number;
  deletedNotifications: number;
  deletedCenterMemberships: number;
  authDeleted: boolean;
}

async function deleteDocsInBatches(
  db: AccountDeletionDbLike,
  docs: readonly DocSnapLike[],
): Promise<number> {
  if (docs.length === 0) return 0;
  let count = 0;
  const CHUNK = 400;
  for (let i = 0; i < docs.length; i += CHUNK) {
    const slice = docs.slice(i, i + CHUNK);
    const batch = db.batch();
    for (const d of slice) {
      batch.delete(d.ref);
      count += 1;
    }
    await batch.commit();
  }
  return count;
}

function isUserNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code) : '';
  return code === 'auth/user-not-found';
}

/**
 * Permanently removes a signed-in user's synced account data across Firestore
 * (`users/{uid}/setlists/{setlistId}`, `users/{uid}`, `centerNotifications`, `centers/{centerId}/members/{uid}`)
 * and deletes their Firebase Authentication user via Admin SDK.
 */
export async function deleteUserAccountByUid(
  rawUid: string,
  deps?: {
    db?: AccountDeletionDbLike | null;
    auth?: AccountDeletionAuthLike | null;
  },
): Promise<AccountDeletionSummary> {
  const uid = String(rawUid || '').trim();
  if (!uid) {
    throw new Error('Cannot delete account without a valid UID.');
  }

  const db =
    deps && 'db' in deps
      ? deps.db
      : (getAdminFirestore() as unknown as AccountDeletionDbLike | null);
  const auth =
    deps && 'auth' in deps
      ? deps.auth
      : (getAdminAuth() as unknown as AccountDeletionAuthLike | null);

  let deletedSetlists = 0;
  let deletedNotifications = 0;
  let deletedCenterMemberships = 0;

  if (db) {
    const userDocRef = db.collection('users').doc(uid);

    // 1. Delete users/{uid}/setlists/*
    const setlistsSnap = await userDocRef.collection('setlists').get();
    deletedSetlists = await deleteDocsInBatches(db, setlistsSnap.docs);

    // 2. Delete users/{uid}
    await userDocRef.delete();

    // 3. Delete centerNotifications addressed to this user
    const notifSnap = await db
      .collection('centerNotifications')
      .where('recipientUid', '==', uid)
      .get();
    deletedNotifications = await deleteDocsInBatches(db, notifSnap.docs);

    // 4. Delete centers/{centerId}/members/{uid} memberships
    const centersSnap = await db.collection('centers').get();
    for (const centerDoc of centersSnap.docs) {
      const memberRef = db.collection('centers').doc(centerDoc.id).collection('members').doc(uid);
      const memberSnap = await memberRef.get();
      if (memberSnap.exists) {
        await memberRef.delete();
        deletedCenterMemberships += 1;
      }
    }
  }

  let authDeleted = false;
  if (auth) {
    try {
      await auth.deleteUser(uid);
      authDeleted = true;
    } catch (err) {
      if (isUserNotFoundError(err)) {
        authDeleted = true;
      } else {
        throw err;
      }
    }
  }

  return {
    ok: true,
    uid,
    deletedSetlists,
    deletedNotifications,
    deletedCenterMemberships,
    authDeleted,
  };
}
