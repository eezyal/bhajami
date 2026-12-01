# bhaJami — Sai Bhajan Search, Radio & Crowdsourced Curation

bhaJami (`saibhajanverse`) is a cross-platform Web (Next.js 15 / React 19 PWA) and Mobile (Expo 52 / React Native) platform for discovering, listening to, singing, and crowdsourcing metadata for Sai Bhajans.

For complete system architecture, schemas, algorithms, API contracts, and CI/pipeline internals, see [LDD.md](./LDD.md). For active continuation context and live database snapshots, see [HANDOFF-3.md](./HANDOFF-3.md).

---

## Key Capabilities

- **Cross-Script Indic Search**: Search seamlessly across Roman spelling variations (`Gauri`/`Gowri`, `Paahi`/`Pahi`, `Bhajo Rey`/`Bhajorey`, `Mey`/`May`/`Mei`/`Mein`), 9 native Indic scripts (`Devanagari`, `Telugu`, `Tamil`, `Kannada`, `Malayalam`, `Bengali`, `Gujarati`, `Odia`, `Gurmukhi`), and compound phrases.
- **Boolean & Multi-Facet Queries**: Combine filters naturally with `and`, `or`, `in`, and `with` (e.g., `"devi and mohanam"`, `"devi or krishna"`, `"devi or krishna in mohanam"`, `"japanese and 7 beat"`, `"slow and devi"`), with bidirectional paired raga equivalence (`Mohanam <-> Bhoop`, `Kalyani <-> Yaman`, etc.) and 6 canonical speeds (`Slow`, `Medium Slow`, `Medium`, `Medium Fast`, `Fast`, `Very Fast`).
- **Audio-First Radio & Playlist Player**: Instant Random Stream, personalized `For You`, `Liked Playlist`, and 1-click full-result **Play as Playlist** for both exact search matches and Same-Raga suggestions, with sticky Audio/Video toggle, scrollable lyrics, script switching, pitch references, and responsive minimized player dock across mobile, tablet, and desktop.
- **Cross-Language Linking**: Connects translated bhajan editions in-app (`"Note: The <Language> version of this bhajan is here."`) without mixing distinct-language entries.
- **Admin Curation & Crowdsourcing Workbench (`/admin/corrections`)**: Review community lyric/metadata/audio submissions, two-way contributor follow-up emails, side-by-side duplicate resolution (`Needs Verification`), missing lyrics curation, and rapid 6-button (`S`, `MS`, `M`, `MF`, `F`, `VF`) tempo/cadence tagging.

---

## Repository Layout

| Directory / File | Description |
| :--- | :--- |
| `packages/shared/` | Shared TypeScript types, Indic phonetics & 9-script transliterator, inverted search engine, raga/tempo/beat facet parser, recommendations, pitch math, line diffing |
| `apps/web/` | Next.js 15 App Router web frontend, REST API routes, IndexedDB cache, Firestore REST/Admin sync, and Admin Workbench |
| `apps/mobile/` | Expo 52 / React Native app (iOS, Android, Expo Web) with offline AsyncStorage cache and concurrency-safe `SingleActiveAudioController` |
| `tools/catalog-pipeline/` | Python crawlers (`Sai Rhythms`, `SSS Media Centre`, `YouTube`), track classifier, phonetic duplicate checker & auto-resolver, and sharded Firestore index publisher |
| `firestore.rules` & `firestore.indexes.json` | Cloud Firestore security rules and composite indexes for project `saibhajanverse` |
| `.github/workflows/daily-catalog-sync.yml` | Twice-daily scheduled Cloud Firestore catalog crawl, deduplication, and search shard rebuild |
| `LDD.md` | Full Low-Level Design Document covering architecture, schemas, algorithms, APIs, and constraints |
| `HANDOFF-3.md` | Current catalog snapshot (`v48`), operational guardrails, and next-step continuation guide |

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

- Main app: `http://localhost:3000`
- Admin Curation & Moderation Workbench: `http://localhost:3000/admin/corrections` (sign in with the verified `ADMIN_EMAIL` Google account when running in Cloud mode)

### 4. Run the Mobile App (Expo)

```bash
cd apps/mobile
npm start
# Or Expo Web directly:
npm run web
```

> On physical devices over Wi-Fi (`Expo Go`), `apps/mobile` automatically discovers the Metro host LAN IP on port `3000` for API calls, or reads `Catalog` shards directly from Cloud Firestore REST (`saibhajanverse`). Override via `EXPO_PUBLIC_API_BASE_URL` if needed.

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

# Missing-field evaluation & API auth contracts
npm run test:phase1

# Curation & moderation API workflows, YouTube TOS CSS/component invariants, Admin UI guards
npm run test:phase5

# Mobile catalog shard loader, playback resolver, responsive mini-dock layout & audio controller races
npm run test:mobile

# Mobile TypeScript typecheck
./node_modules/.bin/tsc -p apps/mobile/tsconfig.json --noEmit

# Python catalog pipeline tests (crawler, YouTube classifier, SSSMC parser, duplicate resolver)
python3 -m unittest discover -s tools/catalog-pipeline -p 'test_*.py'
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
