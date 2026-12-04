import { NextRequest, NextResponse } from 'next/server';
import type {
  CenterRequestedMix,
  CenterSessionShareAccess,
  CenterSessionStatus,
  CenterSessionType,
} from '@bhajami/shared';
import { resolveCenterRequestActor } from '@/lib/center-auth';
import {
  createCenterSession,
  handleCenterRouteError,
  listCenterSessions,
} from '@/lib/center-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ centerId: string }> },
) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;

    const { centerId } = await context.params;
    const data = await listCenterSessions(auth.actor, centerId);
    return NextResponse.json(data);
  } catch (err) {
    return handleCenterRouteError(err, 'GET /api/centers/[centerId]/sessions');
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ centerId: string }> },
) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;

    const { centerId } = await context.params;
    const body = (await request.json()) as {
      title?: string;
      sessionDate?: string;
      sessionType?: CenterSessionType;
      targetCount?: number;
      requestedMix?: CenterRequestedMix;
      occasion?: string | null;
      deityFocus?: string | null;
      guidelines?: string | null;
      shareAccess?: CenterSessionShareAccess;
      maxSlots?: number;
      maxSlotsPerSinger?: number;
      preventDuplicateBhajan?: boolean;
      publicGoogleFormUrl?: string | null;
      status?: CenterSessionStatus;
    };

    const result = await createCenterSession(auth.actor, centerId, body ?? {});
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleCenterRouteError(err, 'POST /api/centers/[centerId]/sessions');
  }
}
