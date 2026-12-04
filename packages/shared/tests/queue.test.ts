import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { BhajanIndexEntry } from '../src/types';
import {
  advancePlaybackQueue,
  appendToUserQueue,
  findBhajanIndexEntryByParam,
  getUpcomingPrefetchEntries,
  insertPlayNext,
  mergeRecentlyPlayedIds,
  normalizeRecentlyPlayedIds,
  pinEntryAtQueueFront,
  recordRecentlyPlayed,
  removeFromUserQueue,
  resolveRecentlyPlayedEntries,
} from '../src/queue';

function makeEntry(id: string, title = id): BhajanIndexEntry {
  return {
    id,
    slug: id,
    title,
    searchText: title.toLowerCase(),
    phoneticTokens: [],
    lyricsMissing: false,
    matchStatus: 'verified',
    missingFields: [],
    recordingCount: 1,
    metadataSource: 'sairhythms_verified',
  };
}

describe('Shared queue, prefetch, and recently-played helpers', () => {
  const b1 = makeEntry('b1', 'Sai Ram');
  const b2 = makeEntry('b2', 'Ganesha');
  const b3 = makeEntry('b3', 'Subrahmanyam');
  const q1 = makeEntry('q1', 'Queued One');
  const q2 = makeEntry('q2', 'Queued Two');

  it('deduplicates Play Next, Add to Queue, and Remove', () => {
    let uq = appendToUserQueue([], q1);
    uq = appendToUserQueue(uq, q2);
    assert.deepEqual(
      uq.map((e) => e.id),
      ['q1', 'q2'],
    );

    // Moving q2 to Play Next deduplicates and places it first
    uq = insertPlayNext(uq, q2);
    assert.deepEqual(
      uq.map((e) => e.id),
      ['q2', 'q1'],
    );

    // Re-appending q2 moves it to the end without duplication
    uq = appendToUserQueue(uq, q2);
    assert.deepEqual(
      uq.map((e) => e.id),
      ['q1', 'q2'],
    );

    uq = removeFromUserQueue(uq, 'q1');
    assert.deepEqual(
      uq.map((e) => e.id),
      ['q2'],
    );
  });

  it('advances forward through userQueue and resumes baseQueue seamlessly, and returns on Prev', () => {
    const baseQueue = [b1, b2, b3];

    // Starting at b1 (index 0) with [q1, q2] queued: Next plays q1 while keeping baseIndex=0
    const s1 = advancePlaybackQueue({
      baseQueue,
      baseIndex: 0,
      userQueue: [q1, q2],
      activeUserEntry: null,
      direction: 1,
    });
    assert.equal(s1.activeUserEntry?.id, 'q1');
    assert.deepEqual(
      s1.userQueue.map((e) => e.id),
      ['q2'],
    );
    assert.equal(s1.baseIndex, 0);

    // Next plays q2
    const s2 = advancePlaybackQueue({
      baseQueue,
      baseIndex: s1.baseIndex,
      userQueue: s1.userQueue,
      activeUserEntry: s1.activeUserEntry,
      direction: 1,
    });
    assert.equal(s2.activeUserEntry?.id, 'q2');
    assert.equal(s2.userQueue.length, 0);
    assert.equal(s2.baseIndex, 0);

    // Next resumes baseQueue at index 1 (b2)
    const s3 = advancePlaybackQueue({
      baseQueue,
      baseIndex: s2.baseIndex,
      userQueue: s2.userQueue,
      activeUserEntry: s2.activeUserEntry,
      direction: 1,
    });
    assert.equal(s3.activeUserEntry, null);
    assert.equal(s3.baseIndex, 1);

    // Prev from user-queued track returns to baseQueue[baseIndex] (b1)
    const backFromUser = advancePlaybackQueue({
      baseQueue,
      baseIndex: 0,
      userQueue: [q2],
      activeUserEntry: q1,
      direction: -1,
    });
    assert.equal(backFromUser.activeUserEntry, null);
    assert.equal(backFromUser.baseIndex, 0);

    // Prev from baseQueue[0] wraps cleanly to baseQueue[2]
    const wrapBack = advancePlaybackQueue({
      baseQueue,
      baseIndex: 0,
      userQueue: [],
      activeUserEntry: null,
      direction: -1,
    });
    assert.equal(wrapBack.baseIndex, 2);
  });

  it('picks upcoming prefetch entries prioritizing userQueue then wrapped baseQueue', () => {
    const baseQueue = [b1, b2, b3];
    assert.deepEqual(
      getUpcomingPrefetchEntries({
        baseQueue,
        baseIndex: 2,
        userQueue: [q1],
        activeEntryId: 'b3',
        count: 2,
      }).map((e) => e.id),
      ['q1', 'b1'],
    );

    assert.deepEqual(
      getUpcomingPrefetchEntries({
        baseQueue,
        baseIndex: 1,
        userQueue: [],
        activeEntryId: 'b2',
        count: 2,
      }).map((e) => e.id),
      ['b3', 'b1'],
    );
  });

  it('maintains bounded deduplicated recently-played history and resolves entries', () => {
    let recent = recordRecentlyPlayed([], 'b1', 3);
    recent = recordRecentlyPlayed(recent, 'b2', 3);
    recent = recordRecentlyPlayed(recent, 'b3', 3);
    recent = recordRecentlyPlayed(recent, 'b1', 3);
    recent = recordRecentlyPlayed(recent, 'missing', 3);
    assert.deepEqual(recent, ['missing', 'b1', 'b3']);

    const resolved = resolveRecentlyPlayedEntries(recent, [b1, b2, b3], 6);
    assert.deepEqual(
      resolved.map((e) => e.id),
      ['b1', 'b3'],
    );
  });

  it('normalizes and merges cross-device recentlyPlayed history safely', () => {
    assert.deepEqual(
      normalizeRecentlyPlayedIds([' b1 ', 'b2', 'b1', '', 'b3'], 2),
      ['b1', 'b2'],
    );

    // Cloud wins on refresh when local is clean
    assert.deepEqual(
      mergeRecentlyPlayedIds({
        remote: ['b3', 'b2'],
        local: ['b1'],
        hasRemoteField: true,
        localDirty: false,
      }),
      ['b3', 'b2'],
    );

    // Explicit clear on another device propagates when local is clean
    assert.deepEqual(
      mergeRecentlyPlayedIds({
        remote: [],
        local: ['b1'],
        hasRemoteField: true,
        localDirty: false,
      }),
      [],
    );

    // Local dirty edits stay newest-first before remote until pushed
    assert.deepEqual(
      mergeRecentlyPlayedIds({
        remote: ['b2', 'b3'],
        local: ['b1', 'b2'],
        hasRemoteField: true,
        localDirty: true,
      }),
      ['b1', 'b2', 'b3'],
    );

    // Legacy user docs without recentlyPlayed keep existing local history
    assert.deepEqual(
      mergeRecentlyPlayedIds({
        remote: [],
        local: ['b1'],
        hasRemoteField: false,
        localDirty: false,
      }),
      ['b1'],
    );
  });

  it('resolves shared deep-link params via id, slug, slugAliases, and case-insensitive fallback', () => {
    const englishTrack: BhajanIndexEntry = {
      ...makeEntry('take-me-away-won-t-you-carry-me', 'Take Me Away Wont You Carry Me'),
      language: 'English',
      slug: 'take-me-away-won-t-you-carry-me',
      slugAliases: ['take-me-away-wont-you-carry-me'],
    };
    const entries = [b1, englishTrack, b2];

    assert.equal(findBhajanIndexEntryByParam(entries, 'take-me-away-won-t-you-carry-me')?.id, englishTrack.id);
    assert.equal(findBhajanIndexEntryByParam(entries, '  take-me-away-wont-you-carry-me  ')?.id, englishTrack.id);
    assert.equal(findBhajanIndexEntryByParam(entries, 'TAKE-ME-AWAY-WON-T-YOU-CARRY-ME')?.id, englishTrack.id);
    assert.equal(findBhajanIndexEntryByParam(entries, 'missing-bhajan'), null);
    assert.equal(findBhajanIndexEntryByParam(entries, '   '), null);
  });

  it('pins a shared bhajan at queue index 0 across language filters without duplicates', () => {
    const englishTrack: BhajanIndexEntry = {
      ...makeEntry('take-me-away-won-t-you-carry-me', 'Take Me Away'),
      language: 'English',
    };

    // Language-filtered Sanskrit/Hindi radio queue excludes the English track: pinning adds it at index 0
    const hindiQueue = [b1, b2, b3];
    const pinnedNew = pinEntryAtQueueFront(hindiQueue, englishTrack);
    assert.deepEqual(
      pinnedNew.map((e) => e.id),
      ['take-me-away-won-t-you-carry-me', 'b1', 'b2', 'b3'],
    );

    // If already present later in the shuffled queue, pinning moves it to index 0 cleanly without duplicating
    const shuffledWithTarget = [b1, englishTrack, b2, b3];
    const pinnedMoved = pinEntryAtQueueFront(shuffledWithTarget, englishTrack);
    assert.deepEqual(
      pinnedMoved.map((e) => e.id),
      ['take-me-away-won-t-you-carry-me', 'b1', 'b2', 'b3'],
    );
  });
});
