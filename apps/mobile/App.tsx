import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  AppState,
  Image,
  InteractionManager,
  Linking,
  Modal,
  NativeModules,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import * as Haptics from 'expo-haptics';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { onAuthStateChanged } from 'firebase/auth';
import { AccountModal } from './src/components/AccountModal';
import { BhajamiSplashOverlay } from './src/components/BhajamiSplashOverlay';
import { CentersModal, type MobileCentersDeepLink } from './src/components/CentersModal';
import { DevotionalButton } from './src/components/DevotionalButton';
import { DevotionalSlider } from './src/components/DevotionalSlider';
import { GlassSurface } from './src/components/GlassSurface';
import { RecordingVersionsModal } from './src/components/RecordingVersionsModal';
import { RadioWaveIcon } from './src/components/RadioWaveIcon';
import { SkeletonBox, SkeletonLyricsBlock } from './src/components/SkeletonShimmer';
import { SlideshowModal } from './src/components/SlideshowModal';
import { SketchBackdrop } from './src/components/SketchBackdrop';
import { SuggestLyricsModal } from './src/components/SuggestLyricsModal';
import { ThemePickerModal } from './src/components/ThemePickerModal';
import {
  advancePlaybackQueue,
  appendToUserQueue,
  buildBhajanShareUrl,
  buildInlinePlaylistShareUrl,
  buildSharedPlaylistUrl,
  buildStreamQueue,
  addBhajanToSetlist,
  buildSetlistItemFromEntry,
  buildTemporaryPlaylistQueue,
  clampLyricsFontSize,
  computeSameRagaEntries,
  computeSimilarBhajans,
  createBhajanSearchIndex,
  createPersonalPlaylist,
  createRandomShuffleSeed,
  DEFAULT_GUEST_THEME_ID,
  DEFAULT_MOBILE_LYRICS_FONT_SIZE,
  extractFirstName,
  filterAuthenticLyricsSets,
  formatDevotionalGreeting,
  formatLyricsSetLabel,
  formatSearchMatchBadge,
  generateSetlistId,
  getPreferredScriptFallbackNotice,
  getUpcomingPrefetchEntries,
  getUserInitials,
  groupRecommendationsByRaga,
  insertPlayNext,
  MAX_LYRICS_FONT_SIZE,
  mergeRecentlyPlayedIds,
  mergeUserPreferencesOnSignIn,
  MIN_LYRICS_FONT_SIZE,
  normalizeRagaKey,
  pickPreferredLyricsSetIndex,
  pickRandomSketchId,
  pickStreamRecording,
  recordFavoriteDelta,
  recordRecentlyPlayed,
  removeBhajanFromSetlist,
  removeFromUserQueue,
  renamePersonalPlaylist,
  reorderSetlistItems,
  resolveBhajanLyricsSets,
  resolveDevotionalTheme,
  resolveLikedSet,
  resolveRecentlyPlayedEntries,
  sanitizeSyncedUserPreferences,
  searchBhajanIndexEntries,
  STREAM_BEAT_OPTIONS,
  STREAM_LANGUAGE_OPTIONS,
  STREAM_TEMPO_OPTIONS,
  toggleBhajanInSetlist,
  withHexAlpha,
  type Bhajan,
  type BhajanIndexEntry,
  type BhajanRecommendation,
  type CatalogIndexPayload,
  type LyricsScriptKind,
  type PreferredScriptPreference,
  type ProjectorAspectRatio,
  type SetlistItem,
  type StreamLanguageFilter,
  type StreamMediaMode,
  type StreamModeKind,
  type SyncedUserPreferences,
  type ThemePreference,
  type UserSetlist,
} from '@bhajami/shared';
import {
  MobileYouTubePlayer,
  type MobileYouTubePlayerHandle,
} from './src/components/MobileYouTubePlayer';
import { AppFeedbackModal } from './src/components/AppFeedbackModal';
import { MobileErrorBoundary } from './src/components/MobileErrorBoundary';
import {
  MobileAddToPlaylistModal,
  MobileMyPlaylistsShelf,
  MobilePlaylistDetailModal,
} from './src/components/MobilePlaylistModals';
import {
  createSingleActiveAudioController,
  type AudioTrackMetadata,
  type SingleActiveAudioController,
} from './src/lib/audio-controller';
import { parseMobileDeepLink, type MobileDeepLinkTarget } from './src/lib/deep-links';
import { getMobileAppVersion } from './src/lib/mobile-integrity';
import {
  DEFAULT_CDN_BASE_URL,
  DEFAULT_FIREBASE_PROJECT_ID,
  fetchCloudBhajanDetail,
  fetchCloudCatalogIndex,
  fetchCloudDevaPack,
  getBundledCatalogIndex,
} from './src/lib/cloud-catalog';
import {
  trackMobileLyricsScriptSelected,
  trackMobileScreenView,
} from './src/lib/mobile-analytics';
import {
  capBhajanRecordLru,
  evictCachedBhajanDetails,
  loadCachedBhajanDetails,
  loadCachedCatalogIndex,
  loadCachedDevaPack,
  loadPendingFavoriteOps,
  loadStoredLikedIds,
  loadStoredLyricsFontSize,
  loadStoredMediaMode,
  loadStoredPracticePrefs,
  loadStoredRecentlyPlayedIds,
  loadStoredThemePreference,
  recordMobileActivityEvent,
  saveCachedBhajanDetail,
  saveCachedCatalogIndex,
  saveCachedDevaPack,
  savePendingFavoriteOps,
  saveStoredLikedIds,
  saveStoredLyricsFontSize,
  saveStoredMediaMode,
  saveStoredPracticePrefs,
  saveStoredRecentlyPlayedIds,
  saveStoredThemePreference,
} from './src/lib/mobile-storage';
import {
  consumeMobileGoogleRedirect,
  getMobileFirebaseAuth,
  isMobileFirebaseConfigured,
  mapFirebaseUserToMobileSession,
  syncLoadMobileUserProfile,
  syncSaveMobileUserProfile,
  type MobileSessionUser,
} from './src/lib/mobile-firebase';
import {
  loadMobileSetlists,
  syncDeleteMobileSetlist,
  syncLoadMobileSetlists,
  syncSaveMobileSetlist,
} from './src/lib/mobile-setlists';
import {
  createMobileSharedPlaylist,
  fetchMobileSharedPlaylist,
  patchMobileCenterSession,
} from './src/lib/mobile-centers';
import {
  resolveDefaultApiBase,
  resolveMiniDockLayout,
  resolvePlaybackAction,
} from './src/lib/search-and-playback';
import { BRAND_ICON_ASSETS } from './src/lib/theme-sketch-assets';

type AppTab = 'home' | 'stream' | 'liked';
type MobileNowPlayingTab = 'lyrics' | 'up_next' | 'same_raga';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

const MOBILE_INTENT_LANGUAGES: ReadonlyArray<{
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

const DEFAULT_API_BASE = resolveDefaultApiBase({
  envBaseUrl: process.env.EXPO_PUBLIC_API_BASE_URL,
  webHostname:
    typeof globalThis !== 'undefined' && 'location' in globalThis
      ? (globalThis as { location?: { hostname?: string } }).location?.hostname
      : undefined,
  bundleScriptUrl:
    typeof NativeModules?.SourceCode?.scriptURL === 'string'
      ? NativeModules.SourceCode.scriptURL
      : undefined,
  platformOs: Platform.OS,
  isDev: typeof __DEV__ !== 'undefined' ? __DEV__ : false,
});
const MIN_LIKES_FOR_YOU = 3;

void SplashScreen.preventAutoHideAsync().catch(() => {});

function formatClockMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

const ABOUT_US_TEXT =
  "Sairam dear fellow traveller !! By Swami's pure grace, a few devotees drew inspiration from many bhajan sources and come up with a simpler way to search, listen to and present bhajans for individual learning and a group setting. There is no association with any specific Sai organization at home or overseas - as we want all devotees to get a wonderful experience with bhajans. This is by Sai devotees for all Sai devotees as an offering to our dear Swami. Please use Contact Us to give any suggestions or feedback !  Sairam !!";
const PUBLIC_CONTACT_MAILTO = 'mailto:admin@bhajamisai.app';
const PRIVACY_POLICY_URL = 'https://bhajamisai.app/privacy';
const TERMS_OF_SERVICE_URL = 'https://bhajamisai.app/terms';

function AppShell() {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isPhoneLandscape = windowWidth > windowHeight && windowHeight <= 520;
  const systemSchemeRaw = useColorScheme();
  const systemScheme: 'light' | 'dark' = systemSchemeRaw === 'dark' ? 'dark' : 'light';
  const [themePreference, setThemePreference] = useState<ThemePreference>(DEFAULT_GUEST_THEME_ID);
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [brandMenuOpen, setBrandMenuOpen] = useState(false);
  const [aboutModalOpen, setAboutModalOpen] = useState(false);
  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [centersModalOpen, setCentersModalOpen] = useState(false);
  const [centersDeepLink, setCentersDeepLink] = useState<MobileCentersDeepLink | null>(null);
  const [pendingDeepLink, setPendingDeepLink] = useState<MobileDeepLinkTarget | null>(null);
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null);
  const [shareStartPosition, setShareStartPosition] = useState<{
    bhajanId: string;
    sec: number;
  } | null>(null);
  const shareStartPositionRef = useRef(shareStartPosition);
  shareStartPositionRef.current = shareStartPosition;
  const [suggestLyricsBhajan, setSuggestLyricsBhajan] = useState<Bhajan | null>(null);
  const [suggestModalOpen, setSuggestModalOpen] = useState(false);
  const [suggestModalInitialMode, setSuggestModalInitialMode] =
    useState<'lyric_correction' | 'alternate_lyrics' | 'metadata_addition' | 'new_bhajan'>(
      'lyric_correction',
    );
  const [suggestModalInitialScript, setSuggestModalInitialScript] =
    useState<LyricsScriptKind | null>(null);
  const [suggestModalPrefillTitle, setSuggestModalPrefillTitle] = useState('');
  const [authUser, setAuthUser] = useState<MobileSessionUser | null>(null);
  const [syncStatus, setSyncStatus] = useState<'device' | 'syncing' | 'synced'>('device');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [practicePrefs, setPracticePrefs] = useState<SyncedUserPreferences>({});
  const [savedSetlists, setSavedSetlists] = useState<UserSetlist[]>([]);
  const [loadingSetlists, setLoadingSetlists] = useState(false);
  const [editingSetlistId, setEditingSetlistId] = useState<string | null>(null);
  const [addToPlaylistEntry, setAddToPlaylistEntry] = useState<BhajanIndexEntry | null>(null);
  const [openPlaylistId, setOpenPlaylistId] = useState<string | null>(null);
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
    initialDualScript?: boolean;
    initialAspectRatio?: ProjectorAspectRatio;
    initialShowMeaning?: boolean;
  } | null>(null);
  const loadedSetlistUidRef = useRef<string | null>(null);
  const firebaseConfigured = isMobileFirebaseConfigured();
  const resolvedTheme = useMemo(
    () => resolveDevotionalTheme(themePreference, systemScheme),
    [themePreference, systemScheme],
  );
  const theme = useMemo(
    () => ({ ...resolvedTheme, mode: resolvedTheme.scheme }),
    [resolvedTheme],
  );
  const miniCtrlBtnStyle = useMemo(
    () => ({
      backgroundColor: withHexAlpha(theme.accent, resolvedTheme.scheme === 'dark' ? 0.24 : 0.14),
      borderColor: withHexAlpha(theme.accent, resolvedTheme.scheme === 'dark' ? 0.56 : 0.42),
    }),
    [resolvedTheme.scheme, theme.accent],
  );
  const miniCloseBtnStyle = useMemo(
    () => ({
      backgroundColor: withHexAlpha(theme.danger, resolvedTheme.scheme === 'dark' ? 0.22 : 0.11),
      borderColor: withHexAlpha(theme.danger, resolvedTheme.scheme === 'dark' ? 0.55 : 0.36),
    }),
    [resolvedTheme.scheme, theme.danger],
  );
  const miniLikedBtnStyle = useMemo(
    () => ({
      backgroundColor: withHexAlpha(theme.accent, resolvedTheme.scheme === 'dark' ? 0.32 : 0.2),
      borderColor: theme.accent,
    }),
    [resolvedTheme.scheme, theme.accent],
  );
  const activeSketchId = useMemo(() => {
    let previousId: string | null = null;
    if (Platform.OS === 'web' && typeof sessionStorage !== 'undefined') {
      try {
        previousId = sessionStorage.getItem('bhajami-last-sketch');
      } catch {
        previousId = null;
      }
    }
    const picked = pickRandomSketchId(previousId);
    if (Platform.OS === 'web' && typeof sessionStorage !== 'undefined') {
      try {
        sessionStorage.setItem('bhajami-last-sketch', picked);
      } catch {
        // Ignore storage write restriction.
      }
    }
    return picked;
  }, []);

  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const apiBaseUrl = DEFAULT_API_BASE;
  const publicShareBaseUrl = (
    process.env.EXPO_PUBLIC_PUBLIC_WEB_URL || apiBaseUrl
  ).replace(/\/+$/, '');
  const [showSplashOverlay, setShowSplashOverlay] = useState(true);
  const [bootHydrated, setBootHydrated] = useState(false);
  const [bootProgress, setBootProgress] = useState(0.2);

  // Two-tier cloud index + lazy detail cache (80-item RAM LRU + FileSystem)
  const [catalogIndex, setCatalogIndex] = useState<CatalogIndexPayload>(() => ({
    generatedAt: '',
    version: 0,
    stats: {
      totalBhajans: 0,
      verifiedCount: 0,
      verifiedSaiRhythmsCount: 0,
      inferredCount: 0,
      missingLyricsCount: 0,
      totalRecordings: 0,
      totalLocalRecordings: 0,
      withAudioCount: 0,
      bhajanDownloaderCount: 0,
      raviMp3Count: 0,
    },
    entries: [],
  }));
  const catalogIndexRef = useRef(catalogIndex);
  catalogIndexRef.current = catalogIndex;
  const [syncingIndex, setSyncingIndex] = useState(false);
  const [bhajanCache, setBhajanCache] = useState<Record<string, Bhajan>>({});
  const devaPackVersionRef = useRef<number>(0);

  // Home state
  const [homeQuery, setHomeQuery] = useState('');
  const deferredHomeQuery = useDeferredValue(homeQuery);
  const [homeSearchLimit, setHomeSearchLimit] = useState(8);

  useEffect(() => {
    setHomeSearchLimit(8);
  }, [homeQuery]);

  // Pre-warm Indic phonetic search index after initial interactions so boot pays 0ms
  useEffect(() => {
    if (catalogIndex.entries.length === 0) return;
    if (typeof InteractionManager?.runAfterInteractions === 'function') {
      const task = InteractionManager.runAfterInteractions(() => {
        createBhajanSearchIndex(catalogIndex.entries);
      });
      return () => task.cancel();
    }
    const timer = setTimeout(() => {
      createBhajanSearchIndex(catalogIndex.entries);
    }, 150);
    return () => clearTimeout(timer);
  }, [catalogIndex.entries]);

  // Stream, Favorites, & Sticky Audio/Video state
  const isSignedInAccount = Boolean(authUser?.uid);
  const [likedIds, setLikedIds] = useState<string[]>([]);
  const [likedRagaFilter, setLikedRagaFilter] = useState('');
  const [streamSessionActive, setStreamSessionActive] = useState(false);
  const [streamMediaMode, setStreamMediaMode] = useState<StreamMediaMode>('audio');
  const [streamAutoPlay, setStreamAutoPlay] = useState(true);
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
  const [homeDiscoverSeed, setHomeDiscoverSeed] = useState(() => createRandomShuffleSeed());
  const [streamSeed, setStreamSeed] = useState(() => createRandomShuffleSeed());
  const [nowPlayingTab, setNowPlayingTab] = useState<MobileNowPlayingTab>('lyrics');
  const [pinnedStreamEntry, setPinnedStreamEntry] = useState<BhajanIndexEntry | null>(null);
  const [tempPlaylist, setTempPlaylist] = useState<{
    label: string;
    entries: BhajanIndexEntry[];
    shuffleSeed: number;
  } | null>(null);
  const [streamIdx, setStreamIdx] = useState(0);
  const [userQueue, setUserQueue] = useState<BhajanIndexEntry[]>([]);
  const [activeUserEntry, setActiveUserEntry] = useState<BhajanIndexEntry | null>(null);
  const [recentlyPlayedIds, setRecentlyPlayedIds] = useState<string[]>([]);
  const [queueNotice, setQueueNotice] = useState<string | null>(null);
  const prefetchingIdsRef = useRef<Set<string>>(new Set());
  const queueNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [streamLoadingDetail, setStreamLoadingDetail] = useState(false);
  const [streamDetailFailed, setStreamDetailFailed] = useState(false);
  const [showStreamLyrics, setShowStreamLyrics] = useState(false);
  const [streamMoreOpen, setStreamMoreOpen] = useState(false);
  const [selectedStreamRecording, setSelectedStreamRecording] = useState<{
    bhajanId: string;
    recordingId: string;
  } | null>(null);
  const [versionsModalOpen, setVersionsModalOpen] = useState(false);
  const [showMiniLyrics, setShowMiniLyrics] = useState(false);
  const [miniLyricsSetIdx, setMiniLyricsSetIdx] = useState(0);
  const miniLyricsScrollRef = useRef<ScrollView>(null);
  const [streamYtPlaying, setStreamYtPlaying] = useState(false);
  const [ytMiniExpanded, setYtMiniExpanded] = useState(false);
  const [pendingYtPlay, setPendingYtPlay] = useState(false);
  const ytStreamRef = useRef<MobileYouTubePlayerHandle>(null);

  // Direct MP3 playback via serialized SingleActiveAudioController (prevents overlapping async loads)
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [audioPositionMs, setAudioPositionMs] = useState(0);
  const [audioDurationMs, setAudioDurationMs] = useState(0);
  const [lyricsFontSize, setLyricsFontSize] = useState(DEFAULT_MOBILE_LYRICS_FONT_SIZE);
  const authUserRef = useRef<MobileSessionUser | null>(null);
  authUserRef.current = authUser;
  const practicePrefsRef = useRef<SyncedUserPreferences>(practicePrefs);
  practicePrefsRef.current = practicePrefs;
  const likedIdsRef = useRef<string[]>(likedIds);
  likedIdsRef.current = likedIds;
  const themePrefRef = useRef<ThemePreference>(themePreference);
  themePrefRef.current = themePreference;
  const lyricsFontSizeRef = useRef<number>(lyricsFontSize);
  lyricsFontSizeRef.current = lyricsFontSize;
  const recentlyPlayedIdsRef = useRef<string[]>(recentlyPlayedIds);
  recentlyPlayedIdsRef.current = recentlyPlayedIds;
  const recentDirtyRef = useRef(false);
  const lastProfilePullAtRef = useRef(0);
  const streamIsMinimizedRef = useRef(false);
  const streamSessionActiveRef = useRef(false);
  const activeStreamEntryRef = useRef<BhajanIndexEntry | null>(null);
  const effectiveStreamPlayingRef = useRef(false);
  const toggleStreamPlayPauseRef = useRef<() => void>(() => {});
  const miniDockFlashAnim = useRef(new Animated.Value(0)).current;
  const miniDockFlashOpacity = useMemo(
    () =>
      miniDockFlashAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0, 0.2],
      }),
    [miniDockFlashAnim],
  );
  const [miniDockFlashing, setMiniDockFlashing] = useState(false);
  const triggerMiniDockFlash = useCallback(() => {
    setMiniDockFlashing(true);
    miniDockFlashAnim.stopAnimation();
    miniDockFlashAnim.setValue(0);
    Animated.sequence([
      Animated.timing(miniDockFlashAnim, { toValue: 1, duration: 180, useNativeDriver: false }),
      Animated.timing(miniDockFlashAnim, { toValue: 0.2, duration: 170, useNativeDriver: false }),
      Animated.timing(miniDockFlashAnim, { toValue: 1, duration: 200, useNativeDriver: false }),
      Animated.timing(miniDockFlashAnim, { toValue: 0, duration: 480, useNativeDriver: false }),
    ]).start(({ finished }) => {
      if (finished) {
        setMiniDockFlashing(false);
      }
    });
  }, [miniDockFlashAnim]);
  const userDocExistsRef = useRef(false);
  const syncDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const streamAutoPlayRef = useRef(streamAutoPlay);
  streamAutoPlayRef.current = streamAutoPlay;
  const audioControllerRef = useRef<SingleActiveAudioController | null>(null);
  if (!audioControllerRef.current) {
    audioControllerRef.current = createSingleActiveAudioController(
      async (uri, onStatus, metadata) => {
        await setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
          shouldPlayInBackground: true,
          interruptionMode: 'doNotMix',
          interruptionModeAndroid: 'doNotMix',
          shouldRouteThroughEarpiece: false,
        }).catch(() => {});

        const player = createAudioPlayer({ uri }, { updateInterval: 500 });
        const sub = player.addListener('playbackStatusUpdate', (status) => {
          onStatus({
            isLoaded: Boolean(status.isLoaded),
            isPlaying: Boolean(status.playing),
            didJustFinish: Boolean(status.didJustFinish),
            positionMillis: Math.max(0, Math.round((status.currentTime || 0) * 1000)),
            durationMillis: Math.max(0, Math.round((status.duration || 0) * 1000)),
          });
        });

        return {
          playAsync: async () => {
            player.play();
            if (metadata?.title && typeof player.setActiveForLockScreen === 'function') {
              try {
                player.setActiveForLockScreen(true, {
                  title: metadata.title,
                  artist: metadata.artist || 'bhaJamISai',
                  ...(metadata.albumTitle ? { albumTitle: metadata.albumTitle } : {}),
                });
              } catch {
                // Non-fatal lock-screen metadata failure
              }
            }
          },
          pauseAsync: async () => {
            player.pause();
          },
          stopAsync: async () => {
            player.pause();
            await player.seekTo(0).catch(() => {});
          },
          setPositionAsync: async (millis: number) => {
            await player.seekTo(Math.max(0, millis) / 1000);
          },
          unloadAsync: async () => {
            sub.remove();
            try {
              player.clearLockScreenControls?.();
            } catch {
              // ignore
            }
            try {
              player.pause();
            } catch {
              // ignore
            }
            try {
              player.remove();
            } catch {
              // ignore
            }
          },
        };
      },
      {
        onPlayingChange: setIsAudioPlaying,
        onLoadingChange: setIsLoadingAudio,
        onProgressChange: (pos, dur) => {
          setAudioPositionMs(pos);
          setAudioDurationMs(dur);
        },
      },
    );
  }

  const handleSeekAudioMs = useCallback((nextMs: number) => {
    setAudioPositionMs(nextMs);
    void audioControllerRef.current?.seekTo(nextMs);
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
      const activeUser = authUserRef.current;
      if (!activeUser?.uid) return;
      setSyncStatus('syncing');
      const result = await syncSaveMobileUserProfile({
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
        setSyncStatus('synced');
        setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      } else {
        setSyncStatus('device');
      }
    },
    [],
  );

  const scheduleCloudSync = useCallback(() => {
    if (!authUserRef.current?.uid) return;
    if (syncDebounceTimerRef.current) {
      clearTimeout(syncDebounceTimerRef.current);
    }
    setSyncStatus('syncing');
    syncDebounceTimerRef.current = setTimeout(() => {
      void flushCloudSync();
    }, 1000);
  }, [flushCloudSync]);

  const pullLatestMobileCloudProfile = useCallback(async (force = false) => {
    const activeUser = authUserRef.current;
    if (!activeUser?.uid) return;
    if (recentDirtyRef.current || syncDebounceTimerRef.current) {
      await flushCloudSync();
    }
    const nowMs = Date.now();
    if (!force && nowMs - lastProfilePullAtRef.current < 20000) return;
    lastProfilePullAtRef.current = nowMs;

    const profile = await syncLoadMobileUserProfile(activeUser.uid);
    if (authUserRef.current?.uid !== activeUser.uid) return;
    userDocExistsRef.current = profile.docExists;
    setLikedIds(profile.favorites);
    likedIdsRef.current = profile.favorites;

    const localRecent = await loadStoredRecentlyPlayedIds(activeUser.uid);
    const mergedRecent = mergeRecentlyPlayedIds({
      remote: profile.remoteRecentlyPlayed,
      local: localRecent,
      hasRemoteField: profile.hasRemoteRecentlyPlayed,
      localDirty: recentDirtyRef.current,
    });
    setRecentlyPlayedIds(mergedRecent);
    recentlyPlayedIdsRef.current = mergedRecent;
    await saveStoredRecentlyPlayedIds(mergedRecent, activeUser.uid);

    const guestPrefs = sanitizeSyncedUserPreferences({
      ...practicePrefsRef.current,
      theme: themePrefRef.current,
      fontSize: lyricsFontSizeRef.current,
    });
    const mergedPrefs = mergeUserPreferencesOnSignIn({
      remoteDocExists: profile.docExists,
      remotePrefs: profile.remotePrefs,
      guestPrefs,
    });
    setPracticePrefs(mergedPrefs.resolved);
    practicePrefsRef.current = mergedPrefs.resolved;
    await saveStoredPracticePrefs(mergedPrefs.resolved);
    if (mergedPrefs.resolved.theme) {
      setThemePreference(mergedPrefs.resolved.theme);
      themePrefRef.current = mergedPrefs.resolved.theme;
      await saveStoredThemePreference(mergedPrefs.resolved.theme);
    }
    setSyncStatus('synced');
    setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  }, [flushCloudSync]);

  const handleLyricsFontSizeChange = useCallback(
    (nextSize: number) => {
      const clamped = clampLyricsFontSize(nextSize, DEFAULT_MOBILE_LYRICS_FONT_SIZE);
      setLyricsFontSize(clamped);
      lyricsFontSizeRef.current = clamped;
      void saveStoredLyricsFontSize(clamped);
      setPracticePrefs((prev) => {
        const next = sanitizeSyncedUserPreferences({ ...prev, fontSize: clamped });
        practicePrefsRef.current = next;
        void saveStoredPracticePrefs(next);
        return next;
      });
      scheduleCloudSync();
    },
    [scheduleCloudSync],
  );

  const unloadAudio = useCallback(async () => {
    await audioControllerRef.current?.stopAndUnload();
  }, []);

  useEffect(() => {
    const controller = audioControllerRef.current;
    return () => {
      void controller?.dispose();
    };
  }, []);

  useEffect(() => {
    if (activeTab === 'stream') {
      setStreamSessionActive(true);
    }
  }, [activeTab]);

  const refreshCloudCatalog = useCallback(async (seedCachedIndex?: CatalogIndexPayload | null) => {
    setSyncingIndex(true);
    try {
      const cachedCandidate = seedCachedIndex ?? catalogIndexRef.current;
      const result = await fetchCloudCatalogIndex({
        projectId: DEFAULT_FIREBASE_PROJECT_ID,
        cdnBaseUrl: DEFAULT_CDN_BASE_URL,
        apiBaseUrl,
        cachedIndex: cachedCandidate && cachedCandidate.entries.length > 0 ? cachedCandidate : null,
      });
      if ((result.source === 'cdn' || result.source === 'cloud') && result.payload.entries.length > 0) {
        setOfflineNotice(null);
        setCatalogIndex(result.payload);
        catalogIndexRef.current = result.payload;
        const changedIds = result.changedBhajanIds ?? [];
        if (changedIds.length > 0) {
          const evictSet = new Set(changedIds);
          setBhajanCache((prev) => {
            const next = { ...prev };
            for (const id of evictSet) delete next[id];
            return next;
          });
          await evictCachedBhajanDetails(changedIds, result.payload.version);
        }
        await saveCachedCatalogIndex(result.payload);
      } else if (
        result.source === 'bundled' &&
        catalogIndexRef.current.entries.length === 0 &&
        result.payload.entries.length > 0
      ) {
        setCatalogIndex(result.payload);
        catalogIndexRef.current = result.payload;
        setOfflineNotice('Offline mode — showing bundled bhajan lyrics.');
      } else if (result.source === 'bundled') {
        setOfflineNotice('Offline mode — showing cached bhajans.');
      } else {
        setOfflineNotice(null);
      }
      void recordMobileActivityEvent('boot', {
        indexVersion: result.payload.version,
        indexSource: result.source,
        appVersion: getMobileAppVersion(),
      });
    } finally {
      setSyncingIndex(false);
    }
  }, [apiBaseUrl]);

  // Lazily warm Tier-A2 Devanagari pack when non-Roman script is active
  useEffect(() => {
    const script = practicePrefs.preferredScript;
    const version = catalogIndex.version;
    if (!version || !script || script === 'roman' || script === 'auto') return;
    if (devaPackVersionRef.current === version) return;
    devaPackVersionRef.current = version;
    void (async () => {
      const cachedPack = await loadCachedDevaPack(version);
      if (cachedPack) return;
      const fetched = await fetchCloudDevaPack({
        version,
        cdnBaseUrl: DEFAULT_CDN_BASE_URL,
        apiBaseUrl,
      });
      if (fetched) {
        await saveCachedDevaPack(fetched);
      }
    })();
  }, [apiBaseUrl, catalogIndex.version, practicePrefs.preferredScript]);

  // Privacy-safe GA4 & daily activity log hooks (zero PII)
  const prevTrackedScriptRef = useRef<string | null>(null);
  useEffect(() => {
    void trackMobileScreenView(activeTab);
    void recordMobileActivityEvent('nav', { view: activeTab });
  }, [activeTab]);

  useEffect(() => {
    if (!bootHydrated) return;
    const script = practicePrefs.preferredScript || 'roman';
    const isInitial = prevTrackedScriptRef.current === null;
    if (!isInitial && prevTrackedScriptRef.current === script) return;
    prevTrackedScriptRef.current = script;
    void trackMobileLyricsScriptSelected({
      script,
      source: isInitial ? 'session_init' : 'user_switch',
    });
    void recordMobileActivityEvent('script', { script });
  }, [bootHydrated, practicePrefs.preferredScript]);

  // Boot AsyncStorage preferences + cloud catalog index
  useEffect(() => {
    let cancelled = false;
    void SplashScreen.hideAsync().catch(() => {});
    const fallbackTimer = setTimeout(() => {
      if (!cancelled) {
        setBootProgress(1);
        setBootHydrated(true);
      }
    }, 4500);

    void (async () => {
      try {
        setBootProgress(0.38);
        const [
          _storedLikes,
          _storedRecent,
          storedThemePref,
          storedLyricsSize,
          storedPracticePrefs,
          storedMediaMode,
          cachedIndex,
        ] = await Promise.all([
          Promise.resolve([] as string[]),
          Promise.resolve([] as string[]),
          loadStoredThemePreference(),
          loadStoredLyricsFontSize(),
          loadStoredPracticePrefs(),
          loadStoredMediaMode(),
          loadCachedCatalogIndex(),
        ]);
        if (cancelled) return;
        if (storedThemePref) setThemePreference(storedThemePref);
        if (storedLyricsSize) setLyricsFontSize(storedLyricsSize);
        if (Object.keys(storedPracticePrefs).length > 0) {
          setPracticePrefs(storedPracticePrefs);
          practicePrefsRef.current = storedPracticePrefs;
        }
        if (storedMediaMode) setStreamMediaMode(storedMediaMode);

        let effectiveIndex = catalogIndexRef.current;
        if (cachedIndex && cachedIndex.version > 0 && cachedIndex.entries.length > 0) {
          setCatalogIndex(cachedIndex);
          catalogIndexRef.current = cachedIndex;
          effectiveIndex = cachedIndex;
        } else if (effectiveIndex.entries.length === 0) {
          const bundled = getBundledCatalogIndex();
          setCatalogIndex(bundled);
          catalogIndexRef.current = bundled;
          effectiveIndex = bundled;
        }
        const persistedDetails = await loadCachedBhajanDetails(effectiveIndex.version);
        if (!cancelled && Object.keys(persistedDetails).length > 0) {
          setBhajanCache(persistedDetails);
        }

        setBootProgress(0.75);
        await refreshCloudCatalog(effectiveIndex);
        if (!cancelled) {
          setBootProgress(1);
          setBootHydrated(true);
        }
      } catch {
        if (!cancelled) {
          setBootProgress(1);
          setBootHydrated(true);
        }
      } finally {
        clearTimeout(fallbackTimer);
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(fallbackTimer);
    };
  }, [refreshCloudCatalog]);

  // Listen to Firebase Auth state & consume Web OAuth redirects cleanly
  useEffect(() => {
    const auth = getMobileFirebaseAuth();
    if (!auth) return;
    let cancelled = false;
    void consumeMobileGoogleRedirect();
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      if (cancelled) return;
      if (fbUser && !fbUser.isAnonymous) {
        setAuthUser(mapFirebaseUserToMobileSession(fbUser));
      } else {
        setAuthUser(null);
      }
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  // Hydrate cloud profile, favorites & synced practice prefs on sign-in; revert cleanly on sign-out
  useEffect(() => {
    let cancelled = false;
    const activeUid = authUser?.uid;
    if (!activeUid) {
      userDocExistsRef.current = false;
      recentDirtyRef.current = false;
      setSyncStatus('device');
      setLastSyncedAt(null);
      setLikedIds([]);
      likedIdsRef.current = [];
      setRecentlyPlayedIds([]);
      recentlyPlayedIdsRef.current = [];
      return;
    }

    setSyncStatus('syncing');
    void (async () => {
      const profile = await syncLoadMobileUserProfile(activeUid);
      if (cancelled) return;
      userDocExistsRef.current = profile.docExists;
      lastProfilePullAtRef.current = Date.now();
      setLikedIds(profile.favorites);
      likedIdsRef.current = profile.favorites;

      const localRecent = await loadStoredRecentlyPlayedIds(activeUid);
      if (cancelled) return;
      const mergedRecent = mergeRecentlyPlayedIds({
        remote: profile.remoteRecentlyPlayed,
        local: localRecent,
        hasRemoteField: profile.hasRemoteRecentlyPlayed,
        localDirty: recentDirtyRef.current,
      });
      setRecentlyPlayedIds(mergedRecent);
      recentlyPlayedIdsRef.current = mergedRecent;
      await saveStoredRecentlyPlayedIds(mergedRecent, activeUid);
      const shouldPushInitialRecent =
        !profile.hasRemoteRecentlyPlayed && mergedRecent.length > 0;

      const guestPrefs = sanitizeSyncedUserPreferences({
        ...practicePrefsRef.current,
        theme: themePrefRef.current,
        fontSize: lyricsFontSizeRef.current,
      });
      const mergedPrefs = mergeUserPreferencesOnSignIn({
        remoteDocExists: profile.docExists,
        remotePrefs: profile.remotePrefs,
        guestPrefs,
      });
      setPracticePrefs(mergedPrefs.resolved);
      practicePrefsRef.current = mergedPrefs.resolved;
      await saveStoredPracticePrefs(mergedPrefs.resolved);

      if (mergedPrefs.resolved.theme) {
        setThemePreference(mergedPrefs.resolved.theme);
        themePrefRef.current = mergedPrefs.resolved.theme;
        await saveStoredThemePreference(mergedPrefs.resolved.theme);
      }
      if (typeof mergedPrefs.resolved.fontSize === 'number') {
        const clamped = clampLyricsFontSize(
          mergedPrefs.resolved.fontSize,
          DEFAULT_MOBILE_LYRICS_FONT_SIZE,
        );
        setLyricsFontSize(clamped);
        lyricsFontSizeRef.current = clamped;
        await saveStoredLyricsFontSize(clamped);
      }

      const shouldSave =
        !profile.docExists ||
        profile.hadGuestMerge ||
        profile.hadPendingOps ||
        mergedPrefs.shouldPushInitial ||
        shouldPushInitialRecent;

      if (shouldSave) {
        const saved = await syncSaveMobileUserProfile({
          uid: activeUid,
          docExists: profile.docExists,
          favorites: profile.favorites,
          recentlyPlayed: mergedRecent,
          preferences: mergedPrefs.resolved,
          email: authUser.email,
          displayName: authUser.name,
          photoURL: authUser.photoURL ?? null,
          markLogin: true,
        });
        if (!cancelled) {
          userDocExistsRef.current = saved.docExists;
          recentDirtyRef.current = false;
          if (profile.hadGuestMerge) {
            await saveStoredLikedIds([], null);
          }
        }
      }
      if (!cancelled) {
        setSyncStatus('synced');
        setLastSyncedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authUser?.email, authUser?.name, authUser?.photoURL, authUser?.uid]);

  // Flush pending debounced sync & pause YouTube WebView when app backgrounds; refresh when returning to foreground/focus
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        ytStreamRef.current?.pause();
        if (syncDebounceTimerRef.current || recentDirtyRef.current) {
          void flushCloudSync();
        }
      } else {
        void pullLatestMobileCloudProfile(false);
      }
    });
    const hasDoc = Platform.OS === 'web' && typeof document !== 'undefined';
    const onWebVis = () => {
      if (document.visibilityState === 'hidden') {
        if (syncDebounceTimerRef.current || recentDirtyRef.current) {
          void flushCloudSync();
        }
      } else if (document.visibilityState === 'visible') {
        void pullLatestMobileCloudProfile(false);
      }
    };
    const onWebFocus = () => {
      void pullLatestMobileCloudProfile(false);
    };
    if (hasDoc) {
      document.addEventListener('visibilitychange', onWebVis);
      window.addEventListener('focus', onWebFocus);
    }
    return () => {
      sub.remove();
      if (hasDoc) {
        document.removeEventListener('visibilitychange', onWebVis);
        window.removeEventListener('focus', onWebFocus);
      }
      if (syncDebounceTimerRef.current) {
        clearTimeout(syncDebounceTimerRef.current);
      }
    };
  }, [flushCloudSync, pullLatestMobileCloudProfile]);

  const likedSet = useMemo(
    () => resolveLikedSet(likedIds, catalogIndex.entries),
    [catalogIndex.entries, likedIds],
  );

  const likedEntries = useMemo(
    () => catalogIndex.entries.filter((entry) => likedSet.has(entry.id)),
    [catalogIndex.entries, likedSet],
  );

  const canShowForYou = isSignedInAccount && likedEntries.length >= MIN_LIKES_FOR_YOU;

  useEffect(() => {
    if (!isSignedInAccount) {
      if (activeTab === 'liked') {
        setActiveTab('home');
      }
      if (streamMode === 'liked_only' || streamMode === 'for_you') {
        setStreamMode('discovery');
      }
      return;
    }
    if (streamMode === 'for_you' && !canShowForYou) {
      setStreamMode('discovery');
    }
  }, [activeTab, canShowForYou, isSignedInAccount, streamMode]);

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

  const deities = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of catalogIndex.entries) {
      const deity = item.deity?.trim();
      if (deity) counts.set(deity, (counts.get(deity) ?? 0) + 1);
    }
    return [
      'All',
      ...Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([name]) => name),
    ];
  }, [catalogIndex.entries]);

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
      ragaLimit: 5,
      closeLimit: 5,
    });
  }, [catalogIndex.entries, deferredHomeQuery, homeSearchLimit]);
  const homeSearchResults = homeSearch.results;
  const homeSearchTotal = homeSearch.totalMatches;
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

  const streamQueue = useMemo(() => {
    if (tempPlaylist) {
      return buildTemporaryPlaylistQueue(tempPlaylist.entries, {
        shuffleSeed: tempPlaylist.shuffleSeed,
      });
    }
    const base = buildStreamQueue(catalogIndex.entries, {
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
    if (!pinnedStreamEntry) return base;
    return [pinnedStreamEntry, ...base.filter((item) => item.id !== pinnedStreamEntry.id)];
  }, [
    catalogIndex.entries,
    pinnedStreamEntry,
    streamBeat,
    streamDeities,
    streamDeity,
    streamLanguage,
    streamLanguages,
    streamMode,
    streamRaga,
    streamRagas,
    streamSeed,
    streamTempo,
    streamTempos,
    tempPlaylist,
  ]);

  useEffect(() => {
    setPinnedStreamEntry(null);
    setActiveUserEntry(null);
    setStreamIdx(0);
  }, [
    streamBeat,
    streamDeities,
    streamDeity,
    streamLanguage,
    streamLanguages,
    streamMode,
    streamRaga,
    streamRagas,
    streamSeed,
    streamTempo,
    streamTempos,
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

  const safeStreamIdx =
    streamQueue.length > 0 ? Math.min(streamIdx, streamQueue.length - 1) : 0;
  const activeStreamEntry: BhajanIndexEntry | null =
    activeUserEntry ?? (streamQueue[safeStreamIdx] ?? null);
  const activeStreamBhajan: Bhajan | null = activeStreamEntry
    ? bhajanCache[activeStreamEntry.id] ?? null
    : null;

  const currentSameRagaEntries = useMemo(
    () => computeSameRagaEntries(activeStreamEntry, catalogIndex.entries, 10),
    [activeStreamEntry, catalogIndex.entries],
  );
  const sameRagaDisplayEntries: BhajanIndexEntry[] =
    currentSameRagaEntries.length > 0
      ? currentSameRagaEntries
      : similarRecs.slice(0, 8).map((r) => r.entry);

  const hasCustomStreamFilters = Boolean(
    streamDeity !== 'All' ||
      streamRaga !== '' ||
      streamBeat !== '' ||
      streamTempo !== '' ||
      streamDeities.length > 0 ||
      streamRagas.length > 0 ||
      streamTempos.length > 0 ||
      streamLanguages.length > 0 ||
      (streamMode === 'discovery' && streamLanguage !== 'sanskrit_hindi'),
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

  const streamQueueRef = useRef(streamQueue);
  streamQueueRef.current = streamQueue;
  const tempPlaylistRef = useRef(tempPlaylist);
  tempPlaylistRef.current = tempPlaylist;
  const safeStreamIdxRef = useRef(safeStreamIdx);
  safeStreamIdxRef.current = safeStreamIdx;
  const userQueueRef = useRef(userQueue);
  userQueueRef.current = userQueue;
  const activeUserEntryRef = useRef(activeUserEntry);
  activeUserEntryRef.current = activeUserEntry;

  const showQueueNotice = useCallback((message: string) => {
    setQueueNotice(message);
    if (queueNoticeTimerRef.current) clearTimeout(queueNoticeTimerRef.current);
    queueNoticeTimerRef.current = setTimeout(() => {
      setQueueNotice(null);
    }, 2400);
  }, []);

  const handlePlayNext = useCallback(
    (entry: BhajanIndexEntry) => {
      setUserQueue((prev) => insertPlayNext(prev, entry));
      setStreamSessionActive(true);
      showQueueNotice(`Queued next: ${entry.title}`);
    },
    [showQueueNotice],
  );

  const handleAddToQueue = useCallback(
    (entry: BhajanIndexEntry) => {
      setUserQueue((prev) => appendToUserQueue(prev, entry));
      setStreamSessionActive(true);
      showQueueNotice(`Added to queue: ${entry.title}`);
    },
    [showQueueNotice],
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

  const loadDetailForId = useCallback(
    async (
      id: string,
      setLoading: (v: boolean) => void,
      setFailed: (v: boolean) => void,
    ) => {
      if (!id) return;
      setLoading(true);
      setFailed(false);
      try {
        const doc = await fetchCloudBhajanDetail(id, {
          projectId: DEFAULT_FIREBASE_PROJECT_ID,
          cdnBaseUrl: DEFAULT_CDN_BASE_URL,
          apiBaseUrl,
          catalogVersion: catalogIndexRef.current.version,
        });
        if (doc) {
          const pinned = activeStreamEntryRef.current?.id ? [activeStreamEntryRef.current.id, id] : [id];
          setBhajanCache((prev) => capBhajanRecordLru(prev, doc, pinned));
          void saveCachedBhajanDetail(catalogIndexRef.current.version, doc);
        } else {
          setFailed(true);
        }
      } catch {
        setFailed(true);
      } finally {
        setLoading(false);
      }
    },
    [apiBaseUrl],
  );

  const ensureDetailForSlideshow = useCallback(
    async (id: string): Promise<Bhajan | null> => {
      if (bhajanCache[id]) return bhajanCache[id];
      const doc = await fetchCloudBhajanDetail(id, {
        projectId: DEFAULT_FIREBASE_PROJECT_ID,
        cdnBaseUrl: DEFAULT_CDN_BASE_URL,
        apiBaseUrl,
        catalogVersion: catalogIndexRef.current.version,
      });
      if (doc) {
        const pinned = activeStreamEntryRef.current?.id ? [activeStreamEntryRef.current.id, id] : [id];
        setBhajanCache((prev) => capBhajanRecordLru(prev, doc, pinned));
        void saveCachedBhajanDetail(catalogIndexRef.current.version, doc);
        return doc;
      }
      return null;
    },
    [apiBaseUrl, bhajanCache],
  );

  const ensureSetlistsLoaded = useCallback(async () => {
    const activeUid = authUserRef.current?.uid ?? null;
    const scopeKey = activeUid || 'guest';
    if (loadedSetlistUidRef.current === scopeKey) return;
    loadedSetlistUidRef.current = scopeKey;
    if (!activeUid) {
      const localList = await loadMobileSetlists(null);
      setSavedSetlists(localList);
      return;
    }
    setLoadingSetlists(true);
    try {
      const list = await syncLoadMobileSetlists(activeUid);
      setSavedSetlists(list);
    } finally {
      setLoadingSetlists(false);
    }
  }, []);

  useEffect(() => {
    loadedSetlistUidRef.current = null;
    if (authUser?.uid || activeTab === 'liked') {
      void ensureSetlistsLoaded();
    } else {
      setSavedSetlists([]);
      setOpenPlaylistId(null);
      setAddToPlaylistEntry(null);
    }
  }, [activeTab, authUser?.uid, ensureSetlistsLoaded]);

  // Lazy-fetch Stream detail whenever Stream is open OR minimized dock is active
  useEffect(() => {
    const id = activeStreamEntry?.id;
    if ((activeTab !== 'stream' && !streamSessionActive) || !id || bhajanCache[id]) {
      setStreamLoadingDetail(false);
      setStreamDetailFailed(false);
      return;
    }
    void loadDetailForId(id, setStreamLoadingDetail, setStreamDetailFailed);
  }, [activeStreamEntry?.id, activeTab, bhajanCache, loadDetailForId, streamSessionActive]);

  // Next-track detail prefetch for near-instant skip transitions
  useEffect(() => {
    if ((activeTab !== 'stream' && !streamSessionActive) || !activeStreamEntry?.id) {
      return;
    }
    const upcoming = getUpcomingPrefetchEntries({
      baseQueue: streamQueue,
      baseIndex: safeStreamIdx,
      userQueue,
      activeEntryId: activeStreamEntry.id,
      count: 2,
    });
    for (const candidate of upcoming) {
      if (bhajanCache[candidate.id] || prefetchingIdsRef.current.has(candidate.id)) {
        continue;
      }
      prefetchingIdsRef.current.add(candidate.id);
      void (async () => {
        try {
          const doc = await fetchCloudBhajanDetail(candidate.id, {
            projectId: DEFAULT_FIREBASE_PROJECT_ID,
            cdnBaseUrl: DEFAULT_CDN_BASE_URL,
            apiBaseUrl,
            catalogVersion: catalogIndexRef.current.version,
          });
          if (doc) {
            const pinned = activeStreamEntryRef.current?.id
              ? [activeStreamEntryRef.current.id, candidate.id]
              : [candidate.id];
            setBhajanCache((prev) =>
              prev[candidate.id] ? prev : capBhajanRecordLru(prev, doc, pinned),
            );
            void saveCachedBhajanDetail(catalogIndexRef.current.version, doc);
          }
        } catch {
          // Non-fatal prefetch error
        } finally {
          prefetchingIdsRef.current.delete(candidate.id);
        }
      })();
    }
  }, [
    activeStreamEntry?.id,
    activeTab,
    bhajanCache,
    safeStreamIdx,
    streamQueue,
    streamSessionActive,
    userQueue,
  ]);

  // Record Recently Played history in AsyncStorage & sync across devices (signed-in accounts only)
  useEffect(() => {
    const activeUid = authUserRef.current?.uid ?? null;
    if (!activeUid) return;
    if ((activeTab !== 'stream' && !streamSessionActive) || !activeStreamEntry?.id) return;
    const entryId = activeStreamEntry.id;
    setRecentlyPlayedIds((prev) => {
      if (prev[0] === entryId) return prev;
      const next = recordRecentlyPlayed(prev, entryId);
      recentlyPlayedIdsRef.current = next;
      void saveStoredRecentlyPlayedIds(next, activeUid);
      recentDirtyRef.current = true;
      scheduleCloudSync();
      return next;
    });
  }, [activeStreamEntry?.id, activeTab, authUser?.uid, scheduleCloudSync, streamSessionActive]);

  const recentlyPlayedEntries = useMemo(
    () => resolveRecentlyPlayedEntries(recentlyPlayedIds, catalogIndex.entries, 6),
    [catalogIndex.entries, recentlyPlayedIds],
  );

  const handleClearRecentlyPlayed = useCallback(() => {
    setRecentlyPlayedIds([]);
    recentlyPlayedIdsRef.current = [];
    const activeUid = authUserRef.current?.uid ?? null;
    void saveStoredRecentlyPlayedIds([], activeUid);
    if (activeUid) {
      recentDirtyRef.current = true;
      scheduleCloudSync();
    }
  }, [scheduleCloudSync]);

  useEffect(() => {
    setShowStreamLyrics(false);
    setStreamYtPlaying(false);
    setPendingYtPlay(false);
    setVersionsModalOpen(false);
  }, [activeStreamEntry?.id]);

  const handleToggleLike = useCallback(
    (bhajanId: string) => {
      const activeUid = authUserRef.current?.uid ?? null;
      if (!activeUid) return;
      setLikedIds((prev) => {
        const exists = prev.includes(bhajanId);
        const next = exists ? prev.filter((id) => id !== bhajanId) : [bhajanId, ...prev];
        likedIdsRef.current = next;
        void saveStoredLikedIds(next, activeUid);
        void loadPendingFavoriteOps(activeUid).then((ops) => {
          void savePendingFavoriteOps(activeUid, recordFavoriteDelta(ops, bhajanId, !exists));
        });
        scheduleCloudSync();
        return next;
      });
    },
    [scheduleCloudSync],
  );

  const handleSelectThemePreference = useCallback(
    (nextPref: ThemePreference) => {
      setThemePreference(nextPref);
      themePrefRef.current = nextPref;
      void saveStoredThemePreference(nextPref);
      setPracticePrefs((prev) => {
        const next = sanitizeSyncedUserPreferences({ ...prev, theme: nextPref });
        practicePrefsRef.current = next;
        void saveStoredPracticePrefs(next);
        return next;
      });
      scheduleCloudSync();
    },
    [scheduleCloudSync],
  );

  const handleUpdatePracticePrefs = useCallback(
    (patch: Partial<SyncedUserPreferences>) => {
      setPracticePrefs((prev) => {
        const next = sanitizeSyncedUserPreferences({ ...prev, ...patch });
        practicePrefsRef.current = next;
        void saveStoredPracticePrefs(next);
        if (typeof next.fontSize === 'number') {
          const clamped = clampLyricsFontSize(next.fontSize, DEFAULT_MOBILE_LYRICS_FONT_SIZE);
          setLyricsFontSize(clamped);
          lyricsFontSizeRef.current = clamped;
          void saveStoredLyricsFontSize(clamped);
        }
        if (patch.theme) {
          setThemePreference(patch.theme);
          themePrefRef.current = patch.theme;
          void saveStoredThemePreference(patch.theme);
        }
        return next;
      });
      scheduleCloudSync();
    },
    [scheduleCloudSync],
  );

  const handleMediaModeChange = useCallback((next: StreamMediaMode) => {
    setSelectedStreamRecording(null);
    setStreamMediaMode(next);
    void saveStoredMediaMode(next);
  }, []);

  const playEntryInStream = useCallback(
    (entry: BhajanIndexEntry, options?: { openPlayer?: boolean }) => {
      if (
        streamSessionActiveRef.current &&
        streamIsMinimizedRef.current &&
        !options?.openPlayer &&
        activeStreamEntryRef.current?.id === entry.id
      ) {
        triggerMiniDockFlash();
        if (Platform.OS !== 'web') {
          void Haptics.selectionAsync().catch(() => {});
        }
        if (!effectiveStreamPlayingRef.current) {
          toggleStreamPlayPauseRef.current();
          showQueueNotice(`Resumed "${entry.title}" in mini player`);
        } else {
          showQueueNotice(`Already playing "${entry.title}" in mini player`);
        }
        return;
      }

      setActiveUserEntry(null);
      const existingIdx = streamQueue.findIndex((item) => item.id === entry.id);
      if (tempPlaylist) {
        if (existingIdx >= 0) {
          setStreamIdx(existingIdx);
        } else {
          setTempPlaylist(null);
          setPinnedStreamEntry(entry);
          setStreamIdx(0);
        }
      } else {
        if (existingIdx >= 0) {
          setStreamIdx(existingIdx);
        } else {
          setPinnedStreamEntry(entry);
          setStreamIdx(0);
        }
      }
      setStreamSessionActive(true);
      if (options?.openPlayer) {
        setActiveTab('stream');
      }
    },
    [showQueueNotice, streamQueue, tempPlaylist, triggerMiniDockFlash],
  );

  const startTemporaryPlaylist = useCallback(
    (label: string, entries: readonly BhajanIndexEntry[]) => {
      const playlistQueue = buildTemporaryPlaylistQueue(entries);
      if (playlistQueue.length === 0) return;
      setActiveUserEntry(null);
      setPinnedStreamEntry(null);
      setTempPlaylist({
        label,
        entries: playlistQueue,
        shuffleSeed: 0,
      });
      setStreamIdx(0);
      setStreamSessionActive(true);
      setActiveTab('stream');
    },
    [],
  );

  const openBhajanById = useCallback(
    async (bhajanId: string) => {
      const targetId = bhajanId.trim();
      if (!targetId) return;
      const match = catalogIndex.entries.find(
        (item) => item.id === targetId || item.slug === targetId,
      );
      if (match) {
        playEntryInStream(match, { openPlayer: true });
        return;
      }
      try {
        const doc = await fetchCloudBhajanDetail(targetId, {
          projectId: DEFAULT_FIREBASE_PROJECT_ID,
          cdnBaseUrl: DEFAULT_CDN_BASE_URL,
          apiBaseUrl,
          catalogVersion: catalogIndexRef.current.version,
        });
        if (!doc) return;
        const pinned = activeStreamEntryRef.current?.id
          ? [activeStreamEntryRef.current.id, targetId]
          : [targetId];
        setBhajanCache((prev) => capBhajanRecordLru(prev, doc, pinned));
        playEntryInStream(
          {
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
          },
          { openPlayer: true },
        );
      } catch {
        // Ignore transient offline lookup error
      }
    },
    [catalogIndex.entries, playEntryInStream],
  );

  const playAudioUri = useCallback(
    async (
      uri: string,
      options: { forceNew?: boolean; onFinish?: () => void; metadata?: AudioTrackMetadata } = {},
    ) => {
      const controller = audioControllerRef.current;
      if (!controller) return;
      const active = activeStreamEntryRef.current;
      const metadata: AudioTrackMetadata | undefined =
        options.metadata ??
        (active
          ? {
              title: active.title,
              artist: 'bhaJamISai',
              albumTitle: [active.deity, active.ragaName].filter(Boolean).join(' · ') || undefined,
            }
          : undefined);
      if (options.forceNew) {
        await controller.loadAndPlay(uri, { onFinish: options.onFinish, metadata });
        const pendingSeek = shareStartPositionRef.current;
        if (pendingSeek && active && pendingSeek.bhajanId === active.id && pendingSeek.sec > 0) {
          setShareStartPosition(null);
          await controller.seekTo(pendingSeek.sec * 1000);
        }
      } else {
        await controller.togglePlayPause(uri, { onFinish: options.onFinish, metadata });
      }
    },
    [],
  );

  const selectedStreamRecId =
    selectedStreamRecording && selectedStreamRecording.bhajanId === activeStreamEntry?.id
      ? selectedStreamRecording.recordingId
      : null;

  const {
    recording: streamPreferredRec,
    hasAudioOption: streamHasAudioOption,
    hasVideoOption: streamHasVideoOption,
    defaultRecordingId: streamDefaultRecordingId,
  } = useMemo(
    () => pickStreamRecording(activeStreamBhajan, streamMediaMode, selectedStreamRecId),
    [activeStreamBhajan, selectedStreamRecId, streamMediaMode],
  );
  const streamRecordings = activeStreamBhajan?.recordings ?? [];
  const hasMultipleStreamVersions = streamRecordings.length > 1;
  const activeStreamRecIdx = Math.max(
    0,
    streamRecordings.findIndex((r) => r.id === streamPreferredRec?.id),
  );
  const streamPlayback = useMemo(
    () => resolvePlaybackAction(streamPreferredRec, apiBaseUrl),
    [apiBaseUrl, streamPreferredRec],
  );

  const advanceStream = useCallback(
    (delta: number) => {
      const direction: 1 | -1 = delta < 0 ? -1 : 1;
      const nextState = advancePlaybackQueue({
        baseQueue: streamQueueRef.current,
        baseIndex: safeStreamIdxRef.current,
        userQueue: userQueueRef.current,
        activeUserEntry: activeUserEntryRef.current,
        direction,
      });
      setStreamIdx(nextState.baseIndex);
      setUserQueue(nextState.userQueue);
      setActiveUserEntry(nextState.activeUserEntry);
    },
    [],
  );

  // Auto-play direct audio streams (`expo-audio`) via SingleActiveAudioController
  const advanceRef = useRef(advanceStream);
  advanceRef.current = advanceStream;
  useEffect(() => {
    const controller = audioControllerRef.current;
    if (!streamSessionActive || !activeStreamEntry) {
      if (controller?.hasActiveOrPending()) {
        void unloadAudio();
      }
      return;
    }
    const handleTrackFinish = () => {
      if (streamAutoPlayRef.current) advanceRef.current(1);
    };
    const trackMeta: AudioTrackMetadata = {
      title: activeStreamEntry.title,
      artist: 'bhaJamISai',
      albumTitle:
        [activeStreamEntry.deity, activeStreamEntry.ragaName].filter(Boolean).join(' · ') ||
        undefined,
    };
    if (streamPlayback.kind === 'audio') {
      if (controller?.getCurrentUri() !== streamPlayback.uri) {
        if (streamAutoPlay) {
          void playAudioUri(streamPlayback.uri, {
            forceNew: true,
            onFinish: handleTrackFinish,
            metadata: trackMeta,
          });
        } else if (controller?.hasActiveOrPending()) {
          // Switching tracks while Auto is off stops any previous or in-flight audio
          void unloadAudio();
        }
      }
    } else if (controller?.hasActiveOrPending()) {
      // Track switched from MP3 to YouTube / loading -> cancel & unload active or in-flight MP3
      void unloadAudio();
    }
  }, [
    activeStreamEntry,
    playAudioUri,
    streamAutoPlay,
    streamPlayback,
    streamSessionActive,
    unloadAudio,
  ]);

  // Capture cold-start and warm-start Universal Links / App Links / `bhajami://` deep links
  useEffect(() => {
    let active = true;
    const enqueueUrl = (rawUrl: string | null | undefined) => {
      const parsed = parseMobileDeepLink(rawUrl);
      if (parsed && active) {
        setPendingDeepLink(parsed);
      }
    };
    void Linking.getInitialURL()
      .then((initialUrl) => enqueueUrl(initialUrl))
      .catch(() => {});
    const sub = Linking.addEventListener('url', (event) => {
      enqueueUrl(event.url);
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  // Hydrate queued deep link once catalog index is ready (center/session links hydrate immediately)
  useEffect(() => {
    if (!pendingDeepLink) return;
    const link = pendingDeepLink;

    if (link.kind === 'center') {
      setPendingDeepLink(null);
      setCentersDeepLink({
        centerId: link.centerId,
        sessionId: link.sessionId,
        teamInviteCode: link.teamInviteCode,
      });
      setCentersModalOpen(true);
      return;
    }

    if (link.kind === 'session_share') {
      setPendingDeepLink(null);
      setCentersDeepLink({
        sessionShareToken: link.shareToken,
        autoProject: link.mode === 'projector',
      });
      setCentersModalOpen(true);
      return;
    }

    if (catalogIndex.entries.length === 0) return;
    setPendingDeepLink(null);

    const findEntryByParam = (rawParam: string): BhajanIndexEntry | null => {
      const clean = rawParam.trim();
      if (!clean) return null;
      const lower = clean.toLowerCase();
      return (
        catalogIndex.entries.find(
          (e) =>
            e.id === clean ||
            e.slug === clean ||
            e.slugAliases?.includes(clean) ||
            e.id.toLowerCase() === lower ||
            e.slug.toLowerCase() === lower ||
            e.slugAliases?.some((a) => a.toLowerCase() === lower),
        ) ?? null
      );
    };

    const applyLinkPrefs = (scriptOverride?: PreferredScriptPreference, playFlag?: boolean) => {
      if (scriptOverride) {
        handleUpdatePracticePrefs({ preferredScript: scriptOverride });
      }
      if (playFlag === false) {
        setStreamAutoPlay(false);
      } else if (playFlag === true) {
        setStreamAutoPlay(true);
      }
    };

    const slideshowExtras = {
      ...(typeof link.view.dualScript === 'boolean'
        ? { initialDualScript: link.view.dualScript }
        : {}),
      ...(link.view.aspectRatio ? { initialAspectRatio: link.view.aspectRatio } : {}),
      ...(typeof link.view.showMeaning === 'boolean'
        ? { initialShowMeaning: link.view.showMeaning }
        : {}),
    };

    const applySharedPlayback = (bhajanId: string) => {
      if (link.view.recordingId) {
        setSelectedStreamRecording({ bhajanId, recordingId: link.view.recordingId });
      }
      if (link.view.startSec) {
        setShareStartPosition({ bhajanId, sec: link.view.startSec });
      }
    };

    const shouldStartProjectorSession = link.play !== false || Boolean(link.view.startSec);

    if (link.kind === 'bhajan') {
      applyLinkPrefs(link.script, link.play);
      const entry = findEntryByParam(link.bhajanParam);
      if (!entry) {
        void openBhajanById(link.bhajanParam);
        return;
      }
      if (link.mode === 'projector') {
        if (shouldStartProjectorSession) {
          applySharedPlayback(entry.id);
          playEntryInStream(entry, { openPlayer: false });
        }
        void ensureDetailForSlideshow(entry.id);
        setSlideshowState({
          open: true,
          deckTitle: entry.title,
          items: [{ bhajanId: entry.id, titleFallback: entry.title }],
          initialIndex: 0,
          ...slideshowExtras,
        });
      } else {
        applySharedPlayback(entry.id);
        playEntryInStream(entry, { openPlayer: true });
      }
      return;
    }

    if (link.kind === 'inline_playlist') {
      applyLinkPrefs(link.script, link.play);
      const matched = link.bhajanIds
        .map((id) => findEntryByParam(id))
        .filter((e): e is BhajanIndexEntry => Boolean(e));
      if (matched.length === 0) {
        showQueueNotice('No matching bhajans found in shared playlist link.');
        return;
      }
      const deckTitle = link.title || `Shared Playlist (${matched.length})`;
      const startIdx = Math.max(0, Math.min(matched.length - 1, link.view.slideIndex ?? 0));
      const startEntry = matched[startIdx];
      if (link.mode === 'projector') {
        if (shouldStartProjectorSession) {
          setTempPlaylist({ label: deckTitle, entries: matched, shuffleSeed: 0 });
          setStreamIdx(startIdx);
          setActiveUserEntry(null);
          setStreamSessionActive(true);
          if (startEntry) applySharedPlayback(startEntry.id);
        }
        setSlideshowState({
          open: true,
          deckTitle,
          items: matched.map((e) => ({ bhajanId: e.id, titleFallback: e.title })),
          initialIndex: startIdx,
          ...slideshowExtras,
        });
      } else {
        setTempPlaylist({ label: deckTitle, entries: matched, shuffleSeed: 0 });
        setStreamIdx(startIdx);
        setActiveUserEntry(null);
        setStreamSessionActive(true);
        setActiveTab('stream');
        if (startEntry) applySharedPlayback(startEntry.id);
      }
      return;
    }

    if (link.kind === 'shared_list') {
      applyLinkPrefs(link.script, link.play);
      void fetchMobileSharedPlaylist(apiBaseUrl, link.shareId)
        .then(({ playlist }) => {
          if (!playlist.items || playlist.items.length === 0) {
            showQueueNotice('Shared playlist is empty.');
            return;
          }
          const matched = playlist.items
            .map((item) => findEntryByParam(item.bhajanId))
            .filter((e): e is BhajanIndexEntry => Boolean(e));
          const startSlide = Math.max(
            0,
            Math.min(playlist.items.length - 1, link.view.slideIndex ?? 0),
          );
          const startItemEntry = findEntryByParam(playlist.items[startSlide]?.bhajanId ?? '');
          const startStreamIdx = Math.max(
            0,
            startItemEntry ? matched.findIndex((e) => e.id === startItemEntry.id) : 0,
          );
          const startEntry = matched[startStreamIdx];
          if (link.mode === 'projector') {
            if (matched.length > 0 && shouldStartProjectorSession) {
              setTempPlaylist({ label: playlist.title, entries: matched, shuffleSeed: 0 });
              setStreamIdx(startStreamIdx);
              setActiveUserEntry(null);
              setStreamSessionActive(true);
              if (startEntry) applySharedPlayback(startEntry.id);
            }
            setSlideshowState({
              open: true,
              deckTitle: playlist.title,
              items: playlist.items,
              initialIndex: startSlide,
              ...slideshowExtras,
            });
          } else if (matched.length > 0) {
            setTempPlaylist({ label: playlist.title, entries: matched, shuffleSeed: 0 });
            setStreamIdx(startStreamIdx);
            setActiveUserEntry(null);
            setStreamSessionActive(true);
            setActiveTab('stream');
            if (startEntry) applySharedPlayback(startEntry.id);
          } else {
            setSlideshowState({
              open: true,
              deckTitle: playlist.title,
              items: playlist.items,
              initialIndex: startSlide,
              ...slideshowExtras,
            });
          }
        })
        .catch(() => {
          showQueueNotice('Unable to load shared playlist link.');
        });
    }
  }, [
    apiBaseUrl,
    catalogIndex.entries,
    ensureDetailForSlideshow,
    handleUpdatePracticePrefs,
    openBhajanById,
    pendingDeepLink,
    playEntryInStream,
    showQueueNotice,
  ]);

  const streamIsMinimized = activeTab !== 'stream';
  const showPersistentStream = streamSessionActive && Boolean(activeStreamEntry);
  const hasMinimizedStreamYt = Boolean(
    streamIsMinimized && streamPlayback.kind === 'youtube',
  );
  const miniDockLayout = useMemo(
    () =>
      resolveMiniDockLayout({
        width: windowWidth,
        height: windowHeight,
        isYouTube: hasMinimizedStreamYt,
        ytExpanded: ytMiniExpanded,
        showMiniLyrics,
      }),
    [hasMinimizedStreamYt, showMiniLyrics, windowHeight, windowWidth, ytMiniExpanded],
  );

  const prevMinimizedRef = useRef(streamIsMinimized);
  const prevYtPlayingRef = useRef(streamYtPlaying);

  useEffect(() => {
    const wasMinimized = prevMinimizedRef.current;
    prevMinimizedRef.current = streamIsMinimized;
    if (!wasMinimized && streamIsMinimized) {
      setVersionsModalOpen(false);
      setYtMiniExpanded(streamYtPlaying);
    }
  }, [streamIsMinimized, streamYtPlaying]);

  useEffect(() => {
    const wasPlaying = prevYtPlayingRef.current;
    prevYtPlayingRef.current = streamYtPlaying;
    if (streamYtPlaying) {
      setYtMiniExpanded(true);
    } else if (wasPlaying && !streamYtPlaying && streamIsMinimized) {
      setYtMiniExpanded(false);
    }
  }, [streamIsMinimized, streamYtPlaying]);

  useEffect(() => {
    if (streamIsMinimized && streamPlayback.kind === 'youtube') {
      setYtMiniExpanded(streamAutoPlay);
    }
  }, [activeStreamEntry?.id, streamAutoPlay, streamIsMinimized, streamPlayback.kind]);

  useEffect(() => {
    if (!pendingYtPlay || !ytMiniExpanded || streamPlayback.kind !== 'youtube') {
      return;
    }
    const timer = setTimeout(() => {
      ytStreamRef.current?.play();
      setPendingYtPlay(false);
    }, 60);
    return () => clearTimeout(timer);
  }, [pendingYtPlay, streamPlayback.kind, ytMiniExpanded]);

  const handleToggleStreamPlayPause = useCallback(() => {
    if (streamPlayback.kind === 'audio') {
      void playAudioUri(streamPlayback.uri);
    } else if (streamPlayback.kind === 'youtube') {
      if (streamIsMinimized && !ytMiniExpanded) {
        setYtMiniExpanded(true);
        setPendingYtPlay(true);
      } else {
        ytStreamRef.current?.togglePlay();
      }
    } else if (streamIsMinimized) {
      setActiveTab('stream');
    }
  }, [playAudioUri, streamIsMinimized, streamPlayback, ytMiniExpanded]);

  const handleCollapseMiniYt = useCallback(() => {
    ytStreamRef.current?.pause();
    setPendingYtPlay(false);
    setYtMiniExpanded(false);
    setShowMiniLyrics(false);
  }, []);

  const handleMiniLyricsPress = useCallback(() => {
    if (miniDockLayout.lyricsAction === 'jump_to_stream') {
      setShowMiniLyrics(false);
      setShowStreamLyrics(true);
      setNowPlayingTab('lyrics');
      setActiveTab('stream');
    } else {
      setShowMiniLyrics((v) => !v);
    }
  }, [miniDockLayout.lyricsAction]);

  const handleDismissStream = useCallback(() => {
    setStreamSessionActive(false);
    setStreamYtPlaying(false);
    setPendingYtPlay(false);
    setYtMiniExpanded(false);
    setShowMiniLyrics(false);
    void unloadAudio();
  }, [unloadAudio]);

  // Horizontal swipe-to-skip gesture on the minimized bar header/controls (never wrapping the scrubber or lyrics scroll)
  const miniSwipeX = useRef(new Animated.Value(0)).current;
  const miniDockPanResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gestureState) =>
          Math.abs(gestureState.dx) > 18 &&
          Math.abs(gestureState.dx) > Math.abs(gestureState.dy) * 1.6,
        onPanResponderMove: (_evt, gestureState) => {
          const clamped = Math.max(-64, Math.min(64, gestureState.dx));
          miniSwipeX.setValue(clamped);
        },
        onPanResponderRelease: (_evt, gestureState) => {
          if (gestureState.dx <= -56) {
            if (Platform.OS !== 'web') {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
            }
            advanceRef.current(1);
          } else if (gestureState.dx >= 56) {
            if (Platform.OS !== 'web') {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
            }
            advanceRef.current(-1);
          }
          Animated.spring(miniSwipeX, {
            toValue: 0,
            useNativeDriver: USE_NATIVE_DRIVER,
            speed: 24,
            bounciness: 6,
          }).start();
        },
        onPanResponderTerminate: () => {
          Animated.spring(miniSwipeX, {
            toValue: 0,
            useNativeDriver: USE_NATIVE_DRIVER,
            speed: 24,
            bounciness: 6,
          }).start();
        },
      }),
    [miniSwipeX],
  );

  // Sync lock-screen / media-key metadata & controls when running in Expo Web
  const effectiveStreamPlaying =
    streamPlayback.kind === 'youtube' ? streamYtPlaying : isAudioPlaying;
  streamIsMinimizedRef.current = streamIsMinimized;
  streamSessionActiveRef.current = streamSessionActive;
  activeStreamEntryRef.current = activeStreamEntry;
  effectiveStreamPlayingRef.current = effectiveStreamPlaying;
  toggleStreamPlayPauseRef.current = handleToggleStreamPlayPause;
  useEffect(() => {
    if (
      Platform.OS !== 'web' ||
      typeof navigator === 'undefined' ||
      !('mediaSession' in navigator) ||
      !activeStreamEntry
    ) {
      return;
    }
    const ms = navigator.mediaSession;
    const artist =
      [activeStreamEntry.deity, activeStreamEntry.ragaName || activeStreamBhajan?.raga?.name]
        .filter(Boolean)
        .join(' · ') || 'bhaJamISai';
    try {
      if (typeof MediaMetadata !== 'undefined') {
        ms.metadata = new MediaMetadata({
          title: activeStreamEntry.title,
          artist,
          album: 'bhaJamISai · Sathya Sai Bhajans',
        });
      }
      ms.playbackState = effectiveStreamPlaying ? 'playing' : 'paused';
    } catch {
      // Ignore partial MediaMetadata implementations
    }

    const bindHandler = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null,
    ) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // Unsupported action
      }
    };

    bindHandler('play', () => handleToggleStreamPlayPause());
    bindHandler('pause', () => handleToggleStreamPlayPause());
    bindHandler('previoustrack', () => advanceRef.current(-1));
    bindHandler('nexttrack', () => advanceRef.current(1));

    return () => {
      bindHandler('play', null);
      bindHandler('pause', null);
      bindHandler('previoustrack', null);
      bindHandler('nexttrack', null);
    };
  }, [
    activeStreamBhajan?.raga?.name,
    activeStreamEntry,
    effectiveStreamPlaying,
    handleToggleStreamPlayPause,
  ]);

  const openSlideshowForEntries = useCallback(
    (deckTitle: string, entries: readonly BhajanIndexEntry[], initialIdx = 0) => {
      if (entries.length === 0) return;
      const items: SetlistItem[] = entries.slice(0, 200).map((entry) => ({
        bhajanId: entry.id,
        titleFallback: entry.title,
      }));
      const target = entries[Math.max(0, Math.min(entries.length - 1, initialIdx))];
      if (target) {
        playEntryInStream(target, { openPlayer: false });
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
        playEntryInStream(matched, { openPlayer: false });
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
      playEntryInStream(entry, { openPlayer: false });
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

  const sharePublicUrl = useCallback(
    async (url: string, title: string, message?: string) => {
      try {
        await Share.share({
          title,
          message: message ? `${message}\n${url}` : url,
          url,
        });
      } catch {
        showQueueNotice(`Link ready: ${url}`);
      }
    },
    [showQueueNotice],
  );

  const shareCurrentMobileBhajan = useCallback(
    async (mode: 'stream' | 'projector' = 'stream') => {
      const active = activeStreamEntryRef.current;
      if (!active) return;
      const url = buildBhajanShareUrl(publicShareBaseUrl, {
        bhajanId: active.id,
        mode,
        script: practicePrefsRef.current.preferredScript,
      });
      await sharePublicUrl(
        url,
        active.title,
        `Listen & follow lyrics for "${active.title}" on bhaJamISai`,
      );
    },
    [publicShareBaseUrl, sharePublicUrl],
  );

  const shareMobilePlaylistItems = useCallback(
    async (
      title: string,
      items: readonly SetlistItem[],
      mode: 'stream' | 'projector' = 'stream',
    ) => {
      if (items.length === 0) return;
      const cleanTitle = title.trim() || 'Shared Bhajan Playlist';
      const hasCustomItems = items.some(
        (item) =>
          item.bhajanId.startsWith('custom:') ||
          (Array.isArray(item.customLyrics) && item.customLyrics.length > 0) ||
          Boolean(item.singerLabel || item.customPitch),
      );
      if (!hasCustomItems && items.length <= 20) {
        const url = buildInlinePlaylistShareUrl(publicShareBaseUrl, {
          title: cleanTitle,
          bhajanIds: items.map((i) => i.bhajanId),
          mode,
        });
        await sharePublicUrl(url, cleanTitle, `${cleanTitle} (${items.length} bhajans)`);
        return;
      }
      try {
        const { playlist } = await createMobileSharedPlaylist(apiBaseUrl, {
          title: cleanTitle,
          items: items.slice(0, 200),
        });
        const url = buildSharedPlaylistUrl(publicShareBaseUrl, {
          shareId: playlist.id,
          mode,
        });
        await sharePublicUrl(url, cleanTitle, `${cleanTitle} (${items.length} bhajans)`);
      } catch {
        const fallbackUrl = buildInlinePlaylistShareUrl(publicShareBaseUrl, {
          title: cleanTitle,
          bhajanIds: items.filter((i) => !i.bhajanId.startsWith('custom:')).map((i) => i.bhajanId),
          mode,
        });
        await sharePublicUrl(fallbackUrl, cleanTitle);
      }
    },
    [apiBaseUrl, publicShareBaseUrl, sharePublicUrl],
  );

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
    const activeUid = authUserRef.current?.uid ?? null;
    const res = await syncSaveMobileSetlist(activeUid, newSetlist);
    setSavedSetlists(res.setlists);
    setSaveSetlistDraft(null);
    showQueueNotice(
      res.ok && activeUid
        ? `Saved setlist "${cleanTitle}" to your account`
        : `Saved setlist "${cleanTitle}" on this device`,
    );
  }, [saveSetlistDraft, showQueueNotice]);

  const handleMoveSetlistItem = useCallback(
    async (setlist: UserSetlist, fromIdx: number, toIdx: number) => {
      const nextItems = reorderSetlistItems(setlist.items, fromIdx, toIdx);
      const updated: UserSetlist = {
        ...setlist,
        items: nextItems,
        bhajanIds: nextItems.map((i) => i.bhajanId),
        updatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      };
      const res = await syncSaveMobileSetlist(authUserRef.current?.uid ?? null, updated);
      setSavedSetlists(res.setlists);
    },
    [],
  );

  const handleRemoveSetlistItem = useCallback(
    async (setlist: UserSetlist, bhajanId: string) => {
      const activeUid = authUserRef.current?.uid ?? null;
      const { setlist: updated, removed } = removeBhajanFromSetlist(setlist, bhajanId);
      if (!removed) return;
      const res = await syncSaveMobileSetlist(activeUid, updated);
      setSavedSetlists(res.setlists);
      showQueueNotice(`Removed from "${setlist.title}"`);
    },
    [showQueueNotice],
  );

  const handleCreatePersonalPlaylist = useCallback(
    async (
      title: string,
      occasion?: string,
      initialEntries?: readonly BhajanIndexEntry[],
    ): Promise<UserSetlist | null> => {
      const activeUid = authUserRef.current?.uid ?? null;
      const created = createPersonalPlaylist({
        title,
        occasion: occasion ?? null,
        ownerUid: activeUid ?? undefined,
        initialItems: initialEntries?.map(buildSetlistItemFromEntry),
      });
      if (!created) return null;
      const res = await syncSaveMobileSetlist(activeUid, created);
      setSavedSetlists(res.setlists);
      showQueueNotice(`Created playlist "${created.title}"`);
      return created;
    },
    [showQueueNotice],
  );

  const handleRenamePersonalPlaylist = useCallback(
    async (setlist: UserSetlist, nextTitle: string, nextOccasion?: string | null) => {
      const activeUid = authUserRef.current?.uid ?? null;
      const renamed = renamePersonalPlaylist(setlist, nextTitle, {
        ...(nextOccasion !== undefined ? { occasion: nextOccasion } : {}),
      });
      if (!renamed) return;
      const res = await syncSaveMobileSetlist(activeUid, renamed);
      setSavedSetlists(res.setlists);
      showQueueNotice(`Renamed to "${renamed.title}"`);
    },
    [showQueueNotice],
  );

  const handleAddEntryToPlaylist = useCallback(
    async (setlist: UserSetlist, entry: BhajanIndexEntry) => {
      const activeUid = authUserRef.current?.uid ?? null;
      const { setlist: updated, added, full } = addBhajanToSetlist(setlist, entry);
      if (full) {
        showQueueNotice(`"${setlist.title}" is full (max 200 bhajans).`);
        return;
      }
      if (!added) return;
      const res = await syncSaveMobileSetlist(activeUid, updated);
      setSavedSetlists(res.setlists);
      showQueueNotice(`Added to "${setlist.title}"`);
    },
    [showQueueNotice],
  );

  const handleToggleEntryInPlaylist = useCallback(
    async (setlist: UserSetlist, entry: BhajanIndexEntry) => {
      const activeUid = authUserRef.current?.uid ?? null;
      const { setlist: updated, added, full } = toggleBhajanInSetlist(setlist, entry);
      if (full) {
        showQueueNotice(`"${setlist.title}" is full (max 200 bhajans).`);
        return;
      }
      const res = await syncSaveMobileSetlist(activeUid, updated);
      setSavedSetlists(res.setlists);
      showQueueNotice(
        added ? `Added to "${setlist.title}"` : `Removed from "${setlist.title}"`,
      );
    },
    [showQueueNotice],
  );

  const handleCreatePlaylistAndAdd = useCallback(
    async (title: string, entry: BhajanIndexEntry) => {
      await handleCreatePersonalPlaylist(title, undefined, [entry]);
    },
    [handleCreatePersonalPlaylist],
  );

  const openPlaylist = useMemo(
    () => (openPlaylistId ? savedSetlists.find((s) => s.id === openPlaylistId) ?? null : null),
    [openPlaylistId, savedSetlists],
  );

  const handleDeleteSetlist = useCallback(
    async (setlistId: string) => {
      const res = await syncDeleteMobileSetlist(authUserRef.current?.uid ?? null, setlistId);
      setSavedSetlists(res.setlists);
      if (editingSetlistId === setlistId) setEditingSetlistId(null);
      if (openPlaylistId === setlistId) setOpenPlaylistId(null);
      showQueueNotice('Deleted playlist');
    },
    [editingSetlistId, openPlaylistId, showQueueNotice],
  );

  const handlePlaySetlist = useCallback(
    (setlist: UserSetlist) => {
      const entriesById = new Map(catalogIndex.entries.map((e) => [e.id, e]));
      const resolvedEntries = setlist.items
        .map((item) => entriesById.get(item.bhajanId))
        .filter((e): e is BhajanIndexEntry => Boolean(e));
      if (resolvedEntries.length > 0) {
        startTemporaryPlaylist(setlist.title, resolvedEntries);
      }
    },
    [catalogIndex.entries, startTemporaryPlaylist],
  );

  function renderQueueButtons(entry: BhajanIndexEntry) {
    return (
      <>
        <Pressable
          onPress={() => handleQuickProject(entry)}
          style={[
            styles.smallBtn,
            {
              borderWidth: 1,
              borderColor: theme.accent,
              backgroundColor: theme.surfaceRaised,
            },
          ]}
          accessibilityLabel={`Play and project ${entry.title} lyrics`}
        >
          <Text style={[styles.smallBtnText, { color: theme.accent }]}>⛶</Text>
        </Pressable>
        <Pressable
          onPress={() => handlePlayNext(entry)}
          style={[
            styles.smallBtn,
            {
              borderWidth: 1,
              borderColor: theme.border,
              backgroundColor: theme.surfaceRaised,
            },
          ]}
          accessibilityLabel={`Play ${entry.title} next`}
        >
          <Text style={[styles.smallBtnText, { color: theme.text }]}>+ Next</Text>
        </Pressable>
        <Pressable
          onPress={() => handleAddToQueue(entry)}
          style={[
            styles.smallBtn,
            {
              borderWidth: 1,
              borderColor: theme.border,
              backgroundColor: theme.surfaceRaised,
            },
          ]}
          accessibilityLabel={`Add ${entry.title} to queue`}
        >
          <Text style={[styles.smallBtnText, { color: theme.text }]}>+ Queue</Text>
        </Pressable>
        {isSignedInAccount ? (
          <Pressable
            onPress={() => setAddToPlaylistEntry(entry)}
            style={[
              styles.smallBtn,
              {
                borderWidth: 1,
                borderColor: theme.border,
                backgroundColor: theme.surfaceRaised,
              },
            ]}
            accessibilityLabel={`Add ${entry.title} to playlist`}
          >
            <Text style={[styles.smallBtnText, { color: theme.text }]}>+ Playlist</Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => openSuggestChangeForEntry(entry)}
          style={[
            styles.smallBtn,
            {
              borderWidth: 1,
              borderColor: theme.border,
              backgroundColor: theme.surfaceRaised,
            },
          ]}
          accessibilityLabel={`Suggest change for ${entry.title}`}
        >
          <Text style={[styles.smallBtnText, { color: theme.text }]}>✎ Suggest Change</Text>
        </Pressable>
      </>
    );
  }

  function renderTrackRow(
    entry: BhajanIndexEntry,
    options?: {
      badge?: string | null;
      keyPrefix?: string;
      onPressRow?: () => void;
    },
  ) {
    const liked = likedSet.has(entry.id);
    const isCurrent = Boolean(streamSessionActive && activeStreamEntry?.id === entry.id);
    const metaLine =
      [
        entry.deity,
        entry.language,
        entry.ragaName,
        entry.beat,
        entry.tempo,
        `${entry.recordingCount} audio`,
      ]
        .filter(Boolean)
        .join(' · ') || 'Bhajan';
    return (
      <View
        key={`${options?.keyPrefix || 'mob-row'}-${entry.id}`}
        style={[
          styles.trackRow,
          {
            backgroundColor: isCurrent
              ? withHexAlpha(theme.surfaceRaised, 0.78)
              : withHexAlpha(theme.bg, 0.66),
            borderColor: isCurrent ? theme.accent : theme.border,
          },
        ]}
      >
        <Pressable
          onPress={options?.onPressRow ?? (() => playEntryInStream(entry))}
          style={styles.trackRowMain}
          accessibilityLabel={`Play ${entry.title}`}
        >
          <View
            style={[
              styles.trackRowIcon,
              {
                backgroundColor: isCurrent ? theme.accent : theme.surface,
                borderColor: isCurrent ? theme.accent : theme.border,
              },
            ]}
          >
            <Text
              style={{
                color: isCurrent ? theme.accentText : theme.accent,
                fontSize: 12,
                fontWeight: '800',
              }}
            >
              {isCurrent ? '♫' : '▶'}
            </Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={styles.trackRowTitleLine}>
              <Text
                numberOfLines={1}
                style={[styles.trackRowTitle, { color: theme.text, flexShrink: 1 }]}
              >
                {entry.title}
              </Text>
              {options?.badge ? (
                <View style={[styles.badge, { backgroundColor: theme.chipBg }]}>
                  <Text style={[styles.badgeText, { color: theme.text }]}>{options.badge}</Text>
                </View>
              ) : null}
            </View>
            <Text numberOfLines={1} style={[styles.listMeta, { color: theme.textMuted }]}>
              {metaLine}
            </Text>
          </View>
        </Pressable>
        <View style={styles.trackRowActions}>
          {renderQueueButtons(entry)}
          {isSignedInAccount && (
            <Pressable
              onPress={() => handleToggleLike(entry.id)}
              style={[
                styles.compactActionBtn,
                {
                  borderWidth: 1,
                  borderColor: liked ? theme.accent : theme.border,
                  backgroundColor: theme.surfaceRaised,
                },
              ]}
              accessibilityLabel={liked ? `Unlike ${entry.title}` : `Like ${entry.title}`}
            >
              <Text style={[styles.compactActionText, { color: liked ? theme.accent : theme.text }]}>
                {liked ? '♥' : '♡'}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
    );
  }

  function renderRecommendationCard(rec: BhajanRecommendation, extraCardStyle?: ViewStyle) {
    const liked = likedSet.has(rec.entry.id);
    const isCurrent = Boolean(streamSessionActive && activeStreamEntry?.id === rec.entry.id);
    return (
      <View
        key={rec.entry.id}
        style={[
          styles.recCard,
          extraCardStyle,
          {
            backgroundColor: isCurrent
              ? withHexAlpha(theme.surfaceRaised, 0.78)
              : withHexAlpha(theme.surface, 0.72),
            borderColor: isCurrent ? theme.accent : theme.border,
          },
        ]}
      >
        <View style={styles.chipWrap}>
          {rec.reasons.slice(0, 2).map((reason) => (
            <View
              key={reason}
              style={[styles.badge, { backgroundColor: theme.badgeSuccessBg }]}
            >
              <Text style={[styles.badgeText, { color: theme.badgeSuccessText }]}>{reason}</Text>
            </View>
          ))}
        </View>
        <Text style={[styles.listTitle, { color: theme.text }]}>{rec.entry.title}</Text>
        <Text style={[styles.listMeta, { color: theme.textMuted }]}>
          {[rec.entry.deity, rec.entry.ragaName, rec.entry.beat, `${rec.entry.recordingCount} audio`]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        <View style={styles.recActionsRow}>
          <Pressable
            onPress={() => playEntryInStream(rec.entry)}
            style={[styles.smallBtn, { backgroundColor: theme.accent }]}
          >
            <Text style={[styles.smallBtnText, { color: theme.accentText }]}>
              {isCurrent ? '♫ Playing' : '▶ Play'}
            </Text>
          </Pressable>
          {renderQueueButtons(rec.entry)}
          {isSignedInAccount && (
            <Pressable
              onPress={() => handleToggleLike(rec.entry.id)}
              style={[
                styles.smallBtn,
                {
                  borderWidth: 1,
                  borderColor: liked ? theme.accent : theme.border,
                  backgroundColor: theme.surfaceRaised,
                },
              ]}
            >
              <Text style={[styles.smallBtnText, { color: liked ? theme.accent : theme.text }]}>
                {liked ? '♥ Liked' : '♡ Like'}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
    );
  }
  const activeStreamLiked = activeStreamEntry ? likedSet.has(activeStreamEntry.id) : false;
  const streamLyricsSets = useMemo(
    () => resolveBhajanLyricsSets(activeStreamBhajan),
    [activeStreamBhajan],
  );
  const openSuggestChangeForEntry = (entry: BhajanIndexEntry) => {
    const cached = bhajanCache[entry.id];
    const target: Bhajan = cached ?? {
      id: entry.id,
      slug: entry.slug,
      title: entry.title,
      deity: entry.deity ?? null,
      language: entry.language ?? null,
      raga: entry.ragaName ? { name: entry.ragaName } : null,
      beat: entry.beat ?? null,
      tempo: entry.tempo ?? null,
      lyricsSets: [],
      glossary: [],
      recordings: [],
      lyricsMissing: entry.lyricsMissing,
      metadataSource: entry.metadataSource,
    };
    setSuggestModalInitialMode('lyric_correction');
    setSuggestModalInitialScript(null);
    setSuggestModalPrefillTitle('');
    setSuggestLyricsBhajan(target);
    setSuggestModalOpen(true);
    if (!cached) {
      void ensureDetailForSlideshow(entry.id).then((loaded) => {
        if (loaded) setSuggestLyricsBhajan(loaded);
      });
    }
  };

  const openAddNewBhajanModal = (prefillTitle = '') => {
    setSuggestModalInitialMode('new_bhajan');
    setSuggestModalInitialScript(null);
    setSuggestModalPrefillTitle(prefillTitle.trim());
    setSuggestLyricsBhajan(null);
    setSuggestModalOpen(true);
  };

  const openSuggestLyricsForActive = (
    preferredMode: 'lyric_correction' | 'alternate_lyrics' = 'lyric_correction',
    targetScript?: LyricsScriptKind,
  ) => {
    const target: Bhajan | null =
      activeStreamBhajan ??
      (activeStreamEntry
        ? {
            id: activeStreamEntry.id,
            slug: activeStreamEntry.slug,
            title: activeStreamEntry.title,
            deity: activeStreamEntry.deity ?? null,
            language: activeStreamEntry.language ?? null,
            raga: activeStreamEntry.ragaName ? { name: activeStreamEntry.ragaName } : null,
            beat: activeStreamEntry.beat ?? null,
            tempo: activeStreamEntry.tempo ?? null,
            lyricsSets: [],
            glossary: [],
            recordings: [],
            lyricsMissing: true,
            metadataSource: activeStreamEntry.metadataSource,
          }
        : null);
    if (target) {
      setSuggestModalInitialMode(preferredMode);
      setSuggestModalInitialScript(targetScript ?? null);
      setSuggestModalPrefillTitle('');
      setSuggestLyricsBhajan(target);
      setSuggestModalOpen(true);
    }
  };
  const safeStreamLyricsIdx =
    streamLyricsSets.length > 0 ? Math.min(miniLyricsSetIdx, streamLyricsSets.length - 1) : 0;
  const activeStreamLyricsSet = streamLyricsSets[safeStreamLyricsIdx] ?? null;
  const streamScriptFallbackNotice = getPreferredScriptFallbackNotice(
    streamLyricsSets,
    practicePrefs.preferredScript,
  );
  const streamLyricsLines = activeStreamLyricsSet?.lines ?? [];
  const hasStreamLyrics = streamLyricsLines.some((line) => line.trim().length > 0);
  const miniStreamMetaLine = [
    activeStreamEntry?.deity,
    activeStreamEntry?.language || activeStreamBhajan?.language,
    activeStreamEntry?.ragaName || activeStreamBhajan?.raga?.name,
    activeStreamEntry?.beat || activeStreamBhajan?.beat || activeStreamBhajan?.tala,
    activeStreamBhajan?.gentsPitch?.raw ? `G: ${activeStreamBhajan.gentsPitch.raw}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const renderRelatedLanguageNotes = useCallback(
    (relatedVersions: Bhajan['relatedLanguageVersions'], compact = false) => {
      if (!relatedVersions?.length) return null;
      return (
        <View
          style={{
            marginTop: compact ? 8 : 10,
            paddingTop: compact ? 6 : 8,
            borderTopWidth: 1,
            borderTopColor: theme.border,
            gap: 4,
          }}
        >
          {relatedVersions.map((ver) => (
            <Text
              key={ver.bhajanId}
              style={{
                color: theme.textMuted,
                fontSize: compact ? 12 : 13,
                lineHeight: compact ? 17 : 19,
              }}
            >
              {ver.language && ver.language !== 'Alternate'
                ? `Note: The ${ver.language} version of this bhajan is `
                : 'Note: Another language version of this bhajan is '}
              <Text
                onPress={() => void openBhajanById(ver.bhajanId)}
                style={{
                  color: theme.accent,
                  fontWeight: '700',
                  textDecorationLine: 'underline',
                }}
              >
                here
              </Text>
              .
            </Text>
          ))}
        </View>
      );
    },
    [openBhajanById, theme.accent, theme.border, theme.textMuted],
  );

  useEffect(() => {
    setMiniLyricsSetIdx(pickPreferredLyricsSetIndex(streamLyricsSets, practicePrefs.preferredScript));
  }, [activeStreamBhajan?.id, activeStreamEntry?.id, practicePrefs.preferredScript, streamLyricsSets]);

  useEffect(() => {
    miniLyricsScrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [activeStreamEntry?.id, safeStreamLyricsIdx]);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]}>
      <StatusBar style={theme.mode === 'dark' ? 'light' : 'dark'} />
      <SketchBackdrop sketchId={activeSketchId} theme={theme} variant="page" />

      {/* Header */}
      <View
        style={[
          styles.header,
          isPhoneLandscape && styles.headerLandscape,
          { backgroundColor: theme.surface, borderBottomColor: theme.border },
        ]}
      >
        <Pressable
          onPress={() => setBrandMenuOpen(true)}
          style={styles.headerBrand}
          accessibilityRole="button"
          accessibilityLabel="bhaJamISai menu — About Us, Contact Us, Privacy Policy"
        >
          <Image
            source={BRAND_ICON_ASSETS[theme.brandIcon]}
            style={styles.brandIcon}
            accessibilityIgnoresInvertColors
          />
          {windowWidth > 360 && (
            <Text numberOfLines={1} style={[styles.brandTitle, { color: theme.text }]}>
              bhaJamISai
            </Text>
          )}
          <Text
            accessible={false}
            importantForAccessibility="no"
            style={[styles.brandMenuCaret, { color: theme.textMuted }]}
          >
            ▾
          </Text>
        </Pressable>
        <View style={styles.headerActions}>
          <Pressable
            onPress={() => setThemePickerOpen(true)}
            accessibilityLabel={`Choose devotional theme palette. Current: ${theme.name}`}
            style={[
              styles.modeButton,
              styles.headerCompactBtn,
              styles.themeHeaderBtn,
              { backgroundColor: theme.surfaceRaised, borderColor: theme.border },
            ]}
          >
            <View style={styles.themeHeaderSwatches}>
              <View
                style={[
                  styles.themeHeaderDot,
                  { backgroundColor: theme.bg, borderColor: theme.borderStrong },
                ]}
              />
              <View
                style={[
                  styles.themeHeaderDot,
                  styles.themeHeaderDotOverlap,
                  { backgroundColor: theme.accent, borderColor: theme.borderStrong },
                ]}
              />
            </View>
          </Pressable>
          <Pressable
            onPress={() => {
              void refreshCloudCatalog();
              void pullLatestMobileCloudProfile(true);
            }}
            disabled={syncingIndex}
            style={[
              styles.modeButton,
              styles.headerCompactBtn,
              { backgroundColor: theme.surfaceRaised, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.modeButtonText, { color: theme.text }]}>
              {syncingIndex ? 'Syncing...' : 'Sync'}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setAccountModalOpen(true)}
            accessibilityLabel={
              authUser ? `Open account settings for ${authUser.name}` : 'Sign in to bhaJamISai'
            }
            style={[
              styles.modeButton,
              styles.headerCompactBtn,
              styles.accountHeaderBtn,
              {
                backgroundColor: authUser ? theme.accent : theme.surfaceRaised,
                borderColor: authUser ? theme.accent : theme.border,
              },
            ]}
          >
            {authUser ? (
              <>
                {windowWidth > 440 && (
                  <View
                    style={[
                      styles.accountHeaderAvatar,
                      { backgroundColor: theme.bg, borderColor: theme.accentText },
                    ]}
                  >
                    <Text style={[styles.accountHeaderAvatarText, { color: theme.accent }]}>
                      {getUserInitials(authUser.name, authUser.email)}
                    </Text>
                  </View>
                )}
                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  style={[
                    styles.modeButtonText,
                    { color: theme.accentText, maxWidth: isPhoneLandscape ? 86 : 64 },
                  ]}
                >
                  {extractFirstName(authUser.name, authUser.email) || 'Account'}
                </Text>
                <View
                  style={[
                    styles.accountSyncDot,
                    { backgroundColor: syncStatus === 'syncing' ? '#f59e0b' : '#22c55e' },
                  ]}
                />
              </>
            ) : (
              <Text style={[styles.modeButtonText, { color: theme.text }]}>Sign In</Text>
            )}
          </Pressable>
        </View>
      </View>

      {offlineNotice ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 14,
            paddingVertical: 6,
            borderBottomWidth: 1,
            borderBottomColor: theme.border,
            backgroundColor: theme.surfaceRaised,
          }}
        >
          <Text numberOfLines={1} style={{ color: theme.textMuted, fontSize: 12, flex: 1 }}>
            {offlineNotice}
          </Text>
          <Pressable onPress={() => setOfflineNotice(null)} hitSlop={8}>
            <Text style={{ color: theme.accent, fontSize: 12, fontWeight: '700' }}>Dismiss</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Main Content + Single Persistent Stream Player Slot (reordered visually on Stream tab without unmounting!) */}
      <View
        style={{
          flex: 1,
          flexDirection:
            activeTab === 'stream'
              ? isPhoneLandscape
                ? 'row-reverse'
                : 'column-reverse'
              : 'column',
        }}
      >
        <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.container}>
          {/* HOME TAB */}
          {activeTab === 'home' && (
            <View style={styles.sectionStack}>
              <View
                style={[
                  styles.greetingBanner,
                  { backgroundColor: withHexAlpha(theme.surface, 0.72), borderColor: theme.border },
                ]}
              >
                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  style={[styles.greetingTitle, { color: theme.text, flex: 1 }]}
                >
                  {formatDevotionalGreeting(authUser?.name, authUser?.email)}
                </Text>
                <View style={styles.greetingActionsRow}>
                  <Pressable
                    onPress={() => {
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
                        setStreamDeity(
                          homeSelectedDeities.length === 1 ? homeSelectedDeities[0] : 'All',
                        );
                        setStreamRaga(
                          homeSelectedRagas.length === 1 ? homeSelectedRagas[0] : '',
                        );
                        setStreamTempo(
                          homeSelectedTempos.length === 1 ? homeSelectedTempos[0] : '',
                        );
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
                      setActiveTab('stream');
                    }}
                    accessibilityLabel={
                      homeSelectedCount > 0
                        ? `Start Radio stream matching ${homeIntentMatchCount ?? 0} bhajans`
                        : 'Start Radio stream'
                    }
                    style={[
                      styles.greetingActionPill,
                      homeSelectedCount > 0
                        ? { borderColor: theme.accent, backgroundColor: theme.accent }
                        : { borderColor: theme.accent, backgroundColor: theme.surfaceRaised },
                    ]}
                  >
                    <RadioWaveIcon
                      size={15}
                      waveColor={homeSelectedCount > 0 ? theme.accentText : theme.text}
                      accentColor={homeSelectedCount > 0 ? theme.accentText : theme.accent}
                    />
                    <Text
                      style={[
                        styles.greetingActionText,
                        { color: homeSelectedCount > 0 ? theme.accentText : theme.text },
                      ]}
                    >
                      {homeSelectedCount > 0 ? `Radio (${homeIntentMatchCount ?? 0})` : 'Radio'}
                    </Text>
                  </Pressable>
                  {canShowForYou && (
                    <Pressable
                      onPress={() => {
                        setTempPlaylist(null);
                        setActiveUserEntry(null);
                        setStreamLanguages([]);
                        setStreamDeities([]);
                        setStreamRagas([]);
                        setStreamTempos([]);
                        setStreamMode('for_you');
                        setStreamSeed((s) => createRandomShuffleSeed(s));
                        setStreamSessionActive(true);
                        setActiveTab('stream');
                      }}
                      accessibilityLabel="Play For You stream"
                      style={[
                        styles.greetingActionPill,
                        { borderColor: '#15803d', backgroundColor: '#15803d' },
                      ]}
                    >
                      <Text style={[styles.greetingActionText, { color: '#FFFFFF' }]}>✨ For You</Text>
                    </Pressable>
                  )}
                  {isSignedInAccount && (
                    <Pressable
                      onPress={() => {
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
                        setActiveTab('stream');
                      }}
                      accessibilityLabel="Play Liked Radio stream"
                      style={[
                        styles.greetingActionPill,
                        { borderColor: theme.border, backgroundColor: theme.surfaceRaised },
                      ]}
                    >
                      <Text style={[styles.greetingActionText, { color: theme.text }]}>
                        ♥ Liked
                      </Text>
                    </Pressable>
                  )}
                </View>
              </View>
              <View
                style={[
                  styles.card,
                  { backgroundColor: withHexAlpha(theme.surface, 0.72), borderColor: theme.border },
                ]}
              >
                <TextInput
                  value={homeQuery}
                  onChangeText={setHomeQuery}
                  placeholder="Search bhajans, ragas, deities, beats, speeds…"
                  placeholderTextColor={theme.textMuted}
                  returnKeyType="search"
                  onSubmitEditing={() => {
                    if (homeSearchResults[0]?.entry) {
                      playEntryInStream(homeSearchResults[0].entry);
                    }
                  }}
                  style={[
                    styles.searchInput,
                    { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text },
                  ]}
                />

                {!deferredHomeQuery.trim() && (
                  <View style={{ gap: 6 }}>
                    <View
                      style={
                        isPhoneLandscape ? styles.intentRowsGridLandscape : styles.intentRowsStack
                      }
                    >
                      <View style={isPhoneLandscape ? styles.intentGridCellLandscape : undefined}>
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          style={styles.chipsRow}
                        >
                          {MOBILE_INTENT_LANGUAGES.map((lang) => {
                            const selected = homeSelectedLanguages.includes(lang.value);
                            return (
                              <Pressable
                                key={`mob-lang-${lang.value}`}
                                onPress={() =>
                                  setHomeSelectedLanguages((prev) =>
                                    toggleFilterValue(prev, lang.value),
                                  )
                                }
                                accessibilityRole="button"
                                accessibilityState={{ selected }}
                                style={[
                                  styles.chipCompact,
                                  { backgroundColor: selected ? theme.accent : theme.chipBg },
                                ]}
                              >
                                <Text
                                  style={{
                                    color: selected ? theme.accentText : theme.text,
                                    fontSize: 11.5,
                                    fontWeight: '600',
                                  }}
                                >
                                  {lang.label}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </ScrollView>
                      </View>

                      <View style={isPhoneLandscape ? styles.intentGridCellLandscape : undefined}>
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          style={styles.chipsRow}
                        >
                          {MOBILE_TEMPO_CHIPS.map((tempo) => {
                            const selected = homeSelectedTempos.includes(tempo.value);
                            return (
                              <Pressable
                                key={`mob-tempo-${tempo.value}`}
                                onPress={() =>
                                  setHomeSelectedTempos((prev) =>
                                    toggleFilterValue(prev, tempo.value),
                                  )
                                }
                                accessibilityRole="button"
                                accessibilityState={{ selected }}
                                style={[
                                  styles.chipCompact,
                                  { backgroundColor: selected ? theme.accent : theme.chipBg },
                                ]}
                              >
                                <Text
                                  style={{
                                    color: selected ? theme.accentText : theme.text,
                                    fontSize: 11.5,
                                    fontWeight: '600',
                                  }}
                                >
                                  {tempo.label}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </ScrollView>
                      </View>

                      <View style={isPhoneLandscape ? styles.intentGridCellLandscape : undefined}>
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          style={styles.chipsRow}
                        >
                          {MOBILE_DEITY_CHIPS.map((deity) => {
                            const selected = homeSelectedDeities.includes(deity);
                            return (
                              <Pressable
                                key={`mob-deity-${deity}`}
                                onPress={() =>
                                  setHomeSelectedDeities((prev) => toggleFilterValue(prev, deity))
                                }
                                accessibilityRole="button"
                                accessibilityState={{ selected }}
                                style={[
                                  styles.chipCompact,
                                  { backgroundColor: selected ? theme.accent : theme.chipBg },
                                ]}
                              >
                                <Text
                                  style={{
                                    color: selected ? theme.accentText : theme.text,
                                    fontSize: 11.5,
                                    fontWeight: '600',
                                  }}
                                >
                                  {deity}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </ScrollView>
                      </View>

                      <View style={isPhoneLandscape ? styles.intentGridCellLandscape : undefined}>
                        <ScrollView
                          horizontal
                          showsHorizontalScrollIndicator={false}
                          style={styles.chipsRow}
                        >
                          {MOBILE_RAGA_CHIPS.map((raga) => {
                            const selected = homeSelectedRagas.includes(raga.value);
                            return (
                              <Pressable
                                key={`mob-raga-${raga.value}`}
                                onPress={() =>
                                  setHomeSelectedRagas((prev) =>
                                    toggleFilterValue(prev, raga.value),
                                  )
                                }
                                accessibilityRole="button"
                                accessibilityState={{ selected }}
                                style={[
                                  styles.chipCompact,
                                  { backgroundColor: selected ? theme.accent : theme.chipBg },
                                ]}
                              >
                                <Text
                                  style={{
                                    color: selected ? theme.accentText : theme.text,
                                    fontSize: 11.5,
                                    fontWeight: '600',
                                  }}
                                >
                                  {raga.label}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </ScrollView>
                      </View>
                    </View>
                    {homeSelectedCount > 0 && (
                      <View style={styles.homeSelectionBar}>
                        <Text style={[styles.homeSelectionText, { color: theme.textMuted }]}>
                          {homeIntentMatchCount ?? 0}{' '}
                          {homeIntentMatchCount === 1 ? 'bhajan matches' : 'bhajans match'} · Tap Radio above
                        </Text>
                        <Pressable
                          onPress={() => {
                            setHomeSelectedLanguages([]);
                            setHomeSelectedTempos([]);
                            setHomeSelectedDeities([]);
                            setHomeSelectedRagas([]);
                          }}
                          style={[styles.chipCompact, { backgroundColor: theme.chipBg, marginRight: 0 }]}
                        >
                          <Text style={{ color: theme.text, fontSize: 11.5, fontWeight: '600' }}>
                            Clear
                          </Text>
                        </Pressable>
                      </View>
                    )}
                  </View>
                )}

                {deferredHomeQuery.trim().length > 0 && (
                  <View style={styles.sectionStack}>
                    <View style={styles.searchHeaderRow}>
                      <Text style={[styles.statusText, { color: theme.textMuted, flexGrow: 1 }]}>
                        {homeSearchTotal > 0
                          ? `Showing ${homeSearchResults.length} of ${homeSearchTotal} ${
                              homeSearchTotal === 1 ? 'match' : 'matches'
                            }`
                          : homeCloseResults.length > 0
                            ? `No exact matches found for "${deferredHomeQuery.trim()}".`
                            : `No exact matches found for "${deferredHomeQuery.trim()}". Try another spelling, deity, raga, beat, or language.`}
                      </Text>
                      <View style={styles.searchActionWrap}>
                        {homeSearchTotal === 0 && (
                          <Pressable
                            onPress={() => openAddNewBhajanModal(deferredHomeQuery.trim())}
                            style={[styles.smallBtn, { backgroundColor: theme.accent }]}
                            accessibilityLabel="Add this bhajan"
                          >
                            <Text style={[styles.smallBtnText, { color: theme.accentText }]}>
                              + Add this bhajan
                            </Text>
                          </Pressable>
                        )}
                        {mainPlaylistEntries.length > 0 && (
                          <>
                            <Pressable
                              onPress={() =>
                                startTemporaryPlaylist(mainPlaylistLabel, mainPlaylistEntries)
                              }
                              style={[styles.smallBtn, { backgroundColor: theme.accent }]}
                              accessibilityLabel={`Play as Playlist (${mainPlaylistEntries.length}) for search results`}
                            >
                              <Text style={[styles.smallBtnText, { color: theme.accentText }]}>
                                ▶ Play as Playlist ({mainPlaylistEntries.length})
                              </Text>
                            </Pressable>
                            <Pressable
                              onPress={() =>
                                openSlideshowForEntries(mainPlaylistLabel, mainPlaylistEntries, 0)
                              }
                              style={[
                                styles.smallBtn,
                                {
                                  borderWidth: 1,
                                  borderColor: theme.border,
                                  backgroundColor: theme.surfaceRaised,
                                },
                              ]}
                            >
                              <Text style={[styles.smallBtnText, { color: theme.text }]}>
                                Slideshow
                              </Text>
                            </Pressable>
                            <Pressable
                              onPress={() =>
                                void shareMobilePlaylistItems(
                                  mainPlaylistLabel,
                                  mainPlaylistEntries.slice(0, 200).map((e) => ({
                                    bhajanId: e.id,
                                    titleFallback: e.title,
                                  })),
                                )
                              }
                              style={[
                                styles.smallBtn,
                                {
                                  borderWidth: 1,
                                  borderColor: theme.border,
                                  backgroundColor: theme.surfaceRaised,
                                },
                              ]}
                              accessibilityLabel="Share search playlist"
                            >
                              <Text style={[styles.smallBtnText, { color: theme.text }]}>
                                ↗ Share
                              </Text>
                            </Pressable>
                            <Pressable
                              onPress={() =>
                                setSaveSetlistDraft({
                                  title: mainPlaylistLabel.slice(0, 120),
                                  occasion: '',
                                  items: mainPlaylistEntries.slice(0, 200).map((e) => ({
                                    bhajanId: e.id,
                                    titleFallback: e.title,
                                  })),
                                })
                              }
                              style={[
                                styles.smallBtn,
                                {
                                  borderWidth: 1,
                                  borderColor: theme.border,
                                  backgroundColor: theme.surfaceRaised,
                                },
                              ]}
                            >
                              <Text style={[styles.smallBtnText, { color: theme.text }]}>
                                Save Setlist
                              </Text>
                            </Pressable>
                          </>
                        )}
                        {homeSearchTotal > 8 && (
                          <>
                            {homeSearchResults.length < Math.min(homeSearchTotal, 48) && (
                              <Pressable
                                onPress={() =>
                                  setHomeSearchLimit((prev) => Math.min(prev + 12, 48))
                                }
                                style={[
                                  styles.smallBtn,
                                  {
                                    borderWidth: 1,
                                    borderColor: theme.border,
                                    backgroundColor: theme.surfaceRaised,
                                  },
                                ]}
                              >
                                <Text style={[styles.smallBtnText, { color: theme.text }]}>
                                  Show more
                                </Text>
                              </Pressable>
                            )}
                            {homeSearchLimit > 8 && (
                              <Pressable
                                onPress={() => setHomeSearchLimit(8)}
                                style={[
                                  styles.smallBtn,
                                  {
                                    borderWidth: 1,
                                    borderColor: theme.border,
                                    backgroundColor: theme.surfaceRaised,
                                  },
                                ]}
                              >
                                <Text style={[styles.smallBtnText, { color: theme.text }]}>
                                  Show fewer
                                </Text>
                              </Pressable>
                            )}
                          </>
                        )}
                      </View>
                    </View>

                    {homeSearchResults.map((match) =>
                      renderTrackRow(match.entry, {
                        badge: formatSearchMatchBadge(match.matchedField),
                        keyPrefix: 'mob-search',
                      }),
                    )}

                    {homeSearchTotal > 0 && (
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: 8,
                          paddingTop: 8,
                          marginTop: 4,
                          borderTopWidth: 1,
                          borderTopColor: theme.border,
                        }}
                      >
                        <Text style={[styles.metaLine, { color: theme.textMuted }]}>
                          Not finding “{deferredHomeQuery.trim()}”?
                        </Text>
                        <Pressable
                          onPress={() => openAddNewBhajanModal(deferredHomeQuery.trim())}
                          style={[
                            styles.smallBtn,
                            {
                              borderWidth: 1,
                              borderColor: theme.accent,
                              backgroundColor: theme.surfaceRaised,
                            },
                          ]}
                          accessibilityLabel="Add this bhajan"
                        >
                          <Text style={[styles.smallBtnText, { color: theme.accent }]}>
                            + Add this bhajan
                          </Text>
                        </Pressable>
                      </View>
                    )}

                    {homeSearchTotal > 0 && homeRagaResults.length > 0 && (
                      <View
                        style={[
                          styles.secondarySearchBox,
                          { backgroundColor: theme.surfaceRaised, borderColor: theme.border },
                        ]}
                      >
                        <View style={styles.searchHeaderRow}>
                          <View style={{ flex: 1, minWidth: 180 }}>
                            <Text style={[styles.secondarySearchHeading, { color: theme.text }]}>
                              You may also like these Bhajans in the same Raga
                            </Text>
                            {(homeRagaContext || homeTotalRagaMatches > homeRagaResults.length) ? (
                              <Text style={[styles.secondarySearchSub, { color: theme.textMuted }]}>
                                {[
                                  homeRagaContext,
                                  homeTotalRagaMatches > homeRagaResults.length
                                    ? `Showing ${homeRagaResults.length} of ${homeTotalRagaMatches}`
                                    : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </Text>
                            ) : null}
                          </View>
                          {sameRagaPlaylistEntries.length > 0 && (
                            <Pressable
                              onPress={() =>
                                startTemporaryPlaylist(sameRagaPlaylistLabel, sameRagaPlaylistEntries)
                              }
                              style={[styles.smallBtn, { backgroundColor: theme.accent }]}
                              accessibilityLabel={`Play as Playlist (${sameRagaPlaylistEntries.length}) for same Raga bhajans`}
                            >
                              <Text style={[styles.smallBtnText, { color: theme.accentText }]}>
                                ▶ Play as Playlist ({sameRagaPlaylistEntries.length})
                              </Text>
                            </Pressable>
                          )}
                        </View>
                        <View style={styles.secondarySearchList}>
                          {homeRagaResults.map((item, idx) => {
                            const { entry } = item;
                            const liked = likedSet.has(entry.id);
                            return (
                              <Pressable
                                key={entry.id}
                                onPress={() => playEntryInStream(entry)}
                                style={[
                                  styles.secondarySearchRow,
                                  idx > 0 && {
                                    borderTopWidth: 1,
                                    borderTopColor: theme.border,
                                  },
                                ]}
                              >
                                <View style={{ flex: 1, minWidth: 0 }}>
                                  <Text
                                    style={[styles.secondaryRowTitle, { color: theme.text }]}
                                    numberOfLines={2}
                                  >
                                    {entry.title}
                                  </Text>
                                  <Text
                                    style={[styles.secondaryRowMeta, { color: theme.textMuted }]}
                                    numberOfLines={1}
                                  >
                                    Raga: {item.ragaLabel}
                                  </Text>
                                </View>
                                <View style={styles.secondaryRowActions}>
                                  <Pressable
                                    onPress={() => playEntryInStream(entry)}
                                    style={[
                                      styles.compactActionBtn,
                                      { backgroundColor: theme.accent },
                                    ]}
                                    accessibilityLabel={`Play ${entry.title}`}
                                  >
                                    <Text
                                      style={[styles.compactActionText, { color: theme.accentText }]}
                                    >
                                      ▶
                                    </Text>
                                  </Pressable>
                                  {isSignedInAccount && (
                                    <Pressable
                                      onPress={() => handleToggleLike(entry.id)}
                                      style={[
                                        styles.compactActionBtn,
                                        {
                                          borderWidth: 1,
                                          borderColor: theme.border,
                                          backgroundColor: theme.bg,
                                        },
                                      ]}
                                      accessibilityLabel={
                                        liked ? `Unlike ${entry.title}` : `Like ${entry.title}`
                                      }
                                    >
                                      <Text style={[styles.compactActionText, { color: theme.text }]}>
                                        {liked ? '♥' : '♡'}
                                      </Text>
                                    </Pressable>
                                  )}
                                </View>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    )}

                    {homeSearchTotal === 0 && homeCloseResults.length > 0 && (
                      <View
                        style={[
                          styles.secondarySearchBox,
                          { backgroundColor: theme.surfaceRaised, borderColor: theme.border },
                        ]}
                      >
                        <Text style={[styles.secondarySearchHeading, { color: theme.text }]}>
                          Close enough results
                        </Text>
                        <Text style={[styles.secondarySearchSub, { color: theme.textMuted }]}>
                          Bhajans matching two or more words or a similar spelling
                        </Text>
                        <View style={styles.secondarySearchList}>
                          {homeCloseResults.map((item, idx) => {
                            const { entry } = item;
                            const liked = likedSet.has(entry.id);
                            const metaLine = [
                              item.closeReason,
                              entry.ragaName ? `Raga: ${entry.ragaName.replace(/^[~\s]+/, '')}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ');
                            return (
                              <Pressable
                                key={entry.id}
                                onPress={() => playEntryInStream(entry)}
                                style={[
                                  styles.secondarySearchRow,
                                  idx > 0 && {
                                    borderTopWidth: 1,
                                    borderTopColor: theme.border,
                                  },
                                ]}
                              >
                                <View style={{ flex: 1, minWidth: 0 }}>
                                  <Text
                                    style={[styles.secondaryRowTitle, { color: theme.text }]}
                                    numberOfLines={2}
                                  >
                                    {entry.title}
                                  </Text>
                                  {metaLine ? (
                                    <Text
                                      style={[styles.secondaryRowMeta, { color: theme.textMuted }]}
                                      numberOfLines={1}
                                    >
                                      {metaLine}
                                    </Text>
                                  ) : null}
                                </View>
                                <View style={styles.secondaryRowActions}>
                                  <Pressable
                                    onPress={() => playEntryInStream(entry)}
                                    style={[
                                      styles.compactActionBtn,
                                      { backgroundColor: theme.accent },
                                    ]}
                                    accessibilityLabel={`Play ${entry.title}`}
                                  >
                                    <Text
                                      style={[styles.compactActionText, { color: theme.accentText }]}
                                    >
                                      ▶
                                    </Text>
                                  </Pressable>
                                  {isSignedInAccount && (
                                    <Pressable
                                      onPress={() => handleToggleLike(entry.id)}
                                      style={[
                                        styles.compactActionBtn,
                                        {
                                          borderWidth: 1,
                                          borderColor: theme.border,
                                          backgroundColor: theme.bg,
                                        },
                                      ]}
                                      accessibilityLabel={
                                        liked ? `Unlike ${entry.title}` : `Like ${entry.title}`
                                      }
                                    >
                                      <Text style={[styles.compactActionText, { color: theme.text }]}>
                                        {liked ? '♥' : '♡'}
                                      </Text>
                                    </Pressable>
                                  )}
                                </View>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    )}
                  </View>
                )}
              </View>

              {isSignedInAccount && !deferredHomeQuery.trim() && (
                <MobileMyPlaylistsShelf
                  playlists={savedSetlists}
                  loading={loadingSetlists}
                  theme={theme}
                  onCreatePlaylist={(title, occasion) =>
                    handleCreatePersonalPlaylist(title, occasion)
                  }
                  onOpenPlaylist={(pl) => setOpenPlaylistId(pl.id)}
                  onPlayPlaylist={(pl) => handlePlaySetlist(pl)}
                />
              )}

              {isSignedInAccount && !deferredHomeQuery.trim() && recentlyPlayedEntries.length > 0 && (
                <View style={styles.sectionStack}>
                  <View style={styles.sectionHeaderRow}>
                    <Text style={[styles.sectionHeading, { color: theme.text }]}>
                      Jump Back In
                    </Text>
                    <Pressable onPress={handleClearRecentlyPlayed}>
                      <Text style={[styles.smallBtnText, { color: theme.textMuted }]}>
                        Clear
                      </Text>
                    </Pressable>
                  </View>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.recentHorizontalRow}
                  >
                    {recentlyPlayedEntries.map((entry) => (
                      <Pressable
                        key={`mob-recent-${entry.id}`}
                        onPress={() => playEntryInStream(entry)}
                        style={[
                          styles.recentTile,
                          {
                            backgroundColor: withHexAlpha(theme.surface, 0.72),
                            borderColor: theme.border,
                          },
                        ]}
                      >
                        <Text numberOfLines={1} style={[styles.recentTileTitle, { color: theme.text }]}>
                          ▶ {entry.title}
                        </Text>
                        <Text numberOfLines={1} style={[styles.listMeta, { color: theme.textMuted }]}>
                          {[entry.deity, entry.ragaName].filter(Boolean).join(' · ') || 'Bhajan'}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>
              )}

              {ragaShelves.map((shelf) => (
                <View key={shelf.ragaName} style={styles.sectionStack}>
                  <View style={styles.sectionHeaderRow}>
                    <Text style={[styles.sectionHeading, { color: theme.text }]}>
                      Because You Liked Raga {shelf.ragaName}
                    </Text>
                    <Pressable
                      onPress={() => {
                        setTempPlaylist(null);
                        setActiveUserEntry(null);
                        setStreamLanguage('all');
                        setStreamRaga(shelf.ragaName);
                        setStreamDeity('All');
                        setStreamBeat('');
                        setStreamTempo('');
                        setStreamMode('discovery');
                        setStreamSeed((s) => createRandomShuffleSeed(s));
                        setStreamSessionActive(true);
                        setActiveTab('stream');
                      }}
                      style={[
                        styles.smallBtn,
                        {
                          borderWidth: 1,
                          borderColor: theme.border,
                          backgroundColor: theme.surface,
                        },
                      ]}
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>Stream Raga</Text>
                    </Pressable>
                  </View>
                  {shelf.items.slice(0, 4).map((rec) => renderRecommendationCard(rec))}
                </View>
              ))}

              <View style={styles.sectionStack}>
                <View style={styles.sectionHeaderRow}>
                  <Text style={[styles.sectionHeading, { color: theme.text, flex: 1 }]}>
                    {likedEntries.length > 0
                      ? 'Recommended Based on Your Likes'
                      : 'Here are some bhajans to explore'}
                  </Text>
                  <Pressable
                    onPress={() => setHomeDiscoverSeed((s) => createRandomShuffleSeed(s))}
                    accessibilityLabel="Reshuffle bhajans to explore"
                    style={[
                      styles.smallBtn,
                      styles.exploreReshuffleBtn,
                      {
                        borderWidth: 1,
                        borderColor: theme.border,
                        backgroundColor: theme.surface,
                      },
                    ]}
                  >
                    <Text style={{ fontSize: 14 }}>🔀</Text>
                  </Pressable>
                </View>
                <View style={isPhoneLandscape ? styles.recCardsLandscapeGrid : styles.sectionStack}>
                  {similarRecs
                    .slice(0, 6)
                    .map((rec) =>
                      renderRecommendationCard(
                        rec,
                        isPhoneLandscape ? { width: '49%' } : undefined,
                      ),
                    )}
                </View>
              </View>
            </View>
          )}

          {/* STREAM CONTROLS + 3-TAB NOW PLAYING (Lyrics default / Up Next / Same Raga) */}
          {activeTab === 'stream' && (
            <View style={styles.sectionStack}>
              {tempPlaylist && (
                <View
                  style={[
                    styles.tempPlaylistBanner,
                    { backgroundColor: theme.surface, borderColor: theme.accent },
                  ]}
                >
                  <View style={{ flex: 1, minWidth: 170 }}>
                    <Text style={[styles.tempPlaylistTitle, { color: theme.text }]}>
                      Playlist · {tempPlaylist.label} ({streamQueue.length})
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => {
                      setTempPlaylist(null);
                      setStreamIdx(0);
                    }}
                    style={[
                      styles.smallBtn,
                      {
                        borderWidth: 1,
                        borderColor: theme.border,
                        backgroundColor: theme.surfaceRaised,
                      },
                    ]}
                  >
                    <Text style={[styles.smallBtnText, { color: theme.text }]}>
                      Exit Playlist
                    </Text>
                  </Pressable>
                </View>
              )}

              {(streamMoreOpen || !activeStreamEntry) && (
                <View
                  style={[
                    styles.card,
                    { backgroundColor: withHexAlpha(theme.surface, 0.72), borderColor: theme.border },
                  ]}
                >
                  <View
                    style={[
                      styles.segmentedPillRow,
                      {
                        backgroundColor:
                          Platform.OS === 'android' ? theme.tonalContainer : theme.glassBg,
                        borderColor:
                          Platform.OS === 'android' ? theme.border : theme.glassBorder,
                        borderRadius: Platform.OS === 'android' ? 16 : 999,
                      },
                    ]}
                  >
                    <DevotionalButton
                      theme={theme}
                      variant="pill"
                      size="sm"
                      active={!tempPlaylist && streamMode === 'discovery'}
                      onPress={() => {
                        setTempPlaylist(null);
                        setStreamMode('discovery');
                        setStreamSeed((s) => createRandomShuffleSeed(s));
                      }}
                    >
                      <Text
                        style={[
                          styles.smallBtnText,
                          {
                            color:
                              !tempPlaylist && streamMode === 'discovery'
                                ? theme.accentText
                                : theme.text,
                          },
                        ]}
                      >
                        Random Stream
                      </Text>
                    </DevotionalButton>
                    {canShowForYou && (
                      <DevotionalButton
                        theme={theme}
                        variant="pill"
                        size="sm"
                        active={!tempPlaylist && streamMode === 'for_you'}
                        onPress={() => {
                          setTempPlaylist(null);
                          setStreamMode('for_you');
                          setStreamSeed((s) => createRandomShuffleSeed(s));
                        }}
                      >
                        <Text
                          style={[
                            styles.smallBtnText,
                            {
                              color:
                                !tempPlaylist && streamMode === 'for_you'
                                  ? theme.accentText
                                  : theme.text,
                            },
                          ]}
                        >
                          For You
                        </Text>
                      </DevotionalButton>
                    )}
                    {isSignedInAccount && (
                      <DevotionalButton
                        theme={theme}
                        variant="pill"
                        size="sm"
                        active={!tempPlaylist && streamMode === 'liked_only'}
                        onPress={() => {
                          setTempPlaylist(null);
                          setStreamMode('liked_only');
                        }}
                      >
                        <Text
                          style={[
                            styles.smallBtnText,
                            {
                              color:
                                !tempPlaylist && streamMode === 'liked_only'
                                  ? theme.accentText
                                  : theme.text,
                            },
                          ]}
                        >
                          Liked Radio ({likedSet.size})
                        </Text>
                      </DevotionalButton>
                    )}
                  </View>

                  <View style={styles.heroActions}>
                    <Pressable
                      onPress={() => setStreamAutoPlay((v) => !v)}
                      style={[
                        styles.smallBtn,
                        {
                          backgroundColor: streamAutoPlay ? theme.accent : theme.surfaceRaised,
                          borderWidth: 1,
                          borderColor: theme.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.smallBtnText,
                          { color: streamAutoPlay ? theme.accentText : theme.text },
                        ]}
                      >
                        {streamAutoPlay ? 'Auto: ON' : 'Auto: OFF'}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void shareCurrentMobileBhajan('stream')}
                      style={[
                        styles.smallBtn,
                        { borderWidth: 1, borderColor: theme.border, backgroundColor: theme.bg },
                      ]}
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>↗ Share</Text>
                    </Pressable>
                    <Pressable
                      onPress={() =>
                        openSuggestLyricsForActive(
                          activeStreamLyricsSet && activeStreamLyricsSet.script !== 'roman'
                            ? 'alternate_lyrics'
                            : 'lyric_correction',
                          activeStreamLyricsSet?.script,
                        )
                      }
                      style={[
                        styles.smallBtn,
                        { borderWidth: 1, borderColor: theme.border, backgroundColor: theme.bg },
                      ]}
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>✎ Suggest</Text>
                    </Pressable>
                    {hasCustomStreamFilters && (
                      <Pressable
                        onPress={resetStreamFilters}
                        style={[
                          styles.smallBtn,
                          {
                            borderWidth: 1,
                            borderColor: theme.border,
                            backgroundColor: theme.surfaceRaised,
                          },
                        ]}
                      >
                        <Text style={[styles.smallBtnText, { color: theme.accent }]}>
                          Reset Filters
                        </Text>
                      </Pressable>
                    )}
                    {streamMoreOpen && (
                      <Pressable
                        onPress={() => setStreamMoreOpen(false)}
                        style={[styles.smallBtn, { backgroundColor: theme.accent }]}
                      >
                        <Text style={[styles.smallBtnText, { color: theme.accentText }]}>Done</Text>
                      </Pressable>
                    )}
                  </View>

                {!tempPlaylist && streamMode === 'discovery' && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.chipsRow}
                  >
                    {STREAM_LANGUAGE_OPTIONS.map((lang) => (
                      <Pressable
                        key={`stream-lang-${lang.value}`}
                        onPress={() => {
                          setTempPlaylist(null);
                          setStreamLanguages([]);
                          setStreamLanguage(lang.value);
                        }}
                        style={[
                          styles.chip,
                          {
                            backgroundColor:
                              streamLanguage === lang.value ? theme.accent : theme.chipBg,
                          },
                        ]}
                      >
                        <Text
                          style={{
                            color: streamLanguage === lang.value ? theme.accentText : theme.text,
                            fontSize: 12,
                            fontWeight: '600',
                          }}
                        >
                          {lang.shortLabel}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                )}

                {!tempPlaylist && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.chipsRow}
                  >
                    {deities.map((deity) => (
                      <Pressable
                        key={deity}
                        onPress={() => {
                          setTempPlaylist(null);
                          setStreamDeities([]);
                          setStreamDeity(deity);
                        }}
                        style={[
                          styles.chip,
                          { backgroundColor: streamDeity === deity ? theme.accent : theme.chipBg },
                        ]}
                      >
                        <Text
                          style={{
                            color: streamDeity === deity ? theme.accentText : theme.text,
                            fontSize: 12,
                            fontWeight: '600',
                          }}
                        >
                          {deity}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                )}

                {!tempPlaylist && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.chipsRow}
                  >
                    {STREAM_BEAT_OPTIONS.map((opt) => (
                      <Pressable
                        key={`beat-${opt.value || 'all'}`}
                        onPress={() => {
                          setTempPlaylist(null);
                          setStreamBeat(opt.value);
                        }}
                        style={[
                          styles.chip,
                          { backgroundColor: streamBeat === opt.value ? theme.accent : theme.chipBg },
                        ]}
                      >
                        <Text
                          style={{
                            color: streamBeat === opt.value ? theme.accentText : theme.text,
                            fontSize: 12,
                            fontWeight: '600',
                          }}
                        >
                          {opt.label}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                )}

                {!tempPlaylist && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.chipsRow}
                  >
                    {STREAM_TEMPO_OPTIONS.map((opt) => (
                      <Pressable
                        key={`tempo-${opt.value || 'all'}`}
                        onPress={() => {
                          setTempPlaylist(null);
                          setStreamTempos([]);
                          setStreamTempo(opt.value);
                        }}
                        style={[
                          styles.chip,
                          {
                            backgroundColor:
                              streamTempo === opt.value ? theme.accent : theme.chipBg,
                          },
                        ]}
                      >
                        <Text
                          style={{
                            color: streamTempo === opt.value ? theme.accentText : theme.text,
                            fontSize: 12,
                            fontWeight: '600',
                          }}
                        >
                          {opt.label}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                )}

                {!tempPlaylist && availableRagas.length > 0 && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.chipsRow}
                  >
                    <Pressable
                      onPress={() => {
                        setTempPlaylist(null);
                        setStreamRagas([]);
                        setStreamRaga('');
                      }}
                      style={[
                        styles.chip,
                        { backgroundColor: streamRaga === '' ? theme.accent : theme.chipBg },
                      ]}
                    >
                      <Text
                        style={{
                          color: streamRaga === '' ? theme.accentText : theme.text,
                          fontSize: 12,
                          fontWeight: '600',
                        }}
                      >
                        All Ragas
                      </Text>
                    </Pressable>
                    {availableRagas.slice(0, 15).map((raga) => (
                      <Pressable
                        key={raga}
                        onPress={() => {
                          setTempPlaylist(null);
                          setStreamRagas([]);
                          setStreamRaga(raga);
                        }}
                        style={[
                          styles.chip,
                          { backgroundColor: streamRaga === raga ? theme.accent : theme.chipBg },
                        ]}
                      >
                        <Text
                          style={{
                            color: streamRaga === raga ? theme.accentText : theme.text,
                            fontSize: 12,
                            fontWeight: '600',
                          }}
                        >
                          {raga}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                )}

                  {!activeStreamEntry && (
                    <View style={{ gap: 8 }}>
                      <Text style={[styles.metaLine, { color: theme.textMuted }]}>
                        {streamMode === 'liked_only'
                          ? 'Tap ♥ Like on any bhajan first to listen to your Liked Radio.'
                          : 'No playable bhajans match your current Language/Deity/Raga/Beat/Speed filters.'}
                      </Text>
                      {streamMode !== 'discovery' && (
                        <Pressable
                          onPress={() => {
                            setTempPlaylist(null);
                            setStreamMode('discovery');
                            setStreamSeed((s) => createRandomShuffleSeed(s));
                          }}
                          style={[styles.smallBtn, { backgroundColor: theme.accent, alignSelf: 'flex-start' }]}
                        >
                          <Text style={[styles.smallBtnText, { color: theme.accentText }]}>
                            ▶ Switch to Random Stream
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  )}
                </View>
              )}

              {activeStreamEntry && (
                <View style={styles.sectionStack}>
                  <View
                    style={[
                      styles.segmentedPillRow,
                      {
                        backgroundColor:
                          Platform.OS === 'android' ? theme.tonalContainer : theme.glassBg,
                        borderColor:
                          Platform.OS === 'android' ? theme.border : theme.glassBorder,
                        borderRadius: Platform.OS === 'android' ? 16 : 999,
                      },
                    ]}
                  >
                    {(
                      [
                        ['lyrics', 'Lyrics'],
                        [
                          'up_next',
                          `Up Next (${userQueue.length + Math.max(0, streamQueue.length - safeStreamIdx - 1)})`,
                        ],
                        ['same_raga', `Same Raga (${sameRagaDisplayEntries.length})`],
                      ] as const
                    ).map(([tabKey, label]) => (
                      <DevotionalButton
                        key={tabKey}
                        theme={theme}
                        variant="pill"
                        size="sm"
                        active={nowPlayingTab === tabKey}
                        onPress={() => setNowPlayingTab(tabKey)}
                      >
                        <Text
                          style={[
                            styles.smallBtnText,
                            {
                              color: nowPlayingTab === tabKey ? theme.accentText : theme.text,
                            },
                          ]}
                        >
                          {label}
                        </Text>
                      </DevotionalButton>
                    ))}
                  </View>

                  {nowPlayingTab === 'lyrics' && (
                    <View style={styles.sectionStack}>
                      {streamLoadingDetail && !activeStreamBhajan ? (
                        <SkeletonLyricsBlock theme={theme} />
                      ) : activeStreamLyricsSet?.lines?.length ? (
                        <View style={styles.lyricsBox}>
                          <View style={styles.practiceLyricsToolbar}>
                            {streamLyricsSets.length > 1 ? (
                              <ScrollView
                                horizontal
                                showsHorizontalScrollIndicator={false}
                                style={{ flex: 1 }}
                                contentContainerStyle={{
                                  flexDirection: 'row',
                                  alignItems: 'center',
                                  gap: 6,
                                  paddingVertical: 2,
                                }}
                              >
                                {streamLyricsSets.map((setItem, idx) => (
                                  <DevotionalButton
                                    key={`${setItem.script}-${idx}`}
                                    theme={theme}
                                    variant="pill"
                                    size="sm"
                                    active={idx === safeStreamLyricsIdx}
                                    onPress={() => setMiniLyricsSetIdx(idx)}
                                  >
                                    <Text
                                      style={[
                                        styles.smallBtnText,
                                        {
                                          color:
                                            idx === safeStreamLyricsIdx
                                              ? theme.accentText
                                              : theme.text,
                                        },
                                      ]}
                                    >
                                      {formatLyricsSetLabel(setItem, 'short')}
                                    </Text>
                                  </DevotionalButton>
                                ))}
                              </ScrollView>
                            ) : (
                              <View style={{ flex: 1 }} />
                            )}
                            <View
                              style={[
                                styles.practiceStepperPill,
                                { backgroundColor: theme.surface, borderColor: theme.border },
                              ]}
                            >
                              <Pressable
                                onPress={() => handleLyricsFontSizeChange(lyricsFontSize - 2)}
                                disabled={lyricsFontSize <= MIN_LYRICS_FONT_SIZE}
                                style={styles.practiceStepperBtn}
                                accessibilityLabel="Decrease lyrics size"
                              >
                                <Text style={[styles.smallBtnText, { color: theme.text }]}>A−</Text>
                              </Pressable>
                              <Text style={[styles.practiceStepperVal, { color: theme.textMuted }]}>
                                {lyricsFontSize}
                              </Text>
                              <Pressable
                                onPress={() => handleLyricsFontSizeChange(lyricsFontSize + 2)}
                                disabled={lyricsFontSize >= MAX_LYRICS_FONT_SIZE}
                                style={styles.practiceStepperBtn}
                                accessibilityLabel="Increase lyrics size"
                              >
                                <Text style={[styles.smallBtnText, { color: theme.text }]}>A+</Text>
                              </Pressable>
                            </View>
                          </View>
                          {activeStreamLyricsSet.lines.map((line, i) => (
                            <Text
                              key={`${activeStreamBhajan?.id ?? 'stream'}-sl-${i}`}
                              style={[
                                styles.lyricLine,
                                {
                                  color: theme.text,
                                  fontSize: lyricsFontSize,
                                  lineHeight: Math.round(lyricsFontSize * 1.46),
                                },
                              ]}
                            >
                              {line}
                            </Text>
                          ))}
                          {(activeStreamLyricsSet.source === 'ai_transliterated' ||
                            activeStreamLyricsSet.source === 'derived') ? (
                            <Pressable
                              onPress={() =>
                                openSuggestLyricsForActive(
                                  'alternate_lyrics',
                                  activeStreamLyricsSet.script,
                                )
                              }
                              style={{ marginTop: 4 }}
                            >
                              <Text
                                style={[
                                  styles.statusText,
                                  { color: theme.textMuted, fontSize: 12 },
                                ]}
                              >
                                Auto-transliterated script ·{' '}
                                <Text style={{ color: theme.accent, fontWeight: '700', textDecorationLine: 'underline' }}>
                                  Suggest fix
                                </Text>
                              </Text>
                            </Pressable>
                          ) : null}
                          {streamScriptFallbackNotice ? (
                            <Text
                              style={[
                                styles.statusText,
                                { color: theme.textMuted, fontSize: 12, marginTop: 4 },
                              ]}
                            >
                              {streamScriptFallbackNotice}
                            </Text>
                          ) : null}
                          {(practicePrefs.showMeaning ?? true) && activeStreamBhajan?.meaning ? (
                            <Text
                              style={[
                                styles.statusText,
                                {
                                  color: theme.textMuted,
                                  marginTop: 8,
                                  paddingTop: 8,
                                  borderTopWidth: 1,
                                  borderTopColor: theme.border,
                                },
                              ]}
                            >
                              Meaning: {activeStreamBhajan.meaning}
                            </Text>
                          ) : null}
                          {renderRelatedLanguageNotes(
                            activeStreamBhajan?.relatedLanguageVersions,
                            false,
                          )}
                        </View>
                      ) : (
                        <View style={{ gap: 8, paddingTop: 4 }}>
                          <Text style={[styles.statusText, { color: theme.textMuted }]}>
                            Lyrics are not yet available for this bhajan.
                          </Text>
                          <View style={styles.inlineRow}>
                            <DevotionalButton
                              theme={theme}
                              variant="primary"
                              size="sm"
                              onPress={() => openSuggestLyricsForActive()}
                            >
                              <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 12 }}>
                                + Suggest Change
                              </Text>
                            </DevotionalButton>
                            <Text style={[styles.metaLine, { color: theme.textMuted, flex: 1 }]}>
                              Submits to Admin Queue (as Universal Sairam when signed out)
                            </Text>
                          </View>
                        </View>
                      )}
                    </View>
                  )}

                  {nowPlayingTab === 'up_next' && (
                    <View style={styles.sectionStack}>
                      {userQueue.length > 0 && (
                        <View style={styles.sectionStack}>
                          <View style={styles.sectionHeaderRow}>
                            <Text style={[styles.sectionHeading, { color: theme.text }]}>
                              Next in Queue ({userQueue.length})
                            </Text>
                            <Pressable onPress={handleClearUserQueue}>
                              <Text style={[styles.smallBtnText, { color: theme.textMuted }]}>
                                Clear
                              </Text>
                            </Pressable>
                          </View>
                          {userQueue.map((item, idx) => (
                            <View
                              key={`mob-uq-${item.id}`}
                              style={[
                                styles.listRow,
                                styles.userQueueRow,
                                { backgroundColor: theme.bg, borderColor: theme.border },
                              ]}
                            >
                              <Pressable
                                onPress={() => handleSelectUserQueueIndex(idx)}
                                style={{ flex: 1, minWidth: 0 }}
                              >
                                <Text style={[styles.listTitle, { color: theme.text }]}>
                                  {item.title}
                                </Text>
                                <Text style={[styles.listMeta, { color: theme.textMuted }]}>
                                  {[item.deity, item.ragaName, item.tempo].filter(Boolean).join(' · ') || 'Queued'}
                                </Text>
                              </Pressable>
                              <Pressable
                                onPress={() => handleRemoveUserQueueItem(item.id)}
                                style={[
                                  styles.miniGridCloseBtn,
                                  { borderColor: theme.border, backgroundColor: theme.surfaceRaised },
                                ]}
                                accessibilityLabel={`Remove ${item.title} from queue`}
                              >
                                <Text style={[styles.smallBtnText, { color: theme.textMuted }]}>✕</Text>
                              </Pressable>
                            </View>
                          ))}
                        </View>
                      )}

                      <Text style={[styles.sectionHeading, { color: theme.text }]}>
                        {tempPlaylist ? 'Up Next in Playlist' : 'Up Next in Stream'}
                      </Text>
                      {streamQueue.length > 1 ? (
                        streamQueue
                          .slice(safeStreamIdx + 1, safeStreamIdx + 10)
                          .map((item, offset) =>
                            renderTrackRow(item, {
                              keyPrefix: `mob-upnext-${offset}`,
                              onPressRow: () => {
                                setActiveUserEntry(null);
                                setStreamIdx(safeStreamIdx + 1 + offset);
                              },
                            }),
                          )
                      ) : (
                        <Text style={[styles.statusText, { color: theme.textMuted }]}>
                          Reshuffle or change filters above to load more bhajans.
                        </Text>
                      )}
                    </View>
                  )}

                  {nowPlayingTab === 'same_raga' && (
                    <View style={styles.sectionStack}>
                      <Text style={[styles.sectionHeading, { color: theme.text }]}>
                        {currentSameRagaEntries.length > 0 && activeStreamEntry.ragaName
                          ? `Same Raga · ${activeStreamEntry.ragaName}`
                          : 'Recommended From Your Liked Ragas'}
                      </Text>
                      {sameRagaDisplayEntries.length > 0 ? (
                        sameRagaDisplayEntries.map((item) =>
                          renderTrackRow(item, {
                            keyPrefix: 'mob-sameraga',
                            onPressRow: () => playEntryInStream(item, { openPlayer: true }),
                          }),
                        )
                      ) : (
                        <Text style={[styles.statusText, { color: theme.textMuted }]}>
                          Tap ♡ Like on bhajans you enjoy to unlock personalized Raga suggestions.
                        </Text>
                      )}
                    </View>
                  )}
                </View>
              )}
            </View>
          )}

          {/* LIKED TAB */}
          {activeTab === 'liked' && isSignedInAccount && (
            <View style={styles.sectionStack}>
              <View
                style={[
                  styles.card,
                  { backgroundColor: withHexAlpha(theme.surface, 0.72), borderColor: theme.border },
                ]}
              >
                <Text style={[styles.heroTitle, { color: theme.text }]}>
                  Your Liked Bhajans ({likedEntries.length})
                </Text>
                <Text style={[styles.metaLine, { color: theme.textMuted }]}>
                  {authUser
                    ? syncStatus === 'synced'
                      ? `Synced to your account (${authUser.email || authUser.name})`
                      : syncStatus === 'syncing'
                        ? 'Syncing favorites with your account…'
                        : 'Saved on this device'
                    : 'Saved on your device — Sign In to sync across devices.'}
                </Text>
                {likedEntries.length > 0 && (
                  <View style={styles.heroActions}>
                    <DevotionalButton
                      theme={theme}
                      variant="primary"
                      style={{ flexGrow: 1 }}
                      onPress={() => {
                        setTempPlaylist(null);
                        setActiveUserEntry(null);
                        setStreamMode('liked_only');
                        setStreamRaga(likedRagaFilter);
                        setStreamSeed((s) => createRandomShuffleSeed(s));
                        setStreamSessionActive(true);
                        setActiveTab('stream');
                      }}
                    >
                      <Text style={[styles.playBtnText, { color: theme.accentText }]}>
                        ▶ Stream Liked Radio
                      </Text>
                    </DevotionalButton>
                    <Pressable
                      onPress={() =>
                        openSlideshowForEntries(
                          likedRagaFilter ? `Liked · ${likedRagaFilter}` : 'Liked Bhajans',
                          filteredLikedEntries,
                          0,
                        )
                      }
                      style={[
                        styles.secondaryBtn,
                        { backgroundColor: theme.surfaceRaised, borderColor: theme.border },
                      ]}
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>Slideshow</Text>
                    </Pressable>
                    <Pressable
                      onPress={() =>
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
                      style={[
                        styles.secondaryBtn,
                        { backgroundColor: theme.surfaceRaised, borderColor: theme.border },
                      ]}
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>
                        Save Setlist
                      </Text>
                    </Pressable>
                  </View>
                )}

                {likedRagaChips.length > 0 && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.chipsRow}
                  >
                    <Pressable
                      onPress={() => setLikedRagaFilter('')}
                      style={[
                        styles.chip,
                        { backgroundColor: likedRagaFilter === '' ? theme.accent : theme.chipBg },
                      ]}
                    >
                      <Text
                        style={{
                          color: likedRagaFilter === '' ? theme.accentText : theme.text,
                          fontSize: 12,
                          fontWeight: '600',
                        }}
                      >
                        All Ragas ({likedEntries.length})
                      </Text>
                    </Pressable>
                    {likedRagaChips.map((raga) => (
                      <Pressable
                        key={raga}
                        onPress={() => setLikedRagaFilter(raga)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: likedRagaFilter === raga ? theme.accent : theme.chipBg,
                          },
                        ]}
                      >
                        <Text
                          style={{
                            color: likedRagaFilter === raga ? theme.accentText : theme.text,
                            fontSize: 12,
                            fontWeight: '600',
                          }}
                        >
                          {raga}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                )}

                {filteredLikedEntries.length > 0 ? (
                  filteredLikedEntries.map((entry) =>
                    renderTrackRow(entry, { keyPrefix: 'mob-liked' }),
                  )
                ) : (
                  <Text style={[styles.metaLine, { color: theme.textMuted }]}>
                    No liked bhajans yet. Start Random Stream or search Home and tap ♡ Like!
                  </Text>
                )}
              </View>

              <View
                style={[
                  styles.card,
                  { backgroundColor: withHexAlpha(theme.surface, 0.72), borderColor: theme.border },
                ]}
              >
                <View style={styles.sectionHeaderRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.sectionHeading, { color: theme.text }]}>
                      My Saved Setlists & Slideshows ({savedSetlists.length})
                    </Text>
                    <Text style={[styles.metaLine, { color: theme.textMuted }]}>
                      {authUser
                        ? loadingSetlists
                          ? 'Loading cloud setlists…'
                          : 'Synced across your devices'
                        : 'Saved on device — Sign In to sync'}
                    </Text>
                  </View>
                  {userQueue.length > 0 && (
                    <Pressable
                      onPress={() =>
                        setSaveSetlistDraft({
                          title: 'Practice Setlist',
                          occasion: '',
                          items: userQueue.slice(0, 200).map((e) => ({
                            bhajanId: e.id,
                            titleFallback: e.title,
                          })),
                        })
                      }
                      style={[styles.smallBtn, { backgroundColor: theme.accent }]}
                    >
                      <Text style={[styles.smallBtnText, { color: theme.accentText }]}>
                        Save Queue ({userQueue.length})
                      </Text>
                    </Pressable>
                  )}
                </View>

                {savedSetlists.length === 0 ? (
                  <Text style={[styles.metaLine, { color: theme.textMuted }]}>
                    No saved setlists yet. Tap “Save Setlist” above or in Search Results.
                  </Text>
                ) : (
                  savedSetlists.map((setlist) => {
                    const isEditing = editingSetlistId === setlist.id;
                    return (
                      <View
                        key={setlist.id}
                        style={[
                          styles.setlistCard,
                          { backgroundColor: theme.bg, borderColor: theme.border },
                        ]}
                      >
                        <Text style={[styles.listTitle, { color: theme.text }]}>
                          {setlist.title}
                        </Text>
                        <Text style={[styles.listMeta, { color: theme.textMuted }]}>
                          {setlist.items.length}{' '}
                          {setlist.items.length === 1 ? 'bhajan' : 'bhajans'}
                          {setlist.occasion ? ` · ${setlist.occasion}` : ''}
                        </Text>
                        <View style={styles.recActionsRow}>
                          <Pressable
                            onPress={() => openSlideshowForSetlist(setlist, 0)}
                            style={[styles.smallBtn, { backgroundColor: theme.accent }]}
                          >
                            <Text style={[styles.smallBtnText, { color: theme.accentText }]}>
                              Slideshow
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={() => handlePlaySetlist(setlist)}
                            style={[
                              styles.smallBtn,
                              {
                                borderWidth: 1,
                                borderColor: theme.border,
                                backgroundColor: theme.surfaceRaised,
                              },
                            ]}
                          >
                            <Text style={[styles.smallBtnText, { color: theme.text }]}>
                              ▶ Play
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={() =>
                              void shareMobilePlaylistItems(setlist.title, setlist.items)
                            }
                            style={[
                              styles.smallBtn,
                              {
                                borderWidth: 1,
                                borderColor: theme.border,
                                backgroundColor: theme.surfaceRaised,
                              },
                            ]}
                            accessibilityLabel={`Share setlist ${setlist.title}`}
                          >
                            <Text style={[styles.smallBtnText, { color: theme.text }]}>
                              ↗ Share
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={() => setEditingSetlistId(isEditing ? null : setlist.id)}
                            style={[
                              styles.smallBtn,
                              {
                                borderWidth: 1,
                                borderColor: theme.border,
                                backgroundColor: theme.surfaceRaised,
                              },
                            ]}
                          >
                            <Text style={[styles.smallBtnText, { color: theme.text }]}>
                              {isEditing ? 'Done' : 'Edit'}
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={() => void handleDeleteSetlist(setlist.id)}
                            style={[
                              styles.smallBtn,
                              {
                                borderWidth: 1,
                                borderColor: theme.border,
                                backgroundColor: theme.surfaceRaised,
                              },
                            ]}
                          >
                            <Text style={[styles.smallBtnText, { color: theme.accent }]}>
                              Delete
                            </Text>
                          </Pressable>
                        </View>

                        {isEditing && (
                          <View style={[styles.setlistEditWrap, { borderTopColor: theme.border }]}>
                            {setlist.items.map((item, idx) => (
                              <View
                                key={`${setlist.id}-${item.bhajanId}`}
                                style={styles.setlistEditRow}
                              >
                                <Text
                                  numberOfLines={1}
                                  style={[styles.listMeta, { color: theme.text, flex: 1 }]}
                                >
                                  {idx + 1}. {item.titleFallback || item.bhajanId}
                                </Text>
                                <View style={styles.trackRowActions}>
                                  <Pressable
                                    disabled={idx === 0}
                                    onPress={() => void handleMoveSetlistItem(setlist, idx, idx - 1)}
                                    style={[
                                      styles.smallBtn,
                                      {
                                        borderWidth: 1,
                                        borderColor: theme.border,
                                        backgroundColor: theme.surfaceRaised,
                                        opacity: idx === 0 ? 0.45 : 1,
                                      },
                                    ]}
                                  >
                                    <Text style={[styles.smallBtnText, { color: theme.text }]}>
                                      ↑
                                    </Text>
                                  </Pressable>
                                  <Pressable
                                    disabled={idx === setlist.items.length - 1}
                                    onPress={() => void handleMoveSetlistItem(setlist, idx, idx + 1)}
                                    style={[
                                      styles.smallBtn,
                                      {
                                        borderWidth: 1,
                                        borderColor: theme.border,
                                        backgroundColor: theme.surfaceRaised,
                                        opacity: idx === setlist.items.length - 1 ? 0.45 : 1,
                                      },
                                    ]}
                                  >
                                    <Text style={[styles.smallBtnText, { color: theme.text }]}>
                                      ↓
                                    </Text>
                                  </Pressable>
                                  <Pressable
                                    onPress={() =>
                                      void handleRemoveSetlistItem(setlist, item.bhajanId)
                                    }
                                    style={[
                                      styles.smallBtn,
                                      {
                                        borderWidth: 1,
                                        borderColor: theme.border,
                                        backgroundColor: theme.surfaceRaised,
                                      },
                                    ]}
                                  >
                                    <Text style={[styles.smallBtnText, { color: theme.accent }]}>
                                      ✕
                                    </Text>
                                  </Pressable>
                                </View>
                              </View>
                            ))}
                          </View>
                        )}
                      </View>
                    );
                  })
                )}
              </View>

              {likedEntries.length > 0 && similarRecs.length > 0 && (
                <View style={styles.sectionStack}>
                  <Text style={[styles.sectionHeading, { color: theme.text }]}>
                    Similar Raga Suggestions
                  </Text>
                  {similarRecs.slice(0, 6).map((rec) => renderRecommendationCard(rec))}
                </View>
              )}
            </View>
          )}
        </ScrollView>

        {/* PERSISTENT STREAM PLAYER SLOT — Option 3 Practice Console when expanded OR floating minimized bottom bar on all other tabs WITHOUT unmounting */}
        {showPersistentStream && activeStreamEntry && (
          <View
            style={[
              streamIsMinimized
                ? miniDockLayout.showVideoBox
                  ? miniDockLayout.videoDockDirection === 'column_video_top'
                    ? styles.miniDockCardVideoTop
                    : miniDockLayout.videoDockDirection === 'row_video_left_grid'
                      ? styles.miniDockCardVideoLeftGrid
                      : styles.miniDockCardVideoRight
                  : [
                      styles.miniDockCard,
                      miniDockLayout.formFactor === 'phone_landscape'
                        ? styles.miniDockCardLandscape
                        : undefined,
                    ]
                : [
                    styles.practiceStageHost,
                    isPhoneLandscape && styles.practiceStageHostLandscape,
                  ],
              {
                backgroundColor: 'transparent',
                borderColor:
                  streamIsMinimized && miniDockFlashing
                    ? theme.accent
                    : streamIsMinimized
                      ? theme.glassBorder
                      : 'transparent',
                borderWidth: streamIsMinimized ? (miniDockFlashing ? 2.5 : 1) : 0,
                overflow: streamIsMinimized ? 'hidden' : 'visible',
              },
            ]}
          >
            <View key="mini-glass-bg" style={[StyleSheet.absoluteFillObject, { pointerEvents: 'none' }]}>
              {streamIsMinimized ? (
                <>
                  <GlassSurface
                    theme={theme}
                    borderRadius={Platform.OS === 'ios' ? 20 : 14}
                    style={StyleSheet.absoluteFillObject}
                  >
                    {null}
                  </GlassSurface>
                  <Animated.View
                    style={[
                      StyleSheet.absoluteFillObject,
                      {
                        backgroundColor: theme.accent,
                        opacity: miniDockFlashOpacity,
                        pointerEvents: 'none',
                      },
                    ]}
                  />
                </>
              ) : null}
            </View>
            {streamIsMinimized ? (
              miniDockLayout.showInlineLyrics ? (
                <View
                  style={[
                    styles.miniLyricsPanel,
                    miniDockLayout.showVideoBox && miniDockLayout.formFactor === 'tablet_wide'
                      ? { flex: 1, minWidth: 0 }
                      : undefined,
                    { backgroundColor: theme.surfaceRaised, borderColor: theme.border },
                  ]}
                >
                  <View
                    style={[
                      styles.miniLyricsHeader,
                      { backgroundColor: theme.surface, borderBottomColor: theme.border },
                    ]}
                  >
                    <Pressable onPress={() => setActiveTab('stream')} style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={[styles.miniKicker, { color: theme.accent }]}>
                        {activeStreamLyricsSet?.language
                          ? `Lyrics · ${activeStreamLyricsSet.language}`
                          : 'Lyrics'}
                      </Text>
                      <Text numberOfLines={1} style={[styles.miniLyricsTitle, { color: theme.text }]}>
                        {activeStreamEntry.title}
                      </Text>
                    </Pressable>
                    {hasMultipleStreamVersions && (
                      <Pressable
                        onPress={() => setVersionsModalOpen(true)}
                        style={[
                          styles.miniLyricsActionBtn,
                          miniCtrlBtnStyle,
                        ]}
                        accessibilityLabel={`Switch audio or video version (${activeStreamRecIdx + 1} of ${streamRecordings.length})`}
                      >
                        <Text style={[styles.miniLyricsActionText, { color: theme.accent }]}>
                          ♫ {activeStreamRecIdx + 1}/{streamRecordings.length}
                        </Text>
                      </Pressable>
                    )}
                    {streamLyricsSets.length > 1 && (
                      <Pressable
                        onPress={() =>
                          setMiniLyricsSetIdx((idx) => (idx + 1) % streamLyricsSets.length)
                        }
                        style={[
                          styles.miniLyricsActionBtn,
                          miniCtrlBtnStyle,
                        ]}
                        accessibilityLabel="Switch lyrics script"
                      >
                        <Text style={[styles.miniLyricsActionText, { color: theme.text }]}>
                          {activeStreamLyricsSet
                            ? formatLyricsSetLabel(activeStreamLyricsSet, 'short')
                            : `${safeStreamLyricsIdx + 1}/${streamLyricsSets.length}`}
                        </Text>
                      </Pressable>
                    )}
                    <Pressable
                      onPress={() => setShowMiniLyrics(false)}
                      style={[
                        styles.miniLyricsActionBtn,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Hide lyrics"
                    >
                      <Text style={[styles.miniLyricsActionText, { color: theme.accent }]}>
                        Hide Lyrics
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={openLiveStreamSlideshow}
                      style={[
                        styles.miniLyricsActionBtn,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Expand lyrics to full-screen projector"
                    >
                      <Text style={[styles.miniLyricsActionText, { color: theme.accent }]}>
                        ⛶
                      </Text>
                    </Pressable>
                  </View>

                  <View
                    style={[
                      styles.miniLyricsTransportBar,
                      { backgroundColor: theme.surface, borderBottomColor: theme.border },
                    ]}
                  >
                    <Pressable
                      onPress={() => advanceStream(-1)}
                      style={[
                        styles.miniIconBtnCompact,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Previous bhajan"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>◀</Text>
                    </Pressable>
                    <Pressable
                      onPress={handleToggleStreamPlayPause}
                      style={[
                        styles.miniIconBtnCompact,
                        { borderColor: theme.accent, backgroundColor: theme.accent },
                      ]}
                      accessibilityLabel={effectiveStreamPlaying ? 'Pause' : 'Play'}
                    >
                      <Text style={[styles.smallBtnText, { color: theme.accentText }]}>
                        {effectiveStreamPlaying ? '⏸' : '▶'}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => advanceStream(1)}
                      style={[
                        styles.miniIconBtnCompact,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Next bhajan"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>▶▶</Text>
                    </Pressable>
                    {isSignedInAccount && (
                      <Pressable
                        onPress={() => handleToggleLike(activeStreamEntry.id)}
                        style={[
                          styles.miniIconBtnCompact,
                          activeStreamLiked ? miniLikedBtnStyle : miniCtrlBtnStyle,
                        ]}
                        accessibilityLabel={activeStreamLiked ? 'Unlike bhajan' : 'Like bhajan'}
                      >
                        <Text
                          style={[
                            styles.smallBtnText,
                            { color: activeStreamLiked ? theme.accent : theme.text },
                          ]}
                        >
                          {activeStreamLiked ? '♥' : '♡'}
                        </Text>
                      </Pressable>
                    )}
                    {miniDockLayout.showVideoBox && (
                      <Pressable
                        onPress={handleCollapseMiniYt}
                        style={[
                          styles.miniIconBtnCompact,
                          miniCtrlBtnStyle,
                        ]}
                        accessibilityLabel="Pause and collapse video"
                      >
                        <Text style={[styles.smallBtnText, { color: theme.text }]}>▾</Text>
                      </Pressable>
                    )}
                    <Pressable
                      onPress={handleDismissStream}
                      style={[
                        styles.miniIconBtnCompact,
                        miniCloseBtnStyle,
                      ]}
                      accessibilityLabel="Close minimized stream"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.danger }]}>✕</Text>
                    </Pressable>
                  </View>

                  <ScrollView
                    ref={miniLyricsScrollRef}
                    nestedScrollEnabled
                    style={
                      miniDockLayout.showVideoBox
                        ? styles.miniLyricsScrollTabletVideo
                        : { maxHeight: Math.min(220, Math.max(120, Math.round(windowHeight * 0.34))) }
                    }
                    contentContainerStyle={styles.miniLyricsScrollContent}
                  >
                    {hasStreamLyrics ? (
                      <>
                        {streamLyricsLines.map((line, i) =>
                          line.trim().length === 0 ? (
                            <View key={`gap-${i}`} style={{ height: 6 }} />
                          ) : (
                            <Text key={`${i}-${line}`} style={[styles.miniLyricsLine, { color: theme.text }]}>
                              {line}
                            </Text>
                          ),
                        )}
                        {renderRelatedLanguageNotes(
                          activeStreamBhajan?.relatedLanguageVersions,
                          true,
                        )}
                      </>
                    ) : streamLoadingDetail && !activeStreamBhajan ? (
                      <Text style={[styles.statusText, { color: theme.textMuted }]}>
                        Loading lyrics…
                      </Text>
                    ) : (
                      <View style={{ gap: 6 }}>
                        <Text style={[styles.statusText, { color: theme.textMuted }]}>
                          Lyrics are not yet available for this bhajan.
                        </Text>
                        <Pressable
                          onPress={() => openSuggestLyricsForActive()}
                          style={[
                            styles.miniLyricsActionBtn,
                            { alignSelf: 'flex-start', borderColor: theme.accent, backgroundColor: theme.surfaceRaised },
                          ]}
                        >
                          <Text style={[styles.miniLyricsActionText, { color: theme.accent }]}>
                            + Suggest Change
                          </Text>
                        </Pressable>
                      </View>
                    )}
                  </ScrollView>
                </View>
              ) : miniDockLayout.showVideoBox &&
                miniDockLayout.videoDockDirection === 'row_video_left_grid' ? (
                <View style={styles.miniDockVideoCol}>
                  <View style={styles.miniDockTopRow}>
                    <Pressable onPress={() => setActiveTab('stream')} style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={[styles.miniKicker, { color: theme.accent }]}>
                        {`${effectiveStreamPlaying ? 'Playing' : 'Paused'} · ${safeStreamIdx + 1}/${streamQueue.length}`}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={handleDismissStream}
                      style={[
                        styles.miniGridCloseBtn,
                        miniCloseBtnStyle,
                      ]}
                      accessibilityLabel="Close minimized stream"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.danger }]}>✕</Text>
                    </Pressable>
                  </View>

                  <Pressable onPress={() => setActiveTab('stream')} style={{ minWidth: 0 }}>
                    <Text numberOfLines={2} style={[styles.miniGridTitle, { color: theme.text }]}>
                      {activeStreamEntry.title}
                    </Text>
                  </Pressable>

                  <View style={styles.miniControlsGridRow}>
                    <Pressable
                      onPress={() => advanceStream(-1)}
                      style={[
                        styles.miniGridBtn,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Previous bhajan"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>◀</Text>
                    </Pressable>
                    <Pressable
                      onPress={handleToggleStreamPlayPause}
                      style={[
                        styles.miniGridBtn,
                        { borderColor: theme.accent, backgroundColor: theme.accent },
                      ]}
                      accessibilityLabel={effectiveStreamPlaying ? 'Pause' : 'Play'}
                    >
                      <Text style={[styles.smallBtnText, { color: theme.accentText }]}>
                        {effectiveStreamPlaying ? '⏸' : '▶'}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => advanceStream(1)}
                      style={[
                        styles.miniGridBtn,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Next bhajan"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>▶▶</Text>
                    </Pressable>
                  </View>

                  <View style={styles.miniControlsGridRow}>
                    {isSignedInAccount && (
                      <Pressable
                        onPress={() => handleToggleLike(activeStreamEntry.id)}
                        style={[
                          styles.miniGridBtn,
                          activeStreamLiked ? miniLikedBtnStyle : miniCtrlBtnStyle,
                        ]}
                        accessibilityLabel={activeStreamLiked ? 'Unlike bhajan' : 'Like bhajan'}
                      >
                        <Text
                          style={[
                            styles.smallBtnText,
                            { color: activeStreamLiked ? theme.accent : theme.text },
                          ]}
                        >
                          {activeStreamLiked ? '♥' : '♡'}
                        </Text>
                      </Pressable>
                    )}
                    <Pressable
                      onPress={handleMiniLyricsPress}
                      style={[
                        styles.miniGridBtn,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Open lyrics in Stream view"
                    >
                      <Text style={[styles.miniLyricsActionText, { color: theme.accent }]}>Aa</Text>
                    </Pressable>
                    {hasMultipleStreamVersions && (
                      <Pressable
                        onPress={() => setVersionsModalOpen(true)}
                        style={[
                          styles.miniGridBtn,
                          miniCtrlBtnStyle,
                        ]}
                        accessibilityLabel={`Switch version (${activeStreamRecIdx + 1} of ${streamRecordings.length})`}
                      >
                        <Text style={[styles.miniLyricsActionText, { color: theme.accent }]}>
                          ♫ {activeStreamRecIdx + 1}/{streamRecordings.length}
                        </Text>
                      </Pressable>
                    )}
                    <Pressable
                      onPress={handleCollapseMiniYt}
                      style={[
                        styles.miniGridBtn,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Pause and collapse video"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>▾</Text>
                    </Pressable>
                  </View>
                </View>
              ) : miniDockLayout.showVideoBox ? (
                <View
                  style={[
                    styles.miniDockVideoCol,
                    miniDockLayout.videoDockDirection === 'column_video_top'
                      ? { width: '100%' }
                      : undefined,
                  ]}
                >
                  <Pressable onPress={() => setActiveTab('stream')} style={{ minWidth: 0 }}>
                    <Text numberOfLines={1} style={[styles.miniKicker, { color: theme.accent }]}>
                      {`${effectiveStreamPlaying ? 'Playing' : 'Paused'} Video · ${safeStreamIdx + 1}/${streamQueue.length}`}
                    </Text>
                    <Text
                      numberOfLines={miniDockLayout.formFactor === 'phone_landscape' ? 1 : 2}
                      style={[styles.listTitle, { color: theme.text }]}
                    >
                      {activeStreamEntry.title}
                    </Text>
                    {miniDockLayout.formFactor !== 'phone_landscape' && miniStreamMetaLine ? (
                      <Text numberOfLines={1} style={[styles.miniMetaLine, { color: theme.textMuted }]}>
                        {miniStreamMetaLine}
                      </Text>
                    ) : null}
                  </Pressable>
                  <View style={[styles.miniControlsRow, { flexWrap: 'wrap' }]}>
                    <Pressable
                      onPress={() => advanceStream(-1)}
                      style={[
                        styles.miniIconBtn,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Previous bhajan"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>◀</Text>
                    </Pressable>
                    <Pressable
                      onPress={handleToggleStreamPlayPause}
                      style={[
                        styles.miniIconBtn,
                        { borderColor: theme.accent, backgroundColor: theme.accent },
                      ]}
                      accessibilityLabel={effectiveStreamPlaying ? 'Pause' : 'Play'}
                    >
                      <Text style={[styles.smallBtnText, { color: theme.accentText }]}>
                        {effectiveStreamPlaying ? '⏸' : '▶'}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => advanceStream(1)}
                      style={[
                        styles.miniIconBtn,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Next bhajan"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>▶▶</Text>
                    </Pressable>
                    {isSignedInAccount && (
                      <Pressable
                        onPress={() => handleToggleLike(activeStreamEntry.id)}
                        style={[
                          styles.miniIconBtn,
                          activeStreamLiked ? miniLikedBtnStyle : miniCtrlBtnStyle,
                        ]}
                        accessibilityLabel={activeStreamLiked ? 'Unlike bhajan' : 'Like bhajan'}
                      >
                        <Text
                          style={[
                            styles.smallBtnText,
                            { color: activeStreamLiked ? theme.accent : theme.text },
                          ]}
                        >
                          {activeStreamLiked ? '♥' : '♡'}
                        </Text>
                      </Pressable>
                    )}
                    <Pressable
                      onPress={handleMiniLyricsPress}
                      style={[
                        styles.miniShowLyricsBtn,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Show lyrics"
                    >
                      <Text style={[styles.miniLyricsActionText, { color: theme.accent }]}>
                        Show Lyrics
                      </Text>
                    </Pressable>
                    {hasMultipleStreamVersions && (
                      <Pressable
                        onPress={() => setVersionsModalOpen(true)}
                        style={[
                          styles.miniShowLyricsBtn,
                          miniCtrlBtnStyle,
                        ]}
                        accessibilityLabel={`Switch version (${activeStreamRecIdx + 1} of ${streamRecordings.length})`}
                      >
                        <Text style={[styles.miniLyricsActionText, { color: theme.accent }]}>
                          ♫ {activeStreamRecIdx + 1}/{streamRecordings.length}
                        </Text>
                      </Pressable>
                    )}
                    <Pressable
                      onPress={handleCollapseMiniYt}
                      style={[
                        styles.miniIconBtn,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Pause and collapse video"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>▾</Text>
                    </Pressable>
                    <Pressable
                      onPress={handleDismissStream}
                      style={[
                        styles.miniIconBtn,
                        miniCloseBtnStyle,
                      ]}
                      accessibilityLabel="Close minimized stream"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.danger }]}>✕</Text>
                    </Pressable>
                  </View>
                </View>
              ) : miniDockLayout.slimBarTwoRow ? (
                <Animated.View
                  style={[styles.miniDockAudioCol, { transform: [{ translateX: miniSwipeX }] }]}
                  {...miniDockPanResponder.panHandlers}
                >
                  <View style={styles.miniDockTopRow}>
                    <Pressable onPress={() => setActiveTab('stream')} style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={[styles.miniKicker, { color: theme.accent }]}>
                        {`${effectiveStreamPlaying ? 'Playing' : 'Paused'} ${streamPlayback.kind === 'audio' ? 'Audio' : 'Video'} · ${safeStreamIdx + 1}/${streamQueue.length}`}
                      </Text>
                      <Text numberOfLines={1} style={[styles.listTitle, { color: theme.text }]}>
                        {activeStreamEntry.title}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={handleDismissStream}
                      style={[
                        styles.miniIconBtnCompact,
                        miniCloseBtnStyle,
                      ]}
                      accessibilityLabel="Close minimized stream"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.danger }]}>✕</Text>
                    </Pressable>
                  </View>
                  <View style={styles.miniControlsEvenRow}>
                    <Pressable
                      onPress={() => advanceStream(-1)}
                      style={[
                        styles.miniGridBtn,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Previous bhajan"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>◀</Text>
                    </Pressable>
                    <Pressable
                      onPress={handleToggleStreamPlayPause}
                      style={[
                        styles.miniGridBtn,
                        { borderColor: theme.accent, backgroundColor: theme.accent },
                      ]}
                      accessibilityLabel={effectiveStreamPlaying ? 'Pause' : 'Play'}
                    >
                      <Text style={[styles.smallBtnText, { color: theme.accentText }]}>
                        {effectiveStreamPlaying ? '⏸' : '▶'}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => advanceStream(1)}
                      style={[
                        styles.miniGridBtn,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Next bhajan"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>▶▶</Text>
                    </Pressable>
                    <Pressable
                      onPress={handleMiniLyricsPress}
                      style={[
                        styles.miniGridBtn,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Show lyrics"
                    >
                      <Text style={[styles.miniLyricsActionText, { color: theme.accent }]}>Aa</Text>
                    </Pressable>
                  </View>
                </Animated.View>
              ) : miniDockLayout.slimBarCompactControls ? (
                <Animated.View
                  style={[styles.miniDockTopRow, { transform: [{ translateX: miniSwipeX }] }]}
                  {...miniDockPanResponder.panHandlers}
                >
                  <Pressable onPress={() => setActiveTab('stream')} style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={[styles.listTitle, { color: theme.text }]}>
                      {activeStreamEntry.title}
                    </Text>
                    <Text numberOfLines={1} style={[styles.miniMetaLine, { color: theme.textMuted }]}>
                      {`${effectiveStreamPlaying ? 'Playing' : 'Paused'} ${streamPlayback.kind === 'youtube' ? 'Video' : 'Audio'}${activeStreamEntry.ragaName ? ` · ${activeStreamEntry.ragaName.replace(/^[~\s]+/, '')}` : ''} · ${safeStreamIdx + 1}/${streamQueue.length}`}
                    </Text>
                  </Pressable>
                  <View style={styles.miniControlsRowTight}>
                    <Pressable
                      onPress={handleToggleStreamPlayPause}
                      style={[
                        styles.miniIconBtnCompact,
                        { borderColor: theme.accent, backgroundColor: theme.accent },
                      ]}
                      accessibilityLabel={effectiveStreamPlaying ? 'Pause' : 'Play'}
                    >
                      <Text style={[styles.smallBtnText, { color: theme.accentText }]}>
                        {effectiveStreamPlaying ? '⏸' : '▶'}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => advanceStream(1)}
                      style={[
                        styles.miniIconBtnCompact,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Next bhajan"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>▶▶</Text>
                    </Pressable>
                    <Pressable
                      onPress={handleMiniLyricsPress}
                      style={[
                        styles.miniIconBtnCompact,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Show lyrics"
                    >
                      <Text style={[styles.miniLyricsActionText, { color: theme.accent }]}>Aa</Text>
                    </Pressable>
                    {hasMultipleStreamVersions && (
                      <Pressable
                        onPress={() => setVersionsModalOpen(true)}
                        style={[
                          styles.miniShowLyricsBtn,
                          miniCtrlBtnStyle,
                          {
                            paddingHorizontal: 7,
                            minHeight: 30,
                          },
                        ]}
                        accessibilityLabel={`Switch version (${activeStreamRecIdx + 1} of ${streamRecordings.length})`}
                      >
                        <Text style={[styles.miniLyricsActionText, { color: theme.accent }]}>
                          ♫ {activeStreamRecIdx + 1}/{streamRecordings.length}
                        </Text>
                      </Pressable>
                    )}
                    <Pressable
                      onPress={handleDismissStream}
                      style={[
                        styles.miniIconBtnCompact,
                        miniCloseBtnStyle,
                      ]}
                      accessibilityLabel="Close minimized stream"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.danger }]}>✕</Text>
                    </Pressable>
                  </View>
                </Animated.View>
              ) : (
                <Animated.View
                  style={[styles.miniDockTopRow, { transform: [{ translateX: miniSwipeX }] }]}
                  {...miniDockPanResponder.panHandlers}
                >
                  <Pressable onPress={() => setActiveTab('stream')} style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={[styles.miniKicker, { color: theme.accent }]}>
                      {`${effectiveStreamPlaying ? 'Playing' : 'Paused'} ${streamPlayback.kind === 'audio' ? 'Audio' : 'Video'} · ${safeStreamIdx + 1}/${streamQueue.length}`}
                    </Text>
                    <Text numberOfLines={1} style={[styles.listTitle, { color: theme.text }]}>
                      {activeStreamEntry.title}
                    </Text>
                    {miniDockLayout.formFactor !== 'phone_landscape' && miniStreamMetaLine ? (
                      <Text numberOfLines={1} style={[styles.miniMetaLine, { color: theme.textMuted }]}>
                        {miniStreamMetaLine}
                      </Text>
                    ) : null}
                  </Pressable>
                  <View style={styles.miniControlsRow}>
                    <Pressable
                      onPress={() => advanceStream(-1)}
                      style={[
                        styles.miniIconBtn,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Previous bhajan"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>◀</Text>
                    </Pressable>
                    <Pressable
                      onPress={handleToggleStreamPlayPause}
                      style={[
                        styles.miniIconBtn,
                        { borderColor: theme.accent, backgroundColor: theme.accent },
                      ]}
                      accessibilityLabel={effectiveStreamPlaying ? 'Pause' : 'Play'}
                    >
                      <Text style={[styles.smallBtnText, { color: theme.accentText }]}>
                        {effectiveStreamPlaying ? '⏸' : '▶'}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => advanceStream(1)}
                      style={[
                        styles.miniIconBtn,
                        miniCtrlBtnStyle,
                      ]}
                      accessibilityLabel="Next bhajan"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.text }]}>▶▶</Text>
                    </Pressable>
                    {isSignedInAccount && (
                      <Pressable
                        onPress={() => handleToggleLike(activeStreamEntry.id)}
                        style={[
                          styles.miniIconBtn,
                          activeStreamLiked ? miniLikedBtnStyle : miniCtrlBtnStyle,
                        ]}
                        accessibilityLabel={activeStreamLiked ? 'Unlike bhajan' : 'Like bhajan'}
                      >
                        <Text
                          style={[
                            styles.smallBtnText,
                            { color: activeStreamLiked ? theme.accent : theme.text },
                          ]}
                        >
                          {activeStreamLiked ? '♥' : '♡'}
                        </Text>
                      </Pressable>
                    )}
                    {miniDockLayout.formFactor !== 'phone_landscape' && (
                      <Pressable
                        onPress={handleMiniLyricsPress}
                        style={[
                          styles.miniShowLyricsBtn,
                          miniCtrlBtnStyle,
                        ]}
                        accessibilityLabel="Show lyrics"
                      >
                        <Text style={[styles.miniLyricsActionText, { color: theme.accent }]}>
                          Lyrics
                        </Text>
                      </Pressable>
                    )}
                    {hasMultipleStreamVersions && (
                      <Pressable
                        onPress={() => setVersionsModalOpen(true)}
                        style={[
                          styles.miniShowLyricsBtn,
                          miniCtrlBtnStyle,
                        ]}
                        accessibilityLabel={`Switch version (${activeStreamRecIdx + 1} of ${streamRecordings.length})`}
                      >
                        <Text style={[styles.miniLyricsActionText, { color: theme.accent }]}>
                          ♫ {activeStreamRecIdx + 1}/{streamRecordings.length}
                        </Text>
                      </Pressable>
                    )}
                    <Pressable
                      onPress={handleDismissStream}
                      style={[
                        styles.miniIconBtn,
                        miniCloseBtnStyle,
                      ]}
                      accessibilityLabel="Close minimized stream"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.danger }]}>✕</Text>
                    </Pressable>
                  </View>
                </Animated.View>
              )
            ) : (
              <View style={styles.sectionStack}>
                <View style={styles.practiceTitleRow}>
                  <Text numberOfLines={2} style={[styles.bhajanTitle, { color: theme.text, flex: 1 }]}>
                    {activeStreamEntry.title}
                  </Text>
                  <View style={styles.practiceHeroActions}>
                    {isSignedInAccount && (
                      <Pressable
                        onPress={() => handleToggleLike(activeStreamEntry.id)}
                        style={[
                          styles.practiceIconBtn,
                          {
                            borderColor: activeStreamLiked ? theme.accent : theme.border,
                            backgroundColor: theme.surface,
                          },
                        ]}
                        accessibilityLabel={activeStreamLiked ? 'Unlike bhajan' : 'Like bhajan'}
                      >
                        <Text
                          style={[
                            styles.smallBtnText,
                            { color: activeStreamLiked ? theme.accent : theme.text },
                          ]}
                        >
                          {activeStreamLiked ? '♥' : '♡'}
                        </Text>
                      </Pressable>
                    )}
                    <Pressable
                      onPress={openLiveStreamSlideshow}
                      style={[
                        styles.practiceIconBtn,
                        { borderColor: theme.accent, backgroundColor: theme.accent },
                      ]}
                      accessibilityLabel="Open full-screen lyrics projector"
                    >
                      <Text style={[styles.smallBtnText, { color: theme.accentText }]}>⛶</Text>
                    </Pressable>
                  </View>
                </View>

                {(activeStreamBhajan?.gentsPitch?.raw || activeStreamBhajan?.ladiesPitch?.raw) ? (
                  <View
                    style={[
                      styles.practicePitchPill,
                      {
                        backgroundColor: withHexAlpha(theme.accent, 0.1),
                        borderColor: withHexAlpha(theme.accent, 0.28),
                      },
                    ]}
                  >
                    <Text numberOfLines={1} style={[styles.listMeta, { color: theme.text, marginTop: 0 }]}>
                      {activeStreamBhajan.gentsPitch?.raw ? (
                        <Text
                          style={
                            practicePrefs.preferredPitchVoice === 'gents'
                              ? { color: theme.accent, fontWeight: '700' }
                              : undefined
                          }
                        >
                          Gents: {activeStreamBhajan.gentsPitch.raw}
                        </Text>
                      ) : null}
                      {activeStreamBhajan.gentsPitch?.raw && activeStreamBhajan.ladiesPitch?.raw
                        ? ' · '
                        : ''}
                      {activeStreamBhajan.ladiesPitch?.raw ? (
                        <Text
                          style={
                            practicePrefs.preferredPitchVoice === 'ladies'
                              ? { color: theme.accent, fontWeight: '700' }
                              : undefined
                          }
                        >
                          Ladies: {activeStreamBhajan.ladiesPitch.raw}
                        </Text>
                      ) : null}
                    </Text>
                  </View>
                ) : null}

                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsRow}>
                  {!tempPlaylist && streamMode === 'liked_only' && (
                    <View style={[styles.badge, { backgroundColor: theme.badgeSuccessBg, marginRight: 6 }]}>
                      <Text style={[styles.badgeText, { color: theme.badgeSuccessText }]}>
                        ♥ Liked Radio
                      </Text>
                    </View>
                  )}
                  {!tempPlaylist && streamMode === 'for_you' && (
                    <View style={[styles.badge, { backgroundColor: theme.badgeSuccessBg, marginRight: 6 }]}>
                      <Text style={[styles.badgeText, { color: theme.badgeSuccessText }]}>
                        ✨ For You
                      </Text>
                    </View>
                  )}
                  {activeStreamEntry.deity ? (
                    <View style={[styles.badge, { backgroundColor: theme.chipBg, marginRight: 6 }]}>
                      <Text style={[styles.badgeText, { color: theme.text }]}>
                        {activeStreamEntry.deity}
                      </Text>
                    </View>
                  ) : null}
                  {activeStreamEntry.ragaName ? (
                    <View style={[styles.badge, { backgroundColor: theme.chipBg, marginRight: 6 }]}>
                      <Text style={[styles.badgeText, { color: theme.text }]}>
                        {activeStreamEntry.ragaName}
                      </Text>
                    </View>
                  ) : null}
                  {activeStreamEntry.beat ? (
                    <View style={[styles.badge, { backgroundColor: theme.chipBg, marginRight: 6 }]}>
                      <Text style={[styles.badgeText, { color: theme.text }]}>
                        {activeStreamEntry.beat}
                      </Text>
                    </View>
                  ) : null}
                  {(activeStreamEntry.language || activeStreamBhajan?.language) ? (
                    <View style={[styles.badge, { backgroundColor: theme.chipBg, marginRight: 6 }]}>
                      <Text style={[styles.badgeText, { color: theme.text }]}>
                        {activeStreamEntry.language || activeStreamBhajan?.language}
                      </Text>
                    </View>
                  ) : null}
                </ScrollView>

                <View
                  style={[
                    styles.practiceActionBar,
                    { backgroundColor: theme.surface, borderColor: theme.border },
                  ]}
                >
                  <Pressable
                    onPress={() => advanceStream(-1)}
                    style={[
                      styles.practiceBarBtn,
                      { borderWidth: 1, borderColor: theme.border, backgroundColor: theme.bg },
                    ]}
                    accessibilityLabel="Previous bhajan"
                  >
                    <Text style={[styles.smallBtnText, { color: theme.text }]}>◀</Text>
                  </Pressable>
                  <Pressable
                    onPress={handleToggleStreamPlayPause}
                    style={[styles.practiceBarBtn, { backgroundColor: theme.accent }]}
                    accessibilityLabel={effectiveStreamPlaying ? 'Pause' : 'Play'}
                  >
                    <Text style={[styles.smallBtnText, { color: theme.accentText }]}>
                      {effectiveStreamPlaying ? '⏸' : '▶'}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => advanceStream(1)}
                    style={[
                      styles.practiceBarBtn,
                      { borderWidth: 1, borderColor: theme.border, backgroundColor: theme.bg },
                    ]}
                    accessibilityLabel="Next bhajan"
                  >
                    <Text style={[styles.smallBtnText, { color: theme.text }]}>▶▶</Text>
                  </Pressable>

                  {streamHasVideoOption && (
                    <View
                      style={[
                        styles.segmentedPillRow,
                        {
                          backgroundColor: theme.bg,
                          borderColor: theme.border,
                          borderRadius: 999,
                          padding: 2,
                        },
                      ]}
                    >
                      <DevotionalButton
                        theme={theme}
                        variant="pill"
                        size="sm"
                        active={streamMediaMode === 'audio'}
                        onPress={() => handleMediaModeChange('audio')}
                      >
                        <Text
                          style={[
                            styles.smallBtnText,
                            { color: streamMediaMode === 'audio' ? theme.accentText : theme.text },
                          ]}
                        >
                          Audio
                        </Text>
                      </DevotionalButton>
                      <DevotionalButton
                        theme={theme}
                        variant="pill"
                        size="sm"
                        active={streamMediaMode === 'video'}
                        onPress={() => handleMediaModeChange('video')}
                      >
                        <Text
                          style={[
                            styles.smallBtnText,
                            { color: streamMediaMode === 'video' ? theme.accentText : theme.text },
                          ]}
                        >
                          Video
                        </Text>
                      </DevotionalButton>
                    </View>
                  )}

                  {hasMultipleStreamVersions && (
                    <Pressable
                      onPress={() => setVersionsModalOpen(true)}
                      style={[
                        styles.practiceBarBtn,
                        { borderWidth: 1, borderColor: theme.accent, backgroundColor: theme.bg },
                      ]}
                      accessibilityLabel={`Switch version (${activeStreamRecIdx + 1} of ${streamRecordings.length})`}
                    >
                      <Text style={[styles.smallBtnText, { color: theme.accent }]}>
                        ♫ {activeStreamRecIdx + 1}/{streamRecordings.length}
                      </Text>
                    </Pressable>
                  )}

                  <Pressable
                    onPress={() => {
                      if (tempPlaylist) {
                        setTempPlaylist((prev) =>
                          prev
                            ? { ...prev, shuffleSeed: createRandomShuffleSeed(prev.shuffleSeed) }
                            : null,
                        );
                        setStreamIdx(0);
                      } else {
                        setStreamSeed((s) => createRandomShuffleSeed(s));
                      }
                    }}
                    style={[
                      styles.practiceBarBtn,
                      { borderWidth: 1, borderColor: theme.border, backgroundColor: theme.bg },
                    ]}
                    accessibilityLabel="Reshuffle stream"
                  >
                    <Text style={[styles.smallBtnText, { color: theme.text }]}>🔀</Text>
                  </Pressable>

                  <Pressable
                    onPress={() => setStreamMoreOpen((v) => !v)}
                    style={[
                      styles.practiceBarBtn,
                      {
                        borderWidth: 1,
                        borderColor: streamMoreOpen ? theme.accent : theme.border,
                        backgroundColor: streamMoreOpen ? theme.surfaceRaised : theme.bg,
                      },
                    ]}
                    accessibilityLabel="Filters, Share, and Suggest"
                  >
                    <Text style={[styles.smallBtnText, { color: theme.text }]}>
                      ⋯{hasCustomStreamFilters ? ' ●' : ''}
                    </Text>
                  </Pressable>
                </View>
              </View>
            )}

            {/* Direct MP3 uses zero-video bar; YouTube stays mounted at >= 200x200px TOS floor when playing and 0x0 collapsed when paused */}
            {streamPlayback.kind === 'youtube' ? (
              <MobileYouTubePlayer
                ref={ytStreamRef}
                videoId={streamPlayback.videoId}
                title={streamPreferredRec?.label || activeStreamEntry.title}
                startSec={streamPreferredRec?.startSec}
                endSec={streamPreferredRec?.endSec}
                embeddable={streamPlayback.embeddable}
                autoPlay={streamAutoPlay}
                minimized={streamIsMinimized}
                collapsed={streamIsMinimized && !ytMiniExpanded}
                onPlayStateChange={setStreamYtPlaying}
                onEnded={() => {
                  if (streamAutoPlay) advanceStream(1);
                }}
                theme={theme}
              />
            ) : streamIsMinimized ? null : streamLoadingDetail && !activeStreamBhajan ? (
              <View style={styles.sectionStack}>
                <SkeletonBox theme={theme} height={46} borderRadius={14} />
                <Text style={[styles.statusText, { color: theme.textMuted }]}>
                  Loading stream audio and lyrics…
                </Text>
              </View>
            ) : streamDetailFailed && !activeStreamBhajan ? (
              <View style={styles.inlineRow}>
                <Text style={[styles.statusText, { color: theme.textMuted }]}>
                  Could not load details right now.
                </Text>
                <Pressable
                  onPress={() =>
                    void loadDetailForId(
                      activeStreamEntry.id,
                      setStreamLoadingDetail,
                      setStreamDetailFailed,
                    )
                  }
                  style={[
                    styles.smallBtn,
                    { borderWidth: 1, borderColor: theme.border, backgroundColor: theme.bg },
                  ]}
                >
                  <Text style={[styles.smallBtnText, { color: theme.text }]}>Retry</Text>
                </Pressable>
              </View>
            ) : streamPlayback.kind === 'audio' ? (
              <View style={styles.sectionStack}>
                <View
                  style={[
                    styles.scrubberBox,
                    {
                      backgroundColor:
                        Platform.OS === 'android' ? theme.tonalContainer : theme.surface,
                      borderColor:
                        Platform.OS === 'android' ? theme.border : theme.glassBorder,
                    },
                  ]}
                >
                  <View style={styles.scrubberRow}>
                    <Text style={[styles.timeLabel, { color: theme.textMuted }]}>
                      {formatClockMs(audioPositionMs)}
                    </Text>
                    <View style={{ flex: 1 }}>
                      <DevotionalSlider
                        theme={theme}
                        min={0}
                        max={audioDurationMs > 0 ? audioDurationMs : 100}
                        step={500}
                        value={
                          audioDurationMs > 0
                            ? Math.min(audioPositionMs, audioDurationMs)
                            : 0
                        }
                        disabled={audioDurationMs <= 0}
                        accessibilityLabel="Audio playback position"
                        formatValueText={(v) =>
                          `${formatClockMs(v)} of ${formatClockMs(audioDurationMs)}`
                        }
                        onChange={setAudioPositionMs}
                        onChangeEnd={handleSeekAudioMs}
                      />
                    </View>
                    <Text style={[styles.timeLabel, { color: theme.textMuted, textAlign: 'right' }]}>
                      {formatClockMs(audioDurationMs)}
                    </Text>
                  </View>
                </View>
              </View>
            ) : (
              <Text style={[styles.statusText, { color: theme.textMuted }]}>
                {streamPlayback.kind === 'none'
                  ? streamPlayback.reason
                  : 'No playable audio source is linked to this bhajan yet.'}
              </Text>
            )}

            {streamIsMinimized &&
              streamPlayback.kind === 'audio' &&
              audioDurationMs > 0 &&
              !miniDockLayout.showInlineLyrics && (
                <View style={styles.miniScrubberRow}>
                  <Text style={[styles.timeLabel, { color: theme.textMuted }]}>
                    {formatClockMs(audioPositionMs)}
                  </Text>
                  <View style={{ flex: 1 }}>
                    <DevotionalSlider
                      theme={theme}
                      min={0}
                      max={audioDurationMs}
                      step={500}
                      value={Math.min(audioPositionMs, audioDurationMs)}
                      accessibilityLabel="Minimized audio playback position"
                      formatValueText={(v) =>
                        `${formatClockMs(v)} of ${formatClockMs(audioDurationMs)}`
                      }
                      onChange={setAudioPositionMs}
                      onChangeEnd={handleSeekAudioMs}
                    />
                  </View>
                  <Text style={[styles.timeLabel, { color: theme.textMuted, textAlign: 'right' }]}>
                    {formatClockMs(audioDurationMs)}
                  </Text>
                </View>
              )}
          </View>
        )}
      </View>

      {/* Bottom Tab Navigation Bar (>= 46pt touch targets, floating rounded pill across iOS & Android) */}
      <View style={[styles.bottomTabsHost, styles.bottomTabsIosHost]}>
        <GlassSurface theme={theme} borderRadius={999}>
          <View style={styles.bottomTabsInner}>
            {(
              [
                ['home', 'Home'],
                ['stream', 'Stream'],
                ...(isSignedInAccount ? ([['liked', 'Liked']] as const) : []),
              ] as Array<readonly [AppTab, string]>
            ).map(([tabKey, label]) => {
              const active = activeTab === tabKey;
              return (
                <Pressable
                  key={tabKey}
                  onPress={() => setActiveTab(tabKey)}
                  android_ripple={
                    Platform.OS === 'android'
                      ? { color: theme.rippleColor, borderless: true }
                      : undefined
                  }
                  style={[
                    styles.bottomTabBtn,
                    isPhoneLandscape && styles.bottomTabBtnLandscape,
                    active
                      ? {
                          backgroundColor: theme.activeIndicatorBg,
                          borderRadius: 999,
                        }
                      : null,
                  ]}
                >
                  {tabKey === 'stream' && (
                    <RadioWaveIcon
                      size={15}
                      waveColor={active ? theme.text : theme.textMuted}
                      accentColor={theme.accent}
                    />
                  )}
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.bottomTabLabel,
                      { color: active ? theme.text : theme.textMuted },
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              onPress={() => setCentersModalOpen(true)}
              android_ripple={
                Platform.OS === 'android'
                  ? { color: theme.rippleColor, borderless: true }
                  : undefined
              }
              style={[styles.bottomTabBtn, isPhoneLandscape && styles.bottomTabBtnLandscape]}
            >
              <Text numberOfLines={1} style={[styles.bottomTabLabel, { color: theme.textMuted }]}>
                Centers
              </Text>
            </Pressable>
          </View>
        </GlassSurface>
      </View>

      {queueNotice ? (
        <View
          style={[
            styles.queueToastBanner,
            { backgroundColor: theme.surface, borderColor: theme.accent, pointerEvents: 'none' },
          ]}
        >
          <Text numberOfLines={1} style={[styles.smallBtnText, { color: theme.text }]}>
            {queueNotice}
          </Text>
        </View>
      ) : null}

      <ThemePickerModal
        visible={themePickerOpen}
        onClose={() => setThemePickerOpen(false)}
        themePreference={themePreference}
        systemScheme={systemScheme}
        activeTheme={theme}
        onSelectTheme={handleSelectThemePreference}
      />

      <AccountModal
        visible={accountModalOpen}
        onClose={() => setAccountModalOpen(false)}
        theme={theme}
        user={authUser}
        apiBaseUrl={apiBaseUrl}
        firebaseConfigured={firebaseConfigured}
        syncStatus={syncStatus}
        lastSyncedAt={lastSyncedAt}
        preferences={practicePrefs}
        likedIds={likedIds}
        recentlyPlayedIds={recentlyPlayedIds}
        onUpdatePreferences={handleUpdatePracticePrefs}
        onOpenThemePicker={() => setThemePickerOpen(true)}
        onOpenCenters={() => setCentersModalOpen(true)}
        onSyncNow={() => pullLatestMobileCloudProfile(true)}
        onBeforeSignOut={() => flushCloudSync()}
        onSignedOut={() => {
          setAuthUser(null);
          setThemePreference(DEFAULT_GUEST_THEME_ID);
          themePrefRef.current = DEFAULT_GUEST_THEME_ID;
          void saveStoredThemePreference(DEFAULT_GUEST_THEME_ID);
        }}
        onSignedIn={(signedUser) => setAuthUser(signedUser)}
      />

      <CentersModal
        visible={centersModalOpen}
        onClose={() => setCentersModalOpen(false)}
        theme={theme}
        user={authUser}
        apiBaseUrl={apiBaseUrl}
        publicShareBaseUrl={publicShareBaseUrl}
        catalogEntries={catalogIndex.entries}
        preferredVoice={practicePrefs.preferredPitchVoice ?? 'both'}
        initialDeepLink={centersDeepLink}
        onConsumeDeepLink={() => setCentersDeepLink(null)}
        onOpenAuth={() => setAccountModalOpen(true)}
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

      {saveSetlistDraft ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setSaveSetlistDraft(null)}
        >
          <View style={styles.modalBackdrop}>
            <View style={styles.modalScroll}>
              <View
                style={[
                  styles.modalSheet,
                  { backgroundColor: theme.surface, borderColor: theme.borderStrong },
                ]}
              >
                <Text style={[styles.heroTitle, { color: theme.text }]}>
                  Save Setlist ({saveSetlistDraft.items.length})
                </Text>
                <TextInput
                  value={saveSetlistDraft.title}
                  onChangeText={(text) =>
                    setSaveSetlistDraft((prev) => (prev ? { ...prev, title: text } : null))
                  }
                  placeholder="Setlist title"
                  placeholderTextColor={theme.textMuted}
                  style={[
                    styles.modalInput,
                    { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text },
                  ]}
                />
                <TextInput
                  value={saveSetlistDraft.occasion}
                  onChangeText={(text) =>
                    setSaveSetlistDraft((prev) => (prev ? { ...prev, occasion: text } : null))
                  }
                  placeholder="Occasion (optional, e.g. Sunday Satsang)"
                  placeholderTextColor={theme.textMuted}
                  style={[
                    styles.modalInput,
                    { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text },
                  ]}
                />
                <View style={styles.recActionsRow}>
                  <Pressable
                    onPress={() => setSaveSetlistDraft(null)}
                    style={[
                      styles.smallBtn,
                      {
                        borderWidth: 1,
                        borderColor: theme.border,
                        backgroundColor: theme.surfaceRaised,
                      },
                    ]}
                  >
                    <Text style={[styles.smallBtnText, { color: theme.text }]}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    disabled={!saveSetlistDraft.title.trim()}
                    onPress={() => void handleSaveSetlistSubmit()}
                    style={[styles.smallBtn, { backgroundColor: theme.accent }]}
                  >
                    <Text style={[styles.smallBtnText, { color: theme.accentText }]}>
                      Save Setlist
                    </Text>
                  </Pressable>
                </View>
              </View>
            </View>
          </View>
        </Modal>
      ) : null}

      {brandMenuOpen ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setBrandMenuOpen(false)}
        >
          <Pressable
            style={styles.brandMenuBackdrop}
            onPress={() => setBrandMenuOpen(false)}
            accessibilityLabel="Dismiss bhaJamISai menu"
          >
            <Pressable
              onPress={() => {}}
              style={[
                styles.brandMenuCard,
                { backgroundColor: theme.surface, borderColor: theme.borderStrong },
              ]}
            >
              <Pressable
                onPress={() => {
                  setBrandMenuOpen(false);
                  setAboutModalOpen(true);
                }}
                style={styles.brandMenuRow}
                accessibilityRole="menuitem"
              >
                <Text style={[styles.brandMenuRowText, { color: theme.text }]}>About Us</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setBrandMenuOpen(false);
                  void Linking.openURL(PUBLIC_CONTACT_MAILTO).catch(() => {});
                }}
                style={[styles.brandMenuRow, { borderTopWidth: 1, borderTopColor: theme.border }]}
                accessibilityRole="menuitem"
              >
                <Text style={[styles.brandMenuRowText, { color: theme.text }]}>Contact Us</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setBrandMenuOpen(false);
                  void Linking.openURL(PRIVACY_POLICY_URL).catch(() => {});
                }}
                style={[styles.brandMenuRow, { borderTopWidth: 1, borderTopColor: theme.border }]}
                accessibilityRole="menuitem"
              >
                <Text style={[styles.brandMenuRowText, { color: theme.text }]}>Privacy Policy</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setBrandMenuOpen(false);
                  void Linking.openURL(TERMS_OF_SERVICE_URL).catch(() => {});
                }}
                style={[styles.brandMenuRow, { borderTopWidth: 1, borderTopColor: theme.border }]}
                accessibilityRole="menuitem"
              >
                <Text style={[styles.brandMenuRowText, { color: theme.text }]}>Terms of Service</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setBrandMenuOpen(false);
                  setFeedbackModalOpen(true);
                }}
                style={[styles.brandMenuRow, { borderTopWidth: 1, borderTopColor: theme.border }]}
                accessibilityRole="menuitem"
              >
                <Text style={[styles.brandMenuRowText, { color: theme.text }]}>App Feedback</Text>
              </Pressable>
            </Pressable>
          </Pressable>
        </Modal>
      ) : null}

      {aboutModalOpen ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setAboutModalOpen(false)}
        >
          <View style={styles.modalBackdrop}>
            <View style={styles.modalScroll}>
              <View
                style={[
                  styles.modalSheet,
                  { backgroundColor: theme.surface, borderColor: theme.borderStrong },
                ]}
              >
                <Text style={[styles.heroTitle, { color: theme.text }]}>About Us</Text>
                <Text style={[styles.aboutBodyText, { color: theme.text }]}>
                  {ABOUT_US_TEXT}
                </Text>
                <View style={styles.recActionsRow}>
                  <Pressable
                    onPress={() => {
                      setAboutModalOpen(false);
                      void Linking.openURL(PUBLIC_CONTACT_MAILTO).catch(() => {});
                    }}
                    style={[
                      styles.smallBtn,
                      {
                        borderWidth: 1,
                        borderColor: theme.border,
                        backgroundColor: theme.surfaceRaised,
                      },
                    ]}
                  >
                    <Text style={[styles.smallBtnText, { color: theme.accent }]}>Contact Us</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setAboutModalOpen(false)}
                    style={[styles.smallBtn, { backgroundColor: theme.accent }]}
                  >
                    <Text style={[styles.smallBtnText, { color: theme.accentText }]}>Close</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          </View>
        </Modal>
      ) : null}

      <SlideshowModal
        visible={Boolean(slideshowState?.open)}
        onClose={() => setSlideshowState(null)}
        theme={theme}
        sketchId={activeSketchId}
        deckTitle={slideshowState?.deckTitle ?? 'Slideshow'}
        items={slideshowState?.items ?? []}
        initialIndex={slideshowState?.initialIndex ?? 0}
        catalogEntries={catalogIndex.entries}
        bhajanCache={bhajanCache}
        ensureDetail={ensureDetailForSlideshow}
        preferredScript={practicePrefs.preferredScript ?? 'auto'}
        showMeaningDefault={practicePrefs.showMeaning ?? true}
        preferredPitchVoice={practicePrefs.preferredPitchVoice ?? 'both'}
        isPlaying={effectiveStreamPlaying}
        onTogglePlayPause={handleToggleStreamPlayPause}
        onPlaySlideEntry={(entry) => playEntryInStream(entry, { openPlayer: false })}
        followStream={Boolean(slideshowState?.followStream)}
        sessionMode={Boolean(slideshowState?.sessionMode)}
        alternates={slideshowState?.alternates}
        onActiveSlotChange={(slotId) => {
          if (slideshowState?.isLiveSession && slideshowState.centerId && slideshowState.sessionId) {
            void patchMobileCenterSession(
              apiBaseUrl,
              slideshowState.centerId,
              slideshowState.sessionId,
              {
                action: 'set_live_slot',
                liveSlotId: slotId,
              },
            ).catch(() => {
              // Live slot sync is best-effort for active curators
            });
          }
        }}
        onShareDeck={({ items, activeBhajanId }) => {
          if (items.length <= 1 && activeBhajanId) {
            const url = buildBhajanShareUrl(publicShareBaseUrl, {
              bhajanId: activeBhajanId,
              mode: 'projector',
              script: practicePrefs.preferredScript,
            });
            void sharePublicUrl(url, slideshowState?.deckTitle ?? 'Bhajan Projector');
            return;
          }
          void shareMobilePlaylistItems(
            slideshowState?.deckTitle ?? 'Slideshow',
            items,
            'projector',
          );
        }}
        activeStreamEntry={activeStreamEntry}
        upcomingStreamEntries={getUpcomingPrefetchEntries({
          baseQueue: streamQueue,
          baseIndex: safeStreamIdx,
          userQueue,
          activeEntryId: activeStreamEntry?.id ?? null,
          count: 3,
        })}
        streamPositionLabel={
          streamQueue.length > 0
            ? `${tempPlaylist?.label ?? 'Stream Radio'} · ${safeStreamIdx + 1}/${streamQueue.length}`
            : null
        }
        onPrevTrack={() => advanceStream(-1)}
        onNextTrack={() => advanceStream(1)}
        activeStreamRecordingId={streamPreferredRec?.id ?? null}
        streamMediaMode={streamMediaMode}
        initialDualScript={slideshowState?.initialDualScript}
        initialAspectRatio={slideshowState?.initialAspectRatio}
        initialShowMeaning={slideshowState?.initialShowMeaning}
        onSelectRecording={(bhajanId, recordingId) => {
          setSelectedStreamRecording({ bhajanId, recordingId });
          if (bhajanId !== activeStreamEntry?.id) {
            const target = catalogIndex.entries.find((e) => e.id === bhajanId);
            if (target) playEntryInStream(target, { openPlayer: false });
          }
        }}
      />

      <RecordingVersionsModal
        visible={versionsModalOpen}
        onClose={() => setVersionsModalOpen(false)}
        theme={theme}
        bhajanTitle={activeStreamEntry?.title || 'Bhajan'}
        recordings={streamRecordings}
        activeRecordingId={streamPreferredRec?.id ?? null}
        defaultRecordingId={streamDefaultRecordingId}
        onSelectRecording={(recId) => {
          if (!activeStreamEntry) return;
          setSelectedStreamRecording({ bhajanId: activeStreamEntry.id, recordingId: recId });
        }}
      />

      <SuggestLyricsModal
        visible={suggestModalOpen}
        onClose={() => {
          setSuggestModalOpen(false);
          setSuggestLyricsBhajan(null);
          setSuggestModalInitialScript(null);
          setSuggestModalPrefillTitle('');
        }}
        theme={theme}
        bhajan={suggestLyricsBhajan}
        activeScriptIndex={safeStreamLyricsIdx}
        initialMode={suggestModalInitialMode}
        initialScript={suggestModalInitialScript}
        initialNewTitle={suggestModalPrefillTitle}
        user={authUser}
        apiBaseUrl={apiBaseUrl}
      />

      <MobileAddToPlaylistModal
        visible={Boolean(addToPlaylistEntry)}
        entry={addToPlaylistEntry}
        playlists={savedSetlists}
        theme={theme}
        onClose={() => setAddToPlaylistEntry(null)}
        onToggleInPlaylist={handleToggleEntryInPlaylist}
        onCreateAndAdd={handleCreatePlaylistAndAdd}
      />

      <MobilePlaylistDetailModal
        visible={Boolean(openPlaylist)}
        playlist={openPlaylist}
        catalogEntries={catalogIndex.entries}
        theme={theme}
        onClose={() => setOpenPlaylistId(null)}
        onRename={handleRenamePersonalPlaylist}
        onPlay={(pl) => handlePlaySetlist(pl)}
        onProject={(pl) => openSlideshowForSetlist(pl, 0)}
        onShare={(pl) => void shareMobilePlaylistItems(pl.title, pl.items)}
        onDelete={handleDeleteSetlist}
        onMoveItem={handleMoveSetlistItem}
        onRemoveItem={handleRemoveSetlistItem}
        onAddEntry={handleAddEntryToPlaylist}
      />

      <AppFeedbackModal
        visible={feedbackModalOpen}
        apiBaseUrl={apiBaseUrl}
        theme={theme}
        themeId={themePreference}
        activeRoute={`/${activeTab}`}
        onClose={() => setFeedbackModalOpen(false)}
      />

      <BhajamiSplashOverlay
        visible={showSplashOverlay}
        ready={bootHydrated}
        progress={bootProgress}
        onFinish={() => setShowSplashOverlay(false)}
      />
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <MobileErrorBoundary apiBaseUrl={DEFAULT_API_BASE}>
        <AppShell />
      </MobileErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, position: 'relative' },
  header: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  headerBrand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  brandIcon: {
    width: 32,
    height: 32,
    borderRadius: 8,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'nowrap',
    justifyContent: 'flex-end',
    gap: 6,
    flexShrink: 1,
    maxWidth: '100%',
  },
  brandTitle: { fontSize: 18, fontWeight: '700' },
  accountHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    flexShrink: 1,
    minWidth: 0,
  },
  accountHeaderAvatar: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountHeaderAvatarText: {
    fontSize: 10,
    fontWeight: '700',
  },
  greetingBanner: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  greetingTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  setlistCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    gap: 8,
  },
  setlistEditWrap: {
    marginTop: 4,
    paddingTop: 8,
    borderTopWidth: 1,
    gap: 6,
  },
  setlistEditRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandSubtitle: { fontSize: 12, marginTop: 2 },
  modeButton: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 36,
    justifyContent: 'center',
  },
  modeButtonText: { fontSize: 12, fontWeight: '600' },
  themeHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  themeHeaderSwatches: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  themeHeaderDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 1.2,
  },
  themeHeaderDotOverlap: {
    marginLeft: -4,
  },
  segmentedPillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    padding: 4,
    borderWidth: 1,
  },
  lyricsSizeBox: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginBottom: 8,
    gap: 6,
  },
  scrubberBox: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  scrubberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  miniScrubberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    width: '100%',
  },
  timeLabel: {
    fontSize: 11,
    fontWeight: '600',
    minWidth: 34,
    fontVariant: ['tabular-nums'],
  },
  container: { padding: 14, gap: 14, paddingBottom: 24 },
  sectionStack: { gap: 10 },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  searchHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  searchActionWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  tempPlaylistBanner: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  tempPlaylistTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  sectionHeading: { fontSize: 16, fontWeight: '700' },
  card: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 12,
  },
  streamStageCard: {
    borderBottomWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  miniDockCard: {
    borderTopWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  miniDockCardLandscape: {
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
  miniDockCardVideoTop: {
    flexDirection: 'column-reverse',
    alignItems: 'center',
    borderTopWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
  },
  miniDockCardVideoLeftGrid: {
    flexDirection: 'row-reverse',
    alignItems: 'center',
    borderTopWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 8,
    gap: 8,
  },
  miniDockCardVideoRight: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 10,
  },
  miniDockAudioCol: {
    gap: 8,
  },
  miniDockTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  miniDockVideoCol: {
    flex: 1,
    minWidth: 0,
    gap: 8,
  },
  miniShowLyricsBtn: {
    borderWidth: 1,
    borderRadius: 10,
    minHeight: 34,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniLyricsPanel: {
    width: '100%',
    borderWidth: 1,
    borderRadius: 12,
    overflow: 'hidden',
  },
  miniLyricsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderBottomWidth: 1,
  },
  miniLyricsTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  miniLyricsActionBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
    minHeight: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniLyricsActionText: {
    fontSize: 11,
    fontWeight: '700',
  },
  miniLyricsScrollAudio: {
    height: 220,
  },
  miniLyricsScrollWithVideo: {
    height: 168,
  },
  miniLyricsScrollTabletVideo: {
    height: 158,
  },
  miniLyricsScrollContent: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 3,
  },
  miniLyricsLine: {
    fontSize: 13.5,
    lineHeight: 20,
  },
  miniMetaLine: {
    fontSize: 11,
    marginTop: 1,
  },
  miniKicker: {
    fontSize: 10,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  miniControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  miniControlsWrap: {
    flexWrap: 'wrap',
  },
  miniIconBtn: {
    borderWidth: 1,
    borderRadius: 10,
    minWidth: 36,
    minHeight: 36,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniIconBtnCompact: {
    borderWidth: 1,
    borderRadius: 9,
    minWidth: 34,
    minHeight: 34,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniControlsRowTight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  miniControlsEvenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  miniControlsGridRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  miniGridBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 38,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniGridCloseBtn: {
    width: 30,
    height: 30,
    borderWidth: 1,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniGridTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    lineHeight: 18,
  },
  miniLyricsTransportBar: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  miniYtWrap: {
    alignSelf: 'flex-start',
  },
  heroTitle: { fontSize: 20, fontWeight: '700' },
  heroActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
  },
  bhajanTitle: { fontSize: 18, fontWeight: '700' },
  metaLine: { fontSize: 13, lineHeight: 19 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  badge: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 },
  badgeText: { fontSize: 11, fontWeight: '700' },
  pitchBox: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 10 },
  pitchHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6 },
  refSwitch: { flexDirection: 'row', gap: 6 },
  refPill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  refPillText: { fontSize: 11, fontWeight: '600' },
  transposeControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  stepBtn: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  stepBtnText: { fontWeight: '700', fontSize: 13 },
  pitchReadout: { alignItems: 'center', flex: 1 },
  pitchValue: { fontSize: 15, fontWeight: '700' },
  pitchSub: { fontSize: 12, marginTop: 2 },
  playerRow: { flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  playBtn: {
    flexGrow: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBtnText: { fontWeight: '700', fontSize: 14 },
  secondaryBtn: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: 'center',
  },
  secondaryBtnText: { fontWeight: '600', fontSize: 13 },
  smallBtn: {
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
    minHeight: 36,
    justifyContent: 'center',
  },
  smallBtnText: { fontSize: 12, fontWeight: '700' },
  statusText: { fontSize: 12, lineHeight: 17 },
  chipsRow: { flexDirection: 'row', marginVertical: 2 },
  chip: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, marginRight: 8 },
  lyricsBox: { gap: 4 },
  lyricLine: { fontSize: 15, lineHeight: 22 },
  catalogSection: { gap: 10 },
  searchInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 15,
  },
  recCard: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  recActionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  secondarySearchBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 4,
    marginTop: 4,
  },
  secondarySearchHeading: { fontSize: 13.5, fontWeight: '700' },
  secondarySearchSub: { fontSize: 11.5, marginBottom: 4 },
  secondarySearchList: { marginTop: 2 },
  secondarySearchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 8,
  },
  secondaryRowTitle: { fontSize: 13.5, fontWeight: '600', lineHeight: 18 },
  secondaryRowMeta: { fontSize: 11.5, marginTop: 2 },
  secondaryRowActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  compactActionBtn: {
    borderRadius: 8,
    minWidth: 34,
    minHeight: 34,
    paddingHorizontal: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactActionText: { fontSize: 12, fontWeight: '700' },
  listRow: { borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 8 },
  userQueueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  recentHorizontalRow: {
    gap: 8,
    paddingVertical: 2,
  },
  recentTile: {
    width: 190,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 2,
  },
  recentTileTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  queueToastBanner: {
    position: 'absolute',
    alignSelf: 'center',
    bottom: 76,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    ...(Platform.select({
      web: { boxShadow: '0px 4px 8px rgba(0, 0, 0, 0.2)' } as unknown as ViewStyle,
      default: {
        elevation: 6,
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.2,
        shadowRadius: 8,
      },
    }) ?? {}),
    maxWidth: '88%',
  },
  listTitle: { fontSize: 15, fontWeight: '600' },
  listMeta: { fontSize: 12, marginTop: 2 },
  bottomTabsHost: {
    paddingTop: 4,
  },
  bottomTabsIosHost: {
    paddingHorizontal: 12,
    paddingBottom: 8,
  },
  bottomTabsInner: {
    flexDirection: 'row',
    paddingHorizontal: 6,
    paddingVertical: 5,
    gap: 6,
  },
  bottomTabBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  bottomTabLabel: { fontSize: 12, fontWeight: '700' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
  },
  modalScroll: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 16,
  },
  modalSheet: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 10 },
  modalTextArea: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    minHeight: 110,
    textAlignVertical: 'top',
  },
  modalInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  npControlsCluster: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  trackRow: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
  },
  trackRowMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  trackRowIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  trackRowTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  trackRowTitle: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  trackRowActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
  },
  headerLandscape: {
    paddingVertical: 6,
  },
  headerCompactBtn: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    minHeight: 34,
  },
  accountSyncDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  greetingActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  greetingActionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5,
    minHeight: 32,
  },
  greetingActionText: {
    fontSize: 12,
    fontWeight: '700',
  },
  intentRowsStack: {
    gap: 5,
  },
  intentRowsGridLandscape: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 6,
  },
  intentGridCellLandscape: {
    width: '49%',
  },
  chipCompact: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    marginRight: 6,
  },
  homeSelectionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 2,
  },
  homeSelectionText: {
    fontSize: 12,
    flexShrink: 1,
  },
  exploreReshuffleBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  recCardsLandscapeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 10,
  },
  bottomTabBtnLandscape: {
    flexDirection: 'row',
    gap: 5,
    minHeight: 38,
    paddingVertical: 4,
  },
  practiceStageHost: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 8,
  },
  practiceStageHostLandscape: {
    width: '45%',
    borderRightWidth: 1,
  },
  practiceTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  practiceHeroActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  practiceIconBtn: {
    minWidth: 34,
    minHeight: 34,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  practicePitchPill: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  practiceActionBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  practiceBarBtn: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    minHeight: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  practiceLyricsToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 4,
  },
  practiceStepperPill: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 4,
    paddingVertical: 2,
    gap: 2,
  },
  practiceStepperBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    minHeight: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  practiceStepperVal: {
    fontSize: 12,
    fontWeight: '700',
    minWidth: 22,
    textAlign: 'center',
  },
  brandMenuCaret: {
    fontSize: 11,
    lineHeight: 14,
    marginLeft: -2,
  },
  brandMenuBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.18)',
    paddingTop: Platform.OS === 'ios' ? 96 : 62,
    paddingHorizontal: 14,
  },
  brandMenuCard: {
    alignSelf: 'flex-start',
    minWidth: 196,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  brandMenuRow: {
    minHeight: 46,
    paddingHorizontal: 16,
    paddingVertical: 12,
    justifyContent: 'center',
  },
  brandMenuRowText: {
    fontSize: 15,
    fontWeight: '600',
  },
  aboutBodyText: {
    fontSize: 15,
    lineHeight: 23,
  },
});
