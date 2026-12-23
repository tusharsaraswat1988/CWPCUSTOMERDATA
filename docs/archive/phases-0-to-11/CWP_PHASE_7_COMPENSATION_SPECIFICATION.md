# CWP Phase 7 — Compensation Specification (Objective D)

**Owner Module:** [`services/compensationService.js`](file:///d:/cwp%20customer%20data%20app/services/compensationService.js)

## 1. Configurable Models
Supported `modelType` values (no hardcoded business rates):
- `fixed_monthly`
- `per_day`
- `per_cleaning`
- `per_job`
- `per_service`
- `hybrid_fixed_variable`

## 2. Effective Dating & Versioning
- `createRuleVersion` increments `versionNumber` per `(businessUnitId, staffId, designationCode)` and automatically closes prior open-ended active rules (`effectiveTo = newEffectiveFrom - 1 day`).
- `resolveEffectiveRule` selects in priority order: Staff-specific > Designation-specific > BU default, filtered by `effectiveFrom <= asOfDate <= effectiveTo`.

## 3. Verified-Work Gating & Historical Retention
- `snapshotVerifiedWork` strictly requires `workOccurrence.status === 'verified'` (fails closed with `409 WORK_NOT_VERIFIED` on incomplete or unverified jobs).
- Snapshots persist `(compensationRuleId, ruleVersion, amount, earningComponentCode, earningComponentType)` at work verification time so subsequent rule revisions never retroactively alter historical job earnings.
