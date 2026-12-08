'use client';

import type { Analytics } from 'firebase/analytics';
import { getFirebaseClientApp } from './firebase-client';

let analyticsPromise: Promise<Analytics | null> | null = null;
let sessionScriptLogged = false;
let inFlightVisitDay: string | null = null;

const ANON_VISITOR_ID_KEY = 'bhajami_anon_visitor_id_v1';
const VISIT_PING_DAY_KEY = 'bhajami_visit_ping_day_v1';
const BOT_UA_RE = /bot|crawler|spider|headless|playwright|lighthouse|slurp|bingpreview/i;

function getOrCreateAnonVisitorId(): string | null {
  try {
    const existing = window.localStorage.getItem(ANON_VISITOR_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{16,64}$/.test(existing)) {
      return existing;
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '')
        : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}${Math.random().toString(36).slice(2, 8)}`;
    const clean = generated.slice(0, 64);
    if (!/^[a-zA-Z0-9_-]{16,64}$/.test(clean)) return null;
    window.localStorage.setItem(ANON_VISITOR_ID_KEY, clean);
    return clean;
  } catch {
    return null;
  }
}

/**
 * Records an anonymous once-per-UTC-day first-party visit ping in cloud mode
 * so Admin Metrics accurately counts active visitors even when GA4 is disabled or blocked.
 */
export async function trackFirstPartyVisit(params: {
  cloudMode: boolean;
  script?: string;
}): Promise<void> {
  if (!params.cloudMode || typeof window === 'undefined') return;
  try {
    if (BOT_UA_RE.test(navigator.userAgent || '')) return;
    const todayUtc = new Date().toISOString().slice(0, 10);
    if (inFlightVisitDay === todayUtc) return;
    if (window.localStorage.getItem(VISIT_PING_DAY_KEY) === todayUtc) return;

    const visitorId = getOrCreateAnonVisitorId();
    if (!visitorId) return;

    inFlightVisitDay = todayUtc;
    const res = await fetch('/api/metrics/visit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        visitorId,
        platform: window.innerWidth < 768 ? 'web_mobile' : 'web_desktop',
        script: params.script || 'roman',
      }),
      keepalive: true,
    });
    if (res.ok) {
      window.localStorage.setItem(VISIT_PING_DAY_KEY, todayUtc);
    }
  } catch {
    // Non-fatal analytics error
  } finally {
    inFlightVisitDay = null;
  }
}

export function isWebAnalyticsConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID?.trim());
}

/**
 * Lazily initializes Firebase Analytics (GA4) ONLY in cloud mode when
 * `NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID` is configured and the browser supports it.
 * Never loads gtag or makes any network request in local dev / E2E tests.
 */
async function ensureWebAnalytics(cloudMode: boolean): Promise<Analytics | null> {
  if (!cloudMode || typeof window === 'undefined' || !isWebAnalyticsConfigured()) {
    return null;
  }
  if (analyticsPromise) return analyticsPromise;

  analyticsPromise = (async () => {
    try {
      const app = getFirebaseClientApp();
      if (!app) return null;
      const mod = await import('firebase/analytics');
      const supported = await mod.isSupported();
      if (!supported) return null;
      return mod.getAnalytics(app);
    } catch {
      return null;
    }
  })();

  return analyticsPromise;
}

export async function trackWebPageView(params: {
  cloudMode: boolean;
  view: string;
}): Promise<void> {
  const analytics = await ensureWebAnalytics(params.cloudMode);
  if (!analytics) return;
  try {
    const mod = await import('firebase/analytics');
    mod.logEvent(analytics, 'page_view', {
      page_title: `bhaJamISai · ${params.view}`,
      page_path: typeof window !== 'undefined' ? window.location.pathname : '/',
      app_view: params.view,
    });
  } catch {
    // Non-fatal analytics error
  }
}

/**
 * Logs privacy-safe `lyrics_script_selected` custom event for Phase 5 Admin Metrics
 * (tracks active script popularity across guests and signed-in devotees without PII).
 */
export async function trackLyricsScriptSelected(params: {
  cloudMode: boolean;
  script: string;
  source: 'session_init' | 'user_switch';
}): Promise<void> {
  if (params.source === 'session_init') {
    if (sessionScriptLogged) return;
    sessionScriptLogged = true;
  }
  const analytics = await ensureWebAnalytics(params.cloudMode);
  if (!analytics) return;
  try {
    const mod = await import('firebase/analytics');
    mod.logEvent(analytics, 'lyrics_script_selected', {
      script: params.script || 'roman',
      source: params.source,
      platform: typeof window !== 'undefined' && window.innerWidth < 768 ? 'web_mobile' : 'web_desktop',
    });
  } catch {
    // Non-fatal analytics error
  }
}
