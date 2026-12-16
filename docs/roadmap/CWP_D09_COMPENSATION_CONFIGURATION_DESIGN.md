# CWP D-09 Compensation Configuration Design

**Document ID:** `CWP_D09_COMPENSATION_CONFIGURATION_DESIGN`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

- **Service (`services/compensationService.js`):** Extended `createRuleVersion` with `trainingPayMode` (`'paid' | 'fixed_stipend' | 'unpaid'`), `trainingStipendRate` (required `> 0` for `fixed_stipend`, rejected if negative/NaN/missing; never hardcoded), `replaceBasePayOnTrainingDays` (default `true`), and `store.auditEvents` (`listAuditEvents`).
- **Precedence (`resolveEffectiveRule`):** `staffId` (5) > `designationCode + cityId` (4) > `designationCode` (3) > `BU + cityId` (2) > `BU default` (1), then `effectiveFrom` descending, then `versionNumber` descending.
- **Admin UI (`admin-react/src/modules/PayrollPage.jsx`):** Added `D-09 Training Pay Configuration` form under `Compensation Structures` tab (hides ₹/day input for `paid`/`unpaid`, enforces positive ₹/day for `fixed_stipend`, previews effective rule, and displays versioned rules + audit history).
