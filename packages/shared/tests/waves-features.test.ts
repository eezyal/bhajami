import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEITY_MEDALLION_ASSETS,
  findActiveSyncLineIndex,
  getSlideTemplateById,
  hasVibeIntent,
  parseVibeQueryIntent,
  pickDefaultDeityMedallion,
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
