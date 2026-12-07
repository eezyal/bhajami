import type { CenterSessionDoc } from '@bhajami/shared';

export type MobileLiveSessionPollResult =
  | { notModified: true; etag: string | null }
  | {
      notModified: false;
      session: CenterSessionDoc;
      etag: string | null;
      source: 'cdn' | 'shared_api' | 'center_api';
    };

/** Randomized 5–8s polling cadence with jitter for live Sai Center sessions. */
export function computeMobileLivePollDelayMs(randomFn: () => number = Math.random): number {
  const r = Math.max(0, Math.min(1, randomFn()));
  return 5_000 + Math.floor(r * 3_000);
}

/**
 * Polls an active/live Sai Center session from Cloudflare R2 CDN first
 * (`cdn.bhajamisai.app/live-session/{shareToken}.json`) with `If-None-Match` / `304`,
 * falling back cleanly to `/api/centers/shared/{shareToken}` and an optional private fetcher.
 */
export async function fetchMobileLiveSessionPoll(
  apiBaseUrl: string,
  params: {
    centerId?: string;
    sessionId?: string;
    shareToken?: string | null;
    etag?: string | null;
    cdnBaseUrl?: string | null;
    fetchImpl?: typeof fetch;
    fetchPrivateFallback?: (centerId: string, sessionId: string) => Promise<{ session: CenterSessionDoc }>;
  },
): Promise<MobileLiveSessionPollResult> {
  const doFetch = params.fetchImpl ?? fetch;
  const cleanToken = params.shareToken?.trim() || '';
  const cleanCdn = params.cdnBaseUrl?.trim().replace(/\/+$/, '') || '';
  const cleanApi = apiBaseUrl.trim().replace(/\/+$/, '');

  if (cleanToken) {
    const condHeaders: Record<string, string> = {};
    if (params.etag) {
      condHeaders['If-None-Match'] = params.etag;
    }

    if (cleanCdn) {
      try {
        const res = await doFetch(
          `${cleanCdn}/live-session/${encodeURIComponent(cleanToken)}.json`,
          { method: 'GET', headers: condHeaders },
        );
        if (res.status === 304) {
          return { notModified: true, etag: res.headers.get('etag') || params.etag || null };
        }
        if (res.ok) {
          const json = (await res.json()) as { session?: CenterSessionDoc };
          if (json?.session) {
            return {
              notModified: false,
              session: json.session,
              etag: res.headers.get('etag') || null,
              source: 'cdn',
            };
          }
        }
      } catch {
        // Fall back to shared API
      }
    }

    const apiRes = await doFetch(
      `${cleanApi}/api/centers/shared/${encodeURIComponent(cleanToken)}`,
      { method: 'GET', headers: condHeaders },
    );
    if (apiRes.status === 304) {
      return { notModified: true, etag: apiRes.headers.get('etag') || params.etag || null };
    }
    if (apiRes.ok) {
      const json = (await apiRes.json()) as { session?: CenterSessionDoc };
      if (json?.session) {
        return {
          notModified: false,
          session: json.session,
          etag: apiRes.headers.get('etag') || null,
          source: 'shared_api',
        };
      }
    }
  }

  if (params.centerId && params.sessionId && params.fetchPrivateFallback) {
    const res = await params.fetchPrivateFallback(params.centerId, params.sessionId);
    return {
      notModified: false,
      session: res.session,
      etag: null,
      source: 'center_api',
    };
  }

  throw new Error('Unable to poll live session.');
}
