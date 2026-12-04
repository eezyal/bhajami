import { NextRequest, NextResponse } from 'next/server';
import { getSharedPlaylist, handleCenterRouteError } from '@/lib/center-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ shareId: string }> },
) {
  try {
    const { shareId } = await context.params;
    const data = await getSharedPlaylist(shareId);
    return NextResponse.json(data);
  } catch (err) {
    return handleCenterRouteError(err, 'GET /api/share/playlists/[shareId]');
  }
}
