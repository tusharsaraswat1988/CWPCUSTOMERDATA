# CWP B5-D — DCC Automated Renewal Engine
# Read-Only Architecture, Readiness Audit & Implementation Plan

**Phase:** B5-D (Automated Monthly DCC Renewal Engine)  
**Document Status:** **PLANNING & ARCHITECTURE — AWAITING OWNER REVIEW & AUTHORIZATION**  
**Date:** 2026-12-21  
**Git Baseline:** `main` @ `7ae2f1b` (B5-C formally CLOSED & ACCEPTED)  
**DB-DEV Baseline:** `ep-weathered-frost-bi6gwflo` (`neondb`), verified at Migration `072` (`072_b5_fix_payment_allocation_trigger.sql`)  
**Authoritative Source of Truth:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md`  

> **Strict Read-Only Compliance Notice:** This document was produced under **READ-ONLY AUDIT AND PLANNING** authorization. Zero source files, zero migrations (`073` has NOT been created), zero DB-DEV DDL/DML/fixtures, zero Railway configs, and zero Google Sheets were modified. `.env.prod*` was never accessed; Production (`ep-round-glitter-bias6ik4`) remains OFFLINE / NO-TOUCH. All pre-existing Git state and B5-C artifacts are preserved untouched.

---

## Table of Contents

- [Deliverable A — Current-State Code & DB-DEV Schema Audit](#deliverable-a--current-state-code--db-dev-schema-audit)
- [Deliverable B — Business Lifecycle & State-Machine Diagrams](#deliverable-b--business-lifecycle--state-machine-diagrams)
- [Deliverable C — Renewal Sequence & Transaction-Boundary Design](#deliverable-c--renewal-sequence--transaction-boundary-design)
- [Deliverable D — Proposed Database Model & Exact Migration Requirements (`073`)](#deliverable-d--proposed-database-model--exact-migration-requirements-073)
- [Deliverable E — Proposed APIs & Authorization Matrix](#deliverable-e--proposed-apis--authorization-matrix)
- [Deliverable F — Admin & Staff UI Workflow Specifications](#deliverable-f--admin--staff-ui-workflow-specifications)
- [Deliverable G — Scheduler, Retry, Locking & Idempotency Design](#deliverable-g--scheduler-retry-locking--idempotency-design)
- [Deliverable H — Finance, GST & Entitlement Accounting Integration](#deliverable-h--finance-gst--entitlement-accounting-integration)
- [Deliverable I — Legacy Cutover & Data Reconciliation Strategy](#deliverable-i--legacy-cutover--data-reconciliation-strategy)
- [Deliverable J — Complete Test Matrix (Concurrency & IST Boundaries)](#deliverable-j--complete-test-matrix-concurrency--ist-boundaries)
- [Deliverable K — File-by-File Implementation Plan](#deliverable-k--file-by-file-implementation-plan)
- [Deliverable L — Risks, Dependencies & Unresolved Owner Decisions](#deliverable-l--risks-dependencies--unresolved-owner-decisions)
- [Deliverable M — Phase-Wise Implementation & Acceptance Gates](#deliverable-m--phase-wise-implementation--acceptance-gates)

---

## Deliverable A — Current-State Code & DB-DEV Schema Audit

### A.1 Verified DB-DEV Schema & Data Snapshot (Post-Migration 072)

Inspected read-only against `ep-weathered-frost-bi6gwflo-pooler.c-4.ap-southeast-1.aws.neon.tech` (`neondb`):

1. **Migration History (`meta.schema_migrations`):**
   - Latest applied: `072_b5_fix_payment_allocation_trigger.sql`, `071_b5_dcc_entitlement_foundation.sql`, `070_b4_payroll_advances_and_hours_policy.sql`, `069_b3_catalogue_versioning_and_archive.sql`, `068_catalogue_version_unique.sql`, `067_catalogue_solar_price_book.sql`.
2. **Aggregate Data Counts (Non-PII):**
   - `contracts`: `77` active (`dcc`), `14` cancelled (`dcc`), `11` draft (`dcc`) *(includes B5-C append-only test/fixture rows)*.
   - `entitlement_accounts`: `48` active (`dcc_daily`), `14` cancelled, `5` exhausted, `18` expired; plus `2` active `solar_visit` and `7` active `wash_credit`.
   - `bookings` (`status = 'active'`): `42` with `frequency IS NULL` (Dec 2026 backfill), `7` with `frequency = 'daily'`, `2` with `frequency = 'one_time'`.
   - `subscriptions` (`deleted_at IS NULL`): `19` legacy `active` (`daily_car_cleaning`).
   - `dcc_daily_jobs`: `502` `auto_generated`, `412` `completed`, `56` `missed`, `38` `car_not_available`.
   - `invoices`: `2` `issued` (`tax_invoice`, `post_completion`), `0` periodic/advance renewal invoices.
   - `gst_tax_policies`: **`0` rows (`[]`) in DB-DEV** — critical finding for renewal tax-invoice generation.

### A.2 Code & Schema Audit by Component

| Component / File | Verified Current Implementation | Gaps Blocking Automated B5-D Renewal |
|---|---|---|
| **`contracts` table & `db/repositories/contractsPgRepo.js`** | `contracts` has `version_number` (`>= 1`), `parent_contract_id`, `renewed_to_contract_id`, `start_date`, `end_date`, `first_booking_date`, `commercial_snapshot`, `catalogue_version_id`. `activateContract` (`lines 226–413`) supports `cycleNumber`, issues `26` `dcc_daily` credits on `entitlement_accounts`, and writes `purchase_snapshots` + `entitlement_ledger`. **`renewContract` (`lines 501–600`)** sets `newStart = startDate \|\| parent.end_date` (1-day overlap), `newEnd = endDate \|\| newStart` (1-day duration), copies `parent.commercial_snapshot` verbatim, inserts child directly as `'active'` without `purchase_snapshots`, `entitlement_accounts`, `invoices`, or expiring parent entitlements, and does not check `auto_renew`. | 1. Missing `anniversary_day` (`1..31`), `cycle_number`, `auto_renew`, `renewal_advance_days`, `renewal_stopped_*`, `effective_stop_date` columns.<br>2. Missing `UNIQUE (parent_contract_id) WHERE parent_contract_id IS NOT NULL AND status <> 'cancelled'` and `UNIQUE (asset_id) WHERE contract_type = 'dcc' AND status = 'active'`.<br>3. `renewContract` has wrong date math, skips B3 pricing, skips invoicing, skips entitlement issuance/lapse, and lacks `auto_renew` guard. |
| **`services/dccEntitlementService.js` & `catalogueEntitlementsPgRepo.js`** | B5-C is complete and solid: `resolveAndLockDccEntitlement`, `assertIstValidityWindow` (IST `job_date` + `completed_at`), `consumeForCompletedJob`, `reverseForDccJobOverride`, `expireElapsedDccEntitlements` (`FOR UPDATE SKIP LOCKED`, `valid_to` IST check, moves `remaining_qty -> expired_qty`), `cancelDccContractAndEntitlements` (Hierarchy 1 locks). | `expireElapsedDccEntitlements` expires `entitlement_accounts`, **but does not transition elapsed `contracts` (`active -> expired`)** when `auto_renew = FALSE` or renewal is not present. |
| **`services/dccRecurrenceService.js`** | Pure in-memory `computeAnniversaryCycleRange(anchorDateStr, targetDateStr)` (`lines 13–46`) already implements month-end clamping and `addDaysIst(nextCycleStart, -1)`. | Not used by PostgreSQL `contractsPgRepo` or `server.js` schedulers; lacks explicit `cycleNumber` + `originalAnchorDay` API for multi-month deterministic sequence generation. |
| **`db/repositories/dccDailyJobsRepo.js` (`generateForDate`, `lines 44–179`)** | Generates `dcc_daily_jobs` strictly from `route_stops` joined to `bookings` (`b.status = 'active'`) or legacy `subscriptions`. **Does NOT query `public.contracts` or `public.entitlement_accounts`**! `dcc_daily_jobs` already has `contract_id` and `entitlement_account_id` columns (from Migration `071`), populated only during punch/override. | When a canonical DCC contract renews to Cycle 2 (`contracts` + `entitlement_accounts`) without a legacy `bookings` row (or with a Cycle 1 `bookings` row whose `end_date` expired), `generateForDate` will **stop generating daily jobs** unless updated to recognize active canonical DCC `contracts` + open `entitlement_accounts`. |
| **`services/bookingService.js` (`reconcileInactiveDccOperationalState`, `lines 1572–1645`)** | Re-links/removes `route_stops` and purges future `auto_generated` `dcc_daily_jobs` solely by checking `bookings.status = 'active'` and legacy `subscriptions`. | **Risk:** If a customer is on a canonical `contracts` cycle without an active `bookings` row, `reconcileInactiveDccOperationalState` will **deactivate their `route_stops` and purge their jobs**! Must check active `contracts (contract_type = 'dcc', status = 'active')` before treating a vehicle as inactive. |
| **`db/repositories/financeGstPgRepo.js` (`issueInvoice`, `billContractPg`)** | `issueInvoice` (`line 120`) accepts `externalClient`. `billContractPg` (`lines 629–703`) runs inside one TX, locks `contracts FOR UPDATE`, checks `gst_tax_policies` when `docType === 'tax_invoice'` (fails closed with `TAX_POLICY_INCOMPLETE` if missing), calls `issueInvoice`, and appends `financial_ledger_entries('contract_charge')`. | 1. `invoices` lacks `cycle_number`, `billing_cycle_start`, `billing_cycle_end`, and unique constraint preventing duplicate monthly cycle invoices.<br>2. `billContractPg` hardcodes `financialYear: '2026-27'`, `dueDate: today`, and `subtotal = taxableValue = totalAmount = billAmt` (does not compute CGST/SGST/IGST breakdown from `pricingService` / `gst_tax_policies`!).<br>3. `gst_tax_policies` is empty in DB-DEV (`0` rows). |
| **`services/paymentService.js`, `paymentsRepo.js`, `financeRouter.js`, `paymentAllocationIntegrity.js`** | Migration `072` fixed `fn_validate_payment_allocation()` for nullable `booking_id` and multi-target (`booking_id`, `invoice_id`, `contract_id`) consistency. `POST /api/v1/finance/payments/:id/allocate` locks targets via `paymentAllocationIntegrity` and updates `invoices.allocated_amount` / `outstanding_balance` + `financial_ledger_entries`. | Legacy `POST /api` `recordPayment` / `allocatePayment` in `paymentService.js` still primarily targets `bookings` when called from legacy UI; `Admin FinancePage.jsx` needs contract-cycle invoice allocation visibility and overdue renewal filtering. |
| **`services/pricingService.js`** | `calculateQuote` (`line 413`) declares `ratePolicy: 'renewal_uses_current_published_with_manual_discount'`, supports `manualDiscount` (superadmin-only + mandatory `reason`), `taxPolicy`, and `pricingHash`. | Not wired to `contractsPgRepo.renewContract` or any renewal engine. Needs handling for archived/retired packages and `package_versions` resolution. |
| **`server.js` Schedulers (`lines 11977–12035`)** | `scheduleDCCGeneration` (`05:00 IST`) + `catchUpDCCGeneration` (on startup) run: `expireEndedBookings` -> `dccEntitlementService.expireElapsedDccEntitlements` -> `reconcileInactiveDccOperationalState` -> `dccDailyJobs.generateForDate`. `scheduleDCCMissed` (`23:55 IST`) runs `runDccMissedSweep`. | No renewal scheduler (`Stage A` advance invoice/child generation or `Stage B` cycle rollover), and no `contracts` expiry sweep (`active -> expired`). Also `scheduleDCCGeneration` uses `setTimeout` without a DB advisory lock if multiple instances run. |
| **`routes/v1/contractsRouter.js`** | Has `/my`, `/`, `/:id`, `/:id/events`, `/:id/activate`, `/:id/suspend`, `/:id/resume`, `/:id/cancel`, `/:id/terminate`, `/:id/renewal-quote`, `/:id/renew`, `/:id/amend`, `/:id/staff-assign`, `/:id/reconcile`. | Missing `POST /:id/stop-renewal`, `POST /:id/resume-renewal`, `GET /:id/renewal-history`, and `POST /admin/dcc/renewals/run` / `retry` / `cutover`. |
| **`admin-react/` & `staff-react/`** | `ContractsPage.jsx` still fetches `postAction('getBookings', {})` as its primary list and has a basic `renew` dialog with manual `startDate`/`endDate`. `FinancePage.jsx` has `docType: 'advance_receipt'` fixed. `OperationsPage.jsx` & Staff `TodayPage.jsx`/`JobsPage.jsx` operate on `dcc_daily_jobs`. | No UI for cycle strip (`Cycle #N`, `consumed/26`, anchor day), `auto_renew` toggle / Stop Auto-Renewal modal, Renewal History & Failed Renewal Retry queue, or Unpaid-But-Active service badge. |

---

## Deliverable B — Business Lifecycle & State-Machine Diagrams

### B.1 Separation of Orthogonal Concerns (Non-Negotiable)

Under `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` and B5 rules, the following six concerns are **strictly independent**:
1. **Stop Auto-Renewal** (`contracts.auto_renew = FALSE`): Stops future cycle generation at `end_date` (or voids an unactivated `renewal_pending` child). Does **not** cancel the active current cycle.
2. **Cancel Current Contract** (`contracts.status = 'cancelled'`): Immediately terminates service, cancels remaining entitlements (non-monetary void), and cancels future `auto_generated` `dcc_daily_jobs`.
3. **Expire Entitlement Cycle** (`entitlement_accounts.status = 'expired'`): Occurs strictly when `valid_to < today_ist` (or on rollover to next cycle); unused `remaining_qty` moves to `expired_qty` (zero carry-forward).
4. **Invoice Generation** (`invoices.status = 'issued'`): Occurs in Stage A (`T - renewal_advance_days`), independent of payment collection.
5. **Payment Receipt & Allocation** (`payments` + `payment_allocations`): Manual recording & verification; reduces `invoices.outstanding_balance` without gating service execution.
6. **Daily DCC Job Generation** (`dcc_daily_jobs`): Driven by active contract/booking + route assignment + operational calendar; **never** blocked by `unpaid` / `partially_paid` / `overdue` invoices.

### B.2 Contract Cycle & Renewal State Machine

```mermaid
stateDiagram-v2
    [*] --> draft: Create Contract
    draft --> active: activateContract (Cycle 1, 26 credits)
    
    state active {
        [*] --> auto_renew_on: auto_renew = TRUE
        auto_renew_on --> auto_renew_off: stopRenewal(end_of_cycle)
        auto_renew_off --> auto_renew_on: resumeRenewal(before end_date)
    }

    active --> renewal_pending_child: Stage A (T - advance_days, auto_renew=TRUE)\nCreates Child(Cycle N+1) + Advance Invoice
    renewal_pending_child --> renewed: Stage B (today_ist >= child.start_date)\nParent->renewed, Parent Ent->expired,\nChild->active + 26 credits (even if Unpaid!)
    
    active --> expired: today_ist > end_date AND auto_renew=FALSE\n(or unrecovered Stage A failure past grace)
    active --> cancelled: stopRenewal(immediate) / cancelDccContract
    active --> suspended: suspend (Admin hold)
    suspended --> active: resume
```

### B.3 Entitlement Account & Financial Invoice State Machines

```mermaid
stateDiagram-v2
    direction LR
    [*] --> ent_active: Purchase (+26)
    ent_active --> ent_exhausted: 26th clean completed (remaining=0)
    ent_active --> ent_expired: today_ist > valid_to OR Cycle Rollover\n(remaining -> expired_qty)
    ent_active --> ent_cancelled: Contract Cancelled (non-monetary void)
    ent_exhausted --> ent_active: Admin override reverses 1 clean\n(only while today_ist <= valid_to)
```

- **Invoice Persisted Status (`invoices.status`):** `draft` → `issued` → `cancelled` (or reduced via `credit_note` / `write_off`).
- **Invoice Derived Collection State (Computed in API/UI):**
  - `paid`: `outstanding_balance == 0 && allocated_amount > 0`
  - `partially_paid`: `allocated_amount > 0 && outstanding_balance > 0`
  - `overdue`: `outstanding_balance > 0 && today_ist > due_date`
  - `unpaid`: `allocated_amount == 0 && outstanding_balance > 0 && today_ist <= due_date`

### B.4 Anniversary Date & Cycle Numbering Rules

- **Cycle Number vs Version Number:**
  - `cycle_number` (`1, 2, 3, ...`) tracks the billing/service month in the renewal chain.
  - `version_number` (`1, 2, 3, ...`) tracks contract record revisions/amendments (or if kept monotonic per chain, `cycle_number` is always the authoritative renewal counter).
- **Original Anchor Preservation (`anniversary_day` `1..31` in `Asia/Kolkata`):**
  - Stored once on Cycle 1 as `anniversary_day = EXTRACT(DAY FROM start_date)` and copied unchanged to every child cycle.
  - For Cycle `k` (`k >= 1`), let `(anchorYear, anchorMonth)` be the year/month of Cycle 1 `start_date`.
  - `cycleStart(k) = clampToMonthEnd(addMonths(anchorYear, anchorMonth, k - 1), anniversary_day)`
  - `cycleEnd(k) = addDaysIst(cycleStart(k + 1), -1)`
- **Boundary Examples:**
  - **Anchor 31 (`2027-01-31`):**
    - Cycle 1: `2027-01-31` .. `2027-02-27` (`cycleStart(2) = 2027-02-28`, so `end = 2027-02-27`)
    - Cycle 2: `2027-02-28` .. `2027-03-30` (`cycleStart(3) = 2027-03-31`, restores `31`!)
    - Cycle 3: `2027-03-31` .. `2027-04-29` (`cycleStart(4) = 2027-04-30`)
    - Cycle 4: `2027-04-30` .. `2027-05-30` (`cycleStart(5) = 2027-05-31`)
  - **Leap Year Anchor 31 (`2024-01-31`):**
    - Cycle 1: `2024-01-31` .. `2024-02-28` (`cycleStart(2) = 2024-02-29`)
    - Cycle 2: `2024-02-29` .. `2024-03-30` (`cycleStart(3) = 2024-03-31`)
  - **Anchor 29 (`2027-01-29`):**
    - Cycle 1: `2027-01-29` .. `2027-02-27`, Cycle 2: `2027-02-28` .. `2027-03-28`, Cycle 3: `2027-03-29` .. `2027-04-28`.

---

## Deliverable C — Renewal Sequence & Transaction-Boundary Design

### C.1 Two-Stage Renewal Pipeline

```mermaid
sequenceDiagram
    participant Cron as Scheduler / Admin
    participant DB as PostgreSQL (Single TX per Contract)
    participant Price as pricingService
    participant Fin as financeGstPgRepo
    participant Ent as dccEntitlementService

    Note over Cron,Ent: STAGE A: Advance Invoice & Child Schedule (today_ist >= parent.end_date - renewal_advance_days)
    Cron->>DB: BEGIN TX + pg_try_advisory_xact_lock(hash(parent.id, cycle+1))
    DB->>DB: SELECT parent FROM contracts WHERE id=$1 FOR UPDATE
    DB->>DB: Verify status='active', auto_renew=TRUE, renewed_to_contract_id IS NULL
    DB->>Price: Resolve current published package_version + GST policy -> quote
    alt Quote/Policy Fails
        DB->>DB: ROLLBACK; record failed attempt in contract_renewal_runs (separate TX)
    else Quote Succeeds
        DB->>DB: INSERT child contracts (status='renewal_pending', cycle_number=N+1, anniversary_day=D)
        DB->>DB: INSERT purchase_snapshots (child)
        DB->>Fin: issueInvoice(doc_type, billing_trigger='periodic_contract', cycle bounds) + ledger
        DB->>DB: INSERT contract_renewal_runs(status='invoice_generated') + contract_events
        DB->>DB: COMMIT
    end

    Note over Cron,Ent: STAGE B: Cycle Rollover & 26-Credit Issuance (today_ist >= child.start_date)
    Cron->>DB: BEGIN TX + lock parent & child contracts FOR UPDATE (ordered by id)
    DB->>DB: Verify child.status='renewal_pending' (proceeds EVEN IF invoice is unpaid!)
    DB->>Ent: Lock parent entitlement_accounts -> expire remaining_qty -> expired_qty
    DB->>DB: UPDATE parent SET status='renewed', renewed_to_contract_id=child.id
    DB->>DB: UPDATE child SET status='active'
    DB->>Ent: INSERT child entitlement_accounts(26, valid_from=child.start, valid_to=child.end) + ledger('purchase', +26)
    DB->>DB: UPDATE bookings/route_stops operational pointer if linked
    DB->>DB: UPDATE contract_renewal_runs SET status='activated' + contract_events
    DB->>DB: COMMIT
```

### C.2 Global Lock Ordering Extension

To prevent deadlocks with B5-C (`Global Lock Hierarchy 1`) and Finance (`Global Finance Hierarchy 2`):
1. Advisory lock: `pg_try_advisory_xact_lock(hashtext('dcc_renewal'), hashtext(parent_contract_id::text))`
2. Table row locks (strictly in order):
   `contracts` (sorted by `id` when locking parent + child) → `bookings` → `dcc_daily_jobs` → `entitlement_accounts` → `invoices` → `entitlement_ledger` → `financial_ledger_entries`.
3. `contract_renewal_runs` is updated last inside the same TX (or in a separate TX only when recording a Stage A failure after rollback).

---

## Deliverable D — Proposed Database Model & Exact Migration Requirements (`073`)

> **Note:** Migration `073_b5_dcc_renewal_engine.sql` is **specified only** and **NOT created** until owner authorization.

### D.1 `public.contracts` Additions
- `anniversary_day SMALLINT NULL CHECK (anniversary_day BETWEEN 1 AND 31)`
- `cycle_number INTEGER NOT NULL DEFAULT 1 CHECK (cycle_number >= 1)`
- `auto_renew BOOLEAN NOT NULL DEFAULT TRUE`
- `renewal_advance_days INTEGER NOT NULL DEFAULT 5 CHECK (renewal_advance_days BETWEEN 0 AND 30)`
- `renewal_stopped_at TIMESTAMPTZ NULL`
- `renewal_stopped_by VARCHAR(100) NULL`
- `renewal_stop_reason TEXT NULL`
- `renewal_stop_source VARCHAR(20) NULL CHECK (renewal_stop_source IN ('customer', 'admin', 'system'))`
- `effective_stop_date DATE NULL`
- **Partial Unique Indexes:**
  - `uq_contracts_parent_active`: `UNIQUE (parent_contract_id) WHERE parent_contract_id IS NOT NULL AND status <> 'cancelled'` *(prevents concurrent double-renewal of the same parent)*.
  - `uq_contracts_active_dcc_asset`: `UNIQUE (asset_id) WHERE contract_type = 'dcc' AND status = 'active' AND asset_id IS NOT NULL` *(enforces at most one active DCC contract per vehicle)*.

### D.2 `public.invoices` Additions
- `cycle_number INTEGER NULL CHECK (cycle_number >= 1)`
- `billing_cycle_start DATE NULL`
- `billing_cycle_end DATE NULL`
- **Partial Unique Index:**
  - `uq_invoices_contract_cycle_active`: `UNIQUE (contract_id, cycle_number, doc_type) WHERE contract_id IS NOT NULL AND cycle_number IS NOT NULL AND status <> 'cancelled'` *(prevents duplicate cycle invoices)*.

### D.3 New Table: `public.contract_renewal_runs`
- `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
- `parent_contract_id UUID NOT NULL REFERENCES public.contracts(id) ON DELETE RESTRICT`
- `child_contract_id UUID NULL REFERENCES public.contracts(id) ON DELETE RESTRICT`
- `cycle_number INTEGER NOT NULL CHECK (cycle_number >= 2)`
- `scheduled_for_date DATE NOT NULL`
- `billing_cycle_start DATE NOT NULL`
- `billing_cycle_end DATE NOT NULL`
- `invoice_id UUID NULL REFERENCES public.invoices(id) ON DELETE RESTRICT`
- `status VARCHAR(30) NOT NULL CHECK (status IN ('pending', 'invoice_generated', 'activated', 'failed', 'cancelled'))`
- `failure_code VARCHAR(80) NULL`
- `failure_message TEXT NULL`
- `retry_count INTEGER NOT NULL DEFAULT 0`
- `last_attempt_at TIMESTAMPTZ NULL`
- `idempotency_key VARCHAR(120) UNIQUE NULL`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP`
- `updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP`
- **Constraint:** `UNIQUE (parent_contract_id, cycle_number)`

### D.4 `public.bookings` Additions (Cutover Bridge)
- `migrated_to_contract_id UUID NULL REFERENCES public.contracts(id) ON DELETE RESTRICT`
- `cutover_at TIMESTAMPTZ NULL`

---

## Deliverable E — Proposed APIs & Authorization Matrix

| Endpoint | Method | Purpose | Permission / Scope |
|---|---|---|---|
| `/api/v1/contracts/:id/stop-renewal` | `POST` | Stop auto-renewal (`end_of_cycle` or `immediate`) with mandatory `reason`, `stopSource` (`customer` \| `admin`) | `portal.self.read` (if `scope.role === 'customer'` and `end_of_cycle` only, own contract) OR `ops.contracts.manage` + BU/City/Zone scope |
| `/api/v1/contracts/:id/resume-renewal` | `POST` | Re-enable `auto_renew = TRUE` before `end_date` (mandatory `reason`) | `ops.contracts.manage` + BU/City/Zone scope (or customer self-scope if owner approves) |
| `/api/v1/contracts/:id/renewal-history` | `GET` | Return full cycle chain (`parent -> child`), `contract_renewal_runs`, `entitlement_accounts` per cycle, and linked `invoices` | `portal.self.read` (own) OR `ops.contracts.read` + BU/City/Zone scope |
| `/api/v1/contracts/:id/renew` | `POST` | Manual/early renewal execution (uses canonical Stage A + optional Stage B, B3 pricing, superadmin-only `manualDiscount`) | `ops.contracts.manage` + BU/City/Zone scope (`manualDiscount` requires `isSuperadmin`) |
| `/api/v1/contracts/admin/renewals/runs` | `GET` | List `contract_renewal_runs` (filter `status=failed\|invoice_generated\|activated`) | `ops.contracts.read` + BU/City scope |
| `/api/v1/contracts/admin/renewals/run-now` | `POST` | Manually trigger Stage A + Stage B + expiry sweep for `asOfIst` | `isSuperadmin` (or `ops.contracts.manage` scoped to BU) |
| `/api/v1/contracts/admin/renewals/:runId/retry` | `POST` | Retry a `failed` renewal run (with optional superadmin `overridePackageVersionId` / `manualDiscount`) | `ops.contracts.manage` + BU/City scope |
| `/api/v1/contracts/admin/dcc-cutover` | `POST` | Dry-run (`dryRun: true`) or execute legacy `bookings` → canonical `contracts` cutover | `isSuperadmin` only |
| `/api/v1/customers/:id/dues` | `GET` | Unified customer AR summary: unpaid `invoices` + legacy un-invoiced `bookings.due_amount` + `serviceContinues: true` | `finance.receivables.read` + BU scope (or `portal.self.read` own) |

---

## Deliverable F — Admin & Staff UI Workflow Specifications

1. **Admin Contracts (`admin-react/src/modules/ContractsPage.jsx` & Customer Drawer):**
   - Switch primary DCC view to canonical `/api/v1/contracts?contractType=dcc` (with a separate tab/badge for un-cutover legacy bookings).
   - **Cycle Strip:** Display `Cycle #N`, `Anchor Day: D`, `Valid: start_date .. end_date`, `Credits: consumed / 26 (remaining left)`, `Auto-Renew: ON / Stopped (effective_stop_date)`.
   - **Stop Auto-Renewal Modal:** Radio for `Stop at End of Current Cycle` (default) vs `Cancel Immediately` (admin only), mandatory `Reason` textarea, warning if an advance invoice was already issued.
   - **Renewal Operations Tab:** Shows `contract_renewal_runs` (`invoice_generated`, `failed`, `activated`), failure reason, and `Retry Renewal` button; plus `Run Renewal Cycle` & `Legacy Cutover Dry-Run` (superadmin).
2. **Admin Finance (`admin-react/src/modules/FinancePage.jsx`):**
   - Surface periodic renewal `invoices` with `Cycle #N` and `billing_cycle_start..end`, derived settlement badge (`Unpaid`, `Partially Paid`, `Overdue`, `Paid`), and explicit `"Service Continues While Unpaid"` indicator.
   - Allow allocating verified manual payments directly to renewal `invoices` (using `POST /api/v1/finance/payments/:id/allocate` with `invoiceId` + `contractId`, `bookingId: null`).
3. **Admin Operations (`admin-react/src/modules/OperationsPage.jsx`):**
   - Show `Cycle #N (X/26)` badge on daily DCC jobs alongside route/staff assignment.
4. **Staff React (`staff-react/src/modules/TodayPage.jsx` & `JobsPage.jsx`):**
   - **No breaking UX changes:** Staff continues to see today's assigned DCC jobs and punch completions.
   - Surface clear non-blocking operational messages if a cycle is exhausted (`26/26` reached) or expired, and never expose customer invoice/dues details or block work for unpaid invoices.

---

## Deliverable G — Scheduler, Retry, Locking & Idempotency Design

1. **IST Daily Execution (`00:05 IST` & `05:00 IST` + Startup Catch-up):**
   - **Step 1 (Rollover & Expiry — `00:05 IST` / `05:00 IST` / startup):**
     - `expireElapsedDccEntitlements({ asOfIst: todayIst })` (B5-C).
     - `activateDueRenewalContracts({ asOfIst: todayIst })` (**Stage B** for `renewal_pending` contracts where `start_date <= todayIst`).
     - `expireStoppedContracts({ asOfIst: todayIst })` (transitions `active` contracts with `auto_renew = FALSE` and `end_date < todayIst` to `expired`).
     - `repos.bookings.expireEndedBookings(todayIst)` (legacy).
   - **Step 2 (Advance Billing — `05:00 IST` / startup):**
     - `generateDueRenewals({ asOfIst: todayIst })` (**Stage A** for `active` DCC contracts where `auto_renew = TRUE AND renewed_to_contract_id IS NULL AND end_date - renewal_advance_days <= todayIst`).
   - **Step 3 (Daily Job Generation — `05:00 IST` / startup):**
     - `bookingService.reconcileInactiveDccOperationalState()` (updated to recognize active canonical `contracts`).
     - `dccDailyJobsRepo.generateForDate(todayIst)` (updated to include active canonical `contracts` + open `entitlement_accounts`).
2. **Distributed / Multi-Worker Safety:**
   - Top-level job advisory lock via `pg_try_advisory_lock(hashtext('cwp_dcc_renewal_scheduler'))` (plus `jobRunnerService.runTrackedJob`) so overlapping cron/catch-up/manual runs never race.
   - Per-contract `pg_try_advisory_xact_lock` + `FOR UPDATE` + `UNIQUE (parent_contract_id, cycle_number)` + deterministic `idempotency_key` (`dcc-renew-stage-a:<parent_id>:c<N>`, `dcc-renew-stage-b:<child_id>:c<N>`).
3. **Failure Recovery:**
   - If Stage A fails for one contract (e.g., retired package or incomplete GST policy), `SAVEPOINT` / per-contract TX rolls back cleanly without halting other contracts, increments `retry_count` in `contract_renewal_runs` (`status = 'failed'`), and surfaces an Admin alert.

---

## Deliverable H — Finance, GST & Entitlement Accounting Integration

1. **Pricing Snapshot at Renewal:**
   - Call `pricingService.calculateQuote` against the **current published** `package_version` for `contract.package_id`, vehicle `seater_type`, `city_id`, and BU `gst_tax_policies`.
   - Persist `purchase_snapshots` (`sale_reference = 'contract:<child_id>:v<ver>'`) and `invoices.immutable_snapshot`.
2. **GST Policy Integration (`gst_tax_policies`):**
   - **Critical Audit Finding:** `gst_tax_policies` currently has `0` rows in DB-DEV.
   - When `tax_enabled = TRUE`, compute `taxable_value`, `cgst_amount`, `sgst_amount`, `igst_amount` (intra-state vs inter-state via `business_units.state_code` vs `place_of_supply_state_code`) and issue `doc_type = 'tax_invoice'` with `billing_trigger = 'periodic_contract'`.
   - When `tax_enabled = FALSE` or `doc_type = 'advance_receipt'` (per BU config), issue `advance_receipt` with `tax = 0`. Never hardcode GST percentages.
3. **Stop-Renewal Financial Handling (`end_of_cycle` after Stage A):**
   - If Stage A already issued an **unallocated** future-cycle advance invoice and the customer/admin stops renewal before `child.start_date`:
     - Cancel `child` contract (`-> 'cancelled'`) and `contract_renewal_runs` (`-> 'cancelled'`).
     - If future invoice is `issued` and `allocated_amount == 0`: cancel/credit it via `issueCreditNotePg` (if `tax_invoice` GST-compliant) or `status = 'cancelled'` (if `advance_receipt` / unallocated draft).
     - If customer already **partially or fully paid** the future-cycle invoice (`allocated_amount > 0`): **block automatic void** and require Finance credit-note/refund/unallocated-credit resolution (or surface explicit `ALLOCATED_ADVANCE_INVOICE_EXISTS` conflict).
4. **Entitlement Accounting:**
   - Zero monetary coupling: `entitlement_accounts` (`purchased_qty = 26`) is issued in Stage B regardless of `invoices.outstanding_balance`. Unused credits lapse in `entitlement_ledger('expire')` at cycle end.

---

## Deliverable I — Legacy Cutover & Data Reconciliation Strategy

1. **Current DB-DEV Legacy Inventory:** `42` active `bookings` (`frequency IS NULL`, Dec 2026 backfill) + `7` active `bookings` (`frequency = 'daily'`) + `19` legacy `subscriptions`.
2. **Idempotent Bridge (`services/dccCutoverService.js`):**
   - Historical Dec 2026 `bookings` and `dcc_daily_jobs` are **never mutated**.
   - Eligible active DCC `bookings` (`migrated_to_contract_id IS NULL`, valid `vehicle_id`, no active `contracts` row on `vehicle_id`) are bridged by:
     1. Creating a canonical `contracts` row (`contract_type = 'dcc'`, `anniversary_day` derived from `bookings.start_date`, `cycle_number = 1` or next cycle, `status = 'active'`, `auto_renew = TRUE`).
     2. Linking `bookings.migrated_to_contract_id = contract.id`, `bookings.contract_id = contract.id`, `bookings.cutover_at = NOW()`.
     3. Issuing `entitlement_accounts(26)` for the current/next cycle (subtracting any already-completed `dcc_daily_jobs` in the current cycle window if mid-cycle cutover, or starting clean on the next anniversary boundary).
   - **Dry-Run Mode (`dryRun: true`):** Reports exact counts of eligible bookings, skipped bookings (missing vehicle/package/duplicate vehicle), and target anchor dates before writing anything.

---

## Deliverable J — Complete Test Matrix (Concurrency & IST Boundaries)

| Test ID | Scenario | Verification Focus |
|---|---|---|
| **T-01** | Anchor `31`: Jan 31 → Feb 28 → Mar 31 → Apr 30 (non-leap `2027`) | `cycleStart` & `cycleEnd` exact IST dates, zero gaps/overlaps |
| **T-02** | Leap-year Anchor `31`: Jan 31 → Feb 29 → Mar 31 (`2024`) | Leap-day clamping & March `31` restoration |
| **T-03** | Anchor `29` & `30` across Feb (`2027` & `2024`) | Clamping only in Feb, anchor restored in Mar |
| **T-04** | Cycle numbering vs `version_number` | `cycle_number` increments `1 -> 2 -> 3` independently of mid-cycle `contract_amendments` |
| **T-05** | Stage A (`T - 5d`) + Stage B (`today_ist == child.start_date`) | Advance invoice issued at `T - 5d`; parent stays active until `end_date`; rollover at `child.start_date` |
| **T-06** | Unpaid renewal continuity | Stage B activates Cycle 2 & issues 26 credits even with `outstanding_balance > 0`; `generateForDate` & `punchDccJob` succeed |
| **T-07** | Previous-cycle entitlement lapse | Remaining `4` credits from Cycle 1 move to `expired_qty`, `status = 'expired'`, Cycle 2 starts at `26` |
| **T-08** | Daily job & route/staff continuity across rollover | `route_stops` & `assigned_staff_id` remain intact; `generateForDate` creates Cycle 2 jobs linked to `child.id` |
| **T-09** | Customer & Admin `stop-renewal` (`end_of_cycle`) | Sets `auto_renew=FALSE`; cancels unactivated `renewal_pending` child & unallocated future invoice; current cycle finishes cleanly then expires |
| **T-10** | `stop-renewal` (`end_of_cycle`) when future invoice already paid/allocated | Fails closed (`409 ALLOCATED_ADVANCE_INVOICE_EXISTS`) requiring Finance resolution |
| **T-11** | `stop-renewal` (`immediate`) vs `cancel` | Immediately cancels contract, voids unused credits, cancels future `auto_generated` jobs |
| **T-12** | **Concurrency:** `Promise.all` 5x Stage A on same parent | `pg_try_advisory_xact_lock` + `uq_contracts_parent_active` + `uq_invoices_contract_cycle_active` → exactly 1 child & 1 invoice |
| **T-13** | **Concurrency:** `stop-renewal` racing Stage A/B | `FOR UPDATE` serializes; either stop wins before Stage A or cleanly cancels Stage A child |
| **T-14** | Stage A failure & retry (`contract_renewal_runs`) | Incomplete GST policy / retired package marks `failed`, preserves parent `active`, succeeds on retry |
| **T-15** | IST midnight boundary (`23:59:59+05:30` vs `00:00:01+05:30`) | Rollover & expiry evaluate strictly in `Asia/Kolkata`, not UTC |
| **T-16** | Legacy Dec 2026 cutover dry-run & execution | Zero mutation to historical Dec 2026 `dcc_daily_jobs` or `bookings` amounts |
| **T-17** | RBAC / Cross-BU / Cross-Customer IDOR | Customer cannot stop another customer's renewal or use `immediate` cancel; BU manager blocked cross-BU |

---

## Deliverable K — File-by-File Implementation Plan

*(To be executed ONLY after explicit owner authorization)*

1. **`migrations/073_b5_dcc_renewal_engine.sql` (NEW):** Schema additions from Deliverable D.
2. **`services/cycleCalendarService.js` (NEW):** Pure IST anniversary calendar arithmetic (`computeCycleBounds`, `clampAnchorDay`, `addDaysIst`).
3. **`services/dccRenewalService.js` (NEW):** Stage A (`generateDueRenewals`), Stage B (`activateDueRenewalContracts`), `expireStoppedContracts`, `stopAutoRenewal`, `resumeAutoRenewal`, `retryFailedRenewalRun`.
4. **`services/dccCutoverService.js` (NEW):** Legacy `bookings` → canonical `contracts` cutover with `dryRun`.
5. **`db/repositories/contractsPgRepo.js`:** Fix `renewContract` to delegate to `dccRenewalService` / use `cycleCalendarService`; add `auto_renew` / `anniversary_day` / `cycle_number` support.
6. **`db/repositories/financeGstPgRepo.js`:** Support `cycle_number`, `billing_cycle_start`, `billing_cycle_end`, CGST/SGST/IGST line calculation from `gst_tax_policies`, and dynamic `financialYear`.
7. **`db/repositories/dccDailyJobsRepo.js` & `services/bookingService.js`:** Extend `generateForDate` and `reconcileInactiveDccOperationalState` to include active canonical `contracts` (`contract_type = 'dcc'`, `status = 'active'`).
8. **`routes/v1/contractsRouter.js` & `routes/v1/financeRouter.js`:** Add renewal, stop/resume, history, admin run/retry, cutover, and unified `/customers/:id/dues` endpoints with D-17 RBAC.
9. **`server.js`:** Wire Stage A, Stage B, and `expireStoppedContracts` into `scheduleDCCGeneration` and `catchUpDCCGeneration` under advisory lock.
10. **`admin-react/src/modules/ContractsPage.jsx`, `FinancePage.jsx`, `OperationsPage.jsx`:** Add Cycle Strip, Stop Auto-Renewal modal, Renewal Runs/Retry tab, and Invoice Cycle/AR allocation UI + rebuild `public/admin-react/`.
11. **`tests/test_b5_d_dcc_renewal.js` (NEW):** Full 17-scenario PG + concurrency + IST boundary test suite.

---

## Deliverable L — Risks, Dependencies & Unresolved Owner Decisions

### L.1 Technical Risks & Dependencies
- **Empty `gst_tax_policies` in DB-DEV:** Stage A `tax_invoice` generation will fail closed until BU GST policies are seeded or `doc_type = 'advance_receipt'` is configured as default.
- **`generateForDate` & `reconcileInactiveDccOperationalState` Coupling:** Must be updated *together* with Stage B so canonical-only contracts neither lose daily jobs nor get their `route_stops` deactivated.
- **B5-C Residual Items (Tracked Separately):** `test_b2b_playwright_e2e.js` CAPTCHA/path refactor and non-DCC `booking_consumables` lock-order inversion remain separate from B5-D.

### L.2 Explicitly Unresolved Owner Business Decisions

> **Do not invent policies for these six items.** Confirm each before B5-D implementation begins:

1. **Renewal Pricing When Catalogue Price Changes or Package Is Retired/Archived:**
   - *Confirmed baseline:* `pricingService.js` specifies `renewal_uses_current_published_with_manual_discount`.
   - *Unresolved edge case:* What happens if the subscribed `package` is `archived_at IS NOT NULL` or its `package_version` is `retired` with no newer `published` version?
   - *Recommendation:* Fail Stage A with `PACKAGE_RETIRED_REQUIRES_ADMIN` into `contract_renewal_runs` (`failed`), keep current cycle untouched until `end_date`, and allow Admin to map a replacement package or apply a superadmin `manualDiscount` on retry.
2. **Customer Notification & Acceptance for Price Increases:**
   - *Unresolved:* If the renewal price increases compared to the prior cycle, is advance notice (e.g., WhatsApp/SMS at `T - 5` days) sufficient with opt-out via `stop-renewal`, or must auto-renewal pause pending explicit customer consent?
   - *Recommendation:* Auto-renew proceeds with advance notice at `T - renewal_advance_days` (`5` days) unless customer/admin invokes `stop-renewal` before `child.start_date` (or flag `require_consent_on_price_increase` per BU).
3. **Renewal Invoice Due Date & Payment Terms:**
   - *Unresolved:* Should `invoices.due_date` on an advance renewal invoice be `child.start_date` (cycle start date), `issue_date + 7 days`, or `child.start_date + grace_days`?
   - *Recommendation:* Set `due_date = child.start_date` (the date the new cycle begins); overdue status is purely informational for AR ageing since service continues while unpaid.
4. **Stop-Renewal Requests Close to Renewal Boundary (After Stage A Invoice Issued):**
   - *Unresolved:* If Stage A runs at `T - 5` days and the customer requests `end_of_cycle` stop at `T - 2` days:
     - If the advance invoice is **unpaid**, should it be auto-cancelled/credited?
     - If the advance invoice is **already paid/partially paid**, should stop-renewal convert the payment to unallocated customer credit, issue a refund request, or block until Finance resolves?
   - *Recommendation:* Auto-void/credit unallocated future-cycle invoices on `end_of_cycle` stop; if `allocated_amount > 0`, block with `409` or require Finance credit-note/unallocated-credit handling.
5. **Renewal Failure Recovery Past `parent.end_date`:**
   - *Unresolved:* If Stage A fails (e.g., retired package) and is not resolved by `parent.end_date`, should the customer's service expire on `end_date + 1` (fail-closed) or continue on a short grace period?
   - *Recommendation:* Fail-closed on entitlements (`parent` expires at `end_date`; no free un-tracked cleans beyond 26), surface high-priority Admin alert, and allow Admin retry/back-dated activation.
6. **Legacy Contract Cutover Eligibility:**
   - *Unresolved:* Which of the `42` active Dec 2026 `bookings` (`frequency IS NULL`) and `19` legacy `subscriptions` should be cut over to canonical `contracts`, and what is the authoritative anchor date (`bookings.start_date` vs original pre-backfill date)?
   - *Recommendation:* Run `dccCutoverService` in `dryRun: true` first to inspect all `42 + 7` active bookings and `19` subscriptions, exclude test/duplicate/one-time rows, and require Superadmin approval of the dry-run manifest before executing cutover.

---

## Deliverable M — Phase-Wise Implementation & Acceptance Gates

| Sub-Phase | Scope | Entry Gate | Exit / Acceptance Gate |
|---|---|---|---|
| **Gate D-0 (Current)** | Owner review of this plan & resolution of the 6 open business decisions (L.2) + GST policy decision for DB-DEV | B5-C Closed | Written owner sign-off on L.2 decisions & `073` DDL |
| **Phase D-1** | Migration `073`, `cycleCalendarService.js`, `dccRenewalService.js` (Stage A/B, expiry, stop/resume), `contractsPgRepo.js`, `financeGstPgRepo.js` | Gate D-0 | Migration `073` clean on DB-DEV; unit + PG integration tests for anchor math, Stage A/B, and concurrency pass |
| **Phase D-2** | `dccDailyJobsRepo.js` + `bookingService.js` canonical contract continuity, `server.js` scheduler wiring, `dccCutoverService.js` | Phase D-1 | Daily job gen + `reconcileInactiveDccOperationalState` + cutover dry-run pass; full regression suite green |
| **Phase D-3** | `/api/v1/contracts` & `/api/v1/finance` endpoints + `admin-react` UI (`ContractsPage`, `FinancePage`, `OperationsPage`) + build | Phase D-2 | 17-scenario test matrix (`T-01`..`T-17`), frontend builds, and Playwright/UI verification pass → **B5-D Closure** |
