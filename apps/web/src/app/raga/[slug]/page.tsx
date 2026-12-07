import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getCatalogIndex } from '@/lib/catalog-store';
import {
  buildBhajanSeoPath,
  buildCollectionJsonLd,
  buildRagaSeoPath,
  safeDecodeSlug,
  serializeJsonLdSafe,
  SITE_ORIGIN,
  slugifyFacet,
} from '@/lib/seo';

export const revalidate = 3600;

async function resolveRagaMatches(rawSlug: string) {
  const decoded = safeDecodeSlug(rawSlug);
  const targetSlug = decoded ? slugifyFacet(decoded) : '';
  if (!targetSlug) return null;

  const catalog = await getCatalogIndex();
  const matches = catalog.entries
    .filter(
      (entry) =>
        entry.ragaName &&
        entry.ragaName.trim().toLowerCase() !== 'unspecified' &&
        slugifyFacet(entry.ragaName) === targetSlug,
    )
    .sort((a, b) => a.title.localeCompare(b.title));

  if (matches.length === 0) return null;

  const ragaName = matches[0].ragaName!.trim();
  const otherRagas = Array.from(
    new Set(
      catalog.entries
        .map((e) => e.ragaName?.trim())
        .filter(
          (r): r is string =>
            Boolean(r && r.toLowerCase() !== 'unspecified' && slugifyFacet(r) !== targetSlug),
        ),
    ),
  )
    .sort((a, b) => a.localeCompare(b))
    .slice(0, 24);

  return { ragaName, targetSlug, matches, otherRagas };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const resolved = await resolveRagaMatches(slug);
  if (!resolved) {
    return {
      title: 'Raga Bhajans Not Found — bhaJamISai',
      robots: { index: false, follow: false },
    };
  }

  const title = `${resolved.ragaName} Raga Sai Bhajans — Lyrics, Beat & Pitch | bhaJamISai`;
  const description = `Explore ${resolved.matches.length} Sathya Sai Bhajans set in Raga ${resolved.ragaName} with multi-script lyrics, beats, and pitches on bhaJamISai.`;
  const canonical = buildRagaSeoPath(resolved.ragaName);

  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      type: 'website',
      siteName: 'bhaJamISai',
      url: canonical,
      title,
      description,
    },
  };
}

export default async function RagaHubPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const resolved = await resolveRagaMatches(slug);
  if (!resolved) notFound();

  const { ragaName, matches, otherRagas } = resolved;
  const canonicalPath = buildRagaSeoPath(ragaName);
  const jsonLd = buildCollectionJsonLd({
    name: `${ragaName} Raga Sai Bhajans`,
    description: `Browse ${matches.length} Sathya Sai Bhajans in Raga ${ragaName} with multi-script lyrics, beats, and pitches.`,
    url: `${SITE_ORIGIN}${canonicalPath}`,
    breadcrumbs: [
      { name: 'Home', url: `${SITE_ORIGIN}/` },
      { name: 'Bhajans', url: `${SITE_ORIGIN}/bhajans` },
      { name: `Raga ${ragaName}`, url: `${SITE_ORIGIN}${canonicalPath}` },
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
      <div style={{ maxWidth: '900px', margin: '0 auto', display: 'grid', gap: '18px' }}>
        <nav
          aria-label="Breadcrumb"
          style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', fontSize: '0.88rem', color: 'var(--muted)' }}
        >
          <Link href="/" style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 600 }}>
            Home
          </Link>
          <span aria-hidden="true">/</span>
          <Link href="/bhajans" style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 600 }}>
            All Bhajans
          </Link>
          <span aria-hidden="true">/</span>
          <span style={{ color: 'var(--ink)', fontWeight: 600 }}>Raga {ragaName}</span>
        </nav>

        <header
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: '18px',
            padding: '24px',
            display: 'grid',
            gap: '10px',
          }}
        >
          <h1 style={{ margin: 0, fontSize: '1.8rem' }}>
            {ragaName} Raga Sai Bhajans — Lyrics, Beat &amp; Pitch
          </h1>
          <p style={{ margin: 0, color: 'var(--muted)', lineHeight: 1.6 }}>
            {matches.length} Sathya Sai bhajans set in Raga {ragaName} with multi-script lyrics,
            talas, and practice audio.
          </p>
        </header>

        <section
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: '16px',
            padding: '20px',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
            gap: '10px',
          }}
        >
          {matches.map((entry) => (
            <Link
              key={entry.id}
              href={buildBhajanSeoPath(entry.slug || entry.id)}
              style={{
                display: 'grid',
                gap: '3px',
                padding: '10px 12px',
                borderRadius: '10px',
                border: '1px solid var(--border)',
                background: 'var(--bg)',
                color: 'var(--ink)',
                textDecoration: 'none',
              }}
            >
              <span style={{ fontWeight: 700, fontSize: '0.94rem' }}>{entry.title}</span>
              <span style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                {[entry.deity, entry.beat, entry.tempo].filter(Boolean).join(' · ') ||
                  `Raga ${ragaName}`}
              </span>
            </Link>
          ))}
        </section>

        {otherRagas.length > 0 ? (
          <section
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: '16px',
              padding: '18px 20px',
              display: 'grid',
              gap: '10px',
            }}
          >
            <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Other Ragas</h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {otherRagas.map((r) =>
                slugifyFacet(r) ? (
                  <Link
                    key={r}
                    href={buildRagaSeoPath(r)}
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
                    {r}
                  </Link>
                ) : null,
              )}
            </div>
          </section>
        ) : null}
      </div>
    </main>
  );
}
