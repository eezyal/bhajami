# Phase 3 Operator Setup: Cloudflare R2 (`cdn.bhajamisai.app`), GCS Quarantine Lifecycle & Resend Digest

> All Phase 3 code works seamlessly **before and after** these cloud resources are enabled. When `R2_*` or `RESEND_API_KEY` are unset, the app cleanly uses Cloud CDN `/api/*` endpoints and Gmail SMTP fallback.

---

## 1. Cloudflare R2 (`cdn.bhajamisai.app` — `$0` Fixed, `$0` Egress) — Complete
- Bucket **`bhajami-cdn`** created (`WNAM`, `Standard`).
- Custom Domain **`cdn.bhajamisai.app`** attached (proxied CNAME, TLS 1.2 active; apex `bhajamisai.app` kept DNS-only grey cloud).
- CORS policy applied for `https://bhajamisai.app`, `https://www.bhajamisai.app`, and `http://localhost:3000` (`GET`, `HEAD`, `Range`, `If-None-Match`).
- Active Cloudflare Cache Rule (`http_request_cache_settings`) configured for `cdn.bhajamisai.app` (`cache: true`, `browser_ttl` & `edge_ttl: respect_origin`, Ignore Query String) to cache `.json` + audio/sketches at the edge while blocking random query-string cache busting.
- Scoped R2 credentials stored in **Firebase Secret Manager** & **GitHub Actions Secrets**, and live catalog backfilled to R2.

---

## 2. GCS Quarantine Lifecycle & Direct Signed-PUT CORS (`saibhajanverse.firebasestorage.app`) — Complete
- **30-day TTL lifecycle rule** applied strictly to `pending-audio/` (approved `community-audio/` and `sketches/` stay permanent).
- **Direct V4 Signed-PUT CORS** applied for `https://bhajamisai.app`, `https://www.bhajamisai.app`, and `http://localhost:3000`.

---

## 3. Firebase App Hosting Secrets (`bhajami-web`) & `apphosting.yaml`
- **Configured & Active**: `NEXT_PUBLIC_CDN_BASE_URL`, `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `CRON_SECRET`, and `RESEND_FROM`.
- **Optional Activation (`RESEND_API_KEY`)**: When you create a Resend account + verify `bhajamisai.app` DNS, set & grant `RESEND_API_KEY`:
  ```bash
  npx -y firebase-tools@latest apphosting:secrets:set RESEND_API_KEY --project saibhajanverse
  npx -y firebase-tools@latest apphosting:secrets:grantaccess RESEND_API_KEY --backend bhajami-web --project saibhajanverse
  ```
  And add the `RESEND_API_KEY` secret block back to [apphosting.yaml](../apphosting.yaml). Until then, emails continue seamlessly via Gmail SMTP + Firestore `mail`.

---

## 4. Cloud Scheduler 30-Min Cron Jobs (`$0` — 3 Free Jobs/Month on GCP)
Create 2 Cloud Scheduler HTTP `POST` jobs every 30 minutes (`*/30 * * * *`) with header `Authorization: Bearer <CRON_SECRET>`:
1. **`bhajami-flush-index`** → `POST https://bhajamisai.app/api/cron/flush-index`
2. **`bhajami-admin-digest`** → `POST https://bhajamisai.app/api/cron/admin-digest` (`<= 48` digest emails/day, well within Resend's 100/day free cap)
