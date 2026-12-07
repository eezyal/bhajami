import crypto from 'node:crypto';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import type {
  CenterDoc,
  CenterMemberDoc,
  CenterSessionComment,
  CenterSessionDoc,
  CenterSessionShareAccess,
} from '@bhajami/shared';
import { logEvent } from './logger';
import {
  deleteR2Object,
  getPublicCdnBaseUrl,
  isR2Configured,
  putR2Json,
  type R2Config,
} from './r2-client';

export const CENTER_MEMBER_SHARD_COUNT = 10;
export const CENTERS_DIRECTORY_R2_KEY = 'centers-directory.json';
export const LIVE_SESSION_CACHE_CONTROL = 'public, max-age=2, s-maxage=4, stale-while-revalidate=8';
export const CENTERS_DIRECTORY_CACHE_CONTROL =
  'public, max-age=30, s-maxage=60, stale-while-revalidate=120';

export interface LiveSessionCdnProjection {
  version: number;
  updatedAt: string;
  shareToken: string;
  shareAccess: CenterSessionShareAccess;
  center: Pick<CenterDoc, 'id' | 'name' | 'city' | 'region'>;
  session: CenterSessionDoc;
}

export interface CentersDirectoryCdnPayload {
  updatedAt: string;
  centers: CenterDoc[];
}

export function getLiveSessionR2Key(shareToken: string): string {
  const clean = shareToken.trim();
  return `live-session/${encodeURIComponent(clean)}.json`;
}

export function pickMemberCountShardId(randomFn: () => number = Math.random): string {
  const idx = Math.floor(Math.max(0, Math.min(0.999999, randomFn())) * CENTER_MEMBER_SHARD_COUNT);
  return String(idx);
}

/**
 * Increments or decrements a Sai Center's distributed member-count shard (`centers/{id}/shards/0..9`)
 * so burst signups never contend on the single parent `centers/{id}` document.
 */
export async function adjustCenterMemberCountShard(
  db: Firestore,
  centerId: string,
  delta: number,
  randomFn?: () => number,
): Promise<void> {
  if (!delta || !Number.isFinite(delta)) return;
  const shardId = pickMemberCountShardId(randomFn);
  try {
    await db
      .collection('centers')
      .doc(centerId)
      .collection('shards')
      .doc(shardId)
      .set(
        {
          delta: FieldValue.increment(delta),
          updatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
        },
        { merge: true },
      );
  } catch (err) {
    logEvent('warn', {
      route: 'center-scale.adjustCenterMemberCountShard',
      errCode: 'shard_increment_failed',
      docPath: `centers/${centerId}/shards/${shardId}`,
      message: err instanceof Error ? err.message : 'Unable to increment member count shard',
    });
  }
}

/**
 * Computes a center's effective member count by combining its legacy base `memberCount`
 * with the sum of all distributed shard deltas (`centers/{id}/shards/0..9`).
 */
export async function readShardedCenterMemberCount(
  db: Firestore,
  center: Pick<CenterDoc, 'id' | 'memberCount'>,
): Promise<number> {
  const base = Number.isFinite(center.memberCount) ? center.memberCount : 0;
  try {
    const snap = await db.collection('centers').doc(center.id).collection('shards').get();
    let shardSum = 0;
    for (const doc of snap.docs) {
      const val = Number((doc.data() as { delta?: unknown })?.delta ?? 0);
      if (Number.isFinite(val)) shardSum += val;
    }
    return Math.max(0, base + shardSum);
  } catch {
    return Math.max(0, base);
  }
}

/**
 * Builds the compact, zero-PII read-only live session projection published to
 * `cdn.bhajamisai.app/live-session/{shareToken}.json`.
 */
export function buildLiveSessionProjection(
  center: Pick<CenterDoc, 'id' | 'name' | 'city' | 'region'>,
  session: CenterSessionDoc,
): LiveSessionCdnProjection | null {
  const token = session.shareToken?.trim();
  if (!token || !session.shareAccess || session.shareAccess === 'off' || session.status === 'draft') {
    return null;
  }
  return {
    version: session.version || 1,
    updatedAt: session.updatedAt,
    shareToken: token,
    shareAccess: session.shareAccess,
    center: {
      id: center.id,
      name: center.name,
      city: center.city,
      region: center.region ?? null,
    },
    session,
  };
}

export async function publishLiveSessionProjectionToR2(
  center: Pick<CenterDoc, 'id' | 'name' | 'city' | 'region'>,
  session: CenterSessionDoc,
  options?: { configOverride?: R2Config; fetchImpl?: typeof fetch },
): Promise<boolean> {
  if (!options?.configOverride && !isR2Configured()) return false;
  const projection = buildLiveSessionProjection(center, session);
  if (!projection) return false;
  try {
    const res = await putR2Json(
      getLiveSessionR2Key(projection.shareToken),
      projection,
      LIVE_SESSION_CACHE_CONTROL,
      options,
    );
    return res.ok;
  } catch (err) {
    logEvent('warn', {
      route: 'center-scale.publishLiveSessionProjectionToR2',
      errCode: 'r2_live_session_publish_failed',
      message: err instanceof Error ? err.message : 'Unable to publish live session projection',
    });
    return false;
  }
}

export async function deleteLiveSessionProjectionFromR2(
  shareToken: string | null | undefined,
  options?: { configOverride?: R2Config; fetchImpl?: typeof fetch },
): Promise<boolean> {
  const clean = shareToken?.trim();
  if (!clean) return false;
  if (!options?.configOverride && !isR2Configured()) return false;
  try {
    return await deleteR2Object(getLiveSessionR2Key(clean), options);
  } catch {
    return false;
  }
}

// Short server-side cache for the public R2 centers directory (avoids redundant fetches within 30s)
const DIRECTORY_MEM_TTL_MS = 30_000;
let cachedDirectoryMem: { centers: CenterDoc[]; fetchedAt: number } | null = null;

export function invalidateCentersDirectoryMemoryCache(): void {
  cachedDirectoryMem = null;
}

export async function publishCentersDirectoryToR2(
  db: Firestore,
  options?: { configOverride?: R2Config; fetchImpl?: typeof fetch },
): Promise<{ ok: boolean; count: number }> {
  invalidateCentersDirectoryMemoryCache();
  if (!options?.configOverride && !isR2Configured()) return { ok: false, count: 0 };
  try {
    const snap = await db.collection('centers').where('isActive', '==', true).get();
    const rawCenters = snap.docs.map((d) => d.data() as CenterDoc);
    const centersWithCounts = await Promise.all(
      rawCenters.map(async (center) => ({
        ...center,
        memberCount: await readShardedCenterMemberCount(db, center),
      })),
    );
    centersWithCounts.sort((a, b) => a.name.localeCompare(b.name));
    const payload: CentersDirectoryCdnPayload = {
      updatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      centers: centersWithCounts,
    };
    const res = await putR2Json(
      CENTERS_DIRECTORY_R2_KEY,
      payload,
      CENTERS_DIRECTORY_CACHE_CONTROL,
      options,
    );
    if (res.ok) {
      cachedDirectoryMem = { centers: centersWithCounts, fetchedAt: Date.now() };
    }
    return { ok: res.ok, count: centersWithCounts.length };
  } catch (err) {
    logEvent('warn', {
      route: 'center-scale.publishCentersDirectoryToR2',
      errCode: 'r2_centers_directory_publish_failed',
      message: err instanceof Error ? err.message : 'Unable to publish centers directory',
    });
    return { ok: false, count: 0 };
  }
}

export async function loadCentersDirectoryFromR2(options?: {
  cdnBaseUrl?: string | null;
  fetchImpl?: typeof fetch;
  bypassMemCache?: boolean;
}): Promise<CenterDoc[] | null> {
  if (!options?.bypassMemCache && cachedDirectoryMem) {
    if (Date.now() - cachedDirectoryMem.fetchedAt < DIRECTORY_MEM_TTL_MS) {
      return cachedDirectoryMem.centers;
    }
  }
  const base = (options?.cdnBaseUrl ?? getPublicCdnBaseUrl())?.replace(/\/+$/, '');
  if (!base) return null;
  const doFetch = options?.fetchImpl ?? fetch;
  try {
    const res = await doFetch(`${base}/${CENTERS_DIRECTORY_R2_KEY}`, {
      method: 'GET',
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as Partial<CentersDirectoryCdnPayload>;
    if (!Array.isArray(json.centers)) return null;
    cachedDirectoryMem = { centers: json.centers, fetchedAt: Date.now() };
    return json.centers;
  } catch {
    return null;
  }
}

/**
 * Queries all center memberships for a user across any number of centers (fixing the 10-center cap
 * and returning both `active` and `pending` badges) using `collectionGroup('members')`.
 * Returns `null` if the collectionGroup index is not ready yet so callers can fall back cleanly.
 */
export async function fetchUserMembershipsByCollectionGroup(
  db: Firestore,
  uid: string,
): Promise<Map<string, CenterMemberDoc> | null> {
  try {
    const snap = await db.collectionGroup('members').where('uid', '==', uid).get();
    const map = new Map<string, CenterMemberDoc>();
    for (const doc of snap.docs) {
      const data = doc.data() as CenterMemberDoc;
      const centerId = data.centerId || doc.ref.parent.parent?.id;
      if (centerId) {
        map.set(centerId, { ...data, centerId });
      }
    }
    return map;
  } catch (err) {
    logEvent('warn', {
      route: 'center-scale.fetchUserMembershipsByCollectionGroup',
      errCode: 'collection_group_members_fallback',
      message: err instanceof Error ? err.message : 'collectionGroup(members) query failed',
    });
    return null;
  }
}

export function computeSharedSessionEtag(payload: {
  center: Pick<CenterDoc, 'id' | 'name' | 'city' | 'region'>;
  session: CenterSessionDoc;
  shareAccess: CenterSessionShareAccess;
  comments: CenterSessionComment[];
  canEdit: boolean;
  canComment: boolean;
}): string {
  const hash = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        v: payload.session.version ?? 1,
        u: payload.session.updatedAt ?? '',
        l: payload.session.liveSlotId ?? null,
        s: payload.session.status,
        a: payload.shareAccess,
        c: payload.comments.length,
        lastC: payload.comments.at(-1)?.id ?? '',
        ce: payload.canEdit,
        cc: payload.canComment,
        fo: payload.session.finalizedOrder,
      }),
      'utf8',
    )
    .digest('hex')
    .slice(0, 16);
  return `W/"${hash}"`;
}
