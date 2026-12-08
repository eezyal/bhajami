import { NextRequest, NextResponse } from 'next/server';
import {
  extractClientIp,
  readJsonBodyWithLimit,
  visitPingLimiter,
} from '@/lib/request-security';
import { isValidVisitorId, recordFirstPartyVisit } from '@/lib/visitor-metrics';
import { logEvent } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Records an anonymous once-per-UTC-day first-party visit ping for Admin Metrics. */
export async function POST(request: NextRequest) {
  const clientIp = extractClientIp(request);
  const rate = visitPingLimiter.checkAndRecord(clientIp);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Too many visit pings; please try again later.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(rate.retryAfterSec),
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  const parsed = await readJsonBodyWithLimit<{
    visitorId?: unknown;
    platform?: unknown;
    script?: unknown;
  }>(request, 2048);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: parsed.status });
  }

  if (!isValidVisitorId(parsed.data?.visitorId)) {
    return NextResponse.json({ error: 'Invalid visitorId' }, { status: 400 });
  }

  try {
    const result = await recordFirstPartyVisit({
      visitorId: parsed.data.visitorId,
      platform: parsed.data.platform,
      script: parsed.data.script,
    });
    return NextResponse.json(
      {
        ok: true,
        counted: result.counted,
        isNewVisitor: result.isNewVisitor,
      },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
      },
    );
  } catch (err) {
    logEvent('warn', {
      route: '/api/metrics/visit POST',
      errCode: 'visit_ping_failed',
      message: err instanceof Error ? err.message : 'Unable to record first-party visit',
    });
    return NextResponse.json(
      { error: 'Unable to record visit ping right now.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
