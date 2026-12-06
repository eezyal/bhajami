import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  AUDIO_MIME_BY_EXT,
  createQuarantinedSignedPutUrl,
  MAX_SIGNED_PUT_AUDIO_BYTES,
  MIN_AUDIO_UPLOAD_BYTES,
  resolveAudioExtension,
  sanitizeAudioBaseName,
} from '@/lib/audio-quarantine';
import { verifyUserBearerToken } from '@/lib/firebase-admin';
import { hasCloudConfig } from '@/lib/firestore-rest';
import { logEvent } from '@/lib/logger';
import {
  anonUploadLimiter,
  extractClientIp,
  readJsonBodyWithLimit,
  uidUploadLimiter,
  verifyTurnstileToken,
} from '@/lib/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Issues a GCS V4 Signed `PUT` URL directly into `pending-audio/` so Web & Mobile `0.2.0+`
 * clients upload audio directly to storage with **0 MB Cloud Run RAM usage**.
 * Returns `{ mode: 'proxy' }` in local/E2E mode where no cloud storage bucket is configured.
 */
export async function POST(request: NextRequest) {
  try {
    const authHeader = request.headers.get('authorization');
    const universalHeader = request.headers.get('x-bhajami-universal-sairam') === '1';
    const clientIp = extractClientIp(request);

    const parsed = await readJsonBodyWithLimit<{
      fileName?: string;
      mimeType?: string;
      sizeBytes?: number;
      turnstileToken?: string | null;
    }>(request, 8 * 1024);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: parsed.status });
    }

    if (hasCloudConfig()) {
      if (authHeader) {
        const auth = await verifyUserBearerToken(authHeader);
        if (!auth.ok) {
          return NextResponse.json({ error: auth.error, code: auth.code }, { status: auth.status });
        }
        const uidRate = uidUploadLimiter.checkAndRecord(`uid:${auth.user.uid}`);
        if (!uidRate.allowed) {
          return NextResponse.json(
            { error: 'Too many audio uploads from your account recently. Please try again shortly.' },
            { status: 429, headers: { 'Retry-After': String(uidRate.retryAfterSec) } },
          );
        }
      } else if (universalHeader) {
        const ipRate = anonUploadLimiter.checkAndRecord(`ip:${clientIp}`);
        if (!ipRate.allowed) {
          return NextResponse.json(
            { error: 'Too many audio uploads from this device. Please sign in or try again later.' },
            { status: 429, headers: { 'Retry-After': String(ipRate.retryAfterSec) } },
          );
        }
        const turnstile = await verifyTurnstileToken({
          token: parsed.data.turnstileToken,
          remoteIp: clientIp,
        });
        if (!turnstile.ok) {
          return NextResponse.json(
            { error: turnstile.error || 'Human verification failed.', code: 'turnstile_failed' },
            { status: 403 },
          );
        }
      } else {
        return NextResponse.json(
          { error: 'Authentication or Universal Sairam session header required.', code: 'auth_missing' },
          { status: 401 },
        );
      }
    }

    const rawName = typeof parsed.data.fileName === 'string' ? parsed.data.fileName.trim() : '';
    const rawMime = typeof parsed.data.mimeType === 'string' ? parsed.data.mimeType.trim() : '';
    const sizeBytes = Number(parsed.data.sizeBytes ?? 0);

    if (!rawName) {
      return NextResponse.json({ error: 'fileName is required.' }, { status: 400 });
    }
    if (!Number.isFinite(sizeBytes) || sizeBytes < MIN_AUDIO_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: 'Audio file must be at least 1 KB.' },
        { status: 400 },
      );
    }
    if (sizeBytes > MAX_SIGNED_PUT_AUDIO_BYTES) {
      return NextResponse.json(
        { error: 'Audio recording exceeds the 15 MB upload limit.' },
        { status: 413 },
      );
    }

    const ext = resolveAudioExtension(rawName, rawMime);
    if (!ext) {
      return NextResponse.json(
        {
          error:
            'Unsupported audio format. Please upload .mp3, .m4a, .mp4, .aac, .wav, .ogg, .opus, or .webm.',
        },
        { status: 400 },
      );
    }

    const mimeType = AUDIO_MIME_BY_EXT[ext] ?? (rawMime || 'audio/mpeg');
    const safeStem = sanitizeAudioBaseName(rawName);
    const uniqueId = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const storedFileName = `${safeStem}-${uniqueId}${ext}`;

    const signed = await createQuarantinedSignedPutUrl({
      fileName: storedFileName,
      mimeType,
      originalName: rawName,
    });

    if (!signed) {
      return NextResponse.json(
        {
          mode: 'proxy',
          fileName: storedFileName,
          mimeType,
        },
        { status: 200 },
      );
    }

    return NextResponse.json(
      {
        mode: 'signed_put',
        fileName: storedFileName,
        mimeType,
        uploadUrl: signed.uploadUrl,
        objectPath: signed.objectPath,
        requiredHeaders: signed.requiredHeaders,
        expiresAt: signed.expiresAt,
        previewUrl: `/api/uploaded-audio?file=${encodeURIComponent(storedFileName)}&pending=1`,
      },
      { status: 200 },
    );
  } catch (err) {
    logEvent('error', {
      route: '/api/uploaded-audio/sign POST',
      errCode: 'signed_put_failed',
      httpStatus: 500,
      message: err instanceof Error ? err.message : 'Unable to sign audio upload URL',
    });
    return NextResponse.json(
      { error: 'Unable to prepare audio upload right now. Please try again.' },
      { status: 500 },
    );
  }
}
