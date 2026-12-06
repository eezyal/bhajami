import { NextRequest, NextResponse } from 'next/server';
import type { CenterSlotCoordinationStatus } from '@bhajami/shared';
import { resolveCenterRequestActor } from '@/lib/center-auth';
import {
  getSlotThread,
  handleCenterRouteError,
  postSlotMessage,
} from '@/lib/center-store';
import { slotEmailPingLimiter } from '@/lib/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ centerId: string; sessionId: string; slotId: string }> },
) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;
    const { centerId, sessionId, slotId } = await context.params;
    const data = await getSlotThread(auth.actor, centerId, sessionId, slotId);
    return NextResponse.json(data);
  } catch (err) {
    return handleCenterRouteError(
      err,
      'GET /api/centers/[centerId]/sessions/[sessionId]/slots/[slotId]/thread',
    );
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ centerId: string; sessionId: string; slotId: string }> },
) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;
    const { centerId, sessionId, slotId } = await context.params;
    const body = (await request.json()) as {
      body?: string;
      suggestedPitchRaw?: string | null;
      suggestedBhajanTitle?: string | null;
      coordinationStatus?: CenterSlotCoordinationStatus;
      sendEmailPing?: boolean;
    };
    if (body?.sendEmailPing) {
      const rate = slotEmailPingLimiter.checkAndRecord(`uid:${auth.actor.uid}`);
      if (!rate.allowed) {
        return NextResponse.json(
          { error: 'Too many email notifications sent recently. Please wait a few minutes.' },
          { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } },
        );
      }
    }
    const data = await postSlotMessage(auth.actor, centerId, sessionId, slotId, body ?? {});
    return NextResponse.json(data, { status: 201 });
  } catch (err) {
    return handleCenterRouteError(
      err,
      'POST /api/centers/[centerId]/sessions/[sessionId]/slots/[slotId]/thread',
    );
  }
}
