# CWP Staff & Workforce — Final Production Release Report

**Date (`Asia/Kolkata`):** 2026-12-24  
**Git `main` & `origin/main` SHA:** `e36219a770ae32513f5b9c0f38755bfba075fc42`  
**Railway Deployment ID:** `ea76d05d-9c97-4446-a07f-9448d16f9321` (**`SUCCESS`** on `https://cwpdetailers.in`)

---

## 1. Final Git Commit & Deployment SHA
- **Previous `origin/main`:** `a4df1e2944f129b04565c5f32e6b0b70f7cdc7db`
- **Release Commit:** `e36219a770ae32513f5b9c0f38755bfba075fc42` (`fix(payroll,workforce): enforce pre-fingerprint recalculation, per-BU concurrency locks, and Configuration Required UI`)
- **Railway Production Deployment:** `ea76d05d-9c97-4446-a07f-9448d16f9321` (`SUCCESS`, region `asia-southeast1-eqsg3a`, live at `https://cwpdetailers.in`)
- **Stranded Work Check:** Confirmed **zero** approved Staff & Workforce implementation remains stranded outside `origin/main`; all concurrent unrelated working-tree files (`.agents/skills/*`, `lib/startupSafety.js`, `AGENTS.md`, `NewBookingModal.jsx`, etc.) were preserved untouched.

---

## 2. Exact Release Manifest (41 Files Committed in `e36219a`)
- `db/repositories/workforcePayrollPgRepo.js`
- `db/repositories/workforcePgRepo.js`
- `admin-react/src/modules/PayrollPage.jsx`
- `public/admin-react/` (34 rebuilt static bundle files)
- `tests/test_payroll_integrity_remediation.js`
- `CWP_WORKFORCE_PRODUCTION_STABILIZATION_REPORT.md`
- `CWP_WORKFORCE_PAYROLL_INTEGRITY_FINAL_REPORT.md`
- `CWP_WORKFORCE_FINAL_RELEASE_ACCEPTANCE_REPORT.md`

---

## 3. Test Results (All Executed After Final Code Edit)
- `npm run build:admin` — **PASS**
- `node --env-file=.env tests/test_payroll_integrity_remediation.js` — **9/9 groups (25 scenarios) PASS** (including pre-fingerprint staleness & live DB-DEV `FOR UPDATE` / `FOR SHARE` concurrency test)
- `node tests/test_authoritative_workforce_architecture.js` — **8/8 PASS**
- `node tests/test_d09_training_pay_policy.js` — **3/3 PASS**
- `node tests/test_od_phc_04_and_od_att_02.js` — **9/9 PASS**
- `node tests/test_wp01_payroll_fuel_proration_incentives.js` — **4/4 PASS**
- `node tests/test_wp02_staff_me_today_auth.js` — **7/7 PASS**

---

## 4. Concurrency Protection Evidence
- **Mechanism (Zero DDL, Zero Global Locks):**
  - `calculatePayrollRunPg` and `transitionPayrollRunStatusPg` (`approve` / `finalize`) acquire `SELECT id FROM public.business_units WHERE id = $1::uuid FOR UPDATE`.
  - Workforce configuration writers (`assignStaffShift`, `overrideAttendance`, `revertAttendanceOverride`, `reviewLeave`) acquire `SELECT id FROM public.business_units WHERE id = $1::uuid FOR SHARE`.
  - Multiple configuration writers in the same BU run concurrently (`FOR SHARE` is mutually compatible), while `approve` / `finalize` / `calculate` (`FOR UPDATE`) serialize against writers for that single BU only (other BUs are unblocked).
- **Live DB-DEV Proof (Test 25):** Two concurrent `pg.Client` connections against `ep-weathered-frost-bi6gwflo-pooler` verified `c2` (`FOR SHARE`) blocked until `c1` (`FOR UPDATE`) committed (`['c1_locked_exclusive', 'c1_committed', 'c2_acquired_shared']`).

---

## 5. Pre-Fingerprint Payroll Compatibility Evidence
- `evaluateRunConfigurationAndStalenessPg` marks any unfinalized run in `['calculated', 'pending_approval', 'approved']` lacking `attendanceFingerprint` as `isStale: true`.
- Attempting `approve` or `finalize` throws `409 STALE_PAYROLL_CALCULATION` with `"Please recalculate this payroll before approval."`.
- `calculatePayrollRunPg` permits recalculation of unfinalized `calculated`, `pending_approval`, and `approved` runs (while `finalized` / `partially_settled` / `settled` / `reversed` remain strictly immutable with `409 PAYROLL_IMMUTABLE`).

---

## 6. Production Deployment Verification (`https://cwpdetailers.in`)
- **Railway Status:** `ea76d05d-9c97-4446-a07f-9448d16f9321` (`SUCCESS`, commit `e36219a`).
- **Startup Logs:** Clean startup (`[OK] Server: https://cwpdetailers.in (0.0.0.0:8080)`, `[Scheduler] DCC startup catch-up ...`, zero errors).
- **Public Health Checks:**
  - `GET https://cwpdetailers.in/admin` → **HTTP 200**
  - `GET https://cwpdetailers.in/staff` → **HTTP 200**
  - `GET https://cwpdetailers.in/api/v1/auth/session` → **HTTP 401** (expected unauthenticated response, zero 500s).
- **Authenticated Production Smoke Testing:** Not executed directly by the agent because no production credentials/PINs were created or reset (per strict release rules).

---

## 7. Remaining Production Staff Configuration & Owner Decisions
1. **Production Staff Shift & Weekly-Off Audit/Assignment:** Run the read-only SQL in `CWP_WORKFORCE_PRODUCTION_STABILIZATION_REPORT.md` against `ep-still-block-bifdmum1` and assign/backfill shifts & weekly-offs for active production staff via Admin → **System Administration → Workforce Configuration** and **Staff → Staff Schedule**.
2. **Release Governance:** Set `AUTO_MIGRATE=false` in Railway production variables and decouple automatic Railway deploys from `main` (separate owner action).
