import {
  BUILTIN_DEVOTIONAL_SKETCHES,
  DEFAULT_LIGHT_THEME_ID,
  DEVOTIONAL_THEMES,
  formatDualPitchLabel,
  formatLyricsSetLabel,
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

export interface MakeSlidesDeckConfig {
  title: string;
  themeId: DevotionalThemeId;
  preferredScript: PreferredScriptPreference;
  dualScript: boolean;
  showMeaning: boolean;
  aspectRatio: '16:9' | '6:4';
}

export interface MakeSlidesExportItem {
  item: SetlistItem;
  bhajan: Bhajan | null;
  entry?: BhajanIndexEntry | null;
}

export interface PlannedExportSlide {
  bhajanId: string;
  title: string;
  subtitle: string;
  singerKeyLabel: string;
  primaryScriptLabel: string;
  primaryLines: string[];
  secondaryScriptLabel?: string;
  secondaryLines?: string[];
  meaning?: string;
  partLabel?: string;
  sketchId?: string | null;
  customImageDataUrl?: string | null;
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

function formatSingerAndKey(item: SetlistItem, bhajan: Bhajan | null): string {
  const parts: string[] = [];
  if (item.singerLabel?.trim()) {
    parts.push(`Lead: ${item.singerLabel.trim()}`);
  }
  const pitchRaw =
    item.customPitch?.trim() ||
    (item.voice === 'ladies'
      ? bhajan?.ladiesPitch?.raw
      : item.voice === 'gents'
        ? bhajan?.gentsPitch?.raw
        : bhajan?.gentsPitch?.raw || bhajan?.ladiesPitch?.raw) ||
    '';
  if (pitchRaw) {
    const formatted = formatDualPitchLabel(pitchRaw) || pitchRaw;
    parts.push(`Key: ${formatted}`);
  }
  return parts.join('  ·  ');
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

/**
 * Builds a deterministic, split-aware slide deck plan for live presentation,
 * PowerPoint/Google Slides/Canva `.pptx` export, and printable Center handouts.
 */
export function buildMakeSlidesExportPlan(
  config: MakeSlidesDeckConfig,
  entries: readonly MakeSlidesExportItem[],
): MakeSlidesExportPlan {
  const theme = resolveThemeDefinition(config.themeId);
  const deckTitle = config.title.trim() || 'Sai Center Bhajan Slides';

  const lineupLines = entries.map(({ item, bhajan, entry }, idx) => {
    const title = bhajan?.title || entry?.title || item.titleFallback || item.bhajanId;
    const singerKey = formatSingerAndKey(item, bhajan);
    return singerKey ? `${idx + 1}. ${title} — ${singerKey}` : `${idx + 1}. ${title}`;
  });

  const slides: PlannedExportSlide[] = [];

  for (const { item, bhajan, entry } of entries) {
    const title = bhajan?.title || entry?.title || item.titleFallback || item.bhajanId;
    const subtitleParts = [
      bhajan?.deity ?? entry?.deity ?? item.deity,
      bhajan?.raga?.name && bhajan.raga.name.toLowerCase() !== 'unspecified'
        ? `Raga: ${bhajan.raga.name}`
        : entry?.ragaName && entry.ragaName.toLowerCase() !== 'unspecified'
          ? `Raga: ${entry.ragaName}`
          : '',
      bhajan?.beat ?? entry?.beat ?? item.beat ? `Beat: ${bhajan?.beat ?? entry?.beat ?? item.beat}` : '',
      bhajan?.tempo ?? entry?.tempo ?? item.tempo,
    ].filter((v): v is string => Boolean(v && v.trim()));

    const subtitle = subtitleParts.join(' · ') || 'Sathya Sai Bhajan';
    const singerKeyLabel = formatSingerAndKey(item, bhajan);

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
 * Generates and downloads a themed `.pptx` deck compatible with Google Slides,
 * Canva import, PowerPoint, and Apple Keynote.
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
  const bgHex = hex6(plan.theme.bg);
  const surfaceHex = hex6(plan.theme.surface);
  const inkHex = hex6(plan.theme.text);
  const mutedHex = hex6(plan.theme.textMuted);
  const accentHex = hex6(plan.theme.accent);
  const borderHex = hex6(plan.theme.border);

  pptx.title = plan.cover.title;
  pptx.author = 'bhaJamISai';
  pptx.company = 'bhaJamISai';

  // Cover / Lineup slide
  const cover = pptx.addSlide();
  cover.background = { color: bgHex };
  cover.addShape('rect', {
    x: 0,
    y: 0,
    w: slideW,
    h: 0.16,
    fill: { color: accentHex },
    line: { type: 'none' },
  });
  cover.addText('ॐ  Sai Bhajan Session', {
    x: 0.75,
    y: 0.6,
    w: slideW - 1.5,
    h: 0.4,
    fontSize: 14,
    bold: true,
    color: accentHex,
  });
  cover.addText(plan.cover.title, {
    x: 0.75,
    y: 1.05,
    w: slideW - 1.5,
    h: 0.85,
    fontSize: 32,
    bold: true,
    color: inkHex,
  });
  cover.addText(plan.cover.subtitle, {
    x: 0.75,
    y: 1.9,
    w: slideW - 1.5,
    h: 0.4,
    fontSize: 13,
    color: mutedHex,
  });
  if (plan.cover.lineupLines.length > 0) {
    cover.addShape('roundRect', {
      x: 0.75,
      y: 2.5,
      w: slideW - 1.5,
      h: slideH - 3.1,
      fill: { color: surfaceHex },
      line: { color: borderHex, pt: 1 },
      rectRadius: 0.08,
    });
    cover.addText(plan.cover.lineupLines.slice(0, 14).join('\n'), {
      x: 1.0,
      y: 2.7,
      w: slideW - 2.0,
      h: slideH - 3.5,
      fontSize: plan.cover.lineupLines.length > 8 ? 13 : 16,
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
    slide.background = { color: bgHex };
    slide.addShape('rect', {
      x: 0,
      y: 0,
      w: slideW,
      h: 0.12,
      fill: { color: accentHex },
      line: { type: 'none' },
    });

    slide.addText(s.partLabel ? `${s.title}  (${s.partLabel})` : s.title, {
      x: 0.65,
      y: 0.3,
      w: slideW - 1.3,
      h: 0.6,
      fontSize: 24,
      bold: true,
      color: inkHex,
    });

    const subText = [s.subtitle, s.singerKeyLabel].filter(Boolean).join('   |   ');
    slide.addText(subText, {
      x: 0.65,
      y: 0.9,
      w: slideW - 1.3,
      h: 0.38,
      fontSize: 12,
      bold: Boolean(s.singerKeyLabel),
      color: accentHex,
    });

    // Resolve artwork image
    let artDataUrl: string | null = null;
    if (s.customImageDataUrl && s.customImageDataUrl.startsWith('data:image/')) {
      artDataUrl = s.customImageDataUrl;
    } else if (s.sketchId !== 'none') {
      const targetSketch =
        s.sketchId && s.sketchId !== 'auto'
          ? resolvedPool.find((k) => k.id === s.sketchId) ||
            BUILTIN_DEVOTIONAL_SKETCHES.find((k) => k.id === s.sketchId) ||
            fallbackSketch
          : fallbackSketch;
      const artUrl =
        plan.theme.scheme === 'dark' ? targetSketch?.darkUrl : targetSketch?.lightUrl;
      if (artUrl) {
        if (!sketchImageCache.has(artUrl)) {
          sketchImageCache.set(artUrl, await fetchImageAsDataUrl(artUrl));
        }
        artDataUrl = sketchImageCache.get(artUrl) ?? null;
      }
    }

    const hasArtwork = Boolean(artDataUrl);
    const hasMeaning = Boolean(s.meaning);
    const bodyTop = 1.4;
    const bodyHeight = slideH - bodyTop - (hasMeaning ? 1.15 : 0.55);
    const lyricsAreaWidth = hasArtwork ? slideW - 4.0 : slideW - 1.3;

    const nonEmptyCount = s.primaryLines.filter((l) => l.trim().length > 0).length;
    const fontSize = nonEmptyCount <= 6 ? 24 : nonEmptyCount <= 9 ? 20 : 17;

    if (s.secondaryLines && s.secondaryLines.length > 0) {
      const colW = (lyricsAreaWidth - 0.3) / 2;
      slide.addText(s.primaryLines.join('\n'), {
        x: 0.65,
        y: bodyTop,
        w: colW,
        h: bodyHeight,
        fontSize: Math.max(15, fontSize - 2),
        color: inkHex,
        valign: 'top',
        paraSpaceAfter: 4,
      });
      slide.addText(s.secondaryLines.join('\n'), {
        x: 0.65 + colW + 0.3,
        y: bodyTop,
        w: colW,
        h: bodyHeight,
        fontSize: Math.max(15, fontSize - 2),
        color: mutedHex,
        valign: 'top',
        paraSpaceAfter: 4,
      });
    } else {
      slide.addText(s.primaryLines.join('\n'), {
        x: 0.65,
        y: bodyTop,
        w: lyricsAreaWidth,
        h: bodyHeight,
        fontSize,
        color: inkHex,
        valign: 'top',
        paraSpaceAfter: 5,
      });
    }

    if (artDataUrl) {
      const artSize = isWide ? 2.75 : 2.35;
      slide.addImage({
        data: artDataUrl,
        x: slideW - artSize - 0.55,
        y: bodyTop + 0.1,
        w: artSize,
        h: artSize,
        sizing: { type: 'contain', w: artSize, h: artSize },
      });
    }

    if (s.meaning) {
      slide.addShape('roundRect', {
        x: 0.65,
        y: slideH - 0.98,
        w: slideW - 1.3,
        h: 0.72,
        fill: { color: surfaceHex },
        line: { color: borderHex, pt: 0.75 },
        rectRadius: 0.06,
      });
      slide.addText(`Meaning: ${s.meaning}`, {
        x: 0.8,
        y: slideH - 0.92,
        w: slideW - 1.6,
        h: 0.6,
        fontSize: 11,
        color: mutedHex,
        valign: 'middle',
      });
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
    deckTitle: config.title.trim() || 'Sai Center Bhajan Slides',
    themeId: config.themeId,
    preferredScript: config.preferredScript,
    dualScript: config.dualScript,
    showMeaning: config.showMeaning,
    aspectRatio: config.aspectRatio,
    items: entries.map(({ item, bhajan, entry }) => ({
      bhajanId: item.bhajanId,
      title: bhajan?.title || entry?.title || item.titleFallback || item.bhajanId,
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
 * Generates an HTML-escaped printable lineup & singer/key reference sheet.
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
      const pitch =
        formatDualPitchLabel(
          item.customPitch?.trim() ||
            (item.voice === 'ladies'
              ? bhajan?.ladiesPitch?.raw
              : bhajan?.gentsPitch?.raw || bhajan?.ladiesPitch?.raw) ||
            '',
        ) || '—';
      const meta =
        [bhajan?.deity ?? entry?.deity, bhajan?.raga?.name ?? entry?.ragaName, bhajan?.beat ?? entry?.beat]
          .filter(Boolean)
          .join(' · ') || 'Sathya Sai Bhajan';
      return `<tr>
        <td>${idx + 1}</td>
        <td><strong>${escapeHtml(title)}</strong><div class="meta">${escapeHtml(meta)}</div></td>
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
