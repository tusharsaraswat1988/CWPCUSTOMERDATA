# CWP D-09 Training-Day Pay Implementation Report

**Document ID:** `CWP_D09_TRAINING_PAY_IMPLEMENTATION_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Branch / HEAD:** `handoff/office-laptop-dec-2026` @ `3855f7eab9837dea5dad1d6f4ac11b257083c71a`  
**Status:** **`D-09 APPLICATION IMPLEMENTATION COMPLETE — DATABASE INTEGRATION BLOCKED`**

---

## 1. Approved Policy Implemented (Zero Hardcoded Rates)

- **`cleaner`:** `fixed_stipend` (Admin-configurable ₹/day, variable duration, `approvedTrainingDays × effectiveRatePerDay`).
- **`supervisor`, `city_manager`, `business_unit_admin`, `finance_admin`:** `paid` (existing normal compensation).
- **Fixed Monthly / Hybrid Replacement:** `YES` — excludes stipend training days from normal base `payableDays` while preserving independent variable/piece-rate components.
- **Configuration Authority & Scope:** `workforce.compensation.manage` (`superadmin` global + `business_unit_admin` BU-scoped); BU + Category + optional City/Staff overrides.
- **Attendance Verification:** Only `status === 'training' && verificationStatus === 'verified'` days are payable.
- **Cleaner Piece-Rate Interaction:** `BOTH` — pays `TRAINING_STIPEND` + independently verified piece-rate work.
- **Effective Dates & Immutability:** Forward-only from `effectiveFrom`; finalized/settled runs remain locked.

## 2. Files Modified & Created
- `services/compensationService.js`
- `services/attendanceShiftService.js`
- `services/payrollEngineService.js`
- `routes/v1/payrollRouter.js`
- `routes/v1/workforceRouter.js`
- `admin-react/src/modules/PayrollPage.jsx` (+ rebuilt `public/admin-react/*`)
- `tests/test_d09_training_pay_policy.js`
