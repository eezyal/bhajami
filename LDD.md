# bhaJamISai (Saibhajanverse) — Low-Level Design Document (LDD)

> **Project**: `bhajami` (Live Web: `https://bhajamisai.app`, Firebase project: `saibhajanverse`, Package scope: `@bhajami/*`)
> **Architecture**: npm workspaces monorepo (`packages/shared`, `apps/web`, `apps/mobile`) + Python catalog pipeline (`tools/catalog-pipeline`) backed by Cloud Firestore, Firebase Storage, Firebase App Hosting, and GitHub Actions.

---

## 1. System Overview & High-Level Architecture

bhaJamISai is a cross-platform devotional music catalog, search, continuous streaming, and community curation platform for Sai Bhajans. It supports Web (Next.js 15 / React 19 PWA on Firebase App Hosting) and Mobile (Expo 52 / React Native 0.76 for iOS, Android, and Expo Web) sharing a single deterministic search, phonetic transliteration, raga-equivalence, pitch, and recommendation core (`@bhajami/shared`).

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
    DEDUP["enrich_missing_lyrics.py\ntransliterate_bhajans.py\ncheck_duplicates.py\nauto_resolve_duplicates.py"]
    IDX["index_builder.py"]
    CRAWL --> DEDUP --> IDX
  end

  subgraph Firebase["Cloud Firestore & Auth (saibhajanverse)"]
    FS_BH["bhajans/{id}\n+ revisions/{revId}"]
    FS_META["catalogMeta/latest\n+ catalogIndexShards/{shardId}"]
    FS_CUR["lyricCorrections\ndoNotMergePairs / entityAliases\ningestionRuns / syncState"]
    FS_USER["users/{uid}\n+ setlists/{id}"]
    FS_CTR["centers/{centerId}\n+ members / sessions / private / outreachLogs"]
  end

  subgraph Clients["Client Apps & API"]
    SHARED["@bhajami/shared\nsearch, phonetics, indic-translit\nrecommendations, pitch, themes\nqueue, user-prefs, setlists, centers"]
    WEB["apps/web\nNext.js 15 App Router\nPWA, /about, /slideshow/projector,\ntransliterate.ts, /api/centers/*"]
    MOB["apps/mobile\nExpo 52 / React Native\nFirebase Auth, Centers, Slideshow"]
  end

  Sources --> CRAWL
  IDX --> FS_META
  CRAWL --> FS_BH
  DEDUP --> FS_CUR
  COMM --> WEB --> FS_CUR
  WEB --> FS_USER
  WEB --> FS_CTR
  MOB --> FS_USER
  FS_META --> WEB
  FS_META --> MOB
  FS_BH --> WEB
  FS_BH --> MOB
  SHARED --> WEB
  SHARED --> MOB
```

### Key Architectural Principles
1. **Sharded Public Read Path & Zero-Waste Caching**: Full `bhajans/{id}` documents (with multi-script lyrics, glossary, and recording arrays) are never bulk-downloaded on startup. Both Web and Mobile download `catalogMeta/latest` and `catalogIndexShards/{shardId}` (each strictly `<= 345 KB`), yielding instant client-side search across all 3,537+ bhajans (including deduplicated full-lyric stanza tokens in `v50`). To keep Cloud Firestore reads low:
   - Web SSR (`apps/web/src/lib/catalog-store.ts`) uses an in-memory TTL/epoch cache keyed by `getCloudCacheEpoch()` (`firestore-rest.ts`).
   - Mobile (`apps/mobile/src/lib/cloud-catalog.ts`) skips shard downloads on boot when AsyncStorage `version` & `totalBhajans` match `catalogMeta/latest`, backed by a persistent 100-item `Bhajan` LRU (`BHAJAN_DETAIL_CACHE_MAX = 100` in `mobile-storage.ts`).
2. **Audio-First, YouTube-TOS-Compliant Playback**: Streaming defaults to direct MP3 audio first when available, with a strictly per-device `Audio` / `Video` toggle (`mediaMode` is never synced to the cloud) and embedded YouTube playback honoring a minimum visible player surface (`320x180 px` inline, `200x200 px` minimized with no transparent overlays masking controls).
3. **Single-Source Cross-Language Phonetics**: Title/lyrics proximity (`phonetics.ts` & `phonetics.py`) and 9-script Unicode transliteration (`indic-translit.ts`) read from one JSON spec (`packages/shared/data/indic-phonetics.json`), guarded by TS/Python golden parity CI tests.
4. **Triple Persistence Mode for Server Routes**:
   - **Cloud Admin SDK**: Uses `FIREBASE_SERVICE_ACCOUNT_JSON` / `GOOGLE_APPLICATION_CREDENTIALS` when present (production App Hosting, CI, and Firestore transactions under `centers/{centerId}`).
   - **Cloud REST + Admin Bearer ID Token**: Uses `NEXT_PUBLIC_FIREBASE_*` + Firestore REST API with Firebase ID token forwarding when no service-account key exists on disk.
   - **Local JSON Fallback**: Uses `BHAJAMI_DATA_DIR` (`centers-store.json`, `corrections-store.json`, `packages/shared/data/catalog.json`) when `DISABLE_CLOUD_FIRESTORE_SYNC=1` or Admin credentials are absent locally.

---

## 2. Repository Structure

| Path | Role |
| :--- | :--- |
| `packages/shared/` | Shared TypeScript types, Indic phonetics & transliteration, inverted search engine, raga/tempo/beat facet parser, recommendations, chromatic pitch mapping, line diffing, missing-field evaluator, `themes.ts`, `queue.ts`, `user-prefs.ts`, `setlists.ts`, `centers.ts` |
| `apps/web/` | Next.js 15 App Router web app, REST & Sai Center API routes (`/api/centers/*`), `/about`, `/slideshow/projector`, `MobileBrandMenu.tsx`, instant on-approve Gemini transliteration (`transliterate.ts`), `email.ts` (`admin@bhajamisai.app` public identity), IndexedDB & SSR caches, `user-library.ts` / `user-setlists.ts` / `centers-client.ts`, Admin Workbench |
| `apps/mobile/` | Expo 52 / React Native app (iOS, Android, Expo Web), direct Firestore REST shard loader, Firebase Auth (`mobile-firebase.ts`), `AccountModal`, `CentersModal`, `SlideshowModal`, `ThemePickerModal`, tappable `bhaJamISai` brand menu + About modal, 4-row multi-select Home Radio filter picker, Lyrics-First Practice Console, AsyncStorage LRU, `SingleActiveAudioController`, responsive mini-dock |
| `tools/catalog-pipeline/` | Python ingestion crawlers, track classifier, multi-source missing-lyrics enricher, `gemini-3.8-flash` (`medium`/`flex`) transliterator (`transliterate_bhajans.py`), phonetic duplicate checker & heuristic auto-resolver, sharded Firestore index publisher, unit test suite |
| `firestore.rules` | Compacted (<1,000 expression limit) Firestore security & schema validation rules |
| `firestore.indexes.json` | Composite Firestore query indexes |
| `.github/workflows/daily-catalog-sync.yml` | Once-daily off-peak (`07:37 UTC` / `37 7 * * *`) scheduled crawl, deduplication, auto-resolution, delta transliteration, and shard index publish |
| `apphosting.yaml` | Firebase App Hosting Cloud Run runtime, `scripts.runCommand` (omitting `buildCommand` so `google.nodejs.npm` preserves `"workspaces"`), and Secret Manager bindings (`saibhajanverse`, including `GEMINI_API_KEY` `RUNTIME`) |
| `firebase.json` | Firebase project configuration (`apphosting` backend `bhajami-web`, `rootDir: "."`, auth providers, rules/indexes) |

---

## 3. Data Model & Firestore Schema

### 3.1 Firestore Collections

| Collection / Document | Read Access | Write Access | Purpose & Key Fields |
| :--- | :--- | :--- | :--- |
| `bhajans/{bhajanId}` | Public | Admin (`isValidBhajan`) | Canonical bhajan record: identity, metadata (`deity`, `language`, `raga`, `beat`, `tala`, `tempo`, `gentsPitch`, `ladiesPitch`, `firstLineNotes`, `meaning`, `glossary`), `lyricsSets[]`, `recordings[]`, `defaultRecordingId`, `trackType`, `matchStatus`, `matchCandidates[]`, `missingFields[]`, `slugAliases[]`, `relatedLanguageVersions[]`, `translitRejected` (optional map keyed by script `{ sourceHash, reason, sim, at }` skipping redundant daily retries until source lyrics change), `bhajamiOverride`, `updatedAt`. |
| `bhajans/{id}/revisions/{revId}` | Public | Admin create-only | Immutable audit snapshots (`previousLyrics`, `newLyrics`, `script`, `contributorName`, `approvedBy`, `approvedAt`). |
| `catalogMeta/latest` | Public | Admin | Manifest: `version`, `totalBhajans`, `indexHash`, `shardIds[]`, `stats`, `updatedAt`, `lastAdminChangeAt`, `pendingBhajanIds[]`. |
| `catalogIndexShards/{shardId}` | Public | Admin | Packed slim `BhajanIndexEntry[]` chunks (`shardId`, `version`, `count`, `entries[]`), each `<= 345,000` bytes. |
| `entityAliases/{aliasKey}` | Admin | Admin | Approved merge title/slug mappings (`canonicalPhrase`, `variantTitle`, `targetBhajanId`, `source`, `createdAt`). |
| `doNotMergePairs/{pairHash}` | Admin | Admin | Symmetric unordered `entityA__entityB` pair blocks (`entityA`, `entityB`, `note`, `reason`, `createdBy`, `createdAt`) preventing repeat duplicate proposals and driving cross-language linking. |
| `youtubeVideos/{videoId}` | Admin | Admin | Provenance & ingestion state (`channelId`, `rawTitle`, `cleanedTitle`, `durationSec`, `classification`, `embeddable`, `excluded`, `exclusionReason`, `linkedBhajanIds[]`). |
| `syncState/{source}` | Admin | Admin | Incremental crawler & pipeline checkpoints (`sairhythms`, `youtube_sss_bhajans`, `youtube_prasanthi_mandir_live`, `sssmediacentre_bhajan_a_day`, `transliteration` storing `model`, `serviceTier`, `thinkingLevel`, and run stats). |
| `ingestionRuns/{runId}` | Admin | Admin create-only | Telemetry log per crawler/resolver run (`runId`, `source`, `startedAt`, `finishedAt`, `itemsProcessed`, `newBhajans`, `flaggedForReview`, etc.). |
| `lyricCorrections/{id}` | Admin or submitter | Auth non-anon create; Admin review / Submitter reply | Community submissions (`lyric_correction`, `alternate_lyrics`, `new_bhajan`, `metadata_addition`), status lifecycle (`pending`, `info_requested`, `approved`, `rejected`), proposed lyrics/metadata/audio. |
| `users/{uid}` | Owner | Owner (Admin SDK updates `centerIds`) | User profile, synced favorites (`<= 500`), synced recently played (`<= 30`), practice preferences (`theme`, `fontSize`, `preferredScript`, `preferredPitchVoice`, `showMeaning`), `choirDisplayName`, `homeCenterId`, client-immutable `centerIds[] <= 10`, `createdAt`, `updatedAt`, `lastLoginAt`. |
| `users/{uid}/setlists/{id}` | Owner | Owner | Personal saved setlists (`id`, `ownerUid`, `title`, `description`, `occasion`, `bhajanIds[] <= 200`, structured `items[]` with optional `voice`/`customPitch`/`singerLabel`/`notes`, `script`, `isArchived`). Lazy-loaded on Liked view. |
| `centers/{centerId}` | Non-anon Auth | Admin SDK only (`allow write: if false`) | Registered Sai Center metadata (`id`, `name`, `city`, `region`, `country`, `joinMode`, `isActive`, `coordinatorUids[]`, `memberCount`). Created only by Studio Admin. |
| `centers/{centerId}/private/{docId}` | `'coordinator'`: Coordinator or Admin; `'auth'`/`'webhook'`: Denied | Admin SDK only | `'auth'` holds salted `sha256` invite-code hashes (zero plaintext storage); `'coordinator'` reserves Coordinator-only Phase 4 Sheet links. |
| `centers/{centerId}/members/{uid}` | Owner, active center member, Coordinator, or Admin | Admin SDK only | Zero-PII member doc (`uid`, `centerId`, `role`, `status`, `displayLabel`, `isLeadSinger` default `true`, `emailOutreachOptIn` default `true`, `preferredVoice`). |
| `centers/{centerId}/sessions/{sessionId}` | Active center member, Coordinator, or Admin | Admin SDK only | Candidate-pool session (`title`, `sessionDate`, `status`, `maxSlots`, `maxSlotsPerSinger` default `2`, `preventDuplicateBhajan` default `false`, `publicGoogleFormUrl`, `slots[]`, `finalizedOrder[]`, `version`). |
| `centers/{centerId}/sessions/{sessionId}/private/{docId}` | `'coordinator'`: Coordinator or Admin | Admin SDK only | Reserved per-session Coordinator-only links (`googleSheetUrl`). |
| `centers/{centerId}/outreachLogs/{logId}` | Coordinator or Admin | Admin SDK only | Reserved Phase 4 outreach audit log. |
| `mail/{mailId}` | Denied | Denied | Reserved outbound mail queue locked in Firestore rules. |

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

- **Admin Gate & Local Isolation**: `ADMIN_EMAIL` defaults to `pschax@gmail.com`. `isAdmin()` in Firestore rules checks verified admin email or custom `admin == true` claim. Server routes verify Firebase Bearer ID tokens via `verifyAdminBearerToken()` / `verifyUserBearerToken()` (`apps/web/src/lib/firebase-admin.ts`), while `center-auth.ts` gates `/api/centers/*` with strict `401`/`403` Bearer auth in Cloud mode and explicit `x-bhajami-local-*` test headers in `DISABLE_CLOUD_FIRESTORE_SYNC=1` tests. Whenever `DISABLE_CLOUD_FIRESTORE_SYNC=1`, `firebase-admin.ts` hard-blocks `ensureDefaultAdminApp()`, `hasAdminFirestoreCredentials()`, `getAdminFirestore()`, and `getAdminStorageBucket()` (returning `null`/`false`) so local dev/E2E runs can never write to live Firestore or Storage even if `.env.local` sets `GOOGLE_APPLICATION_CREDENTIALS`.
- **Rules Size Constraint**: `firestore.rules` stays under the Cloud Firestore 1,000-expression AST ceiling. All edits to `firestore.rules` are delegated to the `firestore-rules-author` subagent and verified with `firebase deploy --only firestore:rules --dry-run`.
- **Client User Writes & Privacy Isolation**: Signed-in non-anonymous users update `users/{uid}` (`createdAt` immutable, `centerIds` locked against direct client writes while `homeCenterId` remains user-editable, `favorites.size() <= 500`) and owner-only `users/{uid}/setlists/{setlistId}`. Direct client `create`/`update` on `lyricCorrections` is locked (`allow create, update: if false;`) — all submissions and `info_requested` follow-ups route exclusively through server Admin SDK APIs (`/api/corrections`, `/api/corrections/[id]`) with GFE-aware IP extraction, bounded LRU rate limits, and optional Cloudflare Turnstile verification (`apps/web/src/lib/request-security.ts`). `appFeedback/{feedbackId}` is admin-read / admin-status-update only (`create, delete` server-only via `POST /api/feedback`).
- **Sai Center Rules Isolation**: `isActiveCenterMember(centerId)` (excluding `draft` sessions) and `isCenterCoordinator(centerId)` scope direct Firestore reads; all writes under `centers/{centerId}` are locked (`allow write: if false;`) to server Admin SDK transactions (`runTransaction()`). `centers`, `members`, and `sessions` never persist emails or phones (using zero-PII `"FirstName L."` labels via `deriveChoirDisplayLabel`).
- **HTTP Security Headers, XSS Isolation & Crash Boundaries**: `apps/web/next.config.ts` serves `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN`, `Cross-Origin-Opener-Policy: same-origin-allow-popups` (preserving Google `signInWithPopup` and `/slideshow/projector` `window.open`), `Permissions-Policy`, and strict `Content-Security-Policy` (`FOUC_SCRIPT_SHA256` exported via `apps/web/src/lib/fouc-script.ts`). Admin Outbox HTML email previews render inside `<iframe sandbox="" srcDoc={mail.htmlBody} />`, and Next.js `error.tsx` / `global-error.tsx` record crashes to the local no-PII daily ring buffer with one-click **Report This Crash**.
- **No-PII Daily Activity Ring Buffer & App Feedback (`packages/shared/src/activity-log.ts`, `apps/web/src/lib/activity-logger.ts`, `AppFeedbackDialog.tsx`, `POST /api/feedback`)**: Browser `localStorage` (`bhajami-activity-log-v1`) stores at most `100` allowlisted events (`<= 16 KB`), resets daily at midnight UTC, strips non-allowlisted keys and PII/emails/JWTs/query params, and leaves the device ONLY when a devotee submits **App Feedback** (Desktop footer `About Us | Contact Us | App Feedback | Privacy Policy`, Mobile brand menu, or crash boundaries).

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
`createBhajanSearchIndex(entries)` builds and WeakMap-caches a `PreparedCatalogSearchIndex` in `~55 ms` for `~3,540` entries:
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
- **Scoring, Fuzzy Fallback, Lyrics Phrase Proximity, Same-Raga Suppression & Playlists**:
  - Multi-tier exact scoring (`title: 750 > alias: 480 > deity: 420 > raga/beat/tempo/lang: 400 > lyrics: 300`), sequence bonuses (exact title `+500`, prefix `+320`, ordered token sequence), quality boosts (`recordingCount > 0`, direct audio, Sai Rhythms verified), and bitmask-prefiltered bounded Damerau-Levenshtein fuzzy fallback when strict AND matches `< 3`. Multi-word lyric hits run `evaluateLyricsPhraseProximity()` across `[|\n]+` line segments (preserving line boundaries via `' | '`-delimited `searchText` in `catalog-index-sync.ts` and `index_builder.py` while still detecting scattered words inside flat space-only shards); words scattered across lines demote to `closeEnoughResults` (`'Words appear separately in lyrics'`) so false hits neither pollute exact results nor suppress `+ Add this bhajan`.
  - **Strict Same-Raga Gating**: `buildSameRagaSuggestions()` only runs when `intent === null`, `facetQuery === null`, and at least one top-5 hit matched `title`, `alias`, or `lyrics`. Generic browse/boolean/tempo/beat/raga searches return `ragaProximityResults: []`.
  - **Close-Enough Fallback**: Returns partial facet or multi-word overlap matches when `totalMatches === 0`, suppressing noisy generic stopword dumps.
  - **Full Playlist Payloads**: Returns `allMatchedEntries` and `allRagaProximityEntries` alongside capped display slices so one-click temporary playlists include 100% of matching items.

### 5.4 Recommendations, Stream Queues, Recording Priority & Pitch (`recommendations.ts`, `pitch.ts`, `missing-fields.ts`)
- **Non-Deterministic Shuffle Seeding**: `createRandomShuffleSeed(previousSeed?)` uses `crypto.getRandomValues` to generate a fresh stream seed per session, device, and reshuffle (Web applies it in client mount `useEffect` to keep SSR hydration deterministic; Mobile initializes directly via lazy state).
- **Multi-Select Home & Stream Criteria Filtering (`buildStreamQueue`)**: Supports multi-select filter arrays (`languageFilters`, `tempoFilters`, `deityFilters`, `ragaFilters`) with **OR semantics within each category row** and **AND semantics across rows** (while remaining backward-compatible with legacy single-value `languageFilter`, `tempoFilter`, `deityFilter`, and `ragaFilter` fields), honoring `Anjaneya -> Hanuman` deity aliasing and canonical tempo normalization.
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

### 5.5 Themes, Queue, User Preferences, Setlists & Sai Centers (`themes.ts`, `queue.ts`, `user-prefs.ts`, `setlists.ts`, `centers.ts`)
- **Devotional Themes (`themes.ts`)**: 12 WCAG AA palettes (`8` light, `4` dark; `DEFAULT_GUEST_THEME_ID = 'stillness-minimal'`), resolving `'system'`, legacy `'light'`/`'dark'`, and explicit `DevotionalThemeId` values identically across CSS tokens (`--brand-icon-url`, `--sketch-active-mask`) and React Native styles (`BRAND_ICON_ASSETS`). Includes `BrandIconVariant` (`blue | plum | gold | green | terracotta`) mapping each palette to one of 5 lower-half-brightened rounded-square header icons, `DEVOTIONAL_SKETCH_IDS` (14 built-in portraits) + `DevotionalSketchAsset.rev` cache-busting + `pickRandomSketchId()`, and translucent cards (`68–72%` slabs / `40%` projector card) backed by light stroke and positive-chiaroscuro dark alpha masks (including Admin-uploaded custom sketches processed with `buildOrganicBorderMeltMask`).
- **Queue & Recently Played (`queue.ts`)**: Deduplicated `insertPlayNext`, `appendToUserQueue`, `advancePlaybackQueue`, `getUpcomingPrefetchEntries`, `normalizeRecentlyPlayedIds`, and cross-device `mergeRecentlyPlayedIds` (`<= MAX_RECENTLY_PLAYED = 20`), gated strictly to signed-in devotees (`isSignedInAccount` / `authUser`) and synced with foreground/focus refresh + minimized-dock flash/resume feedback (`StreamRadioView.tsx` & `apps/mobile/App.tsx`).
- **Synced User Preferences (`user-prefs.ts`) & Multi-Script Indic + Japanese Converters (`indic-script-convert.ts`, `japanese-script-convert.ts`)**: Offline favorite delta queue (`recordFavoriteDelta`, `mergeFavoriteIds`), `mergeUserPreferencesOnSignIn`, `formatDevotionalGreeting` (`"Sairam, <first_name>!"` / `"Sairam !!"`), `LYRICS_SCRIPT_OPTIONS` (`auto`, `roman`, `devanagari`, `telugu`, `tamil`, `kannada`, `malayalam`, `gujarati`, `gurmukhi`, `bengali`, `assamese`, `japanese`), `formatLyricsSetLabel` (`Roman (Tamil)` / `Spanish` / `Romaji` vs `日本語`), `mapScriptLabelToKind`, `scriptKindToFormChoice`, `pickPreferredLyricsSetIndex` (prioritizing actual `'japanese'`/`'cjk'` over Romaji), `findResolvedLyricsSetForScript` (exact target-script lookup without Roman fallback), and shared font bounds (`14..30`).
- **Universal Multi-Language & Writing-System Policy**:
  - **Roman Default (`script: 'roman'`, index `0`)**: Applies to every language (including regional Indic bhajans, Latin languages, and non-Latin languages); switching scripts is always additive/reversible and never replaces Roman.
  - **All Indian Languages (`INDIC_TRANSLIT_LANGUAGE_TOKENS`)**: Transliterated to canonical Unicode Devanagari (`source: 'ai_transliterated'`), then deterministically converted via `resolveBhajanLyricsSets()` into all 8 regional Indic scripts (`tamil` with Grantha + homorganic nasals, `malayalam` chillus, `gurmukhi` tippi/bindi/addak, `assamese` `ৰ`/`ৱ`, long South-Indian `E`/`O`), honoring human-curated sets (`source: 'curated'`) ahead of derived/AI sets.
  - **Latin-Script Languages (`English`, `Spanish` with accented characters)**: Stay exclusively in `roman` (never routed to Devanagari transliteration).
  - **Non-Indic Non-Latin Languages (`Japanese` today; future `Chinese` `cjk`, `Russian` `cyrillic`, etc.)**: `Japanese` pairs `roman` (Romaji) with `japanese` (Kanji+Kana via `transliterate_bhajans.py` / `transliterate.ts`, or deterministic Kana fallback in `japanese-script-convert.ts`). Future Chinese (`cjk`) / Russian (`cyrillic`) / Korean / Arabic bhajans keep `roman` at index `0` and store native scripts in dedicated `lyricsSets` using distinct Unicode-detected `LyricsScriptKind` buckets (`japanese` Kana vs `cjk` Hanzi/CJK, `cyrillic`, `arabic`). Global Account `preferredScript` takes precedence on load/track change; inline switchers remain strictly temporary per bhajan.
- **Setlists & Slideshow Engine (`setlists.ts`)**: `computeAutoProjectorFontSize` (`22..52 px`), `resolveSlideshowLayout`, `resolveMobileProjectorViewport` (locking compact mobile projection to landscape `>= 480px`), `resolveSecondaryScriptIndex`, `buildSlideshowSlide`, `buildRuleCompliantSetlistDoc`, and `BroadcastChannel('bhajami_slideshow_v1')` state contract.
- **Sai Centers & Candidate Pool (`centers.ts`)**: Zero-PII `deriveChoirDisplayLabel` (`"Priya R."`), `validateSlotClaim` (allows multi-singer duplicate proposals by default when `preventDuplicateBhajan === false`; when toggled `true` mid-window, blocks only new duplicate proposals while keeping existing rows intact; counts `proposed + selected` against `maxSlotsPerSinger` default `2`, freeing quota when demoted to `alternate` or `withdrawn`), `groupCandidatePoolByBhajan`, `applyCoordinatorSlotDecision` (atomic lead selection + `autoDemoteCompeting` + `finalizedOrder` reconciliation), and `projectSelectedSessionSlotsToSlideshowItems`.

---

## 6. Web Application (`apps/web`)

### 6.1 Pages & Core Components
- **`/` (`apps/web/src/app/page.tsx`, `JamStudioClient.tsx`, `StreamRadioView.tsx`, `CentersView.tsx`, `SlideshowOverlay.tsx`)**:
  - **SSR Per-Request Shuffle, Unified Multi-Select Home & Compact Desktop Header**: `page.tsx` (`force-dynamic`) generates a fresh `initialShuffleSeed` per request into `JamStudioClient.tsx`, guarded client-side via `sessionStorage` + `pageshow` BFCache re-seeding + **`🔀 Refresh Picks`** (`computeSimilarBhajans` `seed`). Desktop (`>= 1024px`) renders a single-row sticky header (progressively compacting `ThemeToggle` & `Admin` labels on mid-width laptops) and a unified greeting + action header above a **`2 × 2` categorized multi-select Radio criteria grid** (`Language`, `Cadence`, `Deity`, `Raga` — OR within category, AND across categories via `buildStreamQueue`) with live `Radio (N)`, `▶ Start Radio`, and `Clear`; compact mobile Web viewports render the single-row mobile header, floating pill bottom bar, auto-closing theme popover, strictly contained horizontal rails, and the same 4-row multi-select picker. Features Quick Search across Roman, 9 Indic scripts & full stanza lyrics, **`✎ Suggest Change`**, Quick-Project, **`+ Add this bhajan`** on empty searches, `"Sairam, <first_name>!"` / `"Sairam !!"` greeting, signed-in gating for **Recently Played** & **Liked**, Random Stream, and `bhaJamISai` theme-matched brand header lockup (`--brand-icon-url`).
  - **Stream View (`StreamRadioView.tsx`)**: Continuous radio player with a slim 1-row desktop filter toolbar (`stream-desktop-toolbar`, surfacing any active Home multi-select `Filters:` summary badge), adaptive `>= 1024px` split (**Audio mode** `stream-np-audio-layout` ~35%/65% with inline **Coming Up Next** rail beneath the scrubber vs **Video mode** `stream-np-video-layout` ~50%/50% for `16:9` YouTube), Option 3 **"Lyrics-First Practice Console"** mobile layout (`globals.css`), fresh `createRandomShuffleSeed` reshuffling, `Discovery`, `For You`, signed-in `Liked`, or **Temporary Playlist** mode, `+ Next` / `+ Queue`, Language / Deity / Raga / Beat / Tempo stream filters, **Audio vs Video** toggle, **`RecordingVersionsModal`**, lyrics + script switching, and **`YouTubeSegmentPlayer.tsx`**.
  - **Slideshow & `/slideshow/projector`**: Full-screen distraction-free lyrics overlay (`SlideshowOverlay.tsx` with all hooks strictly above early returns) supporting desktop 1/3 + 2/3 landscape split, compact mobile **locked-landscape (`rotate(90deg)`) picture-left / lyrics-right presentation** (`resolveMobileProjectorViewport`), inline **Audio & YouTube Seek Bar** right beside Play/Pause (desktop bottom bar + compact mobile topbar; seeks `<audio>` directly or `YouTubeSegmentPlayer.seekTo` with background `playerVars.start` / `&t=<seconds>` iframe reload fallback and chapter `startSec`/`endSec` support), `followStream` continuous playback tracking, keyboard shortcuts, and `/slideshow/projector` (`BroadcastChannel`).
  - **Auth Proxy, Brand Menu, Email Identity & Legal Routes**: [apps/web/next.config.ts](./apps/web/next.config.ts) proxies `/__/auth/:path*` → `saibhajanverse.firebaseapp.com/__/auth/:path*` so `authDomain: "bhajamisai.app"` works cleanly on App Hosting. `/about` (`apps/web/src/app/about/page.tsx`), `/privacy`, and `/terms` are linked from the desktop footer (`About Us | Contact Us | Privacy Policy`, with `mailto:admin@bhajamisai.app`) and on mobile via `MobileBrandMenu.tsx` (tappable top-left `bhaJamISai` brand icon replacing the hidden mobile footer). Outbound moderation emails (`apps/web/src/lib/email.ts`) set `From: "bhaJamISai Moderation" <admin@bhajamisai.app>` and `Reply-To: admin@bhajamisai.app` (`PUBLIC_FROM_EMAIL` / `resolveOutboundFromHeader`), keeping SMTP authentication (`GMAIL_USER`) and internal Firebase Admin Auth on `pschax@gmail.com`.
  - **Instant On-Approve Transliteration (`apps/web/src/lib/transliterate.ts`)**: Called by `catalog-store.ts` (`reviewCorrection` approve) and `curation-store.ts` (`publish_curated` Admin SDK + REST) when `GEMINI_API_KEY` is configured (`RUNTIME` App Hosting secret). Supports all Indian languages (`isIndicTranslitLanguage` -> canonical `Devanagari`) plus `Japanese` (`japanese` Kanji+Kana), skipping English/Spanish. Calls GA `POST https://generativelanguage.googleapis.com/v1/interactions` (`gemini-3.8-flash`, `thinking_level: "medium"`, 25s timeout, omitting `response_mime_type` for `v1` compatibility) with Devanagari round-trip / Japanese Kana-ratio verification and non-throwing fallback.
  - **Script-Scoped Community "Suggest fix" & Safe Admin Approval (`SuggestCorrectionDialog.tsx`, `SuggestLyricsModal.tsx`, `/api/corrections`, `catalog-store.ts`, `AdminModerationClient.tsx`)**: Opening `"Suggest fix"` from any active script passes `targetScript` into the correction dialog/modal, pre-fills and diffs strictly against `findResolvedLyricsSetForScript` (never falling back to Roman for derived Indic scripts, Devanagari, or Japanese), reassures contributors and Admins that Roman lyrics remain preserved, and ensures `buildUpdatedLyricsSets` replaces matching `ai_transliterated` scripts in place as `source: 'curated'` or appends new regional curated sets without overwriting index `0` Roman (`inferScriptKind` separates Japanese Kana `'japanese'` from `'cjk'` and keeps ASCII Latin strings `'roman'`).
  - **Sai Centers (`CentersView.tsx`)**: Center directory, invite-code / approval onboarding, Studio Admin center registration, session creation, phonetic bhajan sign-up picker, candidate-pool curation (including live mid-session `preventDuplicateBhajan` & `maxSlotsPerSinger` adjustments), balance summary, PII-minimized roster/role management, and **Open Session in Slideshow**.
  - **Minimized Persistent Player Dock**: Stays active when navigating across Home, Stream, Liked, and Centers; keeps YouTube's `200x200 px` player cleanly visible when Video mode is minimized.
  - **Account & Community Workflows**: `AuthDialog.tsx` (Firebase Google/Email sign-in + `"Sairam !!"` guest greeting + **My Suggestions & Change Requests** panel displaying status badges & Admin responses + Account Sheet syncing `users/{uid}` preferences, favorites delta queue, and JSON export/delete), `SuggestCorrectionDialog.tsx` (unified **Suggest Change** & **Add New Bhajan** flow — all 4 contribution types, editable metadata fields + MP3 upload or YouTube/audio link, mandatory Title + Lyrics on `new_bhajan`, interactive Summary review with unlimited `← Back & Modify` before `Confirm & Submit`, plus anonymous `"Universal Sairam"` submissions backed by `firestore.rules` `isValidUniversalSairamCreate` + IP rate limits), `ThemeToggle.tsx` (12 devotional themes), `index-cache.ts` (IndexedDB shard store invalidated on `catalogMeta.version` increment).
- **`/admin/corrections` (`AdminModerationClient.tsx`)**:
  - Gated in Cloud mode to verified `ADMIN_EMAIL` (`pschax@gmail.com`).
  - **Community Moderation Tabs**: `Waiting for Approval`, `Info Requested` (two-way contributor Q&A loop), `Approved`, `Rejected`, `Email Outbox` — labeling submissions clearly as **`Change Request`** or **`New Bhajan`**, previewing uploaded MP3s (`<audio controls>`) and clickable YouTube recording links, and exposing **`Respond to User`** (available in any status to save a visible `reviewNote` + email signed-in contributors).
  - **Daily Curation Workbench** (auto-selected when community pending is `0` and `Doubt > 0` or `Speed > 0`):
    - **`Needs Verification (Doubt)`**: Side-by-side comparison of candidate duplicates (`fetchedTargetIdsRef` deduplicated fetch, `YouTubeSegmentPlayer` audio verification, recording default radio selector, `Keep Distinct` with 1,000-char reason note + quick reason buttons, `Approve Merge & Save Alias`, `Exclude Non-Bhajan`).
    - **`Missing Lyrics`**: Shard-backed queue (`collectMissingLyricsEntriesCloud`) exposing all missing-lyrics vocal entries (`156`) with search, cursor pagination, **`↻ Scan All Missing Lyrics`** (`rescan_missing_lyrics` Firestore flag sync), and script/speed/meaning/lyrics editing with revision snapshots (all `"Title Seed"` / `"awaiting Sai Rhythms"` stubs stripped cleanly via `filterAuthenticLyricsSets`).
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
| `/api/corrections` | `GET`, `POST` | GET: Auth (Admin sees all; user sees own); POST: Auth or anonymous `universalSairam: true` (`12 / 15 min` IP limit) | Lists or submits **Change Requests** / **New Bhajans** (with metadata + `audioSubmission`; lyrics required on `new_bhajan`) + dispatches Admin email (`Resend` -> `Gmail SMTP` -> local outbox JSON). |
| `/api/corrections/[id]` | `GET`, `PATCH` | Owner (`submit_followup`) / Admin (`approve`, `request_info`, `reject`, `respond`) | Moderates submissions, responds directly to contributors (`respond`), attaches MP3/YouTube recordings (`youtubeVideoId` extraction), applies `bhajamiOverride` + revisions + `recordAdminCatalogMutation`, notifies contributor/admin. |
| `/api/admin/curation` | `GET`, `POST` | Admin | GET views: `needs_verification`, `missing_lyrics`, `missing_tempo` (`q`, `cursor`, `limit`), `ambiguous_long`, `runs`, `duplicate_log`. POST actions: `approve_merge`, `keep_distinct`, `publish_curated`, `exclude_non_bhajan`, `set_tempo`, `default_unmarked_tempo_medium`, `flush_search_index`. |
| `/api/centers` | `GET`, `POST` | Auth (`POST`: Studio Admin only) | Lists active Sai Centers with caller membership (`myMembership`); Admin creates Center + generates one-time invite code (salted `sha256` hash stored in `private/auth`). |
| `/api/centers/requests` | `GET`, `POST` | Non-anon auth | Devotees submit Center registration requests (`requesterName`, `centerName`, `address`, `phoneNumber`); `GET` lists own requests (or all requests for Website Admin). |
| `/api/centers/requests/[requestId]` | `PATCH` | Studio Admin | Approves (`status: 'approved'`, creates Center, makes requester `coordinator`, generates initial invite code) or rejects registration requests with optional `reviewNote`. |
| `/api/centers/inbox` | `GET`, `POST` | Auth | Returns pending Bhajan Team Admin invites, unread next-login notifications (`bhajan_team_removed`, etc.), and own registration requests; `POST` dismisses notifications. |
| `/api/centers/invites/respond` | `POST` | Auth | Accepts or declines a Bhajan Team Admin invite (`inviteId` or `inviteCode`), updating `bhajanTeamUids` and member role. |
| `/api/centers/[centerId]/team-invites` | `GET`, `POST`, `DELETE` | Coordinator / Admin | Lists, creates (email-linked + hashed one-time code + deep link), or revokes Bhajan Team Admin invites for a Center. |
| `/api/centers/[centerId]/join` | `POST` | Non-anon auth | Joins via Invite Code (`status: 'active'`, `isLeadSinger: true`, `emailOutreachOptIn: true`), requests approval (`'pending'`), or leaves center. |
| `/api/centers/[centerId]/members` | `GET`, `POST` | Member / Coordinator (`POST`: Coordinator or Admin) | Lists zero-PII roster; approves/rejects pending members, sets roles (`member`/`bhajan_team`/`coordinator`), `remove_bhajan_team` (writes next-login notification), `handover_coordinator`, `set_lead_singer`, or rotates invite code. |
| `/api/centers/[centerId]/sessions` | `GET`, `POST` | Member / Curator (`POST`: Coordinator, Bhajan Team, or Admin) | Lists center sessions (`draft` hidden from non-curators) or creates session with `sessionType` (`regular`/`short_set`/`festival`), `targetCount`, `requestedMix`, `deityFocus`, `shareAccess`, and `preventDuplicateBhajan`. |
| `/api/centers/[centerId]/sessions/[sessionId]` | `GET`, `PATCH` | Member / Curator (`PATCH`: Coordinator, Bhajan Team, or Admin) | Reads session detail; Curators update settings (`status` incl. `'in_progress'`, `finalizedOrder`), `decide_slot`, `add_manual_slot`, `edit_slot`, `set_live_slot`, or `set_share_access`. |
| `/api/centers/[centerId]/sessions/[sessionId]/signup` | `POST` | Active member / Curator / Admin | Atomic Firestore transaction for `claim` (catalog or `bhajanId: null` unlisted, custom lyrics, 3rd speed, dual key / `pitchUnsure`), `update_slot`, `accept_key`, or `withdraw`. |
| `/api/centers/[centerId]/sessions/[sessionId]/slots/[slotId]/thread` | `GET`, `POST` | Slot owner OR center Curator | Strictly private 1-on-1 slot coordination thread; curators may attach `suggestedPitchRaw`, `suggestedBhajanTitle`, `coordinationStatus`, and optional server-side `sendEmailPing`. |
| `/api/centers/[centerId]/sessions/[sessionId]/slots/[slotId]/submit-to-catalog` | `POST` | Center Curator / Admin | Promotes an unlisted bhajan or custom session lyrics case-by-case into `lyricCorrections` moderation queue. |
| `/api/centers/shared/[shareToken]` | `GET`, `POST` | `GET`: Optional Auth; `POST`: Non-anon auth | Reads shared Center session (`view`/`comment`), auto-granting `canEdit: true` to same-center Bhajan Team Admins / Coordinators; `POST` adds comment when `comment` enabled. |
| `/api/catalog-meta` | `GET` | Public (`s-maxage=60, stale-while-revalidate=300`, `ETag`/`304`) | Returns ~1 KB `CatalogMetaPayload` (`version`, `totalBhajans`, `indexHash`, `stats`, `changedBhajanIds`, `hasDevaPack`, `sketchRevision`) replacing boot-time client Firestore `catalogMeta/latest` reads. |
| `/api/bhajans` | `GET` | Public (`?v={N}` → `immutable` 1y CDN; unversioned `s-maxage=300`, `ETag`/`304`) | Serves Tier-A1 `CatalogIndexPayload` (with `romanLines` for instant local-first Roman lyrics rendering). |
| `/api/bhajans/deva` | `GET` | Public (`?v={N}` → `immutable` 1y CDN; `ETag`/`304`) | Serves lazy Tier-A2 `DevanagariPackPayload` (`bhajanId -> Devanagari lines`) fetched only when a non-Roman Indic script is selected. |
| `/api/bhajans/[id]` | `GET` | Public (`?v={N}` → `immutable` 1y CDN) | Lazily fetches full single-bhajan details (recordings, YouTube links, meaning, glossary, curated non-Devanagari overrides). |
| `/api/share/playlists` | `POST` | Auth required (10 KB cap, 90d TTL, rate-limited) | Saves a general/setlist share snapshot (`SharedPlaylistDoc`) up to 200 items with 90-day `expiresAt` and returns `playlist.id` for `?sharedList=`. |
| `/api/share/playlists/[shareId]` | `GET` | Public | Fetches a shared playlist snapshot (`SharedPlaylistDoc`) for opening in Stream or Projector mode. |
| `/api/feedback` | `GET`, `POST` | `POST`: Public (IP rate-limited + Turnstile, 24 KB cap); `GET`: Admin | Submits or lists Web/Mobile App Feedback & crash reports with sanitized no-PII daily activity logs (`appFeedback/{feedbackId}`). |
| `/api/cron/flush-index` | `POST` | `CRON_SECRET` Bearer or Admin | Flushes queued `catalogMeta/latest.pendingBhajanIds` into `catalogIndexShards` under a Firestore transaction monotone epoch lock and publishes verified immutable catalog/bhajan bundles to Cloudflare R2 (`r2-client.ts`) when configured. |
| `/api/cron/admin-digest` | `POST` | `CRON_SECRET` Bearer or Admin | Sends ONE coalesced 30-min Admin Digest email covering new pending `lyricCorrections` + new `appFeedback` reports (`<= 48/day`, protected by a 90/day Resend free-tier guard in `email.ts`). |
| `/api/sketches` | `GET` | Public (`?v={rev}` → `immutable` 1y CDN, `ETag`/`304`) | Lists merged built-in (14) + active R2 / Cloud Storage / local custom sketches with single-flight dedup and cache-busted asset URLs. |
| `/api/sketches/asset` | `GET` | Public | Redirects (`302`, `s-maxage=86400`) to Cloudflare R2 `sketches/` when configured, or streams custom light/dark PNG sketch masks from Firebase Storage / local `public/images/sketch/`. |
| `/api/admin/sketches` | `GET`, `POST`, `PATCH`, `DELETE` | Admin | Lists, uploads/converts (`sketch-converter.ts` border-melted masks with zero-buffer `413` pre-checks), renames, toggles active state, and deletes custom Swami sketches across R2 + GCS (`ifGenerationMatch`). |
| `/api/health` | `GET` | Public (zero-I/O, `Cache-Control: no-store`) | Returns lightweight readiness `{ ok: true, cloudConfigured }` without blocking on Firestore/disk catalog reads. |
| `/api/local-audio` | `GET` | Local dev only (`LOCAL_ARCHIVE_ENABLED=true`) | HTTP `Range`-capable MP3 streaming restricted to allowlisted local archive directories. |
| `/api/uploaded-audio/sign` | `POST` | Auth (`15/15m` per UID) or `x-bhajami-universal-sairam: 1` (`5/15m` per IP + Turnstile) | Issues a 15-min GCS V4 Signed `PUT` URL directly into `pending-audio/` (`1 KB..15 MB`, MIME locked, 0 MB Cloud Run RAM), returning `{ mode: 'proxy' }` in local/E2E mode. |
| `/api/uploaded-audio` | `GET`, `POST` | POST: Auth (`15/15m` per UID) or `x-bhajami-universal-sairam: 1` (`3/hr/IP` legacy proxy); GET: Public (`X-Content-Type-Options: nosniff`) | Zero-RAM `busboy` streaming proxy (`<= 10 MB`, 64-byte magic-byte sniffer → GCS `pending-audio/` quarantine or local disk). On Admin approval, `promotePendingAudioOnApproval` verifies magic bytes via 64-byte Range read and copies to immutable R2 `cdn.bhajamisai.app/community-audio/`. `GET` bridges with `302` (`s-maxage=86400`) to R2 for approved audio, `302` (`private, no-store`) to 15-min signed GCS URL for quarantined previews, or HTTP `206` streams locally. |

---

## 7. Mobile Application (`apps/mobile` — Expo 52 / React Native 0.76)

- **Startup, Version-Skip & LRU Cache**: `BhajamiSplashOverlay.tsx` runs a multilingual wordmark animation (`splash-sequence.ts`) while `fetchCloudCatalogIndex()` (`cloud-catalog.ts`) checks `catalogMeta/latest`, skips redundant `catalogIndexShards` downloads when AsyncStorage matches `version` & `totalBhajans`, and reads/writes up to `100` full `Bhajan` docs in a persistent AsyncStorage LRU (`mobile-storage.ts`), falling back cleanly to bundled `catalog-index.v1.json`.
- **Unified Auth, Themes, Slideshow & Sai Centers**:
  - `mobile-firebase.ts` (Firebase JS SDK `v11` with AsyncStorage persistence, `authDomain: "bhajamisai.app"`) & `AccountModal.tsx` power Google/Email Sign-In, favorites delta sync, synced practice preferences, signed-in gating for **Liked** / **Recently Played**, and the `"Sairam, <first_name>!"` / `"Sairam !!"` greeting. Tapping the theme-matched `BRAND_ICON_ASSETS[theme.brandIcon]` `bhaJamISai` header lockup (`App.tsx`) opens a native dropdown menu (`About Us` modal, `Contact Us` → `mailto:admin@bhajamisai.app`, `Privacy Policy`). Home renders a compact single-row header, floating pill bottom bar, and a **4-row multi-select Radio filter picker** (`buildStreamQueue` OR-within-row / AND-across-rows, live `Radio (N)` match count + `Clear` bar, top `Radio` pill launcher); Stream & Liked views implement the Option 3 **"Lyrics-First Practice Console"** layout.
  - `ThemePickerModal.tsx` exposes all 12 devotional palettes (guest default `stillness-minimal`) with `System` / explicit overrides and 4-dot swatch previews.
  - `SlideshowModal.tsx` + `RecordingVersionsModal.tsx` (`mode="modal"` on Stream/Mini-Dock, `mode="inline"` inside `SlideshowModal`) + `SketchBackdrop.tsx` (`page` / `projector` / `projector-direct` variants) + track-row quick-project triggers + `mobile-setlists.ts` mirror Web's big-lyrics view; compact mobile viewports lock directly to **landscape picture-left / auto-fitted lyrics-right presentation** (`resolveMobileProjectorViewport`, removing the background sketch and 1/3 metadata rail inside mobile Slideshow), while tablet/wide viewports keep full dual-pane layout.
  - `CentersModal.tsx` + `mobile-centers.ts` connect via `getMobileFirebaseIdToken()` to `/api/centers/*` for Center registration requests, Login Inbox invites/removal notifications, 3-tier member roles + Coordinator self-handover, phonetic/unlisted bhajan sign-ups with custom lyrics/dual key picker, Devotional Flow + Auto-Arrange, Manual/Guest slots, private 1-on-1 slot coordination sub-modal, Submit to Catalog, all-members `in_progress` Live Follow-Along, and 1-click launching into silent Session Deck `SlideshowModal` (`sessionMode`, bottom-right `Next: Title · Singer · Key`, Lineup/Alternate drawer, native `Share.share`).
- **RN Web Compatibility Guards**: Avoids JSX `pointerEvents=` props (using `style.pointerEvents`), uses `boxShadow`/`textShadow` on `Platform.OS === 'web'`, and sets `useNativeDriver: Platform.OS !== 'web'` across animations (`mobile-catalog.test.ts` enforces these statically).
- **LAN API Resolution (`resolveDefaultApiBase`)**: Uses `EXPO_PUBLIC_API_BASE_URL` if set, otherwise auto-resolves the Metro bundler host (`bundleScriptUrl` IP at `:3000`), Web `location.hostname:3000`, or Android emulator bridge (`10.0.2.2:3000`).
- **Concurrency-Safe Audio (`SingleActiveAudioController` in `audio-controller.ts`)**:
  - Uses a monotonic `opToken` plus an active `trackedSounds` registry and serialized async teardown (`safeStopAndUnload`) so rapid track skips, play/pause double-taps, mid-load stops, MP3 ↔ YouTube switches, or stale `didJustFinish` callbacks can never leave two `Audio.Sound` instances playing simultaneously.
  - `MobileYouTubePlayer.tsx` embeds YouTube IFrame Player API with `enablejsapi: 1`, `origin`, and `isReady` lifecycle guards prior to calling `pauseVideo` / `stopVideo`.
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
| `sync_youtube.py` | Ingests SSS Bhajans & Prasanthi Mandir Live videos/chapters via YouTube Data API (`youtubeVideos` provenance, `embeddable` check, `ambiguous_long >6.5m` tagging, `Lyrics & Meaning` + `Meaning:` extraction, title cleanup & headless stub title backfill). |
| `classify_special_tracks.py` | Classifies `instrumental`, `karaoke`, and `special` channel tracks and repairs truncated YouTube titles. |
| `normalize_legacy_youtube_docs.py` | Idempotently upgrades legacy `yt_*` Firestore docs to canonical `lyricsSets`, cleaned titles, and recording schemas. |
| `enrich_missing_lyrics.py` | Multi-source reconciliation & enrichment for vocal bhajans with missing lyrics (including headless `youtube_prasanthi_mandir_live` stubs): extracts YouTube `Lyrics`/`Meaning` from `youtubeVideos` & batched YouTube Data API v3 (plus opt-in HTTP 429-circuit-broken watch fallback), discovers SSS Bhajans YouTube matches by Indic lyrics proximity, merges high-proximity matches into canonical Sai Rhythms / SSSMC records promoting SSS Media Centre (`sssmediacentre_bhajan_a_day`, `youtube_sss_bhajans`) to default while keeping all versions in `recordings`, and hydrates distinct new bhajans in-place. |
| `transliterate_bhajans.py` | Normalizes mislabeled Roman-in-Indic `lyricsSets` and transliterates all Indian-language Roman bhajans (`--mode sanskrit_hindi` — Sanskrit, Hindi, Tamil, Telugu, Kannada, Malayalam, Marathi, Gujarati, Punjabi, Bengali, Assamese, Odia — preserving English/Spanish/Japanese exclusions) to canonical Devanagari (`PROMPT_SCHEMA_VERSION = "v2"`, saving regional Indic results as `language: "Devanagari"` so downstream scripts derive cleanly) and Japanese Romaji bhajans (`--mode japanese`, or `--mode all`) to Kanji+Kana (`日本語`) via `google-genai` **`gemini-3.8-flash`** (`thinking_level="medium"`, `service_tier="flex"` 50% batch discount, omitting `response_mime_type` to stay on GA `v1`). Verifies outputs by line count, Unicode ratio (`>= 70%` Devanagari / `>= 40%` Japanese), and round-trip `phonetics.py` similarity (`>= 0.80` for Devanagari via refined `_normalize_roundtrip_for_verify` preserving `रू`=`ruu` alongside `jny`/`gy`→`gn`, `ey\b`→`e`, `\bomk`→`onk`, `sam([rvsh])`→`san\1`). Persists `sourceHash` on both approved `ai_transliterated` sets and rejected `translitRejected[script]` entries (`--retry-rejected` override) to prevent wasted daily retries, enforces a billing/quota circuit breaker (`_is_hard_quota_error` detecting HTTP `402` / `payment_required` / depleted credits + `429` with `--fail-on-quota` exit code `2`), and preserves `source: 'curated'` overrides across Sai Rhythms crawls & Admin edits. |
| `check_duplicates.py` | Compares newly ingested/unverified records against the corpus using `phonetics.py` (with recording-label fallback for headless stubs), staging `needs_verification` candidates. |
| `auto_resolve_duplicates.py` | Deterministic & curated heuristic duplicate resolver (`--apply --publish-firestore --max-writes 2500`), cross-language N-way `relatedLanguageVersions` linker, Anjaneya -> Hanuman normalizer, and Prasanthi Mandir schedule footer stripper. |
| `index_builder.py` | Compiles slim `BhajanIndexEntry` docs (normalizing canonical `tempo`), packs `<= 345 KB` shards, computes `CatalogStats` (including `missingTempoCount`), and publishes `catalogMeta/latest` + `packages/shared/data/catalog-index.v1.json`. |
| `build_catalog.py` | Rebuilds local offline fallback catalog JSON from pipeline outputs. |

### Safety Gates in `auto_resolve_duplicates.py`
- Never auto-merge documents with conflicting non-ignored ragas (`different_raga`).
- Never auto-merge a 1-line namavali with a multi-stanza bhajan unless explicit repetition notation (`(4)`) proves equivalence.
- Never auto-merge shared-recording candidates when lyrics overlap `< 0.40` (routes false positives to `doNotMergePairs`).
- Preserves admin-verified `bhajamiOverride: true` lyrics/metadata and respects `doNotMergePairs` symmetrically.
- Runs once daily at off-peak UTC via [daily-catalog-sync.yml](.github/workflows/daily-catalog-sync.yml) (`cron: '37 7 * * *'`, avoiding `:00`/`:15` GitHub Actions queue congestion) under `concurrency: { group: daily-catalog-sync, cancel-in-progress: false }` — running `enrich_missing_lyrics.py` (`--source firestore --apply --publish-firestore --search-sss-youtube`), `transliterate_bhajans.py` (`set -o pipefail`, `--service-tier flex`, `--thinking-level medium`, `--fail-on-quota`), duplicate checking, and shard rebuilding — plus supports on-demand `workflow_dispatch` inputs (`skip_sairhythms`, `run_youtube`, `run_sssmediacentre`, `run_enrich_missing_lyrics`, `run_transliterate_bhajans`, `transliterate_limit`, `transliterate_model`, `transliterate_bhajan_ids`, `run_duplicate_check`, `run_auto_resolve_duplicates`, `classify_special_tracks`, `normalize_legacy_youtube`).

---

## 9. Deployment, Observability & Test Matrix

- **Web Hosting (`https://bhajamisai.app`, `apphosting.yaml`, `firebase.json`, `package.json`, `apps/web/package.json`)**: Live Firebase App Hosting backend `bhajami-web` (`us-central1`, `1` vCPU, `1024 MiB`, `minInstances: 0`, `concurrency: 80`, `maxInstances: 100`), deploying from monorepo `rootDir: "."` using root `"apphosting:build"` (avoiding `scripts.buildCommand` in `apphosting.yaml`, which causes the buildpack to strip `"workspaces"`), Cloud Run `$PORT` binding (`-p ${PORT:-3000}`), and Secret Manager bindings for `NEXT_PUBLIC_FIREBASE_*`, `FIREBASE_SERVICE_ACCOUNT_JSON`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`, and `GEMINI_API_KEY` (`availability: [RUNTIME]`). Custom domain `bhajamisai.app` is connected via Cloudflare DNS (`DNS only`) with Google-managed SSL (`CERT_ACTIVE`), Cloudflare Email Routing forwarding `admin@bhajamisai.app`, Gmail Send-Mail-As delivering moderation replies from `admin@bhajamisai.app`, and `/__/auth/*` proxying directly for Firebase Auth.
- **Mobile Builds (`apps/mobile/eas.json`)**: Expo EAS profiles (`development`, `preview` internal APK/IPA, `production` AAB/App Store with remote `autoIncrement`).
- **Structured Logging (`apps/web/src/lib/logger.ts`)**: Single-line JSON logs (`ts`, `level`, `route`, `errCode`, `httpStatus`, `docPath`, `message`) safe for PII/secret exclusion.
- **Verification Suites**:
  - `npm run test:phonetics`: TS (`packages/shared/tests/phonetics.test.ts`) + Python (`tools/catalog-pipeline/test_phonetics.py`) Module 0 golden parity (`100+` vectors).
  - `npm run test:search`: Indic transliteration, unified search, boolean AND/OR, bidirectional raga equivalence, 6-level canonical tempo, Same-Raga gating, full-lyrics indexing, and 30-min cooldown shard patcher (`search.test.ts` + `catalog-index-sync.test.ts`).
  - `npm run test:recommendations`: Same-raga recommendations, recording priority tiers, vocal isolation, multi-select `buildStreamQueue` OR-within-row / AND-across-rows filters, and temporary playlists (`recommendations.test.ts`).
  - `npm run test:themes`: 12 devotional palettes contrast, 14 sketch IDs + non-repeat picker, `withHexAlpha`, & platform resolver (`themes.test.ts`).
  - `npm run test:queue`: Play Next, Add to Queue, queue advancement, prefetch selection, recently played (`queue.test.ts`).
  - `npm run test:user-prefs`: Offline favorite delta queue, cross-device unlike safety, preference merge, script/pitch selection & 11-script registry (`user-prefs.test.ts`).
  - `npm run test:scripts`: Deterministic Devanagari-to-8-Indic-script (`indic-script-convert.test.ts`) and Romaji-to-Japanese-Kana (`japanese-script-convert.test.ts`) conversion, mislabeled ASCII script normalization, and curated-override resolution.
  - `npm run test:setlists`: Rule-compliant setlist projection, custom/unlisted lyrics slide building, auto projector font sizing, dual-script pairing, `Next: Title · Singer · Key` formatting, share URL builders, and `BroadcastChannel` slide state (`setlists.test.ts`).
  - `npm run test:centers`: Zero-PII choir labels, 3-tier center role helpers, dual Pancham/Western key formatting, `validateSlotClaim` (incl. unlisted `bhajanId: null`), mid-window duplicate toggle, quota freeing, devotional flow analysis & auto-arrange, alternate projection, and WhatsApp-ready lineup summary (`centers.test.ts`).
  - `npm run test:phase3`: Server `/api/centers/*` Bearer `401`/`403` enforcement, Center registration requests -> Website Admin approval, coordinator self-handover, email-linked Bhajan Team Admin invites + removal next-login notifications, private 1-on-1 slot thread isolation + `accept_key`, case-by-case catalog promotion, shareable sessions (`view`/`comment`/same-center `canEdit`), `in_progress` live slot updates, and shared playlist APIs (`centers-and-signups.test.ts`).
  - `npm run test:phase1`: Missing-field calculation, no-PII daily activity ring buffer, and API auth / Phase 1 security, rate-limit, Turnstile, feedback, cron flush & SHA-256 indexHash parity contracts (`missing-fields.test.ts` + `activity-log.test.ts` + `api-auth-contracts.test.ts`).
  - `npm run test:phase5`: Isolated HTTP port `3099` curation workflows, YouTube CSS/TOS invariants, Admin UI hook regression guards (`curation-and-playback.test.ts`), and Admin Metrics GA4/cache + App Feedback triage API contracts (`phase5-metrics-feedback.test.ts`).
  - `npm --prefix apps/mobile run typecheck` & `npm run test:mobile`: Mobile `0.2.0` TypeScript typecheck, R2 CDN-first catalog/deva/bhajan loading (`0` Firestore boot reads), `expo-file-system` 80-item LRU + surgical `changedBhajanIds` eviction, lazy offline fallback, cloud shard fallback, slugAlias lookup, playback resolution, LAN URL discovery, responsive mini-dock layout, RN Web / YouTube lifecycle static checks, CDN live-session `ETag`/`304` polling, and `SingleActiveAudioController` race tests (`mobile-catalog.test.ts`).
  - `python3 -m unittest discover -s tools/catalog-pipeline -p 'test_*.py'`: Full crawler, YouTube classifier, SSS Media Centre parser, phonetics, transliterator (`test_transliterate_bhajans.py`), duplicate resolver, and daily signed-in metrics rollup (`test_rollup_admin_metrics.py`) suite.
  - `npm run test:e2e` (`tests/e2e/`, [playwright.config.ts](playwright.config.ts)): Playwright Chromium E2E + Visual Golden Baseline suite (`P0-1..10`, `P0-AUTH-1..4`, `P0-ADMIN-1`, `P1-1..13`, plus `test:e2e:burst`) across Desktop (`1440×900`) and Mobile Web (`390×844` / `360×800`) in Light & Dark themes against deterministic local production builds (`DISABLE_CLOUD_FIRESTORE_SYNC=1`, double-gated `NEXT_PUBLIC_E2E_LOCAL_AUTH=1` in `e2e-local-auth.ts`, seeded `.playwright-data/`), verifying ISR App Shell (`<120 KB`), immutable CDN headers, strict CSP/COOP/HSTS headers, sandboxed `<iframe sandbox="">` Admin Outbox, `App Feedback` modal + activity log, Admin Metrics Dashboard & Feedback Triage tabs, signed-in Home `My Playlists` creation/rename/add-to-playlist builder, shared-link state restoration (`script`, `dual`, `ratio`, `meaning`, `t`, `rec`, `i`, `play`) + honest YouTube autoplay-block prompt, Regular/Admin role isolation, `0` `pageerror`, `0` `console.error`, `0` CSP violations, `0` broken images/sketches, and `tests/e2e/__snapshots__/`. See [docs/scale-security-master-plan.md](docs/scale-security-master-plan.md) for the Phase 0–5 100k-user Scale, Security, App Feedback & Admin Metrics roadmap.
