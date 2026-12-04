# bhaJamISai Beta Testing & Public Launch Checklist

Reference checklist for taking **`bhaJamISai`** (`saibhajanverse`, live Web at **`https://bhajamisai.app`**) from live Web beta testing through crash/performance hardening to public **Android** & **iOS** store releases.

---

## 1. Web Hosting & Custom Auth Domain — LIVE ✅

- **Live Production URL**: `https://bhajamisai.app` (Firebase App Hosting backend `bhajami-web`, region `us-central1`, Cloud Run `1` vCPU / `1024 MiB`, `minInstances: 0`, `maxInstances: 20`).
- **DNS & SSL (Cloudflare)**: `A` (`35.219.200.10`), `TXT` (`fah-claim=...`), and `_acme-challenge_...` `CNAME` set to **DNS only** (grey cloud); Google-managed SSL active (`HOST_ACTIVE`, `OWNERSHIP_ACTIVE`, `CERT_ACTIVE`).
- **Custom Auth Domain & Legal Pages**:
  - `authDomain` configured to `bhajamisai.app` across `apphosting.yaml`, `firebase-client.ts`, `mobile-firebase.ts`, and `firebase.json`.
  - [next.config.ts](../apps/web/next.config.ts) proxies `/__/auth/:path*` to `saibhajanverse.firebaseapp.com/__/auth/:path*`.
  - [privacy/page.tsx](../apps/web/src/app/privacy/page.tsx) (`/privacy`) and [terms/page.tsx](../apps/web/src/app/terms/page.tsx) (`/terms`) deployed live.
  - Cloud Secret Manager secrets (`NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID`, `FIREBASE_SERVICE_ACCOUNT_JSON`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`) provisioned and granted to `bhajami-web`.
- **Redeploy command**:
  ```sh
  npx -y firebase-tools@latest deploy --only apphosting --project saibhajanverse --non-interactive
  ```

---

## 2. Firebase Auth & Google Cloud Branding — CONFIGURED ✅

- **Firebase Authentication (`saibhajanverse`)**: `bhajamisai.app` authorized alongside `saibhajanverse.firebaseapp.com` and `localhost`.
- **Google Cloud OAuth Client & Branding**: `https://bhajamisai.app` JS origin, `https://bhajamisai.app/__/auth/handler` redirect URI, and `https://bhajamisai.app/privacy` + `/terms` configured.
  - *Optional quick polish*: Update **App name** in Google Cloud Auth Platform → Branding from `bhaJami` to `bhaJamISai` if you want the exact new capitalization on Google's consent screen.

---

## 3. Firestore Security Rules & Composite Indexes — LIVE ✅

- **Security Rules (`firestore.rules`)**: Deployed to `saibhajanverse` (covering Phase 1–3 Sai Centers, `users/{uid}`, `setlists`, and anonymous Universal Sairam `lyricCorrections`).
- **Composite Indexes (`firestore.indexes.json`)**:
  - `lyricCorrections`: `(status ASC, createdAt DESC)`
  - `bhajans`: `(deity ASC, title ASC)`, `(matchStatus ASC, updatedAt DESC)`, `(lyricsMissing ASC, updatedAt DESC)`
  - `ingestionRuns`: `(source ASC, startedAt DESC)`
- Redeploy rules/indexes whenever changed:
  ```sh
  npx -y firebase-tools@latest deploy --only firestore:rules,firestore:indexes --project saibhajanverse
  ```

---

## 4. Web Beta Testing + Crash / Perf / Security Audit + Android & iOS Publishing (Next)

### A. Web Beta QA (`https://bhajamisai.app`)
- [ ] Desktop Chrome/Safari & mobile iOS Safari / Android Chrome pass: Google Sign-In (`bhajamisai.app`), Email Sign-In, `Stillness & Minimalism` guest default, and signed-in gating for `Liked` & `Recently Played`.
- [ ] Verify theme switcher across all 12 palettes renders the 5 theme-matched top-left icons and border-melted Swami portraits cleanly.
- [ ] Verify fresh Home/Stream random shuffle across reloads and `🔀 Refresh Picks`, locked-landscape Mobile Projector, and `Auto` font/picture ratio edge cases.
- [ ] Smoke-test Sai Centers workflows, share links, and `/admin/corrections` (incl. Sketches Studio).

### B. Crash, Performance & Security Analysis
- [ ] Profile Cloud Run cold-start & SSR `/` latency; decide whether `minInstances: 1` or SSR caching adjustments are warranted.
- [ ] Audit client error boundaries (`error.tsx`, `global-error.tsx`), mobile unhandled promise/WebView crash logging, and Next.js security/CSP headers.
- [ ] Security audit of all `/api/*` auth guards, rate limiters under multi-instance Cloud Run, and `firestore.rules`.

### C. Android & iOS Store Readiness (Expo EAS)
- [ ] Wire **native Google Sign-In** for iOS/Android builds and add **Sign in with Apple** (required by Apple App Store when third-party social login is present on iOS).
- [ ] Verify end-to-end **in-app Account & Data Deletion** (mandatory for both Apple App Store & Google Play Store).
- [ ] Export `1024 × 1024` RGB (no-alpha) iOS App Store icon + Android adaptive foreground icon + splash icon from the brightened `bhaJamISai` brand icon and configure `apps/mobile/app.json`.
- [ ] Set `EXPO_PUBLIC_API_BASE_URL=https://bhajamisai.app` and `EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN=bhajamisai.app` in EAS environment config.
- [ ] Build & submit:
  ```sh
  cd apps/mobile
  npx eas login
  npx eas build --platform all --profile preview      # Internal APK + TestFlight QA
  npx eas build --platform all --profile production   # Play Store AAB + App Store IPA
  npx eas submit --platform all --profile production
  ```
