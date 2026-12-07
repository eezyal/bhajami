import type { MetadataRoute } from 'next';
import { getCatalogIndex } from '@/lib/catalog-store';
import {
  buildBhajanSeoPath,
  buildDeitySeoPath,
  buildRagaSeoPath,
  SITE_ORIGIN,
  slugifyFacet,
} from '@/lib/seo';

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const catalog = await getCatalogIndex();
  const catalogLastMod = catalog.generatedAt ? new Date(catalog.generatedAt) : new Date();
  const validLastMod = Number.isNaN(catalogLastMod.getTime()) ? new Date() : catalogLastMod;

  const entries: MetadataRoute.Sitemap = [
    {
      url: `${SITE_ORIGIN}/`,
      lastModified: validLastMod,
      changeFrequency: 'daily',
      priority: 1,
    },
    {
      url: `${SITE_ORIGIN}/bhajans`,
      lastModified: validLastMod,
      changeFrequency: 'daily',
      priority: 0.9,
    },
    {
      url: `${SITE_ORIGIN}/about`,
      changeFrequency: 'monthly',
      priority: 0.4,
    },
    {
      url: `${SITE_ORIGIN}/privacy`,
      changeFrequency: 'monthly',
      priority: 0.3,
    },
    {
      url: `${SITE_ORIGIN}/terms`,
      changeFrequency: 'monthly',
      priority: 0.3,
    },
  ];

  const seenUrls = new Set<string>(entries.map((item) => item.url));

  for (const item of catalog.entries) {
    if (item.deity?.trim() && slugifyFacet(item.deity)) {
      const deityUrl = `${SITE_ORIGIN}${buildDeitySeoPath(item.deity)}`;
      if (!seenUrls.has(deityUrl)) {
        seenUrls.add(deityUrl);
        entries.push({
          url: deityUrl,
          lastModified: validLastMod,
          changeFrequency: 'weekly',
          priority: 0.8,
        });
      }
    }
    if (
      item.ragaName?.trim() &&
      item.ragaName.trim().toLowerCase() !== 'unspecified' &&
      slugifyFacet(item.ragaName)
    ) {
      const ragaUrl = `${SITE_ORIGIN}${buildRagaSeoPath(item.ragaName)}`;
      if (!seenUrls.has(ragaUrl)) {
        seenUrls.add(ragaUrl);
        entries.push({
          url: ragaUrl,
          lastModified: validLastMod,
          changeFrequency: 'weekly',
          priority: 0.75,
        });
      }
    }
  }

  for (const item of catalog.entries) {
    const slug = (item.slug || item.id || '').trim();
    if (!slug) continue;
    const url = `${SITE_ORIGIN}${buildBhajanSeoPath(slug)}`;
    if (seenUrls.has(url)) continue;
    seenUrls.add(url);
    entries.push({
      url,
      lastModified: validLastMod,
      changeFrequency: 'weekly',
      priority: item.lyricsMissing ? 0.5 : 0.85,
    });
  }

  return entries;
}
