import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { NextResponse } from 'next/server';
import { getAdminStorageBucket, verifyUserBearerToken } from '@/lib/firebase-admin';
import { hasCloudConfig } from '@/lib/firestore-rest';
import { logEvent } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const ANON_UPLOAD_WINDOW_MS = 15 * 60 * 1000;
const ANON_UPLOAD_MAX_PER_WINDOW = 5;
const anonUploadRateMap = new Map<string, number[]>();

const ALLOWED_EXTENSIONS = new Set([
  '.mp3',
  '.m4a',
  '.mp4',
  '.aac',
  '.wav',
  '.ogg',
  '.opus',
  '.webm',
]);

const MIME_BY_EXT: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.webm': 'audio/webm',
};

const EXT_BY_MIME: Record<string, string> = {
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

function getClientIpKey(request: Request): string {
  const fwd = request.headers.get('x-forwarded-for');
  if (fwd) {
    const first = fwd.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  return realIp || 'local';
}

function checkAnonUploadRate(ipKey: string): boolean {
  const now = Date.now();
  const cutoff = now - ANON_UPLOAD_WINDOW_MS;
  const recent = (anonUploadRateMap.get(ipKey) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= ANON_UPLOAD_MAX_PER_WINDOW) {
    anonUploadRateMap.set(ipKey, recent);
    return false;
  }
  recent.push(now);
  anonUploadRateMap.set(ipKey, recent);
  if (anonUploadRateMap.size > 500) {
    for (const [k, ts] of anonUploadRateMap.entries()) {
      if (ts.every((v) => v <= cutoff)) anonUploadRateMap.delete(k);
    }
  }
  return true;
}

/** Validates container/codec magic bytes so non-audio files renamed to .mp3 cannot be uploaded. */
function hasValidAudioSignature(bytes: Buffer, ext: string): boolean {
  if (bytes.length < 4) return false;
  if (ext === '.mp3') {
    const isId3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;
    const isFrameSync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
    return isId3 || isFrameSync;
  }
  if (ext === '.aac') {
    const isId3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;
    const isAdts = bytes[0] === 0xff && (bytes[1] & 0xf0) === 0xf0;
    return isId3 || isAdts;
  }
  if (ext === '.m4a' || ext === '.mp4') {
    return bytes.length >= 8 && bytes.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  if (ext === '.wav') {
    return bytes.subarray(0, 4).toString('ascii') === 'RIFF';
  }
  if (ext === '.ogg' || ext === '.opus') {
    return bytes.subarray(0, 4).toString('ascii') === 'OggS';
  }
  if (ext === '.webm') {
    return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  }
  return false;
}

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

function sanitizeBaseName(rawName: string): string {
  const base = path.basename(rawName, path.extname(rawName));
  const cleaned = base
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'community-audio';
}

function resolveExtension(fileName: string, mimeType: string): string | null {
  const extFromName = path.extname(fileName).toLowerCase();
  if (ALLOWED_EXTENSIONS.has(extFromName)) {
    return extFromName;
  }
  const normalizedMime = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  return EXT_BY_MIME[normalizedMime] ?? null;
}

function parseByteRange(
  rangeHeader: string | null,
  total: number,
): { kind: 'none' } | { kind: 'invalid' } | { kind: 'range'; start: number; end: number } {
  if (!rangeHeader) return { kind: 'none' };
  const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
  if (!match) return { kind: 'invalid' };
  const hasStart = Boolean(match[1]);
  const hasEnd = Boolean(match[2]);
  if (!hasStart && !hasEnd) return { kind: 'invalid' };
  let start = hasStart ? Number(match[1]) : Math.max(0, total - Number(match[2]));
  let end = hasStart && hasEnd ? Number(match[2]) : total - 1;
  if (end >= total) end = total - 1;
  if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start > end || total <= 0) {
    return { kind: 'invalid' };
  }
  return { kind: 'range', start, end };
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
      } else if (universalHeader) {
        if (!checkAnonUploadRate(getClientIpKey(request))) {
          return NextResponse.json(
            { error: 'Too many audio uploads from this device. Please sign in or try again later.' },
            { status: 429 },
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

    const formData = await request.formData();
    const file = formData.get('file');

    if (!file || !(file instanceof File)) {
      return NextResponse.json(
        { error: 'Please select an audio file to upload (field "file").' },
        { status: 400 },
      );
    }

    if (file.size <= 0) {
      return NextResponse.json({ error: 'Uploaded audio file is empty.' }, { status: 400 });
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: 'Audio recording exceeds the 25 MB upload limit.' },
        { status: 413 },
      );
    }

    const ext = resolveExtension(file.name, file.type);
    if (!ext) {
      return NextResponse.json(
        {
          error:
            'Unsupported audio format. Please upload .mp3, .m4a, .mp4, .aac, .wav, .ogg, .opus, or .webm.',
        },
        { status: 400 },
      );
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    if (!hasValidAudioSignature(bytes, ext)) {
      return NextResponse.json(
        { error: 'File contents do not match a supported audio header (.mp3, .m4a, .wav, .ogg, .aac, .webm).' },
        { status: 400 },
      );
    }

    const safeStem = sanitizeBaseName(file.name);
    const uniqueId = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const storedFileName = `${safeStem}-${uniqueId}${ext}`;
    const mimeType = MIME_BY_EXT[ext] ?? (file.type || 'audio/mpeg');

    if (bucket && hasCloudConfig()) {
      const cloudFile = bucket.file(`community-audio/${storedFileName}`);
      await cloudFile.save(bytes, {
        resumable: false,
        contentType: mimeType,
        metadata: {
          cacheControl: 'public, max-age=86400',
          metadata: {
            originalName: file.name.slice(0, 120),
          },
        },
      });
    } else {
      const uploadsDir = resolveUploadsDir();
      const destPath = path.join(uploadsDir, storedFileName);
      await fsp.writeFile(destPath, bytes);
    }

    const url = `/api/uploaded-audio?file=${encodeURIComponent(storedFileName)}`;

    return NextResponse.json(
      {
        fileName: storedFileName,
        originalName: file.name,
        mimeType,
        sizeBytes: bytes.length,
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

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rawFile = searchParams.get('file')?.trim() ?? '';
  if (!rawFile || rawFile !== path.basename(rawFile) || rawFile.includes('..')) {
    return NextResponse.json({ error: 'Invalid uploaded audio filename.' }, { status: 400 });
  }

  const ext = path.extname(rawFile).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return NextResponse.json({ error: 'Unsupported audio file extension.' }, { status: 400 });
  }

  const contentType = MIME_BY_EXT[ext] ?? 'application/octet-stream';
  const rangeHeader = request.headers.get('range');
  const uploadsDir = resolveUploadsDir();
  const targetPath = path.resolve(uploadsDir, rawFile);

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
      },
    });
  }

  const bucket = getAdminStorageBucket();
  if (bucket) {
    try {
      const cloudFile = bucket.file(`community-audio/${rawFile}`);
      const [exists] = await cloudFile.exists();
      if (!exists) {
        return NextResponse.json({ error: 'Uploaded audio file not found.' }, { status: 404 });
      }
      const [meta] = await cloudFile.getMetadata();
      const total = Number(meta.size || 0);
      if (!Number.isFinite(total) || total <= 0) {
        return NextResponse.json({ error: 'Uploaded audio file is empty.' }, { status: 404 });
      }
      const parsed = parseByteRange(rangeHeader, total);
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
            'Content-Type': contentType,
            'Content-Length': String(chunkSize),
            'Content-Range': `bytes ${parsed.start}-${parsed.end}/${total}`,
            'Accept-Ranges': 'bytes',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'public, max-age=86400',
          },
        });
      }
      const stream = cloudFile.createReadStream();
      return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(total),
          'Accept-Ranges': 'bytes',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=86400',
        },
      });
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
