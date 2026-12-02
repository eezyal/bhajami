import React, { useEffect, useMemo, useState } from 'react';
import {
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
  UNIVERSAL_SAIRAM_EMAIL,
  UNIVERSAL_SAIRAM_NAME,
  hasAuthenticBhajanLyrics,
  type Bhajan,
  type DevotionalThemeDefinition,
  type SubmissionType,
} from '@bhajami/shared';
import { DevotionalButton } from './DevotionalButton';
import { getMobileFirebaseIdToken, type MobileSessionUser } from '../lib/mobile-firebase';

const MOBILE_SCRIPT_OPTIONS = [
  'Sanskrit / Hindi (Roman)',
  'Devanagari (Hindi / Sanskrit)',
  'Telugu',
  'Tamil',
  'Kannada',
  'Malayalam',
  'English',
] as const;

interface SuggestLyricsModalProps {
  visible: boolean;
  onClose: () => void;
  theme: DevotionalThemeDefinition;
  bhajan: Bhajan | null;
  activeScriptIndex?: number;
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
  user,
  apiBaseUrl,
  onSubmitted,
}: SuggestLyricsModalProps) {
  const hasExisting = useMemo(() => hasAuthenticBhajanLyrics(bhajan), [bhajan]);
  const activeSet = bhajan?.lyricsSets?.[activeScriptIndex] ?? bhajan?.lyricsSets?.[0] ?? null;

  const [mode, setMode] = useState<'lyric_correction' | 'alternate_lyrics'>('lyric_correction');
  const [script, setScript] = useState<string>('Sanskrit / Hindi (Roman)');
  const [lyricsText, setLyricsText] = useState('');
  const [meaning, setMeaning] = useState('');
  const [reasonOrSource, setReasonOrSource] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setErrorMsg(null);
    setSubmittedId(null);
    setMode('lyric_correction');
    setScript(
      hasExisting
        ? activeSet?.language || 'Devanagari (Hindi / Sanskrit)'
        : 'Sanskrit / Hindi (Roman)',
    );
    setLyricsText(hasExisting && activeSet?.lines?.length ? activeSet.lines.join('\n') : '');
    setMeaning('');
    setReasonOrSource('');
  }, [activeSet, bhajan?.id, hasExisting, visible]);

  const handleModeChange = (nextMode: 'lyric_correction' | 'alternate_lyrics') => {
    setMode(nextMode);
    setErrorMsg(null);
    if (nextMode === 'lyric_correction') {
      setScript(hasExisting ? activeSet?.language || 'Sanskrit / Hindi (Roman)' : 'Sanskrit / Hindi (Roman)');
      setLyricsText(hasExisting && activeSet?.lines?.length ? activeSet.lines.join('\n') : '');
    } else {
      setScript('Devanagari (Hindi / Sanskrit)');
      setLyricsText('');
    }
  };

  const handleSubmit = async () => {
    if (!bhajan || submitting) return;
    const lines = lyricsText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      setErrorMsg('Please enter at least one non-empty line of lyrics.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const idToken = user ? await getMobileFirebaseIdToken() : null;
      const useUniversalSairam = !user || !idToken;
      const submissionType: SubmissionType = mode;
      const submitterName = useUniversalSairam
        ? UNIVERSAL_SAIRAM_NAME
        : user?.name?.trim() || user?.email?.split('@')[0] || 'bhaJami Member';
      const submitterEmail = useUniversalSairam
        ? UNIVERSAL_SAIRAM_EMAIL
        : user?.email?.trim() || UNIVERSAL_SAIRAM_EMAIL;

      const base = apiBaseUrl.replace(/\/$/, '');
      const res = await fetch(`${base}/api/corrections`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          bhajanId: bhajan.id,
          bhajanTitle: bhajan.title,
          submissionType,
          script,
          proposedLyrics: lines,
          proposedMetadata: meaning.trim() ? { meaning: meaning.trim() } : undefined,
          reasonOrSource:
            reasonOrSource.trim() ||
            (useUniversalSairam
              ? 'Suggested via Universal Sairam community lyrics'
              : 'Submitted from bhaJami Mobile'),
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
        setErrorMsg(json.error || `Could not submit lyrics (HTTP ${res.status}).`);
        return;
      }
      setSubmittedId(json.correction?.id || 'pending');
      onSubmitted?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error submitting lyrics.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!visible || !bhajan) return null;

  const isAnonymous = !user;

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
              Suggest Lyrics · {bhajan.title}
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
                Sairam! Submitted to Admin Queue ({submittedId})
              </Text>
              <Text style={[styles.copy, { color: theme.text }]}>
                {isAnonymous
                  ? 'Submitted anonymously as Universal Sairam for moderator review before publishing live.'
                  : 'Submitted for moderator review before publishing live.'}
              </Text>
              <DevotionalButton theme={theme} variant="primary" size="sm" onPress={onClose}>
                <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 13 }}>
                  Back to Bhajan
                </Text>
              </DevotionalButton>
            </View>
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
                    : 'Signed-In Community Contribution'}
                </Text>
                <Text style={[styles.copy, { color: theme.textMuted }]}>
                  {hasExisting
                    ? 'Propose refined lines or contribute an alternate script. All submissions enter the Admin Queue for review.'
                    : 'This bhajan does not have lyrics yet. Enter the verses below to send them to the Admin Queue for approval.'}
                </Text>
              </View>

              <View style={styles.chipRow}>
                {(
                  [
                    ['lyric_correction', hasExisting ? 'Correct Lyrics' : 'Add Missing Lyrics'],
                    ['alternate_lyrics', 'Alternate Script'],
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

              {(mode === 'alternate_lyrics' || !hasExisting) && (
                <View style={styles.fieldGroup}>
                  <Text style={[styles.label, { color: theme.text }]}>Lyrics Script</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    <View style={styles.chipRow}>
                      {MOBILE_SCRIPT_OPTIONS.map((opt) => {
                        const selected = script === opt;
                        return (
                          <Pressable
                            key={opt}
                            onPress={() => setScript(opt)}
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

              <View style={styles.fieldGroup}>
                <Text style={[styles.label, { color: theme.text }]}>
                  Proposed Lyrics (one line per verse)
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

              <View style={styles.fieldGroup}>
                <Text style={[styles.label, { color: theme.text }]}>Meaning (optional)</Text>
                <TextInput
                  value={meaning}
                  onChangeText={setMeaning}
                  placeholder="Brief translation or devotional meaning..."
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
                disabled={submitting}
                onPress={() => void handleSubmit()}
              >
                <Text style={{ color: theme.accentText, fontWeight: '700', fontSize: 14 }}>
                  {submitting
                    ? 'Submitting…'
                    : isAnonymous
                      ? 'Submit as Universal Sairam'
                      : 'Submit for Admin Approval'}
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
