# bhaJamISai — Sai Bhajan Search, Radio & Crowdsourced Curation

**bhaJamISai** (`saibhajanverse`, live at **`https://bhajamisai.app`**) is a cross-platform Web (Next.js 15 / React 19 PWA on Firebase App Hosting) and Mobile (Expo 52 / React Native) platform for discovering, listening to, singing, projecting, and crowdsourcing metadata for Sai Bhajans.

For complete system architecture, schemas, algorithms, API contracts, and CI/pipeline internals, see [LDD.md](./LDD.md). For active continuation context, live production status (`catalogVersion: 65`, `3,537` bhajans), and pre-beta / Android & iOS publishing roadmap, see [HANDOFF-5.md](./HANDOFF-5.md).

---

## Key Capabilities

- **Cross-Script & Full-Lyrics Indic Search**: Search seamlessly across Roman spelling variations (`Gauri`/`Gowri`, `Paahi`/`Pahi`, `Bhajo Rey`/`Bhajorey`, `Mey`/`May`/`Mei`/`Mein`), 9 native Indic scripts (`Devanagari`, `Telugu`, `Tamil`, `Kannada`, `Malayalam`, `Bengali`, `Gujarati`, `Odia`, `Gurmukhi`), compound phrases, and deduplicated full-bhajan stanza lyrics (`v50` index).
- **Boolean & Multi-Facet Queries**: Combine filters naturally with `and`, `or`, `in`, and `with` (e.g., `"devi and mohanam"`, `"devi or krishna"`, `"devi or krishna in mohanam"`, `"japanese and 7 beat"`, `"slow and devi"`), with bidirectional paired raga equivalence (`Mohanam <-> Bhoop`, `Kalyani <-> Yaman`, etc.) and 6 canonical speeds (`Slow`, `Medium Slow`, `Medium`, `Medium Fast`, `Fast`, `Very Fast`).
- **Audio-First Radio, Multi-Select Home Filters, Lyrics-First Practice Console, Per-Load Shuffle & Up-Next Queue**: Instant Random Stream & Home Discovery seeded uniquely per request/device & reshuffle (`createRandomShuffleSeed`, server `initialShuffleSeed` in `apps/web/src/app/page.tsx`, BFCache re-seed, and `🔀 Refresh Picks`). Both Desktop (`2 × 2` labeled grid at wide widths) and compact Mobile viewports (Web PWA & Expo Mobile) share a unified greeting + action header and the **4-category multi-select Radio criteria picker** (Language, Cadence/Tempo, Deity, Raga — **OR** within each category, **AND** across categories via `buildStreamQueue`) with a live `Radio (N)` match count + `Clear` bar. On Desktop (`>= 1024px`), Stream Radio pairs a slim 1-row filter toolbar with an adaptive Audio/Video stage (~35%/65% left Audio scrubber + inline **Coming Up Next** rail / right scrollable Lyrics vs balanced ~50%/50% for `16:9` YouTube Video); on compact mobile, Stream & Liked views use the Option 3 **Lyrics-First Practice Console** with sticky Audio/Video toggle, prominent **Version Switcher (`♫ Versions (idx/N)` / `♫ idx/N`)**, scrollable lyrics, script switching, dual pitch references, signed-in `For You`, `Liked Playlist` & `Recently Played`, `+ Next` / `+ Queue` playback queue (`packages/shared/src/queue.ts`), 1-click **Play as Playlist**, **↗ Share**, and high-contrast theme-tinted minimized player controls.
- **Universal Multi-Language & Multi-Script Architecture (11+ Scripts)**: Irrespective of language, every bhajan keeps **Roman** (`script: 'roman'`) as its canonical default and supports script switching & script-scoped **`Suggest fix`** edits without ever overwriting Roman lyrics:
  - **Indian Languages (`Sanskrit / Hindi`, `Tamil`, `Telugu`, `Kannada`, `Malayalam`, `Marathi`, `Gujarati`, `Punjabi`, `Bengali`, `Assamese`, `Odia`)**: Stored in Roman + canonical **Devanagari** (batch + instant Web Admin transliteration via `gemini-3.8-flash`), from which **Telugu**, **Tamil + Grantha**, **Kannada**, **Malayalam**, **Gujarati**, **Punjabi (`gurmukhi`)**, **Bengali**, and **Assamese** are derived offline via `resolveBhajanLyricsSets` (`packages/shared/src/indic-script-convert.ts`) while honoring `source: 'curated'` regional overrides.
  - **Latin-Script Languages (`English`, `Spanish` with accents)**: Kept in their canonical Roman/Latin script (`English`, `Spanish`) and excluded from Devanagari transliteration.
  - **Non-Indic Non-Latin Languages (`Japanese` today; extensible to `Chinese`, `Russian`, etc.)**: `Japanese` stores Romaji + native Kanji/Kana (`日本語`, derived Kana fallback via `japanese-script-convert.ts`); future additions like Chinese (`cjk`) and Russian (`cyrillic`) follow the same Roman baseline + separate native `lyricsSet` contract.
  - **Automated + Instant Transliteration**: Newly approved submissions and Admin-published lyrics are transliterated **immediately on approval** via `apps/web/src/lib/transliterate.ts` (`GEMINI_API_KEY` App Hosting runtime secret), backed by an **off-peak once-daily GitHub Actions delta sync (`37 7 * * *`)** running `transliterate_bhajans.py` on **`gemini-3.8-flash`** (`thinking_level="medium"`, `service_tier="flex"` 50% batch discount, persistent `translitRejected` skip tracking, and HTTP `402`/quota circuit breaker).
- **12 Devotional Themes, Theme-Matched Brand Icons & Borderless Swami Portrait Gallery (Web & Mobile)**: 8 light + 4 dark WCAG AA devotional palettes (`packages/shared/src/themes.ts`, defaulting to **Stillness & Minimalism** for guests) paired with **10 palette-matched `bhaJamISai` brand icons** (`icon-{gold,sandalwood,indigo-gold,crimson-brass,green,terracotta,blue,lavender,royal-saffron,sapphire-saffron}.png` at the top-left of Web & Mobile headers), 14 built-in monochrome pencil portraits (`tools/design/sketches-black/`), and Admin-uploadable custom sketches converted with organic superellipse border-melting (`sketch-converter.ts` & `tools/design/melt_sketch_borders.mjs` synced to Cloud Storage `sketches/`) into light stroke + positive-chiaroscuro dark alpha masks.
- **Unified Account, Suggest Change & Add Missing Bhajan Flows**: Google & Email Sign-In on Web & Mobile (`authDomain: bhajamisai.app`) with `"Sairam, <first_name>!"` greeting (and **`Sairam !!`** when signed out), gating **Liked** and **Recently Played** history cleanly to signed-in devotees, Account Sheet (`AuthDialog` / `AccountModal` with live **My Suggestions** status & moderator response tracking), offline-safe favorite delta sync, cross-device **Recently Played** history sync, practice preferences, **`✎ Suggest Change`** buttons supporting signed-in and anonymous `"Universal Sairam"` submissions (lyrics, metadata, hosted MP3 streaming, YouTube links, `← Back & Modify` review), and **`+ Add this bhajan`** on empty search results.
- **Instant Quick-Project, Multi-Song Slideshow & Locked-Landscape Mobile Projector**: Launch full-screen lyrics projection from any track row, the Web/Mobile Stream toolbar (`Projector`), or live Center Sessions (`sessionMode`). Desktop/tablet landscape renders a **1/3 left controls + meaning / 2/3 right auto-fitted lyrics split**, while mobile viewports auto-lock into **landscape picture-left / lyrics-right presentation** (`resolveMobileProjectorViewport`) until closed, alongside dual-screen `/slideshow/projector` (`BroadcastChannel`), blackout (`B`), and owner-only **Saved Setlists**.
- **Sai Centers Phase A & B Coordination + Universal Shareability**: Devotees can request to register their Sai Center (`name`, `address`, `phoneNumber`) for Website Admin offline verification & approval (`/admin/corrections` -> **Center Requests** tab); approved Coordinators appoint **Bhajan Team Admins** (`bhajan_team`) via email-linked invites/codes, remove them with next-login in-app notifications, and transfer Coordinator leadership self-service. Supports Regular (`8–10`), Short Set (`4–5`), and Festival sessions; guided Slow/Medium + Fast sign-ups supporting unlisted bhajans (`bhajanId: null`), custom lyrics/3rd-speed endings, dual Pancham/Western key selection (`"Unsure"` option); **Devotional Flow** analyzer + 1-click Auto-Arrange; **Manual / Guest** slots; private **1-on-1 Slot Coordination Threads** (`Accept Suggested Key`); case-by-case **`Submit to bhaJamISai Catalog`**; **All-Members Live Follow-Along (`in_progress`)**; and **Shareable Sessions**.
- **Admin Curation, Sketches, About & Public Contact Identity**: `/admin/corrections` includes Community Moderation (`Respond to User`), Daily Curation (`Needs Verification`, `Missing Lyrics`, `Tempo / Cadence`, `Ambiguous >6.5m`), and **Sketches** Studio (`AdminSketchStudio.tsx`). Public trust and navigation pages include `/about` (`apps/web/src/app/about/page.tsx`), `/privacy`, and `/terms` — surfaced via the desktop footer (`About Us | Contact Us | Privacy Policy`) and a tappable top-left `bhaJamISai` brand icon menu on compact mobile (`MobileBrandMenu.tsx` on mobile web + native dropdown & About modal in `apps/mobile`), using `admin@bhajamisai.app` as the public contact and outbound moderation email identity (`apps/web/src/lib/email.ts`).

---

## Repository Layout

| Directory / File | Description |
| :--- | :--- |
| `packages/shared/` | Shared TypeScript types, Indic phonetics & 9-script transliterator, deterministic Devanagari-to-8-Indic-script (`indic-script-convert.ts`) & Romaji-to-Japanese-Kana (`japanese-script-convert.ts`) converters, inverted search engine, raga/tempo/beat facet parser, recommendations, pitch math, line diffing, themes (`themes.ts`), queue (`queue.ts`), user prefs (`user-prefs.ts`), setlists (`setlists.ts`), Sai Centers (`centers.ts`) |
| `apps/web/` | Next.js 15 App Router web frontend (`bhajamisai.app`), REST & Sai Center API routes (`/api/centers/*`, `/api/sketches/*`), `/slideshow/projector`, `/about`, `/privacy`, `/terms`, `MobileBrandMenu.tsx`, instant on-approve Gemini transliteration (`transliterate.ts`), `admin@bhajamisai.app` outbound email (`email.ts`), IndexedDB & SSR caches, Firestore REST/Admin sync, and Admin Workbench |
| `apps/mobile/` | Expo 52 / React Native app (iOS, Android, Expo Web) with Firebase Auth (`AccountModal`), `CentersModal`, locked-landscape `SlideshowModal`, `ThemePickerModal`, tappable `bhaJamISai` header brand menu + About modal, 4-row multi-select Home Radio filter picker, Lyrics-First Practice Console, offline AsyncStorage cache, and concurrency-safe `SingleActiveAudioController` |
| `tools/catalog-pipeline/` | Python crawlers (`Sai Rhythms`, `SSS Media Centre`, `YouTube`), track classifier, multi-source missing-lyrics enricher (`enrich_missing_lyrics.py`), `gemini-3.8-flash` (`medium` thinking + `flex` tier) Devanagari & Japanese Kanji/Kana transliterator (`transliterate_bhajans.py`, with persistent `translitRejected` skip tracking & `402` circuit breaker), phonetic duplicate checker & auto-resolver, and sharded Firestore index publisher |
| `tools/design/` | Monochrome black pencil portrait masters (`sketches-black/`), Swift Vision mask generator (`generate_theme_sketches.swift`), and batch custom sketch border-melting tool (`melt_sketch_borders.mjs`) |
| `firestore.rules` & `firestore.indexes.json` | Cloud Firestore security rules and composite indexes for project `saibhajanverse` |
| `.github/workflows/daily-catalog-sync.yml` | Once-daily off-peak (`07:37 UTC` / `37 7 * * *`) scheduled Cloud Firestore catalog crawl, deduplication, `gemini-3.8-flash` flex transliteration, and search shard rebuild |
| `LDD.md` | Full Low-Level Design Document covering architecture, schemas, algorithms, APIs, and constraints |
| `HANDOFF-5.md` | Live deployment snapshot (`https://bhajamisai.app`), recent work summary, guardrails, and beta / mobile publishing roadmap |

---

## Prerequisites

- **Node.js**: `>= 20.0.0` (`npm` workspaces)
- **Python**: `3.11+` (for `tools/catalog-pipeline`)
- **Firebase / GitHub CLIs** (optional for deploys & manual CI runs): `firebase-tools` (via `npx firebase-tools`), `gh` CLI

---

## Quick Start (Local Development)

### 1. Install Dependencies

From the repository root:

```bash
npm install
```

For the Mobile app (separate lockfile in `apps/mobile`):

```bash
cd apps/mobile && npm install
```

For the Python catalog pipeline:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r tools/catalog-pipeline/requirements.txt
```

### 2. Configure Web Environment

Copy the example env file and populate Firebase Web SDK keys (from Firebase Console → Project Settings → Web App for `saibhajanverse`):

```bash
cp apps/web/.env.local.example apps/web/.env.local
```

Key variables in `apps/web/.env.local`:
- `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID=saibhajanverse`, `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID`
- `ADMIN_EMAIL=pschax@gmail.com` (and optional `NEXT_PUBLIC_ADMIN_EMAIL`)
- `NEXT_PUBLIC_APP_URL=http://localhost:3000`
- Optional email delivery: `RESEND_API_KEY` + `RESEND_FROM`, or `GMAIL_USER` (SMTP auth login) + `GMAIL_APP_PASSWORD` with optional `EMAIL_FROM_ADDRESS=admin@bhajamisai.app` (defaults to `admin@bhajamisai.app` via `PUBLIC_FROM_EMAIL` in `apps/web/src/lib/email.ts`; otherwise emails log to `apps/web/data/email-outbox.json` in dev)
- Optional instant on-approve transliteration: `GEMINI_API_KEY` (provisioned as a `RUNTIME` secret in App Hosting Secret Manager for production; when absent locally, Admin approvals still save cleanly and daily CI transliterates pending scripts)
- Optional Phase 1 anti-abuse & scheduled flush secrets: `TURNSTILE_SECRET_KEY` + `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (Cloudflare Turnstile widget/verification for anonymous Universal Sairam corrections & `App Feedback`; gracefully skipped in local dev when unset) and `CRON_SECRET` (Bearer auth for scheduled `POST /api/cron/flush-index` index flushes)
- Optional Phase 2 GA4 telemetry: `NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID` (enables privacy-safe `page_view` and `lyrics_script_selected` Firebase Analytics events in cloud mode; inert when unset or offline)
- Optional Admin SDK service account: `GOOGLE_APPLICATION_CREDENTIALS` (not required for local dev — Admin APIs work via Firebase Google Sign-In Bearer ID tokens against Firestore REST)
- Optional offline-only mode: set `DISABLE_CLOUD_FIRESTORE_SYNC=1` to run purely against `packages/shared/data/catalog.json`

### 3. Run the Web App & Admin Workbench

```bash
npm run dev
```

- Main app: `http://localhost:3000` (includes `Home`, `Stream Radio`, `Liked` + Saved Setlists, and `Centers`)
- Dual-screen lyrics projector: `http://localhost:3000/slideshow/projector`
- Admin Curation & Moderation Workbench: `http://localhost:3000/admin/corrections` (sign in with the verified `ADMIN_EMAIL` Google account when running in Cloud mode)

### 4. Run the Mobile App (Expo)

To enable Firebase Google/Email Sign-In and cloud sync on Mobile, create a gitignored `apps/mobile/.env.local` with the matching `EXPO_PUBLIC_FIREBASE_*` keys (`API_KEY`, `AUTH_DOMAIN`, `PROJECT_ID`, `STORAGE_BUCKET`, `MESSAGING_SENDER_ID`, `APP_ID`).

```bash
cd apps/mobile
npm start
# Or Expo Web directly:
npm run web
```

> On physical devices over Wi-Fi (`Expo Go`), `apps/mobile` automatically discovers the Metro host LAN IP on port `3000` for API calls (including `/api/centers/*`), or reads `Catalog` shards directly from Cloud Firestore REST (`saibhajanverse`). Override via `EXPO_PUBLIC_API_BASE_URL` if needed.

---

## Verification & Testing Commands

Run from the repository root:

```bash
# Shared Indic phonetics (TS + Python parity across 100+ golden vectors)
npm run test:phonetics

# Unified search engine, boolean AND/OR, bidirectional raga equivalence, tempo, shard sync
npm run test:search

# Recommendations, Same-Raga scoring, recording priority tiers, playlists
npm run test:recommendations

# Devotional palettes, Play Next / Up Next queue, user prefs sync, Indic script converter, setlists & slideshow helpers
npm run test:themes && npm run test:queue && npm run test:user-prefs && npm run test:scripts && npm run test:setlists

# Sai Centers & Candidate-Pool Sign-Ups (shared engine + API auth/concurrency contracts)
npm run test:centers && npm run test:phase3

# Missing-field evaluation, no-PII daily activity ring buffer & API auth / Phase 1 security contracts
npm run test:phase1

# Curation & moderation API workflows, YouTube TOS CSS/component invariants, Admin UI guards
npm run test:phase5

# Mobile catalog shard loader, playback resolver, responsive mini-dock layout & audio controller races
npm run test:mobile

# Mobile TypeScript typecheck (`apps/mobile` has its own lockfile outside root workspaces)
npm --prefix apps/mobile run typecheck

# Python catalog pipeline tests (crawler, YouTube classifier, SSSMC parser, missing-lyrics enricher, transliterator, duplicate resolver)
python3 -m unittest discover -s tools/catalog-pipeline -p 'test_*.py'   # or .venv/bin/python3

# Playwright Chromium E2E, Desktop/Mobile Light/Dark Visual Golden Baselines & Burst Check (Phase 0 + Phase 1 + Phase 2 gate)
npm run test:e2e                # Full P0 + P1 + Regular/Admin E2E role auth (`p0-auth-roles.spec.ts`) + ISR/CDN checks + 28 visual baselines
npm run test:e2e:p0             # Fast P0 release-blocking subset + visual checks
npm run test:e2e:update-snapshots  # Refresh tests/e2e/__snapshots__/ after intentional UI changes
npm run test:e2e:burst          # 500 concurrent reads + 20 concurrent audio uploads burst test (requires running server)

# Read-only dry-run audit of vocal missing-lyrics entries against live catalog shards (zero writes)
python3 tools/catalog-pipeline/enrich_missing_lyrics.py --source rest --dry-run --format summary

# Regenerate all Web & Mobile light/dark sketch alpha masks + preview contact sheets (macOS Swift + Vision)
swift tools/design/generate_theme_sketches.swift

# Batch-melt borders on custom sketches & sync to Cloud Storage
node tools/design/melt_sketch_borders.mjs --sync-cloud
```

### Non-Destructive Web Production Build Verification

Use a temporary `NEXT_DIST_DIR` so the running dev `.next` cache stays untouched, and clean up `tsconfig.json` / `next-env.d.ts` afterward:

```bash
NEXT_DIST_DIR=.next-verify npm run build && rm -rf apps/web/.next-verify && git checkout -- apps/web/tsconfig.json apps/web/next-env.d.ts
```

---

## Catalog Pipeline & Deployment

- **Rebuild Search Shards in Cloud Firestore** (skips the ~55m Sai Rhythms crawl and rebuilds `catalogMeta/latest` + `catalogIndexShards` from live Firestore docs in ~45s):
  ```bash
  gh workflow run daily-catalog-sync.yml \
    -f skip_sairhythms=true \
    -f run_duplicate_check=false \
    -f run_auto_resolve_duplicates=false
  ```
- **Run On-Demand Delta Transliteration** (uses `gemini-3.8-flash`, `thinking_level="medium"`, `service_tier="flex"`, and supports optional `transliterate_bhajan_ids` or `transliterate_model`):
  ```bash
  gh workflow run daily-catalog-sync.yml \
    -f skip_sairhythms=true \
    -f run_youtube=false \
    -f run_sssmediacentre=false \
    -f run_enrich_missing_lyrics=false \
    -f run_duplicate_check=false \
    -f run_auto_resolve_duplicates=false \
    -f run_transliterate_bhajans=true \
    -f transliterate_limit=200
  ```
- **Deploy Firestore Rules & Indexes**:
  ```bash
  npx -y firebase-tools@latest deploy --only firestore:rules,firestore:indexes --project saibhajanverse
  ```
- **Firebase App Hosting (`https://bhajamisai.app`)**: Backend `bhajami-web` (`us-central1`) configured via root `package.json` (`apphosting:build`), `apphosting.yaml` (`scripts.runCommand`), and `firebase.json` (`rootDir: "."`):
  ```bash
  npx -y firebase-tools@latest deploy --only apphosting --project saibhajanverse --non-interactive
  ```

---

## Important Conventions

1. **Single-Source Phonetics**: Never diverge TypeScript ([packages/shared/src/phonetics.ts](./packages/shared/src/phonetics.ts)) from Python ([tools/catalog-pipeline/phonetics.py](./tools/catalog-pipeline/phonetics.py)). Edit [packages/shared/data/indic-phonetics.json](./packages/shared/data/indic-phonetics.json) and verify with `npm run test:phonetics`.
2. **Firestore Security Rules Budget**: Keep [firestore.rules](./firestore.rules) under Firestore's 1,000-expression limit. Use the specialist `firestore-rules-author` agent workflow when editing rules.
3. **Never Commit Local Runtime Artifacts**: Keep `apps/web/data/duplicate-clearance-log.jsonl`, `apps/web/.env.local`, and temporary `.next*` artifacts untracked.
4. **Search Cache Busting**: Client IndexedDB (`bhajami_cache_v1`) only invalidates cached `Bhajan` docs when `catalogMeta/latest.version` increments. Admin mutations record pending IDs via `recordAdminCatalogMutation` and flush atomically into shards.
