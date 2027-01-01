# CWP DCC — Unified Admin Correction, Historical Entry & Evidence Reconciliation Report

**Date:** 2027-01-01  
**Repository:** `d:\cwp customer data app` (`https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git`)  
**Branch / Baseline:** `main` at `342b63a2` (`origin/main`)  
**Target Environment for Implementation & Testing:** DB-DEV (`ep-weathered-frost-bi6gwflo`, database `neondb`)  
**Production Safety:** `.env.prod.env` untouched; active production (`ep-still-block-bifdmum1`) untouched.

---

## 1. Existing Architecture Audit & Root Causes Identified

### Canonical Tables & Modules Reused (Zero Duplication)
- **Operational Table:** `public.dcc_daily_jobs` (canonical statuses: `auto_generated`, `completed`, `car_not_available`, `customer_skipped`, `missed`, `cancelled`; unique constraint `(job_date, vehicle_id)`).
- **Evidence Ledger:** `public.service_evidence_records` (immutable ledger supporting `is_invalidated`, `invalidated_at`, `invalidated_by`, `invalidation_reason`, `evidence_source`, `verification_status`).
- **Audit Trail:** `public.audit_logs` (`entity_type = 'dcc_daily_job'`, `entity_id = job.id::text`, already indexed on `(entity_type, entity_id)`).
- **Entitlement Reconciliation:** `services/dccEntitlementService.js` (`overrideDccJobStatusWithEntitlement`, `punchDccJobWithEntitlement`, `resolveAndLockDccEntitlement`).
- **Media & Integrity Pipeline:** `services/mediaSecurityService.js`, `services/evidenceSecurityService.js`, `services/mediaUploadService.js`.
- **Admin Frontend:** `admin-react/src/modules/OperationsPage.jsx` → `DCCJobDetailDrawer.jsx`.

### Root Causes / Operational Gaps Found
1. **No correction provenance or optimistic concurrency** on `dcc_daily_jobs` (`version`, `correction_source`, `photo_source`, `corrected_at`, `corrected_by`, `active_evidence_id`).
2. **Incomplete reversal behavior** in `overrideDailyCleanReportStatus`: flipping `completed` → non-completed did **not** remove `photo_url`, did **not** invalidate `service_evidence_records`, did **not** clear GPS verification fields, and did **not** record `audit_logs` entries.
3. **Stale offline overwrite risk** in `punchDccJobWithEntitlement`: delayed offline staff submissions could overwrite a newer Admin correction via `ON CONFLICT (job_date, vehicle_id) DO UPDATE`.
4. **Minimal Admin UI**: `DCCJobDetailDrawer.jsx` only exposed a bare inline status dropdown with no actual executing staff selector, structured reason codes, optional image upload/remove/replace, consequence confirmation, or Correction History timeline.
5. **Missing historical entry flow**: Historical `No Record` dates in the Service Month History calendar had no safe eligibility-checked creation path.

---

## 2. Database Migration

**File:** `migrations/132_dcc_admin_correction_provenance.sql` (checksum `37c5dee7da4b`)  
**Applied to DB-DEV via `migrations/migrate.js`:** `appliedCount=1, verifiedCount=100, historicalExceptionCount=0, sequencesSynced=true`.

### Changes (Additive, Idempotent, Zero Shadow Tables)
- `public.dcc_daily_jobs`:
  - `version INTEGER NOT NULL DEFAULT 1` (CHECK `>= 1`) — optimistic concurrency control.
  - `correction_source VARCHAR(40)` (CHECK `IN ('admin_corrected', 'admin_recorded')`) — provenance indicator separate from operational status.
  - `photo_source VARCHAR(40)` (CHECK `IN ('staff_camera', 'offline_camera', 'admin_uploaded', 'legacy_migrated')`) — image provenance.
  - `corrected_at TIMESTAMPTZ` — timestamp used to reject stale offline submissions.
  - `corrected_by VARCHAR(160)` — actor identity of last Admin correction.
  - `active_evidence_id UUID REFERENCES public.service_evidence_records(id) ON DELETE SET NULL`.
- Partial index `idx_ser_dcc_active_by_target` on `service_evidence_records (target_type, target_id, is_invalidated, created_at DESC) WHERE target_type = 'dcc_job'`.
- Index `idx_audit_entity_created_desc` on `audit_logs (entity_type, entity_id, created_at DESC)`.

---

## 3. Implemented Backend Architecture

### `services/dccExecutionService.js`
Single centralized correction workflow (with `overrideDailyCleanReportStatus` delegating directly to it):
- **`CORRECTION_REASONS`**: Canonical structured reason codes (`missed_registration`, `marked_completed_incorrectly`, `wrong_image_uploaded`, `wrong_status_unavailable`, `wrong_staff_attribution`, `missing_historical_entry`, `incorrect_remarks`, `sync_issue`, `admin_reversal`, `other` with mandatory remarks).
- **`correctDailyCleanJob()`**:
  - Atomic PostgreSQL transaction with `FOR UPDATE` row lock + `pg_advisory_xact_lock` idempotency guard.
  - Server-side RBAC + organizational scope enforcement (`assertOrgScopeForDccRow`).
  - Optimistic concurrency control (`expectedVersion` mismatch → `409 CONCURRENT_MODIFICATION`).
  - Automatic active evidence invalidation & GPS/completion metadata clearing when reversing `completed` → non-completed.
  - Optional Admin image upload/replace/remove with magic-byte validation, SHA-256 duplicate/cross-vehicle guard (`409 CROSS_VEHICLE_DUPLICATE_EVIDENCE`), and honest provenance (`evidence_source = 'admin_exception'`, `verification_status = 'admin_exception'`, zero fabricated GPS or camera flags).
  - Actual executing staff correction without mutating `assigned_staff_id`.
  - Immutable `audit_logs` entry recording before/after state, reason, remarks, evidence IDs, entitlement action, actor, IP, and idempotency key.
- **`recordHistoricalDccJob()`**: Reconstructs genuinely missing historical entries strictly from valid existing contract/booking eligibility (`409 INELIGIBLE_SERVICE_DATE` otherwise), using `correction_source = 'admin_recorded'`.
- **`getDccCorrectionHistory()`**: Returns immutable `audit_logs` entries + evidence history (including invalidated evidence for restricted Admin audit inspection only).
- **`recordDailyCleanWithPhoto()`**: Updated to persist `active_evidence_id` and `photo_source` (`staff_camera` / `offline_camera` / `admin_uploaded`) and bump `version`.

### `services/dccEntitlementService.js`
- Added stale offline submission protection in `punchDccJobWithEntitlement`:
  - If `!isAdmin` and `existingDaily.corrected_at` is set:
    - Non-`auto_generated` status → rejected with `409 ADMIN_CORRECTION_LOCKED`.
    - Reopened `auto_generated` status with `completedAt <= corrected_at` → rejected with `409 STALE_SUBMISSION_AFTER_CORRECTION`.
    - Reopened `auto_generated` status with `completedAt > corrected_at` → **fresh legitimate staff execution allowed**.

### `routes/v1/opsRouter.js`
All routes enforce `ops.work.verify` server-side:
- `POST /api/v1/ops/dcc/reports/:id/status` → `correctDailyCleanJob`
- `POST /api/v1/ops/dcc/reports/:id/correct` → `correctDailyCleanJob` (shared handler)
- `GET /api/v1/ops/dcc/reports/:id/history` → `getDccCorrectionHistory`
- `POST /api/v1/ops/dcc/reports/historical` → `recordHistoricalDccJob`

---

## 4. Admin UI/UX Implementation

### `admin-react/src/components/DccCorrectionDialog.jsx`
- Compact enterprise modal (`Dialog`) reusing existing shared components (`Button`, `Select`, `Textarea`, `StatusBadge`, `AppIcon`, `useToast`).
- Supports both **Correct Entry** (`mode="correct"`) and **Record Historical Entry** (`mode="historical"`).
- Read-only context bar: Customer, Vehicle Reg No, Service Date, Assigned Staff.
- Before → After status badge indicator + revision version (`Rev vN`).
- Actual executing staff selector, structured correction reason, mandatory remarks for `other` / `cancelled`.
- Optional image upload / remove / replace with client-side MIME (JPEG/PNG/WebP) and size (5 MB) validation + expandable thumbnail preview.
- Read-only GPS evidence summary (explicitly notes Admin uploads are not GPS or live-camera verified).
- Two-step confirmation banner when reversing `Completed` → non-completed (warning that active completion photo & GPS proof will be removed and archived in restricted audit history).
- Double-submit protection (`idempotencyKey` generated per open) + optimistic concurrency (`expectedVersion`).

### `admin-react/src/components/DCCJobDetailDrawer.jsx` & `OperationsPage.jsx`
- Added **"Correct Entry"** button replacing the bare inline status dropdown.
- Displays provenance badges separately from operational status (`Admin Corrected`, `Admin Recorded`, `Staff Registered`, `Photo Not Available`, `Admin Uploaded Evidence`).
- Updated `formatGpsText` so Admin-uploaded images never display false GPS verification.
- Added **"Correction History"** section displaying audit log entries + restricted audit-only preview links for invalidated historical evidence.
- Added **"Record Historical Entry"** action on historical `No Record` calendar dates.
- Updated `OperationsPage.jsx` so corrections refresh `selectedDcc` in place.
- Rebuilt production bundle: **`npm run build:admin` succeeded in 3.81s**.

---

## 5. Verification Results

### Integration & Regression Suite (`tests/test_dcc_admin_correction_dev.cjs` on DB-DEV)
**12 / 12 PASSED** (all synthetic test rows cleaned up on exit):
1. Mandatory correction reason & `"Other"` remarks validation.
2. Pending → Completed without image (no fake GPS, `admin_corrected` provenance).
3. Duplicate correction submission idempotency.
4. Concurrent Admin correction rejected via optimistic concurrency (`409`).
5. Admin-uploaded supporting image tagged `admin_exception` with zero fake GPS.
6. Image replacement invalidates old evidence & activates replacement.
7. Actual executing staff corrected while `assigned_staff_id` remained unchanged.
8. Completed → Pending automatically removes active photo, invalidates evidence & clears GPS.
9. Stale offline staff submission predating Admin correction rejected (`409`).
10. Fresh legitimate staff execution after Admin reopening succeeds.
11. Admin-corrected non-pending status locks out stale staff overwrite (`409`).
12. Correction History & invalidated evidence retained for restricted audit view.

### Existing Regression Tests
- `tests/evidence-business-unit.test.js`: **6 / 6 PASSED**
- `tests/dcc-gps-report-classification.test.js`: **6 / 6 PASSED**
- `tests/evidence-capture-security.test.js`: **11 / 12 PASSED** (1 pre-existing local env failure: optional `sharp` native package not installed in this Windows dev environment).

### Browser Verification
- Verified `http://localhost:3001/admin` (DB-DEV) via `/browser` subagent:
  - `GET /admin` returned `HTTP 200 OK` (`CWP Admin — Operations Portal`), loading the newly built bundle (`index-C5SiMx99.js`) with **zero JS console errors** and all assets/fonts loading `200 OK`.
  - Rendered the protected Admin login form as expected without an active session (`GET /api/v1/auth/session` → `401`).
  - Host-verified screenshot: `C:/Users/ishit/.gemini/antigravity/brain/a179bc01-6ec6-4cf9-9e7d-1fcc6f313034/browser_evidence/1fc77c7d-83c4-4f22-b0ce-f9d748327cbc/final_step_4.png`.

---

## 6. Git, Release & Production Status

- **Unrelated concurrent working-tree changes preserved** (working schedule integrity workstream, migration 131, etc.).
- **Git commit / push / Railway deploy:** NOT executed automatically per repository safety rules (`AGENTS.md`: `git commit`, `git push`, and Railway/production deployment are **owner-reserved** until explicitly authorized).
- **No production data modified.**

## 7. Remaining Limitations & Recommendations

1. **Optional `sharp` package** on local Windows dev machine prevents pixel-based perceptual dHash test from passing locally (works when `sharp` is installed in Linux/Railway runtime).
2. **Owner sign-off required** before committing/pushing only the scoped DCC correction files to `origin/main` and verifying Railway deployment.
3. **Invalidated evidence URLs**: Historical evidence records are marked `is_invalidated = TRUE` and hidden from normal active endpoints; already-issued third-party CDN URLs remain readable only if a user previously captured the direct URL before invalidation.
