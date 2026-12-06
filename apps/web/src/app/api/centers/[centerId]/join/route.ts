import { NextRequest, NextResponse } from 'next/server';
import { resolveCenterRequestActor } from '@/lib/center-auth';
import { handleCenterRouteError, joinOrLeaveCenter } from '@/lib/center-store';
import { centerJoinLimiter, extractClientIp } from '@/lib/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ centerId: string }> },
) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;

    const { centerId } = await context.params;
    const ip = extractClientIp(request);
    const rate = centerJoinLimiter.checkAndRecord(`${auth.actor.uid}:${centerId}:${ip}`);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many center join attempts. Please wait before trying another invite code.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } },
      );
    }

    const body = (await request.json()) as {
      action?: 'join' | 'leave';
      inviteCode?: string;
      displayLabel?: string;
      preferredVoice?: 'gents' | 'ladies';
    };

    const result = await joinOrLeaveCenter(auth.actor, centerId, body ?? {});
    return NextResponse.json(result);
  } catch (err) {
    return handleCenterRouteError(err, 'POST /api/centers/[centerId]/join');
  }
}
