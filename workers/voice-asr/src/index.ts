const MODEL_ID = '@cf/openai/whisper-large-v3-turbo';
const MAX_AUDIO_BASE64_CHARS = 400_000;

interface WhisperResult {
  text?: string;
  transcription_info?: {
    language?: string;
    duration?: number;
  };
  usage?: {
    neurons?: number;
  };
}

interface Env {
  AI: {
    run(model: string, inputs: Record<string, unknown>): Promise<WhisperResult>;
  };
  VOICE_WORKER_SECRET?: string;
}

function timingSafeEquals(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i += 1) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/health') {
      return jsonResponse({ ok: true, model: MODEL_ID });
    }

    if (request.method !== 'POST' || url.pathname !== '/transcribe') {
      return jsonResponse({ ok: false, error: 'Not found' }, 404);
    }

    const expectedSecret = (env.VOICE_WORKER_SECRET || '').trim();
    if (!expectedSecret) {
      return jsonResponse({ ok: false, error: 'Worker auth secret not configured' }, 503);
    }

    const authHeader = request.headers.get('Authorization') || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!bearer || !timingSafeEquals(bearer, expectedSecret)) {
      return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
    }

    let body: { audioBase64?: unknown; initialPrompt?: unknown; language?: unknown };
    try {
      body = (await request.json()) as {
        audioBase64?: unknown;
        initialPrompt?: unknown;
        language?: unknown;
      };
    } catch {
      return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
    }

    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    if (!audioBase64 || audioBase64.length > MAX_AUDIO_BASE64_CHARS) {
      return jsonResponse({ ok: false, error: 'Invalid or oversized audio payload' }, 400);
    }

    const initialPrompt =
      typeof body.initialPrompt === 'string' ? body.initialPrompt.trim().slice(0, 800) : '';
    const language =
      typeof body.language === 'string' && /^[a-z]{2,3}$/i.test(body.language.trim())
        ? body.language.trim().toLowerCase()
        : '';

    try {
      const inputs: Record<string, unknown> = {
        audio: audioBase64,
        task: 'transcribe',
        vad_filter: true,
        condition_on_previous_text: false,
      };
      if (initialPrompt) {
        inputs.initial_prompt = initialPrompt;
      }
      if (language) {
        inputs.language = language;
      }

      const result = await env.AI.run(MODEL_ID, inputs);
      const transcript =
        typeof result?.text === 'string' ? result.text.replace(/\s+/g, ' ').trim() : '';

      return jsonResponse({
        ok: true,
        transcript,
        language: result?.transcription_info?.language || null,
        neurons: result?.usage?.neurons ?? null,
        modelUsed: MODEL_ID,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const isQuota =
        /429|rate.?limit|quota|neuron|limit exceeded/i.test(message);
      console.error(
        JSON.stringify({
          event: 'voice_asr_error',
          isQuota,
          message: message.slice(0, 240),
        }),
      );
      return jsonResponse(
        {
          ok: false,
          code: isQuota ? 'quota_exceeded' : 'upstream_unavailable',
          error: isQuota
            ? 'Cloudflare Workers AI daily free limit reached.'
            : 'Cloudflare Workers AI transcription failed.',
        },
        isQuota ? 429 : 503,
      );
    }
  },
};
