import { resolveBhajanLyricsSets } from './indic-script-convert';
import type { SessionSlideRole } from './session-slides';
import type { SlideSafeInset, SwamiPortraitFrameShape } from './slide-templates';
import { withHexAlpha } from './themes';
import type { Bhajan, BhajanIndexEntry, LyricsSet } from './types';
import {
  pickPreferredLyricsSetIndex,
  type PreferredScriptPreference,
  type UserPitchVoicePreference,
} from './user-prefs';

export const MAX_SETLIST_ITEMS = 200;
export const SLIDESHOW_BROADCAST_CHANNEL = 'bhajami_slideshow_v1';

export interface SetlistItem {
  bhajanId: string;
  slotId?: string;
  titleFallback?: string;
  preferredScript?: PreferredScriptPreference;
  voice?: 'gents' | 'ladies';
  customPitch?: string;
  singerLabel?: string;
  notes?: string;
  deity?: string;
  ragaName?: string;
  beat?: string;
  tempo?: string;
  hasThirdSpeed?: boolean;
  customLyrics?: string[];
  customLyricsScript?: string;
  /** Optional per-slide devotional sketch ID (`'none'` suppresses the artwork medallion). */
  sketchId?: string | null;
  /** Optional client-side custom image data URL (`data:image/...`) for this slide. */
  customImageDataUrl?: string | null;
  /** Session Slide Studio extensions (all optional for full backward compatibility). */
  slideRole?: SessionSlideRole;
  bhajanNumber?: number;
  subtitle?: string;
  showOmCenterpiece?: boolean;
  swamiPortraitUrl?: string | null;
  swamiSide?: 'left' | 'right';
  swamiFrameShape?: SwamiPortraitFrameShape;
  etiquetteBannerText?: string | null;
  nextCueOverride?: SlideshowNextCue | null;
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

export interface SharedPlaylistDoc {
  id: string;
  title: string;
  items: SetlistItem[];
  createdByLabel?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SlideshowNextCue {
  title: string;
  singerLabel?: string;
  customPitch?: string;
  voice?: 'gents' | 'ladies';
}

export interface SlideshowSlide {
  bhajanId: string;
  slotId?: string;
  title: string;
  deity?: string;
  ragaName?: string;
  beat?: string;
  tempo?: string;
  gentsPitchRaw?: string;
  ladiesPitchRaw?: string;
  customPitch?: string;
  singerLabel?: string;
  voice?: 'gents' | 'ladies';
  hasThirdSpeed?: boolean;
  notes?: string;
  lyricsSets: LyricsSet[];
  meaning?: string;
  loaded: boolean;
  sketchId?: string | null;
  customImageDataUrl?: string | null;
  slideRole?: SessionSlideRole;
  bhajanNumber?: number;
  subtitle?: string;
  showOmCenterpiece?: boolean;
  swamiPortraitUrl?: string | null;
  swamiSide?: 'left' | 'right';
  swamiFrameShape?: SwamiPortraitFrameShape;
  etiquetteBannerText?: string | null;
  nextCueOverride?: SlideshowNextCue | null;
}

export type ProjectorAspectRatio = 'auto' | '16:9' | '6:4';

export interface SlideshowBroadcastPayload {
  type: 'STATE' | 'CLOSED';
  deckTitle: string;
  slideIndex: number;
  totalSlides: number;
  slide: SlideshowSlide | null;
  nextTitle: string | null;
  nextCue?: SlideshowNextCue | null;
  activeScriptIdx: number;
  dualScript: boolean;
  secondScriptIdx: number | null;
  showMeaning: boolean;
  fontSizePx: number;
  blackout: boolean;
  isPlaying: boolean;
  preferredPitchVoice: UserPitchVoicePreference;
  themeId?: string;
  templateId?: string | null;
  occasionPackId?: string | null;
  sketchId?: string;
  sketchLightUrl?: string;
  sketchDarkUrl?: string;
  hideSketch?: boolean;
  customImageUrl?: string | null;
  aspectRatio?: ProjectorAspectRatio;
  slidePartIndex?: number;
  meaningExpanded?: boolean;
  activeSyncLineIndex?: number | null;
  syncHighlightPrimary?: boolean;
  syncHighlightSecondary?: boolean;
  /** When false, `/slideshow/projector` hides the bottom-right `Next:` bar (e.g., unplanned live sessions before a next bhajan is queued). */
  showNextCue?: boolean;
  /** When true, Make Slides mode runs strictly without audio and shows Beat/Lead/Key metadata only. */
  slidesOnly?: boolean;
  slideRole?: SessionSlideRole;
  bhajanNumber?: number | null;
  swamiPortraitUrl?: string | null;
  swamiSide?: 'left' | 'right';
  swamiFrameShape?: SwamiPortraitFrameShape;
  etiquetteBannerText?: string | null;
}

export type SlideshowBroadcastMessage =
  | SlideshowBroadcastPayload
  | { type: 'REQUEST_STATE' }
  | { type: 'PROJECTOR_OPENED' }
  | { type: 'PROJECTOR_CLOSED' };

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
  if (typeof src.slotId === 'string' && src.slotId.trim()) {
    out.slotId = src.slotId.trim().slice(0, 80);
  }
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
  if (typeof src.deity === 'string' && src.deity.trim()) {
    out.deity = src.deity.trim().slice(0, 80);
  }
  if (typeof src.ragaName === 'string' && src.ragaName.trim()) {
    out.ragaName = src.ragaName.trim().slice(0, 80);
  }
  if (typeof src.beat === 'string' && src.beat.trim()) {
    out.beat = src.beat.trim().slice(0, 60);
  }
  if (typeof src.tempo === 'string' && src.tempo.trim()) {
    out.tempo = src.tempo.trim().slice(0, 60);
  }
  if (src.hasThirdSpeed === true) {
    out.hasThirdSpeed = true;
  }
  if (Array.isArray(src.customLyrics)) {
    const cleanLines = src.customLyrics
      .filter((line): line is string => typeof line === 'string')
      .map((line) => line.replace(/\r/g, '').slice(0, 200))
      .slice(0, 120);
    if (cleanLines.some((l) => l.trim().length > 0)) {
      out.customLyrics = cleanLines;
      if (typeof src.customLyricsScript === 'string' && src.customLyricsScript.trim()) {
        out.customLyricsScript = src.customLyricsScript.trim().slice(0, 40);
      }
    }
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

/** Creates a brand-new empty (or pre-populated) personal `UserSetlist` ready for Firestore sync. */
export function createPersonalPlaylist(params: {
  title: string;
  occasion?: string | null;
  description?: string | null;
  ownerUid?: string;
  initialItems?: readonly SetlistItem[];
  script?: PreferredScriptPreference;
}): UserSetlist | null {
  const cleanTitle = params.title.trim().slice(0, 150);
  if (!cleanTitle) return null;
  const now = utcNowIso();
  const cleanItems: SetlistItem[] = [];
  const seen = new Set<string>();
  for (const rawItem of params.initialItems ?? []) {
    const clean = sanitizeSetlistItem(rawItem);
    if (!clean || seen.has(clean.bhajanId)) continue;
    seen.add(clean.bhajanId);
    cleanItems.push(clean);
    if (cleanItems.length >= MAX_SETLIST_ITEMS) break;
  }
  return {
    id: generateSetlistId(cleanTitle),
    ...(params.ownerUid?.trim() ? { ownerUid: params.ownerUid.trim() } : {}),
    title: cleanTitle,
    description: params.description?.trim() ? params.description.trim().slice(0, 1000) : null,
    occasion: params.occasion?.trim() ? params.occasion.trim().slice(0, 120) : null,
    bhajanIds: cleanItems.map((item) => item.bhajanId),
    items: cleanItems,
    ...(params.script ? { script: params.script } : {}),
    isArchived: false,
    createdAt: now,
    updatedAt: now,
  };
}

/** Immutably renames a personal playlist (and optionally updates its occasion/description). */
export function renamePersonalPlaylist(
  setlist: UserSetlist,
  nextTitle: string,
  options?: { occasion?: string | null; description?: string | null },
): UserSetlist | null {
  const cleanTitle = nextTitle.trim().slice(0, 150);
  if (!cleanTitle) return null;
  return {
    ...setlist,
    title: cleanTitle,
    ...(options && 'occasion' in options
      ? {
          occasion: options.occasion?.trim()
            ? options.occasion.trim().slice(0, 120)
            : null,
        }
      : {}),
    ...(options && 'description' in options
      ? {
          description: options.description?.trim()
            ? options.description.trim().slice(0, 1000)
            : null,
        }
      : {}),
    updatedAt: utcNowIso(),
  };
}

/** Checks whether a bhajan ID already exists in a personal playlist. */
export function isBhajanInSetlist(
  setlist: Pick<UserSetlist, 'items' | 'bhajanIds'>,
  bhajanId: string,
): boolean {
  const cleanId = bhajanId.trim();
  if (!cleanId) return false;
  return setlist.items.some((item) => item.bhajanId === cleanId);
}

/** Converts a slim `BhajanIndexEntry` (or minimal bhajan shape) into a `SetlistItem`. */
export function buildSetlistItemFromEntry(entry: {
  id: string;
  title: string;
}): SetlistItem {
  return {
    bhajanId: entry.id.trim().slice(0, 120),
    titleFallback: entry.title.trim().slice(0, 160),
  };
}

/**
 * Immutably adds a bhajan to a personal playlist (duplicate-safe, enforcing `MAX_SETLIST_ITEMS = 200`).
 * Returns `{ setlist, added, full }` so callers can display accurate feedback.
 */
export function addBhajanToSetlist(
  setlist: UserSetlist,
  entry: { id: string; title: string },
): { setlist: UserSetlist; added: boolean; full: boolean } {
  const cleanId = entry.id.trim();
  if (!cleanId) return { setlist, added: false, full: false };
  if (isBhajanInSetlist(setlist, cleanId)) {
    return { setlist, added: false, full: false };
  }
  if (setlist.items.length >= MAX_SETLIST_ITEMS) {
    return { setlist, added: false, full: true };
  }
  const nextItems = [...setlist.items, buildSetlistItemFromEntry(entry)];
  return {
    added: true,
    full: false,
    setlist: {
      ...setlist,
      items: nextItems,
      bhajanIds: nextItems.map((i) => i.bhajanId),
      updatedAt: utcNowIso(),
    },
  };
}

/** Immutably removes a bhajan from a personal playlist (preserving empty playlists!). */
export function removeBhajanFromSetlist(
  setlist: UserSetlist,
  bhajanId: string,
): { setlist: UserSetlist; removed: boolean } {
  const cleanId = bhajanId.trim();
  if (!cleanId || !isBhajanInSetlist(setlist, cleanId)) {
    return { setlist, removed: false };
  }
  const nextItems = setlist.items.filter((i) => i.bhajanId !== cleanId);
  return {
    removed: true,
    setlist: {
      ...setlist,
      items: nextItems,
      bhajanIds: nextItems.map((i) => i.bhajanId),
      updatedAt: utcNowIso(),
    },
  };
}

/** Toggles membership of a bhajan inside a personal playlist cleanly. */
export function toggleBhajanInSetlist(
  setlist: UserSetlist,
  entry: { id: string; title: string },
): { setlist: UserSetlist; added: boolean; full: boolean } {
  if (isBhajanInSetlist(setlist, entry.id)) {
    const res = removeBhajanFromSetlist(setlist, entry.id);
    return { setlist: res.setlist, added: false, full: false };
  }
  return addBhajanToSetlist(setlist, entry);
}

export type PlaylistMotifId = 'om' | 'note' | 'lotus' | 'diya' | 'wave' | 'sparkle';

export interface PlaylistCoverVisual {
  index: number;
  motif: PlaylistMotifId;
  /** Monochrome unicode fallback glyph (no full-color emojis) for native/text surfaces. */
  glyph: string;
}

const PLAYLIST_COVER_STYLES: readonly Omit<PlaylistCoverVisual, 'index'>[] = [
  { motif: 'om', glyph: 'ॐ' },
  { motif: 'note', glyph: '♫' },
  { motif: 'lotus', glyph: '❀' },
  { motif: 'diya', glyph: '✦' },
  { motif: 'wave', glyph: '♪' },
  { motif: 'sparkle', glyph: '☀' },
];

/** Deterministic devotional cover visual (tone index 0..5 + sacred motif) derived from a playlist ID. */
export function getPlaylistCoverVisual(setlistId: string): PlaylistCoverVisual {
  let hash = 0;
  for (let i = 0; i < setlistId.length; i++) {
    hash = (hash * 31 + setlistId.charCodeAt(i)) >>> 0;
  }
  const idx = hash % PLAYLIST_COVER_STYLES.length;
  return { index: idx, ...PLAYLIST_COVER_STYLES[idx] };
}

export interface PlaylistThemeColorInput {
  accent: string;
  accentSecondary?: string;
  tonalContainer?: string;
  surfaceRaised: string;
  sketchInk?: string;
  scheme?: 'light' | 'dark';
}

export interface ResolvedPlaylistCoverColors {
  bg: string;
  border: string;
  icon: string;
}

/**
 * Derives a calm, theme-native tonal wash (background, border, icon ink) for a playlist badge
 * directly from the active devotional theme's palette — never hardcoded rainbow hexes.
 */
export function resolveThemedPlaylistCoverColors(
  theme: PlaylistThemeColorInput,
  visualIndex: number,
): ResolvedPlaylistCoverColors {
  const isDark = theme.scheme === 'dark';
  const primary = theme.accent;
  const secondary = theme.accentSecondary || theme.accent;
  const sketch = theme.sketchInk || theme.accent;
  const idx = ((Math.trunc(visualIndex) % 6) + 6) % 6;

  switch (idx) {
    case 0:
      return {
        bg: withHexAlpha(primary, isDark ? 0.22 : 0.14),
        border: withHexAlpha(primary, isDark ? 0.36 : 0.26),
        icon: primary,
      };
    case 1:
      return {
        bg: withHexAlpha(secondary, isDark ? 0.22 : 0.14),
        border: withHexAlpha(secondary, isDark ? 0.36 : 0.26),
        icon: secondary,
      };
    case 2:
      return {
        bg: withHexAlpha(primary, isDark ? 0.15 : 0.1),
        border: withHexAlpha(primary, isDark ? 0.28 : 0.2),
        icon: sketch,
      };
    case 3:
      return {
        bg: withHexAlpha(secondary, isDark ? 0.16 : 0.11),
        border: withHexAlpha(secondary, isDark ? 0.3 : 0.22),
        icon: primary,
      };
    case 4:
      return {
        bg: theme.tonalContainer || theme.surfaceRaised,
        border: withHexAlpha(primary, isDark ? 0.3 : 0.2),
        icon: primary,
      };
    default:
      return {
        bg: withHexAlpha(sketch, isDark ? 0.2 : 0.12),
        border: withHexAlpha(sketch, isDark ? 0.34 : 0.24),
        icon: secondary,
      };
  }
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

export interface MobileProjectorViewport {
  isCompactMobile: boolean;
  isForcedLandscape: boolean;
  effectiveWidth: number;
  effectiveHeight: number;
}

/**
 * Normalizes mobile phone dimensions into a locked landscape viewport so
 * opening Projector on a phone always renders picture-left / lyrics-right,
 * rotating the container cleanly when held vertically.
 */
export function resolveMobileProjectorViewport(
  viewportWidth: number,
  viewportHeight: number,
): MobileProjectorViewport {
  const vw = Math.max(300, Math.round(viewportWidth || 1280));
  const vh = Math.max(300, Math.round(viewportHeight || 800));
  const isCompactMobile = Math.min(vw, vh) <= 540;
  const isForcedLandscape = isCompactMobile && vh > vw;
  const effectiveWidth = isCompactMobile ? Math.max(vw, vh) : vw;
  const effectiveHeight = isCompactMobile ? Math.min(vw, vh) : vh;
  return {
    isCompactMobile,
    isForcedLandscape,
    effectiveWidth,
    effectiveHeight,
  };
}

export interface ProjectorStageDimensions {
  aspectRatio: ProjectorAspectRatio;
  frameWidthPx: number;
  frameHeightPx: number;
  insetTopPx: number;
  insetRightPx: number;
  insetBottomPx: number;
  insetLeftPx: number;
  innerWidthPx: number;
  innerHeightPx: number;
  nextChipClearancePx: number;
  swamiMaxHeightPx: number;
  artworkColPx: number;
  artworkSizePx: number;
  lyricsWidthPx: number;
  lyricsHeightPx: number;
  useSideBySideArtwork: boolean;
}

/**
 * Computes framed projector dimensions, safe inset padding, and dynamically balances
 * the artwork column vs. lyrics width from `auto`, `16:9`, and `6:4` aspect ratios,
 * dual-script mode, overlay chrome, and the current bhajan/prayer density.
 */
export function resolveProjectorStageDimensions(params: {
  viewportWidth: number;
  viewportHeight: number;
  aspectRatio: ProjectorAspectRatio;
  chromeHeightPx?: number;
  hasMeaning?: boolean;
  dualScript?: boolean;
  lines?: readonly string[];
  safeInset?: SlideSafeInset | null;
  hasNextChip?: boolean;
  hasEtiquetteBanner?: boolean;
  slideRole?: SessionSlideRole;
  showOmCenterpiece?: boolean;
  hasArtwork?: boolean;
}): ProjectorStageDimensions {
  const aspectRatio = params.aspectRatio;
  const vw = Math.max(320, Math.round(params.viewportWidth || 1280));
  const vh = Math.max(240, Math.round(params.viewportHeight || 800));
  const isLandscapeViewport = vw > vh;
  const availW = Math.max(300, vw - (vw < 760 ? 16 : 36));
  const availH = Math.max(220, vh - (params.chromeHeightPx ?? 132));

  let frameWidthPx: number;
  let frameHeightPx: number;
  if (aspectRatio === '16:9' || aspectRatio === '6:4') {
    const ratio = aspectRatio === '16:9' ? 16 / 9 : 6 / 4;
    let w = availW;
    let h = w / ratio;
    if (h > availH) {
      h = availH;
      w = h * ratio;
    }
    frameWidthPx = Math.max(300, Math.round(w));
    frameHeightPx = Math.max(200, Math.round(h));
  } else {
    frameWidthPx = Math.min(1340, availW);
    frameHeightPx = availH;
  }

  const inset = params.safeInset ?? null;
  const insetTopPx = inset
    ? Math.round(frameHeightPx * (inset.topPct / 100))
    : frameHeightPx < 420
      ? 11
      : 28;
  const insetBottomPx = inset
    ? Math.round(frameHeightPx * (inset.bottomPct / 100))
    : frameHeightPx < 420
      ? 11
      : 28;
  const insetLeftPx = inset
    ? Math.round(frameWidthPx * (inset.leftPct / 100))
    : frameWidthPx < 760
      ? 14
      : 28;
  const insetRightPx = inset
    ? Math.round(frameWidthPx * (inset.rightPct / 100))
    : frameWidthPx < 760
      ? 14
      : 28;

  const innerWidthPx = Math.max(240, frameWidthPx - insetLeftPx - insetRightPx);
  const innerHeightPx = Math.max(150, frameHeightPx - insetTopPx - insetBottomPx);

  const useSideBySideArtwork =
    aspectRatio !== 'auto'
      ? frameWidthPx >= 480
      : isLandscapeViewport
        ? frameWidthPx >= 480
        : frameWidthPx >= 720;

  const nextChipClearancePx = params.hasNextChip ? (innerHeightPx < 430 ? 44 : 58) : 0;
  const etiquetteReserve = params.hasEtiquetteBanner ? 38 : 0;
  const meaningReserve = params.hasMeaning ? (innerHeightPx < 420 ? 52 : 96) : 0;
  const omReserve = params.showOmCenterpiece ? Math.round(Math.min(115, innerHeightPx * 0.22)) : 0;
  const headerReserve =
    params.slideRole === 'opening_prayer' || params.slideRole === 'closing_prayer'
      ? innerHeightPx < 420
        ? 52
        : 76
      : innerHeightPx < 420
        ? 54
        : innerHeightPx < 520
          ? 80
          : 104;

  const bodyHeightPx = Math.max(
    110,
    innerHeightPx -
      nextChipClearancePx -
      headerReserve -
      omReserve -
      meaningReserve -
      etiquetteReserve,
  );
  const isPrayerOrTitleRole =
    params.slideRole === 'title' ||
    params.slideRole === 'first_nations' ||
    params.slideRole === 'opening_prayer' ||
    params.slideRole === 'closing_prayer';
  const swamiMaxHeightPx = isPrayerOrTitleRole
    ? Math.max(150, Math.round((innerHeightPx - nextChipClearancePx - etiquetteReserve) * 0.88))
    : Math.max(
        140,
        Math.round(
          (innerHeightPx -
            nextChipClearancePx -
            headerReserve -
            meaningReserve -
            etiquetteReserve) *
            0.9,
        ),
      );

  const hasArtwork = params.hasArtwork !== false;

  if (useSideBySideArtwork && hasArtwork) {
    const lyricsHeightPx = bodyHeightPx;
    const minArtCol = frameWidthPx < 760 ? 110 : 165;
    const maxArtCol = Math.min(360, Math.round(innerWidthPx * 0.36));
    const colGapReserve = frameWidthPx < 760 ? 18 : 28;
    const shares = params.dualScript ? [0.25, 0.22, 0.19] : [0.34, 0.3, 0.26, 0.22];
    const calcForShare = (share: number) => {
      const artCol = Math.round(Math.min(maxArtCol, Math.max(minArtCol, innerWidthPx * share)));
      const lyricsW = Math.max(220, innerWidthPx - artCol - colGapReserve);
      return { artCol, lyricsW };
    };

    const hasLyrics = Boolean(params.lines?.some((line) => line.trim().length > 0));
    let chosen = calcForShare(params.dualScript ? 0.22 : 0.3);

    if (hasLyrics && params.lines) {
      const minShare = calcForShare(shares[shares.length - 1]);
      const maxAchievableFs = computeAutoProjectorFontSize(params.lines, {
        viewportWidth: params.viewportWidth,
        viewportHeight: params.viewportHeight,
        stageWidth: minShare.lyricsW,
        stageHeight: lyricsHeightPx,
        dualScript: params.dualScript,
      });
      const minAcceptableFs = Math.min(36, Math.max(22, Math.floor(maxAchievableFs * 0.92)));

      chosen = minShare;
      for (const share of shares) {
        const candidate = calcForShare(share);
        const fs = computeAutoProjectorFontSize(params.lines, {
          viewportWidth: params.viewportWidth,
          viewportHeight: params.viewportHeight,
          stageWidth: candidate.lyricsW,
          stageHeight: lyricsHeightPx,
          dualScript: params.dualScript,
        });
        if (fs >= minAcceptableFs) {
          chosen = candidate;
          break;
        }
      }
    }

    const artworkColPx = chosen.artCol;
    const lyricsWidthPx = chosen.lyricsW;
    const artworkSizePx = Math.round(Math.min(artworkColPx, bodyHeightPx * 0.92, 460));

    return {
      aspectRatio,
      frameWidthPx,
      frameHeightPx,
      insetTopPx,
      insetRightPx,
      insetBottomPx,
      insetLeftPx,
      innerWidthPx,
      innerHeightPx,
      nextChipClearancePx,
      swamiMaxHeightPx,
      artworkColPx,
      artworkSizePx,
      lyricsWidthPx,
      lyricsHeightPx,
      useSideBySideArtwork,
    };
  }

  const artworkColPx = 0;
  const artworkSizePx = hasArtwork
    ? Math.round(Math.min(180, Math.max(110, innerWidthPx * 0.34)))
    : 0;
  const lyricsWidthPx = hasArtwork
    ? Math.max(220, innerWidthPx - (useSideBySideArtwork ? 0 : 12))
    : innerWidthPx;
  const lyricsHeightPx =
    !hasArtwork || useSideBySideArtwork
      ? bodyHeightPx
      : Math.max(130, bodyHeightPx - (artworkSizePx + 14));

  return {
    aspectRatio,
    frameWidthPx,
    frameHeightPx,
    insetTopPx,
    insetRightPx,
    insetBottomPx,
    insetLeftPx,
    innerWidthPx,
    innerHeightPx,
    nextChipClearancePx,
    swamiMaxHeightPx,
    artworkColPx,
    artworkSizePx,
    lyricsWidthPx,
    lyricsHeightPx,
    useSideBySideArtwork,
  };
}

/**
 * Computes an auto-fitted projector font size from lyric line count, line length,
 * stage dimensions, dual-script split, and wrapped line budget in landscape/framed mode.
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
  const gapLines = Math.max(0, lines.length - nonEmpty.length);
  const lineCount = Math.max(1, nonEmpty.length);
  const maxChars = nonEmpty.reduce((acc, line) => Math.max(acc, line.length), 18);
  const vw = Math.max(320, options.viewportWidth ?? 1280);
  const vh = Math.max(320, options.viewportHeight ?? 800);
  const dual = options.dualScript === true;

  if (options.landscapeSplit || (options.stageWidth && options.stageHeight)) {
    const stageW = Math.max(240, options.stageWidth ?? vw);
    const stageH = Math.max(130, options.stageHeight ?? vh);
    const colWidth = dual && stageW >= 540 ? stageW * 0.46 : stageW * 0.92;
    const usableHeight = Math.max(110, stageH * 0.9);
    const minFs = 16;
    const maxFs = 54;

    for (let fs = maxFs; fs >= minFs; fs -= 1) {
      const charsPerLine = Math.max(12, Math.floor(colWidth / (fs * 0.58)));
      let wrappedLines = 0;
      for (const line of nonEmpty) {
        wrappedLines += Math.max(1, Math.ceil(line.length / charsPerLine));
      }
      if (nonEmpty.length === 0) wrappedLines = 1;
      const estimatedHeight = wrappedLines * fs * 1.5 + gapLines * fs * 0.58;
      if (estimatedHeight <= usableHeight && fs * 0.58 * 12 <= colWidth) {
        return dual && stageW < 540 ? Math.max(minFs, Math.round(fs * 0.85)) : fs;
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

export interface TruncatedProjectorMeaning {
  text: string;
  isTruncated: boolean;
}

/**
 * Truncates long bhajan meanings cleanly at a word boundary for Projector view so the
 * meaning blurb never crushes lyrics; callers show a "Read more" trigger when `isTruncated`.
 */
export function truncateProjectorMeaning(
  meaning: string | null | undefined,
  maxChars = 150,
): TruncatedProjectorMeaning {
  const clean = (meaning || '').replace(/\s+/g, ' ').trim();
  if (!clean) {
    return { text: '', isTruncated: false };
  }
  const safeMax = Math.max(40, Math.round(maxChars));
  if (clean.length <= safeMax) {
    return { text: clean, isTruncated: false };
  }
  const slice = clean.slice(0, safeMax);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(safeMax * 0.55) ? slice.slice(0, lastSpace) : slice;
  const trimmed = cut.replace(/[,;:\-–—\s]+$/g, '').trimEnd();
  return {
    text: `${trimmed || slice.trimEnd()}…`,
    isTruncated: true,
  };
}

export type ProjectorLyricsLayoutMode =
  | 'single_column'
  | 'single_script_dual_column'
  | 'dual_script_single_page'
  | 'dual_script_paginated';

export interface ProjectorLyricsPage {
  primaryColumns: readonly (readonly string[])[];
  secondaryLines: readonly string[] | null;
}

export interface ProjectorLyricsPlan {
  mode: ProjectorLyricsLayoutMode;
  pages: readonly ProjectorLyricsPage[];
  fontSizePx: number;
  isAutoDualColumn: boolean;
  isPaginated: boolean;
}

function trimEdgeBlankLines(lines: readonly string[]): string[] {
  let start = 0;
  let end = lines.length - 1;
  while (start <= end && lines[start].trim().length === 0) start += 1;
  while (end >= start && lines[end].trim().length === 0) end -= 1;
  return start <= end ? lines.slice(start, end + 1) : [];
}

function extractStanzas(lines: readonly string[]): string[][] {
  const cleaned = trimEdgeBlankLines(lines);
  const stanzas: string[][] = [];
  let current: string[] = [];
  for (const line of cleaned) {
    if (line.trim().length === 0) {
      if (current.length > 0) {
        stanzas.push(current);
        current = [];
      }
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) stanzas.push(current);
  return stanzas;
}

function joinStanzas(stanzas: readonly (readonly string[])[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < stanzas.length; i += 1) {
    if (i > 0) out.push('');
    out.push(...stanzas[i]);
  }
  return out;
}

function lineVisualWeight(line: string): number {
  const trimmed = line.trim();
  if (!trimmed) return 0.55;
  return 1 + Math.floor(trimmed.length / 42) * 0.45;
}

function partitionStanzaIndices(stanzas: readonly (readonly string[])[], numParts: number): number[] {
  // Returns split end indices (length === numParts), e.g., [2, 4] for 4 stanzas into 2 parts.
  const weights = stanzas.map((stanza) =>
    stanza.reduce((acc, line) => acc + lineVisualWeight(line), 0) + 0.55,
  );
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const splits: number[] = [];
  let cursor = 0;
  let consumedWeight = 0;

  for (let p = 0; p < numParts - 1; p += 1) {
    const remainingParts = numParts - p;
    const remainingWeight = totalWeight - consumedWeight;
    const targetWeight = remainingWeight / remainingParts;
    const maxEnd = stanzas.length - (remainingParts - 1);

    let bestEnd = cursor + 1;
    let bestDiff = Number.POSITIVE_INFINITY;
    let running = 0;
    for (let end = cursor + 1; end <= maxEnd; end += 1) {
      running += weights[end - 1];
      const diff = Math.abs(running - targetWeight);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestEnd = end;
      }
    }
    for (let i = cursor; i < bestEnd; i += 1) {
      consumedWeight += weights[i];
    }
    splits.push(bestEnd);
    cursor = bestEnd;
  }
  splits.push(stanzas.length);
  return splits;
}

/** Splits lines cleanly into `numParts` balanced chunks, preferring stanza boundaries. */
export function splitLinesBalanced(lines: readonly string[], numParts: number): string[][] {
  const cleaned = trimEdgeBlankLines(lines);
  if (numParts <= 1 || cleaned.length === 0) {
    return cleaned.length > 0 ? [cleaned] : [[]];
  }
  const stanzas = extractStanzas(cleaned);
  if (stanzas.length >= numParts) {
    const ends = partitionStanzaIndices(stanzas, numParts);
    const result: string[][] = [];
    let prev = 0;
    for (const end of ends) {
      result.push(joinStanzas(stanzas.slice(prev, end)));
      prev = end;
    }
    return result;
  }

  // Fallback: split by non-empty line weights while keeping every line whole.
  const nonEmptyIndices: number[] = [];
  const weights: number[] = [];
  cleaned.forEach((line, idx) => {
    if (line.trim().length > 0) {
      nonEmptyIndices.push(idx);
      weights.push(lineVisualWeight(line));
    }
  });
  if (nonEmptyIndices.length < numParts) {
    return [cleaned];
  }

  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const chunks: string[][] = [];
  let cursor = 0;
  let consumedWeight = 0;

  for (let p = 0; p < numParts; p += 1) {
    if (p === numParts - 1) {
      const startIdx = nonEmptyIndices[cursor];
      chunks.push(trimEdgeBlankLines(cleaned.slice(startIdx)));
      break;
    }
    const remainingParts = numParts - p;
    const remainingWeight = totalWeight - consumedWeight;
    const targetWeight = remainingWeight / remainingParts;
    const maxEnd = nonEmptyIndices.length - (remainingParts - 1);

    let bestEnd = cursor + 1;
    let bestDiff = Number.POSITIVE_INFINITY;
    let running = 0;
    for (let end = cursor + 1; end <= maxEnd; end += 1) {
      running += weights[end - 1];
      const diff = Math.abs(running - targetWeight);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestEnd = end;
      }
    }
    for (let i = cursor; i < bestEnd; i += 1) {
      consumedWeight += weights[i];
    }
    const startLineIdx = nonEmptyIndices[cursor];
    const endLineIdx = nonEmptyIndices[bestEnd - 1];
    chunks.push(trimEdgeBlankLines(cleaned.slice(startLineIdx, endLineIdx + 1)));
    cursor = bestEnd;
  }

  return chunks;
}

function paginateDualLanguageLines(
  primaryLines: readonly string[],
  secondaryLines: readonly string[],
  numParts: number,
): Array<{ primary: string[]; secondary: string[] }> {
  const pStanzas = extractStanzas(primaryLines);
  const sStanzas = extractStanzas(secondaryLines);
  if (pStanzas.length >= numParts && pStanzas.length === sStanzas.length) {
    const ends = partitionStanzaIndices(
      pStanzas.length >= sStanzas.length ? pStanzas : sStanzas,
      numParts,
    );
    const out: Array<{ primary: string[]; secondary: string[] }> = [];
    let prev = 0;
    for (const end of ends) {
      out.push({
        primary: joinStanzas(pStanzas.slice(prev, end)),
        secondary: joinStanzas(sStanzas.slice(prev, end)),
      });
      prev = end;
    }
    return out;
  }

  const pNonEmptyCount = primaryLines.filter((l) => l.trim().length > 0).length;
  const sNonEmptyCount = secondaryLines.filter((l) => l.trim().length > 0).length;
  if (pNonEmptyCount > 0 && pNonEmptyCount === sNonEmptyCount) {
    const pParts = splitLinesBalanced(primaryLines, numParts);
    const cleanedSecondary = trimEdgeBlankLines(secondaryLines);
    const sNonEmptyIndices: number[] = [];
    cleanedSecondary.forEach((line, idx) => {
      if (line.trim().length > 0) {
        sNonEmptyIndices.push(idx);
      }
    });
    const out: Array<{ primary: string[]; secondary: string[] }> = [];
    let sCursor = 0;
    for (let i = 0; i < pParts.length; i += 1) {
      const pPart = pParts[i] ?? [];
      const partCount = pPart.filter((l) => l.trim().length > 0).length;
      if (i === pParts.length - 1 || sCursor + partCount >= sNonEmptyIndices.length) {
        const startIdx = sCursor < sNonEmptyIndices.length ? sNonEmptyIndices[sCursor] : cleanedSecondary.length;
        out.push({
          primary: pPart,
          secondary: sCursor < sNonEmptyIndices.length ? trimEdgeBlankLines(cleanedSecondary.slice(startIdx)) : [],
        });
        sCursor = sNonEmptyIndices.length;
      } else if (partCount === 0) {
        out.push({ primary: pPart, secondary: [] });
      } else {
        const startIdx = sNonEmptyIndices[sCursor];
        const endIdx = sNonEmptyIndices[sCursor + partCount - 1];
        out.push({
          primary: pPart,
          secondary: trimEdgeBlankLines(cleanedSecondary.slice(startIdx, endIdx + 1)),
        });
        sCursor += partCount;
      }
    }
    return out;
  }

  const pParts = splitLinesBalanced(primaryLines, numParts);
  const sParts = splitLinesBalanced(secondaryLines, numParts);
  const count = Math.max(pParts.length, sParts.length);
  const out: Array<{ primary: string[]; secondary: string[] }> = [];
  for (let i = 0; i < count; i += 1) {
    out.push({
      primary: pParts[i] ?? [],
      secondary: sParts[i] ?? [],
    });
  }
  return out;
}

function estimateColumnsFit(
  columns: readonly (readonly string[])[],
  colWidthPx: number,
  stageHeightPx: number,
  options: { hasColLabel?: boolean; minFs?: number; maxFs?: number } = {},
): { fs: number; fits: boolean } {
  const minFs = options.minFs ?? 16;
  const maxFs = options.maxFs ?? 52;
  const usableHeight = Math.max(100, stageHeightPx * 0.88);
  const labelReserve = options.hasColLabel ? 26 : 0;
  const safeColW = Math.max(140, colWidthPx);

  for (let fs = maxFs; fs >= minFs; fs -= 1) {
    const charsPerLine = Math.max(10, Math.floor(safeColW / (fs * 0.6)));
    let maxColHeight = 0;
    for (const col of columns) {
      const nonEmpty = col.map((l) => l.trim()).filter(Boolean);
      const gapLines = Math.max(0, col.length - nonEmpty.length);
      let wrappedLines = 0;
      for (const line of nonEmpty) {
        wrappedLines += Math.max(1, Math.ceil(line.length / charsPerLine));
      }
      if (nonEmpty.length === 0) wrappedLines = 1;
      const colHeight = labelReserve + wrappedLines * fs * 1.52 + gapLines * fs * 0.62;
      if (colHeight > maxColHeight) maxColHeight = colHeight;
    }
    if (maxColHeight <= usableHeight && fs * 0.6 * 10 <= safeColW) {
      return { fs, fits: true };
    }
  }
  return { fs: minFs, fits: false };
}

/**
 * Solves Projector lyrics presentation so huge bhajans never need a buggy vertical scrollbar:
 * - Regular (single-script) mode: stays single-column for normal bhajans, and automatically
 *   switches to balanced 2-column layout (or multi-page 2-column for extreme lengths) when huge.
 * - Dual-language mode: stays single-page when both scripts fit comfortably, and automatically
 *   paginates synchronized Part 1 / Part 2 (...) slides when lyrics are huge.
 */
export function resolveProjectorLyricsPlan(params: {
  primaryLines: readonly string[];
  secondaryLines?: readonly string[] | null;
  dualScript: boolean;
  stageWidthPx: number;
  stageHeightPx: number;
  viewportWidth?: number;
  viewportHeight?: number;
}): ProjectorLyricsPlan {
  const cleanPrimary = trimEdgeBlankLines(params.primaryLines);
  const cleanSecondary =
    params.dualScript && params.secondaryLines
      ? trimEdgeBlankLines(params.secondaryLines)
      : null;
  const hasSecondary = Boolean(cleanSecondary && cleanSecondary.length > 0);
  const stageW = Math.max(240, Math.round(params.stageWidthPx || 640));
  const stageH = Math.max(130, Math.round(params.stageHeightPx || 420));
  const primaryNonEmpty = cleanPrimary.filter((l) => l.trim().length > 0).length;

  if (cleanPrimary.length === 0) {
    return {
      mode: hasSecondary ? 'dual_script_single_page' : 'single_column',
      pages: [{ primaryColumns: [[]], secondaryLines: cleanSecondary }],
      fontSizePx: 28,
      isAutoDualColumn: false,
      isPaginated: false,
    };
  }

  // Case 1: Dual-Language Mode -> auto-paginate synchronized parts when huge
  if (hasSecondary && cleanSecondary) {
    const secondaryNonEmpty = cleanSecondary.filter((l) => l.trim().length > 0).length;
    const maxNonEmpty = Math.max(primaryNonEmpty, secondaryNonEmpty);
    const comfortableMinFs = stageH < 360 ? 17 : 21;
    const sideBySide = stageW >= 460;
    const colW = sideBySide ? Math.max(160, (stageW - 24) * 0.48) : stageW * 0.94;
    const colH = sideBySide ? stageH : Math.max(110, stageH * 0.48);

    const singlePageFit = estimateColumnsFit([cleanPrimary, cleanSecondary], colW, colH, {
      hasColLabel: true,
    });
    if (singlePageFit.fits && (singlePageFit.fs >= comfortableMinFs || maxNonEmpty < 8)) {
      return {
        mode: 'dual_script_single_page',
        pages: [{ primaryColumns: [cleanPrimary], secondaryLines: cleanSecondary }],
        fontSizePx: singlePageFit.fs,
        isAutoDualColumn: false,
        isPaginated: false,
      };
    }

    // Try splitting into 2..6 synchronized parts until every part fits comfortably
    let bestPlan: ProjectorLyricsPlan | null = null;
    for (let numParts = 2; numParts <= 6; numParts += 1) {
      if (maxNonEmpty < numParts * 2) break;
      const parts = paginateDualLanguageLines(cleanPrimary, cleanSecondary, numParts);
      const fitsPerPage = parts.map((part) =>
        estimateColumnsFit([part.primary, part.secondary], colW, colH, { hasColLabel: true }),
      );
      const allFit = fitsPerPage.every((f) => f.fits);
      const unifiedFs = Math.min(...fitsPerPage.map((f) => f.fs));
      const candidate: ProjectorLyricsPlan = {
        mode: 'dual_script_paginated',
        pages: parts.map((part) => ({
          primaryColumns: [part.primary],
          secondaryLines: part.secondary,
        })),
        fontSizePx: unifiedFs,
        isAutoDualColumn: false,
        isPaginated: parts.length > 1,
      };
      bestPlan = candidate;
      if (allFit && unifiedFs >= comfortableMinFs) {
        return candidate;
      }
      if (allFit && numParts >= 3) {
        return candidate;
      }
    }

    return (
      bestPlan ?? {
        mode: 'dual_script_single_page',
        pages: [{ primaryColumns: [cleanPrimary], secondaryLines: cleanSecondary }],
        fontSizePx: singlePageFit.fs,
        isAutoDualColumn: false,
        isPaginated: false,
      }
    );
  }

  // Case 2: Regular (Single-Script) Mode -> auto dual-column (and multi-page if extreme) when huge
  const comfortableMinFs = stageH < 360 ? 18 : 23;
  const singleColFit = estimateColumnsFit([cleanPrimary], stageW * 0.94, stageH);

  if (singleColFit.fits && (singleColFit.fs >= comfortableMinFs || primaryNonEmpty < 8)) {
    return {
      mode: 'single_column',
      pages: [{ primaryColumns: [cleanPrimary], secondaryLines: null }],
      fontSizePx: singleColFit.fs,
      isAutoDualColumn: false,
      isPaginated: false,
    };
  }

  const canUseDualColumn = stageW >= 440 && primaryNonEmpty >= 8;
  if (canUseDualColumn) {
    const dualColW = Math.max(160, (stageW - 28) * 0.48);
    const twoCols = splitLinesBalanced(cleanPrimary, 2);
    if (twoCols.length === 2) {
      const dualColFit = estimateColumnsFit(twoCols, dualColW, stageH);
      if (dualColFit.fits && (!singleColFit.fits || dualColFit.fs >= singleColFit.fs)) {
        return {
          mode: 'single_script_dual_column',
          pages: [{ primaryColumns: [twoCols[0], twoCols[1]], secondaryLines: null }],
          fontSizePx: dualColFit.fs,
          isAutoDualColumn: true,
          isPaginated: false,
        };
      }

      // Extreme-length bhajan: paginate into 2-column pages so it never overflows vertically
      if (!dualColFit.fits) {
        for (let numPages = 2; numPages <= 4; numPages += 1) {
          const allCols = splitLinesBalanced(cleanPrimary, numPages * 2);
          const pages: ProjectorLyricsPage[] = [];
          const pageFits: Array<{ fs: number; fits: boolean }> = [];
          for (let p = 0; p < allCols.length; p += 2) {
            const left = allCols[p] ?? [];
            const right = allCols[p + 1] ?? [];
            const cols = right.length > 0 ? [left, right] : [left];
            pages.push({ primaryColumns: cols, secondaryLines: null });
            pageFits.push(estimateColumnsFit(cols, dualColW, stageH));
          }
          const allFit = pageFits.every((f) => f.fits);
          const unifiedFs = Math.min(...pageFits.map((f) => f.fs));
          if (allFit || numPages === 4) {
            return {
              mode: 'single_script_dual_column',
              pages,
              fontSizePx: unifiedFs,
              isAutoDualColumn: true,
              isPaginated: pages.length > 1,
            };
          }
        }
      }
    }
  }

  // Narrow stage fallback when huge single-column still overflows: paginate cleanly
  if (!singleColFit.fits && primaryNonEmpty >= 10) {
    for (let numPages = 2; numPages <= 5; numPages += 1) {
      const parts = splitLinesBalanced(cleanPrimary, numPages);
      const fitsPerPage = parts.map((p) => estimateColumnsFit([p], stageW * 0.94, stageH));
      if (fitsPerPage.every((f) => f.fits) || numPages === 5) {
        return {
          mode: 'single_column',
          pages: parts.map((p) => ({ primaryColumns: [p], secondaryLines: null })),
          fontSizePx: Math.min(...fitsPerPage.map((f) => f.fs)),
          isAutoDualColumn: false,
          isPaginated: parts.length > 1,
        };
      }
    }
  }

  return {
    mode: 'single_column',
    pages: [{ primaryColumns: [cleanPrimary], secondaryLines: null }],
    fontSizePx: singleColFit.fs,
    isAutoDualColumn: false,
    isPaginated: false,
  };
}

/**
 * Picks a distinct-script companion index for dual-script projection:
 * - Never pairs two sets with the same normalized `script` (e.g. two Roman wording variations).
 * - If primary is non-Roman, pairs with `'roman'` (or the first distinct script).
 * - If primary is `'roman'`, pairs with `preferredScript` (when non-Roman/non-auto) or the first distinct script.
 */
export function resolveSecondaryScriptIndex(
  lyricsSets: ReadonlyArray<{ script?: string; language?: string; label?: string; scriptKind?: string }>,
  primaryIdx: number,
  preferredScript?: PreferredScriptPreference | string | null,
): number | null {
  if (!Array.isArray(lyricsSets) || lyricsSets.length < 2) return null;
  const safePrimary = primaryIdx >= 0 && primaryIdx < lyricsSets.length ? primaryIdx : 0;
  const primaryScript = (lyricsSets[safePrimary]?.script || '').trim().toLowerCase();

  if (primaryScript !== 'roman') {
    const romanIdx = lyricsSets.findIndex(
      (s, i) => i !== safePrimary && (s.script || '').trim().toLowerCase() === 'roman',
    );
    if (romanIdx >= 0) return romanIdx;
  } else {
    const pref = (preferredScript || 'auto').trim().toLowerCase();
    if (pref && pref !== 'auto' && pref !== 'roman') {
      const prefIdx = pickPreferredLyricsSetIndex(lyricsSets, pref);
      const prefScript = (lyricsSets[prefIdx]?.script || '').trim().toLowerCase();
      if (prefIdx !== safePrimary && prefScript && prefScript !== primaryScript) {
        return prefIdx;
      }
    }
  }

  for (let i = 0; i < lyricsSets.length; i += 1) {
    const candidateScript = (lyricsSets[i]?.script || '').trim().toLowerCase();
    if (i !== safePrimary && candidateScript !== primaryScript) {
      return i;
    }
  }
  return null;
}

/** Returns true when at least one distinct script is available for side-by-side Dual Script mode. */
export function hasDistinctSecondaryScript(
  lyricsSets: ReadonlyArray<{ script?: string; language?: string; label?: string; scriptKind?: string }>,
  primaryIdx: number,
  preferredScript?: PreferredScriptPreference | string | null,
): boolean {
  return resolveSecondaryScriptIndex(lyricsSets, primaryIdx, preferredScript) !== null;
}

/** Builds a normalized `SlideshowSlide` from a `SetlistItem`, index entry, and optional full `Bhajan`. */
export function buildSlideshowSlide(params: {
  bhajanId: string;
  entry?: BhajanIndexEntry | null;
  detail?: Bhajan | null;
  item?: SetlistItem | null;
}): SlideshowSlide {
  const { bhajanId, entry, detail, item } = params;
  const customLines = Array.isArray(item?.customLyrics)
    ? item.customLyrics.filter((l) => typeof l === 'string')
    : [];
  const hasCustomLyrics = customLines.some((l) => l.trim().length > 0);
  const catalogLyrics = detail?.lyricsSets ?? [];
  const rawScript = (item?.customLyricsScript || '').trim().toLowerCase();
  const normalizedScript: Bhajan['lyricsSets'][number]['script'] =
    rawScript === 'devanagari' ||
    rawScript === 'telugu' ||
    rawScript === 'tamil' ||
    rawScript === 'kannada' ||
    rawScript === 'malayalam' ||
    rawScript === 'bengali' ||
    rawScript === 'assamese' ||
    rawScript === 'gujarati' ||
    rawScript === 'odia' ||
    rawScript === 'gurmukhi' ||
    rawScript === 'arabic' ||
    rawScript === 'cyrillic' ||
    rawScript === 'japanese' ||
    rawScript === 'cjk' ||
    rawScript === 'other'
      ? rawScript
      : rawScript === 'roman' || rawScript === 'english' || rawScript === ''
        ? 'roman'
        : 'other';

  const rawLyricsSets: LyricsSet[] = hasCustomLyrics
    ? [
        {
          script: normalizedScript,
          language: item?.customLyricsScript || detail?.language || 'Session Lyrics',
          lines: customLines,
        },
        ...catalogLyrics,
      ]
    : catalogLyrics;
  const lyricsSets = resolveBhajanLyricsSets({
    lyricsSets: rawLyricsSets,
    language: detail?.language ?? entry?.language ?? null,
  });

  const isCustomUnlisted = bhajanId.startsWith('custom:') || bhajanId.startsWith('session:');

  return {
    bhajanId,
    slotId: item?.slotId,
    title: detail?.title || entry?.title || item?.titleFallback || bhajanId,
    deity: detail?.deity ?? entry?.deity ?? item?.deity,
    ragaName: detail?.raga?.name ?? entry?.ragaName ?? item?.ragaName,
    beat: detail?.beat ?? entry?.beat ?? detail?.tala ?? item?.beat ?? undefined,
    tempo: detail?.tempo ?? entry?.tempo ?? item?.tempo,
    gentsPitchRaw: detail?.gentsPitch?.raw,
    ladiesPitchRaw: detail?.ladiesPitch?.raw,
    customPitch: item?.customPitch,
    singerLabel: item?.singerLabel,
    voice: item?.voice,
    hasThirdSpeed: item?.hasThirdSpeed,
    notes: item?.notes,
    lyricsSets,
    meaning: detail?.meaning ?? (bhajanId.startsWith('session:') ? item?.notes : undefined),
    loaded: Boolean(detail) || hasCustomLyrics || isCustomUnlisted,
    ...(item?.sketchId !== undefined ? { sketchId: item.sketchId } : {}),
    ...(item?.customImageDataUrl !== undefined
      ? { customImageDataUrl: item.customImageDataUrl }
      : {}),
    ...(item?.slideRole ? { slideRole: item.slideRole } : {}),
    ...(typeof item?.bhajanNumber === 'number' ? { bhajanNumber: item.bhajanNumber } : {}),
    ...(item?.subtitle ? { subtitle: item.subtitle } : {}),
    ...(item?.showOmCenterpiece ? { showOmCenterpiece: true } : {}),
    ...(item?.swamiPortraitUrl !== undefined ? { swamiPortraitUrl: item.swamiPortraitUrl } : {}),
    ...(item?.swamiSide ? { swamiSide: item.swamiSide } : {}),
    ...(item?.swamiFrameShape ? { swamiFrameShape: item.swamiFrameShape } : {}),
    ...(item?.etiquetteBannerText !== undefined
      ? { etiquetteBannerText: item.etiquetteBannerText }
      : {}),
    ...(item?.nextCueOverride !== undefined ? { nextCueOverride: item.nextCueOverride } : {}),
  };
}

/** Formats the bottom-right `Next:` cue string (`Next: Title · Singer · Key`). */
export function formatSlideshowNextCueText(
  cue?: SlideshowNextCue | null,
  fallbackTitle?: string | null,
): string | null {
  const title = cue?.title?.trim() || fallbackTitle?.trim() || '';
  if (!title) return null;
  const parts = [title];
  if (cue?.singerLabel?.trim()) parts.push(cue.singerLabel.trim());
  if (cue?.customPitch?.trim()) parts.push(cue.customPitch.trim());
  return `Next: ${parts.join(' · ')}`;
}

function normalizeShareBaseUrl(baseUrl: string): string {
  return (baseUrl || '').trim().replace(/\/+$/, '');
}

/**
 * Viewer state carried inside share links so the recipient opens exactly what the sender saw:
 * lyrics script, dual-script, projector aspect ratio, meaning toggle, playback position,
 * selected recording version, and (for playlists) the current slide.
 */
export interface ShareViewState {
  script?: string | null;
  dualScript?: boolean;
  aspectRatio?: 'auto' | '16:9' | '6:4' | null;
  showMeaning?: boolean;
  startSec?: number | null;
  recordingId?: string | null;
  slideIndex?: number | null;
}

export interface ParsedShareViewState {
  dualScript?: boolean;
  aspectRatio?: 'auto' | '16:9' | '6:4';
  showMeaning?: boolean;
  startSec?: number;
  recordingId?: string;
  slideIndex?: number;
}

const SHARE_MAX_START_SEC = 6 * 60 * 60;
const SHARE_RECORDING_ID_RE = /^[A-Za-z0-9_.:-]{1,120}$/;

function encodeShareRatio(ratio: ShareViewState['aspectRatio']): string | null {
  if (ratio === '16:9') return '16x9';
  if (ratio === '6:4') return '6x4';
  return null;
}

function appendShareViewParams(sp: URLSearchParams, view?: ShareViewState | null): void {
  if (!view) return;
  if (view.dualScript) sp.set('dual', '1');
  const ratio = encodeShareRatio(view.aspectRatio);
  if (ratio) sp.set('ratio', ratio);
  if (view.showMeaning === false) sp.set('meaning', '0');
  if (typeof view.slideIndex === 'number' && Number.isInteger(view.slideIndex) && view.slideIndex > 0) {
    sp.set('i', String(view.slideIndex));
  }
  if (view.recordingId && SHARE_RECORDING_ID_RE.test(view.recordingId)) {
    sp.set('rec', view.recordingId);
  }
  if (typeof view.startSec === 'number' && Number.isFinite(view.startSec) && view.startSec >= 1) {
    sp.set('t', String(Math.min(SHARE_MAX_START_SEC, Math.floor(view.startSec))));
  }
}

/**
 * Resolves the `play` flag for a share link: a link shared while paused at a specific
 * position (`t > 0`) opens paused at that position; otherwise it opens ready to play.
 */
export function resolveSharePlayFlag(params: { isPlaying: boolean; startSec?: number | null }): boolean {
  const pos = typeof params.startSec === 'number' && Number.isFinite(params.startSec) ? params.startSec : 0;
  if (!params.isPlaying && pos >= 1) return false;
  return true;
}

/** Parses + validates the viewer-state params of a share link (`dual`, `ratio`, `meaning`, `t`, `rec`, `i`). */
export function parseShareViewParams(
  searchParams: Pick<URLSearchParams, 'get'>,
): ParsedShareViewState {
  const out: ParsedShareViewState = {};
  const dual = searchParams.get('dual')?.trim().toLowerCase();
  if (dual === '1' || dual === 'true') out.dualScript = true;
  else if (dual === '0' || dual === 'false') out.dualScript = false;

  const ratio = searchParams.get('ratio')?.trim().toLowerCase();
  if (ratio === '16x9' || ratio === '16:9') out.aspectRatio = '16:9';
  else if (ratio === '6x4' || ratio === '6:4') out.aspectRatio = '6:4';
  else if (ratio === 'auto') out.aspectRatio = 'auto';

  const meaning = searchParams.get('meaning')?.trim().toLowerCase();
  if (meaning === '0' || meaning === 'false') out.showMeaning = false;
  else if (meaning === '1' || meaning === 'true') out.showMeaning = true;

  const rawT = searchParams.get('t')?.trim().toLowerCase().replace(/s$/, '');
  if (rawT && /^\d{1,6}$/.test(rawT)) {
    const sec = Number(rawT);
    if (sec >= 1) out.startSec = Math.min(SHARE_MAX_START_SEC, sec);
  }

  const rec = searchParams.get('rec')?.trim();
  if (rec && SHARE_RECORDING_ID_RE.test(rec)) out.recordingId = rec;

  const rawIdx = searchParams.get('i')?.trim();
  if (rawIdx && /^\d{1,3}$/.test(rawIdx)) {
    const idx = Number(rawIdx);
    if (idx > 0 && idx < 200) out.slideIndex = idx;
  }
  return out;
}

export function buildBhajanShareUrl(
  baseUrl: string,
  params: {
    bhajanId: string;
    mode?: 'stream' | 'projector';
    script?: string;
    play?: boolean;
    view?: ShareViewState | null;
  },
): string {
  const sp = new URLSearchParams();
  sp.set('bhajan', params.bhajanId);
  if (params.mode === 'projector') sp.set('mode', 'projector');
  const script = params.view?.script || params.script;
  if (script && script !== 'auto') sp.set('script', script);
  sp.set('play', params.play === false ? '0' : '1');
  appendShareViewParams(sp, params.view ? { ...params.view, slideIndex: null } : null);
  return `${normalizeShareBaseUrl(baseUrl)}/?${sp.toString()}`;
}

export function buildInlinePlaylistShareUrl(
  baseUrl: string,
  params: {
    title: string;
    bhajanIds: readonly string[];
    mode?: 'stream' | 'projector';
    play?: boolean;
    view?: ShareViewState | null;
  },
): string {
  const sp = new URLSearchParams();
  sp.set('playlist', params.bhajanIds.slice(0, 25).join(','));
  if (params.title.trim()) sp.set('title', params.title.trim().slice(0, 120));
  if (params.mode === 'projector') sp.set('mode', 'projector');
  if (params.view?.script && params.view.script !== 'auto') sp.set('script', params.view.script);
  if (params.play === false) sp.set('play', '0');
  appendShareViewParams(sp, params.view);
  return `${normalizeShareBaseUrl(baseUrl)}/?${sp.toString()}`;
}

export function buildSharedPlaylistUrl(
  baseUrl: string,
  params: {
    shareId: string;
    mode?: 'stream' | 'projector';
    play?: boolean;
    view?: ShareViewState | null;
  },
): string {
  const sp = new URLSearchParams();
  sp.set('sharedList', params.shareId);
  if (params.mode === 'projector') sp.set('mode', 'projector');
  if (params.view?.script && params.view.script !== 'auto') sp.set('script', params.view.script);
  if (params.play === false) sp.set('play', '0');
  appendShareViewParams(sp, params.view);
  return `${normalizeShareBaseUrl(baseUrl)}/?${sp.toString()}`;
}

export function buildSessionShareUrl(
  baseUrl: string,
  params: { shareToken: string },
): string {
  const sp = new URLSearchParams();
  sp.set('sessionShare', params.shareToken);
  return `${normalizeShareBaseUrl(baseUrl)}/?${sp.toString()}`;
}

export function buildCenterDeepLinkUrl(
  baseUrl: string,
  params: { centerId: string; sessionId?: string; teamInviteCode?: string },
): string {
  const sp = new URLSearchParams();
  sp.set('center', params.centerId);
  if (params.sessionId) sp.set('session', params.sessionId);
  if (params.teamInviteCode) sp.set('teamInvite', params.teamInviteCode);
  return `${normalizeShareBaseUrl(baseUrl)}/?${sp.toString()}`;
}

export interface ParsedBhajanLineRefrain {
  /** Lyric line with trailing `[ First Line ... ]` / `(2)` annotations removed. */
  coreLine: string;
  /** Extracted refrain cue text inside `[ ... ]` or `( ... )` when present (e.g. `"Govinda Bolo"`). */
  refrainCue: string | null;
  /** Explicit repeat count when `(2)` / `(3)` / `(2x)` is present, else `1`. */
  repeatMultiplier: number;
}

const BRACKET_REFRAIN_RE = /\s*[\[(]\s*([^\]\)]+?)\s*(?:\.{2,3}|…)\s*[\])]\s*$/;
const REPEAT_MULTIPLIER_RE = /\s*[\[(]\s*(\d)\s*[x×]?\s*[\])]\s*$/i;

/**
 * Separates a bhajan lyric line from common Sai catalog performance cues:
 * - Bracketed/parenthesized refrain returns: `"Zohrashtra ... Naam Bolo [ Govinda Bolo ... ]"`
 * - Explicit repeat multipliers: `"Namah Shivaya Namah Shivaya (2)"`
 */
export function parseBhajanLineRefrain(rawLine: string): ParsedBhajanLineRefrain {
  let working = String(rawLine || '').trim();
  let refrainCue: string | null = null;
  let repeatMultiplier = 1;

  const refrainMatch = working.match(BRACKET_REFRAIN_RE);
  if (refrainMatch) {
    refrainCue = refrainMatch[1].trim() || null;
    working = working.slice(0, refrainMatch.index).trim();
  }

  const repeatMatch = working.match(REPEAT_MULTIPLIER_RE);
  if (repeatMatch) {
    const parsed = Number.parseInt(repeatMatch[1], 10);
    if (Number.isFinite(parsed) && parsed >= 2 && parsed <= 8) {
      repeatMultiplier = parsed;
    }
    working = working.slice(0, repeatMatch.index).trim();
  }

  return {
    coreLine: working,
    refrainCue,
    repeatMultiplier,
  };
}

/** Parses `"MM:SS.xx"`, `"H:MM:SS.xx"`, or numeric seconds cleanly into float seconds. */
export function parseSyncTimestampToSec(raw: string | number): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw : Number.NaN;
  }
  const s = String(raw || '').trim();
  if (!s) return Number.NaN;
  if (s.includes(':')) {
    const parts = s.split(':').map((p) => Number.parseFloat(p.trim()));
    if (parts.some((n) => !Number.isFinite(n) || n < 0)) return Number.NaN;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return Number.NaN;
  }
  const num = Number.parseFloat(s);
  return Number.isFinite(num) && num >= 0 ? num : Number.NaN;
}

/**
 * Guards against highlighting with a mismatched recording version or a corrupted timeline
 * (e.g. `MM:SS` mistakenly serialized as decimal seconds).
 */
export function isSyncTimelineCompatibleWithAudio(
  timeline: { durationSec?: number; lines?: ReadonlyArray<{ startSec: number; endSec: number }> } | null | undefined,
  audioDurationSec?: number,
): boolean {
  if (!timeline?.lines || timeline.lines.length === 0) return false;
  if (
    typeof audioDurationSec === 'number' &&
    Number.isFinite(audioDurationSec) &&
    audioDurationSec > 10 &&
    typeof timeline.durationSec === 'number' &&
    Number.isFinite(timeline.durationSec) &&
    timeline.durationSec > 10
  ) {
    if (Math.abs(timeline.durationSec - audioDurationSec) > Math.max(10, audioDurationSec * 0.08)) {
      return false;
    }
  }
  // Sanity-check that no individual sung span is an impossible minute-jump blob (> 35s)
  for (const row of timeline.lines) {
    if (!Number.isFinite(row.startSec) || !Number.isFinite(row.endSec) || row.endSec < row.startSec) {
      return false;
    }
    if (row.endSec - row.startSec > 35) {
      return false;
    }
  }
  return true;
}

/**
 * Given a forced-alignment `LyricSyncTimeline` and current audio playback time in seconds,
 * returns the active 0-based non-empty lyric line index, or `-1` when outside timed spans
 * or when the timeline does not match the active audio duration.
 */
export function findActiveSyncLineIndex(
  timeline:
    | { durationSec?: number; lines?: ReadonlyArray<{ lineIdx: number; startSec: number; endSec: number }> }
    | null
    | undefined,
  currentSec: number,
  audioDurationSec?: number,
): number {
  if (!isSyncTimelineCompatibleWithAudio(timeline, audioDurationSec)) {
    return -1;
  }
  const lines = timeline!.lines!;
  if (!Number.isFinite(currentSec) || currentSec < 0) {
    return -1;
  }

  // Exact chronological containment: prefer the LATEST span whose startSec <= currentSec + 0.08
  // so touching boundaries (prev.endSec === next.startSec) transition cleanly to the next line.
  let matchedIdx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const row = lines[i];
    if (currentSec + 0.08 >= row.startSec && currentSec < row.endSec) {
      matchedIdx = row.lineIdx;
    }
  }
  if (matchedIdx >= 0) return matchedIdx;

  // Brief inter-phrase gap (e.g. instrumental breath between chorus and next line):
  // hold the most recently completed line for up to 2.5s.
  let latestIdx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const row = lines[i];
    if (currentSec >= row.startSec && currentSec - row.endSec <= 2.5) {
      latestIdx = row.lineIdx;
    }
  }
  return latestIdx;
}

/**
 * Maps a global 0-based non-empty lyric line index to the corresponding 0-based slide part index
 * (`Part 1`, `Part 2`, ...) when a long bhajan is split across multiple projector slides.
 */
export function resolveSlidePartForLine(
  totalNonEmptyLines: number,
  activeLineIdx: number,
  maxLinesPerPart = 12,
): number {
  if (activeLineIdx < 0 || totalNonEmptyLines <= maxLinesPerPart) return 0;
  const partCount = Math.ceil(totalNonEmptyLines / maxLinesPerPart);
  const perPart = Math.ceil(totalNonEmptyLines / partCount);
  return Math.min(partCount - 1, Math.floor(activeLineIdx / Math.max(1, perPart)));
}

export interface ProjectorPageLineOffsets {
  pageStartLineIdx: number;
  columnStartLineIndices: number[];
  secondaryStartLineIdx: number;
  pageNonEmptyCount: number;
}

/**
 * Computes global 0-based non-empty line index offsets for every page and column
 * in a `resolveProjectorLyricsPlan` result so multi-column and paginated slides
 * highlight only the matching line.
 */
export function computeProjectorPageLineOffsets(
  pages: ReadonlyArray<{
    primaryColumns: ReadonlyArray<readonly string[]>;
    secondaryLines?: readonly string[] | null;
  }>,
): ProjectorPageLineOffsets[] {
  let primaryCursor = 0;
  let secondaryCursor = 0;
  return pages.map((page) => {
    const pageStartLineIdx = primaryCursor;
    const columnStartLineIndices: number[] = [];
    for (const col of page.primaryColumns) {
      columnStartLineIndices.push(primaryCursor);
      for (const line of col) {
        if (line.trim().length > 0) {
          primaryCursor += 1;
        }
      }
    }
    const pageNonEmptyCount = primaryCursor - pageStartLineIdx;
    const secondaryStartLineIdx = secondaryCursor;
    for (const line of page.secondaryLines ?? []) {
      if (line.trim().length > 0) {
        secondaryCursor += 1;
      }
    }
    return {
      pageStartLineIdx,
      columnStartLineIndices,
      secondaryStartLineIdx,
      pageNonEmptyCount,
    };
  });
}

/**
 * Maps a global 0-based non-empty lyric line index to the exact 0-based page index
 * inside a `resolveProjectorLyricsPlan` result.
 */
export function resolveProjectorPartForSyncLine(
  pages: ReadonlyArray<{
    primaryColumns: ReadonlyArray<readonly string[]>;
    secondaryLines?: readonly string[] | null;
  }>,
  activeLineIdx: number,
): number {
  if (activeLineIdx < 0 || pages.length <= 1) return 0;
  const offsets = computeProjectorPageLineOffsets(pages);
  for (let i = 0; i < offsets.length; i += 1) {
    const { pageStartLineIdx, pageNonEmptyCount } = offsets[i];
    if (
      activeLineIdx >= pageStartLineIdx &&
      activeLineIdx < pageStartLineIdx + pageNonEmptyCount
    ) {
      return i;
    }
  }
  return 0;
}
