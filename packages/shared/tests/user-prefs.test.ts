import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampLyricsFontSize,
  extractFirstName,
  formatDevotionalGreeting,
  formatLyricsSetLabel,
  getPreferredScriptFallbackNotice,
  getUserInitials,
  LYRICS_SCRIPT_OPTIONS,
  mapScriptLabelToKind,
  mergeFavoriteIds,
  mergeUserPreferencesOnSignIn,
  pickPreferredLyricsSetIndex,
  recordFavoriteDelta,
  sanitizeSyncedUserPreferences,
  scriptKindToFormChoice,
} from '../src/user-prefs';

test('recordFavoriteDelta & mergeFavoriteIds preserve unlikes across devices and merge guest likes once', () => {
  // Start with pending offline ops: liked 'c', unliked 'b'
  let ops = { add: [], remove: [] } as { add: string[]; remove: string[] };
  ops = recordFavoriteDelta(ops, 'c', true);
  ops = recordFavoriteDelta(ops, 'b', false);

  // Device A already removed 'd' remotely, while this device also unliked 'b' and liked 'c'
  // Plus signed-out guest had liked 'e' and 'a' (duplicate of remote 'a').
  const result = mergeFavoriteIds({
    remote: ['a', 'b'],
    pendingOps: ops,
    guestLocal: ['a', 'e'],
  });

  assert.deepEqual(result.merged, ['a', 'c', 'e']);
  assert.equal(result.hadGuestMerge, true);
  assert.equal(result.hadPendingOps, true);

  // Toggle back 'b' to liked cancels previous offline removal
  const reAdded = recordFavoriteDelta(ops, 'b', true);
  assert.equal(reAdded.remove.includes('b'), false);
  assert.equal(reAdded.add.includes('b'), true);
});

test('mergeUserPreferencesOnSignIn promotes guest prefs on new account and prefers cloud on returning account', () => {
  const firstSignIn = mergeUserPreferencesOnSignIn({
    remoteDocExists: false,
    remotePrefs: {},
    guestPrefs: {
      theme: 'evening-sanctuary',
      fontSize: 22,
      preferredScript: 'devanagari',
    },
  });
  assert.equal(firstSignIn.shouldPushInitial, true);
  assert.deepEqual(firstSignIn.resolved, {
    theme: 'evening-sanctuary',
    fontSize: 22,
    preferredScript: 'devanagari',
  });

  const returningSignIn = mergeUserPreferencesOnSignIn({
    remoteDocExists: true,
    remotePrefs: {
      theme: 'heritage-reverence',
      preferredScript: 'telugu',
      preferredPitchVoice: 'ladies',
      showMeaning: false,
    },
    guestPrefs: {
      theme: 'dawn-warmth',
      fontSize: 19,
      preferredScript: 'roman',
    },
  });
  assert.equal(returningSignIn.shouldPushInitial, false);
  assert.deepEqual(returningSignIn.resolved, {
    theme: 'heritage-reverence',
    preferredScript: 'telugu',
    preferredPitchVoice: 'ladies',
    showMeaning: false,
    fontSize: 19,
  });
});

test('greeting, initials, font clamping, and sanitizeSyncedUserPreferences behave predictably', () => {
  assert.equal(extractFirstName('Srinivas Pasumarthi', 's@example.com'), 'Srinivas');
  assert.equal(formatDevotionalGreeting('Srinivas Pasumarthi', null), 'Sairam, Srinivas!');
  assert.equal(formatDevotionalGreeting(null, 'rama.devotee@example.com'), 'Sairam, Rama!');
  assert.equal(formatDevotionalGreeting(null, null), 'Sairam !!');
  assert.equal(getUserInitials('Srinivas Pasumarthi', null), 'SP');
  assert.equal(getUserInitials(null, 'ananya@example.com'), 'A');

  assert.equal(clampLyricsFontSize(8), 14);
  assert.equal(clampLyricsFontSize(48), 30);
  assert.equal(clampLyricsFontSize(21.4), 21);

  assert.deepEqual(
    sanitizeSyncedUserPreferences({
      theme: 'not-a-theme',
      fontSize: 99,
      preferredScript: 'telugu',
      showMeaning: true,
      preferredPitchVoice: 'gents',
    }),
    {
      fontSize: 30,
      preferredScript: 'telugu',
      showMeaning: true,
      preferredPitchVoice: 'gents',
    },
  );
});

test('pickPreferredLyricsSetIndex selects matching scriptKind, label, or language and falls back to 0', () => {
  const sets = [
    { script: 'roman', language: 'Sanskrit / Hindi' },
    { script: 'devanagari', language: 'Hindi' },
    { script: 'telugu', language: 'Telugu' },
    { script: 'tamil', label: 'Tamil Script' },
    { script: 'gujarati', language: 'Gujarati' },
    { script: 'gurmukhi', language: 'Punjabi (Gurmukhi)' },
    { script: 'bengali', language: 'Bengali' },
    { script: 'assamese', language: 'Assamese' },
  ];

  assert.equal(pickPreferredLyricsSetIndex(sets, 'auto'), 0);
  assert.equal(pickPreferredLyricsSetIndex(sets, 'devanagari'), 1);
  assert.equal(pickPreferredLyricsSetIndex(sets, 'telugu'), 2);
  assert.equal(pickPreferredLyricsSetIndex(sets, 'tamil'), 3);
  assert.equal(pickPreferredLyricsSetIndex(sets, 'gujarati'), 4);
  assert.equal(pickPreferredLyricsSetIndex(sets, 'gurmukhi'), 5);
  assert.equal(pickPreferredLyricsSetIndex(sets, 'bengali'), 6);
  assert.equal(pickPreferredLyricsSetIndex(sets, 'assamese'), 7);
  assert.equal(pickPreferredLyricsSetIndex(sets, 'kannada'), 0);
  assert.equal(pickPreferredLyricsSetIndex([], 'telugu'), 0);

  assert.equal(LYRICS_SCRIPT_OPTIONS.length, 12);
  assert.deepEqual(
    LYRICS_SCRIPT_OPTIONS.map((o) => o.value),
    ['auto', 'roman', 'devanagari', 'telugu', 'tamil', 'kannada', 'malayalam', 'gujarati', 'gurmukhi', 'bengali', 'assamese', 'japanese'],
  );
  assert.equal(formatLyricsSetLabel({ script: 'telugu', language: 'Telugu' }, 'short'), 'తెలుగు');
  assert.equal(formatLyricsSetLabel({ script: 'assamese', language: 'Assamese' }, 'full'), 'অসমীয়া (Assamese)');
  assert.equal(formatLyricsSetLabel({ script: 'japanese', language: 'Japanese (日本語)' }, 'short'), '日本語');
  assert.equal(formatLyricsSetLabel({ script: 'roman', language: 'Japanese' }, 'short'), 'Romaji');
  assert.equal(formatLyricsSetLabel({ script: 'roman', language: 'Variation' }, 'short'), 'Roman (Alt)');
  assert.equal(formatLyricsSetLabel({ script: 'roman', language: 'Variation' }, 'full'), 'Roman · Alternate Wording');
  assert.equal(formatLyricsSetLabel({ script: 'roman', language: 'Sanskrit / Hindi' }, 'short'), 'Roman');
  assert.equal(formatLyricsSetLabel({ script: 'roman', language: 'Tamil' }, 'short'), 'Roman');
  assert.equal(formatLyricsSetLabel({ script: 'roman', language: 'Tamil' }, 'full'), 'Roman (Tamil)');
  assert.equal(formatLyricsSetLabel({ script: 'roman', language: 'Marathi' }, 'full'), 'Roman (Marathi)');
  assert.equal(formatLyricsSetLabel({ script: 'roman', language: 'Nepali' }, 'full'), 'Roman (Nepali)');
  assert.equal(formatLyricsSetLabel({ script: 'roman', language: 'Spanish' }, 'full'), 'Spanish');

  assert.equal(mapScriptLabelToKind('Sanskrit / Hindi (Roman)'), 'roman');
  assert.equal(mapScriptLabelToKind('Devanagari (Hindi / Sanskrit)'), 'devanagari');
  assert.equal(mapScriptLabelToKind('Devanagari (Hindi / Sanskrit / Marathi / Nepali)'), 'devanagari');
  assert.equal(mapScriptLabelToKind('Marathi'), 'devanagari');
  assert.equal(mapScriptLabelToKind('Nepali'), 'devanagari');
  assert.equal(mapScriptLabelToKind('Telugu'), 'telugu');
  assert.equal(mapScriptLabelToKind('Japanese (日本語)'), 'japanese');
  assert.equal(mapScriptLabelToKind('Spanish'), 'roman');
  assert.equal(scriptKindToFormChoice('devanagari'), 'Devanagari (Hindi / Sanskrit / Marathi / Nepali)');
  assert.equal(scriptKindToFormChoice('telugu'), 'Telugu');
  assert.equal(scriptKindToFormChoice('japanese'), 'Japanese (日本語)');

  assert.equal(
    getPreferredScriptFallbackNotice([{ script: 'roman', language: 'Original' }], 'telugu'),
    'Telugu script not yet added for this bhajan — showing Roman',
  );
  assert.equal(
    getPreferredScriptFallbackNotice(
      [{ script: 'roman', language: 'Original' }, { script: 'telugu', language: 'Telugu' }],
      'telugu',
    ),
    null,
  );
  assert.equal(
    getPreferredScriptFallbackNotice([{ script: 'roman', language: 'Original' }], 'auto'),
    null,
  );
  assert.equal(
    getPreferredScriptFallbackNotice([{ script: 'roman', language: 'Original' }], 'roman'),
    null,
  );

  // Real Japanese script must beat Romaji set whose language is "Japanese"
  const jpSets = [
    { script: 'roman', language: 'Japanese' },
    { script: 'japanese', language: 'Japanese (日本語)' },
  ];
  assert.equal(pickPreferredLyricsSetIndex(jpSets, 'japanese'), 1);
  assert.equal(pickPreferredLyricsSetIndex([{ script: 'roman', language: 'Japanese' }], 'japanese'), 0);
});
