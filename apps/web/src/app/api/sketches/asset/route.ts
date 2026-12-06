import { NextRequest, NextResponse } from 'next/server';
import { isValidCustomSketchId, isValidDevotionalSketchId } from '@bhajami/shared';
import { getR2PublicUrl, headR2Object, isR2Configured } from '@/lib/r2-client';
import { readSketchMaskPng } from '@/lib/sketch-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id')?.trim() ?? '';
  const rawVariant = searchParams.get('variant')?.trim().toLowerCase() ?? 'light';
  const variant = rawVariant === 'dark' ? 'dark' : rawVariant === 'light' ? 'light' : null;

  if (!id || (!isValidDevotionalSketchId(id) && !isValidCustomSketchId(id)) || !variant) {
    return NextResponse.json({ error: 'Invalid sketch asset parameters.' }, { status: 400 });
  }

  // Zero-egress redirect to Cloudflare R2 CDN when custom sketch exists in R2
  if (isR2Configured() && isValidCustomSketchId(id)) {
    const fileName = variant === 'dark' ? `mask-dark-${id}.png` : `mask-${id}.png`;
    const key = `sketches/${fileName}`;
    const cdnUrl = getR2PublicUrl(key);
    if (cdnUrl) {
      const head = await headR2Object(key).catch(() => ({ exists: false, status: 0, contentLength: 0 }));
      if (head.exists) {
        return new NextResponse(null, {
          status: 302,
          headers: {
            Location: cdnUrl,
            'Cache-Control': 'public, max-age=3600, s-maxage=86400',
          },
        });
      }
    }
  }

  const buf = await readSketchMaskPng(id, variant);
  if (!buf) {
    return NextResponse.json({ error: 'Sketch asset not found.' }, { status: 404 });
  }

  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      'Content-Type': 'image/png',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
