import React, { useMemo } from 'react';
import { Image, Platform, StyleSheet, View, type ImageSourcePropType, type ViewStyle } from 'react-native';
import type { DevotionalSketchId, DevotionalThemeDefinition } from '@bhajami/shared';
import { SKETCH_DARK_MASK_ASSETS, SKETCH_MASK_ASSETS } from '../lib/theme-sketch-assets';

interface SketchBackdropProps {
  sketchId: DevotionalSketchId;
  theme: DevotionalThemeDefinition;
  variant?: 'page' | 'projector' | 'projector-direct';
}

function resolveMaskAssetUri(source: ImageSourcePropType): string | null {
  if (typeof source === 'string') {
    return source;
  }
  if (source && typeof source === 'object' && !Array.isArray(source) && 'uri' in source) {
    const uri = (source as { uri?: unknown }).uri;
    if (typeof uri === 'string' && uri.length > 0) {
      return uri;
    }
  }
  if (typeof Image.resolveAssetSource === 'function') {
    const resolved = Image.resolveAssetSource(source);
    if (resolved?.uri) {
      return resolved.uri;
    }
  }
  return null;
}

export function SketchBackdrop({ sketchId, theme, variant = 'page' }: SketchBackdropProps) {
  const source =
    theme.scheme === 'dark' ? SKETCH_DARK_MASK_ASSETS[sketchId] : SKETCH_MASK_ASSETS[sketchId];
  const opacity =
    variant === 'projector'
      ? theme.scheme === 'dark'
        ? 0.45
        : 0.43
      : variant === 'projector-direct'
        ? theme.scheme === 'dark'
          ? 0.36
          : 0.34
        : theme.sketchOpacity;

  const webMaskStyle = useMemo<ViewStyle | null>(() => {
    if (Platform.OS !== 'web') return null;
    const uri = resolveMaskAssetUri(source);
    if (!uri) return null;
    const safeUrl = `url("${uri.replace(/"/g, '\\"')}")`;
    return {
      backgroundColor: theme.sketchInk,
      opacity,
      maskImage: safeUrl,
      WebkitMaskImage: safeUrl,
      maskSize: 'contain',
      WebkitMaskSize: 'contain',
      maskRepeat: 'no-repeat',
      WebkitMaskRepeat: 'no-repeat',
      maskPosition: 'center',
      WebkitMaskPosition: 'center',
    } as unknown as ViewStyle;
  }, [opacity, source, theme.sketchInk]);

  if (Platform.OS === 'web' && webMaskStyle) {
    return (
      <View style={[StyleSheet.absoluteFillObject, styles.layer, { pointerEvents: 'none' }]}>
        <View style={[styles.artwork, webMaskStyle]} />
      </View>
    );
  }

  return (
    <View style={[StyleSheet.absoluteFillObject, styles.layer, { pointerEvents: 'none' }]}>
      <Image
        source={source}
        resizeMode="contain"
        style={[styles.artwork, { tintColor: theme.sketchInk, opacity }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  layer: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  artwork: {
    width: '88%',
    height: '72%',
    maxWidth: 560,
    maxHeight: 560,
  },
});
