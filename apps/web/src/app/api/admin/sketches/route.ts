import { NextRequest, NextResponse } from 'next/server';
import { isValidCustomSketchId, isValidDevotionalSketchId } from '@bhajami/shared';
import { verifyAdminBearerToken } from '@/lib/firebase-admin';
import { hasCloudConfig } from '@/lib/firestore-rest';
import { logEvent } from '@/lib/logger';
import {
  deleteCustomSketch,
  isValidPngBuffer,
  listAllDevotionalSketches,
  saveCustomSketch,
  updateSketchDeityTagsBatch,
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
      builtinCount: sketches.filter((s) => s.source === 'builtin').length,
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

  const MAX_SKETCH_FILE_BYTES = 2 * 1024 * 1024;
  const MAX_SKETCH_REQUEST_BYTES = 5 * 1024 * 1024;

  try {
    const contentLength = Number(request.headers.get('content-length') || '0');
    if (Number.isFinite(contentLength) && contentLength > MAX_SKETCH_REQUEST_BYTES) {
      return NextResponse.json(
        { error: 'Sketch upload payload exceeds the 5 MB total request limit.' },
        { status: 413 },
      );
    }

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

    // Cap file size BEFORE calling arrayBuffer() so oversized uploads never allocate memory
    if (lightFile.size <= 0 || darkFile.size <= 0) {
      return NextResponse.json(
        { error: 'Light and dark sketch mask files cannot be empty.' },
        { status: 400 },
      );
    }
    if (lightFile.size > MAX_SKETCH_FILE_BYTES || darkFile.size > MAX_SKETCH_FILE_BYTES) {
      return NextResponse.json(
        { error: 'Converted masks must be valid PNG files under 2 MB each.' },
        { status: 413 },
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

export async function PATCH(request: NextRequest) {
  if (hasCloudConfig()) {
    const auth = await verifyAdminBearerToken(request.headers.get('authorization'));
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
    }
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Expected a JSON object payload.' }, { status: 400 });
  }

  const record = body as Record<string, unknown>;
  let rawUpdates: Record<string, unknown> | null = null;

  if (record.updates && typeof record.updates === 'object' && !Array.isArray(record.updates)) {
    rawUpdates = record.updates as Record<string, unknown>;
  } else if (typeof record.id === 'string' && 'deityTags' in record) {
    rawUpdates = { [record.id]: record.deityTags };
  }

  if (!rawUpdates) {
    return NextResponse.json(
      { error: 'Expected { updates: Record<string, string[]> } or { id, deityTags }.' },
      { status: 400 },
    );
  }

  const keys = Object.keys(rawUpdates);
  if (keys.length === 0 || keys.length > 500) {
    return NextResponse.json(
      { error: 'Updates batch must include between 1 and 500 portrait entries.' },
      { status: 400 },
    );
  }

  for (const key of keys) {
    const clean = key.trim();
    if (!isValidCustomSketchId(clean) && !isValidDevotionalSketchId(clean)) {
      return NextResponse.json({ error: `Invalid sketch id "${key}".` }, { status: 400 });
    }
  }

  try {
    const result = await updateSketchDeityTagsBatch(rawUpdates);
    return NextResponse.json({ ok: true, ...result }, { status: 200 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to update portrait deity tags.';
    logEvent('error', {
      route: '/api/admin/sketches',
      errCode: 'admin_sketches_patch_failed',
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
  if (!id || (!isValidCustomSketchId(id) && !isValidDevotionalSketchId(id))) {
    return NextResponse.json({ error: 'Invalid sketch id.' }, { status: 400 });
  }

  try {
    const result = await deleteCustomSketch(id);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to delete sketch.';
    const status = message.includes('Invalid sketch id') ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
