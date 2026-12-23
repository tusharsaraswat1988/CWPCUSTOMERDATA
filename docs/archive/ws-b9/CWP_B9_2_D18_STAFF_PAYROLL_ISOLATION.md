# CWP Phase B9 — WS-B9.2: `D-18` Staff App Payroll Isolation Report

**Date (`Asia/Kolkata`):** 2026-12-22  
**Approved Rule:** Zero salary, compensation rate, or payroll exposure in the Staff PWA.

---

## End-to-End Trace & Verification
- **Staff PWA UI:** `staff-react/src/modules/ProfilePage.jsx` displays Offline Sync Queue, Recent Completed History (`/api/v1/workforce/me/history`), and Fuel Claim submission (`/api/v1/payroll/fuel-claims`, without client rate input). Zero salary, `gross_pay`, `net_pay`, or `payroll_runs` views exist.
- **Backend RBAC:** `routes/v1/payrollRouter.js:6` denies `cleaner` on `/api/v1/payroll/runs`, `/compensation-rules`, `/advances`, and `/settlements` (`403 ROLE_PERMISSION_DENIED`).
- **Offline Cache:** `staff-react/src/lib/offlineStore.js:58-117` (`scrubRosterForOffline`) explicitly excludes salary, KYC tails, and secrets.
- **Regression Evidence:** `test_b9_2_approved_and_fail_closed.js` verified Staff receives `403` on `/api/v1/payroll/runs`, `/api/v1/payroll/compensation-rules`, `/api/v1/workforce/staff`, and `/api/v1/finance/invoices`.
- **Mismatches Found:** None.
