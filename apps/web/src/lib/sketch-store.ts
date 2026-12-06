import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  BUILTIN_DEVOTIONAL_SKETCHES,
  isSafeSketchMaskUrl,
  isValidCustomSketchId,
  isValidDevotionalSketchId,
  normalizeSketchDeityTags,
  type DevotionalSketchAsset,
} from '@bhajami/shared';
import { getAdminStorageBucket } from './firebase-admin';
import { logEvent } from './logger';
import {
  deleteR2Object,
  getR2Object,
  getR2PublicUrl,
  isR2Configured,
  putR2Json,
  putR2Object,
} from './r2-client';

const MAX_PNG_BYTES = 2 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SKETCH_CACHE_TTL_MS = 60 * 1000;
const CLOUD_MANIFEST_OBJECT = 'sketches/manifest.json';

interface SketchManifestFile {
  version: 1;
  updatedAt: string;
  items: DevotionalSketchAsset[];
  builtinTags?: Record<string, string[]>;
  hiddenBuiltinIds?: string[];
}

interface ParsedSketchManifest {
  items: DevotionalSketchAsset[];
  builtinTags: Record<string, string[]>;
  hiddenBuiltinIds: string[];
}

let cachedList: { key: string; expiresAt: number; items: DevotionalSketchAsset[] } | null = null;
let inFlightSketchList: { key: string; promise: Promise<DevotionalSketchAsset[]> } | null = null;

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
  inFlightSketchList = null;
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
  const r2V = rev ? `?v=${rev}` : '';
  const r2Light = getR2PublicUrl(`sketches/mask-${id}.png`);
  const r2Dark = getR2PublicUrl(`sketches/mask-dark-${id}.png`);
  const lightUrl =
    r2Light && isSafeSketchMaskUrl(`${r2Light}${r2V}`)
      ? `${r2Light}${r2V}`
      : `/api/sketches/asset?id=${encodeURIComponent(id)}&variant=light${vSuffix}`;
  const darkUrl =
    r2Dark && isSafeSketchMaskUrl(`${r2Dark}${r2V}`)
      ? `${r2Dark}${r2V}`
      : `/api/sketches/asset?id=${encodeURIComponent(id)}&variant=dark${vSuffix}`;
  if (!isSafeSketchMaskUrl(lightUrl) || !isSafeSketchMaskUrl(darkUrl)) return null;
  const deityTags = normalizeSketchDeityTags(src.deityTags);
  return {
    id,
    label,
    lightUrl,
    darkUrl,
    source: 'custom',
    ...(typeof src.createdAt === 'string' && src.createdAt ? { createdAt: src.createdAt } : {}),
    ...(rev ? { rev } : {}),
    ...(deityTags.length > 0 ? { deityTags } : {}),
  };
}

function sanitizeBuiltinTags(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string[]> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const cleanId = key.trim();
    if (!isValidDevotionalSketchId(cleanId)) continue;
    const tags = normalizeSketchDeityTags(val);
    if (tags.length > 0) {
      out[cleanId] = tags;
    }
  }
  return out;
}

function sanitizeHiddenBuiltinIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const cleanId = entry.trim();
    if (!isValidDevotionalSketchId(cleanId) || seen.has(cleanId)) continue;
    seen.add(cleanId);
    out.push(cleanId);
  }
  return out;
}

function parseManifestData(text: string): ParsedSketchManifest {
  try {
    const parsed = JSON.parse(text) as Partial<SketchManifestFile> | null;
    if (!parsed) return { items: [], builtinTags: {}, hiddenBuiltinIds: [] };
    const seen = new Set<string>();
    const items: DevotionalSketchAsset[] = [];
    if (Array.isArray(parsed.items)) {
      for (const raw of parsed.items) {
        const clean = sanitizeSketchAsset(raw);
        if (clean && !seen.has(clean.id)) {
          seen.add(clean.id);
          items.push(clean);
        }
      }
    }
    return {
      items,
      builtinTags: sanitizeBuiltinTags(parsed.builtinTags),
      hiddenBuiltinIds: sanitizeHiddenBuiltinIds(parsed.hiddenBuiltinIds),
    };
  } catch {
    return { items: [], builtinTags: {}, hiddenBuiltinIds: [] };
  }
}

function buildManifestPayload(data: ParsedSketchManifest): SketchManifestFile {
  const cleanTags = sanitizeBuiltinTags(data.builtinTags);
  const cleanHidden = sanitizeHiddenBuiltinIds(data.hiddenBuiltinIds);
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    items: data.items,
    ...(Object.keys(cleanTags).length > 0 ? { builtinTags: cleanTags } : {}),
    ...(cleanHidden.length > 0 ? { hiddenBuiltinIds: cleanHidden } : {}),
  };
}

async function readLocalManifestData(): Promise<ParsedSketchManifest> {
  try {
    const raw = await fsp.readFile(resolveLocalManifestPath(), 'utf-8');
    return parseManifestData(raw);
  } catch {
    return { items: [], builtinTags: {}, hiddenBuiltinIds: [] };
  }
}

async function writeLocalManifestData(data: ParsedSketchManifest): Promise<void> {
  const payload = buildManifestPayload(data);
  await fsp.writeFile(resolveLocalManifestPath(), `${JSON.stringify(payload, null, 2)}\n`, 'utf-8');
}

async function publishSketchManifestToR2(data: ParsedSketchManifest): Promise<void> {
  if (!isR2Configured()) return;
  try {
    const payload = buildManifestPayload(data);
    await putR2Json(
      CLOUD_MANIFEST_OBJECT,
      payload,
      'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
    );
  } catch (err) {
    logEvent('warn', {
      route: 'sketch-store',
      errCode: 'r2_sketch_manifest_write_failed',
      message: err instanceof Error ? err.message : 'Unable to write R2 sketch manifest',
    });
  }
}

async function readCloudManifestWithGeneration(): Promise<{
  data: ParsedSketchManifest;
  generation: number | string;
}> {
  const bucket = getAdminStorageBucket();
  if (!bucket) {
    if (isR2Configured()) {
      const r2Buf = await getR2Object(CLOUD_MANIFEST_OBJECT).catch(() => null);
      if (r2Buf) {
        return { data: parseManifestData(r2Buf.toString('utf-8')), generation: 0 };
      }
    }
    return { data: { items: [], builtinTags: {}, hiddenBuiltinIds: [] }, generation: 0 };
  }
  try {
    const file = bucket.file(CLOUD_MANIFEST_OBJECT);
    const [exists] = await file.exists();
    if (!exists) return { data: { items: [], builtinTags: {}, hiddenBuiltinIds: [] }, generation: 0 };
    const [[meta], [buf]] = await Promise.all([file.getMetadata(), file.download()]);
    const gen = meta?.generation ?? 0;
    return { data: parseManifestData(buf.toString('utf-8')), generation: gen };
  } catch (err) {
    logEvent('warn', {
      route: 'sketch-store',
      errCode: 'cloud_manifest_read_failed',
      message: err instanceof Error ? err.message : 'Unable to read cloud sketch manifest',
    });
    return { data: { items: [], builtinTags: {}, hiddenBuiltinIds: [] }, generation: 0 };
  }
}

async function readCloudManifestData(): Promise<ParsedSketchManifest> {
  const { data } = await readCloudManifestWithGeneration();
  return data;
}

async function updateCloudManifestAtomically(
  mutator: (current: ParsedSketchManifest) => ParsedSketchManifest,
  maxAttempts = 3,
): Promise<void> {
  const bucket = getAdminStorageBucket();
  if (!bucket) return;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const { data, generation } = await readCloudManifestWithGeneration();
    const next = mutator(data);
    const payload = buildManifestPayload(next);
    try {
      await bucket.file(CLOUD_MANIFEST_OBJECT).save(JSON.stringify(payload, null, 2), {
        resumable: false,
        contentType: 'application/json',
        preconditionOpts: { ifGenerationMatch: Number(generation) || 0 },
        metadata: {
          cacheControl: 'no-store',
        },
      });
      await publishSketchManifestToR2(next);
      return;
    } catch (err) {
      const code = (err as { code?: number })?.code;
      if (code === 412 && attempt < maxAttempts) {
        continue;
      }
      throw err;
    }
  }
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
 * Lists built-in devotional sketches (with persisted deity tags & hidden exclusions)
 * plus all admin-uploaded custom theme sketches.
 */
export async function listAllDevotionalSketches(): Promise<DevotionalSketchAsset[]> {
  const cacheKey = process.env.BHAJAMI_DATA_DIR?.trim() || 'default';
  if (cachedList && cachedList.key === cacheKey && cachedList.expiresAt > Date.now()) {
    return cachedList.items;
  }

  if (inFlightSketchList && inFlightSketchList.key === cacheKey) {
    return inFlightSketchList.promise;
  }

  const loadPromise = (async (): Promise<DevotionalSketchAsset[]> => {
    const hasBucket = Boolean(getAdminStorageBucket());
    const [cloudData, localData] = await Promise.all([
      readCloudManifestData(),
      readLocalManifestData(),
    ]);

    const activeBuiltinTags =
      hasBucket && (Object.keys(cloudData.builtinTags).length > 0 || cloudData.items.length > 0)
        ? cloudData.builtinTags
        : { ...localData.builtinTags, ...cloudData.builtinTags };
    const activeHiddenSet = new Set<string>(
      hasBucket && (cloudData.hiddenBuiltinIds.length > 0 || cloudData.items.length > 0)
        ? cloudData.hiddenBuiltinIds
        : [...localData.hiddenBuiltinIds, ...cloudData.hiddenBuiltinIds],
    );

    const visibleBuiltins: DevotionalSketchAsset[] = BUILTIN_DEVOTIONAL_SKETCHES.filter(
      (item) => !activeHiddenSet.has(item.id),
    ).map((item) => {
      const tags = activeBuiltinTags[item.id];
      return tags && tags.length > 0 ? { ...item, deityTags: tags } : item;
    });

    const customItems = mergeCustomManifests(cloudData.items, localData.items);
    const combined = [...visibleBuiltins, ...customItems];

    cachedList = {
      key: cacheKey,
      expiresAt: Date.now() + SKETCH_CACHE_TTL_MS,
      items: combined,
    };
    return combined;
  })();

  inFlightSketchList = { key: cacheKey, promise: loadPromise };
  try {
    return await loadPromise;
  } finally {
    if (inFlightSketchList?.promise === loadPromise) {
      inFlightSketchList = null;
    }
  }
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
  const r2Light = getR2PublicUrl(`sketches/mask-${id}.png`);
  const r2Dark = getR2PublicUrl(`sketches/mask-dark-${id}.png`);
  const sketch: DevotionalSketchAsset = {
    id,
    label: cleanLabel,
    lightUrl:
      r2Light && isSafeSketchMaskUrl(r2Light)
        ? r2Light
        : `/api/sketches/asset?id=${encodeURIComponent(id)}&variant=light`,
    darkUrl:
      r2Dark && isSafeSketchMaskUrl(r2Dark)
        ? r2Dark
        : `/api/sketches/asset?id=${encodeURIComponent(id)}&variant=dark`,
    source: 'custom',
    createdAt,
  };

  const lightName = `mask-${id}.png`;
  const darkName = `mask-dark-${id}.png`;
  const bucket = getAdminStorageBucket();

  if (isR2Configured()) {
    await Promise.all([
      putR2Object({
        key: `sketches/${lightName}`,
        body: params.lightMaskPng,
        contentType: 'image/png',
        cacheControl: 'public, max-age=31536000, immutable',
      }),
      putR2Object({
        key: `sketches/${darkName}`,
        body: params.darkMaskPng,
        contentType: 'image/png',
        cacheControl: 'public, max-age=31536000, immutable',
      }),
    ]);
  }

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
    await updateCloudManifestAtomically((existingCloud) => ({
      ...existingCloud,
      items: [sketch, ...existingCloud.items.filter((item) => item.id !== id)],
    }));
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
    const existingLocal = await readLocalManifestData();
    await writeLocalManifestData({
      ...existingLocal,
      items: [sketch, ...existingLocal.items.filter((item) => item.id !== id)],
    });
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
 * Atomically updates deity tags for one or more portraits (custom or built-in).
 * Empty tag lists remove the `deityTags` constraint so the portrait becomes Untagged (usable anywhere).
 */
export async function updateSketchDeityTagsBatch(
  rawUpdates: Record<string, unknown>,
): Promise<{ updatedCount: number; total: number; sketches: DevotionalSketchAsset[] }> {
  const entries = Object.entries(rawUpdates);
  if (entries.length === 0) {
    throw new Error('At least one portrait update is required.');
  }

  const normalizedUpdates = new Map<string, string[]>();
  for (const [rawId, rawTags] of entries) {
    const id = rawId.trim();
    if (!isValidDevotionalSketchId(id) && !isValidCustomSketchId(id)) {
      throw new Error(`Invalid portrait id "${rawId}".`);
    }
    normalizedUpdates.set(id, normalizeSketchDeityTags(rawTags));
  }

  const applyToManifest = (manifest: ParsedSketchManifest): ParsedSketchManifest => {
    const nextBuiltinTags = { ...manifest.builtinTags };
    const nextItems = manifest.items.map((item) => {
      const updated = normalizedUpdates.get(item.id);
      if (!updated) return item;
      const copy: DevotionalSketchAsset = { ...item };
      if (updated.length > 0) {
        copy.deityTags = updated;
      } else {
        delete copy.deityTags;
      }
      return copy;
    });

    for (const [id, tags] of normalizedUpdates.entries()) {
      if (isValidDevotionalSketchId(id)) {
        if (tags.length > 0) {
          nextBuiltinTags[id] = tags;
        } else {
          delete nextBuiltinTags[id];
        }
      }
    }

    return {
      items: nextItems,
      builtinTags: nextBuiltinTags,
      hiddenBuiltinIds: manifest.hiddenBuiltinIds,
    };
  };

  const bucket = getAdminStorageBucket();
  if (bucket) {
    await updateCloudManifestAtomically(applyToManifest);
  }

  try {
    const existingLocal = await readLocalManifestData();
    await writeLocalManifestData(applyToManifest(existingLocal));
  } catch (err) {
    if (!bucket) throw err;
    logEvent('warn', {
      route: 'sketch-store',
      errCode: 'local_manifest_tag_sync_skipped',
      message: err instanceof Error ? err.message : 'Unable to write local manifest tags',
    });
  }

  invalidateSketchStoreCache();
  const sketches = await listAllDevotionalSketches();
  return {
    updatedCount: normalizedUpdates.size,
    total: sketches.length,
    sketches,
  };
}

/**
 * Deletes an admin-uploaded custom sketch (from Cloud Storage + local disk)
 * or hides a built-in portrait from the active portrait pool via `hiddenBuiltinIds`.
 */
export async function deleteCustomSketch(rawId: string): Promise<{ id: string; total: number }> {
  const id = rawId.trim();
  const isBuiltin = isValidDevotionalSketchId(id);
  const isCustom = !isBuiltin && isValidCustomSketchId(id);
  if (!isBuiltin && !isCustom) {
    throw new Error('Invalid sketch id.');
  }

  const bucket = getAdminStorageBucket();

  if (isBuiltin) {
    const applyHide = (manifest: ParsedSketchManifest): ParsedSketchManifest => {
      const nextBuiltinTags = { ...manifest.builtinTags };
      delete nextBuiltinTags[id];
      const nextHidden = manifest.hiddenBuiltinIds.includes(id)
        ? manifest.hiddenBuiltinIds
        : [...manifest.hiddenBuiltinIds, id];
      return {
        items: manifest.items,
        builtinTags: nextBuiltinTags,
        hiddenBuiltinIds: nextHidden,
      };
    };

    if (bucket) {
      await updateCloudManifestAtomically(applyHide);
    }

    try {
      const existingLocal = await readLocalManifestData();
      await writeLocalManifestData(applyHide(existingLocal));
    } catch (err) {
      if (!bucket) throw err;
    }

    invalidateSketchStoreCache();
    const all = await listAllDevotionalSketches();
    return { id, total: all.length };
  }

  const lightName = `mask-${id}.png`;
  const darkName = `mask-dark-${id}.png`;

  if (isR2Configured()) {
    await Promise.all([
      deleteR2Object(`sketches/${lightName}`),
      deleteR2Object(`sketches/${darkName}`),
    ]);
  }

  if (bucket) {
    await Promise.all([
      bucket.file(`sketches/${lightName}`).delete({ ignoreNotFound: true }),
      bucket.file(`sketches/${darkName}`).delete({ ignoreNotFound: true }),
    ]);
    await updateCloudManifestAtomically((existingCloud) => ({
      ...existingCloud,
      items: existingCloud.items.filter((item) => item.id !== id),
    }));
  }

  try {
    const publicDir = resolvePublicSketchDir();
    if (publicDir) {
      await Promise.all([
        fsp.rm(path.join(publicDir, lightName), { force: true }),
        fsp.rm(path.join(publicDir, darkName), { force: true }),
      ]);
    }
    const existingLocal = await readLocalManifestData();
    await writeLocalManifestData({
      ...existingLocal,
      items: existingLocal.items.filter((item) => item.id !== id),
    });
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

  if (isR2Configured()) {
    const r2Buf = await getR2Object(`sketches/${fileName}`).catch(() => null);
    if (r2Buf) return r2Buf;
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
