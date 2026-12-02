import React from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  DEVOTIONAL_THEMES,
  resolveDevotionalTheme,
  type DevotionalThemeDefinition,
  type ThemePreference,
} from '@bhajami/shared';
import { DevotionalButton } from './DevotionalButton';

interface ThemePickerModalProps {
  visible: boolean;
  onClose: () => void;
  themePreference: ThemePreference;
  systemScheme: 'light' | 'dark';
  activeTheme: DevotionalThemeDefinition;
  onSelectTheme: (pref: ThemePreference) => void;
}

export function ThemePickerModal({
  visible,
  onClose,
  themePreference,
  systemScheme,
  activeTheme,
  onSelectTheme,
}: ThemePickerModalProps) {
  const systemResolved = resolveDevotionalTheme('system', systemScheme);
  const platformLabel =
    Platform.OS === 'android'
      ? 'Android Material 3 Expressive'
      : 'iOS Liquid Glass';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFillObject} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: activeTheme.surface,
              borderColor: activeTheme.borderStrong,
            },
          ]}
        >
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: activeTheme.text }]}>
                Devotional Palettes
              </Text>
              <Text style={[styles.subtitle, { color: activeTheme.textMuted }]}>
                Active style: {platformLabel}
              </Text>
            </View>
            <DevotionalButton
              theme={activeTheme}
              variant="secondary"
              size="sm"
              onPress={onClose}
            >
              <Text style={{ color: activeTheme.text, fontWeight: '700', fontSize: 12 }}>
                Done
              </Text>
            </DevotionalButton>
          </View>

          <ScrollView contentContainerStyle={styles.list}>
            <Pressable
              onPress={() => {
                onSelectTheme('system');
                onClose();
              }}
              style={[
                styles.optionCard,
                {
                  backgroundColor:
                    themePreference === 'system'
                      ? activeTheme.activeIndicatorBg
                      : activeTheme.bg,
                  borderColor:
                    themePreference === 'system'
                      ? activeTheme.accent
                      : activeTheme.border,
                },
              ]}
            >
              <View style={styles.swatches}>
                {systemResolved.swatches.map((hex, idx) => (
                  <View
                    key={`${systemResolved.id}-sys-${idx}`}
                    style={[styles.dot, { backgroundColor: hex, borderColor: activeTheme.borderStrong }]}
                  />
                ))}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.optionName, { color: activeTheme.text }]}>
                  System Auto ({systemResolved.shortName})
                </Text>
                <Text style={[styles.optionTagline, { color: activeTheme.textMuted }]}>
                  Follows device {systemScheme === 'dark' ? 'Dark' : 'Light'} setting
                </Text>
              </View>
              {themePreference === 'system' ? (
                <Text style={{ color: activeTheme.accent, fontWeight: '800', fontSize: 16 }}>
                  ✓
                </Text>
              ) : null}
            </Pressable>

            {DEVOTIONAL_THEMES.map((item) => {
              const selected = themePreference === item.id;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => {
                    onSelectTheme(item.id);
                    onClose();
                  }}
                  style={[
                    styles.optionCard,
                    {
                      backgroundColor: selected
                        ? activeTheme.activeIndicatorBg
                        : activeTheme.bg,
                      borderColor: selected ? activeTheme.accent : activeTheme.border,
                    },
                  ]}
                >
                  <View style={styles.swatches}>
                    {item.swatches.map((hex, idx) => (
                      <View
                        key={`${item.id}-${idx}`}
                        style={[styles.dot, { backgroundColor: hex, borderColor: activeTheme.borderStrong }]}
                      />
                    ))}
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={styles.titleRow}>
                      <Text style={[styles.optionName, { color: activeTheme.text }]}>
                        {item.name}
                      </Text>
                      <View
                        style={[
                          styles.schemeChip,
                          { backgroundColor: activeTheme.chipBg, borderColor: activeTheme.border },
                        ]}
                      >
                        <Text style={[styles.schemeText, { color: activeTheme.textMuted }]}>
                          {item.scheme === 'dark' ? 'Dark' : 'Light'}
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.optionTagline, { color: activeTheme.textMuted }]}>
                      {item.tagline}
                    </Text>
                  </View>
                  {selected ? (
                    <Text style={{ color: activeTheme.accent, fontWeight: '800', fontSize: 16 }}>
                      ✓
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(12, 10, 14, 0.56)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    padding: 16,
    maxHeight: '80%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  list: {
    gap: 8,
    paddingBottom: 20,
  },
  optionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
  },
  swatches: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  dot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  optionName: {
    fontSize: 14,
    fontWeight: '700',
  },
  schemeChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  schemeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  optionTagline: {
    fontSize: 12,
    marginTop: 2,
  },
});
