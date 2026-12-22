# CWP Phase B9 — WS-B9.2: `D-09` Training-Day Pay Policy Acceptance

**Date (`Asia/Kolkata`):** 2026-12-22  
**Approved Rule:** `cleaner` = `fixed_stipend` (₹/day); `supervisor`/`city_manager`/`business_unit_admin`/`finance_admin` = `paid`; replaces base pay on training days; authority = `workforce.compensation.manage`.

---

## End-to-End Trace & Verification
- **Schema:** `migrations/056_phase7_workforce_attendance_payroll.sql` (`staff_compensation_configs`, `payroll_runs`, `payroll_line_items`).
- **Service:** `services/compensationService.js:30-36, 115-120` enforces `DEFAULT_TRAINING_PAY_MODE_BY_CATEGORY` and rejects `fixed_stipend` with `400 STIPEND_RATE_REQUIRED` if `trainingStipendRate <= 0`.
- **API & RBAC:** `routes/v1/payrollRouter.js:98-99` enforces `workforce.compensation.manage` on `POST /api/v1/payroll/compensation-rules`.
- **Frontend:** `admin-react/src/modules/PayrollPage.jsx` & `WorkforceRosterTrainingTab.jsx`.
- **Regression Evidence:** `tests/test_d09_training_pay_policy.js` (`3/3` PASS — configuration validation, 4 PAID roles, cleaner stipend replacement, immutability, and cross-BU `403 CROSS_BU_DENIED`).
- **Mismatches Found:** None. (Cutover prerequisite: seed BU stipend rates at Production initialization.)
