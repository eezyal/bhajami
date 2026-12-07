# bhaJamISai Beta Readiness, Multi-Script & App Store Handoff 5

> Complete continuation context for picking up seamlessly in a fresh conversation focused on **Web/Mobile Beta Testing (`https://bhajamisai.app`)**, **Crash / Performance / Security Audits**, and **Android & iOS App Store Publishing**.
> See [HANDOFF-4.md](./HANDOFF-4.md) and [HANDOFF-3.md](./HANDOFF-3.md) for earlier history, [LDD.md](./LDD.md) for codebase internals, and [docs/public_launch_checklist.md](./docs/public_launch_checklist.md) for store launch prerequisites.

---

## 1. Live Deployment, Repository & Conversation Lineage

- **Production Web URL**: **`https://bhajamisai.app`**
- **Default App Hosting URL**: `https://bhajami-web--saibhajanverse.us-central1.hosted.app`
- **Firebase Project & Backend**: `saibhajanverse` (project number `195651766853`, Blaze billing) · App Hosting backend **`bhajami-web`** (`us-central1`, `minInstances: 0`, `maxInstances: 20`, `concurrency: 80`).
- **GitHub & Local Workspace**: `/Users/chax/.gemini/antigravity/scratch/bhajami` → `https://github.com/eezyal/bhajami.git` (`main` branch, live deployed commit `f43b92b` prior to this handoff doc).
- **Verified Live Snapshot**:
  - `GET /api/health` → `{"ok":true,"cloudConfigured":true,"catalogVersion":65,"bhajanCount":3537}`
  - `/`, `/about`, `/privacy`, `/terms`, `/__/auth/handler` → all `HTTP 200`
  - **146 / 170** remaining Sanskrit/Hindi bhajans transliterated in Run `#47574930889` (leaving only `25` edge cases cleanly marked in `translitRejected`), so **~99%+ of eligible Sanskrit/Hindi & Japanese bhajans** now serve live Devanagari + offline regional scripts.
- **Cloud Secret Manager Bindings (`bhajami-web` in [apphosting.yaml](./apphosting.yaml))**:
  - `BUILD` + `RUNTIME`: `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID`
  - `RUNTIME`: `FIREBASE_SERVICE_ACCOUNT_JSON`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`, **`GEMINI_API_KEY`** *(added & IAM-granted to `bhajami-web`)*
- **Email & Admin Identity Split**:
  - **Public / Outbound**: `admin@bhajamisai.app` via Cloudflare Email Routing (forwards to `pschax@gmail.com`) + Gmail **Send mail as** alias (`smtp.gmail.com:587`).
  - **Internal Admin Auth & SMTP Login**: Keeps `pschax@gmail.com` across Firebase Auth checks ([firestore.rules](./firestore.rules), [firebase-admin.ts](./apps/web/src/lib/firebase-admin.ts), [AuthDialog.tsx](./apps/web/src/components/AuthDialog.tsx), [AdminModerationClient.tsx](./apps/web/src/components/AdminModerationClient.tsx)) and `GMAIL_USER`.
- **Conversation Lineage**:
  - Prior handoffs: [HANDOFF.md](./HANDOFF.md) → [HANDOFF-3.md](./HANDOFF-3.md) → [HANDOFF-4.md](./HANDOFF-4.md) → **HANDOFF-5.md**
  - Conversation 1: `conversation://a29845f2-b154-4b13-8d94-6a331f53689e`
  - Conversation 2: `conversation://5d2c941c-abbc-49e1-9f4c-14839f77dd5c`
  - Conversation 3: `conversation://efaba49e-9897-432c-8bb9-9fdadf0d82a9`
  - Conversation 4: `conversation://7edfdc96-cbf0-48fc-a905-29a165675882`
  - Conversation 5: `conversation://431bc088-4b9f-470e-8c46-99c8fe15bfd5`
  - Conversation 6 (this handoff): `conversation://c9c28b75-1899-4e00-a238-d9c7ff313aed`

---

## 2. Work Completed in Conversation 6 (Commits `01d5ec3` → `f43b92b`)

1. **Mobile Home & Navigation Redesign (`01d5ec3`, `4e77239`)**:
   - Single-row compact top header (icon-only theme circles, compact `Admin`, ellipsized first name + green sync dot, `bhaJamISai` title visible down to `> 360px`), removed redundant sync copy, `"Here are some bhajans to explore"` + icon-only reshuffle, horizontal fading 4-row intent chips (`2 × 2` grid in phone landscape), floating pill bottom nav across all platforms, auto-closing Web theme popover ([ThemeToggle.tsx](./apps/web/src/components/ThemeToggle.tsx)), and `overflow-x: clip` mobile containment fixes ([globals.css](./apps/web/src/app/globals.css)).
2. **Mobile Stream & Liked Radio "Lyrics-First Practice Console" (`d063290`)**:
   - Adopted Option 3 across Web PWA ([StreamRadioView.tsx](./apps/web/src/components/StreamRadioView.tsx), [JamStudioClient.tsx](./apps/web/src/components/JamStudioClient.tsx), [globals.css](./apps/web/src/app/globals.css)) and Expo Native ([apps/mobile/App.tsx](./apps/mobile/App.tsx)).
   - Frameless reading canvas, single unified pill transport bar (`◀` `▶/⏸` `▶▶` `Audio|Video` `♫` `🔀` `⋯` More filters/share popover), `Lyrics · Up Next · Same Raga` segmented tabs, inline `[A−] [A+]` lyrics size stepper, prominent 1-tap Projector, Home `Radio` & `♥ Liked` pills launching straight into Stream while keeping the `Liked` tab separate, and minimized floating player anchored above the rounded bottom nav.
3. **Public Email Privacy (`admin@bhajamisai.app`) & Moderation Emails (`421ef34`)**:
   - Replaced public `pschax@gmail.com` references with `admin@bhajamisai.app` in [privacy/page.tsx](./apps/web/src/app/privacy/page.tsx), [terms/page.tsx](./apps/web/src/app/terms/page.tsx), [firebase.json](./firebase.json) (`supportEmail`), and [SuggestCorrectionDialog.tsx](./apps/web/src/components/SuggestCorrectionDialog.tsx).
   - Fixed [email.ts](./apps/web/src/lib/email.ts) (`PUBLIC_FROM_EMAIL`, `resolveOutboundFromHeader`) so outbound moderation & center coordination emails send with `From: "bhaJamISai Moderation" <admin@bhajamisai.app>` and `Reply-To: admin@bhajamisai.app` instead of exposing `pschax@gmail.com` and personal profile photo on Gmail hover.
4. **About Us Page, Desktop Footer & Mobile Brand Icon Menu (`54f1566`)**:
   - Added `/about` ([apps/web/src/app/about/page.tsx](./apps/web/src/app/about/page.tsx)) with devotional founder statement and links.
   - Desktop renders `About Us | Contact Us | Privacy Policy` in `<footer className="app-site-footer">` ([JamStudioClient.tsx](./apps/web/src/components/JamStudioClient.tsx)).
   - Mobile (`<= 767px` / phone landscape) hides the bottom footer and turns the top-left `bhaJamISai` icon into a 3-option menu (`About Us`, `Contact Us`, `Privacy Policy`) via [MobileBrandMenu.tsx](./apps/web/src/components/MobileBrandMenu.tsx) on Web and a native dropdown + About modal in [apps/mobile/App.tsx](./apps/mobile/App.tsx).
5. **Gemini API Economics Audit, Transliteration Overhaul & Live Backfill (`a56eb60`, Run `#47574930889`)**:
   - Audited all external APIs: YouTube Data API (`~12 / 10,000` free daily units = `$0`), Firestore (`~18K / 50K` free reads/run), Gmail SMTP (`$0`); Gemini was the only meaningful API spend because `gemini-4-hydrogen` defaulted to `thinking_level="high"` at `$7.50/1M`.
   - Upgraded [transliterate_bhajans.py](./tools/catalog-pipeline/transliterate_bhajans.py) & [daily-catalog-sync.yml](./.github/workflows/daily-catalog-sync.yml):
     - Default model **`gemini-3.8-flash`** + **`thinking_level="medium"`** + **`service_tier="flex"`** (50% off; omitted `response_mime_type` to stay on GA `v1`).
     - Fixed `_normalize_roundtrip_for_verify` (`r[iu]` bug that had corrupted `रू`=`ruu` into `riu`, plus `jny`/`gy`/`ey`/`omk`/`samr` variants), resolving false rejections on legitimate bhajans.
     - Added persistent `translitRejected[script].sourceHash` skip tracking so un-transliteratable / mixed-English docs aren't re-billed on every scheduled run.
     - Added HTTP `402` / `payment_required` / depleted-credit detection to `_is_hard_quota_error` + `--fail-on-quota` (`set -o pipefail` in CI) so billing failures fail loudly on attempt 1.
     - Moved GitHub Actions cron from `'15 6,18 * * *'` to off-peak single daily **`'37 7 * * *'`** (`07:37 UTC`) to dodge `:00`/`:15` queue delays (6–9h lag) and halve daily Firestore scans.
   - Live batch Run `#47574930889` (`gemini-3.8-flash` `medium`/`flex`) published **146/171** bhajans (including `"Hey Jagatbandho Hey Jagannatha Parthipuri Bhagawan"`) and skipped `25` edge cases via `translitRejected` for **~$0.18 total** (`catalogVersion` `64 → 65`).
6. **Instant On-Approve Web Admin Transliteration (`a56eb60` + `f43b92b`)**:
   - Created [transliterate.ts](./apps/web/src/lib/transliterate.ts) (GA `POST /v1/interactions`, `gemini-3.8-flash`, `thinking_level: "medium"`, 25s timeout, safe non-throwing fallback).
   - Wired into [catalog-store.ts](./apps/web/src/lib/catalog-store.ts) (`reviewCorrection` approve) and [curation-store.ts](./apps/web/src/lib/curation-store.ts) (`publish_curated` Admin SDK + REST) and activated live with `GEMINI_API_KEY` in App Hosting Secret Manager.
7. **Multi-Select 4-Row Mobile Home Radio Criteria Picker (`f43b92b`)**:
   - Extended `buildStreamQueue` ([recommendations.ts](./packages/shared/src/recommendations.ts)) with `languageFilters`, `tempoFilters`, `deityFilters`, and `ragaFilters` (**OR** within each row, **AND** across rows).
   - Updated Web mobile ([JamStudioClient.tsx](./apps/web/src/components/JamStudioClient.tsx), [globals.css](./apps/web/src/app/globals.css)) and Expo Native ([apps/mobile/App.tsx](./apps/mobile/App.tsx)): tapping chips toggles multi-select pills (now including `Sanskrit / Hindi` in Row 1) with a live match count + `Clear` bar, and tapping the top **`Radio`** button queries & launches the filtered Radio stream.
8. **Desktop Space Optimization & Home Multi-Select Parity (Web)**:
   - Unified Web Home ([JamStudioClient.tsx](./apps/web/src/components/JamStudioClient.tsx), [globals.css](./apps/web/src/app/globals.css)) so Desktop adopts the single greeting + `Radio (N)` / `For You` / `Liked` top row and a `2 × 2` labeled multi-select criteria grid (`Language`, `Cadence`, `Deity`, `Raga` — wrapping all chips visibly with OR/AND semantics and `▶ Start Radio` / `Clear`).
   - Compacted the `1024px+` sticky header into a single non-wrapping row (progressive `ThemeToggle` & `Admin` label compacting in [ThemeToggle.tsx](./apps/web/src/components/ThemeToggle.tsx), [JamStudioClient.tsx](./apps/web/src/components/JamStudioClient.tsx), and [globals.css](./apps/web/src/app/globals.css)).
   - Overhauled Desktop Stream Radio ([StreamRadioView.tsx](./apps/web/src/components/StreamRadioView.tsx), [globals.css](./apps/web/src/app/globals.css)) with a slim 1-row filter toolbar (displaying any active Home multi-select `Filters:` summary badge) and an adaptive `>= 1024px` grid (`stream-np-audio-layout` ~35%/65% Audio player + inline **Coming Up Next** rail beside a taller `calc(100dvh - 175px)` Lyrics panel vs balanced `stream-np-video-layout` for `16:9` YouTube).
9. **Script-Scoped "Suggest fix", Expanded Indic Transliteration & Multi-Language Writing-System Policy**:
   - **Script-Scoped Suggest Fix & Safe Approval**: [SuggestCorrectionDialog.tsx](./apps/web/src/components/SuggestCorrectionDialog.tsx), [SuggestLyricsModal.tsx](./apps/mobile/src/components/SuggestLyricsModal.tsx), [StreamRadioView.tsx](./apps/web/src/components/StreamRadioView.tsx), [JamStudioClient.tsx](./apps/web/src/components/JamStudioClient.tsx), and [apps/mobile/App.tsx](./apps/mobile/App.tsx) now pass `targetScript` into the correction flow, pre-fill and diff strictly against `findResolvedLyricsSetForScript` ([indic-script-convert.ts](./packages/shared/src/indic-script-convert.ts), never falling back to Roman for derived/other scripts), and reassure users/Admins that Roman lyrics remain preserved. [route.ts](./apps/web/src/app/api/corrections/route.ts), [catalog-store.ts](./apps/web/src/lib/catalog-store.ts), and [AdminModerationClient.tsx](./apps/web/src/components/AdminModerationClient.tsx) ensure non-Roman edits curate/append the target script cleanly without overwriting index `0` Roman, while `inferScriptKind` separates Japanese Kana (`japanese`) from Hanzi/CJK (`cjk`) and keeps Latin ASCII in `roman`.
   - **Expanded Indian-Language & Instant Japanese Transliteration Scope**: [transliterate_bhajans.py](./tools/catalog-pipeline/transliterate_bhajans.py) and [transliterate.ts](./apps/web/src/lib/transliterate.ts) now include all Indian languages (`Tamil`, `Telugu`, `Kannada`, `Malayalam`, `Marathi`, `Gujarati`, `Punjabi`, `Bengali`, `Assamese`, `Odia`, plus composite Indic tags) via shared `INDIC_TRANSLIT_LANGUAGE_TOKENS`, unlocking ~95 Tamil/Telugu/regional bhajans for Devanagari + 8 derived regional scripts while preserving Roman defaults and keeping English/Spanish (accents) excluded; `transliterate.ts` also adds instant `Japanese (日本語)` Kanji+Kana support.
   - **Multi-Language Expectations Documented**: Added Universal Multi-Language & Writing-System Policy (Roman default, Indic → Devanagari → 9 Indic scripts, Latin languages incl. accents, Japanese, and future Chinese `cjk` / Russian `cyrillic` / etc.) to [.agents/rules/AGENTS.md](./.agents/rules/AGENTS.md), [LDD.md](./LDD.md), and [README.md](./README.md) (and fixed the `run_transliterate_bhajans=true` workflow dispatch flag typo in [README.md](./README.md)).

---

## 3. Immediate Optional Polish & Roadmap for Next Conversation

### Quick Optional Tweaks
1. **Run Delta Transliteration for ~95 Tamil / Telugu / Regional Indic Bhajans (Completed in CI Run `#47584660165`, `catalogVersion: 66`)**: Existing Tamil, Telugu, and regional Indic bhajans now include Devanagari + all 8 derived scripts in live Firestore.
2. **Gmail Sender Avatar for `admin@bhajamisai.app`**: Create a free non-Gmail Google Account at `https://accounts.google.com/signup` choosing *"Use your existing email"* (`admin@bhajamisai.app`), verify via Cloudflare forwarding code, set name to `bhaJamISai Moderation`, and upload [icon-gold.png](./apps/web/public/images/brand/icon-gold.png) as the public Google profile photo.
3. **Exact-Minute Cloud Sync (optional, \$0)**: Currently off-peak GitHub cron is `37 7 * * *`; if exact timing is ever needed instead of GitHub's best-effort queue, create a free Google Cloud Scheduler job in `saibhajanverse` triggering GitHub `workflow_dispatch`.
4. **Remaining Wide-Screen Desktop Density (if desired)**: Multi-column Liked + Saved Setlists split, compact `✎` icon on Home `.rec-card`, and 2-column `.centers-pool-grid` remain optional future polish.

### Next Major Tracks
1. **Track A — 100k-User Scale, Security, Perf, App Feedback & Admin Metrics ([docs/scale-security-master-plan.md](./docs/scale-security-master-plan.md))**:
   - **Phase 0 (Complete, committed `2e44025`)**: `@playwright/test` Chromium E2E (`P0-1..10`, `P1-1..7`), Desktop/Mobile Light/Dark visual golden baselines (`28` PNGs under `tests/e2e/__snapshots__/`), and `test:e2e:burst` (`500` reads + `20` uploads). Also fixed client `cloudMode` Firestore gating ([JamStudioClient.tsx](./apps/web/src/components/JamStudioClient.tsx#L916)), mobile `.np-projector-desktop` right-edge clipping ([StreamRadioView.tsx](./apps/web/src/components/StreamRadioView.tsx#L2099), [globals.css](./apps/web/src/app/globals.css#L6462)), and `/admin/corrections` `toLocaleString()` hydration mismatch ([AdminModerationClient.tsx](./apps/web/src/components/AdminModerationClient.tsx#L1695)).
   - **Phase 1 (Complete, committed `a3b5d4c`)**: Locked down [firestore.rules](./firestore.rules) (`lyricCorrections` create/update server-only, draft sessions hidden from non-coordinators, `appFeedback` admin-only) + `(submitterUid, createdAt)` composite index in [firestore.indexes.json](./firestore.indexes.json); added GFE-aware IP extraction, 5,000-key LRU rate limiters & optional Cloudflare Turnstile verification ([request-security.ts](./apps/web/src/lib/request-security.ts), [TurnstileWidget.tsx](./apps/web/src/components/TurnstileWidget.tsx)); locked down `POST /api/share/playlists` (`401` unauth, `10 KB` cap, `90d` TTL), `POST /api/corrections` (persist-before-email + verified email binding), `POST /api/uploaded-audio` + `nosniff`, and `/api/centers/*` anti-abuse limits; added security headers (`CSP`, `HSTS`, `COOP: same-origin-allow-popups`, `X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`) in [next.config.ts](./apps/web/next.config.ts), sandboxed Admin Outbox `<iframe sandbox="" srcDoc=...>` in [AdminModerationClient.tsx](./apps/web/src/components/AdminModerationClient.tsx), and [error.tsx](./apps/web/src/app/error.tsx)/[global-error.tsx](./apps/web/src/app/global-error.tsx); hardened server hot paths (zero-I/O `/api/health`, single-flight dedup & $O(1)$ lookup in [catalog-store.ts](./apps/web/src/lib/catalog-store.ts), GCS `ifGenerationMatch` CAS in [sketch-store.ts](./apps/web/src/lib/sketch-store.ts), authenticated `POST /api/cron/flush-index`, Firestore transactional epoch lock & unified 16-char SHA-256 `indexHash` across TS & Python); shipped no-PII daily activity ring buffer ([activity-log.ts](./packages/shared/src/activity-log.ts), [activity-logger.ts](./apps/web/src/lib/activity-logger.ts)), Web **App Feedback** ([AppFeedbackDialog.tsx](./apps/web/src/components/AppFeedbackDialog.tsx), [feedback/route.ts](./apps/web/src/app/api/feedback/route.ts), Desktop footer + Mobile brand menu + [privacy/page.tsx](./apps/web/src/app/privacy/page.tsx)).
   - **Flag-Gated Regular & Admin E2E P0 Suite (Complete, committed `2701063`)**: Added double-gated [e2e-local-auth.ts](./apps/web/src/lib/e2e-local-auth.ts) (requires BOTH build-time `NEXT_PUBLIC_E2E_LOCAL_AUTH=1` in `playwright.config.ts` AND runtime `cloudMode === false`, dead-code eliminated in production) + [p0-auth-roles.spec.ts](./tests/e2e/p0-auth-roles.spec.ts) verifying Signed-In Regular Devotee & Admin UI P0 flows on Desktop & Mobile (53/53 passed).
   - **Phase 2 (Deployed live on `https://bhajamisai.app`, `v68`)**: Converted [page.tsx](./apps/web/src/app/page.tsx) to prerendered Static/ISR App Shell (`revalidate = 300` — 5-min UI deploy propagation, `○ /`, ~37 KB HTML, zero SSR catalog JSON bloat); added `GET /api/catalog-meta` (`s-maxage=60` + `ETag`/`304`), lazy Tier-A2 `GET /api/bhajans/deva?v={N}` (`immutable`), and versioned `immutable` 1-year CDN caching on `/api/bhajans?v={N}`, `/api/bhajans/[id]?v={N}`, and `/api/sketches?v={rev}`; added Tier-A1 `romanLines` projection across TS & Python + local-first synthesis in [JamStudioClient.tsx](./apps/web/src/components/JamStudioClient.tsx) (removing boot-time Firestore `catalogMeta/latest` reads and `{ cache: 'no-store' }`); upgraded [index-cache.ts](./apps/web/src/lib/index-cache.ts) with singleton `IDBDatabase`, `80`-item LRU `memBhajans`, and surgical `changedBhajanIds` eviction; added bounded 80-item React `bhajanCache` LRU, sliding-window (`-2..+6`) hydration in [SlideshowOverlay.tsx](./apps/web/src/components/SlideshowOverlay.tsx), once-per-open draft initialization in [SuggestCorrectionDialog.tsx](./apps/web/src/components/SuggestCorrectionDialog.tsx), dropped retained `wordCache` in [search.ts](./packages/shared/src/search.ts), and wired privacy-safe GA4 telemetry hooks ([analytics.ts](./apps/web/src/lib/analytics.ts)).
   - **Post-Phase 2 Isolation, Roman Script Fix & Projector Seek Bar (Deployed live `6b0d9b1`)**: Guarded [firebase-admin.ts](./apps/web/src/lib/firebase-admin.ts) (`getAdminFirestore`, `getAdminStorageBucket`, `hasAdminFirestoreCredentials`) against `DISABLE_CLOUD_FIRESTORE_SYNC=1` + blanked cloud creds in [playwright.config.ts](./playwright.config.ts) so local E2E runs can never write to live Firestore/Storage; fixed Roman `lyric_correction` script detection in [SuggestCorrectionDialog.tsx](./apps/web/src/components/SuggestCorrectionDialog.tsx) & [corrections/route.ts](./apps/web/src/app/api/corrections/route.ts); added inline Audio & YouTube seek bar right beside Play/Pause in [SlideshowOverlay.tsx](./apps/web/src/components/SlideshowOverlay.tsx), [StreamRadioView.tsx](./apps/web/src/components/StreamRadioView.tsx), and [YouTubeSegmentPlayer.tsx](./apps/web/src/components/YouTubeSegmentPlayer.tsx) (with background `playerVars.start` / `&t=<seconds>` reload fallback).
   - **Phase 3 (Deployed live `210df81` on `https://bhajamisai.app` & `https://cdn.bhajamisai.app`, `v69`; also includes App Feedback dialog padding fix & `P1-8`)**: Added zero-dependency Cloudflare R2 SigV4 clients & publish-before-manifest pipeline (`bhajans/{id}.v{N}.json` → `catalog/v{N}/index.json` + `deva.json` → `HEAD 200` verify → `meta.json`) across [r2-client.ts](./apps/web/src/lib/r2-client.ts), [catalog-index-sync.ts](./apps/web/src/lib/catalog-index-sync.ts), [r2_publisher.py](./tools/catalog-pipeline/r2_publisher.py), [index_builder.py](./tools/catalog-pipeline/index_builder.py), [daily-catalog-sync.yml](./.github/workflows/daily-catalog-sync.yml), and CDN-first `/api/*`-fallback client reads in [JamStudioClient.tsx](./apps/web/src/components/JamStudioClient.tsx); migrated [sketch-store.ts](./apps/web/src/lib/sketch-store.ts) + `/api/sketches/asset` to R2 (`isSafeSketchMaskUrl` allows `cdn.bhajamisai.app/sketches/...`) and added zero-buffer `413` pre-checks to [admin/sketches/route.ts](./apps/web/src/app/api/admin/sketches/route.ts); shipped Zero-RAM Quarantined Audio pipeline ([audio-quarantine.ts](./apps/web/src/lib/audio-quarantine.ts), `POST /api/uploaded-audio/sign` V4 signed `PUT` into `pending-audio/`, `busboy` 0-RAM streaming `POST /api/uploaded-audio` with 64-byte magic-byte sniffer + 10 MB cap + `3/hr/IP` legacy limiter, `GET /api/uploaded-audio` R2/signed-preview `302` bridge, and 64-byte Range-verified approval promotion to immutable R2); upgraded [email.ts](./apps/web/src/lib/email.ts) with 90/day Resend free-tier guard, persistent Firestore `mail` audit log, `POST /api/cron/admin-digest` (30-min coalesced corrections + feedback digest), and non-blocking Next.js 15 `after()` moderator replies in [corrections/[id]/route.ts](./apps/web/src/app/api/corrections/[id]/route.ts). Operator activation runbook: [docs/phase3-r2-resend-setup.md](./docs/phase3-r2-resend-setup.md).
   - **Post-Phase 3 Share Links, Honest Autoplay & Plain Play/Pause Labels (Verified locally with `60` passed / `4` skipped / `0` failed E2E)**: Fixed silent YouTube autoplay false-`Pause` state on shared links in [StreamRadioView.tsx](./apps/web/src/components/StreamRadioView.tsx) and [YouTubeSegmentPlayer.tsx](./apps/web/src/components/YouTubeSegmentPlayer.tsx) (no optimistic `ytPlaying = true`; detects browser-blocked unmuted autoplay and shows `▶ Tap anywhere to play`); extended [setlists.ts](./packages/shared/src/setlists.ts), [SlideshowOverlay.tsx](./apps/web/src/components/SlideshowOverlay.tsx), and [JamStudioClient.tsx](./apps/web/src/components/JamStudioClient.tsx) to preserve and restore share state (`script`, `dual`, `ratio`, `meaning`, `t`, `rec`, `i`, `play`) across single-bhajan and inline/stored playlist links regardless of auth state; simplified all player controls to plain `Play` / `Pause`; added unit coverage in [setlists.test.ts](./packages/shared/tests/setlists.test.ts) and Playwright `P1-9..12` in [p1-share-links.spec.ts](./tests/e2e/p1-share-links.spec.ts).
   - **Phases 4–5 (Pending)**: Mobile `0.2.0` `expo-file-system` + Sai Centers CDN live mode (Phase 4) → GA4 Admin Metrics + Feedback triage tab (Phase 5).
2. **Track B — Web Beta QA (`https://bhajamisai.app`)**:
   - Test on iOS Safari, Android Chrome, and Desktop: multi-select 4-row Home Radio (`OR` within rows, `AND` across rows), Script switcher on `Hey Jagatbandho` & new approvals (verify instant Web Admin transliteration creates Devanagari + 8 regional scripts immediately), `About Us` page & mobile `bhaJamISai` header menu, Google Sign-In & preference sync, Projector & Sai Centers.
3. **Track C — Native Expo iOS & Android App Store Publishing**:
   - Implement native Google Sign-In + **Sign in with Apple** (mandatory iOS App Store requirement) in [mobile-firebase.ts](./apps/mobile/src/lib/mobile-firebase.ts).
   - Verify in-app **Delete Account & Data** + App Store/Play Store compliance links (`/privacy`, `/terms`, `/about`, `admin@bhajamisai.app`).
   - Generate `1024 × 1024` RGB (no-alpha) iOS icon & Android adaptive icon from [icon-gold.png](./apps/web/public/images/brand/icon-gold.png) in `apps/mobile/app.json`, configure `EXPO_PUBLIC_*` EAS env/secrets, and run `eas build --platform all --profile preview` → physical hardware QA → production `eas submit`.

---

## 4. Critical Guardrails

1. **Firebase App Hosting Monorepo Buildpack (`apphosting.yaml`)**: **NEVER** add `scripts.buildCommand` to [apphosting.yaml](./apphosting.yaml) (breaks `npm` workspaces on App Hosting). Keep only `scripts.runCommand` and `"apphosting:build"` in root [package.json](./package.json).
2. **Gemini Interactions GA `v1` Rules**: Do **not** pass `response_mime_type` on `/v1/interactions` (`v1beta`-only). Keep `gemini-3.8-flash` (`thinking_level: "medium"`), or clamp `"minimal"` → `"low"` if calling `gemini-4-*`.
3. **Email & Admin Split**: Keep internal Admin Auth (`firestore.rules`, `ADMIN_EMAIL`, `NEXT_PUBLIC_ADMIN_EMAIL`) and SMTP `GMAIL_USER` on `pschax@gmail.com`; keep all public links, Privacy/Terms, `supportEmail`, and outbound `From:`/`Reply-To:` on `admin@bhajamisai.app`.
4. **Cloudflare DNS**: Keep `bhajamisai.app` (`A`), `TXT`, and `_acme-challenge_*` records set to **DNS only (grey cloud)**.
5. **Non-Destructive Web Build Verification**:
   ```bash
   NEXT_DIST_DIR=.next-verify npm run build && rm -rf apps/web/.next-verify && git checkout -- apps/web/tsconfig.json apps/web/next-env.d.ts
   ```
6. **`firestore.rules` & RN Web Static Guards**: Delegate any `firestore.rules` edits to `firestore-rules-author`; keep `useNativeDriver: Platform.OS !== 'web'` and `style.pointerEvents` in `apps/mobile`; keep `test:phase5` UI/CSS contract markers intact.
7. **Secrets & Ignored Artifacts**: Never commit `.env.local`, service account JSONs, `apps/web/data/*.json`, or generated `mask-*custom*.png`.

---

## 5. Essential Verification & Operations Commands

```bash
# Full JS/TS tests + Expo typecheck + Python transliteration tests + Playwright E2E
npm run test:phase1 && npm run test:phase5 && npm --prefix apps/mobile run typecheck && .venv/bin/python3 -m unittest discover -s tools/catalog-pipeline -p "test_*.py" && npm run test:e2e

# Non-destructive Next.js production build
NEXT_DIST_DIR=.next-verify npm run build && rm -rf apps/web/.next-verify && git checkout -- apps/web/tsconfig.json apps/web/next-env.d.ts

# Deploy live web app to https://bhajamisai.app
npx -y firebase-tools@latest deploy --only apphosting --project saibhajanverse --non-interactive

# Trigger an on-demand delta transliteration run in GitHub Actions (~2–3 min)
gh workflow run daily-catalog-sync.yml \
  -f skip_sairhythms=true -f run_youtube=false -f run_sssmediacentre=false \
  -f run_enrich_missing_lyrics=false -f run_duplicate_check=false -f run_auto_resolve_duplicates=false \
  -f run_transliterate_bhajans=true -f transliterate_limit=200 -f transliterate_model=gemini-3.8-flash
```
