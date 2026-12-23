# CWP WS-B9.6 — Final Acceptance Report

**Timestamp (`Asia/Kolkata`):** 2026-12-22 17:52 IST  
**Authority:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (v1.2)  
**Final Verdict:** **WS-B9.6 CLOSED WITH DOCUMENTED GAPS**

---

## 1. Executive Summary

WS-B9.6 completed an integrated, end-to-end audit across React Admin (`/admin`), Staff PWA (`/staff`), and canonical `/api/v1/*` backend workflows against verified DB-DEV (`ep-weathered-frost-bi6gwflo`).

### Defects Discovered & Remediated
1. **Critical Finance Rejection Bug (`routes/v1/financeRouter.js`, `FinancePage.jsx`):** `POST /api/v1/finance/payments/:id/verify` ignored `body.decision: 'reject'` and marked rejected payments as `'confirmed'`. Fixed and regression-tested.
2. **Payment Reference & Idempotency Gap (`FinancePage.jsx`, `financeRouter.js`, `ReportsPage.jsx`):** Fixed `referenceNumber` vs `referenceNo` mismatch and added stable `idempotencyKey` on manual payment recording.
3. **Finance React Query Cache Invalidation (`FinancePage.jsx`):** Added missing invalidations for subledger, receivables, reconcile, invoices, customer bookings, and audit logs.
4. **Cross-BU / Cross-City Scope Hardening (`financeRouter.js`, `payrollRouter.js`, `workforceRouter.js`):** Closed direct-API scope gaps on `GET /finance/payments/pending`, `fuel-claims` list/submit/approve/reject, `payroll/runs/:id/*` mutations, `workforce/staff/:id/unlock|history`, `weekly-off-substitutions`, and `training-sessions-v2`.

---

## 2. Workflow Classification Summary (16 Workflows)

- **`PASS` (11):** Auth/Scope (#1), Customer/Vehicle CRUD (#2), Bookings (#4), Calendar/Slots (#5), Job Lifecycle (#6), Route Planning/Assignment (#7), Staff Today/Jobs/Profile (#8), Payment Recording/Ledger (#11), DCC Renewal/Entitlements (#13), Workforce Attendance/Payroll Boundaries (#15).
- **`PASS WITH LIMITATION` (5):**
  - CRM Search/Pagination (#3): Remote India-to-Singapore RTT (`~270 ms` p50) + `FinancePage` customer dropdown limited to default page (`50`).
  - Staff Job Execution (#9) & Offline Sync (#10): Solar AMC visits (`StaffSolarVisitsPanel.jsx`) are online-only; `AttendancePage.jsx` online punch omits `clientMutationId`.
  - Receivables & Reconciliation (#12): Refund approval (`D-13`) and GST tax invoice issuance (`D-12`) remain fail-closed pending owner decisions.
  - Reports Hub & Exports (#16): Client-side CSV export capped at `200`–`500` rows per fetch (disclosed via `rowLimitNote`).
- **`BLOCKED` (Commercial Pricing) / `PASS` (Lifecycle) (1):** Solar Operational Workflows (#14) — lifecycle works, commercial pricing fail-closed (`400 SOLAR_TIERS_MISSING`) pending `D-01`/`D-02`/`D-19`/`D-20`.

---

## 3. Remaining Owner Decisions & Blockers

- **Unresolved Owner Policies (Preserved Fail-Closed):** `D-12` (GST), `D-13` (Refund thresholds), `D-01`/`D-02`/`D-19`/`D-20` (Solar pricing/billing), `D-10` (Fuel reimbursement rate), `D-03`–`D-07`, `D-15`, `D-16`.
- **Deferred Scope:** `D-11` Coupons, `D-14` Automated Comms, Customer Portal (`/portal`).
- **Infrastructure:** Remote India-to-Singapore WAN RTT affects local latency; co-located `ap-southeast-1` benchmark remains pending.

---

## 4. Safety & Change Boundaries Confirmed

- **Production & `.env.prod*`:** Strictly untouched (`OFFLINE / NO-TOUCH`).
- **Database:** Zero DDL, zero schema migrations, zero DB resets/reseeds, zero B8.5 cleanup SQL, zero artificial financial transactions persisted to DB-DEV.
- **Git & Infrastructure:** Zero Railway/Google Sheets changes; zero `git commit`, `tag`, `push`, `stash`, or `reset`.

---

## 5. Updated Working-Tree Inventory (WS-B9.6 Changes)

- **Modified Source:** `routes/v1/financeRouter.js`, `routes/v1/payrollRouter.js`, `routes/v1/workforceRouter.js`, `admin-react/src/modules/FinancePage.jsx`, `admin-react/src/modules/ReportsPage.jsx`
- **Rebuilt Assets:** `public/admin-react/index.html`, `public/admin-react/assets/*`
- **Added Test:** `tests/test_b9_6_workflow_assurance.js`
- **Added Reports (9):**
  1. [CWP_B9_6_WORKFLOW_INVENTORY.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_6_WORKFLOW_INVENTORY.md)
  2. [CWP_B9_6_END_TO_END_VERIFICATION.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_6_END_TO_END_VERIFICATION.md)
  3. [CWP_B9_6_ADMIN_STAFF_INTEGRATION_AUDIT.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_6_ADMIN_STAFF_INTEGRATION_AUDIT.md)
  4. [CWP_B9_6_SECURITY_AND_SCOPE_AUDIT.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_6_SECURITY_AND_SCOPE_AUDIT.md)
  5. [CWP_B9_6_STATE_CONSISTENCY_AUDIT.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_6_STATE_CONSISTENCY_AUDIT.md)
  6. [CWP_B9_6_OFFLINE_RELIABILITY_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_6_OFFLINE_RELIABILITY_REPORT.md)
  7. [CWP_B9_6_REMEDIATION_CHANGELOG.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_6_REMEDIATION_CHANGELOG.md)
  8. [CWP_B9_6_REGRESSION_TEST_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_6_REGRESSION_TEST_REPORT.md)
  9. [CWP_B9_6_FINAL_ACCEPTANCE_REPORT.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_6_FINAL_ACCEPTANCE_REPORT.md)
