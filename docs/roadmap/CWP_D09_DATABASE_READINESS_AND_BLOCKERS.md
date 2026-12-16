# CWP D-09 Database Readiness & Blockers

**Document ID:** `CWP_D09_DATABASE_READINESS_AND_BLOCKERS`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Database Status:** **ON HOLD** (`CWP_DATABASE_WORK_HOLD_AND_RESUMPTION_PLAN.md`)

---

## Database Dependencies (Not Executed)
1. **Migration `056_phase7_workforce_payroll.sql`:** Must execute on staging/production Neon DB once the Neon hold is lifted (`staff_compensation_configs.attendance_adjustment_rules` JSONB already supports `trainingPayMode`, `trainingStipendRate`, and `replaceBasePayOnTrainingDays`; `payroll_items` stores `compensation_config_id`, `compensation_version`, and `earning_component_code = 'TRAINING_STIPEND'`).
2. **Track B1 PG Adapter (`db/repositories/workforcePayrollPgRepo.js`):** Must be wired into `/api/v1/payroll/*` and `/api/v1/workforce/*` during the authorized Track B2 persistence cutover.
3. **Zero Hardcoded Rates:** No default rupee stipend was seeded or hardcoded; authorized Admins configure actual ₹/day rates via `PayrollPage.jsx` after `056` persistence cutover.
