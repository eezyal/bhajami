'use client';

import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import {
  CANONICAL_TEMPO_OPTIONS,
  UNIVERSAL_SAIRAM_EMAIL,
  UNIVERSAL_SAIRAM_NAME,
  computeLyricsDiff,
  mapScriptLabelToKind,
  type Bhajan,
  type BhajanRevision,
  type CanonicalTempoValue,
  type CatalogStats,
  type CenterRegistrationRequestDoc,
  type DuplicateClearanceLogEntry,
  type IngestionRunDoc,
  type LyricCorrection,
  type OutboxEmailRecord,
  type ProposedMetadataPatch,
  type RecordingSource,
  type SubmissionType,
} from '@bhajami/shared';
import {
  fetchCenterRegistrationRequestsApi,
  reviewCenterRegistrationRequestApi,
} from '@/lib/centers-client';
import { getE2eLocalSessionUser } from '@/lib/e2e-local-auth';
import {
  consumeGoogleRedirectResult,
  formatFirebaseAuthError,
  getCurrentFirebaseIdToken,
  getFirebaseClientAuth,
  signInWithGoogleRedirect,
  signInWithGoogleSmart,
  type FormattedAuthError,
} from '@/lib/firebase-client';
import { ThemeToggle } from './ThemeToggle';
import { AdminFeedbackPanel } from './AdminFeedbackPanel';
import { AdminMetricsPanel } from './AdminMetricsPanel';
import { AdminPictureUpdates } from './AdminPictureUpdates';
import { AdminSketchStudio } from './AdminSketchStudio';
import { YouTubeSegmentPlayer } from './YouTubeSegmentPlayer';

const ADMIN_EMAIL = (process.env.NEXT_PUBLIC_ADMIN_EMAIL || 'pschax@gmail.com').trim().toLowerCase();

type AdminTab =
  | 'pending'
  | 'info_requested'
  | 'approved'
  | 'rejected'
  | 'outbox'
  | 'daily_curation'
  | 'pipeline_health'
  | 'center_requests'
  | 'swami_sketches'
  | 'picture_updates'
  | 'metrics'
  | 'app_feedback';

type CurationQueueView =
  | 'missing_lyrics'
  | 'missing_tempo'
  | 'needs_verification'
  | 'ambiguous_long'
  | 'duplicate_log';

const QUICK_DISTINCT_REASONS = [
  'Different verses (same 1st line)',
  'Different raga / tune',
  'Instrumental vs Vocal',
  'Different deity / bhajan',
] as const;

const CURATION_SCRIPT_CHOICES = [
  'Sanskrit / Hindi (Roman)',
  'Devanagari (Hindi / Sanskrit / Marathi / Nepali)',
  'Telugu',
  'Tamil',
  'Kannada',
  'Malayalam',
  'Bengali',
  'Gujarati',
  'English',
  'Spanish',
  'Russian (Cyrillic)',
  'Japanese',
] as const;

function isUniversalSairamSubmission(item: LyricCorrection): boolean {
  return (
    item.submitterEmail?.trim().toLowerCase() === UNIVERSAL_SAIRAM_EMAIL ||
    (!item.submitterUid && item.submitterName === UNIVERSAL_SAIRAM_NAME)
  );
}

class AdminPanelErrorBoundary extends Component<
  { children: ReactNode; panelName: string },
  { error: Error | null }
> {
  constructor(props: { children: ReactNode; panelName: string }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="card" style={{ display: 'grid', gap: '0.6rem' }}>
          <h2 style={{ margin: 0, fontSize: '1.08rem', color: 'var(--danger)' }}>
            Unable to display {this.props.panelName}
          </h2>
          <p className="field-hint" style={{ margin: 0 }}>
            {this.state.error.message || 'An unexpected client error occurred.'}
          </p>
          <div>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => this.setState({ error: null })}
            >
              Retry
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

interface AdminModerationClientProps {
  initialCorrections: LyricCorrection[];
  initialOutbox: OutboxEmailRecord[];
  initialRevisions: BhajanRevision[];
  initialSelectedId?: string;
  initialTab?: string;
  cloudMode?: boolean;
  catalogVersion?: number;
  catalogStats?: CatalogStats;
}

function submissionTypeLabel(submissionType?: SubmissionType): string {
  switch (submissionType) {
    case 'alternate_lyrics':
      return 'Change Request (Alternate Lyrics)';
    case 'new_bhajan':
      return 'New Bhajan';
    case 'metadata_addition':
      return 'Change Request (Metadata / Audio)';
    case 'lyric_correction':
    default:
      return 'Change Request';
  }
}

export function AdminModerationClient({
  initialCorrections,
  initialOutbox,
  initialRevisions,
  initialSelectedId,
  initialTab,
  cloudMode = false,
  catalogVersion,
  catalogStats,
}: AdminModerationClientProps) {
  const [corrections, setCorrections] = useState(initialCorrections);
  const [outbox, setOutbox] = useState(initialOutbox);
  const [revisions, setRevisions] = useState(initialRevisions);
  const [activeTab, setActiveTab] = useState<AdminTab>(() => {
    if (
      initialTab === 'swami_sketches' ||
      initialTab === 'picture_updates' ||
      initialTab === 'metrics' ||
      initialTab === 'app_feedback'
    ) {
      return initialTab;
    }
    return !initialSelectedId &&
      !initialCorrections.some((c) => c.status === 'pending') &&
      ((catalogStats?.needsVerificationCount ?? 0) > 0 ||
        (catalogStats?.missingTempoCount ?? 0) > 0)
      ? 'daily_curation'
      : 'pending';
  });
  const [newFeedbackCount, setNewFeedbackCount] = useState<number>(0);
  const [authResolved, setAuthResolved] = useState(!cloudMode);
  const [isAuthorizedAdmin, setIsAuthorizedAdmin] = useState(!cloudMode);

  const [selectedId, setSelectedId] = useState<string>(
    initialSelectedId ||
      initialCorrections.find((c) => c.status === 'pending')?.id ||
      initialCorrections.find((c) => c.status === 'info_requested')?.id ||
      initialCorrections[0]?.id ||
      '',
  );
  const [editedLyricsText, setEditedLyricsText] = useState('');
  const [editedMetadata, setEditedMetadata] = useState<ProposedMetadataPatch>({});
  const [reviewNote, setReviewNote] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [authError, setAuthError] = useState<FormattedAuthError | null>(null);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const reviewNoteRef = useRef<HTMLTextAreaElement>(null);

  // Daily Curation & Pipeline Health state
  const [curationView, setCurationView] = useState<CurationQueueView>(() =>
    (catalogStats?.needsVerificationCount ?? 0) > 0
      ? 'needs_verification'
      : (catalogStats?.missingTempoCount ?? 0) > 0
        ? 'missing_tempo'
        : 'needs_verification',
  );
  const [curationItems, setCurationItems] = useState<Bhajan[]>([]);
  const [selectedCurationId, setSelectedCurationId] = useState('');
  const [centerRequests, setCenterRequests] = useState<CenterRegistrationRequestDoc[]>([]);
  const [centerRequestsLoading, setCenterRequestsLoading] = useState(false);
  const [centerRequestBusyId, setCenterRequestBusyId] = useState<string | null>(null);
  const [centerRequestNotes, setCenterRequestNotes] = useState<Record<string, string>>({});
  const [lastApprovedCenterInfo, setLastApprovedCenterInfo] = useState<{
    centerName: string;
    initialInviteCode: string;
  } | null>(null);
  const [curationLoading, setCurationLoading] = useState(false);
  const [curationError, setCurationError] = useState<string | null>(null);
  const [curationNotice, setCurationNotice] = useState<{
    kind: 'error' | 'success';
    text: string;
  } | null>(null);
  const [busyAction, setBusyAction] = useState<
    'approve_merge' | 'keep_distinct' | 'publish_curated' | 'exclude_non_bhajan' | null
  >(null);
  const [curatedLyricsText, setCuratedLyricsText] = useState('');
  const [curatedScript, setCuratedScript] = useState('Sanskrit / Hindi (Roman)');
  const [curatedMeta, setCuratedMeta] = useState<ProposedMetadataPatch>({});
  const [dismissReason, setDismissReason] = useState('');
  const [pipelineRuns, setPipelineRuns] = useState<IngestionRunDoc[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);
  const [candidateTargets, setCandidateTargets] = useState<
    Record<string, Bhajan | null | 'loading'>
  >({});
  const [selectedDefaultRecByPair, setSelectedDefaultRecByPair] = useState<
    Record<string, string>
  >({});
  const [distinctReasonByPair, setDistinctReasonByPair] = useState<
    Record<string, string>
  >({});
  const [duplicateLog, setDuplicateLog] = useState<DuplicateClearanceLogEntry[]>([]);
  const [tempoRemainingCount, setTempoRemainingCount] = useState<number>(
    catalogStats?.missingTempoCount ?? 0,
  );
  const [tempoNextCursor, setTempoNextCursor] = useState<string | null>(null);
  const [tempoSearch, setTempoSearch] = useState('');
  const [missingLyricsRemainingCount, setMissingLyricsRemainingCount] = useState<number>(
    catalogStats?.missingLyricsCount ?? 0,
  );
  const [missingLyricsNextCursor, setMissingLyricsNextCursor] = useState<string | null>(null);
  const [missingLyricsSearch, setMissingLyricsSearch] = useState('');
  const [rescanningMissingLyrics, setRescanningMissingLyrics] = useState(false);
  const [tempoSavingId, setTempoSavingId] = useState<string | null>(null);
  const [tempoBulkRunning, setTempoBulkRunning] = useState(false);
  const [tempoBulkProgress, setTempoBulkProgress] = useState<{
    updated: number;
    total: number;
    remaining: number;
  } | null>(null);
  const [tempoIndexSyncing, setTempoIndexSyncing] = useState(false);
  const [tempoPreviewId, setTempoPreviewId] = useState<string | null>(null);
  const [tempoPreviewDocs, setTempoPreviewDocs] = useState<Record<string, Bhajan | 'loading' | null>>({});
  const [selectedCandidateIdx, setSelectedCandidateIdx] = useState(0);
  const [curationFormDirty, setCurationFormDirty] = useState(false);
  const fetchedTargetIdsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const pendingList = useMemo(
    () => corrections.filter((c) => c.status === 'pending'),
    [corrections],
  );
  const infoRequestedList = useMemo(
    () => corrections.filter((c) => c.status === 'info_requested'),
    [corrections],
  );
  const approvedList = useMemo(
    () => corrections.filter((c) => c.status === 'approved'),
    [corrections],
  );
  const rejectedList = useMemo(
    () => corrections.filter((c) => c.status === 'rejected'),
    [corrections],
  );

  const visibleCorrections =
    activeTab === 'pending'
      ? pendingList
      : activeTab === 'info_requested'
        ? infoRequestedList
        : activeTab === 'approved'
          ? approvedList
          : activeTab === 'rejected'
            ? rejectedList
            : [];

  const selected = useMemo(
    () =>
      visibleCorrections.find((c) => c.id === selectedId) ||
      visibleCorrections[0] ||
      null,
    [visibleCorrections, selectedId],
  );

  useEffect(() => {
    if (selected) {
      setEditedLyricsText(Array.isArray(selected.proposedLyrics) ? selected.proposedLyrics.join('\n') : '');
      const m = selected.proposedMetadata;
      setEditedMetadata({
        title: m?.title || '',
        deity: m?.deity || '',
        language: m?.language || '',
        ragaName: m?.ragaName || m?.raga || '',
        arohanam: m?.arohanam || '',
        avarohanam: m?.avarohanam || '',
        gentsPitchRaw: m?.gentsPitchRaw || '',
        ladiesPitchRaw: m?.ladiesPitchRaw || '',
        beat: m?.beat || m?.tala || '',
        tempo: m?.tempo !== undefined ? String(m.tempo) : '',
        firstLineSargam: m?.firstLineSargam || '',
        firstLineWestern: m?.firstLineWestern || '',
        notesRange: m?.notesRange || '',
        sheetMusicUrl: m?.sheetMusicUrl || '',
        meaning: m?.meaning || '',
      });
      setReviewNote(selected.infoRequestNote || selected.reviewNote || '');
      setActionError(null);
    }
  }, [selected]);

  const loadCurationData = useCallback(
    async (
      view: CurationQueueView | 'runs',
      explicitToken?: string | null,
      opts?: { search?: string; cursor?: string | null; append?: boolean },
    ) => {
      if (view === 'runs') setRunsLoading(true);
      else setCurationLoading(true);
      setCurationError(null);
      try {
        let token =
          explicitToken !== undefined ? explicitToken : await getCurrentFirebaseIdToken();
        if (cloudMode && !token && explicitToken === undefined) {
          token = await getCurrentFirebaseIdToken(true);
        }
        const limit =
          view === 'needs_verification' || view === 'duplicate_log' || view === 'missing_tempo'
            ? 50
            : 25;
        const params = new URLSearchParams({
          view,
          limit: String(limit),
        });
        if (opts?.cursor) params.set('cursor', opts.cursor);
        if (opts?.search?.trim()) params.set('q', opts.search.trim());

        const fetchQueue = (authToken: string | null) =>
          fetch(`/api/admin/curation?${params.toString()}`, {
            cache: 'no-store',
            headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
          });

        let res = await fetchQueue(token);
        if (res.status === 401 && cloudMode && explicitToken === undefined) {
          const refreshed = await getCurrentFirebaseIdToken(true);
          if (refreshed) {
            token = refreshed;
            res = await fetchQueue(token);
          }
        }
        const data = await res.json();
        if (!res.ok) {
          setCurationError(data.error || 'Failed loading curation queue.');
        } else if (view === 'runs') {
          setPipelineRuns(data.runs || []);
        } else if (view === 'duplicate_log') {
          setDuplicateLog(data.duplicateLog || []);
        } else {
          const items: Bhajan[] = data.items || [];
          if (view === 'missing_tempo') {
            setTempoNextCursor(data.nextCursor ?? null);
            if (!opts?.search?.trim() && typeof data.totalMatching === 'number') {
              setTempoRemainingCount(data.totalMatching);
            }
          } else if (view === 'missing_lyrics') {
            setMissingLyricsNextCursor(data.nextCursor ?? null);
            if (!opts?.search?.trim() && typeof data.totalMatching === 'number') {
              setMissingLyricsRemainingCount(data.totalMatching);
            }
          }
          if (opts?.append) {
            setCurationItems((prev) => {
              const seen = new Set(prev.map((b) => b.id));
              return [...prev, ...items.filter((b) => !seen.has(b.id))];
            });
          } else {
            setCurationItems(items);
            setSelectedCurationId((prev) =>
              items.some((b) => b.id === prev) ? prev : items[0]?.id || '',
            );
          }
        }
      } catch (err) {
        setCurationError(err instanceof Error ? err.message : 'Network error loading curation.');
      } finally {
        if (view === 'runs') setRunsLoading(false);
        else setCurationLoading(false);
      }
    },
    [cloudMode],
  );

  const loadCenterRequests = useCallback(async () => {
    setCenterRequestsLoading(true);
    try {
      const res = await fetchCenterRegistrationRequestsApi();
      setCenterRequests(res.requests ?? []);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to load center registration requests');
    } finally {
      setCenterRequestsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isAuthorizedAdmin) return;
    if (activeTab === 'center_requests') {
      void loadCenterRequests();
    }
  }, [activeTab, isAuthorizedAdmin, loadCenterRequests]);

  const getSketchAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const token =
      (await getCurrentFirebaseIdToken()) || (await getCurrentFirebaseIdToken(true));
    return token ? { Authorization: `Bearer ${token}` } : {};
  }, []);

  const handleReviewCenterRequest = async (
    requestId: string,
    decision: 'approve' | 'reject',
  ) => {
    setActionError(null);
    setCenterRequestBusyId(requestId);
    try {
      const res = await reviewCenterRegistrationRequestApi(requestId, {
        action: decision,
        reviewNote: centerRequestNotes[requestId]?.trim() || undefined,
      });
      setCenterRequests((prev) => prev.map((r) => (r.id === requestId ? res.request : r)));
      if (decision === 'approve' && res.center && res.initialInviteCode) {
        setLastApprovedCenterInfo({
          centerName: res.center.name,
          initialInviteCode: res.initialInviteCode,
        });
        setBanner(`Approved center "${res.center.name}". Invite code: ${res.initialInviteCode}`);
      } else {
        setBanner(decision === 'approve' ? 'Approved center request.' : 'Rejected center request.');
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to review center request');
    } finally {
      setCenterRequestBusyId(null);
    }
  };

  useEffect(() => {
    if (!isAuthorizedAdmin) return;
    if (
      activeTab === 'daily_curation' &&
      curationView !== 'missing_tempo' &&
      curationView !== 'missing_lyrics'
    ) {
      void loadCurationData(curationView);
    } else if (activeTab === 'pipeline_health') {
      void loadCurationData('runs');
    }
  }, [activeTab, curationView, isAuthorizedAdmin, loadCurationData]);

  useEffect(() => {
    if (!isAuthorizedAdmin) return;
    if (activeTab !== 'daily_curation' || curationView !== 'missing_lyrics') return;
    if (!missingLyricsSearch.trim()) {
      void loadCurationData('missing_lyrics');
      return;
    }
    const handle = window.setTimeout(() => {
      void loadCurationData('missing_lyrics', undefined, { search: missingLyricsSearch });
    }, 250);
    return () => window.clearTimeout(handle);
  }, [activeTab, curationView, isAuthorizedAdmin, loadCurationData, missingLyricsSearch]);

  useEffect(() => {
    if (!isAuthorizedAdmin) return;
    if (activeTab !== 'daily_curation' || curationView !== 'missing_tempo') return;
    if (!tempoSearch.trim()) {
      void loadCurationData('missing_tempo');
      return;
    }
    const handle = window.setTimeout(() => {
      void loadCurationData('missing_tempo', undefined, { search: tempoSearch });
    }, 250);
    return () => window.clearTimeout(handle);
  }, [activeTab, curationView, isAuthorizedAdmin, loadCurationData, tempoSearch]);

  const selectedCurationItem = useMemo(
    () =>
      curationItems.find((b) => b.id === selectedCurationId) ||
      curationItems[0] ||
      null,
    [curationItems, selectedCurationId],
  );

  const candidateList = selectedCurationItem?.matchCandidates ?? [];
  const safeCandidateIdx =
    candidateList.length > 0 ? Math.min(selectedCandidateIdx, candidateList.length - 1) : 0;
  const activeCandidate = candidateList[safeCandidateIdx] ?? null;
  const activeTargetState = activeCandidate
    ? candidateTargets[activeCandidate.targetBhajanId]
    : undefined;
  const activeTargetLoaded = activeCandidate
    ? activeTargetState !== undefined && activeTargetState !== 'loading'
    : true;
  const activeTargetDoc =
    activeTargetState && activeTargetState !== 'loading' ? activeTargetState : null;

  useEffect(() => {
    setSelectedCandidateIdx(0);
    setCurationFormDirty(false);
    setDismissReason('');
    setCurationNotice(null);
    setCurationError(null);
  }, [selectedCurationItem?.id]);

  useEffect(() => {
    setCurationFormDirty(false);
  }, [activeCandidate?.targetBhajanId]);

  useEffect(() => {
    if (!selectedCurationItem || curationFormDirty) return;
    const targetLines = activeTargetDoc?.lyricsSets?.[0]?.lines ?? [];
    const sourceLines = selectedCurationItem.lyricsSets?.[0]?.lines ?? [];
    const chosenSet =
      targetLines.length > 0
        ? activeTargetDoc?.lyricsSets?.[0]
        : sourceLines.length > 0
          ? selectedCurationItem.lyricsSets?.[0]
          : null;

    setCuratedLyricsText(chosenSet?.lines?.join('\n') || '');
    setCuratedScript(chosenSet?.language || 'Sanskrit / Hindi (Roman)');
    const pick = (...vals: Array<string | null | undefined>) =>
      vals.find((v) => typeof v === 'string' && v.trim().length > 0)?.trim() || '';

    setCuratedMeta({
      deity: pick(activeTargetDoc?.deity, selectedCurationItem.deity),
      ragaName: pick(activeTargetDoc?.raga?.name, selectedCurationItem.raga?.name),
      arohanam: pick(activeTargetDoc?.raga?.arohanam, selectedCurationItem.raga?.arohanam),
      avarohanam: pick(activeTargetDoc?.raga?.avarohanam, selectedCurationItem.raga?.avarohanam),
      beat: pick(
        activeTargetDoc?.beat,
        activeTargetDoc?.tala,
        selectedCurationItem.beat,
        selectedCurationItem.tala,
      ),
      tempo: pick(activeTargetDoc?.tempo, selectedCurationItem.tempo),
      gentsPitchRaw: pick(
        activeTargetDoc?.gentsPitchRaw,
        activeTargetDoc?.gentsPitch?.raw,
        selectedCurationItem.gentsPitchRaw,
        selectedCurationItem.gentsPitch?.raw,
      ),
      ladiesPitchRaw: pick(
        activeTargetDoc?.ladiesPitchRaw,
        activeTargetDoc?.ladiesPitch?.raw,
        selectedCurationItem.ladiesPitchRaw,
        selectedCurationItem.ladiesPitch?.raw,
      ),
      firstLineSargam: pick(
        activeTargetDoc?.firstLineNotes?.sargam,
        selectedCurationItem.firstLineNotes?.sargam,
      ),
      meaning: pick(activeTargetDoc?.meaning, selectedCurationItem.meaning),
    });
  }, [activeTargetDoc, curationFormDirty, selectedCurationItem]);

  useEffect(() => {
    const candidates = selectedCurationItem?.matchCandidates ?? [];
    if (candidates.length === 0) return;

    for (const cand of candidates) {
      const targetId = cand.targetBhajanId;
      if (!targetId || fetchedTargetIdsRef.current.has(targetId)) continue;

      fetchedTargetIdsRef.current.add(targetId);
      setCandidateTargets((prev) => ({ ...prev, [targetId]: 'loading' }));
      void fetch(`/api/bhajans/${encodeURIComponent(targetId)}`, { cache: 'no-store' })
        .then(async (res) => {
          if (!res.ok) return null;
          const data = (await res.json()) as { bhajan?: Bhajan };
          return data.bhajan ?? null;
        })
        .catch(() => null)
        .then((bhajanDoc) => {
          if (!mountedRef.current) return;
          if (!bhajanDoc) {
            fetchedTargetIdsRef.current.delete(targetId);
          }
          setCandidateTargets((prev) => ({ ...prev, [targetId]: bhajanDoc }));
        });
    }
  }, [selectedCurationItem]);

  const reloadAll = async (explicitToken?: string | null) => {
    const token = explicitToken !== undefined ? explicitToken : await getCurrentFirebaseIdToken();
    const res = await fetch('/api/corrections', {
      cache: 'no-store',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!res.ok) return;
    const data = await res.json();
    setCorrections(data.corrections || []);
    setOutbox(data.outbox || []);
    setRevisions(data.revisions || []);
  };

  useEffect(() => {
    if (!cloudMode) {
      const e2eUser = getE2eLocalSessionUser(cloudMode);
      if (e2eUser && !e2eUser.isAdmin) {
        setIsAuthorizedAdmin(false);
        setAdminEmail(e2eUser.email);
      } else {
        setIsAuthorizedAdmin(true);
        if (e2eUser?.email) setAdminEmail(e2eUser.email);
      }
      setAuthResolved(true);
      return;
    }
    const fb = getFirebaseClientAuth();
    if (!fb) {
      setAuthResolved(true);
      setIsAuthorizedAdmin(false);
      return;
    }
    void consumeGoogleRedirectResult().then(({ error }) => {
      if (error) {
        setAuthError(
          formatFirebaseAuthError(error, {
            fallback: 'Google Sign-In failed',
            isCloud: cloudMode,
            hostname: typeof window !== 'undefined' ? window.location.hostname : undefined,
          }),
        );
      }
    });
    return onAuthStateChanged(fb.auth, async (u) => {
      const tokenResult = u ? await u.getIdTokenResult().catch(() => null) : null;
      const normalizedEmail = (u?.email || '').trim().toLowerCase();
      const authorized = Boolean(
        u &&
          !u.isAnonymous &&
          (tokenResult?.claims?.admin === true ||
            (normalizedEmail === ADMIN_EMAIL && u.emailVerified)),
      );
      setAdminEmail(u?.email ?? null);
      setIsAuthorizedAdmin(authorized || !cloudMode);
      setAuthResolved(true);

      if (u && (authorized || !cloudMode)) {
        try {
          const tok = await u.getIdToken();
          await reloadAll(tok);
        } catch {
          // Keep current state if token fetch fails
        }
      } else if (cloudMode) {
        setCorrections([]);
        setOutbox([]);
        setRevisions([]);
        setCurationItems([]);
        setPipelineRuns([]);
      }
    });
  }, [cloudMode]);

  const editedLines = useMemo(
    () =>
      editedLyricsText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean),
    [editedLyricsText],
  );

  const diff = useMemo(
    () =>
      selected
        ? computeLyricsDiff(
            Array.isArray(selected.originalLyrics) ? selected.originalLyrics : [],
            editedLines,
          )
        : null,
    [editedLines, selected],
  );

  const metadataEntries = useMemo(() => {
    if (!selected?.proposedMetadata) return [];
    const meta = selected.proposedMetadata;
    const labels: Array<[string, string | undefined]> = [
      ['Title', meta.title],
      ['Deity', meta.deity],
      ['Language', meta.language],
      ['Raga', meta.ragaName || meta.raga],
      ['Arohanam', meta.arohanam],
      ['Avarohanam', meta.avarohanam],
      ['Gents Pitch', meta.gentsPitchRaw],
      ['Ladies Pitch', meta.ladiesPitchRaw],
      ['Beat / Tala', meta.beat || meta.tala],
      ['Tempo', meta.tempo !== undefined ? String(meta.tempo) : undefined],
      ['First Line Sargam', meta.firstLineSargam],
      ['First Line Western (C)', meta.firstLineWestern],
      ['Notes Range', meta.notesRange],
      ['Sheet Music URL', meta.sheetMusicUrl],
      ['Meaning', meta.meaning],
      ['Notes', meta.notes],
    ];
    return labels.filter(([, val]) => Boolean(val && val.trim()));
  }, [selected?.proposedMetadata]);

  const handleDecision = async (action: 'approve' | 'request_info' | 'reject' | 'respond') => {
    if (!selected) return;
    setActionError(null);
    setBanner(null);

    if (action === 'respond' && !reviewNote.trim()) {
      setActionError('Please enter a response message for the contributor.');
      reviewNoteRef.current?.focus();
      return;
    }

    if (action === 'request_info' && !reviewNote.trim()) {
      setActionError(
        'Please enter a moderator question or note explaining what information you need from the contributor.',
      );
      reviewNoteRef.current?.focus();
      return;
    }

    if (action === 'reject' && !reviewNote.trim()) {
      setActionError(
        'Please enter a rejection reason explaining why this submission cannot be accepted.',
      );
      reviewNoteRef.current?.focus();
      return;
    }

    setActionBusy(true);
    try {
      const compactMeta: ProposedMetadataPatch = {};
      if (action === 'approve') {
        for (const [key, val] of Object.entries(editedMetadata)) {
          if (typeof val === 'string' && val.trim()) {
            (compactMeta as Record<string, string>)[key] = val.trim();
          }
        }
      }

      const token = await getCurrentFirebaseIdToken();
      const res = await fetch(`/api/corrections/${encodeURIComponent(selected.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          action,
          reviewNote,
          editedLyrics: action === 'approve' ? editedLines : undefined,
          editedMetadata:
            action === 'approve' && Object.keys(compactMeta).length > 0 ? compactMeta : undefined,
          reviewerEmail: adminEmail || ADMIN_EMAIL,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setActionError(json.error || 'Failed to update submission');
        setActionBusy(false);
        return;
      }

      if (action === 'approve' || action === 'reject' || action === 'request_info') {
        setSelectedId('');
      }
      await reloadAll(token);
      setBanner(
        action === 'approve'
          ? `Approved & published ${submissionTypeLabel(selected.submissionType)} for "${selected.bhajanTitle}". Thank-you confirmation sent to contributor and live catalog updated!`
          : action === 'reject'
            ? `Rejected "${selected.bhajanTitle}" with reason and sent feedback + reply link to ${selected.submitterEmail}.`
            : action === 'respond'
              ? `Sent response to contributor for "${selected.bhajanTitle}".`
              : `Sent follow-up question to ${selected.submitterEmail} for "${selected.bhajanTitle}" and moved it to Info Requested.`,
      );
      setActionBusy(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Network error updating submission');
      setActionBusy(false);
    }
  };

  const showCurationValidationError = (text: string, focusId?: string) => {
    setCurationError(text);
    setCurationNotice({ kind: 'error', text });
    if (focusId && typeof document !== 'undefined') {
      const el = document.getElementById(focusId);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el?.focus();
    }
  };

  const clearCurationNoticeIfError = () => {
    setCurationNotice((prev) => (prev?.kind === 'error' ? null : prev));
    setCurationError(null);
  };

  const renderInlineCurationNotice = () => {
    const notice =
      curationNotice || (curationError ? { kind: 'error' as const, text: curationError } : null);
    if (!notice) return null;
    return (
      <div
        role={notice.kind === 'error' ? 'alert' : 'status'}
        className={`curation-inline-alert ${
          notice.kind === 'error'
            ? 'curation-inline-alert-error'
            : 'curation-inline-alert-success'
        }`}
      >
        {notice.text}
      </div>
    );
  };

  const handleCurationAction = async (
    body: Record<string, unknown>,
    successMsg: string,
  ): Promise<boolean> => {
    const actionKind = body.action;
    const activeAction =
      actionKind === 'approve_merge' ||
      actionKind === 'keep_distinct' ||
      actionKind === 'publish_curated' ||
      actionKind === 'exclude_non_bhajan'
        ? actionKind
        : null;
    setActionBusy(true);
    setBusyAction(activeAction);
    setCurationError(null);
    setCurationNotice(null);
    setBanner(null);
    try {
      let token = await getCurrentFirebaseIdToken();
      if (cloudMode && !token) {
        token = await getCurrentFirebaseIdToken(true);
      }
      if (cloudMode && !token) {
        const msg = 'Your admin sign-in session is missing or expired. Please sign in again and retry.';
        setCurationError(msg);
        setCurationNotice({ kind: 'error', text: msg });
        return false;
      }

      const postAction = (authToken: string | null) =>
        fetch('/api/admin/curation', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify(body),
        });

      let res = await postAction(token);
      if (res.status === 401 && cloudMode) {
        const refreshed = await getCurrentFirebaseIdToken(true);
        if (refreshed) {
          token = refreshed;
          res = await postAction(token);
        }
      }

      const rawText = await res.text();
      let json: { error?: string } = {};
      try {
        json = rawText ? (JSON.parse(rawText) as { error?: string }) : {};
      } catch {
        json = {};
      }

      if (!res.ok) {
        const errMsg = json.error || `Curation action failed (HTTP ${res.status}).`;
        setCurationError(errMsg);
        setCurationNotice({ kind: 'error', text: errMsg });
        return false;
      }
      if (body.action === 'approve_merge' && typeof body.targetBhajanId === 'string') {
        const mergedTargetId = body.targetBhajanId;
        fetchedTargetIdsRef.current.delete(mergedTargetId);
        setCandidateTargets((prev) => {
          if (!(mergedTargetId in prev)) return prev;
          const next = { ...prev };
          delete next[mergedTargetId];
          return next;
        });
      }
      await loadCurationData(curationView, token);
      setCurationNotice({ kind: 'success', text: successMsg });
      setBanner(successMsg);
      return true;
    } catch (err) {
      const errMsg =
        err instanceof Error ? err.message : 'Network error during curation action.';
      setCurationError(errMsg);
      setCurationNotice({ kind: 'error', text: errMsg });
      return false;
    } finally {
      setActionBusy(false);
      setBusyAction(null);
    }
  };

  const postCurationJsonWithAuth = async (
    body: Record<string, unknown>,
  ): Promise<{ ok: boolean; json: Record<string, unknown>; status: number; token: string | null }> => {
    let token = await getCurrentFirebaseIdToken();
    if (cloudMode && !token) {
      token = await getCurrentFirebaseIdToken(true);
    }
    if (cloudMode && !token) {
      return {
        ok: false,
        status: 401,
        token: null,
        json: {
          error:
            'Your admin sign-in session is missing or expired. Please sign in again and retry.',
        },
      };
    }

    const doPost = (authToken: string | null) =>
      fetch('/api/admin/curation', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify(body),
      });

    let res = await doPost(token);
    if (res.status === 401 && cloudMode) {
      const refreshed = await getCurrentFirebaseIdToken(true);
      if (refreshed) {
        token = refreshed;
        res = await doPost(token);
      }
    }

    const rawText = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      json = {};
    }
    return { ok: res.ok, json, status: res.status, token };
  };

  const handleQuickSetTempo = async (item: Bhajan, tempo: CanonicalTempoValue) => {
    if (tempoSavingId || tempoBulkRunning) return;
    setTempoSavingId(item.id);
    setCurationError(null);
    setCurationNotice(null);
    try {
      const { ok, json, status } = await postCurationJsonWithAuth({
        action: 'set_tempo',
        bhajanId: item.id,
        tempo,
      });
      if (!ok) {
        const msg =
          typeof json.error === 'string'
            ? json.error
            : `Failed saving speed (HTTP ${status}).`;
        setCurationError(msg);
        setCurationNotice({ kind: 'error', text: msg });
        return;
      }
      setCurationItems((prev) => prev.filter((b) => b.id !== item.id));
      setTempoRemainingCount((prev) => Math.max(0, prev - 1));
      setCurationNotice({
        kind: 'success',
        text: `Marked "${item.title}" as ${tempo}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error updating cadence.';
      setCurationError(msg);
      setCurationNotice({ kind: 'error', text: msg });
    } finally {
      setTempoSavingId(null);
    }
  };

  const handleRescanMissingLyrics = async () => {
    if (rescanningMissingLyrics) return;
    setRescanningMissingLyrics(true);
    setCurationError(null);
    setCurationNotice(null);
    try {
      const { ok, json, status, token } = await postCurationJsonWithAuth({
        action: 'rescan_missing_lyrics',
        maxBatch: 250,
      });
      if (!ok) {
        const msg =
          typeof json.error === 'string'
            ? json.error
            : `Failed scanning missing lyrics (HTTP ${status}).`;
        setCurationError(msg);
        setCurationNotice({ kind: 'error', text: msg });
        return;
      }
      const scanned = typeof json.scannedCount === 'number' ? json.scannedCount : 0;
      const updated = typeof json.updatedCount === 'number' ? json.updatedCount : 0;
      const remaining = typeof json.remainingCount === 'number' ? json.remainingCount : missingLyricsRemainingCount;
      setMissingLyricsRemainingCount(remaining);
      await loadCurationData('missing_lyrics', token, { search: missingLyricsSearch });
      const msg = `Scanned ${scanned} missing-lyrics records · ${updated} Firestore flags synced (${remaining} in Missing Lyrics queue).`;
      setCurationNotice({ kind: 'success', text: msg });
      setBanner(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error scanning missing lyrics.';
      setCurationError(msg);
      setCurationNotice({ kind: 'error', text: msg });
    } finally {
      setRescanningMissingLyrics(false);
    }
  };

  const handleDefaultRemainingToMedium = async () => {
    if (tempoBulkRunning || tempoRemainingCount <= 0) return;
    const confirmed =
      typeof window === 'undefined' ||
      window.confirm(
        `Default all ${tempoRemainingCount} remaining unmarked vocal bhajans to "Medium" and sync the live search index?`,
      );
    if (!confirmed) return;

    setTempoBulkRunning(true);
    setCurationError(null);
    setCurationNotice(null);
    const startingTotal = tempoRemainingCount;
    let totalUpdated = 0;
    let remaining = startingTotal;
    setTempoBulkProgress({ updated: 0, total: startingTotal, remaining });

    try {
      let loops = 0;
      while (remaining > 0 && loops < 100) {
        loops++;
        const { ok, json, status } = await postCurationJsonWithAuth({
          action: 'default_unmarked_tempo_medium',
          maxBatch: 50,
        });
        if (!ok) {
          const msg =
            typeof json.error === 'string'
              ? json.error
              : `Batch default failed (HTTP ${status}).`;
          setCurationError(msg);
          setCurationNotice({ kind: 'error', text: msg });
          break;
        }
        const batchUpdated = Number(json.updatedCount || 0);
        remaining = Number(json.remainingCount ?? 0);
        totalUpdated += batchUpdated;
        setTempoRemainingCount(remaining);
        setTempoBulkProgress({
          updated: totalUpdated,
          total: Math.max(startingTotal, totalUpdated + remaining),
          remaining,
        });
        if (batchUpdated === 0) break;
      }

      await postCurationJsonWithAuth({ action: 'flush_search_index' });
      await loadCurationData('missing_tempo', undefined, { search: tempoSearch });
      setCurationNotice({
        kind: 'success',
        text: `Defaulted ${totalUpdated} unmarked bhajans to Medium and synced the search index.`,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Network error defaulting remaining cadence.';
      setCurationError(msg);
      setCurationNotice({ kind: 'error', text: msg });
    } finally {
      setTempoBulkRunning(false);
    }
  };

  const handleFlushSearchIndex = async () => {
    if (tempoIndexSyncing) return;
    setTempoIndexSyncing(true);
    setCurationError(null);
    setCurationNotice(null);
    try {
      const { ok, json, status } = await postCurationJsonWithAuth({
        action: 'flush_search_index',
      });
      if (!ok) {
        const msg =
          typeof json.error === 'string'
            ? json.error
            : `Index sync failed (HTTP ${status}).`;
        setCurationError(msg);
        setCurationNotice({ kind: 'error', text: msg });
        return;
      }
      setCurationNotice({
        kind: 'success',
        text: 'Search index shards synced with latest cadence updates.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error syncing search index.';
      setCurationError(msg);
      setCurationNotice({ kind: 'error', text: msg });
    } finally {
      setTempoIndexSyncing(false);
    }
  };

  const handleToggleTempoPreview = async (item: Bhajan) => {
    if (tempoPreviewId === item.id) {
      setTempoPreviewId(null);
      return;
    }
    setTempoPreviewId(item.id);
    if (item.recordings.length > 0 || item.id in tempoPreviewDocs) return;
    setTempoPreviewDocs((prev) => ({ ...prev, [item.id]: 'loading' }));
    try {
      const res = await fetch(`/api/bhajans/${encodeURIComponent(item.id)}`, { cache: 'no-store' });
      const data = res.ok ? ((await res.json()) as { bhajan?: Bhajan }) : {};
      if (mountedRef.current) {
        setTempoPreviewDocs((prev) => ({ ...prev, [item.id]: data.bhajan ?? null }));
      }
    } catch {
      if (mountedRef.current) {
        setTempoPreviewDocs((prev) => ({ ...prev, [item.id]: null }));
      }
    }
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'focusGroup')) {
      return;
    }
    const order: AdminTab[] = [
      'pending',
      'info_requested',
      'approved',
      'rejected',
      'outbox',
      'daily_curation',
      'pipeline_health',
      'center_requests',
      'swami_sketches',
      'picture_updates',
      'metrics',
      'app_feedback',
    ];
    const idx = order.indexOf(activeTab);
    if (e.key === 'ArrowRight') {
      const next = order[(idx + 1) % order.length];
      setActiveTab(next);
      document.getElementById(`admin-tab-${next}`)?.focus();
    } else if (e.key === 'ArrowLeft') {
      const prev = order[(idx - 1 + order.length) % order.length];
      setActiveTab(prev);
      document.getElementById(`admin-tab-${prev}`)?.focus();
    }
  };

  const canModerateSelected =
    selected?.status === 'pending' || selected?.status === 'info_requested';

  const handleAdminGoogleSignIn = async () => {
    setAuthError(null);
    try {
      const smartRes = await signInWithGoogleSmart();
      if (!smartRes.ok) {
        setAuthError({
          code: null,
          suggestLocalhost: false,
          suggestRedirect: false,
          message:
            'Firebase Web configuration is missing. Set NEXT_PUBLIC_FIREBASE_* keys before signing in.',
        });
      }
    } catch (err) {
      const formatted = formatFirebaseAuthError(err, {
        fallback: 'Google Sign-In failed',
        isCloud: cloudMode,
        hostname: typeof window !== 'undefined' ? window.location.hostname : undefined,
      });
      setAuthError(formatted);
      setBanner(formatted.message);
    }
  };

  return (
    <>
      <header className="top-header">
        <div className="top-header-inner">
          <Link href="/" className="brand-lockup">
            <span className="brand-mark" aria-hidden="true" />
            <span>
              <span className="brand-title">bhaJamISai Admin Moderation</span>
              <span className="brand-sub">
                Community Contributions Queue · Admin Notifications to {ADMIN_EMAIL}
              </span>
            </span>
          </Link>

          <div className="header-actions">
            {adminEmail ? (
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  const fb = getFirebaseClientAuth();
                  if (fb) await signOut(fb.auth);
                }}
              >
                {isAuthorizedAdmin ? `Admin: ${adminEmail}` : `Signed in: ${adminEmail}`} (Sign out)
              </button>
            ) : (
              <button
                type="button"
                className="btn"
                onClick={handleAdminGoogleSignIn}
              >
                Sign in with Google (Cloud Sync)
              </button>
            )}
            <Link href="/admin/picture-updates" className="btn">
              Picture Updates
            </Link>
            <Link href="/" className="btn btn-primary">
              Back to bhaJamISai
            </Link>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="portal-shell">
        {!isAuthorizedAdmin ? (
          <section className="card" style={{ maxWidth: '640px', marginInline: 'auto' }}>
            {!authResolved ? (
              <p className="field-hint" style={{ margin: 0 }}>
                Checking admin session…
              </p>
            ) : !adminEmail ? (
              <div style={{ display: 'grid', gap: '0.75rem' }}>
                <h1 style={{ margin: 0, fontSize: '1.3rem' }}>Admin Sign-In Required</h1>
                <p style={{ margin: 0, color: 'var(--muted)', fontSize: '0.92rem' }}>
                  Moderation and catalog curation are restricted to the verified admin account (
                  <strong>{ADMIN_EMAIL}</strong>).
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleAdminGoogleSignIn}
                  >
                    Sign in with Google
                  </button>
                  <Link href="/" className="btn">
                    Back to bhaJamISai
                  </Link>
                </div>
                {authError && (
                  <div
                    role="alert"
                    className="control-box"
                    style={{
                      borderColor: 'var(--danger)',
                      background: 'var(--danger-bg)',
                      color: 'var(--danger)',
                    }}
                  >
                    <p style={{ margin: 0, fontSize: '0.86rem', fontWeight: 600 }}>
                      {authError.message}
                    </p>
                    {(authError.suggestLocalhost || authError.suggestRedirect || authError.consoleSettingsUrl) && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.55rem' }}>
                        {authError.suggestLocalhost && typeof window !== 'undefined' && (
                          <a
                            className="btn btn-sm btn-primary"
                            href={`http://localhost:${window.location.port || '3000'}${window.location.pathname}${window.location.search}`}
                          >
                            Open on localhost
                          </a>
                        )}
                        {authError.consoleSettingsUrl && (
                          <a
                            className="btn btn-sm btn-primary"
                            href={authError.consoleSettingsUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Add Domain in Firebase Console
                          </a>
                        )}
                        {authError.suggestRedirect && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void signInWithGoogleRedirect()}
                          >
                            Use Redirect Sign-In
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div style={{ display: 'grid', gap: '0.75rem' }}>
                <h1 style={{ margin: 0, fontSize: '1.3rem' }}>Admin Access Restricted</h1>
                <p style={{ margin: 0, color: 'var(--muted)', fontSize: '0.92rem' }}>
                  Signed in as <strong>{adminEmail}</strong>. Only verified{' '}
                  <strong>{ADMIN_EMAIL}</strong> has admin privileges to view or moderate queues.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={async () => {
                      const fb = getFirebaseClientAuth();
                      if (fb) await signOut(fb.auth);
                    }}
                  >
                    Sign Out &amp; Switch Account
                  </button>
                  <Link href="/" className="btn">
                    Back to bhaJamISai
                  </Link>
                </div>
              </div>
            )}
          </section>
        ) : (
          <>
        {catalogStats && (
          <div className="stats-strip" aria-label="Admin Catalog Source Overview">
            {catalogVersion !== undefined && (
              <span className="badge">Catalog v{catalogVersion}</span>
            )}
            <span className="badge">Total Bhajans: {catalogStats.totalBhajans}</span>
            <span className="badge badge-verified">
              Sai Rhythms Enriched: {catalogStats.verifiedSaiRhythmsCount}
            </span>
            <span className="badge">
              BhajanDownloader (SSS Media): {catalogStats.bhajanDownloaderCount} MP3s
            </span>
            <span className="badge">RaviMp3 Archive: {catalogStats.raviMp3Count} MP3s</span>
            {(catalogStats.youtubeVideosCount ?? 0) > 0 && (
              <span className="badge">YouTube Videos: {catalogStats.youtubeVideosCount}</span>
            )}
            {(catalogStats.needsVerificationCount ?? 0) > 0 && (
              <span className="badge badge-pending">
                Needs Verification (Duplicates): {catalogStats.needsVerificationCount}
              </span>
            )}
            {tempoRemainingCount > 0 && (
              <span className="badge badge-pending">
                Missing Speed / Cadence: {tempoRemainingCount}
              </span>
            )}
            {missingLyricsRemainingCount > 0 && (
              <span className="badge">Missing Lyrics: {missingLyricsRemainingCount}</span>
            )}
          </div>
        )}
        <div className="stats-strip">
          <span className="badge badge-pending">
            Waiting for Approval: {pendingList.length}
          </span>
          <span className="badge badge-info-requested">
            Info Requested: {infoRequestedList.length}
          </span>
          <span className="badge badge-verified">Approved: {approvedList.length}</span>
          <span className="badge">Rejected: {rejectedList.length}</span>
          <span className="badge">Emails Dispatched: {outbox.length}</span>
          <span className="badge">Published Revisions: {revisions.length}</span>
        </div>

        {banner && (
          <div
            role="status"
            className="card"
            style={{
              marginBottom: '1rem',
              borderColor: 'var(--success)',
              background: 'var(--success-bg)',
              color: 'var(--success)',
              fontWeight: 600,
            }}
          >
            {banner}
          </div>
        )}

        <div className="card tabs-wrapper" style={{ marginBottom: '1.2rem' }}>
          <div
            className="tablist-scroller"
            {...({ focusgroup: 'tablist nomemory' } as Record<string, string>)}
            role="tablist"
            aria-label="Moderation Queue Views"
            onKeyDown={handleTabKeyDown}
          >
            <button
              id="admin-tab-pending"
              type="button"
              role="tab"
              aria-selected={activeTab === 'pending'}
              {...({ focusgroupstart: activeTab === 'pending' ? '' : undefined } as Record<
                string,
                string | undefined
              >)}
              onClick={() => setActiveTab('pending')}
            >
              Waiting for Approval ({pendingList.length})
            </button>
            <button
              id="admin-tab-info_requested"
              type="button"
              role="tab"
              aria-selected={activeTab === 'info_requested'}
              {...({ focusgroupstart: activeTab === 'info_requested' ? '' : undefined } as Record<
                string,
                string | undefined
              >)}
              onClick={() => setActiveTab('info_requested')}
            >
              Info Requested ({infoRequestedList.length})
            </button>
            <button
              id="admin-tab-approved"
              type="button"
              role="tab"
              aria-selected={activeTab === 'approved'}
              {...({ focusgroupstart: activeTab === 'approved' ? '' : undefined } as Record<
                string,
                string | undefined
              >)}
              onClick={() => setActiveTab('approved')}
            >
              Approved ({approvedList.length})
            </button>
            <button
              id="admin-tab-rejected"
              type="button"
              role="tab"
              aria-selected={activeTab === 'rejected'}
              {...({ focusgroupstart: activeTab === 'rejected' ? '' : undefined } as Record<
                string,
                string | undefined
              >)}
              onClick={() => setActiveTab('rejected')}
            >
              Rejected ({rejectedList.length})
            </button>
            <button
              id="admin-tab-outbox"
              type="button"
              role="tab"
              aria-selected={activeTab === 'outbox'}
              {...({ focusgroupstart: activeTab === 'outbox' ? '' : undefined } as Record<
                string,
                string | undefined
              >)}
              onClick={() => setActiveTab('outbox')}
            >
              Email Outbox ({outbox.length})
            </button>
            <button
              id="admin-tab-daily_curation"
              type="button"
              role="tab"
              aria-selected={activeTab === 'daily_curation'}
              {...({ focusgroupstart: activeTab === 'daily_curation' ? '' : undefined } as Record<
                string,
                string | undefined
              >)}
              onClick={() => setActiveTab('daily_curation')}
            >
              Daily Curation
              {(() => {
                const badges: string[] = [];
                if ((catalogStats?.needsVerificationCount ?? 0) > 0) {
                  badges.push(`${catalogStats!.needsVerificationCount} Doubt`);
                }
                if (tempoRemainingCount > 0) {
                  badges.push(`${tempoRemainingCount} Speed`);
                }
                return badges.length > 0 ? ` (${badges.join(' · ')})` : '';
              })()}
            </button>
            <button
              id="admin-tab-pipeline_health"
              type="button"
              role="tab"
              aria-selected={activeTab === 'pipeline_health'}
              {...({ focusgroupstart: activeTab === 'pipeline_health' ? '' : undefined } as Record<
                string,
                string | undefined
              >)}
              onClick={() => setActiveTab('pipeline_health')}
            >
              Pipeline Health
            </button>
            <button
              id="admin-tab-center_requests"
              type="button"
              role="tab"
              aria-selected={activeTab === 'center_requests'}
              {...({ focusgroupstart: activeTab === 'center_requests' ? '' : undefined } as Record<
                string,
                string | undefined
              >)}
              onClick={() => setActiveTab('center_requests')}
            >
              Center Requests
              {centerRequests.filter((r) => r.status === 'pending').length > 0
                ? ` (${centerRequests.filter((r) => r.status === 'pending').length})`
                : ''}
            </button>
            <button
              id="admin-tab-swami_sketches"
              type="button"
              role="tab"
              aria-selected={activeTab === 'swami_sketches'}
              {...({ focusgroupstart: activeTab === 'swami_sketches' ? '' : undefined } as Record<
                string,
                string | undefined
              >)}
              onClick={() => setActiveTab('swami_sketches')}
            >
              Swami Sketches
            </button>
            <button
              id="admin-tab-picture_updates"
              type="button"
              role="tab"
              aria-selected={activeTab === 'picture_updates'}
              {...({ focusgroupstart: activeTab === 'picture_updates' ? '' : undefined } as Record<
                string,
                string | undefined
              >)}
              onClick={() => setActiveTab('picture_updates')}
            >
              Picture Updates
            </button>
            <button
              id="admin-tab-metrics"
              type="button"
              role="tab"
              aria-selected={activeTab === 'metrics'}
              {...({ focusgroupstart: activeTab === 'metrics' ? '' : undefined } as Record<
                string,
                string | undefined
              >)}
              onClick={() => setActiveTab('metrics')}
            >
              Metrics
            </button>
            <button
              id="admin-tab-app_feedback"
              type="button"
              role="tab"
              aria-selected={activeTab === 'app_feedback'}
              {...({ focusgroupstart: activeTab === 'app_feedback' ? '' : undefined } as Record<
                string,
                string | undefined
              >)}
              onClick={() => setActiveTab('app_feedback')}
            >
              App Feedback{newFeedbackCount > 0 ? ` (${newFeedbackCount})` : ''}
            </button>
          </div>

          {(['pending', 'info_requested', 'approved', 'rejected'] as const).map((tabKey) => {
            const rows =
              tabKey === 'pending'
                ? pendingList
                : tabKey === 'info_requested'
                  ? infoRequestedList
                  : tabKey === 'approved'
                    ? approvedList
                    : rejectedList;
            return (
              <div
                key={tabKey}
                role="tabpanel"
                aria-labelledby={`admin-tab-${tabKey}`}
                hidden={activeTab !== tabKey ? ('until-found' as unknown as boolean) : false}
                tabIndex={activeTab === tabKey ? 0 : undefined}
              >
                <div className="tabpanel-inner">
                  {rows.length === 0 ? (
                    <p style={{ color: 'var(--muted)' }}>
                      No submissions in "{tabKey.replace('_', ' ')}" state right now.
                    </p>
                  ) : (
                    <div
                      tabIndex={0}
                      role="region"
                      aria-labelledby={`queue-caption-${tabKey}`}
                      className="table-wrapper"
                    >
                      <table className="mod-table">
                        <caption id={`queue-caption-${tabKey}`}>
                          {tabKey === 'pending'
                            ? 'Submissions Waiting for Admin Approval'
                            : tabKey === 'info_requested'
                              ? 'Submissions Awaiting Contributor Clarification'
                              : `${tabKey.toUpperCase()} Submissions`}
                        </caption>
                        <thead>
                          <tr>
                            <th>Bhajan</th>
                            <th>Type &amp; Status</th>
                            <th>Contributor</th>
                            <th>Reason / Source</th>
                            <th>Submitted</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((item) => (
                            <tr
                              key={item.id}
                              data-selected={selected?.id === item.id ? 'true' : undefined}
                              onClick={() => setSelectedId(item.id)}
                              style={{ cursor: 'pointer' }}
                            >
                              <th>
                                <button
                                  type="button"
                                  style={{
                                    background: 'none',
                                    border: 0,
                                    padding: 0,
                                    textAlign: 'left',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                  }}
                                  onClick={() => setSelectedId(item.id)}
                                >
                                  {item.bhajanTitle}
                                </button>
                                <div
                                  style={{
                                    fontSize: '0.75rem',
                                    color: 'var(--muted)',
                                    fontWeight: 400,
                                  }}
                                >
                                  {item.script}
                                  {item.alternateScriptKind ? ` · ${item.alternateScriptKind}` : ''}
                                  {item.audioSubmission ? ' · 🎵 Audio attached' : ''}
                                  {item.contributorReply ? ' · 💬 Reply received' : ''}
                                </div>
                              </th>
                              <td>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                                  <span className="badge badge-type">
                                    {submissionTypeLabel(item.submissionType)}
                                  </span>
                                  <span
                                    className={`badge ${
                                      item.status === 'approved'
                                        ? 'badge-verified'
                                        : item.status === 'pending'
                                          ? 'badge-pending'
                                          : item.status === 'info_requested'
                                            ? 'badge-info-requested'
                                            : ''
                                    }`}
                                  >
                                    {item.status === 'pending' ? 'waiting_approval' : item.status}
                                  </span>
                                </div>
                              </td>
                              <td>
                                <div>
                                  {item.submitterName}
                                  {isUniversalSairamSubmission(item) && (
                                    <>
                                      {' '}
                                      <span className="badge badge-type">Anonymous</span>
                                    </>
                                  )}
                                </div>
                                <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                                  {isUniversalSairamSubmission(item)
                                    ? 'Universal Sairam (No email)'
                                    : item.submitterEmail}
                                </div>
                              </td>
                              <td>{item.reasonOrSource}</td>
                              <td style={{ whiteSpace: 'nowrap', fontSize: '0.8rem' }} suppressHydrationWarning>
                                {new Date(item.createdAt).toLocaleString()}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          <div
            role="tabpanel"
            aria-labelledby="admin-tab-outbox"
            hidden={activeTab !== 'outbox' ? ('until-found' as unknown as boolean) : false}
            tabIndex={activeTab === 'outbox' ? 0 : undefined}
          >
            <div className="tabpanel-inner">
              <p className="field-hint" style={{ marginBottom: '0.85rem' }}>
                Every submission and moderator follow-up email (to <strong>{ADMIN_EMAIL}</strong>{' '}
                or the contributor) is prepared for live email delivery and mirrored here in dev.
              </p>
              <div style={{ display: 'grid', gap: '1rem' }}>
                {outbox.map((mail) => (
                  <article key={mail.id} className="control-box">
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'space-between',
                        gap: '0.5rem',
                        marginBottom: '0.6rem',
                      }}
                    >
                      <div>
                        <strong>To:</strong> {mail.to} · <strong>Subject:</strong> {mail.subject}
                      </div>
                      <span className="badge">{mail.transport}</span>
                    </div>
                    <iframe
                      title={`Email preview: ${mail.subject}`}
                      sandbox=""
                      srcDoc={mail.htmlBody}
                      style={{
                        width: '100%',
                        minHeight: '220px',
                        background: '#ffffff',
                        borderRadius: '10px',
                        border: '1px solid var(--border)',
                        display: 'block',
                      }}
                    />
                  </article>
                ))}
              </div>
            </div>
          </div>

          {/* Daily Curation Workbench */}
          <div
            role="tabpanel"
            aria-labelledby="admin-tab-daily_curation"
            hidden={activeTab !== 'daily_curation' ? ('until-found' as unknown as boolean) : false}
            tabIndex={activeTab === 'daily_curation' ? 0 : undefined}
          >
            <div className="tabpanel-inner">
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: '0.5rem',
                  marginBottom: '1rem',
                }}
              >
                {(
                  [
                    [
                      'needs_verification',
                      (catalogStats?.needsVerificationCount ?? 0) > 0
                        ? `Needs Verification (Doubt · ${catalogStats!.needsVerificationCount})`
                        : 'Needs Verification (Doubt)',
                    ],
                    [
                      'missing_lyrics',
                      missingLyricsRemainingCount > 0
                        ? `Missing Lyrics (${missingLyricsRemainingCount})`
                        : 'Missing Lyrics',
                    ],
                    [
                      'missing_tempo',
                      tempoRemainingCount > 0
                        ? `Tempo / Cadence (${tempoRemainingCount})`
                        : 'Tempo / Cadence',
                    ],
                    ['ambiguous_long', 'Ambiguous >6.5m'],
                    ['duplicate_log', 'Duplicate Clearance Log'],
                  ] as const
                ).map(([vKey, vLabel]) => (
                  <button
                    key={vKey}
                    type="button"
                    className={`btn btn-sm ${curationView === vKey ? 'btn-primary' : ''}`}
                    onClick={() => setCurationView(vKey)}
                  >
                    {vLabel}
                  </button>
                ))}
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={curationLoading}
                  onClick={() => void loadCurationData(curationView)}
                  style={{ marginLeft: 'auto' }}
                >
                  {curationLoading ? 'Refreshing…' : '↻ Refresh'}
                </button>
              </div>

              {curationError && (
                <p role="alert" style={{ color: 'var(--danger)', fontSize: '0.88rem' }}>
                  {curationError}
                </p>
              )}

              {curationView === 'missing_tempo' ? (
                <div style={{ display: 'grid', gap: '0.85rem' }}>
                  <div className="tempo-queue-toolbar">
                    <div className="tempo-queue-search-wrap">
                      <label htmlFor="tempo-queue-search" className="tempo-sr-only">
                        Filter unmarked bhajans by title, deity, or raga
                      </label>
                      <input
                        id="tempo-queue-search"
                        type="search"
                        className="input-control"
                        placeholder="Filter unmarked bhajans by title, deity, or raga..."
                        value={tempoSearch}
                        onChange={(e) => setTempoSearch(e.target.value)}
                      />
                    </div>
                    <div className="tempo-queue-toolbar-actions">
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={tempoBulkRunning || tempoRemainingCount === 0}
                        onClick={handleDefaultRemainingToMedium}
                      >
                        {tempoBulkRunning
                          ? 'Defaulting to Medium…'
                          : `Default Remaining (${tempoRemainingCount}) to Medium`}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={tempoIndexSyncing || tempoBulkRunning}
                        onClick={handleFlushSearchIndex}
                      >
                        {tempoIndexSyncing ? 'Syncing Index…' : 'Sync Search Index Now'}
                      </button>
                    </div>
                  </div>

                  <p className="field-hint" style={{ margin: 0 }}>
                    Quick Cadence Buttons:{' '}
                    {CANONICAL_TEMPO_OPTIONS.map((o) => `${o.shortCode} = ${o.label}`).join(' · ')}.
                    All unmarked vocal bhajans can be defaulted to Medium after your review run.
                  </p>

                  {tempoBulkProgress && (
                    <div className="tempo-progress-box" role="status" aria-live="polite">
                      <div className="tempo-progress-meta">
                        <span>
                          Updated <strong>{tempoBulkProgress.updated}</strong> · Remaining{' '}
                          <strong>{tempoBulkProgress.remaining}</strong>
                        </span>
                      </div>
                      <progress
                        className="tempo-progress-bar"
                        max={Math.max(1, tempoBulkProgress.total)}
                        value={tempoBulkProgress.updated}
                        aria-label="Bulk default to Medium progress"
                      />
                    </div>
                  )}

                  {renderInlineCurationNotice()}

                  {curationLoading ? (
                    <p className="field-hint">Loading Tempo / Cadence queue…</p>
                  ) : curationItems.length === 0 ? (
                    <p style={{ color: 'var(--muted)' }}>
                      {tempoSearch.trim()
                        ? `No unmarked bhajans matched "${tempoSearch.trim()}".`
                        : 'All vocal bhajans now have a canonical cadence / speed assigned.'}
                    </p>
                  ) : (
                    <>
                      <div className="tempo-queue-list">
                        {curationItems.map((item) => {
                          const savingThis = tempoSavingId === item.id;
                          const previewOpen = tempoPreviewId === item.id;
                          const cachedPreview = tempoPreviewDocs[item.id];
                          const previewLoading = cachedPreview === 'loading';
                          const resolvedPreview =
                            item.recordings.length > 0
                              ? item
                              : cachedPreview && cachedPreview !== 'loading'
                                ? cachedPreview
                                : null;
                          const audioRec =
                            resolvedPreview?.recordings.find((r) =>
                              Boolean(r.youtubeVideoId || r.externalUrl || r.localPath),
                            ) ?? resolvedPreview?.recordings[0];
                          return (
                            <article key={item.id} className="tempo-queue-row">
                              <div className="tempo-queue-meta">
                                <div className="tempo-queue-title-line">
                                  <strong>{item.title}</strong>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={() => void handleToggleTempoPreview(item)}
                                  >
                                    {previewOpen ? 'Hide Audio' : '▶ Listen'}
                                  </button>
                                </div>
                                <div className="tempo-queue-sub">
                                  {[
                                    item.deity,
                                    item.raga?.name,
                                    item.beat,
                                    item.language,
                                    item.id,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </div>
                                {previewOpen && (
                                  <div style={{ marginTop: '0.45rem' }}>
                                    {previewLoading ? (
                                      <p className="field-hint" style={{ margin: 0 }}>
                                        Loading audio preview…
                                      </p>
                                    ) : audioRec?.youtubeVideoId ? (
                                      <YouTubeSegmentPlayer
                                        videoId={audioRec.youtubeVideoId}
                                        title={audioRec.label}
                                        startSec={audioRec.startSec}
                                        endSec={audioRec.endSec}
                                        embeddable={audioRec.embeddable}
                                      />
                                    ) : audioRec?.externalUrl ? (
                                      <audio
                                        controls
                                        preload="metadata"
                                        src={audioRec.externalUrl}
                                        style={{ width: '100%' }}
                                      />
                                    ) : (
                                      <p className="field-hint" style={{ margin: 0 }}>
                                        No playable cloud audio linked yet for this bhajan.
                                      </p>
                                    )}
                                  </div>
                                )}
                              </div>
                              <div className="tempo-btn-group" role="group" aria-label={`Cadence choices for ${item.title}`}>
                                {CANONICAL_TEMPO_OPTIONS.map((opt) => (
                                  <button
                                    key={opt.value}
                                    type="button"
                                    className="btn btn-sm tempo-quick-btn"
                                    title={opt.label}
                                    aria-label={`${opt.shortCode} — Set ${item.title} to ${opt.label}`}
                                    disabled={savingThis || tempoBulkRunning}
                                    onClick={() => handleQuickSetTempo(item, opt.value)}
                                  >
                                    {savingThis ? '…' : opt.shortCode}
                                  </button>
                                ))}
                              </div>
                            </article>
                          );
                        })}
                      </div>

                      {tempoNextCursor && (
                        <div>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={curationLoading || tempoBulkRunning}
                            onClick={() =>
                              void loadCurationData('missing_tempo', undefined, {
                                search: tempoSearch,
                                cursor: tempoNextCursor,
                                append: true,
                              })
                            }
                          >
                            Load next 50 bhajans
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              ) : curationLoading ? (
                <p className="field-hint">Loading curation queue…</p>
              ) : curationView === 'duplicate_log' ? (
                <div style={{ display: 'grid', gap: '0.85rem' }}>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '0.6rem',
                    }}
                  >
                    <p className="field-hint" style={{ margin: 0 }}>
                      {duplicateLog.length} logged decisions (
                      {duplicateLog.filter((e) => e.decision === 'merged').length} merged ·{' '}
                      {duplicateLog.filter((e) => e.decision === 'kept_distinct').length} kept distinct). Local reviews are mirrored to <code>apps/web/data/duplicate-clearance-log.jsonl</code> for offline learning.
                    </p>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={duplicateLog.length === 0}
                      onClick={() => {
                        const jsonl = duplicateLog.map((row) => JSON.stringify(row)).join('\n') + '\n';
                        const blob = new Blob([jsonl], { type: 'application/x-ndjson' });
                        const url = URL.createObjectURL(blob);
                        const link = document.createElement('a');
                        link.href = url;
                        link.download = 'duplicate-clearance-log.jsonl';
                        link.click();
                        URL.revokeObjectURL(url);
                      }}
                    >
                      Download Log (.jsonl)
                    </button>
                  </div>
                  {duplicateLog.length === 0 ? (
                    <p style={{ color: 'var(--muted)' }}>
                      No duplicate review decisions recorded yet. Review pairs in &quot;Needs Verification (Doubt)&quot; to build the clearance log.
                    </p>
                  ) : (
                    <div className="table-wrapper">
                      <table className="mod-table">
                        <thead>
                          <tr>
                            <th scope="col">Decision</th>
                            <th scope="col">Target ← Source</th>
                            <th scope="col">Signal &amp; Score</th>
                            <th scope="col">Difference Note / Default Version</th>
                            <th scope="col">Decided At</th>
                          </tr>
                        </thead>
                        <tbody>
                          {duplicateLog.map((entry) => (
                            <tr key={entry.id}>
                              <td>
                                <span
                                  className={`badge ${
                                    entry.decision === 'merged'
                                      ? 'badge-verified'
                                      : 'badge-info-requested'
                                  }`}
                                >
                                  {entry.decision === 'merged' ? 'Merged' : 'Kept Distinct'}
                                </span>
                              </td>
                              <th>
                                <div>{entry.targetTitle}</div>
                                <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                                  ← {entry.sourceTitle} (<code>{entry.sourceBhajanId}</code>)
                                </div>
                              </th>
                              <td style={{ fontSize: '0.82rem' }}>
                                {typeof entry.candidateScore === 'number'
                                  ? `${(entry.candidateScore * 100).toFixed(1)}%`
                                  : '—'}
                                {entry.candidateReason ? (
                                  <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                                    {entry.candidateReason}
                                  </div>
                                ) : null}
                              </td>
                              <td style={{ fontSize: '0.84rem' }}>
                                {entry.decision === 'kept_distinct' ? (
                                  <span>{entry.adminNote || <em>(No explanation entered)</em>}</span>
                                ) : (
                                  <span>
                                    Default: <code>{entry.defaultRecordingId || 'none'}</code>
                                    {typeof entry.combinedRecordingCount === 'number'
                                      ? ` (${entry.combinedRecordingCount} media total)`
                                      : ''}
                                  </span>
                                )}
                              </td>
                              <td style={{ whiteSpace: 'nowrap', fontSize: '0.8rem' }}>
                                {entry.decidedAt}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ) : curationItems.length === 0 ? (
                <>
                  {curationView === 'missing_lyrics' && (
                    <div className="tempo-queue-toolbar" style={{ marginBottom: '0.85rem' }}>
                      <div className="tempo-queue-search-wrap">
                        <label htmlFor="missing-lyrics-search" className="tempo-sr-only">
                          Filter missing-lyrics bhajans by title, deity, raga, or id
                        </label>
                        <input
                          id="missing-lyrics-search"
                          type="search"
                          className="input-control"
                          placeholder="Filter missing-lyrics bhajans by title, deity, raga, or id..."
                          value={missingLyricsSearch}
                          onChange={(e) => setMissingLyricsSearch(e.target.value)}
                        />
                      </div>
                      <div className="tempo-queue-toolbar-actions">
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={rescanningMissingLyrics || curationLoading}
                          onClick={handleRescanMissingLyrics}
                        >
                          {rescanningMissingLyrics ? 'Scanning…' : '↻ Scan All Missing Lyrics'}
                        </button>
                      </div>
                    </div>
                  )}
                  <p style={{ color: 'var(--muted)' }}>
                    {curationView === 'missing_lyrics' && missingLyricsSearch.trim()
                      ? `No missing-lyrics bhajans matched "${missingLyricsSearch.trim()}".`
                      : `No items waiting in "${curationView.replace('_', ' ')}".`}
                  </p>
                </>
              ) : (
                <>
                  {curationView === 'missing_lyrics' && (
                    <div style={{ display: 'grid', gap: '0.65rem', marginBottom: '0.85rem' }}>
                      <div className="tempo-queue-toolbar">
                        <div className="tempo-queue-search-wrap">
                          <label htmlFor="missing-lyrics-search" className="tempo-sr-only">
                            Filter missing-lyrics bhajans by title, deity, raga, or id
                          </label>
                          <input
                            id="missing-lyrics-search"
                            type="search"
                            className="input-control"
                            placeholder="Filter missing-lyrics bhajans by title, deity, raga, or id..."
                            value={missingLyricsSearch}
                            onChange={(e) => setMissingLyricsSearch(e.target.value)}
                          />
                        </div>
                        <div className="tempo-queue-toolbar-actions">
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            disabled={rescanningMissingLyrics || curationLoading}
                            onClick={handleRescanMissingLyrics}
                          >
                            {rescanningMissingLyrics ? 'Scanning…' : '↻ Scan All Missing Lyrics'}
                          </button>
                        </div>
                      </div>
                      {renderInlineCurationNotice()}
                      <p className="field-hint" style={{ margin: 0 }}>
                        Showing {curationItems.length} of {missingLyricsRemainingCount || curationItems.length} missing-lyrics vocal bhajans. Select any row below to enter script, lyrics, meaning &amp; metadata and publish live.
                      </p>
                    </div>
                  )}

                  <div className="table-wrapper" style={{ marginBottom: '1rem' }}>
                    <table className="mod-table">
                      <thead>
                        <tr>
                          <th>Title</th>
                          <th>Status</th>
                          <th>Missing Fields</th>
                          <th>Recordings</th>
                        </tr>
                      </thead>
                      <tbody>
                        {curationItems.map((item) => (
                          <tr
                            key={item.id}
                            data-selected={selectedCurationItem?.id === item.id ? 'true' : undefined}
                            onClick={() => setSelectedCurationId(item.id)}
                            style={{ cursor: 'pointer' }}
                          >
                            <th>
                              <strong>{item.title}</strong>
                              <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                                <code>{item.id}</code>
                              </div>
                            </th>
                            <td>
                              <span className="badge badge-pending">
                                {item.matchStatus || (item.lyricsMissing ? 'missing_lyrics' : 'open')}
                              </span>
                            </td>
                            <td style={{ fontSize: '0.8rem' }}>
                              {(item.missingFields || []).join(', ') || 'none'}
                            </td>
                            <td>{item.recordings.length}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {curationView === 'missing_lyrics' && missingLyricsNextCursor && (
                    <div style={{ marginBottom: '1rem' }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={curationLoading || rescanningMissingLyrics}
                        onClick={() =>
                          void loadCurationData('missing_lyrics', undefined, {
                            search: missingLyricsSearch,
                            cursor: missingLyricsNextCursor,
                            append: true,
                          })
                        }
                      >
                        {curationLoading ? 'Loading…' : 'Load next 25 bhajans'}
                      </button>
                    </div>
                  )}

                  {selectedCurationItem && (
                    <div className="control-box">
                      <h3 style={{ marginTop: 0 }}>{selectedCurationItem.title}</h3>
                      {selectedCurationItem.recordings.find((r) => r.youtubeVideoId) ? (
                        (() => {
                          const ytRec = selectedCurationItem.recordings.find(
                            (r) => r.youtubeVideoId,
                          )!;
                          return (
                            <div style={{ marginBottom: '1rem' }}>
                              <YouTubeSegmentPlayer
                                videoId={ytRec.youtubeVideoId!}
                                title={ytRec.label}
                                startSec={ytRec.startSec}
                                endSec={ytRec.endSec}
                                embeddable={ytRec.embeddable}
                              />
                            </div>
                          );
                        })()
                      ) : selectedCurationItem.recordings[0]?.externalUrl ? (
                        <audio
                          controls
                          preload="metadata"
                          src={selectedCurationItem.recordings[0].externalUrl}
                          style={{ width: '100%', marginBottom: '1rem' }}
                        />
                      ) : null}

                      {activeCandidate && (() => {
                        const cand = activeCandidate;
                        const pairKey = `${selectedCurationItem.id}::${cand.targetBhajanId}`;
                        const targetLoaded = activeTargetLoaded;
                        const targetDoc = activeTargetDoc;

                        const combinedMap = new Map<
                          string,
                          { rec: RecordingSource; origin: string }
                        >();
                        const recDedupKey = (rec: RecordingSource) =>
                          rec.youtubeVideoId
                            ? `yt:${rec.youtubeVideoId}`
                            : rec.externalUrl || rec.localPath || rec.id;

                        for (const rec of targetDoc?.recordings ?? []) {
                          const k = recDedupKey(rec);
                          if (!combinedMap.has(k)) {
                            combinedMap.set(k, { rec, origin: 'Keep Target' });
                          }
                        }
                        for (const rec of selectedCurationItem.recordings ?? []) {
                          const k = recDedupKey(rec);
                          const existing = combinedMap.get(k);
                          if (!existing) {
                            combinedMap.set(k, { rec, origin: 'Incoming Duplicate' });
                          } else if (existing.origin === 'Keep Target') {
                            existing.origin = 'Keep Target & Incoming (Shared)';
                          }
                        }
                        const combinedRecordings = Array.from(combinedMap.values());
                        const chosenDefaultId = selectedDefaultRecByPair[pairKey] || '';
                        const distinctReason = distinctReasonByPair[pairKey] || '';
                        const reasonInputId = `distinct-reason-${pairKey}`;
                        const firstRadioId = combinedRecordings[0]
                          ? `merge-def-${pairKey}-${combinedRecordings[0].rec.id}`
                          : undefined;
                        const canApproveMerge = !actionBusy && targetLoaded;
                        const targetLines = targetDoc?.lyricsSets?.[0]?.lines ?? [];
                        const sourceLines = selectedCurationItem.lyricsSets?.[0]?.lines ?? [];

                        return (
                          <div style={{ marginBottom: '1rem' }}>
                            <div className="control-label">
                              Duplicate Resolution ({candidateList.length > 1 ? `${candidateList.length} candidate options` : '1 canonical target'})
                            </div>

                            <div className="merge-candidate-card">
                              {candidateList.length > 1 && (
                                <div className="merge-candidate-tabs" role="group" aria-label="Choose candidate target bhajan">
                                  {candidateList.map((opt, idx) => (
                                    <button
                                      key={opt.targetBhajanId}
                                      type="button"
                                      className={`btn btn-sm ${idx === safeCandidateIdx ? 'btn-primary' : ''}`}
                                      aria-pressed={idx === safeCandidateIdx}
                                      onClick={() => setSelectedCandidateIdx(idx)}
                                    >
                                      Option {idx + 1}: {opt.targetTitle} ({(opt.score * 100).toFixed(0)}%)
                                    </button>
                                  ))}
                                </div>
                              )}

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
                                  <strong>{cand.targetTitle}</strong>{' '}
                                  <code style={{ fontSize: '0.78rem' }}>{cand.targetBhajanId}</code> (
                                  {(cand.score * 100).toFixed(1)}% · {cand.reason})
                                </div>
                                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-success"
                                    disabled={!canApproveMerge}
                                    title={
                                      combinedRecordings.length > 0 && !chosenDefaultId
                                        ? 'Select a Default Version below before approving merge'
                                        : undefined
                                    }
                                    onClick={() => {
                                      if (combinedRecordings.length > 0 && !chosenDefaultId) {
                                        showCurationValidationError(
                                          'Select a Default Version for Stream below before approving merge.',
                                          firstRadioId,
                                        );
                                        return;
                                      }
                                      void handleCurationAction(
                                        {
                                          action: 'approve_merge',
                                          sourceBhajanId: selectedCurationItem.id,
                                          targetBhajanId: cand.targetBhajanId,
                                          defaultRecordingId: chosenDefaultId || undefined,
                                          videoId:
                                            selectedCurationItem.recordings[0]?.youtubeVideoId,
                                          saveAliasTitle: selectedCurationItem.title,
                                          lyricsText: curatedLyricsText,
                                          script: curatedScript,
                                          metadata: curatedMeta,
                                        },
                                        `Merged "${selectedCurationItem.title}" into "${cand.targetTitle}" and saved alias.`,
                                      );
                                    }}
                                  >
                                    {busyAction === 'approve_merge'
                                      ? 'Merging & Saving…'
                                      : 'Approve Merge & Save Alias'}
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    disabled={actionBusy}
                                    title={
                                      !distinctReason.trim()
                                        ? 'Explain what makes these two bhajans different below before marking Keep Distinct'
                                        : undefined
                                    }
                                    onClick={() => {
                                      const noteText = distinctReason.trim();
                                      if (!noteText) {
                                        showCurationValidationError(
                                          'Explain what makes these two bhajans different in the box below before clicking Keep Distinct.',
                                          reasonInputId,
                                        );
                                        return;
                                      }
                                      void handleCurationAction(
                                        {
                                          action: 'keep_distinct',
                                          sourceBhajanId: selectedCurationItem.id,
                                          candidateBhajanId: cand.targetBhajanId,
                                          note: noteText,
                                        },
                                        `Recorded "${selectedCurationItem.title}" != "${cand.targetTitle}" in doNotMergePairs and clearance log.`,
                                      ).then((ok) => {
                                        if (!ok) return;
                                        setDistinctReasonByPair((prev) => {
                                          const next = { ...prev };
                                          delete next[pairKey];
                                          return next;
                                        });
                                      });
                                    }}
                                  >
                                    {busyAction === 'keep_distinct' ? 'Saving…' : 'Keep Distinct'}
                                  </button>
                                </div>
                              </div>

                              {renderInlineCurationNotice()}

                              <div className="merge-compare-grid">
                                <div className="merge-compare-col">
                                  <div className="merge-compare-heading">
                                    <span>Keep Target</span>
                                    <span className="badge badge-verified">
                                      {targetDoc?.metadataSource || 'loading'}
                                    </span>
                                  </div>
                                  {!targetLoaded ? (
                                    <p className="field-hint" style={{ margin: 0 }}>
                                      Loading target details &amp; lyrics…
                                    </p>
                                  ) : !targetDoc ? (
                                    <p className="field-hint" style={{ margin: 0, color: 'var(--danger)' }}>
                                      Target bhajan could not be loaded (it may already have been merged or removed).
                                    </p>
                                  ) : (
                                    <>
                                      <div className="field-hint" style={{ margin: 0 }}>
                                        <strong>{targetDoc.title}</strong> ·{' '}
                                        {[
                                          targetDoc.deity && `Deity: ${targetDoc.deity}`,
                                          targetDoc.raga?.name && `Raga: ${targetDoc.raga.name}`,
                                          (targetDoc.beat || targetDoc.tala) &&
                                            `Beat: ${targetDoc.beat || targetDoc.tala}`,
                                          targetDoc.gentsPitchRaw && `Gents: ${targetDoc.gentsPitchRaw}`,
                                        ]
                                          .filter(Boolean)
                                          .join(' · ') || 'No metadata yet'}
                                      </div>
                                      <div className="merge-lyrics-preview">
                                        {targetLines.length > 0 ? (
                                          targetLines.map((ln, i) => (
                                            <div key={`t-ln-${i}`}>{ln}</div>
                                          ))
                                        ) : (
                                          <span className="field-hint">
                                            No lyrics on target yet — add them below before merging.
                                          </span>
                                        )}
                                      </div>
                                    </>
                                  )}
                                </div>

                                <div className="merge-compare-col">
                                  <div className="merge-compare-heading">
                                    <span>Incoming Duplicate</span>
                                    <span className="badge">{selectedCurationItem.metadataSource}</span>
                                  </div>
                                  <div className="field-hint" style={{ margin: 0 }}>
                                    <strong>{selectedCurationItem.title}</strong> ·{' '}
                                    {[
                                      selectedCurationItem.deity &&
                                        `Deity: ${selectedCurationItem.deity}`,
                                      selectedCurationItem.raga?.name &&
                                        `Raga: ${selectedCurationItem.raga.name}`,
                                      (selectedCurationItem.beat || selectedCurationItem.tala) &&
                                        `Beat: ${selectedCurationItem.beat || selectedCurationItem.tala}`,
                                    ]
                                      .filter(Boolean)
                                      .join(' · ') || 'No metadata yet'}
                                  </div>
                                  <div className="merge-lyrics-preview">
                                    {sourceLines.length > 0 ? (
                                      sourceLines.map((ln, i) => (
                                        <div key={`s-ln-${i}`}>{ln}</div>
                                      ))
                                    ) : (
                                      <span className="field-hint">
                                        No lyrics on incoming stub
                                        {targetLines.length > 0
                                          ? ' — Target lyrics will be kept automatically.'
                                          : ' — edit below before approving or publishing.'}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {!targetLoaded ? (
                                <p className="field-hint" style={{ margin: 0 }}>
                                  Fetching target audio/video versions…
                                </p>
                              ) : (
                                combinedRecordings.length > 0 && (
                                  <fieldset className="merge-default-fieldset">
                                    <legend className="merge-default-legend">
                                      Select Default Version for Stream (Required) — all other recordings remain available under More Versions
                                    </legend>
                                    <div className="merge-default-list">
                                      {combinedRecordings.map(({ rec, origin }) => {
                                        const radioId = `merge-def-${pairKey}-${rec.id}`;
                                        const isYt = Boolean(rec.youtubeVideoId);
                                        const durMin =
                                          typeof rec.durationSec === 'number' && rec.durationSec > 0
                                            ? `${Math.floor(rec.durationSec / 60)}:${String(rec.durationSec % 60).padStart(2, '0')}`
                                            : null;
                                        return (
                                          <div key={rec.id} className="merge-default-row">
                                            <label htmlFor={radioId} className="merge-default-option">
                                              <input
                                                id={radioId}
                                                type="radio"
                                                className="brand-radio"
                                                name={`default-rec-${pairKey}`}
                                                value={rec.id}
                                                checked={chosenDefaultId === rec.id}
                                                onChange={() => {
                                                  clearCurationNoticeIfError();
                                                  setSelectedDefaultRecByPair((prev) => ({
                                                    ...prev,
                                                    [pairKey]: rec.id,
                                                  }));
                                                }}
                                              />
                                              <span className="merge-default-label-text">
                                                <strong>{rec.label || rec.id}</strong>{' '}
                                                <span className="badge">
                                                  {isYt ? 'YouTube Video' : 'Audio MP3'}
                                                </span>{' '}
                                                <span className="badge badge-pending">{origin}</span>
                                                {durMin ? (
                                                  <span className="field-hint"> · {durMin}</span>
                                                ) : null}
                                              </span>
                                            </label>
                                            <div className="merge-default-preview">
                                              {!isYt && rec.externalUrl ? (
                                                <audio
                                                  controls
                                                  preload="none"
                                                  src={rec.externalUrl}
                                                  style={{ height: '30px', maxWidth: '240px' }}
                                                />
                                              ) : rec.youtubeVideoId ? (
                                                <a
                                                  href={
                                                    rec.externalUrl ||
                                                    `https://www.youtube.com/watch?v=${rec.youtubeVideoId}`
                                                  }
                                                  target="_blank"
                                                  rel="noreferrer"
                                                  className="btn btn-sm"
                                                >
                                                  Watch Video ↗
                                                </a>
                                              ) : null}
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </fieldset>
                                )
                              )}

                              <div className="distinct-reason-box">
                                <label htmlFor={reasonInputId} className="distinct-reason-label">
                                  Not the same bhajan? Explain the difference (required to Keep Distinct; logged for proximity learning):
                                </label>
                                <div className="distinct-reason-chips">
                                  {QUICK_DISTINCT_REASONS.map((preset) => (
                                    <button
                                      key={preset}
                                      type="button"
                                      className="distinct-reason-chip"
                                      onClick={() => {
                                        clearCurationNoticeIfError();
                                        setDistinctReasonByPair((prev) => ({
                                          ...prev,
                                          [pairKey]: preset,
                                        }));
                                      }}
                                    >
                                      {preset}
                                    </button>
                                  ))}
                                </div>
                                <textarea
                                  id={reasonInputId}
                                  rows={2}
                                  maxLength={1000}
                                  className="textarea-control"
                                  placeholder="e.g., Same first line 'Subrahmanyam' but completely different middle stanzas and Mohanam tune..."
                                  value={distinctReason}
                                  onChange={(e) => {
                                    clearCurationNoticeIfError();
                                    setDistinctReasonByPair((prev) => ({
                                      ...prev,
                                      [pairKey]: e.target.value,
                                    }));
                                  }}
                                />
                                <div className="field-hint" style={{ margin: 0, textAlign: 'right' }}>
                                  {distinctReason.trim().length}/1000
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })()}

                      <div className="control-label" style={{ marginBottom: '0.45rem' }}>
                        Merged Record Metadata &amp; Lyrics (pre-filled from Target; edits are saved on Approve Merge or Publish Curated)
                      </div>
                      <div className="pitch-grid" style={{ marginBottom: '0.75rem' }}>
                        <div className="form-field">
                          <label htmlFor="curate-deity">Deity</label>
                          <input
                            id="curate-deity"
                            type="text"
                            className="input-control"
                            value={curatedMeta.deity || ''}
                            onChange={(e) => {
                              setCurationFormDirty(true);
                              setCuratedMeta((m) => ({ ...m, deity: e.target.value }));
                            }}
                          />
                        </div>
                        <div className="form-field">
                          <label htmlFor="curate-raga">Raga</label>
                          <input
                            id="curate-raga"
                            type="text"
                            className="input-control"
                            value={curatedMeta.ragaName || ''}
                            onChange={(e) => {
                              setCurationFormDirty(true);
                              setCuratedMeta((m) => ({ ...m, ragaName: e.target.value }));
                            }}
                          />
                        </div>
                        <div className="form-field">
                          <label htmlFor="curate-beat">Beat / Tala</label>
                          <input
                            id="curate-beat"
                            type="text"
                            className="input-control"
                            value={curatedMeta.beat || ''}
                            onChange={(e) => {
                              setCurationFormDirty(true);
                              setCuratedMeta((m) => ({ ...m, beat: e.target.value }));
                            }}
                          />
                        </div>
                        <div className="form-field">
                          <label htmlFor="curate-gents">Gents Pitch</label>
                          <input
                            id="curate-gents"
                            type="text"
                            className="input-control"
                            value={curatedMeta.gentsPitchRaw || ''}
                            onChange={(e) => {
                              setCurationFormDirty(true);
                              setCuratedMeta((m) => ({ ...m, gentsPitchRaw: e.target.value }));
                            }}
                          />
                        </div>
                        <div className="form-field">
                          <label htmlFor="curate-ladies">Ladies Pitch</label>
                          <input
                            id="curate-ladies"
                            type="text"
                            className="input-control"
                            value={curatedMeta.ladiesPitchRaw || ''}
                            onChange={(e) => {
                              setCurationFormDirty(true);
                              setCuratedMeta((m) => ({ ...m, ladiesPitchRaw: e.target.value }));
                            }}
                          />
                        </div>
                        <div className="form-field">
                          <label htmlFor="curate-arohanam">Arohanam</label>
                          <input
                            id="curate-arohanam"
                            type="text"
                            className="input-control"
                            value={curatedMeta.arohanam || ''}
                            onChange={(e) => {
                              setCurationFormDirty(true);
                              setCuratedMeta((m) => ({ ...m, arohanam: e.target.value }));
                            }}
                          />
                        </div>
                      </div>

                      <div className="pitch-grid" style={{ marginBottom: '0.75rem' }}>
                        <div className="form-field">
                          <label htmlFor="curate-script">Lyrics Script / Language</label>
                          <select
                            id="curate-script"
                            className="select-control"
                            value={curatedScript}
                            onChange={(e) => {
                              setCurationFormDirty(true);
                              setCuratedScript(e.target.value);
                            }}
                          >
                            {!CURATION_SCRIPT_CHOICES.some((c) => c === curatedScript) && (
                              <option value={curatedScript}>{curatedScript}</option>
                            )}
                            {CURATION_SCRIPT_CHOICES.map((sc) => (
                              <option key={sc} value={sc}>
                                {sc}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="form-field">
                          <label htmlFor="curate-tempo">Canonical Speed / Tempo</label>
                          <select
                            id="curate-tempo"
                            className="select-control"
                            value={typeof curatedMeta.tempo === 'string' ? curatedMeta.tempo : ''}
                            onChange={(e) => {
                              setCurationFormDirty(true);
                              setCuratedMeta((m) => ({ ...m, tempo: e.target.value }));
                            }}
                          >
                            <option value="">(Unset)</option>
                            {CANONICAL_TEMPO_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="form-field">
                          <label htmlFor="curate-meaning">Meaning / Notes</label>
                          <input
                            id="curate-meaning"
                            type="text"
                            className="input-control"
                            placeholder="Devotional translation or summary..."
                            value={curatedMeta.meaning || ''}
                            onChange={(e) => {
                              setCurationFormDirty(true);
                              setCuratedMeta((m) => ({ ...m, meaning: e.target.value }));
                            }}
                          />
                        </div>
                      </div>

                      <div className="form-field">
                        <label htmlFor="curate-lyrics">Curated Lyrics (one verse per line)</label>
                        <textarea
                          id="curate-lyrics"
                          rows={5}
                          className="textarea-control"
                          placeholder="Paste or type verses here (one line per verse)..."
                          value={curatedLyricsText}
                          onChange={(e) => {
                            setCurationFormDirty(true);
                            setCuratedLyricsText(e.target.value);
                          }}
                        />
                      </div>

                      {renderInlineCurationNotice()}

                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center', marginTop: '0.5rem' }}>
                        <button
                          type="button"
                          className="btn btn-success"
                          disabled={actionBusy}
                          onClick={() =>
                            handleCurationAction(
                              {
                                action: 'publish_curated',
                                bhajanId: selectedCurationItem.id,
                                lyricsText: curatedLyricsText,
                                script: curatedScript,
                                metadata: curatedMeta,
                              },
                              `Published curated lyrics & metadata for "${selectedCurationItem.title}".`,
                            )
                          }
                        >
                          {busyAction === 'publish_curated'
                            ? 'Publishing…'
                            : 'Publish Curated Lyrics & Metadata'}
                        </button>
                        <input
                          type="text"
                          aria-label="Reason for excluding non-bhajan"
                          placeholder="Reason if non-bhajan discourse/promo..."
                          className="input-control"
                          style={{ maxWidth: '280px' }}
                          value={dismissReason}
                          onChange={(e) => setDismissReason(e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn btn-danger"
                          disabled={actionBusy || !dismissReason.trim()}
                          onClick={() =>
                            handleCurationAction(
                              {
                                action: 'exclude_non_bhajan',
                                bhajanId: selectedCurationItem.id,
                                videoId: selectedCurationItem.recordings[0]?.youtubeVideoId,
                                reason: dismissReason.trim(),
                              },
                              `Dismissed "${selectedCurationItem.title}" as non-bhajan.`,
                            )
                          }
                        >
                          {busyAction === 'exclude_non_bhajan'
                            ? 'Dismissing…'
                            : 'Dismiss Non-Bhajan'}
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Pipeline Health */}
          <div
            role="tabpanel"
            aria-labelledby="admin-tab-pipeline_health"
            hidden={activeTab !== 'pipeline_health' ? ('until-found' as unknown as boolean) : false}
            tabIndex={activeTab === 'pipeline_health' ? 0 : undefined}
          >
            <div className="tabpanel-inner">
              {runsLoading ? (
                <p className="field-hint">Loading ingestion runs…</p>
              ) : pipelineRuns.length === 0 ? (
                <p style={{ color: 'var(--muted)' }}>
                  No `ingestionRuns` recorded yet. Runs appear automatically after GitHub Actions or CLI syncs publish to Firestore.
                </p>
              ) : (
                <div className="table-wrapper">
                  <table className="mod-table">
                    <thead>
                      <tr>
                        <th>Run ID</th>
                        <th>Source</th>
                        <th>Status</th>
                        <th>Scanned / Auto / Doubt / New</th>
                        <th>YouTube Quota / Writes</th>
                        <th>Started At</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pipelineRuns.map((run) => (
                        <tr key={run.runId}>
                          <th>
                            <code>{run.runId}</code>
                          </th>
                          <td>{run.source}</td>
                          <td>
                            <span
                              className={`badge ${
                                run.status === 'success'
                                  ? 'badge-verified'
                                  : run.status === 'partial'
                                    ? 'badge-pending'
                                    : ''
                              }`}
                            >
                              {run.status}
                            </span>
                          </td>
                          <td>
                            {run.itemsScanned} / {run.matchedAuto} / {run.queuedDoubt} /{' '}
                            {run.createdNew}
                          </td>
                          <td>
                            {run.youtubeQuotaUnitsUsed} units / {run.firestoreWrites} writes
                          </td>
                          <td style={{ whiteSpace: 'nowrap', fontSize: '0.8rem' }}>
                            {run.startedAt}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div
            role="tabpanel"
            aria-labelledby="admin-tab-center_requests"
            hidden={activeTab !== 'center_requests' ? ('until-found' as unknown as boolean) : false}
            tabIndex={activeTab === 'center_requests' ? 0 : undefined}
          >
            <div className="tabpanel-inner">
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.75rem',
                  marginBottom: '0.85rem',
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <h2 style={{ margin: '0 0 0.2rem', fontSize: '1.05rem' }}>
                    Sai Center Registration Requests
                  </h2>
                  <p className="field-hint" style={{ margin: 0 }}>
                    Validate center details offline, then approve to onboard the requester as Devotional Coordinator.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={centerRequestsLoading}
                  onClick={() => void loadCenterRequests()}
                >
                  {centerRequestsLoading ? 'Refreshing…' : '↻ Refresh'}
                </button>
              </div>

              {lastApprovedCenterInfo && (
                <div
                  className="status-banner"
                  style={{ marginBottom: '0.85rem', padding: '0.75rem 1rem' }}
                >
                  <strong>{lastApprovedCenterInfo.centerName}</strong> onboarded! Initial Member Invite Code:{' '}
                  <code>{lastApprovedCenterInfo.initialInviteCode}</code>
                </div>
              )}

              {centerRequests.length === 0 ? (
                <p className="empty-state">
                  {centerRequestsLoading
                    ? 'Loading center registration requests…'
                    : 'No center registration requests found.'}
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  {centerRequests.map((reqItem) => {
                    const isPending = reqItem.status === 'pending';
                    const isBusy = centerRequestBusyId === reqItem.id;
                    return (
                      <div
                        key={reqItem.id}
                        style={{
                          padding: '0.85rem 1rem',
                          borderRadius: '8px',
                          border: '1px solid var(--border)',
                          background: 'var(--surface)',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'flex-start',
                            gap: '0.75rem',
                            flexWrap: 'wrap',
                          }}
                        >
                          <div>
                            <div style={{ fontWeight: 700, fontSize: '1rem' }}>
                              {reqItem.centerName}
                            </div>
                            <div className="field-hint" style={{ margin: '0.15rem 0 0' }}>
                              {reqItem.city}
                              {reqItem.region ? `, ${reqItem.region}` : ''} · {reqItem.address}
                            </div>
                            <div className="field-hint" style={{ margin: '0.25rem 0 0' }}>
                              Requester: <strong>{reqItem.requesterName}</strong> · Email:{' '}
                              {reqItem.requesterEmail} · Phone: <strong>{reqItem.phoneNumber}</strong>
                            </div>
                            {reqItem.notes && (
                              <div style={{ marginTop: '0.35rem', fontSize: '0.9rem' }}>
                                Note: {reqItem.notes}
                              </div>
                            )}
                            {reqItem.reviewNote && (
                              <div className="field-hint" style={{ marginTop: '0.25rem' }}>
                                Admin Note: {reqItem.reviewNote}
                              </div>
                            )}
                          </div>
                          <span className="badge badge-verified" style={{ textTransform: 'capitalize' }}>
                            {reqItem.status}
                          </span>
                        </div>

                        {isPending && (
                          <div
                            style={{
                              marginTop: '0.75rem',
                              paddingTop: '0.75rem',
                              borderTop: '1px solid var(--border)',
                              display: 'flex',
                              flexWrap: 'wrap',
                              gap: '0.5rem',
                              alignItems: 'center',
                            }}
                          >
                            <input
                              type="text"
                              className="input-control"
                              style={{ flex: '1 1 220px' }}
                              placeholder="Optional admin note (shown to requester if rejected)…"
                              value={centerRequestNotes[reqItem.id] || ''}
                              onChange={(e) =>
                                setCenterRequestNotes((prev) => ({
                                  ...prev,
                                  [reqItem.id]: e.target.value,
                                }))
                              }
                            />
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              disabled={isBusy}
                              onClick={() => void handleReviewCenterRequest(reqItem.id, 'approve')}
                            >
                              {isBusy ? 'Saving…' : 'Approve & Create Center'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={isBusy}
                              onClick={() => void handleReviewCenterRequest(reqItem.id, 'reject')}
                            >
                              Reject
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div
            id="admin-panel-swami_sketches"
            role="tabpanel"
            aria-labelledby="admin-tab-swami_sketches"
            hidden={activeTab !== 'swami_sketches' ? ('until-found' as unknown as boolean) : false}
            tabIndex={activeTab === 'swami_sketches' ? 0 : undefined}
          >
            <div className="tabpanel-inner">
              {activeTab === 'swami_sketches' && (
                <AdminPanelErrorBoundary panelName="Swami Sketch Studio">
                  <AdminSketchStudio cloudMode={cloudMode} getAuthHeaders={getSketchAuthHeaders} />
                </AdminPanelErrorBoundary>
              )}
            </div>
          </div>

          <div
            id="admin-panel-picture_updates"
            role="tabpanel"
            aria-labelledby="admin-tab-picture_updates"
            hidden={activeTab !== 'picture_updates' ? ('until-found' as unknown as boolean) : false}
            tabIndex={activeTab === 'picture_updates' ? 0 : undefined}
          >
            <div className="tabpanel-inner">
              {activeTab === 'picture_updates' && (
                <AdminPanelErrorBoundary panelName="Picture Updates">
                  <AdminPictureUpdates
                    cloudMode={cloudMode}
                    getAuthHeaders={getSketchAuthHeaders}
                    onOpenSketchUpload={() => setActiveTab('swami_sketches')}
                  />
                </AdminPanelErrorBoundary>
              )}
            </div>
          </div>

          <div
            id="admin-panel-metrics"
            role="tabpanel"
            aria-labelledby="admin-tab-metrics"
            hidden={activeTab !== 'metrics' ? ('until-found' as unknown as boolean) : false}
            tabIndex={activeTab === 'metrics' ? 0 : undefined}
          >
            <div className="tabpanel-inner">
              {activeTab === 'metrics' && (
                <AdminPanelErrorBoundary panelName="Admin Metrics">
                  <AdminMetricsPanel
                    getAuthHeaders={getSketchAuthHeaders}
                    onOpenFeedbackTab={() => setActiveTab('app_feedback')}
                  />
                </AdminPanelErrorBoundary>
              )}
            </div>
          </div>

          <div
            id="admin-panel-app_feedback"
            role="tabpanel"
            aria-labelledby="admin-tab-app_feedback"
            hidden={activeTab !== 'app_feedback' ? ('until-found' as unknown as boolean) : false}
            tabIndex={activeTab === 'app_feedback' ? 0 : undefined}
          >
            <div className="tabpanel-inner">
              {activeTab === 'app_feedback' && (
                <AdminPanelErrorBoundary panelName="App Feedback Triage">
                  <AdminFeedbackPanel
                    getAuthHeaders={getSketchAuthHeaders}
                    onNewCountChange={setNewFeedbackCount}
                  />
                </AdminPanelErrorBoundary>
              )}
            </div>
          </div>
        </div>

        {/* Selected Submission Workbench (Approve or Request Further Information) */}
        {selected &&
        (activeTab === 'pending' ||
          activeTab === 'info_requested' ||
          activeTab === 'approved' ||
          activeTab === 'rejected') ? (
          <section className="card" aria-label="Submission Moderator Inspector">
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                gap: '0.75rem',
                marginBottom: '1rem',
              }}
            >
              <div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', marginBottom: '0.35rem' }}>
                  <span className="badge badge-type">
                    {submissionTypeLabel(selected.submissionType)}
                  </span>
                  <span className="badge">
                    {selected.script}
                    {selected.alternateScriptKind ? ` (${selected.alternateScriptKind})` : ''}
                  </span>
                  <span
                    className={`badge ${
                      selected.status === 'approved'
                        ? 'badge-verified'
                        : selected.status === 'info_requested'
                          ? 'badge-info-requested'
                          : 'badge-pending'
                    }`}
                  >
                    {selected.status}
                  </span>
                </div>
                <h2 style={{ margin: 0 }}>{selected.bhajanTitle}</h2>
                <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.85rem', color: 'var(--muted)' }}>
                  Submitted by <strong>{selected.submitterName}</strong>{' '}
                  {isUniversalSairamSubmission(selected) ? (
                    <span className="badge badge-type">Universal Sairam · Anonymous</span>
                  ) : (
                    <>({selected.submitterEmail})</>
                  )}{' '}
                  · {selected.reasonOrSource}
                </p>
              </div>
              {selected.emailNotification && (
                <span className="badge">
                  Email ({selected.emailNotification.to}): {selected.emailNotification.transport}
                </span>
              )}
            </div>

            {selected.audioSubmission && (
              <div className="audio-preview-card" style={{ marginBottom: '1rem' }}>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    gap: '0.5rem',
                    marginBottom: '0.45rem',
                  }}
                >
                  <strong>Attached Audio: {selected.audioSubmission.label}</strong>
                  <span className="badge">
                    {selected.audioSubmission.sourceKind === 'uploaded_file'
                      ? 'Uploaded File'
                      : 'External URL'}
                  </span>
                </div>
                {/(?:youtube\.com|youtu\.be)/i.test(selected.audioSubmission.url) ? (
                  <p style={{ margin: '0.25rem 0 0', fontSize: '0.88rem' }}>
                    YouTube / Video link:{' '}
                    <a
                      href={selected.audioSubmission.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {selected.audioSubmission.url} ↗
                    </a>
                  </p>
                ) : (
                  <audio
                    controls
                    preload="metadata"
                    src={selected.audioSubmission.url}
                    style={{ width: '100%' }}
                  />
                )}
                <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginTop: '0.25rem' }}>
                  <code>{selected.audioSubmission.url}</code>
                </div>
              </div>
            )}

            {metadataEntries.length > 0 && (
              <div className="control-box" style={{ marginBottom: '1rem' }}>
                <div className="control-label" style={{ marginBottom: '0.45rem' }}>
                  Proposed Metadata Values
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                    gap: '0.5rem 1rem',
                    fontSize: '0.88rem',
                  }}
                >
                  {metadataEntries.map(([label, val]) => (
                    <div key={label}>
                      <span style={{ color: 'var(--muted)' }}>{label}: </span>
                      <strong>{val}</strong>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(selected.infoRequestNote || selected.reviewNote || selected.contributorReply) && (
              <div className="control-box" style={{ marginBottom: '1rem' }}>
                <div className="control-label" style={{ marginBottom: '0.45rem' }}>
                  Moderator &amp; Contributor Discussion Thread
                </div>
                {selected.status === 'rejected' && selected.reviewNote && (
                  <div
                    style={{
                      marginBottom: selected.contributorReply ? '0.6rem' : 0,
                      padding: '0.55rem 0.75rem',
                      borderRadius: '8px',
                      background: '#FEF2F2',
                      color: '#7F1D1D',
                    }}
                  >
                    <strong>Rejection Reason:</strong>{' '}
                    <span style={{ whiteSpace: 'pre-wrap' }}>{selected.reviewNote}</span>
                  </div>
                )}
                {selected.infoRequestNote && selected.status !== 'rejected' && (
                  <div style={{ marginBottom: selected.contributorReply ? '0.6rem' : 0 }}>
                    <strong>Moderator Question:</strong>{' '}
                    <span style={{ whiteSpace: 'pre-wrap' }}>{selected.infoRequestNote}</span>
                  </div>
                )}
                {selected.contributorReply && (
                  <div
                    style={{
                      padding: '0.55rem 0.75rem',
                      borderRadius: '8px',
                      background: 'var(--success-bg)',
                      color: 'var(--success)',
                    }}
                  >
                    <strong>Contributor Reply:</strong>{' '}
                    <span style={{ whiteSpace: 'pre-wrap' }}>{selected.contributorReply}</span>
                  </div>
                )}
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', alignItems: 'center', marginBottom: '0.6rem' }}>
              <span className="badge badge-pending">
                Target Script: {selected.script || 'Roman'}
                {selected.alternateScriptKind ? ` (${selected.alternateScriptKind})` : ''}
              </span>
              {(selected.submissionType === 'alternate_lyrics' ||
                (mapScriptLabelToKind(selected.script) ?? 'roman') !== 'roman') && (
                <span className="field-hint" style={{ margin: 0 }}>
                  Preserves Roman lyrics — updates or adds curated {selected.script || 'target'} script
                </span>
              )}
            </div>

            <div className="pitch-grid">
              <div>
                <div className="control-label">
                  {selected.submissionType === 'metadata_addition' &&
                  selected.proposedLyrics.length === 0
                    ? 'Existing Lyrics (Unchanged for Metadata/Audio Addition)'
                    : selected.originalLyrics.length === 0 && selected.submissionType === 'alternate_lyrics'
                      ? `New ${selected.script || 'Alternate'} Script (added alongside Roman)`
                      : `Line-by-Line Diff (+${diff?.addedCount ?? 0} / −${diff?.removedCount ?? 0})`}
                </div>
                <div className="diff-box">
                  {selected.submissionType === 'metadata_addition' &&
                  editedLines.length === 0 ? (
                    selected.originalLyrics.map((line, idx) => (
                      <div key={idx} className="diff-line">
                        {'  '}
                        {line}
                      </div>
                    ))
                  ) : (
                    diff?.lines.map((d, idx) => (
                      <div
                        key={`${idx}-${d.type}`}
                        className={`diff-line ${
                          d.type === 'removed'
                            ? 'diff-line-removed'
                            : d.type === 'added'
                              ? 'diff-line-added'
                              : ''
                        }`}
                      >
                        {d.type === 'removed' ? '− ' : d.type === 'added' ? '+ ' : '  '}
                        {d.line}
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div>
                <div className="form-field">
                  <label htmlFor="admin-edit-lyrics">
                    Final Lyrics to Publish (editable before approving)
                  </label>
                  <textarea
                    id="admin-edit-lyrics"
                    rows={7}
                    className="textarea-control"
                    disabled={!canModerateSelected}
                    value={editedLyricsText}
                    onChange={(e) => setEditedLyricsText(e.target.value)}
                  />
                </div>

                {canModerateSelected && (
                  <div className="control-box" style={{ marginBottom: '0.85rem' }}>
                    <div className="control-label" style={{ marginBottom: '0.4rem' }}>
                      Edit Metadata &amp; Notation Before Approving
                    </div>
                    <div className="pitch-grid">
                      <div className="form-field" style={{ marginBottom: 0 }}>
                        <label htmlFor="admin-meta-raga">Raga</label>
                        <input
                          id="admin-meta-raga"
                          type="text"
                          className="input-control"
                          value={editedMetadata.ragaName || ''}
                          onChange={(e) =>
                            setEditedMetadata((m) => ({ ...m, ragaName: e.target.value }))
                          }
                        />
                      </div>
                      <div className="form-field" style={{ marginBottom: 0 }}>
                        <label htmlFor="admin-meta-arohanam">Arohanam</label>
                        <input
                          id="admin-meta-arohanam"
                          type="text"
                          className="input-control"
                          value={editedMetadata.arohanam || ''}
                          onChange={(e) =>
                            setEditedMetadata((m) => ({ ...m, arohanam: e.target.value }))
                          }
                        />
                      </div>
                      <div className="form-field" style={{ marginBottom: 0 }}>
                        <label htmlFor="admin-meta-avarohanam">Avarohanam</label>
                        <input
                          id="admin-meta-avarohanam"
                          type="text"
                          className="input-control"
                          value={editedMetadata.avarohanam || ''}
                          onChange={(e) =>
                            setEditedMetadata((m) => ({ ...m, avarohanam: e.target.value }))
                          }
                        />
                      </div>
                      <div className="form-field" style={{ marginBottom: 0 }}>
                        <label htmlFor="admin-meta-sargam">First Line Sargam</label>
                        <input
                          id="admin-meta-sargam"
                          type="text"
                          className="input-control"
                          value={editedMetadata.firstLineSargam || ''}
                          onChange={(e) =>
                            setEditedMetadata((m) => ({ ...m, firstLineSargam: e.target.value }))
                          }
                        />
                      </div>
                      <div className="form-field" style={{ marginBottom: 0 }}>
                        <label htmlFor="admin-meta-gents">Gents Pitch</label>
                        <input
                          id="admin-meta-gents"
                          type="text"
                          className="input-control"
                          value={editedMetadata.gentsPitchRaw || ''}
                          onChange={(e) =>
                            setEditedMetadata((m) => ({ ...m, gentsPitchRaw: e.target.value }))
                          }
                        />
                      </div>
                      <div className="form-field" style={{ marginBottom: 0 }}>
                        <label htmlFor="admin-meta-ladies">Ladies Pitch</label>
                        <input
                          id="admin-meta-ladies"
                          type="text"
                          className="input-control"
                          value={editedMetadata.ladiesPitchRaw || ''}
                          onChange={(e) =>
                            setEditedMetadata((m) => ({ ...m, ladiesPitchRaw: e.target.value }))
                          }
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="form-field">
                  <label htmlFor="admin-review-note">
                    Respond to User / Moderator Note (visible in signed-in user&apos;s My Suggestions)
                  </label>
                  <textarea
                    ref={reviewNoteRef}
                    id="admin-review-note"
                    rows={3}
                    className="textarea-control"
                    aria-invalid={actionError ? 'true' : 'false'}
                    aria-describedby={actionError ? 'admin-review-error' : undefined}
                    placeholder="Write a response visible to the user in My Suggestions, OR enter a required question/reason for Request Further Information or Reject Submission..."
                    value={reviewNote}
                    onChange={(e) => {
                      setReviewNote(e.target.value);
                      if (actionError) setActionError(null);
                    }}
                  />
                </div>

                {actionError && (
                  <p
                    id="admin-review-error"
                    role="alert"
                    style={{ color: 'var(--danger)', fontSize: '0.86rem', marginBottom: '0.7rem' }}
                  >
                    <span role="img" aria-label="Error">
                      ❌
                    </span>{' '}
                    {actionError}
                  </p>
                )}

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', marginBottom: canModerateSelected ? 0 : '0.6rem' }}>
                  {canModerateSelected && (
                    <>
                      <button
                        type="button"
                        className="btn btn-success"
                        disabled={actionBusy}
                        onClick={() => handleDecision('approve')}
                      >
                        Approve &amp; Publish Live
                      </button>
                      <button
                        type="button"
                        className="btn btn-warn"
                        disabled={actionBusy || isUniversalSairamSubmission(selected)}
                        title={
                          isUniversalSairamSubmission(selected)
                            ? 'Anonymous Universal Sairam submissions have no email for follow-up — edit & approve or reject directly.'
                            : undefined
                        }
                        onClick={() => handleDecision('request_info')}
                      >
                        Request Further Information
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger"
                        disabled={actionBusy}
                        onClick={() => handleDecision('reject')}
                      >
                        Reject Submission
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="btn"
                    disabled={actionBusy || !reviewNote.trim()}
                    onClick={() => handleDecision('respond')}
                  >
                    Respond to User
                  </button>
                </div>
                {!canModerateSelected && (
                  <p style={{ fontSize: '0.88rem', color: 'var(--muted)' }}>
                    Reviewed by <strong>{selected.reviewedBy}</strong> at{' '}
                    <span suppressHydrationWarning>
                      {selected.reviewedAt ? new Date(selected.reviewedAt).toLocaleString() : ''}
                    </span>
                    .
                  </p>
                )}
              </div>
            </div>
          </section>
        ) : null}
          </>
        )}
      </main>
    </>
  );
}
