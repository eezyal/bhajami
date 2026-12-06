import { NextRequest, NextResponse } from 'next/server';
import { getBhajanDetail, getCatalogMetaSnapshot } from '@/lib/catalog-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const bhajan = await getBhajanDetail(id);
  if (!bhajan) {
    return NextResponse.json({ error: 'Bhajan not found.' }, { status: 404 });
  }

  const rawV =
    request?.nextUrl?.searchParams.get('v') ??
    (request?.url ? new URL(request.url).searchParams.get('v') : null) ??
    '';
  const requestedV = Number(rawV);
  let isImmutableVersion = false;
  if (Number.isInteger(requestedV) && requestedV > 0) {
    const meta = await getCatalogMetaSnapshot().catch(() => null);
    if (meta && meta.version === requestedV) {
      isImmutableVersion = true;
    }
  }

  return NextResponse.json(
    { bhajan },
    {
      status: 200,
      headers: {
        'Cache-Control': isImmutableVersion
          ? 'public, max-age=31536000, s-maxage=31536000, immutable'
          : 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
      },
    },
  );
}
