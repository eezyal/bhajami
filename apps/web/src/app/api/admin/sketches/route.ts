import { NextRequest, NextResponse } from 'next/server';
import { BUILTIN_DEVOTIONAL_SKETCHES } from '@bhajami/shared';
import { verifyAdminBearerToken } from '@/lib/firebase-admin';
import { hasCloudConfig } from '@/lib/firestore-rest';
import { logEvent } from '@/lib/logger';
import {
  deleteCustomSketch,
  isValidPngBuffer,
  listAllDevotionalSketches,
  saveCustomSketch,
} from '@/lib/sketch-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  if (hasCloudConfig()) {
    const auth = await verifyAdminBearerToken(request.headers.get('authorization'));
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
    }
  }

  try {
    const sketches = await listAllDevotionalSketches();
    return NextResponse.json({
      total: sketches.length,
      builtinCount: BUILTIN_DEVOTIONAL_SKETCHES.length,
      customCount: sketches.filter((s) => s.source === 'custom').length,
      sketches,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to load admin sketch library.';
    logEvent('error', {
      route: '/api/admin/sketches',
      errCode: 'admin_sketches_get_failed',
      message,
    });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  if (hasCloudConfig()) {
    const auth = await verifyAdminBearerToken(request.headers.get('authorization'));
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
    }
  }

  try {
    const formData = await request.formData();
    const rawLabel = formData.get('label');
    const lightFile = formData.get('lightMask');
    const darkFile = formData.get('darkMask');

    if (!(lightFile instanceof File) || !(darkFile instanceof File)) {
      return NextResponse.json(
        { error: 'Both lightMask and darkMask PNG files are required.' },
        { status: 400 },
      );
    }

    const label = typeof rawLabel === 'string' && rawLabel.trim() ? rawLabel.trim() : lightFile.name;
    const [lightBuf, darkBuf] = await Promise.all([
      Buffer.from(await lightFile.arrayBuffer()),
      Buffer.from(await darkFile.arrayBuffer()),
    ]);

    if (!isValidPngBuffer(lightBuf) || !isValidPngBuffer(darkBuf)) {
      return NextResponse.json(
        { error: 'Converted masks must be valid PNG files under 2 MB each.' },
        { status: 400 },
      );
    }

    const result = await saveCustomSketch({
      label,
      lightMaskPng: lightBuf,
      darkMaskPng: darkBuf,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to save custom sketch.';
    logEvent('error', {
      route: '/api/admin/sketches',
      errCode: 'admin_sketches_post_failed',
      message,
    });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  if (hasCloudConfig()) {
    const auth = await verifyAdminBearerToken(request.headers.get('authorization'));
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
    }
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id')?.trim() ?? '';
  if (!id) {
    return NextResponse.json({ error: 'Missing sketch id.' }, { status: 400 });
  }

  try {
    const result = await deleteCustomSketch(id);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to delete sketch.';
    const status = message.includes('Only custom uploaded sketches') ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
