import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { flushPendingCatalogIndexIfQuiet } from '@/lib/catalog-index-sync';
import { extractBearerToken, verifyAdminBearerToken } from '@/lib/firebase-admin';
import { hasCloudConfig } from '@/lib/firestore-rest';
import { logEvent } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isValidCronSecretBearer(authHeader: string | null): boolean {
  const expected = (process.env.CRON_SECRET || '').trim();
  if (!expected) return false;
  const provided = extractBearerToken(authHeader);
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Authenticated scheduled endpoint (Cloud Scheduler every 30 min) that flushes queued
 * `catalogMeta/latest.pendingBhajanIds` into `catalogIndexShards` under a Firestore transaction lock.
 */
export async function POST(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  let idToken: string | null = null;

  if (hasCloudConfig()) {
    if (!isValidCronSecretBearer(authHeader)) {
      const adminAuth = await verifyAdminBearerToken(authHeader);
      if (!adminAuth.ok) {
        return NextResponse.json(
          { error: 'Valid CRON_SECRET or Admin Bearer token required.', code: 'cron_unauthorized' },
          { status: 401 },
        );
      }
      idToken = adminAuth.token;
    }
  }

  let forceFlush = false;
  try {
    const body = (await request.json().catch(() => ({}))) as { forceFlush?: boolean };
    forceFlush = body?.forceFlush === true;
  } catch {
    forceFlush = false;
  }

  try {
    const outcome = await flushPendingCatalogIndexIfQuiet({ idToken, forceFlush });
    return NextResponse.json({ ok: true, outcome }, { status: 200 });
  } catch (err) {
    logEvent('error', {
      route: '/api/cron/flush-index POST',
      errCode: 'cron_flush_failed',
      httpStatus: 500,
      message: err instanceof Error ? err.message : 'Cron index flush failed',
    });
    return NextResponse.json({ error: 'Index flush failed.' }, { status: 500 });
  }
}
