import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeIndicLyricsSimilarity,
  containsDevanagari,
  convertDevanagariLinesToScript,
  convertDevanagariToIndicScript,
  DERIVED_INDIC_SCRIPTS,
  detectActualUnicodeScript,
  findResolvedLyricsSetForScript,
  isIndicTranslitLanguage,
  normalizeLyricsSetScript,
  resolveBhajanLyricsSets,
  transliterateIndicScriptToRoman,
} from '../src/index';

const SAMPLE_DEVA_LINES = [
  'गणाधिपतये पाहि माम्',
  'शंकर नाम भजो',
  'जय कृष्ण मधुसूदन',
  'राम नाम बोलो साई राम',
  'विट्ठल शरणम्',
  'साईं बाबा (2)',
];

test('convertDevanagariToIndicScript converts Devanagari into all 8 target scripts cleanly', () => {
  for (const script of DERIVED_INDIC_SCRIPTS) {
    const converted = convertDevanagariLinesToScript(SAMPLE_DEVA_LINES, script);
    assert.equal(converted.length, SAMPLE_DEVA_LINES.length);
    assert.ok(converted[5].includes('(2)'), `${script} should preserve (2) cue`);
    assert.equal(containsDevanagari(converted.join('\n')), false, `${script} should contain zero leftover Devanagari`);

    // Round-trip phonetic check via transliterateIndicScriptToRoman + computeIndicLyricsSimilarity
    const expectedRoman = [
      'ganadhipataye pahi mam',
      'shankara nama bhajo',
      'jaya krishna madhusudana',
      'rama nama bolo sai rama',
      'vitthala sharanam',
      'sai baba (2)',
    ];
    const roundTripped = converted.map((line) => transliterateIndicScriptToRoman(line));
    const sim = computeIndicLyricsSimilarity(expectedRoman, roundTripped);
    // Plain Tamil+Grantha folds voiced/aspirated stops; Malayalam word-final `ം` -> `n`; Bengali maps `v -> ব (b)`
    const minExpected =
      script === 'tamil' ? 0.4 : script === 'malayalam' ? 0.7 : script === 'bengali' ? 0.8 : 0.85;
    assert.ok(
      sim >= minExpected,
      `Expected round-trip phonetic similarity >= ${minExpected} for ${script}, got ${sim.toFixed(3)} (${roundTripped.join(' / ')})`,
    );
  }
});

test('South Indian scripts use long E/O vowels and Malayalam emits word-final chillu/anusvara', () => {
  const te = convertDevanagariToIndicScript('बोलो गणपति देव', 'telugu');
  assert.equal(te.includes('ే'), true, `Telugu must use long ే: ${te}`);
  assert.equal(te.includes('ో'), true, `Telugu must use long ో: ${te}`);
  assert.equal(te.includes('ె'), false);
  assert.equal(te.includes('ొ'), false);

  const kn = convertDevanagariToIndicScript('बोलो गणपति देव', 'kannada');
  assert.equal(kn.includes('ೇ'), true, `Kannada must use long ೇ: ${kn}`);
  assert.equal(kn.includes('ೋ'), true, `Kannada must use long ೋ: ${kn}`);

  const ml = convertDevanagariToIndicScript('शरणम् हरिनन् देव', 'malayalam');
  assert.equal(ml.includes('ം'), true, `Malayalam word-final म् should become ം: ${ml}`);
  assert.equal(ml.includes('ൻ'), true, `Malayalam word-final न् should become chillu ൻ: ${ml}`);
  assert.equal(ml.includes('േ'), true);
});

test('Tamil uses plain Tamil + Grantha with homorganic nasals and zero superscript digits', () => {
  const ta = convertDevanagariToIndicScript('शंकर नन्द अम्बा जय कृष्ण', 'tamil');
  assert.equal(/[²³⁴]/.test(ta), false, 'Tamil output must not contain superscript numbers');
  assert.equal(ta.includes('ஶங்கர'), true, `Expected homorganic velar nasal in ${ta}`);
  assert.equal(ta.includes('ஜய'), true, `Expected Grantha ஜ in ${ta}`);
  assert.equal(ta.includes('க்ருஷ்ண'), true, `Expected ்ரு and Grantha ஷ in ${ta}`);
});

test('Gurmukhi emits explicit vowels, tippi vs bindi, and addak geminates', () => {
  const pa = convertDevanagariToIndicScript('अंबा साईं सतीं विट्ठल ओम्', 'gurmukhi');
  assert.equal(pa.includes('ਅੰ'), true, `Short vowel अ + anusvara should use tippi: ${pa}`);
  assert.equal(pa.includes('ਈਂ'), true, `Long vowel ई + anusvara should use bindi: ${pa}`);
  assert.equal(pa.includes('ੀਂ'), true, `Long matra ी + anusvara should use bindi: ${pa}`);
  assert.equal(pa.includes('ੱਠ'), true, `विट्ठल should emit addak before ਠ: ${pa}`);

  const teSai = convertDevanagariToIndicScript('साईं राम', 'telugu');
  assert.equal(teSai.includes('సాయి'), true, `Telugu should render idiomatic సాయి: ${teSai}`);
  assert.equal(teSai.includes('సాఈం'), false, `Telugu must avoid literal సాఈం: ${teSai}`);

  const taSai = convertDevanagariToIndicScript('साईं राम', 'tamil');
  assert.equal(taSai.includes('ஸாயி'), true, `Tamil should render idiomatic ஸாயி: ${taSai}`);
  assert.equal(taSai.includes('ஸாஈம்'), false, `Tamil must avoid literal ஸாஈம்: ${taSai}`);

  const paSai = convertDevanagariToIndicScript('साईं राम', 'gurmukhi');
  assert.equal(paSai.includes('ਸਾਈਂ'), true, `Gurmukhi must retain ਸਾਈਂ: ${paSai}`);

  const teMa = convertDevanagariToIndicScript('जय माँ', 'telugu');
  assert.equal(teMa.includes('మా'), true, `Telugu should render माँ as మా: ${teMa}`);
  assert.equal(teMa.includes('మాం'), false, `Telugu must avoid మాం for माँ: ${teMa}`);

  const tePahi = convertDevanagariToIndicScript('पाहि माम्', 'telugu');
  assert.equal(tePahi.includes('మామ్'), true, `Telugu must keep माम् as మామ్: ${tePahi}`);
});

test('Assamese uses distinct ৰ and ৱ while Bengali keeps র and ব', () => {
  const bn = convertDevanagariToIndicScript('राम वन्दना', 'bengali');
  const as = convertDevanagariToIndicScript('राम वन्दना', 'assamese');
  assert.equal(bn.includes('র'), true, `Bengali must use র: ${bn}`);
  assert.equal(bn.includes('ব'), true, `Bengali must use ব: ${bn}`);
  assert.equal(as.includes('ৰ'), true, `Assamese must use ৰ: ${as}`);
  assert.equal(as.includes('ৱ'), true, `Assamese must use ৱ: ${as}`);
});

test('resolveBhajanLyricsSets normalizes mislabeled sets, skips non-Indic songs, and respects curated overrides', () => {
  // 1) Mislabeled ASCII-in-devanagari normalizes to roman without fabricating Indic scripts
  const mislabeled = resolveBhajanLyricsSets([
    { language: 'Sanskrit / Hindi', script: 'devanagari', lines: ['Karuna Sagara Prema Swaroopa'] },
  ]);
  assert.equal(mislabeled.length, 1);
  assert.equal(mislabeled[0].script, 'roman');

  // 2) English/Japanese bhajans stay untouched
  const englishOnly = resolveBhajanLyricsSets([
    { language: 'English', script: 'roman', lines: ['Love is my form, truth is my breath'] },
  ]);
  assert.equal(englishOnly.length, 1);
  assert.equal(englishOnly[0].script, 'roman');

  // 3) Authentic Devanagari generates all 8 missing Indic scripts while preserving curated override
  const curatedTeluguLines = ['కరుణా సాగర ప్రేమ స్వరూప (Curated)'];
  const multi = resolveBhajanLyricsSets([
    { language: 'Original', script: 'roman', lines: ['Karuna Sagara Prema Swaroopa'] },
    { language: 'Sanskrit / Hindi (Devanagari)', script: 'devanagari', lines: ['करुणा सागर प्रेम स्वरूप'], source: 'ai_transliterated' },
    { language: 'Telugu', script: 'telugu', lines: curatedTeluguLines, source: 'curated' },
  ]);
  assert.equal(multi.length, 10);
  const teluguSet = multi.find((s) => s.script === 'telugu');
  assert.deepEqual(teluguSet?.lines, curatedTeluguLines);
  assert.equal(teluguSet?.source, 'curated');
  const assameseSet = multi.find((s) => s.script === 'assamese');
  assert.equal(assameseSet?.source, 'derived');
  assert.equal(detectActualUnicodeScript(assameseSet?.lines ?? []), 'assamese');

  // 4) normalizeLyricsSetScript leaves Assamese tagged as assamese even if line has no ৰ/ৱ
  const assameseNoRW = normalizeLyricsSetScript({
    language: 'Assamese',
    script: 'assamese',
    lines: ['কৰুণা' === 'কৰুণা' ? 'জয় জগদীশ' : ''],
  });
  assert.equal(assameseNoRW.script, 'assamese');
});

test('ram = రామ్, mid-line rama = రామ, line-end rama = రామా across all Indic scripts', () => {
  assert.equal(convertDevanagariToIndicScript('साईं राम्', 'telugu'), 'సాయి రామ్');
  assert.equal(convertDevanagariToIndicScript('साईं राम्', 'tamil').includes('ராம்'), true);
  assert.equal(convertDevanagariToIndicScript('राम नाम भजो', 'telugu'), 'రామ నామ భజో');
  assert.equal(convertDevanagariToIndicScript('जय सीता राम (2)', 'telugu'), 'జయ సీతా రామా (2)');

  const expectedLineEndEnding: Record<string, string> = {
    telugu: 'రామా',
    tamil: 'ராமா',
    kannada: 'ರಾಮಾ',
    malayalam: 'രാമാ',
    gujarati: 'રામા',
    gurmukhi: 'ਰਾਮਾ',
    bengali: 'রামা',
    assamese: 'ৰামা',
  };
  for (const script of DERIVED_INDIC_SCRIPTS) {
    const lineEnd = convertDevanagariToIndicScript('जय सीता राम', script);
    assert.equal(
      lineEnd.endsWith(expectedLineEndEnding[script]),
      true,
      `${script} line-end Rama should end with ${expectedLineEndEnding[script]}, got ${lineEnd}`,
    );
    const ramCrisp = convertDevanagariToIndicScript('साईं राम्', script);
    assert.equal(
      ramCrisp.endsWith(expectedLineEndEnding[script]),
      false,
      `${script} consonant-ending Ram must not lengthen: ${ramCrisp}`,
    );
  }
});

test('isIndicTranslitLanguage covers all Indian languages and findResolvedLyricsSetForScript never falls back to Roman', () => {
  assert.equal(isIndicTranslitLanguage('Sanskrit / Hindi'), true);
  assert.equal(isIndicTranslitLanguage('Tamil'), true);
  assert.equal(isIndicTranslitLanguage('Telugu'), true);
  assert.equal(isIndicTranslitLanguage('Kannada'), true);
  assert.equal(isIndicTranslitLanguage('Malayalam'), true);
  assert.equal(isIndicTranslitLanguage('Marathi'), true);
  assert.equal(isIndicTranslitLanguage('Punjabi'), true);
  assert.equal(isIndicTranslitLanguage('Bengali'), true);
  assert.equal(isIndicTranslitLanguage('English'), false);
  assert.equal(isIndicTranslitLanguage('Spanish'), false);
  assert.equal(isIndicTranslitLanguage('Japanese'), false);

  const bhajan = {
    language: 'Tamil',
    lyricsSets: [
      { language: 'Tamil', script: 'roman' as const, lines: ['Adi Mudalvane Ganapathiye'] },
      { language: 'Devanagari', script: 'devanagari' as const, lines: ['आदि मुदल्वने गणपतये'], source: 'ai_transliterated' as const },
    ],
  };
  const tamilNative = findResolvedLyricsSetForScript(bhajan, 'tamil');
  assert.ok(tamilNative);
  assert.equal(tamilNative.script, 'tamil');
  assert.equal(tamilNative.source, 'derived');

  // Missing script must return undefined rather than falling back to Roman
  assert.equal(findResolvedLyricsSetForScript(bhajan, 'cyrillic'), undefined);
});
