'use client';

import type { Analytics } from 'firebase/analytics';
import { getFirebaseClientApp } from './firebase-client';

let analyticsPromise: Promise<Analytics | null> | null = null;
let sessionScriptLogged = false;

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
