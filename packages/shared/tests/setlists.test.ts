import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addBhajanToSetlist,
  buildBhajanShareUrl,
  buildCenterDeepLinkUrl,
  buildInlinePlaylistShareUrl,
  buildRuleCompliantSetlistDoc,
  buildSessionShareUrl,
  buildSharedPlaylistUrl,
  buildSlideshowSlide,
  computeAutoProjectorFontSize,
  createPersonalPlaylist,
  formatSlideshowNextCueText,
  generateSetlistId,
  getPlaylistCoverVisual,
  hasDistinctSecondaryScript,
  isBhajanInSetlist,
  MAX_SETLIST_ITEMS,
  parseShareViewParams,
  removeBhajanFromSetlist,
  renamePersonalPlaylist,
  reorderSetlistItems,
  resolveMobileProjectorViewport,
  resolveProjectorLyricsPlan,
  resolveProjectorStageDimensions,
  resolveSecondaryScriptIndex,
  resolveSharePlayFlag,
  resolveSlideshowLayout,
  resolveThemedPlaylistCoverColors,
  sanitizeUserSetlist,
  toggleBhajanInSetlist,
  truncateProjectorMeaning,
} from '../src/setlists';
import { DEVOTIONAL_THEMES } from '../src/themes';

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

  const sets = [
    { script: 'roman', language: 'Original' },
    { script: 'roman', language: 'Variation' },
    { script: 'devanagari', language: 'Hindi' },
    { script: 'telugu', language: 'Telugu' },
  ] as const;
  assert.equal(resolveSecondaryScriptIndex(sets, 2), 0);
  assert.equal(resolveSecondaryScriptIndex(sets, 0), 2);
  assert.equal(resolveSecondaryScriptIndex(sets, 0, 'telugu'), 3);
  assert.equal(hasDistinctSecondaryScript(sets, 0, 'telugu'), true);
  assert.equal(
    resolveSecondaryScriptIndex(
      [
        { script: 'roman', language: 'Original' },
        { script: 'roman', language: 'Variation' },
      ],
      0,
    ),
    null,
  );
  assert.equal(
    hasDistinctSecondaryScript(
      [
        { script: 'roman', language: 'Original' },
        { script: 'roman', language: 'Variation' },
      ],
      0,
    ),
    false,
  );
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

test('supports custom/unlisted session lyrics slides, Next cue formatting, and share URL builders', () => {
  const customSlide = buildSlideshowSlide({
    bhajanId: 'custom:slot-unlisted',
    item: {
      bhajanId: 'custom:slot-unlisted',
      slotId: 'slot-unlisted',
      titleFallback: 'Center Special Ganesha',
      singerLabel: 'Priya R.',
      customPitch: '5.5 Pancham / G# / Ab',
      hasThirdSpeed: true,
      customLyrics: ['Line 1 custom verse', 'Line 2 3rd speed'],
      customLyricsScript: 'English',
    },
  });
  assert.equal(customSlide.loaded, true);
  assert.equal(customSlide.lyricsSets[0].script, 'roman');
  assert.equal(customSlide.lyricsSets[0].language, 'English');
  assert.deepEqual(customSlide.lyricsSets[0].lines, [
    'Line 1 custom verse',
    'Line 2 3rd speed',
  ]);
  assert.equal(customSlide.hasThirdSpeed, true);

  assert.equal(
    formatSlideshowNextCueText({
      bhajanId: 'govinda-bolo',
      title: 'Govinda Bolo',
      singerLabel: 'Arjun K.',
      customPitch: '2 Pancham / D',
    }),
    'Next: Govinda Bolo · Arjun K. · 2 Pancham / D',
  );
  assert.equal(formatSlideshowNextCueText(null, 'Fallback Title'), 'Next: Fallback Title');
  assert.equal(formatSlideshowNextCueText(null, null), null);

  assert.equal(
    buildBhajanShareUrl('https://bhajami.org/', {
      bhajanId: 'ganesha-sharanam',
      mode: 'projector',
      script: 'devanagari',
    }),
    'https://bhajami.org/?bhajan=ganesha-sharanam&mode=projector&script=devanagari&play=1',
  );
  assert.equal(
    buildInlinePlaylistShareUrl('https://bhajami.org', {
      title: 'Thursday Bhajans',
      bhajanIds: ['a', 'b'],
      mode: 'projector',
    }),
    'https://bhajami.org/?playlist=a%2Cb&title=Thursday+Bhajans&mode=projector',
  );
  assert.equal(
    buildSharedPlaylistUrl('https://bhajami.org', { shareId: 'sh-123', mode: 'stream' }),
    'https://bhajami.org/?sharedList=sh-123',
  );
  assert.equal(
    buildSessionShareUrl('https://bhajami.org', { shareToken: 'tok-999' }),
    'https://bhajami.org/?sessionShare=tok-999',
  );
  assert.equal(
    buildCenterDeepLinkUrl('https://bhajami.org', {
      centerId: 'c1',
      sessionId: 's1',
      teamInviteCode: 'INV9',
    }),
    'https://bhajami.org/?center=c1&session=s1&teamInvite=INV9',
  );
});

test('resolveProjectorStageDimensions frames 16:9 / 6:4 stages and balances borderless picture vs lyrics dynamically', () => {
  const shortVerse = [
    "Take me away, won't You carry me",
    'Let me rest in Your arms for a while',
    "Take me away, won't You carry me",
    'Let me bathe in the sweetness of Your smile',
    'Sai Baba (O Swami) take me away',
  ];
  const denseVerse = Array.from(
    { length: 16 },
    (_, i) => `Govardhana Giridhari Gopala Krishna Murari Brindavana Sanchari (${i + 1})`,
  );

  const wide16x9 = resolveProjectorStageDimensions({
    viewportWidth: 1440,
    viewportHeight: 900,
    aspectRatio: '16:9',
    lines: shortVerse,
  });
  assert.ok(Math.abs(wide16x9.frameWidthPx / wide16x9.frameHeightPx - 16 / 9) < 0.02);
  assert.equal(wide16x9.useSideBySideArtwork, true);
  assert.ok(wide16x9.artworkSizePx > 0 && wide16x9.artworkSizePx <= wide16x9.artworkColPx);

  const dense16x9 = resolveProjectorStageDimensions({
    viewportWidth: 1440,
    viewportHeight: 900,
    aspectRatio: '16:9',
    lines: denseVerse,
  });
  assert.ok(wide16x9.artworkColPx > dense16x9.artworkColPx);
  assert.ok(dense16x9.lyricsWidthPx > wide16x9.lyricsWidthPx);

  const dual16x9 = resolveProjectorStageDimensions({
    viewportWidth: 1440,
    viewportHeight: 900,
    aspectRatio: '16:9',
    dualScript: true,
    lines: shortVerse,
  });
  assert.ok(wide16x9.artworkColPx > dual16x9.artworkColPx);

  const withMeaning = resolveProjectorStageDimensions({
    viewportWidth: 1440,
    viewportHeight: 900,
    aspectRatio: '16:9',
    hasMeaning: true,
    lines: shortVerse,
  });
  assert.ok(withMeaning.lyricsHeightPx < wide16x9.lyricsHeightPx);

  const ratio6x4 = resolveProjectorStageDimensions({
    viewportWidth: 1440,
    viewportHeight: 900,
    aspectRatio: '6:4',
    lines: shortVerse,
  });
  assert.ok(Math.abs(ratio6x4.frameWidthPx / ratio6x4.frameHeightPx - 1.5) < 0.02);
  assert.equal(ratio6x4.useSideBySideArtwork, true);
  assert.ok(ratio6x4.lyricsWidthPx < wide16x9.lyricsWidthPx);

  const portraitAuto = resolveProjectorStageDimensions({
    viewportWidth: 390,
    viewportHeight: 844,
    aspectRatio: 'auto',
  });
  assert.equal(portraitAuto.useSideBySideArtwork, false);
  assert.equal(portraitAuto.artworkColPx, 0);

  const fs16x9 = computeAutoProjectorFontSize(shortVerse, {
    viewportWidth: 1440,
    viewportHeight: 900,
    stageWidth: wide16x9.lyricsWidthPx,
    stageHeight: wide16x9.lyricsHeightPx,
  });
  const fs6x4 = computeAutoProjectorFontSize(shortVerse, {
    viewportWidth: 1440,
    viewportHeight: 900,
    stageWidth: ratio6x4.lyricsWidthPx,
    stageHeight: ratio6x4.lyricsHeightPx,
  });
  assert.ok(fs16x9 >= 16 && fs16x9 <= 54);
  assert.ok(fs6x4 >= 16 && fs6x4 <= 54);
  assert.ok(fs16x9 >= fs6x4);

  // resolveMobileProjectorViewport locks phones into effective landscape dimensions regardless of orientation
  const mobPortrait = resolveMobileProjectorViewport(390, 844);
  assert.deepEqual(mobPortrait, {
    isCompactMobile: true,
    isForcedLandscape: true,
    effectiveWidth: 844,
    effectiveHeight: 390,
  });

  const mobHardwareLandscape = resolveMobileProjectorViewport(844, 390);
  assert.deepEqual(mobHardwareLandscape, {
    isCompactMobile: true,
    isForcedLandscape: false,
    effectiveWidth: 844,
    effectiveHeight: 390,
  });

  const desktopViewport = resolveMobileProjectorViewport(1440, 900);
  assert.deepEqual(desktopViewport, {
    isCompactMobile: false,
    isForcedLandscape: false,
    effectiveWidth: 1440,
    effectiveHeight: 900,
  });

  // Mobile landscape viewports always use side-by-side artwork + lyrics even from portrait phone dimensions
  for (const [vw, vh] of [
    [390, 844],
    [667, 375],
    [844, 390],
  ] as const) {
    const vp = resolveMobileProjectorViewport(vw, vh);
    const mobLand = resolveProjectorStageDimensions({
      viewportWidth: vp.effectiveWidth,
      viewportHeight: vp.effectiveHeight,
      aspectRatio: 'auto',
      chromeHeightPx: 48,
      hasMeaning: true,
      lines: shortVerse,
    });
    assert.equal(mobLand.useSideBySideArtwork, true);
    assert.ok(mobLand.artworkColPx >= 120);
    assert.ok(mobLand.artworkSizePx > 0);
    assert.ok(mobLand.lyricsWidthPx >= 220);
  }
});

test('share links round-trip projector view state, playback position, version & playlist slide', () => {
  const bhajanUrl = buildBhajanShareUrl('https://bhajamisai.app/', {
    bhajanId: 'mata-jagadambe',
    mode: 'projector',
    play: resolveSharePlayFlag({ isPlaying: false, startSec: 75.8 }),
    view: {
      script: 'telugu',
      dualScript: true,
      aspectRatio: '16:9',
      showMeaning: false,
      startSec: 75.8,
      recordingId: 'sair_yt_AUBEIpHMibM',
      slideIndex: 3,
    },
  });
  const parsedUrl = new URL(bhajanUrl);
  assert.equal(parsedUrl.searchParams.get('bhajan'), 'mata-jagadambe');
  assert.equal(parsedUrl.searchParams.get('mode'), 'projector');
  assert.equal(parsedUrl.searchParams.get('script'), 'telugu');
  assert.equal(parsedUrl.searchParams.get('play'), '0');
  assert.equal(parsedUrl.searchParams.get('dual'), '1');
  assert.equal(parsedUrl.searchParams.get('ratio'), '16x9');
  assert.equal(parsedUrl.searchParams.get('meaning'), '0');
  assert.equal(parsedUrl.searchParams.get('t'), '75');
  assert.equal(parsedUrl.searchParams.get('rec'), 'sair_yt_AUBEIpHMibM');
  // Single-bhajan links never carry a playlist slide index
  assert.equal(parsedUrl.searchParams.get('i'), null);

  assert.deepEqual(parseShareViewParams(parsedUrl.searchParams), {
    dualScript: true,
    aspectRatio: '16:9',
    showMeaning: false,
    startSec: 75,
    recordingId: 'sair_yt_AUBEIpHMibM',
  });

  // Playing (or position 0) keeps play=1; paused at a position opens paused at that position
  assert.equal(resolveSharePlayFlag({ isPlaying: true, startSec: 75 }), true);
  assert.equal(resolveSharePlayFlag({ isPlaying: false, startSec: 0 }), true);
  assert.equal(resolveSharePlayFlag({ isPlaying: false, startSec: 12 }), false);

  const playlistUrl = new URL(
    buildInlinePlaylistShareUrl('https://bhajamisai.app', {
      title: 'Thursday Bhajans',
      bhajanIds: ['a', 'b', 'c'],
      mode: 'projector',
      view: { script: 'devanagari', aspectRatio: '6:4', slideIndex: 2, startSec: 30 },
    }),
  );
  assert.equal(playlistUrl.searchParams.get('playlist'), 'a,b,c');
  assert.equal(playlistUrl.searchParams.get('script'), 'devanagari');
  assert.equal(playlistUrl.searchParams.get('ratio'), '6x4');
  assert.equal(playlistUrl.searchParams.get('i'), '2');
  assert.equal(playlistUrl.searchParams.get('t'), '30');
  assert.equal(playlistUrl.searchParams.get('play'), null);
  assert.deepEqual(parseShareViewParams(playlistUrl.searchParams), {
    aspectRatio: '6:4',
    startSec: 30,
    slideIndex: 2,
  });

  const sharedListUrl = new URL(
    buildSharedPlaylistUrl('https://bhajamisai.app', {
      shareId: 'sh-9',
      mode: 'projector',
      play: false,
      view: { dualScript: true, slideIndex: 1 },
    }),
  );
  assert.equal(sharedListUrl.searchParams.get('play'), '0');
  assert.equal(sharedListUrl.searchParams.get('dual'), '1');
  assert.equal(sharedListUrl.searchParams.get('i'), '1');

  // Hostile / malformed params are ignored
  assert.deepEqual(
    parseShareViewParams(
      new URLSearchParams('t=-5&rec=<script>&i=9999&ratio=4x3&dual=maybe&meaning=nah'),
    ),
    {},
  );
  assert.deepEqual(parseShareViewParams(new URLSearchParams('t=90s&ratio=16:9')), {
    startSec: 90,
    aspectRatio: '16:9',
  });
});

test('personal playlist helpers create, rename, add, remove, toggle, and cap at 200 bhajans', () => {
  assert.equal(createPersonalPlaylist({ title: '   ' }), null);

  const created = createPersonalPlaylist({
    title: '  Thursday Satsang  ',
    occasion: 'Evening Bhajans',
    ownerUid: 'u-1',
  });
  assert.ok(created);
  assert.equal(created.title, 'Thursday Satsang');
  assert.equal(created.occasion, 'Evening Bhajans');
  assert.equal(created.items.length, 0);

  // Rule-compliant doc allows empty playlists (items: [], bhajanIds: [])
  const ruleDoc = buildRuleCompliantSetlistDoc({ setlist: created, ownerUid: 'u-1' });
  assert.deepEqual(ruleDoc.items, []);
  assert.deepEqual(ruleDoc.bhajanIds, []);

  // Rename
  assert.equal(renamePersonalPlaylist(created, '   '), null);
  const renamed = renamePersonalPlaylist(created, 'Thursday Mandir Practice', {
    occasion: 'Weekly Choir',
  });
  assert.ok(renamed);
  assert.equal(renamed.title, 'Thursday Mandir Practice');
  assert.equal(renamed.occasion, 'Weekly Choir');

  // Add duplicate-safely
  const a1 = addBhajanToSetlist(renamed, { id: 'b-1', title: 'Sundara Vinayaka' });
  assert.equal(a1.added, true);
  assert.equal(isBhajanInSetlist(a1.setlist, 'b-1'), true);
  const a1Dup = addBhajanToSetlist(a1.setlist, { id: 'b-1', title: 'Sundara Vinayaka' });
  assert.equal(a1Dup.added, false);
  assert.equal(a1Dup.setlist.items.length, 1);

  // Toggle adds then removes cleanly while preserving the playlist itself
  const tAdd = toggleBhajanInSetlist(a1.setlist, { id: 'b-2', title: 'Aao Aao Nandalala' });
  assert.equal(tAdd.added, true);
  assert.equal(tAdd.setlist.items.length, 2);
  const tRem = toggleBhajanInSetlist(tAdd.setlist, { id: 'b-2', title: 'Aao Aao Nandalala' });
  assert.equal(tRem.added, false);
  assert.equal(tRem.setlist.items.length, 1);

  const remLast = removeBhajanFromSetlist(tRem.setlist, 'b-1');
  assert.equal(remLast.removed, true);
  assert.equal(remLast.setlist.items.length, 0);

  // Deterministic cover visual: sacred motif + monochrome glyph (never full-color emoji)
  const coverA = getPlaylistCoverVisual(created.id);
  const coverB = getPlaylistCoverVisual(created.id);
  assert.deepEqual(coverA, coverB);
  assert.ok(coverA.glyph.length > 0);
  assert.ok(['om', 'note', 'lotus', 'diya', 'wave', 'sparkle'].includes(coverA.motif));
  for (let i = 0; i < 32; i++) {
    const sample = getPlaylistCoverVisual(`playlist-sample-${i}`);
    assert.ok(!sample.glyph.includes('🪷'), 'Playlist cover glyph must stay monochrome');
  }

  // Theme-native tonal washes derive directly from each Light & Dark devotional theme
  const dawnTheme = DEVOTIONAL_THEMES.find((t) => t.id === 'dawn-warmth');
  const darkTheme = DEVOTIONAL_THEMES.find((t) => t.id === 'evening-sanctuary');
  assert.ok(dawnTheme && darkTheme);
  for (let toneIdx = 0; toneIdx < 6; toneIdx++) {
    const lightTone = resolveThemedPlaylistCoverColors(dawnTheme, toneIdx);
    const darkTone = resolveThemedPlaylistCoverColors(darkTheme, toneIdx);
    assert.ok(lightTone.bg && lightTone.border && lightTone.icon);
    assert.ok(darkTone.bg && darkTone.border && darkTone.icon);
    assert.notEqual(lightTone.icon, '#6d28d9');
    assert.notEqual(darkTone.icon, '#1d4ed8');
  }

  // 200-item bound enforcement
  const fullItems = Array.from({ length: MAX_SETLIST_ITEMS }, (_, i) => ({
    bhajanId: `b-${i}`,
    titleFallback: `Bhajan ${i}`,
  }));
  const fullPlaylist = { ...created, items: fullItems, bhajanIds: fullItems.map((x) => x.bhajanId) };
  const overCap = addBhajanToSetlist(fullPlaylist, { id: 'b-overflow', title: 'Overflow' });
  assert.equal(overCap.added, false);
  assert.equal(overCap.full, true);
});

test('projector layout solver handles long meanings, auto dual-column, and dual-language pagination', () => {
  const shortMeaning = truncateProjectorMeaning('Salutations to Lord Ganesha, remover of obstacles.', 150);
  assert.equal(shortMeaning.isTruncated, false);
  assert.equal(shortMeaning.text, 'Salutations to Lord Ganesha, remover of obstacles.');

  const longMeaningText =
    'O Lord Sai Rama, embodiment of eternal bliss, compassion, and supreme truth, You are the indweller of every heart and the guiding light across the ocean of worldly existence, showering grace upon all devotees who sing Your sacred name with pure devotion and surrender.';
  const longMeaning = truncateProjectorMeaning(longMeaningText, 120);
  assert.equal(longMeaning.isTruncated, true);
  assert.ok(longMeaning.text.endsWith('…'));
  assert.ok(longMeaning.text.length <= 122);

  // Short bhajan remains standard single column
  const shortLines = [
    'Ganesha Sharanam Parama Pavanam',
    'Satya Sai Nam Gajananam',
    'Nityam Smarami Satya Sai Nam',
    'Nityam Namami Gajananam',
  ];
  const shortPlan = resolveProjectorLyricsPlan({
    primaryLines: shortLines,
    dualScript: false,
    stageWidthPx: 760,
    stageHeightPx: 460,
  });
  assert.equal(shortPlan.mode, 'single_column');
  assert.equal(shortPlan.isAutoDualColumn, false);
  assert.equal(shortPlan.isPaginated, false);
  assert.equal(shortPlan.pages.length, 1);

  // Huge 18-line multi-stanza bhajan switches automatically to 2 balanced columns in regular mode
  const hugeRoman = [
    'Verse 1 Line 1 — Govinda Gopala Hey Nandalala',
    'Verse 1 Line 2 — Radhe Gopala Gopi Gopala',
    'Verse 1 Line 3 — Meera Ke Prabhu Giridhara Nagara',
    'Verse 1 Line 4 — Brindavana Sanchara Muralidhara',
    '',
    'Verse 2 Line 1 — Devaki Nandana Vasudeva Nandana',
    'Verse 2 Line 2 — Yashoda Bala Gopala Krishna',
    'Verse 2 Line 3 — Shyama Sundara Madana Mohana',
    'Verse 2 Line 4 — Sai Gopala Parthi Gopala',
    '',
    'Verse 3 Line 1 — Panduranga Vitthala Pandhari Natha',
    'Verse 3 Line 2 — Rakhumai Vitthala Gopala Vitthala',
    'Verse 3 Line 3 — Bhakta Vatsala Deena Dayala',
    'Verse 3 Line 4 — Karuna Sagara Sai Gopala',
    '',
    'Verse 4 Line 1 — Jaya Jaya Gopala Jaya Nandalala',
    'Verse 4 Line 2 — Jaya Jaya Vitthala Sai Gopala',
  ];
  const hugeDeva = hugeRoman.map((line, i) =>
    line === '' ? '' : `देवनागरी पंक्ति ${i + 1} — गोविन्द गोपाल हे नन्दलाल साई राम`,
  );

  const regularHugePlan = resolveProjectorLyricsPlan({
    primaryLines: hugeRoman,
    dualScript: false,
    stageWidthPx: 780,
    stageHeightPx: 420,
  });
  assert.equal(regularHugePlan.mode, 'single_script_dual_column');
  assert.equal(regularHugePlan.isAutoDualColumn, true);
  assert.equal(regularHugePlan.pages[0].primaryColumns.length, 2);
  assert.ok(regularHugePlan.pages[0].primaryColumns[0].length > 0);
  assert.ok(regularHugePlan.pages[0].primaryColumns[1].length > 0);

  // Same huge bhajan in Dual-Language mode paginates cleanly into synchronized Part 1 / Part 2 slides
  const dualHugePlan = resolveProjectorLyricsPlan({
    primaryLines: hugeRoman,
    secondaryLines: hugeDeva,
    dualScript: true,
    stageWidthPx: 820,
    stageHeightPx: 420,
  });
  assert.equal(dualHugePlan.mode, 'dual_script_paginated');
  assert.equal(dualHugePlan.isPaginated, true);
  assert.ok(dualHugePlan.pages.length >= 2);
  assert.ok(dualHugePlan.pages[0].primaryColumns[0].join('\n').includes('Verse 1'));
  assert.ok(
    dualHugePlan.pages[dualHugePlan.pages.length - 1].primaryColumns[0].join('\n').includes('Verse 4'),
  );
  assert.ok((dualHugePlan.pages[0].secondaryLines ?? []).length > 0);
  assert.ok((dualHugePlan.pages[dualHugePlan.pages.length - 1].secondaryLines ?? []).length > 0);

  // Border-aware stage dimensions keep inner box, Swami portrait, and lyrics bounded on deep frames
  const navaratriStage = resolveProjectorStageDimensions({
    viewportWidth: 1440,
    viewportHeight: 900,
    aspectRatio: '16:9',
    chromeHeightPx: 136,
    hasMeaning: true,
    dualScript: false,
    lines: ['ॐ ॐ ॐ', 'Om · Om · Om'],
    safeInset: { topPct: 14, rightPct: 9.5, bottomPct: 14, leftPct: 9.5 },
    hasNextChip: false,
    hasEtiquetteBanner: false,
    slideRole: 'opening_prayer',
    showOmCenterpiece: true,
  });
  assert.ok(navaratriStage.insetTopPx >= 100);
  assert.ok(navaratriStage.insetLeftPx >= 120);
  assert.ok(navaratriStage.innerWidthPx < navaratriStage.frameWidthPx - 230);
  assert.ok(navaratriStage.swamiMaxHeightPx <= navaratriStage.innerHeightPx);

  const longInDeepBorder = resolveProjectorStageDimensions({
    viewportWidth: 1440,
    viewportHeight: 900,
    aspectRatio: '16:9',
    chromeHeightPx: 136,
    hasMeaning: true,
    dualScript: false,
    lines: hugeRoman.slice(0, 12),
    safeInset: { topPct: 15, rightPct: 11.5, bottomPct: 14, leftPct: 11.5 },
    hasNextChip: true,
    hasEtiquetteBanner: true,
    slideRole: 'bhajan',
  });
  const longDeepPlan = resolveProjectorLyricsPlan({
    primaryLines: hugeRoman.slice(0, 12),
    dualScript: false,
    stageWidthPx: longInDeepBorder.lyricsWidthPx,
    stageHeightPx: longInDeepBorder.lyricsHeightPx,
  });
  assert.ok(longInDeepBorder.nextChipClearancePx >= 44);
  assert.ok(longDeepPlan.fontSizePx >= 16);
});
