import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  fetchCloudBhajanDetail,
  fetchCloudCatalogIndex,
  fetchCloudDevaPack,
  fromFirestoreFields,
  parseFirestoreBhajan,
} from '../src/lib/cloud-catalog';
import {
  capBhajanRecordLru,
  evictCachedBhajanDetails,
  getCachedBhajanDetail,
  loadCachedCatalogIndex,
  MOBILE_BHAJAN_CACHE_MAX,
  saveCachedBhajanDetail,
  saveCachedCatalogIndex,
  setMobileFileSystemAdapterForTest,
  type MobileFileSystemAdapter,
} from '../src/lib/mobile-storage';
import {
  computeMobileLivePollDelayMs,
  fetchMobileLiveSessionPoll,
} from '../src/lib/live-session-poll';
import {
  buildYouTubeWatchUrl,
  cleanYouTubeDisplayTitle,
  filterBhajanIndexEntries,
  PRODUCTION_API_BASE_URL,
  resolveDefaultApiBase,
  resolveMiniDockLayout,
  resolvePlaybackAction,
} from '../src/lib/search-and-playback';
import { parseMobileDeepLink } from '../src/lib/deep-links';
import { SPLASH_STATUS_STEPS, SPLASH_WORDMARK_SEQUENCE } from '../src/lib/splash-sequence';
import {
  createSingleActiveAudioController,
  type ManagedAudioPlaybackStatus,
  type ManagedAudioSound,
} from '../src/lib/audio-controller';
import {
  canonicalizePhrase,
  pickStreamRecording,
  type Bhajan,
  type BhajanIndexEntry,
} from '@bhajami/shared';

test('cleanYouTubeDisplayTitle & parseFirestoreBhajan handle legacy YouTube and nullable fields safely', () => {
  assert.equal(
    cleanYouTubeDisplayTitle('160 - Shankara Shankara Sada Shiva | Radio Sai Bhajans'),
    'Shankara Shankara Sada Shiva',
  );
  assert.equal(
    cleanYouTubeDisplayTitle('Kurai Ondrum Illai | Devotional Song | Mystik Vibes'),
    'Kurai Ondrum Illai',
  );

  const plain = fromFirestoreFields({
    title: { stringValue: '01 - Hari Bhajan Bina Sukh Shanti Nahin | Sri Sathya Sai Bhajans' },
    youtubeId: { stringValue: 'RpOGZGsbEK0' },
    lyrics: { stringValue: 'Hari Bhajan Bina Sukh Shanti Nahin\nHari Nam Bina Anand Nahin' },
    source: { stringValue: 'youtube' },
    deity: { nullValue: null },
    raga: { nullValue: null },
    relatedLanguageVersions: {
      arrayValue: {
        values: [
          {
            mapValue: {
              fields: {
                bhajanId: { stringValue: 'ocean-blissful-joy' },
                title: { stringValue: 'Ocean Of Blissful Joy' },
                language: { stringValue: 'English' },
              },
            },
          },
        ],
      },
    },
  });

  const parsed = parseFirestoreBhajan('6qAybTuzrHsgVcQxgZso', plain);
  assert.equal(parsed.id, '6qAybTuzrHsgVcQxgZso');
  assert.equal(parsed.title, 'Hari Bhajan Bina Sukh Shanti Nahin');
  assert.equal(parsed.deity, null);
  assert.equal(parsed.raga, null);
  assert.equal(parsed.gentsPitch, null);
  assert.equal(parsed.lyricsSets.length, 1);
  assert.equal(parsed.lyricsSets[0].lines.length, 2);
  assert.equal(parsed.recordings.length, 1);
  assert.equal(parsed.recordings[0].youtubeVideoId, 'RpOGZGsbEK0');
  assert.equal(parsed.metadataSource, 'youtube_sss_bhajans');
  assert.deepEqual(parsed.relatedLanguageVersions, [
    {
      bhajanId: 'ocean-blissful-joy',
      title: 'Ocean Of Blissful Joy',
      language: 'English',
    },
  ]);
});

test('fetchCloudCatalogIndex loads parallel Firestore shards and falls back cleanly on error', async () => {
  const mockFetch = (async (input: string | URL) => {
    const url = String(input);
    if (url.endsWith('/catalogMeta/latest')) {
      return new Response(
        JSON.stringify({
          fields: {
            version: { integerValue: '4' },
            totalBhajans: { integerValue: '1' },
            indexHash: { stringValue: 'abc' },
            shardIds: { arrayValue: { values: [{ stringValue: 'v4_shard_001' }] } },
            updatedAt: { stringValue: '2026-11-25T16:00:00Z' },
            stats: {
              mapValue: {
                fields: {
                  totalBhajans: { integerValue: '1' },
                  verifiedSaiRhythmsCount: { integerValue: '1' },
                  totalLocalRecordings: { integerValue: '0' },
                  bhajanDownloaderCount: { integerValue: '0' },
                  raviMp3Count: { integerValue: '0' },
                },
              },
            },
          },
        }),
        { status: 200 },
      );
    }
    if (url.endsWith('/catalogIndexShards/v4_shard_001')) {
      return new Response(
        JSON.stringify({
          fields: {
            shardId: { stringValue: 'v4_shard_001' },
            version: { integerValue: '4' },
            count: { integerValue: '1' },
            entries: {
              arrayValue: {
                values: [
                  {
                    mapValue: {
                      fields: {
                        id: { stringValue: 'panduranga-vitthala' },
                        slug: { stringValue: 'panduranga-vitthala' },
                        title: { stringValue: 'Panduranga Vitthala' },
                        searchText: { stringValue: 'Panduranga Vitthala Krishna' },
                        phoneticTokens: {
                          arrayValue: {
                            values: [
                              { stringValue: 'panduranga' },
                              { stringValue: 'vitthala' },
                            ],
                          },
                        },
                        lyricsMissing: { booleanValue: false },
                        matchStatus: { stringValue: 'verified' },
                        missingFields: { arrayValue: { values: [] } },
                        recordingCount: { integerValue: '1' },
                        metadataSource: { stringValue: 'sairhythms_verified' },
                      },
                    },
                  },
                ],
              },
            },
          },
        }),
        { status: 200 },
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const cloud = await fetchCloudCatalogIndex({ fetchImpl: mockFetch });
  assert.equal(cloud.source, 'cloud');
  assert.equal(cloud.payload.version, 4);
  assert.equal(cloud.payload.entries.length, 1);
  assert.equal(cloud.payload.entries[0].id, 'panduranga-vitthala');

  const offline = await fetchCloudCatalogIndex({
    fetchImpl: (async () => {
      throw new Error('offline');
    }) as typeof fetch,
  });
  assert.equal(offline.source, 'bundled');
  assert.ok(offline.payload.entries.length > 0);
});

test('fetchCloudBhajanDetail supports slugAliases fallback query on direct 404', async () => {
  const mockFetch = (async (input: string | URL) => {
    const url = String(input);
    if (url.includes('/bhajans/old-alias')) {
      return new Response('{}', { status: 404 });
    }
    if (url.endsWith(':runQuery')) {
      return new Response(
        JSON.stringify([
          {
            document: {
              name: 'projects/saibhajanverse/databases/(default)/documents/bhajans/canonical-id',
              fields: {
                title: { stringValue: 'Sundara Vinayaka' },
                lyricsSets: { arrayValue: { values: [] } },
                glossary: { arrayValue: { values: [] } },
                recordings: { arrayValue: { values: [] } },
              },
            },
          },
        ]),
        { status: 200 },
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const doc = await fetchCloudBhajanDetail('old-alias', { fetchImpl: mockFetch });
  assert.equal(doc?.id, 'canonical-id');
  assert.equal(doc?.title, 'Sundara Vinayaka');
});

test('filterBhajanIndexEntries supports phonetic Sanskrit search and resolvePlaybackAction handles YouTube chapters + local MP3', () => {
  const sampleEntries: BhajanIndexEntry[] = [
    {
      id: 'panduranga-vitthala',
      slug: 'panduranga-vitthala',
      title: 'Panduranga Vitthala',
      deity: 'Krishna',
      ragaName: 'Mohanam',
      searchText: 'Panduranga Vitthala Krishna Mohanam',
      phoneticTokens: canonicalizePhrase('Panduranga Vitthala').split(' '),
      lyricsMissing: false,
      matchStatus: 'verified',
      missingFields: [],
      recordingCount: 1,
      metadataSource: 'sairhythms_verified',
    },
    {
      id: 'yt_shiva',
      slug: 'yt-shiva',
      title: 'Shiva Shambho',
      deity: 'Shiva',
      searchText: 'Shiva Shambho',
      phoneticTokens: ['shiva', 'shambho'],
      lyricsMissing: true,
      matchStatus: 'unmatched',
      missingFields: ['lyrics'],
      recordingCount: 1,
      metadataSource: 'youtube_sss_bhajans',
    },
    {
      id: 'gowri-bhajorey',
      slug: 'gowri-bhajorey',
      title: 'Gowri Ganesh Sada Bhajorey',
      deity: 'Ganesha',
      language: 'Sanskrit / Hindi',
      searchText: 'Gowri Ganesh Sada Bhajorey Ganesha',
      phoneticTokens: ['gowri', 'ganesh', 'sada', 'bhajorey'],
      lyricsMissing: false,
      matchStatus: 'verified',
      missingFields: [],
      recordingCount: 1,
      metadataSource: 'sairhythms_verified',
    },
  ];

  const phoneticHits = filterBhajanIndexEntries(sampleEntries, { query: 'Vittala' });
  assert.deepEqual(
    phoneticHits.map((e) => e.id),
    ['panduranga-vitthala'],
  );

  assert.deepEqual(
    filterBhajanIndexEntries(sampleEntries, { query: 'Gauri' }).map((e) => e.id),
    ['gowri-bhajorey'],
  );
  assert.deepEqual(
    filterBhajanIndexEntries(sampleEntries, { query: 'bhajo rey' }).map((e) => e.id),
    ['gowri-bhajorey'],
  );
  assert.deepEqual(
    filterBhajanIndexEntries(sampleEntries, { query: 'गौरी' }).map((e) => e.id),
    ['gowri-bhajorey'],
  );

  const verifiedOnly = filterBhajanIndexEntries(sampleEntries, { onlyVerified: true });
  assert.deepEqual(
    verifiedOnly.map((e) => e.id),
    ['panduranga-vitthala', 'gowri-bhajorey'],
  );

  assert.equal(buildYouTubeWatchUrl('nwTjUoNC54M', 45), 'https://www.youtube.com/watch?v=nwTjUoNC54M&t=45s');

  const ytAction = resolvePlaybackAction(
    {
      id: 'yt_nwTjUoNC54M_t45',
      label: 'Mandir Live (0:45–4:30)',
      collection: 'youtube_volume_chapter',
      youtubeVideoId: 'nwTjUoNC54M',
      startSec: 45,
      endSec: 270,
      embeddable: true,
    },
    'http://localhost:3000',
  );
  assert.equal(ytAction.kind, 'youtube');
  if (ytAction.kind === 'youtube') {
    assert.equal(ytAction.url, 'https://www.youtube.com/watch?v=nwTjUoNC54M&t=45s');
    assert.equal(ytAction.chapterLabel, '0:45–4:30');
  }

  const audioAction = resolvePlaybackAction(
    {
      id: 'mp3_1',
      label: 'Archive MP3',
      collection: 'ravi_mp3',
      localPath: '/tmp/song.mp3',
    },
    'http://localhost:3000/',
  );
  assert.deepEqual(audioAction, {
    kind: 'audio',
    uri: 'http://localhost:3000/api/local-audio?id=mp3_1',
  });
});

test('resolveDefaultApiBase selects env override, Web LAN host, Expo Go bundle host, or simulator default', () => {
  assert.equal(
    resolveDefaultApiBase({
      envBaseUrl: 'http://192.168.1.50:4000/',
      webHostname: '192.168.86.29',
      bundleScriptUrl: 'http://192.168.86.29:8081/node_modules/expo/AppEntry.bundle',
      platformOs: 'ios',
    }),
    'http://192.168.1.50:4000',
  );
  assert.equal(
    resolveDefaultApiBase({ webHostname: '192.168.86.29', platformOs: 'web' }),
    'http://192.168.86.29:3000',
  );
  assert.equal(
    resolveDefaultApiBase({
      bundleScriptUrl: 'http://192.168.86.29:8081/node_modules/expo/AppEntry.bundle?platform=ios',
      platformOs: 'ios',
    }),
    'http://192.168.86.29:3000',
  );
  assert.equal(resolveDefaultApiBase({ platformOs: 'android' }), 'http://10.0.2.2:3000');
  assert.equal(resolveDefaultApiBase({ platformOs: 'ios' }), 'http://localhost:3000');
});

test('parseFirestoreBhajan preserves defaultRecordingId and pickStreamRecording prioritizes default version', () => {
  const plain = fromFirestoreFields({
    title: { stringValue: 'Janani Krupa Karo Ambe' },
    defaultRecordingId: { stringValue: 'yt_mQr8isPmdAc' },
    recordings: {
      arrayValue: {
        values: [
          {
            mapValue: {
              fields: {
                id: { stringValue: 'yt_mQr8isPmdAc' },
                label: { stringValue: 'Prasanthi Mandir Live' },
                collection: { stringValue: 'youtube_prasanthi_mandir_live' },
                youtubeVideoId: { stringValue: 'mQr8isPmdAc' },
                isDefault: { booleanValue: true },
              },
            },
          },
          {
            mapValue: {
              fields: {
                id: { stringValue: 'sair_ref_1' },
                label: { stringValue: 'Sai Rhythms Reference Audio' },
                collection: { stringValue: 'sairhythms_ref' },
                externalUrl: { stringValue: 'https://example.com/ref.mp3' },
              },
            },
          },
        ],
      },
    },
    lyricsSets: { arrayValue: { values: [] } },
    glossary: { arrayValue: { values: [] } },
  });

  const parsed = parseFirestoreBhajan('janani-krupa-karo-ambe', plain);
  assert.equal(parsed.defaultRecordingId, 'yt_mQr8isPmdAc');
  assert.equal(parsed.recordings[0]?.isDefault, true);

  const picked = pickStreamRecording(parsed, 'audio', null);
  assert.equal(picked.defaultRecordingId, 'yt_mQr8isPmdAc');
  assert.equal(picked.recording?.id, 'yt_mQr8isPmdAc');
  assert.equal(picked.hasAudioOption, true);
  assert.equal(picked.hasVideoOption, true);
});

test('BhajamiSplashOverlay exports multilingual BhaJamI wordmark sequence covering Sanskrit, English, Indian, and World scripts', () => {
  const overlaySrc = fs.readFileSync(
    path.resolve(process.cwd(), 'apps/mobile/src/components/BhajamiSplashOverlay.tsx'),
    'utf-8',
  );
  assert.match(overlaySrc, /SPLASH_WORDMARK_SEQUENCE/);
  assert.ok(SPLASH_WORDMARK_SEQUENCE.length >= 90);
  assert.ok(SPLASH_WORDMARK_SEQUENCE.some((e) => e.text === 'भजामि'));
  assert.ok(SPLASH_WORDMARK_SEQUENCE.some((e) => e.kind === 'english' && e.text === 'BhaJamI'));
  assert.ok(SPLASH_WORDMARK_SEQUENCE.some((e) => e.scriptLabel === 'Telugu' && e.text === 'భజామి'));
  assert.ok(SPLASH_WORDMARK_SEQUENCE.some((e) => e.scriptLabel === 'Japanese' && e.text === 'バジャミ'));
  assert.equal(SPLASH_STATUS_STEPS.length, 4);
});

test('resolveMiniDockLayout adapts minimized audio & YouTube video cleanly across all 6 form factors', () => {
  // 1. Ultra-compact / split screen (320x568): Audio gets 2-row slim bar; active YT stacks vertically
  const ultraAudio = resolveMiniDockLayout({
    width: 320,
    height: 568,
    isYouTube: false,
    ytExpanded: false,
    showMiniLyrics: true,
  });
  assert.equal(ultraAudio.formFactor, 'ultra_compact');
  assert.equal(ultraAudio.slimBarTwoRow, true);
  assert.equal(ultraAudio.showInlineLyrics, true);

  const ultraYt = resolveMiniDockLayout({
    width: 320,
    height: 568,
    isYouTube: true,
    ytExpanded: true,
    showMiniLyrics: false,
  });
  assert.equal(ultraYt.showVideoBox, true);
  assert.equal(ultraYt.videoDockDirection, 'column_video_top');
  assert.equal(ultraYt.lyricsAction, 'jump_to_stream');

  // 2. Standard Phone Portrait (375x812): Audio uses compact single row; active YT uses 2x3 grid beside 200x200
  const phoneAudio = resolveMiniDockLayout({
    width: 375,
    height: 812,
    isYouTube: false,
    ytExpanded: false,
    showMiniLyrics: false,
  });
  assert.equal(phoneAudio.formFactor, 'phone_portrait');
  assert.equal(phoneAudio.slimBarCompactControls, true);
  assert.equal(phoneAudio.slimBarTwoRow, false);
  assert.equal(phoneAudio.lyricsAction, 'toggle_inline');

  // Paused YT collapses down into slim bar just like audio-only
  const phoneYtPaused = resolveMiniDockLayout({
    width: 375,
    height: 812,
    isYouTube: true,
    ytExpanded: false,
    showMiniLyrics: false,
  });
  assert.equal(phoneYtPaused.showVideoBox, false);
  assert.equal(phoneYtPaused.slimBarCompactControls, true);

  const phoneYtActive = resolveMiniDockLayout({
    width: 375,
    height: 812,
    isYouTube: true,
    ytExpanded: true,
    showMiniLyrics: true,
  });
  assert.equal(phoneYtActive.showVideoBox, true);
  assert.equal(phoneYtActive.videoDockDirection, 'row_video_left_grid');
  assert.equal(phoneYtActive.showInlineLyrics, false);
  assert.equal(phoneYtActive.lyricsAction, 'jump_to_stream');

  // 3. Phone Wide (430x932 and 520x840): slim bar gets full controls; 520px YT flips to row_video_right
  const widePortrait = resolveMiniDockLayout({
    width: 430,
    height: 932,
    isYouTube: true,
    ytExpanded: true,
    showMiniLyrics: false,
  });
  assert.equal(widePortrait.formFactor, 'phone_portrait');
  assert.equal(widePortrait.videoDockDirection, 'row_video_left_grid');

  const foldableHalf = resolveMiniDockLayout({
    width: 520,
    height: 840,
    isYouTube: true,
    ytExpanded: true,
    showMiniLyrics: false,
  });
  assert.equal(foldableHalf.formFactor, 'phone_wide');
  assert.equal(foldableHalf.videoDockDirection, 'row_video_right');
  assert.equal(foldableHalf.lyricsAction, 'jump_to_stream');

  // 4. Phone Landscape (844x390): height < 500px MUST NOT trigger tablet mode; suppresses inline lyrics
  const landscape = resolveMiniDockLayout({
    width: 844,
    height: 390,
    isYouTube: true,
    ytExpanded: true,
    showMiniLyrics: true,
  });
  assert.equal(landscape.formFactor, 'phone_landscape');
  assert.equal(landscape.showInlineLyrics, false);
  assert.equal(landscape.lyricsAction, 'jump_to_stream');
  assert.equal(landscape.videoDockDirection, 'row_video_right');

  // 5. Tablet / Desktop wide (768x1024): allows inline lyrics right beside active YT video
  const tablet = resolveMiniDockLayout({
    width: 768,
    height: 1024,
    isYouTube: true,
    ytExpanded: true,
    showMiniLyrics: true,
  });
  assert.equal(tablet.formFactor, 'tablet_wide');
  assert.equal(tablet.showVideoBox, true);
  assert.equal(tablet.showInlineLyrics, true);
  assert.equal(tablet.lyricsAction, 'toggle_inline');
  assert.equal(tablet.videoDockDirection, 'row_video_right');
});

test('SingleActiveAudioController prevents simultaneous playback across rapid out-of-order skips, double-taps, mid-load stops, and stale onFinish callbacks', async () => {
  interface MockRecord {
    uri: string;
    playCalls: number;
    pauseCalls: number;
    stopCalls: number;
    unloadCalls: number;
    currentlyAudible: boolean;
    onStatus: (status: ManagedAudioPlaybackStatus) => void;
    sound: ManagedAudioSound;
  }

  let maxConcurrentAudible = 0;
  let currentAudible = 0;
  const records: Record<string, MockRecord> = {};
  const pendingResolvers: Record<string, (sound: ManagedAudioSound) => void> = {};
  const createCountByUri: Record<string, number> = {};

  const trackAudible = () => {
    currentAudible = Object.values(records).filter((r) => r.currentlyAudible).length;
    if (currentAudible > maxConcurrentAudible) maxConcurrentAudible = currentAudible;
  };

  let latestPlaying = false;
  let latestLoading = false;
  const controller = createSingleActiveAudioController(
    (uri, onStatus) => {
      createCountByUri[uri] = (createCountByUri[uri] ?? 0) + 1;
      const rec: MockRecord = {
        uri,
        playCalls: 0,
        pauseCalls: 0,
        stopCalls: 0,
        unloadCalls: 0,
        currentlyAudible: false,
        onStatus,
        sound: {
          playAsync: async () => {
            rec.playCalls += 1;
            rec.currentlyAudible = true;
            trackAudible();
          },
          pauseAsync: async () => {
            rec.pauseCalls += 1;
            rec.currentlyAudible = false;
            trackAudible();
          },
          stopAsync: async () => {
            rec.stopCalls += 1;
            rec.currentlyAudible = false;
            trackAudible();
          },
          unloadAsync: async () => {
            rec.unloadCalls += 1;
            rec.currentlyAudible = false;
            trackAudible();
          },
        },
      };
      records[uri] = rec;
      return new Promise<ManagedAudioSound>((resolve) => {
        pendingResolvers[uri] = () => resolve(rec.sound);
      });
    },
    {
      onPlayingChange: (p) => {
        latestPlaying = p;
      },
      onLoadingChange: (l) => {
        latestLoading = l;
      },
    },
  );

  // 0. Zero-delay synchronous burst skips superseded tracks before createSound is even invoked
  const s1 = controller.loadAndPlay('https://example.com/sync1.mp3');
  const s2 = controller.loadAndPlay('https://example.com/sync2.mp3');
  const s3 = controller.loadAndPlay('https://example.com/sync3.mp3');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(createCountByUri['https://example.com/sync1.mp3'] ?? 0, 0);
  assert.equal(createCountByUri['https://example.com/sync2.mp3'] ?? 0, 0);
  assert.equal(createCountByUri['https://example.com/sync3.mp3'], 1);
  pendingResolvers['https://example.com/sync3.mp3']?.(records['https://example.com/sync3.mp3'].sound);
  await Promise.all([s1, s2, s3]);
  assert.equal(records['https://example.com/sync3.mp3'].playCalls, 1);

  // 1. Overlapping async skips where createSound IS in-flight for A, B, C and resolves out-of-order (C -> A -> B)
  const pA = controller.loadAndPlay('https://example.com/a.mp3');
  await new Promise((r) => setTimeout(r, 0));
  const pB = controller.loadAndPlay('https://example.com/b.mp3');
  await new Promise((r) => setTimeout(r, 0));
  const pC = controller.loadAndPlay('https://example.com/c.mp3');
  await new Promise((r) => setTimeout(r, 0));

  pendingResolvers['https://example.com/c.mp3']?.(records['https://example.com/c.mp3'].sound);
  await pC;
  pendingResolvers['https://example.com/a.mp3']?.(records['https://example.com/a.mp3'].sound);
  await pA;
  pendingResolvers['https://example.com/b.mp3']?.(records['https://example.com/b.mp3'].sound);
  await pB;

  assert.equal(records['https://example.com/a.mp3'].playCalls, 0);
  assert.equal(records['https://example.com/a.mp3'].unloadCalls >= 1, true);
  assert.equal(records['https://example.com/b.mp3'].playCalls, 0);
  assert.equal(records['https://example.com/b.mp3'].unloadCalls >= 1, true);
  assert.equal(records['https://example.com/c.mp3'].playCalls, 1);
  assert.equal(records['https://example.com/c.mp3'].currentlyAudible, true);
  assert.equal(maxConcurrentAudible, 1);
  assert.equal(latestPlaying, true);
  assert.equal(latestLoading, false);

  // 2. Toggle play/pause on active C without spawning a second sound
  await controller.togglePlayPause('https://example.com/c.mp3');
  assert.equal(records['https://example.com/c.mp3'].pauseCalls, 1);
  assert.equal(records['https://example.com/c.mp3'].currentlyAudible, false);
  assert.equal(createCountByUri['https://example.com/c.mp3'], 1);

  await controller.togglePlayPause('https://example.com/c.mp3');
  assert.equal(records['https://example.com/c.mp3'].playCalls, 2);
  assert.equal(records['https://example.com/c.mp3'].currentlyAudible, true);
  assert.equal(createCountByUri['https://example.com/c.mp3'], 1);

  // 3. Rapid Play double-tap while D is still loading must only call createSound once
  const pD1 = controller.loadAndPlay('https://example.com/d.mp3');
  await new Promise((r) => setTimeout(r, 0));
  const pD2 = controller.togglePlayPause('https://example.com/d.mp3');
  pendingResolvers['https://example.com/d.mp3']?.(records['https://example.com/d.mp3'].sound);
  await Promise.all([pD1, pD2]);
  assert.equal(createCountByUri['https://example.com/d.mp3'], 1);
  assert.equal(records['https://example.com/d.mp3'].playCalls, 1);
  assert.equal(records['https://example.com/c.mp3'].unloadCalls >= 1, true);
  assert.equal(maxConcurrentAudible, 1);

  // 4. Switching to YouTube / dismissing mid-load cancels in-flight E before it can play
  const pE = controller.loadAndPlay('https://example.com/e.mp3');
  await new Promise((r) => setTimeout(r, 0));
  await controller.stopAndUnload();
  pendingResolvers['https://example.com/e.mp3']?.(records['https://example.com/e.mp3'].sound);
  await pE;
  assert.equal(records['https://example.com/e.mp3'].playCalls, 0);
  assert.equal(records['https://example.com/e.mp3'].unloadCalls >= 1, true);
  assert.equal(controller.hasActiveOrPending(), false);
  assert.equal(latestPlaying, false);

  // 5. Stale didJustFinish on superseded track A does not fire; duplicate didJustFinish on active F fires once
  let aFinishCount = 0;
  let fFinishCount = 0;
  const pA2 = controller.loadAndPlay('https://example.com/a2.mp3', {
    onFinish: () => {
      aFinishCount += 1;
    },
  });
  await new Promise((r) => setTimeout(r, 0));
  pendingResolvers['https://example.com/a2.mp3']?.(records['https://example.com/a2.mp3'].sound);
  await pA2;

  const pF = controller.loadAndPlay('https://example.com/f.mp3', {
    onFinish: () => {
      fFinishCount += 1;
    },
  });
  await new Promise((r) => setTimeout(r, 0));
  pendingResolvers['https://example.com/f.mp3']?.(records['https://example.com/f.mp3'].sound);
  await pF;

  records['https://example.com/a2.mp3'].onStatus({ isLoaded: true, didJustFinish: true });
  assert.equal(aFinishCount, 0);

  records['https://example.com/f.mp3'].onStatus({ isLoaded: true, didJustFinish: true });
  records['https://example.com/f.mp3'].onStatus({ isLoaded: true, didJustFinish: true });
  assert.equal(fFinishCount, 1);
  assert.equal(maxConcurrentAudible, 1);

  await controller.dispose();
});

test('SingleActiveAudioController emits onProgressChange and supports safe seekTo', async () => {
  const progressEvents: Array<[number, number]> = [];
  let seekedTo: number | null = null;
  const holders: {
    onStatus?: (status: { isLoaded: boolean; positionMillis?: number; durationMillis?: number }) => void;
  } = {};

  const controller = createSingleActiveAudioController(
    async (_uri, onStatus) => {
      holders.onStatus = onStatus;
      return {
        playAsync: async () => {},
        pauseAsync: async () => {},
        stopAsync: async () => {},
        setPositionAsync: async (ms: number) => {
          seekedTo = ms;
        },
        unloadAsync: async () => {},
      };
    },
    {
      onProgressChange: (pos, dur) => {
        progressEvents.push([pos, dur]);
      },
    },
  );

  await controller.loadAndPlay('https://example.com/track.mp3');
  holders.onStatus?.({ isLoaded: true, positionMillis: 12500, durationMillis: 90000 });
  assert.deepEqual(progressEvents.at(-1), [12500, 90000]);

  await controller.seekTo(45123.7);
  assert.equal(seekedTo, 45124);

  await controller.seekTo(-500);
  assert.equal(seekedTo, 0);

  await controller.stopAndUnload();
  assert.deepEqual(progressEvents.at(-1), [0, 0]);
  await controller.dispose();
});

test('Mobile components avoid deprecated RN Web style props and guard YouTube player lifecycle before onReady', () => {
  const mobileRoot = path.resolve(__dirname, '..');
  const componentDir = path.join(mobileRoot, 'src', 'components');
  const componentFiles = fs
    .readdirSync(componentDir)
    .filter((f) => f.endsWith('.tsx'))
    .map((f) => path.join(componentDir, f));
  const filesToCheck = [path.join(mobileRoot, 'App.tsx'), ...componentFiles];

  for (const filePath of filesToCheck) {
    const src = fs.readFileSync(filePath, 'utf8');
    assert.equal(
      /\bpointerEvents=/.test(src),
      false,
      `${path.basename(filePath)} should pass pointerEvents via style instead of deprecated JSX prop`,
    );
    assert.equal(
      /useNativeDriver:\s*true\b/.test(src),
      false,
      `${path.basename(filePath)} should gate useNativeDriver via Platform.OS !== 'web'`,
    );
  }

  const ytSource = fs.readFileSync(path.join(componentDir, 'MobileYouTubePlayer.tsx'), 'utf8');
  assert.match(ytSource, /enablejsapi:\s*1/);
  assert.match(ytSource, /playerVars\.origin\s*=\s*locOrigin/);
  assert.match(ytSource, /if\s*\(isReady\)\s*\{[\s\S]*?instance\.stopVideo\?\.\(\)/);
});

test('fetchCloudCatalogIndex skips shard downloads when cachedIndex version and count match catalogMeta', async () => {
  const cachedPayload = {
    version: 50,
    generatedAt: '2026-12-01T22:00:00Z',
    stats: {
      totalBhajans: 1,
      verifiedCount: 1,
      verifiedSaiRhythmsCount: 1,
      inferredCount: 0,
      missingLyricsCount: 0,
      totalRecordings: 1,
      totalLocalRecordings: 1,
      withAudioCount: 1,
      bhajanDownloaderCount: 0,
      raviMp3Count: 0,
    },
    entries: [
      {
        id: 'sai-bhajan-1',
        slug: 'sai-bhajan-1',
        title: 'Sai Bhajan One',
        searchText: 'Sai Bhajan One',
        phoneticTokens: ['sai', 'bhajan', 'one'],
        lyricsMissing: false,
        matchStatus: 'verified' as const,
        missingFields: [],
        recordingCount: 1,
        metadataSource: 'sairhythms_verified' as const,
      },
    ],
  };

  let fetchCalls = 0;
  const result = await fetchCloudCatalogIndex({
    cachedIndex: cachedPayload,
    fetchImpl: (async (url: string) => {
      fetchCalls += 1;
      assert.match(String(url), /\/catalogMeta\/latest$/);
      return new Response(
        JSON.stringify({
          fields: {
            version: { integerValue: '50' },
            shardIds: { arrayValue: { values: [{ stringValue: 'v50_shard_001' }] } },
            stats: {
              mapValue: {
                fields: {
                  totalBhajans: { integerValue: '1' },
                },
              },
            },
          },
        }),
        { status: 200 },
      );
    }) as typeof fetch,
  });

  assert.equal(fetchCalls, 1);
  assert.equal(result.source, 'cached');
  assert.equal(result.payload.version, 50);
  assert.equal(result.payload.entries[0]?.id, 'sai-bhajan-1');
});

test('Phase 4 Mobile 0.2.0: CDN-first catalog, deva pack, and bhajan detail make 0 Firestore requests', async () => {
  const seenUrls: string[] = [];
  const mockFetch = (async (input: string | URL) => {
    const url = String(input);
    seenUrls.push(url);
    if (url === 'https://cdn.bhajamisai.app/meta.json') {
      return new Response(
        JSON.stringify({
          version: 72,
          totalBhajans: 1,
          updatedAt: '2026-12-06T20:00:00Z',
          changedBhajanIds: ['sai-bhajan-1'],
          hasDevaPack: true,
          indexPath: '/catalog/v72/index.json',
          stats: {
            totalBhajans: 1,
            verifiedCount: 1,
            verifiedSaiRhythmsCount: 1,
            inferredCount: 0,
            missingLyricsCount: 0,
            totalRecordings: 1,
            totalLocalRecordings: 1,
            withAudioCount: 1,
            bhajanDownloaderCount: 0,
            raviMp3Count: 0,
          },
        }),
        { status: 200 },
      );
    }
    if (url === 'https://cdn.bhajamisai.app/catalog/v72/index.json') {
      return new Response(
        JSON.stringify({
          version: 72,
          generatedAt: '2026-12-06T20:00:00Z',
          entries: [
            {
              id: 'sai-bhajan-1',
              slug: 'sai-bhajan-1',
              title: 'Sai Bhajan One',
              searchText: 'Sai Bhajan One',
              phoneticTokens: ['sai', 'bhajan', 'one'],
              lyricsMissing: false,
              matchStatus: 'verified',
              missingFields: [],
              recordingCount: 1,
              metadataSource: 'sairhythms_verified',
            },
          ],
        }),
        { status: 200 },
      );
    }
    if (url === 'https://cdn.bhajamisai.app/catalog/v72/deva.json') {
      return new Response(
        JSON.stringify({
          version: 72,
          generatedAt: '2026-12-06T20:00:00Z',
          entries: { 'sai-bhajan-1': ['साईं भजन'] },
        }),
        { status: 200 },
      );
    }
    if (url === 'https://cdn.bhajamisai.app/bhajans/sai-bhajan-1.v72.json') {
      return new Response(
        JSON.stringify({
          bhajan: {
            id: 'sai-bhajan-1',
            slug: 'sai-bhajan-1',
            title: 'Sai Bhajan One',
            lyricsSets: [{ language: 'Roman', script: 'roman', lines: ['Sai Bhajan One'] }],
            glossary: [],
            recordings: [],
          },
        }),
        { status: 200 },
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const res = await fetchCloudCatalogIndex({
    cdnBaseUrl: 'https://cdn.bhajamisai.app',
    fetchImpl: mockFetch,
  });
  assert.equal(res.source, 'cdn');
  assert.equal(res.payload.version, 72);
  assert.deepEqual(res.changedBhajanIds, ['sai-bhajan-1']);
  assert.equal(res.hasDevaPack, true);

  const cachedHit = await fetchCloudCatalogIndex({
    cdnBaseUrl: 'https://cdn.bhajamisai.app',
    cachedIndex: res.payload,
    fetchImpl: mockFetch,
  });
  assert.equal(cachedHit.source, 'cached');

  const devaPack = await fetchCloudDevaPack({
    version: 72,
    cdnBaseUrl: 'https://cdn.bhajamisai.app',
    fetchImpl: mockFetch,
  });
  assert.deepEqual(devaPack?.entries['sai-bhajan-1'], ['साईं भजन']);

  const detail = await fetchCloudBhajanDetail('sai-bhajan-1', {
    cdnBaseUrl: 'https://cdn.bhajamisai.app',
    catalogVersion: 72,
    fetchImpl: mockFetch,
  });
  assert.equal(detail?.id, 'sai-bhajan-1');
  assert.equal(
    seenUrls.some((u) => u.includes('firestore.googleapis.com')),
    false,
    'CDN-first mobile boot should perform 0 Firestore reads',
  );
});

test('Phase 4 Mobile 0.2.0: FileSystem storage enforces 80-item LRU and surgical changedBhajanIds eviction', async () => {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const mockFs: MobileFileSystemAdapter = {
    documentDirectory: 'file:///sandbox/documents/',
    getInfoAsync: async (uri) => ({ exists: files.has(uri) || dirs.has(uri) }),
    makeDirectoryAsync: async (uri) => {
      dirs.add(uri);
    },
    readAsStringAsync: async (uri) => {
      const val = files.get(uri);
      if (val === undefined) throw new Error(`ENOENT: ${uri}`);
      return val;
    },
    writeAsStringAsync: async (uri, contents) => {
      files.set(uri, contents);
    },
    deleteAsync: async (uri) => {
      files.delete(uri);
    },
  };

  setMobileFileSystemAdapterForTest(mockFs);
  try {
    const sampleIndex = {
      generatedAt: '2026-12-06T20:00:00Z',
      version: 72,
      stats: {
        totalBhajans: 2,
        verifiedCount: 2,
        verifiedSaiRhythmsCount: 2,
        inferredCount: 0,
        missingLyricsCount: 0,
        totalRecordings: 0,
        totalLocalRecordings: 0,
        withAudioCount: 0,
        bhajanDownloaderCount: 0,
        raviMp3Count: 0,
      },
      entries: [],
    };
    await saveCachedCatalogIndex(sampleIndex);
    const loadedIdx = await loadCachedCatalogIndex();
    assert.equal(loadedIdx?.version, 72);

    const makeBhajan = (id: string) => ({
      id,
      slug: id,
      title: `Title ${id}`,
      deity: null,
      language: null,
      raga: null,
      beat: null,
      tala: null,
      tempo: null,
      level: null,
      gentsPitch: null,
      ladiesPitch: null,
      gentsPitchRaw: null,
      ladiesPitchRaw: null,
      firstLineNotes: null,
      notesRange: null,
      meaning: null,
      lyricsSets: [],
      glossary: [],
      recordings: [],
      sheetMusicUrl: null,
      sourceUrl: null,
      metadataSource: 'sairhythms_verified' as const,
    });

    await saveCachedBhajanDetail(72, makeBhajan('keep-me'));
    await saveCachedBhajanDetail(72, makeBhajan('evict-me'));
    await evictCachedBhajanDetails(['evict-me'], 73);

    assert.equal((await getCachedBhajanDetail('evict-me')), null);
    assert.equal((await getCachedBhajanDetail('keep-me'))?.id, 'keep-me');

    // Verify 80-item React RAM LRU cap preserves pinned IDs
    let record: Record<string, Bhajan> = {};
    for (let i = 0; i < MOBILE_BHAJAN_CACHE_MAX + 5; i++) {
      record = capBhajanRecordLru(record, makeBhajan(`b-${i}`), ['b-0']);
    }
    assert.equal(Object.keys(record).length, MOBILE_BHAJAN_CACHE_MAX);
    assert.ok(record['b-0'], 'Pinned bhajan must survive LRU eviction');
    assert.equal(record['b-1'], undefined, 'Oldest unpinned bhajan must be evicted');
  } finally {
    setMobileFileSystemAdapterForTest(undefined);
  }
});

test('Phase 4 Mobile 0.2.0: Live center session CDN polling respects ETag/304 and 5-8s jitter', async () => {
  assert.equal(computeMobileLivePollDelayMs(() => 0), 5_000);
  assert.equal(computeMobileLivePollDelayMs(() => 0.999), 7_997);

  let seenIfNoneMatch: string | null = null;
  const mockFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    assert.equal(url, 'https://cdn.bhajamisai.app/live-session/tok-123.json');
    const hdrs = (init?.headers ?? {}) as Record<string, string>;
    seenIfNoneMatch = hdrs['If-None-Match'] ?? null;
    if (seenIfNoneMatch === 'W/"v5"') {
      return new Response(null, { status: 304, headers: { ETag: 'W/"v5"' } });
    }
    return new Response(
      JSON.stringify({
        version: 5,
        session: { id: 'sess-1', status: 'in_progress', liveSlotId: 'slot-2', slots: [], finalizedOrder: [] },
      }),
      { status: 200, headers: { ETag: 'W/"v5"' } },
    );
  }) as typeof fetch;

  const first = await fetchMobileLiveSessionPoll('https://bhajamisai.app', {
    shareToken: 'tok-123',
    cdnBaseUrl: 'https://cdn.bhajamisai.app',
    fetchImpl: mockFetch,
  });
  assert.equal(first.notModified, false);
  if (!first.notModified) {
    assert.equal(first.source, 'cdn');
    assert.equal(first.etag, 'W/"v5"');
  }

  const second = await fetchMobileLiveSessionPoll('https://bhajamisai.app', {
    shareToken: 'tok-123',
    etag: 'W/"v5"',
    cdnBaseUrl: 'https://cdn.bhajamisai.app',
    fetchImpl: mockFetch,
  });
  assert.equal(seenIfNoneMatch, 'W/"v5"');
  assert.equal(second.notModified, true);
});

test('parseMobileDeepLink parses Universal Links, App Links, and bhajami:// schemes while excluding web-only routes', () => {
  const bhajanProj = parseMobileDeepLink(
    'https://bhajamisai.app/?bhajan=om-namah-shivaya&mode=projector&script=devanagari&dual=1&ratio=16x9&meaning=0&t=42&rec=yt_abc&play=0',
  );
  assert.deepEqual(bhajanProj, {
    kind: 'bhajan',
    bhajanParam: 'om-namah-shivaya',
    mode: 'projector',
    script: 'devanagari',
    play: false,
    view: {
      dualScript: true,
      aspectRatio: '16:9',
      showMeaning: false,
      startSec: 42,
      recordingId: 'yt_abc',
    },
  });

  const inlineList = parseMobileDeepLink(
    'https://www.bhajamisai.app/?playlist=b1,b2,b3&title=Thursday%20Satsang&mode=projector&i=1',
  );
  assert.deepEqual(inlineList, {
    kind: 'inline_playlist',
    bhajanIds: ['b1', 'b2', 'b3'],
    title: 'Thursday Satsang',
    mode: 'projector',
    view: {
      slideIndex: 1,
    },
  });

  const sharedList = parseMobileDeepLink('bhajami://open?sharedList=list_abc123&play=1');
  assert.deepEqual(sharedList, {
    kind: 'shared_list',
    shareId: 'list_abc123',
    mode: 'stream',
    play: true,
    view: {},
  });

  const sessionShare = parseMobileDeepLink(
    'https://bhajamisai.app/?sessionShare=tok_live_99&mode=projector',
  );
  assert.deepEqual(sessionShare, {
    kind: 'session_share',
    shareToken: 'tok_live_99',
    mode: 'projector',
  });

  const centerLink = parseMobileDeepLink(
    'https://bhajamisai.app/?center=sai-center-sf&session=sess-1&teamInvite=INV42',
  );
  assert.deepEqual(centerLink, {
    kind: 'center',
    centerId: 'sai-center-sf',
    sessionId: 'sess-1',
    teamInviteCode: 'INV42',
  });

  assert.equal(parseMobileDeepLink('https://bhajamisai.app/__/auth/handler?code=123'), null);
  assert.equal(parseMobileDeepLink('https://bhajamisai.app/api/health'), null);
  assert.equal(parseMobileDeepLink('https://bhajamisai.app/admin/corrections'), null);
  assert.equal(parseMobileDeepLink('https://bhajamisai.app/privacy'), null);
  assert.equal(parseMobileDeepLink('https://bhajamisai.app/terms'), null);
  assert.equal(parseMobileDeepLink('https://evil.example.com/?bhajan=foo'), null);
  assert.equal(parseMobileDeepLink('https://bhajamisai.app/'), null);

  assert.deepEqual(
    parseMobileDeepLink('https://bhajamisai.app/bhajan/manasa-bhajore-guru-charanam'),
    {
      kind: 'bhajan',
      bhajanParam: 'manasa-bhajore-guru-charanam',
      mode: 'stream',
      view: {},
    },
  );
  assert.deepEqual(
    parseMobileDeepLink(
      'https://bhajamisai.app/bhajan/manasa-bhajore-guru-charanam?mode=projector&script=telugu&play=0',
    ),
    {
      kind: 'bhajan',
      bhajanParam: 'manasa-bhajore-guru-charanam',
      mode: 'projector',
      script: 'telugu',
      play: false,
      view: {},
    },
  );
  assert.deepEqual(parseMobileDeepLink('bhajami://bhajan/om-namah-shivaya'), {
    kind: 'bhajan',
    bhajanParam: 'om-namah-shivaya',
    mode: 'stream',
    view: {},
  });
});

test('resolveDefaultApiBase defaults to production bhajamisai.app when isDev is false', () => {
  assert.equal(
    resolveDefaultApiBase({ platformOs: 'ios', isDev: false }),
    PRODUCTION_API_BASE_URL,
  );
  assert.equal(
    resolveDefaultApiBase({ platformOs: 'android', isDev: false }),
    PRODUCTION_API_BASE_URL,
  );
  assert.equal(PRODUCTION_API_BASE_URL, 'https://bhajamisai.app');
});

test('Store readiness static guards: expo-audio migration, SafeAreaContext, Projector parity, and YouTube background pause', () => {
  const mobileRoot = path.resolve(__dirname, '..');
  const componentDir = path.join(mobileRoot, 'src', 'components');
  const libDir = path.join(mobileRoot, 'src', 'lib');
  const sourceFiles = [
    path.join(mobileRoot, 'App.tsx'),
    ...fs.readdirSync(componentDir).filter((f) => f.endsWith('.tsx')).map((f) => path.join(componentDir, f)),
    ...fs.readdirSync(libDir).filter((f) => f.endsWith('.ts')).map((f) => path.join(libDir, f)),
  ];

  for (const filePath of sourceFiles) {
    const src = fs.readFileSync(filePath, 'utf8');
    assert.equal(
      /from\s+['"]expo-av['"]|require\(['"]expo-av['"]\)/.test(src),
      false,
      `${path.basename(filePath)} must not import deprecated expo-av`,
    );
    if (filePath.endsWith('.tsx')) {
      assert.equal(
        /import\s*\{[^}]*\bSafeAreaView\b[^}]*\}\s*from\s*['"]react-native['"]/s.test(src),
        false,
        `${path.basename(filePath)} must import SafeAreaView from react-native-safe-area-context`,
      );
    }
  }

  const slideshowSrc = fs.readFileSync(path.join(componentDir, 'SlideshowModal.tsx'), 'utf8');
  assert.match(slideshowSrc, /resolveProjectorLyricsPlan/);
  assert.match(slideshowSrc, /truncateProjectorMeaning/);
  assert.match(slideshowSrc, /expo-keep-awake/);

  const appSrc = fs.readFileSync(path.join(mobileRoot, 'App.tsx'), 'utf8');
  assert.match(appSrc, /from\s+['"]expo-audio['"]/);
  assert.match(appSrc, /SafeAreaProvider/);
  assert.match(appSrc, /ytStreamRef\.current\?\.pause\(\)/);

  const appJson = JSON.parse(fs.readFileSync(path.join(mobileRoot, 'app.json'), 'utf8')) as {
    expo?: { plugins?: unknown[] };
  };
  assert.ok(
    Array.isArray(appJson.expo?.plugins) &&
      appJson.expo.plugins.includes('@react-native-google-signin/google-signin'),
    'app.json plugins must include @react-native-google-signin/google-signin',
  );

  const mobileFirebaseSrc = fs.readFileSync(path.join(libDir, 'mobile-firebase.ts'), 'utf8');
  assert.match(mobileFirebaseSrc, /signInWithCredential/);
  assert.match(mobileFirebaseSrc, /\/api\/account/);
});
