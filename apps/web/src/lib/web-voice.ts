import { DEFAULT_VOICE_RECOGNITION_LANG } from '@bhajami/shared';

interface BrowserSpeechRecognitionAlternative {
  transcript?: string;
  confidence?: number;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative | undefined;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex?: number;
  results: {
    length: number;
    [index: number]: BrowserSpeechRecognitionResult | undefined;
  };
}

interface BrowserSpeechRecognitionErrorEvent {
  error?: string;
  message?: string;
}

interface BrowserSpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognitionInstance;

export interface VoiceCaptureSession {
  finishEarly: () => void;
  abort: () => void;
}

/** @deprecated Use `VoiceCaptureSession` */
export type WebSpeechSession = VoiceCaptureSession & {
  stop: () => void;
};

export interface StartWebSpeechOptions {
  lang?: string;
  timeoutMs?: number;
  onInterim: (transcript: string) => void;
  onFinal: (transcript: string, alternatives: string[]) => void;
  onError: (friendlyMessage: string) => void;
  onEnd: () => void;
}

export interface AiVoiceFallbackMeta {
  code?: string;
  retryAfterSec?: number;
  httpStatus?: number;
}

export interface StartAiVoiceOptions {
  langHint?: string;
  maxDurationMs?: number;
  silenceStopMs?: number;
  noSpeechTimeoutMs?: number;
  onListening?: () => void;
  onTranscribing: () => void;
  onFinal: (transcript: string, alternatives: string[]) => void;
  onFallbackToBrowser: (reason: string, meta?: AiVoiceFallbackMeta) => void;
  onError: (friendlyMessage: string) => void;
  onEnd: () => void;
}

export async function checkIndicAiVoiceAvailability(): Promise<{
  available: boolean;
  code?: string;
  retryAfterSec?: number;
  reason?: string;
}> {
  if (typeof window === 'undefined') {
    return { available: true };
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch('/api/voice-transcribe', {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return { available: true };
    const data = (await res.json()) as {
      available?: boolean;
      code?: string;
      retryAfterSec?: number;
      reason?: string;
    };
    return {
      available: data.available !== false,
      code: data.code,
      retryAfterSec: typeof data.retryAfterSec === 'number' ? data.retryAfterSec : undefined,
      reason: typeof data.reason === 'string' ? data.reason : undefined,
    };
  } catch {
    return { available: true };
  } finally {
    window.clearTimeout(timer);
  }
}

function getSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionCtor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function isWebSpeechSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function isIndicAiVoiceSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    Boolean(navigator?.mediaDevices?.getUserMedia)
  );
}

function mapSpeechError(errorCode: string | undefined): string | null {
  switch ((errorCode || '').toLowerCase()) {
    case 'aborted':
      return null;
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission was denied. Allow mic access in your browser settings to use voice search.';
    case 'audio-capture':
      return 'No microphone was detected on this device.';
    case 'no-speech':
      return 'Did not hear any speech. Tap the mic and try again.';
    case 'network':
      return 'Speech recognition needs an internet connection on this browser.';
    default:
      return 'Could not capture voice right now. Please try again.';
  }
}

function collectRecognitionHypotheses(
  results: BrowserSpeechRecognitionEvent['results'],
  onlyFinal: boolean,
): string[] {
  let maxAlts = 1;
  for (let i = 0; i < results.length; i += 1) {
    const res = results[i];
    if (!res) continue;
    if (onlyFinal && !res.isFinal) continue;
    if (res.length > maxAlts) {
      maxAlts = Math.min(5, res.length);
    }
  }

  const out: string[] = [];
  const seen = new Set<string>();
  for (let altIdx = 0; altIdx < maxAlts; altIdx += 1) {
    let combined = '';
    for (let i = 0; i < results.length; i += 1) {
      const res = results[i];
      if (!res) continue;
      if (onlyFinal && !res.isFinal) continue;
      const text = (res[altIdx]?.transcript || res[0]?.transcript || '').trim();
      if (text) {
        combined += (combined ? ' ' : '') + text;
      }
    }
    const clean = combined.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

/**
 * Starts a single-utterance Web Speech API session (`SpeechRecognition` / `webkitSpeechRecognition`)
 * with `maxAlternatives = 5`, interim transcript updates, and an automatic safety timeout.
 */
export function startWebSpeechRecognition(
  options: StartWebSpeechOptions,
): WebSpeechSession | null {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) return null;

  const recognition = new Ctor();
  recognition.lang = (options.lang || DEFAULT_VOICE_RECOGNITION_LANG).trim();
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 5;

  let finished = false;
  let lastTranscript = '';
  let lastAlternatives: string[] = [];
  let abortedByCaller = false;

  const timeoutMs = Math.max(3000, options.timeoutMs ?? 12000);
  const safetyTimer = window.setTimeout(() => {
    if (!finished) {
      try {
        recognition.stop();
      } catch {
        // ignore
      }
    }
  }, timeoutMs);

  const cleanup = () => {
    window.clearTimeout(safetyTimer);
  };

  recognition.onresult = (event) => {
    const finalHypotheses = collectRecognitionHypotheses(event.results, true);
    const interimHypotheses = collectRecognitionHypotheses(event.results, false);
    const combined = (finalHypotheses[0] || interimHypotheses[0] || '').trim();
    const alts =
      finalHypotheses.length > 0 ? finalHypotheses : interimHypotheses;

    if (combined) {
      lastTranscript = combined;
      lastAlternatives = alts.slice(1);
      options.onInterim(combined);
    }
    if (finalHypotheses.length > 0 && !finished) {
      finished = true;
      cleanup();
      options.onFinal(finalHypotheses[0], finalHypotheses.slice(1));
    }
  };

  recognition.onerror = (event) => {
    if (abortedByCaller) return;
    const friendly = mapSpeechError(event?.error);
    finished = true;
    cleanup();
    if (friendly) {
      options.onError(friendly);
    }
  };

  recognition.onend = () => {
    cleanup();
    if (abortedByCaller) {
      return;
    }
    if (!finished && lastTranscript.trim()) {
      finished = true;
      options.onFinal(lastTranscript.trim(), lastAlternatives);
    }
    options.onEnd();
  };

  try {
    recognition.start();
  } catch {
    cleanup();
    options.onError('Could not start microphone recognition. Please try again.');
    return null;
  }

  const finishEarly = () => {
    try {
      recognition.stop();
    } catch {
      // ignore
    }
  };

  return {
    stop: finishEarly,
    finishEarly,
    abort: () => {
      abortedByCaller = true;
      finished = true;
      cleanup();
      try {
        recognition.abort();
      } catch {
        // ignore
      }
    },
  };
}

function pickSupportedRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4;codecs=mp4a.40.2',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return undefined;
}

function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read audio clip.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Captures a short voice command via `MediaRecorder` with automatic Web Audio silence
 * detection, then sends it to `/api/voice-transcribe` (Gemini Indic AI). Automatically
 * signals `onFallbackToBrowser` if the endpoint is unavailable, capped, or offline.
 */
export function startAiVoiceRecording(
  options: StartAiVoiceOptions,
): VoiceCaptureSession | null {
  if (!isIndicAiVoiceSupported()) {
    return null;
  }

  let abortedByCaller = false;
  let abortedNoSpeech = false;
  let stopRequested = false;
  let finished = false;
  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;
  let audioCtx: AudioContext | null = null;
  let vadInterval: number | null = null;
  let maxTimer: number | null = null;
  let fetchController: AbortController | null = null;

  const cleanupHardware = () => {
    if (vadInterval !== null) {
      window.clearInterval(vadInterval);
      vadInterval = null;
    }
    if (maxTimer !== null) {
      window.clearTimeout(maxTimer);
      maxTimer = null;
    }
    if (audioCtx) {
      try {
        void audioCtx.close();
      } catch {
        // ignore
      }
      audioCtx = null;
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      stream = null;
    }
  };

  const stopRecorderForSubmit = () => {
    if (stopRequested || abortedByCaller || abortedNoSpeech) return;
    stopRequested = true;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        cleanupHardware();
      }
    }
  };

  const maxDurationMs = Math.max(3000, Math.min(8000, options.maxDurationMs ?? 7500));
  const silenceStopMs = Math.max(600, options.silenceStopMs ?? 1500);
  const noSpeechTimeoutMs = Math.max(3000, options.noSpeechTimeoutMs ?? 6000);
  const minSpeechWindowMs = 550;

  void (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch (err) {
      cleanupHardware();
      if (abortedByCaller) return;
      const errName = err instanceof Error ? err.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        options.onError(
          'Microphone permission was denied. Allow mic access in your browser settings to use voice search.',
        );
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        options.onError('No microphone was detected on this device.');
      } else {
        options.onFallbackToBrowser('Could not open microphone recorder.');
      }
      options.onEnd();
      return;
    }

    if (abortedByCaller) {
      cleanupHardware();
      return;
    }

    try {
      const preferredMime = pickSupportedRecorderMimeType();
      recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime, audioBitsPerSecond: 24_000 })
        : new MediaRecorder(stream);
    } catch {
      cleanupHardware();
      if (!abortedByCaller) {
        options.onFallbackToBrowser('Browser MediaRecorder could not start.');
        options.onEnd();
      }
      return;
    }

    const chunks: BlobPart[] = [];
    const actualMime = recorder.mimeType || 'audio/webm';

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunks.push(ev.data);
      }
    };

    recorder.onerror = () => {
      cleanupHardware();
      if (!abortedByCaller && !finished) {
        finished = true;
        options.onFallbackToBrowser('Audio recording encountered an error.');
        options.onEnd();
      }
    };

    recorder.onstop = () => {
      cleanupHardware();
      if (abortedByCaller || finished) {
        return;
      }
      if (abortedNoSpeech) {
        finished = true;
        options.onError('Did not hear any speech. Tap the mic and try again.');
        options.onEnd();
        return;
      }

      const blob = new Blob(chunks, { type: actualMime });
      if (blob.size < 512) {
        finished = true;
        options.onError('Did not hear any speech. Tap the mic and try again.');
        options.onEnd();
        return;
      }

      void (async () => {
        try {
          options.onTranscribing();
          const audioBase64 = await readBlobAsBase64(blob);
          if (abortedByCaller) return;

          fetchController = new AbortController();
          const fetchTimer = window.setTimeout(() => fetchController?.abort(), 12_000);
          let res: Response;
          try {
            res = await fetch('/api/voice-transcribe', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                audioBase64,
                mimeType: blob.type || actualMime,
                langHint: options.langHint,
              }),
              signal: fetchController.signal,
            });
          } finally {
            window.clearTimeout(fetchTimer);
            fetchController = null;
          }

          if (abortedByCaller) return;

          interface VoiceTranscribeHttpPayload {
            ok?: boolean;
            transcript?: string;
            alternates?: unknown;
            fallbackToBrowser?: boolean;
            code?: string;
            retryAfterSec?: number;
            error?: string;
          }
          let data: VoiceTranscribeHttpPayload | null = null;
          try {
            data = (await res.json()) as VoiceTranscribeHttpPayload | null;
          } catch {
            data = null;
          }

          if (res.ok && data?.ok) {
            finished = true;
            const transcript = (data.transcript || '').trim();
            if (!transcript) {
              options.onError('Did not hear any speech. Tap the mic and try again.');
            } else {
              const alts = Array.isArray(data.alternates)
                ? data.alternates.filter((a): a is string => typeof a === 'string')
                : [];
              options.onFinal(transcript, alts);
            }
            options.onEnd();
            return;
          }

          finished = true;
          if (data?.fallbackToBrowser || res.status >= 500 || res.status === 429) {
            const retryHeader = Number.parseInt(res.headers.get('Retry-After') || '', 10);
            const retryAfterSec =
              typeof data?.retryAfterSec === 'number' && data.retryAfterSec > 0
                ? data.retryAfterSec
                : Number.isFinite(retryHeader) && retryHeader > 0
                  ? retryHeader
                  : undefined;
            options.onFallbackToBrowser(
              data?.error || 'Indic AI voice recognition is unavailable right now.',
              {
                code: data?.code,
                retryAfterSec,
                httpStatus: res.status,
              },
            );
          } else {
            options.onError(
              data?.error || 'Could not understand that voice clip. Please try again.',
            );
          }
          options.onEnd();
        } catch {
          if (abortedByCaller || finished) return;
          finished = true;
          options.onFallbackToBrowser('Network issue reaching Indic AI voice service.', {
            code: 'network_error',
            retryAfterSec: 45,
          });
          options.onEnd();
        }
      })();
    };

    // Setup optional Web Audio silence auto-stop so user doesn't have to tap Done
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        audioCtx = new AudioCtx();
        if (audioCtx.state === 'suspended') {
          void audioCtx.resume().catch(() => {});
        }
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 1024;
        source.connect(analyser);
        const sampleBuf = new Float32Array(analyser.fftSize);
        const startedAt = Date.now();
        let voiceFrames = 0;
        let speechDetected = false;
        let firstSpeechAt = 0;
        let lastSoundAt = startedAt;

        vadInterval = window.setInterval(() => {
          if (abortedByCaller || stopRequested) return;
          // On mobile Safari/Chrome, a suspended AudioContext yields flat zeros;
          // don't falsely discard speech — let Done or maxDurationMs submit instead.
          if (audioCtx && audioCtx.state !== 'running') {
            return;
          }
          analyser.getFloatTimeDomainData(sampleBuf);
          let sumSq = 0;
          for (let i = 0; i < sampleBuf.length; i += 1) {
            const v = sampleBuf[i];
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / sampleBuf.length);
          const now = Date.now();
          if (rms > 0.014) {
            voiceFrames += 1;
            lastSoundAt = now;
            if (voiceFrames >= 2 && !speechDetected) {
              speechDetected = true;
              firstSpeechAt = now;
            }
          } else if (speechDetected && rms > 0.009) {
            lastSoundAt = now;
          }

          if (
            speechDetected &&
            now - firstSpeechAt >= minSpeechWindowMs &&
            now - lastSoundAt >= silenceStopMs
          ) {
            stopRecorderForSubmit();
          } else if (!speechDetected && now - startedAt >= noSpeechTimeoutMs) {
            abortedNoSpeech = true;
            if (recorder && recorder.state !== 'inactive') {
              try {
                recorder.stop();
              } catch {
                cleanupHardware();
              }
            }
          }
        }, 100);
      }
    } catch {
      // Ignore Web Audio VAD setup issues; safety timer + Done button remain active
    }

    maxTimer = window.setTimeout(() => {
      stopRecorderForSubmit();
    }, maxDurationMs);

    try {
      recorder.start(250);
      options.onListening?.();
    } catch {
      cleanupHardware();
      if (!abortedByCaller) {
        finished = true;
        options.onFallbackToBrowser('Could not start audio recording.');
        options.onEnd();
      }
    }
  })();

  return {
    finishEarly: () => {
      stopRecorderForSubmit();
    },
    abort: () => {
      abortedByCaller = true;
      finished = true;
      try {
        fetchController?.abort();
      } catch {
        // ignore
      }
      fetchController = null;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }
      cleanupHardware();
    },
  };
}
