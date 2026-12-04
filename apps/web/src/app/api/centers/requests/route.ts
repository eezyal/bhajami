import { NextRequest, NextResponse } from 'next/server';
import type { CenterJoinMode } from '@bhajami/shared';
import { resolveCenterRequestActor } from '@/lib/center-auth';
import {
  handleCenterRouteError,
  listCenterRegistrationRequests,
  submitCenterRegistrationRequest,
} from '@/lib/center-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;
    const data = await listCenterRegistrationRequests(auth.actor);
    return NextResponse.json(data);
  } catch (err) {
    return handleCenterRouteError(err, 'GET /api/centers/requests');
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;
    const body = (await request.json()) as {
      requesterName?: string;
      centerName?: string;
      address?: string;
      city?: string;
      region?: string | null;
      country?: string | null;
      phoneNumber?: string;
      notes?: string | null;
      joinMode?: CenterJoinMode;
    };
    const res = await submitCenterRegistrationRequest(auth.actor, body ?? {});
    return NextResponse.json(res, { status: 201 });
  } catch (err) {
    return handleCenterRouteError(err, 'POST /api/centers/requests');
  }
}
