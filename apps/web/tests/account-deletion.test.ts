import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { DELETE as deleteAccountRoute } from '../src/app/api/account/route';
import {
  deleteUserAccountByUid,
  type AccountDeletionAuthLike,
  type AccountDeletionDbLike,
} from '../src/lib/account-deletion';
import { accountDeleteLimiter } from '../src/lib/request-security';

test('DELETE /api/account rejects unauthenticated requests with 401', async () => {
  accountDeleteLimiter.clear();
  const res = await deleteAccountRoute(
    new NextRequest('http://localhost:3000/api/account', { method: 'DELETE' }),
  );
  assert.equal(res.status, 401);
  const body = (await res.json()) as { code?: string };
  assert.equal(body.code, 'auth_missing');
});

test('deleteUserAccountByUid deletes setlists, user doc, notifications, center memberships, and Firebase Auth user', async () => {
  const deletedPaths: string[] = [];
  let deletedAuthUid: string | null = null;

  const setlistDocs = [
    { id: 'pl-1', ref: { delete: async () => deletedPaths.push('users/u1/setlists/pl-1') } },
    { id: 'pl-2', ref: { delete: async () => deletedPaths.push('users/u1/setlists/pl-2') } },
  ];
  const notifDocs = [
    { id: 'n-1', ref: { delete: async () => deletedPaths.push('centerNotifications/n-1') } },
  ];
  const centerDocs = [
    { id: 'center-a', ref: { delete: async () => {} } },
    { id: 'center-b', ref: { delete: async () => {} } },
  ];

  const mockDb: AccountDeletionDbLike = {
    collection: (name: string) => {
      if (name === 'users') {
        return {
          doc: (uid: string) => ({
            get: async () => ({ exists: true }),
            delete: async () => {
              deletedPaths.push(`users/${uid}`);
            },
            collection: (sub: string) => ({
              doc: () => ({ get: async () => ({ exists: false }), delete: async () => {} }),
              get: async () =>
                sub === 'setlists'
                  ? { empty: false, docs: setlistDocs }
                  : { empty: true, docs: [] },
            }),
          }),
          where: () => ({ get: async () => ({ empty: true, docs: [] }) }),
          get: async () => ({ empty: true, docs: [] }),
        };
      }
      if (name === 'centerNotifications') {
        return {
          doc: () => ({
            get: async () => ({ exists: false }),
            delete: async () => {},
            collection: () => ({
              doc: () => ({ get: async () => ({ exists: false }), delete: async () => {} }),
              get: async () => ({ empty: true, docs: [] }),
            }),
          }),
          where: () => ({
            get: async () => ({ empty: false, docs: notifDocs }),
          }),
          get: async () => ({ empty: true, docs: [] }),
        };
      }
      if (name === 'centers') {
        return {
          doc: (centerId: string) => ({
            get: async () => ({ exists: true }),
            delete: async () => {},
            collection: (sub: string) => ({
              doc: (memberUid: string) => ({
                get: async () => ({ exists: sub === 'members' && centerId === 'center-a' }),
                delete: async () => {
                  deletedPaths.push(`centers/${centerId}/${sub}/${memberUid}`);
                },
              }),
              get: async () => ({ empty: true, docs: [] }),
            }),
          }),
          where: () => ({ get: async () => ({ empty: true, docs: [] }) }),
          get: async () => ({ empty: false, docs: centerDocs }),
        };
      }
      throw new Error(`Unexpected collection ${name}`);
    },
    batch: () => {
      const pending: Array<{ delete: () => Promise<unknown> }> = [];
      return {
        delete: (ref) => {
          pending.push(ref);
        },
        commit: async () => {
          for (const ref of pending) {
            await ref.delete();
          }
        },
      };
    },
  };

  const mockAuth: AccountDeletionAuthLike = {
    deleteUser: async (uid: string) => {
      deletedAuthUid = uid;
    },
  };

  const summary = await deleteUserAccountByUid('u1', { db: mockDb, auth: mockAuth });
  assert.deepEqual(summary, {
    ok: true,
    uid: 'u1',
    deletedSetlists: 2,
    deletedNotifications: 1,
    deletedCenterMemberships: 1,
    authDeleted: true,
  });
  assert.equal(deletedAuthUid, 'u1');
  assert.deepEqual(deletedPaths, [
    'users/u1/setlists/pl-1',
    'users/u1/setlists/pl-2',
    'users/u1',
    'centerNotifications/n-1',
    'centers/center-a/members/u1',
  ]);
});

test('deleteUserAccountByUid treats auth/user-not-found as already deleted', async () => {
  const mockAuth: AccountDeletionAuthLike = {
    deleteUser: async () => {
      const err = new Error('User not found') as Error & { code?: string };
      err.code = 'auth/user-not-found';
      throw err;
    },
  };
  const summary = await deleteUserAccountByUid('u-missing', { db: null, auth: mockAuth });
  assert.equal(summary.authDeleted, true);
});
