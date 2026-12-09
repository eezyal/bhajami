import {
  BUILTIN_DEVOTIONAL_SKETCHES,
  DEFAULT_LIGHT_THEME_ID,
  DEITY_MEDALLION_ASSETS,
  DEVOTIONAL_THEMES,
  formatDualPitchLabel,
  formatLyricsSetLabel,
  getSlideTemplateById,
  pickDefaultDeityMedallion,
  pickPreferredLyricsSetIndex,
  resolveBhajanLyricsSets,
  resolveSecondaryScriptIndex,
  type Bhajan,
  type BhajanIndexEntry,
  type DevotionalSketchAsset,
  type DevotionalThemeDefinition,
  type DevotionalThemeId,
  type PreferredScriptPreference,
  type SetlistItem,
} from '@bhajami/shared';

export const GUEST_MAX_SLIDESHOWS = 3;
export const SIGNED_IN_MAX_SLIDESHOWS = 5;

export interface MakeSlidesDeckConfig {
  title: string;
  themeId: DevotionalThemeId;
  templateId?: string | null;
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
  nextCue: PlannedNextCue | null;
}

export interface MakeSlidesExportPlan {
  theme: DevotionalThemeDefinition;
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
 * Builds a deterministic, split-aware slide deck plan with beat-only metadata,
 * structured next-bhajan cues, and optional dual-script + custom artwork overrides.
 */
export function buildMakeSlidesExportPlan(
  config: MakeSlidesDeckConfig,
  entries: readonly MakeSlidesExportItem[],
): MakeSlidesExportPlan {
  const theme = resolveThemeDefinition(config.themeId);
  const deckTitle = config.title.trim() || 'Sai Bhajan Session Slides';

  const lineupLines = entries.map(({ item, bhajan, entry }, idx) => {
    const title = bhajan?.title || entry?.title || item.titleFallback || item.bhajanId;
    const beatLabel = resolveBeatLabel(item, bhajan, entry);
    const singerLabel = resolveSingerLabel(item);
    const keyLabel = resolveKeyLabel(item, bhajan);
    const meta = [beatLabel, singerLabel, keyLabel].filter(Boolean).join(' · ');
    return meta ? `${idx + 1}. ${title} — ${meta}` : `${idx + 1}. ${title}`;
  });

  const slides: PlannedExportSlide[] = [];

  for (let entryIdx = 0; entryIdx < entries.length; entryIdx++) {
    const { item, bhajan, entry } = entries[entryIdx];
    const title = bhajan?.title || entry?.title || item.titleFallback || item.bhajanId;
    const beatLabel = resolveBeatLabel(item, bhajan, entry);
    const singerLabel = resolveSingerLabel(item);
    const keyLabel = resolveKeyLabel(item, bhajan);
    const subtitle = [beatLabel, singerLabel, keyLabel].filter(Boolean).join(' · ');
    const singerKeyLabel = formatSingerAndKey(item, bhajan);

    const nextEntryItem = entryIdx + 1 < entries.length ? entries[entryIdx + 1] : null;
    const nextCue: PlannedNextCue | null = nextEntryItem
      ? {
          title:
            nextEntryItem.bhajan?.title ||
            nextEntryItem.entry?.title ||
            nextEntryItem.item.titleFallback ||
            nextEntryItem.item.bhajanId,
          ...(resolveSingerLabel(nextEntryItem.item)
            ? { singerLabel: resolveSingerLabel(nextEntryItem.item) }
            : {}),
          ...(resolveKeyLabel(nextEntryItem.item, nextEntryItem.bhajan)
            ? { keyLabel: resolveKeyLabel(nextEntryItem.item, nextEntryItem.bhajan) }
            : {}),
        }
      : null;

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
        nextCue,
      });
    }
  }

  return {
    theme,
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
    const res = await fetch(url);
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
 * Generates and downloads an editorial-styled `.pptx` deck compatible with
 * Google Slides, Canva import, PowerPoint, and Apple Keynote.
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
  const activeTemplate = getSlideTemplateById(config.templateId);
  const bgHex = hex6(activeTemplate?.cardBgHex ?? plan.theme.bg);
  const surfaceHex = hex6(activeTemplate?.cardBgHex ?? plan.theme.surface);
  const inkHex = hex6(activeTemplate?.textHex ?? plan.theme.text);
  const mutedHex = hex6(activeTemplate?.mutedHex ?? plan.theme.textMuted);
  const accentHex = hex6(activeTemplate?.accentHex ?? plan.theme.accent);
  const borderHex = hex6(plan.theme.border);
  const templateBgDataUrl = activeTemplate?.backgroundUrl
    ? await fetchImageAsDataUrl(activeTemplate.backgroundUrl)
    : null;

  pptx.title = plan.cover.title;
  pptx.author = 'bhaJamISai';
  pptx.company = 'bhaJamISai';

  // Cover / Lineup slide
  const cover = pptx.addSlide();
  cover.background = templateBgDataUrl ? { data: templateBgDataUrl } : { color: bgHex };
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
      fill: { color: surfaceHex },
      line: { color: borderHex, pt: 0.9 },
      rectRadius: 0.06,
    });
    cover.addShape('roundRect', {
      x: 0.9,
      y: 2.5,
      w: 0.06,
      h: slideH - 3.25,
      fill: { color: accentHex },
      line: { type: 'none' },
      rectRadius: 0.03,
    });
    cover.addText(plan.cover.lineupLines.slice(0, 14).join('\n'), {
      x: 1.12,
      y: 2.48,
      w: slideW - 2.1,
      h: slideH - 3.2,
      fontSize: plan.cover.lineupLines.length > 8 ? 13 : 15.5,
      fontFace: 'Calibri',
      color: inkHex,
      valign: 'top',
      paraSpaceAfter: 6,
    });
  }

  // Content slides
  const sketchImageCache = new Map<string, string | null>();
  const resolvedPool = sketchPool.length > 0 ? sketchPool : BUILTIN_DEVOTIONAL_SKETCHES;
  const fallbackSketch = resolvedPool[0];

  for (const s of plan.slides) {
    const slide = pptx.addSlide();
    slide.background = templateBgDataUrl ? { data: templateBgDataUrl } : { color: bgHex };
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

    // Pill metadata row: Beat, Lead, Key ONLY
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

    // Resolve artwork image
    let artDataUrl: string | null = null;
    const isCustomPhoto = Boolean(
      s.customImageDataUrl && s.customImageDataUrl.startsWith('data:image/'),
    );
    if (isCustomPhoto && s.customImageDataUrl) {
      artDataUrl = s.customImageDataUrl;
    } else if (s.sketchId !== 'none') {
      let artUrl: string | undefined;
      if (s.sketchId === 'auto-deity') {
        artUrl = pickDefaultDeityMedallion(s.subtitle, s.title).imageUrl;
      } else if (s.sketchId && s.sketchId.startsWith('medallion-')) {
        artUrl = DEITY_MEDALLION_ASSETS.find((m) => m.id === s.sketchId)?.imageUrl;
      } else {
        const targetSketch =
          s.sketchId && s.sketchId !== 'auto'
            ? resolvedPool.find((k) => k.id === s.sketchId) ||
              BUILTIN_DEVOTIONAL_SKETCHES.find((k) => k.id === s.sketchId) ||
              fallbackSketch
            : fallbackSketch;
        artUrl = plan.theme.scheme === 'dark' ? targetSketch?.darkUrl : targetSketch?.lightUrl;
      }
      if (artUrl) {
        if (!sketchImageCache.has(artUrl)) {
          sketchImageCache.set(artUrl, await fetchImageAsDataUrl(artUrl));
        }
        artDataUrl = sketchImageCache.get(artUrl) ?? null;
      }
    }

    const hasArtwork = Boolean(artDataUrl);
    const hasMeaning = Boolean(s.meaning);
    const hasNextCue = Boolean(s.nextCue);
    const cardTop = pills.length > 0 ? 1.42 : 1.05;
    const bottomReserved = hasMeaning ? 1.14 : hasNextCue && !hasArtwork ? 1.06 : 0.42;
    const cardH = Math.max(2.8, slideH - cardTop - bottomReserved);
    const rightColW = isWide ? 3.85 : 3.05;
    const cardW = hasArtwork ? slideW - 0.65 - rightColW - 0.35 : slideW - 1.3;

    // Elevated rounded lyrics card with left vertical accent bar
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

    // Circular artwork medallion in right column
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

    // Optional Meaning bar (left-aligned when Next Up is shown, full width otherwise)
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

    // Bottom-right NEXT UP card (Next Bhajan, Next Singer, Key)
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
      slide.addShape('roundRect', {
        x: cueX + 0.1,
        y: cueY + 0.13,
        w: 0.055,
        h: cueH - 0.26,
        fill: { color: accentHex },
        line: { type: 'none' },
        rectRadius: 0.03,
      });
      slide.addText(
        [
          {
            text: 'NEXT UP  ',
            options: { bold: true, fontSize: 8.5, color: accentHex },
          },
          {
            text: trimmedNextTitle,
            options: { bold: true, fontSize: 10.5, color: inkHex, breakLine: Boolean(nextSub) },
          },
          ...(nextSub
            ? [
                {
                  text: nextSub,
                  options: { bold: false, fontSize: 9, color: mutedHex },
                },
              ]
            : []),
        ],
        {
          x: cueX + 0.23,
          y: cueY + 0.07,
          w: cueW - 0.34,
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
