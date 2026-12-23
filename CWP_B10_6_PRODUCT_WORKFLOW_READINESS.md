# CWP WS-B10.6 — Product and Workflow Readiness

**Date (`Asia/Kolkata`):** 2026-12-23  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2, WS-B10.1–B10.4.1 evidence.

---

## 1. Operational Capability Readiness Matrix

| Capability | Classification | Evidence & Notes |
|---|---|---|
| **Customer Management** | **Implemented and verified** | `/admin/customers` server-side pagination, `CustomerProfileDrawer`, duplicate merge, archive (`test_b9_5_closure.js`, Chromium B10.1/B10.4). |
| **Booking & Scheduling** | **Implemented and verified** | `/admin/bookings`, slot holds, calendar overrides, asset-package filtering (`test_phase1_closure.js` `7.1`, Chromium B10.1/B10.4). |
| **Daily Car Cleaning (DCC)** | **Implemented and verified** *(carry-forward `054` partial)* | `/admin/operations`, `/admin/routes`, `/admin/contracts`, `/staff/today` & `/jobs` (`10` active contracts on DB-DEV; `054` automated carry-forward remains partial per B10.1). |
| **Staff Management & Attendance** | **Implemented and verified** | `/admin/staff` (Directory, Attendance, Geofence, Leave, Training), `/staff/attendance` selfie+GPS+idempotency (`test_b9_7_gap_closure.js` `B`, Chromium). |
| **Solar Services & Visits** | **Implemented and verified** *(quoting blocked by `D-19`/`D-20`)* | `/admin/contracts?tab=solar_ops` (`9` active Solar AMC plans, `4` assigned visits on `TST-CLN-01`) + `/staff/jobs` Solar Visits + offline cache (`test_b9_7_gap_closure.js` `C`, Chromium). Catalogue Solar quoting fails closed (`SOLAR_TIERS_MISSING`) until `D-19`/`D-20` seeded. |
| **Finance & Payment Recording** | **Implemented and verified** *(GST `D-12` & Refunds `D-13` blocked)* | Ledger, `CustomerSearchSelector`, allocations, reversals, receivables verified (`test_b9_6_workflow_assurance.js`, Chromium). Taxable invoicing (`409 TAX_POLICY_INCOMPLETE`) & delegated refunds (`maxThreshold = 0`) fail closed. |
| **Payroll & Fuel Claims** | **Payroll implemented; Fuel Claims (`D-10`) blocked by policy** | `/admin/payroll` rules, D-09 training pay, runs & advances verified (`test_d09_training_pay_policy.js`, `test_b9_2_approved_and_fail_closed.js`). New fuel claims fail closed (`409 FUEL_POLICY_NOT_CONFIGURED`) until `D-10` approved; seeded test row clearly labeled non-payable (B10.4.1). |
| **Reports & Command Centre** | **Implemented and verified** | `/admin/dashboard` (12 widgets) & `/admin/reports` (14 reports + streaming CSV export up to `25,000` rows) verified (`test_phase10_stage10_1_command_centre.js`, `test_b9_7_gap_closure.js` `D`). |
| **Offline Staff Workflows** | **Implemented and verified** | IndexedDB `cwp_staff_react_offline_v1` roster/solar cache, `syncQueue`, `503`/`401` retry preservation, `clientMutationId` idempotency (`test_b8_2_isolation_and_offline.js` `4/4`, `test_b9_7_gap_closure.js`). |
| **Coupons (`D-11`), Customer Portal (`/portal`), Phases 12–15** | **Deferred intentionally** | Excluded per `CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md` & SOT v1.2. |
