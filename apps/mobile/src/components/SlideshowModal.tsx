import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  buildSlideshowSlide,
  computeAutoProjectorFontSize,
  DEFAULT_SKETCH_ID,
  pickPreferredLyricsSetIndex,
  pickStreamRecording,
  resolveSecondaryScriptIndex,
  resolveSlideshowLayout,
  withHexAlpha,
  type Bhajan,
  type BhajanIndexEntry,
  type DevotionalSketchId,
  type DevotionalThemeDefinition,
  type PreferredScriptPreference,
  type SetlistItem,
  type StreamMediaMode,
  type UserPitchVoicePreference,
} from '@bhajami/shared';
import { DevotionalButton } from './DevotionalButton';
import { RecordingVersionsModal } from './RecordingVersionsModal';
import { SketchBackdrop } from './SketchBackdrop';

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
  activeStreamEntry?: BhajanIndexEntry | null;
  upcomingStreamEntries?: readonly BhajanIndexEntry[];
  streamPositionLabel?: string | null;
  onPrevTrack?: () => void;
  onNextTrack?: () => void;
  activeStreamRecordingId?: string | null;
  streamMediaMode?: StreamMediaMode;
  onSelectRecording?: (bhajanId: string, recordingId: string) => void;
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
  activeStreamEntry = null,
  upcomingStreamEntries = [],
  streamPositionLabel = null,
  onPrevTrack,
  onNextTrack,
  activeStreamRecordingId = null,
  streamMediaMode = 'audio',
  onSelectRecording,
}: SlideshowModalProps) {
  const { width: viewportWidth, height: viewportHeight } = useWindowDimensions();
  const [slideIndex, setSlideIndex] = useState(0);
  const [scriptIdx, setScriptIdx] = useState(0);
  const [dualScript, setDualScript] = useState(false);
  const [showMeaning, setShowMeaning] = useState(showMeaningDefault);
  const [fontOffset, setFontOffset] = useState(0);
  const [blackout, setBlackout] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [versionsModalOpen, setVersionsModalOpen] = useState(false);
  const [cachedCount, setCachedCount] = useState(0);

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
    setShowMeaning(showMeaningDefault);
    setBlackout(false);
    setRailCollapsed(false);
    setFontOffset(0);
  }, [initialIndex, items.length, showMeaningDefault, visible]);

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

  // Screen wake lock when running on Expo Web
  useEffect(() => {
    if (!visible || Platform.OS !== 'web') return;
    const nav = globalThis.navigator as
      | (Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        })
      | undefined;
    if (!nav || !('wakeLock' in nav)) return;

    let active = true;
    let sentinel: { release: () => Promise<void> } | null = null;
    void nav.wakeLock
      ?.request('screen')
      .then((res) => {
        if (!active) void res.release().catch(() => {});
        else sentinel = res;
      })
      .catch(() => {});

    return () => {
      active = false;
      if (sentinel) void sentinel.release().catch(() => {});
    };
  }, [visible]);

  const safeIdx = items.length > 0 ? Math.max(0, Math.min(items.length - 1, slideIndex)) : 0;
  const activeItem = !followStream ? items[safeIdx] ?? null : null;
  const liveEntry = followStream
    ? activeStreamEntry
    : activeItem
      ? entryMap.get(activeItem.bhajanId) ?? null
      : null;
  const liveBhajanId = followStream ? activeStreamEntry?.id ?? null : activeItem?.bhajanId ?? null;
  const liveDetail = liveBhajanId ? bhajanCache[liveBhajanId] ?? null : null;

  useEffect(() => {
    if (!visible || followStream || !activeStreamEntry?.id || items.length <= 1) return;
    const matchedIdx = items.findIndex((item) => item.bhajanId === activeStreamEntry.id);
    if (matchedIdx >= 0 && matchedIdx !== safeIdx) {
      setSlideIndex(matchedIdx);
    }
  }, [activeStreamEntry?.id, followStream, items, safeIdx, visible]);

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
  const secondaryScriptIdx = dualScript
    ? resolveSecondaryScriptIndex(lyricsSets, safeScriptIdx)
    : null;
  const secondarySet =
    secondaryScriptIdx !== null ? lyricsSets[secondaryScriptIdx] ?? null : null;

  const layout = useMemo(
    () =>
      resolveSlideshowLayout({
        viewportWidth,
        viewportHeight,
        railCollapsed,
      }),
    [railCollapsed, viewportHeight, viewportWidth],
  );

  const isLandscapeSplit = layout.mode === 'landscape_split';

  const autoFontSize = useMemo(
    () =>
      computeAutoProjectorFontSize(primarySet?.lines ?? [], {
        viewportWidth,
        viewportHeight,
        stageWidth: layout.stageWidthPx,
        stageHeight: layout.stageHeightPx,
        landscapeSplit: isLandscapeSplit,
        dualScript: Boolean(dualScript && secondarySet),
      }),
    [
      dualScript,
      isLandscapeSplit,
      layout.stageHeightPx,
      layout.stageWidthPx,
      primarySet?.lines,
      secondarySet,
      viewportHeight,
      viewportWidth,
    ],
  );
  const fontSizePx = Math.max(18, Math.min(58, autoFontSize + fontOffset));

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

  if (!visible || !slide) return null;

  const uniqueCount = followStream
    ? Math.max(1, watchedIdsKey ? watchedIdsKey.split('|').filter(Boolean).length : 1)
    : new Set(items.map((item) => item.bhajanId)).size;
  const allReady = cachedCount >= uniqueCount && slide.loaded;
  const isDeck = followStream || items.length > 1;
  const sideBySide = Boolean(dualScript && secondarySet && layout.allowDualSideBySide);
  const headerDeckLabel = followStream
    ? streamPositionLabel || deckTitle || 'Live Projector'
    : isDeck
      ? `${deckTitle} · ${safeIdx + 1}/${items.length}`
      : 'Big Lyrics View';

  const renderToolChips = (compactWrap = false) => (
    <View style={compactWrap ? styles.railChipsWrap : styles.toolbarScroll}>
      {lyricsSets.map((setItem, idx) => {
        const active = idx === safeScriptIdx;
        return (
          <Pressable
            key={`${setItem.script}-${idx}`}
            onPress={() => setScriptIdx(idx)}
            style={[
              styles.toolChip,
              compactWrap ? styles.toolChipCompact : undefined,
              {
                backgroundColor: active ? theme.accent : theme.surface,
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
              {setItem.script}
            </Text>
          </Pressable>
        );
      })}

      {lyricsSets.length > 1 && (
        <Pressable
          onPress={() => setDualScript((v) => !v)}
          style={[
            styles.toolChip,
            compactWrap ? styles.toolChipCompact : undefined,
            {
              backgroundColor: dualScript ? theme.accent : theme.surface,
              borderColor: dualScript ? theme.accent : theme.border,
            },
          ]}
        >
          <Text
            style={[
              styles.toolChipText,
              { color: dualScript ? theme.accentText : theme.text },
            ]}
          >
            Dual
          </Text>
        </Pressable>
      )}

      <Pressable
        onPress={() => setFontOffset((v) => Math.max(-10, v - 3))}
        style={[
          styles.toolChip,
          compactWrap ? styles.toolChipCompact : undefined,
          { backgroundColor: theme.surface, borderColor: theme.border },
        ]}
      >
        <Text style={[styles.toolChipText, { color: theme.text }]}>A-</Text>
      </Pressable>
      <Pressable
        onPress={() => setFontOffset(0)}
        style={[
          styles.toolChip,
          compactWrap ? styles.toolChipCompact : undefined,
          { backgroundColor: theme.surface, borderColor: theme.border },
        ]}
      >
        <Text style={[styles.toolChipText, { color: theme.text }]}>Auto</Text>
      </Pressable>
      <Pressable
        onPress={() => setFontOffset((v) => Math.min(22, v + 3))}
        style={[
          styles.toolChip,
          compactWrap ? styles.toolChipCompact : undefined,
          { backgroundColor: theme.surface, borderColor: theme.border },
        ]}
      >
        <Text style={[styles.toolChipText, { color: theme.text }]}>A+</Text>
      </Pressable>

      <Pressable
        onPress={() => setShowMeaning((v) => !v)}
        style={[
          styles.toolChip,
          compactWrap ? styles.toolChipCompact : undefined,
          {
            backgroundColor: showMeaning ? theme.activeIndicatorBg : theme.surface,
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
          compactWrap ? styles.toolChipCompact : undefined,
          {
            backgroundColor: blackout ? theme.accent : theme.surface,
            borderColor: blackout ? theme.accent : theme.border,
          },
        ]}
      >
        <Text
          style={[
            styles.toolChipText,
            { color: blackout ? theme.accentText : theme.text },
          ]}
        >
          {blackout ? 'Show' : 'Blackout'}
        </Text>
      </Pressable>

      {slideRecordings.length > 1 && onSelectRecording ? (
        <Pressable
          onPress={() => setVersionsModalOpen(true)}
          style={[
            styles.toolChip,
            compactWrap ? styles.toolChipCompact : undefined,
            {
              backgroundColor: theme.surfaceRaised,
              borderColor: theme.accent,
            },
          ]}
          accessibilityLabel={`Switch audio or video version (${slideActiveRecIdx + 1} of ${slideRecordings.length})`}
        >
          <Text style={[styles.toolChipText, { color: theme.accent }]}>
            ♫ {slideActiveRecIdx + 1}/{slideRecordings.length}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );

  const renderMetaChips = (alignLeft = false) => (
    <View style={[styles.metaWrap, alignLeft ? styles.metaWrapLeft : undefined]}>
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
      {slide.customPitch ? (
        <View style={[styles.metaChip, { backgroundColor: theme.badgeSuccessBg }]}>
          <Text style={[styles.metaChipText, { color: theme.badgeSuccessText }]}>
            Pitch: {slide.customPitch}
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

  const renderLyricsColumns = () =>
    primarySet && primarySet.lines.length > 0 ? (
      <View style={[styles.lyricsGrid, sideBySide ? styles.lyricsGridDual : undefined]}>
        <View style={sideBySide ? styles.lyricsColDual : undefined}>
          {dualScript && secondarySet ? (
            <Text style={[styles.colHeader, { color: theme.textMuted }]}>
              {primarySet.script.toUpperCase()}
            </Text>
          ) : null}
          {primarySet.lines.map((line, i) => (
            <Text
              key={`p-${i}-${line}`}
              style={[
                styles.lyricLine,
                {
                  color: theme.text,
                  fontSize: fontSizePx,
                  lineHeight: Math.round(fontSizePx * 1.4),
                },
              ]}
            >
              {line}
            </Text>
          ))}
        </View>

        {dualScript && secondarySet ? (
          <View
            style={[
              sideBySide ? styles.lyricsColDual : styles.secondaryStackedCol,
              !sideBySide ? { borderTopColor: theme.border } : undefined,
            ]}
          >
            <Text style={[styles.colHeader, { color: theme.textMuted }]}>
              {secondarySet.script.toUpperCase()}
            </Text>
            {secondarySet.lines.map((line, i) => (
              <Text
                key={`s-${i}-${line}`}
                style={[
                  styles.lyricLine,
                  {
                    color: theme.text,
                    fontSize: fontSizePx,
                    lineHeight: Math.round(fontSizePx * 1.4),
                  },
                ]}
              >
                {line}
              </Text>
            ))}
          </View>
        ) : null}
      </View>
    ) : (
      <Text style={[styles.emptyHint, { color: theme.textMuted }]}>
        {slide.loaded ? 'Lyrics are not yet added for this bhajan.' : 'Loading bhajan lyrics…'}
      </Text>
    );

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={onClose}>
      <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg, position: 'relative' }]}>
        {!isLandscapeSplit && !blackout ? (
          <SketchBackdrop sketchId={sketchId} theme={theme} variant="projector" />
        ) : null}
        {isLandscapeSplit ? (
          blackout ? (
            <View style={styles.landscapeBlackoutStage}>
              <Text style={[styles.blackoutOm, { color: theme.accent }]}>ॐ</Text>
              <Text style={[styles.blackoutHint, { color: theme.textMuted }]}>
                Om Sai Ram
              </Text>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
                <DevotionalButton
                  theme={theme}
                  variant="primary"
                  size="sm"
                  onPress={() => setBlackout(false)}
                >
                  <Text style={{ color: theme.accentText, fontWeight: '700' }}>
                    Show Lyrics
                  </Text>
                </DevotionalButton>
                <DevotionalButton theme={theme} variant="secondary" size="sm" onPress={onClose}>
                  <Text style={{ color: theme.text, fontWeight: '700' }}>✕ Close</Text>
                </DevotionalButton>
              </View>
            </View>
          ) : (
            <View style={styles.landscapeSplitRoot}>
              {/* LEFT 1/3 RAIL: Header + Transport + Controls + Metadata + Meaning */}
              {!railCollapsed ? (
                <View
                  style={[
                    styles.landscapeLeftRail,
                    {
                      width: layout.railWidthPx,
                      backgroundColor: withHexAlpha(theme.surface, 0.9),
                      borderRightColor: theme.border,
                    },
                  ]}
                >
                  <View style={[styles.railTopBar, { borderBottomColor: theme.border }]}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={[styles.railDeckLabel, { color: theme.text }]}>
                        {headerDeckLabel}
                      </Text>
                      <Text numberOfLines={1} style={[styles.railStatusText, { color: theme.badgeSuccessText }]}>
                        {allReady ? `Offline ${uniqueCount}/${uniqueCount}` : `Caching ${cachedCount}/${uniqueCount}…`}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => setRailCollapsed(true)}
                      style={[styles.railIconBtn, { borderColor: theme.border, backgroundColor: theme.surfaceRaised }]}
                      accessibilityLabel="Collapse controls rail for full-width lyrics"
                    >
                      <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>«</Text>
                    </Pressable>
                    <Pressable
                      onPress={onClose}
                      style={[styles.railIconBtn, { borderColor: theme.border, backgroundColor: theme.surfaceRaised }]}
                      accessibilityLabel="Close projector"
                    >
                      <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>✕</Text>
                    </Pressable>
                  </View>

                  <View style={[styles.railTransportRow, { borderBottomColor: theme.border }]}>
                    {canStepSlides ? (
                      <Pressable
                        onPress={() => handleStep(-1)}
                        style={[styles.railTransportBtn, { borderColor: theme.border, backgroundColor: theme.surfaceRaised }]}
                        accessibilityLabel="Previous bhajan"
                      >
                        <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>◀</Text>
                      </Pressable>
                    ) : null}
                    {onTogglePlayPause ? (
                      <Pressable
                        onPress={onTogglePlayPause}
                        style={[styles.railPlayBtn, { backgroundColor: theme.accent }]}
                        accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
                      >
                        <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 13 }}>
                          {isPlaying ? '⏸ Pause' : '▶ Play'}
                        </Text>
                      </Pressable>
                    ) : null}
                    {canStepSlides ? (
                      <Pressable
                        onPress={() => handleStep(1)}
                        style={[styles.railTransportBtn, { borderColor: theme.border, backgroundColor: theme.surfaceRaised }]}
                        accessibilityLabel="Next bhajan"
                      >
                        <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>▶▶</Text>
                      </Pressable>
                    ) : null}
                  </View>

                  <ScrollView
                    style={{ flex: 1 }}
                    contentContainerStyle={styles.railScrollBody}
                    showsVerticalScrollIndicator={false}
                  >
                    {renderToolChips(true)}
                    {renderMetaChips(true)}
                    {showMeaning && slide.meaning ? (
                      <View style={[styles.railMeaningBox, { borderColor: theme.border, backgroundColor: theme.surfaceRaised }]}>
                        <Text style={[styles.railMeaningLabel, { color: theme.accent }]}>
                          Meaning
                        </Text>
                        <Text style={[styles.railMeaningBody, { color: theme.textMuted }]}>
                          {slide.meaning}
                        </Text>
                      </View>
                    ) : null}
                  </ScrollView>
                </View>
              ) : null}

              {/* RIGHT 2/3 STAGE: Dedicated Huge Lyrics Canvas */}
              <View style={[styles.landscapeRightStage, { position: 'relative' }]}>
                <SketchBackdrop sketchId={sketchId} theme={theme} variant="projector-direct" />
                <View style={[styles.landscapeRightHead, { borderBottomColor: theme.border }]}>
                  {railCollapsed ? (
                    <Pressable
                      onPress={() => setRailCollapsed(false)}
                      style={[styles.railIconBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
                      accessibilityLabel="Show controls panel"
                    >
                      <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>☰</Text>
                    </Pressable>
                  ) : null}
                  <Text numberOfLines={1} style={[styles.landscapeStageTitle, { color: theme.text }]}>
                    {slide.title}
                  </Text>
                  {railCollapsed ? (
                    <Pressable
                      onPress={onClose}
                      style={[styles.railIconBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
                      accessibilityLabel="Close projector"
                    >
                      <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>✕</Text>
                    </Pressable>
                  ) : null}
                </View>

                <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.landscapeStageScroll}>
                  <View style={{ flex: 1 }} />
                  <View style={styles.landscapeLyricsCanvas}>{renderLyricsColumns()}</View>
                  <View style={{ flex: 1 }} />
                </ScrollView>
              </View>
            </View>
          )
        ) : (
          <>
            {/* PORTRAIT / NARROW STACKED LAYOUT */}
            <View
              style={[
                styles.topBar,
                { backgroundColor: theme.surface, borderBottomColor: theme.border },
              ]}
            >
              <View style={styles.topLeft}>
                <Text numberOfLines={1} style={[styles.deckTitle, { color: theme.text }]}>
                  {headerDeckLabel}
                </Text>
                <View style={[styles.statusBadge, { backgroundColor: theme.badgeSuccessBg }]}>
                  <Text style={[styles.statusBadgeText, { color: theme.badgeSuccessText }]}>
                    {allReady
                      ? `Offline Ready · ${uniqueCount}/${uniqueCount}`
                      : `Caching ${cachedCount}/${uniqueCount}…`}
                  </Text>
                </View>
              </View>

              <DevotionalButton theme={theme} variant="secondary" size="sm" onPress={onClose}>
                <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>✕ Close</Text>
              </DevotionalButton>
            </View>

            <View
              style={[
                styles.toolbarRow,
                { backgroundColor: theme.surfaceRaised, borderBottomColor: theme.border },
              ]}
            >
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.toolbarScroll}
              >
                {renderToolChips(false)}
              </ScrollView>
            </View>

            <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.stageScrollSafe}>
              <View style={{ flex: 1 }} />
              {blackout ? (
                <View style={styles.blackoutWrap}>
                  <Text style={[styles.blackoutOm, { color: theme.accent }]}>ॐ</Text>
                  <Text style={[styles.blackoutHint, { color: theme.textMuted }]}>
                    Om Sai Ram · Tap Show to resume
                  </Text>
                </View>
              ) : (
                <View
                  style={[
                    styles.stageCard,
                    {
                      backgroundColor: withHexAlpha(theme.surface, 0.4),
                      borderColor: theme.borderStrong,
                    },
                  ]}
                >
                  <View style={[styles.stageHead, { borderBottomColor: theme.border }]}>
                    <Text style={[styles.stageTitle, { color: theme.text }]}>{slide.title}</Text>
                    {renderMetaChips(false)}
                  </View>

                  {renderLyricsColumns()}

                  {showMeaning && slide.meaning ? (
                    <Text
                      style={[
                        styles.meaningText,
                        { color: theme.textMuted, borderTopColor: theme.border },
                      ]}
                    >
                      Meaning: {slide.meaning}
                    </Text>
                  ) : null}
                </View>
              )}
              <View style={{ flex: 1 }} />
            </ScrollView>

            <View
              style={[
                styles.bottomBar,
                { backgroundColor: theme.surface, borderTopColor: theme.border },
              ]}
            >
              {canStepSlides && (
                <DevotionalButton
                  theme={theme}
                  variant="secondary"
                  size="sm"
                  onPress={() => handleStep(-1)}
                >
                  <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>◀ Prev</Text>
                </DevotionalButton>
              )}

              {onTogglePlayPause && (
                <DevotionalButton
                  theme={theme}
                  variant="primary"
                  size="sm"
                  style={{ flex: 1, maxWidth: 220 }}
                  onPress={onTogglePlayPause}
                >
                  <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 14 }}>
                    {isPlaying ? '⏸ Pause' : '▶ Play'}
                  </Text>
                </DevotionalButton>
              )}

              {canStepSlides && (
                <DevotionalButton
                  theme={theme}
                  variant="secondary"
                  size="sm"
                  onPress={() => handleStep(1)}
                >
                  <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>Next ▶</Text>
                </DevotionalButton>
              )}
            </View>
          </>
        )}
        {liveBhajanId && onSelectRecording ? (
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
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  topLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  deckTitle: { fontSize: 14.5, fontWeight: '700' },
  statusBadge: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  statusBadgeText: { fontSize: 11, fontWeight: '700' },
  toolbarRow: { borderBottomWidth: 1 },
  toolbarScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  toolChip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5 },
  toolChipCompact: { paddingHorizontal: 9, paddingVertical: 4 },
  toolChipText: { fontSize: 12, fontWeight: '600' },
  stageScrollSafe: { flexGrow: 1, padding: 14 },
  stageCard: { borderWidth: 1, borderRadius: 20, padding: 16, gap: 14 },
  stageHead: { paddingBottom: 10, borderBottomWidth: 1, alignItems: 'center', gap: 8 },
  stageTitle: { fontSize: 21, fontWeight: '700', textAlign: 'center' },
  metaWrap: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 },
  metaWrapLeft: { justifyContent: 'flex-start' },
  metaChip: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  metaChipText: { fontSize: 11.5, fontWeight: '600' },
  lyricsGrid: { gap: 14 },
  lyricsGridDual: { flexDirection: 'row', alignItems: 'flex-start', gap: 18 },
  lyricsColDual: { flex: 1 },
  secondaryStackedCol: { paddingTop: 10, borderTopWidth: 1 },
  colHeader: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    textAlign: 'center',
    marginBottom: 6,
  },
  lyricLine: { textAlign: 'center', fontWeight: '600', marginBottom: 4 },
  emptyHint: { fontSize: 15, textAlign: 'center', paddingVertical: 20 },
  meaningText: {
    fontSize: 13.5,
    lineHeight: 19,
    textAlign: 'center',
    paddingTop: 10,
    borderTopWidth: 1,
  },
  blackoutWrap: { alignItems: 'center', justifyContent: 'center', paddingVertical: 48, gap: 10 },
  blackoutOm: { fontSize: 82, fontWeight: '700' },
  blackoutHint: { fontSize: 14 },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: 1,
  },
  // Landscape 1/3 left rail + 2/3 right lyrics styles
  landscapeBlackoutStage: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  landscapeSplitRoot: { flex: 1, flexDirection: 'row' },
  landscapeLeftRail: { borderRightWidth: 1 },
  railTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  railDeckLabel: { fontSize: 12.5, fontWeight: '700' },
  railStatusText: { fontSize: 10.5, fontWeight: '600' },
  railIconBtn: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  railTransportRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderBottomWidth: 1,
  },
  railTransportBtn: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  railPlayBtn: {
    flex: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  railScrollBody: { padding: 10, gap: 10 },
  railChipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  railMeaningBox: { borderWidth: 1, borderRadius: 12, padding: 9, gap: 4 },
  railMeaningLabel: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
  railMeaningBody: { fontSize: 12, lineHeight: 17 },
  landscapeRightStage: { flex: 1, minWidth: 0 },
  landscapeRightHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderBottomWidth: 1,
  },
  landscapeStageTitle: {
    flex: 1,
    fontSize: 17,
    fontWeight: '700',
    textAlign: 'center',
  },
  landscapeStageScroll: { flexGrow: 1, paddingHorizontal: 16, paddingVertical: 10 },
  landscapeLyricsCanvas: { width: '100%' },
});
