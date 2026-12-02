import { NextRequest, NextResponse } from 'next/server';
import { resolveCenterRequestActor } from '@/lib/center-auth';
import {
  getCenterSession,
  handleCenterRouteError,
  patchCenterSession,
  type PatchSessionPayload,
} from '@/lib/center-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ centerId: string; sessionId: string }> },
) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;

    const { centerId, sessionId } = await context.params;
    const result = await getCenterSession(auth.actor, centerId, sessionId);
    return NextResponse.json(result);
  } catch (err) {
    return handleCenterRouteError(err, 'GET /api/centers/[centerId]/sessions/[sessionId]');
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ centerId: string; sessionId: string }> },
) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;

    const { centerId, sessionId } = await context.params;
    const body = (await request.json()) as PatchSessionPayload;
    const result = await patchCenterSession(auth.actor, centerId, sessionId, body ?? {});
    return NextResponse.json(result);
  } catch (err) {
    return handleCenterRouteError(err, 'PATCH /api/centers/[centerId]/sessions/[sessionId]');
  }
}
