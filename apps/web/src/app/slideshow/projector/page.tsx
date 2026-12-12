'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  computeProjectorPageLineOffsets,
  DEFAULT_SKETCH_ID,
  formatDualPitchLabel,
  formatLyricsSetLabel,
  getOccasionPackById,
  getSlideSafeInset,
  getSlideTemplateById,
  isSafeSketchMaskUrl,
  isValidCustomSketchId,
  isValidDevotionalSketchId,
  resolveProjectorLyricsPlan,
  resolveProjectorPartForSyncLine,
  resolveProjectorStageDimensions,
  resolveSessionSlideLayout,
  resolveSwamiFrameShape,
  SLIDESHOW_BROADCAST_CHANNEL,
  SLIDE_TEMPLATE_CDN_BASE,
  truncateProjectorMeaning,
  type OccasionThemePack,
  type ProjectorAspectRatio,
  type SessionSlideRole,
  type SlideshowBroadcastMessage,
  type SlideshowBroadcastPayload,
  type SwamiPortraitFrameShape,
} from '@bhajami/shared';
import { SlideOrnamentSvg } from '@/components/SlideOrnamentSvg';

export default function ProjectorPage() {
  const [state, setState] = useState<SlideshowBroadcastPayload | null>(null);
  const [viewport, setViewport] = useState({ width: 1280, height: 800 });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const updateSize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(SLIDESHOW_BROADCAST_CHANNEL);
    const onMessage = (event: MessageEvent<SlideshowBroadcastMessage>) => {
      const data = event.data;
      if (
        !data ||
        typeof data !== 'object' ||
        data.type === 'REQUEST_STATE' ||
        data.type === 'PROJECTOR_OPENED' ||
        data.type === 'PROJECTOR_CLOSED'
      ) {
        return;
      }
      if (data.themeId && typeof document !== 'undefined') {
        document.documentElement.dataset.theme = data.themeId;
      }
      if (
        (isValidDevotionalSketchId(data.sketchId) || isValidCustomSketchId(data.sketchId)) &&
        typeof document !== 'undefined'
      ) {
        const nextLightUrl = isSafeSketchMaskUrl(data.sketchLightUrl)
          ? data.sketchLightUrl
          : `/images/sketch/mask-${data.sketchId}.png`;
        const nextDarkUrl = isSafeSketchMaskUrl(data.sketchDarkUrl)
          ? data.sketchDarkUrl
          : `/images/sketch/mask-dark-${data.sketchId}.png`;
        document.documentElement.dataset.sketch = data.sketchId;
        document.documentElement.style.setProperty('--sketch-bg-mask', `url("${nextLightUrl}")`);
        document.documentElement.style.setProperty('--sketch-bg-mask-dark', `url("${nextDarkUrl}")`);
      }
      if (data.type === 'CLOSED') {
        setState(null);
      } else if (data.type === 'STATE') {
        if (data.hideSketch && typeof document !== 'undefined') {
          delete document.documentElement.dataset.sketch;
        }
        setState(data);
      }
    };
    channel.addEventListener('message', onMessage);
    try {
      channel.postMessage({ type: 'PROJECTOR_OPENED' } satisfies SlideshowBroadcastMessage);
      channel.postMessage({ type: 'REQUEST_STATE' } satisfies SlideshowBroadcastMessage);
    } catch {
      // ignore
    }
    const notifyClosed = () => {
      try {
        channel.postMessage({ type: 'PROJECTOR_CLOSED' } satisfies SlideshowBroadcastMessage);
      } catch {
        // ignore
      }
    };
    window.addEventListener('pagehide', notifyClosed);
    window.addEventListener('beforeunload', notifyClosed);
    return () => {
      window.removeEventListener('pagehide', notifyClosed);
      window.removeEventListener('beforeunload', notifyClosed);
      notifyClosed();
      channel.removeEventListener('message', onMessage);
      channel.close();
    };
  }, []);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    let active = true;
    let sentinel: { release: () => Promise<void> } | null = null;
    const wakeLockApi = (
      navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      }
    ).wakeLock;
    void wakeLockApi
      ?.request('screen')
      .then((res) => {
        if (!active) void res.release().catch(() => {});
        else sentinel = res;
      })
      .catch(() => {});
    return () => {
      active = false;
      if (sentinel) void sentinel.release().catch(() => {});
    };
  }, []);

  const activeSlide = state?.slide ?? null;
  const sets = activeSlide?.lyricsSets ?? [];
  const primary = state ? sets[state.activeScriptIdx] ?? sets[0] ?? null : null;
  const rawSecondary =
    state && state.dualScript && state.secondScriptIdx !== null
      ? sets[state.secondScriptIdx] ?? null
      : null;
  const secondary =
    rawSecondary &&
    primary &&
    (rawSecondary.script || '').trim().toLowerCase() !== (primary.script || '').trim().toLowerCase()
      ? rawSecondary
      : null;

  const aspectRatio: ProjectorAspectRatio = state?.aspectRatio ?? 'auto';
  const activePackEarly: OccasionThemePack | null = getOccasionPackById(state?.occasionPackId);
  const activeTemplateEarly = activePackEarly ? null : getSlideTemplateById(state?.templateId);
  const activeSafeInset = getSlideSafeInset(activePackEarly, activeTemplateEarly);
  const earlySlideRole: SessionSlideRole = state?.slideRole ?? activeSlide?.slideRole ?? 'bhajan';
  const earlyBhajanNumber = state?.bhajanNumber ?? activeSlide?.bhajanNumber ?? null;
  const earlyEtiquetteBanner = state?.etiquetteBannerText ?? activeSlide?.etiquetteBannerText ?? null;
  const earlyCustomImageUrl =
    typeof state?.customImageUrl === 'string' &&
    (state.customImageUrl.startsWith('data:image/') ||
      state.customImageUrl.startsWith('/images/templates/') ||
      state.customImageUrl.startsWith(`${SLIDE_TEMPLATE_CDN_BASE}/`))
      ? state.customImageUrl
      : null;
  const earlySwamiPortraitUrl =
    typeof state?.swamiPortraitUrl === 'string' &&
    (state.swamiPortraitUrl.startsWith(`${SLIDE_TEMPLATE_CDN_BASE}/`) ||
      state.swamiPortraitUrl.startsWith('data:image/') ||
      state.swamiPortraitUrl.startsWith('/images/templates/'))
      ? state.swamiPortraitUrl
      : null;
  const earlyHideSketch = Boolean(state?.hideSketch) && !earlyCustomImageUrl && !earlySwamiPortraitUrl;
  const earlySessionCanvaMode = Boolean(
    activePackEarly || earlySwamiPortraitUrl || earlySlideRole !== 'bhajan' || earlyBhajanNumber !== null,
  );
  const stageDims = useMemo(
    () =>
      resolveProjectorStageDimensions({
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        aspectRatio,
        chromeHeightPx: 64,
        hasMeaning: Boolean(state?.showMeaning && activeSlide?.meaning),
        dualScript: Boolean(secondary),
        lines: primary?.lines,
        safeInset: activePackEarly || activeTemplateEarly ? activeSafeInset : null,
        hasNextChip: Boolean(earlySessionCanvaMode && state?.showNextCue && (state.nextCue || state.nextTitle)),
        hasEtiquetteBanner: Boolean(earlyEtiquetteBanner),
        slideRole: earlySlideRole,
        showOmCenterpiece: Boolean(activeSlide?.showOmCenterpiece),
        hasArtwork: Boolean(earlySwamiPortraitUrl || !earlyHideSketch),
      }),
    [
      activePackEarly,
      activeSafeInset,
      activeSlide?.meaning,
      activeSlide?.showOmCenterpiece,
      activeTemplateEarly,
      aspectRatio,
      earlyEtiquetteBanner,
      earlyHideSketch,
      earlySessionCanvaMode,
      earlySlideRole,
      earlySwamiPortraitUrl,
      primary?.lines,
      secondary,
      state?.nextCue,
      state?.nextTitle,
      state?.showMeaning,
      state?.showNextCue,
      viewport.height,
      viewport.width,
    ],
  );

  const lyricsPlan = useMemo(
    () =>
      resolveProjectorLyricsPlan({
        primaryLines: primary?.lines ?? [],
        secondaryLines: secondary ? secondary.lines : null,
        dualScript: Boolean(secondary),
        stageWidthPx: stageDims.lyricsWidthPx,
        stageHeightPx: stageDims.lyricsHeightPx,
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
      }),
    [
      primary?.lines,
      secondary,
      stageDims.lyricsHeightPx,
      stageDims.lyricsWidthPx,
      viewport.height,
      viewport.width,
    ],
  );

  const totalParts = Math.max(1, lyricsPlan.pages.length);
  const broadcastSyncIdx =
    !state?.slidesOnly && typeof state?.activeSyncLineIndex === 'number'
      ? state.activeSyncLineIndex
      : -1;
  const resolvedPartIdx =
    broadcastSyncIdx >= 0 && totalParts > 1
      ? resolveProjectorPartForSyncLine(lyricsPlan.pages, broadcastSyncIdx)
      : state?.slidePartIndex ?? 0;
  const safePartIdx = Math.max(0, Math.min(totalParts - 1, resolvedPartIdx));
  const activePage = lyricsPlan.pages[safePartIdx] ?? lyricsPlan.pages[0] ?? null;

  const effectiveFontSizePx = useMemo(() => {
    if (!state) return 32;
    if (aspectRatio === 'auto' && !lyricsPlan.isAutoDualColumn && !lyricsPlan.isPaginated) {
      return state.fontSizePx;
    }
    return lyricsPlan.fontSizePx;
  }, [aspectRatio, lyricsPlan.fontSizePx, lyricsPlan.isAutoDualColumn, lyricsPlan.isPaginated, state]);

  const meaningBlurb = useMemo(
    () => truncateProjectorMeaning(activeSlide?.meaning, 160),
    [activeSlide?.meaning],
  );

  if (!state) {
    return (
      <main className="projector-viewport">
        <div className="projector-ready">
          <div className="slideshow-blackout-om">ॐ</div>
          <h1 style={{ margin: '0.6rem 0 0.25rem', fontSize: '1.5rem' }}>
            bhaJamISai Projector Ready
          </h1>
          <p className="slideshow-blackout-sub">
            Open any bhajan or setlist on your main bhaJamISai tab to project lyrics here automatically.
          </p>
        </div>
      </main>
    );
  }

  if (state.blackout || !activeSlide) {
    return (
      <main className="projector-viewport">
        <div className="slideshow-blackout">
          <div className="slideshow-blackout-om">ॐ</div>
          <p className="slideshow-blackout-sub">Om Sai Ram</p>
        </div>
      </main>
    );
  }

  const slide = activeSlide;
  const sketchId =
    isValidDevotionalSketchId(state.sketchId) || isValidCustomSketchId(state.sketchId)
      ? state.sketchId
      : DEFAULT_SKETCH_ID;
  const sketchLightUrl = isSafeSketchMaskUrl(state.sketchLightUrl)
    ? state.sketchLightUrl
    : `/images/sketch/mask-${sketchId}.png`;
  const sketchDarkUrl = isSafeSketchMaskUrl(state.sketchDarkUrl)
    ? state.sketchDarkUrl
    : `/images/sketch/mask-dark-${sketchId}.png`;

  const customImageUrl =
    typeof state.customImageUrl === 'string' &&
    (state.customImageUrl.startsWith('data:image/') ||
      state.customImageUrl.startsWith('/images/templates/') ||
      state.customImageUrl.startsWith(`${SLIDE_TEMPLATE_CDN_BASE}/`))
      ? state.customImageUrl
      : null;
  const swamiPortraitUrl =
    typeof state.swamiPortraitUrl === 'string' &&
    (state.swamiPortraitUrl.startsWith(`${SLIDE_TEMPLATE_CDN_BASE}/`) ||
      state.swamiPortraitUrl.startsWith('data:image/') ||
      state.swamiPortraitUrl.startsWith('/images/templates/'))
      ? state.swamiPortraitUrl
      : null;
  const activePack: OccasionThemePack | null = getOccasionPackById(state.occasionPackId);
  const slideRole: SessionSlideRole = state.slideRole ?? slide.slideRole ?? 'bhajan';
  const swamiSide: 'left' | 'right' = state.swamiSide ?? slide.swamiSide ?? 'right';
  const swamiFrameShape: SwamiPortraitFrameShape =
    state.swamiFrameShape ??
    slide.swamiFrameShape ??
    resolveSwamiFrameShape(state.slideIndex ?? 0, 'auto-variety');
  const bhajanNumber = state.bhajanNumber ?? slide.bhajanNumber ?? null;
  const etiquetteBannerText = state.etiquetteBannerText ?? slide.etiquetteBannerText ?? null;
  const hideSketch = Boolean(state.hideSketch) && !customImageUrl && !swamiPortraitUrl;
  const activeTemplate = activePack ? null : getSlideTemplateById(state.templateId);
  const resolvedPackBgUrl = activePack
    ? slideRole === 'title' || slideRole === 'first_nations'
      ? activePack.coverBgUrl
      : slideRole === 'opening_prayer' || slideRole === 'closing_prayer'
        ? activePack.prayerBgUrl
        : activePack.bhajanBgUrl
    : null;
  const isSessionCanvaMode = Boolean(
    activePack || swamiPortraitUrl || slideRole !== 'bhajan' || bhajanNumber !== null,
  );
  const sessionLayout = resolveSessionSlideLayout({
    stageWidthPx: stageDims.frameWidthPx || viewport.width,
    stageHeightPx: stageDims.frameHeightPx || viewport.height,
    hasSwamiCutout: Boolean(swamiPortraitUrl),
    swamiSide,
    hasNextChip: Boolean(state.showNextCue && (state.nextCue || state.nextTitle) && isSessionCanvaMode),
    hasEtiquetteBanner: Boolean(etiquetteBannerText),
    hasMeaning: Boolean(state.showMeaning && slide.meaning),
    dualScript: Boolean(secondary),
    lines: undefined as never,
    lineCount: primary?.lines.filter((l) => l.trim().length > 0).length || 6,
    maxLineChars: (primary?.lines ?? []).reduce((m, l) => Math.max(m, l.length), 32),
    safeInset: activePack || activeTemplate ? activeSafeInset : null,
  } as Parameters<typeof resolveSessionSlideLayout>[0]);
  const nonEmptyPrayerCount = (primary?.lines ?? []).filter((l) => l.trim().length > 0).length;
  const prayerFontSizePx =
    slide.showOmCenterpiece && nonEmptyPrayerCount <= 4
      ? Math.max(28, Math.min(46, effectiveFontSizePx))
      : Math.max(18, Math.min(46, effectiveFontSizePx));
  const activeSyncIdx =
    !state.slidesOnly && typeof state.activeSyncLineIndex === 'number'
      ? state.activeSyncLineIndex
      : -1;
  const syncPrimaryEnabled = state.syncHighlightPrimary !== false;
  const syncSecondaryEnabled = state.syncHighlightSecondary !== false;
  const pageOffsets = computeProjectorPageLineOffsets(lyricsPlan.pages);
  const activeOffsets = pageOffsets[safePartIdx] ?? {
    pageStartLineIdx: 0,
    columnStartLineIndices: [0],
    secondaryStartLineIdx: 0,
    pageNonEmptyCount: 0,
  };
  const renderSyncedLines = (
    lines: readonly string[],
    keyPrefix: string,
    baseOffset: number,
    columnEnabled = true,
  ) => {
    let cursor = baseOffset;
    return lines.map((line, i) => {
      if (line.trim().length === 0) {
        return <div key={`${keyPrefix}-gap-${i}`} className="slideshow-lyric-gap" aria-hidden="true" />;
      }
      const lineGlobalIdx = cursor++;
      const isSyncedActive = columnEnabled && activeSyncIdx >= 0 && activeSyncIdx === lineGlobalIdx;
      return (
        <div
          key={`${keyPrefix}-${i}-${line}`}
          className={`slideshow-lyric-line${isSyncedActive ? ' slideshow-lyric-line-synced' : ''}`}
        >
          {line}
        </div>
      );
    });
  };

  return (
    <main className="projector-viewport">
      <div
        className={[
          'slideshow-box',
          'slideshow-box-projector',
          aspectRatio !== 'auto' ? 'slideshow-box-framed' : '',
          activeTemplate ? `slideshow-archetype-${activeTemplate.archetype}` : '',
          activeTemplate || activePack ? 'slideshow-box-templated slideshow-box-has-safe-inset' : '',
          activePack ? 'slideshow-box-bg-fit' : '',
          isSessionCanvaMode ? 'slideshow-box-session-canva' : '',
          swamiSide === 'left' ? 'slideshow-swami-left' : 'slideshow-swami-right',
          `slideshow-role-${slideRole}`,
        ]
          .filter(Boolean)
          .join(' ')}
        data-session-scheme={activePack?.scheme}
        style={{
          ...(aspectRatio !== 'auto'
            ? {
                width: `${stageDims.frameWidthPx}px`,
                height: `${stageDims.frameHeightPx}px`,
              }
            : {}),
          ...(resolvedPackBgUrl
            ? {
                backgroundImage: `url("${resolvedPackBgUrl}")`,
              }
            : activeTemplate?.backgroundUrl
              ? {
                  backgroundImage: `url("${activeTemplate.backgroundUrl}")`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                }
              : {}),
          ...(activePack || activeTemplate
            ? ({
                '--session-inset-top': `${stageDims.insetTopPx}px`,
                '--session-inset-right': `${stageDims.insetRightPx}px`,
                '--session-inset-bottom': `${stageDims.insetBottomPx}px`,
                '--session-inset-left': `${stageDims.insetLeftPx}px`,
                '--session-next-clearance': `${stageDims.nextChipClearancePx}px`,
                '--session-swami-max-h': `${stageDims.swamiMaxHeightPx}px`,
                '--session-swami-max-w': `${Math.max(160, stageDims.artworkColPx - 8)}px`,
                '--projector-art-col': `${stageDims.artworkColPx}px`,
              } as React.CSSProperties)
            : {}),
          ...(activePack
            ? ({
                '--session-text': activePack.textHex,
                '--session-muted': activePack.mutedHex,
                '--session-accent': activePack.accentHex,
                '--session-surface': activePack.surfaceHex,
                '--session-chip-bg': activePack.chipBgHex,
                '--session-chip-text': activePack.chipTextHex,
                '--session-badge-bg': activePack.badgeBgHex,
                '--session-badge-text': activePack.badgeTextHex,
              } as React.CSSProperties)
            : {}),
        }}
      >
        {!activePack && activeTemplate && (
          <SlideOrnamentSvg kind={activeTemplate.ornamentSvgId} color={activeTemplate.accentHex} />
        )}

        {isSessionCanvaMode && state.showNextCue && (state.nextCue || state.nextTitle) && (
          <div className="slideshow-session-next-chip" aria-label="Up next">
            <div className="slideshow-session-next-row">
              <span className="slideshow-session-next-label">Next</span>
              <strong className="slideshow-session-next-title">
                {state.nextCue?.title || state.nextTitle}
              </strong>
            </div>
            {(state.nextCue?.singerLabel || state.nextCue?.customPitch) && (
              <div className="slideshow-session-next-meta">
                {[
                  state.nextCue.singerLabel ? `Next: ${state.nextCue.singerLabel}` : '',
                  state.nextCue.customPitch
                    ? `[${formatDualPitchLabel(state.nextCue.customPitch) || state.nextCue.customPitch}]`
                    : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              </div>
            )}
            {slideRole === 'bhajan' && (slide.singerLabel || slide.customPitch) && (
              <div className="slideshow-session-current-meta">
                Now:{' '}
                {[
                  slide.singerLabel || '',
                  slide.customPitch
                    ? formatDualPitchLabel(slide.customPitch) || slide.customPitch
                    : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            )}
          </div>
        )}

        {slideRole === 'bhajan' && bhajanNumber !== null && (
          <div className="slideshow-session-num-badge" aria-label={`Bhajan ${bhajanNumber}`}>
            #{bhajanNumber}
          </div>
        )}

        {slideRole === 'title' ? (
          <div className={`slideshow-session-hero-grid${!swamiPortraitUrl ? ' is-no-artwork' : ''}`}>
            <div className="slideshow-session-hero-copy">
              <div className="slideshow-session-om-glyph" aria-hidden="true">ॐ</div>
              <h1 className="slideshow-session-hero-title">{slide.title}</h1>
              {slide.subtitle && <p className="slideshow-session-hero-sub">{slide.subtitle}</p>}
            </div>
            {swamiPortraitUrl && (
              <div className="slideshow-swami-cutout-pane">
                <div className={`slideshow-swami-frame slideshow-swami-frame-${swamiFrameShape}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={swamiPortraitUrl} alt="Sri Sathya Sai Baba" className="slideshow-swami-cutout-img" />
                </div>
              </div>
            )}
          </div>
        ) : slideRole === 'first_nations' ? (
          <div className={`slideshow-session-prayer-grid${!swamiPortraitUrl ? ' is-no-artwork' : ''}`}>
            <div className="slideshow-session-prayer-copy">
              {slide.subtitle && <div className="slideshow-session-kicker">{slide.subtitle}</div>}
              <h1 className="slideshow-title">{slide.title}</h1>
              <div className="slideshow-session-ack-card">
                {(primary?.lines ?? []).map((line, i) => (
                  <p key={`fn-${i}`} style={{ margin: '0 0 0.65rem' }}>
                    {line}
                  </p>
                ))}
              </div>
            </div>
            {swamiPortraitUrl && (
              <div className="slideshow-swami-cutout-pane">
                <div className={`slideshow-swami-frame slideshow-swami-frame-${swamiFrameShape}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={swamiPortraitUrl} alt="Sri Sathya Sai Baba" className="slideshow-swami-cutout-img" />
                </div>
              </div>
            )}
          </div>
        ) : slideRole === 'opening_prayer' || slideRole === 'closing_prayer' ? (
          <div
            className={[
              'slideshow-session-prayer-grid',
              swamiSide === 'left' && swamiPortraitUrl ? 'is-swami-left' : '',
              !swamiPortraitUrl ? 'is-no-artwork' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <div
              className={`slideshow-session-prayer-copy${slide.showOmCenterpiece ? ' is-om-centerpiece' : ''}`}
            >
              {slide.subtitle && <div className="slideshow-session-kicker">{slide.subtitle}</div>}
              <h1 className="slideshow-title">{slide.title}</h1>
              {slide.showOmCenterpiece && (
                <div className="slideshow-session-om-hero" aria-hidden="true">ॐ</div>
              )}
              <div
                className="slideshow-session-prayer-lines"
                style={{ fontSize: `${prayerFontSizePx}px` }}
              >
                {(activePage?.primaryColumns?.[0] ?? primary?.lines ?? []).map((line, i) =>
                  line.trim() ? (
                    <div key={`pr-${i}`} className="slideshow-lyric-line">
                      {line}
                    </div>
                  ) : (
                    <div key={`pr-gap-${i}`} className="slideshow-lyric-gap" aria-hidden="true" />
                  ),
                )}
              </div>
              {state.showMeaning && slide.meaning && (
                <div className="slideshow-meaning">
                  <span>{slide.meaning}</span>
                </div>
              )}
            </div>
            {swamiPortraitUrl && (
              <div className="slideshow-swami-cutout-pane">
                <div className={`slideshow-swami-frame slideshow-swami-frame-${swamiFrameShape}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={swamiPortraitUrl} alt="Sri Sathya Sai Baba" className="slideshow-swami-cutout-img" />
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
            <div
              className="slideshow-head"
              style={
                isSessionCanvaMode && state.showNextCue && (state.nextCue || state.nextTitle)
                  ? { marginTop: `${stageDims.nextChipClearancePx}px` }
                  : isSessionCanvaMode && bhajanNumber !== null
                    ? { paddingRight: '4.5rem' }
                    : undefined
              }
            >
              <h1 className="slideshow-title">{slide.title}</h1>
              <div className="slideshow-meta-row">
                {state.slidesOnly ? (
                  <>
                    {slide.beat && <span className="badge">Beat: {slide.beat}</span>}
                    {slide.singerLabel && (
                      <span className="badge badge-verified">Lead: {slide.singerLabel}</span>
                    )}
                    {slide.customPitch && (
                      <span className="badge badge-verified">
                        Key: {formatDualPitchLabel(slide.customPitch) || slide.customPitch}
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    {slide.singerLabel && (
                      <span className="badge badge-verified">Lead: {slide.singerLabel}</span>
                    )}
                    {slide.deity && <span className="badge">{slide.deity}</span>}
                    {slide.ragaName && <span className="badge">Raga: {slide.ragaName}</span>}
                    {slide.beat && <span className="badge">Beat: {slide.beat}</span>}
                    {slide.tempo && <span className="badge">{slide.tempo}</span>}
                    {slide.hasThirdSpeed && <span className="badge badge-pending">3rd Speed</span>}
                    {slide.customPitch && (
                      <span className="badge badge-verified">
                        Pitch: {formatDualPitchLabel(slide.customPitch) || slide.customPitch}
                      </span>
                    )}
                    {!slide.customPitch && slide.gentsPitchRaw && (
                      <span
                        className={`badge${state.preferredPitchVoice === 'gents' ? ' badge-verified' : ''}`}
                      >
                        Gents: {slide.gentsPitchRaw}
                      </span>
                    )}
                    {!slide.customPitch && slide.ladiesPitchRaw && (
                      <span
                        className={`badge${state.preferredPitchVoice === 'ladies' ? ' badge-verified' : ''}`}
                      >
                        Ladies: {slide.ladiesPitchRaw}
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>

            <div
              className={[
                'slideshow-split-layout',
                stageDims.useSideBySideArtwork ? '' : 'slideshow-split-stacked',
                stageDims.artworkColPx === 0 ? 'slideshow-split-no-artwork' : '',
                swamiPortraitUrl && swamiSide === 'right' ? 'slideshow-split-swami-right' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={
                {
                  '--projector-art-col': `${stageDims.artworkColPx}px`,
                  '--projector-art-size': `${stageDims.artworkSizePx}px`,
                } as React.CSSProperties
              }
            >
              {swamiPortraitUrl ? (
                <div className="slideshow-swami-cutout-pane">
                  <div className={`slideshow-swami-frame slideshow-swami-frame-${swamiFrameShape}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={swamiPortraitUrl}
                      alt="Sri Sathya Sai Baba"
                      className="slideshow-swami-cutout-img"
                    />
                  </div>
                </div>
              ) : (
                !hideSketch && (
                  <div className="slideshow-artwork-pane">
                    <div className="slideshow-artwork-medallion slideshow-artwork-medallion-static">
                      {customImageUrl ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={customImageUrl}
                          alt={slide.title ? `${slide.title} artwork` : 'Slide artwork'}
                          style={{
                            width: '100%',
                            height: '100%',
                            objectFit: 'contain',
                            borderRadius: '14px',
                          }}
                        />
                      ) : (
                        <span
                          className="slideshow-artwork-portrait"
                          style={
                            {
                              '--projector-sketch-light': `url("${sketchLightUrl}")`,
                              '--projector-sketch-dark': `url("${sketchDarkUrl}")`,
                            } as React.CSSProperties
                          }
                          aria-hidden="true"
                        />
                      )}
                    </div>
                  </div>
                )
              )}

              <div className="slideshow-content-pane">
                {primary && primary.lines.length > 0 && activePage ? (
                  <div className="slideshow-lyrics-inner">
                    <div
                      className={[
                        'slideshow-lyrics-grid',
                        secondary && activePage.secondaryLines ? 'slideshow-lyrics-dual' : '',
                        !secondary && lyricsPlan.isAutoDualColumn && activePage.primaryColumns.length > 1
                          ? 'slideshow-lyrics-auto-columns'
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      data-projector-layout={lyricsPlan.mode}
                    >
                      {secondary && activePage.secondaryLines ? (
                        <>
                          <div className="slideshow-lyrics-col" style={{ fontSize: `${effectiveFontSizePx}px` }}>
                            <div className="slideshow-col-label">{formatLyricsSetLabel(primary, 'full')}</div>
                            {renderSyncedLines(
                              activePage.primaryColumns[0] ?? [],
                              'p',
                              activeOffsets.pageStartLineIdx,
                              syncPrimaryEnabled,
                            )}
                          </div>
                          <div className="slideshow-lyrics-col" style={{ fontSize: `${effectiveFontSizePx}px` }}>
                            <div className="slideshow-col-label">{formatLyricsSetLabel(secondary, 'full')}</div>
                            {renderSyncedLines(
                              activePage.secondaryLines,
                              's',
                              activeOffsets.secondaryStartLineIdx,
                              syncSecondaryEnabled,
                            )}
                          </div>
                        </>
                      ) : (
                        activePage.primaryColumns.map((colLines, colIdx) => (
                          <div
                            key={`pcol-${safePartIdx}-${colIdx}`}
                            className={`slideshow-lyrics-col${colIdx > 0 ? ' slideshow-lyrics-col-continued' : ''}`}
                            style={{ fontSize: `${effectiveFontSizePx}px` }}
                          >
                            {renderSyncedLines(
                              colLines,
                              `p-${colIdx}`,
                              activeOffsets.columnStartLineIndices[colIdx] ?? activeOffsets.pageStartLineIdx,
                              syncPrimaryEnabled,
                            )}
                          </div>
                        ))
                      )}
                    </div>
                    {totalParts > 1 && (
                      <div className="slideshow-part-bar">
                        <span className="slideshow-part-indicator">
                          Part {safePartIdx + 1} of {totalParts}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="slideshow-empty">Lyrics are not available for this bhajan yet.</div>
                )}
              </div>
            </div>

            {state.showMeaning && slide.meaning && meaningBlurb.text && (
              <div className="slideshow-meaning">
                <span>
                  <strong>Meaning:</strong> {meaningBlurb.text}
                </span>
              </div>
            )}
          </>
        )}

        {etiquetteBannerText && (
          <div className="slideshow-etiquette-bar">{etiquetteBannerText}</div>
        )}

        {state.meaningExpanded && slide.meaning && (
          <div className="slideshow-meaning-callout-backdrop" role="dialog" aria-label={`Full meaning: ${slide.title}`}>
            <div className="slideshow-meaning-callout-card">
              <div className="slideshow-meaning-callout-eyebrow">Meaning · {slide.title}</div>
              <div className="slideshow-meaning-callout-body">
                <p>{slide.meaning}</p>
              </div>
            </div>
          </div>
        )}
      </div>

      {!isSessionCanvaMode && state.showNextCue && (state.nextCue || state.nextTitle) && (
        <footer className="projector-next-footer" aria-label="Up next">
          <div className="projector-next-card-head">
            <span className="projector-next-eyebrow">Next Up</span>
            <strong className="projector-next-title">
              {state.nextCue?.title || state.nextTitle}
            </strong>
          </div>
          {(state.nextCue?.singerLabel || state.nextCue?.customPitch) && (
            <div className="projector-next-meta">
              {state.nextCue.singerLabel && <span>Lead: {state.nextCue.singerLabel}</span>}
              {state.nextCue.singerLabel && state.nextCue.customPitch && (
                <span aria-hidden="true"> · </span>
              )}
              {state.nextCue.customPitch && (
                <span>
                  Key: {formatDualPitchLabel(state.nextCue.customPitch) || state.nextCue.customPitch}
                </span>
              )}
            </div>
          )}
        </footer>
      )}
    </main>
  );
}
