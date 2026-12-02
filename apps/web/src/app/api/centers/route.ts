import { NextRequest, NextResponse } from 'next/server';
import type { CenterJoinMode } from '@bhajami/shared';
import { resolveCenterRequestActor } from '@/lib/center-auth';
import { createCenter, handleCenterRouteError, listCentersForUser } from '@/lib/center-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;
    const data = await listCentersForUser(auth.actor);
    return NextResponse.json(data);
  } catch (err) {
    return handleCenterRouteError(err, 'GET /api/centers');
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await resolveCenterRequestActor(request, { requireAdmin: true });
    if (!auth.ok) return auth.response;

    const body = (await request.json()) as {
      name?: string;
      city?: string;
      region?: string | null;
      country?: string | null;
      joinMode?: CenterJoinMode;
      creatorDisplayLabel?: string;
    };

    const result = await createCenter(auth.actor, body ?? {});
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleCenterRouteError(err, 'POST /api/centers');
  }
}
