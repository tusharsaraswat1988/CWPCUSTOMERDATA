# CWP Owner Decision Closure Register

**Document ID:** `CWP_OWNER_DECISION_CLOSURE_REGISTER`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:40 +05:30`  
**Authoritative Sources:** [CWP_FINAL_OWNER_DECISION_PACK.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_FINAL_OWNER_DECISION_PACK.md), [CWP_OWNER_DECISION_STATUS_REGISTER.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_OWNER_DECISION_STATUS_REGISTER.md), [CWP_OWNER_DECISION_ACTION_REGISTER.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_OWNER_DECISION_ACTION_REGISTER.md), `docs/roadmap/CWP_MASTER_PENDING_DECISIONS_AND_BLOCKERS.md`  

---

## 1. Preserved Approved Decisions (Do Not Reopen)

| ID | Policy | Approved Scope | Current Verification Status |
|---|---|---|---|
| **D-08** | Solar AMC Payment Terms | Option A — Full Advance Payment (`billingTrigger = 'advance'`) | **VERIFIED** (`billingIntegrationService.js:49`, `financeGstPgRepo.js`) |
| **D-09** | Training-Day Pay & Attendance | `cleaner` = `fixed_stipend` (Admin ₹/day); `supervisor`/`city_manager`/`bu_admin`/`finance_admin` = `paid`; Monthly/Hybrid replacement = `YES`; authority = `workforce.compensation.manage` | **VERIFIED** (`056` applied on dev DB; `test_d09_training_pay_policy.js` 3/3 PASS) |
| **D-17** | 7-Role Authorization Matrix | 7-role RBAC & Org Scope matrix | **VERIFIED** (`services/orgScopeService.js`; `050` applied on dev DB; Prod requires `admin_role_assignments` seed) |
| **D-18** | Staff App Salary Visibility | Staff App must not display salary or payroll | **VERIFIED** (`staff-react/src/modules/ProfilePage.jsx`, Staff UI tests) |
| **VNS-HQ Backfill** | Assign `49` legacy bookings to `VNS-HQ` | Approved for development/cutover execution (`backfill_49_bookings_vns_hq.sql`) | **APPROVED** (Verified `49` rows in dev `public.bookings` still have `business_unit_id = NULL`; awaiting authorized execution window) |
| **Case A (`0f1fa1c3`)** | Cancelled booking `₹1,900` waiver | Waive full `₹1,900` due (`Dilesh Motwani`) | **VERIFIED** on Dev DB (`financial_ledger_entries` `ccea3305`, `audit_logs` `#168`); must replicate to Prod at cutover |
| **Case B (`1b38c473`)** | Cash payment `₹1,600` | Record manual cash payment `VNS/RCPT/26-27/0001` (`Rohit Rupani`) | **VERIFIED** on Dev DB (`payments` `c92e4653`, `audit_logs` `#169`); must replicate to Prod at cutover |

---

## 2. Pending Owner Decisions (`D-01`–`D-07`, `D-10`–`D-15`, `D-19`–`D-20`, `CUST-P10`)

### D-01 — Solar Slab Calculation Mode
1. **Exact business question:** Should solar cleaning slab pricing use `single_slab` (entire panel count priced at the matching slab rate) or `progressive` (tiered bracket accumulation)?
2. **Existing implementation:** Both modes are implemented in `services/pricingService.js` (`calculateSolarPrice`, lines 28–55) and `services/solarAmcService.js` (`pricingMode = 'single_slab'`).
3. **Relevant DB tables & columns:** `public.service_versions` (`pricing_rules_json`), `public.pricing_tiers` / `public.service_catalogue_items` (migration `052`).
4. **Relevant backend services & APIs:** `services/pricingService.js`, `services/contractService.js`, `services/solarAmcService.js`, `routes/v1/catalogueRouter.js` (`POST /api/v1/catalogue/quote`).
5. **Relevant Admin UI & Staff UI:** Admin `PricingPackagesPage.jsx`; Staff UI does not configure pricing.
6. **Current default / fallback behaviour:** Defaults to `mode = 'single_slab'` in `pricingService.js`, `contractService.js`, and `catalogueRouter.js`.
7. **Financial / operational / security impact:** Changes multi-panel quote totals and contract billing amounts.
8. **Blocks production?** Conditional — blocks automated Solar AMC quoting launch; does not block non-solar or manual-override operations.
9. **Exact owner input required:** Confirm `single_slab` vs `progressive` as the authoritative default.
10. **Recommended options & consequences:** **Option A (Recommended): `single_slab`** — transparent, easy for customers to verify; Option B: `progressive` — smoother marginal pricing across brackets.

### D-02 — Solar Minimum Billing Unit
1. **Exact business question:** At what granularity should the solar minimum billing floor apply (per visit, per contract, per site, or per tier)?
2. **Existing implementation:** Configurable in `services/pricingService.js` and `services/solarAmcService.js`.
3. **Relevant DB tables & columns:** `public.service_versions` (`pricing_rules_json`), `public.contracts`.
4. **Relevant backend services & APIs:** `services/pricingService.js`, `services/solarAmcService.js`, `routes/v1/catalogueRouter.js`.
5. **Relevant Admin UI & Staff UI:** Admin `PricingPackagesPage.jsx`, `ContractsPage.jsx`; Staff UI none.
6. **Current default / fallback behaviour:** No automatic floor enforced unless configured on the service version.
7. **Financial / operational / security impact:** Prevents under-billing small rooftop solar visits.
8. **Blocks production?** Conditional — blocks automated Solar AMC minimum floor enforcement.
9. **Exact owner input required:** Select granularity (`per_visit`, `per_contract`, `per_site`, or `per_tier`).
10. **Recommended options & consequences:** **Option A (Recommended): Per visit** — protects unit economics on every dispatch; Option B: Per contract — allows low-value single visits within a larger contract.

### D-03 — DCC Anniversary Clamping (29th / 30th / 31st)
1. **Exact business question:** When a Daily Car Cleaning (DCC) monthly contract starts on the 29th, 30th, or 31st, how should renewal/billing dates clamp in shorter months (e.g., February)?
2. **Existing implementation:** Implemented in `services/dccRecurrenceService.js`.
3. **Relevant DB tables & columns:** `public.contracts` (`billing_day`, `start_date`, `end_date`), `public.dcc_cycles` (migration `053`/`054`).
4. **Relevant backend services & APIs:** `services/dccRecurrenceService.js`, `services/dccContractService.js`, `routes/v1/contractsRouter.js`.
5. **Relevant Admin UI & Staff UI:** Admin `ContractsPage.jsx`; Staff `TodayPage.jsx` / `JobsPage.jsx`.
6. **Current default / fallback behaviour:** Clamps to last day of the shorter month (`28`/`29`/`30`).
7. **Financial / operational / security impact:** Prevents missed or drifted monthly billing cycles.
8. **Blocks production?** No (safe default implemented; owner ratification requested).
9. **Exact owner input required:** Confirm month-end clamping (`28/29/30`) vs fixed `28th`.
10. **Recommended options & consequences:** **Option A (Recommended): Clamp to last day of month** — preserves full calendar month alignment; Option B: Fixed 28th — shifts cycle earlier permanently.

### D-04 — `company_missed` Carry-Forward Expiry & Settlement
1. **Exact business question:** Do `company_missed` DCC carry-forward obligations ever auto-expire, and which role can settle or write them off?
2. **Existing implementation:** Implemented in `services/dccRecurrenceService.js` and migration `053` (`carry_forward_obligations`).
3. **Relevant DB tables & columns:** `public.carry_forward_obligations` (`status`, `expires_at`, `settled_by`).
4. **Relevant backend services & APIs:** `services/dccRecurrenceService.js`, `routes/v1/contractsRouter.js`.
5. **Relevant Admin UI & Staff UI:** Admin `ContractsPage.jsx` / `OperationsPage.jsx`; Staff `JobsPage.jsx`.
6. **Current default / fallback behaviour:** Never auto-expires; requires manual manager settlement.
7. **Financial / operational / security impact:** Protects customer trust, but unsettled obligations remain open liabilities if not actively managed.
8. **Blocks production?** No (safe no-expiry default).
9. **Exact owner input required:** Confirm whether obligations never expire (manager-only settle) or expire after N days (e.g., 30 days).
10. **Recommended options & consequences:** **Option A (Recommended): Never auto-expire; manager-only settle** — avoids customer disputes over company-caused misses.

### D-05 — Operational Closure Rescheduling Target
1. **Exact business question:** On declared operational closures/holidays, should scheduled jobs default to `reschedule` (next open day) or `exclude` (skip)?
2. **Existing implementation:** Per-closure selectable `exclude` vs `reschedule` in `services/operationalCalendarService.js` and migration `053`.
3. **Relevant DB tables & columns:** `public.operational_closures` (`closure_action`, `closure_date`).
4. **Relevant backend services & APIs:** `services/operationalCalendarService.js`, `routes/v1/bookingsRouter.js`.
5. **Relevant Admin UI & Staff UI:** Admin `BookingsPage.jsx` / `OperationsPage.jsx`.
6. **Current default / fallback behaviour:** Per-closure configurable; no silent auto-skip without closure entry.
7. **Financial / operational / security impact:** Determines holiday workload and customer expectation.
8. **Blocks production?** No.
9. **Exact owner input required:** Confirm default (`reschedule` vs `exclude`) when creating closures.
10. **Recommended options & consequences:** **Option A (Recommended): Per-closure selectable with `reschedule` default** — preserves service delivery unless explicitly excluded.

### D-06 — `customer_unavailable` / `customer_skipped` Forfeiture vs Reschedule
1. **Exact business question:** Are `customer_unavailable` and `customer_skipped` DCC occurrences forfeited (no credit) or granted a grace reschedule?
2. **Existing implementation:** Kept distinct in `services/dccRecurrenceService.js` and migration `053`/`054`.
3. **Relevant DB tables & columns:** `public.dcc_job_occurrences` / `public.entitlement_ledger`.
4. **Relevant backend services & APIs:** `services/dccRecurrenceService.js`, `services/entitlementService.js`.
5. **Relevant Admin UI & Staff UI:** Admin `OperationsPage.jsx`, `ContractsPage.jsx`; Staff `JobsPage.jsx` (outcome reporting).
6. **Current default / fallback behaviour:** Recorded as distinct outcomes; no automatic credit refund.
7. **Financial / operational / security impact:** Directly affects DCC entitlement balances and crew capacity.
8. **Blocks production?** No.
9. **Exact owner input required:** Confirm forfeiture (unless manager override) vs N grace reschedules per cycle.
10. **Recommended options & consequences:** **Option A (Recommended): Forfeited unless manager override** — prevents unbounded carry-forward backlog.

### D-07 — Half-Yearly Solar Plan Validity & Unused Visit Expiry
1. **Exact business question:** Does the half-yearly solar plan enforce a strict 6-month validity window where unused visits expire, or include a grace period?
2. **Existing implementation:** Enforced in `services/solarAmcService.js` and `services/entitlementService.js`.
3. **Relevant DB tables & columns:** `public.contracts` (`start_date`, `end_date`), `public.entitlement_ledger` (`expires_at`).
4. **Relevant backend services & APIs:** `services/solarAmcService.js`, `services/entitlementService.js`, `routes/v1/contractsRouter.js`.
5. **Relevant Admin UI & Staff UI:** Admin `ContractsPage.jsx`.
6. **Current default / fallback behaviour:** Strict 6-month expiry based on `end_date`.
7. **Financial / operational / security impact:** Governs revenue recognition and entitlement liability.
8. **Blocks production?** No (blocks only if Solar AMC is launched with custom grace rules).
9. **Exact owner input required:** Confirm strict 6-month expiry vs 30-day grace extension.
10. **Recommended options & consequences:** **Option A (Recommended): Strict 6-month expiry** — clean entitlement accounting; manager can extend manually if needed.

### D-10 — Fuel Allowance (km Evidence & Fixed Rates)
1. **Exact business question:** What km evidence rules and fixed fuel allowance ₹ rates should apply in automated payroll?
2. **Existing implementation:** Offline/unit logic verified in `test_wp01_payroll_fuel_proration_incentives.js` (4/4 PASS); UI in `PayrollPage.jsx` explicitly marks automated fuel integration as `Not Integrated`.
3. **Relevant DB tables & columns:** `public.staff_compensation_configs`, `public.payroll_line_items` (migration `056`).
4. **Relevant backend services & APIs:** `services/compensationService.js`, `services/payrollEngineService.js`, `routes/v1/payrollRouter.js`.
5. **Relevant Admin UI & Staff UI:** Admin `PayrollPage.jsx`; Staff UI zero salary/payroll exposure (D-18).
6. **Current default / fallback behaviour:** Fuel allowance is not auto-calculated in PG payroll runs (`0` unless manually adjusted).
7. **Financial / operational / security impact:** Operational payroll accuracy if fuel reimbursements are expected to be automated.
8. **Blocks production?** No, if owner explicitly approves deferring automated fuel module post-launch.
9. **Exact owner input required:** Supply km evidence + ₹ rates OR approve deferral to post-launch.
10. **Recommended options & consequences:** **Option B (Recommended): Defer automated fuel module post-launch** and handle manually at launch; Option A: Define rates & evidence now (requires additional implementation & migration).

### D-11 — Coupon Stacking & Manual Discount Limits
1. **Exact business question:** Can coupons stack, and what is the maximum manual discount percentage allowed per role?
2. **Existing implementation:** Configurable in `services/pricingService.js`.
3. **Relevant DB tables & columns:** `public.coupons` / `public.service_versions` (migration `052`).
4. **Relevant backend services & APIs:** `services/pricingService.js`, `routes/v1/catalogueRouter.js`.
5. **Relevant Admin UI & Staff UI:** Admin `PricingPackagesPage.jsx`, `BookingsPage.jsx`.
6. **Current default / fallback behaviour:** No automatic stacking; role caps not locked without policy config.
7. **Financial / operational / security impact:** Prevents unauthorized revenue leakage via excessive manual discounts.
8. **Blocks production?** Low/Medium — recommended to lock before delegating booking creation to non-superadmin staff.
9. **Exact owner input required:** Confirm no-stacking rule and max manual discount % (e.g., 10% manager, >10% superadmin).
10. **Recommended options & consequences:** **Option A (Recommended): No coupon stacking; max 10% manager discount, >10% superadmin-only**.

### D-12 — GST Rates %, HSN/SAC Codes & Seller GSTINs per BU
1. **Exact business question:** What are the CA-verified GST rates (%), HSN/SAC codes, inclusive/exclusive tax mode, and seller GSTINs per Business Unit?
2. **Existing implementation:** `services/gstInvoiceService.js` **intentionally fails closed** with `TAX_POLICY_INCOMPLETE` (line 80) when tax policy/GSTIN is incomplete.
3. **Relevant DB tables & columns:** `public.business_units` (`gstin`, `state_code`), `public.invoices`, `public.invoice_lines` (migration `055`).
4. **Relevant backend services & APIs:** `services/gstInvoiceService.js`, `routes/v1/financeRouter.js` (`POST /api/v1/finance/invoices`).
5. **Relevant Admin UI & Staff UI:** Admin `FinancePage.jsx`.
6. **Current default / fallback behaviour:** Fails closed (`TAX_POLICY_INCOMPLETE`) for GST `tax_invoice` until configured.
7. **Financial / operational / security impact:** **HIGH** — statutory tax compliance for GST invoicing.
8. **Blocks production?** **YES** for live GST `tax_invoice` issuance (can only be deferred if launching without GST `tax_invoice` generation).
9. **Exact owner input required:** Provide CA-verified GST %, HSN/SAC codes (e.g., `998533`), inclusive/exclusive mode, and BU GSTINs.
10. **Recommended options & consequences:** **Option A (Recommended): Supply CA-verified GST matrix prior to cutover**; Option B: Explicitly defer GST `tax_invoice` issuance post-launch.

### D-13 — Cancellation Fee, Pro-Rata Formula & Refund Approval Thresholds
1. **Exact business question:** What cancellation fee/pro-rata formula applies, and what ₹ refund approval thresholds apply per role?
2. **Existing implementation:** `services/receivablesService.js` **intentionally fails closed** (`refundPolicy: { configured: false, maxThreshold: 0 }`, line 29).
3. **Relevant DB tables & columns:** `public.refund_requests`, `public.write_off_records` (migration `055`).
4. **Relevant backend services & APIs:** `services/receivablesService.js`, `routes/v1/financeRouter.js`.
5. **Relevant Admin UI & Staff UI:** Admin `FinancePage.jsx`.
6. **Current default / fallback behaviour:** Non-superadmin refunds are blocked (`refundThresholdConfigured = false`).
7. **Financial / operational / security impact:** Prevents unauthorized cash/UPI refunds.
8. **Blocks production?** Conditional — safe if superadmin-only refunds are approved for launch; blocks delegated manager refunds.
9. **Exact owner input required:** Confirm superadmin-only refunds at launch OR define pro-rata formula + role ₹ thresholds.
10. **Recommended options & consequences:** **Option B (Recommended at launch): Superadmin-only refunds** (`maxThreshold: 0` for non-superadmin); Option A: Define delegated thresholds.

### D-14 — Customer Communication Channels & Reminder Cadence
1. **Exact business question:** Which automated customer communication channels (WhatsApp/SMS/Email) and reminder cadences should be enabled?
2. **Existing implementation:** Deferred to Phase 12/13; manual WhatsApp sharing exists in legacy/operational flows.
3. **Relevant DB tables & columns:** `public.notification_outbox` / `public.audit_logs` (future Phase 12/13).
4. **Relevant backend services & APIs:** `services/outboxService.js` (scaffold).
5. **Relevant Admin UI & Staff UI:** None active for automated customer blasts.
6. **Current default / fallback behaviour:** Manual customer communication by operations staff.
7. **Financial / operational / security impact:** Low — operational convenience only.
8. **Blocks production?** No (recommended defer).
9. **Exact owner input required:** Confirm deferral to Phase 12/13.
10. **Recommended options & consequences:** **Option A (Recommended): Defer automated customer messaging to Phase 12/13**.

### D-15 — Offline Staff App Scope & Mandatory Photo/GPS Rules
1. **Exact business question:** Should Staff PWA enforce mandatory photo + live GPS ping on every job completion, or keep the current offline-queue + photo check?
2. **Existing implementation:** `staff-react/` supports offline queue (`services/offlineSyncService.js`) and photo checks; `046_service_jobs_punch_gps.sql` adds GPS punch columns.
3. **Relevant DB tables & columns:** `public.service_jobs` (`punch_in_lat`, `punch_in_lng`, `punch_out_lat`, `punch_out_lng`), `public.staff_attendance_logs`.
4. **Relevant backend services & APIs:** `services/staffPortalService.js`, `services/offlineSyncService.js`, `routes/v1/workforceRouter.js`.
5. **Relevant Admin UI & Staff UI:** Staff `TodayPage.jsx`, `JobsPage.jsx`, `AttendancePage.jsx`.
6. **Current default / fallback behaviour:** Offline queue + photo on DCC/Special completion; GPS captured when browser permission granted without hard-blocking offline completion.
7. **Financial / operational / security impact:** Strict GPS blocking can prevent job completion in basement/low-signal parking areas.
8. **Blocks production?** Pending physical device UAT (Phase C) to validate real-world GPS/camera behaviour.
9. **Exact owner input required:** Confirm keeping current offline + photo rules with optional/best-effort GPS vs strict GPS enforcement.
10. **Recommended options & consequences:** **Option A (Recommended): Keep current offline + photo rules with best-effort GPS** so basement/low-signal washes never fail to close.

### D-19 — Solar Slab Panel Boundaries & Rupee Rates
1. **Exact business question:** What are the authoritative solar panel count boundaries and ₹ rates per city (Varanasi / Noida)?
2. **Existing implementation:** Admin-configurable in `pricingService.js` and migration `052` tables.
3. **Relevant DB tables & columns:** `public.service_versions`, `public.pricing_tiers`.
4. **Relevant backend services & APIs:** `services/pricingService.js`, `routes/v1/catalogueRouter.js`.
5. **Relevant Admin UI & Staff UI:** Admin `PricingPackagesPage.jsx`.
6. **Current default / fallback behaviour:** No production solar rate card seeded yet.
7. **Financial / operational / security impact:** Required before quoting Solar AMC from the catalogue.
8. **Blocks production?** Conditional — blocks Solar AMC automated quoting; does not block Car Wash/DCC launch.
9. **Exact owner input required:** Provide Varanasi/Noida solar panel brackets and ₹ rates.
10. **Recommended options & consequences:** **Option A (Recommended): Supply initial Varanasi/Noida solar rate card** prior to Solar AMC go-live.

### D-20 — Solar Minimum Billing Rupee Values
1. **Exact business question:** What are the minimum billing ₹ floor values by city/plan for solar cleaning?
2. **Existing implementation:** Configurable in `pricingService.js` and migration `052`.
3. **Relevant DB tables & columns:** `public.service_versions` (`pricing_rules_json`).
4. **Relevant backend services & APIs:** `services/pricingService.js`, `services/solarAmcService.js`.
5. **Relevant Admin UI & Staff UI:** Admin `PricingPackagesPage.jsx`.
6. **Current default / fallback behaviour:** No ₹ floor seeded.
7. **Financial / operational / security impact:** Prevents unprofitable small solar dispatches.
8. **Blocks production?** Conditional — blocks Solar AMC automated floor enforcement.
9. **Exact owner input required:** Provide minimum ₹ values per city/plan.
10. **Recommended options & consequences:** **Option A (Recommended): Supply ₹ floors alongside D-19 rate card**.

### CUST-P10 — Authenticated Customer Portal (`/portal`)
1. **Exact business question:** Should an authenticated Customer Portal (`/portal` with OTP/magic-link login, booking history, invoices, and contract views) be commissioned now or deferred post-cutover?
2. **Existing implementation:** Not built; `public/home.html` is the active public marketing & lead-capture site. Backend Phases 2–6 APIs already exist.
3. **Relevant DB tables & columns:** `public.customers`, `public.bookings`, `public.contracts`, `public.invoices` (would require customer auth/session table if built).
4. **Relevant backend services & APIs:** None for `/portal` auth yet.
5. **Relevant Admin UI & Staff UI:** None (`public/home.html` only).
6. **Current default / fallback behaviour:** Customers interact via public website lead form + operations team WhatsApp/calls.
7. **Financial / operational / security impact:** Building `/portal` adds auth/OTP surface area and delays Admin/Staff cutover.
8. **Blocks production?** No (recommended defer).
9. **Exact owner input required:** Confirm deferral of `/portal` to post-cutover Phase 10+.
10. **Recommended options & consequences:** **Option A (Recommended): Defer `/portal` post-cutover**; Option B: Commission `/portal` now (delays production cutover).

---

## 3. Additional Operational Items Tracked in Decision Pack

| ID | Question | Current State | Blocks Production? | Recommendation |
|---|---|---|---|---|
| **D-16** | Ratify React 19 + Vite 6 + Tailwind v4 stack (`/admin/react`, `/staff/react`) | Implemented & live | No (governance only) | **Approve / Ratify ADR** |
| **OPS-P1C-PIN** | Drop `staff_auth.display_pin` after `scrypt:` hash verification | Column preserved | No (post-cutover hygiene) | **Approve drop post-cutover** |
| **OBS-Q1-LEG** | Disposition of `19` active legacy `subscriptions` rows | Preserved read-only | No | **Retain read-only / archive post-cutover** |
| **UX-P1D-COPY** | Update interim homepage copy in `public/home.html` & `public/js/home.js` | Unmodified | No | **Approve copy refresh post-cutover** |
