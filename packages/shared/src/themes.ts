export type DevotionalThemeId =
  | 'dawn-warmth'
  | 'stillness-minimal'
  | 'evening-sanctuary'
  | 'heritage-reverence'
  | 'olive-faithful'
  | 'terracotta-hope'
  | 'harmony-sky'
  | 'aethereal-lavender'
  | 'prashanthi-dawn'
  | 'prashanthi-dusk'
  | 'human-values-dawn'
  | 'human-values-dusk';

export type ThemePreference = 'system' | DevotionalThemeId;

export type PlatformVisualStyle = 'ios' | 'android';

export type PlatformStylePreference = 'auto' | PlatformVisualStyle;

export type BrandIconVariant =
  | 'gold'
  | 'terracotta'
  | 'green'
  | 'blue'
  | 'sandalwood'
  | 'indigo-gold'
  | 'crimson-brass'
  | 'lavender'
  | 'royal-saffron'
  | 'sapphire-saffron';

export interface DevotionalThemeDefinition {
  id: DevotionalThemeId;
  name: string;
  shortName: string;
  tagline: string;
  scheme: 'light' | 'dark';
  bg: string;
  surface: string;
  surfaceRaised: string;
  border: string;
  borderStrong: string;
  text: string;
  textMuted: string;
  accent: string;
  accentSecondary: string;
  accentText: string;
  btnGradStart: string;
  btnGradEnd: string;
  specularRim: string;
  ambientShadow: string;
  glassBg: string;
  glassBorder: string;
  tonalContainer: string;
  activeIndicatorBg: string;
  rippleColor: string;
  sliderTrackBg: string;
  sliderFillStart: string;
  sliderFillEnd: string;
  sliderThumbBg: string;
  sliderThumbBorder: string;
  chipBg: string;
  badgeSuccessBg: string;
  badgeSuccessText: string;
  danger: string;
  dangerBg: string;
  youtubeBg: string;
  youtubeText: string;
  sketchInk: string;
  sketchOpacity: number;
  brandIcon: BrandIconVariant;
  swatches: readonly [string, string, string, string];
}

export const DEFAULT_LIGHT_THEME_ID: DevotionalThemeId = 'stillness-minimal';
export const DEFAULT_GUEST_THEME_ID: DevotionalThemeId = 'stillness-minimal';
export const DEFAULT_DARK_THEME_ID: DevotionalThemeId = 'evening-sanctuary';

export const DEVOTIONAL_THEMES: readonly DevotionalThemeDefinition[] = [
  {
    id: 'dawn-warmth',
    name: 'Dawn & Sacred Warmth',
    shortName: 'Dawn',
    tagline: 'Warm ivory, saffron & muted gold',
    scheme: 'light',
    bg: '#FBF8F1',
    surface: '#F3ECE0',
    surfaceRaised: '#EADFC9',
    border: '#DFCEB4',
    borderStrong: '#CBB28D',
    text: '#2E231C',
    textMuted: '#6E5D52',
    accent: '#C4631D',
    accentSecondary: '#C89B3C',
    accentText: '#FFFDF9',
    btnGradStart: '#B85614',
    btnGradEnd: '#9E460D',
    specularRim: 'rgba(255, 248, 232, 0.55)',
    ambientShadow: 'rgba(196, 99, 29, 0.34)',
    glassBg: 'rgba(243, 236, 224, 0.78)',
    glassBorder: 'rgba(255, 249, 238, 0.65)',
    tonalContainer: '#EDE2D0',
    activeIndicatorBg: 'rgba(196, 99, 29, 0.16)',
    rippleColor: 'rgba(196, 99, 29, 0.2)',
    sliderTrackBg: 'rgba(218, 200, 173, 0.78)',
    sliderFillStart: '#C89B3C',
    sliderFillEnd: '#C4631D',
    sliderThumbBg: '#FFFDF9',
    sliderThumbBorder: '#B85614',
    chipBg: '#EFE2CE',
    badgeSuccessBg: '#E4F3EA',
    badgeSuccessText: '#137333',
    danger: '#B71C1C',
    dangerBg: '#FDECEA',
    youtubeBg: '#B91C1C',
    youtubeText: '#FFFFFF',
    sketchInk: '#B85A18',
    sketchOpacity: 0.4,
    brandIcon: 'gold',
    swatches: ['#FBF8F1', '#F3ECE0', '#C4631D', '#C89B3C'],
  },
  {
    id: 'stillness-minimal',
    name: 'Stillness & Minimalism',
    shortName: 'Stillness',
    tagline: 'Alabaster, sandalwood & calm sage',
    scheme: 'light',
    bg: '#F8F9F7',
    surface: '#EFECE6',
    surfaceRaised: '#E4E0D8',
    border: '#D6D1C7',
    borderStrong: '#BDB6A8',
    text: '#262A29',
    textMuted: '#5F6663',
    accent: '#8C6A4A',
    accentSecondary: '#688071',
    accentText: '#FFFDF9',
    btnGradStart: '#8C6A4A',
    btnGradEnd: '#745539',
    specularRim: 'rgba(255, 255, 255, 0.58)',
    ambientShadow: 'rgba(140, 106, 74, 0.30)',
    glassBg: 'rgba(239, 236, 230, 0.78)',
    glassBorder: 'rgba(255, 255, 255, 0.68)',
    tonalContainer: '#E7E4DC',
    activeIndicatorBg: 'rgba(140, 106, 74, 0.16)',
    rippleColor: 'rgba(140, 106, 74, 0.2)',
    sliderTrackBg: 'rgba(205, 201, 191, 0.80)',
    sliderFillStart: '#688071',
    sliderFillEnd: '#8C6A4A',
    sliderThumbBg: '#FFFFFF',
    sliderThumbBorder: '#745539',
    chipBg: '#E6E2D9',
    badgeSuccessBg: '#E1EFE6',
    badgeSuccessText: '#2A5940',
    danger: '#B3261E',
    dangerBg: '#FBEAE8',
    youtubeBg: '#B3261E',
    youtubeText: '#FFFFFF',
    sketchInk: '#7A5E44',
    sketchOpacity: 0.4,
    brandIcon: 'sandalwood',
    swatches: ['#F8F9F7', '#EFECE6', '#8C6A4A', '#688071'],
  },
  {
    id: 'evening-sanctuary',
    name: 'Evening Sanctuary',
    shortName: 'Evening',
    tagline: 'Midnight indigo, lamp gold & warm amber',
    scheme: 'dark',
    bg: '#121624',
    surface: '#1C2236',
    surfaceRaised: '#262F4A',
    border: '#343F5E',
    borderStrong: '#4A5880',
    text: '#F2EDE4',
    textMuted: '#A6AEC2',
    accent: '#E5B85C',
    accentSecondary: '#C97A40',
    accentText: '#121624',
    btnGradStart: '#ECC572',
    btnGradEnd: '#D9A848',
    specularRim: 'rgba(255, 241, 204, 0.42)',
    ambientShadow: 'rgba(229, 184, 92, 0.28)',
    glassBg: 'rgba(28, 34, 54, 0.74)',
    glassBorder: 'rgba(229, 184, 92, 0.28)',
    tonalContainer: '#232B42',
    activeIndicatorBg: 'rgba(229, 184, 92, 0.22)',
    rippleColor: 'rgba(229, 184, 92, 0.25)',
    sliderTrackBg: 'rgba(63, 75, 108, 0.75)',
    sliderFillStart: '#C97A40',
    sliderFillEnd: '#E5B85C',
    sliderThumbBg: '#FDF6E3',
    sliderThumbBorder: '#E5B85C',
    chipBg: '#27304B',
    badgeSuccessBg: '#193528',
    badgeSuccessText: '#8CE0AE',
    danger: '#FF8A80',
    dangerBg: '#3B1818',
    youtubeBg: '#DC2626',
    youtubeText: '#FFFFFF',
    sketchInk: '#E5B85C',
    sketchOpacity: 0.4,
    brandIcon: 'indigo-gold',
    swatches: ['#121624', '#1C2236', '#E5B85C', '#C97A40'],
  },
  {
    id: 'heritage-reverence',
    name: 'Heritage & Reverence',
    shortName: 'Heritage',
    tagline: 'Cream linen, deep crimson & antique brass',
    scheme: 'light',
    bg: '#FAF6F0',
    surface: '#F2E8DF',
    surfaceRaised: '#E9DBD0',
    border: '#DBC7B8',
    borderStrong: '#C2A896',
    text: '#291B1B',
    textMuted: '#6B5557',
    accent: '#7A1F2B',
    accentSecondary: '#B88A44',
    accentText: '#FFFDF9',
    btnGradStart: '#8D2634',
    btnGradEnd: '#6B1924',
    specularRim: 'rgba(255, 240, 232, 0.45)',
    ambientShadow: 'rgba(122, 31, 43, 0.34)',
    glassBg: 'rgba(242, 232, 223, 0.80)',
    glassBorder: 'rgba(255, 248, 240, 0.65)',
    tonalContainer: '#EBDDD1',
    activeIndicatorBg: 'rgba(122, 31, 43, 0.14)',
    rippleColor: 'rgba(122, 31, 43, 0.18)',
    sliderTrackBg: 'rgba(213, 194, 180, 0.80)',
    sliderFillStart: '#B88A44',
    sliderFillEnd: '#7A1F2B',
    sliderThumbBg: '#FFFDF9',
    sliderThumbBorder: '#7A1F2B',
    chipBg: '#EADCD1',
    badgeSuccessBg: '#E3F2E8',
    badgeSuccessText: '#1A5E36',
    danger: '#9B1C1C',
    dangerBg: '#FCE8E8',
    youtubeBg: '#9B1C1C',
    youtubeText: '#FFFFFF',
    sketchInk: '#7A1F2B',
    sketchOpacity: 0.39,
    brandIcon: 'crimson-brass',
    swatches: ['#FAF6F0', '#F2E8DF', '#7A1F2B', '#B88A44'],
  },
  {
    id: 'olive-faithful',
    name: 'Olive & Faithful Green',
    shortName: 'Olive',
    tagline: 'Soft moss, olive leaf & calm sage',
    scheme: 'light',
    bg: '#F5F7F2',
    surface: '#E6EAE2',
    surfaceRaised: '#DBE1D5',
    border: '#C8D1C2',
    borderStrong: '#A9B5A1',
    text: '#2A312D',
    textMuted: '#55665D',
    accent: '#5D7D6D',
    accentSecondary: '#6E857A',
    accentText: '#FFFFFF',
    btnGradStart: '#5D7D6D',
    btnGradEnd: '#4A695A',
    specularRim: 'rgba(255, 255, 255, 0.55)',
    ambientShadow: 'rgba(93, 125, 109, 0.30)',
    glassBg: 'rgba(230, 234, 226, 0.80)',
    glassBorder: 'rgba(255, 255, 255, 0.68)',
    tonalContainer: '#DCE3D6',
    activeIndicatorBg: 'rgba(93, 125, 109, 0.16)',
    rippleColor: 'rgba(93, 125, 109, 0.2)',
    sliderTrackBg: 'rgba(196, 205, 190, 0.82)',
    sliderFillStart: '#6E857A',
    sliderFillEnd: '#4A695A',
    sliderThumbBg: '#FFFFFF',
    sliderThumbBorder: '#4A695A',
    chipBg: '#DCE2D6',
    badgeSuccessBg: '#DCEFE3',
    badgeSuccessText: '#1F5A38',
    danger: '#B3261E',
    dangerBg: '#FDECEA',
    youtubeBg: '#B91C1C',
    youtubeText: '#FFFFFF',
    sketchInk: '#4C6B5C',
    sketchOpacity: 0.4,
    brandIcon: 'green',
    swatches: ['#F5F7F2', '#E6EAE2', '#5D7D6D', '#6E857A'],
  },
  {
    id: 'terracotta-hope',
    name: 'Terracotta & Hope',
    shortName: 'Terracotta',
    tagline: 'Warm sandstone, terracotta & sienna',
    scheme: 'light',
    bg: '#FAF3EB',
    surface: '#EEE2D4',
    surfaceRaised: '#E4D3C0',
    border: '#D9C2AC',
    borderStrong: '#BF9F83',
    text: '#4F3A31',
    textMuted: '#6A584E',
    accent: '#D17A5B',
    accentSecondary: '#BC6A4A',
    accentText: '#FFFDF9',
    btnGradStart: '#B85A3A',
    btnGradEnd: '#984529',
    specularRim: 'rgba(255, 245, 235, 0.54)',
    ambientShadow: 'rgba(188, 106, 74, 0.34)',
    glassBg: 'rgba(238, 226, 212, 0.80)',
    glassBorder: 'rgba(255, 248, 240, 0.65)',
    tonalContainer: '#E7D7C6',
    activeIndicatorBg: 'rgba(184, 90, 58, 0.16)',
    rippleColor: 'rgba(184, 90, 58, 0.2)',
    sliderTrackBg: 'rgba(214, 192, 170, 0.82)',
    sliderFillStart: '#D17A5B',
    sliderFillEnd: '#984529',
    sliderThumbBg: '#FFFDF9',
    sliderThumbBorder: '#984529',
    chipBg: '#E7D7C5',
    badgeSuccessBg: '#E3F2E8',
    badgeSuccessText: '#1D5E3A',
    danger: '#A61B1B',
    dangerBg: '#FCE8E8',
    youtubeBg: '#B91C1C',
    youtubeText: '#FFFFFF',
    sketchInk: '#B85A3A',
    sketchOpacity: 0.4,
    brandIcon: 'terracotta',
    swatches: ['#FAF3EB', '#EEE2D4', '#D17A5B', '#BC6A4A'],
  },
  {
    id: 'harmony-sky',
    name: 'Harmony & Blue Sky',
    shortName: 'Harmony',
    tagline: 'Soft cloud sky, azure & steel blue',
    scheme: 'light',
    bg: '#EDF2F7',
    surface: '#DDE6ED',
    surfaceRaised: '#CFDBE6',
    border: '#BCCAD8',
    borderStrong: '#98ADC2',
    text: '#2C3A4A',
    textMuted: '#526478',
    accent: '#6D9DC5',
    accentSecondary: '#5D8CAF',
    accentText: '#FFFFFF',
    btnGradStart: '#3D6E96',
    btnGradEnd: '#2D5678',
    specularRim: 'rgba(255, 255, 255, 0.6)',
    ambientShadow: 'rgba(61, 110, 150, 0.30)',
    glassBg: 'rgba(221, 230, 237, 0.80)',
    glassBorder: 'rgba(255, 255, 255, 0.72)',
    tonalContainer: '#D3DFE9',
    activeIndicatorBg: 'rgba(61, 110, 150, 0.16)',
    rippleColor: 'rgba(61, 110, 150, 0.2)',
    sliderTrackBg: 'rgba(184, 200, 215, 0.82)',
    sliderFillStart: '#6D9DC5',
    sliderFillEnd: '#2D5678',
    sliderThumbBg: '#FFFFFF',
    sliderThumbBorder: '#2D5678',
    chipBg: '#D4E0EA',
    badgeSuccessBg: '#DFF1E8',
    badgeSuccessText: '#195E3D',
    danger: '#B3261E',
    dangerBg: '#FCE8E8',
    youtubeBg: '#B91C1C',
    youtubeText: '#FFFFFF',
    sketchInk: '#3D6E96',
    sketchOpacity: 0.4,
    brandIcon: 'blue',
    swatches: ['#EDF2F7', '#DDE6ED', '#6D9DC5', '#5D8CAF'],
  },
  {
    id: 'aethereal-lavender',
    name: 'Aethereal & Lavender',
    shortName: 'Lavender',
    tagline: 'Deep twilight violet, plum & soft lilac',
    scheme: 'dark',
    bg: '#2A2735',
    surface: '#3C394D',
    surfaceRaised: '#49455D',
    border: '#57516E',
    borderStrong: '#6F688C',
    text: '#E6E0F5',
    textMuted: '#B0A4C6',
    accent: '#A49BC2',
    accentSecondary: '#8877A8',
    accentText: '#1C1829',
    btnGradStart: '#B5ACD3',
    btnGradEnd: '#988EB8',
    specularRim: 'rgba(235, 228, 255, 0.42)',
    ambientShadow: 'rgba(164, 155, 194, 0.28)',
    glassBg: 'rgba(60, 57, 77, 0.76)',
    glassBorder: 'rgba(181, 172, 211, 0.30)',
    tonalContainer: '#454158',
    activeIndicatorBg: 'rgba(181, 172, 211, 0.24)',
    rippleColor: 'rgba(181, 172, 211, 0.25)',
    sliderTrackBg: 'rgba(92, 86, 118, 0.80)',
    sliderFillStart: '#8877A8',
    sliderFillEnd: '#B5ACD3',
    sliderThumbBg: '#F6F3FF',
    sliderThumbBorder: '#B5ACD3',
    chipBg: '#4A4660',
    badgeSuccessBg: '#223D34',
    badgeSuccessText: '#95E3C2',
    danger: '#FF9494',
    dangerBg: '#4B242C',
    youtubeBg: '#DC2626',
    youtubeText: '#FFFFFF',
    sketchInk: '#C2B6E0',
    sketchOpacity: 0.4,
    brandIcon: 'lavender',
    swatches: ['#2A2735', '#3C394D', '#A49BC2', '#8877A8'],
  },
  {
    id: 'prashanthi-dawn',
    name: 'Prashanthi Home · Dawn',
    shortName: 'Prashanthi Dawn',
    tagline: 'Warm parchment, temple saffron & muted gold',
    scheme: 'light',
    bg: '#FAF7F2',
    surface: '#F2ECE1',
    surfaceRaised: '#FFFDF9',
    border: '#E1DDD8',
    borderStrong: '#C8C4BE',
    text: '#2A211B',
    textMuted: '#68594E',
    accent: '#AE4E0F',
    accentSecondary: '#C89B3C',
    accentText: '#FFFDF9',
    btnGradStart: '#B55413',
    btnGradEnd: '#9E460D',
    specularRim: 'rgba(255, 255, 255, 0.55)',
    ambientShadow: 'rgba(196, 99, 29, 0.28)',
    glassBg: 'rgba(255, 253, 249, 0.72)',
    glassBorder: 'rgba(255, 255, 255, 0.65)',
    tonalContainer: '#EAE1D3',
    activeIndicatorBg: 'rgba(196, 99, 29, 0.14)',
    rippleColor: 'rgba(196, 99, 29, 0.18)',
    sliderTrackBg: 'rgba(200, 196, 190, 0.72)',
    sliderFillStart: '#C89B3C',
    sliderFillEnd: '#C4631D',
    sliderThumbBg: '#FFFDF9',
    sliderThumbBorder: '#AE4E0F',
    chipBg: '#EBE3D5',
    badgeSuccessBg: '#E4F3EA',
    badgeSuccessText: '#137333',
    danger: '#B71C1C',
    dangerBg: '#FDECEA',
    youtubeBg: '#B91C1C',
    youtubeText: '#FFFFFF',
    sketchInk: '#B55413',
    sketchOpacity: 0.4,
    brandIcon: 'gold',
    swatches: ['#FAF7F2', '#F2ECE1', '#C4631D', '#C89B3C'],
  },
  {
    id: 'prashanthi-dusk',
    name: 'Prashanthi Home · Dusk',
    shortName: 'Prashanthi Dusk',
    tagline: 'Mandir night indigo, deep gold & warm copper',
    scheme: 'dark',
    bg: '#111521',
    surface: '#1A2032',
    surfaceRaised: '#222A42',
    border: '#343948',
    borderStrong: '#4E525D',
    text: '#F3EFE6',
    textMuted: '#A7B0C4',
    accent: '#E5B85C',
    accentSecondary: '#C97A40',
    accentText: '#111521',
    btnGradStart: '#ECC570',
    btnGradEnd: '#D6A544',
    specularRim: 'rgba(255, 255, 255, 0.22)',
    ambientShadow: 'rgba(229, 184, 92, 0.24)',
    glassBg: 'rgba(26, 32, 50, 0.68)',
    glassBorder: 'rgba(229, 184, 92, 0.24)',
    tonalContainer: '#222A42',
    activeIndicatorBg: 'rgba(229, 184, 92, 0.20)',
    rippleColor: 'rgba(229, 184, 92, 0.24)',
    sliderTrackBg: 'rgba(62, 72, 100, 0.76)',
    sliderFillStart: '#C97A40',
    sliderFillEnd: '#E5B85C',
    sliderThumbBg: '#F3EFE6',
    sliderThumbBorder: '#E5B85C',
    chipBg: '#252E47',
    badgeSuccessBg: '#173327',
    badgeSuccessText: '#8CE0AE',
    danger: '#FF8A80',
    dangerBg: '#3B1818',
    youtubeBg: '#DC2626',
    youtubeText: '#FFFFFF',
    sketchInk: '#E8BE68',
    sketchOpacity: 0.4,
    brandIcon: 'indigo-gold',
    swatches: ['#111521', '#1A2032', '#E5B85C', '#C97A40'],
  },
  {
    id: 'human-values-dawn',
    name: 'Human Values · Dawn',
    shortName: 'Values Dawn',
    tagline: 'Lotus ivory, petal royal blue & Sarva Dharma saffron',
    scheme: 'light',
    bg: '#F9FAFC',
    surface: '#EEF3F8',
    surfaceRaised: '#FFFFFF',
    border: '#CFDCE9',
    borderStrong: '#AFC4D9',
    text: '#0B2545',
    textMuted: '#48607C',
    accent: '#0D4C8B',
    accentSecondary: '#DF6B1B',
    accentText: '#FFFFFF',
    btnGradStart: '#BC540D',
    btnGradEnd: '#A14507',
    specularRim: 'rgba(255, 255, 255, 0.65)',
    ambientShadow: 'rgba(223, 107, 27, 0.30)',
    glassBg: 'rgba(238, 243, 248, 0.74)',
    glassBorder: 'rgba(255, 255, 255, 0.75)',
    tonalContainer: '#E2ECF6',
    activeIndicatorBg: 'rgba(13, 76, 139, 0.14)',
    rippleColor: 'rgba(13, 76, 139, 0.18)',
    sliderTrackBg: 'rgba(186, 204, 224, 0.78)',
    sliderFillStart: '#F4A962',
    sliderFillEnd: '#DF6B1B',
    sliderThumbBg: '#FFFFFF',
    sliderThumbBorder: '#BC540D',
    chipBg: '#E4EDF6',
    badgeSuccessBg: '#E3F2EC',
    badgeSuccessText: '#146C43',
    danger: '#B71C1C',
    dangerBg: '#FDECEA',
    youtubeBg: '#B91C1C',
    youtubeText: '#FFFFFF',
    sketchInk: '#0D4C8B',
    sketchOpacity: 0.39,
    brandIcon: 'royal-saffron',
    swatches: ['#F9FAFC', '#EEF3F8', '#0D4C8B', '#DF6B1B'],
  },
  {
    id: 'human-values-dusk',
    name: 'Human Values · Dusk',
    shortName: 'Values Dusk',
    tagline: 'Deep lotus sapphire, luminous saffron & petal blue',
    scheme: 'dark',
    bg: '#0A192F',
    surface: '#112645',
    surfaceRaised: '#18345E',
    border: '#283D5B',
    borderStrong: '#3C516F',
    text: '#F7F9FC',
    textMuted: '#9FB5D1',
    accent: '#4A90E2',
    accentSecondary: '#F0822E',
    accentText: '#0A192F',
    btnGradStart: '#F58F3D',
    btnGradEnd: '#DF6E1C',
    specularRim: 'rgba(255, 255, 255, 0.22)',
    ambientShadow: 'rgba(240, 130, 46, 0.26)',
    glassBg: 'rgba(17, 38, 69, 0.72)',
    glassBorder: 'rgba(240, 130, 46, 0.28)',
    tonalContainer: '#18345E',
    activeIndicatorBg: 'rgba(74, 144, 226, 0.22)',
    rippleColor: 'rgba(74, 144, 226, 0.26)',
    sliderTrackBg: 'rgba(56, 86, 132, 0.76)',
    sliderFillStart: '#F0822E',
    sliderFillEnd: '#F6B97A',
    sliderThumbBg: '#F7F9FC',
    sliderThumbBorder: '#F0822E',
    chipBg: '#19355F',
    badgeSuccessBg: '#13352D',
    badgeSuccessText: '#7EE0B5',
    danger: '#FF8A80',
    dangerBg: '#3E1B24',
    youtubeBg: '#DC2626',
    youtubeText: '#FFFFFF',
    sketchInk: '#F0822E',
    sketchOpacity: 0.4,
    brandIcon: 'sapphire-saffron',
    swatches: ['#0A192F', '#112645', '#4A90E2', '#F0822E'],
  },
] as const;

export const DEVOTIONAL_THEMES_BY_ID: Record<DevotionalThemeId, DevotionalThemeDefinition> =
  Object.fromEntries(DEVOTIONAL_THEMES.map((theme) => [theme.id, theme])) as Record<
    DevotionalThemeId,
    DevotionalThemeDefinition
  >;

export function isValidDevotionalThemeId(value: unknown): value is DevotionalThemeId {
  return typeof value === 'string' && value in DEVOTIONAL_THEMES_BY_ID;
}

export function isValidThemePreference(value: unknown): value is ThemePreference {
  return value === 'system' || isValidDevotionalThemeId(value);
}

/**
 * Resolves a stored theme preference (`'system'`, legacy `'light'`/`'dark'`, or a
 * `DevotionalThemeId`) into a concrete `DevotionalThemeDefinition`.
 */
export function resolveDevotionalTheme(
  preference: ThemePreference | 'light' | 'dark' | null | undefined,
  systemScheme: 'light' | 'dark',
): DevotionalThemeDefinition {
  if (isValidDevotionalThemeId(preference)) {
    return DEVOTIONAL_THEMES_BY_ID[preference];
  }
  if (preference === 'light') {
    return DEVOTIONAL_THEMES_BY_ID[DEFAULT_LIGHT_THEME_ID];
  }
  if (preference === 'dark') {
    return DEVOTIONAL_THEMES_BY_ID[DEFAULT_DARK_THEME_ID];
  }
  return systemScheme === 'dark'
    ? DEVOTIONAL_THEMES_BY_ID[DEFAULT_DARK_THEME_ID]
    : DEVOTIONAL_THEMES_BY_ID[DEFAULT_LIGHT_THEME_ID];
}

/**
 * Detects whether the browser environment is Android or iOS (including iPadOS
 * reporting MacIntel with touch points) so Web & Mobile Web render platform-native
 * Liquid Glass (iOS/Desktop) vs Material 3 Expressive (Android) controls.
 */
export function detectWebPlatformStyle(
  userAgent = '',
  platformHint = '',
  maxTouchPoints = 0,
): PlatformVisualStyle {
  const combined = `${userAgent} ${platformHint}`.toLowerCase();
  if (combined.includes('android')) {
    return 'android';
  }
  if (/iphone|ipad|ipod/.test(combined)) {
    return 'ios';
  }
  if (combined.includes('mac') && maxTouchPoints > 1) {
    return 'ios';
  }
  return 'ios';
}

export function resolvePlatformVisualStyle(
  preference: PlatformStylePreference | null | undefined,
  detected: PlatformVisualStyle,
): PlatformVisualStyle {
  if (preference === 'ios' || preference === 'android') {
    return preference;
  }
  return detected;
}

export type DevotionalSketchId =
  | '01-krishna-idol'
  | '02-double-abhaya'
  | '03-chin-rest-smile'
  | '04-serene-closeup'
  | '05-radiant-joy'
  | '06-contemplative-hand'
  | '07-lingam-darshan'
  | '08-abhaya-letter'
  | '09-walking-shadow'
  | '10-young-sai-standing'
  | '11-blessing-smile-closeup'
  | '12-serene-listening'
  | '13-ecstatic-bhajan'
  | '14-silence-contemplation';

export const DEVOTIONAL_SKETCH_IDS: readonly DevotionalSketchId[] = [
  '01-krishna-idol',
  '02-double-abhaya',
  '03-chin-rest-smile',
  '04-serene-closeup',
  '05-radiant-joy',
  '06-contemplative-hand',
  '07-lingam-darshan',
  '08-abhaya-letter',
  '09-walking-shadow',
  '10-young-sai-standing',
  '11-blessing-smile-closeup',
  '12-serene-listening',
  '13-ecstatic-bhajan',
  '14-silence-contemplation',
] as const;

export const DEFAULT_SKETCH_ID: DevotionalSketchId = '01-krishna-idol';

export const SKETCH_DEITY_TAGS = [
  'Sai',
  'Krishna',
  'Shiva',
  'Devi',
  'Rama',
  'Ganesha',
  'Narayana',
  'Guru',
  'Sarva Dharma',
  'Vittala',
  'Hanuman',
  'Subrahmanya',
  'Jesus',
  'Universal',
  'Allah',
  'Ayyappa',
  'Buddha',
] as const;

export type SketchDeityTag = (typeof SKETCH_DEITY_TAGS)[number];

const CANONICAL_SKETCH_DEITY_BY_LOWER = new Map<string, string>(
  SKETCH_DEITY_TAGS.map((tag) => [tag.toLowerCase(), tag]),
);
CANONICAL_SKETCH_DEITY_BY_LOWER.set('anjaneya', 'Hanuman');
CANONICAL_SKETCH_DEITY_BY_LOWER.set('ganesh', 'Ganesha');
CANONICAL_SKETCH_DEITY_BY_LOWER.set('vinayaka', 'Ganesha');
CANONICAL_SKETCH_DEITY_BY_LOWER.set('siva', 'Shiva');
CANONICAL_SKETCH_DEITY_BY_LOWER.set('shankar', 'Shiva');
CANONICAL_SKETCH_DEITY_BY_LOWER.set('shankara', 'Shiva');
CANONICAL_SKETCH_DEITY_BY_LOWER.set('subramanya', 'Subrahmanya');
CANONICAL_SKETCH_DEITY_BY_LOWER.set('vitthala', 'Vittala');

export const MAX_SKETCH_DEITY_TAGS = 10;

/**
 * Normalizes portrait deity tags into canonical case, resolving common aliases
 * (e.g., `Anjaneya -> Hanuman`), deduplicating, and capping at `MAX_SKETCH_DEITY_TAGS`.
 */
export function normalizeSketchDeityTags(raw: unknown): string[] {
  const rawItems: unknown[] = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(',')
      : [];
  const seen = new Set<string>();
  const out: string[] = [];

  for (const item of rawItems) {
    if (typeof item !== 'string') continue;
    const cleaned = item
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40);
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();
    const canonical = CANONICAL_SKETCH_DEITY_BY_LOWER.get(lower) ?? cleaned;
    const dedupeKey = canonical.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push(canonical);
    if (out.length >= MAX_SKETCH_DEITY_TAGS) break;
  }

  return out;
}

export interface DevotionalSketchAsset {
  id: string;
  label: string;
  lightUrl: string;
  darkUrl: string;
  source: 'builtin' | 'custom';
  createdAt?: string;
  rev?: number;
  deityTags?: string[];
}

const BUILTIN_SKETCH_LABELS: Record<DevotionalSketchId, string> = {
  '01-krishna-idol': 'Krishna Idol',
  '02-double-abhaya': 'Double Abhaya',
  '03-chin-rest-smile': 'Chin Rest Smile',
  '04-serene-closeup': 'Serene Closeup',
  '05-radiant-joy': 'Radiant Joy',
  '06-contemplative-hand': 'Contemplative Hand',
  '07-lingam-darshan': 'Lingam Darshan',
  '08-abhaya-letter': 'Abhaya & Letters',
  '09-walking-shadow': 'Walking Profile',
  '10-young-sai-standing': 'Standing Darshan',
  '11-blessing-smile-closeup': 'Raised Abhaya Smile',
  '12-serene-listening': 'Serene Listening',
  '13-ecstatic-bhajan': 'Ecstatic Bhajan',
  '14-silence-contemplation': 'Silent Contemplation',
};

export const BUILTIN_DEVOTIONAL_SKETCHES: readonly DevotionalSketchAsset[] =
  DEVOTIONAL_SKETCH_IDS.map((id) => ({
    id,
    label: BUILTIN_SKETCH_LABELS[id],
    lightUrl: `/images/sketch/mask-${id}.png`,
    darkUrl: `/images/sketch/mask-dark-${id}.png`,
    source: 'builtin' as const,
  }));

export function isValidDevotionalSketchId(value: unknown): value is DevotionalSketchId {
  return (
    typeof value === 'string' &&
    (DEVOTIONAL_SKETCH_IDS as readonly string[]).includes(value)
  );
}

export function isValidCustomSketchId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{2,79}$/.test(value);
}

export function isSafeSketchMaskUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  if (!url || /["'()\\\s]/.test(url)) return false;
  if (url.startsWith('/images/sketch/') || url.startsWith('/api/sketches/asset?id=')) {
    return true;
  }
  return /^https:\/\/cdn\.bhajamisai\.app\/sketches\/mask(?:-dark)?-[a-z0-9_-]+\.png(?:\?v=\d+)?$/i.test(
    url,
  );
}

/**
 * Picks a random devotional sketch asset from `pool` (falling back to built-in sketches)
 * while avoiding repeating the immediately preceding sketch when possible.
 */
export function pickRandomSketchAsset(
  pool: readonly DevotionalSketchAsset[],
  previousId?: string | null,
  randomFn: () => number = Math.random,
): DevotionalSketchAsset {
  const sourcePool = pool.length > 0 ? pool : BUILTIN_DEVOTIONAL_SKETCHES;
  const filtered =
    previousId && sourcePool.length > 1
      ? sourcePool.filter((item) => item.id !== previousId)
      : sourcePool;
  const candidates = filtered.length > 0 ? filtered : sourcePool;
  const raw = randomFn();
  const clamped = Number.isFinite(raw) ? Math.min(0.9999999, Math.max(0, raw)) : 0;
  return candidates[Math.floor(clamped * candidates.length)] ?? BUILTIN_DEVOTIONAL_SKETCHES[0];
}

/**
 * Picks a random devotional sketch ID for a fresh page/app load while avoiding
 * repeating the immediately preceding sketch when possible.
 */
export function pickRandomSketchId(
  previousId?: string | null,
  randomFn: () => number = Math.random,
): DevotionalSketchId {
  const pool =
    previousId && DEVOTIONAL_SKETCH_IDS.length > 1
      ? DEVOTIONAL_SKETCH_IDS.filter((id) => id !== previousId)
      : DEVOTIONAL_SKETCH_IDS;
  const raw = randomFn();
  const clamped = Number.isFinite(raw) ? Math.min(0.9999999, Math.max(0, raw)) : 0;
  return pool[Math.floor(clamped * pool.length)] ?? DEFAULT_SKETCH_ID;
}

/**
 * Converts a `#RRGGBB` hex color and alpha `[0, 1]` into an `rgba(r, g, b, alpha)`
 * string for mildly translucent native/web card surfaces.
 */
export function withHexAlpha(hex: string, alpha: number): string {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9A-Fa-f]{6}$/.test(clean)) {
    return hex;
  }
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  const clamped = Math.min(1, Math.max(0, alpha));
  return `rgba(${r}, ${g}, ${b}, ${Number(clamped.toFixed(3))})`;
}
