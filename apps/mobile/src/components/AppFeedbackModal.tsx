import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { DailyActivityLog } from '@bhajami/shared';
import {
  buildMobileWriteSecurityHeaders,
  getMobileAppVersion,
  getMobilePlatformName,
} from '../lib/mobile-integrity';
import {
  loadMobileDailyActivityLog,
  recordMobileActivityEvent,
} from '../lib/mobile-storage';

export type MobileFeedbackCategory =
  | 'bug'
  | 'crash'
  | 'lyrics_audio'
  | 'suggestion'
  | 'general';

const CATEGORIES: Array<{ id: MobileFeedbackCategory; label: string }> = [
  { id: 'bug', label: 'Bug Report' },
  { id: 'crash', label: 'App Crash' },
  { id: 'lyrics_audio', label: 'Lyrics / Audio' },
  { id: 'suggestion', label: 'Feature Idea' },
  { id: 'general', label: 'General' },
];

export interface AppFeedbackModalTheme {
  surface: string;
  surfaceRaised: string;
  text: string;
  textMuted: string;
  border: string;
  borderStrong: string;
  accent: string;
  accentText: string;
  danger: string;
}

export interface AppFeedbackModalProps {
  visible: boolean;
  apiBaseUrl: string;
  theme: AppFeedbackModalTheme;
  themeId?: string;
  activeRoute?: string;
  initialCategory?: MobileFeedbackCategory;
  initialMessage?: string;
  onClose: () => void;
}

export function AppFeedbackModal({
  visible,
  apiBaseUrl,
  theme,
  themeId,
  activeRoute = '/',
  initialCategory = 'general',
  initialMessage = '',
  onClose,
}: AppFeedbackModalProps) {
  const [category, setCategory] = useState<MobileFeedbackCategory>(initialCategory);
  const [message, setMessage] = useState(initialMessage);
  const [includeLog, setIncludeLog] = useState(true);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [activityLog, setActivityLog] = useState<DailyActivityLog | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setCategory(initialCategory);
    setMessage(initialMessage);
    setIncludeLog(true);
    setPreviewOpen(false);
    setErrorText(null);
    setSubmittedId(null);
    void recordMobileActivityEvent('feedback_open', { category: initialCategory }).then(
      (updated) => setActivityLog(updated),
    );
  }, [initialCategory, initialMessage, visible]);

  const handleSubmit = async () => {
    const trimmed = message.trim();
    if (trimmed.length < 3) {
      setErrorText('Please share a brief description (at least 3 characters).');
      return;
    }
    setSubmitting(true);
    setErrorText(null);
    try {
      const latestLog = includeLog ? await loadMobileDailyActivityLog() : null;
      const securityHeaders = await buildMobileWriteSecurityHeaders('feedback');
      const base = apiBaseUrl.replace(/\/+$/, '');
      const res = await fetch(`${base}/api/feedback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...securityHeaders,
        },
        body: JSON.stringify({
          category,
          message: trimmed.slice(0, 2000),
          platform: getMobilePlatformName(),
          appVersion: getMobileAppVersion(),
          theme: themeId || 'system',
          route: activeRoute,
          ...(latestLog ? { activityLog: latestLog } : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok) {
        setErrorText(json.error || `Unable to submit feedback (${res.status}).`);
        return;
      }
      setSubmittedId(json.id || 'received');
    } catch (err) {
      setErrorText(
        err instanceof Error ? err.message : 'Network error. Please check your connection.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!visible) return null;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.sheet,
            { backgroundColor: theme.surface, borderColor: theme.borderStrong },
          ]}
        >
          <ScrollView showsVerticalScrollIndicator={false}>
            <Text style={[styles.title, { color: theme.text }]}>App Feedback</Text>
            <Text style={[styles.subtitle, { color: theme.textMuted }]}>
              Report a bug, crash, lyrics/audio issue, or idea directly to the bhaJamISai team.
            </Text>

            {submittedId ? (
              <View
                style={[
                  styles.successBox,
                  { backgroundColor: theme.surfaceRaised, borderColor: theme.border },
                ]}
              >
                <Text style={[styles.successTitle, { color: theme.text }]}>
                  Sairam! Feedback Received
                </Text>
                <Text style={[styles.subtitle, { color: theme.textMuted, marginTop: 6 }]}>
                  Thank you for helping improve bhaJamISai (Ref: {submittedId}).
                </Text>
                <Pressable
                  onPress={onClose}
                  style={[styles.primaryBtn, { backgroundColor: theme.accent, marginTop: 14 }]}
                >
                  <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>Done</Text>
                </Pressable>
              </View>
            ) : (
              <>
                <Text style={[styles.label, { color: theme.textMuted }]}>Category</Text>
                <View style={styles.pillRow}>
                  {CATEGORIES.map((item) => {
                    const active = category === item.id;
                    return (
                      <Pressable
                        key={item.id}
                        onPress={() => setCategory(item.id)}
                        style={[
                          styles.pill,
                          {
                            backgroundColor: active ? theme.accent : theme.surfaceRaised,
                            borderColor: active ? theme.accent : theme.border,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.pillText,
                            { color: active ? theme.accentText : theme.text },
                          ]}
                        >
                          {item.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Text style={[styles.label, { color: theme.textMuted }]}>What happened or how can we help?</Text>
                <TextInput
                  multiline
                  numberOfLines={4}
                  maxLength={2000}
                  value={message}
                  onChangeText={setMessage}
                  placeholder="Describe the issue or suggestion…"
                  placeholderTextColor={theme.textMuted}
                  style={[
                    styles.input,
                    {
                      color: theme.text,
                      backgroundColor: theme.surfaceRaised,
                      borderColor: theme.border,
                    },
                  ]}
                />

                <View
                  style={[
                    styles.logRow,
                    { backgroundColor: theme.surfaceRaised, borderColor: theme.border },
                  ]}
                >
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={[styles.logTitle, { color: theme.text }]}>
                      Include today&apos;s diagnostic log ({activityLog?.events.length ?? 0} events)
                    </Text>
                    <Text style={[styles.logHint, { color: theme.textMuted }]}>
                      Zero personal info — no emails, names, search text, or tokens.
                    </Text>
                  </View>
                  <Switch value={includeLog} onValueChange={setIncludeLog} />
                </View>

                {includeLog && activityLog ? (
                  <Pressable
                    onPress={() => setPreviewOpen((v) => !v)}
                    style={styles.previewToggle}
                  >
                    <Text style={[styles.previewToggleText, { color: theme.accent }]}>
                      {previewOpen ? 'Hide diagnostic log preview' : 'Preview diagnostic log'}
                    </Text>
                  </Pressable>
                ) : null}

                {includeLog && previewOpen && activityLog ? (
                  <View
                    style={[
                      styles.previewBox,
                      { backgroundColor: theme.surfaceRaised, borderColor: theme.border },
                    ]}
                  >
                    <Text style={[styles.previewText, { color: theme.textMuted }]}>
                      {JSON.stringify(activityLog, null, 2)}
                    </Text>
                  </View>
                ) : null}

                {errorText ? (
                  <Text style={[styles.errorText, { color: theme.danger }]}>{errorText}</Text>
                ) : null}

                <View style={styles.actionsRow}>
                  <Pressable
                    onPress={onClose}
                    disabled={submitting}
                    style={[
                      styles.secondaryBtn,
                      { borderColor: theme.border, backgroundColor: theme.surfaceRaised },
                    ]}
                  >
                    <Text style={[styles.secondaryBtnText, { color: theme.text }]}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void handleSubmit()}
                    disabled={submitting || message.trim().length < 3}
                    style={[
                      styles.primaryBtn,
                      {
                        backgroundColor: theme.accent,
                        opacity: submitting || message.trim().length < 3 ? 0.6 : 1,
                      },
                    ]}
                  >
                    {submitting ? (
                      <ActivityIndicator size="small" color={theme.accentText} />
                    ) : (
                      <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>
                        Send Feedback
                      </Text>
                    )}
                  </Pressable>
                </View>
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.56)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  sheet: {
    width: '100%',
    maxWidth: 460,
    maxHeight: '88%',
    borderRadius: 18,
    borderWidth: 1,
    padding: 20,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 19,
    marginTop: 4,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 14,
    marginBottom: 6,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  pillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    minHeight: 96,
    textAlignVertical: 'top',
    fontSize: 14,
  },
  logRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginTop: 14,
  },
  logTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  logHint: {
    fontSize: 11,
    lineHeight: 16,
    marginTop: 2,
  },
  previewToggle: {
    marginTop: 8,
    alignSelf: 'flex-start',
  },
  previewToggleText: {
    fontSize: 12,
    fontWeight: '600',
  },
  previewBox: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    marginTop: 6,
  },
  previewText: {
    fontSize: 11,
    fontFamily: 'monospace',
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 10,
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 18,
  },
  secondaryBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  primaryBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 124,
  },
  primaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  successBox: {
    marginTop: 14,
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
  },
  successTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
});
