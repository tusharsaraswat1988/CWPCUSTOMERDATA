# CWP WS-B10.4 — Defect and Remediation Log

**Date (`Asia/Kolkata`):** 2026-12-23

---

## 1. Defects Verified and Fixed in WS-B10.4

| ID | Severity | Screen / Component | Root Cause | Fix Applied | Verification |
|---|---|---|---|---|---|
| **B10.4-01** | **P1 (Data Correctness)** | Staff `/staff/profile` (`Completed Work`) & `services/staffPortalService.js` | `String(dj.job_date).slice(0, 10)` on a PostgreSQL `Date` object produced `"Sun Dec 20"`, which rendered in `formatIstDateDisplay` as **`20 Dec 2001`**. | Added `toIstYmd()` using `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })` for `serviceDate` in `getStaffServiceHistory()`. | Verified **`20 Dec 2026`** in Chromium (`/staff/profile`). |
| **B10.4-02** | **P2 (Cross-App Consistency)** | Admin `/admin/staff` (`WorkforceRosterTrainingTab.jsx`) vs Staff `/staff/profile` | Admin sliced raw UTC `claim_date` (`2026-12-21`) and omitted `fc.notes`, while Staff formatted in IST (`22 Dec 2026`). | Updated `WorkforceRosterTrainingTab.jsx` to use `formatIstDateDisplay(fc.claim_date, { compact: true })` and display `fc.notes`. | Verified **`22 Dec 2026`** and **`[TEST] B7-B 3B1 claim`** in Chromium (`/admin/staff`). |
| **B10.4-03** | **P2 (Operational UX)** | Admin `/admin/operations` (`OperationsPage.jsx`) | Staff dropdowns read `s.name` / `s.staff_code` instead of `/api/v1/workforce/staff` fields (`fullName`, `staffCode`), rendering `undefined ()`. | Updated all 4 staff `<Select>` mappings in `OperationsPage.jsx` to `${s.fullName \|\| s.full_name \|\| s.staff_name \|\| s.staffName \|\| s.name \|\| 'Staff'} (${s.staffCode \|\| s.staff_code \|\| s.staffId \|\| ''})`. | Verified **`[TEST] Cleaner Ramesh (TST-CLN-01)`** and all 15 staff names in Chromium (`/admin/operations`). |

## 2. Remaining Non-Blocking / Documented Gaps

1. **Admin `/admin/contracts` Top KPIs (`Active Contracts: 0`, `Active Solar Plans: 0`):** Top KPI cards reflect the legacy `bookings`-backed Contracts tab rather than `v1_contracts` (`SolarContractsVisitsTab`).
2. **Admin `/admin/payroll` Fuel Policy Notice vs Seeded Claim Rate:** Payroll Overview shows `Fuel Allowance Policy: Pending Setup` (`D-10` fail-closed for new claims) while `/admin/staff` Fuel Claims shows the seeded `₹5.00/km` calculation on an existing test claim.
3. **`tests/test_b9_3_integrated_rc.js:191`:** All 6 integrated functional scenarios passed, but the historical B9.3 assertion `migCnt === 45` fails (`46 !== 45`) because B9.7 added migration `076_*`.
4. **`tests/test_b5_b2_security_and_tx_remediation.js` Block 9:** Intentionally blocked (`TEST_DATABASE_URL` not set per no-DML safety boundary).
