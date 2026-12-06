'use client';

import type { Bhajan, CatalogIndexPayload, DevanagariPackPayload } from '@bhajami/shared';

const DB_NAME = 'bhajami_cache_v1';
const DB_VERSION = 1;
const STORE_META = 'meta';
const STORE_BHAJANS = 'bhajans';
const CATALOG_INDEX_KEY = 'catalog_index';
const DEVA_PACK_KEY = 'deva_pack';

export const MAX_MEM_BHAJANS = 80;

let dbPromise: Promise<IDBDatabase | null> | null = null;
let memIndex: CatalogIndexPayload | null = null;
let memDevaPack: DevanagariPackPayload | null = null;
const memBhajans = new Map<string, Bhajan>();

function touchMemBhajan(id: string, bhajan: Bhajan): void {
  if (memBhajans.has(id)) {
    memBhajans.delete(id);
  }
  memBhajans.set(id, bhajan);
  while (memBhajans.size > MAX_MEM_BHAJANS) {
    const oldestKey = memBhajans.keys().next().value;
    if (oldestKey === undefined) break;
    memBhajans.delete(oldestKey);
  }
}

/**
 * Singleton IndexedDB connection with `onversionchange` & `onclose` recovery
 * so we never leak multiple open connections or stall upgrades across tabs.
 */
function openDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META);
        }
        if (!db.objectStoreNames.contains(STORE_BHAJANS)) {
          db.createObjectStore(STORE_BHAJANS);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

export function resetIndexCacheMemoryForTests(): void {
  memIndex = null;
  memDevaPack = null;
  memBhajans.clear();
  dbPromise = null;
}

export function getMemBhajansSize(): number {
  return memBhajans.size;
}

export async function getCachedCatalogIndex(): Promise<CatalogIndexPayload | null> {
  if (memIndex) return memIndex;
  const db = await openDb();
  if (!db) return memIndex;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).get(CATALOG_INDEX_KEY);
      req.onsuccess = () => {
        const hit = (req.result as CatalogIndexPayload | undefined) ?? memIndex;
        if (hit) memIndex = hit;
        resolve(hit);
      };
      req.onerror = () => resolve(memIndex);
    } catch {
      resolve(memIndex);
    }
  });
}

export async function clearCachedBhajans(): Promise<void> {
  memBhajans.clear();
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_BHAJANS, 'readwrite');
      tx.objectStore(STORE_BHAJANS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Surgically evicts only mutated/deleted bhajan IDs from RAM & IndexedDB so unchanged
 * offline-cached bhajans remain warm across incremental catalog version bumps.
 */
export async function evictCachedBhajans(ids: readonly string[]): Promise<void> {
  const unique = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)));
  if (unique.length === 0) return;
  for (const id of unique) {
    memBhajans.delete(id);
  }
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_BHAJANS, 'readwrite');
      const store = tx.objectStore(STORE_BHAJANS);
      for (const id of unique) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function setCachedCatalogIndex(
  payload: CatalogIndexPayload,
  changedBhajanIds?: readonly string[],
): Promise<void> {
  const prevVersion = memIndex?.version ?? (await getCachedCatalogIndex())?.version;
  memIndex = payload;
  if (typeof prevVersion === 'number' && prevVersion > 0 && prevVersion !== payload.version) {
    if (changedBhajanIds && changedBhajanIds.length > 0 && changedBhajanIds.length <= 200) {
      await evictCachedBhajans(changedBhajanIds);
    } else if (changedBhajanIds === undefined) {
      await clearCachedBhajans();
    }
  }
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_META, 'readwrite');
      tx.objectStore(STORE_META).put(payload, CATALOG_INDEX_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getCachedDevaPack(): Promise<DevanagariPackPayload | null> {
  if (memDevaPack) return memDevaPack;
  const db = await openDb();
  if (!db) return memDevaPack;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).get(DEVA_PACK_KEY);
      req.onsuccess = () => {
        const hit = (req.result as DevanagariPackPayload | undefined) ?? memDevaPack;
        if (hit) memDevaPack = hit;
        resolve(hit);
      };
      req.onerror = () => resolve(memDevaPack);
    } catch {
      resolve(memDevaPack);
    }
  });
}

export async function setCachedDevaPack(pack: DevanagariPackPayload): Promise<void> {
  memDevaPack = pack;
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_META, 'readwrite');
      tx.objectStore(STORE_META).put(pack, DEVA_PACK_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getCachedBhajan(id: string): Promise<Bhajan | null> {
  const inMem = memBhajans.get(id);
  if (inMem) {
    touchMemBhajan(id, inMem);
    return inMem;
  }
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_BHAJANS, 'readonly');
      const req = tx.objectStore(STORE_BHAJANS).get(id);
      req.onsuccess = () => {
        const result = (req.result as Bhajan | undefined) ?? null;
        if (result) touchMemBhajan(id, result);
        resolve(result);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setCachedBhajan(bhajan: Bhajan): Promise<void> {
  touchMemBhajan(bhajan.id, bhajan);
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_BHAJANS, 'readwrite');
      tx.objectStore(STORE_BHAJANS).put(bhajan, bhajan.id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
