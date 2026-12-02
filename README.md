# bhaJami — Sai Bhajan Search, Radio & Crowdsourced Curation

bhaJami (`saibhajanverse`) is a cross-platform Web (Next.js 15 / React 19 PWA) and Mobile (Expo 52 / React Native) platform for discovering, listening to, singing, and crowdsourcing metadata for Sai Bhajans.

For complete system architecture, schemas, algorithms, API contracts, and CI/pipeline internals, see [LDD.md](./LDD.md). For active continuation context and live database snapshots, see [HANDOFF-3.md](./HANDOFF-3.md).

---

## Key Capabilities

- **Cross-Script & Full-Lyrics Indic Search**: Search seamlessly across Roman spelling variations (`Gauri`/`Gowri`, `Paahi`/`Pahi`, `Bhajo Rey`/`Bhajorey`, `Mey`/`May`/`Mei`/`Mein`), 9 native Indic scripts (`Devanagari`, `Telugu`, `Tamil`, `Kannada`, `Malayalam`, `Bengali`, `Gujarati`, `Odia`, `Gurmukhi`), compound phrases, and deduplicated full-bhajan stanza lyrics (`v50` index).
- **Boolean & Multi-Facet Queries**: Combine filters naturally with `and`, `or`, `in`, and `with` (e.g., `"devi and mohanam"`, `"devi or krishna"`, `"devi or krishna in mohanam"`, `"japanese and 7 beat"`, `"slow and devi"`), with bidirectional paired raga equivalence (`Mohanam <-> Bhoop`, `Kalyani <-> Yaman`, etc.) and 6 canonical speeds (`Slow`, `Medium Slow`, `Medium`, `Medium Fast`, `Fast`, `Very Fast`).
- **Audio-First Radio, Multi-Version Switcher, Rich Filters & Up-Next Queue**: Instant Random Stream (with Language, Deity, Raga, Beat/Tala, and Tempo filters), personalized `For You`, `Liked Playlist`, `+ Next` / `+ Queue` playback queue (`packages/shared/src/queue.ts`), and 1-click **Play as Playlist** for search matches and Same-Raga suggestions, with sticky Audio/Video toggle, prominent **Version Switcher (`♫ Versions (idx/N)` / `♫ idx/N`)** accessible across Full Stream, Minimized Player Dock, and Projector/Slideshow modes (`RecordingVersionsModal`), scrollable lyrics, script switching, pitch references, and responsive minimized player dock across mobile, tablet, and desktop.
- **12 Devotional Themes & 14-Sketch Dynamic Light/Dark Mask Backdrop (Web & Mobile)**: 8 light + 4 dark WCAG AA devotional palettes (`packages/shared/src/themes.ts`) — including **Prashanthi Home · Dawn/Dusk** and **Human Values · Dawn/Dusk** — paired with a 14-portrait monochrome black graphite pencil gallery (`tools/design/sketches-black/`, exported into dual single-channel alpha masks via `tools/design/generate_theme_sketches.swift`: `mask-*.png` stroke masks for light themes and Apple-Vision-segmented positive chiaroscuro `mask-dark-*.png` masks for dark themes so dark modes glow warmly without photo-negative inversion). On every fresh Web/Mobile load a non-repeating random sketch is selected across all 14 portraits, dynamically recolored via CSS/native masking to match any switched theme (`sketchInk`, `sketchOpacity` `0.39–0.40` home / `0.43–0.45` projector), carried cleanly into Projector/Slideshow view (including `REQUEST_STATE` BroadcastChannel sync and landscape right-stage centering), and complemented by translucent bhajan cards (`68–72%` slabs / `40%` projector card Web & Mobile) while keeping lyrics sharp and readable.
- **Unified Account, Greeting & Community Contributions**: Google & Email Sign-In on Web & Mobile with `"Sairam, <first_name>!"` greeting (and **`Sairam !!`** when signed out), Account Sheet (`AuthDialog` / `AccountModal`), cloud-synced favorites (using offline delta queues so cross-device unlikes never resurrect), cross-device **Recently Played** ("Jump Back In") history sync (`users/{uid}.recentlyPlayed` refreshing automatically on focus/foreground), practice preferences, minimized-dock border/tint flash & resume feedback, boot/SSR cache optimizations, and in-place **`Suggest Lyrics`** buttons on bhajan lyrics panels supporting signed-out `"Universal Sairam"` community submissions into the Admin Queue.
- **Instant Quick-Project, Multi-Song Slideshow & Dual-Screen Projector**: Launch full-screen lyrics projection from any track row, the Web Stream font-size toolbar (`Projector`), or the Mobile minimized player (`⛶` beside `Hide Lyrics`). When launched during stream/playlist playback (`followStream`), automatic track transitions and manual Prev/Next navigation remain continuously in full-screen projector mode until closed. Automatically adapts between clean centered portrait stacking and a **1/3 left controls + meaning / 2/3 right huge-lyrics split layout** in landscape (`>= 500px` wide) with wrapped-line auto-font sizing (`20–54px`) and a collapsible rail (`«` / `☰`). Supports dual-script split, blackout (`B`), keyboard controls, offline pre-caching, dedicated dual-screen `/slideshow/projector` (`BroadcastChannel`), and owner-only **Saved Setlists** (`users/{uid}/setlists/{id}`).
- **Sai Centers & Candidate-Pool Sign-Ups → Slideshow**: Admin-created Sai Centers (`/api/centers/*`), invite-code & coordinator-approval onboarding, multi-singer candidate pools (`preventDuplicateBhajan: false` default toggleable mid-window, `maxSlotsPerSinger: 2` default, `isLeadSinger: true` default), privacy-minimized zero-PII rosters, coordinator lead selection & lineup ordering, and 1-click **Open Session in Slideshow** with lead singer & pitch attribution.
- **Cross-Language Linking**: Connects translated bhajan editions in-app (`"Note: The <Language> version of this bhajan is here."`) without mixing distinct-language entries.
- **Admin Curation & Crowdsourcing Workbench (`/admin/corrections`)**: Review community lyric/metadata/audio submissions, two-way contributor follow-up emails, side-by-side duplicate resolution (`Needs Verification`), missing lyrics curation, and rapid 6-button (`S`, `MS`, `M`, `MF`, `F`, `VF`) tempo/cadence tagging.

---

## Repository Layout

| Directory / File | Description |
| :--- | :--- |
| `packages/shared/` | Shared TypeScript types, Indic phonetics & 9-script transliterator, inverted search engine, raga/tempo/beat facet parser, recommendations, pitch math, line diffing, themes (`themes.ts`), queue (`queue.ts`), user prefs (`user-prefs.ts`), setlists (`setlists.ts`), Sai Centers (`centers.ts`) |
| `apps/web/` | Next.js 15 App Router web frontend, REST & Sai Center API routes (`/api/centers/*`), `/slideshow/projector`, IndexedDB & SSR caches, Firestore REST/Admin sync, and Admin Workbench |
| `apps/mobile/` | Expo 52 / React Native app (iOS, Android, Expo Web) with Firebase Auth (`AccountModal`), `CentersModal`, `SlideshowModal`, `ThemePickerModal`, offline AsyncStorage cache, and concurrency-safe `SingleActiveAudioController` |
| `tools/catalog-pipeline/` | Python crawlers (`Sai Rhythms`, `SSS Media Centre`, `YouTube`), track classifier, multi-source missing-lyrics enricher (`enrich_missing_lyrics.py`), phonetic duplicate checker & auto-resolver, and sharded Firestore index publisher |
| `tools/design/` | Monochrome black pencil portrait masters (`sketches-black/`) and Swift Vision mask generator (`generate_theme_sketches.swift`) producing Web & Mobile light stroke + dark chiaroscuro alpha masks |
| `firestore.rules` & `firestore.indexes.json` | Cloud Firestore security rules and composite indexes for project `saibhajanverse` |
| `.github/workflows/daily-catalog-sync.yml` | Twice-daily scheduled Cloud Firestore catalog crawl, deduplication, and search shard rebuild |
| `LDD.md` | Full Low-Level Design Document covering architecture, schemas, algorithms, APIs, and constraints |
| `HANDOFF-3.md` | Current catalog snapshot (`v52`), Phase 1–3 & UI status, guardrails, and next-step continuation guide |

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
- Optional email delivery: `RESEND_API_KEY` + `RESEND_FROM`, or `GMAIL_USER` + `GMAIL_APP_PASSWORD` (otherwise emails log to `apps/web/data/email-outbox.json` in dev)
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

# Devotional palettes, Play Next / Up Next queue, user prefs sync, setlists & slideshow helpers
npm run test:themes && npm run test:queue && npm run test:user-prefs && npm run test:setlists

# Sai Centers & Candidate-Pool Sign-Ups (shared engine + API auth/concurrency contracts)
npm run test:centers && npm run test:phase3

# Missing-field evaluation & API auth contracts
npm run test:phase1

# Curation & moderation API workflows, YouTube TOS CSS/component invariants, Admin UI guards
npm run test:phase5

# Mobile catalog shard loader, playback resolver, responsive mini-dock layout & audio controller races
npm run test:mobile

# Mobile TypeScript typecheck
./node_modules/.bin/tsc -p apps/mobile/tsconfig.json --noEmit

# Python catalog pipeline tests (crawler, YouTube classifier, SSSMC parser, missing-lyrics enricher, duplicate resolver)
python3 -m unittest discover -s tools/catalog-pipeline -p 'test_*.py'

# Read-only dry-run audit of vocal missing-lyrics entries against live catalog shards (zero writes)
python3 tools/catalog-pipeline/enrich_missing_lyrics.py --source rest --dry-run --format summary

# Regenerate all Web & Mobile light/dark sketch alpha masks + preview contact sheets (macOS Swift + Vision)
swift tools/design/generate_theme_sketches.swift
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
- **Deploy Firestore Rules & Indexes**:
  ```bash
  npx -y firebase-tools@latest deploy --only firestore:rules,firestore:indexes --project saibhajanverse
  ```
- **Firebase App Hosting**: Backend `bhajami-web` is configured via `firebase.json` and `apphosting.yaml`.

---

## Important Conventions

1. **Single-Source Phonetics**: Never diverge TypeScript ([packages/shared/src/phonetics.ts](./packages/shared/src/phonetics.ts)) from Python ([tools/catalog-pipeline/phonetics.py](./tools/catalog-pipeline/phonetics.py)). Edit [packages/shared/data/indic-phonetics.json](./packages/shared/data/indic-phonetics.json) and verify with `npm run test:phonetics`.
2. **Firestore Security Rules Budget**: Keep [firestore.rules](./firestore.rules) under Firestore's 1,000-expression limit. Use the specialist `firestore-rules-author` agent workflow when editing rules.
3. **Never Commit Local Runtime Artifacts**: Keep `apps/web/data/duplicate-clearance-log.jsonl`, `apps/web/.env.local`, and temporary `.next*` artifacts untracked.
4. **Search Cache Busting**: Client IndexedDB (`bhajami_cache_v1`) only invalidates cached `Bhajan` docs when `catalogMeta/latest.version` increments. Admin mutations record pending IDs via `recordAdminCatalogMutation` and flush atomically into shards.
