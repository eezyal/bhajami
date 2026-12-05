'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_GUEST_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  DEVOTIONAL_THEMES,
  detectWebPlatformStyle,
  isValidDevotionalThemeId,
  isValidThemePreference,
  resolveDevotionalTheme,
  resolvePlatformVisualStyle,
  type PlatformStylePreference,
  type PlatformVisualStyle,
  type ThemePreference,
} from '@bhajami/shared';

const THEME_STORAGE_KEY = 'bhajami-theme';
const LEGACY_STORAGE_KEY = 'color-scheme';
const PLATFORM_STORAGE_KEY = 'bhajami-platform-style';

function getSystemScheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function getDetectedPlatformStyle(): PlatformVisualStyle {
  if (typeof navigator === 'undefined') return 'ios';
  return detectWebPlatformStyle(
    navigator.userAgent,
    navigator.platform,
    navigator.maxTouchPoints || 0,
  );
}

function readStoredThemePref(): ThemePreference {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (isValidThemePreference(raw)) return raw;
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy === 'light') return DEFAULT_LIGHT_THEME_ID;
    if (legacy === 'dark') return 'evening-sanctuary';
  } catch {
    // Ignore storage access errors
  }
  return DEFAULT_GUEST_THEME_ID;
}

function readStoredPlatformPref(): PlatformStylePreference {
  try {
    const raw = localStorage.getItem(PLATFORM_STORAGE_KEY);
    if (raw === 'ios' || raw === 'android' || raw === 'auto') return raw;
  } catch {
    // Ignore storage access errors
  }
  return 'auto';
}

function syncDocumentAppearance(
  themePref: ThemePreference,
  platformPref: PlatformStylePreference,
  systemScheme: 'light' | 'dark',
) {
  const root = document.documentElement;
  const resolvedTheme = resolveDevotionalTheme(themePref, systemScheme);
  const metaColorScheme = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');

  if (themePref === 'system') {
    delete root.dataset.theme;
    if (metaColorScheme) {
      metaColorScheme.content = 'light dark';
    }
  } else {
    root.dataset.theme = resolvedTheme.id;
    if (metaColorScheme) {
      metaColorScheme.content = resolvedTheme.scheme;
    }
  }

  const resolvedPlatform = resolvePlatformVisualStyle(platformPref, getDetectedPlatformStyle());
  root.dataset.platformStyle = resolvedPlatform;

  let themeColorMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"][data-dynamic-theme]');
  if (!themeColorMeta) {
    themeColorMeta = document.createElement('meta');
    themeColorMeta.name = 'theme-color';
    themeColorMeta.setAttribute('data-dynamic-theme', 'true');
    document.head.appendChild(themeColorMeta);
  }
  themeColorMeta.content = resolvedTheme.bg;
}

export function ThemeToggle() {
  const rawId = useId().replace(/:/g, '');
  const popoverId = `theme-picker-${rawId}`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const [systemScheme, setSystemScheme] = useState<'light' | 'dark'>('light');
  const [themePref, setThemePref] = useState<ThemePreference>(DEFAULT_GUEST_THEME_ID);
  const [platformPref, setPlatformPref] = useState<PlatformStylePreference>('auto');
  const [detectedPlatform, setDetectedPlatform] = useState<PlatformVisualStyle>('ios');
  const [fallbackOpen, setFallbackOpen] = useState(false);
  const [supportsNativePopover, setSupportsNativePopover] = useState(true);

  useEffect(() => {
    const sys = getSystemScheme();
    const detected = getDetectedPlatformStyle();
    const storedTheme = readStoredThemePref();
    const storedPlatform = readStoredPlatformPref();

    setSystemScheme(sys);
    setDetectedPlatform(detected);
    setThemePref(storedTheme);
    setPlatformPref(storedPlatform);
    setSupportsNativePopover(
      typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover'),
    );
    syncDocumentAppearance(storedTheme, storedPlatform, sys);

    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onMediaChange = (event: MediaQueryListEvent) => {
      const nextSys: 'light' | 'dark' = event.matches ? 'dark' : 'light';
      setSystemScheme(nextSys);
      // Never delete an explicit user override on OS schedule switch; only update rendered appearance
      syncDocumentAppearance(readStoredThemePref(), readStoredPlatformPref(), nextSys);
    };
    media.addEventListener('change', onMediaChange);

    const onStorage = (event: StorageEvent) => {
      if (
        event.key === THEME_STORAGE_KEY ||
        event.key === LEGACY_STORAGE_KEY ||
        event.key === PLATFORM_STORAGE_KEY
      ) {
        const nextTheme = readStoredThemePref();
        const nextPlatform = readStoredPlatformPref();
        const currentSys = getSystemScheme();
        setThemePref(nextTheme);
        setPlatformPref(nextPlatform);
        syncDocumentAppearance(nextTheme, nextPlatform, currentSys);
      }
    };
    const onThemeSync = (event: Event) => {
      const custom = event as CustomEvent<ThemePreference>;
      if (isValidThemePreference(custom.detail)) {
        const nextTheme = custom.detail;
        const currentSys = getSystemScheme();
        setThemePref(nextTheme);
        syncDocumentAppearance(nextTheme, readStoredPlatformPref(), currentSys);
      }
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('bhajami-theme-sync', onThemeSync);

    return () => {
      media.removeEventListener('change', onMediaChange);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('bhajami-theme-sync', onThemeSync);
    };
  }, []);

  // Fallback outside-click / Escape dismissal for browsers without native Popover API
  useEffect(() => {
    if (supportsNativePopover || !fallbackOpen) return;
    const onDocClick = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        !popoverRef.current?.contains(target) &&
        !triggerRef.current?.contains(target)
      ) {
        setFallbackOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setFallbackOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [fallbackOpen, supportsNativePopover]);

  const activeTheme = useMemo(
    () => resolveDevotionalTheme(themePref, systemScheme),
    [themePref, systemScheme],
  );
  const systemResolvedTheme = useMemo(
    () => resolveDevotionalTheme('system', systemScheme),
    [systemScheme],
  );
  const effectivePlatform = resolvePlatformVisualStyle(platformPref, detectedPlatform);

  const handleSelectTheme = useCallback(
    (nextPref: ThemePreference) => {
      setThemePref(nextPref);
      try {
        if (nextPref === 'system') {
          localStorage.removeItem(THEME_STORAGE_KEY);
          localStorage.removeItem(LEGACY_STORAGE_KEY);
        } else {
          localStorage.setItem(THEME_STORAGE_KEY, nextPref);
          const resolved = resolveDevotionalTheme(nextPref, systemScheme);
          localStorage.setItem(LEGACY_STORAGE_KEY, resolved.scheme);
        }
      } catch {
        // Ignore storage errors
      }
      syncDocumentAppearance(nextPref, platformPref, systemScheme);
      window.dispatchEvent(new CustomEvent<ThemePreference>('bhajami-theme-change', { detail: nextPref }));
      if (supportsNativePopover && popoverRef.current) {
        try {
          const el = popoverRef.current as HTMLElement & { hidePopover?: () => void };
          el.hidePopover?.();
        } catch {
          setFallbackOpen(false);
        }
      } else {
        setFallbackOpen(false);
      }
    },
    [platformPref, supportsNativePopover, systemScheme],
  );

  const handleSelectPlatform = useCallback(
    (nextPlatform: PlatformStylePreference) => {
      setPlatformPref(nextPlatform);
      try {
        if (nextPlatform === 'auto') {
          localStorage.removeItem(PLATFORM_STORAGE_KEY);
        } else {
          localStorage.setItem(PLATFORM_STORAGE_KEY, nextPlatform);
        }
      } catch {
        // Ignore storage errors
      }
      syncDocumentAppearance(themePref, nextPlatform, systemScheme);
    },
    [systemScheme, themePref],
  );

  const handleTriggerClick = () => {
    if (supportsNativePopover && popoverRef.current) {
      try {
        const el = popoverRef.current as HTMLElement & { togglePopover?: () => void };
        if (typeof el.togglePopover === 'function') {
          el.togglePopover();
          return;
        }
      } catch {
        // Fall through to React state fallback
      }
    }
    setFallbackOpen((prev) => !prev);
  };

  const themeShortLabel =
    themePref === 'system'
      ? `Auto (${systemResolvedTheme.shortName})`
      : activeTheme.shortName;

  const anchorStyle = { '--theme-anchor': `--theme-trigger-${rawId}` } as React.CSSProperties;

  return (
    <div className="theme-picker-wrap">
      <button
        ref={triggerRef}
        type="button"
        className="btn btn-sm theme-toggle-btn theme-picker-trigger"
        style={anchorStyle}
        onClick={handleTriggerClick}
        aria-label={`Choose devotional color palette and control style. Active: ${activeTheme.name}`}
        title="Switch devotional color palette & iOS/Android button style"
      >
        <span className="theme-swatch-stack" aria-hidden="true">
          <span className="theme-swatch-dot" style={{ backgroundColor: activeTheme.bg }} />
          <span className="theme-swatch-dot" style={{ backgroundColor: activeTheme.accent }} />
        </span>
        <span className="theme-trigger-text">
          <span className="theme-trigger-prefix">Theme: </span>
          {themeShortLabel}
        </span>
      </button>

      <div
        ref={popoverRef}
        id={popoverId}
        {...(supportsNativePopover ? ({ popover: 'auto' } as Record<string, string>) : {})}
        data-fallback-open={!supportsNativePopover && fallbackOpen ? 'true' : 'false'}
        className="theme-picker-popover"
        style={anchorStyle}
        aria-label="Devotional theme and control style options"
      >
        <div className="theme-picker-header">
          <div>
            <strong className="theme-picker-title">Devotional Palettes</strong>
            <span className="theme-picker-sub">
              60% calm canvas · 30% warm glass · 10% sacred accent
            </span>
          </div>
          {!supportsNativePopover && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setFallbackOpen(false)}
              aria-label="Close theme picker"
            >
              Done
            </button>
          )}
        </div>

        <button
          type="button"
          className="theme-option-card theme-option-system"
          aria-pressed={themePref === 'system'}
          onClick={() => handleSelectTheme('system')}
        >
          <span className="theme-option-swatches" aria-hidden="true">
            {systemResolvedTheme.swatches.map((hex, idx) => (
              <span
                key={`${systemResolvedTheme.id}-sys-${idx}`}
                className="theme-swatch-dot"
                style={{ backgroundColor: hex }}
              />
            ))}
          </span>
          <span className="theme-option-copy">
            <span className="theme-option-name">
              System Auto ({systemResolvedTheme.shortName})
            </span>
            <span className="theme-option-tagline">
              Follows OS appearance ({systemScheme === 'dark' ? 'Dark' : 'Light'})
            </span>
          </span>
          <span className="theme-option-check" aria-hidden="true">
            {themePref === 'system' ? '✓' : ''}
          </span>
        </button>

        <div className="theme-palette-grid">
          {DEVOTIONAL_THEMES.map((item) => {
            const selected = isValidDevotionalThemeId(themePref) && themePref === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className="theme-option-card"
                aria-pressed={selected}
                onClick={() => handleSelectTheme(item.id)}
              >
                <span className="theme-option-swatches" aria-hidden="true">
                  {item.swatches.map((hex, idx) => (
                    <span
                      key={`${item.id}-${idx}`}
                      className="theme-swatch-dot"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </span>
                <span className="theme-option-copy">
                  <span className="theme-option-name">
                    {item.name}
                    <span className="theme-scheme-tag">
                      {item.scheme === 'dark' ? 'Dark' : 'Light'}
                    </span>
                  </span>
                  <span className="theme-option-tagline">{item.tagline}</span>
                </span>
                <span className="theme-option-check" aria-hidden="true">
                  {selected ? '✓' : ''}
                </span>
              </button>
            );
          })}
        </div>

        <div className="theme-platform-section">
          <span className="theme-platform-label">
            Button & Slider Style · Active:{' '}
            <strong>
              {effectivePlatform === 'android' ? 'Android Material 3' : 'iOS Liquid Glass'}
            </strong>
          </span>
          <div className="segmented-pills" role="group" aria-label="Control surface style">
            {(
              [
                ['auto', `Auto (${detectedPlatform === 'android' ? 'Android' : 'iOS'})`],
                ['ios', 'iOS Glass'],
                ['android', 'Android M3'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className="segmented-pill-btn"
                aria-pressed={platformPref === key}
                onClick={() => handleSelectPlatform(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
