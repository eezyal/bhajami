import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { getMobileAppVersion } from './mobile-integrity';

const GA_CLIENT_ID_KEY = 'bhajami_mobile_ga_cid_v1';
let cachedClientId: string | null = null;
let sessionScriptLogged = false;

function getGaConfig(): { measurementId: string; apiSecret: string } | null {
  const measurementId = (process.env.EXPO_PUBLIC_GA4_MEASUREMENT_ID || '').trim();
  const apiSecret = (process.env.EXPO_PUBLIC_GA4_API_SECRET || '').trim();
  if (!measurementId || !apiSecret) return null;
  return { measurementId, apiSecret };
}

export function isMobileAnalyticsConfigured(): boolean {
  return Boolean(getGaConfig());
}

function generateAnonymousClientId(): string {
  const partA = Math.floor(100000000 + Math.random() * 899999999);
  const partB = Math.floor(Date.now() / 1000);
  return `${partA}.${partB}`;
}

async function getOrCreateClientId(): Promise<string> {
  if (cachedClientId) return cachedClientId;
  try {
    const stored = await AsyncStorage.getItem(GA_CLIENT_ID_KEY);
    if (stored && /^\d+\.\d+$/.test(stored)) {
      cachedClientId = stored;
      return stored;
    }
  } catch {
    // Non-fatal
  }
  const fresh = generateAnonymousClientId();
  cachedClientId = fresh;
  void AsyncStorage.setItem(GA_CLIENT_ID_KEY, fresh).catch(() => {});
  return fresh;
}

function resolveMobilePlatformTag(): 'ios' | 'android' | 'web_mobile' {
  if (Platform.OS === 'ios') return 'ios';
  if (Platform.OS === 'android') return 'android';
  return 'web_mobile';
}

/**
 * Privacy-safe GA4 Measurement Protocol dispatcher for Mobile `0.2.0+`.
 * Sends zero PII and is a clean no-op when `EXPO_PUBLIC_GA4_MEASUREMENT_ID` /
 * `EXPO_PUBLIC_GA4_API_SECRET` are unset.
 */
export async function sendMobileGaEvent(
  eventName: string,
  params: Record<string, string | number | boolean>,
  options?: { fetchImpl?: typeof fetch; measurementId?: string; apiSecret?: string },
): Promise<boolean> {
  const cfg =
    options?.measurementId && options?.apiSecret
      ? { measurementId: options.measurementId, apiSecret: options.apiSecret }
      : getGaConfig();
  if (!cfg) return false;

  const clientId = await getOrCreateClientId();
  const doFetch = options?.fetchImpl ?? fetch;
  const endpoint =
    `https://www.google-analytics.com/mp/collect` +
    `?measurement_id=${encodeURIComponent(cfg.measurementId)}` +
    `&api_secret=${encodeURIComponent(cfg.apiSecret)}`;

  try {
    const res = await doFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: clientId,
        events: [
          {
            name: eventName,
            params: {
              engagement_time_msec: 100,
              app_version: getMobileAppVersion(),
              platform: resolveMobilePlatformTag(),
              ...params,
            },
          },
        ],
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function trackMobileScreenView(screenName: string): Promise<void> {
  await sendMobileGaEvent('screen_view', {
    screen_name: screenName.slice(0, 60),
    app_view: screenName.slice(0, 40),
  });
}

export async function trackMobileLyricsScriptSelected(params: {
  script: string;
  source: 'session_init' | 'user_switch';
}): Promise<void> {
  if (params.source === 'session_init') {
    if (sessionScriptLogged) return;
    sessionScriptLogged = true;
  }
  await sendMobileGaEvent('lyrics_script_selected', {
    script: (params.script || 'roman').slice(0, 32),
    source: params.source,
  });
}
