/**
 * Lightweight, zero-dependency ISCII-aligned Indic script to Roman transliterator
 * covering Devanagari, Bengali, Gurmukhi, Gujarati, Odia, Tamil, Telugu, Kannada,
 * and Malayalam (Unicode blocks U+0900–U+0D7F).
 *
 * Output is designed to feed directly into `indicPhoneticSkeleton` for cross-script
 * search across Romanized bhajan titles, metadata, and opening lyric lines.
 */

const INDIC_SCRIPT_RE = /[\u0900-\u0D7F]/;

const INDEPENDENT_VOWELS: Record<number, string> = {
  0x05: 'a',
  0x06: 'aa',
  0x07: 'i',
  0x08: 'ii',
  0x09: 'u',
  0x0a: 'uu',
  0x0b: 'ri',
  0x0c: 'l',
  0x0d: 'e',
  0x0e: 'e',
  0x0f: 'e',
  0x10: 'ai',
  0x11: 'o',
  0x12: 'o',
  0x13: 'o',
  0x14: 'au',
};

const CONSONANTS: Record<number, string> = {
  0x15: 'k',
  0x16: 'kh',
  0x17: 'g',
  0x18: 'gh',
  0x19: 'ng',
  0x1a: 'ch',
  0x1b: 'chh',
  0x1c: 'j',
  0x1d: 'jh',
  0x1e: 'ny',
  0x1f: 't',
  0x20: 'th',
  0x21: 'd',
  0x22: 'dh',
  0x23: 'n',
  0x24: 't',
  0x25: 'th',
  0x26: 'd',
  0x27: 'dh',
  0x28: 'n',
  0x29: 'n',
  0x2a: 'p',
  0x2b: 'ph',
  0x2c: 'b',
  0x2d: 'bh',
  0x2e: 'm',
  0x2f: 'y',
  0x30: 'r',
  0x31: 'r',
  0x32: 'l',
  0x33: 'l',
  0x34: 'l',
  0x35: 'v',
  0x36: 'sh',
  0x37: 'sh',
  0x38: 's',
  0x39: 'h',
  // Precomposed nukta consonants (Devanagari / Gurmukhi)
  0x58: 'k',
  0x59: 'kh',
  0x5a: 'g',
  0x5b: 'j',
  0x5c: 'r',
  0x5d: 'r',
  0x5e: 'f',
  0x5f: 'y',
};

const MATRAS: Record<number, string> = {
  0x3e: 'aa',
  0x3f: 'i',
  0x40: 'ii',
  0x41: 'u',
  0x42: 'uu',
  0x43: 'ri',
  0x44: 'ri',
  0x45: 'e',
  0x46: 'e',
  0x47: 'e',
  0x48: 'ai',
  0x49: 'o',
  0x4a: 'o',
  0x4b: 'o',
  0x4c: 'au',
};

function indicBlockOffset(code: number): { block: number; offset: number } | null {
  if (code < 0x0900 || code > 0x0d7f) return null;
  const block = code & 0xff80;
  return { block, offset: code - block };
}

function isLabialConsonantOffset(offset: number): boolean {
  return offset >= 0x2a && offset <= 0x2e;
}

/** Returns true when `text` contains any character from Unicode Indic blocks U+0900–U+0D7F. */
export function containsIndicScript(text: string): boolean {
  return INDIC_SCRIPT_RE.test(text);
}

/**
 * Transliterates Unicode Indic script characters (Devanagari, Bengali, Gurmukhi,
 * Gujarati, Odia, Tamil, Telugu, Kannada, Malayalam) into Romanized ASCII while
 * preserving non-Indic characters intact.
 */
export function transliterateIndicScriptToRoman(text: string): string {
  if (!text || !INDIC_SCRIPT_RE.test(text)) {
    return text;
  }

  let out = '';
  const len = text.length;

  for (let i = 0; i < len; i++) {
    const code = text.charCodeAt(i);
    const info = indicBlockOffset(code);
    if (!info) {
      out += text[i];
      continue;
    }

    const { block, offset } = info;

    // Sacred Om sign (Devanagari ॐ, Gujarati ૐ, Tamil ௐ)
    if (offset === 0x50) {
      out += ' om ';
      continue;
    }

    // Danda / Double danda punctuation
    if (offset === 0x64 || offset === 0x65) {
      out += ' ';
      continue;
    }

    // Indic digits 0-9
    if (offset >= 0x66 && offset <= 0x6f) {
      out += String(offset - 0x66);
      continue;
    }

    // Candrabindu
    if (offset === 0x01) {
      out += 'n';
      continue;
    }

    // Anusvara (or Gurmukhi Tippi at 0x0A70): labial -> 'm', else 'n'
    if (offset === 0x02 || (block === 0x0a00 && offset === 0x70)) {
      let nextLabial = false;
      for (let j = i + 1; j < len; j++) {
        const nextInfo = indicBlockOffset(text.charCodeAt(j));
        if (!nextInfo) break;
        if (nextInfo.offset === 0x3c) continue;
        nextLabial = isLabialConsonantOffset(nextInfo.offset);
        break;
      }
      out += nextLabial ? 'm' : 'n';
      continue;
    }

    // Visarga
    if (offset === 0x03) {
      out += 'h';
      continue;
    }

    // Avagraha
    if (offset === 0x3d) {
      out += 'a';
      continue;
    }

    // Nukta / Gurmukhi Addak / Virama when encountered standalone
    if (offset === 0x3c || offset === 0x4d || (block === 0x0a00 && offset === 0x71)) {
      continue;
    }

    // Independent vowels
    const vowel = INDEPENDENT_VOWELS[offset];
    if (vowel !== undefined) {
      out += vowel;
      continue;
    }

    // Consonants with inherent 'a' unless followed by a matra or virama
    // In Malayalam (U+0D00), Chillu consonants ൺ ൻ ർ ൽ ൾ (0x7A..0x7E) are pure final consonants without inherent 'a'
    if (block === 0x0d00 && offset >= 0x7a && offset <= 0x7e) {
      out += offset === 0x7a || offset === 0x7b ? 'n' : offset === 0x7c ? 'r' : 'l';
      continue;
    }

    // In Tamil (U+0B80), ச (0x1A) is pronounced 's'/'sh' in devotional words (சிவ=Siva, சாய்=Sai, கணேச=Ganesa)
    // In Bengali/Assamese (U+0980), ৰ (0x70) = 'r' and ৱ (0x71) = 'v'
    const cons =
      block === 0x0b80 && offset === 0x1a
        ? 's'
        : block === 0x0980 && offset === 0x70
          ? 'r'
          : block === 0x0980 && offset === 0x71
            ? 'v'
            : CONSONANTS[offset];
    if (cons !== undefined) {
      out += cons;

      let look = i + 1;
      // Skip optional Nukta modifier right after consonant
      if (look < len) {
        const nuktaCheck = indicBlockOffset(text.charCodeAt(look));
        if (nuktaCheck && nuktaCheck.offset === 0x3c) {
          i = look;
          look++;
        }
      }

      if (look < len) {
        const nextInfo = indicBlockOffset(text.charCodeAt(look));
        if (nextInfo) {
          if (nextInfo.offset === 0x4d) {
            // Virama / Halant suppresses inherent 'a'
            i = look;
            continue;
          }
          // Handle decomposed South Indian two-part matras (e.g. e + aa/au mark)
          if (
            (nextInfo.offset === 0x46 || nextInfo.offset === 0x47) &&
            look + 1 < len
          ) {
            const afterInfo = indicBlockOffset(text.charCodeAt(look + 1));
            if (afterInfo && afterInfo.offset === 0x57) {
              out += 'au';
              i = look + 1;
              continue;
            }
            if (afterInfo && afterInfo.offset === 0x3e) {
              out += 'o';
              i = look + 1;
              continue;
            }
          }
          const matra = MATRAS[nextInfo.offset];
          if (matra !== undefined) {
            out += matra;
            i = look;
            continue;
          }
        }
      }

      out += 'a';
      continue;
    }

    // Standalone matra or AU length mark
    if (offset === 0x57) {
      out += 'au';
      continue;
    }
    const standaloneMatra = MATRAS[offset];
    if (standaloneMatra !== undefined) {
      out += standaloneMatra;
      continue;
    }

    // Zero-width joiners / other script symbols: ignore safely
  }

  return out;
}
