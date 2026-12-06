import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { BUILTIN_DEVOTIONAL_SKETCHES } from '@bhajami/shared';
import { listAllDevotionalSketches } from '@/lib/sketch-store';
import { logEvent } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const sketches = await listAllDevotionalSketches();
    const builtinCount = sketches.filter((s) => s.source === 'builtin').length;
    const customCount = sketches.filter((s) => s.source === 'custom').length;
    const revision = crypto
      .createHash('sha256')
      .update(sketches.map((s) => `${s.id}:${s.lightUrl}`).join('|'))
      .digest('hex')
      .slice(0, 10);
    const requestedV =
      (
        request?.nextUrl?.searchParams.get('v') ??
        (request?.url ? new URL(request.url).searchParams.get('v') : null) ??
        ''
      ).trim();
    const isImmutableVersion = Boolean(requestedV && requestedV === revision);
    const etag = `W/"sketches-${revision}"`;
    const headers = {
      ETag: etag,
      'Cache-Control': isImmutableVersion
        ? 'public, max-age=31536000, s-maxage=31536000, immutable'
        : 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
    };

    if (request?.headers.get('if-none-match') === etag) {
      return new NextResponse(null, { status: 304, headers });
    }

    return NextResponse.json(
      {
        revision,
        total: sketches.length,
        builtinCount,
        customCount,
        sketches,
      },
      { headers },
    );
  } catch (err) {
    logEvent('error', {
      route: '/api/sketches',
      errCode: 'list_sketches_failed',
      message: err instanceof Error ? err.message : 'Unable to list sketches',
    });
    return NextResponse.json(
      {
        total: BUILTIN_DEVOTIONAL_SKETCHES.length,
        builtinCount: BUILTIN_DEVOTIONAL_SKETCHES.length,
        customCount: 0,
        sketches: BUILTIN_DEVOTIONAL_SKETCHES,
      },
      { status: 200 },
    );
  }
}
