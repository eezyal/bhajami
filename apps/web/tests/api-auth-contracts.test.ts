import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { NextRequest } from 'next/server';
import { buildStreamQueue, isSafeSketchMaskUrl, type Bhajan, type BhajanIndexEntry } from '@bhajami/shared';
import {
  getAdminFirestore,
  getAdminStorageBucket,
  hasAdminFirestoreCredentials,
  isAdminIdentity,
  verifyAdminBearerToken,
  verifyUserBearerToken,
} from '../src/lib/firebase-admin';
import { resolveYouTubeSeekTarget } from '../src/components/YouTubeSegmentPlayer';
import { formatFirebaseAuthError } from '../src/lib/firebase-client';
import {
  ALLOWED_META_KEYS,
  buildCanonicalBhajanFields,
  buildRuleCompliantCorrectionFields,
  hasCloudConfig,
  sanitizeProposedMetadata,
} from '../src/lib/firestore-rest';
import {
  inferScriptKind,
  listOutboxEmails,
} from '../src/lib/catalog-store';
import {
  DEFAULT_APPROVAL_MESSAGE,
  PUBLIC_FROM_EMAIL,
  buildAdminDigestEmail,
  reserveResendDailySlot,
  resetResendBudgetForTests,
  resolveOutboundFromHeader,
} from '../src/lib/email';
import {
  computeTranslitSourceHash,
  maybeAutoTransliterateLyricsSets,
  verifyDevanagariLines,
  verifyJapaneseLines,
} from '../src/lib/transliterate';
import { GET as getBhajansRoute } from '../src/app/api/bhajans/route';
import { GET as getBhajanByIdRoute } from '../src/app/api/bhajans/[id]/route';
import { GET as getDevaPackRoute } from '../src/app/api/bhajans/deva/route';
import { GET as getCatalogMetaRoute } from '../src/app/api/catalog-meta/route';
import { GET as getHealthRoute } from '../src/app/api/health/route';
import {
  getCachedBhajan,
  getMemBhajansSize,
  MAX_MEM_BHAJANS,
  resetIndexCacheMemoryForTests,
  setCachedBhajan,
  setCachedCatalogIndex,
} from '../src/lib/index-cache';
import {
  GET as getCorrectionsRoute,
  POST as postCorrectionsRoute,
} from '../src/app/api/corrections/route';
import {
  GET as getCorrectionByIdRoute,
  PATCH as patchCorrectionByIdRoute,
} from '../src/app/api/corrections/[id]/route';
import { GET as getLocalAudioRoute } from '../src/app/api/local-audio/route';
import {
  GET as getUploadedAudioRoute,
  POST as postUploadedAudioRoute,
} from '../src/app/api/uploaded-audio/route';
import {
  computeSketchAlphaMaps,
  DEFAULT_SKETCH_CONVERSION_OPTIONS,
} from '../src/lib/sketch-converter';
import { invalidateSketchStoreCache } from '../src/lib/sketch-store';
import { GET as getPublicSketchesRoute } from '../src/app/api/sketches/route';
import { GET as getSketchAssetRoute } from '../src/app/api/sketches/asset/route';
import {
  DELETE as deleteAdminSketchRoute,
  PATCH as patchAdminSketchesRoute,
  POST as postAdminSketchRoute,
} from '../src/app/api/admin/sketches/route';
import { POST as postSharePlaylistRoute } from '../src/app/api/share/playlists/route';
import { POST as postCronFlushIndexRoute } from '../src/app/api/cron/flush-index/route';
import { POST as postCronAdminDigestRoute } from '../src/app/api/cron/admin-digest/route';
import { POST as postSignedAudioRoute } from '../src/app/api/uploaded-audio/sign/route';
import {
  isR2Configured,
  publishCatalogBundleToR2,
  signR2Request,
  type R2Config,
} from '../src/lib/r2-client';
import {
  GET as getFeedbackRoute,
  POST as postFeedbackRoute,
} from '../src/app/api/feedback/route';
import {
  BoundedRateLimiter,
  extractClientIp,
  verifyTurnstileToken,
} from '../src/lib/request-security';
import { computeIndexHashFromEntries } from '../src/lib/catalog-index-sync';
import {
  E2E_LOCAL_PERSONA_STORAGE_KEY,
  getE2eLocalAuthHeaders,
  getE2eLocalSessionUser,
} from '../src/lib/e2e-local-auth';
import crypto from 'node:crypto';

const ENV_KEYS = [
  'FIREBASE_SERVICE_ACCOUNT_JSON',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'NEXT_PUBLIC_FIREBASE_API_KEY',
  'DISABLE_CLOUD_FIRESTORE_SYNC',
  'LOCAL_ARCHIVE_ENABLED',
  'LOCAL_UPLOADS_ENABLED',
  'BHAJAMI_DATA_DIR',
  'TURNSTILE_SECRET_KEY',
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
  'NEXT_PUBLIC_CDN_BASE_URL',
  'RESEND_API_KEY',
  'RESEND_FROM',
  'CRON_SECRET',
  'CRON_SECRET',
  'NEXT_PUBLIC_E2E_LOCAL_AUTH',
] as const;

const savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};
for (const key of ENV_KEYS) {
  savedEnv[key] = process.env[key];
}

function restoreEnv(): void {
  for (const key of ENV_KEYS) {
    const val = savedEnv[key];
    if (val === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = val;
    }
  }
}

function setCloudTestEnv(): void {
  delete process.env.DISABLE_CLOUD_FIRESTORE_SYNC;
  process.env.NEXT_PUBLIC_FIREBASE_API_KEY = 'test-public-api-key';
}

function setLocalTestEnv(dataDir?: string): void {
  process.env.DISABLE_CLOUD_FIRESTORE_SYNC = '1';
  if (dataDir) {
    process.env.BHAJAMI_DATA_DIR = dataDir;
  }
}

afterEach(() => {
  restoreEnv();
});

describe('Phase 1 cloud config & server auth verification', () => {
  it('toggles hasCloudConfig based on credentials and DISABLE_CLOUD_FIRESTORE_SYNC', () => {
    delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
    delete process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
    delete process.env.DISABLE_CLOUD_FIRESTORE_SYNC;
    assert.equal(hasCloudConfig(), false);

    process.env.NEXT_PUBLIC_FIREBASE_API_KEY = 'test-key';
    assert.equal(hasCloudConfig(), true);

    process.env.DISABLE_CLOUD_FIRESTORE_SYNC = '1';
    assert.equal(hasCloudConfig(), false);
  });

  it('rejects missing or invalid bearer tokens in verifyUserBearerToken & verifyAdminBearerToken', async () => {
    const missingUser = await verifyUserBearerToken(null);
    assert.equal(missingUser.ok, false);
    if (!missingUser.ok) assert.equal(missingUser.status, 401);

    const badAdmin = await verifyAdminBearerToken('Bearer invalid.jwt.token');
    assert.equal(badAdmin.ok, false);
    if (!badAdmin.ok) assert.equal(badAdmin.status, 401);
  });

  it('grants admin only to verified primary admin email (case-insensitive) or custom admin claim', () => {
    assert.equal(
      isAdminIdentity({ email: 'pschax@gmail.com', emailVerified: true }),
      true,
    );
    assert.equal(
      isAdminIdentity({ email: '  PSCHAX@GMAIL.COM ', emailVerified: true }),
      true,
    );
    assert.equal(
      isAdminIdentity({ email: 'pschax@gmail.com', emailVerified: false }),
      false,
    );
    assert.equal(
      isAdminIdentity({ email: 'other@gmail.com', emailVerified: true }),
      false,
    );
    assert.equal(
      isAdminIdentity({ email: 'other@gmail.com', emailVerified: true, adminClaim: true }),
      true,
    );
  });

  it('formats Google Sign-In errors with unauthorized-domain console links and popup redirect fallbacks', () => {
    const loopbackErr = formatFirebaseAuthError(
      { code: 'auth/unauthorized-domain', message: 'Firebase: Error (auth/unauthorized-domain).' },
      { hostname: '127.0.0.1', isCloud: true },
    );
    assert.equal(loopbackErr.code, 'auth/unauthorized-domain');
    assert.equal(loopbackErr.suggestLocalhost, true);
    assert.equal(loopbackErr.suggestRedirect, false);
    assert.match(loopbackErr.message, /localhost:3000/);
    assert.equal(
      loopbackErr.consoleSettingsUrl,
      'https://console.firebase.google.com/project/saibhajanverse/authentication/settings',
    );

    const lanHostErr = formatFirebaseAuthError(
      new Error('Firebase: Error (auth/unauthorized-domain).'),
      { hostname: 'srinivasas-macbook-pro.local', isCloud: true },
    );
    assert.equal(lanHostErr.suggestLocalhost, false);
    assert.equal(
      lanHostErr.consoleSettingsUrl,
      'https://console.firebase.google.com/project/saibhajanverse/authentication/settings',
    );
    assert.match(lanHostErr.message, /srinivasas-macbook-pro\.local/);

    const lanIpErr = formatFirebaseAuthError(
      { code: 'auth/unauthorized-domain', message: 'Firebase: Error (auth/unauthorized-domain).' },
      { hostname: '192.168.86.21', isCloud: true },
    );
    assert.equal(lanIpErr.suggestLocalhost, false);

    const popupErr = formatFirebaseAuthError(
      { code: 'auth/popup-blocked', message: 'Popup blocked' },
      { isCloud: true },
    );
    assert.equal(popupErr.suggestRedirect, true);
    assert.match(popupErr.message, /auth\/popup-blocked/);

    const closedErr = formatFirebaseAuthError(
      { code: 'auth/popup-closed-by-user', message: 'Closed' },
      { isCloud: true },
    );
    assert.equal(closedErr.suggestRedirect, true);

    const disabledErr = formatFirebaseAuthError(
      { code: 'auth/operation-not-allowed', message: 'Not allowed' },
      { isCloud: true },
    );
    assert.equal(disabledErr.code, 'auth/operation-not-allowed');
    assert.match(disabledErr.message, /Sign-in method/);
  });

  it('returns 401 for unauthenticated protected routes when hasCloudConfig() is true', async () => {
    setCloudTestEnv();

    const corrGet = await getCorrectionsRoute(
      new NextRequest('http://localhost:3000/api/corrections'),
    );
    assert.equal(corrGet.status, 401);

    const corrPost = await postCorrectionsRoute(
      new NextRequest('http://localhost:3000/api/corrections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bhajanId: 'aao-aao-nandalala' }),
      }),
    );
    assert.equal(corrPost.status, 401);

    const corrByIdGet = await getCorrectionByIdRoute(
      new NextRequest('http://localhost:3000/api/corrections/corr_sample_001'),
      { params: Promise.resolve({ id: 'corr_sample_001' }) },
    );
    assert.equal(corrByIdGet.status, 401);

    const corrPatch = await patchCorrectionByIdRoute(
      new NextRequest('http://localhost:3000/api/corrections/corr_sample_001', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve' }),
      }),
      { params: Promise.resolve({ id: 'corr_sample_001' }) },
    );
    assert.equal(corrPatch.status, 401);

    const uploadPost = await postUploadedAudioRoute(
      new Request('http://localhost:3000/api/uploaded-audio', { method: 'POST' }),
    );
    assert.equal(uploadPost.status, 401);
  });

  it('permits anonymous Universal Sairam change requests & new bhajans (lyrics required) with optional audio in local & cloud modes', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bhajami-univ-sairam-'));
    try {
      setLocalTestEnv(tmpDir);
      const okRes = await postCorrectionsRoute(
        new NextRequest('http://localhost:3000/api/corrections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bhajanId: 'aao-aao-nandalala',
            submissionType: 'alternate_lyrics',
            script: 'Devanagari (Hindi / Sanskrit)',
            proposedLyrics: ['आओ आओ नन्दलाला'],
            universalSairam: true,
          }),
        }),
      );
      assert.equal(okRes.status, 201);
      const okJson = (await okRes.json()) as {
        correction: {
          submitterName: string;
          submitterEmail: string;
          submitterUid: string | null;
          status: string;
        };
      };
      assert.equal(okJson.correction.submitterName, 'Universal Sairam');
      assert.equal(okJson.correction.submitterEmail, 'universal-sairam@bhajami.app');
      assert.equal(okJson.correction.submitterUid, null);
      assert.equal(okJson.correction.status, 'pending');

      const missingLyricsNewRes = await postCorrectionsRoute(
        new NextRequest('http://localhost:3000/api/corrections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            submissionType: 'new_bhajan',
            bhajanTitle: 'Missing Lyrics Guest Bhajan',
            proposedLyrics: [],
            universalSairam: true,
          }),
        }),
      );
      assert.equal(missingLyricsNewRes.status, 400);

      // Verify Universal Sairam can also submit lyric_correction with metadata + audioSubmission.
      const changeWithAudioRes = await postCorrectionsRoute(
        new NextRequest('http://localhost:3000/api/corrections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bhajanId: 'aao-aao-nandalala',
            submissionType: 'lyric_correction',
            proposedMetadata: { ragaName: 'Bhimpalasi' },
            audioSubmission: {
              url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
              label: 'YouTube recording',
            },
            universalSairam: true,
          }),
        }),
      );
      assert.equal(changeWithAudioRes.status, 201);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Phase 1 Firestore schema unification & sanitizers', () => {
  it('supports all 20 ALLOWED_META_KEYS including notation fields and numeric tempo', () => {
    assert.equal(ALLOWED_META_KEYS.size, 20);
    for (const key of [
      'arohanam',
      'avarohanam',
      'firstLineSargam',
      'firstLineWestern',
      'notesRange',
      'sheetMusicUrl',
    ]) {
      assert.equal(ALLOWED_META_KEYS.has(key), true);
    }

    const cleaned = sanitizeProposedMetadata({
      ragaName: ' Hamsadhwani ',
      arohanam: 'S R2 G3 P N3 S',
      avarohanam: 'S N3 P G3 R2 S',
      firstLineSargam: 'S R G P',
      firstLineWestern: 'C D E G',
      notesRange: 'C4 - E5',
      sheetMusicUrl: 'https://sairhythms.sathyasai.org/sheet/1',
      tempo: 112,
      unknownInjectedKey: 'should be stripped',
    } as Record<string, unknown>);

    assert.ok(cleaned);
    assert.equal(cleaned.ragaName, 'Hamsadhwani');
    assert.equal(cleaned.arohanam, 'S R2 G3 P N3 S');
    assert.equal(cleaned.tempo, 112);
    assert.equal('unknownInjectedKey' in cleaned, false);
  });

  it('preserves existing raga & notation subfields and avoids legacy ragaName/isNewBhajan keys', () => {
    const fields = buildCanonicalBhajanFields(
      {
        bhajanId: 'test-bhajan',
        ragaName: 'Kafi',
        gentsPitchRaw: '2 Pancham / D',
        isNewBhajan: true,
        updatedAt: '2026-11-24T12:00:00Z',
      },
      {
        id: 'test-bhajan',
        slug: 'test-bhajan',
        title: 'Test Bhajan',
        raga: {
          name: 'Old Name',
          arohanam: 'S R G M P D N S',
          avarohanam: 'S N D P M G R S',
        },
        firstLineNotes: {
          sargam: 'S R G',
          westernInC: 'C D Eb',
        },
        lyricsSets: [],
        glossary: [],
        recordings: [],
        metadataSource: 'sairhythms_verified',
      },
    );

    assert.equal('ragaName' in fields, false);
    assert.equal('isNewBhajan' in fields, false);
    assert.equal(fields.bhajamiNewBhajan, true);
    assert.deepEqual(fields.raga, {
      name: 'Kafi',
      arohanam: 'S R G M P D N S',
      avarohanam: 'S N D P M G R S',
    });
    assert.deepEqual(fields.firstLineNotes, {
      sargam: 'S R G',
      westernInC: 'C D Eb',
    });
    assert.ok(Array.isArray(fields.missingFields));
  });

  it('omits disallowed id and emailNotification fields and clamps oversized strings to firestore.rules bounds', () => {
    const fields = buildRuleCompliantCorrectionFields(
      {
        id: 'corr_test_1',
        bhajanId: 'aao-aao-nandalala',
        bhajanTitle: 'A'.repeat(250),
        submissionType: 'metadata_addition',
        script: 'Roman'.repeat(15),
        originalLyrics: [],
        proposedLyrics: Array.from({ length: 220 }, (_, i) => `Line ${i + 1}`),
        proposedMetadata: {
          beat: 'B'.repeat(90),
          meaning: 'M'.repeat(2400),
          sheetMusicUrl: 'sairhythms.sathyasai.org/sheet/1',
        },
        audioSubmission: {
          url: 'youtu.be/dQw4w9WgXcQ',
          label: 'L'.repeat(250),
          sourceKind: 'external_url',
        },
        reasonOrSource: 'Verified notebook',
        submitterName: 'Devotee',
        submitterEmail: 'devotee@example.org',
        submitterUid: 'uid_123',
        status: 'pending',
        createdAt: '2026-11-24T12:00:00Z',
        emailNotification: {
          to: 'admin@example.org',
          transport: 'test',
          sentAt: '2026-11-24T12:00:00Z',
          subject: 'Subject',
        },
      },
      true,
    );

    assert.equal('id' in fields, false);
    assert.equal('emailNotification' in fields, false);
    assert.equal(fields.submitterUid, 'uid_123');
    assert.equal(Object.keys(fields).length, 22);
    assert.equal((fields.bhajanTitle as string).length, 200);
    assert.equal((fields.script as string).length, 40);
    assert.equal((fields.proposedLyrics as string[]).length, 200);
    const meta = fields.proposedMetadata as Record<string, string>;
    assert.equal(meta.beat.length, 60);
    assert.equal(meta.meaning.length, 2000);
    assert.equal(meta.sheetMusicUrl, 'https://sairhythms.sathyasai.org/sheet/1');
    const audio = fields.audioSubmission as Record<string, string>;
    assert.equal(audio.url, 'https://youtu.be/dQw4w9WgXcQ');
    assert.equal(audio.label.length, 200);
  });
});

describe('Phase 1 public catalog APIs, script inference & reject validation', () => {
  it('serves slim CatalogIndexPayload with ETag and 304 Not Modified support', async () => {
    setLocalTestEnv();
    const res1 = await getBhajansRoute(new NextRequest('http://localhost:3000/api/bhajans'));
    assert.equal(res1.status, 200);
    const etag = res1.headers.get('etag');
    assert.ok(etag);
    const body = (await res1.json()) as {
      version: number;
      entries: Array<{ id: string; searchText: string }>;
    };
    assert.ok(body.entries.length > 0);
    assert.equal(typeof body.entries[0].searchText, 'string');
    assert.equal('lyricsSets' in body.entries[0], false);

    const res304 = await getBhajansRoute(
      new NextRequest('http://localhost:3000/api/bhajans', {
        headers: { 'if-none-match': etag },
      }),
    );
    assert.equal(res304.status, 304);
  });

  it('serves single bhajan details lazily via /api/bhajans/[id] and 404 when unknown', async () => {
    setLocalTestEnv();
    const indexRes = await getBhajansRoute(new NextRequest('http://localhost:3000/api/bhajans'));
    const indexJson = (await indexRes.json()) as { entries: Array<{ id: string }> };
    const firstId = indexJson.entries[0].id;

    const okRes = await getBhajanByIdRoute(
      new NextRequest(`http://localhost:3000/api/bhajans/${encodeURIComponent(firstId)}`),
      { params: Promise.resolve({ id: firstId }) },
    );
    assert.equal(okRes.status, 200);
    const detail = (await okRes.json()) as { bhajan: Bhajan };
    assert.equal(detail.bhajan.id, firstId);

    const missRes = await getBhajanByIdRoute(
      new NextRequest('http://localhost:3000/api/bhajans/nonexistent-bhajan-xyz'),
      { params: Promise.resolve({ id: 'nonexistent-bhajan-xyz' }) },
    );
    assert.equal(missRes.status, 404);
  });

  it('returns zero-I/O readiness metadata without secrets from /api/health', async () => {
    setLocalTestEnv();
    const res = await getHealthRoute();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const json = (await res.json()) as {
      ok: boolean;
      cloudConfigured: boolean;
    };
    assert.equal(json.ok, true);
    assert.equal(json.cloudConfigured, false);
  });

  it('blocks /api/local-audio unless LOCAL_ARCHIVE_ENABLED=true', async () => {
    delete process.env.LOCAL_ARCHIVE_ENABLED;
    const res = await getLocalAudioRoute(
      new NextRequest('http://localhost:3000/api/local-audio?id=anything'),
    );
    assert.equal(res.status, 404);
  });

  it('detects 14 Unicode script kinds accurately before label fallback', () => {
    assert.equal(inferScriptKind(['आओ आओ नन्दलाला'], 'Roman'), 'devanagari');
    assert.equal(inferScriptKind(['సాయి భజన'], 'Roman'), 'telugu');
    assert.equal(inferScriptKind(['சாய் பஜன்'], 'Roman'), 'tamil');
    assert.equal(inferScriptKind(['ಸಾಯಿ ಭಜನ್'], 'Roman'), 'kannada');
    assert.equal(inferScriptKind(['സായി ഭജൻ'], 'Roman'), 'malayalam');
    assert.equal(inferScriptKind(['ساي'], 'Roman'), 'arabic');
    assert.equal(inferScriptKind(['Саи Бхаджан'], 'Roman'), 'cyrillic');
    assert.equal(inferScriptKind(['サイ・バジャン'], 'Roman'), 'japanese');
    assert.equal(inferScriptKind(['汉字'], 'Roman'), 'cjk');
    assert.equal(inferScriptKind(['Om Sai Ram'], 'Sanskrit / Hindi'), 'roman');
    assert.equal(inferScriptKind(['Om Sai Ram'], 'Tamil'), 'roman');
    assert.equal(inferScriptKind(['Om Śrī Sāī Nārāyaṇa'], 'Roman IAST'), 'roman');
  });

  it('requires a non-empty reason on reject and returns 400 when missing', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bhajami-phase1-'));
    try {
      setLocalTestEnv(tmpDir);
      const res = await patchCorrectionByIdRoute(
        new NextRequest('http://localhost:3000/api/corrections/corr_sample_001', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'reject', reviewNote: '   ' }),
        }),
        { params: Promise.resolve({ id: 'corr_sample_001' }) },
      );
      assert.equal(res.status, 400);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates uploaded audio magic bytes, streams HTTP 206 byte ranges, and supports admin respond + YouTube approval', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bhajami-upload-respond-'));
    try {
      setLocalTestEnv(tmpDir);

      // 1) Reject spoofed .mp3 without audio magic bytes
      const badForm = new FormData();
      badForm.set('file', new File([Buffer.from('not-an-mp3-payload-1234')], 'fake.mp3', { type: 'audio/mpeg' }));
      const badUploadRes = await postUploadedAudioRoute(
        new Request('http://localhost:3000/api/uploaded-audio', {
          method: 'POST',
          headers: { 'x-bhajami-universal-sairam': '1' },
          body: badForm,
        }),
      );
      assert.equal(badUploadRes.status, 400);

      // 2) Accept real ID3 MP3 signature and stream 206 Partial Content byte range
      const mp3Bytes = Buffer.concat([Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00'), Buffer.alloc(64, 0xaa)]);
      const goodForm = new FormData();
      goodForm.set('file', new File([mp3Bytes], 'test-recording.mp3', { type: 'audio/mpeg' }));
      const goodUploadRes = await postUploadedAudioRoute(
        new Request('http://localhost:3000/api/uploaded-audio', {
          method: 'POST',
          headers: { 'x-bhajami-universal-sairam': '1' },
          body: goodForm,
        }),
      );
      assert.equal(goodUploadRes.status, 201);
      const uploadedJson = (await goodUploadRes.json()) as { fileName: string; url: string };
      assert.ok(uploadedJson.url.startsWith('/api/uploaded-audio?file='));

      const rangeRes = await getUploadedAudioRoute(
        new Request(`http://localhost:3000${uploadedJson.url}`, {
          headers: { Range: 'bytes=0-15' },
        }),
      );
      assert.equal(rangeRes.status, 206);
      assert.equal(rangeRes.headers.get('Accept-Ranges'), 'bytes');
      assert.equal(rangeRes.headers.get('Content-Range'), `bytes 0-15/${mp3Bytes.length}`);
      const sliceBuf = Buffer.from(await rangeRes.arrayBuffer());
      assert.equal(sliceBuf.length, 16);

      // 3) Create a correction with a YouTube audioSubmission, respond to user, and approve
      const createdRes = await postCorrectionsRoute(
        new NextRequest('http://localhost:3000/api/corrections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bhajanId: 'aao-aao-nandalala',
            submissionType: 'metadata_addition',
            proposedMetadata: { composer: 'Community Contributor' },
            audioSubmission: {
              url: 'https://youtu.be/dQw4w9WgXcQ',
              label: 'YouTube live recording',
            },
            universalSairam: true,
          }),
        }),
      );
      assert.equal(createdRes.status, 201);
      const createdJson = (await createdRes.json()) as { correction: { id: string } };
      const corrId = createdJson.correction.id;

      // Blank message returns 400
      const emptyRespondRes = await patchCorrectionByIdRoute(
        new NextRequest(`http://localhost:3000/api/corrections/${corrId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'respond', reviewNote: '  ' }),
        }),
        { params: Promise.resolve({ id: corrId }) },
      );
      assert.equal(emptyRespondRes.status, 400);

      // Valid response updates reviewNote while keeping pending status
      const respondRes = await patchCorrectionByIdRoute(
        new NextRequest(`http://localhost:3000/api/corrections/${corrId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'respond',
            reviewNote: 'Thank you! Checking recording quality before publishing.',
          }),
        }),
        { params: Promise.resolve({ id: corrId }) },
      );
      assert.equal(respondRes.status, 200);
      const respondedJson = (await respondRes.json()) as {
        correction: { status: string; reviewNote?: string };
      };
      assert.equal(respondedJson.correction.status, 'pending');
      assert.equal(
        respondedJson.correction.reviewNote,
        'Thank you! Checking recording quality before publishing.',
      );

      // Approving attaches YouTube recording with extracted youtubeVideoId + embeddable=true
      const approveRes = await patchCorrectionByIdRoute(
        new NextRequest(`http://localhost:3000/api/corrections/${corrId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'approve', reviewNote: 'Added to catalog.' }),
        }),
        { params: Promise.resolve({ id: corrId }) },
      );
      assert.equal(approveRes.status, 200);
      const approvedJson = (await approveRes.json()) as {
        correction: { status: string };
      };
      assert.equal(approvedJson.correction.status, 'approved');

      const updatedBhajanRes = await getBhajanByIdRoute(
        new NextRequest('http://localhost:3000/api/bhajans/aao-aao-nandalala'),
        { params: Promise.resolve({ id: 'aao-aao-nandalala' }) },
      );
      assert.equal(updatedBhajanRes.status, 200);
      const updatedDetail = (await updatedBhajanRes.json()) as { bhajan: Bhajan };
      assert.ok(
        updatedDetail.bhajan.recordings.some(
          (rec) => rec.youtubeVideoId === 'dQw4w9WgXcQ' && rec.embeddable === true,
        ),
      );

      // 4) Bare YouTube domain normalizes to https:// (201) while malformed URL returns 400
      const bareUrlRes = await postCorrectionsRoute(
        new NextRequest('http://localhost:3000/api/corrections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            submissionType: 'new_bhajan',
            bhajanTitle: 'Bare Domain YouTube Song',
            proposedLyrics: ['Om Sai Ram', 'Jaya Sai Ram'],
            audioSubmission: {
              url: 'youtu.be/dQw4w9WgXcQ',
              label: 'YouTube recording',
            },
            universalSairam: true,
          }),
        }),
      );
      assert.equal(bareUrlRes.status, 201);
      const bareJson = (await bareUrlRes.json()) as {
        correction: { audioSubmission?: { url: string } };
      };
      assert.equal(bareJson.correction.audioSubmission?.url, 'https://youtu.be/dQw4w9WgXcQ');

      const badUrlRes = await postCorrectionsRoute(
        new NextRequest('http://localhost:3000/api/corrections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            submissionType: 'new_bhajan',
            bhajanTitle: 'Bad Audio URL Song',
            proposedLyrics: ['Om Sai Ram'],
            audioSubmission: {
              url: 'not a url',
              label: 'Invalid URL',
            },
            universalSairam: true,
          }),
        }),
      );
      assert.equal(badUrlRes.status, 400);

      // 5) Approval with blank reviewNote sets canned Sairam message & hides approver email; respond sends neutral note email
      const signedSubRes = await postCorrectionsRoute(
        new NextRequest('http://localhost:3000/api/corrections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            submissionType: 'new_bhajan',
            bhajanTitle: 'Radha Nache Gopi Nache',
            proposedLyrics: ['Radha Nache Gopi Nache'],
            submitterName: 'Devotee',
            submitterEmail: 'devotee@example.org',
            submitterUid: 'uid_devotee_1',
            reasonOrSource: 'Submitted via bhaJamISai',
          }),
        }),
      );
      assert.equal(signedSubRes.status, 201);
      const signedSubJson = (await signedSubRes.json()) as { correction: { id: string } };
      const signedId = signedSubJson.correction.id;

      const neutralRespondRes = await patchCorrectionByIdRoute(
        new NextRequest(`http://localhost:3000/api/corrections/${signedId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'respond',
            reviewNote: 'Thank you for sharing this recording.',
            reviewerEmail: 'pschax@gmail.com',
          }),
        }),
        { params: Promise.resolve({ id: signedId }) },
      );
      assert.equal(neutralRespondRes.status, 200);

      const blankApproveRes = await patchCorrectionByIdRoute(
        new NextRequest(`http://localhost:3000/api/corrections/${signedId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'approve',
            reviewNote: '   ',
            reviewerEmail: 'pschax@gmail.com',
          }),
        }),
        { params: Promise.resolve({ id: signedId }) },
      );
      assert.equal(blankApproveRes.status, 200);
      const blankApproveJson = (await blankApproveRes.json()) as {
        correction: { status: string; reviewNote?: string };
      };
      assert.equal(blankApproveJson.correction.status, 'approved');
      assert.equal(blankApproveJson.correction.reviewNote, DEFAULT_APPROVAL_MESSAGE);

      const outbox = listOutboxEmails().filter((m) => m.correctionId === signedId);
      const respondEmail = outbox.find((m) => m.subject.includes('Note on your submission'));
      assert.ok(respondEmail);
      assert.equal(respondEmail.htmlBody.includes('More Information Requested'), false);
      assert.equal(respondEmail.htmlBody.includes('Note from the bhaJamISai Team'), true);
      assert.equal(respondEmail.textBody.includes('pschax@gmail.com'), false);
      assert.equal(respondEmail.htmlBody.includes('pschax@gmail.com'), false);

      const approvalEmail = outbox.find((m) => m.subject.includes('Approved:'));
      assert.ok(approvalEmail);
      assert.equal(approvalEmail.textBody.includes(DEFAULT_APPROVAL_MESSAGE), true);
      assert.equal(approvalEmail.htmlBody.includes(DEFAULT_APPROVAL_MESSAGE), true);
      assert.equal(approvalEmail.textBody.includes('pschax@gmail.com'), false);
      assert.equal(approvalEmail.htmlBody.includes('pschax@gmail.com'), false);

      assert.equal(PUBLIC_FROM_EMAIL, 'admin@bhajamisai.app');
      const defaultFrom = resolveOutboundFromHeader();
      assert.equal(defaultFrom.includes('admin@bhajamisai.app'), true);
      assert.equal(defaultFrom.includes('pschax@gmail.com'), false);

      // 6) Instant Web Admin transliteration helper verifies Devanagari, skips human-curated sets, and handles 402 safely
      const romanLines = [
        'Hey Jagatbandho Hey Jagannatha Parthipuri Bhagawan',
        'Daya Karo Mein Sharan Tumhaari Sathya Sai Bhagawan',
      ];
      const goodDeva = [
        'हे जगत्बन्धो हे जगन्नाथ पार्थिपुरि भगवान्',
        'दया करो मे शरण तुम्हारी सत्य साइ भगवान्',
      ];
      assert.equal(computeTranslitSourceHash(romanLines).length, 12);
      const swaroopCheck = verifyDevanagariLines(
        ['Gnana Pradayini Jyothi Swaroopini', 'Omkara Roopini Hey Sai Roopini'],
        ['ज्ञान प्रदायिनि ज्योति स्वरूपिणि', 'ओंकार रूपिणि हे साइ रूपिणि'],
      );
      assert.equal(swaroopCheck.ok, true, swaroopCheck.reason);

      let capturedRequestBody: Record<string, unknown> | null = null;
      const instantOk = await maybeAutoTransliterateLyricsSets({
        bhajanId: 'hey-jagatbandho-hey-jagannatha-parthipuri-bhagawan',
        title: 'Hey Jagatbandho Hey Jagannatha Parthipuri Bhagawan',
        language: 'Sanskrit / Hindi',
        lyricsSets: [{ language: 'Sanskrit / Hindi', script: 'roman', lines: romanLines }],
        apiKey: 'test-gemini-key',
        fetchImpl: (async (_url, init) => {
          capturedRequestBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
          return new Response(
            JSON.stringify({
              steps: [
                {
                  type: 'model_output',
                  content: [
                    {
                      type: 'text',
                      text: JSON.stringify({
                        results: [
                          {
                            id: 'hey-jagatbandho-hey-jagannatha-parthipuri-bhagawan',
                            lines: goodDeva,
                          },
                        ],
                      }),
                    },
                  ],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }) as typeof fetch,
      });
      assert.equal(instantOk.transliterated, true);
      assert.equal(instantOk.lyricsSets.length, 2);
      assert.equal(instantOk.lyricsSets[1].script, 'devanagari');
      assert.equal(instantOk.lyricsSets[1].source, 'ai_transliterated');
      assert.equal(instantOk.lyricsSets[1].sourceHash, computeTranslitSourceHash(romanLines));
      assert.equal(capturedRequestBody?.['model'], 'gemini-3.8-flash');
      assert.equal(
        (capturedRequestBody?.['generation_config'] as Record<string, unknown> | undefined)?.[
          'thinking_level'
        ],
        'medium',
      );
      assert.equal('response_mime_type' in (capturedRequestBody ?? {}), false);

      // Human Devanagari already present -> skip network call completely
      const skippedHuman = await maybeAutoTransliterateLyricsSets({
        bhajanId: 'b-curated',
        title: 'Curated',
        language: 'Sanskrit / Hindi',
        lyricsSets: [
          { language: 'Sanskrit / Hindi', script: 'roman', lines: romanLines },
          { language: 'Devanagari', script: 'devanagari', lines: goodDeva, source: 'curated' },
        ],
        apiKey: 'test-gemini-key',
        fetchImpl: (async () => {
          throw new Error('Should not call API when curated Devanagari exists');
        }) as typeof fetch,
      });
      assert.equal(skippedHuman.transliterated, false);
      assert.equal(skippedHuman.reason, 'human_devanagari_exists');

      // HTTP 402 billing exhaustion fails gracefully without throwing
      const fallback402 = await maybeAutoTransliterateLyricsSets({
        bhajanId: 'b-402',
        title: 'Quota Fail',
        language: 'Sanskrit / Hindi',
        lyricsSets: [{ language: 'Sanskrit / Hindi', script: 'roman', lines: romanLines }],
        apiKey: 'test-gemini-key',
        fetchImpl: (async () =>
          new Response(JSON.stringify({ error: { code: 'payment_required' } }), {
            status: 402,
          })) as typeof fetch,
      });
      assert.equal(fallback402.transliterated, false);
      assert.equal(fallback402.lyricsSets.length, 1);

      // 6b) Script-scoped "Suggest fix" (Devanagari & derived Telugu) diffs against target script & preserves Roman on approval
      // Step 1: Suggest Devanagari when only Roman exists -> originalLyrics must be [] (never Roman fallback)
      const fixDevaRes = await postCorrectionsRoute(
        new NextRequest('http://localhost:3000/api/corrections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bhajanId: 'aao-aao-nandalala',
            submissionType: 'alternate_lyrics',
            script: 'Devanagari',
            proposedLyrics: ['आओ आओ नन्दलाला (संशोधित)'],
            reasonOrSource: 'Fixed Devanagari spelling',
            universalSairam: true,
          }),
        }),
      );
      assert.equal(fixDevaRes.status, 201);
      const fixDevaJson = (await fixDevaRes.json()) as {
        correction: { id: string; originalLyrics: string[] };
      };
      assert.deepEqual(fixDevaJson.correction.originalLyrics, []);

      const approveDevaRes = await patchCorrectionByIdRoute(
        new NextRequest(`http://localhost:3000/api/corrections/${fixDevaJson.correction.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'approve', reviewNote: 'Curated Devanagari' }),
        }),
        { params: Promise.resolve({ id: fixDevaJson.correction.id }) },
      );
      assert.equal(approveDevaRes.status, 200);

      // Step 2: Now that Devanagari exists, suggesting a Telugu fix diffs against derived Telugu (never Roman!)
      const derivedTeluguRes = await postCorrectionsRoute(
        new NextRequest('http://localhost:3000/api/corrections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bhajanId: 'aao-aao-nandalala',
            submissionType: 'alternate_lyrics',
            script: 'Telugu',
            proposedLyrics: ['ఆఓ ఆఓ నందలాలా'],
            reasonOrSource: 'Fixed Telugu vowel',
            universalSairam: true,
          }),
        }),
      );
      assert.equal(derivedTeluguRes.status, 201);
      const derivedTeluguJson = (await derivedTeluguRes.json()) as {
        correction: { id: string; script?: string; originalLyrics: string[] };
      };
      assert.equal(derivedTeluguJson.correction.script, 'Telugu');
      assert.ok(
        derivedTeluguJson.correction.originalLyrics.length > 0 &&
          /[\u0C00-\u0C7F]/.test(derivedTeluguJson.correction.originalLyrics.join('\n')),
        'Expected originalLyrics to contain derived Telugu script, never Roman fallback',
      );
      assert.equal(
        derivedTeluguJson.correction.originalLyrics.some((l) => /Aao Aao Nandalala/i.test(l)),
        false,
      );

      // Approving Telugu fix adds curated Telugu without removing/overwriting Roman or Devanagari
      const approveTeluguRes = await patchCorrectionByIdRoute(
        new NextRequest(`http://localhost:3000/api/corrections/${derivedTeluguJson.correction.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'approve', reviewNote: 'Curated Telugu' }),
        }),
        { params: Promise.resolve({ id: derivedTeluguJson.correction.id }) },
      );
      assert.equal(approveTeluguRes.status, 200);

      const afterScriptsRes = await getBhajanByIdRoute(
        new Request('http://localhost:3000/api/bhajans/aao-aao-nandalala'),
        { params: Promise.resolve({ id: 'aao-aao-nandalala' }) },
      );
      assert.equal(afterScriptsRes.status, 200);
      const afterScriptsJson = (await afterScriptsRes.json()) as {
        bhajan: { lyricsSets: Array<{ script: string; source?: string; lines: string[] }> };
      };
      assert.equal(afterScriptsJson.bhajan.lyricsSets[0].script, 'roman');
      assert.ok(afterScriptsJson.bhajan.lyricsSets[0].lines.some((l) => /Nandalala/i.test(l)));
      const devaSetsAfter = afterScriptsJson.bhajan.lyricsSets.filter((s) => s.script === 'devanagari');
      assert.equal(devaSetsAfter.length, 1);
      assert.equal(devaSetsAfter[0].source, 'curated');
      assert.deepEqual(devaSetsAfter[0].lines, ['आओ आओ नन्दलाला (संशोधित)']);
      const teSetsAfter = afterScriptsJson.bhajan.lyricsSets.filter((s) => s.script === 'telugu');
      assert.equal(teSetsAfter.length, 1);
      assert.equal(teSetsAfter[0].source, 'curated');
      assert.deepEqual(teSetsAfter[0].lines, ['ఆఓ ఆఓ నందలాలా']);

      // 6c) Multi-language transliteration scope: Tamil/Telugu accepted, English/Spanish skipped, Japanese instant supported
      const tamilInstantOk = await maybeAutoTransliterateLyricsSets({
        bhajanId: 'b-tamil-1',
        title: 'Adi Mudalvane',
        language: 'Tamil',
        lyricsSets: [{ language: 'Tamil', script: 'roman', lines: romanLines }],
        apiKey: 'test-gemini-key',
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({
              steps: [
                {
                  type: 'model_output',
                  content: [
                    {
                      type: 'text',
                      text: JSON.stringify({
                        results: [{ id: 'b-tamil-1', lines: goodDeva }],
                      }),
                    },
                  ],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )) as typeof fetch,
      });
      assert.equal(tamilInstantOk.transliterated, true);
      assert.equal(tamilInstantOk.lyricsSets[1].script, 'devanagari');
      assert.equal(tamilInstantOk.lyricsSets[1].language, 'Devanagari');

      const englishSkipped = await maybeAutoTransliterateLyricsSets({
        bhajanId: 'b-english-1',
        title: 'Love All Serve All',
        language: 'English',
        lyricsSets: [{ language: 'English', script: 'roman', lines: ['Love All Serve All', 'Help Ever Hurt Never'] }],
        apiKey: 'test-gemini-key',
        fetchImpl: (async () => {
          throw new Error('Should not call API for English bhajans');
        }) as typeof fetch,
      });
      assert.equal(englishSkipped.transliterated, false);
      assert.equal(englishSkipped.reason, 'non_translit_language');

      const spanishSkipped = await maybeAutoTransliterateLyricsSets({
        bhajanId: 'b-spanish-1',
        title: 'Dios Es Amor',
        language: 'Spanish',
        lyricsSets: [{ language: 'Spanish', script: 'roman', lines: ['¡Señor Sai, tú eres mi luz!', 'Corazón de compasión'] }],
        apiKey: 'test-gemini-key',
        fetchImpl: (async () => {
          throw new Error('Should not call API for Spanish bhajans');
        }) as typeof fetch,
      });
      assert.equal(spanishSkipped.transliterated, false);
      assert.equal(spanishSkipped.reason, 'non_translit_language');

      const jpRoman = ['Heiwa no hikari yo', 'Kokoro ni Sai wo'];
      const jpLines = ['平和の光よ', '心にサイを'];
      assert.equal(verifyJapaneseLines(jpRoman, jpLines).ok, true);
      const jpInstantOk = await maybeAutoTransliterateLyricsSets({
        bhajanId: 'b-jp-1',
        title: 'Heiwa No Hikari',
        language: 'Japanese',
        lyricsSets: [{ language: 'Japanese', script: 'roman', lines: jpRoman }],
        apiKey: 'test-gemini-key',
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({
              steps: [
                {
                  type: 'model_output',
                  content: [
                    {
                      type: 'text',
                      text: JSON.stringify({
                        results: [{ id: 'b-jp-1', lines: jpLines }],
                      }),
                    },
                  ],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )) as typeof fetch,
      });
      assert.equal(jpInstantOk.transliterated, true);
      assert.equal(jpInstantOk.lyricsSets[1].script, 'japanese');
      assert.equal(jpInstantOk.lyricsSets[1].language, 'Japanese (日本語)');

      // 7) Multi-select Radio filter: OR within a row, AND across rows
      const multiEntries: BhajanIndexEntry[] = [
        {
          id: 'shiva-fast-sanskrit',
          slug: 'shiva-fast-sanskrit',
          title: 'Shiva Fast Sanskrit',
          searchText: 'shiva',
          phoneticTokens: [],
          lyricsMissing: false,
          matchStatus: 'verified',
          missingFields: [],
          recordingCount: 1,
          metadataSource: 'sairhythms_verified',
          deity: 'Shiva',
          tempo: 'Fast',
          language: 'Sanskrit / Hindi',
          ragaName: 'Bhoop',
        },
        {
          id: 'rama-medfast-telugu',
          slug: 'rama-medfast-telugu',
          title: 'Rama MedFast Telugu',
          searchText: 'rama',
          phoneticTokens: [],
          lyricsMissing: false,
          matchStatus: 'verified',
          missingFields: [],
          recordingCount: 1,
          metadataSource: 'sairhythms_verified',
          deity: 'Rama',
          tempo: 'Medium Fast',
          language: 'Telugu',
          ragaName: 'Yaman',
        },
        {
          id: 'devi-fast-sanskrit',
          slug: 'devi-fast-sanskrit',
          title: 'Devi Fast Sanskrit',
          searchText: 'devi',
          phoneticTokens: [],
          lyricsMissing: false,
          matchStatus: 'verified',
          missingFields: [],
          recordingCount: 1,
          metadataSource: 'sairhythms_verified',
          deity: 'Devi',
          tempo: 'Fast',
          language: 'Sanskrit / Hindi',
          ragaName: 'Bhoop',
        },
        {
          id: 'rama-slow-sanskrit',
          slug: 'rama-slow-sanskrit',
          title: 'Rama Slow Sanskrit',
          searchText: 'rama',
          phoneticTokens: [],
          lyricsMissing: false,
          matchStatus: 'verified',
          missingFields: [],
          recordingCount: 1,
          metadataSource: 'sairhythms_verified',
          deity: 'Rama',
          tempo: 'Slow',
          language: 'Sanskrit / Hindi',
          ragaName: 'Bhoop',
        },
      ];
      const orWithinDeity = buildStreamQueue(multiEntries, {
        mode: 'discovery',
        likedIds: [],
        languageFilter: 'all',
        deityFilters: ['Shiva', 'Rama'],
        seed: 1,
      }).map((e) => e.id);
      assert.deepEqual(
        orWithinDeity.sort(),
        ['rama-medfast-telugu', 'rama-slow-sanskrit', 'shiva-fast-sanskrit'],
      );

      const andAcrossRows = buildStreamQueue(multiEntries, {
        mode: 'discovery',
        likedIds: [],
        deityFilters: ['Shiva', 'Rama'],
        tempoFilters: ['Fast', 'Medium Fast'],
        languageFilters: ['sanskrit_hindi', 'telugu'],
        seed: 1,
      }).map((e) => e.id);
      assert.deepEqual(
        andAcrossRows.sort(),
        ['rama-medfast-telugu', 'shiva-fast-sanskrit'],
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('converts photos into light/dark theme alpha masks and enforces admin auth on custom sketch upload/delete', async () => {
    // 1) Pure pixel conversion smoke check (both photo and line_sketch modes)
    const size = 64;
    const rgba = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const i = (y * size + x) * 4;
        const inSubject = x >= 20 && x <= 44 && y >= 14 && y <= 50;
        const v = inSubject ? 36 : 248;
        rgba[i] = v;
        rgba[i + 1] = v;
        rgba[i + 2] = v;
        rgba[i + 3] = 255;
      }
    }
    const photoMasks = computeSketchAlphaMaps(rgba, size, DEFAULT_SKETCH_CONVERSION_OPTIONS);
    const lineMasks = computeSketchAlphaMaps(rgba, size, {
      ...DEFAULT_SKETCH_CONVERSION_OPTIONS,
      inputMode: 'line_sketch',
    });
    assert.equal(photoMasks.lightAlpha.length, size * size);
    assert.equal(photoMasks.darkAlpha.length, size * size);
    assert.ok(photoMasks.lightAlpha.some((v) => v > 20));
    assert.ok(lineMasks.lightAlpha.some((v) => v > 50));
    assert.ok(lineMasks.darkAlpha.some((v) => v > 20));

    // 1b) Non-square letterboxed contentRect melts all 4 edges + corners cleanly to 0 in light & dark masks
    const boxedRgba = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const i = (y * size + x) * 4;
        const onBoxBorder =
          x >= 12 &&
          x < 52 &&
          y >= 12 &&
          y < 52 &&
          (x === 12 || x === 51 || y === 12 || y === 51);
        const inCore = x >= 24 && x <= 40 && y >= 24 && y <= 40;
        const v = onBoxBorder || inCore ? 24 : 245;
        boxedRgba[i] = v;
        boxedRgba[i + 1] = v;
        boxedRgba[i + 2] = v;
        boxedRgba[i + 3] = 255;
      }
    }
    const meltedMasks = computeSketchAlphaMaps(boxedRgba, size, {
      ...DEFAULT_SKETCH_CONVERSION_OPTIONS,
      inputMode: 'line_sketch',
      contentRect: { x: 12, y: 12, width: 40, height: 40 },
    });
    for (let p = 12; p < 52; p += 1) {
      assert.equal(meltedMasks.lightAlpha[12 * size + p], 0);
      assert.equal(meltedMasks.lightAlpha[51 * size + p], 0);
      assert.equal(meltedMasks.lightAlpha[p * size + 12], 0);
      assert.equal(meltedMasks.lightAlpha[p * size + 51], 0);
      assert.equal(meltedMasks.darkAlpha[12 * size + p], 0);
      assert.equal(meltedMasks.darkAlpha[51 * size + p], 0);
      assert.equal(meltedMasks.darkAlpha[p * size + 12], 0);
      assert.equal(meltedMasks.darkAlpha[p * size + 51], 0);
    }
    const coreInteriorInk = meltedMasks.lightAlpha[32 * size + 32];
    assert.ok(coreInteriorInk > 60, `Expected interior ink > 60, got ${coreInteriorInk}`);

    // Minimal valid 1x1 PNG buffer
    const tinyPng = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex',
    );

    // 2) Rejects unauthenticated POST / DELETE when cloud config is active
    delete process.env.DISABLE_CLOUD_FIRESTORE_SYNC;
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
      project_id: 'saibhajanverse',
      client_email: 'test@saibhajanverse.iam.gserviceaccount.com',
      private_key: 'fake-key',
    });
    const unauthFd = new FormData();
    unauthFd.set('label', 'Test Portrait');
    unauthFd.set('lightMask', new File([tinyPng], 'light.png', { type: 'image/png' }));
    unauthFd.set('darkMask', new File([tinyPng], 'dark.png', { type: 'image/png' }));

    const unauthPost = await postAdminSketchRoute(
      new NextRequest('http://localhost:3000/api/admin/sketches', {
        method: 'POST',
        body: unauthFd,
      }),
    );
    assert.equal(unauthPost.status, 401);

    const unauthDelete = await deleteAdminSketchRoute(
      new NextRequest('http://localhost:3000/api/admin/sketches?id=custom-test-123abc', {
        method: 'DELETE',
      }),
    );
    assert.equal(unauthDelete.status, 401);

    // 3) Local zero-credential roundtrip under isolated BHAJAMI_DATA_DIR
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bhajami-sketch-test-'));
    try {
      delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
      process.env.DISABLE_CLOUD_FIRESTORE_SYNC = '1';
      process.env.BHAJAMI_DATA_DIR = tmpDir;
      invalidateSketchStoreCache();

      const fd = new FormData();
      fd.set('label', 'Darshan Blessing Portrait');
      fd.set('lightMask', new File([tinyPng], 'light.png', { type: 'image/png' }));
      fd.set('darkMask', new File([tinyPng], 'dark.png', { type: 'image/png' }));

      const createRes = await postAdminSketchRoute(
        new NextRequest('http://localhost:3000/api/admin/sketches', {
          method: 'POST',
          body: fd,
        }),
      );
      assert.equal(createRes.status, 201);
      const createJson = (await createRes.json()) as {
        sketch: { id: string; label: string; lightUrl: string; darkUrl: string; source: string };
        total: number;
      };
      assert.equal(createJson.sketch.source, 'custom');
      assert.equal(createJson.sketch.label, 'Darshan Blessing Portrait');
      assert.equal(createJson.total, 15);

      const listRes = await getPublicSketchesRoute(new NextRequest('http://localhost:3000/api/sketches'));
      assert.equal(listRes.status, 200);
      const listJson = (await listRes.json()) as {
        total: number;
        builtinCount: number;
        customCount: number;
        sketches: Array<{ id: string }>;
      };
      assert.equal(listJson.builtinCount, 14);
      assert.equal(listJson.customCount, 1);
      assert.equal(listJson.total, 15);
      assert.ok(listJson.sketches.some((s) => s.id === createJson.sketch.id));

      // Verify manifest rev cache-buster support (&v=2)
      const manifestPath = path.join(tmpDir, 'custom-sketches.json');
      const manifestData = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as {
        version: number;
        updatedAt: string;
        items: Array<{ id: string; rev?: number; lightUrl: string; darkUrl: string }>;
      };
      manifestData.items = manifestData.items.map((item) => ({ ...item, rev: 2 }));
      fs.writeFileSync(manifestPath, `${JSON.stringify(manifestData, null, 2)}\n`, 'utf-8');
      invalidateSketchStoreCache();

      const revListRes = await getPublicSketchesRoute(new NextRequest('http://localhost:3000/api/sketches'));
      assert.equal(revListRes.status, 200);
      const revListJson = (await revListRes.json()) as {
        sketches: Array<{ id: string; rev?: number; lightUrl: string; darkUrl: string }>;
      };
      const revItem = revListJson.sketches.find((s) => s.id === createJson.sketch.id);
      assert.ok(revItem);
      assert.equal(revItem.rev, 2);
      assert.equal(revItem.lightUrl.endsWith('&v=2'), true);
      assert.equal(revItem.darkUrl.endsWith('&v=2'), true);
      assert.equal(isSafeSketchMaskUrl(revItem.lightUrl), true);
      assert.equal(isSafeSketchMaskUrl(revItem.darkUrl), true);

      for (const variant of ['light', 'dark'] as const) {
        const assetRes = await getSketchAssetRoute(
          new NextRequest(
            `http://localhost:3000/api/sketches/asset?id=${encodeURIComponent(createJson.sketch.id)}&variant=${variant}`,
          ),
        );
        assert.equal(assetRes.status, 200);
        assert.equal(assetRes.headers.get('content-type'), 'image/png');
        const assetBuf = Buffer.from(await assetRes.arrayBuffer());
        assert.deepEqual(assetBuf, tinyPng);
      }

      // Batch-save deity tags for both custom and built-in portraits
      const patchTagsRes = await patchAdminSketchesRoute(
        new NextRequest('http://localhost:3000/api/admin/sketches', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            updates: {
              [createJson.sketch.id]: ['Sai', 'Krishna'],
              '01-krishna-idol': ['krishna', 'Sai'],
            },
          }),
        }),
      );
      assert.equal(patchTagsRes.status, 200);
      const patchTagsJson = (await patchTagsRes.json()) as {
        ok: boolean;
        updatedCount: number;
        sketches: Array<{ id: string; deityTags?: string[] }>;
      };
      assert.equal(patchTagsJson.ok, true);
      assert.equal(patchTagsJson.updatedCount, 2);

      // Persists across cache clear and GET /api/sketches reload
      invalidateSketchStoreCache();
      const taggedListRes = await getPublicSketchesRoute(new NextRequest('http://localhost:3000/api/sketches'));
      assert.equal(taggedListRes.status, 200);
      const taggedListJson = (await taggedListRes.json()) as {
        sketches: Array<{ id: string; deityTags?: string[] }>;
      };
      const taggedCustom = taggedListJson.sketches.find((s) => s.id === createJson.sketch.id);
      const taggedBuiltin = taggedListJson.sketches.find((s) => s.id === '01-krishna-idol');
      assert.deepEqual(taggedCustom?.deityTags, ['Sai', 'Krishna']);
      assert.deepEqual(taggedBuiltin?.deityTags, ['Krishna', 'Sai']);

      // Clearing tags ([]) returns a portrait to Untagged (deityTags omitted)
      const clearTagsRes = await patchAdminSketchesRoute(
        new NextRequest('http://localhost:3000/api/admin/sketches', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            updates: {
              [createJson.sketch.id]: [],
            },
          }),
        }),
      );
      assert.equal(clearTagsRes.status, 200);
      invalidateSketchStoreCache();
      const afterClearRes = await getPublicSketchesRoute(new NextRequest('http://localhost:3000/api/sketches'));
      const afterClearJson = (await afterClearRes.json()) as {
        sketches: Array<{ id: string; deityTags?: string[] }>;
      };
      const clearedCustom = afterClearJson.sketches.find((s) => s.id === createJson.sketch.id);
      assert.equal(clearedCustom?.deityTags, undefined);
      assert.equal('deityTags' in (clearedCustom ?? {}), false);

      // Rejects invalid sketch ID on DELETE
      const deleteInvalidRes = await deleteAdminSketchRoute(
        new NextRequest('http://localhost:3000/api/admin/sketches?id=BAD%20ID!', {
          method: 'DELETE',
        }),
      );
      assert.equal(deleteInvalidRes.status, 400);

      // Can remove built-in portrait from active pool without deleting git files
      const deleteBuiltinRes = await deleteAdminSketchRoute(
        new NextRequest('http://localhost:3000/api/admin/sketches?id=01-krishna-idol', {
          method: 'DELETE',
        }),
      );
      assert.equal(deleteBuiltinRes.status, 200);
      const deleteBuiltinJson = (await deleteBuiltinRes.json()) as { ok: boolean; total: number };
      assert.equal(deleteBuiltinJson.ok, true);
      assert.equal(deleteBuiltinJson.total, 14);

      invalidateSketchStoreCache();
      const afterBuiltinDeleteRes = await getPublicSketchesRoute(new NextRequest('http://localhost:3000/api/sketches'));
      const afterBuiltinDeleteJson = (await afterBuiltinDeleteRes.json()) as {
        builtinCount: number;
        customCount: number;
        total: number;
        sketches: Array<{ id: string }>;
      };
      assert.equal(afterBuiltinDeleteJson.builtinCount, 13);
      assert.equal(afterBuiltinDeleteJson.customCount, 1);
      assert.equal(afterBuiltinDeleteJson.total, 14);
      assert.equal(
        afterBuiltinDeleteJson.sketches.some((s) => s.id === '01-krishna-idol'),
        false,
      );

      // Can delete uploaded custom sketch
      const deleteRes = await deleteAdminSketchRoute(
        new NextRequest(
          `http://localhost:3000/api/admin/sketches?id=${encodeURIComponent(createJson.sketch.id)}`,
          { method: 'DELETE' },
        ),
      );
      assert.equal(deleteRes.status, 200);
      const deleteJson = (await deleteRes.json()) as { ok: boolean; total: number };
      assert.equal(deleteJson.ok, true);
      assert.equal(deleteJson.total, 13);
    } finally {
      invalidateSketchStoreCache();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Phase 1 security lockdown, rate limits, Turnstile, feedback & SHA-256 index sync', () => {
  it('extracts real client IP from GFE X-Forwarded-For without trusting spoofed leftmost headers', () => {
    const reqGfe = new Request('https://bhajamisai.app/api/feedback', {
      headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.55, 34.117.1.10' },
    });
    assert.equal(extractClientIp(reqGfe), '203.0.113.55');

    const reqTwoHop = new Request('https://bhajamisai.app/api/feedback', {
      headers: { 'x-forwarded-for': '198.51.100.7, 34.117.1.10' },
    });
    assert.equal(extractClientIp(reqTwoHop), '198.51.100.7');

    const reqSingle = new Request('https://bhajamisai.app/api/feedback', {
      headers: { 'x-forwarded-for': '192.0.2.88' },
    });
    assert.equal(extractClientIp(reqSingle), '192.0.2.88');
  });

  it('enforces sliding-window rate limits and bounded LRU eviction', () => {
    const limiter = new BoundedRateLimiter({
      maxRequests: 2,
      windowMs: 10_000,
      maxKeys: 100,
    });
    assert.equal(limiter.checkAndRecord('ip-1', 1000).allowed, true);
    assert.equal(limiter.checkAndRecord('ip-1', 2000).allowed, true);
    const blocked = limiter.checkAndRecord('ip-1', 3000);
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSec >= 1);

    // LRU cap stays <= 100 keys even after 115 distinct keys
    for (let i = 0; i < 115; i++) {
      limiter.checkAndRecord(`ip-lru-${i}`, 3100 + i);
    }
    assert.equal(limiter.size, 100);

    // After window elapses, requests are allowed again
    assert.equal(limiter.checkAndRecord('ip-1', 15_000).allowed, true);
  });

  it('skips Turnstile when unconfigured and verifies tokens when TURNSTILE_SECRET_KEY is set', async () => {
    delete process.env.TURNSTILE_SECRET_KEY;
    const skipped = await verifyTurnstileToken({ token: null, remoteIp: '203.0.113.55' });
    assert.equal(skipped.ok, true);
    assert.equal(skipped.skipped, true);

    process.env.TURNSTILE_SECRET_KEY = 'secret-test-key';
    const missing = await verifyTurnstileToken({ token: '', remoteIp: '203.0.113.55' });
    assert.equal(missing.ok, false);

    const passed = await verifyTurnstileToken({
      token: 'valid-token',
      remoteIp: '203.0.113.55',
      fetchImpl: async () =>
        new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
    assert.equal(passed.ok, true);
    assert.equal(passed.skipped, undefined);

    const rejected = await verifyTurnstileToken({
      token: 'bad-token',
      remoteIp: '203.0.113.55',
      fetchImpl: async () =>
        new Response(JSON.stringify({ success: false, 'error-codes': ['invalid-input-response'] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
    assert.equal(rejected.ok, false);
  });

  it('locks down POST /api/share/playlists (401 unauthenticated in cloud mode, 413 >10 KB)', async () => {
    setCloudTestEnv();
    const unauthRes = await postSharePlaylistRoute(
      new NextRequest('http://localhost:3000/api/share/playlists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Unauth Share',
          items: [{ bhajanId: 'aao-aao-nandalala' }],
        }),
      }),
    );
    assert.equal(unauthRes.status, 401);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bhajami-share-size-'));
    try {
      setLocalTestEnv(tmpDir);
      const hugePayload = JSON.stringify({
        title: 'Big Share',
        items: [{ bhajanId: 'aao-aao-nandalala', titleFallback: 'X'.repeat(12_000) }],
      });
      const tooLargeRes = await postSharePlaylistRoute(
        new NextRequest('http://localhost:3000/api/share/playlists', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-bhajami-local-uid': 'share-size-tester',
          },
          body: hugePayload,
        }),
      );
      assert.equal(tooLargeRes.status, 413);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('requires CRON_SECRET or admin token for POST /api/cron/flush-index in cloud mode', async () => {
    setCloudTestEnv();
    process.env.CRON_SECRET = 'super-secret-cron-token-123';

    const unauthRes = await postCronFlushIndexRoute(
      new NextRequest('http://localhost:3000/api/cron/flush-index', { method: 'POST' }),
    );
    assert.equal(unauthRes.status, 401);

    const badSecretRes = await postCronFlushIndexRoute(
      new NextRequest('http://localhost:3000/api/cron/flush-index', {
        method: 'POST',
        headers: { Authorization: 'Bearer wrong-secret' },
      }),
    );
    assert.equal(badSecretRes.status, 401);

    setLocalTestEnv();
    const okRes = await postCronFlushIndexRoute(
      new NextRequest('http://localhost:3000/api/cron/flush-index', {
        method: 'POST',
        headers: { Authorization: 'Bearer super-secret-cron-token-123' },
      }),
    );
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as { ok: boolean; outcome: { mode: string } };
    assert.equal(okJson.ok, true);
    assert.ok(typeof okJson.outcome.mode === 'string');
  });

  it('validates, strips PII from, persists, and rate-limits POST /api/feedback (and guards GET /api/feedback)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bhajami-feedback-test-'));
    try {
      setLocalTestEnv(tmpDir);
      delete process.env.TURNSTILE_SECRET_KEY;

      // Oversized payload (> 24 KB) rejected with 413
      const bigRes = await postFeedbackRoute(
        new NextRequest('http://localhost:3000/api/feedback', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': '203.0.113.90, 34.117.1.1',
          },
          body: JSON.stringify({
            category: 'bug',
            message: 'A'.repeat(26_000),
          }),
        }),
      );
      assert.equal(bigRes.status, 413);

      // Valid feedback strips PII keys from activityLog and persists locally
      const postRes = await postFeedbackRoute(
        new NextRequest('http://localhost:3000/api/feedback', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-forwarded-for': '203.0.113.91, 34.117.1.1',
          },
          body: JSON.stringify({
            category: 'lyrics_audio',
            message: 'Audio paused briefly when switching script to Telugu.',
            platform: 'web_desktop',
            appVersion: '0.1.0',
            activityLog: {
              version: 1,
              date: '2026-12-06',
              events: [
                {
                  t: '10:00:00',
                  act: 'script',
                  d: {
                    script: 'telugu',
                    email: 'must-strip@example.com',
                    searchText: 'private-query',
                  },
                },
              ],
            },
          }),
        }),
      );
      assert.equal(postRes.status, 201);
      const postJson = (await postRes.json()) as {
        ok: boolean;
        id: string;
        category: string;
        eventCount: number;
      };
      assert.equal(postJson.ok, true);
      assert.match(postJson.id, /^fb_/);
      assert.equal(postJson.category, 'lyrics_audio');
      assert.equal(postJson.eventCount, 1);

      // Local GET /api/feedback returns persisted feedback with stripped PII keys
      const listRes = await getFeedbackRoute(
        new NextRequest('http://localhost:3000/api/feedback'),
      );
      assert.equal(listRes.status, 200);
      const listJson = (await listRes.json()) as {
        feedback: Array<{
          id: string;
          activityLog: { events: Array<{ act: string; d?: Record<string, unknown> }> } | null;
        }>;
      };
      const savedItem = listJson.feedback.find((item) => item.id === postJson.id);
      assert.ok(savedItem);
      assert.equal(savedItem.activityLog?.events.length, 1);
      assert.deepEqual(savedItem.activityLog?.events[0].d, { script: 'telugu' });

      // Cloud GET /api/feedback requires admin auth
      setCloudTestEnv();
      const unauthListRes = await getFeedbackRoute(
        new NextRequest('http://localhost:3000/api/feedback'),
      );
      assert.equal(unauthListRes.status, 401);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('computes unified 16-char SHA-256 indexHash matching Python index_builder.py exactly', () => {
    const entries: BhajanIndexEntry[] = [
      {
        id: 'b-two',
        slug: 'b-two',
        title: 'Shiva Shambho',
        ragaName: 'Bowli',
        tempo: 'Fast',
        updatedAt: '2026-12-05T12:00:00Z',
        searchText: 'Shiva Shambho',
        phoneticTokens: ['shiva'],
        lyricsMissing: false,
        matchStatus: 'verified',
        missingFields: [],
        recordingCount: 1,
        hasDirectAudio: true,
        metadataSource: 'sairhythms_verified',
      },
      {
        id: 'a-one',
        slug: 'a-one',
        title: 'Aao Aao Nandalala',
        ragaName: 'Bhimpalasi',
        tempo: 'Medium',
        updatedAt: '2026-12-05T10:00:00Z',
        searchText: 'Aao Aao Nandalala',
        phoneticTokens: ['aao'],
        lyricsMissing: false,
        matchStatus: 'verified',
        missingFields: [],
        recordingCount: 1,
        hasDirectAudio: true,
        metadataSource: 'sairhythms_verified',
      },
    ];
    const expected = crypto
      .createHash('sha256')
      .update(
        'a-one|Aao Aao Nandalala|Bhimpalasi|Medium|2026-12-05T10:00:00Z\n' +
          'b-two|Shiva Shambho|Bowli|Fast|2026-12-05T12:00:00Z\n',
      )
      .digest('hex')
      .slice(0, 16);
    assert.equal(computeIndexHashFromEntries(entries), expected);
  });

  it('keeps e2e-local-auth strictly inert in cloud mode or whenever NEXT_PUBLIC_E2E_LOCAL_AUTH !== 1', () => {
    const fakeStorage = {
      getItem: (k: string) => (k === E2E_LOCAL_PERSONA_STORAGE_KEY ? 'admin' : null),
    };

    // Flag unset -> always null even in local mode
    delete process.env.NEXT_PUBLIC_E2E_LOCAL_AUTH;
    assert.equal(getE2eLocalSessionUser(false, fakeStorage), null);
    assert.equal(getE2eLocalAuthHeaders(false, fakeStorage), null);

    // Flag enabled -> NEVER active when cloudMode === true
    process.env.NEXT_PUBLIC_E2E_LOCAL_AUTH = '1';
    assert.equal(getE2eLocalSessionUser(true, fakeStorage), null);
    assert.equal(getE2eLocalAuthHeaders(true, fakeStorage), null);

    // Flag enabled + cloudMode === false -> resolves test persona cleanly
    const adminPersona = getE2eLocalSessionUser(false, fakeStorage);
    assert.equal(adminPersona?.isAdmin, true);
    assert.equal(adminPersona?.uid, 'e2e-admin-1');
    const headers = getE2eLocalAuthHeaders(false, fakeStorage);
    assert.equal(headers?.['x-bhajami-local-admin'], 'true');
  });
});

describe('Phase 2 CDN caching, Tier-A1/A2 catalog endpoints & bounded IDB cache', () => {
  it('serves /api/catalog-meta with s-maxage=60 + 304 and immutable headers on versioned bhajans/deva/sketches', async () => {
    setLocalTestEnv();

    const metaRes = await getCatalogMetaRoute(
      new NextRequest('http://localhost:3000/api/catalog-meta'),
    );
    assert.equal(metaRes.status, 200);
    assert.match(metaRes.headers.get('cache-control') || '', /s-maxage=60/);
    const metaEtag = metaRes.headers.get('etag');
    assert.ok(metaEtag);
    const metaJson = (await metaRes.json()) as {
      version: number;
      totalBhajans: number;
      indexHash: string;
      hasDevaPack: boolean;
      sketchRevision: string;
    };
    assert.ok(metaJson.version >= 1);
    assert.ok(metaJson.totalBhajans > 0);
    assert.match(metaJson.indexHash, /^[0-9a-f]{16}$/);
    assert.equal(metaJson.hasDevaPack, true);
    assert.ok(metaJson.sketchRevision.length >= 8);

    // 304 on matching ETag
    const meta304 = await getCatalogMetaRoute(
      new NextRequest('http://localhost:3000/api/catalog-meta', {
        headers: { 'if-none-match': metaEtag! },
      }),
    );
    assert.equal(meta304.status, 304);

    // Versioned /api/bhajans?v=N returns immutable Cache-Control and Tier-A1 romanLines
    const idxRes = await getBhajansRoute(
      new NextRequest(`http://localhost:3000/api/bhajans?v=${metaJson.version}`),
    );
    assert.equal(idxRes.status, 200);
    assert.match(idxRes.headers.get('cache-control') || '', /immutable/);
    const idxJson = (await idxRes.json()) as {
      entries: Array<{ id: string; romanLines?: string[] }>;
    };
    const withRoman = idxJson.entries.find((e) => Array.isArray(e.romanLines) && e.romanLines.length > 0);
    assert.ok(withRoman, 'Expected Tier-A1 entries to include authentic romanLines');

    // Versioned /api/bhajans/[id]?v=N returns immutable Cache-Control
    const detailRes = await getBhajanByIdRoute(
      new NextRequest(
        `http://localhost:3000/api/bhajans/${encodeURIComponent(withRoman!.id)}?v=${metaJson.version}`,
      ),
      { params: Promise.resolve({ id: withRoman!.id }) },
    );
    assert.equal(detailRes.status, 200);
    assert.match(detailRes.headers.get('cache-control') || '', /immutable/);

    // Versioned Tier-A2 /api/bhajans/deva?v=N returns immutable Cache-Control + 304
    const devaRes = await getDevaPackRoute(
      new NextRequest(`http://localhost:3000/api/bhajans/deva?v=${metaJson.version}`),
    );
    assert.equal(devaRes.status, 200);
    assert.match(devaRes.headers.get('cache-control') || '', /immutable/);
    const devaEtag = devaRes.headers.get('etag');
    assert.ok(devaEtag);
    const devaJson = (await devaRes.json()) as {
      version: number;
      entries: Record<string, string[]>;
    };
    assert.equal(devaJson.version, metaJson.version);
    assert.equal(typeof devaJson.entries, 'object');

    const deva304 = await getDevaPackRoute(
      new NextRequest(`http://localhost:3000/api/bhajans/deva?v=${metaJson.version}`, {
        headers: { 'if-none-match': devaEtag! },
      }),
    );
    assert.equal(deva304.status, 304);

    // Versioned /api/sketches?v=<revision> returns immutable Cache-Control
    const sketchRes = await getPublicSketchesRoute(
      new NextRequest(`http://localhost:3000/api/sketches?v=${encodeURIComponent(metaJson.sketchRevision)}`),
    );
    assert.equal(sketchRes.status, 200);
    assert.match(sketchRes.headers.get('cache-control') || '', /immutable/);
  });

  it('bounds index-cache memBhajans to 80 LRU entries and performs surgical changedBhajanIds eviction', async () => {
    resetIndexCacheMemoryForTests();
    const makeDoc = (id: string): Bhajan => ({
      id,
      slug: id,
      title: `Bhajan ${id}`,
      lyricsSets: [{ language: 'Roman', script: 'roman', lines: ['Om Sai Ram'] }],
      glossary: [],
      recordings: [],
      metadataSource: 'sairhythms_verified',
    });

    for (let i = 0; i < MAX_MEM_BHAJANS + 25; i++) {
      await setCachedBhajan(makeDoc(`b-${i}`));
    }
    assert.equal(getMemBhajansSize(), MAX_MEM_BHAJANS);
    // Oldest item evicted, newest retained
    assert.equal(await getCachedBhajan('b-0'), null);
    assert.ok(await getCachedBhajan(`b-${MAX_MEM_BHAJANS + 24}`));

    // Seed catalog index v1, then bump to v2 with surgical changedBhajanIds
    const baseStats = {
      totalBhajans: 2,
      verifiedSaiRhythmsCount: 2,
      totalLocalRecordings: 0,
      bhajanDownloaderCount: 0,
      raviMp3Count: 0,
    };
    await setCachedCatalogIndex({
      generatedAt: '2026-12-06T00:00:00Z',
      version: 1,
      stats: baseStats,
      entries: [],
    });
    const keepId = `b-${MAX_MEM_BHAJANS + 23}`;
    const evictId = `b-${MAX_MEM_BHAJANS + 24}`;
    await setCachedCatalogIndex(
      {
        generatedAt: '2026-12-06T01:00:00Z',
        version: 2,
        stats: baseStats,
        entries: [],
      },
      [evictId],
    );

    assert.equal(await getCachedBhajan(evictId), null);
    assert.ok(await getCachedBhajan(keepId), 'Unchanged cached bhajan should survive surgical eviction');
    resetIndexCacheMemoryForTests();
  });

  it('hard-blocks Firebase Admin Firestore & Storage whenever DISABLE_CLOUD_FIRESTORE_SYNC=1', () => {
    const prevDisable = process.env.DISABLE_CLOUD_FIRESTORE_SYNC;
    const prevCreds = process.env.GOOGLE_APPLICATION_CREDENTIALS;
    const prevSa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    try {
      process.env.DISABLE_CLOUD_FIRESTORE_SYNC = '1';
      process.env.GOOGLE_APPLICATION_CREDENTIALS = '/tmp/fake-sa.json';
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({
        project_id: 'saibhajanverse',
        client_email: 'test@saibhajanverse.iam.gserviceaccount.com',
        private_key: '-----BEGIN PRIVATE KEY-----\nfake\n-----END PRIVATE KEY-----\n',
      });
      assert.equal(hasAdminFirestoreCredentials(), false);
      assert.equal(getAdminFirestore(), null);
      assert.equal(getAdminStorageBucket(), null);
    } finally {
      if (prevDisable === undefined) delete process.env.DISABLE_CLOUD_FIRESTORE_SYNC;
      else process.env.DISABLE_CLOUD_FIRESTORE_SYNC = prevDisable;
      if (prevCreds === undefined) delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
      else process.env.GOOGLE_APPLICATION_CREDENTIALS = prevCreds;
      if (prevSa === undefined) delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      else process.env.FIREBASE_SERVICE_ACCOUNT_JSON = prevSa;
    }
  });

  it('snapshots Roman originalLyrics for Roman lyric_correction even when script label is "Sanskrit / Hindi"', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bhajami-roman-corr-'));
    try {
      setLocalTestEnv(tmpDir);
      const res = await postCorrectionsRoute(
        new NextRequest('http://localhost:3000/api/corrections', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bhajanId: 'aao-aao-nandalala',
            submissionType: 'lyric_correction',
            script: 'Sanskrit / Hindi',
            proposedLyrics: [
              'Aao Aao Nandalala',
              'Sundara Shyama Gopala [ Aao Aao ... ]',
              'Tum Hi Ho Bansidhari Shyama',
            ],
            reason: 'Roman spelling fix',
            universalSairam: true,
          }),
        }),
      );
      assert.equal(res.status, 201);
      const body = (await res.json()) as {
        correction: { originalLyrics: string[]; proposedLyrics: string[]; script?: string };
      };
      // Must NOT snapshot Devanagari lines when proposedLyrics are Roman!
      assert.ok(body.correction.originalLyrics.length > 0);
      assert.doesNotMatch(body.correction.originalLyrics.join('\n'), /[\u0900-\u097F]/);
      assert.match(body.correction.originalLyrics.join('\n'), /[A-Za-z]/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('computes clamped YouTube seek targets and absolute &t=<seconds> offsets for full videos and chapter segments', () => {
    // Full video starting at 0s
    const full = resolveYouTubeSeekTarget(75.6, { durationSec: 240 });
    assert.deepEqual(full, { relativeSec: 75.6, absoluteSec: 75, effectiveDurationSec: 240 });

    // Clamps beyond duration
    const clamped = resolveYouTubeSeekTarget(500, { durationSec: 240 });
    assert.deepEqual(clamped, { relativeSec: 240, absoluteSec: 240, effectiveDurationSec: 240 });

    // Chapter segment 120s..300s (180s span) -> relative 45s maps to absolute 165s (&t=165s)
    const seg = resolveYouTubeSeekTarget(45, { startSec: 120, endSec: 300 });
    assert.deepEqual(seg, { relativeSec: 45, absoluteSec: 165, effectiveDurationSec: 180 });

    // Negative seek clamps to segment startSec
    const neg = resolveYouTubeSeekTarget(-10, { startSec: 120, endSec: 300 });
    assert.deepEqual(neg, { relativeSec: 0, absoluteSec: 120, effectiveDurationSec: 180 });
  });
});

describe('Phase 3 Cloudflare R2 CDN, Zero-RAM Audio & Resend Digest', () => {
  const sampleR2Config: R2Config = {
    accountId: 'acc123456',
    accessKeyId: 'AKIA_TEST_KEY',
    secretAccessKey: 'SECRET_TEST_KEY',
    bucketName: 'bhajami-cdn',
    publicBaseUrl: 'https://cdn.bhajamisai.app',
    endpointHost: 'acc123456.r2.cloudflarestorage.com',
  };

  it('signs R2 S3 requests with AWS4-HMAC-SHA256 and respects DISABLE_CLOUD_FIRESTORE_SYNC=1', () => {
    const signed = signR2Request({
      method: 'PUT',
      key: 'catalog/v70/index.json',
      config: sampleR2Config,
      body: '{"ok":true}',
      contentType: 'application/json',
      cacheControl: 'public, max-age=31536000, immutable',
      now: new Date('2026-12-06T12:00:00Z'),
    });
    assert.equal(signed.url, 'https://acc123456.r2.cloudflarestorage.com/bhajami-cdn/catalog/v70/index.json');
    assert.match(
      signed.headers.Authorization,
      /^AWS4-HMAC-SHA256 Credential=AKIA_TEST_KEY\/20261206\/auto\/s3\/aws4_request, SignedHeaders=/,
    );
    assert.equal(signed.headers['x-amz-date'], '20261206T120000Z');
    assert.equal(signed.headers['Cache-Control'], 'public, max-age=31536000, immutable');

    process.env.DISABLE_CLOUD_FIRESTORE_SYNC = '1';
    process.env.R2_ACCOUNT_ID = sampleR2Config.accountId;
    process.env.R2_ACCESS_KEY_ID = sampleR2Config.accessKeyId;
    process.env.R2_SECRET_ACCESS_KEY = sampleR2Config.secretAccessKey;
    assert.equal(isR2Configured(), false);
  });

  it('enforces publish-before-manifest order in publishCatalogBundleToR2 and aborts meta.json on failed HEAD', async () => {
    const calls: Array<{ method: string; path: string; cacheControl: string | null }> = [];
    const mockFetchOk = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const hdrs = new Headers(init?.headers);
      calls.push({
        method: init?.method || 'GET',
        path: url.pathname,
        cacheControl: hdrs.get('Cache-Control'),
      });
      return new Response(null, { status: 200 });
    }) as typeof fetch;

    const sampleBhajan: Bhajan = {
      id: 'aao-aao-nandalala',
      slug: 'aao-aao-nandalala',
      title: 'Aao Aao Nandalala',
      lyricsSets: [{ language: 'Roman', script: 'roman', lines: ['Aao Aao Nandalala'] }],
      glossary: [],
      recordings: [],
      metadataSource: 'sairhythms_verified',
    };
    const sampleEntry: BhajanIndexEntry = {
      id: 'aao-aao-nandalala',
      slug: 'aao-aao-nandalala',
      title: 'Aao Aao Nandalala',
      searchText: 'Aao Aao Nandalala',
      phoneticTokens: ['aao', 'nandalala'],
      lyricsMissing: false,
      matchStatus: 'verified',
      missingFields: [],
      recordingCount: 0,
      hasDirectAudio: false,
      metadataSource: 'sairhythms_verified',
    };

    const okRes = await publishCatalogBundleToR2({
      version: 70,
      updatedAt: '2026-12-06T12:00:00Z',
      indexHash: 'abcdef1234567890',
      stats: {
        totalBhajans: 1,
        verifiedSaiRhythmsCount: 1,
        totalLocalRecordings: 0,
        bhajanDownloaderCount: 0,
        raviMp3Count: 0,
      },
      entries: [sampleEntry],
      changedBhajanIds: ['aao-aao-nandalala'],
      changedBhajans: [sampleBhajan],
      devaPack: {
        version: 70,
        generatedAt: '2026-12-06T12:00:00Z',
        entries: { 'aao-aao-nandalala': ['आओ आओ नन्दलाला'] },
      },
      configOverride: sampleR2Config,
      fetchImpl: mockFetchOk,
    });

    assert.equal(okRes.ok, true);
    assert.equal(okRes.uploadedBhajans, 1);
    const seq = calls.map((c) => `${c.method} ${c.path}`);
    assert.deepEqual(seq, [
      'PUT /bhajami-cdn/bhajans/aao-aao-nandalala.v70.json',
      'PUT /bhajami-cdn/bhajans/aao-aao-nandalala.json',
      'PUT /bhajami-cdn/catalog/v70/index.json',
      'PUT /bhajami-cdn/catalog/v70/deva.json',
      'HEAD /bhajami-cdn/catalog/v70/index.json',
      'HEAD /bhajami-cdn/catalog/v70/deva.json',
      'PUT /bhajami-cdn/meta.json',
    ]);
    assert.match(calls[2].cacheControl || '', /immutable/);
    assert.match(calls[6].cacheControl || '', /s-maxage=30/);

    // If HEAD verification fails, meta.json MUST NOT be overwritten
    const failCalls: string[] = [];
    const mockFetchHeadFail = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method || 'GET';
      failCalls.push(`${method} ${url.pathname}`);
      if (method === 'HEAD') return new Response(null, { status: 404 });
      return new Response(null, { status: 200 });
    }) as typeof fetch;

    const failRes = await publishCatalogBundleToR2({
      version: 71,
      updatedAt: '2026-12-06T12:30:00Z',
      indexHash: 'abcdef1234567890',
      stats: {
        totalBhajans: 1,
        verifiedSaiRhythmsCount: 1,
        totalLocalRecordings: 0,
        bhajanDownloaderCount: 0,
        raviMp3Count: 0,
      },
      entries: [sampleEntry],
      configOverride: sampleR2Config,
      fetchImpl: mockFetchHeadFail,
    });
    assert.equal(failRes.ok, false);
    assert.match(failRes.error || '', /index_verify_failed/);
    assert.equal(
      failCalls.some((c) => c.includes('/meta.json')),
      false,
      'meta.json must never be written when HEAD verification fails',
    );
  });

  it('validates R2 sketch mask URLs and rejects oversized sketch payloads before buffering', async () => {
    assert.equal(
      isSafeSketchMaskUrl('https://cdn.bhajamisai.app/sketches/mask-custom-sai-123abc.png'),
      true,
    );
    assert.equal(
      isSafeSketchMaskUrl('https://cdn.bhajamisai.app/sketches/mask-dark-custom-sai-123abc.png?v=2'),
      true,
    );
    assert.equal(isSafeSketchMaskUrl('https://evil.example/sketches/mask-01.png'), false);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bhajami-sketch-413-'));
    try {
      setLocalTestEnv(tmpDir);
      const hugeRes = await postAdminSketchRoute(
        new NextRequest('http://localhost:3000/api/admin/sketches', {
          method: 'POST',
          headers: { 'content-length': String(6 * 1024 * 1024) },
          body: new FormData(),
        }),
      );
      assert.equal(hugeRes.status, 413);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates /api/uploaded-audio/sign bounds and streams /api/uploaded-audio via busboy with 10 MB cap', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bhajami-phase3-audio-'));
    try {
      setLocalTestEnv(tmpDir);

      // 1) /api/uploaded-audio/sign rejects < 1 KB (400), > 15 MB (413), bad ext (400), and returns proxy mode locally
      const tooSmall = await postSignedAudioRoute(
        new NextRequest('http://localhost:3000/api/uploaded-audio/sign', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-bhajami-universal-sairam': '1' },
          body: JSON.stringify({ fileName: 'clip.mp3', mimeType: 'audio/mpeg', sizeBytes: 120 }),
        }),
      );
      assert.equal(tooSmall.status, 400);

      const tooBig = await postSignedAudioRoute(
        new NextRequest('http://localhost:3000/api/uploaded-audio/sign', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-bhajami-universal-sairam': '1' },
          body: JSON.stringify({
            fileName: 'huge.mp3',
            mimeType: 'audio/mpeg',
            sizeBytes: 16 * 1024 * 1024,
          }),
        }),
      );
      assert.equal(tooBig.status, 413);

      const okSign = await postSignedAudioRoute(
        new NextRequest('http://localhost:3000/api/uploaded-audio/sign', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-bhajami-universal-sairam': '1' },
          body: JSON.stringify({ fileName: 'sai-bhajan.mp3', mimeType: 'audio/mpeg', sizeBytes: 4096 }),
        }),
      );
      assert.equal(okSign.status, 200);
      const signJson = (await okSign.json()) as { mode: string; mimeType: string };
      assert.equal(signJson.mode, 'proxy');
      assert.equal(signJson.mimeType, 'audio/mpeg');

      // 2) Legacy proxy POST /api/uploaded-audio rejects > 10 MB Content-Length before streaming
      const oversizedProxy = await postUploadedAudioRoute(
        new Request('http://localhost:3000/api/uploaded-audio', {
          method: 'POST',
          headers: {
            'x-bhajami-universal-sairam': '1',
            'content-type': 'multipart/form-data; boundary=----test',
            'content-length': String(11 * 1024 * 1024),
          },
          body: '------test--',
        }),
      );
      assert.equal(oversizedProxy.status, 413);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('guards Resend daily budget cap and coalesces pending suggestions + feedback in /api/cron/admin-digest', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bhajami-phase3-digest-'));
    try {
      setLocalTestEnv(tmpDir);
      resetResendBudgetForTests();

      // Daily Resend budget guard enforces cap cleanly
      const day = new Date('2026-12-06T12:00:00Z');
      assert.equal((await reserveResendDailySlot(day, 2)).allowed, true);
      assert.equal((await reserveResendDailySlot(day, 2)).allowed, true);
      assert.equal((await reserveResendDailySlot(day, 2)).allowed, false);
      // Next UTC day resets budget
      assert.equal((await reserveResendDailySlot(new Date('2026-12-07T00:01:00Z'), 2)).allowed, true);
      resetResendBudgetForTests();

      // Seed one feedback item so digest has something to coalesce
      const fbRes = await postFeedbackRoute(
        new NextRequest('http://localhost:3000/api/feedback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            category: 'crash',
            message: 'Projector crash report for Phase 3 digest test',
            platform: 'web_mobile',
            route: '/',
          }),
        }),
      );
      assert.equal(fbRes.status, 201);

      // Auth check in cloud mode rejects missing CRON_SECRET
      delete process.env.DISABLE_CLOUD_FIRESTORE_SYNC;
      process.env.NEXT_PUBLIC_FIREBASE_API_KEY = 'fake-key';
      process.env.CRON_SECRET = 'super-secret-cron-token';
      const unauthDigest = await postCronAdminDigestRoute(
        new NextRequest('http://localhost:3000/api/cron/admin-digest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        }),
      );
      assert.equal(unauthDigest.status, 401);

      // Local run sends ONE coalesced digest email covering pending sample + crash feedback
      setLocalTestEnv(tmpDir);
      const digestRes = await postCronAdminDigestRoute(
        new NextRequest('http://localhost:3000/api/cron/admin-digest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        }),
      );
      assert.equal(digestRes.status, 200);
      const digestJson = (await digestRes.json()) as {
        ok: boolean;
        sent: boolean;
        newFeedback: number;
      };
      assert.equal(digestJson.ok, true);
      assert.equal(digestJson.sent, true);
      assert.ok(digestJson.newFeedback >= 1);

      // Builder formats subject and highlights crash count
      const built = buildAdminDigestEmail({
        corrections: [],
        feedback: [
          {
            id: 'fb_1',
            category: 'crash',
            message: 'Test crash',
            platform: 'web_mobile',
            status: 'new',
            createdAt: '2026-12-06T12:00:00Z',
          },
        ],
      });
      assert.match(built.subject, /1 bug\/crash/);
      assert.match(built.htmlBody, /CRASH/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
