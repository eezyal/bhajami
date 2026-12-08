import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getAdminFirestore } from './firebase-admin';
import { hasCloudConfig } from './firestore-rest';

export type VisitorPlatform = 'web_desktop' | 'web_mobile' | 'ios' | 'android' | 'other';

export interface VisitorDailyPoint {
  date: string; // YYYY-MM-DD (UTC)
  count: number;
}

export interface VisitorMetricsSummary {
  trackingStartedAt: string | null;
  updatedAt: string | null;
  totalUnique: number;
  activeToday: number;
  activeLast7d: number;
  activeLast30d: number;
  byPlatform: Record<string, number>;
  trend30d: VisitorDailyPoint[];
}

interface LocalVisitorRecord {
  firstSeenDay: string;
  lastSeenDay: string;
  platform: VisitorPlatform;
  script: string;
}

interface LocalVisitorStore {
  trackingStartedAt: string | null;
  updatedAt: string | null;
  visitors: Record<string, LocalVisitorRecord>;
  dailyCounts: Record<string, number>;
  byPlatform: Record<string, number>;
}

const VALID_VISITOR_ID_RE = /^[a-zA-Z0-9_-]{16,64}$/;
const VALID_SCRIPT_RE = /^[a-z0-9_-]{1,24}$/;
const VALID_PLATFORMS = new Set<VisitorPlatform>([
  'web_desktop',
  'web_mobile',
  'ios',
  'android',
  'other',
]);

/** Validates an anonymous first-party client visitor identifier. */
export function isValidVisitorId(raw: unknown): raw is string {
  return typeof raw === 'string' && VALID_VISITOR_ID_RE.test(raw);
}

/** Hashes a client visitor ID with a domain-separated prefix before server persistence. */
export function hashVisitorId(visitorId: string): string {
  return crypto
    .createHash('sha256')
    .update(`bhajami-visitor-v1:${visitorId}`)
    .digest('hex')
    .slice(0, 24);
}

function sanitizePlatform(raw: unknown): VisitorPlatform {
  if (typeof raw !== 'string') return 'other';
  const clean = raw.trim().toLowerCase() as VisitorPlatform;
  return VALID_PLATFORMS.has(clean) ? clean : 'other';
}

function sanitizeScript(raw: unknown): string {
  if (typeof raw !== 'string') return 'roman';
  const clean = raw.trim().toLowerCase();
  return VALID_SCRIPT_RE.test(clean) ? clean : 'roman';
}

function toUtcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function toUtcIso(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function addUtcDays(dayStr: string, deltaDays: number): string {
  const ms = Date.parse(`${dayStr}T00:00:00Z`);
  if (!Number.isFinite(ms)) return dayStr;
  return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

function resolveLocalVisitorStorePath(): string {
  const override = process.env.BHAJAMI_DATA_DIR?.trim();
  const baseDir = override
    ? path.resolve(override)
    : fs.existsSync(path.resolve(process.cwd(), 'apps/web'))
      ? path.resolve(process.cwd(), 'apps/web/data')
      : path.resolve(process.cwd(), 'data');
  return path.join(baseDir, 'admin-visitor-metrics.json');
}

function sanitizeNumberMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    const n = Number(v);
    if (key && Number.isFinite(n) && n > 0) {
      out[key] = Math.round(n);
    }
  }
  return out;
}

/** Builds a dense 30-day UTC daily series from tracking start (capped at cutoff30d) through today. */
export function buildTrend30d(
  dailyCounts: Record<string, number>,
  trackingStartedAt: string | null,
  nowDate: Date,
): VisitorDailyPoint[] {
  const todayUtc = toUtcDay(nowDate);
  const cutoff30d = addUtcDays(todayUtc, -29);
  const countKeys = Object.keys(dailyCounts).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();

  if (!trackingStartedAt && countKeys.length === 0) {
    return [];
  }

  let startDay = trackingStartedAt ? trackingStartedAt.slice(0, 10) : countKeys[0];
  if (countKeys[0] && countKeys[0] < startDay) {
    startDay = countKeys[0];
  }
  if (startDay < cutoff30d) {
    startDay = cutoff30d;
  }
  if (startDay > todayUtc) {
    startDay = todayUtc;
  }

  const points: VisitorDailyPoint[] = [];
  let cursor = startDay;
  for (let i = 0; i < 31 && cursor <= todayUtc; i++) {
    points.push({
      date: cursor,
      count: Math.max(0, Math.round(Number(dailyCounts[cursor] || 0))),
    });
    cursor = addUtcDays(cursor, 1);
  }
  return points;
}

function readLocalVisitorStore(filePath: string): LocalVisitorStore {
  const empty: LocalVisitorStore = {
    trackingStartedAt: null,
    updatedAt: null,
    visitors: {},
    dailyCounts: {},
    byPlatform: {},
  };
  if (!fs.existsSync(filePath)) return empty;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Partial<LocalVisitorStore>;
    return {
      trackingStartedAt: typeof parsed.trackingStartedAt === 'string' ? parsed.trackingStartedAt : null,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
      visitors:
        parsed.visitors && typeof parsed.visitors === 'object' && !Array.isArray(parsed.visitors)
          ? (parsed.visitors as Record<string, LocalVisitorRecord>)
          : {},
      dailyCounts: sanitizeNumberMap(parsed.dailyCounts),
      byPlatform: sanitizeNumberMap(parsed.byPlatform),
    };
  } catch {
    return empty;
  }
}

/**
 * Records a privacy-safe first-party visit ping, deduplicated once per UTC calendar day per visitorHash.
 */
export async function recordFirstPartyVisit(params: {
  visitorId: string;
  platform?: unknown;
  script?: unknown;
  now?: Date;
}): Promise<{ ok: boolean; counted: boolean; isNewVisitor: boolean; day: string }> {
  const nowDate = params.now ?? new Date();
  const day = toUtcDay(nowDate);
  const nowIso = toUtcIso(nowDate);
  const visitorHash = hashVisitorId(params.visitorId);
  const platform = sanitizePlatform(params.platform);
  const script = sanitizeScript(params.script);

  const db = hasCloudConfig() ? getAdminFirestore() : null;
  if (db) {
    const visitorRef = db.collection('adminVisitorIndex').doc(visitorHash);
    const summaryRef = db.collection('adminMetrics').doc('visitorSummary');

    const result = await db.runTransaction(async (tx) => {
      const [visitorSnap, summarySnap] = await Promise.all([
        tx.get(visitorRef),
        tx.get(summaryRef),
      ]);

      const existingVisitor = visitorSnap.exists
        ? (visitorSnap.data() as Record<string, unknown>)
        : null;
      if (existingVisitor && existingVisitor.lastSeenDay === day) {
        return { ok: true, counted: false, isNewVisitor: false, day };
      }

      const isNewVisitor = !visitorSnap.exists;
      tx.set(visitorRef, {
        firstSeenDay: isNewVisitor
          ? day
          : typeof existingVisitor?.firstSeenDay === 'string'
            ? existingVisitor.firstSeenDay
            : day,
        lastSeenDay: day,
        firstSeenAt: isNewVisitor
          ? nowIso
          : typeof existingVisitor?.firstSeenAt === 'string'
            ? existingVisitor.firstSeenAt
            : nowIso,
        lastSeenAt: nowIso,
        platform,
        script,
      });

      const prevSummary = summarySnap.exists
        ? (summarySnap.data() as Record<string, unknown>)
        : {};
      const prevDaily = sanitizeNumberMap(prevSummary.dailyCounts);
      const prevPlatform = sanitizeNumberMap(prevSummary.byPlatform);

      const nextDaily: Record<string, number> = {
        ...prevDaily,
        [day]: (prevDaily[day] || 0) + 1,
      };
      const nextPlatform: Record<string, number> = isNewVisitor
        ? {
            ...prevPlatform,
            [platform]: (prevPlatform[platform] || 0) + 1,
          }
        : prevPlatform;

      tx.set(
        summaryRef,
        {
          trackingStartedAt:
            typeof prevSummary.trackingStartedAt === 'string' && prevSummary.trackingStartedAt
              ? prevSummary.trackingStartedAt
              : nowIso,
          updatedAt: nowIso,
          totalUniqueVisitors:
            Math.max(0, Number(prevSummary.totalUniqueVisitors || 0)) + (isNewVisitor ? 1 : 0),
          dailyCounts: nextDaily,
          byPlatform: nextPlatform,
        },
        { merge: true },
      );

      return { ok: true, counted: true, isNewVisitor, day };
    });

    return result;
  }

  // Local / test fallback persisted to JSON in BHAJAMI_DATA_DIR
  const filePath = resolveLocalVisitorStorePath();
  const store = readLocalVisitorStore(filePath);
  const existing = store.visitors[visitorHash];
  if (existing && existing.lastSeenDay === day) {
    return { ok: true, counted: false, isNewVisitor: false, day };
  }

  const isNewVisitor = !existing;
  store.visitors[visitorHash] = {
    firstSeenDay: isNewVisitor ? day : existing.firstSeenDay || day,
    lastSeenDay: day,
    platform,
    script,
  };
  store.dailyCounts[day] = (store.dailyCounts[day] || 0) + 1;
  if (isNewVisitor) {
    store.byPlatform[platform] = (store.byPlatform[platform] || 0) + 1;
  }
  store.trackingStartedAt = store.trackingStartedAt || nowIso;
  store.updatedAt = nowIso;

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(store, null, 2));
  return { ok: true, counted: true, isNewVisitor, day };
}

/** Loads aggregated first-party unique visitor counts and 30-day UTC daily trend. */
export async function loadVisitorMetricsSummary(
  now: Date = new Date(),
): Promise<VisitorMetricsSummary> {
  const empty: VisitorMetricsSummary = {
    trackingStartedAt: null,
    updatedAt: null,
    totalUnique: 0,
    activeToday: 0,
    activeLast7d: 0,
    activeLast30d: 0,
    byPlatform: {},
    trend30d: [],
  };

  const todayUtc = toUtcDay(now);
  const cutoff7d = addUtcDays(todayUtc, -6);
  const cutoff30d = addUtcDays(todayUtc, -29);

  const db = hasCloudConfig() ? getAdminFirestore() : null;
  if (db) {
    try {
      const [summarySnap, count7dSnap, count30dSnap] = await Promise.all([
        db.collection('adminMetrics').doc('visitorSummary').get(),
        db.collection('adminVisitorIndex').where('lastSeenDay', '>=', cutoff7d).count().get(),
        db.collection('adminVisitorIndex').where('lastSeenDay', '>=', cutoff30d).count().get(),
      ]);

      const d = summarySnap.exists ? (summarySnap.data() as Record<string, unknown>) : {};
      const dailyCounts = sanitizeNumberMap(d.dailyCounts);
      const byPlatform = sanitizeNumberMap(d.byPlatform);
      const trackingStartedAt =
        typeof d.trackingStartedAt === 'string' ? d.trackingStartedAt : null;
      const updatedAt = typeof d.updatedAt === 'string' ? d.updatedAt : null;

      const activeToday = Math.max(0, Number(dailyCounts[todayUtc] || 0));
      const activeLast7d = Math.max(activeToday, Number(count7dSnap.data().count || 0));
      const activeLast30d = Math.max(activeLast7d, Number(count30dSnap.data().count || 0));
      const totalUnique = Math.max(
        Math.max(0, Number(d.totalUniqueVisitors || 0)),
        activeLast30d,
      );

      return {
        trackingStartedAt,
        updatedAt,
        totalUnique,
        activeToday,
        activeLast7d,
        activeLast30d,
        byPlatform,
        trend30d: buildTrend30d(dailyCounts, trackingStartedAt, now),
      };
    } catch {
      return empty;
    }
  }

  const filePath = resolveLocalVisitorStorePath();
  if (!fs.existsSync(filePath)) return empty;
  const store = readLocalVisitorStore(filePath);
  const visitorRecords = Object.values(store.visitors);
  const activeToday = Math.max(0, Number(store.dailyCounts[todayUtc] || 0));
  const activeLast7d = visitorRecords.filter((v) => v.lastSeenDay >= cutoff7d).length;
  const activeLast30d = visitorRecords.filter((v) => v.lastSeenDay >= cutoff30d).length;
  const totalUnique = visitorRecords.length;

  return {
    trackingStartedAt: store.trackingStartedAt,
    updatedAt: store.updatedAt,
    totalUnique,
    activeToday: Math.max(activeToday, visitorRecords.filter((v) => v.lastSeenDay === todayUtc).length),
    activeLast7d,
    activeLast30d,
    byPlatform: store.byPlatform,
    trend30d: buildTrend30d(store.dailyCounts, store.trackingStartedAt, now),
  };
}
