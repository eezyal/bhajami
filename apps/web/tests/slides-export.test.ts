import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Bhajan } from '@bhajami/shared';
import {
  buildMakeSlidesDeckJson,
  buildMakeSlidesExportPlan,
  buildPrintableLineupHtml,
  canCreateSlideshow,
  computePptxLyricsFontSize,
  getSlideshowLimit,
  type MakeSlidesDeckConfig,
  type MakeSlidesExportItem,
} from '../src/lib/slides-export';

function makeSampleBhajan(id: string, title: string, linesCount = 4): Bhajan {
  const lines = Array.from({ length: linesCount }, (_, i) => `${title} Line ${i + 1}`);
  return {
    id,
    slug: id,
    title,
    deity: 'Ganesha',
    language: 'Sanskrit',
    raga: { name: 'Hamsadhwani' },
    beat: '4 Beat',
    tempo: 'Medium',
    gentsPitch: { raw: '1.5 Pancham / C#', pancham: '1.5 Pancham', western: 'C#', semitoneFromC: 1 },
    ladiesPitch: { raw: '5.5 Pancham / G#', pancham: '5.5 Pancham', western: 'G#', semitoneFromC: 8 },
    meaning: 'Salutations to the auspicious Lord Vinayaka.',
    lyricsSets: [
      {
        script: 'roman',
        language: 'Sanskrit (Roman)',
        lines,
      },
      {
        script: 'devanagari',
        language: 'Devanagari',
        lines: lines.map((_, i) => `पंक्ति ${i + 1}`),
      },
    ],
    glossary: [],
    recordings: [],
    sheetMusicUrl: null,
    sourceUrl: null,
    metadataSource: 'sairhythms_verified',
  };
}

describe('Make Slides quota, beat-only export planner, nextCue, font sizing, and HTML safety', () => {
  it('enforces 3 slideshows for guests and 5 slideshows for signed-in users', () => {
    assert.equal(getSlideshowLimit(false), 3);
    assert.equal(getSlideshowLimit(true), 5);
    assert.equal(canCreateSlideshow(2, false), true);
    assert.equal(canCreateSlideshow(3, false), false);
    assert.equal(canCreateSlideshow(4, true), true);
    assert.equal(canCreateSlideshow(5, true), false);
  });

  it('builds beat-only metadata, structured nextCue, >12-line splits, dual-script & custom picture overrides', () => {
    const config: MakeSlidesDeckConfig = {
      title: 'Thursday Sai Bhajans',
      themeId: 'dawn-warmth',
      preferredScript: 'roman',
      dualScript: true,
      showMeaning: true,
      aspectRatio: '16:9',
    };

    const shortBhajan = makeSampleBhajan('ganesha-short', 'Ganesha Vandana', 4);
    const longBhajan = makeSampleBhajan('long-sai', 'Sai Bhajan Long', 15);

    const items: MakeSlidesExportItem[] = [
      {
        item: {
          bhajanId: shortBhajan.id,
          singerLabel: 'Ananya',
          customPitch: '2.5 Pancham / D#',
          sketchId: 'none',
        },
        bhajan: shortBhajan,
      },
      {
        item: {
          bhajanId: longBhajan.id,
          singerLabel: 'Rohan',
          voice: 'gents',
          customImageDataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
        },
        bhajan: longBhajan,
      },
    ];

    const plan = buildMakeSlidesExportPlan(config, items);
    assert.equal(plan.theme.id, 'dawn-warmth');
    assert.equal(plan.cover.title, 'Thursday Sai Bhajans');
    assert.equal(plan.cover.lineupLines.length, 2);
    assert.match(plan.cover.lineupLines[0], /Beat: 4 Beat/);
    assert.match(plan.cover.lineupLines[0], /Lead: Ananya/);
    assert.match(plan.cover.lineupLines[0], /Key: 2\.5 Pancham \/ D#/);
    assert.equal(plan.cover.lineupLines[0].includes('Hamsadhwani'), false);
    assert.equal(plan.cover.lineupLines[0].includes('Ganesha ·'), false);

    // 1 slide for shortBhajan + 2 split slides for 15-line longBhajan = 3 slides
    assert.equal(plan.slides.length, 3);
    assert.equal(plan.slides[0].beatLabel, 'Beat: 4 Beat');
    assert.equal(plan.slides[0].singerLabel, 'Lead: Ananya');
    assert.equal(plan.slides[0].keyLabel, 'Key: 2.5 Pancham / D# / Eb');
    assert.equal(plan.slides[0].subtitle.includes('Hamsadhwani'), false);
    assert.deepEqual(plan.slides[0].nextCue, {
      title: 'Sai Bhajan Long',
      singerLabel: 'Lead: Rohan',
      keyLabel: 'Key: 1.5 Pancham / C# / Db',
    });

    assert.equal(plan.slides[1].partLabel, 'Part 1 of 2');
    assert.equal(plan.slides[1].primaryLines.length, 12);
    assert.equal(plan.slides[1].nextCue, null);
    assert.equal(plan.slides[1].customImageDataUrl, 'data:image/jpeg;base64,/9j/4AAQ');

    assert.equal(plan.slides[2].partLabel, 'Part 2 of 2');
    assert.equal(plan.slides[2].primaryLines.length, 3);
    assert.equal(plan.slides[2].nextCue, null);
  });

  it('auto-scales pptx font size down cleanly for long lines and high line counts', () => {
    const shortPt = computePptxLyricsFontSize({
      lines: ['Om Sai Ram', 'Sri Sai Ram'],
      dualScript: false,
      hasArtwork: true,
      hasMeaning: false,
      isWide: true,
    });
    const densePt = computePptxLyricsFontSize({
      lines: Array.from(
        { length: 12 },
        () => 'Sathya Saishwari Sathya Saishwari Sathya Saishwari Jagadamba Mata Ki Jai',
      ),
      dualScript: true,
      hasArtwork: true,
      hasMeaning: true,
      isWide: false,
    });
    assert.ok(shortPt >= 20 && shortPt <= 22);
    assert.ok(densePt >= 13 && densePt < shortPt);
  });

  it('escapes HTML safely in printable lineup, omits deity/raga, and caps oversized base64 images', () => {
    const config: MakeSlidesDeckConfig = {
      title: 'Session <script>alert(1)</script>',
      themeId: 'stillness-minimal',
      preferredScript: 'roman',
      dualScript: false,
      showMeaning: false,
      aspectRatio: '6:4',
    };
    const hugeDataUrl = `data:image/jpeg;base64,${'A'.repeat(210_000)}`;
    const b = makeSampleBhajan('om-sai', 'Om Sai Ram', 2);
    const entries: MakeSlidesExportItem[] = [
      {
        item: {
          bhajanId: b.id,
          singerLabel: '<b>Meera</b>',
          customPitch: 'C#',
          customImageDataUrl: hugeDataUrl,
        },
        bhajan: b,
      },
    ];

    const html = buildPrintableLineupHtml(config, entries);
    assert.equal(html.includes('<script>alert(1)</script>'), false);
    assert.equal(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);
    assert.equal(html.includes('&lt;b&gt;Meera&lt;/b&gt;'), true);
    assert.equal(html.includes('Beat: 4 Beat'), true);
    assert.equal(html.includes('Hamsadhwani'), false);

    const jsonStr = buildMakeSlidesDeckJson(config, entries);
    const parsed = JSON.parse(jsonStr) as {
      items: Array<{ customImageDataUrl?: string | null }>;
    };
    assert.equal(parsed.items[0].customImageDataUrl, '[custom-image-attached]');
  });
});
