import { NextRequest, NextResponse } from 'next/server';
import { resolveCenterRequestActor } from '@/lib/center-auth';
import {
  handleCenterRouteError,
  listCenterMembers,
  mutateCenterMembers,
  type MemberMutationPayload,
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
    const data = await listCenterMembers(auth.actor, centerId);
    return NextResponse.json(data);
  } catch (err) {
    return handleCenterRouteError(err, 'GET /api/centers/[centerId]/members');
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
    const body = (await request.json()) as MemberMutationPayload;
    const result = await mutateCenterMembers(auth.actor, centerId, body);
    return NextResponse.json(result);
  } catch (err) {
    return handleCenterRouteError(err, 'POST /api/centers/[centerId]/members');
  }
}
