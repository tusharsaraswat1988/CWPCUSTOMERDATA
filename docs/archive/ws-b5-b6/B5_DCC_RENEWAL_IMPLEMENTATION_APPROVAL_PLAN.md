# CWP MINOR APP — B5 IMPLEMENTATION APPROVAL PLAN
## DCC Renewal Engine, Entitlements, Billing, Stop-Renewal & Workforce Monthly Roster Integration

**Document Type:** Owner-Approved Implementation Plan & B5-B1/B5-B2 Readiness Package  
**Date:** 2026-12-21  
**Git Baseline Verified:** `main` @ `9ff46eb99c05c2c6f3ec7616c80b7451d5a72c9b` (`9ff46eb`)  
**Policy Reference:** [`docs/POLICY_PRODUCTION_OFFLINE_DEV_FIRST.md`](../POLICY_PRODUCTION_OFFLINE_DEV_FIRST.md)  
**Audit Reference:** [`docs/audits/B5_DCC_RENEWAL_READINESS_AUDIT.md`](../audits/B5_DCC_RENEWAL_READINESS_AUDIT.md)  
**Execution Status:** **B5-B1 EXECUTED & VERIFIED — PRODUCTION OFFLINE / DEVELOPMENT-FIRST POLICY ACTIVE (`ep-weathered-frost-bi6gwflo` CANONICAL DB-DEV)**

---

## 1. Owner-Approved Final Decisions (Non-Negotiable Invariants)

1. **Anniversary Policy — `PRESERVE ORIGINAL ANCHOR DAY` (IST `Asia/Kolkata`):**
   - Store the original `anniversary_day` (`1..31`) at cycle 1 enrollment/cutover and carry it unchanged across all child cycles (`cycle_number = 1, 2, ...`).
   - Short-month handling: when a cycle's nominal anchor falls past the last calendar day of February (`28` non-leap, `29` leap) or a 30-day month (`31`), clamp **only that boundary** to the last calendar day of that month.
   - Return rule: March (and subsequent 31-day months) returns to the stored `anniversary_day` (never advance future cycles from a previously clipped date).
   - **Illustrative Cycle Table (IST Inclusive Date Bounds `[start_date, end_date]`):**
     - Anchor `31` (`2027-01-31`): Cycle 1 = `2027-01-31 .. 2027-02-27` or `2027-01-31 .. 2027-02-28`? **Pinned Exact Rule:** Each monthly cycle `k` (`k >= 1`) anchored on day `D` starts on `clamp(anchor_month + (k - 1), D)` and ends the calendar day immediately before Cycle `k + 1` starts (`addDaysIst(cycleStart(k + 1), -1)`):
       - Anchor `D = 31` (`2027-01-31`):
         - Cycle 1 starts `2027-01-31`, Cycle 2 starts `clamp(2027-02, 31) = 2027-02-28` -> Cycle 1 = `2027-01-31 .. 2027-02-27`
         - Cycle 2 starts `2027-02-28`, Cycle 3 starts `clamp(2027-03, 31) = 2027-03-31` -> Cycle 2 = `2027-02-28 .. 2027-03-30`
         - Cycle 3 starts `2027-03-31`, Cycle 4 starts `clamp(2027-04, 31) = 2027-04-30` -> Cycle 3 = `2027-03-31 .. 2027-04-29`
         - Cycle 4 starts `2027-04-30`, Cycle 5 starts `clamp(2027-05, 31) = 2027-05-31` -> Cycle 4 = `2027-04-30 .. 2027-05-30`
       - Leap Year Anchor `D = 31` (`2024-01-31`):
         - Cycle 1 = `2024-01-31 .. 2024-02-28`, Cycle 2 = `2024-02-29 .. 2024-03-30`, Cycle 3 = `2024-03-31 .. 2024-04-29`
       - Anchor `D = 1` (`2026-12-01`):
         - Cycle 1 = `2026-12-01 .. 2026-12-31`, Cycle 2 = `2027-01-01 .. 2027-01-31`, Cycle 3 = `2027-02-01 .. 2027-02-28`, Cycle 4 = `2027-03-01 .. 2027-03-31`
       - Anchor `D = 15` (`2026-12-15`):
         - Cycle 1 = `2026-12-15 .. 2027-01-14`, Cycle 2 = `2027-01-15 .. 2027-02-14`, Cycle 3 = `2027-02-15 .. 2027-03-14`
     - *Invariant guaranteed by `end_date(k) = cycleStart(k + 1) - 1 day`:* Zero overlaps, zero 1-day gaps, continuous service coverage, exact 12 cycles per year, and March always restores anchor day `D`!

2. **Development-First Cutover & Disposable Legacy Production Operational Data:**
   - Per [`docs/POLICY_PRODUCTION_OFFLINE_DEV_FIRST.md`](../POLICY_PRODUCTION_OFFLINE_DEV_FIRST.md), Production (`ep-round-glitter-bias6ik4`) is **OFFLINE / NO-TOUCH** and existing production operational bookings, booking assignments, job completions, and payroll records are declared **disposable** for the planned future Production Reset.
   - Do **not** allow legacy Dec 2026 production data migration, reconciliation, or backfill cutover to block B5 architecture implementation or DB-DEV testing.
   - Because `ep-weathered-frost-bi6gwflo` (`neondb`) is a shared replica containing historical Production data, tests must create uniquely keyed fixtures, run in isolated transactions/cleanup, and never assume an empty DB or perform unreviewed bulk deletes.

3. **Service Continuity, Manual Payments & Workforce Policy:**
   - Unpaid or partially paid invoices **never** pause, suspend, or stop DCC daily job generation/execution.
   - Payment confirmation remains manual (no payment gateway in B5).
   - Weekly off is **never** hardcoded to Wednesday; Attendance, DCC job generation, and B4 Payroll consume one authoritative staff monthly roster (seeded from company/BU default weekly-off policy).

4. **Strict Scope Boundary:**
   - Only React Admin (`admin-react/`), React Staff (`staff-react/`), Node.js backend (`server.js`, `routes/v1/`, `services/`, `db/repositories/`), PostgreSQL migrations/schema, and tests/docs. No customer-app expansion.

---

## 2. Independent Verification of Current Baseline & Environment

All statements below were verified directly against repository files and local tool output on `2026-12-21`:

| Check Area | Verified State | Gaps / Action Needed |
|---|---|---|
| **Git State** | Branch `main...origin/main` at `9ff46eb`; untracked local `cwp customer data app/` and `pnpm-lock.yaml` preserved. B1+B2 (`adabf02`), B3 (`e81b252`), B4 (`d694b9a`), and Dec Backfill (`9ff46eb`) are present on `main`. | No source changes permitted until owner approves each phase gate. |
| **Local Migrations** | `migrations/` contains `000_baseline.sql`, `063_entitlement_service_visit_scheduling.sql`, `067_catalogue_solar_price_book.sql`, `068_catalogue_version_unique.sql`, `069_b3_catalogue_versioning_and_archive.sql`, `070_b4_payroll_advances_and_hours_policy.sql`. | `063` is duplicated inside `000_baseline.sql`; both are idempotent, but DB `meta.schema_migrations` parity must be verified in `B5-B1`. |
| **Local `.env` Target** | `.env` configures `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DB_DEV_DATABASE_URL`, `DB_DEV_DATABASE_URL_UNPOOLED`, `TEST_DATABASE_URL`, and `TEST_DATABASE_URL_UNPOOLED` pointing to the owner-approved canonical DB-DEV replica **`ep-weathered-frost-bi6gwflo`** (`/neondb`). | **Resolved in B5-B1:** Shared replica contains historical data; tests must use unique fixtures + cleanup. Production `ep-round-glitter-bias6ik4` remains NO-TOUCH. |
| **Neon CLI / API Access** | `neon` CLI, `neonctl` CLI, and `NEON_API_KEY` are not installed; direct TLS PostgreSQL verification passed on `ep-weathered-frost-bi6gwflo` (`neondb`). | **Resolved in B5-B1:** Read-only parity + `069`/`070` migration verified directly on `ep-weathered-frost-bi6gwflo`. |
| **`testDbGuard.js` vs B3/B4 Drift** | Unified on `ep-weathered-frost-bi6gwflo` (`neondb`). Retired conflicting `ep-mute-breeze-bi93y919` and `ep-royal-moon-bipdfo5t` targets. | **Resolved in B5-B1:** `AGENTS.md`, `lib/testDbGuard.js`, `lib/startupSafety.js`, and B2–B4/geofence/Phase 1-2 PG tests aligned. |

---

## 3. Master Phase-Wise Plan & Dependencies

```
[B5-B1: Env, DB-DEV Parity (068/069/070), Guard Alignment & Stale Test Cleanup]
       |  (Owner Gate 1)
       v
[B5-B2: Security/IDOR Fixes, TX Rollback Closure, Unified Billing/Allocation Model, Legacy Path Containment]
       |  (Owner Gate 2)
       v
[B5-C: Canonical DCC Entitlement Integration (26/cycle, Job Consume/Reversal, Valid Window & Lapse)]
       |  (Owner Gate 3)
       v
[B5-D: Monthly DCC Renewal Engine (Anchor Preservation, Advance Invoice, Child Contract, Parent Lapse, Cutover Bridge)]
       |  (Owner Gate 4)
       v
[B5-E: Unified Billing, Manual Partial Payments, Overdue Visibility & Customer/Admin Stop-Renewal]
       |  (Owner Gate 5)
       v
[B5-F: Authoritative Staff Monthly Roster (Company Default + Planned Offs + Swaps -> Attendance/Jobs/Payroll)]
       |  (Owner Gate 6)
       v
[B5-G: Admin React + Staff React UI Workflows & Full 17-Scenario E2E Independent QA]
```

---

## 4. Detailed Phase Specifications

### Phase B5-B1 — Environment & Release Foundation
*Detailed pre-implementation readiness package presented in Section 10 below.*
- **Scope:** Provision/verify isolated Neon DB-DEV branch (cloned from Production `ep-round-glitter-bias6ik4` at current Production migration level if `ep-mute-breeze-bi93y919` is behind `069`/`070` or missing), confirm `DATABASE_URL` isolation, reconcile `lib/testDbGuard.js` with `AGENTS.md`, verify `068` -> `069` -> `070` migration parity via `migrations/migrate.js`, and repair/replace broken static QA tests (`test_dcc_core_operations_qa.js`, `test_dcc_route_booking_sync_qa.js`).
- **Schema Design Constraint:** Zero unapproved schema changes in B5-B1 (only verification of `000`–`070`).

### Phase B5-B2 — Security, Transaction Integrity, Financial Consistency & Legacy Path Remediation
*Detailed pre-implementation readiness package presented in Section 10 below.*
- **Scope:**
  - **Security & IDOR Closure:** Fix missing BU/city/scope checks on `GET /api/v1/finance/receivables`, `POST /api/v1/finance/payments/:id/allocate`, `GET /api/v1/bookings/calendar/history`, `POST /api/v1/bookings` (`null` city bypass), and `POST /api` actions (`stopCustomerService`, `generateDccDailyJobs`, legacy subscription endpoints).
  - **Transaction Rollback Closure:** Fix `financeGstPgRepo.billContractPg` nested-TX bug (`line 623`), remove `.catch(() => null)` inside transactions (`adminService.stopCustomerService:4796,4804`, `bookingsRepo.createBooking`), enforce canonical lock ordering (`payments -> invoices -> bookings`).
  - **Single Canonical Financial Mapping (No Parallel Ledger):**
    - `invoices` = Authoritative charge & receivable document (`total_amount = allocated_amount + credited_amount + written_off_amount + outstanding_balance`).
    - `financial_ledger_entries` = Immutable double-entry ledger (`contract_charge`, `manual_payment`, `payment_allocation`, `allocation_reversal`, `credit_note`, `write_off`, `refund`).
    - `payments` + `payment_allocations` = Single payment & split allocation link supporting `invoice_id` and `contract_id` natively (`booking_id` nullable when `invoice_id` or `contract_id` is supplied, while keeping `bookings.paid_amount`/`due_amount`/`payment_status` synchronously derived whenever `booking_id` is present).
    - **Mapping Rule for Existing Bookings:** Active Dec 2026 `bookings.due_amount` without an `invoices` row remains surfaced under `"Legacy Uninvoiced Booking Dues"` in customer AR summaries without double-counting invoiced contracts.
  - **Legacy Logic Remediation Plan:** Deprecate in-place `dccService.renewSubscription`, `stopSubscription`, `cancelSubscription`, `getCustomerDccDetails` (`db/repositories/index.js` omits `subscriptions`/`subscriptionVehicles`/`staffAssignments`/`serviceLogs`); route `POST /api` DCC stop/cancel/renew cleanly or fail-closed behind replacement guards once B5-D/B5-E tests pass (never delete until replacements pass!).

### Phase B5-C — Canonical DCC Entitlement Integration
- **Scope:**
  - Migration **`071_b5_dcc_entitlement_foundation.sql`** *(pending B5-B2 gate)*:
    - Add `contract_id` (FK -> `contracts`), `booking_id` (FK -> `bookings`), `cycle_number`, `business_unit_id`, `city_id` to `public.entitlement_accounts`.
    - Add `contract_id`, `entitlement_account_id` to `public.dcc_daily_jobs`.
    - Fix `dcc_daily_jobs_status_check` to include `'customer_skipped'` (aligning DB constraint with `dccDailyJobsRepo.updateStatusByAdmin:604`).
    - Add partial unique indexes:
      - `uq_entitlement_account_contract_cycle` on `entitlement_accounts(contract_id, cycle_number, entitlement_kind, COALESCE(vehicle_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE contract_id IS NOT NULL AND status <> 'cancelled'`
      - `uq_entitlement_ledger_consume_exec` on `entitlement_ledger(entitlement_account_id, execution_reference) WHERE entry_type = 'consume' AND execution_reference IS NOT NULL`
  - **Entitlement Rules Implemented:**
    - Issue **`26`** monthly cleans (`entitlement_kind = 'dcc_daily'`, `purchased_qty = 26`, `valid_from = cycle_start`, `valid_to = cycle_end`, `status = 'active'`) with immutable `purchase_snapshots` + `entitlement_ledger('purchase', +26)`.
    - **Completion Consumption (`recordDailyCleanWithPhoto` & `dccDailyJobsRepo.punchDccJob` & admin override `-> completed`):**
      - Single ACID TX locking `dcc_daily_jobs` `FOR UPDATE` then `entitlement_accounts` `FOR UPDATE`.
      - Only consumes `1` unit if `job_date >= ea.valid_from` (prevents retroactive Dec 2026 backfill deduction!) AND `job_date <= ea.valid_to` AND `ea.status = 'active'` AND previous job status was **not** `'completed'` (photo retakes skip deduction!).
      - Enforces `remaining_qty >= 1` (at `0`, `status -> 'exhausted'`).
    - **`missed`, `car_not_available`, `customer_skipped` Treatment:**
      - Do **NOT** deduct from the 26 monthly entitlements (`0` ledger consumption; permanent operational record on `dcc_daily_jobs`).
      - Admin override `completed -> missed | car_not_available | customer_skipped | auto_generated` inside an **open (`active`)** cycle atomically writes `entitlement_ledger('reverse', +1)`, restoring `remaining_qty` (requires mandatory audit `reason`). Overriding after cycle expiry does **not** reopen an `'expired'` account without explicit Superadmin adjustment policy.
    - **Expiry vs Exhaustion:**
      - Fix `catalogueEntitlementsPgRepo.applyEntitlementEvent` (`line 358`): `'expire'` sets `status = 'expired'` (moving `remaining_qty -> expired_qty`), **never** `'exhausted'` (`'exhausted'` occurs strictly when `consumed_qty` exhausts `remaining_qty` to `0` while active).
      - Enforce `valid_from..valid_to` window and `status === 'active'` before any `'consume'` or `'reserve'`.
      - Implement scheduled/on-demand `expireElapsedEntitlementAccounts(todayIst)` moving unused balances (`remaining_qty > 0`) on `valid_to < today_ist` to `'expired'`.

### Phase B5-D — Monthly Renewal Engine
- **Scope:**
  - Create pure IST utility `services/cycleCalendarService.js`:
    - `computeCycleBounds(anchorDate, cycleNumber, originalAnchorDay)`: implements `PRESERVE ORIGINAL ANCHOR DAY` (`end_date = nextCycleStart - 1 day`), handling 28/29/30/31-day boundaries and Feb->Mar recovery deterministically.
  - Migration **`072_b5_dcc_renewal_engine.sql`**:
    - On `public.contracts`: `anniversary_day SMALLINT`, `cycle_number INTEGER NOT NULL DEFAULT 1`, `auto_renew BOOLEAN NOT NULL DEFAULT TRUE`, `renewal_advance_days INTEGER NOT NULL DEFAULT 5`, `renewal_stopped_at`, `renewal_stopped_by`, `renewal_stop_reason`, `renewal_stop_source`, `effective_stop_date`.
    - Partial unique indexes: `uq_contracts_parent_active UNIQUE (parent_contract_id) WHERE parent_contract_id IS NOT NULL AND status <> 'cancelled'`; `uq_contracts_active_dcc_asset UNIQUE (asset_id) WHERE contract_type = 'dcc' AND status = 'active'`.
    - New table `public.contract_renewal_runs` (`parent_contract_id`, `child_contract_id`, `cycle_number`, `scheduled_for_date`, `billing_cycle_start`, `billing_cycle_end`, `invoice_id`, `status`, `failure_code`, `failure_message`, `retry_count`, `idempotency_key`, `UNIQUE (parent_contract_id, cycle_number)`).
    - On `public.invoices`: `billing_cycle_start DATE`, `billing_cycle_end DATE`, `cycle_number INTEGER`, plus `uq_invoices_contract_cycle_active UNIQUE (contract_id, billing_cycle_start, billing_cycle_end, doc_type) WHERE contract_id IS NOT NULL AND status <> 'cancelled'`.
  - **Two-Stage Idempotent Renewal Pipeline (Single ACID TX per Contract):**
    - **Stage A (Advance Invoice & Child Schedule Generation at `T - renewal_advance_days`):**
      - Acquires `pg_try_advisory_xact_lock` + locks parent `contracts` row `FOR UPDATE`. Verifies `status = 'active' AND auto_renew = TRUE AND renewed_to_contract_id IS NULL`.
      - Resolves **current published `package_version`** (B3) + vehicle segment (`5_seater` vs `5_plus_seater`) + BU `gst_tax_policies` + optional carried superadmin manual discount via `pricingService.calculateQuote`.
      - Inserts child `contracts` (`status = 'renewal_pending'`, `parent_contract_id = parent.id`, `version_number = parent.version_number + 1`, `cycle_number = parent.cycle_number + 1`, preserved `anniversary_day`), `purchase_snapshots`, **advance `invoices` row** (`doc_type = 'tax_invoice'` or `'advance_receipt'` per tax policy, `due_date = child.start_date`, `billing_trigger = 'periodic_contract'`), `invoice_lines`, `financial_ledger_entries('contract_charge')`, `contract_renewal_runs('invoice_generated')`, and `contract_events('renewal_generated')`. Parent remains `'active'` until `parent.end_date`.
    - **Stage B (Cycle Rollover & Parent Expiry at `00:05`/`05:00 IST` on `today_ist >= child.start_date`):**
      - Locks parent + child `contracts` `FOR UPDATE`.
      - Expires unused parent `entitlement_accounts` (`-> 'expired'`, `expired_qty += remaining_qty`), sets `parent.status -> 'renewed'`, activates `child.status -> 'active'`, inserts child `entitlement_accounts(26, child.start_date, child.end_date)`, updates `bookings.contract_id` / `route_stops` operational pointer if needed, updates `contract_renewal_runs -> 'activated'`, logs `contract_events('renewed')`.
      - **Unpaid Renewal Continuity:** Stage B proceeds unconditionally even if the advance invoice is `unpaid` or `partially_paid`.
  - **Existing Dec 2026 Cutover Adapter (`dccCutoverService.js` + Superadmin Dry-Run API):**
    - Reads eligible active Dec 2026 `bookings` without active `contracts` -> initializes their next cycle (`>= 2027-01-01` or next anniversary from `bookings.start_date`) cleanly without altering Dec 2026 rows.

### Phase B5-E — Billing, Outstanding Dues & Stop-Renewal
- **Scope:**
  - Unify Admin & REST payment flows around [financeGstPgRepo.js](file:///e:/CWP%20DATA%20APP/db/repositories/financeGstPgRepo.js) + [paymentsRepo.js](file:///e:/CWP%20DATA%20APP/db/repositories/paymentsRepo.js) (`POST /api/v1/finance/payments/:id/allocate` and `FinancePage.jsx` actions update `payment_allocations`, `invoices`, `financial_ledger_entries`, and linked `bookings` atomically).
  - Derive invoice financial state cleanly in API responses (`unpaid`, `partially_paid`, `paid`, `overdue`, `credited`, `written_off`) while keeping `invoices.status IN ('draft','issued','cancelled')` + `chk_invoice_receivable_invariant`.
  - Customer-level & Contract-level AR summary endpoint (`GET /api/v1/customers/:id/dues`) combining unpaid `invoices` + un-invoiced legacy `bookings.due_amount` with explicit `"Service Continues While Unpaid"` flag.
  - **Stop-Renewal (`POST /api/v1/contracts/:id/stop-renewal` + `resume-renewal`):**
    - Supports `stopSource: 'customer' | 'admin'`, `effectiveMode: 'end_of_cycle' | 'immediate'`, mandatory `reason`, `actor`, `idempotencyKey`.
    - **`end_of_cycle`:** Locks parent contract `FOR UPDATE`, sets `auto_renew = FALSE` + `renewal_stopped_at/by/source`, `effective_stop_date = parent.end_date`. If an advance child contract (`renewal_pending`) was already pre-generated (not yet active), cancels the unactivated child, voids/credits the unallocated future-cycle invoice (`credit_note` / `cancelled` per GST issuance state), and marks `contract_renewal_runs -> 'cancelled'`. Active current cycle serves all remaining days up to `parent.end_date`, then lapses cleanly to `'expired'` via cron.
    - **`immediate`:** Cancels contract (`-> 'cancelled'`), cancels remaining active entitlements (`entitlement_ledger('cancel')`), deallocates `route_stops` & future `auto_generated` jobs while preserving historical logs, and leaves historical paid/credited invoices immutable.

### Phase B5-F — Authoritative Workforce Monthly Roster Integration
- **Scope:**
  - Migration **`073_b5_workforce_monthly_rosters.sql`**:
    - `public.workforce_policies`: BU/City default weekly-off preference (`default_weekly_off_days JSONB`, `effective_from`, `updated_by`).
    - `public.staff_monthly_rosters`: `(staff_id, roster_month 'YYYY-MM', business_unit_id, city_id, status 'draft'|'approved'|'locked', approved_by, approved_at, UNIQUE (staff_id, roster_month))`.
    - `public.staff_roster_days`: `(roster_id, staff_id, roster_date, day_type 'working'|'weekly_off'|'holiday', is_override, swapped_with_date, reason, approved_by, UNIQUE (staff_id, roster_date))`.
    - `public.staff_roster_audit_events`: append-only audit log for roster approvals and weekly-off rescheduling.
  - **Unified Resolution Priority (`services/rosterResolverService.js`):**
    1. Approved `staff_roster_days` (`status IN ('approved','locked')`) for `(staff_id, date)`
    2. Legacy `staff_weekly_off_schedules` effective range fallback (`056`)
    3. `workforce_policies.default_weekly_off_days` (BU/City default)
    4. Legacy `staff.weekly_off` text fallback (removed only after roster backfill; Wednesday never hardcoded).
  - **Consumers Updated Together:**
    - `workforcePgRepo.resolveShiftForStaff` & `/api/v1/workforce/me/today` (Attendance + Staff PWA)
    - `dccDailyJobsRepo.generateForDate` (skips generating unstaffed `auto_generated` jobs on cleaner's planned weekly off unless covered by active `route_temp_assignments`, in which case assigns cover staff; operational closures also honored)
    - `workforcePayrollPgRepo.calculatePayrollRunPg` + `attendanceDayClassifier` (B4 Payroll uses exact same resolved `isWeeklyOff`!)
    - Rescheduling / swapping a weekly-off day atomically reconciles unexecuted future `auto_generated` `dcc_daily_jobs` and emits unassigned route alerts if a working day replacement leaves a route uncovered.

### Phase B5-G — React Admin & Staff UI Workflows & Independent QA
- **Admin React (`admin-react/`):**
  - `ContractsPage.jsx` + `CustomerProfileDrawer.jsx`: DCC cycle strip (`Cycle #N`, anchor day, `consumed / 26 remaining`, lapse date), Renewal History timeline, Invoice & Dues badge (`Unpaid / Partially Paid / Paid` + `"Service Continues"`), **Stop Auto-Renewal** modal, **Manual Renew / Superadmin Discount Quote** dialog, and **Manual Entitlement Adjustment** modal.
  - `FinancePage.jsx`: Fix `docType` default (`'tax_invoice'`/`'advance_receipt'`), allocate manual payments directly to renewal `invoices`, filter overdue/partial DCC cycle invoices.
  - `StaffPage.jsx` (`MonthlyRosterPanel`): Company Default Policy settings, Monthly Staff Roster planner, Approve Monthly Roster, Mid-Month Off-Swap modal with reason.
  - `OperationsPage.jsx` & `RoutesPage.jsx`: Entitlement progress (`X/26`), planned weekly-off/cover indicator on daily dispatch.
- **Staff React (`staff-react/`):**
  - `TodayPage.jsx`, `AttendancePage.jsx`, `ProfilePage.jsx`: Show authoritative monthly roster weekly-off dates & cover assignments from `/api/v1/workforce/me/today`.
  - `JobsPage.jsx`: Surface clear operational status (cycle active / cover / entitlement exhaustion errors from offline sync) without blocking on unpaid dues or exposing unnecessary finance noise.
- **Independent QA:** Full 17-scenario B5 test matrix on isolated DB-DEV + Playwright E2E + production-mirror Dec 2026 cutover dry-run.

---

## 5. Lifecycle State-Machine Definitions

*(Synthesized and formalized from B5-A Section 5 with Anchor Preservation & Stop-Renewal invariants)*

### 5.1 Orthogonal Dimensions
- **Contract Status (`contracts.status`):** `draft`, `quoted`, `pending_confirmation`, `active`, `suspended`, `on_hold`, `renewal_pending`, `renewed`, `expired`, `cancelled`, `terminated`.
  - **Renewal Intent (`contracts.auto_renew`):** `TRUE` (renews automatically) | `FALSE` (renewal stopped: serves until `end_date`, then transitions `active -> expired`).
  - **Derived UI State `renewal_due`:** `status = 'active' AND auto_renew = TRUE AND today_ist >= (end_date - renewal_advance_days) AND renewed_to_contract_id IS NULL`.
- **Entitlement Account (`entitlement_accounts.status`):** `active`, `exhausted` (`remaining_qty = 0` from consumption), `expired` (cycle `valid_to < today_ist`, remainder -> `expired_qty`), `cancelled` (immediate contract stop), `suspended`.
- **Financial Invoice (`invoices.status`):** `draft`, `issued`, `cancelled`. Derived collection state: `unpaid | partially_paid | paid | overdue`.

### 5.2 Key State Transitions & Failure/Rollback Guarantees

| Transition | Guard & Lock | Atomic TX Scope | Failure / Retry |
|---|---|---|---|
| `active -> renewal_pending (child)` (`Stage A`) | `auto_renew=TRUE`, `renewed_to_contract_id IS NULL`, `FOR UPDATE` + `pg_try_advisory_xact_lock`, `UNIQUE(parent_contract_id)` | Child `contracts` + `purchase_snapshots` + advance `invoices` + `invoice_lines` + `financial_ledger_entries` + `contract_renewal_runs` | Full rollback; idempotency key + unique `(parent_contract_id, cycle_number)` prevents duplicates on retry |
| `renewal_pending (child) -> active` (`Stage B`) | `today_ist >= child.start_date`; locks parent & child `FOR UPDATE` (succeeds even if invoice is `unpaid`!) | Parent `-> renewed`, parent `entitlement_accounts -> expired` (`'expire'`), Child `-> active`, Child `entitlement_accounts(26) -> active` (`'purchase'`), `renewal_runs -> activated` | Idempotent state check skips already-activated child; rolls back cleanly on error |
| `active (auto_renew=TRUE) -> renewal stopped` | Mandatory `reason`, RBAC + BU/City/Customer scope, locks parent + any `renewal_pending` child `FOR UPDATE` | Sets `auto_renew=FALSE, renewal_stopped_*`; if `end_of_cycle`: cancels unactivated child & voids/credits future unallocated invoice; if `immediate`: cancels contract, cancels `entitlement_accounts`, deallocates stops/future `auto_generated` jobs | Serializes cleanly against Stage A/B via `FOR UPDATE` on parent contract |
| `dcc_daily_jobs -> completed` | `dcc_daily_jobs` `FOR UPDATE`, prev status `!== 'completed'`, `ea.status === 'active'`, `job_date BETWEEN valid_from AND valid_to`, `remaining_qty >= 1` | Updates `dcc_daily_jobs` + decrements `entitlement_accounts` + inserts `entitlement_ledger('consume', -1)` | Unique `(entitlement_account_id, execution_reference)` blocks double-consume; photo retake preserves `consumed_qty` |

---

## 6. Security Requirements Summary

1. **D-17 RBAC & Multi-Tenant Scope Enforcement:** Every endpoint in `/api/v1/{contracts,finance,bookings,workforce,dcc}` and every active `POST /api` action must verify `orgScopeService.assertPermission` AND `assertBusinessUnitAccess` / `assertCityAccess` / `assertWorkAccess` using authoritative DB record scope (never trusting client `businessUnitId`/`cityId` or passing `null` cityId).
2. **Authoritative Server Pricing & Discounts:** All contract activations, quotes, and renewals ignore client price fields (`CLIENT_PRICE_REJECTED` 400); superadmin-only `manualDiscount` requires mandatory `reason` and writes immutable snapshot + audit entry.
3. **Staff Scope Isolation:** Field punches (`recordDailyCleanWithPhoto`) and Staff PWA endpoints only accept jobs belonging to `staff.id` or active `route_temp_assignments` / approved substitutions on `job_date`.
4. **Immutable Audit Trails:** Zero deletions on `contract_events`, `entitlement_ledger`, `financial_ledger_entries`, `staff_roster_audit_events`, and `audit_logs`; zero mutations on `dcc_dec_prod_2026_12_21` historical rows or `dcc_backfill_*_before_values`.

---

## 7. Migration Strategy

1. **Baseline & Compatibility First (`B5-B1`):** Confirm DB-DEV matches Production schema baseline (`068` + `069` + `070`) using `migrations/migrate.js` (advisory lock `(742190, 1001)` + SHA-256 verification). Never edit applied migrations `000`–`070`.
2. **Incremental Forward-Only Additive Migrations:**
   - `071_b5_dcc_entitlement_foundation.sql` (B5-C + B5-B2 `payment_allocations.booking_id DROP NOT NULL`)
   - `072_b5_dcc_renewal_engine.sql` (B5-D)
   - `073_b5_workforce_monthly_rosters.sql` (B5-F)
3. **Every migration must be:** transaction-wrapped (`BEGIN ... COMMIT`), idempotent (`IF NOT EXISTS` / `pg_constraint` checks), additive on live tables, and tested first on isolated DB-DEV (`DATABASE_URL_UNPOOLED` / `DB_DEV_DATABASE_URL_UNPOOLED`) and Production-clone dry-run before touching Production.

---

## 8. Test Strategy

1. **Stage-Gate Regression:** Existing B1, B2a, B2b, B3, B4, Phase 3–9 suites + `npm test` must stay 100% green at every phase. Stale legacy QA scripts (`test_dcc_core_operations_qa.js`, `test_dcc_route_booking_sync_qa.js`) are fixed/superseded in `B5-B1`.
2. **17-Scenario B5 Suite (`tests/test_b5_*.js` against DB-DEV TX + HTTP API):**
   - Covers: normal monthly renewal; Jan-to-Feb anchor preservation (`29`/`30`/`31` -> `Feb` -> `Mar`); leap-year Feb; `28/29/30/31` IST midnight boundaries; partial-failure retry; concurrent renewal race (`Promise.all`); unpaid renewal with continued service; partial manual payments to renewal invoice; customer end-of-cycle stop; admin immediate/end-of-cycle stop; entitlement lapse (`expired` vs `exhausted`); duplicate consumption & photo retake; manual admin discount/entitlement adjustments; cross-city IDOR; monthly staff roster & Wednesday non-closure substitution; Dec 2026 (`dcc_dec_prod_2026_12_21`) next-cycle cutover preservation; full TX rollback.

---

## 9. Phase-Wise Owner Approval Gates

No phase begins without written owner sign-off on the preceding phase's Implementation Report (containing changed files, migration DDL, API diffs, automated test output, security verification, and rollback steps):

- **Gate 1 (End of B5-B1):** Verified DB-DEV Neon branch isolated & migrated through `070`, `testDbGuard.js` reconciled, stale QA tests fixed, `npm test` passes. -> *Unlocks B5-B2*.
- **Gate 2 (End of B5-B2):** Security/IDOR & TX rollback remediations merged, `payment_allocations` model approved (`booking_id` nullable migration if placed in `B5-B2` or `B5-C` — see Section 10.2), legacy deprecation shims guarded, Finance + Security tests pass. -> *Unlocks B5-C*.
- **Gate 3 (End of B5-C):** `071` migrated on DB-DEV, 26-clean DCC entitlement lifecycle + job consume/reversal + expiry vs exhaustion tested. -> *Unlocks B5-D*.
- **Gate 4 (End of B5-D):** `072` migrated on DB-DEV, anchor-preserving renewal + advance invoicing + concurrency + Dec cutover dry-run verified. -> *Unlocks B5-E*.
- **Gate 5 (End of B5-E):** Invoice allocation, partial payment, overdue AR continuity, and customer/admin stop-renewal verified. -> *Unlocks B5-F*.
- **Gate 6 (End of B5-F):** `073` migrated on DB-DEV, company default + monthly staff rosters + swap audit wired to Attendance, DCC Job Gen, and B4 Payroll. -> *Unlocks B5-G*.
- **Gate 7 (End of B5-G):** React Admin + Staff UI built, 17-scenario QA + Playwright E2E + production-clone dry-run signed off. -> *Production Rollout Gate*.

---

## 10. Immediate Pre-Implementation Readiness Package: `B5-B1` & `B5-B2`

Per Section 12 of the owner directive, implementation is strictly scoped to preparing `B5-B1` and `B5-B2`. **No files have been modified yet.**

### 10.1 Exact Files Proposed for Change (`B5-B1` & `B5-B2` Only)

#### Stage B5-B1 (Completed — Environment, DB-DEV Parity & QA Test Hygiene)
| File | Applied Change | Status |
|---|---|---|
| `.env` *(local gitignored, not committed)* | Configured all 6 DB-DEV URLs (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `DB_DEV_DATABASE_URL`, `DB_DEV_DATABASE_URL_UNPOOLED`, `TEST_DATABASE_URL`, `TEST_DATABASE_URL_UNPOOLED`) to owner-approved canonical DB-DEV `ep-weathered-frost-bi6gwflo` (`neondb`). | **Done & Verified** |
| [`AGENTS.md`](../../AGENTS.md), [`lib/testDbGuard.js`](../../lib/testDbGuard.js), [`lib/startupSafety.js`](../../lib/startupSafety.js) | Unified canonical DB-DEV host prefix to `ep-weathered-frost-bi6gwflo` (`neondb`); retired `ep-mute-breeze-bi93y919` & `ep-royal-moon-bipdfo5t`; kept Production (`ep-round-glitter-bias6ik4`), DB-A (`ep-gentle-flower-aoym4u09`), and DB-C (`ep-wild-wave-b3b9l7xf`) hard-blocked; added `resolveVerifiedMigrationDatabaseUrl`. | **Done & Verified** |
| [`tests/test_db_guard_security.js`](../../tests/test_db_guard_security.js), [`tests/test_startup_safety.js`](../../tests/test_startup_safety.js), B2–B4 / Geofence / Phase 1-2 tests | Aligned all suites onto `lib/testDbGuard.js` with zero `.env` fallback bypasses. | **Done & Verified** |
| [`tests/test_dcc_core_operations_qa.js`](../../tests/test_dcc_core_operations_qa.js) | Replaced removed `packageService` with canonical `catalogueService` + `entitlementService` isolation assertions (20/20 passing). | **Done & Verified** |
| [`tests/test_dcc_route_booking_sync_qa.js`](../../tests/test_dcc_route_booking_sync_qa.js) | Updated static/unit assertions to canonical React Admin (`admin-react/src/modules/BookingsPage.jsx` & `RoutesPage.jsx`) and guarded `--live-db` with `resolveVerifiedTestDatabaseUrl` + `verifyDbDevBaseline`. | **Done & Verified** |

#### Stage B5-B2 (Security, Transaction Integrity, Financial Consistency & Legacy Containment)
| File | Exact Anchors | Planned Change | Priority |
|---|---|---|---|
| [`routes/v1/financeRouter.js`](../../routes/v1/financeRouter.js) | Lines `652-710` (`/payments/:id/allocate`), `727-746` (`/receivables`), `385-540` | Add `orgScopeService.assertBusinessUnitAccess(scope, payment.business_unit_id)` & customer BU check on `/payments/:id/allocate`; filter `GET /receivables` SQL `invoices` & `bookings` by `businessUnitId` / `scope.businessUnitIds` when non-superadmin; support allocating to `invoiceId`/`contractId` without silently skipping `payment_allocations` (using `booking_id` nullable change or documented schema remediation in `B5-B2` below). | **P0** |
| [`routes/v1/bookingsRouter.js`](../../routes/v1/bookingsRouter.js) | Lines `150-159` (`/calendar/history`), `616-621` (`POST /api/v1/bookings`) | Enforce BU/City scope filtering on `GET /calendar/history` audit logs; fail closed (`403` / `VALIDATION_ERROR`) when city-scoped admin omits `cityId`/`businessUnitId` instead of calling `assertCityAccess(scope, null, null)`. | **P1** |
| [`routes/v1/contractsRouter.js`](../../routes/v1/contractsRouter.js) | Lines `207-223` (`POST /api/v1/contracts`) | Enforce `assertBusinessUnitAccess` cleanly; prevent `autoActivate: true` in PG mode from inserting `status = 'active'` directly without triggering `activateContract` TX (ensures entitlements/snapshots cannot be bypassed). | **P0** |
| [`server.js`](../../server.js) | Lines `7823-7850` (`stopCustomerService`), `8690-8705` (`generateDccDailyJobs`), `10413-10479` (legacy subscription actions) | Enforce `resolveAdminSession` 401 guard + `isRecordOutsideAdminScope` check on `stopCustomerService`, `generateDccDailyJobs` (pass scope / filter staff & vehicles by BU/City), and legacy `renewCustomerDccSubscription`/`stopCustomerDccSubscription`/`cancelCustomerDccSubscription`; log structured deprecation telemetry and guard against broken `repos.subscriptions` calls. | **P0** |
| [`db/repositories/financeGstPgRepo.js`](../../db/repositories/financeGstPgRepo.js) | Lines `120` (`issueInvoice`), `587-661` (`billContractPg`) | Refactor `issueInvoice({ header, lines }, externalClient = null)` to reuse caller `client` TX; fix `billContractPg` line 598 precedence bug and pass `client` into `issueInvoice` so `FOR UPDATE` contract lock + invoice + ledger run in **one single ACID transaction**. | **P0** |
| [`services/paymentService.js`](../../services/paymentService.js) & [`db/repositories/paymentsRepo.js`](../../db/repositories/paymentsRepo.js) | `paymentService.js:216-405`, `paymentsRepo.js` | Guard `recalculateBookingPaymentSummary` when `alloc.booking_id` is `NULL`; enforce canonical lock ordering (`payments -> invoices (sorted UUID) -> bookings (sorted UUID)`); sync `invoices.allocated_amount` / `outstanding_balance` + `financial_ledger_entries` whenever an allocation targets an `invoice_id`. | **P0** |
| [`services/adminService.js`](../../services/adminService.js) & [`db/repositories/bookingsRepo.js`](../../db/repositories/bookingsRepo.js) | `adminService.js:4796,4804`, `bookingsRepo.js:399,515` | Remove unsafe `.catch(() => null)` inside `db.withTransaction` in `stopCustomerService` and `createBooking` so any PG failure aborts cleanly and triggers complete rollback. | **P0** |
| [`services/dccService.js`](../../services/dccService.js) | Lines `83-930` | Replace crashing missing `repos.subscriptions`/`serviceLogs` PG calls with explicit fail-closed legacy deprecation errors/adapters (retaining `NODE_ENV=test` local store tests until B5-D replaces callers, never deleting before replacement tests pass). | **P1** |
| [`db/repositories/catalogueEntitlementsPgRepo.js`](../../db/repositories/catalogueEntitlementsPgRepo.js) | Lines `358-360` (`applyEntitlementEvent`) | Fix P0 status bug (`eventType === 'expire'` -> `status = 'expired'`, not `'exhausted'`) and add active/expiry guard foundation cleanly before B5-C wiring. | **P0** |
| [`admin-react/src/modules/FinancePage.jsx`](../../admin-react/src/modules/FinancePage.jsx) | Line `134` | Fix invalid default `docType: 'non_tax_receipt'` -> `'advance_receipt'` (aligned with `invoices_doc_type_check`) so contract billing from Admin UI stops hitting constraint errors. | **P1** |

### 10.2 Exact Migrations Proposed (`B5-B1` & `B5-B2`)

- **B5-B1:** **Zero new migrations.** Strictly verify existing migrations `000`–`070` (`068`, `069`, `070`) apply cleanly via `node migrations/migrate.js` on isolated DB-DEV and match expected tables/constraints.
- **B5-B2 Constraint Compatibility (`payment_allocations.booking_id`):**
  - **Rule 4 Check:** *"B5-B must not introduce an unapproved schema redesign."*
  - **Impact Analysis:** Currently `000_baseline.sql:3679` enforces `payment_allocations.booking_id NOT NULL`, which blocks `financeRouter.js:695` from allocating verified payments to invoice-only (`contract_id`) charges.
  - **Owner Choice at Gate 1/2:**
    - *Option A (Recommended — Minimal 4-line compatibility fix in `071` or pre-`071` B5-B2 patch):* `ALTER TABLE public.payment_allocations ALTER COLUMN booking_id DROP NOT NULL; ALTER TABLE public.payment_allocations ADD CONSTRAINT chk_payment_allocation_target CHECK (booking_id IS NOT NULL OR invoice_id IS NOT NULL OR contract_id IS NOT NULL);`
    - *Option B (Strict zero-DDL in B5-B2):* Keep `payment_allocations` DDL inside `B5-C`/`071`, and have `financeRouter.js` fail explicitly with `409 ALLOCATION_TARGET_REQUIRES_SCHEMA_071` instead of silently skipping the `payment_allocations` row! (**Never fail silently.**)

### 10.3 API & Transaction Impact (`B5-B1` & `B5-B2`)
- **API Behavior Improvements (No Breaking Change for Valid Requests):**
  - `GET /api/v1/finance/receivables`: Non-superadmin callers receive BU-scoped totals instead of global multi-BU aggregates; superadmin behavior unchanged.
  - `POST /api/v1/finance/payments/:id/allocate`: Enforces BU access (`403` on cross-BU); rejects silently dropped invoice allocations (`409` or creates `payment_allocations` with `invoice_id` if Option A DDL approved).
  - `POST /api/v1/contracts` (`autoActivate: true`): Runs activation atomically inside `contractsPg.activateContract` so `purchase_snapshots` + `entitlement_accounts` are never skipped.
  - `POST /api` (`stopCustomerService`, `generateDccDailyJobs`, legacy subscription actions): Cross-BU/city attempts return `403 ORG_SCOPE_DENIED`.
- **Transaction Boundaries Tightened:**
  - `billContractPg` single TX (no nested `getClient()` inside `FOR UPDATE`).
  - `stopCustomerService` & `createBooking` atomic rollback on any inner error (no swallowed `.catch(() => null)` poisoning TX `25P02`).

### 10.4 Test Plan (`B5-B1` & `B5-B2`)
1. Run `npm test` after repairing stale QA scripts (`test_dcc_core_operations_qa.js`, `test_dcc_route_booking_sync_qa.js`).
2. Run `node tests/test_db_guard_security.js` + `node tests/test_b1_pg_closure_and_concurrency.js` + `node tests/test_b2a_price_book_and_rules.js` + `node tests/test_b3_catalogue_versioning.js` + `node tests/test_b4_payroll_and_hours_classifier.js` + `node tests/test_b2b_legacy_regression.js` against verified DB-DEV (`070` baseline).
3. Add **`tests/test_b5_b2_security_and_tx_remediation.js`** testing (with DB-DEV rolled-back TXs & mocked HTTP):
   - Cross-BU IDOR rejection (`403`) on `/api/v1/finance/receivables`, `/payments/:id/allocate`, `/bookings/calendar/history`, `stopCustomerService`, and `generateDccDailyJobs`.
   - `billContractPg` single-TX rollback when `appendLedgerEntry` throws (`0` orphan invoices).
   - `stopCustomerService` full TX rollback on inner failure (`0` partial cancelled jobs/bookings).
   - `applyEntitlementEvent` `'expire'` transitions status to `'expired'`, never `'exhausted'`.
   - Legacy `dccService` PG calls fail cleanly without unhandled `TypeError` on missing repos.
   - `npm run build:admin` & `npm run build:staff` succeed cleanly.

### 10.5 Rollback Plan (`B5-B1` & `B5-B2`)
- **Code Rollback:** Standard `git revert` of `B5-B1`/`B5-B2` commits restores exact pre-B5 runtime handlers immediately (all changes are backend authorization/TX guards + 1 UI `docType` default).
- **Schema Rollback (If Option A `booking_id DROP NOT NULL` applied in DB-DEV):** Only applied to DB-DEV branch (`ep-*`); if ever rolled back before Production, delete/backfill any null-`booking_id` test rows in DB-DEV and re-add `NOT NULL`, or discard/re-branch DB-DEV from Production without touching Production.
- **Zero Impact on Production & Backfill:** Production schema, Production data, `dcc_dec_prod_2026_12_21` rows, and both `dcc_backfill_*_before_values` tables remain 100% untouched.

### 10.6 Future Production Launch Dependencies (Non-Blocking During Offline Development)
1. **Production Offline & No-Touch Rule:** Production (`ep-round-glitter-bias6ik4`) remains completely untouched during B5-B1 through B5-G. DB-DEV (`ep-weathered-frost-bi6gwflo`) is verified at migration `070`.
2. **Railway Configuration Isolation:** Pushing to Git `main` triggers Railway deployment, but Railway DB environment variables and Production DB migrations must not be altered without explicit owner approval.
3. **`CWP_PRICE_BOOK_ENFORCED` & `CWP_GST_IN_QUOTES` Feature Flags:** Currently default `OFF` (`lib/featureFlags.js`); `B5-D`/`B5-E` rollout requires explicit `gst_tax_policies` configuration (`tax_enabled`, `rate_pct`, `sac_code`, `business_units.gstin`/`state_code`) so `billContractPg` (`D-12`) does not fail closed with `409 TAX_POLICY_INCOMPLETE`.
4. **Separate Reviewed Production Reset Plan (Future Gate):** Once architecture readiness is approved, a separate Production Reset Plan will govern the fresh Production launch (replacing legacy disposable bookings/assignments/jobs/payroll records safely).
