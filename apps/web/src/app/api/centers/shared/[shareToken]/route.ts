import { NextRequest, NextResponse } from 'next/server';
import {
  resolveCenterRequestActor,
  resolveOptionalCenterRequestActor,
} from '@/lib/center-auth';
import {
  computeSharedSessionEtag,
  LIVE_SESSION_CACHE_CONTROL,
} from '@/lib/center-scale';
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
    const etag = computeSharedSessionEtag(data);
    const hasAuthHeader = Boolean(request.headers.get('authorization')?.trim());
    const cacheControl = hasAuthHeader ? 'private, no-store' : LIVE_SESSION_CACHE_CONTROL;

    const ifNoneMatch = request.headers.get('if-none-match')?.trim();
    if (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch.replace(/^W\//, '') === etag.replace(/^W\//, ''))) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control': cacheControl,
        },
      });
    }

    return NextResponse.json(data, {
      headers: {
        ETag: etag,
        'Cache-Control': cacheControl,
      },
    });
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
