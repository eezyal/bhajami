import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildRuleCompliantSetlistDoc,
  buildSlideshowSlide,
  computeAutoProjectorFontSize,
  generateSetlistId,
  MAX_SETLIST_ITEMS,
  reorderSetlistItems,
  resolveSecondaryScriptIndex,
  resolveSlideshowLayout,
  sanitizeUserSetlist,
} from '../src/setlists';

test('buildRuleCompliantSetlistDoc enforces firestore.rules allowedKeys and <= 200 bounds', () => {
  const longItems = Array.from({ length: 220 }, (_, i) => ({
    bhajanId: `bhajan-${i}`,
    titleFallback: `Bhajan ${i}`,
  }));

  const raw = sanitizeUserSetlist({
    id: 'sunday-satsang-1',
    title: '  Sunday Evening Bhajans  ',
    description: 'Practice deck for Sunday session',
    items: longItems,
    bhajanIds: [],
    script: 'devanagari',
    occasion: 'Sunday Satsang',
    isArchived: false,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:05:00Z',
  });
  assert.ok(raw);
  assert.equal(raw.items.length, MAX_SETLIST_ITEMS);
  assert.equal(raw.bhajanIds.length, MAX_SETLIST_ITEMS);

  const doc = buildRuleCompliantSetlistDoc({ setlist: raw, ownerUid: 'user-123' });
  const allowed = new Set([
    'id',
    'ownerUid',
    'title',
    'description',
    'bhajanIds',
    'items',
    'script',
    'occasion',
    'isArchived',
    'createdAt',
    'updatedAt',
  ]);
  for (const key of Object.keys(doc)) {
    assert.equal(allowed.has(key), true, `Unexpected key "${key}"`);
  }
  assert.equal(doc.ownerUid, 'user-123');
  assert.equal(doc.title, 'Sunday Evening Bhajans');
  assert.equal((doc.bhajanIds as string[]).length, 200);
  assert.equal((doc.items as unknown[]).length, 200);
  assert.equal(doc.createdAt, '2026-12-01T10:00:00Z');
});

test('generateSetlistId & reorderSetlistItems behave safely and immutably', () => {
  const id = generateSetlistId('Thursday Evening Satsang!');
  assert.match(id, /^thursday-evening-satsang_[a-z0-9]+$/);
  assert.ok(id.length <= 80);

  const items = [{ bhajanId: 'a' }, { bhajanId: 'b' }, { bhajanId: 'c' }];
  const reordered = reorderSetlistItems(items, 0, 2);
  assert.deepEqual(
    reordered.map((x) => x.bhajanId),
    ['b', 'c', 'a'],
  );
  assert.deepEqual(
    items.map((x) => x.bhajanId),
    ['a', 'b', 'c'],
  );
});

test('computeAutoProjectorFontSize, resolveSecondaryScriptIndex, and buildSlideshowSlide adapt cleanly', () => {
  const shortSize = computeAutoProjectorFontSize(
    ['Ganesha Sharanam', 'Sharanam Ganesha'],
    { viewportWidth: 1280, viewportHeight: 800, dualScript: false },
  );
  const longSize = computeAutoProjectorFontSize(
    Array.from({ length: 18 }, () => 'Longer devotional verse repeating in second speed across line'),
    { viewportWidth: 1280, viewportHeight: 800, dualScript: false },
  );
  const dualShortSize = computeAutoProjectorFontSize(
    ['Ganesha Sharanam', 'Sharanam Ganesha'],
    { viewportWidth: 1280, viewportHeight: 800, dualScript: true },
  );
  assert.ok(shortSize > longSize);
  assert.ok(shortSize >= 22 && shortSize <= 52);
  assert.ok(dualShortSize >= 22 && dualShortSize <= 52);

  const sets = [{ script: 'roman' }, { script: 'devanagari' }, { script: 'telugu' }] as const;
  assert.equal(resolveSecondaryScriptIndex(sets, 1), 0);
  assert.equal(resolveSecondaryScriptIndex(sets, 0), 1);
  assert.equal(resolveSecondaryScriptIndex([{ script: 'roman' }], 0), null);

  const slide = buildSlideshowSlide({
    bhajanId: 'b1',
    item: { bhajanId: 'b1', titleFallback: 'Fallback', customPitch: '2.5' },
    detail: {
      id: 'b1',
      slug: 'b1',
      title: 'Govinda Bolo Gopala Bolo',
      lyricsSets: [{ language: 'Sanskrit / Hindi', script: 'roman', lines: ['Govinda Bolo'] }],
      glossary: [],
      recordings: [],
      metadataSource: 'sairhythms_verified',
      gentsPitch: { raw: '2', pancham: '2', western: 'D', semitoneFromC: 2 },
    },
  });
  assert.equal(slide.title, 'Govinda Bolo Gopala Bolo');
  assert.equal(slide.gentsPitchRaw, '2');
  assert.equal(slide.customPitch, '2.5');
  assert.equal(slide.loaded, true);
});

test('resolveSlideshowLayout switches between portrait stacked and 1/3 + 2/3 landscape split', () => {
  const portrait = resolveSlideshowLayout({ viewportWidth: 390, viewportHeight: 844 });
  assert.equal(portrait.mode, 'portrait_stacked');
  assert.equal(portrait.railWidthPx, 0);

  const narrowSplit = resolveSlideshowLayout({ viewportWidth: 460, viewportHeight: 360 });
  assert.equal(narrowSplit.mode, 'portrait_stacked');

  const phoneLandscape = resolveSlideshowLayout({ viewportWidth: 844, viewportHeight: 390 });
  assert.equal(phoneLandscape.mode, 'landscape_split');
  assert.ok(phoneLandscape.railWidthPx >= 260 && phoneLandscape.railWidthPx <= 300);
  assert.ok(phoneLandscape.stageWidthPx > phoneLandscape.railWidthPx * 1.7);
  assert.equal(phoneLandscape.compactControls, true);

  const collapsed = resolveSlideshowLayout({
    viewportWidth: 844,
    viewportHeight: 390,
    railCollapsed: true,
  });
  assert.equal(collapsed.mode, 'landscape_split');
  assert.equal(collapsed.railWidthPx, 0);
  assert.ok(collapsed.stageWidthPx >= 800);

  const tabletLandscape = resolveSlideshowLayout({ viewportWidth: 1024, viewportHeight: 768 });
  assert.equal(tabletLandscape.mode, 'landscape_split');
  assert.equal(tabletLandscape.railWidthPx, 338);
  assert.equal(tabletLandscape.allowDualSideBySide, true);
  assert.equal(tabletLandscape.compactControls, false);

  const landscapeLyricsSize = computeAutoProjectorFontSize(
    [
      'Om Namo Bhagawathey Vasudevaya',
      'Hari Om Namo Bhagawathey Vasudevaya [ Om Namo ... ]',
      'Om Namah Shivaya Om Namo Narayanaya (2) [ Hari Om Namo ... ]',
    ],
    {
      viewportWidth: 844,
      viewportHeight: 390,
      stageWidth: phoneLandscape.stageWidthPx,
      stageHeight: phoneLandscape.stageHeightPx,
      landscapeSplit: true,
    },
  );
  assert.ok(landscapeLyricsSize >= 26 && landscapeLyricsSize <= 48);
});
