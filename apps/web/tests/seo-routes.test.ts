import assert from 'node:assert/strict';
import test from 'node:test';
import type { Bhajan } from '@bhajami/shared';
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
  slugifyFacet,
} from '../src/lib/seo';
import robots from '../src/app/robots';
import sitemap from '../src/app/sitemap';

function makeSampleBhajan(): Bhajan {
  return {
    id: 'sundara-sundara-vinayaka',
    slug: 'sundara-sundara-vinayaka',
    title: 'Sundara Sundara Vinayaka',
    deity: 'Ganesha',
    language: 'Sanskrit / Hindi',
    raga: { name: 'Hamsadhwani' },
    beat: '4 Beat',
    tala: 'Adi',
    tempo: 'Medium',
    level: 'Beginner',
    gentsPitch: { note: 'C#', raw: '1.5 Kattai / C#' },
    ladiesPitch: { note: 'G#', raw: '5.5 Kattai / G#' },
    meaning: 'O auspicious and handsome Lord Vinayaka, bestower of all blessings.',
    lyricsSets: [
      {
        script: 'roman',
        language: 'Sanskrit / Hindi (Roman)',
        lines: ['Sundara Sundara Vinayaka', 'Shubha Mangala Dayaka Vinayaka'],
      },
      {
        script: 'devanagari',
        language: 'Devanagari',
        lines: ['सुन्दर सुन्दर विनायक', 'शुभ मङ्गल दायक विनायक'],
      },
    ],
    glossary: [],
    recordings: [],
    sheetMusicUrl: null,
    sourceUrl: null,
    metadataSource: 'sairhythms_verified',
  };
}

test('SEO helpers generate clean slugs, paths, titles, descriptions, and multi-script display sets', () => {
  assert.equal(slugifyFacet('Sarva Dharma'), 'sarva-dharma');
  assert.equal(slugifyFacet('  Hamsadhwani  '), 'hamsadhwani');
  assert.equal(buildBhajanSeoPath('sundara-sundara-vinayaka'), '/bhajan/sundara-sundara-vinayaka');
  assert.equal(buildDeitySeoPath('Sai Baba'), '/deity/sai-baba');
  assert.equal(buildRagaSeoPath('Mohanam'), '/raga/mohanam');
  assert.equal(safeDecodeSlug('%E0%A4%85'), 'अ');
  assert.equal(safeDecodeSlug('%E0%A4%A'), null);

  const bhajan = makeSampleBhajan();
  const title = buildBhajanSeoTitle(bhajan);
  assert.match(title, /Sundara Sundara Vinayaka/);
  assert.match(title, /Hamsadhwani Raga/);

  const { resolvedSets, roman, devanagari, otherScripts } = pickSeoDisplayLyricsSets(bhajan);
  assert.equal(roman?.script, 'roman');
  assert.equal(devanagari?.script, 'devanagari');
  assert.ok(otherScripts.length >= 4, 'Should derive regional Indic scripts from Devanagari');

  const desc = buildBhajanSeoDescription(bhajan, resolvedSets);
  assert.ok(desc.length > 30 && desc.length <= 158);
  assert.match(desc, /Sundara Sundara Vinayaka/);
});

test('buildBhajanJsonLd and serializeJsonLdSafe escape HTML script breakouts safely', () => {
  const bhajan = makeSampleBhajan();
  bhajan.meaning = 'Test </script><script>alert(1)</script>';
  const { resolvedSets } = pickSeoDisplayLyricsSets(bhajan);
  const jsonLd = buildBhajanJsonLd(
    bhajan,
    resolvedSets,
    'https://bhajamisai.app/bhajan/sundara-sundara-vinayaka',
  );

  assert.equal(jsonLd.length, 2);
  assert.equal(jsonLd[0]['@type'], 'MusicComposition');
  assert.equal(jsonLd[1]['@type'], 'BreadcrumbList');

  const serialized = serializeJsonLdSafe(jsonLd);
  assert.equal(serialized.includes('</script>'), false);
  assert.match(serialized, /\\u003c\/script>/);
});

test('robots.ts and sitemap.ts expose crawlable SEO routes and disallow admin/api/auth paths', async () => {
  const robotsConfig = robots();
  assert.match(String(robotsConfig.sitemap), /\/sitemap\.xml$/);
  const rule = Array.isArray(robotsConfig.rules) ? robotsConfig.rules[0] : robotsConfig.rules;
  assert.ok(Array.isArray(rule.disallow));
  assert.ok(rule.disallow.includes('/admin/'));
  assert.ok(rule.disallow.includes('/api/'));
  assert.ok(rule.disallow.includes('/*?bhajan='));
  assert.ok(rule.disallow.includes('/*?*mode=projector'));
  assert.ok(rule.disallow.includes('/*?*play='));

  const entries = await sitemap();
  const urls = entries.map((e) => e.url);
  assert.ok(urls.some((u) => u.endsWith('/bhajans')));
  assert.ok(urls.some((u) => u.includes('/deity/')));
  assert.ok(urls.some((u) => u.includes('/raga/')));
  assert.ok(urls.some((u) => u.includes('/bhajan/')));
});
