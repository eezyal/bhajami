import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Bhajan } from '@bhajami/shared';
import {
  buildMakeSlidesDeckJson,
  buildMakeSlidesExportPlan,
  buildPrintableLineupHtml,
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

describe('Make Slides export planner, printable lineup, and deck JSON', () => {
  it('builds cover lineup with singer & key, splits >12 line lyrics cleanly, supports dual-script & custom picture overrides', () => {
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
    assert.match(plan.cover.lineupLines[0], /Ananya/);
    assert.match(plan.cover.lineupLines[0], /2\.5 Pancham \/ D#/);
    assert.match(plan.cover.lineupLines[1], /Rohan/);

    // 1 slide for shortBhajan + 2 split slides for 15-line longBhajan = 3 slides
    assert.equal(plan.slides.length, 3);
    assert.equal(plan.slides[0].sketchId, 'none');
    assert.equal(plan.slides[0].primaryLines.length, 4);
    assert.equal(plan.slides[0].secondaryLines?.length, 4);
    assert.equal(plan.slides[0].meaning, 'Salutations to the auspicious Lord Vinayaka.');

    assert.equal(plan.slides[1].partLabel, 'Part 1 of 2');
    assert.equal(plan.slides[1].primaryLines.length, 12);
    assert.equal(plan.slides[1].meaning, undefined);
    assert.equal(plan.slides[1].customImageDataUrl, 'data:image/jpeg;base64,/9j/4AAQ');

    assert.equal(plan.slides[2].partLabel, 'Part 2 of 2');
    assert.equal(plan.slides[2].primaryLines.length, 3);
    assert.equal(plan.slides[2].meaning, 'Salutations to the auspicious Lord Vinayaka.');
  });

  it('escapes HTML safely in printable lineup and caps oversized base64 images in Deck JSON', () => {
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

    const jsonStr = buildMakeSlidesDeckJson(config, entries);
    const parsed = JSON.parse(jsonStr) as {
      items: Array<{ customImageDataUrl?: string | null }>;
    };
    assert.equal(parsed.items[0].customImageDataUrl, '[custom-image-attached]');
  });
});
