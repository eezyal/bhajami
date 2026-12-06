import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getCatalogMetaSnapshot } from '@/lib/catalog-store';
import { listAllDevotionalSketches } from '@/lib/sketch-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Lightweight CDN-cacheable catalog metadata endpoint (`~1 KB` JSON).
 * Replaces boot-time client Firestore `catalogMeta/latest` reads so 100k+ devotees
 * coalesce onto Cloud CDN (`s-maxage=60, stale-while-revalidate=300`).
 */
export async function GET(request: NextRequest) {
  const [meta, sketches] = await Promise.all([
    getCatalogMetaSnapshot(),
    listAllDevotionalSketches().catch(() => []),
  ]);

  const sketchHash = crypto
    .createHash('sha256')
    .update(sketches.map((s) => `${s.id}:${s.lightUrl}`).join('|'))
    .digest('hex')
    .slice(0, 10);

  const payload = {
    ...meta,
    sketchRevision: sketchHash,
  };

  const etag = `W/"meta-v${payload.version}-${payload.indexHash.slice(0, 10)}-${sketchHash}"`;
  const headers = {
    ETag: etag,
    'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=300',
  };

  if (request.headers.get('if-none-match') === etag) {
    return new NextResponse(null, { status: 304, headers });
  }

  return NextResponse.json(payload, { status: 200, headers });
}
