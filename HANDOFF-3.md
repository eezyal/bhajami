# bhaJami Pre-Launch Handoff 3

> Complete continuation context for picking up feature development seamlessly in a fresh conversation. See [LDD.md](./LDD.md) for full architecture/code internals and [README.md](./README.md) for local setup and commands.

---

## 1. Repository, Deployment & Conversation Lineage

- **Workspace root**: `/Users/chax/.gemini/antigravity/scratch/bhajami`
- **GitHub**: `https://github.com/eezyal/bhajami.git` (`main` branch; code HEAD prior to this doc commit: `fc46100`)
- **Firebase project**: `saibhajanverse` (`.firebaserc`, App Hosting backend `bhajami-web` configured in `firebase.json` & `apphosting.yaml`)
- **Local dev environment**: `.env.local` has Firebase Web config (`NEXT_PUBLIC_FIREBASE_*`) without a local service account file (`GOOGLE_APPLICATION_CREDENTIALS`). Cloud writes from local Admin UI work via Google Sign-In (`pschax@gmail.com`) forwarding a Firebase Bearer ID token to Firestore REST. Cloud CI writes use `FIREBASE_SERVICE_ACCOUNT_JSON` in GitHub Actions.
- **Conversation chain**:
  - Prior handoffs: [HANDOFF.md](./HANDOFF.md), [handoff-2.md](./handoff-2.md)
  - Conversation 1: `conversation://a29845f2-b154-4b13-8d94-6a331f53689e`
  - Conversation 2: `conversation://5d2c941c-abbc-49e1-9f4c-14839f77dd5c`
  - Conversation 3 (current): `conversation://efaba49e-9897-432c-8bb9-9fdadf0d82a9`

---

## 2. Verified Live Cloud Firestore State (`catalogMeta/latest`)

Verified live via Firestore REST on **2026-12-01 (`15:55:53Z`)** after admin bulk-defaulted all unmarked vocal bhajans to `Medium`:

- **Manifest version**: **`v48`** across **`8` shards** (`v40_shard_001` .. `v40_shard_008`, `indexHash`: `91d27c1b76acc90c`, `pendingBhajanIds: []`)
- **Total catalog items**: **`3,610`**
  - Vocal Bhajans (`trackType: "bhajan"`): **`3,557`**
  - Instrumental: **`29`**
  - Special: **`18`**
  - Karaoke: **`6`**
- **Metadata sources**:
  - `sairhythms_verified`: **`3,250`**
  - `youtube_sss_bhajans`: **`165`**
  - `community_contributed`: **`147`**
  - `youtube_prasanthi_mandir_live`: **`31`**
  - `sssmediacentre_verified`: **`13`**
  - `admin_curated`: **`4`**
- **Admin Queue Counts**:
  - `needsVerificationCount` (Duplicate Doubt Queue): **`0`**
  - `missingTempoCount` (Tempo / Cadence Queue): **`0`** (all unmarked vocal bhajans were defaulted to `Medium`; future individual speed refinements will come via crowdsourced community suggestions -> admin approval)
  - `missingLyricsCount`: **`154`**
- **Live Canonical Speed (`tempo`) Distribution across 3,610 Shards**:
  - `Slow`: **`272`**
  - `Medium Slow`: **`451`**
  - `Medium`: **`1,878`**
  - `Medium Fast`: **`747`**
  - `Fast`: **`205`**
  - `Very Fast`: **`5`**
  - Unset (`MISSING`): **`52`** (matches the `52` instrumental/special/karaoke non-vocal items excluded from tempo curation)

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

## 4. Planned / Upcoming Product Feature Areas (From User Discussions)

The user explicitly deferred these features to upcoming iterations (awaiting exact feature specs when the next conversation starts):
1. **Rich Stream / Radio Filtering (`Language`, `Deity`, `Raga`, `Beat`, `Speed`, Non-English Language Streams)**:
   - Currently other-language bhajans (Japanese, English, Spanish, etc.) are intentionally separated from default mixed/Hindi-Sanskrit streams or linked via `relatedLanguageVersions`. The user wants dedicated per-language stream capabilities and sub-filters inside Stream (deity, raga, beat/tala, cadence/speed).
2. **Crowdsourced Speed/Tempo Refinements**:
   - Because the remaining `1,005` unmarked vocal bhajans were defaulted to `Medium`, future user-submitted speed edits should flow smoothly through `SuggestCorrectionDialog` (`metadata_addition` / `tempo`) and Admin approval (`Missing` / `Correction` review) — optionally offering the 6 `CANONICAL_TEMPO_OPTIONS` selector in `SuggestCorrectionDialog` and `AdminModerationClient`.
3. **Track Taxonomy Expansion (Karaoke / Instrumental Mode)**:
   - `29` instrumental and `6` karaoke tracks are already isolated via `trackType` (`bhajan` | `instrumental` | `karaoke` | `special`) ready for a future dedicated Instrumental/Karaoke player mode.
4. **AI Search Mode (Future)**:
   - User noted search bar may gain an optional AI mode later, keeping deterministic Indic/Boolean search crisp now.
5. **Remaining `154` Missing Lyrics & Public Launch Polish**:
   - Clear remaining `missingLyricsCount: 154` items via Admin/crowdsourcing, deploy/sync App Hosting (`saibhajanverse`), and run production EAS builds (`docs/public_launch_checklist.md`).

---

## 5. Critical Guardrails for Any Continuation Agent

1. **Test Contract Assertions in `curation-and-playback.test.ts`**:
   - Assert exact source patterns in [AdminModerationClient.tsx](./apps/web/src/components/AdminModerationClient.tsx) (`fetchedTargetIdsRef`, NO `}, [candidateTargets, selectedCurationItem])`, `renderInlineCurationNotice`, `getCurrentFirebaseIdToken(true)`), [StreamRadioView.tsx](./apps/web/src/components/StreamRadioView.tsx), [App.tsx](./apps/mobile/App.tsx), and [globals.css](./apps/web/src/app/globals.css) (`.btn:disabled`, `.curation-inline-alert`, `.yt-player-frame`). Always run `npm run test:phase5` after UI/CSS edits.
2. **`firestore.rules` Complexity Limit**:
   - Cloud Firestore enforces a strict 1,000-expression limit. Use the specialist `firestore-rules-author` subagent for any rules change and deploy cleanly with `firebase-tools`.
3. **No Accidental Untracked Commits**:
   - `apps/web/data/duplicate-clearance-log.jsonl` and `apps/web/.env.local` live locally and must never be committed.
4. **Preserve Running `next dev` State During Build Checks**:
   - Always test production builds with:
     ```bash
     NEXT_DIST_DIR=.next-verify npm run build && rm -rf apps/web/.next-verify && git checkout -- apps/web/tsconfig.json apps/web/next-env.d.ts
     ```
5. **Cloud REST Pagination & `no-store` Caching**:
   - Never strip `{ cache: 'no-store' }` or `pendingBhajanIds` from [firestore-rest.ts](./apps/web/src/lib/firestore-rest.ts). Notice `apps/web/src/app/admin/corrections/page.tsx` runs dynamic SSR, and local Cloud Admin writes rely on Bearer ID tokens when `GOOGLE_APPLICATION_CREDENTIALS` is not set.

---

## 6. Essential Verification & CI Commands

```bash
# Full local test suite + mobile typecheck
npm run test:phonetics && npm run test:search && npm run test:recommendations && npm run test:phase1 && npm run test:phase5 && npm run test:mobile && ./node_modules/.bin/tsc -p apps/mobile/tsconfig.json --noEmit && python3 -m unittest discover -s tools/catalog-pipeline -p 'test_*.py'

# Non-destructive Web production build check
NEXT_DIST_DIR=.next-verify npm run build && rm -rf apps/web/.next-verify && git checkout -- apps/web/tsconfig.json apps/web/next-env.d.ts

# Rebuild cloud search shards from live Firestore docs (~45s via GitHub Actions)
gh workflow run daily-catalog-sync.yml -f skip_sairhythms=true -f run_duplicate_check=false -f run_auto_resolve_duplicates=false
```
