import assert from 'node:assert/strict';
import test from 'node:test';
import {
  autoPickOccasionPack,
  buildSessionSlideSequence,
  buildSlideshowSlide,
  BUILTIN_CLOSING_PRAYER_PRESETS,
  BUILTIN_OPENING_PRAYER_PRESETS,
  createDefaultSessionBlueprint,
  getOccasionPackById,
  getSlideSafeInset,
  getSwamiPortraitById,
  OCCASION_THEME_PACKS,
  pickSwamiPortraitForSlide,
  resolveBlueprintOccasionPack,
  resolveSessionSlideLayout,
  resolveSwamiFrameShape,
  sanitizeSessionDeckBlueprint,
  SWAMI_FRAME_SHAPES,
  SWAMI_PORTRAIT_CUTOUTS,
} from '../src/index';

test('OCCASION_THEME_PACKS contains 16 valid theme packs (10 festival + 6 regular)', () => {
  assert.equal(OCCASION_THEME_PACKS.length, 16);
  const festival = OCCASION_THEME_PACKS.filter((p) => p.group === 'festival');
  const regular = OCCASION_THEME_PACKS.filter((p) => p.group === 'regular');
  assert.equal(festival.length, 10);
  assert.equal(regular.length, 6);

  const ids = new Set(OCCASION_THEME_PACKS.map((p) => p.id));
  assert.equal(ids.size, 16);

  for (const pack of OCCASION_THEME_PACKS) {
    assert.ok(pack.coverBgUrl.startsWith('https://cdn.bhajamisai.app/slide-templates/occasions/'));
    assert.ok(pack.prayerBgUrl.startsWith('https://cdn.bhajamisai.app/slide-templates/occasions/'));
    assert.ok(pack.bhajanBgUrl.startsWith('https://cdn.bhajamisai.app/slide-templates/occasions/'));
    assert.match(pack.accentHex, /^#[0-9A-F]{6}$/i);
    assert.match(pack.textHex, /^#[0-9A-F]{6}$/i);
    assert.ok(pack.safeInset.topPct >= 5 && pack.safeInset.topPct <= 22);
    assert.ok(pack.safeInset.rightPct >= 5 && pack.safeInset.rightPct <= 22);
    assert.ok(pack.safeInset.bottomPct >= 5 && pack.safeInset.bottomPct <= 22);
    assert.ok(pack.safeInset.leftPct >= 5 && pack.safeInset.leftPct <= 22);
  }
});

test('autoPickOccasionPack matches festival keywords first and falls back to local hour', () => {
  assert.equal(autoPickOccasionPack({ occasionText: 'Global Akhanda Bhajan 2026' }).id, 'akhanda-bhajan');
  assert.equal(autoPickOccasionPack({ occasionText: "Swami's 101st Birthday Satsang" }).id, 'swami-birthday');
  assert.equal(autoPickOccasionPack({ occasionText: 'Maha Shivaratri Overnight' }).id, 'maha-shivaratri');

  assert.equal(autoPickOccasionPack({ localHour: 6 }).id, 'dawn-suprabhatham');
  assert.equal(autoPickOccasionPack({ localHour: 11 }).id, 'periwinkle-blossom');
  assert.equal(autoPickOccasionPack({ localHour: 15 }).id, 'afternoon-sandalwood');
  assert.equal(autoPickOccasionPack({ localHour: 19 }).id, 'evening-satsang');
  assert.equal(autoPickOccasionPack({ localHour: 23 }).id, 'midnight-plum-silk');
  assert.equal(getOccasionPackById('auto'), null);
});

test('SWAMI_PORTRAIT_CUTOUTS contains 24 curated framed portraits, cycles cleanly, and varies frame shapes', () => {
  assert.equal(SWAMI_PORTRAIT_CUTOUTS.length, 24);
  const urls = new Set(SWAMI_PORTRAIT_CUTOUTS.map((p) => p.imageUrl));
  assert.equal(urls.size, 24);
  for (const p of SWAMI_PORTRAIT_CUTOUTS) {
    assert.ok(p.imageUrl.startsWith('https://cdn.bhajamisai.app/slide-templates/swami-portraits/framed-'));
    assert.ok(p.imageUrl.endsWith('.jpg'));
  }

  assert.equal(pickSwamiPortraitForSlide(0, 'none'), null);
  assert.equal(pickSwamiPortraitForSlide(5, 'swami-06')?.id, 'swami-06');
  const p0 = pickSwamiPortraitForSlide(0, 'auto-cycle', 'right');
  const p1 = pickSwamiPortraitForSlide(1, 'auto-cycle', 'left');
  assert.ok(p0 && p1);
  assert.notEqual(p0.id, p1.id);
  assert.equal(getSwamiPortraitById('swami-12')?.robeColor, 'orange');

  assert.equal(SWAMI_FRAME_SHAPES.length, 5);
  assert.equal(resolveSwamiFrameShape(0, 'auto-variety'), 'arch');
  assert.equal(resolveSwamiFrameShape(1, 'auto-variety'), 'oval');
  assert.equal(resolveSwamiFrameShape(3, 'circle'), 'circle');
});

test('buildSessionSlideSequence compiles full blueprint with Opening Prayer N nextCue -> Bhajan #1 and alternating Swami side', () => {
  const blueprint = createDefaultSessionBlueprint({
    occasionPackId: 'swami-birthday',
    occasionTitle: 'Swami Birthday Celebration',
    sessionDateLabel: 'Nov 23, 2026',
    includeTitleSlide: true,
    includeFirstNations: true,
    openingPrayers: [
      { ...BUILTIN_OPENING_PRAYER_PRESETS[0], enabled: true },
      { ...BUILTIN_OPENING_PRAYER_PRESETS[1], enabled: true },
    ],
    closingPrayers: [
      { ...BUILTIN_CLOSING_PRAYER_PRESETS[0], enabled: true },
      { ...BUILTIN_CLOSING_PRAYER_PRESETS[3], enabled: true },
    ],
    showEtiquetteBanner: true,
  });

  const seq = buildSessionSlideSequence({
    deckTitle: 'Sunday Celebration',
    blueprint,
    bhajanItems: [
      {
        bhajanId: 'ganesha-sharanam',
        titleFallback: 'Ganesha Sharanam',
        singerLabel: 'Ananya',
        customPitch: '2.5 Pancham / D#',
      },
      {
        bhajanId: 'allah-eshwar-tum-ho',
        titleFallback: 'Allah Eshwar Tum Ho',
        singerLabel: 'Rohan',
        customPitch: '4 Pancham / F#',
      },
    ],
  });

  // 1 title + 1 first_nations + 2 opening + 2 bhajans + 2 closing = 8
  assert.equal(seq.length, 8);
  assert.deepEqual(
    seq.map((s) => s.slideRole),
    [
      'title',
      'first_nations',
      'opening_prayer',
      'opening_prayer',
      'bhajan',
      'bhajan',
      'closing_prayer',
      'closing_prayer',
    ],
  );

  // Opening Prayer 1 has no Next cue; Opening Prayer 2 (final opening prayer) cues Bhajan #1!
  assert.equal(seq[2].nextCueOverride, null);
  assert.deepEqual(seq[3].nextCueOverride, {
    title: 'Ganesha Sharanam',
    singerLabel: 'Ananya',
    customPitch: '2.5 Pancham / D# / Eb',
  });

  // Bhajan #1 (right side, #1) cues Bhajan #2; Bhajan #2 (left side, #2) cues Mangala Arati
  assert.equal(seq[4].bhajanNumber, 1);
  assert.equal(seq[4].swamiSide, 'right');
  assert.ok(SWAMI_FRAME_SHAPES.includes(seq[4].swamiFrameShape!));
  assert.notEqual(seq[4].swamiFrameShape, seq[5].swamiFrameShape);
  assert.deepEqual(seq[4].nextCueOverride, {
    title: 'Allah Eshwar Tum Ho',
    singerLabel: 'Rohan',
    customPitch: '4 Pancham / F',
  });
  assert.equal(seq[5].bhajanNumber, 2);
  assert.equal(seq[5].swamiSide, 'left');
  assert.deepEqual(seq[5].nextCueOverride, { title: 'Mangala Arati' });

  // Custom etiquette banner attached to bhajans & prayers
  assert.ok(seq[4].etiquetteBannerText?.includes('sacred silence'));

  // Session special slides resolve as loaded in buildSlideshowSlide
  const builtTitle = buildSlideshowSlide({ bhajanId: seq[0].bhajanId, item: seq[0] });
  assert.equal(builtTitle.loaded, true);
  assert.equal(builtTitle.slideRole, 'title');
  assert.equal(builtTitle.title, 'Swami Birthday Celebration');
});

test('sanitizeSessionDeckBlueprint preserves defaults on corrupt input and resolveBlueprintOccasionPack resolves auto', () => {
  const clean = sanitizeSessionDeckBlueprint({ occasionPackId: 'auto', includeFirstNations: true });
  assert.equal(clean.includeFirstNations, true);
  assert.ok(clean.openingPrayers.length >= 2);
  assert.equal(resolveBlueprintOccasionPack(clean, 'Akhanda Bhajan', 19).id, 'akhanda-bhajan');
});

test('resolveSessionSlideLayout keeps Left/Right Swami cutout separated from lyrics content area', () => {
  const rightSwami = resolveSessionSlideLayout({
    stageWidthPx: 1280,
    stageHeightPx: 720,
    hasSwamiCutout: true,
    swamiSide: 'right',
    hasNextChip: true,
    hasEtiquetteBanner: true,
    hasMeaning: true,
    dualScript: false,
    lineCount: 8,
    maxLineChars: 34,
  });
  const leftSwami = resolveSessionSlideLayout({
    stageWidthPx: 1280,
    stageHeightPx: 720,
    hasSwamiCutout: true,
    swamiSide: 'left',
    hasNextChip: true,
    hasEtiquetteBanner: true,
    hasMeaning: true,
    dualScript: false,
    lineCount: 8,
    maxLineChars: 34,
  });

  assert.ok(rightSwami.contentWidthPx + rightSwami.swamiWidthPx < 1280);
  assert.ok(leftSwami.contentLeftPx > leftSwami.swamiWidthPx);
  assert.ok(rightSwami.headerTopPx >= 46);
  assert.ok(rightSwami.recommendedFontSizePx >= 18 && rightSwami.recommendedFontSizePx <= 48);

  const navaratri = getOccasionPackById('navaratri-devi');
  const ramaNavami = getOccasionPackById('rama-navami');
  const ganesh = getOccasionPackById('ganesh-chaturthi');
  assert.ok(navaratri && ramaNavami && ganesh);
  assert.equal(getSlideSafeInset(navaratri).leftPct, 9.5);
  const borderedLayout = resolveSessionSlideLayout({
    stageWidthPx: 1358,
    stageHeightPx: 764,
    hasSwamiCutout: true,
    swamiSide: 'right',
    hasNextChip: true,
    hasEtiquetteBanner: true,
    hasMeaning: true,
    dualScript: false,
    lineCount: 8,
    maxLineChars: 34,
    safeInset: ramaNavami.safeInset,
  });
  assert.ok(borderedLayout.contentLeftPx >= Math.round(1358 * 0.11));
  assert.ok(borderedLayout.swamiMaxHeightPx < Math.round(764 * 0.65));
});
