import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Linking,
  Modal,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  computeSessionBalanceSummary,
  countSingerQuotaSlots,
  DEFAULT_MAX_SLOTS_PER_SINGER,
  groupCandidatePoolByBhajan,
  projectSelectedSessionSlotsToSlideshowItems,
  searchBhajanIndexEntries,
  type BhajanIndexEntry,
  type CenterJoinMode,
  type CenterMemberDoc,
  type CenterSessionDoc,
  type DevotionalThemeDefinition,
  type SetlistItem,
  type UserPitchVoicePreference,
} from '@bhajami/shared';
import {
  createMobileCenter,
  createMobileCenterSession,
  fetchMobileCenterMembers,
  fetchMobileCenters,
  fetchMobileCenterSessionDetail,
  fetchMobileCenterSessions,
  joinOrLeaveMobileCenter,
  mutateMobileCenterMember,
  patchMobileCenterSession,
  signupMobileCenterSession,
  type MobileCenterSummary,
} from '../lib/mobile-centers';
import type { MobileSessionUser } from '../lib/mobile-firebase';
import { DevotionalButton } from './DevotionalButton';

interface CentersModalProps {
  visible: boolean;
  onClose: () => void;
  theme: DevotionalThemeDefinition;
  user: MobileSessionUser | null;
  apiBaseUrl: string;
  catalogEntries: readonly BhajanIndexEntry[];
  preferredVoice?: UserPitchVoicePreference;
  onOpenAuth: () => void;
  onOpenSlideshow: (deckTitle: string, items: SetlistItem[], initialIndex?: number) => void;
}

export function CentersModal({
  visible,
  onClose,
  theme,
  user,
  apiBaseUrl,
  catalogEntries,
  preferredVoice = 'both',
  onOpenAuth,
  onOpenSlideshow,
}: CentersModalProps) {
  const isAdmin = Boolean(user?.isAdmin);
  const [centers, setCenters] = useState<MobileCenterSummary[]>([]);
  const [selectedCenterId, setSelectedCenterId] = useState('');
  const [subTab, setSubTab] = useState<'sessions' | 'members'>('sessions');
  const [sessions, setSessions] = useState<CenterSessionDoc[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [activeSession, setActiveSession] = useState<CenterSessionDoc | null>(null);
  const [members, setMembers] = useState<CenterMemberDoc[]>([]);

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [revealedCode, setRevealedCode] = useState<string | null>(null);

  const [inviteInputs, setInviteInputs] = useState<Record<string, string>>({});
  const [showCreateCenter, setShowCreateCenter] = useState(false);
  const [newCenterName, setNewCenterName] = useState('');
  const [newCenterCity, setNewCenterCity] = useState('');
  const [newCenterJoinMode, setNewCenterJoinMode] = useState<CenterJoinMode>('invite_code');

  const [showNewSession, setShowNewSession] = useState(false);
  const [newSessTitle, setNewSessTitle] = useState('Thursday Evening Bhajans');
  const [newSessDate, setNewSessDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [newSessFormUrl, setNewSessFormUrl] = useState('');

  const [signupSearch, setSignupSearch] = useState('');
  const [pickedBhajan, setPickedBhajan] = useState<BhajanIndexEntry | null>(null);
  const [signupVoice, setSignupVoice] = useState<'gents' | 'ladies'>(
    preferredVoice === 'ladies' ? 'ladies' : 'gents',
  );
  const [signupPitch, setSignupPitch] = useState('');
  const [signupNotes, setSignupNotes] = useState('');

  const loadCenters = useCallback(async () => {
    if (!visible || !user) return;
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetchMobileCenters(apiBaseUrl);
      setCenters(res.centers);
      setSelectedCenterId((prev) => {
        if (prev && res.centers.some((c) => c.id === prev)) return prev;
        const firstActive = res.centers.find(
          (c) => c.myMembership?.status === 'active' || isAdmin,
        );
        return firstActive?.id ?? '';
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load Sai Centers.');
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl, isAdmin, user, visible]);

  useEffect(() => {
    if (visible && user) {
      void loadCenters();
    }
  }, [loadCenters, user, visible]);

  const selectedCenter = useMemo(
    () => centers.find((c) => c.id === selectedCenterId) ?? null,
    [centers, selectedCenterId],
  );

  const isSelectedCoordinator = Boolean(
    selectedCenter &&
      user &&
      (isAdmin ||
        selectedCenter.coordinatorUids.includes(user.uid) ||
        selectedCenter.myMembership?.role === 'coordinator'),
  );

  const canOpenWorkspace = Boolean(
    selectedCenter && (isAdmin || selectedCenter.myMembership?.status === 'active'),
  );

  const loadWorkspace = useCallback(async () => {
    if (!visible || !user || !selectedCenterId || !canOpenWorkspace) {
      setSessions([]);
      setMembers([]);
      setActiveSession(null);
      return;
    }
    try {
      const [sessRes, memRes] = await Promise.all([
        fetchMobileCenterSessions(apiBaseUrl, selectedCenterId),
        fetchMobileCenterMembers(apiBaseUrl, selectedCenterId),
      ]);
      setSessions(sessRes.sessions);
      setMembers(memRes.members);
      setSelectedSessionId((prev) => {
        if (prev && sessRes.sessions.some((s) => s.id === prev)) return prev;
        const firstOpen = sessRes.sessions.find((s) => s.status === 'open');
        return firstOpen?.id ?? sessRes.sessions[0]?.id ?? '';
      });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load workspace.');
    }
  }, [apiBaseUrl, canOpenWorkspace, selectedCenterId, user, visible]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const loadSessionDetail = useCallback(async () => {
    if (!visible || !user || !selectedCenterId || !selectedSessionId || !canOpenWorkspace) {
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
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load session details.');
    }
  }, [apiBaseUrl, canOpenWorkspace, selectedCenterId, selectedSessionId, user, visible]);

  useEffect(() => {
    void loadSessionDetail();
  }, [loadSessionDetail]);

  const suggestions = useMemo(() => {
    const q = signupSearch.trim();
    if (!q) return catalogEntries.slice(0, 5);
    return searchBhajanIndexEntries(catalogEntries, q, { limit: 6 }).results.map((m) => m.entry);
  }, [catalogEntries, signupSearch]);

  const candidateGroups = useMemo(
    () => (activeSession ? groupCandidatePoolByBhajan(activeSession.slots) : []),
    [activeSession],
  );

  const balance = useMemo(
    () => (activeSession ? computeSessionBalanceSummary(activeSession) : null),
    [activeSession],
  );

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
        setStatusMessage('Join request sent for coordinator approval.');
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Join failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCenter = async () => {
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
    if (!selectedCenterId) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await createMobileCenterSession(apiBaseUrl, selectedCenterId, {
        title: newSessTitle.trim(),
        sessionDate: newSessDate.trim(),
        maxSlotsPerSinger: DEFAULT_MAX_SLOTS_PER_SINGER,
        preventDuplicateBhajan: false,
        publicGoogleFormUrl: newSessFormUrl.trim() || null,
      });
      setShowNewSession(false);
      await loadWorkspace();
      setSelectedSessionId(res.session.id);
      setActiveSession(res.session);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to create session.');
    } finally {
      setBusy(false);
    }
  };

  const handleClaim = async () => {
    if (!selectedCenterId || !activeSession || !pickedBhajan) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await signupMobileCenterSession(
        apiBaseUrl,
        selectedCenterId,
        activeSession.id,
        {
          action: 'claim',
          bhajanId: pickedBhajan.id,
          bhajanTitle: pickedBhajan.title,
          deity: pickedBhajan.deity,
          voice: signupVoice,
          pitchRaw: signupPitch.trim() || undefined,
          notes: signupNotes.trim() || undefined,
        },
      );
      setActiveSession(res.session);
      setPickedBhajan(null);
      setSignupSearch('');
      setSignupPitch('');
      setSignupNotes('');
      setStatusMessage(`Proposed "${pickedBhajan.title}".`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to submit proposal.');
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

  const handleDecideSlot = async (
    slotId: string,
    nextStatus: 'selected' | 'alternate' | 'withdrawn',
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

  const handleToggleDupes = async () => {
    if (!selectedCenterId || !activeSession) return;
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await patchMobileCenterSession(apiBaseUrl, selectedCenterId, activeSession.id, {
        preventDuplicateBhajan: !activeSession.preventDuplicateBhajan,
      });
      setActiveSession(res.session);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to update session setting.');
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
              Candidate-Pool Sign-Ups &amp; Slideshow
            </Text>
          </View>
          <DevotionalButton theme={theme} variant="secondary" size="sm" onPress={onClose}>
            <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>✕ Close</Text>
          </DevotionalButton>
        </View>

        <ScrollView contentContainerStyle={styles.scrollBody}>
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
                Use your Google or Email account to propose bhajans and view coordinator selections.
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
              {revealedCode ? (
                <View
                  style={[
                    styles.card,
                    { backgroundColor: theme.badgeSuccessBg, borderColor: theme.accent },
                  ]}
                >
                  <Text style={[styles.cardTitle, { color: theme.badgeSuccessText }]}>
                    One-Time Invite Code: {revealedCode}
                  </Text>
                  <Pressable onPress={() => setRevealedCode(null)}>
                    <Text style={{ color: theme.badgeSuccessText, fontWeight: '700', marginTop: 4 }}>
                      Dismiss
                    </Text>
                  </Pressable>
                </View>
              ) : null}

              {errorMessage ? (
                <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.danger }]}>
                  <Text style={{ color: theme.danger, fontSize: 13 }}>{errorMessage}</Text>
                </View>
              ) : null}

              {statusMessage ? (
                <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.accent }]}>
                  <Text style={{ color: theme.accent, fontSize: 13 }}>{statusMessage}</Text>
                </View>
              ) : null}

              <View
                style={[
                  styles.card,
                  { backgroundColor: theme.surface, borderColor: theme.borderStrong },
                ]}
              >
                <View style={styles.rowBetween}>
                  <Text style={[styles.cardTitle, { color: theme.text }]}>Directory</Text>
                  <View style={styles.rowWrap}>
                    <Pressable
                      onPress={() => void loadCenters()}
                      style={[styles.chipBtn, { borderColor: theme.border }]}
                    >
                      <Text style={{ color: theme.text, fontSize: 12 }}>
                        {loading ? 'Loading…' : '↻ Refresh'}
                      </Text>
                    </Pressable>
                    {isAdmin ? (
                      <Pressable
                        onPress={() => setShowCreateCenter((v) => !v)}
                        style={[styles.chipBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                      >
                        <Text style={{ color: theme.accentText, fontSize: 12, fontWeight: '700' }}>
                          {showCreateCenter ? 'Cancel' : '+ Center'}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>

                {isAdmin && showCreateCenter ? (
                  <View style={styles.formGap}>
                    <TextInput
                      placeholder="Center Name"
                      placeholderTextColor={theme.textMuted}
                      value={newCenterName}
                      onChangeText={setNewCenterName}
                      style={[styles.input, { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text }]}
                    />
                    <TextInput
                      placeholder="City"
                      placeholderTextColor={theme.textMuted}
                      value={newCenterCity}
                      onChangeText={setNewCenterCity}
                      style={[styles.input, { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text }]}
                    />
                    <View style={styles.rowWrap}>
                      {(['invite_code', 'coordinator_approval'] as const).map((jm) => (
                        <Pressable
                          key={jm}
                          onPress={() => setNewCenterJoinMode(jm)}
                          style={[
                            styles.chipBtn,
                            {
                              backgroundColor: newCenterJoinMode === jm ? theme.accent : theme.surfaceRaised,
                              borderColor: newCenterJoinMode === jm ? theme.accent : theme.border,
                            },
                          ]}
                        >
                          <Text
                            style={{
                              color: newCenterJoinMode === jm ? theme.accentText : theme.text,
                              fontSize: 12,
                              fontWeight: '600',
                            }}
                          >
                            {jm === 'invite_code' ? 'Invite Code' : 'Coordinator Approval'}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                    <DevotionalButton theme={theme} variant="primary" disabled={busy} onPress={() => void handleCreateCenter()}>
                      <Text style={{ color: theme.accentText, fontWeight: '700' }}>Create Sai Center</Text>
                    </DevotionalButton>
                  </View>
                ) : null}

                {centers.map((c) => {
                  const status = c.myMembership?.status;
                  const canOpen = isAdmin || status === 'active';
                  return (
                    <View
                      key={c.id}
                      style={[
                        styles.subCard,
                        {
                          backgroundColor: theme.surfaceRaised,
                          borderColor: selectedCenterId === c.id ? theme.accent : theme.border,
                        },
                      ]}
                    >
                      <Text style={[styles.subTitle, { color: theme.text }]}>{c.name}</Text>
                      <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                        {c.city} · {c.memberCount} members
                      </Text>
                      {canOpen ? (
                        <Pressable
                          onPress={() => setSelectedCenterId(c.id)}
                          style={[styles.chipBtn, { backgroundColor: theme.accent, borderColor: theme.accent, alignSelf: 'flex-start', marginTop: 6 }]}
                        >
                          <Text style={{ color: theme.accentText, fontSize: 12, fontWeight: '700' }}>
                            {selectedCenterId === c.id ? 'Selected' : 'Open Workspace'}
                          </Text>
                        </Pressable>
                      ) : status === 'pending' ? (
                        <Text style={{ color: theme.accent, fontSize: 12, marginTop: 4 }}>
                          Pending Coordinator Approval
                        </Text>
                      ) : (
                        <View style={[styles.rowWrap, { marginTop: 6 }]}>
                          <TextInput
                            placeholder="Invite code"
                            placeholderTextColor={theme.textMuted}
                            value={inviteInputs[c.id] ?? ''}
                            onChangeText={(txt) =>
                              setInviteInputs((prev) => ({ ...prev, [c.id]: txt.toUpperCase() }))
                            }
                            style={[styles.inputInline, { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text }]}
                          />
                          <Pressable
                            disabled={busy}
                            onPress={() => void handleJoin(c)}
                            style={[styles.chipBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                          >
                            <Text style={{ color: theme.accentText, fontSize: 12, fontWeight: '700' }}>
                              {c.joinMode === 'invite_code' ? 'Join' : 'Request'}
                            </Text>
                          </Pressable>
                        </View>
                      )}
                    </View>
                  );
                })}
              </View>

              {selectedCenter && canOpenWorkspace ? (
                <View
                  style={[
                    styles.card,
                    { backgroundColor: theme.surface, borderColor: theme.borderStrong },
                  ]}
                >
                  <View style={styles.rowBetween}>
                    <Text style={[styles.cardTitle, { color: theme.text }]}>{selectedCenter.name}</Text>
                    <View style={styles.rowWrap}>
                      {(['sessions', 'members'] as const).map((t) => (
                        <Pressable
                          key={t}
                          onPress={() => setSubTab(t)}
                          style={[
                            styles.chipBtn,
                            {
                              backgroundColor: subTab === t ? theme.accent : theme.surfaceRaised,
                              borderColor: subTab === t ? theme.accent : theme.border,
                            },
                          ]}
                        >
                          <Text style={{ color: subTab === t ? theme.accentText : theme.text, fontSize: 12, fontWeight: '700' }}>
                            {t === 'sessions' ? `Sessions (${sessions.length})` : `Members (${members.length})`}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>

                  {subTab === 'sessions' ? (
                    <View style={styles.formGap}>
                      <View style={styles.rowBetween}>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                          <View style={styles.rowWrap}>
                            {sessions.map((s) => (
                              <Pressable
                                key={s.id}
                                onPress={() => setSelectedSessionId(s.id)}
                                style={[
                                  styles.chipBtn,
                                  {
                                    backgroundColor: s.id === selectedSessionId ? theme.accent : theme.surfaceRaised,
                                    borderColor: s.id === selectedSessionId ? theme.accent : theme.border,
                                  },
                                ]}
                              >
                                <Text style={{ color: s.id === selectedSessionId ? theme.accentText : theme.text, fontSize: 12 }}>
                                  {s.sessionDate} · {s.title}
                                </Text>
                              </Pressable>
                            ))}
                          </View>
                        </ScrollView>
                        {isSelectedCoordinator ? (
                          <Pressable
                            onPress={() => setShowNewSession((v) => !v)}
                            style={[styles.chipBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                          >
                            <Text style={{ color: theme.accentText, fontSize: 12, fontWeight: '700' }}>
                              + Session
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>

                      {isSelectedCoordinator && showNewSession ? (
                        <View style={[styles.subCard, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}>
                          <TextInput
                            placeholder="Session Title"
                            placeholderTextColor={theme.textMuted}
                            value={newSessTitle}
                            onChangeText={setNewSessTitle}
                            style={[styles.input, { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text }]}
                          />
                          <TextInput
                            placeholder="YYYY-MM-DD"
                            placeholderTextColor={theme.textMuted}
                            value={newSessDate}
                            onChangeText={setNewSessDate}
                            style={[styles.input, { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text }]}
                          />
                          <TextInput
                            placeholder="Public Google Form URL (optional)"
                            placeholderTextColor={theme.textMuted}
                            value={newSessFormUrl}
                            onChangeText={setNewSessFormUrl}
                            style={[styles.input, { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text }]}
                          />
                          <DevotionalButton theme={theme} variant="primary" disabled={busy} onPress={() => void handleCreateSession()}>
                            <Text style={{ color: theme.accentText, fontWeight: '700' }}>Create Session</Text>
                          </DevotionalButton>
                        </View>
                      ) : null}

                      {activeSession ? (
                        <>
                          {activeSession.publicGoogleFormUrl ? (
                            <Pressable
                              onPress={() => void Linking.openURL(activeSession.publicGoogleFormUrl!)}
                              style={[styles.chipBtn, { borderColor: theme.accent, alignSelf: 'flex-start' }]}
                            >
                              <Text style={{ color: theme.accent, fontSize: 12, fontWeight: '700' }}>
                                Open Sign-Up Google Form ↗
                              </Text>
                            </Pressable>
                          ) : null}

                          {balance && balance.selectedCount > 0 ? (
                            <DevotionalButton
                              theme={theme}
                              variant="primary"
                              onPress={() => {
                                const items = projectSelectedSessionSlotsToSlideshowItems(activeSession);
                                onClose();
                                onOpenSlideshow(`${selectedCenter.name} · ${activeSession.title}`, items, 0);
                              }}
                            >
                              <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 13 }}>
                                Open Session in Slideshow ({balance.selectedCount})
                              </Text>
                            </DevotionalButton>
                          ) : null}

                          {isSelectedCoordinator ? (
                            <Pressable
                              disabled={busy}
                              onPress={() => void handleToggleDupes()}
                              style={[styles.chipBtn, { borderColor: theme.border, alignSelf: 'flex-start' }]}
                            >
                              <Text style={{ color: theme.text, fontSize: 12 }}>
                                {activeSession.preventDuplicateBhajan
                                  ? '✓ Preventing New Duplicate Bhajans (Tap to Allow)'
                                  : 'Multi-Singer Candidate Pool Open (Tap to Block New Dupes)'}
                              </Text>
                            </Pressable>
                          ) : null}

                          {activeSession.status === 'open' ? (
                            <View style={[styles.subCard, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}>
                              <Text style={[styles.subTitle, { color: theme.text }]}>
                                Propose a Bhajan ({countSingerQuotaSlots(activeSession, user.uid)} /{' '}
                                {activeSession.maxSlotsPerSinger})
                              </Text>
                              <TextInput
                                placeholder="Search bhajan phonetically…"
                                placeholderTextColor={theme.textMuted}
                                value={signupSearch}
                                onChangeText={setSignupSearch}
                                style={[styles.input, { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text }]}
                              />
                              {!pickedBhajan ? (
                                <View style={styles.formGap}>
                                  {suggestions.map((entry) => (
                                    <Pressable
                                      key={entry.id}
                                      onPress={() => {
                                        setPickedBhajan(entry);
                                        setSignupPitch(
                                          signupVoice === 'gents'
                                            ? entry.gentsPitchRaw || ''
                                            : entry.ladiesPitchRaw || '',
                                        );
                                      }}
                                      style={[styles.pickRow, { backgroundColor: theme.bg, borderColor: theme.border }]}
                                    >
                                      <Text style={{ color: theme.text, fontWeight: '600', fontSize: 13 }}>
                                        {entry.title}
                                      </Text>
                                    </Pressable>
                                  ))}
                                </View>
                              ) : (
                                <View style={styles.rowBetween}>
                                  <Text style={{ color: theme.text, fontWeight: '700', flex: 1 }}>
                                    {pickedBhajan.title}
                                  </Text>
                                  <Pressable onPress={() => setPickedBhajan(null)}>
                                    <Text style={{ color: theme.accent, fontSize: 12, fontWeight: '700' }}>
                                      Change
                                    </Text>
                                  </Pressable>
                                </View>
                              )}
                              <View style={styles.rowWrap}>
                                {(['gents', 'ladies'] as const).map((v) => (
                                  <Pressable
                                    key={v}
                                    onPress={() => setSignupVoice(v)}
                                    style={[
                                      styles.chipBtn,
                                      {
                                        backgroundColor: signupVoice === v ? theme.accent : theme.bg,
                                        borderColor: signupVoice === v ? theme.accent : theme.border,
                                      },
                                    ]}
                                  >
                                    <Text style={{ color: signupVoice === v ? theme.accentText : theme.text, fontSize: 12 }}>
                                      {v === 'gents' ? 'Gents' : 'Ladies'}
                                    </Text>
                                  </Pressable>
                                ))}
                                <TextInput
                                  placeholder="Pitch"
                                  placeholderTextColor={theme.textMuted}
                                  value={signupPitch}
                                  onChangeText={setSignupPitch}
                                  style={[styles.inputInline, { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text }]}
                                />
                              </View>
                              <TextInput
                                placeholder="Notes (optional)"
                                placeholderTextColor={theme.textMuted}
                                value={signupNotes}
                                onChangeText={setSignupNotes}
                                style={[styles.input, { backgroundColor: theme.bg, borderColor: theme.border, color: theme.text }]}
                              />
                              <DevotionalButton
                                theme={theme}
                                variant="primary"
                                disabled={busy || !pickedBhajan}
                                onPress={() => void handleClaim()}
                              >
                                <Text style={{ color: theme.accentText, fontWeight: '700' }}>
                                  Submit Proposal
                                </Text>
                              </DevotionalButton>
                            </View>
                          ) : null}

                          {candidateGroups.map((group) => (
                            <View
                              key={group.key}
                              style={[styles.subCard, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}
                            >
                              <Text style={[styles.subTitle, { color: theme.text }]}>
                                {group.bhajanTitle}{' '}
                                {group.hasMultipleCandidates ? `(${group.candidates.length} candidates)` : ''}
                              </Text>
                              {group.candidates.map((cand) => (
                                <View
                                  key={cand.slotId}
                                  style={[styles.candRow, { backgroundColor: theme.bg, borderColor: theme.border }]}
                                >
                                  <View style={{ flex: 1 }}>
                                    <Text style={{ color: theme.text, fontWeight: '600', fontSize: 13 }}>
                                      {cand.singerLabel} · {cand.slotStatus.toUpperCase()}
                                    </Text>
                                    <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                                      {cand.voice}
                                      {cand.pitchRaw ? ` · Pitch ${cand.pitchRaw}` : ''}
                                    </Text>
                                  </View>
                                  <View style={styles.rowWrap}>
                                    {cand.singerUid === user.uid && activeSession.status === 'open' ? (
                                      <Pressable
                                        disabled={busy}
                                        onPress={() => void handleWithdraw(cand.slotId)}
                                        style={[styles.chipBtn, { borderColor: theme.border }]}
                                      >
                                        <Text style={{ color: theme.text, fontSize: 11 }}>Withdraw</Text>
                                      </Pressable>
                                    ) : null}
                                    {isSelectedCoordinator && cand.slotStatus !== 'selected' ? (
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
                                  </View>
                                </View>
                              ))}
                            </View>
                          ))}
                        </>
                      ) : null}
                    </View>
                  ) : (
                    <View style={styles.formGap}>
                      {isSelectedCoordinator ? (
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
                            ↻ Rotate Invite Code
                          </Text>
                        </Pressable>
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
                              {m.role} · {m.isLeadSinger ? 'Lead Singer' : 'Observer'} · {m.status}
                            </Text>
                          </View>
                          {isSelectedCoordinator && m.status === 'pending' ? (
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
});
