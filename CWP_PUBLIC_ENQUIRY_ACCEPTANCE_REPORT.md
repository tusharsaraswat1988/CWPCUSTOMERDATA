# CWP Public Enquiry — Final Release Closure & Acceptance Report

**Date:** 2026-12-30  
**Branch:** `main`  
**Verified DB:** DB-DEV (`ep-weathered-frost-bi6gwflo`) — Production untouched.

## 1. Defects Found & Resolved in Release Closure

| Severity | Finding | Fix Applied |
|---|---|---|
| **P0** | `Content-Security-Policy` in `server.js` blocked `challenges.cloudflare.com` (missing `script-src`, `connect-src`, and `frame-src`). | Added `https://challenges.cloudflare.com` to `script-src`, `connect-src`, and added `frame-src 'self' https://challenges.cloudflare.com`. |
| **P0** | Homepage `#bookingModal` (`public/js/home.js`) still posted to hardened `POST /api/leads` without a challenge token, causing guaranteed `400` failures on submit. | Replaced `window.openBookingModal(...)` in `public/js/home.js` to redirect cleanly to `/book?service=<car\|solar\|both>&ref=<plan>`. Bumped cache-buster `?v=2.2.9`. |
| **P1** | Turnstile verification did not bind `action` or `hostname`. | Added `action: 'public_service_enquiry'` in `public/js/book.js` and verified `action` + `hostname` (`TURNSTILE_ALLOWED_HOSTNAMES` / `CUSTOM_DOMAIN` / `RAILWAY_PUBLIC_DOMAIN`) in `services/publicEnquirySecurity.js`. |
| **P1** | Reusing an `idempotencyKey` with a different phone/service returned the original row instead of rejecting conflict. | Added `409 IDEMPOTENCY_CONFLICT` guard on mismatched `(submitted_phone, service_choice)` in `services/publicEnquiryService.js` and `routes/v1/publicEnquiryRouter.js`. |
| **P2** | CSS `.enq-btn-ghost { display: inline-flex; }` overrode browser `[hidden]` rule on `#enqRemovePinBtn`. | Added `[hidden] { display: none !important; }` in `public/css/book.css` and bumped `?v=1.0.1`. |

## 2. City Directory & Migration Audit

- **City Directory (`data/indianCities.js`):** **287 cities** across all **36 Indian States & Union Territories**, **0 duplicate IDs**, **0 duplicate `(name, state)` pairs**.
- **Migration 115 (`migrations/115_public_enquiry_and_coverage.sql`):** Discovered cleanly by `migrations/migrate.js` (`85` total SQL migrations, order `113 → 114 → 115`, normalized SHA-256 prefix `53080da557c7f148`). Strictly additive, idempotent, preserves all existing rows.

## 3. Verification Evidence

- `tests/test_public_enquiry_suite.js`: **18 / 18 passed** (city directory, coverage, 3-field validation, null numerics, conditional stripping, challenge verification/replay, fail-closed prod mode, WhatsApp URL privacy, idempotency replay, concurrent phone race protection, demand summary uniqueness).
- **Live HTTP & Browser Closure Check:**
  - `PASS`: CSP allows Turnstile (`script-src`, `frame-src`, `connect-src`) and Google Maps.
  - `PASS`: HTTP idempotency conflict returns `409`.
  - `PASS`: `#enqRemovePinBtn` is hidden when no pin is selected.
  - `PASS`: Homepage `openBookingModal()` redirects cleanly to `/book?service=solar`.
- **Responsive Overflow Matrix:** `0` overflow issues across `320×568`, `360×800`, `375×812`, `390×844`, `412×915`, `430×932`, `768×1024`, `1024×768`, `1440×900`, `1920×1080`.
- **DB-DEV Cleanup:** All synthetic test rows deleted from `public_enquiry_submissions`, `service_locations`, `customers`, and `auth_rate_limits` (`enq_%`).

## 4. Production Activation Checklist (Owner Execution)

1. **Cloudflare Turnstile:** Create a Managed widget in Cloudflare Dashboard for `cwpdetailers.in` (+ `www.cwpdetailers.in` if used).
2. **Railway Env Vars:** Set `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_ALLOWED_HOSTNAMES=cwpdetailers.in,www.cwpdetailers.in`, and verify `TRUST_PROXY=true`.
3. **Google Maps:** Ensure `Maps JavaScript API` and `Geocoding API` are enabled, HTTP-referrer restricted for `cwpdetailers.in/*`, and billing/quota caps configured. (Form still submits cleanly if unavailable.)
4. **Database Migration:** Run canonical `node migrations/migrate.js` against production DB **only** with owner authorization so `115_public_enquiry_and_coverage.sql` is applied and checksum-recorded.
5. **Git & Deploy:** Commit/push the release-closure fixes (`server.js`, `public/js/home.js`, `public/home.html`, `public/book.html`, `public/css/book.css`, `public/js/book.js`, `services/publicEnquirySecurity.js`, `services/publicEnquiryService.js`, `routes/v1/publicEnquiryRouter.js`, docs) to `main` and deploy.
6. **Post-Deploy Checks:** Verify `GET /book` returns `200` with CSP including `challenges.cloudflare.com`, homepage CTA redirects to `/book`, Turnstile renders, test enquiry creates a lead visible in Admin Leads (`City & Coverage` + `Website` source), and test row is archived/cleaned up.
7. **Rollback Procedure:** Revert app deployment on Railway if needed. Migration `115` is strictly additive and nullable; previous app versions continue running safely without dropping columns or tables.

## 5. Production Readiness Verdict

**CONDITIONAL READY** — Code, security hardening, CSP, legacy homepage redirect, idempotency conflict handling, and DB-DEV verification are complete. Production activation requires only the owner-reserved steps above (Turnstile env vars, authorized Migration 115 run on prod, and final commit/push/deploy).
