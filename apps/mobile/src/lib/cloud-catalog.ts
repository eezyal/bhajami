import {
  filterAuthenticLyricsSets,
  getMissingBhajanFields,
  parsePitchStringOptional,
  type Bhajan,
  type BhajanIndexEntry,
  type CatalogIndexPayload,
  type CatalogIndexShardDoc,
  type CatalogMetaDoc,
  type CatalogPayload,
  type DevanagariPackPayload,
  type MatchCandidate,
  type MissingFieldKey,
  type PitchInfo,
  type RagaInfo,
  type RecordingSource,
  type RelatedLanguageVersion,
  type TrackType,
} from '@bhajami/shared';
import { cleanYouTubeDisplayTitle } from './search-and-playback';

export const DEFAULT_FIREBASE_PROJECT_ID = 'saibhajanverse';
export const DEFAULT_CDN_BASE_URL = (
  process.env.EXPO_PUBLIC_CDN_BASE_URL || 'https://cdn.bhajamisai.app'
)
  .trim()
  .replace(/\/+$/, '');

// Lazy-loaded offline fallback caches so Hermes avoids eagerly parsing large static JSON
// on every warm boot when FileSystem + Cloudflare R2 CDN are already available.
let cachedBundledIndex: CatalogIndexPayload | null = null;
let cachedBundledCatalog: CatalogPayload | null = null;

function loadBundledIndexLazy(): CatalogIndexPayload {
  if (!cachedBundledIndex) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedBundledIndex = require('../../../../packages/shared/data/catalog-index.v1.json') as CatalogIndexPayload;
  }
  return cachedBundledIndex;
}

function loadBundledCatalogLazy(): CatalogPayload {
  if (!cachedBundledCatalog) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedBundledCatalog = require('../../../../packages/shared/data/catalog.json') as CatalogPayload;
  }
  return cachedBundledCatalog;
}

export type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { timestampValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

/** Converts a Firestore REST Value into a plain JavaScript value. */
export function fromFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val) return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('stringValue' in val) return val.stringValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values ?? []).map((item) => fromFirestoreValue(item));
  }
  if ('mapValue' in val) {
    return fromFirestoreFields(val.mapValue.fields ?? {});
  }
  return undefined;
}

/** Converts a map of Firestore REST Value entries into a plain object. */
export function fromFirestoreFields(
  fields: Record<string, FirestoreValue> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

function mergeRecordings(
  base: RecordingSource[],
  added: RecordingSource[],
): RecordingSource[] {
  if (!added.length) return base;
  const seenKeys = new Set(added.map((r) => r.externalUrl || r.localPath || r.id));
  const seenIds = new Set(added.map((r) => r.id));
  return [
    ...added,
    ...base.filter((r) => !seenKeys.has(r.externalUrl || r.localPath || r.id) && !seenIds.has(r.id)),
  ];
}

/**
 * Parses a Firestore `bhajans/{id}` field map into a nullable-safe `Bhajan` record,
 * handling legacy `youtubeId` and raw `lyrics` string documents gracefully.
 */
export function parseFirestoreBhajan(
  bhajanId: string,
  fields: Record<string, unknown>,
): Bhajan {
  const rawRaga = fields.raga;
  let raga: RagaInfo | null = null;
  if (rawRaga && typeof rawRaga === 'object') {
    const r = rawRaga as Record<string, unknown>;
    raga = {
      name: typeof r.name === 'string' && r.name.trim() ? r.name : 'Unspecified',
      arohanam: typeof r.arohanam === 'string' ? r.arohanam : undefined,
      avarohanam: typeof r.avarohanam === 'string' ? r.avarohanam : undefined,
      westernInC: typeof r.westernInC === 'string' ? r.westernInC : undefined,
    };
  } else if (typeof rawRaga === 'string' && rawRaga.trim()) {
    raga = { name: rawRaga.trim() };
  }

  const rawGents =
    fields.gentsPitch && typeof fields.gentsPitch === 'object'
      ? (fields.gentsPitch as PitchInfo)
      : parsePitchStringOptional(
          typeof fields.gentsPitchRaw === 'string' ? fields.gentsPitchRaw : undefined,
        ) ?? null;

  const rawLadies =
    fields.ladiesPitch && typeof fields.ladiesPitch === 'object'
      ? (fields.ladiesPitch as PitchInfo)
      : parsePitchStringOptional(
          typeof fields.ladiesPitchRaw === 'string' ? fields.ladiesPitchRaw : undefined,
        ) ?? null;

  const baseRecordings = Array.isArray(fields.recordings)
    ? (fields.recordings as RecordingSource[])
    : [];
  const addedRecs = Array.isArray(fields.addedRecordings)
    ? (fields.addedRecordings as RecordingSource[])
    : [];

  const rawTitle = typeof fields.title === 'string' ? fields.title.trim() : '';
  const firstLabel = String(baseRecordings[0]?.label || addedRecs[0]?.label || '').trim();
  const labelTitle = firstLabel
    ? (firstLabel.includes(': ') ? firstLabel.split(': ').slice(1).join(': ') : firstLabel)
        .replace(/\s*\(\d{1,2}:\d{2}(?::\d{2})?[–-]\d{1,2}:\d{2}(?::\d{2})?\)\s*$/, '')
        .trim()
    : '';
  const isLegacyOrYouTube =
    typeof fields.youtubeId === 'string' ||
    String(fields.source || '').toLowerCase() === 'youtube' ||
    String(fields.metadataSource || '').startsWith('youtube');
  let title = rawTitle || labelTitle || bhajanId.replace(/[-_]+/g, ' ').trim();
  if (isLegacyOrYouTube && title) {
    const cleaned = cleanYouTubeDisplayTitle(title);
    if (cleaned.length >= 3) title = cleaned;
  }

  const legacyYtId = typeof fields.youtubeId === 'string' ? fields.youtubeId.trim() : '';
  const normalizedBaseRecs: RecordingSource[] =
    baseRecordings.length > 0
      ? baseRecordings
      : legacyYtId
        ? [
            {
              id: `yt_${legacyYtId}`,
              label: title,
              collection: 'youtube_sss_bhajans',
              externalUrl: `https://www.youtube.com/watch?v=${legacyYtId}`,
              youtubeVideoId: legacyYtId,
              embeddable: true,
            },
          ]
        : [];

  const rawLyricsSets = Array.isArray(fields.lyricsSets)
    ? (fields.lyricsSets as Bhajan['lyricsSets'])
    : [];
  const lyricsSets =
    rawLyricsSets.length === 0 && typeof fields.lyrics === 'string' && fields.lyrics.trim()
      ? [
          {
            language: 'Roman',
            script: 'roman' as const,
            lines: fields.lyrics
              .split(/\r?\n/)
              .map((ln) => ln.trim())
              .filter(Boolean),
          },
        ]
      : rawLyricsSets;

  const authenticLyricsSets = filterAuthenticLyricsSets(lyricsSets);
  const trackType: TrackType | undefined =
    fields.trackType === 'bhajan' ||
    fields.trackType === 'instrumental' ||
    fields.trackType === 'karaoke' ||
    fields.trackType === 'special'
      ? (fields.trackType as TrackType)
      : undefined;
  const isSpecial =
    trackType === 'instrumental' || trackType === 'karaoke' || trackType === 'special';
  const lyricsMissing =
    fields.lyricsMissing === true || (!isSpecial && authenticLyricsSets.length === 0)
      ? true
      : undefined;

  const bhajan: Bhajan = {
    id: bhajanId,
    slug: typeof fields.slug === 'string' ? fields.slug : bhajanId,
    title,
    deity: typeof fields.deity === 'string' ? fields.deity : null,
    language: typeof fields.language === 'string' ? fields.language : null,
    raga,
    beat: typeof fields.beat === 'string' ? fields.beat : null,
    tala: typeof fields.tala === 'string' ? fields.tala : null,
    tempo:
      typeof fields.tempo === 'string' || typeof fields.tempo === 'number'
        ? String(fields.tempo)
        : null,
    level: typeof fields.level === 'string' ? fields.level : null,
    gentsPitch: rawGents,
    ladiesPitch: rawLadies,
    gentsPitchRaw: typeof fields.gentsPitchRaw === 'string' ? fields.gentsPitchRaw : null,
    ladiesPitchRaw: typeof fields.ladiesPitchRaw === 'string' ? fields.ladiesPitchRaw : null,
    firstLineNotes:
      fields.firstLineNotes && typeof fields.firstLineNotes === 'object'
        ? (fields.firstLineNotes as Bhajan['firstLineNotes'])
        : null,
    notesRange: typeof fields.notesRange === 'string' ? fields.notesRange : null,
    meaning: typeof fields.meaning === 'string' ? fields.meaning : null,
    lyricsSets: authenticLyricsSets,
    glossary: Array.isArray(fields.glossary) ? (fields.glossary as Bhajan['glossary']) : [],
    recordings: mergeRecordings(normalizedBaseRecs, addedRecs),
    addedRecordings: addedRecs.length ? addedRecs : undefined,
    defaultRecordingId:
      typeof fields.defaultRecordingId === 'string' && fields.defaultRecordingId.trim()
        ? fields.defaultRecordingId.trim()
        : null,
    sheetMusicUrl: typeof fields.sheetMusicUrl === 'string' ? fields.sheetMusicUrl : null,
    sourceUrl: typeof fields.sourceUrl === 'string' ? fields.sourceUrl : null,
    metadataSource:
      typeof fields.metadataSource === 'string'
        ? (fields.metadataSource as Bhajan['metadataSource'])
        : legacyYtId
          ? 'youtube_sss_bhajans'
          : 'community_contributed',
    trackType,
    isEstimated: fields.isEstimated === true ? true : undefined,
    lyricsMissing,
    matchStatus:
      fields.matchStatus === 'verified' ||
      fields.matchStatus === 'needs_verification' ||
      fields.matchStatus === 'unmatched'
        ? fields.matchStatus
        : undefined,
    matchCandidates: Array.isArray(fields.matchCandidates)
      ? (fields.matchCandidates as MatchCandidate[])
      : undefined,
    missingFields: Array.isArray(fields.missingFields)
      ? (fields.missingFields as MissingFieldKey[])
      : undefined,
    slugAliases: Array.isArray(fields.slugAliases) ? (fields.slugAliases as string[]) : undefined,
    relatedLanguageVersions: Array.isArray(fields.relatedLanguageVersions)
      ? fields.relatedLanguageVersions
          .map((item) => {
            if (!item || typeof item !== 'object') return null;
            const rec = item as Record<string, unknown>;
            const bid = typeof rec.bhajanId === 'string' ? rec.bhajanId.trim() : '';
            if (!bid) return null;
            return {
              bhajanId: bid,
              title: typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim() : bid,
              language:
                typeof rec.language === 'string' && rec.language.trim()
                  ? rec.language.trim()
                  : 'Alternate',
            };
          })
          .filter((item): item is RelatedLanguageVersion => Boolean(item))
      : undefined,
    bhajamiOverride: fields.bhajamiOverride === true ? true : undefined,
    bhajamiNewBhajan: fields.bhajamiNewBhajan === true ? true : undefined,
    createdAt: typeof fields.createdAt === 'string' ? fields.createdAt : undefined,
    updatedAt: typeof fields.updatedAt === 'string' ? fields.updatedAt : undefined,
  };

  if (!bhajan.missingFields) {
    bhajan.missingFields = getMissingBhajanFields(bhajan);
  }
  return bhajan;
}

/** Returns the lazily-loaded bundled slim `CatalogIndexPayload` (`catalog-index.v1.json`) for offline fallback. */
export function getBundledCatalogIndex(): CatalogIndexPayload {
  const payload = loadBundledIndexLazy();
  return {
    generatedAt: payload.generatedAt,
    version: 0,
    stats: payload.stats,
    entries: payload.entries,
  };
}

/** Looks up a full `Bhajan` record from the lazily-loaded bundled local fallback catalog when offline. */
export function getBundledBhajanById(id: string): Bhajan | null {
  const cleanId = id.trim();
  if (!cleanId) return null;
  const catalog = loadBundledCatalogLazy();
  const match =
    catalog.bhajans.find(
      (b) => b.id === cleanId || b.slug === cleanId || b.slugAliases?.includes(cleanId),
    ) ?? null;
  if (!match) return null;
  const authenticLyricsSets = filterAuthenticLyricsSets(match.lyricsSets ?? []);
  const isSpecial =
    match.trackType === 'instrumental' ||
    match.trackType === 'karaoke' ||
    match.trackType === 'special';
  if (!isSpecial && authenticLyricsSets.length === 0) {
    return {
      ...match,
      lyricsSets: [],
      lyricsMissing: true,
      missingFields: match.missingFields?.includes('lyrics')
        ? match.missingFields
        : ['lyrics', ...(match.missingFields ?? [])],
    };
  }
  return {
    ...match,
    lyricsSets: authenticLyricsSets,
  };
}

function buildDocsBaseUrl(projectId: string): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
}

async function fetchJsonWithTimeout(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  init?: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

interface CdnMetaPayload {
  version?: number;
  totalBhajans?: number;
  updatedAt?: string;
  stats?: CatalogIndexPayload['stats'];
  changedBhajanIds?: string[];
  hasDevaPack?: boolean;
  indexPath?: string;
  devaPath?: string;
}

export interface FetchCloudCatalogResult {
  payload: CatalogIndexPayload;
  source: 'cdn' | 'cloud' | 'cached' | 'bundled';
  changedBhajanIds?: string[];
  hasDevaPack?: boolean;
}

/**
 * Loads the live catalog index:
 * - When `cdnBaseUrl` is supplied (Mobile `0.2.0+`), reads `meta.json` and immutable
 *   `catalog/v{N}/index.json` from Cloudflare R2 (`cdn.bhajamisai.app`) with **0 Firestore boot reads**,
 *   returning `changedBhajanIds` for surgical detail cache eviction.
 * - Falls back cleanly to Firestore REST shards (`0.1.0` compatibility / CDN outage) and finally
 *   to the lazily-loaded offline bundled index.
 */
export async function fetchCloudCatalogIndex(
  options: {
    projectId?: string;
    cdnBaseUrl?: string | null;
    apiBaseUrl?: string | null;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    cachedIndex?: CatalogIndexPayload | null;
  } = {},
): Promise<FetchCloudCatalogResult> {
  const projectId = options.projectId || DEFAULT_FIREBASE_PROJECT_ID;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const cached = options.cachedIndex ?? null;
  const cleanCdn = options.cdnBaseUrl?.trim().replace(/\/+$/, '') || '';

  // 1. Mobile 0.2.0+ CDN-first path (0 Firestore reads on normal boot)
  if (cleanCdn) {
    try {
      const metaRes = await fetchJsonWithTimeout(`${cleanCdn}/meta.json`, fetchImpl, timeoutMs);
      if (metaRes.ok) {
        const meta = (await metaRes.json()) as CdnMetaPayload;
        const remoteVersion = Number(meta.version || 0);
        const cachedCount = cached?.entries?.length ?? 0;
        const remoteTotal = Number(meta.totalBhajans ?? meta.stats?.totalBhajans ?? cachedCount);
        const changedBhajanIds = Array.isArray(meta.changedBhajanIds)
          ? meta.changedBhajanIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          : [];
        const hasDevaPack = Boolean(meta.hasDevaPack);

        if (
          cached &&
          cached.version > 0 &&
          cachedCount > 0 &&
          remoteVersion > 0 &&
          remoteVersion <= cached.version &&
          remoteTotal === cachedCount
        ) {
          return { payload: cached, source: 'cached', changedBhajanIds: [], hasDevaPack };
        }

        if (remoteVersion > 0) {
          const indexPath =
            typeof meta.indexPath === 'string' && meta.indexPath.startsWith('/')
              ? meta.indexPath
              : `/catalog/v${remoteVersion}/index.json`;
          const idxRes = await fetchJsonWithTimeout(`${cleanCdn}${indexPath}`, fetchImpl, timeoutMs);
          if (idxRes.ok) {
            const idxJson = (await idxRes.json()) as Partial<CatalogIndexPayload>;
            if (Array.isArray(idxJson.entries) && idxJson.entries.length > 0) {
              return {
                source: 'cdn',
                changedBhajanIds,
                hasDevaPack,
                payload: {
                  generatedAt: idxJson.generatedAt || meta.updatedAt || new Date().toISOString(),
                  version: Number(idxJson.version || remoteVersion),
                  stats: idxJson.stats ?? meta.stats ?? cached?.stats ?? getBundledCatalogIndex().stats,
                  entries: idxJson.entries,
                },
              };
            }
          }
        }
      }
    } catch {
      // Fall through cleanly to API / Firestore / bundled fallback
    }

    const cleanApi = options.apiBaseUrl?.trim().replace(/\/+$/, '') || '';
    if (cleanApi) {
      try {
        const apiRes = await fetchJsonWithTimeout(`${cleanApi}/api/bhajans`, fetchImpl, timeoutMs);
        if (apiRes.ok) {
          const idxJson = (await apiRes.json()) as Partial<CatalogIndexPayload>;
          if (Array.isArray(idxJson.entries) && idxJson.entries.length > 0) {
            return {
              source: 'cloud',
              payload: {
                generatedAt: idxJson.generatedAt || new Date().toISOString(),
                version: Number(idxJson.version || 1),
                stats: idxJson.stats ?? cached?.stats ?? getBundledCatalogIndex().stats,
                entries: idxJson.entries,
              },
            };
          }
        }
      } catch {
        // Fall through to Firestore REST fallback
      }
    }
  }

  // 2. Legacy / Fallback Firestore REST path (also preserves 0.1.0 compatibility)
  const baseUrl = buildDocsBaseUrl(projectId);

  try {
    const metaRes = await fetchJsonWithTimeout(`${baseUrl}/catalogMeta/latest`, fetchImpl, timeoutMs);
    if (!metaRes.ok) {
      return { payload: cached ?? getBundledCatalogIndex(), source: cached ? 'cached' : 'bundled' };
    }
    const metaJson = (await metaRes.json()) as { fields?: Record<string, FirestoreValue> };
    if (!metaJson.fields) {
      return { payload: cached ?? getBundledCatalogIndex(), source: cached ? 'cached' : 'bundled' };
    }
    const meta = fromFirestoreFields(metaJson.fields) as unknown as CatalogMetaDoc;
    const remoteVersion = Number(meta.version || 0);
    const cachedCount = cached?.entries?.length ?? 0;
    const remoteTotal = Number(meta.stats?.totalBhajans ?? cachedCount);
    const changedBhajanIds = Array.isArray(meta.changedBhajanIds)
      ? meta.changedBhajanIds.filter((id): id is string => typeof id === 'string')
      : [];
    if (
      cached &&
      cached.version > 0 &&
      cachedCount > 0 &&
      remoteVersion > 0 &&
      remoteVersion <= cached.version &&
      remoteTotal === cachedCount
    ) {
      return { payload: cached, source: 'cached', changedBhajanIds: [] };
    }
    const shardIds = Array.isArray(meta.shardIds) ? meta.shardIds : [];
    if (shardIds.length === 0) {
      return { payload: cached ?? getBundledCatalogIndex(), source: cached ? 'cached' : 'bundled' };
    }

    const shardResults = await Promise.all(
      shardIds.map(async (sid) => {
        const sRes = await fetchJsonWithTimeout(
          `${baseUrl}/catalogIndexShards/${encodeURIComponent(sid)}`,
          fetchImpl,
          timeoutMs,
        );
        if (!sRes.ok) return null;
        const sJson = (await sRes.json()) as { fields?: Record<string, FirestoreValue> };
        if (!sJson.fields) return null;
        return fromFirestoreFields(sJson.fields) as unknown as CatalogIndexShardDoc;
      }),
    );

    if (shardResults.some((s) => s === null)) {
      return { payload: cached ?? getBundledCatalogIndex(), source: cached ? 'cached' : 'bundled' };
    }

    const entries: BhajanIndexEntry[] = shardResults.flatMap((s) => s?.entries ?? []);
    return {
      source: 'cloud',
      changedBhajanIds,
      payload: {
        generatedAt: meta.updatedAt,
        version: Number(meta.version || 1),
        stats: meta.stats,
        entries,
      },
    };
  } catch {
    return { payload: cached ?? getBundledCatalogIndex(), source: cached ? 'cached' : 'bundled' };
  }
}

/**
 * Lazily fetches the Tier-A2 Devanagari lyrics pack (`catalog/v{N}/deva.json`) from R2 CDN
 * (with `/api/bhajans/deva?v={N}` fallback) ONLY when the user reads in a non-Roman Indic script.
 */
export async function fetchCloudDevaPack(options: {
  version: number;
  cdnBaseUrl?: string | null;
  apiBaseUrl?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<DevanagariPackPayload | null> {
  if (!options.version || options.version <= 0) return null;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const cleanCdn = options.cdnBaseUrl?.trim().replace(/\/+$/, '') || '';
  const cleanApi = options.apiBaseUrl?.trim().replace(/\/+$/, '') || '';

  const urls: string[] = [];
  if (cleanCdn) urls.push(`${cleanCdn}/catalog/v${options.version}/deva.json`);
  if (cleanApi) urls.push(`${cleanApi}/api/bhajans/deva?v=${options.version}`);

  for (const url of urls) {
    try {
      const res = await fetchJsonWithTimeout(url, fetchImpl, timeoutMs);
      if (!res.ok) continue;
      const json = (await res.json()) as Partial<DevanagariPackPayload>;
      if (json && json.entries && typeof json.entries === 'object') {
        return {
          version: Number(json.version || options.version),
          generatedAt: json.generatedAt || new Date().toISOString(),
          entries: json.entries,
        };
      }
    } catch {
      // Try next URL
    }
  }
  return null;
}

/**
 * Lazily fetches a single full `bhajans/{id}` document:
 * - When `cdnBaseUrl` is supplied (`0.2.0+`), checks immutable R2 `bhajans/{id}.v{N}.json`
 *   and `bhajans/{id}.json` first (**0 Firestore reads**).
 * - Falls back seamlessly to Firestore REST (supporting `slugAliases`) and lazily-loaded bundled catalog.
 */
export async function fetchCloudBhajanDetail(
  id: string,
  options: {
    projectId?: string;
    cdnBaseUrl?: string | null;
    apiBaseUrl?: string | null;
    catalogVersion?: number;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  } = {},
): Promise<Bhajan | null> {
  const cleanId = id.trim();
  if (!cleanId) return null;
  const projectId = options.projectId || DEFAULT_FIREBASE_PROJECT_ID;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 6000;
  const cleanCdn = options.cdnBaseUrl?.trim().replace(/\/+$/, '') || '';
  const cleanApi = options.apiBaseUrl?.trim().replace(/\/+$/, '') || '';

  // 1. R2 CDN-first lookup (0 Firestore reads)
  if (cleanCdn) {
    const encodedId = encodeURIComponent(cleanId);
    const cdnCandidates: string[] = [];
    if (options.catalogVersion && options.catalogVersion > 0) {
      cdnCandidates.push(`${cleanCdn}/bhajans/${encodedId}.v${options.catalogVersion}.json`);
    }
    cdnCandidates.push(`${cleanCdn}/bhajans/${encodedId}.json`);
    if (cleanApi) {
      const vq = options.catalogVersion && options.catalogVersion > 0 ? `?v=${options.catalogVersion}` : '';
      cdnCandidates.push(`${cleanApi}/api/bhajans/${encodedId}${vq}`);
    }

    for (const url of cdnCandidates) {
      try {
        const res = await fetchJsonWithTimeout(url, fetchImpl, timeoutMs);
        if (!res.ok) continue;
        const json = (await res.json()) as { bhajan?: Bhajan } & Partial<Bhajan>;
        const candidate = json.bhajan ?? (json.id ? (json as Bhajan) : null);
        if (candidate && candidate.id) {
          return parseFirestoreBhajan(candidate.id, candidate as unknown as Record<string, unknown>);
        }
      } catch {
        // Try next candidate
      }
    }
  }

  // 2. Firestore REST fallback (handles slugAliases & unpropagated edits)
  const baseUrl = buildDocsBaseUrl(projectId);

  try {
    const directRes = await fetchJsonWithTimeout(
      `${baseUrl}/bhajans/${encodeURIComponent(cleanId)}`,
      fetchImpl,
      timeoutMs,
    );
    if (directRes.ok) {
      const doc = (await directRes.json()) as {
        name?: string;
        fields?: Record<string, FirestoreValue>;
      };
      if (doc.fields) {
        const docId = doc.name?.split('/').pop() || cleanId;
        return parseFirestoreBhajan(docId, fromFirestoreFields(doc.fields));
      }
    }

    const qRes = await fetchJsonWithTimeout(`${baseUrl}:runQuery`, fetchImpl, timeoutMs, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'bhajans' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'slugAliases' },
              op: 'ARRAY_CONTAINS',
              value: { stringValue: cleanId },
            },
          },
          limit: 1,
        },
      }),
    });
    if (qRes.ok) {
      const rows = (await qRes.json()) as Array<{
        document?: { name: string; fields?: Record<string, FirestoreValue> };
      }>;
      const first = rows.find((r) => Boolean(r.document?.fields))?.document;
      if (first?.fields) {
        const docId = first.name.split('/').pop() || cleanId;
        return parseFirestoreBhajan(docId, fromFirestoreFields(first.fields));
      }
    }
  } catch {
    // Fall back to bundled catalog when offline
  }

  return getBundledBhajanById(cleanId);
}
