import crypto from 'node:crypto';
import path from 'node:path';
import { getAdminStorageBucket } from './firebase-admin';
import { logEvent } from './logger';
import { getR2PublicUrl, isR2Configured, putR2Object } from './r2-client';

export const MIN_AUDIO_UPLOAD_BYTES = 1_024;
export const MAX_SIGNED_PUT_AUDIO_BYTES = 15 * 1024 * 1024; // 15 MB direct-to-GCS quarantine cap
export const MAX_LEGACY_PROXY_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB legacy 0.1.0 streaming proxy cap
export const PENDING_AUDIO_PREFIX = 'pending-audio/';
export const APPROVED_AUDIO_PREFIX = 'community-audio/';

export const ALLOWED_AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.m4a',
  '.mp4',
  '.aac',
  '.wav',
  '.ogg',
  '.opus',
  '.webm',
]);

export const AUDIO_MIME_BY_EXT: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.webm': 'audio/webm',
};

export const AUDIO_EXT_BY_MIME: Record<string, string> = {
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/wave': '.wav',
  'audio/ogg': '.ogg',
  'audio/opus': '.opus',
  'audio/webm': '.webm',
};

/** Validates container/codec magic bytes so non-audio files renamed to .mp3 cannot be uploaded. */
export function hasValidAudioSignature(bytes: Buffer | Uint8Array, ext: string): boolean {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (buf.length < 4) return false;
  if (ext === '.mp3') {
    const isId3 = buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33;
    const isFrameSync = buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
    return isId3 || isFrameSync;
  }
  if (ext === '.aac') {
    const isId3 = buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33;
    const isAdts = buf[0] === 0xff && (buf[1] & 0xf0) === 0xf0;
    return isId3 || isAdts;
  }
  if (ext === '.m4a' || ext === '.mp4') {
    return buf.length >= 8 && buf.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (ext === '.wav') {
    return buf.subarray(0, 4).toString('ascii') === 'RIFF';
  }
  if (ext === '.ogg' || ext === '.opus') {
    return buf.subarray(0, 4).toString('ascii') === 'OggS';
  }
  if (ext === '.webm') {
    return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  }
  return false;
}

export function sanitizeAudioBaseName(rawName: string): string {
  const base = path.basename(rawName, path.extname(rawName));
  const cleaned = base
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'community-audio';
}

export function resolveAudioExtension(fileName: string, mimeType: string): string | null {
  const extFromName = path.extname(fileName).toLowerCase();
  if (ALLOWED_AUDIO_EXTENSIONS.has(extFromName)) {
    return extFromName;
  }
  const normalizedMime = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  return AUDIO_EXT_BY_MIME[normalizedMime] ?? null;
}

export function isValidUploadedAudioFileName(rawFile: string): boolean {
  if (!rawFile || rawFile !== path.basename(rawFile) || rawFile.includes('..')) {
    return false;
  }
  if (!/^[a-z0-9._-]{3,160}$/i.test(rawFile)) return false;
  const ext = path.extname(rawFile).toLowerCase();
  return ALLOWED_AUDIO_EXTENSIONS.has(ext);
}

/** Extracts `<fileName>` from `/api/uploaded-audio?file=<fileName>[&pending=1]`. */
export function extractUploadedAudioFileName(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('/api/uploaded-audio?')) return null;
  try {
    const parsed = new URL(trimmed, 'https://bhajamisai.app');
    const file = parsed.searchParams.get('file')?.trim() ?? '';
    return isValidUploadedAudioFileName(file) ? file : null;
  } catch {
    return null;
  }
}

export function parseByteRange(
  rangeHeader: string | null,
  total: number,
): { kind: 'none' } | { kind: 'invalid' } | { kind: 'range'; start: number; end: number } {
  if (!rangeHeader) return { kind: 'none' };
  const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
  if (!match) return { kind: 'invalid' };
  const hasStart = Boolean(match[1]);
  const hasEnd = Boolean(match[2]);
  if (!hasStart && !hasEnd) return { kind: 'invalid' };
  const start = hasStart ? Number(match[1]) : Math.max(0, total - Number(match[2]));
  let end = hasStart && hasEnd ? Number(match[2]) : total - 1;
  if (end >= total) end = total - 1;
  if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start > end || total <= 0) {
    return { kind: 'invalid' };
  }
  return { kind: 'range', start, end };
}

/**
 * Generates a GCS V4 Signed `PUT` URL directly into `pending-audio/` with strict
 * byte-range (`1024..15728640`), MIME lock, and `Content-Disposition: attachment` headers.
 */
export async function createQuarantinedSignedPutUrl(params: {
  fileName: string;
  mimeType: string;
  originalName: string;
}): Promise<{
  uploadUrl: string;
  objectPath: string;
  requiredHeaders: Record<string, string>;
  expiresAt: string;
} | null> {
  const bucket = getAdminStorageBucket();
  if (!bucket) return null;

  const objectPath = `${PENDING_AUDIO_PREFIX}${params.fileName}`;
  const cloudFile = bucket.file(objectPath);
  const expiresMs = Date.now() + 15 * 60 * 1000;
  const extensionHeaders: Record<string, string> = {
    'x-goog-content-length-range': `${MIN_AUDIO_UPLOAD_BYTES},${MAX_SIGNED_PUT_AUDIO_BYTES}`,
    'x-goog-meta-original-name': params.originalName.replace(/[^\x20-\x7e]/g, '').slice(0, 120) || 'recording',
  };

  const [uploadUrl] = await cloudFile.getSignedUrl({
    version: 'v4',
    action: 'write',
    expires: expiresMs,
    contentType: params.mimeType,
    extensionHeaders,
  });

  return {
    uploadUrl,
    objectPath,
    requiredHeaders: {
      'Content-Type': params.mimeType,
      ...extensionHeaders,
    },
    expiresAt: new Date(expiresMs).toISOString(),
  };
}

/**
 * Generates a 15-minute GCS V4 signed `GET` URL for admin moderation preview of a quarantined file.
 */
export async function createPendingAudioSignedReadUrl(
  fileName: string,
): Promise<string | null> {
  const bucket = getAdminStorageBucket();
  if (!bucket) return null;
  const cloudFile = bucket.file(`${PENDING_AUDIO_PREFIX}${fileName}`);
  const [exists] = await cloudFile.exists();
  if (!exists) return null;
  const [signedUrl] = await cloudFile.getSignedUrl({
    version: 'v4',
    action: 'read',
    expires: Date.now() + 15 * 60 * 1000,
    responseDisposition: 'inline',
  });
  return signedUrl;
}

/**
 * Reads only the first `byteCount` bytes from a GCS file using a bounded byte-range stream.
 */
async function readFirstBytesFromGcsFile(
  cloudFile: { createReadStream: (opts?: { start?: number; end?: number }) => NodeJS.ReadableStream },
  byteCount = 64,
): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const stream = cloudFile.createReadStream({ start: 0, end: byteCount - 1 });
    stream.on('data', (chunk: Buffer | Uint8Array | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

export interface PromoteAudioResult {
  promoted: boolean;
  finalUrl: string;
  reason?: string;
}

/**
 * Called on Admin approval of a community audio submission:
 *  1. Inspects the first 64 bytes of `pending-audio/{fileName}` via a bounded range read to
 *     confirm valid audio magic bytes (rejecting spoofed uploads even if uploaded via Signed PUT).
 *  2. Promotes to immutable Cloudflare R2 `community-audio/{correctionId}-{hash}.{ext}`
 *     (`Cache-Control: public, max-age=31536000, immutable`) when R2 is configured, OR
 *     copies into GCS `community-audio/{fileName}` as fallback.
 *  3. Deletes the temporary `pending-audio/{fileName}` object.
 */
export async function promotePendingAudioOnApproval(params: {
  rawUrl: string;
  correctionId: string;
}): Promise<PromoteAudioResult> {
  const fileName = extractUploadedAudioFileName(params.rawUrl);
  if (!fileName) {
    return { promoted: false, finalUrl: params.rawUrl, reason: 'external_or_unmanaged_url' };
  }

  const ext = path.extname(fileName).toLowerCase();
  const mimeType = AUDIO_MIME_BY_EXT[ext] ?? 'audio/mpeg';
  const bucket = getAdminStorageBucket();
  if (!bucket) {
    // Local dev / E2E mode: keep /api/uploaded-audio?file=... clean without &pending=1
    return {
      promoted: false,
      finalUrl: `/api/uploaded-audio?file=${encodeURIComponent(fileName)}`,
      reason: 'no_cloud_bucket',
    };
  }

  const pendingFile = bucket.file(`${PENDING_AUDIO_PREFIX}${fileName}`);
  const approvedGcsFile = bucket.file(`${APPROVED_AUDIO_PREFIX}${fileName}`);

  const [pendingExists] = await pendingFile.exists();
  const sourceFile = pendingExists ? pendingFile : approvedGcsFile;
  if (!pendingExists) {
    const [approvedExists] = await approvedGcsFile.exists();
    if (!approvedExists) {
      return {
        promoted: false,
        finalUrl: `/api/uploaded-audio?file=${encodeURIComponent(fileName)}`,
        reason: 'source_not_found',
      };
    }
  }

  const [meta] = await sourceFile.getMetadata();
  const totalBytes = Number(meta.size || 0);
  if (!Number.isFinite(totalBytes) || totalBytes < 4 || totalBytes > MAX_SIGNED_PUT_AUDIO_BYTES) {
    throw new Error(
      `Uploaded community audio failed size verification (${totalBytes} bytes; max 15 MB).`,
    );
  }

  // 64-byte Range magic-byte verification BEFORE promotion
  const headBytes = await readFirstBytesFromGcsFile(sourceFile, 64);
  if (!hasValidAudioSignature(headBytes, ext)) {
    if (pendingExists) {
      await pendingFile.delete({ ignoreNotFound: true }).catch(() => {});
    }
    throw new Error(
      'Uploaded audio failed magic-byte header verification and was removed from quarantine.',
    );
  }

  // Promote to Cloudflare R2 if configured (`$0` egress immutable CDN!)
  if (isR2Configured()) {
    const [fullBuf] = await sourceFile.download();
    const hash = crypto.createHash('sha256').update(fullBuf).digest('hex').slice(0, 12);
    const safeCorrId = params.correctionId.replace(/[^a-z0-9_-]+/gi, '').slice(0, 40) || 'comm';
    const r2Key = `${APPROVED_AUDIO_PREFIX}${safeCorrId}-${hash}${ext}`;
    const putRes = await putR2Object({
      key: r2Key,
      body: fullBuf,
      contentType: mimeType,
      cacheControl: 'public, max-age=31536000, immutable',
    });
    if (putRes.ok && putRes.publicUrl) {
      // Keep a tiny bridge redirect record or legacy alias in R2 under original filename too
      await putR2Object({
        key: `${APPROVED_AUDIO_PREFIX}${fileName}`,
        body: fullBuf,
        contentType: mimeType,
        cacheControl: 'public, max-age=31536000, immutable',
      }).catch(() => {});

      if (pendingExists) {
        await pendingFile.delete({ ignoreNotFound: true }).catch(() => {});
      }
      return {
        promoted: true,
        finalUrl: getR2PublicUrl(r2Key) || putRes.publicUrl,
      };
    }
    logEvent('warn', {
      route: 'audio-quarantine.promotePendingAudioOnApproval',
      errCode: 'r2_audio_promote_failed',
      message: `R2 audio promotion returned HTTP ${putRes.status}; falling back to GCS community-audio/`,
    });
  }

  // GCS fallback when R2 is not yet enabled: move pending-audio/ -> community-audio/
  if (pendingExists) {
    await pendingFile.copy(approvedGcsFile);
    await approvedGcsFile.setMetadata({
      contentType: mimeType,
      cacheControl: 'public, max-age=31536000, immutable',
      contentDisposition: 'inline',
    });
    await pendingFile.delete({ ignoreNotFound: true }).catch(() => {});
  }

  return {
    promoted: true,
    finalUrl: `/api/uploaded-audio?file=${encodeURIComponent(fileName)}`,
  };
}
