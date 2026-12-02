import { NextRequest, NextResponse } from 'next/server';
import { verifyAdminBearerToken, verifyUserBearerToken } from './firebase-admin';
import { hasCloudConfig } from './firestore-rest';

export interface CenterActor {
  uid: string;
  name: string | null;
  isAdmin: boolean;
}

export type ResolveActorResult =
  | { ok: true; actor: CenterActor }
  | { ok: false; response: NextResponse };

/**
 * Resolves the authenticated caller for `/api/centers/*` routes.
 * - Cloud mode: enforces non-anonymous Firebase ID token verification (and Admin when required).
 * - Local / test mode (`DISABLE_CLOUD_FIRESTORE_SYNC=1` or no client Firebase key):
 *   supports deterministic `x-bhajami-local-*` headers for local testing.
 */
export async function resolveCenterRequestActor(
  request: NextRequest,
  options: { requireAdmin?: boolean } = {},
): Promise<ResolveActorResult> {
  const authHeader = request.headers.get('authorization');

  if (hasCloudConfig()) {
    const verified = options.requireAdmin
      ? await verifyAdminBearerToken(authHeader)
      : await verifyUserBearerToken(authHeader);

    if (!verified.ok) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: verified.error, code: verified.code },
          { status: verified.status },
        ),
      };
    }

    return {
      ok: true,
      actor: {
        uid: verified.user.uid,
        name: verified.user.name ?? verified.user.email,
        isAdmin: verified.user.isAdmin,
      },
    };
  }

  const headerUid = request.headers.get('x-bhajami-local-uid')?.trim() || '';
  const headerName = request.headers.get('x-bhajami-local-name')?.trim() || null;
  const headerAdmin = request.headers.get('x-bhajami-local-admin')?.trim().toLowerCase();

  const uid = headerUid || 'local-admin';
  const isAdmin =
    headerAdmin === 'true'
      ? true
      : headerAdmin === 'false'
        ? false
        : !headerUid || uid === 'local-admin';

  if (options.requireAdmin && !isAdmin) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'Admin privileges required to create or manage Sai Centers.', code: 'admin_required' },
        { status: 403 },
      ),
    };
  }

  return {
    ok: true,
    actor: {
      uid,
      name: headerName || (isAdmin ? 'Studio Admin' : 'Sai Devotee'),
      isAdmin,
    },
  };
}
