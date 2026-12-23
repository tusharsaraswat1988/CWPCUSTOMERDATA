# CWP — `D-09` Final Consolidated Owner Questionnaire

**Document ID:** `CWP_OWNER_DECISION_SESSION_02_D09_FINAL_QUESTIONNAIRE`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Workspace / Branch / HEAD:** `E:\CWP DATA APP\cwp customer data app` (`handoff/office-laptop-dec-2026` @ `3855f7eab9837dea5dad1d6f4ac11b257083c71a`)  
**Status:** **OWNER POLICY APPROVED (`2026-12-16`) — APPLICATION IMPLEMENTED OFFLINE (DATABASE `056` BLOCKED)**  
*(Q1–Q4: `PAID`; Q5: `YES`; Q6: `Option 1`; Q7: `Option 1`; Q8: `Verified Only`; Q9: `BOTH`; Q10: `Forward-Only + Locked Finalized Runs`; `cleaner`: `FIXED_STIPEND` Admin-configurable ₹/day.)*

---

## 1. Already Confirmed Decisions (Not Re-Asked)

- **`cleaner` (`Cleaner / Field Executive`):**
  - Training pay mode: **`FIXED_STIPEND`**.
  - Stipend rate: **Admin-configurable** from Admin Panel in **₹/day** (no hardcoded rate).
  - Training duration: **Variable**, based on planned training days.
  - Payable calculation: **Actual approved training days × configured daily stipend**.
  - Historical payroll protection: **Rate and compensation version snapshotted** on payroll items (`compensationConfigId`, `compensationVersion`).

---

## 2. All Remaining `D-09` Questions (Submit All Answers Together in One Reply)

### Q1. `supervisor` (`Zone Supervisor`) — Training Pay Mode
- **Current Software:** Defaults to Unpaid (`0` payable days unless `payTrainingDays: true`).
- **Choices:** **Paid** (normal rate) | **Fixed Stipend** (Admin-configurable `₹/day`) | **Unpaid** (`₹0`).
- **Impact:** Paid/Unpaid uses existing `payTrainingDays` flag; Fixed Stipend uses the new `TRAINING_STIPEND` component.
- **Recommendation:** **Paid** (avoids salary deduction during mandatory supervisory training).

### Q2. `city_manager` (`City Manager`) — Training Pay Mode
- **Current Software:** Defaults to Unpaid unless `payTrainingDays: true`.
- **Choices:** **Paid** | **Fixed Stipend** (Admin-configurable `₹/day`) | **Unpaid**.
- **Recommendation:** **Paid**.

### Q3. `business_unit_admin` (`Business Unit Admin`) — Training Pay Mode
- **Current Software:** Defaults to Unpaid unless `payTrainingDays: true`.
- **Choices:** **Paid** | **Fixed Stipend** (Admin-configurable `₹/day`) | **Unpaid**.
- **Recommendation:** **Paid**.

### Q4. `finance_admin` (`Finance Admin`) — Training Pay Mode
- **Current Software:** Defaults to Unpaid unless `payTrainingDays: true`.
- **Choices:** **Paid** | **Fixed Stipend** (Admin-configurable `₹/day`) | **Unpaid**.
- **Recommendation:** **Paid**.

### Q5. Fixed Monthly / Hybrid Salary Replacement Behaviour
- **Current Software:** `payableDays` prorates `fixed_monthly` / `hybrid_fixed_variable` base salary (`payrollEngineService.js:334-336`).
- **Decision:** If a staff member on `fixed_monthly` or `hybrid` receives a **Fixed Stipend**, should the stipend **replace** that training day's normal base salary?
- **Choices:** **YES** (exclude training day from base `payableDays` and pay `TRAINING_STIPEND` instead) | **NO** (pay full base salary + `TRAINING_STIPEND` on top).
- **Recommendation:** **YES** (prevents double payment for the same day).

### Q6. Admin Permission to Configure Stipend Rates (`orgScopeService.js`)
- **Current Software:** `workforce.compensation.manage` is granted to **`superadmin` (`global`)** and **`business_unit_admin` (`bu`)**.
- **Choices:** **Option 1** (Keep `superadmin` + `business_unit_admin`) | **Option 2** (Restrict training stipend rate changes to **`superadmin` only**).

### Q7. Stipend Configuration Scope & Applicability (`compensationService.js`)
- **Current Software:** Rules require `businessUnitId` and support optional `cityId`, `designationCode`, and `staffId` overrides.
- **Choices:** **Option 1** (Configure per **Business Unit + Staff Category**, with optional City / Staff override) | **Option 2** (Global / Business Unit + Staff Category only, no individual overrides).
- **Recommendation:** **Option 1** (matches existing `resolveEffectiveRule` hierarchy).

### Q8. Training Attendance Verification & Payable-Day Edge Cases (`attendanceShiftService.js`)
- **Current Software:** Check-in sets `status: 'training'` with `verificationStatus: 'pending'`; `payrollEngineService.js` currently does not filter by `verificationStatus === 'verified'`.
- **Decision:** Should a `'training'` day count as payable **only after supervisor/admin verification** (`verificationStatus === 'verified'`), or upon check-in alone?
- **Choices:** **Verified Only** (recommended — ensures unattended/cancelled/unapproved days are never paid) | **Check-in Sufficient**.

### Q9. Piece-Rate & Hybrid On-the-Job Training Interaction (`payrollEngineService.js:393-413`)
- **Current Software:** Verified work occurrences (`workSnapshots`) pay piece-rate fees independently of `payableDays`.
- **Decision:** If a `cleaner` on a `'training'` day also completes a verified job, should they receive:
- **Choices:** **Stipend Only** (no piece-rate fee on training days) | **Both** (training stipend + verified piece-rate fee) | **Higher of the Two**.

### Q10. Effective-Date & Historical Payroll Treatment (`compensationService.js`, `payrollEngineService.js`)
- **Current Software:** Rules are versioned by `effectiveFrom` / `effectiveTo`, and finalized/settled payroll runs are locked with snapshotted `compensationConfigId` + `compensationVersion`.
- **Decision:** Confirm that stipend rate changes apply **forward-only from `effectiveFrom`** and **never retroactively alter** finalized/settled payroll runs (unfinalized draft runs may recalculate using the rule effective on the training date).
- **Choices:** **Confirm Forward-Only + Locked Finalized Runs** (Recommended) | **Custom Rule**.

---

## 3. Consolidated Owner Response Sheet (Submit All Answers Together)

*(Mark `DEFERRED` or `NEEDS CLARIFICATION` for any item not yet ready.)*

```text
Q1 (supervisor): [Paid | Fixed Stipend (Admin ₹/day) | Unpaid | DEFERRED]
Q2 (city_manager): [Paid | Fixed Stipend (Admin ₹/day) | Unpaid | DEFERRED]
Q3 (business_unit_admin): [Paid | Fixed Stipend (Admin ₹/day) | Unpaid | DEFERRED]
Q4 (finance_admin): [Paid | Fixed Stipend (Admin ₹/day) | Unpaid | DEFERRED]
Q5 (Fixed Monthly/Hybrid replacement): [YES (Recommended) | NO | DEFERRED]
Q6 (Config authority): [Option 1: superadmin + business_unit_admin | Option 2: superadmin only | DEFERRED]
Q7 (Config scope): [Option 1: BU + Category + City/Staff override (Recommended) | Option 2: BU + Category only | DEFERRED]
Q8 (Training verification): [Verified Only (Recommended) | Check-in Sufficient | DEFERRED]
Q9 (Piece-rate + training day job): [Stipend Only | Both | Higher of Two | DEFERRED]
Q10 (Effective-date & locked runs): [Confirm Forward-Only + Locked Runs (Recommended) | Custom | DEFERRED]
```

---

## Chronological Timeline (`Asia/Kolkata`)
- **2026-12-16 15:20 +05:30:** Inspected `services/compensationService.js:150-241`, `services/payrollEngineService.js:365-440`, `services/attendanceShiftService.js:205-260`, `services/orgScopeService.js`, `services/workforceMasterService.js`, and `CWP_OWNER_DECISION_SESSION_02_D09_CONSOLIDATED_APPROVAL.md`.
- **2026-12-16 15:23 +05:30:** Authored `docs/roadmap/CWP_OWNER_DECISION_SESSION_02_D09_FINAL_QUESTIONNAIRE.md` (zero code, DB, or status changes).
