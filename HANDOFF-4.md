# bhaJamISai Pre-Beta & App Store Handoff 4

> Complete continuation context for picking up seamlessly in a fresh conversation focused on **Web Beta Testing (`https://bhajamisai.app`)**, **Crash / Performance / Security Audits**, and **Android & iOS App Publishing**.
> See [LDD.md](./LDD.md) for architecture/code internals, [README.md](./README.md) for local setup and commands, and [docs/public_launch_checklist.md](./docs/public_launch_checklist.md) for store release prerequisites.

---

## 1. Live Deployment, Repository & Conversation Lineage

- **Production Web URL**: **`https://bhajamisai.app`**
- **Default App Hosting URL**: `https://bhajami-web--saibhajanverse.us-central1.hosted.app`
- **Firebase Project & Backend**: `saibhajanverse` (project number `195651766853`, Blaze billing active) · Firebase App Hosting backend **`bhajami-web`** (`us-central1`, Cloud Run `1` vCPU, `1024 MiB` RAM, `minInstances: 0`, `maxInstances: 20`, `concurrency: 80`).
- **DNS & SSL (Cloudflare + Google Certificate Manager)**:
  - Domain registrar / DNS: Cloudflare (`bhajamisai.app` zone) with **`A`** (`35.219.200.10`), **`TXT`** (`fah-claim=...`), and **`_acme-challenge_...` `CNAME`** all configured as **DNS only (grey cloud)** so Google-managed SSL validates cleanly.
  - Firebase App Hosting domain state: `HOST_ACTIVE`, `OWNERSHIP_ACTIVE`, `CERT_ACTIVE`.
- **Custom Firebase Auth Domain**:
  - `authDomain` is set to **`bhajamisai.app`** across [apphosting.yaml](./apphosting.yaml), [firebase-client.ts](./apps/web/src/lib/firebase-client.ts), [mobile-firebase.ts](./apps/mobile/src/lib/mobile-firebase.ts), [firebase.json](./firebase.json), and local `.env.local` files.
  - [apps/web/next.config.ts](./apps/web/next.config.ts) proxies `/__/auth/:path*` → `https://saibhajanverse.firebaseapp.com/__/auth/:path*`.
  - [privacy/page.tsx](./apps/web/src/app/privacy/page.tsx) (`/privacy`) and [terms/page.tsx](./apps/web/src/app/terms/page.tsx) (`/terms`) are live on `https://bhajamisai.app` and linked in Google Cloud Auth Platform Branding.
- **Cloud Secret Manager Bindings (`bhajami-web`)**:
  - `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID` (`BUILD` + `RUNTIME`)
  - `FIREBASE_SERVICE_ACCOUNT_JSON`, `GMAIL_USER`, `GMAIL_APP_PASSWORD` (`RUNTIME`)
- **Workspace & GitHub**:
  - Local root: `/Users/chax/.gemini/antigravity/scratch/bhajami`
  - GitHub: `https://github.com/eezyal/bhajami.git` (`main` branch)
- **Live Rules State**: [firestore.rules](./firestore.rules) deployed live on `saibhajanverse`.
- **Conversation Lineage**:
  - Prior handoffs: [HANDOFF.md](./HANDOFF.md), [handoff-2.md](./handoff-2.md), [HANDOFF-3.md](./HANDOFF-3.md)
  - Conversation 1: `conversation://a29845f2-b154-4b13-8d94-6a331f53689e`
  - Conversation 2: `conversation://5d2c941c-abbc-49e1-9f4c-14839f77dd5c`
  - Conversation 3: `conversation://efaba49e-9897-432c-8bb9-9fdadf0d82a9`
  - Conversation 4: `conversation://7edfdc96-cbf0-48fc-a905-29a165675882`
  - Conversation 5 (this handoff): `conversation://431bc088-4b9f-470e-8c46-99c8fe15bfd5`

---

## 2. Verified Live Production Snapshot

Verified directly on **`https://bhajamisai.app`** after the latest rollout:
- **`/api/health`**: `200 application/json` → `{"ok":true,"cloudConfigured":true,"catalogVersion":58,"bhajanCount":3482}`
- **`/`**: `200 text/html` (`<title>bhaJamISai — Sathya Sai Bhajans</title>`, `authDomain: "bhajamisai.app"`, `icon-gold.png?v=2`)
- **`/privacy`, `/terms`, `/__/auth/handler`**: `200 text/html`
- **Brand icons (`/images/brand/icon-{blue,plum,gold,green,terracotta}.png?v=2`)**: all `200 image/png`
- **Cloud Storage Custom Sketches (`sketches/`)**: `53` custom border-melted light/dark mask pairs (`rev: 2`, `&v=2`) synced alongside `sketches/manifest.json` (plus `14` built-in portraits in git).

---

## 3. Work Completed in Conversation 5

1. **Production Launch on Firebase App Hosting + Custom Auth Domain (`https://bhajamisai.app`)**:
   - Diagnosed and resolved two App Hosting monorepo buildpack issues cleanly:
     1. `rootDir: "apps/web"` triggered `fah/missing-lock-file` because `package-lock.json` sits at the monorepo root.
     2. Adding `scripts.buildCommand` in `apphosting.yaml` triggered a buildpack bug where `preparer` stripped `"workspaces"` from root `package.json`.
   - **Verified Solution**: kept `rootDir: "."` in [firebase.json](./firebase.json), declared `"apphosting:build": "npm run build --workspace=apps/web"` natively in root [package.json](./package.json), kept only `scripts.runCommand: npm run start --workspace=apps/web` in [apphosting.yaml](./apphosting.yaml), and updated [apps/web/package.json](./apps/web/package.json) `start` to `-p ${PORT:-3000}`.
   - Provisioned `bhajami-web` (`us-central1`), uploaded all 6 secrets to Cloud Secret Manager, added `/__/auth/:path*` proxy rewrites in [next.config.ts](./apps/web/next.config.ts), added `/privacy` and `/terms`, connected `bhajamisai.app` via Cloudflare DNS (`DNS only`) + Google-managed SSL, and switched Google Sign-In `authDomain` to `bhajamisai.app`.

2. **Rebrand to `bhaJamISai` + 10 Palette-Matched Top-Left Icons**:
   - Renamed user-facing `bhaJami` strings to **`bhaJamISai`** across Web, Mobile, emails ([email.ts](./apps/web/src/lib/email.ts)), manifest, legal pages, [firebase.json](./firebase.json), [apps/mobile/app.json](./apps/mobile/app.json), and test assertions (`api-auth-contracts.test.ts`).
   - Extracted and generated 10 luminance-balanced `192 × 192` rounded-square PNG icons ([generate_theme_brand_icons.mjs](./tools/design/generate_theme_brand_icons.mjs)) into [apps/web/public/images/brand/](./apps/web/public/images/brand) and [apps/mobile/assets/brand/](./apps/mobile/assets/brand) so every theme's dark medallion, mid/light bezel, and brightest contrasting glyph come directly from its palette (`BrandIconVariant` in [themes.ts](./packages/shared/src/themes.ts), `--brand-icon-url` `?v=3` in [globals.css](./apps/web/src/app/globals.css), `BRAND_ICON_ASSETS` in [theme-sketch-assets.ts](./apps/mobile/src/lib/theme-sketch-assets.ts)):
     - `gold`: `dawn-warmth`, `prashanthi-dawn`
     - `sandalwood`: `stillness-minimal` *(default guest theme)*
     - `indigo-gold`: `evening-sanctuary`, `prashanthi-dusk`
     - `crimson-brass`: `heritage-reverence`
     - `green`: `olive-faithful`
     - `terracotta`: `terracotta-hope`
     - `blue`: `harmony-sky`
     - `lavender`: `aethereal-lavender`
     - `royal-saffron`: `human-values-dawn`
     - `sapphire-saffron`: `human-values-dusk`

3. **Admin Sketch Studio + Organic Border-Melting Across 53 Custom Swami Sketches**:
   - Built [AdminSketchStudio.tsx](./apps/web/src/components/AdminSketchStudio.tsx), [sketch-converter.ts](./apps/web/src/lib/sketch-converter.ts), [sketch-store.ts](./apps/web/src/lib/sketch-store.ts), and API routes (`/api/sketches`, `/api/sketches/asset`, `/api/admin/sketches`) supporting Cloud Storage + local fallback. Fixed client-side exception when opening the Admin **Sketches** tab and added `rev?: number` cache-busting (`&v=<rev>`).
   - Upgraded `sketch-converter.ts` with `buildOrganicBorderMeltMask` (quintic `smootherstep` + `p=2.4` superellipse + harmonic organic edge contour + edge clamp-padding prior to Color-Dodge blur) and batch-processed all 53 existing custom sketches with [tools/design/melt_sketch_borders.mjs](./tools/design/melt_sketch_borders.mjs), syncing updated masks (`rev: 2`) to Firebase Cloud Storage (`mask-custom-*.png` & `mask-dark-custom-*.png` stay gitignored locally).

4. **Fresh Per-Load & Per-Click Random Shuffle (`Home` & `Stream`)**:
   - Added optional `seed?: number` parameter to `computeSimilarBhajans` in [recommendations.ts](./packages/shared/src/recommendations.ts).
   - Updated [apps/web/src/app/page.tsx](./apps/web/src/app/page.tsx) (`force-dynamic`) to pass a fresh server-generated `initialShuffleSeed={createRandomShuffleSeed()}`, paired in [JamStudioClient.tsx](./apps/web/src/components/JamStudioClient.tsx) with a `sessionStorage` duplicate-seed fallback, `pageshow` BFCache re-seeding, a **`🔀 Refresh Picks`** button, and `createRandomShuffleSeed(s)` on Random Stream & mode pills in both Web and Mobile ([App.tsx](./apps/mobile/App.tsx)).

5. **Locked-Landscape Mobile Projector + Desktop Hooks Crash Fix**:
   - Exported `resolveMobileProjectorViewport` and lowered landscape `useSideBySideArtwork` threshold in [setlists.ts](./packages/shared/src/setlists.ts) (`frameWidthPx >= 480`).
   - Updated Web [SlideshowOverlay.tsx](./apps/web/src/components/SlideshowOverlay.tsx) + [globals.css](./apps/web/src/app/globals.css) and Mobile [SlideshowModal.tsx](./apps/mobile/src/components/SlideshowModal.tsx) (removing the background sketch behind lyrics and the 1/3 metadata rail on compact mobile) so tapping Projector on a phone defaults directly to locked-landscape picture-left / lyrics-right presentation until closed.
   - Fixed a React Rules-of-Hooks client-side exception in [SlideshowOverlay.tsx](./apps/web/src/components/SlideshowOverlay.tsx) by hoisting `renderCloseHandler` (`useCallback`) above `if (!open || !slide) return null;`.

6. **Guest Defaults (`Stillness & Minimalism` + Sign-In Gate for Recently Played & Liked)**:
   - Set `DEFAULT_LIGHT_THEME_ID = 'stillness-minimal'` and exported `DEFAULT_GUEST_THEME_ID = 'stillness-minimal'` in [themes.ts](./packages/shared/src/themes.ts); updated [layout.tsx](./apps/web/src/app/layout.tsx), [ThemeToggle.tsx](./apps/web/src/components/ThemeToggle.tsx), [JamStudioClient.tsx](./apps/web/src/components/JamStudioClient.tsx), [App.tsx](./apps/mobile/App.tsx), and [mobile-storage.ts](./apps/mobile/src/lib/mobile-storage.ts).
   - Gated **Recently Played** and **Liked** UI, history recording, `L` shortcut, and playback restoration behind signed-in authentication (`isSignedInAccount` / `canLike` / `authUser`) across Web and Mobile.

---

## 3B. Work Completed in Track A Session (Multi-Script Indic & Japanese Transliteration + Preferred Script Correlation)

1. **Shared Script Registry, Normalization & Deterministic Converters (`packages/shared`)**:
   - Added `'assamese'` and `'japanese'` to `LyricsScriptKind` and optional `source?: 'curated' | 'ai_transliterated' | 'derived'` on `LyricsSet` ([types.ts](./packages/shared/src/types.ts)).
   - Added `LYRICS_SCRIPT_OPTIONS` (all 12 choices: `auto`, `roman`, `devanagari`, `telugu`, `tamil`, `kannada`, `malayalam`, `gujarati`, `gurmukhi`, `bengali`, `assamese`, `japanese`), `formatLyricsSetLabel` (`Romaji` vs `日本語`), and `pickPreferredLyricsSetIndex` prioritization for actual `'japanese'`/`'cjk'` over Romaji in [user-prefs.ts](./packages/shared/src/user-prefs.ts), plus Assamese `ৰ`/`ৱ` support in [indic-translit.ts](./packages/shared/src/indic-translit.ts) and `'assamese'` detection in `inferScriptKind` ([catalog-store.ts](./apps/web/src/lib/catalog-store.ts)).
   - Created [indic-script-convert.ts](./packages/shared/src/indic-script-convert.ts) (`resolveBhajanLyricsSets`, `convertDevanagariToIndicScript`, `normalizeLyricsSetScript`) and [japanese-script-convert.ts](./packages/shared/src/japanese-script-convert.ts) (`convertRomajiLineToJapaneseKana`) so canonical Devanagari sets instantly derive all 8 regional Indic scripts offline (`< 0.2 ms`) and Japanese Romaji bhajans instantly derive readable Hiragana/Katakana (preserving English refrains and honoring stored Kanji+Kana overrides when present), while auto-normalizing mislabeled ASCII-in-Indic docs to `'roman'`.
2. **Account Settings Correlation & Temporary Per-View Switcher (Web & Mobile)**:
   - Updated [AuthDialog.tsx](./apps/web/src/components/AuthDialog.tsx) and [AccountModal.tsx](./apps/mobile/src/components/AccountModal.tsx) to expose all 12 `LYRICS_SCRIPT_OPTIONS`.
   - Wired `resolveBhajanLyricsSets` into [setlists.ts](./packages/shared/src/setlists.ts), [StreamRadioView.tsx](./apps/web/src/components/StreamRadioView.tsx), [SlideshowOverlay.tsx](./apps/web/src/components/SlideshowOverlay.tsx), [App.tsx](./apps/mobile/App.tsx), and [SlideshowModal.tsx](./apps/mobile/src/components/SlideshowModal.tsx) with compact dropdown / horizontal-scroll script pickers (`> 3` scripts) + `⇄ Roman` toggle + Noto Sans Indic & Japanese font fallbacks ([globals.css](./apps/web/src/app/globals.css)) and `"Auto-transliterated · Suggest fix"` cue. Global `preferredScript` takes precedence on load/track change while inline switches stay strictly temporary per bhajan.
3. **`gemini-4-hydrogen` Roman → Devanagari & Japanese Kanji/Kana Pipeline + Delta/Diff Gate (`tools/catalog-pipeline`)**:
   - Added `google-genai>=3.5.0` to [requirements.txt](./tools/catalog-pipeline/requirements.txt), built [transliterate_bhajans.py](./tools/catalog-pipeline/transliterate_bhajans.py) (`--mode sanskrit_hindi|japanese|all`, `PROMPT_SCHEMA_VERSION = "v2"` with vowel-length, `Narayana -> नारायण`, and consonant-ending halant `Ram -> राम् / రామ్` vs `Rama -> राम / రామ` heuristics, CTA boilerplate filtering, spend-cap `QuotaExhaustedError` circuit breaker, 4-worker retry backoff & streaming incremental Firestore flushing via `--flush-every`) + [test_transliterate_bhajans.py](./tools/catalog-pipeline/test_transliterate_bhajans.py).
   - Added `applyIndicLineEndHeuristics` (`ram = రామ్`, mid-line `rama = రామ`, line-end `rama = రామా` zero-API rule across all 8 regional Indic scripts + AI Devanagari) and idiomatic South Indian `साईं`/`माँ` rendering in [indic-script-convert.ts](./packages/shared/src/indic-script-convert.ts), `sourceHash` fingerprinting on `LyricsSet` ([types.ts](./packages/shared/src/types.ts)), `source: 'curated'` stamping in [catalog-store.ts](./apps/web/src/lib/catalog-store.ts) and [curation-store.ts](./apps/web/src/lib/curation-store.ts), `ai_transliterated`/`curated` script preservation in [crawl_sairhythms.py](./tools/catalog-pipeline/crawl_sairhythms.py), and 2-read Admin delta detection (`catalogMeta/latest.lastAdminChangeAt` vs `syncState/transliteration.lastRunAt`) enabled on schedule in [daily-catalog-sync.yml](./.github/workflows/daily-catalog-sync.yml).
   - **Live Backfill Status (`catalogVersion: 61`, `3,524` entries)**: `2,278 / 2,447` Sanskrit/Hindi vocal bhajans (`93.1%`) are live in Cloud Firestore with verified Devanagari (`v2`) + offline 8 regional scripts (`169` edge-case rows flagged by round-trip verifier: `157` below `0.80` phonetic similarity threshold due to Roman spelling dialect quirks, `12` mixed English/non-Indic lines); `193 / 194` primary Japanese bhajans (`99.5%`, plus `281` total docs including dual-language sets) are live with Gemini Kanji+Kana (`1` English-heavy bilingual song `i-am-river-you` at `0.32` Japanese ratio flagged by `>= 0.40` guard).

---

## 4. Roadmap for Next Conversation (Beta → Audit → Android & iOS Publishing)

   - **Offline Verification & UX Polish**:
     - Mobile Home & Navigation Redesign (Web PWA portrait/landscape + Expo Native portrait/landscape): Single-row compact top header (icon-only palette circles, compact `Admin`, ellipsized first name + green sync dot, title visible down to `> 360px`), redundant sync/cloud copy removed (`"Here are some bhajans to explore"` heading + icon-only reshuffle), inline greeting actions (`Radio` icon+label, `For You`, `Liked` without count), 4 categorized horizontal chip rails (Language, Cadence, Deity, Raga — `2 × 2` grid in phone landscape), and floating rounded bottom nav (`Home`, broadcast `Stream`, `Liked` without count, `Centers`).
     - Mobile Stream & Liked Radio View Redesign (Option 3 "Lyrics-First Practice Console" across Web PWA & Expo Native, Desktop `>= 768px && > 500px` untouched): Hides the redundant `"Continuous Bhajan Stream"` card on mobile; frameless reading canvas with title + ♥ + prominent 1-tap Projector button, accent-tinted Pitch pill + scrollable metadata strip (including `♥ Liked Radio` / `✨ For You` badge), single unified pill transport bar (`◀` `▶/⏸` `▶▶` `Audio|Video` `♫` `🔀` `⋯` More popover for filters/mode/share/suggest), pill-segmented `Lyrics · Up Next · Same Raga` tabs, inline `[A−] 17 [A+]` lyrics stepper, and floating minimized player (`minimized={activeView !== 'stream'}`) anchored cleanly above the rounded bottom nav when visiting `Home`, `Liked`, or `Centers`. Home `Radio` and `♥ Liked` / `♥ Liked Radio` launch straight into this Stream console.
   - **Desktop UX Follow-Up (Deferred)**: Revisit the Desktop Home card (`>= 768px`) later to evaluate adapting the 4-row categorized chips (Language, Cadence, Deity, Raga) into a spacious desktop-native layout (left untouched during mobile redesign).

1. **Track A — Web Beta Testing (`https://bhajamisai.app`)**:
   - End-to-end beta pass on Desktop Chrome/Safari, iOS Safari, and Android Chrome:
     - Google Sign-In (`bhajamisai.app` domain display) + Email Sign-In + cross-device preference/setlist/Recently Played sync. *(Optional console tweak: update **App name** from `bhaJami` → `bhaJamISai` in Google Cloud Auth Platform → Branding.)*
     - Home fresh shuffle + `🔀 Refresh Picks`, Stream Radio + YouTube/Audio switching + multi-version switcher (`♫`), Sai Centers sessions & share links.
     - Projector layout polish: fine-tune `Auto` font sizing and picture/lyrics ratio edge cases on ultra-long or short bhajans in desktop & locked-landscape mobile.
     - Admin Workbench (`/admin/corrections`), Daily Curation queues, and Sketch Studio borderless rendering.
2. **Track B — Thorough Crash, Performance & Security Audit**:
   - **Performance**: Measure Cloud Run cold-start & SSR latency for `/` (`force-dynamic` loading `CatalogIndexPayload`), consider caching strategies or `minInstances`, audit bundle sizes, Lighthouse Core Web Vitals (LCP/INP/CLS), and Mobile flatlist/WebView memory usage during long Radio sessions.
   - **Crash & Error Telemetry**: Audit React error boundaries (`error.tsx` / `global-error.tsx`), Mobile crash reporting / unhandled rejection handling, and API structured error logging.
   - **Security Audit**: Review all `/api/*` auth guards, rate limiters (note in-memory IP limits reset across Cloud Run instances), CSP/security headers in `next.config.ts`, SVG/HTML sanitization, and `firestore.rules` edge cases.
3. **Track C — Mobile App Readiness & App Store / Play Store Publishing**:
   - **Native Auth for iOS/Android**: `apps/mobile/src/lib/mobile-firebase.ts` currently uses web `signInWithPopup` / `signInWithRedirect` on web and needs native Google Sign-In + **Sign in with Apple** (mandatory App Store Review requirement when offering third-party social login on iOS).
   - **Store Account Compliance**: Verify in-app **Delete Account & Data** works end-to-end (App Store / Play Store mandatory requirement) and confirm Privacy Policy (`https://bhajamisai.app/privacy`) & Terms (`https://bhajamisai.app/terms`) meet Apple/Google disclosures.
   - **Store Visual Assets & Env**: Generate `1024 × 1024` RGB (no-alpha) iOS App Store icon + Android adaptive foreground icon + splash icon from the brightened `bhaJamISai` gold icon, wire them in `apps/mobile/app.json`, and configure `EXPO_PUBLIC_API_BASE_URL=https://bhajamisai.app` + `EXPO_PUBLIC_FIREBASE_*` in EAS secrets/env.
   - **EAS Build & Store Submission**: Run `eas build --platform all --profile preview` (TestFlight + internal APK), complete device QA on physical iOS/Android hardware (audio background mode, lock-screen controls, YouTube embed behavior), then `eas build --platform all --profile production` and `eas submit`.
4. **Deferred Future Features**:
   - Sai Centers Phase C (`12h` Shivarathri / `24h` Akhanda marathon 2-hour block coordination).
   - Apps Script / Coordinator-only Google Sheets webhook sync (Phase 4) and AI Search Mode.

---

## 5. Critical Guardrails for Any Continuation Agent

1. **Firebase App Hosting Monorepo Buildpack Gotcha (CRITICAL)**:
   - **NEVER** put `scripts.buildCommand` inside [apphosting.yaml](./apphosting.yaml) — App Hosting's Node buildpack parses & rewrites root `package.json` and **strips `"workspaces"`**, causing `npm error No workspaces found`! Keep `rootDir: "."` in [firebase.json](./firebase.json), `"apphosting:build"` in root [package.json](./package.json), and **only** `scripts.runCommand` in [apphosting.yaml](./apphosting.yaml).
2. **Cloudflare DNS Proxy Status**:
   - Keep `bhajamisai.app` (`A`), `TXT`, and `_acme-challenge_...` (`CNAME`) set to **DNS only (grey cloud)** in Cloudflare; enabling Cloudflare's orange proxy breaks Firebase/Google Certificate Manager routing & SSL renewal.
3. **Test Contract Assertions in `curation-and-playback.test.ts`**:
   - Assert exact source patterns in [AdminModerationClient.tsx](./apps/web/src/components/AdminModerationClient.tsx) (`fetchedTargetIdsRef`, NO `}, [candidateTargets, selectedCurationItem])`, `renderInlineCurationNotice`, `getCurrentFirebaseIdToken(true)`), [StreamRadioView.tsx](./apps/web/src/components/StreamRadioView.tsx), [App.tsx](./apps/mobile/App.tsx), and [globals.css](./apps/web/src/app/globals.css). Always run `npm run test:phase5` after UI/CSS edits.
4. **`firestore.rules` Complexity Limit**:
   - Cloud Firestore enforces a strict 1,000-expression limit. Always delegate `firestore.rules` changes to `firestore-rules-author` and deploy via `firebase-tools`.
5. **Preserve Running `next dev` State During Build Checks**:
   - Always test production builds non-destructively:
     ```bash
     NEXT_DIST_DIR=.next-verify npm run build && rm -rf apps/web/.next-verify && git checkout -- apps/web/tsconfig.json apps/web/next-env.d.ts
     ```
6. **Never Commit Local Runtime Secrets or Custom Generated Masks**:
   - `.gitignore` excludes `.env.local`, `.env.*.local`, `*service-account*.json`, `apps/web/data/*.json`, `apps/web/data/*.jsonl`, `apps/web/data/uploads/`, and `apps/web/public/images/sketch/mask-*-custom-*.png` (`mask-custom-*.png` / `mask-dark-custom-*.png`). Never bypass `.gitignore` for those files.
7. **RN Web Compatibility Static Guard**:
   - `apps/mobile/tests/mobile-catalog.test.ts` statically rejects deprecated `pointerEvents=` JSX props and unguarded `useNativeDriver: true` in `apps/mobile`. Keep `useNativeDriver: Platform.OS !== 'web'` and `style.pointerEvents`.

---

## 6. Essential Verification & Deploy Commands

```bash
# Full local test suite (13 JS/TS suites + Mobile TypeScript check + Python pipeline tests)
npm run test:centers && npm run test:phase3 && npm run test:setlists && npm run test:user-prefs && npm run test:scripts && npm run test:search && npm run test:recommendations && npm run test:queue && npm run test:themes && npm run test:phonetics && npm run test:phase1 && npm run test:phase5 && npm run test:mobile && ./node_modules/.bin/tsc -p apps/mobile/tsconfig.json --noEmit && python3 -m unittest discover -s tools/catalog-pipeline -p 'test_*.py'

# Non-destructive Web production build check
NEXT_DIST_DIR=.next-verify npm run build && rm -rf apps/web/.next-verify && git checkout -- apps/web/tsconfig.json apps/web/next-env.d.ts

# Deploy live web app to https://bhajamisai.app (Firebase App Hosting)
npx -y firebase-tools@latest deploy --only apphosting --project saibhajanverse --non-interactive

# Melt rectangular borders on any newly added custom sketches & sync to Cloud Storage
node tools/design/melt_sketch_borders.mjs --sync-cloud

# Rebuild cloud search shards from live Firestore docs (~45s via GitHub Actions)
gh workflow run daily-catalog-sync.yml -f skip_sairhythms=true -f run_duplicate_check=false -f run_auto_resolve_duplicates=false
```
