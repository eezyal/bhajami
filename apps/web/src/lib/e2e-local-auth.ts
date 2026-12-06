'use client';

import type { SessionUser } from '@/components/AuthDialog';

export type E2eLocalPersonaKey = 'regular' | 'admin';

export const E2E_LOCAL_PERSONA_STORAGE_KEY = '__bhajami_e2e_persona';

const E2E_ADMIN_EMAIL = (process.env.NEXT_PUBLIC_ADMIN_EMAIL || 'pschax@gmail.com')
  .trim()
  .toLowerCase();

const E2E_PERSONAS: Record<E2eLocalPersonaKey, SessionUser> = {
  regular: {
    uid: 'e2e-devotee-1',
    name: 'Meera Devotee',
    email: 'meera.devotee@example.com',
    provider: 'google',
    emailVerified: true,
    isAdmin: false,
  },
  admin: {
    uid: 'e2e-admin-1',
    name: 'Srinivasa Admin',
    email: E2E_ADMIN_EMAIL,
    provider: 'google',
    emailVerified: true,
    isAdmin: true,
  },
};

/**
 * Strictly double-gated E2E local auth persona resolver.
 *
 * Security invariants:
 * 1. Build-time gate: `process.env.NEXT_PUBLIC_E2E_LOCAL_AUTH === '1'` (set ONLY by Playwright's
 *    `playwright.config.ts` local `.next-e2e` build; undefined in normal dev & production builds so
 *    Next.js dead-code-eliminates this entire path from production bundles).
 * 2. Runtime gate: `cloudMode === false` (`DISABLE_CLOUD_FIRESTORE_SYNC=1` / no cloud config).
 *
 * Always returns `null` in production or when either gate is closed.
 */
export function resolveE2eLocalPersonaKey(
  cloudMode: boolean,
  storageOverride?: Pick<Storage, 'getItem'> | null,
): E2eLocalPersonaKey | null {
  if (process.env.NEXT_PUBLIC_E2E_LOCAL_AUTH !== '1') return null;
  if (cloudMode) return null;

  const storage =
    storageOverride !== undefined
      ? storageOverride
      : typeof window !== 'undefined'
        ? window.sessionStorage
        : null;
  if (!storage) return null;

  try {
    const raw = storage.getItem(E2E_LOCAL_PERSONA_STORAGE_KEY);
    if (raw === 'regular' || raw === 'admin') {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

export function getE2eLocalSessionUser(
  cloudMode: boolean,
  storageOverride?: Pick<Storage, 'getItem'> | null,
): SessionUser | null {
  const key = resolveE2eLocalPersonaKey(cloudMode, storageOverride);
  if (!key) return null;
  return { ...E2E_PERSONAS[key] };
}

export function clearE2eLocalPersona(): void {
  if (process.env.NEXT_PUBLIC_E2E_LOCAL_AUTH !== '1') return;
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(E2E_LOCAL_PERSONA_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/**
 * Returns deterministic `x-bhajami-local-*` headers matching `center-auth.ts` local test mode
 * ONLY when `NEXT_PUBLIC_E2E_LOCAL_AUTH === '1'` and a local E2E persona is active.
 */
export function getE2eLocalAuthHeaders(
  cloudMode = false,
  storageOverride?: Pick<Storage, 'getItem'> | null,
): Record<string, string> | null {
  const user = getE2eLocalSessionUser(cloudMode, storageOverride);
  if (!user || !user.uid) return null;
  return {
    'x-bhajami-local-uid': user.uid,
    'x-bhajami-local-name': user.name,
    'x-bhajami-local-email': user.email,
    'x-bhajami-local-admin': user.isAdmin ? 'true' : 'false',
  };
}
