'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  searchBhajanIndexEntries,
  type BhajanIndexEntry,
} from '@bhajami/shared';
import { buildBhajanSeoPath, buildDeitySeoPath, buildRagaSeoPath, slugifyFacet } from '@/lib/seo';

export interface DirectoryBhajanItem {
  id: string;
  slug: string;
  title: string;
  deity?: string;
  language?: string;
  ragaName?: string;
  beat?: string;
  tempo?: string;
  recordingCount: number;
  hasDirectAudio?: boolean;
  lyricsMissing: boolean;
  searchText: string;
  phoneticTokens: string[];
}

interface BhajansDirectoryClientProps {
  entries: DirectoryBhajanItem[];
  deities: Array<[string, number]>;
  ragas: Array<[string, number]>;
  languages: Array<[string, number]>;
  beats: Array<[string, number]>;
}

type QuickShelfId =
  | 'all'
  | 'ganesha'
  | 'sarva_dharma'
  | 'has_audio'
  | 'fast_namavali'
  | 'with_lyrics';

const QUICK_SHELVES: ReadonlyArray<{ id: QuickShelfId; label: string }> = [
  { id: 'all', label: 'All Bhajans' },
  { id: 'ganesha', label: 'Opening Ganesha' },
  { id: 'sarva_dharma', label: 'Sarva Dharma' },
  { id: 'has_audio', label: 'Audio Ready' },
  { id: 'fast_namavali', label: 'Fast / Namavali' },
  { id: 'with_lyrics', label: 'Has Lyrics' },
];

export function BhajansDirectoryClient({
  entries,
  deities,
  ragas,
  languages,
  beats,
}: BhajansDirectoryClientProps) {
  const [query, setQuery] = useState('');
  const [quickShelf, setQuickShelf] = useState<QuickShelfId>('all');
  const [deityFilter, setDeityFilter] = useState('');
  const [languageFilter, setLanguageFilter] = useState('');
  const [ragaFilter, setRagaFilter] = useState('');
  const [beatFilter, setBeatFilter] = useState('');
  const [onlyAudio, setOnlyAudio] = useState(false);
  const [viewMode, setViewMode] = useState<'index' | 'cards'>('index');
  const [showAllRagas, setShowAllRagas] = useState(false);
  const [showFacetLinks, setShowFacetLinks] = useState(true);
  const [collapsedLetters, setCollapsedLetters] = useState<Record<string, boolean>>({});

  const searchableEntries = useMemo<BhajanIndexEntry[]>(
    () =>
      entries.map((item) => ({
        id: item.id,
        slug: item.slug,
        title: item.title,
        deity: item.deity,
        language: item.language,
        ragaName: item.ragaName,
        beat: item.beat,
        tempo: item.tempo,
        searchText: item.searchText,
        phoneticTokens: item.phoneticTokens,
        lyricsMissing: item.lyricsMissing,
        matchStatus: 'verified',
        missingFields: [],
        recordingCount: item.recordingCount,
        hasDirectAudio: item.hasDirectAudio,
        metadataSource: 'sairhythms_verified',
      })),
    [entries],
  );

  const hasActiveFilters = Boolean(
    query.trim() ||
      quickShelf !== 'all' ||
      deityFilter ||
      languageFilter ||
      ragaFilter ||
      beatFilter ||
      onlyAudio,
  );

  const clearFilters = () => {
    setQuery('');
    setQuickShelf('all');
    setDeityFilter('');
    setLanguageFilter('');
    setRagaFilter('');
    setBeatFilter('');
    setOnlyAudio(false);
  };

  const filteredEntries = useMemo(() => {
    const trimmedQuery = query.trim();
    const basePool: BhajanIndexEntry[] = trimmedQuery
      ? searchBhajanIndexEntries(searchableEntries, trimmedQuery, {
          limit: searchableEntries.length,
          ragaLimit: 0,
          closeLimit: 0,
        }).allMatchedEntries
      : searchableEntries;

    return basePool.filter((entry) => {
      if (quickShelf === 'ganesha') {
        const d = (entry.deity || '').toLowerCase();
        if (!d.includes('ganesha') && !d.includes('vinayaka')) return false;
      } else if (quickShelf === 'sarva_dharma') {
        const d = (entry.deity || '').toLowerCase();
        if (!d.includes('sarva dharma')) return false;
      } else if (quickShelf === 'has_audio') {
        if (entry.recordingCount <= 0) return false;
      } else if (quickShelf === 'fast_namavali') {
        const t = `${entry.tempo || ''} ${entry.title}`.toLowerCase();
        if (!t.includes('fast') && !t.includes('namavali') && !t.includes('rapid')) {
          return false;
        }
      } else if (quickShelf === 'with_lyrics') {
        if (entry.lyricsMissing) return false;
      }

      if (deityFilter && (entry.deity || '') !== deityFilter) return false;
      if (languageFilter && (entry.language || '') !== languageFilter) return false;
      if (ragaFilter && (entry.ragaName || '') !== ragaFilter) return false;
      if (beatFilter && (entry.beat || '') !== beatFilter) return false;
      if (onlyAudio && entry.recordingCount <= 0) return false;
      return true;
    });
  }, [
    beatFilter,
    deityFilter,
    languageFilter,
    onlyAudio,
    query,
    quickShelf,
    ragaFilter,
    searchableEntries,
  ]);

  const { grouped, presentLetters, allLetters } = useMemo(() => {
    const allSet = new Set<string>();
    for (const entry of entries) {
      const ch = (entry.title.trim()[0] || '#').toUpperCase();
      allSet.add(/^[A-Z]$/.test(ch) ? ch : '#');
    }
    const sortedAll = Array.from(allSet).sort((a, b) => {
      if (a === '#') return 1;
      if (b === '#') return -1;
      return a.localeCompare(b);
    });

    const map = new Map<string, BhajanIndexEntry[]>();
    for (const entry of filteredEntries) {
      const ch = (entry.title.trim()[0] || '#').toUpperCase();
      const bucket = /^[A-Z]$/.test(ch) ? ch : '#';
      const list = map.get(bucket) ?? [];
      list.push(entry);
      map.set(bucket, list);
    }
    const present = Array.from(map.keys()).sort((a, b) => {
      if (a === '#') return 1;
      if (b === '#') return -1;
      return a.localeCompare(b);
    });
    return { grouped: map, presentLetters: present, allLetters: sortedAll };
  }, [entries, filteredEntries]);

  const displayedRagas = showAllRagas ? ragas : ragas.slice(0, 16);

  const toggleLetterCollapse = (letter: string) => {
    setCollapsedLetters((prev) => ({
      ...prev,
      [letter]: !prev[letter],
    }));
  };

  return (
    <div style={{ display: 'grid', gap: '16px' }}>
      {/* Start Here Quick Shelves + Discovery Facets */}
      <section
        style={{
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: '18px',
          padding: '20px 22px',
          display: 'grid',
          gap: '14px',
        }}
      >
        <div style={{ display: 'grid', gap: '8px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <h2 style={{ margin: 0, fontSize: '0.96rem', color: 'var(--muted)' }}>
              Start Here · Quick Collections
            </h2>
            <button
              type="button"
              onClick={() => setShowFacetLinks((v) => !v)}
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--accent)',
                fontWeight: 600,
                fontSize: '0.84rem',
                cursor: 'pointer',
                padding: 0,
              }}
            >
              {showFacetLinks ? 'Hide Deity & Raga Links' : 'Show Deity & Raga Links'}
            </button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {QUICK_SHELVES.map((shelf) => {
              const active = quickShelf === shelf.id;
              return (
                <button
                  key={shelf.id}
                  type="button"
                  onClick={() => setQuickShelf(shelf.id)}
                  aria-pressed={active}
                  style={{
                    padding: '6px 13px',
                    borderRadius: '999px',
                    border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                    background: active ? 'var(--accent)' : 'var(--bg)',
                    color: active ? '#ffffff' : 'var(--ink)',
                    fontWeight: 600,
                    fontSize: '0.84rem',
                    cursor: 'pointer',
                  }}
                >
                  {shelf.label}
                </button>
              );
            })}
          </div>
        </div>

        {showFacetLinks && (
          <div style={{ display: 'grid', gap: '12px', paddingTop: '4px', borderTop: '1px solid var(--border)' }}>
            {deities.length > 0 && (
              <div style={{ display: 'grid', gap: '6px' }}>
                <h2 style={{ margin: 0, fontSize: '0.9rem', color: 'var(--muted)' }}>
                  Browse by Deity
                </h2>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {deities.map(([deity, count]) =>
                    slugifyFacet(deity) ? (
                      <Link
                        key={deity}
                        href={buildDeitySeoPath(deity)}
                        style={{
                          padding: '4px 11px',
                          borderRadius: '999px',
                          border: '1px solid var(--border)',
                          background: 'var(--bg)',
                          color: 'var(--ink)',
                          textDecoration: 'none',
                          fontSize: '0.82rem',
                          fontWeight: 600,
                        }}
                      >
                        {deity} ({count})
                      </Link>
                    ) : null,
                  )}
                </div>
              </div>
            )}

            {languages.length > 0 && (
              <div style={{ display: 'grid', gap: '6px' }}>
                <h2 style={{ margin: 0, fontSize: '0.9rem', color: 'var(--muted)' }}>
                  Filter by Language
                </h2>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {languages.slice(0, 14).map(([lang, count]) => {
                    const active = languageFilter === lang;
                    return (
                      <button
                        key={lang}
                        type="button"
                        onClick={() => setLanguageFilter(active ? '' : lang)}
                        aria-pressed={active}
                        style={{
                          padding: '4px 11px',
                          borderRadius: '999px',
                          border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                          background: active ? 'var(--accent)' : 'var(--bg)',
                          color: active ? '#ffffff' : 'var(--ink)',
                          fontSize: '0.82rem',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        {lang} ({count})
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {ragas.length > 0 && (
              <div style={{ display: 'grid', gap: '6px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
                  <h2 style={{ margin: 0, fontSize: '0.9rem', color: 'var(--muted)' }}>
                    Browse by Raga ({ragas.length})
                  </h2>
                  {ragas.length > 16 && (
                    <button
                      type="button"
                      onClick={() => setShowAllRagas((v) => !v)}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'var(--accent)',
                        fontWeight: 600,
                        fontSize: '0.82rem',
                        cursor: 'pointer',
                        padding: 0,
                      }}
                    >
                      {showAllRagas ? 'Show fewer ragas' : `Show all ${ragas.length} ragas`}
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {displayedRagas.map(([raga, count]) =>
                    slugifyFacet(raga) ? (
                      <Link
                        key={raga}
                        href={buildRagaSeoPath(raga)}
                        style={{
                          padding: '4px 11px',
                          borderRadius: '999px',
                          border: '1px solid var(--border)',
                          background: 'var(--bg)',
                          color: 'var(--ink)',
                          textDecoration: 'none',
                          fontSize: '0.82rem',
                          fontWeight: 600,
                        }}
                      >
                        {raga} ({count})
                      </Link>
                    ) : null,
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Sticky Search, Multi-Facet Filter Bar & A-Z Jump Rail */}
      <div
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 20,
          background: 'var(--bg)',
          padding: '10px 0 8px',
          borderBottom: '1px solid var(--border)',
          display: 'grid',
          gap: '8px',
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(210px, 1.5fr) repeat(auto-fit, minmax(130px, 1fr))',
            gap: '8px',
            alignItems: 'center',
          }}
        >
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search bhajans (e.g. Shiva, Mohanam, phonetic)…"
            aria-label="Search bhajans in directory"
            style={{
              width: '100%',
              padding: '8px 12px',
              borderRadius: '10px',
              border: '1px solid var(--border)',
              background: 'var(--surface)',
              color: 'var(--ink)',
              fontSize: '0.92rem',
            }}
          />

          <select
            aria-label="Filter by Deity"
            value={deityFilter}
            onChange={(e) => setDeityFilter(e.target.value)}
            style={{
              padding: '8px 10px',
              borderRadius: '10px',
              border: '1px solid var(--border)',
              background: 'var(--surface)',
              color: 'var(--ink)',
              fontSize: '0.86rem',
            }}
          >
            <option value="">All Deities</option>
            {deities.map(([name, count]) => (
              <option key={`d-${name}`} value={name}>
                {name} ({count})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Language"
            value={languageFilter}
            onChange={(e) => setLanguageFilter(e.target.value)}
            style={{
              padding: '8px 10px',
              borderRadius: '10px',
              border: '1px solid var(--border)',
              background: 'var(--surface)',
              color: 'var(--ink)',
              fontSize: '0.86rem',
            }}
          >
            <option value="">All Languages</option>
            {languages.map(([name, count]) => (
              <option key={`l-${name}`} value={name}>
                {name} ({count})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Raga"
            value={ragaFilter}
            onChange={(e) => setRagaFilter(e.target.value)}
            style={{
              padding: '8px 10px',
              borderRadius: '10px',
              border: '1px solid var(--border)',
              background: 'var(--surface)',
              color: 'var(--ink)',
              fontSize: '0.86rem',
            }}
          >
            <option value="">All Ragas</option>
            {ragas.map(([name, count]) => (
              <option key={`r-${name}`} value={name}>
                {name} ({count})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Beat"
            value={beatFilter}
            onChange={(e) => setBeatFilter(e.target.value)}
            style={{
              padding: '8px 10px',
              borderRadius: '10px',
              border: '1px solid var(--border)',
              background: 'var(--surface)',
              color: 'var(--ink)',
              fontSize: '0.86rem',
            }}
          >
            <option value="">All Beats</option>
            {beats.map(([name, count]) => (
              <option key={`b-${name}`} value={name}>
                {name} ({count})
              </option>
            ))}
          </select>
        </div>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', fontSize: '0.85rem' }}>
            <span style={{ color: 'var(--muted)', fontWeight: 600 }}>
              Showing {filteredEntries.length.toLocaleString()} of {entries.length.toLocaleString()} bhajans
            </span>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={onlyAudio}
                onChange={(e) => setOnlyAudio(e.target.checked)}
              />
              <span>Audio only</span>
            </label>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                style={{
                  padding: '3px 9px',
                  borderRadius: '999px',
                  border: '1px solid var(--border)',
                  background: 'var(--surface)',
                  color: 'var(--accent)',
                  fontWeight: 600,
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                }}
              >
                Clear filters
              </button>
            )}
          </div>

          <div style={{ display: 'inline-flex', gap: '4px' }} role="group" aria-label="Directory layout">
            <button
              type="button"
              onClick={() => setViewMode('index')}
              aria-pressed={viewMode === 'index'}
              style={{
                padding: '4px 10px',
                borderRadius: '8px',
                border: '1px solid var(--border)',
                background: viewMode === 'index' ? 'var(--accent)' : 'var(--surface)',
                color: viewMode === 'index' ? '#ffffff' : 'var(--ink)',
                fontWeight: 600,
                fontSize: '0.8rem',
                cursor: 'pointer',
              }}
            >
              Index List
            </button>
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              aria-pressed={viewMode === 'cards'}
              style={{
                padding: '4px 10px',
                borderRadius: '8px',
                border: '1px solid var(--border)',
                background: viewMode === 'cards' ? 'var(--accent)' : 'var(--surface)',
                color: viewMode === 'cards' ? '#ffffff' : 'var(--ink)',
                fontWeight: 600,
                fontSize: '0.8rem',
                cursor: 'pointer',
              }}
            >
              Cards
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }} aria-label="Jump by letter">
          {allLetters.map((letter) => {
            const count = grouped.get(letter)?.length ?? 0;
            const disabled = count === 0;
            return disabled ? (
              <span
                key={`jump-${letter}`}
                style={{
                  padding: '3px 8px',
                  borderRadius: '6px',
                  border: '1px solid var(--border)',
                  color: 'var(--muted)',
                  opacity: 0.4,
                  fontWeight: 700,
                  fontSize: '0.78rem',
                }}
              >
                {letter}
              </span>
            ) : (
              <a
                key={`jump-${letter}`}
                href={`#letter-${letter === '#' ? 'other' : letter}`}
                style={{
                  padding: '3px 8px',
                  borderRadius: '6px',
                  border: '1px solid var(--border)',
                  background: 'var(--surface)',
                  color: 'var(--accent)',
                  textDecoration: 'none',
                  fontWeight: 700,
                  fontSize: '0.78rem',
                }}
              >
                {letter}
              </a>
            );
          })}
        </div>
      </div>

      {/* Results List */}
      {presentLetters.length === 0 ? (
        <section
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: '16px',
            padding: '28px 20px',
            textAlign: 'center',
            display: 'grid',
            gap: '10px',
          }}
        >
          <p style={{ margin: 0, fontWeight: 600 }}>No bhajans matched those filters.</p>
          <div>
            <button
              type="button"
              onClick={clearFilters}
              style={{
                padding: '7px 14px',
                borderRadius: '999px',
                border: '1px solid var(--accent)',
                background: 'var(--accent)',
                color: '#ffffff',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Reset All Filters
            </button>
          </div>
        </section>
      ) : (
        <div style={{ display: 'grid', gap: '14px' }}>
          {presentLetters.map((letter) => {
            const list = grouped.get(letter) ?? [];
            const isCollapsed = Boolean(collapsedLetters[letter]) && !hasActiveFilters;
            return (
              <section
                key={`sec-${letter}`}
                id={`letter-${letter === '#' ? 'other' : letter}`}
                style={{
                  scrollMarginTop: '168px',
                  background: 'var(--surface)',
                  border: '1px solid var(--border)',
                  borderRadius: '16px',
                  padding: '14px 18px',
                  display: 'grid',
                  gap: '10px',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                  }}
                >
                  <h2 style={{ margin: 0, fontSize: '1.15rem', color: 'var(--accent)' }}>
                    {letter} ({list.length})
                  </h2>
                  {!hasActiveFilters && (
                    <button
                      type="button"
                      onClick={() => toggleLetterCollapse(letter)}
                      aria-expanded={!isCollapsed}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'var(--muted)',
                        fontSize: '0.82rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      {isCollapsed ? 'Expand ▾' : 'Collapse ▴'}
                    </button>
                  )}
                </div>

                {!isCollapsed &&
                  (viewMode === 'index' ? (
                    <div style={{ display: 'grid', gap: '6px' }}>
                      {list.map((entry) => {
                        const meta =
                          [entry.deity, entry.language, entry.ragaName, entry.beat]
                            .filter(Boolean)
                            .join(' · ') || 'Sathya Sai Bhajan';
                        return (
                          <div
                            key={entry.id}
                            style={{
                              display: 'flex',
                              flexWrap: 'wrap',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '8px 12px',
                              padding: '8px 10px',
                              borderRadius: '10px',
                              border: '1px solid var(--border)',
                              background: 'var(--bg)',
                            }}
                          >
                            <div style={{ minWidth: '210px', flex: '1 1 260px', display: 'grid', gap: '2px' }}>
                              <Link
                                href={buildBhajanSeoPath(entry.slug || entry.id)}
                                style={{
                                  fontWeight: 700,
                                  fontSize: '0.94rem',
                                  color: 'var(--ink)',
                                  textDecoration: 'none',
                                }}
                              >
                                {entry.title}
                              </Link>
                              <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                                {meta}
                                {entry.recordingCount > 0 ? ` · ♫ ${entry.recordingCount} audio` : ''}
                              </span>
                            </div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
                              <Link
                                href={`/?bhajan=${encodeURIComponent(entry.id)}&play=1`}
                                rel="nofollow"
                                title={`Play ${entry.title} in Studio`}
                                style={{
                                  padding: '4px 9px',
                                  borderRadius: '8px',
                                  border: '1px solid var(--border)',
                                  background: 'var(--surface)',
                                  color: 'var(--ink)',
                                  textDecoration: 'none',
                                  fontSize: '0.78rem',
                                  fontWeight: 600,
                                }}
                              >
                                ▶ Play
                              </Link>
                              <Link
                                href={`/?view=centers&makeSlides=${encodeURIComponent(entry.id)}`}
                                rel="nofollow"
                                title={`Add ${entry.title} to Make Slides`}
                                style={{
                                  padding: '4px 9px',
                                  borderRadius: '8px',
                                  border: '1px solid var(--border)',
                                  background: 'var(--surface)',
                                  color: 'var(--ink)',
                                  textDecoration: 'none',
                                  fontSize: '0.78rem',
                                  fontWeight: 600,
                                }}
                              >
                                ▤ Slides
                              </Link>
                              <Link
                                href={`/?bhajan=${encodeURIComponent(entry.id)}&edit=1`}
                                rel="nofollow"
                                title={`Edit ${entry.title}`}
                                style={{
                                  padding: '4px 9px',
                                  borderRadius: '8px',
                                  border: '1px solid var(--border)',
                                  background: 'var(--surface)',
                                  color: 'var(--ink)',
                                  textDecoration: 'none',
                                  fontSize: '0.78rem',
                                  fontWeight: 600,
                                }}
                              >
                                ✎ Edit
                              </Link>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(245px, 1fr))',
                        gap: '8px',
                      }}
                    >
                      {list.map((entry) => (
                        <div
                          key={entry.id}
                          style={{
                            display: 'grid',
                            gap: '6px',
                            padding: '10px 12px',
                            borderRadius: '10px',
                            border: '1px solid var(--border)',
                            background: 'var(--bg)',
                          }}
                        >
                          <Link
                            href={buildBhajanSeoPath(entry.slug || entry.id)}
                            style={{
                              fontWeight: 700,
                              fontSize: '0.92rem',
                              color: 'var(--ink)',
                              textDecoration: 'none',
                            }}
                          >
                            {entry.title}
                          </Link>
                          <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                            {[entry.deity, entry.ragaName, entry.beat].filter(Boolean).join(' · ') ||
                              'Sathya Sai Bhajan'}
                          </span>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', marginTop: '2px' }}>
                            <Link
                              href={`/?bhajan=${encodeURIComponent(entry.id)}&play=1`}
                              rel="nofollow"
                              style={{
                                padding: '3px 8px',
                                borderRadius: '7px',
                                border: '1px solid var(--border)',
                                background: 'var(--surface)',
                                color: 'var(--ink)',
                                textDecoration: 'none',
                                fontSize: '0.75rem',
                                fontWeight: 600,
                              }}
                            >
                              ▶ Play
                            </Link>
                            <Link
                              href={`/?view=centers&makeSlides=${encodeURIComponent(entry.id)}`}
                              rel="nofollow"
                              style={{
                                padding: '3px 8px',
                                borderRadius: '7px',
                                border: '1px solid var(--border)',
                                background: 'var(--surface)',
                                color: 'var(--ink)',
                                textDecoration: 'none',
                                fontSize: '0.75rem',
                                fontWeight: 600,
                              }}
                            >
                              ▤ Slides
                            </Link>
                            <Link
                              href={`/?bhajan=${encodeURIComponent(entry.id)}&edit=1`}
                              rel="nofollow"
                              style={{
                                padding: '3px 8px',
                                borderRadius: '7px',
                                border: '1px solid var(--border)',
                                background: 'var(--surface)',
                                color: 'var(--ink)',
                                textDecoration: 'none',
                                fontSize: '0.75rem',
                                fontWeight: 600,
                              }}
                            >
                              ✎ Edit
                            </Link>
                          </div>
                        </div>
                      ))}
                    </div>
                  ))}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
