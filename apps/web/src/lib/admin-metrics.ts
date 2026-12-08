import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getAdminFirestore } from './firebase-admin';
import { hasCloudConfig } from './firestore-rest';
import { listAppFeedback, type FeedbackCategory } from './feedback-store';
import { logEvent } from './logger';
import {
  loadVisitorMetricsSummary,
  type VisitorMetricsSummary,
} from './visitor-metrics';

export const ADMIN_METRICS_CACHE_TTL_MS = 5 * 60 * 1000; // 5-minute in-memory cache
const GA4_ANALYTICS_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GA4_DATA_API_BASE = 'https://analyticsdata.googleapis.com/v1beta';

export interface ScriptUsageEntry {
  script: string;
  events: number;
  users: number;
}

export interface DailyActivePoint {
  date: string; // YYYY-MM-DD
  active1d: number;
  active7d: number;
  active28d: number;
}

export interface Ga4MetricsSnapshot {
  configured: boolean;
  propertyId: string | null;
  error?: string | null;
  realtime: {
    totalActiveUsers: number;
    webUsers: number;
    iosUsers: number;
    androidUsers: number;
    otherUsers: number;
  };
  summary: {
    dau: number;
    wau: number;
    mau: number;
  };
  trend30d: DailyActivePoint[];
  scriptUsage: {
    '1d': ScriptUsageEntry[];
    '7d': ScriptUsageEntry[];
    '30d': ScriptUsageEntry[];
  };
}

export interface SignupDailyPoint {
  date: string; // YYYY-MM-DD (UTC)
  count: number;
}

export interface SignedInMetricsSummary {
  source: 'live' | 'rollup' | 'local';
  updatedAt: string | null;
  totalUsers: number;
  scriptCounts: Record<string, number>;
  themeCounts: Record<string, number>;
  activeLast1d: number;
  activeLast7d: number;
  activeLast30d: number;
  activeListeners: number;
  usersWithFavorites: number;
  signupsByDay: SignupDailyPoint[];
}

export interface FeedbackMetricsSummary {
  total: number;
  newCount: number;
  reviewedCount: number;
  resolvedCount: number;
  byCategory: Record<FeedbackCategory, number>;
}

export interface AdminMetricsPayload {
  generatedAt: string;
  cachedUntil: string;
  fromCache: boolean;
  ga4: Ga4MetricsSnapshot;
  signedIn: SignedInMetricsSummary;
  visitors: VisitorMetricsSummary;
  feedback: FeedbackMetricsSummary;
}

interface ServiceAccountCreds {
  client_email: string;
  private_key: string;
}

interface Ga4ApiRow {
  dimensionValues?: Array<{ value?: string }>;
  metricValues?: Array<{ value?: string }>;
}

interface Ga4ApiResponse {
  rows?: Ga4ApiRow[];
  error?: { message?: string; status?: string };
}

let cachedMetrics: { payload: AdminMetricsPayload; expiresAt: number } | null = null;
let cachedOauthToken: { accessToken: string; expiresAt: number } | null = null;

export function clearAdminMetricsCacheForTest(): void {
  cachedMetrics = null;
  cachedOauthToken = null;
}

function loadServiceAccountCreds(): ServiceAccountCreds | null {
  if (process.env.DISABLE_CLOUD_FIRESTORE_SYNC === '1') return null;
  try {
    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()) {
      const parsed = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON) as Partial<ServiceAccountCreds>;
      if (parsed.client_email && parsed.private_key) {
        return { client_email: parsed.client_email, private_key: parsed.private_key };
      }
    }
    const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
    if (credPath && fs.existsSync(credPath)) {
      const parsed = JSON.parse(fs.readFileSync(credPath, 'utf-8')) as Partial<ServiceAccountCreds>;
      if (parsed.client_email && parsed.private_key) {
        return { client_email: parsed.client_email, private_key: parsed.private_key };
      }
    }
  } catch {
    // Non-fatal
  }
  return null;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function getGoogleAnalyticsAccessToken(
  creds: ServiceAccountCreds,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  if (cachedOauthToken && Date.now() < cachedOauthToken.expiresAt - 60_000) {
    return cachedOauthToken.accessToken;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: creds.client_email,
      scope: GA4_ANALYTICS_SCOPE,
      aud: OAUTH_TOKEN_URL,
      exp: nowSec + 3600,
      iat: nowSec,
    }),
  );
  const unsignedJwt = `${header}.${claimSet}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsignedJwt);
  signer.end();
  const signature = base64UrlEncode(signer.sign(creds.private_key));
  const assertion = `${unsignedJwt}.${signature}`;

  const form = new URLSearchParams();
  form.set('grant_type', 'urn:ietf:params:oauth:grant-type:jwt-bearer');
  form.set('assertion', assertion);

  const res = await fetchImpl(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) {
    throw new Error(`Google OAuth token exchange failed (HTTP ${res.status})`);
  }
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error('Google OAuth response missing access_token');
  }
  cachedOauthToken = {
    accessToken: json.access_token,
    expiresAt: Date.now() + Number(json.expires_in || 3600) * 1000,
  };
  return json.access_token;
}

function parseIntMetric(raw: string | undefined): number {
  const n = Number(raw ?? '0');
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

function formatGaDate(yyyymmdd: string | undefined): string {
  if (!yyyymmdd || !/^\d{8}$/.test(yyyymmdd)) return yyyymmdd || '';
  return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
}

/** Parses GA4 `runRealtimeReport` grouped by `platform` into Web vs iOS vs Android live counts. */
export function parseGa4RealtimeResponse(json: Ga4ApiResponse): Ga4MetricsSnapshot['realtime'] {
  let webUsers = 0;
  let iosUsers = 0;
  let androidUsers = 0;
  let otherUsers = 0;

  for (const row of json.rows ?? []) {
    const plat = (row.dimensionValues?.[0]?.value || '').trim().toLowerCase();
    const count = parseIntMetric(row.metricValues?.[0]?.value);
    if (plat === 'web') webUsers += count;
    else if (plat === 'ios') iosUsers += count;
    else if (plat === 'android') androidUsers += count;
    else otherUsers += count;
  }

  return {
    totalActiveUsers: webUsers + iosUsers + androidUsers + otherUsers,
    webUsers,
    iosUsers,
    androidUsers,
    otherUsers,
  };
}

/** Parses GA4 `runReport` with `date` + `active1DayUsers`, `active7DayUsers`, `active28DayUsers`. */
export function parseGa4TrendResponse(json: Ga4ApiResponse): {
  summary: Ga4MetricsSnapshot['summary'];
  trend30d: DailyActivePoint[];
} {
  const points: DailyActivePoint[] = [];
  for (const row of json.rows ?? []) {
    const date = formatGaDate(row.dimensionValues?.[0]?.value);
    if (!date) continue;
    points.push({
      date,
      active1d: parseIntMetric(row.metricValues?.[0]?.value),
      active7d: parseIntMetric(row.metricValues?.[1]?.value),
      active28d: parseIntMetric(row.metricValues?.[2]?.value),
    });
  }
  points.sort((a, b) => a.date.localeCompare(b.date));
  const latest = points.at(-1);
  return {
    summary: {
      dau: latest?.active1d ?? 0,
      wau: latest?.active7d ?? 0,
      mau: latest?.active28d ?? 0,
    },
    trend30d: points.slice(-30),
  };
}

/** Parses GA4 `lyrics_script_selected` counts by `customEvent:script`. */
export function parseGa4ScriptUsageResponse(json: Ga4ApiResponse): ScriptUsageEntry[] {
  const map = new Map<string, ScriptUsageEntry>();
  for (const row of json.rows ?? []) {
    const rawScript = (row.dimensionValues?.[0]?.value || '').trim().toLowerCase();
    if (!rawScript || rawScript === '(not set)') continue;
    const events = parseIntMetric(row.metricValues?.[0]?.value);
    const users = parseIntMetric(row.metricValues?.[1]?.value);
    const prev = map.get(rawScript);
    if (prev) {
      prev.events += events;
      prev.users += users;
    } else {
      map.set(rawScript, { script: rawScript, events, users });
    }
  }
  return Array.from(map.values()).sort((a, b) => b.users - a.users || b.events - a.events);
}

function createEmptyGa4Snapshot(
  propertyId: string | null,
  configured: boolean,
  error: string | null = null,
): Ga4MetricsSnapshot {
  return {
    configured,
    propertyId,
    error,
    realtime: {
      totalActiveUsers: 0,
      webUsers: 0,
      iosUsers: 0,
      androidUsers: 0,
      otherUsers: 0,
    },
    summary: { dau: 0, wau: 0, mau: 0 },
    trend30d: [],
    scriptUsage: { '1d': [], '7d': [], '30d': [] },
  };
}

export async function fetchGa4MetricsSnapshot(options?: {
  propertyId?: string | null;
  accessTokenOverride?: string;
  fetchImpl?: typeof fetch;
}): Promise<Ga4MetricsSnapshot> {
  const rawProp = (options?.propertyId ?? process.env.GA4_PROPERTY_ID ?? '').trim();
  const propertyId = rawProp.replace(/^properties\//, '') || null;
  if (!propertyId) {
    return createEmptyGa4Snapshot(null, false, null);
  }

  const doFetch = options?.fetchImpl ?? fetch;
  let token = options?.accessTokenOverride || '';
  if (!token) {
    const creds = loadServiceAccountCreds();
    if (!creds) {
      return createEmptyGa4Snapshot(
        propertyId,
        false,
        'GCP service account credentials are not available for GA4 Data API queries.',
      );
    }
    try {
      token = await getGoogleAnalyticsAccessToken(creds, doFetch);
    } catch (err) {
      return createEmptyGa4Snapshot(
        propertyId,
        true,
        err instanceof Error ? err.message : 'Unable to authenticate with Google Analytics Data API',
      );
    }
  }

  const authHeaders = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  const postGa4 = async (endpoint: string, body: unknown): Promise<Ga4ApiResponse> => {
    const res = await doFetch(`${GA4_DATA_API_BASE}/properties/${encodeURIComponent(propertyId)}${endpoint}`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => ({}))) as Ga4ApiResponse;
    if (!res.ok) {
      throw new Error(json.error?.message || `GA4 API ${endpoint} failed (HTTP ${res.status})`);
    }
    return json;
  };

  const runScriptWindow = async (startDate: string): Promise<ScriptUsageEntry[]> => {
    try {
      const json = await postGa4(':runReport', {
        dateRanges: [{ startDate, endDate: 'today' }],
        dimensions: [{ name: 'customEvent:script' }],
        metrics: [{ name: 'eventCount' }, { name: 'activeUsers' }],
        dimensionFilter: {
          filter: {
            fieldName: 'eventName',
            stringFilter: { matchType: 'EXACT', value: 'lyrics_script_selected' },
          },
        },
        limit: 25,
      });
      return parseGa4ScriptUsageResponse(json);
    } catch {
      // Custom dimension `script` may not be registered in GA4 Admin yet; degrade gracefully
      return [];
    }
  };

  try {
    const [realtimeJson, trendJson, script1d, script7d, script30d] = await Promise.all([
      postGa4(':runRealtimeReport', {
        dimensions: [{ name: 'platform' }],
        metrics: [{ name: 'activeUsers' }],
      }).catch((): Ga4ApiResponse => ({ rows: [] })),
      postGa4(':runReport', {
        dateRanges: [{ startDate: '29daysAgo', endDate: 'today' }],
        dimensions: [{ name: 'date' }],
        metrics: [
          { name: 'active1DayUsers' },
          { name: 'active7DayUsers' },
          { name: 'active28DayUsers' },
        ],
        orderBys: [{ dimension: { dimensionName: 'date' }, desc: false }],
        limit: 35,
      }),
      runScriptWindow('1daysAgo'),
      runScriptWindow('7daysAgo'),
      runScriptWindow('30daysAgo'),
    ]);

    const realtime = parseGa4RealtimeResponse(realtimeJson);
    const { summary, trend30d } = parseGa4TrendResponse(trendJson);
    return {
      configured: true,
      propertyId,
      error: null,
      realtime,
      summary,
      trend30d,
      scriptUsage: {
        '1d': script1d,
        '7d': script7d,
        '30d': script30d,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to query Google Analytics Data API';
    logEvent('warn', {
      route: 'admin-metrics.fetchGa4MetricsSnapshot',
      errCode: 'ga4_query_failed',
      message: msg,
    });
    return createEmptyGa4Snapshot(propertyId, true, msg);
  }
}

function resolveLocalSignedInSummaryPath(): string {
  const override = process.env.BHAJAMI_DATA_DIR?.trim();
  const baseDir = override
    ? path.resolve(override)
    : fs.existsSync(path.resolve(process.cwd(), 'apps/web'))
      ? path.resolve(process.cwd(), 'apps/web/data')
      : path.resolve(process.cwd(), 'data');
  return path.join(baseDir, 'admin-metrics-summary.json');
}

function sanitizeCountMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    const num = Number(v);
    if (key && Number.isFinite(num) && num > 0) {
      out[key] = Math.round(num);
    }
  }
  return out;
}

function sanitizeSignupsByDay(raw: unknown): SignupDailyPoint[] {
  if (!Array.isArray(raw)) return [];
  const out: SignupDailyPoint[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const date = typeof rec.date === 'string' ? rec.date.trim() : '';
    const count = Number(rec.count || 0);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(count) && count >= 0) {
      out.push({ date, count: Math.round(count) });
    }
  }
  out.sort((a, b) => a.date.localeCompare(b.date));
  return out.slice(-30);
}

function parseDocTimestampMs(raw: unknown): number | null {
  if (typeof raw === 'string' && raw.trim()) {
    const ms = Date.parse(raw.trim());
    return Number.isFinite(ms) ? ms : null;
  }
  if (raw && typeof raw === 'object' && 'toMillis' in raw) {
    const toMillis = (raw as { toMillis?: unknown }).toMillis;
    if (typeof toMillis === 'function') {
      const ms = (toMillis as () => number)();
      return Number.isFinite(ms) ? ms : null;
    }
  }
  if (raw instanceof Date && Number.isFinite(raw.getTime())) {
    return raw.getTime();
  }
  return null;
}

/**
 * Aggregates zero-PII signed-in user metrics from Firestore `users` documents.
 */
export function aggregateSignedInUserDocs(
  docs: Array<Record<string, unknown>>,
  now: Date = new Date(),
  source: 'live' | 'rollup' | 'local' = 'live',
): SignedInMetricsSummary {
  const nowMs = now.getTime();
  const cutoff1dMs = nowMs - 86_400_000;
  const cutoff7dMs = nowMs - 7 * 86_400_000;
  const cutoff30dMs = nowMs - 30 * 86_400_000;
  const cutoff30dDay = new Date(nowMs - 29 * 86_400_000).toISOString().slice(0, 10);
  const todayDay = now.toISOString().slice(0, 10);

  let totalUsers = 0;
  let activeLast1d = 0;
  let activeLast7d = 0;
  let activeLast30d = 0;
  let activeListeners = 0;
  let usersWithFavorites = 0;
  const scriptCounts: Record<string, number> = {};
  const themeCounts: Record<string, number> = {};
  const signupMap: Record<string, number> = {};

  for (const doc of docs) {
    if (!doc || typeof doc !== 'object') continue;
    totalUsers++;

    const prefs =
      doc.preferences && typeof doc.preferences === 'object' && !Array.isArray(doc.preferences)
        ? (doc.preferences as Record<string, unknown>)
        : null;

    const rawScript =
      typeof doc.preferredScript === 'string' && doc.preferredScript.trim()
        ? doc.preferredScript
        : typeof prefs?.preferredScript === 'string' && prefs.preferredScript.trim()
          ? prefs.preferredScript
          : 'roman';
    const script = rawScript.trim().toLowerCase().slice(0, 32) || 'roman';
    scriptCounts[script] = (scriptCounts[script] || 0) + 1;

    const rawTheme =
      typeof prefs?.theme === 'string' && prefs.theme.trim()
        ? prefs.theme
        : typeof doc.theme === 'string' && doc.theme.trim()
          ? doc.theme
          : '';
    if (rawTheme) {
      const theme = rawTheme.trim().toLowerCase().slice(0, 40);
      themeCounts[theme] = (themeCounts[theme] || 0) + 1;
    }

    if (Array.isArray(doc.recentlyPlayed) && doc.recentlyPlayed.length > 0) {
      activeListeners++;
    }
    if (Array.isArray(doc.favorites) && doc.favorites.length > 0) {
      usersWithFavorites++;
    }

    const updatedMs = parseDocTimestampMs(doc.updatedAt);
    const lastLoginMs = parseDocTimestampMs(doc.lastLoginAt);
    const createdMs = parseDocTimestampMs(doc.createdAt);
    const activityCandidates = [updatedMs, lastLoginMs, createdMs].filter(
      (ms): ms is number => ms !== null,
    );
    if (activityCandidates.length > 0) {
      const latestMs = Math.max(...activityCandidates);
      if (latestMs >= cutoff30dMs) activeLast30d++;
      if (latestMs >= cutoff7dMs) activeLast7d++;
      if (latestMs >= cutoff1dMs) activeLast1d++;
    }

    if (createdMs !== null) {
      const day = new Date(createdMs).toISOString().slice(0, 10);
      if (day >= cutoff30dDay && day <= todayDay) {
        signupMap[day] = (signupMap[day] || 0) + 1;
      }
    }
  }

  const signupsByDay = Object.entries(signupMap)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, count]) => ({ date, count }));

  return {
    source,
    updatedAt: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    totalUsers,
    scriptCounts,
    themeCounts,
    activeLast1d,
    activeLast7d,
    activeLast30d,
    activeListeners,
    usersWithFavorites,
    signupsByDay,
  };
}

function hydrateSummaryRecord(
  d: Record<string, unknown>,
  source: 'rollup' | 'local',
): SignedInMetricsSummary {
  return {
    source,
    updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : null,
    totalUsers: Math.max(0, Number(d.totalUsers || 0)),
    scriptCounts: sanitizeCountMap(d.scriptCounts),
    themeCounts: sanitizeCountMap(d.themeCounts),
    activeLast1d: Math.max(0, Number(d.activeLast1d || 0)),
    activeLast7d: Math.max(0, Number(d.activeLast7d || 0)),
    activeLast30d: Math.max(0, Number(d.activeLast30d || 0)),
    activeListeners: Math.max(0, Number(d.activeListeners || 0)),
    usersWithFavorites: Math.max(0, Number(d.usersWithFavorites || 0)),
    signupsByDay: sanitizeSignupsByDay(d.signupsByDay),
  };
}

export async function loadSignedInMetricsSummary(): Promise<SignedInMetricsSummary> {
  const db = hasCloudConfig() ? getAdminFirestore() : null;
  if (db) {
    try {
      const usersSnap = await db
        .collection('users')
        .select(
          'preferredScript',
          'preferences',
          'theme',
          'createdAt',
          'updatedAt',
          'lastLoginAt',
          'recentlyPlayed',
          'favorites',
        )
        .limit(5000)
        .get();
      if (usersSnap.size < 5000) {
        const docs = usersSnap.docs.map((snap) => snap.data() as Record<string, unknown>);
        return aggregateSignedInUserDocs(docs, new Date(), 'live');
      }
    } catch {
      // Fall back to daily pre-aggregated summary document
    }

    try {
      const snap = await db.collection('adminMetrics').doc('signedInSummary').get();
      if (!snap.exists) {
        return hydrateSummaryRecord({}, 'rollup');
      }
      return hydrateSummaryRecord(snap.data() as Record<string, unknown>, 'rollup');
    } catch {
      return hydrateSummaryRecord({}, 'rollup');
    }
  }

  const localPath = resolveLocalSignedInSummaryPath();
  if (!fs.existsSync(localPath)) return hydrateSummaryRecord({}, 'local');
  try {
    const d = JSON.parse(fs.readFileSync(localPath, 'utf-8')) as Record<string, unknown>;
    return hydrateSummaryRecord(d, 'local');
  } catch {
    return hydrateSummaryRecord({}, 'local');
  }
}

export async function computeFeedbackMetricsSummary(): Promise<FeedbackMetricsSummary> {
  const items = await listAppFeedback(200);
  const byCategory: Record<FeedbackCategory, number> = {
    bug: 0,
    crash: 0,
    lyrics_audio: 0,
    suggestion: 0,
    general: 0,
  };
  let newCount = 0;
  let reviewedCount = 0;
  let resolvedCount = 0;

  for (const item of items) {
    if (item.status === 'new') newCount++;
    else if (item.status === 'reviewed') reviewedCount++;
    else if (item.status === 'resolved') resolvedCount++;
    if (item.category in byCategory) {
      byCategory[item.category]++;
    }
  }

  return {
    total: items.length,
    newCount,
    reviewedCount,
    resolvedCount,
    byCategory,
  };
}

/**
 * Returns the complete Phase 5 Admin Metrics Dashboard snapshot with a 5-minute in-memory cache.
 */
export async function getAdminMetricsDashboard(options?: {
  forceRefresh?: boolean;
  propertyId?: string | null;
  accessTokenOverride?: string;
  fetchImpl?: typeof fetch;
}): Promise<AdminMetricsPayload> {
  if (!options?.forceRefresh && cachedMetrics && Date.now() < cachedMetrics.expiresAt) {
    return { ...cachedMetrics.payload, fromCache: true };
  }

  const [ga4, signedIn, visitors, feedback] = await Promise.all([
    fetchGa4MetricsSnapshot({
      propertyId: options?.propertyId,
      accessTokenOverride: options?.accessTokenOverride,
      fetchImpl: options?.fetchImpl,
    }),
    loadSignedInMetricsSummary(),
    loadVisitorMetricsSummary(),
    computeFeedbackMetricsSummary(),
  ]);

  const now = Date.now();
  const payload: AdminMetricsPayload = {
    generatedAt: new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    cachedUntil: new Date(now + ADMIN_METRICS_CACHE_TTL_MS).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    fromCache: false,
    ga4,
    signedIn,
    visitors,
    feedback,
  };

  cachedMetrics = {
    payload,
    expiresAt: now + ADMIN_METRICS_CACHE_TTL_MS,
  };
  return payload;
}
