import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeProjectorPageLineOffsets,
  DEITY_MEDALLION_ASSETS,
  findActiveSyncLineIndex,
  getSlideTemplateById,
  hasVibeIntent,
  isSyncTimelineCompatibleWithAudio,
  parseBhajanLineRefrain,
  parseSyncTimestampToSec,
  parseVibeQueryIntent,
  pickDefaultDeityMedallion,
  resolveProjectorPartForSyncLine,
  resolveSlidePartForLine,
  searchBhajanIndexEntries,
  SLIDE_TEMPLATES,
  type BhajanIndexEntry,
} from '../src/index';

test('SLIDE_TEMPLATES provides at least 36 distinct devotional templates and 10 Deity medallions', () => {
  assert.ok(SLIDE_TEMPLATES.length >= 36, `Expected >= 36 templates, got ${SLIDE_TEMPLATES.length}`);
  assert.equal(DEITY_MEDALLION_ASSETS.length, 10);
  const ids = new Set(SLIDE_TEMPLATES.map((t) => t.id));
  assert.equal(ids.size, SLIDE_TEMPLATES.length);
  assert.equal(getSlideTemplateById(SLIDE_TEMPLATES[0].id)?.id, SLIDE_TEMPLATES[0].id);
  assert.equal(pickDefaultDeityMedallion('Ganesha').id, 'medallion-ganesha');
  assert.equal(pickDefaultDeityMedallion('Shiva').id, 'medallion-shiva');
  assert.equal(pickDefaultDeityMedallion('Devi', 'Sharade Jaya Sharade').id, 'medallion-devi');
});

test('parseVibeQueryIntent and searchBhajanIndexEntries resolve morning vibe & soul stirring queries', () => {
  const q1 = parseVibeQueryIntent('morning vibe bhajans');
  assert.equal(hasVibeIntent(q1), true);
  assert.deepEqual(q1.timesOfDay, ['morning']);
  assert.equal(q1.residualQuery, '');

  const q2 = parseVibeQueryIntent('soul stirring shiva bhajans');
  assert.deepEqual(q2.moods, ['soul-stirring']);
  assert.equal(q2.residualQuery.toLowerCase(), 'shiva');

  const sampleEntries: BhajanIndexEntry[] = [
    {
      id: 'b1',
      slug: 'b1',
      title: 'Subrahmanyam Subrahmanyam',
      deity: 'Subrahmanya',
      ragaName: 'Bhairav',
      searchText: 'Subrahmanyam Subrahmanyam Bhairav',
      phoneticTokens: ['subrahmanyam'],
      lyricsMissing: false,
      matchStatus: 'verified',
      missingFields: [],
      recordingCount: 1,
      hasDirectAudio: true,
      metadataSource: 'sairhythms_verified',
      timeOfDay: 'dawn',
      moodTags: ['peaceful', 'devotional'],
      difficultyLevel: 'Beginner',
    },
    {
      id: 'b2',
      slug: 'b2',
      title: 'Shiva Shankara Shashi Shekhara',
      deity: 'Shiva',
      ragaName: 'Darbari',
      searchText: 'Shiva Shankara Shashi Shekhara Darbari',
      phoneticTokens: ['shiva', 'shankara'],
      lyricsMissing: false,
      matchStatus: 'verified',
      missingFields: [],
      recordingCount: 1,
      hasDirectAudio: true,
      hasPracticeAudio: true,
      metadataSource: 'sairhythms_verified',
      timeOfDay: 'night',
      moodTags: ['soul-stirring', 'meditative'],
      difficultyLevel: 'Intermediate',
    },
  ];

  const morningRes = searchBhajanIndexEntries(sampleEntries, 'morning vibe bhajans');
  assert.equal(morningRes.results[0]?.entry.id, 'b1');

  const soulShiva = searchBhajanIndexEntries(sampleEntries, 'soul stirring shiva');
  assert.equal(soulShiva.results[0]?.entry.id, 'b2');

  const practiceRes = searchBhajanIndexEntries(sampleEntries, 'practice karaoke');
  assert.equal(practiceRes.results.length, 1);
  assert.equal(practiceRes.results[0]?.entry.id, 'b2');
});

test('findActiveSyncLineIndex and resolveSlidePartForLine track Projector audio highlighting accurately', () => {
  const timeline = {
    lines: [
      { lineIdx: 0, startSec: 2.0, endSec: 6.5 },
      { lineIdx: 1, startSec: 7.0, endSec: 12.0 },
      { lineIdx: 13, startSec: 40.0, endSec: 46.0 },
    ],
  };
  assert.equal(findActiveSyncLineIndex(timeline, 0.5), -1);
  assert.equal(findActiveSyncLineIndex(timeline, 3.2), 0);
  assert.equal(findActiveSyncLineIndex(timeline, 9.8), 1);
  assert.equal(findActiveSyncLineIndex(timeline, 42.5), 13);

  assert.equal(resolveSlidePartForLine(10, 5, 12), 0);
  assert.equal(resolveSlidePartForLine(18, 2, 12), 0);
  assert.equal(resolveSlidePartForLine(18, 13, 12), 1);
});

test('computeProjectorPageLineOffsets and resolveProjectorPartForSyncLine isolate highlights per column and page', () => {
  // Single-page 2-column split (like Govinda Bolo Gopala Bolo, with blank gap inside col 0)
  const twoColPages = [
    {
      primaryColumns: [
        ['Govinda Bolo Gopala Bolo', 'Ram Ram Bolo Hari Naam Bolo', '', 'Allah Sai Yesu Nanak', 'Zohrashtra Mahavira Buddha Naam Bolo'],
        ['Yeh Naam Saarey Hai Jeevan Saharey', 'Paramananda Ke Yeh Kholtey Hai Dwarey', 'Jo Naam Chaho Woh Naam Bolo', 'Prem Se Bolo Bhaav Se Bolo'],
      ],
      secondaryLines: null,
    },
  ];
  const twoColOffsets = computeProjectorPageLineOffsets(twoColPages);
  assert.deepEqual(twoColOffsets, [
    {
      pageStartLineIdx: 0,
      columnStartLineIndices: [0, 4],
      secondaryStartLineIdx: 0,
      pageNonEmptyCount: 8,
    },
  ]);

  // Multi-page dual-column & dual-script pages
  const multiPages = [
    {
      primaryColumns: [['L0', 'L1', 'L2'], ['L3', 'L4', 'L5']],
      secondaryLines: ['S0', '', 'S1', 'S2', 'S3', 'S4', 'S5'],
    },
    {
      primaryColumns: [['L6', 'L7', 'L8'], ['L9', 'L10', 'L11']],
      secondaryLines: ['S6', 'S7', 'S8', 'S9', 'S10', 'S11'],
    },
  ];
  const multiOffsets = computeProjectorPageLineOffsets(multiPages);
  assert.deepEqual(multiOffsets, [
    {
      pageStartLineIdx: 0,
      columnStartLineIndices: [0, 3],
      secondaryStartLineIdx: 0,
      pageNonEmptyCount: 6,
    },
    {
      pageStartLineIdx: 6,
      columnStartLineIndices: [6, 9],
      secondaryStartLineIdx: 6,
      pageNonEmptyCount: 6,
    },
  ]);
  assert.equal(resolveProjectorPartForSyncLine(multiPages, 1), 0);
  assert.equal(resolveProjectorPartForSyncLine(multiPages, 5), 0);
  assert.equal(resolveProjectorPartForSyncLine(multiPages, 8), 1);
});

test('parseBhajanLineRefrain, MM:SS parser, and timeline guard handle bracketed refrains and reject drifted timelines', () => {
  const r1 = parseBhajanLineRefrain('Zohrashtra Mahavira Buddha Naam Bolo [ Govinda Bolo ... ]');
  assert.equal(r1.coreLine, 'Zohrashtra Mahavira Buddha Naam Bolo');
  assert.equal(r1.refrainCue, 'Govinda Bolo');
  assert.equal(r1.repeatMultiplier, 1);

  const r2 = parseBhajanLineRefrain('Namah Shivaya Namah Shivaya (2)');
  assert.equal(r2.coreLine, 'Namah Shivaya Namah Shivaya');
  assert.equal(r2.refrainCue, null);
  assert.equal(r2.repeatMultiplier, 2);

  assert.equal(parseSyncTimestampToSec('01:04.75'), 64.75);
  assert.equal(parseSyncTimestampToSec('04:18.00'), 258);

  // Corrupted MM:SS-as-seconds timeline (418s vs 258s actual audio, 50s stuck span) must be rejected cleanly
  const drifted = {
    durationSec: 418.14,
    lines: [
      { lineIdx: 3, startSec: 54.74, endSec: 104.75 },
    ],
  };
  assert.equal(isSyncTimelineCompatibleWithAudio(drifted, 257.78), false);
  assert.equal(findActiveSyncLineIndex(drifted, 80, 257.78), -1);

  // Clean refrain-return timeline transitions immediately at touching boundaries (3 -> 0 -> 4)
  const clean = {
    durationSec: 257.78,
    lines: [
      { lineIdx: 3, startSec: 54.74, endSec: 64.75 },
      { lineIdx: 0, startSec: 64.75, endSec: 75.1, isRefrainReturn: true },
      { lineIdx: 4, startSec: 75.1, endSec: 85.4 },
    ],
  };
  assert.equal(isSyncTimelineCompatibleWithAudio(clean, 257.78), true);
  assert.equal(findActiveSyncLineIndex(clean, 60.0, 257.78), 3);
  assert.equal(findActiveSyncLineIndex(clean, 64.75, 257.78), 0);
  assert.equal(findActiveSyncLineIndex(clean, 75.1, 257.78), 4);
  // Mismatched recording version (e.g. 160s recording) disables highlighting rather than drifting
  assert.equal(findActiveSyncLineIndex(clean, 60.0, 160.0), -1);
});
