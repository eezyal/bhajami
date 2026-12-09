# bhaJamISai Mobile App Store Publishing & Feature Roadmap Handoff 6

> **Primary Focus for Next Conversation:** **Android (Google Play Console) & iOS (Apple App Store / TestFlight) Publishing** for `com.saibhajanverse.bhajami` (`apps/mobile`, Expo SDK / EAS Build & Submit).
> **Parallel Context Included Below:** Complete record of the Web, AI, Audio, and Slide Template enhancements shipped in Conversation 7 so mobile store parity and future mobile feature sync stay completely aligned.
>
> Prior handoffs: [HANDOFF.md](./HANDOFF.md) → [handoff-2.md](./handoff-2.md) → [HANDOFF-3.md](./HANDOFF-3.md) → [HANDOFF-4.md](./HANDOFF-4.md) → [HANDOFF-5.md](./HANDOFF-5.md) → **HANDOFF-6.md** · Architecture internals: [LDD.md](./LDD.md) · Store checklist: [docs/public_launch_checklist.md](./docs/public_launch_checklist.md).

---

## 1. Live Environment, Repository & Conversation Lineage

- **Production Web URL:** `https://bhajamisai.app` (Firebase App Hosting backend `bhajami-web`, project `saibhajanverse`, `us-central1`)
- **Cloudflare R2 Public CDN:** `https://cdn.bhajamisai.app` (bucket `bhajami-cdn`, `$0` egress)
- **Firebase Cloud Storage:** `saibhajanverse.firebasestorage.app`
- **GitHub & Local Workspace:** `/Users/chax/.gemini/antigravity/scratch/bhajami` → `https://github.com/eezyal/bhajami.git` (`main` branch)
- **Mobile Identifiers (`apps/mobile/app.json`):**
  - App Name: **`bhaJamISai`** · Slug: `bhajami` · Scheme: `bhajami://`
  - Version: **`0.2.0`** · iOS `buildNumber: "3"` · Android `versionCode: 3` (`compileSdkVersion: 36`, `targetSdkVersion: 36`)
  - Android Package & iOS Bundle ID: **`com.saibhajanverse.bhajami`**
  - Universal Links / App Links: `applinks:bhajamisai.app` (`/.well-known/apple-app-site-association` & `/.well-known/assetlinks.json` already hosted under `apps/web/public/.well-known/`)
- **Public Store Compliance URLs (all live `HTTP 200` on `https://bhajamisai.app`):**
  - Privacy Policy: `https://bhajamisai.app/privacy`
  - Delete Account & Data (Google Play & Apple mandatory URL): `https://bhajamisai.app/delete-account`
  - Terms of Service: `https://bhajamisai.app/terms`
  - About / Support Contact: `https://bhajamisai.app/about` · `admin@bhajamisai.app` (public support email; personal `pschax@gmail.com` stays hidden in internal Admin Auth only)
- **Conversation Lineage:**
  - Conversation 6: `conversation://c9c28b75-1899-4e00-a238-d9c7ff313aed` ([HANDOFF-5.md](./HANDOFF-5.md))
  - Conversation 7 (this handoff): `conversation://4b93b240-7d65-4776-ab96-04e5bc840a23`

---

## 2. Exact Status of Android & iOS Publishing (Start Here in Next Conversation!)

### Completed Mobile Prep Already on `main`
- **`apps/mobile/app.json` & Store Assets:** `1024×1024` RGB icon, Android adaptive foreground/monochrome icons, splash screen, `ITSAppUsesNonExemptEncryption: false`, iOS `privacyManifests` (`NSPrivacyTracking: false`), Android `blockedPermissions` (strips `RECORD_AUDIO` / storage), `edgeToEdgeEnabled: true`, and `applinks:bhajamisai.app` intent filters.
- **Scale & Storage Readiness (`0.2.0`):** `expo-file-system` catalog cache off Android's 2 MB AsyncStorage cap, 80-item RAM LRU, R2 CDN-first reads, Play Integrity / App Attest `X-Firebase-AppCheck` client headers (`apps/mobile/src/lib/mobile-integrity.ts`), `MobileErrorBoundary`, `AppFeedbackModal`, and Personal Playlists parity (`MobilePlaylistModals.tsx`).
- **Firebase Android App Registration (Step B1):** Registered Android app `com.saibhajanverse.bhajami` in Firebase Console (`saibhajanverse`) and downloaded `google-services.json` to user's `~/Downloads/google-services.json` *(note: NEVER commit `google-services.json` or `GoogleService-Info.plist` to git — pass via EAS File Secrets / local gitignored copy)*.

### Immediate Next Steps for the New Mobile Publishing Conversation
1. **Unblock Play Console & Apple Developer Accounts (external verification pending as of Dec 8–9, 2026):**
   - **Google Play Console:** Identity verification documents uploaded (takes ~1–3 days). Once approved, complete **Verify contact phone number** in Play Console.
   - **Apple Developer Program:** Complete enrollment verification (~1–2 days) so App Store Connect + Team ID are active.
2. **Android First — Step B2 (`eas-cli` Login, Preview `.apk`, SHA-1/SHA-256 & Play Console Listing):**
   - Run `npx eas-cli login` in `apps/mobile` (or verify existing Expo account).
   - Place gitignored `google-services.json` (and upload as EAS file secret `GOOGLE_SERVICES_JSON` for CI/EAS cloud builds) + verify `EXPO_PUBLIC_*` EAS env vars.
   - Build Android Preview `.apk` (`eas build --platform android --profile preview`) → test on physical Android device (sign-in, audio background playback, offline catalog, projector/lyrics, Delete Account).
   - Extract Play App Signing & Upload Key **SHA-1 / SHA-256** fingerprints:
     - Add SHA-1 & SHA-256 to Firebase Console → Android App `com.saibhajanverse.bhajami`.
     - Update `apps/web/public/.well-known/assetlinks.json` with the Play App Signing SHA-256 so Android App Links auto-verify.
   - Build production `.aab` (`eas build --platform android --profile production`) → upload to Google Play **Internal Testing** (and **Closed Testing** — 12 testers / 14 days for personal Play accounts) with `https://bhajamisai.app/privacy` and `https://bhajamisai.app/delete-account`.
3. **Android Step B3 (Currently On Hold — Confirm With User Before Enabling):**
   - Enable **Firebase App Check (Play Integrity)** in Firebase Console for Android `com.saibhajanverse.bhajami` and verify `X-Firebase-AppCheck` token enforcement does not break older builds before toggling strict enforcement.
4. **iOS App Store & TestFlight Track (Once Apple Developer Account Activates):**
   - Register iOS app `com.saibhajanverse.bhajami` in Firebase Console → download `GoogleService-Info.plist` (gitignored + EAS secret).
   - **Mandatory Apple Review Requirement:** Implement & verify native **Sign in with Apple** (`expo-apple-authentication`) alongside native Google Sign-In in `apps/mobile/src/lib/mobile-firebase.ts` (required by App Store Guideline 4.8 whenever third-party social login is offered).
   - Update `apps/web/public/.well-known/apple-app-site-association` with the real Apple **Team ID**.
   - Enable **Firebase App Check (App Attest)** for iOS.
   - Run `eas build --platform ios --profile production` → TestFlight internal QA on physical iPhone/iPad (background audio, lock-screen controls, Sign in with Apple, Delete Account, dark/light themes) → App Store submission with `6.9"` / `6.5"` iPhone + `13"` iPad screenshots.

---

## 3. Parallel Web, AI, Audio & Slides Work Shipped in Conversation 7

> **Why this matters for Mobile:** All shared types, search enhancements, mood/difficulty/time-of-day tags, practice audio URLs, and 40 slide templates live in **`@bhajami/shared`** + live **Firestore / R2**, so `apps/mobile` can adopt them cleanly after store launch (or surface vibe search automatically right away because `searchBhajanIndexEntries` is shared!).

### A. Live Web & UX Upgrades Shipped Earlier in Conversation 7 (`cc6f9ba` → `8732457`)
- **Projector Mode & Impromptu Sessions:** External Projector Window keeps audio silent and hides unqueued `Next:` cue; main Projector toolbar adds `🔍 Queue Next` search/queue drawer; `Centers` tab adds **Start Impromptu Bhajan Session** (blank search slide + Om on Projector Window).
- **Marathi & Nepali Multi-Script Support:** Full Devanagari/Marathi/Nepali transliteration support wired across catalog & script switcher.
- **First-Party Unique Visitor & Active User Metrics (`/admin/corrections → Metrics`):** Live `POST /api/metrics/visit` + `adminMetrics/visitorSummary` + `users` aggregation (ad-blocker proof).
- **`"Edit"` Everywhere:** Replaced `"Suggest Change"` with `"Edit"` across Web & Mobile; added visible `✎ Edit` button (`/?bhajan=<id>&edit=1`) on `/bhajan/[slug]` SEO pages and Stream Radio toolbars.
- **`/bhajans` Directory Overhaul & Guest `"Make Slides"`:** Upgraded `/bhajans` with phonetic search, facets, "Start Here" shelves, A–Z rail, Index vs. Cards view; added Guest + Signed-in **Make Slides** workflow (`3` decks guest / `5` decks signed-in), strict `slidesOnly` no-audio mode, Beat/Lead/Key-only pills, bottom-right `NEXT UP` card, fixed-height `188px` search box, and upgraded `.pptx` export (`pptxgenjs`).

### B. Zero-Cost & Credit-Paced Feature Waves Shipped Now
1. **25 Drive `Practice Audios` Published + Practice Toggle (Zero-Cost Quick Win):**
   - Downloaded, matched, and uploaded all **25 vocal-removed MP3s** from the user's Google Drive `Practice Audios` folder to GCS `saibhajanverse.firebasestorage.app/practice-audio/{bhajanId}.mp3` (immutable public URLs) + updated Firestore `practiceAudioUrl`.
   - Added [tools/catalog-pipeline/sync_r2_assets.py](./tools/catalog-pipeline/sync_r2_assets.py) + [.github/workflows/sync-r2-assets.yml](./.github/workflows/sync-r2-assets.yml) to mirror `practice-audio/`, `pronounce-audio/`, `sync/`, and `slide-templates/` from GCS → Cloudflare R2 (`https://cdn.bhajamisai.app/...`) at `$0` egress.
   - Wired 1-tap **`🎹 Practice (No Vocals)`** toggle in [StreamRadioView.tsx](./apps/web/src/components/StreamRadioView.tsx) (Desktop & Mobile).
2. **Colab L4 GPU Audio Pipeline + Live Projector Sync Highlighting (`67d5b88`, `48ac39e`, `bf2580c`):**
   - Created turnkey resumable notebook [tools/colab/bhajami_colab_audio_pipeline.ipynb](./tools/colab/bhajami_colab_audio_pipeline.ipynb) for the user's included **200 Colab CUs/mo** (`$0` GCP compute):
     - Stage 1: **BS-RoFormer** vocal removal for remaining direct-audio MP3s → `practice-audio/{id}.mp3`.
     - Stage 2: Refrain-aware **`faster-whisper` + phonetic matching** with Sai bhajan structural priors (chorus repeat, refrain jump back to Line 0, 2nd speed) → `sync/{id}.json`.
     - Stage 3: **`librosa` + `pYIN`** acoustic pitch-span, *gamaka* agility & speed-shift difficulty analysis → Firestore `acousticProfile`.
   - Wired live audio-synced line highlighting, per-column/per-page offset isolation (`computeProjectorPageLineOffsets` / `resolveProjectorPartForSyncLine`), refrain parser (`parseBhajanLineRefrain`), and runtime audio-duration/drift compatibility guard (`isSyncTimelineCompatibleWithAudio` in [setlists.ts](./packages/shared/src/setlists.ts), [SlideshowOverlay.tsx](./apps/web/src/components/SlideshowOverlay.tsx), [projector/page.tsx](./apps/web/src/app/slideshow/projector/page.tsx)) — active **only** when audio is playing (`slidesOnly === false`).
   - Built reusable refrain-aware, `MM:SS.xx`-enforced, `ffprobe`/`afinfo` duration-validated batch aligner [tools/catalog-pipeline/align_bhajan_lyrics.py](./tools/catalog-pipeline/align_bhajan_lyrics.py) (`6/6` tests in [test_align_bhajan_lyrics.py](./tools/catalog-pipeline/test_align_bhajan_lyrics.py)) + cloud workflow [.github/workflows/align-lyric-sync.yml](./.github/workflows/align-lyric-sync.yml).
   - Verified 4 live bhajans on R2 CDN (`govinda-bolo-gopala-bolo`, `soham-soham-dhyan-karo`, `kasturi-tilakam-narayanam`, `allah-allah-karo-pukar`) and kicked off **Wave 1 (`~385` SSSMC + Practice tracks, `service_tier=flex`, `workers=4`)** in GitHub Actions Run **`#48353936388`** (`https://github.com/eezyal/bhajami/actions/runs/48353936388`), which auto-mirrors `sync/*.json` to R2 CDN and rebuilds the catalog index on completion.
3. **Wave A — 259-Raga Musicology Table + `gemini-decision-1` Tagging Across All `3,574` Bhajans:**
   - Curated all **259 catalog ragas** (Hindustani/Carnatic *rasa*, *prahar*, complexity) into [packages/shared/src/raga-musicology-data.json](./packages/shared/src/raga-musicology-data.json) + helpers in [raga-musicology.ts](./packages/shared/src/raga-musicology.ts).
   - Ran [tools/catalog-pipeline/tag_bhajan_vibes.py](./tools/catalog-pipeline/tag_bhajan_vibes.py) (`gemini-decision-1`, US\$0.10/1M input, \$0 output) across all `3,574` bhajans → wrote `moodTags`, `timeOfDay`, `difficultyLevel`, and `difficultyScore` to Firestore & index builders ([index_builder.py](./tools/catalog-pipeline/index_builder.py), [catalog-index-sync.ts](./apps/web/src/lib/catalog-index-sync.ts)).
   - Wired natural vibe queries (*"morning vibe bhajans"*, *"soul stirring shiva"*, *"beginner ganesha"*, *"practice karaoke"*) directly into shared [search.ts](./packages/shared/src/search.ts) (benefits both Web & Mobile!).
4. **Wave B — 40 Editable Slide Templates + 10 Unified Deity Medallions:**
   - Generated **10 style-consistent Deity & Sacred Medallions** (`apps/web/public/images/templates/medallions/*.png`) + **8 text-free 16:9 devotional background canvases** (`apps/web/public/images/templates/backgrounds/*.jpg`) via `gemini-nano-banana-2.1` ([generate_slide_templates.py](./tools/catalog-pipeline/generate_slide_templates.py)), paired with **6 crisp SVG vector frame overlays** ([SlideOrnamentSvg.tsx](./apps/web/src/components/SlideOrnamentSvg.tsx)) into **40 named templates** in [slide-templates.ts](./packages/shared/src/slide-templates.ts).
   - Wired the visual **40-Template Gallery Picker** & **Deity Medallion** selector into [MakeSlidesModal.tsx](./apps/web/src/components/MakeSlidesModal.tsx), [SlideshowOverlay.tsx](./apps/web/src/components/SlideshowOverlay.tsx), [projector/page.tsx](./apps/web/src/app/slideshow/projector/page.tsx), and `.pptx` export ([slides-export.ts](./apps/web/src/lib/slides-export.ts)).
5. **Wave C — 2-Stage Multi-Script Quality Audit → Admin Moderation Queue:**
   - Ran [tools/catalog-pipeline/audit_multiscript.py](./tools/catalog-pipeline/audit_multiscript.py): Stage 1 triaged **2,489** Devanagari-bearing bhajans via `gemini-decision-1` (`434` flagged); Stage 2 repaired the **top 75 highest-severity** entries and queued all `75` as `status: 'pending'` proposals in Firestore `lyricCorrections` for 1-click diff approval in `/admin/corrections`.
6. **Wave D — Unobtrusive Pronunciation Guide (`🗣️ Pronounce`) + Slow TTS Clips:**
   - Ran [tools/catalog-pipeline/build_pronunciation_guide.py](./tools/catalog-pipeline/build_pronunciation_guide.py): built **355-word Sanskrit/Indic pronunciation dictionary** (`apps/web/public/data/pronunciation-dict.json`) + pre-generated **35 top slow `en-IN` audio clips** via `gemini-3.8-flash-lite-tts` uploaded to GCS `pronounce-audio/` (with seamless `en-IN` Web Speech fallback for remaining words; script is resumable to 200+ once the temporary spend-cap velocity throttle clears).
   - Wired opt-in **`🗣️ Pronounce`** toggle + optional **`Under-line` (Bal Vikas)** interlinear mode + clickable word card with `▶ Slow` audio ([PronounceLyricsLine.tsx](./apps/web/src/components/PronounceLyricsLine.tsx), [StreamRadioView.tsx](./apps/web/src/components/StreamRadioView.tsx)).

---

## 4. GCP Billing & Credits Snapshot (Verified Live Dec 8–9, 2026)

- **Billing Account:** `My Billing Account 2` (`01D925-61A08F-EE2013`, CAD)
- **Active GCP Promotional Credits:** **`9 × CA\$14.25 = CA\$128.25`** (all `Available`, scope: **`all of Google Cloud Platform and Google Maps APIs`**, FIFO by earliest expiration):
  - **Credit #1 expires Feb 3, 2027** (`CA\$14.25`), then Jun 30, Jul 3 (×2), Aug 3, Sep 3, Oct 3, Nov 3, Dec 3, 2027.
- **Prepay – AI Studio Ledger:** `CA\$28.27` remaining as of Dec 8, 2026 *(separate from Postpay GCP credits — verify in Billing → Transactions after Waves A–D whether AI Studio drained Prepay vs. Credit #1; use Vertex AI if ever needed to burn Postpay GCP credits directly)*.
- **Hard Spend Cap (`Spend Cap AI credits`):** Raised to **CA\$50/mo** on `SaiBhajanVerse → Gemini API` (gross spend meter resets Jan 1, 2027 — can be lowered back to `CA\$20–\$25` in January).
- **Live Site Hosting Cost:** Effectively **~CA\$0.30/mo** (`Cloud Run` & `App Hosting` 100% covered by free tier; Firestore ~CA\$0.04/wk; Flash-Lite voice search ~CA\$0.03/wk).

---

## 5. Parallel Follow-Ups (Keep in Mind Outside Mobile Publishing)

1. **Live Projector Lyric-Sync Rollout Across All `1,785` Direct-Audio Bhajans:**
   - **Wave 1 (`385` SSSMC + Practice tracks, ~CA\$3.50):** Currently running in GitHub Actions Run `#48353936388` (`align-lyric-sync.yml`, auto-mirrors to R2 & republishes catalog index when done). If any tracks stop early due to soft throttling, simply re-run the same command — it skips completed `sync/{id}.json` files automatically.
   - **Wave 2 (Jan 2027, right after Spend Cap resets — ~CA\$6–\$8, first `700` Sai Rhythms tracks):**
     ```bash
     gh workflow run align-lyric-sync.yml --ref main -f scope=sairhythms -f limit=700 -f workers=4 -f service_tier=flex
     ```
   - **Wave 3 (Late Jan / Feb 2027 — ~CA\$6–\$8, remaining `700` Sai Rhythms tracks):**
     ```bash
     gh workflow run align-lyric-sync.yml --ref main -f scope=sairhythms -f limit=700 -f workers=4 -f service_tier=flex
     ```
   - **Ongoing Auto-Sync:** Optionally add a `--batch --scope all --limit 15 --service-tier flex` delta step to `daily-catalog-sync.yml` so new direct-audio bhajans get highlighted overnight automatically.
   - *(Or run **Stage 2** of [bhajami_colab_audio_pipeline.ipynb](./tools/colab/bhajami_colab_audio_pipeline.ipynb) on free Colab L4 GPU for `$0` if preferred over Gemini credits for the `1,400` Sai Rhythms tracks.)*
2. **User Action — Run Colab Notebook (Stages 1 & 3, `$0`):** Open [tools/colab/bhajami_colab_audio_pipeline.ipynb](./tools/colab/bhajami_colab_audio_pipeline.ipynb) in Google Colab (L4 GPU, included in Google AI Pro) to run **BS-RoFormer vocal removal** (`practice-audio/`) and **`librosa` + `pYIN` acoustic difficulty profiles** across direct-audio MP3s at `$0`.
3. **User Action — Lalal.ai Remaining `328.37` Minutes:** Use remaining Lalal.ai minutes (~80–100 songs) on the trickiest live Mandir choir recordings via Lalal.ai web/desktop batch uploader; drop outputs into `Practice Audios` Drive folder for future R2 sync.
4. **Admin Review (`/admin/corrections`):** Review & approve the **75 pending Multi-Script Audit repair proposals** queued by Wave C.
5. **Optional Return to Make Slides Polish:** User noted *"we will come back to slide deck in a bit"* — 40 templates & 10 Deity medallions are now ready to iterate on whenever they return to Make Slides.
6. **Optional `/bhajans` Full-Catalog ISR Note:** `/bhajans` currently prerenders at build time (`revalidate = 3600`); consider switching to R2 CDN hydration or `force-dynamic` if full 3,574 SSR listing is wanted immediately on deploy.

---

## 6. Critical Operational Guardrails

- **Web Deploy:** `npx -y firebase-tools@latest deploy --only apphosting --project saibhajanverse --non-interactive` (never add `scripts.buildCommand` to `apphosting.yaml`).
- **Non-Destructive Local Web Build:** `NEXT_DIST_DIR=.next-verify npm run build && rm -rf apps/web/.next-verify && git checkout -- apps/web/tsconfig.json apps/web/next-env.d.ts`
- **Mobile Static Guards:** Always keep `useNativeDriver: Platform.OS !== 'web'` and `style.pointerEvents` in `apps/mobile`; never commit `google-services.json`, `GoogleService-Info.plist`, or `.env.local`.
- **R2 Media Mirror & Catalog Publish:** Trigger via GitHub Actions `gh workflow run sync-r2-assets.yml` (uses repo secrets `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`).
