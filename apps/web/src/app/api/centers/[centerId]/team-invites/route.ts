import { NextRequest, NextResponse } from 'next/server';
import { resolveCenterRequestActor } from '@/lib/center-auth';
import {
  createBhajanTeamInvite,
  handleCenterRouteError,
  listCenterTeamInvites,
  revokeCenterTeamInvite,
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
    const data = await listCenterTeamInvites(auth.actor, centerId);
    return NextResponse.json(data);
  } catch (err) {
    return handleCenterRouteError(err, 'GET /api/centers/[centerId]/team-invites');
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
    const body = (await request.json()) as { targetEmail?: string; targetUid?: string };
    const data = await createBhajanTeamInvite(auth.actor, centerId, body ?? {});
    return NextResponse.json(data, { status: 201 });
  } catch (err) {
    return handleCenterRouteError(err, 'POST /api/centers/[centerId]/team-invites');
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ centerId: string }> },
) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;
    const { centerId } = await context.params;
    const inviteId = request.nextUrl.searchParams.get('inviteId') || '';
    const data = await revokeCenterTeamInvite(auth.actor, centerId, inviteId);
    return NextResponse.json(data);
  } catch (err) {
    return handleCenterRouteError(err, 'DELETE /api/centers/[centerId]/team-invites');
  }
}
