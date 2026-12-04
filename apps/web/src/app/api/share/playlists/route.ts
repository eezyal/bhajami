import { NextRequest, NextResponse } from 'next/server';
import { resolveOptionalCenterRequestActor } from '@/lib/center-auth';
import { createSharedPlaylist, handleCenterRouteError } from '@/lib/center-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const optionalActor = await resolveOptionalCenterRequestActor(request);
    const body = (await request.json()) as { title?: string; items?: unknown[] };
    const data = await createSharedPlaylist(optionalActor, body ?? {});
    return NextResponse.json(data, { status: 201 });
  } catch (err) {
    return handleCenterRouteError(err, 'POST /api/share/playlists');
  }
}
