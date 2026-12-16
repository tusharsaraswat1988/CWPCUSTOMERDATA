# CWP Owner Decision Session 01 — Business, Financial & Workforce Policy Approvals

**Document ID:** `CWP_OWNER_DECISION_SESSION_01_FINANCE_WORKFORCE`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Workspace:** `E:\CWP DATA APP\cwp customer data app`  
**Branch / HEAD:** `handoff/office-laptop-dec-2026` @ `3855f7eab9837dea5dad1d6f4ac11b257083c71a`  
**Purpose:** Owner decision preparation only. Zero policies implemented; zero database or code changes performed.

---

## 1. Executive Summary

- **Total Decisions Presented:** `8` (`5` Pending Owner Decision, `3` Approved Reference / Closed Items)
- **Already Approved Decisions:** `3` (`D-08` Option A — Full Advance Payment approved `2026-12-16`; `D-18` Staff App Payroll Exclusion; `Booking BU Backfill` of 49 bookings to `VNS-HQ` — execution blocked by Neon hold)
- **Pending Decisions:** `5` (`D-09`, `D-10`, `D-12`, `D-13`, `Financial Discrepancies -₹300`)
- **Conflicted Decisions:** `0` *(Phase 11.7 reconciled stale `D-08` technical note)*
- **Decisions Requiring Further Technical Investigation / Implementation:** `1` (`D-10` fuel-by-km & fixed fuel allowance engine/schema not yet built; additionally, joining-date proration & incentive formulas are separate payroll gaps)

---

## 2. Decisions Requiring Owner Input (Organized by Decision ID)

### `D-08` — Solar AMC Instalments vs Advance Full Payment
1. **Decision ID & Title:** `D-08` — Solar AMC Instalments vs Advance Full Payment
2. **Existing Documented Policy / Proposal:** SOT confirms `advance` as the current default. Phase 11.7 confirmed `TECHNICAL ISSUE RESOLVED` for the code default.
3. **Currently Implemented:** `services/billingIntegrationService.js:49` defaults `billContract` `billingTrigger` to `'advance'` while supporting explicit `'periodic_contract'` (`test_phase6_finance.js` 9/9 PASS).
4. **Not Implemented:** Automated multi-instalment payment schedule / recurring instalment reminders for Solar AMC.
5. **Why Owner Approval Is Needed:** Confirm whether Solar AMC instalments remain deferred for initial launch while keeping `'advance'` as the sole live default.
6. **Exact Question Owner Must Answer:** Do you confirm that `'advance'` full payment remains the default for Solar AMC and that multi-instalment billing remains deferred?
7. **Options Supported by Documentation:**
   - **Option A:** Confirm `'advance'` default and keep multi-instalment billing deferred.
   - **Option B:** Request multi-instalment Solar AMC scheduling (requires new policy rules & implementation).
8. **Impact of Each Option:**
   - *Option A:* Zero code change; `055` finance cutover can proceed cleanly on `'advance'`.
   - *Option B:* Adds scope, schedule rules, and delays Phase 6/Finance launch.
9. **Recommendation (Evidence-Based):** **Option A** — aligns with SOT default and already-tested `billingIntegrationService.js`.
10. **If Deferred:** `billContract` continues defaulting to `'advance'`, but Solar AMC billing policy remains formally unconfirmed.

---

### `D-09` — Training-Day Default Pay Treatment
1. **Decision ID & Title:** `D-09` — Training-Day Default Pay Treatment
2. **Existing Documented Policy / Proposal:** No default company-wide rule approved (`CWP_MASTER_PENDING_DECISIONS_AND_BLOCKERS.md:23`).
3. **Currently Implemented:** `services/payrollEngineService.js:323-328` pays training days only when `rule.attendanceAdjustmentRules.payTrainingDays === true`.
4. **Not Implemented:** Seeded default training-day rules per staff category (e.g., paid, fixed stipend, or unpaid). *(Note: Mid-period joining-date proration and incentive formulas are separate unimplemented payroll gaps.)*
5. **Why Owner Approval Is Needed:** Payroll calculations cannot be finalized or seeded into `056` without knowing how `'training'` attendance days affect pay.
6. **Exact Question Owner Must Answer:** For each staff category (daily cleaner, wash/detailing/solar technician, supervisor), should training days be **Paid (full rate)**, **Fixed Stipend**, or **Unpaid**?
7. **Options Supported by Documentation:**
   - **Option A:** Paid (`payTrainingDays: true`).
   - **Option B:** Unpaid (`payTrainingDays: false`).
   - **Option C:** Fixed daily stipend (requires defining stipend amount per category).
8. **Impact of Each Option:** Determines `compensation_rules` configuration in `056` and monthly net payroll totals.
9. **Recommendation:** None — pure business/HR policy; owner must decide.
10. **If Deferred:** Live Payroll (`056` / `PayrollPage.jsx`) cannot launch.

---

### `D-10` — Fuel Allowance (KM Evidence & Fixed Allowance Rates)
1. **Decision ID & Title:** `D-10` — Fuel Allowance: KM Verification Source & Fixed Rates
2. **Existing Documented Policy / Proposal:** Unresolved (`CWP_MASTER_PENDING_DECISIONS_AND_BLOCKERS.md:24`).
3. **Currently Implemented:** `workforce.fuel.*` permission keys in `orgScopeService.js` and a generic `reimbursements` array in payroll.
4. **Not Implemented:** No fuel-by-km or fixed fuel allowance calculation engine, claim workflow, or `056` schema exists.
5. **Why Owner Approval Is Needed:** Engineering cannot design or build the fuel claim schema and calculation engine without the business rules.
6. **Exact Question Owner Must Answer:** (1) What evidence source governs fuel claims (GPS distance, odometer photo, or manual manager-approved claim)? (2) What per-km or fixed monthly/daily fuel rates apply per role/vehicle?
7. **Options Supported by Documentation:**
   - **Option A:** Per-km rate with odometer/manual supervisor approval.
   - **Option B:** Fixed monthly/daily fuel allowance per active staff/route.
   - **Option C:** Hybrid (fixed base + excess km claim) or defer fuel module post-initial Payroll launch.
8. **Impact of Each Option:** Requires dedicated backend service, `056` schema addition, and UI/Staff PWA integration (unless deferred).
9. **Recommendation:** None — business compensation policy; owner must define rates and verification method.
10. **If Deferred:** Fuel allowance remains manual/outside automated payroll (`Not Integrated`).

---

### `D-12` — GST Rate %, HSN/SAC Codes, Tax Mode & Seller GSTINs
1. **Decision ID & Title:** `D-12` — GST Rates, HSN/SAC Codes, Tax Mode & Seller GSTINs per Business Unit
2. **Existing Documented Policy / Proposal:** Unresolved (`CWP_MASTER_PENDING_DECISIONS_AND_BLOCKERS.md:26`).
3. **Currently Implemented:** `services/gstInvoiceService.js:77-81` **fails closed** (`TAX_POLICY_INCOMPLETE`) whenever `ratePct`, `sacCode`/`hsnCode`, `sellerGstin`, or `sellerStateCode` are missing. Supports `CGST/SGST` vs `IGST` and `inclusive` vs `exclusive`.
4. **Not Implemented:** Verified production tax policies and BU GSTINs are not seeded.
5. **Why Owner Approval Is Needed:** Issuing tax invoices without CA/owner-verified GST rates, SAC/HSN codes, and GSTINs creates legal/tax compliance risk.
6. **Exact Question Owner Must Answer:** What are the verified GST %, HSN/SAC code per service category, inclusive vs exclusive pricing mode, and seller GSTIN + state code for each Business Unit?
7. **Options Supported by Documentation:**
   - **Option A:** Supply CA-verified GST matrix per service & BU (`055` seed).
   - **Option B:** Defer GST tax invoice issuance and continue manual payment receipts only (`001`–`048`).
8. **Impact of Each Option:** Option A unblocks live GST invoicing once `055` runs; Option B keeps `FinancePage.jsx` GST invoicing in `Not Integrated`.
9. **Recommendation:** **Option A** (with CA verification) before enabling live GST invoicing.
10. **If Deferred:** GST invoicing remains blocked (`TAX_POLICY_INCOMPLETE`).

---

### `D-13` — Cancellation Fees, Pro-Rata Formulas & Refund Thresholds
1. **Decision ID & Title:** `D-13` — Cancellation Fees, Pro-Rata Formulas & Refund Approval Thresholds
2. **Existing Documented Policy / Proposal:** Unresolved (`CWP_MASTER_PENDING_DECISIONS_AND_BLOCKERS.md:27`).
3. **Currently Implemented:** `bookingService.js` has pro-rata cancel preview (`getBookingCancellationPreview`); `services/receivablesService.js` has `refundPolicy: { configured: false, maxThreshold: 0 }` and **fails closed** on refund requests.
4. **Not Implemented:** Configured refund approval rupee thresholds per D-17 role and service-specific cancellation fee rules.
5. **Why Owner Approval Is Needed:** Live refund processing is blocked until the owner sets the maximum refund threshold and cancellation deduction rules.
6. **Exact Question Owner Must Answer:** (1) What cancellation fee / pro-rata deduction rules apply per service & timing? (2) What maximum rupee refund threshold can `finance_admin` / `bu_admin` approve vs `superadmin` (owner-only)?
7. **Options Supported by Documentation:**
   - **Option A:** Define pro-rata + admin fee rules and role-based refund thresholds (e.g., manager up to ₹X, owner above ₹X).
   - **Option B:** Require owner-only approval (`superadmin`) for all refunds until policy is finalized.
8. **Impact of Each Option:** Unblocks `055` refund workflow safely without unauthorized payouts.
9. **Recommendation:** None — financial control policy; owner must set exact thresholds.
10. **If Deferred:** Automated refund approvals remain blocked.

---

### `Financial Discrepancies (-₹300)` — Historical Bookings Balance Adjustment
1. **Decision ID & Title:** `Financial Discrepancies (-₹300)` (`0f1fa1c3`, `1b38c473`)
2. **Existing Documented Policy / Proposal:** Read-only production audit identified 2 drifted `bookings` rows (`0f1fa1c3`: `due 1900 -> 0`; `1b38c473`: `due 0 -> 1600`) (`CWP_MASTER_PENDING_DECISIONS_AND_BLOCKERS.md:42`).
3. **Currently Implemented:** Unmodified in production; `chk_bookings_balance_eq` constraint cannot be validated while rows drift.
4. **Not Implemented:** Reconciliation DML (blocked by Neon hold + owner sign-off).
5. **Why Owner Approval Is Needed:** Modifying historical customer due balances requires explicit owner authorization.
6. **Exact Question Owner Must Answer:** Do you authorize adjusting `0f1fa1c3` (`due: 1900 -> 0`) and `1b38c473` (`due: 0 -> 1600`) during the future authorized database maintenance window?
7. **Options Supported by Documentation:**
   - **Option A:** Approve both balance adjustments as audited.
   - **Option B:** Direct finance audit of those 2 bookings before adjusting.
8. **Impact of Each Option:** Option A unblocks `chk_bookings_balance_eq` validation once Neon hold is lifted; Option B delays finance schema hardening.
9. **Recommendation:** None — financial ledger truth requires owner verification.
10. **If Deferred:** `chk_bookings_balance_eq` constraint validation remains blocked.

---

## 3. Already Approved Reference Items (No New Decision Needed)

- **`D-18` (Staff App Payroll Visibility):** **APPROVED / CLOSED** — Salary and settlement data remain excluded from `staff-react/` (`ProfilePage.jsx`).
- **`Booking BU Backfill` (49 Bookings -> `VNS-HQ`):** **APPROVED** (`CWP_PRODUCTION_RECONCILIATION_OWNER_DECISIONS.md`), **BLOCKED BY NEON HOLD** (`migrations/proposals/backfill_49_bookings_vns_hq.sql` not yet executed).

---

## 4. Owner Response Sheet (Blank — For Owner Completion Only)

| Decision ID | Approved Option / Custom Instruction | Deferred | Needs Clarification |
|---|---|---|---|
| **D-08** *(Solar AMC instalments)* | `APPROVED (2026-12-16): Option A — Full Advance Payment` | `[ ]` | `[ ]` |
| **D-09** *(Training-day pay)* | `[ ]` | `[ ]` | `[ ]` |
| **D-10** *(Fuel allowance)* | `[ ]` | `[ ]` | `[ ]` |
| **D-12** *(GST rates & GSTINs)* | `[ ]` | `[ ]` | `[ ]` |
| **D-13** *(Cancellation & refunds)* | `[ ]` | `[ ]` | `[ ]` |
| **Financial `-₹300` (`0f1fa1c3`, `1b38c473`)** | `[ ]` | `[ ]` | `[ ]` |

---

## 5. Chronological Execution Timeline (`Asia/Kolkata`)

- **2026-12-16 15:10 +05:30:** Verified workspace `E:\CWP DATA APP\cwp customer data app`, branch `handoff/office-laptop-dec-2026`, HEAD `3855f7eab9837dea5dad1d6f4ac11b257083c71a` (186 git status lines preserved).
- **2026-12-16 15:12 +05:30:** Inspected `CWP_MASTER_PENDING_DECISIONS_AND_BLOCKERS.md`, `CWP_PHASE_11_6_*`, `CWP_PHASE_11_7_SOURCE_OF_TRUTH_RECONCILIATION.md`, `CWP_IMPLEMENTATION_ROADMAP.md`, and `CWP_PHASE_IMPLEMENTATION_CROSSWALK.md`.
- **2026-12-16 15:15 +05:30:** Authored `docs/roadmap/CWP_OWNER_DECISION_SESSION_01_FINANCE_WORKFORCE.md` (zero code, DB, or policy mutations).
- **2026-12-16 15:12 +05:30 (D-08 Approval Recorded):** Owner explicitly approved **`D-08 Option A — Full Advance Payment`** (`billingTrigger = 'advance'` retained in `services/billingIntegrationService.js:49`; multi-instalment billing deferred). Verified `node tests/test_phase6_finance.js` (`9 passed, 0 failed`). Updated `CWP_MASTER_PENDING_DECISIONS_AND_BLOCKERS.md`, `CWP_PHASE_11_6_MASTER_OWNER_DECISION_REGISTER.md`, `CWP_IMPLEMENTATION_ROADMAP.md`, `CWP_PHASE_IMPLEMENTATION_CROSSWALK.md`, and this session record. Other pending decisions (`D-09`, `D-10`, `D-12`, `D-13`, `Financial -₹300`) remain unchanged.
