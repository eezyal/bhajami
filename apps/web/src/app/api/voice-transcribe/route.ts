import { NextRequest, NextResponse } from 'next/server';
import { logEvent } from '@/lib/logger';
import {
  extractClientIp,
  readJsonBodyWithLimit,
  voiceTranscribeHourlyLimiter,
  voiceTranscribeMinuteLimiter,
} from '@/lib/request-security';
import { transcribeVoiceAudio } from '@/lib/voice-transcribe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_REQUEST_BODY_BYTES = 380 * 1024;

export async function POST(request: NextRequest) {
  try {
    const clientIp = extractClientIp(request);
    const minRate = voiceTranscribeMinuteLimiter.checkAndRecord(`ip:${clientIp}`);
    if (!minRate.allowed) {
      return NextResponse.json(
        {
          ok: false,
          fallbackToBrowser: true,
          code: 'rate_limited',
          error: 'Too many voice requests right now. Switching to browser voice.',
        },
        { status: 429, headers: { 'Retry-After': String(minRate.retryAfterSec) } },
      );
    }

    const hourRate = voiceTranscribeHourlyLimiter.checkAndRecord(`ip:${clientIp}`);
    if (!hourRate.allowed) {
      return NextResponse.json(
        {
          ok: false,
          fallbackToBrowser: true,
          code: 'rate_limited',
          error: 'Hourly voice recognition limit reached. Switching to browser voice.',
        },
        { status: 429, headers: { 'Retry-After': String(hourRate.retryAfterSec) } },
      );
    }

    const parsed = await readJsonBodyWithLimit<{
      audioBase64?: unknown;
      mimeType?: unknown;
      langHint?: unknown;
    }>(request, MAX_REQUEST_BODY_BYTES);
    if (!parsed.ok) {
      return NextResponse.json(
        {
          ok: false,
          fallbackToBrowser: false,
          code: 'invalid_audio',
          error: parsed.error,
        },
        { status: parsed.status },
      );
    }

    const audioBase64 = typeof parsed.data.audioBase64 === 'string' ? parsed.data.audioBase64 : '';
    const mimeType = typeof parsed.data.mimeType === 'string' ? parsed.data.mimeType : '';
    const langHint = typeof parsed.data.langHint === 'string' ? parsed.data.langHint : undefined;

    if (!audioBase64 || !mimeType) {
      return NextResponse.json(
        {
          ok: false,
          fallbackToBrowser: false,
          code: 'invalid_audio',
          error: 'Missing audioBase64 or mimeType.',
        },
        { status: 400 },
      );
    }

    const result = await transcribeVoiceAudio({
      audioBase64,
      mimeType,
      langHint,
    });

    if (result.ok) {
      return NextResponse.json(result, { status: 200 });
    }

    const status =
      result.code === 'invalid_audio'
        ? 400
        : result.code === 'daily_cap_reached'
          ? 429
          : 503;
    return NextResponse.json(result, { status });
  } catch (err) {
    logEvent('error', {
      route: 'api/voice-transcribe',
      errCode: 'voice_transcribe_unhandled',
      message: err instanceof Error ? err.message : 'Unexpected voice transcribe failure',
    });
    return NextResponse.json(
      {
        ok: false,
        fallbackToBrowser: true,
        code: 'upstream_unavailable',
        error: 'Voice recognition failed unexpectedly.',
      },
      { status: 500 },
    );
  }
}
