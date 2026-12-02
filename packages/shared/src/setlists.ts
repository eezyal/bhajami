import type { Bhajan, BhajanIndexEntry, LyricsSet } from './types';
import type { PreferredScriptPreference, UserPitchVoicePreference } from './user-prefs';

export const MAX_SETLIST_ITEMS = 200;
export const SLIDESHOW_BROADCAST_CHANNEL = 'bhajami_slideshow_v1';

export interface SetlistItem {
  bhajanId: string;
  titleFallback?: string;
  preferredScript?: PreferredScriptPreference;
  voice?: 'gents' | 'ladies';
  customPitch?: string;
  singerLabel?: string;
  notes?: string;
}

export interface UserSetlist {
  id: string;
  ownerUid?: string;
  title: string;
  description?: string | null;
  bhajanIds: string[];
  items: SetlistItem[];
  script?: PreferredScriptPreference;
  occasion?: string | null;
  isArchived?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SlideshowSlide {
  bhajanId: string;
  title: string;
  deity?: string;
  ragaName?: string;
  beat?: string;
  tempo?: string;
  gentsPitchRaw?: string;
  ladiesPitchRaw?: string;
  customPitch?: string;
  singerLabel?: string;
  notes?: string;
  lyricsSets: LyricsSet[];
  meaning?: string;
  loaded: boolean;
}

export interface SlideshowBroadcastPayload {
  type: 'STATE' | 'CLOSED';
  deckTitle: string;
  slideIndex: number;
  totalSlides: number;
  slide: SlideshowSlide | null;
  nextTitle: string | null;
  activeScriptIdx: number;
  dualScript: boolean;
  secondScriptIdx: number | null;
  showMeaning: boolean;
  fontSizePx: number;
  blackout: boolean;
  isPlaying: boolean;
  preferredPitchVoice: UserPitchVoicePreference;
  themeId?: string;
  sketchId?: string;
}

export type SlideshowBroadcastMessage =
  | SlideshowBroadcastPayload
  | { type: 'REQUEST_STATE' };

function utcNowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Generates a compact, URL- and Firestore-doc-ID-safe identifier (`<= 80` chars). */
export function generateSetlistId(title: string): string {
  const slug = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36).slice(-5);
  return `${slug || 'setlist'}_${ts}${rand}`.slice(0, 80);
}

/** Sanitizes a single setlist item into canonical shape. */
export function sanitizeSetlistItem(raw: unknown): SetlistItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const bhajanId = typeof src.bhajanId === 'string' ? src.bhajanId.trim() : '';
  if (!bhajanId) return null;

  const out: SetlistItem = { bhajanId: bhajanId.slice(0, 140) };
  if (typeof src.titleFallback === 'string' && src.titleFallback.trim()) {
    out.titleFallback = src.titleFallback.trim().slice(0, 150);
  }
  if (typeof src.preferredScript === 'string' && src.preferredScript.trim()) {
    out.preferredScript = src.preferredScript.trim().toLowerCase() as PreferredScriptPreference;
  }
  if (src.voice === 'gents' || src.voice === 'ladies') {
    out.voice = src.voice;
  }
  if (typeof src.customPitch === 'string' && src.customPitch.trim()) {
    out.customPitch = src.customPitch.trim().slice(0, 80);
  }
  if (typeof src.singerLabel === 'string' && src.singerLabel.trim()) {
    out.singerLabel = src.singerLabel.trim().slice(0, 60);
  }
  if (typeof src.notes === 'string' && src.notes.trim()) {
    out.notes = src.notes.trim().slice(0, 200);
  }
  return out;
}

/** Sanitizes a `UserSetlist` object from Firestore or local cache. */
export function sanitizeUserSetlist(raw: unknown): UserSetlist | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const id = typeof src.id === 'string' ? src.id.trim().slice(0, 120) : '';
  const rawTitle = typeof src.title === 'string' ? src.title.trim() : '';
  if (!id || !rawTitle) return null;

  const rawItems = Array.isArray(src.items) ? src.items : [];
  const items: SetlistItem[] = [];
  const seenIds = new Set<string>();

  for (const rawItem of rawItems) {
    const cleanItem = sanitizeSetlistItem(rawItem);
    if (!cleanItem || seenIds.has(cleanItem.bhajanId)) continue;
    seenIds.add(cleanItem.bhajanId);
    items.push(cleanItem);
    if (items.length >= MAX_SETLIST_ITEMS) break;
  }

  // Reconcile if caller passed legacy `bhajanIds` without matching `items`
  if (items.length === 0 && Array.isArray(src.bhajanIds)) {
    for (const rawBid of src.bhajanIds) {
      if (typeof rawBid !== 'string') continue;
      const cleanBid = rawBid.trim();
      if (!cleanBid || seenIds.has(cleanBid)) continue;
      seenIds.add(cleanBid);
      items.push({ bhajanId: cleanBid });
      if (items.length >= MAX_SETLIST_ITEMS) break;
    }
  }

  const now = utcNowIso();
  const createdAt =
    typeof src.createdAt === 'string' && src.createdAt.trim() ? src.createdAt.trim() : now;
  const updatedAt =
    typeof src.updatedAt === 'string' && src.updatedAt.trim() ? src.updatedAt.trim() : createdAt;

  return {
    id,
    ...(typeof src.ownerUid === 'string' && src.ownerUid.trim()
      ? { ownerUid: src.ownerUid.trim() }
      : {}),
    title: rawTitle.slice(0, 150),
    description:
      typeof src.description === 'string' ? src.description.trim().slice(0, 1000) : null,
    bhajanIds: items.map((item) => item.bhajanId).slice(0, MAX_SETLIST_ITEMS),
    items,
    ...(typeof src.script === 'string' && src.script.trim()
      ? { script: src.script.trim().slice(0, 40) as PreferredScriptPreference }
      : {}),
    occasion:
      typeof src.occasion === 'string' && src.occasion.trim()
        ? src.occasion.trim().slice(0, 120)
        : null,
    isArchived: src.isArchived === true,
    createdAt,
    updatedAt,
  };
}

/**
 * Projects a `UserSetlist` strictly onto the `allowedKeys` and field bounds verified
 * by `firestore.rules` `isValidSetlist(data, userId, setlistId)`.
 */
export function buildRuleCompliantSetlistDoc(params: {
  setlist: UserSetlist;
  ownerUid: string;
}): Record<string, unknown> {
  const clean = sanitizeUserSetlist(params.setlist);
  const now = utcNowIso();
  const items = (clean?.items ?? []).slice(0, MAX_SETLIST_ITEMS);
  const bhajanIds = items.map((item) => item.bhajanId).slice(0, MAX_SETLIST_ITEMS);

  const doc: Record<string, unknown> = {
    id: clean?.id || params.setlist.id.trim().slice(0, 120),
    ownerUid: params.ownerUid.trim(),
    title: (clean?.title || params.setlist.title || 'Untitled Setlist').trim().slice(0, 150),
    bhajanIds,
    items,
    isArchived: clean?.isArchived === true,
    createdAt: clean?.createdAt || now,
    updatedAt: now,
  };

  if (clean?.description !== undefined) {
    doc.description = clean.description ? clean.description.slice(0, 1000) : null;
  }
  if (clean?.script) {
    doc.script = clean.script.slice(0, 40);
  }
  if (clean?.occasion !== undefined) {
    doc.occasion = clean.occasion ? clean.occasion.slice(0, 120) : null;
  }

  return doc;
}

/** Reorders a setlist item immutably from `fromIdx` to `toIdx`. */
export function reorderSetlistItems(
  items: readonly SetlistItem[],
  fromIdx: number,
  toIdx: number,
): SetlistItem[] {
  if (
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= items.length ||
    toIdx >= items.length ||
    fromIdx === toIdx
  ) {
    return [...items];
  }
  const copy = [...items];
  const [moved] = copy.splice(fromIdx, 1);
  copy.splice(toIdx, 0, moved);
  return copy;
}

export type SlideshowLayoutMode = 'portrait_stacked' | 'landscape_split';

export interface SlideshowLayoutSpec {
  mode: SlideshowLayoutMode;
  railWidthPx: number;
  stageWidthPx: number;
  stageHeightPx: number;
  allowDualSideBySide: boolean;
  compactControls: boolean;
}

/**
 * Resolves the responsive Projector layout across phone portrait, phone landscape,
 * foldable, and tablet dimensions:
 * - Portrait or narrow split-screen (`width < 500`): `'portrait_stacked'`
 * - Wide landscape (`width > height && width >= 500`): `'landscape_split'`
 *   giving ~1/3 left rail for controls + meaning and ~2/3 right canvas for huge lyrics
 *   (or 100% canvas when `railCollapsed` is true).
 */
export function resolveSlideshowLayout(params: {
  viewportWidth: number;
  viewportHeight: number;
  railCollapsed?: boolean;
}): SlideshowLayoutSpec {
  const vw = Math.max(300, Math.round(params.viewportWidth || 390));
  const vh = Math.max(300, Math.round(params.viewportHeight || 844));
  const isLandscapeSplit = vw > vh && vw >= 500;

  if (!isLandscapeSplit) {
    const stageWidthPx = Math.max(260, vw - 28);
    const stageHeightPx = Math.max(240, vh - 220);
    return {
      mode: 'portrait_stacked',
      railWidthPx: 0,
      stageWidthPx,
      stageHeightPx,
      allowDualSideBySide: vw >= 820,
      compactControls: vh < 640,
    };
  }

  const railCollapsed = params.railCollapsed === true;
  const railWidthPx = railCollapsed ? 0 : Math.min(340, Math.max(196, Math.round(vw * 0.33)));
  const stageWidthPx = railCollapsed ? Math.max(300, vw - 24) : Math.max(280, vw - railWidthPx - 24);
  const stageHeightPx = Math.max(220, vh - 24);

  return {
    mode: 'landscape_split',
    railWidthPx,
    stageWidthPx,
    stageHeightPx,
    allowDualSideBySide: stageWidthPx >= 600,
    compactControls: vh < 480,
  };
}

/**
 * Computes an auto-fitted projector font size from lyric line count, line length,
 * stage dimensions, dual-script split, and wrapped line budget in landscape mode.
 */
export function computeAutoProjectorFontSize(
  lines: readonly string[],
  options: {
    viewportWidth?: number;
    viewportHeight?: number;
    stageWidth?: number;
    stageHeight?: number;
    landscapeSplit?: boolean;
    dualScript?: boolean;
  } = {},
): number {
  const nonEmpty = lines.map((l) => l.trim()).filter(Boolean);
  const lineCount = Math.max(1, nonEmpty.length);
  const maxChars = nonEmpty.reduce((acc, line) => Math.max(acc, line.length), 18);
  const vw = Math.max(320, options.viewportWidth ?? 1280);
  const vh = Math.max(320, options.viewportHeight ?? 800);
  const dual = options.dualScript === true;

  if (options.landscapeSplit || (options.stageWidth && options.stageHeight)) {
    const stageW = Math.max(260, options.stageWidth ?? vw);
    const stageH = Math.max(220, options.stageHeight ?? vh);
    const colWidth = dual && stageW >= 580 ? stageW * 0.45 : stageW * 0.9;
    const usableHeight = Math.max(130, (stageH - 52) * 0.86);
    const minFs = 20;
    const maxFs = 54;

    for (let fs = maxFs; fs >= minFs; fs -= 1) {
      const charsPerLine = Math.max(12, Math.floor(colWidth / (fs * 0.54)));
      let wrappedLines = 0;
      for (const line of nonEmpty) {
        wrappedLines += Math.max(1, Math.ceil(line.length / charsPerLine));
      }
      if (nonEmpty.length === 0) wrappedLines = 1;
      const estimatedHeight = wrappedLines * fs * 1.38;
      if (estimatedHeight <= usableHeight && fs * 0.54 * 12 <= colWidth) {
        return dual && stageW < 580 ? Math.max(minFs, Math.round(fs * 0.85)) : fs;
      }
    }
    return minFs;
  }

  // Height budget: fit all lines inside ~62% of viewport height without cramped leading
  const usableHeight = Math.max(260, vh) * 0.62;
  const lineFactor = 1.42;
  const maxByHeight = usableHeight / (lineCount * lineFactor);

  // Width budget: fit longest line cleanly inside panel column width
  const colWidth = dual && vw >= 900 ? vw * 0.43 : Math.min(vw * 0.86, 1080);
  const maxByWidth = colWidth / (Math.max(16, maxChars) * 0.56);

  let computed = Math.min(maxByHeight, maxByWidth);
  if (dual && vw < 900) {
    computed *= 0.82;
  }

  return Math.round(Math.min(52, Math.max(22, computed)));
}

/**
 * Picks the companion script index for dual-script projection (preferring `'roman'` paired
 * with an Indic script, or the next available script index).
 */
export function resolveSecondaryScriptIndex(
  lyricsSets: ReadonlyArray<{ script?: string }>,
  primaryIdx: number,
): number | null {
  if (!Array.isArray(lyricsSets) || lyricsSets.length < 2) return null;
  const safePrimary = primaryIdx >= 0 && primaryIdx < lyricsSets.length ? primaryIdx : 0;
  const primaryScript = (lyricsSets[safePrimary]?.script || '').trim().toLowerCase();

  if (primaryScript !== 'roman') {
    const romanIdx = lyricsSets.findIndex(
      (s, i) => i !== safePrimary && (s.script || '').trim().toLowerCase() === 'roman',
    );
    if (romanIdx >= 0) return romanIdx;
  }

  for (let i = 0; i < lyricsSets.length; i += 1) {
    if (i !== safePrimary) return i;
  }
  return null;
}

/** Builds a normalized `SlideshowSlide` from a `SetlistItem`, index entry, and optional full `Bhajan`. */
export function buildSlideshowSlide(params: {
  bhajanId: string;
  entry?: BhajanIndexEntry | null;
  detail?: Bhajan | null;
  item?: SetlistItem | null;
}): SlideshowSlide {
  const { bhajanId, entry, detail, item } = params;
  return {
    bhajanId,
    title: detail?.title || entry?.title || item?.titleFallback || bhajanId,
    deity: detail?.deity ?? entry?.deity,
    ragaName: detail?.raga?.name ?? entry?.ragaName,
    beat: detail?.beat ?? entry?.beat ?? detail?.tala ?? undefined,
    tempo: detail?.tempo ?? entry?.tempo,
    gentsPitchRaw: detail?.gentsPitch?.raw,
    ladiesPitchRaw: detail?.ladiesPitch?.raw,
    customPitch: item?.customPitch,
    singerLabel: item?.singerLabel,
    notes: item?.notes,
    lyricsSets: detail?.lyricsSets ?? [],
    meaning: detail?.meaning ?? undefined,
    loaded: Boolean(detail),
  };
}
