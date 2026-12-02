# bhaJami Pre-Launch Handoff 3

> Complete continuation context for picking up feature development seamlessly in a fresh conversation. See [LDD.md](./LDD.md) for full architecture/code internals and [README.md](./README.md) for local setup and commands.

---

## 1. Repository, Deployment & Conversation Lineage

- **Workspace root**: `/Users/chax/.gemini/antigravity/scratch/bhajami`
- **GitHub**: `https://github.com/eezyal/bhajami.git` (`main` branch; latest commit after `83a4686` includes all Conversation 4 work cleanly pushed: 12 Devotional Themes, 14-sketch monochrome light/dark chiaroscuro mask gallery, calibrated contrast + slab translucency, Projector `REQUEST_STATE` sync & landscape right-stage centering, unified `RecordingVersionsModal` across Stream/Minimized/Projector on Web & Mobile, Phases 1–3, automated missing-lyrics pipeline, and living docs)
- **Firebase project**: `saibhajanverse` (`.firebaserc`, App Hosting backend `bhajami-web` configured in `firebase.json` & `apphosting.yaml`)
- **Live Rules State**: Updated [firestore.rules](./firestore.rules) covering Phase 1–3 (`preferredPitchVoice`, `choirDisplayName`, `recentlyPlayed <= 30`, `users/{uid}/setlists`, `centers/{centerId}` + subcollections, `homeCenterId`, client-immutable `centerIds`) is **deployed live** on `saibhajanverse`.
- **Local dev environment**:
  - `apps/web/.env.local` has Firebase Web config (`NEXT_PUBLIC_FIREBASE_*`) without a local service account file (`GOOGLE_APPLICATION_CREDENTIALS`). Server `/api/centers/*` falls back to local `centers-store.json` (`BHAJAMI_DATA_DIR`) when no Admin service account exists locally, and uses Firestore `runTransaction()` in Cloud environments with Admin credentials.
  - `apps/mobile/.env.local` (gitignored) holds `EXPO_PUBLIC_FIREBASE_*` keys for Mobile Firebase v11 Auth & Cloud Firestore sync.
- **Conversation chain**:
  - Prior handoffs: [HANDOFF.md](./HANDOFF.md), [handoff-2.md](./handoff-2.md)
  - Conversation 1: `conversation://a29845f2-b154-4b13-8d94-6a331f53689e`
  - Conversation 2: `conversation://5d2c941c-abbc-49e1-9f4c-14839f77dd5c`
  - Conversation 3: `conversation://efaba49e-9897-432c-8bb9-9fdadf0d82a9`
  - Conversation 4 (current): `conversation://7edfdc96-cbf0-48fc-a905-29a165675882`

---

## 2. Verified Live Cloud Firestore State (`catalogMeta/latest`)

Verified live via Firestore REST after `2671aa4` (`daily-catalog-sync.yml` run `46951370221` executed `enrich_missing_lyrics.py`, `check_duplicates.py`, `auto_resolve_duplicates.py`, and `index_builder.py` on `2026-12-02T19:25:59Z`):

- **Manifest version**: **`v52`** (`3,486` total catalog entries)
- **Live `stats`**:
  - `verifiedSaiRhythmsCount`: **`3,275`** · `youtubeVideosCount`: **`1,448`** · `bhajanDownloaderCount`: **`377`**
  - `missingLyricsCount`: **`9`** (dropped from **`156`** -> **`9`**, a **94.2%** reduction)
  - `needsVerificationCount`: **`7`** · `missingTempoCount`: **`3`**

---

## 3. Work Completed in Conversation 3 (`71c3c7b` → `fc46100`)

1. **Duplicate Clearance & Phonetics Hardening (`71c3c7b`, `97bc241`, `c8ae79b`)**:
   - Raised `keep_distinct` difference-explanation limit to `1,000` characters across Web UI, `/api/admin/curation`, and `curation-store.ts`.
   - Undid accidental alias merge for `"Vayu Kumara Vanara Veera"` and tightened cross-title match gating in `auto_resolve_duplicates.py` so same-deity/different-bhajan titles (like `"Subrahmanyam..."`) stay cleanly resolved without recurring in the Admin Doubt Queue.
   - Stripped Prasanthi Mandir promo/schedule footers cleanly.
   - Added Indic phonetic equivalence `"mey" = "may" = "mei" = "mein"` (`"mei"`) in [indic-phonetics.json](./packages/shared/data/indic-phonetics.json) across both search and TS/Python duplicate scoring.
2. **Mobile Minimized Dock & Concurrent Audio Race Fix (`4757ebb`, `6f7d9cf`)**:
   - Added `resolveMiniDockLayout()` (`ultra_compact`, `phone_portrait`, `phone_wide`, `phone_landscape`, `tablet_wide`) eliminating vertical overflow/crowding across phones, split-screen, landscape, and tablets.
   - Added `SingleActiveAudioController` (`apps/mobile/src/lib/audio-controller.ts`) + serialized WebView/Audio teardown so rapid skipping, tapping Show Lyrics, or double-tapping controls in temporary playlists can never play multiple songs simultaneously.
3. **Beat/Tala Multi-Facet Search, Strict Same-Raga Box & Full Temporary Playlists (`5d71c25`)**:
   - Added beat/tala parsing (`8_beat`/`Keherwa`/`Adi`, `6_beat`/`Dadra`, `7_beat`/`Rupak`/`Misrachapu`, `10_beat`/`Jhap Taal`), suppressed the Same-Raga suggestion box for all generic browse/facet/intent queries, and added **"Play as Playlist (N)"** on both main results and Same-Raga suggestion results (passing `allMatchedEntries` / `allRagaProximityEntries` instead of truncated display slices).
4. **Boolean `and` / `or` Search, Bidirectional Raga Equivalence & 6-Level Canonical Speed/Cadence (`674b296`, `fc46100`)**:
   - Added 2-level AND-of-ORs facet query parser (`"japanese and 7 beat"`, `"devi and mohanam"`, `"devi or krishna"`, `"devi or krishna in mohanam"`, `"slow or medium devi"`).
   - Built bidirectional 1-hop `ragaEquivalents` graph across paired ragas (excluding `Misra ...`), stripping `Major and Minor (...)` wrappers so `"devi and mohanam"`, `"devi mohanam/bhoop"`, `"devi mohanam"`, and `"devi bhoop"` return identical matches.
   - Added `CanonicalTempoValue` (`Slow`, `Medium Slow`, `Medium`, `Medium Fast`, `Fast`, `Very Fast` with `Third Speed -> Very Fast`, `Medium, Slow -> Medium Slow`), search indexing & UI display, and the Admin **Tempo / Cadence** workbench (`S`, `MS`, `M`, `MF`, `F`, `VF` quick buttons, lazy `▶ Listen` preview, batch `"Default Remaining (N) to Medium"`, `"Sync Search Index Now"`, and `>= 150` pending ID auto-flush).

---

## 3B. Work Completed in Conversation 4 (`0e5b481` → Clean `main` Push)

1. **Full-Lyrics Search Indexing (`0e5b481`, `v50`) + Audio & RN Web Cleanup**:
   - Indexed deduplicated full-bhajan stanza lyrics beyond line 2 in `tools/catalog-pipeline/index_builder.py`, rebuilt live Firestore shards to `v50` (`9` shards).
   - Fixed Mobile RN Web deprecation warnings (`style.pointerEvents`, `boxShadow`/`textShadow`, `Platform.OS !== 'web'` for `useNativeDriver`) and guarded `MobileYouTubePlayer.tsx` (`enablejsapi: 1`, `origin`, `isReady` teardown guard).
2. **12 Devotional Themes, 14-Sketch Dual Light/Dark Chiaroscuro Mask Backdrop, Contrast Tuning, Multi-Version Switcher & Queue (`packages/shared/src/themes.ts`, `queue.ts`)**:
   - Added 12 WCAG AA devotional themes (`8` light, `4` dark — including **Prashanthi Home · Dawn/Dusk** and **Human Values · Dawn/Dusk**) plus `DEVOTIONAL_SKETCH_IDS` (14 portraits), `pickRandomSketchId()`, `withHexAlpha()`, and `sketchInk` / `sketchOpacity` tokens (`0.39–0.40` page contrast, `0.43–0.45` projector, `0.34–0.36` / `0.72×` landscape right stage). Generated 14 monochrome black graphite pencil portraits (`tools/design/sketches-black/`) and compiled 28 compact single-channel alpha masks (`14` light `mask-*.png` stroke masks + `14` Apple-Vision-segmented positive chiaroscuro `mask-dark-*.png` masks so dark themes glow warmly without photo-negative inversion) via [generate_theme_sketches.swift](./tools/design/generate_theme_sketches.swift) into Web `apps/web/public/images/sketch/` (`body::before`, `.slideshow-overlay::before`, `.slideshow-landscape-main::before`, `.projector-viewport::before` with `position: absolute; z-index: 0`, BroadcastChannel `REQUEST_STATE` + `sketchId` sync, `.projector-ready`, and `forced-colors` / blackout guards) and Mobile `apps/mobile/assets/sketch/` (`SKETCH_MASK_ASSETS` / `SKETCH_DARK_MASK_ASSETS` + `SketchBackdrop.tsx`), randomly picked on every fresh load without consecutive repeats, clearly visible behind opened bhajan cards (`68–72%` Web / `66–78%` Mobile) and `40%` projector cards (`44%` on Human Values) while keeping lyrics sharp and readable.
   - Added `+ Next` / `+ Queue` playback queue (`queue.ts`), Recently Played strip, Stream filters (Language, Deity, Raga, Beat/Tala, Tempo), and unified `RecordingVersionsModal` (`♫ Versions (idx/N)` / `♫ idx/N`) across Full Stream header, Minimized Player dock & metadata chip, and Slideshow/Projector views on both Web (`selectedStreamRecording` lifted into `JamStudioClient.tsx`) & Mobile (`mode="inline"` inside Mobile `SlideshowModal` so iOS never stacks nested `<Modal>`s).
3. **Phase 1 — Unified Auth, Account Sheet, Greeting & Cache Optimizations**:
   - Added Firebase v11 Auth & `AccountModal` on Mobile (`mobile-firebase.ts`, `metro.config.js`, gitignored `apps/mobile/.env.local`), header avatar pill, `"Sairam, <first_name>!"` greeting, `users/{uid}` synced preferences (`user-prefs.ts` offline favorite delta queue so unlikes stay deleted), Web SSR TTL/LRU cache (`catalog-store.ts`), Mobile boot version-skip (`cloud-catalog.ts`) + persistent 100-item `Bhajan` LRU (`mobile-storage.ts`). `mediaMode` (`audio` vs `video`) stays strictly local per device.
4. **Phase 2 — Quick-Project, Multi-Song Slideshow, Dual-Screen Projector & Saved Setlists**:
   - Created `packages/shared/src/setlists.ts`, Web `SlideshowOverlay.tsx` + `/slideshow/projector` (`BroadcastChannel('bhajami_slideshow_v1')`), Mobile `SlideshowModal.tsx`, track-row Quick-Project triggers, and owner-only `users/{uid}/setlists/{id}` persistence (`user-setlists.ts`, `mobile-setlists.ts`).
5. **Phase 3 — Admin-Created Sai Centers & Candidate-Pool Sign-Ups → Slideshow**:
   - Deployed Phase 3 [firestore.rules](./firestore.rules) live (`isActiveCenterMember`, `isCenterCoordinator`, `allow write: if false;` under `centers/*`, client-immutable `centerIds`).
   - Built [centers.ts](./packages/shared/src/centers.ts), [center-auth.ts](./apps/web/src/lib/center-auth.ts), [center-store.ts](./apps/web/src/lib/center-store.ts), 6 `/api/centers/*` endpoints, Web [CentersView.tsx](./apps/web/src/components/CentersView.tsx), and Mobile [CentersModal.tsx](./apps/mobile/src/components/CentersModal.tsx).
   - Enforces `preventDuplicateBhajan: false` default (toggleable mid-window while keeping existing candidates), `maxSlotsPerSinger: 2` default (quota freed on `'alternate'`/`'withdrawn'`), `isLeadSinger: true` default, zero-PII rosters, and 1-click **Open Session in Slideshow** carrying `Lead: <singerLabel>` and `Pitch: <customPitch>`.
6. **Cross-Device Recently Played Sync, Minimized Dock Flash & Continuous Playlist Projector**:
   - Syncs bounded `recentlyPlayed` history (`<= 20`) onto `users/{uid}` across Web & Mobile (`mergeRecentlyPlayedIds` in `queue.ts`), pulling fresh cross-device updates on tab focus, app foreground (`AppState`), Header `Sync`, and `AccountModal`/`AuthDialog` Sync Now.
   - Tapping an already-active bhajan from Home/"Jump Back In" while minimized flashes the minimized player dock (`bhajami-mini-dock-flash` on Web, animated accent border + tint overlay on Mobile) and resumes playback automatically if paused.
   - Added quick-expand **`⛶` / `Projector`** triggers beside `Hide Lyrics` in Mobile's minimized dock and beside the `Verse Size` slider in Web/Mobile Stream lyrics, with `followStream` continuous playlist/stream tracking so natural auto-advance and Prev/Next remain in projector mode until exited.
7. **Responsive Portrait & Landscape 1/3 + 2/3 Projector Layout (`resolveSlideshowLayout`)**:
   - Fixed vertical center-clipping on scroll in both Mobile (`SlideshowModal.tsx`) and Web (`SlideshowOverlay.tsx` + `globals.css`) using flex spacers / `margin-block: auto`.
   - Added `resolveSlideshowLayout(...)` and wrapped-line `computeAutoProjectorFontSize(...)` in `packages/shared/src/setlists.ts` so landscape (`vw > vh && vw >= 500`) renders a collapsible (`«` / `☰`) **1/3 left rail** (close, offline pill, script/Auto/A-/A+/Meaning/Blackout, Prev/Play/Next, metadata pills, and Meaning below controls) beside a **2/3+ right canvas** dedicated to huge auto-fitted lyrics (`20–54px`), while portrait and narrow split-screen (`< 500px`) stack cleanly.
8. **Full Missing-Lyrics Admin Queue, Anonymous "Universal Sairam" Suggestions & Guest Greeting**:
   - Fixed the `Missing Lyrics (156)` discrepancy in `curation-store.ts` (`collectMissingLyricsEntriesCloud` / `listMissingLyricsCloudPage`) so all shard-flagged vocal bhajans (`156`, paginated + searchable) appear in `/admin/corrections` alongside **`↻ Scan All Missing Lyrics`** (`rescan_missing_lyrics`) and Script/Tempo/Meaning inputs.
   - Added `isPlaceholderLyricsSet` / `filterAuthenticLyricsSets` (`packages/shared/src/missing-fields.ts`) and applied across Web & Mobile catalog parsers so synthetic `"Roman (Title Seed)"` / `"awaiting Sai Rhythms"` lines never mask missing lyrics.
   - Deployed updated [firestore.rules](./firestore.rules) (`isValidUniversalSairamCreate`) and updated `POST /api/corrections`, `StreamRadioView.tsx`, `SuggestCorrectionDialog.tsx`, and Mobile [SuggestLyricsModal.tsx](./apps/mobile/src/components/SuggestLyricsModal.tsx) with **`Suggest Lyrics`** buttons right inside lyrics panels so even signed-out users can submit lyrics as **`"Universal Sairam"`** (anonymous) into the Admin Queue.
   - Updated `formatDevotionalGreeting` and Web/Mobile Home banners to greet signed-out visitors with **`Sairam !!`**.
9. **Multi-Source Missing-Lyrics Reconciliation & Enrichment Pipeline (`enrich_missing_lyrics.py` — Committed `2671aa4`, Executed Live in CI Run `46951370221`)**:
   - **Root-Cause Diagnosis**: `147 / 156` missing-lyrics vocal entries were headless `youtube_prasanthi_mandir_live` stubs (`title: null`, `metadataSource: null`, `bhajamiOverride: true`) that were skipped by `check_duplicates.py` (`prepare_bhajan` lacked recording-label fallback) and `auto_resolve_duplicates.py` (`MANUAL:source_missing_lyrics`).
   - Built [enrich_missing_lyrics.py](./tools/catalog-pipeline/enrich_missing_lyrics.py) + [test_enrich_missing_lyrics.py](./tools/catalog-pipeline/test_enrich_missing_lyrics.py) (`10` unit tests; `58/58` Python pipeline tests passing), enhanced [sync_youtube.py](./tools/catalog-pipeline/sync_youtube.py) (`Lyrics & Meaning` + `Meaning:` parsing & headless stub backfill) and [check_duplicates.py](./tools/catalog-pipeline/check_duplicates.py) (`_derive_fallback_title`), and wired `run_enrich_missing_lyrics` into [daily-catalog-sync.yml](./.github/workflows/daily-catalog-sync.yml).
   - **Live Cloud Firestore Run (`46951370221` -> `v52`)**: Scanned **`156`** missing-lyrics vocal entries (`147` headless stubs); fetched **`153`** YouTube descriptions (`147` with valid lyrics via `youtubeVideos` + YouTube Data API v3, zero HTTP 429s); executed **`428` Firestore writes**: **`136` `AUTO_MERGE_TO_CATALOG`** (promoting SSS Media Centre `sssmediacentre_bhajan_a_day` / `youtube_sss_bhajans` to `defaultRecordingId` / `isDefault: true` while keeping Sai Rhythms & Prasanthi Mandir Live in `recordings`, e.g., `allah-eshwar-ek-hi-nam -> allah-eshwar-ek-hi-naam`), **`1` `HYDRATE_IN_PLACE`**, **`10` `HYDRATE_AND_QUEUE_REVIEW`**, and **`9` `REPAIR_STUB_QUEUE_MANUAL`**. Plus **`13` `AUTO_MERGE`** in the subsequent `auto_resolve_duplicates.py` pass, cutting live `missingLyricsCount` from **`156` -> `9`**.

---

## 4. Planned / Upcoming Product Feature Areas (From User Discussions)

Architecture & cost plan finalized in `/Users/chax/.gemini/antigravity/brain/7edfdc96-cbf0-48fc-a905-29a165675882/account-architecture-and-cost-analysis.md`:
1. **Phase 4 — Google Forms Outreach & Coordinator-Only Sheets Sync (Next Phase)**:
   - Public Google Form URL (`publicGoogleFormUrl`, already supported in schema/UI) viewable by all active center members; linked Google Sheet URL stored strictly in Coordinator-only `centers/{centerId}/sessions/{sessionId}/private/coordinator`.
   - Apps Script submission webhook (`centers/{centerId}/private/webhook`) + BCC lead-singer email outreach respecting `isLeadSinger: true` & `emailOutreachOptIn: true` (`outreachLogs`).
2. **Rich Stream / Radio Expansion, Crowdsourced Speed Refinements & Instrumental/Karaoke Mode**:
   - Dedicated Instrumental/Karaoke toggle leveraging `trackType` (`29` instrumental, `6` karaoke), and community `SuggestCorrectionDialog` refinements for tempo/missing lyrics (`9` vocal missing-lyrics entries remaining in `v52`).
3. **AI Search Mode (Future)** & **Public Launch Polish**:
   - App Hosting deploy (`saibhajanverse`) and production EAS builds (`docs/public_launch_checklist.md`).

---

## 5. Critical Guardrails for Any Continuation Agent

1. **Test Contract Assertions in `curation-and-playback.test.ts`**:
   - Assert exact source patterns in [AdminModerationClient.tsx](./apps/web/src/components/AdminModerationClient.tsx) (`fetchedTargetIdsRef`, NO `}, [candidateTargets, selectedCurationItem])`, `renderInlineCurationNotice`, `getCurrentFirebaseIdToken(true)`), [StreamRadioView.tsx](./apps/web/src/components/StreamRadioView.tsx), [App.tsx](./apps/mobile/App.tsx), and [globals.css](./apps/web/src/app/globals.css) (`.btn:disabled`, `.curation-inline-alert`, `.yt-player-frame`). Always run `npm run test:phase5` after UI/CSS edits.
2. **`firestore.rules` Complexity Limit**:
   - Cloud Firestore enforces a strict 1,000-expression limit. Use the specialist `firestore-rules-author` subagent for any rules change and deploy cleanly with `firebase-tools`.
3. **No Accidental Untracked Commits**:
   - `apps/web/data/duplicate-clearance-log.jsonl`, `apps/web/.env.local`, and `apps/mobile/.env.local` live locally and must never be committed.
4. **RN Web Compatibility Static Guard**:
   - `apps/mobile/tests/mobile-catalog.test.ts` statically rejects deprecated `pointerEvents=` JSX props and unguarded `useNativeDriver: true` in `apps/mobile`. Keep `useNativeDriver: Platform.OS !== 'web'` and `style.pointerEvents`.
5. **Mandatory Documentation Sync**:
   - Per `.agents/rules/AGENTS.md`, always update `README.md`, `LDD.md`, and `HANDOFF-3.md` whenever features, APIs, schemas, rules, or test suites change.
6. **Preserve Running `next dev` State During Build Checks**:
   - Always test production builds with:
     ```bash
     NEXT_DIST_DIR=.next-verify npm run build && rm -rf apps/web/.next-verify && git checkout -- apps/web/tsconfig.json apps/web/next-env.d.ts
     ```
7. **Cloud REST Pagination & `no-store` Caching**:
   - Never strip `{ cache: 'no-store' }` or `pendingBhajanIds` from [firestore-rest.ts](./apps/web/src/lib/firestore-rest.ts).

---

## 6. Essential Verification & CI Commands

```bash
# Full local test suite (all 12 JS/TS + Python suites) + mobile typecheck
npm run test:centers && npm run test:phase3 && npm run test:setlists && npm run test:user-prefs && npm run test:search && npm run test:recommendations && npm run test:queue && npm run test:themes && npm run test:phonetics && npm run test:phase1 && npm run test:phase5 && npm run test:mobile && ./node_modules/.bin/tsc -p apps/mobile/tsconfig.json --noEmit && python3 -m unittest discover -s tools/catalog-pipeline -p 'test_*.py'

# Non-destructive Web production build check
NEXT_DIST_DIR=.next-verify npm run build && rm -rf apps/web/.next-verify && git checkout -- apps/web/tsconfig.json apps/web/next-env.d.ts

# Regenerate all 28 Web & Mobile light/dark sketch masks + preview sheets after adding portraits to tools/design/sketches-black/
swift tools/design/generate_theme_sketches.swift

# Rebuild cloud search shards from live Firestore docs (~45s via GitHub Actions)
gh workflow run daily-catalog-sync.yml -f skip_sairhythms=true -f run_duplicate_check=false -f run_auto_resolve_duplicates=false
```
