const JAPANESE_SCRIPT_RE = /[\u3040-\u30FF\u4E00-\u9FFF]/;

/** Returns true when `text` contains Hiragana, Katakana, or Kanji characters. */
export function containsJapaneseScript(text: string): boolean {
  return JAPANESE_SCRIPT_RE.test(text);
}

const ENGLISH_STOPWORDS = new Set<string>([
  'we',
  'you',
  'your',
  'love',
  'the',
  'and',
  'our',
  'lord',
  'heart',
  'light',
  'peace',
  'world',
  'father',
  'mother',
  'brother',
  'sister',
  'sing',
  'shine',
  'grace',
  'thank',
  'with',
  'from',
  'this',
  'that',
  'are',
  'is',
  'for',
  'all',
  'always',
]);

const KATAKANA_WORDS: Record<string, string> = {
  sai: 'サイ',
  baba: 'ババ',
  sathya: 'サティア',
  satya: 'サティア',
  shirdi: 'シルディ',
  prema: 'プレーマ',
  prem: 'プレーム',
  ram: 'ラーム',
  rama: 'ラーマ',
  krishna: 'クリシュナ',
  shiva: 'シヴァ',
  siva: 'シヴァ',
  ganesha: 'ガネーシャ',
  ganesh: 'ガネーシャ',
  narayana: 'ナーラーヤナ',
  bhagawan: 'バガヴァン',
  bhagavan: 'バガヴァン',
  guru: 'グル',
  swami: 'スワミ',
  haato: 'ハート',
  avatara: 'アヴァターラ',
  avatar: 'アヴァター',
  kaliyuga: 'カリユガ',
  sayeesha: 'サイーシャ',
  saisha: 'サイーシャ',
  sharanam: 'シャラナム',
  iesu: 'イエス',
  kannon: 'かんのん',
  amida: 'あみだ',
  namu: 'なむ',
  om: 'オーム',
  aum: 'オーム',
  sri: 'シュリー',
  shri: 'シュリー',
  parthi: 'パルティ',
  prasanthi: 'プラシャンティ',
  prashanthi: 'プラシャンティ',
  dharma: 'ダルマ',
  shanti: 'シャンティ',
  shanthi: 'シャンティ',
  ananda: 'アーナンダ',
  eeshwara: 'イーシュワラ',
  eshwar: 'イーシュワル',
  ishwara: 'イーシュワラ',
  allah: 'アッラー',
  buddha: 'ブッダ',
};

const PARTICLES: Record<string, string> = {
  wa: 'は',
  wo: 'を',
  he: 'へ',
};

const ROMAJI_3: Record<string, string> = {
  sha: 'しゃ',
  shi: 'し',
  shu: 'しゅ',
  sho: 'しょ',
  cha: 'ちゃ',
  chi: 'ち',
  chu: 'ちゅ',
  cho: 'ちょ',
  tsu: 'つ',
  kya: 'きゃ',
  kyu: 'きゅ',
  kyo: 'きょ',
  gya: 'ぎゃ',
  gyu: 'ぎゅ',
  gyo: 'ぎょ',
  nya: 'にゃ',
  nyu: 'にゅ',
  nyo: 'にょ',
  hya: 'ひゃ',
  hyu: 'ひゅ',
  hyo: 'ひょ',
  bya: 'びゃ',
  byu: 'びゅ',
  byo: 'びょ',
  pya: 'ぴゃ',
  pyu: 'ぴゅ',
  pyo: 'ぴょ',
  mya: 'みゃ',
  myu: 'みゅ',
  myo: 'みょ',
  rya: 'りゃ',
  ryu: 'りゅ',
  ryo: 'りょ',
  jya: 'じゃ',
  jyu: 'じゅ',
  jyo: 'じょ',
};

const ROMAJI_2: Record<string, string> = {
  ka: 'か',
  ki: 'き',
  ku: 'く',
  ke: 'け',
  ko: 'こ',
  ga: 'が',
  gi: 'ぎ',
  gu: 'ぐ',
  ge: 'げ',
  go: 'ご',
  sa: 'さ',
  si: 'し',
  su: 'す',
  se: 'せ',
  so: 'そ',
  za: 'ざ',
  zi: 'じ',
  zu: 'ず',
  ze: 'ぜ',
  zo: 'ぞ',
  ta: 'た',
  ti: 'ち',
  tu: 'つ',
  te: 'て',
  to: 'と',
  da: 'だ',
  di: 'ぢ',
  du: 'づ',
  de: 'で',
  do: 'ど',
  na: 'な',
  ni: 'に',
  nu: 'ぬ',
  ne: 'ね',
  no: 'の',
  ha: 'は',
  hi: 'ひ',
  hu: 'ふ',
  fu: 'ふ',
  he: 'へ',
  ho: 'ほ',
  ba: 'ば',
  bi: 'び',
  bu: 'ぶ',
  be: 'べ',
  bo: 'ぼ',
  pa: 'ぱ',
  pi: 'ぴ',
  pu: 'ぷ',
  pe: 'ぺ',
  po: 'ぽ',
  ma: 'ま',
  mi: 'み',
  mu: 'む',
  me: 'め',
  mo: 'も',
  ya: 'や',
  yu: 'ゆ',
  yo: 'よ',
  ra: 'ら',
  ri: 'り',
  ru: 'る',
  re: 'れ',
  ro: 'ろ',
  wa: 'わ',
  wi: 'うぃ',
  we: 'うぇ',
  wo: 'を',
  ja: 'じゃ',
  ji: 'じ',
  ju: 'じゅ',
  jo: 'じょ',
  fa: 'ふぁ',
  fi: 'ふぃ',
  fe: 'ふぇ',
  fo: 'ふぉ',
};

const ROMAJI_1: Record<string, string> = {
  a: 'あ',
  i: 'い',
  u: 'う',
  e: 'え',
  o: 'お',
};

function foldMacrons(word: string): string {
  return word
    .toLowerCase()
    .replace(/ā/g, 'aa')
    .replace(/ī/g, 'ii')
    .replace(/ū/g, 'uu')
    .replace(/ē/g, 'ee')
    .replace(/ō/g, 'oo');
}

function isVowel(ch: string): boolean {
  return ch === 'a' || ch === 'i' || ch === 'u' || ch === 'e' || ch === 'o';
}

function convertRomajiWord(rawWord: string): string {
  const lower = foldMacrons(rawWord);
  if (!lower) return rawWord;

  const katakana = KATAKANA_WORDS[lower];
  if (katakana !== undefined) return katakana;

  const particle = PARTICLES[lower];
  if (particle !== undefined) return particle;

  let out = '';
  let i = 0;
  const len = lower.length;

  while (i < len) {
    const ch = lower[i];
    const next = i + 1 < len ? lower[i + 1] : '';

    // Handle n' separator
    if (ch === 'n' && next === "'") {
      out += 'ん';
      i += 2;
      continue;
    }

    // Handle tch -> っ + ch...
    if (lower.startsWith('tch', i)) {
      out += 'っ';
      i += 1;
      continue;
    }

    // Handle geminate consonants (kk, tt, pp, ss, etc., excluding nn and vowels)
    if (
      next &&
      ch === next &&
      !isVowel(ch) &&
      ch !== 'n' &&
      ch !== 'y' &&
      ch !== 'w'
    ) {
      out += 'っ';
      i += 1;
      continue;
    }

    // Handle syllabic n (before consonant other than y, or at end of word)
    if (ch === 'n' && (!next || (!isVowel(next) && next !== 'y'))) {
      out += 'ん';
      i += 1;
      continue;
    }

    // Handle m before b/p (e.g. shimbun)
    if (ch === 'm' && (next === 'b' || next === 'p')) {
      out += 'ん';
      i += 1;
      continue;
    }

    if (i + 3 <= len) {
      const s3 = lower.slice(i, i + 3);
      if (ROMAJI_3[s3] !== undefined) {
        out += ROMAJI_3[s3];
        i += 3;
        continue;
      }
    }

    if (i + 2 <= len) {
      const s2 = lower.slice(i, i + 2);
      if (ROMAJI_2[s2] !== undefined) {
        out += ROMAJI_2[s2];
        i += 2;
        continue;
      }
    }

    if (ROMAJI_1[ch] !== undefined) {
      out += ROMAJI_1[ch];
      i += 1;
      continue;
    }

    // Unconvertible token (likely English/foreign loanword): keep original casing untouched
    return rawWord;
  }

  return out;
}

function isPredominantlyEnglishSegment(segment: string): boolean {
  const words = segment.toLowerCase().match(/[a-z]+/g) ?? [];
  if (words.length < 2) return false;
  const engHits = words.filter((w) => ENGLISH_STOPWORDS.has(w)).length;
  return engHits / words.length >= 0.4;
}

function convertSegment(segment: string): string {
  if (!segment.trim() || isPredominantlyEnglishSegment(segment)) {
    return segment;
  }
  const converted = segment.replace(/[A-Za-zāīūēōĀĪŪĒŌ']+/g, (tok) => convertRomajiWord(tok));
  return converted.replace(/([\u3040-\u30FF])\s*,\s*/g, '$1、 ');
}

/**
 * Converts a Romaji Japanese bhajan line into readable Japanese Hiragana + Katakana
 * while preserving bracketed refrain cues (`[ ... ]`), numeric repetition cues (`(2)`),
 * and predominantly English refrains intact.
 */
export function convertRomajiLineToJapaneseKana(line: string): string {
  if (!line || JAPANESE_SCRIPT_RE.test(line)) return line;

  // Preserve `[ ... ]` refrain cues and numeric repetition markers `(2)`, `(3x)` verbatim
  const parts = line.split(/(\[[^\]]*\]|\(\d+x?\))/gi);
  return parts
    .map((part) => {
      if (!part) return '';
      if (/^\[[^\]]*\]$/.test(part) || /^\(\d+x?\)$/i.test(part)) {
        return part;
      }
      return convertSegment(part);
    })
    .join('')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Line-by-line wrapper around `convertRomajiLineToJapaneseKana`. */
export function convertRomajiLinesToJapaneseKana(lines: readonly string[]): string[] {
  return lines.map((line) => convertRomajiLineToJapaneseKana(line));
}
