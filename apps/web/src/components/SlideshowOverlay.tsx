'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildSlideshowSlide,
  computeAutoProjectorFontSize,
  pickPreferredLyricsSetIndex,
  pickStreamRecording,
  resolveSecondaryScriptIndex,
  resolveSlideshowLayout,
  SLIDESHOW_BROADCAST_CHANNEL,
  type Bhajan,
  type BhajanIndexEntry,
  type PreferredScriptPreference,
  type SetlistItem,
  type SlideshowBroadcastMessage,
  type SlideshowBroadcastPayload,
  type StreamMediaMode,
  type UserPitchVoicePreference,
} from '@bhajami/shared';
import { RecordingVersionsModal } from './RecordingVersionsModal';

interface SlideshowOverlayProps {
  open: boolean;
  onClose: () => void;
  deckTitle: string;
  items: readonly SetlistItem[];
  initialIndex?: number;
  catalogEntries: readonly BhajanIndexEntry[];
  bhajanCache: Record<string, Bhajan>;
  ensureDetail: (bhajanId: string) => Promise<Bhajan | null>;
  preferredScript?: PreferredScriptPreference;
  showMeaningDefault?: boolean;
  preferredPitchVoice?: UserPitchVoicePreference;
  isPlaying: boolean;
  onTogglePlayPause?: () => void;
  onToggleMute?: () => void;
  onPlaySlideEntry?: (entry: BhajanIndexEntry) => void;
  followStream?: boolean;
  activeStreamEntry?: BhajanIndexEntry | null;
  upcomingStreamEntries?: readonly BhajanIndexEntry[];
  streamPositionLabel?: string | null;
  onPrevTrack?: () => void;
  onNextTrack?: () => void;
  activeStreamRecordingId?: string | null;
  streamMediaMode?: StreamMediaMode;
  onSelectRecording?: (bhajanId: string, recordingId: string) => void;
}

export function SlideshowOverlay({
  open,
  onClose,
  deckTitle,
  items,
  initialIndex = 0,
  catalogEntries,
  bhajanCache,
  ensureDetail,
  preferredScript = 'auto',
  showMeaningDefault = true,
  preferredPitchVoice = 'both',
  isPlaying,
  onTogglePlayPause,
  onToggleMute,
  onPlaySlideEntry,
  followStream = false,
  activeStreamEntry = null,
  upcomingStreamEntries = [],
  streamPositionLabel = null,
  onPrevTrack,
  onNextTrack,
  activeStreamRecordingId = null,
  streamMediaMode = 'audio',
  onSelectRecording,
}: SlideshowOverlayProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const lastBroadcastPayloadRef = useRef<SlideshowBroadcastPayload | null>(null);

  const [slideIndex, setSlideIndex] = useState(0);
  const [scriptIdx, setScriptIdx] = useState(0);
  const [dualScript, setDualScript] = useState(false);
  const [showMeaning, setShowMeaning] = useState(showMeaningDefault);
  const [fontOffset, setFontOffset] = useState(0);
  const [blackout, setBlackout] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [versionsModalOpen, setVersionsModalOpen] = useState(false);
  const [cachedCount, setCachedCount] = useState(0);
  const [viewport, setViewport] = useState({ width: 1280, height: 800 });

  const entryMap = useMemo(() => {
    const map = new Map<string, BhajanIndexEntry>();
    for (const entry of catalogEntries) {
      map.set(entry.id, entry);
      if (entry.slug) map.set(entry.slug, entry);
    }
    return map;
  }, [catalogEntries]);

  useEffect(() => {
    if (!open) return;
    const bounded = Math.max(0, Math.min(items.length - 1, initialIndex));
    setSlideIndex(bounded);
    setShowMeaning(showMeaningDefault);
    setBlackout(false);
    setRailCollapsed(false);
    setFontOffset(0);
  }, [initialIndex, items.length, open, showMeaningDefault]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const updateSize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, [open]);

  const watchedIdsKey = useMemo(() => {
    if (followStream) {
      return [
        activeStreamEntry?.id,
        ...upcomingStreamEntries.slice(0, 2).map((e) => e.id),
      ]
        .filter((id): id is string => Boolean(id))
        .join('|');
    }
    return items.map((item) => item.bhajanId).join('|');
  }, [activeStreamEntry?.id, followStream, items, upcomingStreamEntries]);

  // Pre-flight bounded hydration (concurrency = 4) for 0-read offline playback
  useEffect(() => {
    const queueIds = watchedIdsKey ? watchedIdsKey.split('|').filter(Boolean) : [];
    if (!open || queueIds.length === 0) {
      setCachedCount(0);
      return;
    }
    let cancelled = false;
    const initialDone = queueIds.filter((id) => Boolean(bhajanCache[id])).length;
    setCachedCount(initialDone);

    const missing = queueIds.filter((id) => !bhajanCache[id]);
    if (missing.length === 0) return;

    let cursor = 0;
    let doneCount = initialDone;
    const workerCount = Math.min(4, missing.length);

    async function runWorker() {
      while (!cancelled) {
        const idx = cursor;
        cursor += 1;
        if (idx >= missing.length) return;
        const targetId = missing[idx];
        try {
          await ensureDetail(targetId);
        } catch {
          // Non-fatal hydration failure
        }
        doneCount += 1;
        if (!cancelled) {
          setCachedCount(Math.min(queueIds.length, doneCount));
        }
      }
    }

    for (let w = 0; w < workerCount; w += 1) {
      void runWorker();
    }

    return () => {
      cancelled = true;
    };
  }, [bhajanCache, ensureDetail, open, watchedIdsKey]);

  // Request Screen Wake Lock while projecting
  useEffect(() => {
    if (!open || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    let active = true;
    let sentinel: { release: () => Promise<void> } | null = null;
    const wakeLockApi = (
      navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      }
    ).wakeLock;

    void wakeLockApi
      ?.request('screen')
      .then((res) => {
        if (!active) {
          void res.release().catch(() => {});
        } else {
          sentinel = res;
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      if (sentinel) {
        void sentinel.release().catch(() => {});
      }
    };
  }, [open]);

  useEffect(() => {
    const onFsChange = () => {
      if (typeof document !== 'undefined') {
        setIsFullscreen(Boolean(document.fullscreenElement));
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const safeIdx = items.length > 0 ? Math.max(0, Math.min(items.length - 1, slideIndex)) : 0;
  const activeItem = !followStream ? items[safeIdx] ?? null : null;
  const liveEntry = followStream
    ? activeStreamEntry
    : activeItem
      ? entryMap.get(activeItem.bhajanId) ?? null
      : null;
  const liveBhajanId = followStream ? activeStreamEntry?.id ?? null : activeItem?.bhajanId ?? null;
  const liveDetail = liveBhajanId ? bhajanCache[liveBhajanId] ?? null : null;

  // Keep non-stream explicit decks aligned when audio auto-advances to another song in the deck
  useEffect(() => {
    if (!open || followStream || !activeStreamEntry?.id || items.length <= 1) return;
    const matchedIdx = items.findIndex((item) => item.bhajanId === activeStreamEntry.id);
    if (matchedIdx >= 0 && matchedIdx !== safeIdx) {
      setSlideIndex(matchedIdx);
    }
  }, [activeStreamEntry?.id, followStream, items, open, safeIdx]);

  const slide = useMemo(() => {
    if (!liveBhajanId) return null;
    return buildSlideshowSlide({
      bhajanId: liveBhajanId,
      entry: liveEntry,
      detail: liveDetail,
      item: activeItem,
    });
  }, [activeItem, liveBhajanId, liveDetail, liveEntry]);

  const slideRecordings = liveDetail?.recordings ?? [];
  const isLiveStreamSlide = Boolean(liveBhajanId && activeStreamEntry?.id === liveBhajanId);
  const slideMediaPick = useMemo(
    () =>
      pickStreamRecording(
        liveDetail,
        streamMediaMode,
        isLiveStreamSlide ? activeStreamRecordingId : null,
      ),
    [activeStreamRecordingId, isLiveStreamSlide, liveDetail, streamMediaMode],
  );
  const slideActiveRecId = slideMediaPick.recording?.id ?? null;
  const slideDefaultRecId = slideMediaPick.defaultRecordingId;
  const slideActiveRecIdx = Math.max(
    0,
    slideRecordings.findIndex((r) => r.id === slideActiveRecId),
  );

  useEffect(() => {
    setVersionsModalOpen(false);
  }, [liveBhajanId, open]);

  const nextTitle = useMemo(() => {
    if (followStream) {
      return upcomingStreamEntries[0]?.title ?? null;
    }
    if (safeIdx + 1 >= items.length) return null;
    const nextItem = items[safeIdx + 1];
    const nextEntry = entryMap.get(nextItem.bhajanId);
    const nextDetail = bhajanCache[nextItem.bhajanId];
    return nextDetail?.title || nextEntry?.title || nextItem.titleFallback || null;
  }, [bhajanCache, entryMap, followStream, items, safeIdx, upcomingStreamEntries]);

  const activeScriptPrefKey = activeItem?.preferredScript ?? preferredScript;
  const slideKey = slide
    ? `${slide.bhajanId}:${slide.lyricsSets.length}:${activeScriptPrefKey}`
    : '';

  useEffect(() => {
    if (!slide) return;
    setScriptIdx(pickPreferredLyricsSetIndex(slide.lyricsSets, activeScriptPrefKey));
  }, [activeScriptPrefKey, slideKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const lyricsSets = slide?.lyricsSets ?? [];
  const safeScriptIdx =
    lyricsSets.length > 0 ? Math.max(0, Math.min(lyricsSets.length - 1, scriptIdx)) : 0;
  const primarySet = lyricsSets[safeScriptIdx] ?? null;
  const secondaryScriptIdx = dualScript
    ? resolveSecondaryScriptIndex(lyricsSets, safeScriptIdx)
    : null;
  const secondarySet =
    secondaryScriptIdx !== null ? lyricsSets[secondaryScriptIdx] ?? null : null;

  const isShortLandscapeSplit =
    viewport.width > viewport.height && viewport.height < 540 && viewport.width >= 500;
  const webLayout = useMemo(
    () =>
      isShortLandscapeSplit
        ? resolveSlideshowLayout({
            viewportWidth: viewport.width,
            viewportHeight: viewport.height,
            railCollapsed,
          })
        : null,
    [isShortLandscapeSplit, railCollapsed, viewport.height, viewport.width],
  );

  const autoFontSize = useMemo(
    () =>
      computeAutoProjectorFontSize(primarySet?.lines ?? [], {
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        ...(webLayout
          ? {
              stageWidth: webLayout.stageWidthPx,
              stageHeight: webLayout.stageHeightPx,
              landscapeSplit: true,
            }
          : {}),
        dualScript: Boolean(dualScript && secondarySet),
      }),
    [dualScript, primarySet?.lines, secondarySet, viewport.height, viewport.width, webLayout],
  );
  const fontSizePx = Math.max(18, Math.min(64, autoFontSize + fontOffset));

  const resolvedDeckTitle = streamPositionLabel || deckTitle;

  // Broadcast live slide state to `/slideshow/projector` via BroadcastChannel
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    if (!open) {
      lastBroadcastPayloadRef.current = null;
      if (channelRef.current) {
        try {
          channelRef.current.postMessage({
            type: 'CLOSED',
            deckTitle: resolvedDeckTitle,
            slideIndex: safeIdx,
            totalSlides: followStream ? 1 : items.length,
            slide: null,
            nextTitle: null,
            activeScriptIdx: safeScriptIdx,
            dualScript,
            secondScriptIdx: secondaryScriptIdx,
            showMeaning,
            fontSizePx,
            blackout: false,
            isPlaying,
            preferredPitchVoice,
          } satisfies SlideshowBroadcastPayload);
          channelRef.current.close();
        } catch {
          // ignore
        }
        channelRef.current = null;
      }
      return;
    }

    if (!channelRef.current) {
      const channel = new BroadcastChannel(SLIDESHOW_BROADCAST_CHANNEL);
      channel.addEventListener('message', (event: MessageEvent<SlideshowBroadcastMessage>) => {
        if (event.data?.type === 'REQUEST_STATE' && lastBroadcastPayloadRef.current) {
          try {
            channel.postMessage(lastBroadcastPayloadRef.current);
          } catch {
            // ignore
          }
        }
      });
      channelRef.current = channel;
    }
    const themeId =
      typeof document !== 'undefined' ? document.documentElement.dataset.theme || undefined : undefined;
    const sketchId =
      typeof document !== 'undefined' ? document.documentElement.dataset.sketch || undefined : undefined;
    const payload = {
      type: 'STATE',
      deckTitle: resolvedDeckTitle,
      slideIndex: safeIdx,
      totalSlides: followStream ? 1 : items.length,
      slide,
      nextTitle,
      activeScriptIdx: safeScriptIdx,
      dualScript,
      secondScriptIdx: secondaryScriptIdx,
      showMeaning,
      fontSizePx,
      blackout,
      isPlaying,
      preferredPitchVoice,
      themeId,
      sketchId,
    } satisfies SlideshowBroadcastPayload;
    lastBroadcastPayloadRef.current = payload;
    try {
      channelRef.current.postMessage(payload);
    } catch {
      // ignore
    }
  }, [
    blackout,
    dualScript,
    followStream,
    fontSizePx,
    isPlaying,
    items.length,
    nextTitle,
    open,
    preferredPitchVoice,
    resolvedDeckTitle,
    safeIdx,
    safeScriptIdx,
    secondaryScriptIdx,
    showMeaning,
    slide,
  ]);

  useEffect(() => {
    return () => {
      if (channelRef.current) {
        try {
          channelRef.current.close();
        } catch {
          // ignore
        }
        channelRef.current = null;
      }
    };
  }, []);

  const goToSlide = useCallback(
    (nextIdx: number) => {
      if (items.length <= 1) return;
      const wrapped = ((nextIdx % items.length) + items.length) % items.length;
      setSlideIndex(wrapped);
      const targetItem = items[wrapped];
      const targetEntry = targetItem ? entryMap.get(targetItem.bhajanId) : undefined;
      if (targetEntry && onPlaySlideEntry) {
        onPlaySlideEntry(targetEntry);
      }
    },
    [entryMap, items, onPlaySlideEntry],
  );

  const toggleFullscreen = useCallback(() => {
    if (typeof document === 'undefined') return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else if (containerRef.current?.requestFullscreen) {
      void containerRef.current.requestFullscreen().catch(() => {});
    }
  }, []);

  const openProjectorWindow = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.open(
      '/slideshow/projector',
      'bhajami-projector',
      'noopener=no,width=1280,height=720',
    );
  }, []);

  const canStepSlides = followStream ? Boolean(onPrevTrack && onNextTrack) : items.length > 1;

  const handleStep = useCallback(
    (direction: -1 | 1) => {
      if (followStream) {
        if (direction < 0) onPrevTrack?.();
        else onNextTrack?.();
        return;
      }
      goToSlide(safeIdx + direction);
    },
    [followStream, goToSlide, onNextTrack, onPrevTrack, safeIdx],
  );

  // Projector keyboard navigation
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (event.key === 'Escape') {
        event.preventDefault();
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        } else {
          onClose();
        }
        return;
      }

      const lower = event.key.toLowerCase();
      if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault();
        handleStep(1);
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        handleStep(-1);
      } else if (event.code === 'Space') {
        event.preventDefault();
        if (canStepSlides) {
          handleStep(1);
        } else {
          onTogglePlayPause?.();
        }
      } else if (lower === 'p') {
        event.preventDefault();
        onTogglePlayPause?.();
      } else if (lower === 'm') {
        event.preventDefault();
        onToggleMute?.();
      } else if (lower === 'b') {
        event.preventDefault();
        setBlackout((v) => !v);
      } else if (lower === 's' && lyricsSets.length > 1) {
        event.preventDefault();
        setScriptIdx((idx) => (idx + 1) % lyricsSets.length);
      } else if (lower === 'd' && lyricsSets.length > 1) {
        event.preventDefault();
        setDualScript((v) => !v);
      } else if (lower === 'f') {
        event.preventDefault();
        toggleFullscreen();
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        setFontOffset((v) => Math.min(20, v + 2));
      } else if (event.key === '-') {
        event.preventDefault();
        setFontOffset((v) => Math.max(-12, v - 2));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    canStepSlides,
    handleStep,
    lyricsSets.length,
    onClose,
    onToggleMute,
    onTogglePlayPause,
    open,
    toggleFullscreen,
  ]);

  if (!open || !slide) return null;

  const uniqueCount = followStream
    ? Math.max(1, watchedIdsKey ? watchedIdsKey.split('|').filter(Boolean).length : 1)
    : new Set(items.map((item) => item.bhajanId)).size;
  const allReady = cachedCount >= uniqueCount && slide.loaded;
  const isDeck = followStream || items.length > 1;

  const renderMetaPills = () => (
    <div className="slideshow-meta-row">
      {slide.singerLabel && (
        <span className="badge badge-verified">Lead: {slide.singerLabel}</span>
      )}
      {slide.deity && <span className="badge">{slide.deity}</span>}
      {slide.ragaName && <span className="badge">Raga: {slide.ragaName}</span>}
      {slide.beat && <span className="badge">Beat: {slide.beat}</span>}
      {slide.tempo && <span className="badge">{slide.tempo}</span>}
      {slide.customPitch && (
        <span className="badge badge-verified">Pitch: {slide.customPitch}</span>
      )}
      {!slide.customPitch && slide.gentsPitchRaw && (
        <span
          className={`badge${preferredPitchVoice === 'gents' ? ' badge-verified' : ''}`}
        >
          Gents: {slide.gentsPitchRaw}
        </span>
      )}
      {!slide.customPitch && slide.ladiesPitchRaw && (
        <span
          className={`badge${preferredPitchVoice === 'ladies' ? ' badge-verified' : ''}`}
        >
          Ladies: {slide.ladiesPitchRaw}
        </span>
      )}
    </div>
  );

  const renderLyricsBody = () =>
    primarySet && primarySet.lines.length > 0 ? (
      <div
        className={`slideshow-lyrics-grid${dualScript && secondarySet ? ' slideshow-lyrics-dual' : ''}`}
      >
        <div className="slideshow-lyrics-col" style={{ fontSize: `${fontSizePx}px` }}>
          {dualScript && secondarySet && (
            <div className="slideshow-col-label">{primarySet.script}</div>
          )}
          {primarySet.lines.map((line, i) =>
            line.trim().length === 0 ? (
              <div key={`p-gap-${i}`} className="slideshow-lyric-gap" aria-hidden="true" />
            ) : (
              <div key={`p-${i}-${line}`} className="slideshow-lyric-line">
                {line}
              </div>
            ),
          )}
        </div>

        {dualScript && secondarySet && (
          <div className="slideshow-lyrics-col" style={{ fontSize: `${fontSizePx}px` }}>
            <div className="slideshow-col-label">{secondarySet.script}</div>
            {secondarySet.lines.map((line, i) =>
              line.trim().length === 0 ? (
                <div key={`s-gap-${i}`} className="slideshow-lyric-gap" aria-hidden="true" />
              ) : (
                <div key={`s-${i}-${line}`} className="slideshow-lyric-line">
                  {line}
                </div>
              ),
            )}
          </div>
        )}
      </div>
    ) : (
      <div className="slideshow-empty">
        {slide.loaded ? 'Lyrics are not available for this bhajan yet.' : 'Loading bhajan lyrics…'}
      </div>
    );

  const versionsModalEl =
    liveBhajanId && onSelectRecording ? (
      <RecordingVersionsModal
        open={versionsModalOpen}
        onClose={() => setVersionsModalOpen(false)}
        bhajanTitle={slide.title}
        recordings={slideRecordings}
        activeRecordingId={slideActiveRecId}
        defaultRecordingId={slideDefaultRecId}
        onSelectRecording={(recId) => onSelectRecording(liveBhajanId, recId)}
      />
    ) : null;

  if (webLayout && !blackout) {
    return (
      <>
        <div
          ref={containerRef}
          className="slideshow-overlay slideshow-overlay-landscape"
          role="dialog"
          aria-modal="true"
          aria-label={`Lyrics projection: ${slide.title}`}
        >
        {!railCollapsed && (
          <aside
            className="slideshow-landscape-rail"
            style={{ width: `${webLayout.railWidthPx}px` }}
          >
            <div className="slideshow-landscape-rail-head">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="slideshow-deck-badge" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {followStream
                    ? resolvedDeckTitle || 'Live Projector'
                    : isDeck
                      ? `${deckTitle} · ${safeIdx + 1}/${items.length}`
                      : 'Big Lyrics View'}
                </div>
                <span className="badge badge-verified" style={{ marginTop: '0.2rem' }}>
                  {allReady ? `Offline ${uniqueCount}/${uniqueCount}` : `Caching ${cachedCount}/${uniqueCount}…`}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                title="Collapse controls for full-width lyrics"
                onClick={() => setRailCollapsed(true)}
              >
                «
              </button>
              <button type="button" className="btn btn-sm btn-danger" onClick={onClose}>
                ✕
              </button>
            </div>

            <div className="slideshow-landscape-rail-transport">
              {canStepSlides && (
                <button type="button" className="btn btn-sm" onClick={() => handleStep(-1)} aria-label="Previous bhajan">
                  ◀
                </button>
              )}
              {onTogglePlayPause && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  style={{ flex: 1 }}
                  onClick={onTogglePlayPause}
                >
                  {isPlaying ? '⏸ Pause' : '▶ Play'}
                </button>
              )}
              {canStepSlides && (
                <button type="button" className="btn btn-sm btn-primary" onClick={() => handleStep(1)} aria-label="Next bhajan">
                  ▶▶
                </button>
              )}
            </div>

            <div className="slideshow-landscape-rail-scroll">
              <div className="slideshow-topbar-controls">
                {lyricsSets.map((setItem, idx) => (
                  <button
                    key={`${setItem.script}-${idx}`}
                    type="button"
                    className={`btn btn-sm${idx === safeScriptIdx ? ' btn-primary' : ''}`}
                    onClick={() => setScriptIdx(idx)}
                  >
                    {setItem.script}
                  </button>
                ))}
                {lyricsSets.length > 1 && (
                  <button
                    type="button"
                    className={`btn btn-sm${dualScript ? ' btn-primary' : ''}`}
                    onClick={() => setDualScript((v) => !v)}
                  >
                    Dual
                  </button>
                )}
                <button type="button" className="btn btn-sm" onClick={() => setFontOffset((v) => Math.max(-12, v - 3))}>A-</button>
                <button type="button" className="btn btn-sm" onClick={() => setFontOffset(0)}>Auto</button>
                <button type="button" className="btn btn-sm" onClick={() => setFontOffset((v) => Math.min(20, v + 3))}>A+</button>
                <button
                  type="button"
                  className={`btn btn-sm${showMeaning ? ' btn-primary' : ''}`}
                  onClick={() => setShowMeaning((v) => !v)}
                >
                  Meaning
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setBlackout(true)}>
                  Blackout
                </button>
                <button type="button" className="btn btn-sm" onClick={openProjectorWindow}>
                  Projector
                </button>
                {slideRecordings.length > 1 && onSelectRecording && (
                  <button
                    type="button"
                    className="btn btn-sm versions-trigger-btn"
                    onClick={() => setVersionsModalOpen(true)}
                    title="Switch audio or video version"
                  >
                    ♫ {slideActiveRecIdx + 1}/{slideRecordings.length}
                  </button>
                )}
              </div>

              {renderMetaPills()}
              {slide.notes && <p className="field-hint" style={{ margin: 0 }}>{slide.notes}</p>}

              {showMeaning && slide.meaning && (
                <div className="slideshow-landscape-meaning">
                  <strong>Meaning</strong>
                  <p style={{ margin: '0.25rem 0 0' }}>{slide.meaning}</p>
                </div>
              )}
            </div>
          </aside>
        )}

        <main className="slideshow-landscape-main">
          <div className="slideshow-landscape-titlebar">
            {railCollapsed && (
              <button type="button" className="btn btn-sm" onClick={() => setRailCollapsed(false)}>
                ☰ Controls
              </button>
            )}
            <h1 className="slideshow-landscape-title">{slide.title}</h1>
            {railCollapsed && (
              <button type="button" className="btn btn-sm btn-danger" onClick={onClose}>
                ✕
              </button>
            )}
          </div>
          <div className="slideshow-landscape-lyrics-scroll">
            <div className="slideshow-landscape-lyrics-inner">{renderLyricsBody()}</div>
          </div>
        </main>
      </div>
      {versionsModalEl}
    </>
    );
  }

  return (
    <>
      <div
        ref={containerRef}
        className="slideshow-overlay"
        role="dialog"
        aria-modal="true"
        aria-label={`Lyrics projection: ${slide.title}`}
      >
      <header className="slideshow-topbar">
        <div className="slideshow-topbar-left">
          <span className="slideshow-deck-badge">
            {followStream
              ? resolvedDeckTitle || 'Live Projector'
              : isDeck
                ? `${deckTitle} · ${safeIdx + 1}/${items.length}`
                : 'Big Lyrics View'}
          </span>
          <span className="badge badge-verified">
            {allReady ? `Offline Ready · ${uniqueCount}/${uniqueCount}` : `Caching ${cachedCount}/${uniqueCount}…`}
          </span>
        </div>

        <div className="slideshow-topbar-controls">
          {lyricsSets.length > 1 && (
            <div className="segmented-pills" role="group" aria-label="Projection script">
              {lyricsSets.map((setItem, idx) => (
                <button
                  key={`${setItem.script}-${idx}`}
                  type="button"
                  className="segmented-pill-btn"
                  aria-pressed={idx === safeScriptIdx}
                  onClick={() => setScriptIdx(idx)}
                >
                  {setItem.script}
                </button>
              ))}
            </div>
          )}

          {lyricsSets.length > 1 && (
            <button
              type="button"
              className={`btn btn-sm${dualScript ? ' btn-primary' : ''}`}
              aria-pressed={dualScript}
              onClick={() => setDualScript((v) => !v)}
              title="Display two scripts side by side (D)"
            >
              Dual Script
            </button>
          )}

          <div className="slideshow-zoom-group" role="group" aria-label="Lyrics size">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setFontOffset((v) => Math.max(-12, v - 3))}
              aria-label="Decrease lyrics size"
            >
              A-
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setFontOffset(0)}
              title="Reset auto-fit size"
            >
              Auto
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setFontOffset((v) => Math.min(20, v + 3))}
              aria-label="Increase lyrics size"
            >
              A+
            </button>
          </div>

          <button
            type="button"
            className={`btn btn-sm${showMeaning ? ' btn-primary' : ''}`}
            aria-pressed={showMeaning}
            onClick={() => setShowMeaning((v) => !v)}
          >
            Meaning
          </button>

          <button
            type="button"
            className={`btn btn-sm${blackout ? ' btn-primary' : ''}`}
            aria-pressed={blackout}
            onClick={() => setBlackout((v) => !v)}
            title="Show calm Om screen (B)"
          >
            {blackout ? 'Show Lyrics' : 'Blackout (B)'}
          </button>

          <button
            type="button"
            className="btn btn-sm"
            onClick={openProjectorWindow}
            title="Open second distraction-free window for HDMI projector"
          >
            Projector Window
          </button>

          <button
            type="button"
            className="btn btn-sm"
            onClick={toggleFullscreen}
            title="Toggle Fullscreen (F)"
          >
            {isFullscreen ? 'Exit Full' : 'Fullscreen'}
          </button>

          <button type="button" className="btn btn-sm btn-danger" onClick={onClose}>
            ✕ Close
          </button>

          {slideRecordings.length > 1 && onSelectRecording && (
            <button
              type="button"
              className="btn btn-sm versions-trigger-btn"
              onClick={() => setVersionsModalOpen(true)}
              title="Switch audio or video version"
            >
              ♫ Versions ({slideActiveRecIdx + 1}/{slideRecordings.length})
            </button>
          )}
        </div>
      </header>

      <main className="slideshow-stage">
        {blackout ? (
          <div className="slideshow-blackout" aria-label="Blackout pause screen">
            <div className="slideshow-blackout-om">ॐ</div>
            <p className="slideshow-blackout-sub">Om Sai Ram · Press B or click Show Lyrics to resume</p>
          </div>
        ) : (
          <div className="slideshow-box">
            <div className="slideshow-head">
              <h1 className="slideshow-title">{slide.title}</h1>
              <div className="slideshow-meta-row">
                {slide.singerLabel && (
                  <span className="badge badge-verified">Lead: {slide.singerLabel}</span>
                )}
                {slide.deity && <span className="badge">{slide.deity}</span>}
                {slide.ragaName && <span className="badge">Raga: {slide.ragaName}</span>}
                {slide.beat && <span className="badge">Beat: {slide.beat}</span>}
                {slide.tempo && <span className="badge">{slide.tempo}</span>}
                {slide.customPitch && (
                  <span className="badge badge-verified">Pitch: {slide.customPitch}</span>
                )}
                {!slide.customPitch && slide.gentsPitchRaw && (
                  <span
                    className={`badge${preferredPitchVoice === 'gents' ? ' badge-verified' : ''}`}
                  >
                    Gents: {slide.gentsPitchRaw}
                  </span>
                )}
                {!slide.customPitch && slide.ladiesPitchRaw && (
                  <span
                    className={`badge${preferredPitchVoice === 'ladies' ? ' badge-verified' : ''}`}
                  >
                    Ladies: {slide.ladiesPitchRaw}
                  </span>
                )}
              </div>
              {slide.notes && <p className="field-hint" style={{ margin: '0.25rem 0 0' }}>{slide.notes}</p>}
            </div>

            {primarySet && primarySet.lines.length > 0 ? (
              <div
                className={`slideshow-lyrics-grid${dualScript && secondarySet ? ' slideshow-lyrics-dual' : ''}`}
              >
                <div className="slideshow-lyrics-col" style={{ fontSize: `${fontSizePx}px` }}>
                  {dualScript && secondarySet && (
                    <div className="slideshow-col-label">{primarySet.script}</div>
                  )}
                  {primarySet.lines.map((line, i) =>
                    line.trim().length === 0 ? (
                      <div key={`p-gap-${i}`} className="slideshow-lyric-gap" aria-hidden="true" />
                    ) : (
                      <div key={`p-${i}-${line}`} className="slideshow-lyric-line">
                        {line}
                      </div>
                    ),
                  )}
                </div>

                {dualScript && secondarySet && (
                  <div className="slideshow-lyrics-col" style={{ fontSize: `${fontSizePx}px` }}>
                    <div className="slideshow-col-label">{secondarySet.script}</div>
                    {secondarySet.lines.map((line, i) =>
                      line.trim().length === 0 ? (
                        <div key={`s-gap-${i}`} className="slideshow-lyric-gap" aria-hidden="true" />
                      ) : (
                        <div key={`s-${i}-${line}`} className="slideshow-lyric-line">
                          {line}
                        </div>
                      ),
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="slideshow-empty">
                {slide.loaded
                  ? 'Lyrics are not available for this bhajan yet.'
                  : 'Loading bhajan lyrics…'}
              </div>
            )}

            {showMeaning && slide.meaning && (
              <p className="slideshow-meaning">
                <strong>Meaning:</strong> {slide.meaning}
              </p>
            )}
          </div>
        )}
      </main>

      <footer className="slideshow-bottombar">
        <div className="slideshow-bottom-actions">
          {canStepSlides && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => handleStep(-1)}
            >
              ◀ Prev Bhajan
            </button>
          )}
          {onTogglePlayPause && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={onTogglePlayPause}
            >
              {isPlaying ? '⏸ Pause Audio' : '▶ Play Audio'}
            </button>
          )}
          {canStepSlides && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => handleStep(1)}
            >
              Next Bhajan ▶
            </button>
          )}
        </div>
        <div className="slideshow-next-hint">
          {nextTitle ? `Next: ${nextTitle}` : 'Esc Close · B Blackout · +/- Size · F Fullscreen'}
        </div>
      </footer>
    </div>
    {versionsModalEl}
  </>
  );
}
