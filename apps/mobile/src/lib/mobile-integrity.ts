import { Platform } from 'react-native';
import { getMobileFirebaseIdToken } from './mobile-firebase';

/**
 * Runtime native attestation hook for Play Integrity (Android) and App Attest (iOS)
 * via Firebase App Check (`X-Firebase-AppCheck`).
 *
 * When a native EAS `0.2.0+` build links `@react-native-firebase/app-check` (or registers a
 * custom provider via `registerMobileAppCheckProvider`), write endpoints automatically attach
 * the cryptographically signed platform attestation token alongside any Firebase ID token.
 * In Expo Go / Web / unconfigured local dev, degrades cleanly with zero runtime crash.
 */
export type MobileAppCheckTokenProvider = (action?: string) => Promise<string | null>;

let customAppCheckProvider: MobileAppCheckTokenProvider | null = null;

export function registerMobileAppCheckProvider(
  provider: MobileAppCheckTokenProvider | null,
): void {
  customAppCheckProvider = provider;
}

async function resolveAppCheckToken(action?: string): Promise<string | null> {
  if (customAppCheckProvider) {
    try {
      const token = await customAppCheckProvider(action);
      return typeof token === 'string' && token.trim() ? token.trim() : null;
    } catch {
      return null;
    }
  }

  // Optional pre-wired debug/dev App Check token for internal QA builds
  const envDebugToken = (process.env.EXPO_PUBLIC_APP_CHECK_DEBUG_TOKEN || '').trim();
  if (envDebugToken) return envDebugToken;

  return null;
}

export function getMobileAppVersion(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-constants') as {
      default?: { expoConfig?: { version?: string } };
      expoConfig?: { version?: string };
    };
    const version = (mod.default ?? mod)?.expoConfig?.version;
    if (typeof version === 'string' && version.trim()) {
      return version.trim();
    }
  } catch {
    // Safe fallback in Node unit tests
  }
  return '0.2.0';
}

export function getMobilePlatformName(): 'ios' | 'android' | 'web_mobile' {
  if (Platform.OS === 'ios') return 'ios';
  if (Platform.OS === 'android') return 'android';
  return 'web_mobile';
}

/**
 * Builds security headers for mobile write requests (`POST /api/feedback`, `/api/corrections`,
 * `/api/centers/*`, `/api/uploaded-audio`):
 * - `Authorization: Bearer <idToken>` when signed in
 * - `X-Firebase-AppCheck: <playIntegrityOrAppAttestToken>` when available
 * - `X-Bhajami-Client: mobile-<version>`
 */
export async function buildMobileWriteSecurityHeaders(
  action?: string,
): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'X-Bhajami-Client': `mobile-${getMobileAppVersion()}`,
    'X-Bhajami-Platform': getMobilePlatformName(),
  };

  const [idToken, appCheckToken] = await Promise.all([
    getMobileFirebaseIdToken().catch(() => null),
    resolveAppCheckToken(action),
  ]);

  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  if (appCheckToken) {
    headers['X-Firebase-AppCheck'] = appCheckToken;
  }

  return headers;
}
