import { NextRequest, NextResponse } from 'next/server';
import { resolveCenterRequestActor } from '@/lib/center-auth';
import {
  handleCenterRouteError,
  respondToBhajanTeamInvite,
} from '@/lib/center-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;
    const body = (await request.json()) as {
      inviteId?: string;
      inviteCode?: string;
      action?: 'accept' | 'decline';
    };
    const res = await respondToBhajanTeamInvite(auth.actor, {
      inviteId: body?.inviteId,
      inviteCode: body?.inviteCode,
      action: body?.action === 'decline' ? 'decline' : 'accept',
    });
    return NextResponse.json(res);
  } catch (err) {
    return handleCenterRouteError(err, 'POST /api/centers/invites/respond');
  }
}
