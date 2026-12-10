import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  buildLyricSyncV3Url,
  canHighlightColumnForTimeline,
  computeLyricsSyncHash,
  deriveRecordingKey,
  extractSyncRomanLines,
  transliterateIndicScriptToRoman,
} from '../src';
import { resolveProjectorLyricsPlan } from '../src/setlists';

interface GoldenFixture {
  hashCases: Array<{ name: string; lines: string[]; expectedHash: string }>;
  recordingKeyCases: Array<{
    name: string;
    rec: {
      id: string;
      externalUrl?: string;
      youtubeVideoId?: string;
      startSec?: number;
      endSec?: number;
    };
    isPracticeTrack: boolean;
    practiceAudioRecordingId: string | null;
    expected: string;
  }>;
  indicTranslitCases: Array<{ input: string; expectedContains: string }>;
}

const golden = JSON.parse(
  readFileSync(resolve(__dirname, '../data/lyric-sync-golden.json'), 'utf8'),
) as GoldenFixture;

test('computeLyricsSyncHash matches Python SHA-256 golden vectors across ASCII, diacritics, and Indic scripts', () => {
  for (const c of golden.hashCases) {
    assert.equal(computeLyricsSyncHash(c.lines), c.expectedHash, `Failed case ${c.name}`);
  }
});

test('deriveRecordingKey matches Python canonical golden vectors', () => {
  for (const c of golden.recordingKeyCases) {
    const actual = deriveRecordingKey(c.rec, {
      isPracticeTrack: c.isPracticeTrack,
      practiceAudioRecordingId: c.practiceAudioRecordingId,
    });
    assert.equal(actual, c.expected, `Failed recordingKey case ${c.name}`);
  }
});

test('transliterateIndicScriptToRoman handles Devanagari, Tamil ச->s, and Malayalam chillu consonants', () => {
  for (const c of golden.indicTranslitCases) {
    const out = transliterateIndicScriptToRoman(c.input).replace(/\s+/g, ' ').trim().toLowerCase();
    assert.ok(
      out.includes(c.expectedContains.toLowerCase()),
      `Expected ${out} to include ${c.expectedContains}`,
    );
  }
});

test('extractSyncRomanLines prioritizes primary Roman set over Variation and Japanese Roman sets', () => {
  const lines = extractSyncRomanLines([
    {
      script: 'roman',
      language: 'Japanese (Romaji)',
      lines: ['Shinri no kaze', 'Shanti no hikari'],
    },
    {
      script: 'roman',
      language: 'Variation',
      lines: ['Different verse one', 'Different verse two'],
    },
    {
      script: 'devanagari',
      language: 'Sanskrit / Hindi (Roman)', // mislabeled script
      lines: ['Govinda Bolo Gopala Bolo', '', 'Ram Ram Bolo Hari Naam Bolo'],
    },
  ]);
  assert.deepEqual(lines, ['Govinda Bolo Gopala Bolo', 'Ram Ram Bolo Hari Naam Bolo']);
});

test('canHighlightColumnForTimeline enforces lineCount guard on Indic scripts and hash guard on Roman sets', () => {
  const romanLines = ['Govinda Bolo Gopala Bolo', 'Ram Ram Bolo Hari Naam Bolo'];
  const hash = computeLyricsSyncHash(romanLines);
  const timeline = {
    version: 3,
    bhajanId: 'govinda-bolo-gopala-bolo',
    recordingKey: 'sair_f4e3cdf99fcf',
    lyricsHash: hash,
    lineCount: 2,
    durationSec: 258,
    lines: [
      { lineIdx: 0, startSec: 2.7, endSec: 7.2 },
      { lineIdx: 1, startSec: 18.0, endSec: 24.0 },
    ],
  };

  assert.equal(canHighlightColumnForTimeline(romanLines, 'roman', romanLines, timeline), true);
  assert.equal(
    canHighlightColumnForTimeline(['गोविन्द बोलो गोपाल बोलो', 'राम राम बोलो हरि नाम बोलो'], 'devanagari', romanLines, timeline),
    true,
  );
  // Mismatched curated Devanagari line count -> safely suppressed
  assert.equal(
    canHighlightColumnForTimeline(['गोविन्द बोलो'], 'devanagari', romanLines, timeline),
    false,
  );
  // Same line count, different Roman variation wording -> safely suppressed
  assert.equal(
    canHighlightColumnForTimeline(['Govinda Jaya Jaya', 'Gopala Jaya Jaya'], 'roman', romanLines, timeline),
    false,
  );
  assert.equal(
    buildLyricSyncV3Url('https://cdn.bhajamisai.app/', 'govinda-bolo', 'sair_f4e3cdf99fcf', hash),
    `https://cdn.bhajamisai.app/sync/v3/govinda-bolo/sair_f4e3cdf99fcf.${hash}.json`,
  );
});

test('paginateDualLanguageLines keeps identical global non-empty line indices per page even when blank lines differ', () => {
  const primaryWithStanzas = [
    'Line 1',
    'Line 2',
    'Line 3',
    'Line 4',
    '',
    'Line 5',
    'Line 6',
    'Line 7',
    'Line 8',
    'Line 9',
    'Line 10',
    'Line 11',
    'Line 12',
    'Line 13',
    'Line 14',
  ];
  const secondaryCompact = Array.from({ length: 14 }, (_, i) => `पंक्ति ${i + 1}`);

  const plan = resolveProjectorLyricsPlan({
    primaryLines: primaryWithStanzas,
    secondaryLines: secondaryCompact,
    dualScript: true,
    stageWidthPx: 960,
    stageHeightPx: 420,
    viewportWidth: 1280,
    viewportHeight: 720,
  });

  assert.ok(plan.pages.length >= 2, 'Expected paginated dual-script output');
  for (const page of plan.pages) {
    const pCount = page.primaryColumns.flat().filter((l) => l.trim().length > 0).length;
    const sCount = (page.secondaryLines ?? []).filter((l) => l.trim().length > 0).length;
    assert.equal(pCount, sCount, 'Primary and secondary page non-empty line counts must match 1:1');
  }
});
