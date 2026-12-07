import type { Metadata } from 'next';
import Link from 'next/link';
import { getCatalogIndex } from '@/lib/catalog-store';
import {
  buildBhajanSeoPath,
  buildCollectionJsonLd,
  buildDeitySeoPath,
  buildRagaSeoPath,
  serializeJsonLdSafe,
  SITE_ORIGIN,
  slugifyFacet,
} from '@/lib/seo';

export const revalidate = 3600;

export const metadata: Metadata = {
  title: 'Sathya Sai Bhajans Lyrics Directory (A–Z) — bhaJamISai',
  description:
    'Browse all Sathya Sai Bhajans alphabetically by title, Deity, and Raga with multi-script lyrics, meaning, pitch, and studio audio.',
  alternates: {
    canonical: '/bhajans',
  },
};

export default async function BhajansDirectoryPage() {
  const catalog = await getCatalogIndex();
  const sortedEntries = [...catalog.entries].sort((a, b) => a.title.localeCompare(b.title));

  const deityCounts = new Map<string, number>();
  const ragaCounts = new Map<string, number>();
  for (const entry of sortedEntries) {
    if (entry.deity?.trim()) {
      const key = entry.deity.trim();
      deityCounts.set(key, (deityCounts.get(key) ?? 0) + 1);
    }
    if (
      entry.ragaName?.trim() &&
      entry.ragaName.trim().toLowerCase() !== 'unspecified'
    ) {
      const key = entry.ragaName.trim();
      ragaCounts.set(key, (ragaCounts.get(key) ?? 0) + 1);
    }
  }

  const deities = Array.from(deityCounts.entries()).sort((a, b) => b[1] - a[1]);
  const ragas = Array.from(ragaCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 24);

  const grouped = new Map<string, typeof sortedEntries>();
  for (const entry of sortedEntries) {
    const ch = (entry.title.trim()[0] || '#').toUpperCase();
    const bucket = /^[A-Z]$/.test(ch) ? ch : '#';
    const list = grouped.get(bucket) ?? [];
    list.push(entry);
    grouped.set(bucket, list);
  }
  const letters = Array.from(grouped.keys()).sort((a, b) => {
    if (a === '#') return 1;
    if (b === '#') return -1;
    return a.localeCompare(b);
  });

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
      <div style={{ maxWidth: '940px', margin: '0 auto', display: 'grid', gap: '20px' }}>
        <nav
          aria-label="Breadcrumb"
          style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.88rem', color: 'var(--muted)' }}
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
            padding: '24px',
            display: 'grid',
            gap: '14px',
          }}
        >
          <h1 style={{ margin: 0, fontSize: '1.85rem' }}>
            Sathya Sai Bhajans Directory ({sortedEntries.length})
          </h1>
          <p style={{ margin: 0, color: 'var(--muted)', lineHeight: 1.6 }}>
            Browse lyrics, meanings, ragas, beats, and singing pitches across Roman, Devanagari,
            Telugu, Tamil, Kannada, Malayalam, and more.
          </p>

          {deities.length > 0 ? (
            <div style={{ display: 'grid', gap: '8px' }}>
              <h2 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--muted)' }}>
                Browse by Deity
              </h2>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {deities.map(([deity, count]) =>
                  slugifyFacet(deity) ? (
                    <Link
                      key={deity}
                      href={buildDeitySeoPath(deity)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '999px',
                        border: '1px solid var(--border)',
                        background: 'var(--bg)',
                        color: 'var(--ink)',
                        textDecoration: 'none',
                        fontSize: '0.86rem',
                        fontWeight: 600,
                      }}
                    >
                      {deity} ({count})
                    </Link>
                  ) : null,
                )}
              </div>
            </div>
          ) : null}

          {ragas.length > 0 ? (
            <div style={{ display: 'grid', gap: '8px' }}>
              <h2 style={{ margin: 0, fontSize: '0.95rem', color: 'var(--muted)' }}>
                Browse by Raga
              </h2>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {ragas.map(([raga, count]) =>
                  slugifyFacet(raga) ? (
                    <Link
                      key={raga}
                      href={buildRagaSeoPath(raga)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '999px',
                        border: '1px solid var(--border)',
                        background: 'var(--bg)',
                        color: 'var(--ink)',
                        textDecoration: 'none',
                        fontSize: '0.86rem',
                        fontWeight: 600,
                      }}
                    >
                      {raga} ({count})
                    </Link>
                  ) : null,
                )}
              </div>
            </div>
          ) : null}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', paddingTop: '4px' }}>
            {letters.map((letter) => (
              <a
                key={`jump-${letter}`}
                href={`#letter-${letter === '#' ? 'other' : letter}`}
                style={{
                  padding: '4px 9px',
                  borderRadius: '8px',
                  border: '1px solid var(--border)',
                  color: 'var(--accent)',
                  textDecoration: 'none',
                  fontWeight: 700,
                  fontSize: '0.84rem',
                }}
              >
                {letter}
              </a>
            ))}
          </div>
        </header>

        <div style={{ display: 'grid', gap: '16px' }}>
          {letters.map((letter) => {
            const list = grouped.get(letter) ?? [];
            return (
              <section
                key={`sec-${letter}`}
                id={`letter-${letter === '#' ? 'other' : letter}`}
                style={{
                  background: 'var(--surface)',
                  border: '1px solid var(--border)',
                  borderRadius: '16px',
                  padding: '18px 20px',
                  display: 'grid',
                  gap: '10px',
                }}
              >
                <h2 style={{ margin: 0, fontSize: '1.2rem', color: 'var(--accent)' }}>
                  {letter} ({list.length})
                </h2>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
                    gap: '8px',
                  }}
                >
                  {list.map((entry) => (
                    <Link
                      key={entry.id}
                      href={buildBhajanSeoPath(entry.slug || entry.id)}
                      style={{
                        display: 'grid',
                        gap: '2px',
                        padding: '8px 10px',
                        borderRadius: '10px',
                        border: '1px solid var(--border)',
                        background: 'var(--bg)',
                        color: 'var(--ink)',
                        textDecoration: 'none',
                      }}
                    >
                      <span style={{ fontWeight: 700, fontSize: '0.92rem' }}>{entry.title}</span>
                      <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                        {[entry.deity, entry.ragaName, entry.beat].filter(Boolean).join(' · ') ||
                          'Sathya Sai Bhajan'}
                      </span>
                    </Link>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </main>
  );
}
