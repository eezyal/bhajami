import {
  parseShareViewParams,
  VALID_LYRICS_SCRIPT_KINDS,
  type ParsedShareViewState,
  type PreferredScriptPreference,
} from '@bhajami/shared';

export type MobileDeepLinkTarget =
  | {
      kind: 'center';
      centerId?: string;
      sessionId?: string;
      teamInviteCode?: string;
    }
  | {
      kind: 'session_share';
      shareToken: string;
      mode: 'stream' | 'projector';
    }
  | {
      kind: 'shared_list';
      shareId: string;
      mode: 'stream' | 'projector';
      script?: PreferredScriptPreference;
      play?: boolean;
      view: ParsedShareViewState;
    }
  | {
      kind: 'inline_playlist';
      bhajanIds: string[];
      title?: string;
      mode: 'stream' | 'projector';
      script?: PreferredScriptPreference;
      play?: boolean;
      view: ParsedShareViewState;
    }
  | {
      kind: 'bhajan';
      bhajanParam: string;
      mode: 'stream' | 'projector';
      script?: PreferredScriptPreference;
      play?: boolean;
      view: ParsedShareViewState;
    };

const EXCLUDED_WEB_PATH_PREFIXES = [
  '/__/auth',
  '/__/firebase',
  '/api',
  '/admin',
  '/privacy',
  '/terms',
  '/about',
  '/slideshow/projector',
] as const;

function isExcludedWebPath(pathname: string): boolean {
  const normalized = (pathname || '/').trim().toLowerCase();
  return EXCLUDED_WEB_PATH_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

function parseOptionalScript(raw: string | null): PreferredScriptPreference | undefined {
  const clean = raw?.trim().toLowerCase();
  if (!clean) return undefined;
  if (clean === 'auto' || VALID_LYRICS_SCRIPT_KINDS.has(clean)) {
    return clean as PreferredScriptPreference;
  }
  return undefined;
}

function parseOptionalPlayFlag(raw: string | null): boolean | undefined {
  const clean = raw?.trim().toLowerCase();
  if (clean === '0' || clean === 'false') return false;
  if (clean === '1' || clean === 'true') return true;
  return undefined;
}

function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

function extractBhajanPathParam(parsed: URL, protocol: string): string | null {
  const pathParts = parsed.pathname.split('/').filter(Boolean);
  if (protocol === 'bhajami:') {
    const host = parsed.hostname.toLowerCase();
    if (host === 'bhajan' && pathParts.length >= 1) {
      return safeDecodeSegment(pathParts[0]) || null;
    }
    if (pathParts[0]?.toLowerCase() === 'bhajan' && pathParts.length >= 2) {
      return safeDecodeSegment(pathParts[1]) || null;
    }
    return null;
  }
  if (pathParts[0]?.toLowerCase() === 'bhajan' && pathParts.length >= 2) {
    return safeDecodeSegment(pathParts[1]) || null;
  }
  return null;
}

/**
 * Parses incoming Universal Links (`https://bhajamisai.app/...`), App Links, and custom-scheme
 * (`bhajami://...`) URLs into typed mobile navigation/playback targets matching Web share links
 * and SEO `/bhajan/<slug>` pages.
 */
export function parseMobileDeepLink(rawUrl: string | null | undefined): MobileDeepLinkTarget | null {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol === 'https:' || protocol === 'http:') {
    const host = parsed.hostname.toLowerCase();
    if (host !== 'bhajamisai.app' && host !== 'www.bhajamisai.app') {
      return null;
    }
    if (isExcludedWebPath(parsed.pathname)) {
      return null;
    }
  } else if (protocol !== 'bhajami:') {
    return null;
  }

  const params = parsed.searchParams;
  const modeParam = params.get('mode')?.trim().toLowerCase();
  const mode: 'stream' | 'projector' = modeParam === 'projector' ? 'projector' : 'stream';
  const script = parseOptionalScript(params.get('script'));
  const play = parseOptionalPlayFlag(params.get('play'));
  const view = parseShareViewParams(params);

  const centerId = params.get('center')?.trim() || undefined;
  const sessionId = params.get('session')?.trim() || undefined;
  const teamInviteCode = params.get('teamInvite')?.trim() || undefined;
  if (centerId || teamInviteCode) {
    return {
      kind: 'center',
      ...(centerId ? { centerId } : {}),
      ...(sessionId ? { sessionId } : {}),
      ...(teamInviteCode ? { teamInviteCode } : {}),
    };
  }

  const shareToken = params.get('sessionShare')?.trim();
  if (shareToken) {
    return {
      kind: 'session_share',
      shareToken,
      mode,
    };
  }

  const shareId = params.get('sharedList')?.trim();
  if (shareId) {
    return {
      kind: 'shared_list',
      shareId,
      mode,
      ...(script ? { script } : {}),
      ...(typeof play === 'boolean' ? { play } : {}),
      view,
    };
  }

  const playlistRaw = params.get('playlist')?.trim();
  if (playlistRaw) {
    const bhajanIds = playlistRaw
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
      .slice(0, 50);
    if (bhajanIds.length > 0) {
      const title = params.get('title')?.trim() || undefined;
      return {
        kind: 'inline_playlist',
        bhajanIds,
        ...(title ? { title } : {}),
        mode,
        ...(script ? { script } : {}),
        ...(typeof play === 'boolean' ? { play } : {}),
        view,
      };
    }
  }

  const bhajanParam = params.get('bhajan')?.trim() || extractBhajanPathParam(parsed, protocol);
  if (bhajanParam) {
    return {
      kind: 'bhajan',
      bhajanParam,
      mode,
      ...(script ? { script } : {}),
      ...(typeof play === 'boolean' ? { play } : {}),
      view,
    };
  }

  return null;
}
