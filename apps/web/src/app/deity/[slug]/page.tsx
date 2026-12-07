import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getCatalogIndex } from '@/lib/catalog-store';
import {
  buildBhajanSeoPath,
  buildCollectionJsonLd,
  buildDeitySeoPath,
  safeDecodeSlug,
  serializeJsonLdSafe,
  SITE_ORIGIN,
  slugifyFacet,
} from '@/lib/seo';

export const revalidate = 3600;

async function resolveDeityMatches(rawSlug: string) {
  const decoded = safeDecodeSlug(rawSlug);
  const targetSlug = decoded ? slugifyFacet(decoded) : '';
  if (!targetSlug) return null;

  const catalog = await getCatalogIndex();
  const matches = catalog.entries
    .filter((entry) => entry.deity && slugifyFacet(entry.deity) === targetSlug)
    .sort((a, b) => a.title.localeCompare(b.title));

  if (matches.length === 0) return null;

  const deityName = matches[0].deity!.trim();
  const otherDeities = Array.from(
    new Set(
      catalog.entries
        .map((e) => e.deity?.trim())
        .filter((d): d is string => Boolean(d && slugifyFacet(d) !== targetSlug)),
    ),
  ).sort((a, b) => a.localeCompare(b));

  return { deityName, targetSlug, matches, otherDeities };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const resolved = await resolveDeityMatches(slug);
  if (!resolved) {
    return {
      title: 'Deity Bhajans Not Found — bhaJamISai',
      robots: { index: false, follow: false },
    };
  }

  const title = `${resolved.deityName} Bhajans — Lyrics, Meaning & Raga | bhaJamISai`;
  const description = `Explore ${resolved.matches.length} ${resolved.deityName} Sathya Sai Bhajans with multi-script lyrics, meaning, raga, beat, and pitch on bhaJamISai.`;
  const canonical = buildDeitySeoPath(resolved.deityName);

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

export default async function DeityHubPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const resolved = await resolveDeityMatches(slug);
  if (!resolved) notFound();

  const { deityName, matches, otherDeities } = resolved;
  const canonicalPath = buildDeitySeoPath(deityName);
  const jsonLd = buildCollectionJsonLd({
    name: `${deityName} Bhajans`,
    description: `Browse ${matches.length} ${deityName} Sathya Sai Bhajans with multi-script lyrics, raga, beat, and pitch.`,
    url: `${SITE_ORIGIN}${canonicalPath}`,
    breadcrumbs: [
      { name: 'Home', url: `${SITE_ORIGIN}/` },
      { name: 'Bhajans', url: `${SITE_ORIGIN}/bhajans` },
      { name: `${deityName} Bhajans`, url: `${SITE_ORIGIN}${canonicalPath}` },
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
          <span style={{ color: 'var(--ink)', fontWeight: 600 }}>{deityName} Bhajans</span>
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
            {deityName} Bhajans — Lyrics, Meaning &amp; Raga
          </h1>
          <p style={{ margin: 0, color: 'var(--muted)', lineHeight: 1.6 }}>
            {matches.length} {deityName} bhajans available in Roman, Devanagari, and regional Indic
            scripts with singing pitches and studio audio.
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
                {[entry.ragaName, entry.beat, entry.tempo].filter(Boolean).join(' · ') ||
                  `${deityName} Bhajan`}
              </span>
            </Link>
          ))}
        </section>

        {otherDeities.length > 0 ? (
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
            <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Other Deities</h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {otherDeities.map((d) =>
                slugifyFacet(d) ? (
                  <Link
                    key={d}
                    href={buildDeitySeoPath(d)}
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
                    {d}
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
