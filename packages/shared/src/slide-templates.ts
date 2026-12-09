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
