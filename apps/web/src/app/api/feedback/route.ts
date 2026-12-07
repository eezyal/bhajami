import { NextRequest, NextResponse } from 'next/server';
import {
  verifyAdminBearerToken,
  verifyFirebaseAppCheckToken,
  verifyUserBearerToken,
} from '@/lib/firebase-admin';
import { hasCloudConfig } from '@/lib/firestore-rest';
import {
  buildAppFeedbackRecord,
  isValidFeedbackStatus,
  listAppFeedback,
  saveAppFeedback,
} from '@/lib/feedback-store';
import { logEvent } from '@/lib/logger';
import {
  extractClientIp,
  feedbackLimiter,
  readJsonBodyWithLimit,
  verifyTurnstileToken,
} from '@/lib/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_FEEDBACK_BODY_BYTES = 24 * 1024; // 24 KB hard cap (message + <=16 KB ring buffer)

export async function GET(request: NextRequest) {
  if (hasCloudConfig()) {
    const auth = await verifyAdminBearerToken(request.headers.get('authorization'));
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
    }
  }
  const rawStatus = request.nextUrl.searchParams.get('status')?.trim().toLowerCase();
  const statusFilter = isValidFeedbackStatus(rawStatus) ? rawStatus : null;
  const items = await listAppFeedback(200, statusFilter);
  return NextResponse.json({ feedback: items });
}

export async function POST(request: NextRequest) {
  try {
    const clientIp = extractClientIp(request);
    const rate = feedbackLimiter.checkAndRecord(`ip:${clientIp}`);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many feedback reports sent recently. Please wait and try again.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } },
      );
    }

    const parsed = await readJsonBodyWithLimit<{
      category?: unknown;
      message?: unknown;
      platform?: unknown;
      appVersion?: unknown;
      viewport?: unknown;
      theme?: unknown;
      route?: unknown;
      activityLog?: unknown;
      turnstileToken?: string | null;
    }>(request, MAX_FEEDBACK_BODY_BYTES);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    }

    const appCheckHeader = request.headers.get('x-firebase-appcheck');
    const authHeader = request.headers.get('authorization');
    const rawPlatform =
      typeof parsed.data.platform === 'string' ? parsed.data.platform.trim().toLowerCase() : '';
    const isNativeMobile = rawPlatform === 'ios' || rawPlatform === 'android';

    let humanVerified = false;
    if (appCheckHeader && appCheckHeader.trim()) {
      const appCheck = await verifyFirebaseAppCheckToken(appCheckHeader);
      if (!appCheck.ok) {
        return NextResponse.json(
          { error: appCheck.error, code: appCheck.code },
          { status: 403 },
        );
      }
      humanVerified = !appCheck.skipped;
    }

    if (!humanVerified && isNativeMobile && authHeader && hasCloudConfig()) {
      const userAuth = await verifyUserBearerToken(authHeader);
      if (userAuth.ok) {
        humanVerified = true;
      }
    }

    if (!humanVerified) {
      const turnstile = await verifyTurnstileToken({
        token: parsed.data.turnstileToken,
        remoteIp: clientIp,
      });
      if (!turnstile.ok) {
        return NextResponse.json(
          { error: turnstile.error || 'Human verification failed.', code: 'turnstile_failed' },
          { status: 403 },
        );
      }
    }

    const built = buildAppFeedbackRecord(parsed.data);
    if (!built.ok) {
      return NextResponse.json({ error: built.error }, { status: 400 });
    }

    await saveAppFeedback(built.record);

    return NextResponse.json(
      {
        ok: true,
        id: built.record.id,
        category: built.record.category,
        eventCount: built.record.activityLog?.events.length ?? 0,
      },
      { status: 201 },
    );
  } catch (err) {
    logEvent('error', {
      route: '/api/feedback POST',
      errCode: 'feedback_submit_failed',
      httpStatus: 500,
      message: err instanceof Error ? err.message : 'Unable to save feedback',
    });
    return NextResponse.json(
      { error: 'Unable to submit feedback right now. Please try again.' },
      { status: 500 },
    );
  }
}
