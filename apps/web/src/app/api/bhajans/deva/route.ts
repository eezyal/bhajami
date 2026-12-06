import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDevanagariPack } from '@/lib/catalog-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Tier-A2 lazy Devanagari pack (`bhajanId -> curated Devanagari lines`).
 * Fetched ONLY when a devotee switches away from Roman script; powers instant client-side
 * conversion across all 9 Indic scripts (Devanagari, Telugu, Tamil, Kannada, Malayalam,
 * Gujarati, Punjabi, Bengali, Assamese) with immutable 1-year CDN caching when `?v=<version>` matches.
 */
export async function GET(request: NextRequest) {
  const pack = await getDevanagariPack();
  const rawV =
    request?.nextUrl?.searchParams.get('v') ??
    (request?.url ? new URL(request.url).searchParams.get('v') : null) ??
    '';
  const requestedV = Number(rawV);
  const isImmutableVersion =
    Number.isInteger(requestedV) && requestedV > 0 && requestedV === pack.version;

  const entryCount = Object.keys(pack.entries).length;
  const hash = crypto
    .createHash('sha256')
    .update(`${pack.version}|${pack.generatedAt}|${entryCount}`)
    .digest('hex')
    .slice(0, 12);
  const etag = `W/"deva-v${pack.version}-${hash}"`;

  const headers = {
    ETag: etag,
    'Cache-Control': isImmutableVersion
      ? 'public, max-age=31536000, s-maxage=31536000, immutable'
      : 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
  };

  if (request.headers.get('if-none-match') === etag) {
    return new NextResponse(null, { status: 304, headers });
  }

  return NextResponse.json(pack, { status: 200, headers });
}
