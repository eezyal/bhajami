'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  type SetlistItem,
  type UserPitchVoicePreference,
} from '@bhajami/shared';
import {
  computeLiveSessionPollDelayMs,
  createCenterApi,
  createCenterSessionApi,
  createCenterTeamInviteApi,
  dismissCenterNotificationApi,
  fetchCenterInboxApi,
  fetchCenterMembersApi,
  fetchCentersList,
  fetchCenterSessionDetailApi,
  fetchCenterSessionsApi,
  fetchCenterTeamInvitesApi,
  fetchLiveSessionPollApi,
  fetchSlotThreadApi,
  joinOrLeaveCenterApi,
  mutateCenterMemberApi,
  patchCenterSessionApi,
  postSlotMessageApi,
  respondToTeamInviteApi,
  revokeCenterTeamInviteApi,
  signupCenterSessionApi,
  submitCenterRegistrationRequestApi,
  submitSlotToCatalogApi,
  type CenterSummary,
} from '@/lib/centers-client';
import { isSessionUserAdmin, type SessionUser } from './AuthDialog';

export interface CentersSlideshowLaunchOptions {
  sessionMode?: boolean;
  alternates?: SetlistItem[];
  centerId?: string;
  sessionId?: string;
  isLiveSession?: boolean;
}

interface CentersViewProps {
  user: SessionUser | null;
  cloudMode: boolean;
  catalogEntries: readonly BhajanIndexEntry[];
  preferredVoice?: UserPitchVoicePreference;
  initialCenterId?: string;
  initialSessionId?: string;
  initialTeamInviteCode?: string;
  onRequestAuth: () => void;
  onStartImpromptuSession?: () => void;
  onOpenMakeSlides?: () => void;
  onOpenSlideshow: (
    deckTitle: string,
    items: SetlistItem[],
    initialIndex?: number,
    options?: CentersSlideshowLaunchOptions,
  ) => void;
}

const SESSION_TYPE_DEFAULT_COUNT: Record<CenterSessionType, number> = {
  regular: 9,
  short_set: 4,
  festival: 12,
};

export function CentersView({
  user,
  cloudMode,
  catalogEntries,
  preferredVoice = 'both',
  initialCenterId,
  initialSessionId,
  initialTeamInviteCode,
  onRequestAuth,
  onStartImpromptuSession,
  onOpenMakeSlides,
  onOpenSlideshow,
}: CentersViewProps) {
  const isAdmin = isSessionUserAdmin(user, cloudMode);

  const [centers, setCenters] = useState<CenterSummary[]>([]);
  const [selectedCenterId, setSelectedCenterId] = useState<string>(initialCenterId || '');
  const [centerSubTab, setCenterSubTab] = useState<'sessions' | 'members'>('sessions');
  const [sessions, setSessions] = useState<CenterSessionDoc[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string>(initialSessionId || '');
  const [activeSession, setActiveSession] = useState<CenterSessionDoc | null>(null);
  const [members, setMembers] = useState<CenterMemberDoc[]>([]);

  // Login Inbox & Notifications + Team Invites
  const [pendingTeamInvites, setPendingTeamInvites] = useState<CenterTeamInvitePublicView[]>([]);
  const [inboxNotifications, setInboxNotifications] = useState<CenterNotificationDoc[]>([]);
  const [teamInviteCodeInput, setTeamInviteCodeInput] = useState(initialTeamInviteCode || '');
  const [centerTeamInvites, setCenterTeamInvites] = useState<CenterTeamInvitePublicView[]>([]);
  const [inviteTeamEmail, setInviteTeamEmail] = useState('');
  const [revealedTeamInvite, setRevealedTeamInvite] = useState<{
    centerName: string;
    code: string;
    deepLink: string;
  } | null>(null);
  const [handoverConfirmUid, setHandoverConfirmUid] = useState<string | null>(null);

  // Loading & Banners
  const [loadingCenters, setLoadingCenters] = useState(false);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [revealedCodeBanner, setRevealedCodeBanner] = useState<{
    centerName: string;
    code: string;
  } | null>(null);

  // Join, Registration Request & Admin Create forms
  const [inviteInputs, setInviteInputs] = useState<Record<string, string>>({});
  const [showRequestCenter, setShowRequestCenter] = useState(false);
  const [reqName, setReqName] = useState('');
  const [reqCenterName, setReqCenterName] = useState('');
  const [reqAddress, setReqAddress] = useState('');
  const [reqCity, setReqCity] = useState('');
  const [reqRegion, setReqRegion] = useState('');
  const [reqPhone, setReqPhone] = useState('');
  const [reqNotes, setReqNotes] = useState('');

  const [showCreateCenter, setShowCreateCenter] = useState(false);
  const [newCenterName, setNewCenterName] = useState('');
  const [newCenterCity, setNewCenterCity] = useState('');
  const [newCenterRegion, setNewCenterRegion] = useState('');
  const [newCenterJoinMode, setNewCenterJoinMode] = useState<CenterJoinMode>('invite_code');

  // Coordinator / Bhajan Team New Session form
  const [showNewSession, setShowNewSession] = useState(false);
  const [newSessionTitle, setNewSessionTitle] = useState('Thursday Evening Bhajans');
  const [newSessionDate, setNewSessionDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [newSessionType, setNewSessionType] = useState<CenterSessionType>('regular');
  const [newSessionTargetCount, setNewSessionTargetCount] = useState<number>(9);
  const [newSessionMix, setNewSessionMix] = useState<CenterRequestedMix>('one_slow_one_fast');
  const [newSessionOccasion, setNewSessionOccasion] = useState('');
  const [newSessionDeityFocus, setNewSessionDeityFocus] = useState('');
  const [newSessionGuidelines, setNewSessionGuidelines] = useState('');
  const [newSessionShareAccess, setNewSessionShareAccess] =
    useState<CenterSessionShareAccess>('view');
  const [newSessionMaxPerSinger, setNewSessionMaxPerSinger] = useState(
    DEFAULT_MAX_SLOTS_PER_SINGER,
  );
  const [newSessionPreventDupes, setNewSessionPreventDupes] = useState(false);
  const [newSessionFormUrl, setNewSessionFormUrl] = useState('');

  // Bhajan Sign-Up picker state (Catalog or Unlisted + Dual Key + Custom Lyrics)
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
  const [signupShowLyricsBox, setSignupShowLyricsBox] = useState(false);
  const [signupCustomLyrics, setSignupCustomLyrics] = useState('');
  const [signupCustomScript, setSignupCustomScript] = useState('English');
  const [signupHasThirdSpeed, setSignupHasThirdSpeed] = useState(false);
  const [signupNotes, setSignupNotes] = useState('');

  // Curator Manual / Guest Bhajan form
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualMode, setManualMode] = useState<'catalog' | 'unlisted'>('catalog');
  const [manualSearch, setManualSearch] = useState('');
  const [manualPicked, setManualPicked] = useState<BhajanIndexEntry | null>(null);
  const [manualTitle, setManualTitle] = useState('');
  const [manualDeity, setManualDeity] = useState('');
  const [manualTempo, setManualTempo] = useState('Medium');
  const [manualSingerLabel, setManualSingerLabel] = useState('');
  const [manualVoice, setManualVoice] = useState<'gents' | 'ladies'>('gents');
  const [manualPitch, setManualPitch] = useState('');
  const [manualPitchUnsure, setManualPitchUnsure] = useState(false);
  const [manualSpeedKind, setManualSpeedKind] = useState<CenterSpeedSlotKind>('slow_medium');
  const [manualHasThirdSpeed, setManualHasThirdSpeed] = useState(false);
  const [manualCustomLyrics, setManualCustomLyrics] = useState('');
  const [manualNotes, setManualNotes] = useState('');

  // Inline Edit Slot modal/card
  const [editingSlotId, setEditingSlotId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editVoice, setEditVoice] = useState<'gents' | 'ladies'>('gents');
  const [editPitch, setEditPitch] = useState('');
  const [editPitchUnsure, setEditPitchUnsure] = useState(false);
  const [editHasThirdSpeed, setEditHasThirdSpeed] = useState(false);
  const [editCustomLyrics, setEditCustomLyrics] = useState('');
  const [editNotes, setEditNotes] = useState('');

  // Private 1-on-1 Slot Coordination Drawer
  const [threadSlot, setThreadSlot] = useState<CenterSessionSlot | null>(null);
  const [slotThread, setSlotThread] = useState<CenterSlotThreadDoc | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadMsgBody, setThreadMsgBody] = useState('');
  const [threadSuggestedPitch, setThreadSuggestedPitch] = useState('');
  const [threadSuggestedTitle, setThreadSuggestedTitle] = useState('');
  const [threadCoordStatus, setThreadCoordStatus] = useState<CenterSlotCoordinationStatus | ''>('');
  const [threadSendEmail, setThreadSendEmail] = useState(false);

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

  useEffect(() => {
    if (initialCenterId) setSelectedCenterId(initialCenterId);
  }, [initialCenterId]);

  useEffect(() => {
    if (initialSessionId) setSelectedSessionId(initialSessionId);
  }, [initialSessionId]);

  useEffect(() => {
    if (initialTeamInviteCode) setTeamInviteCodeInput(initialTeamInviteCode);
  }, [initialTeamInviteCode]);

  const loadInbox = useCallback(async () => {
    if (!user) {
      setPendingTeamInvites([]);
      setInboxNotifications([]);
      return;
    }
    try {
      const data = await fetchCenterInboxApi();
      setPendingTeamInvites(data.pendingTeamInvites ?? []);
      setInboxNotifications(data.notifications ?? []);
    } catch {
      // Non-fatal if inbox cannot load
    }
  }, [user]);

  const loadCenters = useCallback(async () => {
    if (!user) {
      setCenters([]);
      return;
    }
    setLoadingCenters(true);
    setErrorBanner(null);
    try {
      const data = await fetchCentersList();
      setCenters(data.centers);
      setSelectedCenterId((prev) => {
        if (prev && data.centers.some((c) => c.id === prev)) return prev;
        if (initialCenterId && data.centers.some((c) => c.id === initialCenterId)) {
          return initialCenterId;
        }
        const firstActive = data.centers.find(
          (c) => c.myMembership?.status === 'active' || isAdmin,
        );
        return firstActive?.id ?? '';
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to load Sai Centers.');
    } finally {
      setLoadingCenters(false);
    }
  }, [initialCenterId, isAdmin, user]);

  useEffect(() => {
    void loadCenters();
    void loadInbox();
  }, [loadCenters, loadInbox]);

  const selectedCenter = useMemo(
    () => centers.find((c) => c.id === selectedCenterId) ?? null,
    [centers, selectedCenterId],
  );

  const myRole = selectedCenter?.myMembership?.role;
  const isSelectedCoordinator = Boolean(
    selectedCenter &&
      user &&
      (isCenterCoordinatorRole(selectedCenter, user.uid, isAdmin) || myRole === 'coordinator'),
  );
  const isSelectedCurator = Boolean(
    selectedCenter &&
      user &&
      (isSelectedCoordinator ||
        isCenterCuratorRole(selectedCenter, user.uid, isAdmin) ||
        myRole === 'bhajan_team'),
  );

  const canAccessSelectedWorkspace = Boolean(
    selectedCenter && (isAdmin || selectedCenter.myMembership?.status === 'active'),
  );

  const loadCenterWorkspace = useCallback(async () => {
    if (!user || !selectedCenterId || !canAccessSelectedWorkspace) {
      setSessions([]);
      setMembers([]);
      setActiveSession(null);
      setCenterTeamInvites([]);
      return;
    }
    setLoadingWorkspace(true);
    setErrorBanner(null);
    try {
      const [sessData, memData] = await Promise.all([
        fetchCenterSessionsApi(selectedCenterId),
        fetchCenterMembersApi(selectedCenterId),
      ]);
      setSessions(sessData.sessions);
      setMembers(memData.members);
      setSelectedSessionId((prev) => {
        if (prev && sessData.sessions.some((s) => s.id === prev)) return prev;
        if (initialSessionId && sessData.sessions.some((s) => s.id === initialSessionId)) {
          return initialSessionId;
        }
        const liveSess = sessData.sessions.find((s) => s.status === 'in_progress');
        if (liveSess) return liveSess.id;
        const firstOpen = sessData.sessions.find((s) => s.status === 'open');
        return firstOpen?.id ?? sessData.sessions[0]?.id ?? '';
      });
      if (isSelectedCoordinator) {
        void fetchCenterTeamInvitesApi(selectedCenterId)
          .then((res) => setCenterTeamInvites(res.invites ?? []))
          .catch(() => setCenterTeamInvites([]));
      } else {
        setCenterTeamInvites([]);
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Unable to load center sessions.',
      );
    } finally {
      setLoadingWorkspace(false);
    }
  }, [
    canAccessSelectedWorkspace,
    initialSessionId,
    isSelectedCoordinator,
    selectedCenterId,
    user,
  ]);

  useEffect(() => {
    void loadCenterWorkspace();
  }, [loadCenterWorkspace]);

  const loadSessionDetail = useCallback(async () => {
    if (!user || !selectedCenterId || !selectedSessionId || !canAccessSelectedWorkspace) {
      setActiveSession(null);
      return;
    }
    try {
      const res = await fetchCenterSessionDetailApi(selectedCenterId, selectedSessionId);
      setActiveSession(res.session);
      setSessions((prev) => prev.map((s) => (s.id === res.session.id ? res.session : s)));
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Unable to load session details.',
      );
    }
  }, [canAccessSelectedWorkspace, selectedCenterId, selectedSessionId, user]);

  useEffect(() => {
    void loadSessionDetail();
  }, [loadSessionDetail]);

  // All-members live follow-along polling when a session is in_progress
  const liveInProgressSession = useMemo(
    () =>
      (activeSession?.status === 'in_progress' ? activeSession : null) ||
      sessions.find((s) => s.status === 'in_progress') ||
      null,
    [activeSession, sessions],
  );

  const livePollEtagRef = useRef<string | null>(null);

  useEffect(() => {
    if (!liveInProgressSession || !selectedCenterId || !canAccessSelectedWorkspace) return;
    let cancelled = false;
    let timerId: number | null = null;
    const sessionId = liveInProgressSession.id;
    const shareToken =
      liveInProgressSession.shareAccess && liveInProgressSession.shareAccess !== 'off'
        ? liveInProgressSession.shareToken ?? null
        : null;
    livePollEtagRef.current = null;

    const runPoll = async () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      try {
        const res = await fetchLiveSessionPollApi({
          centerId: selectedCenterId,
          sessionId,
          shareToken,
          etag: livePollEtagRef.current,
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
        // Non-fatal background refresh
      }
    };

    const scheduleNext = () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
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
  }, [
    canAccessSelectedWorkspace,
    liveInProgressSession?.id,
    liveInProgressSession?.shareAccess,
    liveInProgressSession?.shareToken,
    selectedCenterId,
    selectedSessionId,
  ]);

  const bhajanSuggestions = useMemo(() => {
    const q = signupSearch.trim();
    if (!q) return catalogEntries.slice(0, 6);
    return searchBhajanIndexEntries(catalogEntries, q, { limit: 8 }).results.map((m) => m.entry);
  }, [catalogEntries, signupSearch]);

  const manualBhajanSuggestions = useMemo(() => {
    const q = manualSearch.trim();
    if (!q) return catalogEntries.slice(0, 6);
    return searchBhajanIndexEntries(catalogEntries, q, { limit: 8 }).results.map((m) => m.entry);
  }, [catalogEntries, manualSearch]);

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

  const mySignupSlowFastCounts = useMemo(() => {
    if (!activeSession || !user?.uid) return { slow: 0, fast: 0 };
    const mine = activeSession.slots.filter(
      (s) => s.singerUid === user.uid && s.slotStatus !== 'withdrawn',
    );
    return {
      slow: mine.filter((s) => s.speedSlotKind === 'slow_medium').length,
      fast: mine.filter((s) => s.speedSlotKind === 'fast').length,
    };
  }, [activeSession, user?.uid]);

  // Actions
  const handleCopyOrShareText = async (text: string, label: string, url?: string) => {
    try {
      if (url && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title: label, text, url });
        return;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard?.writeText(url || text);
      setStatusBanner(`Copied ${label} to clipboard.`);
    } catch {
      window.prompt(`Copy ${label}:`, url || text);
    }
  };

  const handleRequestRegisterCenter = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      await submitCenterRegistrationRequestApi({
        requesterName: reqName.trim(),
        centerName: reqCenterName.trim(),
        address: reqAddress.trim(),
        city: reqCity.trim(),
        region: reqRegion.trim() || undefined,
        phoneNumber: reqPhone.trim(),
        notes: reqNotes.trim() || undefined,
      });
      setShowRequestCenter(false);
      setReqCenterName('');
      setReqAddress('');
      setReqCity('');
      setReqRegion('');
      setReqPhone('');
      setReqNotes('');
      setStatusBanner(
        'Registration request submitted! Website Admin will review and validate your center offline.',
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to submit center request.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRespondTeamInvite = async (
    params: { inviteId?: string; inviteCode?: string },
    action: 'accept' | 'decline',
  ) => {
    setBusyAction(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await respondToTeamInviteApi({ ...params, action });
      if (action === 'accept' && res.center) {
        setTeamInviteCodeInput('');
        setStatusBanner(
          `You are now a Bhajan Team Admin for ${res.center.name}!`,
        );
        await Promise.all([loadCenters(), loadInbox()]);
        setSelectedCenterId(res.center.id);
      } else {
        setStatusBanner('Invitation declined.');
        await loadInbox();
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to respond to team invite.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleDismissNotification = async (notificationId: string) => {
    try {
      await dismissCenterNotificationApi(notificationId);
      setInboxNotifications((prev) => prev.filter((n) => n.id !== notificationId));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to dismiss notification.');
    }
  };

  const handleCreateTeamInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCenter || !inviteTeamEmail.trim()) return;
    setBusyAction(true);
    setErrorBanner(null);
    try {
      const res = await createCenterTeamInviteApi(selectedCenter.id, {
        targetEmail: inviteTeamEmail.trim(),
      });
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const deepLink = buildCenterDeepLinkUrl(origin, {
        centerId: selectedCenter.id,
        teamInviteCode: res.inviteCode,
      });
      setRevealedTeamInvite({
        centerName: selectedCenter.name,
        code: res.inviteCode,
        deepLink,
      });
      setInviteTeamEmail('');
      const refreshed = await fetchCenterTeamInvitesApi(selectedCenter.id);
      setCenterTeamInvites(refreshed.invites ?? []);
      setStatusBanner(`Created Bhajan Team invite for ${res.invite.targetEmailMasked || 'member'}.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to create Bhajan Team invite.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRevokeTeamInvite = async (inviteId: string) => {
    if (!selectedCenterId) return;
    setBusyAction(true);
    setErrorBanner(null);
    try {
      await revokeCenterTeamInviteApi(selectedCenterId, inviteId);
      const refreshed = await fetchCenterTeamInvitesApi(selectedCenterId);
      setCenterTeamInvites(refreshed.invites ?? []);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to revoke invite.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateCenter = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await createCenterApi({
        name: newCenterName.trim(),
        city: newCenterCity.trim(),
        region: newCenterRegion.trim() || undefined,
        joinMode: newCenterJoinMode,
      });
      setRevealedCodeBanner({
        centerName: res.center.name,
        code: res.initialInviteCode,
      });
      setShowCreateCenter(false);
      setNewCenterName('');
      setNewCenterCity('');
      setNewCenterRegion('');
      await loadCenters();
      setSelectedCenterId(res.center.id);
      setStatusBanner(`Created "${res.center.name}". Share the one-time invite code with coordinators.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to create Sai Center.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleJoinCenter = async (center: CenterSummary) => {
    setBusyAction(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await joinOrLeaveCenterApi(center.id, {
        action: 'join',
        inviteCode: inviteInputs[center.id]?.trim() || undefined,
        preferredVoice: preferredVoice === 'ladies' ? 'ladies' : 'gents',
      });
      setInviteInputs((prev) => ({ ...prev, [center.id]: '' }));
      await loadCenters();
      if (res.membership.status === 'active') {
        setSelectedCenterId(center.id);
        setStatusBanner(`Joined ${center.name} as an active lead singer.`);
      } else {
        setStatusBanner(
          `Request submitted for ${center.name}. A Center Coordinator will approve your access.`,
        );
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to join Sai Center.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleLeaveCenter = async (centerId: string) => {
    setBusyAction(true);
    setErrorBanner(null);
    try {
      await joinOrLeaveCenterApi(centerId, { action: 'leave' });
      setStatusBanner('You have left this Sai Center.');
      setSelectedCenterId('');
      await loadCenters();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to leave Sai Center.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCenterId) return;
    setBusyAction(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await createCenterSessionApi(selectedCenterId, {
        title: newSessionTitle.trim(),
        sessionDate: newSessionDate.trim(),
        sessionType: newSessionType,
        targetCount: newSessionTargetCount,
        requestedMix: newSessionMix,
        occasion: newSessionOccasion.trim() || null,
        deityFocus: newSessionDeityFocus.trim() || null,
        guidelines: newSessionGuidelines.trim() || null,
        shareAccess: newSessionShareAccess,
        maxSlotsPerSinger: newSessionMaxPerSinger,
        preventDuplicateBhajan: newSessionPreventDupes,
        publicGoogleFormUrl: newSessionFormUrl.trim() || null,
        status: 'open',
      });
      setShowNewSession(false);
      setNewSessionFormUrl('');
      setNewSessionOccasion('');
      setNewSessionDeityFocus('');
      setNewSessionGuidelines('');
      await loadCenterWorkspace();
      setSelectedSessionId(res.session.id);
      setActiveSession(res.session);
      setStatusBanner(`Session "${res.session.title}" created and opened for sign-ups.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to create session.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleClaimBhajan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCenterId || !activeSession) return;
    const isCatalog = signupMode === 'catalog';
    if (isCatalog && !pickedBhajan) return;
    if (!isCatalog && !unlistedTitle.trim()) return;

    setBusyAction(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await signupCenterSessionApi(selectedCenterId, activeSession.id, {
        action: 'claim',
        bhajanId: isCatalog ? pickedBhajan!.id : null,
        bhajanTitle: isCatalog ? pickedBhajan!.title : unlistedTitle.trim(),
        deity: isCatalog ? pickedBhajan!.deity : unlistedDeity.trim() || undefined,
        ragaName: isCatalog ? pickedBhajan!.ragaName : undefined,
        beat: isCatalog ? pickedBhajan!.beat : undefined,
        tempo: isCatalog ? pickedBhajan!.tempo : unlistedTempo.trim() || undefined,
        speedSlotKind: signupSpeedKind,
        voice: signupVoice,
        pitchRaw: signupPitchUnsure ? undefined : signupPitch.trim() || undefined,
        pitchUnsure: signupPitchUnsure,
        hasThirdSpeed: signupHasThirdSpeed,
        customLyrics: signupCustomLyrics.trim() || undefined,
        customLyricsScript: signupCustomLyrics.trim() ? signupCustomScript : undefined,
        notes: signupNotes.trim() || undefined,
      });
      setActiveSession(res.session);
      setPickedBhajan(null);
      setUnlistedTitle('');
      setUnlistedDeity('');
      setSignupSearch('');
      setSignupPitch('');
      setSignupPitchUnsure(false);
      setSignupCustomLyrics('');
      setSignupShowLyricsBox(false);
      setSignupHasThirdSpeed(false);
      setSignupNotes('');
      setStatusBanner(
        `Proposed "${isCatalog ? pickedBhajan!.title : unlistedTitle.trim()}" for Bhajan Team review.`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to submit proposal.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleAddManualSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCenterId || !activeSession || !manualSingerLabel.trim()) return;
    const isCatalog = manualMode === 'catalog';
    if (isCatalog && !manualPicked) return;
    if (!isCatalog && !manualTitle.trim()) return;

    setBusyAction(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await patchCenterSessionApi(selectedCenterId, activeSession.id, {
        action: 'add_manual_slot',
        bhajanId: isCatalog ? manualPicked!.id : null,
        bhajanTitle: isCatalog ? manualPicked!.title : manualTitle.trim(),
        deity: isCatalog ? manualPicked!.deity : manualDeity.trim() || undefined,
        ragaName: isCatalog ? manualPicked!.ragaName : undefined,
        beat: isCatalog ? manualPicked!.beat : undefined,
        tempo: isCatalog ? manualPicked!.tempo : manualTempo.trim() || undefined,
        speedSlotKind: manualSpeedKind,
        singerLabel: manualSingerLabel.trim(),
        voice: manualVoice,
        pitchRaw: manualPitchUnsure ? undefined : manualPitch.trim() || undefined,
        pitchUnsure: manualPitchUnsure,
        hasThirdSpeed: manualHasThirdSpeed,
        customLyrics: manualCustomLyrics.trim() || undefined,
        notes: manualNotes.trim() || undefined,
        slotStatus: 'selected',
      });
      setActiveSession(res.session);
      setShowManualForm(false);
      setManualPicked(null);
      setManualSearch('');
      setManualTitle('');
      setManualDeity('');
      setManualSingerLabel('');
      setManualPitch('');
      setManualPitchUnsure(false);
      setManualHasThirdSpeed(false);
      setManualCustomLyrics('');
      setManualNotes('');
      setStatusBanner('Added manual / guest bhajan slot to Selected Lineup.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to add manual slot.');
    } finally {
      setBusyAction(false);
    }
  };

  const beginEditSlot = (slot: CenterSessionSlot) => {
    setEditingSlotId(slot.slotId);
    setEditTitle(slot.bhajanTitle);
    setEditVoice(slot.voice);
    setEditPitch(slot.pitchRaw || '');
    setEditPitchUnsure(Boolean(slot.pitchUnsure));
    setEditHasThirdSpeed(Boolean(slot.hasThirdSpeed));
    setEditCustomLyrics((slot.customLyrics || []).join('\n'));
    setEditNotes(slot.notes || '');
  };

  const handleSaveSlotEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCenterId || !activeSession || !editingSlotId) return;
    setBusyAction(true);
    setErrorBanner(null);
    try {
      const res = await patchCenterSessionApi(selectedCenterId, activeSession.id, {
        action: 'edit_slot',
        slotId: editingSlotId,
        bhajanTitle: editTitle.trim(),
        voice: editVoice,
        pitchRaw: editPitchUnsure ? null : editPitch.trim() || null,
        pitchUnsure: editPitchUnsure,
        hasThirdSpeed: editHasThirdSpeed,
        customLyrics: editCustomLyrics.trim() ? editCustomLyrics : null,
        notes: editNotes.trim() || null,
      });
      setActiveSession(res.session);
      setEditingSlotId(null);
      setStatusBanner('Updated slot details.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to update slot.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleAcceptSuggestedKey = async (slotId: string) => {
    if (!selectedCenterId || !activeSession) return;
    setBusyAction(true);
    setErrorBanner(null);
    try {
      const res = await signupCenterSessionApi(selectedCenterId, activeSession.id, {
        action: 'accept_key',
        slotId,
      });
      setActiveSession(res.session);
      setStatusBanner('Accepted suggested key from Bhajan Team.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to accept suggested key.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleWithdrawSlot = async (slotId: string) => {
    if (!selectedCenterId || !activeSession) return;
    setBusyAction(true);
    setErrorBanner(null);
    try {
      const res = await signupCenterSessionApi(selectedCenterId, activeSession.id, {
        action: 'withdraw',
        slotId,
      });
      setActiveSession(res.session);
      setStatusBanner('Sign-up withdrawn.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to withdraw slot.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSessionSettingsPatch = async (patch: {
    preventDuplicateBhajan?: boolean;
    maxSlotsPerSinger?: number;
    status?: CenterSessionStatus;
    finalizedOrder?: string[];
  }) => {
    if (!selectedCenterId || !activeSession) return;
    setBusyAction(true);
    setErrorBanner(null);
    try {
      const res = await patchCenterSessionApi(selectedCenterId, activeSession.id, patch);
      setActiveSession(res.session);
      setSessions((prev) => prev.map((s) => (s.id === res.session.id ? res.session : s)));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to update session.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSetShareAccess = async (shareAccess: CenterSessionShareAccess) => {
    if (!selectedCenterId || !activeSession) return;
    setBusyAction(true);
    setErrorBanner(null);
    try {
      const res = await patchCenterSessionApi(selectedCenterId, activeSession.id, {
        action: 'set_share_access',
        shareAccess,
      });
      setActiveSession(res.session);
      setSessions((prev) => prev.map((s) => (s.id === res.session.id ? res.session : s)));
      setStatusBanner(
        shareAccess === 'off'
          ? 'Session sharing turned off.'
          : `Session sharing enabled (${shareAccess === 'comment' ? 'View & Comment' : 'View Only'}).`,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to update sharing.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSetLiveSlot = async (liveSlotId: string | null, markInProgress = false) => {
    if (!selectedCenterId || !activeSession) return;
    setBusyAction(true);
    setErrorBanner(null);
    try {
      const res = await patchCenterSessionApi(selectedCenterId, activeSession.id, {
        action: 'set_live_slot',
        liveSlotId,
        markInProgress,
      });
      setActiveSession(res.session);
      setSessions((prev) => prev.map((s) => (s.id === res.session.id ? res.session : s)));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to set live bhajan.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleDecideSlot = async (
    slotId: string,
    nextStatus: 'selected' | 'proposed' | 'alternate' | 'withdrawn',
  ) => {
    if (!selectedCenterId || !activeSession) return;
    setBusyAction(true);
    setErrorBanner(null);
    try {
      const res = await patchCenterSessionApi(selectedCenterId, activeSession.id, {
        action: 'decide_slot',
        slotId,
        nextStatus,
        autoDemoteCompeting: nextStatus === 'selected',
      });
      setActiveSession(res.session);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to update candidate slot.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleAutoArrangeOrder = async () => {
    if (!activeSession) return;
    const nextOrder = suggestDevotionalOrder(activeSession);
    await handleSessionSettingsPatch({ finalizedOrder: nextOrder });
    setStatusBanner('Arranged selected bhajans into devotional tempo arc (Ganesh -> Slow -> Fast finale).');
  };

  const handleMoveFinalizedOrder = async (fromIdx: number, toIdx: number) => {
    if (!activeSession) return;
    const items = activeSession.finalizedOrder.map((id) => ({ bhajanId: id }));
    const moved = reorderSetlistItems(items, fromIdx, toIdx).map((i) => i.bhajanId);
    await handleSessionSettingsPatch({ finalizedOrder: moved });
  };

  const handleOpenSlotThread = async (slot: CenterSessionSlot) => {
    if (!selectedCenterId || !activeSession) return;
    setThreadSlot(slot);
    setSlotThread(null);
    setThreadLoading(true);
    setThreadMsgBody('');
    setThreadSuggestedPitch(slot.proposedKeyByTeam || slot.pitchRaw || '');
    setThreadSuggestedTitle('');
    setThreadCoordStatus('');
    setThreadSendEmail(false);
    try {
      const res = await fetchSlotThreadApi(selectedCenterId, activeSession.id, slot.slotId);
      setSlotThread(res.thread);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to open 1-on-1 thread.');
      setThreadSlot(null);
    } finally {
      setThreadLoading(false);
    }
  };

  const handleSendThreadMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCenterId || !activeSession || !threadSlot || !threadMsgBody.trim()) return;
    setBusyAction(true);
    setErrorBanner(null);
    try {
      const res = await postSlotMessageApi(selectedCenterId, activeSession.id, threadSlot.slotId, {
        body: threadMsgBody.trim(),
        suggestedPitchRaw: isSelectedCurator ? threadSuggestedPitch.trim() || null : undefined,
        suggestedBhajanTitle: isSelectedCurator ? threadSuggestedTitle.trim() || null : undefined,
        coordinationStatus:
          isSelectedCurator && threadCoordStatus ? threadCoordStatus : undefined,
        sendEmailPing: isSelectedCurator ? threadSendEmail : false,
      });
      setSlotThread(res.thread);
      setActiveSession(res.session);
      setThreadMsgBody('');
      if (res.emailSent) {
        setStatusBanner('Sent private note and email notification to singer.');
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSubmitSlotToCatalog = async (slotId: string) => {
    if (!selectedCenterId || !activeSession) return;
    setBusyAction(true);
    setErrorBanner(null);
    try {
      const res = await submitSlotToCatalogApi(selectedCenterId, activeSession.id, slotId);
      setActiveSession(res.session);
      setStatusBanner(
        `Submitted "${res.correction.bhajanTitle}" to bhaJamISai Catalog Moderation queue!`,
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Unable to submit bhajan to bhaJamISai Catalog.',
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleMemberMutation = async (
    payload:
      | { action: 'approve'; targetUid: string }
      | { action: 'reject'; targetUid: string }
      | { action: 'remove'; targetUid: string }
      | { action: 'set_role'; targetUid: string; role: 'member' | 'bhajan_team' | 'coordinator' }
      | { action: 'remove_bhajan_team'; targetUid: string; note?: string }
      | {
          action: 'handover_coordinator';
          targetUid: string;
          stepDownRole?: 'bhajan_team' | 'member';
        }
      | { action: 'set_lead_singer'; targetUid: string; isLeadSinger: boolean }
      | { action: 'rotate_invite_code' },
  ) => {
    if (!selectedCenterId) return;
    setBusyAction(true);
    setErrorBanner(null);
    try {
      const res = await mutateCenterMemberApi(selectedCenterId, payload);
      if (res.inviteCode && selectedCenter) {
        setRevealedCodeBanner({
          centerName: selectedCenter.name,
          code: res.inviteCode,
        });
      }
      if (payload.action === 'handover_coordinator') {
        setHandoverConfirmUid(null);
        setStatusBanner('Coordinator role transferred successfully.');
      } else if (payload.action === 'remove_bhajan_team') {
        setStatusBanner('Removed from Bhajan Team and sent an in-app notification.');
      }
      await Promise.all([loadCenters(), loadCenterWorkspace()]);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to update member.');
    } finally {
      setBusyAction(false);
    }
  };

  const launchSessionSlideshow = (sess: CenterSessionDoc, startSlotIdx = 0) => {
    if (!selectedCenter) return;
    onOpenSlideshow(
      `${selectedCenter.name} · ${sess.title}`,
      projectSelectedSessionSlotsToSlideshowItems(sess),
      startSlotIdx,
      {
        sessionMode: true,
        alternates: projectAlternateSessionSlotsToSlideshowItems(sess),
        centerId: selectedCenter.id,
        sessionId: sess.id,
        isLiveSession: sess.status === 'in_progress',
      },
    );
  };

  if (!user) {
    return (
      <section className="home-hero-card" aria-label="Sai Centers Sign-In Required">
        <div className="centers-empty-box">
          <h1 style={{ margin: '0 0 0.35rem', fontSize: '1.3rem' }}>
            Sai Centers & Bhajan Coordination
          </h1>
          <p className="field-hint" style={{ maxWidth: '58ch', margin: '0 auto 1rem' }}>
            Join your local Sathya Sai Center to propose bhajans, coordinate keys with the Bhajan
            Team, follow live sessions in real time, and project the finalized Session Deck.
          </p>
          <button type="button" className="btn btn-primary" onClick={onRequestAuth}>
            Sign In / Join with Google or Email
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="centers-page">
      {/* Login Inbox: Pending Bhajan Team Invites & Next-Login Notifications */}
      {(pendingTeamInvites.length > 0 || inboxNotifications.length > 0) && (
        <section className="centers-inbox-card" aria-label="Center Inbox & Invites">
          <div className="centers-header-row">
            <h2 style={{ margin: 0, fontSize: '1rem' }}>
              Center Inbox ({pendingTeamInvites.length + inboxNotifications.length})
            </h2>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void loadInbox()}
            >
              ↻ Refresh Inbox
            </button>
          </div>

          {pendingTeamInvites.map((inv) => (
            <div key={inv.id} className="centers-live-row">
              <div>
                <strong>Bhajan Team Admin Invite · {inv.centerName}</strong>
                <div className="field-hint" style={{ margin: 0 }}>
                  Invited by {inv.invitedByLabel}
                  {inv.targetEmailMasked ? ` for ${inv.targetEmailMasked}` : ''}
                </div>
              </div>
              <div style={{ display: 'flex', gap: '0.4rem' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={busyAction}
                  onClick={() => void handleRespondTeamInvite({ inviteId: inv.id }, 'accept')}
                >
                  Accept Role
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busyAction}
                  onClick={() => void handleRespondTeamInvite({ inviteId: inv.id }, 'decline')}
                >
                  Decline
                </button>
              </div>
            </div>
          ))}

          {inboxNotifications.map((notif) => (
            <div key={notif.id} className="centers-live-row">
              <div>
                <strong>{notif.title}</strong>
                <div className="field-hint" style={{ margin: '0.1rem 0 0' }}>
                  {notif.message}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void handleDismissNotification(notif.id)}
              >
                Dismiss
              </button>
            </div>
          ))}
        </section>
      )}

      {revealedCodeBanner && (
        <div className="centers-code-banner" role="status">
          <div>
            <strong>One-Time Member Invite Code for {revealedCodeBanner.centerName}:</strong>{' '}
            <code className="centers-invite-code">{revealedCodeBanner.code}</code>
          </div>
          <div style={{ display: 'flex', gap: '0.4rem' }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => void navigator.clipboard?.writeText(revealedCodeBanner.code)}
            >
              Copy Code
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setRevealedCodeBanner(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {revealedTeamInvite && (
        <div className="centers-code-banner" role="status">
          <div>
            <strong>Bhajan Team Admin Invite for {revealedTeamInvite.centerName}:</strong>{' '}
            <code className="centers-invite-code">{revealedTeamInvite.code}</code>
            <span className="field-hint" style={{ display: 'block', margin: '0.2rem 0 0' }}>
              Share this code or link offline. The invited member will also see it in their inbox upon sign-in.
            </span>
          </div>
          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() =>
                void handleCopyOrShareText(
                  `You have been invited as a Bhajan Team Admin for ${revealedTeamInvite.centerName}. Code: ${revealedTeamInvite.code}`,
                  'Bhajan Team Invite Link',
                  revealedTeamInvite.deepLink,
                )
              }
            >
              ↗ Share Link
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setRevealedTeamInvite(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {errorBanner && (
        <div className="centers-alert-error" role="alert">
          <span>{errorBanner}</span>
          <button type="button" className="btn btn-sm" onClick={() => setErrorBanner(null)}>
            ✕
          </button>
        </div>
      )}

      {statusBanner && (
        <div className="centers-alert-ok" role="status">
          <span>{statusBanner}</span>
          <button type="button" className="btn btn-sm" onClick={() => setStatusBanner(null)}>
            ✕
          </button>
        </div>
      )}

      {/* Center Directory & Registration / Team Code Redeem */}
      <section className="home-hero-card" aria-label="Sai Centers Directory">
        <div className="centers-header-row">
          <div>
            <h1 style={{ margin: '0 0 0.2rem', fontSize: '1.25rem' }}>Sai Centers</h1>
            <p className="field-hint" style={{ margin: 0 }}>
              Request to register your Sai Center, redeem a Bhajan Team invite code, or manage
              center sessions.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
            {onOpenMakeSlides && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={onOpenMakeSlides}
                title="Build custom bhajan slides with singer, key, theme, and per-slide pictures (no login needed)"
              >
                ▤ Make Slides
              </button>
            )}
            {onStartImpromptuSession && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={onStartImpromptuSession}
                title="Open a blank live projector console + Om hall window to search and project bhajans on the fly"
              >
                ॐ Start Impromptu Bhajan Session
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              disabled={loadingCenters}
              onClick={() => void Promise.all([loadCenters(), loadInbox()])}
            >
              {loadingCenters ? 'Refreshing…' : '↻ Refresh'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowRequestCenter((v) => !v)}
            >
              {showRequestCenter ? 'Cancel Request' : '+ Request to Register My Sai Center'}
            </button>
            {isAdmin && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => setShowCreateCenter((v) => !v)}
              >
                {showCreateCenter ? 'Cancel' : '+ Admin Create Center'}
              </button>
            )}
          </div>
        </div>

        {/* Redeem Bhajan Team Code inline */}
        <div
          style={{
            display: 'flex',
            gap: '0.45rem',
            flexWrap: 'wrap',
            alignItems: 'center',
            marginTop: '0.75rem',
          }}
        >
          <input
            type="text"
            className="input-control centers-invite-input"
            style={{ maxWidth: '280px' }}
            placeholder="Have a Bhajan Team Admin invite code?"
            value={teamInviteCodeInput}
            onChange={(e) => setTeamInviteCodeInput(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-sm"
            disabled={busyAction || !teamInviteCodeInput.trim()}
            onClick={() =>
              void handleRespondTeamInvite(
                { inviteCode: teamInviteCodeInput.trim() },
                'accept',
              )
            }
          >
            Redeem Bhajan Team Code
          </button>
        </div>

        {showRequestCenter && (
          <form className="centers-form-card" onSubmit={(e) => void handleRequestRegisterCenter(e)}>
            <h2 style={{ margin: '0 0 0.35rem', fontSize: '1rem' }}>
              Request to Register Your Sai Center
            </h2>
            <p className="field-hint" style={{ margin: '0 0 0.65rem' }}>
              Submit your center & contact details. Website Admin validates requests offline and
              activates you as Devotional Coordinator.
            </p>
            <div className="centers-form-grid">
              <div className="form-field">
                <label htmlFor="req-name">Your Full Name</label>
                <input
                  id="req-name"
                  required
                  className="input-control"
                  value={reqName}
                  onChange={(e) => setReqName(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="req-phone">Phone Number</label>
                <input
                  id="req-phone"
                  required
                  className="input-control"
                  placeholder="+1 (555) 123-4567"
                  value={reqPhone}
                  onChange={(e) => setReqPhone(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="req-center-name">Sai Center Name</label>
                <input
                  id="req-center-name"
                  required
                  className="input-control"
                  placeholder="e.g., Sathya Sai Center of Bethesda"
                  value={reqCenterName}
                  onChange={(e) => setReqCenterName(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="req-address">Center Address / Location</label>
                <input
                  id="req-address"
                  required
                  className="input-control"
                  placeholder="Street address or hall location"
                  value={reqAddress}
                  onChange={(e) => setReqAddress(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="req-city">City</label>
                <input
                  id="req-city"
                  required
                  className="input-control"
                  value={reqCity}
                  onChange={(e) => setReqCity(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="req-region">State / Region (optional)</label>
                <input
                  id="req-region"
                  className="input-control"
                  value={reqRegion}
                  onChange={(e) => setReqRegion(e.target.value)}
                />
              </div>
              <div className="form-field" style={{ gridColumn: '1 / -1' }}>
                <label htmlFor="req-notes">Notes (optional)</label>
                <input
                  id="req-notes"
                  className="input-control"
                  placeholder="Center schedule, coordinator context, etc."
                  value={reqNotes}
                  onChange={(e) => setReqNotes(e.target.value)}
                />
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.6rem' }}>
              <button type="submit" className="btn btn-sm btn-primary" disabled={busyAction}>
                Submit Registration Request
              </button>
            </div>
          </form>
        )}

        {isAdmin && showCreateCenter && (
          <form className="centers-form-card" onSubmit={(e) => void handleCreateCenter(e)}>
            <h2 style={{ margin: '0 0 0.55rem', fontSize: '1rem' }}>
              Website Admin · Create Sai Center Directly
            </h2>
            <div className="centers-form-grid">
              <div className="form-field">
                <label htmlFor="new-center-name">Center Name</label>
                <input
                  id="new-center-name"
                  required
                  className="input-control"
                  placeholder="e.g., Sathya Sai Center of Cupertino"
                  value={newCenterName}
                  onChange={(e) => setNewCenterName(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="new-center-city">City</label>
                <input
                  id="new-center-city"
                  required
                  className="input-control"
                  value={newCenterCity}
                  onChange={(e) => setNewCenterCity(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="new-center-region">State / Region</label>
                <input
                  id="new-center-region"
                  className="input-control"
                  value={newCenterRegion}
                  onChange={(e) => setNewCenterRegion(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="new-center-mode">Join Policy</label>
                <select
                  id="new-center-mode"
                  className="input-control"
                  value={newCenterJoinMode}
                  onChange={(e) => setNewCenterJoinMode(e.target.value as CenterJoinMode)}
                >
                  <option value="invite_code">One-Time Invite Code</option>
                  <option value="coordinator_approval">Coordinator Approval</option>
                </select>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.6rem' }}>
              <button type="submit" className="btn btn-sm btn-primary" disabled={busyAction}>
                Create Sai Center
              </button>
            </div>
          </form>
        )}

        {centers.length === 0 ? (
          <p className="field-hint" style={{ marginTop: '0.85rem' }}>
            {loadingCenters
              ? 'Loading Sai Centers directory…'
              : 'No Sai Centers registered yet. Request to register your center above.'}
          </p>
        ) : (
          <div className="centers-directory-grid">
            {centers.map((center) => {
              const myStatus = center.myMembership?.status;
              const isActiveMember = myStatus === 'active';
              const isSelected = center.id === selectedCenterId;
              return (
                <article
                  key={center.id}
                  className={`centers-dir-card${isSelected ? ' centers-dir-card-active' : ''}`}
                >
                  <div className="centers-dir-top">
                    <div>
                      <h3 className="centers-dir-name">{center.name}</h3>
                      <div className="field-hint" style={{ margin: 0 }}>
                        {[center.city, center.region].filter(Boolean).join(', ')}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
                      {center.myMembership && (
                        <span
                          className={`badge ${
                            isActiveMember ? 'badge-verified' : 'badge-pending'
                          }`}
                        >
                          {isActiveMember
                            ? formatCenterRoleLabel(center.myMembership.role)
                            : 'Pending Approval'}
                        </span>
                      )}
                      {isAdmin && !center.myMembership && (
                        <span className="badge badge-verified">Website Admin</span>
                      )}
                    </div>
                  </div>

                  <div className="centers-dir-meta">
                    <span>Members: {center.memberCount}</span>
                    <span>Join: {center.joinMode.replace('_', ' ')}</span>
                  </div>

                  <div className="centers-dir-actions">
                    {(isActiveMember || isAdmin) && (
                      <button
                        type="button"
                        className={`btn btn-sm${isSelected ? ' btn-primary' : ''}`}
                        onClick={() => setSelectedCenterId(center.id)}
                      >
                        {isSelected ? 'Viewing Workspace' : 'Open Workspace'}
                      </button>
                    )}

                    {!center.myMembership && (
                      <>
                        {center.joinMode === 'invite_code' && (
                          <input
                            type="text"
                            className="input-control centers-invite-input"
                            placeholder="Enter invite code"
                            value={inviteInputs[center.id] ?? ''}
                            onChange={(e) =>
                              setInviteInputs((prev) => ({
                                ...prev,
                                [center.id]: e.target.value,
                              }))
                            }
                          />
                        )}
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={
                            busyAction ||
                            (center.joinMode === 'invite_code' &&
                              !(inviteInputs[center.id] ?? '').trim())
                          }
                          onClick={() => void handleJoinCenter(center)}
                        >
                          {center.joinMode === 'coordinator_approval' ? 'Request to Join' : 'Join Center'}
                        </button>
                      </>
                    )}

                    {isActiveMember && !isAdmin && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busyAction}
                        onClick={() => void handleLeaveCenter(center.id)}
                      >
                        Leave
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Selected Center Workspace */}
      {selectedCenter && canAccessSelectedWorkspace && (
        <section
          className="home-hero-card"
          aria-label={`${selectedCenter.name} Coordination Workspace`}
        >
          <div className="centers-header-row">
            <div>
              <h2 style={{ margin: '0 0 0.2rem', fontSize: '1.18rem' }}>
                {selectedCenter.name}
              </h2>
              <span className="field-hint" style={{ margin: 0 }}>
                {[selectedCenter.city, selectedCenter.region].filter(Boolean).join(', ')} ·{' '}
                {isSelectedCoordinator
                  ? 'Devotional Coordinator Controls'
                  : isSelectedCurator
                    ? 'Bhajan Team Admin Controls'
                    : 'Center Member View'}
              </span>
            </div>
            <div className="view-switch-bar" role="tablist" aria-label="Center Tabs">
              <button
                type="button"
                role="tab"
                aria-selected={centerSubTab === 'sessions'}
                className={`view-switch-btn${centerSubTab === 'sessions' ? ' active' : ''}`}
                onClick={() => setCenterSubTab('sessions')}
              >
                Bhajan Sessions ({sessions.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={centerSubTab === 'members'}
                className={`view-switch-btn${centerSubTab === 'members' ? ' active' : ''}`}
                onClick={() => setCenterSubTab('members')}
              >
                Members ({members.length})
              </button>
            </div>
          </div>

          {loadingWorkspace ? (
            <p className="field-hint" style={{ marginTop: '0.85rem' }}>
              Loading center sessions & roster…
            </p>
          ) : centerSubTab === 'sessions' ? (
            <div className="centers-workspace-body">
              {/* All-Members Live Session Follow-Along Banner */}
              {liveInProgressSession && (() => {
                const liveSlotMap = new Map(
                  liveInProgressSession.slots.map((s) => [s.slotId, s]),
                );
                const liveLineup = liveInProgressSession.finalizedOrder
                  .map((id) => liveSlotMap.get(id))
                  .filter((s): s is CenterSessionSlot => Boolean(s && s.slotStatus === 'selected'));
                const activeIdx = liveInProgressSession.liveSlotId
                  ? liveLineup.findIndex((s) => s.slotId === liveInProgressSession.liveSlotId)
                  : 0;
                const safeIdx = activeIdx >= 0 ? activeIdx : 0;
                const currentSlot = liveLineup[safeIdx] || null;
                const nextSlot = liveLineup[safeIdx + 1] || null;

                return (
                  <div className="centers-live-banner" aria-label="Live Bhajan Session in Progress">
                    <div className="centers-header-row">
                      <div>
                        <span className="badge badge-verified">● Live Bhajan Session in Progress</span>
                        <h3 style={{ margin: '0.25rem 0 0', fontSize: '1.04rem' }}>
                          {liveInProgressSession.title} · {liveInProgressSession.sessionDate}
                        </h3>
                        {currentSlot && (
                          <div className="field-hint" style={{ margin: '0.15rem 0 0' }}>
                            Now Singing: <strong>{currentSlot.bhajanTitle}</strong> ·{' '}
                            {currentSlot.singerLabel}
                            {currentSlot.pitchRaw
                              ? ` · ${formatDualPitchLabel(currentSlot.pitchRaw)}`
                              : ''}
                          </div>
                        )}
                        {nextSlot && (
                          <div className="field-hint" style={{ margin: '0.1rem 0 0' }}>
                            Up Next: <strong>{nextSlot.bhajanTitle}</strong> · {nextSlot.singerLabel}
                            {nextSlot.pitchRaw
                              ? ` · ${formatDualPitchLabel(nextSlot.pitchRaw)}`
                              : ''}
                          </div>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => void loadSessionDetail()}
                        >
                          ↻ Refresh Live
                        </button>
                        {liveLineup.length > 0 && (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => launchSessionSlideshow(liveInProgressSession, safeIdx)}
                          >
                            Follow Lyrics ▶
                          </button>
                        )}
                      </div>
                    </div>

                    {liveLineup.length > 0 && (
                      <div style={{ display: 'grid', gap: '0.35rem' }}>
                        {liveLineup.map((slot, idx) => {
                          const isNow =
                            liveInProgressSession.liveSlotId === slot.slotId ||
                            (!liveInProgressSession.liveSlotId && idx === 0);
                          return (
                            <div
                              key={slot.slotId}
                              className={`centers-live-row${isNow ? ' centers-live-row-active' : ''}`}
                            >
                              <div>
                                <strong>
                                  {idx + 1}. {slot.bhajanTitle}
                                </strong>
                                {isNow && (
                                  <span
                                    className="badge badge-verified"
                                    style={{ marginLeft: '0.4rem' }}
                                  >
                                    Now Singing
                                  </span>
                                )}
                                <div className="field-hint" style={{ margin: 0 }}>
                                  {slot.singerLabel} ({slot.voice}
                                  {slot.pitchRaw
                                    ? ` · ${formatDualPitchLabel(slot.pitchRaw)}`
                                    : ''}
                                  )
                                  {slot.hasThirdSpeed ? ' · 3rd Speed' : ''}
                                </div>
                              </div>
                              <div style={{ display: 'flex', gap: '0.35rem' }}>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => launchSessionSlideshow(liveInProgressSession, idx)}
                                >
                                  Open Lyrics
                                </button>
                                {isSelectedCurator && !isNow && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-primary"
                                    disabled={busyAction}
                                    onClick={() => void handleSetLiveSlot(slot.slotId, true)}
                                  >
                                    Set Live
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Session Selector & Create Bar */}
              <div className="centers-session-bar">
                <div className="centers-session-pills">
                  {sessions.map((sess) => (
                    <button
                      key={sess.id}
                      type="button"
                      className={`btn btn-sm${sess.id === selectedSessionId ? ' btn-primary' : ''}`}
                      onClick={() => setSelectedSessionId(sess.id)}
                    >
                      {sess.status === 'in_progress' ? '● ' : ''}
                      {sess.title} ({sess.sessionDate})
                    </button>
                  ))}
                  {sessions.length === 0 && (
                    <span className="field-hint" style={{ margin: 0 }}>
                      No sessions scheduled yet for {selectedCenter.name}.
                    </span>
                  )}
                </div>
                {isSelectedCurator && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => setShowNewSession((v) => !v)}
                  >
                    {showNewSession ? 'Cancel' : '+ New Bhajan Session'}
                  </button>
                )}
              </div>

              {isSelectedCurator && showNewSession && (
                <form
                  className="centers-form-card"
                  onSubmit={(e) => void handleCreateSession(e)}
                >
                  <h3 style={{ margin: '0 0 0.55rem', fontSize: '1rem' }}>
                    Create Center Bhajan Session
                  </h3>
                  <div className="centers-form-grid">
                    <div className="form-field">
                      <label htmlFor="new-sess-title">Session Title</label>
                      <input
                        id="new-sess-title"
                        required
                        className="input-control"
                        value={newSessionTitle}
                        onChange={(e) => setNewSessionTitle(e.target.value)}
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="new-sess-date">Date</label>
                      <input
                        id="new-sess-date"
                        type="date"
                        required
                        className="input-control"
                        value={newSessionDate}
                        onChange={(e) => setNewSessionDate(e.target.value)}
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="new-sess-type">Session Format</label>
                      <select
                        id="new-sess-type"
                        className="input-control"
                        value={newSessionType}
                        onChange={(e) => {
                          const t = e.target.value as CenterSessionType;
                          setNewSessionType(t);
                          setNewSessionTargetCount(SESSION_TYPE_DEFAULT_COUNT[t]);
                        }}
                      >
                        <option value="regular">Regular Session (8–10 bhajans)</option>
                        <option value="short_set">Short Set (4–5 bhajans)</option>
                        <option value="festival">Festival Special</option>
                      </select>
                    </div>
                    <div className="form-field">
                      <label htmlFor="new-sess-target">Target Bhajans</label>
                      <input
                        id="new-sess-target"
                        type="number"
                        min={1}
                        max={50}
                        className="input-control"
                        value={newSessionTargetCount}
                        onChange={(e) => setNewSessionTargetCount(Number(e.target.value) || 8)}
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="new-sess-mix">Requested Sign-Up Guidance</label>
                      <select
                        id="new-sess-mix"
                        className="input-control"
                        value={newSessionMix}
                        onChange={(e) => setNewSessionMix(e.target.value as CenterRequestedMix)}
                      >
                        <option value="one_slow_one_fast">1 Slow/Medium + 1 Fast Bhajan</option>
                        <option value="any">Open Choice</option>
                      </select>
                    </div>
                    <div className="form-field">
                      <label htmlFor="new-sess-max-singer">Max Proposals per Singer</label>
                      <input
                        id="new-sess-max-singer"
                        type="number"
                        min={1}
                        max={10}
                        className="input-control"
                        value={newSessionMaxPerSinger}
                        onChange={(e) => setNewSessionMaxPerSinger(Number(e.target.value) || 2)}
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="new-sess-deity">Festival / Deity Focus (optional)</label>
                      <input
                        id="new-sess-deity"
                        className="input-control"
                        placeholder="e.g., Shiva, Devi, Rama Navami"
                        value={newSessionDeityFocus}
                        onChange={(e) => setNewSessionDeityFocus(e.target.value)}
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="new-sess-share">Default Link Sharing</label>
                      <select
                        id="new-sess-share"
                        className="input-control"
                        value={newSessionShareAccess}
                        onChange={(e) =>
                          setNewSessionShareAccess(e.target.value as CenterSessionShareAccess)
                        }
                      >
                        <option value="view">Shareable · View Only</option>
                        <option value="comment">Shareable · View & Comment</option>
                        <option value="off">Private (Off)</option>
                      </select>
                    </div>
                    <div className="form-field" style={{ gridColumn: '1 / -1' }}>
                      <label htmlFor="new-sess-guidelines">Session Guidelines (optional)</label>
                      <input
                        id="new-sess-guidelines"
                        className="input-control"
                        placeholder="e.g., Please submit 1 slow melody and 1 fast bhajan + your Shruti key"
                        value={newSessionGuidelines}
                        onChange={(e) => setNewSessionGuidelines(e.target.value)}
                      />
                    </div>
                    <div className="form-field" style={{ gridColumn: '1 / -1' }}>
                      <label htmlFor="new-sess-form-url">External Google Form URL (optional)</label>
                      <input
                        id="new-sess-form-url"
                        type="url"
                        className="input-control"
                        placeholder="https://docs.google.com/forms/..."
                        value={newSessionFormUrl}
                        onChange={(e) => setNewSessionFormUrl(e.target.value)}
                      />
                    </div>
                  </div>
                  <label className="centers-check-label">
                    <input
                      type="checkbox"
                      checked={newSessionPreventDupes}
                      onChange={(e) => setNewSessionPreventDupes(e.target.checked)}
                    />
                    <span>
                      Block duplicate bhajan proposals immediately (leave unchecked so multiple
                      singers can propose the same bhajan into the candidate pool)
                    </span>
                  </label>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.6rem' }}>
                    <button type="submit" className="btn btn-sm btn-primary" disabled={busyAction}>
                      Create Session
                    </button>
                  </div>
                </form>
              )}

              {activeSession && (
                <div className="centers-session-detail">
                  <div className="centers-session-top">
                    <div>
                      <h3 style={{ margin: '0 0 0.25rem', fontSize: '1.08rem' }}>
                        {activeSession.title} · {activeSession.sessionDate}
                      </h3>
                      <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                        <span className="badge badge-verified">
                          Status: {activeSession.status.replace('_', ' ')}
                        </span>
                        {activeSession.sessionType && (
                          <span className="badge">
                            {activeSession.sessionType === 'short_set'
                              ? 'Short Set (4–5)'
                              : activeSession.sessionType === 'festival'
                                ? 'Festival'
                                : 'Regular (8–10)'}
                            {activeSession.targetCount ? ` · Target ${activeSession.targetCount}` : ''}
                          </span>
                        )}
                        {activeSession.deityFocus && (
                          <span className="badge">Focus: {activeSession.deityFocus}</span>
                        )}
                        <span className="badge">
                          Max / Singer: {activeSession.maxSlotsPerSinger}
                        </span>
                      </div>
                      {activeSession.guidelines && (
                        <p className="field-hint" style={{ margin: '0.35rem 0 0' }}>
                          {activeSession.guidelines}
                        </p>
                      )}
                    </div>

                    <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                      {activeSession.publicGoogleFormUrl && (
                        <a
                          href={activeSession.publicGoogleFormUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-sm"
                        >
                          Google Form ↗
                        </a>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={selectedOrderedSlots.length === 0}
                        onClick={() => launchSessionSlideshow(activeSession, 0)}
                      >
                        Launch Live Projector ({selectedOrderedSlots.length}) ▶
                      </button>
                    </div>
                  </div>

                  {/* Curator Share Bar (any session state: empty, draft, open, finalized, in_progress) */}
                  {isSelectedCurator && (
                    <div className="centers-share-bar">
                      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: '0.9rem' }}>Share Session:</strong>
                        <select
                          aria-label="Session Share Mode"
                          className="input-control"
                          style={{ width: 'auto' }}
                          disabled={busyAction}
                          value={activeSession.shareAccess || 'off'}
                          onChange={(e) =>
                            void handleSetShareAccess(e.target.value as CenterSessionShareAccess)
                          }
                        >
                          <option value="off">Private (Off)</option>
                          <option value="view">View Only Link</option>
                          <option value="comment">View & Comment Link</option>
                        </select>
                        <span className="field-hint" style={{ margin: 0 }}>
                          Same-center Bhajan Team Admins automatically open in Edit Mode.
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        {activeSession.shareAccess &&
                          activeSession.shareAccess !== 'off' &&
                          activeSession.shareToken &&
                          typeof window !== 'undefined' && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                const url = buildSessionShareUrl(window.location.origin, {
                                  shareToken: activeSession.shareToken!,
                                });
                                void handleCopyOrShareText(
                                  `${selectedCenter.name} · ${activeSession.title}`,
                                  'Session Share Link',
                                  url,
                                );
                              }}
                            >
                              ↗ Share Link
                            </button>
                          )}
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() =>
                            void handleCopyOrShareText(
                              formatSessionLineupSummary(selectedCenter.name, activeSession),
                              'Lineup Summary Text',
                            )
                          }
                        >
                          Copy WhatsApp Summary
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Curator Controls Bar */}
                  {isSelectedCurator && (
                    <div className="centers-coord-bar">
                      <label className="centers-check-label" style={{ margin: 0 }}>
                        <input
                          type="checkbox"
                          disabled={busyAction}
                          checked={activeSession.preventDuplicateBhajan}
                          onChange={(e) =>
                            void handleSessionSettingsPatch({
                              preventDuplicateBhajan: e.target.checked,
                            })
                          }
                        />
                        <span>Block new duplicate bhajans</span>
                      </label>

                      <label className="centers-inline-field">
                        <span>Max / Singer:</span>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          className="input-control"
                          style={{ width: '64px' }}
                          value={activeSession.maxSlotsPerSinger}
                          onChange={(e) =>
                            void handleSessionSettingsPatch({
                              maxSlotsPerSinger: Number(e.target.value) || 2,
                            })
                          }
                        />
                      </label>

                      <label className="centers-inline-field">
                        <span>Status:</span>
                        <select
                          className="input-control"
                          style={{ width: 'auto' }}
                          value={activeSession.status}
                          onChange={(e) =>
                            void handleSessionSettingsPatch({
                              status: e.target.value as CenterSessionStatus,
                            })
                          }
                        >
                          <option value="open">Open for Sign-Ups</option>
                          <option value="locked">Finalized / Locked</option>
                          <option value="in_progress">● In Progress (Live Follow-Along)</option>
                          <option value="completed">Completed</option>
                          <option value="draft">Draft</option>
                        </select>
                      </label>

                      {activeSession.status !== 'in_progress' && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={busyAction}
                          onClick={() =>
                            void handleSessionSettingsPatch({ status: 'in_progress' })
                          }
                        >
                          ● Mark In Progress
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setShowManualForm((v) => !v)}
                      >
                        {showManualForm ? 'Cancel Manual Add' : '+ Add Manual / Guest Bhajan'}
                      </button>
                    </div>
                  )}

                  {/* Manual / Guest Bhajan Form for Bhajan Team */}
                  {isSelectedCurator && showManualForm && (
                    <form
                      className="centers-form-card"
                      onSubmit={(e) => void handleAddManualSlot(e)}
                    >
                      <div className="centers-header-row" style={{ marginBottom: '0.45rem' }}>
                        <h4 style={{ margin: 0, fontSize: '0.96rem' }}>
                          Add Manual / Guest Bhajan Directly to Selected Lineup
                        </h4>
                        <div className="centers-speed-chips">
                          <button
                            type="button"
                            className={`btn btn-sm${manualMode === 'catalog' ? ' btn-primary' : ''}`}
                            onClick={() => setManualMode('catalog')}
                          >
                            From Catalog
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm${manualMode === 'unlisted' ? ' btn-primary' : ''}`}
                            onClick={() => setManualMode('unlisted')}
                          >
                            Unlisted / Custom Bhajan
                          </button>
                        </div>
                      </div>

                      <div className="centers-form-grid">
                        {manualMode === 'catalog' ? (
                          <div className="form-field" style={{ gridColumn: '1 / -1' }}>
                            <label htmlFor="manual-bhajan-search">Search Catalog</label>
                            <input
                              id="manual-bhajan-search"
                              type="search"
                              className="input-control"
                              placeholder="Search catalog title, raga, deity…"
                              value={manualSearch}
                              onChange={(e) => setManualSearch(e.target.value)}
                            />
                            {!manualPicked ? (
                              <div className="centers-picker-list">
                                {manualBhajanSuggestions.map((entry) => (
                                  <button
                                    key={entry.id}
                                    type="button"
                                    className="centers-picker-item"
                                    onClick={() => {
                                      setManualPicked(entry);
                                      setManualPitch(
                                        manualVoice === 'gents'
                                          ? entry.gentsPitchRaw || ''
                                          : entry.ladiesPitchRaw || '',
                                      );
                                    }}
                                  >
                                    <strong>{entry.title}</strong>
                                    <span className="field-hint" style={{ margin: 0 }}>
                                      {[entry.deity, entry.tempo, entry.ragaName]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <div className="centers-picked-box">
                                <strong>{manualPicked.title}</strong>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => setManualPicked(null)}
                                >
                                  Change
                                </button>
                              </div>
                            )}
                          </div>
                        ) : (
                          <>
                            <div className="form-field">
                              <label htmlFor="manual-unlisted-title">Bhajan Title</label>
                              <input
                                id="manual-unlisted-title"
                                required
                                className="input-control"
                                value={manualTitle}
                                onChange={(e) => setManualTitle(e.target.value)}
                              />
                            </div>
                            <div className="form-field">
                              <label htmlFor="manual-unlisted-deity">Deity (optional)</label>
                              <input
                                id="manual-unlisted-deity"
                                className="input-control"
                                value={manualDeity}
                                onChange={(e) => setManualDeity(e.target.value)}
                              />
                            </div>
                            <div className="form-field">
                              <label htmlFor="manual-unlisted-tempo">Tempo</label>
                              <select
                                id="manual-unlisted-tempo"
                                className="input-control"
                                value={manualTempo}
                                onChange={(e) => setManualTempo(e.target.value)}
                              >
                                <option value="Slow">Slow</option>
                                <option value="Medium Slow">Medium Slow</option>
                                <option value="Medium">Medium</option>
                                <option value="Fast">Fast</option>
                                <option value="Very Fast">Very Fast</option>
                              </select>
                            </div>
                          </>
                        )}

                        <div className="form-field">
                          <label htmlFor="manual-singer">Singer Display Name</label>
                          <input
                            id="manual-singer"
                            required
                            className="input-control"
                            placeholder="e.g., Guest Devotee / Sister Meera"
                            value={manualSingerLabel}
                            onChange={(e) => setManualSingerLabel(e.target.value)}
                          />
                        </div>
                        <div className="form-field">
                          <label htmlFor="manual-voice">Voice</label>
                          <select
                            id="manual-voice"
                            className="input-control"
                            value={manualVoice}
                            onChange={(e) => setManualVoice(e.target.value as 'gents' | 'ladies')}
                          >
                            <option value="gents">Gents</option>
                            <option value="ladies">Ladies</option>
                          </select>
                        </div>
                        <div className="form-field">
                          <label htmlFor="manual-pitch">Dual Key / Shruti</label>
                          <select
                            id="manual-pitch"
                            className="input-control"
                            disabled={manualPitchUnsure}
                            value={manualPitch}
                            onChange={(e) => setManualPitch(e.target.value)}
                          >
                            <option value="">Select Shruti / Key…</option>
                            {CHROMATIC_PITCHES.map((p) => {
                              const val = `${p.pancham} / ${p.western}`;
                              return (
                                <option key={val} value={val}>
                                  {val}
                                </option>
                              );
                            })}
                          </select>
                        </div>
                        <div className="form-field">
                          <label htmlFor="manual-speed">Speed Category</label>
                          <select
                            id="manual-speed"
                            className="input-control"
                            value={manualSpeedKind}
                            onChange={(e) =>
                              setManualSpeedKind(e.target.value as CenterSpeedSlotKind)
                            }
                          >
                            <option value="slow_medium">Slow / Medium</option>
                            <option value="fast">Fast / Finale</option>
                            <option value="either">Any</option>
                          </select>
                        </div>
                        <div className="form-field" style={{ gridColumn: '1 / -1' }}>
                          <label htmlFor="manual-lyrics">
                            Custom / Variant Lyrics or 3rd Speed (optional)
                          </label>
                          <textarea
                            id="manual-lyrics"
                            rows={3}
                            className="input-control"
                            value={manualCustomLyrics}
                            onChange={(e) => setManualCustomLyrics(e.target.value)}
                          />
                        </div>
                        <div className="form-field" style={{ gridColumn: '1 / -1' }}>
                          <label htmlFor="manual-notes">Notes (optional)</label>
                          <input
                            id="manual-notes"
                            className="input-control"
                            value={manualNotes}
                            onChange={(e) => setManualNotes(e.target.value)}
                          />
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginTop: '0.35rem' }}>
                        <label className="centers-check-label" style={{ margin: 0 }}>
                          <input
                            type="checkbox"
                            checked={manualPitchUnsure}
                            onChange={(e) => setManualPitchUnsure(e.target.checked)}
                          />
                          <span>Key Unsure / TBD</span>
                        </label>
                        <label className="centers-check-label" style={{ margin: 0 }}>
                          <input
                            type="checkbox"
                            checked={manualHasThirdSpeed}
                            onChange={(e) => setManualHasThirdSpeed(e.target.checked)}
                          />
                          <span>Includes 3rd Speed Ending</span>
                        </label>
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.6rem' }}>
                        <button type="submit" className="btn btn-sm btn-primary" disabled={busyAction}>
                          Add to Selected Lineup
                        </button>
                      </div>
                    </form>
                  )}

                  {balanceSummary && (
                    <div className="centers-balance-strip">
                      <span className="badge badge-verified">
                        Selected: {balanceSummary.selectedCount}
                      </span>
                      <span className="badge">Proposed: {balanceSummary.proposedCount}</span>
                      <span className="badge">Alternates: {balanceSummary.alternateCount}</span>
                      <span className="badge">
                        Singers: {balanceSummary.uniqueSelectedSingers} (G:{' '}
                        {balanceSummary.gentsSelected} / L: {balanceSummary.ladiesSelected})
                      </span>
                      {balanceSummary.multiCandidateBhajanCount > 0 && (
                        <span className="badge badge-pending">
                          Multi-Singer Pools: {balanceSummary.multiCandidateBhajanCount}
                        </span>
                      )}
                      {Object.entries(balanceSummary.deityCounts)
                        .slice(0, 5)
                        .map(([deity, cnt]) => (
                          <span key={deity} className="badge">
                            {deity}: {cnt}
                          </span>
                        ))}
                    </div>
                  )}

                  {/* Devotional Flow Analysis Strip for Curators */}
                  {isSelectedCurator && flowAnalysis && selectedOrderedSlots.length > 0 && (
                    <div className="centers-flow-strip">
                      <div className="centers-header-row">
                        <strong style={{ fontSize: '0.94rem' }}>
                          Devotional Flow Check
                        </strong>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={busyAction || selectedOrderedSlots.length < 2}
                          onClick={() => void handleAutoArrangeOrder()}
                        >
                          Auto-Arrange Devotional Arc (Ganesh → Slow → Fast Finale)
                        </button>
                      </div>
                      <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                        {flowAnalysis.checks.map((c) => (
                          <span key={c} className="badge badge-verified">
                            ✓ {c}
                          </span>
                        ))}
                        {flowAnalysis.warnings.map((w) => (
                          <span key={w} className="badge badge-pending">
                            ⚠ {w}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Singer Guided Proposal Form */}
                  {activeSession.status === 'open' && (
                    <form
                      className="centers-form-card"
                      onSubmit={(e) => void handleClaimBhajan(e)}
                    >
                      <div className="centers-header-row" style={{ marginBottom: '0.45rem' }}>
                        <h4 style={{ margin: 0, fontSize: '0.96rem' }}>
                          Sign Up / Propose a Bhajan
                        </h4>
                        <span className="badge">
                          Your active proposals:{' '}
                          {user.uid ? countSingerQuotaSlots(activeSession, user.uid) : 0} /{' '}
                          {activeSession.maxSlotsPerSinger}
                          {activeSession.requestedMix === 'one_slow_one_fast'
                            ? ` (Slow/Med: ${mySignupSlowFastCounts.slow} · Fast: ${mySignupSlowFastCounts.fast})`
                            : ''}
                        </span>
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: '0.5rem',
                          marginBottom: '0.65rem',
                        }}
                      >
                        <div className="centers-speed-chips">
                          <button
                            type="button"
                            className={`btn btn-sm${signupSpeedKind === 'slow_medium' ? ' btn-primary' : ''}`}
                            onClick={() => setSignupSpeedKind('slow_medium')}
                          >
                            1. Slow / Medium Melody
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm${signupSpeedKind === 'fast' ? ' btn-primary' : ''}`}
                            onClick={() => setSignupSpeedKind('fast')}
                          >
                            2. Fast / Finale Bhajan
                          </button>
                        </div>
                        <div className="centers-speed-chips">
                          <button
                            type="button"
                            className={`btn btn-sm${signupMode === 'catalog' ? ' btn-primary' : ''}`}
                            onClick={() => setSignupMode('catalog')}
                          >
                            From bhaJamISai Catalog
                          </button>
                          <button
                            type="button"
                            className={`btn btn-sm${signupMode === 'unlisted' ? ' btn-primary' : ''}`}
                            onClick={() => setSignupMode('unlisted')}
                          >
                            Unlisted / Not in Catalog
                          </button>
                        </div>
                      </div>

                      <div className="centers-form-grid">
                        {signupMode === 'catalog' ? (
                          <div className="form-field" style={{ gridColumn: '1 / -1' }}>
                            <label htmlFor="center-bhajan-search">
                              Search Catalog Bhajan (phonetic search)
                            </label>
                            <input
                              id="center-bhajan-search"
                              type="search"
                              className="input-control"
                              placeholder="Search title, raga, deity, or opening line…"
                              value={signupSearch}
                              onChange={(e) => setSignupSearch(e.target.value)}
                            />
                            {!pickedBhajan ? (
                              <div className="centers-picker-list">
                                {bhajanSuggestions.map((entry) => (
                                  <button
                                    key={entry.id}
                                    type="button"
                                    className="centers-picker-item"
                                    onClick={() => {
                                      setPickedBhajan(entry);
                                      const raw =
                                        signupVoice === 'gents'
                                          ? entry.gentsPitchRaw || ''
                                          : entry.ladiesPitchRaw || '';
                                      setSignupPitch(raw ? formatDualPitchLabel(raw) || raw : '');
                                    }}
                                  >
                                    <strong>{entry.title}</strong>
                                    <span className="field-hint" style={{ margin: 0 }}>
                                      {[entry.deity, entry.tempo, entry.ragaName, entry.beat]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <div className="centers-picked-box">
                                <div>
                                  <strong>{pickedBhajan.title}</strong>{' '}
                                  <span className="badge">{pickedBhajan.deity || 'Bhajan'}</span>
                                  {pickedBhajan.tempo && (
                                    <span className="badge" style={{ marginLeft: '0.3rem' }}>
                                      {pickedBhajan.tempo}
                                    </span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => setPickedBhajan(null)}
                                >
                                  Change
                                </button>
                              </div>
                            )}
                          </div>
                        ) : (
                          <>
                            <div className="form-field">
                              <label htmlFor="center-unlisted-title">Bhajan Title (required)</label>
                              <input
                                id="center-unlisted-title"
                                required
                                className="input-control"
                                placeholder="Enter bhajan opening line / title"
                                value={unlistedTitle}
                                onChange={(e) => setUnlistedTitle(e.target.value)}
                              />
                            </div>
                            <div className="form-field">
                              <label htmlFor="center-unlisted-deity">Deity (optional)</label>
                              <input
                                id="center-unlisted-deity"
                                className="input-control"
                                placeholder="e.g., Sai, Ganesh, Devi, Shiva"
                                value={unlistedDeity}
                                onChange={(e) => setUnlistedDeity(e.target.value)}
                              />
                            </div>
                            <div className="form-field">
                              <label htmlFor="center-unlisted-tempo">Tempo</label>
                              <select
                                id="center-unlisted-tempo"
                                className="input-control"
                                value={unlistedTempo}
                                onChange={(e) => setUnlistedTempo(e.target.value)}
                              >
                                <option value="Slow">Slow</option>
                                <option value="Medium Slow">Medium Slow</option>
                                <option value="Medium">Medium</option>
                                <option value="Fast">Fast</option>
                                <option value="Very Fast">Very Fast</option>
                              </select>
                            </div>
                          </>
                        )}

                        <div className="form-field">
                          <label htmlFor="center-signup-voice">Lead Voice</label>
                          <select
                            id="center-signup-voice"
                            className="input-control"
                            value={signupVoice}
                            onChange={(e) => {
                              const nextVoice = e.target.value as 'gents' | 'ladies';
                              setSignupVoice(nextVoice);
                              if (pickedBhajan && !signupPitchUnsure) {
                                const raw =
                                  nextVoice === 'gents'
                                    ? pickedBhajan.gentsPitchRaw || ''
                                    : pickedBhajan.ladiesPitchRaw || '';
                                if (raw) setSignupPitch(formatDualPitchLabel(raw) || raw);
                              }
                            }}
                          >
                            <option value="gents">Gents</option>
                            <option value="ladies">Ladies</option>
                          </select>
                        </div>

                        <div className="form-field">
                          <label htmlFor="center-signup-pitch">Shruti / Key (Dual)</label>
                          <select
                            id="center-signup-pitch"
                            className="input-control"
                            disabled={signupPitchUnsure}
                            value={signupPitch}
                            onChange={(e) => setSignupPitch(e.target.value)}
                          >
                            <option value="">Choose your key…</option>
                            {CHROMATIC_PITCHES.map((p) => {
                              const label = `${p.pancham} / ${p.western}`;
                              return (
                                <option key={label} value={label}>
                                  {label}
                                </option>
                              );
                            })}
                          </select>
                        </div>

                        <div className="form-field">
                          <label htmlFor="center-signup-notes">Notes (optional)</label>
                          <input
                            id="center-signup-notes"
                            className="input-control"
                            placeholder="e.g., 2nd/3rd speed, starting cue"
                            value={signupNotes}
                            onChange={(e) => setSignupNotes(e.target.value)}
                          />
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginTop: '0.45rem' }}>
                        <label className="centers-check-label" style={{ margin: 0 }}>
                          <input
                            type="checkbox"
                            checked={signupPitchUnsure}
                            onChange={(e) => setSignupPitchUnsure(e.target.checked)}
                          />
                          <span>Unsure of my key — help coordinate with Bhajan Team</span>
                        </label>
                        <label className="centers-check-label" style={{ margin: 0 }}>
                          <input
                            type="checkbox"
                            checked={signupHasThirdSpeed}
                            onChange={(e) => setSignupHasThirdSpeed(e.target.checked)}
                          />
                          <span>New / 3rd speed variation</span>
                        </label>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setSignupShowLyricsBox((v) => !v)}
                        >
                          {signupShowLyricsBox ? 'Hide Lyrics Box' : '+ Add Variant / Full Lyrics'}
                        </button>
                      </div>

                      {(signupShowLyricsBox || signupMode === 'unlisted') && (
                        <div className="centers-form-grid" style={{ marginTop: '0.55rem' }}>
                          <div className="form-field" style={{ gridColumn: '1 / -1' }}>
                            <label htmlFor="center-signup-lyrics">
                              {signupMode === 'unlisted'
                                ? 'Bhajan Lyrics (recommended so Hall Projector displays lyrics!)'
                                : 'Variant / Extra Verses / 3rd Speed Lyrics (optional)'}
                            </label>
                            <textarea
                              id="center-signup-lyrics"
                              rows={4}
                              className="input-control"
                              placeholder="Paste line-by-line lyrics as sung at your center…"
                              value={signupCustomLyrics}
                              onChange={(e) => setSignupCustomLyrics(e.target.value)}
                            />
                          </div>
                          <div className="form-field">
                            <label htmlFor="center-signup-script">Script / Language</label>
                            <select
                              id="center-signup-script"
                              className="input-control"
                              value={signupCustomScript}
                              onChange={(e) => setSignupCustomScript(e.target.value)}
                            >
                              <option value="English">Roman / English</option>
                              <option value="Devanagari">Devanagari</option>
                              <option value="Telugu">Telugu</option>
                              <option value="Tamil">Tamil</option>
                              <option value="Other">Other</option>
                            </select>
                          </div>
                        </div>
                      )}

                      <div
                        style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.6rem' }}
                      >
                        <button
                          type="submit"
                          className="btn btn-sm btn-primary"
                          disabled={
                            busyAction ||
                            (signupMode === 'catalog' ? !pickedBhajan : !unlistedTitle.trim())
                          }
                        >
                          Submit Proposal
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Selected Slideshow Lineup */}
                  {selectedOrderedSlots.length > 0 && (
                    <div className="centers-lineup-card">
                      <div className="centers-header-row" style={{ marginBottom: '0.45rem' }}>
                        <h4 style={{ margin: 0, fontSize: '0.96rem' }}>
                          Selected Session Lineup ({selectedOrderedSlots.length})
                        </h4>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => launchSessionSlideshow(activeSession, 0)}
                        >
                          Launch Live Projector ▶
                        </button>
                      </div>
                      <ol className="centers-lineup-list">
                        {selectedOrderedSlots.map((slot, idx) => {
                          const isLiveSlot =
                            activeSession.status === 'in_progress' &&
                            activeSession.liveSlotId === slot.slotId;
                          return (
                            <li
                              key={slot.slotId}
                              className={`centers-lineup-row${isLiveSlot ? ' centers-live-row-active' : ''}`}
                            >
                              <div>
                                <strong>
                                  {idx + 1}. {slot.bhajanTitle}
                                </strong>
                                {isLiveSlot && (
                                  <span
                                    className="badge badge-verified"
                                    style={{ marginLeft: '0.4rem' }}
                                  >
                                    ● Now Singing
                                  </span>
                                )}
                                <span className="field-hint" style={{ marginLeft: '0.5rem' }}>
                                  Lead: {slot.singerLabel} ({slot.voice}
                                  {slot.pitchRaw
                                    ? `, ${formatDualPitchLabel(slot.pitchRaw)}`
                                    : slot.pitchUnsure
                                      ? ', Key TBD'
                                      : ''}
                                  ){slot.hasThirdSpeed ? ' · 3rd Speed' : ''}
                                </span>
                              </div>
                              {isSelectedCurator && (
                                <div style={{ display: 'flex', gap: '0.25rem', flexWrap: 'wrap' }}>
                                  {activeSession.status === 'in_progress' && !isLiveSlot && (
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-primary"
                                      disabled={busyAction}
                                      onClick={() => void handleSetLiveSlot(slot.slotId, true)}
                                    >
                                      Set Live
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    disabled={busyAction || idx === 0}
                                    onClick={() => void handleMoveFinalizedOrder(idx, idx - 1)}
                                  >
                                    ↑
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    disabled={busyAction || idx === selectedOrderedSlots.length - 1}
                                    onClick={() => void handleMoveFinalizedOrder(idx, idx + 1)}
                                  >
                                    ↓
                                  </button>
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                  )}

                  {/* Inline Edit Slot Panel */}
                  {editingSlotId && isSelectedCurator && (
                    <form
                      className="centers-form-card"
                      onSubmit={(e) => void handleSaveSlotEdit(e)}
                    >
                      <div className="centers-header-row" style={{ marginBottom: '0.45rem' }}>
                        <h4 style={{ margin: 0, fontSize: '0.96rem' }}>Edit Slot Details</h4>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setEditingSlotId(null)}
                        >
                          Cancel
                        </button>
                      </div>
                      <div className="centers-form-grid">
                        <div className="form-field">
                          <label htmlFor="edit-slot-title">Bhajan Title</label>
                          <input
                            id="edit-slot-title"
                            required
                            className="input-control"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                          />
                        </div>
                        <div className="form-field">
                          <label htmlFor="edit-slot-voice">Voice</label>
                          <select
                            id="edit-slot-voice"
                            className="input-control"
                            value={editVoice}
                            onChange={(e) => setEditVoice(e.target.value as 'gents' | 'ladies')}
                          >
                            <option value="gents">Gents</option>
                            <option value="ladies">Ladies</option>
                          </select>
                        </div>
                        <div className="form-field">
                          <label htmlFor="edit-slot-pitch">Key / Shruti</label>
                          <select
                            id="edit-slot-pitch"
                            className="input-control"
                            disabled={editPitchUnsure}
                            value={editPitch}
                            onChange={(e) => setEditPitch(e.target.value)}
                          >
                            <option value="">None / Select Key…</option>
                            {CHROMATIC_PITCHES.map((p) => {
                              const label = `${p.pancham} / ${p.western}`;
                              return (
                                <option key={label} value={label}>
                                  {label}
                                </option>
                              );
                            })}
                          </select>
                        </div>
                        <div className="form-field">
                          <label htmlFor="edit-slot-notes">Notes</label>
                          <input
                            id="edit-slot-notes"
                            className="input-control"
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                          />
                        </div>
                        <div className="form-field" style={{ gridColumn: '1 / -1' }}>
                          <label htmlFor="edit-slot-lyrics">Custom / Variant Lyrics</label>
                          <textarea
                            id="edit-slot-lyrics"
                            rows={3}
                            className="input-control"
                            value={editCustomLyrics}
                            onChange={(e) => setEditCustomLyrics(e.target.value)}
                          />
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
                        <label className="centers-check-label" style={{ margin: 0 }}>
                          <input
                            type="checkbox"
                            checked={editPitchUnsure}
                            onChange={(e) => setEditPitchUnsure(e.target.checked)}
                          />
                          <span>Key Unsure</span>
                        </label>
                        <label className="centers-check-label" style={{ margin: 0 }}>
                          <input
                            type="checkbox"
                            checked={editHasThirdSpeed}
                            onChange={(e) => setEditHasThirdSpeed(e.target.checked)}
                          />
                          <span>3rd Speed</span>
                        </label>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.55rem' }}>
                        <button type="submit" className="btn btn-sm btn-primary" disabled={busyAction}>
                          Save Slot Changes
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Candidate Pool & 1-on-1 Coordination */}
                  <div className="centers-pool-wrap">
                    <h4 style={{ margin: '0 0 0.5rem', fontSize: '0.96rem' }}>
                      Sign-Ups & Candidate Pool ({candidateGroups.length} bhajans)
                    </h4>
                    {candidateGroups.length === 0 ? (
                      <p className="field-hint">
                        No sign-ups yet. Members can propose bhajans above, or Bhajan Team can add
                        manual slots.
                      </p>
                    ) : (
                      <div className="centers-pool-grid">
                        {candidateGroups.map((group) => (
                          <article key={group.key} className="centers-pool-card">
                            <div className="centers-pool-head">
                              <div>
                                <strong>{group.bhajanTitle}</strong>
                                {group.deity && (
                                  <span className="badge" style={{ marginLeft: '0.4rem' }}>
                                    {group.deity}
                                  </span>
                                )}
                              </div>
                              {group.hasMultipleCandidates && (
                                <span className="badge badge-pending">
                                  {group.candidates.length} candidates
                                </span>
                              )}
                            </div>

                            <div className="centers-candidates-list">
                              {group.candidates.map((cand) => {
                                const isMine = Boolean(user.uid && cand.singerUid === user.uid);
                                const canSeeThread = isSelectedCurator || isMine;
                                const canPromoteCatalog =
                                  isSelectedCurator &&
                                  !cand.submittedToCatalogCorrectionId &&
                                  (cand.bhajanId === null ||
                                    Boolean(cand.customLyrics && cand.customLyrics.length > 0));
                                return (
                                  <div key={cand.slotId} className="centers-candidate-row">
                                    <div className="centers-candidate-info">
                                      <div>
                                        <strong>{cand.singerLabel}</strong>
                                        {cand.bhajanId === null && (
                                          <span className="badge" style={{ marginLeft: '0.35rem' }}>
                                            Unlisted
                                          </span>
                                        )}
                                        {cand.hasThirdSpeed && (
                                          <span className="badge" style={{ marginLeft: '0.35rem' }}>
                                            3rd Speed
                                          </span>
                                        )}
                                        {cand.submittedToCatalogCorrectionId && (
                                          <span
                                            className="badge badge-verified"
                                            style={{ marginLeft: '0.35rem' }}
                                          >
                                            Submitted to Catalog
                                          </span>
                                        )}
                                      </div>
                                      <span className="field-hint" style={{ margin: 0 }}>
                                        {cand.voice}
                                        {cand.pitchRaw
                                          ? ` · ${formatDualPitchLabel(cand.pitchRaw)}`
                                          : cand.pitchUnsure
                                            ? ' · Key Unsure'
                                            : ''}
                                        {cand.speedSlotKind === 'fast'
                                          ? ' · Fast'
                                          : cand.speedSlotKind === 'slow_medium'
                                            ? ' · Slow/Med'
                                            : ''}
                                        {cand.notes ? ` · ${cand.notes}` : ''}
                                      </span>
                                      {cand.proposedKeyByTeam && (
                                        <span
                                          className="field-hint"
                                          style={{ margin: '0.15rem 0 0', fontWeight: 600 }}
                                        >
                                          Bhajan Team suggested key:{' '}
                                          {formatDualPitchLabel(cand.proposedKeyByTeam)}
                                        </span>
                                      )}
                                    </div>

                                    <div className="centers-candidate-actions">
                                      <span
                                        className={`badge ${
                                          cand.slotStatus === 'selected'
                                            ? 'badge-verified'
                                            : cand.slotStatus === 'alternate'
                                              ? 'badge-pending'
                                              : ''
                                        }`}
                                      >
                                        {cand.slotStatus}
                                      </span>

                                      {canSeeThread && (
                                        <button
                                          type="button"
                                          className="btn btn-sm"
                                          onClick={() => void handleOpenSlotThread(cand)}
                                        >
                                          1-on-1 Coordinate
                                          {cand.lastThreadByRole === 'team' && isMine ? ' •' : ''}
                                        </button>
                                      )}

                                      {isMine && cand.proposedKeyByTeam && (
                                        <button
                                          type="button"
                                          className="btn btn-sm btn-primary"
                                          disabled={busyAction}
                                          onClick={() => void handleAcceptSuggestedKey(cand.slotId)}
                                        >
                                          Accept Key ({formatDualPitchLabel(cand.proposedKeyByTeam)})
                                        </button>
                                      )}

                                      {isSelectedCurator && (
                                        <>
                                          {cand.slotStatus !== 'selected' && (
                                            <button
                                              type="button"
                                              className="btn btn-sm btn-primary"
                                              disabled={busyAction}
                                              onClick={() =>
                                                void handleDecideSlot(cand.slotId, 'selected')
                                              }
                                            >
                                              Select Lead
                                            </button>
                                          )}
                                          {cand.slotStatus !== 'alternate' && (
                                            <button
                                              type="button"
                                              className="btn btn-sm"
                                              disabled={busyAction}
                                              onClick={() =>
                                                void handleDecideSlot(cand.slotId, 'alternate')
                                              }
                                            >
                                              Alternate
                                            </button>
                                          )}
                                          {cand.slotStatus !== 'proposed' && (
                                            <button
                                              type="button"
                                              className="btn btn-sm"
                                              disabled={busyAction}
                                              onClick={() =>
                                                void handleDecideSlot(cand.slotId, 'proposed')
                                              }
                                            >
                                              Pool
                                            </button>
                                          )}
                                          <button
                                            type="button"
                                            className="btn btn-sm"
                                            disabled={busyAction}
                                            onClick={() => beginEditSlot(cand)}
                                          >
                                            Edit
                                          </button>
                                          {canPromoteCatalog && (
                                            <button
                                              type="button"
                                              className="btn btn-sm"
                                              disabled={busyAction}
                                              onClick={() =>
                                                void handleSubmitSlotToCatalog(cand.slotId)
                                              }
                                            >
                                              Submit to bhaJamISai Catalog
                                            </button>
                                          )}
                                        </>
                                      )}

                                      {(isMine || isSelectedCurator) &&
                                        activeSession.status === 'open' && (
                                          <button
                                            type="button"
                                            className="btn btn-sm btn-danger"
                                            disabled={busyAction}
                                            onClick={() => void handleWithdrawSlot(cand.slotId)}
                                          >
                                            Withdraw
                                          </button>
                                        )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </article>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Members Tab */
            <div className="centers-workspace-body">
              {isSelectedCoordinator && (
                <>
                  <div className="centers-coord-bar">
                    <span className="field-hint" style={{ margin: 0 }}>
                      Coordinator Controls: Invite Bhajan Team Admins, approve devotees, or hand
                      over Coordinator role.
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busyAction}
                      onClick={() =>
                        void handleMemberMutation({ action: 'rotate_invite_code' })
                      }
                    >
                      Generate / Rotate Member Invite Code
                    </button>
                  </div>

                  {/* Invite Bhajan Team Admin Form */}
                  <form
                    className="centers-form-card"
                    onSubmit={(e) => void handleCreateTeamInvite(e)}
                  >
                    <h4 style={{ margin: '0 0 0.35rem', fontSize: '0.96rem' }}>
                      Invite Bhajan Team Admin
                    </h4>
                    <p className="field-hint" style={{ margin: '0 0 0.55rem' }}>
                      Enter the member’s Google/Email login address. They will see the invite in
                      their Center Inbox or can redeem the generated code/link offline.
                    </p>
                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <input
                        type="email"
                        required
                        className="input-control"
                        style={{ flex: '1 1 240px' }}
                        placeholder="member@example.com"
                        value={inviteTeamEmail}
                        onChange={(e) => setInviteTeamEmail(e.target.value)}
                      />
                      <button type="submit" className="btn btn-sm btn-primary" disabled={busyAction}>
                        + Invite Bhajan Team Admin
                      </button>
                    </div>
                    {centerTeamInvites.filter((i) => i.status === 'pending').length > 0 && (
                      <div style={{ marginTop: '0.65rem', display: 'grid', gap: '0.35rem' }}>
                        {centerTeamInvites
                          .filter((i) => i.status === 'pending')
                          .map((inv) => (
                            <div key={inv.id} className="centers-live-row">
                              <div>
                                <strong>{inv.targetEmailMasked || 'Pending Invite'}</strong>
                                <span className="field-hint" style={{ marginLeft: '0.45rem' }}>
                                  Pending acceptance
                                </span>
                              </div>
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={busyAction}
                                onClick={() => void handleRevokeTeamInvite(inv.id)}
                              >
                                Revoke
                              </button>
                            </div>
                          ))}
                      </div>
                    )}
                  </form>
                </>
              )}

              <div className="centers-candidates-list">
                {members.map((mem) => (
                  <div key={mem.uid} className="track-row">
                    <div className="track-row-main">
                      <div className="track-row-title">{mem.displayLabel}</div>
                      <div className="track-row-meta">
                        <span>{formatCenterRoleLabel(mem.role)}</span>
                        <span>· {mem.isLeadSinger ? 'Lead Singer' : 'Member'}</span>
                        {mem.preferredVoice ? <span>· {mem.preferredVoice}</span> : null}
                        {mem.status === 'pending' && (
                          <span className="badge badge-pending">Pending Approval</span>
                        )}
                      </div>
                    </div>

                    {isSelectedCoordinator && (
                      <div className="track-row-actions">
                        {mem.status === 'pending' ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              disabled={busyAction}
                              onClick={() =>
                                void handleMemberMutation({
                                  action: 'approve',
                                  targetUid: mem.uid,
                                })
                              }
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              disabled={busyAction}
                              onClick={() =>
                                void handleMemberMutation({
                                  action: 'reject',
                                  targetUid: mem.uid,
                                })
                              }
                            >
                              Reject
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={busyAction}
                              onClick={() =>
                                void handleMemberMutation({
                                  action: 'set_lead_singer',
                                  targetUid: mem.uid,
                                  isLeadSinger: !mem.isLeadSinger,
                                })
                              }
                            >
                              {mem.isLeadSinger ? 'Lead: On' : 'Lead: Off'}
                            </button>

                            {mem.role === 'bhajan_team' && mem.uid !== user.uid && (
                              <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                disabled={busyAction}
                                onClick={() =>
                                  void handleMemberMutation({
                                    action: 'remove_bhajan_team',
                                    targetUid: mem.uid,
                                  })
                                }
                              >
                                Remove from Bhajan Team
                              </button>
                            )}

                            {mem.role === 'member' && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={busyAction}
                                onClick={() =>
                                  void handleMemberMutation({
                                    action: 'set_role',
                                    targetUid: mem.uid,
                                    role: 'bhajan_team',
                                  })
                                }
                              >
                                Make Bhajan Team Admin
                              </button>
                            )}

                            {mem.uid !== user.uid && mem.role !== 'coordinator' && (
                              handoverConfirmUid === mem.uid ? (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-primary"
                                    disabled={busyAction}
                                    onClick={() =>
                                      void handleMemberMutation({
                                        action: 'handover_coordinator',
                                        targetUid: mem.uid,
                                        stepDownRole: 'bhajan_team',
                                      })
                                    }
                                  >
                                    Confirm Transfer Coordinator
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={() => setHandoverConfirmUid(null)}
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={busyAction}
                                  onClick={() => setHandoverConfirmUid(mem.uid)}
                                >
                                  Hand Over Coordinator Role
                                </button>
                              )
                            )}

                            {mem.uid !== user.uid && (
                              <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                disabled={busyAction}
                                onClick={() =>
                                  void handleMemberMutation({
                                    action: 'remove',
                                    targetUid: mem.uid,
                                  })
                                }
                              >
                                Remove
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Private 1-on-1 Slot Coordination Modal / Drawer */}
      {threadSlot && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="slot-thread-title"
          onClick={() => setThreadSlot(null)}
        >
          <div
            className="modal-card modal-card-wide"
            onClick={(e) => e.stopPropagation()}
            style={{ maxHeight: '85vh', overflowY: 'auto' }}
          >
            <div className="centers-header-row" style={{ marginBottom: '0.5rem' }}>
              <div>
                <h2 id="slot-thread-title" style={{ margin: 0, fontSize: '1.05rem' }}>
                  1-on-1 Coordination · {threadSlot.bhajanTitle}
                </h2>
                <p className="field-hint" style={{ margin: '0.15rem 0 0' }}>
                  Private between <strong>{threadSlot.singerLabel}</strong> & Bhajan Team
                  {threadSlot.pitchRaw
                    ? ` · Current key: ${formatDualPitchLabel(threadSlot.pitchRaw)}`
                    : threadSlot.pitchUnsure
                      ? ' · Key Unsure'
                      : ''}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setThreadSlot(null)}
              >
                Close
              </button>
            </div>

            {threadLoading ? (
              <p className="field-hint">Loading private messages…</p>
            ) : (
              <div className="centers-thread-list">
                {(!slotThread || slotThread.messages.length === 0) ? (
                  <p className="field-hint" style={{ margin: '0.4rem 0' }}>
                    No messages yet. Coordinate key/shruti or bhajan choice privately here.
                  </p>
                ) : (
                  slotThread.messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`centers-thread-msg${
                        msg.senderRole !== 'singer' ? ' centers-thread-msg-team' : ''
                      }`}
                    >
                      <div style={{ fontSize: '0.82rem', fontWeight: 700 }}>
                        {msg.senderLabel}{' '}
                        <span className="field-hint" style={{ fontWeight: 400 }}>
                          ({msg.senderRole === 'singer' ? 'Singer' : 'Bhajan Team'})
                        </span>
                      </div>
                      <div style={{ marginTop: '0.2rem', fontSize: '0.92rem' }}>{msg.body}</div>
                      {msg.suggestedPitchRaw && (
                        <div className="field-hint" style={{ marginTop: '0.2rem', fontWeight: 600 }}>
                          Suggested Key: {formatDualPitchLabel(msg.suggestedPitchRaw)}
                        </div>
                      )}
                      {msg.suggestedBhajanTitle && (
                        <div className="field-hint" style={{ marginTop: '0.1rem', fontWeight: 600 }}>
                          Suggested Bhajan: {msg.suggestedBhajanTitle}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}

            <form
              onSubmit={(e) => void handleSendThreadMessage(e)}
              style={{
                marginTop: '0.75rem',
                paddingTop: '0.75rem',
                borderTop: '1px solid var(--border)',
                display: 'grid',
                gap: '0.55rem',
              }}
            >
              {isSelectedCurator && (
                <div className="centers-form-grid">
                  <div className="form-field">
                    <label htmlFor="thread-suggested-pitch">Suggest Key (optional)</label>
                    <select
                      id="thread-suggested-pitch"
                      className="input-control"
                      value={threadSuggestedPitch}
                      onChange={(e) => setThreadSuggestedPitch(e.target.value)}
                    >
                      <option value="">No key suggestion</option>
                      {CHROMATIC_PITCHES.map((p) => {
                        const label = `${p.pancham} / ${p.western}`;
                        return (
                          <option key={label} value={label}>
                            {label}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                  <div className="form-field">
                    <label htmlFor="thread-suggested-bhajan">Suggest Alt Bhajan (optional)</label>
                    <input
                      id="thread-suggested-bhajan"
                      className="input-control"
                      placeholder="Optional alternate bhajan title"
                      value={threadSuggestedTitle}
                      onChange={(e) => setThreadSuggestedTitle(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="thread-coord-status">Coordination Status</label>
                    <select
                      id="thread-coord-status"
                      className="input-control"
                      value={threadCoordStatus}
                      onChange={(e) =>
                        setThreadCoordStatus(
                          (e.target.value as CenterSlotCoordinationStatus) || '',
                        )
                      }
                    >
                      <option value="">Keep current</option>
                      <option value="needs_key">Needs Key Coordination</option>
                      <option value="change_requested">Change Requested</option>
                      <option value="confirmed">Confirmed</option>
                    </select>
                  </div>
                </div>
              )}

              <div className="form-field">
                <label htmlFor="thread-msg-body">Private Message</label>
                <textarea
                  id="thread-msg-body"
                  required
                  rows={2}
                  className="input-control"
                  placeholder="Write a message about key, tempo, or lyrics…"
                  value={threadMsgBody}
                  onChange={(e) => setThreadMsgBody(e.target.value)}
                />
              </div>

              {isSelectedCurator && (
                <label className="centers-check-label" style={{ margin: 0 }}>
                  <input
                    type="checkbox"
                    checked={threadSendEmail}
                    onChange={(e) => setThreadSendEmail(e.target.checked)}
                  />
                  <span>Also send email ping to singer (address kept private on server)</span>
                </label>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                {threadSlot.proposedKeyByTeam && threadSlot.singerUid === user.uid && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busyAction}
                    onClick={() => void handleAcceptSuggestedKey(threadSlot.slotId)}
                  >
                    Accept Suggested Key ({formatDualPitchLabel(threadSlot.proposedKeyByTeam)})
                  </button>
                )}
                <button
                  type="submit"
                  className="btn btn-sm btn-primary"
                  disabled={busyAction || !threadMsgBody.trim()}
                >
                  Send Message
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
