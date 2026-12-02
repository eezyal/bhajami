import React, { useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  Platform,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import type { DevotionalThemeDefinition } from '@bhajami/shared';

interface DevotionalSliderProps {
  theme: DevotionalThemeDefinition;
  min: number;
  max: number;
  step?: number;
  value: number;
  disabled?: boolean;
  accessibilityLabel: string;
  formatValueText?: (value: number) => string;
  onChange: (value: number) => void;
  onChangeEnd?: (value: number) => void;
}

/**
 * Platform-adaptive devotional slider:
 * - iOS: Tinted frosted track with gradient fill and radial-style glossy pebble thumb.
 * - Android: Material 3 Expressive thick active track with expanding vertical pill handle.
 */
export function DevotionalSlider({
  theme,
  min,
  max,
  step = 1,
  value,
  disabled = false,
  accessibilityLabel,
  formatValueText,
  onChange,
  onChangeEnd,
}: DevotionalSliderProps) {
  const isAndroid = Platform.OS === 'android';
  const [trackWidth, setTrackWidth] = useState(1);
  const [dragging, setDragging] = useState(false);
  const trackRef = useRef({ width: 1, value, min, max, step, disabled });
  trackRef.current = { width: Math.max(1, trackWidth), value, min, max, step, disabled };

  const callbacksRef = useRef({ onChange, onChangeEnd });
  callbacksRef.current = { onChange, onChangeEnd };

  const computeValueFromX = (locationX: number) => {
    const { width, min: lo, max: hi, step: s } = trackRef.current;
    const span = Math.max(0.0001, hi - lo);
    const ratio = Math.min(1, Math.max(0, locationX / Math.max(1, width)));
    const raw = lo + ratio * span;
    const stepped = s > 0 ? Math.round((raw - lo) / s) * s + lo : raw;
    return Math.min(hi, Math.max(lo, Number(stepped.toFixed(3))));
  };

  const startValueRef = useRef(value);
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !trackRef.current.disabled,
        onMoveShouldSetPanResponder: () => !trackRef.current.disabled,
        onPanResponderGrant: (evt) => {
          if (trackRef.current.disabled) return;
          setDragging(true);
          const next = computeValueFromX(evt.nativeEvent.locationX);
          startValueRef.current = next;
          callbacksRef.current.onChange(next);
          if (Platform.OS === 'ios' || Platform.OS === 'android') {
            void Haptics.selectionAsync().catch(() => {});
          }
        },
        onPanResponderMove: (evt, gestureState) => {
          if (trackRef.current.disabled) return;
          const baseRatio =
            (startValueRef.current - trackRef.current.min) /
            Math.max(0.0001, trackRef.current.max - trackRef.current.min);
          const nextX =
            baseRatio * trackRef.current.width + gestureState.dx;
          const next = computeValueFromX(
            Math.abs(gestureState.dx) > 1 ? nextX : evt.nativeEvent.locationX,
          );
          callbacksRef.current.onChange(next);
        },
        onPanResponderRelease: (evt, gestureState) => {
          setDragging(false);
          if (trackRef.current.disabled) return;
          const baseRatio =
            (startValueRef.current - trackRef.current.min) /
            Math.max(0.0001, trackRef.current.max - trackRef.current.min);
          const nextX =
            baseRatio * trackRef.current.width + gestureState.dx;
          const next = computeValueFromX(
            Math.abs(gestureState.dx) > 1 ? nextX : evt.nativeEvent.locationX,
          );
          callbacksRef.current.onChange(next);
          callbacksRef.current.onChangeEnd?.(next);
        },
        onPanResponderTerminate: () => {
          setDragging(false);
        },
      }),
    [],
  );

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    if (nextWidth > 0) {
      setTrackWidth(nextWidth);
    }
  };

  const ratio =
    max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;
  const thumbHalf = isAndroid ? 4 : 11;
  const thumbLeft = Math.max(0, Math.min(trackWidth - thumbHalf * 2, ratio * trackWidth - thumbHalf));

  return (
    <View
      onLayout={handleLayout}
      {...panResponder.panHandlers}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{
        min,
        max,
        now: value,
        text: formatValueText ? formatValueText(value) : String(value),
      }}
      style={[styles.hitArea, { opacity: disabled ? 0.5 : 1 }]}
    >
      <View
        style={[
          styles.track,
          {
            height: isAndroid ? 9 : 8,
            backgroundColor: theme.sliderTrackBg,
            borderColor: theme.glassBorder,
          },
        ]}
      >
        <LinearGradient
          colors={[theme.sliderFillStart, theme.sliderFillEnd]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={[
            styles.fill,
            {
              width: `${Math.round(ratio * 1000) / 10}%`,
            },
          ]}
        />
      </View>

      {isAndroid ? (
        <View
          style={[
            styles.androidPillThumb,
            {
              left: thumbLeft,
              width: dragging ? 10 : 8,
              height: dragging ? 28 : 24,
              backgroundColor: theme.btnGradEnd,
              borderColor: theme.bg,
              pointerEvents: 'none',
            },
          ]}
        />
      ) : (
        <View
          style={[
            styles.iosPebbleThumb,
            {
              left: thumbLeft,
              backgroundColor: theme.sliderThumbBg,
              borderColor: theme.sliderThumbBorder,
              transform: [{ scale: dragging ? 1.12 : 1 }],
              pointerEvents: 'none',
            },
          ]}
        >
          <View style={styles.iosPebbleInnerGlint} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  hitArea: {
    height: 44,
    justifyContent: 'center',
    position: 'relative',
    width: '100%',
  },
  track: {
    width: '100%',
    borderRadius: 999,
    borderWidth: 1,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 999,
  },
  iosPebbleThumb: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    ...(Platform.select({
      web: { boxShadow: '0px 3px 5px rgba(0, 0, 0, 0.24)' } as unknown as ViewStyle,
      default: {
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.24,
        shadowRadius: 5,
        elevation: 4,
      },
    }) ?? {}),
    alignItems: 'center',
    justifyContent: 'center',
  },
  iosPebbleInnerGlint: {
    width: 9,
    height: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.78)',
    transform: [{ translateY: -4 }],
  },
  androidPillThumb: {
    position: 'absolute',
    borderRadius: 999,
    borderWidth: 2,
    elevation: 3,
  },
});
