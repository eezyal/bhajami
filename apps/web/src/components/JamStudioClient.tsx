'use client';

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { onAuthStateChanged } from 'firebase/auth';
import {
  addBhajanToSetlist,
  advancePlaybackQueue,
  appendToUserQueue,
  buildBhajanShareUrl,
  buildInlinePlaylistShareUrl,
  buildSetlistItemFromEntry,
  resolveSharePlayFlag,
  buildSessionShareUrl,
  buildSharedPlaylistUrl,
  buildStreamQueue,
  buildTemporaryPlaylistQueue,
  BUILTIN_DEVOTIONAL_SKETCHES,
  clampLyricsFontSize,
  computeSameRagaEntries,
  computeSimilarBhajans,
  createBhajanSearchIndex,
  createPersonalPlaylist,
  createRandomShuffleSeed,
  DEFAULT_GUEST_THEME_ID,
  DEFAULT_VOICE_RECOGNITION_LANG,
  DEFAULT_WEB_LYRICS_FONT_SIZE,
  extractFirstName,
  findBhajanIndexEntryByParam,
  formatDevotionalGreeting,
  formatDualPitchLabel,
  formatSearchMatchBadge,
  generateSetlistId,
  getUpcomingPrefetchEntries,
  getUserInitials,
  groupRecommendationsByRaga,
  insertPlayNext,
  isSafeSketchMaskUrl,
  mergeRecentlyPlayedIds,
  mergeUserPreferencesOnSignIn,
  normalizeRagaKey,
  parseShareViewParams,
  pickStreamRecording,
  pinEntryAtQueueFront,
  resolveBestVoiceTranscript,
  projectAlternateSessionSlotsToSlideshowItems,
  projectSelectedSessionSlotsToSlideshowItems,
  recordRecentlyPlayed,
  removeBhajanFromSetlist,
  removeFromUserQueue,
  renamePersonalPlaylist,
  reorderSetlistItems,
  resolveLikedSet,
  resolveRecentlyPlayedEntries,
  sanitizeSyncedUserPreferences,
  searchBhajanIndexEntries,
  SLIDESHOW_BROADCAST_CHANNEL,
  toggleBhajanInSetlist,
  VALID_LYRICS_SCRIPT_KINDS,
  VOICE_RECOGNITION_LANG_OPTIONS,
  type Bhajan,
  type BhajanIndexEntry,
  type CatalogIndexPayload,
  type CatalogMetaPayload,
  type CatalogStats,
  type DevanagariPackPayload,
  type DevotionalSketchAsset,
  type DevotionalThemeId,
  type LyricCorrection,
  type LyricsScriptKind,
  type PreferredScriptPreference,
  type SetlistItem,
  type ShareViewState,
  type SlideshowBroadcastMessage,
  type StreamLanguageFilter,
  type StreamMediaMode,
  type StreamModeKind,
  type SubmissionType,
  type SyncedUserPreferences,
  type ThemePreference,
  type UserSetlist,
} from '@bhajami/shared';
import {
  computeLiveSessionPollDelayMs,
  createSharedPlaylistApi,
  fetchLiveSessionPollApi,
  fetchSharedPlaylistApi,
  fetchSharedSessionApi,
  patchCenterSessionApi,
  postSharedSessionCommentApi,
  type SharedSessionViewPayload,
} from '@/lib/centers-client';
import {
  consumeGoogleRedirectResult,
  getCurrentFirebaseIdToken,
  getFirebaseClientAuth,
} from '@/lib/firebase-client';
import {
  evictCachedBhajans,
  getCachedBhajan,
  getCachedCatalogIndex,
  getCachedDevaPack,
  MAX_MEM_BHAJANS,
  setCachedBhajan,
  setCachedCatalogIndex,
  setCachedDevaPack,
} from '@/lib/index-cache';
import {
  trackFirstPartyVisit,
  trackLyricsScriptSelected,
  trackWebPageView,
} from '@/lib/analytics';
import {
  checkIndicAiVoiceAvailability,
  isIndicAiVoiceSupported,
  isWebSpeechSupported,
  startAiVoiceRecording,
  startWebSpeechRecognition,
  type VoiceCaptureSession,
} from '@/lib/web-voice';
import {
  buildUserExportJson,
  deleteUserCloudData,
  loadLocalLikedIds,
  loadLocalPracticePrefs,
  loadLocalRecentlyPlayedIds,
  loadPendingFavoriteOps,
  recordFavoriteDelta,
  saveLocalLikedIds,
  saveLocalPracticePrefs,
  saveLocalRecentlyPlayedIds,
  savePendingFavoriteOps,
  syncLoadUserProfile,
  syncSaveUserProfile,
} from '@/lib/user-library';
import {
  loadLocalSetlists,
  syncDeleteUserSetlist,
  syncLoadUserSetlists,
  syncSaveUserSetlist,
} from '@/lib/user-setlists';
import {
  clearE2eLocalPersona,
  getE2eLocalSessionUser,
} from '@/lib/e2e-local-auth';
import {
  installGlobalCrashActivityListeners,
  recordActivityEvent,
} from '@/lib/activity-logger';
import { AppFeedbackDialog } from './AppFeedbackDialog';
import { MakeSlidesModal } from './MakeSlidesModal';
import { AddToPlaylistDialog } from './AddToPlaylistDialog';
import { MyPlaylistsShelf } from './MyPlaylistsShelf';
import { PlaylistDetailDialog } from './PlaylistDetailDialog';
import { ThemeToggle } from './ThemeToggle';
import { MobileBrandMenu } from './MobileBrandMenu';
import { RadioWaveIcon } from './RadioWaveIcon';
import {
  AuthDialog,
  isSessionUserAdmin,
  PRIMARY_ADMIN_EMAIL,
  type SessionUser,
} from './AuthDialog';
import { SuggestCorrectionDialog } from './SuggestCorrectionDialog';
import {
  StreamRadioView,
  type StreamPlaybackProgress,
  type StreamRadioViewHandle,
} from './StreamRadioView';
import { SlideshowOverlay } from './SlideshowOverlay';
import { CentersView } from './CentersView';

const RECENT_PLAYED_STORAGE_KEY = 'bhajami_recent_played_v1';
const PUBLIC_CDN_BASE = (process.env.NEXT_PUBLIC_CDN_BASE_URL || '').trim().replace(/\/+$/, '');

async function fetchCdnOrApi(
  cdnPath: string,
  apiPath: string,
  options?: { useCdn?: boolean; signal?: AbortSignal },
): Promise<Response> {
  if (options?.useCdn && PUBLIC_CDN_BASE) {
    try {
      const cdnRes = await fetch(`${PUBLIC_CDN_BASE}${cdnPath}`, { signal: options.signal });
      if (cdnRes.ok) return cdnRes;
    } catch {
      // Fall through seamlessly to origin /api/* endpoint
    }
  }
  return fetch(apiPath, { signal: options?.signal });
}

type AppViewMode = 'home' | 'stream' | 'liked' | 'centers';

interface JamStudioClientProps {
  initialIndex?: CatalogIndexPayload | null;
  initialBhajan?: Bhajan | null;
  initialPendingCount?: number;
  cloudMode?: boolean;
  initialShuffleSeed?: number;
}

const EMPTY_CATALOG_STATS: CatalogStats = {
  totalBhajans: 0,
  verifiedSaiRhythmsCount: 0,
  totalLocalRecordings: 0,
  bhajanDownloaderCount: 0,
  raviMp3Count: 0,
};

const EMPTY_CATALOG_INDEX: CatalogIndexPayload = {
  generatedAt: '',
  version: 0,
  stats: EMPTY_CATALOG_STATS,
  entries: [],
};

function synthesizeTierA1Bhajan(
  entry: BhajanIndexEntry,
  devaPack: DevanagariPackPayload | null,
): Bhajan {
  const lyricsSets: Bhajan['lyricsSets'] = [];
  if (Array.isArray(entry.romanLines) && entry.romanLines.length > 0) {
    lyricsSets.push({
      language: 'Roman',
      script: 'roman',
      lines: entry.romanLines,
    });
  }
  const devaLines = devaPack?.entries?.[entry.id];
  if (Array.isArray(devaLines) && devaLines.length > 0) {
    lyricsSets.push({
      language: 'Devanagari',
      script: 'devanagari',
      lines: devaLines,
    });
  }
  return {
    id: entry.id,
    slug: entry.slug,
    title: entry.title,
    deity: entry.deity ?? null,
    language: entry.language ?? null,
    raga: entry.ragaName ? { name: entry.ragaName } : null,
    beat: entry.beat ?? null,
    tempo: entry.tempo ?? null,
    gentsPitchRaw: entry.gentsPitchRaw ?? null,
    ladiesPitchRaw: entry.ladiesPitchRaw ?? null,
    lyricsSets,
    glossary: [],
    recordings: [],
    metadataSource: entry.metadataSource,
    lyricsMissing: entry.lyricsMissing,
    matchStatus: entry.matchStatus,
    missingFields: entry.missingFields,
    trackType: entry.trackType,
    slugAliases: entry.slugAliases,
    updatedAt: entry.updatedAt,
  };
}

function putBhajanCacheLru(
  prev: Record<string, Bhajan>,
  bhajan: Bhajan,
  aliasKey: string,
  protectedIds: ReadonlySet<string>,
): Record<string, Bhajan> {
  const next: Record<string, Bhajan> = { ...prev };
  delete next[aliasKey];
  delete next[bhajan.id];
  next[aliasKey] = bhajan;
  next[bhajan.id] = bhajan;

  const keys = Object.keys(next);
  if (keys.length > MAX_MEM_BHAJANS) {
    let overflow = keys.length - MAX_MEM_BHAJANS;
    for (const k of keys) {
      if (overflow <= 0) break;
      if (k === aliasKey || k === bhajan.id || protectedIds.has(k)) continue;
      delete next[k];
      overflow -= 1;
    }
  }
  return next;
}

const DEITY_FILTERS = [
  'All',
  'Ganesha',
  'Guru',
  'Devi',
  'Shiva',
  'Rama',
  'Krishna',
  'Hanuman',
  'Sai',
  'Vittala',
  'Narayana',
  'Sarva Dharma',
] as const;

const MOBILE_LANG_CHIPS: ReadonlyArray<{
  value: StreamLanguageFilter;
  label: string;
}> = [
  { value: 'sanskrit_hindi', label: 'Sanskrit / Hindi' },
  { value: 'english', label: 'English Bhajans' },
  { value: 'spanish', label: 'Spanish' },
  { value: 'telugu', label: 'Telugu' },
  { value: 'tamil', label: 'Tamil' },
  { value: 'japanese', label: 'Japanese' },
];

function toggleFilterValue<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

const MOBILE_TEMPO_CHIPS: ReadonlyArray<{
  value: string;
  label: string;
}> = [
  { value: 'Fast', label: 'Fast' },
  { value: 'Medium Fast', label: 'Medium Fast' },
  { value: 'Medium', label: 'Medium' },
  { value: 'Medium Slow', label: 'Medium Slow' },
  { value: 'Slow', label: 'Slow / Meditative' },
];

const MOBILE_DEITY_CHIPS = [
  'Devi',
  'Sai',
  'Guru',
  'Vittala',
  'Ganesha',
  'Shiva',
  'Rama',
  'Krishna',
  'Hanuman',
  'Narayana',
  'Sarva Dharma',
] as const;

const MOBILE_RAGA_CHIPS: ReadonlyArray<{
  value: string;
  label: string;
}> = [
  { value: 'Bhoop', label: 'Bhoop' },
  { value: 'Charukeshi', label: 'Charukesi' },
  { value: 'Hindolam', label: 'Hindolam' },
  { value: 'Yaman', label: 'Yaman' },
  { value: 'Bhairavi', label: 'Bhairavi' },
  { value: 'Darbari', label: 'Darbari' },
  { value: 'Shivaranjani', label: 'Shivaranjani' },
  { value: 'Bhimpalas', label: 'Bhimpalas' },
  { value: 'Pahadi', label: 'Pahadi' },
];

function bhajanDetailToIndexEntry(doc: Bhajan): BhajanIndexEntry {
  return {
    id: doc.id,
    slug: doc.slug,
    title: doc.title,
    deity: doc.deity ?? undefined,
    language: doc.language ?? undefined,
    ragaName: doc.raga?.name ?? undefined,
    beat: doc.beat ?? undefined,
    searchText: doc.title.toLowerCase(),
    phoneticTokens: [],
    lyricsMissing: doc.lyricsMissing === true,
    matchStatus: doc.matchStatus ?? 'verified',
    missingFields: doc.missingFields ?? [],
    recordingCount: doc.recordings.length,
    metadataSource: doc.metadataSource ?? 'community_contributed',
    trackType: doc.trackType,
    slugAliases: doc.slugAliases,
  };
}

export function JamStudioClient({
  initialIndex = null,
  initialBhajan = null,
  initialPendingCount = 0,
  cloudMode = false,
  initialShuffleSeed,
}: JamStudioClientProps) {
  const resolvedInitialIndex = initialIndex ?? EMPTY_CATALOG_INDEX;
  const [catalogIndex, setCatalogIndex] = useState<CatalogIndexPayload>(resolvedInitialIndex);
  const [devaPack, setDevaPack] = useState<DevanagariPackPayload | null>(null);
  const catalogVersionRef = useRef<number>(resolvedInitialIndex.version);
  catalogVersionRef.current = catalogIndex.version;
  const catalogHasDevaPackRef = useRef<boolean>(false);
  const devaFetchInFlightVersionRef = useRef<number | null>(null);
  const [bhajanCache, setBhajanCache] = useState<Record<string, Bhajan>>(() =>
    initialBhajan ? { [initialBhajan.id]: initialBhajan } : {},
  );
  const [pendingCount, setPendingCount] = useState(initialPendingCount);

  // Modals & User Session
  const [authOpen, setAuthOpen] = useState(false);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [correctionTargetId, setCorrectionTargetId] = useState<string | null>(null);
  const [correctionInitialMode, setCorrectionInitialMode] =
    useState<SubmissionType>('lyric_correction');
  const [correctionInitialScript, setCorrectionInitialScript] =
    useState<LyricsScriptKind | null>(null);
  const [correctionInitialNewTitle, setCorrectionInitialNewTitle] = useState('');
  const [respondToCorrection, setRespondToCorrection] = useState<LyricCorrection | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const isSignedInAccount = Boolean(user?.uid && user.provider !== 'guest');
  const wasSignedInRef = useRef(false);

  // All-form-factor App-Mode views, Stream Radio & Login-Synced Liked Playlist
  const [activeView, setActiveView] = useState<AppViewMode>('home');
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [likedIds, setLikedIds] = useState<string[]>([]);
  const [likedSyncStatus, setLikedSyncStatus] = useState<'device' | 'syncing' | 'synced'>('device');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [practicePrefs, setPracticePrefs] = useState<SyncedUserPreferences>({});
  const [streamEffectivePlaying, setStreamEffectivePlaying] = useState(false);
  const [streamAutoplayBlocked, setStreamAutoplayBlocked] = useState(false);
  const [streamPlaybackProgress, setStreamPlaybackProgress] = useState<StreamPlaybackProgress>({
    currentSec: 0,
    durationSec: 0,
    mediaKind: 'none',
    bhajanId: null,
    recordingKey: null,
    isPracticeTrack: false,
  });
  const [sketchPool, setSketchPool] = useState<DevotionalSketchAsset[]>(() =>
    Array.isArray(BUILTIN_DEVOTIONAL_SKETCHES) ? [...BUILTIN_DEVOTIONAL_SKETCHES] : [],
  );
  const [savedSetlists, setSavedSetlists] = useState<UserSetlist[]>([]);
  const [loadingSetlists, setLoadingSetlists] = useState(false);
  const [editingSetlistId, setEditingSetlistId] = useState<string | null>(null);
  const [addToPlaylistEntry, setAddToPlaylistEntry] = useState<BhajanIndexEntry | null>(null);
  const [openPlaylistId, setOpenPlaylistId] = useState<string | null>(null);
  const [makeSlidesOpen, setMakeSlidesOpen] = useState(false);
  const [makeSlidesInitialBhajanId, setMakeSlidesInitialBhajanId] = useState<string | null>(null);
  const [saveSetlistDraft, setSaveSetlistDraft] = useState<{
    title: string;
    occasion: string;
    items: SetlistItem[];
  } | null>(null);
  const [slideshowState, setSlideshowState] = useState<{
    open: boolean;
    deckTitle: string;
    items: SetlistItem[];
    initialIndex: number;
    followStream?: boolean;
    sessionMode?: boolean;
    alternates?: SetlistItem[];
    centerId?: string;
    sessionId?: string;
    isLiveSession?: boolean;
    impromptuMode?: boolean;
    initialDualScript?: boolean;
    initialAspectRatio?: 'auto' | '16:9' | '6:4';
    initialShowMeaning?: boolean;
    initialThemeId?: DevotionalThemeId | null;
    initialTemplateId?: string | null;
    initialOccasionPackId?: string | null;
    initialPreferredScript?: PreferredScriptPreference;
    slidesOnly?: boolean;
  } | null>(null);
  const [shareStartPosition, setShareStartPosition] = useState<{
    bhajanId: string;
    sec: number;
  } | null>(null);
  const [centerDeepLinkTarget, setCenterDeepLinkTarget] = useState<{
    centerId?: string;
    sessionId?: string;
    teamInviteCode?: string;
  } | null>(null);
  const [sharedSessionView, setSharedSessionView] = useState<{
    shareToken: string;
    data: SharedSessionViewPayload | null;
    loading: boolean;
    error: string | null;
    commentDraft: string;
    submittingComment: boolean;
  } | null>(null);
  const urlHydratedRef = useRef(false);
  const mountRandomSeedRef = useRef<number | null>(null);
  const pinnedDeepLinkEntryRef = useRef<BhajanIndexEntry | null>(null);
  const [urlScriptOverride, setUrlScriptOverride] = useState<PreferredScriptPreference | null>(null);
  const loadedSetlistUidRef = useRef<string | null>(null);
  const userDocExistsRef = useRef(false);
  const syncDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const userRef = useRef<SessionUser | null>(null);
  userRef.current = user;
  const practicePrefsRef = useRef<SyncedUserPreferences>(practicePrefs);
  practicePrefsRef.current = practicePrefs;
  const [streamMode, setStreamMode] = useState<StreamModeKind>('discovery');
  const [streamLanguage, setStreamLanguage] = useState<StreamLanguageFilter>('sanskrit_hindi');
  const [streamDeity, setStreamDeity] = useState<string>('All');
  const [streamRaga, setStreamRaga] = useState<string>('');
  const [streamBeat, setStreamBeat] = useState<string>('');
  const [streamTempo, setStreamTempo] = useState<string>('');
  const [streamLanguages, setStreamLanguages] = useState<StreamLanguageFilter[]>([]);
  const [streamDeities, setStreamDeities] = useState<string[]>([]);
  const [streamRagas, setStreamRagas] = useState<string[]>([]);
  const [streamTempos, setStreamTempos] = useState<string[]>([]);
  const [homeSelectedLanguages, setHomeSelectedLanguages] = useState<StreamLanguageFilter[]>([]);
  const [homeSelectedTempos, setHomeSelectedTempos] = useState<string[]>([]);
  const [homeSelectedDeities, setHomeSelectedDeities] = useState<string[]>([]);
  const [homeSelectedRagas, setHomeSelectedRagas] = useState<string[]>([]);
  const [homeDiscoverSeed, setHomeDiscoverSeed] = useState<number>(
    () => initialShuffleSeed ?? 1,
  );
  const [streamSeed, setStreamSeed] = useState<number>(() => initialShuffleSeed ?? 1);
  const [streamQueue, setStreamQueue] = useState<BhajanIndexEntry[]>(() =>
    buildStreamQueue(resolvedInitialIndex.entries, {
      mode: 'discovery',
      likedIds: [],
      languageFilter: 'sanskrit_hindi',
      mediaMode: 'audio',
      seed: initialShuffleSeed ?? 1,
    }),
  );
  const [streamIdx, setStreamIdx] = useState(0);
  const [streamAutoPlay, setStreamAutoPlay] = useState(true);
  const [streamSessionActive, setStreamSessionActive] = useState(false);
  const [streamMediaMode, setStreamMediaMode] = useState<StreamMediaMode>('audio');
  const [selectedStreamRecording, setSelectedStreamRecording] = useState<{
    bhajanId: string;
    recordingId: string;
  } | null>(null);
  const [streamLoadingDetail, setStreamLoadingDetail] = useState(false);
  const [tempPlaylist, setTempPlaylist] = useState<{
    label: string;
    entries: BhajanIndexEntry[];
    shuffleSeed: number;
  } | null>(null);
  const [likedRagaFilter, setLikedRagaFilter] = useState<string>('');
  const [homeQuery, setHomeQuery] = useState('');
  const deferredHomeQuery = useDeferredValue(homeQuery);
  const [homeSearchLimit, setHomeSearchLimit] = useState(9);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [aiVoiceSupported, setAiVoiceSupported] = useState(false);
  const [browserVoiceSupported, setBrowserVoiceSupported] = useState(false);
  const [voiceEngine, setVoiceEngine] = useState<'ai' | 'browser'>('ai');
  const [activeVoiceEngine, setActiveVoiceEngine] = useState<'ai' | 'browser'>('ai');
  const [aiVoicePausedReason, setAiVoicePausedReason] = useState<string | null>(null);
  const aiVoiceCooldownUntilRef = useRef(0);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voicePhase, setVoicePhase] = useState<'idle' | 'listening' | 'transcribing'>('idle');
  const [voiceInterim, setVoiceInterim] = useState('');
  const [voiceLang, setVoiceLang] = useState(DEFAULT_VOICE_RECOGNITION_LANG);
  const voiceSessionRef = useRef<VoiceCaptureSession | null>(null);
  const voiceSessionIdRef = useRef(0);
  const [userQueue, setUserQueue] = useState<BhajanIndexEntry[]>([]);
  const [activeUserEntry, setActiveUserEntry] = useState<BhajanIndexEntry | null>(null);
  const [recentlyPlayedIds, setRecentlyPlayedIds] = useState<string[]>([]);
  const recentlyPlayedIdsRef = useRef<string[]>([]);
  recentlyPlayedIdsRef.current = recentlyPlayedIds;
  const recentDirtyRef = useRef(false);
  const lastProfilePullAtRef = useRef(0);
  const [miniDockFlashToken, setMiniDockFlashToken] = useState(0);
  const [queueToast, setQueueToast] = useState<string | null>(null);
  const [projectorWindowActive, setProjectorWindowActive] = useState(false);
  const projectorWindowActiveRef = useRef(false);
  projectorWindowActiveRef.current = projectorWindowActive;
  const projectorWinRef = useRef<Window | null>(null);
  const streamViewRef = useRef<StreamRadioViewHandle>(null);
  const homeSearchInputRef = useRef<HTMLInputElement>(null);
  const prefetchingIdsRef = useRef<Set<string>>(new Set());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let needsClientReseed = false;
    try {
      const lastSeen = window.sessionStorage.getItem('bhajami-last-page-seed');
      if (
        typeof initialShuffleSeed === 'number' &&
        initialShuffleSeed > 1 &&
        lastSeen !== String(initialShuffleSeed)
      ) {
        window.sessionStorage.setItem('bhajami-last-page-seed', String(initialShuffleSeed));
      } else {
        needsClientReseed = true;
      }
    } catch {
      needsClientReseed = !(typeof initialShuffleSeed === 'number' && initialShuffleSeed > 1);
    }

    if (needsClientReseed) {
      const nextSeed = createRandomShuffleSeed(initialShuffleSeed ?? 1);
      try {
        window.sessionStorage.setItem('bhajami-last-page-seed', String(nextSeed));
      } catch {
        // Ignore storage errors
      }
      mountRandomSeedRef.current = nextSeed;
      setStreamSeed(nextSeed);
      setHomeDiscoverSeed(createRandomShuffleSeed(nextSeed));
    }

    const handlePageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setHomeDiscoverSeed((s) => createRandomShuffleSeed(s));
      if (!streamSessionActiveRef.current && !pinnedDeepLinkEntryRef.current) {
        setStreamSeed((s) => createRandomShuffleSeed(s));
      }
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, [initialShuffleSeed]);

  const loadSketchPool = useCallback(async (sketchRevision?: string) => {
    try {
      const qs = sketchRevision ? `?v=${encodeURIComponent(sketchRevision)}` : '';
      const res = await fetch(`/api/sketches${qs}`);
      if (!res.ok) return;
      const data = (await res.json()) as { sketches?: DevotionalSketchAsset[] } | null;
      if (!data || !Array.isArray(data.sketches)) return;
      const valid = data.sketches.filter(
        (item) =>
          item &&
          typeof item.id === 'string' &&
          isSafeSketchMaskUrl(item.lightUrl) &&
          isSafeSketchMaskUrl(item.darkUrl),
      );
      if (valid.length === 0) return;
      setSketchPool(valid);
      try {
        const customOnly = valid.filter((item) => item.source === 'custom');
        window.localStorage.setItem('bhajami-sketch-pool-v1', JSON.stringify(customOnly));
      } catch {
        // ignore localStorage errors
      }
    } catch {
      // Keep built-in sketches on offline/network errors
    }
  }, []);

  const showQueueToast = useCallback((message: string) => {
    setQueueToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setQueueToast(null);
    }, 2400);
  }, []);

  useEffect(() => {
    setHomeSearchLimit(9);
  }, [homeQuery]);

  // Pre-warm client-side Indic phonetic search index during idle time so first keystroke is <1ms
  useEffect(() => {
    if (catalogIndex.entries.length === 0) return;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(
        () => {
          createBhajanSearchIndex(catalogIndex.entries);
        },
        { timeout: 600 },
      );
      return () => win.cancelIdleCallback?.(idleId);
    }
    const timer = window.setTimeout(() => {
      createBhajanSearchIndex(catalogIndex.entries);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [catalogIndex.entries]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('bhajami_stream_media_mode_v1');
      if (saved === 'audio' || saved === 'video') {
        setStreamMediaMode(saved);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.catalogReady =
        catalogIndex.entries.length > 0 ? 'true' : 'false';
    }
  }, [catalogIndex.entries.length]);

  useEffect(() => {
    installGlobalCrashActivityListeners();
    recordActivityEvent('boot', {
      platform: window.innerWidth < 768 ? 'web_mobile' : 'web_desktop',
      appVersion: '0.1.0',
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      theme: document.documentElement.dataset.theme || 'stillness-minimal',
      indexVersion: catalogVersionRef.current,
    });
    void trackLyricsScriptSelected({
      cloudMode,
      script: practicePrefsRef.current.preferredScript ?? 'roman',
      source: 'session_init',
    });
    void trackFirstPartyVisit({
      cloudMode,
      script: practicePrefsRef.current.preferredScript ?? 'roman',
    });
  }, [cloudMode]);

  useEffect(() => {
    if (activeView === 'stream') {
      setStreamSessionActive(true);
    }
    recordActivityEvent('nav', { view: activeView });
    void trackWebPageView({ cloudMode, view: activeView });
  }, [activeView, cloudMode]);

  const handleStreamMediaModeChange = useCallback((next: StreamMediaMode) => {
    setSelectedStreamRecording(null);
    setStreamMediaMode(next);
    try {
      window.localStorage.setItem('bhajami_stream_media_mode_v1', next);
    } catch {
      // ignore
    }
  }, []);

  // Persist Firebase client authentication across reloads & complete Google redirect sign-in
  useEffect(() => {
    if (!cloudMode) {
      const e2eUser = getE2eLocalSessionUser(cloudMode);
      if (e2eUser) {
        setUser(e2eUser);
      }
      return;
    }
    const fb = getFirebaseClientAuth();
    if (!fb) return;
    let cancelled = false;
    void consumeGoogleRedirectResult();
    const unsub = onAuthStateChanged(fb.auth, (fbUser) => {
      if (fbUser && !fbUser.isAnonymous) {
        void (async () => {
          const tokenResult = await fbUser.getIdTokenResult().catch(() => null);
          if (cancelled) return;
          const signedEmail = fbUser.email || '';
          const isAdmin = Boolean(
            tokenResult?.claims?.admin === true ||
              (signedEmail.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL && fbUser.emailVerified),
          );
          setUser({
            name: fbUser.displayName || fbUser.email?.split('@')[0] || 'Sai Devotee',
            email: signedEmail,
            uid: fbUser.uid,
            photoURL: fbUser.photoURL ?? null,
            provider: fbUser.providerData.some((p) => p.providerId === 'google.com')
              ? 'google'
              : 'email',
            emailVerified: fbUser.emailVerified,
            isAdmin,
          });
        })();
      } else if (fbUser === null && cloudMode) {
        setUser(null);
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [cloudMode]);

  const applySyncedThemeLocally = useCallback((nextTheme?: ThemePreference) => {
    if (!nextTheme || typeof window === 'undefined') return;
    try {
      if (nextTheme === 'system') {
        window.localStorage.removeItem('bhajami-theme');
        window.localStorage.removeItem('color-scheme');
      } else {
        window.localStorage.setItem('bhajami-theme', nextTheme);
      }
    } catch {
      // Ignore storage errors
    }
    window.dispatchEvent(new CustomEvent<ThemePreference>('bhajami-theme-sync', { detail: nextTheme }));
  }, []);

  const readCurrentLocalPreferences = useCallback((): SyncedUserPreferences => {
    const stored = loadLocalPracticePrefs();
    let localTheme: ThemePreference | undefined = stored.theme;
    let localFontSize: number | undefined = stored.fontSize;
    if (typeof window !== 'undefined') {
      try {
        const rawTheme = window.localStorage.getItem('bhajami-theme');
        if (rawTheme) localTheme = rawTheme as ThemePreference;
        const rawSize = Number(window.localStorage.getItem('bhajami-lyrics-font-size'));
        if (Number.isFinite(rawSize) && rawSize > 0) {
          localFontSize = clampLyricsFontSize(rawSize, DEFAULT_WEB_LYRICS_FONT_SIZE);
        }
      } catch {
        // Ignore storage errors
      }
    }
    return sanitizeSyncedUserPreferences({
      ...stored,
      ...(localTheme ? { theme: localTheme } : {}),
      ...(localFontSize ? { fontSize: localFontSize } : {}),
    });
  }, []);

  const flushCloudSync = useCallback(
    async (overrides?: {
      favorites?: readonly string[];
      recentlyPlayed?: readonly string[];
      preferences?: SyncedUserPreferences;
      markLogin?: boolean;
    }) => {
      if (syncDebounceTimerRef.current) {
        clearTimeout(syncDebounceTimerRef.current);
        syncDebounceTimerRef.current = null;
      }
      const activeUser = userRef.current;
      if (!activeUser?.uid || activeUser.provider === 'guest') return;
      if (!cloudMode) {
        recentDirtyRef.current = false;
        setLikedSyncStatus('device');
        return;
      }
      setLikedSyncStatus('syncing');
      const result = await syncSaveUserProfile({
        uid: activeUser.uid,
        docExists: userDocExistsRef.current,
        favorites: overrides?.favorites ?? likedIdsRef.current,
        recentlyPlayed: overrides?.recentlyPlayed ?? recentlyPlayedIdsRef.current,
        preferences: overrides?.preferences ?? practicePrefsRef.current,
        email: activeUser.email,
        displayName: activeUser.name,
        photoURL: activeUser.photoURL ?? null,
        markLogin: overrides?.markLogin,
      });
      userDocExistsRef.current = result.docExists;
      if (result.ok) {
        recentDirtyRef.current = false;
        setLikedSyncStatus('synced');
        setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      } else {
        setLikedSyncStatus('device');
      }
    },
    [cloudMode],
  );

  const scheduleCloudSync = useCallback(() => {
    const activeUser = userRef.current;
    if (!activeUser?.uid || activeUser.provider === 'guest') return;
    if (syncDebounceTimerRef.current) {
      clearTimeout(syncDebounceTimerRef.current);
    }
    setLikedSyncStatus('syncing');
    syncDebounceTimerRef.current = setTimeout(() => {
      void flushCloudSync();
    }, 1000);
  }, [flushCloudSync]);

  const pullLatestCloudProfile = useCallback(async (force = false) => {
    const activeUser = userRef.current;
    if (!activeUser?.uid || activeUser.provider === 'guest') return;
    if (!cloudMode) {
      setLikedIds(loadLocalLikedIds(activeUser.uid));
      setRecentlyPlayedIds(loadLocalRecentlyPlayedIds(activeUser.uid));
      setLikedSyncStatus('device');
      return;
    }
    if (recentDirtyRef.current || syncDebounceTimerRef.current) {
      await flushCloudSync();
    }
    const nowMs = Date.now();
    if (!force && nowMs - lastProfilePullAtRef.current < 20000) return;
    lastProfilePullAtRef.current = nowMs;

    const profile = await syncLoadUserProfile(activeUser.uid);
    if (userRef.current?.uid !== activeUser.uid) return;
    userDocExistsRef.current = profile.docExists;
    setLikedIds(profile.favorites);

    const mergedRecent = mergeRecentlyPlayedIds({
      remote: profile.remoteRecentlyPlayed,
      local: loadLocalRecentlyPlayedIds(activeUser.uid),
      hasRemoteField: profile.hasRemoteRecentlyPlayed,
      localDirty: recentDirtyRef.current,
    });
    setRecentlyPlayedIds(mergedRecent);
    recentlyPlayedIdsRef.current = mergedRecent;
    saveLocalRecentlyPlayedIds(mergedRecent, activeUser.uid);

    const localPrefs = readCurrentLocalPreferences();
    const mergedPrefs = mergeUserPreferencesOnSignIn({
      remoteDocExists: profile.docExists,
      remotePrefs: profile.remotePrefs,
      guestPrefs: localPrefs,
    });
    setPracticePrefs(mergedPrefs.resolved);
    practicePrefsRef.current = mergedPrefs.resolved;
    saveLocalPracticePrefs(mergedPrefs.resolved);
    if (mergedPrefs.resolved.theme && mergedPrefs.resolved.theme !== localPrefs.theme) {
      applySyncedThemeLocally(mergedPrefs.resolved.theme);
    }
    setLikedSyncStatus('synced');
    setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  }, [applySyncedThemeLocally, flushCloudSync, readCurrentLocalPreferences]);

  // Flush pending writes when hidden; pull fresh cross-device history/favorites when focused
  useEffect(() => {
    const onVisChange = () => {
      if (document.visibilityState === 'hidden') {
        if (syncDebounceTimerRef.current || recentDirtyRef.current) {
          void flushCloudSync();
        }
      } else if (document.visibilityState === 'visible') {
        void pullLatestCloudProfile(false);
      }
    };
    const onWindowFocus = () => {
      void pullLatestCloudProfile(false);
    };
    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('focus', onWindowFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('focus', onWindowFocus);
      if (syncDebounceTimerRef.current) {
        clearTimeout(syncDebounceTimerRef.current);
      }
    };
  }, [flushCloudSync, pullLatestCloudProfile]);

  // Keep practicePrefs.theme in sync whenever ThemeToggle changes theme
  useEffect(() => {
    const onThemeChanged = (event: Event) => {
      const nextTheme = (event as CustomEvent<ThemePreference>).detail;
      if (!nextTheme) return;
      setPracticePrefs((prev) => {
        const next = sanitizeSyncedUserPreferences({ ...prev, theme: nextTheme });
        saveLocalPracticePrefs(next);
        practicePrefsRef.current = next;
        return next;
      });
      if (userRef.current?.uid && userRef.current.provider !== 'guest') {
        scheduleCloudSync();
      }
    };
    window.addEventListener('bhajami-theme-change', onThemeChanged);
    return () => window.removeEventListener('bhajami-theme-change', onThemeChanged);
  }, [scheduleCloudSync]);

  // Hydrate liked playlist & practice preferences from localStorage / Firestore `users/{uid}`
  useEffect(() => {
    let cancelled = false;
    if (!isSignedInAccount || !user?.uid) {
      const signedOutNow = wasSignedInRef.current;
      wasSignedInRef.current = false;
      userDocExistsRef.current = false;
      recentDirtyRef.current = false;
      setLikedIds([]);
      setRecentlyPlayedIds([]);
      recentlyPlayedIdsRef.current = [];
      const localPrefs = readCurrentLocalPreferences();
      setPracticePrefs(localPrefs);
      setLikedSyncStatus('device');
      setLastSyncedAt(null);
      if (signedOutNow || !localPrefs.theme) {
        applySyncedThemeLocally(DEFAULT_GUEST_THEME_ID);
      }
      return;
    }
    wasSignedInRef.current = true;

    const signedUid = user.uid;
    const signedEmail = user.email;
    const signedName = user.name;
    const signedPhoto = user.photoURL ?? null;

    if (!cloudMode) {
      const localLiked = loadLocalLikedIds(signedUid);
      const localRecent = loadLocalRecentlyPlayedIds(signedUid);
      const localPrefs = readCurrentLocalPreferences();
      setLikedIds(localLiked);
      setRecentlyPlayedIds(localRecent);
      recentlyPlayedIdsRef.current = localRecent;
      setPracticePrefs(localPrefs);
      practicePrefsRef.current = localPrefs;
      setLikedSyncStatus('device');
      return;
    }

    setLikedSyncStatus('syncing');

    void syncLoadUserProfile(signedUid).then(async (profile) => {
      if (cancelled) return;
      userDocExistsRef.current = profile.docExists;
      lastProfilePullAtRef.current = Date.now();
      setLikedIds(profile.favorites);

      const localRecent = loadLocalRecentlyPlayedIds(signedUid);
      const mergedRecent = mergeRecentlyPlayedIds({
        remote: profile.remoteRecentlyPlayed,
        local: localRecent,
        hasRemoteField: profile.hasRemoteRecentlyPlayed,
        localDirty: recentDirtyRef.current,
      });
      setRecentlyPlayedIds(mergedRecent);
      recentlyPlayedIdsRef.current = mergedRecent;
      saveLocalRecentlyPlayedIds(mergedRecent, signedUid);
      const shouldPushInitialRecent =
        !profile.hasRemoteRecentlyPlayed && mergedRecent.length > 0;

      const localPrefs = readCurrentLocalPreferences();
      const mergedPrefs = mergeUserPreferencesOnSignIn({
        remoteDocExists: profile.docExists,
        remotePrefs: profile.remotePrefs,
        guestPrefs: localPrefs,
      });
      setPracticePrefs(mergedPrefs.resolved);
      practicePrefsRef.current = mergedPrefs.resolved;
      saveLocalPracticePrefs(mergedPrefs.resolved);

      if (mergedPrefs.resolved.theme && mergedPrefs.resolved.theme !== localPrefs.theme) {
        applySyncedThemeLocally(mergedPrefs.resolved.theme);
      }
      if (typeof mergedPrefs.resolved.fontSize === 'number') {
        try {
          window.localStorage.setItem('bhajami-lyrics-font-size', String(mergedPrefs.resolved.fontSize));
        } catch {
          // Ignore storage errors
        }
      }

      const shouldSaveCloud =
        !profile.docExists ||
        profile.hadGuestMerge ||
        profile.hadPendingOps ||
        mergedPrefs.shouldPushInitial ||
        shouldPushInitialRecent;

      if (shouldSaveCloud) {
        const saved = await syncSaveUserProfile({
          uid: signedUid,
          docExists: profile.docExists,
          favorites: profile.favorites,
          recentlyPlayed: mergedRecent,
          preferences: mergedPrefs.resolved,
          email: signedEmail,
          displayName: signedName,
          photoURL: signedPhoto,
          markLogin: true,
        });
        if (!cancelled) {
          userDocExistsRef.current = saved.docExists;
          recentDirtyRef.current = false;
          if (profile.hadGuestMerge) {
            saveLocalLikedIds([], null);
          }
        }
      }
      if (!cancelled) {
        setLikedSyncStatus('synced');
        setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [applySyncedThemeLocally, readCurrentLocalPreferences, user?.email, user?.name, user?.photoURL, user?.provider, user?.uid]);

  // Open ?respondTo=<correctionId> flow with verified Bearer token
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const respondToId = params.get('respondTo')?.trim();
    if (!respondToId) return;

    let cancelled = false;
    (async () => {
      try {
        const token = await getCurrentFirebaseIdToken();
        const res = await fetch(`/api/corrections/${encodeURIComponent(respondToId)}`, {
          cache: 'no-store',
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        if (cancelled) return;
        if (res.status === 401 && cloudMode && !token) {
          setAuthOpen(true);
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as { correction?: LyricCorrection };
        if (!cancelled && data?.correction) {
          setRespondToCorrection(data.correction);
          setCorrectionOpen(true);
        }
      } catch {
        // Ignore if submission cannot be loaded
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [cloudMode, user?.uid]);

  const fetchAndCacheBhajanDetail = useCallback(async (id: string, signal?: AbortSignal) => {
    if (!id) return null;
    try {
      const ver = catalogVersionRef.current;
      const versionQs = ver > 0 ? `?v=${ver}` : '';
      const cdnPath =
        ver > 0
          ? `/bhajans/${encodeURIComponent(id)}.v${ver}.json`
          : `/bhajans/${encodeURIComponent(id)}.json`;
      const res = await fetchCdnOrApi(
        cdnPath,
        `/api/bhajans/${encodeURIComponent(id)}${versionQs}`,
        { useCdn: cloudMode, signal },
      );
      if (!res.ok) return null;
      const json = (await res.json()) as { bhajan?: Bhajan };
      if (!json.bhajan) return null;
      const protectedIds = new Set<string>();
      if (activeStreamEntryRef.current?.id) protectedIds.add(activeStreamEntryRef.current.id);
      if (pinnedDeepLinkEntryRef.current?.id) protectedIds.add(pinnedDeepLinkEntryRef.current.id);
      setBhajanCache((prev) => putBhajanCacheLru(prev, json.bhajan!, id, protectedIds));
      void setCachedBhajan(json.bhajan);
      return json.bhajan;
    } catch {
      return null;
    }
  }, []);

  const refreshCatalog = useCallback(
    async (options?: { targetVersion?: number; changedBhajanIds?: readonly string[] }) => {
      try {
        const ver =
          options?.targetVersion && options.targetVersion > 0 ? options.targetVersion : 0;
        const versionQs = ver > 0 ? `?v=${ver}` : '';
        const res = await fetchCdnOrApi(
          ver > 0 ? `/catalog/v${ver}/index.json` : '/catalog/index.json',
          `/api/bhajans${versionQs}`,
          { useCdn: cloudMode && ver > 0 },
        );
        if (!res.ok) return;
        const data = (await res.json()) as CatalogIndexPayload & {
          pendingCorrectionsCount?: number;
        };
        const nextPayload: CatalogIndexPayload = {
          generatedAt: data.generatedAt,
          version: data.version,
          stats: data.stats as CatalogStats,
          entries: data.entries,
        };
        setCatalogIndex(nextPayload);
        void setCachedCatalogIndex(nextPayload, options?.changedBhajanIds);
        if (options?.changedBhajanIds && options.changedBhajanIds.length > 0) {
          const changedSet = new Set(options.changedBhajanIds);
          setBhajanCache((prev) => {
            let dirty = false;
            const next = { ...prev };
            for (const cid of changedSet) {
              if (cid in next) {
                delete next[cid];
                dirty = true;
              }
            }
            return dirty ? next : prev;
          });
          void evictCachedBhajans(options.changedBhajanIds);
        }
        if (typeof data.pendingCorrectionsCount === 'number') {
          setPendingCount(data.pendingCorrectionsCount);
        }
        if (respondToCorrection?.bhajanId) {
          void fetchAndCacheBhajanDetail(respondToCorrection.bhajanId);
        }
      } catch {
        // Keep current catalog snapshot on offline/network errors
      }
    },
    [fetchAndCacheBhajanDetail, respondToCorrection?.bhajanId],
  );

  // Lazy Tier-A2 Devanagari pack loader (fetched ONLY when a non-Roman script is requested)
  const ensureDevaPackLoaded = useCallback(
    async (versionHint?: number) => {
      const targetVer = versionHint ?? catalogVersionRef.current;
      if (targetVer <= 0 || !catalogHasDevaPackRef.current) return;
      if (devaPack && devaPack.version === targetVer) return;
      if (devaFetchInFlightVersionRef.current === targetVer) return;
      devaFetchInFlightVersionRef.current = targetVer;
      try {
        const res = await fetchCdnOrApi(
          `/catalog/v${targetVer}/deva.json`,
          `/api/bhajans/deva?v=${targetVer}`,
          { useCdn: cloudMode },
        );
        if (!res.ok) return;
        const pack = (await res.json()) as DevanagariPackPayload;
        if (pack && typeof pack.entries === 'object') {
          setDevaPack(pack);
          void setCachedDevaPack(pack);
        }
      } catch {
        // Offline or network error — individual bhajans still hydrate lazily via /api/bhajans/[id]
      } finally {
        if (devaFetchInFlightVersionRef.current === targetVer) {
          devaFetchInFlightVersionRef.current = null;
        }
      }
    },
    [devaPack],
  );

  // Local-first Phase 2 boot: IndexedDB warm hydrate -> CDN `/api/catalog-meta` -> immutable `/api/bhajans?v={N}`
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (initialBhajan) {
        void setCachedBhajan(initialBhajan);
      }

      const [cachedIdx, cachedDeva] = await Promise.all([
        getCachedCatalogIndex(),
        getCachedDevaPack(),
      ]);
      if (!cancelled && cachedDeva) {
        setDevaPack(cachedDeva);
      }

      let currentVersion = resolvedInitialIndex.version;
      let currentEntriesCount = resolvedInitialIndex.entries.length;
      if (!cancelled && cachedIdx && cachedIdx.entries.length > 0 && cachedIdx.version >= currentVersion) {
        setCatalogIndex(cachedIdx);
        currentVersion = cachedIdx.version;
        currentEntriesCount = cachedIdx.entries.length;
      } else if (resolvedInitialIndex.entries.length > 0) {
        void setCachedCatalogIndex(resolvedInitialIndex);
      }

      try {
        const metaRes = await fetchCdnOrApi('/meta.json', '/api/catalog-meta', {
          useCdn: cloudMode,
        });
        if (!metaRes.ok || cancelled) {
          if (!cancelled && currentEntriesCount === 0) {
            await refreshCatalog();
          }
          void loadSketchPool();
          return;
        }
        const meta = (await metaRes.json()) as CatalogMetaPayload;
        if (cancelled) return;
        catalogHasDevaPackRef.current = Boolean(meta.hasDevaPack);

        const needsIndexFetch =
          currentEntriesCount === 0 ||
          (meta.version > 0 && meta.version !== currentVersion) ||
          (meta.totalBhajans > 0 && meta.totalBhajans !== currentEntriesCount);

        if (needsIndexFetch) {
          await refreshCatalog({
            targetVersion: meta.version,
            changedBhajanIds: meta.changedBhajanIds,
          });
        }
        void loadSketchPool(meta.sketchRevision);
      } catch {
        if (!cancelled && currentEntriesCount === 0) {
          await refreshCatalog();
        }
        void loadSketchPool();
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Automatically load Tier-A2 Devanagari pack when devotee uses any non-Roman Indic script
  useEffect(() => {
    const activePref = urlScriptOverride ?? practicePrefs.preferredScript ?? 'roman';
    if (
      activePref &&
      activePref !== 'roman' &&
      activePref !== 'auto' &&
      activePref !== 'japanese' &&
      catalogIndex.version > 0
    ) {
      void ensureDevaPackLoaded(catalogIndex.version);
    }
  }, [catalogIndex.version, ensureDevaPackLoaded, practicePrefs.preferredScript, urlScriptOverride]);

  const likedSet = useMemo(
    () => resolveLikedSet(likedIds, catalogIndex.entries),
    [catalogIndex.entries, likedIds],
  );

  const likedEntries = useMemo(
    () => catalogIndex.entries.filter((entry) => likedSet.has(entry.id)),
    [catalogIndex.entries, likedSet],
  );

  const MIN_LIKES_FOR_YOU = 3;
  const canShowForYou = likedEntries.length >= MIN_LIKES_FOR_YOU;

  useEffect(() => {
    if (!isSignedInAccount) {
      if (activeView === 'liked') {
        setActiveView('home');
      }
      if (streamMode === 'liked_only' || streamMode === 'for_you') {
        setStreamMode('discovery');
      }
      return;
    }
    if (streamMode === 'for_you' && !canShowForYou) {
      setStreamMode('discovery');
    }
  }, [activeView, canShowForYou, isSignedInAccount, streamMode]);

  const similarRecs = useMemo(
    () =>
      computeSimilarBhajans(likedIds, catalogIndex.entries, {
        limit: 18,
        seed: homeDiscoverSeed,
      }),
    [catalogIndex.entries, homeDiscoverSeed, likedIds],
  );

  const ragaShelves = useMemo(
    () => groupRecommendationsByRaga(similarRecs, 4),
    [similarRecs],
  );

  const availableRagas = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const entry of catalogIndex.entries) {
      const key = normalizeRagaKey(entry.ragaName);
      if (key && !byKey.has(key) && entry.ragaName) {
        byKey.set(key, entry.ragaName);
      }
    }
    return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b));
  }, [catalogIndex.entries]);

  const likedRagaChips = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const entry of likedEntries) {
      const key = normalizeRagaKey(entry.ragaName);
      if (key && !byKey.has(key) && entry.ragaName) {
        byKey.set(key, entry.ragaName);
      }
    }
    return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b));
  }, [likedEntries]);

  const filteredLikedEntries = useMemo(() => {
    if (!likedRagaFilter) return likedEntries;
    const wanted = normalizeRagaKey(likedRagaFilter);
    return likedEntries.filter((entry) => normalizeRagaKey(entry.ragaName) === wanted);
  }, [likedEntries, likedRagaFilter]);

  const likedIdsRef = useRef(likedIds);
  likedIdsRef.current = likedIds;
  const streamLanguagesKey = streamLanguages.join(',');
  const streamDeitiesKey = streamDeities.join(',');
  const streamRagasKey = streamRagas.join(',');
  const streamTemposKey = streamTempos.join(',');
  const prevQueueDepsRef = useRef({
    streamMode,
    streamLanguage,
    streamDeity,
    streamRaga,
    streamBeat,
    streamTempo,
    streamLanguagesKey,
    streamDeitiesKey,
    streamRagasKey,
    streamTemposKey,
    streamSeed,
  });

  // Rebuild stream queue cleanly on mode/filter/reshuffle without disrupting deep-linked tracks or catalog refreshes
  useEffect(() => {
    const prevDeps = prevQueueDepsRef.current;
    const filtersUnchanged =
      prevDeps.streamMode === streamMode &&
      prevDeps.streamLanguage === streamLanguage &&
      prevDeps.streamDeity === streamDeity &&
      prevDeps.streamRaga === streamRaga &&
      prevDeps.streamBeat === streamBeat &&
      prevDeps.streamTempo === streamTempo &&
      prevDeps.streamLanguagesKey === streamLanguagesKey &&
      prevDeps.streamDeitiesKey === streamDeitiesKey &&
      prevDeps.streamRagasKey === streamRagasKey &&
      prevDeps.streamTemposKey === streamTemposKey;
    const isMountSeedRandomization =
      mountRandomSeedRef.current !== null &&
      streamSeed === mountRandomSeedRef.current &&
      filtersUnchanged;
    const isCatalogOnlyRefresh = filtersUnchanged && prevDeps.streamSeed === streamSeed;

    prevQueueDepsRef.current = {
      streamMode,
      streamLanguage,
      streamDeity,
      streamRaga,
      streamBeat,
      streamTempo,
      streamLanguagesKey,
      streamDeitiesKey,
      streamRagasKey,
      streamTemposKey,
      streamSeed,
    };

    const nextQueue = buildStreamQueue(catalogIndex.entries, {
      mode: streamMode,
      likedIds: likedIdsRef.current,
      languageFilter: streamMode === 'discovery' ? streamLanguage : 'all',
      languageFilters: streamMode === 'discovery' ? streamLanguages : [],
      deityFilter: streamDeity,
      deityFilters: streamDeities,
      ragaFilter: streamRaga,
      ragaFilters: streamRagas,
      beatFilter: streamBeat,
      tempoFilter: streamTempo,
      tempoFilters: streamTempos,
      seed: streamSeed,
    });

    if (isMountSeedRandomization || isCatalogOnlyRefresh) {
      // A temporary/shared playlist owns `streamIdx`; refreshing the background radio queue must
      // not jump the devotee back to the first bhajan (e.g. a shared playlist opened at slide `i`).
      if (tempPlaylistRef.current) {
        if (isMountSeedRandomization) {
          mountRandomSeedRef.current = null;
        }
        setStreamQueue(nextQueue);
        return;
      }
      if (pinnedDeepLinkEntryRef.current) {
        const pinnedTarget = pinnedDeepLinkEntryRef.current;
        const latestPinned =
          catalogIndex.entries.find((e) => e.id === pinnedTarget.id) ?? pinnedTarget;
        setStreamQueue(pinEntryAtQueueFront(nextQueue, latestPinned));
        setStreamIdx(0);
        if (isMountSeedRandomization) {
          mountRandomSeedRef.current = null;
          pinnedDeepLinkEntryRef.current = null;
        }
        return;
      }

      if (
        isCatalogOnlyRefresh &&
        streamSessionActiveRef.current &&
        tempPlaylistRef.current === null &&
        activeStreamEntryRef.current
      ) {
        const activeTarget = activeStreamEntryRef.current;
        const latestActive =
          catalogIndex.entries.find((e) => e.id === activeTarget.id) ?? activeTarget;
        const existingIdx = nextQueue.findIndex((e) => e.id === latestActive.id);
        if (existingIdx >= 0) {
          setStreamQueue(nextQueue);
          setStreamIdx(existingIdx);
        } else {
          setStreamQueue(pinEntryAtQueueFront(nextQueue, latestActive));
          setStreamIdx(0);
        }
        return;
      }

      if (isMountSeedRandomization) {
        mountRandomSeedRef.current = null;
      }
      setStreamQueue(nextQueue);
      setStreamIdx(0);
      return;
    }

    mountRandomSeedRef.current = null;
    pinnedDeepLinkEntryRef.current = null;
    setStreamQueue(nextQueue);
    setStreamIdx(0);
  }, [
    catalogIndex.entries,
    streamBeat,
    streamDeities,
    streamDeitiesKey,
    streamDeity,
    streamLanguage,
    streamLanguages,
    streamLanguagesKey,
    streamMode,
    streamRaga,
    streamRagas,
    streamRagasKey,
    streamSeed,
    streamTempo,
    streamTempos,
    streamTemposKey,
  ]);

  const homeSelectedCount =
    homeSelectedLanguages.length +
    homeSelectedTempos.length +
    homeSelectedDeities.length +
    homeSelectedRagas.length;

  const homeIntentMatchCount = useMemo(() => {
    if (homeSelectedCount === 0) return null;
    return buildStreamQueue(catalogIndex.entries, {
      mode: 'discovery',
      likedIds: likedIdsRef.current,
      languageFilter:
        homeSelectedLanguages.length === 0 && homeSelectedRagas.length > 0 ? 'all' : 'sanskrit_hindi',
      languageFilters: homeSelectedLanguages,
      deityFilters: homeSelectedDeities,
      ragaFilters: homeSelectedRagas,
      tempoFilters: homeSelectedTempos,
      seed: 1,
    }).length;
  }, [
    catalogIndex.entries,
    homeSelectedCount,
    homeSelectedDeities,
    homeSelectedLanguages,
    homeSelectedRagas,
    homeSelectedTempos,
  ]);

  const activeStreamQueue = useMemo(() => {
    if (tempPlaylist) {
      return buildTemporaryPlaylistQueue(tempPlaylist.entries, {
        shuffleSeed: tempPlaylist.shuffleSeed,
      });
    }
    return streamQueue;
  }, [streamQueue, tempPlaylist]);

  const safeStreamIdx =
    activeStreamQueue.length > 0 ? Math.min(streamIdx, activeStreamQueue.length - 1) : 0;
  const activeStreamEntry = activeUserEntry ?? (activeStreamQueue[safeStreamIdx] || null);
  const activeStreamBhajan = useMemo(() => {
    if (!activeStreamEntry) return null;
    const cachedFull = bhajanCache[activeStreamEntry.id];
    if (cachedFull) return cachedFull;
    return synthesizeTierA1Bhajan(activeStreamEntry, devaPack);
  }, [activeStreamEntry, bhajanCache, devaPack]);
  const selectedStreamRecordingId =
    selectedStreamRecording && selectedStreamRecording.bhajanId === activeStreamEntry?.id
      ? selectedStreamRecording.recordingId
      : null;
  const activeStreamRecPick = useMemo(
    () => pickStreamRecording(activeStreamBhajan, streamMediaMode, selectedStreamRecordingId),
    [activeStreamBhajan, selectedStreamRecordingId, streamMediaMode],
  );
  const activeStreamRecPickRef = useRef(activeStreamRecPick);
  activeStreamRecPickRef.current = activeStreamRecPick;

  const currentSameRagaEntries = useMemo(
    () => computeSameRagaEntries(activeStreamEntry, catalogIndex.entries, 12),
    [activeStreamEntry, catalogIndex.entries],
  );

  const resetStreamFilters = useCallback(() => {
    setTempPlaylist(null);
    setActiveUserEntry(null);
    setStreamLanguage('sanskrit_hindi');
    setStreamDeity('All');
    setStreamRaga('');
    setStreamBeat('');
    setStreamTempo('');
    setStreamLanguages([]);
    setStreamDeities([]);
    setStreamRagas([]);
    setStreamTempos([]);
    setStreamSeed((s) => createRandomShuffleSeed(s));
  }, []);

  const handleLaunchHomeRadio = useCallback(() => {
    setTempPlaylist(null);
    setActiveUserEntry(null);
    setStreamMode('discovery');
    if (homeSelectedCount > 0) {
      setStreamLanguages(homeSelectedLanguages);
      setStreamTempos(homeSelectedTempos);
      setStreamDeities(homeSelectedDeities);
      setStreamRagas(homeSelectedRagas);
      setStreamLanguage(
        homeSelectedLanguages.length === 1
          ? homeSelectedLanguages[0]
          : homeSelectedLanguages.length === 0 && homeSelectedRagas.length > 0
            ? 'all'
            : 'sanskrit_hindi',
      );
      setStreamDeity(homeSelectedDeities.length === 1 ? homeSelectedDeities[0] : 'All');
      setStreamRaga(homeSelectedRagas.length === 1 ? homeSelectedRagas[0] : '');
      setStreamTempo(homeSelectedTempos.length === 1 ? homeSelectedTempos[0] : '');
    } else {
      setStreamLanguages([]);
      setStreamDeities([]);
      setStreamRagas([]);
      setStreamTempos([]);
      setStreamLanguage('sanskrit_hindi');
      setStreamDeity('All');
      setStreamRaga('');
      setStreamTempo('');
    }
    setStreamBeat('');
    setStreamSeed((s) => createRandomShuffleSeed(s));
    setStreamSessionActive(true);
    setActiveView('stream');
  }, [
    homeSelectedCount,
    homeSelectedDeities,
    homeSelectedLanguages,
    homeSelectedRagas,
    homeSelectedTempos,
  ]);

  const handleClearHomeFilters = useCallback(() => {
    setHomeSelectedLanguages([]);
    setHomeSelectedTempos([]);
    setHomeSelectedDeities([]);
    setHomeSelectedRagas([]);
  }, []);

  const streamQueueRef = useRef(streamQueue);
  streamQueueRef.current = streamQueue;
  const activeStreamQueueRef = useRef(activeStreamQueue);
  activeStreamQueueRef.current = activeStreamQueue;
  const tempPlaylistRef = useRef(tempPlaylist);
  tempPlaylistRef.current = tempPlaylist;
  const safeStreamIdxRef = useRef(safeStreamIdx);
  safeStreamIdxRef.current = safeStreamIdx;
  const streamViewMounted =
    activeView === 'stream' || (streamSessionActive && Boolean(activeStreamEntry));

  useEffect(() => {
    if (!streamViewMounted) {
      setStreamPlaybackProgress({
        currentSec: 0,
        durationSec: 0,
        mediaKind: 'none',
        bhajanId: null,
        recordingKey: null,
        isPracticeTrack: false,
      });
    }
  }, [streamViewMounted]);

  const activeViewRef = useRef(activeView);
  activeViewRef.current = activeView;
  const streamSessionActiveRef = useRef(streamSessionActive);
  streamSessionActiveRef.current = streamSessionActive;
  const activeStreamEntryRef = useRef(activeStreamEntry);
  activeStreamEntryRef.current = activeStreamEntry;
  const streamEffectivePlayingRef = useRef(streamEffectivePlaying);
  streamEffectivePlayingRef.current = streamEffectivePlaying;
  const userQueueRef = useRef(userQueue);
  userQueueRef.current = userQueue;
  const activeUserEntryRef = useRef(activeUserEntry);
  activeUserEntryRef.current = activeUserEntry;

  const handleAdvanceStream = useCallback((direction: 1 | -1) => {
    pinnedDeepLinkEntryRef.current = null;
    const nextState = advancePlaybackQueue({
      baseQueue: activeStreamQueueRef.current,
      baseIndex: safeStreamIdxRef.current,
      userQueue: userQueueRef.current,
      activeUserEntry: activeUserEntryRef.current,
      direction,
    });
    setStreamIdx(nextState.baseIndex);
    setUserQueue(nextState.userQueue);
    setActiveUserEntry(nextState.activeUserEntry);
  }, []);

  const handlePlayNext = useCallback(
    (entry: BhajanIndexEntry) => {
      setUserQueue((prev) => insertPlayNext(prev, entry));
      setStreamSessionActive(true);
      showQueueToast(`Queued next: ${entry.title}`);
    },
    [showQueueToast],
  );

  const handleAddToQueue = useCallback(
    (entry: BhajanIndexEntry) => {
      setUserQueue((prev) => appendToUserQueue(prev, entry));
      setStreamSessionActive(true);
      showQueueToast(`Added to queue: ${entry.title}`);
    },
    [showQueueToast],
  );

  const handleSelectUserQueueIndex = useCallback((idx: number) => {
    setUserQueue((prev) => {
      const picked = prev[idx];
      if (!picked) return prev;
      setActiveUserEntry(picked);
      setStreamSessionActive(true);
      return prev.filter((_, i) => i !== idx);
    });
  }, []);

  const handleRemoveUserQueueItem = useCallback((bhajanId: string) => {
    setUserQueue((prev) => removeFromUserQueue(prev, bhajanId));
  }, []);

  const handleClearUserQueue = useCallback(() => {
    setUserQueue([]);
  }, []);

  const prefetchBhajanDetail = useCallback(
    async (id: string) => {
      if (!id || bhajanCache[id] || prefetchingIdsRef.current.has(id)) {
        return;
      }
      prefetchingIdsRef.current.add(id);
      try {
        const cached = await getCachedBhajan(id);
        if (cached) {
          setBhajanCache((prev) => (prev[id] ? prev : { ...prev, [id]: cached }));
          return;
        }
        await fetchAndCacheBhajanDetail(id);
      } finally {
        prefetchingIdsRef.current.delete(id);
      }
    },
    [bhajanCache, fetchAndCacheBhajanDetail],
  );

  // Hydrate deep links for shared bhajans, playlists, projector decks, session shares & center team invites
  useEffect(() => {
    if (urlHydratedRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const modeParam = params.get('mode')?.trim().toLowerCase();
    const isProjectorMode = modeParam === 'projector';
    const shouldOpenEdit = params.get('edit') === '1' || modeParam === 'edit';

    const rawScriptParam = params.get('script')?.trim().toLowerCase();
    const validScriptParam: PreferredScriptPreference | null =
      rawScriptParam === 'auto' || (rawScriptParam && VALID_LYRICS_SCRIPT_KINDS.has(rawScriptParam))
        ? (rawScriptParam as PreferredScriptPreference)
        : null;
    if (validScriptParam) {
      setUrlScriptOverride(validScriptParam);
    }

    const playParam = params.get('play')?.trim().toLowerCase();
    if (playParam === '0' || playParam === 'false') {
      setStreamAutoPlay(false);
    } else if (playParam === '1' || playParam === 'true') {
      setStreamAutoPlay(true);
    }
    const playDisabled = playParam === '0' || playParam === 'false';

    // Viewer state carried by share links (dual script, aspect ratio, meaning, position, version, slide)
    const shareView = parseShareViewParams(params);
    const slideshowShareExtras = {
      ...(typeof shareView.dualScript === 'boolean' ? { initialDualScript: shareView.dualScript } : {}),
      ...(shareView.aspectRatio ? { initialAspectRatio: shareView.aspectRatio } : {}),
      ...(typeof shareView.showMeaning === 'boolean'
        ? { initialShowMeaning: shareView.showMeaning }
        : {}),
    };
    const applySharedPlayback = (bhajanId: string) => {
      if (shareView.recordingId) {
        setSelectedStreamRecording({ bhajanId, recordingId: shareView.recordingId });
      }
      if (shareView.startSec) {
        setShareStartPosition({ bhajanId, sec: shareView.startSec });
      }
    };
    // A paused-at-position projector link still needs the stream session so the seek bar + Play resume there
    const shouldStartProjectorSession = !playDisabled || Boolean(shareView.startSec);

    const centerParam = params.get('center')?.trim();
    const sessionParam = params.get('session')?.trim();
    const teamInviteParam = params.get('teamInvite')?.trim();
    if (centerParam || teamInviteParam) {
      urlHydratedRef.current = true;
      setCenterDeepLinkTarget({
        centerId: centerParam || undefined,
        sessionId: sessionParam || undefined,
        teamInviteCode: teamInviteParam || undefined,
      });
      setActiveView('centers');
      return;
    }

    const viewParam = params.get('view')?.trim().toLowerCase();
    const makeSlidesParam = params.get('makeSlides')?.trim();
    if (makeSlidesParam || viewParam === 'centers') {
      urlHydratedRef.current = true;
      setActiveView('centers');
      if (makeSlidesParam) {
        setMakeSlidesInitialBhajanId(makeSlidesParam);
        setMakeSlidesOpen(true);
      }
      return;
    }

    const sessionShareParam = params.get('sessionShare')?.trim();
    if (sessionShareParam) {
      urlHydratedRef.current = true;
      setSharedSessionView({
        shareToken: sessionShareParam,
        data: null,
        loading: true,
        error: null,
        commentDraft: '',
        submittingComment: false,
      });
      void fetchSharedSessionApi(sessionShareParam)
        .then((payload) => {
          setSharedSessionView((prev) =>
            prev && prev.shareToken === sessionShareParam
              ? { ...prev, data: payload, loading: false, error: null }
              : prev,
          );
          if (isProjectorMode) {
            const slides = projectSelectedSessionSlotsToSlideshowItems(payload.session);
            const alts = projectAlternateSessionSlotsToSlideshowItems(payload.session);
            if (slides.length > 0) {
              setSlideshowState({
                open: true,
                deckTitle: `${payload.center.name} · ${payload.session.title}`,
                items: slides,
                initialIndex: 0,
                sessionMode: true,
                alternates: alts,
                centerId: payload.center.id,
                sessionId: payload.session.id,
                isLiveSession: payload.session.status === 'in_progress',
              });
            }
          }
        })
        .catch((err) => {
          setSharedSessionView((prev) =>
            prev && prev.shareToken === sessionShareParam
              ? {
                  ...prev,
                  loading: false,
                  error: err instanceof Error ? err.message : 'Unable to open shared session',
                }
              : prev,
          );
        });
      return;
    }

    const sharedListParam = params.get('sharedList')?.trim();
    const playlistParam = params.get('playlist')?.trim();
    const bhajanParam = params.get('bhajan')?.trim();
    if ((sharedListParam || playlistParam || bhajanParam) && catalogIndex.entries.length === 0) {
      // Wait for local-first Tier-A1 index hydration (~30ms cold, <15ms warm IDB) before resolving catalog deep links
      return;
    }
    urlHydratedRef.current = true;

    if (sharedListParam) {
      void fetchSharedPlaylistApi(sharedListParam)
        .then(({ playlist }) => {
          if (!playlist.items || playlist.items.length === 0) return;
          const matchedEntries = playlist.items
            .map((item) => findBhajanIndexEntryByParam(catalogIndex.entries, item.bhajanId))
            .filter((e): e is BhajanIndexEntry => Boolean(e));
          const startSlide = Math.max(
            0,
            Math.min(playlist.items.length - 1, shareView.slideIndex ?? 0),
          );
          const startItemEntry = findBhajanIndexEntryByParam(
            catalogIndex.entries,
            playlist.items[startSlide]?.bhajanId ?? '',
          );
          const startStreamIdx = Math.max(
            0,
            startItemEntry ? matchedEntries.findIndex((e) => e.id === startItemEntry.id) : 0,
          );
          const startEntry = matchedEntries[startStreamIdx];
          if (isProjectorMode) {
            if (matchedEntries.length > 0 && shouldStartProjectorSession) {
              setTempPlaylist({
                label: playlist.title,
                entries: matchedEntries,
                shuffleSeed: 0,
              });
              setStreamIdx(startStreamIdx);
              setActiveUserEntry(null);
              setStreamSessionActive(true);
              if (startEntry) {
                applySharedPlayback(startEntry.id);
                void prefetchBhajanDetail(startEntry.id);
              }
            }
            setSlideshowState({
              open: true,
              deckTitle: playlist.title,
              items: playlist.items,
              initialIndex: startSlide,
              ...slideshowShareExtras,
            });
            return;
          }
          if (matchedEntries.length > 0) {
            setTempPlaylist({
              label: playlist.title,
              entries: matchedEntries,
              shuffleSeed: 0,
            });
            setStreamIdx(startStreamIdx);
            setActiveUserEntry(null);
            setStreamSessionActive(true);
            setActiveView('stream');
            if (startEntry) {
              applySharedPlayback(startEntry.id);
              void prefetchBhajanDetail(startEntry.id);
            }
          } else {
            setSlideshowState({
              open: true,
              deckTitle: playlist.title,
              items: playlist.items,
              initialIndex: startSlide,
              ...slideshowShareExtras,
            });
          }
        })
        .catch(() => {
          showQueueToast('Unable to load shared playlist link.');
        });
      return;
    }

    if (playlistParam) {
      const ids = playlistParam
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);
      const matched = ids
        .map((id) => findBhajanIndexEntryByParam(catalogIndex.entries, id))
        .filter((e): e is BhajanIndexEntry => Boolean(e));
      if (matched.length > 0) {
        const titleParam = params.get('title')?.trim() || `Shared Playlist (${matched.length})`;
        const startIdx = Math.max(0, Math.min(matched.length - 1, shareView.slideIndex ?? 0));
        const startEntry = matched[startIdx];
        if (isProjectorMode) {
          if (shouldStartProjectorSession) {
            setTempPlaylist({ label: titleParam, entries: matched, shuffleSeed: 0 });
            setStreamIdx(startIdx);
            setActiveUserEntry(null);
            setStreamSessionActive(true);
            applySharedPlayback(startEntry.id);
            void prefetchBhajanDetail(startEntry.id);
          }
          setSlideshowState({
            open: true,
            deckTitle: titleParam,
            items: matched.map((e) => ({ bhajanId: e.id, titleFallback: e.title })),
            initialIndex: startIdx,
            ...slideshowShareExtras,
          });
        } else {
          setTempPlaylist({ label: titleParam, entries: matched, shuffleSeed: 0 });
          setStreamIdx(startIdx);
          setActiveUserEntry(null);
          setStreamSessionActive(true);
          setActiveView('stream');
          applySharedPlayback(startEntry.id);
          void prefetchBhajanDetail(startEntry.id);
        }
      }
      return;
    }

    if (bhajanParam) {
      const activateDeepLinkedBhajan = (matched: BhajanIndexEntry) => {
        void prefetchBhajanDetail(matched.id);
        pinnedDeepLinkEntryRef.current = matched;
        setTempPlaylist(null);
        setActiveUserEntry(null);
        setStreamQueue((prev) => pinEntryAtQueueFront(prev, matched));
        setStreamIdx(0);
        setStreamSessionActive(true);
        applySharedPlayback(matched.id);
        if (isProjectorMode) {
          setSlideshowState({
            open: true,
            deckTitle: matched.title,
            items: [
              {
                bhajanId: matched.id,
                titleFallback: matched.title,
                ...(validScriptParam ? { preferredScript: validScriptParam } : {}),
              },
            ],
            initialIndex: 0,
            followStream: true,
            ...slideshowShareExtras,
          });
        } else {
          setActiveView('stream');
          if (shouldOpenEdit) {
            setRespondToCorrection(null);
            setCorrectionTargetId(matched.id);
            setCorrectionInitialNewTitle('');
            setCorrectionInitialMode('lyric_correction');
            setCorrectionInitialScript(null);
            setCorrectionOpen(true);
          }
        }
      };

      const matched = findBhajanIndexEntryByParam(catalogIndex.entries, bhajanParam);
      if (matched) {
        activateDeepLinkedBhajan(matched);
        return;
      }

      void (async () => {
        const cached = await getCachedBhajan(bhajanParam);
        const doc = cached || (await fetchAndCacheBhajanDetail(bhajanParam));
        if (doc) {
          activateDeepLinkedBhajan(bhajanDetailToIndexEntry(doc));
        } else {
          showQueueToast('Shared bhajan was not found in the catalog.');
        }
      })();
      return;
    }
  }, [catalogIndex.entries, fetchAndCacheBhajanDetail, prefetchBhajanDetail, showQueueToast]);

  // Re-evaluate edit permissions on an open shared session whenever auth user changes
  useEffect(() => {
    const shareToken = sharedSessionView?.shareToken;
    if (!shareToken) return;
    let cancelled = false;
    void fetchSharedSessionApi(shareToken)
      .then((payload) => {
        if (!cancelled) {
          setSharedSessionView((prev) =>
            prev && prev.shareToken === shareToken
              ? { ...prev, data: payload, loading: false, error: null }
              : prev,
          );
        }
      })
      .catch(() => {
        // Keep existing state if background refresh fails
      });
    return () => {
      cancelled = true;
    };
  }, [sharedSessionView?.shareToken, user?.uid]);

  // CDN-first 5-8s jittered live polling for public ?sessionShare= viewers when session is in_progress
  // Automatically pauses while tab is hidden (document.visibilityState !== 'visible') and uses ETag/304
  useEffect(() => {
    const shareToken = sharedSessionView?.shareToken;
    const isLive = sharedSessionView?.data?.session?.status === 'in_progress';
    if (!shareToken || !isLive) return;
    let cancelled = false;
    let timerId: number | null = null;
    let lastEtag: string | null = null;

    const runPoll = async () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      try {
        const res = await fetchLiveSessionPollApi({ shareToken, etag: lastEtag });
        if (cancelled) return;
        lastEtag = res.etag;
        if (!res.notModified) {
          setSharedSessionView((prev) =>
            prev && prev.shareToken === shareToken && prev.data
              ? { ...prev, data: { ...prev.data, session: res.session } }
              : prev,
          );
        }
      } catch {
        // Non-fatal background poll
      }
    };

    const scheduleNext = () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      timerId = window.setTimeout(() => {
        void runPoll().finally(() => scheduleNext());
      }, computeLiveSessionPollDelayMs());
    };

    const handleVisibility = () => {
      if (cancelled) return;
      if (document.visibilityState === 'visible') {
        if (timerId !== null) window.clearTimeout(timerId);
        void runPoll().finally(() => scheduleNext());
      } else if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
    };

    scheduleNext();
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [sharedSessionView?.shareToken, sharedSessionView?.data?.session?.status]);

  // Next-track detail prefetch: warm up IndexedDB & memory cache for the next 2 upcoming tracks
  useEffect(() => {
    if (activeView !== 'stream' && !streamSessionActive) return;
    if (!activeStreamEntry?.id) return;
    const upcoming = getUpcomingPrefetchEntries({
      baseQueue: activeStreamQueue,
      baseIndex: safeStreamIdx,
      userQueue,
      activeEntryId: activeStreamEntry.id,
      count: 2,
    });
    for (const candidate of upcoming) {
      void prefetchBhajanDetail(candidate.id);
    }
  }, [
    activeStreamEntry?.id,
    activeStreamQueue,
    activeView,
    prefetchBhajanDetail,
    safeStreamIdx,
    streamSessionActive,
    userQueue,
  ]);

  useEffect(() => {
    if ((activeView !== 'stream' && !streamSessionActive) || !activeStreamEntry?.id) return;
    const entryId = activeStreamEntry.id;
    recordActivityEvent('bhajan_open', { bhajanId: entryId });
  }, [activeStreamEntry?.id, activeView, streamSessionActive]);

  // Record Recently Played history locally & sync across devices (signed-in accounts only)
  useEffect(() => {
    if (!isSignedInAccount || !user?.uid) return;
    if ((activeView !== 'stream' && !streamSessionActive) || !activeStreamEntry?.id) return;
    const entryId = activeStreamEntry.id;
    setRecentlyPlayedIds((prev) => {
      if (prev[0] === entryId) return prev;
      const next = recordRecentlyPlayed(prev, entryId);
      recentlyPlayedIdsRef.current = next;
      saveLocalRecentlyPlayedIds(next, user.uid);
      recentDirtyRef.current = true;
      scheduleCloudSync();
      return next;
    });
  }, [activeStreamEntry?.id, activeView, isSignedInAccount, scheduleCloudSync, streamSessionActive, user?.uid]);

  const recentlyPlayedEntries = useMemo(
    () => resolveRecentlyPlayedEntries(recentlyPlayedIds, catalogIndex.entries, 6),
    [catalogIndex.entries, recentlyPlayedIds],
  );

  const handleClearRecentlyPlayed = useCallback(() => {
    setRecentlyPlayedIds([]);
    recentlyPlayedIdsRef.current = [];
    const activeUid =
      userRef.current?.uid && userRef.current.provider !== 'guest' ? userRef.current.uid : null;
    saveLocalRecentlyPlayedIds([], activeUid);
    if (activeUid) {
      recentDirtyRef.current = true;
      scheduleCloudSync();
    }
  }, [scheduleCloudSync]);

  useEffect(() => {
    if (
      (activeView !== 'stream' && !streamSessionActive) ||
      !activeStreamEntry?.id ||
      bhajanCache[activeStreamEntry.id]
    ) {
      setStreamLoadingDetail(false);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setStreamLoadingDetail(true);
    void (async () => {
      try {
        const cached = await getCachedBhajan(activeStreamEntry.id);
        if (!cancelled && cached) {
          setBhajanCache((prev) => ({ ...prev, [activeStreamEntry.id]: cached }));
          return;
        }
        await fetchAndCacheBhajanDetail(activeStreamEntry.id, controller.signal);
      } finally {
        if (!cancelled) {
          setStreamLoadingDetail(false);
        }
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeStreamEntry?.id, activeView, bhajanCache, fetchAndCacheBhajanDetail, streamSessionActive]);

  const handleRetryStreamDetail = useCallback(() => {
    const id = activeStreamEntry?.id;
    if (!id) return;
    setStreamLoadingDetail(true);
    void fetchAndCacheBhajanDetail(id).finally(() => {
      setStreamLoadingDetail(false);
    });
  }, [activeStreamEntry?.id, fetchAndCacheBhajanDetail]);

  const handleToggleLike = useCallback(
    (bhajanId: string) => {
      if (!isSignedInAccount || !user?.uid) return;
      const uid = user.uid;
      setLikedIds((prev) => {
        const exists = prev.includes(bhajanId);
        const next = exists ? prev.filter((id) => id !== bhajanId) : [bhajanId, ...prev];
        saveLocalLikedIds(next, uid);
        const prevOps = loadPendingFavoriteOps(uid);
        savePendingFavoriteOps(uid, recordFavoriteDelta(prevOps, bhajanId, !exists));
        scheduleCloudSync();
        return next;
      });
    },
    [isSignedInAccount, scheduleCloudSync, user?.uid],
  );

  const handleUpdatePracticePrefs = useCallback(
    (patch: Partial<SyncedUserPreferences>) => {
      if (patch.preferredScript !== undefined) {
        setUrlScriptOverride(null);
        recordActivityEvent('script', { script: patch.preferredScript });
        void trackLyricsScriptSelected({
          cloudMode,
          script: patch.preferredScript,
          source: 'user_switch',
        });
      }
      setPracticePrefs((prev) => {
        const next = sanitizeSyncedUserPreferences({ ...prev, ...patch });
        saveLocalPracticePrefs(next);
        practicePrefsRef.current = next;
        if (typeof next.fontSize === 'number') {
          try {
            window.localStorage.setItem('bhajami-lyrics-font-size', String(next.fontSize));
          } catch {
            // Ignore storage errors
          }
        }
        if (patch.theme) {
          applySyncedThemeLocally(patch.theme);
        }
        return next;
      });
      if (userRef.current?.uid && userRef.current.provider !== 'guest') {
        scheduleCloudSync();
      }
    },
    [applySyncedThemeLocally, cloudMode, scheduleCloudSync],
  );

  const handleExportUserData = useCallback(() => {
    const activeUser = userRef.current;
    if (!activeUser) return;
    const json = buildUserExportJson({
      uid: activeUser.uid ?? null,
      name: activeUser.name,
      email: activeUser.email,
      provider: activeUser.provider,
      favorites: likedIdsRef.current,
      preferences: practicePrefsRef.current,
      recentlyPlayedIds,
    });
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bhajami-account-export-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, [recentlyPlayedIds]);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(SLIDESHOW_BROADCAST_CHANNEL);
    const onMessage = (event: MessageEvent<SlideshowBroadcastMessage>) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'PROJECTOR_OPENED' || msg.type === 'REQUEST_STATE') {
        setProjectorWindowActive(true);
        streamViewRef.current?.pause();
      } else if (msg.type === 'PROJECTOR_CLOSED') {
        projectorWinRef.current = null;
        setProjectorWindowActive(false);
      }
    };
    channel.addEventListener('message', onMessage);
    return () => {
      channel.removeEventListener('message', onMessage);
      channel.close();
    };
  }, []);

  useEffect(() => {
    if (!projectorWindowActive) return;
    streamViewRef.current?.pause();
    const timer = window.setInterval(() => {
      if (projectorWinRef.current && projectorWinRef.current.closed) {
        projectorWinRef.current = null;
        setProjectorWindowActive(false);
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [projectorWindowActive]);

  const handleOpenProjectorWindow = useCallback(() => {
    if (typeof window === 'undefined') return;
    streamViewRef.current?.pause();
    setProjectorWindowActive(true);
    const win = window.open(
      '/slideshow/projector',
      'bhajami-projector',
      'noopener=no,width=1280,height=720',
    );
    if (win) {
      projectorWinRef.current = win;
    }
  }, []);

  const handleStartImpromptuSession = useCallback(() => {
    handleOpenProjectorWindow();
    setSlideshowState({
      open: true,
      deckTitle: 'Impromptu Bhajan Session',
      items: [],
      initialIndex: 0,
      sessionMode: true,
      impromptuMode: true,
    });
  }, [handleOpenProjectorWindow]);

  const playEntryInStream = useCallback(
    (entry: BhajanIndexEntry, options?: { openPlayer?: boolean; silent?: boolean }) => {
      pinnedDeepLinkEntryRef.current = null;
      const keepSilent = Boolean(options?.silent || projectorWindowActiveRef.current);
      if (
        streamSessionActiveRef.current &&
        activeViewRef.current !== 'stream' &&
        !options?.openPlayer &&
        activeStreamEntryRef.current?.id === entry.id
      ) {
        setMiniDockFlashToken((t) => t + 1);
        if (keepSilent) {
          streamViewRef.current?.pause();
          showQueueToast(`Projecting "${entry.title}" (Audio Off)`);
        } else if (!streamEffectivePlayingRef.current) {
          streamViewRef.current?.togglePlayPause();
          showQueueToast(`Resumed "${entry.title}" in mini player`);
        } else {
          showQueueToast(`Already playing "${entry.title}" in mini player`);
        }
        return;
      }

      if (keepSilent) {
        streamViewRef.current?.pause();
      }

      void prefetchBhajanDetail(entry.id);
      setActiveUserEntry(null);
      const playlistQueue = activeStreamQueueRef.current;
      const inActivePlaylistIdx =
        tempPlaylistRef.current !== null
          ? playlistQueue.findIndex((item) => item.id === entry.id)
          : -1;
      if (inActivePlaylistIdx >= 0) {
        setStreamIdx(inActivePlaylistIdx);
      } else {
        setTempPlaylist(null);
        const currentQueue = streamQueueRef.current;
        const existingIdx = currentQueue.findIndex((item) => item.id === entry.id);
        if (existingIdx >= 0) {
          setStreamIdx(existingIdx);
        } else {
          setStreamQueue([entry, ...currentQueue]);
          setStreamIdx(0);
        }
      }
      setStreamSessionActive(true);
      if (options?.openPlayer) {
        setActiveView('stream');
      }
      if (keepSilent) {
        queueMicrotask(() => {
          streamViewRef.current?.pause();
        });
      }
    },
    [prefetchBhajanDetail, showQueueToast],
  );

  const ensureBhajanDetailForSlideshow = useCallback(
    async (id: string): Promise<Bhajan | null> => {
      if (bhajanCache[id]) return bhajanCache[id];
      const cached = await getCachedBhajan(id);
      if (cached) {
        setBhajanCache((prev) => ({ ...prev, [id]: cached, [cached.id]: cached }));
        return cached;
      }
      return fetchAndCacheBhajanDetail(id);
    },
    [bhajanCache, fetchAndCacheBhajanDetail],
  );

  // Hydrate personal playlists lazily: instant local cache + 1 Firestore read for signed-in users (0 startup reads for guests)
  const ensureSetlistsLoaded = useCallback(async () => {
    const activeUid =
      userRef.current?.uid && userRef.current.provider !== 'guest' ? userRef.current.uid : null;
    const scopeKey = activeUid || 'guest';
    if (loadedSetlistUidRef.current === scopeKey) return;
    loadedSetlistUidRef.current = scopeKey;
    const cached = loadLocalSetlists(activeUid);
    setSavedSetlists(cached);
    if (!activeUid || !cloudMode) {
      return;
    }
    setLoadingSetlists(true);
    try {
      const list = await syncLoadUserSetlists(activeUid);
      setSavedSetlists(list);
    } finally {
      setLoadingSetlists(false);
    }
  }, [cloudMode]);

  useEffect(() => {
    loadedSetlistUidRef.current = null;
    const signedIn = Boolean(user?.uid && user.provider !== 'guest');
    if (signedIn || activeView === 'liked') {
      void ensureSetlistsLoaded();
    } else {
      setSavedSetlists([]);
      setOpenPlaylistId(null);
      setAddToPlaylistEntry(null);
    }
  }, [activeView, ensureSetlistsLoaded, user?.provider, user?.uid]);

  const openSlideshowForEntries = useCallback(
    (deckTitle: string, entries: readonly BhajanIndexEntry[], initialIdx = 0) => {
      if (entries.length === 0) return;
      const items: SetlistItem[] = entries.slice(0, 200).map((entry) => ({
        bhajanId: entry.id,
        titleFallback: entry.title,
      }));
      const target = entries[Math.max(0, Math.min(entries.length - 1, initialIdx))];
      if (target) {
        playEntryInStream(target, {
          openPlayer: false,
          silent: projectorWindowActiveRef.current,
        });
      }
      setSlideshowState({
        open: true,
        deckTitle,
        items,
        initialIndex: initialIdx,
      });
    },
    [playEntryInStream],
  );

  const openSlideshowForSetlist = useCallback(
    (setlist: UserSetlist, initialIdx = 0) => {
      if (setlist.items.length === 0) return;
      const targetItem = setlist.items[Math.max(0, Math.min(setlist.items.length - 1, initialIdx))];
      const matched = catalogIndex.entries.find(
        (e) => e.id === targetItem?.bhajanId || e.slug === targetItem?.bhajanId,
      );
      if (matched) {
        playEntryInStream(matched, {
          openPlayer: false,
          silent: projectorWindowActiveRef.current,
        });
      }
      setSlideshowState({
        open: true,
        deckTitle: setlist.title,
        items: setlist.items,
        initialIndex: initialIdx,
      });
    },
    [catalogIndex.entries, playEntryInStream],
  );

  const openLiveStreamSlideshow = useCallback(() => {
    const active = activeStreamEntryRef.current;
    if (!active) return;
    setSlideshowState({
      open: true,
      deckTitle: tempPlaylistRef.current?.label || active.title,
      items: [],
      initialIndex: 0,
      followStream: true,
    });
  }, []);

  const handleQuickProject = useCallback(
    (entry: BhajanIndexEntry) => {
      playEntryInStream(entry, {
        openPlayer: false,
        silent: projectorWindowActiveRef.current,
      });
      setSlideshowState({
        open: true,
        deckTitle: tempPlaylistRef.current?.label || entry.title,
        items: [],
        initialIndex: 0,
        followStream: true,
      });
    },
    [playEntryInStream],
  );

  const shareUrlWithSystem = useCallback(
    async (url: string, title: string, text?: string) => {
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
          await navigator.share({ title, text: text || title, url });
          return;
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(url);
          showQueueToast(`Copied share link for "${title}"`);
          return;
        }
      } catch {
        // Fallback below
      }
      if (typeof window !== 'undefined') {
        window.prompt('Copy share link:', url);
      }
    },
    [showQueueToast],
  );

  /**
   * Captures the live playback state for a bhajan being shared (position, play/pause, chosen
   * recording version) so the recipient resumes exactly where the sender is.
   */
  const getSharePlaybackState = useCallback(
    (bhajanId: string): { startSec: number | null; isPlaying: boolean; recordingId: string | null; script: string | null } | null => {
      if (activeStreamEntryRef.current?.id !== bhajanId) return null;
      const snap = streamViewRef.current?.getShareSnapshot();
      const pick = activeStreamRecPickRef.current;
      const recId = pick.recording?.id ?? null;
      return {
        startSec: snap && snap.currentSec >= 1 ? Math.floor(snap.currentSec) : null,
        isPlaying: Boolean(snap?.isPlaying),
        recordingId: recId && recId !== pick.defaultRecordingId ? recId : null,
        script: snap?.script ?? null,
      };
    },
    [],
  );

  const shareCurrentBhajan = useCallback(
    async (mode: 'stream' | 'projector' = 'stream') => {
      const active = activeStreamEntryRef.current;
      if (!active || typeof window === 'undefined') return;
      const playback = getSharePlaybackState(active.id);
      const url = buildBhajanShareUrl(window.location.origin, {
        bhajanId: active.id,
        mode,
        script: practicePrefsRef.current.preferredScript,
        play: resolveSharePlayFlag({
          isPlaying: playback?.isPlaying ?? false,
          startSec: playback?.startSec,
        }),
        view: {
          script: playback?.script ?? practicePrefsRef.current.preferredScript ?? null,
          startSec: playback?.startSec ?? null,
          recordingId: playback?.recordingId ?? null,
        },
      });
      await shareUrlWithSystem(
        url,
        active.title,
        `Listen & follow lyrics for "${active.title}" on bhaJamISai`,
      );
    },
    [getSharePlaybackState, shareUrlWithSystem],
  );

  const sharePlaylistItems = useCallback(
    async (
      title: string,
      items: readonly SetlistItem[],
      mode: 'stream' | 'projector' = 'stream',
      extras?: { view?: ShareViewState | null; play?: boolean },
    ) => {
      if (items.length === 0 || typeof window === 'undefined') return;
      const cleanTitle = title.trim() || 'Shared Bhajan Playlist';
      const hasCustomItems = items.some(
        (item) =>
          item.bhajanId.startsWith('custom:') ||
          (Array.isArray(item.customLyrics) && item.customLyrics.length > 0) ||
          Boolean(item.singerLabel || item.customPitch),
      );
      if (!hasCustomItems && items.length <= 20) {
        const url = buildInlinePlaylistShareUrl(window.location.origin, {
          title: cleanTitle,
          bhajanIds: items.map((i) => i.bhajanId),
          mode,
          play: extras?.play,
          view: extras?.view,
        });
        await shareUrlWithSystem(url, cleanTitle, `${cleanTitle} (${items.length} bhajans)`);
        return;
      }
      try {
        const { playlist } = await createSharedPlaylistApi({
          title: cleanTitle,
          items: items.slice(0, 200),
        });
        const url = buildSharedPlaylistUrl(window.location.origin, {
          shareId: playlist.id,
          mode,
          play: extras?.play,
          view: extras?.view,
        });
        await shareUrlWithSystem(url, cleanTitle, `${cleanTitle} (${items.length} bhajans)`);
      } catch {
        const realItems = items.filter((i) => !i.bhajanId.startsWith('custom:'));
        const activeId = items[extras?.view?.slideIndex ?? 0]?.bhajanId;
        const fallbackIdx = activeId ? realItems.findIndex((i) => i.bhajanId === activeId) : -1;
        const fallbackUrl = buildInlinePlaylistShareUrl(window.location.origin, {
          title: cleanTitle,
          bhajanIds: realItems.map((i) => i.bhajanId),
          mode,
          play: extras?.play,
          view: extras?.view
            ? { ...extras.view, slideIndex: fallbackIdx > 0 ? fallbackIdx : null }
            : null,
        });
        await shareUrlWithSystem(fallbackUrl, cleanTitle);
      }
    },
    [shareUrlWithSystem],
  );

  const handleSubmitSharedSessionComment = useCallback(async () => {
    if (!sharedSessionView || !sharedSessionView.commentDraft.trim() || sharedSessionView.submittingComment) {
      return;
    }
    const shareToken = sharedSessionView.shareToken;
    const body = sharedSessionView.commentDraft.trim();
    setSharedSessionView((prev) => (prev ? { ...prev, submittingComment: true, error: null } : prev));
    try {
      const { comment } = await postSharedSessionCommentApi(shareToken, body);
      setSharedSessionView((prev) =>
        prev && prev.shareToken === shareToken && prev.data
          ? {
              ...prev,
              commentDraft: '',
              submittingComment: false,
              data: {
                ...prev.data,
                comments: [...prev.data.comments, comment],
              },
            }
          : prev,
      );
    } catch (err) {
      setSharedSessionView((prev) =>
        prev
          ? {
              ...prev,
              submittingComment: false,
              error: err instanceof Error ? err.message : 'Unable to post comment',
            }
          : prev,
      );
    }
  }, [sharedSessionView]);

  const handleSaveSetlistSubmit = useCallback(async () => {
    if (!saveSetlistDraft || !saveSetlistDraft.title.trim() || saveSetlistDraft.items.length === 0) {
      return;
    }
    const cleanTitle = saveSetlistDraft.title.trim().slice(0, 150);
    const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const newSetlist: UserSetlist = {
      id: generateSetlistId(cleanTitle),
      title: cleanTitle,
      occasion: saveSetlistDraft.occasion.trim().slice(0, 120) || null,
      bhajanIds: saveSetlistDraft.items.map((item) => item.bhajanId).slice(0, 200),
      items: saveSetlistDraft.items.slice(0, 200),
      script: practicePrefsRef.current.preferredScript ?? 'auto',
      isArchived: false,
      createdAt: now,
      updatedAt: now,
    };
    const activeUid =
      userRef.current?.uid && userRef.current.provider !== 'guest' ? userRef.current.uid : null;
    const res = await syncSaveUserSetlist(activeUid, newSetlist);
    setSavedSetlists(res.setlists);
    setSaveSetlistDraft(null);
    showQueueToast(
      res.ok && activeUid
        ? `Saved setlist "${cleanTitle}" to your account`
        : `Saved setlist "${cleanTitle}" on this device`,
    );
  }, [saveSetlistDraft, showQueueToast]);

  const handleMoveSetlistItem = useCallback(
    async (setlist: UserSetlist, fromIdx: number, toIdx: number) => {
      const nextItems = reorderSetlistItems(setlist.items, fromIdx, toIdx);
      const updated: UserSetlist = {
        ...setlist,
        items: nextItems,
        bhajanIds: nextItems.map((i) => i.bhajanId),
        updatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      };
      const activeUid =
        userRef.current?.uid && userRef.current.provider !== 'guest' ? userRef.current.uid : null;
      const res = await syncSaveUserSetlist(activeUid, updated);
      setSavedSetlists(res.setlists);
    },
    [],
  );

  const handleRemoveSetlistItem = useCallback(
    async (setlist: UserSetlist, bhajanId: string) => {
      const activeUid =
        userRef.current?.uid && userRef.current.provider !== 'guest' ? userRef.current.uid : null;
      const { setlist: updated, removed } = removeBhajanFromSetlist(setlist, bhajanId);
      if (!removed) return;
      const res = await syncSaveUserSetlist(activeUid, updated);
      setSavedSetlists(res.setlists);
      showQueueToast(`Removed from "${setlist.title}"`);
    },
    [showQueueToast],
  );

  const handleCreatePersonalPlaylist = useCallback(
    async (
      title: string,
      occasion?: string,
      initialEntries?: readonly BhajanIndexEntry[],
    ): Promise<UserSetlist | null> => {
      const activeUid =
        userRef.current?.uid && userRef.current.provider !== 'guest' ? userRef.current.uid : null;
      const created = createPersonalPlaylist({
        title,
        occasion: occasion ?? null,
        ownerUid: activeUid ?? undefined,
        initialItems: initialEntries?.map(buildSetlistItemFromEntry),
      });
      if (!created) return null;
      const res = await syncSaveUserSetlist(activeUid, created);
      setSavedSetlists(res.setlists);
      showQueueToast(`Created playlist "${created.title}"`);
      return created;
    },
    [showQueueToast],
  );

  const handleRenamePersonalPlaylist = useCallback(
    async (setlist: UserSetlist, nextTitle: string, nextOccasion?: string | null) => {
      const activeUid =
        userRef.current?.uid && userRef.current.provider !== 'guest' ? userRef.current.uid : null;
      const renamed = renamePersonalPlaylist(setlist, nextTitle, {
        ...(nextOccasion !== undefined ? { occasion: nextOccasion } : {}),
      });
      if (!renamed) return;
      const res = await syncSaveUserSetlist(activeUid, renamed);
      setSavedSetlists(res.setlists);
      showQueueToast(`Renamed playlist to "${renamed.title}"`);
    },
    [showQueueToast],
  );

  const handleAddEntryToPlaylist = useCallback(
    async (setlist: UserSetlist, entry: BhajanIndexEntry) => {
      const activeUid =
        userRef.current?.uid && userRef.current.provider !== 'guest' ? userRef.current.uid : null;
      const { setlist: updated, added, full } = addBhajanToSetlist(setlist, entry);
      if (full) {
        showQueueToast(`"${setlist.title}" is full (max 200 bhajans).`);
        return;
      }
      if (!added) {
        showQueueToast(`"${entry.title}" is already in "${setlist.title}"`);
        return;
      }
      const res = await syncSaveUserSetlist(activeUid, updated);
      setSavedSetlists(res.setlists);
      showQueueToast(`Added "${entry.title}" to "${setlist.title}"`);
    },
    [showQueueToast],
  );

  const handleToggleEntryInPlaylist = useCallback(
    async (setlist: UserSetlist, entry: BhajanIndexEntry) => {
      const activeUid =
        userRef.current?.uid && userRef.current.provider !== 'guest' ? userRef.current.uid : null;
      const { setlist: updated, added, full } = toggleBhajanInSetlist(setlist, entry);
      if (full) {
        showQueueToast(`"${setlist.title}" is full (max 200 bhajans).`);
        return;
      }
      const res = await syncSaveUserSetlist(activeUid, updated);
      setSavedSetlists(res.setlists);
      showQueueToast(
        added
          ? `Added "${entry.title}" to "${setlist.title}"`
          : `Removed "${entry.title}" from "${setlist.title}"`,
      );
    },
    [showQueueToast],
  );

  const handleCreatePlaylistAndAdd = useCallback(
    async (title: string, entry: BhajanIndexEntry) => {
      await handleCreatePersonalPlaylist(title, undefined, [entry]);
    },
    [handleCreatePersonalPlaylist],
  );

  const handleDeleteSetlist = useCallback(
    async (setlistId: string) => {
      const activeUid =
        userRef.current?.uid && userRef.current.provider !== 'guest' ? userRef.current.uid : null;
      const res = await syncDeleteUserSetlist(activeUid, setlistId);
      setSavedSetlists(res.setlists);
      if (editingSetlistId === setlistId) setEditingSetlistId(null);
      if (openPlaylistId === setlistId) setOpenPlaylistId(null);
      showQueueToast('Deleted playlist');
    },
    [editingSetlistId, openPlaylistId, showQueueToast],
  );

  const startTemporaryPlaylist = useCallback(
    (label: string, entries: readonly BhajanIndexEntry[], options?: { startIndex?: number; shuffle?: boolean }) => {
      const playlistQueue = buildTemporaryPlaylistQueue(entries);
      if (playlistQueue.length === 0) return;
      const safeStart = Math.max(0, Math.min(playlistQueue.length - 1, options?.startIndex ?? 0));
      setActiveUserEntry(null);
      setTempPlaylist({
        label,
        entries: playlistQueue,
        shuffleSeed: options?.shuffle ? createRandomShuffleSeed() : 0,
      });
      setStreamIdx(options?.shuffle ? 0 : safeStart);
      setStreamSessionActive(true);
      setActiveView('stream');
    },
    [],
  );

  const catalogEntryById = useMemo(
    () => new Map(catalogIndex.entries.map((e) => [e.id, e])),
    [catalogIndex.entries],
  );

  const openPlaylist = useMemo(
    () => (openPlaylistId ? savedSetlists.find((s) => s.id === openPlaylistId) ?? null : null),
    [openPlaylistId, savedSetlists],
  );

  const handlePlaySetlist = useCallback(
    (setlist: UserSetlist, startIndex = 0, shuffle = false) => {
      const resolvedEntries = setlist.items
        .map((item) => catalogEntryById.get(item.bhajanId))
        .filter((e): e is BhajanIndexEntry => Boolean(e));
      if (resolvedEntries.length > 0) {
        startTemporaryPlaylist(setlist.title, resolvedEntries, { startIndex, shuffle });
      }
    },
    [catalogEntryById, startTemporaryPlaylist],
  );

  useEffect(() => {
    const aiOk = isIndicAiVoiceSupported();
    const browserOk = isWebSpeechSupported();
    setAiVoiceSupported(aiOk);
    setBrowserVoiceSupported(browserOk);
    setVoiceSupported(aiOk || browserOk);
    try {
      const savedEngine = window.localStorage.getItem('bhajami_voice_engine_v1');
      if (savedEngine === 'browser' && browserOk) {
        setVoiceEngine('browser');
        setActiveVoiceEngine('browser');
      } else if (aiOk) {
        setVoiceEngine('ai');
        setActiveVoiceEngine('ai');
      } else if (browserOk) {
        setVoiceEngine('browser');
        setActiveVoiceEngine('browser');
      }
      const savedLang = window.localStorage.getItem('bhajami_voice_lang_v1');
      if (savedLang && VOICE_RECOGNITION_LANG_OPTIONS.some((opt) => opt.code === savedLang)) {
        setVoiceLang(savedLang);
      }
      const rawCooldown = window.sessionStorage.getItem('bhajami_ai_voice_cooldown_v1');
      if (rawCooldown) {
        const parsed = JSON.parse(rawCooldown) as { untilMs?: number; reason?: string };
        if (typeof parsed?.untilMs === 'number' && parsed.untilMs > Date.now()) {
          aiVoiceCooldownUntilRef.current = parsed.untilMs;
          setAiVoicePausedReason(
            typeof parsed.reason === 'string' && parsed.reason
              ? parsed.reason
              : 'Indic AI voice is temporarily paused.',
          );
        } else {
          window.sessionStorage.removeItem('bhajami_ai_voice_cooldown_v1');
        }
      }
    } catch {
      if (!aiOk && browserOk) {
        setVoiceEngine('browser');
        setActiveVoiceEngine('browser');
      }
    }
    let cancelled = false;
    if (aiOk) {
      void checkIndicAiVoiceAvailability().then((status) => {
        if (cancelled) return;
        if (!status.available) {
          const retrySec = Math.max(45, Math.min(600, status.retryAfterSec ?? 180));
          const untilMs = Date.now() + retrySec * 1000;
          const reason = status.reason || 'Indic AI voice is temporarily paused.';
          aiVoiceCooldownUntilRef.current = untilMs;
          setAiVoicePausedReason(reason);
          try {
            window.sessionStorage.setItem(
              'bhajami_ai_voice_cooldown_v1',
              JSON.stringify({ untilMs, reason }),
            );
          } catch {
            // ignore
          }
        } else if (aiVoiceCooldownUntilRef.current <= Date.now()) {
          setAiVoicePausedReason(null);
        }
      });
    }
    return () => {
      cancelled = true;
      voiceSessionRef.current?.abort();
      voiceSessionRef.current = null;
    };
  }, []);

  const stopVoiceListening = useCallback(() => {
    voiceSessionIdRef.current += 1;
    voiceSessionRef.current?.abort();
    voiceSessionRef.current = null;
    setVoiceListening(false);
    setVoicePhase('idle');
    setVoiceInterim('');
  }, []);

  const executeVoiceCommand = useCallback(
    (transcript: string, alternatives: readonly string[] = []) => {
      const resolved = resolveBestVoiceTranscript(
        [transcript, ...alternatives],
        catalogIndex.entries,
      );
      if (!resolved) return;
      const { action } = resolved;

      if (action.kind === 'playback') {
        if (action.command === 'pause') {
          if (streamEffectivePlayingRef.current) {
            streamViewRef.current?.togglePlayPause();
          }
          showQueueToast('🎤 Paused');
          return;
        }
        if (action.command === 'resume') {
          if (!streamSessionActive) {
            setStreamSessionActive(true);
            setActiveView('stream');
          } else if (!streamEffectivePlayingRef.current) {
            streamViewRef.current?.togglePlayPause();
          }
          showQueueToast('🎤 Playing');
          return;
        }
        if (action.command === 'next') {
          handleAdvanceStream(1);
          showQueueToast('🎤 Next bhajan');
          return;
        }
        if (action.command === 'previous') {
          handleAdvanceStream(-1);
          showQueueToast('🎤 Previous bhajan');
          return;
        }
        if (action.command === 'shuffle') {
          if (tempPlaylist) {
            setTempPlaylist((prev) =>
              prev ? { ...prev, shuffleSeed: createRandomShuffleSeed(prev.shuffleSeed) } : null,
            );
          } else {
            setStreamSeed((s) => createRandomShuffleSeed(s));
          }
          showQueueToast('🎤 Shuffled queue');
          return;
        }
        return;
      }

      if (action.kind === 'projector_control') {
        if (action.command === 'open') {
          if (activeStreamEntryRef.current) {
            openLiveStreamSlideshow();
            showQueueToast('🎤 Opened Projector');
          } else {
            showQueueToast('🎤 Pick a bhajan first to open Projector');
          }
        } else {
          setSlideshowState(null);
          showQueueToast('🎤 Closed Projector');
        }
        return;
      }

      if (action.kind === 'preference') {
        const patch: Partial<SyncedUserPreferences> = {};
        if (action.preferredScript) patch.preferredScript = action.preferredScript;
        if (typeof action.showMeaning === 'boolean') patch.showMeaning = action.showMeaning;
        handleUpdatePracticePrefs(patch);
        if (action.preferredScript) {
          showQueueToast(`🎤 Switched script to ${action.preferredScript}`);
        } else if (typeof action.showMeaning === 'boolean') {
          showQueueToast(action.showMeaning ? '🎤 Showing meaning' : '🎤 Meaning hidden');
        }
        return;
      }

      if (action.kind === 'play_liked') {
        if (!isSignedInAccount || likedEntries.length === 0) {
          showQueueToast('🎤 Sign in and like bhajans to play your Liked list');
          return;
        }
        startTemporaryPlaylist('Liked Bhajans', likedEntries, { shuffle: true });
        showQueueToast(`🎤 Playing ${likedEntries.length} Liked bhajans`);
        return;
      }

      if (action.kind === 'play_playlist') {
        const qLower = action.query.toLowerCase();
        const matchedPlaylist = savedSetlists.find((pl) => {
          const tLower = pl.title.toLowerCase();
          return tLower === qLower || tLower.includes(qLower) || qLower.includes(tLower);
        });
        if (matchedPlaylist) {
          handlePlaySetlist(matchedPlaylist, 0, false);
          showQueueToast(`🎤 Playing playlist "${matchedPlaylist.title}"`);
          return;
        }
      }

      if (action.kind === 'project_search') {
        const searchRes = searchBhajanIndexEntries(catalogIndex.entries, action.query, { limit: 30 });
        const matched =
          searchRes.allMatchedEntries.length > 0
            ? searchRes.allMatchedEntries
            : searchRes.closeEnoughResults.map((r) => r.entry);
        if (matched.length > 0) {
          openSlideshowForEntries(`Voice: ${action.query}`, matched, 0);
          showQueueToast(`🎤 Projecting "${matched[0].title}"`);
        } else {
          setHomeQuery(action.query);
          setActiveView('home');
          showQueueToast(`🎤 No matches for "${action.query}" — showing search`);
        }
        return;
      }

      if (action.kind === 'play_search' || action.kind === 'play_playlist') {
        const searchRes = searchBhajanIndexEntries(catalogIndex.entries, action.query, { limit: 40 });
        if (searchRes.allMatchedEntries.length > 0) {
          const top = searchRes.results[0];
          const isSingleTitleHit =
            action.kind === 'play_search' &&
            !action.playAll &&
            top &&
            (top.matchedField === 'title' || top.matchedField === 'alias');
          if (isSingleTitleHit || searchRes.allMatchedEntries.length === 1) {
            playEntryInStream(searchRes.allMatchedEntries[0], { openPlayer: true });
            showQueueToast(`🎤 Playing "${searchRes.allMatchedEntries[0].title}"`);
          } else {
            startTemporaryPlaylist(`Voice: ${action.query}`, searchRes.allMatchedEntries, {
              shuffle: false,
            });
            showQueueToast(
              `🎤 Playing ${searchRes.allMatchedEntries.length} bhajans for "${action.query}"`,
            );
          }
        } else if (searchRes.closeEnoughResults.length > 0) {
          const closeEntries = searchRes.closeEnoughResults.map((r) => r.entry);
          if (closeEntries.length === 1) {
            playEntryInStream(closeEntries[0], { openPlayer: true });
          } else {
            startTemporaryPlaylist(`Voice: ${action.query}`, closeEntries, {
              shuffle: false,
            });
          }
          showQueueToast(`🎤 Closest match: "${closeEntries[0].title}"`);
        } else {
          setHomeQuery(action.query);
          setActiveView('home');
          showQueueToast(`🎤 No exact match for "${action.query}" — showing search`);
        }
        return;
      }

      if (action.kind === 'search') {
        setHomeQuery(action.query);
        setActiveView('home');
        showQueueToast(`🎤 Searching "${action.query}"`);
      }
    },
    [
      catalogIndex.entries,
      handleAdvanceStream,
      handlePlaySetlist,
      handleUpdatePracticePrefs,
      isSignedInAccount,
      likedEntries,
      openLiveStreamSlideshow,
      openSlideshowForEntries,
      playEntryInStream,
      savedSetlists,
      showQueueToast,
      startTemporaryPlaylist,
      streamSessionActive,
      tempPlaylist,
    ],
  );

  const launchBrowserVoiceSession = useCallback(
    (langOverride?: string): boolean => {
      if (!isWebSpeechSupported()) return false;
      const sessionId = ++voiceSessionIdRef.current;
      setActiveVoiceEngine('browser');
      setVoiceInterim('');
      setVoiceListening(true);
      setVoicePhase('listening');
      const session = startWebSpeechRecognition({
        lang: langOverride ?? voiceLang,
        onInterim: (text) => {
          if (voiceSessionIdRef.current !== sessionId) return;
          setVoiceInterim(text);
        },
        onFinal: (text, alternatives) => {
          if (voiceSessionIdRef.current !== sessionId) return;
          voiceSessionRef.current = null;
          setVoiceListening(false);
          setVoicePhase('idle');
          setVoiceInterim('');
          executeVoiceCommand(text, alternatives);
        },
        onError: (friendlyMessage) => {
          if (voiceSessionIdRef.current !== sessionId) return;
          voiceSessionRef.current = null;
          setVoiceListening(false);
          setVoicePhase('idle');
          setVoiceInterim('');
          showQueueToast(friendlyMessage);
        },
        onEnd: () => {
          if (voiceSessionIdRef.current !== sessionId) return;
          voiceSessionRef.current = null;
          setVoiceListening(false);
          setVoicePhase('idle');
        },
      });
      if (!session) {
        if (voiceSessionIdRef.current === sessionId) {
          setVoiceListening(false);
          setVoicePhase('idle');
        }
        return false;
      }
      voiceSessionRef.current = session;
      return true;
    },
    [executeVoiceCommand, showQueueToast, voiceLang],
  );

  const launchAiVoiceSession = useCallback((): boolean => {
    if (!isIndicAiVoiceSupported()) return false;
    const sessionId = ++voiceSessionIdRef.current;
    setActiveVoiceEngine('ai');
    setVoiceInterim('');
    setVoiceListening(true);
    setVoicePhase('listening');
    const session = startAiVoiceRecording({
      langHint: voiceLang,
      onListening: () => {
        if (voiceSessionIdRef.current !== sessionId) return;
        setVoicePhase('listening');
      },
      onTranscribing: () => {
        if (voiceSessionIdRef.current !== sessionId) return;
        setVoicePhase('transcribing');
      },
      onFinal: (text, alternatives) => {
        if (voiceSessionIdRef.current !== sessionId) return;
        aiVoiceCooldownUntilRef.current = 0;
        setAiVoicePausedReason(null);
        try {
          window.sessionStorage.removeItem('bhajami_ai_voice_cooldown_v1');
        } catch {
          // ignore
        }
        voiceSessionRef.current = null;
        setVoiceListening(false);
        setVoicePhase('idle');
        setVoiceInterim('');
        executeVoiceCommand(text, alternatives);
      },
      onFallbackToBrowser: (reason, meta) => {
        if (voiceSessionIdRef.current !== sessionId) return;
        const retrySec = Math.max(
          45,
          Math.min(
            600,
            meta?.retryAfterSec ?? (meta?.code === 'quota_exceeded' ? 300 : 90),
          ),
        );
        const untilMs = Date.now() + retrySec * 1000;
        aiVoiceCooldownUntilRef.current = untilMs;
        setAiVoicePausedReason(reason);
        try {
          window.sessionStorage.setItem(
            'bhajami_ai_voice_cooldown_v1',
            JSON.stringify({ untilMs, reason }),
          );
        } catch {
          // ignore
        }
        voiceSessionRef.current = null;
        setVoiceListening(false);
        setVoicePhase('idle');
        setVoiceInterim('');
        if (isWebSpeechSupported()) {
          setActiveVoiceEngine('browser');
          showQueueToast(
            'Indic AI voice is paused right now — switched to Browser Voice. Tap mic to speak.',
          );
          return;
        }
        showQueueToast(reason);
      },
      onError: (friendlyMessage) => {
        if (voiceSessionIdRef.current !== sessionId) return;
        voiceSessionRef.current = null;
        setVoiceListening(false);
        setVoicePhase('idle');
        setVoiceInterim('');
        showQueueToast(friendlyMessage);
      },
      onEnd: () => {
        if (voiceSessionIdRef.current !== sessionId) return;
        voiceSessionRef.current = null;
        setVoiceListening(false);
        setVoicePhase('idle');
      },
    });
    if (!session) {
      if (voiceSessionIdRef.current === sessionId) {
        setVoiceListening(false);
        setVoicePhase('idle');
      }
      return false;
    }
    voiceSessionRef.current = session;
    return true;
  }, [executeVoiceCommand, showQueueToast, voiceLang]);

  const handleToggleVoiceInput = useCallback(() => {
    if (voiceListening) {
      if (activeVoiceEngine === 'ai' && voicePhase === 'listening' && voiceSessionRef.current) {
        voiceSessionRef.current.finishEarly();
        return;
      }
      stopVoiceListening();
      return;
    }
    if (!isIndicAiVoiceSupported() && !isWebSpeechSupported()) {
      showQueueToast('Voice input is not supported in this browser.');
      return;
    }
    // Pause active playback so the microphone listens cleanly
    if (streamEffectivePlayingRef.current) {
      streamViewRef.current?.togglePlayPause();
    }
    if (voiceEngine === 'ai' && isIndicAiVoiceSupported()) {
      // If Indic AI is in cooldown (e.g. spend cap or transient outage), launch Browser Voice
      // synchronously inside the tap gesture so mobile mics work immediately without flicker.
      if (Date.now() < aiVoiceCooldownUntilRef.current && isWebSpeechSupported()) {
        launchBrowserVoiceSession();
        return;
      }
      launchAiVoiceSession();
    } else {
      launchBrowserVoiceSession();
    }
  }, [
    activeVoiceEngine,
    launchAiVoiceSession,
    launchBrowserVoiceSession,
    showQueueToast,
    stopVoiceListening,
    voiceEngine,
    voiceListening,
    voicePhase,
  ]);

  const handleSwitchVoiceEngine = useCallback(
    (nextEngine: 'ai' | 'browser') => {
      if (nextEngine === activeVoiceEngine && nextEngine === voiceEngine) return;
      if (nextEngine === 'ai' && !aiVoiceSupported) return;
      if (nextEngine === 'browser' && !browserVoiceSupported) return;
      setVoiceEngine(nextEngine);
      setActiveVoiceEngine(nextEngine);
      if (nextEngine === 'ai') {
        aiVoiceCooldownUntilRef.current = 0;
        setAiVoicePausedReason(null);
        try {
          window.sessionStorage.removeItem('bhajami_ai_voice_cooldown_v1');
        } catch {
          // ignore
        }
      }
      try {
        window.localStorage.setItem('bhajami_voice_engine_v1', nextEngine);
      } catch {
        // ignore
      }
      if (voiceListening) {
        voiceSessionRef.current?.abort();
        voiceSessionRef.current = null;
        if (nextEngine === 'ai') {
          launchAiVoiceSession();
        } else {
          launchBrowserVoiceSession();
        }
      }
    },
    [
      activeVoiceEngine,
      aiVoiceSupported,
      browserVoiceSupported,
      launchAiVoiceSession,
      launchBrowserVoiceSession,
      voiceEngine,
      voiceListening,
    ],
  );

  const openBhajanById = useCallback(
    async (bhajanId: string, _fallbackTitle?: string) => {
      const targetId = bhajanId.trim();
      if (!targetId) return;
      const match = findBhajanIndexEntryByParam(catalogIndex.entries, targetId);
      if (match) {
        playEntryInStream(match, { openPlayer: true });
        return;
      }
      const cached = await getCachedBhajan(targetId);
      const doc = cached || (await fetchAndCacheBhajanDetail(targetId));
      if (!doc) return;
      playEntryInStream(bhajanDetailToIndexEntry(doc), { openPlayer: true });
    },
    [catalogIndex.entries, fetchAndCacheBhajanDetail, playEntryInStream],
  );

  // Global Spotify/YTM-style keyboard shortcuts (ignored when typing or modals open)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (authOpen || correctionOpen || feedbackOpen || slideshowState?.open) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }

      const lower = event.key.toLowerCase();
      if (event.key === '/' || ((event.metaKey || event.ctrlKey) && lower === 'k')) {
        event.preventDefault();
        homeSearchInputRef.current?.focus();
        homeSearchInputRef.current?.select();
        return;
      }

      if ((activeView !== 'stream' && !streamSessionActive) || !activeStreamEntry) {
        return;
      }

      if (event.code === 'Space' && tag !== 'BUTTON' && tag !== 'A') {
        event.preventDefault();
        streamViewRef.current?.togglePlayPause();
      } else if (lower === 'n' || (event.shiftKey && event.key === 'ArrowRight')) {
        event.preventDefault();
        handleAdvanceStream(1);
      } else if (lower === 'p' || (event.shiftKey && event.key === 'ArrowLeft')) {
        event.preventDefault();
        handleAdvanceStream(-1);
      } else if (lower === 'l') {
        if (!isSignedInAccount) return;
        event.preventDefault();
        handleToggleLike(activeStreamEntry.id);
      } else if (lower === 'm') {
        event.preventDefault();
        streamViewRef.current?.toggleMute();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeStreamEntry,
    activeView,
    authOpen,
    correctionOpen,
    feedbackOpen,
    handleAdvanceStream,
    handleToggleLike,
    streamSessionActive,
  ]);

  const homeSearch = useMemo(() => {
    if (!deferredHomeQuery.trim()) {
      return {
        results: [],
        totalMatches: 0,
        allMatchedEntries: [],
        ragaProximityResults: [],
        allRagaProximityEntries: [],
        totalRagaMatches: 0,
        seedRagas: [],
        ragaContextLabel: null,
        closeEnoughResults: [],
      };
    }
    return searchBhajanIndexEntries(catalogIndex.entries, deferredHomeQuery, {
      limit: homeSearchLimit,
      ragaLimit: 6,
      closeLimit: 6,
    });
  }, [catalogIndex.entries, deferredHomeQuery, homeSearchLimit]);
  const homeSearchResults = homeSearch.results;
  const homeSearchTotal = homeSearch.totalMatches;
  useEffect(() => {
    if (!deferredHomeQuery.trim()) return;
    recordActivityEvent('search', {
      resultCount: homeSearchTotal,
      hasFacet:
        homeSelectedDeities.length > 0 ||
        homeSelectedLanguages.length > 0 ||
        homeSelectedTempos.length > 0 ||
        homeSelectedRagas.length > 0,
    });
  }, [
    deferredHomeQuery,
    homeSearchTotal,
    homeSelectedDeities.length,
    homeSelectedLanguages.length,
    homeSelectedRagas.length,
    homeSelectedTempos.length,
  ]);
  const homeRagaResults = homeSearch.ragaProximityResults;
  const homeTotalRagaMatches = homeSearch.totalRagaMatches;
  const homeRagaContext = homeSearch.ragaContextLabel;
  const homeCloseResults = homeSearch.closeEnoughResults;

  const mainPlaylistEntries = useMemo(
    () => buildTemporaryPlaylistQueue(homeSearch.allMatchedEntries),
    [homeSearch.allMatchedEntries],
  );
  const sameRagaPlaylistEntries = useMemo(
    () => buildTemporaryPlaylistQueue(homeSearch.allRagaProximityEntries),
    [homeSearch.allRagaProximityEntries],
  );
  const trimmedDeferredQuery = deferredHomeQuery.trim();
  const mainPlaylistLabel = trimmedDeferredQuery ? `Search: "${trimmedDeferredQuery}"` : 'Search Results';
  const sameRagaPlaylistLabel =
    homeSearch.seedRagas.length > 0
      ? `Same Raga: ${homeSearch.seedRagas.slice(0, 2).join(' · ')}`
      : `Same Raga as "${trimmedDeferredQuery}"`;

  const targetId =
    respondToCorrection?.bhajanId ||
    correctionTargetId ||
    initialBhajan?.id ||
    catalogIndex.entries[0]?.id ||
    '';
  const targetIndexEntry = useMemo(
    () => (targetId ? catalogIndex.entries.find((e) => e.id === targetId) ?? null : null),
    [catalogIndex.entries, targetId],
  );
  const activeBhajan: Bhajan | undefined = useMemo(() => {
    if (!targetId) return undefined;
    if (bhajanCache[targetId]) return bhajanCache[targetId];
    if (!targetIndexEntry) return undefined;
    return synthesizeTierA1Bhajan(targetIndexEntry, devaPack);
  }, [bhajanCache, devaPack, targetId, targetIndexEntry]);

  const handleOpenSuggestLyrics = useCallback(
    (
      bhajanId: string,
      preferredMode: 'lyric_correction' | 'alternate_lyrics' = 'lyric_correction',
      targetScript?: LyricsScriptKind,
    ) => {
      setRespondToCorrection(null);
      setCorrectionTargetId(bhajanId);
      setCorrectionInitialNewTitle('');
      setCorrectionInitialMode(preferredMode);
      setCorrectionInitialScript(targetScript ?? null);
      setCorrectionOpen(true);
      if (!bhajanCache[bhajanId]) {
        void fetchAndCacheBhajanDetail(bhajanId);
      }
    },
    [bhajanCache, fetchAndCacheBhajanDetail],
  );

  const handleOpenAddNewBhajan = useCallback((prefillTitle = '') => {
    setRespondToCorrection(null);
    setCorrectionTargetId(null);
    setCorrectionInitialNewTitle(prefillTitle.trim());
    setCorrectionInitialMode('new_bhajan');
    setCorrectionInitialScript(null);
    setCorrectionOpen(true);
  }, []);

  useEffect(() => {
    if (!respondToCorrection?.bhajanId || bhajanCache[respondToCorrection.bhajanId]) return;
    const controller = new AbortController();
    void fetchAndCacheBhajanDetail(respondToCorrection.bhajanId, controller.signal);
    return () => controller.abort();
  }, [bhajanCache, fetchAndCacheBhajanDetail, respondToCorrection?.bhajanId]);

  const isAdminUser = isSessionUserAdmin(user, cloudMode);

  const renderQueueButtons = (entry: BhajanIndexEntry) => (
    <>
      <button
        type="button"
        className="btn btn-sm project-icon-btn"
        title={`Play & project ${entry.title} lyrics on big screen`}
        aria-label={`Play and project ${entry.title} lyrics`}
        onClick={() => handleQuickProject(entry)}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="1.5" y="2.5" width="13" height="8.5" rx="1.5" />
          <path d="M5.5 13.5h5" />
          <path d="M8 11v2.5" />
        </svg>
      </button>
      <button
        type="button"
        className="btn btn-sm"
        title={`Play ${entry.title} next`}
        aria-label={`Play ${entry.title} next`}
        onClick={() => handlePlayNext(entry)}
      >
        + Next
      </button>
      <button
        type="button"
        className="btn btn-sm"
        title={`Add ${entry.title} to queue`}
        aria-label={`Add ${entry.title} to queue`}
        onClick={() => handleAddToQueue(entry)}
      >
        + Queue
      </button>
      {isSignedInAccount && (
        <button
          type="button"
          className="btn btn-sm"
          title={`Add ${entry.title} to a playlist`}
          aria-label={`Add ${entry.title} to playlist`}
          onClick={() => setAddToPlaylistEntry(entry)}
        >
          + Playlist
        </button>
      )}
      <button
        type="button"
        className="btn btn-sm"
        title={`Edit ${entry.title}`}
        aria-label={`Edit ${entry.title}`}
        onClick={() => handleOpenSuggestLyrics(entry.id, 'lyric_correction')}
      >
        ✎ Edit
      </button>
    </>
  );

  const renderTrackRow = (
    entry: BhajanIndexEntry,
    options?: { badge?: string | null; keyPrefix?: string },
  ) => {
    const liked = likedSet.has(entry.id);
    const isCurrent = Boolean(streamSessionActive && activeStreamEntry?.id === entry.id);
    const metaText =
      [entry.deity, entry.language, entry.ragaName, entry.beat, entry.tempo, `${entry.recordingCount} audio`]
        .filter(Boolean)
        .join(' · ') || 'Bhajan';
    return (
      <div
        key={`${options?.keyPrefix || 'row'}-${entry.id}`}
        className={`track-row${isCurrent ? ' track-row-active' : ''}`}
      >
        <button
          type="button"
          className="track-row-main"
          aria-current={isCurrent ? 'true' : undefined}
          onPointerEnter={() => void prefetchBhajanDetail(entry.id)}
          onFocus={() => void prefetchBhajanDetail(entry.id)}
          onClick={() => playEntryInStream(entry)}
        >
          <span className="track-row-badge" aria-hidden="true">
            {isCurrent ? '♫' : '▶'}
          </span>
          <span className="track-row-copy">
            <span className="track-row-title-row">
              <strong className="track-row-title">{entry.title}</strong>
              {options?.badge ? <span className="badge">{options.badge}</span> : null}
            </span>
            <span className="track-row-meta">{metaText}</span>
          </span>
        </button>
        <div className="track-row-actions">
          {renderQueueButtons(entry)}
          {isSignedInAccount && (
            <button
              type="button"
              className="like-btn mini-icon-btn"
              aria-pressed={liked}
              aria-label={liked ? `Unlike ${entry.title}` : `Like ${entry.title}`}
              onClick={() => handleToggleLike(entry.id)}
            >
              {liked ? '♥' : '♡'}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <header className="top-header">
        <div className="top-header-inner">
          <Link
            href="/"
            className="brand-lockup brand-lockup-desktop"
            aria-label="bhaJamISai Home"
            onClick={() => setActiveView('home')}
          >
            <span className="brand-mark" aria-hidden="true" />
            <span>
              <span className="brand-title">bhaJamISai</span>
            </span>
          </Link>
          <MobileBrandMenu onOpenFeedback={() => setFeedbackOpen(true)} />

          <nav className="app-nav-desktop" aria-label="Primary App Views">
            <button
              type="button"
              className="app-nav-tab"
              aria-current={activeView === 'home' ? 'page' : undefined}
              onClick={() => setActiveView('home')}
            >
              Home
            </button>
            <button
              type="button"
              className="app-nav-tab"
              aria-current={activeView === 'stream' ? 'page' : undefined}
              onClick={() => setActiveView('stream')}
            >
              Stream<span className="nav-label-desktop-wide"> Radio</span>
            </button>
            {isSignedInAccount && (
              <button
                type="button"
                className="app-nav-tab"
                aria-current={activeView === 'liked' ? 'page' : undefined}
                onClick={() => setActiveView('liked')}
              >
                ♥ Liked ({likedEntries.length})
              </button>
            )}
            <button
              type="button"
              className="app-nav-tab"
              aria-current={activeView === 'centers' ? 'page' : undefined}
              onClick={() => setActiveView('centers')}
            >
              Centers
            </button>
          </nav>

          <form
            role="search"
            className="header-search-form"
            onSubmit={(e) => e.preventDefault()}
          >
            <label htmlFor="global-bhajan-search" className="visually-hidden">
              Search bhajans across scripts, ragas, beats, and speed
            </label>
            <input
              ref={homeSearchInputRef}
              id="global-bhajan-search"
              type="search"
              className={`header-search-input${voiceSupported ? ' has-voice' : ''}${
                homeQuery.length > 0 ? ' has-clear' : ''
              }`}
              placeholder="Search bhajans, ragas, deities, beats… (/)"
              value={homeQuery}
              onChange={(e) => {
                const next = e.target.value;
                setHomeQuery(next);
                if (next.trim().length > 0 && activeView !== 'home') {
                  setActiveView('home');
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  if (voiceListening) stopVoiceListening();
                  setHomeQuery('');
                  e.currentTarget.blur();
                  return;
                }
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (homeSearchResults[0]?.entry) {
                    playEntryInStream(homeSearchResults[0].entry);
                  }
                }
              }}
            />
            {(homeQuery.length > 0 || voiceSupported) && (
              <div className="header-search-controls">
                {homeQuery.length > 0 && (
                  <button
                    type="button"
                    className="header-search-clear"
                    aria-label="Clear search"
                    onClick={() => {
                      setHomeQuery('');
                      homeSearchInputRef.current?.focus();
                    }}
                  >
                    ✕
                  </button>
                )}
                {voiceSupported && (
                  <button
                    type="button"
                    className={`header-search-voice-btn${voiceListening ? ' is-listening' : ''}`}
                    aria-label={voiceListening ? 'Stop voice listening' : 'Voice search and commands'}
                    aria-pressed={voiceListening}
                    title="Voice search & commands (e.g. Play all Charukesi songs)"
                    onClick={handleToggleVoiceInput}
                  >
                    <svg
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.1"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <rect x="9" y="2" width="6" height="12" rx="3" />
                      <path d="M5 10v2a7 7 0 0 0 14 0v-2" />
                      <line x1="12" y1="19" x2="12" y2="22" />
                    </svg>
                  </button>
                )}
              </div>
            )}
            {voiceListening && (
              <div className="header-voice-popover" role="status" aria-live="polite">
                <div className="header-voice-popover-head">
                  <span
                    className={`header-voice-dot${
                      voicePhase === 'transcribing' ? ' is-transcribing' : ''
                    }`}
                    aria-hidden="true"
                  />
                  <span className="header-voice-status">
                    {voicePhase === 'transcribing' ? 'Recognizing Indic…' : 'Listening…'}
                  </span>
                  {aiVoiceSupported && browserVoiceSupported && (
                    <div className="header-voice-mode-toggle" role="group" aria-label="Voice engine">
                      <button
                        type="button"
                        className={`header-voice-mode-pill${activeVoiceEngine === 'ai' ? ' is-active' : ''}`}
                        aria-pressed={activeVoiceEngine === 'ai'}
                        onClick={() => handleSwitchVoiceEngine('ai')}
                      >
                        Indic AI
                      </button>
                      <button
                        type="button"
                        className={`header-voice-mode-pill${
                          activeVoiceEngine === 'browser' ? ' is-active' : ''
                        }`}
                        aria-pressed={activeVoiceEngine === 'browser'}
                        onClick={() => handleSwitchVoiceEngine('browser')}
                      >
                        Browser
                      </button>
                    </div>
                  )}
                  {activeVoiceEngine === 'browser' ? (
                    <select
                      aria-label="Voice recognition language"
                      className="header-voice-lang-select"
                      value={voiceLang}
                      onChange={(e) => {
                        const nextLang = e.currentTarget.value;
                        setVoiceLang(nextLang);
                        try {
                          window.localStorage.setItem('bhajami_voice_lang_v1', nextLang);
                        } catch {
                          // ignore
                        }
                      }}
                    >
                      {VOICE_RECOGNITION_LANG_OPTIONS.map((opt) => (
                        <option key={opt.code} value={opt.code}>
                          {opt.shortLabel}
                        </option>
                      ))}
                    </select>
                  ) : (
                    voicePhase === 'listening' && (
                      <button
                        type="button"
                        className="header-voice-done"
                        onClick={() => voiceSessionRef.current?.finishEarly()}
                      >
                        Done
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    className="header-voice-cancel"
                    onClick={stopVoiceListening}
                  >
                    Cancel
                  </button>
                </div>
                <div className="header-voice-transcript">
                  {voicePhase === 'transcribing'
                    ? 'Understanding Sanskrit, Hindi & regional bhajan words…'
                    : voiceInterim
                      ? `“${voiceInterim}”`
                      : activeVoiceEngine === 'ai'
                        ? 'Auto Indic + English · Speak clearly: “Play all Charukesi songs” · “Manasa Bhajare”'
                        : aiVoicePausedReason
                          ? 'Indic AI temporarily paused · Using Browser Voice — speak clearly now'
                          : 'Try: “Play all Charukesi songs” · “Fast Ganesha bhajans” · “Switch to Telugu”'}
                </div>
              </div>
            )}
          </form>

          <div className="header-actions">
            {isAdminUser && (
              <Link
                href="/admin/corrections"
                className="btn header-admin-btn"
                aria-label={pendingCount > 0 ? `Admin Queue (${pendingCount} waiting)` : 'Admin Queue'}
              >
                Admin<span className="admin-label-suffix"> Queue</span>
                {pendingCount > 0 ? (
                  <>
                    <span className="badge badge-pending admin-count-full">{pendingCount} waiting</span>
                    <span className="badge badge-pending admin-count-compact">{pendingCount}</span>
                  </>
                ) : null}
              </Link>
            )}
            <ThemeToggle />
            <button
              type="button"
              className={user ? 'btn btn-primary header-avatar-btn' : 'btn btn-primary'}
              onClick={() => setAuthOpen(true)}
              aria-label={user ? `Open account settings for ${user.name}` : 'Sign in or join'}
            >
              {user ? (
                <>
                  {user.photoURL ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={user.photoURL} alt="" className="header-avatar-img" />
                  ) : (
                    <span className="header-avatar-circle" aria-hidden="true">
                      {getUserInitials(user.name, user.email)}
                    </span>
                  )}
                  <span className="header-account-name">
                    {extractFirstName(user.name, user.email) || user.name}
                  </span>
                  <span
                    className={`sync-status-dot${likedSyncStatus === 'syncing' ? ' sync-status-dot-syncing' : ''}`}
                    aria-hidden="true"
                  />
                </>
              ) : (
                'Sign In / Join'
              )}
            </button>
          </div>
        </div>
      </header>

      <main
        className={`portal-shell app-stage${
          streamSessionActive && activeView !== 'stream' && activeStreamEntry
            ? ' has-mini-stream'
            : ''
        }`}
      >
        {activeView === 'home' && (
          <div>
            {deferredHomeQuery.trim().length > 0 ? (
              <section className="home-hero-card" aria-label="Search Results">
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.5rem',
                  }}
                >
                  <div>
                    <h1 style={{ margin: '0 0 0.15rem', fontSize: '1.22rem' }}>
                      Search · “{deferredHomeQuery.trim()}”
                    </h1>
                    <span className="field-hint" style={{ margin: 0 }}>
                      {homeSearchTotal > 0
                        ? `Showing ${homeSearchResults.length} of ${homeSearchTotal} ${
                            homeSearchTotal === 1 ? 'match' : 'matches'
                          } · Tap any bhajan to play in place`
                        : homeCloseResults.length > 0
                          ? `No exact matches found for "${deferredHomeQuery.trim()}".`
                          : `No exact matches found for "${deferredHomeQuery.trim()}". Try another spelling, deity, raga, beat, or language.`}
                    </span>
                  </div>
                  <div className="search-results-actions">
                    {homeSearchTotal === 0 && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => handleOpenAddNewBhajan(deferredHomeQuery.trim())}
                      >
                        + Add this bhajan
                      </button>
                    )}
                    {mainPlaylistEntries.length > 0 && (
                      <>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          aria-label={`Play as Playlist (${mainPlaylistEntries.length}) for search results`}
                          onClick={() =>
                            startTemporaryPlaylist(mainPlaylistLabel, mainPlaylistEntries)
                          }
                        >
                          <span aria-hidden="true">▶</span> Play as Playlist ({mainPlaylistEntries.length})
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          title="Open search matches in multi-song Slideshow"
                          onClick={() =>
                            openSlideshowForEntries(mainPlaylistLabel, mainPlaylistEntries, 0)
                          }
                        >
                          Slideshow
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          title="Share this playlist link"
                          onClick={() =>
                            void sharePlaylistItems(
                              mainPlaylistLabel,
                              mainPlaylistEntries.slice(0, 200).map((e) => ({
                                bhajanId: e.id,
                                titleFallback: e.title,
                              })),
                            )
                          }
                        >
                          ↗ Share
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() =>
                            setSaveSetlistDraft({
                              title: mainPlaylistLabel.slice(0, 120),
                              occasion: '',
                              items: mainPlaylistEntries.slice(0, 200).map((e) => ({
                                bhajanId: e.id,
                                titleFallback: e.title,
                              })),
                            })
                          }
                        >
                          Save Setlist
                        </button>
                      </>
                    )}
                    {homeSearchTotal > 9 && (
                      <>
                        {homeSearchResults.length < Math.min(homeSearchTotal, 60) && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              setHomeSearchLimit((prev) => Math.min(prev + 15, 60))
                            }
                          >
                            Show more
                          </button>
                        )}
                        {homeSearchLimit > 9 && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => setHomeSearchLimit(9)}
                          >
                            Show fewer
                          </button>
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setHomeQuery('')}
                    >
                      Clear Search
                    </button>
                  </div>
                </div>

                {homeSearchResults.length > 0 && (
                  <div className="track-list" role="list" aria-label="Matching bhajans">
                    {homeSearchResults.map((match) =>
                      renderTrackRow(match.entry, {
                        badge: formatSearchMatchBadge(match.matchedField),
                        keyPrefix: 'search',
                      }),
                    )}
                  </div>
                )}

                {homeSearchTotal > 0 && (
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.5rem',
                      marginTop: '0.65rem',
                      paddingTop: '0.55rem',
                      borderTop: '1px solid var(--border)',
                    }}
                  >
                    <span className="field-hint" style={{ margin: 0 }}>
                      Not finding “{deferredHomeQuery.trim()}”?
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleOpenAddNewBhajan(deferredHomeQuery.trim())}
                    >
                      + Add this bhajan
                    </button>
                  </div>
                )}

                {homeSearchTotal > 0 && homeRagaResults.length > 0 && (
                  <div
                    className="search-secondary-panel"
                    aria-label="You may also like these Bhajans in the same Raga"
                  >
                    <div className="search-secondary-header">
                      <div className="search-secondary-header-copy">
                        <h3 className="search-secondary-heading">
                          You may also like these Bhajans in the same Raga
                        </h3>
                        {(homeRagaContext || homeTotalRagaMatches > homeRagaResults.length) && (
                          <span className="field-hint" style={{ margin: 0 }}>
                            {[
                              homeRagaContext,
                              homeTotalRagaMatches > homeRagaResults.length
                                ? `Showing ${homeRagaResults.length} of ${homeTotalRagaMatches}`
                                : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        )}
                      </div>
                      {sameRagaPlaylistEntries.length > 0 && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          aria-label={`Play as Playlist (${sameRagaPlaylistEntries.length}) for same Raga bhajans`}
                          onClick={() =>
                            startTemporaryPlaylist(sameRagaPlaylistLabel, sameRagaPlaylistEntries)
                          }
                        >
                          <span aria-hidden="true">▶</span> Play as Playlist ({sameRagaPlaylistEntries.length})
                        </button>
                      )}
                    </div>
                    <div className="search-secondary-grid">
                      {homeRagaResults.map((item) => {
                        const { entry } = item;
                        const liked = likedSet.has(entry.id);
                        return (
                          <div key={entry.id} className="search-secondary-row">
                            <div className="search-secondary-title-wrap">
                              <span className="search-secondary-title">{entry.title}</span>
                              <span className="search-secondary-raga">
                                Raga: {item.ragaLabel}
                              </span>
                            </div>
                            <div className="search-secondary-actions">
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => playEntryInStream(entry)}
                              >
                                ▶
                              </button>
                              {isSignedInAccount && (
                                <button
                                  type="button"
                                  className="like-btn"
                                  aria-pressed={liked}
                                  aria-label={liked ? `Unlike ${entry.title}` : `Like ${entry.title}`}
                                  onClick={() => handleToggleLike(entry.id)}
                                >
                                  {liked ? '♥' : '♡'}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {homeSearchTotal === 0 && homeCloseResults.length > 0 && (
                  <div
                    className="search-secondary-panel"
                    aria-label="Close enough results"
                  >
                    <div className="search-secondary-header">
                      <h3 className="search-secondary-heading">Close enough results</h3>
                      <span className="field-hint" style={{ margin: 0 }}>
                        Bhajans matching two or more words or a similar spelling
                      </span>
                    </div>
                    <div className="search-secondary-grid">
                      {homeCloseResults.map((item) => {
                        const { entry } = item;
                        const liked = likedSet.has(entry.id);
                        const subParts = [
                          item.closeReason,
                          entry.ragaName ? `Raga: ${entry.ragaName.replace(/^[~\s]+/, '')}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ');
                        return (
                          <div key={entry.id} className="search-secondary-row">
                            <div className="search-secondary-title-wrap">
                              <span className="search-secondary-title">{entry.title}</span>
                              {subParts && (
                                <span className="search-secondary-raga">{subParts}</span>
                              )}
                            </div>
                            <div className="search-secondary-actions">
                              <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                onClick={() => playEntryInStream(entry)}
                              >
                                ▶
                              </button>
                              {isSignedInAccount && (
                                <button
                                  type="button"
                                  className="like-btn"
                                  aria-pressed={liked}
                                  aria-label={liked ? `Unlike ${entry.title}` : `Like ${entry.title}`}
                                  onClick={() => handleToggleLike(entry.id)}
                                >
                                  {liked ? '♥' : '♡'}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>
            ) : (
              <section className="home-intent-bar" aria-label="Quick Streams & Intent Filters">
                <div className="home-devotional-greeting">
                  <p className="home-devotional-greeting-title">
                    {isSignedInAccount
                      ? formatDevotionalGreeting(user?.name, user?.email)
                      : formatDevotionalGreeting(null, null)}
                  </p>
                  <div className="home-greeting-mobile-actions">
                    <button
                      type="button"
                      className={`btn btn-sm home-mobile-radio-btn${homeSelectedCount > 0 ? ' home-mobile-radio-btn-armed' : ''}`}
                      title="Start Radio Stream (Sanskrit / Hindi by default, or using selected filters)"
                      onClick={handleLaunchHomeRadio}
                    >
                      <RadioWaveIcon size={16} />
                      <span>
                        {homeSelectedCount > 0
                          ? `Radio (${homeIntentMatchCount ?? 0})`
                          : 'Radio'}
                      </span>
                    </button>
                    {isSignedInAccount && canShowForYou && (
                      <button
                        type="button"
                        className="btn btn-sm btn-success"
                        onClick={() => {
                          setTempPlaylist(null);
                          setActiveUserEntry(null);
                          setStreamLanguages([]);
                          setStreamDeities([]);
                          setStreamRagas([]);
                          setStreamTempos([]);
                          setStreamMode('for_you');
                          setStreamSeed((s) => createRandomShuffleSeed(s));
                          setStreamSessionActive(true);
                          setActiveView('stream');
                        }}
                      >
                        ✨ For You
                      </button>
                    )}
                    {isSignedInAccount && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setTempPlaylist(null);
                          setActiveUserEntry(null);
                          setStreamLanguages([]);
                          setStreamDeities([]);
                          setStreamRagas([]);
                          setStreamTempos([]);
                          setStreamMode('liked_only');
                          setStreamDeity('All');
                          setStreamRaga('');
                          setStreamBeat('');
                          setStreamTempo('');
                          setStreamSeed((s) => createRandomShuffleSeed(s));
                          setStreamSessionActive(true);
                          setActiveView('stream');
                        }}
                      >
                        ♥ Liked
                        <span className="desktop-only-inline"> ({likedEntries.length})</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="intent-rows-mobile intent-criteria-grid" aria-label="Quick Stream Criteria Filters">
                  <div className="intent-criteria-group">
                    <span className="intent-group-label">Language</span>
                    <div className="intent-row-rail" role="group" aria-label="Filter by Language (multiple choice)">
                      {MOBILE_LANG_CHIPS.map((lang) => {
                        const selected = homeSelectedLanguages.includes(lang.value);
                        return (
                          <button
                            key={`m-lang-${lang.value}`}
                            type="button"
                            className="chip chip-compact"
                            aria-pressed={selected}
                            onClick={() =>
                              setHomeSelectedLanguages((prev) => toggleFilterValue(prev, lang.value))
                            }
                          >
                            {lang.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="intent-criteria-group">
                    <span className="intent-group-label">Cadence</span>
                    <div className="intent-row-rail" role="group" aria-label="Filter by Cadence (multiple choice)">
                      {MOBILE_TEMPO_CHIPS.map((tempo) => {
                        const selected = homeSelectedTempos.includes(tempo.value);
                        return (
                          <button
                            key={`m-tempo-${tempo.value}`}
                            type="button"
                            className="chip chip-compact"
                            aria-pressed={selected}
                            onClick={() =>
                              setHomeSelectedTempos((prev) => toggleFilterValue(prev, tempo.value))
                            }
                          >
                            {tempo.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="intent-criteria-group">
                    <span className="intent-group-label">Deity</span>
                    <div className="intent-row-rail" role="group" aria-label="Filter by Deity (multiple choice)">
                      {MOBILE_DEITY_CHIPS.map((deity) => {
                        const selected = homeSelectedDeities.includes(deity);
                        return (
                          <button
                            key={`m-deity-${deity}`}
                            type="button"
                            className="chip chip-compact"
                            aria-pressed={selected}
                            onClick={() =>
                              setHomeSelectedDeities((prev) => toggleFilterValue(prev, deity))
                            }
                          >
                            {deity}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="intent-criteria-group">
                    <span className="intent-group-label">Raga</span>
                    <div className="intent-row-rail" role="group" aria-label="Filter by Raga (multiple choice)">
                      {MOBILE_RAGA_CHIPS.map((raga) => {
                        const selected = homeSelectedRagas.includes(raga.value);
                        return (
                          <button
                            key={`m-raga-${raga.value}`}
                            type="button"
                            className="chip chip-compact"
                            aria-pressed={selected}
                            onClick={() =>
                              setHomeSelectedRagas((prev) => toggleFilterValue(prev, raga.value))
                            }
                          >
                            {raga.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {homeSelectedCount > 0 && (
                    <div className="home-intent-selection-bar" aria-live="polite">
                      <span>
                        {homeIntentMatchCount ?? 0}{' '}
                        {homeIntentMatchCount === 1 ? 'bhajan matches' : 'bhajans match'}
                        <span className="desktop-only-inline"> · OR within group, AND across</span>
                        <span className="mobile-only-inline"> · Tap <strong>Radio</strong> above</span>
                      </span>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary desktop-only-inline"
                          onClick={handleLaunchHomeRadio}
                        >
                          ▶ Start Radio
                        </button>
                        <button
                          type="button"
                          className="chip chip-compact"
                          onClick={handleClearHomeFilters}
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </section>
            )}

            {isSignedInAccount && !deferredHomeQuery.trim() && (
              <MyPlaylistsShelf
                playlists={savedSetlists}
                loading={loadingSetlists}
                onCreatePlaylist={(title, occasion) =>
                  handleCreatePersonalPlaylist(title, occasion)
                }
                onOpenPlaylist={(pl) => setOpenPlaylistId(pl.id)}
                onPlayPlaylist={(pl) => handlePlaySetlist(pl, 0, false)}
                onProjectPlaylist={(pl) => openSlideshowForSetlist(pl, 0)}
                onSharePlaylist={(pl) => void sharePlaylistItems(pl.title, pl.items)}
                onRenamePlaylist={handleRenamePersonalPlaylist}
                onDeletePlaylist={handleDeleteSetlist}
              />
            )}

            {isSignedInAccount && !deferredHomeQuery.trim() && recentlyPlayedEntries.length > 0 && (
              <section className="rec-shelf-section" aria-label="Jump Back In">
                <div className="rec-shelf-header">
                  <h2>Jump Back In · Recently Played</h2>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={handleClearRecentlyPlayed}
                  >
                    Clear History
                  </button>
                </div>
                <div className="recent-jump-grid">
                  {recentlyPlayedEntries.map((entry) => {
                    const isCurrent = Boolean(streamSessionActive && activeStreamEntry?.id === entry.id);
                    return (
                      <button
                        key={`recent-${entry.id}`}
                        type="button"
                        className={`recent-jump-tile${isCurrent ? ' track-row-active' : ''}`}
                        onClick={() => playEntryInStream(entry)}
                      >
                        <span className="recent-jump-play" aria-hidden="true">
                          {isCurrent ? '♫' : '▶'}
                        </span>
                        <span className="recent-jump-copy">
                          <strong className="recent-jump-title">{entry.title}</strong>
                          <span className="field-hint">
                            {[entry.deity, entry.ragaName].filter(Boolean).join(' · ') || 'Bhajan'}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {ragaShelves.map((shelf) => (
              <section
                key={shelf.ragaName}
                className="rec-shelf-section"
                aria-label={`Because You Liked Raga ${shelf.ragaName}`}
              >
                <div className="rec-shelf-header">
                  <h2>Because You Liked Raga {shelf.ragaName}</h2>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setTempPlaylist(null);
                      setActiveUserEntry(null);
                      setStreamLanguage('all');
                      setStreamRaga(shelf.ragaName);
                      setStreamDeity('All');
                      setStreamBeat('');
                      setStreamTempo('');
                      setStreamMode('discovery');
                      setStreamSeed((s) => createRandomShuffleSeed(s));
                      setActiveView('stream');
                    }}
                  >
                    Stream Raga {shelf.ragaName}
                  </button>
                </div>
                <div className="rec-shelf-grid">
                  {shelf.items.slice(0, 6).map((rec) => {
                    const liked = likedSet.has(rec.entry.id);
                    const isCurrent = Boolean(
                      streamSessionActive && activeStreamEntry?.id === rec.entry.id,
                    );
                    return (
                      <article
                        key={rec.entry.id}
                        className={`rec-card${isCurrent ? ' track-row-active' : ''}`}
                      >
                        <div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginBottom: '0.3rem' }}>
                            {rec.reasons.slice(0, 2).map((reason) => (
                              <span key={reason} className="badge badge-verified">
                                {reason}
                              </span>
                            ))}
                          </div>
                          <h3 className="rec-card-title">{rec.entry.title}</h3>
                          <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>
                            {[rec.entry.deity, rec.entry.beat].filter(Boolean).join(' · ')}
                          </p>
                        </div>
                        <div className="rec-card-actions">
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => playEntryInStream(rec.entry)}
                          >
                            {isCurrent ? '♫ Playing' : '▶ Play'}
                          </button>
                          {renderQueueButtons(rec.entry)}
                          {isSignedInAccount && (
                            <button
                              type="button"
                              className="like-btn"
                              aria-pressed={liked}
                              aria-label={liked ? `Unlike ${rec.entry.title}` : `Like ${rec.entry.title}`}
                              onClick={() => handleToggleLike(rec.entry.id)}
                            >
                              {liked ? '♥ Liked' : '♡ Like'}
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}

            <section className="rec-shelf-section" aria-label="Recommended For You">
              <div className="rec-shelf-header">
                <h2>
                  {likedEntries.length > 0
                    ? 'Recommended Based on Your Likes'
                    : 'Here are some bhajans to explore'}
                </h2>
                <div className="rec-shelf-actions">
                  <span className={likedEntries.length > 0 ? 'field-hint' : 'field-hint rec-shelf-explore-hint'} style={{ margin: 0 }}>
                    {likedEntries.length > 0
                      ? 'Ranked by Raga, Deity, and Beat similarity'
                      : 'Tap ▶ on any bhajan to start listening in place'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm rec-refresh-btn"
                    aria-label="Reshuffle bhajans to explore"
                    onClick={() => setHomeDiscoverSeed((s) => createRandomShuffleSeed(s))}
                  >
                    <span aria-hidden="true">🔀</span>
                    <span className="refresh-picks-label"> Refresh Picks</span>
                  </button>
                </div>
              </div>
              <div className="rec-shelf-grid">
                {similarRecs.slice(0, 9).map((rec) => {
                  const liked = likedSet.has(rec.entry.id);
                  const isCurrent = Boolean(
                    streamSessionActive && activeStreamEntry?.id === rec.entry.id,
                  );
                  return (
                    <article
                      key={rec.entry.id}
                      className={`rec-card${isCurrent ? ' track-row-active' : ''}`}
                    >
                      <div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginBottom: '0.3rem' }}>
                          {rec.reasons.slice(0, 2).map((reason) => (
                            <span key={reason} className="badge badge-verified">
                              {reason}
                            </span>
                          ))}
                        </div>
                        <h3 className="rec-card-title">{rec.entry.title}</h3>
                        <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>
                          {[rec.entry.ragaName, rec.entry.beat, `${rec.entry.recordingCount} audio`]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <div className="rec-card-actions">
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => playEntryInStream(rec.entry)}
                        >
                          {isCurrent ? '♫ Playing' : '▶ Play'}
                        </button>
                        {renderQueueButtons(rec.entry)}
                        {isSignedInAccount && (
                          <button
                            type="button"
                            className="like-btn"
                            aria-pressed={liked}
                            aria-label={liked ? `Unlike ${rec.entry.title}` : `Like ${rec.entry.title}`}
                            onClick={() => handleToggleLike(rec.entry.id)}
                          >
                            {liked ? '♥ Liked' : '♡ Like'}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {(activeView === 'stream' || (streamSessionActive && Boolean(activeStreamEntry))) && (
          <StreamRadioView
            ref={streamViewRef}
            minimized={activeView !== 'stream'}
            mediaMode={streamMediaMode}
            onMediaModeChange={handleStreamMediaModeChange}
            selectedRecordingId={selectedStreamRecordingId}
            onSelectRecording={(recId) => {
              if (!activeStreamEntry) return;
              setSelectedStreamRecording(
                recId ? { bhajanId: activeStreamEntry.id, recordingId: recId } : null,
              );
            }}
            initialStartPosition={shareStartPosition}
            mode={streamMode}
            onModeChange={(next) => {
              setTempPlaylist(null);
              setActiveUserEntry(null);
              setStreamMode(next);
              setStreamSeed((s) => createRandomShuffleSeed(s));
            }}
            languageFilter={streamLanguage}
            onLanguageFilterChange={(next) => {
              setTempPlaylist(null);
              setActiveUserEntry(null);
              setStreamLanguages([]);
              setStreamLanguage(next);
            }}
            deityFilter={streamDeity}
            onDeityFilterChange={(next) => {
              setTempPlaylist(null);
              setActiveUserEntry(null);
              setStreamDeities([]);
              setStreamDeity(next);
            }}
            ragaFilter={streamRaga}
            onRagaFilterChange={(next) => {
              setTempPlaylist(null);
              setActiveUserEntry(null);
              setStreamRagas([]);
              setStreamRaga(next);
            }}
            beatFilter={streamBeat}
            onBeatFilterChange={(next) => {
              setTempPlaylist(null);
              setActiveUserEntry(null);
              setStreamBeat(next);
            }}
            tempoFilter={streamTempo}
            onTempoFilterChange={(next) => {
              setTempPlaylist(null);
              setActiveUserEntry(null);
              setStreamTempos([]);
              setStreamTempo(next);
            }}
            activeMultiFilters={{
              languages: streamLanguages,
              deities: streamDeities,
              ragas: streamRagas,
              tempos: streamTempos,
            }}
            onResetFilters={resetStreamFilters}
            deityChoices={DEITY_FILTERS}
            availableRagas={availableRagas}
            currentEntry={activeStreamEntry}
            currentBhajan={activeStreamBhajan}
            loadingDetail={streamLoadingDetail}
            queue={activeStreamQueue}
            queueIndex={safeStreamIdx}
            userQueue={userQueue}
            playingFromUserQueue={Boolean(activeUserEntry)}
            likedSet={likedSet}
            canLike={isSignedInAccount}
            autoPlay={streamAutoPlay && !projectorWindowActive}
            onToggleAutoPlay={() => setStreamAutoPlay((v) => !v)}
            onToggleLike={handleToggleLike}
            onPrev={() => handleAdvanceStream(-1)}
            onNext={() => handleAdvanceStream(1)}
            onReshuffle={() => {
              setActiveUserEntry(null);
              if (tempPlaylist) {
                setTempPlaylist((prev) =>
                  prev ? { ...prev, shuffleSeed: createRandomShuffleSeed(prev.shuffleSeed) } : null,
                );
                setStreamIdx(0);
              } else {
                setStreamSeed((s) => createRandomShuffleSeed(s));
              }
            }}
            onSelectQueueIndex={(idx) => {
              pinnedDeepLinkEntryRef.current = null;
              setActiveUserEntry(null);
              setStreamIdx(idx);
            }}
            onSelectUserQueueIndex={handleSelectUserQueueIndex}
            onRemoveUserQueueItem={handleRemoveUserQueueItem}
            onClearUserQueue={handleClearUserQueue}
            onPlayEntry={playEntryInStream}
            onPlayNext={handlePlayNext}
            onAddToQueue={handleAddToQueue}
            onRetryDetail={handleRetryStreamDetail}
            onExpand={() => setActiveView('stream')}
            onDismiss={() => setStreamSessionActive(false)}
            onOpenRelatedBhajan={openBhajanById}
            tempPlaylistLabel={tempPlaylist?.label ?? null}
            onExitTempPlaylist={() => {
              setActiveUserEntry(null);
              setTempPlaylist(null);
              setStreamIdx(0);
            }}
            sameRagaEntries={currentSameRagaEntries}
            similarRecs={similarRecs}
            preferredScript={urlScriptOverride ?? practicePrefs.preferredScript ?? 'auto'}
            onScriptViewed={(script) => {
              recordActivityEvent('script', { script });
              void trackLyricsScriptSelected({
                cloudMode,
                script,
                source: 'user_switch',
              });
              if (script !== 'roman' && script !== 'japanese') {
                void ensureDevaPackLoaded(catalogIndex.version);
              }
            }}
            showMeaning={practicePrefs.showMeaning ?? true}
            preferredPitchVoice={practicePrefs.preferredPitchVoice ?? 'both'}
            lyricsFontSizeOverride={practicePrefs.fontSize}
            onLyricsFontSizeChange={(nextSize) => handleUpdatePracticePrefs({ fontSize: nextSize })}
            onPlayingStateChange={setStreamEffectivePlaying}
            onPlaybackProgressChange={setStreamPlaybackProgress}
            onAutoplayBlockedChange={setStreamAutoplayBlocked}
            miniDockFlashToken={miniDockFlashToken}
            onOpenProjector={openLiveStreamSlideshow}
            onShareCurrent={() => void shareCurrentBhajan('stream')}
            onAddToPlaylist={
              isSignedInAccount ? (entry) => setAddToPlaylistEntry(entry) : undefined
            }
            onSuggestLyrics={handleOpenSuggestLyrics}
          />
        )}

        {activeView === 'liked' && isSignedInAccount && (
          <div>
            <section className="home-hero-card" aria-label="Liked Bhajans Playlist">
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.75rem',
                }}
              >
                <div>
                  <h1 style={{ margin: '0 0 0.25rem', fontSize: '1.45rem' }}>
                    Your Liked Bhajans Playlist ({likedEntries.length})
                  </h1>
                  <p className="field-hint" style={{ margin: 0 }}>
                    {user && user.provider !== 'guest'
                      ? likedSyncStatus === 'synced'
                        ? `Synced to your account (${user.email || user.name})`
                        : likedSyncStatus === 'syncing'
                          ? 'Syncing favorites with your account…'
                          : 'Saved locally on this device'
                      : 'Saved on this device — Sign In with Google or Email to sync across devices.'}
                  </p>
                </div>
                <div className="home-hero-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={likedEntries.length === 0}
                    onClick={() => {
                      setTempPlaylist(null);
                      setActiveUserEntry(null);
                      setStreamMode('liked_only');
                      setStreamDeity('All');
                      setStreamRaga(likedRagaFilter);
                      setStreamBeat('');
                      setStreamTempo('');
                      setStreamSeed((s) => createRandomShuffleSeed(s));
                      setActiveView('stream');
                    }}
                  >
                    ▶ Play Liked Radio
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={filteredLikedEntries.length === 0}
                    onClick={() =>
                      openSlideshowForEntries(
                        likedRagaFilter ? `Liked · ${likedRagaFilter}` : 'Liked Bhajans',
                        filteredLikedEntries,
                        0,
                      )
                    }
                  >
                    Slideshow
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={filteredLikedEntries.length === 0}
                    onClick={() =>
                      setSaveSetlistDraft({
                        title: likedRagaFilter
                          ? `Liked (${likedRagaFilter})`
                          : 'My Devotional Setlist',
                        occasion: '',
                        items: filteredLikedEntries.slice(0, 200).map((e) => ({
                          bhajanId: e.id,
                          titleFallback: e.title,
                        })),
                      })
                    }
                  >
                    Save as Setlist
                  </button>
                  {(!user || user.provider === 'guest') && (
                    <button type="button" className="btn" onClick={() => setAuthOpen(true)}>
                      Sign In to Sync
                    </button>
                  )}
                </div>
              </div>

              {likedRagaChips.length > 0 && (
                <div className="chip-row" role="group" aria-label="Filter Liked by Raga">
                  <button
                    type="button"
                    className="chip"
                    aria-pressed={likedRagaFilter === ''}
                    onClick={() => setLikedRagaFilter('')}
                  >
                    All Ragas
                  </button>
                  {likedRagaChips.map((ragaName) => (
                    <button
                      key={ragaName}
                      type="button"
                      className="chip"
                      aria-pressed={likedRagaFilter === ragaName}
                      onClick={() => setLikedRagaFilter(ragaName)}
                    >
                      Raga {ragaName}
                    </button>
                  ))}
                </div>
              )}

              {filteredLikedEntries.length === 0 ? (
                <p style={{ margin: 0, color: 'var(--muted)' }}>
                  No liked bhajans yet. Start Random Stream or browse Home and tap ♡ Like to add favorites!
                </p>
              ) : (
                <div className="track-list" role="list" aria-label="Liked bhajans">
                  {filteredLikedEntries.map((entry) =>
                    renderTrackRow(entry, { keyPrefix: 'liked' }),
                  )}
                </div>
              )}
            </section>

            <section
              className="home-hero-card"
              style={{ marginTop: '1rem' }}
              aria-label="My Saved Setlists & Slideshows"
            >
              <div className="rec-shelf-header" style={{ marginBottom: '0.65rem' }}>
                <div>
                  <h2 style={{ margin: '0 0 0.15rem', fontSize: '1.15rem' }}>
                    My Saved Setlists & Slideshows ({savedSetlists.length})
                  </h2>
                  <span className="field-hint" style={{ margin: 0 }}>
                    {user && user.provider !== 'guest'
                      ? loadingSetlists
                        ? 'Loading cloud setlists…'
                        : 'Synced to your account — launch Offline Slideshow anytime'
                      : 'Saved on this device — Sign In to sync setlists across devices'}
                  </span>
                </div>
                {userQueue.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() =>
                      setSaveSetlistDraft({
                        title: 'Practice Setlist',
                        occasion: '',
                        items: userQueue.slice(0, 200).map((e) => ({
                          bhajanId: e.id,
                          titleFallback: e.title,
                        })),
                      })
                    }
                  >
                    Save Queue ({userQueue.length}) as Setlist
                  </button>
                )}
              </div>

              {savedSetlists.length === 0 ? (
                <p className="field-hint" style={{ margin: 0 }}>
                  No saved setlists yet. Tap “Save as Setlist” on Liked Bhajans, Search Results, or your Queue to create one.
                </p>
              ) : (
                <div className="setlist-grid">
                  {savedSetlists.map((setlist) => {
                    const isEditing = editingSetlistId === setlist.id;
                    return (
                      <article key={setlist.id} className="setlist-card">
                        <div className="setlist-card-head">
                          <div>
                            <h3 className="setlist-card-title">{setlist.title}</h3>
                            <span className="field-hint" style={{ margin: 0 }}>
                              {setlist.items.length}{' '}
                              {setlist.items.length === 1 ? 'bhajan' : 'bhajans'}
                              {setlist.occasion ? ` · ${setlist.occasion}` : ''}
                            </span>
                          </div>
                          <div className="setlist-card-actions">
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              disabled={setlist.items.length === 0}
                              onClick={() => openSlideshowForSetlist(setlist, 0)}
                            >
                              Slideshow
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={setlist.items.length === 0}
                              onClick={() => handlePlaySetlist(setlist)}
                            >
                              ▶ Play
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={setlist.items.length === 0}
                              title="Share this setlist link"
                              onClick={() => void sharePlaylistItems(setlist.title, setlist.items)}
                            >
                              ↗ Share
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => setOpenPlaylistId(setlist.id)}
                            >
                              Open / Rename
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() =>
                                setEditingSetlistId(isEditing ? null : setlist.id)
                              }
                            >
                              {isEditing ? 'Done' : 'Edit'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              onClick={() => void handleDeleteSetlist(setlist.id)}
                            >
                              Delete
                            </button>
                          </div>
                        </div>

                        {isEditing && (
                          <div className="setlist-edit-list">
                            {setlist.items.map((item, idx) => (
                              <div key={`${setlist.id}-${item.bhajanId}`} className="setlist-edit-row">
                                <span className="setlist-edit-label">
                                  {idx + 1}. {item.titleFallback || item.bhajanId}
                                </span>
                                <div className="setlist-card-actions">
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    disabled={idx === 0}
                                    aria-label="Move up"
                                    onClick={() => void handleMoveSetlistItem(setlist, idx, idx - 1)}
                                  >
                                    ↑
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    disabled={idx === setlist.items.length - 1}
                                    aria-label="Move down"
                                    onClick={() => void handleMoveSetlistItem(setlist, idx, idx + 1)}
                                  >
                                    ↓
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-danger"
                                    aria-label="Remove from setlist"
                                    onClick={() =>
                                      void handleRemoveSetlistItem(setlist, item.bhajanId)
                                    }
                                  >
                                    ✕
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {similarRecs.length > 0 && (
              <section className="rec-shelf-section" aria-label="Similar Raga Suggestions">
                <div className="rec-shelf-header">
                  <h2>More Bhajans in Your Liked Ragas</h2>
                  <span className="field-hint">Recommended automatically from your favorites</span>
                </div>
                <div className="rec-shelf-grid">
                  {similarRecs.slice(0, 9).map((rec) => {
                    const liked = likedSet.has(rec.entry.id);
                    const isCurrent = Boolean(
                      streamSessionActive && activeStreamEntry?.id === rec.entry.id,
                    );
                    return (
                      <article
                        key={rec.entry.id}
                        className={`rec-card${isCurrent ? ' track-row-active' : ''}`}
                      >
                        <div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginBottom: '0.3rem' }}>
                            {rec.reasons.slice(0, 2).map((reason) => (
                              <span key={reason} className="badge badge-verified">
                                {reason}
                              </span>
                            ))}
                          </div>
                          <h3 className="rec-card-title">{rec.entry.title}</h3>
                        </div>
                        <div className="rec-card-actions">
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => playEntryInStream(rec.entry)}
                          >
                            {isCurrent ? '♫ Playing' : '▶ Play'}
                          </button>
                          {renderQueueButtons(rec.entry)}
                          <button
                            type="button"
                            className="like-btn"
                            aria-pressed={liked}
                            aria-label={liked ? `Unlike ${rec.entry.title}` : `Like ${rec.entry.title}`}
                            onClick={() => handleToggleLike(rec.entry.id)}
                          >
                            {liked ? '♥ Like' : '♡ Like'}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        )}

        {activeView === 'centers' && (
          <CentersView
            user={user}
            cloudMode={cloudMode}
            catalogEntries={catalogIndex.entries}
            preferredVoice={practicePrefs.preferredPitchVoice ?? 'both'}
            initialCenterId={centerDeepLinkTarget?.centerId}
            initialSessionId={centerDeepLinkTarget?.sessionId}
            initialTeamInviteCode={centerDeepLinkTarget?.teamInviteCode}
            onRequestAuth={() => setAuthOpen(true)}
            onOpenMakeSlides={() => {
              setMakeSlidesInitialBhajanId(null);
              setMakeSlidesOpen(true);
            }}
            onStartImpromptuSession={handleStartImpromptuSession}
            onOpenSlideshow={(deckTitle, items, initialIndex = 0, options) =>
              setSlideshowState({
                open: true,
                deckTitle,
                items,
                initialIndex,
                sessionMode: options?.sessionMode,
                alternates: options?.alternates,
                centerId: options?.centerId,
                sessionId: options?.sessionId,
                isLiveSession: options?.isLiveSession,
              })
            }
          />
        )}

        <footer className="app-site-footer" aria-label="Site Footer">
          <Link href="/about" className="app-site-footer-link">
            About Us
          </Link>
          <span className="app-site-footer-sep" aria-hidden="true">|</span>
          <a href="mailto:admin@bhajamisai.app" className="app-site-footer-link">
            Contact Us
          </a>
          <span className="app-site-footer-sep" aria-hidden="true">|</span>
          <button
            type="button"
            className="app-site-footer-link"
            onClick={() => setFeedbackOpen(true)}
          >
            App Feedback
          </button>
          <span className="app-site-footer-sep" aria-hidden="true">|</span>
          <Link href="/privacy" className="app-site-footer-link">
            Privacy Policy
          </Link>
        </footer>
      </main>

      <nav className="app-bottom-nav" aria-label="Mobile App Views">
        <button
          type="button"
          className="app-bottom-nav-btn"
          aria-current={activeView === 'home' ? 'page' : undefined}
          onClick={() => setActiveView('home')}
        >
          <span aria-hidden="true">🏠</span>
          <span>Home</span>
        </button>
        <button
          type="button"
          className="app-bottom-nav-btn"
          aria-current={activeView === 'stream' ? 'page' : undefined}
          onClick={() => setActiveView('stream')}
        >
          <RadioWaveIcon size={17} />
          <span>Stream</span>
        </button>
        {isSignedInAccount && (
          <button
            type="button"
            className="app-bottom-nav-btn"
            aria-current={activeView === 'liked' ? 'page' : undefined}
            onClick={() => setActiveView('liked')}
          >
            <span aria-hidden="true">♥</span>
            <span>Liked</span>
          </button>
        )}
        <button
          type="button"
          className="app-bottom-nav-btn"
          aria-current={activeView === 'centers' ? 'page' : undefined}
          onClick={() => setActiveView('centers')}
        >
          <span aria-hidden="true">🏛</span>
          <span>Centers</span>
        </button>
      </nav>

      {queueToast ? (
        <div className="queue-toast" role="status" aria-live="polite">
          {queueToast}
        </div>
      ) : null}

      <AppFeedbackDialog open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />

      <AuthDialog
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        user={user}
        cloudMode={cloudMode}
        syncStatus={likedSyncStatus}
        lastSyncedAt={lastSyncedAt}
        pendingCount={pendingCount}
        preferences={practicePrefs}
        onUpdatePreferences={handleUpdatePracticePrefs}
        onSyncNow={() => pullLatestCloudProfile(true)}
        onExportData={handleExportUserData}
        onDeleteAccountData={deleteUserCloudData}
        onBeforeSignOut={() => flushCloudSync()}
        onOpenCenters={() => setActiveView('centers')}
        onOpenRespondToCorrection={(corr) => {
          setRespondToCorrection(corr);
          setCorrectionTargetId(corr.bhajanId);
          setCorrectionInitialNewTitle('');
          setCorrectionInitialMode(corr.submissionType || 'lyric_correction');
          setCorrectionOpen(true);
        }}
        onSignedIn={(signedUser) => setUser(signedUser)}
        onSignOut={() => {
          clearE2eLocalPersona();
          setUser(null);
        }}
      />

      {(activeBhajan || correctionInitialMode === 'new_bhajan') && (
        <SuggestCorrectionDialog
          open={correctionOpen}
          onClose={() => {
            setCorrectionOpen(false);
            setCorrectionTargetId(null);
            setCorrectionInitialNewTitle('');
            setCorrectionInitialScript(null);
            setRespondToCorrection(null);
          }}
          bhajan={
            correctionInitialMode === 'new_bhajan' && !respondToCorrection ? null : activeBhajan
          }
          activeScriptIndex={0}
          initialMode={respondToCorrection ? 'lyric_correction' : correctionInitialMode}
          initialScript={respondToCorrection ? null : correctionInitialScript}
          initialNewTitle={correctionInitialNewTitle}
          focusFields={[]}
          respondToCorrection={respondToCorrection}
          user={user}
          cloudMode={cloudMode}
          onSubmitted={refreshCatalog}
        />
      )}

      {saveSetlistDraft && (
        <div className="save-setlist-backdrop" role="dialog" aria-modal="true" aria-label="Save Setlist">
          <div className="save-setlist-dialog">
            <h2 style={{ margin: '0 0 0.25rem', fontSize: '1.15rem' }}>
              Save Setlist ({saveSetlistDraft.items.length} bhajans)
            </h2>
            <p className="field-hint" style={{ margin: '0 0 0.75rem' }}>
              Saved to your account when signed in so you can launch Slideshow on any device.
            </p>
            <div className="form-field" style={{ marginBottom: '0.65rem' }}>
              <label htmlFor="save-setlist-title">Setlist Title</label>
              <input
                id="save-setlist-title"
                type="text"
                className="input-control"
                maxLength={150}
                value={saveSetlistDraft.title}
                onChange={(e) =>
                  setSaveSetlistDraft((prev) =>
                    prev ? { ...prev, title: e.target.value } : null,
                  )
                }
              />
            </div>
            <div className="form-field" style={{ marginBottom: '0.85rem' }}>
              <label htmlFor="save-setlist-occasion">Occasion (optional)</label>
              <input
                id="save-setlist-occasion"
                type="text"
                className="input-control"
                maxLength={120}
                placeholder="e.g., Thursday Evening Bhajans"
                value={saveSetlistDraft.occasion}
                onChange={(e) =>
                  setSaveSetlistDraft((prev) =>
                    prev ? { ...prev, occasion: e.target.value } : null,
                  )
                }
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setSaveSetlistDraft(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={!saveSetlistDraft.title.trim()}
                onClick={() => void handleSaveSetlistSubmit()}
              >
                Save Setlist
              </button>
            </div>
          </div>
        </div>
      )}

      {sharedSessionView && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="shared-session-modal-title"
          onClick={() => setSharedSessionView(null)}
        >
          <div
            className="modal-card modal-card-wide"
            onClick={(e) => e.stopPropagation()}
            style={{ maxHeight: '85vh', overflowY: 'auto' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem' }}>
              <div>
                <h2 id="shared-session-modal-title" style={{ margin: '0 0 0.25rem', fontSize: '1.1rem' }}>
                  {sharedSessionView.data
                    ? `${sharedSessionView.data.center.name} · ${sharedSessionView.data.session.title}`
                    : 'Shared Center Session'}
                </h2>
                {sharedSessionView.data && (
                  <p className="field-hint" style={{ margin: 0 }}>
                    {sharedSessionView.data.session.sessionDate} · Access:{' '}
                    <strong>
                      {sharedSessionView.data.canEdit
                        ? 'Bhajan Team Edit Mode'
                        : sharedSessionView.data.shareAccess === 'comment'
                          ? 'View & Comment'
                          : 'View Only'}
                    </strong>
                    {sharedSessionView.data.session.status === 'in_progress' && ' · ● In Progress'}
                  </p>
                )}
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setSharedSessionView(null)}
              >
                Close
              </button>
            </div>

            {sharedSessionView.loading && (
              <p className="field-hint" style={{ marginTop: '0.75rem' }}>Loading shared session…</p>
            )}
            {sharedSessionView.error && (
              <p className="field-hint" style={{ color: 'var(--danger)', marginTop: '0.75rem' }}>
                {sharedSessionView.error}
              </p>
            )}

            {sharedSessionView.data && (() => {
              const { center, session, shareAccess, canEdit, canComment, comments } =
                sharedSessionView.data;
              const slides = projectSelectedSessionSlotsToSlideshowItems(session);
              const alts = projectAlternateSessionSlotsToSlideshowItems(session);
              return (
                <div style={{ marginTop: '0.85rem', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                    {slides.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => {
                          setSlideshowState({
                            open: true,
                            deckTitle: `${center.name} · ${session.title}`,
                            items: slides,
                            initialIndex: 0,
                            sessionMode: true,
                            alternates: alts,
                            centerId: center.id,
                            sessionId: session.id,
                            isLiveSession: session.status === 'in_progress',
                          });
                        }}
                      >
                        Launch Projector ({slides.length})
                      </button>
                    )}
                    {canEdit ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setCenterDeepLinkTarget({ centerId: center.id, sessionId: session.id });
                          setSharedSessionView(null);
                          setActiveView('centers');
                        }}
                      >
                        Open in Edit Mode (Bhajan Team)
                      </button>
                    ) : !user || user.provider === 'guest' ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setAuthOpen(true)}
                      >
                        Sign in to Edit / Comment
                      </button>
                    ) : null}
                    {typeof window !== 'undefined' && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() =>
                          void shareUrlWithSystem(
                            buildSessionShareUrl(window.location.origin, {
                              shareToken: sharedSessionView.shareToken,
                            }),
                            `${center.name} · ${session.title}`,
                          )
                        }
                      >
                        ↗ Copy Link
                      </button>
                    )}
                  </div>

                  <div>
                    <h3 style={{ margin: '0 0 0.4rem', fontSize: '0.95rem' }}>
                      Lineup ({slides.length} selected · {session.slots.length} total sign-ups)
                    </h3>
                    {session.slots.length === 0 ? (
                      <p className="field-hint" style={{ margin: 0 }}>
                        No bhajans added to this session yet.
                      </p>
                    ) : (
                      <ol style={{ margin: 0, paddingLeft: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                        {slides.length > 0
                          ? slides.map((item, idx) => {
                              const isLive = session.liveSlotId && item.slotId === session.liveSlotId;
                              return (
                                <li
                                  key={item.slotId || `${item.bhajanId}-${idx}`}
                                  style={{
                                    padding: '0.35rem 0.5rem',
                                    borderRadius: '6px',
                                    background: isLive ? 'color-mix(in oklab, var(--accent) 16%, transparent)' : 'transparent',
                                  }}
                                >
                                  <strong>{item.titleFallback || item.bhajanId}</strong>
                                  {isLive && <span className="badge badge-verified" style={{ marginLeft: '0.4rem' }}>● Live</span>}
                                  <div className="field-hint" style={{ margin: '0.1rem 0 0' }}>
                                    {item.singerLabel || 'Singer'}
                                    {item.customPitch ? ` · Key: ${item.customPitch}` : ''}
                                    {item.hasThirdSpeed ? ' · 3rd Speed' : ''}
                                  </div>
                                </li>
                              );
                            })
                          : session.slots.map((slot) => (
                              <li key={slot.slotId} style={{ padding: '0.25rem 0' }}>
                                <strong>{slot.bhajanTitle}</strong>{' '}
                                <span className="field-hint">
                                  ({slot.slotStatus}) · {slot.singerLabel}
                                  {slot.pitchRaw ? ` · ${formatDualPitchLabel(slot.pitchRaw)}` : ''}
                                </span>
                              </li>
                            ))}
                      </ol>
                    )}
                  </div>

                  {(shareAccess === 'comment' || canComment) && (
                    <div style={{ borderTop: '1px solid var(--border)', paddingTop: '0.75rem' }}>
                      <h3 style={{ margin: '0 0 0.4rem', fontSize: '0.95rem' }}>
                        Session Notes & Comments ({comments.length})
                      </h3>
                      {comments.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: '0.6rem' }}>
                          {comments.map((c) => (
                            <div
                              key={c.id}
                              style={{
                                padding: '0.45rem 0.65rem',
                                borderRadius: '6px',
                                border: '1px solid var(--border)',
                              }}
                            >
                              <div style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                                {c.authorLabel}
                              </div>
                              <div style={{ fontSize: '0.9rem', marginTop: '0.15rem' }}>{c.body}</div>
                            </div>
                          ))}
                        </div>
                      )}
                      {user && user.provider !== 'guest' ? (
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                          <input
                            type="text"
                            className="input-control"
                            placeholder="Leave feedback or suggestion on this session…"
                            maxLength={600}
                            value={sharedSessionView.commentDraft}
                            onChange={(e) =>
                              setSharedSessionView((prev) =>
                                prev ? { ...prev, commentDraft: e.target.value } : prev,
                              )
                            }
                          />
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            disabled={!sharedSessionView.commentDraft.trim() || sharedSessionView.submittingComment}
                            onClick={() => void handleSubmitSharedSessionComment()}
                          >
                            Post
                          </button>
                        </div>
                      ) : (
                        <p className="field-hint" style={{ margin: 0 }}>
                          Sign in to post a comment on this shared session.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      <AddToPlaylistDialog
        open={Boolean(addToPlaylistEntry)}
        entry={addToPlaylistEntry}
        playlists={savedSetlists}
        onClose={() => setAddToPlaylistEntry(null)}
        onToggleInPlaylist={handleToggleEntryInPlaylist}
        onCreateAndAdd={handleCreatePlaylistAndAdd}
      />

      <PlaylistDetailDialog
        open={Boolean(openPlaylist)}
        playlist={openPlaylist}
        catalogEntries={catalogIndex.entries}
        entryById={catalogEntryById}
        onClose={() => setOpenPlaylistId(null)}
        onRename={handleRenamePersonalPlaylist}
        onPlay={handlePlaySetlist}
        onProject={openSlideshowForSetlist}
        onShare={(pl) => void sharePlaylistItems(pl.title, pl.items)}
        onDelete={handleDeleteSetlist}
        onMoveItem={handleMoveSetlistItem}
        onRemoveItem={handleRemoveSetlistItem}
        onAddEntry={handleAddEntryToPlaylist}
      />

      <SlideshowOverlay
        open={Boolean(slideshowState?.open)}
        onClose={() => setSlideshowState(null)}
        deckTitle={slideshowState?.deckTitle ?? 'Slideshow'}
        items={slideshowState?.items ?? []}
        initialIndex={slideshowState?.initialIndex ?? 0}
        catalogEntries={catalogIndex.entries}
        bhajanCache={bhajanCache}
        ensureDetail={ensureBhajanDetailForSlideshow}
        preferredScript={
          slideshowState?.initialPreferredScript ??
          urlScriptOverride ??
          practicePrefs.preferredScript ??
          'auto'
        }
        showMeaningDefault={practicePrefs.showMeaning ?? true}
        preferredPitchVoice={practicePrefs.preferredPitchVoice ?? 'both'}
        isPlaying={slideshowState?.slidesOnly ? false : streamEffectivePlaying}
        playbackProgress={slideshowState?.slidesOnly ? undefined : streamPlaybackProgress}
        autoplayBlocked={slideshowState?.slidesOnly ? false : streamAutoplayBlocked}
        onTogglePlayPause={
          slideshowState?.slidesOnly
            ? undefined
            : () => {
                if (!streamSessionActiveRef.current) {
                  setStreamSessionActive(true);
                }
                streamViewRef.current?.togglePlayPause();
              }
        }
        onSeek={slideshowState?.slidesOnly ? undefined : (nextSec) => streamViewRef.current?.seekTo(nextSec)}
        onToggleMute={slideshowState?.slidesOnly ? undefined : () => streamViewRef.current?.toggleMute()}
        onPlaySlideEntry={
          slideshowState?.slidesOnly
            ? undefined
            : (entry) =>
                playEntryInStream(entry, {
                  openPlayer: false,
                  silent: projectorWindowActiveRef.current,
                })
        }
        projectorWindowActive={projectorWindowActive}
        onOpenProjectorWindow={handleOpenProjectorWindow}
        explicitNextEntry={userQueue[0] ?? null}
        onQueueNextEntry={(entry) => handlePlayNext(entry)}
        onClearQueuedNext={() => {
          if (userQueue[0]) {
            handleRemoveUserQueueItem(userQueue[0].id);
          }
        }}
        onProjectEntryNow={(entry) =>
          playEntryInStream(entry, {
            openPlayer: false,
            silent: projectorWindowActiveRef.current,
          })
        }
        followStream={Boolean(slideshowState?.followStream)}
        sessionMode={Boolean(slideshowState?.sessionMode)}
        impromptuMode={Boolean(slideshowState?.impromptuMode)}
        slidesOnly={Boolean(slideshowState?.slidesOnly)}
        alternates={slideshowState?.alternates}
        onActiveSlotChange={(slotId) => {
          if (slideshowState?.isLiveSession && slideshowState.centerId && slideshowState.sessionId) {
            void patchCenterSessionApi(slideshowState.centerId, slideshowState.sessionId, {
              action: 'set_live_slot',
              liveSlotId: slotId,
            }).catch(() => {
              // Live slot sync is best-effort for active curators
            });
          }
        }}
        onShareDeck={({ items, activeBhajanId, view }) => {
          const playback = activeBhajanId ? getSharePlaybackState(activeBhajanId) : null;
          const shareView: ShareViewState = {
            script: view.script,
            dualScript: view.dualScript,
            aspectRatio: view.aspectRatio,
            showMeaning: view.showMeaning,
            slideIndex: view.slideIndex,
            startSec: playback?.startSec ?? null,
            recordingId: playback?.recordingId ?? null,
          };
          const play = resolveSharePlayFlag({
            isPlaying: playback?.isPlaying ?? false,
            startSec: playback?.startSec,
          });
          if (items.length <= 1 && activeBhajanId && typeof window !== 'undefined') {
            const url = buildBhajanShareUrl(window.location.origin, {
              bhajanId: activeBhajanId,
              mode: 'projector',
              script: practicePrefs.preferredScript,
              play,
              view: shareView,
            });
            void shareUrlWithSystem(url, slideshowState?.deckTitle ?? 'Bhajan Projector');
            return;
          }
          void sharePlaylistItems(slideshowState?.deckTitle ?? 'Slideshow', items, 'projector', {
            view: shareView,
            play,
          });
        }}
        activeStreamEntry={activeStreamEntry}
        upcomingStreamEntries={getUpcomingPrefetchEntries({
          baseQueue: activeStreamQueue,
          baseIndex: safeStreamIdx,
          userQueue,
          activeEntryId: activeStreamEntry?.id ?? null,
          count: 3,
        })}
        streamPositionLabel={
          activeStreamQueue.length > 0
            ? `${tempPlaylist?.label ?? 'Stream Radio'} · ${safeStreamIdx + 1}/${activeStreamQueue.length}`
            : null
        }
        onPrevTrack={() => handleAdvanceStream(-1)}
        onNextTrack={() => handleAdvanceStream(1)}
        activeStreamRecordingId={activeStreamRecPick.recording?.id ?? null}
        streamMediaMode={streamMediaMode}
        sketchPool={sketchPool}
        initialDualScript={slideshowState?.initialDualScript}
        initialAspectRatio={slideshowState?.initialAspectRatio}
        initialShowMeaning={slideshowState?.initialShowMeaning}
        initialThemeId={slideshowState?.initialThemeId ?? null}
        initialTemplateId={slideshowState?.initialTemplateId ?? null}
        initialOccasionPackId={slideshowState?.initialOccasionPackId ?? null}
        onSelectRecording={
          slideshowState?.slidesOnly
            ? undefined
            : (bhajanId, recordingId) => {
                setSelectedStreamRecording({ bhajanId, recordingId });
                if (bhajanId !== activeStreamEntry?.id) {
                  const target = catalogIndex.entries.find((e) => e.id === bhajanId);
                  if (target) playEntryInStream(target, { openPlayer: false });
                }
              }
        }
      />

      <MakeSlidesModal
        open={makeSlidesOpen}
        onClose={() => {
          setMakeSlidesOpen(false);
          setMakeSlidesInitialBhajanId(null);
        }}
        user={user}
        onRequestAuth={() => {
          setMakeSlidesOpen(false);
          setAuthOpen(true);
        }}
        catalogEntries={catalogIndex.entries}
        bhajanCache={bhajanCache}
        ensureDetail={fetchAndCacheBhajanDetail}
        sketchPool={sketchPool}
        initialBhajanId={makeSlidesInitialBhajanId}
        defaultThemeId={
          practicePrefs.theme && practicePrefs.theme !== 'system'
            ? practicePrefs.theme
            : DEFAULT_GUEST_THEME_ID
        }
        defaultScript={practicePrefs.preferredScript ?? 'roman'}
        onLaunchSlideshow={(deckTitle, deckItems, opts) => {
          streamViewRef.current?.pause();
          setMakeSlidesOpen(false);
          setSlideshowState({
            open: true,
            deckTitle,
            items: deckItems,
            initialIndex: 0,
            initialThemeId: opts.themeId,
            initialTemplateId: opts.templateId ?? null,
            initialOccasionPackId: opts.occasionPackId ?? null,
            initialDualScript: opts.dualScript,
            initialAspectRatio: opts.aspectRatio,
            initialShowMeaning: opts.showMeaning,
            initialPreferredScript: opts.preferredScript,
            slidesOnly: true,
          });
        }}
      />
    </>
  );
}
