import { formatDualPitchLabel } from './pitch';
import type { SetlistItem, SlideshowNextCue } from './setlists';
import {
  autoPickOccasionPack,
  getOccasionPackById,
  getSwamiPortraitById,
  pickSwamiPortraitForSlide,
  resolveSwamiFrameShape,
  type OccasionThemePack,
  type SlideSafeInset,
  type SwamiFrameMode,
} from './slide-templates';

export type SessionSlideRole =
  | 'title'
  | 'first_nations'
  | 'opening_prayer'
  | 'bhajan'
  | 'closing_prayer';

export interface SessionPrayerSlide {
  id: string;
  title: string;
  subtitle?: string;
  lines: string[];
  meaning?: string;
  enabled: boolean;
  showOmCenterpiece?: boolean;
  swamiPortraitId?: string | null;
}

export interface SessionDeckBlueprint {
  occasionPackId: string | 'auto';
  occasionTitle: string;
  occasionSubtitle: string;
  sessionDateLabel: string;
  includeTitleSlide: boolean;
  includeFirstNations: boolean;
  firstNationsTitle: string;
  firstNationsText: string;
  openingPrayers: SessionPrayerSlide[];
  closingPrayers: SessionPrayerSlide[];
  swamiPortraitMode: 'auto-cycle' | 'none' | string;
  swamiFrameMode: SwamiFrameMode;
  alternateSwamiSide: boolean;
  showSlideNumberBadge: boolean;
  showNextChip: boolean;
  showEtiquetteBanner: boolean;
  etiquetteBannerText: string;
}

export const DEFAULT_FIRST_NATIONS_TITLE = 'Acknowledgement of Traditional Custodians';
export const DEFAULT_FIRST_NATIONS_TEXT =
  'We acknowledge the Traditional Custodians and First Nations peoples of the lands on which we gather today, and pay our respects to Elders past, present, and emerging. May our prayers and bhajans honor every sacred tradition in love, gratitude, and harmony.';
export const DEFAULT_ETIQUETTE_TEXT =
  'Please maintain sacred silence · Phones on silent · Join softly in chorus and second speed with devotion';

export const BUILTIN_OPENING_PRAYER_PRESETS: readonly SessionPrayerSlide[] = [
  {
    id: 'sacred-om',
    title: 'Three Sacred Omkars',
    subtitle: 'Opening Invocation · Chanted 3 Times in Unison',
    lines: ['ॐ   ॐ   ॐ', '', 'Om · Om · Om'],
    meaning:
      'Chanting Om three times calms the body, purifies the breath and mind, and attunes the heart to the Divine Presence.',
    enabled: true,
    showOmCenterpiece: true,
  },
  {
    id: 'ganesha-prarthana',
    title: 'Ganesha & Guru Invocation',
    subtitle: 'Opening Prayer',
    lines: [
      'Shuklaambara-dharam Vishnum',
      'Shashi-varnam Chatur-bhujam',
      'Prasanna-vadanam Dhyaayet',
      'Sarva Vighno-pashaantaye',
      '',
      'Vakratunda Mahaakaaya',
      'Suryakoti Samaprabha',
      'Nirvighnam Kuru Me Deva',
      'Sarva Kaaryeshu Sarvadaa',
    ],
    meaning:
      'We meditate upon Lord Ganesha of serene countenance to remove all obstacles and bless every noble endeavour.',
    enabled: true,
  },
  {
    id: 'suprabhatham-opening',
    title: 'Sri Sathya Sai Suprabhatham',
    subtitle: 'Dawn Awakening Hymns',
    lines: [
      'Easwaramba Suta Sreeman',
      'Poorva Sandhya Pravarthathe',
      'Utthishta Sathya Sayeesha',
      'Karthavyam Daivam Aahnikam',
    ],
    meaning:
      'O Beloved Son of Mother Easwaramba, Lord Sathya Sai! Dawn is breaking in the East; arise to bless the world with Your daily Divine Mission.',
    enabled: false,
  },
  {
    id: 'guru-brahma',
    title: 'Guru Vandana',
    subtitle: 'Opening Prayer to the Sadguru',
    lines: [
      'Gurur Brahma Gurur Vishnuh',
      'Gurur Devo Maheshvarah',
      'Guruh Saakshaat Para-Brahma',
      'Tasmai Sri Gurave Namah',
    ],
    meaning:
      'The Guru is Brahma, Vishnu, and Shiva; verily the Guru is the Supreme Absolute Itself. Salutations to our Beloved Sadguru.',
    enabled: false,
  },
  {
    id: 'sai-gayatri',
    title: 'Sri Sai Gayatri Mantra',
    subtitle: 'Chanted 3 Times',
    lines: [
      'Om Sayeeshwaraaya Vidmahe',
      'Sathya Devaaya Dheemahi',
      'Tannah Sarvah Prachodayaat',
    ],
    meaning:
      'We know the Supreme Lord Sathya Sai; we meditate on the Embodiment of Truth. May that Universal Lord illumine our intellect.',
    enabled: false,
  },
  {
    id: 'vedam-peace',
    title: 'Sahanavavatu · Peace Invocation',
    subtitle: 'Upanishadic Opening Chant',
    lines: [
      'Om Sahanaa Vavatu · Sahanau Bhunaktu',
      'Sahaveeryam Karavaavahai',
      'Tejasvinaa Vadheetamastu Maa Vidvishaavahai',
      'Om Shaantih Shaantih Shaantih',
    ],
    meaning:
      'May the Lord protect and nourish us together; may we work with vigour, may our study be illumined, and may there be harmony without ill-will.',
    enabled: false,
  },
];

export const BUILTIN_CLOSING_PRAYER_PRESETS: readonly SessionPrayerSlide[] = [
  {
    id: 'mangala-arati',
    title: 'Mangala Arati',
    subtitle: 'Sacred Closing Flame Offering',
    lines: [
      'Om Jaya Jagadeesha Hare · Swami Sathya Sayeesha Hare',
      'Bhakta Jana Samrakshaka · Parthi Maheshwara',
      'Om Jaya Jagadeesha Hare',
      '',
      'Shashi Vadanaa Sreekaraa · Sarva Praana Pathe',
      'Ashritha Kalpalathikaa · Aapadbhaandhava',
      'Om Jaya Jagadeesha Hare',
    ],
    meaning:
      'Victory to the Lord of the Universe, Bhagawan Sri Sathya Sai Baba, protector of devotees and refuge of all beings.',
    enabled: true,
    showOmCenterpiece: false,
  },
  {
    id: 'vibhuti-mantra',
    title: 'Vibhuti Mantra',
    subtitle: 'Sacred Ash Prayer',
    lines: [
      'Paramam Pavithram Baba Vibhuthim',
      'Paramam Vichithram Leela Vibhuthim',
      'Paramaartha Ishtaartha Moksha Pradhaanam',
      'Baba Vibhuthim Idam Aashrayaami',
    ],
    meaning:
      'Sacred and wondrous is Baba’s Vibhuti, conferring spiritual fulfillment and liberation. I take refuge in this grace-filled Vibhuti.',
    enabled: false,
  },
  {
    id: 'asato-ma',
    title: 'Asato Maa Sadgamaya',
    subtitle: 'Universal Prayer for Light',
    lines: [
      'Asato Maa Sadgamaya',
      'Tamaso Maa Jyotirgamaya',
      'Mrityor Maa Amritam Gamaya',
      'Om Shaantih Shaantih Shaantih',
    ],
    meaning:
      'Lead us from the unreal to the Real, from darkness to Light, from mortality to Immortality. Peace, Peace, Peace.',
    enabled: false,
  },
  {
    id: 'samastha-lokah',
    title: 'Samastha Lokah Sukhino Bhavantu',
    subtitle: 'Universal Closing Blessing (3x) · Om Shanthi Shanthi Shanthi',
    lines: [
      'Samastha Lokaah Sukhino Bhavantu',
      'Samastha Lokaah Sukhino Bhavantu',
      'Samastha Lokaah Sukhino Bhavantu',
      '',
      'Om Shaantih Shaantih Shaantih',
    ],
    meaning:
      'May all beings in all worlds everywhere be happy, peaceful, and free.',
    enabled: true,
    showOmCenterpiece: true,
  },
];

function clonePrayer(p: SessionPrayerSlide): SessionPrayerSlide {
  return {
    ...p,
    lines: [...p.lines],
  };
}

export function createDefaultSessionBlueprint(
  overrides?: Partial<SessionDeckBlueprint>,
): SessionDeckBlueprint {
  const defaultOpening = BUILTIN_OPENING_PRAYER_PRESETS.filter((p) => p.enabled).map(clonePrayer);
  const defaultClosing = BUILTIN_CLOSING_PRAYER_PRESETS.filter((p) => p.enabled).map(clonePrayer);
  return {
    occasionPackId: overrides?.occasionPackId ?? 'auto',
    occasionTitle: overrides?.occasionTitle ?? '',
    occasionSubtitle: overrides?.occasionSubtitle ?? 'Sri Sathya Sai Devotional Singing',
    sessionDateLabel: overrides?.sessionDateLabel ?? '',
    includeTitleSlide: overrides?.includeTitleSlide ?? true,
    includeFirstNations: overrides?.includeFirstNations ?? false,
    firstNationsTitle: overrides?.firstNationsTitle ?? DEFAULT_FIRST_NATIONS_TITLE,
    firstNationsText: overrides?.firstNationsText ?? DEFAULT_FIRST_NATIONS_TEXT,
    openingPrayers: overrides?.openingPrayers
      ? overrides.openingPrayers.map(clonePrayer)
      : defaultOpening,
    closingPrayers: overrides?.closingPrayers
      ? overrides.closingPrayers.map(clonePrayer)
      : defaultClosing,
    swamiPortraitMode: overrides?.swamiPortraitMode ?? 'auto-cycle',
    swamiFrameMode: overrides?.swamiFrameMode ?? 'auto-variety',
    alternateSwamiSide: overrides?.alternateSwamiSide ?? true,
    showSlideNumberBadge: overrides?.showSlideNumberBadge ?? true,
    showNextChip: overrides?.showNextChip ?? true,
    showEtiquetteBanner: overrides?.showEtiquetteBanner ?? false,
    etiquetteBannerText: overrides?.etiquetteBannerText ?? DEFAULT_ETIQUETTE_TEXT,
  };
}

function sanitizePrayerList(
  raw: unknown,
  fallback: readonly SessionPrayerSlide[],
): SessionPrayerSlide[] {
  if (!Array.isArray(raw)) return fallback.filter((p) => p.enabled).map(clonePrayer);
  const out: SessionPrayerSlide[] = [];
  for (let i = 0; i < raw.length && i < 16; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim().slice(0, 60) : `prayer-${i + 1}`;
    const title = typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim().slice(0, 140) : 'Prayer';
    const lines = Array.isArray(rec.lines)
      ? rec.lines.filter((l): l is string => typeof l === 'string').slice(0, 48)
      : [];
    out.push({
      id,
      title,
      ...(typeof rec.subtitle === 'string' && rec.subtitle.trim()
        ? { subtitle: rec.subtitle.trim().slice(0, 140) }
        : {}),
      lines,
      ...(typeof rec.meaning === 'string' && rec.meaning.trim()
        ? { meaning: rec.meaning.trim().slice(0, 420) }
        : {}),
      enabled: rec.enabled !== false,
      ...(rec.showOmCenterpiece === true ? { showOmCenterpiece: true } : {}),
      ...(typeof rec.swamiPortraitId === 'string' ? { swamiPortraitId: rec.swamiPortraitId } : {}),
    });
  }
  return out;
}

export function sanitizeSessionDeckBlueprint(raw: unknown): SessionDeckBlueprint {
  const base = createDefaultSessionBlueprint();
  if (!raw || typeof raw !== 'object') return base;
  const s = raw as Record<string, unknown>;
  return {
    occasionPackId:
      typeof s.occasionPackId === 'string' && s.occasionPackId.trim()
        ? s.occasionPackId.trim()
        : base.occasionPackId,
    occasionTitle: typeof s.occasionTitle === 'string' ? s.occasionTitle.slice(0, 140) : base.occasionTitle,
    occasionSubtitle:
      typeof s.occasionSubtitle === 'string' ? s.occasionSubtitle.slice(0, 160) : base.occasionSubtitle,
    sessionDateLabel:
      typeof s.sessionDateLabel === 'string' ? s.sessionDateLabel.slice(0, 80) : base.sessionDateLabel,
    includeTitleSlide: typeof s.includeTitleSlide === 'boolean' ? s.includeTitleSlide : base.includeTitleSlide,
    includeFirstNations:
      typeof s.includeFirstNations === 'boolean' ? s.includeFirstNations : base.includeFirstNations,
    firstNationsTitle:
      typeof s.firstNationsTitle === 'string' && s.firstNationsTitle.trim()
        ? s.firstNationsTitle.slice(0, 140)
        : base.firstNationsTitle,
    firstNationsText:
      typeof s.firstNationsText === 'string' && s.firstNationsText.trim()
        ? s.firstNationsText.slice(0, 650)
        : base.firstNationsText,
    openingPrayers: sanitizePrayerList(s.openingPrayers, BUILTIN_OPENING_PRAYER_PRESETS),
    closingPrayers: sanitizePrayerList(s.closingPrayers, BUILTIN_CLOSING_PRAYER_PRESETS),
    swamiPortraitMode:
      typeof s.swamiPortraitMode === 'string' && s.swamiPortraitMode.trim()
        ? s.swamiPortraitMode.trim()
        : base.swamiPortraitMode,
    swamiFrameMode:
      s.swamiFrameMode === 'auto-variety' ||
      s.swamiFrameMode === 'oval' ||
      s.swamiFrameMode === 'circle' ||
      s.swamiFrameMode === 'arch' ||
      s.swamiFrameMode === 'rounded-rect' ||
      s.swamiFrameMode === 'square'
        ? s.swamiFrameMode
        : base.swamiFrameMode,
    alternateSwamiSide:
      typeof s.alternateSwamiSide === 'boolean' ? s.alternateSwamiSide : base.alternateSwamiSide,
    showSlideNumberBadge:
      typeof s.showSlideNumberBadge === 'boolean' ? s.showSlideNumberBadge : base.showSlideNumberBadge,
    showNextChip: typeof s.showNextChip === 'boolean' ? s.showNextChip : base.showNextChip,
    showEtiquetteBanner:
      typeof s.showEtiquetteBanner === 'boolean' ? s.showEtiquetteBanner : base.showEtiquetteBanner,
    etiquetteBannerText:
      typeof s.etiquetteBannerText === 'string'
        ? s.etiquetteBannerText.slice(0, 220)
        : base.etiquetteBannerText,
  };
}

export function resolveBlueprintOccasionPack(
  blueprint: SessionDeckBlueprint,
  deckTitle?: string,
  localHour?: number,
): OccasionThemePack {
  const explicit = getOccasionPackById(blueprint.occasionPackId);
  if (explicit) return explicit;
  return autoPickOccasionPack({
    occasionText: [blueprint.occasionTitle, deckTitle].filter(Boolean).join(' '),
    localHour,
  });
}

function resolveSwamiCutoutForIndex(
  index: number,
  blueprint: SessionDeckBlueprint,
  side: 'left' | 'right',
  perSlideOverrideId?: string | null,
): string | null {
  if (perSlideOverrideId === 'none') return null;
  if (blueprint.swamiPortraitMode === 'none' && (!perSlideOverrideId || perSlideOverrideId === 'auto')) {
    return null;
  }
  if (perSlideOverrideId && perSlideOverrideId.startsWith('swami-')) {
    return getSwamiPortraitById(perSlideOverrideId)?.imageUrl ?? null;
  }
  if (perSlideOverrideId && perSlideOverrideId.startsWith('medallion-')) {
    return null;
  }
  const picked = pickSwamiPortraitForSlide(index, blueprint.swamiPortraitMode, side);
  return picked?.imageUrl ?? null;
}

export interface BhajanCueMeta {
  title?: string;
  singerLabel?: string;
  keyLabel?: string;
}

/**
 * Compiles the full devotional session sequence:
 *   Title -> (Optional First Nations) -> Opening Prayers (1..N) -> Bhajans (#1..#N) -> Closing Prayers (1..N)
 * with Opening Prayer N carrying the `Next:` cue for Bhajan #1 (title, singer & key),
 * Bhajan #k carrying #k+1, and alternating Left/Right Swami Darshan cutouts.
 */
export function buildSessionSlideSequence(params: {
  deckTitle: string;
  blueprint: SessionDeckBlueprint;
  bhajanItems: readonly SetlistItem[];
  resolveBhajanMeta?: (item: SetlistItem) => BhajanCueMeta;
}): SetlistItem[] {
  const { deckTitle, blueprint, bhajanItems, resolveBhajanMeta } = params;
  const sequence: SetlistItem[] = [];
  const etiquette =
    blueprint.showEtiquetteBanner && blueprint.etiquetteBannerText.trim()
      ? blueprint.etiquetteBannerText.trim()
      : null;

  const resolveNextCueForBhajan = (item: SetlistItem | undefined): SlideshowNextCue | null => {
    if (!item) return null;
    const meta = resolveBhajanMeta?.(item);
    const title = meta?.title?.trim() || item.titleFallback?.trim() || item.bhajanId;
    const rawKey = meta?.keyLabel?.trim() || item.customPitch?.trim();
    const formattedKey = rawKey ? formatDualPitchLabel(rawKey) || rawKey : undefined;
    return {
      title,
      ...(meta?.singerLabel?.trim() || item.singerLabel?.trim()
        ? { singerLabel: (meta?.singerLabel || item.singerLabel || '').trim() }
        : {}),
      ...(formattedKey ? { customPitch: formattedKey } : {}),
      ...(item.voice ? { voice: item.voice } : {}),
    };
  };

  const firstBhajanCue = resolveNextCueForBhajan(bhajanItems[0]);
  const enabledOpenings = blueprint.openingPrayers.filter((p) => p.enabled);
  const enabledClosings = blueprint.closingPrayers.filter((p) => p.enabled);
  const firstClosingCue: SlideshowNextCue | null = enabledClosings[0]
    ? { title: enabledClosings[0].title }
    : null;

  let portraitCursor = 0;

  if (blueprint.includeTitleSlide) {
    const side: 'left' | 'right' = 'right';
    const frameShape = resolveSwamiFrameShape(portraitCursor, blueprint.swamiFrameMode);
    const swamiUrl = resolveSwamiCutoutForIndex(portraitCursor++, blueprint, side);
    const mainTitle = blueprint.occasionTitle.trim() || deckTitle.trim() || 'Sai Bhajan Session';
    const subParts = [blueprint.occasionSubtitle.trim(), blueprint.sessionDateLabel.trim()].filter(Boolean);
    sequence.push({
      bhajanId: 'session:title',
      slotId: 'session-title',
      slideRole: 'title',
      titleFallback: mainTitle,
      subtitle: subParts.join(' · ') || 'Om Sri Sai Ram',
      showOmCenterpiece: true,
      swamiSide: side,
      swamiPortraitUrl: swamiUrl,
      swamiFrameShape: frameShape,
      sketchId: swamiUrl ? 'none' : 'auto',
      etiquetteBannerText: null,
      nextCueOverride:
        enabledOpenings.length === 0 && !blueprint.includeFirstNations && blueprint.showNextChip
          ? firstBhajanCue
          : null,
    });
  }

  if (blueprint.includeFirstNations) {
    const side: 'left' | 'right' = 'right';
    const frameShape = resolveSwamiFrameShape(portraitCursor, blueprint.swamiFrameMode);
    const swamiUrl = resolveSwamiCutoutForIndex(portraitCursor++, blueprint, side);
    sequence.push({
      bhajanId: 'session:first-nations',
      slotId: 'session-first-nations',
      slideRole: 'first_nations',
      titleFallback: blueprint.firstNationsTitle.trim() || DEFAULT_FIRST_NATIONS_TITLE,
      subtitle: 'Land Acknowledgement',
      customLyrics: blueprint.firstNationsText
        .trim()
        .split(/\n+/)
        .filter(Boolean),
      customLyricsScript: 'roman',
      swamiSide: side,
      swamiPortraitUrl: swamiUrl,
      swamiFrameShape: frameShape,
      sketchId: swamiUrl ? 'none' : 'auto',
      nextCueOverride:
        enabledOpenings.length === 0 && blueprint.showNextChip ? firstBhajanCue : null,
    });
  }

  for (let i = 0; i < enabledOpenings.length; i++) {
    const prayer = enabledOpenings[i];
    const isLastOpening = i === enabledOpenings.length - 1;
    const side: 'left' | 'right' =
      blueprint.alternateSwamiSide && i % 2 === 1 ? 'left' : 'right';
    const frameShape = resolveSwamiFrameShape(portraitCursor, blueprint.swamiFrameMode);
    const swamiUrl = resolveSwamiCutoutForIndex(
      portraitCursor++,
      blueprint,
      side,
      prayer.swamiPortraitId,
    );
    sequence.push({
      bhajanId: `session:opening:${prayer.id}`,
      slotId: `session-opening-${i + 1}`,
      slideRole: 'opening_prayer',
      titleFallback: prayer.title,
      subtitle: prayer.subtitle || `Opening Prayer ${i + 1}`,
      customLyrics: prayer.lines,
      customLyricsScript: 'roman',
      notes: prayer.meaning,
      showOmCenterpiece: Boolean(prayer.showOmCenterpiece),
      swamiSide: side,
      swamiPortraitUrl: swamiUrl,
      swamiFrameShape: frameShape,
      sketchId: swamiUrl ? 'none' : 'auto',
      etiquetteBannerText: etiquette,
      nextCueOverride: isLastOpening && blueprint.showNextChip ? firstBhajanCue : null,
    });
  }

  for (let bIdx = 0; bIdx < bhajanItems.length; bIdx++) {
    const item = bhajanItems[bIdx];
    const isLastBhajan = bIdx === bhajanItems.length - 1;
    const side: 'left' | 'right' =
      blueprint.alternateSwamiSide && bIdx % 2 === 1 ? 'left' : 'right';
    const wantsCustomOrMedallion =
      Boolean(item.customImageDataUrl) ||
      item.sketchId === 'auto-deity' ||
      Boolean(item.sketchId?.startsWith('medallion-'));
    const frameShape = item.swamiFrameShape ?? resolveSwamiFrameShape(portraitCursor, blueprint.swamiFrameMode);
    const swamiUrl = wantsCustomOrMedallion
      ? null
      : resolveSwamiCutoutForIndex(portraitCursor++, blueprint, side, item.sketchId);

    const nextCue = blueprint.showNextChip
      ? isLastBhajan
        ? firstClosingCue
        : resolveNextCueForBhajan(bhajanItems[bIdx + 1])
      : null;

    sequence.push({
      ...item,
      slideRole: 'bhajan',
      ...(blueprint.showSlideNumberBadge ? { bhajanNumber: bIdx + 1 } : {}),
      swamiSide: side,
      swamiPortraitUrl: swamiUrl,
      swamiFrameShape: frameShape,
      ...(swamiUrl && !item.sketchId ? { sketchId: 'none' } : {}),
      etiquetteBannerText: etiquette,
      nextCueOverride: nextCue,
    });
  }

  for (let cIdx = 0; cIdx < enabledClosings.length; cIdx++) {
    const prayer = enabledClosings[cIdx];
    const side: 'left' | 'right' =
      blueprint.alternateSwamiSide && cIdx % 2 === 1 ? 'left' : 'right';
    const frameShape = resolveSwamiFrameShape(portraitCursor, blueprint.swamiFrameMode);
    const swamiUrl = resolveSwamiCutoutForIndex(
      portraitCursor++,
      blueprint,
      side,
      prayer.swamiPortraitId,
    );
    sequence.push({
      bhajanId: `session:closing:${prayer.id}`,
      slotId: `session-closing-${cIdx + 1}`,
      slideRole: 'closing_prayer',
      titleFallback: prayer.title,
      subtitle: prayer.subtitle || `Closing Prayer ${cIdx + 1}`,
      customLyrics: prayer.lines,
      customLyricsScript: 'roman',
      notes: prayer.meaning,
      showOmCenterpiece: Boolean(prayer.showOmCenterpiece),
      swamiSide: side,
      swamiPortraitUrl: swamiUrl,
      swamiFrameShape: frameShape,
      sketchId: swamiUrl ? 'none' : 'auto',
      etiquetteBannerText: null,
      nextCueOverride:
        cIdx + 1 < enabledClosings.length && blueprint.showNextChip
          ? { title: enabledClosings[cIdx + 1].title }
          : null,
    });
  }

  return sequence;
}

export interface SessionSlideLayoutPlan {
  swamiWidthPx: number;
  swamiMaxHeightPx: number;
  contentLeftPx: number;
  contentRightPx: number;
  contentWidthPx: number;
  headerTopPx: number;
  bottomReservedPx: number;
  recommendedFontSizePx: number;
}

/**
 * Space-aware safe-zone calculator so top-left `Next:` chip, top-right `#N` badge,
 * alternating Left/Right Swami cutout, lyrics/prayer lines, meaning bar, and optional
 * bottom etiquette bar never collide across viewports.
 */
export function resolveSessionSlideLayout(params: {
  stageWidthPx: number;
  stageHeightPx: number;
  hasSwamiCutout: boolean;
  swamiSide: 'left' | 'right';
  hasNextChip: boolean;
  hasEtiquetteBanner: boolean;
  hasMeaning: boolean;
  dualScript: boolean;
  lineCount: number;
  maxLineChars: number;
  safeInset?: SlideSafeInset | null;
}): SessionSlideLayoutPlan {
  const W = Math.max(360, params.stageWidthPx);
  const H = Math.max(240, params.stageHeightPx);
  const inset = params.safeInset;
  const marginL = inset ? Math.round(W * (inset.leftPct / 100)) : Math.round(W * 0.04);
  const marginR = inset ? Math.round(W * (inset.rightPct / 100)) : Math.round(W * 0.04);
  const marginT = inset ? Math.round(H * (inset.topPct / 100)) : Math.round(H * 0.04);
  const marginB = inset ? Math.round(H * (inset.bottomPct / 100)) : Math.round(H * 0.04);
  const innerW = Math.max(240, W - marginL - marginR);
  const innerH = Math.max(150, H - marginT - marginB);

  const swamiWidthPx = params.hasSwamiCutout
    ? Math.round(Math.min(350, Math.max(150, innerW * 0.28)))
    : 0;
  const swamiMaxHeightPx = params.hasSwamiCutout ? Math.round(innerH * 0.84) : 0;

  const contentLeftPx =
    params.hasSwamiCutout && params.swamiSide === 'left'
      ? marginL + swamiWidthPx + Math.round(innerW * 0.025)
      : marginL;
  const contentRightPx =
    params.hasSwamiCutout && params.swamiSide === 'right'
      ? marginR + swamiWidthPx + Math.round(innerW * 0.025)
      : marginR;
  const contentWidthPx = Math.max(220, W - contentLeftPx - contentRightPx);

  const headerTopPx = params.hasNextChip ? Math.round(Math.max(46, innerH * 0.11)) : 0;
  const bottomReservedPx =
    (params.hasEtiquetteBanner ? 42 : 12) + (params.hasMeaning ? 62 : 0);

  const availLyricsH = Math.max(110, innerH - headerTopPx - bottomReservedPx - 76);
  const safeLines = Math.max(1, params.lineCount);
  const byHeight = Math.floor(availLyricsH / (safeLines * 1.48));
  const colWidth = params.dualScript ? contentWidthPx * 0.46 : contentWidthPx * 0.92;
  const chars = Math.max(18, params.maxLineChars);
  const byWidth = Math.floor(colWidth / (chars * 0.58));

  const recommendedFontSizePx = Math.max(18, Math.min(48, Math.min(byHeight, byWidth)));

  return {
    swamiWidthPx,
    swamiMaxHeightPx,
    contentLeftPx,
    contentRightPx,
    contentWidthPx,
    headerTopPx,
    bottomReservedPx,
    recommendedFontSizePx,
  };
}
