import type { BhajanIndexEntry } from './types';

export interface PlaybackQueueState {
  baseIndex: number;
  userQueue: BhajanIndexEntry[];
  activeUserEntry: BhajanIndexEntry | null;
}

/**
 * Inserts an entry at the front of the user queue (Play Next),
 * deduplicating any existing entry with the same id.
 */
export function insertPlayNext(
  userQueue: readonly BhajanIndexEntry[],
  entry: BhajanIndexEntry,
): BhajanIndexEntry[] {
  return [entry, ...userQueue.filter((item) => item.id !== entry.id)];
}

/**
 * Appends an entry to the end of the user queue (Add to Queue),
 * deduplicating any existing entry with the same id.
 */
export function appendToUserQueue(
  userQueue: readonly BhajanIndexEntry[],
  entry: BhajanIndexEntry,
): BhajanIndexEntry[] {
  return [...userQueue.filter((item) => item.id !== entry.id), entry];
}

/**
 * Removes an entry by id from the user queue.
 */
export function removeFromUserQueue(
  userQueue: readonly BhajanIndexEntry[],
  bhajanId: string,
): BhajanIndexEntry[] {
  return userQueue.filter((item) => item.id !== bhajanId);
}

/**
 * Advances playback forward (+1) or backward (-1) across the Spotify-style
 * user queue layered ahead of the underlying radio/playlist queue.
 */
export function advancePlaybackQueue(params: {
  baseQueue: readonly BhajanIndexEntry[];
  baseIndex: number;
  userQueue: readonly BhajanIndexEntry[];
  activeUserEntry: BhajanIndexEntry | null;
  direction: 1 | -1;
}): PlaybackQueueState {
  const { baseQueue, baseIndex, userQueue, activeUserEntry, direction } = params;
  const safeBaseIndex =
    baseQueue.length > 0 ? Math.max(0, Math.min(baseIndex, baseQueue.length - 1)) : 0;

  if (direction === 1) {
    if (userQueue.length > 0) {
      const [nextUser, ...rest] = userQueue;
      return {
        baseIndex: safeBaseIndex,
        userQueue: rest,
        activeUserEntry: nextUser,
      };
    }
    const nextIdx =
      baseQueue.length > 0 ? (safeBaseIndex + 1) % baseQueue.length : 0;
    return {
      baseIndex: nextIdx,
      userQueue: [],
      activeUserEntry: null,
    };
  }

  // Moving backward: if currently playing a user-queued track, return to baseQueue[safeBaseIndex]
  if (activeUserEntry !== null) {
    return {
      baseIndex: safeBaseIndex,
      userQueue: [...userQueue],
      activeUserEntry: null,
    };
  }
  const prevIdx =
    baseQueue.length > 0
      ? (safeBaseIndex - 1 + baseQueue.length) % baseQueue.length
      : 0;
  return {
    baseIndex: prevIdx,
    userQueue: [...userQueue],
    activeUserEntry: null,
  };
}

/**
 * Selects up to `count` unique upcoming entries to prefetch in background:
 * userQueue entries first, then wrapped baseQueue entries after `baseIndex`.
 */
export function getUpcomingPrefetchEntries(params: {
  baseQueue: readonly BhajanIndexEntry[];
  baseIndex: number;
  userQueue: readonly BhajanIndexEntry[];
  activeEntryId?: string | null;
  count?: number;
}): BhajanIndexEntry[] {
  const { baseQueue, baseIndex, userQueue, activeEntryId = null, count = 2 } = params;
  if (count <= 0) return [];

  const result: BhajanIndexEntry[] = [];
  const seen = new Set<string>();
  if (activeEntryId) seen.add(activeEntryId);

  for (const item of userQueue) {
    if (result.length >= count) return result;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }

  if (baseQueue.length === 0) return result;
  const safeBaseIndex = Math.max(0, Math.min(baseIndex, baseQueue.length - 1));
  for (let offset = 1; offset <= baseQueue.length && result.length < count; offset += 1) {
    const candidate = baseQueue[(safeBaseIndex + offset) % baseQueue.length];
    if (!candidate || seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    result.push(candidate);
  }
  return result;
}

export const MAX_RECENTLY_PLAYED = 20;

/**
 * Deduplicates, trims, and bounds a list of recently-played bhajan IDs (`<= MAX_RECENTLY_PLAYED`).
 */
export function normalizeRecentlyPlayedIds(
  ids: unknown,
  maxItems = MAX_RECENTLY_PLAYED,
): string[] {
  if (!Array.isArray(ids)) return [];
  const cap = Math.max(1, maxItems);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of ids) {
    if (typeof item !== 'string') continue;
    const clean = item.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= cap) break;
  }
  return out;
}

/**
 * Merges remote cloud `recentlyPlayed` with local device history cleanly:
 * - When local device has unpushed changes (`localDirty`), keeps local newest-first before remote.
 * - Otherwise if cloud holds a `recentlyPlayed` array (`hasRemoteField`), trusts cloud state so new
 *   plays or explicit Clear from another device propagate accurately.
 * - Otherwise preserves existing local history until first cloud write.
 */
export function mergeRecentlyPlayedIds(params: {
  remote: readonly string[];
  local: readonly string[];
  hasRemoteField?: boolean;
  localDirty?: boolean;
  maxItems?: number;
}): string[] {
  const maxItems = params.maxItems ?? MAX_RECENTLY_PLAYED;
  if (params.localDirty) {
    return normalizeRecentlyPlayedIds([...params.local, ...params.remote], maxItems);
  }
  if (params.hasRemoteField) {
    return normalizeRecentlyPlayedIds(params.remote, maxItems);
  }
  return normalizeRecentlyPlayedIds(params.local, maxItems);
}

/**
 * Prepends a played bhajan ID into a bounded deduplicated recently-played ring.
 */
export function recordRecentlyPlayed(
  recentIds: readonly string[],
  bhajanId: string,
  maxItems = MAX_RECENTLY_PLAYED,
): string[] {
  const cleanId = bhajanId.trim();
  if (!cleanId) return normalizeRecentlyPlayedIds(recentIds, maxItems);
  return normalizeRecentlyPlayedIds([cleanId, ...recentIds], maxItems);
}

/**
 * Resolves stored recently-played IDs into current catalog index entries in recency order.
 */
export function resolveRecentlyPlayedEntries(
  recentIds: readonly string[],
  entries: readonly BhajanIndexEntry[],
  limit = 6,
): BhajanIndexEntry[] {
  if (recentIds.length === 0 || entries.length === 0 || limit <= 0) return [];
  const byId = new Map<string, BhajanIndexEntry>();
  for (const entry of entries) {
    byId.set(entry.id, entry);
  }
  const out: BhajanIndexEntry[] = [];
  const seen = new Set<string>();
  for (const id of recentIds) {
    if (out.length >= limit) break;
    if (seen.has(id)) continue;
    const match = byId.get(id);
    if (!match) continue;
    seen.add(id);
    out.push(match);
  }
  return out;
}

/**
 * Resolves a shared/deep-link bhajan identifier against catalog entries using
 * `id`, `slug`, and `slugAliases` (exact match first, then case-insensitive).
 */
export function findBhajanIndexEntryByParam(
  entries: readonly BhajanIndexEntry[],
  param: string | null | undefined,
): BhajanIndexEntry | null {
  const clean = (param ?? '').trim();
  if (!clean || entries.length === 0) return null;

  for (const entry of entries) {
    if (
      entry.id === clean ||
      entry.slug === clean ||
      Boolean(entry.slugAliases?.includes(clean))
    ) {
      return entry;
    }
  }

  const lower = clean.toLowerCase();
  for (const entry of entries) {
    if (
      entry.id.toLowerCase() === lower ||
      entry.slug.toLowerCase() === lower ||
      Boolean(entry.slugAliases?.some((alias) => alias.toLowerCase() === lower))
    ) {
      return entry;
    }
  }

  return null;
}

/**
 * Places `entry` at index 0 of `queue` without duplicates so a deep-linked or
 * searched track stays pinned ahead of the remaining radio queue even when
 * filtered out of the discovery pool.
 */
export function pinEntryAtQueueFront(
  queue: readonly BhajanIndexEntry[],
  entry: BhajanIndexEntry,
): BhajanIndexEntry[] {
  return [entry, ...queue.filter((item) => item.id !== entry.id)];
}
