'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  computeProjectorPageLineOffsets,
  DEFAULT_SKETCH_ID,
  formatDualPitchLabel,
  formatLyricsSetLabel,
  formatSlideshowNextCueText,
  getSlideTemplateById,
  isSafeSketchMaskUrl,
  isValidCustomSketchId,
  isValidDevotionalSketchId,
  resolveProjectorLyricsPlan,
  resolveProjectorPartForSyncLine,
  resolveProjectorStageDimensions,
  SLIDESHOW_BROADCAST_CHANNEL,
  truncateProjectorMeaning,
  type ProjectorAspectRatio,
  type SlideshowBroadcastMessage,
  type SlideshowBroadcastPayload,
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
      }),
    [
      activeSlide?.meaning,
      aspectRatio,
      primary?.lines,
      secondary,
      state?.showMeaning,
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
      state.customImageUrl.startsWith('/images/templates/'))
      ? state.customImageUrl
      : null;
  const hideSketch = Boolean(state.hideSketch) && !customImageUrl;
  const activeTemplate = getSlideTemplateById(state.templateId);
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
          activeTemplate ? 'slideshow-box-templated' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        style={{
          ...(aspectRatio !== 'auto'
            ? {
                width: `${stageDims.frameWidthPx}px`,
                height: `${stageDims.frameHeightPx}px`,
              }
            : {}),
          ...(activeTemplate
            ? {
                backgroundImage: `url("${activeTemplate.backgroundUrl}")`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
              }
            : {}),
        }}
      >
        {activeTemplate && (
          <SlideOrnamentSvg kind={activeTemplate.ornamentSvgId} color={activeTemplate.accentHex} />
        )}
        <div className="slideshow-head">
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
          className={`slideshow-split-layout${stageDims.useSideBySideArtwork ? '' : ' slideshow-split-stacked'}`}
          style={
            {
              '--projector-art-col': `${stageDims.artworkColPx}px`,
              '--projector-art-size': `${stageDims.artworkSizePx}px`,
            } as React.CSSProperties
          }
        >
          {!hideSketch && (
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

      {state.showNextCue && (state.nextCue || state.nextTitle) && (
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
