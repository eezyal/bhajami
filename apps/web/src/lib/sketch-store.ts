import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  BUILTIN_DEVOTIONAL_SKETCHES,
  isSafeSketchMaskUrl,
  isValidCustomSketchId,
  isValidDevotionalSketchId,
  type DevotionalSketchAsset,
} from '@bhajami/shared';
import { getAdminStorageBucket } from './firebase-admin';
import { logEvent } from './logger';

const MAX_PNG_BYTES = 2 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SKETCH_CACHE_TTL_MS = 60 * 1000;
const CLOUD_MANIFEST_OBJECT = 'sketches/manifest.json';

interface SketchManifestFile {
  version: 1;
  updatedAt: string;
  items: DevotionalSketchAsset[];
}

let cachedList: { key: string; expiresAt: number; items: DevotionalSketchAsset[] } | null = null;

function resolveDataDir(): string {
  const override = process.env.BHAJAMI_DATA_DIR?.trim();
  if (override) {
    fs.mkdirSync(override, { recursive: true });
    return override;
  }
  const candidates = [
    path.resolve(process.cwd(), 'data'),
    path.resolve(process.cwd(), 'apps/web/data'),
    '/Users/chax/.gemini/antigravity/scratch/bhajami/apps/web/data',
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) || fs.existsSync(path.dirname(candidate))) {
      fs.mkdirSync(candidate, { recursive: true });
      return candidate;
    }
  }
  const fallback = '/Users/chax/.gemini/antigravity/scratch/bhajami/apps/web/data';
  fs.mkdirSync(fallback, { recursive: true });
  return fallback;
}

function resolvePublicSketchDir(): string | null {
  const override = process.env.BHAJAMI_DATA_DIR?.trim();
  if (override) {
    const testDir = path.join(override, 'sketches');
    fs.mkdirSync(testDir, { recursive: true });
    return testDir;
  }
  const candidates = [
    path.resolve(process.cwd(), 'public/images/sketch'),
    path.resolve(process.cwd(), 'apps/web/public/images/sketch'),
    '/Users/chax/.gemini/antigravity/scratch/bhajami/apps/web/public/images/sketch',
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function resolveLocalManifestPath(): string {
  return path.join(resolveDataDir(), 'custom-sketches.json');
}

export function invalidateSketchStoreCache(): void {
  cachedList = null;
}

export function isValidPngBuffer(buf: Buffer): boolean {
  if (!Buffer.isBuffer(buf) || buf.length < 16 || buf.length > MAX_PNG_BYTES) {
    return false;
  }
  return buf.subarray(0, 8).equals(PNG_SIGNATURE);
}

export function buildCustomSketchId(label: string): string {
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const rand = crypto.randomBytes(3).toString('hex');
  return `custom-${slug || 'sai-portrait'}-${rand}`.slice(0, 80);
}

function sanitizeSketchAsset(raw: unknown): DevotionalSketchAsset | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const id = typeof src.id === 'string' ? src.id.trim() : '';
  if (!isValidCustomSketchId(id) || isValidDevotionalSketchId(id)) return null;
  const label =
    typeof src.label === 'string' && src.label.trim()
      ? src.label.trim().slice(0, 80)
      : id;
  const rev =
    typeof src.rev === 'number' && Number.isInteger(src.rev) && src.rev > 1 ? src.rev : undefined;
  const vSuffix = rev ? `&v=${rev}` : '';
  const lightUrl = `/api/sketches/asset?id=${encodeURIComponent(id)}&variant=light${vSuffix}`;
  const darkUrl = `/api/sketches/asset?id=${encodeURIComponent(id)}&variant=dark${vSuffix}`;
  if (!isSafeSketchMaskUrl(lightUrl) || !isSafeSketchMaskUrl(darkUrl)) return null;
  return {
    id,
    label,
    lightUrl,
    darkUrl,
    source: 'custom',
    ...(typeof src.createdAt === 'string' && src.createdAt ? { createdAt: src.createdAt } : {}),
    ...(rev ? { rev } : {}),
  };
}

function parseManifestJson(text: string): DevotionalSketchAsset[] {
  try {
    const parsed = JSON.parse(text) as Partial<SketchManifestFile> | null;
    if (!parsed || !Array.isArray(parsed.items)) return [];
    const seen = new Set<string>();
    const out: DevotionalSketchAsset[] = [];
    for (const raw of parsed.items) {
      const clean = sanitizeSketchAsset(raw);
      if (clean && !seen.has(clean.id)) {
        seen.add(clean.id);
        out.push(clean);
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function readLocalCustomManifest(): Promise<DevotionalSketchAsset[]> {
  try {
    const raw = await fsp.readFile(resolveLocalManifestPath(), 'utf-8');
    return parseManifestJson(raw);
  } catch {
    return [];
  }
}

async function writeLocalCustomManifest(items: DevotionalSketchAsset[]): Promise<void> {
  const payload: SketchManifestFile = {
    version: 1,
    updatedAt: new Date().toISOString(),
    items,
  };
  await fsp.writeFile(resolveLocalManifestPath(), `${JSON.stringify(payload, null, 2)}\n`, 'utf-8');
}

async function readCloudCustomManifest(): Promise<DevotionalSketchAsset[]> {
  const bucket = getAdminStorageBucket();
  if (!bucket) return [];
  try {
    const file = bucket.file(CLOUD_MANIFEST_OBJECT);
    const [exists] = await file.exists();
    if (!exists) return [];
    const [buf] = await file.download();
    return parseManifestJson(buf.toString('utf-8'));
  } catch (err) {
    logEvent('warn', {
      route: 'sketch-store',
      errCode: 'cloud_manifest_read_failed',
      message: err instanceof Error ? err.message : 'Unable to read cloud sketch manifest',
    });
    return [];
  }
}

async function writeCloudCustomManifest(items: DevotionalSketchAsset[]): Promise<void> {
  const bucket = getAdminStorageBucket();
  if (!bucket) return;
  const payload: SketchManifestFile = {
    version: 1,
    updatedAt: new Date().toISOString(),
    items,
  };
  await bucket.file(CLOUD_MANIFEST_OBJECT).save(JSON.stringify(payload, null, 2), {
    resumable: false,
    contentType: 'application/json',
    metadata: {
      cacheControl: 'no-store',
    },
  });
}

function mergeCustomManifests(
  cloudItems: DevotionalSketchAsset[],
  localItems: DevotionalSketchAsset[],
): DevotionalSketchAsset[] {
  const byId = new Map<string, DevotionalSketchAsset>();
  for (const item of localItems) byId.set(item.id, item);
  for (const item of cloudItems) byId.set(item.id, item);
  return Array.from(byId.values()).sort((a, b) =>
    (b.createdAt || '').localeCompare(a.createdAt || ''),
  );
}

/**
 * Lists built-in devotional sketches plus all admin-uploaded custom theme sketches.
 */
export async function listAllDevotionalSketches(): Promise<DevotionalSketchAsset[]> {
  const cacheKey = process.env.BHAJAMI_DATA_DIR?.trim() || 'default';
  if (cachedList && cachedList.key === cacheKey && cachedList.expiresAt > Date.now()) {
    return cachedList.items;
  }

  const [cloudItems, localItems] = await Promise.all([
    readCloudCustomManifest(),
    readLocalCustomManifest(),
  ]);
  const customItems = mergeCustomManifests(cloudItems, localItems);
  const combined = [...BUILTIN_DEVOTIONAL_SKETCHES, ...customItems];

  cachedList = {
    key: cacheKey,
    expiresAt: Date.now() + SKETCH_CACHE_TTL_MS,
    items: combined,
  };
  return combined;
}

/**
 * Persists a converted custom sketch (`mask-<id>.png` + `mask-dark-<id>.png`) into
 * Cloud Storage (when configured) and the local sketch directory mirror (best-effort).
 */
export async function saveCustomSketch(params: {
  label: string;
  lightMaskPng: Buffer;
  darkMaskPng: Buffer;
}): Promise<{ sketch: DevotionalSketchAsset; total: number }> {
  if (!isValidPngBuffer(params.lightMaskPng) || !isValidPngBuffer(params.darkMaskPng)) {
    throw new Error('Light and dark sketch masks must be valid PNG images under 2 MB.');
  }

  const cleanLabel =
    params.label.trim().replace(/\s+/g, ' ').slice(0, 80) || 'Sri Sathya Sai Portrait';
  const id = buildCustomSketchId(cleanLabel);
  const createdAt = new Date().toISOString();
  const sketch: DevotionalSketchAsset = {
    id,
    label: cleanLabel,
    lightUrl: `/api/sketches/asset?id=${encodeURIComponent(id)}&variant=light`,
    darkUrl: `/api/sketches/asset?id=${encodeURIComponent(id)}&variant=dark`,
    source: 'custom',
    createdAt,
  };

  const lightName = `mask-${id}.png`;
  const darkName = `mask-dark-${id}.png`;
  const bucket = getAdminStorageBucket();

  if (bucket) {
    await Promise.all([
      bucket.file(`sketches/${lightName}`).save(params.lightMaskPng, {
        resumable: false,
        contentType: 'image/png',
        metadata: { cacheControl: 'public, max-age=31536000, immutable' },
      }),
      bucket.file(`sketches/${darkName}`).save(params.darkMaskPng, {
        resumable: false,
        contentType: 'image/png',
        metadata: { cacheControl: 'public, max-age=31536000, immutable' },
      }),
    ]);
    const existingCloud = await readCloudCustomManifest();
    const nextCloud = [sketch, ...existingCloud.filter((item) => item.id !== id)];
    await writeCloudCustomManifest(nextCloud);
  }

  // Best-effort local disk mirror (works on local Mac dev & BHAJAMI_DATA_DIR tests; skipped if read-only)
  try {
    const publicDir = resolvePublicSketchDir();
    if (publicDir) {
      await Promise.all([
        fsp.writeFile(path.join(publicDir, lightName), params.lightMaskPng),
        fsp.writeFile(path.join(publicDir, darkName), params.darkMaskPng),
      ]);
    }
    const existingLocal = await readLocalCustomManifest();
    const nextLocal = [sketch, ...existingLocal.filter((item) => item.id !== id)];
    await writeLocalCustomManifest(nextLocal);
  } catch (err) {
    if (!bucket) {
      throw err;
    }
    logEvent('warn', {
      route: 'sketch-store',
      errCode: 'local_sketch_mirror_skipped',
      message: err instanceof Error ? err.message : 'Unable to write local sketch mirror',
    });
  }

  invalidateSketchStoreCache();
  const all = await listAllDevotionalSketches();
  return { sketch, total: all.length };
}

/**
 * Deletes an admin-uploaded custom sketch from Cloud Storage and local disk.
 */
export async function deleteCustomSketch(rawId: string): Promise<{ id: string; total: number }> {
  const id = rawId.trim();
  if (!isValidCustomSketchId(id) || isValidDevotionalSketchId(id)) {
    throw new Error('Only custom uploaded sketches can be deleted.');
  }

  const lightName = `mask-${id}.png`;
  const darkName = `mask-dark-${id}.png`;
  const bucket = getAdminStorageBucket();

  if (bucket) {
    await Promise.all([
      bucket.file(`sketches/${lightName}`).delete({ ignoreNotFound: true }),
      bucket.file(`sketches/${darkName}`).delete({ ignoreNotFound: true }),
    ]);
    const existingCloud = await readCloudCustomManifest();
    const nextCloud = existingCloud.filter((item) => item.id !== id);
    await writeCloudCustomManifest(nextCloud);
  }

  try {
    const publicDir = resolvePublicSketchDir();
    if (publicDir) {
      await Promise.all([
        fsp.rm(path.join(publicDir, lightName), { force: true }),
        fsp.rm(path.join(publicDir, darkName), { force: true }),
      ]);
    }
    const existingLocal = await readLocalCustomManifest();
    const nextLocal = existingLocal.filter((item) => item.id !== id);
    await writeLocalCustomManifest(nextLocal);
  } catch {
    // Non-fatal on read-only cloud containers
  }

  invalidateSketchStoreCache();
  const all = await listAllDevotionalSketches();
  return { id, total: all.length };
}

/**
 * Reads a sketch PNG mask by ID and variant (`'light'` or `'dark'`) from local disk
 * or Firebase Cloud Storage.
 */
export async function readSketchMaskPng(
  rawId: string,
  variant: 'light' | 'dark',
): Promise<Buffer | null> {
  const id = rawId.trim();
  if (!isValidDevotionalSketchId(id) && !isValidCustomSketchId(id)) {
    return null;
  }
  const fileName = variant === 'dark' ? `mask-dark-${id}.png` : `mask-${id}.png`;

  const publicDir = resolvePublicSketchDir();
  if (publicDir) {
    try {
      return await fsp.readFile(path.join(publicDir, fileName));
    } catch {
      // Fall through to Cloud Storage
    }
  }

  const bucket = getAdminStorageBucket();
  if (bucket) {
    try {
      const file = bucket.file(`sketches/${fileName}`);
      const [exists] = await file.exists();
      if (exists) {
        const [buf] = await file.download();
        return buf;
      }
    } catch {
      // Fall through to null
    }
  }

  return null;
}
