import { NextRequest, NextResponse } from 'next/server';
import {
  resolveCenterRequestActor,
  resolveOptionalCenterRequestActor,
} from '@/lib/center-auth';
import {
  getSharedCenterSession,
  handleCenterRouteError,
  postSharedSessionComment,
} from '@/lib/center-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ shareToken: string }> },
) {
  try {
    const optionalActor = await resolveOptionalCenterRequestActor(request);
    const { shareToken } = await context.params;
    const data = await getSharedCenterSession(shareToken, optionalActor);
    return NextResponse.json(data);
  } catch (err) {
    return handleCenterRouteError(err, 'GET /api/centers/shared/[shareToken]');
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ shareToken: string }> },
) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;
    const { shareToken } = await context.params;
    const body = (await request.json()) as { body?: string };
    const data = await postSharedSessionComment(auth.actor, shareToken, body?.body || '');
    return NextResponse.json(data, { status: 201 });
  } catch (err) {
    return handleCenterRouteError(err, 'POST /api/centers/shared/[shareToken]');
  }
}
