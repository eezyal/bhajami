import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildVoiceCustomVocabulary,
  DEFAULT_VOICE_MODEL_CHAIN,
  getVoiceAiAvailability,
  MAX_TRANSCRIBE_CUSTOM_VOCAB,
  normalizeAudioMimeType,
  parseVoiceTranscribeJson,
  resetVoiceDailyCapForTests,
  resetVoiceUpstreamCooldownForTests,
  resolveVoiceModelChain,
  transcribeVoiceAudio,
} from '../src/lib/voice-transcribe';

const VALID_SAMPLE_BASE64 = Buffer.alloc(1024, 0x41).toString('base64');

test('normalizeAudioMimeType strips codec parameters and validates supported formats', () => {
  assert.equal(normalizeAudioMimeType('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(normalizeAudioMimeType('audio/mp4; codecs="mp4a.40.2"'), 'audio/mp4');
  assert.equal(normalizeAudioMimeType('audio/x-m4a'), 'audio/m4a');
  assert.equal(normalizeAudioMimeType('audio/x-wav'), 'audio/wav');
  assert.equal(normalizeAudioMimeType('video/mp4'), null);
  assert.equal(normalizeAudioMimeType(''), null);
});

test('parseVoiceTranscribeJson handles JSON, markdown fences, and short plain text', () => {
  assert.deepEqual(
    parseVoiceTranscribeJson(
      '```json\n{"transcript":"Play all Charukesi songs","alternates":["Play all Charukeshi songs"]}\n```',
    ),
    {
      transcript: 'Play all Charukesi songs',
      alternates: ['Play all Charukeshi songs'],
    },
  );

  assert.deepEqual(parseVoiceTranscribeJson('{"transcript":"","alternates":[]}'), {
    transcript: '',
    alternates: [],
  });

  assert.deepEqual(parseVoiceTranscribeJson('Manasa Bhajare Guru Charanam'), {
    transcript: 'Manasa Bhajare Guru Charanam',
    alternates: [],
  });
});

test('resolveVoiceModelChain puts override first and deduplicates defaults', () => {
  assert.deepEqual(resolveVoiceModelChain('gemini-4-hydrogen'), [
    'gemini-4-hydrogen',
    'gemini-transcribe-1',
    'gemini-3.5-flash-lite',
  ]);
  assert.deepEqual(resolveVoiceModelChain(''), [...DEFAULT_VOICE_MODEL_CHAIN]);
});

test('buildVoiceCustomVocabulary includes deities, ragas, and distinctive Sanskrit words up to 1000 terms', () => {
  const vocab = buildVoiceCustomVocabulary(
    [
      {
        title: 'Akhilanda Koti Brahmanda Sai',
        deity: 'Sai',
        ragaName: 'Charukesi',
      },
      {
        title: '5 Must Listen Shankarabharanam Songs',
        deity: 'Shiva',
        ragaName: 'Shankarabharanam',
      },
    ],
    { deities: ['Ganesha'], ragas: ['Mohanam'] },
  );
  assert.ok(vocab.length <= MAX_TRANSCRIBE_CUSTOM_VOCAB);
  assert.ok(vocab.includes('Sai'));
  assert.ok(vocab.includes('Charukesi'));
  assert.ok(vocab.includes('Shankarabharanam'));
  assert.ok(vocab.includes('Akhilanda'));
  assert.ok(vocab.includes('Brahmanda'));
  assert.equal(vocab.includes('Listen'), false);
  assert.equal(vocab.includes('Songs'), false);
});

test('transcribeVoiceAudio succeeds on primary gemini-transcribe-1 with custom_vocabulary and verbatim mode', async () => {
  resetVoiceDailyCapForTests();
  let capturedUrl = '';
  let capturedModel = '';
  let capturedInputType = '';
  let capturedMime = '';
  let capturedVocab: string[] = [];
  let capturedModeType = '';

  const mockFetch: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      model?: string;
      input?: Array<{ type?: string; mime_type?: string }>;
      generation_config?: {
        transcription_config?: {
          custom_vocabulary?: string[];
          mode?: { type?: string };
        };
      };
    };
    capturedModel = body.model ?? '';
    capturedInputType = body.input?.[0]?.type ?? '';
    capturedMime = body.input?.[0]?.mime_type ?? '';
    capturedVocab = body.generation_config?.transcription_config?.custom_vocabulary ?? [];
    capturedModeType = body.generation_config?.transcription_config?.mode?.type ?? '';
    return new Response(
      JSON.stringify({
        output_text: 'Play Akhilanda Koti Brahmanda Sai.',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const res = await transcribeVoiceAudio({
    audioBase64: VALID_SAMPLE_BASE64,
    mimeType: 'audio/mp4;codecs=mp4a.40.2',
    apiKey: 'test-key',
    domainHints: {
      deities: ['Shiva'],
      ragas: ['Charukesi'],
      customVocabulary: ['Charukesi', 'Akhilanda', 'Brahmanda'],
    },
    fetchImpl: mockFetch,
  });

  assert.equal(capturedUrl, 'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.equal(capturedModel, 'gemini-transcribe-1');
  assert.equal(capturedInputType, 'audio');
  assert.equal(capturedMime, 'audio/m4a');
  assert.equal(capturedModeType, 'verbatim');
  assert.deepEqual(capturedVocab, ['Charukesi', 'Akhilanda', 'Brahmanda']);
  assert.deepEqual(res, {
    ok: true,
    transcript: 'Play Akhilanda Koti Brahmanda Sai',
    alternates: [],
    modelUsed: 'gemini-transcribe-1',
  });
});

test('transcribeVoiceAudio fails over from 404 gemini-transcribe-1 and flash-lite to gemini-4-hydrogen', async () => {
  resetVoiceDailyCapForTests();
  const attemptedModels: string[] = [];

  const mockFetch: typeof fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
    const model = body.model ?? '';
    attemptedModels.push(model);
    if (model === 'gemini-transcribe-1' || model === 'gemini-3.5-flash-lite') {
      return new Response('model not found', { status: 404 });
    }
    return new Response(
      JSON.stringify({
        steps: [
          {
            type: 'model_output',
            content: [{ type: 'text', text: '{"transcript":"Charukesi","alternates":[]}' }],
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const res = await transcribeVoiceAudio({
    audioBase64: VALID_SAMPLE_BASE64,
    mimeType: 'audio/mp4;codecs=mp4a.40.2',
    apiKey: 'test-key',
    domainHints: { deities: ['Sai'], ragas: ['Charukesi'] },
    fetchImpl: mockFetch,
  });

  assert.deepEqual(attemptedModels, [
    'gemini-transcribe-1',
    'gemini-3.5-flash-lite',
    'gemini-4-hydrogen',
  ]);
  assert.deepEqual(res, {
    ok: true,
    transcript: 'Charukesi',
    alternates: [],
    modelUsed: 'gemini-4-hydrogen',
  });
});

test('transcribeVoiceAudio enforces daily cap and missing key with fallbackToBrowser: true', async () => {
  resetVoiceDailyCapForTests();
  const missingKey = await transcribeVoiceAudio({
    audioBase64: VALID_SAMPLE_BASE64,
    mimeType: 'audio/webm',
    apiKey: '',
    domainHints: { deities: ['Sai'], ragas: ['Charukesi'] },
  });
  assert.equal(missingKey.ok, false);
  if (!missingKey.ok) {
    assert.equal(missingKey.code, 'missing_api_key');
    assert.equal(missingKey.fallbackToBrowser, true);
  }

  const okFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ output_text: '{"transcript":"Shiva","alternates":[]}' }), {
      status: 200,
    });

  const first = await transcribeVoiceAudio({
    audioBase64: VALID_SAMPLE_BASE64,
    mimeType: 'audio/webm',
    apiKey: 'test-key',
    dailyCap: 1,
    domainHints: { deities: ['Shiva'], ragas: ['Mohanam'] },
    fetchImpl: okFetch,
  });
  assert.equal(first.ok, true);

  const second = await transcribeVoiceAudio({
    audioBase64: VALID_SAMPLE_BASE64,
    mimeType: 'audio/webm',
    apiKey: 'test-key',
    dailyCap: 1,
    domainHints: { deities: ['Shiva'], ragas: ['Mohanam'] },
    fetchImpl: okFetch,
  });
  assert.equal(second.ok, false);
  if (!second.ok) {
    assert.equal(second.code, 'daily_cap_reached');
    assert.equal(second.fallbackToBrowser, true);
  }
});

test('transcribeVoiceAudio short-circuits Gemini 429 spend cap and activates cooldown', async () => {
  resetVoiceDailyCapForTests();
  resetVoiceUpstreamCooldownForTests();
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  let fetchCalls = 0;

  try {
    const capFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response(
        JSON.stringify({
          error: {
            message: 'Your project has exceeded its monthly spending cap.',
            code: 'too_many_requests',
          },
        }),
        { status: 429, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const first = await transcribeVoiceAudio({
      audioBase64: VALID_SAMPLE_BASE64,
      mimeType: 'audio/webm',
      apiKey: 'test-key',
      domainHints: { deities: ['Sai'], ragas: ['Charukesi'] },
      fetchImpl: capFetch,
    });

    // Must short-circuit after the first model instead of retrying secondary model
    assert.equal(fetchCalls, 1);
    assert.equal(first.ok, false);
    if (!first.ok) {
      assert.equal(first.code, 'quota_exceeded');
      assert.equal(first.fallbackToBrowser, true);
      assert.ok((first.retryAfterSec ?? 0) >= 60);
    }

    // Availability endpoint should immediately reflect cooldown with zero API calls
    const availability = getVoiceAiAvailability();
    assert.equal(availability.available, false);
    assert.equal(availability.code, 'quota_exceeded');
    assert.ok((availability.retryAfterSec ?? 0) >= 60);

    // Subsequent call during cooldown should not hit Gemini at all
    const second = await transcribeVoiceAudio({
      audioBase64: VALID_SAMPLE_BASE64,
      mimeType: 'audio/webm',
      apiKey: 'test-key',
      domainHints: { deities: ['Sai'], ragas: ['Charukesi'] },
      fetchImpl: capFetch,
    });
    assert.equal(fetchCalls, 1);
    assert.equal(second.ok, false);
    if (!second.ok) {
      assert.equal(second.code, 'quota_exceeded');
      assert.equal(second.fallbackToBrowser, true);
    }
  } finally {
    resetVoiceUpstreamCooldownForTests();
    if (prevKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = prevKey;
    }
  }
});

test('transcribeVoiceAudio fails over from Gemini 429 spend cap to Cloudflare Workers AI Whisper', async () => {
  resetVoiceDailyCapForTests();
  resetVoiceUpstreamCooldownForTests();
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevCfUrl = process.env.CLOUDFLARE_VOICE_WORKER_URL;
  const prevCfSecret = process.env.VOICE_WORKER_SECRET;
  process.env.GEMINI_API_KEY = 'gemini-key';
  process.env.CLOUDFLARE_VOICE_WORKER_URL = 'https://voice-asr.bhajamisai.app';
  process.env.VOICE_WORKER_SECRET = 'worker-secret';

  const urlsCalled: string[] = [];
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    urlsCalled.push(url);
    if (url.includes('generativelanguage.googleapis.com')) {
      return new Response(
        JSON.stringify({
          error: { message: 'Your project has exceeded its monthly spending cap.' },
        }),
        { status: 429, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        ok: true,
        transcript: 'Play Manasa Bhajare Guru Charanam',
        modelUsed: '@cf/openai/whisper-large-v3-turbo',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    const first = await transcribeVoiceAudio({
      audioBase64: VALID_SAMPLE_BASE64,
      mimeType: 'audio/webm',
      domainHints: { deities: ['Sai', 'Ganesha'], ragas: ['Charukesi'] },
      fetchImpl: mockFetch,
    });

    assert.equal(first.ok, true);
    if (first.ok) {
      assert.equal(first.transcript, 'Play Manasa Bhajare Guru Charanam');
      assert.equal(first.modelUsed, '@cf/openai/whisper-large-v3-turbo');
    }
    assert.equal(urlsCalled.length, 2);

    // Availability must remain TRUE because Cloudflare Worker is healthy
    assert.equal(getVoiceAiAvailability().available, true);

    // Second call skips cooled-down Gemini and goes straight to Cloudflare Worker
    const second = await transcribeVoiceAudio({
      audioBase64: VALID_SAMPLE_BASE64,
      mimeType: 'audio/webm',
      domainHints: { deities: ['Sai'], ragas: ['Charukesi'] },
      fetchImpl: mockFetch,
    });
    assert.equal(second.ok, true);
    assert.equal(urlsCalled.length, 3);
    assert.equal(urlsCalled[2], 'https://voice-asr.bhajamisai.app/transcribe');
  } finally {
    resetVoiceUpstreamCooldownForTests();
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
    if (prevCfUrl === undefined) delete process.env.CLOUDFLARE_VOICE_WORKER_URL;
    else process.env.CLOUDFLARE_VOICE_WORKER_URL = prevCfUrl;
    if (prevCfSecret === undefined) delete process.env.VOICE_WORKER_SECRET;
    else process.env.VOICE_WORKER_SECRET = prevCfSecret;
  }
});
