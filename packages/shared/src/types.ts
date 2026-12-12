export interface PitchInfo {
  raw: string;
  pancham: string;
  western: string;
  semitoneFromC: number;
}

export type BhajanMetadataSource =
  | 'sairhythms_verified'
  | 'sssmediacentre_verified'
  | 'local_inferred'
  | 'community_contributed'
  | 'youtube_prasanthi_mandir_live'
  | 'youtube_sss_bhajans'
  | 'admin_curated';

export type RecordingCollection =
  | 'sssmediacentre_bhajan_a_day'
  | 'ravi_mp3'
  | 'sairhythms_ref'
  | 'community_upload'
  | 'youtube_prasanthi_mandir_live'
  | 'youtube_sss_bhajans'
  | 'youtube_volume_chapter'
  | 'bhajan_tutor';

export interface RecordingSource {
  id: string;
  label: string;
  collection: RecordingCollection;
  localPath?: string;
  externalUrl?: string;
  fileSizeBytes?: number;
  youtubeVideoId?: string;
  startSec?: number;
  endSec?: number;
  embeddable?: boolean;
  channelId?: string;
  durationSec?: number;
  matchScore?: number;
  matchMethod?: string;
  lastVerifiedAt?: string;
  isDefault?: boolean;
  isTutor?: boolean;
}

export type LyricsScriptKind =
  | 'roman'
  | 'devanagari'
  | 'telugu'
  | 'tamil'
  | 'kannada'
  | 'malayalam'
  | 'bengali'
  | 'assamese'
  | 'gujarati'
  | 'odia'
  | 'gurmukhi'
  | 'arabic'
  | 'cyrillic'
  | 'japanese'
  | 'cjk'
  | 'other';

export interface LyricsSet {
  language: string;
  script: LyricsScriptKind;
  lines: string[];
  source?: 'curated' | 'ai_transliterated' | 'derived';
  sourceHash?: string;
}

export interface GlossaryEntry {
  term: string;
  description: string;
}

export interface RagaInfo {
  name: string;
  arohanam?: string;
  avarohanam?: string;
  westernInC?: string;
}

export type MissingFieldKey =
  | 'lyrics'
  | 'meaning'
  | 'gentsPitch'
  | 'ladiesPitch'
  | 'raga'
  | 'beat'
  | 'tempo'
  | 'notation'
  | 'alternateScripts';

export interface MatchCandidate {
  targetBhajanId: string;
  targetTitle: string;
  score: number;
  reason: string;
}

export type MatchStatus = 'verified' | 'needs_verification' | 'unmatched';

export type TrackType = 'bhajan' | 'instrumental' | 'karaoke' | 'special';

export interface RelatedLanguageVersion {
  bhajanId: string;
  title: string;
  language: string;
}

export type BhajanMoodTag =
  | 'peaceful'
  | 'soul-stirring'
  | 'devotional'
  | 'joyful'
  | 'energetic'
  | 'meditative'
  | 'majestic'
  | 'auspicious';

export type BhajanTimeOfDay =
  | 'dawn'
  | 'morning'
  | 'afternoon'
  | 'evening'
  | 'night'
  | 'anytime';

export type BhajanDifficultyLevel = 'Beginner' | 'Intermediate' | 'Advanced';

export interface LyricSyncLine {
  lineIdx: number;
  startSec: number;
  endSec: number;
  /** True when this span is a return to the refrain (e.g. Line 0 after a `[ First Line ... ]` cue). */
  isRefrainReturn?: boolean;
}

export interface LyricSyncTimeline {
  version: number;
  schema?: string;
  bhajanId: string;
  recordingId?: string;
  recordingKey?: string;
  lyricsHash?: string;
  lineCount?: number;
  alignerVersion?: number;
  model?: string;
  confidence?: number;
  durationSec: number;
  lines: LyricSyncLine[];
}

export interface LyricSyncManifestEntry {
  h: string;
  d: number;
}

export interface LyricSyncManifest {
  version: number;
  updatedAt: string;
  entries: Record<string, Record<string, LyricSyncManifestEntry>>;
}

export interface AcousticProfile {
  pitchRangeSemitones?: number;
  pitchAgility?: number;
  tempoEarlyBpm?: number;
  tempoLateBpm?: number;
  hasSpeedShift?: boolean;
  acousticDifficulty?: number;
}

export interface Bhajan {
  id: string;
  slug: string;
  title: string;
  deity?: string | null;
  language?: string | null;
  raga?: RagaInfo | null;
  beat?: string | null;
  tala?: string | null;
  tempo?: string | null;
  level?: string | null;
  gentsPitch?: PitchInfo | null;
  ladiesPitch?: PitchInfo | null;
  gentsPitchRaw?: string | null;
  ladiesPitchRaw?: string | null;
  firstLineNotes?: {
    sargam?: string;
    westernInC?: string;
  } | null;
  notesRange?: string | null;
  meaning?: string | null;
  lyricsSets: LyricsSet[];
  glossary: GlossaryEntry[];
  recordings: RecordingSource[];
  addedRecordings?: RecordingSource[];
  defaultRecordingId?: string | null;
  sheetMusicUrl?: string | null;
  sourceUrl?: string | null;
  metadataSource: BhajanMetadataSource;
  trackType?: TrackType;
  isEstimated?: boolean;
  lyricsMissing?: boolean;
  matchStatus?: MatchStatus;
  matchCandidates?: MatchCandidate[];
  missingFields?: MissingFieldKey[];
  slugAliases?: string[];
  relatedLanguageVersions?: RelatedLanguageVersion[];
  bhajamiOverride?: boolean;
  bhajamiNewBhajan?: boolean;
  practiceAudioUrl?: string | null;
  practiceAudioR2Key?: string | null;
  practiceAudioSource?: string | null;
  practiceAudioRecordingId?: string | null;
  hasLyricSync?: boolean;
  lyricSyncUrl?: string | null;
  moodTags?: BhajanMoodTag[];
  timeOfDay?: BhajanTimeOfDay | null;
  difficultyLevel?: BhajanDifficultyLevel | null;
  difficultyScore?: number | null;
  acousticProfile?: AcousticProfile | null;
  createdAt?: string;
  updatedAt?: string;
}

export type CanonicalTempoValue =
  | 'Slow'
  | 'Medium Slow'
  | 'Medium'
  | 'Medium Fast'
  | 'Fast'
  | 'Very Fast';

export const CANONICAL_TEMPO_OPTIONS: ReadonlyArray<{
  value: CanonicalTempoValue;
  shortCode: 'S' | 'MS' | 'M' | 'MF' | 'F' | 'VF';
  label: string;
}> = [
  { value: 'Slow', shortCode: 'S', label: 'Slow' },
  { value: 'Medium Slow', shortCode: 'MS', label: 'Medium Slow' },
  { value: 'Medium', shortCode: 'M', label: 'Medium' },
  { value: 'Medium Fast', shortCode: 'MF', label: 'Medium Fast' },
  { value: 'Fast', shortCode: 'F', label: 'Fast' },
  { value: 'Very Fast', shortCode: 'VF', label: 'Very Fast' },
];

export interface CatalogStats {
  totalBhajans: number;
  verifiedSaiRhythmsCount: number;
  totalLocalRecordings: number;
  bhajanDownloaderCount: number;
  raviMp3Count: number;
  youtubeVideosCount?: number;
  missingLyricsCount?: number;
  needsVerificationCount?: number;
  missingTempoCount?: number;
}

export interface CatalogPayload {
  generatedAt: string;
  stats: CatalogStats;
  bhajans: Bhajan[];
}

export interface BhajanIndexEntry {
  id: string;
  slug: string;
  title: string;
  deity?: string;
  language?: string;
  ragaName?: string;
  beat?: string;
  tempo?: string;
  gentsPitchRaw?: string;
  ladiesPitchRaw?: string;
  /** Up to 800 chars of normalized title + deity + raga + deduplicated lyric lines */
  searchText: string;
  phoneticTokens: string[];
  /** Tier-A1 universal Roman lyric lines for instant local-first rendering without detail fetch. */
  romanLines?: string[];
  lyricsMissing: boolean;
  matchStatus: MatchStatus;
  missingFields: MissingFieldKey[];
  recordingCount: number;
  hasDirectAudio?: boolean;
  hasPracticeAudio?: boolean;
  hasLyricSync?: boolean;
  moodTags?: BhajanMoodTag[];
  timeOfDay?: BhajanTimeOfDay;
  difficultyLevel?: BhajanDifficultyLevel;
  difficultyScore?: number;
  metadataSource: BhajanMetadataSource;
  trackType?: TrackType;
  slugAliases?: string[];
  updatedAt?: string;
}

export interface CatalogIndexPayload {
  generatedAt: string;
  version: number;
  stats: CatalogStats;
  entries: BhajanIndexEntry[];
}

export interface CatalogMetaDoc {
  version: number;
  totalBhajans: number;
  indexHash: string;
  shardIds: string[];
  /** Optional Tier-A2 Devanagari pack shard IDs (id -> devanagari lines). */
  devaShardIds?: string[];
  stats: CatalogStats;
  updatedAt: string;
  lastAdminChangeAt?: string | null;
  pendingBhajanIds?: string[];
  /** Recently mutated bhajan IDs for surgical client IndexedDB eviction. */
  changedBhajanIds?: string[];
}

export interface CatalogMetaPayload {
  version: number;
  totalBhajans: number;
  indexHash: string;
  stats: CatalogStats;
  changedBhajanIds: string[];
  updatedAt: string;
  hasDevaPack: boolean;
  sketchRevision?: string;
}

export interface DevanagariPackPayload {
  version: number;
  generatedAt: string;
  /** Compact map: bhajanId -> authentic Devanagari lyric lines */
  entries: Record<string, string[]>;
}

export interface CatalogIndexShardDoc {
  shardId: string;
  version: number;
  count: number;
  entries: BhajanIndexEntry[];
}

export interface EntityAliasDoc {
  id: string;
  variantTitle: string;
  canonicalPhrase: string;
  targetBhajanId: string;
  source: 'admin_merge' | 'sairhythms_var' | 'seed';
  createdAt: string;
  approvedBy?: string | null;
}

export interface DoNotMergePairDoc {
  id: string;
  entityA: string;
  entityB: string;
  createdBy: string;
  createdAt: string;
  note?: string | null;
}

export interface YouTubeChapterSegment {
  title: string;
  startSec: number;
  endSec: number;
}

export interface YouTubeVideoProvenanceDoc {
  videoId: string;
  channelId: string;
  playlistId?: string | null;
  rawTitle: string;
  rawDescription: string;
  cleanedTitle: string;
  durationSec: number;
  publishedAt: string;
  classification: 'single' | 'volume' | 'ambiguous_long';
  embeddable: boolean;
  chapters?: YouTubeChapterSegment[] | null;
  linkedBhajanIds: string[];
  excluded?: boolean | null;
  exclusionReason?: string | null;
  lastVerifiedAt: string;
  ingestedAt: string;
}

export interface SyncStateDoc {
  source: 'sairhythms' | 'youtube_mandir_live' | 'youtube_sss_bhajans';
  lastRunAt: string;
  lastPublishedAt?: string | null;
  watermarkToken?: string | null;
  itemsIndexedCount: number;
  livenessCursorIdx?: number | null;
}

export interface IngestionRunDoc {
  runId: string;
  source: string;
  startedAt: string;
  finishedAt: string;
  status: 'success' | 'partial' | 'failed';
  itemsScanned: number;
  matchedAuto: number;
  queuedDoubt: number;
  createdNew: number;
  skippedDuplicate: number;
  parseErrors: number;
  youtubeQuotaUnitsUsed: number;
  firestoreWrites: number;
  errorMessage?: string | null;
}

export type SubmissionType =
  | 'lyric_correction'
  | 'alternate_lyrics'
  | 'new_bhajan'
  | 'metadata_addition';

export type ModerationStatus =
  | 'pending'
  | 'info_requested'
  | 'approved'
  | 'rejected';

export interface AudioSubmissionInfo {
  url: string;
  label: string;
  mimeType?: string;
  durationSec?: number;
  sourceKind?: 'uploaded_file' | 'external_url';
}

export interface ProposedMetadataPatch {
  title?: string;
  language?: string;
  meaning?: string;
  deity?: string;
  beat?: string;
  tala?: string;
  tempo?: string | number;
  gentsPitchRaw?: string;
  ladiesPitchRaw?: string;
  pitch?: string;
  raga?: string;
  ragaName?: string;
  arohanam?: string;
  avarohanam?: string;
  firstLineSargam?: string;
  firstLineWestern?: string;
  notesRange?: string;
  sheetMusicUrl?: string;
  category?: string;
  notes?: string;
}

export interface LyricCorrection {
  id: string;
  bhajanId: string;
  bhajanTitle: string;
  submissionType: SubmissionType;
  script: string;
  alternateScriptKind?: string;
  originalLyrics: string[];
  proposedLyrics: string[];
  proposedMetadata?: ProposedMetadataPatch;
  audioSubmission?: AudioSubmissionInfo | null;
  reasonOrSource: string;
  submitterName: string;
  submitterEmail: string;
  submitterUid?: string | null;
  status: ModerationStatus;
  createdAt: string;
  reviewedAt?: string | null;
  reviewedBy?: string | null;
  reviewNote?: string | null;
  infoRequestedAt?: string | null;
  infoRequestNote?: string | null;
  contributorReply?: string | null;
  contributorRepliedAt?: string | null;
  emailNotification?: {
    to: string;
    transport: string;
    sentAt: string;
    subject: string;
  };
}

export interface BhajanRevision {
  id: string;
  bhajanId: string;
  correctionId: string;
  previousLyrics: string[];
  newLyrics: string[];
  script: string;
  contributorName: string;
  approvedBy: string;
  approvedAt: string;
}

export interface OutboxEmailRecord {
  id: string;
  correctionId: string;
  to: string;
  subject: string;
  textBody: string;
  htmlBody: string;
  transport: string;
  createdAt: string;
}

export interface DuplicateClearanceLogEntry {
  id: string;
  decision: 'merged' | 'kept_distinct';
  sourceBhajanId: string;
  sourceTitle: string;
  targetBhajanId: string;
  targetTitle: string;
  candidateScore?: number | null;
  candidateReason?: string | null;
  defaultRecordingId?: string | null;
  combinedRecordingCount?: number | null;
  adminNote?: string | null;
  reviewerEmail: string;
  decidedAt: string;
  storageSource?: 'local_jsonl' | 'firestore_do_not_merge' | 'firestore_entity_alias';
}
