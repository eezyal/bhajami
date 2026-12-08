import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  CANONICAL_TEMPO_OPTIONS,
  UNIVERSAL_SAIRAM_EMAIL,
  UNIVERSAL_SAIRAM_NAME,
  findResolvedLyricsSetForScript,
  hasAuthenticBhajanLyrics,
  mapScriptLabelToKind,
  resolveBhajanLyricsSets,
  scriptKindToFormChoice,
  type AudioSubmissionInfo,
  type Bhajan,
  type DevotionalThemeDefinition,
  type LyricsScriptKind,
  type ProposedMetadataPatch,
  type SubmissionType,
} from '@bhajami/shared';
import { DevotionalButton } from './DevotionalButton';
import { getMobileFirebaseIdToken, type MobileSessionUser } from '../lib/mobile-firebase';
import { buildMobileWriteSecurityHeaders } from '../lib/mobile-integrity';

const MOBILE_SCRIPT_OPTIONS = [
  'Sanskrit / Hindi (Roman)',
  'Devanagari (Hindi / Sanskrit / Marathi / Nepali)',
  'Telugu',
  'Tamil',
  'Kannada',
  'Malayalam',
  'Gujarati',
  'Gurmukhi (Punjabi)',
  'Bengali',
  'Assamese',
  'Japanese (日本語)',
  'English',
  'Spanish',
] as const;

interface SuggestLyricsModalProps {
  visible: boolean;
  onClose: () => void;
  theme: DevotionalThemeDefinition;
  bhajan: Bhajan | null;
  activeScriptIndex?: number;
  initialMode?: SubmissionType;
  initialScript?: LyricsScriptKind | null;
  initialNewTitle?: string;
  user: MobileSessionUser | null;
  apiBaseUrl: string;
  onSubmitted?: () => void;
}

export function SuggestLyricsModal({
  visible,
  onClose,
  theme,
  bhajan,
  activeScriptIndex = 0,
  initialMode = 'lyric_correction',
  initialScript = null,
  initialNewTitle = '',
  user,
  apiBaseUrl,
  onSubmitted,
}: SuggestLyricsModalProps) {
  const hasExisting = useMemo(() => hasAuthenticBhajanLyrics(bhajan), [bhajan]);
  const resolvedSets = useMemo(() => resolveBhajanLyricsSets(bhajan), [bhajan]);
  const romanSet = useMemo(
    () => findResolvedLyricsSetForScript(bhajan, 'roman') ?? resolvedSets[0] ?? null,
    [bhajan, resolvedSets],
  );
  const activeSet = resolvedSets[activeScriptIndex] ?? romanSet ?? bhajan?.lyricsSets?.[0] ?? null;

  const [step, setStep] = useState<'edit' | 'summary'>('edit');
  const [mode, setMode] = useState<SubmissionType>(initialMode);
  const [titleField, setTitleField] = useState('');
  const [script, setScript] = useState<string>('Sanskrit / Hindi (Roman)');
  const [lyricsText, setLyricsText] = useState('');
  const [deity, setDeity] = useState('');
  const [language, setLanguage] = useState('');
  const [ragaName, setRagaName] = useState('');
  const [beat, setBeat] = useState('');
  const [tempo, setTempo] = useState('');
  const [gentsPitchRaw, setGentsPitchRaw] = useState('');
  const [ladiesPitchRaw, setLadiesPitchRaw] = useState('');
  const [meaning, setMeaning] = useState('');
  const [audioUrl, setAudioUrl] = useState('');
  const [audioLabel, setAudioLabel] = useState('');
  const [audioMimeType, setAudioMimeType] = useState<string | undefined>(undefined);
  const [audioSourceKind, setAudioSourceKind] = useState<'uploaded_file' | 'external_url'>(
    'external_url',
  );
  const [uploadingAudio, setUploadingAudio] = useState(false);
  const [reasonOrSource, setReasonOrSource] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const webFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!visible) return;
    setStep('edit');
    setErrorMsg(null);
    setSubmittedId(null);
    const requestedNonRoman =
      bhajan && initialScript && initialScript !== 'roman' ? initialScript : null;
    const resolvedMode: SubmissionType = !bhajan
      ? 'new_bhajan'
      : requestedNonRoman
        ? 'alternate_lyrics'
        : initialMode;
    setMode(resolvedMode);
    setTitleField(resolvedMode === 'new_bhajan' ? initialNewTitle.trim() : '');
    const nextScriptChoice = requestedNonRoman
      ? scriptKindToFormChoice(requestedNonRoman)
      : resolvedMode === 'alternate_lyrics'
        ? scriptKindToFormChoice('devanagari')
        : hasExisting
          ? romanSet?.language || 'Sanskrit / Hindi (Roman)'
          : 'Sanskrit / Hindi (Roman)';
    setScript(nextScriptChoice);
    if (resolvedMode === 'alternate_lyrics' && bhajan) {
      const targetKind = requestedNonRoman ?? mapScriptLabelToKind(nextScriptChoice);
      const targetSet = findResolvedLyricsSetForScript(bhajan, targetKind ?? nextScriptChoice);
      setLyricsText(targetSet?.lines?.length ? targetSet.lines.join('\n') : '');
    } else if (resolvedMode === 'lyric_correction' && hasExisting) {
      const baseSet = activeSet?.script === 'roman' ? activeSet : romanSet;
      setLyricsText(baseSet?.lines?.length ? baseSet.lines.join('\n') : '');
    } else {
      setLyricsText('');
    }
    setDeity('');
    setLanguage('');
    setRagaName('');
    setBeat('');
    setTempo('');
    setGentsPitchRaw('');
    setLadiesPitchRaw('');
    setMeaning('');
    setAudioUrl('');
    setAudioLabel('');
    setAudioMimeType(undefined);
    setAudioSourceKind('external_url');
    setReasonOrSource('');
  }, [activeSet, bhajan, hasExisting, initialMode, initialNewTitle, initialScript, romanSet, visible]);

  const handleModeChange = (nextMode: SubmissionType) => {
    setMode(nextMode);
    setErrorMsg(null);
    if (nextMode === 'lyric_correction') {
      const baseSet = activeSet?.script === 'roman' ? activeSet : romanSet;
      setScript(hasExisting ? baseSet?.language || 'Sanskrit / Hindi (Roman)' : 'Sanskrit / Hindi (Roman)');
      setLyricsText(hasExisting && baseSet?.lines?.length ? baseSet.lines.join('\n') : '');
    } else if (nextMode === 'alternate_lyrics') {
      const nextChoice =
        initialScript && initialScript !== 'roman'
          ? scriptKindToFormChoice(initialScript)
          : scriptKindToFormChoice('devanagari');
      setScript(nextChoice);
      const targetSet = bhajan
        ? findResolvedLyricsSetForScript(bhajan, mapScriptLabelToKind(nextChoice) ?? nextChoice)
        : undefined;
      setLyricsText(targetSet?.lines?.length ? targetSet.lines.join('\n') : '');
    } else if (nextMode === 'new_bhajan') {
      setScript('Sanskrit / Hindi (Roman)');
      setLyricsText('');
    }
  };

  const targetBaselineSet = useMemo(() => {
    if (!bhajan || mode === 'new_bhajan') return null;
    if (mode === 'alternate_lyrics') {
      return findResolvedLyricsSetForScript(bhajan, mapScriptLabelToKind(script) ?? script) ?? null;
    }
    return (activeSet?.script === 'roman' ? activeSet : romanSet) ?? null;
  }, [activeSet, bhajan, mode, romanSet, script]);

  const targetScriptKind = useMemo(
    () => mapScriptLabelToKind(script) ?? 'roman',
    [script],
  );

  const handleSelectAltScript = (nextChoice: string) => {
    const prevNorm = lines.join('\n');
    const prevBaseNorm = (targetBaselineSet?.lines ?? []).map((l) => l.trim()).filter(Boolean).join('\n');
    setScript(nextChoice);
    setErrorMsg(null);
    if (bhajan && mode === 'alternate_lyrics' && (prevNorm === '' || prevNorm === prevBaseNorm)) {
      const nextSet = findResolvedLyricsSetForScript(
        bhajan,
        mapScriptLabelToKind(nextChoice) ?? nextChoice,
      );
      setLyricsText(nextSet?.lines?.length ? nextSet.lines.join('\n') : '');
    }
  };

  const lines = useMemo(
    () =>
      lyricsText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean),
    [lyricsText],
  );

  const buildProposedMetadata = (): ProposedMetadataPatch | undefined => {
    const patch: ProposedMetadataPatch = {};
    if (titleField.trim()) patch.title = titleField.trim();
    if (deity.trim()) patch.deity = deity.trim();
    if (language.trim()) patch.language = language.trim();
    if (ragaName.trim()) patch.ragaName = ragaName.trim();
    if (beat.trim()) patch.beat = beat.trim();
    if (tempo.trim()) patch.tempo = tempo.trim();
    if (gentsPitchRaw.trim()) patch.gentsPitchRaw = gentsPitchRaw.trim();
    if (ladiesPitchRaw.trim()) patch.ladiesPitchRaw = ladiesPitchRaw.trim();
    if (meaning.trim()) patch.meaning = meaning.trim();
    return Object.keys(patch).length > 0 ? patch : undefined;
  };

  const buildAudioSubmission = (): AudioSubmissionInfo | null => {
    const trimmedUrl = audioUrl.trim();
    if (!trimmedUrl) return null;
    return {
      url: trimmedUrl,
      label:
        audioLabel.trim() ||
        (mode === 'new_bhajan'
          ? `${titleField.trim() || 'New Bhajan'} Recording`
          : `${bhajan?.title || 'Bhajan'} Audio`),
      mimeType: audioMimeType,
      sourceKind: audioSourceKind,
    };
  };

  const handleWebAudioFileChange = async (fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file) return;
    setUploadingAudio(true);
    setErrorMsg(null);
    try {
      const securityHeaders = await buildMobileWriteSecurityHeaders('uploaded_audio');
      const formData = new FormData();
      formData.append('file', file);
      const headers: Record<string, string> = { ...securityHeaders };
      if (!headers.Authorization) {
        headers['x-bhajami-universal-sairam'] = '1';
      }
      const base = apiBaseUrl.replace(/\/$/, '');
      const res = await fetch(`${base}/api/uploaded-audio`, {
        method: 'POST',
        headers,
        body: formData,
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        url?: string;
        mimeType?: string;
      };
      if (!res.ok || !json.url) {
        setErrorMsg(json.error || `Audio upload failed (HTTP ${res.status}).`);
        return;
      }
      setAudioUrl(json.url);
      setAudioMimeType(json.mimeType);
      setAudioSourceKind('uploaded_file');
      if (!audioLabel.trim()) {
        setAudioLabel(file.name.replace(/\.[^.]+$/, ''));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to upload audio file.');
    } finally {
      setUploadingAudio(false);
    }
  };

  const handleReviewSummary = () => {
    setErrorMsg(null);
    const meta = buildProposedMetadata();
    const audio = buildAudioSubmission();

    if (mode === 'new_bhajan') {
      if (!titleField.trim()) {
        setErrorMsg('Please enter the bhajan title.');
        return;
      }
      if (lines.length === 0) {
        setErrorMsg('Please enter at least one line of bhajan lyrics (mandatory for adding a new bhajan).');
        return;
      }
    } else if (mode === 'alternate_lyrics') {
      if (lines.length === 0) {
        setErrorMsg(`Please enter at least one line of ${script} lyrics.`);
        return;
      }
      const origLines = targetBaselineSet?.lines ?? [];
      if (origLines.length > 0) {
        const changed =
          lines.length !== origLines.length ||
          lines.some((line, i) => line !== (origLines[i] || '').trim());
        if (!changed) {
          setErrorMsg(`No changes detected in ${script} yet. Edit at least one line before reviewing.`);
          return;
        }
      }
    } else if (mode === 'metadata_addition') {
      if (!meta && !audio) {
        setErrorMsg('Please fill in at least one metadata field or attach an audio/video link.');
        return;
      }
    } else {
      const origLines = targetBaselineSet?.lines ?? [];
      const lyricsChanged =
        lines.length !== origLines.length ||
        lines.some((line, i) => line !== (origLines[i] || '').trim());
      if (!lyricsChanged && !meta && !audio) {
        setErrorMsg('No lyrics, metadata, or audio changes detected yet.');
        return;
      }
    }

    setStep('summary');
  };

  const handleConfirmSubmit = async () => {
    if (submitting) return;
    const meta = buildProposedMetadata();
    const audio = buildAudioSubmission();
    const origLines = targetBaselineSet?.lines ?? [];
    const lyricsChanged =
      lines.length !== origLines.length ||
      lines.some((line, i) => line !== (origLines[i] || '').trim());
    const effectiveMode: SubmissionType =
      mode === 'lyric_correction' && !lyricsChanged && (meta || audio)
        ? 'metadata_addition'
        : mode;

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const securityHeaders = await buildMobileWriteSecurityHeaders('correction');
      const idToken = user ? await getMobileFirebaseIdToken() : null;
      const useUniversalSairam = !user || !idToken;
      const submitterName = useUniversalSairam
        ? UNIVERSAL_SAIRAM_NAME
        : user?.name?.trim() || user?.email?.split('@')[0] || 'bhaJamISai Member';
      const submitterEmail = useUniversalSairam
        ? UNIVERSAL_SAIRAM_EMAIL
        : user?.email?.trim() || UNIVERSAL_SAIRAM_EMAIL;

      const base = apiBaseUrl.replace(/\/$/, '');
      const res = await fetch(`${base}/api/corrections`, {
        method: 'POST',
        headers: {
          ...securityHeaders,
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          bhajanId: effectiveMode === 'new_bhajan' ? undefined : bhajan?.id,
          bhajanTitle:
            effectiveMode === 'new_bhajan' ? titleField.trim() : bhajan?.title,
          submissionType: effectiveMode,
          script: effectiveMode === 'new_bhajan' ? language.trim() || script : script,
          proposedLyrics: effectiveMode === 'metadata_addition' ? [] : lines,
          proposedMetadata: meta,
          audioSubmission: audio,
          reasonOrSource:
            reasonOrSource.trim() ||
            (useUniversalSairam
              ? 'Suggested via Universal Sairam community change request'
              : 'Submitted from bhaJamISai Mobile'),
          submitterName,
          submitterEmail,
          submitterUid: !useUniversalSairam && idToken ? user?.uid ?? null : null,
          universalSairam: useUniversalSairam,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        correction?: { id: string };
      };
      if (!res.ok) {
        setErrorMsg(json.error || `Could not submit change request (HTTP ${res.status}).`);
        return;
      }
      setSubmittedId(json.correction?.id || 'pending');
      onSubmitted?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error submitting change request.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!visible || (!bhajan && mode !== 'new_bhajan')) return null;

  const isAnonymous = !user;
  const metaRows = Object.entries(buildProposedMetadata() ?? {}).filter(
    ([, val]) => val !== undefined && String(val).trim() !== '',
  );

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={[styles.safe, { backgroundColor: theme.bg }]}>
        <View
          style={[
            styles.header,
            { backgroundColor: theme.surface, borderBottomColor: theme.border },
          ]}
        >
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>
              {step === 'summary'
                ? 'Review Summary'
                : mode === 'new_bhajan'
                  ? 'Add New Bhajan'
                  : `Suggest Change · ${bhajan?.title || 'Bhajan'}`}
            </Text>
            <Text style={[styles.subtitle, { color: theme.textMuted }]} numberOfLines={1}>
              {isAnonymous
                ? 'Contributor: Universal Sairam (Anonymous)'
                : `Contributor: ${user.name || user.email}`}
            </Text>
          </View>
          <DevotionalButton theme={theme} variant="secondary" size="sm" onPress={onClose}>
            <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>✕ Close</Text>
          </DevotionalButton>
        </View>

        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {submittedId ? (
            <View
              style={[
                styles.card,
                { backgroundColor: theme.badgeSuccessBg, borderColor: theme.accent },
              ]}
            >
              <Text style={[styles.sectionTitle, { color: theme.badgeSuccessText }]}>
                Sairam! Queued as Change Request ({submittedId})
              </Text>
              <Text style={[styles.copy, { color: theme.text }]}>
                {isAnonymous
                  ? 'Submitted anonymously as Universal Sairam for admin review before publishing live.'
                  : 'Submitted to Admin Queue. Track status and admin responses in Account -> My Suggestions.'}
              </Text>
              <DevotionalButton theme={theme} variant="primary" size="sm" onPress={onClose}>
                <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 13 }}>
                  Done
                </Text>
              </DevotionalButton>
            </View>
          ) : step === 'summary' ? (
            <>
              <View
                style={[
                  styles.card,
                  { backgroundColor: theme.surface, borderColor: theme.accent },
                ]}
              >
                <Text style={[styles.sectionTitle, { color: theme.accent }]}>
                  {mode === 'new_bhajan' ? 'New Bhajan Summary' : 'Change Request Summary'}
                </Text>
                <Text style={[styles.copy, { color: theme.text }]}>
                  Title: {mode === 'new_bhajan' ? titleField.trim() : titleField.trim() || bhajan?.title}
                </Text>
                <Text style={[styles.copy, { color: theme.accent, fontWeight: '700' }]}>
                  Target Script: {mode === 'new_bhajan' ? language.trim() || script : script}
                  {mode === 'alternate_lyrics' && targetScriptKind !== 'roman'
                    ? ' (Roman lyrics preserved)'
                    : ''}
                </Text>
                <Text style={[styles.copy, { color: theme.textMuted }]}>
                  Submitter: {isAnonymous ? `${UNIVERSAL_SAIRAM_NAME} (Anonymous)` : user?.name || user?.email}
                </Text>
                {lines.length > 0 && mode !== 'metadata_addition' ? (
                  <View style={styles.fieldGroup}>
                    <Text style={[styles.label, { color: theme.text }]}>
                      {script} Lyrics ({lines.length} lines)
                    </Text>
                    <Text style={[styles.copy, { color: theme.text }]}>{lines.join('\n')}</Text>
                  </View>
                ) : null}
                {metaRows.length > 0 ? (
                  <View style={styles.fieldGroup}>
                    <Text style={[styles.label, { color: theme.text }]}>Metadata</Text>
                    {metaRows.map(([k, v]) => (
                      <Text key={k} style={[styles.copy, { color: theme.text }]}>
                        • {k}: {String(v)}
                      </Text>
                    ))}
                  </View>
                ) : null}
                {audioUrl.trim() ? (
                  <Text style={[styles.copy, { color: theme.text }]}>
                    Audio / Video: {audioLabel.trim() || 'Recording'} ({audioUrl.trim()})
                  </Text>
                ) : null}
                {reasonOrSource.trim() ? (
                  <Text style={[styles.copy, { color: theme.textMuted }]}>
                    Note / Source: {reasonOrSource.trim()}
                  </Text>
                ) : null}
              </View>

              {errorMsg ? (
                <Text style={[styles.errorText, { color: theme.danger }]}>{errorMsg}</Text>
              ) : null}

              <View style={styles.chipRow}>
                <DevotionalButton
                  theme={theme}
                  variant="secondary"
                  disabled={submitting}
                  onPress={() => {
                    setErrorMsg(null);
                    setStep('edit');
                  }}
                >
                  <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>
                    ← Back &amp; Modify
                  </Text>
                </DevotionalButton>
                <DevotionalButton
                  theme={theme}
                  variant="primary"
                  disabled={submitting}
                  onPress={() => void handleConfirmSubmit()}
                >
                  <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 13 }}>
                    {submitting ? 'Submitting…' : 'Confirm & Submit'}
                  </Text>
                </DevotionalButton>
              </View>
            </>
          ) : (
            <>
              <View
                style={[
                  styles.card,
                  { backgroundColor: theme.surface, borderColor: theme.border },
                ]}
              >
                <Text style={[styles.sectionTitle, { color: theme.accent }]}>
                  {isAnonymous
                    ? 'Universal Sairam (No Login Needed)'
                    : 'Signed-In Change Request'}
                </Text>
                <Text style={[styles.copy, { color: theme.textMuted }]}>
                  {mode === 'new_bhajan'
                    ? 'Title and Lyrics are required to add a new bhajan. All other metadata & audio/video links are optional.'
                    : 'Propose changes to lyrics, any metadata field, or attach an alternate MP3 / YouTube link. Review summary before submitting.'}
                </Text>
              </View>

              {bhajan ? (
                <View style={styles.chipRow}>
                  {(
                    [
                      ['lyric_correction', 'Lyrics & Any Field'],
                      ['alternate_lyrics', 'Alternate Script'],
                      ['metadata_addition', 'Metadata / Audio Only'],
                    ] as const
                  ).map(([key, label]) => {
                    const selected = mode === key;
                    return (
                      <Pressable
                        key={key}
                        onPress={() => handleModeChange(key)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: selected ? theme.accent : theme.surfaceRaised,
                            borderColor: selected ? theme.accent : theme.border,
                          },
                        ]}
                      >
                        <Text
                          style={{
                            color: selected ? theme.accentText : theme.text,
                            fontSize: 12,
                            fontWeight: '700',
                          }}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              <View style={styles.fieldGroup}>
                <Text style={[styles.label, { color: theme.text }]}>
                  {mode === 'new_bhajan' ? 'Bhajan Title (required)' : 'Suggested Title Override (optional)'}
                </Text>
                <TextInput
                  value={titleField}
                  onChangeText={setTitleField}
                  placeholder={bhajan?.title || 'e.g., Sai Prem Devara'}
                  placeholderTextColor={theme.textMuted}
                  style={[
                    styles.input,
                    { backgroundColor: theme.surface, borderColor: theme.border, color: theme.text },
                  ]}
                />
              </View>

              {(mode === 'alternate_lyrics' || (!hasExisting && mode !== 'metadata_addition')) && (
                <View style={styles.fieldGroup}>
                  {mode === 'alternate_lyrics' && bhajan && targetScriptKind !== 'roman' ? (
                    <Text style={[styles.copy, { color: theme.accent, fontWeight: '600' }]}>
                      {targetScriptKind === 'devanagari'
                        ? 'Editing Devanagari script only — improves regional Indic scripts while keeping Roman lyrics unchanged.'
                        : `Editing ${script} script only — saves a curated ${script} version while keeping Roman lyrics unchanged.`}
                    </Text>
                  ) : null}
                  <Text style={[styles.label, { color: theme.text }]}>Target Script / Writing System</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    <View style={styles.chipRow}>
                      {MOBILE_SCRIPT_OPTIONS.map((opt) => {
                        const selected = script === opt;
                        return (
                          <Pressable
                            key={opt}
                            onPress={() => handleSelectAltScript(opt)}
                            style={[
                              styles.chip,
                              {
                                backgroundColor: selected ? theme.accent : theme.surface,
                                borderColor: selected ? theme.accent : theme.border,
                              },
                            ]}
                          >
                            <Text
                              style={{
                                color: selected ? theme.accentText : theme.text,
                                fontSize: 12,
                                fontWeight: '600',
                              }}
                            >
                              {opt}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </ScrollView>
                </View>
              )}

              {mode !== 'metadata_addition' && (
                <View style={styles.fieldGroup}>
                  <Text style={[styles.label, { color: theme.text }]}>
                    {mode === 'new_bhajan'
                      ? 'Bhajan Lyrics (required — one line per verse)'
                      : 'Proposed Lyrics (optional if updating metadata/audio only)'}
                  </Text>
                  <TextInput
                    multiline
                    textAlignVertical="top"
                    value={lyricsText}
                    onChangeText={setLyricsText}
                    placeholder="Enter bhajan lines, one verse per line..."
                    placeholderTextColor={theme.textMuted}
                    style={[
                      styles.textArea,
                      {
                        backgroundColor: theme.surface,
                        borderColor: theme.border,
                        color: theme.text,
                      },
                    ]}
                  />
                </View>
              )}

              {/* Audio / Video Attachment */}
              <View style={styles.fieldGroup}>
                <Text style={[styles.label, { color: theme.text }]}>
                  Alternate Audio MP3 / Video URL (optional)
                </Text>
                {Platform.OS === 'web' ? (
                  <View style={styles.chipRow}>
                    <input
                      ref={(el) => {
                        webFileInputRef.current = el;
                      }}
                      type="file"
                      accept=".mp3,.m4a,.mp4,.aac,.wav,.ogg,.opus,.webm,audio/*"
                      style={{ display: 'none' }}
                      onChange={(e) => void handleWebAudioFileChange(e.target.files)}
                    />
                    <Pressable
                      disabled={uploadingAudio}
                      onPress={() => webFileInputRef.current?.click()}
                      style={[
                        styles.chip,
                        { backgroundColor: theme.surfaceRaised, borderColor: theme.accent },
                      ]}
                    >
                      <Text style={{ color: theme.accent, fontSize: 12, fontWeight: '700' }}>
                        {uploadingAudio ? 'Uploading Audio…' : '↑ Upload MP3 / Audio File'}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
                <TextInput
                  value={audioUrl}
                  onChangeText={(val) => {
                    setAudioUrl(val);
                    setAudioSourceKind(
                      val.startsWith('/api/uploaded-audio') ? 'uploaded_file' : 'external_url',
                    );
                  }}
                  placeholder="https://... (MP3 URL or YouTube link)"
                  placeholderTextColor={theme.textMuted}
                  autoCapitalize="none"
                  style={[
                    styles.input,
                    { backgroundColor: theme.surface, borderColor: theme.border, color: theme.text },
                  ]}
                />
                <TextInput
                  value={audioLabel}
                  onChangeText={setAudioLabel}
                  placeholder="Recording label (optional, e.g., Prasanthi Choir)"
                  placeholderTextColor={theme.textMuted}
                  style={[
                    styles.input,
                    { backgroundColor: theme.surface, borderColor: theme.border, color: theme.text },
                  ]}
                />
              </View>

              {/* Optional Metadata Fields */}
              <View style={styles.fieldGroup}>
                <Text style={[styles.label, { color: theme.text }]}>
                  Metadata Suggestions (all optional)
                </Text>
                <TextInput
                  value={deity}
                  onChangeText={setDeity}
                  placeholder={`Deity (${bhajan?.deity || 'e.g., Sai, Ganesha, Devi'})`}
                  placeholderTextColor={theme.textMuted}
                  style={[styles.input, { backgroundColor: theme.surface, borderColor: theme.border, color: theme.text }]}
                />
                <TextInput
                  value={language}
                  onChangeText={setLanguage}
                  placeholder={`Language (${bhajan?.language || 'e.g., Sanskrit / Hindi'})`}
                  placeholderTextColor={theme.textMuted}
                  style={[styles.input, { backgroundColor: theme.surface, borderColor: theme.border, color: theme.text }]}
                />
                <TextInput
                  value={ragaName}
                  onChangeText={setRagaName}
                  placeholder={`Raga (${bhajan?.raga?.name || 'e.g., Mohanam / Bhoop'})`}
                  placeholderTextColor={theme.textMuted}
                  style={[styles.input, { backgroundColor: theme.surface, borderColor: theme.border, color: theme.text }]}
                />
                <TextInput
                  value={beat}
                  onChangeText={setBeat}
                  placeholder={`Beat / Tala (${bhajan?.beat || 'e.g., 8 Beat / Kaharwa'})`}
                  placeholderTextColor={theme.textMuted}
                  style={[styles.input, { backgroundColor: theme.surface, borderColor: theme.border, color: theme.text }]}
                />
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.chipRow}>
                    {CANONICAL_TEMPO_OPTIONS.map((opt) => {
                      const selected = tempo === opt.value;
                      return (
                        <Pressable
                          key={opt.value}
                          onPress={() => setTempo((prev) => (prev === opt.value ? '' : opt.value))}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: selected ? theme.accent : theme.surface,
                              borderColor: selected ? theme.accent : theme.border,
                            },
                          ]}
                        >
                          <Text
                            style={{
                              color: selected ? theme.accentText : theme.text,
                              fontSize: 11,
                              fontWeight: '600',
                            }}
                          >
                            Tempo: {opt.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </ScrollView>
                <TextInput
                  value={gentsPitchRaw}
                  onChangeText={setGentsPitchRaw}
                  placeholder={`Gents Pitch (${bhajan?.gentsPitch?.raw || 'e.g., 2 Pancham / D'})`}
                  placeholderTextColor={theme.textMuted}
                  style={[styles.input, { backgroundColor: theme.surface, borderColor: theme.border, color: theme.text }]}
                />
                <TextInput
                  value={ladiesPitchRaw}
                  onChangeText={setLadiesPitchRaw}
                  placeholder={`Ladies Pitch (${bhajan?.ladiesPitch?.raw || 'e.g., 5.5 Pancham / G#'})`}
                  placeholderTextColor={theme.textMuted}
                  style={[styles.input, { backgroundColor: theme.surface, borderColor: theme.border, color: theme.text }]}
                />
                <TextInput
                  value={meaning}
                  onChangeText={setMeaning}
                  placeholder="Meaning / Translation (optional)"
                  placeholderTextColor={theme.textMuted}
                  style={[styles.input, { backgroundColor: theme.surface, borderColor: theme.border, color: theme.text }]}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[styles.label, { color: theme.text }]}>
                  Reference Source / Note (optional)
                </Text>
                <TextInput
                  value={reasonOrSource}
                  onChangeText={setReasonOrSource}
                  placeholder="e.g., Sai Rhythms or choir bhajan book"
                  placeholderTextColor={theme.textMuted}
                  style={[
                    styles.input,
                    {
                      backgroundColor: theme.surface,
                      borderColor: theme.border,
                      color: theme.text,
                    },
                  ]}
                />
              </View>

              {errorMsg ? (
                <Text style={[styles.errorText, { color: theme.danger }]}>{errorMsg}</Text>
              ) : null}

              <DevotionalButton
                theme={theme}
                variant="primary"
                disabled={submitting || uploadingAudio}
                onPress={handleReviewSummary}
              >
                <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 14 }}>
                  Review Summary →
                </Text>
              </DevotionalButton>
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  title: { fontSize: 16, fontWeight: '700' },
  subtitle: { fontSize: 12, marginTop: 2 },
  body: { padding: 14, gap: 12, paddingBottom: 32 },
  card: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 6 },
  sectionTitle: { fontSize: 14, fontWeight: '700' },
  copy: { fontSize: 13, lineHeight: 19 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  fieldGroup: { gap: 6 },
  label: { fontSize: 13, fontWeight: '700' },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  textArea: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    minHeight: 170,
  },
  errorText: { fontSize: 13, fontWeight: '600' },
});
