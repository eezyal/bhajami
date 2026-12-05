import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILTIN_DEVOTIONAL_SKETCHES,
  DEFAULT_DARK_THEME_ID,
  DEFAULT_GUEST_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  DEFAULT_SKETCH_ID,
  DEVOTIONAL_SKETCH_IDS,
  DEVOTIONAL_THEMES,
  DEVOTIONAL_THEMES_BY_ID,
  detectWebPlatformStyle,
  isSafeSketchMaskUrl,
  isValidCustomSketchId,
  isValidDevotionalSketchId,
  isValidDevotionalThemeId,
  isValidThemePreference,
  normalizeSketchDeityTags,
  pickRandomSketchAsset,
  pickRandomSketchId,
  resolveDevotionalTheme,
  resolvePlatformVisualStyle,
  SKETCH_DEITY_TAGS,
  withHexAlpha,
} from '../src/themes';

function hexLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(a: string, b: string): number {
  const l1 = hexLuminance(a);
  const l2 = hexLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('Devotional themes & platform style detection', () => {
  it('exposes all 12 devotional palettes (8 light, 4 dark) with WCAG AA >= 4.5 contrast', () => {
    assert.equal(DEVOTIONAL_THEMES.length, 12);
    assert.equal(DEVOTIONAL_THEMES.filter((t) => t.scheme === 'light').length, 8);
    assert.equal(DEVOTIONAL_THEMES.filter((t) => t.scheme === 'dark').length, 4);

    const hexRegex = /^#[0-9A-Fa-f]{6}$/;
    const newThemeIds = new Set([
      'prashanthi-dawn',
      'prashanthi-dusk',
      'human-values-dawn',
      'human-values-dusk',
    ]);
    for (const theme of DEVOTIONAL_THEMES) {
      assert.equal(DEVOTIONAL_THEMES_BY_ID[theme.id], theme);
      assert.match(theme.bg, hexRegex);
      assert.match(theme.surface, hexRegex);
      assert.match(theme.text, hexRegex);
      assert.match(theme.textMuted, hexRegex);
      assert.match(theme.btnGradStart, hexRegex);
      assert.match(theme.btnGradEnd, hexRegex);
      assert.match(theme.accentText, hexRegex);
      assert.match(theme.sketchInk, hexRegex);
      assert.ok(
        theme.sketchOpacity > 0 && theme.sketchOpacity <= 0.45,
        `${theme.id} sketchOpacity out of range (0, 0.45]`,
      );

      assert.ok(
        contrastRatio(theme.text, theme.bg) >= 4.5,
        `${theme.id} text/bg contrast below 4.5`,
      );
      assert.ok(
        contrastRatio(theme.text, theme.surface) >= 4.5,
        `${theme.id} text/surface contrast below 4.5`,
      );
      assert.ok(
        contrastRatio(theme.textMuted, theme.bg) >= 4.5,
        `${theme.id} textMuted/bg contrast below 4.5`,
      );
      assert.ok(
        contrastRatio(theme.accentText, theme.btnGradStart) >= 4.5,
        `${theme.id} accentText/btnGradStart contrast below 4.5`,
      );
      assert.ok(
        contrastRatio(theme.accentText, theme.btnGradEnd) >= 4.5,
        `${theme.id} accentText/btnGradEnd contrast below 4.5`,
      );

      if (newThemeIds.has(theme.id)) {
        assert.ok(theme.id.length <= 40, `${theme.id} exceeds firestore.rules limit`);
        assert.ok(
          contrastRatio(theme.text, theme.surfaceRaised) >= 4.5,
          `${theme.id} text/surfaceRaised contrast below 4.5`,
        );
        assert.ok(
          contrastRatio(theme.textMuted, theme.surface) >= 4.5,
          `${theme.id} textMuted/surface contrast below 4.5`,
        );
        assert.ok(
          contrastRatio(theme.accent, theme.bg) >= 4.5,
          `${theme.id} accent/bg contrast below 4.5`,
        );
        assert.ok(
          contrastRatio(theme.accent, theme.surface) >= 4.5,
          `${theme.id} accent/surface contrast below 4.5`,
        );
        assert.ok(
          contrastRatio(theme.accentText, theme.accent) >= 4.5,
          `${theme.id} accentText/accent contrast below 4.5`,
        );
        assert.ok(
          contrastRatio(theme.badgeSuccessText, theme.badgeSuccessBg) >= 4.5,
          `${theme.id} badgeSuccess contrast below 4.5`,
        );
        assert.ok(
          contrastRatio(theme.danger, theme.dangerBg) >= 4.5,
          `${theme.id} danger contrast below 4.5`,
        );
      }
    }
  });

  it('resolves system, legacy light/dark, and explicit theme preferences', () => {
    assert.equal(DEFAULT_LIGHT_THEME_ID, 'stillness-minimal');
    assert.equal(DEFAULT_GUEST_THEME_ID, 'stillness-minimal');
    assert.equal(resolveDevotionalTheme('system', 'light').id, DEFAULT_LIGHT_THEME_ID);
    assert.equal(resolveDevotionalTheme('system', 'dark').id, DEFAULT_DARK_THEME_ID);
    assert.equal(resolveDevotionalTheme(null, 'dark').id, DEFAULT_DARK_THEME_ID);
    assert.equal(resolveDevotionalTheme('light', 'dark').id, DEFAULT_LIGHT_THEME_ID);
    assert.equal(resolveDevotionalTheme('dark', 'light').id, DEFAULT_DARK_THEME_ID);
    assert.equal(resolveDevotionalTheme('aethereal-lavender', 'light').id, 'aethereal-lavender');
    assert.equal(resolveDevotionalTheme('harmony-sky', 'dark').id, 'harmony-sky');
    assert.equal(resolveDevotionalTheme('prashanthi-dawn', 'dark').id, 'prashanthi-dawn');
    assert.equal(resolveDevotionalTheme('prashanthi-dusk', 'light').id, 'prashanthi-dusk');
    assert.equal(resolveDevotionalTheme('human-values-dawn', 'dark').id, 'human-values-dawn');
    assert.equal(resolveDevotionalTheme('human-values-dusk', 'light').id, 'human-values-dusk');

    assert.equal(isValidDevotionalThemeId('heritage-reverence'), true);
    assert.equal(isValidDevotionalThemeId('prashanthi-dawn'), true);
    assert.equal(isValidDevotionalThemeId('prashanthi-dusk'), true);
    assert.equal(isValidDevotionalThemeId('human-values-dawn'), true);
    assert.equal(isValidDevotionalThemeId('human-values-dusk'), true);
    assert.equal(isValidDevotionalThemeId('unknown'), false);
    assert.equal(isValidThemePreference('system'), true);
    assert.equal(isValidThemePreference('olive-faithful'), true);
    assert.equal(isValidThemePreference('human-values-dusk'), true);
    assert.equal(isValidThemePreference('light'), false);
  });

  it('detects Android vs iOS/iPadOS vs desktop browser visual style', () => {
    assert.equal(
      detectWebPlatformStyle(
        'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
      ),
      'android',
    );
    assert.equal(
      detectWebPlatformStyle(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      ),
      'ios',
    );
    assert.equal(
      detectWebPlatformStyle(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15',
        'MacIntel',
        5,
      ),
      'ios',
    );
    assert.equal(
      detectWebPlatformStyle(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      ),
      'ios',
    );
    assert.equal(resolvePlatformVisualStyle('auto', 'android'), 'android');
    assert.equal(resolvePlatformVisualStyle('ios', 'android'), 'ios');
    assert.equal(resolvePlatformVisualStyle('android', 'ios'), 'android');
  });

  it('supports 14 devotional sketch IDs, non-repeating random picks, and translucent hex conversion', () => {
    assert.equal(DEVOTIONAL_SKETCH_IDS.length, 14);
    assert.equal(isValidDevotionalSketchId(DEFAULT_SKETCH_ID), true);
    assert.equal(isValidDevotionalSketchId('09-walking-shadow'), true);
    assert.equal(isValidDevotionalSketchId('14-silence-contemplation'), true);
    assert.equal(isValidDevotionalSketchId('non-existent'), false);

    for (const prev of DEVOTIONAL_SKETCH_IDS) {
      const pickedLow = pickRandomSketchId(prev, () => 0);
      const pickedHigh = pickRandomSketchId(prev, () => 0.999);
      assert.notEqual(pickedLow, prev);
      assert.notEqual(pickedHigh, prev);
      assert.equal(isValidDevotionalSketchId(pickedLow), true);
      assert.equal(isValidDevotionalSketchId(pickedHigh), true);
    }

    assert.equal(withHexAlpha('#F2ECE1', 0.82), 'rgba(242, 236, 225, 0.82)');
    assert.equal(withHexAlpha('#112645', 0.86), 'rgba(17, 38, 69, 0.86)');

    assert.equal(BUILTIN_DEVOTIONAL_SKETCHES.length, 14);
    assert.equal(isValidCustomSketchId('custom-darshan-123abc'), true);
    assert.equal(isValidCustomSketchId('BAD ID!'), false);
    assert.equal(isSafeSketchMaskUrl('/images/sketch/mask-01-krishna-idol.png'), true);
    assert.equal(isSafeSketchMaskUrl('/api/sketches/asset?id=custom-darshan-123abc&variant=light'), true);
    assert.equal(isSafeSketchMaskUrl('https://evil.example/a.png"'), false);
    assert.equal(isSafeSketchMaskUrl('/api/sketches/asset?id=x&variant=light)url('), false);

    const expandedPool = [
      ...BUILTIN_DEVOTIONAL_SKETCHES,
      {
        id: 'custom-darshan-a1b2c3',
        label: 'Darshan Smile',
        lightUrl: '/api/sketches/asset?id=custom-darshan-a1b2c3&variant=light',
        darkUrl: '/api/sketches/asset?id=custom-darshan-a1b2c3&variant=dark',
        source: 'custom' as const,
      },
    ];
    const pickedCustom = pickRandomSketchAsset(expandedPool, '01-krishna-idol', () => 0.999);
    assert.equal(pickedCustom.id, 'custom-darshan-a1b2c3');
    const avoidedRepeat = pickRandomSketchAsset(expandedPool, 'custom-darshan-a1b2c3', () => 0.999);
    assert.notEqual(avoidedRepeat.id, 'custom-darshan-a1b2c3');
  });

  it('normalizes canonical sketch deity tags, aliases, and deduplication', () => {
    assert.ok(SKETCH_DEITY_TAGS.includes('Sai'));
    assert.ok(SKETCH_DEITY_TAGS.includes('Krishna'));
    assert.ok(SKETCH_DEITY_TAGS.includes('Hanuman'));

    assert.deepEqual(
      normalizeSketchDeityTags([' krishna ', 'SAI', 'anjaneya', 'Krishna', 'ganesh', 'siva']),
      ['Krishna', 'Sai', 'Hanuman', 'Ganesha', 'Shiva'],
    );
    assert.deepEqual(normalizeSketchDeityTags('devi, rama, Subramanya, vitthala'), [
      'Devi',
      'Rama',
      'Subrahmanya',
      'Vittala',
    ]);
    assert.deepEqual(normalizeSketchDeityTags(['Custom Tag', 'custom tag', '', null]), [
      'Custom Tag',
    ]);
    assert.deepEqual(normalizeSketchDeityTags(null), []);
  });
});
