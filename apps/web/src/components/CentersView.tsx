'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  computeSessionBalanceSummary,
  countSingerQuotaSlots,
  DEFAULT_MAX_SLOTS_PER_SINGER,
  groupCandidatePoolByBhajan,
  projectSelectedSessionSlotsToSlideshowItems,
  reorderSetlistItems,
  searchBhajanIndexEntries,
  type BhajanIndexEntry,
  type CenterJoinMode,
  type CenterMemberDoc,
  type CenterSessionDoc,
  type CenterSessionStatus,
  type SetlistItem,
  type UserPitchVoicePreference,
} from '@bhajami/shared';
import {
  createCenterApi,
  createCenterSessionApi,
  fetchCenterMembersApi,
  fetchCentersList,
  fetchCenterSessionDetailApi,
  fetchCenterSessionsApi,
  joinOrLeaveCenterApi,
  mutateCenterMemberApi,
  patchCenterSessionApi,
  signupCenterSessionApi,
  type CenterSummary,
} from '@/lib/centers-client';
import { isSessionUserAdmin, type SessionUser } from './AuthDialog';

interface CentersViewProps {
  user: SessionUser | null;
  cloudMode: boolean;
  catalogEntries: readonly BhajanIndexEntry[];
  preferredVoice?: UserPitchVoicePreference;
  onRequestAuth: () => void;
  onOpenSlideshow: (deckTitle: string, items: SetlistItem[], initialIndex?: number) => void;
}

export function CentersView({
  user,
  cloudMode,
  catalogEntries,
  preferredVoice = 'both',
  onRequestAuth,
  onOpenSlideshow,
}: CentersViewProps) {
  const isAdmin = isSessionUserAdmin(user, cloudMode);

  const [centers, setCenters] = useState<CenterSummary[]>([]);
  const [selectedCenterId, setSelectedCenterId] = useState<string>('');
  const [centerSubTab, setCenterSubTab] = useState<'sessions' | 'members'>('sessions');
  const [sessions, setSessions] = useState<CenterSessionDoc[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const [activeSession, setActiveSession] = useState<CenterSessionDoc | null>(null);
  const [members, setMembers] = useState<CenterMemberDoc[]>([]);

  const [loadingCenters, setLoadingCenters] = useState(false);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [revealedCodeBanner, setRevealedCodeBanner] = useState<{
    centerName: string;
    code: string;
  } | null>(null);

  // Join & Admin Create forms
  const [inviteInputs, setInviteInputs] = useState<Record<string, string>>({});
  const [showCreateCenter, setShowCreateCenter] = useState(false);
  const [newCenterName, setNewCenterName] = useState('');
  const [newCenterCity, setNewCenterCity] = useState('');
  const [newCenterRegion, setNewCenterRegion] = useState('');
  const [newCenterJoinMode, setNewCenterJoinMode] = useState<CenterJoinMode>('invite_code');

  // Coordinator New Session form
  const [showNewSession, setShowNewSession] = useState(false);
  const [newSessionTitle, setNewSessionTitle] = useState('Thursday Evening Bhajans');
  const [newSessionDate, setNewSessionDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [newSessionMaxPerSinger, setNewSessionMaxPerSinger] = useState(
    DEFAULT_MAX_SLOTS_PER_SINGER,
  );
  const [newSessionPreventDupes, setNewSessionPreventDupes] = useState(false);
  const [newSessionFormUrl, setNewSessionFormUrl] = useState('');

  // Bhajan Sign-Up picker state
  const [signupSearch, setSignupSearch] = useState('');
  const [pickedBhajan, setPickedBhajan] = useState<BhajanIndexEntry | null>(null);
  const [signupVoice, setSignupVoice] = useState<'gents' | 'ladies'>(
    preferredVoice === 'ladies' ? 'ladies' : 'gents',
  );
  const [signupPitch, setSignupPitch] = useState('');
  const [signupNotes, setSignupNotes] = useState('');

  useEffect(() => {
    if (preferredVoice === 'gents' || preferredVoice === 'ladies') {
      setSignupVoice(preferredVoice);
    }
  }, [preferredVoice]);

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
  }, [isAdmin, user]);

  useEffect(() => {
    void loadCenters();
  }, [loadCenters]);

  const selectedCenter = useMemo(
    () => centers.find((c) => c.id === selectedCenterId) ?? null,
    [centers, selectedCenterId],
  );

  const isSelectedCoordinator = Boolean(
    selectedCenter &&
      user &&
      (isAdmin ||
        (user.uid ? selectedCenter.coordinatorUids.includes(user.uid) : false) ||
        selectedCenter.myMembership?.role === 'coordinator'),
  );

  const canAccessSelectedWorkspace = Boolean(
    selectedCenter && (isAdmin || selectedCenter.myMembership?.status === 'active'),
  );

  const loadCenterWorkspace = useCallback(async () => {
    if (!user || !selectedCenterId || !canAccessSelectedWorkspace) {
      setSessions([]);
      setMembers([]);
      setActiveSession(null);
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
        const firstOpen = sessData.sessions.find((s) => s.status === 'open');
        return firstOpen?.id ?? sessData.sessions[0]?.id ?? '';
      });
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Unable to load center sessions.',
      );
    } finally {
      setLoadingWorkspace(false);
    }
  }, [canAccessSelectedWorkspace, selectedCenterId, user]);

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
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Unable to load session details.',
      );
    }
  }, [canAccessSelectedWorkspace, selectedCenterId, selectedSessionId, user]);

  useEffect(() => {
    void loadSessionDetail();
  }, [loadSessionDetail]);

  const bhajanSuggestions = useMemo(() => {
    const q = signupSearch.trim();
    if (!q) return catalogEntries.slice(0, 6);
    return searchBhajanIndexEntries(catalogEntries, q, { limit: 8 }).results.map((m) => m.entry);
  }, [catalogEntries, signupSearch]);

  const candidateGroups = useMemo(
    () => (activeSession ? groupCandidatePoolByBhajan(activeSession.slots) : []),
    [activeSession],
  );

  const balanceSummary = useMemo(
    () => (activeSession ? computeSessionBalanceSummary(activeSession) : null),
    [activeSession],
  );

  const selectedOrderedSlots = useMemo(() => {
    if (!activeSession) return [];
    const slotMap = new Map(activeSession.slots.map((s) => [s.slotId, s]));
    const ordered = activeSession.finalizedOrder
      .map((id) => slotMap.get(id))
      .filter((s): s is NonNullable<typeof s> => Boolean(s && s.slotStatus === 'selected'));
    return ordered;
  }, [activeSession]);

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
        maxSlotsPerSinger: newSessionMaxPerSinger,
        preventDuplicateBhajan: newSessionPreventDupes,
        publicGoogleFormUrl: newSessionFormUrl.trim() || null,
        status: 'open',
      });
      setShowNewSession(false);
      setNewSessionFormUrl('');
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
    if (!selectedCenterId || !activeSession || !pickedBhajan) return;
    setBusyAction(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await signupCenterSessionApi(selectedCenterId, activeSession.id, {
        action: 'claim',
        bhajanId: pickedBhajan.id,
        bhajanTitle: pickedBhajan.title,
        deity: pickedBhajan.deity,
        voice: signupVoice,
        pitchRaw: signupPitch.trim() || undefined,
        notes: signupNotes.trim() || undefined,
      });
      setActiveSession(res.session);
      setPickedBhajan(null);
      setSignupSearch('');
      setSignupPitch('');
      setSignupNotes('');
      setStatusBanner(`Proposed "${pickedBhajan.title}" for coordinator review.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to claim slot.');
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

  const handleMoveFinalizedOrder = async (fromIdx: number, toIdx: number) => {
    if (!activeSession) return;
    const items = activeSession.finalizedOrder.map((id) => ({ bhajanId: id }));
    const moved = reorderSetlistItems(items, fromIdx, toIdx).map((i) => i.bhajanId);
    await handleSessionSettingsPatch({ finalizedOrder: moved });
  };

  const handleMemberMutation = async (
    payload:
      | { action: 'approve'; targetUid: string }
      | { action: 'reject'; targetUid: string }
      | { action: 'remove'; targetUid: string }
      | { action: 'set_role'; targetUid: string; role: 'member' | 'coordinator' }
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
      await Promise.all([loadCenters(), loadCenterWorkspace()]);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to update member.');
    } finally {
      setBusyAction(false);
    }
  };

  if (!user) {
    return (
      <section className="home-hero-card" aria-label="Sai Centers Sign-In Required">
        <div className="centers-empty-box">
          <h1 style={{ margin: '0 0 0.35rem', fontSize: '1.3rem' }}>
            Sai Centers & Bhajan Sign-Ups
          </h1>
          <p className="field-hint" style={{ maxWidth: '58ch', margin: '0 auto 1rem' }}>
            Join your local Sathya Sai Center to propose bhajans into coordinator-curated session
            candidate pools and project the finalized lineup with 1-click Slideshow.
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
      {revealedCodeBanner && (
        <div className="centers-code-banner" role="status">
          <div>
            <strong>One-Time Invite Code for {revealedCodeBanner.centerName}:</strong>{' '}
            <code className="centers-invite-code">{revealedCodeBanner.code}</code>
            <span className="field-hint" style={{ display: 'block', margin: '0.2rem 0 0' }}>
              Copy and share safely with your center members — only its hashed verifier is saved.
            </span>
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

      {/* Center Directory */}
      <section className="home-hero-card" aria-label="Sai Centers Directory">
        <div className="centers-header-row">
          <div>
            <h1 style={{ margin: '0 0 0.2rem', fontSize: '1.25rem' }}>Sai Centers</h1>
            <p className="field-hint" style={{ margin: 0 }}>
              Studio Admin registers centers; designated Center Coordinators manage sessions &
              lead selection.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={loadingCenters}
              onClick={() => void loadCenters()}
            >
              {loadingCenters ? 'Refreshing…' : '↻ Refresh'}
            </button>
            {isAdmin && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => setShowCreateCenter((v) => !v)}
              >
                {showCreateCenter ? 'Cancel' : '+ Register Sai Center'}
              </button>
            )}
          </div>
        </div>

        {isAdmin && showCreateCenter && (
          <form className="centers-form-card" onSubmit={(e) => void handleCreateCenter(e)}>
            <h2 style={{ margin: '0 0 0.55rem', fontSize: '1rem' }}>Register New Sai Center</h2>
            <div className="centers-form-grid">
              <div className="form-field">
                <label htmlFor="new-center-name">Center Name</label>
                <input
                  id="new-center-name"
                  required
                  minLength={2}
                  maxLength={120}
                  className="input-control"
                  placeholder="e.g., Sathya Sai Center of Austin"
                  value={newCenterName}
                  onChange={(e) => setNewCenterName(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="new-center-city">City</label>
                <input
                  id="new-center-city"
                  required
                  minLength={2}
                  maxLength={80}
                  className="input-control"
                  placeholder="Austin"
                  value={newCenterCity}
                  onChange={(e) => setNewCenterCity(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="new-center-region">State / Region (optional)</label>
                <input
                  id="new-center-region"
                  maxLength={80}
                  className="input-control"
                  placeholder="TX"
                  value={newCenterRegion}
                  onChange={(e) => setNewCenterRegion(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="new-center-join-mode">Join Mode</label>
                <select
                  id="new-center-join-mode"
                  className="input-control"
                  value={newCenterJoinMode}
                  onChange={(e) => setNewCenterJoinMode(e.target.value as CenterJoinMode)}
                >
                  <option value="invite_code">Invite Code (Instant Join)</option>
                  <option value="coordinator_approval">Coordinator Approval Queue</option>
                </select>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.65rem' }}>
              <button type="submit" className="btn btn-sm btn-primary" disabled={busyAction}>
                Create Center & Generate Invite Code
              </button>
            </div>
          </form>
        )}

        {centers.length === 0 ? (
          <p className="field-hint" style={{ marginTop: '0.85rem' }}>
            {loadingCenters
              ? 'Loading Sai Centers…'
              : 'No Sai Centers have been registered yet.'}
          </p>
        ) : (
          <div className="centers-directory-grid">
            {centers.map((center) => {
              const myStatus = center.myMembership?.status;
              const isSelected = center.id === selectedCenterId;
              const isCoord =
                isAdmin ||
                (user.uid ? center.coordinatorUids.includes(user.uid) : false) ||
                center.myMembership?.role === 'coordinator';
              const canOpen = isAdmin || myStatus === 'active';

              return (
                <article
                  key={center.id}
                  className={`centers-dir-card${isSelected ? ' centers-dir-card-active' : ''}`}
                >
                  <div className="centers-dir-top">
                    <div>
                      <h2 className="centers-dir-name">{center.name}</h2>
                      <div className="centers-dir-meta">
                        {center.city}
                        {center.region ? `, ${center.region}` : ''} · {center.memberCount} members
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
                      {isCoord && <span className="badge badge-verified">Coordinator</span>}
                      {!isCoord && myStatus === 'active' && (
                        <span className="badge badge-verified">Member</span>
                      )}
                      {myStatus === 'pending' && (
                        <span className="badge badge-pending">Pending</span>
                      )}
                    </div>
                  </div>

                  <div className="centers-dir-actions">
                    {canOpen ? (
                      <button
                        type="button"
                        className={`btn btn-sm${isSelected ? ' btn-primary' : ''}`}
                        onClick={() => setSelectedCenterId(center.id)}
                      >
                        {isSelected ? 'Viewing Workspace' : 'Open Workspace'}
                      </button>
                    ) : myStatus === 'pending' ? (
                      <span className="field-hint" style={{ margin: 0 }}>
                        Awaiting Coordinator Approval
                      </span>
                    ) : (
                      <div className="centers-join-inline">
                        <input
                          type="text"
                          className="input-control centers-invite-input"
                          placeholder={
                            center.joinMode === 'invite_code'
                              ? 'Enter invite code'
                              : 'Invite code (optional)'
                          }
                          value={inviteInputs[center.id] ?? ''}
                          onChange={(e) =>
                            setInviteInputs((prev) => ({
                              ...prev,
                              [center.id]: e.target.value.toUpperCase(),
                            }))
                          }
                        />
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={
                            busyAction ||
                            (center.joinMode === 'invite_code' &&
                              !(inviteInputs[center.id] || '').trim())
                          }
                          onClick={() => void handleJoinCenter(center)}
                        >
                          {center.joinMode === 'invite_code' ? 'Join' : 'Request Join'}
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Active Center Workspace */}
      {selectedCenter && canAccessSelectedWorkspace && (
        <section className="home-hero-card" aria-label={`${selectedCenter.name} Workspace`}>
          <div className="centers-header-row">
            <div>
              <h2 style={{ margin: '0 0 0.2rem', fontSize: '1.15rem' }}>{selectedCenter.name}</h2>
              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <span className="badge">
                  Join Mode:{' '}
                  {selectedCenter.joinMode === 'invite_code'
                    ? 'Invite Code'
                    : 'Coordinator Approval'}
                </span>
                {selectedCenter.myMembership && (
                  <span className="badge badge-verified">
                    Your Label: {selectedCenter.myMembership.displayLabel}
                  </span>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`btn btn-sm${centerSubTab === 'sessions' ? ' btn-primary' : ''}`}
                onClick={() => setCenterSubTab('sessions')}
              >
                Sessions ({sessions.length})
              </button>
              <button
                type="button"
                className={`btn btn-sm${centerSubTab === 'members' ? ' btn-primary' : ''}`}
                onClick={() => setCenterSubTab('members')}
              >
                Members ({members.length})
              </button>
              {selectedCenter.myMembership?.status === 'active' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busyAction}
                  onClick={() => void handleLeaveCenter(selectedCenter.id)}
                >
                  Leave Center
                </button>
              )}
            </div>
          </div>

          {loadingWorkspace ? (
            <p className="field-hint" style={{ marginTop: '0.8rem' }}>
              Loading center sessions and members…
            </p>
          ) : centerSubTab === 'sessions' ? (
            <div className="centers-workspace-body">
              <div className="centers-session-bar">
                <div className="centers-session-pills">
                  {sessions.map((sess) => (
                    <button
                      key={sess.id}
                      type="button"
                      className={`btn btn-sm${sess.id === selectedSessionId ? ' btn-primary' : ''}`}
                      onClick={() => setSelectedSessionId(sess.id)}
                    >
                      {sess.sessionDate} · {sess.title} ({sess.status})
                    </button>
                  ))}
                  {sessions.length === 0 && (
                    <span className="field-hint" style={{ margin: 0 }}>
                      No sessions created yet.
                    </span>
                  )}
                </div>

                {isSelectedCoordinator && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => setShowNewSession((v) => !v)}
                  >
                    {showNewSession ? 'Cancel' : '+ New Session'}
                  </button>
                )}
              </div>

              {isSelectedCoordinator && showNewSession && (
                <form className="centers-form-card" onSubmit={(e) => void handleCreateSession(e)}>
                  <h3 style={{ margin: '0 0 0.5rem', fontSize: '0.96rem' }}>
                    Create Bhajan Session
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
                      <label htmlFor="new-sess-form-url">Public Google Form URL (optional)</label>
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
                      Prevent duplicate bhajan proposals immediately (unchecked by default so
                      multiple singers can propose the same bhajan into the candidate pool)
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
                          Status: {activeSession.status}
                        </span>
                        <span className="badge">
                          Max / Singer: {activeSession.maxSlotsPerSinger}
                        </span>
                        <span className="badge">
                          {activeSession.preventDuplicateBhajan
                            ? 'Duplicate Bhajans Blocked (New Claims)'
                            : 'Multi-Singer Candidate Pool Open'}
                        </span>
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                      {activeSession.publicGoogleFormUrl && (
                        <a
                          href={activeSession.publicGoogleFormUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-sm"
                        >
                          Open Google Form ↗
                        </a>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={selectedOrderedSlots.length === 0}
                        onClick={() =>
                          onOpenSlideshow(
                            `${selectedCenter.name} · ${activeSession.title}`,
                            projectSelectedSessionSlotsToSlideshowItems(activeSession),
                            0,
                          )
                        }
                      >
                        Open Session in Slideshow ({selectedOrderedSlots.length})
                      </button>
                    </div>
                  </div>

                  {/* Coordinator Live Controls & Balance Strip */}
                  {isSelectedCoordinator && (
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
                        <span>Prevent new duplicate bhajan proposals</span>
                      </label>

                      <label className="centers-inline-field">
                        <span>Max / Singer:</span>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          className="input-control"
                          style={{ width: '68px' }}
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
                          <option value="open">Open</option>
                          <option value="locked">Locked</option>
                          <option value="completed">Completed</option>
                          <option value="draft">Draft</option>
                        </select>
                      </label>
                    </div>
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

                  {/* Singer Proposal Form */}
                  {activeSession.status === 'open' && (
                    <form
                      className="centers-form-card"
                      onSubmit={(e) => void handleClaimBhajan(e)}
                    >
                      <div className="centers-header-row" style={{ marginBottom: '0.45rem' }}>
                        <h4 style={{ margin: 0, fontSize: '0.96rem' }}>
                          Propose a Bhajan for This Session
                        </h4>
                        <span className="badge">
                          Your active proposals:{' '}
                          {user.uid ? countSingerQuotaSlots(activeSession, user.uid) : 0} /{' '}
                          {activeSession.maxSlotsPerSinger}
                        </span>
                      </div>

                      <div className="centers-form-grid">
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
                                    setSignupPitch(
                                      signupVoice === 'gents'
                                        ? entry.gentsPitchRaw || ''
                                        : entry.ladiesPitchRaw || '',
                                    );
                                  }}
                                >
                                  <strong>{entry.title}</strong>
                                  <span className="field-hint" style={{ margin: 0 }}>
                                    {[entry.deity, entry.ragaName, entry.beat]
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

                        <div className="form-field">
                          <label htmlFor="center-signup-voice">Lead Voice</label>
                          <select
                            id="center-signup-voice"
                            className="input-control"
                            value={signupVoice}
                            onChange={(e) => {
                              const nextVoice = e.target.value as 'gents' | 'ladies';
                              setSignupVoice(nextVoice);
                              if (pickedBhajan) {
                                setSignupPitch(
                                  nextVoice === 'gents'
                                    ? pickedBhajan.gentsPitchRaw || signupPitch
                                    : pickedBhajan.ladiesPitchRaw || signupPitch,
                                );
                              }
                            }}
                          >
                            <option value="gents">Gents</option>
                            <option value="ladies">Ladies</option>
                          </select>
                        </div>

                        <div className="form-field">
                          <label htmlFor="center-signup-pitch">Shruti / Pitch (optional)</label>
                          <input
                            id="center-signup-pitch"
                            className="input-control"
                            placeholder="e.g., 2.5 / D# / 5.5"
                            value={signupPitch}
                            onChange={(e) => setSignupPitch(e.target.value)}
                          />
                        </div>

                        <div className="form-field">
                          <label htmlFor="center-signup-notes">Notes (optional)</label>
                          <input
                            id="center-signup-notes"
                            className="input-control"
                            placeholder="e.g., 2nd speed ending"
                            value={signupNotes}
                            onChange={(e) => setSignupNotes(e.target.value)}
                          />
                        </div>
                      </div>

                      <div
                        style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.6rem' }}
                      >
                        <button
                          type="submit"
                          className="btn btn-sm btn-primary"
                          disabled={busyAction || !pickedBhajan}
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
                          Finalized Slideshow Order ({selectedOrderedSlots.length})
                        </h4>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() =>
                            onOpenSlideshow(
                              `${selectedCenter.name} · ${activeSession.title}`,
                              projectSelectedSessionSlotsToSlideshowItems(activeSession),
                              0,
                            )
                          }
                        >
                          Launch Slideshow ▶
                        </button>
                      </div>
                      <ol className="centers-lineup-list">
                        {selectedOrderedSlots.map((slot, idx) => (
                          <li key={slot.slotId} className="centers-lineup-row">
                            <div>
                              <strong>
                                {idx + 1}. {slot.bhajanTitle}
                              </strong>
                              <span className="field-hint" style={{ marginLeft: '0.5rem' }}>
                                Lead: {slot.singerLabel} ({slot.voice}
                                {slot.pitchRaw ? `, Pitch ${slot.pitchRaw}` : ''})
                              </span>
                            </div>
                            {isSelectedCoordinator && (
                              <div style={{ display: 'flex', gap: '0.25rem' }}>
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
                        ))}
                      </ol>
                    </div>
                  )}

                  {/* Candidate Pool */}
                  <div className="centers-pool-wrap">
                    <h4 style={{ margin: '0 0 0.5rem', fontSize: '0.96rem' }}>
                      Candidate Pool ({candidateGroups.length} bhajans)
                    </h4>
                    {candidateGroups.length === 0 ? (
                      <p className="field-hint">
                        No proposals yet. Singers can propose bhajans above.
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
                                return (
                                  <div key={cand.slotId} className="centers-candidate-row">
                                    <div className="centers-candidate-info">
                                      <strong>{cand.singerLabel}</strong>
                                      <span className="field-hint" style={{ margin: 0 }}>
                                        {cand.voice === 'gents' ? 'Gents' : 'Ladies'}
                                        {cand.pitchRaw ? ` · Pitch ${cand.pitchRaw}` : ''}
                                        {cand.notes ? ` · ${cand.notes}` : ''}
                                      </span>
                                    </div>
                                    <div className="centers-candidate-actions">
                                      <span
                                        className={`badge${
                                          cand.slotStatus === 'selected'
                                            ? ' badge-verified'
                                            : cand.slotStatus === 'alternate'
                                              ? ' badge-pending'
                                              : ''
                                        }`}
                                      >
                                        {cand.slotStatus}
                                      </span>
                                      {isMine &&
                                        cand.slotStatus !== 'withdrawn' &&
                                        activeSession.status === 'open' && (
                                          <button
                                            type="button"
                                            className="btn btn-sm"
                                            disabled={busyAction}
                                            onClick={() => void handleWithdrawSlot(cand.slotId)}
                                          >
                                            Withdraw
                                          </button>
                                        )}
                                      {isSelectedCoordinator && (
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
                                        </>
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
            /* Members & Coordinators tab */
            <div className="centers-workspace-body">
              {isSelectedCoordinator && (
                <div className="centers-coord-bar" style={{ justifyContent: 'space-between' }}>
                  <span>
                    Roster shows privacy-minimized Choir Labels only (zero email/phone exposure).
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={busyAction}
                    onClick={() => void handleMemberMutation({ action: 'rotate_invite_code' })}
                  >
                    ↻ Rotate Invite Code
                  </button>
                </div>
              )}

              <div className="track-list" style={{ marginTop: '0.65rem' }}>
                {members.map((mem) => (
                  <div key={mem.uid} className="track-row" style={{ cursor: 'default' }}>
                    <div className="track-row-main">
                      <div className="track-row-title">{mem.displayLabel}</div>
                      <div className="track-row-meta">
                        <span>{mem.role === 'coordinator' ? 'Center Coordinator' : 'Member'}</span>
                        <span>· {mem.isLeadSinger ? 'Lead Singer' : 'Observer'}</span>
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
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={busyAction}
                              onClick={() =>
                                void handleMemberMutation({
                                  action: 'set_role',
                                  targetUid: mem.uid,
                                  role: mem.role === 'coordinator' ? 'member' : 'coordinator',
                                })
                              }
                            >
                              {mem.role === 'coordinator' ? 'Demote' : 'Make Coordinator'}
                            </button>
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
    </div>
  );
}
