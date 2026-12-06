import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import busboy from 'busboy';
import { NextResponse } from 'next/server';
import {
  ALLOWED_AUDIO_EXTENSIONS,
  APPROVED_AUDIO_PREFIX,
  AUDIO_MIME_BY_EXT,
  createPendingAudioSignedReadUrl,
  hasValidAudioSignature,
  isValidUploadedAudioFileName,
  MAX_LEGACY_PROXY_AUDIO_BYTES,
  parseByteRange,
  PENDING_AUDIO_PREFIX,
  resolveAudioExtension,
  sanitizeAudioBaseName,
} from '@/lib/audio-quarantine';
import { getAdminStorageBucket, verifyUserBearerToken } from '@/lib/firebase-admin';
import { hasCloudConfig } from '@/lib/firestore-rest';
import { logEvent } from '@/lib/logger';
import { getR2PublicUrl, headR2Object, isR2Configured } from '@/lib/r2-client';
import {
  anonLegacyUploadLimiter,
  extractClientIp,
  uidUploadLimiter,
} from '@/lib/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function resolveUploadsDir(): string {
  const dataDir = process.env.BHAJAMI_DATA_DIR?.trim();
  const candidates = [
    ...(dataDir ? [path.join(dataDir, 'uploads')] : []),
    path.resolve(process.cwd(), 'data/uploads'),
    path.resolve(process.cwd(), 'apps/web/data/uploads'),
    '/Users/chax/.gemini/antigravity/scratch/bhajami/apps/web/data/uploads',
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.dirname(candidate))) {
      fs.mkdirSync(candidate, { recursive: true });
      return candidate;
    }
  }
  const fallback = '/Users/chax/.gemini/antigravity/scratch/bhajami/apps/web/data/uploads';
  fs.mkdirSync(fallback, { recursive: true });
  return fallback;
}

interface StreamedUploadSuccess {
  ok: true;
  fileName: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  quarantined: boolean;
}

interface StreamedUploadFailure {
  ok: false;
  status: number;
  error: string;
}

/**
 * Zero-RAM streaming multipart parser (`busboy`):
 *  - Sniffs only the first `<= 64` bytes to validate audio magic bytes before writing.
 *  - Pipes directly into GCS `pending-audio/{fileName}` (quarantined) or local disk `createWriteStream()`.
 *  - Enforces a strict `10 MB` cap with zero full-file RAM buffering.
 */
async function streamMultipartAudioUpload(params: {
  request: Request;
  bucket: ReturnType<typeof getAdminStorageBucket>;
  useCloudQuarantine: boolean;
}): Promise<StreamedUploadSuccess | StreamedUploadFailure> {
  const contentType = params.request.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    return {
      ok: false,
      status: 400,
      error: 'Expected multipart/form-data upload with field "file".',
    };
  }

  const contentLength = Number(params.request.headers.get('content-length') || '0');
  // Allow modest multipart boundary overhead (~64 KB) beyond 10 MB file cap
  if (Number.isFinite(contentLength) && contentLength > MAX_LEGACY_PROXY_AUDIO_BYTES + 65_536) {
    return {
      ok: false,
      status: 413,
      error: 'Audio recording exceeds the 10 MB direct upload limit (use signed upload for up to 15 MB).',
    };
  }

  if (!params.request.body) {
    return { ok: false, status: 400, error: 'Upload request body is missing.' };
  }

  return new Promise<StreamedUploadSuccess | StreamedUploadFailure>((resolve) => {
    let settled = false;
    let fileSeen = false;
    let uploadOutcomePromise: Promise<StreamedUploadSuccess | StreamedUploadFailure> | null = null;

    const finish = (res: StreamedUploadSuccess | StreamedUploadFailure) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    const bb = busboy({
      headers: { 'content-type': contentType },
      limits: {
        fileSize: MAX_LEGACY_PROXY_AUDIO_BYTES,
        files: 1,
        fields: 10,
      },
    });

    bb.on('file', (fieldName, fileStream, info) => {
      if (fieldName !== 'file' || fileSeen) {
        fileStream.resume();
        return;
      }
      fileSeen = true;
      const originalName = info.filename || 'recording.mp3';
      const declaredMime = info.mimeType || 'audio/mpeg';
      const ext = resolveAudioExtension(originalName, declaredMime);

      if (!ext) {
        fileStream.resume();
        uploadOutcomePromise = Promise.resolve({
          ok: false,
          status: 400,
          error:
            'Unsupported audio format. Please upload .mp3, .m4a, .mp4, .aac, .wav, .ogg, .opus, or .webm.',
        });
        return;
      }

      const mimeType = AUDIO_MIME_BY_EXT[ext] ?? (declaredMime || 'audio/mpeg');
      const safeStem = sanitizeAudioBaseName(originalName);
      const uniqueId = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
      const storedFileName = `${safeStem}-${uniqueId}${ext}`;

      uploadOutcomePromise = new Promise<StreamedUploadSuccess | StreamedUploadFailure>(
        (resolveFile) => {
          let totalBytes = 0;
          let truncated = false;
          let headerChecked = false;
          let headerInvalid = false;
          let headerChunks: Buffer[] = [];
          let headerLen = 0;
          let destStream: Writable | null = null;
          let localDestPath: string | null = null;
          let cloudFileRef: ReturnType<NonNullable<typeof params.bucket>['file']> | null = null;
          let destClosed = false;
          let writeErrored: Error | null = null;

          const cleanupPartial = async () => {
            if (localDestPath) {
              await fsp.rm(localDestPath, { force: true }).catch(() => {});
            }
            if (cloudFileRef) {
              await cloudFileRef.delete({ ignoreNotFound: true }).catch(() => {});
            }
          };

          const openDestination = () => {
            if (destStream) return destStream;
            if (params.bucket && params.useCloudQuarantine) {
              cloudFileRef = params.bucket.file(`${PENDING_AUDIO_PREFIX}${storedFileName}`);
              destStream = cloudFileRef.createWriteStream({
                resumable: false,
                contentType: mimeType,
                metadata: {
                  cacheControl: 'private, no-store',
                  contentDisposition: 'attachment',
                  metadata: {
                    originalName: originalName.slice(0, 120),
                  },
                },
              });
            } else {
              const uploadsDir = resolveUploadsDir();
              localDestPath = path.join(uploadsDir, storedFileName);
              destStream = fs.createWriteStream(localDestPath);
            }
            destStream.on('error', (err) => {
              writeErrored = err;
            });
            return destStream;
          };

          const finalizeUpload = async () => {
            if (destClosed) return;
            destClosed = true;

            if (truncated) {
              destStream?.destroy();
              await cleanupPartial();
              resolveFile({
                ok: false,
                status: 413,
                error: 'Audio recording exceeds the 10 MB direct upload limit.',
              });
              return;
            }

            if (totalBytes <= 0) {
              destStream?.destroy();
              await cleanupPartial();
              resolveFile({ ok: false, status: 400, error: 'Uploaded audio file is empty.' });
              return;
            }

            // Handle tiny files (< 64 bytes) whose signature hasn't been verified yet
            if (!headerChecked) {
              const headBuf = Buffer.concat(headerChunks);
              headerChunks = [];
              headerChecked = true;
              if (!hasValidAudioSignature(headBuf, ext)) {
                headerInvalid = true;
              } else {
                const sink = openDestination();
                sink.write(headBuf);
              }
            }

            if (headerInvalid) {
              destStream?.destroy();
              await cleanupPartial();
              resolveFile({
                ok: false,
                status: 400,
                error:
                  'File contents do not match a supported audio header (.mp3, .m4a, .wav, .ogg, .aac, .webm).',
              });
              return;
            }

            if (writeErrored) {
              await cleanupPartial();
              resolveFile({ ok: false, status: 500, error: writeErrored.message });
              return;
            }

            if (destStream) {
              let endErr: Error | null = null;
              await new Promise<void>((resEnd, rejEnd) => {
                destStream!.once('finish', () => resEnd());
                destStream!.once('error', (err) => rejEnd(err));
                destStream!.end();
              }).catch(async (err: unknown) => {
                endErr = err instanceof Error ? err : new Error('Failed saving audio stream');
                await cleanupPartial();
              });
              if (endErr) {
                resolveFile({ ok: false, status: 500, error: (endErr as Error).message });
                return;
              }
            }

            resolveFile({
              ok: true,
              fileName: storedFileName,
              originalName,
              mimeType,
              sizeBytes: totalBytes,
              quarantined: Boolean(params.bucket && params.useCloudQuarantine),
            });
          };

          fileStream.on('limit', () => {
            truncated = true;
            fileStream.resume();
          });

          fileStream.on('data', (rawChunk: Buffer) => {
            if (truncated || headerInvalid || writeErrored) return;
            const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
            totalBytes += chunk.length;

            if (!headerChecked) {
              headerChunks.push(chunk);
              headerLen += chunk.length;
              if (headerLen >= 64) {
                const headBuf = Buffer.concat(headerChunks);
                headerChunks = [];
                headerChecked = true;
                if (!hasValidAudioSignature(headBuf, ext)) {
                  headerInvalid = true;
                  fileStream.resume();
                  return;
                }
                const sink = openDestination();
                if (!sink.write(headBuf)) {
                  fileStream.pause();
                  sink.once('drain', () => fileStream.resume());
                }
              }
              return;
            }

            const sink = openDestination();
            if (!sink.write(chunk)) {
              fileStream.pause();
              sink.once('drain', () => fileStream.resume());
            }
          });

          fileStream.on('end', () => {
            void finalizeUpload();
          });

          fileStream.on('error', (err) => {
            writeErrored = err;
            void finalizeUpload();
          });
        },
      );
    });

    bb.on('error', (err) => {
      finish({
        ok: false,
        status: 400,
        error: err instanceof Error ? err.message : 'Invalid multipart audio upload.',
      });
    });

    bb.on('close', () => {
      if (!fileSeen || !uploadOutcomePromise) {
        finish({
          ok: false,
          status: 400,
          error: 'Please select an audio file to upload (field "file").',
        });
        return;
      }
      void uploadOutcomePromise.then(finish);
    });

    const nodeStream = Readable.fromWeb(
      params.request.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>,
    );
    nodeStream.on('error', (err) => {
      finish({
        ok: false,
        status: 400,
        error: err instanceof Error ? err.message : 'Upload stream interrupted.',
      });
    });
    nodeStream.pipe(bb);
  });
}

export async function POST(request: Request) {
  try {
    const authHeader = request.headers.get('authorization');
    const universalHeader = request.headers.get('x-bhajami-universal-sairam') === '1';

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
        // Legacy proxy fallback tightened to 3/hr/IP to prevent abuse on 0.1.0 clients
        const ipRate = anonLegacyUploadLimiter.checkAndRecord(`ip:${extractClientIp(request)}`);
        if (!ipRate.allowed) {
          return NextResponse.json(
            { error: 'Too many audio uploads from this device. Please sign in or try again later.' },
            { status: 429, headers: { 'Retry-After': String(ipRate.retryAfterSec) } },
          );
        }
      } else {
        return NextResponse.json(
          { error: 'Authentication or Universal Sairam session header required.', code: 'auth_missing' },
          { status: 401 },
        );
      }
    }

    const bucket = getAdminStorageBucket();
    const allowLocalDisk = !hasCloudConfig() || process.env.LOCAL_UPLOADS_ENABLED === 'true';
    if (!bucket && !allowLocalDisk) {
      return NextResponse.json(
        {
          error:
            'Hosted audio upload storage is not configured in this environment yet. Please attach an external MP3 or YouTube URL instead.',
        },
        { status: 503 },
      );
    }

    const streamed = await streamMultipartAudioUpload({
      request,
      bucket,
      useCloudQuarantine: Boolean(bucket && hasCloudConfig()),
    });

    if (!streamed.ok) {
      return NextResponse.json({ error: streamed.error }, { status: streamed.status });
    }

    const pendingSuffix = streamed.quarantined ? '&pending=1' : '';
    const url = `/api/uploaded-audio?file=${encodeURIComponent(streamed.fileName)}${pendingSuffix}`;

    return NextResponse.json(
      {
        fileName: streamed.fileName,
        originalName: streamed.originalName,
        mimeType: streamed.mimeType,
        sizeBytes: streamed.sizeBytes,
        quarantined: streamed.quarantined,
        url,
      },
      { status: 201 },
    );
  } catch (error) {
    logEvent('error', {
      route: '/api/uploaded-audio POST',
      errCode: 'upload_failed',
      httpStatus: 500,
      message: error instanceof Error ? error.message : 'Failed to upload audio.',
    });
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to upload audio.' },
      { status: 500 },
    );
  }
}

async function streamCloudGcsFile(
  cloudFile: ReturnType<NonNullable<ReturnType<typeof getAdminStorageBucket>>['file']>,
  options: {
    contentType: string;
    rangeHeader: string | null;
    cacheControl: string;
  },
): Promise<NextResponse> {
  const [meta] = await cloudFile.getMetadata();
  const total = Number(meta.size || 0);
  if (!Number.isFinite(total) || total <= 0) {
    return NextResponse.json({ error: 'Uploaded audio file is empty.' }, { status: 404 });
  }
  const parsed = parseByteRange(options.rangeHeader, total);
  if (parsed.kind === 'invalid') {
    return new NextResponse(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${total}` },
    });
  }
  if (parsed.kind === 'range') {
    const chunkSize = parsed.end - parsed.start + 1;
    const stream = cloudFile.createReadStream({ start: parsed.start, end: parsed.end });
    return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
      status: 206,
      headers: {
        'Content-Type': options.contentType,
        'Content-Length': String(chunkSize),
        'Content-Range': `bytes ${parsed.start}-${parsed.end}/${total}`,
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': options.cacheControl,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  const stream = cloudFile.createReadStream();
  return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers: {
      'Content-Type': options.contentType,
      'Content-Length': String(total),
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': options.cacheControl,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rawFile = searchParams.get('file')?.trim() ?? '';
  if (!isValidUploadedAudioFileName(rawFile)) {
    return NextResponse.json({ error: 'Invalid uploaded audio filename.' }, { status: 400 });
  }

  const ext = path.extname(rawFile).toLowerCase();
  if (!ALLOWED_AUDIO_EXTENSIONS.has(ext)) {
    return NextResponse.json({ error: 'Unsupported audio file extension.' }, { status: 400 });
  }

  const contentType = AUDIO_MIME_BY_EXT[ext] ?? 'application/octet-stream';
  const rangeHeader = request.headers.get('range');
  const uploadsDir = resolveUploadsDir();
  const targetPath = path.resolve(uploadsDir, rawFile);

  // 1. Local disk file (local dev & Playwright E2E)
  if (targetPath.startsWith(uploadsDir + path.sep) && fs.existsSync(targetPath)) {
    const stat = fs.statSync(targetPath);
    const total = stat.size;
    const parsed = parseByteRange(rangeHeader, total);
    if (parsed.kind === 'invalid') {
      return new NextResponse(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${total}` },
      });
    }
    if (parsed.kind === 'range') {
      const chunkSize = parsed.end - parsed.start + 1;
      const stream = fs.createReadStream(targetPath, { start: parsed.start, end: parsed.end });
      return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
        status: 206,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(chunkSize),
          'Content-Range': `bytes ${parsed.start}-${parsed.end}/${total}`,
          'Accept-Ranges': 'bytes',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=86400',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    const stream = fs.createReadStream(targetPath);
    return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(total),
        'Accept-Ranges': 'bytes',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  // 2. Approved Cloudflare R2 bridge (`302` with `s-maxage=86400`, zero Cloud Run egress!)
  if (isR2Configured()) {
    const r2Key = `${APPROVED_AUDIO_PREFIX}${rawFile}`;
    const cdnUrl = getR2PublicUrl(r2Key);
    if (cdnUrl) {
      const head = await headR2Object(r2Key).catch(() => ({ exists: false, status: 0, contentLength: 0 }));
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

  // 3. Cloud Storage (`community-audio/` approved or `pending-audio/` quarantined admin preview)
  const bucket = getAdminStorageBucket();
  if (bucket) {
    try {
      const approvedFile = bucket.file(`${APPROVED_AUDIO_PREFIX}${rawFile}`);
      const [approvedExists] = await approvedFile.exists();
      if (approvedExists) {
        return await streamCloudGcsFile(approvedFile, {
          contentType,
          rangeHeader,
          cacheControl: 'public, max-age=86400',
        });
      }

      // Quarantined preview: 302 with private, no-store to 15-min signed GCS GET URL
      const pendingFile = bucket.file(`${PENDING_AUDIO_PREFIX}${rawFile}`);
      const [pendingExists] = await pendingFile.exists();
      if (pendingExists) {
        try {
          const signedReadUrl = await createPendingAudioSignedReadUrl(rawFile);
          if (signedReadUrl) {
            return new NextResponse(null, {
              status: 302,
              headers: {
                Location: signedReadUrl,
                'Cache-Control': 'private, no-store',
              },
            });
          }
        } catch {
          // Fall through to private no-store stream when V4 signing is unavailable
        }
        return await streamCloudGcsFile(pendingFile, {
          contentType,
          rangeHeader,
          cacheControl: 'private, no-store',
        });
      }

      return NextResponse.json({ error: 'Uploaded audio file not found.' }, { status: 404 });
    } catch (err) {
      logEvent('error', {
        route: '/api/uploaded-audio GET',
        errCode: 'cloud_stream_failed',
        httpStatus: 500,
        message: err instanceof Error ? err.message : 'Failed to stream cloud audio',
      });
      return NextResponse.json({ error: 'Failed to stream hosted audio.' }, { status: 500 });
    }
  }

  return NextResponse.json({ error: 'Uploaded audio file not found.' }, { status: 404 });
}
