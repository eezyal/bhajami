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

export interface WebSpeechSession {
  stop: () => void;
  abort: () => void;
}

export interface StartWebSpeechOptions {
  lang?: string;
  timeoutMs?: number;
  onInterim: (transcript: string) => void;
  onFinal: (transcript: string) => void;
  onError: (friendlyMessage: string) => void;
  onEnd: () => void;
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

/**
 * Starts a single-utterance Web Speech API session (`SpeechRecognition` / `webkitSpeechRecognition`)
 * with interim transcript updates and an automatic 12-second safety timeout.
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
  recognition.maxAlternatives = 1;

  let finished = false;
  let lastTranscript = '';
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
    let interim = '';
    let finalText = '';
    for (let i = 0; i < event.results.length; i += 1) {
      const res = event.results[i];
      const text = res?.[0]?.transcript || '';
      if (!text) continue;
      if (res?.isFinal) {
        finalText += (finalText ? ' ' : '') + text;
      } else {
        interim += (interim ? ' ' : '') + text;
      }
    }
    const combined = (finalText || interim).trim();
    if (combined) {
      lastTranscript = combined;
      options.onInterim(combined);
    }
    if (finalText.trim() && !finished) {
      finished = true;
      cleanup();
      options.onFinal(finalText.trim());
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
    if (!finished && !abortedByCaller && lastTranscript.trim()) {
      finished = true;
      options.onFinal(lastTranscript.trim());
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

  return {
    stop: () => {
      try {
        recognition.stop();
      } catch {
        // ignore
      }
    },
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
