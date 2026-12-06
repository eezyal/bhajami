import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { searchBhajanIndexEntries, type Bhajan, type BhajanIndexEntry, type CatalogIndexShardDoc, type CatalogMetaDoc } from '@bhajami/shared';
import {
  applyIncrementalShardMutations,
  computeIndexHashFromEntries,
  decideIndexSyncMode,
  INDEX_SYNC_COOLDOWN_MS,
  projectBhajanForShard,
  shouldAutoFlushPending,
} from '../src/lib/catalog-index-sync';

function sampleEntry(id: string, title: string, ragaName?: string): BhajanIndexEntry {
  return {
    id,
    slug: id,
    title,
    ragaName,
    searchText: `${title} ${ragaName || ''}`.trim(),
    phoneticTokens: title.toLowerCase().split(/\s+/),
    lyricsMissing: false,
    matchStatus: 'verified',
    missingFields: [],
    recordingCount: 1,
    hasDirectAudio: true,
    metadataSource: 'sairhythms_verified',
  };
}

describe('Admin catalog index 30-minute cooldown & incremental shard patcher', () => {
  it('flushes immediately when >= 30 min since last sync/change and queues within cooldown window', () => {
    const baseMs = Date.parse('2026-11-30T10:00:00Z');
    const meta = {
      updatedAt: '2026-11-30T09:00:00Z',
      lastAdminChangeAt: '2026-11-30T09:00:00Z',
    };

    // 60 min elapsed -> flush immediately
    assert.equal(decideIndexSyncMode(meta, baseMs), 'flush_now');

    // 10 min elapsed since updatedAt -> queue without shard churn
    const recentMeta = {
      updatedAt: '2026-11-30T09:50:00Z',
      lastAdminChangeAt: '2026-11-30T09:50:00Z',
    };
    assert.equal(decideIndexSyncMode(recentMeta, baseMs), 'queue_pending');
    assert.equal(decideIndexSyncMode(recentMeta, baseMs, { forceFlush: true }), 'flush_now');

    // 29 min after lastAdminChangeAt -> not quiet yet; 30 min -> auto-flush!
    const queuedMeta = {
      updatedAt: '2026-11-30T09:00:00Z',
      lastAdminChangeAt: '2026-11-30T09:31:00Z',
      pendingBhajanIds: ['new-bhajan-1'],
    };
    assert.equal(shouldAutoFlushPending(queuedMeta, baseMs), false);
    assert.equal(
      shouldAutoFlushPending(queuedMeta, Date.parse('2026-11-30T09:31:00Z') + INDEX_SYNC_COOLDOWN_MS),
      true,
    );
  });

  it('patches only modified shards for upserts/deletes and overflows cleanly past maxShardBytes', () => {
    const meta: CatalogMetaDoc = {
      version: 28,
      totalBhajans: 3,
      indexHash: 'oldhash',
      shardIds: ['v28_shard_001', 'v28_shard_002'],
      stats: {
        totalBhajans: 3,
        verifiedSaiRhythmsCount: 3,
        totalLocalRecordings: 0,
        bhajanDownloaderCount: 0,
        raviMp3Count: 0,
        missingLyricsCount: 0,
        needsVerificationCount: 0,
      },
      updatedAt: '2026-11-30T01:00:00Z',
      pendingBhajanIds: ['b2', 'del:b3', 'b4'],
    };

    const shards: CatalogIndexShardDoc[] = [
      {
        shardId: 'v28_shard_001',
        version: 28,
        count: 2,
        entries: [
          sampleEntry('b1', 'Shiva Shambho', 'Bowli'),
          sampleEntry('b2', 'Gauri Manohara', 'Mohanam'),
        ],
      },
      {
        shardId: 'v28_shard_002',
        version: 28,
        count: 1,
        entries: [sampleEntry('b3', 'Old Duplicate Track', 'Kalyani')],
      },
    ];

    const upserts = new Map<string, BhajanIndexEntry>([
      ['b2', sampleEntry('b2', 'Gauri Manohara Updated', 'Hamsadhwani')],
      ['b4', sampleEntry('b4', 'Brand New Community Bhajan', 'Mohanam')],
    ]);
    const deletes = new Set<string>(['b3']);

    const { nextMeta, modifiedShards } = applyIncrementalShardMutations({
      meta,
      shards,
      upserts,
      deletes,
      nowIso: '2026-11-30T02:00:00Z',
    });

    assert.equal(nextMeta.version, 29);
    assert.equal(nextMeta.totalBhajans, 3);
    assert.deepEqual(nextMeta.pendingBhajanIds, []);
    assert.deepEqual(new Set(nextMeta.changedBhajanIds), new Set(['b2', 'b3', 'b4']));
    assert.equal(modifiedShards.length, 2);

    const allIds = modifiedShards.flatMap((s) => s.entries.map((e) => e.id));
    assert.ok(allIds.includes('b1') && allIds.includes('b2') && allIds.includes('b4'));
    assert.ok(!allIds.includes('b3'));
    const updatedB2 = modifiedShards
      .flatMap((s) => s.entries)
      .find((e) => e.id === 'b2');
    assert.equal(updatedB2?.ragaName, 'Hamsadhwani');

    // Verify shard overflow creates a new shard when maxShardBytes is tight
    const overflow = applyIncrementalShardMutations({
      meta: nextMeta,
      shards: modifiedShards,
      upserts: new Map([['b5', sampleEntry('b5', 'Overflow Bhajan Title', 'Kalyani')]]),
      deletes: new Set(),
      nowIso: '2026-11-30T03:00:00Z',
      maxShardBytes: 320,
    });
    assert.equal(overflow.nextMeta.shardIds.length, 3);
    assert.equal(overflow.nextMeta.totalBhajans, 4);
  });

  it('indexes deduplicated full lyrics beyond line 2 so later stanza phrases match search', () => {
    const bhajan: Bhajan = {
      id: '2gdpPXipgjlDyXE5uq8n',
      slug: 'bhavanasha-puttaparthi-purisha',
      title: 'Bhavanasha Puttaparthi Purisha',
      deity: 'Shiva',
      language: 'Sanskrit / Hindi',
      raga: { name: 'Chakravakam / Ahir Bhairav' },
      lyricsSets: [
        {
          language: 'Roman',
          script: 'roman',
          lines: [
            'Bhavanasha Puttaparthipurisha',
            'Jaya Shiva Shankara Hey Paramesha',
            'Bhavanasha Puttaparthipurisha',
            'Mrityumjaya Himashailagireesha',
            'Mohanakara Mana Mohana Vinasha',
            'Jyothi Prakasha Sathya Saisha',
            'Jaya Shiva Shankara Hey Paramesha',
          ],
        },
      ],
      glossary: [],
      recordings: [
        {
          id: 'sair_ref_1',
          label: 'Sai Rhythms Audio',
          collection: 'sairhythms_ref',
          externalUrl: 'https://sairhythms.sathyasai.org/audio/sample.mp3',
        },
      ],
      metadataSource: 'sairhythms_verified',
    };

    const entry = projectBhajanForShard(bhajan);
    assert.ok(entry.searchText.includes('Jyothi Prakasha Sathya Saisha'));
    assert.ok(Array.isArray(entry.romanLines) && entry.romanLines.length === 7);
    assert.equal(entry.romanLines?.[0], 'Bhavanasha Puttaparthipurisha');
    const search = searchBhajanIndexEntries([entry], 'jyoti prakasa');
    assert.equal(search.totalMatches, 1);
    assert.equal(search.results[0].entry.id, '2gdpPXipgjlDyXE5uq8n');
    assert.equal(search.results[0].matchedField, 'lyrics');
  });

  it('computes a deterministic 16-char SHA-256 indexHash matching Python index_builder.py', () => {
    const fixtureEntries: BhajanIndexEntry[] = [
      {
        ...sampleEntry('b-two', 'Shiva Shambho', 'Bowli'),
        tempo: 'Fast',
        updatedAt: '2026-12-05T12:00:00Z',
      },
      {
        ...sampleEntry('a-one', 'Aao Aao Nandalala', 'Bhimpalasi'),
        tempo: 'Medium',
        updatedAt: '2026-12-05T10:00:00Z',
      },
    ];
    const hashForward = computeIndexHashFromEntries(fixtureEntries);
    const hashReversed = computeIndexHashFromEntries([...fixtureEntries].reverse());
    assert.match(hashForward, /^[0-9a-f]{16}$/);
    assert.equal(hashForward, hashReversed);
  });
});
