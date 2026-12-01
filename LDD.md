# bhaJami (Saibhajanverse) — Low-Level Design Document (LDD)

> **Project**: `bhajami` (Firebase project: `saibhajanverse`, Package scope: `@bhajami/*`)
> **Architecture**: npm workspaces monorepo (`packages/shared`, `apps/web`, `apps/mobile`) + Python catalog pipeline (`tools/catalog-pipeline`) backed by Cloud Firestore and automated via GitHub Actions.

---

## 1. System Overview & High-Level Architecture

bhaJami is a cross-platform devotional music catalog, search, continuous streaming, and community curation platform for Sai Bhajans. It supports Web (Next.js 15 / React 19 PWA) and Mobile (Expo 52 / React Native 0.76 for iOS, Android, and Expo Web) sharing a single deterministic search, phonetic transliteration, raga-equivalence, pitch, and recommendation core (`@bhajami/shared`).

```mermaid
flowchart LR
  subgraph Sources["External & Community Sources"]
    SR["Sai Rhythms Web\n(sairhythms.sathyasai.org)"]
    SSSMC["SSS Media Centre\n(sssmediacentre.org MP3s)"]
    YT["YouTube API & Channels\n(SSS Bhajans, Prasanthi Mandir Live)"]
    COMM["Community Submissions\n(Lyrics, Metadata, Audio)"]
  end

  subgraph Pipeline["Python Catalog Pipeline (GitHub Actions)"]
    CRAWL["crawl_sairhythms.py\nsync_sssmediacentre.py\nsync_youtube.py"]
    DEDUP["check_duplicates.py\nauto_resolve_duplicates.py\nclassify_special_tracks.py"]
    IDX["index_builder.py"]
    CRAWL --> DEDUP --> IDX
  end

  subgraph Firebase["Cloud Firestore & Auth (saibhajanverse)"]
    FS_BH["bhajans/{id}\n+ revisions/{revId}"]
    FS_META["catalogMeta/latest\n+ catalogIndexShards/{shardId}"]
    FS_CUR["lyricCorrections\ndoNotMergePairs / entityAliases\ningestionRuns / syncState"]
    FS_USER["users/{uid}\n+ setlists/{id}"]
  end

  subgraph Clients["Client Apps & API"]
    SHARED["@bhajami/shared\nsearch, phonetics, indic-translit\nrecommendations, pitch, types"]
    WEB["apps/web\nNext.js 15 App Router\nPWA + /admin/corrections"]
    MOB["apps/mobile\nExpo 52 / React Native"]
  end

  Sources --> CRAWL
  IDX --> FS_META
  CRAWL --> FS_BH
  DEDUP --> FS_CUR
  COMM --> WEB --> FS_CUR
  FS_META --> WEB
  FS_META --> MOB
  FS_BH --> WEB
  FS_BH --> MOB
  SHARED --> WEB
  SHARED --> MOB
```

### Key Architectural Principles
1. **Sharded Public Read Path**: Full `bhajans/{id}` documents (with multi-script lyrics, glossary, and recording arrays) are never bulk-downloaded on startup. Both Web and Mobile download `catalogMeta/latest` and `catalogIndexShards/{shardId}` (each strictly `<= 345 KB` so Firestore transfers stay under 350 KB/doc), yielding full 3,610+ bhajan instant client-side search, filtering, and playlist construction with sub-60ms indexing.
2. **Audio-First, YouTube-TOS-Compliant Playback**: Streaming defaults to direct MP3 audio first when available, with a sticky `Audio` / `Video` preference toggle and embedded YouTube playback honoring a minimum visible player surface (`320x180 px` on desktop/mobile inline, `200x200 px` in minimized dock with no transparent overlays masking controls).
3. **Single-Source Cross-Language Phonetics**: Title/lyrics proximity (`phonetics.ts` & `phonetics.py`) and 9-script Unicode transliteration (`indic-translit.ts`) read from one JSON spec (`packages/shared/data/indic-phonetics.json`), guarded by TS/Python golden parity CI tests.
4. **Triple Persistence Mode for Server Routes**:
   - **Cloud Admin SDK**: Uses `FIREBASE_SERVICE_ACCOUNT_JSON` / `GOOGLE_APPLICATION_CREDENTIALS` when present (production App Hosting & CI).
   - **Cloud REST + Admin Bearer ID Token**: Uses `NEXT_PUBLIC_FIREBASE_*` + Firestore REST API with Firebase ID token forwarding when no service-account key exists on disk (local dev against live Firestore).
   - **Local JSON Fallback**: Uses `BHAJAMI_DATA_DIR` / `packages/shared/data/catalog.json` when `DISABLE_CLOUD_FIRESTORE_SYNC=1` or cloud env keys are absent (hermetic integration tests).

---

## 2. Repository Structure

| Path | Role |
| :--- | :--- |
| `packages/shared/` | Shared TypeScript types, Indic phonetics & transliteration, inverted search engine, raga/tempo/beat facet parser, recommendations, chromatic pitch mapping, line diffing, missing-field evaluator |
| `apps/web/` | Next.js 15 App Router web app, REST API routes, IndexedDB cache, email transport, Admin Curation & Moderation UI |
| `apps/mobile/` | Expo 52 / React Native app (iOS, Android, Expo Web), direct Firestore REST shard loader, AsyncStorage cache, serialized audio controller, responsive mini-dock |
| `tools/catalog-pipeline/` | Python ingestion crawlers, track classifier, phonetic duplicate checker & heuristic auto-resolver, sharded Firestore index publisher, unit test suite |
| `firestore.rules` | Compacted (<1,000 expression limit) Firestore security & schema validation rules |
| `firestore.indexes.json` | Composite Firestore query indexes |
| `.github/workflows/daily-catalog-sync.yml` | Twice-daily scheduled crawl, deduplication, auto-resolution, and shard index publish |
| `apphosting.yaml` | Firebase App Hosting runtime & secret configuration (`saibhajanverse`) |
| `firebase.json` | Firebase project configuration (`apphosting` backend `bhajami-web`, auth providers, rules/indexes) |

---

## 3. Data Model & Firestore Schema

### 3.1 Firestore Collections

| Collection / Document | Read Access | Write Access | Purpose & Key Fields |
| :--- | :--- | :--- | :--- |
| `bhajans/{bhajanId}` | Public | Admin (`isValidBhajan`) | Canonical bhajan record: identity, metadata (`deity`, `language`, `raga`, `beat`, `tala`, `tempo`, `gentsPitch`, `ladiesPitch`, `firstLineNotes`, `meaning`, `glossary`), `lyricsSets[]`, `recordings[]`, `defaultRecordingId`, `trackType`, `matchStatus`, `matchCandidates[]`, `missingFields[]`, `slugAliases[]`, `relatedLanguageVersions[]`, `bhajamiOverride`, `updatedAt`. |
| `bhajans/{id}/revisions/{revId}` | Public | Admin create-only | Immutable audit snapshots (`previousLyrics`, `newLyrics`, `script`, `contributorName`, `approvedBy`, `approvedAt`). |
| `catalogMeta/latest` | Public | Admin | Manifest: `version`, `totalBhajans`, `indexHash`, `shardIds[]`, `stats`, `updatedAt`, `lastAdminChangeAt`, `pendingBhajanIds[]`. |
| `catalogIndexShards/{shardId}` | Public | Admin | Packed slim `BhajanIndexEntry[]` chunks (`shardId`, `version`, `count`, `entries[]`), each `<= 345,000` bytes. |
| `entityAliases/{aliasKey}` | Admin | Admin | Approved merge title/slug mappings (`canonicalPhrase`, `variantTitle`, `targetBhajanId`, `source`, `createdAt`). |
| `doNotMergePairs/{pairHash}` | Admin | Admin | Symmetric unordered `entityA__entityB` pair blocks (`entityA`, `entityB`, `note`, `reason`, `createdBy`, `createdAt`) preventing repeat duplicate proposals and driving cross-language linking. |
| `youtubeVideos/{videoId}` | Admin | Admin | Provenance & ingestion state (`channelId`, `rawTitle`, `cleanedTitle`, `durationSec`, `classification`, `embeddable`, `excluded`, `exclusionReason`, `linkedBhajanIds[]`). |
| `syncState/{source}` | Admin | Admin | Incremental crawler checkpoints (`sairhythms`, `youtube_sss_bhajans`, `youtube_prasanthi_mandir_live`, `sssmediacentre_bhajan_a_day`, etc.). |
| `ingestionRuns/{runId}` | Admin | Admin create-only | Telemetry log per crawler/resolver run (`runId`, `source`, `startedAt`, `finishedAt`, `itemsProcessed`, `newBhajans`, `flaggedForReview`, etc.). |
| `lyricCorrections/{id}` | Admin or submitter | Auth non-anon create; Admin review / Submitter reply | Community submissions (`lyric_correction`, `alternate_lyrics`, `new_bhajan`, `metadata_addition`), status lifecycle (`pending`, `info_requested`, `approved`, `rejected`), proposed lyrics/metadata/audio. |
| `users/{uid}` | Owner | Owner | User profile & synced favorites (`uid`, `favorites[] <= 500`, `email`, `displayName`, `createdAt`, `updatedAt`). `createdAt` is immutable on update. |
| `users/{uid}/setlists/{id}` | Owner | Owner | Personal custom bhajan playlists (`title`, `bhajanIds[] <= 200`). |
| `mail/{mailId}` | Denied | Denied | Reserved mail collection locked in Firestore rules. |

### 3.2 Composite Indexes (`firestore.indexes.json`)
- `lyricCorrections`: `(status ASC, createdAt DESC)`
- `bhajans`: `(deity ASC, title ASC)`, `(matchStatus ASC, updatedAt DESC)`, `(lyricsMissing ASC, updatedAt DESC)`
- `ingestionRuns`: `(source ASC, startedAt DESC)`

### 3.3 Core Shared Types (`packages/shared/src/types.ts`)
- **`TrackType`**: `'bhajan' | 'instrumental' | 'karaoke' | 'special'`.
- **`CanonicalTempoValue`**: `'Slow' | 'Medium Slow' | 'Medium' | 'Medium Fast' | 'Fast' | 'Very Fast'`, paired with `CANONICAL_TEMPO_OPTIONS` short codes (`S`, `MS`, `M`, `MF`, `F`, `VF`).
- **`MissingFieldKey`**: `'lyrics' | 'meaning' | 'gentsPitch' | 'ladiesPitch' | 'raga' | 'beat' | 'tempo' | 'notation' | 'alternateScripts'`.
- **`BhajanIndexEntry`** (stored inside `catalogIndexShards`):
  ```ts
  id, slug, title, deity?, language?, ragaName?, beat?, tempo?,
  gentsPitchRaw?, ladiesPitchRaw?, searchText (<= 240 chars), phoneticTokens[],
  lyricsMissing, matchStatus, missingFields[], recordingCount, hasDirectAudio?,
  metadataSource, trackType?, slugAliases?, updatedAt?
  ```
- **`CatalogStats`**: `totalBhajans`, `verifiedSaiRhythmsCount`, `totalLocalRecordings`, `bhajanDownloaderCount`, `raviMp3Count`, `youtubeVideosCount?`, `missingLyricsCount?`, `needsVerificationCount?`, `missingTempoCount?`.
- **`RelatedLanguageVersion`**: `{ bhajanId, title, language }`.

---

## 4. Security Architecture (`firestore.rules` & Server Auth)

- **Admin Gate**: `ADMIN_EMAIL` defaults to `pschax@gmail.com`. `isAdmin()` in Firestore rules checks verified admin email or custom `admin == true` claim. Server routes verify Firebase Bearer ID tokens via `verifyAdminBearerToken()` (`apps/web/src/lib/firebase-admin.ts`), supporting both Firebase Admin SDK verification and Google Identity Toolkit JWT validation fallback when no service account key is present on disk.
- **Rules Size Constraint**: `firestore.rules` uses compact helpers under the Cloud Firestore 1,000-expression AST budget. All edits to `firestore.rules` are authored via the `firestore-rules-author` specialist subagent.
- **Client User Writes**: Signed-in non-anonymous users can submit `lyricCorrections` (with `submitterUid == request.auth.uid` enforced by rule) and respond to admin `info_requested` questions. `users/{uid}` writes preserve `createdAt` immutably and enforce capped arrays (`favorites.size() <= 500`, `setlists.bhajanIds.size() <= 200`).

---

## 5. Shared Core Algorithms (`packages/shared`)

### 5.1 Indic Phonetics & Duplicate Scoring (`indic-phonetics.json`, `phonetics.ts`, `phonetics.py`)
Both TypeScript and Python compile identical normalization & similarity functions from `packages/shared/data/indic-phonetics.json`:
1. **Sanitizer**: Strips leading track numbers, channel pipe suffixes (`| Sri Sathya Sai Bhajans`, `| Prasanthi Mandir Live`, `| SSSMC`, `| Radio Sai`, `| Bhajan Lyrics`), `#hashtags`, bracketed/trailing recording tags (`Unplugged`, `Baba Sings`, `Swami Sings`, `Centenary Special`, `With Lyrics`, `HD`, `4K`, `Karaoke`, `Instrumental`), and `(4)` / `(2x)` repetition markers.
2. **`indicPhoneticSkeleton(word)` Normalization Pipeline**:
   - Diacritic & macrons folding (`ā->a`, `ī->i`, `ū->u`, `ṛ->ri`, `ṣ/ś/ç->sh`, etc.).
   - Diphthong & cadence folding: `ow`/`ou` -> `au`, `ayee`/`ayi` -> `ai`, terminal `ey` -> `e` (`bhajorey`/`bhajo rey` -> `bhajore`, `harey` -> `hare`).
   - Vowel length & consonant normalization: `aa+->a`, `ee+/ii+->i`, `oo+/uu+->u`, `w->v`, `x->ksh`, `z->j`, consonant + `ru`/`ri` (`krishna`/`krushna` -> `krsn`), aspiration folding (`bh/dh/th/kh/gh/ph/chh/jh`), sibilant/palatal folding (`sh->s`, `ch->c`), doubled consonant collapse (`vittala` -> `vital`), and trailing schwa removal after consonants for words `> 3` chars (while preserving nasal/stem endings for words in `nasalStemExceptions`).
   - **Human-verified `learnedWordEquivalences` (17 mappings)**: `aum->om`, `prabo->prabu`, `sindo->sindu`, `johrastr->joroastr`, `hain->hai`, `jay->jai`, `esvar->isvar`, `baraso->barso`, `maulah->maul`, `kisore->kisor`, `apat->apad`, `hrday->hriday`, `candasekar->candrasekar`, `meri->mere`, `mey->mei`, `may->mei`, `mein->mei`.
   - **Negative Guards**: `negativePairs` (`sankar <-> sundar`, `hare <-> hari`) block false phonetic matches.
3. **Word/Phrase Scoring**: Exact skeleton `1.0`, vowel-length diff `0.92`, schwa diff `0.95`, custom edit costs (`e<->a: 0.30`, `v<->b: 0.35`, `sh<->s / bh<->b / dh<->d: 0.20–0.25`), adjacent compound gluing (`sai + ram == sairam`), `idfWeights` (`0.25` for devotional stopwords `om`, `sai`, `sri`, `jaya`, `hey`, `baba`, `deva`, `namah`, `namo`), and `lyricsSimilarity` blending `0.60 * lineJaccard + 0.40 * char4gramJaccard`.

### 5.2 Nine-Script Unicode Transliterator (`indic-translit.ts`)
- Zero-dependency ISCII-aligned transliterator (`containsIndicScript` & `transliterateIndicScriptToRoman`) supporting Unicode blocks `U+0900–U+0D7F`: Devanagari, Bengali, Gurmukhi, Gujarati, Odia, Tamil, Telugu, Kannada, and Malayalam.
- Normalizes script-specific offset consonants, vowel matras, anusvara, visarga, halant/virama (`\u094D`), and sacred `ॐ` (`"om"`), feeding directly into `searchBhajanIndexEntries`.

### 5.3 Unified Catalog Search Engine (`search.ts`)
`createBhajanSearchIndex(entries)` builds and WeakMap-caches a `PreparedCatalogSearchIndex` in `~55 ms` for `~3,610` entries:
- **Inverted Maps**: `titleTokenDocs`, `titleBigramDocs`, `aliasTokenDocs`, `aliasBigramDocs`, `deityTokenDocs` (plus bidirectional `hanuman <-> anjaney`), `ragaTokenDocs`, `ragaKeyToDocs`, `langTokenDocs`, `beatKeyToDocs` (`8_beat`, `6_beat`, `7_beat`, `10_beat`, `<N>_beat`), `beatTokenDocs`, `tempoKeyToDocs` (`slow`, `medium_slow`, `medium`, `medium_fast`, `fast`, `very_fast`), `tempoTokenDocs`, and `lyricsTokenDocs`/`lyricsBigramDocs`.
- **Bidirectional Raga Equivalence Graph (`ragaEquivalents`)**:
  - `extractRagaFamilyKeys()` strips leading `~`, `Major (...)`, `Minor (...)`, and `Major and Minor (...)` wrappers and normalizes slash-separated components.
  - Whenever an entry lists a non-`Misra` paired raga (`rKeys.length === 2`), `createBhajanSearchIndex` registers a 1-hop undirected equivalence edge `rkA <-> rkB` (e.g., `mohanam <-> bup`, `sankarabaranam <-> bilaval`, `kalyani <-> yaman`). Queries for `"devi bhoop"`, `"devi mohanam"`, `"devi and mohanam"`, `"devi mohanam/bhoop"`, or `"raga bhoop"` expand 1-hop equivalently. `Misra ...` entries remain isolated so `Misra Kafi / Tilang` never conflates standalone `Kafi` and `Tilang`.
- **Natural Boolean Facet & Intent Parser**:
  - Parses 2-level **AND-of-ORs** expressions (`groups: FacetAtom[][]`) using `and`, `in`, `with` (conjunction) and `or` (disjunction), with prefix/suffix facet lifting (`"slow or medium devi"` → `(Slow OR Medium) AND Devi`; `"devi slow or medium"` → `Devi AND (Slow OR Medium)`), slash-separated raga handling (`"devi mohanam/bhoop"`), and beat/tala/tempo phrase extraction.
  - Supports trigger-less multi-facet queries (`"devi bhoop"`, `"devi mohanam"`, `"slow devi"`) only when `>= 2` distinct facet kinds exist (requiring at least one of `raga`, `beat`, `tempo`, or `lang`) and no catalog bhajan title collides with the query prefix, protecting normal devotional titles (`"Sai Ram"`, `"Gauri Ganesh"`, `"Adi Narayana"`, `"In Times Like This"`).
  - Dedicated field intent prefixes (`raga:`, `deity:`, `lang:`, `beat:`, `tempo:` / `speed:` / `cadence:` / `pace:`) route directly to family-key lookup.
- **Canonical Tempo Normalization (`normalizeCanonicalTempo`)**:
  - Maps aliases and legacy Sai Rhythms labels (`S` / `1st speed` / `Vilambit` -> `Slow`; `MS` / `Medium, Slow` -> `Medium Slow`; `M` / `2nd speed` -> `Medium`; `MF` -> `Medium Fast`; `F` / `Drut` -> `Fast`; `VF` / `Third Speed` / `3rd speed` / `Ati Drut` -> `Very Fast`).
- **Scoring, Fuzzy Fallback, Same-Raga Suppression & Playlists**:
  - Multi-tier exact scoring (`title: 750 > alias: 480 > deity: 420 > raga/beat/tempo/lang: 400 > lyrics: 300`), sequence bonuses (exact title `+500`, prefix `+320`, ordered token sequence), quality boosts (`recordingCount > 0`, direct audio, Sai Rhythms verified), and bitmask-prefiltered bounded Damerau-Levenshtein fuzzy fallback when strict AND matches `< 3`.
  - **Strict Same-Raga Gating**: `buildSameRagaSuggestions()` only runs when `intent === null`, `facetQuery === null`, and at least one top-5 hit matched `title`, `alias`, or `lyrics`. Generic browse/boolean/tempo/beat/raga searches return `ragaProximityResults: []`.
  - **Close-Enough Fallback**: Returns partial facet or multi-word overlap matches when `totalMatches === 0`, suppressing noisy generic stopword dumps.
  - **Full Playlist Payloads**: Returns `allMatchedEntries` and `allRagaProximityEntries` alongside capped display slices so one-click temporary playlists include 100% of matching items.

### 5.4 Recommendations, Stream Queues, Recording Priority & Pitch (`recommendations.ts`, `pitch.ts`, `missing-fields.ts`)
- **Vocal Stream Isolation**: `isSpecialOrInstrumentalTrack()` excludes `instrumental`, `karaoke`, and `special` episodes/tracks from `discovery`, `for_you`, and `liked_only` Random Stream queues as well as `missing_lyrics` and `missing_tempo` admin queues. `isKaraokeOrInstrumentalRecording()` deprioritizes karaoke recordings behind vocal recordings.
- **Deity Aliasing**: `"Anjaneya"` is normalized to `"Hanuman"` across filters and search indexing.
- **5-Tier Default Recording Priority** (`pickStreamRecording`):
  1. `sssmediacentre_bhajan_a_day` (non-karaoke direct MP3)
  2. `youtube_sss_bhajans` (embeddable vocal video)
  3. `youtube_prasanthi_mandir_live` (embeddable vocal video)
  4. Direct vocal audio (`sairhythms_ref` / community MP3)
  5. Embeddable YouTube video (`sairhythms_ref` / other)
  - Respects explicit `preferredRecordingId` (user) or `defaultRecordingId` / `isDefault` (admin merge selection).
- **Chromatic Pitch Mapping (`pitch.ts`)**: Bidirectional parser across Pancham (`1 Pancham`–`7 Pancham`, half-steps `.5`), Western notes (`C`–`B`), and tanpura root frequencies (`130.81 Hz`–`246.94 Hz`).

---

## 6. Web Application (`apps/web`)

### 6.1 Pages & Core Components
- **`/` (`JamStudioClient.tsx`, `StreamRadioView.tsx`)**:
  - **Home View**: Quick search across Roman & 9 Indic scripts (with main matched results box + **"Play as Playlist (N)"** + optional Same-Raga suggestions box with **"Play as Playlist (N)"** + Close-Enough fallback), Random Stream / ✨ For You / ♥ Liked Playlist launchers, deity filter chips, and curated discovery shelves.
  - **Stream View (`StreamRadioView.tsx`)**: Continuous radio player with `Discovery`, `For You`, `Liked`, or active **Temporary Playlist** mode (`"Playing <N> tracks from Search/Raga"`). Supports **Audio vs Video** mode toggle, **Autoplay Next**, pitch reference display, full scrollable lyrics + script switcher + pitch transpose indicator, **Cross-Language Edition Notice** (`"Note: The <Language> version of this bhajan is here."`) navigating in-app to linked translations, and **`YouTubeSegmentPlayer.tsx`** with timestamped chapter start/end (`startSec`, `endSec`) and non-embeddable external link fallback.
  - **Minimized Persistent Player Dock**: Stays active when navigating between Stream, Home, and Liked views; keeps YouTube's `200x200 px` player cleanly visible when Video mode is minimized.
  - **Account & Community Workflows**: `AuthDialog.tsx` (Firebase Google/Email sign-in + guest fallback), `user-library.ts` (favorites synced to `users/{uid}`), `SuggestCorrectionDialog.tsx` (4 contribution types + MP3/audio upload up to 25 MB), `ThemeToggle.tsx` (Light/Dark CSS variables), `index-cache.ts` (IndexedDB storage of catalog shards, automatically clearing stale `bhajans` object store whenever `catalogMeta.version` increments).
- **`/admin/corrections` (`AdminModerationClient.tsx`)**:
  - Gated in Cloud mode to verified `ADMIN_EMAIL` (`pschax@gmail.com`).
  - **Community Moderation Tabs**: `Waiting for Approval`, `Info Requested` (two-way contributor Q&A loop), `Approved`, `Rejected`, `Email Outbox`.
  - **Daily Curation Workbench** (auto-selected when community pending is `0` and `Doubt > 0` or `Speed > 0`):
    - **`Needs Verification (Doubt)`**: Side-by-side comparison of candidate duplicates (`fetchedTargetIdsRef` deduplicated fetch, `YouTubeSegmentPlayer` audio verification, recording default radio selector, `Keep Distinct` with 1,000-char reason note + quick reason buttons, `Approve Merge & Save Alias`, `Exclude Non-Bhajan`).
    - **`Missing Lyrics`**: Curate multi-script lyrics sets and full metadata (Deity, Raga, Arohanam/Avarohanam, Gents/Ladies Pitch, Beat, Tempo, Sargam/Western notation, Meaning) with revision snapshots.
    - **`Tempo / Cadence`**: Shard-backed queue of vocal bhajans missing canonical cadence, live search across title/deity/raga, pagination (`50`/page), on-demand **`▶ Listen`** recording loader, 6 quick buttons (**`S`**, **`MS`**, **`M`**, **`MF`**, **`F`**, **`VF`**), **"Default Remaining (N) to Medium"** with confirmation + chunked progress bar (`50`/batch) + auto shard flush, and **"Sync Search Index Now"**.
    - **`Ambiguous >6.5m`**: Long multi-bhajan compilation YouTube recordings flagged for splitting or exclusion.
    - **`Duplicate Clearance Log`**: Combined audit history from `doNotMergePairs`, `entityAliases`, and local JSONL with `.jsonl` download.
  - **Pipeline Health Tab**: Recent `ingestionRuns` job metrics and error summaries.

### 6.2 Incremental Index Sync (`catalog-index-sync.ts`)
- Admin mutations (`approve_merge`, `keep_distinct`, `publish_curated`, `exclude_non_bhajan`, `set_tempo`, `default_unmarked_tempo_medium`, correction approval) call `recordAdminCatalogMutation()`.
- **30-Minute Cooldown + Dirty Queue**: Mutations within 30 minutes of the last rebuild append `bhajanId` (or `del:<id>`) to `catalogMeta/latest.pendingBhajanIds`.
- **Auto-Flush**: `applyIncrementalShardMutations()` patches only touched `<= 345 KB` shards (overflowing cleanly into new shards if needed), recomputes `missingLyricsCount`, `missingTempoCount`, `needsVerificationCount`, `indexHash`, and bumps `catalogMeta/latest.version` automatically whenever:
  1. `>= 30 min` have elapsed (`flushPendingCatalogIndexIfQuiet()` triggered on read traffic),
  2. `mergedPending.length >= 150`, or
  3. `forceFlush: true` is invoked (e.g. end of bulk tempo default or **`Sync Search Index Now`**).

### 6.3 Next.js API Route Contracts

| Route | Methods | Auth | Responsibility |
| :--- | :--- | :--- | :--- |
| `/api/bhajans` | `GET` | Public | Triggers quiet pending index flush; returns sharded `CatalogIndexPayload` with weak `ETag` (`304 Not Modified` on match, `max-age=60, stale-while-revalidate=300`). |
| `/api/bhajans/[id]` | `GET` | Public | Fetches full `Bhajan` by ID, slug, or `slugAliases` fallback (`Cache-Control: max-age=60`). |
| `/api/corrections` | `GET`, `POST` | GET: Auth (Admin sees all; user sees own); POST: Non-anon auth | Lists or submits `LyricCorrection` + dispatches Admin email (`Resend` -> `Gmail SMTP` -> local outbox JSON). |
| `/api/corrections/[id]` | `GET`, `PATCH` | Owner (`submit_followup`) / Admin (`approve`, `request_info`, `reject`) | Moderates submissions, applies `bhajamiOverride` + revisions + `recordAdminCatalogMutation`, notifies contributor/admin. |
| `/api/admin/curation` | `GET`, `POST` | Admin | GET views: `needs_verification`, `missing_lyrics`, `missing_tempo` (`q`, `cursor`, `limit`), `ambiguous_long`, `runs`, `duplicate_log`. POST actions: `approve_merge`, `keep_distinct`, `publish_curated`, `exclude_non_bhajan`, `set_tempo`, `default_unmarked_tempo_medium`, `flush_search_index`. |
| `/api/health` | `GET` | Public | Returns `{ ok, cloudConfigured, catalogVersion, bhajanCount }`. |
| `/api/local-audio` | `GET` | Local dev only (`LOCAL_ARCHIVE_ENABLED=true`) | HTTP `Range`-capable MP3 streaming restricted to allowlisted local archive directories. |
| `/api/uploaded-audio` | `GET`, `POST` | POST: Non-anon auth; GET: Public | Uploads (max 25 MB audio formats) and streams community-contributed audio files from `apps/web/data/uploads`. |

---

## 7. Mobile Application (`apps/mobile` — Expo 52 / React Native 0.76)

- **Startup & Splash**: `BhajamiSplashOverlay.tsx` runs a multilingual wordmark animation (`splash-sequence.ts`) while `fetchCloudCatalogIndex()` (`cloud-catalog.ts`) loads `catalogMeta/latest` + parallel `catalogIndexShards` directly from Firestore REST (`saibhajanverse`), falling back to `AsyncStorage` (`mobile-storage.ts`) or bundled `catalog-index.v1.json`.
- **LAN API Resolution (`resolveDefaultApiBase`)**: Uses `EXPO_PUBLIC_API_BASE_URL` if set, otherwise auto-resolves the Metro bundler host (`bundleScriptUrl` IP at `:3000`) or Android emulator bridge (`10.0.2.2:3000`).
- **Concurrency-Safe Audio (`SingleActiveAudioController` in `audio-controller.ts`)**:
  - Uses a monotonic `opToken` plus an active `trackedSounds` registry and serialized async teardown (`safeStopAndUnload`) so rapid track skips, play/pause double-taps, mid-load stops, MP3 ↔ YouTube switches, or stale `didJustFinish` callbacks can never leave two `Audio.Sound` instances playing simultaneously.
  - `MobileYouTubePlayer.tsx` embeds YouTube IFrame Player API with JS pause/stop hooks during track switches and `origin=https://saibhajanverse.web.app`.
- **Responsive Minimized Player Dock (`resolveMiniDockLayout` in `search-and-playback.ts`)**: Adapts cleanly across 5 explicit form factors:
  - `ultra_compact` (`width < 360`): video docked above controls, 2-row compact slim bar.
  - `phone_portrait` (`360 <= width < 431`): left video thumbnail (`<=200x200`) + right 2-col controls grid (`Prev`, `Play/Pause`, `Skip`, `Like`, `Close`, `Open Video/Lyrics`).
  - `phone_wide` (`431 <= width < 680`): side-by-side compact dock.
  - `phone_landscape` (`height < 500`): hides inline lyrics pane, provides direct `Jump to Stream` lyrics action.
  - `tablet_wide` (`width >= 680`): supports simultaneous `200x200` video dock + scrollable inline lyrics pane.

---

## 8. Python Catalog Pipeline & CI Automation (`tools/catalog-pipeline`)

| Script | Purpose |
| :--- | :--- |
| `crawl_sairhythms.py` | Polite rate-limited scraper with SQLite checkpointing (`crawl_state.sqlite3`) extracting lyrics, raga, beat, tempo, pitch, glossary, Sai Rhythms recordings, and missing-field flags (`has_tempo`, etc.). |
| `sync_sssmediacentre.py` | Parses `sssmc_bhajan_a_day_urls.txt` / `/listen` pages, indexing SSS Media Centre MP3 recordings (`sssmediacentre_bhajan_a_day`). |
| `sync_youtube.py` | Ingests SSS Bhajans & Prasanthi Mandir Live videos/chapters via YouTube Data API (`youtubeVideos` provenance, `embeddable` check, `ambiguous_long >6.5m` tagging, title cleanup). |
| `classify_special_tracks.py` | Classifies `instrumental`, `karaoke`, and `special` channel tracks and repairs truncated YouTube titles. |
| `normalize_legacy_youtube_docs.py` | Idempotently upgrades legacy `yt_*` Firestore docs to canonical `lyricsSets`, cleaned titles, and recording schemas. |
| `check_duplicates.py` | Compares newly ingested/unverified records against the corpus using `phonetics.py`, staging `needs_verification` candidates. |
| `auto_resolve_duplicates.py` | Deterministic & curated heuristic duplicate resolver (`--apply --publish-firestore --max-writes 2500`), cross-language N-way `relatedLanguageVersions` linker, Anjaneya -> Hanuman normalizer, and Prasanthi Mandir schedule footer stripper. |
| `index_builder.py` | Compiles slim `BhajanIndexEntry` docs (normalizing canonical `tempo`), packs `<= 345 KB` shards, computes `CatalogStats` (including `missingTempoCount`), and publishes `catalogMeta/latest` + `packages/shared/data/catalog-index.v1.json`. |
| `build_catalog.py` | Rebuilds local offline fallback catalog JSON from pipeline outputs. |

### Safety Gates in `auto_resolve_duplicates.py`
- Never auto-merge documents with conflicting non-ignored ragas (`different_raga`).
- Never auto-merge a 1-line namavali with a multi-stanza bhajan unless explicit repetition notation (`(4)`) proves equivalence.
- Never auto-merge shared-recording candidates when lyrics overlap `< 0.40` (routes false positives to `doNotMergePairs`).
- Preserves admin-verified `bhajamiOverride: true` lyrics/metadata and respects `doNotMergePairs` symmetrically.
- Runs twice daily via [daily-catalog-sync.yml](.github/workflows/daily-catalog-sync.yml) (`cron: '15 6,18 * * *'`) under `concurrency: { group: daily-catalog-sync, cancel-in-progress: false }`, plus supports on-demand `workflow_dispatch` inputs (`skip_sairhythms`, `run_youtube`, `run_sssmediacentre`, `run_duplicate_check`, `run_auto_resolve_duplicates`, `classify_special_tracks`, `normalize_legacy_youtube`).

---

## 9. Deployment, Observability & Test Matrix

- **Web Hosting (`apphosting.yaml`, `firebase.json`)**: Firebase App Hosting backend `bhajami-web` (`Node`, `512 MiB`, `maxInstances: 20`), with Cloud Secret Manager bindings for `NEXT_PUBLIC_FIREBASE_*`, `FIREBASE_SERVICE_ACCOUNT_JSON`, and `RESEND_API_KEY`.
- **Mobile Builds (`apps/mobile/eas.json`)**: Expo EAS profiles (`development`, `preview` internal APK/IPA, `production` AAB/App Store with remote `autoIncrement`).
- **Structured Logging (`apps/web/src/lib/logger.ts`)**: Single-line JSON logs (`ts`, `level`, `route`, `errCode`, `httpStatus`, `docPath`, `message`) safe for PII/secret exclusion.
- **Verification Suites**:
  - `npm run test:phonetics`: TS (`packages/shared/tests/phonetics.test.ts`) + Python (`tools/catalog-pipeline/test_phonetics.py`) Module 0 golden parity (`100+` vectors).
  - `npm run test:search`: Indic transliteration, unified search, boolean AND/OR, bidirectional raga equivalence, 6-level canonical tempo, Same-Raga gating, and 30-min cooldown shard patcher (`search.test.ts` + `catalog-index-sync.test.ts`).
  - `npm run test:recommendations`: Same-raga recommendations, recording priority tiers, vocal isolation, temporary playlists (`recommendations.test.ts`).
  - `npm run test:phase1`: Missing-field calculation & API auth contracts (`missing-fields.test.ts` + `api-auth-contracts.test.ts`).
  - `npm run test:phase5`: Isolated HTTP port `3099` curation workflows (`publish_curated`, `keep_distinct`, `approve_merge`, `exclude_non_bhajan`, `set_tempo`, `default_unmarked_tempo_medium`), YouTube CSS/TOS invariants, and Admin UI hook regression guards (`curation-and-playback.test.ts`).
  - `npm run test:mobile`: Cloud shard loading, slugAlias lookup, playback action resolution, LAN URL discovery, responsive mini-dock layout across 5 form factors, and `SingleActiveAudioController` race tests (`mobile-catalog.test.ts`).
  - `python3 -m unittest discover -s tools/catalog-pipeline -p 'test_*.py'`: Full crawler, YouTube classifier, SSS Media Centre parser, phonetics, and duplicate resolver suite (`47` tests).
