'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  autoPickOccasionPack,
  buildLyricSyncV3Url,
  buildSlideshowSlide,
  BUILTIN_DEVOTIONAL_SKETCHES,
  canHighlightColumnForTimeline,
  computeLyricsSyncHash,
  computeProjectorPageLineOffsets,
  DEITY_MEDALLION_ASSETS,
  deriveRecordingKey,
  extractSyncRomanLines,
  findActiveSyncLineIndex,
  formatDualPitchLabel,
  formatLyricsSetLabel,
  formatSlideshowNextCueText,
  getOccasionPackById,
  getPreferredScriptFallbackNotice,
  getSlideSafeInset,
  getSlideTemplateById,
  hasDistinctSecondaryScript,
  isSyncTimelineCompatibleWithAudio,
  OCCASION_THEME_PACKS,
  pickDefaultDeityMedallion,
  pickPreferredLyricsSetIndex,
  pickRandomSketchAsset,
  pickStreamRecording,
  pickSwamiPortraitForSlide,
  resolveMobileProjectorViewport,
  resolveProjectorLyricsPlan,
  resolveProjectorPartForSyncLine,
  resolveProjectorStageDimensions,
  resolveSecondaryScriptIndex,
  resolveSessionSlideLayout,
  resolveSwamiFrameShape,
  searchBhajanIndexEntries,
  SLIDESHOW_BROADCAST_CHANNEL,
  truncateProjectorMeaning,
  type Bhajan,
  type BhajanIndexEntry,
  type DevotionalSketchAsset,
  type DevotionalThemeId,
  type LyricSyncManifest,
  type LyricSyncTimeline,
  type OccasionThemePack,
  type PreferredScriptPreference,
  type ProjectorAspectRatio,
  type SessionSlideRole,
  type SetlistItem,
  type SlideshowBroadcastMessage,
  type SlideshowBroadcastPayload,
  type SlideshowNextCue,
  type StreamMediaMode,
  type SwamiPortraitFrameShape,
  type UserPitchVoicePreference,
} from '@bhajami/shared';
import { RecordingVersionsModal } from './RecordingVersionsModal';
import { SlideOrnamentSvg } from './SlideOrnamentSvg';
import type { StreamPlaybackProgress } from './StreamRadioView';

const CDN_BASE = (process.env.NEXT_PUBLIC_CDN_BASE_URL || 'https://cdn.bhajamisai.app').replace(
  /\/+$/,
  '',
);
const MAX_SYNC_CACHE_ENTRIES = 64;
const SYNC_MANIFEST_TTL_MS = 10 * 60 * 1000;
const SYNC_FAILURE_RETRY_MS = 30 * 1000;

const lyricSyncCache = new Map<string, { timeline: LyricSyncTimeline | null; failedAt?: number }>();
let cachedSyncManifest: { manifest: LyricSyncManifest; fetchedAt: number } | null = null;
let inflightSyncManifestPromise: Promise<LyricSyncManifest | null> | null = null;

function setBoundedSyncCache(
  key: string,
  entry: { timeline: LyricSyncTimeline | null; failedAt?: number },
): void {
  if (lyricSyncCache.has(key)) {
    lyricSyncCache.delete(key);
  }
  lyricSyncCache.set(key, entry);
  while (lyricSyncCache.size > MAX_SYNC_CACHE_ENTRIES) {
    const oldestKey = lyricSyncCache.keys().next().value;
    if (oldestKey === undefined) break;
    lyricSyncCache.delete(oldestKey);
  }
}

async function loadSyncV3Manifest(): Promise<LyricSyncManifest | null> {
  if (cachedSyncManifest && Date.now() - cachedSyncManifest.fetchedAt < SYNC_MANIFEST_TTL_MS) {
    return cachedSyncManifest.manifest;
  }
  if (inflightSyncManifestPromise) {
    return inflightSyncManifestPromise;
  }
  inflightSyncManifestPromise = fetch(`${CDN_BASE}/sync/v3/manifest.json`)
    .then(async (res) => {
      if (!res.ok) return null;
      const raw = (await res.json()) as LyricSyncManifest | null;
      if (raw && raw.entries && typeof raw.entries === 'object') {
        cachedSyncManifest = { manifest: raw, fetchedAt: Date.now() };
        return raw;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      inflightSyncManifestPromise = null;
    });
  return inflightSyncManifestPromise;
}

function formatProjectorClockSec(rawSec: number): string {
  if (!Number.isFinite(rawSec) || rawSec <= 0) return '0:00';
  const total = Math.floor(rawSec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

const PROJECTOR_RATIO_STORAGE_KEY = 'bhajami_projector_ratio_v1';
const PROJECTOR_RATIO_OPTIONS: ReadonlyArray<{ value: ProjectorAspectRatio; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: '16:9', label: '16:9' },
  { value: '6:4', label: '6:4' },
];

export interface ProjectorShareViewState {
  script: string | null;
  dualScript: boolean;
  aspectRatio: ProjectorAspectRatio;
  showMeaning: boolean;
  slideIndex: number;
}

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
  playbackProgress?: StreamPlaybackProgress;
  onTogglePlayPause?: () => void;
  onSeek?: (nextSec: number) => void;
  onToggleMute?: () => void;
  onPlaySlideEntry?: (entry: BhajanIndexEntry) => void;
  followStream?: boolean;
  sessionMode?: boolean;
  impromptuMode?: boolean;
  slidesOnly?: boolean;
  alternates?: readonly SetlistItem[];
  onActiveSlotChange?: (slotId: string | null) => void;
  onShareDeck?: (context: {
    items: readonly SetlistItem[];
    activeBhajanId: string | null;
    view: ProjectorShareViewState;
  }) => void;
  /** Viewer state restored from a share link (dual script, aspect ratio, meaning toggle). */
  initialDualScript?: boolean;
  initialAspectRatio?: ProjectorAspectRatio;
  initialShowMeaning?: boolean;
  initialThemeId?: DevotionalThemeId | null;
  initialTemplateId?: string | null;
  initialOccasionPackId?: string | null;
  activeStreamEntry?: BhajanIndexEntry | null;
  upcomingStreamEntries?: readonly BhajanIndexEntry[];
  streamPositionLabel?: string | null;
  onPrevTrack?: () => void;
  onNextTrack?: () => void;
  activeStreamRecordingId?: string | null;
  streamMediaMode?: StreamMediaMode;
  onSelectRecording?: (bhajanId: string, recordingId: string) => void;
  autoplayBlocked?: boolean;
  sketchPool?: readonly DevotionalSketchAsset[];
  projectorWindowActive?: boolean;
  onOpenProjectorWindow?: () => void;
  explicitNextEntry?: BhajanIndexEntry | null;
  onQueueNextEntry?: (entry: BhajanIndexEntry) => void;
  onClearQueuedNext?: () => void;
  onProjectEntryNow?: (entry: BhajanIndexEntry) => void;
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
  playbackProgress,
  onTogglePlayPause,
  onSeek,
  onToggleMute,
  onPlaySlideEntry,
  followStream = false,
  sessionMode = false,
  impromptuMode = false,
  slidesOnly = false,
  alternates = [],
  onActiveSlotChange,
  onShareDeck,
  activeStreamEntry = null,
  upcomingStreamEntries = [],
  streamPositionLabel = null,
  onPrevTrack,
  onNextTrack,
  activeStreamRecordingId = null,
  streamMediaMode = 'audio',
  onSelectRecording,
  autoplayBlocked = false,
  sketchPool,
  projectorWindowActive = false,
  onOpenProjectorWindow,
  explicitNextEntry = null,
  onQueueNextEntry,
  onClearQueuedNext,
  onProjectEntryNow,
  initialDualScript,
  initialAspectRatio,
  initialShowMeaning,
  initialThemeId = null,
  initialTemplateId = null,
  initialOccasionPackId = null,
}: SlideshowOverlayProps) {
  const effectiveTogglePlay = slidesOnly ? undefined : onTogglePlayPause;
  const effectiveSeek = slidesOnly ? undefined : onSeek;
  const effectiveToggleMute = slidesOnly ? undefined : onToggleMute;
  const effectivePlaySlideEntry = slidesOnly ? undefined : onPlaySlideEntry;
  const effectiveSelectRecording = slidesOnly ? undefined : onSelectRecording;
  const effectiveIsPlaying = slidesOnly ? false : isPlaying;
  const effectiveAutoplayBlocked = slidesOnly ? false : autoplayBlocked;

  const containerRef = useRef<HTMLDivElement>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const lastBroadcastPayloadRef = useRef<SlideshowBroadcastPayload | null>(null);
  const quickInsertInputRef = useRef<HTMLInputElement>(null);
  const impromptuInputRef = useRef<HTMLInputElement>(null);

  const [deckItems, setDeckItems] = useState<SetlistItem[]>(() => [...items]);
  const [overrideThemeId, setOverrideThemeId] = useState<DevotionalThemeId | null>(
    initialThemeId ?? null,
  );
  const [overrideOccasionPackId, setOverrideOccasionPackId] = useState<string | null>(() => {
    if (initialOccasionPackId) return initialOccasionPackId;
    if (impromptuMode && !initialTemplateId) return autoPickOccasionPack().id;
    return null;
  });
  const [quickQueueSinger, setQuickQueueSinger] = useState('');
  const [quickQueueKey, setQuickQueueKey] = useState('');
  const [slideIndex, setSlideIndex] = useState(0);
  const [slidePartIdx, setSlidePartIdx] = useState(0);
  const [scriptIdx, setScriptIdx] = useState(0);
  const [dualScript, setDualScript] = useState(false);
  const [showMeaning, setShowMeaning] = useState(showMeaningDefault);
  const [meaningModalOpen, setMeaningModalOpen] = useState(false);
  const [fontOffset, setFontOffset] = useState(0);
  const [blackout, setBlackout] = useState(false);
  const [mobileControlsOpen, setMobileControlsOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [versionsModalOpen, setVersionsModalOpen] = useState(false);
  const [lineupDrawerOpen, setLineupDrawerOpen] = useState(false);
  const [quickInsertQuery, setQuickInsertQuery] = useState('');
  const [explicitDeckNextIds, setExplicitDeckNextIds] = useState<string[]>([]);
  const [cachedCount, setCachedCount] = useState(0);
  const [viewport, setViewport] = useState({ width: 1280, height: 800 });
  const [aspectRatio, setAspectRatio] = useState<ProjectorAspectRatio>('auto');
  const [scrubSec, setScrubSec] = useState<number | null>(null);
  const scrubSecRef = useRef<number | null>(null);
  const isSeekingPointerRef = useRef(false);
  const effectiveSketchPool = useMemo(() => {
    if (sketchPool && sketchPool.length > 0) return sketchPool;
    return Array.isArray(BUILTIN_DEVOTIONAL_SKETCHES) ? BUILTIN_DEVOTIONAL_SKETCHES : [];
  }, [sketchPool]);
  const [projectorSketch, setProjectorSketch] = useState<DevotionalSketchAsset>(() =>
    effectiveSketchPool.length > 0 && typeof pickRandomSketchAsset === 'function'
      ? pickRandomSketchAsset(effectiveSketchPool)
      : {
          id: '01-krishna-idol',
          label: 'Krishna Idol',
          lightUrl: '/images/sketch/mask-01-krishna-idol.png',
          darkUrl: '/images/sketch/mask-dark-01-krishna-idol.png',
          source: 'builtin',
        },
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const saved = window.localStorage.getItem(PROJECTOR_RATIO_STORAGE_KEY);
      if (saved === 'auto' || saved === '16:9' || saved === '6:4') {
        setAspectRatio(saved);
      }
    } catch {
      // Ignore storage read errors
    }
  }, []);

  const handleAspectRatioChange = useCallback((nextRatio: ProjectorAspectRatio) => {
    setAspectRatio(nextRatio);
    setFontOffset(0);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(PROJECTOR_RATIO_STORAGE_KEY, nextRatio);
      } catch {
        // Ignore storage write errors
      }
    }
  }, []);

  useEffect(() => {
    setDeckItems([...items]);
  }, [items]);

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
    setOverrideThemeId(initialThemeId ?? null);
    setOverrideOccasionPackId(() => {
      if (initialOccasionPackId) return initialOccasionPackId;
      if (impromptuMode && !initialTemplateId) return autoPickOccasionPack().id;
      return null;
    });
    const bounded = Math.max(0, Math.min(items.length - 1, initialIndex));
    setSlideIndex(bounded);
    setSlidePartIdx(0);
    setShowMeaning(initialShowMeaning ?? showMeaningDefault);
    setMeaningModalOpen(false);
    setBlackout(false);
    setMobileControlsOpen(false);
    setLineupDrawerOpen(false);
    setQuickInsertQuery('');
    setQuickQueueSinger('');
    setQuickQueueKey('');
    setFontOffset(0);
  }, [impromptuMode, initialIndex, initialOccasionPackId, initialShowMeaning, initialTemplateId, initialThemeId, items.length, open, showMeaningDefault]);

  // Restore shared-link viewer state (dual script + aspect ratio) without overwriting the
  // recipient's saved aspect-ratio preference in localStorage.
  useEffect(() => {
    if (!open) return;
    if (typeof initialDualScript === 'boolean') {
      setDualScript(initialDualScript);
    }
    if (initialAspectRatio) {
      setAspectRatio(initialAspectRatio);
    }
  }, [initialAspectRatio, initialDualScript, open]);

  const stageRef = useRef<HTMLElement | null>(null);
  const [stageBox, setStageBox] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    if (!open || typeof window === 'undefined') {
      setStageBox(null);
      return;
    }
    const updateSize = () => {
      const w = Math.round(window.visualViewport?.width || window.innerWidth);
      const h = Math.round(window.visualViewport?.height || window.innerHeight);
      setViewport({ width: w, height: h });
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    window.addEventListener('orientationchange', updateSize);
    window.visualViewport?.addEventListener('resize', updateSize);
    return () => {
      window.removeEventListener('resize', updateSize);
      window.removeEventListener('orientationchange', updateSize);
      window.visualViewport?.removeEventListener('resize', updateSize);
    };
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
    if (deckItems.length === 0) return '';
    // Sliding-window hydration (`current - 2 .. current + 6`, prioritized with current first)
    // so large 200-slide decks never burst-fetch all bhajans simultaneously.
    const clampedIdx = Math.max(0, Math.min(deckItems.length - 1, slideIndex));
    const start = Math.max(0, clampedIdx - 2);
    const end = Math.min(deckItems.length - 1, clampedIdx + 6);
    const orderedIds: string[] = [];
    const seen = new Set<string>();
    const pushIfReal = (id?: string) => {
      if (!id || id.startsWith('custom:') || seen.has(id)) return;
      seen.add(id);
      orderedIds.push(id);
    };
    pushIfReal(deckItems[clampedIdx]?.bhajanId);
    for (let i = clampedIdx + 1; i <= end; i += 1) {
      pushIfReal(deckItems[i]?.bhajanId);
    }
    for (let i = clampedIdx - 1; i >= start; i -= 1) {
      pushIfReal(deckItems[i]?.bhajanId);
    }
    return orderedIds.join('|');
  }, [activeStreamEntry?.id, deckItems, followStream, slideIndex, upcomingStreamEntries]);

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

  const safeIdx = deckItems.length > 0 ? Math.max(0, Math.min(deckItems.length - 1, slideIndex)) : 0;
  const activeItem = !followStream ? deckItems[safeIdx] ?? null : null;
  const liveEntry = followStream
    ? activeStreamEntry
    : activeItem
      ? entryMap.get(activeItem.bhajanId) ?? null
      : null;
  const liveBhajanId = followStream ? activeStreamEntry?.id ?? null : activeItem?.bhajanId ?? null;
  const liveDetail =
    liveBhajanId && !liveBhajanId.startsWith('custom:') ? bhajanCache[liveBhajanId] ?? null : null;

  useEffect(() => {
    if (!open) return;
    setProjectorSketch((prev) => pickRandomSketchAsset(effectiveSketchPool, prev.id));
  }, [effectiveSketchPool, liveBhajanId, open]);

  // Keep non-stream explicit decks aligned when audio auto-advances to another song in the deck
  useEffect(() => {
    if (!open || followStream || sessionMode || !activeStreamEntry?.id || deckItems.length <= 1) return;
    const matchedIdx = deckItems.findIndex((item) => item.bhajanId === activeStreamEntry.id);
    if (matchedIdx >= 0 && matchedIdx !== safeIdx) {
      setSlideIndex(matchedIdx);
    }
  }, [activeStreamEntry?.id, deckItems, followStream, open, safeIdx, sessionMode]);

  useEffect(() => {
    if (!open || !sessionMode || !onActiveSlotChange) return;
    onActiveSlotChange(activeItem?.slotId ?? null);
  }, [activeItem?.slotId, onActiveSlotChange, open, sessionMode]);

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

  const nextCue: SlideshowNextCue | null = useMemo(() => {
    if (followStream) {
      const nextEntry = upcomingStreamEntries[0];
      if (!nextEntry) return null;
      return { title: nextEntry.title };
    }
    if (activeItem && activeItem.nextCueOverride !== undefined) {
      return activeItem.nextCueOverride ?? null;
    }
    if (safeIdx + 1 >= deckItems.length) return null;
    const nextItem = deckItems[safeIdx + 1];
    const nextEntry = entryMap.get(nextItem.bhajanId);
    const nextDetail =
      !nextItem.bhajanId.startsWith('custom:') && !nextItem.bhajanId.startsWith('session:')
        ? bhajanCache[nextItem.bhajanId]
        : undefined;
    const title = nextDetail?.title || nextEntry?.title || nextItem.titleFallback || '';
    if (!title) return null;
    const rawPitch =
      nextItem.customPitch ||
      (nextItem.voice === 'ladies'
        ? nextDetail?.ladiesPitch?.raw || nextEntry?.ladiesPitchRaw
        : nextItem.voice === 'gents'
          ? nextDetail?.gentsPitch?.raw || nextEntry?.gentsPitchRaw
          : undefined);
    return {
      title,
      ...(nextItem.singerLabel ? { singerLabel: nextItem.singerLabel } : {}),
      ...(rawPitch ? { customPitch: formatDualPitchLabel(rawPitch) || rawPitch } : {}),
      ...(nextItem.voice ? { voice: nextItem.voice } : {}),
    };
  }, [activeItem, bhajanCache, deckItems, entryMap, followStream, safeIdx, upcomingStreamEntries]);

  const nextTitle = nextCue?.title ?? null;
  const nextCueText = formatSlideshowNextCueText(nextCue, nextTitle);

  const nextDeckItem = !followStream && safeIdx + 1 < deckItems.length ? deckItems[safeIdx + 1] : null;
  const nextDeckKey = nextDeckItem ? nextDeckItem.slotId || nextDeckItem.bhajanId : '';
  const explicitNextDeckKey =
    !followStream && nextDeckKey && explicitDeckNextIds.includes(nextDeckKey);
  const hasExplicitNext = followStream
    ? Boolean(explicitNextEntry)
    : Boolean(
        nextCue &&
          (activeItem?.nextCueOverride !== undefined
            ? Boolean(activeItem.nextCueOverride)
            : sessionMode || explicitNextDeckKey || slidesOnly || impromptuMode),
      );
  const broadcastNextCue: SlideshowNextCue | null = followStream
    ? explicitNextEntry
      ? { title: explicitNextEntry.title }
      : null
    : hasExplicitNext
      ? nextCue
      : null;
  const broadcastNextTitle = broadcastNextCue?.title ?? null;
  const footerNextHint = hasExplicitNext
    ? formatSlideshowNextCueText(broadcastNextCue, broadcastNextTitle)
    : projectorWindowActive
      ? null
      : nextCueText;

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
  const canDualScript = hasDistinctSecondaryScript(lyricsSets, safeScriptIdx, activeScriptPrefKey);
  const secondaryScriptIdx =
    dualScript && canDualScript
      ? resolveSecondaryScriptIndex(lyricsSets, safeScriptIdx, activeScriptPrefKey)
      : null;
  const secondarySet =
    secondaryScriptIdx !== null ? lyricsSets[secondaryScriptIdx] ?? null : null;
  const scriptFallbackNotice = getPreferredScriptFallbackNotice(lyricsSets, activeScriptPrefKey);

  const buildShareView = (): ProjectorShareViewState => {
    // If the preferred script is unavailable on this slide, keep sharing the preference
    // (so other slides in a playlist still open in it); otherwise share the visible script.
    const visibleScript = primarySet?.script ?? null;
    const script =
      scriptFallbackNotice && activeScriptPrefKey && activeScriptPrefKey !== 'auto'
        ? activeScriptPrefKey
        : visibleScript;
    return {
      script,
      dualScript: Boolean(dualScript && secondarySet),
      aspectRatio,
      showMeaning,
      slideIndex: followStream ? 0 : safeIdx,
    };
  };

  const { isCompactMobile, isForcedLandscape, effectiveWidth, effectiveHeight } = useMemo(
    () => resolveMobileProjectorViewport(viewport.width, viewport.height),
    [viewport.height, viewport.width],
  );

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const cs = window.getComputedStyle(el);
      const padL = parseFloat(cs.paddingLeft) || 0;
      const padR = parseFloat(cs.paddingRight) || 0;
      const padT = parseFloat(cs.paddingTop) || 0;
      const padB = parseFloat(cs.paddingBottom) || 0;
      const w = Math.round(el.clientWidth - padL - padR);
      const h = Math.round(el.clientHeight - padT - padB);
      if (w <= 0 || h <= 0) return;
      setStageBox((prev) =>
        prev && Math.abs(prev.width - w) < 2 && Math.abs(prev.height - h) < 2
          ? prev
          : { width: w, height: h },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, isCompactMobile, dualScript, slideKey]);

  // Best-effort OS landscape orientation lock when fullscreened on mobile
  useEffect(() => {
    if (!open || !isCompactMobile || typeof screen === 'undefined') return;
    const orient = screen.orientation as
      | (ScreenOrientation & { lock?: (o: string) => Promise<void>; unlock?: () => void })
      | undefined;
    if (!orient) return;
    if (isFullscreen && typeof orient.lock === 'function') {
      void orient.lock('landscape').catch(() => {});
    }
    return () => {
      if (typeof orient.unlock === 'function') {
        try {
          orient.unlock();
        } catch {
          // Ignore unsupported unlock
        }
      }
    };
  }, [isCompactMobile, isFullscreen, open]);

  const resolvedDeckTitle = streamPositionLabel || deckTitle;
  const activePack: OccasionThemePack | null = useMemo(
    () => getOccasionPackById(overrideOccasionPackId),
    [overrideOccasionPackId],
  );
  const activeTemplate = useMemo(
    () => (activePack ? null : getSlideTemplateById(initialTemplateId)),
    [activePack, initialTemplateId],
  );
  const activeSafeInset = useMemo(
    () => getSlideSafeInset(activePack, activeTemplate),
    [activePack, activeTemplate],
  );

  const resolvedSlideRole: SessionSlideRole = slide?.slideRole ?? 'bhajan';
  const resolvedSwamiSide: 'left' | 'right' =
    slide?.swamiSide ?? (impromptuMode && safeIdx % 2 === 1 ? 'left' : 'right');
  const resolvedSwamiFrameShape: SwamiPortraitFrameShape =
    slide?.swamiFrameShape ?? resolveSwamiFrameShape(safeIdx, 'auto-variety');
  const resolvedBhajanNumber: number | null =
    typeof slide?.bhajanNumber === 'number'
      ? slide.bhajanNumber
      : resolvedSlideRole === 'bhajan' && (Boolean(activePack) || impromptuMode) && !followStream
        ? safeIdx + 1
        : null;
  const resolvedPackBgUrl: string | null = useMemo(() => {
    if (!activePack) return null;
    if (resolvedSlideRole === 'title' || resolvedSlideRole === 'first_nations') {
      return activePack.coverBgUrl;
    }
    if (resolvedSlideRole === 'opening_prayer' || resolvedSlideRole === 'closing_prayer') {
      return activePack.prayerBgUrl;
    }
    return activePack.bhajanBgUrl;
  }, [activePack, resolvedSlideRole]);

  const slideCustomImageUrl = useMemo(() => {
    if (
      typeof slide?.customImageDataUrl === 'string' &&
      slide.customImageDataUrl.startsWith('data:image/')
    ) {
      return slide.customImageDataUrl;
    }
    if (slide?.sketchId === 'auto-deity') {
      return pickDefaultDeityMedallion(slide.deity, slide.title).imageUrl;
    }
    if (slide?.sketchId && slide.sketchId.startsWith('medallion-')) {
      return DEITY_MEDALLION_ASSETS.find((m) => m.id === slide.sketchId)?.imageUrl ?? null;
    }
    return null;
  }, [slide?.customImageDataUrl, slide?.deity, slide?.sketchId, slide?.title]);

  const resolvedSwamiPortraitUrl = useMemo(() => {
    if (slideCustomImageUrl) return null;
    if (slide?.swamiPortraitUrl) return slide.swamiPortraitUrl;
    if (slide?.swamiPortraitUrl === null || slide?.sketchId === 'none') return null;
    if (activePack || impromptuMode) {
      return (
        pickSwamiPortraitForSlide(safeIdx, 'auto-cycle', resolvedSwamiSide)?.imageUrl ?? null
      );
    }
    return null;
  }, [
    activePack,
    impromptuMode,
    resolvedSwamiSide,
    safeIdx,
    slide?.sketchId,
    slide?.swamiPortraitUrl,
    slideCustomImageUrl,
  ]);

  const slideHideSketch =
    Boolean(slideCustomImageUrl) || Boolean(resolvedSwamiPortraitUrl) || slide?.sketchId === 'none';

  const isSessionCanvaMode = Boolean(
    activePack ||
      resolvedSwamiPortraitUrl ||
      (slide?.slideRole && slide.slideRole !== 'bhajan') ||
      typeof slide?.bhajanNumber === 'number',
  );

  const stageDims = useMemo(() => {
    const useMeasuredStage =
      !isCompactMobile && stageBox && stageBox.width >= 300 && stageBox.height >= 200;
    const vwArg = useMeasuredStage
      ? stageBox.width + (stageBox.width < 724 ? 16 : 36)
      : effectiveWidth;
    const vhArg = useMeasuredStage ? stageBox.height : effectiveHeight;
    const chromeArg = useMeasuredStage ? 0 : isCompactMobile ? 48 : 210;
    return resolveProjectorStageDimensions({
      viewportWidth: vwArg,
      viewportHeight: vhArg,
      aspectRatio,
      chromeHeightPx: chromeArg,
      hasMeaning: Boolean(showMeaning && slide?.meaning),
      dualScript: Boolean(dualScript && secondarySet),
      lines: primarySet?.lines,
      safeInset: activePack || activeTemplate ? activeSafeInset : null,
      hasNextChip: Boolean(
        isSessionCanvaMode && hasExplicitNext && (broadcastNextCue || broadcastNextTitle),
      ),
      hasEtiquetteBanner: Boolean(slide?.etiquetteBannerText),
      slideRole: resolvedSlideRole,
      showOmCenterpiece: Boolean(slide?.showOmCenterpiece),
      hasArtwork: Boolean(resolvedSwamiPortraitUrl || !slideHideSketch),
    });
  }, [
    activePack,
    activeSafeInset,
    activeTemplate,
    aspectRatio,
    broadcastNextCue,
    broadcastNextTitle,
    dualScript,
    effectiveHeight,
    effectiveWidth,
    hasExplicitNext,
    isCompactMobile,
    isSessionCanvaMode,
    primarySet?.lines,
    resolvedSlideRole,
    resolvedSwamiPortraitUrl,
    secondarySet,
    showMeaning,
    slide?.etiquetteBannerText,
    slide?.meaning,
    slide?.showOmCenterpiece,
    slideHideSketch,
    stageBox,
  ]);

  const lyricsPlan = useMemo(
    () =>
      resolveProjectorLyricsPlan({
        primaryLines: primarySet?.lines ?? [],
        secondaryLines: dualScript && secondarySet ? secondarySet.lines : null,
        dualScript: Boolean(dualScript && secondarySet),
        stageWidthPx: stageDims.lyricsWidthPx,
        stageHeightPx: stageDims.lyricsHeightPx,
        viewportWidth: effectiveWidth,
        viewportHeight: effectiveHeight,
      }),
    [
      dualScript,
      effectiveHeight,
      effectiveWidth,
      primarySet?.lines,
      secondarySet,
      stageDims.lyricsHeightPx,
      stageDims.lyricsWidthPx,
    ],
  );
  const totalParts = Math.max(1, lyricsPlan.pages.length);
  const safePartIdx = Math.max(0, Math.min(totalParts - 1, slidePartIdx));
  const activePage = lyricsPlan.pages[safePartIdx] ?? lyricsPlan.pages[0] ?? null;
  const fontSizePx = Math.max(16, Math.min(64, lyricsPlan.fontSizePx + fontOffset));
  const nonEmptyPrayerCount = (primarySet?.lines ?? []).filter((l) => l.trim().length > 0).length;
  const prayerFontSizePx =
    slide?.showOmCenterpiece && nonEmptyPrayerCount <= 4
      ? Math.max(28, Math.min(46, fontSizePx))
      : Math.max(18, Math.min(46, fontSizePx));

  useEffect(() => {
    setSlidePartIdx(0);
  }, [aspectRatio, dualScript, liveBhajanId, open, safeScriptIdx]);

  useEffect(() => {
    if (!open || !showMeaning) {
      setMeaningModalOpen(false);
    }
  }, [liveBhajanId, open, showMeaning]);

  const meaningBlurb = useMemo(
    () => truncateProjectorMeaning(slide?.meaning, isCompactMobile ? 95 : 150),
    [isCompactMobile, slide?.meaning],
  );

  const primaryRomanLines = useMemo(
    () => extractSyncRomanLines(slide?.lyricsSets),
    [slide?.lyricsSets],
  );
  const currentLyricsHash = useMemo(
    () => (primaryRomanLines.length > 0 ? computeLyricsSyncHash(primaryRomanLines) : ''),
    [primaryRomanLines],
  );
  const activeSyncRecKey =
    playbackProgress?.recordingKey ??
    deriveRecordingKey(slideMediaPick.recording, {
      isPracticeTrack: Boolean(playbackProgress?.isPracticeTrack),
      practiceAudioRecordingId: liveDetail?.practiceAudioRecordingId,
    });
  const syncEligiblePlayback = Boolean(
    open &&
      !slidesOnly &&
      isLiveStreamSlide &&
      liveBhajanId &&
      playbackProgress &&
      (!playbackProgress.bhajanId || playbackProgress.bhajanId === liveBhajanId) &&
      (playbackProgress.mediaKind === 'audio' || playbackProgress.mediaKind === 'youtube') &&
      !activeItem?.customLyrics?.length,
  );

  const [syncTimeline, setSyncTimeline] = useState<LyricSyncTimeline | null>(null);
  useEffect(() => {
    if (!syncEligiblePlayback || !liveBhajanId || !activeSyncRecKey || !currentLyricsHash) {
      setSyncTimeline(null);
      return;
    }
    const cacheKey = `${liveBhajanId}:${activeSyncRecKey}:${currentLyricsHash}`;
    const cached = lyricSyncCache.get(cacheKey);
    if (cached) {
      if (cached.timeline !== null || (cached.failedAt && Date.now() - cached.failedAt < SYNC_FAILURE_RETRY_MS)) {
        setSyncTimeline(cached.timeline);
        return;
      }
    }

    let cancelled = false;
    const legacyUrl =
      liveDetail?.lyricSyncUrl?.trim() ||
      (liveDetail?.hasLyricSync ? `${CDN_BASE}/sync/${encodeURIComponent(liveBhajanId)}.json` : '');

    void (async () => {
      // 1. Prefer v3 content-addressed immutable bundle from R2 manifest
      const manifest = await loadSyncV3Manifest();
      const v3Entry = manifest?.entries?.[liveBhajanId]?.[activeSyncRecKey];
      if (v3Entry && v3Entry.h === currentLyricsHash) {
        try {
          const res = await fetch(
            buildLyricSyncV3Url(CDN_BASE, liveBhajanId, activeSyncRecKey, v3Entry.h),
          );
          if (res.ok) {
            const data = (await res.json()) as LyricSyncTimeline | null;
            const valid = data && Array.isArray(data.lines) && data.lines.length > 0 ? data : null;
            setBoundedSyncCache(cacheKey, { timeline: valid });
            if (!cancelled) setSyncTimeline(valid);
            return;
          }
          if (res.status >= 500) {
            setBoundedSyncCache(cacheKey, { timeline: null, failedAt: Date.now() });
            if (!cancelled) setSyncTimeline(null);
            return;
          }
        } catch {
          setBoundedSyncCache(cacheKey, { timeline: null, failedAt: Date.now() });
          if (!cancelled) setSyncTimeline(null);
          return;
        }
      }

      // 2. Rollout bridge: legacy single-recording `sync/{bhajanId}.json` for direct non-practice audio
      if (
        legacyUrl &&
        playbackProgress?.mediaKind === 'audio' &&
        !playbackProgress.isPracticeTrack
      ) {
        try {
          const res = await fetch(legacyUrl);
          if (res.ok) {
            const legacy = (await res.json()) as LyricSyncTimeline | null;
            const recMatch =
              !legacy?.recordingId ||
              deriveRecordingKey({ id: legacy.recordingId }) === activeSyncRecKey;
            const durMatch = isSyncTimelineCompatibleWithAudio(
              legacy,
              playbackProgress.durationSec > 0 ? playbackProgress.durationSec : undefined,
            );
            const valid =
              legacy && recMatch && durMatch && Array.isArray(legacy.lines) && legacy.lines.length > 0
                ? { ...legacy, lineCount: legacy.lineCount ?? primaryRomanLines.length }
                : null;
            setBoundedSyncCache(cacheKey, { timeline: valid });
            if (!cancelled) setSyncTimeline(valid);
            return;
          }
        } catch {
          setBoundedSyncCache(cacheKey, { timeline: null, failedAt: Date.now() });
          if (!cancelled) setSyncTimeline(null);
          return;
        }
      }

      setBoundedSyncCache(cacheKey, { timeline: null });
      if (!cancelled) setSyncTimeline(null);
    })();

    return () => {
      cancelled = true;
    };
  }, [
    activeSyncRecKey,
    currentLyricsHash,
    liveBhajanId,
    liveDetail?.hasLyricSync,
    liveDetail?.lyricSyncUrl,
    playbackProgress?.durationSec,
    playbackProgress?.isPracticeTrack,
    playbackProgress?.mediaKind,
    primaryRomanLines.length,
    syncEligiblePlayback,
  ]);

  const activeSyncLineMatch = useMemo(() => {
    if (!syncEligiblePlayback || !syncTimeline || !playbackProgress) {
      return { lineIdx: -1, isRefrainReturn: false };
    }
    const lineIdx = findActiveSyncLineIndex(
      syncTimeline,
      playbackProgress.currentSec,
      playbackProgress.durationSec > 0 ? playbackProgress.durationSec : undefined,
    );
    if (lineIdx < 0) {
      return { lineIdx: -1, isRefrainReturn: false };
    }
    const sec = playbackProgress.currentSec;
    const span = syncTimeline.lines.find(
      (row) => row.lineIdx === lineIdx && sec + 0.08 >= row.startSec && sec < row.endSec,
    );
    return { lineIdx, isRefrainReturn: Boolean(span?.isRefrainReturn) };
  }, [playbackProgress, syncEligiblePlayback, syncTimeline]);
  const activeSyncLineIndex = activeSyncLineMatch.lineIdx;

  const syncHighlightPrimary = useMemo(
    () =>
      Boolean(
        primarySet &&
          canHighlightColumnForTimeline(
            primarySet.lines,
            primarySet.script,
            primaryRomanLines,
            syncTimeline,
          ),
      ),
    [primaryRomanLines, primarySet, syncTimeline],
  );
  const syncHighlightSecondary = useMemo(
    () =>
      Boolean(
        secondarySet &&
          canHighlightColumnForTimeline(
            secondarySet.lines,
            secondarySet.script,
            primaryRomanLines,
            syncTimeline,
          ),
      ),
    [primaryRomanLines, secondarySet, syncTimeline],
  );

  const prevSyncLineIdxRef = useRef(-1);
  useEffect(() => {
    const prev = prevSyncLineIdxRef.current;
    prevSyncLineIdxRef.current = activeSyncLineIndex;
    if (slidesOnly || activeSyncLineIndex < 0 || totalParts <= 1) return;
    if (activeSyncLineIndex === prev) return;
    const targetPart = resolveProjectorPartForSyncLine(lyricsPlan.pages, activeSyncLineIndex);
    if (targetPart < 0 || targetPart >= totalParts) return;
    // Skip whipping back to Part 1 for short refrain-return cues when user is reading Part 2+
    if (activeSyncLineMatch.isRefrainReturn && prev > 0) return;
    setSlidePartIdx(targetPart);
  }, [activeSyncLineIndex, activeSyncLineMatch.isRefrainReturn, lyricsPlan.pages, slidesOnly, totalParts]);

  const sessionLayout = useMemo(
    () =>
      resolveSessionSlideLayout({
        stageWidthPx: stageDims.frameWidthPx || effectiveWidth,
        stageHeightPx: stageDims.frameHeightPx || effectiveHeight,
        hasSwamiCutout: Boolean(resolvedSwamiPortraitUrl),
        swamiSide: resolvedSwamiSide,
        hasNextChip: Boolean(hasExplicitNext && isSessionCanvaMode),
        hasEtiquetteBanner: Boolean(slide?.etiquetteBannerText),
        hasMeaning: Boolean(showMeaning && slide?.meaning),
        dualScript: Boolean(dualScript && secondarySet),
        lineCount: primarySet?.lines.filter((l) => l.trim().length > 0).length || 6,
        maxLineChars: (primarySet?.lines ?? []).reduce((m, l) => Math.max(m, l.length), 32),
        safeInset: activePack || activeTemplate ? activeSafeInset : null,
      }),
    [
      activePack,
      activeSafeInset,
      activeTemplate,
      dualScript,
      effectiveHeight,
      effectiveWidth,
      hasExplicitNext,
      isSessionCanvaMode,
      primarySet?.lines,
      resolvedSwamiPortraitUrl,
      resolvedSwamiSide,
      secondarySet,
      showMeaning,
      slide?.etiquetteBannerText,
      slide?.meaning,
      stageDims.frameHeightPx,
      stageDims.frameWidthPx,
    ],
  );

  const activeSlideSketch = useMemo(() => {
    if (!slide?.sketchId || slide.sketchId === 'none' || slide.sketchId === 'auto') {
      return projectorSketch;
    }
    const found =
      effectiveSketchPool.find((s) => s.id === slide.sketchId) ||
      BUILTIN_DEVOTIONAL_SKETCHES.find((s) => s.id === slide.sketchId);
    return found ?? projectorSketch;
  }, [effectiveSketchPool, projectorSketch, slide?.sketchId]);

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
            totalSlides: followStream ? 1 : deckItems.length,
            slide: null,
            nextTitle: null,
            nextCue: null,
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
      overrideThemeId ||
      (typeof document !== 'undefined' ? document.documentElement.dataset.theme || undefined : undefined);
    const payload = {
      type: 'STATE',
      deckTitle: resolvedDeckTitle,
      slideIndex: safeIdx,
      totalSlides: followStream ? 1 : deckItems.length,
      slide: slide ?? null,
      nextTitle: broadcastNextTitle,
      nextCue: broadcastNextCue,
      showNextCue: hasExplicitNext,
      activeScriptIdx: safeScriptIdx,
      dualScript,
      secondScriptIdx: secondaryScriptIdx,
      showMeaning,
      fontSizePx,
      blackout: blackout || !slide,
      isPlaying: effectiveIsPlaying,
      preferredPitchVoice,
      themeId,
      templateId: activeTemplate?.id ?? null,
      occasionPackId: activePack?.id ?? null,
      sketchId: activeSlideSketch.id,
      sketchLightUrl: activeSlideSketch.lightUrl,
      sketchDarkUrl: activeSlideSketch.darkUrl,
      hideSketch: slideHideSketch,
      customImageUrl: slideCustomImageUrl,
      slidesOnly,
      aspectRatio,
      slidePartIndex: safePartIdx,
      meaningExpanded: meaningModalOpen,
      activeSyncLineIndex: activeSyncLineIndex >= 0 ? activeSyncLineIndex : null,
      syncHighlightPrimary,
      syncHighlightSecondary,
      slideRole: resolvedSlideRole,
      bhajanNumber: resolvedBhajanNumber,
      swamiPortraitUrl: resolvedSwamiPortraitUrl,
      swamiSide: resolvedSwamiSide,
      swamiFrameShape: resolvedSwamiFrameShape,
      etiquetteBannerText: slide?.etiquetteBannerText ?? null,
    } satisfies SlideshowBroadcastPayload;
    lastBroadcastPayloadRef.current = payload;
    try {
      channelRef.current.postMessage(payload);
    } catch {
      // ignore
    }
  }, [
    activePack?.id,
    activeSlideSketch,
    activeSyncLineIndex,
    activeTemplate?.id,
    aspectRatio,
    blackout,
    broadcastNextCue,
    broadcastNextTitle,
    deckItems.length,
    dualScript,
    effectiveIsPlaying,
    followStream,
    fontSizePx,
    hasExplicitNext,
    meaningModalOpen,
    open,
    overrideThemeId,
    preferredPitchVoice,
    resolvedBhajanNumber,
    resolvedDeckTitle,
    resolvedSlideRole,
    resolvedSwamiFrameShape,
    resolvedSwamiPortraitUrl,
    resolvedSwamiSide,
    safeIdx,
    safePartIdx,
    safeScriptIdx,
    secondaryScriptIdx,
    showMeaning,
    slide,
    slideCustomImageUrl,
    slideHideSketch,
    slidesOnly,
    syncHighlightPrimary,
    syncHighlightSecondary,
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
      if (deckItems.length <= 1) return;
      const wrapped = ((nextIdx % deckItems.length) + deckItems.length) % deckItems.length;
      setSlideIndex(wrapped);
      const targetItem = deckItems[wrapped];
      const targetEntry = targetItem ? entryMap.get(targetItem.bhajanId) : undefined;
      if (!sessionMode && !projectorWindowActive && targetEntry && onPlaySlideEntry) {
        onPlaySlideEntry(targetEntry);
      }
    },
    [deckItems, entryMap, onPlaySlideEntry, projectorWindowActive, sessionMode],
  );

  useEffect(() => {
    if (lineupDrawerOpen) {
      const timer = window.setTimeout(() => {
        quickInsertInputRef.current?.focus();
      }, 40);
      return () => window.clearTimeout(timer);
    }
    if (open && impromptuMode && !slide) {
      const timer = window.setTimeout(() => {
        impromptuInputRef.current?.focus();
      }, 60);
      return () => window.clearTimeout(timer);
    }
  }, [impromptuMode, lineupDrawerOpen, open, slide]);

  const insertNextInDeck = useCallback(
    (newItem: SetlistItem, jumpImmediately = false) => {
      setDeckItems((prev) => {
        if (prev.length === 0) {
          const initialEnriched: SetlistItem = {
            ...newItem,
            bhajanNumber: newItem.bhajanNumber ?? 1,
            swamiSide: newItem.swamiSide ?? 'right',
            swamiFrameShape: newItem.swamiFrameShape ?? resolveSwamiFrameShape(0, 'auto-variety'),
            swamiPortraitUrl:
              newItem.swamiPortraitUrl ??
              pickSwamiPortraitForSlide(0, 'auto-cycle', 'right')?.imageUrl ??
              null,
          };
          setSlideIndex(0);
          return [initialEnriched];
        }
        const next = [...prev];
        const insertAt = Math.min(next.length, safeIdx + 1);
        const side: 'left' | 'right' = insertAt % 2 === 1 ? 'left' : 'right';
        const bhajanNum =
          newItem.bhajanNumber ??
          next.filter((x) => !x.slideRole || x.slideRole === 'bhajan').length + 1;
        const enriched: SetlistItem = {
          ...newItem,
          bhajanNumber: bhajanNum,
          swamiSide: newItem.swamiSide ?? side,
          swamiFrameShape:
            newItem.swamiFrameShape ?? resolveSwamiFrameShape(insertAt, 'auto-variety'),
          swamiPortraitUrl:
            newItem.swamiPortraitUrl ??
            pickSwamiPortraitForSlide(insertAt, 'auto-cycle', side)?.imageUrl ??
            null,
        };
        next.splice(insertAt, 0, enriched);
        // Clear any frozen nextCueOverride on the currently visible slide so live queue updates its Next chip!
        if (!jumpImmediately && next[safeIdx]?.nextCueOverride !== undefined) {
          const cur = { ...next[safeIdx] };
          delete cur.nextCueOverride;
          next[safeIdx] = cur;
        }
        if (jumpImmediately) {
          setSlideIndex(insertAt);
        }
        return next;
      });
      if (jumpImmediately) {
        setBlackout(false);
      }
      if (!newItem.bhajanId.startsWith('custom:') && !newItem.bhajanId.startsWith('session:')) {
        void ensureDetail(newItem.bhajanId);
      }
    },
    [ensureDetail, safeIdx],
  );

  const quickInsertResults = useMemo(() => {
    const q = quickInsertQuery.trim();
    if (!q) return [];
    return searchBhajanIndexEntries(catalogEntries, q, { limit: 8 }).results.map((r) => r.entry);
  }, [catalogEntries, quickInsertQuery]);

  const toggleFullscreen = useCallback(() => {
    if (typeof document === 'undefined') return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else if (containerRef.current?.requestFullscreen) {
      void containerRef.current.requestFullscreen().catch(() => {});
    }
  }, []);

  const openProjectorWindow = useCallback(() => {
    if (onOpenProjectorWindow) {
      onOpenProjectorWindow();
      return;
    }
    if (typeof window === 'undefined') return;
    window.open(
      '/slideshow/projector',
      'bhajami-projector',
      'noopener=no,width=1280,height=720',
    );
  }, [onOpenProjectorWindow]);

  const canStepDeck = followStream ? Boolean(onPrevTrack && onNextTrack) : deckItems.length > 1;
  const canStepSlides = canStepDeck || totalParts > 1;

  const handleStep = useCallback(
    (direction: -1 | 1) => {
      setMeaningModalOpen(false);
      if (direction > 0 && safePartIdx < totalParts - 1) {
        setSlidePartIdx(safePartIdx + 1);
        return;
      }
      if (direction < 0 && safePartIdx > 0) {
        setSlidePartIdx(safePartIdx - 1);
        return;
      }
      if (followStream) {
        if (direction < 0) onPrevTrack?.();
        else onNextTrack?.();
        return;
      }
      if (deckItems.length > 1) {
        goToSlide(safeIdx + direction);
      }
    },
    [
      deckItems.length,
      followStream,
      goToSlide,
      onNextTrack,
      onPrevTrack,
      safeIdx,
      safePartIdx,
      totalParts,
    ],
  );

  const renderCloseHandler = useCallback(() => {
    setMobileControlsOpen(false);
    onClose();
  }, [onClose]);

  // Projector keyboard navigation
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (event.key === 'Escape' && lineupDrawerOpen) {
        event.preventDefault();
        setLineupDrawerOpen(false);
        return;
      }
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (event.key === 'Escape') {
        event.preventDefault();
        if (meaningModalOpen) {
          setMeaningModalOpen(false);
          return;
        }
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => {});
        } else {
          renderCloseHandler();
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
          effectiveTogglePlay?.();
        }
      } else if (lower === 'p') {
        if (!slidesOnly) {
          event.preventDefault();
          effectiveTogglePlay?.();
        }
      } else if (lower === 'm') {
        if (!slidesOnly) {
          event.preventDefault();
          effectiveToggleMute?.();
        }
      } else if (lower === 'b') {
        event.preventDefault();
        setBlackout((v) => !v);
      } else if (lower === 's' && lyricsSets.length > 1) {
        event.preventDefault();
        setScriptIdx((idx) => (idx + 1) % lyricsSets.length);
      } else if (lower === 'd' && canDualScript) {
        event.preventDefault();
        setDualScript((v) => !v);
      } else if (lower === 'f') {
        event.preventDefault();
        toggleFullscreen();
      } else if (lower === 'q') {
        event.preventDefault();
        setLineupDrawerOpen((v) => !v);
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
    canDualScript,
    effectiveToggleMute,
    effectiveTogglePlay,
    handleStep,
    lineupDrawerOpen,
    lyricsSets.length,
    meaningModalOpen,
    open,
    renderCloseHandler,
    slidesOnly,
    toggleFullscreen,
  ]);

  useEffect(() => {
    scrubSecRef.current = null;
    isSeekingPointerRef.current = false;
    setScrubSec(null);
  }, [liveBhajanId, open, playbackProgress?.mediaKind]);

  if (!open || (!slide && !impromptuMode)) return null;

  const uniqueCount = followStream
    ? Math.max(1, watchedIdsKey ? watchedIdsKey.split('|').filter(Boolean).length : 1)
    : Math.max(1, new Set(deckItems.map((item) => item.bhajanId)).size);
  const allReady = !slide || (cachedCount >= uniqueCount && slide.loaded);
  const isDeck = followStream || deckItems.length > 1;
  const showLineupButton = !followStream && (deckItems.length > 1 || alternates.length > 0 || sessionMode);

  const renderMetaPills = () => {
    if (!slide) return null;
    if (slidesOnly) {
      return (
        <div className="slideshow-meta-row">
          {slide.beat && <span className="badge">Beat: {slide.beat}</span>}
          {slide.singerLabel && (
            <span className="badge badge-verified">Lead: {slide.singerLabel}</span>
          )}
          {slide.customPitch && (
            <span className="badge badge-verified">
              Key: {formatDualPitchLabel(slide.customPitch) || slide.customPitch}
            </span>
          )}
        </div>
      );
    }
    return (
    <div className="slideshow-meta-row">
      {slide.singerLabel && (
        <span className="badge badge-verified">Lead: {slide.singerLabel}</span>
      )}
      {slide.deity && <span className="badge">{slide.deity}</span>}
      {slide.ragaName && <span className="badge">Raga: {slide.ragaName}</span>}
      {slide.beat && <span className="badge">Beat: {slide.beat}</span>}
      {slide.tempo && <span className="badge">{slide.tempo}</span>}
      {slide.hasThirdSpeed && <span className="badge badge-pending">3rd Speed</span>}
      {slide.customPitch && (
        <span className="badge badge-verified">
          Pitch: {formatDualPitchLabel(slide.customPitch) || slide.customPitch}
        </span>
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
  };

  const renderArtworkMedallion = (sizeOverridePx?: number) => {
    if (slideHideSketch && !slideCustomImageUrl) {
      return null;
    }
    if (slideCustomImageUrl) {
      return (
        <div className="slideshow-artwork-pane">
          <div
            className="slideshow-artwork-medallion slideshow-artwork-medallion-static"
            style={
              sizeOverridePx
                ? ({ '--projector-art-size': `${sizeOverridePx}px` } as React.CSSProperties)
                : undefined
            }
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={slideCustomImageUrl}
              alt={slide?.title ? `${slide.title} artwork` : 'Slide artwork'}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                borderRadius: '14px',
              }}
            />
          </div>
        </div>
      );
    }
    return (
      <div className="slideshow-artwork-pane">
        <button
          type="button"
          className="slideshow-artwork-medallion"
          style={
            sizeOverridePx
              ? ({ '--projector-art-size': `${sizeOverridePx}px` } as React.CSSProperties)
              : undefined
          }
          onClick={() => setProjectorSketch((prev) => pickRandomSketchAsset(effectiveSketchPool, prev.id))}
          title="Click for another devotional picture"
          aria-label="Change devotional picture"
        >
          <span
            className="slideshow-artwork-portrait"
            style={
              {
                '--projector-sketch-light': `url("${activeSlideSketch.lightUrl}")`,
                '--projector-sketch-dark': `url("${activeSlideSketch.darkUrl}")`,
              } as React.CSSProperties
            }
            aria-hidden="true"
          />
        </button>
      </div>
    );
  };

  const renderLyricLines = (
    lines: readonly string[],
    keyPrefix: string,
    baseLineOffset = 0,
    columnEnabled = true,
  ) => {
    let nonEmptyCursor = baseLineOffset;
    return lines.map((line, i) => {
      if (line.trim().length === 0) {
        return <div key={`${keyPrefix}-gap-${i}`} className="slideshow-lyric-gap" aria-hidden="true" />;
      }
      const lineGlobalIdx = nonEmptyCursor++;
      const isSyncedActive =
        !slidesOnly && columnEnabled && activeSyncLineIndex >= 0 && activeSyncLineIndex === lineGlobalIdx;
      return (
        <div
          key={`${keyPrefix}-${i}-${line}`}
          className={`slideshow-lyric-line${isSyncedActive ? ' slideshow-lyric-line-synced' : ''}`}
        >
          {line}
        </div>
      );
    });
  };

  const renderLyricsBody = () => {
    if (!primarySet || primarySet.lines.length === 0 || !activePage) {
      return (
        <div className="slideshow-empty">
          {slide?.loaded ? 'Lyrics are not available for this bhajan yet.' : 'Loading bhajan lyrics…'}
        </div>
      );
    }

    const isDualLang = Boolean(dualScript && secondarySet && activePage.secondaryLines);
    const isAutoDualCol = !isDualLang && lyricsPlan.isAutoDualColumn && activePage.primaryColumns.length > 1;
    const pageOffsets = computeProjectorPageLineOffsets(lyricsPlan.pages);
    const activeOffsets = pageOffsets[safePartIdx] ?? {
      pageStartLineIdx: 0,
      columnStartLineIndices: [0],
      secondaryStartLineIdx: 0,
      pageNonEmptyCount: 0,
    };
    const gridClassName = [
      'slideshow-lyrics-grid',
      isDualLang ? 'slideshow-lyrics-dual' : '',
      isAutoDualCol ? 'slideshow-lyrics-auto-columns' : '',
    ]
      .filter(Boolean)
      .join(' ');

    return (
      <div className="slideshow-lyrics-inner">
        <div className={gridClassName} data-projector-layout={lyricsPlan.mode}>
          {isDualLang ? (
            <>
              <div className="slideshow-lyrics-col" style={{ fontSize: `${fontSizePx}px` }}>
                <div className="slideshow-col-label">{formatLyricsSetLabel(primarySet, 'full')}</div>
                {renderLyricLines(
                  activePage.primaryColumns[0] ?? [],
                  `p-${safePartIdx}`,
                  activeOffsets.pageStartLineIdx,
                  syncHighlightPrimary,
                )}
              </div>
              <div className="slideshow-lyrics-col" style={{ fontSize: `${fontSizePx}px` }}>
                <div className="slideshow-col-label">
                  {secondarySet ? formatLyricsSetLabel(secondarySet, 'full') : ''}
                </div>
                {renderLyricLines(
                  activePage.secondaryLines ?? [],
                  `s-${safePartIdx}`,
                  activeOffsets.secondaryStartLineIdx,
                  syncHighlightSecondary,
                )}
              </div>
            </>
          ) : (
            activePage.primaryColumns.map((colLines, colIdx) => (
              <div
                key={`col-${safePartIdx}-${colIdx}`}
                className={`slideshow-lyrics-col${colIdx > 0 ? ' slideshow-lyrics-col-continued' : ''}`}
                style={{ fontSize: `${fontSizePx}px` }}
              >
                {renderLyricLines(
                  colLines,
                  `c${colIdx}-${safePartIdx}`,
                  activeOffsets.columnStartLineIndices[colIdx] ?? activeOffsets.pageStartLineIdx,
                  syncHighlightPrimary,
                )}
              </div>
            ))
          )}
        </div>

        {totalParts > 1 && (
          <div className="slideshow-part-bar" role="group" aria-label="Lyric slide parts">
            <button
              type="button"
              className="btn btn-sm slideshow-part-btn"
              disabled={safePartIdx === 0}
              onClick={() => setSlidePartIdx((p) => Math.max(0, p - 1))}
            >
              ◀ Part {Math.max(1, safePartIdx)}
            </button>
            <span className="slideshow-part-indicator">
              Part {safePartIdx + 1} of {totalParts}
            </span>
            <button
              type="button"
              className="btn btn-sm btn-primary slideshow-part-btn"
              disabled={safePartIdx >= totalParts - 1}
              onClick={() => setSlidePartIdx((p) => Math.min(totalParts - 1, p + 1))}
            >
              Part {Math.min(totalParts, safePartIdx + 2)} ▶
            </button>
          </div>
        )}
      </div>
    );
  };

  const versionsModalEl =
    slide && liveBhajanId && !liveBhajanId.startsWith('custom:') && onSelectRecording ? (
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

  const lineupDrawerTitle =
    !followStream && (deckItems.length > 1 || alternates.length > 0 || sessionMode)
      ? `Queue Next & Lineup (${deckItems.length})`
      : 'Search & Queue Next Bhajan';

  const queuedNextCallout = followStream
    ? explicitNextEntry
      ? {
          title: explicitNextEntry.title,
          meta: [explicitNextEntry.deity, explicitNextEntry.ragaName].filter(Boolean).join(' · '),
          onProjectNow: () => {
            onProjectEntryNow?.(explicitNextEntry);
            setLineupDrawerOpen(false);
          },
          onClear: () => onClearQueuedNext?.(),
        }
      : null
    : hasExplicitNext && broadcastNextTitle && nextDeckItem
      ? {
          title: broadcastNextTitle,
          meta: [nextDeckItem.deity, nextDeckItem.ragaName].filter(Boolean).join(' · '),
          onProjectNow: () => {
            setSlideIndex(safeIdx + 1);
            setLineupDrawerOpen(false);
          },
          onClear: !sessionMode
            ? () => {
                setDeckItems((prev) => prev.filter((_, idx) => idx !== safeIdx + 1));
                setExplicitDeckNextIds((prev) => prev.filter((id) => id !== nextDeckKey));
              }
            : undefined,
        }
      : null;

  const lineupDrawerEl = lineupDrawerOpen ? (
    <aside className="slideshow-lineup-drawer" aria-label="Search Queue Next and Lineup">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
        <strong>{lineupDrawerTitle}</strong>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setLineupDrawerOpen(false)}
        >
          ✕
        </button>
      </div>

      {queuedNextCallout && (
        <div className="slideshow-queued-next-card">
          <div className="slideshow-queued-next-label">Next in Projector</div>
          <div className="slideshow-queued-next-title">{queuedNextCallout.title}</div>
          {queuedNextCallout.meta && (
            <div className="slideshow-queued-next-meta">{queuedNextCallout.meta}</div>
          )}
          <div className="slideshow-queue-result-actions">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={queuedNextCallout.onProjectNow}
            >
              Project Now
            </button>
            {queuedNextCallout.onClear && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={queuedNextCallout.onClear}
              >
                Clear Next
              </button>
            )}
          </div>
        </div>
      )}

      <div>
        <strong style={{ fontSize: '0.84rem', display: 'block', marginBottom: '0.35rem' }}>
          Search Catalog to Queue Next or Project
        </strong>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.35rem', marginBottom: '0.35rem' }}>
          <input
            type="text"
            className="input-control"
            placeholder="Next singer (optional)"
            value={quickQueueSinger}
            onChange={(e) => setQuickQueueSinger(e.target.value)}
          />
          <input
            type="text"
            className="input-control"
            placeholder="Key / Pitch (e.g. D#)"
            value={quickQueueKey}
            onChange={(e) => setQuickQueueKey(e.target.value)}
          />
        </div>
        <input
          ref={quickInsertInputRef}
          type="search"
          className="input-control"
          placeholder="Search bhajan, raga, or deity…"
          value={quickInsertQuery}
          onChange={(e) => setQuickInsertQuery(e.target.value)}
        />
        {quickInsertResults.length > 0 && (
          <div style={{ display: 'grid', gap: '0.4rem', marginTop: '0.45rem' }}>
            {quickInsertResults.map((entry) => {
              const subtitle = [entry.deity, entry.ragaName, entry.tempo]
                .filter((v) => v && v.toLowerCase() !== 'unspecified')
                .join(' · ');
              return (
                <div key={`qi-${entry.id}`} className="slideshow-queue-result-row">
                  <div className="slideshow-queue-result-info">
                    <div className="slideshow-queue-result-title">{entry.title}</div>
                    {subtitle && (
                      <div className="slideshow-queue-result-meta">{subtitle}</div>
                    )}
                  </div>
                  <div className="slideshow-queue-result-actions">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        if (followStream) {
                          onQueueNextEntry?.(entry);
                        } else {
                          insertNextInDeck(
                            {
                              bhajanId: entry.id,
                              titleFallback: entry.title,
                              deity: entry.deity,
                              ragaName: entry.ragaName,
                              beat: entry.beat,
                              tempo: entry.tempo,
                              ...(quickQueueSinger.trim() ? { singerLabel: quickQueueSinger.trim() } : {}),
                              ...(quickQueueKey.trim() ? { customPitch: quickQueueKey.trim() } : {}),
                            },
                            false,
                          );
                          setExplicitDeckNextIds((prev) =>
                            prev.includes(entry.id) ? prev : [...prev, entry.id],
                          );
                        }
                        setQuickInsertQuery('');
                        setQuickQueueSinger('');
                        setQuickQueueKey('');
                        setLineupDrawerOpen(false);
                      }}
                    >
                      + Queue Next
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        if (followStream && onProjectEntryNow) {
                          onProjectEntryNow(entry);
                        } else {
                          insertNextInDeck(
                            {
                              bhajanId: entry.id,
                              titleFallback: entry.title,
                              deity: entry.deity,
                              ragaName: entry.ragaName,
                              beat: entry.beat,
                              tempo: entry.tempo,
                              ...(quickQueueSinger.trim() ? { singerLabel: quickQueueSinger.trim() } : {}),
                              ...(quickQueueKey.trim() ? { customPitch: quickQueueKey.trim() } : {}),
                            },
                            true,
                          );
                        }
                        setQuickInsertQuery('');
                        setQuickQueueSinger('');
                        setQuickQueueKey('');
                        setLineupDrawerOpen(false);
                      }}
                    >
                      Project Now
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {!followStream && deckItems.length > 0 && (
        <div style={{ display: 'grid', gap: '0.35rem', borderTop: '1px solid var(--border)', paddingTop: '0.55rem' }}>
          <strong style={{ fontSize: '0.84rem' }}>Current Deck ({deckItems.length})</strong>
          {deckItems.map((it, idx) => {
            const entry = entryMap.get(it.bhajanId);
            const title = entry?.title || it.titleFallback || it.bhajanId;
            const isCur = idx === safeIdx;
            return (
              <button
                key={`${it.slotId || it.bhajanId}-${idx}`}
                type="button"
                className={`btn btn-sm${isCur ? ' btn-primary' : ''}`}
                style={{ justifyContent: 'flex-start', textAlign: 'left', flexDirection: 'column', alignItems: 'flex-start', gap: '0.1rem' }}
                onClick={() => {
                  setSlideIndex(idx);
                  setLineupDrawerOpen(false);
                }}
              >
                <span>
                  {idx + 1}. {title}
                </span>
                {(it.singerLabel || it.customPitch) && (
                  <span style={{ fontSize: '0.72rem', opacity: 0.85 }}>
                    {[it.singerLabel, it.customPitch].filter(Boolean).join(' · ')}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {alternates.length > 0 && (
        <div style={{ borderTop: '1px solid var(--border)', paddingTop: '0.55rem' }}>
          <strong style={{ fontSize: '0.84rem', display: 'block', marginBottom: '0.35rem' }}>
            Standby Alternates (Insert Next)
          </strong>
          <div style={{ display: 'grid', gap: '0.3rem' }}>
            {alternates.map((alt, i) => (
              <button
                key={`alt-${alt.slotId || alt.bhajanId}-${i}`}
                type="button"
                className="btn btn-sm"
                style={{ justifyContent: 'space-between', textAlign: 'left' }}
                onClick={() => {
                  insertNextInDeck(alt, true);
                  setLineupDrawerOpen(false);
                }}
              >
                <span>
                  + {alt.titleFallback || entryMap.get(alt.bhajanId)?.title || alt.bhajanId}
                  {alt.singerLabel ? ` (${alt.singerLabel})` : ''}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  ) : null;

  const activeMediaKind = playbackProgress?.mediaKind ?? 'none';
  const showProjectorSeekBar = Boolean(
    effectiveSeek &&
      (activeMediaKind === 'audio' || activeMediaKind === 'youtube') &&
      (!sessionMode || isLiveStreamSlide),
  );
  const seekDurationSec = playbackProgress?.durationSec ?? 0;
  const seekCurrentSec =
    scrubSec !== null ? scrubSec : (playbackProgress?.currentSec ?? 0);
  const clampedSeekSec =
    seekDurationSec > 0 ? Math.min(Math.max(0, seekCurrentSec), seekDurationSec) : 0;

  const commitSeekValue = (nextSec: number) => {
    if (!effectiveSeek) return;
    effectiveSeek(nextSec);
  };

  const renderProjectorSeekBar = (compact: boolean) => {
    if (!showProjectorSeekBar) return null;
    const isYt = activeMediaKind === 'youtube';
    const disabled = seekDurationSec <= 0;
    return (
      <div
        className={compact ? 'slideshow-seek-wrap slideshow-seek-wrap-compact' : 'slideshow-seek-wrap'}
        data-media-kind={activeMediaKind}
      >
        <span className="slideshow-seek-time">{formatProjectorClockSec(clampedSeekSec)}</span>
        <input
          type="range"
          className="devotional-slider slideshow-seek-slider"
          min={0}
          max={seekDurationSec > 0 ? seekDurationSec : 100}
          step={isYt ? 1 : 0.5}
          value={clampedSeekSec}
          disabled={disabled}
          aria-label="Seek playback position"
          aria-valuetext={`${formatProjectorClockSec(clampedSeekSec)} of ${formatProjectorClockSec(seekDurationSec)}`}
          title={
            isYt
              ? 'Seek YouTube video (reloads background video at selected timestamp if needed)'
              : 'Seek audio playback'
          }
          style={
            {
              '--attr-min': 0,
              '--attr-max': seekDurationSec > 0 ? seekDurationSec : 100,
              '--control-value': clampedSeekSec,
            } as React.CSSProperties
          }
          onPointerDown={() => {
            isSeekingPointerRef.current = true;
          }}
          onChange={(e) => {
            const val = Number(e.currentTarget.value);
            if (!Number.isFinite(val)) return;
            scrubSecRef.current = val;
            setScrubSec(val);
            if (!isYt || !isSeekingPointerRef.current) {
              commitSeekValue(val);
              if (!isSeekingPointerRef.current) {
                scrubSecRef.current = null;
                setScrubSec(null);
              }
            }
          }}
          onPointerUp={() => {
            if (isSeekingPointerRef.current) {
              isSeekingPointerRef.current = false;
              const finalSec = scrubSecRef.current;
              scrubSecRef.current = null;
              setScrubSec(null);
              if (isYt && finalSec !== null) {
                commitSeekValue(finalSec);
              }
            }
          }}
          onPointerCancel={() => {
            isSeekingPointerRef.current = false;
            scrubSecRef.current = null;
            setScrubSec(null);
          }}
          onBlur={() => {
            if (isSeekingPointerRef.current) {
              isSeekingPointerRef.current = false;
              const finalSec = scrubSecRef.current;
              scrubSecRef.current = null;
              setScrubSec(null);
              if (isYt && finalSec !== null) {
                commitSeekValue(finalSec);
              }
            }
          }}
        />
        <span className="slideshow-seek-time slideshow-seek-duration">
          {formatProjectorClockSec(seekDurationSec)}
        </span>
      </div>
    );
  };

  const overlayClassName = [
    'slideshow-overlay',
    isCompactMobile ? 'slideshow-overlay-compact-mobile slideshow-overlay-compact-landscape' : '',
    isForcedLandscape ? 'slideshow-overlay-forced-landscape' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const forcedStyle = isForcedLandscape
    ? ({
        '--forced-land-w': `${effectiveWidth}px`,
        '--forced-land-h': `${effectiveHeight}px`,
      } as React.CSSProperties)
    : undefined;

  return (
    <>
      {isForcedLandscape && <div className="slideshow-forced-backdrop" aria-hidden="true" />}
      <div
        ref={containerRef}
        className={overlayClassName}
        style={forcedStyle}
        data-theme={overrideThemeId || undefined}
        role="dialog"
        aria-modal="true"
        aria-label={slide ? `Lyrics projection: ${slide.title}` : 'Impromptu Bhajan Session Projector'}
      >
      {isCompactMobile ? (
        <header className="slideshow-topbar slideshow-topbar-compact">
          <div className="slideshow-topbar-left">
            {canStepSlides && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => handleStep(-1)}
                aria-label="Previous bhajan"
              >
                ◀
              </button>
            )}
            {sessionMode && liveEntry && effectivePlaySlideEntry ? (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  if (isLiveStreamSlide && effectiveTogglePlay) effectiveTogglePlay();
                  else effectivePlaySlideEntry(liveEntry);
                }}
                aria-label={isLiveStreamSlide && effectiveIsPlaying ? 'Pause practice audio' : 'Play practice audio'}
              >
                {isLiveStreamSlide && effectiveIsPlaying ? '⏸' : '▶'}
              </button>
            ) : (
              effectiveTogglePlay && (
                <button
                  type="button"
                  data-play-toggle="true"
                  className="btn btn-sm btn-primary"
                  onClick={effectiveTogglePlay}
                  aria-label={effectiveIsPlaying ? 'Pause' : 'Play'}
                >
                  {effectiveIsPlaying ? '⏸' : '▶'}
                </button>
              )
            )}
            {renderProjectorSeekBar(true)}
            {canStepSlides && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => handleStep(1)}
                aria-label="Next bhajan"
              >
                ▶▶
              </button>
            )}
            {lyricsSets.length > 1 && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setScriptIdx((idx) => (idx + 1) % lyricsSets.length)}
                title="Switch lyrics script (temporary for this bhajan)"
              >
                {primarySet ? formatLyricsSetLabel(primarySet, 'short') : 'Script'}
              </button>
            )}
          </div>

          <div className="slideshow-topbar-controls">
            <button
              type="button"
              className={`btn btn-sm${mobileControlsOpen ? ' btn-primary' : ''}`}
              aria-expanded={mobileControlsOpen}
              aria-label="Toggle projector controls"
              onClick={() => setMobileControlsOpen((v) => !v)}
            >
              ⚙ Controls
            </button>
            <button type="button" className="btn btn-sm btn-danger" onClick={renderCloseHandler}>
              ✕ Close
            </button>
          </div>

          {mobileControlsOpen && (
            <div
              className="slideshow-mobile-controls-sheet"
              role="region"
              aria-label="Projector options"
              onClick={(e) => e.stopPropagation()}
            >
              {lyricsSets.length > 3 ? (
                <select
                  className="slideshow-script-select"
                  aria-label="Projection script"
                  value={safeScriptIdx}
                  onChange={(e) => setScriptIdx(Number(e.currentTarget.value))}
                >
                  {lyricsSets.map((setItem, idx) => (
                    <option key={`mob-${setItem.script}-${idx}`} value={idx}>
                      {formatLyricsSetLabel(setItem, 'full')}
                    </option>
                  ))}
                </select>
              ) : lyricsSets.length > 1 ? (
                <div className="segmented-pills" role="group" aria-label="Projection script">
                  {lyricsSets.map((setItem, idx) => (
                    <button
                      key={`mob-${setItem.script}-${idx}`}
                      type="button"
                      className="segmented-pill-btn"
                      aria-pressed={idx === safeScriptIdx}
                      onClick={() => setScriptIdx(idx)}
                    >
                      {formatLyricsSetLabel(setItem, 'short')}
                    </button>
                  ))}
                </div>
              ) : null}

              {canDualScript && (
                <button
                  type="button"
                  className={`btn btn-sm${dualScript ? ' btn-primary' : ''}`}
                  aria-pressed={dualScript}
                  onClick={() => setDualScript((v) => !v)}
                >
                  Dual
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

              <div className="segmented-pills" role="group" aria-label="Projector aspect ratio">
                {PROJECTOR_RATIO_OPTIONS.map((opt) => (
                  <button
                    key={`mob-ratio-${opt.value}`}
                    type="button"
                    className="segmented-pill-btn"
                    aria-pressed={aspectRatio === opt.value}
                    onClick={() => handleAspectRatioChange(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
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
              >
                {blackout ? 'Show Lyrics' : 'Blackout'}
              </button>

              {showLineupButton && (
                <button
                  type="button"
                  className={`btn btn-sm${lineupDrawerOpen ? ' btn-primary' : ''}`}
                  onClick={() => {
                    setMobileControlsOpen(false);
                    setLineupDrawerOpen((v) => !v);
                  }}
                >
                  ☰ Lineup
                </button>
              )}

              {onShareDeck && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onShareDeck({ items: deckItems, activeBhajanId: liveBhajanId, view: buildShareView() })}
                >
                  ↗ Share
                </button>
              )}

              {slideRecordings.length > 1 && onSelectRecording && (
                <button
                  type="button"
                  className="btn btn-sm versions-trigger-btn"
                  onClick={() => {
                    setMobileControlsOpen(false);
                    setVersionsModalOpen(true);
                  }}
                >
                  ♫ {slideActiveRecIdx + 1}/{slideRecordings.length}
                </button>
              )}

              <button type="button" className="btn btn-sm" onClick={toggleFullscreen}>
                {isFullscreen ? 'Exit Full' : 'Fullscreen'}
              </button>

              {nextCueText && (
                <div className="slideshow-mobile-next-hint">{nextCueText}</div>
              )}
            </div>
          )}
        </header>
      ) : (
        <header className="slideshow-topbar">
        <div className="slideshow-topbar-left">
          <span className="slideshow-deck-badge">
            {followStream
              ? resolvedDeckTitle || 'Live Projector'
              : isDeck
                ? `${deckTitle} · ${safeIdx + 1}/${deckItems.length}`
                : impromptuMode
                  ? deckTitle || 'Impromptu Session'
                  : 'Big Lyrics View'}
          </span>
          {slide && (
            <span className="badge badge-verified">
              {allReady ? `Offline Ready · ${uniqueCount}/${uniqueCount}` : `Caching ${cachedCount}/${uniqueCount}…`}
            </span>
          )}
          {sessionMode && <span className="badge">Live Hall Mode (Audio Off)</span>}
          {!sessionMode && projectorWindowActive && (
            <span className="badge badge-verified">Projector Window · Audio Off</span>
          )}
        </div>

        <div className="slideshow-topbar-controls">
          {lyricsSets.length > 3 ? (
            <select
              className="slideshow-script-select"
              aria-label="Projection script"
              title="Switch projection script (temporary for this bhajan)"
              value={safeScriptIdx}
              onChange={(e) => setScriptIdx(Number(e.currentTarget.value))}
            >
              {lyricsSets.map((setItem, idx) => (
                <option key={`${setItem.script}-${idx}`} value={idx}>
                  {formatLyricsSetLabel(setItem, 'full')}
                </option>
              ))}
            </select>
          ) : lyricsSets.length > 1 ? (
            <div className="segmented-pills" role="group" aria-label="Projection script">
              {lyricsSets.map((setItem, idx) => (
                <button
                  key={`${setItem.script}-${idx}`}
                  type="button"
                  className="segmented-pill-btn"
                  aria-pressed={idx === safeScriptIdx}
                  onClick={() => setScriptIdx(idx)}
                >
                  {formatLyricsSetLabel(setItem, 'short')}
                </button>
              ))}
            </div>
          ) : null}

          {canDualScript && (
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

          <div className="segmented-pills" role="group" aria-label="Projector aspect ratio">
            {PROJECTOR_RATIO_OPTIONS.map((opt) => (
              <button
                key={`ratio-${opt.value}`}
                type="button"
                className="segmented-pill-btn"
                aria-pressed={aspectRatio === opt.value}
                onClick={() => handleAspectRatioChange(opt.value)}
                title={`Fit projector font & layout for ${opt.label} screen`}
              >
                {opt.label}
              </button>
            ))}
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
            className={`btn btn-sm${projectorWindowActive ? ' btn-primary' : ''}`}
            onClick={openProjectorWindow}
            title="Open second distraction-free window for HDMI projector (keeps audio off)"
          >
            Projector Window
          </button>

          <button
            type="button"
            className={`btn btn-sm${lineupDrawerOpen ? ' btn-primary' : ''}`}
            aria-expanded={lineupDrawerOpen}
            onClick={() => setLineupDrawerOpen((v) => !v)}
            title="Search catalog to queue the next bhajan or jump immediately (Q)"
          >
            {showLineupButton ? '☰ Queue / Lineup' : '🔍 Queue Next'}
          </button>

          {onShareDeck && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onShareDeck({ items: deckItems, activeBhajanId: liveBhajanId, view: buildShareView() })}
              title="Share projector link"
            >
              ↗ Share
            </button>
          )}

          <button
            type="button"
            className="btn btn-sm"
            onClick={toggleFullscreen}
            title="Toggle Fullscreen (F)"
          >
            {isFullscreen ? 'Exit Full' : 'Fullscreen'}
          </button>

          <select
            className="slideshow-script-select"
            aria-label="Occasion slide theme pack"
            title="Switch Occasion Slide Pack live"
            value={activePack?.id ?? ''}
            onChange={(e) => setOverrideOccasionPackId(e.currentTarget.value || null)}
          >
            <option value="">Theme: Default</option>
            {OCCASION_THEME_PACKS.map((p) => (
              <option key={p.id} value={p.id}>
                Pack: {p.shortName}
              </option>
            ))}
          </select>

          <button type="button" className="btn btn-sm btn-danger" onClick={renderCloseHandler}>
            ✕ Close
          </button>

          {slideRecordings.length > 1 && effectiveSelectRecording && (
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
      )}

      <main
        ref={stageRef}
        className="slideshow-stage"
        onClick={() => {
          if (mobileControlsOpen) setMobileControlsOpen(false);
        }}
      >
        {blackout ? (
          <div className="slideshow-blackout" aria-label="Blackout pause screen">
            <div className="slideshow-blackout-om">ॐ</div>
            <p className="slideshow-blackout-sub">Om Sai Ram · Press B or click Show Lyrics to resume</p>
          </div>
        ) : !slide ? (
          <div className="slideshow-impromptu-stage">
            <div className="slideshow-impromptu-card">
              <div className="slideshow-impromptu-om" aria-hidden="true">ॐ</div>
              <h1 style={{ margin: 0, fontSize: '1.35rem' }}>Impromptu Bhajan Session</h1>
              <p className="field-hint" style={{ margin: 0 }}>
                {activePack
                  ? `Auto-picked ${activePack.name} pack · `
                  : ''}
                {projectorWindowActive
                  ? 'Projector Window is showing Om (Audio Off). Search any bhajan below and click Project Now.'
                  : 'Open Projector Window for the hall screen, then search any bhajan below to project immediately.'}
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.4rem' }}>
                <input
                  type="text"
                  className="input-control"
                  placeholder="Singer name (optional)"
                  value={quickQueueSinger}
                  onChange={(e) => setQuickQueueSinger(e.target.value)}
                />
                <input
                  type="text"
                  className="input-control"
                  placeholder="Key / Pitch (e.g. D#)"
                  value={quickQueueKey}
                  onChange={(e) => setQuickQueueKey(e.target.value)}
                />
              </div>
              <input
                ref={impromptuInputRef}
                type="search"
                className="input-control"
                placeholder="Search bhajan title, raga, deity, or first line…"
                value={quickInsertQuery}
                onChange={(e) => setQuickInsertQuery(e.target.value)}
              />
              {quickInsertResults.length > 0 && (
                <div className="slideshow-impromptu-results">
                  {quickInsertResults.map((entry) => {
                    const subtitle = [entry.deity, entry.ragaName, entry.tempo]
                      .filter((v) => v && v.toLowerCase() !== 'unspecified')
                      .join(' · ');
                    return (
                      <div key={`imp-${entry.id}`} className="slideshow-queue-result-row">
                        <div className="slideshow-queue-result-info">
                          <div className="slideshow-queue-result-title">{entry.title}</div>
                          {subtitle && (
                            <div className="slideshow-queue-result-meta">{subtitle}</div>
                          )}
                        </div>
                        <div className="slideshow-queue-result-actions">
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => {
                              insertNextInDeck(
                                {
                                  bhajanId: entry.id,
                                  titleFallback: entry.title,
                                  deity: entry.deity,
                                  ragaName: entry.ragaName,
                                  beat: entry.beat,
                                  tempo: entry.tempo,
                                  ...(quickQueueSinger.trim() ? { singerLabel: quickQueueSinger.trim() } : {}),
                                  ...(quickQueueKey.trim() ? { customPitch: quickQueueKey.trim() } : {}),
                                },
                                true,
                              );
                              setQuickInsertQuery('');
                              setQuickQueueSinger('');
                              setQuickQueueKey('');
                            }}
                          >
                            Project Now
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {quickInsertQuery.trim().length > 0 && quickInsertResults.length === 0 && (
                <p className="field-hint" style={{ margin: 0 }}>
                  No matching bhajans found for &ldquo;{quickInsertQuery.trim()}&rdquo;.
                </p>
              )}
            </div>
          </div>
        ) : (
          <div
            className={[
              'slideshow-box',
              aspectRatio !== 'auto' ? 'slideshow-box-framed' : '',
              activeTemplate ? `slideshow-archetype-${activeTemplate.archetype}` : '',
              activeTemplate || activePack ? 'slideshow-box-templated slideshow-box-has-safe-inset' : '',
              activePack ? 'slideshow-box-bg-fit' : '',
              isSessionCanvaMode ? 'slideshow-box-session-canva' : '',
              resolvedSwamiSide === 'left' ? 'slideshow-swami-left' : 'slideshow-swami-right',
              resolvedSlideRole ? `slideshow-role-${resolvedSlideRole}` : '',
            ]
              .filter(Boolean)
              .join(' ')}
            data-session-scheme={activePack?.scheme}
            style={{
              ...(aspectRatio !== 'auto'
                ? {
                    width: `${stageDims.frameWidthPx}px`,
                    height: `${stageDims.frameHeightPx}px`,
                  }
                : {}),
              ...(resolvedPackBgUrl
                ? {
                    backgroundImage: `url("${resolvedPackBgUrl}")`,
                  }
                : activeTemplate?.backgroundUrl
                  ? {
                      backgroundImage: `url("${activeTemplate.backgroundUrl}")`,
                      backgroundSize: 'cover',
                      backgroundPosition: 'center',
                    }
                  : {}),
              ...(activePack || activeTemplate
                ? ({
                    '--session-inset-top': `${stageDims.insetTopPx}px`,
                    '--session-inset-right': `${stageDims.insetRightPx}px`,
                    '--session-inset-bottom': `${stageDims.insetBottomPx}px`,
                    '--session-inset-left': `${stageDims.insetLeftPx}px`,
                    '--session-next-clearance': `${stageDims.nextChipClearancePx}px`,
                    '--session-swami-max-h': `${stageDims.swamiMaxHeightPx}px`,
                    '--session-swami-max-w': `${Math.max(160, stageDims.artworkColPx - 8)}px`,
                    '--projector-art-col': `${stageDims.artworkColPx}px`,
                  } as React.CSSProperties)
                : {}),
              ...(activePack
                ? ({
                    '--session-text': activePack.textHex,
                    '--session-muted': activePack.mutedHex,
                    '--session-accent': activePack.accentHex,
                    '--session-surface': activePack.surfaceHex,
                    '--session-chip-bg': activePack.chipBgHex,
                    '--session-chip-text': activePack.chipTextHex,
                    '--session-badge-bg': activePack.badgeBgHex,
                    '--session-badge-text': activePack.badgeTextHex,
                  } as React.CSSProperties)
                : {}),
            }}
          >
            {!activePack && activeTemplate && (
              <SlideOrnamentSvg kind={activeTemplate.ornamentSvgId} color={activeTemplate.accentHex} />
            )}
            {effectiveAutoplayBlocked && !effectiveIsPlaying && !sessionMode && effectiveTogglePlay && (
              <button
                type="button"
                data-play-toggle="true"
                className="slideshow-autoplay-pill"
                onClick={effectiveTogglePlay}
              >
                ▶ Tap anywhere to play
              </button>
            )}

            {/* Top-Left Translucent Next Chip + Current Lead/Key (Session Canva Mode) */}
            {isSessionCanvaMode && hasExplicitNext && (broadcastNextCue || broadcastNextTitle) && (
              <div className="slideshow-session-next-chip" aria-label="Up next">
                <div className="slideshow-session-next-row">
                  <span className="slideshow-session-next-label">Next</span>
                  <strong className="slideshow-session-next-title">
                    {broadcastNextCue?.title || broadcastNextTitle}
                  </strong>
                </div>
                {(broadcastNextCue?.singerLabel || broadcastNextCue?.customPitch) && (
                  <div className="slideshow-session-next-meta">
                    {[
                      broadcastNextCue.singerLabel ? `Next: ${broadcastNextCue.singerLabel}` : '',
                      broadcastNextCue.customPitch
                        ? `[${formatDualPitchLabel(broadcastNextCue.customPitch) || broadcastNextCue.customPitch}]`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  </div>
                )}
                {resolvedSlideRole === 'bhajan' && (slide.singerLabel || slide.customPitch) && (
                  <div className="slideshow-session-current-meta">
                    Now:{' '}
                    {[
                      slide.singerLabel || '',
                      slide.customPitch
                        ? formatDualPitchLabel(slide.customPitch) || slide.customPitch
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                )}
              </div>
            )}

            {/* Top-Right #N Slide Number Badge */}
            {resolvedSlideRole === 'bhajan' && resolvedBhajanNumber !== null && (
              <div className="slideshow-session-num-badge" aria-label={`Bhajan ${resolvedBhajanNumber}`}>
                #{resolvedBhajanNumber}
              </div>
            )}

            {/* Title / First Nations / Prayer / Bhajan Layouts */}
            {resolvedSlideRole === 'title' ? (
              <div
                className={`slideshow-session-hero-grid${!resolvedSwamiPortraitUrl ? ' is-no-artwork' : ''}`}
              >
                <div className="slideshow-session-hero-copy">
                  <div className="slideshow-session-om-glyph" aria-hidden="true">ॐ</div>
                  <h1 className="slideshow-session-hero-title">{slide.title}</h1>
                  {slide.subtitle && (
                    <p className="slideshow-session-hero-sub">{slide.subtitle}</p>
                  )}
                </div>
                {resolvedSwamiPortraitUrl && (
                  <div className="slideshow-swami-cutout-pane">
                    <div className={`slideshow-swami-frame slideshow-swami-frame-${resolvedSwamiFrameShape}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={resolvedSwamiPortraitUrl}
                        alt="Sri Sathya Sai Baba"
                        className="slideshow-swami-cutout-img"
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : resolvedSlideRole === 'first_nations' ? (
              <div
                className={`slideshow-session-prayer-grid${!resolvedSwamiPortraitUrl ? ' is-no-artwork' : ''}`}
              >
                <div className="slideshow-session-prayer-copy">
                  {slide.subtitle && <div className="slideshow-session-kicker">{slide.subtitle}</div>}
                  <h1 className="slideshow-title">{slide.title}</h1>
                  <div className="slideshow-session-ack-card">
                    {(primarySet?.lines ?? []).map((line, i) => (
                      <p key={`fn-${i}`} style={{ margin: '0 0 0.65rem' }}>
                        {line}
                      </p>
                    ))}
                  </div>
                </div>
                {resolvedSwamiPortraitUrl && (
                  <div className="slideshow-swami-cutout-pane">
                    <div className={`slideshow-swami-frame slideshow-swami-frame-${resolvedSwamiFrameShape}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={resolvedSwamiPortraitUrl}
                        alt="Sri Sathya Sai Baba"
                        className="slideshow-swami-cutout-img"
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : resolvedSlideRole === 'opening_prayer' || resolvedSlideRole === 'closing_prayer' ? (
              <div
                className={[
                  'slideshow-session-prayer-grid',
                  resolvedSwamiSide === 'left' && resolvedSwamiPortraitUrl ? 'is-swami-left' : '',
                  !resolvedSwamiPortraitUrl ? 'is-no-artwork' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <div
                  className={`slideshow-session-prayer-copy${slide.showOmCenterpiece ? ' is-om-centerpiece' : ''}`}
                >
                  {slide.subtitle && <div className="slideshow-session-kicker">{slide.subtitle}</div>}
                  <h1 className="slideshow-title">{slide.title}</h1>
                  {slide.showOmCenterpiece && (
                    <div className="slideshow-session-om-hero" aria-hidden="true">ॐ</div>
                  )}
                  <div
                    className="slideshow-session-prayer-lines"
                    style={{ fontSize: `${prayerFontSizePx}px` }}
                  >
                    {(activePage?.primaryColumns?.[0] ?? primarySet?.lines ?? []).map((line, i) =>
                      line.trim() ? (
                        <div key={`pr-${i}`} className="slideshow-lyric-line">
                          {line}
                        </div>
                      ) : (
                        <div key={`pr-gap-${i}`} className="slideshow-lyric-gap" aria-hidden="true" />
                      ),
                    )}
                  </div>
                  {showMeaning && slide.meaning && (
                    <div className="slideshow-meaning">
                      <span>{slide.meaning}</span>
                    </div>
                  )}
                </div>
                {resolvedSwamiPortraitUrl && (
                  <div className="slideshow-swami-cutout-pane">
                    <div className={`slideshow-swami-frame slideshow-swami-frame-${resolvedSwamiFrameShape}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={resolvedSwamiPortraitUrl}
                        alt="Sri Sathya Sai Baba"
                        className="slideshow-swami-cutout-img"
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div
                  className="slideshow-head"
                  style={
                    isSessionCanvaMode && hasExplicitNext
                      ? { marginTop: `${stageDims.nextChipClearancePx}px` }
                      : isSessionCanvaMode && resolvedBhajanNumber !== null
                        ? { paddingRight: '4.5rem' }
                        : undefined
                  }
                >
                  <h1 className="slideshow-title">{slide.title}</h1>
                  {renderMetaPills()}
                  {slide.notes && (
                    <p className="field-hint" style={{ margin: '0.25rem 0 0' }}>
                      {slide.notes}
                    </p>
                  )}
                  {scriptFallbackNotice && (
                    <p className="field-hint" style={{ margin: '0.25rem 0 0', fontSize: '0.78rem' }}>
                      {scriptFallbackNotice}
                    </p>
                  )}
                </div>

                <div
                  className={[
                    'slideshow-split-layout',
                    stageDims.useSideBySideArtwork ? '' : 'slideshow-split-stacked',
                    stageDims.artworkColPx === 0 ? 'slideshow-split-no-artwork' : '',
                    resolvedSwamiPortraitUrl && resolvedSwamiSide === 'right'
                      ? 'slideshow-split-swami-right'
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  style={
                    {
                      '--projector-art-col': `${stageDims.artworkColPx}px`,
                      '--projector-art-size': `${stageDims.artworkSizePx}px`,
                    } as React.CSSProperties
                  }
                >
                  {resolvedSwamiPortraitUrl ? (
                    <div className="slideshow-swami-cutout-pane">
                      <div className={`slideshow-swami-frame slideshow-swami-frame-${resolvedSwamiFrameShape}`}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={resolvedSwamiPortraitUrl}
                          alt="Sri Sathya Sai Baba"
                          className="slideshow-swami-cutout-img"
                        />
                      </div>
                    </div>
                  ) : (
                    renderArtworkMedallion()
                  )}

                  <div className="slideshow-content-pane">
                    {renderLyricsBody()}
                  </div>
                </div>

                {showMeaning && slide.meaning && meaningBlurb.text && (
                  <div className="slideshow-meaning">
                    <span>
                      <strong>Meaning:</strong> {meaningBlurb.text}
                    </span>
                    {meaningBlurb.isTruncated && (
                      <button
                        type="button"
                        className="slideshow-meaning-more-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setMeaningModalOpen(true);
                        }}
                      >
                        Read more
                      </button>
                    )}
                  </div>
                )}
              </>
            )}

            {slide.etiquetteBannerText && (
              <div className="slideshow-etiquette-bar">{slide.etiquetteBannerText}</div>
            )}

            {meaningModalOpen && slide.meaning && (
              <div
                className="slideshow-meaning-callout-backdrop"
                role="dialog"
                aria-modal="true"
                aria-label={`Full meaning: ${slide.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (e.target === e.currentTarget) setMeaningModalOpen(false);
                }}
              >
                <div className="slideshow-meaning-callout-card">
                  <div className="slideshow-meaning-callout-eyebrow">
                    Meaning · {slide.title}
                  </div>
                  <div className="slideshow-meaning-callout-body">
                    <p>{slide.meaning}</p>
                  </div>
                  <div className="slideshow-meaning-callout-actions">
                    <button
                      type="button"
                      className="btn btn-primary slideshow-meaning-back-btn"
                      onClick={() => setMeaningModalOpen(false)}
                    >
                      ← Go back to Slide
                    </button>
                  </div>
                </div>
              </div>
            )}
            {!isSessionCanvaMode && hasExplicitNext && (broadcastNextCue || broadcastNextTitle) && !isCompactMobile && (
              <div className="projector-next-card" aria-label="Up next">
                <div className="projector-next-card-head">
                  <span className="projector-next-eyebrow">Next Up</span>
                  <strong className="projector-next-title">
                    {broadcastNextCue?.title || broadcastNextTitle}
                  </strong>
                </div>
                {(broadcastNextCue?.singerLabel || broadcastNextCue?.customPitch) && (
                  <div className="projector-next-meta">
                    {broadcastNextCue.singerLabel && (
                      <span>Lead: {broadcastNextCue.singerLabel}</span>
                    )}
                    {broadcastNextCue.singerLabel && broadcastNextCue.customPitch && (
                      <span aria-hidden="true"> · </span>
                    )}
                    {broadcastNextCue.customPitch && (
                      <span>
                        Key:{' '}
                        {formatDualPitchLabel(broadcastNextCue.customPitch) ||
                          broadcastNextCue.customPitch}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>

      {!isCompactMobile && (
        <footer className="slideshow-bottombar">
          <div className="slideshow-bottom-actions">
            {canStepSlides && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={!canStepDeck && safePartIdx === 0}
                onClick={() => handleStep(-1)}
              >
                {safePartIdx > 0 ? `◀ Part ${safePartIdx}` : '◀ Prev Bhajan'}
              </button>
            )}
            {sessionMode && liveEntry && effectivePlaySlideEntry ? (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  if (isLiveStreamSlide && effectiveTogglePlay) effectiveTogglePlay();
                  else effectivePlaySlideEntry(liveEntry);
                }}
              >
                {isLiveStreamSlide && effectiveIsPlaying ? '⏸ Practice Audio' : '▶ Practice Audio'}
              </button>
            ) : (
              effectiveTogglePlay && (
                <button
                  type="button"
                  data-play-toggle="true"
                  className="btn btn-sm btn-primary"
                  onClick={effectiveTogglePlay}
                >
                  {effectiveIsPlaying ? '⏸ Pause' : '▶ Play'}
                </button>
              )
            )}
            {renderProjectorSeekBar(false)}
            {canStepSlides && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={!canStepDeck && safePartIdx >= totalParts - 1}
                onClick={() => handleStep(1)}
              >
                {safePartIdx < totalParts - 1
                  ? `Next Part (${safePartIdx + 2}/${totalParts}) ▶`
                  : 'Next Bhajan ▶'}
              </button>
            )}
          </div>
          <div className="slideshow-next-hint">
            {footerNextHint ||
              (projectorWindowActive
                ? 'Queue Next (Q) · Esc Close · B Blackout · +/- Size · F Fullscreen'
                : 'Esc Close · B Blackout · +/- Size · F Fullscreen')}
          </div>
        </footer>
      )}
      {lineupDrawerEl}
      {isForcedLandscape && versionsModalEl}
    </div>
    {!isForcedLandscape && versionsModalEl}
  </>
  );
}
