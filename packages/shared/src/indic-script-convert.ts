import { containsJapaneseScript, convertRomajiLinesToJapaneseKana } from './japanese-script-convert';
import { filterAuthenticLyricsSets } from './missing-fields';
import type { LyricsScriptKind, LyricsSet } from './types';
import { mapScriptLabelToKind } from './user-prefs';

export const INDIC_TRANSLIT_LANGUAGE_TOKENS = [
  'sanskrit',
  'hindi',
  'tamil',
  'telugu',
  'kannada',
  'malayalam',
  'marathi',
  'gujarati',
  'bengali',
  'punjabi',
  'odia',
  'oriya',
  'assamese',
  'awadhi',
  'braj',
  'bhojpuri',
  'maithili',
  'konkani',
  'nepali',
] as const;

/**
 * Returns true when a bhajan's catalog language includes any Indian/Indic language
 * eligible for Devanagari master transliteration -> 9-script offline derivation.
 * Pure English, Spanish, Japanese, French, Portuguese, etc. return false.
 */
export function isIndicTranslitLanguage(language?: string | null): boolean {
  const lower = String(language ?? '').trim().toLowerCase();
  if (!lower) return false;
  return INDIC_TRANSLIT_LANGUAGE_TOKENS.some((tok) => lower.includes(tok));
}

export const DERIVED_INDIC_SCRIPTS = [
  'telugu',
  'tamil',
  'kannada',
  'malayalam',
  'gujarati',
  'gurmukhi',
  'bengali',
  'assamese',
] as const;

export type DerivedIndicScriptKind = (typeof DERIVED_INDIC_SCRIPTS)[number];

const DERIVED_SCRIPT_LABELS: Record<DerivedIndicScriptKind, string> = {
  telugu: 'Telugu',
  tamil: 'Tamil',
  kannada: 'Kannada',
  malayalam: 'Malayalam',
  gujarati: 'Gujarati',
  gurmukhi: 'Punjabi (Gurmukhi)',
  bengali: 'Bengali',
  assamese: 'Assamese',
};

const DEVANAGARI_RE = /[\u0900-\u097F]/;
const LATIN_ALPHA_RE = /[A-Za-z]/;

/** Returns true when `text` contains any Devanagari Unicode character. */
export function containsDevanagari(text: string): boolean {
  return DEVANAGARI_RE.test(text);
}

/**
 * Inspects actual Unicode codepoints in `lines` to detect the script accurately,
 * returning `null` when lines only contain Latin / ASCII characters.
 */
export function detectActualUnicodeScript(lines: readonly string[]): LyricsScriptKind | null {
  const joined = lines.join('\n');
  if (!joined) return null;
  if (/[\u0900-\u097F]/.test(joined)) return 'devanagari';
  if (/[\u0C00-\u0C7F]/.test(joined)) return 'telugu';
  if (/[\u0B80-\u0BFF]/.test(joined)) return 'tamil';
  if (/[\u0C80-\u0CFF]/.test(joined)) return 'kannada';
  if (/[\u0D00-\u0D7F]/.test(joined)) return 'malayalam';
  if (/[\u09F0\u09F1]/.test(joined)) return 'assamese';
  if (/[\u0980-\u09FF]/.test(joined)) return 'bengali';
  if (/[\u0A80-\u0AFF]/.test(joined)) return 'gujarati';
  if (/[\u0B00-\u0B7F]/.test(joined)) return 'odia';
  if (/[\u0A00-\u0A7F]/.test(joined)) return 'gurmukhi';
  if (/[\u0600-\u06FF]/.test(joined)) return 'arabic';
  if (/[\u0400-\u04FF]/.test(joined)) return 'cyrillic';
  if (/[\u3040-\u30FF]/.test(joined)) return 'japanese';
  if (/[\u4E00-\u9FFF]/.test(joined)) return 'cjk';
  return null;
}

/**
 * Normalizes mislabeled `LyricsSet` entries (e.g. pure ASCII Roman lyrics tagged `devanagari`).
 */
export function normalizeLyricsSetScript(set: LyricsSet): LyricsSet {
  const detected = detectActualUnicodeScript(set.lines);
  if (detected) {
    if (detected === 'bengali' && set.script === 'assamese') {
      return set;
    }
    if (set.script !== detected) {
      return { ...set, script: detected };
    }
    return set;
  }
  const joined = set.lines.join('\n');
  if (LATIN_ALPHA_RE.test(joined) && set.script !== 'roman') {
    return { ...set, script: 'roman' };
  }
  return set;
}

const PRECOMPOSED_DEVANAGARI_NUKTA: Record<number, string> = {
  0x0958: '\u0915\u093C', // क़
  0x0959: '\u0916\u093C', // ख़
  0x095A: '\u0917\u093C', // ग़
  0x095B: '\u091C\u093C', // ज़
  0x095C: '\u0921\u093C', // ड़
  0x095D: '\u0922\u093C', // ढ़
  0x095E: '\u092B\u093C', // फ़
  0x095F: '\u092F\u093C', // य़
};

function expandPrecomposedDevanagariNukta(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    const expanded = PRECOMPOSED_DEVANAGARI_NUKTA[code];
    out += expanded !== undefined ? expanded : text[i];
  }
  return out;
}

function isDevanagariChar(code: number): boolean {
  return code >= 0x0900 && code <= 0x097F;
}

function isDevanagariConsonant(code: number): boolean {
  return code >= 0x0915 && code <= 0x0939;
}

function isDevanagariLetterOrMark(code: number): boolean {
  return (
    (code >= 0x0901 && code <= 0x093D) ||
    (code >= 0x093E && code <= 0x094D) ||
    (code >= 0x0950 && code <= 0x095F) ||
    (code >= 0x0960 && code <= 0x0963)
  );
}

// ---------------------------------------------------------------------------
// Telugu, Kannada, Malayalam, Gujarati, Bengali, Assamese via clean Brahmi tables
// ---------------------------------------------------------------------------

type BrahmiTarget = 'telugu' | 'kannada' | 'malayalam' | 'gujarati' | 'bengali' | 'assamese';

const BRAHMI_BASE: Record<BrahmiTarget, number> = {
  bengali: 0x0980,
  assamese: 0x0980,
  gujarati: 0x0A80,
  telugu: 0x0C00,
  kannada: 0x0C80,
  malayalam: 0x0D00,
};

const OM_MAP: Record<BrahmiTarget, string> = {
  telugu: '\u0C13\u0C02',
  kannada: '\u0C93\u0C82',
  malayalam: '\u0D13\u0D02',
  gujarati: '\u0AD0',
  bengali: '\u0993\u0981',
  assamese: '\u0993\u0981',
};

const MALAYALAM_CHILLU: Record<number, string> = {
  0x0923: '\u0D7A', // ण् -> ൺ
  0x0928: '\u0D7B', // न् -> ൻ
  0x0930: '\u0D7C', // र् -> ർ
  0x0932: '\u0D7D', // ल् -> ൽ
  0x0933: '\u0D7E', // ळ् -> ൾ
};

function convertDevanagariToBrahmi(rawText: string, target: BrahmiTarget): string {
  const text = expandPrecomposedDevanagariNukta(rawText);
  const base = BRAHMI_BASE[target];
  const isSouth = target === 'telugu' || target === 'kannada' || target === 'malayalam';
  const isEast = target === 'bengali' || target === 'assamese';
  let out = '';
  const len = text.length;

  for (let i = 0; i < len; i += 1) {
    const code = text.charCodeAt(i);
    if (!isDevanagariChar(code)) {
      out += text[i];
      continue;
    }

    const offset = code - 0x0900;

    // Sacred Om
    if (offset === 0x50) {
      out += OM_MAP[target];
      continue;
    }

    // Danda / Double Danda
    if (offset === 0x64 || offset === 0x65) {
      continue;
    }

    // Indic digits 0-9 -> ASCII digits for clean cross-script readability
    if (offset >= 0x66 && offset <= 0x6F) {
      out += String(offset - 0x66);
      continue;
    }

    // Candrabindu (ँ) & Anusvara (ं)
    if (offset === 0x01 || offset === 0x02) {
      if (offset === 0x01 && (target === 'gujarati' || isEast)) {
        out += String.fromCharCode(base + 0x01);
      } else {
        out += String.fromCharCode(base + 0x02);
      }
      continue;
    }

    // Visarga (ः)
    if (offset === 0x03) {
      out += String.fromCharCode(base + 0x03);
      continue;
    }

    // Avagraha (ऽ)
    if (offset === 0x3D) {
      out += String.fromCharCode(base + 0x3D);
      continue;
    }

    // Nukta (़) standalone
    if (offset === 0x3C) {
      continue;
    }

    // Independent vowels
    if (offset >= 0x04 && offset <= 0x14) {
      if (offset === 0x04) {
        out += String.fromCharCode(base + 0x05);
      } else if (offset === 0x0D || offset === 0x0E) {
        // ऍ / ऎ -> long E in South/East/Gujarati
        out += String.fromCharCode(base + 0x0F);
      } else if (offset === 0x11 || offset === 0x12) {
        // ऑ / ऒ -> long O
        out += String.fromCharCode(base + 0x13);
      } else if (offset === 0x0C && target === 'gujarati') {
        out += String.fromCharCode(base + 0x0B);
      } else {
        out += String.fromCharCode(base + offset);
      }
      continue;
    }

    // Vocalic RR / LL
    if (offset === 0x60 || offset === 0x61) {
      out += String.fromCharCode(base + (offset === 0x60 ? 0x0B : 0x0C));
      continue;
    }

    // Vowel matras
    if (offset >= 0x3E && offset <= 0x4C) {
      if (offset === 0x45 || offset === 0x46) {
        // ॅ / ॆ -> long े
        out += String.fromCharCode(base + 0x47);
      } else if (offset === 0x49 || offset === 0x4A) {
        // ॉ / ॊ -> long ो
        out += String.fromCharCode(base + 0x4B);
      } else if (offset === 0x44 && target === 'gujarati') {
        out += String.fromCharCode(base + 0x43);
      } else {
        out += String.fromCharCode(base + offset);
      }
      continue;
    }

    // Virama (्)
    if (offset === 0x4D) {
      out += String.fromCharCode(base + 0x4D);
      continue;
    }

    // Consonants (0x15..0x39)
    if (offset >= 0x15 && offset <= 0x39) {
      const nextCode = i + 1 < len ? text.charCodeAt(i + 1) : 0;
      const hasNukta = nextCode === 0x093C;
      const afterConsIdx = hasNukta ? i + 2 : i + 1;
      const afterConsCode = afterConsIdx < len ? text.charCodeAt(afterConsIdx) : 0;

      // Malayalam word-final chillu & anusvara (म् -> ം, न् -> ൻ, र् -> ർ, ल् -> ൽ, ळ् -> ൾ, ण् -> ൺ)
      if (target === 'malayalam' && !hasNukta && afterConsCode === 0x094D) {
        const afterViramaCode = afterConsIdx + 1 < len ? text.charCodeAt(afterConsIdx + 1) : 0;
        const atWordEnd = !isDevanagariLetterOrMark(afterViramaCode);
        if (atWordEnd) {
          if (code === 0x092E) {
            out += '\u0D02'; // म् -> ം
            i = afterConsIdx;
            continue;
          }
          const chillu = MALAYALAM_CHILLU[code];
          if (chillu) {
            out += chillu;
            i = afterConsIdx;
            continue;
          }
        }
      }

      if (hasNukta) {
        i += 1; // consume nukta
      }

      if (isEast) {
        // Handle Bengali/Assamese precomposed nukta consonants
        if (hasNukta && code === 0x0921) {
          out += '\u09DC'; // ড়
          continue;
        }
        if (hasNukta && code === 0x0922) {
          out += '\u09DD'; // ঢ়
          continue;
        }
        if (hasNukta && code === 0x092F) {
          out += '\u09DF'; // য়
          continue;
        }
        // Assamese distinct र -> ৰ (U+09F0) and व -> ৱ (U+09F1)
        if (target === 'assamese') {
          if (code === 0x0930) {
            out += '\u09F0';
            continue;
          }
          if (code === 0x0935) {
            out += '\u09F1';
            continue;
          }
        }
        // Bengali/Assamese map व -> ब (0x09AC) and ळ -> ल (0x09B2)
        if (code === 0x0935) {
          out += '\u09AC';
          continue;
        }
        if (code === 0x0933 || code === 0x0934) {
          out += '\u09B2';
          continue;
        }
        if (code === 0x0929) {
          out += '\u09A8';
          continue;
        }
        if (code === 0x0931) {
          out += target === 'assamese' ? '\u09F0' : '\u09B0';
          continue;
        }
        out += String.fromCharCode(base + offset);
        continue;
      }

      // Gujarati & South Indian consonant fallbacks for Devanagari extras (ऩ ऱ ऴ)
      if (offset === 0x29) {
        out += String.fromCharCode(base + 0x28);
        continue;
      }
      if (offset === 0x31) {
        out += String.fromCharCode(base + (isSouth ? 0x31 : 0x30));
        continue;
      }
      if (offset === 0x34) {
        out += String.fromCharCode(base + 0x33);
        continue;
      }

      out += String.fromCharCode(base + offset);
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// Tamil + Grantha (plain Tamil + ஜ ஶ ஷ ஸ ஹ, long ஏ/ே/ఓ/ో, homorganic nasals)
// ---------------------------------------------------------------------------

const TAMIL_VOWELS: Record<number, string> = {
  0x0904: '\u0B85',
  0x0905: '\u0B85', // अ -> அ
  0x0906: '\u0B86', // आ -> ஆ
  0x0907: '\u0B87', // इ -> இ
  0x0908: '\u0B88', // ई -> ஈ
  0x0909: '\u0B89', // उ -> உ
  0x090A: '\u0B8A', // ऊ -> ஊ
  0x090B: '\u0BB0\u0BC1', // ऋ -> ரு
  0x090C: '\u0BB2\u0BC1', // ऌ -> லு
  0x090D: '\u0B8F',
  0x090E: '\u0B8F',
  0x090F: '\u0B8F', // ए -> ஏ
  0x0910: '\u0B90', // ऐ -> ஐ
  0x0911: '\u0B93',
  0x0912: '\u0B93',
  0x0913: '\u0B93', // ओ -> ஓ
  0x0914: '\u0B94', // औ -> ஔ
};

const TAMIL_MATRAS: Record<number, string> = {
  0x093E: '\u0BBE', // ा -> ா
  0x093F: '\u0BBF', // ि -> ி
  0x0940: '\u0BC0', // ी -> ீ
  0x0941: '\u0BC1', // ु -> ு
  0x0942: '\u0BC2', // ू -> ூ
  0x0943: '\u0BCD\u0BB0\u0BC1', // ृ -> ்ரு
  0x0944: '\u0BCD\u0BB0\u0BC2',
  0x0945: '\u0BC7',
  0x0946: '\u0BC7',
  0x0947: '\u0BC7', // े -> ே
  0x0948: '\u0BC8', // ै -> ை
  0x0949: '\u0BCB',
  0x094A: '\u0BCB',
  0x094B: '\u0BCB', // ो -> ோ
  0x094C: '\u0BCC', // ौ -> ௌ
  0x094D: '\u0BCD', // ् -> ்
};

const TAMIL_CONSONANTS: Record<number, string> = {
  0x0915: '\u0B95', // क -> க
  0x0916: '\u0B95', // ख -> க
  0x0917: '\u0B95', // ग -> க
  0x0918: '\u0B95', // घ -> க
  0x0919: '\u0B99', // ङ -> ங
  0x091A: '\u0B9A', // च -> ச
  0x091B: '\u0B9A', // छ -> ச
  0x091C: '\u0B9C', // ज -> ஜ
  0x091D: '\u0B9C', // झ -> ஜ
  0x091E: '\u0B9E', // ञ -> ஞ
  0x091F: '\u0B9F', // ट -> ட
  0x0920: '\u0B9F', // ठ -> ட
  0x0921: '\u0B9F', // ड -> ட
  0x0922: '\u0B9F', // ढ -> ட
  0x0923: '\u0BA3', // ण -> ண
  0x0924: '\u0BA4', // त -> த
  0x0925: '\u0BA4', // थ -> த
  0x0926: '\u0BA4', // द -> த
  0x0927: '\u0BA4', // ध -> த
  0x0928: '\u0BA8', // न -> ந
  0x0929: '\u0BA9', // ऩ -> ன
  0x092A: '\u0BAA', // प -> ப
  0x092B: '\u0BAA', // फ -> ப
  0x092C: '\u0BAA', // ब -> ப
  0x092D: '\u0BAA', // भ -> ப
  0x092E: '\u0BAE', // म -> ம
  0x092F: '\u0BAF', // य -> ய
  0x0930: '\u0BB0', // र -> ர
  0x0931: '\u0BB1', // ऱ -> ற
  0x0932: '\u0BB2', // ल -> ல
  0x0933: '\u0BB3', // ळ -> ள
  0x0934: '\u0BB4', // ऴ -> ழ
  0x0935: '\u0BB5', // व -> வ
  0x0936: '\u0BB6', // श -> ஶ
  0x0937: '\u0BB7', // ष -> ஷ
  0x0938: '\u0BB8', // स -> ஸ
  0x0939: '\u0BB9', // ह -> ஹ
};

function tamilHomorganicNasal(nextConsCode: number): string {
  if (nextConsCode >= 0x0915 && nextConsCode <= 0x0919) return '\u0B99\u0BCD'; // ங்
  if (nextConsCode >= 0x091A && nextConsCode <= 0x091E) return '\u0B9E\u0BCD'; // ஞ்
  if (nextConsCode >= 0x091F && nextConsCode <= 0x0923) return '\u0BA3\u0BCD'; // ண்
  if (nextConsCode >= 0x0924 && nextConsCode <= 0x0928) return '\u0BA8\u0BCD'; // ந்
  return '\u0BAE\u0BCD'; // ம்
}

function convertDevanagariToTamil(rawText: string): string {
  const text = expandPrecomposedDevanagariNukta(rawText);
  let out = '';
  const len = text.length;

  for (let i = 0; i < len; i += 1) {
    const code = text.charCodeAt(i);
    if (!isDevanagariChar(code)) {
      out += text[i];
      continue;
    }

    if (code === 0x0950) {
      out += '\u0BD0'; // ௐ
      continue;
    }
    if (code === 0x0964 || code === 0x0965 || code === 0x093C || code === 0x093D) {
      continue;
    }
    if (code >= 0x0966 && code <= 0x096F) {
      out += String(code - 0x0966);
      continue;
    }
    if (code === 0x0901 || code === 0x0902) {
      const nextCode = i + 1 < len ? text.charCodeAt(i + 1) : 0;
      out += tamilHomorganicNasal(nextCode);
      continue;
    }
    if (code === 0x0903) {
      out += '\u0B83'; // ஃ
      continue;
    }

    const vowel = TAMIL_VOWELS[code];
    if (vowel !== undefined) {
      out += vowel;
      continue;
    }

    const matra = TAMIL_MATRAS[code];
    if (matra !== undefined) {
      out += matra;
      continue;
    }

    const cons = TAMIL_CONSONANTS[code];
    if (cons !== undefined) {
      if (i + 1 < len && text.charCodeAt(i + 1) === 0x093C) {
        i += 1;
      }
      out += cons;
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// Gurmukhi (Punjabi) — explicit vowels, tippi vs bindi, addak geminates
// ---------------------------------------------------------------------------

const GURMUKHI_VOWELS: Record<number, { char: string; useTippi: boolean }> = {
  0x0904: { char: '\u0A05', useTippi: true },
  0x0905: { char: '\u0A05', useTippi: true }, // अ -> ਅ
  0x0906: { char: '\u0A06', useTippi: false }, // आ -> ਆ
  0x0907: { char: '\u0A07', useTippi: true }, // इ -> ਇ
  0x0908: { char: '\u0A08', useTippi: false }, // ई -> ਈ
  0x0909: { char: '\u0A09', useTippi: true }, // उ -> ਉ
  0x090A: { char: '\u0A0A', useTippi: false }, // ऊ -> ਊ
  0x090B: { char: '\u0A30\u0A3F', useTippi: true }, // ऋ -> ਰਿ
  0x090C: { char: '\u0A32\u0A3F', useTippi: true },
  0x090D: { char: '\u0A0F', useTippi: false },
  0x090E: { char: '\u0A0F', useTippi: false },
  0x090F: { char: '\u0A0F', useTippi: false }, // ए -> ਏ
  0x0910: { char: '\u0A10', useTippi: false }, // ऐ -> ਐ
  0x0911: { char: '\u0A13', useTippi: false },
  0x0912: { char: '\u0A13', useTippi: false },
  0x0913: { char: '\u0A13', useTippi: false }, // ओ -> ਓ
  0x0914: { char: '\u0A14', useTippi: false }, // औ -> ਔ
};

const GURMUKHI_MATRAS: Record<number, { char: string; useTippi: boolean }> = {
  0x093E: { char: '\u0A3E', useTippi: false }, // ा -> ਾ
  0x093F: { char: '\u0A3F', useTippi: true }, // ि -> ਿ
  0x0940: { char: '\u0A40', useTippi: false }, // ी -> ੀ
  0x0941: { char: '\u0A41', useTippi: true }, // ु -> ੁ
  0x0942: { char: '\u0A42', useTippi: true }, // ू -> ੂ
  0x0943: { char: '\u0A4D\u0A30\u0A3F', useTippi: true }, // ृ -> ੍ਰਿ
  0x0944: { char: '\u0A4D\u0A30\u0A40', useTippi: false },
  0x0945: { char: '\u0A47', useTippi: false },
  0x0946: { char: '\u0A47', useTippi: false },
  0x0947: { char: '\u0A47', useTippi: false }, // े -> ੇ
  0x0948: { char: '\u0A48', useTippi: false }, // ै -> ੈ
  0x0949: { char: '\u0A4B', useTippi: false },
  0x094A: { char: '\u0A4B', useTippi: false },
  0x094B: { char: '\u0A4B', useTippi: false }, // ो -> ੋ
  0x094C: { char: '\u0A4C', useTippi: false }, // ौ -> ੌ
  0x094D: { char: '\u0A4D', useTippi: false }, // ् -> ੍
};

const GURMUKHI_CONSONANTS: Record<number, string> = {
  0x0915: '\u0A15', // क -> ਕ
  0x0916: '\u0A16', // ख -> ਖ
  0x0917: '\u0A17', // ग -> ਗ
  0x0918: '\u0A18', // घ -> ਘ
  0x0919: '\u0A19', // ङ -> ਙ
  0x091A: '\u0A1A', // च -> ਚ
  0x091B: '\u0A1B', // छ -> ਛ
  0x091C: '\u0A1C', // ज -> ਜ
  0x091D: '\u0A1D', // झ -> ਝ
  0x091E: '\u0A1E', // ञ -> ਞ
  0x091F: '\u0A1F', // ट -> ਟ
  0x0920: '\u0A20', // ठ -> ਠ
  0x0921: '\u0A21', // ड -> ਡ
  0x0922: '\u0A22', // ढ -> ਢ
  0x0923: '\u0A23', // ण -> ਣ
  0x0924: '\u0A24', // त -> ਤ
  0x0925: '\u0A25', // थ -> ਥ
  0x0926: '\u0A26', // द -> ਦ
  0x0927: '\u0A27', // ध -> ਧ
  0x0928: '\u0A28', // न -> ਨ
  0x0929: '\u0A28',
  0x092A: '\u0A2A', // प -> ਪ
  0x092B: '\u0A2B', // फ -> ਫ
  0x092C: '\u0A2C', // ब -> ਬ
  0x092D: '\u0A2D', // भ -> ਭ
  0x092E: '\u0A2E', // म -> ਮ
  0x092F: '\u0A2F', // य -> ਯ
  0x0930: '\u0A30', // र -> ਰ
  0x0931: '\u0A30',
  0x0932: '\u0A32', // ल -> ਲ
  0x0933: '\u0A32\u0A3C', // ळ -> ਲ਼
  0x0934: '\u0A32\u0A3C',
  0x0935: '\u0A35', // व -> ਵ
  0x0936: '\u0A36', // श -> ਸ਼
  0x0937: '\u0A36', // ष -> ਸ਼
  0x0938: '\u0A38', // स -> ਸ
  0x0939: '\u0A39', // ह -> ਹ
};

const GURMUKHI_NUKTA_CONSONANTS: Record<number, string> = {
  0x0916: '\u0A59', // ख़ -> ਖ਼
  0x0917: '\u0A5A', // ग़ -> ਗ਼
  0x091C: '\u0A5B', // ज़ -> ਜ਼
  0x0921: '\u0A5C', // ड़ -> ੜ
  0x092B: '\u0A5E', // फ़ -> ਫ਼
};

const GURMUKHI_ADDAK_ASPIRATE_PAIRS = new Set<string>([
  '0915:0916',
  '0917:0918',
  '091a:091b',
  '091c:091d',
  '091f:0920',
  '0921:0922',
  '0924:0925',
  '0926:0927',
  '092a:092b',
  '092c:092d',
]);

const DEVANAGARI_NASALS = new Set<number>([0x0919, 0x091E, 0x0923, 0x0928, 0x092E]);

function shouldUseGurmukhiAddak(c1: number, c2: number): boolean {
  if (!isDevanagariConsonant(c1) || !isDevanagariConsonant(c2)) return false;
  if (DEVANAGARI_NASALS.has(c1)) return false;
  if (c1 === c2) return true;
  const key = `${c1.toString(16).padStart(4, '0')}:${c2.toString(16).padStart(4, '0')}`;
  return GURMUKHI_ADDAK_ASPIRATE_PAIRS.has(key);
}

function convertDevanagariToGurmukhi(rawText: string): string {
  const text = expandPrecomposedDevanagariNukta(rawText);
  let out = '';
  const len = text.length;
  let lastAcceptsTippi = true;

  for (let i = 0; i < len; i += 1) {
    const code = text.charCodeAt(i);
    if (!isDevanagariChar(code)) {
      out += text[i];
      lastAcceptsTippi = false;
      continue;
    }

    if (code === 0x0950) {
      out += '\u0A13\u0A02'; // ਓਂ
      lastAcceptsTippi = false;
      continue;
    }
    if (code === 0x0964 || code === 0x0965 || code === 0x093C || code === 0x093D) {
      continue;
    }
    if (code >= 0x0966 && code <= 0x096F) {
      out += String(code - 0x0966);
      lastAcceptsTippi = false;
      continue;
    }
    if (code === 0x0901 || code === 0x0902) {
      out += lastAcceptsTippi ? '\u0A70' : '\u0A02';
      continue;
    }
    if (code === 0x0903) {
      out += '\u0A03';
      lastAcceptsTippi = false;
      continue;
    }

    const vowel = GURMUKHI_VOWELS[code];
    if (vowel !== undefined) {
      out += vowel.char;
      lastAcceptsTippi = vowel.useTippi;
      continue;
    }

    const matra = GURMUKHI_MATRAS[code];
    if (matra !== undefined) {
      out += matra.char;
      lastAcceptsTippi = matra.useTippi;
      continue;
    }

    if (isDevanagariConsonant(code)) {
      const next1 = i + 1 < len ? text.charCodeAt(i + 1) : 0;
      const hasNukta = next1 === 0x093C;
      const viramaIdx = hasNukta ? i + 2 : i + 1;
      const afterCons = viramaIdx < len ? text.charCodeAt(viramaIdx) : 0;

      // Geminate / aspirate-pair cluster C1 + ् + C2 -> addak (ੱ) + C2
      if (!hasNukta && afterCons === 0x094D && viramaIdx + 1 < len) {
        const c2 = text.charCodeAt(viramaIdx + 1);
        const prevChar = i > 0 ? text.charCodeAt(i - 1) : 0;
        if (prevChar !== 0x094D && shouldUseGurmukhiAddak(code, c2)) {
          out += '\u0A71';
          i = viramaIdx; // next iteration processes C2
          lastAcceptsTippi = false;
          continue;
        }
      }

      if (hasNukta) {
        i += 1;
        const nuktaForm = GURMUKHI_NUKTA_CONSONANTS[code];
        out += nuktaForm ?? GURMUKHI_CONSONANTS[code] ?? '';
      } else {
        out += GURMUKHI_CONSONANTS[code] ?? '';
      }
      lastAcceptsTippi = true;
    }
  }

  return out;
}

const SOUTH_INDIAN_SCRIPTS = new Set<DerivedIndicScriptKind>([
  'telugu',
  'tamil',
  'kannada',
  'malayalam',
]);

const LINE_END_RAMA_RE =
  /(^|[^\u0900-\u097F])राम(?=(?:\s*(?:\(\d+\)|\[[^\]]*\]|[.,!?;:\-।॥])*)\s*$)/g;

/**
 * Applies zero-API devotional singing heuristics to Devanagari lines:
 * - `राम्` (Roman `Ram`) stays crisp consonant-ending (`రామ్`, `ராம்`, etc.).
 * - Mid-line `राम` (Roman `Rama`) stays short (`రామ`, `ராம`, etc.).
 * - Line-final `राम` (ignoring trailing punctuation or `(2)` / `[ ... ]` cues) lengthens to `रामा` (`రామా`, `ராமா`, etc.).
 */
export function applyIndicLineEndHeuristics(text: string): string {
  if (!text || !text.includes('राम')) return text;
  return text.replace(LINE_END_RAMA_RE, '$1रामा');
}

/**
 * Converts Devanagari lyrics text into any of the 8 supported derived Indic scripts
 * (`telugu`, `tamil`, `kannada`, `malayalam`, `gujarati`, `gurmukhi`, `bengali`, `assamese`),
 * preserving non-Devanagari cues (`(2)`, `(3)`, punctuation) untouched.
 */
export function convertDevanagariToIndicScript(
  text: string,
  target: DerivedIndicScriptKind,
): string {
  if (!text || !DEVANAGARI_RE.test(text)) return text;
  const withLineEnd = applyIndicLineEndHeuristics(text);
  const normalized = SOUTH_INDIAN_SCRIPTS.has(target)
    ? withLineEnd
        .replace(/साईं?(?=$|[^\u0900-\u097F]|[\u0915-\u0939])/g, 'सायि')
        .replace(/माँ(?=$|[^\u0900-\u097F])/g, 'मा')
    : withLineEnd;
  if (target === 'tamil') return convertDevanagariToTamil(normalized);
  if (target === 'gurmukhi') return convertDevanagariToGurmukhi(normalized);
  return convertDevanagariToBrahmi(normalized, target);
}

/** Line-by-line wrapper around `convertDevanagariToIndicScript`. */
export function convertDevanagariLinesToScript(
  lines: readonly string[],
  target: DerivedIndicScriptKind,
): string[] {
  return lines.map((line) => convertDevanagariToIndicScript(line, target));
}

/**
 * Normalizes stored `lyricsSets`, preserves all human-curated sets first (curated always wins),
 * and when an authentic Unicode Devanagari set exists, appends any missing derived Indic scripts
 * (`telugu`, `tamil`, `kannada`, `malayalam`, `gujarati`, `gurmukhi`, `bengali`, `assamese`).
 */
export function resolveBhajanLyricsSets(
  input:
    | { lyricsSets?: readonly LyricsSet[] | null; language?: string | null }
    | readonly LyricsSet[]
    | null
    | undefined,
): LyricsSet[] {
  const rawSets = Array.isArray(input)
    ? input
    : (input as { lyricsSets?: readonly LyricsSet[] | null } | null | undefined)?.lyricsSets;
  const bhajanLang = !Array.isArray(input) && input && typeof input === 'object'
    ? String((input as { language?: string | null }).language || '')
    : '';
  const authentic = filterAuthenticLyricsSets(rawSets);
  if (authentic.length === 0) return [];

  const normalized = authentic.map((item) => {
    const base = normalizeLyricsSetScript(item);
    if (
      base.script === 'devanagari' &&
      base.source === 'ai_transliterated' &&
      containsDevanagari(base.lines.join('\n'))
    ) {
      return {
        ...base,
        lines: base.lines.map(applyIndicLineEndHeuristics),
      };
    }
    return base;
  });
  const resolved: LyricsSet[] = [...normalized];
  const presentScripts = new Set<LyricsScriptKind>(normalized.map((item) => item.script));

  const devaSet = normalized.find(
    (item) => item.script === 'devanagari' && containsDevanagari(item.lines.join('\n')),
  );
  if (devaSet) {
    for (const target of DERIVED_INDIC_SCRIPTS) {
      if (presentScripts.has(target)) continue;
      presentScripts.add(target);
      resolved.push({
        language: DERIVED_SCRIPT_LABELS[target],
        script: target,
        lines: convertDevanagariLinesToScript(devaSet.lines, target),
        source: 'derived',
      });
    }
  }

  const hasStoredJapanese = normalized.some(
    (item) =>
      (item.script === 'japanese' || item.script === 'cjk') &&
      containsJapaneseScript(item.lines.join('\n')),
  );
  if (!hasStoredJapanese) {
    const jpRomajiSet =
      normalized.find(
        (item) =>
          item.script === 'roman' && /japanese/i.test(item.language || ''),
      ) ??
      (/japanese/i.test(bhajanLang)
        ? normalized.find(
            (item) =>
              item.script === 'roman' &&
              !/sanskrit|hindi|english|spanish|french|german|arabic/i.test(item.language || ''),
          )
        : undefined);
    if (jpRomajiSet) {
      resolved.push({
        language: 'Japanese (ひらがな)',
        script: 'japanese',
        lines: convertRomajiLinesToJapaneseKana(jpRomajiSet.lines),
        source: 'derived',
      });
    }
  }

  return resolved;
}

/**
 * Finds the resolved `LyricsSet` (including derived Indic/Japanese scripts) matching a target
 * `LyricsScriptKind` or UI script label without falling back to Roman.
 */
export function findResolvedLyricsSetForScript(
  input:
    | { lyricsSets?: readonly LyricsSet[] | null; language?: string | null }
    | readonly LyricsSet[]
    | null
    | undefined,
  scriptKindOrLabel?: LyricsScriptKind | string | null,
): LyricsSet | undefined {
  const resolved = resolveBhajanLyricsSets(input);
  if (resolved.length === 0) return undefined;
  const raw = String(scriptKindOrLabel ?? '').trim();
  if (!raw) return undefined;

  const wantedKind = mapScriptLabelToKind(raw);
  if (wantedKind) {
    const exactMatch = resolved.find((item) => {
      if (wantedKind === 'japanese') {
        return item.script === 'japanese' || item.script === 'cjk';
      }
      return item.script === wantedKind;
    });
    if (exactMatch) return exactMatch;
    if (wantedKind !== 'other') return undefined;
  }

  return resolved.find((item) => item.language.toLowerCase() === raw.toLowerCase());
}
