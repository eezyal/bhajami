import type { DevotionalThemeId } from './themes';

export type SlideLayoutArchetype =
  | 'editorial-card'
  | 'centered-sanctuary'
  | 'full-bleed-dark'
  | 'dual-script-split'
  | 'festival-banner'
  | 'minimal-zen';

export interface DeityMedallionAsset {
  id: string;
  label: string;
  deityKeywords: readonly string[];
  imageUrl: string;
}

export interface SlideSafeInset {
  topPct: number;
  rightPct: number;
  bottomPct: number;
  leftPct: number;
}

export const DEFAULT_SLIDE_SAFE_INSET: SlideSafeInset = {
  topPct: 5,
  rightPct: 5,
  bottomPct: 5,
  leftPct: 5,
};

export interface SlideBackgroundAsset {
  id: string;
  label: string;
  scheme: 'light' | 'dark';
  imageUrl: string;
  themeId: DevotionalThemeId;
  accentHex: string;
  cardBgHex: string;
  textHex: string;
  mutedHex: string;
  safeInset?: SlideSafeInset;
}

export interface SlideTemplateDefinition {
  id: string;
  name: string;
  shortName: string;
  category: 'Classic' | 'Sanctuary' | 'Festival' | 'Dark Mandir' | 'Dual-Script' | 'Minimal';
  archetype: SlideLayoutArchetype;
  backgroundId: string;
  backgroundUrl: string;
  themeId: DevotionalThemeId;
  scheme: 'light' | 'dark';
  ornamentSvgId: 'lotus-corners' | 'temple-arch' | 'double-hairline' | 'diya-crest' | 'tulsi-frame' | 'clean-bar';
  accentHex: string;
  cardBgHex: string;
  textHex: string;
  mutedHex: string;
  swatches: readonly [string, string, string];
  safeInset?: SlideSafeInset;
}

export const DEITY_MEDALLION_ASSETS: readonly DeityMedallionAsset[] = [
  {
    id: 'medallion-ganesha',
    label: 'Lord Ganesha',
    deityKeywords: ['ganesha', 'ganesh', 'ganapathi', 'ganapati', 'vinayaka', 'vigneshwara', 'gajanana'],
    imageUrl: '/images/templates/medallions/ganesha.png',
  },
  {
    id: 'medallion-shiva',
    label: 'Lord Shiva',
    deityKeywords: ['shiva', 'shankara', 'sambasiva', 'mahadeva', 'lingam', 'nataraja', 'rudra', 'eeshwara'],
    imageUrl: '/images/templates/medallions/shiva.png',
  },
  {
    id: 'medallion-devi',
    label: 'Mother Devi',
    deityKeywords: ['devi', 'durga', 'amba', 'kali', 'parvati', 'shakti', 'bhavani', 'mata', 'mother', 'lakshmi'],
    imageUrl: '/images/templates/medallions/devi.png',
  },
  {
    id: 'medallion-saraswati',
    label: 'Goddess Saraswati',
    deityKeywords: ['saraswati', 'sharada', 'sharade', 'veena', 'vidya'],
    imageUrl: '/images/templates/medallions/saraswati.png',
  },
  {
    id: 'medallion-rama',
    label: 'Lord Sri Rama',
    deityKeywords: ['rama', 'ram', 'raghava', 'ayodhya', 'sita', 'raghunandana'],
    imageUrl: '/images/templates/medallions/rama.png',
  },
  {
    id: 'medallion-krishna',
    label: 'Lord Sri Krishna',
    deityKeywords: ['krishna', 'govinda', 'gopala', 'madhava', 'radha', 'murali', 'vitthala', 'narayana', 'vishnu', 'hari'],
    imageUrl: '/images/templates/medallions/krishna.png',
  },
  {
    id: 'medallion-hanuman',
    label: 'Lord Hanuman',
    deityKeywords: ['hanuman', 'anjaneya', 'maruti', 'pavana', 'veer'],
    imageUrl: '/images/templates/medallions/hanuman.png',
  },
  {
    id: 'medallion-sai-lotus',
    label: 'Sai Lotus & Diya',
    deityKeywords: ['sai', 'guru', 'parthi', 'shirdi', 'sathya', 'bhagawan'],
    imageUrl: '/images/templates/medallions/sai-lotus.png',
  },
  {
    id: 'medallion-sarva-dharma',
    label: 'Sarva Dharma',
    deityKeywords: ['sarva dharma', 'allah', 'jesus', 'buddha', 'nanak', 'zoroaster', 'universal'],
    imageUrl: '/images/templates/medallions/sarva-dharma.png',
  },
  {
    id: 'medallion-om-diya',
    label: 'Sacred Temple Diya',
    deityKeywords: ['om', 'jyothi', 'light', 'arati', 'prayers'],
    imageUrl: '/images/templates/medallions/om-diya.png',
  },
];

export const SLIDE_BACKGROUND_PACKS: readonly SlideBackgroundAsset[] = [
  {
    id: 'sandalwood-parchment',
    label: 'Sandalwood Parchment',
    scheme: 'light',
    imageUrl: '/images/templates/backgrounds/sandalwood-parchment.jpg',
    themeId: 'stillness-minimal',
    accentHex: '#8C6239',
    cardBgHex: '#F4EFE6',
    textHex: '#26201A',
    mutedHex: '#6A5E52',
    safeInset: { topPct: 6, rightPct: 7, bottomPct: 6, leftPct: 7 },
  },
  {
    id: 'saffron-sunrise',
    label: 'Saffron Sunrise',
    scheme: 'light',
    imageUrl: '/images/templates/backgrounds/saffron-sunrise.jpg',
    themeId: 'dawn-warmth',
    accentHex: '#C4631D',
    cardBgHex: '#FBF5EA',
    textHex: '#2E231C',
    mutedHex: '#725C4B',
    safeInset: { topPct: 10, rightPct: 9, bottomPct: 10, leftPct: 9 },
  },
  {
    id: 'lotus-rose',
    label: 'Lotus Rose Silk',
    scheme: 'light',
    imageUrl: '/images/templates/backgrounds/lotus-rose.jpg',
    themeId: 'aethereal-lavender',
    accentHex: '#9A4B6C',
    cardBgHex: '#FBF4F7',
    textHex: '#2D1E26',
    mutedHex: '#6F5462',
    safeInset: { topPct: 7, rightPct: 9, bottomPct: 7, leftPct: 9 },
  },
  {
    id: 'temple-sandstone',
    label: 'Temple Sandstone',
    scheme: 'light',
    imageUrl: '/images/templates/backgrounds/temple-sandstone.jpg',
    themeId: 'heritage-reverence',
    accentHex: '#9A5B2C',
    cardBgHex: '#F6EFE3',
    textHex: '#2A1F18',
    mutedHex: '#6B5748',
    safeInset: { topPct: 8, rightPct: 10, bottomPct: 10, leftPct: 10 },
  },
  {
    id: 'forest-sage',
    label: 'Sacred Forest Sage',
    scheme: 'light',
    imageUrl: '/images/templates/backgrounds/forest-sage.jpg',
    themeId: 'olive-faithful',
    accentHex: '#3E6B4F',
    cardBgHex: '#F2F6F1',
    textHex: '#1D2B22',
    mutedHex: '#526859',
    safeInset: { topPct: 10, rightPct: 10, bottomPct: 10, leftPct: 10 },
  },
  {
    id: 'twilight-indigo',
    label: 'Twilight Indigo Mandir',
    scheme: 'dark',
    imageUrl: '/images/templates/backgrounds/twilight-indigo.jpg',
    themeId: 'evening-sanctuary',
    accentHex: '#E0AE56',
    cardBgHex: '#192133',
    textHex: '#F8F4EA',
    mutedHex: '#B6BDCF',
    safeInset: { topPct: 6, rightPct: 6, bottomPct: 10, leftPct: 6 },
  },
  {
    id: 'shivaratri-slate',
    label: 'Shivaratri Lunar Slate',
    scheme: 'dark',
    imageUrl: '/images/templates/backgrounds/shivaratri-slate.jpg',
    themeId: 'prashanthi-dusk',
    accentHex: '#9CC2E8',
    cardBgHex: '#18222F',
    textHex: '#F4F7FB',
    mutedHex: '#A6B6C9',
    safeInset: { topPct: 10, rightPct: 10, bottomPct: 7, leftPct: 7 },
  },
  {
    id: 'navaratri-gold',
    label: 'Navaratri Royal Gold',
    scheme: 'light',
    imageUrl: '/images/templates/backgrounds/navaratri-gold.jpg',
    themeId: 'prashanthi-dawn',
    accentHex: '#8E293A',
    cardBgHex: '#FAF3E4',
    textHex: '#2C181C',
    mutedHex: '#6E4C52',
    safeInset: { topPct: 11, rightPct: 10, bottomPct: 11, leftPct: 9 },
  },
];

interface ArchetypeMeta {
  archetype: SlideLayoutArchetype;
  suffix: string;
  shortSuffix: string;
  category: SlideTemplateDefinition['category'];
  ornamentSvgId: SlideTemplateDefinition['ornamentSvgId'];
}

const ARCHETYPE_MATRIX: readonly ArchetypeMeta[] = [
  {
    archetype: 'editorial-card',
    suffix: 'Editorial',
    shortSuffix: 'Card',
    category: 'Classic',
    ornamentSvgId: 'clean-bar',
  },
  {
    archetype: 'centered-sanctuary',
    suffix: 'Sanctuary',
    shortSuffix: 'Center',
    category: 'Sanctuary',
    ornamentSvgId: 'lotus-corners',
  },
  {
    archetype: 'festival-banner',
    suffix: 'Festival Banner',
    shortSuffix: 'Banner',
    category: 'Festival',
    ornamentSvgId: 'temple-arch',
  },
  {
    archetype: 'dual-script-split',
    suffix: 'Dual-Script Split',
    shortSuffix: 'Dual',
    category: 'Dual-Script',
    ornamentSvgId: 'double-hairline',
  },
  {
    archetype: 'minimal-zen',
    suffix: 'Minimal Zen',
    shortSuffix: 'Zen',
    category: 'Minimal',
    ornamentSvgId: 'tulsi-frame',
  },
  {
    archetype: 'full-bleed-dark',
    suffix: 'Darshan Halo',
    shortSuffix: 'Halo',
    category: 'Dark Mandir',
    ornamentSvgId: 'diya-crest',
  },
];

/**
 * 36+ curated, editable slide templates (8 Nano Banana visual canvases x 5-6 layout archetypes = 40 templates,
 * sliced cleanly to 36 distinct devotional templates).
 */
export const SLIDE_TEMPLATES: readonly SlideTemplateDefinition[] = (() => {
  const list: SlideTemplateDefinition[] = [];
  for (const bg of SLIDE_BACKGROUND_PACKS) {
    const archetypes =
      bg.scheme === 'dark'
        ? ARCHETYPE_MATRIX.filter((a) => a.archetype !== 'festival-banner')
        : ARCHETYPE_MATRIX.filter((a) => a.archetype !== 'full-bleed-dark');
    for (const arch of archetypes) {
      list.push({
        id: `${bg.id}--${arch.archetype}`,
        name: `${bg.label} · ${arch.suffix}`,
        shortName: `${bg.label.split(' ')[0]} ${arch.shortSuffix}`,
        category: bg.scheme === 'dark' && arch.archetype === 'full-bleed-dark' ? 'Dark Mandir' : arch.category,
        archetype: arch.archetype,
        backgroundId: bg.id,
        backgroundUrl: bg.imageUrl,
        themeId: bg.themeId,
        scheme: bg.scheme,
        ornamentSvgId: arch.ornamentSvgId,
        accentHex: bg.accentHex,
        cardBgHex: bg.cardBgHex,
        textHex: bg.textHex,
        mutedHex: bg.mutedHex,
        swatches: [bg.cardBgHex, bg.accentHex, bg.textHex],
        safeInset: bg.safeInset,
      });
    }
  }
  return list;
})();

export const DEFAULT_SLIDE_TEMPLATE_ID = SLIDE_TEMPLATES[0].id;

export function getSlideTemplateById(id?: string | null): SlideTemplateDefinition | null {
  if (!id) return null;
  return SLIDE_TEMPLATES.find((t) => t.id === id) ?? null;
}

export function pickDefaultDeityMedallion(deity?: string | null, title?: string | null): DeityMedallionAsset {
  const hay = `${deity || ''} ${title || ''}`.toLowerCase();
  for (const med of DEITY_MEDALLION_ASSETS) {
    if (med.deityKeywords.some((kw) => hay.includes(kw))) {
      return med;
    }
  }
  return DEITY_MEDALLION_ASSETS.find((m) => m.id === 'medallion-sai-lotus') ?? DEITY_MEDALLION_ASSETS[0];
}

export const SLIDE_TEMPLATE_CDN_BASE = 'https://cdn.bhajamisai.app/slide-templates';

export interface SwamiPortraitCutout {
  id: string;
  label: string;
  robeColor: 'orange' | 'white' | 'gold' | 'crimson';
  mood: 'blessing' | 'smiling' | 'serene' | 'seated';
  preferredSide: 'left' | 'right' | 'either';
  imageUrl: string;
}

export const SWAMI_PORTRAIT_CUTOUTS: readonly SwamiPortraitCutout[] = [
  {
    id: 'swami-01',
    label: 'White Robe Blessing Smile',
    robeColor: 'white',
    mood: 'blessing',
    preferredSide: 'right',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-01.jpg`,
  },
  {
    id: 'swami-02',
    label: 'Abhaya Hasta Radiant Blessing',
    robeColor: 'orange',
    mood: 'blessing',
    preferredSide: 'either',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-02.jpg`,
  },
  {
    id: 'swami-03',
    label: 'Lotus Smile Close-Up',
    robeColor: 'orange',
    mood: 'smiling',
    preferredSide: 'either',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-03.jpg`,
  },
  {
    id: 'swami-04',
    label: 'Kulwant Throne Darshan',
    robeColor: 'orange',
    mood: 'seated',
    preferredSide: 'either',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-04.jpg`,
  },
  {
    id: 'swami-05',
    label: 'Gentle Glance Portrait',
    robeColor: 'orange',
    mood: 'serene',
    preferredSide: 'right',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-05.jpg`,
  },
  {
    id: 'swami-06',
    label: 'Silver Crown Affectionate Smile',
    robeColor: 'crimson',
    mood: 'smiling',
    preferredSide: 'either',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-06.jpg`,
  },
  {
    id: 'swami-07',
    label: 'Warm Abhaya Hasta Portrait',
    robeColor: 'orange',
    mood: 'blessing',
    preferredSide: 'either',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-07.jpg`,
  },
  {
    id: 'swami-08',
    label: 'Golden Robe Waving Blessing',
    robeColor: 'gold',
    mood: 'blessing',
    preferredSide: 'either',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-08.jpg`,
  },
  {
    id: 'swami-09',
    label: 'Soft Blessing Gesture',
    robeColor: 'orange',
    mood: 'blessing',
    preferredSide: 'left',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-09.jpg`,
  },
  {
    id: 'swami-10',
    label: 'Sai Deva Loving Gaze',
    robeColor: 'orange',
    mood: 'serene',
    preferredSide: 'either',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-10.jpg`,
  },
  {
    id: 'swami-11',
    label: 'Double Abhaya Hasta White Robe',
    robeColor: 'white',
    mood: 'blessing',
    preferredSide: 'either',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-11.jpg`,
  },
  {
    id: 'swami-12',
    label: 'Outstretched Hand of Grace',
    robeColor: 'orange',
    mood: 'smiling',
    preferredSide: 'left',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-12.jpg`,
  },
  {
    id: 'swami-13',
    label: 'Beaming Joyful Darshan',
    robeColor: 'orange',
    mood: 'smiling',
    preferredSide: 'right',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-13.jpg`,
  },
  {
    id: 'swami-14',
    label: 'Seated Serene Presence',
    robeColor: 'orange',
    mood: 'seated',
    preferredSide: 'left',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-14.jpg`,
  },
  {
    id: 'swami-15',
    label: 'Vibrant Peace Close-Up',
    robeColor: 'orange',
    mood: 'serene',
    preferredSide: 'either',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-15.jpg`,
  },
  {
    id: 'swami-16',
    label: 'Compassion Portrait',
    robeColor: 'orange',
    mood: 'serene',
    preferredSide: 'right',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-16.jpg`,
  },
  {
    id: 'swami-17',
    label: 'Crimson Robe Blessing',
    robeColor: 'crimson',
    mood: 'blessing',
    preferredSide: 'either',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-17.jpg`,
  },
  {
    id: 'swami-18',
    label: 'Attentive Bhajan Listener',
    robeColor: 'orange',
    mood: 'serene',
    preferredSide: 'right',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-18.jpg`,
  },
  {
    id: 'swami-19',
    label: 'Sunlit Aureole Standing',
    robeColor: 'orange',
    mood: 'serene',
    preferredSide: 'either',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-19.jpg`,
  },
  {
    id: 'swami-20',
    label: 'Seated Joyful Clasped Hands',
    robeColor: 'orange',
    mood: 'seated',
    preferredSide: 'left',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-20.jpg`,
  },
  {
    id: 'swami-21',
    label: 'Seated Contemplative Bliss',
    robeColor: 'orange',
    mood: 'seated',
    preferredSide: 'left',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-21.jpg`,
  },
  {
    id: 'swami-22',
    label: 'Calm Direct Darshan',
    robeColor: 'orange',
    mood: 'serene',
    preferredSide: 'either',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-22.jpg`,
  },
  {
    id: 'swami-23',
    label: 'Luminous Humble Grace',
    robeColor: 'orange',
    mood: 'serene',
    preferredSide: 'either',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-23.jpg`,
  },
  {
    id: 'swami-24',
    label: 'Royal Chair Darshan',
    robeColor: 'orange',
    mood: 'seated',
    preferredSide: 'either',
    imageUrl: `${SLIDE_TEMPLATE_CDN_BASE}/swami-portraits/framed-24.jpg`,
  },
];

export type SwamiPortraitFrameShape = 'oval' | 'circle' | 'arch' | 'rounded-rect' | 'square';
export type SwamiFrameMode = 'auto-variety' | SwamiPortraitFrameShape;

export const SWAMI_FRAME_SHAPES: readonly SwamiPortraitFrameShape[] = [
  'arch',
  'oval',
  'rounded-rect',
  'circle',
  'square',
];

export function resolveSwamiFrameShape(
  index: number,
  mode?: SwamiFrameMode | null,
): SwamiPortraitFrameShape {
  if (mode && mode !== 'auto-variety') {
    return mode;
  }
  const safeIdx = ((index % SWAMI_FRAME_SHAPES.length) + SWAMI_FRAME_SHAPES.length) % SWAMI_FRAME_SHAPES.length;
  return SWAMI_FRAME_SHAPES[safeIdx] ?? 'arch';
}

export interface OccasionThemePack {
  id: string;
  name: string;
  shortName: string;
  group: 'festival' | 'regular';
  scheme: 'light' | 'dark';
  themeId: DevotionalThemeId;
  accentHex: string;
  surfaceHex: string;
  textHex: string;
  mutedHex: string;
  badgeBgHex: string;
  badgeTextHex: string;
  chipBgHex: string;
  chipTextHex: string;
  coverBgUrl: string;
  prayerBgUrl: string;
  bhajanBgUrl: string;
  safeInset: SlideSafeInset;
  ornamentSvgId: SlideTemplateDefinition['ornamentSvgId'];
  keywords: readonly string[];
}

function makePackUrls(id: string) {
  return {
    coverBgUrl: `${SLIDE_TEMPLATE_CDN_BASE}/occasions/${id}/cover.jpg`,
    prayerBgUrl: `${SLIDE_TEMPLATE_CDN_BASE}/occasions/${id}/prayer.jpg`,
    bhajanBgUrl: `${SLIDE_TEMPLATE_CDN_BASE}/occasions/${id}/bhajan.jpg`,
  };
}

export const OCCASION_THEME_PACKS: readonly OccasionThemePack[] = [
  {
    id: 'akhanda-bhajan',
    name: 'Akhanda Bhajan',
    shortName: 'Akhanda',
    group: 'festival',
    scheme: 'dark',
    themeId: 'evening-sanctuary',
    accentHex: '#F3C969',
    surfaceHex: '#132042',
    textHex: '#FFFDF7',
    mutedHex: '#D8DFEF',
    badgeBgHex: '#F3C969',
    badgeTextHex: '#121D38',
    chipBgHex: '#1D2F5C',
    chipTextHex: '#FFF8E6',
    ...makePackUrls('akhanda-bhajan'),
    safeInset: { topPct: 11.5, rightPct: 10, bottomPct: 12, leftPct: 10 },
    ornamentSvgId: 'diya-crest',
    keywords: ['akhanda', 'global', '24 hour', '24-hour', 'gab', 'vigil'],
  },
  {
    id: 'swami-birthday',
    name: "Swami's Birthday (Nov 23)",
    shortName: 'Nov 23 Birthday',
    group: 'festival',
    scheme: 'dark',
    themeId: 'evening-sanctuary',
    accentHex: '#F6D37A',
    surfaceHex: '#2B1547',
    textHex: '#FFFDF8',
    mutedHex: '#E8D9F6',
    badgeBgHex: '#F6D37A',
    badgeTextHex: '#27123E',
    chipBgHex: '#3C2061',
    chipTextHex: '#FFF9EA',
    ...makePackUrls('swami-birthday'),
    safeInset: { topPct: 13.5, rightPct: 10.5, bottomPct: 9.5, leftPct: 10.5 },
    ornamentSvgId: 'temple-arch',
    keywords: ['birthday', 'nov 23', 'november 23', '99th', '100th', 'advent', 'avatar'],
  },
  {
    id: 'maha-shivaratri',
    name: 'Maha Shivaratri',
    shortName: 'Shivaratri',
    group: 'festival',
    scheme: 'dark',
    themeId: 'prashanthi-dusk',
    accentHex: '#B6D6F7',
    surfaceHex: '#161F2D',
    textHex: '#F8FBFF',
    mutedHex: '#C2D1E3',
    badgeBgHex: '#B6D6F7',
    badgeTextHex: '#121A26',
    chipBgHex: '#212E42',
    chipTextHex: '#F0F7FF',
    ...makePackUrls('maha-shivaratri'),
    safeInset: { topPct: 9.5, rightPct: 9, bottomPct: 11, leftPct: 9 },
    ornamentSvgId: 'diya-crest',
    keywords: ['shivaratri', 'shivarathri', 'shiva', 'lingodbhava', 'rudram', 'overnight'],
  },
  {
    id: 'guru-poornima',
    name: 'Guru Poornima',
    shortName: 'Guru Poornima',
    group: 'festival',
    scheme: 'dark',
    themeId: 'evening-sanctuary',
    accentHex: '#F4CE83',
    surfaceHex: '#161E3C',
    textHex: '#FFFDF8',
    mutedHex: '#CFD8EE',
    badgeBgHex: '#F4CE83',
    badgeTextHex: '#161E3C',
    chipBgHex: '#222E56',
    chipTextHex: '#FFF7E4',
    ...makePackUrls('guru-poornima'),
    safeInset: { topPct: 14, rightPct: 8, bottomPct: 12, leftPct: 8 },
    ornamentSvgId: 'lotus-corners',
    keywords: ['guru poornima', 'guru purnima', 'purnima', 'poornima', 'vyasa', 'guru'],
  },
  {
    id: 'navaratri-devi',
    name: 'Navaratri / Devi',
    shortName: 'Navaratri',
    group: 'festival',
    scheme: 'light',
    themeId: 'prashanthi-dawn',
    accentHex: '#8E2335',
    surfaceHex: '#FCF4E6',
    textHex: '#2B1519',
    mutedHex: '#6E464D',
    badgeBgHex: '#8E2335',
    badgeTextHex: '#FFF9F0',
    chipBgHex: '#F6E8D1',
    chipTextHex: '#3A191F',
    ...makePackUrls('navaratri-devi'),
    safeInset: { topPct: 14, rightPct: 9.5, bottomPct: 14, leftPct: 9.5 },
    ornamentSvgId: 'temple-arch',
    keywords: ['navaratri', 'dasara', 'dussehra', 'devi', 'durga', 'lalitha', 'shakti'],
  },
  {
    id: 'ganesh-chaturthi',
    name: 'Ganesh Chaturthi',
    shortName: 'Ganesh',
    group: 'festival',
    scheme: 'light',
    themeId: 'dawn-warmth',
    accentHex: '#B84A14',
    surfaceHex: '#FDF5E6',
    textHex: '#2B1B10',
    mutedHex: '#6E4E39',
    badgeBgHex: '#B84A14',
    badgeTextHex: '#FFFDF9',
    chipBgHex: '#F7E7C8',
    chipTextHex: '#3A2112',
    ...makePackUrls('ganesh-chaturthi'),
    safeInset: { topPct: 12, rightPct: 11, bottomPct: 11.5, leftPct: 11 },
    ornamentSvgId: 'temple-arch',
    keywords: ['ganesh', 'ganesha', 'vinayaka', 'chaturthi', 'ganapathi'],
  },
  {
    id: 'rama-navami',
    name: 'Sri Rama Navami',
    shortName: 'Rama Navami',
    group: 'festival',
    scheme: 'light',
    themeId: 'heritage-reverence',
    accentHex: '#9C561E',
    surfaceHex: '#FAF2E1',
    textHex: '#281C12',
    mutedHex: '#6B523F',
    badgeBgHex: '#9C561E',
    badgeTextHex: '#FFFBF2',
    chipBgHex: '#F2E3C6',
    chipTextHex: '#332215',
    ...makePackUrls('rama-navami'),
    safeInset: { topPct: 15, rightPct: 11.5, bottomPct: 14, leftPct: 11.5 },
    ornamentSvgId: 'double-hairline',
    keywords: ['rama', 'ram navami', 'rama navami', 'ayodhya', 'sita'],
  },
  {
    id: 'krishna-janmashtami',
    name: 'Sri Krishna Janmashtami',
    shortName: 'Janmashtami',
    group: 'festival',
    scheme: 'dark',
    themeId: 'evening-sanctuary',
    accentHex: '#ECC768',
    surfaceHex: '#0F273B',
    textHex: '#F8FBFF',
    mutedHex: '#C2DAE8',
    badgeBgHex: '#ECC768',
    badgeTextHex: '#0F273B',
    chipBgHex: '#183C59',
    chipTextHex: '#FFF9E8',
    ...makePackUrls('krishna-janmashtami'),
    safeInset: { topPct: 10.5, rightPct: 9.5, bottomPct: 10.5, leftPct: 9.5 },
    ornamentSvgId: 'lotus-corners',
    keywords: ['krishna', 'janmashtami', 'gokulashtami', 'gokul', 'gopala', 'radha'],
  },
  {
    id: 'christmas-sarva-dharma',
    name: 'Christmas / Sarva Dharma',
    shortName: 'Christmas',
    group: 'festival',
    scheme: 'dark',
    themeId: 'prashanthi-dusk',
    accentHex: '#F2CA6E',
    surfaceHex: '#10261E',
    textHex: '#FFFDF8',
    mutedHex: '#CBE0D6',
    badgeBgHex: '#F2CA6E',
    badgeTextHex: '#10261E',
    chipBgHex: '#18392D',
    chipTextHex: '#FFF9EA',
    ...makePackUrls('christmas-sarva-dharma'),
    safeInset: { topPct: 10, rightPct: 9.5, bottomPct: 10, leftPct: 9.5 },
    ornamentSvgId: 'diya-crest',
    keywords: ['christmas', 'xmas', 'sarva dharma', 'interfaith', 'peace', 'harmony', 'new year'],
  },
  {
    id: 'easwaramma-day',
    name: "Easwaramma Day / Mother's Day",
    shortName: 'Easwaramma',
    group: 'festival',
    scheme: 'light',
    themeId: 'aethereal-lavender',
    accentHex: '#9A4367',
    surfaceHex: '#FCF2F5',
    textHex: '#2D1A23',
    mutedHex: '#6E4C5C',
    badgeBgHex: '#9A4367',
    badgeTextHex: '#FFFDF9',
    chipBgHex: '#F7E1E8',
    chipTextHex: '#3B1E2C',
    ...makePackUrls('easwaramma-day'),
    safeInset: { topPct: 9.5, rightPct: 9.5, bottomPct: 10.5, leftPct: 9.5 },
    ornamentSvgId: 'lotus-corners',
    keywords: ['easwaramma', 'mother', 'may 6', 'womens', 'ladies day', 'bal vikas', 'sse'],
  },
  {
    id: 'dawn-suprabhatham',
    name: 'Dawn Suprabhatham',
    shortName: 'Dawn Orange',
    group: 'regular',
    scheme: 'light',
    themeId: 'dawn-warmth',
    accentHex: '#C25914',
    surfaceHex: '#FFF7EA',
    textHex: '#2C1D13',
    mutedHex: '#6F523D',
    badgeBgHex: '#C25914',
    badgeTextHex: '#FFFDF8',
    chipBgHex: '#FBE8CA',
    chipTextHex: '#3B2212',
    ...makePackUrls('dawn-suprabhatham'),
    safeInset: { topPct: 8.5, rightPct: 8.5, bottomPct: 15, leftPct: 8.5 },
    ornamentSvgId: 'clean-bar',
    keywords: ['suprabhatham', 'morning', 'dawn', 'omkar', 'nagarsankirtan', 'sunrise'],
  },
  {
    id: 'periwinkle-blossom',
    name: 'Periwinkle Blossom Satsang',
    shortName: 'Periwinkle',
    group: 'regular',
    scheme: 'light',
    themeId: 'aethereal-lavender',
    accentHex: '#465496',
    surfaceHex: '#F3F5FC',
    textHex: '#1B2142',
    mutedHex: '#505B84',
    badgeBgHex: '#465496',
    badgeTextHex: '#FFFFFF',
    chipBgHex: '#E5E9F8',
    chipTextHex: '#1B2142',
    ...makePackUrls('periwinkle-blossom'),
    safeInset: { topPct: 9, rightPct: 9, bottomPct: 9.5, leftPct: 9 },
    ornamentSvgId: 'lotus-corners',
    keywords: ['sunday', 'thursday', 'satsang', 'regular', 'center', 'blossom', 'spring'],
  },
  {
    id: 'afternoon-sandalwood',
    name: 'Afternoon Sandalwood',
    shortName: 'Sandalwood',
    group: 'regular',
    scheme: 'light',
    themeId: 'stillness-minimal',
    accentHex: '#845A32',
    surfaceHex: '#F6F0E6',
    textHex: '#241D17',
    mutedHex: '#66584A',
    badgeBgHex: '#845A32',
    badgeTextHex: '#FFFDF8',
    chipBgHex: '#ECE1CF',
    chipTextHex: '#2C2117',
    ...makePackUrls('afternoon-sandalwood'),
    safeInset: { topPct: 9.5, rightPct: 8.5, bottomPct: 9.5, leftPct: 8.5 },
    ornamentSvgId: 'double-hairline',
    keywords: ['afternoon', 'classic', 'sandalwood', 'minimal', 'practice'],
  },
  {
    id: 'evening-satsang',
    name: 'Evening Sanctuary Satsang',
    shortName: 'Evening',
    group: 'regular',
    scheme: 'dark',
    themeId: 'evening-sanctuary',
    accentHex: '#E8B85C',
    surfaceHex: '#182136',
    textHex: '#FAF6ED',
    mutedHex: '#BEC7DC',
    badgeBgHex: '#E8B85C',
    badgeTextHex: '#182136',
    chipBgHex: '#253252',
    chipTextHex: '#FFF8EA',
    ...makePackUrls('evening-satsang'),
    safeInset: { topPct: 8.5, rightPct: 7.5, bottomPct: 9.5, leftPct: 7.5 },
    ornamentSvgId: 'diya-crest',
    keywords: ['evening', 'dusk', 'thursday evening', 'arati', 'twilight'],
  },
  {
    id: 'midnight-plum-silk',
    name: 'Midnight Plum Silk',
    shortName: 'Midnight Plum',
    group: 'regular',
    scheme: 'dark',
    themeId: 'evening-sanctuary',
    accentHex: '#F0C578',
    surfaceHex: '#2B1531',
    textHex: '#FFFBF7',
    mutedHex: '#DFC5E6',
    badgeBgHex: '#F0C578',
    badgeTextHex: '#2B1531',
    chipBgHex: '#41204A',
    chipTextHex: '#FFF6E8',
    ...makePackUrls('midnight-plum-silk'),
    safeInset: { topPct: 8.5, rightPct: 8, bottomPct: 8.5, leftPct: 8 },
    ornamentSvgId: 'diya-crest',
    keywords: ['overnight', 'night', 'midnight', 'vigil', 'plum'],
  },
  {
    id: 'emerald-sanctuary',
    name: 'Emerald Tulsi Sanctuary',
    shortName: 'Emerald',
    group: 'regular',
    scheme: 'light',
    themeId: 'olive-faithful',
    accentHex: '#356649',
    surfaceHex: '#F1F6F1',
    textHex: '#1A2920',
    mutedHex: '#4E6658',
    badgeBgHex: '#356649',
    badgeTextHex: '#FFFFFF',
    chipBgHex: '#E1ECE2',
    chipTextHex: '#1A2920',
    ...makePackUrls('emerald-sanctuary'),
    safeInset: { topPct: 9.5, rightPct: 9.5, bottomPct: 9.5, leftPct: 9.5 },
    ornamentSvgId: 'tulsi-frame',
    keywords: ['green', 'tulsi', 'nature', 'earth', 'eco', 'youth'],
  },
];

export function getOccasionPackById(id?: string | null): OccasionThemePack | null {
  if (!id || id === 'auto') return null;
  return OCCASION_THEME_PACKS.find((p) => p.id === id) ?? null;
}

export function getSlideSafeInset(
  pack?: OccasionThemePack | null,
  template?: SlideTemplateDefinition | null,
): SlideSafeInset {
  return pack?.safeInset ?? template?.safeInset ?? DEFAULT_SLIDE_SAFE_INSET;
}

export function autoPickOccasionPack(opts?: {
  occasionText?: string | null;
  localHour?: number;
}): OccasionThemePack {
  const hay = (opts?.occasionText || '').trim().toLowerCase();
  if (hay) {
    for (const pack of OCCASION_THEME_PACKS) {
      if (pack.keywords.some((kw) => hay.includes(kw))) {
        return pack;
      }
    }
  }
  const hour =
    typeof opts?.localHour === 'number' && Number.isFinite(opts.localHour)
      ? opts.localHour
      : new Date().getHours();
  if (hour >= 5 && hour < 9) {
    return getOccasionPackById('dawn-suprabhatham') ?? OCCASION_THEME_PACKS[0];
  }
  if (hour >= 9 && hour < 13) {
    return getOccasionPackById('periwinkle-blossom') ?? OCCASION_THEME_PACKS[0];
  }
  if (hour >= 13 && hour < 17) {
    return getOccasionPackById('afternoon-sandalwood') ?? OCCASION_THEME_PACKS[0];
  }
  if (hour >= 17 && hour < 21) {
    return getOccasionPackById('evening-satsang') ?? OCCASION_THEME_PACKS[0];
  }
  return getOccasionPackById('midnight-plum-silk') ?? OCCASION_THEME_PACKS[0];
}

export function getSwamiPortraitById(id?: string | null): SwamiPortraitCutout | null {
  if (!id) return null;
  return SWAMI_PORTRAIT_CUTOUTS.find((p) => p.id === id) ?? null;
}

export function pickSwamiPortraitForSlide(
  index: number,
  mode?: string | null,
  preferredSide?: 'left' | 'right',
): SwamiPortraitCutout | null {
  if (mode === 'none') return null;
  if (mode && mode !== 'auto-cycle') {
    const fixed = getSwamiPortraitById(mode);
    if (fixed) return fixed;
  }
  if (SWAMI_PORTRAIT_CUTOUTS.length === 0) return null;
  const sideMatches = preferredSide
    ? SWAMI_PORTRAIT_CUTOUTS.filter(
        (p) => p.preferredSide === preferredSide || p.preferredSide === 'either',
      )
    : SWAMI_PORTRAIT_CUTOUTS;
  const pool = sideMatches.length > 0 ? sideMatches : SWAMI_PORTRAIT_CUTOUTS;
  const safeIdx = ((index % pool.length) + pool.length) % pool.length;
  return pool[safeIdx] ?? SWAMI_PORTRAIT_CUTOUTS[0];
}
