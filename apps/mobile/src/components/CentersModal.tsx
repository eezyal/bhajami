import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  analyzeSessionFlow,
  buildCenterDeepLinkUrl,
  buildSessionShareUrl,
  CHROMATIC_PITCHES,
  computeSessionBalanceSummary,
  countSingerQuotaSlots,
  DEFAULT_MAX_SLOTS_PER_SINGER,
  formatCenterRoleLabel,
  formatDualPitchLabel,
  formatSessionLineupSummary,
  groupCandidatePoolByBhajan,
  isCenterCoordinatorRole,
  isCenterCuratorRole,
  projectAlternateSessionSlotsToSlideshowItems,
  projectSelectedSessionSlotsToSlideshowItems,
  reorderSetlistItems,
  searchBhajanIndexEntries,
  suggestDevotionalOrder,
  withHexAlpha,
  type BhajanIndexEntry,
  type CenterJoinMode,
  type CenterMemberDoc,
  type CenterNotificationDoc,
  type CenterRequestedMix,
  type CenterSessionDoc,
  type CenterSessionShareAccess,
  type CenterSessionSlot,
  type CenterSessionStatus,
  type CenterSessionType,
  type CenterSlotCoordinationStatus,
  type CenterSlotThreadDoc,
  type CenterSpeedSlotKind,
  type CenterTeamInvitePublicView,
  type DevotionalThemeDefinition,
  type SetlistItem,
  type UserPitchVoicePreference,
} from '@bhajami/shared';
import { DEFAULT_CDN_BASE_URL } from '../lib/cloud-catalog';
import {
  computeMobileLivePollDelayMs,
  createMobileCenter,
  createMobileCenterSession,
  createMobileCenterTeamInvite,
  dismissMobileCenterNotification,
  fetchMobileCenterInbox,
  fetchMobileCenterMembers,
  fetchMobileCenters,
  fetchMobileCenterSessionDetail,
  fetchMobileCenterSessions,
  fetchMobileCenterTeamInvites,
  fetchMobileLiveSessionPoll,
  fetchMobileSharedSession,
  fetchMobileSlotThread,
  joinOrLeaveMobileCenter,
  mutateMobileCenterMember,
  patchMobileCenterSession,
  postMobileSlotMessage,
  respondToMobileTeamInvite,
  signupMobileCenterSession,
  submitMobileCenterRegistrationRequest,
  submitMobileSlotToCatalog,
  type MobileCenterSummary,
  type MobileSharedSessionView,
} from '../lib/mobile-centers';
import type { MobileSessionUser } from '../lib/mobile-firebase';
import { DevotionalButton } from './DevotionalButton';

export interface MobileCentersSlideshowOptions {
  sessionMode?: boolean;
  alternates?: SetlistItem[];
  centerId?: string;
  sessionId?: string;
  isLiveSession?: boolean;
}

export interface MobileCentersDeepLink {
  centerId?: string;
  sessionId?: string;
  teamInviteCode?: string;
  sessionShareToken?: string;
  autoProject?: boolean;
}

interface CentersModalProps {
  visible: boolean;
  onClose: () => void;
  theme: DevotionalThemeDefinition;
  user: MobileSessionUser | null;
  apiBaseUrl: string;
  publicShareBaseUrl?: string;
  catalogEntries: readonly BhajanIndexEntry[];
  preferredVoice?: UserPitchVoicePreference;
  initialDeepLink?: MobileCentersDeepLink | null;
  onConsumeDeepLink?: () => void;
  onOpenAuth: () => void;
  onOpenSlideshow: (
    deckTitle: string,
    items: SetlistItem[],
    initialIndex?: number,
    options?: MobileCentersSlideshowOptions,
  ) => void;
}

const SESSION_TYPE_TARGET: Record<CenterSessionType, number> = {
  regular: 9,
  short_set: 4,
  festival: 12,
};

export function CentersModal({
  visible,
  onClose,
  theme,
  user,
  apiBaseUrl,
  publicShareBaseUrl,
  catalogEntries,
  preferredVoice = 'both',
  initialDeepLink = null,
  onConsumeDeepLink,
  onOpenAuth,
  onOpenSlideshow,
}: CentersModalProps) {
  const shareBase = (publicShareBaseUrl || apiBaseUrl).replace(/\/+$/, '');

  const [centers, setCenters] = useState<MobileCenterSummary[]>([]);
  const [selectedCenterId, setSelectedCenterId] = useState('');
  const [subTab, setSubTab] = useState<'sessions' | 'members'>('sessions');
  const [sessions, setSessions] = useState<CenterSessionDoc[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [activeSession, setActiveSession] = useState<CenterSessionDoc | null>(null);
  const [members, setMembers] = useState<CenterMemberDoc[]>([]);

  // Inbox & Team Invites
  const [pendingInvites, setPendingInvites] = useState<CenterTeamInvitePublicView[]>([]);
  const [notifications, setNotifications] = useState<CenterNotificationDoc[]>([]);
  const [teamInviteCode, setTeamInviteCode] = useState('');
  const [teamInvitesList, setTeamInvitesList] = useState<CenterTeamInvitePublicView[]>([]);
  const [inviteTeamEmail, setInviteTeamEmail] = useState('');
  const [revealedTeamInvite, setRevealedTeamInvite] = useState<{
    code: string;
    link: string;
  } | null>(null);

  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [revealedCode, setRevealedCode] = useState<string | null>(null);
  const [inviteInputs, setInviteInputs] = useState<Record<string, string>>({});

  // Request Register Center form
  const [showRequestForm, setShowRequestForm] = useState(false);
  const [reqName, setReqName] = useState('');
  const [reqPhone, setReqPhone] = useState('');
  const [reqCenterName, setReqCenterName] = useState('');
  const [reqAddress, setReqAddress] = useState('');
  const [reqCity, setReqCity] = useState('');

  // Admin direct create center
  const [showCreateCenter, setShowCreateCenter] = useState(false);
  const [newCenterName, setNewCenterName] = useState('');
  const [newCenterCity, setNewCenterCity] = useState('');
  const [newCenterJoinMode, setNewCenterJoinMode] = useState<CenterJoinMode>('invite_code');

  // New session form
  const [showNewSession, setShowNewSession] = useState(false);
  const [newSessionTitle, setNewSessionTitle] = useState('Thursday Evening Bhajans');
  const [newSessionDate, setNewSessionDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [newSessionType, setNewSessionType] = useState<CenterSessionType>('regular');
  const [newSessionMix, setNewSessionMix] = useState<CenterRequestedMix>('one_slow_one_fast');
  const [newSessionDeity, setNewSessionDeity] = useState('');
  const [newSessionFormUrl, setNewSessionFormUrl] = useState('');

  // Sign-up form
  const [signupMode, setSignupMode] = useState<'catalog' | 'unlisted'>('catalog');
  const [signupSearch, setSignupSearch] = useState('');
  const [pickedBhajan, setPickedBhajan] = useState<BhajanIndexEntry | null>(null);
  const [unlistedTitle, setUnlistedTitle] = useState('');
  const [unlistedDeity, setUnlistedDeity] = useState('');
  const [unlistedTempo, setUnlistedTempo] = useState('Medium');
  const [signupSpeedKind, setSignupSpeedKind] = useState<CenterSpeedSlotKind>('slow_medium');
  const [signupVoice, setSignupVoice] = useState<'gents' | 'ladies'>(
    preferredVoice === 'ladies' ? 'ladies' : 'gents',
  );
  const [signupPitch, setSignupPitch] = useState('');
  const [signupPitchUnsure, setSignupPitchUnsure] = useState(false);
  const [signupHasThirdSpeed, setSignupHasThirdSpeed] = useState(false);
  const [signupLyrics, setSignupLyrics] = useState('');
  const [signupNotes, setSignupNotes] = useState('');
  const [showPitchPicker, setShowPitchPicker] = useState(false);

  // Manual / Guest slot
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualTitle, setManualTitle] = useState('');
  const [manualSinger, setManualSinger] = useState('');
  const [manualVoice, setManualVoice] = useState<'gents' | 'ladies'>('gents');
  const [manualPitch, setManualPitch] = useState('');
  const [manualLyrics, setManualLyrics] = useState('');
  const [manualThirdSpeed, setManualThirdSpeed] = useState(false);

  // 1-on-1 Slot Thread Modal
  const [threadSlot, setThreadSlot] = useState<CenterSessionSlot | null>(null);
  const [slotThread, setSlotThread] = useState<CenterSlotThreadDoc | null>(null);
  const [threadMsgBody, setThreadMsgBody] = useState('');
  const [threadSuggestedPitch, setThreadSuggestedPitch] = useState('');
  const [threadCoordStatus, setThreadCoordStatus] = useState<CenterSlotCoordinationStatus | ''>('');
  const [threadSendEmail, setThreadSendEmail] = useState(false);

  const [handoverUid, setHandoverUid] = useState<string | null>(null);
  const [sharedSessionView, setSharedSessionView] = useState<{
    shareToken: string;
    data: MobileSharedSessionView | null;
    loading: boolean;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    if (preferredVoice === 'gents' || preferredVoice === 'ladies') {
      setSignupVoice(preferredVoice);
    }
  }, [preferredVoice]);

  useEffect(() => {
    if (user?.name && !reqName) {
      setReqName(user.name);
    }
  }, [reqName, user?.name]);

  const loadInbox = useCallback(async () => {
    if (!user) return;
    try {
      const data = await fetchMobileCenterInbox(apiBaseUrl);
      setPendingInvites(data.pendingTeamInvites ?? []);
      setNotifications(data.notifications ?? []);
    } catch {
      // Non-fatal
    }
  }, [apiBaseUrl, user]);

  const loadCenters = useCallback(async () => {
    if (!user) return;
    setErrorMessage(null);
    try {
      const data = await fetchMobileCenters(apiBaseUrl);
      setCenters(data.centers);
      setSelectedCenterId((prev) => {
        if (prev && data.centers.some((c) => c.id === prev)) return prev;
        const active = data.centers.find((c) => c.myMembership?.status === 'active');
        return active?.id ?? '';
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load Sai Centers.');
    }
  }, [apiBaseUrl, user]);

  useEffect(() => {
    if (visible && user) {
      void loadCenters();
      void loadInbox();
    }
  }, [loadCenters, loadInbox, user, visible]);

  useEffect(() => {
    if (!visible || !initialDeepLink) return;
    if (initialDeepLink.centerId) {
      setSelectedCenterId(initialDeepLink.centerId);
      setSubTab('sessions');
    }
    if (initialDeepLink.sessionId) {
      setSelectedSessionId(initialDeepLink.sessionId);
    }
    if (initialDeepLink.teamInviteCode) {
      setTeamInviteCode(initialDeepLink.teamInviteCode);
    }
    if (initialDeepLink.sessionShareToken) {
      const token = initialDeepLink.sessionShareToken;
      setSharedSessionView({ shareToken: token, data: null, loading: true, error: null });
      void fetchMobileSharedSession(apiBaseUrl, token)
        .then((payload) => {
          setSharedSessionView({ shareToken: token, data: payload, loading: false, error: null });
          if (initialDeepLink.autoProject) {
            const slides = projectSelectedSessionSlotsToSlideshowItems(payload.session);
            if (slides.length > 0) {
              onClose();
              onOpenSlideshow(
                `${payload.center.name} · ${payload.session.title}`,
                slides,
                0,
                {
                  sessionMode: true,
                  alternates: projectAlternateSessionSlotsToSlideshowItems(payload.session),
                  centerId: payload.center.id,
                  sessionId: payload.session.id,
                  isLiveSession: payload.session.status === 'in_progress',
                },
              );
            }
          }
        })
        .catch((err) => {
          setSharedSessionView({
            shareToken: token,
            data: null,
            loading: false,
            error: err instanceof Error ? err.message : 'Unable to open shared session.',
          });
        });
    }
    onConsumeDeepLink?.();
  }, [apiBaseUrl, initialDeepLink, onClose, onConsumeDeepLink, onOpenSlideshow, visible]);

  const selectedCenter = useMemo(
    () => centers.find((c) => c.id === selectedCenterId) ?? null,
    [centers, selectedCenterId],
  );

  const myRole = selectedCenter?.myMembership?.role;
  const isSelectedCoordinator = Boolean(
    selectedCenter &&
      user &&
      (isCenterCoordinatorRole(selectedCenter, user.uid) || myRole === 'coordinator'),
  );
  const isSelectedCurator = Boolean(
    selectedCenter &&
      user &&
      (isSelectedCoordinator ||
        isCenterCuratorRole(selectedCenter, user.uid) ||
        myRole === 'bhajan_team'),
  );

  const canAccessWorkspace = Boolean(
    selectedCenter && selectedCenter.myMembership?.status === 'active',
  );

  const loadWorkspace = useCallback(async () => {
    if (!user || !selectedCenterId || !canAccessWorkspace) {
      setSessions([]);
      setMembers([]);
      setActiveSession(null);
      setTeamInvitesList([]);
      return;
    }
    try {
      const [sessData, memData] = await Promise.all([
        fetchMobileCenterSessions(apiBaseUrl, selectedCenterId),
        fetchMobileCenterMembers(apiBaseUrl, selectedCenterId),
      ]);
      setSessions(sessData.sessions);
      setMembers(memData.members);
      setSelectedSessionId((prev) => {
        if (prev && sessData.sessions.some((s) => s.id === prev)) return prev;
        const live = sessData.sessions.find((s) => s.status === 'in_progress');
        if (live) return live.id;
        return sessData.sessions.find((s) => s.status === 'open')?.id ?? sessData.sessions[0]?.id ?? '';
      });
      if (isSelectedCoordinator) {
        void fetchMobileCenterTeamInvites(apiBaseUrl, selectedCenterId)
          .then((r) => setTeamInvitesList(r.invites ?? []))
          .catch(() => setTeamInvitesList([]));
      } else {
        setTeamInvitesList([]);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load sessions.');
    }
  }, [apiBaseUrl, canAccessWorkspace, isSelectedCoordinator, selectedCenterId, user]);

  useEffect(() => {
    if (visible) void loadWorkspace();
  }, [loadWorkspace, visible]);

  const loadActiveSession = useCallback(async () => {
    if (!user || !selectedCenterId || !selectedSessionId || !canAccessWorkspace) {
      setActiveSession(null);
      return;
    }
    try {
      const res = await fetchMobileCenterSessionDetail(
        apiBaseUrl,
        selectedCenterId,
        selectedSessionId,
      );
      setActiveSession(res.session);
      setSessions((prev) => prev.map((s) => (s.id === res.session.id ? res.session : s)));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load session details.');
    }
  }, [apiBaseUrl, canAccessWorkspace, selectedCenterId, selectedSessionId, user]);

  useEffect(() => {
    if (visible) void loadActiveSession();
  }, [loadActiveSession, visible]);

  const liveInProgressSession = useMemo(
    () =>
      (activeSession?.status === 'in_progress' ? activeSession : null) ||
      sessions.find((s) => s.status === 'in_progress') ||
      null,
    [activeSession, sessions],
  );

  const livePollEtagRef = useRef<string | null>(null);

  useEffect(() => {
    if (!visible || !liveInProgressSession || !selectedCenterId || !canAccessWorkspace) return;
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const sessionId = liveInProgressSession.id;
    const shareToken =
      liveInProgressSession.shareAccess && liveInProgressSession.shareAccess !== 'off'
        ? liveInProgressSession.shareToken ?? null
        : null;
    livePollEtagRef.current = null;

    const isForeground = (): boolean => {
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        return document.visibilityState === 'visible';
      }
      return AppState.currentState === 'active';
    };

    const runPoll = async () => {
      if (cancelled || !isForeground()) return;
      try {
        const res = await fetchMobileLiveSessionPoll(apiBaseUrl, {
          centerId: selectedCenterId,
          sessionId,
          shareToken,
          etag: livePollEtagRef.current,
          cdnBaseUrl: DEFAULT_CDN_BASE_URL,
        });
        if (cancelled) return;
        livePollEtagRef.current = res.etag;
        if (!res.notModified) {
          setSessions((prev) => prev.map((s) => (s.id === res.session.id ? res.session : s)));
          if (selectedSessionId === res.session.id) {
            setActiveSession(res.session);
          }
        }
      } catch {
        // Non-fatal background poll
      }
    };

    const scheduleNext = () => {
      if (cancelled || !isForeground()) return;
      timerId = setTimeout(() => {
        void runPoll().finally(() => scheduleNext());
      }, computeMobileLivePollDelayMs());
    };

    const handleResumeOrPause = () => {
      if (cancelled) return;
      if (isForeground()) {
        if (timerId !== null) clearTimeout(timerId);
        void runPoll().finally(() => scheduleNext());
      } else if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    };

    scheduleNext();
    const appStateSub = AppState.addEventListener('change', handleResumeOrPause);
    const hasWebDoc = Platform.OS === 'web' && typeof document !== 'undefined';
    if (hasWebDoc) {
      document.addEventListener('visibilitychange', handleResumeOrPause);
    }

    return () => {
      cancelled = true;
      if (timerId !== null) clearTimeout(timerId);
      appStateSub.remove();
      if (hasWebDoc) {
        document.removeEventListener('visibilitychange', handleResumeOrPause);
      }
    };
  }, [
    apiBaseUrl,
    canAccessWorkspace,
    liveInProgressSession?.id,
    liveInProgressSession?.shareAccess,
    liveInProgressSession?.shareToken,
    selectedCenterId,
    selectedSessionId,
    visible,
  ]);

  const pickerSuggestions = useMemo(() => {
    const q = signupSearch.trim();
    if (!q) return catalogEntries.slice(0, 5);
    return searchBhajanIndexEntries(catalogEntries, q, { limit: 6 }).results.map((r) => r.entry);
  }, [catalogEntries, signupSearch]);

  const candidateGroups = useMemo(
    () => (activeSession ? groupCandidatePoolByBhajan(activeSession.slots) : []),
    [activeSession],
  );

  const balanceSummary = useMemo(
    () => (activeSession ? computeSessionBalanceSummary(activeSession) : null),
    [activeSession],
  );

  const flowAnalysis = useMemo(
    () => (activeSession ? analyzeSessionFlow(activeSession) : null),
    [activeSession],
  );

  const selectedOrderedSlots = useMemo(() => {
    if (!activeSession) return [];
    const slotMap = new Map(activeSession.slots.map((s) => [s.slotId, s]));
    return activeSession.finalizedOrder
      .map((id) => slotMap.get(id))
      .filter((s): s is CenterSessionSlot => Boolean(s && s.slotStatus === 'selected'));
  }, [activeSession]);

  const shareTextOrUrl = async (title: string, message: string, url?: string) => {
    try {
      await Share.share({
        title,
        message: url ? `${message}\n${url}` : message,
        ...(url ? { url } : {}),
      });
    } catch {
      setStatusMessage(url || message);
    }
  };

  const launchSlideshow = (sess: CenterSessionDoc, startIdx = 0) => {
    if (!selectedCenter) return;
    onClose();
    onOpenSlideshow(
      `${selectedCenter.name} · ${sess.title}`,
      projectSelectedSessionSlotsToSlideshowItems(sess),
      startIdx,
      {
        sessionMode: true,
        alternates: projectAlternateSessionSlotsToSlideshowItems(sess),
        centerId: selectedCenter.id,
        sessionId: sess.id,
        isLiveSession: sess.status === 'in_progress',
      },
    );
  };

  // Handlers
  const handleSubmitRegistrationRequest = async () => {
    if (!reqName.trim() || !reqCenterName.trim() || !reqAddress.trim() || !reqCity.trim() || !reqPhone.trim()) {
      setErrorMessage('Please fill in Name, Center Name, Address, City, and Phone Number.');
      return;
    }
    setBusy(true);
    setErrorMessage(null);
    try {
      await submitMobileCenterRegistrationRequest(apiBaseUrl, {
        requesterName: reqName.trim(),
        centerName: reqCenterName.trim(),
        address: reqAddress.trim(),
        city: reqCity.trim(),
        phoneNumber: reqPhone.trim(),
      });
      setShowRequestForm(false);
      setReqCenterName('');
      setReqAddress('');
      setReqCity('');
      setReqPhone('');
      setStatusMessage('Center registration request sent to Website Admin for offline verification.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to submit registration request.');
    } finally {
      setBusy(false);
    }
  };

  const handleRespondTeamInvite = async (
    params: { inviteId?: string; inviteCode?: string },
    action: 'accept' | 'decline',
  ) => {
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await respondToMobileTeamInvite(apiBaseUrl, { ...params, action });
      if (action === 'accept' && res.center) {
        setTeamInviteCode('');
        setStatusMessage(`Joined Bhajan Team for ${res.center.name}!`);
        await Promise.all([loadCenters(), loadInbox()]);
        setSelectedCenterId(res.center.id);
      } else {
        setStatusMessage('Invite declined.');
        await loadInbox();
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to respond to team invite.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async (center: MobileCenterSummary) => {
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await joinOrLeaveMobileCenter(apiBaseUrl, center.id, {
        action: 'join',
        inviteCode: inviteInputs[center.id]?.trim() || undefined,
        preferredVoice: preferredVoice === 'ladies' ? 'ladies' : 'gents',
      });
      await loadCenters();
      if (res.membership.status === 'active') {
        setSelectedCenterId(center.id);
        setStatusMessage(`Joined ${center.name}.`);
      } else {
        setStatusMessage(`Request sent to ${center.name} coordinator.`);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to join center.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCenter = async () => {
    if (!newCenterName.trim() || !newCenterCity.trim()) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await createMobileCenter(apiBaseUrl, {
        name: newCenterName.trim(),
        city: newCenterCity.trim(),
        joinMode: newCenterJoinMode,
      });
      setRevealedCode(res.initialInviteCode);
      setShowCreateCenter(false);
      setNewCenterName('');
      setNewCenterCity('');
      await loadCenters();
      setSelectedCenterId(res.center.id);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to create center.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSession = async () => {
    if (!selectedCenterId || !newSessionTitle.trim()) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await createMobileCenterSession(apiBaseUrl, selectedCenterId, {
        title: newSessionTitle.trim(),
        sessionDate: newSessionDate.trim(),
        sessionType: newSessionType,
        targetCount: SESSION_TYPE_TARGET[newSessionType],
        requestedMix: newSessionMix,
        deityFocus: newSessionDeity.trim() || null,
        shareAccess: 'view',
        maxSlotsPerSinger: DEFAULT_MAX_SLOTS_PER_SINGER,
        preventDuplicateBhajan: false,
        publicGoogleFormUrl: newSessionFormUrl.trim() || null,
      });
      setShowNewSession(false);
      setNewSessionFormUrl('');
      setNewSessionDeity('');
      await loadWorkspace();
      setSelectedSessionId(res.session.id);
      setActiveSession(res.session);
      setStatusMessage(`Created "${res.session.title}".`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to create session.');
    } finally {
      setBusy(false);
    }
  };

  const handleClaim = async () => {
    if (!selectedCenterId || !activeSession) return;
    const isCatalog = signupMode === 'catalog';
    if (isCatalog && !pickedBhajan) return;
    if (!isCatalog && !unlistedTitle.trim()) return;

    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await signupMobileCenterSession(
        apiBaseUrl,
        selectedCenterId,
        activeSession.id,
        {
          action: 'claim',
          bhajanId: isCatalog ? pickedBhajan!.id : null,
          bhajanTitle: isCatalog ? pickedBhajan!.title : unlistedTitle.trim(),
          deity: isCatalog ? pickedBhajan!.deity : unlistedDeity.trim() || undefined,
          tempo: isCatalog ? pickedBhajan!.tempo : unlistedTempo,
          speedSlotKind: signupSpeedKind,
          voice: signupVoice,
          pitchRaw: signupPitchUnsure ? undefined : signupPitch.trim() || undefined,
          pitchUnsure: signupPitchUnsure,
          hasThirdSpeed: signupHasThirdSpeed,
          customLyrics: signupLyrics.trim() || undefined,
          notes: signupNotes.trim() || undefined,
        },
      );
      setActiveSession(res.session);
      setPickedBhajan(null);
      setUnlistedTitle('');
      setUnlistedDeity('');
      setSignupSearch('');
      setSignupPitch('');
      setSignupPitchUnsure(false);
      setSignupHasThirdSpeed(false);
      setSignupLyrics('');
      setSignupNotes('');
      setStatusMessage(
        `Proposed "${isCatalog ? pickedBhajan!.title : unlistedTitle.trim()}".`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to submit proposal.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddManualSlot = async () => {
    if (!selectedCenterId || !activeSession || !manualTitle.trim() || !manualSinger.trim()) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await patchMobileCenterSession(apiBaseUrl, selectedCenterId, activeSession.id, {
        action: 'add_manual_slot',
        bhajanId: null,
        bhajanTitle: manualTitle.trim(),
        singerLabel: manualSinger.trim(),
        voice: manualVoice,
        pitchRaw: manualPitch.trim() || undefined,
        hasThirdSpeed: manualThirdSpeed,
        customLyrics: manualLyrics.trim() || undefined,
        slotStatus: 'selected',
      });
      setActiveSession(res.session);
      setShowManualForm(false);
      setManualTitle('');
      setManualSinger('');
      setManualPitch('');
      setManualLyrics('');
      setManualThirdSpeed(false);
      setStatusMessage('Added manual slot to Selected Lineup.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to add manual slot.');
    } finally {
      setBusy(false);
    }
  };

  const handleWithdraw = async (slotId: string) => {
    if (!selectedCenterId || !activeSession) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await signupMobileCenterSession(
        apiBaseUrl,
        selectedCenterId,
        activeSession.id,
        { action: 'withdraw', slotId },
      );
      setActiveSession(res.session);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to withdraw.');
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptSuggestedKey = async (slotId: string) => {
    if (!selectedCenterId || !activeSession) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await signupMobileCenterSession(
        apiBaseUrl,
        selectedCenterId,
        activeSession.id,
        { action: 'accept_key', slotId },
      );
      setActiveSession(res.session);
      setStatusMessage('Accepted Bhajan Team suggested key.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to accept key.');
    } finally {
      setBusy(false);
    }
  };

  const handleDecideSlot = async (
    slotId: string,
    nextStatus: 'selected' | 'alternate' | 'proposed' | 'withdrawn',
  ) => {
    if (!selectedCenterId || !activeSession) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await patchMobileCenterSession(apiBaseUrl, selectedCenterId, activeSession.id, {
        action: 'decide_slot',
        slotId,
        nextStatus,
        autoDemoteCompeting: nextStatus === 'selected',
      });
      setActiveSession(res.session);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to update slot.');
    } finally {
      setBusy(false);
    }
  };

  const handleAutoArrange = async () => {
    if (!selectedCenterId || !activeSession) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const nextOrder = suggestDevotionalOrder(activeSession);
      const res = await patchMobileCenterSession(apiBaseUrl, selectedCenterId, activeSession.id, {
        action: 'update_settings',
        finalizedOrder: nextOrder,
      });
      setActiveSession(res.session);
      setStatusMessage('Auto-arranged lineup in devotional arc.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to auto-arrange.');
    } finally {
      setBusy(false);
    }
  };

  const handleMoveFinalized = async (fromIdx: number, toIdx: number) => {
    if (!selectedCenterId || !activeSession) return;
    const items = activeSession.finalizedOrder.map((id) => ({ bhajanId: id }));
    const moved = reorderSetlistItems(items, fromIdx, toIdx).map((i) => i.bhajanId);
    setBusy(true);
    try {
      const res = await patchMobileCenterSession(apiBaseUrl, selectedCenterId, activeSession.id, {
        action: 'update_settings',
        finalizedOrder: moved,
      });
      setActiveSession(res.session);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to reorder.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenThread = async (slot: CenterSessionSlot) => {
    if (!selectedCenterId || !activeSession) return;
    setThreadSlot(slot);
    setSlotThread(null);
    setThreadMsgBody('');
    setThreadSuggestedPitch(slot.proposedKeyByTeam || slot.pitchRaw || '');
    setThreadCoordStatus('');
    setThreadSendEmail(false);
    try {
      const res = await fetchMobileSlotThread(
        apiBaseUrl,
        selectedCenterId,
        activeSession.id,
        slot.slotId,
      );
      setSlotThread(res.thread);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load private thread.');
      setThreadSlot(null);
    }
  };

  const handleSendThreadMessage = async () => {
    if (!selectedCenterId || !activeSession || !threadSlot || !threadMsgBody.trim()) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await postMobileSlotMessage(
        apiBaseUrl,
        selectedCenterId,
        activeSession.id,
        threadSlot.slotId,
        {
          body: threadMsgBody.trim(),
          suggestedPitchRaw: isSelectedCurator ? threadSuggestedPitch.trim() || null : undefined,
          coordinationStatus:
            isSelectedCurator && threadCoordStatus ? threadCoordStatus : undefined,
          sendEmailPing: isSelectedCurator ? threadSendEmail : false,
        },
      );
      setSlotThread(res.thread);
      setActiveSession(res.session);
      setThreadMsgBody('');
      if (res.emailSent) setStatusMessage('Sent note & email ping to singer.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]}>
        <View
          style={[
            styles.topBar,
            { backgroundColor: theme.surface, borderBottomColor: theme.border },
          ]}
        >
          <View>
            <Text style={[styles.title, { color: theme.text }]}>Sai Centers</Text>
            <Text style={[styles.subtitle, { color: theme.textMuted }]}>
              Bhajan Sign-Ups, Live Sessions &amp; Projection
            </Text>
          </View>
          <DevotionalButton theme={theme} variant="secondary" size="sm" onPress={onClose}>
            <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>✕ Close</Text>
          </DevotionalButton>
        </View>

        <ScrollView contentContainerStyle={styles.scrollBody}>
          {sharedSessionView ? (
            <View
              style={[
                styles.card,
                { backgroundColor: theme.surface, borderColor: theme.accent },
              ]}
            >
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <Text style={[styles.cardTitle, { color: theme.text, flex: 1 }]}>
                  {sharedSessionView.data
                    ? `${sharedSessionView.data.center.name} · ${sharedSessionView.data.session.title}`
                    : 'Shared Center Session'}
                </Text>
                <Pressable
                  onPress={() => setSharedSessionView(null)}
                  style={[styles.chipBtn, { borderColor: theme.border }]}
                >
                  <Text style={{ color: theme.textMuted, fontSize: 12 }}>Dismiss</Text>
                </Pressable>
              </View>
              {sharedSessionView.loading ? (
                <Text style={[styles.bodyCopy, { color: theme.textMuted }]}>Loading shared session…</Text>
              ) : sharedSessionView.error ? (
                <Text style={{ color: theme.danger, fontSize: 13 }}>{sharedSessionView.error}</Text>
              ) : sharedSessionView.data ? (
                <>
                  <Text style={[styles.bodyCopy, { color: theme.textMuted }]}>
                    {sharedSessionView.data.session.sessionDate} · {sharedSessionView.data.session.status.replace(/_/g, ' ')}
                  </Text>
                  {(() => {
                    const slides = projectSelectedSessionSlotsToSlideshowItems(sharedSessionView.data.session);
                    if (slides.length === 0) {
                      return (
                        <Text style={[styles.bodyCopy, { color: theme.textMuted }]}>
                          No finalized bhajans in this shared lineup yet.
                        </Text>
                      );
                    }
                    return (
                      <View style={{ gap: 6 }}>
                        {slides.slice(0, 12).map((item, idx) => (
                          <Text key={`${item.slotId || item.bhajanId}-${idx}`} style={{ color: theme.text, fontSize: 13 }}>
                            {idx + 1}. {item.titleFallback || item.bhajanId}
                            {item.singerLabel ? ` · ${item.singerLabel}` : ''}
                          </Text>
                        ))}
                        <DevotionalButton
                          theme={theme}
                          variant="primary"
                          size="sm"
                          onPress={() => {
                            const payload = sharedSessionView.data!;
                            onClose();
                            onOpenSlideshow(
                              `${payload.center.name} · ${payload.session.title}`,
                              slides,
                              0,
                              {
                                sessionMode: true,
                                alternates: projectAlternateSessionSlotsToSlideshowItems(payload.session),
                                centerId: payload.center.id,
                                sessionId: payload.session.id,
                                isLiveSession: payload.session.status === 'in_progress',
                              },
                            );
                          }}
                        >
                          <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 13 }}>
                            Open in Projector
                          </Text>
                        </DevotionalButton>
                      </View>
                    );
                  })()}
                </>
              ) : null}
            </View>
          ) : null}

          {!user ? (
            <View
              style={[
                styles.card,
                { backgroundColor: theme.surface, borderColor: theme.borderStrong },
              ]}
            >
              <Text style={[styles.cardTitle, { color: theme.text }]}>
                Sign in to join your Sai Center
              </Text>
              <Text style={[styles.bodyCopy, { color: theme.textMuted }]}>
                Sign in with Google or Email to propose bhajans, coordinate keys privately with your
                Bhajan Team, and follow live sessions.
              </Text>
              <DevotionalButton
                theme={theme}
                variant="primary"
                onPress={() => {
                  onClose();
                  onOpenAuth();
                }}
              >
                <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 14 }}>
                  Sign In / Join
                </Text>
              </DevotionalButton>
            </View>
          ) : (
            <>
              {/* Inbox Banner */}
              {(pendingInvites.length > 0 || notifications.length > 0) ? (
                <View
                  style={[
                    styles.card,
                    {
                      backgroundColor: withHexAlpha(theme.accent, 0.1),
                      borderColor: theme.accent,
                    },
                  ]}
                >
                  <Text style={[styles.subTitle, { color: theme.text }]}>
                    Center Inbox ({pendingInvites.length + notifications.length})
                  </Text>
                  {pendingInvites.map((inv) => (
                    <View
                      key={inv.id}
                      style={[
                        styles.subCard,
                        { backgroundColor: theme.surface, borderColor: theme.border },
                      ]}
                    >
                      <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>
                        Bhajan Team Admin Invite · {inv.centerName}
                      </Text>
                      <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                        From {inv.invitedByLabel}
                      </Text>
                      <View style={styles.rowWrap}>
                        <Pressable
                          disabled={busy}
                          onPress={() => void handleRespondTeamInvite({ inviteId: inv.id }, 'accept')}
                          style={[styles.chipBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                        >
                          <Text style={{ color: theme.accentText, fontSize: 12, fontWeight: '700' }}>
                            Accept Role
                          </Text>
                        </Pressable>
                        <Pressable
                          disabled={busy}
                          onPress={() => void handleRespondTeamInvite({ inviteId: inv.id }, 'decline')}
                          style={[styles.chipBtn, { borderColor: theme.border }]}
                        >
                          <Text style={{ color: theme.text, fontSize: 12 }}>Decline</Text>
                        </Pressable>
                      </View>
                    </View>
                  ))}
                  {notifications.map((n) => (
                    <View
                      key={n.id}
                      style={[
                        styles.subCard,
                        { backgroundColor: theme.surface, borderColor: theme.border },
                      ]}
                    >
                      <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>
                        {n.title}
                      </Text>
                      <Text style={{ color: theme.textMuted, fontSize: 12 }}>{n.message}</Text>
                      <Pressable
                        onPress={async () => {
                          await dismissMobileCenterNotification(apiBaseUrl, n.id);
                          setNotifications((prev) => prev.filter((item) => item.id !== n.id));
                        }}
                        style={[styles.chipBtn, { borderColor: theme.border, alignSelf: 'flex-start' }]}
                      >
                        <Text style={{ color: theme.text, fontSize: 11 }}>Dismiss</Text>
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : null}

              {revealedCode ? (
                <View
                  style={[
                    styles.card,
                    { backgroundColor: theme.surfaceRaised, borderColor: theme.accent },
                  ]}
                >
                  <Text style={[styles.subTitle, { color: theme.text }]}>
                    One-Time Member Invite Code: {revealedCode}
                  </Text>
                  <View style={styles.rowWrap}>
                    <DevotionalButton
                      theme={theme}
                      variant="primary"
                      size="sm"
                      onPress={() => void shareTextOrUrl('Sai Center Code', revealedCode)}
                    >
                      <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 12 }}>
                        ↗ Share Code
                      </Text>
                    </DevotionalButton>
                    <DevotionalButton
                      theme={theme}
                      variant="secondary"
                      size="sm"
                      onPress={() => setRevealedCode(null)}
                    >
                      <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>
                        Dismiss
                      </Text>
                    </DevotionalButton>
                  </View>
                </View>
              ) : null}

              {revealedTeamInvite ? (
                <View
                  style={[
                    styles.card,
                    { backgroundColor: theme.surfaceRaised, borderColor: theme.accent },
                  ]}
                >
                  <Text style={[styles.subTitle, { color: theme.text }]}>
                    Bhajan Team Invite Code: {revealedTeamInvite.code}
                  </Text>
                  <View style={styles.rowWrap}>
                    <DevotionalButton
                      theme={theme}
                      variant="primary"
                      size="sm"
                      onPress={() =>
                        void shareTextOrUrl(
                          'Bhajan Team Invite',
                          `Join Bhajan Team with code: ${revealedTeamInvite.code}`,
                          revealedTeamInvite.link,
                        )
                      }
                    >
                      <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 12 }}>
                        ↗ Share Link
                      </Text>
                    </DevotionalButton>
                    <DevotionalButton
                      theme={theme}
                      variant="secondary"
                      size="sm"
                      onPress={() => setRevealedTeamInvite(null)}
                    >
                      <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>
                        Dismiss
                      </Text>
                    </DevotionalButton>
                  </View>
                </View>
              ) : null}

              {errorMessage ? (
                <View style={[styles.card, { backgroundColor: theme.surfaceRaised, borderColor: '#dc2626' }]}>
                  <Text style={{ color: '#ef4444', fontSize: 13 }}>{errorMessage}</Text>
                </View>
              ) : null}

              {statusMessage ? (
                <View style={[styles.card, { backgroundColor: theme.surfaceRaised, borderColor: theme.accent }]}>
                  <Text style={{ color: theme.text, fontSize: 13 }}>{statusMessage}</Text>
                </View>
              ) : null}

              {/* Centers Directory + Registration Request */}
              <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.cardTitle, { color: theme.text }]}>Directory</Text>
                  <View style={styles.rowWrap}>
                    <DevotionalButton
                      theme={theme}
                      variant="secondary"
                      size="sm"
                      onPress={() => setShowRequestForm((v) => !v)}
                    >
                      <Text style={{ color: theme.text, fontWeight: '700', fontSize: 11 }}>
                        {showRequestForm ? 'Cancel' : '+ Register Center'}
                      </Text>
                    </DevotionalButton>
                    {user.isAdmin ? (
                      <DevotionalButton
                        theme={theme}
                        variant="primary"
                        size="sm"
                        onPress={() => setShowCreateCenter((v) => !v)}
                      >
                        <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 11 }}>
                          {showCreateCenter ? 'Cancel' : '+ Admin New'}
                        </Text>
                      </DevotionalButton>
                    ) : null}
                  </View>
                </View>

                <View style={styles.rowWrap}>
                  <TextInput
                    placeholder="Bhajan Team invite code"
                    placeholderTextColor={theme.textMuted}
                    value={teamInviteCode}
                    onChangeText={setTeamInviteCode}
                    style={[
                      styles.inputInline,
                      { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg },
                    ]}
                  />
                  <Pressable
                    disabled={busy || !teamInviteCode.trim()}
                    onPress={() =>
                      void handleRespondTeamInvite({ inviteCode: teamInviteCode.trim() }, 'accept')
                    }
                    style={[styles.chipBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                  >
                    <Text style={{ color: theme.accentText, fontSize: 12, fontWeight: '700' }}>
                      Redeem Team Code
                    </Text>
                  </Pressable>
                </View>

                {showRequestForm ? (
                  <View style={styles.formGap}>
                    <Text style={[styles.subTitle, { color: theme.text }]}>
                      Request to Register My Sai Center
                    </Text>
                    <TextInput
                      placeholder="Your Full Name"
                      placeholderTextColor={theme.textMuted}
                      value={reqName}
                      onChangeText={setReqName}
                      style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                    />
                    <TextInput
                      placeholder="Phone Number"
                      placeholderTextColor={theme.textMuted}
                      value={reqPhone}
                      onChangeText={setReqPhone}
                      style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                    />
                    <TextInput
                      placeholder="Sai Center Name"
                      placeholderTextColor={theme.textMuted}
                      value={reqCenterName}
                      onChangeText={setReqCenterName}
                      style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                    />
                    <TextInput
                      placeholder="Center Address"
                      placeholderTextColor={theme.textMuted}
                      value={reqAddress}
                      onChangeText={setReqAddress}
                      style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                    />
                    <TextInput
                      placeholder="City"
                      placeholderTextColor={theme.textMuted}
                      value={reqCity}
                      onChangeText={setReqCity}
                      style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                    />
                    <DevotionalButton
                      theme={theme}
                      variant="primary"
                      size="sm"
                      onPress={() => void handleSubmitRegistrationRequest()}
                    >
                      <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 13 }}>
                        Submit Request to Website Admin
                      </Text>
                    </DevotionalButton>
                  </View>
                ) : null}

                {user.isAdmin && showCreateCenter ? (
                  <View style={styles.formGap}>
                    <TextInput
                      placeholder="Center Name"
                      placeholderTextColor={theme.textMuted}
                      value={newCenterName}
                      onChangeText={setNewCenterName}
                      style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                    />
                    <TextInput
                      placeholder="City"
                      placeholderTextColor={theme.textMuted}
                      value={newCenterCity}
                      onChangeText={setNewCenterCity}
                      style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                    />
                    <View style={styles.rowWrap}>
                      {(['invite_code', 'coordinator_approval'] as const).map((m) => (
                        <Pressable
                          key={m}
                          onPress={() => setNewCenterJoinMode(m)}
                          style={[
                            styles.chipBtn,
                            {
                              borderColor: newCenterJoinMode === m ? theme.accent : theme.border,
                              backgroundColor: newCenterJoinMode === m ? theme.accent : theme.surfaceRaised,
                            },
                          ]}
                        >
                          <Text
                            style={{
                              color: newCenterJoinMode === m ? theme.accentText : theme.text,
                              fontSize: 12,
                              fontWeight: '600',
                            }}
                          >
                            {m.replace('_', ' ')}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                    <DevotionalButton theme={theme} variant="primary" size="sm" onPress={() => void handleCreateCenter()}>
                      <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 13 }}>
                        Create Sai Center
                      </Text>
                    </DevotionalButton>
                  </View>
                ) : null}

                {centers.map((c) => {
                  const isActive = c.myMembership?.status === 'active';
                  const isSelected = c.id === selectedCenterId;
                  return (
                    <View
                      key={c.id}
                      style={[
                        styles.subCard,
                        {
                          backgroundColor: theme.surfaceRaised,
                          borderColor: isSelected ? theme.accent : theme.border,
                        },
                      ]}
                    >
                      <View style={styles.rowBetween}>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.subTitle, { color: theme.text }]}>{c.name}</Text>
                          <Text style={[styles.subtitle, { color: theme.textMuted }]}>
                            {c.city} · {c.memberCount} members ·{' '}
                            {c.myMembership ? formatCenterRoleLabel(c.myMembership.role) : c.joinMode.replace('_', ' ')}
                          </Text>
                        </View>
                        {isActive ? (
                          <Pressable
                            onPress={() => setSelectedCenterId(c.id)}
                            style={[
                              styles.chipBtn,
                              {
                                borderColor: theme.accent,
                                backgroundColor: isSelected ? theme.accent : 'transparent',
                              },
                            ]}
                          >
                            <Text
                              style={{
                                color: isSelected ? theme.accentText : theme.accent,
                                fontSize: 12,
                                fontWeight: '700',
                              }}
                            >
                              {isSelected ? 'Open' : 'Select'}
                            </Text>
                          </Pressable>
                        ) : !c.myMembership ? (
                          <View style={styles.rowWrap}>
                            {c.joinMode === 'invite_code' ? (
                              <TextInput
                                placeholder="Invite code"
                                placeholderTextColor={theme.textMuted}
                                value={inviteInputs[c.id] ?? ''}
                                onChangeText={(t) => setInviteInputs((p) => ({ ...p, [c.id]: t }))}
                                style={[
                                  styles.inputInline,
                                  { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg },
                                ]}
                              />
                            ) : null}
                            <Pressable
                              disabled={busy}
                              onPress={() => void handleJoin(c)}
                              style={[styles.chipBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                            >
                              <Text style={{ color: theme.accentText, fontSize: 12, fontWeight: '700' }}>
                                Join
                              </Text>
                            </Pressable>
                          </View>
                        ) : (
                          <Text style={{ color: theme.textMuted, fontSize: 12 }}>Pending</Text>
                        )}
                      </View>
                    </View>
                  );
                })}
              </View>

              {/* Active Center Workspace */}
              {selectedCenter && canAccessWorkspace ? (
                <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                  <View style={styles.rowBetween}>
                    <Text style={[styles.cardTitle, { color: theme.text, flex: 1 }]}>
                      {selectedCenter.name}
                    </Text>
                    <View style={styles.rowWrap}>
                      {(['sessions', 'members'] as const).map((t) => (
                        <Pressable
                          key={t}
                          onPress={() => setSubTab(t)}
                          style={[
                            styles.chipBtn,
                            {
                              borderColor: subTab === t ? theme.accent : theme.border,
                              backgroundColor: subTab === t ? theme.accent : theme.surfaceRaised,
                            },
                          ]}
                        >
                          <Text
                            style={{
                              color: subTab === t ? theme.accentText : theme.text,
                              fontSize: 12,
                              fontWeight: '700',
                            }}
                          >
                            {t === 'sessions' ? `Sessions (${sessions.length})` : `Members (${members.length})`}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>

                  {subTab === 'sessions' ? (
                    <View style={styles.formGap}>
                      {/* All-Members Live Follow-Along */}
                      {liveInProgressSession ? (() => {
                        const slotMap = new Map(liveInProgressSession.slots.map((s) => [s.slotId, s]));
                        const lineup = liveInProgressSession.finalizedOrder
                          .map((id) => slotMap.get(id))
                          .filter((s): s is CenterSessionSlot => Boolean(s && s.slotStatus === 'selected'));
                        const idx = liveInProgressSession.liveSlotId
                          ? Math.max(0, lineup.findIndex((s) => s.slotId === liveInProgressSession.liveSlotId))
                          : 0;
                        const nowSlot = lineup[idx] || null;
                        const nextSlot = lineup[idx + 1] || null;
                        return (
                          <View
                            style={[
                              styles.subCard,
                              {
                                backgroundColor: withHexAlpha(theme.accent, 0.14),
                                borderColor: theme.accent,
                              },
                            ]}
                          >
                            <Text style={{ color: theme.accent, fontWeight: '800', fontSize: 12 }}>
                              ● LIVE BHAJAN SESSION IN PROGRESS
                            </Text>
                            <Text style={[styles.subTitle, { color: theme.text }]}>
                              {liveInProgressSession.title}
                            </Text>
                            {nowSlot ? (
                              <Text style={{ color: theme.text, fontSize: 13 }}>
                                Now: <Text style={{ fontWeight: '700' }}>{nowSlot.bhajanTitle}</Text> ·{' '}
                                {nowSlot.singerLabel}
                                {nowSlot.pitchRaw ? ` · ${formatDualPitchLabel(nowSlot.pitchRaw)}` : ''}
                              </Text>
                            ) : null}
                            {nextSlot ? (
                              <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                                Next: {nextSlot.bhajanTitle} · {nextSlot.singerLabel}
                                {nextSlot.pitchRaw ? ` · ${formatDualPitchLabel(nextSlot.pitchRaw)}` : ''}
                              </Text>
                            ) : null}
                            <View style={styles.rowWrap}>
                              {lineup.length > 0 ? (
                                <Pressable
                                  onPress={() => launchSlideshow(liveInProgressSession, idx)}
                                  style={[styles.chipBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                                >
                                  <Text style={{ color: theme.accentText, fontSize: 12, fontWeight: '700' }}>
                                    Follow Live Lyrics ▶
                                  </Text>
                                </Pressable>
                              ) : null}
                              <Pressable
                                onPress={() => void loadActiveSession()}
                                style={[styles.chipBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
                              >
                                <Text style={{ color: theme.text, fontSize: 12 }}>↻ Refresh</Text>
                              </Pressable>
                            </View>
                          </View>
                        );
                      })() : null}

                      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                        <View style={styles.rowWrap}>
                          {sessions.map((s) => (
                            <Pressable
                              key={s.id}
                              onPress={() => setSelectedSessionId(s.id)}
                              style={[
                                styles.chipBtn,
                                {
                                  borderColor: s.id === selectedSessionId ? theme.accent : theme.border,
                                  backgroundColor: s.id === selectedSessionId ? theme.accent : theme.surfaceRaised,
                                },
                              ]}
                            >
                              <Text
                                style={{
                                  color: s.id === selectedSessionId ? theme.accentText : theme.text,
                                  fontSize: 12,
                                  fontWeight: '600',
                                }}
                              >
                                {s.status === 'in_progress' ? '● ' : ''}
                                {s.title}
                              </Text>
                            </Pressable>
                          ))}
                          {isSelectedCurator ? (
                            <Pressable
                              onPress={() => setShowNewSession((v) => !v)}
                              style={[styles.chipBtn, { borderColor: theme.accent }]}
                            >
                              <Text style={{ color: theme.accent, fontSize: 12, fontWeight: '700' }}>
                                {showNewSession ? 'Cancel' : '+ New Session'}
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                      </ScrollView>

                      {isSelectedCurator && showNewSession ? (
                        <View style={[styles.subCard, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}>
                          <TextInput
                            placeholder="Session Title"
                            placeholderTextColor={theme.textMuted}
                            value={newSessionTitle}
                            onChangeText={setNewSessionTitle}
                            style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                          />
                          <TextInput
                            placeholder="YYYY-MM-DD"
                            placeholderTextColor={theme.textMuted}
                            value={newSessionDate}
                            onChangeText={setNewSessionDate}
                            style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                          />
                          <View style={styles.rowWrap}>
                            {(['regular', 'short_set', 'festival'] as const).map((t) => (
                              <Pressable
                                key={t}
                                onPress={() => setNewSessionType(t)}
                                style={[
                                  styles.chipBtn,
                                  {
                                    borderColor: newSessionType === t ? theme.accent : theme.border,
                                    backgroundColor: newSessionType === t ? theme.accent : theme.surface,
                                  },
                                ]}
                              >
                                <Text
                                  style={{
                                    color: newSessionType === t ? theme.accentText : theme.text,
                                    fontSize: 11,
                                    fontWeight: '700',
                                  }}
                                >
                                  {t === 'regular' ? 'Regular (8-10)' : t === 'short_set' ? 'Short (4-5)' : 'Festival'}
                                </Text>
                              </Pressable>
                            ))}
                          </View>
                          <View style={styles.rowWrap}>
                            {(['one_slow_one_fast', 'any'] as const).map((m) => (
                              <Pressable
                                key={m}
                                onPress={() => setNewSessionMix(m)}
                                style={[
                                  styles.chipBtn,
                                  {
                                    borderColor: newSessionMix === m ? theme.accent : theme.border,
                                    backgroundColor: newSessionMix === m ? theme.accent : theme.surface,
                                  },
                                ]}
                              >
                                <Text style={{ color: newSessionMix === m ? theme.accentText : theme.text, fontSize: 11 }}>
                                  {m === 'one_slow_one_fast' ? '1 Slow + 1 Fast' : 'Open Mix'}
                                </Text>
                              </Pressable>
                            ))}
                          </View>
                          <TextInput
                            placeholder="Deity Focus (optional)"
                            placeholderTextColor={theme.textMuted}
                            value={newSessionDeity}
                            onChangeText={setNewSessionDeity}
                            style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                          />
                          <TextInput
                            placeholder="Public Google Form URL (optional)"
                            placeholderTextColor={theme.textMuted}
                            value={newSessionFormUrl}
                            onChangeText={setNewSessionFormUrl}
                            style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                          />
                          <DevotionalButton theme={theme} variant="primary" size="sm" onPress={() => void handleCreateSession()}>
                            <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 12 }}>
                              Create Session
                            </Text>
                          </DevotionalButton>
                        </View>
                      ) : null}

                      {activeSession ? (
                        <>
                          <View style={[styles.subCard, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}>
                            <Text style={[styles.subTitle, { color: theme.text }]}>
                              {activeSession.title} · {activeSession.sessionDate}
                            </Text>
                            {balanceSummary ? (
                              <Text style={[styles.subtitle, { color: theme.textMuted }]}>
                                Status: {activeSession.status.replace('_', ' ')} · Selected {balanceSummary.selectedCount} · Proposed {balanceSummary.proposedCount} · G:{balanceSummary.gentsSelected} / L:{balanceSummary.ladiesSelected}
                              </Text>
                            ) : null}

                            <View style={styles.rowWrap}>
                              <DevotionalButton
                                theme={theme}
                                variant="primary"
                                size="sm"
                                disabled={selectedOrderedSlots.length === 0}
                                onPress={() => launchSlideshow(activeSession, 0)}
                              >
                                <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 12 }}>
                                  Launch Projector ({selectedOrderedSlots.length}) ▶
                                </Text>
                              </DevotionalButton>

                              {activeSession.shareAccess &&
                              activeSession.shareAccess !== 'off' &&
                              activeSession.shareToken ? (
                                <Pressable
                                  onPress={() =>
                                    void shareTextOrUrl(
                                      `${selectedCenter.name} · ${activeSession.title}`,
                                      formatSessionLineupSummary(selectedCenter.name, activeSession),
                                      buildSessionShareUrl(shareBase, {
                                        shareToken: activeSession.shareToken!,
                                      }),
                                    )
                                  }
                                  style={[styles.chipBtn, { borderColor: theme.border }]}
                                >
                                  <Text style={{ color: theme.text, fontSize: 11, fontWeight: '600' }}>
                                    ↗ Share Session
                                  </Text>
                                </Pressable>
                              ) : null}

                              <Pressable
                                onPress={() =>
                                  void shareTextOrUrl(
                                    `${selectedCenter.name} Lineup`,
                                    formatSessionLineupSummary(selectedCenter.name, activeSession),
                                  )
                                }
                                style={[styles.chipBtn, { borderColor: theme.border }]}
                              >
                                <Text style={{ color: theme.text, fontSize: 11, fontWeight: '600' }}>
                                  Share Summary Text
                                </Text>
                              </Pressable>

                              {activeSession.publicGoogleFormUrl ? (
                                <Pressable
                                  onPress={() => void Linking.openURL(activeSession.publicGoogleFormUrl!)}
                                  style={[styles.chipBtn, { borderColor: theme.border }]}
                                >
                                  <Text style={{ color: theme.text, fontSize: 11, fontWeight: '600' }}>
                                    Google Form ↗
                                  </Text>
                                </Pressable>
                              ) : null}
                            </View>

                            {isSelectedCurator ? (
                              <View style={[styles.formGap, { marginTop: 6 }]}>
                                <View style={styles.rowWrap}>
                                  {(['off', 'view', 'comment'] as const).map((mode) => (
                                    <Pressable
                                      key={mode}
                                      onPress={async () => {
                                        const res = await patchMobileCenterSession(
                                          apiBaseUrl,
                                          selectedCenter.id,
                                          activeSession.id,
                                          { action: 'set_share_access', shareAccess: mode },
                                        );
                                        setActiveSession(res.session);
                                      }}
                                      style={[
                                        styles.chipBtn,
                                        {
                                          borderColor:
                                            (activeSession.shareAccess || 'off') === mode
                                              ? theme.accent
                                              : theme.border,
                                          backgroundColor:
                                            (activeSession.shareAccess || 'off') === mode
                                              ? theme.accent
                                              : theme.surface,
                                        },
                                      ]}
                                    >
                                      <Text
                                        style={{
                                          color:
                                            (activeSession.shareAccess || 'off') === mode
                                              ? theme.accentText
                                              : theme.text,
                                          fontSize: 11,
                                        }}
                                      >
                                        Share: {mode}
                                      </Text>
                                    </Pressable>
                                  ))}
                                </View>

                                <View style={styles.rowWrap}>
                                  {(['open', 'locked', 'in_progress', 'completed'] as const).map((st) => (
                                    <Pressable
                                      key={st}
                                      onPress={async () => {
                                        const res = await patchMobileCenterSession(
                                          apiBaseUrl,
                                          selectedCenter.id,
                                          activeSession.id,
                                          { action: 'update_settings', status: st },
                                        );
                                        setActiveSession(res.session);
                                        setSessions((prev) =>
                                          prev.map((s) => (s.id === res.session.id ? res.session : s)),
                                        );
                                      }}
                                      style={[
                                        styles.chipBtn,
                                        {
                                          borderColor: activeSession.status === st ? theme.accent : theme.border,
                                          backgroundColor: activeSession.status === st ? theme.accent : theme.surface,
                                        },
                                      ]}
                                    >
                                      <Text
                                        style={{
                                          color: activeSession.status === st ? theme.accentText : theme.text,
                                          fontSize: 11,
                                          fontWeight: '700',
                                        }}
                                      >
                                        {st === 'in_progress' ? '● In Progress' : st}
                                      </Text>
                                    </Pressable>
                                  ))}
                                  <Pressable
                                    onPress={() => setShowManualForm((v) => !v)}
                                    style={[styles.chipBtn, { borderColor: theme.border }]}
                                  >
                                    <Text style={{ color: theme.text, fontSize: 11, fontWeight: '700' }}>
                                      {showManualForm ? 'Cancel Guest' : '+ Manual/Guest'}
                                    </Text>
                                  </Pressable>
                                </View>
                              </View>
                            ) : null}
                          </View>

                          {/* Curator Manual Slot Form */}
                          {isSelectedCurator && showManualForm ? (
                            <View style={[styles.subCard, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}>
                              <Text style={[styles.subTitle, { color: theme.text }]}>
                                Add Manual / Guest Bhajan
                              </Text>
                              <TextInput
                                placeholder="Bhajan Title"
                                placeholderTextColor={theme.textMuted}
                                value={manualTitle}
                                onChangeText={setManualTitle}
                                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                              />
                              <TextInput
                                placeholder="Singer Name"
                                placeholderTextColor={theme.textMuted}
                                value={manualSinger}
                                onChangeText={setManualSinger}
                                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                              />
                              <View style={styles.rowWrap}>
                                {(['gents', 'ladies'] as const).map((v) => (
                                  <Pressable
                                    key={v}
                                    onPress={() => setManualVoice(v)}
                                    style={[
                                      styles.chipBtn,
                                      {
                                        borderColor: manualVoice === v ? theme.accent : theme.border,
                                        backgroundColor: manualVoice === v ? theme.accent : theme.surface,
                                      },
                                    ]}
                                  >
                                    <Text style={{ color: manualVoice === v ? theme.accentText : theme.text, fontSize: 11 }}>
                                      {v}
                                    </Text>
                                  </Pressable>
                                ))}
                                <Pressable
                                  onPress={() => setManualThirdSpeed((v) => !v)}
                                  style={[
                                    styles.chipBtn,
                                    {
                                      borderColor: manualThirdSpeed ? theme.accent : theme.border,
                                      backgroundColor: manualThirdSpeed ? theme.accent : theme.surface,
                                    },
                                  ]}
                                >
                                  <Text style={{ color: manualThirdSpeed ? theme.accentText : theme.text, fontSize: 11 }}>
                                    3rd Speed
                                  </Text>
                                </Pressable>
                              </View>
                              <TextInput
                                placeholder="Key (e.g., 2 Pancham / D)"
                                placeholderTextColor={theme.textMuted}
                                value={manualPitch}
                                onChangeText={setManualPitch}
                                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                              />
                              <TextInput
                                placeholder="Custom Lyrics (optional)"
                                placeholderTextColor={theme.textMuted}
                                multiline
                                numberOfLines={3}
                                value={manualLyrics}
                                onChangeText={setManualLyrics}
                                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                              />
                              <DevotionalButton theme={theme} variant="primary" size="sm" onPress={() => void handleAddManualSlot()}>
                                <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 12 }}>
                                  Add to Lineup
                                </Text>
                              </DevotionalButton>
                            </View>
                          ) : null}

                          {/* Guided Singer Proposal Form */}
                          {activeSession.status === 'open' ? (
                            <View style={[styles.subCard, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}>
                              <View style={styles.rowBetween}>
                                <Text style={[styles.subTitle, { color: theme.text }]}>Sign Up / Propose</Text>
                                <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                                  {countSingerQuotaSlots(activeSession, user.uid)} / {activeSession.maxSlotsPerSinger}
                                </Text>
                              </View>

                              <View style={styles.rowWrap}>
                                {(['slow_medium', 'fast'] as const).map((k) => (
                                  <Pressable
                                    key={k}
                                    onPress={() => setSignupSpeedKind(k)}
                                    style={[
                                      styles.chipBtn,
                                      {
                                        borderColor: signupSpeedKind === k ? theme.accent : theme.border,
                                        backgroundColor: signupSpeedKind === k ? theme.accent : theme.surface,
                                      },
                                    ]}
                                  >
                                    <Text style={{ color: signupSpeedKind === k ? theme.accentText : theme.text, fontSize: 11, fontWeight: '700' }}>
                                      {k === 'slow_medium' ? '1. Slow / Med' : '2. Fast'}
                                    </Text>
                                  </Pressable>
                                ))}
                                {(['catalog', 'unlisted'] as const).map((m) => (
                                  <Pressable
                                    key={m}
                                    onPress={() => setSignupMode(m)}
                                    style={[
                                      styles.chipBtn,
                                      {
                                        borderColor: signupMode === m ? theme.accent : theme.border,
                                        backgroundColor: signupMode === m ? theme.accent : theme.surface,
                                      },
                                    ]}
                                  >
                                    <Text style={{ color: signupMode === m ? theme.accentText : theme.text, fontSize: 11 }}>
                                      {m === 'catalog' ? 'Catalog' : 'Unlisted'}
                                    </Text>
                                  </Pressable>
                                ))}
                              </View>

                              {signupMode === 'catalog' ? (
                                <>
                                  <TextInput
                                    placeholder="Search bhajan title, raga, or deity…"
                                    placeholderTextColor={theme.textMuted}
                                    value={signupSearch}
                                    onChangeText={setSignupSearch}
                                    style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                                  />
                                  {!pickedBhajan ? (
                                    <View style={styles.formGap}>
                                      {pickerSuggestions.map((entry) => (
                                        <Pressable
                                          key={entry.id}
                                          onPress={() => {
                                            setPickedBhajan(entry);
                                            const raw =
                                              signupVoice === 'gents'
                                                ? entry.gentsPitchRaw || ''
                                                : entry.ladiesPitchRaw || '';
                                            setSignupPitch(raw ? formatDualPitchLabel(raw) || raw : '');
                                          }}
                                          style={[styles.pickRow, { borderColor: theme.border, backgroundColor: theme.surface }]}
                                        >
                                          <Text style={{ color: theme.text, fontWeight: '600', fontSize: 13 }}>
                                            {entry.title}
                                          </Text>
                                          <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                                            {[entry.deity, entry.tempo, entry.ragaName].filter(Boolean).join(' · ')}
                                          </Text>
                                        </Pressable>
                                      ))}
                                    </View>
                                  ) : (
                                    <View style={styles.rowBetween}>
                                      <Text style={{ color: theme.text, fontWeight: '700', flex: 1 }}>
                                        ✓ {pickedBhajan.title}
                                      </Text>
                                      <Pressable onPress={() => setPickedBhajan(null)}>
                                        <Text style={{ color: theme.accent, fontWeight: '700', fontSize: 12 }}>
                                          Change
                                        </Text>
                                      </Pressable>
                                    </View>
                                  )}
                                </>
                              ) : (
                                <>
                                  <TextInput
                                    placeholder="Unlisted Bhajan Title (required)"
                                    placeholderTextColor={theme.textMuted}
                                    value={unlistedTitle}
                                    onChangeText={setUnlistedTitle}
                                    style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                                  />
                                  <TextInput
                                    placeholder="Deity (optional)"
                                    placeholderTextColor={theme.textMuted}
                                    value={unlistedDeity}
                                    onChangeText={setUnlistedDeity}
                                    style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                                  />
                                  <View style={styles.rowWrap}>
                                    {(['Slow', 'Medium', 'Fast', 'Very Fast'] as const).map((t) => (
                                      <Pressable
                                        key={t}
                                        onPress={() => setUnlistedTempo(t)}
                                        style={[
                                          styles.chipBtn,
                                          {
                                            borderColor: unlistedTempo === t ? theme.accent : theme.border,
                                            backgroundColor: unlistedTempo === t ? theme.accent : theme.surface,
                                          },
                                        ]}
                                      >
                                        <Text style={{ color: unlistedTempo === t ? theme.accentText : theme.text, fontSize: 11 }}>
                                          {t}
                                        </Text>
                                      </Pressable>
                                    ))}
                                  </View>
                                </>
                              )}

                              <View style={styles.rowWrap}>
                                {(['gents', 'ladies'] as const).map((v) => (
                                  <Pressable
                                    key={v}
                                    onPress={() => setSignupVoice(v)}
                                    style={[
                                      styles.chipBtn,
                                      {
                                        borderColor: signupVoice === v ? theme.accent : theme.border,
                                        backgroundColor: signupVoice === v ? theme.accent : theme.surface,
                                      },
                                    ]}
                                  >
                                    <Text style={{ color: signupVoice === v ? theme.accentText : theme.text, fontSize: 12, fontWeight: '700' }}>
                                      {v === 'gents' ? 'Gents' : 'Ladies'}
                                    </Text>
                                  </Pressable>
                                ))}
                                <Pressable
                                  onPress={() => setSignupPitchUnsure((v) => !v)}
                                  style={[
                                    styles.chipBtn,
                                    {
                                      borderColor: signupPitchUnsure ? theme.accent : theme.border,
                                      backgroundColor: signupPitchUnsure ? theme.accent : theme.surface,
                                    },
                                  ]}
                                >
                                  <Text style={{ color: signupPitchUnsure ? theme.accentText : theme.text, fontSize: 11 }}>
                                    Unsure Key
                                  </Text>
                                </Pressable>
                                <Pressable
                                  onPress={() => setSignupHasThirdSpeed((v) => !v)}
                                  style={[
                                    styles.chipBtn,
                                    {
                                      borderColor: signupHasThirdSpeed ? theme.accent : theme.border,
                                      backgroundColor: signupHasThirdSpeed ? theme.accent : theme.surface,
                                    },
                                  ]}
                                >
                                  <Text style={{ color: signupHasThirdSpeed ? theme.accentText : theme.text, fontSize: 11 }}>
                                    3rd Speed
                                  </Text>
                                </Pressable>
                              </View>

                              {!signupPitchUnsure ? (
                                <View style={styles.formGap}>
                                  <Pressable
                                    onPress={() => setShowPitchPicker((v) => !v)}
                                    style={[styles.input, { borderColor: theme.border, backgroundColor: theme.bg }]}
                                  >
                                    <Text style={{ color: signupPitch ? theme.text : theme.textMuted, fontSize: 13 }}>
                                      {signupPitch || 'Tap to choose Dual Shruti Key…'}
                                    </Text>
                                  </Pressable>
                                  {showPitchPicker ? (
                                    <View style={styles.rowWrap}>
                                      {CHROMATIC_PITCHES.map((p) => {
                                        const label = `${p.pancham} / ${p.western}`;
                                        return (
                                          <Pressable
                                            key={label}
                                            onPress={() => {
                                              setSignupPitch(label);
                                              setShowPitchPicker(false);
                                            }}
                                            style={[
                                              styles.chipBtn,
                                              {
                                                borderColor: signupPitch === label ? theme.accent : theme.border,
                                                backgroundColor: signupPitch === label ? theme.accent : theme.surface,
                                              },
                                            ]}
                                          >
                                            <Text style={{ color: signupPitch === label ? theme.accentText : theme.text, fontSize: 11 }}>
                                              {label}
                                            </Text>
                                          </Pressable>
                                        );
                                      })}
                                    </View>
                                  ) : null}
                                </View>
                              ) : null}

                              <TextInput
                                placeholder="Variant / 3rd Speed / Full Lyrics (optional)"
                                placeholderTextColor={theme.textMuted}
                                multiline
                                numberOfLines={3}
                                value={signupLyrics}
                                onChangeText={setSignupLyrics}
                                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                              />
                              <TextInput
                                placeholder="Notes (optional)"
                                placeholderTextColor={theme.textMuted}
                                value={signupNotes}
                                onChangeText={setSignupNotes}
                                style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                              />
                              <DevotionalButton
                                theme={theme}
                                variant="primary"
                                size="sm"
                                disabled={busy || (signupMode === 'catalog' ? !pickedBhajan : !unlistedTitle.trim())}
                                onPress={() => void handleClaim()}
                              >
                                <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 13 }}>
                                  Submit Proposal
                                </Text>
                              </DevotionalButton>
                            </View>
                          ) : null}

                          {/* Devotional Flow Summary + Finalized Lineup */}
                          {isSelectedCurator && flowAnalysis && selectedOrderedSlots.length > 0 ? (
                            <View style={[styles.subCard, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}>
                              <View style={styles.rowBetween}>
                                <Text style={[styles.subTitle, { color: theme.text }]}>
                                  Devotional Flow
                                </Text>
                                <Pressable
                                  disabled={busy || selectedOrderedSlots.length < 2}
                                  onPress={() => void handleAutoArrange()}
                                  style={[styles.chipBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                                >
                                  <Text style={{ color: theme.accentText, fontSize: 11, fontWeight: '700' }}>
                                    Auto-Arrange Arc
                                  </Text>
                                </Pressable>
                              </View>
                              {flowAnalysis.warnings.map((w) => (
                                <Text key={w} style={{ color: theme.accent, fontSize: 11 }}>
                                  ⚠ {w}
                                </Text>
                              ))}
                              {flowAnalysis.checks.map((c) => (
                                <Text key={c} style={{ color: theme.textMuted, fontSize: 11 }}>
                                  ✓ {c}
                                </Text>
                              ))}
                            </View>
                          ) : null}

                          {selectedOrderedSlots.length > 0 ? (
                            <View style={[styles.subCard, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}>
                              <Text style={[styles.subTitle, { color: theme.text }]}>
                                Selected Lineup ({selectedOrderedSlots.length})
                              </Text>
                              {selectedOrderedSlots.map((slot, idx) => (
                                <View
                                  key={slot.slotId}
                                  style={[
                                    styles.candRow,
                                    {
                                      backgroundColor: theme.surface,
                                      borderColor:
                                        activeSession.liveSlotId === slot.slotId ? theme.accent : theme.border,
                                    },
                                  ]}
                                >
                                  <View style={{ flex: 1 }}>
                                    <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>
                                      {idx + 1}. {slot.bhajanTitle}
                                    </Text>
                                    <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                                      {slot.singerLabel} ({slot.voice}
                                      {slot.pitchRaw ? ` · ${formatDualPitchLabel(slot.pitchRaw)}` : ''})
                                    </Text>
                                  </View>
                                  {isSelectedCurator ? (
                                    <View style={styles.rowWrap}>
                                      {activeSession.status === 'in_progress' &&
                                      activeSession.liveSlotId !== slot.slotId ? (
                                        <Pressable
                                          onPress={async () => {
                                            const res = await patchMobileCenterSession(
                                              apiBaseUrl,
                                              selectedCenter.id,
                                              activeSession.id,
                                              { action: 'set_live_slot', liveSlotId: slot.slotId, markInProgress: true },
                                            );
                                            setActiveSession(res.session);
                                          }}
                                          style={[styles.chipBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                                        >
                                          <Text style={{ color: theme.accentText, fontSize: 10, fontWeight: '700' }}>
                                            Live
                                          </Text>
                                        </Pressable>
                                      ) : null}
                                      <Pressable
                                        disabled={idx === 0}
                                        onPress={() => void handleMoveFinalized(idx, idx - 1)}
                                        style={[styles.chipBtn, { borderColor: theme.border }]}
                                      >
                                        <Text style={{ color: theme.text, fontSize: 11 }}>↑</Text>
                                      </Pressable>
                                      <Pressable
                                        disabled={idx === selectedOrderedSlots.length - 1}
                                        onPress={() => void handleMoveFinalized(idx, idx + 1)}
                                        style={[styles.chipBtn, { borderColor: theme.border }]}
                                      >
                                        <Text style={{ color: theme.text, fontSize: 11 }}>↓</Text>
                                      </Pressable>
                                    </View>
                                  ) : null}
                                </View>
                              ))}
                            </View>
                          ) : null}

                          {/* Candidate Pool */}
                          {candidateGroups.map((group) => (
                            <View
                              key={group.key}
                              style={[styles.subCard, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}
                            >
                              <Text style={[styles.subTitle, { color: theme.text }]}>
                                {group.bhajanTitle}
                              </Text>
                              {group.candidates.map((cand) => {
                                const isMine = cand.singerUid === user.uid;
                                const canPromote =
                                  isSelectedCurator &&
                                  !cand.submittedToCatalogCorrectionId &&
                                  (cand.bhajanId === null ||
                                    Boolean(cand.customLyrics && cand.customLyrics.length > 0));
                                return (
                                  <View
                                    key={cand.slotId}
                                    style={[styles.candRow, { backgroundColor: theme.surface, borderColor: theme.border }]}
                                  >
                                    <View style={{ flex: 1 }}>
                                      <Text style={{ color: theme.text, fontWeight: '600', fontSize: 13 }}>
                                        {cand.singerLabel} ({cand.slotStatus})
                                      </Text>
                                      <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                                        {cand.voice}
                                        {cand.pitchRaw
                                          ? ` · ${formatDualPitchLabel(cand.pitchRaw)}`
                                          : cand.pitchUnsure
                                            ? ' · Key Unsure'
                                            : ''}
                                        {cand.hasThirdSpeed ? ' · 3rd Speed' : ''}
                                      </Text>
                                    </View>
                                    <View style={styles.rowWrap}>
                                      {isMine || isSelectedCurator ? (
                                        <Pressable
                                          onPress={() => void handleOpenThread(cand)}
                                          style={[styles.chipBtn, { borderColor: theme.border }]}
                                        >
                                          <Text style={{ color: theme.text, fontSize: 11 }}>
                                            1-on-1{cand.lastThreadByRole === 'team' && isMine ? ' •' : ''}
                                          </Text>
                                        </Pressable>
                                      ) : null}
                                      {isMine && cand.proposedKeyByTeam ? (
                                        <Pressable
                                          disabled={busy}
                                          onPress={() => void handleAcceptSuggestedKey(cand.slotId)}
                                          style={[styles.chipBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                                        >
                                          <Text style={{ color: theme.accentText, fontSize: 11, fontWeight: '700' }}>
                                            Accept Key
                                          </Text>
                                        </Pressable>
                                      ) : null}
                                      {isMine && activeSession.status === 'open' ? (
                                        <Pressable
                                          disabled={busy}
                                          onPress={() => void handleWithdraw(cand.slotId)}
                                          style={[styles.chipBtn, { borderColor: theme.border }]}
                                        >
                                          <Text style={{ color: theme.text, fontSize: 11 }}>Withdraw</Text>
                                        </Pressable>
                                      ) : null}
                                      {isSelectedCurator && cand.slotStatus !== 'selected' ? (
                                        <Pressable
                                          disabled={busy}
                                          onPress={() => void handleDecideSlot(cand.slotId, 'selected')}
                                          style={[styles.chipBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                                        >
                                          <Text style={{ color: theme.accentText, fontSize: 11, fontWeight: '700' }}>
                                            Select
                                          </Text>
                                        </Pressable>
                                      ) : null}
                                      {isSelectedCurator && cand.slotStatus !== 'alternate' ? (
                                        <Pressable
                                          disabled={busy}
                                          onPress={() => void handleDecideSlot(cand.slotId, 'alternate')}
                                          style={[styles.chipBtn, { borderColor: theme.border }]}
                                        >
                                          <Text style={{ color: theme.text, fontSize: 11 }}>Alt</Text>
                                        </Pressable>
                                      ) : null}
                                      {canPromote ? (
                                        <Pressable
                                          disabled={busy}
                                          onPress={async () => {
                                            const r = await submitMobileSlotToCatalog(
                                              apiBaseUrl,
                                              selectedCenter.id,
                                              activeSession.id,
                                              cand.slotId,
                                            );
                                            setActiveSession(r.session);
                                            setStatusMessage('Submitted to bhaJamISai Catalog Moderation.');
                                          }}
                                          style={[styles.chipBtn, { borderColor: theme.accent }]}
                                        >
                                          <Text style={{ color: theme.accent, fontSize: 11 }}>
                                            + Catalog
                                          </Text>
                                        </Pressable>
                                      ) : null}
                                    </View>
                                  </View>
                                );
                              })}
                            </View>
                          ))}
                        </>
                      ) : null}
                    </View>
                  ) : (
                    /* Members Tab */
                    <View style={styles.formGap}>
                      {isSelectedCoordinator ? (
                        <View style={styles.formGap}>
                          <Pressable
                            disabled={busy}
                            onPress={async () => {
                              const res = await mutateMobileCenterMember(apiBaseUrl, selectedCenter.id, {
                                action: 'rotate_invite_code',
                              });
                              if (res.inviteCode) setRevealedCode(res.inviteCode);
                            }}
                            style={[styles.chipBtn, { backgroundColor: theme.accent, borderColor: theme.accent, alignSelf: 'flex-start' }]}
                          >
                            <Text style={{ color: theme.accentText, fontSize: 12, fontWeight: '700' }}>
                              ↻ Rotate Member Invite Code
                            </Text>
                          </Pressable>

                          <View style={[styles.subCard, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}>
                            <Text style={[styles.subTitle, { color: theme.text }]}>
                              Invite Bhajan Team Admin
                            </Text>
                            <TextInput
                              placeholder="Member email address"
                              placeholderTextColor={theme.textMuted}
                              keyboardType="email-address"
                              autoCapitalize="none"
                              value={inviteTeamEmail}
                              onChangeText={setInviteTeamEmail}
                              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                            />
                            <DevotionalButton
                              theme={theme}
                              variant="primary"
                              size="sm"
                              disabled={busy || !inviteTeamEmail.trim()}
                              onPress={async () => {
                                const res = await createMobileCenterTeamInvite(
                                  apiBaseUrl,
                                  selectedCenter.id,
                                  { targetEmail: inviteTeamEmail.trim() },
                                );
                                setInviteTeamEmail('');
                                setRevealedTeamInvite({
                                  code: res.inviteCode,
                                  link: buildCenterDeepLinkUrl(shareBase, {
                                    centerId: selectedCenter.id,
                                    teamInviteCode: res.inviteCode,
                                  }),
                                });
                                await loadWorkspace();
                              }}
                            >
                              <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 12 }}>
                                + Invite Bhajan Team Admin
                              </Text>
                            </DevotionalButton>
                            {teamInvitesList.filter((i) => i.status === 'pending').map((inv) => (
                              <Text key={inv.id} style={{ color: theme.textMuted, fontSize: 11 }}>
                                Pending invite: {inv.targetEmailMasked || 'Invite Code'}
                              </Text>
                            ))}
                          </View>
                        </View>
                      ) : null}

                      {members.map((m) => (
                        <View
                          key={m.uid}
                          style={[styles.candRow, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}
                        >
                          <View style={{ flex: 1 }}>
                            <Text style={{ color: theme.text, fontWeight: '600', fontSize: 13 }}>
                              {m.displayLabel}
                            </Text>
                            <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                              {formatCenterRoleLabel(m.role)} · {m.isLeadSinger ? 'Lead' : 'Member'} · {m.status}
                            </Text>
                          </View>
                          {isSelectedCoordinator ? (
                            <View style={styles.rowWrap}>
                              {m.status === 'pending' ? (
                                <Pressable
                                  disabled={busy}
                                  onPress={async () => {
                                    await mutateMobileCenterMember(apiBaseUrl, selectedCenter.id, {
                                      action: 'approve',
                                      targetUid: m.uid,
                                    });
                                    await loadWorkspace();
                                  }}
                                  style={[styles.chipBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                                >
                                  <Text style={{ color: theme.accentText, fontSize: 11, fontWeight: '700' }}>
                                    Approve
                                  </Text>
                                </Pressable>
                              ) : (
                                <>
                                  {m.role === 'bhajan_team' && m.uid !== user.uid ? (
                                    <Pressable
                                      disabled={busy}
                                      onPress={async () => {
                                        await mutateMobileCenterMember(apiBaseUrl, selectedCenter.id, {
                                          action: 'remove_bhajan_team',
                                          targetUid: m.uid,
                                        });
                                        await loadWorkspace();
                                      }}
                                      style={[styles.chipBtn, { borderColor: '#dc2626' }]}
                                    >
                                      <Text style={{ color: '#ef4444', fontSize: 11 }}>Remove Team</Text>
                                    </Pressable>
                                  ) : null}
                                  {m.uid !== user.uid && m.role !== 'coordinator' ? (
                                    handoverUid === m.uid ? (
                                      <Pressable
                                        disabled={busy}
                                        onPress={async () => {
                                          await mutateMobileCenterMember(apiBaseUrl, selectedCenter.id, {
                                            action: 'handover_coordinator',
                                            targetUid: m.uid,
                                            stepDownRole: 'bhajan_team',
                                          });
                                          setHandoverUid(null);
                                          await Promise.all([loadCenters(), loadWorkspace()]);
                                        }}
                                        style={[styles.chipBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                                      >
                                        <Text style={{ color: theme.accentText, fontSize: 11, fontWeight: '700' }}>
                                          Confirm Handover
                                        </Text>
                                      </Pressable>
                                    ) : (
                                      <Pressable
                                        onPress={() => setHandoverUid(m.uid)}
                                        style={[styles.chipBtn, { borderColor: theme.border }]}
                                      >
                                        <Text style={{ color: theme.text, fontSize: 11 }}>Handover Coord</Text>
                                      </Pressable>
                                    )
                                  ) : null}
                                </>
                              )}
                            </View>
                          ) : null}
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              ) : null}
            </>
          )}
        </ScrollView>

        {/* Private 1-on-1 Slot Coordination Sub-Modal */}
        {threadSlot ? (
          <Modal visible transparent animationType="fade" onRequestClose={() => setThreadSlot(null)}>
            <View style={styles.threadBackdrop}>
              <View style={[styles.threadSheet, { backgroundColor: theme.surface, borderColor: theme.borderStrong }]}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.subTitle, { color: theme.text, flex: 1 }]}>
                    1-on-1 · {threadSlot.bhajanTitle}
                  </Text>
                  <Pressable onPress={() => setThreadSlot(null)} style={[styles.chipBtn, { borderColor: theme.border }]}>
                    <Text style={{ color: theme.text, fontSize: 12 }}>Close</Text>
                  </Pressable>
                </View>
                <ScrollView style={{ maxHeight: 220 }}>
                  <View style={styles.formGap}>
                    {(slotThread?.messages ?? []).map((msg) => (
                      <View
                        key={msg.id}
                        style={[
                          styles.subCard,
                          {
                            backgroundColor:
                              msg.senderRole !== 'singer'
                                ? withHexAlpha(theme.accent, 0.1)
                                : theme.surfaceRaised,
                            borderColor: theme.border,
                          },
                        ]}
                      >
                        <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>
                          {msg.senderLabel}
                        </Text>
                        <Text style={{ color: theme.text, fontSize: 13 }}>{msg.body}</Text>
                        {msg.suggestedPitchRaw ? (
                          <Text style={{ color: theme.accent, fontSize: 11, fontWeight: '700' }}>
                            Suggested Key: {formatDualPitchLabel(msg.suggestedPitchRaw)}
                          </Text>
                        ) : null}
                      </View>
                    ))}
                  </View>
                </ScrollView>
                {isSelectedCurator ? (
                  <View style={styles.formGap}>
                    <TextInput
                      placeholder="Suggest key (e.g., 2.5 Pancham / D#)"
                      placeholderTextColor={theme.textMuted}
                      value={threadSuggestedPitch}
                      onChangeText={setThreadSuggestedPitch}
                      style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                    />
                    <View style={styles.rowWrap}>
                      {(['needs_key', 'change_requested', 'confirmed'] as const).map((st) => (
                        <Pressable
                          key={st}
                          onPress={() => setThreadCoordStatus((prev) => (prev === st ? '' : st))}
                          style={[
                            styles.chipBtn,
                            {
                              borderColor: threadCoordStatus === st ? theme.accent : theme.border,
                              backgroundColor: threadCoordStatus === st ? theme.accent : theme.surface,
                            },
                          ]}
                        >
                          <Text style={{ color: threadCoordStatus === st ? theme.accentText : theme.text, fontSize: 10 }}>
                            {st.replace('_', ' ')}
                          </Text>
                        </Pressable>
                      ))}
                      <Pressable
                        onPress={() => setThreadSendEmail((v) => !v)}
                        style={[
                          styles.chipBtn,
                          {
                            borderColor: threadSendEmail ? theme.accent : theme.border,
                            backgroundColor: threadSendEmail ? theme.accent : theme.surface,
                          },
                        ]}
                      >
                        <Text style={{ color: threadSendEmail ? theme.accentText : theme.text, fontSize: 10 }}>
                          + Email Ping
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}
                <TextInput
                  placeholder="Write private message…"
                  placeholderTextColor={theme.textMuted}
                  value={threadMsgBody}
                  onChangeText={setThreadMsgBody}
                  style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bg }]}
                />
                <DevotionalButton
                  theme={theme}
                  variant="primary"
                  size="sm"
                  disabled={busy || !threadMsgBody.trim()}
                  onPress={() => void handleSendThreadMessage()}
                >
                  <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 13 }}>
                    Send Message
                  </Text>
                </DevotionalButton>
              </View>
            </View>
          </Modal>
        ) : null}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  title: { fontSize: 17, fontWeight: '700' },
  subtitle: { fontSize: 12 },
  scrollBody: { padding: 14, gap: 12, paddingBottom: 32 },
  card: { padding: 14, borderRadius: 16, borderWidth: 1, gap: 10 },
  cardTitle: { fontSize: 16, fontWeight: '700' },
  bodyCopy: { fontSize: 13, lineHeight: 19 },
  subCard: { padding: 11, borderRadius: 12, borderWidth: 1, gap: 6 },
  subTitle: { fontSize: 14, fontWeight: '700' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  rowWrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  formGap: { gap: 8 },
  chipBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13 },
  inputInline: {
    flex: 1,
    minWidth: 90,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 13,
  },
  pickRow: { padding: 9, borderRadius: 8, borderWidth: 1 },
  candRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    padding: 9,
    borderRadius: 10,
    borderWidth: 1,
  },
  threadBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: 16,
  },
  threadSheet: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
});
