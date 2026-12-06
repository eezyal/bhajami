import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import type { LyricCorrection } from '@bhajami/shared';
import { listCorrectionsWithCloud } from '@/lib/catalog-store';
import { dispatchAdminDigestEmail } from '@/lib/email';
import { listAppFeedback, type AppFeedbackRecord } from '@/lib/feedback-store';
import {
  extractBearerToken,
  getAdminFirestore,
  verifyAdminBearerToken,
} from '@/lib/firebase-admin';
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
 * 30-minute Cloud Scheduler cron endpoint that sends at most ONE coalesced Admin Digest
 * email covering all new pending `lyricCorrections` + new `appFeedback` submissions since
 * the previous digest (`<= 48` emails/day, keeping well inside Resend's 100/day free cap).
 */
export async function POST(request: NextRequest) {
  const authHeader = request.headers.get('authorization');

  if (hasCloudConfig()) {
    if (!isValidCronSecretBearer(authHeader)) {
      const adminAuth = await verifyAdminBearerToken(authHeader);
      if (!adminAuth.ok) {
        return NextResponse.json(
          { error: 'Valid CRON_SECRET or Admin Bearer token required.', code: 'cron_unauthorized' },
          { status: 401 },
        );
      }
    }
  }

  let body: { sinceIso?: string; dryRun?: boolean } = {};
  try {
    body = (await request.json().catch(() => ({}))) as { sinceIso?: string; dryRun?: boolean };
  } catch {
    body = {};
  }

  try {
    const db = getAdminFirestore();
    let lastSentAt: string | null = typeof body.sinceIso === 'string' && body.sinceIso ? body.sinceIso : null;
    if (!lastSentAt && db) {
      const snap = await db.collection('adminMeta').doc('emailDigest').get();
      const data = snap.data() as { lastSentAt?: string } | undefined;
      if (data?.lastSentAt && typeof data.lastSentAt === 'string') {
        lastSentAt = data.lastSentAt;
      }
    }

    const sinceMs = lastSentAt ? Date.parse(lastSentAt) : 0;
    const [allCorrections, allFeedback] = await Promise.all([
      listCorrectionsWithCloud(),
      listAppFeedback(100),
    ]);

    const newPendingCorrections: LyricCorrection[] = allCorrections.filter((c) => {
      if (c.status !== 'pending') return false;
      const ts = Date.parse(c.contributorRepliedAt || c.createdAt || '');
      return !sinceMs || (Number.isFinite(ts) && ts > sinceMs);
    });

    const newFeedback: AppFeedbackRecord[] = allFeedback.filter((f) => {
      if (f.status !== 'new') return false;
      const ts = Date.parse(f.createdAt || '');
      return !sinceMs || (Number.isFinite(ts) && ts > sinceMs);
    });

    if (newPendingCorrections.length === 0 && newFeedback.length === 0) {
      return NextResponse.json(
        {
          ok: true,
          sent: false,
          reason: 'nothing_new',
          pendingCorrections: 0,
          newFeedback: 0,
          sinceIso: lastSentAt,
        },
        { status: 200 },
      );
    }

    if (body.dryRun === true) {
      return NextResponse.json(
        {
          ok: true,
          sent: false,
          dryRun: true,
          pendingCorrections: newPendingCorrections.length,
          newFeedback: newFeedback.length,
          sinceIso: lastSentAt,
        },
        { status: 200 },
      );
    }

    const nowIso = new Date().toISOString();
    const dispatched = await dispatchAdminDigestEmail({
      corrections: newPendingCorrections,
      feedback: newFeedback,
      sinceIso: lastSentAt,
    });

    if (db) {
      await db
        .collection('adminMeta')
        .doc('emailDigest')
        .set(
          {
            lastSentAt: nowIso,
            lastPendingCount: newPendingCorrections.length,
            lastFeedbackCount: newFeedback.length,
            lastTransport: dispatched.transport,
          },
          { merge: true },
        );
    }

    return NextResponse.json(
      {
        ok: true,
        sent: true,
        pendingCorrections: newPendingCorrections.length,
        newFeedback: newFeedback.length,
        transport: dispatched.transport,
        sentAt: nowIso,
      },
      { status: 200 },
    );
  } catch (err) {
    logEvent('error', {
      route: '/api/cron/admin-digest POST',
      errCode: 'cron_admin_digest_failed',
      httpStatus: 500,
      message: err instanceof Error ? err.message : 'Admin digest cron failed',
    });
    return NextResponse.json({ error: 'Admin digest failed.' }, { status: 500 });
  }
}
