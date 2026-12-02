import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Platform,
  StyleSheet,
  View,
  type DimensionValue,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

interface SkeletonTheme {
  surfaceRaised: string;
  border: string;
}

interface SkeletonBoxProps {
  theme: SkeletonTheme;
  width?: DimensionValue;
  height?: number;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Lightweight native-driver pulsing shimmer box for audio & lyric loading states.
 */
export function SkeletonBox({
  theme,
  width = '100%',
  height = 44,
  borderRadius = 12,
  style,
}: SkeletonBoxProps) {
  const opacity = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 0.92,
          duration: 650,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(opacity, {
          toValue: 0.45,
          duration: 650,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]),
    );
    anim.start();
    return () => {
      anim.stop();
    };
  }, [opacity]);

  return (
    <Animated.View
      style={[
        {
          width,
          height,
          borderRadius,
          backgroundColor: theme.surfaceRaised,
          borderWidth: 1,
          borderColor: theme.border,
          opacity,
        },
        style,
      ]}
    />
  );
}

const LYRIC_LINE_WIDTHS: DimensionValue[] = ['78%', '92%', '68%', '86%', '62%', '80%'];

/**
 * Multi-line staggered shimmer placeholder shown while lazy-fetching bhajan lyrics & recordings.
 */
export function SkeletonLyricsBlock({ theme }: { theme: SkeletonTheme }) {
  return (
    <View style={styles.stack} accessibilityLabel="Loading bhajan lyrics">
      {LYRIC_LINE_WIDTHS.map((lineWidth, idx) => (
        <SkeletonBox
          key={`skel-line-${idx}`}
          theme={theme}
          width={lineWidth}
          height={15}
          borderRadius={8}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: 8,
    paddingVertical: 4,
  },
});
