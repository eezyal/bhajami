import type { AudioSubmissionInfo } from '@bhajami/shared';
import { normalizeHttpOrUploadedUrl } from './firestore-rest';
import { logEvent } from './logger';

const DEFAULT_MAX_KEYS = 5_000;
const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_TIMEOUT_MS = 5_000;

/**
 * Extracts the real client IP behind Google Front End (Firebase App Hosting / Cloud Run),
 * where `bhajamisai.app` stays grey-cloud (`DNS only`) for managed SSL.
 *
 * Google Front End appends `<client_ip>, <lb_ip>` to the right of any client-supplied
 * `X-Forwarded-For` header. Taking the leftmost entry is trivially spoofable (`split(',')[0]`),
 * so when 2+ entries exist we peel `parts[parts.length - 2]`.
 */
export function extractClientIp(request: Request): string {
  const fwd = request.headers.get('x-forwarded-for');
  if (fwd) {
    const parts = fwd
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length >= 2) {
      return parts[parts.length - 2];
    }
    if (parts.length === 1) {
      return parts[0];
    }
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  return realIp || 'local';
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

/**
 * Sliding-window in-memory rate limiter with a strict LRU cap (`maxKeys`, default 5,000)
 * so attacker IP spraying can never cause unbounded heap growth.
 */
export class BoundedRateLimiter {
  private readonly store = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;

  constructor(options: { maxRequests: number; windowMs: number; maxKeys?: number }) {
    this.maxRequests = Math.max(1, options.maxRequests);
    this.windowMs = Math.max(1_000, options.windowMs);
    this.maxKeys = Math.max(100, options.maxKeys ?? DEFAULT_MAX_KEYS);
  }

  checkAndRecord(rawKey: string, now = Date.now()): RateLimitResult {
    const key = (rawKey || 'unknown').trim().slice(0, 180) || 'unknown';
    const cutoff = now - this.windowMs;
    const prev = this.store.get(key);
    const recent = prev ? prev.filter((ts) => ts > cutoff) : [];

    // Touch LRU order by deleting before re-inserting
    if (prev) {
      this.store.delete(key);
    }

    if (recent.length >= this.maxRequests) {
      this.store.set(key, recent);
      const oldest = recent[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return { allowed: false, remaining: 0, retryAfterSec };
    }

    recent.push(now);
    this.store.set(key, recent);

    // Enforce bounded LRU capacity
    while (this.store.size > this.maxKeys) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - recent.length),
      retryAfterSec: 0,
    };
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}

export const anonCorrectionLimiter = new BoundedRateLimiter({
  maxRequests: 12,
  windowMs: 15 * 60 * 1000,
});
export const uidCorrectionLimiter = new BoundedRateLimiter({
  maxRequests: 25,
  windowMs: 15 * 60 * 1000,
});
export const uidFollowupLimiter = new BoundedRateLimiter({
  maxRequests: 20,
  windowMs: 15 * 60 * 1000,
});
export const anonUploadLimiter = new BoundedRateLimiter({
  maxRequests: 5,
  windowMs: 15 * 60 * 1000,
});
export const anonLegacyUploadLimiter = new BoundedRateLimiter({
  maxRequests: 3,
  windowMs: 60 * 60 * 1000,
});
export const uidUploadLimiter = new BoundedRateLimiter({
  maxRequests: 15,
  windowMs: 15 * 60 * 1000,
});
export const feedbackLimiter = new BoundedRateLimiter({
  maxRequests: 5,
  windowMs: 60 * 60 * 1000,
});
export const centerRequestLimiter = new BoundedRateLimiter({
  maxRequests: 5,
  windowMs: 60 * 60 * 1000,
});
export const centerJoinLimiter = new BoundedRateLimiter({
  maxRequests: 10,
  windowMs: 15 * 60 * 1000,
});
export const slotEmailPingLimiter = new BoundedRateLimiter({
  maxRequests: 10,
  windowMs: 15 * 60 * 1000,
});
export const sharePlaylistLimiter = new BoundedRateLimiter({
  maxRequests: 15,
  windowMs: 15 * 60 * 1000,
});
export const voiceTranscribeMinuteLimiter = new BoundedRateLimiter({
  maxRequests: 15,
  windowMs: 60 * 1000,
});
export const voiceTranscribeHourlyLimiter = new BoundedRateLimiter({
  maxRequests: 100,
  windowMs: 60 * 60 * 1000,
});
export const accountDeleteLimiter = new BoundedRateLimiter({
  maxRequests: 5,
  windowMs: 15 * 60 * 1000,
});
export const visitPingLimiter = new BoundedRateLimiter({
  maxRequests: 20,
  windowMs: 15 * 60 * 1000,
});

export interface TurnstileVerifyResult {
  ok: boolean;
  skipped?: boolean;
  error?: string;
}

/**
 * Verifies a Cloudflare Turnstile token when `TURNSTILE_SECRET_KEY` is configured.
 * When `TURNSTILE_SECRET_KEY` is unset (local dev / automated tests), returns `{ ok: true, skipped: true }`.
 */
export async function verifyTurnstileToken(params: {
  token: string | null | undefined;
  remoteIp?: string;
  secretOverride?: string;
  fetchImpl?: typeof fetch;
}): Promise<TurnstileVerifyResult> {
  const secret = (params.secretOverride ?? process.env.TURNSTILE_SECRET_KEY ?? '').trim();
  if (!secret) {
    return { ok: true, skipped: true };
  }

  const cleanToken = typeof params.token === 'string' ? params.token.trim() : '';
  if (!cleanToken || cleanToken.length > 2048) {
    return {
      ok: false,
      error: 'Please complete the human verification check and try again.',
    };
  }

  const doFetch = params.fetchImpl ?? fetch;
  try {
    const form = new URLSearchParams();
    form.set('secret', secret);
    form.set('response', cleanToken);
    if (params.remoteIp && params.remoteIp !== 'local') {
      form.set('remoteip', params.remoteIp);
    }

    const res = await doFetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      cache: 'no-store',
      signal: AbortSignal.timeout(TURNSTILE_TIMEOUT_MS),
    });

    if (!res.ok) {
      logEvent('warn', {
        route: 'request-security.verifyTurnstileToken',
        errCode: 'turnstile_http_error',
        httpStatus: res.status,
        message: `Turnstile siteverify returned HTTP ${res.status}`,
      });
      return { ok: false, error: 'Human verification service unavailable. Please retry.' };
    }

    const json = (await res.json()) as { success?: boolean; 'error-codes'?: string[] };
    if (json.success === true) {
      return { ok: true };
    }
    return {
      ok: false,
      error: 'Human verification failed or expired. Please try again.',
    };
  } catch (err) {
    logEvent('warn', {
      route: 'request-security.verifyTurnstileToken',
      errCode: 'turnstile_exception',
      message: err instanceof Error ? err.message : 'Turnstile verification threw',
    });
    return { ok: false, error: 'Human verification timed out. Please retry.' };
  }
}

/** Sanitizes an optional user-submitted audio/video attachment across submission & follow-up routes. */
export function sanitizeAudioSubmission(
  raw: AudioSubmissionInfo | null | undefined,
): AudioSubmissionInfo | null {
  if (!raw || typeof raw.url !== 'string' || !raw.url.trim()) return null;
  const normalizedUrl = normalizeHttpOrUploadedUrl(raw.url, true);
  if (!normalizedUrl) return null;
  const info: AudioSubmissionInfo = {
    url: normalizedUrl,
    label: (raw.label || 'Community Audio Recording').trim().slice(0, 200),
    sourceKind: raw.sourceKind === 'uploaded_file' ? 'uploaded_file' : 'external_url',
  };
  if (typeof raw.mimeType === 'string' && raw.mimeType.trim()) {
    info.mimeType = raw.mimeType.trim().slice(0, 80);
  }
  if (
    typeof raw.durationSec === 'number' &&
    Number.isFinite(raw.durationSec) &&
    raw.durationSec >= 0 &&
    raw.durationSec <= 7200
  ) {
    info.durationSec = raw.durationSec;
  }
  return info;
}

/** Reads a JSON request body while strictly enforcing a maximum UTF-8 byte length. */
export async function readJsonBodyWithLimit<T>(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; data: T } | { ok: false; status: 400 | 413; error: string }> {
  const contentLength = Number(request.headers.get('content-length') || '0');
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return {
      ok: false,
      status: 413,
      error: `Request payload exceeds ${Math.round(maxBytes / 1024)} KB limit.`,
    };
  }
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false, status: 400, error: 'Unable to read request body.' };
  }
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    return {
      ok: false,
      status: 413,
      error: `Request payload exceeds ${Math.round(maxBytes / 1024)} KB limit.`,
    };
  }
  try {
    return { ok: true, data: JSON.parse(text) as T };
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON request body.' };
  }
}
