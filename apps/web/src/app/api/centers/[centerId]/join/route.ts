import { NextRequest, NextResponse } from 'next/server';
import { resolveCenterRequestActor } from '@/lib/center-auth';
import { handleCenterRouteError, joinOrLeaveCenter } from '@/lib/center-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ centerId: string }> },
) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;

    const { centerId } = await context.params;
    const body = (await request.json()) as {
      action?: 'join' | 'leave';
      inviteCode?: string;
      displayLabel?: string;
      preferredVoice?: 'gents' | 'ladies';
    };

    const result = await joinOrLeaveCenter(auth.actor, centerId, body ?? {});
    return NextResponse.json(result);
  } catch (err) {
    return handleCenterRouteError(err, 'POST /api/centers/[centerId]/join');
  }
}
