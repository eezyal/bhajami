import { normalizeLyricsSetScript } from './indic-script-convert';
import { isPlaceholderLyricsSet } from './missing-fields';
import type { LyricSyncTimeline, LyricsSet, RecordingSource } from './types';

export const LYRIC_SYNC_SCHEMA_VERSION = 3;
export const LYRIC_SYNC_SCHEMA_NAME = 'bhajami-sync-v3';
export const MAX_SYNC_ROMAN_LINES = 120;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function encodeUtf8Bytes(text: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text);
  }
  const utf8 = unescape(encodeURIComponent(text));
  const out = new Uint8Array(utf8.length);
  for (let i = 0; i < utf8.length; i += 1) {
    out[i] = utf8.charCodeAt(i);
  }
  return out;
}

/**
 * Pure synchronous UTF-8 SHA-256 returning the first 12 lowercase hex characters.
 * Identical bit-for-bit to Python's `hashlib.sha256(s.encode("utf-8")).hexdigest()[:12]`.
 */
export function syncSha256Hex12(text: string): string {
  const bytes = encodeUtf8Bytes(text);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;

  const view = new DataView(buf.buffer);
  const hiLen = Math.floor(bitLen / 0x100000000);
  const loLen = bitLen >>> 0;
  view.setUint32(paddedLen - 8, hiLen, false);
  view.setUint32(paddedLen - 4, loLen, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  const rotr = (n: number, c: number) => (n >>> c) | (n << (32 - c));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const hex =
    ((h0 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')).slice(
      0,
      12,
    );
  return hex;
}

function isSecondaryRomanLabel(language: string | undefined | null): boolean {
  const lang = String(language || '').trim().toLowerCase();
  if (!lang) return false;
  return (
    lang.includes('variation') ||
    lang.includes('japanese') ||
    lang.includes('english') ||
    lang.includes('alternate')
  );
}

/**
 * Selects the canonical primary Roman non-empty lines for lyric synchronization,
 * normalizing mislabeled scripts and prioritizing core devotional sets over translations/variations.
 */
export function extractSyncRomanLines(
  lyricsSets: readonly LyricsSet[] | null | undefined,
): string[] {
  if (!Array.isArray(lyricsSets) || lyricsSets.length === 0) return [];

  let fallbackRoman: string[] | null = null;
  for (const rawSet of lyricsSets) {
    if (!rawSet || !Array.isArray(rawSet.lines) || rawSet.lines.length === 0) continue;
    if (isPlaceholderLyricsSet(rawSet)) continue;
    const normalized = normalizeLyricsSetScript(rawSet);
    if (normalized.script !== 'roman') continue;
    const cleanLines = normalized.lines
      .map((line) => String(line || '').trim())
      .filter((line) => line.length > 0)
      .slice(0, MAX_SYNC_ROMAN_LINES);
    if (cleanLines.length === 0) continue;
    if (!isSecondaryRomanLabel(rawSet.language)) {
      return cleanLines;
    }
    if (!fallbackRoman) {
      fallbackRoman = cleanLines;
    }
  }
  return fallbackRoman ?? [];
}

/**
 * Computes the canonical 12-char SHA-256 hash over normalized non-empty Roman lyric lines.
 * Preserves `[ First Line ... ]` refrain cues and `(2)` repeat hints so structural edits
 * trigger automatic re-alignment.
 */
export function computeLyricsSyncHash(romanLines: readonly string[]): string {
  const normalized: string[] = [];
  for (const rawLine of romanLines) {
    const clean = String(rawLine || '')
      .normalize('NFKC')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    if (clean.length > 0) {
      normalized.push(clean);
    }
  }
  const payload = `sync-v3\n${normalized.join('\n')}`;
  return syncSha256Hex12(payload);
}

function sanitizeDirectRecordingId(rawId: string): string {
  return String(rawId || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

/**
 * Derives a deterministic, URL-safe key identifying a specific audio or video recording.
 * Must remain byte-for-byte identical with Python's `derive_recording_key`.
 */
export function deriveRecordingKey(
  rec:
    | Pick<RecordingSource, 'id' | 'externalUrl' | 'youtubeVideoId' | 'startSec' | 'endSec'>
    | null
    | undefined,
  options?: { isPracticeTrack?: boolean; practiceAudioRecordingId?: string | null },
): string | null {
  if (options?.isPracticeTrack) {
    const srcId = sanitizeDirectRecordingId(options.practiceAudioRecordingId ?? '');
    return srcId.length >= 3 ? srcId : 'practice';
  }
  if (!rec) return null;

  const vid = String(rec.youtubeVideoId || '').trim();
  if (vid) {
    const cleanVid = vid.replace(/[^A-Za-z0-9_-]+/g, '').slice(0, 24);
    if (!cleanVid) return null;
    const startSec =
      typeof rec.startSec === 'number' && Number.isFinite(rec.startSec) && rec.startSec > 0
        ? Math.floor(rec.startSec)
        : 0;
    const endSec =
      typeof rec.endSec === 'number' && Number.isFinite(rec.endSec) && rec.endSec > 0
        ? Math.floor(rec.endSec)
        : 0;
    if (startSec > 0 || endSec > 0) {
      return `yt_${cleanVid}_${startSec}_${endSec}`;
    }
    return `yt_${cleanVid}`;
  }

  const slug = sanitizeDirectRecordingId(rec.id || '');
  if (slug.length >= 3) {
    return slug;
  }
  const canonicalUrl = String(rec.externalUrl || '').trim().split('#')[0];
  return canonicalUrl ? `url_${syncSha256Hex12(canonicalUrl)}` : null;
}

export function buildLyricSyncV3Url(
  cdnBase: string,
  bhajanId: string,
  recordingKey: string,
  lyricsHash: string,
): string {
  const base = String(cdnBase || 'https://cdn.bhajamisai.app').replace(/\/+$/, '');
  return `${base}/sync/v3/${encodeURIComponent(bhajanId)}/${encodeURIComponent(recordingKey)}.${encodeURIComponent(lyricsHash)}.json`;
}

/**
 * Verifies that a rendered script column aligns 1:1 with a loaded timeline before
 * highlighting lines in single-script or dual-script Projector mode.
 */
export function canHighlightColumnForTimeline(
  columnLines: readonly string[],
  columnScript: string,
  primaryRomanLines: readonly string[],
  timeline: LyricSyncTimeline | null | undefined,
): boolean {
  if (!timeline || !Array.isArray(timeline.lines) || timeline.lines.length === 0) {
    return false;
  }
  const colNonEmpty = columnLines
    .map((line) => String(line || '').trim())
    .filter((line) => line.length > 0);
  if (colNonEmpty.length === 0) return false;

  const expectedCount =
    typeof timeline.lineCount === 'number' && timeline.lineCount > 0
      ? timeline.lineCount
      : primaryRomanLines.length;
  if (expectedCount > 0 && colNonEmpty.length !== expectedCount) {
    return false;
  }

  const cleanScript = String(columnScript || '').trim().toLowerCase();
  if (cleanScript === 'roman' && timeline.lyricsHash) {
    return computeLyricsSyncHash(colNonEmpty) === timeline.lyricsHash;
  }

  return true;
}
