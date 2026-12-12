import {
  BUILTIN_DEVOTIONAL_SKETCHES,
  DEFAULT_LIGHT_THEME_ID,
  DEITY_MEDALLION_ASSETS,
  DEVOTIONAL_THEMES,
  buildSessionSlideSequence,
  createDefaultSessionBlueprint,
  formatDualPitchLabel,
  formatLyricsSetLabel,
  getOccasionPackById,
  getSlideSafeInset,
  getSlideTemplateById,
  pickDefaultDeityMedallion,
  pickPreferredLyricsSetIndex,
  resolveBhajanLyricsSets,
  resolveBlueprintOccasionPack,
  resolveSecondaryScriptIndex,
  resolveSwamiFrameShape,
  type Bhajan,
  type BhajanIndexEntry,
  type DevotionalSketchAsset,
  type DevotionalThemeDefinition,
  type DevotionalThemeId,
  type OccasionThemePack,
  type PreferredScriptPreference,
  type SessionDeckBlueprint,
  type SessionSlideRole,
  type SetlistItem,
  type SwamiPortraitFrameShape,
} from '@bhajami/shared';

export const GUEST_MAX_SLIDESHOWS = 3;
export const SIGNED_IN_MAX_SLIDESHOWS = 5;

export interface MakeSlidesDeckConfig {
  title: string;
  themeId: DevotionalThemeId;
  templateId?: string | null;
  occasionPackId?: string | null;
  blueprint?: SessionDeckBlueprint;
  preferredScript: PreferredScriptPreference;
  dualScript: boolean;
  showMeaning: boolean;
  aspectRatio: '16:9' | '6:4';
}

export interface SavedSlideDeck extends MakeSlidesDeckConfig {
  id: string;
  items: SetlistItem[];
  updatedAt: string;
}

export interface MakeSlidesExportItem {
  item: SetlistItem;
  bhajan: Bhajan | null;
  entry?: BhajanIndexEntry | null;
}

export interface PlannedNextCue {
  title: string;
  singerLabel?: string;
  keyLabel?: string;
}

export interface PlannedExportSlide {
  bhajanId: string;
  slideRole: SessionSlideRole;
  bhajanNumber?: number;
  title: string;
  subtitle: string;
  beatLabel?: string;
  singerLabel?: string;
  keyLabel?: string;
  singerKeyLabel: string;
  primaryScriptLabel: string;
  primaryLines: string[];
  secondaryScriptLabel?: string;
  secondaryLines?: string[];
  meaning?: string;
  partLabel?: string;
  sketchId?: string | null;
  customImageDataUrl?: string | null;
  showOmCenterpiece?: boolean;
  swamiPortraitUrl?: string | null;
  swamiSide?: 'left' | 'right';
  swamiFrameShape?: SwamiPortraitFrameShape;
  etiquetteBannerText?: string | null;
  nextCue: PlannedNextCue | null;
}

export interface MakeSlidesExportPlan {
  theme: DevotionalThemeDefinition;
  occasionPack: OccasionThemePack | null;
  cover: {
    title: string;
    subtitle: string;
    lineupLines: string[];
  };
  slides: PlannedExportSlide[];
}

const MAX_NON_EMPTY_LINES_PER_SLIDE = 12;

/** Returns the maximum number of Make Slides decks allowed for guest vs signed-in users. */
export function getSlideshowLimit(isSignedIn: boolean): number {
  return isSignedIn ? SIGNED_IN_MAX_SLIDESHOWS : GUEST_MAX_SLIDESHOWS;
}

/** Returns true when another slideshow deck can be created under the user's quota. */
export function canCreateSlideshow(currentCount: number, isSignedIn: boolean): boolean {
  return currentCount < getSlideshowLimit(isSignedIn);
}

/** Creates a fresh `SavedSlideDeck` entry with safe devotional defaults. */
export function createEmptySlideDeck(
  index: number,
  defaults?: Partial<MakeSlidesDeckConfig>,
): SavedSlideDeck {
  return {
    id: `deck_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title: index <= 1 ? 'Sai Bhajan Session Slides' : `Sai Bhajan Slides ${index}`,
    themeId: defaults?.themeId ?? DEFAULT_LIGHT_THEME_ID,
    templateId: defaults?.templateId ?? null,
    occasionPackId: defaults?.occasionPackId ?? 'auto',
    blueprint: defaults?.blueprint ?? createDefaultSessionBlueprint({ occasionPackId: defaults?.occasionPackId ?? 'auto' }),
    preferredScript: defaults?.preferredScript ?? 'roman',
    dualScript: defaults?.dualScript ?? false,
    showMeaning: defaults?.showMeaning ?? false,
    aspectRatio: defaults?.aspectRatio ?? '16:9',
    items: [],
    updatedAt: new Date().toISOString(),
  };
}

function hex6(color: string): string {
  const clean = (color || '').replace(/^#/, '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return clean.toUpperCase();
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return clean
      .split('')
      .map((c) => `${c}${c}`)
      .join('')
      .toUpperCase();
  }
  return 'F8F6F0';
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveBeatLabel(
  item: SetlistItem,
  bhajan: Bhajan | null,
  entry?: BhajanIndexEntry | null,
): string | undefined {
  const raw = (bhajan?.beat ?? entry?.beat ?? bhajan?.tala ?? item.beat ?? '').trim();
  return raw ? `Beat: ${raw}` : undefined;
}

function resolveSingerLabel(item: SetlistItem): string | undefined {
  const raw = item.singerLabel?.trim();
  return raw ? `Lead: ${raw}` : undefined;
}

function resolveKeyLabel(item: SetlistItem, bhajan: Bhajan | null): string | undefined {
  const pitchRaw =
    item.customPitch?.trim() ||
    (item.voice === 'ladies'
      ? bhajan?.ladiesPitch?.raw
      : item.voice === 'gents'
        ? bhajan?.gentsPitch?.raw
        : '') ||
    '';
  if (!pitchRaw) return undefined;
  const formatted = formatDualPitchLabel(pitchRaw) || pitchRaw;
  return `Key: ${formatted}`;
}

function formatSingerAndKey(item: SetlistItem, bhajan: Bhajan | null): string {
  return [resolveSingerLabel(item), resolveKeyLabel(item, bhajan)]
    .filter((v): v is string => Boolean(v))
    .join('  ·  ');
}

function splitLinesForSlides(lines: readonly string[]): string[][] {
  const clean = [...lines];
  const nonEmptyTotal = clean.filter((l) => l.trim().length > 0).length;
  if (nonEmptyTotal <= MAX_NON_EMPTY_LINES_PER_SLIDE) {
    return [clean];
  }

  const chunks: string[][] = [];
  let current: string[] = [];
  let nonEmptyInChunk = 0;

  for (let i = 0; i < clean.length; i++) {
    const line = clean[i];
    const isBlank = line.trim().length === 0;
    if (!isBlank && nonEmptyInChunk >= MAX_NON_EMPTY_LINES_PER_SLIDE) {
      while (current.length > 0 && current[current.length - 1].trim() === '') {
        current.pop();
      }
      chunks.push(current);
      current = [];
      nonEmptyInChunk = 0;
    }
    if (current.length === 0 && isBlank) continue;
    current.push(line);
    if (!isBlank) nonEmptyInChunk++;
  }

  while (current.length > 0 && current[current.length - 1].trim() === '') {
    current.pop();
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks.length > 0 ? chunks : [clean];
}

function resolveThemeDefinition(themeId: DevotionalThemeId): DevotionalThemeDefinition {
  return (
    DEVOTIONAL_THEMES.find((t) => t.id === themeId) ||
    DEVOTIONAL_THEMES.find((t) => t.id === DEFAULT_LIGHT_THEME_ID) ||
    DEVOTIONAL_THEMES[0]
  );
}

function normalizeMatchText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function isRefrainLine(line: string, bhajanTitle: string): boolean {
  const cleanLine = normalizeMatchText(line);
  const cleanTitle = normalizeMatchText(bhajanTitle);
  if (!cleanLine || !cleanTitle || cleanTitle.length < 6) return false;
  return cleanLine === cleanTitle || cleanLine.startsWith(cleanTitle) || cleanTitle.startsWith(cleanLine);
}

/**
 * Computes an auto-fitted `.pptx` lyrics font size (`13`–`22` pt) based on non-empty
 * line count, longest line length, artwork column, meaning box, and aspect ratio.
 */
export function computePptxLyricsFontSize(params: {
  lines: readonly string[];
  dualScript: boolean;
  hasArtwork: boolean;
  hasMeaning: boolean;
  isWide: boolean;
}): number {
  const nonEmpty = params.lines.map((l) => l.trim()).filter(Boolean);
  const lineCount = nonEmpty.length;
  const maxLen = nonEmpty.reduce((acc, line) => Math.max(acc, line.length), 0);

  let pt = 21;
  if (lineCount >= 11) pt = 14.5;
  else if (lineCount >= 9) pt = 16;
  else if (lineCount >= 7) pt = 18;
  else if (lineCount >= 5) pt = 19.5;

  if (maxLen > 58) pt -= 3;
  else if (maxLen > 46) pt -= 2;
  else if (maxLen > 38) pt -= 1;

  if (params.dualScript) pt -= 2;
  if (params.hasMeaning) pt -= 1;
  if (!params.isWide) pt -= 1;
  if (params.hasArtwork && params.dualScript) pt -= 1;

  return Math.max(13, Math.min(22, Math.round(pt)));
}

/**
 * Builds a deterministic, split-aware slide deck plan supporting full Session Blueprints
 * (Title -> First Nations -> Opening Prayers -> Bhajans -> Closing Prayers), beat-only
 * metadata, `Next:` chips, and alternating Left/Right Swami Darshan cutouts.
 */
export function buildMakeSlidesExportPlan(
  config: MakeSlidesDeckConfig,
  entries: readonly MakeSlidesExportItem[],
): MakeSlidesExportPlan {
  const theme = resolveThemeDefinition(config.themeId);
  const deckTitle = config.title.trim() || 'Sai Bhajan Session Slides';

  const occasionPack: OccasionThemePack | null = config.blueprint
    ? resolveBlueprintOccasionPack(config.blueprint, deckTitle)
    : config.occasionPackId
      ? getOccasionPackById(config.occasionPackId) ??
        resolveBlueprintOccasionPack(
          createDefaultSessionBlueprint({ occasionPackId: config.occasionPackId }),
          deckTitle,
        )
      : null;

  const entryByBhajanId = new Map<string, MakeSlidesExportItem>();
  for (const e of entries) {
    entryByBhajanId.set(e.item.bhajanId, e);
    if (e.item.slotId) entryByBhajanId.set(`slot:${e.item.slotId}`, e);
  }

  const compiledItems: SetlistItem[] = config.blueprint
    ? buildSessionSlideSequence({
        deckTitle,
        blueprint: config.blueprint,
        bhajanItems: entries.map((e) => e.item),
        resolveBhajanMeta: (item) => {
          const match =
            (item.slotId ? entryByBhajanId.get(`slot:${item.slotId}`) : undefined) ??
            entryByBhajanId.get(item.bhajanId);
          const bhajan = match?.bhajan ?? null;
          const entry = match?.entry ?? null;
          const pitchRaw =
            item.customPitch?.trim() ||
            (item.voice === 'ladies'
              ? bhajan?.ladiesPitch?.raw
              : item.voice === 'gents'
                ? bhajan?.gentsPitch?.raw
                : '') ||
            '';
          return {
            title: bhajan?.title || entry?.title || item.titleFallback || item.bhajanId,
            singerLabel: item.singerLabel?.trim(),
            keyLabel: pitchRaw,
          };
        },
      })
    : entries.map((e) => e.item);

  const lineupLines = entries.map(({ item, bhajan, entry }, idx) => {
    const title = bhajan?.title || entry?.title || item.titleFallback || item.bhajanId;
    const beatLabel = resolveBeatLabel(item, bhajan, entry);
    const singerLabel = resolveSingerLabel(item);
    const keyLabel = resolveKeyLabel(item, bhajan);
    const meta = [beatLabel, singerLabel, keyLabel].filter(Boolean).join(' · ');
    return meta ? `${idx + 1}. ${title} — ${meta}` : `${idx + 1}. ${title}`;
  });

  const slides: PlannedExportSlide[] = [];

  for (let idx = 0; idx < compiledItems.length; idx++) {
    const item = compiledItems[idx];
    const slideRole: SessionSlideRole = item.slideRole ?? 'bhajan';
    const isSessionSpecial = item.bhajanId.startsWith('session:') || slideRole !== 'bhajan';
    const matched =
      !isSessionSpecial
        ? (item.slotId ? entryByBhajanId.get(`slot:${item.slotId}`) : undefined) ??
          entryByBhajanId.get(item.bhajanId)
        : undefined;
    const bhajan = matched?.bhajan ?? null;
    const entry = matched?.entry ?? null;

    if (slideRole === 'title') {
      slides.push({
        bhajanId: item.bhajanId,
        slideRole: 'title',
        title: item.titleFallback || deckTitle,
        subtitle: item.subtitle || `${entries.length} ${entries.length === 1 ? 'Bhajan' : 'Bhajans'}`,
        singerKeyLabel: '',
        primaryScriptLabel: 'Title',
        primaryLines: lineupLines,
        showOmCenterpiece: item.showOmCenterpiece !== false,
        swamiPortraitUrl: item.swamiPortraitUrl ?? null,
        swamiSide: item.swamiSide ?? 'right',
        swamiFrameShape:
          item.swamiFrameShape ??
          resolveSwamiFrameShape(idx, config.blueprint?.swamiFrameMode ?? 'auto-variety'),
        sketchId: item.sketchId,
        nextCue: item.nextCueOverride
          ? {
              title: item.nextCueOverride.title,
              ...(item.nextCueOverride.singerLabel ? { singerLabel: `Lead: ${item.nextCueOverride.singerLabel}` } : {}),
              ...(item.nextCueOverride.customPitch ? { keyLabel: `Key: ${item.nextCueOverride.customPitch}` } : {}),
            }
          : null,
      });
      continue;
    }

    if (slideRole === 'first_nations' || slideRole === 'opening_prayer' || slideRole === 'closing_prayer') {
      const nextCue: PlannedNextCue | null = item.nextCueOverride
        ? {
            title: item.nextCueOverride.title,
            ...(item.nextCueOverride.singerLabel
              ? { singerLabel: `Lead: ${item.nextCueOverride.singerLabel}` }
              : {}),
            ...(item.nextCueOverride.customPitch
              ? { keyLabel: `Key: ${item.nextCueOverride.customPitch}` }
              : {}),
          }
        : null;
      slides.push({
        bhajanId: item.bhajanId,
        slideRole,
        title: item.titleFallback || 'Prayer',
        subtitle: item.subtitle || '',
        singerKeyLabel: '',
        primaryScriptLabel: 'Session',
        primaryLines: item.customLyrics ?? [],
        ...(config.showMeaning && item.notes ? { meaning: item.notes } : {}),
        ...(item.notes && slideRole !== 'first_nations' ? { meaning: item.notes } : {}),
        showOmCenterpiece: Boolean(item.showOmCenterpiece),
        swamiPortraitUrl: item.swamiPortraitUrl ?? null,
        swamiSide: item.swamiSide ?? 'right',
        swamiFrameShape:
          item.swamiFrameShape ??
          resolveSwamiFrameShape(idx, config.blueprint?.swamiFrameMode ?? 'auto-variety'),
        etiquetteBannerText: item.etiquetteBannerText ?? null,
        sketchId: item.sketchId,
        nextCue,
      });
      continue;
    }

    const title = bhajan?.title || entry?.title || item.titleFallback || item.bhajanId;
    const beatLabel = resolveBeatLabel(item, bhajan, entry);
    const singerLabel = resolveSingerLabel(item);
    const keyLabel = resolveKeyLabel(item, bhajan);
    const subtitle = [beatLabel, singerLabel, keyLabel].filter(Boolean).join(' · ');
    const singerKeyLabel = formatSingerAndKey(item, bhajan);

    let nextCue: PlannedNextCue | null = null;
    if (item.nextCueOverride !== undefined) {
      nextCue = item.nextCueOverride
        ? {
            title: item.nextCueOverride.title,
            ...(item.nextCueOverride.singerLabel
              ? { singerLabel: `Lead: ${item.nextCueOverride.singerLabel}` }
              : {}),
            ...(item.nextCueOverride.customPitch
              ? { keyLabel: `Key: ${item.nextCueOverride.customPitch}` }
              : {}),
          }
        : null;
    } else {
      const nextItem = idx + 1 < compiledItems.length ? compiledItems[idx + 1] : null;
      if (nextItem) {
        const nextMatch =
          (nextItem.slotId ? entryByBhajanId.get(`slot:${nextItem.slotId}`) : undefined) ??
          entryByBhajanId.get(nextItem.bhajanId);
        nextCue = {
          title:
            nextMatch?.bhajan?.title ||
            nextMatch?.entry?.title ||
            nextItem.titleFallback ||
            nextItem.bhajanId,
          ...(resolveSingerLabel(nextItem) ? { singerLabel: resolveSingerLabel(nextItem) } : {}),
          ...(resolveKeyLabel(nextItem, nextMatch?.bhajan ?? null)
            ? { keyLabel: resolveKeyLabel(nextItem, nextMatch?.bhajan ?? null) }
            : {}),
        };
      }
    }

    const customLines = Array.isArray(item.customLyrics)
      ? item.customLyrics.filter((l) => typeof l === 'string')
      : [];
    const rawLyricsSets =
      customLines.some((l) => l.trim().length > 0)
        ? [
            {
              script: 'roman' as const,
              language: item.customLyricsScript || bhajan?.language || 'Session Lyrics',
              lines: customLines,
            },
            ...(bhajan?.lyricsSets ?? []),
          ]
        : bhajan?.lyricsSets ?? [];

    const resolvedSets = resolveBhajanLyricsSets({
      lyricsSets: rawLyricsSets,
      language: bhajan?.language ?? entry?.language ?? null,
    });

    const primaryIdx = pickPreferredLyricsSetIndex(
      resolvedSets,
      item.preferredScript ?? config.preferredScript,
    );
    const primarySet = resolvedSets[primaryIdx] ?? resolvedSets[0] ?? null;

    const secondaryIdx = config.dualScript
      ? resolveSecondaryScriptIndex(resolvedSets, primaryIdx, config.preferredScript)
      : null;
    const secondarySet =
      secondaryIdx !== null && secondaryIdx !== primaryIdx
        ? resolvedSets[secondaryIdx] ?? null
        : null;

    const primaryChunks = splitLinesForSlides(primarySet?.lines ?? []);
    const secondaryChunks = secondarySet ? splitLinesForSlides(secondarySet.lines) : [];
    const totalParts = Math.max(1, primaryChunks.length);

    for (let partIdx = 0; partIdx < totalParts; partIdx++) {
      const primaryLines = primaryChunks[partIdx] ?? [];
      const secondaryLines = secondarySet
        ? totalParts === secondaryChunks.length
          ? secondaryChunks[partIdx]
          : partIdx === 0
            ? secondarySet.lines
            : undefined
        : undefined;

      slides.push({
        bhajanId: item.bhajanId,
        slideRole: 'bhajan',
        ...(typeof item.bhajanNumber === 'number' ? { bhajanNumber: item.bhajanNumber } : {}),
        title,
        subtitle,
        ...(beatLabel ? { beatLabel } : {}),
        ...(singerLabel ? { singerLabel } : {}),
        ...(keyLabel ? { keyLabel } : {}),
        singerKeyLabel,
        primaryScriptLabel: primarySet ? formatLyricsSetLabel(primarySet, 'full') : 'Lyrics',
        primaryLines:
          primaryLines.length > 0
            ? primaryLines
            : ['(Lyrics not added yet — view in bhaJamISai Studio)'],
        ...(secondarySet && secondaryLines && secondaryLines.length > 0
          ? {
              secondaryScriptLabel: formatLyricsSetLabel(secondarySet, 'full'),
              secondaryLines,
            }
          : {}),
        ...(config.showMeaning && bhajan?.meaning?.trim() && partIdx === totalParts - 1
          ? { meaning: bhajan.meaning.trim() }
          : {}),
        ...(totalParts > 1 ? { partLabel: `Part ${partIdx + 1} of ${totalParts}` } : {}),
        ...(item.sketchId !== undefined ? { sketchId: item.sketchId } : {}),
        ...(item.customImageDataUrl ? { customImageDataUrl: item.customImageDataUrl } : {}),
        swamiPortraitUrl: item.swamiPortraitUrl ?? null,
        swamiSide: item.swamiSide ?? 'right',
        swamiFrameShape:
          item.swamiFrameShape ??
          resolveSwamiFrameShape(idx, config.blueprint?.swamiFrameMode ?? 'auto-variety'),
        etiquetteBannerText: item.etiquetteBannerText ?? null,
        nextCue,
      });
    }
  }

  return {
    theme,
    occasionPack,
    cover: {
      title: deckTitle,
      subtitle: `${entries.length} ${entries.length === 1 ? 'Bhajan' : 'Bhajans'} · Generated with bhaJamISai`,
      lineupLines,
    },
    slides,
  };
}

async function fetchImageAsDataUrl(url: string): Promise<string | null> {
  if (!url) return null;
  if (url.startsWith('data:image/')) return url;
  try {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () =>
        resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/**
 * Generates and downloads a richly styled, fully editable `.pptx` session deck
 * compatible with Google Slides, Canva import, PowerPoint, and Apple Keynote.
 */
export async function exportDeckToPptx(
  config: MakeSlidesDeckConfig,
  entries: readonly MakeSlidesExportItem[],
  sketchPool: readonly DevotionalSketchAsset[] = BUILTIN_DEVOTIONAL_SKETCHES,
): Promise<string> {
  const plan = buildMakeSlidesExportPlan(config, entries);
  const PptxGenJS = (await import('pptxgenjs')).default;
  const pptx = new PptxGenJS();

  const isWide = config.aspectRatio === '16:9';
  if (isWide) {
    pptx.layout = 'LAYOUT_WIDE';
  } else {
    pptx.defineLayout({ name: 'BHAJAMI_6X4', width: 10, height: 6.667 });
    pptx.layout = 'BHAJAMI_6X4';
  }

  const slideW = isWide ? 13.333 : 10;
  const slideH = isWide ? 7.5 : 6.667;
  const pack = plan.occasionPack;
  const activeTemplate = !pack ? getSlideTemplateById(config.templateId) : null;
  const safeInset = getSlideSafeInset(pack, activeTemplate);
  const marginL = +(slideW * (safeInset.leftPct / 100)).toFixed(2);
  const marginR = +(slideW * (safeInset.rightPct / 100)).toFixed(2);
  const marginT = +(slideH * (safeInset.topPct / 100)).toFixed(2);
  const marginB = +(slideH * (safeInset.bottomPct / 100)).toFixed(2);
  const innerW = +(slideW - marginL - marginR).toFixed(2);
  const innerH = +(slideH - marginT - marginB).toFixed(2);

  const bgHex = hex6(pack?.surfaceHex ?? activeTemplate?.cardBgHex ?? plan.theme.bg);
  const surfaceHex = hex6(pack?.surfaceHex ?? activeTemplate?.cardBgHex ?? plan.theme.surface);
  const inkHex = hex6(pack?.textHex ?? activeTemplate?.textHex ?? plan.theme.text);
  const mutedHex = hex6(pack?.mutedHex ?? activeTemplate?.mutedHex ?? plan.theme.textMuted);
  const accentHex = hex6(pack?.accentHex ?? activeTemplate?.accentHex ?? plan.theme.accent);
  const borderHex = hex6(pack ? pack.accentHex : plan.theme.border);
  const chipBgHex = hex6(pack?.chipBgHex ?? surfaceHex);
  const chipTextHex = hex6(pack?.chipTextHex ?? inkHex);
  const badgeBgHex = hex6(pack?.badgeBgHex ?? accentHex);
  const badgeTextHex = hex6(pack?.badgeTextHex ?? 'FFFFFF');
  const isDarkPack = (pack?.scheme ?? activeTemplate?.scheme ?? plan.theme.scheme) === 'dark';

  const imgCache = new Map<string, string | null>();
  const getCachedImage = async (url?: string | null): Promise<string | null> => {
    if (!url) return null;
    if (!imgCache.has(url)) {
      imgCache.set(url, await fetchImageAsDataUrl(url));
    }
    return imgCache.get(url) ?? null;
  };

  const legacyTplBg = activeTemplate?.backgroundUrl
    ? await getCachedImage(activeTemplate.backgroundUrl)
    : null;

  const resolveBgForRole = async (role: SessionSlideRole): Promise<string | null> => {
    if (pack) {
      const targetUrl =
        role === 'title' || role === 'first_nations'
          ? pack.coverBgUrl
          : role === 'opening_prayer' || role === 'closing_prayer'
            ? pack.prayerBgUrl
            : pack.bhajanBgUrl;
      return getCachedImage(targetUrl);
    }
    return legacyTplBg;
  };

  pptx.title = plan.cover.title;
  pptx.author = 'bhaJamISai';
  pptx.company = 'bhaJamISai';

  const resolvedPool = sketchPool.length > 0 ? sketchPool : BUILTIN_DEVOTIONAL_SKETCHES;
  const fallbackSketch = resolvedPool[0];
  const hasExplicitTitleSlide = plan.slides.some((s) => s.slideRole === 'title');

  // If no Session Blueprint title slide exists (legacy mode), emit classic lineup cover slide
  if (!hasExplicitTitleSlide) {
    const cover = pptx.addSlide();
    const coverBgData = await resolveBgForRole('title');
    cover.background = coverBgData ? { data: coverBgData } : { color: bgHex };
    cover.addShape('rect', {
      x: 0,
      y: 0,
      w: slideW,
      h: 0.08,
      fill: { color: accentHex },
      line: { type: 'none' },
    });
    cover.addText('ॐ  Sai Bhajan Session', {
      x: 0.75,
      y: 0.52,
      w: slideW - 1.5,
      h: 0.36,
      fontSize: 13,
      bold: true,
      fontFace: 'Calibri',
      color: accentHex,
    });
    cover.addText(plan.cover.title, {
      x: 0.75,
      y: 0.94,
      w: slideW - 1.5,
      h: 0.8,
      fontSize: 30,
      bold: true,
      fontFace: 'Georgia',
      color: inkHex,
    });
    cover.addText(plan.cover.subtitle, {
      x: 0.75,
      y: 1.76,
      w: slideW - 1.5,
      h: 0.36,
      fontSize: 12.5,
      fontFace: 'Calibri',
      color: mutedHex,
    });
    if (plan.cover.lineupLines.length > 0) {
      cover.addShape('roundRect', {
        x: 0.75,
        y: 2.3,
        w: slideW - 1.5,
        h: slideH - 2.85,
        fill: { color: surfaceHex, transparency: pack ? 20 : 0 },
        line: { color: borderHex, pt: 0.9 },
        rectRadius: 0.06,
      });
      cover.addText(plan.cover.lineupLines.slice(0, 14).join('\n'), {
        x: 1.05,
        y: 2.48,
        w: slideW - 2.0,
        h: slideH - 3.2,
        fontSize: plan.cover.lineupLines.length > 8 ? 13 : 15.5,
        fontFace: 'Calibri',
        color: inkHex,
        valign: 'top',
        paraSpaceAfter: 6,
      });
    }
  }

  const drawNextChipTopLeft = (
    slide: ReturnType<typeof pptx.addSlide>,
    cue: PlannedNextCue,
    currentLeadKey?: string,
  ) => {
    const chipW = Math.min(isWide ? 4.35 : 3.6, +(innerW * 0.45).toFixed(2));
    const chipX = marginL + 0.04;
    const chipY = marginT + 0.02;
    const hasCurrent = Boolean(currentLeadKey);
    const chipH = hasCurrent ? 0.72 : 0.54;
    const trimmedTitle =
      cue.title.length > 34 ? `${cue.title.slice(0, 31).trimEnd()}…` : cue.title;
    const nextMeta = [cue.singerLabel, cue.keyLabel].filter(Boolean).join('  ·  ');

    slide.addShape('roundRect', {
      x: chipX,
      y: chipY,
      w: chipW,
      h: chipH,
      fill: { color: chipBgHex, transparency: 14 },
      line: { color: accentHex, pt: 0.9 },
      rectRadius: 0.1,
    });

    const runs: Array<{ text: string; options: Record<string, unknown> }> = [
      {
        text: 'NEXT  ',
        options: { bold: true, fontSize: 8.5, color: accentHex },
      },
      {
        text: trimmedTitle,
        options: {
          bold: true,
          fontSize: 10.5,
          color: chipTextHex,
          breakLine: Boolean(nextMeta || hasCurrent),
        },
      },
    ];
    if (nextMeta) {
      runs.push({
        text: nextMeta,
        options: { fontSize: 9, color: mutedHex, breakLine: hasCurrent },
      });
    }
    if (hasCurrent && currentLeadKey) {
      runs.push({
        text: `Now: ${currentLeadKey}`,
        options: { fontSize: 8.5, color: accentHex },
      });
    }
    slide.addText(runs, {
      x: chipX + 0.12,
      y: chipY + 0.04,
      w: chipW - 0.24,
      h: chipH - 0.08,
      fontFace: 'Calibri',
      valign: 'middle',
    });
  };

  for (const s of plan.slides) {
    const slide = pptx.addSlide();
    const bgData = await resolveBgForRole(s.slideRole);
    slide.background = bgData ? { data: bgData } : { color: bgHex };

    const swamiDataUrl = s.swamiPortraitUrl ? await getCachedImage(s.swamiPortraitUrl) : null;
    const swamiSide: 'left' | 'right' = s.swamiSide === 'left' ? 'left' : 'right';

    const swamiFrameShape: SwamiPortraitFrameShape =
      s.swamiFrameShape ?? resolveSwamiFrameShape(0, 'auto-variety');

    const drawFramedSwamiPortrait = (
      dataUrl: string,
      side: 'left' | 'right',
      shape: SwamiPortraitFrameShape = swamiFrameShape,
    ) => {
      const isRoundSquare = shape === 'circle' || shape === 'square';
      const footerReserve = marginB + (s.etiquetteBannerText ? 0.44 : 0.08);
      const topReserve = marginT + (s.nextCue && side === 'left' ? 0.88 : 0.08);
      const availableH = Math.max(1.8, slideH - topReserve - footerReserve);
      const baseH = isRoundSquare ? (isWide ? 2.9 : 2.35) : (isWide ? 3.55 : 2.85);
      const artH = Math.min(baseH, +(availableH * 0.88).toFixed(2));
      const artW = isRoundSquare ? artH : +(artH * 0.85).toFixed(2);
      const artX = side === 'left' ? marginL + 0.08 : slideW - marginR - artW - 0.08;
      const artY = topReserve + Math.max(0, (availableH - artH) / 2);

      const isCircleOrOval = shape === 'circle' || shape === 'oval';
      slide.addShape(isCircleOrOval ? 'ellipse' : 'roundRect', {
        x: artX - 0.05,
        y: artY - 0.05,
        w: artW + 0.1,
        h: artH + 0.1,
        fill: { color: surfaceHex, transparency: 12 },
        line: { color: accentHex, pt: 2.2 },
        ...(isCircleOrOval
          ? {}
          : {
              rectRadius:
                shape === 'arch' ? 0.45 : shape === 'rounded-rect' ? 0.22 : 0.12,
            }),
      });
      slide.addImage({
        data: dataUrl,
        x: artX,
        y: artY,
        w: artW,
        h: artH,
        sizing: { type: 'cover', w: artW, h: artH },
        rounding: isCircleOrOval,
      });
    };

    const drawEtiquetteFooter = (text?: string | null) => {
      if (!text) return;
      const barY = slideH - marginB - 0.36;
      slide.addShape('roundRect', {
        x: marginL + 0.08,
        y: barY,
        w: Math.max(2, innerW - 0.16),
        h: 0.32,
        fill: { color: chipBgHex, transparency: 18 },
        line: { color: borderHex, pt: 0.5 },
        rectRadius: 0.16,
      });
      slide.addText(text, {
        x: marginL + 0.22,
        y: barY,
        w: Math.max(1.8, innerW - 0.44),
        h: 0.32,
        fontSize: 9.5,
        fontFace: 'Calibri',
        color: chipTextHex,
        align: 'center',
        valign: 'middle',
      });
    };

    // 1. Ceremonial Title Slide
    if (s.slideRole === 'title') {
      const hasCutout = Boolean(swamiDataUrl);
      const artReserveW = hasCutout ? (isWide ? 3.3 : 2.7) : 0;
      const textX = marginL + 0.08;
      const textW = Math.max(2.6, innerW - 0.16 - artReserveW);
      const titleTopY = marginT + Math.max(0.35, innerH * 0.12);
      slide.addText('ॐ   Om Sri Sai Ram', {
        x: textX,
        y: titleTopY,
        w: textW,
        h: 0.42,
        fontSize: 15.5,
        bold: true,
        fontFace: 'Calibri',
        color: accentHex,
        align: hasCutout ? 'left' : 'center',
      });
      slide.addText(s.title, {
        x: textX,
        y: titleTopY + 0.52,
        w: textW,
        h: 1.55,
        fontSize: s.title.length > 34 ? 30 : 38,
        bold: true,
        fontFace: 'Georgia',
        color: inkHex,
        align: hasCutout ? 'left' : 'center',
        valign: 'top',
      });
      if (s.subtitle) {
        slide.addText(s.subtitle, {
          x: textX,
          y: titleTopY + 2.15,
          w: textW,
          h: 0.55,
          fontSize: 15,
          fontFace: 'Calibri',
          color: mutedHex,
          align: hasCutout ? 'left' : 'center',
        });
      }
      if (plan.cover.lineupLines.length > 0) {
        const previewLines = plan.cover.lineupLines.slice(0, 6).join('   •   ');
        slide.addText(previewLines, {
          x: textX,
          y: titleTopY + 2.9,
          w: textW,
          h: Math.max(0.9, slideH - marginB - (titleTopY + 2.95)),
          fontSize: 11,
          fontFace: 'Calibri',
          color: mutedHex,
          align: hasCutout ? 'left' : 'center',
          valign: 'top',
        });
      }
      if (swamiDataUrl) drawFramedSwamiPortrait(swamiDataUrl, 'right', swamiFrameShape);
      if (s.nextCue) drawNextChipTopLeft(slide, s.nextCue);
      continue;
    }

    // 2. First Nations Land Acknowledgement
    if (s.slideRole === 'first_nations') {
      const hasCutout = Boolean(swamiDataUrl);
      const artReserveW = hasCutout ? (isWide ? 3.3 : 2.7) : 0;
      const textX = marginL + 0.08;
      const textW = Math.max(2.6, innerW - 0.16 - artReserveW);
      const topY = marginT + (s.nextCue ? 0.72 : 0.12);
      slide.addText(s.subtitle || 'Land Acknowledgement', {
        x: textX,
        y: topY,
        w: textW,
        h: 0.32,
        fontSize: 11,
        bold: true,
        fontFace: 'Calibri',
        color: accentHex,
      });
      slide.addText(s.title, {
        x: textX,
        y: topY + 0.34,
        w: textW,
        h: 0.65,
        fontSize: 22,
        bold: true,
        fontFace: 'Georgia',
        color: inkHex,
      });
      const cardY = topY + 1.06;
      const cardH = Math.max(1.8, slideH - marginB - 0.12 - cardY);
      slide.addShape('roundRect', {
        x: textX,
        y: cardY,
        w: textW,
        h: cardH,
        fill: { color: surfaceHex, transparency: 18 },
        line: { color: borderHex, pt: 0.8 },
        rectRadius: 0.1,
      });
      slide.addText(s.primaryLines.join('\n\n'), {
        x: textX + 0.22,
        y: cardY + 0.18,
        w: textW - 0.44,
        h: cardH - 0.36,
        fontSize: 15,
        fontFace: 'Georgia',
        color: inkHex,
        valign: 'middle',
      });
      if (swamiDataUrl) drawFramedSwamiPortrait(swamiDataUrl, 'right', swamiFrameShape);
      if (s.nextCue) drawNextChipTopLeft(slide, s.nextCue);
      continue;
    }

    // 3. Opening / Closing Prayer Slides (supports Golden Om Centerpiece!)
    if (s.slideRole === 'opening_prayer' || s.slideRole === 'closing_prayer') {
      const hasCutout = Boolean(swamiDataUrl);
      const artColW = hasCutout ? (isWide ? 3.25 : 2.65) : 0;
      const artOffsetLeft = hasCutout && swamiSide === 'left' ? artColW : 0;
      const artOffsetRight = hasCutout && swamiSide === 'right' ? artColW : 0;
      const bodyX = marginL + 0.08 + artOffsetLeft;
      const bodyW = Math.max(2.6, innerW - 0.16 - artOffsetLeft - artOffsetRight);
      const textAlign = s.showOmCenterpiece ? 'center' : hasCutout ? 'left' : 'center';

      const titleTopY = marginT + (s.nextCue ? 0.72 : 0.12);
      const bottomLimit = slideH - marginB - (s.etiquetteBannerText ? 0.44 : 0.08);
      const meaningReserve = s.meaning ? 0.72 : 0;

      slide.addText(s.title, {
        x: bodyX,
        y: titleTopY,
        w: bodyW,
        h: 0.54,
        fontSize: 23,
        bold: true,
        fontFace: 'Georgia',
        color: inkHex,
        align: textAlign,
      });
      if (s.subtitle) {
        slide.addText(s.subtitle, {
          x: bodyX,
          y: titleTopY + 0.52,
          w: bodyW,
          h: 0.3,
          fontSize: 11.5,
          fontFace: 'Calibri',
          color: accentHex,
          align: textAlign,
        });
      }

      if (s.showOmCenterpiece) {
        const omY = titleTopY + (s.subtitle ? 0.88 : 0.62);
        slide.addText('ॐ', {
          x: bodyX,
          y: omY,
          w: bodyW,
          h: 1.45,
          fontSize: 74,
          bold: true,
          fontFace: 'Georgia',
          color: accentHex,
          align: 'center',
          valign: 'middle',
        });
        const linesY = omY + 1.5;
        slide.addText(s.primaryLines.join('\n'), {
          x: bodyX,
          y: linesY,
          w: bodyW,
          h: Math.max(1.0, bottomLimit - meaningReserve - linesY - 0.08),
          fontSize: 20,
          bold: true,
          fontFace: 'Georgia',
          color: inkHex,
          align: 'center',
          valign: 'top',
          paraSpaceAfter: 6,
        });
      } else {
        const linesY = titleTopY + (s.subtitle ? 0.92 : 0.64);
        const fontSize = computePptxLyricsFontSize({
          lines: s.primaryLines,
          dualScript: false,
          hasArtwork: hasCutout,
          hasMeaning: Boolean(s.meaning),
          isWide,
        });
        slide.addText(s.primaryLines.join('\n'), {
          x: bodyX,
          y: linesY,
          w: bodyW,
          h: Math.max(1.2, bottomLimit - meaningReserve - linesY - 0.08),
          fontSize: Math.min(24, fontSize),
          fontFace: 'Georgia',
          color: inkHex,
          align: textAlign,
          valign: 'top',
          paraSpaceAfter: 6,
        });
      }

      if (s.meaning) {
        const mY = bottomLimit - 0.68;
        slide.addShape('roundRect', {
          x: bodyX,
          y: mY,
          w: bodyW,
          h: 0.64,
          fill: { color: surfaceHex, transparency: 16 },
          line: { color: borderHex, pt: 0.7 },
          rectRadius: 0.08,
        });
        slide.addText(s.meaning, {
          x: bodyX + 0.16,
          y: mY + 0.04,
          w: bodyW - 0.32,
          h: 0.56,
          fontSize: 9.8,
          fontFace: 'Calibri',
          color: mutedHex,
          align: textAlign,
          valign: 'middle',
        });
      }

      if (s.nextCue) drawNextChipTopLeft(slide, s.nextCue);
      if (swamiDataUrl) drawFramedSwamiPortrait(swamiDataUrl, swamiSide, swamiFrameShape);
      drawEtiquetteFooter(s.etiquetteBannerText);
      continue;
    }

    // 4. Bhajan Slides (#1..#N) — Space-aware Canva Session layout OR Classic Legacy layout
    let artDataUrl: string | null = null;
    const isCustomPhoto = Boolean(
      s.customImageDataUrl && s.customImageDataUrl.startsWith('data:image/'),
    );
    if (isCustomPhoto && s.customImageDataUrl) {
      artDataUrl = s.customImageDataUrl;
    } else if (swamiDataUrl) {
      artDataUrl = swamiDataUrl;
    } else if (s.sketchId !== 'none') {
      let artUrl: string | undefined;
      if (s.sketchId === 'auto-deity') {
        artUrl = pickDefaultDeityMedallion(s.subtitle, s.title).imageUrl;
      } else if (s.sketchId && s.sketchId.startsWith('medallion-')) {
        artUrl = DEITY_MEDALLION_ASSETS.find((m) => m.id === s.sketchId)?.imageUrl;
      } else if (!pack) {
        const targetSketch =
          s.sketchId && s.sketchId !== 'auto'
            ? resolvedPool.find((k) => k.id === s.sketchId) ||
              BUILTIN_DEVOTIONAL_SKETCHES.find((k) => k.id === s.sketchId) ||
              fallbackSketch
            : fallbackSketch;
        artUrl = isDarkPack ? targetSketch?.darkUrl : targetSketch?.lightUrl;
      }
      if (artUrl) {
        artDataUrl = await getCachedImage(artUrl);
      }
    }

    const useSwamiSessionChrome = Boolean(pack || typeof s.bhajanNumber === 'number' || swamiDataUrl);

    if (useSwamiSessionChrome) {
      const hasNextChip = Boolean(s.nextCue);
      if (s.nextCue) {
        drawNextChipTopLeft(slide, s.nextCue, s.singerKeyLabel || undefined);
      }

      if (typeof s.bhajanNumber === 'number') {
        slide.addShape('roundRect', {
          x: slideW - marginR - 0.78,
          y: marginT + 0.02,
          w: 0.74,
          h: 0.42,
          fill: { color: badgeBgHex },
          line: { type: 'none' },
          rectRadius: 0.21,
        });
        slide.addText(`#${s.bhajanNumber}`, {
          x: slideW - marginR - 0.78,
          y: marginT + 0.02,
          w: 0.74,
          h: 0.42,
          fontSize: 13,
          bold: true,
          fontFace: 'Calibri',
          color: badgeTextHex,
          align: 'center',
          valign: 'middle',
        });
      }

      const hasCutout = Boolean(artDataUrl);
      const artColW = isWide ? 3.3 : 2.65;
      const contentX = marginL + 0.08 + (hasCutout && swamiSide === 'left' ? artColW : 0);
      const contentW = Math.max(2.6, innerW - 0.16 - (hasCutout ? artColW : 0));
      const headerTop = marginT + (hasNextChip ? 0.84 : 0.08);
      const bottomLimit = slideH - marginB - (s.etiquetteBannerText ? 0.44 : 0.08);

      const fullTitle = s.partLabel ? `${s.title} (${s.partLabel})` : s.title;
      slide.addText(fullTitle, {
        x: contentX,
        y: headerTop,
        w: contentW,
        h: 0.5,
        fontSize: fullTitle.length > 48 ? 18 : 22,
        bold: true,
        fontFace: 'Georgia',
        color: inkHex,
        valign: 'middle',
      });

      const pills = [s.beatLabel, !hasNextChip ? s.singerLabel : undefined, !hasNextChip ? s.keyLabel : undefined]
        .filter((v): v is string => Boolean(v));
      if (pills.length > 0) {
        slide.addText(pills.join('  ·  '), {
          x: contentX,
          y: headerTop + 0.48,
          w: contentW,
          h: 0.26,
          fontSize: 10.5,
          bold: true,
          fontFace: 'Calibri',
          color: accentHex,
        });
      }

      const lyricsTop = headerTop + (pills.length > 0 ? 0.82 : 0.58);
      const meaningReserve = s.meaning ? 0.72 : 0;
      const lyricsH = Math.max(1.8, bottomLimit - meaningReserve - lyricsTop - 0.08);

      const fontSize = computePptxLyricsFontSize({
        lines: s.primaryLines,
        dualScript: Boolean(s.secondaryLines && s.secondaryLines.length > 0),
        hasArtwork: hasCutout,
        hasMeaning: Boolean(s.meaning),
        isWide,
      });
      const toStyledRuns = (lines: readonly string[], colorDefault: string) =>
        lines.map((line) => ({
          text: line.trim().length > 0 ? line : ' ',
          options: {
            breakLine: true,
            bold: isRefrainLine(line, s.title),
            color: isRefrainLine(line, s.title) ? accentHex : colorDefault,
          },
        }));

      if (s.secondaryLines && s.secondaryLines.length > 0) {
        const colW = (contentW - 0.25) / 2;
        slide.addText(toStyledRuns(s.primaryLines, inkHex), {
          x: contentX,
          y: lyricsTop,
          w: colW,
          h: lyricsH,
          fontSize,
          fontFace: 'Calibri',
          valign: 'top',
          paraSpaceAfter: 4,
        });
        slide.addText(toStyledRuns(s.secondaryLines, mutedHex), {
          x: contentX + colW + 0.25,
          y: lyricsTop,
          w: colW,
          h: lyricsH,
          fontSize,
          fontFace: 'Calibri',
          valign: 'top',
          paraSpaceAfter: 4,
        });
      } else {
        slide.addText(toStyledRuns(s.primaryLines, inkHex), {
          x: contentX,
          y: lyricsTop,
          w: contentW,
          h: lyricsH,
          fontSize: Math.min(24, fontSize + 1),
          fontFace: 'Calibri',
          valign: 'top',
          paraSpaceAfter: 6,
        });
      }

      if (s.meaning) {
        const mY = bottomLimit - 0.66;
        slide.addShape('roundRect', {
          x: contentX,
          y: mY,
          w: contentW,
          h: 0.62,
          fill: { color: surfaceHex, transparency: 18 },
          line: { color: borderHex, pt: 0.65 },
          rectRadius: 0.08,
        });
        slide.addText(`Meaning: ${s.meaning}`, {
          x: contentX + 0.14,
          y: mY + 0.04,
          w: contentW - 0.28,
          h: 0.54,
          fontSize: 9.8,
          fontFace: 'Calibri',
          color: mutedHex,
          valign: 'middle',
        });
      }

      if (artDataUrl) {
        drawFramedSwamiPortrait(artDataUrl, swamiSide, swamiFrameShape);
      }
      drawEtiquetteFooter(s.etiquetteBannerText);
      continue;
    }

    // Legacy non-pack fallback layout (preserves existing style identically)
    slide.addShape('rect', {
      x: 0,
      y: 0,
      w: slideW,
      h: 0.06,
      fill: { color: accentHex },
      line: { type: 'none' },
    });

    const fullTitle = s.partLabel ? `${s.title} (${s.partLabel})` : s.title;
    const titleFontSize =
      fullTitle.length > 54 ? 19 : fullTitle.length > 36 ? 22 : isWide ? 26 : 24;
    slide.addText(fullTitle, {
      x: 0.65,
      y: 0.28,
      w: slideW - 1.3,
      h: 0.56,
      fontSize: titleFontSize,
      bold: true,
      fontFace: 'Georgia',
      color: inkHex,
      valign: 'middle',
    });

    const pills = [s.beatLabel, s.singerLabel, s.keyLabel].filter(
      (v): v is string => Boolean(v),
    );
    let pillX = 0.65;
    for (const pillText of pills) {
      const pillW = Math.min(3.55, Math.max(1.25, pillText.length * 0.095 + 0.42));
      if (pillX + pillW > slideW - 0.65) break;
      slide.addShape('roundRect', {
        x: pillX,
        y: 0.92,
        w: pillW,
        h: 0.34,
        fill: { color: surfaceHex },
        line: { color: borderHex, pt: 0.75 },
        rectRadius: 0.45,
      });
      slide.addText(pillText, {
        x: pillX + 0.08,
        y: 0.92,
        w: pillW - 0.16,
        h: 0.34,
        fontSize: 10.5,
        bold: true,
        fontFace: 'Calibri',
        color: accentHex,
        align: 'center',
        valign: 'middle',
      });
      pillX += pillW + 0.14;
    }

    const hasArtwork = Boolean(artDataUrl);
    const hasMeaning = Boolean(s.meaning);
    const hasNextCue = Boolean(s.nextCue);
    const cardTop = pills.length > 0 ? 1.42 : 1.05;
    const bottomReserved = hasMeaning ? 1.14 : hasNextCue && !hasArtwork ? 1.06 : 0.42;
    const cardH = Math.max(2.8, slideH - cardTop - bottomReserved);
    const rightColW = isWide ? 3.85 : 3.05;
    const cardW = hasArtwork ? slideW - 0.65 - rightColW - 0.35 : slideW - 1.3;

    slide.addShape('roundRect', {
      x: 0.65,
      y: cardTop,
      w: cardW,
      h: cardH,
      fill: { color: surfaceHex },
      line: { color: borderHex, pt: 0.85 },
      rectRadius: 0.06,
    });
    slide.addShape('roundRect', {
      x: 0.82,
      y: cardTop + 0.2,
      w: 0.06,
      h: cardH - 0.4,
      fill: { color: accentHex },
      line: { type: 'none' },
      rectRadius: 0.03,
    });

    const fontSize = computePptxLyricsFontSize({
      lines: s.primaryLines,
      dualScript: Boolean(s.secondaryLines && s.secondaryLines.length > 0),
      hasArtwork,
      hasMeaning,
      isWide,
    });

    const toStyledRuns = (lines: readonly string[], colorDefault: string) =>
      lines.map((line) => ({
        text: line.trim().length > 0 ? line : ' ',
        options: {
          breakLine: true,
          bold: isRefrainLine(line, s.title),
          color: isRefrainLine(line, s.title) ? accentHex : colorDefault,
        },
      }));

    if (s.secondaryLines && s.secondaryLines.length > 0) {
      const innerX = 1.04;
      const innerW = cardW - 0.56;
      const colW = (innerW - 0.28) / 2;
      slide.addText(toStyledRuns(s.primaryLines, inkHex), {
        x: innerX,
        y: cardTop + 0.18,
        w: colW,
        h: cardH - 0.36,
        fontSize,
        fontFace: 'Calibri',
        valign: 'top',
        paraSpaceAfter: 4,
      });
      slide.addText(toStyledRuns(s.secondaryLines, mutedHex), {
        x: innerX + colW + 0.28,
        y: cardTop + 0.18,
        w: colW,
        h: cardH - 0.36,
        fontSize,
        fontFace: 'Calibri',
        valign: 'top',
        paraSpaceAfter: 4,
      });
    } else {
      slide.addText(toStyledRuns(s.primaryLines, inkHex), {
        x: 1.05,
        y: cardTop + 0.2,
        w: cardW - 0.58,
        h: cardH - 0.4,
        fontSize,
        fontFace: 'Calibri',
        valign: 'top',
        paraSpaceAfter: fontSize >= 18 ? 6 : 4,
      });
    }

    if (artDataUrl) {
      const rightColLeft = 0.65 + cardW + 0.32;
      const maxAvailW = slideW - rightColLeft - 0.48;
      const availArtTop = cardTop;
      const availArtBottom = hasNextCue ? slideH - 1.15 : slideH - 0.42;
      const availArtH = Math.max(1.8, availArtBottom - availArtTop);
      const diam = Math.min(maxAvailW, availArtH, isWide ? 3.25 : 2.55);
      const circleX = rightColLeft + (maxAvailW - diam) / 2;
      const circleY = availArtTop + (availArtH - diam) / 2;

      slide.addShape('ellipse', {
        x: circleX,
        y: circleY,
        w: diam,
        h: diam,
        fill: { color: surfaceHex },
        line: { color: borderHex, pt: 1.2 },
      });

      const pad = 0.18;
      const imgSize = Math.max(1.0, diam - pad * 2);
      slide.addImage({
        data: artDataUrl,
        x: circleX + pad,
        y: circleY + pad,
        w: imgSize,
        h: imgSize,
        sizing: { type: 'contain', w: imgSize, h: imgSize },
        ...(isCustomPhoto ? { rounding: true } : {}),
      });
    }

    if (s.meaning) {
      const meaningW = hasNextCue ? slideW - 1.3 - 3.75 : slideW - 1.3;
      slide.addShape('roundRect', {
        x: 0.65,
        y: slideH - 0.96,
        w: meaningW,
        h: 0.72,
        fill: { color: surfaceHex },
        line: { color: borderHex, pt: 0.75 },
        rectRadius: 0.06,
      });
      slide.addText(`Meaning: ${s.meaning}`, {
        x: 0.8,
        y: slideH - 0.91,
        w: meaningW - 0.3,
        h: 0.62,
        fontSize: 10.5,
        fontFace: 'Calibri',
        color: mutedHex,
        valign: 'middle',
      });
    }

    if (s.nextCue) {
      const cueW = isWide ? 3.65 : 3.25;
      const cueH = 0.78;
      const cueX = slideW - cueW - 0.55;
      const cueY = slideH - cueH - 0.2;
      const trimmedNextTitle =
        s.nextCue.title.length > 34
          ? `${s.nextCue.title.slice(0, 31).trimEnd()}…`
          : s.nextCue.title;
      const nextSub = [s.nextCue.singerLabel, s.nextCue.keyLabel]
        .filter(Boolean)
        .join('  ·  ');

      slide.addShape('roundRect', {
        x: cueX,
        y: cueY,
        w: cueW,
        h: cueH,
        fill: { color: surfaceHex },
        line: { color: borderHex, pt: 0.85 },
        rectRadius: 0.08,
      });
      slide.addText(
        [
          { text: 'NEXT UP  ', options: { bold: true, fontSize: 8.5, color: accentHex } },
          { text: trimmedNextTitle, options: { bold: true, fontSize: 10.5, color: inkHex, breakLine: Boolean(nextSub) } },
          ...(nextSub ? [{ text: nextSub, options: { bold: false, fontSize: 9, color: mutedHex } }] : []),
        ],
        {
          x: cueX + 0.18,
          y: cueY + 0.07,
          w: cueW - 0.3,
          h: cueH - 0.14,
          fontFace: 'Calibri',
          valign: 'middle',
        },
      );
    }
  }

  const slugName =
    plan.cover.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'bhajami-slides';
  const fileName = `${slugName}.pptx`;
  await pptx.writeFile({ fileName });
  return fileName;
}

/**
 * Serializes a clean JSON snapshot of the Make Slides deck (capping huge base64 images)
 * for coordinator backups or Workspace plugin automation.
 */
export function buildMakeSlidesDeckJson(
  config: MakeSlidesDeckConfig,
  entries: readonly MakeSlidesExportItem[],
): string {
  const payload = {
    deckTitle: config.title.trim() || 'Sai Bhajan Session Slides',
    themeId: config.themeId,
    occasionPackId: config.occasionPackId ?? 'auto',
    blueprint: config.blueprint ?? null,
    preferredScript: config.preferredScript,
    dualScript: config.dualScript,
    showMeaning: config.showMeaning,
    aspectRatio: config.aspectRatio,
    items: entries.map(({ item, bhajan, entry }) => ({
      bhajanId: item.bhajanId,
      title: bhajan?.title || entry?.title || item.titleFallback || item.bhajanId,
      beat: bhajan?.beat ?? entry?.beat ?? item.beat ?? null,
      singerLabel: item.singerLabel || null,
      customPitch: item.customPitch || null,
      voice: item.voice || null,
      sketchId: item.sketchId || 'auto',
      customImageDataUrl:
        item.customImageDataUrl && item.customImageDataUrl.length > 200_000
          ? '[custom-image-attached]'
          : item.customImageDataUrl || null,
    })),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Generates an HTML-escaped printable lineup & singer/key reference sheet (beat-only metadata).
 */
export function buildPrintableLineupHtml(
  config: MakeSlidesDeckConfig,
  entries: readonly MakeSlidesExportItem[],
): string {
  const plan = buildMakeSlidesExportPlan(config, entries);
  const rowsHtml = entries
    .map(({ item, bhajan, entry }, idx) => {
      const title = bhajan?.title || entry?.title || item.titleFallback || item.bhajanId;
      const singer = item.singerLabel?.trim() || '—';
      const beat = (bhajan?.beat ?? entry?.beat ?? item.beat ?? '').trim();
      const pitch =
        formatDualPitchLabel(
          item.customPitch?.trim() ||
            (item.voice === 'ladies'
              ? bhajan?.ladiesPitch?.raw
              : item.voice === 'gents'
                ? bhajan?.gentsPitch?.raw
                : '') ||
            '',
        ) || '—';
      return `<tr>
        <td>${idx + 1}</td>
        <td><strong>${escapeHtml(title)}</strong>${beat ? `<div class="meta">Beat: ${escapeHtml(beat)}</div>` : ''}</td>
        <td>${escapeHtml(singer)}</td>
        <td>${escapeHtml(pitch)}</td>
      </tr>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(plan.cover.title)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; margin: 32px; color: #1c1917; }
  h1 { margin: 0 0 4px; font-size: 22px; }
  .sub { margin: 0 0 18px; color: #57534e; font-size: 13px; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th, td { border: 1px solid #d6d3d1; padding: 8px 10px; text-align: left; vertical-align: top; }
  th { background: #f5f5f4; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; }
  .meta { font-size: 12px; color: #78716c; margin-top: 2px; }
  @media print { body { margin: 14mm; } }
</style>
</head>
<body>
  <h1>${escapeHtml(plan.cover.title)}</h1>
  <p class="sub">${escapeHtml(plan.cover.subtitle)}</p>
  <table>
    <thead>
      <tr>
        <th style="width:42px;">#</th>
        <th>Bhajan</th>
        <th style="width:180px;">Singer</th>
        <th style="width:170px;">Key / Pitch</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>
</body>
</html>`;
}
