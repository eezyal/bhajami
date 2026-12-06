# bhaJamISai — 100k-User Scalability, Security, Performance, Testing & Observability Master Plan

> **Source**: Synthesized from 2 rounds of multi-model (`pro`) adversarial review (Hostile Systems & FinOps Critic, Codebase & Security Auditor, Skeptical YAGNI Architect) in side conversation [`8b7c8e9d-c0bc-49aa-91f4-562bb07a54b3`](conversation://8b7c8e9d-c0bc-49aa-91f4-562bb07a54b3).
> **Workspace**: `/Users/chax/.gemini/antigravity/scratch/bhajami` (Firebase project `saibhajanverse`, App Hosting backend `bhajami-web`, `https://bhajamisai.app`).
> **User Approvals Confirmed**:
> 1. Approved all phases (Playwright Phase 0 → Phase 1 → Phase 2 → Phase 3 → Phase 4 → Phase 5).
> 2. Approved enabling **Cloudflare R2** (`$0` fixed, `$0/GB` egress) on orange-cloud subdomain `cdn.bhajamisai.app` (keeping `bhajamisai.app` apex grey-cloud for App Hosting SSL) + **Cloudflare Turnstile** (`$0`).
> 3. Approved **Resend Free (`$0`)** with 30-min admin digest (optional `$20/mo` Pro before major festivals).
> 4. Approved adding **App Feedback + local no-PII daily activity ring buffer** (Web + Mobile) and **Admin Metrics Dashboard** (Live Users, DAU/WAU/MAU, Lyrics Language/Script breakdown).

---

## Non-Negotiable Architecture Decisions & Pitfalls to Avoid

1. **Apex SSL Constraint**: `bhajamisai.app` apex MUST remain Cloudflare **DNS-only (grey cloud)** for Firebase App Hosting SSL ([HANDOFF-4.md](../HANDOFF-4.md#L13-L15)). Only the R2 subdomain `cdn.bhajamisai.app` is orange-clouded. Therefore, IP extraction on `bhajamisai.app` must peel GFE `X-Forwarded-For` (`xff[len - 2]`, never leftmost `split(',')[0]`).
2. **Regional Indic Scripts Derive from Devanagari, Not Roman**: `resolveBhajanLyricsSets()` in [indic-script-convert.ts](../packages/shared/src/indic-script-convert.ts#L790-L868) derives all 8 regional Indic scripts from `devanagari`. Hence **Tier-A1** (`index.v{N}.json`: Roman lyrics + full musical metadata) + lazy **Tier-A2** (`deva.v{N}.json`, fetched only when `preferredScript !== 'roman'`).
3. **No Global Cache Wipes**: Put `changedBhajanIds[]` in `meta.json` and remove `clearCachedBhajans()` / `cachedCloudDetails.clear()` full wipes ([index-cache.ts](../apps/web/src/lib/index-cache.ts#L74-L76), [catalog-store.ts](../apps/web/src/lib/catalog-store.ts#L857), [App.tsx](../apps/mobile/App.tsx#L679)).
4. **No Over-Engineered Subsystems**:
   - **NO** multi-hop `deltas/41-42.json` diff engine (single immutable Brotli `index.v{N}.json` + `changedBhajanIds[]`).
   - **NO** 9 separate `overrides-{script}.json` packs.
   - **NO** custom Service Worker (`sw.js` risks breaking `/__/auth/*` Google Sign-In, Safari `206` audio, Next.js `ChunkLoadError`).
   - **NO** Web Worker search (defer unless profiling shows `>100ms`; `search.ts` already uses O(1) maps + `Int32Array` bitmasks + `requestIdleCallback` + `useDeferredValue`).
   - **NO** Cloud Tasks (use Next.js 15 `after()` + Resend + 30-min Cloud Scheduler digest; always keep writing audit docs to Firestore `mail` for [AdminModerationClient.tsx](../apps/web/src/components/AdminModerationClient.tsx#L1708-L1748) Outbox tab).
   - **NO** `slots/{slotId}` subcollection split (`MAX_SESSION_SLOTS = 120`, keep embedded) and **NO** Firestore `onSnapshot` for live center sessions (leaks drafts under `firestore.rules:1166`, blocks logged-out `?sessionShare=`, and spikes reconnect reads).
   - **NO** Firebase Anonymous Auth (`+$275/mo` past 50k MAU) and **NO** reCAPTCHA Enterprise App Check on read traffic (`$1/1k` past 10k/mo/org).
   - **NO** permanent `minInstances: 2, cpu: 2, memoryMiB: 2048` idle burn; keep `minInstances: 0, cpu: 1, memoryMiB: 1024, maxInstances: 100` (`$0` idle) and bump `minInstances: 2` (`1 vCPU / 1 GiB`) only for 48h festival events (`~$1.73`).
5. **Backwards Compatibility for `0.1.0` Mobile Binaries**:
   - Keep dual-publishing slim `catalogIndexShards` + `catalogMeta/latest` in Firestore until `0.1.0` retires.
   - Keep `POST /api/uploaded-audio` streaming fallback (`busboy`, 10 MB cap, 3/hr/IP) and legacy `/api/uploaded-audio?file=...` `GET` `302` bridge so existing `0.1.0` installs and stored recordings keep working.
   - `expo-file-system` requires a native EAS/Store `0.2.0` binary build (cannot ship via OTA to `0.1.0` without runtime guard).
6. **CSP & Popup Pitfall**: `Cross-Origin-Opener-Policy` MUST be `same-origin-allow-popups` (NOT `same-origin`) so Google `signInWithPopup` and `/slideshow/projector` (`window.open` + `BroadcastChannel`) keep working.

---

## Phase 0: Pre-Overhaul Playwright E2E, Visual Golden Baseline & Perf/Security Gate
**Effort:** 1–2 days | **Cost:** `$0`

- **Setup**: Add `@playwright/test` + `tests/e2e/` + `npm run test:e2e`, running against production `next build && next start` (local deterministic seeded mode + optional staging smoke project).
- **Matrix**: Desktop (`1440×900`) + Mobile Web (`390×844`) × Light + Dark themes.
- **Global Invariants on Every Test**: `0` `pageerror`, `0` `console.error`, `0` `securitypolicyviolation` (CSP), `0` broken images/sketch masks (`naturalWidth > 0`), golden `toHaveScreenshot()` baselines.
- **P0 Specs (Release-Blocking)**:
  - `P0-1`: Home boot, FOUC-free Light/Dark theme persistence, devotional sketch rendering (`/`).
  - `P0-2`: Local search & compound facet filtering (`"sundara"`, `"गणेश"`, `"ganesha 6 beat"`, `"raga hamsadhwani"`, `"telugu"`).
  - `P0-3`: Bhajan reader, musical metadata card, multi-script switching (`Roman` → `Devanagari` → `Telugu` → `Tamil` → `Kannada` → `Japanese`), auto-translit `Suggest fix` badge.
  - `P0-4`: Cold deep-link & shared URL hydration (`/?bhajan=<slug>`, `?playlist=...`, `?sessionShare=...`).
  - `P0-5`: Media playback surface (YouTube iframe + direct audio + audio/video toggle, 0 CSP blocks).
  - `P0-6`: Slideshow mode & `/slideshow/projector` popup + `BroadcastChannel` sync (`COOP` check).
  - `P0-7`: `Suggest Change` / `Suggest Fix` form draft preservation + Universal Sairam submission.
  - `P0-8`: Auth shell (`/__/auth/*` proxy) + Guest Library/Likes/Recently Played/Temporary Playlist persistence.
  - `P0-9`: Offline resilience (`context.setOffline(true)`) + `error.tsx` recovery UI.
  - `P0-10`: API security & cache-header smoke (`/api/health` <50ms, `/api/share/playlists` auth `401`, bad audio upload rejection, CSP/HSTS/COOP/`s-maxage` headers).
- **P1 Specs (Pre-Release)**:
  - `P1-1`: Sai Centers directory, join flow, invite-code brute-force `429`, `pending` vs `active` badges.
  - `P1-2`: Sai Centers session signup, curation, live follow-along polling + `visibilityState` pause.
  - `P1-3`: Community audio upload E2E (tiny MP3 fixture, 0 CORS/CSP errors).
  - `P1-4`: Admin Moderation Workbench (`/admin/corrections`), Outbox tab XSS safety, manual `"Flush Search Index"`.
  - `P1-5`: Admin custom sketch upload & size rejection (>2 MB) + deity tagging.
  - `P1-6`: Personal Setlists CRUD & authenticated share link.
  - `P1-7`: Mobile viewport overflow check (`scrollWidth <= innerWidth` at `390×844` & `360×800`).
  - `P1-8`: Synthetic concurrency burst check (500 concurrent reads + 20 concurrent audio uploads; assert p95 `<300ms`, `0%` 5xx, Node RSS `<450 MiB`).

---

## Phase 1: Security Lockdown, Server Crash-Stoppers & Web App Feedback
**Effort:** 1–2 days | **Cost:** `$0`

1. **Firestore Rules & Indexes**:
   - [firestore.rules](../firestore.rules#L598-L609), [L1105-L1123](../firestore.rules#L1105-L1123): Remove `isValidUniversalSairamFields` and all direct client `create`/`update` on `lyricCorrections` (route strictly via `/api/corrections` Admin SDK).
   - [firestore.rules](../firestore.rules#L1165-L1166): Block `isActiveCenterMember` from reading `status == 'draft'` sessions.
   - [firestore.indexes.json](../firestore.indexes.json): Add `(submitterUid ASC, createdAt DESC)` composite index.
2. **API Auth, Anti-Abuse & Rate Limits**:
   - [api/share/playlists/route.ts](../apps/web/src/app/api/share/playlists/route.ts#L10): Require auth (`resolveCenterRequestActor`), max 10 KB body, 90-day `expiresAt` Firestore TTL.
   - [api/corrections/route.ts](../apps/web/src/app/api/corrections/route.ts#L171-L214), [L354-L355](../apps/web/src/app/api/corrections/route.ts#L354-L355): Bind `submitterEmail` to verified `auth.user.email`; add per-UID rate limits on corrections, follow-ups (`sanitizeAudioSubmission` on `submit_followup`), `/api/centers/requests`, `/api/centers/[centerId]/join` (invite-code lockout), and slot thread `sendEmailPing`; persist `saveNewCorrection()` **before** email.
   - Wire **Cloudflare Turnstile (`$0`)** on Web anonymous Universal Sairam submissions & feedback.
   - Fix `X-Forwarded-For` (`xff[len - 2]`) and cap in-memory rate-limit maps (`5,000` LRU).
3. **Security Headers, XSS Fix & Error Boundaries**:
   - [next.config.ts](../apps/web/next.config.ts): Add `HSTS`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `X-Frame-Options: SAMEORIGIN`, `COOP: same-origin-allow-popups`, and build-time hashed CSP (allowing `FOUC_BOOT_SCRIPT`, YouTube, Firebase Auth, Turnstile, GA4, GCS/R2, SSS Media Centre audio).
   - Sanitize `mail.htmlBody` rendering in [AdminModerationClient.tsx](../apps/web/src/components/AdminModerationClient.tsx#L1744) (sandboxed `<iframe srcDoc>`).
   - Add `apps/web/src/app/error.tsx` and `apps/web/src/app/global-error.tsx`.
4. **Server Hot Paths, Stampedes & Transactional Sync**:
   - [api/health/route.ts](../apps/web/src/app/api/health/route.ts#L8-L18): Zero-I/O `200 OK { ok: true }`.
   - [catalog-store.ts](../apps/web/src/lib/catalog-store.ts#L781-L968) & [sketch-store.ts](../apps/web/src/lib/sketch-store.ts#L260-L298): Single-flight in-flight `Promise` dedup on `getCatalogIndex`, `getBhajanDetail`, `listAllDevotionalSketches`; remove global `cachedCloudDetails.clear()`; check `getCachedServerBhajan` before `getRawCatalog` + O(1) `Map`; add `ifGenerationMatch` on GCS `sketches/manifest.json` writes.
   - Remove `flushPendingCatalogIndexIfQuiet()` from `GET /api/bhajans` & `GET /api/admin/curation`; move to authenticated 30-min Cloud Scheduler cron (`CRON_SECRET`) with Firestore transaction monotone epoch lock coordinated with [index_builder.py](../tools/catalog-pipeline/index_builder.py#L534-L590). Unify `indexHash` to SHA-256 across TS & Python; remove `.slice(-200)` truncation on `pendingBhajanIds`.
5. **App Feedback + Local No-PII Daily Activity Ring Buffer (Web)**:
   - Shared `packages/shared/src/activity-log.ts`: bounded daily ring buffer (`<=100` events / `16 KB`, auto-rolls midnight UTC, strict allowlist — zero PII/queries/emails/tokens).
   - Add **`App Feedback`** link alongside `About Us | Contact Us | Privacy Policy` in [JamStudioClient.tsx](../apps/web/src/components/JamStudioClient.tsx#L3769-L3777) and [MobileBrandMenu.tsx](../apps/web/src/components/MobileBrandMenu.tsx#L138-L145) + one-click **"Report This Crash"** inside `error.tsx` / `global-error.tsx`.
   - Add `POST /api/feedback` (Turnstile + rate limit `5/hr` + `<=24 KB` cap → Admin SDK write to `appFeedback/{id}`). Update [privacy/page.tsx](../apps/web/src/app/privacy/page.tsx).

---

## Phase 2: Static App Shell, Local-First Tier-A1/A2 Catalog, Built-In CDN & Telemetry Hooks
**Effort:** 2–4 days | **Cost:** `$0` idle (`~$15–20`/100k spike until Phase 3 R2)

1. **Static/ISR App Shell + Built-In App Hosting Cloud CDN**:
   - [page.tsx](../apps/web/src/app/page.tsx): Remove `force-dynamic` and 3,537-entry SSR JSON; serve `~10 KB` cacheable shell (`revalidate = 300`, 5-min deploy propagation), SSR metadata only for `/?bhajan=<slug>`.
   - Add `GET /api/catalog-meta` (`Cache-Control: public, max-age=30, s-maxage=60, stale-while-revalidate=300`) returning `{ version, totalBhajans, stats, changedBhajanIds, updatedAt }`.
   - Versioned `GET /api/bhajans?v={N}`, `GET /api/bhajans/[id]?v={N}`, `GET /api/sketches?v={N}` → `Cache-Control: public, max-age=31536000, s-maxage=31536000, immutable` when `v` matches live version.
   - [JamStudioClient.tsx](../apps/web/src/components/JamStudioClient.tsx#L410), [L853](../apps/web/src/components/JamStudioClient.tsx#L853), [L874](../apps/web/src/components/JamStudioClient.tsx#L874), [L919](../apps/web/src/components/JamStudioClient.tsx#L919): Drop `{ cache: 'no-store' }` and boot-time Firestore `getDoc('catalogMeta/latest')`.
2. **Tier-A1 Universal Roman+Metadata Index + Lazy Tier-A2 Devanagari Master**:
   - **Tier-A1 (`index.v{N}.json`, ~400–550 KB Brotli)**: Full Roman lyrics + all musical/filter metadata (`beat`, `tala`, `ragaName`, `tempo`, `gentsPitchRaw`, `ladiesPitchRaw`, `deity`, `language`, `slugAliases`, `recordingCount`, `hasDirectAudio`, `missingFields`) + short native keywords for Japanese/CJK/Russian. Media & extras load lazily.
   - **Tier-A2 (`deva.v{N}.json`, ~200–280 KB Brotli)**: Compact `id -> devanagari lines` lookup fetched lazily ONLY when `preferredScript !== 'roman'`, preserving instant 9-script rendering via [indic-script-convert.ts](../packages/shared/src/indic-script-convert.ts#L790-L868).
3. **Web Memory & Bug Fixes**:
   - [index-cache.ts](../apps/web/src/lib/index-cache.ts#L11-L76): Singleton `Promise<IDBDatabase>` + `onversionchange`; surgical eviction using `changedBhajanIds` (remove global wipe); cap `memBhajans` Map at 80.
   - [SlideshowOverlay.tsx](../apps/web/src/components/SlideshowOverlay.tsx#L209-L255): Sliding-window hydration (`current - 2 .. current + 6`) + cap React `bhajanCache` LRU at ~80 entries (exempting active slide/playing IDs).
   - [SuggestCorrectionDialog.tsx](../apps/web/src/components/SuggestCorrectionDialog.tsx#L209-L269): Initialize form draft once per `(open, bhajan?.id)`.
   - [search.ts](../packages/shared/src/search.ts#L486-L509): Drop retained `wordCache` after compilation.
4. **GA4 Telemetry Hooks (Start Collecting History Early)**:
   - Wire `firebase/analytics` on Web (`page_view` + `lyrics_script_selected` once/session & on script switch) so DAU/WAU/MAU & script data start accumulating immediately for Phase 5 (`$0`).

---

## Phase 3: Cloudflare R2 (`cdn.bhajamisai.app`), Zero-RAM Audio & Digest Emails
**Effort:** 2–3 days | **Cost:** `$0` idle (`$0` catalog/audio egress at 100k!)

1. **Cloudflare R2 Subdomain `cdn.bhajamisai.app`**:
   - Orange-cloud CNAME `cdn.bhajamisai.app` → R2 bucket (`$0` fixed, `10 GB` + `10M` Class B/mo free, `$0/GB` egress).
   - Monotone-locked publish-before-manifest pipeline (`catalog-index-sync.ts` + `index_builder.py`): upload changed `bhajans/{id}.{hash}.json` → `catalog/v{N}/index.json` + `deva.json` → verify `200` → upload `meta.json` (`s-maxage=30, stale-while-revalidate=60`).
   - Move [sketch-store.ts](../apps/web/src/lib/sketch-store.ts) manifest + PNGs to R2 `sketches/...`.
2. **Zero-RAM Quarantined Audio Pipeline**:
   - Web & Mobile `0.2.0+`: GCS V4 Signed `PUT` into `pending-audio/` (`x-goog-content-length-range: 1024,15728640`, MIME lock, `Content-Disposition: attachment`, 30-day TTL **only** on `pending-audio/`). On approval: 64-byte Range magic-byte check → copy to immutable R2 `cdn.bhajamisai.app/community-audio/{id}-{hash}.{ext}` (`immutable`, CORS Range headers, `nosniff`). Update [firestore.rules](../firestore.rules#L488).
   - Legacy `0.1.0` Mobile compat: Stream `POST /api/uploaded-audio` via `busboy` (sniff first 64 bytes → `cloudFile.createWriteStream()`, 0 MB RAM buffer, 10 MB cap, `3/hr/IP`).
   - `GET /api/uploaded-audio` bridge: `302` to R2 (`s-maxage=86400`) for approved audio; `302` with `Cache-Control: private, no-store` to 15-min signed GCS URL for pending admin previews.
   - Stream/cap size check before buffering in [api/admin/sketches/route.ts](../apps/web/src/app/api/admin/sketches/route.ts#L66-L71).
3. **Non-Blocking Emails & Resend 100/Day Guard**:
   - Add `RESEND_API_KEY` + `RESEND_FROM` to [apphosting.yaml](../apphosting.yaml); always persist audit record in Firestore `mail`.
   - 30-min Cloud Scheduler cron sends **one admin digest email** covering new pending corrections + feedback (`<=48/day`, stays inside Resend 100/day free cap).
   - Moderator replies (`approve`/`reject`/`request_info`) run via Next.js 15 `after()` + Resend.

---

## Phase 4: Mobile `0.2.0` Native Storage, Mobile Feedback & Sai Centers 100k Scale-Out
**Effort:** 2–3 days | **Cost:** `$0` idle (`~$3–$30` per 100k festival event)

1. **Mobile `0.2.0` Native Build**:
   - Install `expo-file-system` in [apps/mobile/package.json](../apps/mobile/package.json) (native EAS/Store build); move [mobile-storage.ts](../apps/mobile/src/lib/mobile-storage.ts) catalog + bhajans off Android's 2 MB `AsyncStorage` limit into `FileSystem.documentDirectory` (80-item RAM LRU + `changedBhajanIds` eviction).
   - Replace top-level static JSON imports in [cloud-catalog.ts](../apps/mobile/src/lib/cloud-catalog.ts#L19-L20) with lazy `expo-asset` / `require()` offline fallback.
   - Point `0.2.0` catalog/bhajan reads to `cdn.bhajamisai.app` (**0 Firestore boot reads**), wire native Play Integrity / App Attest (`$0`) on write endpoints, wire GA4 Measurement Protocol (`lyrics_script_selected`), and add root `ErrorBoundary` + **`App Feedback`** menu item ([App.tsx](../apps/mobile/App.tsx#L5993-L6015)).
2. **Sai Centers 100k Live Scale-Out**:
   - Keep `slots[]` embedded (`MAX_SESSION_SLOTS = 120`).
   - On coordinator mutations to active/shared sessions, publish compact read-only projection to `cdn.bhajamisai.app/live-session/{shareToken}.json` (`max-age=2, s-maxage=4, stale-while-revalidate=8`).
   - Update [CentersView.tsx](../apps/web/src/components/CentersView.tsx#L410-L425) & [CentersModal.tsx](../apps/mobile/src/components/CentersModal.tsx#L346-L368) to poll CDN every `5–8s + jitter`, **paused when `document.visibilityState !== 'visible'`**, with `ETag`/`304`.
   - Replace `listCentersForUser` full collection scan ([center-store.ts](../apps/web/src/lib/center-store.ts#L422-L433)) with R2 `centers-directory.json` (`s-maxage=60`) + `collectionGroup('members').where('uid', '==', actor.uid)` (fixes 10-center cap & missing `pending` badges).
   - Shard `centers/{id}.memberCount` across 10 counter docs (`centers/{id}/shards/0..9`).
3. **Cloud Run Burst Config & Festival Runbook**:
   - [apphosting.yaml](../apphosting.yaml): `minInstances: 0, cpu: 1, memoryMiB: 1024, concurrency: 80, maxInstances: 100`.
   - 48h festival runbook: temporarily set `minInstances: 2` (`~$1.73`/48h) + optional 1-month Resend Pro (`$20`).

---

## Phase 5: Admin Metrics Dashboard & Feedback Triage Tab
**Effort:** 1–2 days | **Cost:** `$0`

1. **`GET /api/admin/metrics`** (Admin-only, 5-min in-memory cache):
   - Queries **Google Analytics Data API (`$0`)** via existing GCP service account:
     - **Live Concurrent Users** (`runRealtimeReport`, Web vs Mobile)
     - **DAU / WAU / MAU** (`active1DayUsers`, `active7DayUsers`, `active28DayUsers` + 30-day trend)
     - **Lyrics Language / Script Usage** (`lyrics_script_selected` over 1d / 7d / 30d)
   - Also reads daily GitHub Actions rollup doc `adminMetrics/signedInSummary` (exact ad-blocker-proof `users/{uid}.preferredScript` counts).
2. **Admin Workbench Tabs (`/admin/corrections`)**:
   - **Metrics Tab**: Live users badge, DAU/WAU/MAU cards + trend, script share bar chart (GA4 global + signed-in exact).
   - **App Feedback Tab**: Triage list of `appFeedback` submissions (status: `new` / `reviewed` / `resolved`) with collapsible viewer for the attached no-PII daily activity log.

---

## Budget Summary

| Environment | Total Monthly / Event Spend |
| :--- | :--- |
| **Normal Month (~1k DAU)** | **`$0–$1 / month`** (all services within free tiers; Gemini 3.8 Flash `<$1/mo` on admin edits only) |
| **100k Simultaneous Festival Spike** | **`~$3–$30 / event`** (`$0` R2 egress, `$0` Turnstile/GA4, `~$1.73` 48h `minInstances: 2`, `~$0.50–$2` Firestore writes/profiles, optional `$20` Resend Pro; **`$0` AI Studio increase**) |
