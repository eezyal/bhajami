import { NextRequest, NextResponse } from 'next/server';
import { resolveCenterRequestActor } from '@/lib/center-auth';
import {
  handleCenterRouteError,
  submitSlotLyricsToCatalog,
} from '@/lib/center-store';
import { extractBearerToken } from '@/lib/firebase-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ centerId: string; sessionId: string; slotId: string }> },
) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;
    const { centerId, sessionId, slotId } = await context.params;
    const idToken = extractBearerToken(request.headers.get('authorization'));
    const data = await submitSlotLyricsToCatalog(auth.actor, centerId, sessionId, slotId, idToken);
    return NextResponse.json(data, { status: 201 });
  } catch (err) {
    return handleCenterRouteError(
      err,
      'POST /api/centers/[centerId]/sessions/[sessionId]/slots/[slotId]/submit-to-catalog',
    );
  }
}
