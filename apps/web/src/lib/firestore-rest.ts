import {
  filterAuthenticLyricsSets,
  getMissingBhajanFields,
  parsePitchStringOptional,
  type AudioSubmissionInfo,
  type Bhajan,
  type BhajanIndexEntry,
  type BhajanRevision,
  type CatalogIndexShardDoc,
  type CatalogMetaDoc,
  type LyricCorrection,
  type MatchCandidate,
  type MatchStatus,
  type MissingFieldKey,
  type PitchInfo,
  type ProposedMetadataPatch,
  type RagaInfo,
  type RecordingSource,
  type RelatedLanguageVersion,
  type SubmissionType,
  type TrackType,
} from '@bhajami/shared';
import { logEvent } from './logger';

const PROJECT_ID = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID || 'saibhajanverse';
const API_KEY = process.env.NEXT_PUBLIC_FIREBASE_API_KEY || '';
const BASE_DOC_URL = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

export function hasCloudConfig(): boolean {
  return (
    Boolean(
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
        process.env.GOOGLE_APPLICATION_CREDENTIALS ||
        process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    ) && process.env.DISABLE_CLOUD_FIRESTORE_SYNC !== '1'
  );
}

function isCloudSyncDisabled(): boolean {
  return !hasCloudConfig();
}

export interface CloudApprovedOverride {
  bhajanId: string;
  slug?: string;
  title?: string;
  language?: string;
  lyricsSets?: Bhajan['lyricsSets'];
  glossary?: Bhajan['glossary'];
  meaning?: string;
  deity?: string;
  beat?: string;
  tala?: string;
  tempo?: string;
  raga?: RagaInfo;
  ragaName?: string;
  arohanam?: string;
  avarohanam?: string;
  gentsPitchRaw?: string;
  ladiesPitchRaw?: string;
  gentsPitch?: PitchInfo;
  ladiesPitch?: PitchInfo;
  firstLineNotes?: Bhajan['firstLineNotes'];
  notesRange?: string;
  sheetMusicUrl?: string;
  sourceUrl?: string;
  recordings?: RecordingSource[];
  addedRecordings?: RecordingSource[];
  defaultRecordingId?: string | null;
  isEstimated?: boolean;
  lyricsMissing?: boolean;
  matchStatus?: MatchStatus;
  matchCandidates?: MatchCandidate[];
  missingFields?: MissingFieldKey[];
  slugAliases?: string[];
  relatedLanguageVersions?: RelatedLanguageVersion[];
  metadataSource?: Bhajan['metadataSource'];
  trackType?: TrackType;
  practiceAudioUrl?: string | null;
  practiceAudioR2Key?: string | null;
  practiceAudioSource?: string | null;
  practiceAudioRecordingId?: string | null;
  hasLyricSync?: boolean;
  lyricSyncUrl?: string | null;
  moodTags?: Bhajan['moodTags'];
  timeOfDay?: Bhajan['timeOfDay'];
  difficultyLevel?: Bhajan['difficultyLevel'];
  difficultyScore?: Bhajan['difficultyScore'];
  bhajamiOverride?: boolean;
  bhajamiNewBhajan?: boolean;
  isNewBhajan?: boolean;
  createdAt?: string;
  updatedAt: string;
}

export type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { timestampValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

export function toFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { nullValue: null };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    return { mapValue: { fields: toFirestoreFields(val as Record<string, unknown>) } };
  }
  return { stringValue: String(val) };
}

export function toFirestoreFields(obj: Record<string, unknown>): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    fields[k] = toFirestoreValue(v);
  }
  return fields;
}

export function fromFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val) return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('stringValue' in val) return val.stringValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values ?? []).map((item) => fromFirestoreValue(item));
  }
  if ('mapValue' in val) {
    return fromFirestoreFields(val.mapValue.fields ?? {});
  }
  return undefined;
}

export function fromFirestoreFields(
  fields: Record<string, FirestoreValue> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

export const ALLOWED_META_KEYS = new Set([
  'title',
  'deity',
  'raga',
  'ragaName',
  'arohanam',
  'avarohanam',
  'tala',
  'beat',
  'tempo',
  'gentsPitchRaw',
  'ladiesPitchRaw',
  'pitch',
  'firstLineSargam',
  'firstLineWestern',
  'notesRange',
  'sheetMusicUrl',
  'language',
  'category',
  'meaning',
  'notes',
]);

const META_MAX_LENGTH: Partial<Record<string, number>> = {
  title: 200,
  arohanam: 200,
  avarohanam: 200,
  deity: 120,
  raga: 120,
  ragaName: 120,
  tala: 120,
  notesRange: 120,
  category: 120,
  beat: 60,
  tempo: 60,
  gentsPitchRaw: 60,
  ladiesPitchRaw: 60,
  pitch: 60,
  language: 60,
  firstLineSargam: 500,
  firstLineWestern: 500,
  meaning: 2000,
  notes: 2000,
};

/**
 * Normalizes http(s) URLs (prepending https:// for bare domains like youtu.be/...)
 * and optionally preserves /api/uploaded-audio?file=... paths so firestore.rules regex passes.
 */
export function normalizeHttpOrUploadedUrl(
  raw: string,
  allowRelativeUploaded = false,
): string | null {
  const cleaned = raw.replace(/[\r\n]+/g, '').trim();
  if (!cleaned) return null;
  if (allowRelativeUploaded && cleaned.startsWith('/api/uploaded-audio?file=')) {
    return cleaned.slice(0, 1000);
  }
  const withScheme =
    !/^https?:\/\//i.test(cleaned) && /^[a-z0-9.-]+\.[a-z]{2,}(?:[/:?#]|$)/i.test(cleaned)
      ? `https://${cleaned}`
      : cleaned;
  if (!/^https?:\/\/.+/i.test(withScheme)) return null;
  return withScheme.slice(0, 1000);
}

export function sanitizeProposedMetadata(
  meta: ProposedMetadataPatch | undefined,
): Record<string, string | number> | null {
  if (!meta) return null;
  const cleaned: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (!ALLOWED_META_KEYS.has(k)) continue;
    if (k === 'tempo' && typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 500) {
      cleaned[k] = v;
      continue;
    }
    if (typeof v === 'string' && v.trim() !== '') {
      if (k === 'sheetMusicUrl') {
        const normalizedUrl = normalizeHttpOrUploadedUrl(v, false);
        if (normalizedUrl) {
          cleaned[k] = normalizedUrl.slice(0, 500);
        }
        continue;
      }
      const maxLen = META_MAX_LENGTH[k] ?? 500;
      const trimmed = v.trim().slice(0, maxLen);
      if (trimmed) cleaned[k] = trimmed;
    }
  }
  return Object.keys(cleaned).length > 0 ? cleaned : null;
}

function sanitizeAudioSubmission(
  audio: AudioSubmissionInfo | null | undefined,
): Record<string, unknown> | null {
  if (!audio || typeof audio.url !== 'string' || !audio.url.trim()) return null;
  const normalizedUrl = normalizeHttpOrUploadedUrl(audio.url, true);
  if (!normalizedUrl) return null;
  const out: Record<string, unknown> = {
    url: normalizedUrl,
    label: (audio.label || 'Community Audio Recording').trim().slice(0, 200),
  };
  if (typeof audio.mimeType === 'string' && audio.mimeType.trim()) {
    out.mimeType = audio.mimeType.trim().slice(0, 80);
  }
  if (
    typeof audio.durationSec === 'number' &&
    Number.isFinite(audio.durationSec) &&
    audio.durationSec >= 0 &&
    audio.durationSec <= 7200
  ) {
    out.durationSec = audio.durationSec;
  }
  if (audio.sourceKind === 'uploaded_file' || audio.sourceKind === 'external_url') {
    out.sourceKind = audio.sourceKind;
  }
  return out;
}

export function buildRuleCompliantCorrectionFields(
  c: LyricCorrection,
  hasAuthToken: boolean,
): Record<string, unknown> {
  return {
    bhajanId: String(c.bhajanId || '').trim().slice(0, 120),
    bhajanTitle: String(c.bhajanTitle || '').trim().slice(0, 200),
    submissionType: c.submissionType || 'lyric_correction',
    script: (String(c.script || 'Roman').trim() || 'Roman').slice(0, 40),
    alternateScriptKind: c.alternateScriptKind ? c.alternateScriptKind.trim().slice(0, 40) : null,
    originalLyrics: Array.isArray(c.originalLyrics) ? c.originalLyrics.slice(0, 200) : [],
    proposedLyrics: Array.isArray(c.proposedLyrics) ? c.proposedLyrics.slice(0, 200) : [],
    proposedMetadata: sanitizeProposedMetadata(c.proposedMetadata),
    audioSubmission: sanitizeAudioSubmission(c.audioSubmission),
    reasonOrSource: String(c.reasonOrSource || '').slice(0, 1000),
    submitterUid: hasAuthToken && c.submitterUid ? String(c.submitterUid).slice(0, 128) : null,
    submitterName: String(c.submitterName || '').trim().slice(0, 120),
    submitterEmail: String(c.submitterEmail || '').trim().slice(0, 254),
    status: c.status,
    createdAt: c.createdAt,
    reviewedAt: c.reviewedAt ?? null,
    reviewedBy: c.reviewedBy ? String(c.reviewedBy).slice(0, 254) : null,
    reviewNote: c.reviewNote ? String(c.reviewNote).slice(0, 1000) : null,
    infoRequestedAt: c.infoRequestedAt ?? null,
    infoRequestNote: c.infoRequestNote ? String(c.infoRequestNote).slice(0, 2000) : null,
    contributorReply: c.contributorReply ? String(c.contributorReply).slice(0, 4000) : null,
    contributorRepliedAt: c.contributorRepliedAt ?? null,
  };
}

function mergeRecordingArrays(
  existing: RecordingSource[] | undefined,
  added: RecordingSource[] | undefined,
): RecordingSource[] {
  const base = existing ?? [];
  if (!added || added.length === 0) return base;
  const seenKeys = new Set(added.map((r) => r.externalUrl || r.localPath || r.id));
  const seenIds = new Set(added.map((r) => r.id));
  const filtered = base.filter(
    (r) => !seenKeys.has(r.externalUrl || r.localPath || r.id) && !seenIds.has(r.id),
  );
  return [...added, ...filtered];
}

/**
 * Produces canonical Firestore `bhajans/{id}` document fields matching `isValidBhajan`
 * in `firestore.rules` identically across Admin SDK and REST writes.
 */
export function buildCanonicalBhajanFields(
  ov: CloudApprovedOverride,
  existingBhajan?: Bhajan | null,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: ov.bhajanId,
    slug: ov.slug || existingBhajan?.slug || ov.bhajanId,
    title: ov.title || existingBhajan?.title || ov.bhajanId,
    bhajamiOverride: ov.bhajamiOverride ?? true,
    updatedAt: ov.updatedAt,
  };

  if (ov.isNewBhajan || ov.bhajamiNewBhajan) {
    out.bhajamiNewBhajan = true;
    out.metadataSource = ov.metadataSource ?? existingBhajan?.metadataSource ?? 'community_contributed';
    if (ov.createdAt || existingBhajan?.createdAt) {
      out.createdAt = ov.createdAt ?? existingBhajan?.createdAt;
    }
  } else if (ov.metadataSource) {
    out.metadataSource = ov.metadataSource;
  }

  const language = ov.language ?? existingBhajan?.language;
  if (language) out.language = language;

  const deity = ov.deity ?? existingBhajan?.deity;
  if (deity) out.deity = deity;

  const beat = ov.beat ?? existingBhajan?.beat;
  if (beat) out.beat = beat;

  const tala = ov.tala ?? existingBhajan?.tala;
  if (tala) out.tala = tala;

  const tempo = ov.tempo ?? existingBhajan?.tempo;
  if (tempo) out.tempo = tempo;

  const meaning = ov.meaning ?? existingBhajan?.meaning;
  if (meaning) out.meaning = meaning;

  const notesRange = ov.notesRange ?? existingBhajan?.notesRange;
  if (notesRange) out.notesRange = notesRange;

  const sheetMusicUrl = ov.sheetMusicUrl ?? existingBhajan?.sheetMusicUrl;
  if (sheetMusicUrl) out.sheetMusicUrl = sheetMusicUrl;

  const sourceUrl = ov.sourceUrl ?? existingBhajan?.sourceUrl;
  if (sourceUrl) out.sourceUrl = sourceUrl;

  const mergedRagaName = ov.raga?.name ?? ov.ragaName ?? existingBhajan?.raga?.name;
  const mergedArohanam = ov.raga?.arohanam ?? ov.arohanam ?? existingBhajan?.raga?.arohanam;
  const mergedAvarohanam = ov.raga?.avarohanam ?? ov.avarohanam ?? existingBhajan?.raga?.avarohanam;
  const mergedWesternInC = ov.raga?.westernInC ?? existingBhajan?.raga?.westernInC;
  if (mergedRagaName || mergedArohanam || mergedAvarohanam || mergedWesternInC) {
    const ragaMap: RagaInfo = {
      name: mergedRagaName || 'Unspecified',
    };
    if (mergedArohanam) ragaMap.arohanam = mergedArohanam;
    if (mergedAvarohanam) ragaMap.avarohanam = mergedAvarohanam;
    if (mergedWesternInC) ragaMap.westernInC = mergedWesternInC;
    out.raga = ragaMap;
  }

  const gentsPitch =
    ov.gentsPitch ??
    parsePitchStringOptional(ov.gentsPitchRaw) ??
    existingBhajan?.gentsPitch ??
    undefined;
  const gentsRaw = ov.gentsPitchRaw ?? gentsPitch?.raw ?? existingBhajan?.gentsPitchRaw;
  if (gentsPitch) out.gentsPitch = gentsPitch;
  if (gentsRaw) out.gentsPitchRaw = gentsRaw;

  const ladiesPitch =
    ov.ladiesPitch ??
    parsePitchStringOptional(ov.ladiesPitchRaw) ??
    existingBhajan?.ladiesPitch ??
    undefined;
  const ladiesRaw = ov.ladiesPitchRaw ?? ladiesPitch?.raw ?? existingBhajan?.ladiesPitchRaw;
  if (ladiesPitch) out.ladiesPitch = ladiesPitch;
  if (ladiesRaw) out.ladiesPitchRaw = ladiesRaw;

  const mergedSargam = ov.firstLineNotes?.sargam ?? existingBhajan?.firstLineNotes?.sargam;
  const mergedWestern = ov.firstLineNotes?.westernInC ?? existingBhajan?.firstLineNotes?.westernInC;
  if (mergedSargam || mergedWestern) {
    const notesObj: NonNullable<Bhajan['firstLineNotes']> = {};
    if (mergedSargam) notesObj.sargam = mergedSargam;
    if (mergedWestern) notesObj.westernInC = mergedWestern;
    out.firstLineNotes = notesObj;
  }

  const lyricsSets = ov.lyricsSets ?? existingBhajan?.lyricsSets;
  if (lyricsSets) out.lyricsSets = lyricsSets;

  const glossary = ov.glossary ?? existingBhajan?.glossary;
  if (glossary) out.glossary = glossary;

  const mergedRecordings = ov.recordings
    ? mergeRecordingArrays(ov.recordings, ov.addedRecordings)
    : mergeRecordingArrays(existingBhajan?.recordings, ov.addedRecordings);
  if (mergedRecordings.length > 0 || ov.isNewBhajan || ov.bhajamiNewBhajan) {
    out.recordings = mergedRecordings;
  }
  if (ov.addedRecordings?.length) {
    out.addedRecordings = ov.addedRecordings;
  }
  const defaultRecId =
    ov.defaultRecordingId !== undefined ? ov.defaultRecordingId : existingBhajan?.defaultRecordingId;
  if (typeof defaultRecId === 'string' && defaultRecId.trim()) {
    out.defaultRecordingId = defaultRecId.trim();
  }

  if (typeof ov.isEstimated === 'boolean') out.isEstimated = ov.isEstimated;
  if (typeof ov.lyricsMissing === 'boolean') out.lyricsMissing = ov.lyricsMissing;
  if (ov.matchStatus) out.matchStatus = ov.matchStatus;
  if (ov.matchCandidates) out.matchCandidates = ov.matchCandidates;
  if (ov.slugAliases) out.slugAliases = ov.slugAliases;
  const resolvedRelatedLang = ov.relatedLanguageVersions ?? existingBhajan?.relatedLanguageVersions;
  if (resolvedRelatedLang?.length) out.relatedLanguageVersions = resolvedRelatedLang;
  const resolvedTrackType = ov.trackType ?? existingBhajan?.trackType;
  if (resolvedTrackType) out.trackType = resolvedTrackType;

  const candidateForMissing: Partial<Bhajan> = {
    ...existingBhajan,
    id: ov.bhajanId,
    title: String(out.title),
    deity: (out.deity as string | undefined) ?? null,
    language: (out.language as string | undefined) ?? null,
    raga: (out.raga as RagaInfo | undefined) ?? null,
    beat: (out.beat as string | undefined) ?? null,
    tempo: (out.tempo as string | undefined) ?? null,
    gentsPitch: (out.gentsPitch as PitchInfo | undefined) ?? null,
    ladiesPitch: (out.ladiesPitch as PitchInfo | undefined) ?? null,
    firstLineNotes: (out.firstLineNotes as Bhajan['firstLineNotes']) ?? null,
    meaning: (out.meaning as string | undefined) ?? null,
    lyricsSets: (out.lyricsSets as Bhajan['lyricsSets'] | undefined) ?? [],
    lyricsMissing: out.lyricsMissing as boolean | undefined,
    isEstimated: out.isEstimated as boolean | undefined,
  };
  out.missingFields = ov.missingFields ?? getMissingBhajanFields(candidateForMissing);

  return out;
}

function parseCorrectionFields(id: string, parsed: Record<string, unknown>): LyricCorrection {
  const rawAudio =
    parsed.audioSubmission && typeof parsed.audioSubmission === 'object'
      ? (parsed.audioSubmission as Record<string, unknown>)
      : null;

  return {
    id,
    bhajanId: String(parsed.bhajanId ?? ''),
    bhajanTitle: String(parsed.bhajanTitle ?? ''),
    submissionType: (parsed.submissionType as SubmissionType) ?? 'lyric_correction',
    script: String(parsed.script ?? 'Roman'),
    alternateScriptKind:
      typeof parsed.alternateScriptKind === 'string' ? parsed.alternateScriptKind : undefined,
    originalLyrics: Array.isArray(parsed.originalLyrics)
      ? (parsed.originalLyrics as string[])
      : [],
    proposedLyrics: Array.isArray(parsed.proposedLyrics)
      ? (parsed.proposedLyrics as string[])
      : [],
    proposedMetadata:
      parsed.proposedMetadata && typeof parsed.proposedMetadata === 'object'
        ? (parsed.proposedMetadata as ProposedMetadataPatch)
        : undefined,
    audioSubmission:
      rawAudio && typeof rawAudio.url === 'string'
        ? {
            url: rawAudio.url,
            label: typeof rawAudio.label === 'string' ? rawAudio.label : 'Community Audio',
            mimeType: typeof rawAudio.mimeType === 'string' ? rawAudio.mimeType : undefined,
            durationSec:
              typeof rawAudio.durationSec === 'number' ? rawAudio.durationSec : undefined,
            sourceKind:
              rawAudio.sourceKind === 'uploaded_file' ? 'uploaded_file' : 'external_url',
          }
        : null,
    reasonOrSource: String(parsed.reasonOrSource ?? ''),
    submitterName: String(parsed.submitterName ?? ''),
    submitterEmail: String(parsed.submitterEmail ?? ''),
    submitterUid: typeof parsed.submitterUid === 'string' ? parsed.submitterUid : null,
    status: (parsed.status as LyricCorrection['status']) ?? 'pending',
    createdAt: String(parsed.createdAt ?? ''),
    reviewedAt: typeof parsed.reviewedAt === 'string' ? parsed.reviewedAt : null,
    reviewedBy: typeof parsed.reviewedBy === 'string' ? parsed.reviewedBy : null,
    reviewNote: typeof parsed.reviewNote === 'string' ? parsed.reviewNote : null,
    infoRequestedAt: typeof parsed.infoRequestedAt === 'string' ? parsed.infoRequestedAt : null,
    infoRequestNote: typeof parsed.infoRequestNote === 'string' ? parsed.infoRequestNote : null,
    contributorReply:
      typeof parsed.contributorReply === 'string' ? parsed.contributorReply : null,
    contributorRepliedAt:
      typeof parsed.contributorRepliedAt === 'string' ? parsed.contributorRepliedAt : null,
  };
}

export function parseTrackType(raw: unknown): TrackType | undefined {
  if (raw === 'bhajan' || raw === 'instrumental' || raw === 'karaoke' || raw === 'special') {
    return raw;
  }
  return undefined;
}

function parseRelatedLanguageVersions(raw: unknown): RelatedLanguageVersion[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: RelatedLanguageVersion[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const bhajanId = typeof rec.bhajanId === 'string' ? rec.bhajanId.trim() : '';
    const title = typeof rec.title === 'string' ? rec.title.trim() : '';
    const language = typeof rec.language === 'string' ? rec.language.trim() : '';
    if (!bhajanId || seen.has(bhajanId)) continue;
    seen.add(bhajanId);
    out.push({ bhajanId, title: title || bhajanId, language: language || 'Alternate' });
  }
  return out.length > 0 ? out : undefined;
}

export function parseBhajanRecord(bhajanId: string, fields: Record<string, unknown>): Bhajan {
  const rawRaga = fields.raga;
  let raga: RagaInfo | null = null;
  if (rawRaga && typeof rawRaga === 'object') {
    const r = rawRaga as Record<string, unknown>;
    raga = {
      name: typeof r.name === 'string' && r.name.trim() ? r.name : 'Unspecified',
      arohanam: typeof r.arohanam === 'string' ? r.arohanam : undefined,
      avarohanam: typeof r.avarohanam === 'string' ? r.avarohanam : undefined,
      westernInC: typeof r.westernInC === 'string' ? r.westernInC : undefined,
    };
  } else if (typeof rawRaga === 'string' && rawRaga.trim()) {
    raga = { name: rawRaga.trim() };
  }

  const rawGents =
    fields.gentsPitch && typeof fields.gentsPitch === 'object'
      ? (fields.gentsPitch as PitchInfo)
      : parsePitchStringOptional(
          typeof fields.gentsPitchRaw === 'string' ? fields.gentsPitchRaw : undefined,
        ) ?? null;

  const rawLadies =
    fields.ladiesPitch && typeof fields.ladiesPitch === 'object'
      ? (fields.ladiesPitch as PitchInfo)
      : parsePitchStringOptional(
          typeof fields.ladiesPitchRaw === 'string' ? fields.ladiesPitchRaw : undefined,
        ) ?? null;

  const rawNotes =
    fields.firstLineNotes && typeof fields.firstLineNotes === 'object'
      ? (fields.firstLineNotes as Bhajan['firstLineNotes'])
      : null;

  const baseRecordings = Array.isArray(fields.recordings)
    ? (fields.recordings as RecordingSource[])
    : [];
  const addedRecs = Array.isArray(fields.addedRecordings)
    ? (fields.addedRecordings as RecordingSource[])
    : [];
  const rawTitle = typeof fields.title === 'string' ? fields.title.trim() : '';
  const firstRecLabel = String(baseRecordings[0]?.label || addedRecs[0]?.label || '').trim();
  const labelDerivedTitle = firstRecLabel
    ? (firstRecLabel.includes(': ') ? firstRecLabel.split(': ').slice(1).join(': ') : firstRecLabel)
        .replace(/\s*\(\d{1,2}:\d{2}(?::\d{2})?[–-]\d{1,2}:\d{2}(?::\d{2})?\)\s*$/, '')
        .trim()
    : '';
  const slugDerivedTitle = bhajanId.replace(/[-_]+/g, ' ').trim();
  const isLegacyOrYouTube =
    typeof fields.youtubeId === 'string' ||
    String(fields.source || '').toLowerCase() === 'youtube' ||
    String(fields.metadataSource || '').startsWith('youtube');
  let resolvedTitle = rawTitle || labelDerivedTitle || slugDerivedTitle;
  if (isLegacyOrYouTube && resolvedTitle) {
    const cleanedDisplay = resolvedTitle
      .replace(/^\s*\d{1,5}\s*[-–—:.|)]\s*/, '')
      .split('|')[0]
      .replace(/^[\s|–—-]+|[\s|–—-]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleanedDisplay.length >= 3) {
      resolvedTitle = cleanedDisplay;
    }
  }

  const legacyYtId = typeof fields.youtubeId === 'string' ? fields.youtubeId.trim() : '';
  const mergedBaseRecordings: RecordingSource[] =
    baseRecordings.length > 0
      ? baseRecordings
      : legacyYtId
        ? [
            {
              id: `yt_${legacyYtId}`,
              label: resolvedTitle,
              collection: 'youtube_sss_bhajans',
              externalUrl: `https://www.youtube.com/watch?v=${legacyYtId}`,
              youtubeVideoId: legacyYtId,
              embeddable: true,
            },
          ]
        : [];

  const rawLyricsSets = Array.isArray(fields.lyricsSets)
    ? (fields.lyricsSets as Bhajan['lyricsSets'])
    : [];
  const legacyLyrics =
    rawLyricsSets.length === 0 && typeof fields.lyrics === 'string' && fields.lyrics.trim()
      ? [
          {
            language: 'Roman',
            script: 'roman' as const,
            lines: fields.lyrics
              .split(/\r?\n/)
              .map((ln) => ln.trim())
              .filter(Boolean),
          },
        ]
      : rawLyricsSets;

  const authenticLyrics = filterAuthenticLyricsSets(legacyLyrics);
  const trackType = parseTrackType(fields.trackType);
  const isSpecial =
    trackType === 'instrumental' || trackType === 'karaoke' || trackType === 'special';
  const lyricsMissing =
    fields.lyricsMissing === true || (!isSpecial && authenticLyrics.length === 0)
      ? true
      : undefined;

  return {
    id: bhajanId,
    slug: typeof fields.slug === 'string' ? fields.slug : bhajanId,
    title: resolvedTitle,
    deity: typeof fields.deity === 'string' ? fields.deity : null,
    language: typeof fields.language === 'string' ? fields.language : null,
    raga,
    beat: typeof fields.beat === 'string' ? fields.beat : null,
    tala: typeof fields.tala === 'string' ? fields.tala : null,
    tempo:
      typeof fields.tempo === 'string' || typeof fields.tempo === 'number'
        ? String(fields.tempo)
        : null,
    level: typeof fields.level === 'string' ? fields.level : null,
    gentsPitch: rawGents,
    ladiesPitch: rawLadies,
    gentsPitchRaw: typeof fields.gentsPitchRaw === 'string' ? fields.gentsPitchRaw : null,
    ladiesPitchRaw: typeof fields.ladiesPitchRaw === 'string' ? fields.ladiesPitchRaw : null,
    firstLineNotes: rawNotes,
    notesRange: typeof fields.notesRange === 'string' ? fields.notesRange : null,
    meaning: typeof fields.meaning === 'string' ? fields.meaning : null,
    lyricsSets: authenticLyrics,
    glossary: Array.isArray(fields.glossary) ? (fields.glossary as Bhajan['glossary']) : [],
    recordings: mergeRecordingArrays(mergedBaseRecordings, addedRecs),
    addedRecordings: addedRecs.length ? addedRecs : undefined,
    defaultRecordingId:
      typeof fields.defaultRecordingId === 'string' && fields.defaultRecordingId.trim()
        ? fields.defaultRecordingId.trim()
        : null,
    sheetMusicUrl: typeof fields.sheetMusicUrl === 'string' ? fields.sheetMusicUrl : null,
    sourceUrl: typeof fields.sourceUrl === 'string' ? fields.sourceUrl : null,
    metadataSource:
      typeof fields.metadataSource === 'string'
        ? (fields.metadataSource as Bhajan['metadataSource'])
        : 'community_contributed',
    trackType,
    isEstimated: fields.isEstimated === true ? true : undefined,
    lyricsMissing,
    matchStatus:
      fields.matchStatus === 'verified' ||
      fields.matchStatus === 'needs_verification' ||
      fields.matchStatus === 'unmatched'
        ? fields.matchStatus
        : undefined,
    matchCandidates: Array.isArray(fields.matchCandidates)
      ? (fields.matchCandidates as MatchCandidate[])
      : undefined,
    missingFields: Array.isArray(fields.missingFields)
      ? (fields.missingFields as MissingFieldKey[])
      : undefined,
    slugAliases: Array.isArray(fields.slugAliases)
      ? (fields.slugAliases as string[])
      : undefined,
    relatedLanguageVersions: parseRelatedLanguageVersions(fields.relatedLanguageVersions),
    practiceAudioUrl:
      typeof fields.practiceAudioUrl === 'string' ? fields.practiceAudioUrl : undefined,
    practiceAudioR2Key:
      typeof fields.practiceAudioR2Key === 'string' ? fields.practiceAudioR2Key : undefined,
    practiceAudioSource:
      typeof fields.practiceAudioSource === 'string' ? fields.practiceAudioSource : undefined,
    practiceAudioRecordingId:
      typeof fields.practiceAudioRecordingId === 'string'
        ? fields.practiceAudioRecordingId
        : undefined,
    hasLyricSync: fields.hasLyricSync === true ? true : undefined,
    lyricSyncUrl: typeof fields.lyricSyncUrl === 'string' ? fields.lyricSyncUrl : undefined,
    moodTags: Array.isArray(fields.moodTags) ? (fields.moodTags as Bhajan['moodTags']) : undefined,
    timeOfDay: typeof fields.timeOfDay === 'string' ? (fields.timeOfDay as Bhajan['timeOfDay']) : undefined,
    difficultyLevel:
      typeof fields.difficultyLevel === 'string'
        ? (fields.difficultyLevel as Bhajan['difficultyLevel'])
        : undefined,
    difficultyScore:
      typeof fields.difficultyScore === 'number' && Number.isFinite(fields.difficultyScore)
        ? fields.difficultyScore
        : undefined,
    bhajamiOverride: fields.bhajamiOverride === true ? true : undefined,
    bhajamiNewBhajan: fields.bhajamiNewBhajan === true ? true : undefined,
    createdAt: typeof fields.createdAt === 'string' ? fields.createdAt : undefined,
    updatedAt: typeof fields.updatedAt === 'string' ? fields.updatedAt : undefined,
  };
}

function parseOverrideFromFields(
  bhajanId: string,
  fields: Record<string, unknown>,
): CloudApprovedOverride {
  const ragaObj =
    fields.raga && typeof fields.raga === 'object' ? (fields.raga as Record<string, unknown>) : null;
  const legacyRagaName =
    typeof fields.ragaName === 'string'
      ? fields.ragaName
      : typeof fields.raga === 'string'
        ? fields.raga
        : undefined;

  return {
    bhajanId,
    slug: typeof fields.slug === 'string' ? fields.slug : undefined,
    title: typeof fields.title === 'string' ? fields.title : undefined,
    language: typeof fields.language === 'string' ? fields.language : undefined,
    lyricsSets: Array.isArray(fields.lyricsSets)
      ? (fields.lyricsSets as Bhajan['lyricsSets'])
      : undefined,
    glossary: Array.isArray(fields.glossary)
      ? (fields.glossary as Bhajan['glossary'])
      : undefined,
    meaning: typeof fields.meaning === 'string' ? fields.meaning : undefined,
    deity: typeof fields.deity === 'string' ? fields.deity : undefined,
    beat: typeof fields.beat === 'string' ? fields.beat : undefined,
    tala: typeof fields.tala === 'string' ? fields.tala : undefined,
    tempo:
      typeof fields.tempo === 'string' || typeof fields.tempo === 'number'
        ? String(fields.tempo)
        : undefined,
    raga: ragaObj
      ? {
          name: typeof ragaObj.name === 'string' ? ragaObj.name : legacyRagaName || 'Unspecified',
          arohanam: typeof ragaObj.arohanam === 'string' ? ragaObj.arohanam : undefined,
          avarohanam: typeof ragaObj.avarohanam === 'string' ? ragaObj.avarohanam : undefined,
          westernInC: typeof ragaObj.westernInC === 'string' ? ragaObj.westernInC : undefined,
        }
      : legacyRagaName
        ? { name: legacyRagaName }
        : undefined,
    gentsPitchRaw: typeof fields.gentsPitchRaw === 'string' ? fields.gentsPitchRaw : undefined,
    ladiesPitchRaw: typeof fields.ladiesPitchRaw === 'string' ? fields.ladiesPitchRaw : undefined,
    gentsPitch:
      fields.gentsPitch && typeof fields.gentsPitch === 'object'
        ? (fields.gentsPitch as PitchInfo)
        : undefined,
    ladiesPitch:
      fields.ladiesPitch && typeof fields.ladiesPitch === 'object'
        ? (fields.ladiesPitch as PitchInfo)
        : undefined,
    firstLineNotes:
      fields.firstLineNotes && typeof fields.firstLineNotes === 'object'
        ? (fields.firstLineNotes as Bhajan['firstLineNotes'])
        : undefined,
    notesRange: typeof fields.notesRange === 'string' ? fields.notesRange : undefined,
    sheetMusicUrl: typeof fields.sheetMusicUrl === 'string' ? fields.sheetMusicUrl : undefined,
    sourceUrl: typeof fields.sourceUrl === 'string' ? fields.sourceUrl : undefined,
    recordings: Array.isArray(fields.recordings)
      ? (fields.recordings as RecordingSource[])
      : undefined,
    addedRecordings: Array.isArray(fields.addedRecordings)
      ? (fields.addedRecordings as RecordingSource[])
      : undefined,
    defaultRecordingId:
      typeof fields.defaultRecordingId === 'string' && fields.defaultRecordingId.trim()
        ? fields.defaultRecordingId.trim()
        : undefined,
    isEstimated: typeof fields.isEstimated === 'boolean' ? fields.isEstimated : undefined,
    lyricsMissing: typeof fields.lyricsMissing === 'boolean' ? fields.lyricsMissing : undefined,
    matchStatus:
      fields.matchStatus === 'verified' ||
      fields.matchStatus === 'needs_verification' ||
      fields.matchStatus === 'unmatched'
        ? fields.matchStatus
        : undefined,
    matchCandidates: Array.isArray(fields.matchCandidates)
      ? (fields.matchCandidates as MatchCandidate[])
      : undefined,
    missingFields: Array.isArray(fields.missingFields)
      ? (fields.missingFields as MissingFieldKey[])
      : undefined,
    slugAliases: Array.isArray(fields.slugAliases)
      ? (fields.slugAliases as string[])
      : undefined,
    relatedLanguageVersions: parseRelatedLanguageVersions(fields.relatedLanguageVersions),
    metadataSource:
      typeof fields.metadataSource === 'string'
        ? (fields.metadataSource as Bhajan['metadataSource'])
        : undefined,
    trackType: parseTrackType(fields.trackType),
    practiceAudioUrl:
      typeof fields.practiceAudioUrl === 'string' ? fields.practiceAudioUrl : undefined,
    practiceAudioR2Key:
      typeof fields.practiceAudioR2Key === 'string' ? fields.practiceAudioR2Key : undefined,
    practiceAudioSource:
      typeof fields.practiceAudioSource === 'string' ? fields.practiceAudioSource : undefined,
    practiceAudioRecordingId:
      typeof fields.practiceAudioRecordingId === 'string'
        ? fields.practiceAudioRecordingId
        : undefined,
    hasLyricSync: fields.hasLyricSync === true ? true : undefined,
    lyricSyncUrl: typeof fields.lyricSyncUrl === 'string' ? fields.lyricSyncUrl : undefined,
    moodTags: Array.isArray(fields.moodTags) ? (fields.moodTags as Bhajan['moodTags']) : undefined,
    timeOfDay: typeof fields.timeOfDay === 'string' ? (fields.timeOfDay as Bhajan['timeOfDay']) : undefined,
    difficultyLevel:
      typeof fields.difficultyLevel === 'string'
        ? (fields.difficultyLevel as Bhajan['difficultyLevel'])
        : undefined,
    difficultyScore:
      typeof fields.difficultyScore === 'number' && Number.isFinite(fields.difficultyScore)
        ? fields.difficultyScore
        : undefined,
    bhajamiOverride: typeof fields.bhajamiOverride === 'boolean' ? fields.bhajamiOverride : undefined,
    isNewBhajan: fields.bhajamiNewBhajan === true ? true : undefined,
    bhajamiNewBhajan: fields.bhajamiNewBhajan === true ? true : undefined,
    createdAt: typeof fields.createdAt === 'string' ? fields.createdAt : undefined,
    updatedAt: typeof fields.updatedAt === 'string' ? fields.updatedAt : new Date().toISOString(),
  };
}

function withKey(url: string): string {
  if (!API_KEY) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}key=${encodeURIComponent(API_KEY)}`;
}

let cachedCloudOverrides: Record<string, CloudApprovedOverride> | null = null;
let cachedAt = 0;
let cloudCacheEpoch = 0;

export function getCloudCacheEpoch(): number {
  return cloudCacheEpoch;
}

export function invalidateCloudCatalogCaches(): void {
  cachedCloudOverrides = null;
  cachedAt = 0;
  cloudCacheEpoch += 1;
}

export function invalidateCloudOverridesCache(): void {
  invalidateCloudCatalogCaches();
}

export interface CloudWriteResult {
  ok: boolean;
  status?: number;
  errorMessage?: string;
}

function parseFirestoreErrorBody(rawText: string, status: number): string {
  try {
    const parsed = JSON.parse(rawText) as { error?: { message?: string; status?: string } };
    const msg = parsed?.error?.message?.trim();
    const code = parsed?.error?.status?.trim();
    if (msg && code) return `${code}: ${msg}`;
    if (msg) return msg;
  } catch {
    // Non-JSON response
  }
  return rawText.trim().slice(0, 240) || `HTTP ${status}`;
}

function decodeJwtPayloadSafe(
  idToken: string | null | undefined,
): { sub?: string; aud?: string; provider?: string; exp?: number } {
  if (!idToken) return {};
  try {
    const parts = idToken.split('.');
    if (parts.length < 2) return {};
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const jsonStr = Buffer.from(b64, 'base64').toString('utf8');
    const obj = JSON.parse(jsonStr) as {
      sub?: unknown;
      aud?: unknown;
      exp?: unknown;
      firebase?: { sign_in_provider?: unknown };
    };
    return {
      sub: typeof obj.sub === 'string' ? obj.sub : undefined,
      aud: typeof obj.aud === 'string' ? obj.aud : undefined,
      provider:
        typeof obj.firebase?.sign_in_provider === 'string'
          ? obj.firebase.sign_in_provider
          : undefined,
      exp: typeof obj.exp === 'number' ? obj.exp : undefined,
    };
  } catch {
    return {};
  }
}

/**
 * Inspects outbound `lyricCorrections` payload + JWT non-secret claims against `firestore.rules`
 * so 403 rejections report exact failing predicates without leaking tokens, emails, or lyrics.
 */
function diagnoseCorrectionRuleCompliance(
  fields: Record<string, unknown>,
  idToken: string | null | undefined,
  docId: string,
): string {
  const failures: string[] = [];
  const claims = decodeJwtPayloadSafe(idToken);
  const submitterUid = typeof fields.submitterUid === 'string' ? fields.submitterUid : null;
  const uidMatch = idToken ? Boolean(claims.sub && submitterUid && claims.sub === submitterUid) : submitterUid === null;

  if (idToken) {
    if (!claims.sub) failures.push('token_decode_failed');
    if (claims.provider === 'anonymous') failures.push('provider_anonymous');
    if (!claims.provider) failures.push('provider_missing');
    if (claims.aud && claims.aud !== PROJECT_ID) failures.push(`aud_mismatch:${claims.aud}`);
    if (claims.exp && claims.exp * 1000 < Date.now()) failures.push('token_expired');
    if (!submitterUid || claims.sub !== submitterUid) failures.push('uid_mismatch');
  } else {
    if (docId.length < 10 || docId.length > 120) failures.push(`bad_docId:${docId.length}`);
    if (submitterUid !== null) failures.push('univ_uid_nonnull');
    if (fields.submitterName !== 'Universal Sairam') failures.push('univ_sairam_name_mismatch');
    if (fields.submitterEmail !== 'universal-sairam@bhajami.app') failures.push('univ_sairam_email_mismatch');
  }

  const s = (k: string) => (typeof fields[k] === 'string' ? (fields[k] as string) : null);
  const bhajanId = s('bhajanId');
  const bhajanTitle = s('bhajanTitle');
  const script = s('script');
  const reason = s('reasonOrSource');
  const subName = s('submitterName');
  const subEmail = s('submitterEmail');
  const createdAt = s('createdAt');

  if (!bhajanId || bhajanId.length < 1 || bhajanId.length > 120) failures.push('bad_bhajanId');
  if (!bhajanTitle || bhajanTitle.length < 1 || bhajanTitle.length > 200) failures.push('bad_bhajanTitle');
  if (!script || script.length < 1 || script.length > 40) failures.push('bad_script');
  if (!Array.isArray(fields.originalLyrics) || fields.originalLyrics.length > 200) failures.push('bad_originalLyrics');
  if (!Array.isArray(fields.proposedLyrics) || fields.proposedLyrics.length > 200) failures.push('bad_proposedLyrics');
  if (fields.submissionType === 'new_bhajan' && Array.isArray(fields.proposedLyrics) && fields.proposedLyrics.length < 1) {
    failures.push('new_bhajan_empty_lyrics');
  }
  if (reason === null || reason.length > 1000) failures.push('bad_reasonOrSource');
  if (!subName || subName.length < 1 || subName.length > 120) failures.push('bad_submitterName');
  if (!subEmail || subEmail.length < 3 || subEmail.length > 254) failures.push('bad_email');
  if (fields.status !== 'pending') failures.push(`bad_status:${String(fields.status)}`);
  if (!createdAt || createdAt.length < 10 || createdAt.length > 64 || !/^\d{4}-\d{2}-\d{2}/.test(createdAt)) {
    failures.push('bad_createdAt');
  }

  for (const modKey of [
    'reviewedAt',
    'reviewedBy',
    'reviewNote',
    'infoRequestedAt',
    'infoRequestNote',
    'contributorReply',
    'contributorRepliedAt',
  ]) {
    if (fields[modKey] !== undefined && fields[modKey] !== null) {
      failures.push(`non_null_mod_field:${modKey}`);
    }
  }

  const meta = fields.proposedMetadata;
  const metaKeys: string[] = [];
  if (meta !== undefined && meta !== null) {
    if (typeof meta !== 'object' || Array.isArray(meta)) {
      failures.push('bad_meta_type');
    } else {
      for (const [k, v] of Object.entries(meta as Record<string, unknown>)) {
        metaKeys.push(k);
        if (!ALLOWED_META_KEYS.has(k)) failures.push(`bad_meta_key:${k}`);
        if (k === 'sheetMusicUrl' && typeof v === 'string' && v !== '' && (v.length > 500 || !/^https?:\/\//.test(v))) {
          failures.push('bad_meta_val:sheetMusicUrl');
        }
        const maxLen = META_MAX_LENGTH[k];
        if (maxLen && typeof v === 'string' && v.length > maxLen) {
          failures.push(`bad_meta_val:${k}`);
        }
      }
    }
  }

  const audio = fields.audioSubmission;
  const audioKeys: string[] = [];
  if (audio !== undefined && audio !== null) {
    if (typeof audio !== 'object' || Array.isArray(audio)) {
      failures.push('bad_audio_type');
    } else {
      const a = audio as Record<string, unknown>;
      for (const k of Object.keys(a)) {
        audioKeys.push(k);
        if (!['url', 'label', 'mimeType', 'durationSec', 'sourceKind'].includes(k)) {
          failures.push(`bad_audio_key:${k}`);
        }
      }
      if (
        typeof a.url !== 'string' ||
        a.url.length < 1 ||
        a.url.length > 1000 ||
        !/^(https?:\/\/|\/api\/uploaded-audio\?file=)/.test(a.url)
      ) {
        failures.push('bad_audio_url');
      }
      if (typeof a.label !== 'string' || a.label.length > 200) {
        failures.push('bad_audio_label');
      }
    }
  }

  return `auth=${idToken ? 'bearer' : 'none'} provider=${claims.provider || 'missing'} aud=${claims.aud || 'missing'} uidMatch=${uidMatch} type=${String(fields.submissionType || '')} meta=[${metaKeys.join(',')}] audio=${audioKeys.length > 0 ? audioKeys.join(',') : 'none'} failed=[${failures.join(',') || 'none'}]`;
}

export async function createCloudCorrection(
  correction: LyricCorrection,
  idToken?: string | null,
): Promise<CloudWriteResult> {
  if (isCloudSyncDisabled()) {
    return { ok: false, errorMessage: 'Cloud Firestore sync is disabled.' };
  }
  try {
    const url = withKey(
      `${BASE_DOC_URL}/lyricCorrections?documentId=${encodeURIComponent(correction.id)}`,
    );
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (idToken) headers.Authorization = `Bearer ${idToken}`;

    const fieldsObj = buildRuleCompliantCorrectionFields(correction, Boolean(idToken));
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        fields: toFirestoreFields(fieldsObj),
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      const rawErr = parseFirestoreErrorBody(await res.text(), res.status);
      const diag =
        res.status === 403
          ? diagnoseCorrectionRuleCompliance(fieldsObj, idToken, correction.id)
          : '';
      logEvent('error', {
        route: 'firestore-rest.createCloudCorrection',
        errCode: 'firestore_http_error',
        httpStatus: res.status,
        docPath: `lyricCorrections/${correction.id}`,
        message: diag
          ? `Failed creating lyricCorrection via REST: HTTP ${res.status} (${rawErr} [${diag}])`
          : `Failed creating lyricCorrection via REST: HTTP ${res.status} (${rawErr})`,
      });
      return { ok: false, status: res.status, errorMessage: rawErr };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Network error creating lyricCorrection';
    logEvent('error', {
      route: 'firestore-rest.createCloudCorrection',
      errCode: 'firestore_fetch_failed',
      docPath: `lyricCorrections/${correction.id}`,
      message: errorMessage,
    });
    return { ok: false, errorMessage };
  }
}

export async function fetchCloudCorrectionById(
  id: string,
  idToken: string,
): Promise<LyricCorrection | null> {
  if (!idToken || isCloudSyncDisabled()) return null;
  try {
    const url = withKey(`${BASE_DOC_URL}/lyricCorrections/${encodeURIComponent(id)}`);
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(12000),
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      logEvent('warn', {
        route: 'firestore-rest.fetchCloudCorrectionById',
        errCode: 'firestore_http_error',
        httpStatus: res.status,
        docPath: `lyricCorrections/${id}`,
        message: `HTTP ${res.status} reading lyricCorrection`,
      });
      return null;
    }
    const doc = (await res.json()) as { name?: string; fields?: Record<string, FirestoreValue> };
    if (!doc.fields) return null;
    const docId = doc.name?.split('/').pop() || id;
    return parseCorrectionFields(docId, fromFirestoreFields(doc.fields));
  } catch (err) {
    logEvent('warn', {
      route: 'firestore-rest.fetchCloudCorrectionById',
      errCode: 'firestore_fetch_failed',
      docPath: `lyricCorrections/${id}`,
      message: err instanceof Error ? err.message : 'Error reading lyricCorrection',
    });
    return null;
  }
}

export async function fetchCloudCorrections(
  idToken: string,
  options?: { submitterUid?: string },
): Promise<LyricCorrection[]> {
  if (!idToken || isCloudSyncDisabled()) return [];

  try {
    if (options?.submitterUid) {
      const url = withKey(`${BASE_DOC_URL}:runQuery`);
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'lyricCorrections' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'submitterUid' },
                op: 'EQUAL',
                value: { stringValue: options.submitterUid },
              },
            },
            limit: 200,
          },
        }),
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) {
        logEvent('warn', {
          route: 'firestore-rest.fetchCloudCorrections',
          errCode: 'firestore_http_error',
          httpStatus: res.status,
          docPath: 'lyricCorrections',
          message: `Scoped query failed with HTTP ${res.status}`,
        });
        return [];
      }
      const rows = (await res.json()) as Array<{
        document?: { name: string; fields?: Record<string, FirestoreValue> };
      }>;
      return rows
        .filter((r) => Boolean(r.document?.fields))
        .map((r) => {
          const docId = r.document!.name.split('/').pop() || '';
          return parseCorrectionFields(docId, fromFirestoreFields(r.document!.fields));
        });
    }

    const collected: LyricCorrection[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 20; page++) {
      const params = new URLSearchParams({ pageSize: '200' });
      if (pageToken) params.set('pageToken', pageToken);
      const url = withKey(`${BASE_DOC_URL}/lyricCorrections?${params.toString()}`);
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${idToken}` },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) {
        logEvent('warn', {
          route: 'firestore-rest.fetchCloudCorrections',
          errCode: 'firestore_http_error',
          httpStatus: res.status,
          docPath: 'lyricCorrections',
          message: `Paginated list failed with HTTP ${res.status}`,
        });
        break;
      }
      const data = (await res.json()) as {
        documents?: Array<{ name: string; fields?: Record<string, FirestoreValue> }>;
        nextPageToken?: string;
      };
      for (const doc of data.documents ?? []) {
        const docId = doc.name.split('/').pop() || '';
        collected.push(parseCorrectionFields(docId, fromFirestoreFields(doc.fields)));
      }
      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }
    return collected;
  } catch (err) {
    logEvent('error', {
      route: 'firestore-rest.fetchCloudCorrections',
      errCode: 'firestore_fetch_failed',
      docPath: 'lyricCorrections',
      message: err instanceof Error ? err.message : 'Error listing lyricCorrections',
    });
    return [];
  }
}

export async function publishCloudDecision(params: {
  updated: LyricCorrection;
  bhajanTitle: string;
  override?: CloudApprovedOverride;
  existingBhajan?: Bhajan | null;
  revision?: BhajanRevision;
  idToken: string;
}): Promise<CloudWriteResult> {
  if (!params.idToken || isCloudSyncDisabled()) {
    return {
      ok: false,
      errorMessage: !params.idToken
        ? 'Missing admin Firebase auth token.'
        : 'Cloud Firestore sync is disabled.',
    };
  }
  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${params.idToken}`,
  };

  try {
    const corrUrl = withKey(
      `${BASE_DOC_URL}/lyricCorrections/${encodeURIComponent(params.updated.id)}`,
    );
    const corrRes = await fetch(corrUrl, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        fields: toFirestoreFields(
          buildRuleCompliantCorrectionFields(params.updated, Boolean(params.updated.submitterUid)),
        ),
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!corrRes.ok) {
      const detail = parseFirestoreErrorBody(await corrRes.text(), corrRes.status);
      const errorMessage = `lyricCorrections PATCH HTTP ${corrRes.status}: ${detail}`;
      logEvent('error', {
        route: 'firestore-rest.publishCloudDecision',
        errCode: 'correction_patch_failed',
        httpStatus: corrRes.status,
        docPath: `lyricCorrections/${params.updated.id}`,
        message: `Failed updating lyricCorrection: ${errorMessage}`,
      });
      return { ok: false, status: corrRes.status, errorMessage };
    }

    if (params.updated.status === 'approved' && params.override) {
      const ov = params.override;
      const existing = params.existingBhajan ?? (await fetchBhajanById(ov.bhajanId));
      const canonicalObj = buildCanonicalBhajanFields(
        {
          ...ov,
          title: ov.title || params.bhajanTitle,
        },
        existing,
      );

      const maskQuery = Object.keys(canonicalObj)
        .map((fieldPath) => `updateMask.fieldPaths=${encodeURIComponent(fieldPath)}`)
        .join('&');
      const bhajanUrl = withKey(
        `${BASE_DOC_URL}/bhajans/${encodeURIComponent(ov.bhajanId)}?${maskQuery}`,
      );
      const bhajanRes = await fetch(bhajanUrl, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ fields: toFirestoreFields(canonicalObj) }),
        signal: AbortSignal.timeout(15000),
      });
      if (!bhajanRes.ok) {
        const detail = parseFirestoreErrorBody(await bhajanRes.text(), bhajanRes.status);
        const errorMessage = `bhajans PATCH HTTP ${bhajanRes.status}: ${detail}`;
        logEvent('error', {
          route: 'firestore-rest.publishCloudDecision',
          errCode: 'bhajan_patch_failed',
          httpStatus: bhajanRes.status,
          docPath: `bhajans/${ov.bhajanId}`,
          message: `Failed updating canonical bhajan: ${errorMessage}`,
        });
        return { ok: false, status: bhajanRes.status, errorMessage };
      }

      if (params.revision) {
        const rev = params.revision;
        const revUrl = withKey(
          `${BASE_DOC_URL}/bhajans/${encodeURIComponent(ov.bhajanId)}/revisions?documentId=${encodeURIComponent(rev.id)}`,
        );
        const revRes = await fetch(revUrl, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            fields: toFirestoreFields({
              id: rev.id,
              bhajanId: rev.bhajanId,
              correctionId: rev.correctionId,
              previousLyrics: rev.previousLyrics,
              newLyrics: rev.newLyrics,
              script: rev.script,
              contributorName: rev.contributorName,
              approvedBy: rev.approvedBy,
              approvedAt: rev.approvedAt,
            }),
          }),
          signal: AbortSignal.timeout(15000),
        });
        if (!revRes.ok) {
          const detail = parseFirestoreErrorBody(await revRes.text(), revRes.status);
          const errorMessage = `revisions POST HTTP ${revRes.status}: ${detail}`;
          logEvent('error', {
            route: 'firestore-rest.publishCloudDecision',
            errCode: 'revision_create_failed',
            httpStatus: revRes.status,
            docPath: `bhajans/${ov.bhajanId}/revisions/${rev.id}`,
            message: `Failed creating bhajan revision: ${errorMessage}`,
          });
          return { ok: false, status: revRes.status, errorMessage };
        }
      }

      invalidateCloudCatalogCaches();
    }

    return { ok: true };
  } catch (err) {
    const errorMessage =
      err instanceof Error ? err.message : 'Error publishing cloud moderation decision';
    logEvent('error', {
      route: 'firestore-rest.publishCloudDecision',
      errCode: 'firestore_decision_failed',
      docPath: `lyricCorrections/${params.updated.id}`,
      message: errorMessage,
    });
    return { ok: false, errorMessage };
  }
}

export async function fetchCloudApprovedOverrides(): Promise<
  Record<string, CloudApprovedOverride>
> {
  if (isCloudSyncDisabled()) {
    return {};
  }
  if (cachedCloudOverrides && Date.now() - cachedAt < 5000) {
    return cachedCloudOverrides;
  }

  try {
    const map: Record<string, CloudApprovedOverride> = {};
    let lastDocName: string | null = null;
    const BATCH_LIMIT = 500;

    for (let page = 0; page < 40; page++) {
      const structuredQuery: Record<string, unknown> = {
        from: [{ collectionId: 'bhajans' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'bhajamiOverride' },
            op: 'EQUAL',
            value: { booleanValue: true },
          },
        },
        orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
        limit: BATCH_LIMIT,
      };
      if (lastDocName) {
        structuredQuery.startAt = {
          values: [{ referenceValue: lastDocName }],
          before: false,
        };
      }

      const url = withKey(`${BASE_DOC_URL}:runQuery`);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ structuredQuery }),
        signal: AbortSignal.timeout(5000),
      });

      if (!res.ok) {
        logEvent('warn', {
          route: 'firestore-rest.fetchCloudApprovedOverrides',
          errCode: 'firestore_http_error',
          httpStatus: res.status,
          docPath: 'bhajans',
          message: `Failed querying approved overrides (page ${page}): HTTP ${res.status}`,
        });
        return Object.keys(map).length > 0 ? map : cachedCloudOverrides ?? {};
      }

      const rows = (await res.json()) as Array<{
        document?: { name: string; fields?: Record<string, FirestoreValue> };
      }>;

      let count = 0;
      for (const row of rows) {
        if (!row.document?.fields) continue;
        count++;
        lastDocName = row.document.name;
        const bhajanId = row.document.name.split('/').pop() || '';
        if (!bhajanId) continue;
        const fields = fromFirestoreFields(row.document.fields);
        map[bhajanId] = parseOverrideFromFields(bhajanId, fields);
      }

      if (count < BATCH_LIMIT) break;
    }

    cachedCloudOverrides = map;
    cachedAt = Date.now();
    return map;
  } catch (err) {
    logEvent('error', {
      route: 'firestore-rest.fetchCloudApprovedOverrides',
      errCode: 'firestore_fetch_failed',
      docPath: 'bhajans',
      message: err instanceof Error ? err.message : 'Error loading cloud approved overrides',
    });
    return cachedCloudOverrides ?? {};
  }
}

export async function fetchCatalogMeta(): Promise<CatalogMetaDoc | null> {
  if (isCloudSyncDisabled()) return null;
  try {
    const url = withKey(`${BASE_DOC_URL}/catalogMeta/latest`);
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
    if (res.status === 404) return null;
    if (!res.ok) {
      logEvent('warn', {
        route: 'firestore-rest.fetchCatalogMeta',
        errCode: 'firestore_http_error',
        httpStatus: res.status,
        docPath: 'catalogMeta/latest',
        message: `HTTP ${res.status} fetching catalogMeta/latest`,
      });
      return null;
    }
    const doc = (await res.json()) as { fields?: Record<string, FirestoreValue> };
    if (!doc.fields) return null;
    const parsed = fromFirestoreFields(doc.fields);
    if (
      typeof parsed.version !== 'number' ||
      !Array.isArray(parsed.shardIds) ||
      !parsed.stats ||
      typeof parsed.stats !== 'object'
    ) {
      return null;
    }
    return {
      version: parsed.version,
      totalBhajans: typeof parsed.totalBhajans === 'number' ? parsed.totalBhajans : 0,
      indexHash: typeof parsed.indexHash === 'string' ? parsed.indexHash : '',
      shardIds: parsed.shardIds as string[],
      stats: parsed.stats as CatalogMetaDoc['stats'],
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      ...(Array.isArray(parsed.pendingBhajanIds)
        ? { pendingBhajanIds: parsed.pendingBhajanIds.map((v) => String(v)) }
        : {}),
      ...(typeof parsed.lastAdminChangeAt === 'string'
        ? { lastAdminChangeAt: parsed.lastAdminChangeAt }
        : {}),
    };
  } catch (err) {
    logEvent('warn', {
      route: 'firestore-rest.fetchCatalogMeta',
      errCode: 'firestore_fetch_failed',
      docPath: 'catalogMeta/latest',
      message: err instanceof Error ? err.message : 'Failed reading catalogMeta/latest',
    });
    return null;
  }
}

export async function fetchCatalogIndexShards(
  shardIds: string[],
): Promise<CatalogIndexShardDoc[]> {
  if (isCloudSyncDisabled() || shardIds.length === 0) return [];
  try {
    const docs = await Promise.all(
      shardIds.map(async (shardId) => {
        const url = withKey(`${BASE_DOC_URL}/catalogIndexShards/${encodeURIComponent(shardId)}`);
        const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
        if (!res.ok) {
          logEvent('warn', {
            route: 'firestore-rest.fetchCatalogIndexShards',
            errCode: 'shard_fetch_failed',
            httpStatus: res.status,
            docPath: `catalogIndexShards/${shardId}`,
            message: `HTTP ${res.status} fetching index shard`,
          });
          return null;
        }
        const doc = (await res.json()) as { fields?: Record<string, FirestoreValue> };
        if (!doc.fields) return null;
        const parsed = fromFirestoreFields(doc.fields);
        return {
          shardId: typeof parsed.shardId === 'string' ? parsed.shardId : shardId,
          version: typeof parsed.version === 'number' ? parsed.version : 1,
          count: typeof parsed.count === 'number' ? parsed.count : 0,
          entries: Array.isArray(parsed.entries) ? (parsed.entries as BhajanIndexEntry[]) : [],
        } satisfies CatalogIndexShardDoc;
      }),
    );
    return docs.filter((d): d is CatalogIndexShardDoc => d !== null);
  } catch (err) {
    logEvent('warn', {
      route: 'firestore-rest.fetchCatalogIndexShards',
      errCode: 'firestore_fetch_failed',
      docPath: 'catalogIndexShards',
      message: err instanceof Error ? err.message : 'Failed reading catalog index shards',
    });
    return [];
  }
}

export async function fetchBhajanById(id: string): Promise<Bhajan | null> {
  if (isCloudSyncDisabled() || !id.trim()) return null;
  try {
    const directUrl = withKey(`${BASE_DOC_URL}/bhajans/${encodeURIComponent(id)}`);
    const res = await fetch(directUrl, { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const doc = (await res.json()) as { name?: string; fields?: Record<string, FirestoreValue> };
      if (doc.fields) {
        const docId = doc.name?.split('/').pop() || id;
        return parseBhajanRecord(docId, fromFirestoreFields(doc.fields));
      }
    } else if (res.status !== 404) {
      logEvent('warn', {
        route: 'firestore-rest.fetchBhajanById',
        errCode: 'firestore_http_error',
        httpStatus: res.status,
        docPath: `bhajans/${id}`,
        message: `HTTP ${res.status} fetching bhajan`,
      });
    }

    // Fallback: lookup merged bhajans by legacy slugAliases
    const queryUrl = withKey(`${BASE_DOC_URL}:runQuery`);
    const qRes = await fetch(queryUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: 'bhajans' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'slugAliases' },
              op: 'ARRAY_CONTAINS',
              value: { stringValue: id },
            },
          },
          limit: 1,
        },
      }),
      signal: AbortSignal.timeout(4000),
    });
    if (!qRes.ok) return null;
    const rows = (await qRes.json()) as Array<{
      document?: { name: string; fields?: Record<string, FirestoreValue> };
    }>;
    const first = rows.find((r) => Boolean(r.document?.fields))?.document;
    if (!first?.fields) return null;
    const docId = first.name.split('/').pop() || id;
    return parseBhajanRecord(docId, fromFirestoreFields(first.fields));
  } catch (err) {
    logEvent('warn', {
      route: 'firestore-rest.fetchBhajanById',
      errCode: 'firestore_fetch_failed',
      docPath: `bhajans/${id}`,
      message: err instanceof Error ? err.message : 'Error fetching bhajan detail',
    });
    return null;
  }
}
