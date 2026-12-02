import React, { useRef } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import type { DevotionalThemeDefinition } from '@bhajami/shared';

interface DevotionalButtonProps {
  theme: DevotionalThemeDefinition;
  variant?: 'primary' | 'secondary' | 'success' | 'pill';
  size?: 'sm' | 'md';
  active?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  children: React.ReactNode;
}

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

/**
 * Platform-adaptive devotional button:
 * - iOS: Pill shape with warm linear sheen, specular top rim, ambient glow, and spring press.
 * - Android: Material 3 Expressive squircle/pill with tonal fill, crisp ripple, and subtle elevation.
 */
export function DevotionalButton({
  theme,
  variant = 'secondary',
  size = 'md',
  active = false,
  disabled = false,
  onPress,
  style,
  accessibilityLabel,
  children,
}: DevotionalButtonProps) {
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const isAndroid = Platform.OS === 'android';
  const isGlazed = variant === 'primary' || variant === 'success' || (variant === 'pill' && active);

  const borderRadius =
    variant === 'primary' || variant === 'pill' ? 999 : isAndroid ? 14 : 999;

  const handlePressIn = () => {
    if (disabled) return;
    Animated.spring(scaleAnim, {
      toValue: 0.97,
      useNativeDriver: USE_NATIVE_DRIVER,
      speed: 28,
      bounciness: 6,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(scaleAnim, {
      toValue: 1,
      useNativeDriver: USE_NATIVE_DRIVER,
      speed: 22,
      bounciness: 8,
    }).start();
  };

  const handlePress = () => {
    if (disabled) return;
    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    onPress?.();
  };

  const gradColors: readonly [string, string] =
    variant === 'success'
      ? [theme.badgeSuccessText, theme.badgeSuccessText]
      : [theme.btnGradStart, theme.btnGradEnd];

  const paddingStyle =
    size === 'sm'
      ? { paddingVertical: 8, paddingHorizontal: 13, minHeight: 38 }
      : { paddingVertical: 11, paddingHorizontal: 16, minHeight: 46 };

  return (
    <Animated.View
      style={[
        {
          transform: [{ scale: scaleAnim }],
          opacity: disabled ? 0.5 : 1,
          borderRadius,
        },
        isGlazed && !isAndroid && !disabled
          ? Platform.OS === 'web'
            ? ({ boxShadow: `0px 6px 12px ${theme.accent}47` } as unknown as ViewStyle)
            : {
                shadowColor: theme.accent,
                shadowOffset: { width: 0, height: 6 },
                shadowOpacity: 0.28,
                shadowRadius: 12,
              }
          : null,
        style,
      ]}
    >
      <Pressable
        disabled={disabled}
        onPress={handlePress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled, selected: active }}
        android_ripple={
          isAndroid ? { color: theme.rippleColor, borderless: false } : undefined
        }
        style={[
          styles.base,
          paddingStyle,
          {
            borderRadius,
            borderColor: isGlazed
              ? theme.btnGradEnd
              : active
                ? theme.accent
                : theme.border,
            backgroundColor: isGlazed
              ? 'transparent'
              : active
                ? theme.activeIndicatorBg
                : isAndroid
                  ? theme.tonalContainer
                  : theme.surfaceRaised,
          },
        ]}
      >
        {isGlazed ? (
          <LinearGradient
            colors={gradColors}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={[StyleSheet.absoluteFillObject, { borderRadius }]}
          />
        ) : null}
        <View
          style={[
            styles.specularRim,
            {
              backgroundColor: theme.specularRim,
              opacity: isGlazed ? 0.72 : 0.45,
              pointerEvents: 'none',
            },
          ]}
        />
        <View style={styles.content}>{children}</View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  base: {
    overflow: 'hidden',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  specularRim: {
    position: 'absolute',
    top: 0,
    left: 10,
    right: 10,
    height: 1,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
});
