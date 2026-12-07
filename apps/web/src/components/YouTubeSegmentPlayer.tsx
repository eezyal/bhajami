'use client';

import { forwardRef, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { StreamMediaMode } from '@bhajami/shared';

export interface YouTubeSegmentPlayerHandle {
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  seekTo: (relativeSec: number) => void;
}

export interface YouTubeSegmentPlayerProps {
  videoId: string;
  title: string;
  startSec?: number;
  endSec?: number;
  fallbackDurationSec?: number;
  embeddable?: boolean;
  playbackRate?: number;
  autoPlay?: boolean;
  minimized?: boolean;
  onMediaModeChange?: (next: StreamMediaMode) => void;
  onEnded?: () => void;
  onPlayStateChange?: (playing: boolean) => void;
  onProgressChange?: (currentSec: number, durationSec: number) => void;
  /** Seconds (relative to the segment start) to start the very first load at, e.g. from a share link `t=`. */
  initialOffsetSec?: number;
  /** Fired when autoplay was requested but the browser blocked unmuted playback (no user gesture yet). */
  onAutoplayBlocked?: () => void;
}

interface YTPlayerInstance {
  destroy: () => void;
  playVideo?: () => void;
  pauseVideo?: () => void;
  stopVideo?: () => void;
  seekTo?: (seconds: number, allowSeekAhead?: boolean) => void;
  loadVideoById?: (
    arg:
      | string
      | { videoId: string; startSeconds?: number; endSeconds?: number },
  ) => void;
  cueVideoById?: (
    arg:
      | string
      | { videoId: string; startSeconds?: number; endSeconds?: number },
  ) => void;
  getCurrentTime?: () => number;
  getDuration?: () => number;
  getPlayerState?: () => number;
  setPlaybackRate: (suggestedRate: number) => void;
  getAvailablePlaybackRates: () => number[];
}

interface YTPlayerEvent {
  target: YTPlayerInstance;
  data?: number;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    options: {
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: YTPlayerEvent) => void;
        onStateChange?: (event: YTPlayerEvent) => void;
        onError?: (event: YTPlayerEvent) => void;
      };
    },
  ) => YTPlayerInstance;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const DEFAULT_YT_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];

let youtubeApiPromise: Promise<YTNamespace | null> | null = null;

function loadYouTubeIframeApi(): Promise<YTNamespace | null> {
  if (typeof window === 'undefined') {
    return Promise.resolve(null);
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (youtubeApiPromise) {
    return youtubeApiPromise;
  }

  youtubeApiPromise = new Promise<YTNamespace | null>((resolve) => {
    const existingReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof existingReady === 'function') {
        existingReady();
      }
      resolve(window.YT ?? null);
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]',
    );
    if (!existingScript) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      tag.onerror = () => resolve(null);
      document.head.appendChild(tag);
    }
  });

  return youtubeApiPromise;
}

function snapPlaybackRate(target: number, supportedRates: number[]): number {
  const pool = supportedRates.length > 0 ? supportedRates : DEFAULT_YT_RATES;
  let best = pool[0];
  let bestDiff = Math.abs(target - best);
  for (const candidate of pool) {
    const diff = Math.abs(target - candidate);
    if (diff < bestDiff) {
      best = candidate;
      bestDiff = diff;
    }
  }
  return best;
}

function formatSecLabel(sec?: number): string {
  if (sec === undefined || Number.isNaN(sec)) return '';
  const total = Math.max(0, Math.floor(sec));
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const rem = total % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export function resolveYouTubeSeekTarget(
  relativeSec: number,
  options: { startSec?: number; endSec?: number; durationSec?: number },
): { relativeSec: number; absoluteSec: number; effectiveDurationSec: number } {
  const baseStart =
    typeof options.startSec === 'number' && Number.isFinite(options.startSec) && options.startSec > 0
      ? options.startSec
      : 0;
  const segmentSpan =
    typeof options.endSec === 'number' && Number.isFinite(options.endSec) && options.endSec > baseStart
      ? options.endSec - baseStart
      : 0;
  const effectiveDurationSec =
    segmentSpan > 0
      ? segmentSpan
      : typeof options.durationSec === 'number' && Number.isFinite(options.durationSec) && options.durationSec > 0
        ? Math.max(0, options.durationSec - baseStart)
        : 0;
  const safeRelative = Number.isFinite(relativeSec) ? Math.max(0, relativeSec) : 0;
  const clampedRelative =
    effectiveDurationSec > 0 ? Math.min(safeRelative, effectiveDurationSec) : safeRelative;
  const absoluteSec = Math.max(0, Math.floor(baseStart + clampedRelative));
  return {
    relativeSec: clampedRelative,
    absoluteSec,
    effectiveDurationSec,
  };
}

/**
 * Visible TOS-compliant YouTube IFrame player supporting chapter `startSec`/`endSec`
 * bounds, playback rate snapping, imperative play/pause/seek control (with background
 * `start` / `&t=<seconds>` reload fallback), Switch to Audio trigger, and an external
 * fallback link when embedding is disabled.
 */
export const YouTubeSegmentPlayer = forwardRef<
  YouTubeSegmentPlayerHandle,
  YouTubeSegmentPlayerProps
>(function YouTubeSegmentPlayer(
  {
    videoId,
    title,
    startSec,
    endSec,
    fallbackDurationSec = 0,
    embeddable = true,
    playbackRate = 1.0,
    autoPlay = false,
    minimized = false,
    onMediaModeChange,
    onEnded,
    onPlayStateChange,
    onProgressChange,
    initialOffsetSec = 0,
    onAutoplayBlocked,
  },
  ref,
) {
  const hostId = useId();
  const hostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const playerReadyRef = useRef(false);
  const isPlayingRef = useRef(false);
  const knownDurationRef = useRef<number>(
    typeof startSec === 'number' && typeof endSec === 'number' && endSec > startSec
      ? endSec - startSec
      : fallbackDurationSec > 0
        ? fallbackDurationSec
        : 0,
  );
  const seekGraceUntilRef = useRef<number>(0);
  const playbackRateRef = useRef(playbackRate);
  playbackRateRef.current = playbackRate;
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;
  const onPlayStateChangeRef = useRef(onPlayStateChange);
  onPlayStateChangeRef.current = onPlayStateChange;
  const onProgressChangeRef = useRef(onProgressChange);
  onProgressChangeRef.current = onProgressChange;
  const autoPlayRef = useRef(autoPlay);
  autoPlayRef.current = autoPlay;
  const initialOffsetRef = useRef(initialOffsetSec);
  initialOffsetRef.current =
    Number.isFinite(initialOffsetSec) && initialOffsetSec > 0 ? Math.floor(initialOffsetSec) : 0;
  const onAutoplayBlockedRef = useRef(onAutoplayBlocked);
  onAutoplayBlockedRef.current = onAutoplayBlocked;

  const [embedBlocked, setEmbedBlocked] = useState(embeddable === false);
  const [appliedRate, setAppliedRate] = useState(1.0);
  const [seekReload, setSeekReload] = useState<{
    startSec: number;
    autoplay: boolean;
    token: number;
  } | null>(null);

  const baseStartSec =
    typeof startSec === 'number' && Number.isFinite(startSec) && startSec > 0 ? startSec : 0;

  const resolveKnownDuration = () => {
    const segmentSpan =
      typeof endSec === 'number' && Number.isFinite(endSec) && endSec > baseStartSec
        ? endSec - baseStartSec
        : 0;
    if (segmentSpan > 0) return segmentSpan;
    try {
      const playerDur = playerRef.current?.getDuration?.();
      if (typeof playerDur === 'number' && Number.isFinite(playerDur) && playerDur > 0) {
        knownDurationRef.current = Math.max(0, playerDur - baseStartSec);
        return knownDurationRef.current;
      }
    } catch {
      // ignore
    }
    if (knownDurationRef.current > 0) return knownDurationRef.current;
    return fallbackDurationSec > 0 ? fallbackDurationSec : 0;
  };

  useEffect(() => {
    const initialDur =
      typeof endSec === 'number' && Number.isFinite(endSec) && endSec > baseStartSec
        ? endSec - baseStartSec
        : fallbackDurationSec > 0
          ? fallbackDurationSec
          : 0;
    knownDurationRef.current = initialDur;
    setSeekReload(null);
    const offset = initialOffsetRef.current;
    const startRel = offset > 0 ? (initialDur > 0 ? Math.min(offset, initialDur) : offset) : 0;
    onProgressChangeRef.current?.(startRel, initialDur);
  }, [baseStartSec, endSec, fallbackDurationSec, videoId]);

  useImperativeHandle(
    ref,
    () => ({
      play: () => {
        try {
          playerRef.current?.playVideo?.();
        } catch {
          // ignore
        }
      },
      pause: () => {
        try {
          playerRef.current?.pauseVideo?.();
        } catch {
          // ignore
        }
      },
      togglePlay: () => {
        try {
          const st = playerRef.current?.getPlayerState?.();
          if (st === 1 || st === 3) {
            playerRef.current?.pauseVideo?.();
          } else {
            playerRef.current?.playVideo?.();
          }
        } catch {
          // ignore
        }
      },
      seekTo: (targetRelativeSec: number) => {
        const dur = resolveKnownDuration();
        const { relativeSec, absoluteSec, effectiveDurationSec } = resolveYouTubeSeekTarget(
          targetRelativeSec,
          {
            startSec: baseStartSec,
            endSec,
            durationSec: dur > 0 ? baseStartSec + dur : undefined,
          },
        );
        seekGraceUntilRef.current = Date.now() + 1400;
        onProgressChangeRef.current?.(relativeSec, effectiveDurationSec);

        const player = playerRef.current;
        if (player && playerReadyRef.current) {
          try {
            const st = player.getPlayerState?.();
            if ((st === 1 || st === 2 || st === 3) && typeof player.seekTo === 'function') {
              player.seekTo(absoluteSec, true);
              return;
            }
            const shouldResume = isPlayingRef.current || autoPlayRef.current;
            const loadArgs = {
              videoId,
              startSeconds: absoluteSec,
              ...(typeof endSec === 'number' && endSec > absoluteSec
                ? { endSeconds: Math.floor(endSec) }
                : {}),
            };
            if (shouldResume && typeof player.loadVideoById === 'function') {
              player.loadVideoById(loadArgs);
              return;
            }
            if (!shouldResume && typeof player.cueVideoById === 'function') {
              player.cueVideoById(loadArgs);
              return;
            }
          } catch {
            // Fall through to background playerVars.start (&t=<seconds>) iframe reload
          }
        }

        // Background iframe reload anchored at `start = absoluteSec` (&t=<seconds> equivalent)
        setSeekReload({
          startSec: absoluteSec,
          autoplay: isPlayingRef.current || autoPlayRef.current,
          token: Date.now(),
        });
      },
    }),
    [baseStartSec, endSec, fallbackDurationSec, videoId],
  );

  useEffect(() => {
    setEmbedBlocked(embeddable === false);
  }, [embeddable, videoId]);

  const effectiveStartSec = seekReload ? seekReload.startSec : Math.floor(baseStartSec);

  const watchUrl = useMemo(() => {
    const startParam = effectiveStartSec > 0 ? `&t=${effectiveStartSec}s` : '';
    return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}${startParam}`;
  }, [videoId, effectiveStartSec]);

  useEffect(() => {
    if (embedBlocked || !hostRef.current || !videoId) {
      return;
    }

    let cancelled = false;
    let playerInstance: YTPlayerInstance | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let readyProbeTimer: ReturnType<typeof setTimeout> | null = null;
    let autoplayProbeTimer: ReturnType<typeof setTimeout> | null = null;
    let mountStartAbs = 0;
    playerReadyRef.current = false;
    const containerEl = hostRef.current;

    const clearAutoplayProbe = () => {
      if (autoplayProbeTimer) {
        clearTimeout(autoplayProbeTimer);
        autoplayProbeTimer = null;
      }
    };

    const emitProgressFromPlayer = (target: YTPlayerInstance | null) => {
      if (cancelled || !target) return;
      try {
        const rawDur = target.getDuration?.() ?? 0;
        const segmentSpan =
          typeof endSec === 'number' && Number.isFinite(endSec) && endSec > baseStartSec
            ? endSec - baseStartSec
            : 0;
        const resolvedDur =
          segmentSpan > 0
            ? segmentSpan
            : Number.isFinite(rawDur) && rawDur > 0
              ? Math.max(0, rawDur - baseStartSec)
              : knownDurationRef.current;
        if (resolvedDur > 0) {
          knownDurationRef.current = resolvedDur;
        }
        if (Date.now() < seekGraceUntilRef.current) {
          return;
        }
        const rawCur = target.getCurrentTime?.() ?? 0;
        if (!Number.isFinite(rawCur)) return;
        let state: number | undefined;
        try {
          state = target.getPlayerState?.();
        } catch {
          state = undefined;
        }
        // Before playback starts the player may report 0 even though it is cued at `start`;
        // keep the cued position so a shared `t=` offset stays visible on the seek bar.
        const notStarted = state === undefined || state === -1 || state === 5;
        const effectiveCur = notStarted ? Math.max(rawCur, mountStartAbs) : rawCur;
        const relCur = Math.max(0, effectiveCur - baseStartSec);
        const clampedCur = resolvedDur > 0 ? Math.min(relCur, resolvedDur) : relCur;
        onProgressChangeRef.current?.(clampedCur, resolvedDur);
      } catch {
        // ignore transient player read errors
      }
    };

    const stopPolling = () => {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const startPolling = (target: YTPlayerInstance) => {
      stopPolling();
      pollTimer = setInterval(() => {
        emitProgressFromPlayer(target);
      }, 500);
    };

    void loadYouTubeIframeApi().then((YT) => {
      if (cancelled || !YT?.Player || !containerEl) {
        return;
      }

      const mountTarget = document.createElement('div');
      mountTarget.id = `${hostId}-yt`;
      containerEl.innerHTML = '';
      containerEl.appendChild(mountTarget);

      const shouldAutoPlay = seekReload ? seekReload.autoplay : autoPlayRef.current;
      const mountStartSec = seekReload
        ? seekReload.startSec
        : Math.floor(baseStartSec + initialOffsetRef.current);
      mountStartAbs = mountStartSec;
      const playerVars: Record<string, string | number> = {
        rel: 0,
        modestbranding: 1,
        playsinline: 1,
        autoplay: shouldAutoPlay ? 1 : 0,
      };
      if (mountStartSec > 0) {
        playerVars.start = mountStartSec;
      }
      if (typeof endSec === 'number' && endSec > 0) {
        playerVars.end = Math.floor(endSec);
      }

      playerInstance = new YT.Player(mountTarget, {
        videoId,
        width: '100%',
        height: '100%',
        playerVars,
        events: {
          onReady: (ev) => {
            if (cancelled) {
              try {
                ev.target.stopVideo?.();
                ev.target.pauseVideo?.();
                ev.target.destroy?.();
              } catch {
                // ignore
              }
              return;
            }
            playerReadyRef.current = true;
            const rates = ev.target.getAvailablePlaybackRates?.() || DEFAULT_YT_RATES;
            const snapped = snapPlaybackRate(playbackRateRef.current, rates);
            try {
              ev.target.setPlaybackRate(snapped);
            } catch {
              // ignore unsupported rate error on live streams
            }
            if (shouldAutoPlay) {
              try {
                ev.target.playVideo?.();
              } catch {
                // ignore
              }
              // Browsers block unmuted autoplay until the user interacts with the page (e.g. a
              // freshly opened share link). Detect that so the UI shows Play + a tap-to-start
              // prompt instead of a misleading Pause button.
              let bufferingChecks = 0;
              const probeAutoplay = () => {
                autoplayProbeTimer = null;
                if (cancelled || isPlayingRef.current) return;
                let st: number | undefined;
                try {
                  st = ev.target.getPlayerState?.();
                } catch {
                  st = undefined;
                }
                if (st === 1 || st === 0) return;
                if (st === 3 && bufferingChecks < 3) {
                  bufferingChecks += 1;
                  autoplayProbeTimer = setTimeout(probeAutoplay, 2500);
                  return;
                }
                onAutoplayBlockedRef.current?.();
              };
              clearAutoplayProbe();
              autoplayProbeTimer = setTimeout(probeAutoplay, 3000);
            }
            setAppliedRate(snapped);
            emitProgressFromPlayer(ev.target);
            readyProbeTimer = setTimeout(() => {
              emitProgressFromPlayer(ev.target);
            }, 900);
          },
          onStateChange: (ev) => {
            if (cancelled) return;
            if (ev.data === 1) {
              isPlayingRef.current = true;
              clearAutoplayProbe();
              onPlayStateChangeRef.current?.(true);
              emitProgressFromPlayer(ev.target);
              startPolling(ev.target);
            } else if (ev.data === 2) {
              isPlayingRef.current = false;
              stopPolling();
              onPlayStateChangeRef.current?.(false);
              emitProgressFromPlayer(ev.target);
            } else if (ev.data === 0) {
              isPlayingRef.current = false;
              stopPolling();
              onPlayStateChangeRef.current?.(false);
              onEndedRef.current?.();
            } else if (ev.data === 3 || ev.data === 5) {
              emitProgressFromPlayer(ev.target);
            }
          },
          onError: (ev) => {
            if (ev.data === 101 || ev.data === 150) {
              setEmbedBlocked(true);
            }
          },
        },
      });
      playerRef.current = playerInstance;
    });

    return () => {
      cancelled = true;
      playerReadyRef.current = false;
      isPlayingRef.current = false;
      stopPolling();
      clearAutoplayProbe();
      if (readyProbeTimer) {
        clearTimeout(readyProbeTimer);
        readyProbeTimer = null;
      }
      playerRef.current = null;
      if (playerInstance) {
        try {
          playerInstance.stopVideo?.();
          playerInstance.pauseVideo?.();
          playerInstance.destroy();
        } catch {
          // ignore teardown errors
        }
      }
      if (containerEl) {
        containerEl.innerHTML = '';
      }
    };
  }, [baseStartSec, embedBlocked, endSec, hostId, seekReload, videoId]);

  useEffect(() => {
    const player = playerRef.current;
    if (!player || embedBlocked) return;
    try {
      const rates = player.getAvailablePlaybackRates?.() || DEFAULT_YT_RATES;
      const snapped = snapPlaybackRate(playbackRate, rates);
      player.setPlaybackRate(snapped);
      setAppliedRate(snapped);
    } catch {
      // player not yet ready; appliedRate updates in onReady
    }
  }, [embedBlocked, playbackRate]);

  if (embedBlocked) {
    return (
      <div className="yt-fallback-box">
        <p style={{ margin: '0 0 0.5rem', fontSize: '0.84rem', color: 'var(--muted)' }}>
          Embedding is disabled by the uploader for <strong>{title}</strong>.
        </p>
        <a
          href={watchUrl}
          target="_blank"
          rel="noreferrer"
          className="btn btn-sm btn-primary"
        >
          Watch on YouTube
        </a>
      </div>
    );
  }

  const chapterSpan =
    typeof startSec === 'number' && typeof endSec === 'number' && endSec > startSec
      ? `Segment ${formatSecLabel(startSec)}–${formatSecLabel(endSec)}`
      : null;

  return (
    <div className={minimized ? 'yt-player-shell yt-player-shell-mini' : 'yt-player-shell'}>
      <div
        ref={hostRef}
        className={minimized ? 'yt-player-frame-mini' : 'yt-player-frame'}
        aria-label={`YouTube player for ${title}`}
      />
      {!minimized && (
        <div className="yt-player-meta">
          <span>
            {chapterSpan ? `${chapterSpan} · ` : ''}
            YouTube Speed: {appliedRate.toFixed(2)}x
          </span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
            {onMediaModeChange && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onMediaModeChange('audio')}
              >
                Switch to Audio
              </button>
            )}
            <a
              href={watchUrl}
              target="_blank"
              rel="noreferrer"
              style={{ color: 'var(--accent)', fontWeight: 600 }}
            >
              Watch on YouTube
            </a>
          </div>
        </div>
      )}
    </div>
  );
});
