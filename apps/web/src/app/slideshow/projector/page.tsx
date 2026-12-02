'use client';

import { useEffect, useState } from 'react';
import {
  isValidDevotionalSketchId,
  SLIDESHOW_BROADCAST_CHANNEL,
  type SlideshowBroadcastMessage,
  type SlideshowBroadcastPayload,
} from '@bhajami/shared';

export default function ProjectorPage() {
  const [state, setState] = useState<SlideshowBroadcastPayload | null>(null);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(SLIDESHOW_BROADCAST_CHANNEL);
    const onMessage = (event: MessageEvent<SlideshowBroadcastMessage>) => {
      const data = event.data;
      if (!data || typeof data !== 'object' || data.type === 'REQUEST_STATE') return;
      if (data.themeId && typeof document !== 'undefined') {
        document.documentElement.dataset.theme = data.themeId;
      }
      if (isValidDevotionalSketchId(data.sketchId) && typeof document !== 'undefined') {
        document.documentElement.dataset.sketch = data.sketchId;
        document.documentElement.style.setProperty(
          '--sketch-bg-mask',
          `url("/images/sketch/mask-${data.sketchId}.png")`,
        );
        document.documentElement.style.setProperty(
          '--sketch-bg-mask-dark',
          `url("/images/sketch/mask-dark-${data.sketchId}.png")`,
        );
      }
      if (data.type === 'CLOSED') {
        setState(null);
      } else if (data.type === 'STATE') {
        setState(data);
      }
    };
    channel.addEventListener('message', onMessage);
    try {
      channel.postMessage({ type: 'REQUEST_STATE' } satisfies SlideshowBroadcastMessage);
    } catch {
      // ignore
    }
    return () => {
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

  if (!state || !state.slide) {
    return (
      <main className="projector-viewport">
        <div className="projector-ready">
          <div className="slideshow-blackout-om">ॐ</div>
          <h1 style={{ margin: '0.6rem 0 0.25rem', fontSize: '1.5rem' }}>
            bhaJami Projector Ready
          </h1>
          <p className="slideshow-blackout-sub">
            Open any bhajan or setlist on your main bhaJami tab to project lyrics here automatically.
          </p>
        </div>
      </main>
    );
  }

  if (state.blackout) {
    return (
      <main className="projector-viewport">
        <div className="slideshow-blackout">
          <div className="slideshow-blackout-om">ॐ</div>
          <p className="slideshow-blackout-sub">Om Sai Ram</p>
        </div>
      </main>
    );
  }

  const { slide } = state;
  const sets = slide.lyricsSets ?? [];
  const primary = sets[state.activeScriptIdx] ?? sets[0] ?? null;
  const secondary =
    state.dualScript && state.secondScriptIdx !== null
      ? sets[state.secondScriptIdx] ?? null
      : null;

  return (
    <main className="projector-viewport">
      <div className="slideshow-box slideshow-box-projector">
        <div className="slideshow-head">
          <h1 className="slideshow-title">{slide.title}</h1>
          <div className="slideshow-meta-row">
            {slide.singerLabel && (
              <span className="badge badge-verified">Lead: {slide.singerLabel}</span>
            )}
            {slide.deity && <span className="badge">{slide.deity}</span>}
            {slide.ragaName && <span className="badge">Raga: {slide.ragaName}</span>}
            {slide.beat && <span className="badge">Beat: {slide.beat}</span>}
            {slide.customPitch && (
              <span className="badge badge-verified">Pitch: {slide.customPitch}</span>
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
          </div>
        </div>

        {primary && primary.lines.length > 0 ? (
          <div
            className={`slideshow-lyrics-grid${secondary ? ' slideshow-lyrics-dual' : ''}`}
          >
            <div className="slideshow-lyrics-col" style={{ fontSize: `${state.fontSizePx}px` }}>
              {secondary && <div className="slideshow-col-label">{primary.script}</div>}
              {primary.lines.map((line, i) =>
                line.trim().length === 0 ? (
                  <div key={`p-gap-${i}`} className="slideshow-lyric-gap" aria-hidden="true" />
                ) : (
                  <div key={`p-${i}-${line}`} className="slideshow-lyric-line">
                    {line}
                  </div>
                ),
              )}
            </div>
            {secondary && (
              <div className="slideshow-lyrics-col" style={{ fontSize: `${state.fontSizePx}px` }}>
                <div className="slideshow-col-label">{secondary.script}</div>
                {secondary.lines.map((line, i) =>
                  line.trim().length === 0 ? (
                    <div key={`s-gap-${i}`} className="slideshow-lyric-gap" aria-hidden="true" />
                  ) : (
                    <div key={`s-${i}-${line}`} className="slideshow-lyric-line">
                      {line}
                    </div>
                  ),
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="slideshow-empty">Lyrics are not available for this bhajan yet.</div>
        )}

        {state.showMeaning && slide.meaning && (
          <p className="slideshow-meaning">
            <strong>Meaning:</strong> {slide.meaning}
          </p>
        )}
      </div>

      {state.nextTitle && (
        <footer className="projector-next-footer">Next: {state.nextTitle}</footer>
      )}
    </main>
  );
}
