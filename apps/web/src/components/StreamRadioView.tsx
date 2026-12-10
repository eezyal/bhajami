'use client';

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  clampLyricsFontSize,
  DEFAULT_WEB_LYRICS_FONT_SIZE,
  deriveRecordingKey,
  formatLyricsSetLabel,
  formatMoodTagLabel,
  formatTimeOfDayLabel,
  getPreferredScriptFallbackNotice,
  MAX_LYRICS_FONT_SIZE,
  MIN_LYRICS_FONT_SIZE,
  pickPreferredLyricsSetIndex,
  pickStreamRecording,
  resolveBhajanLyricsSets,
  STREAM_BEAT_OPTIONS,
  STREAM_LANGUAGE_OPTIONS,
  STREAM_TEMPO_OPTIONS,
  type Bhajan,
  type BhajanIndexEntry,
  type BhajanRecommendation,
  type LyricsScriptKind,
  type PreferredScriptPreference,
  type StreamLanguageFilter,
  type StreamMediaMode,
  type StreamModeKind,
  type UserPitchVoicePreference,
} from '@bhajami/shared';
import {
  PronounceLyricsLine,
  PronounceWordCard,
  usePronunciationDict,
  type PronunciationEntry,
} from './PronounceLyricsLine';
import { RecordingVersionsModal } from './RecordingVersionsModal';
import { YouTubeSegmentPlayer, type YouTubeSegmentPlayerHandle } from './YouTubeSegmentPlayer';

export interface StreamPlaybackProgress {
  currentSec: number;
  durationSec: number;
  mediaKind: 'audio' | 'youtube' | 'none';
  buffering?: boolean;
  bhajanId?: string | null;
  recordingKey?: string | null;
  isPracticeTrack?: boolean;
}

export interface StreamShareSnapshot {
  script: LyricsScriptKind | null;
  currentSec: number;
  isPlaying: boolean;
}

export interface StreamRadioViewHandle {
  togglePlayPause: () => void;
  pause: () => void;
  toggleMute: () => void;
  seekTo: (nextSec: number) => void;
  getShareSnapshot: () => StreamShareSnapshot;
}

type NowPlayingTab = 'lyrics' | 'up_next' | 'same_raga';

interface StreamRadioViewProps {
  minimized?: boolean;
  mediaMode: StreamMediaMode;
  onMediaModeChange: (nextMode: StreamMediaMode) => void;
  mode: StreamModeKind;
  onModeChange: (nextMode: StreamModeKind) => void;
  languageFilter: StreamLanguageFilter;
  onLanguageFilterChange: (next: StreamLanguageFilter) => void;
  deityFilter: string;
  onDeityFilterChange: (next: string) => void;
  ragaFilter: string;
  onRagaFilterChange: (next: string) => void;
  beatFilter: string;
  onBeatFilterChange: (next: string) => void;
  tempoFilter: string;
  onTempoFilterChange: (next: string) => void;
  activeMultiFilters?: {
    languages: readonly StreamLanguageFilter[];
    deities: readonly string[];
    ragas: readonly string[];
    tempos: readonly string[];
  };
  onResetFilters?: () => void;
  deityChoices: readonly string[];
  availableRagas: string[];
  currentEntry: BhajanIndexEntry | null;
  currentBhajan: Bhajan | null;
  loadingDetail: boolean;
  queue: BhajanIndexEntry[];
  queueIndex: number;
  userQueue?: BhajanIndexEntry[];
  playingFromUserQueue?: boolean;
  likedSet: Set<string>;
  canLike?: boolean;
  autoPlay: boolean;
  onToggleAutoPlay: () => void;
  onToggleLike: (bhajanId: string) => void;
  onPrev: () => void;
  onNext: () => void;
  onReshuffle: () => void;
  onSelectQueueIndex: (idx: number) => void;
  onSelectUserQueueIndex?: (idx: number) => void;
  onRemoveUserQueueItem?: (bhajanId: string) => void;
  onClearUserQueue?: () => void;
  onPlayEntry: (entry: BhajanIndexEntry) => void;
  onPlayNext?: (entry: BhajanIndexEntry) => void;
  onAddToQueue?: (entry: BhajanIndexEntry) => void;
  onRetryDetail?: () => void;
  onExpand?: () => void;
  onDismiss?: () => void;
  onOpenRelatedBhajan?: (bhajanId: string, fallbackTitle?: string) => void;
  tempPlaylistLabel?: string | null;
  onExitTempPlaylist?: () => void;
  sameRagaEntries?: BhajanIndexEntry[];
  similarRecs: BhajanRecommendation[];
  preferredScript?: PreferredScriptPreference;
  onScriptViewed?: (script: LyricsScriptKind) => void;
  showMeaning?: boolean;
  preferredPitchVoice?: UserPitchVoicePreference;
  lyricsFontSizeOverride?: number;
  onLyricsFontSizeChange?: (nextSize: number) => void;
  onPlayingStateChange?: (playing: boolean) => void;
  onPlaybackProgressChange?: (progress: StreamPlaybackProgress) => void;
  onAutoplayBlockedChange?: (blocked: boolean) => void;
  miniDockFlashToken?: number;
  onOpenProjector?: () => void;
  onShareCurrent?: () => void;
  onAddToPlaylist?: (entry: BhajanIndexEntry) => void;
  onSuggestLyrics?: (
    bhajanId: string,
    preferredMode?: 'lyric_correction' | 'alternate_lyrics',
    targetScript?: LyricsScriptKind,
  ) => void;
  selectedRecordingId?: string | null;
  onSelectRecording?: (recordingId: string | null) => void;
  /** Start position restored from a share link (`t=`), applied once when that bhajan loads. */
  initialStartPosition?: { bhajanId: string; sec: number } | null;
}

const LYRICS_FONT_SIZE_KEY = 'bhajami-lyrics-font-size';

function formatClockSec(rawSec: number): string {
  if (!Number.isFinite(rawSec) || rawSec <= 0) return '0:00';
  const total = Math.floor(rawSec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function renderRelatedLanguageNotes(
  relatedVersions: Bhajan['relatedLanguageVersions'],
  onOpen: (bhajanId: string, fallbackTitle?: string) => void,
  compact = false,
) {
  if (!relatedVersions?.length) return null;
  return (
    <div
      style={{
        marginTop: compact ? '0.45rem' : '0.65rem',
        paddingTop: compact ? '0.35rem' : '0.5rem',
        borderTop: '1px dashed var(--border)',
        display: 'grid',
        gap: '0.2rem',
        fontSize: compact ? '0.78rem' : '0.86rem',
        color: 'var(--muted)',
      }}
    >
      {relatedVersions.map((ver) => (
        <div key={ver.bhajanId}>
          <span>
            {ver.language && ver.language !== 'Alternate'
              ? `Note: The ${ver.language} version of this bhajan is `
              : 'Note: Another language version of this bhajan is '}
          </span>
          <button
            type="button"
            onClick={() => onOpen(ver.bhajanId, ver.title)}
            style={{
              background: 'none',
              border: 'none',
              padding: 0,
              margin: 0,
              color: 'var(--accent)',
              font: 'inherit',
              fontWeight: 700,
              textDecoration: 'underline',
              cursor: 'pointer',
            }}
            title={ver.title}
          >
            here
          </button>
          <span>.</span>
        </div>
      ))}
    </div>
  );
}

export const StreamRadioView = forwardRef<StreamRadioViewHandle, StreamRadioViewProps>(
  function StreamRadioView(
    {
      minimized = false,
      mediaMode,
      onMediaModeChange,
      mode,
      onModeChange,
      languageFilter,
      onLanguageFilterChange,
      deityFilter,
      onDeityFilterChange,
      ragaFilter,
      onRagaFilterChange,
      beatFilter,
      onBeatFilterChange,
      tempoFilter,
      onTempoFilterChange,
      activeMultiFilters,
      onResetFilters,
      deityChoices,
      availableRagas,
      currentEntry,
      currentBhajan,
      loadingDetail,
      queue,
      queueIndex,
      userQueue = [],
      playingFromUserQueue = false,
      likedSet,
      canLike = true,
      autoPlay,
      onToggleAutoPlay,
      onToggleLike,
      onPrev,
      onNext,
      onReshuffle,
      onSelectQueueIndex,
      onSelectUserQueueIndex,
      onRemoveUserQueueItem,
      onClearUserQueue,
      onPlayEntry,
      onPlayNext,
      onAddToQueue,
      onRetryDetail,
      onExpand,
      onDismiss,
      onOpenRelatedBhajan,
      tempPlaylistLabel = null,
      onExitTempPlaylist,
      sameRagaEntries = [],
      similarRecs,
      preferredScript = 'auto',
      onScriptViewed,
      showMeaning = true,
      preferredPitchVoice = 'both',
      lyricsFontSizeOverride,
      onLyricsFontSizeChange,
      onPlayingStateChange,
      onPlaybackProgressChange,
      onAutoplayBlockedChange,
      miniDockFlashToken = 0,
      onOpenProjector,
      onShareCurrent,
      onAddToPlaylist,
      onSuggestLyrics,
      selectedRecordingId: controlledRecordingId,
      onSelectRecording,
      initialStartPosition = null,
    },
    ref,
  ) {
    const audioRef = useRef<HTMLAudioElement>(null);
    const ytRef = useRef<YouTubeSegmentPlayerHandle>(null);
    const miniLyricsScrollRef = useRef<HTMLDivElement>(null);
    const pendingAudioSeekRef = useRef<number | null>(null);
    const lastEmittedProgressRef = useRef<string>('');
    const [isPlaying, setIsPlaying] = useState(false);
    const [autoplayBlocked, setAutoplayBlocked] = useState(false);
    const [isDockFlashing, setIsDockFlashing] = useState(false);
    const [audioBuffering, setAudioBuffering] = useState(false);
    const [audioError, setAudioError] = useState<string | null>(null);
    const [isMuted, setIsMuted] = useState(false);
    const [ytPlaying, setYtPlaying] = useState(false);
    const [ytCurrentSec, setYtCurrentSec] = useState(0);
    const [ytDurationSec, setYtDurationSec] = useState(0);
    const [showMiniLyrics, setShowMiniLyrics] = useState(true);
    const [ytMiniExpanded, setYtMiniExpanded] = useState(false);
    const [pendingYtPlay, setPendingYtPlay] = useState(false);
    const [pendingYtSeekSec, setPendingYtSeekSec] = useState<number | null>(null);
    const [nowPlayingTab, setNowPlayingTab] = useState<NowPlayingTab>('lyrics');
    const [miniLyricsSetIdx, setMiniLyricsSetIdx] = useState(0);
    const [internalSelectedRecId, setInternalSelectedRecId] = useState<string | null>(null);
    const [versionsModalOpen, setVersionsModalOpen] = useState(false);
    const [practiceMoreOpen, setPracticeMoreOpen] = useState(false);
    const [practiceTrackOn, setPracticeTrackOn] = useState(false);
    const [pronounceEnabled, setPronounceEnabled] = useState(false);
    const [pronounceInterlinear, setPronounceInterlinear] = useState(false);
    const [selectedPronounceWord, setSelectedPronounceWord] = useState<{
      key: string;
      word: string;
      entry: PronunciationEntry;
    } | null>(null);
    const pronounceDict = usePronunciationDict(pronounceEnabled);

    useEffect(() => {
      try {
        if (localStorage.getItem('bhajami_pronounce_guide') === '1') {
          setPronounceEnabled(true);
        }
        if (localStorage.getItem('bhajami_pronounce_interlinear') === '1') {
          setPronounceInterlinear(true);
        }
      } catch {
        // Ignore storage errors
      }
    }, []);

    useEffect(() => {
      setSelectedPronounceWord(null);
      if (!currentBhajan?.practiceAudioUrl) {
        setPracticeTrackOn(false);
      }
    }, [currentBhajan?.id, currentBhajan?.practiceAudioUrl]);
    const selectedRecordingId =
      controlledRecordingId !== undefined ? controlledRecordingId : internalSelectedRecId;
    const setSelectedRecordingId = useCallback(
      (nextId: string | null) => {
        if (onSelectRecording) {
          onSelectRecording(nextId);
        } else {
          setInternalSelectedRecId(nextId);
        }
      },
      [onSelectRecording],
    );
    const [audioCurrentSec, setAudioCurrentSec] = useState(0);
    const [audioDurationSec, setAudioDurationSec] = useState(0);
    const [lyricsFontSize, setLyricsFontSize] = useState(DEFAULT_WEB_LYRICS_FONT_SIZE);
    const npTabRefs = useRef<Record<NowPlayingTab, HTMLButtonElement | null>>({
      lyrics: null,
      up_next: null,
      same_raga: null,
    });

  useEffect(() => {
    try {
      const savedSize = Number(localStorage.getItem(LYRICS_FONT_SIZE_KEY));
      if (Number.isFinite(savedSize) && savedSize >= MIN_LYRICS_FONT_SIZE && savedSize <= MAX_LYRICS_FONT_SIZE) {
        setLyricsFontSize(Math.round(savedSize));
      }
    } catch {
      // Ignore storage read errors
    }
  }, []);

  useEffect(() => {
    if (typeof lyricsFontSizeOverride === 'number' && Number.isFinite(lyricsFontSizeOverride)) {
      setLyricsFontSize(clampLyricsFontSize(lyricsFontSizeOverride, DEFAULT_WEB_LYRICS_FONT_SIZE));
    }
  }, [lyricsFontSizeOverride]);

  const handleLyricsFontSizeChange = useCallback(
    (nextSize: number) => {
      const clamped = clampLyricsFontSize(nextSize, DEFAULT_WEB_LYRICS_FONT_SIZE);
      setLyricsFontSize(clamped);
      try {
        localStorage.setItem(LYRICS_FONT_SIZE_KEY, String(clamped));
      } catch {
        // Ignore storage write errors
      }
      onLyricsFontSizeChange?.(clamped);
    },
    [onLyricsFontSizeChange],
  );

  useEffect(() => {
    if (typeof window !== 'undefined' && (window.innerWidth < 680 || window.innerHeight < 500)) {
      setShowMiniLyrics(false);
    }
  }, []);

  const handleSwitchMediaMode = useCallback(
    (nextMode: StreamMediaMode) => {
      setSelectedRecordingId(null);
      onMediaModeChange(nextMode);
    },
    [onMediaModeChange, setSelectedRecordingId],
  );

  const {
    recording: activeRec,
    hasAudioOption,
    hasVideoOption,
    defaultRecordingId,
  } = pickStreamRecording(currentBhajan, mediaMode, selectedRecordingId);
  const availableRecordings = currentBhajan?.recordings ?? [];
  const hasMultipleVersions = availableRecordings.length > 1;
  const activeRecIdx = Math.max(
    0,
    availableRecordings.findIndex((r) => r.id === activeRec?.id),
  );
  const hasPracticeAudio = Boolean(currentBhajan?.practiceAudioUrl?.trim());
  const activePracticeAudioUrl = practiceTrackOn && hasPracticeAudio ? currentBhajan!.practiceAudioUrl!.trim() : '';
  const isDirectAudio = Boolean(activePracticeAudioUrl || (activeRec && !activeRec.youtubeVideoId));
  const audioUrl = activePracticeAudioUrl
    ? activePracticeAudioUrl
    : isDirectAudio && activeRec
      ? activeRec.localPath
        ? `/api/local-audio?id=${encodeURIComponent(activeRec.id)}&bhajanId=${encodeURIComponent(currentBhajan?.id || '')}`
        : activeRec.externalUrl || ''
      : '';
  const isYouTubeOnly = Boolean(activeRec?.youtubeVideoId && !hasAudioOption);
  const isActiveYouTube = Boolean(!audioUrl && activeRec?.youtubeVideoId && activeRec.embeddable !== false);
  const hasMinimizedYt = Boolean(minimized && !audioUrl && activeRec?.youtubeVideoId);
  const hasExpandedMinimizedYt = Boolean(hasMinimizedYt && ytMiniExpanded);
  const effectivePlaying = isDirectAudio && audioUrl ? isPlaying : ytPlaying;
  const fallbackAudioDurationSec =
    typeof activeRec?.durationSec === 'number' && Number.isFinite(activeRec.durationSec) && activeRec.durationSec > 0
      ? activeRec.durationSec
      : 0;
  const effectiveAudioDurationSec = audioDurationSec > 0 ? audioDurationSec : fallbackAudioDurationSec;
  const fallbackYtDurationSec = useMemo(() => {
    if (!activeRec?.youtubeVideoId) return 0;
    const start =
      typeof activeRec.startSec === 'number' && Number.isFinite(activeRec.startSec) && activeRec.startSec > 0
        ? activeRec.startSec
        : 0;
    if (
      typeof activeRec.endSec === 'number' &&
      Number.isFinite(activeRec.endSec) &&
      activeRec.endSec > start
    ) {
      return activeRec.endSec - start;
    }
    if (
      typeof activeRec.durationSec === 'number' &&
      Number.isFinite(activeRec.durationSec) &&
      activeRec.durationSec > 0
    ) {
      return activeRec.durationSec;
    }
    return 0;
  }, [activeRec?.durationSec, activeRec?.endSec, activeRec?.startSec, activeRec?.youtubeVideoId]);
  const effectiveYtDurationSec = ytDurationSec > 0 ? ytDurationSec : fallbackYtDurationSec;
  const isLiked = currentEntry ? likedSet.has(currentEntry.id) : false;

  useEffect(() => {
    onPlayingStateChange?.(effectivePlaying);
  }, [effectivePlaying, onPlayingStateChange]);

  useEffect(() => {
    if (!onPlaybackProgressChange) return;
    const mediaKind: StreamPlaybackProgress['mediaKind'] =
      isDirectAudio && audioUrl ? 'audio' : isActiveYouTube ? 'youtube' : 'none';
    const rawCur = mediaKind === 'audio' ? audioCurrentSec : mediaKind === 'youtube' ? ytCurrentSec : 0;
    const rawDur =
      mediaKind === 'audio'
        ? effectiveAudioDurationSec
        : mediaKind === 'youtube'
          ? effectiveYtDurationSec
          : 0;
    const currentSec =
      Number.isFinite(rawCur) && rawCur > 0
        ? mediaKind === 'audio'
          ? Math.round(rawCur * 5) / 5
          : Math.round(rawCur * 2) / 2
        : 0;
    const durationSec = Number.isFinite(rawDur) && rawDur > 0 ? Math.round(rawDur) : 0;
    const buffering = mediaKind === 'audio' ? audioBuffering : false;
    const bhajanId = currentEntry?.id ?? null;
    const isPracticeTrack = Boolean(activePracticeAudioUrl);
    const recordingKey =
      mediaKind === 'none'
        ? null
        : deriveRecordingKey(activeRec, {
            isPracticeTrack,
            practiceAudioRecordingId: currentBhajan?.practiceAudioRecordingId,
          });
    const sig = `${bhajanId ?? ''}|${recordingKey ?? ''}|${isPracticeTrack ? 1 : 0}|${mediaKind}|${currentSec}|${durationSec}|${buffering ? 1 : 0}`;
    if (lastEmittedProgressRef.current === sig) return;
    lastEmittedProgressRef.current = sig;
    onPlaybackProgressChange({
      currentSec,
      durationSec,
      mediaKind,
      buffering,
      bhajanId,
      recordingKey,
      isPracticeTrack,
    });
  }, [
    activePracticeAudioUrl,
    activeRec,
    audioBuffering,
    audioCurrentSec,
    audioUrl,
    currentBhajan?.practiceAudioRecordingId,
    currentEntry?.id,
    effectiveAudioDurationSec,
    effectiveYtDurationSec,
    isActiveYouTube,
    isDirectAudio,
    onPlaybackProgressChange,
    ytCurrentSec,
  ]);

  useEffect(() => {
    onAutoplayBlockedChange?.(autoplayBlocked);
  }, [autoplayBlocked, onAutoplayBlockedChange]);

  useEffect(() => {
    if (!minimized || miniDockFlashToken <= 0) return;
    setIsDockFlashing(false);
    let stopTimer: ReturnType<typeof setTimeout> | null = null;
    const startTimer = setTimeout(() => {
      setIsDockFlashing(true);
      stopTimer = setTimeout(() => setIsDockFlashing(false), 1250);
    }, 16);
    return () => {
      clearTimeout(startTimer);
      if (stopTimer) clearTimeout(stopTimer);
    };
  }, [miniDockFlashToken, minimized]);

  const lyricsSets = useMemo(
    () => resolveBhajanLyricsSets(currentBhajan),
    [currentBhajan],
  );
  const romanLyricsIdx = useMemo(
    () => lyricsSets.findIndex((s) => s.script === 'roman'),
    [lyricsSets],
  );
  const preferredNonRomanIdx = useMemo(() => {
    const idx = pickPreferredLyricsSetIndex(lyricsSets, preferredScript);
    return lyricsSets[idx]?.script !== 'roman' ? idx : lyricsSets.findIndex((s) => s.script !== 'roman');
  }, [lyricsSets, preferredScript]);
  const scriptFallbackNotice = useMemo(
    () => getPreferredScriptFallbackNotice(lyricsSets, preferredScript),
    [lyricsSets, preferredScript],
  );
  const safeLyricsSetIdx =
    lyricsSets.length > 0 ? Math.min(miniLyricsSetIdx, lyricsSets.length - 1) : 0;
  const activeLyricsSet = lyricsSets[safeLyricsSetIdx] ?? null;
  const rawLyricLines = activeLyricsSet?.lines ?? [];
  const nonEmptyLineCount = rawLyricLines.filter((line) => line.trim().length > 0).length;
  const hasLyrics = nonEmptyLineCount > 0;
  const useTwoColMiniLyrics = nonEmptyLineCount > 7;
  const canToggleMiniLyrics = hasExpandedMinimizedYt || hasLyrics;
  const showMiniLyricsPanel = Boolean(minimized && showMiniLyrics && canToggleMiniLyrics);

  const miniRaga = currentEntry?.ragaName || currentBhajan?.raga?.name || '';
  const miniBeat = currentEntry?.beat || currentBhajan?.beat || currentBhajan?.tala || '';
  const miniMetaItems: Array<{ label: string; accent?: boolean; isVersions?: boolean }> = [];
  if (currentEntry?.deity) miniMetaItems.push({ label: currentEntry.deity });
  if (miniRaga) miniMetaItems.push({ label: `Raga: ${miniRaga}`, accent: true });
  if (miniBeat) miniMetaItems.push({ label: `Beat: ${miniBeat}` });
  if (currentBhajan?.tempo) miniMetaItems.push({ label: currentBhajan.tempo });
  if (currentBhajan?.gentsPitch?.raw) {
    miniMetaItems.push({
      label: `Gents: ${currentBhajan.gentsPitch.raw}`,
      accent: preferredPitchVoice === 'gents',
    });
  }
  if (currentBhajan?.ladiesPitch?.raw) {
    miniMetaItems.push({
      label: `Ladies: ${currentBhajan.ladiesPitch.raw}`,
      accent: preferredPitchVoice === 'ladies',
    });
  }
  const miniLanguage = currentEntry?.language || currentBhajan?.language;
  if (miniLanguage) miniMetaItems.push({ label: miniLanguage });
  if (hasMultipleVersions) {
    miniMetaItems.push({
      label: `♫ ${activeRecIdx + 1}/${availableRecordings.length} versions`,
      isVersions: true,
    });
  }

  const handleOpenRelated = useCallback(
    (bhajanId: string, fallbackTitle?: string) => {
      if (onOpenRelatedBhajan) {
        onOpenRelatedBhajan(bhajanId, fallbackTitle);
        return;
      }
      const target = queue.find((entry) => entry.id === bhajanId);
      if (target) onPlayEntry(target);
    },
    [onOpenRelatedBhajan, onPlayEntry, queue],
  );

  useEffect(() => {
    setInternalSelectedRecId(null);
    setVersionsModalOpen(false);
  }, [currentEntry?.id]);

  useEffect(() => {
    setMiniLyricsSetIdx(pickPreferredLyricsSetIndex(lyricsSets, preferredScript));
  }, [currentBhajan?.id, currentEntry?.id, lyricsSets, preferredScript]);

  useEffect(() => {
    if (miniLyricsScrollRef.current) {
      miniLyricsScrollRef.current.scrollTop = 0;
    }
  }, [currentEntry?.id, safeLyricsSetIdx]);

  // Shared-link start position (`t=`): applied once to the requested bhajan, then dropped when
  // the stream moves to another bhajan or the devotee seeks manually.
  const [startRequest, setStartRequest] = useState<{ bhajanId: string; sec: number } | null>(
    initialStartPosition ?? null,
  );
  const startRequestRef = useRef(startRequest);
  startRequestRef.current = startRequest;
  const startRequestSeenRef = useRef(false);
  useEffect(() => {
    if (initialStartPosition && initialStartPosition.sec > 0) {
      setStartRequest({ bhajanId: initialStartPosition.bhajanId, sec: initialStartPosition.sec });
    }
  }, [initialStartPosition?.bhajanId, initialStartPosition?.sec]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!startRequest) {
      startRequestSeenRef.current = false;
      return;
    }
    if (currentEntry?.id === startRequest.bhajanId) {
      startRequestSeenRef.current = true;
      return;
    }
    if (startRequestSeenRef.current) {
      startRequestSeenRef.current = false;
      setStartRequest(null);
    }
  }, [currentEntry?.id, startRequest]);
  const ytInitialOffsetSec =
    startRequest &&
    currentEntry?.id === startRequest.bhajanId &&
    !audioUrl &&
    activeRec?.youtubeVideoId
      ? startRequest.sec
      : 0;

  // Coordinate direct <audio> loading, autoplay, React 18 Strict Mode src restoration, and clean teardown
  useEffect(() => {
    pendingAudioSeekRef.current = null;
    setAudioCurrentSec(0);
    setAudioDurationSec(0);
    setAudioError(null);
    setAutoplayBlocked(false);
    const el = audioRef.current;
    if (!el || !isDirectAudio || !audioUrl) {
      setIsPlaying(false);
      setAudioBuffering(false);
      return;
    }

    const pendingStart = startRequestRef.current;
    if (pendingStart && currentEntry?.id === pendingStart.bhajanId && pendingStart.sec > 0) {
      pendingAudioSeekRef.current = pendingStart.sec;
      setAudioCurrentSec(pendingStart.sec);
      setStartRequest(null);
    }

    let cancelled = false;
    let canPlayListener: (() => void) | null = null;

    if (el.getAttribute('src') !== audioUrl) {
      el.src = audioUrl;
      el.load();
    }

    const attemptPlay = () => {
      if (cancelled) return;
      setAudioBuffering(true);
      const playPromise = el.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err: unknown) => {
          if (cancelled) return;
          const errName =
            err && typeof err === 'object' && 'name' in err
              ? String((err as { name?: unknown }).name || '')
              : '';
          if (errName === 'AbortError') {
            if (!canPlayListener) {
              canPlayListener = () => {
                canPlayListener = null;
                attemptPlay();
              };
              el.addEventListener('canplay', canPlayListener, { once: true });
            }
            return;
          }
          setIsPlaying(false);
          setAudioBuffering(false);
          if (errName === 'NotAllowedError') {
            setAutoplayBlocked(true);
          }
        });
      }
    };

    if (autoPlay) {
      attemptPlay();
    } else {
      setIsPlaying(false);
      setAudioBuffering(false);
    }

    return () => {
      cancelled = true;
      if (canPlayListener) {
        el.removeEventListener('canplay', canPlayListener);
      }
      try {
        el.pause();
        el.removeAttribute('src');
        el.load();
      } catch {
        // ignore media element cleanup errors
      }
    };
  }, [activeRec?.id, audioUrl, autoPlay, currentEntry?.id, isDirectAudio]);

  useEffect(() => {
    if (!autoplayBlocked || !autoPlay || typeof document === 'undefined') {
      return;
    }
    const unlockAutoplay = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('[data-play-toggle="true"]')) {
        setAutoplayBlocked(false);
        return;
      }
      if (isDirectAudio && audioUrl && audioRef.current?.paused) {
        setAudioError(null);
        setAudioBuffering(true);
        const playPromise = audioRef.current.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => {
            setAudioBuffering(false);
          });
        }
        setAutoplayBlocked(false);
      } else if (!audioUrl && activeRec?.youtubeVideoId) {
        ytRef.current?.play();
        setAutoplayBlocked(false);
      }
    };

    document.addEventListener('pointerdown', unlockAutoplay, { capture: true });
    document.addEventListener('keydown', unlockAutoplay, { capture: true });
    document.addEventListener('touchstart', unlockAutoplay, { capture: true });
    return () => {
      document.removeEventListener('pointerdown', unlockAutoplay, { capture: true });
      document.removeEventListener('keydown', unlockAutoplay, { capture: true });
      document.removeEventListener('touchstart', unlockAutoplay, { capture: true });
    };
  }, [activeRec?.youtubeVideoId, audioUrl, autoPlay, autoplayBlocked, isDirectAudio]);

  const handleSeekAudio = useCallback((nextSec: number) => {
    if (!Number.isFinite(nextSec)) return;
    const safeSec = Math.max(0, nextSec);
    const el = audioRef.current;
    setAudioCurrentSec(safeSec);
    if (!el) return;
    if (el.readyState >= 1) {
      pendingAudioSeekRef.current = null;
      try {
        el.currentTime = safeSec;
      } catch {
        pendingAudioSeekRef.current = safeSec;
      }
    } else {
      pendingAudioSeekRef.current = safeSec;
    }
  }, []);

  const handleYtProgressChange = useCallback((currentSec: number, durationSec: number) => {
    setYtCurrentSec(Number.isFinite(currentSec) && currentSec > 0 ? currentSec : 0);
    if (Number.isFinite(durationSec) && durationSec > 0) {
      setYtDurationSec(durationSec);
    }
  }, []);

  const handleYtPlayStateChange = useCallback((playing: boolean) => {
    setYtPlaying(playing);
    if (playing) setAutoplayBlocked(false);
  }, []);

  const handleYtAutoplayBlocked = useCallback(() => {
    setYtPlaying(false);
    setAutoplayBlocked(true);
  }, []);

  useEffect(() => {
    // Never assume YouTube is playing just because autoplay was requested: browsers block
    // unmuted autoplay without a user gesture. Playing state comes only from the player itself.
    setYtPlaying(false);
    setYtCurrentSec(ytInitialOffsetSec);
    setYtDurationSec(fallbackYtDurationSec);
    setPendingYtSeekSec(null);
  }, [activeRec?.id, activeRec?.youtubeVideoId, audioUrl, autoPlay, currentEntry?.id, fallbackYtDurationSec]); // eslint-disable-line react-hooks/exhaustive-deps

  const prevMinimizedRef = useRef(minimized);
  const prevYtPlayingRef = useRef(ytPlaying);

  useEffect(() => {
    const wasMinimized = prevMinimizedRef.current;
    prevMinimizedRef.current = minimized;
    if (!wasMinimized && minimized) {
      setYtMiniExpanded(ytPlaying);
    }
  }, [minimized, ytPlaying]);

  useEffect(() => {
    const wasPlaying = prevYtPlayingRef.current;
    prevYtPlayingRef.current = ytPlaying;
    if (ytPlaying) {
      setYtMiniExpanded(true);
    } else if (wasPlaying && !ytPlaying && minimized) {
      setYtMiniExpanded(false);
    }
  }, [minimized, ytPlaying]);

  useEffect(() => {
    if (minimized && !audioUrl && activeRec?.youtubeVideoId) {
      setYtMiniExpanded(autoPlay);
    }
  }, [activeRec?.youtubeVideoId, audioUrl, autoPlay, currentEntry?.id, minimized]);

  useEffect(() => {
    if (!pendingYtPlay || !ytMiniExpanded || !activeRec?.youtubeVideoId || audioUrl) {
      return;
    }
    const timer = setTimeout(() => {
      ytRef.current?.play();
      setPendingYtPlay(false);
    }, 60);
    return () => clearTimeout(timer);
  }, [activeRec?.youtubeVideoId, audioUrl, pendingYtPlay, ytMiniExpanded]);

  useEffect(() => {
    if (pendingYtSeekSec === null || !ytMiniExpanded || !activeRec?.youtubeVideoId || audioUrl) {
      return;
    }
    const targetSec = pendingYtSeekSec;
    const timer = setTimeout(() => {
      ytRef.current?.seekTo(targetSec);
      setPendingYtSeekSec(null);
    }, 60);
    return () => clearTimeout(timer);
  }, [activeRec?.youtubeVideoId, audioUrl, pendingYtSeekSec, ytMiniExpanded]);

  const handleSeekMedia = useCallback(
    (nextSec: number) => {
      if (!Number.isFinite(nextSec)) return;
      const safeSec = Math.max(0, nextSec);
      if (startRequestRef.current) setStartRequest(null);
      if (isDirectAudio && audioUrl) {
        handleSeekAudio(safeSec);
        return;
      }
      if (activeRec?.youtubeVideoId) {
        setYtCurrentSec(safeSec);
        if (minimized && !ytMiniExpanded) {
          setYtMiniExpanded(true);
          setPendingYtSeekSec(safeSec);
        } else {
          ytRef.current?.seekTo(safeSec);
        }
      }
    },
    [activeRec?.youtubeVideoId, audioUrl, handleSeekAudio, isDirectAudio, minimized, ytMiniExpanded],
  );

  const handleTogglePlayPause = useCallback(() => {
    setAutoplayBlocked(false);
    if (isDirectAudio && audioUrl) {
      const audioEl = audioRef.current;
      if (!audioEl) return;
      if (audioEl.paused) {
        setAudioError(null);
        if (audioEl.getAttribute('src') !== audioUrl) {
          audioEl.src = audioUrl;
          audioEl.load();
        }
        setAudioBuffering(true);
        const playPromise = audioEl.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => {
            setIsPlaying(false);
            setAudioBuffering(false);
          });
        }
      } else {
        audioEl.pause();
      }
      return;
    }
    if (activeRec?.youtubeVideoId) {
      if (minimized && !ytMiniExpanded) {
        setYtMiniExpanded(true);
        setPendingYtPlay(true);
      } else {
        ytRef.current?.togglePlay();
      }
      return;
    }
    onExpand?.();
  }, [activeRec?.youtubeVideoId, audioUrl, isDirectAudio, minimized, onExpand, ytMiniExpanded]);

  const handlePauseMedia = useCallback(() => {
    setPendingYtPlay(false);
    if (audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
    }
    ytRef.current?.pause();
    setIsPlaying(false);
    setAudioBuffering(false);
  }, []);

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      if (audioRef.current) {
        audioRef.current.muted = next;
      }
      return next;
    });
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      togglePlayPause: handleTogglePlayPause,
      pause: handlePauseMedia,
      toggleMute: handleToggleMute,
      seekTo: handleSeekMedia,
      getShareSnapshot: () => ({
        script: activeLyricsSet?.script ?? null,
        currentSec: isDirectAudio && audioUrl ? audioCurrentSec : ytCurrentSec,
        isPlaying: effectivePlaying,
      }),
    }),
    [
      activeLyricsSet?.script,
      audioCurrentSec,
      audioUrl,
      effectivePlaying,
      handlePauseMedia,
      handleSeekMedia,
      handleToggleMute,
      handleTogglePlayPause,
      isDirectAudio,
      ytCurrentSec,
    ],
  );

  // Sync OS lock screen / media keys / AirPods controls via navigator.mediaSession
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !currentEntry) {
      return;
    }
    const ms = navigator.mediaSession;
    const artist =
      [currentEntry.deity, currentEntry.ragaName || currentBhajan?.raga?.name]
        .filter(Boolean)
        .join(' · ') || 'bhaJamISai';
    try {
      if (typeof MediaMetadata !== 'undefined') {
        ms.metadata = new MediaMetadata({
          title: currentEntry.title,
          artist,
          album: 'bhaJamISai · Sathya Sai Bhajans',
        });
      }
      ms.playbackState = effectivePlaying ? 'playing' : 'paused';
    } catch {
      // Ignore MediaMetadata errors on partial browser implementations
    }

    const setHandler = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null,
    ) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Action unsupported in this browser
      }
    };

    setHandler('play', () => {
      if (isDirectAudio && audioUrl) {
        void audioRef.current?.play().catch(() => {});
      } else {
        ytRef.current?.play();
      }
    });
    setHandler('pause', () => {
      if (isDirectAudio && audioUrl) {
        audioRef.current?.pause();
      } else {
        ytRef.current?.pause();
      }
    });
    setHandler('previoustrack', onPrev);
    setHandler('nexttrack', onNext);
    setHandler('seekto', (details) => {
      if (typeof details.seekTime === 'number') {
        handleSeekMedia(details.seekTime);
      }
    });

    if (isDirectAudio && audioDurationSec > 0 && typeof ms.setPositionState === 'function') {
      try {
        ms.setPositionState({
          duration: audioDurationSec,
          playbackRate: 1,
          position: Math.min(Math.max(0, audioCurrentSec), audioDurationSec),
        });
      } catch {
        // Ignore transient position state errors
      }
    }

    return () => {
      setHandler('play', null);
      setHandler('pause', null);
      setHandler('previoustrack', null);
      setHandler('nexttrack', null);
      setHandler('seekto', null);
    };
  }, [
    audioCurrentSec,
    audioDurationSec,
    audioUrl,
    currentBhajan?.raga?.name,
    currentEntry,
    effectivePlaying,
    handleSeekMedia,
    isDirectAudio,
    onNext,
    onPrev,
  ]);

  const handleCollapseMiniYt = useCallback(() => {
    ytRef.current?.pause();
    setPendingYtPlay(false);
    setYtMiniExpanded(false);
    setShowMiniLyrics(false);
  }, []);

  const handleOpenMiniLyrics = useCallback(() => {
    const isPhoneFormFactor =
      typeof window !== 'undefined' && (window.innerWidth < 680 || window.innerHeight < 500);
    if (hasExpandedMinimizedYt && isPhoneFormFactor) {
      setShowMiniLyrics(false);
      setNowPlayingTab('lyrics');
      onExpand?.();
      return;
    }
    setShowMiniLyrics(true);
  }, [hasExpandedMinimizedYt, onExpand]);

  const multiFilterSummary = useMemo(() => {
    if (!activeMultiFilters) return '';
    const langLabels = activeMultiFilters.languages.map(
      (code) => STREAM_LANGUAGE_OPTIONS.find((opt) => opt.value === code)?.label ?? code,
    );
    const groups = [
      langLabels.join(', '),
      activeMultiFilters.tempos.join(', '),
      activeMultiFilters.deities.join(', '),
      activeMultiFilters.ragas.join(', '),
    ].filter(Boolean);
    return groups.join(' · ');
  }, [activeMultiFilters]);

  const hasMultiFilters = Boolean(
    activeMultiFilters &&
      (activeMultiFilters.languages.length > 0 ||
        activeMultiFilters.deities.length > 0 ||
        activeMultiFilters.ragas.length > 0 ||
        activeMultiFilters.tempos.length > 0),
  );

  const hasCustomFilters = Boolean(
    hasMultiFilters ||
      deityFilter !== 'All' ||
      ragaFilter !== '' ||
      beatFilter !== '' ||
      tempoFilter !== '' ||
      (mode === 'discovery' && languageFilter !== 'sanskrit_hindi'),
  );
  const upNextUpcoming = queue.slice(queueIndex + 1, queueIndex + 13);
  const upNextBadgeCount = userQueue.length + Math.max(0, queue.length - queueIndex - 1);
  const sameRagaItems: BhajanIndexEntry[] =
    sameRagaEntries.length > 0 ? sameRagaEntries : similarRecs.slice(0, 10).map((r) => r.entry);
  const isDesktopVideoStage = Boolean(!minimized && !audioUrl && activeRec?.youtubeVideoId);

  const handleNpTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, current: NowPlayingTab) => {
    const order: NowPlayingTab[] = ['lyrics', 'up_next', 'same_raga'];
    const idx = order.indexOf(current);
    let nextTab: NowPlayingTab | null = null;
    if (event.key === 'ArrowRight') nextTab = order[(idx + 1) % order.length];
    else if (event.key === 'ArrowLeft') nextTab = order[(idx - 1 + order.length) % order.length];
    else if (event.key === 'Home') nextTab = order[0];
    else if (event.key === 'End') nextTab = order[order.length - 1];
    if (!nextTab) return;
    event.preventDefault();
    setNowPlayingTab(nextTab);
    npTabRefs.current[nextTab]?.focus();
  };

  return (
    <div className={minimized ? 'mini-stream-host' : 'app-stage'}>
      {!minimized && (
        <>
          {tempPlaylistLabel && (
            <div className="stream-mobile-playlist-strip">
              <span className="stream-mobile-context-pill">Playlist · {tempPlaylistLabel}</span>
              {onExitTempPlaylist && (
                <button
                  type="button"
                  className="btn btn-sm stream-mobile-mini-btn"
                  onClick={onExitTempPlaylist}
                >
                  Exit
                </button>
              )}
            </div>
          )}
          <div className="stream-stage-card stream-desktop-filter-card">
            {tempPlaylistLabel && (
              <div className="temp-playlist-banner" role="status" aria-live="polite">
                <div className="temp-playlist-banner-text">
                  <span className="temp-playlist-banner-title">
                    Temporary Playlist · {tempPlaylistLabel} ({queue.length}{' '}
                    {queue.length === 1 ? 'bhajan' : 'bhajans'})
                  </span>
                  <span className="temp-playlist-banner-sub">
                    Temporary queue — clears automatically when you switch streams or leave
                  </span>
                </div>
                {onExitTempPlaylist && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={onExitTempPlaylist}
                  >
                    Exit Playlist
                  </button>
                )}
              </div>
            )}

            <div className="stream-desktop-toolbar">
              <div className="segmented-pills" role="group" aria-label="Stream radio mode">
                <button
                  type="button"
                  className="segmented-pill-btn"
                  aria-pressed={!tempPlaylistLabel && mode === 'discovery'}
                  onClick={() => onModeChange('discovery')}
                >
                  Random
                </button>
                {canLike && likedSet.size >= 3 && (
                  <button
                    type="button"
                    className="segmented-pill-btn"
                    aria-pressed={!tempPlaylistLabel && mode === 'for_you'}
                    onClick={() => onModeChange('for_you')}
                  >
                    For You
                  </button>
                )}
                {canLike && (
                  <button
                    type="button"
                    className="segmented-pill-btn"
                    aria-pressed={!tempPlaylistLabel && mode === 'liked_only'}
                    onClick={() => onModeChange('liked_only')}
                  >
                    Liked ({likedSet.size})
                  </button>
                )}
              </div>

              {!tempPlaylistLabel && (
                <>
                  {multiFilterSummary ? (
                    <span
                      className="badge badge-pending stream-multi-filter-pill"
                      title={`Active multi-select filters: ${multiFilterSummary}`}
                    >
                      Filters: {multiFilterSummary}
                    </span>
                  ) : null}

                  {mode === 'discovery' && (
                    <select
                      id="stream-language-filter"
                      aria-label="Language filter"
                      className="select-control"
                      value={languageFilter}
                      onChange={(e) => onLanguageFilterChange(e.target.value as StreamLanguageFilter)}
                    >
                      {STREAM_LANGUAGE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  )}

                  <select
                    id="stream-deity-filter"
                    aria-label="Deity filter"
                    className="select-control"
                    value={deityFilter}
                    onChange={(e) => onDeityFilterChange(e.target.value)}
                  >
                    {deityChoices.map((d) => (
                      <option key={d} value={d}>
                        {d === 'All' ? 'All Deities' : d}
                      </option>
                    ))}
                  </select>

                  <select
                    id="stream-raga-filter"
                    aria-label="Raga filter"
                    className="select-control"
                    value={ragaFilter}
                    onChange={(e) => onRagaFilterChange(e.target.value)}
                  >
                    <option value="">All Ragas</option>
                    {availableRagas.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>

                  <select
                    id="stream-beat-filter"
                    aria-label="Beat filter"
                    className="select-control"
                    value={beatFilter}
                    onChange={(e) => onBeatFilterChange(e.target.value)}
                  >
                    {STREAM_BEAT_OPTIONS.map((opt) => (
                      <option key={opt.value || 'all-beats'} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  <select
                    id="stream-tempo-filter"
                    aria-label="Speed filter"
                    className="select-control"
                    value={tempoFilter}
                    onChange={(e) => onTempoFilterChange(e.target.value)}
                  >
                    {STREAM_TEMPO_OPTIONS.map((opt) => (
                      <option key={opt.value || 'all-speeds'} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>

                  {hasCustomFilters && onResetFilters && (
                    <button type="button" className="btn btn-sm" onClick={onResetFilters}>
                      Reset
                    </button>
                  )}
                </>
              )}

              <div className="stream-desktop-toolbar-end">
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.35rem',
                    fontSize: '0.8rem',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <input type="checkbox" checked={autoPlay} onChange={onToggleAutoPlay} />
                  <span>Auto-advance</span>
                </label>

                <button type="button" className="btn btn-sm" onClick={onReshuffle}>
                  🔀 Reshuffle
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {currentEntry ? (
        <div
          className={
            minimized
              ? [
                  'mini-stream-dock',
                  hasExpandedMinimizedYt ? 'mini-stream-dock-with-video' : 'mini-stream-dock-audio',
                  showMiniLyricsPanel ? 'mini-stream-dock-with-lyrics' : '',
                  isDockFlashing ? 'mini-stream-dock-flash' : '',
                ]
                  .filter(Boolean)
                  .join(' ')
              : `stream-stage-card stream-now-playing-card ${
                  isDesktopVideoStage ? 'stream-np-video-layout' : 'stream-np-audio-layout'
                }`
          }
          role={minimized ? 'region' : undefined}
          aria-label={minimized ? `Minimized Bhajan Player: ${currentEntry.title}` : undefined}
        >
          {minimized ? (
            <div className={hasExpandedMinimizedYt || showMiniLyricsPanel ? 'mini-stream-bar-col' : 'mini-stream-bar-row'}>
              <button
                type="button"
                className="mini-stream-title-btn"
                onClick={onExpand}
                title="Open full Stream player"
              >
                <span className="mini-stream-kicker">
                  {loadingDetail && !currentBhajan
                    ? `Loading audio… · ${queueIndex + 1}/${queue.length}`
                    : isDirectAudio && audioUrl
                      ? `${
                          audioError
                            ? 'Audio Error'
                            : audioBuffering
                              ? 'Buffering Audio…'
                              : isPlaying
                                ? 'Playing Audio'
                                : 'Audio Paused'
                        } · ${queueIndex + 1}/${queue.length}`
                      : activeRec?.youtubeVideoId
                        ? `${ytPlaying ? 'Playing Video' : 'Video Paused'} · ${queueIndex + 1}/${queue.length}`
                        : `Stream Ready · ${queueIndex + 1}/${queue.length}`}
                </span>
                <span className="mini-stream-title">{currentEntry.title}</span>
              </button>

              {!showMiniLyricsPanel && miniMetaItems.length > 0 && (
                <div className="mini-stream-meta-chips" aria-label="Bhajan metadata">
                  {miniMetaItems.map((item) =>
                    item.isVersions ? (
                      <button
                        key="mini-versions-chip"
                        type="button"
                        className="mini-meta-chip mini-meta-chip-btn"
                        onClick={() => setVersionsModalOpen(true)}
                        title="Switch audio or video version"
                      >
                        {item.label}
                      </button>
                    ) : (
                      <span
                        key={item.label}
                        className={item.accent ? 'mini-meta-chip mini-meta-chip-accent' : 'mini-meta-chip'}
                      >
                        {item.label}
                      </span>
                    ),
                  )}
                </div>
              )}

              <div className="mini-stream-controls">
                {hasMultipleVersions && (
                  <button
                    type="button"
                    className="btn btn-sm mini-icon-btn mini-btn-versions"
                    aria-label={`Switch version (${activeRecIdx + 1} of ${availableRecordings.length})`}
                    title="Switch audio or video version"
                    onClick={() => setVersionsModalOpen(true)}
                  >
                    ♫ {activeRecIdx + 1}/{availableRecordings.length}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm mini-icon-btn mini-btn-prev"
                  aria-label="Previous bhajan"
                  onClick={onPrev}
                  disabled={queue.length <= 1}
                >
                  ◀
                </button>
                <button
                  type="button"
                  data-play-toggle="true"
                  className="btn btn-sm btn-primary mini-icon-btn mini-btn-play"
                  aria-label={effectivePlaying ? 'Pause' : 'Play'}
                  onClick={handleTogglePlayPause}
                >
                  {effectivePlaying ? '⏸' : '▶'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm mini-icon-btn mini-btn-next"
                  aria-label="Next bhajan"
                  onClick={onNext}
                  disabled={queue.length <= 1}
                >
                  ▶▶
                </button>
                {canLike && (
                  <button
                    type="button"
                    className="like-btn mini-icon-btn mini-btn-like"
                    aria-pressed={isLiked}
                    aria-label={isLiked ? `Unlike ${currentEntry.title}` : `Like ${currentEntry.title}`}
                    onClick={() => onToggleLike(currentEntry.id)}
                  >
                    {isLiked ? '♥' : '♡'}
                  </button>
                )}
                {hasExpandedMinimizedYt && (
                  <button
                    type="button"
                    className="btn btn-sm mini-icon-btn mini-btn-collapse-yt"
                    aria-label="Pause and collapse video"
                    title="Pause and collapse video"
                    onClick={handleCollapseMiniYt}
                  >
                    ▾
                  </button>
                )}
                {canToggleMiniLyrics && !showMiniLyrics && (
                  <button
                    type="button"
                    className="btn btn-sm mini-icon-btn mini-lyrics-expand-btn mini-btn-lyrics"
                    aria-label="Show lyrics"
                    title="Show lyrics"
                    onClick={handleOpenMiniLyrics}
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <polyline points="4 10 8 6 12 10" />
                    </svg>
                  </button>
                )}
                {onDismiss && (
                  <button
                    type="button"
                    className="btn btn-sm mini-icon-btn mini-btn-close"
                    aria-label="Close minimized player"
                    onClick={onDismiss}
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="np-header">
              <div className="np-practice-header-block">
                <div className="np-meta-chips-desktop" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginBottom: '0.35rem' }}>
                  {playingFromUserQueue ? (
                    <span className="badge badge-pending">Queued</span>
                  ) : (
                    <span className="badge badge-pending">
                      Track {queueIndex + 1} of {queue.length}
                    </span>
                  )}
                  {currentEntry.deity && <span className="badge">{currentEntry.deity}</span>}
                  {(currentEntry.language || currentBhajan?.language) && (
                    <span className="badge">
                      {currentEntry.language || currentBhajan?.language}
                    </span>
                  )}
                  {currentEntry.ragaName && (
                    <span className="badge">Raga: {currentEntry.ragaName}</span>
                  )}
                  {currentEntry.beat && <span className="badge">Beat: {currentEntry.beat}</span>}
                  {(currentBhajan?.tempo || currentEntry.tempo) && (
                    <span className="badge">{currentBhajan?.tempo || currentEntry.tempo}</span>
                  )}
                  {hasAudioOption && !hasVideoOption && (
                    <span className="badge badge-verified">Audio-only</span>
                  )}
                  {isYouTubeOnly && mediaMode === 'audio' && (
                    <span className="badge">YouTube-only</span>
                  )}
                </div>

                <div className="np-practice-title-row">
                  <h2 className="np-song-title">{currentEntry.title}</h2>
                  <div className="np-practice-hero-actions">
                    {canLike && (
                      <button
                        type="button"
                        className="like-btn np-practice-icon-btn"
                        aria-pressed={isLiked}
                        aria-label={isLiked ? `Unlike ${currentEntry.title}` : `Like ${currentEntry.title}`}
                        onClick={() => onToggleLike(currentEntry.id)}
                      >
                        {isLiked ? '♥' : '♡'}
                      </button>
                    )}
                    {onOpenProjector && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary np-practice-proj-btn"
                        onClick={onOpenProjector}
                        aria-label="Open full-screen projector"
                        title="Open full-screen projector"
                      >
                        <svg
                          width="15"
                          height="15"
                          viewBox="0 0 16 16"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.75"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <rect x="1.5" y="2.5" width="13" height="9" rx="1.6" />
                          <path d="M5.5 14h5M8 11.5V14" />
                        </svg>
                      </button>
                    )}
                  </div>
                </div>

                {currentBhajan?.gentsPitch?.raw || currentBhajan?.ladiesPitch?.raw ? (
                  <p className="field-hint np-pitch-line" style={{ margin: 0 }}>
                    {currentBhajan.gentsPitch?.raw ? (
                      <span
                        style={
                          preferredPitchVoice === 'gents'
                            ? { color: 'var(--accent)', fontWeight: 700 }
                            : undefined
                        }
                      >
                        Gents: {currentBhajan.gentsPitch.raw}
                      </span>
                    ) : null}
                    {currentBhajan.gentsPitch?.raw && currentBhajan.ladiesPitch?.raw ? ' · ' : null}
                    {currentBhajan.ladiesPitch?.raw ? (
                      <span
                        style={
                          preferredPitchVoice === 'ladies'
                            ? { color: 'var(--accent)', fontWeight: 700 }
                            : undefined
                        }
                      >
                        Ladies: {currentBhajan.ladiesPitch.raw}
                      </span>
                    ) : null}
                  </p>
                ) : null}

                <div className="np-practice-meta-rail" aria-label="Bhajan metadata">
                  {!tempPlaylistLabel && mode === 'liked_only' && (
                    <span className="badge badge-pending">♥ Liked Radio</span>
                  )}
                  {!tempPlaylistLabel && mode === 'for_you' && (
                    <span className="badge badge-pending">✨ For You</span>
                  )}
                  {currentEntry.deity && <span className="badge">{currentEntry.deity}</span>}
                  {currentEntry.ragaName && <span className="badge">{currentEntry.ragaName}</span>}
                  {currentEntry.beat && <span className="badge">{currentEntry.beat}</span>}
                  {(currentBhajan?.tempo || currentEntry.tempo) && (
                    <span className="badge">{currentBhajan?.tempo || currentEntry.tempo}</span>
                  )}
                  {(currentEntry.language || currentBhajan?.language) && (
                    <span className="badge">{currentEntry.language || currentBhajan?.language}</span>
                  )}
                  {(currentBhajan?.timeOfDay || currentEntry.timeOfDay) &&
                    (currentBhajan?.timeOfDay || currentEntry.timeOfDay) !== 'anytime' && (
                      <span className="badge badge-vibe">
                        {formatTimeOfDayLabel((currentBhajan?.timeOfDay || currentEntry.timeOfDay)!)}
                      </span>
                    )}
                  {(currentBhajan?.difficultyLevel || currentEntry.difficultyLevel) && (
                    <span className="badge badge-vibe">
                      {currentBhajan?.difficultyLevel || currentEntry.difficultyLevel}
                    </span>
                  )}
                  {(currentBhajan?.moodTags || currentEntry.moodTags)?.slice(0, 2).map((mood) => (
                    <span key={mood} className="badge badge-vibe">
                      {formatMoodTagLabel(mood)}
                    </span>
                  ))}
                </div>

                {/* Single Unified Mobile Practice Action Bar */}
                <div className="np-practice-action-bar">
                  <div className="np-practice-transport-group">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={onPrev}
                      disabled={queue.length <= 1 && !playingFromUserQueue}
                      aria-label="Previous bhajan"
                    >
                      ◀
                    </button>
                    <button
                      type="button"
                      data-play-toggle="true"
                      className="btn btn-sm btn-primary"
                      onClick={handleTogglePlayPause}
                      aria-label={effectivePlaying ? 'Pause' : 'Play'}
                    >
                      {effectivePlaying ? '⏸' : '▶'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={onNext}
                      disabled={queue.length <= 1 && userQueue.length === 0}
                      aria-label="Next bhajan"
                    >
                      ▶▶
                    </button>
                  </div>

                  {hasVideoOption && (
                    <div className="segmented-pills" role="group" aria-label="Playback media mode">
                      <button
                        type="button"
                        className="segmented-pill-btn"
                        aria-pressed={mediaMode === 'audio'}
                        onClick={() => handleSwitchMediaMode('audio')}
                      >
                        Audio
                      </button>
                      <button
                        type="button"
                        className="segmented-pill-btn"
                        aria-pressed={mediaMode === 'video'}
                        onClick={() => handleSwitchMediaMode('video')}
                      >
                        Video
                      </button>
                    </div>
                  )}

                  {hasPracticeAudio && (
                    <button
                      type="button"
                      className={`btn btn-sm${practiceTrackOn ? ' btn-primary' : ''}`}
                      aria-pressed={practiceTrackOn}
                      onClick={() => setPracticeTrackOn((v) => !v)}
                      title={
                        practiceTrackOn
                          ? 'Playing vocal-removed Practice track (click for original vocals)'
                          : 'Switch to vocal-removed Practice backing track'
                      }
                    >
                      🎹 {practiceTrackOn ? 'Practice On' : 'Practice'}
                    </button>
                  )}

                  {hasMultipleVersions && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setVersionsModalOpen(true)}
                    >
                      ♫ {activeRecIdx + 1}/{availableRecordings.length}
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={onReshuffle}
                    aria-label="Reshuffle queue"
                    title="Reshuffle"
                  >
                    🔀
                  </button>

                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-expanded={practiceMoreOpen}
                    aria-label="Filters, Share, and Edit"
                    title="More options & filters"
                    onClick={() => setPracticeMoreOpen((v) => !v)}
                  >
                    ⋯{hasCustomFilters ? ' ●' : ''}
                  </button>
                </div>

                {practiceMoreOpen && (
                  <div className="stream-mobile-filter-sheet" role="region" aria-label="More stream options and filters">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <div className="segmented-pills" role="group" aria-label="Stream radio mode">
                        <button
                          type="button"
                          className="segmented-pill-btn"
                          aria-pressed={!tempPlaylistLabel && mode === 'discovery'}
                          onClick={() => onModeChange('discovery')}
                        >
                          Random
                        </button>
                        {canLike && likedSet.size >= 3 && (
                          <button
                            type="button"
                            className="segmented-pill-btn"
                            aria-pressed={!tempPlaylistLabel && mode === 'for_you'}
                            onClick={() => onModeChange('for_you')}
                          >
                            For You
                          </button>
                        )}
                        {canLike && (
                          <button
                            type="button"
                            className="segmented-pill-btn"
                            aria-pressed={!tempPlaylistLabel && mode === 'liked_only'}
                            onClick={() => onModeChange('liked_only')}
                          >
                            Liked
                          </button>
                        )}
                      </div>
                      <div style={{ display: 'inline-flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                        {onAddToPlaylist && currentEntry && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setPracticeMoreOpen(false);
                              onAddToPlaylist(currentEntry);
                            }}
                          >
                            + Playlist
                          </button>
                        )}
                        {onShareCurrent && (
                          <button type="button" className="btn btn-sm" onClick={onShareCurrent}>
                            ↗ Share
                          </button>
                        )}
                        {onSuggestLyrics && currentEntry && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setPracticeMoreOpen(false);
                              onSuggestLyrics(
                                currentEntry.id,
                                activeLyricsSet && activeLyricsSet.script !== 'roman'
                                  ? 'alternate_lyrics'
                                  : 'lyric_correction',
                                activeLyricsSet?.script,
                              );
                            }}
                            title="Edit this bhajan"
                          >
                            ✎ Edit
                          </button>
                        )}
                      </div>
                    </div>

                    {!tempPlaylistLabel && (
                      <>
                        {multiFilterSummary ? (
                          <div className="field-hint" style={{ margin: 0, fontSize: '0.74rem' }}>
                            Active filters: <strong>{multiFilterSummary}</strong>
                          </div>
                        ) : null}
                        <div className="stream-mobile-filter-grid">
                        {mode === 'discovery' && (
                          <select
                            aria-label="Language filter"
                            className="select-control"
                            value={languageFilter}
                            onChange={(e) => onLanguageFilterChange(e.target.value as StreamLanguageFilter)}
                          >
                            {STREAM_LANGUAGE_OPTIONS.map((opt) => (
                              <option key={`p-mob-${opt.value}`} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        )}
                        <select
                          aria-label="Deity filter"
                          className="select-control"
                          value={deityFilter}
                          onChange={(e) => onDeityFilterChange(e.target.value)}
                        >
                          {deityChoices.map((d) => (
                            <option key={`p-d-${d}`} value={d}>
                              Deity: {d}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Raga filter"
                          className="select-control"
                          value={ragaFilter}
                          onChange={(e) => onRagaFilterChange(e.target.value)}
                        >
                          <option value="">All Ragas</option>
                          {availableRagas.map((r) => (
                            <option key={`p-r-${r}`} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Beat filter"
                          className="select-control"
                          value={beatFilter}
                          onChange={(e) => onBeatFilterChange(e.target.value)}
                        >
                          {STREAM_BEAT_OPTIONS.map((opt) => (
                            <option key={`p-b-${opt.value || 'all'}`} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Speed filter"
                          className="select-control"
                          value={tempoFilter}
                          onChange={(e) => onTempoFilterChange(e.target.value)}
                        >
                          {STREAM_TEMPO_OPTIONS.map((opt) => (
                            <option key={`p-t-${opt.value || 'all'}`} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      </>
                    )}

                    <div className="stream-mobile-filter-footer">
                      <label className="stream-mobile-autoadvance">
                        <input type="checkbox" checked={autoPlay} onChange={onToggleAutoPlay} />
                        <span>Auto-advance</span>
                      </label>
                      <div style={{ display: 'flex', gap: '0.4rem' }}>
                        {hasCustomFilters && onResetFilters && (
                          <button type="button" className="btn btn-sm" onClick={onResetFilters}>
                            Reset
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => setPracticeMoreOpen(false)}
                        >
                          Done
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="np-header-controls np-header-controls-desktop">
                <div className="segmented-pills" role="group" aria-label="Playback media mode">
                  <button
                    type="button"
                    className="segmented-pill-btn"
                    aria-pressed={mediaMode === 'audio'}
                    onClick={() => handleSwitchMediaMode('audio')}
                  >
                    Audio
                  </button>
                  <button
                    type="button"
                    className="segmented-pill-btn"
                    aria-pressed={mediaMode === 'video'}
                    onClick={() => handleSwitchMediaMode('video')}
                    title={
                      hasVideoOption
                        ? 'Switch to YouTube video recording'
                        : 'Prefer video when available'
                    }
                  >
                    Video{hasVideoOption ? '' : ' ·'}
                  </button>
                </div>

                {hasPracticeAudio && (
                  <button
                    type="button"
                    className={`btn btn-sm${practiceTrackOn ? ' btn-primary' : ''}`}
                    aria-pressed={practiceTrackOn}
                    onClick={() => setPracticeTrackOn((v) => !v)}
                    title={
                      practiceTrackOn
                        ? 'Playing vocal-removed Practice track (click for original vocals)'
                        : 'Switch to vocal-removed Practice backing track'
                    }
                  >
                    🎹 {practiceTrackOn ? 'Practice (No Vocals)' : 'Practice Track'}
                  </button>
                )}

                {hasMultipleVersions && (
                  <button
                    type="button"
                    className="btn btn-sm versions-trigger-btn"
                    onClick={() => setVersionsModalOpen(true)}
                    title={`Switch version (currently playing ${activeRec?.label || 'Version'})`}
                  >
                    ♫ Versions ({activeRecIdx + 1}/{availableRecordings.length})
                  </button>
                )}

                {onAddToPlaylist && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onAddToPlaylist(currentEntry)}
                    title={`Add ${currentEntry.title} to a playlist`}
                  >
                    + Playlist
                  </button>
                )}

                {onShareCurrent && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={onShareCurrent}
                    title="Copy shareable link for this bhajan"
                  >
                    ↗ Share
                  </button>
                )}

                {onSuggestLyrics && currentEntry && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      onSuggestLyrics(
                        currentEntry.id,
                        activeLyricsSet && activeLyricsSet.script !== 'roman'
                          ? 'alternate_lyrics'
                          : 'lyric_correction',
                        activeLyricsSet?.script,
                      )
                    }
                    title="Edit lyrics, metadata, or audio (sent for admin review)"
                  >
                    ✎ Edit
                  </button>
                )}

                <div className="stream-controls-row">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={onPrev}
                    disabled={queue.length <= 1 && !playingFromUserQueue}
                  >
                    ◀ Prev
                  </button>
                  {canLike && (
                    <button
                      type="button"
                      className="like-btn"
                      aria-pressed={isLiked}
                      aria-label={isLiked ? `Unlike ${currentEntry.title}` : `Like ${currentEntry.title}`}
                      onClick={() => onToggleLike(currentEntry.id)}
                    >
                      {isLiked ? '♥ Liked' : '♡ Like'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={onNext}
                    disabled={queue.length <= 1 && userQueue.length === 0}
                  >
                    Next ▶
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Both <audio> and <YouTubeSegmentPlayer> stay mounted at child index 1 across full <-> minimized and tab toggles for zero-interruption playback */}
          <div
            key="stream-media-slot"
            className={
              minimized
                ? hasMinimizedYt
                  ? ytMiniExpanded
                    ? 'mini-stream-yt-slot'
                    : 'mini-stream-yt-slot mini-stream-yt-slot-collapsed'
                  : 'mini-stream-audio-slot'
                : 'np-media-slot'
            }
          >
            {audioUrl ? (
              <div style={{ display: 'grid', gap: '0.5rem' }}>
                <audio
                  ref={audioRef}
                  key={`${currentEntry.id}-${audioUrl}`}
                  controls={false}
                  preload="auto"
                  muted={isMuted}
                  onLoadStart={() => {
                    setAudioBuffering(true);
                    setAudioError(null);
                  }}
                  onWaiting={() => setAudioBuffering(true)}
                  onCanPlay={() => setAudioBuffering(false)}
                  onPlaying={() => {
                    setIsPlaying(true);
                    setAudioBuffering(false);
                    setAudioError(null);
                    setAutoplayBlocked(false);
                  }}
                  onPlay={() => {
                    setIsPlaying(true);
                    setAudioError(null);
                    setAutoplayBlocked(false);
                  }}
                  onPause={() => {
                    setIsPlaying(false);
                    setAudioBuffering(false);
                  }}
                  onLoadedMetadata={(e) => {
                    const dur = e.currentTarget.duration;
                    if (Number.isFinite(dur) && dur > 0) {
                      setAudioDurationSec(dur);
                    }
                    if (pendingAudioSeekRef.current !== null) {
                      const targetSec = Math.min(
                        Math.max(0, pendingAudioSeekRef.current),
                        Number.isFinite(dur) && dur > 0 ? dur : pendingAudioSeekRef.current,
                      );
                      pendingAudioSeekRef.current = null;
                      try {
                        e.currentTarget.currentTime = targetSec;
                      } catch {
                        // ignore
                      }
                    }
                  }}
                  onDurationChange={(e) => {
                    const dur = e.currentTarget.duration;
                    if (Number.isFinite(dur) && dur > 0) {
                      setAudioDurationSec(dur);
                    }
                  }}
                  onTimeUpdate={(e) => {
                    setAudioCurrentSec(e.currentTarget.currentTime);
                  }}
                  onError={() => {
                    setIsPlaying(false);
                    setAudioBuffering(false);
                    setAudioError('Audio failed to load — tap ▶ to retry or click Next.');
                  }}
                  onEnded={() => {
                    setIsPlaying(false);
                    setAudioBuffering(false);
                    setAudioCurrentSec(0);
                    if (autoPlay) onNext();
                  }}
                  src={audioUrl}
                  style={{ display: 'none' }}
                />
                {!minimized && (
                  <div className="devotional-scrubber-box">
                    <div className="devotional-scrubber-row">
                      <button
                        type="button"
                        data-play-toggle="true"
                        className="btn btn-sm btn-primary mini-icon-btn"
                        onClick={handleTogglePlayPause}
                        aria-label={isPlaying ? 'Pause' : 'Play'}
                        title={isPlaying ? 'Pause' : 'Play'}
                      >
                        {isPlaying ? '⏸' : '▶'}
                      </button>
                      <span className="devotional-time-label">
                        {formatClockSec(audioCurrentSec)}
                      </span>
                      <input
                        type="range"
                        className="devotional-slider"
                        min={0}
                        max={audioDurationSec > 0 ? audioDurationSec : 100}
                        step={0.5}
                        value={audioDurationSec > 0 ? Math.min(audioCurrentSec, audioDurationSec) : 0}
                        disabled={audioDurationSec <= 0}
                        aria-label="Audio playback position"
                        aria-valuetext={`${formatClockSec(audioCurrentSec)} of ${formatClockSec(audioDurationSec)}`}
                        style={
                          {
                            '--attr-min': 0,
                            '--attr-max': audioDurationSec > 0 ? audioDurationSec : 100,
                            '--control-value':
                              audioDurationSec > 0 ? Math.min(audioCurrentSec, audioDurationSec) : 0,
                          } as React.CSSProperties
                        }
                        onChange={(e) => handleSeekAudio(Number(e.currentTarget.value))}
                      />
                      <span className="devotional-time-label" style={{ textAlign: 'right' }}>
                        {formatClockSec(audioDurationSec)}
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm mini-icon-btn"
                        onClick={handleToggleMute}
                        aria-pressed={isMuted}
                        aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                        title={isMuted ? 'Unmute (M)' : 'Mute (M)'}
                      >
                        {isMuted ? '🔇' : '🔊'}
                      </button>
                    </div>
                    {audioError ? (
                      <p className="field-hint" style={{ margin: '0.35rem 0 0', color: 'var(--danger)' }}>
                        {audioError}
                      </p>
                    ) : audioBuffering ? (
                      <p className="field-hint" style={{ margin: '0.35rem 0 0' }}>
                        Buffering audio stream…
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
            ) : activeRec?.youtubeVideoId ? (
              <YouTubeSegmentPlayer
                ref={ytRef}
                videoId={activeRec.youtubeVideoId}
                title={activeRec.label}
                startSec={activeRec.startSec}
                endSec={activeRec.endSec}
                fallbackDurationSec={fallbackYtDurationSec}
                embeddable={activeRec.embeddable}
                autoPlay={autoPlay}
                minimized={minimized}
                onPlayStateChange={handleYtPlayStateChange}
                onProgressChange={handleYtProgressChange}
                onAutoplayBlocked={autoPlay ? handleYtAutoplayBlocked : undefined}
                initialOffsetSec={ytInitialOffsetSec}
                onEnded={autoPlay ? onNext : undefined}
              />
            ) : minimized ? null : loadingDetail && !currentBhajan ? (
              <div className="skeleton-stack" aria-label="Loading stream audio and lyrics">
                <div className="skeleton-bar skeleton-shimmer" />
                <p className="field-hint" style={{ margin: 0 }}>
                  Loading stream audio and lyrics…
                </p>
              </div>
            ) : currentBhajan === null && onRetryDetail ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.6rem' }}>
                <p className="field-hint" style={{ margin: 0 }}>
                  Could not load audio and lyrics for this bhajan right now.
                </p>
                <button type="button" className="btn btn-sm" onClick={onRetryDetail}>
                  Retry
                </button>
              </div>
            ) : (
              <p className="field-hint" style={{ margin: 0 }}>
                No playable audio source is linked to this bhajan yet — click Next.
              </p>
            )}
          </div>

          {minimized ? (
            showMiniLyricsPanel ? (
              <section
                className="mini-stream-lyrics-panel"
                aria-label={
                  activeLyricsSet?.language
                    ? `Bhajan lyrics (${activeLyricsSet.language})`
                    : 'Bhajan lyrics'
                }
              >
                <div
                  ref={miniLyricsScrollRef}
                  className="mini-stream-lyrics-scroll"
                  tabIndex={0}
                >
                  {hasLyrics ? (
                    <div
                      className={
                        useTwoColMiniLyrics
                          ? 'mini-stream-lyrics-lines mini-stream-lyrics-two-col'
                          : 'mini-stream-lyrics-lines mini-stream-lyrics-single-col'
                      }
                    >
                      {rawLyricLines.map((line, i) =>
                        line.trim().length === 0 ? (
                          <div key={`gap-${i}`} className="mini-stream-lyric-gap" aria-hidden="true" />
                        ) : (
                          <div key={`${i}-${line}`} className="mini-stream-lyric-line">
                            {line}
                          </div>
                        ),
                      )}
                      {renderRelatedLanguageNotes(
                        currentBhajan?.relatedLanguageVersions,
                        handleOpenRelated,
                        true,
                      )}
                    </div>
                  ) : loadingDetail && !currentBhajan ? (
                    <p className="mini-stream-lyrics-empty">Loading lyrics…</p>
                  ) : (
                    <div>
                      {miniMetaItems.length > 0 && (
                        <div className="mini-stream-meta-chips" aria-label="Bhajan metadata">
                          {miniMetaItems.map((item) => (
                            <span
                              key={item.label}
                              className={item.accent ? 'mini-meta-chip mini-meta-chip-accent' : 'mini-meta-chip'}
                            >
                              {item.label}
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="mini-stream-lyrics-empty">
                        <span>Lyrics not added yet.</span>
                        {onSuggestLyrics && currentEntry && (
                          <button
                            type="button"
                            className="mini-lyrics-script-btn"
                            onClick={() =>
                              onSuggestLyrics(
                                currentEntry.id,
                                'lyric_correction',
                                activeLyricsSet?.script,
                              )
                            }
                          >
                            ✎ Edit
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
                <div className="mini-lyrics-corner-actions">
                  {lyricsSets.length > 1 && (
                    <button
                      type="button"
                      className="mini-lyrics-script-btn"
                      title="Switch lyrics script (temporary for this bhajan)"
                      onClick={() =>
                        setMiniLyricsSetIdx((idx) => (idx + 1) % lyricsSets.length)
                      }
                    >
                      {formatLyricsSetLabel(activeLyricsSet, 'short')}
                    </button>
                  )}
                  {onSuggestLyrics && currentEntry && (
                    <button
                      type="button"
                      className="mini-lyrics-script-btn"
                      title="Edit lyrics, metadata, or audio (sent for admin review)"
                      onClick={() =>
                        onSuggestLyrics(
                          currentEntry.id,
                          activeLyricsSet && activeLyricsSet.script !== 'roman'
                            ? 'alternate_lyrics'
                            : 'lyric_correction',
                          activeLyricsSet?.script,
                        )
                      }
                    >
                      ✎ Edit
                    </button>
                  )}
                  {onOpenProjector && (
                    <button
                      type="button"
                      className="mini-lyrics-collapse-btn"
                      aria-label="Open full-screen lyrics projector"
                      title="Open full-screen lyrics projector"
                      onClick={onOpenProjector}
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 16 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <polyline points="10 2 14 2 14 6" />
                        <polyline points="6 14 2 14 2 10" />
                        <line x1="14" y1="2" x2="9.5" y2="6.5" />
                        <line x1="2" y1="14" x2="6.5" y2="9.5" />
                      </svg>
                    </button>
                  )}
                  <button
                    type="button"
                    className="mini-lyrics-collapse-btn"
                    aria-label="Hide lyrics"
                    title="Hide lyrics"
                    onClick={() => setShowMiniLyrics(false)}
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <polyline points="4 6 8 10 12 6" />
                    </svg>
                  </button>
                </div>
              </section>
            ) : null
          ) : (
            <section className="np-tabs-panel" aria-label="Lyrics, Up Next, and Same Raga">
              <div className="np-tablist" role="tablist" aria-label="Now Playing sections">
                <button
                  ref={(el) => {
                    npTabRefs.current.lyrics = el;
                  }}
                  type="button"
                  id="np-tab-lyrics"
                  role="tab"
                  className="np-tab"
                  aria-selected={nowPlayingTab === 'lyrics'}
                  tabIndex={nowPlayingTab === 'lyrics' ? 0 : -1}
                  onClick={() => setNowPlayingTab('lyrics')}
                  onKeyDown={(e) => handleNpTabKeyDown(e, 'lyrics')}
                >
                  Lyrics
                </button>
                <button
                  ref={(el) => {
                    npTabRefs.current.up_next = el;
                  }}
                  type="button"
                  id="np-tab-up-next"
                  role="tab"
                  className="np-tab"
                  aria-selected={nowPlayingTab === 'up_next'}
                  tabIndex={nowPlayingTab === 'up_next' ? 0 : -1}
                  onClick={() => setNowPlayingTab('up_next')}
                  onKeyDown={(e) => handleNpTabKeyDown(e, 'up_next')}
                >
                  Up Next ({upNextBadgeCount})
                </button>
                <button
                  ref={(el) => {
                    npTabRefs.current.same_raga = el;
                  }}
                  type="button"
                  id="np-tab-same-raga"
                  role="tab"
                  className="np-tab"
                  aria-selected={nowPlayingTab === 'same_raga'}
                  tabIndex={nowPlayingTab === 'same_raga' ? 0 : -1}
                  onClick={() => setNowPlayingTab('same_raga')}
                  onKeyDown={(e) => handleNpTabKeyDown(e, 'same_raga')}
                >
                  Same Raga ({sameRagaItems.length})
                </button>
              </div>

              <div
                role="tabpanel"
                aria-labelledby="np-tab-lyrics"
                hidden={nowPlayingTab !== 'lyrics'}
                tabIndex={nowPlayingTab === 'lyrics' ? 0 : undefined}
              >
                <div className="np-tabpanel-inner">
                  {loadingDetail && !currentBhajan ? (
                    <div className="skeleton-stack" aria-label="Loading lyrics">
                      <div className="skeleton-line skeleton-shimmer" style={{ width: '78%' }} />
                      <div className="skeleton-line skeleton-shimmer" style={{ width: '92%' }} />
                      <div className="skeleton-line skeleton-shimmer" style={{ width: '70%' }} />
                      <div className="skeleton-line skeleton-shimmer" style={{ width: '86%' }} />
                      <div className="skeleton-line skeleton-shimmer" style={{ width: '64%' }} />
                      <div className="skeleton-line skeleton-shimmer" style={{ width: '80%' }} />
                    </div>
                  ) : activeLyricsSet?.lines?.length ? (
                    <>
                      <div className="devotional-lyrics-size-row np-practice-lyrics-bar" style={{ marginTop: 0 }}>
                        {lyricsSets.length > 3 ? (
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'nowrap' }}>
                            <select
                              className="lyrics-script-select"
                              aria-label="Lyrics script (temporary for this bhajan)"
                              title="Switch script for this bhajan (global Account setting stays primary)"
                              value={safeLyricsSetIdx}
                              onChange={(e) => {
                                const nextIdx = Number(e.currentTarget.value);
                                setMiniLyricsSetIdx(nextIdx);
                                const nextScript = lyricsSets[nextIdx]?.script;
                                if (nextScript) onScriptViewed?.(nextScript);
                              }}
                            >
                              {lyricsSets.map((setItem, idx) => (
                                <option key={`${setItem.script}-${idx}`} value={idx}>
                                  {formatLyricsSetLabel(setItem, 'full')}
                                </option>
                              ))}
                            </select>
                            {romanLyricsIdx >= 0 && preferredNonRomanIdx >= 0 && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                title="Toggle between Roman and Indic script for this bhajan"
                                onClick={() => {
                                  const nextIdx =
                                    safeLyricsSetIdx === romanLyricsIdx
                                      ? preferredNonRomanIdx
                                      : romanLyricsIdx;
                                  setMiniLyricsSetIdx(nextIdx);
                                  const nextScript = lyricsSets[nextIdx]?.script;
                                  if (nextScript) onScriptViewed?.(nextScript);
                                }}
                              >
                                {safeLyricsSetIdx === romanLyricsIdx
                                  ? `⇄ ${formatLyricsSetLabel(lyricsSets[preferredNonRomanIdx], 'short')}`
                                  : '⇄ Roman'}
                              </button>
                            )}
                          </div>
                        ) : lyricsSets.length > 1 ? (
                          <div className="segmented-pills" role="group" aria-label="Lyrics script">
                            {lyricsSets.map((setItem, idx) => (
                              <button
                                key={`${setItem.script}-${idx}`}
                                type="button"
                                className="segmented-pill-btn"
                                aria-pressed={idx === safeLyricsSetIdx}
                                onClick={() => {
                                  setMiniLyricsSetIdx(idx);
                                  if (setItem.script) onScriptViewed?.(setItem.script);
                                }}
                              >
                                {formatLyricsSetLabel(setItem, 'short')}
                              </button>
                            ))}
                          </div>
                        ) : null}
                        <label
                          htmlFor={`lyrics-size-${currentBhajan?.id || 'stream'}`}
                          className="devotional-lyrics-size-label lyrics-slider-desktop"
                        >
                          Verse Size: {lyricsFontSize}px
                        </label>
                        <input
                          id={`lyrics-size-${currentBhajan?.id || 'stream'}`}
                          type="range"
                          className="devotional-slider lyrics-slider-desktop"
                          min={MIN_LYRICS_FONT_SIZE}
                          max={MAX_LYRICS_FONT_SIZE}
                          step={1}
                          value={lyricsFontSize}
                          aria-label="Lyrics verse text size"
                          aria-valuetext={`${lyricsFontSize} pixels`}
                          style={
                            {
                              maxWidth: '170px',
                              '--attr-min': MIN_LYRICS_FONT_SIZE,
                              '--attr-max': MAX_LYRICS_FONT_SIZE,
                              '--control-value': lyricsFontSize,
                            } as React.CSSProperties
                          }
                          onChange={(e) => handleLyricsFontSizeChange(Number(e.currentTarget.value))}
                        />
                        <div className="lyrics-stepper-mobile" role="group" aria-label="Adjust verse font size">
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => handleLyricsFontSizeChange(lyricsFontSize - 2)}
                            disabled={lyricsFontSize <= MIN_LYRICS_FONT_SIZE}
                            aria-label="Decrease lyrics size"
                          >
                            A−
                          </button>
                          <span className="lyrics-stepper-val">{lyricsFontSize}</span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => handleLyricsFontSizeChange(lyricsFontSize + 2)}
                            disabled={lyricsFontSize >= MAX_LYRICS_FONT_SIZE}
                            aria-label="Increase lyrics size"
                          >
                            A+
                          </button>
                        </div>
                        {activeLyricsSet.script === 'roman' && (
                          <button
                            type="button"
                            className={`btn btn-sm${pronounceEnabled ? ' btn-primary' : ''}`}
                            aria-pressed={pronounceEnabled}
                            onClick={() => {
                              setPronounceEnabled((prev) => {
                                const next = !prev;
                                try {
                                  localStorage.setItem('bhajami_pronounce_guide', next ? '1' : '0');
                                } catch {
                                  // ignore
                                }
                                if (!next) setSelectedPronounceWord(null);
                                return next;
                              });
                            }}
                            title="Toggle unobtrusive Sanskrit/Indic pronunciation hints on tricky words"
                          >
                            🗣️ Pronounce
                          </button>
                        )}
                        {activeLyricsSet.script === 'roman' && pronounceEnabled && (
                          <button
                            type="button"
                            className={`btn btn-sm${pronounceInterlinear ? ' btn-primary' : ''}`}
                            aria-pressed={pronounceInterlinear}
                            onClick={() => {
                              setPronounceInterlinear((prev) => {
                                const next = !prev;
                                try {
                                  localStorage.setItem('bhajami_pronounce_interlinear', next ? '1' : '0');
                                } catch {
                                  // ignore
                                }
                                return next;
                              });
                            }}
                            title="Show faint phonetic cues beneath each line (great for Bal Vikas / SSE learners)"
                          >
                            Under-line
                          </button>
                        )}
                        {onOpenProjector && (
                          <button
                            type="button"
                            className="btn btn-sm np-projector-desktop"
                            onClick={onOpenProjector}
                            title="Open full-screen lyrics projector (stays active across Prev/Next and auto-advance)"
                            aria-label="Projector view"
                          >
                            <svg
                              width="14"
                              height="14"
                              viewBox="0 0 16 16"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.75"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <rect x="1.5" y="2.5" width="13" height="9" rx="1.6" />
                              <path d="M5.5 14h5M8 11.5V14" />
                            </svg>
                            <span>Projector</span>
                          </button>
                        )}
                        {onSuggestLyrics && currentEntry && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              onSuggestLyrics(
                                currentEntry.id,
                                activeLyricsSet && activeLyricsSet.script !== 'roman'
                                  ? 'alternate_lyrics'
                                  : 'lyric_correction',
                                activeLyricsSet?.script,
                              )
                            }
                            title="Edit lyrics, metadata, or audio (sent for admin review)"
                          >
                            ✎ Edit
                          </button>
                        )}
                      </div>
                      {pronounceEnabled && selectedPronounceWord && (
                        <PronounceWordCard
                          word={selectedPronounceWord.word}
                          entry={selectedPronounceWord.entry}
                          onClose={() => setSelectedPronounceWord(null)}
                        />
                      )}
                      <div
                        className="np-lyrics-body"
                        style={{
                          marginTop: '0.65rem',
                          display: 'grid',
                          gap: '0.3rem',
                          lineHeight: 1.58,
                        }}
                      >
                        {activeLyricsSet.lines.map((line, i) => (
                          <div key={`${i}-${line}`} style={{ fontSize: `${lyricsFontSize}px` }}>
                            {pronounceEnabled && activeLyricsSet.script === 'roman' ? (
                              <PronounceLyricsLine
                                line={line}
                                dict={pronounceDict}
                                showInterlinear={pronounceInterlinear}
                                selectedWordKey={selectedPronounceWord?.key ?? null}
                                onSelectWord={(key, word, entry) =>
                                  setSelectedPronounceWord((cur) =>
                                    cur?.key === key ? null : { key, word, entry },
                                  )
                                }
                              />
                            ) : (
                              line
                            )}
                          </div>
                        ))}
                        {scriptFallbackNotice && (
                          <p className="field-hint" style={{ margin: '0.25rem 0 0', fontSize: '0.78rem' }}>
                            {scriptFallbackNotice}
                          </p>
                        )}
                        {(activeLyricsSet.source === 'ai_transliterated' || activeLyricsSet.source === 'derived') && (
                          <p className="field-hint" style={{ margin: '0.25rem 0 0', fontSize: '0.78rem' }}>
                            Auto-transliterated script
                            {onSuggestLyrics && currentEntry ? (
                              <>
                                {' · '}
                                <button
                                  type="button"
                                  onClick={() =>
                                    onSuggestLyrics(
                                      currentEntry.id,
                                      'alternate_lyrics',
                                      activeLyricsSet.script,
                                    )
                                  }
                                  style={{
                                    background: 'none',
                                    border: 'none',
                                    padding: 0,
                                    color: 'var(--accent)',
                                    font: 'inherit',
                                    fontWeight: 600,
                                    textDecoration: 'underline',
                                    cursor: 'pointer',
                                  }}
                                >
                                  Suggest fix
                                </button>
                              </>
                            ) : null}
                          </p>
                        )}
                        {showMeaning && currentBhajan?.meaning ? (
                          <p
                            className="field-hint"
                            style={{
                              marginTop: '0.65rem',
                              paddingTop: '0.55rem',
                              borderTop: '1px dashed var(--border)',
                              fontSize: '0.86rem',
                            }}
                          >
                            <strong>Meaning:</strong> {currentBhajan.meaning}
                          </p>
                        ) : null}
                        {renderRelatedLanguageNotes(
                          currentBhajan?.relatedLanguageVersions,
                          handleOpenRelated,
                          false,
                        )}
                      </div>
                    </>
                  ) : (
                    <div style={{ display: 'grid', gap: '0.55rem' }}>
                      <p className="field-hint" style={{ margin: 0 }}>
                        Lyrics are not added yet for this bhajan.
                      </p>
                      {onSuggestLyrics && currentEntry && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.55rem' }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => onSuggestLyrics(currentEntry.id, 'lyric_correction')}
                          >
                            ✎ Edit
                          </button>
                          <span className="field-hint" style={{ margin: 0 }}>
                            Enters Admin Queue as a Change Request · No login required (submitted as Universal Sairam when signed out)
                          </span>
                        </div>
                      )}
                      {(currentBhajan?.raga?.arohanam || currentBhajan?.raga?.avarohanam) && (
                        <p className="field-hint" style={{ margin: 0 }}>
                          {currentBhajan.raga.arohanam ? `Arohanam: ${currentBhajan.raga.arohanam} ` : ''}
                          {currentBhajan.raga.avarohanam ? `· Avarohanam: ${currentBhajan.raga.avarohanam}` : ''}
                        </p>
                      )}
                      {renderRelatedLanguageNotes(
                        currentBhajan?.relatedLanguageVersions,
                        handleOpenRelated,
                        false,
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div
                role="tabpanel"
                aria-labelledby="np-tab-up-next"
                hidden={nowPlayingTab !== 'up_next'}
                tabIndex={nowPlayingTab === 'up_next' ? 0 : undefined}
              >
                <div className="np-tabpanel-inner">
                  {userQueue.length > 0 && (
                    <div style={{ marginBottom: '0.9rem' }}>
                      <div className="rec-shelf-header" style={{ marginBottom: '0.4rem' }}>
                        <h3 style={{ margin: 0, fontSize: '0.96rem' }}>
                          Next in Queue ({userQueue.length})
                        </h3>
                        {onClearUserQueue && (
                          <button type="button" className="btn btn-sm" onClick={onClearUserQueue}>
                            Clear Queue
                          </button>
                        )}
                      </div>
                      <div className="track-list">
                        {userQueue.map((entry, idx) => (
                          <div key={`np-uq-${entry.id}`} className="track-row">
                            <button
                              type="button"
                              className="track-row-main"
                              onClick={() => onSelectUserQueueIndex?.(idx)}
                            >
                              <span className="track-row-badge" aria-hidden="true">
                                {idx + 1}
                              </span>
                              <span className="track-row-copy">
                                <span className="track-row-title-row">
                                  <strong className="track-row-title">{entry.title}</strong>
                                </span>
                                <span className="track-row-meta">
                                  {[entry.deity, entry.ragaName, entry.tempo].filter(Boolean).join(' · ') || 'Queued'}
                                </span>
                              </span>
                            </button>
                            {onRemoveUserQueueItem && (
                              <div className="track-row-actions">
                                <button
                                  type="button"
                                  className="btn btn-sm mini-icon-btn"
                                  aria-label={`Remove ${entry.title} from queue`}
                                  onClick={() => onRemoveUserQueueItem(entry.id)}
                                >
                                  ✕
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="rec-shelf-header" style={{ marginBottom: '0.4rem' }}>
                    <h3 style={{ margin: 0, fontSize: '0.96rem' }}>
                      {tempPlaylistLabel ? 'Up Next in Playlist' : 'Up Next in Stream'}
                    </h3>
                    <span className="field-hint">
                      {Math.max(0, queue.length - (queueIndex + 1))} remaining
                    </span>
                  </div>
                  {upNextUpcoming.length > 0 ? (
                    <div className="track-list">
                      {upNextUpcoming.map((entry, offset) => {
                        const liked = likedSet.has(entry.id);
                        return (
                          <div key={`upnext-${entry.id}-${offset}`} className="track-row">
                            <button
                              type="button"
                              className="track-row-main"
                              onClick={() => onSelectQueueIndex(queueIndex + 1 + offset)}
                            >
                              <span className="track-row-badge" aria-hidden="true">
                                ▶
                              </span>
                              <span className="track-row-copy">
                                <span className="track-row-title-row">
                                  <strong className="track-row-title">{entry.title}</strong>
                                </span>
                                <span className="track-row-meta">
                                  {[entry.deity, entry.ragaName, entry.tempo].filter(Boolean).join(' · ') || 'Bhajan'}
                                </span>
                              </span>
                            </button>
                            {canLike && (
                              <div className="track-row-actions">
                                <button
                                  type="button"
                                  className="like-btn mini-icon-btn"
                                  aria-pressed={liked}
                                  aria-label={liked ? `Unlike ${entry.title}` : `Like ${entry.title}`}
                                  onClick={() => onToggleLike(entry.id)}
                                >
                                  {liked ? '♥' : '♡'}
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="field-hint" style={{ margin: 0 }}>
                      End of current queue. Reshuffle or change filters above to load more bhajans.
                    </p>
                  )}
                </div>
              </div>

              <div
                role="tabpanel"
                aria-labelledby="np-tab-same-raga"
                hidden={nowPlayingTab !== 'same_raga'}
                tabIndex={nowPlayingTab === 'same_raga' ? 0 : undefined}
              >
                <div className="np-tabpanel-inner">
                  <div className="rec-shelf-header" style={{ marginBottom: '0.45rem' }}>
                    <h3 style={{ margin: 0, fontSize: '0.96rem' }}>
                      {sameRagaEntries.length > 0 && currentEntry.ragaName
                        ? `Same Raga · ${currentEntry.ragaName}`
                        : 'Recommended From Your Liked Ragas'}
                    </h3>
                  </div>
                  {sameRagaItems.length > 0 ? (
                    <div className="track-list">
                      {sameRagaItems.map((entry) => {
                        const liked = likedSet.has(entry.id);
                        return (
                          <div key={`sr-${entry.id}`} className="track-row">
                            <button
                              type="button"
                              className="track-row-main"
                              onClick={() => onPlayEntry(entry)}
                            >
                              <span className="track-row-badge" aria-hidden="true">
                                ▶
                              </span>
                              <span className="track-row-copy">
                                <span className="track-row-title-row">
                                  <strong className="track-row-title">{entry.title}</strong>
                                </span>
                                <span className="track-row-meta">
                                  {[entry.deity, entry.ragaName, entry.beat, entry.tempo]
                                    .filter(Boolean)
                                    .join(' · ') || 'Bhajan'}
                                </span>
                              </span>
                            </button>
                            <div className="track-row-actions">
                              {onPlayNext && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => onPlayNext(entry)}
                                >
                                  + Next
                                </button>
                              )}
                              {onAddToQueue && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => onAddToQueue(entry)}
                                >
                                  + Queue
                                </button>
                              )}
                              {canLike && (
                                <button
                                  type="button"
                                  className="like-btn mini-icon-btn"
                                  aria-pressed={liked}
                                  aria-label={liked ? `Unlike ${entry.title}` : `Like ${entry.title}`}
                                  onClick={() => onToggleLike(entry.id)}
                                >
                                  {liked ? '♥' : '♡'}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="field-hint" style={{ margin: 0 }}>
                      {canLike
                        ? 'Raga metadata is not yet listed for this track. Tap ♡ Like on bhajans you enjoy to unlock personalized Raga suggestions.'
                        : 'Raga metadata is not yet listed for this track. Sign in to unlock personalized Raga suggestions.'}
                    </p>
                  )}
                </div>
              </div>
            </section>
          )}

          {minimized ? (
            isDirectAudio && audioUrl && audioDurationSec > 0 ? (
              <div className="mini-stream-scrubber-row">
                <span className="devotional-time-label">{formatClockSec(audioCurrentSec)}</span>
                <input
                  type="range"
                  className="devotional-slider"
                  min={0}
                  max={audioDurationSec}
                  step={0.5}
                  value={Math.min(audioCurrentSec, audioDurationSec)}
                  aria-label="Minimized audio playback position"
                  aria-valuetext={`${formatClockSec(audioCurrentSec)} of ${formatClockSec(audioDurationSec)}`}
                  style={
                    {
                      '--attr-min': 0,
                      '--attr-max': audioDurationSec,
                      '--control-value': Math.min(audioCurrentSec, audioDurationSec),
                    } as React.CSSProperties
                  }
                  onChange={(e) => handleSeekAudio(Number(e.currentTarget.value))}
                />
                <span className="devotional-time-label" style={{ textAlign: 'right' }}>
                  {formatClockSec(audioDurationSec)}
                </span>
              </div>
            ) : null
          ) : (
            <div className="np-versions-slot">
              {(userQueue.length > 0 || upNextUpcoming.length > 0) && (
                <section className="np-desktop-audio-upnext" aria-label="Coming Up Next">
                  <div className="np-desktop-audio-upnext-head">
                    <span className="np-desktop-audio-upnext-title">
                      Coming Up Next ({upNextBadgeCount})
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setNowPlayingTab('up_next')}
                    >
                      View all
                    </button>
                  </div>
                  <div className="np-desktop-audio-upnext-list">
                    {userQueue.slice(0, 3).map((entry, idx) => (
                      <button
                        key={`rail-uq-${entry.id}`}
                        type="button"
                        className="np-desktop-upnext-row"
                        onClick={() => onSelectUserQueueIndex?.(idx)}
                      >
                        <span className="np-desktop-upnext-title">{entry.title}</span>
                        <span className="badge badge-pending">Queued</span>
                      </button>
                    ))}
                    {upNextUpcoming
                      .slice(0, Math.max(0, 5 - Math.min(3, userQueue.length)))
                      .map((entry, offset) => (
                        <button
                          key={`rail-up-${entry.id}-${offset}`}
                          type="button"
                          className="np-desktop-upnext-row"
                          onClick={() => onSelectQueueIndex(queueIndex + 1 + offset)}
                        >
                          <span className="np-desktop-upnext-title">{entry.title}</span>
                          <span className="np-desktop-upnext-meta">
                            {[entry.ragaName, entry.tempo].filter(Boolean).join(' · ') || 'Next'}
                          </span>
                        </button>
                      ))}
                  </div>
                </section>
              )}
              <p className="kbd-shortcuts-hint">
                Shortcuts: <kbd>Space</kbd> Play/Pause · <kbd>N</kbd>/<kbd>P</kbd> Next/Prev · {canLike ? <><kbd>L</kbd> Like · </> : null}<kbd>M</kbd> Mute · <kbd>/</kbd> Search
              </p>
            </div>
          )}
        </div>
      ) : !minimized ? (
        <div className="stream-stage-card">
          <div className="control-box">
            <p style={{ margin: 0 }}>
              {mode === 'liked_only'
                ? 'Your Liked Radio playlist is empty — tap ♡ Like on any bhajan while streaming to build your playlist.'
                : 'No bhajans matched the selected Language, Deity, Raga, Beat, or Speed filters.'}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.6rem' }}>
              {mode !== 'discovery' && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => onModeChange('discovery')}
                >
                  ▶ Switch to Random Stream
                </button>
              )}
              {hasCustomFilters && onResetFilters && (
                <button type="button" className="btn btn-sm" onClick={onResetFilters}>
                  Reset Filters
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      <RecordingVersionsModal
        open={versionsModalOpen}
        onClose={() => setVersionsModalOpen(false)}
        bhajanTitle={currentEntry?.title || 'Bhajan'}
        recordings={availableRecordings}
        activeRecordingId={activeRec?.id ?? null}
        defaultRecordingId={defaultRecordingId}
        onSelectRecording={(recId) => setSelectedRecordingId(recId)}
      />
    </div>
  );
});
