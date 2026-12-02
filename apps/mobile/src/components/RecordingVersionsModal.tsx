import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { DevotionalThemeDefinition, RecordingSource } from '@bhajami/shared';

interface RecordingVersionsModalProps {
  visible: boolean;
  onClose: () => void;
  theme: DevotionalThemeDefinition;
  bhajanTitle: string;
  recordings: readonly RecordingSource[];
  activeRecordingId: string | null;
  defaultRecordingId: string | null;
  onSelectRecording: (recordingId: string) => void;
  /**
   * Use `'inline'` when rendered inside an already-open `<Modal>` (such as `SlideshowModal`)
   * because nested RN `<Modal>` layers can fail to surface on iOS.
   */
  mode?: 'modal' | 'inline';
}

function formatDurationClock(durationSec: number | undefined): string | null {
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0) {
    return null;
  }
  const total = Math.floor(durationSec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function RecordingVersionsModal({
  visible,
  onClose,
  theme,
  bhajanTitle,
  recordings,
  activeRecordingId,
  defaultRecordingId,
  onSelectRecording,
  mode = 'modal',
}: RecordingVersionsModalProps) {
  if (!visible || recordings.length === 0) return null;

  const content = (
    <View style={styles.backdrop}>
      <Pressable
        style={StyleSheet.absoluteFillObject}
        onPress={onClose}
        accessibilityLabel="Dismiss versions picker"
      />
      <View
        style={[
          styles.sheet,
          {
            backgroundColor: theme.surfaceRaised,
            borderColor: theme.borderStrong,
          },
        ]}
      >
        <View style={[styles.header, { borderBottomColor: theme.border }]}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.kicker, { color: theme.accent }]}>
              Available Versions ({recordings.length})
            </Text>
            <Text numberOfLines={2} style={[styles.title, { color: theme.text }]}>
              {bhajanTitle}
            </Text>
          </View>
          <Pressable
            onPress={onClose}
            style={[
              styles.closeBtn,
              { borderColor: theme.border, backgroundColor: theme.surface },
            ]}
            accessibilityLabel="Close versions picker"
          >
            <Text style={[styles.closeBtnText, { color: theme.text }]}>✕</Text>
          </Pressable>
        </View>

        <ScrollView style={styles.scroll} contentContainerStyle={styles.listContent}>
          {recordings.map((rec, idx) => {
            const isActive = rec.id === activeRecordingId;
            const isDefault = Boolean(rec.isDefault || rec.id === defaultRecordingId);
            const isYt = Boolean(rec.youtubeVideoId);
            const dur = formatDurationClock(rec.durationSec);
            return (
              <Pressable
                key={rec.id}
                onPress={() => {
                  onSelectRecording(rec.id);
                  onClose();
                }}
                style={[
                  styles.optionRow,
                  {
                    backgroundColor: isActive ? theme.surface : theme.bg,
                    borderColor: isActive ? theme.accent : theme.border,
                  },
                ]}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[styles.optionTitle, { color: theme.text }]}>
                    {idx + 1}. {rec.label || rec.id}
                    {dur ? ` · ${dur}` : ''}
                  </Text>
                  {rec.collection ? (
                    <Text numberOfLines={1} style={[styles.optionSub, { color: theme.textMuted }]}>
                      {rec.collection.replace(/_/g, ' ')}
                    </Text>
                  ) : null}
                </View>

                <View style={styles.badgesWrap}>
                  <View style={[styles.badge, { backgroundColor: theme.chipBg }]}>
                    <Text style={[styles.badgeText, { color: theme.text }]}>
                      {isYt ? 'Video' : 'Audio'}
                    </Text>
                  </View>
                  {isDefault ? (
                    <View style={[styles.badge, { backgroundColor: theme.chipBg }]}>
                      <Text style={[styles.badgeText, { color: theme.accent }]}>Default</Text>
                    </View>
                  ) : null}
                  {isActive ? (
                    <View style={[styles.badge, { backgroundColor: theme.badgeSuccessBg }]}>
                      <Text style={[styles.badgeText, { color: theme.badgeSuccessText }]}>
                        Playing
                      </Text>
                    </View>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );

  if (mode === 'inline') {
    return <View style={styles.inlineHost}>{content}</View>;
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      {content}
    </Modal>
  );
}

const styles = StyleSheet.create({
  inlineHost: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 40,
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 12, 18, 0.56)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  sheet: {
    width: '100%',
    maxWidth: 480,
    maxHeight: '78%',
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  kicker: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  title: {
    fontSize: 15.5,
    fontWeight: '700',
    marginTop: 2,
  },
  closeBtn: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  closeBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  scroll: {
    flexGrow: 0,
  },
  listContent: {
    padding: 12,
    gap: 8,
  },
  optionRow: {
    borderWidth: 1.2,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 6,
  },
  optionTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  optionSub: {
    fontSize: 11.5,
    marginTop: 2,
  },
  badgesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  badge: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
});
