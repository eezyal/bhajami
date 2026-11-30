import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import bundledIndex from '../data/catalog-index.v1.json';
import {
  containsIndicScript,
  transliterateIndicScriptToRoman,
} from '../src/indic-translit';
import { indicPhoneticSkeleton } from '../src/phonetics';
import {
  createBhajanSearchIndex,
  formatSearchMatchBadge,
  searchBhajanIndexEntries,
} from '../src/search';
import type { BhajanIndexEntry } from '../src/types';

function makeEntry(
  overrides: Partial<BhajanIndexEntry> & Pick<BhajanIndexEntry, 'id' | 'title'>,
): BhajanIndexEntry {
  return {
    slug: overrides.slug ?? overrides.id,
    deity: overrides.deity,
    language: overrides.language,
    ragaName: overrides.ragaName,
    beat: overrides.beat,
    searchText: overrides.searchText ?? overrides.title,
    phoneticTokens: overrides.phoneticTokens ?? [],
    lyricsMissing: overrides.lyricsMissing ?? false,
    matchStatus: overrides.matchStatus ?? 'verified',
    missingFields: overrides.missingFields ?? [],
    recordingCount: overrides.recordingCount ?? 1,
    hasDirectAudio: overrides.hasDirectAudio ?? false,
    metadataSource: overrides.metadataSource ?? 'sairhythms_verified',
    trackType: overrides.trackType,
    slugAliases: overrides.slugAliases,
    ...overrides,
  };
}

const CORPUS: BhajanIndexEntry[] = [
  makeEntry({
    id: 'according-to-your-faith',
    title: 'According To Your Faith',
    deity: 'Sai',
    language: 'English',
    ragaName: 'Major (Shankarabharanam / Bilawal)',
    searchText: 'According To Your Faith Sai Major (Shankarabharanam / Bilawal) According to your faith',
  }),
  makeEntry({
    id: 'shankara-shankara-sada-shiva',
    title: 'Shankara Shankara Sada Shiva',
    deity: 'Shiva',
    language: 'Sanskrit / Hindi',
    ragaName: 'Hamsadhwani',
    searchText: 'Shankara Shankara Sada Shiva Shiva Hamsadhwani Shankara Shankara Sada Shiva',
    hasDirectAudio: true,
  }),
  makeEntry({
    id: 'sundara-sundara-vinayaka',
    title: 'Sundara Sundara Vinayaka',
    deity: 'Ganesha',
    language: 'Sanskrit / Hindi',
    ragaName: 'Bowli',
    searchText: 'Sundara Sundara Vinayaka Ganesha Bowli Sundara Sundara Vinayaka',
  }),
  makeEntry({
    id: 'gowri-ganesh-uma-ganesh',
    title: 'Gowri Ganesh Uma Ganesh',
    deity: 'Ganesha',
    language: 'Sanskrit / Hindi',
    ragaName: 'Mohanam',
    searchText: 'Gowri Ganesh Uma Ganesh Ganesha Mohanam Gowri Ganesh Uma Ganesh',
    hasDirectAudio: true,
  }),
  makeEntry({
    id: 'gauri-manohara-hey-nataraja',
    title: 'Gauri Manohara Hey Nataraja',
    deity: 'Shiva',
    language: 'Sanskrit / Hindi',
    ragaName: 'Mohanam',
    searchText: 'Gauri Manohara Hey Nataraja Shiva Mohanam Paahi Mahesha',
  }),
  makeEntry({
    id: 'rama-naama-tarakam-sada-bhajorey',
    title: 'Rama Naama Tarakam Sada Bhajorey',
    deity: 'Rama',
    language: 'Sanskrit / Hindi',
    ragaName: 'Yaman Kalyan',
    searchText:
      'Rama Naama Tarakam Sada Bhajorey Rama Yaman Kalyan Rama Naama Tarakam Sada Bhajorey Sada Japo Rey',
  }),
  makeEntry({
    id: 'bhajo-rey-bhaiya-sai-govinda',
    title: 'Bhajo Rey Bhaiya Sai Govinda',
    deity: 'Sai',
    language: 'Sanskrit / Hindi',
    searchText: 'Bhajo Rey Bhaiya Sai Govinda Sai Bhajo Rey Bhaiya',
  }),
  makeEntry({
    id: 'panduranga-vitthala-hari-narayana',
    title: 'Panduranga Vitthala Hari Narayana',
    deity: 'Krishna',
    language: 'Sanskrit / Hindi',
    ragaName: 'Mohanam',
    searchText: 'Panduranga Vitthala Hari Narayana Krishna Mohanam Vittala Vittala',
    slugAliases: ['panduranga-vittala-bhajan'],
  }),
  makeEntry({
    id: 'harey-ram-japo-hari-naam',
    title: 'Harey Ram Japo Hari Naam',
    deity: 'Rama',
    language: 'Sanskrit / Hindi',
    searchText: 'Harey Ram Japo Hari Naam Rama Harey Ram',
  }),
  makeEntry({
    id: 'hey-krishna-madhusudana',
    title: 'Hey Krishna Madhusudana',
    deity: 'Krishna',
    language: 'Sanskrit / Hindi',
    searchText: 'Hey Krishna Madhusudana Krishna Vrindavan Vihari',
  }),
  makeEntry({
    id: 'merey-sai-prabho',
    title: 'Merey Sai Prabho',
    deity: 'Sai',
    language: 'Sanskrit / Hindi',
    searchText: 'Merey Sai Prabho Sai Merey Sai Prabho',
  }),
  makeEntry({
    id: 'om-sri-sai-ram',
    title: 'Om Sri Sai Ram',
    deity: 'Sai',
    language: 'Sanskrit / Hindi',
    searchText: 'Om Sri Sai Ram Sai Om Sri Sai Ram',
  }),
  makeEntry({
    id: 'sairam-sairam-gaatey-chalo',
    title: 'Sairam Sairam Gaatey Chalo',
    deity: 'Sai',
    language: 'Sanskrit / Hindi',
    searchText: 'Sairam Sairam Gaatey Chalo Sai Sairam',
  }),
  makeEntry({
    id: 'mana-mandir-mein-aao-sai',
    title: 'Mana Mandir Mein Aao Sai',
    deity: 'Sai',
    language: 'Sanskrit / Hindi',
    searchText: 'Mana Mandir Mein Aao Sai Sai Mana Mandir',
  }),
  makeEntry({
    id: 'manamandir-sai-nivas',
    title: 'Manamandir Sai Nivas',
    deity: 'Sai',
    language: 'Sanskrit / Hindi',
    searchText: 'Manamandir Sai Nivas Sai Manamandir',
  }),
  makeEntry({
    id: 'sarva-dharma-priya-deva',
    title: 'Sarva Dharma Priya Deva',
    deity: 'Sarva Dharma',
    language: 'Sanskrit / Hindi',
    searchText: 'Sarva Dharma Priya Deva Sarva Dharma',
  }),
  makeEntry({
    id: 'sarvadharma-swaroopa-sai',
    title: 'Sarvadharma Swaroopa Sai',
    deity: 'Sarva Dharma',
    language: 'Sanskrit / Hindi',
    searchText: 'Sarvadharma Swaroopa Sai Sarva Dharma',
  }),
  makeEntry({
    id: 'nandagopal-nandagopal',
    title: 'Nandagopal Nandagopal',
    deity: 'Krishna',
    language: 'Sanskrit / Hindi',
    searchText: 'Nandagopal Nandagopal Krishna',
  }),
  makeEntry({
    id: 'nanda-gopal-hey-madhava',
    title: 'Nanda Gopal Hey Madhava',
    deity: 'Krishna',
    language: 'Sanskrit / Hindi',
    searchText: 'Nanda Gopal Hey Madhava Krishna',
  }),
  makeEntry({
    id: 'devi-bhavani-maa',
    title: 'Devi Bhavani Maa',
    deity: 'Devi',
    language: 'Sanskrit / Hindi',
    searchText: 'Devi Bhavani Maa Devi',
  }),
  makeEntry({
    id: 'deva-deva-mahadeva',
    title: 'Deva Deva Mahadeva',
    deity: 'Shiva',
    language: 'Sanskrit / Hindi',
    searchText: 'Deva Deva Mahadeva Shiva',
  }),
  makeEntry({
    id: 'devaki-nandana-gopala',
    title: 'Devaki Nandana Gopala',
    deity: 'Krishna',
    language: 'Sanskrit / Hindi',
    searchText: 'Devaki Nandana Gopala Krishna',
  }),
  makeEntry({
    id: 'subrahmanya-karthikeya',
    title: 'Subrahmanya Karthikeya',
    deity: 'Subrahmanya',
    language: 'Sanskrit / Hindi',
    searchText: 'Subrahmanya Karthikeya',
  }),
  makeEntry({
    id: 'vighneshwara-gananatha',
    title: 'Vighneshwara Gananatha',
    deity: 'Ganesha',
    language: 'Sanskrit / Hindi',
    searchText: 'Vighneshwara Gananatha Ganesha',
  }),
  makeEntry({
    id: 'rama-lakshmana-janaki',
    title: 'Rama Lakshmana Janaki',
    deity: 'Hanuman',
    language: 'Sanskrit / Hindi',
    searchText: 'Rama Lakshmana Janaki Hanuman Anjaneya',
  }),
  makeEntry({
    id: 'ai-no-kami-sama',
    title: 'Ai No Kami Sama',
    deity: 'Sai',
    language: 'Japanese',
    searchText: 'Ai No Kami Sama Sai',
  }),
  makeEntry({
    id: 'shiva-shambho-lyrics-only',
    title: 'Shiva Shambho',
    deity: 'Shiva',
    language: 'Sanskrit / Hindi',
    recordingCount: 0,
    metadataSource: 'community_contributed',
  }),
  makeEntry({
    id: 'shiva-shambho-instrumental',
    title: 'Shiva Shambho Instrumental Veena',
    deity: 'Shiva',
    language: 'Sanskrit / Hindi',
    recordingCount: 1,
    trackType: 'instrumental',
  }),
  makeEntry({
    id: 'shiva-shambho-vocal',
    title: 'Shiva Shambho',
    deity: 'Shiva',
    language: 'Sanskrit / Hindi',
    recordingCount: 2,
    hasDirectAudio: true,
    metadataSource: 'sairhythms_verified',
  }),
];

describe('Indic 9-script Unicode transliterator', () => {
  it('detects Indic script characters and fast-passes pure ASCII', () => {
    assert.equal(containsIndicScript('Sai Ram'), false);
    assert.equal(containsIndicScript('साई राम'), true);
    assert.equal(containsIndicScript('విఠల'), true);
    assert.equal(transliterateIndicScriptToRoman('Gauri Manohara'), 'Gauri Manohara');
  });

  it('transliterates Devanagari, Telugu, Tamil, Kannada, Malayalam, Gujarati, and Om to skeleton-compatible Roman', () => {
    assert.equal(indicPhoneticSkeleton(transliterateIndicScriptToRoman('गौरी')), 'gauri');
    assert.equal(indicPhoneticSkeleton(transliterateIndicScriptToRoman('कृष्ण')), 'krisn');
    assert.equal(indicPhoneticSkeleton(transliterateIndicScriptToRoman('शंकर')), 'sankar');
    assert.equal(indicPhoneticSkeleton(transliterateIndicScriptToRoman('विठ्ठल')), 'vital');
    assert.equal(indicPhoneticSkeleton(transliterateIndicScriptToRoman('విఠల')), 'vital');
    assert.equal(indicPhoneticSkeleton(transliterateIndicScriptToRoman('భజోరే')), 'bajore');
    assert.equal(indicPhoneticSkeleton(transliterateIndicScriptToRoman('சிவ')), 'siv');
    assert.equal(indicPhoneticSkeleton(transliterateIndicScriptToRoman('ಶಿವ')), 'siv');
    assert.equal(indicPhoneticSkeleton(transliterateIndicScriptToRoman('ശിവ')), 'siv');
    assert.equal(indicPhoneticSkeleton(transliterateIndicScriptToRoman('ગણેશ')), 'ganes');
    assert.equal(indicPhoneticSkeleton(transliterateIndicScriptToRoman('ॐ').trim()), 'om');

    const mixed = transliterateIndicScriptToRoman('साई ram');
    assert.deepEqual(
      mixed
        .trim()
        .split(/\s+/)
        .map((w) => indicPhoneticSkeleton(w)),
      ['sai', 'ram'],
    );
  });
});

describe('Unified Indic catalog search engine', () => {
  it('matches Roman Indic spelling variants identically across Gauri/Gowri, Paahi/Pahi, Vittala/Vitthala, Krushna, Meri, Aum, Dharma, Siva, Subramanya', () => {
    const gauriIds = searchBhajanIndexEntries(CORPUS, 'gauri').results.map((r) => r.entry.id).sort();
    const gowriIds = searchBhajanIndexEntries(CORPUS, 'gowri').results.map((r) => r.entry.id).sort();
    assert.deepEqual(gauriIds, ['gauri-manohara-hey-nataraja', 'gowri-ganesh-uma-ganesh']);
    assert.deepEqual(gowriIds, gauriIds);

    assert.equal(searchBhajanIndexEntries(CORPUS, 'pahi').results[0]?.entry.id, 'gauri-manohara-hey-nataraja');
    assert.equal(searchBhajanIndexEntries(CORPUS, 'paahi').results[0]?.entry.id, 'gauri-manohara-hey-nataraja');
    assert.equal(searchBhajanIndexEntries(CORPUS, 'pahi').results[0]?.matchedField, 'lyrics');

    assert.equal(searchBhajanIndexEntries(CORPUS, 'vittala').results[0]?.entry.id, 'panduranga-vitthala-hari-narayana');
    assert.equal(searchBhajanIndexEntries(CORPUS, 'vitthala').results[0]?.entry.id, 'panduranga-vitthala-hari-narayana');

    assert.equal(searchBhajanIndexEntries(CORPUS, 'krushna').results[0]?.entry.id, 'hey-krishna-madhusudana');
    assert.equal(searchBhajanIndexEntries(CORPUS, 'meri').results[0]?.entry.id, 'merey-sai-prabho');
    assert.equal(searchBhajanIndexEntries(CORPUS, 'merey').results[0]?.entry.id, 'merey-sai-prabho');
    assert.equal(searchBhajanIndexEntries(CORPUS, 'prabhu').results[0]?.entry.id, 'merey-sai-prabho');
    assert.equal(searchBhajanIndexEntries(CORPUS, 'aum').results[0]?.entry.id, 'om-sri-sai-ram');
    assert.equal(searchBhajanIndexEntries(CORPUS, 'darma').results[0]?.entry.id, 'sarva-dharma-priya-deva');
    assert.equal(searchBhajanIndexEntries(CORPUS, 'subramanya').results[0]?.entry.id, 'subrahmanya-karthikeya');

    const sivaHits = searchBhajanIndexEntries(CORPUS, 'siva').results.map((r) => r.entry.id);
    assert.ok(sivaHits.includes('shiva-shambho-vocal'));
    assert.ok(sivaHits.includes('shankara-shankara-sada-shiva'));
  });

  it('supports bidirectional compound gluing & splitting including Sanskrit schwa-loss compounds', () => {
    const bhajoreyIds = searchBhajanIndexEntries(CORPUS, 'bhajorey').results.map((r) => r.entry.id);
    const bhajoReyIds = searchBhajanIndexEntries(CORPUS, 'bhajo rey').results.map((r) => r.entry.id);
    assert.ok(bhajoreyIds.includes('rama-naama-tarakam-sada-bhajorey'));
    assert.ok(bhajoreyIds.includes('bhajo-rey-bhaiya-sai-govinda'));
    assert.ok(bhajoReyIds.includes('rama-naama-tarakam-sada-bhajorey'));
    assert.ok(bhajoReyIds.includes('bhajo-rey-bhaiya-sai-govinda'));

    // Multi-word compound inside a longer phrase
    const sadaBhajoRey = searchBhajanIndexEntries(CORPUS, 'sada bhajo rey').results.map((r) => r.entry.id);
    assert.equal(sadaBhajoRey[0], 'rama-naama-tarakam-sada-bhajorey');

    // Japore <-> Japo Rey in 2nd lyric line
    assert.equal(searchBhajanIndexEntries(CORPUS, 'japore').results[0]?.entry.id, 'rama-naama-tarakam-sada-bhajorey');
    assert.equal(searchBhajanIndexEntries(CORPUS, 'japore').results[0]?.matchedField, 'lyrics');
    assert.equal(searchBhajanIndexEntries(CORPUS, 'japo rey').results[0]?.entry.id, 'rama-naama-tarakam-sada-bhajorey');

    // Live prefix typing on compound ("bhajor" -> matches both Bhajorey and Bhajo Rey)
    const partialCompound = searchBhajanIndexEntries(CORPUS, 'bhajor').results.map((r) => r.entry.id);
    assert.ok(partialCompound.includes('rama-naama-tarakam-sada-bhajorey'));
    assert.ok(partialCompound.includes('bhajo-rey-bhaiya-sai-govinda'));

    // Sai Ram <-> Sairam
    assert.ok(searchBhajanIndexEntries(CORPUS, 'sairam').results.some((r) => r.entry.id === 'om-sri-sai-ram'));
    assert.ok(searchBhajanIndexEntries(CORPUS, 'sai ram').results.some((r) => r.entry.id === 'sairam-sairam-gaatey-chalo'));

    // Sanskrit schwa-loss compounds: mana mandir <-> manamandir, sarva dharma <-> sarvadharma, nanda gopal <-> nandagopal
    const mmSpaced = searchBhajanIndexEntries(CORPUS, 'mana mandir').results.map((r) => r.entry.id);
    const mmGlued = searchBhajanIndexEntries(CORPUS, 'manamandir').results.map((r) => r.entry.id);
    assert.ok(mmSpaced.includes('mana-mandir-mein-aao-sai') && mmSpaced.includes('manamandir-sai-nivas'));
    assert.ok(mmGlued.includes('mana-mandir-mein-aao-sai') && mmGlued.includes('manamandir-sai-nivas'));

    const sdSpaced = searchBhajanIndexEntries(CORPUS, 'sarva dharma').results.map((r) => r.entry.id);
    const sdGlued = searchBhajanIndexEntries(CORPUS, 'sarvadharma').results.map((r) => r.entry.id);
    assert.ok(sdSpaced.includes('sarva-dharma-priya-deva') && sdSpaced.includes('sarvadharma-swaroopa-sai'));
    assert.ok(sdGlued.includes('sarva-dharma-priya-deva') && sdGlued.includes('sarvadharma-swaroopa-sai'));

    const ngSpaced = searchBhajanIndexEntries(CORPUS, 'nanda gopal').results.map((r) => r.entry.id);
    const ngGlued = searchBhajanIndexEntries(CORPUS, 'nandagopal').results.map((r) => r.entry.id);
    assert.ok(ngSpaced.includes('nandagopal-nandagopal') && ngSpaced.includes('nanda-gopal-hey-madhava'));
    assert.ok(ngGlued.includes('nandagopal-nandagopal') && ngGlued.includes('nanda-gopal-hey-madhava'));
  });

  it('finds bhajans from native Indic Unicode script queries', () => {
    assert.ok(searchBhajanIndexEntries(CORPUS, 'साई राम').results.some((r) => r.entry.id === 'om-sri-sai-ram'));
    assert.ok(searchBhajanIndexEntries(CORPUS, 'गौरी').results.some((r) => r.entry.id === 'gowri-ganesh-uma-ganesh'));
    assert.ok(searchBhajanIndexEntries(CORPUS, 'कृष्ण').results.some((r) => r.entry.id === 'hey-krishna-madhusudana'));
    assert.equal(searchBhajanIndexEntries(CORPUS, 'విఠల').results[0]?.entry.id, 'panduranga-vitthala-hari-narayana');
    assert.ok(searchBhajanIndexEntries(CORPUS, 'భజోరే').results.some((r) => r.entry.id === 'rama-naama-tarakam-sada-bhajorey'));
    // Tamil voiceless consonant fallback via bounded fuzzy d=1 (கணேச -> kanes ~ ganes)
    assert.ok(searchBhajanIndexEntries(CORPUS, 'கணேச').results.some((r) => r.entry.id === 'gowri-ganesh-uma-ganesh'));
  });

  it('enforces ranking tiers, negative guards (shankara != sundara, hare != hari, deva != devi), intent prefixes, and quality tie-breakers', () => {
    // 1. "shankara" ranks title match #1, tags Raga Shankarabharanam as 'raga', and NEVER matches "Sundara"
    const shankara = searchBhajanIndexEntries(CORPUS, 'shankara');
    assert.equal(shankara.results[0]?.entry.id, 'shankara-shankara-sada-shiva');
    assert.equal(shankara.results[0]?.matchedField, 'title');
    const ragaHit = shankara.results.find((r) => r.entry.id === 'according-to-your-faith');
    assert.ok(ragaHit);
    assert.equal(ragaHit.matchedField, 'raga');
    assert.equal(formatSearchMatchBadge(ragaHit.matchedField), 'Matched Raga');
    assert.ok(!shankara.results.some((r) => r.entry.id === 'sundara-sundara-vinayaka'));

    // 2. "deva" matches Deva/Devaki, NOT Devi
    const devaIds = searchBhajanIndexEntries(CORPUS, 'deva').results.map((r) => r.entry.id);
    assert.equal(devaIds[0], 'deva-deva-mahadeva');
    assert.ok(devaIds.includes('devaki-nandana-gopala'));
    assert.ok(!devaIds.includes('devi-bhavani-maa'));

    // 3. "hare" NEVER fuzzy-matches "hari"-only entries
    const hareIds = searchBhajanIndexEntries(CORPUS, 'hare').results.map((r) => r.entry.id);
    assert.ok(hareIds.includes('harey-ram-japo-hari-naam'));
    assert.ok(!hareIds.includes('panduranga-vitthala-hari-narayana'));

    // 4. Field intent ("raga mohanam"), language ("japanese"), deity synonym ("anjaneya")
    const ragaMohanam = searchBhajanIndexEntries(CORPUS, 'raga mohanam');
    assert.ok(ragaMohanam.results.length >= 2);
    assert.ok(ragaMohanam.results.every((r) => r.matchedField === 'raga'));

    const japanese = searchBhajanIndexEntries(CORPUS, 'japanese');
    assert.equal(japanese.results[0]?.entry.id, 'ai-no-kami-sama');
    assert.equal(japanese.results[0]?.matchedField, 'language');
    assert.equal(formatSearchMatchBadge('language'), 'Matched Language');

    const anjaneya = searchBhajanIndexEntries(CORPUS, 'anjaneya');
    assert.equal(anjaneya.results[0]?.entry.id, 'rama-lakshmana-janaki');

    // 5. Playable vocal verified bhajan outranks lyrics-only & instrumental on identical title match
    const shivaShambho = searchBhajanIndexEntries(CORPUS, 'shiva shambho');
    assert.equal(shivaShambho.results[0]?.entry.id, 'shiva-shambho-vocal');

    // 6. Fuzzy typo recovery on longer words & v/b variation
    assert.equal(searchBhajanIndexEntries(CORPUS, 'pandurnga').results[0]?.entry.id, 'panduranga-vitthala-hari-narayana');
    assert.equal(searchBhajanIndexEntries(CORPUS, 'vigneshwra').results[0]?.entry.id, 'vighneshwara-gananatha');
    assert.equal(searchBhajanIndexEntries(CORPUS, 'brindavan').results[0]?.entry.id, 'hey-krishna-madhusudana');
  });

  it('builds a 3,418-entry index and executes queries well within interactive latency budgets', () => {
    const base = bundledIndex.entries as BhajanIndexEntry[];
    const scaled: BhajanIndexEntry[] = Array.from({ length: 3418 }, (_, i) => ({
      ...base[i % base.length],
      id: `${base[i % base.length].id}_${i}`,
    }));

    const tBuildStart = performance.now();
    const idx = createBhajanSearchIndex(scaled);
    const buildMs = performance.now() - tBuildStart;
    assert.ok(idx.vocab.length > 0);
    assert.ok(buildMs < 150, `Expected index build < 150ms, took ${buildMs.toFixed(1)}ms`);

    const queries = [
      'gauri',
      'gowri',
      'bhajorey',
      'bhajo rey',
      'krushna',
      'vitthala',
      'shankara',
      'raga mohanam',
      'साई राम',
      'pandurnga',
    ];
    const tQueryStart = performance.now();
    for (const q of queries) {
      searchBhajanIndexEntries(scaled, q, { limit: 9 });
    }
    const avgQueryMs = (performance.now() - tQueryStart) / queries.length;
    assert.ok(avgQueryMs < 5, `Expected avg query < 5ms, took ${avgQueryMs.toFixed(2)}ms`);
  });
});
