import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_VOICE_RECOGNITION_LANG,
  parseVoiceCommand,
  VOICE_RECOGNITION_LANG_OPTIONS,
} from '../src/voice-commands';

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
  assert.ok(VOICE_RECOGNITION_LANG_OPTIONS.some((l) => l.code === 'ja-JP'));
});
