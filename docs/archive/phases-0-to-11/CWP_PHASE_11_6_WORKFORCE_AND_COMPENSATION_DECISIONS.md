# CWP Phase 11.6 Priority Decision Pack B — Workforce & Compensation

**Document ID:** `CWP_PHASE_11_6_WORKFORCE_AND_COMPENSATION_DECISIONS`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

## Scope & Dependencies
- **D-09 (Training-Day Pay Treatment):** `payrollEngineService.js:323-328` pays training days only if `rule.attendanceAdjustmentRules.payTrainingDays === true`. Owner must confirm default treatment (paid, stipend, or unpaid) per staff category before Payroll launch (`056`).
- **D-10 (Fuel Allowance — Gap):** `compensationService.js`, `payrollEngineService.js`, and Migration `056` have **no** fuel-by-km or fixed fuel allowance engine/schema (only `workforce.fuel.*` permission keys). Owner must define km verification source (GPS, odometer, manual claim) and fixed allowance rates before dev implementation.
- **Additional Payroll Gaps (Separate from D-09):** Mid-period joining-date proration and incentive formulas are not yet implemented in `compensationService.js` / `payrollEngineService.js` (`CWP_PHASE_IMPLEMENTATION_CROSSWALK.md:29`).
- **D-18 (Staff App Payroll Visibility):** Confirmed **closed**—salary/settlement data remains excluded from `staff-react/`.
