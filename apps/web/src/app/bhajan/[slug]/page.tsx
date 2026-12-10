import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, permanentRedirect } from 'next/navigation';
import { formatDualPitchLabel, formatLyricsSetLabel } from '@bhajami/shared';
import { getBhajanDetail, getCatalogIndex } from '@/lib/catalog-store';
import {
  buildBhajanJsonLd,
  buildBhajanSeoDescription,
  buildBhajanSeoPath,
  buildBhajanSeoTitle,
  buildDeitySeoPath,
  buildRagaSeoPath,
  pickSeoDisplayLyricsSets,
  safeDecodeSlug,
  serializeJsonLdSafe,
  SITE_ORIGIN,
  slugifyFacet,
  truncateSeoText,
} from '@/lib/seo';

export const revalidate = 86400;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const decoded = safeDecodeSlug(slug);
  if (!decoded) {
    return {
      title: 'Bhajan Not Found — bhaJamISai',
      robots: { index: false, follow: false },
    };
  }

  const bhajan = await getBhajanDetail(decoded);
  if (!bhajan) {
    return {
      title: 'Bhajan Not Found — bhaJamISai',
      robots: { index: false, follow: false },
    };
  }

  const { resolvedSets } = pickSeoDisplayLyricsSets(bhajan);
  const canonicalPath = buildBhajanSeoPath(bhajan.slug || bhajan.id);
  const title = buildBhajanSeoTitle(bhajan);
  const description = buildBhajanSeoDescription(bhajan, resolvedSets);

  const metaParts = [
    bhajan.deity,
    bhajan.raga?.name && bhajan.raga.name.toLowerCase() !== 'unspecified'
      ? `Raga ${bhajan.raga.name}`
      : '',
    bhajan.beat ? `Beat: ${bhajan.beat}` : '',
  ].filter(Boolean);

  const ogImgParams = new URLSearchParams({
    mode: 'bhajan',
    title: bhajan.title,
    subtitle:
      metaParts.length > 0
        ? `${metaParts.join(' · ')} · Multi-Script Lyrics & Audio`
        : 'Sathya Sai Bhajan · Multi-Script Lyrics & Audio',
  });
  if (bhajan.meaning?.trim()) {
    ogImgParams.set('meta', truncateSeoText(bhajan.meaning, 78));
  }
  const ogImageUrl = `${SITE_ORIGIN}/api/og?${ogImgParams.toString()}`;

  return {
    title,
    description,
    alternates: {
      canonical: canonicalPath,
    },
    openGraph: {
      type: 'article',
      siteName: 'bhaJamISai',
      url: canonicalPath,
      title,
      description,
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: `${bhajan.title} — bhaJamISai`,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [ogImageUrl],
    },
  };
}

export default async function BhajanSeoPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const decoded = safeDecodeSlug(slug);
  if (!decoded) notFound();

  const bhajan = await getBhajanDetail(decoded);
  if (!bhajan) notFound();

  const canonicalSlug = bhajan.slug || bhajan.id;
  if (decoded !== canonicalSlug) {
    permanentRedirect(buildBhajanSeoPath(canonicalSlug));
  }

  const canonicalPath = buildBhajanSeoPath(canonicalSlug);
  const canonicalUrl = `${SITE_ORIGIN}${canonicalPath}`;
  const { resolvedSets, roman, devanagari, otherScripts } = pickSeoDisplayLyricsSets(bhajan);
  const jsonLd = buildBhajanJsonLd(bhajan, resolvedSets, canonicalUrl);

  const catalog = await getCatalogIndex();
  const deitySlug = bhajan.deity ? slugifyFacet(bhajan.deity) : '';
  const ragaName =
    bhajan.raga?.name?.trim() && bhajan.raga.name.trim().toLowerCase() !== 'unspecified'
      ? bhajan.raga.name.trim()
      : '';
  const ragaSlug = ragaName ? slugifyFacet(ragaName) : '';

  const relatedEntries = catalog.entries
    .filter((entry) => {
      if (entry.id === bhajan.id || entry.slug === canonicalSlug) return false;
      const sameDeity = Boolean(deitySlug && entry.deity && slugifyFacet(entry.deity) === deitySlug);
      const sameRaga = Boolean(ragaSlug && entry.ragaName && slugifyFacet(entry.ragaName) === ragaSlug);
      return sameDeity || sameRaga;
    })
    .sort((a, b) => {
      const aHasLyrics = a.lyricsMissing ? 1 : 0;
      const bHasLyrics = b.lyricsMissing ? 1 : 0;
      if (aHasLyrics !== bHasLyrics) return aHasLyrics - bHasLyrics;
      const aDeityMatch =
        deitySlug && a.deity && slugifyFacet(a.deity) === deitySlug ? 0 : 1;
      const bDeityMatch =
        deitySlug && b.deity && slugifyFacet(b.deity) === deitySlug ? 0 : 1;
      if (aDeityMatch !== bDeityMatch) return aDeityMatch - bDeityMatch;
      return a.title.localeCompare(b.title);
    })
    .slice(0, 8);

  const gentsPitch = formatDualPitchLabel(bhajan.gentsPitch?.raw);
  const ladiesPitch = formatDualPitchLabel(bhajan.ladiesPitch?.raw);

  const studioUrl = `/?bhajan=${encodeURIComponent(bhajan.id)}&play=1`;
  const projectorUrl = `/?bhajan=${encodeURIComponent(bhajan.id)}&mode=projector&play=0`;
  const editUrl = `/?bhajan=${encodeURIComponent(bhajan.id)}&edit=1`;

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
      <div style={{ maxWidth: '860px', margin: '0 auto', display: 'grid', gap: '18px' }}>
        <nav
          aria-label="Breadcrumb"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '8px',
            fontSize: '0.88rem',
            color: 'var(--muted)',
          }}
        >
          <Link href="/" style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 600 }}>
            Home
          </Link>
          <span aria-hidden="true">/</span>
          <Link
            href="/bhajans"
            style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 600 }}
          >
            All Bhajans
          </Link>
          {bhajan.deity && deitySlug ? (
            <>
              <span aria-hidden="true">/</span>
              <Link
                href={buildDeitySeoPath(bhajan.deity)}
                style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 600 }}
              >
                {bhajan.deity} Bhajans
              </Link>
            </>
          ) : null}
          <span aria-hidden="true">/</span>
          <span style={{ color: 'var(--ink)', fontWeight: 600 }}>{bhajan.title}</span>
        </nav>

        <article
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: '18px',
            padding: '26px 24px',
            display: 'grid',
            gap: '20px',
          }}
        >
          <header style={{ display: 'grid', gap: '12px' }}>
            <h1 style={{ margin: 0, fontSize: 'clamp(1.5rem, 3vw, 2.05rem)', lineHeight: 1.2 }}>
              {bhajan.title}
            </h1>
            <p style={{ margin: 0, color: 'var(--muted)', fontSize: '0.95rem' }}>
              {[
                bhajan.deity ? `${bhajan.deity} Bhajan` : 'Sathya Sai Bhajan',
                bhajan.language || '',
                ragaName ? `Raga: ${ragaName}` : '',
                bhajan.beat ? `Beat: ${bhajan.beat}` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '4px' }}>
              <Link
                href={studioUrl}
                rel="nofollow"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '10px 18px',
                  borderRadius: '999px',
                  background: 'var(--accent)',
                  color: '#ffffff',
                  fontWeight: 700,
                  fontSize: '0.94rem',
                  textDecoration: 'none',
                }}
              >
                &#9654; Listen &amp; Sing in Studio
              </Link>
              <Link
                href={projectorUrl}
                rel="nofollow"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '10px 16px',
                  borderRadius: '999px',
                  border: '1px solid var(--border)',
                  background: 'var(--bg)',
                  color: 'var(--ink)',
                  fontWeight: 600,
                  fontSize: '0.92rem',
                  textDecoration: 'none',
                }}
              >
                Open in Projector Mode
              </Link>
              <Link
                href={editUrl}
                rel="nofollow"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '10px 16px',
                  borderRadius: '999px',
                  border: '1px solid var(--border)',
                  background: 'var(--bg)',
                  color: 'var(--ink)',
                  fontWeight: 600,
                  fontSize: '0.92rem',
                  textDecoration: 'none',
                }}
              >
                &#9998; Edit
              </Link>
            </div>
          </header>

          {/* Musical Metadata */}
          {(bhajan.deity || ragaName || bhajan.beat || bhajan.tempo || gentsPitch || ladiesPitch) && (
            <section
              aria-label="Musical metadata"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                gap: '10px',
                padding: '14px',
                borderRadius: '12px',
                border: '1px solid var(--border)',
                background: 'var(--bg)',
              }}
            >
              {bhajan.deity && deitySlug ? (
                <div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--muted)', textTransform: 'uppercase' }}>
                    Deity
                  </div>
                  <Link
                    href={buildDeitySeoPath(bhajan.deity)}
                    style={{ color: 'var(--accent)', fontWeight: 700, textDecoration: 'none' }}
                  >
                    {bhajan.deity}
                  </Link>
                </div>
              ) : null}
              {ragaName && ragaSlug ? (
                <div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--muted)', textTransform: 'uppercase' }}>
                    Raga
                  </div>
                  <Link
                    href={buildRagaSeoPath(ragaName)}
                    style={{ color: 'var(--accent)', fontWeight: 700, textDecoration: 'none' }}
                  >
                    {ragaName}
                  </Link>
                </div>
              ) : null}
              {bhajan.beat ? (
                <div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--muted)', textTransform: 'uppercase' }}>
                    Beat / Tala
                  </div>
                  <div style={{ fontWeight: 600 }}>{bhajan.beat}</div>
                </div>
              ) : null}
              {bhajan.tempo ? (
                <div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--muted)', textTransform: 'uppercase' }}>
                    Tempo
                  </div>
                  <div style={{ fontWeight: 600 }}>{bhajan.tempo}</div>
                </div>
              ) : null}
              {gentsPitch ? (
                <div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--muted)', textTransform: 'uppercase' }}>
                    Gents Pitch
                  </div>
                  <div style={{ fontWeight: 600 }}>{gentsPitch}</div>
                </div>
              ) : null}
              {ladiesPitch ? (
                <div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--muted)', textTransform: 'uppercase' }}>
                    Ladies Pitch
                  </div>
                  <div style={{ fontWeight: 600 }}>{ladiesPitch}</div>
                </div>
              ) : null}
            </section>
          )}

          {/* Roman Lyrics */}
          {roman && roman.lines.length > 0 ? (
            <section aria-label="Bhajan lyrics" style={{ display: 'grid', gap: '10px' }}>
              <h2 style={{ margin: 0, fontSize: '1.15rem' }}>
                Lyrics ({formatLyricsSetLabel(roman, 'full')})
              </h2>
              <div style={{ lineHeight: 1.8, fontSize: '1.06rem' }}>
                {roman.lines.map((line, idx) =>
                  line.trim() ? (
                    <p key={`r-${idx}`} style={{ margin: '0 0 4px' }}>
                      {line}
                    </p>
                  ) : (
                    <div key={`r-gap-${idx}`} style={{ height: '10px' }} />
                  ),
                )}
              </div>
            </section>
          ) : (
            <section style={{ color: 'var(--muted)', fontSize: '0.95rem' }}>
              Lyrics for this bhajan are currently being curated.{' '}
              <Link href={studioUrl} style={{ color: 'var(--accent)', fontWeight: 600 }}>
                Listen in Studio or contribute lyrics
              </Link>
              .
            </section>
          )}

          {/* Devanagari Lyrics */}
          {devanagari && devanagari.lines.length > 0 ? (
            <section
              aria-label="Devanagari lyrics"
              style={{
                paddingTop: '16px',
                borderTop: '1px solid var(--border)',
                display: 'grid',
                gap: '10px',
              }}
            >
              <h2 style={{ margin: 0, fontSize: '1.12rem' }}>
                {formatLyricsSetLabel(devanagari, 'full')}
              </h2>
              <div style={{ lineHeight: 1.85, fontSize: '1.08rem' }}>
                {devanagari.lines.map((line, idx) =>
                  line.trim() ? (
                    <p key={`d-${idx}`} style={{ margin: '0 0 4px' }}>
                      {line}
                    </p>
                  ) : (
                    <div key={`d-gap-${idx}`} style={{ height: '10px' }} />
                  ),
                )}
              </div>
            </section>
          ) : null}

          {/* Regional & Additional Scripts (indexed in SSR HTML inside collapsible panels) */}
          {otherScripts.length > 0 ? (
            <section
              aria-label="Regional script lyrics"
              style={{
                paddingTop: '14px',
                borderTop: '1px solid var(--border)',
                display: 'grid',
                gap: '8px',
              }}
            >
              <h2 style={{ margin: 0, fontSize: '1.05rem' }}>
                Lyrics in Other Scripts ({otherScripts.length})
              </h2>
              {otherScripts.map((setItem, sIdx) => (
                <details
                  key={`script-${setItem.script}-${sIdx}`}
                  style={{
                    border: '1px solid var(--border)',
                    borderRadius: '10px',
                    padding: '10px 14px',
                    background: 'var(--bg)',
                  }}
                >
                  <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: '0.95rem' }}>
                    {formatLyricsSetLabel(setItem, 'full')}
                  </summary>
                  <div style={{ marginTop: '10px', lineHeight: 1.8, fontSize: '1.02rem' }}>
                    {setItem.lines.map((line, lIdx) =>
                      line.trim() ? (
                        <p key={`o-${sIdx}-${lIdx}`} style={{ margin: '0 0 4px' }}>
                          {line}
                        </p>
                      ) : (
                        <div key={`o-gap-${sIdx}-${lIdx}`} style={{ height: '8px' }} />
                      ),
                    )}
                  </div>
                </details>
              ))}
            </section>
          ) : null}

          {/* Meaning */}
          {bhajan.meaning?.trim() ? (
            <section
              aria-label="Bhajan meaning"
              style={{
                paddingTop: '16px',
                borderTop: '1px solid var(--border)',
                display: 'grid',
                gap: '8px',
              }}
            >
              <h2 style={{ margin: 0, fontSize: '1.1rem' }}>Meaning</h2>
              <p style={{ margin: 0, lineHeight: 1.7, color: 'var(--ink)' }}>
                {bhajan.meaning.trim()}
              </p>
            </section>
          ) : null}

          {/* Glossary */}
          {bhajan.glossary && bhajan.glossary.length > 0 ? (
            <section
              aria-label="Word glossary"
              style={{
                paddingTop: '16px',
                borderTop: '1px solid var(--border)',
                display: 'grid',
                gap: '8px',
              }}
            >
              <h2 style={{ margin: 0, fontSize: '1.05rem' }}>Word-by-Word Glossary</h2>
              <dl style={{ margin: 0, display: 'grid', gap: '6px' }}>
                {bhajan.glossary.map((entry, idx) => (
                  <div key={`g-${idx}`} style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                    <dt style={{ fontWeight: 700 }}>{entry.term}:</dt>
                    <dd style={{ margin: 0, color: 'var(--muted)' }}>{entry.description}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}

          {/* Related Language Versions */}
          {bhajan.relatedLanguageVersions && bhajan.relatedLanguageVersions.length > 0 ? (
            <section
              style={{
                paddingTop: '14px',
                borderTop: '1px solid var(--border)',
                display: 'grid',
                gap: '6px',
              }}
            >
              <h2 style={{ margin: 0, fontSize: '1.02rem' }}>Other Language Versions</h2>
              <ul style={{ margin: 0, paddingLeft: '18px', display: 'grid', gap: '4px' }}>
                {bhajan.relatedLanguageVersions.map((ver) => (
                  <li key={ver.bhajanId}>
                    <Link
                      href={buildBhajanSeoPath(ver.bhajanId)}
                      style={{ color: 'var(--accent)', fontWeight: 600, textDecoration: 'none' }}
                    >
                      {ver.title} ({ver.language})
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </article>

        {/* Related Bhajans Internal Links */}
        {relatedEntries.length > 0 ? (
          <section
            aria-label="Related bhajans"
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: '16px',
              padding: '20px 22px',
              display: 'grid',
              gap: '12px',
            }}
          >
            <h2 style={{ margin: 0, fontSize: '1.1rem' }}>
              More {bhajan.deity ? `${bhajan.deity} ` : 'Sathya Sai '}Bhajans
            </h2>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
                gap: '10px',
              }}
            >
              {relatedEntries.map((item) => (
                <Link
                  key={item.id}
                  href={buildBhajanSeoPath(item.slug || item.id)}
                  style={{
                    display: 'grid',
                    gap: '3px',
                    padding: '10px 12px',
                    borderRadius: '10px',
                    border: '1px solid var(--border)',
                    background: 'var(--bg)',
                    textDecoration: 'none',
                    color: 'var(--ink)',
                  }}
                >
                  <span style={{ fontWeight: 700, fontSize: '0.94rem' }}>{item.title}</span>
                  <span style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                    {[item.deity, item.ragaName, item.beat].filter(Boolean).join(' · ') ||
                      'Sathya Sai Bhajan'}
                  </span>
                </Link>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </main>
  );
}
