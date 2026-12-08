import type { Metadata } from 'next';
import Link from 'next/link';
import {
  BhajansDirectoryClient,
  type DirectoryBhajanItem,
} from '@/components/BhajansDirectoryClient';
import { getCatalogIndex } from '@/lib/catalog-store';
import {
  buildCollectionJsonLd,
  serializeJsonLdSafe,
  SITE_ORIGIN,
} from '@/lib/seo';

export const revalidate = 3600;

export const metadata: Metadata = {
  title: 'Sathya Sai Bhajans Lyrics Directory (A–Z) — bhaJamISai',
  description:
    'Browse all Sathya Sai Bhajans alphabetically by title, Deity, Language, and Raga with multi-script lyrics, meaning, pitch, slides builder, and studio audio.',
  alternates: {
    canonical: '/bhajans',
  },
};

export default async function BhajansDirectoryPage() {
  const catalog = await getCatalogIndex();
  const sortedEntries = [...catalog.entries].sort((a, b) => a.title.localeCompare(b.title));

  const deityCounts = new Map<string, number>();
  const ragaCounts = new Map<string, number>();
  const languageCounts = new Map<string, number>();
  const beatCounts = new Map<string, number>();

  for (const entry of sortedEntries) {
    if (entry.deity?.trim()) {
      const key = entry.deity.trim();
      deityCounts.set(key, (deityCounts.get(key) ?? 0) + 1);
    }
    if (entry.language?.trim()) {
      const key = entry.language.trim();
      languageCounts.set(key, (languageCounts.get(key) ?? 0) + 1);
    }
    if (
      entry.ragaName?.trim() &&
      entry.ragaName.trim().toLowerCase() !== 'unspecified'
    ) {
      const key = entry.ragaName.trim();
      ragaCounts.set(key, (ragaCounts.get(key) ?? 0) + 1);
    }
    if (entry.beat?.trim()) {
      const key = entry.beat.trim();
      beatCounts.set(key, (beatCounts.get(key) ?? 0) + 1);
    }
  }

  const deities = Array.from(deityCounts.entries()).sort((a, b) => b[1] - a[1]);
  const ragas = Array.from(ragaCounts.entries()).sort((a, b) => b[1] - a[1]);
  const languages = Array.from(languageCounts.entries()).sort((a, b) => b[1] - a[1]);
  const beats = Array.from(beatCounts.entries()).sort((a, b) => b[1] - a[1]);

  const slimEntries: DirectoryBhajanItem[] = sortedEntries.map((entry) => ({
    id: entry.id,
    slug: entry.slug,
    title: entry.title,
    deity: entry.deity,
    language: entry.language,
    ragaName: entry.ragaName,
    beat: entry.beat,
    tempo: entry.tempo,
    recordingCount: entry.recordingCount,
    hasDirectAudio: entry.hasDirectAudio,
    lyricsMissing: entry.lyricsMissing,
    searchText: (entry.searchText || '').slice(0, 320),
    phoneticTokens: Array.isArray(entry.phoneticTokens) ? entry.phoneticTokens.slice(0, 20) : [],
  }));

  const jsonLd = buildCollectionJsonLd({
    name: 'Sathya Sai Bhajans Lyrics Directory (A–Z)',
    description:
      'Complete alphabetical directory of Sathya Sai Bhajans with multi-script lyrics, meanings, ragas, beats, and pitches.',
    url: `${SITE_ORIGIN}/bhajans`,
    breadcrumbs: [
      { name: 'Home', url: `${SITE_ORIGIN}/` },
      { name: 'Bhajans Directory', url: `${SITE_ORIGIN}/bhajans` },
    ],
  });

  return (
    <main
      style={{
        minHeight: '100vh',
        background: 'var(--bg)',
        color: 'var(--ink)',
        padding: '28px 18px 64px',
      }}
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLdSafe(jsonLd) }}
      />
      <div style={{ maxWidth: '980px', margin: '0 auto', display: 'grid', gap: '18px' }}>
        <nav
          aria-label="Breadcrumb"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            fontSize: '0.88rem',
            color: 'var(--muted)',
          }}
        >
          <Link href="/" style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 600 }}>
            &larr; Open bhaJamISai Studio
          </Link>
          <span aria-hidden="true">/</span>
          <span style={{ color: 'var(--ink)', fontWeight: 600 }}>Bhajans Directory</span>
        </nav>

        <header
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: '18px',
            padding: '22px 24px',
            display: 'grid',
            gap: '10px',
          }}
        >
          <h1 style={{ margin: 0, fontSize: '1.8rem' }}>
            Sathya Sai Bhajans Directory ({sortedEntries.length.toLocaleString()})
          </h1>
          <p style={{ margin: 0, color: 'var(--muted)', lineHeight: 1.6 }}>
            Search phonetically, filter by Deity, Language, Raga, or Beat, and jump straight into
            listening, building slides, or editing lyrics across all {ragas.length} ragas.
          </p>
        </header>

        <BhajansDirectoryClient
          entries={slimEntries}
          deities={deities}
          ragas={ragas}
          languages={languages}
          beats={beats}
        />
      </div>
    </main>
  );
}
