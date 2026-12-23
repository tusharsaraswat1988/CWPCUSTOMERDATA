# CWP D-09 Payroll Calculation & Snapshot Report

**Document ID:** `CWP_D09_PAYROLL_CALCULATION_AND_SNAPSHOT_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

- **`TRAINING_STIPEND` Component (`services/payrollEngineService.js`):** Emits `earningComponentCode: 'TRAINING_STIPEND'`, `earningComponentType: 'training_stipend'`, `quantity: approvedTrainingDays`, `rate: effectiveRate`, `amount: round2(days * rate)`, preserving `businessUnitId`, `compensationConfigId`, `compensationVersion`, and `metadata` (`attendanceIds`, `trainingDates`, `effectiveFrom`, `idempotencyKey`).
- **Forward-Only Effective-Date Bucketing:** Training days are resolved as of `a.attendanceDate` and bucketed by `(ruleId, versionNumber, rate)` so mid-period rate changes calculate accurately without altering finalized runs.
- **Monthly/Hybrid Replacement & Piece-Rate BOTH:** Training days under `fixed_stipend` are excluded from `payableDays` when `replaceBasePayOnTrainingDays !== false`, while `workSnapshots` (`PER_CLEANING_FEE`, `HYBRID_VARIABLE_FEE`) continue independently.
