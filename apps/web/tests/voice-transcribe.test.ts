import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_VOICE_MODEL_CHAIN,
  normalizeAudioMimeType,
  parseVoiceTranscribeJson,
  resetVoiceDailyCapForTests,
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
    'gemini-3.5-flash-lite',
  ]);
  assert.deepEqual(resolveVoiceModelChain(''), [...DEFAULT_VOICE_MODEL_CHAIN]);
});

test('transcribeVoiceAudio succeeds on primary model and sends inline base64 audio', async () => {
  resetVoiceDailyCapForTests();
  let capturedUrl = '';
  let capturedModel = '';
  let capturedInputType = '';
  let capturedMime = '';

  const mockFetch: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      model?: string;
      input?: Array<{
        type?: string;
        content?: Array<{ type?: string; mime_type?: string }>;
      }>;
    };
    capturedModel = body.model ?? '';
    capturedInputType = body.input?.[0]?.type ?? '';
    capturedMime = body.input?.[0]?.content?.[0]?.mime_type ?? '';
    return new Response(
      JSON.stringify({
        output_text: '{"transcript":"Play Nataraja","alternates":["Play Nataraja bhajan"]}',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const res = await transcribeVoiceAudio({
    audioBase64: VALID_SAMPLE_BASE64,
    mimeType: 'audio/webm;codecs=opus',
    apiKey: 'test-key',
    domainHints: { deities: ['Shiva'], ragas: ['Charukesi'] },
    fetchImpl: mockFetch,
  });

  assert.equal(capturedUrl, 'https://generativelanguage.googleapis.com/v1/interactions');
  assert.equal(capturedModel, 'gemini-3.5-flash-lite');
  assert.equal(capturedInputType, 'user_input');
  assert.equal(capturedMime, 'audio/webm');
  assert.deepEqual(res, {
    ok: true,
    transcript: 'Play Nataraja',
    alternates: ['Play Nataraja bhajan'],
    modelUsed: 'gemini-3.5-flash-lite',
  });
});

test('transcribeVoiceAudio fails over from retired 404 primary model to gemini-4-hydrogen', async () => {
  resetVoiceDailyCapForTests();
  const attemptedModels: string[] = [];

  const mockFetch: typeof fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
    const model = body.model ?? '';
    attemptedModels.push(model);
    if (model === 'gemini-3.5-flash-lite') {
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

  assert.deepEqual(attemptedModels, ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']);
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
