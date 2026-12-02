import React from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { BlurView } from 'expo-blur';
import type { DevotionalThemeDefinition } from '@bhajami/shared';

interface GlassSurfaceProps {
  theme: DevotionalThemeDefinition;
  style?: StyleProp<ViewStyle>;
  borderRadius?: number;
  intensity?: number;
  children: React.ReactNode;
}

/**
 * Renders an iOS Liquid Glass frosted capsule (`BlurView` + palette-tinted overlay
 * and specular rim) on iOS, and a Material 3 tonal elevated container on Android.
 */
export function GlassSurface({
  theme,
  style,
  borderRadius = 20,
  intensity = 52,
  children,
}: GlassSurfaceProps) {
  const isIos = Platform.OS === 'ios';

  if (isIos) {
    return (
      <BlurView
        tint={theme.scheme === 'dark' ? 'dark' : 'light'}
        intensity={intensity}
        style={[
          styles.iosContainer,
          {
            borderRadius,
            backgroundColor: theme.glassBg,
            borderColor: theme.glassBorder,
            shadowColor: theme.scheme === 'dark' ? '#000000' : theme.accent,
          },
          style,
        ]}
      >
        <View
          style={[styles.specularTopLine, { backgroundColor: theme.specularRim, pointerEvents: 'none' }]}
        />
        {children}
      </BlurView>
    );
  }

  const isAndroid = Platform.OS === 'android';
  return (
    <View
      style={[
        styles.tonalContainer,
        {
          borderRadius: isAndroid ? Math.min(borderRadius, 22) : borderRadius,
          backgroundColor: isAndroid ? theme.tonalContainer : theme.glassBg,
          borderColor: isAndroid ? theme.borderStrong : theme.glassBorder,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  iosContainer: {
    overflow: 'hidden',
    borderWidth: 1,
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.16,
    shadowRadius: 20,
  },
  tonalContainer: {
    overflow: 'hidden',
    borderWidth: 1,
    ...(Platform.select({
      web: { boxShadow: '0px 6px 14px rgba(0, 0, 0, 0.14)' } as unknown as ViewStyle,
      default: {
        elevation: 5,
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.14,
        shadowRadius: 14,
      },
    }) ?? {}),
  },
  specularTopLine: {
    position: 'absolute',
    top: 0,
    left: 12,
    right: 12,
    height: 1,
    opacity: 0.75,
  },
});
