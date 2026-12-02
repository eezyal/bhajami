import { NextRequest, NextResponse } from 'next/server';
import { resolveCenterRequestActor } from '@/lib/center-auth';
import {
  handleCenterRouteError,
  mutateSessionSignup,
  type SessionSignupPayload,
} from '@/lib/center-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ centerId: string; sessionId: string }> },
) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;

    const { centerId, sessionId } = await context.params;
    const body = (await request.json()) as SessionSignupPayload;
    const result = await mutateSessionSignup(auth.actor, centerId, sessionId, body);
    return NextResponse.json(result);
  } catch (err) {
    return handleCenterRouteError(
      err,
      'POST /api/centers/[centerId]/sessions/[sessionId]/signup',
    );
  }
}
