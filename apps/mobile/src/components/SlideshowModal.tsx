import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type ImageSourcePropType,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import {
  buildSlideshowSlide,
  DEFAULT_SKETCH_ID,
  formatDualPitchLabel,
  formatLyricsSetLabel,
  formatSlideshowNextCueText,
  getPreferredScriptFallbackNotice,
  hasDistinctSecondaryScript,
  pickPreferredLyricsSetIndex,
  pickRandomSketchId,
  pickStreamRecording,
  resolveMobileProjectorViewport,
  resolveProjectorLyricsPlan,
  resolveProjectorStageDimensions,
  resolveSecondaryScriptIndex,
  searchBhajanIndexEntries,
  truncateProjectorMeaning,
  withHexAlpha,
  type Bhajan,
  type BhajanIndexEntry,
  type DevotionalSketchId,
  type DevotionalThemeDefinition,
  type PreferredScriptPreference,
  type ProjectorAspectRatio,
  type SetlistItem,
  type SlideshowNextCue,
  type StreamMediaMode,
  type UserPitchVoicePreference,
} from '@bhajami/shared';
import { SKETCH_DARK_MASK_ASSETS, SKETCH_MASK_ASSETS } from '../lib/theme-sketch-assets';
import { DevotionalButton } from './DevotionalButton';
import { RecordingVersionsModal } from './RecordingVersionsModal';

const PROJECTOR_RATIO_OPTIONS: ReadonlyArray<{ value: ProjectorAspectRatio; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: '16:9', label: '16:9' },
  { value: '6:4', label: '6:4' },
];

function resolveMaskAssetUri(source: ImageSourcePropType): string | null {
  if (typeof source === 'string') {
    return source;
  }
  if (source && typeof source === 'object' && !Array.isArray(source) && 'uri' in source) {
    const uri = (source as { uri?: unknown }).uri;
    if (typeof uri === 'string' && uri.length > 0) {
      return uri;
    }
  }
  if (typeof Image.resolveAssetSource === 'function') {
    const resolved = Image.resolveAssetSource(source);
    if (resolved?.uri) {
      return resolved.uri;
    }
  }
  return null;
}

interface SlideshowModalProps {
  visible: boolean;
  onClose: () => void;
  theme: DevotionalThemeDefinition;
  sketchId?: DevotionalSketchId;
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
  onPlaySlideEntry?: (entry: BhajanIndexEntry) => void;
  followStream?: boolean;
  sessionMode?: boolean;
  alternates?: readonly SetlistItem[];
  onActiveSlotChange?: (slotId: string | null) => void;
  onShareDeck?: (context: { items: readonly SetlistItem[]; activeBhajanId: string | null }) => void;
  activeStreamEntry?: BhajanIndexEntry | null;
  upcomingStreamEntries?: readonly BhajanIndexEntry[];
  streamPositionLabel?: string | null;
  onPrevTrack?: () => void;
  onNextTrack?: () => void;
  activeStreamRecordingId?: string | null;
  streamMediaMode?: StreamMediaMode;
  onSelectRecording?: (bhajanId: string, recordingId: string) => void;
  initialDualScript?: boolean;
  initialAspectRatio?: ProjectorAspectRatio;
  initialShowMeaning?: boolean;
}

export function SlideshowModal({
  visible,
  onClose,
  theme,
  sketchId = DEFAULT_SKETCH_ID,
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
  onPlaySlideEntry,
  followStream = false,
  sessionMode = false,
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
  initialDualScript = false,
  initialAspectRatio = 'auto',
  initialShowMeaning,
}: SlideshowModalProps) {
  const { width: viewportWidth, height: viewportHeight } = useWindowDimensions();
  const safeInsets = useSafeAreaInsets();
  const [deckItems, setDeckItems] = useState<SetlistItem[]>(() => [...items]);
  const [slideIndex, setSlideIndex] = useState(0);
  const [scriptIdx, setScriptIdx] = useState(0);
  const [dualScript, setDualScript] = useState(initialDualScript);
  const [showMeaning, setShowMeaning] = useState(initialShowMeaning ?? showMeaningDefault);
  const [fontOffset, setFontOffset] = useState(0);
  const [aspectRatio, setAspectRatio] = useState<ProjectorAspectRatio>(initialAspectRatio);
  const [slidePartIdx, setSlidePartIdx] = useState(0);
  const [meaningModalOpen, setMeaningModalOpen] = useState(false);
  const [blackout, setBlackout] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [versionsModalOpen, setVersionsModalOpen] = useState(false);
  const [lineupDrawerOpen, setLineupDrawerOpen] = useState(false);
  const [quickInsertQuery, setQuickInsertQuery] = useState('');
  const [cachedCount, setCachedCount] = useState(0);
  const [activeSketchId, setActiveSketchId] = useState<DevotionalSketchId>(sketchId);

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
    if (!visible) return;
    setSlideIndex(Math.max(0, Math.min(items.length - 1, initialIndex)));
    setDualScript(Boolean(initialDualScript));
    setAspectRatio(initialAspectRatio ?? 'auto');
    setShowMeaning(initialShowMeaning ?? showMeaningDefault);
    setSlidePartIdx(0);
    setMeaningModalOpen(false);
    setBlackout(false);
    setControlsOpen(false);
    setLineupDrawerOpen(false);
    setQuickInsertQuery('');
    setFontOffset(0);
  }, [initialAspectRatio, initialDualScript, initialIndex, initialShowMeaning, items.length, showMeaningDefault, visible]);

  const handleClose = useCallback(() => {
    setControlsOpen(false);
    setLineupDrawerOpen(false);
    setVersionsModalOpen(false);
    setMeaningModalOpen(false);
    onClose();
  }, [onClose]);

  const watchedIdsKey = useMemo(() => {
    if (followStream) {
      return [
        activeStreamEntry?.id,
        ...upcomingStreamEntries.slice(0, 2).map((e) => e.id),
      ]
        .filter((id): id is string => Boolean(id))
        .join('|');
    }
    return deckItems
      .map((item) => item.bhajanId)
      .filter((id) => !id.startsWith('custom:'))
      .join('|');
  }, [activeStreamEntry?.id, deckItems, followStream, upcomingStreamEntries]);

  // Bounded pre-flight hydration (concurrency = 4)
  useEffect(() => {
    const queueIds = watchedIdsKey ? watchedIdsKey.split('|').filter(Boolean) : [];
    if (!visible || queueIds.length === 0) {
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
  }, [bhajanCache, ensureDetail, visible, watchedIdsKey]);

  // Native screen keep-awake + Expo Web WakeLock
  useEffect(() => {
    if (!visible || Platform.OS === 'web') return;
    void activateKeepAwakeAsync('bhajami-projector').catch(() => {});
    return () => {
      void deactivateKeepAwake('bhajami-projector').catch(() => {});
    };
  }, [visible]);

  // Screen wake lock & orientation unlock cleanup on Expo Web
  useEffect(() => {
    if (!visible || Platform.OS !== 'web') return;
    const nav = globalThis.navigator as
      | (Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        })
      | undefined;
    let active = true;
    let sentinel: { release: () => Promise<void> } | null = null;
    if (nav && 'wakeLock' in nav) {
      void nav.wakeLock
        ?.request('screen')
        .then((res) => {
          if (!active) void res.release().catch(() => {});
          else sentinel = res;
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      if (sentinel) void sentinel.release().catch(() => {});
      try {
        const orient = globalThis.screen?.orientation as
          | (ScreenOrientation & { unlock?: () => void })
          | undefined;
        orient?.unlock?.();
      } catch {
        // Ignore unsupported orientation unlock
      }
    };
  }, [visible]);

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
    if (!visible) return;
    setActiveSketchId((prev) => pickRandomSketchId(prev || sketchId));
  }, [liveBhajanId, sketchId, visible]);

  useEffect(() => {
    if (!visible || followStream || sessionMode || !activeStreamEntry?.id || deckItems.length <= 1) return;
    const matchedIdx = deckItems.findIndex((item) => item.bhajanId === activeStreamEntry.id);
    if (matchedIdx >= 0 && matchedIdx !== safeIdx) {
      setSlideIndex(matchedIdx);
    }
  }, [activeStreamEntry?.id, deckItems, followStream, safeIdx, sessionMode, visible]);

  useEffect(() => {
    if (!visible || !sessionMode || !onActiveSlotChange) return;
    onActiveSlotChange(activeItem?.slotId ?? null);
  }, [activeItem?.slotId, onActiveSlotChange, sessionMode, visible]);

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
  }, [liveBhajanId, visible]);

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

  const { isCompactMobile, isForcedLandscape, effectiveWidth, effectiveHeight } = useMemo(
    () => resolveMobileProjectorViewport(viewportWidth, viewportHeight),
    [viewportHeight, viewportWidth],
  );

  const stageDims = useMemo(
    () =>
      resolveProjectorStageDimensions({
        viewportWidth: effectiveWidth,
        viewportHeight: effectiveHeight,
        aspectRatio,
        chromeHeightPx: isCompactMobile ? 46 : 124,
        hasMeaning: Boolean(showMeaning && slide?.meaning),
        dualScript: Boolean(dualScript && secondarySet),
        lines: primarySet?.lines,
      }),
    [
      aspectRatio,
      dualScript,
      effectiveHeight,
      effectiveWidth,
      isCompactMobile,
      primarySet?.lines,
      secondarySet,
      showMeaning,
      slide?.meaning,
    ],
  );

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
  const fontSizePx = Math.max(14, Math.min(58, lyricsPlan.fontSizePx + fontOffset));

  useEffect(() => {
    setSlidePartIdx(0);
  }, [aspectRatio, dualScript, liveBhajanId, safeScriptIdx, visible]);

  useEffect(() => {
    if (!visible || !showMeaning) {
      setMeaningModalOpen(false);
    }
  }, [liveBhajanId, showMeaning, visible]);

  useEffect(() => {
    setMeaningModalOpen(false);
  }, [liveBhajanId]);

  const meaningBlurb = useMemo(
    () => truncateProjectorMeaning(slide?.meaning, isCompactMobile ? 95 : 150),
    [isCompactMobile, slide?.meaning],
  );

  const nextCue: SlideshowNextCue | null = useMemo(() => {
    if (followStream) {
      const nextEntry = upcomingStreamEntries[0];
      return nextEntry ? { title: nextEntry.title } : null;
    }
    if (safeIdx + 1 >= deckItems.length) return null;
    const nextItem = deckItems[safeIdx + 1];
    const nextEntry = entryMap.get(nextItem.bhajanId);
    const nextDetail = !nextItem.bhajanId.startsWith('custom:')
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
  }, [bhajanCache, deckItems, entryMap, followStream, safeIdx, upcomingStreamEntries]);

  const nextCueText = formatSlideshowNextCueText(nextCue);

  const goToSlide = useCallback(
    (nextIdx: number) => {
      if (deckItems.length <= 1) return;
      const wrapped = ((nextIdx % deckItems.length) + deckItems.length) % deckItems.length;
      setSlideIndex(wrapped);
      const targetItem = deckItems[wrapped];
      const targetEntry = targetItem ? entryMap.get(targetItem.bhajanId) : undefined;
      if (!sessionMode && targetEntry && onPlaySlideEntry) {
        onPlaySlideEntry(targetEntry);
      }
    },
    [deckItems, entryMap, onPlaySlideEntry, sessionMode],
  );

  const insertNextInDeck = useCallback(
    (newItem: SetlistItem, jumpImmediately = false) => {
      setDeckItems((prev) => {
        const next = [...prev];
        const insertAt = Math.min(next.length, safeIdx + 1);
        next.splice(insertAt, 0, newItem);
        if (jumpImmediately) {
          setSlideIndex(insertAt);
        }
        return next;
      });
      if (!newItem.bhajanId.startsWith('custom:')) {
        void ensureDetail(newItem.bhajanId);
      }
    },
    [ensureDetail, safeIdx],
  );

  const quickInsertResults = useMemo(() => {
    const q = quickInsertQuery.trim();
    if (!q) return [];
    return searchBhajanIndexEntries(catalogEntries, q, { limit: 6 }).results.map((r) => r.entry);
  }, [catalogEntries, quickInsertQuery]);

  const canStepDeck = followStream ? Boolean(onPrevTrack && onNextTrack) : deckItems.length > 1;
  const canStepSlides = canStepDeck || totalParts > 1;

  const handleStep = useCallback(
    (direction: -1 | 1) => {
      if (direction > 0 && safePartIdx + 1 < totalParts) {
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
    [deckItems.length, followStream, goToSlide, onNextTrack, onPrevTrack, safeIdx, safePartIdx, totalParts],
  );

  const artworkSource =
    theme.scheme === 'dark'
      ? SKETCH_DARK_MASK_ASSETS[activeSketchId]
      : SKETCH_MASK_ASSETS[activeSketchId];

  const webArtworkMaskStyle = useMemo<ViewStyle | null>(() => {
    if (Platform.OS !== 'web') return null;
    const uri = resolveMaskAssetUri(artworkSource);
    if (!uri) return null;
    const safeUrl = `url("${uri.replace(/"/g, '\\"')}")`;
    return {
      backgroundColor: theme.sketchInk,
      opacity: 0.9,
      maskImage: safeUrl,
      WebkitMaskImage: safeUrl,
      maskSize: 'contain',
      WebkitMaskSize: 'contain',
      maskRepeat: 'no-repeat',
      WebkitMaskRepeat: 'no-repeat',
      maskPosition: 'center',
      WebkitMaskPosition: 'center',
    } as unknown as ViewStyle;
  }, [artworkSource, theme.sketchInk]);

  if (!visible || !slide) return null;

  const uniqueCount = followStream
    ? Math.max(1, watchedIdsKey ? watchedIdsKey.split('|').filter(Boolean).length : 1)
    : new Set(deckItems.map((item) => item.bhajanId)).size;
  const allReady = cachedCount >= uniqueCount && slide.loaded;
  const isDeck = followStream || deckItems.length > 1;
  const showLineupBtn = !followStream && (deckItems.length > 1 || alternates.length > 0 || sessionMode);
  const sideBySideDual = Boolean(dualScript && secondarySet && stageDims.lyricsWidthPx >= 520);
  const headerDeckLabel = followStream
    ? streamPositionLabel || deckTitle || 'Live Projector'
    : isDeck
      ? `${deckTitle} · ${safeIdx + 1}/${deckItems.length}`
      : 'Big Lyrics View';

  const renderArtworkPortrait = (sizePx: number) => (
    <Pressable
      onPress={() => setActiveSketchId((prev) => pickRandomSketchId(prev))}
      accessibilityLabel="Change devotional Swami picture"
      style={[
        styles.artworkButton,
        {
          width: sizePx,
          height: sizePx,
        },
      ]}
    >
      {Platform.OS === 'web' && webArtworkMaskStyle ? (
        <View style={[{ width: sizePx, height: sizePx }, webArtworkMaskStyle]} />
      ) : (
        <Image
          source={artworkSource}
          resizeMode="contain"
          style={{ width: sizePx, height: sizePx, tintColor: theme.sketchInk, opacity: 0.9 }}
        />
      )}
    </Pressable>
  );

  const renderToolChips = () => (
    <View style={styles.railChipsWrap}>
      {lyricsSets.length > 3 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ flexDirection: 'row', gap: 6, alignItems: 'center', paddingVertical: 2 }}
          style={{ maxWidth: '100%' }}
        >
          {lyricsSets.map((setItem, idx) => {
            const active = idx === safeScriptIdx;
            return (
              <Pressable
                key={`${setItem.script}-${idx}`}
                onPress={() => setScriptIdx(idx)}
                style={[
                  styles.toolChip,
                  {
                    backgroundColor: active ? theme.accent : theme.surfaceRaised,
                    borderColor: active ? theme.accent : theme.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.toolChipText,
                    { color: active ? theme.accentText : theme.text },
                  ]}
                >
                  {formatLyricsSetLabel(setItem, 'short')}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : (
        lyricsSets.map((setItem, idx) => {
          const active = idx === safeScriptIdx;
          return (
            <Pressable
              key={`${setItem.script}-${idx}`}
              onPress={() => setScriptIdx(idx)}
              style={[
                styles.toolChip,
                {
                  backgroundColor: active ? theme.accent : theme.surfaceRaised,
                  borderColor: active ? theme.accent : theme.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.toolChipText,
                  { color: active ? theme.accentText : theme.text },
                ]}
              >
                {formatLyricsSetLabel(setItem, 'short')}
              </Text>
            </Pressable>
          );
        })
      )}

      {canDualScript ? (
        <Pressable
          onPress={() => setDualScript((v) => !v)}
          style={[
            styles.toolChip,
            {
              backgroundColor: dualScript ? theme.accent : theme.surfaceRaised,
              borderColor: dualScript ? theme.accent : theme.border,
            },
          ]}
        >
          <Text style={[styles.toolChipText, { color: dualScript ? theme.accentText : theme.text }]}>
            Dual
          </Text>
        </Pressable>
      ) : null}

      <Pressable
        onPress={() => setFontOffset((v) => Math.max(-10, v - 3))}
        style={[styles.toolChip, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}
      >
        <Text style={[styles.toolChipText, { color: theme.text }]}>A-</Text>
      </Pressable>
      <Pressable
        onPress={() => setFontOffset(0)}
        style={[styles.toolChip, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}
      >
        <Text style={[styles.toolChipText, { color: theme.text }]}>Auto</Text>
      </Pressable>
      <Pressable
        onPress={() => setFontOffset((v) => Math.min(22, v + 3))}
        style={[styles.toolChip, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}
      >
        <Text style={[styles.toolChipText, { color: theme.text }]}>A+</Text>
      </Pressable>

      {PROJECTOR_RATIO_OPTIONS.map((opt) => {
        const active = aspectRatio === opt.value;
        return (
          <Pressable
            key={`mob-ratio-${opt.value}`}
            onPress={() => {
              setAspectRatio(opt.value);
              setFontOffset(0);
            }}
            style={[
              styles.toolChip,
              {
                backgroundColor: active ? theme.accent : theme.surfaceRaised,
                borderColor: active ? theme.accent : theme.border,
              },
            ]}
          >
            <Text style={[styles.toolChipText, { color: active ? theme.accentText : theme.text }]}>
              {opt.label}
            </Text>
          </Pressable>
        );
      })}

      <Pressable
        onPress={() => setShowMeaning((v) => !v)}
        style={[
          styles.toolChip,
          {
            backgroundColor: showMeaning ? theme.activeIndicatorBg : theme.surfaceRaised,
            borderColor: showMeaning ? theme.accent : theme.border,
          },
        ]}
      >
        <Text style={[styles.toolChipText, { color: theme.text }]}>Meaning</Text>
      </Pressable>

      <Pressable
        onPress={() => setBlackout((v) => !v)}
        style={[
          styles.toolChip,
          {
            backgroundColor: blackout ? theme.accent : theme.surfaceRaised,
            borderColor: blackout ? theme.accent : theme.border,
          },
        ]}
      >
        <Text style={[styles.toolChipText, { color: blackout ? theme.accentText : theme.text }]}>
          {blackout ? 'Show' : 'Blackout'}
        </Text>
      </Pressable>

      {showLineupBtn ? (
        <Pressable
          onPress={() => {
            setControlsOpen(false);
            setLineupDrawerOpen((v) => !v);
          }}
          style={[
            styles.toolChip,
            {
              backgroundColor: lineupDrawerOpen ? theme.accent : theme.surfaceRaised,
              borderColor: lineupDrawerOpen ? theme.accent : theme.border,
            },
          ]}
        >
          <Text
            style={[
              styles.toolChipText,
              { color: lineupDrawerOpen ? theme.accentText : theme.text },
            ]}
          >
            ☰ Lineup
          </Text>
        </Pressable>
      ) : null}

      {onShareDeck ? (
        <Pressable
          onPress={() => onShareDeck({ items: deckItems, activeBhajanId: liveBhajanId })}
          style={[styles.toolChip, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}
        >
          <Text style={[styles.toolChipText, { color: theme.accent }]}>↗ Share</Text>
        </Pressable>
      ) : null}

      {slideRecordings.length > 1 && onSelectRecording && !liveBhajanId?.startsWith('custom:') ? (
        <Pressable
          onPress={() => {
            setControlsOpen(false);
            setVersionsModalOpen(true);
          }}
          style={[styles.toolChip, { backgroundColor: theme.surfaceRaised, borderColor: theme.accent }]}
          accessibilityLabel={`Switch audio or video version (${slideActiveRecIdx + 1} of ${slideRecordings.length})`}
        >
          <Text style={[styles.toolChipText, { color: theme.accent }]}>
            ♫ {slideActiveRecIdx + 1}/{slideRecordings.length}
          </Text>
        </Pressable>
      ) : null}

      {nextCueText ? (
        <View style={[styles.controlsNextCueRow, { borderTopColor: theme.border }]}>
          <Text numberOfLines={1} style={[styles.controlsNextCueText, { color: theme.textMuted }]}>
            {nextCueText}
          </Text>
        </View>
      ) : null}
    </View>
  );

  const renderMetaChips = () => (
    <View style={styles.metaWrap}>
      {slide.singerLabel ? (
        <View style={[styles.metaChip, { backgroundColor: theme.badgeSuccessBg }]}>
          <Text style={[styles.metaChipText, { color: theme.badgeSuccessText }]}>
            Lead: {slide.singerLabel}
          </Text>
        </View>
      ) : null}
      {slide.deity ? (
        <View style={[styles.metaChip, { backgroundColor: theme.chipBg }]}>
          <Text style={[styles.metaChipText, { color: theme.text }]}>{slide.deity}</Text>
        </View>
      ) : null}
      {slide.ragaName ? (
        <View style={[styles.metaChip, { backgroundColor: theme.chipBg }]}>
          <Text style={[styles.metaChipText, { color: theme.text }]}>
            Raga: {slide.ragaName}
          </Text>
        </View>
      ) : null}
      {slide.beat ? (
        <View style={[styles.metaChip, { backgroundColor: theme.chipBg }]}>
          <Text style={[styles.metaChipText, { color: theme.text }]}>
            Beat: {slide.beat}
          </Text>
        </View>
      ) : null}
      {slide.tempo ? (
        <View style={[styles.metaChip, { backgroundColor: theme.chipBg }]}>
          <Text style={[styles.metaChipText, { color: theme.text }]}>{slide.tempo}</Text>
        </View>
      ) : null}
      {slide.hasThirdSpeed ? (
        <View style={[styles.metaChip, { backgroundColor: withHexAlpha(theme.accent, 0.18) }]}>
          <Text style={[styles.metaChipText, { color: theme.accent }]}>3rd Speed</Text>
        </View>
      ) : null}
      {slide.customPitch ? (
        <View style={[styles.metaChip, { backgroundColor: theme.badgeSuccessBg }]}>
          <Text style={[styles.metaChipText, { color: theme.badgeSuccessText }]}>
            Pitch: {formatDualPitchLabel(slide.customPitch) || slide.customPitch}
          </Text>
        </View>
      ) : null}
      {!slide.customPitch && slide.gentsPitchRaw ? (
        <View
          style={[
            styles.metaChip,
            {
              backgroundColor:
                preferredPitchVoice === 'gents' ? theme.badgeSuccessBg : theme.chipBg,
            },
          ]}
        >
          <Text
            style={[
              styles.metaChipText,
              {
                color:
                  preferredPitchVoice === 'gents' ? theme.badgeSuccessText : theme.text,
              },
            ]}
          >
            Gents: {slide.gentsPitchRaw}
          </Text>
        </View>
      ) : null}
      {!slide.customPitch && slide.ladiesPitchRaw ? (
        <View
          style={[
            styles.metaChip,
            {
              backgroundColor:
                preferredPitchVoice === 'ladies' ? theme.badgeSuccessBg : theme.chipBg,
            },
          ]}
        >
          <Text
            style={[
              styles.metaChipText,
              {
                color:
                  preferredPitchVoice === 'ladies' ? theme.badgeSuccessText : theme.text,
              },
            ]}
          >
            Ladies: {slide.ladiesPitchRaw}
          </Text>
        </View>
      ) : null}
    </View>
  );

  const renderLyricsColumns = () => {
    const primaryCols = activePage?.primaryColumns ?? (primarySet ? [primarySet.lines] : []);
    const pageSecondaryLines = activePage?.secondaryLines ?? (dualScript && secondarySet ? secondarySet.lines : null);
    const hasPrimaryLines = primaryCols.some((col) => col.some((l) => l.trim().length > 0));
    if (!primarySet || !hasPrimaryLines) {
      return (
        <Text style={[styles.emptyHint, { color: theme.textMuted }]}>
          {slide.loaded ? 'Lyrics are not yet added for this bhajan.' : 'Loading bhajan lyrics…'}
        </Text>
      );
    }

    if (dualScript && secondarySet && pageSecondaryLines) {
      return (
        <View style={[styles.lyricsGrid, sideBySideDual ? styles.lyricsGridDual : undefined]}>
          <View style={sideBySideDual ? styles.lyricsColDual : undefined}>
            <Text style={[styles.colHeader, { color: theme.textMuted }]}>
              {formatLyricsSetLabel(primarySet, 'full')}
              {totalParts > 1 ? ` · Part ${safePartIdx + 1}/${totalParts}` : ''}
            </Text>
            {(primaryCols[0] ?? []).map((line, i) => (
              <Text
                key={`p-${safePartIdx}-${i}-${line}`}
                style={[
                  styles.lyricLine,
                  {
                    color: theme.text,
                    fontSize: fontSizePx,
                    lineHeight: Math.round(fontSizePx * 1.42),
                  },
                ]}
              >
                {line.trim() ? line : ' '}
              </Text>
            ))}
          </View>

          <View
            style={[
              sideBySideDual ? styles.lyricsColDual : styles.secondaryStackedCol,
              !sideBySideDual ? { borderTopColor: theme.border } : undefined,
            ]}
          >
            <Text style={[styles.colHeader, { color: theme.textMuted }]}>
              {formatLyricsSetLabel(secondarySet, 'full')}
              {totalParts > 1 ? ` · Part ${safePartIdx + 1}/${totalParts}` : ''}
            </Text>
            {pageSecondaryLines.map((line, i) => (
              <Text
                key={`s-${safePartIdx}-${i}-${line}`}
                style={[
                  styles.lyricLine,
                  {
                    color: theme.text,
                    fontSize: fontSizePx,
                    lineHeight: Math.round(fontSizePx * 1.42),
                  },
                ]}
              >
                {line.trim() ? line : ' '}
              </Text>
            ))}
          </View>
        </View>
      );
    }

    if (primaryCols.length === 2) {
      return (
        <View style={[styles.lyricsGrid, styles.lyricsGridDual]}>
          {primaryCols.map((col, colIdx) => (
            <View
              key={`auto-col-${safePartIdx}-${colIdx}`}
              style={[
                styles.lyricsColDual,
                colIdx === 0 ? { borderRightWidth: 1, borderRightColor: withHexAlpha(theme.border, 0.7), paddingRight: 10 } : undefined,
              ]}
            >
              {col.map((line, i) => (
                <Text
                  key={`ac-${safePartIdx}-${colIdx}-${i}-${line}`}
                  style={[
                    styles.lyricLine,
                    {
                      color: theme.text,
                      fontSize: fontSizePx,
                      lineHeight: Math.round(fontSizePx * 1.42),
                    },
                  ]}
                >
                  {line.trim() ? line : ' '}
                </Text>
              ))}
            </View>
          ))}
        </View>
      );
    }

    return (
      <View style={styles.lyricsGrid}>
        {(primaryCols[0] ?? []).map((line, i) => (
          <Text
            key={`p-${safePartIdx}-${i}-${line}`}
            style={[
              styles.lyricLine,
              {
                color: theme.text,
                fontSize: fontSizePx,
                lineHeight: Math.round(fontSizePx * 1.42),
              },
            ]}
          >
            {line.trim() ? line : ' '}
          </Text>
        ))}
      </View>
    );
  };

  const landscapeStageContent = (
    <View
      style={[
        styles.innerContainer,
        { backgroundColor: theme.bg },
        isForcedLandscape
          ? {
              width: effectiveWidth,
              height: effectiveHeight,
              transform: [{ rotate: '90deg' }],
              paddingTop: safeInsets.left,
              paddingBottom: safeInsets.right,
              paddingRight: safeInsets.top,
              paddingLeft: safeInsets.bottom,
            }
          : styles.innerFullSize,
      ]}
    >
      {/* Unified Compact Top Transport + Controls + Close Bar */}
      <View
        style={[
          styles.topBar,
          isCompactMobile ? styles.topBarCompact : undefined,
          { backgroundColor: theme.surface, borderBottomColor: theme.border },
        ]}
      >
        <View style={styles.topTransportRow}>
          {canStepSlides ? (
            <Pressable
              onPress={() => handleStep(-1)}
              style={[styles.topActionBtn, { borderColor: theme.border, backgroundColor: theme.surfaceRaised }]}
              accessibilityLabel="Previous bhajan"
            >
              <Text style={[styles.topActionText, { color: theme.text }]}>◀</Text>
            </Pressable>
          ) : null}

          {sessionMode && liveEntry && onPlaySlideEntry ? (
            <Pressable
              onPress={() => {
                if (isLiveStreamSlide && onTogglePlayPause) onTogglePlayPause();
                else onPlaySlideEntry(liveEntry);
              }}
              style={[styles.topActionBtn, { borderColor: theme.accent, backgroundColor: theme.accent }]}
              accessibilityLabel={isLiveStreamSlide && isPlaying ? 'Pause practice audio' : 'Play practice audio'}
            >
              <Text style={[styles.topActionText, { color: theme.accentText }]}>
                {isLiveStreamSlide && isPlaying ? '⏸' : '▶'}
              </Text>
            </Pressable>
          ) : onTogglePlayPause ? (
            <Pressable
              onPress={onTogglePlayPause}
              style={[styles.topActionBtn, { borderColor: theme.accent, backgroundColor: theme.accent }]}
              accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
            >
              <Text style={[styles.topActionText, { color: theme.accentText }]}>
                {isPlaying ? '⏸' : '▶'}
              </Text>
            </Pressable>
          ) : null}

          {canStepSlides ? (
            <Pressable
              onPress={() => handleStep(1)}
              style={[styles.topActionBtn, { borderColor: theme.accent, backgroundColor: theme.accent }]}
              accessibilityLabel="Next bhajan"
            >
              <Text style={[styles.topActionText, { color: theme.accentText }]}>▶▶</Text>
            </Pressable>
          ) : null}

          {lyricsSets.length > 1 ? (
            <Pressable
              onPress={() => setScriptIdx((idx) => (idx + 1) % lyricsSets.length)}
              style={[styles.topActionBtn, { borderColor: theme.border, backgroundColor: theme.surfaceRaised }]}
              accessibilityLabel="Switch lyrics script"
            >
              <Text style={[styles.topActionText, { color: theme.text }]}>
                {primarySet ? formatLyricsSetLabel(primarySet, 'short') : 'Script'}
              </Text>
            </Pressable>
          ) : null}

          {totalParts > 1 ? (
            <View style={[styles.statusBadge, { backgroundColor: withHexAlpha(theme.accent, 0.16) }]}>
              <Text style={[styles.statusBadgeText, { color: theme.accent }]}>
                Part {safePartIdx + 1}/{totalParts}
              </Text>
            </View>
          ) : null}
        </View>

        {!isCompactMobile ? (
          <View style={styles.topCenterMeta}>
            <Text numberOfLines={1} style={[styles.deckTitle, { color: theme.text }]}>
              {headerDeckLabel}
            </Text>
            <View style={[styles.statusBadge, { backgroundColor: theme.badgeSuccessBg }]}>
              <Text style={[styles.statusBadgeText, { color: theme.badgeSuccessText }]}>
                {allReady
                  ? `Offline · ${uniqueCount}/${uniqueCount}`
                  : `Caching ${cachedCount}/${uniqueCount}…`}
              </Text>
            </View>
          </View>
        ) : null}

        <View style={styles.topRightRow}>
          <Pressable
            onPress={() => setControlsOpen((v) => !v)}
            style={[
              styles.topActionBtn,
              {
                borderColor: controlsOpen ? theme.accent : theme.border,
                backgroundColor: controlsOpen ? theme.accent : theme.surfaceRaised,
              },
            ]}
            accessibilityLabel="Toggle projector controls"
          >
            <Text style={[styles.topActionText, { color: controlsOpen ? theme.accentText : theme.text }]}>
              ⚙ Controls
            </Text>
          </Pressable>

          <Pressable
            onPress={handleClose}
            style={[
              styles.topActionBtn,
              { borderColor: theme.danger, backgroundColor: theme.dangerBg },
            ]}
            accessibilityLabel="Close projector"
          >
            <Text style={[styles.topActionText, { color: theme.danger }]}>✕ Close</Text>
          </Pressable>
        </View>
      </View>

      {controlsOpen ? (
        <View
          style={[
            styles.controlsPopover,
            { backgroundColor: theme.surface, borderColor: theme.borderStrong },
          ]}
        >
          {renderToolChips()}
        </View>
      ) : null}

      {/* Main Projector Stage: Full-Width Top Title + Left Borderless Swami Portrait + Right Lyrics */}
      <Pressable
        style={[
          styles.stageArea,
          isCompactMobile ? styles.stageAreaCompact : undefined,
        ]}
        onPress={() => {
          if (controlsOpen) setControlsOpen(false);
        }}
      >
        {blackout ? (
          <View style={styles.landscapeBlackoutStage}>
            <Text style={[styles.blackoutOm, { color: theme.accent }]}>ॐ</Text>
            <Text style={[styles.blackoutHint, { color: theme.textMuted }]}>Om Sai Ram</Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <DevotionalButton
                theme={theme}
                variant="primary"
                size="sm"
                onPress={() => setBlackout(false)}
              >
                <Text style={{ color: theme.accentText, fontWeight: '700' }}>Show Lyrics</Text>
              </DevotionalButton>
              <DevotionalButton theme={theme} variant="secondary" size="sm" onPress={handleClose}>
                <Text style={{ color: theme.text, fontWeight: '700' }}>✕ Close</Text>
              </DevotionalButton>
            </View>
          </View>
        ) : (
          <View
            style={[
              styles.stageCard,
              isCompactMobile ? styles.stageCardCompact : undefined,
              {
                backgroundColor: theme.surface,
                borderColor: theme.borderStrong,
              },
              aspectRatio !== 'auto'
                ? {
                    width: stageDims.frameWidthPx,
                    height: stageDims.frameHeightPx,
                    flex: 0,
                  }
                : styles.stageCardFluid,
            ]}
          >
            <View
              style={[
                styles.stageHead,
                isCompactMobile ? styles.stageHeadCompact : undefined,
                { borderBottomColor: theme.border },
              ]}
            >
              <Text
                numberOfLines={2}
                style={[
                  styles.stageTitle,
                  isCompactMobile ? styles.stageTitleCompact : undefined,
                  { color: theme.text },
                ]}
              >
                {slide.title}
              </Text>
              {renderMetaChips()}
              {scriptFallbackNotice ? (
                <Text style={{ color: theme.textMuted, fontSize: 11.5, marginTop: 4 }}>
                  {scriptFallbackNotice}
                </Text>
              ) : null}
            </View>

            <View style={styles.stageSplitBody}>
              <View style={[styles.artworkCol, { width: stageDims.artworkColPx }]}>
                {renderArtworkPortrait(stageDims.artworkSizePx)}
              </View>

              <ScrollView
                style={styles.lyricsScrollCol}
                contentContainerStyle={styles.lyricsScrollContent}
                showsVerticalScrollIndicator={false}
              >
                <View style={{ flex: 1 }} />
                {renderLyricsColumns()}
                <View style={{ flex: 1 }} />
              </ScrollView>
            </View>

            {showMeaning && slide.meaning && meaningBlurb.text ? (
              <View style={[styles.meaningWrap, { borderTopColor: theme.border }]}>
                <Text
                  style={[
                    styles.meaningText,
                    isCompactMobile ? styles.meaningTextCompact : undefined,
                    { color: theme.textMuted },
                  ]}
                >
                  Meaning: {meaningBlurb.text}
                </Text>
                {meaningBlurb.isTruncated ? (
                  <Pressable
                    onPress={() => setMeaningModalOpen(true)}
                    style={[
                      styles.meaningMoreBtn,
                      { borderColor: theme.accent, backgroundColor: withHexAlpha(theme.accent, 0.12) },
                    ]}
                  >
                    <Text style={[styles.meaningMoreText, { color: theme.accent }]}>Read more</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {meaningModalOpen && slide.meaning ? (
              <View
                style={[
                  styles.meaningCalloutBackdrop,
                  { backgroundColor: withHexAlpha(theme.bg, 0.88) },
                ]}
              >
                <View
                  style={[
                    styles.meaningCalloutCard,
                    { backgroundColor: theme.surface, borderColor: theme.borderStrong },
                  ]}
                >
                  <Text style={[styles.meaningCalloutTitle, { color: theme.accent }]}>
                    Meaning · {slide.title}
                  </Text>
                  <ScrollView style={{ maxHeight: Math.max(120, effectiveHeight * 0.48) }}>
                    <Text style={[styles.meaningCalloutBody, { color: theme.text }]}>
                      {slide.meaning}
                    </Text>
                  </ScrollView>
                  <View style={styles.meaningCalloutActions}>
                    <DevotionalButton
                      theme={theme}
                      variant="primary"
                      size="sm"
                      onPress={() => setMeaningModalOpen(false)}
                    >
                      <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 13 }}>
                        ← Go back to Slide
                      </Text>
                    </DevotionalButton>
                  </View>
                </View>
              </View>
            ) : null}
          </View>
        )}
      </Pressable>

      {!isCompactMobile ? (
        <View
          style={[
            styles.bottomBar,
            { backgroundColor: theme.surface, borderTopColor: theme.border },
          ]}
        >
          <View style={styles.bottomLeftActions}>
            {canStepSlides ? (
              <DevotionalButton
                theme={theme}
                variant="secondary"
                size="sm"
                disabled={!canStepDeck && safePartIdx === 0}
                onPress={() => handleStep(-1)}
              >
                <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>
                  {safePartIdx > 0 ? `◀ Part ${safePartIdx}` : '◀ Prev'}
                </Text>
              </DevotionalButton>
            ) : null}
            {sessionMode && liveEntry && onPlaySlideEntry ? (
              <DevotionalButton
                theme={theme}
                variant="secondary"
                size="sm"
                onPress={() => {
                  if (isLiveStreamSlide && onTogglePlayPause) onTogglePlayPause();
                  else onPlaySlideEntry(liveEntry);
                }}
              >
                <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>
                  {isLiveStreamSlide && isPlaying ? '⏸ Practice' : '▶ Practice'}
                </Text>
              </DevotionalButton>
            ) : onTogglePlayPause ? (
              <DevotionalButton
                theme={theme}
                variant="primary"
                size="sm"
                onPress={onTogglePlayPause}
              >
                <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 13 }}>
                  {isPlaying ? '⏸ Pause' : '▶ Play'}
                </Text>
              </DevotionalButton>
            ) : null}
            {canStepSlides ? (
              <DevotionalButton
                theme={theme}
                variant="secondary"
                size="sm"
                disabled={!canStepDeck && safePartIdx + 1 >= totalParts}
                onPress={() => handleStep(1)}
              >
                <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>
                  {safePartIdx + 1 < totalParts ? `Part ${safePartIdx + 2} ▶` : 'Next ▶'}
                </Text>
              </DevotionalButton>
            ) : null}
          </View>
          {nextCueText ? (
            <Text numberOfLines={1} style={[styles.nextCueText, { color: theme.text }]}>
              {nextCueText}
            </Text>
          ) : null}
        </View>
      ) : null}

      {lineupDrawerOpen ? (
        <View
          style={[
            styles.lineupOverlay,
            { backgroundColor: withHexAlpha(theme.surface, 0.97), borderColor: theme.borderStrong },
          ]}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: theme.text, fontWeight: '700', fontSize: 15 }}>
              Lineup &amp; Quick Jump ({deckItems.length})
            </Text>
            <DevotionalButton
              theme={theme}
              variant="secondary"
              size="sm"
              onPress={() => setLineupDrawerOpen(false)}
            >
              <Text style={{ color: theme.text, fontWeight: '700' }}>✕</Text>
            </DevotionalButton>
          </View>
          <ScrollView style={{ maxHeight: 240 }} contentContainerStyle={{ gap: 6 }}>
            {deckItems.map((it, idx) => {
              const title = entryMap.get(it.bhajanId)?.title || it.titleFallback || it.bhajanId;
              const active = idx === safeIdx;
              return (
                <Pressable
                  key={`${it.slotId || it.bhajanId}-${idx}`}
                  onPress={() => {
                    setSlideIndex(idx);
                    setLineupDrawerOpen(false);
                  }}
                  style={[
                    styles.lineupRow,
                    {
                      backgroundColor: active ? theme.accent : theme.surfaceRaised,
                      borderColor: active ? theme.accent : theme.border,
                    },
                  ]}
                >
                  <Text style={{ color: active ? theme.accentText : theme.text, fontWeight: '700', fontSize: 13 }}>
                    {idx + 1}. {title}
                  </Text>
                  {(it.singerLabel || it.customPitch) ? (
                    <Text style={{ color: active ? theme.accentText : theme.textMuted, fontSize: 11.5 }}>
                      {[it.singerLabel, it.customPitch].filter(Boolean).join(' · ')}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
            {alternates.length > 0 ? (
              <View style={{ marginTop: 8, gap: 6 }}>
                <Text style={{ color: theme.accent, fontWeight: '700', fontSize: 12.5 }}>
                  Standby Alternates (Insert Next)
                </Text>
                {alternates.map((alt, i) => (
                  <Pressable
                    key={`malt-${alt.slotId || alt.bhajanId}-${i}`}
                    onPress={() => {
                      insertNextInDeck(alt, true);
                      setLineupDrawerOpen(false);
                    }}
                    style={[styles.lineupRow, { backgroundColor: theme.bg, borderColor: theme.border }]}
                  >
                    <Text style={{ color: theme.text, fontWeight: '600', fontSize: 12.5 }}>
                      + {alt.titleFallback || entryMap.get(alt.bhajanId)?.title || alt.bhajanId}
                      {alt.singerLabel ? ` (${alt.singerLabel})` : ''}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <View style={{ marginTop: 8, gap: 6 }}>
              <Text style={{ color: theme.accent, fontWeight: '700', fontSize: 12.5 }}>
                + Quick-Insert Impromptu Bhajan
              </Text>
              <TextInput
                value={quickInsertQuery}
                onChangeText={setQuickInsertQuery}
                placeholder="Search catalog to insert & project…"
                placeholderTextColor={theme.textMuted}
                style={[
                  styles.quickInsertInput,
                  { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg },
                ]}
              />
              {quickInsertResults.map((entry) => (
                <Pressable
                  key={`mqi-${entry.id}`}
                  onPress={() => {
                    insertNextInDeck(
                      {
                        bhajanId: entry.id,
                        titleFallback: entry.title,
                        deity: entry.deity,
                        ragaName: entry.ragaName,
                        beat: entry.beat,
                        tempo: entry.tempo,
                      },
                      true,
                    );
                    setQuickInsertQuery('');
                    setLineupDrawerOpen(false);
                  }}
                  style={[styles.lineupRow, { backgroundColor: theme.bg, borderColor: theme.border }]}
                >
                  <Text style={{ color: theme.text, fontWeight: '600', fontSize: 12.5 }}>
                    + {entry.title}
                  </Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        </View>
      ) : null}

      {liveBhajanId && !liveBhajanId.startsWith('custom:') && onSelectRecording ? (
        <RecordingVersionsModal
          mode="inline"
          visible={versionsModalOpen}
          onClose={() => setVersionsModalOpen(false)}
          theme={theme}
          bhajanTitle={slide.title}
          recordings={slideRecordings}
          activeRecordingId={slideActiveRecId}
          defaultRecordingId={slideDefaultRecId}
          onSelectRecording={(recId) => onSelectRecording(liveBhajanId, recId)}
        />
      ) : null}
    </View>
  );

  return (
    <Modal
      visible={visible}
      animationType="fade"
      supportedOrientations={['landscape', 'portrait']}
      onRequestClose={handleClose}
    >
      <View style={[styles.outerBackdrop, { backgroundColor: theme.bg }]}>
        {isForcedLandscape ? (
          landscapeStageContent
        ) : (
          <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg, width: '100%' }]}>
            {landscapeStageContent}
          </SafeAreaView>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  outerBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  safe: { flex: 1 },
  innerContainer: {
    overflow: 'hidden',
    position: 'relative',
  },
  innerFullSize: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  topBarCompact: {
    paddingHorizontal: 18,
    paddingVertical: 5,
  },
  topTransportRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  topCenterMeta: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minWidth: 0,
  },
  topRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  topActionBtn: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topActionText: {
    fontSize: 12,
    fontWeight: '700',
  },
  deckTitle: { fontSize: 13.5, fontWeight: '700' },
  statusBadge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  statusBadgeText: { fontSize: 11, fontWeight: '700' },
  controlsPopover: {
    position: 'absolute',
    top: 44,
    left: 14,
    right: 14,
    zIndex: 35,
    borderWidth: 1,
    borderRadius: 14,
    padding: 10,
    maxHeight: 220,
  },
  railChipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  toolChip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  toolChipText: { fontSize: 11.5, fontWeight: '600' },
  controlsNextCueRow: {
    width: '100%',
    paddingTop: 6,
    marginTop: 2,
    borderTopWidth: 1,
  },
  controlsNextCueText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  stageArea: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
  },
  stageAreaCompact: {
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  stageCard: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 14,
    gap: 8,
  },
  stageCardCompact: {
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 5,
  },
  stageCardFluid: {
    flex: 1,
    width: '100%',
    maxWidth: 1240,
  },
  stageHead: {
    paddingBottom: 6,
    borderBottomWidth: 1,
    alignItems: 'center',
    gap: 5,
  },
  stageHeadCompact: {
    paddingBottom: 4,
    gap: 3,
  },
  stageTitle: { fontSize: 20, fontWeight: '700', textAlign: 'center' },
  stageTitleCompact: { fontSize: 16 },
  metaWrap: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 4 },
  metaChip: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  metaChipText: { fontSize: 10.5, fontWeight: '600' },
  stageSplitBody: {
    flex: 1,
    minHeight: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  artworkCol: {
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
  },
  artworkButton: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  lyricsScrollCol: {
    flex: 1,
    minWidth: 0,
    height: '100%',
  },
  lyricsScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingVertical: 2,
  },
  lyricsGrid: { gap: 10 },
  lyricsGridDual: { flexDirection: 'row', alignItems: 'flex-start', gap: 16 },
  lyricsColDual: { flex: 1 },
  secondaryStackedCol: { paddingTop: 8, borderTopWidth: 1 },
  colHeader: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 1,
    textAlign: 'center',
    marginBottom: 4,
  },
  lyricLine: { textAlign: 'center', fontWeight: '600', marginBottom: 3 },
  emptyHint: { fontSize: 14, textAlign: 'center', paddingVertical: 16 },
  meaningWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingTop: 6,
    borderTopWidth: 1,
  },
  meaningText: {
    fontSize: 12.5,
    lineHeight: 17,
    textAlign: 'center',
    flexShrink: 1,
  },
  meaningTextCompact: {
    fontSize: 11,
    lineHeight: 15,
  },
  meaningMoreBtn: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 2,
  },
  meaningMoreText: {
    fontSize: 11,
    fontWeight: '700',
  },
  meaningCalloutBackdrop: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 55,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  },
  meaningCalloutCard: {
    width: '100%',
    maxWidth: 560,
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  meaningCalloutTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  meaningCalloutBody: {
    fontSize: 15,
    lineHeight: 22,
  },
  meaningCalloutActions: {
    alignItems: 'flex-end',
    paddingTop: 4,
  },
  landscapeBlackoutStage: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  blackoutOm: { fontSize: 78, fontWeight: '700' },
  blackoutHint: { fontSize: 14 },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderTopWidth: 1,
  },
  bottomLeftActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  nextCueText: { fontSize: 12, fontWeight: '700', textAlign: 'right', flex: 1 },
  lineupOverlay: {
    position: 'absolute',
    right: 14,
    left: 14,
    top: 46,
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 8,
    zIndex: 40,
  },
  lineupRow: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 2,
  },
  quickInsertInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: 13,
  },
});
