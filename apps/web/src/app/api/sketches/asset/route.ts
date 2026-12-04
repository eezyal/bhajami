import { NextRequest, NextResponse } from 'next/server';
import { isValidCustomSketchId, isValidDevotionalSketchId } from '@bhajami/shared';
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
