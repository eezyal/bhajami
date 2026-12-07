# bhaJamISai — Phase 4 Festival Burst & Mobile `0.2.0` Operations Runbook

This runbook covers preparing `https://bhajamisai.app` and `https://cdn.bhajamisai.app` for major 48-hour festival spikes (e.g., Mahashivaratri, Gurupurnima, Birthday, Akhanda Bhajan — up to **100,000 simultaneous devotees**) while maintaining **$0 idle cost** the rest of the year.

---

## 1. Baseline Architecture (Always-On, `$0` Idle)

- **Firebase App Hosting (`apphosting.yaml`)**: `cpu: 1`, `memoryMiB: 1024`, `minInstances: 0`, `concurrency: 80`, `maxInstances: 100`.
  - **Guardrail**: Never add `scripts.buildCommand` to `apphosting.yaml` (breaks npm workspace resolution).
- **Cloudflare R2 CDN (`cdn.bhajamisai.app`)**:
  - Catalog index (`catalog/v{N}/index.json`), Tier-A2 Devanagari pack (`catalog/v{N}/deva.json`), individual bhajans (`bhajans/{id}.v{N}.json`), sketches (`sketches/...`), and approved community audio (`community-audio/...`) all serve at `$0/GB` egress.
  - Public Sai Centers directory (`centers-directory.json`, `s-maxage=60`) + live session read projections (`live-session/{shareToken}.json`, `max-age=2, s-maxage=4, stale-while-revalidate=8`).
- **Sai Centers Anti-Hotspot Architecture**:
  - `listCentersForUser` reads `centers-directory.json` from R2 + `collectionGroup('members').where('uid', '==', uid)` (supports >10 centers and `pending` badges with zero collection scan).
  - Member count mutations write `FieldValue.increment(delta)` to distributed shards `centers/{id}/shards/0..9` (eliminating Firestore's 1 write/sec single-document limit during join bursts).
  - Live follow-along polling (`CentersView.tsx`, `JamStudioClient.tsx`, `CentersModal.tsx`) polls R2 CDN every `5–8s + jitter` with `If-None-Match` / `304`, automatically pausing when the browser tab is hidden or mobile app is backgrounded.

---

## 2. Pre-Festival 48-Hour Burst Checklist (T-2 Hours)

1. **Pre-Warm Cloud Run (`~$1.73` for 48 hours)** — eliminates cold starts during peak minute-1 arrival:
   - Temporarily change `minInstances: 0` → `minInstances: 2` in [apphosting.yaml](../apphosting.yaml) (keep `cpu: 1`, `memoryMiB: 1024`, `concurrency: 80`, `maxInstances: 100`).
   - Deploy:
     ```bash
     npx -y firebase-tools@latest deploy --only apphosting --project saibhajanverse --non-interactive
     ```
2. **Optional Email Headroom (`$20` for 1 month, only if >100 moderation emails/day expected)**:
   - Upgrade Resend to Pro temporarily if running a global community submission drive; otherwise the 30-min coalesced admin digest stays under `<=48` emails/day inside Resend Free (`$0`).
3. **Verify Edge Endpoints Before Going Live**:
   ```bash
   curl -fsS https://bhajamisai.app/api/health
   curl -fsS https://cdn.bhajamisai.app/meta.json | head -c 400
   curl -sI https://cdn.bhajamisai.app/centers-directory.json | grep -iE "^(http|cache-control|cf-cache-status)"
   ```
4. **Verify Live Session Share Link Projection**:
   - Have the Devotional Coordinator start the session (`in_progress`) and verify `https://cdn.bhajamisai.app/live-session/<shareToken>.json` returns `HTTP 200` with `Cache-Control: public, max-age=2, s-maxage=4, stale-while-revalidate=8`.

---

## 3. Post-Festival Scale-Down Checklist (T+48 Hours)

1. Revert `minInstances: 2` → `minInstances: 0` in [apphosting.yaml](../apphosting.yaml) and redeploy App Hosting so idle compute returns to `$0`.
2. If Resend Pro was enabled for the event, downgrade back to Resend Free.
3. Inspect `appFeedback` submissions and daily no-PII diagnostic logs for any device-specific regressions reported during the event.

---

## 4. Mobile `0.2.0` Native Release Notes

- `apps/mobile` (`0.2.0`, `ios.buildNumber: 2`, `android.versionCode: 2`) adds `expo-file-system`, which requires a **native EAS / Store build** (cannot be delivered to `0.1.0` installs via OTA alone, though `mobile-storage.ts` guards `expo-file-system` at runtime so `0.1.0` falls back cleanly).
- Configure optional EAS env vars before `eas build --platform all --profile production`:
  - `EXPO_PUBLIC_CDN_BASE_URL=https://cdn.bhajamisai.app`
  - `EXPO_PUBLIC_PUBLIC_WEB_URL=https://bhajamisai.app`
  - `EXPO_PUBLIC_GA4_MEASUREMENT_ID` & `EXPO_PUBLIC_GA4_API_SECRET` (optional, for GA4 Measurement Protocol script/screen metrics)
  - Firebase App Check (Play Integrity / App Attest) provider registration via `registerMobileAppCheckProvider` when native App Check is enabled in the EAS build.
