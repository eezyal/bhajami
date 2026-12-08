import assert from 'node:assert/strict';
import test from 'node:test';
import type { BhajanIndexEntry } from '../src/types';
import {
  DEFAULT_VOICE_RECOGNITION_LANG,
  parseVoiceCommand,
  VOICE_RECOGNITION_LANG_OPTIONS,
} from '../src/voice-commands';
import { resolveBestVoiceTranscript, snapVoiceQueryToCatalog } from '../src/voice-lexicon';

function makeIndexEntry(partial: {
  id: string;
  title: string;
  deity?: string;
  ragaName?: string;
  tempo?: string;
  searchText?: string;
  romanLines?: string[];
}): BhajanIndexEntry {
  return {
    id: partial.id,
    slug: partial.id,
    title: partial.title,
    deity: partial.deity,
    ragaName: partial.ragaName,
    tempo: partial.tempo ?? 'Medium',
    searchText:
      partial.searchText ??
      `${partial.title} ${partial.deity ?? ''} ${partial.ragaName ?? ''}`.toLowerCase(),
    phoneticTokens: [],
    romanLines: partial.romanLines,
    lyricsMissing: false,
    matchStatus: 'matched',
    missingFields: [],
    recordingCount: 1,
    hasDirectAudio: true,
    metadataSource: 'seed',
  };
}

const SAMPLE_CATALOG: BhajanIndexEntry[] = [
  makeIndexEntry({
    id: 'shiva-shambho-hara',
    title: 'Shiva Shambho Hara Hara Shambho',
    deity: 'Shiva',
    ragaName: 'Charukesi',
    tempo: 'Fast',
  }),
  makeIndexEntry({
    id: 'nataraja-nataraja',
    title: 'Nataraja Nataraja Nartana Sundara Nataraja',
    deity: 'Shiva',
    ragaName: 'Revati',
  }),
  makeIndexEntry({
    id: 'manasa-bhajare-guru',
    title: 'Manasa Bhajare Guru Charanam',
    deity: 'Guru',
    ragaName: 'Kalyani',
  }),
  makeIndexEntry({
    id: 'sundara-vinayaka',
    title: 'Sundara Sundara Vinayaka',
    deity: 'Ganesha',
    ragaName: 'Hamsadhwani',
  }),
];

test('parseVoiceCommand parses playback transport and projector controls', () => {
  assert.deepEqual(parseVoiceCommand('pause'), { kind: 'playback', command: 'pause' });
  assert.deepEqual(parseVoiceCommand('Stop music please'), { kind: 'playback', command: 'pause' });
  assert.deepEqual(parseVoiceCommand('resume'), { kind: 'playback', command: 'resume' });
  assert.deepEqual(parseVoiceCommand('Play'), { kind: 'playback', command: 'resume' });
  assert.deepEqual(parseVoiceCommand('Hey bhaJamISai, next bhajan'), {
    kind: 'playback',
    command: 'next',
  });
  assert.deepEqual(parseVoiceCommand('previous song'), { kind: 'playback', command: 'previous' });
  assert.deepEqual(parseVoiceCommand('shuffle'), { kind: 'playback', command: 'shuffle' });

  assert.deepEqual(parseVoiceCommand('open projector'), {
    kind: 'projector_control',
    command: 'open',
  });
  assert.deepEqual(parseVoiceCommand('close projector'), {
    kind: 'projector_control',
    command: 'close',
  });
});

test('parseVoiceCommand parses script and meaning preferences', () => {
  assert.deepEqual(parseVoiceCommand('Switch to Telugu'), {
    kind: 'preference',
    preferredScript: 'telugu',
  });
  assert.deepEqual(parseVoiceCommand('Show Hindi lyrics'), {
    kind: 'preference',
    preferredScript: 'devanagari',
  });
  assert.deepEqual(parseVoiceCommand('Switch to Marathi'), {
    kind: 'preference',
    preferredScript: 'devanagari',
  });
  assert.deepEqual(parseVoiceCommand('Switch to Nepali'), {
    kind: 'preference',
    preferredScript: 'devanagari',
  });
  assert.deepEqual(parseVoiceCommand('Change script to Roman'), {
    kind: 'preference',
    preferredScript: 'roman',
  });
  assert.deepEqual(parseVoiceCommand('Hide meaning'), {
    kind: 'preference',
    showMeaning: false,
  });
  assert.deepEqual(parseVoiceCommand('Show meaning'), {
    kind: 'preference',
    showMeaning: true,
  });
});

test('parseVoiceCommand parses raga/deity/title play commands, playlists, projector search, and bare search', () => {
  assert.deepEqual(parseVoiceCommand('Play all Charukesi songs'), {
    kind: 'play_search',
    query: 'Charukesi',
    playAll: true,
  });

  assert.deepEqual(parseVoiceCommand('Can you please play fast Ganesha bhajans?'), {
    kind: 'play_search',
    query: 'fast Ganesha',
    playAll: true,
  });

  assert.deepEqual(parseVoiceCommand('Play Manasa Bhajare'), {
    kind: 'play_search',
    query: 'Manasa Bhajare',
    playAll: false,
  });

  assert.deepEqual(parseVoiceCommand('Play my Thursday Satsang playlist'), {
    kind: 'play_playlist',
    query: 'Thursday Satsang',
  });

  assert.deepEqual(parseVoiceCommand('Play my liked bhajans'), {
    kind: 'play_liked',
  });

  assert.deepEqual(parseVoiceCommand('Open projector for Sundara Vinayaka'), {
    kind: 'project_search',
    query: 'Sundara Vinayaka',
  });

  assert.deepEqual(parseVoiceCommand('Charukesi'), {
    kind: 'search',
    query: 'Charukesi',
  });

  assert.deepEqual(parseVoiceCommand('Search for Ganesha 6 beat'), {
    kind: 'search',
    query: 'Ganesha 6 beat',
  });

  assert.equal(parseVoiceCommand('   '), null);
});

test('VOICE_RECOGNITION_LANG_OPTIONS defaults to en-IN and includes Indian & Japanese locales', () => {
  assert.equal(DEFAULT_VOICE_RECOGNITION_LANG, 'en-IN');
  assert.ok(VOICE_RECOGNITION_LANG_OPTIONS.some((l) => l.code === 'en-IN'));
  assert.ok(VOICE_RECOGNITION_LANG_OPTIONS.some((l) => l.code === 'te-IN'));
  assert.ok(VOICE_RECOGNITION_LANG_OPTIONS.some((l) => l.code === 'hi-IN'));
  assert.ok(VOICE_RECOGNITION_LANG_OPTIONS.some((l) => l.code === 'mr-IN'));
  assert.ok(VOICE_RECOGNITION_LANG_OPTIONS.some((l) => l.code === 'ne-NP'));
  assert.ok(VOICE_RECOGNITION_LANG_OPTIONS.some((l) => l.code === 'ja-JP'));
});

test('parseVoiceCommand handles Indic-script commands and transliteration', () => {
  const hindiCmd = parseVoiceCommand('प्ले चारुकेशी भजन');
  assert.equal(hindiCmd?.kind, 'play_search');
  if (hindiCmd?.kind === 'play_search') {
    assert.equal(hindiCmd.playAll, true);
    assert.match(hindiCmd.query.toLowerCase(), /charukesh|chaarukesh/);
  }

  const teluguQuery = parseVoiceCommand('శివ శంభో');
  assert.deepEqual(teluguQuery, {
    kind: 'search',
    query: 'shiva shambho',
  });

  assert.deepEqual(parseVoiceCommand('चारुकेशी बजाओ'), {
    kind: 'play_search',
    query: 'chaarukeshii',
    playAll: false,
  });
});

test('snapVoiceQueryToCatalog fixes misheard Indic splits and phonetic variants without touching protected words', () => {
  const ragaSplit = snapVoiceQueryToCatalog('charu casey', SAMPLE_CATALOG);
  assert.equal(ragaSplit.snappedQuery, 'charukesi');
  assert.equal(ragaSplit.changed, true);

  const natarajaSplit = snapVoiceQueryToCatalog('not a raja', SAMPLE_CATALOG);
  assert.equal(natarajaSplit.snappedQuery, 'nataraja');

  const shamboo = snapVoiceQueryToCatalog('shiva shamboo', SAMPLE_CATALOG);
  assert.equal(shamboo.snappedQuery, 'shiva shambho');

  const charukeshi = snapVoiceQueryToCatalog('charukeshi', SAMPLE_CATALOG);
  assert.equal(charukeshi.snappedQuery, 'charukesi');

  const protectedCombo = snapVoiceQueryToCatalog('fast shiva', SAMPLE_CATALOG);
  assert.equal(protectedCombo.snappedQuery, 'fast shiva');
  assert.equal(protectedCombo.changed, false);
});

test('resolveBestVoiceTranscript picks a catalog-matching alternative over a garbled primary hypothesis', () => {
  const resolved = resolveBestVoiceTranscript(
    ['play cherry kathy', 'play all charukesi songs'],
    SAMPLE_CATALOG,
  );
  assert.ok(resolved);
  assert.equal(resolved.action.kind, 'play_search');
  if (resolved.action.kind === 'play_search') {
    assert.equal(resolved.action.query, 'charukesi');
    assert.equal(resolved.action.playAll, true);
  }
  assert.ok(resolved.matchCount >= 1);

  const hindiSnap = resolveBestVoiceTranscript(['प्ले चारुकेशी भजन'], SAMPLE_CATALOG);
  assert.ok(hindiSnap);
  assert.equal(hindiSnap.action.kind, 'play_search');
  if (hindiSnap.action.kind === 'play_search') {
    assert.equal(hindiSnap.action.query, 'charukesi');
  }
});
