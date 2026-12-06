'use client';

import {
  appendDailyActivityEvent,
  createEmptyDailyActivityLog,
  getUtcDateKey,
  sanitizeDailyActivityLogPayload,
  type ActivityAction,
  type DailyActivityLog,
} from '@bhajami/shared';

const ACTIVITY_STORAGE_KEY = 'bhajami-activity-log-v1';

let listenersInstalled = false;

export function readDailyActivityLog(): DailyActivityLog {
  if (typeof window === 'undefined') {
    return createEmptyDailyActivityLog();
  }
  try {
    const raw = window.localStorage.getItem(ACTIVITY_STORAGE_KEY);
    if (!raw) return createEmptyDailyActivityLog();
    const parsed = sanitizeDailyActivityLogPayload(JSON.parse(raw));
    if (!parsed || parsed.date !== getUtcDateKey()) {
      const fresh = createEmptyDailyActivityLog();
      window.localStorage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(fresh));
      return fresh;
    }
    return parsed;
  } catch {
    return createEmptyDailyActivityLog();
  }
}

export function recordActivityEvent(
  act: ActivityAction,
  details?: Record<string, unknown>,
): DailyActivityLog {
  if (typeof window === 'undefined') {
    return createEmptyDailyActivityLog();
  }
  const current = readDailyActivityLog();
  const next = appendDailyActivityEvent(current, { act, d: details });
  try {
    window.localStorage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage quota or private browsing disabled — fail silently
  }
  return next;
}

export function clearDailyActivityLog(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(ACTIVITY_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/**
 * Installs lightweight global `error` and `unhandledrejection` listeners once per browser session
 * so unexpected crashes are captured into the local no-PII ring buffer (0 network calls until user submits feedback).
 */
export function installGlobalCrashActivityListeners(): void {
  if (typeof window === 'undefined' || listenersInstalled) return;
  listenersInstalled = true;

  window.addEventListener('error', (event) => {
    const errName = event.error instanceof Error ? event.error.name : 'WindowError';
    recordActivityEvent('crash', {
      source: 'window.onerror',
      errorName: errName.slice(0, 48),
      route: window.location.pathname,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const errName = reason instanceof Error ? reason.name : typeof reason;
    recordActivityEvent('crash', {
      source: 'unhandledrejection',
      errorName: String(errName).slice(0, 48),
      route: window.location.pathname,
    });
  });
}
