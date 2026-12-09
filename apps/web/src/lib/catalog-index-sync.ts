import crypto from 'node:crypto';
import {
  getMissingBhajanFields,
  isPlaceholderLyricsSet,
  isSpecialOrInstrumentalTrack,
  normalizeCanonicalTempo,
  normalizeLyricsSetScript,
  type Bhajan,
  type BhajanIndexEntry,
  type CatalogIndexShardDoc,
  type CatalogMetaDoc,
  type CatalogStats,
} from '@bhajami/shared';
import { getAdminFirestore } from './firebase-admin';
import {
  fetchCatalogIndexShards,
  fetchCatalogMeta,
  fromFirestoreFields,
  hasCloudConfig,
  invalidateCloudCatalogCaches,
  parseBhajanRecord,
  toFirestoreFields,
} from './firestore-rest';
import { logEvent } from './logger';
import { isR2Configured, publishCatalogBundleToR2 } from './r2-client';

export const INDEX_SYNC_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes
export const MAX_SHARD_BYTES = 345_000;
const DELETE_PREFIX = 'del:';

const REST_PROJECT_ID = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'saibhajanverse';
const REST_API_KEY = process.env.NEXT_PUBLIC_FIREBASE_API_KEY || '';
const REST_BASE_DOC_URL = `https://firestore.googleapis.com/v1/projects/${REST_PROJECT_ID}/databases/(default)/documents`;

let activeFlushPromise: Promise<IndexSyncOutcome> | null = null;

export interface IndexSyncOutcome {
  mode: 'flushed' | 'queued' | 'skipped';
  version?: number;
  pendingCount: number;
  modifiedShardCount?: number;
  reason?: string;
}

function withRestKey(url: string): string {
  if (!REST_API_KEY) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}key=${encodeURIComponent(REST_API_KEY)}`;
}

function parseIsoMs(val?: string | null): number {
  if (!val || typeof val !== 'string') return Number.NaN;
  return Date.parse(val);
}

/**
 * Pure decision helper: determines whether an admin catalog mutation should
 * patch Firestore shards immediately or queue in `catalogMeta/latest.pendingBhajanIds`.
 *
 * Patches immediately when `forceFlush` is true OR at least `cooldownMs` (default 30 min)
 * have elapsed since both the last index publish (`meta.updatedAt`) and the last recorded
 * admin mutation (`meta.lastAdminChangeAt`).
 */
export function decideIndexSyncMode(
  meta: Pick<CatalogMetaDoc, 'updatedAt' | 'lastAdminChangeAt'>,
  nowMs: number,
  options?: { forceFlush?: boolean; cooldownMs?: number },
): 'flush_now' | 'queue_pending' {
  if (options?.forceFlush) return 'flush_now';
  const cooldown = options?.cooldownMs ?? INDEX_SYNC_COOLDOWN_MS;
  const lastSyncMs = parseIsoMs(meta.updatedAt);
  const lastChangeMs = parseIsoMs(meta.lastAdminChangeAt);

  if (!Number.isFinite(lastSyncMs)) return 'flush_now';
  if (nowMs - lastSyncMs < cooldown) return 'queue_pending';
  if (Number.isFinite(lastChangeMs) && nowMs - lastChangeMs < cooldown) {
    return 'queue_pending';
  }
  return 'flush_now';
}

/**
 * Returns true when queued admin mutations exist AND at least `cooldownMs` (default 30 min)
 * of quiet time have elapsed since the last admin edit (`meta.lastAdminChangeAt`).
 */
export function shouldAutoFlushPending(
  meta: Pick<CatalogMetaDoc, 'pendingBhajanIds' | 'lastAdminChangeAt' | 'updatedAt'>,
  nowMs: number,
  cooldownMs = INDEX_SYNC_COOLDOWN_MS,
): boolean {
  const pending = meta.pendingBhajanIds ?? [];
  if (pending.length === 0) return false;
  const lastChangeMs = parseIsoMs(meta.lastAdminChangeAt || meta.updatedAt);
  if (!Number.isFinite(lastChangeMs)) return true;
  return nowMs - lastChangeMs >= cooldownMs;
}

export const SEARCH_TEXT_MAX_CHARS = 800;

/**
 * Builds up to 800 chars of normalized title, deity, raga, and deduplicated lyric lines across scripts.
 */
export function buildBhajanSearchText(bhajan: Bhajan): string {
  const uniqueLines: string[] = [];
  const seenNorm = new Set<string>();
  for (const lset of bhajan.lyricsSets ?? []) {
    for (const rawLine of lset.lines ?? []) {
      const cleaned = String(rawLine || '').replace(/\s+/g, ' ').trim();
      if (!cleaned) continue;
      const norm = cleaned.toLowerCase();
      if (seenNorm.has(norm)) continue;
      seenNorm.add(norm);
      uniqueLines.push(cleaned);
    }
  }
  const deityStr = bhajan.deity ?? '';
  const deitySearch =
    deityStr.toLowerCase().includes('hanuman') && !bhajan.title.toLowerCase().includes('anjaneya')
      ? `${deityStr} Anjaneya`
      : deityStr;
  const headerRaw = [bhajan.title, deitySearch, bhajan.raga?.name ?? '']
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const lyricsRaw = uniqueLines.join(' | ').replace(/\s+/g, ' ').trim();
  const searchRaw = [headerRaw, lyricsRaw].filter(Boolean).join(' | ');
  return searchRaw.slice(0, SEARCH_TEXT_MAX_CHARS).trim();
}

const MAX_INDEX_ROMAN_LINES = 120;

/**
 * Extracts authentic Roman lyric lines for the Tier-A1 universal index so Roman lyrics
 * render instantaneously from local cache without an extra detail request.
 */
export function extractAuthenticRomanLines(bhajan: Bhajan): string[] | undefined {
  if (bhajan.lyricsMissing === true) return undefined;
  const sets = bhajan.lyricsSets ?? [];
  for (const rawSet of sets) {
    if (!rawSet || !Array.isArray(rawSet.lines) || rawSet.lines.length === 0) continue;
    if (isPlaceholderLyricsSet(rawSet)) continue;
    const normalized = normalizeLyricsSetScript(rawSet);
    if (normalized.script !== 'roman') continue;
    const cleanLines = normalized.lines
      .map((l) => String(l || '').trim())
      .filter(Boolean)
      .slice(0, MAX_INDEX_ROMAN_LINES);
    if (cleanLines.length > 0) return cleanLines;
  }
  return undefined;
}

/** Projects a full `Bhajan` record to a compact `BhajanIndexEntry` matching `index_builder.py`. */
export function projectBhajanForShard(bhajan: Bhajan): BhajanIndexEntry {
  const deityStr = bhajan.deity ?? '';
  const searchText = buildBhajanSearchText(bhajan);

  const tokenSet: string[] = [];
  const seen = new Set<string>();
  const addTokensFrom = (raw: string) => {
    for (const w of raw.toLowerCase().replace(/[^a-z0-9\s]+/g, ' ').split(/\s+/)) {
      if (w && !seen.has(w)) {
        seen.add(w);
        tokenSet.push(w);
      }
    }
  };
  addTokensFrom(bhajan.title);
  for (const alias of bhajan.slugAliases ?? []) {
    addTokensFrom(alias.replace(/-/g, ' '));
  }

  const allRecs = [...(bhajan.recordings ?? []), ...(bhajan.addedRecordings ?? [])];
  const hasDirectAudio = allRecs.some(
    (rec) =>
      !rec.youtubeVideoId?.trim() &&
      !(rec.externalUrl && /(?:youtube\.com|youtu\.be)/i.test(rec.externalUrl)) &&
      Boolean(rec.localPath?.trim() || rec.externalUrl?.trim()),
  );
  const missingFields = bhajan.missingFields ?? getMissingBhajanFields(bhajan);
  const lyricsMissing = bhajan.lyricsMissing === true || missingFields.includes('lyrics');
  const ragaName = bhajan.raga?.name?.trim();
  const beat = bhajan.beat?.trim();
  const canonicalTempo = normalizeCanonicalTempo(bhajan.tempo);
  const gentsPitchRaw = bhajan.gentsPitchRaw?.trim() || bhajan.gentsPitch?.raw?.trim();
  const ladiesPitchRaw = bhajan.ladiesPitchRaw?.trim() || bhajan.ladiesPitch?.raw?.trim();

  const entry: BhajanIndexEntry = {
    id: bhajan.id,
    slug: bhajan.slug || bhajan.id,
    title: bhajan.title,
    searchText,
    phoneticTokens: tokenSet.slice(0, 18),
    lyricsMissing,
    matchStatus: bhajan.matchStatus ?? 'verified',
    missingFields,
    recordingCount: allRecs.length,
    hasDirectAudio,
    metadataSource: bhajan.metadataSource ?? 'community_contributed',
  };

  if (bhajan.practiceAudioUrl?.trim()) entry.hasPracticeAudio = true;
  if (bhajan.hasLyricSync || bhajan.lyricSyncUrl?.trim()) entry.hasLyricSync = true;
  if (Array.isArray(bhajan.moodTags) && bhajan.moodTags.length > 0) {
    entry.moodTags = bhajan.moodTags.slice(0, 3);
  }
  if (bhajan.timeOfDay) entry.timeOfDay = bhajan.timeOfDay;
  if (bhajan.difficultyLevel) entry.difficultyLevel = bhajan.difficultyLevel;
  if (typeof bhajan.difficultyScore === 'number' && Number.isFinite(bhajan.difficultyScore)) {
    entry.difficultyScore = Math.round(bhajan.difficultyScore * 100) / 100;
  }
  if (bhajan.trackType && bhajan.trackType !== 'bhajan') entry.trackType = bhajan.trackType;
  if (deityStr.trim()) entry.deity = deityStr.trim();
  if (bhajan.language?.trim()) entry.language = bhajan.language.trim();
  if (ragaName && !/^pending sai rhythms sync$/i.test(ragaName)) entry.ragaName = ragaName;
  if (beat && !beat.toLowerCase().includes('(est.)')) entry.beat = beat;
  if (canonicalTempo) entry.tempo = canonicalTempo;
  if (gentsPitchRaw && !bhajan.isEstimated) entry.gentsPitchRaw = gentsPitchRaw;
  if (ladiesPitchRaw && !bhajan.isEstimated) entry.ladiesPitchRaw = ladiesPitchRaw;
  const romanLines = extractAuthenticRomanLines(bhajan);
  if (romanLines && romanLines.length > 0) entry.romanLines = romanLines;
  if (bhajan.slugAliases?.length) entry.slugAliases = [...bhajan.slugAliases];
  if (bhajan.updatedAt) entry.updatedAt = bhajan.updatedAt;

  return entry;
}

function shardByteLength(shard: CatalogIndexShardDoc): number {
  return Buffer.byteLength(JSON.stringify(shard), 'utf8');
}

export function computeIndexHashFromEntries(entries: readonly BhajanIndexEntry[]): string {
  const hash = crypto.createHash('sha256');
  const sorted = [...entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const e of sorted) {
    hash.update(`${e.id}|${e.title}|${e.ragaName ?? ''}|${e.tempo ?? ''}|${e.updatedAt ?? ''}\n`);
  }
  return hash.digest('hex').slice(0, 16);
}

/**
 * Pure incremental shard patcher: applies a set of upserts and deletes across existing
 * `CatalogIndexShardDoc` shards, respecting the `345 KB` shard limit and returning ONLY
 * the shards that actually changed plus the next `CatalogMetaDoc`.
 */
export function applyIncrementalShardMutations(params: {
  meta: CatalogMetaDoc;
  shards: readonly CatalogIndexShardDoc[];
  upserts: ReadonlyMap<string, BhajanIndexEntry>;
  deletes: ReadonlySet<string>;
  nowIso: string;
  maxShardBytes?: number;
}): {
  nextMeta: CatalogMetaDoc;
  modifiedShards: CatalogIndexShardDoc[];
} {
  const { meta, shards, upserts, deletes, nowIso } = params;
  const maxBytes = params.maxShardBytes ?? MAX_SHARD_BYTES;
  const nextVersion = (Number(meta.version) || 0) + 1;

  const workingShards: CatalogIndexShardDoc[] = shards.map((s) => ({
    shardId: s.shardId,
    version: s.version,
    count: s.entries?.length ?? 0,
    entries: [...(s.entries ?? [])],
  }));

  const modifiedIds = new Set<string>();
  const remainingUpserts = new Map<string, BhajanIndexEntry>(upserts);

  // Pass 1: Apply deletes and in-place updates across existing shards
  for (const shard of workingShards) {
    let changed = false;
    const nextEntries: BhajanIndexEntry[] = [];

    for (const entry of shard.entries) {
      if (deletes.has(entry.id)) {
        changed = true;
        continue;
      }
      const replacement = remainingUpserts.get(entry.id);
      if (replacement) {
        nextEntries.push(replacement);
        remainingUpserts.delete(entry.id);
        changed = true;
      } else {
        nextEntries.push(entry);
      }
    }

    if (changed) {
      const candidateShard: CatalogIndexShardDoc = {
        shardId: shard.shardId,
        version: nextVersion,
        count: nextEntries.length,
        entries: nextEntries,
      };
      // If an in-place edit pushed this shard past the byte cap, overflow the newly updated item(s)
      if (shardByteLength(candidateShard) > maxBytes) {
        const overflowed: BhajanIndexEntry[] = [];
        while (nextEntries.length > 1 && shardByteLength({ ...candidateShard, count: nextEntries.length, entries: nextEntries }) > maxBytes) {
          const popped = nextEntries.pop()!;
          overflowed.push(popped);
        }
        for (const item of overflowed) {
          remainingUpserts.set(item.id, item);
        }
        candidateShard.count = nextEntries.length;
        candidateShard.entries = nextEntries;
      }
      shard.version = candidateShard.version;
      shard.count = candidateShard.count;
      shard.entries = candidateShard.entries;
      modifiedIds.add(shard.shardId);
    }
  }

  // Pass 2: Append brand-new or overflowed entries to the last shard, or allocate a new shard
  const shardIds = workingShards.map((s) => s.shardId);
  const newEntriesList = Array.from(remainingUpserts.values());
  for (const entry of newEntriesList) {
    let placed = false;
    if (workingShards.length > 0) {
      const last = workingShards[workingShards.length - 1];
      const candidateEntries = [...last.entries, entry];
      const candidateShard: CatalogIndexShardDoc = {
        shardId: last.shardId,
        version: nextVersion,
        count: candidateEntries.length,
        entries: candidateEntries,
      };
      if (candidateEntries.length <= 1900 && shardByteLength(candidateShard) <= maxBytes) {
        last.version = nextVersion;
        last.count = candidateEntries.length;
        last.entries = candidateEntries;
        modifiedIds.add(last.shardId);
        placed = true;
      }
    }
    if (!placed) {
      const nextNum = String(workingShards.length + 1).padStart(3, '0');
      const newShardId = `v${nextVersion}_shard_${nextNum}`;
      const newShard: CatalogIndexShardDoc = {
        shardId: newShardId,
        version: nextVersion,
        count: 1,
        entries: [entry],
      };
      workingShards.push(newShard);
      shardIds.push(newShardId);
      modifiedIds.add(newShardId);
    }
  }

  // Recompute accurate top-level catalog stats from all entries
  const allEntries = workingShards.flatMap((s) => s.entries);
  let verifiedCount = 0;
  let missingLyricsCount = 0;
  let needsVerificationCount = 0;
  let missingTempoCount = 0;
  for (const e of allEntries) {
    if (e.metadataSource === 'sairhythms_verified') verifiedCount++;
    if (!isSpecialOrInstrumentalTrack(e)) {
      if (e.lyricsMissing || e.missingFields?.includes('lyrics')) {
        missingLyricsCount++;
      }
      if (!normalizeCanonicalTempo(e.tempo)) {
        missingTempoCount++;
      }
    }
    if (e.matchStatus === 'needs_verification') needsVerificationCount++;
  }

  const nextStats: CatalogStats = {
    ...meta.stats,
    totalBhajans: allEntries.length,
    verifiedSaiRhythmsCount: verifiedCount,
    missingLyricsCount,
    needsVerificationCount,
    missingTempoCount,
  };

  const changedBhajanIds = Array.from(
    new Set([...upserts.keys(), ...deletes]),
  ).slice(0, 200);

  const nextMeta: CatalogMetaDoc = {
    version: nextVersion,
    totalBhajans: allEntries.length,
    indexHash: computeIndexHashFromEntries(allEntries),
    shardIds,
    ...(meta.devaShardIds?.length ? { devaShardIds: meta.devaShardIds } : {}),
    stats: nextStats,
    updatedAt: nowIso,
    lastAdminChangeAt: nowIso,
    pendingBhajanIds: [],
    changedBhajanIds,
  };

  const modifiedShards = workingShards.filter((s) => modifiedIds.has(s.shardId));
  return { nextMeta, modifiedShards };
}

function mergePendingTokenList(
  existing: readonly string[] | undefined,
  additions: readonly string[],
): string[] {
  const byBhajanId = new Map<string, string>();
  for (const raw of [...(existing ?? []), ...additions]) {
    const clean = String(raw || '').trim();
    if (!clean) continue;
    const baseId = clean.startsWith(DELETE_PREFIX) ? clean.slice(DELETE_PREFIX.length) : clean;
    if (baseId) byBhajanId.set(baseId, clean);
  }
  return Array.from(byBhajanId.values());
}

async function writeDocViaRest(
  collection: string,
  docId: string,
  data: Record<string, unknown>,
  idToken: string,
): Promise<void> {
  const url = withRestKey(
    `${REST_BASE_DOC_URL}/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`,
  );
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields: toFirestoreFields(data) }),
    cache: 'no-store',
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`Firestore REST write failed for ${collection}/${docId} (HTTP ${res.status})`);
  }
}

async function fetchBhajanDocForPatch(
  bhajanId: string,
  idToken?: string | null,
): Promise<Bhajan | null> {
  const db = getAdminFirestore();
  if (db) {
    const snap = await db.collection('bhajans').doc(bhajanId).get();
    if (!snap.exists) return null;
    return parseBhajanRecord(snap.id, snap.data() ?? {});
  }
  const url = withRestKey(`${REST_BASE_DOC_URL}/bhajans/${encodeURIComponent(bhajanId)}`);
  const headers: Record<string, string> = {};
  if (idToken) headers.Authorization = `Bearer ${idToken}`;
  const res = await fetch(url, { headers, cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (res.status === 404) return null;
  if (!res.ok) return null;
  const raw = (await res.json()) as { fields?: Record<string, unknown> };
  if (!raw.fields) return null;
  const plain = fromFirestoreFields(raw.fields as Parameters<typeof fromFirestoreFields>[0]);
  return parseBhajanRecord(bhajanId, plain);
}

export async function readCurrentMetaAndShards(): Promise<{
  meta: CatalogMetaDoc | null;
  shards: CatalogIndexShardDoc[];
}> {
  const db = getAdminFirestore();
  if (db) {
    const metaSnap = await db.collection('catalogMeta').doc('latest').get();
    if (!metaSnap.exists) return { meta: null, shards: [] };
    const meta = metaSnap.data() as CatalogMetaDoc;
    const shardIds = Array.isArray(meta.shardIds) ? meta.shardIds : [];
    const snaps = await Promise.all(
      shardIds.map((sid) => db.collection('catalogIndexShards').doc(sid).get()),
    );
    const shards = snaps.filter((s) => s.exists).map((s) => s.data() as CatalogIndexShardDoc);
    return { meta, shards };
  }
  const meta = await fetchCatalogMeta();
  if (!meta) return { meta: null, shards: [] };
  const shards = await fetchCatalogIndexShards(meta.shardIds);
  return { meta, shards };
}

async function executeShardFlush(params: {
  meta: CatalogMetaDoc;
  shards: CatalogIndexShardDoc[];
  pendingTokens: readonly string[];
  idToken?: string | null;
}): Promise<IndexSyncOutcome> {
  const { meta, shards, pendingTokens, idToken } = params;
  const db = getAdminFirestore();
  if (!db && !idToken) {
    return { mode: 'skipped', pendingCount: pendingTokens.length, reason: 'no_admin_credentials' };
  }

  const upserts = new Map<string, BhajanIndexEntry>();
  const upsertedDocs: Bhajan[] = [];
  const deletes = new Set<string>();

  await Promise.all(
    pendingTokens.map(async (token) => {
      if (token.startsWith(DELETE_PREFIX)) {
        const id = token.slice(DELETE_PREFIX.length);
        if (id) deletes.add(id);
        return;
      }
      const doc = await fetchBhajanDocForPatch(token, idToken);
      if (doc) {
        upsertedDocs.push(doc);
        upserts.set(doc.id, projectBhajanForShard(doc));
      } else {
        deletes.add(token);
      }
    }),
  );

  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const { nextMeta, modifiedShards } = applyIncrementalShardMutations({
    meta,
    shards,
    upserts,
    deletes,
    nowIso,
  });

  if (db) {
    const metaRef = db.collection('catalogMeta').doc('latest');
    const leaseMs = 90_000;
    const nowMs = Date.now();
    // Acquire monotone epoch lease inside a Firestore transaction to prevent concurrent flush races
    const leaseAcquired = await db.runTransaction(async (tx) => {
      const snap = await tx.get(metaRef);
      const current = (snap.data() as (CatalogMetaDoc & { flushLockUntil?: number }) | undefined) ?? null;
      if (!current || Number(current.version || 0) !== Number(meta.version || 0)) {
        return false;
      }
      if (typeof current.flushLockUntil === 'number' && current.flushLockUntil > nowMs) {
        return false;
      }
      tx.set(metaRef, { ...current, flushLockUntil: nowMs + leaseMs }, { merge: true });
      return true;
    });
    if (!leaseAcquired) {
      return {
        mode: 'skipped',
        version: meta.version,
        pendingCount: pendingTokens.length,
        reason: 'concurrent_flush_in_progress',
      };
    }

    // Write modified shards first, then atomically bump catalogMeta/latest iff version still matches
    const batch = db.batch();
    for (const shard of modifiedShards) {
      batch.set(db.collection('catalogIndexShards').doc(shard.shardId), shard);
    }
    await batch.commit();

    const committed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(metaRef);
      const current = (snap.data() as CatalogMetaDoc | undefined) ?? null;
      if (current && Number(current.version || 0) !== Number(meta.version || 0)) {
        return false;
      }
      tx.set(metaRef, nextMeta);
      return true;
    });
    if (!committed) {
      return {
        mode: 'skipped',
        version: meta.version,
        pendingCount: pendingTokens.length,
        reason: 'version_conflict_aborted',
      };
    }
  } else if (idToken) {
    for (const shard of modifiedShards) {
      await writeDocViaRest(
        'catalogIndexShards',
        shard.shardId,
        shard as unknown as Record<string, unknown>,
        idToken,
      );
    }
    await writeDocViaRest(
      'catalogMeta',
      'latest',
      nextMeta as unknown as Record<string, unknown>,
      idToken,
    );
  }

  invalidateCloudCatalogCaches();

  // Best-effort publish-before-manifest update to Cloudflare R2 (`cdn.bhajamisai.app`)
  if (isR2Configured()) {
    const modifiedById = new Map(modifiedShards.map((s) => [s.shardId, s]));
    const allEntries: BhajanIndexEntry[] = [];
    for (const sid of nextMeta.shardIds) {
      const s = modifiedById.get(sid) ?? shards.find((orig) => orig.shardId === sid);
      if (s?.entries?.length) {
        allEntries.push(...s.entries);
      }
    }
    const r2Res = await publishCatalogBundleToR2({
      version: nextMeta.version,
      updatedAt: nextMeta.updatedAt,
      indexHash: nextMeta.indexHash,
      stats: nextMeta.stats,
      entries: allEntries,
      changedBhajanIds: nextMeta.changedBhajanIds,
      changedBhajans: upsertedDocs,
    });
    if (!r2Res.ok) {
      logEvent('warn', {
        route: 'catalog-index-sync.executeShardFlush',
        errCode: 'r2_catalog_publish_failed',
        message: `R2 publish skipped/failed for v${nextMeta.version}: ${r2Res.error || 'unknown'}`,
      });
    }
  }

  return {
    mode: 'flushed',
    version: nextMeta.version,
    pendingCount: 0,
    modifiedShardCount: modifiedShards.length,
  };
}

/**
 * Records an admin catalog mutation (upsert or delete) and either:
 *  - Immediately patches the affected shard(s) and bumps `catalogMeta/latest` when >= 30 min
 *    have elapsed since the last change/rebuild (or `forceFlush: true`), OR
 *  - Appends the bhajan ID to `catalogMeta/latest.pendingBhajanIds` without shard churn.
 */
export async function recordAdminCatalogMutation(params: {
  upsertedIds?: readonly string[];
  deletedIds?: readonly string[];
  idToken?: string | null;
  forceFlush?: boolean;
}): Promise<IndexSyncOutcome> {
  if (!hasCloudConfig()) {
    return { mode: 'skipped', pendingCount: 0, reason: 'local_mode' };
  }

  const db = getAdminFirestore();
  if (!db && !params.idToken) {
    return { mode: 'skipped', pendingCount: 0, reason: 'no_admin_credentials' };
  }

  try {
    const meta = db
      ? ((await db.collection('catalogMeta').doc('latest').get()).data() as CatalogMetaDoc | undefined) ?? null
      : await fetchCatalogMeta();
    if (!meta || !Array.isArray(meta.shardIds) || meta.shardIds.length === 0) {
      return { mode: 'skipped', pendingCount: 0, reason: 'catalog_meta_missing' };
    }

    const additions = [
      ...(params.upsertedIds ?? []).filter(Boolean),
      ...(params.deletedIds ?? []).filter(Boolean).map((id) => `${DELETE_PREFIX}${id}`),
    ];
    const mergedPending = mergePendingTokenList(meta.pendingBhajanIds, additions);
    if (mergedPending.length === 0) {
      return { mode: 'skipped', version: meta.version, pendingCount: 0, reason: 'nothing_pending' };
    }

    const nowMs = Date.now();
    const mode = decideIndexSyncMode(meta, nowMs, {
      forceFlush: params.forceFlush || mergedPending.length >= 150,
    });

    if (mode === 'flush_now') {
      const { shards } = await readCurrentMetaAndShards();
      if (shards.length !== meta.shardIds.length) {
        return { mode: 'skipped', pendingCount: mergedPending.length, reason: 'incomplete_shards' };
      }
      return await executeShardFlush({
        meta,
        shards,
        pendingTokens: mergedPending,
        idToken: params.idToken,
      });
    }

    // Within 30-min cooldown window: queue dirty IDs on catalogMeta/latest without rewriting shards
    const nowIso = new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const queuedMeta: CatalogMetaDoc = {
      ...meta,
      lastAdminChangeAt: nowIso,
      pendingBhajanIds: mergedPending,
    };

    if (db) {
      await db.collection('catalogMeta').doc('latest').set(queuedMeta);
    } else if (params.idToken) {
      await writeDocViaRest(
        'catalogMeta',
        'latest',
        queuedMeta as unknown as Record<string, unknown>,
        params.idToken,
      );
    }
    invalidateCloudCatalogCaches();
    return {
      mode: 'queued',
      version: meta.version,
      pendingCount: mergedPending.length,
    };
  } catch (err) {
    logEvent('warn', {
      route: 'catalog-index-sync.recordAdminCatalogMutation',
      errCode: 'index_patch_failed',
      docPath: 'catalogMeta/latest',
      message: err instanceof Error ? err.message : 'Incremental shard sync failed',
    });
    return { mode: 'skipped', pendingCount: 0, reason: 'error' };
  }
}

/**
 * Checks if queued admin changes have been quiet for >= 30 minutes and flushes them
 * atomically in the background (deduplicated per server process via `activeFlushPromise`).
 */
export async function flushPendingCatalogIndexIfQuiet(options?: {
  idToken?: string | null;
  forceFlush?: boolean;
}): Promise<IndexSyncOutcome> {
  if (!hasCloudConfig()) {
    return { mode: 'skipped', pendingCount: 0, reason: 'local_mode' };
  }
  const db = getAdminFirestore();
  if (!db && !options?.idToken) {
    return { mode: 'skipped', pendingCount: 0, reason: 'no_admin_credentials' };
  }

  if (activeFlushPromise) {
    return activeFlushPromise;
  }

  const run = (async (): Promise<IndexSyncOutcome> => {
    try {
      const meta = db
        ? ((await db.collection('catalogMeta').doc('latest').get()).data() as CatalogMetaDoc | undefined) ?? null
        : await fetchCatalogMeta();
      if (!meta || !meta.pendingBhajanIds?.length) {
        return { mode: 'skipped', version: meta?.version, pendingCount: 0 };
      }
      if (!options?.forceFlush && !shouldAutoFlushPending(meta, Date.now())) {
        return {
          mode: 'queued',
          version: meta.version,
          pendingCount: meta.pendingBhajanIds.length,
        };
      }
      const { shards } = await readCurrentMetaAndShards();
      if (shards.length !== meta.shardIds.length) {
        return { mode: 'skipped', pendingCount: meta.pendingBhajanIds.length, reason: 'incomplete_shards' };
      }
      return await executeShardFlush({
        meta,
        shards,
        pendingTokens: meta.pendingBhajanIds,
        idToken: options?.idToken,
      });
    } catch (err) {
      logEvent('warn', {
        route: 'catalog-index-sync.flushPendingCatalogIndexIfQuiet',
        errCode: 'index_flush_failed',
        docPath: 'catalogMeta/latest',
        message: err instanceof Error ? err.message : 'Pending index flush failed',
      });
      return { mode: 'skipped', pendingCount: 0, reason: 'error' };
    } finally {
      activeFlushPromise = null;
    }
  })();

  activeFlushPromise = run;
  return run;
}
