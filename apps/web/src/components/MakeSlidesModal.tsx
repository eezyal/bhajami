'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BUILTIN_DEVOTIONAL_SKETCHES,
  CHROMATIC_PITCHES,
  DEFAULT_LIGHT_THEME_ID,
  DEVOTIONAL_THEMES,
  formatDualPitchLabel,
  reorderSetlistItems,
  searchBhajanIndexEntries,
  suggestDevotionalOrder,
  type Bhajan,
  type BhajanIndexEntry,
  type CenterSessionSlot,
  type DevotionalSketchAsset,
  type DevotionalThemeId,
  type PreferredScriptPreference,
  type ProjectorAspectRatio,
  type SetlistItem,
} from '@bhajami/shared';
import {
  buildMakeSlidesDeckJson,
  buildPrintableLineupHtml,
  exportDeckToPptx,
  type MakeSlidesDeckConfig,
  type MakeSlidesExportItem,
} from '@/lib/slides-export';

interface MakeSlidesModalProps {
  open: boolean;
  onClose: () => void;
  catalogEntries: readonly BhajanIndexEntry[];
  bhajanCache: Record<string, Bhajan>;
  ensureDetail: (bhajanId: string) => Promise<Bhajan | null>;
  sketchPool: readonly DevotionalSketchAsset[];
  initialBhajanId?: string | null;
  defaultThemeId?: DevotionalThemeId;
  defaultScript?: PreferredScriptPreference;
  onLaunchSlideshow: (
    deckTitle: string,
    items: SetlistItem[],
    options: {
      themeId: DevotionalThemeId;
      dualScript: boolean;
      aspectRatio: ProjectorAspectRatio;
      showMeaning: boolean;
      preferredScript: PreferredScriptPreference;
    },
  ) => void;
}

const DRAFT_STORAGE_KEY = 'bhajami_make_slides_draft_v1';

const SCRIPT_OPTIONS: ReadonlyArray<{ value: PreferredScriptPreference; label: string }> = [
  { value: 'roman', label: 'Roman (English)' },
  { value: 'devanagari', label: 'Devanagari (Hindi / Sanskrit / Marathi / Nepali)' },
  { value: 'telugu', label: 'Telugu' },
  { value: 'tamil', label: 'Tamil' },
  { value: 'kannada', label: 'Kannada' },
  { value: 'malayalam', label: 'Malayalam' },
  { value: 'bengali', label: 'Bengali' },
  { value: 'gujarati', label: 'Gujarati' },
  { value: 'gurmukhi', label: 'Gurmukhi (Punjabi)' },
  { value: 'odia', label: 'Odia' },
  { value: 'japanese', label: 'Japanese' },
  { value: 'cyrillic', label: 'Russian' },
  { value: 'auto', label: 'Auto (Original Script)' },
];

interface SavedSlidesDraft {
  title?: string;
  themeId?: DevotionalThemeId;
  preferredScript?: PreferredScriptPreference;
  dualScript?: boolean;
  showMeaning?: boolean;
  aspectRatio?: '16:9' | '6:4';
  items?: SetlistItem[];
}

async function resizeImageFileToDataUrl(file: File): Promise<string | null> {
  if (typeof window === 'undefined' || !file.type.startsWith('image/')) return null;
  const rawDataUrl = await new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
  if (!rawDataUrl) return null;

  return await new Promise<string | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 960;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round((img.width || 1) * scale));
        const h = Math.max(1, Math.round((img.height || 1) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      } catch {
        resolve(rawDataUrl);
      }
    };
    img.onerror = () => resolve(null);
    img.src = rawDataUrl;
  });
}

export function MakeSlidesModal({
  open,
  onClose,
  catalogEntries,
  bhajanCache,
  ensureDetail,
  sketchPool,
  initialBhajanId = null,
  defaultThemeId = DEFAULT_LIGHT_THEME_ID,
  defaultScript = 'roman',
  onLaunchSlideshow,
}: MakeSlidesModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const consumedInitialIdRef = useRef<string | null>(null);

  const [deckTitle, setDeckTitle] = useState('Sai Bhajan Session Slides');
  const [themeId, setThemeId] = useState<DevotionalThemeId>(defaultThemeId);
  const [preferredScript, setPreferredScript] = useState<PreferredScriptPreference>(defaultScript);
  const [dualScript, setDualScript] = useState(false);
  const [showMeaning, setShowMeaning] = useState(false);
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '6:4'>('16:9');
  const [items, setItems] = useState<SetlistItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [exportingPptx, setExportingPptx] = useState(false);
  const [launchingSlides, setLaunchingSlides] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{
    kind: 'pptx' | 'info' | 'error';
    text: string;
  } | null>(null);

  const resolvedSketches = useMemo(() => {
    const merged = new Map<string, DevotionalSketchAsset>();
    for (const s of sketchPool.length > 0 ? sketchPool : BUILTIN_DEVOTIONAL_SKETCHES) {
      merged.set(s.id, s);
    }
    for (const b of BUILTIN_DEVOTIONAL_SKETCHES) {
      if (!merged.has(b.id)) merged.set(b.id, b);
    }
    return Array.from(merged.values());
  }, [sketchPool]);

  const entryMap = useMemo(() => {
    const map = new Map<string, BhajanIndexEntry>();
    for (const e of catalogEntries) {
      map.set(e.id, e);
      if (e.slug) map.set(e.slug, e);
    }
    return map;
  }, [catalogEntries]);

  // Load saved localStorage draft once on client mount
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as SavedSlidesDraft;
      if (typeof parsed.title === 'string' && parsed.title.trim()) {
        setDeckTitle(parsed.title);
      }
      if (
        typeof parsed.themeId === 'string' &&
        DEVOTIONAL_THEMES.some((t) => t.id === parsed.themeId)
      ) {
        setThemeId(parsed.themeId);
      }
      if (typeof parsed.preferredScript === 'string' && parsed.preferredScript) {
        setPreferredScript(parsed.preferredScript);
      }
      if (typeof parsed.dualScript === 'boolean') setDualScript(parsed.dualScript);
      if (typeof parsed.showMeaning === 'boolean') setShowMeaning(parsed.showMeaning);
      if (parsed.aspectRatio === '16:9' || parsed.aspectRatio === '6:4') {
        setAspectRatio(parsed.aspectRatio);
      }
      if (Array.isArray(parsed.items)) {
        setItems(parsed.items.filter((it) => it && typeof it.bhajanId === 'string'));
      }
    } catch {
      // Ignore malformed draft
    }
  }, []);

  // Persist draft safely in localStorage
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const lightItems = items.map((it) => ({
        ...it,
        ...(it.customImageDataUrl && it.customImageDataUrl.length > 80_000
          ? { customImageDataUrl: undefined }
          : {}),
      }));
      const draft: SavedSlidesDraft = {
        title: deckTitle,
        themeId,
        preferredScript,
        dualScript,
        showMeaning,
        aspectRatio,
        items: lightItems,
      };
      window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
    } catch {
      // Ignore quota errors
    }
  }, [aspectRatio, deckTitle, dualScript, items, preferredScript, showMeaning, themeId]);

  // Sync <dialog> open/close state
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      setStatusNotice(null);
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Pre-add initialBhajanId when opened from /bhajans -> "Slides"
  useEffect(() => {
    if (!open || !initialBhajanId) return;
    if (consumedInitialIdRef.current === initialBhajanId) return;
    consumedInitialIdRef.current = initialBhajanId;
    const entry = entryMap.get(initialBhajanId);
    setItems((prev) => {
      if (prev.some((p) => p.bhajanId === (entry?.id || initialBhajanId))) {
        return prev;
      }
      return [
        ...prev,
        {
          bhajanId: entry?.id || initialBhajanId,
          slotId: `ms_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          titleFallback: entry?.title || initialBhajanId,
          deity: entry?.deity,
          ragaName: entry?.ragaName,
          beat: entry?.beat,
          tempo: entry?.tempo,
          sketchId: 'auto',
        },
      ];
    });
  }, [entryMap, initialBhajanId, open]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) {
      return catalogEntries.slice(0, 8);
    }
    return searchBhajanIndexEntries(catalogEntries, q, {
      limit: 8,
      ragaLimit: 0,
      closeLimit: 4,
    }).results.map((m) => m.entry);
  }, [catalogEntries, searchQuery]);

  const handleAddBhajan = useCallback(
    (entry: BhajanIndexEntry) => {
      void ensureDetail(entry.id);
      setItems((prev) => [
        ...prev,
        {
          bhajanId: entry.id,
          slotId: `ms_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          titleFallback: entry.title,
          deity: entry.deity,
          ragaName: entry.ragaName,
          beat: entry.beat,
          tempo: entry.tempo,
          sketchId: 'auto',
        },
      ]);
      setStatusNotice(null);
    },
    [ensureDetail],
  );

  const updateSlideAt = useCallback((idx: number, patch: Partial<SetlistItem>) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  }, []);

  const handleRemoveAt = useCallback((idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  }, []);

  const handleMoveAt = useCallback((fromIdx: number, toIdx: number) => {
    setItems((prev) => reorderSetlistItems(prev, fromIdx, toIdx));
  }, []);

  const handleAutoDevotionalOrder = useCallback(() => {
    setItems((prev) => {
      const withKeys = prev.map((item, idx) => ({
        key: item.slotId || `ms_${idx}`,
        item,
      }));
      const slots: CenterSessionSlot[] = withKeys.map(({ key, item }) => {
        const entry = entryMap.get(item.bhajanId);
        return {
          slotId: key,
          bhajanId: item.bhajanId,
          bhajanTitle: entry?.title || item.titleFallback || item.bhajanId,
          deity: item.deity ?? entry?.deity,
          ragaName: item.ragaName ?? entry?.ragaName,
          beat: item.beat ?? entry?.beat,
          tempo: item.tempo ?? entry?.tempo,
          singerUid: null,
          singerLabel: item.singerLabel?.trim() || '',
          voice: item.voice ?? 'gents',
          pitchRaw: item.customPitch,
          slotStatus: 'selected',
          source: 'coordinator_manual',
          claimedAt: '2026-01-01T00:00:00Z',
        };
      });
      const orderedIds = suggestDevotionalOrder({
        slots,
        finalizedOrder: withKeys.map((w) => w.key),
      });
      const byKey = new Map(withKeys.map((w) => [w.key, w.item]));
      return orderedIds
        .map((id) => byKey.get(id))
        .filter((x): x is SetlistItem => Boolean(x));
    });
    setStatusNotice({
      kind: 'info',
      text: 'Reordered slides into devotional flow (Ganesha opening, Sarva Dharma, slow-to-fast, closing).',
    });
  }, [entryMap]);

  const config: MakeSlidesDeckConfig = useMemo(
    () => ({
      title: deckTitle,
      themeId,
      preferredScript,
      dualScript,
      showMeaning,
      aspectRatio,
    }),
    [aspectRatio, deckTitle, dualScript, preferredScript, showMeaning, themeId],
  );

  const preloadDeckDetails = useCallback(async (): Promise<MakeSlidesExportItem[]> => {
    const resolved = await Promise.all(
      items.map(async (item) => {
        const cached = bhajanCache[item.bhajanId] ?? null;
        const bhajan = cached || (await ensureDetail(item.bhajanId));
        return {
          item,
          bhajan,
          entry: entryMap.get(item.bhajanId) ?? null,
        };
      }),
    );
    return resolved;
  }, [bhajanCache, ensureDetail, entryMap, items]);

  const handleLaunch = async () => {
    if (items.length === 0) return;
    setLaunchingSlides(true);
    setStatusNotice(null);
    try {
      await preloadDeckDetails();
      onLaunchSlideshow(deckTitle.trim() || 'Sai Bhajan Session Slides', items, {
        themeId,
        dualScript,
        aspectRatio,
        showMeaning,
        preferredScript,
      });
    } finally {
      setLaunchingSlides(false);
    }
  };

  const handleExportPptx = async () => {
    if (items.length === 0) return;
    setExportingPptx(true);
    setStatusNotice(null);
    try {
      const resolved = await preloadDeckDetails();
      const fileName = await exportDeckToPptx(config, resolved, resolvedSketches);
      setStatusNotice({
        kind: 'pptx',
        text: fileName,
      });
    } catch (err) {
      setStatusNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to export .pptx slides right now.',
      });
    } finally {
      setExportingPptx(false);
    }
  };

  const handlePrintLineup = async () => {
    if (items.length === 0) return;
    const resolved = await preloadDeckDetails();
    const html = buildPrintableLineupHtml(config, resolved);
    const win = window.open('', '_blank', 'noopener,noreferrer');
    if (!win) {
      setStatusNotice({
        kind: 'error',
        text: 'Pop-up blocked — allow pop-ups to print the lineup sheet.',
      });
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => {
      try {
        win.print();
      } catch {
        // ignore
      }
    }, 250);
  };

  const handleCopyJson = async () => {
    if (items.length === 0) return;
    const resolved = items.map((item) => ({
      item,
      bhajan: bhajanCache[item.bhajanId] ?? null,
      entry: entryMap.get(item.bhajanId) ?? null,
    }));
    const json = buildMakeSlidesDeckJson(config, resolved);
    try {
      await navigator.clipboard.writeText(json);
      setStatusNotice({
        kind: 'info',
        text: 'Copied Deck JSON to clipboard.',
      });
    } catch {
      setStatusNotice({
        kind: 'error',
        text: 'Could not access clipboard.',
      });
    }
  };

  const activeTheme = useMemo(
    () => DEVOTIONAL_THEMES.find((t) => t.id === themeId) ?? DEVOTIONAL_THEMES[0],
    [themeId],
  );

  return (
    <dialog
      ref={dialogRef}
      id="make-slides-dialog"
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="make-slides-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      style={{ width: 'min(920px, 96vw)', maxHeight: '92vh' }}
    >
      <div className="dialog-inner" style={{ display: 'grid', gap: '0.9rem' }}>
        <div className="dialog-header">
          <div>
            <h2 id="make-slides-title">Make Bhajan Slides</h2>
            <span className="field-hint">
              No login needed · Pick bhajans, assign singers &amp; keys, customize theme &amp; pictures,
              then present live or export to PowerPoint / Google Slides / Canva.
            </span>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={onClose}
            aria-label="Close Make Slides"
          >
            ✕ Close
          </button>
        </div>

        {/* Deck Settings */}
        <section className="control-box" style={{ display: 'grid', gap: '0.75rem' }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(200px, 1.4fr) repeat(auto-fit, minmax(155px, 1fr))',
              gap: '0.6rem',
            }}
          >
            <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.82rem' }}>
              <span>Deck Title</span>
              <input
                type="text"
                className="text-input"
                value={deckTitle}
                onChange={(e) => setDeckTitle(e.target.value)}
                placeholder="Sunday Bhajan Slides"
              />
            </label>

            <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.82rem' }}>
              <span>Lyrics Script</span>
              <select
                className="select-control"
                value={preferredScript}
                onChange={(e) =>
                  setPreferredScript(e.target.value as PreferredScriptPreference)
                }
              >
                {SCRIPT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.82rem' }}>
              <span>Aspect Ratio</span>
              <select
                className="select-control"
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value as '16:9' | '6:4')}
              >
                <option value="16:9">16:9 Widescreen</option>
                <option value="6:4">6:4 Projector</option>
              </select>
            </label>
          </div>

          <div style={{ display: 'grid', gap: '0.35rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.4rem' }}>
              <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                Slide Theme: {activeTheme?.name}
              </span>
              <div style={{ display: 'flex', gap: '0.85rem', flexWrap: 'wrap', fontSize: '0.84rem' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={dualScript}
                    onChange={(e) => setDualScript(e.target.checked)}
                  />
                  <span>Dual Script</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={showMeaning}
                    onChange={(e) => setShowMeaning(e.target.checked)}
                  />
                  <span>Show Meaning</span>
                </label>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }} role="group" aria-label="Slide theme">
              {DEVOTIONAL_THEMES.map((t) => {
                const selected = t.id === themeId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setThemeId(t.id)}
                    aria-pressed={selected}
                    title={`${t.name} (${t.scheme})`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.35rem',
                      padding: '0.28rem 0.6rem',
                      borderRadius: '999px',
                      border: `2px solid ${selected ? 'var(--accent)' : 'var(--border)'}`,
                      background: t.bg,
                      color: t.text,
                      fontSize: '0.76rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: '50%',
                        background: t.accent,
                        display: 'inline-block',
                      }}
                    />
                    {t.shortName}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Search & Add Bhajans */}
        <section className="control-box" style={{ display: 'grid', gap: '0.55rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
            <strong style={{ fontSize: '0.9rem' }}>1. Search &amp; Add Bhajans</strong>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              {items.length >= 2 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleAutoDevotionalOrder}
                >
                  ✨ Auto Devotional Order
                </button>
              )}
              {items.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setItems([]);
                    setStatusNotice(null);
                  }}
                >
                  Clear ({items.length})
                </button>
              )}
            </div>
          </div>

          <input
            type="search"
            className="text-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search bhajans by title, deity, raga, or phonetic lyrics…"
            aria-label="Search bhajans to add to slide deck"
          />

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(235px, 1fr))',
              gap: '0.45rem',
              maxHeight: '165px',
              overflowY: 'auto',
            }}
          >
            {searchResults.map((entry) => {
              const pitchHint =
                formatDualPitchLabel(entry.gentsPitchRaw || entry.ladiesPitchRaw) || '';
              const meta = [entry.deity, entry.ragaName, pitchHint].filter(Boolean).join(' · ');
              return (
                <div
                  key={entry.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.45rem',
                    padding: '0.4rem 0.55rem',
                    borderRadius: '10px',
                    border: '1px solid var(--border)',
                    background: 'var(--bg)',
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontWeight: 600,
                        fontSize: '0.82rem',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {entry.title}
                    </div>
                    <div
                      className="field-hint"
                      style={{
                        margin: 0,
                        fontSize: '0.72rem',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {meta || 'Sathya Sai Bhajan'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => handleAddBhajan(entry)}
                  >
                    + Add
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* Slide Lineup */}
        <section className="control-box" style={{ display: 'grid', gap: '0.6rem' }}>
          <strong style={{ fontSize: '0.9rem' }}>
            2. Slide Lineup ({items.length}) — Assign Singer, Key &amp; Slide Picture
          </strong>
          {items.length === 0 ? (
            <p className="field-hint" style={{ margin: 0 }}>
              Add bhajans above to start building your deck.
            </p>
          ) : (
            <div style={{ display: 'grid', gap: '0.55rem', maxHeight: '270px', overflowY: 'auto' }}>
              {items.map((item, idx) => {
                const entry = entryMap.get(item.bhajanId);
                const detail = bhajanCache[item.bhajanId];
                const title = detail?.title || entry?.title || item.titleFallback || item.bhajanId;
                const datalistId = `make-slides-keys-${idx}`;
                const gentsPitch = detail?.gentsPitch?.raw || entry?.gentsPitchRaw || '';
                const ladiesPitch = detail?.ladiesPitch?.raw || entry?.ladiesPitchRaw || '';

                return (
                  <div
                    key={item.slotId || `${item.bhajanId}-${idx}`}
                    style={{
                      display: 'grid',
                      gap: '0.45rem',
                      padding: '0.6rem 0.7rem',
                      borderRadius: '10px',
                      border: '1px solid var(--border)',
                      background: 'var(--bg)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '0.5rem',
                        flexWrap: 'wrap',
                      }}
                    >
                      <strong style={{ fontSize: '0.9rem' }}>
                        {idx + 1}. {title}
                      </strong>
                      <div style={{ display: 'flex', gap: '0.3rem' }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={idx === 0}
                          onClick={() => handleMoveAt(idx, idx - 1)}
                          aria-label={`Move ${title} up`}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={idx === items.length - 1}
                          onClick={() => handleMoveAt(idx, idx + 1)}
                          aria-label={`Move ${title} down`}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleRemoveAt(idx)}
                          aria-label={`Remove ${title}`}
                        >
                          ✕
                        </button>
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
                        gap: '0.45rem',
                        alignItems: 'center',
                      }}
                    >
                      <input
                        type="text"
                        className="text-input"
                        value={item.singerLabel || ''}
                        onChange={(e) => updateSlideAt(idx, { singerLabel: e.target.value })}
                        placeholder="Singer name (optional)"
                        aria-label={`Singer name for ${title}`}
                      />

                      <div>
                        <input
                          type="text"
                          list={datalistId}
                          className="text-input"
                          value={item.customPitch || ''}
                          onChange={(e) => updateSlideAt(idx, { customPitch: e.target.value })}
                          placeholder="Key / Pitch (e.g. D# / 2.5 Pancham)"
                          aria-label={`Key or pitch for ${title}`}
                        />
                        <datalist id={datalistId}>
                          {gentsPitch && (
                            <option value={`Gents: ${formatDualPitchLabel(gentsPitch) || gentsPitch}`} />
                          )}
                          {ladiesPitch && (
                            <option value={`Ladies: ${formatDualPitchLabel(ladiesPitch) || ladiesPitch}`} />
                          )}
                          {CHROMATIC_PITCHES.map((p) => (
                            <option
                              key={p.semitoneFromC}
                              value={`${p.pancham} / ${p.western}`}
                            />
                          ))}
                        </datalist>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <select
                          className="select-control"
                          aria-label={`Picture for ${title}`}
                          value={
                            item.customImageDataUrl
                              ? 'custom'
                              : item.sketchId || 'auto'
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val === 'custom') return;
                            updateSlideAt(idx, {
                              sketchId: val,
                              customImageDataUrl: null,
                            });
                          }}
                          style={{ flex: 1 }}
                        >
                          <option value="auto">Picture: Auto Sketch</option>
                          <option value="none">No Picture</option>
                          {item.customImageDataUrl && (
                            <option value="custom">Uploaded Photo</option>
                          )}
                          {resolvedSketches.map((sk) => (
                            <option key={sk.id} value={sk.id}>
                              {sk.label}
                            </option>
                          ))}
                        </select>

                        <label
                          className="btn btn-sm"
                          style={{ cursor: 'pointer', whiteSpace: 'nowrap' }}
                          title="Upload custom image for this slide"
                        >
                          🖼 Photo
                          <input
                            type="file"
                            accept="image/*"
                            hidden
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (!file) return;
                              void resizeImageFileToDataUrl(file).then((dataUrl) => {
                                if (dataUrl) {
                                  updateSlideAt(idx, {
                                    customImageDataUrl: dataUrl,
                                    sketchId: null,
                                  });
                                }
                              });
                            }}
                          />
                        </label>

                        {item.customImageDataUrl && (
                          <>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={item.customImageDataUrl}
                              alt=""
                              style={{
                                width: 28,
                                height: 28,
                                objectFit: 'cover',
                                borderRadius: '6px',
                                border: '1px solid var(--border)',
                              }}
                            />
                            <button
                              type="button"
                              className="btn btn-sm"
                              title="Clear uploaded photo"
                              onClick={() =>
                                updateSlideAt(idx, { customImageDataUrl: null, sketchId: 'auto' })
                              }
                            >
                              ✕
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Export / Feedback Banner */}
        {statusNotice && (
          <div
            className="control-box"
            role="status"
            style={{
              borderColor:
                statusNotice.kind === 'error' ? 'var(--danger)' : 'var(--accent)',
              fontSize: '0.86rem',
            }}
          >
            {statusNotice.kind === 'pptx' ? (
              <div>
                <strong>Downloaded {statusNotice.text}!</strong>{' '}
                Open in{' '}
                <a
                  href="https://slides.new"
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: 'var(--accent)', fontWeight: 600 }}
                >
                  Google Slides
                </a>{' '}
                (<code>File → Import slides</code>) or drag into{' '}
                <a
                  href="https://www.canva.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: 'var(--accent)', fontWeight: 600 }}
                >
                  Canva
                </a>{' '}
                to customize further.
              </div>
            ) : (
              <span>{statusNotice.text}</span>
            )}
          </div>
        )}

        {/* Footer Actions */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.5rem',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={items.length === 0 || launchingSlides}
              onClick={() => void handleLaunch()}
            >
              {launchingSlides ? 'Preparing…' : '▶ Launch Slideshow'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={items.length === 0 || exportingPptx}
              onClick={() => void handleExportPptx()}
            >
              {exportingPptx ? 'Exporting .pptx…' : '⬇ Export .pptx'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={items.length === 0}
              onClick={() => void handlePrintLineup()}
            >
              🖨 Print Lineup
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={items.length === 0}
              onClick={() => void handleCopyJson()}
            >
              Copy JSON
            </button>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}
