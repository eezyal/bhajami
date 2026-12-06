import { NextRequest, NextResponse } from 'next/server';
import { resolveCenterRequestActor } from '@/lib/center-auth';
import { createSharedPlaylist, handleCenterRouteError } from '@/lib/center-store';
import { readJsonBodyWithLimit, sharePlaylistLimiter } from '@/lib/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_SHARED_PLAYLIST_BODY_BYTES = 10 * 1024;

export async function POST(request: NextRequest) {
  try {
    const auth = await resolveCenterRequestActor(request);
    if (!auth.ok) return auth.response;

    const rate = sharePlaylistLimiter.checkAndRecord(`uid:${auth.actor.uid}`);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many shared playlists created recently. Please wait a few minutes.' },
        { status: 429, headers: { 'Retry-After': String(rate.retryAfterSec) } },
      );
    }

    const parsed = await readJsonBodyWithLimit<{ title?: string; items?: unknown[] }>(
      request,
      MAX_SHARED_PLAYLIST_BODY_BYTES,
    );
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    }

    const data = await createSharedPlaylist(auth.actor, parsed.data ?? {});
    return NextResponse.json(data, { status: 201 });
  } catch (err) {
    return handleCenterRouteError(err, 'POST /api/share/playlists');
  }
}
