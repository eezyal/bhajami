import fs from 'node:fs';
import path from 'node:path';

export const E2E_DATA_DIR = path.resolve(__dirname, '../../.playwright-data');

/**
 * Valid minimal ID3v2 + MPEG frame buffer (>=16 bytes) matching audio magic-byte validation
 * in `apps/web/src/app/api/uploaded-audio/route.ts`.
 */
export function buildSampleWavBuffer(durationSec = 0.25): Buffer {
  const sampleRate = 8000;
  const numSamples = Math.max(800, Math.floor(sampleRate * durationSec));
  const dataSize = numSamples;
  const buf = Buffer.alloc(44 + dataSize, 0x80);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // Mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate, 28); // Byte rate
  buf.writeUInt16LE(1, 32); // Block align
  buf.writeUInt16LE(8, 34); // Bits per sample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

export function buildSampleMp3Buffer(sizeBytes = 2048): Buffer {
  const header = Buffer.from([
    0x49, 0x44, 0x33, // "ID3"
    0x03, 0x00, 0x00, // v2.3, flags 0
    0x00, 0x00, 0x00, 0x00, // syncsafe size 0
    0xff, 0xfb, 0x90, 0x00, // MPEG1 Layer3 frame sync
  ]);
  const body = Buffer.alloc(Math.max(header.length, sizeBytes), 0xaa);
  header.copy(body, 0);
  return body;
}

export default async function globalSetup(): Promise<void> {
  fs.rmSync(E2E_DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(E2E_DATA_DIR, 'uploads'), { recursive: true });

  // 1) Hosted silent WAV sample referenced by seeded bhajan & audio streaming tests (valid PCM audio)
  fs.writeFileSync(
    path.join(E2E_DATA_DIR, 'uploads', 'e2e-sample.wav'),
    buildSampleWavBuffer(0.5),
  );

  // 2) Approved overrides adding Devanagari (for 8-script derivation + "Suggest fix"),
  // YouTube embed recording, and local hosted MP3 recording to `sundara-sundara-vinayaka`
  const approvedOverrides = {
    'sundara-sundara-vinayaka': {
      bhajanId: 'sundara-sundara-vinayaka',
      slug: 'sundara-sundara-vinayaka',
      meaning: 'Victory to Lord Ganesha of enchanting beauty who bestows auspiciousness.',
      lyricsSets: [
        {
          language: 'Sanskrit / Hindi',
          script: 'roman',
          source: 'curated',
          lines: [
            'Sundara Sundara Vinayaka',
            'Subha Mangala Dayaka Vinayaka',
            'Vighna Koti Hara Vimala Gajanana',
            'Sakala Vighna Hara Sai Gajanana',
          ],
        },
        {
          language: 'Sanskrit / Hindi (Devanagari)',
          script: 'devanagari',
          source: 'ai_transliterated',
          lines: [
            'सुन्दर सुन्दर विनायक',
            'शुभ मङ्गल दायक विनायक',
            'विघ्न कोटि हर विमल गजानन',
            'सकल विघ्न हर साईं गजानन',
          ],
        },
      ],
      recordings: [
        {
          id: 'e2e-yt-sundara',
          label: 'Prasanthi Mandir Choir (YouTube)',
          source: 'youtube_sss_bhajans',
          youtubeVideoId: 'dQw4w9WgXcQ',
          externalUrl: 'https://youtu.be/dQw4w9WgXcQ',
          embeddable: true,
        },
        {
          id: 'e2e-audio-sundara',
          label: 'bhaJamISai Hosted Sample Audio',
          source: 'community_upload',
          externalUrl: '/api/uploaded-audio?file=e2e-sample.wav',
        },
      ],
      defaultRecordingId: 'e2e-audio-sundara',
      bhajamiOverride: true,
    },
    'aao-aao-nandalala': {
      bhajanId: 'aao-aao-nandalala',
      slug: 'aao-aao-nandalala',
      lyricsSets: [
        {
          language: 'Sanskrit / Hindi',
          script: 'roman',
          source: 'curated',
          lines: [
            'Aao Aao Nandalala',
            'Nandalala Nandalala',
            'Brindavana Bala Gopaala',
          ],
        },
        {
          language: 'Sanskrit / Hindi (Devanagari)',
          script: 'devanagari',
          source: 'curated',
          lines: [
            'आओ आओ नन्दलाला',
            'नन्दलाला नन्दलाला',
            'वृन्दावन बाल गोपाल',
          ],
        },
      ],
      bhajamiOverride: true,
    },
  };
  fs.writeFileSync(
    path.join(E2E_DATA_DIR, 'approved-overrides.json'),
    JSON.stringify(approvedOverrides, null, 2),
  );

  // 3) Seeded Japanese & Telugu bhajans for multi-language discovery & script switching
  const approvedNewBhajans = [
    {
      id: 'heiwa-no-hikari-e2e',
      slug: 'heiwa-no-hikari-e2e',
      title: 'Heiwa No Hikari',
      deity: 'Sarva Dharma',
      language: 'Japanese',
      tempo: 'Slow',
      beat: '8 Beat / Keherwa',
      raga: { name: 'Bhupali' },
      meaning: 'Light of peace, fill every heart with Sai love.',
      lyricsSets: [
        {
          language: 'Japanese (Romaji)',
          script: 'roman',
          source: 'curated',
          lines: ['Heiwa no hikari yo', 'Kokoro ni Sai wo'],
        },
        {
          language: 'Japanese (日本語)',
          script: 'japanese',
          source: 'ai_transliterated',
          lines: ['平和の光よ', '心にサイを'],
        },
      ],
      recordings: [
        {
          id: 'e2e-audio-jp',
          label: 'Japanese Bhajan Sample Audio',
          source: 'community_upload',
          externalUrl: '/api/uploaded-audio?file=e2e-sample.wav',
        },
      ],
      defaultRecordingId: 'e2e-audio-jp',
      trackType: 'bhajan',
    },
    {
      id: 'anandamey-sai-bhajana-e2e',
      slug: 'anandamey-sai-bhajana-e2e',
      title: 'Anandamey Sai Bhajana',
      deity: 'Sai',
      language: 'Telugu',
      tempo: 'Medium',
      beat: '8 Beat / Keherwa',
      raga: { name: 'Mohanam' },
      meaning: 'Singing Sai bhajans brings supreme bliss.',
      lyricsSets: [
        {
          language: 'Telugu',
          script: 'roman',
          source: 'curated',
          lines: ['Anandamey Sai Bhajana', 'Paramaanandamey Sai Smarana'],
        },
        {
          language: 'Devanagari',
          script: 'devanagari',
          source: 'ai_transliterated',
          lines: ['आनन्दमे साईं भजन', 'परमानन्दमे साईं स्मरण'],
        },
      ],
      recordings: [
        {
          id: 'e2e-audio-te',
          label: 'Telugu Bhajan Sample Audio',
          source: 'community_upload',
          externalUrl: '/api/uploaded-audio?file=e2e-sample.wav',
        },
      ],
      defaultRecordingId: 'e2e-audio-te',
      trackType: 'bhajan',
    },
  ];
  fs.writeFileSync(
    path.join(E2E_DATA_DIR, 'approved-new-bhajans.json'),
    JSON.stringify(approvedNewBhajans, null, 2),
  );

  // 4) Pending moderation sample & Email Outbox for `/admin/corrections` (P1-4)
  const nowIso = '2026-12-05T18:00:00Z';
  const corrections = [
    {
      id: 'corr_e2e_001',
      bhajanId: 'sundara-sundara-vinayaka',
      bhajanTitle: 'Sundara Sundara Vinayaka',
      submissionType: 'alternate_lyrics',
      script: 'Telugu',
      originalLyrics: ['సుందర సుందర వినాయక', 'శుభ మంగళ దాయక వినాయక'],
      proposedLyrics: ['సుందర సుందర వినాయకా', 'శుభ మంగళ దాయక వినాయకా'],
      reasonOrSource: 'Long final vowel sung by temple choir',
      submitterName: 'Universal Sairam',
      submitterEmail: 'universal-sairam@bhajamisai.local',
      submitterUid: null,
      status: 'pending',
      createdAt: nowIso,
      reviewedAt: null,
      reviewedBy: null,
      reviewNote: null,
      emailNotification: {
        to: 'pschax@gmail.com',
        transport: 'local_dev_outbox',
        sentAt: nowIso,
        subject: '[bhaJamISai] New Telugu fix for Sundara Sundara Vinayaka',
      },
    },
  ];
  fs.writeFileSync(
    path.join(E2E_DATA_DIR, 'corrections-store.json'),
    JSON.stringify(corrections, null, 2),
  );

  const outbox = [
    {
      id: 'mail_e2e_001',
      correctionId: 'corr_e2e_001',
      to: 'pschax@gmail.com',
      subject: '[bhaJamISai] New Telugu fix for Sundara Sundara Vinayaka',
      textBody: 'Pending Telugu script correction submitted for Sundara Sundara Vinayaka.',
      htmlBody: '<p>Pending Telugu script correction submitted for <strong>Sundara Sundara Vinayaka</strong>.</p>',
      transport: 'local_dev_outbox',
      createdAt: nowIso,
    },
  ];
  fs.writeFileSync(
    path.join(E2E_DATA_DIR, 'email-outbox.json'),
    JSON.stringify(outbox, null, 2),
  );

  // 5) Seeded Sai Center & shared in-progress live session for `/?sessionShare=e2e-shared-session-1`
  const centersStore = {
    centers: {
      'e2e-center-1': {
        id: 'e2e-center-1',
        name: 'Prasanthi Sai Center (E2E)',
        city: 'Puttaparthi',
        region: 'AP',
        country: 'India',
        joinMode: 'invite_code',
        isActive: true,
        coordinatorUids: ['e2e-coord-uid'],
        bhajanTeamUids: ['e2e-team-uid'],
        memberCount: 2,
        createdByUid: 'e2e-coord-uid',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    },
    privateAuth: {},
    members: {
      'e2e-center-1': {
        'e2e-coord-uid': {
          uid: 'e2e-coord-uid',
          centerId: 'e2e-center-1',
          role: 'coordinator',
          status: 'active',
          displayLabel: 'Suresh R.',
          isLeadSinger: true,
          emailOutreachOptIn: false,
          preferredVoice: 'gents',
          defaultPitchRaw: '1 Pancham / C',
          joinedAt: nowIso,
          updatedAt: nowIso,
        },
      },
    },
    sessions: {
      'e2e-center-1': {
        'e2e-session-1': {
          id: 'e2e-session-1',
          centerId: 'e2e-center-1',
          title: 'Thursday Evening Bhajans',
          sessionDate: '2026-12-05',
          status: 'in_progress',
          sessionType: 'regular',
          liveSlotId: 'slot-e2e-1',
          shareAccess: 'view',
          shareToken: 'e2e-shared-session-1',
          maxSlots: 10,
          maxSlotsPerSinger: 2,
          preventDuplicateBhajan: true,
          slots: [
            {
              slotId: 'slot-e2e-1',
              bhajanId: 'sundara-sundara-vinayaka',
              bhajanTitle: 'Sundara Sundara Vinayaka',
              deity: 'Ganesha',
              ragaName: 'Bowli',
              beat: '8 Beat / Keherwa',
              tempo: 'Medium',
              speedSlotKind: 'slow_medium',
              singerUid: 'e2e-coord-uid',
              singerLabel: 'Suresh R.',
              voice: 'gents',
              pitchRaw: '2 Pancham / D',
              slotStatus: 'selected',
              source: 'in_app',
              claimedAt: nowIso,
            },
            {
              slotId: 'slot-e2e-2',
              bhajanId: 'aao-aao-nandalala',
              bhajanTitle: 'Aao Aao Nandalala',
              deity: 'Krishna',
              ragaName: 'Gavati',
              beat: '8 Beat / Keherwa',
              tempo: 'Medium',
              speedSlotKind: 'slow_medium',
              singerUid: 'e2e-team-uid',
              singerLabel: 'Priya N.',
              voice: 'ladies',
              pitchRaw: '6 Pancham / A',
              slotStatus: 'selected',
              source: 'in_app',
              claimedAt: nowIso,
            },
          ],
          finalizedOrder: ['slot-e2e-1', 'slot-e2e-2'],
          version: 1,
          createdByUid: 'e2e-coord-uid',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      },
    },
    userCenters: {
      'e2e-coord-uid': { homeCenterId: 'e2e-center-1', centerIds: ['e2e-center-1'] },
    },
    registrationRequests: {},
    teamInvites: {},
    notifications: {},
    slotThreads: {},
    sessionComments: {},
    sessionShares: {
      'e2e-shared-session-1': {
        shareToken: 'e2e-shared-session-1',
        centerId: 'e2e-center-1',
        sessionId: 'e2e-session-1',
        updatedAt: nowIso,
      },
    },
    sharedPlaylists: {},
  };
  fs.writeFileSync(
    path.join(E2E_DATA_DIR, 'centers-store.json'),
    JSON.stringify(centersStore, null, 2),
  );

  // 6) Seeded Phase 5 Admin Metrics summary & App Feedback sample for /admin/corrections tabs
  const adminMetricsSummary = {
    updatedAt: nowIso,
    totalUsers: 48,
    scriptCounts: {
      roman: 24,
      telugu: 14,
      devanagari: 10,
    },
    themeCounts: {
      'sacred-parchment': 28,
      'evening-sanctuary': 20,
    },
    activeLast7d: 22,
    activeLast30d: 41,
  };
  fs.writeFileSync(
    path.join(E2E_DATA_DIR, 'admin-metrics-summary.json'),
    JSON.stringify(adminMetricsSummary, null, 2),
  );

  const seededFeedback = [
    {
      id: 'fb_e2e_seed_001',
      category: 'bug',
      message: 'Seeded E2E feedback report: Telugu font size looks great on Projector.',
      platform: 'web_desktop',
      appVersion: '0.2.0',
      viewport: '1440x900',
      theme: 'sacred-parchment',
      route: '/',
      activityLog: {
        version: 1,
        date: nowIso.slice(0, 10),
        events: [
          { t: '10:00:01', act: 'boot', d: { indexVersion: 1, indexSource: 'local' } },
          { t: '10:00:15', act: 'script', d: { script: 'telugu' } },
        ],
      },
      status: 'new',
      createdAt: nowIso,
      adminNote: null,
      reviewedAt: null,
      reviewedBy: null,
    },
  ];
  fs.writeFileSync(
    path.join(E2E_DATA_DIR, 'app-feedback.json'),
    JSON.stringify(seededFeedback, null, 2),
  );
}
