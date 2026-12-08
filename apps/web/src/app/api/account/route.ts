import { NextRequest, NextResponse } from 'next/server';
import { deleteUserAccountByUid } from '@/lib/account-deletion';
import { getAdminAuth, getAdminFirestore, verifyUserBearerToken } from '@/lib/firebase-admin';
import { hasCloudConfig } from '@/lib/firestore-rest';
import { logEvent } from '@/lib/logger';
import { accountDeleteLimiter, extractClientIp } from '@/lib/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(request: NextRequest) {
  try {
    const clientIp = extractClientIp(request);
    const rate = accountDeleteLimiter.checkAndRecord(`ip:${clientIp}`);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many account deletion attempts. Please wait and try again.', code: 'rate_limited' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } },
      );
    }

    const auth = await verifyUserBearerToken(request.headers.get('authorization'));
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
    }

    const adminAuth = getAdminAuth();
    const adminDb = getAdminFirestore();
    if (!hasCloudConfig() || (!adminAuth && !adminDb)) {
      return NextResponse.json(
        {
          error: 'Account deletion service requires cloud admin credentials.',
          code: 'cloud_unavailable',
        },
        { status: 503 },
      );
    }

    const summary = await deleteUserAccountByUid(auth.user.uid);
    logEvent('info', {
      route: 'api/account',
      errCode: 'account_deleted',
      httpStatus: 200,
      message: `Deleted account setlists=${summary.deletedSetlists} notifications=${summary.deletedNotifications} memberships=${summary.deletedCenterMemberships}`,
    });

    return NextResponse.json(summary, { status: 200 });
  } catch (err) {
    logEvent('error', {
      route: 'api/account',
      errCode: 'account_delete_failed',
      httpStatus: 500,
      message: err instanceof Error ? err.message : 'Account deletion failed',
    });
    return NextResponse.json(
      { error: 'Could not complete account deletion right now.', code: 'account_delete_failed' },
      { status: 500 },
    );
  }
}
