# CWP Phase 7 — Implementation Plan

**Branch:** `feat/phase-1b-financial-integrity` (`2fc70e3436100ebd8aa1b8e156500d586635a23c`)  
**Starting Point:** `PHASE 6 IMPLEMENTATION COMPLETE — READY FOR INTEGRATION`

## 1. Scope & Objectives (A–G)
1. **Objective A — Workforce Master:** Canonical staff profiles, employment periods, BU/city/zone transfers preserving history, termination access revocation, and private KYC metadata (`services/workforceMasterService.js`).
2. **Objective B — Attendance & Shift Management:** Independent check-in/out, duplicate prevention, shift & weekly-off rules, city/BU holidays, IST-safe dates, leave & correction workflows, supervisor verification, and admin override audit (`services/attendanceShiftService.js`).
3. **Objective C — Staff Operations:** Zone/team/route assignments, daily assignments, temporary substitution preserving original job ownership, workload visibility, unassigned alerts, and availability (`services/staffOperationsService.js`).
4. **Objective D — Compensation Models:** Effective-dated, versioned compensation rules (`fixed_monthly`, `per_day`, `per_cleaning`, `per_job`, `per_service`, `hybrid_fixed_variable`), verified-work gating, and historical rate retention (`services/compensationService.js`).
5. **Objective E — Payroll Engine:** Monthly & custom periods, 8-state lifecycle, reproducible `sourceHash` calculation, component-scoped uniqueness, finalized immutability, and reversal audit (`services/payrollEngineService.js`).
6. **Objective F — Salary Payment & Settlement:** Manual settlement (`bank_transfer`, `upi`, `cash`, `other`), partial settlement, outstanding tracking, and Phase 6 `financialLedgerService` integration separate from customer refunds (`services/payrollEngineService.js`).
7. **Objective G — Admin V2 & Staff PWA:** Admin V2 Workforce & Payroll Suite (`public/admin-v2/js/v2-workforce.js`, `public/admin-v2/css/v2-workforce.css`, `v2-shell.js`, `index.html`) and Staff PWA self-scope (`/api/v1/workforce/me/*`, `public/js/staff-portal.js`).

## 2. Authorization & Safety Constraints
- Preserve existing `staff`, `staff_auth` (`display_pin` untouched pending `OPS-P1C-PIN`), `staffRepo.js`, `staffAuthRepo.js`, and Staff PWA auth.
- Local migration `056_phase7_workforce_attendance_payroll.sql` drafted only (NOT executed).
- Enforce `D-17` permissions in `services/orgScopeService.js` and `/api/v1/workforce/*` + `/api/v1/payroll/*`.
