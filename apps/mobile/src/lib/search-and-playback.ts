import {
  searchBhajanIndexEntries,
  type Bhajan,
  type BhajanIndexEntry,
  type BhajanMetadataSource,
  type RecordingSource,
} from '@bhajami/shared';

export type PlaybackAction =
  | {
      kind: 'youtube';
      url: string;
      videoId: string;
      chapterLabel: string | null;
      embeddable: boolean;
    }
  | {
      kind: 'audio';
      uri: string;
    }
  | {
      kind: 'none';
      reason: string;
    };

/**
 * Strips leading track numbers ("01 - ") and pipe channel/tag suffixes ("| Sri Sathya Sai Bhajans")
 * while keeping at least the core bhajan title intact.
 */
export function cleanYouTubeDisplayTitle(rawTitle: string): string {
  const trimmed = String(rawTitle || '').trim();
  if (!trimmed) return '';
  let candidate = trimmed.replace(/^\s*\d{1,5}\s*[-–—:.|)]\s*/, '');
  if (candidate.includes('|')) {
    const head = candidate.split('|')[0]?.trim() || '';
    if (head.length >= 3) {
      candidate = head;
    }
  }
  return candidate
    .replace(/^[\s|–—-]+|[\s|–—-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Filters and ranks slim `BhajanIndexEntry` records by Deity, Sai Rhythms verification status,
 * and Indic phonetic / cross-script / compound proximity search via `@bhajami/shared`.
 */
export function filterBhajanIndexEntries(
  entries: readonly BhajanIndexEntry[],
  options: {
    query?: string;
    deity?: string;
    onlyVerified?: boolean;
    limit?: number;
  } = {},
): BhajanIndexEntry[] {
  const { results } = searchBhajanIndexEntries(entries, options.query || '', {
    deity: options.deity,
    onlyVerified: options.onlyVerified,
    limit: options.limit ?? Math.max(entries.length, 1),
  });
  return results.map((match) => match.entry);
}

function formatMmSs(totalSeconds: number): string {
  const clean = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clean / 3600);
  const mins = Math.floor((clean % 3600) / 60);
  const secs = clean % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
}

/** Formats chapter start/end timestamps as `MM:SS–MM:SS` when present on YouTube volumes. */
export function formatChapterRange(startSec?: number, endSec?: number): string | null {
  if (typeof startSec !== 'number' || !Number.isFinite(startSec) || startSec < 0) {
    return null;
  }
  const startStr = formatMmSs(startSec);
  if (typeof endSec === 'number' && Number.isFinite(endSec) && endSec > startSec) {
    return `${startStr}–${formatMmSs(endSec)}`;
  }
  return `from ${startStr}`;
}

/** Builds a canonical `https://www.youtube.com/watch?v=...` URL with optional `&t=...s` offset. */
export function buildYouTubeWatchUrl(videoId: string, startSec?: number): string {
  const cleanId = encodeURIComponent(videoId.trim());
  const hasStart = typeof startSec === 'number' && Number.isFinite(startSec) && startSec > 0;
  return hasStart
    ? `https://www.youtube.com/watch?v=${cleanId}&t=${Math.floor(startSec)}s`
    : `https://www.youtube.com/watch?v=${cleanId}`;
}

function extractYouTubeIdFromUrl(url?: string): string | null {
  if (!url) return null;
  const watchMatch = url.match(/[?&]v=([a-zA-Z0-9_-]{6,})/);
  if (watchMatch?.[1]) return watchMatch[1];
  const shortMatch = url.match(/youtu\.be\/([a-zA-Z0-9_-]{6,})/);
  return shortMatch?.[1] ?? null;
}

/** Selects the highest-priority playable recording from a Bhajan record. */
export function pickPreferredRecording(bhajan?: Bhajan | null): RecordingSource | null {
  if (!bhajan?.recordings?.length) return null;
  return (
    bhajan.recordings.find((r) => Boolean(r.youtubeVideoId) && r.embeddable !== false) ||
    bhajan.recordings.find((r) => Boolean(r.externalUrl || r.localPath || r.youtubeVideoId)) ||
    bhajan.recordings[0] ||
    null
  );
}

/**
 * Resolves how a `RecordingSource` should be played on native mobile:
 * YouTube videos hand off natively via `Linking.openURL`, while direct audio URLs stream in `expo-av`.
 */
export function resolvePlaybackAction(
  recording: RecordingSource | null | undefined,
  apiBaseUrl: string,
): PlaybackAction {
  if (!recording) {
    return { kind: 'none', reason: 'No audio or YouTube recording is linked to this bhajan yet.' };
  }

  const ytId = recording.youtubeVideoId?.trim() || extractYouTubeIdFromUrl(recording.externalUrl);
  if (ytId) {
    return {
      kind: 'youtube',
      url: buildYouTubeWatchUrl(ytId, recording.startSec),
      videoId: ytId,
      chapterLabel: formatChapterRange(recording.startSec, recording.endSec),
      embeddable: recording.embeddable !== false,
    };
  }

  if (recording.externalUrl?.trim()) {
    return { kind: 'audio', uri: recording.externalUrl.trim() };
  }

  if (recording.localPath?.trim()) {
    const cleanBase = apiBaseUrl.replace(/\/+$/, '');
    if (cleanBase) {
      return {
        kind: 'audio',
        uri: `${cleanBase}/api/local-audio?id=${encodeURIComponent(recording.id)}`,
      };
    }
  }

  return { kind: 'none', reason: 'No streamable URI is available for this recording.' };
}

/** Maps a bhajan `metadataSource` to a compact display badge. */
export function formatMetadataSourceBadge(source?: BhajanMetadataSource | string): {
  label: string;
  verified: boolean;
} {
  switch (source) {
    case 'sairhythms_verified':
      return { label: 'Sai Rhythms Verified', verified: true };
    case 'sssmediacentre_verified':
      return { label: 'SSS Media Centre', verified: true };
    case 'youtube_prasanthi_mandir_live':
      return { label: 'Prasanthi Mandir Live', verified: false };
    case 'youtube_sss_bhajans':
      return { label: 'SSS Bhajans YT', verified: false };
    case 'admin_curated':
      return { label: 'Curated', verified: true };
    case 'local_inferred':
      return { label: 'Local Archive', verified: false };
    default:
      return { label: 'Community', verified: false };
  }
}

export const PRODUCTION_API_BASE_URL = 'https://bhajamisai.app';

/**
 * Resolves the default backend API base URL so Expo Web and native Expo Go clients running over
 * Wi-Fi automatically target the Mac's LAN IP (`:3000`) in dev, while standalone release builds
 * (`isDev === false`) target `https://bhajamisai.app`.
 */
export function resolveDefaultApiBase(params: {
  envBaseUrl?: string;
  webHostname?: string;
  bundleScriptUrl?: string;
  platformOs: string;
  port?: number;
  isDev?: boolean;
}): string {
  const port = params.port ?? 3000;
  const cleanEnv = params.envBaseUrl?.trim().replace(/\/+$/, '');
  if (cleanEnv) {
    return cleanEnv;
  }

  if (params.platformOs === 'web' && params.webHostname?.trim()) {
    const host = params.webHostname.trim();
    if (params.isDev === false && host !== 'localhost' && host !== '127.0.0.1') {
      return `https://${host}`;
    }
    return `http://${host}:${port}`;
  }

  const bundleHostMatch = params.bundleScriptUrl?.match(/^https?:\/\/([^:/?#]+)/i);
  if (bundleHostMatch?.[1]) {
    return `http://${bundleHostMatch[1]}:${port}`;
  }

  if (params.isDev === false) {
    return PRODUCTION_API_BASE_URL;
  }

  return params.platformOs === 'android'
    ? `http://10.0.2.2:${port}`
    : `http://localhost:${port}`;
}

export type MiniDockFormFactor =
  | 'ultra_compact'
  | 'phone_portrait'
  | 'phone_wide'
  | 'phone_landscape'
  | 'tablet_wide';

export type MiniDockVideoDirection =
  | 'column_video_top'
  | 'row_video_left_grid'
  | 'row_video_right';

export interface MiniDockLayoutSpec {
  formFactor: MiniDockFormFactor;
  showVideoBox: boolean;
  showInlineLyrics: boolean;
  lyricsAction: 'jump_to_stream' | 'toggle_inline';
  slimBarTwoRow: boolean;
  slimBarCompactControls: boolean;
  videoDockDirection: MiniDockVideoDirection;
}

/**
 * Computes deterministic, non-overlapping minimized dock geometry across phone portrait,
 * ultra-compact split screen, phone landscape, foldable, and tablet form factors.
 */
export function resolveMiniDockLayout(params: {
  width: number;
  height: number;
  isYouTube: boolean;
  ytExpanded: boolean;
  showMiniLyrics: boolean;
}): MiniDockLayoutSpec {
  const width = Number.isFinite(params.width) && params.width > 0 ? params.width : 375;
  const height = Number.isFinite(params.height) && params.height > 0 ? params.height : 812;

  let formFactor: MiniDockFormFactor;
  if (height < 500) {
    formFactor = 'phone_landscape';
  } else if (width >= 680) {
    formFactor = 'tablet_wide';
  } else if (width < 360) {
    formFactor = 'ultra_compact';
  } else if (width < 431) {
    formFactor = 'phone_portrait';
  } else {
    formFactor = 'phone_wide';
  }

  const showVideoBox = Boolean(params.isYouTube && params.ytExpanded);
  const showInlineLyrics = Boolean(
    params.showMiniLyrics &&
      formFactor !== 'phone_landscape' &&
      (!showVideoBox || formFactor === 'tablet_wide'),
  );
  const lyricsAction: 'jump_to_stream' | 'toggle_inline' =
    (showVideoBox && formFactor !== 'tablet_wide') || formFactor === 'phone_landscape'
      ? 'jump_to_stream'
      : 'toggle_inline';

  let videoDockDirection: MiniDockVideoDirection;
  if (formFactor === 'ultra_compact') {
    videoDockDirection = 'column_video_top';
  } else if (formFactor === 'phone_portrait' || (formFactor === 'phone_wide' && width < 480)) {
    videoDockDirection = 'row_video_left_grid';
  } else {
    videoDockDirection = 'row_video_right';
  }

  return {
    formFactor,
    showVideoBox,
    showInlineLyrics,
    lyricsAction,
    slimBarTwoRow: !showVideoBox && formFactor === 'ultra_compact',
    slimBarCompactControls: !showVideoBox && formFactor === 'phone_portrait',
    videoDockDirection,
  };
}
