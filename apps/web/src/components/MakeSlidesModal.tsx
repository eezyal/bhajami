'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BUILTIN_DEVOTIONAL_SKETCHES,
  CHROMATIC_PITCHES,
  DEFAULT_LIGHT_THEME_ID,
  DEITY_MEDALLION_ASSETS,
  DEVOTIONAL_THEMES,
  formatDualPitchLabel,
  getSlideTemplateById,
  reorderSetlistItems,
  searchBhajanIndexEntries,
  SLIDE_TEMPLATES,
  suggestDevotionalOrder,
  type Bhajan,
  type BhajanIndexEntry,
  type CenterSessionSlot,
  type DevotionalSketchAsset,
  type DevotionalThemeId,
  type PreferredScriptPreference,
  type ProjectorAspectRatio,
  type SetlistItem,
  type SlideTemplateDefinition,
} from '@bhajami/shared';
import {
  buildMakeSlidesDeckJson,
  buildPrintableLineupHtml,
  canCreateSlideshow,
  createEmptySlideDeck,
  exportDeckToPptx,
  getSlideshowLimit,
  type MakeSlidesDeckConfig,
  type MakeSlidesExportItem,
  type SavedSlideDeck,
} from '@/lib/slides-export';
import type { SessionUser } from './AuthDialog';

interface MakeSlidesModalProps {
  open: boolean;
  onClose: () => void;
  user: SessionUser | null;
  onRequestAuth?: () => void;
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
      templateId?: string | null;
      dualScript: boolean;
      aspectRatio: ProjectorAspectRatio;
      showMeaning: boolean;
      preferredScript: PreferredScriptPreference;
    },
  ) => void;
}

const LEGACY_DRAFT_STORAGE_KEY = 'bhajami_make_slides_draft_v1';
const GUEST_DECKS_STORAGE_KEY = 'bhajami_make_slides_decks_guest_v2';

function resolveDecksStorageKey(user: SessionUser | null): string {
  if (user && user.provider !== 'guest' && user.uid) {
    return `bhajami_make_slides_decks_uid_${user.uid}_v2`;
  }
  return GUEST_DECKS_STORAGE_KEY;
}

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

interface LegacySavedSlidesDraft {
  title?: string;
  themeId?: DevotionalThemeId;
  preferredScript?: PreferredScriptPreference;
  dualScript?: boolean;
  showMeaning?: boolean;
  aspectRatio?: '16:9' | '6:4';
  items?: SetlistItem[];
}

function sanitizeStoredDecks(
  rawDecks: unknown,
  fallbackDefaults: Partial<MakeSlidesDeckConfig>,
): SavedSlideDeck[] {
  if (!Array.isArray(rawDecks)) return [];
  const validThemeIds = new Set(DEVOTIONAL_THEMES.map((t) => t.id));
  const out: SavedSlideDeck[] = [];
  for (let i = 0; i < rawDecks.length; i++) {
    const d = rawDecks[i] as Partial<SavedSlideDeck> | null;
    if (!d || typeof d !== 'object') continue;
    const themeId =
      typeof d.themeId === 'string' && validThemeIds.has(d.themeId as DevotionalThemeId)
        ? (d.themeId as DevotionalThemeId)
        : (fallbackDefaults.themeId ?? DEFAULT_LIGHT_THEME_ID);
    out.push({
      id: typeof d.id === 'string' && d.id ? d.id : `deck_restored_${i}`,
      title: typeof d.title === 'string' && d.title.trim() ? d.title : `Sai Bhajan Slides ${i + 1}`,
      themeId,
      templateId: typeof d.templateId === 'string' && getSlideTemplateById(d.templateId) ? d.templateId : null,
      preferredScript:
        typeof d.preferredScript === 'string' && d.preferredScript
          ? d.preferredScript
          : (fallbackDefaults.preferredScript ?? 'roman'),
      dualScript: Boolean(d.dualScript),
      showMeaning: Boolean(d.showMeaning),
      aspectRatio: d.aspectRatio === '6:4' ? '6:4' : '16:9',
      items: Array.isArray(d.items)
        ? d.items.filter((it) => it && typeof it.bhajanId === 'string')
        : [],
      updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : new Date().toISOString(),
    });
  }
  return out;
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
  user,
  onRequestAuth,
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
  const loadedStorageKeyRef = useRef<string | null>(null);

  const isSignedIn = Boolean(user && user.provider !== 'guest' && user.uid);
  const maxDecks = getSlideshowLimit(isSignedIn);
  const storageKey = resolveDecksStorageKey(user);

  const [decks, setDecks] = useState<SavedSlideDeck[]>(() => [
    createEmptySlideDeck(1, { themeId: defaultThemeId, preferredScript: defaultScript }),
  ]);
  const [activeDeckId, setActiveDeckId] = useState<string>(() => decks[0].id);

  const activeDeck = useMemo(
    () => decks.find((d) => d.id === activeDeckId) ?? decks[0],
    [activeDeckId, decks],
  );

  const updateActiveDeck = useCallback(
    (updater: (prev: SavedSlideDeck) => SavedSlideDeck) => {
      setDecks((prev) => {
        const targetId = prev.some((d) => d.id === activeDeckId)
          ? activeDeckId
          : prev[0]?.id;
        return prev.map((d) =>
          d.id === targetId
            ? { ...updater(d), updatedAt: new Date().toISOString() }
            : d,
        );
      });
    },
    [activeDeckId],
  );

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

  // Load saved decks for current user/guest storage key (migrating legacy draft v1)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    loadedStorageKeyRef.current = null;
    try {
      const defaults = { themeId: defaultThemeId, preferredScript: defaultScript };
      const raw = window.localStorage.getItem(storageKey);
      let loaded: SavedSlideDeck[] = [];
      if (raw) {
        loaded = sanitizeStoredDecks(JSON.parse(raw), defaults).slice(0, maxDecks);
      } else {
        const legacyRaw = window.localStorage.getItem(LEGACY_DRAFT_STORAGE_KEY);
        if (legacyRaw) {
          const parsed = JSON.parse(legacyRaw) as LegacySavedSlidesDraft;
          const base = createEmptySlideDeck(1, {
            title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title : 'Sai Bhajan Session Slides',
            themeId: parsed.themeId ?? defaultThemeId,
            preferredScript: parsed.preferredScript ?? defaultScript,
            dualScript: Boolean(parsed.dualScript),
            showMeaning: Boolean(parsed.showMeaning),
            aspectRatio: parsed.aspectRatio === '6:4' ? '6:4' : '16:9',
          });
          base.items = Array.isArray(parsed.items)
            ? parsed.items.filter((it) => it && typeof it.bhajanId === 'string')
            : [];
          loaded = [base];
        }
      }

      if (loaded.length === 0) {
        loaded = [createEmptySlideDeck(1, defaults)];
      }
      setDecks(loaded);
      setActiveDeckId(loaded[0].id);
    } catch {
      const fresh = createEmptySlideDeck(1, {
        themeId: defaultThemeId,
        preferredScript: defaultScript,
      });
      setDecks([fresh]);
      setActiveDeckId(fresh.id);
    } finally {
      loadedStorageKeyRef.current = storageKey;
    }
  }, [defaultScript, defaultThemeId, maxDecks, storageKey]);

  // Persist decks safely in localStorage whenever edited
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (loadedStorageKeyRef.current !== storageKey) return;
    try {
      const compactDecks = decks.slice(0, maxDecks).map((deck) => ({
        ...deck,
        items: deck.items.map((it) => ({
          ...it,
          ...(it.customImageDataUrl && it.customImageDataUrl.length > 80_000
            ? { customImageDataUrl: undefined }
            : {}),
        })),
      }));
      window.localStorage.setItem(storageKey, JSON.stringify(compactDecks));
    } catch {
      // Ignore quota errors
    }
  }, [decks, maxDecks, storageKey]);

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
    updateActiveDeck((deck) => {
      const targetId = entry?.id || initialBhajanId;
      if (deck.items.some((p) => p.bhajanId === targetId)) return deck;
      return {
        ...deck,
        items: [
          ...deck.items,
          {
            bhajanId: targetId,
            slotId: `ms_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            titleFallback: entry?.title || initialBhajanId,
            deity: entry?.deity,
            ragaName: entry?.ragaName,
            beat: entry?.beat,
            tempo: entry?.tempo,
            sketchId: 'auto',
          },
        ],
      };
    });
  }, [entryMap, initialBhajanId, open, updateActiveDeck]);

  const handleCreateNewDeck = () => {
    if (!canCreateSlideshow(decks.length, isSignedIn)) {
      setStatusNotice({
        kind: 'error',
        text: isSignedIn
          ? `Signed-in limit reached (${maxDecks}/${maxDecks}). Delete a saved slideshow first.`
          : `Guest limit reached (${maxDecks}/${maxDecks}). Sign in to create up to 5 slideshows.`,
      });
      return;
    }
    const created = createEmptySlideDeck(decks.length + 1, {
      themeId: defaultThemeId,
      preferredScript: defaultScript,
    });
    setDecks((prev) => [...prev, created]);
    setActiveDeckId(created.id);
    setStatusNotice(null);
  };

  const handleDeleteDeck = (deckId: string) => {
    if (decks.length <= 1) {
      const reset = createEmptySlideDeck(1, {
        themeId: defaultThemeId,
        preferredScript: defaultScript,
      });
      setDecks([reset]);
      setActiveDeckId(reset.id);
      setStatusNotice(null);
      return;
    }
    setDecks((prev) => {
      const next = prev.filter((d) => d.id !== deckId);
      if (activeDeckId === deckId && next[0]) {
        setActiveDeckId(next[0].id);
      }
      return next;
    });
    setStatusNotice(null);
  };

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
      updateActiveDeck((deck) => ({
        ...deck,
        items: [
          ...deck.items,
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
        ],
      }));
      setStatusNotice(null);
    },
    [ensureDetail, updateActiveDeck],
  );

  const updateSlideAt = useCallback(
    (idx: number, patch: Partial<SetlistItem>) => {
      updateActiveDeck((deck) => ({
        ...deck,
        items: deck.items.map((it, i) => (i === idx ? { ...it, ...patch } : it)),
      }));
    },
    [updateActiveDeck],
  );

  const handleRemoveAt = useCallback(
    (idx: number) => {
      updateActiveDeck((deck) => ({
        ...deck,
        items: deck.items.filter((_, i) => i !== idx),
      }));
    },
    [updateActiveDeck],
  );

  const handleMoveAt = useCallback(
    (fromIdx: number, toIdx: number) => {
      updateActiveDeck((deck) => ({
        ...deck,
        items: reorderSetlistItems(deck.items, fromIdx, toIdx),
      }));
    },
    [updateActiveDeck],
  );

  const handleAutoDevotionalOrder = useCallback(() => {
    updateActiveDeck((deck) => {
      const withKeys = deck.items.map((item, idx) => ({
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
      return {
        ...deck,
        items: orderedIds
          .map((id) => byKey.get(id))
          .filter((x): x is SetlistItem => Boolean(x)),
      };
    });
    setStatusNotice({
      kind: 'info',
      text: 'Reordered slides into devotional flow (Ganesha opening, Sarva Dharma, slow-to-fast, closing).',
    });
  }, [entryMap, updateActiveDeck]);

  const deckItems = activeDeck?.items ?? [];
  const config: MakeSlidesDeckConfig = useMemo(
    () => ({
      title: activeDeck?.title ?? 'Sai Bhajan Session Slides',
      themeId: activeDeck?.themeId ?? DEFAULT_LIGHT_THEME_ID,
      templateId: activeDeck?.templateId ?? null,
      preferredScript: activeDeck?.preferredScript ?? 'roman',
      dualScript: Boolean(activeDeck?.dualScript),
      showMeaning: Boolean(activeDeck?.showMeaning),
      aspectRatio: activeDeck?.aspectRatio ?? '16:9',
    }),
    [activeDeck],
  );
  const [templateCategory, setTemplateCategory] = useState<'All' | SlideTemplateDefinition['category']>('All');
  const [templateGalleryOpen, setTemplateGalleryOpen] = useState(false);
  const activeTemplate = useMemo(() => getSlideTemplateById(config.templateId), [config.templateId]);
  const visibleTemplates = useMemo(
    () =>
      templateCategory === 'All'
        ? SLIDE_TEMPLATES
        : SLIDE_TEMPLATES.filter((t) => t.category === templateCategory),
    [templateCategory],
  );

  const preloadDeckDetails = useCallback(async (): Promise<MakeSlidesExportItem[]> => {
    const resolved = await Promise.all(
      deckItems.map(async (item) => {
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
  }, [bhajanCache, deckItems, ensureDetail, entryMap]);

  const handleLaunch = async () => {
    if (deckItems.length === 0) return;
    setLaunchingSlides(true);
    setStatusNotice(null);
    try {
      await preloadDeckDetails();
      onLaunchSlideshow(config.title.trim() || 'Sai Bhajan Session Slides', deckItems, {
        themeId: config.themeId,
        templateId: config.templateId ?? null,
        dualScript: config.dualScript,
        aspectRatio: config.aspectRatio,
        showMeaning: config.showMeaning,
        preferredScript: config.preferredScript,
      });
    } finally {
      setLaunchingSlides(false);
    }
  };

  const handleExportPptx = async () => {
    if (deckItems.length === 0) return;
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
    if (deckItems.length === 0) return;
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
    if (deckItems.length === 0) return;
    const resolved = deckItems.map((item) => ({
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
    () => DEVOTIONAL_THEMES.find((t) => t.id === config.themeId) ?? DEVOTIONAL_THEMES[0],
    [config.themeId],
  );

  const canCreateMore = canCreateSlideshow(decks.length, isSignedIn);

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
      style={{ width: 'min(940px, 96vw)', maxHeight: '92vh' }}
    >
      <div className="dialog-inner" style={{ display: 'grid', gap: '0.85rem' }}>
        <div className="dialog-header">
          <div>
            <h2 id="make-slides-title">Make Bhajan Slides</h2>
            <span className="field-hint">
              Slides-only mode (no audio) · {decks.length}/{maxDecks} slideshows saved{' '}
              {isSignedIn ? 'to your account on this device' : '(guest limit 3 · sign in for 5)'}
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

        {/* Saved Slideshows Switcher & Quota Bar */}
        <section
          className="control-box"
          aria-label="Saved slideshows"
          style={{ display: 'grid', gap: '0.45rem' }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '0.45rem',
            }}
          >
            <strong style={{ fontSize: '0.85rem' }}>
              Saved Slideshows ({decks.length}/{maxDecks})
            </strong>
            <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
              {!canCreateMore && !isSignedIn && onRequestAuth && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={onRequestAuth}
                >
                  Sign In for 5 Slots
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={!canCreateMore}
                onClick={handleCreateNewDeck}
                title={
                  canCreateMore
                    ? 'Create another slideshow deck'
                    : isSignedIn
                      ? 'Maximum 5 saved slideshows reached'
                      : 'Guest limit 3 reached — sign in for up to 5'
                }
              >
                + New Slideshow
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
            {decks.map((d) => {
              const isCurrent = d.id === activeDeck?.id;
              return (
                <div
                  key={d.id}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.25rem',
                    padding: '0.22rem 0.45rem',
                    borderRadius: '999px',
                    border: `1.5px solid ${isCurrent ? 'var(--accent)' : 'var(--border)'}`,
                    background: isCurrent ? 'var(--accent)' : 'var(--bg)',
                    color: isCurrent ? '#ffffff' : 'var(--ink)',
                    fontSize: '0.78rem',
                    fontWeight: 600,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveDeckId(d.id);
                      setStatusNotice(null);
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'inherit',
                      font: 'inherit',
                      cursor: 'pointer',
                      padding: '0 0.25rem',
                    }}
                  >
                    {d.title || 'Untitled'} ({d.items.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteDeck(d.id)}
                    aria-label={`Delete slideshow ${d.title}`}
                    title={decks.length > 1 ? 'Delete slideshow' : 'Reset slideshow'}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'inherit',
                      opacity: 0.8,
                      cursor: 'pointer',
                      fontWeight: 700,
                      padding: '0 0.2rem',
                    }}
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* Deck Settings */}
        <section className="control-box" style={{ display: 'grid', gap: '0.7rem' }}>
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
                value={config.title}
                onChange={(e) => {
                  const val = e.target.value;
                  updateActiveDeck((d) => ({ ...d, title: val }));
                }}
                placeholder="Sunday Bhajan Slides"
              />
            </label>

            <label style={{ display: 'grid', gap: '0.25rem', fontSize: '0.82rem' }}>
              <span>Lyrics Script</span>
              <select
                className="select-control"
                value={config.preferredScript}
                onChange={(e) => {
                  const val = e.target.value as PreferredScriptPreference;
                  updateActiveDeck((d) => ({ ...d, preferredScript: val }));
                }}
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
                value={config.aspectRatio}
                onChange={(e) => {
                  const val = e.target.value as '16:9' | '6:4';
                  updateActiveDeck((d) => ({ ...d, aspectRatio: val }));
                }}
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
                    checked={config.dualScript}
                    onChange={(e) => {
                      const val = e.target.checked;
                      updateActiveDeck((d) => ({ ...d, dualScript: val }));
                    }}
                  />
                  <span>Dual Script</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={config.showMeaning}
                    onChange={(e) => {
                      const val = e.target.checked;
                      updateActiveDeck((d) => ({ ...d, showMeaning: val }));
                    }}
                  />
                  <span>Show Meaning</span>
                </label>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }} role="group" aria-label="Slide theme">
              {DEVOTIONAL_THEMES.map((t) => {
                const selected = t.id === config.themeId && !config.templateId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => updateActiveDeck((d) => ({ ...d, themeId: t.id, templateId: null }))}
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

            <div className="make-slides-template-bar">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem' }}>
                <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                  Slide Template ({SLIDE_TEMPLATES.length}):{' '}
                  <span style={{ color: 'var(--accent)' }}>
                    {activeTemplate ? activeTemplate.name : 'Plain Theme Color (None)'}
                  </span>
                </span>
                <div style={{ display: 'flex', gap: '0.35rem' }}>
                  {activeTemplate && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => updateActiveDeck((d) => ({ ...d, templateId: null }))}
                    >
                      Clear Template
                    </button>
                  )}
                  <button
                    type="button"
                    className={`btn btn-sm${templateGalleryOpen ? ' btn-primary' : ''}`}
                    aria-expanded={templateGalleryOpen}
                    onClick={() => setTemplateGalleryOpen((v) => !v)}
                  >
                    {templateGalleryOpen ? 'Hide Templates' : `🎨 Browse ${SLIDE_TEMPLATES.length} Templates`}
                  </button>
                </div>
              </div>

              {templateGalleryOpen && (
                <div className="make-slides-template-gallery-wrap">
                  <div className="make-slides-template-cats" role="group" aria-label="Filter slide templates">
                    {(['All', 'Classic', 'Sanctuary', 'Festival', 'Dark Mandir', 'Dual-Script', 'Minimal'] as const).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        className={`btn btn-sm${templateCategory === cat ? ' btn-primary' : ''}`}
                        onClick={() => setTemplateCategory(cat)}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                  <div className="make-slides-template-grid">
                    {visibleTemplates.map((tpl) => {
                      const isPicked = config.templateId === tpl.id;
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          className={`make-slides-template-card${isPicked ? ' is-selected' : ''}`}
                          aria-pressed={isPicked}
                          onClick={() =>
                            updateActiveDeck((d) => ({
                              ...d,
                              templateId: tpl.id,
                              themeId: tpl.themeId,
                            }))
                          }
                          title={tpl.name}
                        >
                          <span
                            className="make-slides-template-thumb"
                            style={{ backgroundImage: `url("${tpl.backgroundUrl}")` }}
                          >
                            <span
                              className="make-slides-template-swatch"
                              style={{ background: tpl.accentHex }}
                            />
                            <span className="make-slides-template-arch">{tpl.category}</span>
                          </span>
                          <span className="make-slides-template-name">{tpl.shortName}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Search & Add Bhajans (strictly fixed height so typing never resizes dialog) */}
        <section className="control-box" style={{ display: 'grid', gap: '0.55rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
            <strong style={{ fontSize: '0.9rem' }}>1. Search &amp; Add Bhajans</strong>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              {deckItems.length >= 2 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleAutoDevotionalOrder}
                >
                  ✨ Auto Devotional Order
                </button>
              )}
              {deckItems.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    updateActiveDeck((d) => ({ ...d, items: [] }));
                    setStatusNotice(null);
                  }}
                >
                  Clear ({deckItems.length})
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
              height: '188px',
              minHeight: '188px',
              maxHeight: '188px',
              overflowY: 'auto',
              alignContent: 'start',
              boxSizing: 'border-box',
              paddingRight: '2px',
            }}
          >
            {searchResults.length === 0 ? (
              <div
                className="field-hint"
                style={{
                  gridColumn: '1 / -1',
                  height: '164px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: 0,
                }}
              >
                No bhajans match &ldquo;{searchQuery.trim()}&rdquo;.
              </div>
            ) : (
              searchResults.map((entry) => {
                const pitchHint =
                  formatDualPitchLabel(entry.gentsPitchRaw || entry.ladiesPitchRaw) || '';
                const meta = [entry.beat, pitchHint].filter(Boolean).join(' · ');
                return (
                  <div
                    key={entry.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '0.45rem',
                      padding: '0.4rem 0.55rem',
                      minHeight: '48px',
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
              })
            )}
          </div>
        </section>

        {/* Slide Lineup */}
        <section className="control-box" style={{ display: 'grid', gap: '0.6rem' }}>
          <strong style={{ fontSize: '0.9rem' }}>
            2. Slide Lineup ({deckItems.length}) — Assign Singer, Key &amp; Slide Picture
          </strong>
          <div
            style={{
              display: 'grid',
              gap: '0.55rem',
              minHeight: '140px',
              maxHeight: '250px',
              overflowY: 'auto',
              alignContent: 'start',
            }}
          >
            {deckItems.length === 0 ? (
              <p className="field-hint" style={{ margin: '0.6rem 0' }}>
                Add bhajans above to start building your deck.
              </p>
            ) : (
              deckItems.map((item, idx) => {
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
                          disabled={idx === deckItems.length - 1}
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
                          <option value="auto-deity">Medallion: Auto by Deity</option>
                          <option value="none">No Picture</option>
                          {item.customImageDataUrl && (
                            <option value="custom">Uploaded Photo</option>
                          )}
                          <optgroup label="Deity & Sacred Medallions">
                            {DEITY_MEDALLION_ASSETS.map((med) => (
                              <option key={med.id} value={med.id}>
                                {med.label}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="Swami Sketches">
                            {resolvedSketches.map((sk) => (
                              <option key={sk.id} value={sk.id}>
                                {sk.label}
                              </option>
                            ))}
                          </optgroup>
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
              })
            )}
          </div>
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
              disabled={deckItems.length === 0 || launchingSlides}
              onClick={() => void handleLaunch()}
            >
              {launchingSlides ? 'Preparing…' : '▶ Launch Slideshow'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={deckItems.length === 0 || exportingPptx}
              onClick={() => void handleExportPptx()}
            >
              {exportingPptx ? 'Exporting .pptx…' : '⬇ Export .pptx'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={deckItems.length === 0}
              onClick={() => void handlePrintLineup()}
            >
              🖨 Print Lineup
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={deckItems.length === 0}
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
