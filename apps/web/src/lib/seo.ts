import {
  formatDualPitchLabel,
  resolveBhajanLyricsSets,
  type Bhajan,
  type LyricsSet,
} from '@bhajami/shared';

export const SITE_ORIGIN = (
  process.env.NEXT_PUBLIC_SITE_URL || 'https://bhajamisai.app'
).replace(/\/+$/, '');

export function slugifyFacet(value: string): string {
  return (value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function safeDecodeSlug(rawSlug: string): string | null {
  try {
    const decoded = decodeURIComponent(rawSlug).trim();
    return decoded || null;
  } catch {
    return null;
  }
}

export function buildBhajanSeoPath(slugOrId: string): string {
  return `/bhajan/${encodeURIComponent(slugOrId.trim())}`;
}

export function buildDeitySeoPath(deity: string): string {
  return `/deity/${encodeURIComponent(slugifyFacet(deity))}`;
}

export function buildRagaSeoPath(raga: string): string {
  return `/raga/${encodeURIComponent(slugifyFacet(raga))}`;
}

export function truncateSeoText(text: string, maxLen: number): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen - 1);
  const spaceIdx = slice.lastIndexOf(' ');
  const cut = spaceIdx >= Math.floor(maxLen * 0.55) ? slice.slice(0, spaceIdx) : slice;
  return `${cut.replace(/[,;:\-–—\s]+$/g, '').trimEnd()}…`;
}

export interface SeoDisplayLyrics {
  resolvedSets: LyricsSet[];
  roman: LyricsSet | null;
  devanagari: LyricsSet | null;
  otherScripts: LyricsSet[];
}

/**
 * Resolves all display scripts for a bhajan (Roman, Devanagari, and regional Indic/world scripts)
 * using the shared transliteration pipeline so SSR pages index across every script.
 */
export function pickSeoDisplayLyricsSets(bhajan: Bhajan): SeoDisplayLyrics {
  const resolvedSets = resolveBhajanLyricsSets({
    lyricsSets: bhajan.lyricsSets ?? [],
    language: bhajan.language ?? null,
  });

  const roman =
    resolvedSets.find((s) => (s.script || '').trim().toLowerCase() === 'roman') ??
    resolvedSets[0] ??
    null;
  const devanagari =
    resolvedSets.find(
      (s) => s !== roman && (s.script || '').trim().toLowerCase() === 'devanagari',
    ) ?? null;
  const otherScripts = resolvedSets.filter((s) => s !== roman && s !== devanagari);

  return { resolvedSets, roman, devanagari, otherScripts };
}

export function buildBhajanSeoTitle(bhajan: Bhajan): string {
  const ragaName = bhajan.raga?.name?.trim();
  const extra = ragaName && ragaName.toLowerCase() !== 'unspecified' ? `, ${ragaName} Raga` : '';
  return `${bhajan.title} — Lyrics, Meaning${extra} & Pitch | bhaJamISai`;
}

export function buildBhajanSeoDescription(
  bhajan: Bhajan,
  resolvedSets: readonly LyricsSet[],
): string {
  const primarySet =
    resolvedSets.find((s) => (s.script || '').trim().toLowerCase() === 'roman') ??
    resolvedSets[0] ??
    null;
  const sampleLines = (primarySet?.lines ?? [])
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(' / ');

  const gentsPitch = formatDualPitchLabel(bhajan.gentsPitch?.raw);
  const ladiesPitch = formatDualPitchLabel(bhajan.ladiesPitch?.raw);
  const pitchPart =
    gentsPitch || ladiesPitch
      ? `Pitch ${[gentsPitch ? `Gents ${gentsPitch}` : '', ladiesPitch ? `Ladies ${ladiesPitch}` : '']
          .filter(Boolean)
          .join(' / ')}`
      : '';

  const metaParts = [
    bhajan.deity?.trim() ? `${bhajan.deity.trim()} Bhajan` : 'Sathya Sai Bhajan',
    bhajan.raga?.name?.trim() && bhajan.raga.name.trim().toLowerCase() !== 'unspecified'
      ? `Raga ${bhajan.raga.name.trim()}`
      : '',
    bhajan.beat?.trim() ? `Beat ${bhajan.beat.trim()}` : '',
    pitchPart,
  ].filter(Boolean);

  const snippet = sampleLines || bhajan.meaning?.trim() || '';
  const combined = [
    snippet,
    metaParts.join(' · '),
    'Read in 10 scripts & listen on bhaJamISai.',
  ]
    .filter(Boolean)
    .join(' — ');

  return truncateSeoText(combined, 158);
}

export function serializeJsonLdSafe(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export function buildBhajanJsonLd(
  bhajan: Bhajan,
  resolvedSets: readonly LyricsSet[],
  canonicalUrl: string,
): Record<string, unknown>[] {
  const primarySet =
    resolvedSets.find((s) => (s.script || '').trim().toLowerCase() === 'roman') ??
    resolvedSets[0] ??
    null;
  const lyricsText = (primarySet?.lines ?? []).join('\n').trim();
  const ragaName = bhajan.raga?.name?.trim();

  const musicComposition: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'MusicComposition',
    name: bhajan.title,
    url: canonicalUrl,
    inLanguage: bhajan.language || 'Sanskrit / Hindi',
    isPartOf: {
      '@type': 'WebSite',
      name: 'bhaJamISai',
      url: SITE_ORIGIN,
    },
  };

  if (ragaName && ragaName.toLowerCase() !== 'unspecified') {
    musicComposition.musicalKey = ragaName;
  }
  if (bhajan.meaning?.trim()) {
    musicComposition.description = bhajan.meaning.trim();
  }
  if (lyricsText) {
    musicComposition.lyrics = {
      '@type': 'CreativeWork',
      text: lyricsText,
    };
  }

  const breadcrumbItems: Array<Record<string, unknown>> = [
    {
      '@type': 'ListItem',
      position: 1,
      name: 'Home',
      item: `${SITE_ORIGIN}/`,
    },
    {
      '@type': 'ListItem',
      position: 2,
      name: 'Bhajans',
      item: `${SITE_ORIGIN}/bhajans`,
    },
  ];

  const deitySlug = bhajan.deity ? slugifyFacet(bhajan.deity) : '';
  if (bhajan.deity?.trim() && deitySlug) {
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: 3,
      name: `${bhajan.deity.trim()} Bhajans`,
      item: `${SITE_ORIGIN}${buildDeitySeoPath(bhajan.deity)}`,
    });
  }

  breadcrumbItems.push({
    '@type': 'ListItem',
    position: breadcrumbItems.length + 1,
    name: bhajan.title,
    item: canonicalUrl,
  });

  const breadcrumbList: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: breadcrumbItems,
  };

  return [musicComposition, breadcrumbList];
}

export function buildCollectionJsonLd(params: {
  name: string;
  description: string;
  url: string;
  breadcrumbs: Array<{ name: string; url: string }>;
}): Record<string, unknown>[] {
  const collectionPage: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: params.name,
    description: params.description,
    url: params.url,
    isPartOf: {
      '@type': 'WebSite',
      name: 'bhaJamISai',
      url: SITE_ORIGIN,
    },
  };

  const breadcrumbList: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: params.breadcrumbs.map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.name,
      item: crumb.url,
    })),
  };

  return [collectionPage, breadcrumbList];
}
