# CWP CANONICAL DOMAIN & DATA MODEL BLUEPRINT

**Document ID:** `CWP_DOMAIN_AND_DATA_MODEL_BLUEPRINT`  
**Version:** 1.2 (Phase 0 Final Sign-Off Baseline — Tasks 07–07C)  
**Baseline:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` v1.2 · Repo `main` @ `306728666dd46929739b6e2e4cd4b58aa3c7b0d5` · Tasks 01–07B Deliverables

---

## 1. Proposed Target Logical ER Model

```mermaid
erDiagram
    %% Organization & Access (Domains A, B)
    BUSINESS_UNITS ||--o{ CITIES : "operates_in"
    CITIES ||--o{ ZONES : "divides_into"
    BUSINESS_UNITS ||--o{ RECEIVING_ACCOUNTS : "owns"
    ADMIN_USERS ||--o{ USER_BU_ACCESS : "scoped_to"
    BUSINESS_UNITS ||--o{ USER_BU_ACCESS : "grants"
    ADMIN_USERS ||--o{ USER_CITY_ACCESS : "city_scoped"
    CITIES ||--o{ USER_CITY_ACCESS : "grants"

    %% CRM & Assets (Domain C)
    LEADS ||--o| LEAD_CONVERSIONS : "converts_via"
    CUSTOMERS ||--o| LEAD_CONVERSIONS : "originated_from"
    CUSTOMERS ||--o{ SERVICE_LOCATIONS : "has_addresses"
    ZONES ||--o{ SERVICE_LOCATIONS : "locates"
    CUSTOMERS ||--o{ VEHICLES : "owns"
    CUSTOMERS ||--o{ SOLAR_SITES : "owns"

    %% Catalogue & Pricing (Domain D)
    SERVICES ||--o{ SERVICE_VERSIONS : "versions"
    PACKAGES ||--o{ PACKAGE_VERSIONS : "versions"
    PACKAGE_VERSIONS ||--o{ PACKAGE_VERSION_ITEMS : "includes"
    SERVICES ||--o{ PACKAGE_VERSION_ITEMS : "references"
    SOLAR_PRICING_POLICIES ||--o{ SOLAR_PRICING_SLABS : "tiers"
    COUPONS ||--o{ COUPON_REDEMPTIONS : "tracks"

    %% Commercial Orders, Solar & Calendar (Domains E, H, I)
    CUSTOMERS ||--o{ ORDERS : "places"
    ORDERS ||--o{ ORDER_LINES : "itemizes"
    ORDER_LINES ||--o| PURCHASE_SNAPSHOTS : "freezes"
    ORDERS ||--o| DCC_SERVICE_CYCLES : "governs_anniversary"
    SOLAR_SITES ||--o{ SOLAR_QUOTES : "quoted_for"
    SOLAR_QUOTES ||--o| SOLAR_CONTRACTS : "converts_to"
    SOLAR_CONTRACTS ||--o{ ORDER_LINES : "billed_under"

    %% Entitlements & Work Execution (Domains F, G, H)
    PURCHASE_SNAPSHOTS ||--o{ ENTITLEMENT_ACCOUNTS : "grants"
    ENTITLEMENT_ACCOUNTS ||--o{ ENTITLEMENT_EVENTS : "append_only_ledger"
    ORDERS ||--o{ WORK_OCCURRENCES : "schedules"
    WORK_OCCURRENCES ||--o{ WORK_ASSIGNMENTS : "assignment_history"
    STAFF ||--o{ WORK_ASSIGNMENTS : "assigned_to"
    WORK_OCCURRENCES ||--o| WORK_EVIDENCE : "proof_photos_panels"
    DCC_SERVICE_CYCLES ||--o{ CARRY_FORWARD_OBLIGATIONS : "misses_owed"

    %% Finance (Domain K - Extends Phase 1A)
    ORDERS ||--o{ INVOICES : "billed_by"
    INVOICES ||--o{ INVOICE_LINES : "details_tax_hsn"
    INVOICES ||--o{ CREDIT_NOTES : "adjusted_by"
    CUSTOMERS ||--o{ PAYMENTS : "remits"
    PAYMENTS ||--o{ PAYMENT_ALLOCATIONS : "allocates"
    INVOICES ||--o{ PAYMENT_ALLOCATIONS : "settles"
    PAYMENTS ||--o{ REFUNDS : "disburses"

    %% Workforce & Payroll (Domain J)
    STAFF ||--o{ EMPLOYMENT_PERIODS : "joins_resigns_rejoins"
    STAFF ||--o{ ATTENDANCE_LOGS : "daily_punches_leave"
    ATTENDANCE_LOGS ||--o{ ATTENDANCE_AUDIT_EVENTS : "revisions"
    STAFF ||--o{ LEAVE_REQUESTS : "requests"
    STAFF ||--o{ STAFF_COMPENSATION_CONFIGS : "effective_dated_rates"
    STAFF ||--o{ FUEL_CLAIMS : "km_or_fixed"
    STAFF ||--o{ STAFF_ADVANCES : "loans_deductions"
    PAYROLL_RUNS ||--o{ PAYROLL_ITEMS : "period_locked_pay"
    WORK_OCCURRENCES ||--o{ PAYROLL_ITEMS : "settled_by_component"
```

---

## 2. Canonical Entity Specifications & Existing Table Dispositions

*(Note: `orders` denotes the evolved canonical role of `public.bookings` expanded in-place via Expand-and-Contract; there is never a competing parallel order/booking ledger.)*

| Entity / Group | Existing Table(s) | Disposition | PK & Ownership (`BU/City/Zone`) | Immutable vs Mutable & Lifecycle | Snapshot / Audit / Idempotency |
|---|---|---|---|---|---|
| **`business_units`, `cities`, `zones`** | `business_units` (`042`), text `city`/`locality` strings | **EXTEND** | `id UUID PK`; `cities.business_unit_id`, `zones.city_id` | Config rows mutable by Superadmin only (`is_active` soft-disable, never hard-delete once used). | Full `audit_logs` required (`FIN-D5-01` fix). |
| **`leads` & `lead_conversions`** | Shared in `customers` (`is_lead` flag) | **SPLIT** | `id UUID PK`; mandatory `business_unit_id`, `city_id` | `leads`: `new -> contacted -> follow_up -> qualified -> converted / lost / invalid`; `lead_conversions` append-only. | Preserves conversion source, `follow_up_date`, `lost_reason`, actor, and `idempotency_key` (`DOM-A-01`). |
| **`customers`, `customer_contacts`, `service_locations`, `vehicles`, `solar_sites`** | `customers`, `service_locations`, `vehicles`, `solar_installations` (`001`) | **RETAIN & EXTEND** | `id UUID PK`; `customer_id`, `business_unit_id`, `city_id`, `zone_id` | Canonical `customers` (`active`, `archived`, never split per vehicle); multi-asset child tables soft-deleted only if zero open orders/stops (`DOM-A-03`). | Missing `alt_phone`, `kw_load` fix; `audit_logs` with real actor. |
| **`services`, `service_versions`, `packages`, `package_versions`, `addons`, `purchase_snapshots`** | `services`, `packages`, `package_items`, `addons` (`001`) | **EXTEND / VERSION** | `version_id UUID PK`; `business_unit_id` / city-specific flag | Draft -> Published (`IMMUTABLE`) -> Retired (soft). Editing a published package creates `version + 1`! **`purchase_snapshots` immutable** once created (`DOM-B-02`). | Fixes `catalogRepo.savePackage` retroactive overwrite (`R-02`). |
| **`orders` & `order_lines` (evolving `bookings`)** | `bookings`, `booking_addons` (`001`, `042`) | **REFACTOR / EXTEND** | `id UUID PK`; mandatory `business_unit_id`, `city_id` | `draft -> confirmed -> active -> paused -> completed / cancelled / expired`; commercial pricing/discount snapshot frozen on confirmation; adjustments via extra-charge order lines or credit notes. | Eliminates `createServiceBooking` orphan jobs (`DOM-C-01`) & client `paymentStatus` overrides (`FIN-D1-01`). Requires `idempotency_key`. |
| **`entitlement_accounts` & `entitlement_events`** | `booking_consumables` (`001`) | **EXTEND + APPEND EVENTS** | `id UUID PK`; `order_line_id`, `customer_id` | Mutable projection (`total_qty`, `reserved_qty`, `consumed_qty`, `remaining_qty`) derived from **append-only** `entitlement_events` (`grant`, `reserve`, `consume`, `release`, `adjust`, `forfeit`, `expire`). Includes `booking_addon_entitlements` (`per_visit`). | Zero `SAVEPOINT` swallowing; `UNIQUE (work_occurrence_id, entitlement_account_id) WHERE event_type='consume'` prevents double deduction (`R-06`, `DOM-B-03`). |
| **`operating_hours`, `operational_closures`, `slot_reservations`** | Hardcoded `<select>` in `index.html`; **no DB tables** | **CREATE (Net-New)** | `id UUID PK`; `business_unit_id`, `city_id`, `zone_id` | Closures require explicit `closure_policy` (`exclude` \| `reschedule` \| `carry_forward`). `slot_reservations` enforces DB-atomic 15-min bucket capacity (`DOM-C-02`). | Eliminates hardcoded 2h slots & unguarded double-booking. |
| **`work_occurrences`, `work_assignments`, `work_evidence`** | `service_jobs`, `dcc_daily_jobs`, `route_temp_assignments` (`001`) | **EXTEND / UNIFY** | `id UUID PK`; `order_id`, `asset_id`, `city_id`, `zone_id` | Explicit separation between `performed_pending_verification` / `completed` and `verified` alongside outcomes (`company_missed`, `customer_unavailable`, `customer_skipped`, `excluded_by_closure`, `rescheduled`, `unable_to_complete`, `cancelled`, `disputed`). `work_assignments` append-only history (`is_current`). | Unique constraints: `(vehicle_id, service_date) WHERE is_dcc` for active daily occurrences; fixes `scheduled_time` crash (`R-01`) & `markMissedJobs` (`R-05`). |
| **`dcc_service_cycles`, `carry_forward_obligations`** | Only `start_date + 30d` math on `bookings` | **CREATE (Net-New)** | `id UUID PK`; `order_id`, `vehicle_id`, `city_id` | Anniversary cycle dates (`D-03` month-end rule); carry-forward obligations linked to `missed_occurrence_id` & `settled_occurrence_id` (default non-expiring per `D-04`). | Idempotent cycle generator & reconciliation summary (`DOM-D-01..04`). |
| **`solar_pricing_policies`, `solar_quotes`, `solar_contracts`, `solar_contract_visits`** | `solar_pricing_tiers` (`001`) only | **CREATE / EXTEND** | `id UUID PK`; `business_unit_id`, `city_id`, `solar_site_id` | `solar_quotes` (`draft -> sent -> approved -> converted / expired`) **immutable after approval**; `solar_contracts` supports 1-time, custom half-yearly, annual (per-panel yearly / per-visit / fixed negotiated with approval). | Solves `DOM-E-01`, `DOM-E-02` & removes diverging JS math in `home.js`/`v2-bookings.js`. |
| **`invoices`, `invoice_lines`, `credit_notes`, `tax_policies`, `refunds`** | **MISSING** (`042` has `invoice_id` placeholder & `document_sequences`) | **CREATE (Phase 6)** | `id UUID PK`; `business_unit_id`, `city_id`, `order_id` | `invoices`: `draft -> issued [IMMUTABLE] -> partially_paid -> paid / void / credited`. Corrections strictly via `credit_notes`. `refunds`: `requested -> approved -> disbursed / rejected`. | Links `payment_allocations.invoice_id` FK cleanly (`FIN-C1-01`, `FIN-D5-01`). |
| **`payments`, `payment_*_events`, `payment_allocations`, `receiving_accounts`** | Phase 1A tables (`042`, `044`) | **RETAIN & EXTEND** | `id UUID PK`; `business_unit_id`, `customer_id` | Existing immutability triggers (`fn_prevent_payments_mutation`) preserved! **Extend `payments`** with snapshot columns (`account_name_snapshot`, `account_identifier_snapshot`, `proof_url`) so edits to `receiving_accounts` never rewrite receipt history (`FIN-D5-01`). | Strengthen `fn_validate_payment_allocation` to require `b_rec.business_unit_id IS NOT NULL` (`FIN-D3-01`). Zero second payment ledger! |
| **`staff`, `employment_periods`, `designations`, `attendance_*`, `leave_*`, `trainings`, `fuel_claims`, `payroll_*`** | `staff` (`001`, `036`, `045`), `staff_attendance_logs/locations` (`045`) | **EXTEND + CREATE** | `id UUID PK`; mandatory `business_unit_id`, `city_id` | Replace `staffDesignationService` stub (`adminService.js:50`) with DB `designations`; add `attendance_audit_events`, `'training'` status (`045:34` check), `leave_requests`, `staff_compensation_configs` (effective-dated), `payroll_runs`/`payroll_items` (component-keyed uniqueness). | Fixes `WF-A1..A7`, `WF-B1-01`, `WF-F1-01`. Private KYC docs via authenticated RBAC proxy only. |
| **`subscriptions`, `subscription_vehicles`, `service_logs`, `staff_assignments`** | Legacy pre-BRD tables | **INVESTIGATE -> DEPRECATE** | N/A | Read-only production inspection first -> migrate active rows if any -> rename to `legacy_*` -> drop only after parity sign-off. | Resolves `R-01`, `R-05`. |

---

## 3. Financial Architecture — Deep Design (Independent Lifecycles & Phase 1A Ledger)

Builds directly on **Phase 1A (`042`/`044`)**—retaining append-only `payments`, `payment_verification_events`, `payment_correction_events`, `payment_allocations`, `document_sequences`, and `v_payments_effective` as the **single authoritative cash receipt and allocation ledger**—while eliminating every non-ledger bypass (`FIN-C1-01`, `FIN-D1-01`, `FIN-D3-01`, `FIN-D5-01`).

### 3.1 Independent Lifecycles (Supporting Advance, Post-Completion & Periodic Billing)
No business workflow assumes every commercial/financial document is created in one rigid chronological step. Each entity has its own lifecycle linked via foreign keys:

| Entity | Authoritative Responsibility | Lifecycle States | Allowed Timing Relationship |
|---|---|---|---|
| **Commercial Order (`orders`)** | Agreed commercial service/package scope & pricing snapshot | `draft -> confirmed -> active -> completed / cancelled / expired` | Always exists for every sale (`DOM-C-01` fix); precedes, coincides with, or aggregates multiple invoices. |
| **Tax Invoice (`invoices`)** | Legal GST billing demand & line-item tax snapshot | `draft -> issued [IMMUTABLE] -> partially_paid -> paid / void / credited` | Issued **before work** (Advance default), **after verified work** (Post-completion / panel-delta / extra charges), or **on cycle cadence** (Periodic). |
| **Manual Payment Receipt (`payments` — Phase 1A)** | Cash, UPI, bank transfer, or net-banking money inflow + receiving account snapshot | `recorded -> pending_verification -> confirmed / rejected / reversed` | Recorded **before an invoice** (advance receipt sitting in Customer Credit), **at invoicing**, or **after invoicing** against arrears. **Never duplicated elsewhere.** |
| **Payment Allocation (`payment_allocations` — Phase 1A)** | Explicit mapping from confirmed payment receipt -> target invoice (or transitional booking) | `active -> reversed` | N:M allocation (1 payment -> N invoices; N payments -> 1 invoice); atomic `FOR UPDATE` row locking prevents over-allocation. |
| **Customer Credit (`v_payments_effective.unallocated_credit_amount`)** | Confirmed customer funds not currently applied to any issued invoice | Derived (`>= 0`) | Grows on advance receipts, allocation reversals, or overpayments; consumed when allocated to future advance/periodic/post-completion invoices or settled via Refund. |
| **Entitlement (`entitlement_accounts`)** | Purchased visit/quantity right granted to customer asset | `active -> exhausted / expired / cancelled` | Granted on Order confirmation per payment/billing policy (`D-08`); reserved on booking; consumed atomically on verified service delivery regardless of whether invoicing was advance or periodic. |
| **Work Occurrence (`work_occurrences`)** | Individual field visit or DCC daily stop | `scheduled -> in_progress -> performed_pending_verification / completed -> verified` *(or exception states)* | Consumes entitlement once; triggers post-completion supplemental invoicing when extra verified panels or field charges apply. |
| **Credit Note (`credit_notes`)** | Accounting reduction against an issued immutable invoice | `draft -> issued [IMMUTABLE]` | Emitted on booking cancellation (`cancelAndSettleCentralBooking` refactored!), price correction, or voiding excess billed value; releases allocations back to Customer Credit. |
| **Refund (`refunds`)** | Outbound cash/bank payout to customer | `requested -> approved -> disbursed / rejected` | Linked to `payment_id` / `credit_note_id` / customer BU credit; reduces available customer credit without deleting historical incoming `payments`. |

> **Hard Ledger Invariant (`FIN-D1-01`):** `createBooking`, `updateBooking`, and `cancelAndSettleCentralBooking` MUST NEVER overwrite `bookings.payment_status`, `paid_amount`, or `total_amount` directly to fabricate `'paid'`/`'waived'` states. All payment statuses derive solely from `invoices` + `credit_notes` + confirmed `payment_allocations`.

### 3.2 Invoicing, Tax, Coupons, Refunds & Authoritative Metrics
- **Tax Logic (`tax_policies`):** Central HSN/SAC configuration (`D-12`), GST-exclusive vs inclusive pricing policy (`home.js:1142` alignment), BU state vs customer place-of-supply (`CGST + SGST` intra-state vs `IGST` inter-state), immutable line-level tax snapshot on invoice `issue`.
- **Discounts, Coupons & Extra Charges:** `coupons` rules (`D-11`), negotiated overrides with approval log, and structured `additional_charges` (material, travel, revisit, cancellation fee) billed as proper order/invoice lines.
- **`legacy_unverified` Protection:** Pre-Phase-1A paid orders stay explicitly flagged so subsequent partial receipts never flip legacy totals silently (`paymentsRepo.js:376` fix).

| Financial Metric | Authoritative Source Entity / Formula | Explicitly NOT Derived From |
|---|---|---|
| **Order Value** | `SUM(order_lines.net_line_total)` on non-cancelled `orders` | Not `service_jobs`, not `payments.amount` |
| **Invoice Value** | `SUM(invoices.grand_total) - SUM(credit_notes.grand_total)` for `status IN ('issued','partially_paid','paid')` | Not `orders.total_amount` (fixes `getDashboardSummary`) |
| **Taxable Value & Tax Liability** | `SUM(invoice_lines.taxable_amount)` and `SUM(invoice_lines.cgst + sgst + igst)` minus credited tax | Not `homepage_settings.gst_percent` |
| **Collected Cash** | `SUM(payments.amount)` where `verification_status = 'confirmed'` minus `SUM(refunds.amount)` where `status = 'disbursed'` | Not `bookings.payment_status = 'paid'` |
| **Allocated Cash** | `SUM(payment_allocations.allocated_amount)` where `status = 'active'` and payment is `confirmed` | Not unbacked `paid_amount` |
| **Outstanding Receivables (+ AR Ageing)** | `SUM(invoices.grand_total - COALESCE(credited,0) - COALESCE(allocated_confirmed,0))` bucketed by `due_date` (`0-30 / 31-60 / 61+`) | Never `SUM(total_amount)` on `'partial'` rows (`adminService.js:4496`) |
| **Customer Unallocated Credit** | `v_payments_effective.unallocated_credit_amount` (`confirmed` minus active allocations minus `disbursed`/`pending_disbursement` refunds) | Not booking `total_amount` |
| **Refund Liability** | `SUM(refunds.amount)` where `status IN ('requested','approved')` | Not `verification_status = 'reversed'` (bounce) |

---

## 4. Workforce Architecture — Deep Design (Component-Safe Payroll)

Canonical flow: `Staff -> Employment Period -> Capabilities & Training -> Attendance & Leave -> Assignments -> Verified Work -> Effective-Dated Compensation -> Period-Locked Payroll -> Settlement`.

1. **Employment & Role Lifecycle:** Staff identity tied to `business_unit_id` & `city_id`; `staff_employment_periods` records `joining_date`, `exit_date`, `exit_reason`, and `rehire` episodes cleanly without losing history (`WF-A1-01`). DB `designations` replaces the `staffDesignationService` stub (`adminService.js:50-59`), and Staff PWA excludes salary settlements initially (`D-18`).
2. **Attendance, Leave, Weekly Off & Training Safeguards (`WF-A4-01`, `WF-A6-01`):**
   - Calendar starts strictly from `employment_periods.joining_date`; Admin edits insert immutable rows into `attendance_audit_events` (`before_status`, `after_status`, `reason`, `actor`).
   - Separate `leave_types` (`paid` vs `unpaid`), `leave_requests`, `staff_weekly_off_schedules`, and `training_sessions` (status `'training'` in `staff_attendance_logs`, `D-09`).
   - Punching on a scheduled `weekly_off` sets `worked_on_weekly_off = true` cleanly; duplicate check-outs append revision logs rather than overwriting photos silently.
3. **Compensation, Fuel & Multi-Component Anti-Duplicate Payroll (`WF-B1-01`, `WF-F1-01`):**
   - **`staff_compensation_configs`:** Effective-dated `(effective_from, effective_to, model_type IN ('fixed_monthly','per_job','per_car','hybrid_fixed_plus_incentive'), base_monthly_salary, per_job_rate, per_car_rate, overtime_or_holiday_rule)`. Updating rates closes the prior window and never alters closed pay periods.
   - **Fuel (`fuel_claims`):** Supports **per-km** and **fixed** allowances with approval workflow (`D-10`).
   - **Advances & Deductions (`staff_advances`, `staff_advance_recoveries`, `payroll_deductions`):** Separates outbound loan disbursement from monthly payroll recovery deductions.
   - **Multi-Component Anti-Double-Payment Uniqueness (`Contradiction F` Fix):**
     To allow legitimate multiple earning components per completed work occurrence (e.g., `per_job_fee` + `solar_panel_bonus` or `fixed_monthly` + `upsell_incentive` + `per_car_incentive`) **while strictly preventing duplicate payout of the same earning component**:
     - `payroll_items` stores: `payroll_run_id`, `staff_id`, `work_occurrence_id (nullable FK)`, `earning_component_type` (`'fixed_monthly'`, `'per_job_fee'`, `'per_car_fee'`, `'incentive_bonus'`, `'fuel_allowance'`, `'reimbursement'`, `'deduction'`, `'advance_recovery'`, `'manual_adjustment'`), `earning_component_code` (specific rule/bonus code, e.g., `'BASE_JOB_RATE'`, `'BONUS_HIGH_RATING'`), and `status` (`'draft' | 'approved' | 'settled' | 'voided'`).
     - **Component-Level Uniqueness (Partial Unique Index 1):** Prevents duplicate payout of the same earning component for a given verified work occurrence while preserving the ability to pay multiple distinct incentive components (e.g., `'BASE_JOB_RATE'` + `'HIGH_RATING_INCENTIVE'`):
       ```sql
       CREATE UNIQUE INDEX uq_payroll_item_occ_component
         ON payroll_items (work_occurrence_id, staff_id, earning_component_code)
         WHERE work_occurrence_id IS NOT NULL AND status <> 'voided';
       ```
     - **Base Piece-Rate Mutual Exclusion (Partial Unique Index 2):** Prevents paying both `'per_job_fee'` and `'per_car_fee'` concurrently for the same work occurrence without blocking distinct `'incentive_bonus'` components:
       ```sql
       CREATE UNIQUE INDEX uq_payroll_item_occ_base_piece_rate
         ON payroll_items (work_occurrence_id, staff_id)
         WHERE work_occurrence_id IS NOT NULL
           AND earning_component_type IN ('per_job_fee', 'per_car_fee')
           AND status <> 'voided';
       ```
     - **Verified Eligibility Gate:** Only `work_occurrences` in `status = 'verified'` (never unverified, rejected, or disputed work) with verified executing `staff_id` qualify for piece-rate/incentive `payroll_items`. Locked/settled `payroll_runs` accept corrections solely via subsequent-period adjustment lines.

---

## 5. Booking, Scheduling, Entitlement, DCC & Solar Workflows

### 5.1 End-to-End Workflow & Work-vs-Entitlement Event Model (`Contradiction G` Fix)
`Lead/Customer -> Asset -> Catalogue Pricing -> Commercial Order -> [Advance/Periodic/Post-Completion Invoice] -> Payment/Credit -> Entitlement Grant -> Slot Reservation -> Work Occurrence -> Assignment -> Work Performed -> Proof Submitted -> Work Verified -> [Consumed / Released / Disputed]`

To prevent duplicate consumption or duplicate earnings across offline batch sync, Admin verification, DCC daily jobs, `per_visit` add-ons, and payroll:

| Business Event | Trigger & Validation Rule | Database & State Effects | Anti-Duplicate / Rollback Invariant |
|---|---|---|---|
| **1. `work.performed`** | Authenticated assigned `staff_id` finishes field execution (`syncCompletions`, `completeSpecialJob`, `recordDailyCleanWithPhoto`). Fails `403` on IDOR/capability breach (`S-01`/`S-14`). | Transitions occurrence `in_progress` -> `performed_pending_verification` (or `performed_awaiting_proof` if offline sync queued proof upload); records timestamp & GPS. **Does NOT create payroll earnings.** | `idempotency_keys (scope, client_mutation_id)` ensures offline retries execute at most once. |
| **2. `work.proof_submitted`** | Magic-byte verified before/after photos + verified solar panel count (`DOM-E-02`) attached in private storage (`S-08`). | Writes `work_evidence` row atomically; queues occurrence for verification (`verified` via Admin/Supervisor or configured auto-verify SLA). | Immutable evidence reference preserved even if later disputed. |
| **3. `work.verified`** | Admin/Supervisor approval (or corrected `autoVerifyExpiredJobs` job with audit record). | Transitions occurrence -> `verified`. Unlocks verified-work **payroll eligibility**, triggers post-completion panel-delta invoice check (if installed panels > quote), and triggers `entitlement.consumed` if policy defers deduction to verify. | If already consumed at `work.performed`/`proof_submitted`, `UNIQUE` consumption key guarantees **zero second deduction**. |
| **4. `entitlement.reserved`** | Occurrence scheduled or `per_visit` add-on attached (`createOrder`, `scheduleOccurrence`). | Appends `entitlement_events ('reserve')` incrementing `reserved_qty` inside same DB transaction (`remaining - reserved >= qty`); updates `booking_addon_entitlements`. | `CHECK (reserved_qty + consumed_qty <= total_qty)`. |
| **5. `entitlement.consumed`** | **Single configurable atomic trigger point per service type** (e.g., at `work.performed` + required proof for DCC/single visit OR at `work.verified` for strict QA packages). | Inside single ACID TX (**zero `SAVEPOINT` or `.catch(() => null)`!**): inserts `entitlement_events ('consume')`, decrements `reserved_qty`, increments `consumed_qty` (and add-on `per_visit` ledger). | **`UNIQUE (work_occurrence_id, entitlement_account_id) WHERE event_type = 'consume'`** guarantees idempotent 1:1 deduction; failure rolls back occurrence completion completely! |
| **6. `entitlement.released`** | Cancelled occurrence, customer reschedule (`release`), or `unable_to_complete` before service delivery (`DOM-C-03` fix, distinct from `'cancelled'`). | Appends `entitlement_events ('release')` restoring unconsumed quantity back to available entitlement balance (`remaining_qty`); releases add-on reservations. | Prevents release beyond previously reserved/unconsumed qty. |
| **7. `work.verification_rejected` / `disputed`** | Admin rejects poor/invalid proof or customer raises valid dispute. | Transitions occurrence -> `disputed` / `rework_required` with mandatory audit reason; **revokes payroll eligibility (`payroll_eligible = false`)**; issues `entitlement_events ('adjustment_credit')` if wrongly consumed + spawns linked rework occurrence. | Original occurrence cannot pay piece-rate payroll unless separately cleared; rework links cleanly without double charging customer. |

### 5.2 Scheduling, DCC & Solar Invariants
- **Scheduling (`DOM-C-02`):** Operating hours (`city/zone/service`), dynamic closures (`closure_policy`), 15-min duration-aware buckets locked via `SELECT ... FOR UPDATE` inside `withTransaction` + `idempotency_keys`.
- **DCC (`DOM-D-01..04`):** Anniversary cycle (`D-03` month-end rule, NOT fixed `+30d`); configurable weekly off & per-closure Admin choice (`D-05`); daily missed-job cron (`sweepMissedForDate`) creating persistent `carry_forward_obligations` (`D-04` non-expiring default); separated daily outcomes (`completed`, `company_missed`, `customer_unavailable`, `customer_skipped`, `excluded_by_closure`, `rescheduled`); cleaner history in `work_assignments`.
- **Solar (`DOM-E-01..02`):** Server-authoritative slab (`D-01`) + actual panel count + minimum billing (`D-02`) + immutable `solar_quotes` -> `solar_contracts` (1-time, custom half-yearly visits, and all 3 AMC pricing models: annual per-panel, per-visit × visits, negotiated fixed with approval).

---

## Document Version & Change History

| Version | Task / Milestone | Summary of Preserved Changes | Baseline |
|---|---|---|---|
| **1.0** | Task 07 | Initial logical ER model, entity specifications, Financial deep design, Workforce deep design, and Booking/DCC/Solar workflows. | `SOT v1.2` / `30672866` |
| **1.1** | Task 07A | Fixed §1–§5 numbering & ER cardinality, added 9-entity independent financial lifecycles, 7 work/entitlement events, and component-scoped payroll uniqueness. | `SOT v1.2` / `30672866` |
| **1.1.1** | Task 07B | Corrected payroll SQL syntax to two explicit PostgreSQL partial unique indexes (`CREATE UNIQUE INDEX uq_payroll_item_occ_component` and `uq_payroll_item_occ_base_piece_rate`). | `SOT v1.2` / `30672866` |
| **1.2** | Task 07C | Added standard Document Version & Change History matching Phase 0 final sign-off baseline. | `SOT v1.2` / `30672866` |
