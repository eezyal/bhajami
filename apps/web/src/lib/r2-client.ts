import crypto from 'node:crypto';
import type {
  Bhajan,
  BhajanIndexEntry,
  CatalogStats,
  DevanagariPackPayload,
} from '@bhajami/shared';
import { logEvent } from './logger';

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicBaseUrl: string;
  endpointHost: string;
}

const DEFAULT_R2_BUCKET = 'bhajami-cdn';
const R2_TIMEOUT_MS = 15_000;

function isCloudSyncDisabled(): boolean {
  return process.env.DISABLE_CLOUD_FIRESTORE_SYNC === '1';
}

/**
 * Returns the configured public CDN base URL (e.g. `https://cdn.bhajamisai.app`)
 * with trailing slashes stripped, or `null` when unset or disabled in local/E2E mode.
 */
export function getPublicCdnBaseUrl(): string | null {
  if (isCloudSyncDisabled()) return null;
  const raw = (process.env.NEXT_PUBLIC_CDN_BASE_URL || process.env.R2_PUBLIC_BASE_URL || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return raw.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function getR2Config(): R2Config | null {
  if (isCloudSyncDisabled()) return null;
  const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  if (!accountId || !accessKeyId || !secretAccessKey) return null;
  const bucketName = (process.env.R2_BUCKET_NAME || DEFAULT_R2_BUCKET).trim() || DEFAULT_R2_BUCKET;
  const publicBaseUrl = getPublicCdnBaseUrl() || 'https://cdn.bhajamisai.app';
  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    publicBaseUrl,
    endpointHost: `${accountId}.r2.cloudflarestorage.com`,
  };
}

export function isR2Configured(): boolean {
  return Boolean(getR2Config());
}

export function normalizeR2Key(key: string): string {
  return key.replace(/^\/+/, '').replace(/\/{2,}/g, '/');
}

export function getR2PublicUrl(key: string): string | null {
  const base = getPublicCdnBaseUrl();
  if (!base) return null;
  const cleanKey = normalizeR2Key(key);
  if (!cleanKey) return null;
  return `${base}/${cleanKey}`;
}

function sha256Hex(data: Buffer | Uint8Array | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeRfc3986Segment(seg: string): string {
  return encodeURIComponent(seg).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodeObjectPath(bucket: string, key: string): string {
  const cleanKey = normalizeR2Key(key);
  const parts = [bucket, ...cleanKey.split('/').filter(Boolean)];
  return `/${parts.map(encodeRfc3986Segment).join('/')}`;
}

/**
 * Pure AWS Signature Version 4 signer for Cloudflare R2 S3-compatible API (`region=auto`, `service=s3`).
 */
export function signR2Request(params: {
  method: 'GET' | 'PUT' | 'HEAD' | 'DELETE';
  key: string;
  config: R2Config;
  body?: Buffer | Uint8Array | string | null;
  contentType?: string;
  cacheControl?: string;
  contentDisposition?: string;
  now?: Date;
}): { url: string; headers: Record<string, string> } {
  const { method, config } = params;
  const now = params.now ?? new Date();
  const amzDate = now
    .toISOString()
    .replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';

  const payloadBuf =
    params.body === undefined || params.body === null
      ? Buffer.alloc(0)
      : Buffer.isBuffer(params.body)
        ? params.body
        : typeof params.body === 'string'
          ? Buffer.from(params.body, 'utf8')
          : Buffer.from(params.body);

  const payloadHash = sha256Hex(payloadBuf);
  const canonicalUri = encodeObjectPath(config.bucketName, params.key);

  const headersToSign: Record<string, string> = {
    host: config.endpointHost,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (params.contentType) {
    headersToSign['content-type'] = params.contentType;
  }
  if (params.cacheControl) {
    headersToSign['cache-control'] = params.cacheControl;
  }
  if (params.contentDisposition) {
    headersToSign['content-disposition'] = params.contentDisposition;
  }

  const sortedHeaderKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedHeaderKeys
    .map((k) => `${k}:${headersToSign[k].trim().replace(/\s+/g, ' ')}\n`)
    .join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const canonicalRequest = [
    method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto
    .createHmac('sha256', kSigning)
    .update(stringToSign, 'utf8')
    .digest('hex');

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const outHeaders: Record<string, string> = {
    Authorization: authorization,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (params.contentType) outHeaders['Content-Type'] = params.contentType;
  if (params.cacheControl) outHeaders['Cache-Control'] = params.cacheControl;
  if (params.contentDisposition) outHeaders['Content-Disposition'] = params.contentDisposition;

  return {
    url: `https://${config.endpointHost}${canonicalUri}`,
    headers: outHeaders,
  };
}

export async function putR2Object(params: {
  key: string;
  body: Buffer | Uint8Array | string;
  contentType: string;
  cacheControl?: string;
  contentDisposition?: string;
  configOverride?: R2Config;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; status: number; publicUrl: string | null }> {
  const config = params.configOverride ?? getR2Config();
  if (!config) return { ok: false, status: 0, publicUrl: null };
  const doFetch = params.fetchImpl ?? fetch;
  const payload =
    Buffer.isBuffer(params.body)
      ? params.body
      : typeof params.body === 'string'
        ? Buffer.from(params.body, 'utf8')
        : Buffer.from(params.body);

  const signed = signR2Request({
    method: 'PUT',
    key: params.key,
    config,
    body: payload,
    contentType: params.contentType,
    cacheControl: params.cacheControl,
    contentDisposition: params.contentDisposition,
  });

  const res = await doFetch(signed.url, {
    method: 'PUT',
    headers: signed.headers,
    body: new Uint8Array(payload),
    signal: AbortSignal.timeout(R2_TIMEOUT_MS),
  });

  const cleanKey = normalizeR2Key(params.key);
  return {
    ok: res.ok,
    status: res.status,
    publicUrl: res.ok ? `${config.publicBaseUrl}/${cleanKey}` : null,
  };
}

export async function headR2Object(
  key: string,
  options?: { configOverride?: R2Config; fetchImpl?: typeof fetch },
): Promise<{ exists: boolean; status: number; contentLength: number }> {
  const config = options?.configOverride ?? getR2Config();
  if (!config) return { exists: false, status: 0, contentLength: 0 };
  const doFetch = options?.fetchImpl ?? fetch;
  const signed = signR2Request({ method: 'HEAD', key, config });
  const res = await doFetch(signed.url, {
    method: 'HEAD',
    headers: signed.headers,
    signal: AbortSignal.timeout(8_000),
  });
  const len = Number(res.headers.get('content-length') || '0');
  return {
    exists: res.ok,
    status: res.status,
    contentLength: Number.isFinite(len) ? len : 0,
  };
}

export async function getR2Object(
  key: string,
  options?: { configOverride?: R2Config; fetchImpl?: typeof fetch },
): Promise<Buffer | null> {
  const config = options?.configOverride ?? getR2Config();
  if (!config) return null;
  const doFetch = options?.fetchImpl ?? fetch;
  const signed = signR2Request({ method: 'GET', key, config });
  const res = await doFetch(signed.url, {
    method: 'GET',
    headers: signed.headers,
    signal: AbortSignal.timeout(R2_TIMEOUT_MS),
  });
  if (!res.ok) return null;
  return Buffer.from(await res.arrayBuffer());
}

export async function deleteR2Object(
  key: string,
  options?: { configOverride?: R2Config; fetchImpl?: typeof fetch },
): Promise<boolean> {
  const config = options?.configOverride ?? getR2Config();
  if (!config) return false;
  const doFetch = options?.fetchImpl ?? fetch;
  const signed = signR2Request({ method: 'DELETE', key, config });
  const res = await doFetch(signed.url, {
    method: 'DELETE',
    headers: signed.headers,
    signal: AbortSignal.timeout(8_000),
  });
  return res.ok || res.status === 404;
}

export async function putR2Json(
  key: string,
  payload: unknown,
  cacheControl = 'public, max-age=31536000, immutable',
  options?: { configOverride?: R2Config; fetchImpl?: typeof fetch },
): Promise<{ ok: boolean; status: number; publicUrl: string | null }> {
  return putR2Object({
    key,
    body: JSON.stringify(payload),
    contentType: 'application/json; charset=utf-8',
    cacheControl,
    configOverride: options?.configOverride,
    fetchImpl: options?.fetchImpl,
  });
}

export interface PublishCatalogBundleResult {
  ok: boolean;
  uploadedBhajans: number;
  indexKey: string;
  devaKey?: string;
  metaKey: string;
  error?: string;
}

/**
 * Publish-before-manifest pipeline for Cloudflare R2 (`cdn.bhajamisai.app`):
 *  1. Upload changed individual bhajan docs (`bhajans/{id}.v{N}.json` + `bhajans/{id}.json`).
 *  2. Upload immutable `catalog/v{N}/index.json` and optional `catalog/v{N}/deva.json`.
 *  3. Verify `HEAD 200` on `catalog/v{N}/index.json` (and `deva.json` if uploaded).
 *  4. Only after verification passes, atomically overwrite `meta.json` (`s-maxage=30, stale-while-revalidate=60`).
 */
export async function publishCatalogBundleToR2(params: {
  version: number;
  updatedAt: string;
  indexHash: string;
  stats: CatalogStats;
  entries: readonly BhajanIndexEntry[];
  changedBhajanIds?: readonly string[];
  changedBhajans?: readonly Bhajan[];
  devaPack?: DevanagariPackPayload | null;
  sketchRevision?: string;
  configOverride?: R2Config;
  fetchImpl?: typeof fetch;
}): Promise<PublishCatalogBundleResult> {
  const config = params.configOverride ?? getR2Config();
  const indexKey = `catalog/v${params.version}/index.json`;
  const devaKey = params.devaPack ? `catalog/v${params.version}/deva.json` : undefined;
  const metaKey = 'meta.json';
  if (!config) {
    return { ok: false, uploadedBhajans: 0, indexKey, devaKey, metaKey, error: 'r2_not_configured' };
  }

  const opts = { configOverride: config, fetchImpl: params.fetchImpl };
  let uploadedBhajans = 0;

  try {
    // 1. Upload changed bhajans first (immutable versioned + latest fallback)
    const docs = params.changedBhajans ?? [];
    for (const doc of docs) {
      const payload = { bhajan: doc };
      const versionedKey = `bhajans/${doc.id}.v${params.version}.json`;
      const verRes = await putR2Json(
        versionedKey,
        payload,
        'public, max-age=31536000, immutable',
        opts,
      );
      if (!verRes.ok) {
        return {
          ok: false,
          uploadedBhajans,
          indexKey,
          devaKey,
          metaKey,
          error: `bhajan_upload_failed:${doc.id}:${verRes.status}`,
        };
      }
      await putR2Json(
        `bhajans/${doc.id}.json`,
        payload,
        'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
        opts,
      );
      uploadedBhajans++;
    }

    // 2. Upload immutable Tier-A1 index & optional Tier-A2 Devanagari pack
    const indexPayload = {
      generatedAt: params.updatedAt,
      version: params.version,
      stats: params.stats,
      entries: params.entries,
    };
    const idxPut = await putR2Json(
      indexKey,
      indexPayload,
      'public, max-age=31536000, immutable',
      opts,
    );
    if (!idxPut.ok) {
      return {
        ok: false,
        uploadedBhajans,
        indexKey,
        devaKey,
        metaKey,
        error: `index_upload_failed:${idxPut.status}`,
      };
    }

    if (devaKey && params.devaPack) {
      const devaPut = await putR2Json(
        devaKey,
        params.devaPack,
        'public, max-age=31536000, immutable',
        opts,
      );
      if (!devaPut.ok) {
        return {
          ok: false,
          uploadedBhajans,
          indexKey,
          devaKey,
          metaKey,
          error: `deva_upload_failed:${devaPut.status}`,
        };
      }
    }

    // 3. Verify HEAD 200 BEFORE touching meta.json (publish-before-manifest safety)
    const idxHead = await headR2Object(indexKey, opts);
    if (!idxHead.exists) {
      return {
        ok: false,
        uploadedBhajans,
        indexKey,
        devaKey,
        metaKey,
        error: `index_verify_failed:${idxHead.status}`,
      };
    }
    if (devaKey) {
      const devaHead = await headR2Object(devaKey, opts);
      if (!devaHead.exists) {
        return {
          ok: false,
          uploadedBhajans,
          indexKey,
          devaKey,
          metaKey,
          error: `deva_verify_failed:${devaHead.status}`,
        };
      }
    }

    // 4. Atomically publish meta.json pointing to the verified immutable artifacts
    const metaPayload = {
      version: params.version,
      totalBhajans: params.entries.length,
      indexHash: params.indexHash,
      stats: params.stats,
      changedBhajanIds: (params.changedBhajanIds ?? []).slice(0, 200),
      updatedAt: params.updatedAt,
      hasDevaPack: Boolean(devaKey && params.devaPack && Object.keys(params.devaPack.entries).length > 0),
      ...(params.sketchRevision ? { sketchRevision: params.sketchRevision } : {}),
      indexPath: `/${indexKey}`,
      ...(devaKey ? { devaPath: `/${devaKey}` } : {}),
    };
    const metaPut = await putR2Json(
      metaKey,
      metaPayload,
      'public, max-age=30, s-maxage=30, stale-while-revalidate=60',
      opts,
    );
    if (!metaPut.ok) {
      return {
        ok: false,
        uploadedBhajans,
        indexKey,
        devaKey,
        metaKey,
        error: `meta_upload_failed:${metaPut.status}`,
      };
    }

    return { ok: true, uploadedBhajans, indexKey, devaKey, metaKey };
  } catch (err) {
    logEvent('warn', {
      route: 'r2-client.publishCatalogBundleToR2',
      errCode: 'r2_publish_exception',
      message: err instanceof Error ? err.message : 'R2 publish failed',
    });
    return {
      ok: false,
      uploadedBhajans,
      indexKey,
      devaKey,
      metaKey,
      error: err instanceof Error ? err.message : 'r2_publish_exception',
    };
  }
}
