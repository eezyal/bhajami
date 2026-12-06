export const ACTIVITY_LOG_VERSION = 1;
export const MAX_ACTIVITY_LOG_EVENTS = 100;
export const MAX_ACTIVITY_LOG_BYTES = 16 * 1024; // 16 KB hard cap per device/day

export type ActivityAction =
  | 'boot'
  | 'nav'
  | 'script'
  | 'bhajan_open'
  | 'search'
  | 'api_err'
  | 'crash'
  | 'feedback_open';

const ALLOWED_ACTIONS = new Set<ActivityAction>([
  'boot',
  'nav',
  'script',
  'bhajan_open',
  'search',
  'api_err',
  'crash',
  'feedback_open',
]);

/**
 * Strict allowlist of non-PII scalar keys permitted in activity event details.
 * Never allows emails, display names, UIDs, auth tokens, raw search query strings, or invite codes.
 */
const ALLOWED_DETAIL_KEYS = new Set<string>([
  'platform',
  'appVersion',
  'viewport',
  'theme',
  'indexVersion',
  'indexSource',
  'view',
  'script',
  'bhajanId',
  'mediaMode',
  'errCode',
  'resultCount',
  'hasFacet',
  'ms',
  'route',
  'status',
  'errorName',
  'digest',
  'source',
  'category',
]);

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const SENSITIVE_QUERY_PATTERN = /[?&](token|key|secret|email|invite|code|auth|session)=/i;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/;

export type ActivityDetailValue = string | number | boolean;

export interface ActivityLogEvent {
  /** Compact UTC time string (`HH:MM:SS`) for same-day chronological debugging. */
  t: string;
  /** Structured allowlisted action name. */
  act: ActivityAction;
  /** Optional allowlisted non-PII metadata fields. */
  d?: Record<string, ActivityDetailValue>;
}

export interface DailyActivityLog {
  version: 1;
  /** UTC calendar day (`YYYY-MM-DD`). Automatically resets when day rolls over. */
  date: string;
  events: ActivityLogEvent[];
}

export function getUtcDateKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function getUtcTimeKey(now: Date = new Date()): string {
  return now.toISOString().slice(11, 19);
}

export function createEmptyDailyActivityLog(now: Date = new Date()): DailyActivityLog {
  return {
    version: ACTIVITY_LOG_VERSION,
    date: getUtcDateKey(now),
    events: [],
  };
}

function sanitizeDetailValue(key: string, value: unknown): ActivityDetailValue | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.round(value * 100) / 100 : undefined;
  }
  if (typeof value !== 'string') return undefined;

  let clean = value.replace(/[\r\n\t]+/g, ' ').trim();
  if (!clean) return undefined;

  // Strip URL query strings on route patterns so tokens/params never leak
  if (key === 'route') {
    const qIdx = clean.indexOf('?');
    if (qIdx >= 0) clean = clean.slice(0, qIdx);
  }

  // Defense-in-depth PII / credential scrubber
  if (EMAIL_PATTERN.test(clean) || SENSITIVE_QUERY_PATTERN.test(clean) || JWT_PATTERN.test(clean)) {
    return '[redacted]';
  }

  return clean.slice(0, 80);
}

export function sanitizeActivityDetails(
  raw: Record<string, unknown> | undefined | null,
): Record<string, ActivityDetailValue> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, ActivityDetailValue> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (!ALLOWED_DETAIL_KEYS.has(key)) continue;
    const clean = sanitizeDetailValue(key, value);
    if (clean !== undefined) {
      out[key] = clean;
      count++;
      if (count >= 8) break;
    }
  }
  return count > 0 ? out : undefined;
}

function utf8ByteLength(str: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).length;
  }
  return str.length * 2;
}

/**
 * Appends a privacy-safe event to the daily ring buffer, automatically rolling over at
 * midnight UTC and evicting oldest entries to stay strictly within `MAX_ACTIVITY_LOG_EVENTS`
 * and `MAX_ACTIVITY_LOG_BYTES`.
 */
export function appendDailyActivityEvent(
  current: DailyActivityLog | null | undefined,
  input: { act: ActivityAction; d?: Record<string, unknown> },
  now: Date = new Date(),
): DailyActivityLog {
  const today = getUtcDateKey(now);
  const baseEvents =
    current && current.version === ACTIVITY_LOG_VERSION && current.date === today && Array.isArray(current.events)
      ? [...current.events]
      : [];

  if (!ALLOWED_ACTIONS.has(input.act)) {
    return { version: ACTIVITY_LOG_VERSION, date: today, events: baseEvents };
  }

  const sanitizedDetails = sanitizeActivityDetails(input.d);
  const nextEvent: ActivityLogEvent = {
    t: getUtcTimeKey(now),
    act: input.act,
    ...(sanitizedDetails ? { d: sanitizedDetails } : {}),
  };

  baseEvents.push(nextEvent);
  if (baseEvents.length > MAX_ACTIVITY_LOG_EVENTS) {
    baseEvents.splice(0, baseEvents.length - MAX_ACTIVITY_LOG_EVENTS);
  }

  const nextLog: DailyActivityLog = {
    version: ACTIVITY_LOG_VERSION,
    date: today,
    events: baseEvents,
  };

  while (nextLog.events.length > 1 && utf8ByteLength(JSON.stringify(nextLog)) > MAX_ACTIVITY_LOG_BYTES) {
    nextLog.events.shift();
  }

  return nextLog;
}

/**
 * Validates and re-sanitizes an uploaded daily activity log on the server before storage.
 */
export function sanitizeDailyActivityLogPayload(raw: unknown): DailyActivityLog | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = raw as Partial<DailyActivityLog>;
  const dateStr =
    typeof candidate.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(candidate.date)
      ? candidate.date
      : getUtcDateKey();

  if (!Array.isArray(candidate.events)) {
    return { version: ACTIVITY_LOG_VERSION, date: dateStr, events: [] };
  }

  const cleanEvents: ActivityLogEvent[] = [];
  for (const rawEv of candidate.events.slice(-MAX_ACTIVITY_LOG_EVENTS)) {
    if (!rawEv || typeof rawEv !== 'object' || Array.isArray(rawEv)) continue;
    const ev = rawEv as Partial<ActivityLogEvent>;
    if (typeof ev.act !== 'string' || !ALLOWED_ACTIONS.has(ev.act as ActivityAction)) continue;
    const t =
      typeof ev.t === 'string' && /^\d{2}:\d{2}:\d{2}$/.test(ev.t)
        ? ev.t
        : '00:00:00';
    const d = sanitizeActivityDetails(ev.d as Record<string, unknown> | undefined);
    cleanEvents.push({
      t,
      act: ev.act as ActivityAction,
      ...(d ? { d } : {}),
    });
  }

  const out: DailyActivityLog = {
    version: ACTIVITY_LOG_VERSION,
    date: dateStr,
    events: cleanEvents,
  };

  while (out.events.length > 1 && utf8ByteLength(JSON.stringify(out)) > MAX_ACTIVITY_LOG_BYTES) {
    out.events.shift();
  }

  return out;
}
