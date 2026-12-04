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
  extractBeatFamilyKeys,
  extractRagaFamilyKeys,
  formatSearchMatchBadge,
  normalizeCanonicalTempo,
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
    tempo: overrides.tempo,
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
    beat: '7 Beat / Rupak / Misrachapu',
    searchText: 'Shankara Shankara Sada Shiva Shiva Hamsadhwani Shankara Shankara Sada Shiva',
    hasDirectAudio: true,
  }),
  makeEntry({
    id: 'sundara-sundara-vinayaka',
    title: 'Sundara Sundara Vinayaka',
    deity: 'Ganesha',
    language: 'Sanskrit / Hindi',
    ragaName: 'Bowli',
    beat: '8 Beat / Keherwa / Adi',
    searchText: 'Sundara Sundara Vinayaka Ganesha Bowli Sundara Sundara Vinayaka',
  }),
  makeEntry({
    id: 'gowri-ganesh-uma-ganesh',
    title: 'Gowri Ganesh Uma Ganesh',
    deity: 'Ganesha',
    language: 'Sanskrit / Hindi',
    ragaName: 'Mohanam',
    beat: '6 Beat / Dadra',
    searchText: 'Gowri Ganesh Uma Ganesh Ganesha Mohanam Gowri Ganesh Uma Ganesh',
    hasDirectAudio: true,
  }),
  makeEntry({
    id: 'gauri-manohara-hey-nataraja',
    title: 'Gauri Manohara Hey Nataraja',
    deity: 'Shiva',
    language: 'Sanskrit / Hindi',
    ragaName: 'Mohanam',
    beat: '8 Beat / Keherwa / Adi',
    searchText: 'Gauri Manohara Hey Nataraja Shiva Mohanam Paahi Mahesha',
  }),
  makeEntry({
    id: 'rama-naama-tarakam-sada-bhajorey',
    title: 'Rama Naama Tarakam Sada Bhajorey',
    deity: 'Rama',
    language: 'Sanskrit / Hindi',
    ragaName: 'Yaman Kalyan',
    beat: '6 Beat',
    searchText:
      'Rama Naama Tarakam Sada Bhajorey Rama Yaman Kalyan Rama Naama Tarakam Sada Bhajorey Sada Japo Rey',
  }),
  makeEntry({
    id: 'bhajo-rey-bhaiya-sai-govinda',
    title: 'Bhajo Rey Bhaiya Sai Govinda',
    deity: 'Sai',
    language: 'Sanskrit / Hindi',
    beat: '8 Beat',
    searchText: 'Bhajo Rey Bhaiya Sai Govinda Sai Bhajo Rey Bhaiya',
  }),
  makeEntry({
    id: 'panduranga-vitthala-hari-narayana',
    title: 'Panduranga Vitthala Hari Narayana',
    deity: 'Krishna',
    language: 'Sanskrit / Hindi',
    ragaName: 'Mohanam',
    beat: 'Keherva',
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
  makeEntry({
    id: 'shiva-mohanam-bhajan',
    title: 'Bhola Bhandari Baba',
    deity: 'Shiva',
    language: 'Sanskrit / Hindi',
    ragaName: 'Major (Mohanam / Bhoop)',
    beat: '8 Beat',
    searchText: 'Bhola Bhandari Baba Shiva Major (Mohanam / Bhoop)',
    hasDirectAudio: true,
  }),
  makeEntry({
    id: 'in-times-like-this',
    title: 'In Times Like This',
    deity: 'Sai',
    language: 'English',
    ragaName: 'Mohanam / Bhoop',
    beat: '6 Beat / Dadra',
    searchText: 'In Times Like This Sai Mohanam / Bhoop',
  }),
  makeEntry({
    id: 'hari-bhajan-bina',
    title: 'Hari Bhajan Bina Sukh Shanti Nahin',
    deity: 'Krishna',
    language: 'Sanskrit / Hindi',
    ragaName: 'Kalyani / Yaman',
    beat: '10 Beat / Jhap Taal',
    searchText: 'Hari Bhajan Bina Sukh Shanti Nahin Krishna Kalyani / Yaman',
  }),
  makeEntry({
    id: 'adi-narayana-sai-narayana',
    title: 'Adi Narayana Sai Narayana',
    deity: 'Narayana',
    language: 'Sanskrit / Hindi',
    beat: '6 Beat / Dadra',
    searchText: 'Adi Narayana Sai Narayana',
  }),
  makeEntry({
    id: 'man-mandir-mey-sai-ram',
    title: 'Man Mandir Mey Sai Ram',
    deity: 'Sai',
    language: 'Sanskrit / Hindi',
    ragaName: 'Gavati',
    beat: '7 Beat',
    searchText: 'Man Mandir Mey Sai Ram Sai Gavati Megha Shyam Radhey Shyam',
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
    assert.equal(
      searchBhajanIndexEntries(CORPUS, 'Man Mandir Mein Sai Ram').results[0]?.entry.id,
      'man-mandir-mey-sai-ram',
    );
    assert.equal(
      searchBhajanIndexEntries(CORPUS, 'Man Mandir May Sai Ram').results[0]?.entry.id,
      'man-mandir-mey-sai-ram',
    );
    assert.equal(
      searchBhajanIndexEntries(CORPUS, 'Man Mandir Mei Sai Ram').results[0]?.entry.id,
      'man-mandir-mey-sai-ram',
    );
    assert.equal(
      searchBhajanIndexEntries(CORPUS, 'Man Mandir Mey Sai Ram').results[0]?.entry.id,
      'man-mandir-mey-sai-ram',
    );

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

  it('normalizes composite raga wrappers and populates Same-Raga suggestions without repeating main hits', () => {
    assert.deepEqual(extractRagaFamilyKeys('Major (Mohanam / Bhoop)'), ['mohanam', 'bup']);
    assert.deepEqual(extractRagaFamilyKeys('Mohanam / Bhoop'), ['mohanam', 'bup']);
    assert.deepEqual(extractRagaFamilyKeys('~ Shankarabharanam / Bilawal'), ['sankarabaranam', 'bilaval']);
    assert.deepEqual(extractRagaFamilyKeys('Traditional'), []);

    // Specific bhajan search ("Gauri Manohara") -> main hit is Mohanam; Same-Raga box suggests OTHER Mohanam bhajans
    const res = searchBhajanIndexEntries(CORPUS, 'Gauri Manohara');
    assert.equal(res.results[0]?.entry.id, 'gauri-manohara-hey-nataraja');
    assert.ok(res.ragaProximityResults.length >= 2);
    const mainIds = new Set(res.results.map((r) => r.entry.id));
    assert.ok(res.ragaProximityResults.every((r) => !mainIds.has(r.entry.id)));
    assert.ok(
      res.ragaProximityResults.some((r) => r.entry.id === 'shiva-mohanam-bhajan'),
      'Major (Mohanam / Bhoop) should match Mohanam raga family',
    );
    assert.ok(res.ragaContextLabel?.includes('Same Raga'));

    // Pure Raga / pure Deity / pure Language browse suppresses the Same-Raga box
    assert.equal(searchBhajanIndexEntries(CORPUS, 'raga mohanam').ragaProximityResults.length, 0);
    assert.equal(searchBhajanIndexEntries(CORPUS, 'japanese').ragaProximityResults.length, 0);
    assert.equal(searchBhajanIndexEntries(CORPUS, 'Shiva bhajans').ragaProximityResults.length, 0);
  });

  it('handles natural multi-facet queries ("Shiva Bhajans in Mohanam", "keherwa beat bhajans in bhoop") without breaking titles and suppresses Same-Raga', () => {
    assert.deepEqual(extractBeatFamilyKeys('8 Beat / Keherwa / Adi'), ['8_beat']);
    assert.deepEqual(extractBeatFamilyKeys('8 Beat'), ['8_beat']);
    assert.deepEqual(extractBeatFamilyKeys('Keherva'), ['8_beat']);
    assert.deepEqual(extractBeatFamilyKeys('6 Beat / Dadra'), ['6_beat']);
    assert.deepEqual(extractBeatFamilyKeys('6 Beat'), ['6_beat']);
    assert.deepEqual(extractBeatFamilyKeys('7 Beat / Rupak / Misrachapu'), ['7_beat']);
    assert.deepEqual(extractBeatFamilyKeys('7 Beat'), ['7_beat']);
    assert.deepEqual(extractBeatFamilyKeys('10 Beat / Jhap Taal'), ['10_beat']);

    const shivaMohanam = searchBhajanIndexEntries(CORPUS, 'Shiva Bhajans in Mohanam');
    assert.ok(shivaMohanam.totalMatches >= 2);
    const hitIds = shivaMohanam.results.map((r) => r.entry.id);
    assert.ok(hitIds.includes('gauri-manohara-hey-nataraja'));
    assert.ok(hitIds.includes('shiva-mohanam-bhajan'));
    assert.ok(!hitIds.includes('gowri-ganesh-uma-ganesh'), 'Ganesha bhajan must not be in main Shiva results');
    // Generic facet search MUST suppress Same-Raga results
    assert.equal(shivaMohanam.ragaProximityResults.length, 0);
    assert.equal(shivaMohanam.allRagaProximityEntries.length, 0);
    assert.equal(shivaMohanam.totalRagaMatches, 0);
    assert.equal(shivaMohanam.ragaContextLabel, null);

    // Beat + Raga multi-facet search ("keherwa beat bhajans in bhoop")
    const keherwaBhoop = searchBhajanIndexEntries(CORPUS, 'keherwa beat bhajans in bhoop');
    const kbIds = keherwaBhoop.results.map((r) => r.entry.id);
    assert.ok(kbIds.includes('shiva-mohanam-bhajan'));
    assert.ok(!kbIds.includes('in-times-like-this'), '6-beat Bhoop entry must not match keherwa');
    assert.equal(keherwaBhoop.ragaProximityResults.length, 0);
    assert.equal(keherwaBhoop.allRagaProximityEntries.length, 0);
    assert.equal(keherwaBhoop.ragaContextLabel, null);

    // Deity + Beat + Raga ("Shiva 8 beat bhajans in Mohanam")
    const shiva8Mohanam = searchBhajanIndexEntries(CORPUS, 'Shiva 8 beat bhajans in Mohanam');
    const s8mIds = shiva8Mohanam.results.map((r) => r.entry.id);
    assert.ok(s8mIds.includes('gauri-manohara-hey-nataraja'));
    assert.ok(s8mIds.includes('shiva-mohanam-bhajan'));
    assert.ok(!s8mIds.includes('gowri-ganesh-uma-ganesh'));
    assert.equal(shiva8Mohanam.ragaProximityResults.length, 0);

    // Beat / Tala facet variants
    const dadraBhajans = searchBhajanIndexEntries(CORPUS, 'dadra bhajans');
    assert.ok(dadraBhajans.results.some((r) => r.entry.id === 'gowri-ganesh-uma-ganesh'));
    assert.ok(dadraBhajans.results.some((r) => r.entry.id === 'rama-naama-tarakam-sada-bhajorey'));
    assert.equal(dadraBhajans.ragaProximityResults.length, 0);

    const sixBeatSongs = searchBhajanIndexEntries(CORPUS, '6 beat songs');
    assert.ok(sixBeatSongs.results.some((r) => r.entry.id === 'gowri-ganesh-uma-ganesh'));
    assert.ok(sixBeatSongs.results.some((r) => r.entry.id === 'rama-naama-tarakam-sada-bhajorey'));
    assert.equal(sixBeatSongs.ragaProximityResults.length, 0);

    const rupakBhajans = searchBhajanIndexEntries(CORPUS, 'rupak tala bhajans');
    assert.ok(rupakBhajans.results.some((r) => r.entry.id === 'shankara-shankara-sada-shiva'));
    assert.ok(rupakBhajans.results.some((r) => r.entry.id === 'man-mandir-mey-sai-ram'));
    assert.equal(rupakBhajans.ragaProximityResults.length, 0);

    const jhapBhajans = searchBhajanIndexEntries(CORPUS, 'jhap taal bhajans');
    assert.equal(jhapBhajans.results[0]?.entry.id, 'hari-bhajan-bina');
    assert.equal(jhapBhajans.ragaProximityResults.length, 0);

    const adiTala = searchBhajanIndexEntries(CORPUS, 'adi tala bhajans');
    assert.ok(adiTala.results.some((r) => r.entry.id === 'panduranga-vitthala-hari-narayana'));
    assert.equal(adiTala.ragaProximityResults.length, 0);

    const keherwaBhoopShort = searchBhajanIndexEntries(CORPUS, 'keherwa in bhoop');
    assert.ok(keherwaBhoopShort.results.some((r) => r.entry.id === 'shiva-mohanam-bhajan'));
    assert.equal(keherwaBhoopShort.ragaProximityResults.length, 0);

    const bhajansInDadra = searchBhajanIndexEntries(CORPUS, 'bhajans in dadra');
    assert.ok(bhajansInDadra.results.some((r) => r.entry.id === 'gowri-ganesh-uma-ganesh'));
    assert.equal(bhajansInDadra.ragaProximityResults.length, 0);

    // Beat intent prefixes & bare distinctive beat tokens
    const beatRupak = searchBhajanIndexEntries(CORPUS, 'beat: rupak');
    assert.ok(beatRupak.results.some((r) => r.entry.id === 'shankara-shankara-sada-shiva'));
    assert.equal(beatRupak.results[0]?.matchedField, 'beat');
    assert.equal(formatSearchMatchBadge('beat'), 'Matched Beat / Tala');
    assert.equal(beatRupak.ragaProximityResults.length, 0);

    const talaDadra = searchBhajanIndexEntries(CORPUS, 'tala dadra');
    assert.ok(talaDadra.results.some((r) => r.entry.id === 'gowri-ganesh-uma-ganesh'));
    assert.equal(talaDadra.ragaProximityResults.length, 0);

    const bareDadra = searchBhajanIndexEntries(CORPUS, 'dadra');
    assert.ok(bareDadra.results.some((r) => r.entry.id === 'gowri-ganesh-uma-ganesh'));
    assert.equal(bareDadra.ragaProximityResults.length, 0);

    const bareKeherwa = searchBhajanIndexEntries(CORPUS, 'keherwa');
    assert.ok(bareKeherwa.results.some((r) => r.entry.id === 'shiva-mohanam-bhajan'));
    assert.equal(bareKeherwa.ragaProximityResults.length, 0);

    const sarvaDharma = searchBhajanIndexEntries(CORPUS, 'Sarva Dharma bhajans');
    assert.ok(sarvaDharma.results.some((r) => r.entry.id === 'sarva-dharma-priya-deva'));
    assert.equal(sarvaDharma.ragaProximityResults.length, 0);

    const saiJapanese = searchBhajanIndexEntries(CORPUS, 'Sai bhajans in Japanese');
    assert.equal(saiJapanese.results[0]?.entry.id, 'ai-no-kami-sama');
    assert.equal(saiJapanese.ragaProximityResults.length, 0);

    // Non-colliding title guards: "Adi Narayana", "In Times Like This", "Hari Bhajan Bina"
    const adiTitle = searchBhajanIndexEntries(CORPUS, 'Adi Narayana');
    assert.deepEqual(
      adiTitle.results.map((r) => r.entry.id),
      ['adi-narayana-sai-narayana'],
    );
    assert.equal(searchBhajanIndexEntries(CORPUS, 'In Times Like This').results[0]?.entry.id, 'in-times-like-this');
    assert.equal(searchBhajanIndexEntries(CORPUS, 'Hari Bhajan Bina').results[0]?.entry.id, 'hari-bhajan-bina');

    // Full match & full Same-Raga arrays expose ALL hits beyond display limits for playlist conversion
    const saiLimited = searchBhajanIndexEntries(CORPUS, 'sai', { limit: 2 });
    assert.equal(saiLimited.results.length, 2);
    assert.ok(saiLimited.totalMatches > 2);
    assert.equal(saiLimited.allMatchedEntries.length, saiLimited.totalMatches);

    const ragaLimited = searchBhajanIndexEntries(CORPUS, 'Gauri Manohara', { limit: 9, ragaLimit: 1 });
    assert.equal(ragaLimited.ragaProximityResults.length, 1);
    assert.ok(ragaLimited.totalRagaMatches >= 2);
    assert.equal(ragaLimited.allRagaProximityEntries.length, ragaLimited.totalRagaMatches);
    const mainSet = new Set(ragaLimited.allMatchedEntries.map((e) => e.id));
    assert.ok(ragaLimited.allRagaProximityEntries.every((e) => !mainSet.has(e.id)));
  });

  it('returns helpful Close-Enough fallback on 0 main hits without noisy stopword dumps', () => {
    // 5-word half-remembered line with 2 matching words in title -> 0 main hits, close-enough finds it
    const closeMulti = searchBhajanIndexEntries(CORPUS, 'gauri manohara xyzfoo barbaz qux');
    assert.equal(closeMulti.totalMatches, 0);
    assert.ok(closeMulti.closeEnoughResults.length >= 1);
    assert.equal(closeMulti.closeEnoughResults[0]?.entry.id, 'gauri-manohara-hey-nataraja');
    assert.ok(closeMulti.closeEnoughResults[0]?.closeReason.startsWith('Matched:'));

    // Combined facet query with 0 intersection ("Hanuman bhajans in Hamsadhwani") -> close-enough shows Hanuman & Hamsadhwani
    const closeFacet = searchBhajanIndexEntries(CORPUS, 'Hanuman bhajans in Hamsadhwani');
    assert.equal(closeFacet.totalMatches, 0);
    assert.ok(closeFacet.closeEnoughResults.some((c) => c.entry.id === 'rama-lakshmana-janaki'));
    assert.ok(closeFacet.closeEnoughResults.some((c) => c.entry.id === 'shankara-shankara-sada-shiva'));

    // Interior substring near-miss ("taraja" inside "Nataraja")
    const closeSub = searchBhajanIndexEntries(CORPUS, 'taraja');
    assert.equal(closeSub.totalMatches, 0);
    assert.ok(closeSub.closeEnoughResults.some((c) => c.entry.id === 'gauri-manohara-hey-nataraja'));

    // Pure stopword + gibberish must NOT dump generic Sai bhajans
    const noisy = searchBhajanIndexEntries(CORPUS, 'sai zzzzqqqq');
    assert.equal(noisy.totalMatches, 0);
    assert.equal(noisy.closeEnoughResults.length, 0);

    // Pure gibberish returns empty close-enough too
    const none = searchBhajanIndexEntries(CORPUS, 'zzzznonexistent');
    assert.equal(none.totalMatches, 0);
    assert.equal(none.closeEnoughResults.length, 0);
  });

  it('supports boolean conjunctions (and/or), bidirectional raga equivalence, and 6-level canonical tempo search', () => {
    assert.equal(normalizeCanonicalTempo('Slow'), 'Slow');
    assert.equal(normalizeCanonicalTempo('MS'), 'Medium Slow');
    assert.equal(normalizeCanonicalTempo('Medium, Slow'), 'Medium Slow');
    assert.equal(normalizeCanonicalTempo('Medium'), 'Medium');
    assert.equal(normalizeCanonicalTempo('MF'), 'Medium Fast');
    assert.equal(normalizeCanonicalTempo('Fast'), 'Fast');
    assert.equal(normalizeCanonicalTempo('VF'), 'Very Fast');
    assert.equal(normalizeCanonicalTempo('Third Speed'), 'Very Fast');
    assert.deepEqual(extractRagaFamilyKeys('Major and Minor (Bhairavi)'), ['bairavi']);

    const BOOL_CORPUS: BhajanIndexEntry[] = [
      makeEntry({
        id: 'devi-mohanam-paired',
        title: 'Amba Parameshwari',
        deity: 'Devi',
        language: 'Sanskrit',
        ragaName: 'Mohanam / Bhoop',
        beat: '8 Beat / Keherwa / Adi',
        tempo: 'Slow',
      }),
      makeEntry({
        id: 'devi-mohanam-only',
        title: 'Jagat Janani Jaganmata',
        deity: 'Devi',
        language: 'Hindi',
        ragaName: 'Mohanam',
        beat: '6 Beat / Dadra',
        tempo: 'Medium Slow',
      }),
      makeEntry({
        id: 'devi-bhoop-only',
        title: 'Durga Lakshmi Saraswati',
        deity: 'Devi',
        language: 'Sanskrit',
        ragaName: 'Bhoop',
        beat: '8 Beat / Keherwa',
        tempo: 'Medium',
      }),
      makeEntry({
        id: 'krishna-mohanam',
        title: 'Gopala Radha Lola',
        deity: 'Krishna',
        language: 'Hindi',
        ragaName: 'Mohanam',
        beat: '8 Beat / Keherwa',
        tempo: 'Medium Fast',
      }),
      makeEntry({
        id: 'krishna-yaman',
        title: 'Nandalala Navaneeta Chora',
        deity: 'Krishna',
        language: 'Sanskrit',
        ragaName: 'Kalyani / Yaman',
        beat: '7 Beat / Rupak',
        tempo: 'Fast',
      }),
      makeEntry({
        id: 'japanese-seven-beat',
        title: 'Ai No Uta Sai',
        deity: 'Sarva Dharma',
        language: 'Japanese',
        ragaName: 'Traditional',
        beat: '7 Beat / Rupak',
        tempo: 'Third Speed',
      }),
      makeEntry({
        id: 'misra-kafi-tilang',
        title: 'Vittala Panduranga',
        deity: 'Panduranga',
        language: 'Marathi',
        ragaName: 'Misra Kafi / Tilang',
        beat: '8 Beat / Keherwa',
        tempo: 'Medium',
      }),
      makeEntry({
        id: 'tilang-only',
        title: 'Muralidhara Madhava',
        deity: 'Krishna',
        language: 'Hindi',
        ragaName: 'Tilang',
        beat: '6 Beat / Dadra',
        tempo: 'Fast',
      }),
      makeEntry({
        id: 'kafi-only',
        title: 'Shiva Shambo Hara',
        deity: 'Shiva',
        language: 'Sanskrit',
        ragaName: 'Kafi',
        beat: '8 Beat / Keherwa',
        tempo: 'Slow',
      }),
    ];

    // 1. "japanese and 7 beat" matches identically to "japanese 7 beat"
    const japAnd = searchBhajanIndexEntries(BOOL_CORPUS, 'japanese and 7 beat');
    const japSpace = searchBhajanIndexEntries(BOOL_CORPUS, 'japanese 7 beat');
    assert.deepEqual(
      japAnd.results.map((r) => r.entry.id),
      ['japanese-seven-beat'],
    );
    assert.deepEqual(
      japAnd.results.map((r) => r.entry.id),
      japSpace.results.map((r) => r.entry.id),
    );
    assert.equal(japAnd.ragaProximityResults.length, 0);

    // 2. "devi and mohanam" == "devi mohanam/bhoop" == "devi mohanam" == "devi bhoop" (bidirectional raga equivalence)
    const expectedDeviMohanamIds = ['devi-bhoop-only', 'devi-mohanam-only', 'devi-mohanam-paired'];
    for (const q of [
      'devi and mohanam',
      'devi mohanam/bhoop',
      'devi mohanam',
      'devi bhoop',
    ]) {
      const res = searchBhajanIndexEntries(BOOL_CORPUS, q);
      assert.deepEqual(
        res.results.map((r) => r.entry.id).sort(),
        expectedDeviMohanamIds,
        `Expected bidirectional Mohanam/Bhoop match for "${q}"`,
      );
      assert.equal(res.ragaProximityResults.length, 0, `Same-Raga suppressed for "${q}"`);
    }

    // "raga bhoop" also expands bidirectionally to Mohanam-only entries
    const ragaBhoop = searchBhajanIndexEntries(BOOL_CORPUS, 'raga bhoop');
    assert.ok(ragaBhoop.results.some((r) => r.entry.id === 'devi-mohanam-only'));
    assert.ok(ragaBhoop.results.some((r) => r.entry.id === 'krishna-mohanam'));

    // Misra Kafi / Tilang does NOT link Kafi <-> Tilang
    const misraCheck = searchBhajanIndexEntries(BOOL_CORPUS, 'raga kafi');
    assert.ok(misraCheck.results.some((r) => r.entry.id === 'kafi-only'));
    assert.ok(misraCheck.results.some((r) => r.entry.id === 'misra-kafi-tilang'));
    assert.ok(!misraCheck.results.some((r) => r.entry.id === 'tilang-only'));

    // 3. Boolean OR expressions & AND-of-ORs compositions
    const deviOrKrishna = searchBhajanIndexEntries(BOOL_CORPUS, 'devi or krishna');
    const dorIds = deviOrKrishna.results.map((r) => r.entry.id);
    assert.ok(dorIds.includes('devi-mohanam-paired'));
    assert.ok(dorIds.includes('krishna-yaman'));
    assert.ok(!dorIds.includes('kafi-only'));

    const deviOrKrishnaInMohanam = searchBhajanIndexEntries(
      BOOL_CORPUS,
      'devi or krishna in mohanam',
    );
    assert.deepEqual(
      deviOrKrishnaInMohanam.results.map((r) => r.entry.id).sort(),
      ['devi-bhoop-only', 'devi-mohanam-only', 'devi-mohanam-paired', 'krishna-mohanam'],
    );

    // 4. Canonical Tempo search (including Slow, Medium Slow, Medium Fast, Third Speed -> Very Fast)
    const slowDevi = searchBhajanIndexEntries(BOOL_CORPUS, 'slow and devi');
    assert.deepEqual(
      slowDevi.results.map((r) => r.entry.id),
      ['devi-mohanam-paired'],
    );

    const slowOrMedDevi = searchBhajanIndexEntries(BOOL_CORPUS, 'slow or medium devi');
    assert.deepEqual(
      slowOrMedDevi.results.map((r) => r.entry.id).sort(),
      ['devi-bhoop-only', 'devi-mohanam-paired'],
    );

    const medSlow = searchBhajanIndexEntries(BOOL_CORPUS, 'medium slow bhajans');
    assert.deepEqual(
      medSlow.results.map((r) => r.entry.id),
      ['devi-mohanam-only'],
    );

    const veryFast = searchBhajanIndexEntries(BOOL_CORPUS, 'very fast bhajans');
    assert.deepEqual(
      veryFast.results.map((r) => r.entry.id),
      ['japanese-seven-beat'],
    );

    const tempoIntent = searchBhajanIndexEntries(BOOL_CORPUS, 'tempo: medium fast');
    assert.deepEqual(
      tempoIntent.results.map((r) => r.entry.id),
      ['krishna-mohanam'],
    );
    assert.equal(formatSearchMatchBadge('tempo'), 'Matched Speed / Cadence');
  });

  it('demotes scattered cross-line lyrics hits while matching middle-of-lyrics phrases in both space and pipe searchText', () => {
    const LEGACY_MURUGA = makeEntry({
      id: 'jaya-jaya-muruga-legacy',
      title: 'Jaya Jaya Muruga',
      deity: 'Subrahmanya',
      ragaName: 'Vasanthi / Prateeksha',
      searchText:
        'Jaya Jaya Muruga Subrahmanya Vasanthi / Prateeksha Jaya Jaya Muruga Kanda Kumara Hara Hara Shambho Gowri Tanaya Ganapathi Anuja Karthikeya Palaya Palaya Shanmukha Vela',
    });

    const PIPE_MURUGA = makeEntry({
      id: 'jaya-jaya-muruga-pipe',
      title: 'Jaya Jaya Muruga',
      deity: 'Subrahmanya',
      ragaName: 'Vasanthi / Prateeksha',
      searchText:
        'Jaya Jaya Muruga Subrahmanya Vasanthi / Prateeksha | Jaya Jaya Muruga Kanda Kumara | Hara Hara Shambho Gowri Tanaya | Ganapathi Anuja Karthikeya | Palaya Palaya Shanmukha Vela',
    });

    for (const entry of [LEGACY_MURUGA, PIPE_MURUGA]) {
      const scattered = searchBhajanIndexEntries([entry], 'ganapathi gowri kumara');
      assert.equal(scattered.totalMatches, 0);
      assert.equal(scattered.results.length, 0);
      assert.equal(scattered.ragaProximityResults.length, 0);
      assert.equal(scattered.closeEnoughResults.length, 1);
      assert.equal(scattered.closeEnoughResults[0].entry.id, entry.id);
      assert.equal(
        scattered.closeEnoughResults[0].closeReason,
        'Words appear separately in lyrics',
      );

      // Adjacent words inside line 2 still match cleanly in Lyrics
      const adjacent = searchBhajanIndexEntries([entry], 'gowri tanaya');
      assert.equal(adjacent.totalMatches, 1);
      assert.equal(adjacent.results[0].matchedField, 'lyrics');
    }

    // Pipe line break blocks false cross-line adjacency ("Gowri | Ganapathi")
    const crossLine = searchBhajanIndexEntries([PIPE_MURUGA], 'gowri ganapathi');
    assert.equal(crossLine.totalMatches, 0);

    // True middle-of-lyrics phrase hits & slight 1-word variant match normally
    const MIDDLE_PHRASE = makeEntry({
      id: 'mid-ganapati-gauri-kumara',
      title: 'Gajanana Lambodara Sai',
      deity: 'Ganesha',
      searchText:
        'Gajanana Lambodara Sai Ganesha | Gajanana Lambodara Hey Heramba | Vighna Vinashaka Sai Ganesha | Ganapati Gauri Kumara Pahimam',
    });
    const MIDDLE_VARIANT = makeEntry({
      id: 'mid-ganapathi-sri-gowri-kumara',
      title: 'Parvathi Tanaya Sai Ganesha',
      deity: 'Ganesha',
      searchText:
        'Parvathi Tanaya Sai Ganesha | Mangala Dayaka Gananatha | Ganapathi Sri Gowri Kumara | Sharanam Sharanam Sai Ganesha',
    });

    const midHits = searchBhajanIndexEntries(
      [LEGACY_MURUGA, MIDDLE_PHRASE, MIDDLE_VARIANT],
      'ganapathi gowri kumara',
    );
    assert.deepEqual(
      midHits.results.map((r) => r.entry.id),
      ['mid-ganapati-gauri-kumara', 'mid-ganapathi-sri-gowri-kumara'],
    );
    assert.equal(midHits.results[0].matchedField, 'lyrics');
    assert.equal(midHits.results[1].matchedField, 'lyrics');
  });
});
