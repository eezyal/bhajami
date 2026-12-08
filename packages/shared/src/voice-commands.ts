import { containsIndicScript, transliterateIndicScriptToRoman } from './indic-translit';
import type { PreferredScriptPreference } from './user-prefs';

export type VoicePlaybackCommand = 'pause' | 'resume' | 'next' | 'previous' | 'shuffle';

export type VoiceCommandAction =
  | { kind: 'playback'; command: VoicePlaybackCommand }
  | { kind: 'projector_control'; command: 'open' | 'close' }
  | {
      kind: 'preference';
      preferredScript?: PreferredScriptPreference;
      showMeaning?: boolean;
    }
  | { kind: 'play_liked' }
  | { kind: 'play_playlist'; query: string }
  | { kind: 'project_search'; query: string }
  | { kind: 'play_search'; query: string; playAll: boolean }
  | { kind: 'search'; query: string };

export interface VoiceRecognitionLangOption {
  code: string;
  label: string;
  shortLabel: string;
}

export const DEFAULT_VOICE_RECOGNITION_LANG = 'en-IN';

export const VOICE_RECOGNITION_LANG_OPTIONS: ReadonlyArray<VoiceRecognitionLangOption> = [
  { code: 'en-IN', label: 'English (India)', shortLabel: 'EN-IN' },
  { code: 'hi-IN', label: 'हिन्दी (Hindi)', shortLabel: 'हिन्दी' },
  { code: 'mr-IN', label: 'मराठी (Marathi)', shortLabel: 'मराठी' },
  { code: 'ne-NP', label: 'नेपाली (Nepali)', shortLabel: 'नेपाली' },
  { code: 'te-IN', label: 'తెలుగు (Telugu)', shortLabel: 'తెలుగు' },
  { code: 'ta-IN', label: 'தமிழ் (Tamil)', shortLabel: 'தமிழ்' },
  { code: 'kn-IN', label: 'ಕನ್ನಡ (Kannada)', shortLabel: 'ಕನ್ನಡ' },
  { code: 'ml-IN', label: 'മലയാളം (Malayalam)', shortLabel: 'മലയാളം' },
  { code: 'gu-IN', label: 'ગુજરાતી (Gujarati)', shortLabel: 'ગુજરાતી' },
  { code: 'bn-IN', label: 'বাংলা (Bengali)', shortLabel: 'বাংলা' },
  { code: 'pa-IN', label: 'ਪੰਜਾਬੀ (Punjabi)', shortLabel: 'ਪੰਜਾਬੀ' },
  { code: 'ja-JP', label: '日本語 (Japanese)', shortLabel: '日本語' },
];

const SCRIPT_SPOKEN_ALIASES: Record<string, PreferredScriptPreference> = {
  auto: 'auto',
  default: 'auto',
  roman: 'roman',
  english: 'roman',
  transliteration: 'roman',
  devanagari: 'devanagari',
  hindi: 'devanagari',
  sanskrit: 'devanagari',
  marathi: 'devanagari',
  nepali: 'devanagari',
  telugu: 'telugu',
  tamil: 'tamil',
  kannada: 'kannada',
  malayalam: 'malayalam',
  gujarati: 'gujarati',
  punjabi: 'gurmukhi',
  gurmukhi: 'gurmukhi',
  bengali: 'bengali',
  bangla: 'bengali',
  assamese: 'assamese',
  odia: 'odia',
  oriya: 'odia',
  japanese: 'japanese',
};

const PLAY_ALL_INDICATOR_RE =
  /\b(?:all|every|songs|bhajans|bhajana|bhajanam|gaane|gana|paatalu|paatu|tracks|raga|ragam|raaga|deity|fast|slow|medium)\b/i;

function normalizeSpokenInput(raw: string): string {
  return String(raw || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/^[\s.,!?;:]+|[\s.,!?;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripWakeAndPolitePrefix(text: string): string {
  let out = text.trim();
  const prefixes = [
    /^(?:hey|ok|okay|hi)\s+(?:bhajami\s*sai|bhajami|sai)\b[,:\s]*/i,
    /^(?:bhajami\s*sai|bhajami)\b[,:\s]*/i,
    /^(?:please|kindly)\s+/i,
    /^(?:can|could|would)\s+you\s+(?:please\s+)?/i,
    /^i\s+(?:want|would\s+like)\s+to\s+/i,
  ];
  let changed = true;
  while (changed) {
    changed = false;
    for (const re of prefixes) {
      const next = out.replace(re, '').trim();
      if (next !== out) {
        out = next;
        changed = true;
      }
    }
  }
  return out;
}

function normalizeIndicCommandPrefixes(text: string): string {
  let out = text.trim();
  const lower = out.toLowerCase();

  // Single-word Indic transport commands
  if (/^(?:roko|ruk|ruko|pauz|pauj|thambao)$/.test(lower)) {
    return 'pause';
  }
  if (/^(?:agla|agala|nekst|aage)$/.test(lower)) {
    return 'next';
  }
  if (/^(?:pichla|pichhla|peechhe|piche)$/.test(lower)) {
    return 'previous';
  }

  // Leading transliterated "play" / "bajao" / "chalao" / "sunao"
  out = out.replace(/^(?:ple|plai|plea|bajao|bajaao|chalao|chalaao|sunao|sunaao)\s+/i, 'play ');

  // Trailing Indic playback verb ("<query> bajao" / "<query> play karo" / "<query> ple cheyi")
  const trailingPlay = out.match(
    /^(.+?)\s+(?:ple\s+karo|play\s+karo|ple\s+cheyi|play\s+cheyi|bajao|bajaao|chalao|chalaao|sunao|sunaao)$/i,
  );
  if (trailingPlay?.[1]) {
    out = `play ${trailingPlay[1].trim()}`;
  }

  return out;
}

function cleanQueryFillers(raw: string): string {
  return raw
    .replace(/\b(?:please|right\s+now|for\s+me)\b/gi, ' ')
    .replace(/^(?:all|some|any|the)\s+/i, '')
    .replace(/\s+(?:all|the)\s+/gi, ' ')
    .replace(
      /\b(?:songs|song|bhajans|bhajana|bhajanam|bhajan|gaane|gana|paatalu|paatu|tracks|track|music|lyrics)\b/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function matchSpokenScript(raw: string): PreferredScriptPreference | null {
  const tokens = raw
    .toLowerCase()
    .replace(/\b(?:script|lyrics|language|in|to|mode)\b/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  for (const token of tokens) {
    const mapped = SCRIPT_SPOKEN_ALIASES[token];
    if (mapped) return mapped;
  }
  return null;
}

/**
 * Parses a spoken Web Speech API transcript into a typed bhaJamISai action
 * (playback transport, projector, script/meaning preference, playlist, or phonetic search).
 */
export function parseVoiceCommand(transcript: string): VoiceCommandAction | null {
  const normalized = normalizeSpokenInput(transcript);
  if (!normalized) return null;

  const romanized = containsIndicScript(normalized)
    ? normalizeSpokenInput(transliterateIndicScriptToRoman(normalized))
    : normalized;
  if (!romanized) return null;

  const cleaned = normalizeIndicCommandPrefixes(
    stripWakeAndPolitePrefix(romanized).replace(/\s+please$/i, '').trim(),
  );
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();

  // 1. Direct playback transport commands
  if (/^(?:pause|pause\s+(?:audio|music|bhajan|song|playback)|stop(?:\s+(?:audio|music|playing|playback))?)$/.test(lower)) {
    return { kind: 'playback', command: 'pause' };
  }
  if (/^(?:play|resume|continue|unpause)(?:\s+(?:audio|music|bhajan|song|playback))?$/.test(lower)) {
    return { kind: 'playback', command: 'resume' };
  }
  if (/^(?:next|skip)(?:\s+(?:bhajan|song|track))?$/.test(lower)) {
    return { kind: 'playback', command: 'next' };
  }
  if (/^(?:previous|prev|go\s+back|back)(?:\s+(?:bhajan|song|track))?$/.test(lower)) {
    return { kind: 'playback', command: 'previous' };
  }
  if (/^(?:shuffle|reshuffle)(?:\s+(?:queue|bhajans|songs|all|picks))?$/.test(lower)) {
    return { kind: 'playback', command: 'shuffle' };
  }

  // 2. Projector open / close
  if (/^(?:open|start|launch|show)\s+(?:the\s+)?(?:projector|slideshow|big\s+lyrics(?:\s+view)?)$/.test(lower)) {
    return { kind: 'projector_control', command: 'open' };
  }
  if (/^(?:close|exit|stop|hide)\s+(?:the\s+)?(?:projector|slideshow|big\s+lyrics(?:\s+view)?)$/.test(lower)) {
    return { kind: 'projector_control', command: 'close' };
  }

  // 3. Meaning & script preferences
  if (/^(?:show|enable|turn\s+on)\s+(?:the\s+)?meaning$/.test(lower)) {
    return { kind: 'preference', showMeaning: true };
  }
  if (/^(?:hide|disable|turn\s+off)\s+(?:the\s+)?meaning$/.test(lower)) {
    return { kind: 'preference', showMeaning: false };
  }
  const scriptSwitchMatch = cleaned.match(
    /^(?:switch|change|set)(?:\s+(?:lyrics|script))?\s+to\s+(.+)$/i,
  ) ?? cleaned.match(/^(?:show|display|read)\s+(?:lyrics\s+in\s+)?(.+?)\s+(?:lyrics|script)$/i);
  if (scriptSwitchMatch?.[1]) {
    const matchedScript = matchSpokenScript(scriptSwitchMatch[1]);
    if (matchedScript) {
      return { kind: 'preference', preferredScript: matchedScript };
    }
  }

  // 4. Liked / Favorites playback
  if (
    /^(?:play|open|start|shuffle)\s+(?:all\s+)?(?:my\s+)?(?:liked|favou?rite|favou?rites)(?:\s+(?:bhajans|songs|tracks|list))?$/.test(
      lower,
    )
  ) {
    return { kind: 'play_liked' };
  }

  // 5. Saved personal playlist playback
  const playlistMatch =
    cleaned.match(/^(?:play|open|start)\s+(?:my\s+)?playlist\s+(.+)$/i) ??
    cleaned.match(/^(?:play|open|start)\s+(?:my\s+)?(.+?)\s+playlist$/i);
  if (playlistMatch?.[1]) {
    const playlistQuery = normalizeSpokenInput(playlistMatch[1]);
    if (playlistQuery) {
      return { kind: 'play_playlist', query: playlistQuery };
    }
  }

  // 6. Projector for a specific bhajan or filter
  const projectSearchMatch = cleaned.match(
    /^(?:project|open\s+projector\s+(?:for|on)|start\s+projector\s+(?:for|on)|show\s+slides\s+(?:for|of))\s+(.+)$/i,
  );
  if (projectSearchMatch?.[1]) {
    const query = cleanQueryFillers(projectSearchMatch[1]);
    if (query) {
      return { kind: 'project_search', query };
    }
  }

  // 7. Play a bhajan, raga, deity, tempo, or language query
  const playMatch = cleaned.match(/^(?:play|sing|listen\s+to|start)\s+(.+)$/i);
  if (playMatch?.[1]) {
    const rawTarget = playMatch[1].trim();
    const playAll = PLAY_ALL_INDICATOR_RE.test(rawTarget);
    const query = cleanQueryFillers(rawTarget);
    if (query) {
      return { kind: 'play_search', query, playAll };
    }
  }

  // 8. Explicit or bare search query
  const searchMatch = cleaned.match(/^(?:search(?:\s+for)?|find|look\s+up|show(?:\s+me)?)\s+(.+)$/i);
  if (searchMatch?.[1]) {
    const query = cleanQueryFillers(searchMatch[1]) || searchMatch[1].trim();
    if (query) {
      return { kind: 'search', query };
    }
  }

  const fallbackQuery = cleanQueryFillers(cleaned) || cleaned;
  return { kind: 'search', query: fallbackQuery };
}
