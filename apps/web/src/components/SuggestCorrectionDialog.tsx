'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  CANONICAL_TEMPO_OPTIONS,
  UNIVERSAL_SAIRAM_EMAIL,
  UNIVERSAL_SAIRAM_NAME,
  computeLyricsDiff,
  findResolvedLyricsSetForScript,
  isPlaceholderLyricsSet,
  mapScriptLabelToKind,
  resolveBhajanLyricsSets,
  scriptKindToFormChoice,
  type AudioSubmissionInfo,
  type Bhajan,
  type LyricCorrection,
  type LyricsScriptKind,
  type MissingFieldKey,
  type ProposedMetadataPatch,
  type SubmissionType,
} from '@bhajami/shared';
import { getCurrentFirebaseIdToken } from '@/lib/firebase-client';
import type { SessionUser } from './AuthDialog';
import { isTurnstileConfigured, TurnstileWidget } from './TurnstileWidget';

const ADMIN_EMAIL = process.env.NEXT_PUBLIC_ADMIN_EMAIL || 'pschax@gmail.com';
const PUBLIC_CONTACT_EMAIL = 'admin@bhajamisai.app';

interface SuggestCorrectionDialogProps {
  open: boolean;
  onClose: () => void;
  bhajan?: Bhajan | null;
  activeScriptIndex: number;
  initialMode?: SubmissionType;
  initialScript?: LyricsScriptKind | null;
  initialNewTitle?: string;
  focusFields?: MissingFieldKey[];
  respondToCorrection?: LyricCorrection | null;
  user: SessionUser | null;
  cloudMode?: boolean;
  onSubmitted: () => void;
}

const SUBMISSION_OPTIONS: Array<{
  value: SubmissionType;
  title: string;
  description: string;
}> = [
  {
    value: 'lyric_correction',
    title: '1) Suggest Change (Lyrics, Metadata & Audio)',
    description: 'Update lyrics, raga, pitch, beat, tempo, deity, meaning, or audio/video link',
  },
  {
    value: 'alternate_lyrics',
    title: '2) Alternate Bhajan Script / Variant',
    description: 'Add Devanagari, Telugu, Tamil, or an alternate choir stanza',
  },
  {
    value: 'metadata_addition',
    title: '3) Metadata / Audio Recording Only',
    description: 'Add raga, Gents/Ladies pitch, beat, tempo, MP3 upload, or YouTube link',
  },
  {
    value: 'new_bhajan',
    title: '4) Add New Bhajan',
    description: 'Submit a new bhajan (Title & Lyrics required; metadata and audio optional)',
  },
];

const SCRIPT_CHOICES = [
  'Devanagari (Hindi / Sanskrit / Marathi / Nepali)',
  'Sanskrit / Hindi (Roman)',
  'Telugu',
  'Tamil',
  'Kannada',
  'Malayalam',
  'Bengali',
  'Gujarati',
  'Odia',
  'Gurmukhi (Punjabi)',
  'Marathi',
  'Nepali',
  'Assamese',
  'English',
  'Spanish',
  'Portuguese',
  'French',
  'German',
  'Italian',
  'Dutch',
  'Polish',
  'Russian (Cyrillic)',
  'Greek',
  'Arabic / Urdu',
  'Japanese (日本語)',
  'Chinese',
  'Korean',
  'Thai',
  'Indonesian / Malay',
  'Alternate Choir Variant',
];

function hasAuthenticLyrics(bhajan?: Bhajan | null, lines?: string[]): boolean {
  if (!bhajan || bhajan.lyricsMissing === true) return false;
  if (!lines || lines.length === 0) return false;
  return !isPlaceholderLyricsSet({ language: undefined, lines });
}

function isValidAudioOrSheetUrl(raw: string, allowUploaded: boolean): boolean {
  const cleaned = raw.trim();
  if (!cleaned) return true;
  if (allowUploaded && cleaned.startsWith('/api/uploaded-audio?file=')) return true;
  if (/^https?:\/\/\S+/i.test(cleaned)) return true;
  return /^[a-z0-9.-]+\.[a-z]{2,}(?:[/:?#]\S*)?$/i.test(cleaned);
}

export function SuggestCorrectionDialog({
  open,
  onClose,
  bhajan = null,
  activeScriptIndex,
  initialMode = 'lyric_correction',
  initialScript = null,
  initialNewTitle = '',
  focusFields = [],
  respondToCorrection = null,
  user,
  cloudMode = true,
  onSubmitted,
}: SuggestCorrectionDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const initializedDraftKeyRef = useRef<string | null>(null);
  const resolvedSets = useMemo(() => resolveBhajanLyricsSets(bhajan), [bhajan]);
  const romanSet = useMemo(
    () => findResolvedLyricsSetForScript(bhajan, 'roman') ?? resolvedSets[0],
    [bhajan, resolvedSets],
  );
  const activeSet = bhajan ? resolvedSets[activeScriptIndex] || romanSet || bhajan.lyricsSets[0] : undefined;
  const isAnonymousGuest = !user || user.provider === 'guest';
  const isAdminUser = Boolean(
    user &&
      user.provider !== 'guest' &&
      user.email &&
      user.email.trim().toLowerCase() === ADMIN_EMAIL.trim().toLowerCase(),
  );

  const [step, setStep] = useState<'edit' | 'summary'>('edit');
  const [mode, setMode] = useState<SubmissionType>(initialMode);
  const [lyricsText, setLyricsText] = useState('');
  const [altScript, setAltScript] = useState(scriptKindToFormChoice('devanagari'));
  const [altScriptKind, setAltScriptKind] = useState('');

  // Metadata fields (all optional on Change Request / Add Bhajan)
  const [newTitle, setNewTitle] = useState('');
  const [deity, setDeity] = useState('');
  const [language, setLanguage] = useState('');
  const [ragaName, setRagaName] = useState('');
  const [arohanam, setArohanam] = useState('');
  const [avarohanam, setAvarohanam] = useState('');
  const [firstLineSargam, setFirstLineSargam] = useState('');
  const [firstLineWestern, setFirstLineWestern] = useState('');
  const [notesRange, setNotesRange] = useState('');
  const [sheetMusicUrl, setSheetMusicUrl] = useState('');
  const [beat, setBeat] = useState('');
  const [tempo, setTempo] = useState('');
  const [gentsPitchRaw, setGentsPitchRaw] = useState('');
  const [ladiesPitchRaw, setLadiesPitchRaw] = useState('');
  const [meaning, setMeaning] = useState('');

  // Audio upload / external audio or video URL state
  const [audioLabel, setAudioLabel] = useState('');
  const [audioUrl, setAudioUrl] = useState('');
  const [audioMimeType, setAudioMimeType] = useState<string | undefined>(undefined);
  const [audioSourceKind, setAudioSourceKind] = useState<'uploaded_file' | 'external_url'>(
    'external_url',
  );
  const [uploadingAudio, setUploadingAudio] = useState(false);

  // Submitter + Reason / Follow-up
  const [reasonOrSource, setReasonOrSource] = useState('');
  const [followupReply, setFollowupReply] = useState('');
  const [submitterName, setSubmitterName] = useState(user?.name || '');
  const [submitterEmail, setSubmitterEmail] = useState(
    user?.email && user.email !== 'guest@local' ? user.email : '',
  );
  const [submitting, setSubmitting] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedInfo, setSubmittedInfo] = useState<{
    id: string;
    to: string;
    transport: string;
    message?: string;
  } | null>(null);

  // Sync initial fields ONCE per `(open, bhajan?.id, initialMode, initialScript, respondToCorrection?.id)`
  // so background catalog refreshes never erase an in-progress user draft.
  useEffect(() => {
    if (!open) {
      initializedDraftKeyRef.current = null;
      return;
    }
    const draftKey = `${bhajan?.id ?? 'new'}|${initialMode}|${initialScript ?? ''}|${respondToCorrection?.id ?? ''}`;
    if (initializedDraftKeyRef.current === draftKey) {
      return;
    }
    initializedDraftKeyRef.current = draftKey;

    setStep('edit');
    setErrorMsg(null);
    setSubmittedInfo(null);
    setFollowupReply('');
    setTurnstileToken(null);

    if (respondToCorrection) {
      setMode(respondToCorrection.submissionType || 'lyric_correction');
      setLyricsText(respondToCorrection.proposedLyrics.join('\n'));
      setAudioUrl(respondToCorrection.audioSubmission?.url || '');
      setAudioLabel(respondToCorrection.audioSubmission?.label || '');
      setAudioMimeType(respondToCorrection.audioSubmission?.mimeType);
      setAudioSourceKind(respondToCorrection.audioSubmission?.sourceKind || 'external_url');
      return;
    }

    const requestedNonRoman =
      bhajan && initialScript && initialScript !== 'roman' ? initialScript : null;
    const resolvedMode: SubmissionType = !bhajan
      ? 'new_bhajan'
      : requestedNonRoman
        ? 'alternate_lyrics'
        : initialMode;
    setMode(resolvedMode);

    const nextAltChoice = requestedNonRoman
      ? scriptKindToFormChoice(requestedNonRoman)
      : !hasAuthenticLyrics(bhajan, romanSet?.lines)
        ? 'Sanskrit / Hindi (Roman)'
        : scriptKindToFormChoice('devanagari');
    setAltScript(nextAltChoice);

    if (resolvedMode === 'alternate_lyrics' && bhajan) {
      const targetKind = requestedNonRoman ?? mapScriptLabelToKind(nextAltChoice);
      const targetSet = findResolvedLyricsSetForScript(bhajan, targetKind ?? nextAltChoice);
      setLyricsText(targetSet?.lines?.length ? targetSet.lines.join('\n') : '');
    } else if (resolvedMode === 'lyric_correction' && bhajan) {
      const baseSet = activeSet?.script === 'roman' ? activeSet : romanSet;
      setLyricsText(
        hasAuthenticLyrics(bhajan, baseSet?.lines) ? (baseSet?.lines || []).join('\n') : '',
      );
    } else {
      setLyricsText('');
    }
    setAltScriptKind('');
    setNewTitle(resolvedMode === 'new_bhajan' ? initialNewTitle.trim() : '');
    setDeity('');
    setLanguage('');
    setRagaName('');
    setArohanam('');
    setAvarohanam('');
    setFirstLineSargam('');
    setFirstLineWestern('');
    setNotesRange('');
    setSheetMusicUrl('');
    setBeat('');
    setTempo('');
    setGentsPitchRaw('');
    setLadiesPitchRaw('');
    setMeaning('');
    setAudioLabel('');
    setAudioUrl('');
    setAudioMimeType(undefined);
    setAudioSourceKind('external_url');
    setReasonOrSource('');
  }, [
    open,
    bhajan,
    activeSet,
    romanSet,
    activeScriptIndex,
    initialMode,
    initialScript,
    initialNewTitle,
    respondToCorrection,
  ]);

  const handleModeChange = (nextMode: SubmissionType) => {
    setMode(nextMode);
    setErrorMsg(null);
    if (nextMode === 'lyric_correction' && bhajan) {
      const baseSet = activeSet?.script === 'roman' ? activeSet : romanSet;
      setLyricsText(
        hasAuthenticLyrics(bhajan, baseSet?.lines) ? (baseSet?.lines || []).join('\n') : '',
      );
    } else if (nextMode === 'alternate_lyrics' && bhajan) {
      const targetSet = findResolvedLyricsSetForScript(
        bhajan,
        mapScriptLabelToKind(altScript) ?? altScript,
      );
      setLyricsText(targetSet?.lines?.length ? targetSet.lines.join('\n') : '');
    } else if (nextMode === 'alternate_lyrics' || nextMode === 'new_bhajan') {
      setLyricsText('');
    }
  };

  useEffect(() => {
    if (user?.name && !submitterName) setSubmitterName(user.name);
    if (user?.email && user.email !== 'guest@local' && !submitterEmail) {
      setSubmitterEmail(user.email);
    }
  }, [user, submitterName, submitterEmail]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const onDialogClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', onDialogClose);

    let pointerDownOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };
    const onPointerDown = (e: PointerEvent) => {
      pointerDownOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (!('closedBy' in HTMLDialogElement.prototype) && pointerDownOutside && isOutside(e)) {
        dialog.close();
      }
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);

    return () => {
      dialog.removeEventListener('close', onDialogClose);
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, [onClose]);

  const proposedLines = useMemo(
    () =>
      lyricsText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean),
    [lyricsText],
  );

  const activeTargetScriptKind: LyricsScriptKind = useMemo(() => {
    if (mode === 'alternate_lyrics') {
      return mapScriptLabelToKind(altScript) ?? 'other';
    }
    if (mode === 'lyric_correction') {
      if (!hasAuthenticLyrics(bhajan, romanSet?.lines)) {
        return mapScriptLabelToKind(altScript) ?? 'roman';
      }
      return romanSet?.script ?? 'roman';
    }
    return mapScriptLabelToKind(language.trim()) ?? 'roman';
  }, [altScript, bhajan, language, mode, romanSet]);

  const targetBaselineSet = useMemo(() => {
    if (!bhajan || mode === 'new_bhajan') return undefined;
    if (mode === 'alternate_lyrics') {
      return findResolvedLyricsSetForScript(bhajan, mapScriptLabelToKind(altScript) ?? altScript);
    }
    return activeSet?.script === 'roman' ? activeSet : romanSet;
  }, [activeSet, altScript, bhajan, mode, romanSet]);

  const baselineLines = useMemo(() => {
    if (!bhajan) return [];
    if (mode === 'alternate_lyrics') {
      return targetBaselineSet?.lines ?? [];
    }
    return hasAuthenticLyrics(bhajan, targetBaselineSet?.lines)
      ? targetBaselineSet?.lines || []
      : [];
  }, [bhajan, mode, targetBaselineSet]);

  const targetScriptLabel =
    mode === 'alternate_lyrics'
      ? altScript
      : mode === 'new_bhajan'
        ? language.trim() || 'Sanskrit / Hindi'
        : hasAuthenticLyrics(bhajan, romanSet?.lines)
          ? romanSet?.language || 'Roman'
          : altScript;

  const handleAltScriptChange = (nextChoice: string) => {
    const prevNormalized = proposedLines.join('\n');
    const prevBaseNormalized = baselineLines.map((l) => l.trim()).filter(Boolean).join('\n');
    setAltScript(nextChoice);
    setErrorMsg(null);
    if (bhajan && mode === 'alternate_lyrics' && (prevNormalized === '' || prevNormalized === prevBaseNormalized)) {
      const nextKind = mapScriptLabelToKind(nextChoice);
      const nextSet = findResolvedLyricsSetForScript(bhajan, nextKind ?? nextChoice);
      setLyricsText(nextSet?.lines?.length ? nextSet.lines.join('\n') : '');
    }
  };

  const diffPreview = useMemo(
    () => computeLyricsDiff(baselineLines, proposedLines),
    [baselineLines, proposedLines],
  );

  const handleAudioFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAudio(true);
    setErrorMsg(null);

    try {
      const idToken = isAnonymousGuest ? null : await getCurrentFirebaseIdToken();
      const authHeaders: Record<string, string> = {};
      if (idToken) {
        authHeaders.Authorization = `Bearer ${idToken}`;
      } else {
        authHeaders['x-bhajami-universal-sairam'] = '1';
      }

      // Phase 3: Prefer zero-RAM GCS V4 Signed PUT into pending-audio/, falling back to streaming proxy
      let uploadedUrl: string | null = null;
      let uploadedMime: string | undefined = file.type || undefined;
      try {
        const signRes = await fetch('/api/uploaded-audio/sign', {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileName: file.name,
            mimeType: file.type,
            sizeBytes: file.size,
            turnstileToken,
          }),
        });
        if (signRes.ok) {
          const signJson = (await signRes.json()) as {
            mode?: 'signed_put' | 'proxy';
            uploadUrl?: string;
            requiredHeaders?: Record<string, string>;
            previewUrl?: string;
            mimeType?: string;
          };
          if (signJson.mode === 'signed_put' && signJson.uploadUrl && signJson.previewUrl) {
            const putRes = await fetch(signJson.uploadUrl, {
              method: 'PUT',
              headers: signJson.requiredHeaders || { 'Content-Type': file.type || 'audio/mpeg' },
              body: file,
            });
            if (putRes.ok) {
              uploadedUrl = signJson.previewUrl;
              uploadedMime = signJson.mimeType || uploadedMime;
            }
          }
        } else if (signRes.status === 413 || signRes.status === 429 || signRes.status === 400) {
          const signErr = (await signRes.json().catch(() => ({}))) as { error?: string };
          if (signErr.error) {
            setErrorMsg(signErr.error);
            setUploadingAudio(false);
            return;
          }
        }
      } catch {
        // Fall through cleanly to streaming /api/uploaded-audio proxy
      }

      if (!uploadedUrl) {
        const formData = new FormData();
        formData.append('file', file);
        const res = await fetch('/api/uploaded-audio', {
          method: 'POST',
          headers: authHeaders,
          body: formData,
        });
        const json = await res.json();
        if (!res.ok) {
          setErrorMsg(json.error || 'Audio upload failed.');
          setUploadingAudio(false);
          return;
        }
        uploadedUrl = json.url;
        uploadedMime = json.mimeType || uploadedMime;
      }

      setAudioUrl(uploadedUrl || '');
      setAudioMimeType(uploadedMime);
      setAudioSourceKind('uploaded_file');
      if (!audioLabel.trim()) {
        setAudioLabel(file.name.replace(/\.[^.]+$/, ''));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to upload audio recording.');
    } finally {
      setUploadingAudio(false);
    }
  };

  const buildAudioSubmission = (): AudioSubmissionInfo | null => {
    const trimmedUrl = audioUrl.trim();
    if (!trimmedUrl) return null;
    return {
      url: trimmedUrl,
      label:
        audioLabel.trim() ||
        (mode === 'new_bhajan'
          ? `${newTitle.trim() || 'New Bhajan'} Recording`
          : `${bhajan?.title || 'Bhajan'} Audio`),
      mimeType: audioMimeType,
      sourceKind: audioSourceKind,
    };
  };

  const buildProposedMetadata = (): ProposedMetadataPatch | undefined => {
    const patch: ProposedMetadataPatch = {};
    if (newTitle.trim()) patch.title = newTitle.trim();
    if (deity.trim()) patch.deity = deity.trim();
    if (language.trim()) patch.language = language.trim();
    if (ragaName.trim()) patch.ragaName = ragaName.trim();
    if (arohanam.trim()) patch.arohanam = arohanam.trim();
    if (avarohanam.trim()) patch.avarohanam = avarohanam.trim();
    if (firstLineSargam.trim()) patch.firstLineSargam = firstLineSargam.trim();
    if (firstLineWestern.trim()) patch.firstLineWestern = firstLineWestern.trim();
    if (notesRange.trim()) patch.notesRange = notesRange.trim();
    if (sheetMusicUrl.trim()) patch.sheetMusicUrl = sheetMusicUrl.trim();
    if (beat.trim()) patch.beat = beat.trim();
    if (tempo.trim()) patch.tempo = tempo.trim();
    if (gentsPitchRaw.trim()) patch.gentsPitchRaw = gentsPitchRaw.trim();
    if (ladiesPitchRaw.trim()) patch.ladiesPitchRaw = ladiesPitchRaw.trim();
    if (meaning.trim()) patch.meaning = meaning.trim();
    return Object.keys(patch).length > 0 ? patch : undefined;
  };

  const metadataSummaryRows = useMemo(() => {
    const patch = buildProposedMetadata();
    if (!patch) return [] as Array<[string, string]>;
    const pairs: Array<[string, string | undefined]> = [
      ['Title', patch.title],
      ['Deity / Theme', patch.deity],
      ['Language', patch.language],
      ['Raga', patch.ragaName],
      ['Arohanam', patch.arohanam],
      ['Avarohanam', patch.avarohanam],
      ['First Line Sargam', patch.firstLineSargam],
      ['First Line Western', patch.firstLineWestern],
      ['Notes Range', patch.notesRange],
      ['Sheet Music URL', patch.sheetMusicUrl],
      ['Beat / Tala', patch.beat],
      ['Tempo', patch.tempo !== undefined ? String(patch.tempo) : undefined],
      ['Gents Pitch', patch.gentsPitchRaw],
      ['Ladies Pitch', patch.ladiesPitchRaw],
      ['Meaning', patch.meaning],
    ];
    return pairs.filter((row): row is [string, string] => Boolean(row[1] && row[1].trim()));
  }, [
    newTitle,
    deity,
    language,
    ragaName,
    arohanam,
    avarohanam,
    firstLineSargam,
    firstLineWestern,
    notesRange,
    sheetMusicUrl,
    beat,
    tempo,
    gentsPitchRaw,
    ladiesPitchRaw,
    meaning,
  ]);

  const handleFollowupSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!respondToCorrection) return;
    if (!e.currentTarget.reportValidity()) return;

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const idToken = await getCurrentFirebaseIdToken();
      const res = await fetch(
        `/api/corrections/${encodeURIComponent(respondToCorrection.id)}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
          },
          body: JSON.stringify({
            action: 'submit_followup',
            contributorReply: followupReply,
            proposedLyrics: proposedLines.length > 0 ? proposedLines : undefined,
            audioSubmission: buildAudioSubmission() ?? undefined,
          }),
        },
      );
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || 'Could not submit follow-up response.');
        setSubmitting(false);
        return;
      }

      setSubmittedInfo({
        id: respondToCorrection.id,
        to: PUBLIC_CONTACT_EMAIL,
        transport: 'moderator_requeued',
        message:
          'Your clarification reply has been attached and returned to the Waiting for Approval queue.',
      });
      setSubmitting(false);
      onSubmitted();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error sending follow-up.');
      setSubmitting(false);
    }
  };

  const handleReviewSummary = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!e.currentTarget.reportValidity()) return;

    const proposedMetadata = buildProposedMetadata();
    const audioSubmission = buildAudioSubmission();

    if (!isValidAudioOrSheetUrl(audioUrl, true)) {
      setErrorMsg('Please enter a valid http(s):// audio/YouTube URL or upload an MP3 file.');
      return;
    }
    if (!isValidAudioOrSheetUrl(sheetMusicUrl, false)) {
      setErrorMsg('Please enter a valid http(s):// Sheet Music URL.');
      return;
    }

    if (mode === 'new_bhajan') {
      if (!newTitle.trim()) {
        setErrorMsg('Please enter the bhajan title.');
        return;
      }
      if (proposedLines.length === 0) {
        setErrorMsg('Please enter the bhajan lyrics (mandatory when adding a new bhajan).');
        return;
      }
    } else if (mode === 'alternate_lyrics') {
      if (proposedLines.length === 0) {
        setErrorMsg(`Please enter at least one line of ${altScript} lyrics.`);
        return;
      }
      if (baselineLines.length > 0 && !diffPreview.hasChanges) {
        setErrorMsg(`No changes detected in ${altScript} yet. Edit at least one line before reviewing.`);
        return;
      }
    } else if (mode === 'metadata_addition') {
      if (!proposedMetadata && !audioSubmission) {
        setErrorMsg('Please add at least one metadata update or upload/link an audio recording.');
        return;
      }
    } else {
      const lyricsChanged = diffPreview.hasChanges;
      if (!lyricsChanged && !proposedMetadata && !audioSubmission) {
        setErrorMsg(
          'No lyrics, metadata, or audio changes detected yet. Edit any field above before reviewing.',
        );
        return;
      }
    }

    setErrorMsg(null);
    setStep('summary');
  };

  const handleConfirmSubmit = async () => {
    if (submitting) return;
    const proposedMetadata = buildProposedMetadata();
    const audioSubmission = buildAudioSubmission();

    if (!isValidAudioOrSheetUrl(audioUrl, true)) {
      setErrorMsg('Please enter a valid http(s):// audio/YouTube URL or upload an MP3 file.');
      return;
    }
    if (!isValidAudioOrSheetUrl(sheetMusicUrl, false)) {
      setErrorMsg('Please enter a valid http(s):// Sheet Music URL.');
      return;
    }
    const submitMode: SubmissionType =
      mode === 'lyric_correction' && !diffPreview.hasChanges && (proposedMetadata || audioSubmission)
        ? 'metadata_addition'
        : mode;

    setSubmitting(true);
    setErrorMsg(null);

    try {
      const idToken =
        isAnonymousGuest || !cloudMode ? null : await getCurrentFirebaseIdToken(true);
      if (cloudMode && !isAnonymousGuest && !idToken) {
        setErrorMsg(
          'Your sign-in session could not be verified. Please sign in again, or sign out to submit anonymously.',
        );
        setSubmitting(false);
        return;
      }
      const useUniversalSairam = isAnonymousGuest || (cloudMode && !idToken);
      if (useUniversalSairam && isTurnstileConfigured() && !turnstileToken) {
        setErrorMsg('Please complete the verification check before submitting.');
        setSubmitting(false);
        return;
      }
      const effectiveScript =
        submitMode === 'alternate_lyrics' ||
        (submitMode === 'lyric_correction' && !hasAuthenticLyrics(bhajan, romanSet?.lines))
          ? altScript
          : submitMode === 'new_bhajan'
            ? language.trim() || 'Sanskrit / Hindi'
            : 'Roman';
      const effectiveReason = useUniversalSairam
        ? reasonOrSource.trim() || 'Suggested via Universal Sairam community change request'
        : reasonOrSource.trim() || 'Submitted via bhaJamISai';

      const res = await fetch('/api/corrections', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          bhajanId: submitMode === 'new_bhajan' ? undefined : bhajan?.id,
          bhajanTitle: submitMode === 'new_bhajan' ? newTitle.trim() : bhajan?.title,
          submissionType: submitMode,
          script: effectiveScript,
          alternateScriptKind:
            submitMode === 'alternate_lyrics' && altScriptKind.trim()
              ? altScriptKind.trim()
              : undefined,
          proposedLyrics: submitMode === 'metadata_addition' ? [] : proposedLines,
          proposedMetadata,
          audioSubmission,
          reasonOrSource: effectiveReason,
          submitterName: useUniversalSairam ? UNIVERSAL_SAIRAM_NAME : submitterName,
          submitterEmail: useUniversalSairam ? UNIVERSAL_SAIRAM_EMAIL : submitterEmail,
          submitterUid: !useUniversalSairam && (idToken || !cloudMode) ? user?.uid || null : null,
          universalSairam: useUniversalSairam,
          turnstileToken: useUniversalSairam ? turnstileToken : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || 'Could not submit change request.');
        setSubmitting(false);
        return;
      }

      setSubmittedInfo({
        id: json.correction.id,
        to: PUBLIC_CONTACT_EMAIL,
        transport: json.emailNotification?.transport || 'local_dev_outbox',
      });
      setSubmitting(false);
      onSubmitted();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error submitting change request.');
      setSubmitting(false);
    }
  };

  const renderAudioSection = (heading: string) => (
    <div className="audio-preview-card" style={{ marginBottom: '0.9rem' }}>
      <div className="control-label" style={{ marginBottom: '0.45rem' }}>
        {heading}
      </div>
      <div className="pitch-grid" style={{ marginBottom: '0.5rem' }}>
        <div className="form-field" style={{ marginBottom: 0 }}>
          <label htmlFor="corr-audio-file">Upload MP3 / Audio (.mp3, .m4a, .wav, .ogg)</label>
          <input
            id="corr-audio-file"
            type="file"
            accept=".mp3,.m4a,.mp4,.aac,.wav,.ogg,.opus,.webm,audio/*"
            className="input-control"
            disabled={uploadingAudio}
            onChange={handleAudioFileUpload}
          />
          {uploadingAudio && (
            <span className="field-hint">Uploading recording to hosted bhaJamISai audio store…</span>
          )}
        </div>
        <div className="form-field" style={{ marginBottom: 0 }}>
          <label htmlFor="corr-audio-url">Or Paste Audio MP3 / YouTube URL</label>
          <input
            id="corr-audio-url"
            type="text"
            inputMode="url"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="https://... (MP3, Audio, or YouTube link)"
            className="input-control"
            value={audioUrl}
            onChange={(e) => {
              setAudioUrl(e.target.value);
              setAudioSourceKind(
                e.target.value.startsWith('/api/uploaded-audio') ? 'uploaded_file' : 'external_url',
              );
            }}
          />
        </div>
        <div className="form-field" style={{ marginBottom: 0 }}>
          <label htmlFor="corr-audio-label">Recording Label (optional)</label>
          <input
            id="corr-audio-label"
            type="text"
            placeholder="e.g., Sai Bhajan Choir / Alternate Solo"
            className="input-control"
            value={audioLabel}
            onChange={(e) => setAudioLabel(e.target.value)}
          />
        </div>
      </div>
      {audioUrl && (
        <div style={{ marginTop: '0.5rem' }}>
          {/(?:youtube\.com|youtu\.be)/i.test(audioUrl) ? (
            <span className="field-hint">
              Video link attached:{' '}
              <a href={audioUrl} target="_blank" rel="noopener noreferrer">
                {audioUrl}
              </a>
            </span>
          ) : (
            <audio controls preload="metadata" src={audioUrl} style={{ width: '100%' }} />
          )}
        </div>
      )}
    </div>
  );

  const audioSubmissionSummary = buildAudioSubmission();

  return (
    <dialog
      ref={dialogRef}
      id="suggest-correction-dialog"
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="correction-dialog-title"
    >
      <div className="dialog-inner">
        <div className="dialog-header">
          <div>
            <h2 id="correction-dialog-title">
              {respondToCorrection
                ? respondToCorrection.status === 'rejected'
                  ? 'Respond to Moderator Decision'
                  : 'Respond to Moderator Question'
                : step === 'summary'
                  ? 'Review Change Request Summary'
                  : mode === 'new_bhajan'
                    ? 'Add New Bhajan'
                    : 'Suggest Change'}
            </h2>
            <span className="field-hint">
              {respondToCorrection ? (
                <>
                  Submission: <strong>{respondToCorrection.bhajanTitle}</strong> · ID{' '}
                  <code>{respondToCorrection.id}</code>
                </>
              ) : mode === 'new_bhajan' ? (
                'Fill in bhajan title & lyrics (required); metadata & audio/video links are optional'
              ) : (
                <>
                  Bhajan: <strong>{bhajan?.title || 'Catalog Entry'}</strong> · Script:{' '}
                  <strong>{targetScriptLabel}</strong>
                </>
              )}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => dialogRef.current?.close()}
            aria-label="Close contribution dialog"
          >
            Close
          </button>
        </div>

        {submittedInfo ? (
          <div className="control-box">
            <div className="badge badge-pending" style={{ marginBottom: '0.6rem' }}>
              Change Request Queued · ID {submittedInfo.id}
            </div>
            <p style={{ margin: '0 0 0.75rem 0' }}>
              {submittedInfo.message ||
                `Your change request was submitted to the Admin Queue for review (${submittedInfo.to}).${
                  !isAnonymousGuest
                    ? ' You can track its status and any admin response inside your Account menu -> My Suggestions.'
                    : ''
                }`}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
              {isAdminUser && (
                <Link href={`/admin/corrections?selected=${submittedInfo.id}`} className="btn btn-primary">
                  View in Admin Moderation Queue
                </Link>
              )}
              <button
                type="button"
                className={isAdminUser ? 'btn' : 'btn btn-primary'}
                onClick={() => dialogRef.current?.close()}
              >
                Back to bhaJamISai
              </button>
            </div>
          </div>
        ) : respondToCorrection ? (
          <form onSubmit={handleFollowupSubmit}>
            {respondToCorrection.status === 'rejected' && respondToCorrection.reviewNote && (
              <div
                className="control-box"
                style={{
                  marginBottom: '0.9rem',
                  borderColor: 'var(--danger)',
                  background: '#FEF2F2',
                  color: '#7F1D1D',
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: '0.25rem' }}>
                  Rejection Reason (
                  {respondToCorrection.reviewedBy &&
                  respondToCorrection.reviewedBy.trim().toLowerCase() !== ADMIN_EMAIL.trim().toLowerCase()
                    ? respondToCorrection.reviewedBy
                    : PUBLIC_CONTACT_EMAIL}
                  ):
                </div>
                <div style={{ whiteSpace: 'pre-wrap' }}>{respondToCorrection.reviewNote}</div>
              </div>
            )}
            {respondToCorrection.infoRequestNote && (
              <div
                className="control-box"
                style={{
                  marginBottom: '0.9rem',
                  borderColor: '#f59e0b',
                  background: '#fef3c7',
                  color: '#78350f',
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: '0.25rem' }}>
                  Moderator Note (
                  {respondToCorrection.reviewedBy &&
                  respondToCorrection.reviewedBy.trim().toLowerCase() !== ADMIN_EMAIL.trim().toLowerCase()
                    ? respondToCorrection.reviewedBy
                    : PUBLIC_CONTACT_EMAIL}
                  ):
                </div>
                <div style={{ whiteSpace: 'pre-wrap' }}>{respondToCorrection.infoRequestNote}</div>
              </div>
            )}

            <div className="form-field">
              <label htmlFor="followup-reply">Your Clarification / Additional Details</label>
              <textarea
                id="followup-reply"
                rows={4}
                required
                autoFocus
                className="textarea-control"
                placeholder="Share the source reference, recording context, or clarified lyrics..."
                value={followupReply}
                onChange={(e) => setFollowupReply(e.target.value)}
              />
            </div>

            {respondToCorrection.submissionType !== 'metadata_addition' && (
              <div className="form-field">
                <label htmlFor="followup-lyrics">Updated Proposed Lyrics (optional refinement)</label>
                <textarea
                  id="followup-lyrics"
                  rows={5}
                  className="textarea-control"
                  value={lyricsText}
                  onChange={(e) => setLyricsText(e.target.value)}
                />
              </div>
            )}

            {renderAudioSection('Attach or Update Audio Recording (optional)')}

            {errorMsg && (
              <p style={{ color: 'var(--danger)', fontSize: '0.88rem', marginBottom: '0.8rem' }}>
                {errorMsg}
              </p>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
              <button
                type="button"
                className="btn"
                onClick={() => dialogRef.current?.close()}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={submitting || uploadingAudio}>
                {submitting ? 'Sending Follow-Up…' : 'Send Follow-Up to Moderator'}
              </button>
            </div>
          </form>
        ) : step === 'summary' ? (
          <div>
            <div className="control-box" style={{ marginBottom: '0.9rem', display: 'grid', gap: '0.65rem' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', alignItems: 'center' }}>
                <span className="badge badge-verified">
                  {mode === 'new_bhajan' ? 'New Bhajan' : 'Change Request'}
                </span>
                <span className="badge badge-pending">Script: {targetScriptLabel}</span>
                {mode === 'alternate_lyrics' && activeTargetScriptKind !== 'roman' && (
                  <span className="badge">Roman lyrics preserved</span>
                )}
                <span className="badge">
                  Submitter: {isAnonymousGuest ? `${UNIVERSAL_SAIRAM_NAME} (Anonymous)` : submitterName}
                </span>
              </div>
              <div>
                <strong>Bhajan Title:</strong>{' '}
                {mode === 'new_bhajan' ? newTitle.trim() : newTitle.trim() || bhajan?.title}
              </div>

              {mode !== 'metadata_addition' && proposedLines.length > 0 && (
                <div>
                  <strong>
                    {mode === 'new_bhajan'
                      ? `Lyrics (${proposedLines.length} lines):`
                      : (mode === 'lyric_correction' || (mode === 'alternate_lyrics' && baselineLines.length > 0)) &&
                          diffPreview.hasChanges
                        ? `${targetScriptLabel} Diff (+${diffPreview.addedCount} / −${diffPreview.removedCount}):`
                        : `${targetScriptLabel} Lyrics (${proposedLines.length} lines):`}
                  </strong>
                  <div className="diff-box" style={{ maxHeight: '180px', overflowY: 'auto', marginTop: '0.35rem' }}>
                    {(mode === 'lyric_correction' || (mode === 'alternate_lyrics' && baselineLines.length > 0)) &&
                    diffPreview.hasChanges ? (
                      diffPreview.lines.map((d, i) => (
                        <div
                          key={`${i}-${d.type}`}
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
                    ) : (
                      proposedLines.map((line, i) => (
                        <div key={`${i}-${line}`} className="diff-line">
                          {line}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {metadataSummaryRows.length > 0 && (
                <div>
                  <strong>Metadata Suggestions:</strong>
                  <div className="meta-summary-grid" style={{ marginTop: '0.35rem' }}>
                    {metadataSummaryRows.map(([k, v]) => (
                      <div key={k} className="meta-summary-row">
                        <span className="field-hint" style={{ margin: 0 }}>{k}:</span>{' '}
                        <strong>{v}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {audioSubmissionSummary && (
                <div>
                  <strong>Attached Audio / Video Recording:</strong>{' '}
                  <span>{audioSubmissionSummary.label}</span>
                  <div style={{ marginTop: '0.3rem' }}>
                    {/(?:youtube\.com|youtu\.be)/i.test(audioSubmissionSummary.url) ? (
                      <a
                        href={audioSubmissionSummary.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {audioSubmissionSummary.url}
                      </a>
                    ) : (
                      <audio controls preload="metadata" src={audioSubmissionSummary.url} style={{ width: '100%' }} />
                    )}
                  </div>
                </div>
              )}

              {reasonOrSource.trim() && (
                <div>
                  <strong>Source / Note:</strong> {reasonOrSource.trim()}
                </div>
              )}
            </div>

            {isAnonymousGuest && (
              <div style={{ marginBottom: '0.75rem' }}>
                <TurnstileWidget onToken={setTurnstileToken} />
              </div>
            )}

            {errorMsg && (
              <p style={{ color: 'var(--danger)', fontSize: '0.88rem', marginBottom: '0.8rem' }}>
                {errorMsg}
              </p>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.6rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn"
                disabled={submitting}
                onClick={() => {
                  setErrorMsg(null);
                  setTurnstileToken(null);
                  setStep('edit');
                }}
              >
                ← Back &amp; Modify
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={submitting}
                onClick={() => void handleConfirmSubmit()}
              >
                {submitting ? 'Submitting to Admin Queue…' : 'Confirm & Submit Change Request'}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleReviewSummary}>
            {focusFields.length > 0 && (
              <div
                className="control-box"
                style={{
                  marginBottom: '0.9rem',
                  borderColor: '#f59e0b',
                  background: '#fef3c7',
                  color: '#78350f',
                  fontSize: '0.84rem',
                }}
              >
                <strong>Help complete missing fields:</strong> {focusFields.join(', ')}
              </div>
            )}

            {isAnonymousGuest && (
              <div
                className="control-box"
                style={{
                  marginBottom: '0.9rem',
                  borderColor: 'var(--accent)',
                  background: 'var(--active-indicator-bg)',
                  fontSize: '0.86rem',
                }}
              >
                <strong>Universal Sairam (Anonymous)</strong> — No login needed. You can suggest any
                lyric, metadata, or audio change and review a summary before submitting. Sign in if
                you want to track your submission status in My Suggestions.
              </div>
            )}

            {bhajan && (
              <fieldset style={{ border: 0, padding: 0, margin: '0 0 1rem 0' }}>
                <legend className="control-label" style={{ marginBottom: '0.45rem' }}>
                  Choose Request Type
                </legend>
                <div className="mode-selector-grid">
                  {SUBMISSION_OPTIONS.map((opt) => (
                    <label key={opt.value} className="mode-option-card">
                      <input
                        type="radio"
                        name="submissionType"
                        value={opt.value}
                        checked={mode === opt.value}
                        onChange={() => handleModeChange(opt.value)}
                      />
                      <span>
                        <span className="mode-option-title">{opt.title}</span>
                        <span className="mode-option-desc">{opt.description}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            <div className="pitch-grid" style={{ marginBottom: '0.6rem' }}>
              <div className="form-field">
                <label htmlFor="corr-new-title">
                  {mode === 'new_bhajan' ? 'Bhajan Title (required)' : 'Suggested Title Override (optional)'}
                </label>
                <input
                  id="corr-new-title"
                  type="text"
                  required={mode === 'new_bhajan'}
                  placeholder={bhajan?.title || 'e.g., Sai Prem Devara'}
                  className="input-control"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="corr-meta-deity">Deity / Theme (optional)</label>
                <input
                  id="corr-meta-deity"
                  type="text"
                  placeholder={bhajan?.deity || 'e.g., Sai, Ganesha, Devi, Sarva Dharma'}
                  className="input-control"
                  value={deity}
                  onChange={(e) => setDeity(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="corr-meta-lang">Primary Language (optional)</label>
                <input
                  id="corr-meta-lang"
                  type="text"
                  placeholder={bhajan?.language || 'Sanskrit / Hindi'}
                  className="input-control"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                />
              </div>
            </div>

            {mode === 'alternate_lyrics' && bhajan && (
              <div
                className="control-box"
                style={{
                  marginBottom: '0.75rem',
                  borderColor: 'var(--accent)',
                  background: 'var(--active-indicator-bg)',
                  fontSize: '0.84rem',
                }}
              >
                {activeTargetScriptKind === 'devanagari'
                  ? 'Editing Devanagari script — your fix replaces the auto-transliterated Devanagari version and improves derived regional Indic scripts. Roman lyrics will remain unchanged.'
                  : activeTargetScriptKind === 'japanese'
                    ? 'Editing Japanese (日本語) script — your fix saves a curated Japanese version. Romaji (Roman) lyrics will remain unchanged.'
                    : activeTargetScriptKind !== 'roman'
                      ? `Editing ${altScript} script only — your fix saves a curated ${altScript} version. Roman lyrics and other scripts will remain unchanged.`
                      : 'Adding an alternate Roman / choir variant alongside the primary lyrics.'}
              </div>
            )}

            {(mode === 'alternate_lyrics' ||
              (mode === 'lyric_correction' && !hasAuthenticLyrics(bhajan, romanSet?.lines))) && (
              <div className="pitch-grid" style={{ marginBottom: '0.6rem' }}>
                <div className="form-field">
                  <label htmlFor="corr-alt-script">
                    {mode === 'alternate_lyrics' ? 'Target Script / Writing System' : 'Lyrics Script / Language'}
                  </label>
                  <select
                    id="corr-alt-script"
                    className="select-control"
                    value={altScript}
                    onChange={(e) => handleAltScriptChange(e.target.value)}
                  >
                    {SCRIPT_CHOICES.map((sc) => (
                      <option key={sc} value={sc}>
                        {sc}
                      </option>
                    ))}
                  </select>
                </div>
                {mode === 'alternate_lyrics' && (
                  <div className="form-field">
                    <label htmlFor="corr-alt-kind">Optional Edition / Choir Variant Label</label>
                    <input
                      id="corr-alt-kind"
                      type="text"
                      placeholder="e.g., Prasanthi Bhajanawali or Devanagari"
                      className="input-control"
                      value={altScriptKind}
                      onChange={(e) => setAltScriptKind(e.target.value)}
                    />
                  </div>
                )}
              </div>
            )}

            {mode !== 'metadata_addition' && (
              <div className="form-field">
                <label htmlFor="corr-lyrics">
                  {mode === 'new_bhajan'
                    ? 'Bhajan Lyrics (required — one line per verse)'
                    : mode === 'alternate_lyrics'
                      ? `Lyrics in ${altScript}`
                      : 'Roman / Primary Lyrics (optional if only suggesting metadata or audio changes)'}
                </label>
                <textarea
                  id="corr-lyrics"
                  rows={6}
                  required={mode === 'new_bhajan' || mode === 'alternate_lyrics'}
                  className="textarea-control"
                  placeholder="Enter bhajan lyrics line by line..."
                  value={lyricsText}
                  onChange={(e) => setLyricsText(e.target.value)}
                />
              </div>
            )}

            {(mode === 'lyric_correction' || (mode === 'alternate_lyrics' && baselineLines.length > 0)) && bhajan && (
              <div style={{ marginBottom: '0.9rem' }}>
                <div className="control-label">
                  Live Diff Preview — {targetScriptLabel} (+{diffPreview.addedCount} / −{diffPreview.removedCount})
                </div>
                <div className="diff-box" style={{ maxHeight: '140px', overflowY: 'auto' }}>
                  {diffPreview.lines.map((d, i) => (
                    <div
                      key={`${i}-${d.type}`}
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
                  ))}
                </div>
              </div>
            )}
            {mode === 'alternate_lyrics' && baselineLines.length === 0 && bhajan && (
              <p className="field-hint" style={{ margin: '0 0 0.85rem' }}>
                Adding new <strong>{altScript}</strong> script alongside Roman lyrics (Roman lyrics will not be replaced).
              </p>
            )}

            {renderAudioSection(
              mode === 'new_bhajan'
                ? 'Optional Audio / Video Recording (upload MP3 or paste MP3 / YouTube URL)'
                : 'Optional Alternate Audio / Video Recording (upload MP3 or paste MP3 / YouTube URL)',
            )}

            <div className="pitch-grid" style={{ marginBottom: '0.6rem' }}>
              <div className="form-field">
                <label htmlFor="corr-raga">Raga (optional)</label>
                <input
                  id="corr-raga"
                  type="text"
                  placeholder={bhajan?.raga?.name || 'e.g., Hamsadhwani'}
                  className="input-control"
                  value={ragaName}
                  onChange={(e) => setRagaName(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="corr-gents">Gents Pitch (optional)</label>
                <input
                  id="corr-gents"
                  type="text"
                  placeholder={bhajan?.gentsPitch?.raw || 'e.g., 1.5 Pancham / C#'}
                  className="input-control"
                  value={gentsPitchRaw}
                  onChange={(e) => setGentsPitchRaw(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="corr-ladies">Ladies Pitch (optional)</label>
                <input
                  id="corr-ladies"
                  type="text"
                  placeholder={bhajan?.ladiesPitch?.raw || 'e.g., 6 Pancham / A'}
                  className="input-control"
                  value={ladiesPitchRaw}
                  onChange={(e) => setLadiesPitchRaw(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="corr-beat">Beat / Tala (optional)</label>
                <input
                  id="corr-beat"
                  type="text"
                  placeholder={bhajan?.beat || 'e.g., Kaharwa (8 beat)'}
                  className="input-control"
                  value={beat}
                  onChange={(e) => setBeat(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="corr-tempo">Tempo / Speed (optional)</label>
                <select
                  id="corr-tempo"
                  className="select-control"
                  value={tempo}
                  onChange={(e) => setTempo(e.target.value)}
                >
                  <option value="">Keep / Unchanged ({bhajan?.tempo || 'Auto'})</option>
                  {CANONICAL_TEMPO_OPTIONS.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-field">
                <label htmlFor="corr-meaning">Meaning / Notes (optional)</label>
                <input
                  id="corr-meaning"
                  type="text"
                  placeholder="Concise devotional translation..."
                  className="input-control"
                  value={meaning}
                  onChange={(e) => setMeaning(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="corr-arohanam">Arohanam (optional)</label>
                <input
                  id="corr-arohanam"
                  type="text"
                  placeholder={bhajan?.raga?.arohanam || 'e.g., S R2 G3 P D2 S'}
                  className="input-control"
                  value={arohanam}
                  onChange={(e) => setArohanam(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="corr-avarohanam">Avarohanam (optional)</label>
                <input
                  id="corr-avarohanam"
                  type="text"
                  placeholder={bhajan?.raga?.avarohanam || 'e.g., S D2 P G3 R2 S'}
                  className="input-control"
                  value={avarohanam}
                  onChange={(e) => setAvarohanam(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="corr-first-sargam">First Line Sargam (optional)</label>
                <input
                  id="corr-first-sargam"
                  type="text"
                  placeholder={bhajan?.firstLineNotes?.sargam || 'e.g., S R G P...'}
                  className="input-control"
                  value={firstLineSargam}
                  onChange={(e) => setFirstLineSargam(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="corr-first-western">First Line Western in C (optional)</label>
                <input
                  id="corr-first-western"
                  type="text"
                  placeholder={bhajan?.firstLineNotes?.westernInC || 'e.g., C D E G...'}
                  className="input-control"
                  value={firstLineWestern}
                  onChange={(e) => setFirstLineWestern(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="corr-notes-range">Notes Range (optional)</label>
                <input
                  id="corr-notes-range"
                  type="text"
                  placeholder={bhajan?.notesRange || 'e.g., Lowest S / C · Highest G2 / E'}
                  className="input-control"
                  value={notesRange}
                  onChange={(e) => setNotesRange(e.target.value)}
                />
              </div>
              <div className="form-field">
                <label htmlFor="corr-sheet-url">Sheet Music URL (optional)</label>
                <input
                  id="corr-sheet-url"
                  type="text"
                  inputMode="url"
                  placeholder={bhajan?.sheetMusicUrl || 'https://...'}
                  className="input-control"
                  value={sheetMusicUrl}
                  onChange={(e) => setSheetMusicUrl(e.target.value)}
                />
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="corr-reason">Reference Source / Reason (optional)</label>
              <input
                id="corr-reason"
                type="text"
                placeholder="e.g., Sai Rhythms, Prasanthi Bhajanawali, or A Bhajan A Day"
                className="input-control"
                value={reasonOrSource}
                onChange={(e) => setReasonOrSource(e.target.value)}
              />
            </div>

            {!isAnonymousGuest && (
              <div className="pitch-grid">
                <div className="form-field">
                  <label htmlFor="corr-name">Your Name</label>
                  <input
                    id="corr-name"
                    type="text"
                    required
                    autoComplete="name"
                    className="input-control"
                    value={submitterName}
                    onChange={(e) => setSubmitterName(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="corr-email">Your Email (for admin response updates)</label>
                  <input
                    id="corr-email"
                    type="email"
                    required
                    autoComplete="email"
                    spellCheck={false}
                    className="input-control"
                    value={submitterEmail}
                    onChange={(e) => setSubmitterEmail(e.target.value)}
                  />
                </div>
              </div>
            )}

            {errorMsg && (
              <p style={{ color: 'var(--danger)', fontSize: '0.88rem', marginBottom: '0.8rem' }}>
                {errorMsg}
              </p>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem' }}>
              <button
                type="button"
                className="btn"
                onClick={() => dialogRef.current?.close()}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={submitting || uploadingAudio}
              >
                Review Summary →
              </button>
            </div>
          </form>
        )}
      </div>
    </dialog>
  );
}
