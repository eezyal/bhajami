import assert from 'node:assert/strict';
import test from 'node:test';
import {
  containsJapaneseScript,
  convertRomajiLinesToJapaneseKana,
  convertRomajiLineToJapaneseKana,
  resolveBhajanLyricsSets,
} from '../src/index';

test('convertRomajiLineToJapaneseKana converts Japanese Romaji bhajan lines cleanly while preserving English refrains and cues', () => {
  const line1 = convertRomajiLineToJapaneseKana('Aa Subete no Inochi no Kami, Sai Watashi no Ai');
  assert.equal(containsJapaneseScript(line1), true);
  assert.equal(line1.includes('すべて'), true);
  assert.equal(line1.includes('サイ'), true);
  assert.equal(line1.includes('わたし'), true);

  const line2 = convertRomajiLineToJapaneseKana('Anata he Inotteru, Anata wo Aishiteru');
  assert.equal(line2.includes('あなた へ いのってる'), true, `Expected particle へ + geminate っ in: ${line2}`);
  assert.equal(line2.includes('を あいしてる'), true, `Expected particle を in: ${line2}`);

  const line3 = convertRomajiLineToJapaneseKana('Ai no Hikari de Haato Mitasu, Kaliyuga Avatara');
  assert.equal(line3.includes('あいの ひかり で') || line3.includes('あい の ひかり で'), true, line3);
  assert.equal(line3.includes('ハート'), true, line3);
  assert.equal(line3.includes('カリユガ'), true, line3);
  assert.equal(line3.includes('アヴァターラ'), true, line3);

  const line4 = convertRomajiLineToJapaneseKana('Ai no Uta wo Utaou (Minna de) [ Ai no ... ]');
  assert.equal(line4.includes('みんな'), true, `Expected syllabic ん in: ${line4}`);
  assert.equal(line4.includes('[ Ai no ... ]'), true, `Bracketed refrain must stay verbatim: ${line4}`);

  // Predominantly English refrain stays readable instead of broken Kana
  const englishRefrain = convertRomajiLineToJapaneseKana('We Love You, We Love You, We Love You Sai Ram');
  assert.equal(englishRefrain, 'We Love You, We Love You, We Love You Sai Ram');
});

test('resolveBhajanLyricsSets derives offline Japanese Hiragana/Katakana when only Romaji exists and honors stored Kanji+Kana overrides', () => {
  const jpRomajiOnly = resolveBhajanLyricsSets({
    language: 'Japanese',
    lyricsSets: [
      {
        language: 'Japanese',
        script: 'roman',
        lines: convertRomajiLinesToJapaneseKana([
          'Ai wa Kami, Kami wa Ai',
        ]).length
          ? ['Ai wa Kami, Kami wa Ai', 'Sai wa Ibuki, Kami wa Ai']
          : [],
      },
    ],
  });
  assert.equal(jpRomajiOnly.length, 2);
  assert.equal(jpRomajiOnly[0].script, 'roman');
  assert.equal(jpRomajiOnly[1].script, 'japanese');
  assert.equal(jpRomajiOnly[1].source, 'derived');
  assert.equal(jpRomajiOnly[1].lines[0].includes('あい は かみ'), true);

  // Stored Kanji+Kana (curated or ai_transliterated) takes precedence and avoids adding duplicate derived Hiragana
  const jpWithKanji = resolveBhajanLyricsSets({
    language: 'Japanese',
    lyricsSets: [
      { language: 'Japanese', script: 'roman', lines: ['Ai wa Kami, Kami wa Ai'] },
      {
        language: 'Japanese (日本語)',
        script: 'japanese',
        lines: ['愛は神、神は愛'],
        source: 'ai_transliterated',
      },
    ],
  });
  assert.equal(jpWithKanji.length, 2);
  assert.deepEqual(jpWithKanji[1].lines, ['愛は神、神は愛']);
  assert.equal(jpWithKanji[1].source, 'ai_transliterated');

  // Pure English bhajans stay untouched
  const englishOnly = resolveBhajanLyricsSets({
    language: 'English',
    lyricsSets: [{ language: 'English', script: 'roman', lines: ['Love is my form, truth is my breath'] }],
  });
  assert.equal(englishOnly.length, 1);
  assert.equal(englishOnly[0].script, 'roman');
});
