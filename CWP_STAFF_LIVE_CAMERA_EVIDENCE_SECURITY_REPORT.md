# CWP Staff Live Camera Only, Secure GPS Evidence & Anti-Fraud Security Report

**Date:** 2026-12-30  
**Repository:** `tusharsaraswat1988/CWPCUSTOMERDATA` (`e:\CWP DATA APP`, branch `main`)  
**Scope:** Staff PWA service evidence workflows, backend capture session security, GPS & geofence validation, anti-fraud duplicate detection, immutable evidence ledger, and Admin Job Report integration.

---

## 1. Executive Summary

A forensic audit of the CWP Staff App confirmed that all service evidence workflows (DCC, Car Not Present, Special Job Start/Complete, and Solar Visit Completion) shared `PhotoCaptureField` (`staff-react/src/components/ui.jsx`), which exposed a **Gallery** button and `<input type="file" accept="image/*" />`. Backend endpoints also accepted raw base64 payloads and arbitrary external `http(s)://` / `/uploads/` URLs without capture sessions, duplicate detection, or an immutable evidence ledger.

This remediation implements a centralized, end-to-end **Live-Camera-Only Service Evidence Capture & Anti-Fraud Architecture** across the Staff PWA, Express `/api/v1/*` backend, PostgreSQL schema (Migration `113_evidence_capture_security.sql`), and Admin Job Report (`ServiceJobReport.jsx`).

---

## 2. Prioritized Forensic Audit Findings & Remediations

| ID | Severity | Finding | Root Cause | Remediation |
|---|---|---|---|---|
| **CRIT-01** | Critical | Gallery upload enabled across all staff service evidence workflows | `PhotoCaptureField` rendered a Gallery button and `<input type="file" accept="image/*" />` | Replaced with `LiveCameraCaptureDialog` using `navigator.mediaDevices.getUserMedia()`. Zero `<input type="file">`, gallery pickers, drag-and-drop, or clipboard paste in service evidence paths. |
| **CRIT-02** | Critical | No backend capture session / replay protection | Staff could POST arbitrary base64 directly to `/dcc-completions`, `/special-jobs/:id/start`, `/complete`, `/solar-visits/:id/complete` | Added `evidence_capture_sessions` table + `POST /api/v1/workforce/me/evidence/sessions`. Server-issued short-lived (120s), single-use, staff- and target-bound tokens validated and consumed atomically. |
| **CRIT-03** | Critical | No exact/near-duplicate detection or immutable evidence ledger | Bare URLs stored in `dcc_daily_jobs.photo_url` and `service_jobs.*_photos` with no hashes or audit metadata | Added `service_evidence_records` table. Server computes SHA-256 (rejects exact duplicates with HTTP 409) and compares client-derived 64-bit `dHash` (flags near duplicates for admin review). |
| **CRIT-04** | Critical | Weak/cached GPS validation | `captureSoftGps` cached up to 60–120s; backend used client status strings and hardcoded 200m radius | `LiveCameraCaptureDialog` calls `captureFreshGps({ timeoutMs: 10000 })` (`maximumAge: 0`). Backend `evaluateGpsEvidence` computes coordinate validity, timestamp age (default 15s), accuracy (preferred 30m / max 150m), and geofence (default 100m). |
| **HIGH-05** | High | Offline sync could bypass live evidence classification | `offlineSyncService.processCompletionBatch` wrote synced photos directly as `completed` with no integrity classification | Hardened `offlineSyncService` to block external URLs, validate magic bytes, reject exact duplicates, and classify synced offline evidence strictly as `offline_live_camera` / `offline_evidence`. |
| **HIGH-06** | High | Arbitrary external URL injection | Multiple backend services accepted client-supplied `http(s)://` or `/uploads/` URLs | Added `hasArbitraryExternalUrl` guards across `dccExecutionService`, `specialJobsService`, `offlineSyncService`, and `solarContractLifecycleService`. |
| **MED-07** | Medium | Silent photo overwrite on completed DCC jobs | `recordDailyCleanWithPhoto` allowed `isPhotoRetake` by staff | Staff attempts to replace accepted DCC evidence now fail with HTTP 409 `EVIDENCE_IMMUTABLE`. Admin invalidation requires `POST /api/v1/workforce/evidence/:evidenceId/invalidate` with mandatory reason. |
| **MED-08** | Medium | Missing verification summary in Admin Job Report | `ServiceJobReport.jsx` showed photos and basic GPS boolean only | Added `evidenceSummary` & `evidenceRecords` from `jobReportService.js` displaying honest verification labels, capture source, duplicate/fraud flags, GPS accuracy, and capture vs server receipt timestamps. |

---

## 3. Architecture & Implemented Files

- **Database Migration:** `migrations/113_evidence_capture_security.sql`
  - `public.evidence_capture_sessions` (short-lived, single-use tokens, nonces, staff/target/BU binding)
  - `public.service_evidence_records` (immutable ledger: SHA-256, perceptual `dHash`, GPS metrics, geofence result, `evidence_source`, `verification_status`, `fraud_flags`, invalidation audit fields)
- **Backend Services & Routes:**
  - `services/evidenceSecurityService.js` (centralized policy, capture session lifecycle, GPS evaluation, duplicate detection, immutable ledger)
  - `routes/v1/workforceRouter.js` (`GET /me/evidence/policy`, `POST /me/evidence/sessions`, `POST /evidence/:evidenceId/invalidate`)
  - `services/dccExecutionService.js`
  - `services/specialJobsService.js`
  - `services/offlineSyncService.js`
  - `services/solarContractLifecycleService.js`
  - `services/jobReportService.js`
- **Staff PWA (React 19 + Vite 6):**
  - `staff-react/src/components/LiveCameraCaptureDialog.jsx` (rear camera default, camera switching, torch where supported, fresh GPS chip, session status chip, `dHash` computation, Retake / Confirm & Save, strict stream track cleanup, zero gallery fallback)
  - `staff-react/src/components/ui.jsx` (`PhotoCaptureField` strictly backed by `LiveCameraCaptureDialog`)
  - `staff-react/src/modules/JobsPage.jsx` (atomic `/complete` submission with `captureSessionToken`, `perceptualHash`, `clientCapturedAt`, fresh GPS; removed 2-step external URL round-trip)
  - `staff-react/src/modules/StaffSolarVisitsPanel.jsx`
  - `staff-react/src/lib/i18n.jsx`
  - Note: `staff-react/src/components/PhotoCropDialog.jsx` (staff **profile photo** only) was intentionally preserved per policy.
- **Admin Portal (React 19 + Vite 6):**
  - `admin-react/src/components/ServiceJobReport.jsx` (Section D evidence verification badge, capture source, duplicate/flag summary, capture vs receipt timestamps)
- **Tests:**
  - `tests/evidence-capture-security.test.js`

---

## 4. Residual PWA Security Limitations & Native App Readiness

A web browser / PWA **cannot** cryptographically prove that pixels originated from a physical camera sensor (e.g., against virtual cameras, rooted OS spoofing, or a user photographing another phone's screen). Accordingly:

- UI labels use honest operational wording (`Evidence Checks Passed`, `Location Unverified`, `Suspicious Evidence`, `Offline Evidence`, `Administrative Exception`, `Legacy Evidence`, `Rejected Evidence`).
- **Never** claimed as 100% fraud-proof physical camera provenance.
- Future native-app hardening path: Android CameraX/Camera2 APIs, **Google Play Integrity API**, **Apple App Attest**, hardware-backed metadata signing, and randomized live capture challenges.

---

## 5. Verification Results (Final Closure Cycle)

- **Server-side image integrity (`services/imageIntegrityService.js`):**
  - Pure-Node JPEG/PNG/WebP header parser validates authoritative `width`/`height` and rejects decompression bombs (`> 6000px` or `> 25 MP`) and tiny images (`< 160px`).
  - JPEG APP0–APP15 & COM metadata segments are stripped before computing `strippedSha256` and the deterministic 64-bit server-side structural fingerprint.
  - Client-provided `perceptualHash`, `imageWidth`, and `imageHeight` are strictly ignored.
  - Transaction-scoped PostgreSQL advisory locks (`pg_advisory_xact_lock`) protect concurrent duplicate checks.
- **GPS freshness hardening:**
  - `LiveCameraCaptureDialog.jsx` refreshes GPS automatically at actual shutter click if cached fix is older than 12 seconds.
  - `evaluateGpsEvidence` flags and marks both stale (`> 15s`) and future (`> 60s ahead`) GPS timestamps as unverified.
- **Backend syntax checks (`node --check`):** Passed for all 8 backend modules including `imageIntegrityService.js`.
- **Adversarial security unit tests (`node --test tests/evidence-capture-security.test.js`):** **11/11 passed** (capture sessions, replay, expiry, cross-staff/target, external URL rejection, decompression bombs, tiny images, EXIF/APP1 metadata stripping, future/stale/invalid/null-island GPS, workflow static file-input audit).
- **Core repository regression tests:**
  - `test_connection_resolver.js`: **7/7 passed**
  - `test_db_guard_security.js`: **16/16 passed**
  - `test_startup_safety.js`: **passed**
  - `test_phase1c_migration_safety.js`: **11/11 passed**
  - `test_wp02_staff_me_today_auth.js`: **7/7 passed**
- **Staff TypeScript check (`npm run typecheck:staff`):** Passed (0 errors).
- **Production builds:** `npm run build:staff` passed (1.46s); `npm run build:admin` passed (4.89s).
- **DB-DEV Migration (`113_evidence_capture_security.sql`):** Applied & verified via official `migrations/migrate.js` runner on `ep-weathered-frost-bi6gwflo` (`checksum: a00c6d4bdaa5`, `appliedCount: 1`, `verifiedCount: 81`, `historicalExceptionCount: 0`, `sequencesSynced: true`).
- **Browser verification (`/staff` & `/admin`):** HTTP 200, zero JS/console errors (unauthenticated login gates verified in Chromium). Authenticated E2E with live camera stream and **physical mobile device verification** (Android Chrome / iOS Safari / installed PWA) remain pending owner field testing.

---

## 7. Final Closure Status Matrix (2026-12-30)

### Implemented and Verified
- **True server-side pixel-based 64-bit dHash (`sharp`):** `services/imageIntegrityService.js` decodes actual pixels via `sharp` (`limitInputPixels: 25_000_000`), validates authoritative dimensions, strips JPEG APP0–APP15/COM metadata for `strippedSha256`, and computes `sharp_pixel_dhash_64` (9×8 grayscale gradient hash). Verified against resized (480×360 → 240×180) and recompressed (Q92 → Q55) JPEG copies (Hamming distance ≤ 4, 12/12 tests passing in `tests/evidence-capture-security.test.js`).
- **Live-Camera-Only Staff PWA:** `LiveCameraCaptureDialog.jsx` + `PhotoCaptureField` (`ui.jsx`) strictly use `getUserMedia()`, zero `<input type="file">`, zero gallery fallback, fresh shutter-time GPS refresh (> 12s), camera switching, torch toggle where supported, and strict stream cleanup.
- **Capture session & replay protection:** `evidence_capture_sessions` + `POST /api/v1/workforce/me/evidence/sessions`, short-lived single-use tokens bound to staff, target, evidence type, and BU.
- **Concurrency-safe exact duplicate rejection & near-duplicate flagging:** `pg_advisory_xact_lock` inside transaction in `dccExecutionService.js` + `evidenceSecurityService.js`. Exact duplicates rejected (409); near duplicates flagged as `suspicious_evidence` rather than blocking legitimate recurring service visits.
- **Migration 113 on DB-DEV:** Applied and checksum-verified via `migrations/migrate.js` (`checksum: a00c6d4bdaa5`, 81 verified, 0 historical exceptions).
- **Builds & regression suites:** `typecheck:staff` (0 errors), `build:staff` (1.46s), `build:admin` (4.89s), `evidence-capture-security.test.js` (12/12), `test_connection_resolver.js` (7/7), `test_db_guard_security.js` (16/16), `test_startup_safety.js`, `test_phase1c_migration_safety.js` (11/11), `test_wp02_staff_me_today_auth.js` (7/7).

### Production Deployed & Verified (Railway MCP)
- **Project:** `CWP DETAILERS PROD` (`b235e7c0-a6bf-4940-9196-fbade39540c4`), environment `production`.
- **Deployment for `0c9afbe`:** `6328cb2a-8d2a-4b76-a142-7516fb047f76` — status **`SUCCESS`** (`2026-12-30T11:15:42.645Z`).
- **Pre-deploy migrations:** Railway runtime logs confirm `ALL MIGRATIONS COMPLETED SUCCESSFULLY` and `Sequences synchronized`.
- **Error logs:** `0` error rows on deployment `6328cb2a-8d2a-4b76-a142-7516fb047f76`.
- **Live HTTP probes:** `https://cwpdetailers.in/staff` → `200`, `/admin` → `200`, `/health` → `200`, `/api/v1/workforce/me/evidence/policy` (unauthenticated) → `401`.
- **Follow-up push:** This `sharp` pixel-based dHash upgrade supersedes `0c9afbe` on `origin/main` and triggers a clean Railway rebuild (`node:22-slim` Debian glibc supports `sharp` prebuilt binaries natively).

### Implemented but Not Independently Verified End-to-End
- **Authenticated live-camera E2E execution** across DCC, Car Not Present, One-Time Car Wash, Special Job Start/Complete, and Solar Cleaning against real DB-DEV staff accounts (desktop Chromium verification covered unauthenticated login-gate rendering only).

### Physical Mobile Testing Pending
- Android Chrome, Android installed PWA, iOS Safari, iOS installed PWA with real camera hardware, torch toggle, poor outdoor GPS, and interrupted 3G/4G retries.

### Residual Browser/PWA Security Limitations
- A browser/PWA cannot cryptographically prove pixels originated from a genuine physical camera sensor (virtual cameras, rooted OS spoofing, photographing another screen). Future hardening requires native Android CameraX + Google Play Integrity API / Apple App Attest + hardware-backed signing.

