import { NextRequest, NextResponse } from 'next/server';
import { resolveCenterRequestActor } from '@/lib/center-auth';
import {
  handleCenterRouteError,
  reviewCenterRegistrationRequest,
} from '@/lib/center-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ requestId: string }> },
) {
  try {
    const auth = await resolveCenterRequestActor(request, { requireAdmin: true });
    if (!auth.ok) return auth.response;

    const { requestId } = await context.params;
    const body = (await request.json()) as {
      action?: 'approve' | 'reject';
      reviewNote?: string;
    };
    const action = body?.action === 'reject' ? 'reject' : 'approve';
    const res = await reviewCenterRegistrationRequest(auth.actor, requestId, {
      action,
      reviewNote: body?.reviewNote,
    });
    return NextResponse.json(res);
  } catch (err) {
    return handleCenterRouteError(err, 'PATCH /api/centers/requests/[requestId]');
  }
}
