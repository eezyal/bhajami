import { NextResponse } from 'next/server';
import { BUILTIN_DEVOTIONAL_SKETCHES } from '@bhajami/shared';
import { listAllDevotionalSketches } from '@/lib/sketch-store';
import { logEvent } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const sketches = await listAllDevotionalSketches();
    const builtinCount = sketches.filter((s) => s.source === 'builtin').length;
    const customCount = sketches.filter((s) => s.source === 'custom').length;
    return NextResponse.json(
      {
        total: sketches.length,
        builtinCount,
        customCount,
        sketches,
      },
      {
        headers: {
          'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
        },
      },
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
