# CWP MINOR APP — B5-A
# INDEPENDENT READ-ONLY ARCHITECTURE AUDIT
## DCC Renewal Engine: Monthly Renewal, Entitlement Lifecycle, Lapse, Billing, Outstanding Dues & Administrative Controls

**Audit Phase:** B5-A (Read-Only Readiness & Architecture Audit)  
**Audit Date:** 2026-12-21  
**Baseline Evaluated:** Branch `main` at commit `9ff46eb99c05c2c6f3ec7616c80b7451d5a72c9b` (`9ff46eb`)  
**Production Historical Prefill Referenced:** Batch `dcc_dec_prod_2026_12_21` (`scripts/dcc_dec_backfill.js`)  
**Final Verdict:** **`B5 NOT READY — CRITICAL GAPS`**

> **Strict Read-Only Compliance Statement:** During this audit, zero source code files, zero migrations, zero database rows/DDL/DML, zero Neon branch configs, zero Railway settings, and zero Google Sheets were modified. `.env.prod.env` was never opened or read. `.env` points to `ep-wild-wave-b3b9l7xf` (marked stale in `AGENTS.md`), so no live PostgreSQL commands were executed against `.env`. Only this audit document (`docs/audits/B5_DCC_RENEWAL_READINESS_AUDIT.md`) was created, preserving all pre-existing uncommitted workspace entries (`cwp customer data app/` and `pnpm-lock.yaml`).

---

## Epistemic Legend

Throughout this document, every statement is classified into one of three categories:
- **Verified Fact:** Directly observed in repository files, migration SQL, git output, or test runs executed in this session.
- **Inferred Behaviour:** Logically deduced from verified code paths, constraints, or schema structures without executing live database queries in this session.
- **Recommendation:** Proposed architecture, schema, API, UI, or process change for B5 implementation after owner approval.

---

## 1. Executive Summary

**[Verified Fact]** The CWP Minor App currently operates two disconnected architectural layers for Daily Car Cleaning (DCC):
1. **Live Production/Operational DCC Path:** Driven by legacy `POST /api` actions in `server.js`, `services/bookingService.js`, `services/adminService.js`, `services/dccService.js`, `db/repositories/bookingsRepo.js`, `db/repositories/routesRepo.js`, and `db/repositories/dccDailyJobsRepo.js`. Live DCC customers run on `public.bookings` + `public.route_stops` + `public.dcc_daily_jobs` (plus residual `public.subscriptions` rows), with `booking_consumables.total_qty` forced to `0` (`db/repositories/bookingConsumablesRepo.js:94`), `catalogueEntitlementsPgRepo.issueBookingEntitlements` explicitly filtering out `dcc` (`db/repositories/catalogueEntitlementsPgRepo.js:721`), `bookings.end_date` largely open-ended/NULL (`42` of `44` active production DCC bookings in Dec 2026 backfill started `<= 2026-12-01` and had `start_date` aligned to `2026-12-01`), and zero automated monthly renewal or billing.
2. **Phase 5–7 Canonical Engines (`contracts`, `entitlement_accounts`, `invoices`, `staff_weekly_off_schedules`):** Rich domain rules exist in **pure in-memory** JS services (`services/dccContractService.js`, `services/dccRecurrenceService.js`, `services/contractService.js`, `services/entitlementService.js`, `services/gstInvoiceService.js`) and pass in-memory tests (`test_phase4`, `test_phase5`, `test_phase6`). However, when PostgreSQL is configured (`usePg === true`), `/api/v1/*` routes bypass those in-memory engines and call `contractsPgRepo.js`, `catalogueEntitlementsPgRepo.js`, and `financeGstPgRepo.js` — which lack automatic renewal, DCC 26-clean entitlement issuance/consumption/lapse, invoice-booking reconciliation, and monthly staff roster authoring.

### Key Critical Blockers (P0)

| ID | Summary | Source Anchor | Priority |
|---|---|---|---|
| **F-01** | **Zero Automated Monthly Renewal Engine in PG/Scheduler:** No scheduler, service, or repo renews DCC contracts/bookings on anniversary dates or generates advance invoices. Legacy `dccService.renewSubscription` uses naive `Date.setMonth()`, mutates `subscriptions` in-place, and skips invoices/entitlements. | `server.js:11939-12015`, `services/dccService.js:291-369`, `db/repositories/contractsPgRepo.js:448-548` | **P0** |
| **F-02** | **Broken `contractsPgRepo.renewContract` Semantics:** Sets `newStart = startDate \|\| parent.end_date` (1-day overlap) and `newEnd = endDate \|\| newStart` (1-day duration); copies `parent.commercial_snapshot` instead of re-pricing from current published `package_versions` + B3 manual discount policy; creates `'active'` row without issuing `purchase_snapshots`, `entitlement_accounts`, or `invoices`; never expires parent entitlements; never checks `stopped` status. | `db/repositories/contractsPgRepo.js:448-548`, `services/pricingService.js:409-413` | **P0** |
| **F-03** | **DCC Excluded from Canonical Entitlements & 26-Clean Quota / Lapse:** `dccDailyJobsRepo.punchDccJob` and `server.js` `recordDailyCleanWithPhoto` never deduct `entitlement_accounts`/`entitlement_ledger` or enforce 26 cleans/cycle. `catalogueEntitlementsPgRepo.applyEntitlementEvent` sets `status = 'exhausted'` (not `'expired'`) on `'expire'` events (`line 358`), ignores `valid_to`, and has no cycle-end expiry sweep. | `db/repositories/catalogueEntitlementsPgRepo.js:273-360,721`, `db/repositories/dccDailyJobsRepo.js:512-600`, `db/repositories/bookingConsumablesRepo.js:94` | **P0** |
| **F-04** | **Finance Split-Brain (`payments` <-> `invoices` <-> `bookings`) & `payment_allocations.booking_id NOT NULL`:** Live Admin UI (`FinancePage.jsx`) records/allocates payments via `paymentService.js` strictly against `bookings.due_amount`, completely disconnected from Phase 6 `invoices` / `financial_ledger_entries`. Meanwhile `payment_allocations.booking_id` is `NOT NULL` in `000_baseline.sql`, causing `/api/v1/finance/payments/:id/allocate` to skip `payment_allocations` inserts for invoice-only/contract-only payments (`financeRouter.js:695`). | `migrations/000_baseline.sql:1125-1139,3679`, `services/paymentService.js`, `routes/v1/financeRouter.js:692-702` | **P0** |
| **F-05** | **`billContractPg` Transaction & Status Bugs:** `financeGstPgRepo.billContractPg` opens `FOR UPDATE` on `contracts` inside a transaction and then calls `issueInvoice()` on a *separate* transaction (`line 623`), risking partial commit/self-deadlock. `invoices_status_check` lacks `'partially_paid'`/`'paid'`/`'overdue'` (or explicit derivation contract), and `FinancePage.jsx:134` defaults `docType` to invalid `'non_tax_receipt'`. | `db/repositories/financeGstPgRepo.js:587-661`, `migrations/000_baseline.sql:2597,2601`, `admin-react/src/modules/FinancePage.jsx:134` | **P0** |
| **F-06** | **Stop-Renewal & Cancellation Split-Brain:** `bookings_status_check` allows only `['active','expired','cancelled']`; `contracts_status_check` allows `['draft','quoted','pending_confirmation','active','suspended','on_hold','expired','renewal_pending','renewed','cancelled','terminated']` (no `'stopped'` state or `stop_reason`/`effective_stop_date` metadata). Admin `stopCustomerDccSubscription` only updates legacy `subscriptions`, while `contractsPgRepo` cancellation fails to expire/cancel `entitlement_accounts` or deallocate `route_stops`. | `migrations/000_baseline.sql:2514,2530`, `server.js:10438-10479`, `services/bookingService.js:1299-1495`, `db/repositories/contractsPgRepo.js:362-412` | **P0** |
| **F-07** | **Workforce Weekly Off Not Roster-Managed & Ignored by DCC Job Gen:** `staff_weekly_off_schedules` exists (`056`) and is read by B4 payroll (`workforcePayrollPgRepo.js:836`) and `resolveShiftForStaff`, but there is **zero API/UI** to author/edit monthly staff rosters, no company default weekly-off policy table, and `dccDailyJobsRepo.generateForDate` ignores weekly offs (`staff_weekly_off_schedules`, `staff.weekly_off`) and `operational_closures` completely. | `db/repositories/workforcePgRepo.js:754-780`, `db/repositories/workforcePayrollPgRepo.js:836`, `db/repositories/dccDailyJobsRepo.js:44-180`, `routes/v1/workforceRouter.js` | **P0** |

---

## 2. Verified Current Architecture

**[Verified Fact]** The system is a Node.js (`>=18.0.0`, custom `http` router in `server.js` + `/api/v1/*` router in `routes/v1/router.js`) and PostgreSQL (`pg ^8.23.1`) backend serving two React 19 + Vite 6 SPAs (`admin-react/` mounted at `/admin`, `staff-react/` mounted at `/staff`).

### Dual-Path Runtime Reality

1. **Legacy RPC Path (`POST /api` in `server.js`):** Handles almost all live Admin (`BookingsPage.jsx`, `FinancePage.jsx`, `OperationsPage.jsx`, `RoutesPage.jsx`, `CustomerProfileDrawer.jsx`) and Staff (`TodayPage.jsx`, `JobsPage.jsx` via `postStaffAction`) DCC workflows:
   - Booking creation (`createBooking` -> `repos.bookings.createBooking`)
   - Route & stop assignment (`assignStop` / `addStopToRoute` / `assignDailyCleanCustomer`)
   - Daily job generation (`05:00 IST` cron `scheduleDCCGeneration` -> `repos.bookings.expireEndedBookings` -> `bookingService.reconcileInactiveDccOperationalState` -> `repos.dccDailyJobs.generateForDate`)
   - Field punch (`recordDailyCleanWithPhoto` -> `repos.dccDailyJobs.punchDccJob`)
   - End-of-day miss sweep (`23:55 IST` cron `scheduleDCCMissed` -> `repos.dccDailyJobs.sweepMissedForDate`)
   - Payment collection (`recordPayment` / `verifyStaffPayment` / `allocatePayment` -> `services/paymentService.js` -> `db/repositories/paymentsRepo.js`)
2. **Modular REST Path (`/api/v1/*` in `routes/v1/router.js`):**
   - `/api/v1/catalogue` (B2/B3 versioned services/packages/addons, solar slabs, `/pricing/quote`)
   - `/api/v1/contracts` (Phase 5 PG adapter `contractsPgRepo` when DB configured; in-memory `contractService`/`dccContractService` otherwise)
   - `/api/v1/finance` (Phase 6 PG adapter `financeGstPgRepo` + legacy `payments` table reads/writes)
   - `/api/v1/workforce` & `/api/v1/payroll` (Phase 7 + B4 PG adapters `workforcePgRepo` & `workforcePayrollPgRepo`)
   - `/api/v1/bookings` (Slot reservation, operating calendar, `booking_consumables` SEE visit scheduling for non-DCC)
   - `/api/v1/command-centre` (`commandCentreService.js` directly querying PG tables; gracefully degrades widgets to `unavailable` if canonical rows absent).

**[Verified Fact]** `public/admin-v2/` legacy vanilla scripts (`v2-bookings.js`, `app.js`) are no longer the active `/admin` target (Vite React Admin `admin-react/` is canonical per `test_phase8_react_admin.js`), though some stale QA scripts (`tests/test_dcc_route_booking_sync_qa.js`) still assert against `public/admin-v2/js/v2-bookings.js`.

---

## 3. Source-of-Truth and Git Verification

All claims below are **[Verified Fact]** directly from repository state and tool output (without assuming Git branch identity implies Neon DB branch identity).

### 3.1 Living PRD & Architecture Documents
- **Authoritative Living PRD / SOT:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` (Version 1.2, dated 15 Dec 2026; 2,444 lines; Sections 0–22 + Appendices A–C).
- **Missing `docs/product/` Directory:** `docs/product/` does not exist, and no standalone `*PRD*` file exists in `docs/` (`CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` serves as the consolidated SOT).
- **Phase 5–7 Specs Reviewed:** `docs/architecture/CWP_PHASE_5_DCC_SPECIFICATION.md`, `docs/architecture/CWP_PHASE_5_RENEWAL_AND_AMENDMENT_SPECIFICATION.md`, `docs/audits/CWP_AUTH_PROD_READ_SCHEMA_DRIFT_REPORT.md`, plus `test-artifacts/dcc_dec_backfill_prod_postcheck.json` and `test-artifacts/dcc_dec_backfill_v3_reconciliation.json`.

### 3.2 Production Git Baseline vs Current Development Branch & Uncommitted State

| Dimension | Verified State | Evidence / Notes |
|---|---|---|
| **Local Git Branch** | `main` tracking `origin/main` | `git status -sb` -> `## main...origin/main` |
| **Current `HEAD` Commit** | `9ff46eb99c05c2c6f3ec7616c80b7451d5a72c9b` (`9ff46eb`) | `feat(dcc-backfill-ui): V3 Production backfill script, reconciliation artifacts & month-to-date UI views` (Mon Dec 21 11:58:17 2026 +0530) |
| **Git Tags** | None (`git tag -l` empty) | No release tags mark Prod vs Dev commits in Git |
| **Remote Branches** | `origin/main`, `origin/handoff/office-laptop-dec-2026`, `origin/feature/compact-admin-form-phone-formatting`, `origin/feature/p2-5-staff-wise-daily-clean-sequence`, `origin/fix/p2-1-auth-compatibility-security`, `origin/fix/p2-4-phone-validation-csv-fetch-reliability` | Confirmed via `git branch -a` |
| **Local Uncommitted Changes** | `?? "cwp customer data app/"` (untracked nested snapshot directory) and `?? pnpm-lock.yaml` | Pre-existing untracked files preserved untouched |

### 3.3 B1–B4 & Backfill Merge History (Verified in `git log`)
- **B1 + B2:** Commit `adabf02` — `feat(b1-b2): PG write-path closure, baseline schema, solar price book & admin UI` (adds `000_baseline.sql`, `067_catalogue_solar_price_book.sql`, `068_catalogue_version_unique.sql`, `lib/featureFlags.js`, `lib/startupSafety.js`, `db/repositories/bookingCalendarPgRepo.js`, `services/catalogueService.js`, `admin-react/src/modules/SolarPriceBookPanel.jsx`).
- **B3:** Commits `9a875fe` + `d5ce19d` merged via `e81b252` (`merge: feat/b3-catalogue-versioning (migration 069) into release-2`). Adds `migrations/069_b3_catalogue_versioning_and_archive.sql` and B3 tests.
- **B4:** Commits `aae85d0` + `99b5fa1` merged via `d694b9a` (`merge: feat/b4-payroll (migration 070) into release-2`). Adds `migrations/070_b4_payroll_advances_and_hours_policy.sql`, `services/attendanceDayClassifier.js`, `admin-react/src/modules/PayrollAdvancesPanel.jsx`.
- **DCC Dec 2026 Backfill:** Commit `9ff46eb` (`scripts/dcc_dec_backfill.js` + `test-artifacts/dcc_dec_backfill_*.json`), explicitly targeting production endpoint `ep-round-glitter-bias6ik4` / rehearsal `ep-weathered-frost-bi6gwflo` under batch ID `dcc_dec_prod_2026_12_21`.

### 3.4 Existing Database Migration & Environment State (Verified Without Connecting to Stale `.env`)
- **Local `migrations/` Sequence:** Contains `000_baseline.sql` (consolidating `001`–`066` snapshot, `4,503` lines) + `063_entitlement_service_visit_scheduling.sql` + `067` + `068` + `069` + `070` (plus hardened `migrations/migrate.js` with advisory lock `(742190, 1001)` and duplicate numeric prefix guard).
  - **Gap Warning (`Gap F-08`, P1):** `migrations/` contains **both** `000_baseline.sql` and `063_entitlement_service_visit_scheduling.sql` plus `067`–`070`. `000_baseline.sql` already includes `entitlement_visit_events` (`line 2561`), so `migrate.js` relies on `IF NOT EXISTS` idempotency if `063` wasn't recorded in `meta.schema_migrations` — verified by reading `063` vs `000_baseline.sql`.
- **`.env` Database Identity Drift (`Gap F-09`, P0 Ops/Env):** Parsing `.env` keys showed:
  - `DATABASE_URL` host: `ep-wild-wave-b3b9l7xf-pooler.c-4.ap-southeast-1.aws.neon.tech`, database `cwp_customer_db`
  - `DATABASE_URL_UNPOOLED` host: `ep-wild-wave-b3b9l7xf.c-4.ap-southeast-1.aws.neon.tech`, database `cwp_customer_db`
  - `DB_DEV_DATABASE_URL`, `DB_DEV_DATABASE_URL_UNPOOLED`, and `TEST_DATABASE_URL` (required by `AGENTS.md` and `lib/testDbGuard.js`) are **absent** from `.env`.
  - Per `AGENTS.md` and `lib/testDbGuard.js`, `ep-wild-wave` is a stale/wrong database branch (`DB-C` / `cwp_customer_db`), whereas DB-DEV must be `ep-mute-breeze-bi93y919` / `neondb` (or `ep-royal-moon-bipdfo5t` in legacy guard unit fixtures). **Live schema queries against `.env` were therefore blocked and NOT executed.** All DB schema observations in this report are verified directly from `migrations/000_baseline.sql` and `migrations/052`–`070` plus `test-artifacts/dcc_dec_backfill_prod_postcheck.json` and `docs/audits/CWP_AUTH_PROD_READ_SCHEMA_DRIFT_REPORT.md`.

### 3.5 Code vs Schema Differences (Verified)
1. **`public.subscriptions` & `public.subscription_vehicles`:** Present in `000_baseline.sql:2130-2149` and actively queried in `server.js`, `adminService.js`, `dccService.js`, `bookingService.js`, `dccDailyJobsRepo.js`, `routesRepo.js`, and `staffPortalService.js`, yet `repos.subscriptions` is omitted from `db/repositories/index.js` (`lines 1-41`). Calling `dccService` or `adminService.assignDailyCleanCustomer` where `repos.subscriptions` is accessed fails (`TypeError: Cannot read properties of undefined`).
2. **`bookings_status_check` vs `bookingService.js`:** `000_baseline.sql:2514` restricts `bookings.status` to `['active', 'expired', 'cancelled']`. `bookingService.js:1292,1341` checks for `'paused'`, which Postgres rejects with a CHECK constraint violation.
3. **`contracts_status_check` vs Business Rule "Renewal Stopped":** `000_baseline.sql:2530` allows 11 statuses (`draft`, `quoted`, `pending_confirmation`, `active`, `suspended`, `on_hold`, `expired`, `renewal_pending`, `renewed`, `cancelled`, `terminated`). There is no `'stopped'` or `auto_renew` boolean column on `contracts` or `bookings`.
4. **`payment_allocations.booking_id NOT NULL` vs Contract/Invoice Billing:** `000_baseline.sql:1128,3679` defines `payment_allocations.booking_id` as `NOT NULL` while `055` added nullable `invoice_id` and `contract_id`. Consequently, pure invoice/contract allocations without a `booking_id` violate schema constraints (`routes/v1/financeRouter.js:692-702` silently skips inserting `payment_allocations` in that case).
5. **Dormant Tables in Live Operations vs Active Ops Tables:** `contracts`, `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger`, `invoices`, `invoice_lines`, `financial_ledger_entries`, and `staff_weekly_off_schedules` exist in `000_baseline.sql`, but live DCC runs on `bookings` + `dcc_daily_jobs` + `payments` (`booking_consumables.total_qty = 0` for DCC).

---

## 4. B1–B4 Integration Assessment

| Phase | What Was Delivered | Integration Status with DCC B5 Scope | Gaps for B5 |
|---|---|---|---|
| **B1** (`adabf02`) | PG closure for `/api/v1/bookings/:id/{assign,start,complete}`, `FOR UPDATE` serialization, `CWP_V1_PG_GUARD` (`warn` in prod, `off` otherwise), `bookings` SQL scoping (`routes/v1/bookingsRouter.js`). | Works for non-DCC `service_jobs` + `work_occurrences`. | **Gap:** DCC daily execution goes through `POST /api` (`recordDailyCleanWithPhoto` -> `dcc_daily_jobs`), NOT `/api/v1/bookings` or `work_occurrences`. `/api/v1/bookings` `POST` passes `null` `cityId` when non-superadmin omits `cityId` (`bookingsRouter.js:619-621`). |
| **B2** (`adabf02`, `067`, `068`) | Versioned `solar_plan_slabs`, `tax_display_mode` column (`inclusive`/`exclusive`), `CWP_PRICE_BOOK_ENFORCED` & `CWP_GST_IN_QUOTES` feature flags (`lib/featureFlags.js`), B2a add-on cap (`services/catalogueService.js` excludes DCC daily cleans from wash count for add-on capping), `bookings` price-change audit guard in `server.js` (`updateBooking`). | Good foundation for price-book-driven quotes & add-on caps. | **Gap:** `CWP_PRICE_BOOK_ENFORCED` and `CWP_GST_IN_QUOTES` default to **OFF** (`false`). Legacy `server.js:9380-9418` (`createBooking`) still reads mutable `packages.price_5_seater`/`price_5_plus_seater` and `baseAmount` directly without creating `purchase_snapshots` or GST breakdown unless `pricingService.calculateQuote` is wired. |
| **B3** (`e81b252`, `069`) | `archived_at` soft-archive on `services`/`packages`/`addons`, normalization of `tax_display_mode = 'exclusive'`, `v1` backfill of `service_versions`/`package_versions`/`addon_versions`, partial unique indexes `uq_*_ver_one_published`, `pricingService.calculateQuote` `ratePolicy: 'renewal_uses_current_published_with_manual_discount'` (`services/pricingService.js:413`) with superadmin-only `manualDiscount` + mandatory audit `reason` (`lines 371-391`). | Directly aligns with Approved Business Rule **7.4**! | **Gap:** `contractsPgRepo.renewContract` completely **ignores** B3 `package_versions` & `pricingService.calculateQuote` (`contractsPgRepo.js:478-515`) and copies stale `parent.commercial_snapshot`. Furthermore, `packages.archived_at` is checked on new catalogue selection, but renewal logic must explicitly specify what happens if a subscribed package version is `retired` vs parent entity `archived_at IS NOT NULL`. |
| **B4** (`d694b9a`, `070`) | `staff.shift_start_time`/`shift_end_time`, `payroll_runs.attendance_policy_json`, `staff_advances` + `staff_advance_recoveries`, `staff_attendance_day_overrides`, `services/attendanceDayClassifier.js` (`classifyAttendanceDay`: `adminOverride` > `isWeeklyOff` > `approvedLeave` > shift check), fixed 30-day proration. `workforcePayrollPgRepo.calculatePayrollRunPg` reads `staff_weekly_off_schedules` (falling back to `staff.weekly_off`). | Authoritative consumer for Attendance + Payroll exists! | **Gap:** No API/UI exists to populate/edit monthly rows in `staff_weekly_off_schedules`; `dccDailyJobsRepo.generateForDate` does **not** consume `staff_weekly_off_schedules` or `attendanceDayClassifier`; B4 fixed 30-day divisor vs DCC 26-entitlement cycle needs clean boundary separation (workforce salary paid on 30-day basis with planned weekly offs; customer DCC contract grants 26 entitlements per monthly anniversary cycle). |

---

## 5. DCC Lifecycle and State-Machine Analysis

### 5.1 Separating Orthogonal Dimensions (Design Analysis)

A critical architectural defect in the current codebase is conflating **service continuity**, **renewal progression**, **invoice collection**, and **entitlement quota** into a single status string. Under B5 approved business rules (**7.1, 7.2, 7.3** — notably *"unpaid invoices do not automatically stop service"*), these **must** be modelled as four coupled but independent state dimensions:

1. **Persisted Contract / Subscription Lifecycle Status** (`contracts.status` + renewal flag `renewal_mode`):
   - Persisted: `draft`, `quoted`, `pending_confirmation`, `active`, `suspended`, `on_hold`, `renewal_pending`, `renewed`, `expired`, `cancelled`, `terminated`.
   - **Stopped Renewal Decision** (`auto_renew = false` / `renewal_stopped_at`, `renewal_stopped_by`, `renewal_stop_reason`, `renewal_stop_source` `'customer' | 'admin'`, `effective_stop_date` = current cycle `end_date` for end-of-cycle stop vs immediate cancellation): Should **NOT** prematurely terminate service during the paid/active current cycle when the user asks *"do not renew next month"*, whereas an immediate stop/cancel terminates immediately. Thus:
     - **Derived/Flagged Sub-state on Active Contract:** `active` + `auto_renew = FALSE` represents **"Renewal Stopped (Serving Current Cycle Until `end_date`)"**, transitioning to `expired` at cycle end (never generating the next cycle).
     - **Persisted Status vs Derived Labels:**
       - `Active`: Persisted (`contracts.status = 'active'`)
       - `Renewal due`: **Derived** (`status = 'active' AND auto_renew = TRUE AND today_ist >= end_date - lead_days AND next_cycle_contract_id IS NULL`)
       - `Renewal generated` / `Renewal pending`: Persisted (`contracts.renewal_runs.status` or `contracts.status = 'renewal_pending'` / new child contract created with `parent_contract_id`)
       - `Renewed`: Persisted terminal on parent cycle (`contracts.status = 'renewed'`, `renewed_to_contract_id` set)
       - `Renewal stopped`: **Persisted policy fields** (`auto_renew = FALSE`, `renewal_stopped_*`) on the active contract + audit event in `contract_events` (or `renewal_stopped` status if post-expiry)
       - `Expired/lapsed`: Persisted (`contracts.status = 'expired'` once `today_ist > end_date` and not renewed; entitlement account separately transitions to `'expired'`)
       - `Cancelled`: Persisted (`contracts.status = 'cancelled'` / `'terminated'`, immediate stop)
       - `Invoice generated`, `Unpaid`, `Partially paid`: **Financial Dimension** (`invoices` persisted `status IN ('draft','issued','cancelled')` + **derived** financial state `unpaid | partially_paid | paid | overdue | written_off | credited` computed from `allocated_amount`, `credited_amount`, `written_off_amount`, `outstanding_balance`, `due_date`).

2. **Entitlement Cycle Account Status** (`entitlement_accounts.status`):
   - Persisted: `active`, `exhausted` (`remaining_qty = 0` & consumed), `expired` (cycle `valid_to < today_ist`, unused balance moved to `expired_qty`), `cancelled` (contract cancelled mid-cycle), `suspended` (temporary hold).
   - **Rule 7.2 Enforcement:** Every monthly DCC cycle gets its own `entitlement_accounts` row (`purchased_qty = 26`, `valid_from = cycle_start`, `valid_to = cycle_end`). Zero carry-forward across cycles.

3. **Financial Document & Payment Status** (`invoices` + `payments` + `payment_allocations`):
   - Persisted `invoices.status`: `'draft' | 'issued' | 'cancelled'`.
   - **Derived** Settlement State: `'unpaid'` (`allocated = 0 && outstanding > 0`), `'partially_paid'` (`allocated > 0 && outstanding > 0`), `'paid'` (`outstanding = 0 && allocated > 0`), `'overdue'` (`outstanding > 0 && today_ist > due_date`).
   - **Critical Invariant (Rule 7.3):** `invoice.settlement_state IN ('unpaid', 'partially_paid', 'overdue')` **NEVER** triggers `contract.status -> 'suspended' | 'cancelled'` and **NEVER** blocks `dccDailyJobsRepo.generateForDate` or `punchDccJob`.

4. **Audit Events** (`contract_events`, `entitlement_ledger`, `financial_ledger_entries`, `audit_logs`):
   - Append-only immutable facts for every state transition, quote generation, manual discount, invoice issuance, payment verification/allocation, stop request, override, and cycle lapse.

### 5.2 Proposed State Transition Table (Target B5 Lifecycle)

| Current State (Contract / Ent / Fin) | Trigger / Event | Preconditions & Guards | Resulting State | DB Transaction Boundary | Audit Event | Failure / Retry Behaviour |
|---|---|---|---|---|---|---|
| Contract: `draft`/`quoted`/`pending_confirmation` | `activateContract(contractId, actor, idempotencyKey)` | Active vehicle & location belong to customer; no other `active` DCC contract/booking on `vehicle_id`; published `package_version_id`; server pricing via `pricingService` | Contract `-> active`; `purchase_snapshots` + `entitlement_accounts(26, valid_from..valid_to)` `-> active`; `invoices(advance)` `-> issued` (unpaid if not pre-paid); `route_stops` synced if staff given | Single serializable/RC TX: `SELECT ... FOR UPDATE` on `vehicles`/`contracts`; partial unique index `(vehicle_id) WHERE contract_type='dcc' AND status='active'` | `contract_events('activated')`, `entitlement_ledger('purchase', +26)`, `financial_ledger_entries('contract_charge')`, `audit_logs` | `idempotency_keys` stores response; DB constraint/TX rollback ensures zero partial snapshots/invoices/stops on failure |
| Contract: `active` (`auto_renew=true`), `today_ist >= end_date - advanceDays` | `Scheduler: generateDueRenewals(asOfDate)` or Manual `renewContract` | Parent `auto_renew = true`; `renewed_to_contract_id IS NULL`; no active/stopped conflicting renewal cycle; lock key `(parent_contract_id, cycle_number)` | Child cycle contract created (`start_date = addDaysIst(parent.end_date, 1)`, `end_date = computeAnniversaryCycleEnd(newStart)`, `version_number = parent.version_number + 1`). If pre-anniversary advance billing: Child `status='renewal_pending'` (or `scheduled_renewal`), `invoices(advance, due_date = newStart)` `-> issued`. At `today_ist >= newStart`: Parent `-> renewed` (unused `entitlement_accounts` expired via `expire`), Child `-> active` & new `entitlement_accounts(26)` `-> active`. | Single TX per contract (`pg_try_advisory_xact_lock` + `SELECT parent FOR UPDATE` + `UNIQUE(parent_contract_id)` / `UNIQUE(vehicle_id, cycle_start_date)`) | `contract_events('renewal_generated')`, `contract_events('renewed')`, `entitlement_ledger('expire')`, `entitlement_ledger('purchase', +26)`, `financial_ledger_entries('contract_charge')` | Idempotent `renewal_runs` + unique cycle key (`cycle_anchor_seq`). Retries on transient DB error do not double-issue invoices or contracts. Failed quote (e.g., retired package without successor) marks `renewal_runs.status='failed'` & raises Admin alert without mutating parent. |
| Contract: `active`, `auto_renew=true` | `stopRenewal({ contractId, source:'customer'|'admin', reason, effectiveMode:'end_of_cycle'|'immediate', actor })` | Mandatory non-empty `reason`; RBAC + org scope (`ops.contracts.manage` / customer self-scope); locks `contract` `FOR UPDATE` | **If `end_of_cycle`:** Contract stays `active` with `auto_renew=false`, `renewal_stopped_*` metadata set; any un-activated future `renewal_pending` child cancelled + draft/unpaid future-cycle advance invoice voided/credited per finance policy; current cycle runs until `end_date`. **If `immediate`:** Contract `-> cancelled`; active `entitlement_accounts` `-> cancelled`; `route_stops` & future `auto_generated` `dcc_daily_jobs` deallocated. | Single TX locking `contracts`, `entitlement_accounts`, `bookings`, `route_stops` in canonical order (`contracts -> bookings -> entitlement_accounts -> route_stops`) | `contract_events('renewal_stopped' | 'cancelled')`, `entitlement_ledger('cancel')`, `audit_logs` | If stop races with renewal job: `FOR UPDATE` on parent contract serializes both; renewal re-checks `auto_renew` inside TX after lock, aborting cleanly if `false` |
| Contract: `active` (`auto_renew=false`), `today_ist > end_date` | `Scheduler: expireElapsedCycles(todayIst)` | `status = 'active'` AND `end_date < today_ist` AND (`auto_renew = false` OR renewal blocked/failed) | Contract `-> expired`; remaining `entitlement_accounts.remaining_qty` moved to `expired_qty`, `remaining_qty = 0`, `status -> 'expired'`; `route_stops` deactivated & future `auto_generated` `dcc_daily_jobs` purged | Single TX per contract (`FOR UPDATE` on `contracts`, `entitlement_accounts`) | `contract_events('expired')`, `entitlement_ledger('expire', -remaining_qty)` | Idempotent (`WHERE status = 'active' AND remaining_qty >= 0`); re-run is a no-op |
| Entitlement: `active` (`remaining_qty > 0`, `today_ist IN valid_from..valid_to`) | `punchDccJob` (`status='completed'`) or Admin override `-> completed` | `dcc_daily_jobs` row locked `FOR UPDATE`; job `status` was NOT already `'completed'`; active cycle `entitlement_account` exists with `remaining_qty >= 1` and `today_ist <= valid_to` | `dcc_daily_jobs.status -> 'completed'`; `entitlement_accounts.consumed_qty += 1, remaining_qty -= 1` (if `0`, `status -> 'exhausted'`); `entitlement_ledger('consume', -1, execution_reference=job.id)` | Single TX wrapping `dcc_daily_jobs` update + `applyEntitlementEvent` (`FOR UPDATE` on `entitlement_accounts`) | `entitlement_ledger('consume')` | Re-punching same `clientMutationId` or photo retake (`existing.status === 'completed'`) skips consumption (`idempotent: true`) — never double-deducts! |
| Entitlement: `active` or `exhausted`; DCC Job: `completed` | Admin override `completed -> missed \| car_not_available \| customer_skipped` OR job deleted | Mandatory non-empty `reason`; RBAC + org scope; finds prior `entitlement_ledger` `'consume'` row for `job.id` | `dcc_daily_jobs.status -> new_status`; if cycle still open (`today_ist <= valid_to`), `entitlement_ledger('reverse', +1)` restores `consumed_qty -= 1, remaining_qty += 1`; if cycle already expired, requires explicit admin adjustment policy (does NOT silently resurrect expired cycles) | Single TX locking `dcc_daily_jobs` + `entitlement_accounts` `FOR UPDATE` | `entitlement_ledger('reverse')`, `audit_logs` | Rejects if `account.status === 'expired'` unless explicit override with audit reason |
| Invoice: `issued` (`outstanding_balance > 0`) | `recordAndAllocatePayment` + `verifyPayment('confirm')` | Receiving account belongs to same `business_unit_id`; `payment_status = 'confirmed'` (verified); sum of active allocations `<= payment.amount` & `<= invoice.outstanding_balance` | `payment_allocations` inserted (`invoice_id`, `contract_id`, optional `booking_id`); `invoices.allocated_amount += amt`, `outstanding_balance -= amt`; derived status becomes `partially_paid` or `paid` | Single TX locking `payments` and `invoices` `FOR UPDATE` | `financial_ledger_entries('manual_payment')`, `financial_ledger_entries('payment_allocation')` | `chk_invoice_receivable_invariant` prevents negative balance; concurrent allocations serialize via `FOR UPDATE` on `invoices` |

### 5.3 Invalid / Conflicting Transitions Currently Missing Guards
- `contractsPgRepo.transitionContractStatus` allows transitions in PG, **but** `renewContract` does **not** check `ALLOWED_CONTRACT_TRANSITIONS` or `renewal_stopped`, allowing renewal of `'suspended'`/`'cancelled'`/`'terminated'` contracts (`db/repositories/contractsPgRepo.js:448-482`)!
- `cancelled` / `terminated` / `expired` -> `active` (reactivation) must be strictly forbidden on a terminated/expired contract (must create a new contract or renewal).
- `entitlement_accounts` status `'expired'` or `'cancelled'` -> `'active'` via `consume` / `reserve` is currently **not blocked** in SQL/repository code unless explicitly checked; only `CHK (remaining_qty >= 0)` stops negative balances (`db/repositories/catalogueEntitlementsPgRepo.js:343-360` checks `balanceAfter < 0` on remaining_qty, NOT `status === 'expired'` or `valid_to < today`!).

---

## 6. Database Schema and Relationship Map

All table/column/constraint details below are **[Verified Fact]** directly from `migrations/000_baseline.sql` and migrations `067`–`070`.

### 6.1 Core DCC & Supporting Tables Inventory

| Domain | Table Name | PK | Relevant Columns | Foreign Keys | Unique Constraints / Indexes | Audit & Org Scope Columns | Ownership & Gaps |
|---|---|---|---|---|---|---|---|
| **Customers** | `public.customers` | `id` (uuid) | `customer_code`, `name`, `phone`, `customer_status`, `is_active`, `deleted_at`, `business_unit_id`, `city_id`, `zone_id` | FKs to `business_units`, `cities`, `zones` | `customers_phone_key` (or unique partial), `idx_customers_*`; `chk_customer_active_deleted` | `created_at`, `updated_at`; `business_unit_id`, `city_id`, `zone_id` | Owned by CRM. Backfill drift: historical prod rows often lacked `business_unit_id` (`CWP_AUTH_PROD_READ_SCHEMA_DRIFT_REPORT.md:99`). |
| **Vehicles** | `public.vehicles` | `id` (uuid) | `customer_id`, `location_id`, `registration_no`, `seater_type` (`5_seater` \| `5_plus_seater`), `is_active`, `deleted_at` | `customer_id -> customers(id)`, `location_id -> service_locations(id)` | `idx_vehicles_customer` | `created_at`, `updated_at`; inherits city/BU via `customer_id` / `location_id` | Owned by Customer/Asset. `seater_type` drives DCC pricing. |
| **Service Locations** | `public.service_locations` | `id` (uuid) | `customer_id`, `label`, `address_text`, `is_primary`, `city_id`, `zone_id`, `lat`, `lng`, `geofence_radius_m` | `customer_id -> customers(id)`, `city_id -> cities(id)`, `zone_id -> zones(id)` | `idx_service_locations_*` | `created_at`, `updated_at`; `city_id`, `zone_id` | Owned by CRM. Supports multi-location per customer (`routes` / `bookings` link `location_id`). |
| **Catalogue & Versions** | `public.services`, `public.packages`, `public.addons`, `public.service_versions`, `public.package_versions`, `public.addon_versions` | `id` (uuid) | `category`, `service_model`, `price_5_seater`, `price_5_plus_seater`, `validity_days`, `tax_display_mode` (`inclusive`\|`exclusive`), `archived_at` (069), `version_number`, `status` (`draft`\|`published`\|`retired`), `pricing_json`, `items_json`, `config_json` | `service_id -> services`, `package_id -> packages`, `addon_id -> addons` | `uq_package_version_num`, `uq_service_version_num` (068), `uq_pkg_ver_one_published` / `uq_svc_ver_one_published` / `uq_addon_ver_one_published` (069) | `created_by`, `published_by`, `published_at`, `archived_at`; `all_cities`, `city_ids`, `zone_ids` | **Gap:** DCC packages carry `validity_days=30` rather than explicit `billing_cycle='monthly_anniversary'` and `entitlement_count=26` metadata columns on `package_versions`. |
| **Pricing Snapshots** | `public.purchase_snapshots` | `id` (uuid) | `customer_id`, `booking_id`, `contract_id`, `sale_reference`, `catalogue_version_id`, `package_id`, `pricing_snapshot` (jsonb), `subtotal`, `discount_amount`, `tax_amount`, `total_amount` | FKs to `customers`, `bookings`, `packages`, `contracts` | `idx_purchase_snapshots_*` | `created_at`, `created_by` | **Gap:** Created only by `contractsPgRepo.activateContract` and `catalogueEntitlementsPgRepo.issueBookingEntitlements` (non-DCC only); **zero** rows created on legacy `createBooking` or `renewContract`! |
| **Bookings (Legacy/Live Ops)** | `public.bookings` (`000_baseline.sql:290-323`) | `id` (uuid) | `customer_id`, `asset_type`, `vehicle_id`, `solar_id`, `location_id`, `service_id`, `package_id`, `frequency`, `assigned_dcc_staff_id`, `status` (`active`\|`expired`\|`cancelled`), `start_date`, `end_date`, `total_amount`, `paid_amount`, `due_amount`, `payment_status`, `total_count`, `remaining_count`, `contract_id`, `purchase_snapshot_id`, `idempotency_key`, `business_unit_id`, `city_id`, `zone_id` | `customer_id`, `vehicle_id`, `location_id`, `package_id`, `service_id`, `contract_id -> contracts(id)` | `idx_bookings_customer`, `idx_bookings_vehicle`, `idx_bookings_status`, unique `idempotency_key` | `created_at`, `updated_at`, `notes`; `business_unit_id`, `city_id`, `zone_id` | **Critical Gap:** No DB-level unique active DCC booking index per `vehicle_id` (enforced only in JS via `findActiveDccByVehicleId`). No renewal chain columns (`parent_booking_id`, `cycle_number`, `auto_renew`, `stopped_*`). `bookings_status_check` omits `'paused'`. |
| **Contracts (Canonical)** | `public.contracts` (`000_baseline.sql:394-428`) | `id` (uuid) | `contract_number`, `contract_type` (`dcc`\|`solar_amc`), `status` (11 values, `2530`), `customer_id`, `asset_id`, `asset_type`, `business_unit_id`, `city_id`, `zone_id`, `service_id`, `package_id`, `catalogue_version_id`, `catalogue_version_number`, `commercial_snapshot` (jsonb), `start_date`, `end_date`, `first_booking_date`, `billing_frequency`, `service_frequency`, `validity_rules`, `renewal_policy`, `cancellation_policy`, `purchase_snapshot_id`, `parent_contract_id`, `renewed_to_contract_id`, `version_number` (`>=1`), `assigned_staff_id`, `idempotency_key` | `parent_contract_id -> contracts`, `renewed_to_contract_id -> contracts`, `customer_id`, `business_unit_id`, `city_id`, `zone_id`, `purchase_snapshot_id`, `assigned_staff_id` | `idx_contracts_asset`, `idx_contracts_customer_status`, `idx_contracts_end_date_status`, `idx_contracts_scope_status`, unique `contract_number`, `idempotency_key` | `created_by`, `activated_by`, `cancelled_by`, `cancelled_at`, `cancellation_reason`, `created_at`, `updated_at`; full BU/City/Zone | **Critical Gaps:** Lacks `auto_renew`, `renewal_stopped_at`, `renewal_stopped_by`, `renewal_stop_reason`, `renewal_stop_source`, `anniversary_day` (`1..31`), `cycle_number`, and `UNIQUE (parent_contract_id)` guard against concurrent double-renewal! No unique active DCC contract per `asset_id`. |
| **Contract Audit & Ops** | `public.contract_events`, `public.contract_staff_assignments`, `public.contract_amendments` | `id` (uuid) | `contract_id`, `event_type`, `from_status`, `to_status`, `payload`, `actor`, `reason`, `idempotency_key` | `contract_id -> contracts(id)` | `idx_contract_events_*` | Immutable append-only `created_at`, `actor` | Well-structured for contract auditability; currently unused by live `bookings` DCC flow. |
| **Entitlement Accounts** | `public.entitlement_accounts` (`000_baseline.sql:551-573`) | `id` (uuid) | `purchase_snapshot_id`, `customer_id`, `vehicle_id`, `location_id`, `service_id`, `addon_id`, `entitlement_kind` (`dcc_daily`, `wash_credit`, ...), `purchased_qty`, `reserved_qty`, `consumed_qty`, `expired_qty`, `adjusted_qty`, `refunded_qty`, `remaining_qty`, `valid_from`, `valid_to`, `status` (`active`\|`exhausted`\|`expired`\|`cancelled`\|`suspended`), `asset_id` | `purchase_snapshot_id -> purchase_snapshots(id)`, `customer_id`, `vehicle_id`, `location_id`, `service_id`, `addon_id` | `idx_entitlement_accounts_customer`, `idx_entitlement_accounts_snapshot`; `chk_entitlement_ledger_balance` (`remaining_qty = purchased + adjusted - reserved - consumed - expired - refunded`) | `created_at`, `updated_at`; **NO `contract_id`, NO `booking_id`, NO `business_unit_id`/`city_id`** directly on row! | **Critical Gap:** No direct `contract_id` FK (only indirect via `purchase_snapshot_id`). `entitlement_accounts` has zero link to `dcc_daily_jobs`, and `booking_consumables` is strictly bypassed for DCC (`total_qty = 0`). |
| **Entitlement Ledger** | `public.entitlement_ledger` (`000_baseline.sql:574-590`) | `id` (uuid) | `entitlement_account_id`, `entry_type` (`purchase`\|`reserve`\|`release`\|`consume`\|`expire`\|`adjust`\|`refund`\|`reverse`), `quantity`, `balance_after`, `reference_type`, `reference_id`, `sale_reference`, `execution_reference`, `idempotency_key`, `reason`, `actor`, `work_occurrence_id`, `event_type` | `entitlement_account_id -> entitlement_accounts(id)` | `idx_entitlement_ledger_account`, unique `idempotency_key` | Immutable `created_at`, `actor`, `reason` | **Gap:** Missing `UNIQUE (entitlement_account_id, execution_reference) WHERE entry_type = 'consume'` (or `dcc_daily_job_id`) to guarantee DB-level duplicate-consumption prevention. |
| **DCC Daily Jobs** | `public.dcc_daily_jobs` (`000_baseline.sql:490-515`) | `id` (uuid) | `job_date`, `booking_id`, `route_id`, `route_stop_id`, `vehicle_id`, `customer_id`, `location_id`, `assigned_staff_id`, `actual_staff_id`, `frequency` (`daily`\|`alternate`), `status` (`auto_generated`\|`completed`\|`car_not_available`\|`missed`), `photo_url`, `gps_*`, `client_mutation_id`, `notes`, `admin_notes`, `completed_at` | `booking_id`, `route_id`, `route_stop_id`, `vehicle_id`, `customer_id`, `location_id`, `assigned_staff_id`, `actual_staff_id` | `uq_dcc_daily_jobs_date_vehicle` (`job_date`, `vehicle_id`), `dcc_daily_jobs_client_mutation_id_key` | `created_at`, `updated_at` | **Critical Gaps:** Missing `contract_id`, `entitlement_account_id`, `entitlement_ledger_id` columns! `dcc_daily_jobs_status_check` (`line 2543`) rejects `'customer_skipped'` even though `dccDailyJobsRepo.updateStatusByAdmin` (`line 604`) allows `'customer_skipped'`! |
| **Routes & Stops** | `public.routes`, `public.route_stops`, `public.route_temp_assignments` | `id` (uuid) | `routes`: `name`, `area`, `staff_id`, `is_active`, `business_unit_id`, `city_id`, `zone_id`; `route_stops`: `route_id`, `vehicle_id`, `customer_id`, `location_id`, `booking_id`, `sequence_order`, `is_active`; `route_temp_assignments`: `route_id`, `original_staff_id`, `cover_staff_id`, `start_date`, `end_date`, `is_active` | `route_stops.booking_id -> bookings(id)`, `vehicle_id -> vehicles(id)` | `idx_route_stops_*` | `created_at`, `updated_at` | Owned by Operations. `route_stops` binds `booking_id` (not `contract_id`). |
| **Invoices & Billing** | `public.invoices` (`000_baseline.sql:812-851`), `public.invoice_lines` | `id` (uuid) | `invoice_number`, `financial_year`, `doc_type` (`tax_invoice`\|`advance_receipt`\|`credit_note`\|`debit_note`), `billing_trigger`, `status` (`draft`\|`issued`\|`cancelled`), `business_unit_id`, `city_id`, `customer_id`, `booking_id`, `contract_id`, `parent_invoice_id`, `total_amount`, `allocated_amount`, `credited_amount`, `written_off_amount`, `outstanding_balance`, `issue_date`, `due_date`, `immutable_snapshot`, `idempotency_key` | `business_unit_id`, `city_id`, `customer_id`, `booking_id`, `contract_id`, `parent_invoice_id` | `idx_invoices_bu_cust_status`, `idx_invoices_due_outstanding`, unique `invoice_number`, unique `idempotency_key`, `chk_invoice_receivable_invariant` | Immutable `issued_at`, `issued_by`, `created_at`; BU/City scoped | **Critical Gaps:** Missing `billing_cycle_start`, `billing_cycle_end`, `cycle_number` (no unique constraint preventing duplicate monthly invoice for `(contract_id, cycle_number)`!). |
| **Payments & Allocations** | `public.payments` (`1161-1179`), `public.payment_allocations` (`1125-1139`), `public.financial_ledger_entries`, `public.v_payments_effective` | `id` (uuid) | `payments`: `customer_id`, `business_unit_id`, `receiving_account_id`, `amount`, `payment_mode`, `payment_date`, `verification_status`, `collected_by_staff_id`, `idempotency_key`; `payment_allocations`: `payment_id`, **`booking_id` (`NOT NULL`)**, `invoice_id`, `contract_id`, `allocated_amount`, `status` (`active`\|`reversed`) | `payment_id -> payments`, `booking_id -> bookings`, `invoice_id -> invoices`, `contract_id -> contracts` | `idx_payment_allocations_booking`, `idx_payment_allocations_payment`, `payments_idempotency_key_key` | `payment_verification_events`, `payment_correction_events`, `financial_ledger_entries` (append-only) | **Critical Gap:** `payment_allocations.booking_id` is `NOT NULL` (`3679`), blocking pure invoice/contract allocations! `paymentsRepo.recalculateBookingPaymentSummary` ignores `invoices`, while `financeRouter` skips `payment_allocations` if `bookingId` is absent. |
| **Legacy Subscriptions** | `public.subscriptions` (`2130-2149`), `public.subscription_vehicles` | `id` (uuid) | `customer_id`, `service_category_id`, `package_name`, `packages_purchased`, `status`, `start_date`, `end_date`, `stopped_at`, `stopped_reason`, `stopped_by`, `deleted_at` | `customer_id`, `vehicle_id` | Legacy indexes | `stopped_at`, `stopped_by`, `stopped_reason` | Legacy drift: 19 stale `active` rows reported in prod (`AUTH_PROD_READ`), `repos.subscriptions` removed from `index.js`, yet still referenced in `server.js`, `dccService.js`, `adminService.js`, `dccDailyJobsRepo.js`. |
| **Workforce & Monthly Rosters** | `public.staff`, `public.staff_weekly_off_schedules` (`056`), `public.staff_attendance_logs`, `public.staff_attendance_day_overrides` (`070`), `public.leave_requests` | `id` (uuid) | `staff`: `weekly_off` (legacy text), `shift_start_time`, `shift_end_time`, `can_dcc`, `business_unit_id`, `city_id`, `zone_id`; `staff_weekly_off_schedules`: `staff_id`, `weekly_off_days` (jsonb/int array), `effective_from`, `effective_to`, `reason` | `staff_id -> staff(id)` | `idx_staff_weekly_off_lookup` `(staff_id, effective_from DESC)` | `created_by`, `created_at` (no `approved_by`/`approved_at` or `status`) | **Critical Gap:** `staff_weekly_off_schedules` has no month/roster approval columns, no company default policy table, zero write endpoints, and is ignored by `dccDailyJobsRepo.generateForDate`. |
| **Renewal History (Missing)** | *(Does not exist in DB)* | — | Only `contracts.parent_contract_id` / `renewed_to_contract_id` exist (`contracts` table) | — | — | — | **Critical Gap:** No `contract_renewal_runs` / `renewal_cycles` audit & idempotency table exists to record scheduled attempts, retries, skip reasons, failure reasons, and invoice linkage. |

---

## 7. Backend Service and API Inventory

### 7.1 Existing Endpoints Inventory & Risk Assessment

| Route / Action | Method | Handler / Service / Repo | AuthN & AuthZ | Validation & Business Logic | TX Boundary & DB Ops | Idempotency & City/Zone Scope | Identified Risks (IDOR / Race / Partial TX) | Priority |
|---|---|---|---|---|---|---|---|---|
| `POST /api` `createBooking` | `POST` | `server.js:9282-9540` -> `repos.bookings.createBooking` -> `routeService.addStopToRoute` | `resolveAdminSession` + `isRecordOutsideAdminScope` on customer | Validates asset ownership, `seater_type`, add-on cap (B2a); reads mutable `packages`/`services` tables (`9381-9418`), computes `endDate = start + validityDays * 86400s` (not calendar-month anniversary!). | Multi-step: `createBooking` has its own TX, then `addStopToRoute` runs **outside** that TX (`line 9500+`). Forces DCC `booking_consumables.total_qty = 0`. | Header/payload `idempotencyKey`. Scope checked on `cust`. | **Race / Partial TX:** `createBooking` & `addStopToRoute` are separate TXs. Missing `purchase_snapshots`, `entitlement_accounts`, `invoices`. | **P0** |
| `POST /api` `renewCustomerDccSubscription` | `POST` | `server.js:10413` -> `dccService.renewSubscription` (`services/dccService.js:291`) | **`resolveAdminSession` NOT enforced to fail 401!** (Lines 10415 checks `adminSess` optionally, `payload.action` relied on central auth only if reached!) Check `server.js` central guard vs handler. | **Broken:** `base.setMonth(...)` on JS `Date` (breaks Jan 30/31 -> Mar), clears `stopped_*`, mutates `subscriptions` row in-place. `repos.subscriptions` was removed from `repositories/index.js`! | Raw queries / crashes on missing `repos.subscriptions`. Zero `bookings`, `contracts`, `invoices`, `entitlements`. | **None.** Overwrites history. **No org scope check!** | **P0 Data Loss / Crash / IDOR risk** if called without org scope check. | **P0** |
| `POST /api` `stopCustomerDccSubscription` / `cancelCustomerDccSubscription` | `POST` | `server.js:10438, 10460` -> `dccService.stopSubscription` / `cancelSubscription` (`375, 426`) | Calls `resolveAdminSession` without returning 401 inside block; relies on central auth | Only marks `subscriptions.status = 'stopped'/'cancelled'` and calls `deallocateDccVehicleOperationalState`. | Leaves `bookings.status = 'active'` unless `deallocate` finds none, and never updates `contracts` or `entitlement_accounts`. | **None.** **No org scope check** (`isRecordOutsideAdminScope` absent). | **Split-brain & Missing Scope Check.** | **P0** |
| `POST /api` `stopCustomerService` | `POST` | `server.js:7823` -> `adminService.stopCustomerService` (`4769-4859`) | `resolveAdminSession` 401 check; **NO `isRecordOutsideAdminScope`** (`server.js:7824`)! | Stops `subscriptions`, cancels ALL `active` bookings & `service_jobs` of customer, deallocates DCC stops/future jobs. | Single `db.withTransaction`. Keeps customer active. Swallows `.catch(() => null)` on `cancelBooking` / `deallocate` (`4796,4804`)! | **None.** Customer-wide sledgehammer (stops all assets, not one contract/stop). **Cross-BU IDOR** if non-superadmin calls it. | **P0 Silent Catch + Cross-BU IDOR.** | **P0** |
| `POST /api` `cancelAndSettleBooking` / `cancelBooking` | `POST` | `server.js:9576-9620` -> `bookingService.cancelAndSettleCentralBooking` | `resolveAdminSession` + `isRecordOutsideAdminScope` (`9597`) | Pro-rata calculation using `dcc_daily_jobs` (`daysServed`), updates `bookings.status = 'cancelled'`, deallocates `route_stops` / future `auto_generated` jobs. | Single TX in `cancelAndSettleCentralBooking`. | None. City/BU scoped via `existingBooking`. | Does **not** cancel/reverse `contracts`, `entitlement_accounts`, or issue `credit_note` on `invoices`. Historically caused `-₹1,900` drift when `total_amount` changed (`CWP_AUTH_PROD_READ`). | **P1** |
| `POST /api` `generateDccDailyJobs` & `05:00 IST` cron | `POST` / Cron | `server.js:8690, 11939` -> `repos.dccDailyJobs.generateForDate` (`44-180`) | Admin session or internal cron | Reads active `route_stops` + active `bookings` / `subscriptions`. Checks `frequency` (`daily`/`alternate`). | Batch `INSERT ... ON CONFLICT (job_date, vehicle_id) DO NOTHING`. | Idempotent per `(job_date, vehicle_id)`. **No org scope on manual POST `generateDccDailyJobs` (`8690`)**. | **P0:** Ignores `contracts`, `entitlement_accounts` remaining quota/validity, `staff_weekly_off_schedules`, `staff.weekly_off`, and `operational_closures`! | **P0** |
| `POST /api` `recordDailyCleanWithPhoto` | `POST` | `server.js:6527-6750` -> `repos.dccDailyJobs.punchDccJob` | Staff/Admin session; staff attribution spoof check (`6545`) + route/temp-assignment ownership check (`6629-6648`). | Enforces photo proof for `completed` (`6577`), Haversine GPS metrics, detects photo retake (`6624`). | Single TX: checks `clientMutationId` idempotency, upserts `dcc_daily_jobs` on `(job_date, vehicle_id)`. | `clientMutationId` UUID idempotency. | **P0:** Zero deduction from `entitlement_accounts` / `entitlement_ledger`. Never enforces 26-clean monthly cap or cycle dates. | **P0** |
| `POST /api` `updateDailyCleanReportStatus` | `POST` | `server.js:6944` -> `repos.dccDailyJobs.updateStatusByAdmin` (`602`) | `resolveAdminSession` + `isRecordOutsideAdminScope` + mandatory override `reason` (`6968`) | Validates status against `['auto_generated','completed','car_not_available','customer_skipped','missed']`. | `db.withTransaction` in `server.js:6990`. | N/A | **P1 Schema Mismatch:** `dcc_daily_jobs_status_check` (`000_baseline.sql:2543`) rejects `'customer_skipped'`! Also does not adjust/reverse entitlement consumption when toggling `completed <-> missed`. | **P1** |
| `GET/POST /api/v1/contracts*` | `GET`/`POST` | `routes/v1/contractsRouter.js` -> `contractsPgRepo` | D-17 `ops.contracts.read`/`manage` + BU/City scope + customer self-scope | Rejects client price overrides; supports `/activate`, `/suspend`, `/resume`, `/cancel`, `/terminate`, `/renewal-quote`, `/renew`, `/amend`. | `FOR UPDATE` + TX per endpoint in `contractsPgRepo`. | `idempotency_key` on create/activate/renew. | **P0 Bugs:** `POST /` with `autoActivate:true` inserts `status='active'` without calling `activateContract` (`contractsRouter.js:217,234-255` in PG mode skips `entitlement_accounts`!). `renewContract` uses `newStart=parent.end_date`, `newEnd=newStart`, copies old snapshot, creates `'active'` row skipping entitlements & invoices & parent entitlement expiry! | **P0** |
| `GET/POST /api/v1/finance*` | `GET`/`POST` | `routes/v1/financeRouter.js` -> `financeGstPgRepo` + `paymentsRepo` | D-17 (`finance.ar.view`, `finance.payment.record`, etc.); BU checks | Server-side GST calculation, immutable `invoices`, credit notes, write-offs, refunds, ledger. | `FOR UPDATE` on `invoices`/`payments`. | `idempotency_key` on invoices/payments/allocations. | **P0 Security/TX Bugs:** `GET /receivables` (`line 727`) has **NO `businessUnitId` filter** in `usePg` mode! `POST /payments/:id/allocate` (`652`) skips `payment_allocations` if `bookingId` absent (`692-702`) & lacks BU check! `billContractPg` (`financeGstPgRepo.js:623`) calls `issueInvoice` **outside** the `client` TX while holding `FOR UPDATE` on `contracts`! | **P0** |
| `GET/POST /api/v1/bookings*` | `GET`/`POST` | `routes/v1/bookingsRouter.js` | D-17 (`ops.bookings.*` / `crm.customers.*`) | Calendar closures, slots, non-DCC SEE visit scheduling (`booking_consumables`). | PG TXs in `bookingCalendarPgRepo` / `catalogueEntitlementsPgRepo`. | `idempotency_key`. | **P1 Scope Bugs:** `GET /calendar/history` (`line 150`) lacks BU/City filtering. `POST /api/v1/bookings` (`619-621`) passes `null` cityId to `assertCityAccess` when omitted by city-scoped user! | **P1** |
| `GET/POST /api/v1/workforce*` | `GET`/`POST` | `routes/v1/workforceRouter.js` -> `workforcePgRepo` | D-17 (`workforce.*`, `ops.attendance.*`) | Shifts, attendance verify/override (B4), leave requests, assignments, substitutions. | TX per mutation. | `idempotency_key` on attendance. | **P0 Gap:** Zero endpoints for creating/updating/approving `staff_weekly_off_schedules` monthly rosters or company default weekly-off policy! | **P0** |

---

## 8. Admin React Audit (`admin-react/`)

Verified directly across `ContractsPage.jsx`, `BookingsPage.jsx`, `FinancePage.jsx`, `OperationsPage.jsx`, `RoutesPage.jsx`, `StaffPage.jsx`, `StaffFormDialog.jsx`, `PayrollPage.jsx`, `CustomerProfileDrawer.jsx`, and `DashboardPage.jsx`:

1. **`ContractsPage.jsx` (1,168 lines):**
   - **Tab 1 (`Contracts & Packages`)** queries legacy `postAction('getBookings')` (`bookings` table), NOT `/api/v1/contracts`! Its DCC progress indicator uses hardcoded calendar heuristics (`computeEntitlementSummary` at `line 70`), not canonical `entitlement_accounts`.
   - **Tab 2 (`Watchlist / Due`)** reads `getConsumablesWatchlist` (looks at `bookings.end_date` + non-DCC `remaining_count`) & `getDueConsumables` (`booking_consumables`, where DCC is always `total_qty = 0`!). Thus DCC monthly renewals never populate `getDueConsumables`.
   - **Tab 3 (`Lifecycle`)** wires `/api/v1/contracts` (Suspend, Resume, Cancel, Renew, Events, Solar Inspection), **but** has no "Stop Auto-Renewal (Keep Active Until Cycle End)" workflow, no entitlement 26/26 balance & lapse display per contract cycle, no outstanding dues badge, no GST invoice generation or manual discount prompt on renewal, and passes empty renewal dates that trigger `contractsPgRepo.renewContract`'s 1-day `newEnd` bug!
2. **`BookingsPage.jsx` (3,002 lines):**
   - DCC bookings show `frequency`, `route_name`, `assigned_dcc_staff_name`, and support `cancelAndSettleBooking`, **but** have NO monthly anniversary cycle viewer, NO "Renew Month" / "Stop Auto-Renewal" button, NO DCC entitlement meter (e.g. `18 / 26 completed, 8 remaining, expires 31-Dec`), and explicitly hide `Schedule Visit` for DCC (`line 956`).
   - `Create Booking` (`line 2695`) triggers `postAction('createBooking')` which creates `bookings` (`due_amount`, legacy `total_amount` without GST tax policy or `contracts` / `entitlement_accounts` / `invoices`).
3. **`FinancePage.jsx` (1,624 lines):**
   - **Payment Recording (`lines 284-321`) & Allocation (`338-355`):** Strictly lists `dueBookings` (`b.due_amount > 0` from `bookings`) and sends `postAction('recordPayment')` / `postAction('allocatePayment')`, which ONLY reconciles `bookings` via `paymentService.js`, leaving Phase 6 `invoices` (`outstanding_balance`) untouched!
   - **Bill Contract Dialog (`line 134`):** Initializes `docType: 'non_tax_receipt'`, which violates `invoices_doc_type_check` (`'tax_invoice' | 'advance_receipt' | 'credit_note' | 'debit_note'`)!
   - **Missing Workflows:** No Customer-level consolidated Dues View showing unpaid DCC renewal invoices alongside continued-service indicator, no bulk advance renewal invoice viewer/filter by cycle, no booking <-> invoice cross-link.
4. **`OperationsPage.jsx` & `RoutesPage.jsx`:**
   - Support manual `generateDccDailyJobs`, viewing daily DCC status, admin override (`updateDailyCleanReportStatus`), and route stop ordering.
   - **Missing:** No indicator of remaining monthly DCC entitlements (`X/26`), no weekly-off roster overlay on the daily dispatch board, and no warning when staff assigned to a route has a planned weekly off today (`staff_weekly_off_schedules`).
5. **`StaffPage.jsx` / `StaffFormDialog.jsx` & `PayrollPage.jsx`:**
   - `StaffFormDialog.jsx:16-25` only offers a single static `weeklyOff` string (`No fixed weekly off`, `Sunday`..`Saturday`) stored on `staff.weekly_off`. There is **no Monthly Staff Roster planner / weekly-off schedule editor / approval workflow** anywhere in Admin React!
6. **`CustomerProfileDrawer.jsx`:**
   - Queries `getCustomerProfile` (`server.js:8102-8173`), which already selects `contracts` and `entitlement_accounts`! However, `contracts` has 0 DCC rows in production today, and the UI lacks renewal stop controls, renewal history timeline, and cycle-by-cycle lapse/invoice ledger.

---

## 9. Staff React Audit (`staff-react/`)

Verified across `hooks/useStaffRoster.js`, `modules/TodayPage.jsx`, `modules/JobsPage.jsx`, `modules/AttendancePage.jsx`, and `modules/ProfilePage.jsx`:

1. **Daily DCC Job Visibility & Execution (`JobsPage.jsx`, `services/staffPortalService.js`):**
   - `useStaffRoster.js` fetches both `postStaffAction('getStaffData')` (legacy roster + `dccDailyJobs.findByStaffAndDate`) and `/api/v1/workforce/me/today` (`meToday`).
   - `JobsPage.jsx` displays assigned DCC vehicles, route sequence, customer/vehicle details, and submits completions / car-not-present photos via `executeOrQueue` (`offlineStore` -> `postStaffAction('recordDailyCleanWithPhoto')` with `clientMutationId`).
   - **Gaps for B5:**
     - Staff sees `isStopped` only from legacy `subscriptions` (`staffPortalService.js`), NOT from `contracts` cycle end/cancellation.
     - Staff receives **no visibility or guard** if a vehicle's monthly cycle has exhausted all 26 entitlements (`remaining_qty = 0`) or expired (`valid_to < today_ist`), or if a job was suppressed due to a customer pause/stop. (Note: Under Rule 7.3, unpaid dues do *not* block service, so unpaid status must NOT hide the job from Staff; optional internal supervisor view only, never exposing billing amounts to cleaner if restricted.)
     - `AttendancePage.jsx:209` and `ProfilePage.jsx:69` only display the static `staff?.weeklyOff` string, NOT the authoritative monthly planned weekly-off dates from `staff_weekly_off_schedules` (`/api/v1/workforce/me/today` should return resolved roster & substitute coverage).
     - `JobsPage.jsx` still lists active route stops even on a staff member's planned weekly off because `dccDailyJobsRepo.generateForDate` ignores `staff_weekly_off_schedules` and `route_temp_assignments` substitution happens manually on `RoutesPage`.

---

## 10. Billing and Outstanding Dues Audit

**[Verified Fact]** Billing currently suffers from **two incompatible financial tracks**:

1. **Track A (Live Operational Subledger — Phase 1A):**
   - `bookings` columns: `total_amount`, `paid_amount`, `due_amount`, `payment_status` (`unpaid | partial | paid`).
   - `payments` + `payment_allocations` (`booking_id NOT NULL`).
   - `services/paymentService.js` -> `db/repositories/paymentsRepo.js` handles `recordPayment`, `verifyStaffPayment` (staff collections start `'pending_verification'`; admin entries auto-confirm), `allocatePayment`, `reverseAllocation`, `correctOrReversePayment`.
   - `paymentsRepo.recalculateBookingPaymentSummary` sums active allocations on `booking_id` (excluding pending/rejected verifications) and updates `bookings.paid_amount`, `due_amount`, `payment_status`.
   - **Known Defects (`CWP_AUTH_PROD_READ_SCHEMA_DRIFT_REPORT.md`):** `bookingsRepo.createBooking` previously omitted `due_amount` (leaving `0` on unpaid booking `1b38c473`), and `bookingsRepo.updateBooking` can mutate `total_amount` directly (`650-653` calls `recalculateBookingPaymentSummary`, though `cancelAndSettleCentralBooking` caused a `-₹1,900` mismatch earlier).
2. **Track B (Canonical Phase 6 GST & Invoices — Migration `055`):**
   - `invoices`, `invoice_lines`, `gst_tax_policies`, `financial_ledger_entries`, `refund_requests`, `write_off_records`.
   - `db/repositories/financeGstPgRepo.js` implements server-side GST tax calculation (`CGST+SGST` vs `IGST`, `inclusive` vs `exclusive`, `paise` vs `nearest_rupee`), immutable `invoices` (`chk_invoice_receivable_invariant`: `total_amount = allocated + credited + written_off + outstanding_balance`), credit notes, and write-offs.
   - **Critical Gaps Blocking B5:**
     - **Disconnection:** Neither `createBooking`, `renewCustomerDccSubscription`, nor `contractsPgRepo.activateContract`/`renewContract` calls `financeGstPgRepo.issueInvoice`! Even `billContractPg` (`financeGstPgRepo.js:587-661`) is manual-only and has a **transaction split bug** (`line 623` calls `issueInvoice` without passing `client`, breaking atomicity while holding `FOR UPDATE` on `contracts`, plus `line 598` operator precedence bug `billingTrigger || contract.billing_frequency === 'monthly' ? ...`).
     - **Broken Allocation to Invoices:** `payment_allocations.booking_id` is `NOT NULL` (`000_baseline.sql:3679`). If a monthly renewal creates a new `contracts` child row and an `invoices` row *without* creating a dummy `bookings` row, `POST /api/v1/finance/payments/:id/allocate` **cannot** insert a `payment_allocations` row (`routes/v1/financeRouter.js:692-702` silently skips `INSERT` if `bookingId` is null!). Conversely, allocating via `FinancePage.jsx` (`postAction('allocatePayment')`) updates `bookings` but **never updates `invoices.allocated_amount`/`outstanding_balance` or `financial_ledger_entries`!**
     - **Missing Advance Receipt / Carry-Over Unallocated Credit Handling:** `financial_ledger_entries` supports `advance_receipt` and `advance_adjustment`, and `invoices` stores `doc_type = 'advance_receipt'` or `'tax_invoice'`, yet there is no automated linkage when a customer pays in advance before renewal invoice generation or overpays a previous cycle.
     - **Unpaid Dues Continuity Guarantee (Rule 7.3):** Neither `bookingsRepo` nor `dccDailyJobsRepo` suspends unpaid DCC bookings today (good), **but** future B5 renewal logic must explicitly allow renewing an unpaid previous cycle (`active` with `outstanding_balance > 0` -> child cycle `active` + new advance invoice generated) while surfacing customer-level total outstanding dues (`SUM(invoices.outstanding_balance) + uninvoiced bookings.due_amount` without double counting).

---

## 11. Entitlement and Lapse Audit

**[Verified Fact]** Entitlement tracking exists in **two incomplete places**, neither covering DCC:

1. **`booking_consumables` (Legacy/Live Non-DCC Visit Packs):**
   - `db/repositories/bookingConsumablesRepo.js:94,367,442`: Explicitly checks `isDcc ? 0` and writes `total_qty = 0, remaining_qty = 0`. For DCC, `findByCustomerId` (`lines 250-350`) runs an unbounded count query across `dcc_daily_jobs WHERE job_date >= start_date`, with no cycle window, no 26-clean cap, and no expiry/lapse tracking.
2. **`entitlement_accounts` + `entitlement_ledger` (Canonical Phase 3 — Migration `052`):**
   - Schema (`000_baseline.sql:551-590`) already defines `entitlement_kind = 'dcc_daily'`, `purchased_qty`, `reserved_qty`, `consumed_qty`, `expired_qty`, `adjusted_qty`, `refunded_qty`, `remaining_qty`, `valid_from`, `valid_to`, `status` (`active | exhausted | expired | cancelled | suspended`), plus `chk_entitlement_ledger_balance`.
   - **Critical Gaps Found in PG Adapter (`db/repositories/catalogueEntitlementsPgRepo.js`):**
     1. **DCC Filtered Out (`line 721`):** `issueBookingEntitlements` explicitly filters `.filter(it => it && it.service_category !== 'dcc' && Number(it.total_qty) > 0)`.
     2. **Expiry Bug (`lines 358-360`):** `applyEntitlementEvent` computes `nextStatus`:
        ```js
        const nextStatus = eventType === 'cancel'
          ? 'cancelled'
          : (balanceAfter === 0 && Number(locked.reserved_qty || 0) === 0 ? 'exhausted' : 'active');
        ```
        When `eventType === 'expire'` reduces `balanceAfter` to `0`, **`nextStatus` becomes `'exhausted'` instead of `'expired'`!**
     3. **No Cycle Date Enforcement (`lines 296-350`):** `applyEntitlementEvent` checks `balanceAfter < 0` on `'consume'`/`'reserve'`, **but never checks** `locked.status !== 'active'` or `serviceDate < locked.valid_from || serviceDate > locked.valid_to`! Thus an un-expired account could still be consumed after `valid_to`!
     4. **No `contract_id` / `booking_id` Link on `entitlement_accounts`:** Only `purchase_snapshot_id` exists, making cycle-level lookups (`contract_id -> entitlement_account`) fragile if a contract was amended or created via legacy booking.
     5. **No Job-to-Ledger Execution Hook or Reversal:** `dccDailyJobsRepo.punchDccJob` never writes `'consume'` to `entitlement_ledger`; `updateStatusByAdmin` (`completed -> missed`) never writes `'reverse'`; `deleteDailyCleanReport` never restores an entitlement.
     6. **No Cycle-End Lapse Job:** Neither `server.js` schedulers nor `jobRunnerService.js` runs an automated cycle-end job transitioning elapsed `entitlement_accounts` (`valid_to < today_ist AND remaining_qty > 0`) to `status = 'expired'`, moving `remaining_qty` into `expired_qty`, and inserting `entitlement_ledger(entry_type = 'expire')`.

---

## 12. Staff Monthly Roster Integration Assessment

**[Verified Fact]** Owner Rule **7.5** states: *"Weekly off must not be hardcoded to Wednesday. Company policy may define a default weekly-off preference. Actual weekly offs are planned per staff member in a monthly roster. Approved changes and rescheduling must be auditable. Attendance, DCC job generation and Payroll must consume the same authoritative roster."*

### Integration Assessment Across B4, Attendance, DCC Job Gen & Payroll

| Component | Current State (Verified) | Gap vs Rule 7.5 |
|---|---|---|
| **Database Schema** | `staff.weekly_off` (legacy text); `staff_weekly_off_schedules` (`056`: `staff_id`, `weekly_off_days`, `effective_from`, `effective_to`, `reason`, `created_by`); `staff_attendance_day_overrides` (`070`: B4); `shift_definitions`; `payroll_runs.attendance_policy_json` (`070`). | **Gap (P0):** `staff_weekly_off_schedules` stores day-of-week arrays (`[0..6]`) per effective date range, NOT explicit planned calendar-date rosters with monthly workflow (`draft` -> `approved`), rescheduling pairs (`original_off_date` <-> `substitute_work_date`), or a **company-level default weekly-off policy** table (`company_workforce_policies` or `operational_policy` per BU/City — note `operationalCalendarService.js` hardcodes `weekly_off_days: []` as global default!). |
| **B4 Payroll (`workforcePayrollPgRepo.js`)** | `calculatePayrollRunPg` (`line 836`) already queries `staff_weekly_off_schedules` first (`effective_from <= dStr <= effective_to`), falling back to `staff.weekly_off`, then calls `attendanceDayClassifier.classifyAttendanceDay({ isWeeklyOff, ... })`. | **Ready to consume** once monthly roster rows are authored into an authoritative source (either enhancing `staff_weekly_off_schedules` + date-level roster overrides/schedules or a dedicated `staff_monthly_roster_days` resolver queried by `calculatePayrollRunPg`, `resolveShiftForStaff`, and `dccDailyJobsRepo`). |
| **Attendance (`workforcePgRepo.js` / `staffAttendanceRepo.js`)** | `resolveShiftForStaff` (`workforcePgRepo.js:754-780`) reads `staff_weekly_off_schedules` (`effective_from <= dateStr`). Staff PWA displays `staff.weekly_off` string (`AttendancePage.jsx:209`). | **Gap (P1):** No UI/API writes `staff_weekly_off_schedules`; `/api/v1/workforce/me/today` needs to expose the resolved monthly roster schedule (and approved mid-month off swaps) to Staff PWA. |
| **DCC Daily Job Generation (`dccDailyJobsRepo.generateForDate`)** | Generates a job for **every** active `route_stop` every day, **completely ignoring** `staff_weekly_off_schedules`, `staff.weekly_off`, `leave_requests`, and `operational_closures`! (`dcc_dec_backfill_prod_postcheck.json` confirms `85` Wednesday rows were left `auto_generated` and `44` jobs existed on `2026-12-02` & `2026-12-16`!) Meanwhile `dccContractService.js:49` supports `weeklyOffDays` in-memory only. | **Critical Gap (P0):** Must resolve whether a route stop on a cleaner's weekly off: (a) has a `route_temp_assignments` cover cleaner (job generated & assigned to cover staff, counts toward customer's 26 monthly cleans), OR (b) is an unstaffed company/route off day (no job generated; matches customer's 26-clean monthly design!). Also rescheduling/approving a mid-month roster swap must atomically re-evaluate unexecuted future `dcc_daily_jobs` (`status='auto_generated'`) and trigger cover assignment alerts (`/api/v1/workforce/unassigned-alerts`). |

---

## 13. Historical Data Compatibility Assessment (`dcc_dec_prod_2026_12_21`)

Verified directly from `scripts/dcc_dec_backfill.js` (`lines 1-708`), `test-artifacts/dcc_dec_backfill_prod_postcheck.json` (`89` lines), and `test-artifacts/dcc_dec_backfill_v3_reconciliation.json`:

- **Production Snapshot Facts (`dcc_dec_prod_2026_12_21`):**
  - `44` active DCC bookings (`42` aligned to `start_date = 2026-12-01`; `2` started after Dec 1: `2026-12-05` & `2026-12-15`).
  - `890` accounted rows in `dcc_daily_jobs` post-backfill (`652` active non-Wed completed + `48` missed + `33` cna; `85` active Wed `auto_generated` + `32` Wed completed + `8` Wed missed + `4` Wed cna; `28` inactive `auto_generated`). Zero anomalies (`anomaliesCount: 0`).
  - Backup audit tables `dcc_backfill_booking_before_values` and `dcc_backfill_job_before_values` exist on Production and **must remain untouched**.
  - `bookings.due_amount`, `paid_amount`, and `booking_consumables` were explicitly verified unchanged by `dcc_dec_backfill.js`.

### Compatibility Matrix for B5 Rollout

| Compatibility Requirement | Risk in Current Codebase | Required B5 Safeguard | Priority |
|---|---|---|---|
| **1. Historical completed jobs not consumed twice** | High if a migration backfills Dec 2026 `entitlement_accounts(26)` AND replays `completed` jobs without idempotent guards (`execution_reference` lock). | Any future approved cutover migration (e.g., `2027-01-01` cycle start) starts fresh `entitlement_accounts` with `valid_from >= cutover_date`. `dcc_daily_jobs` prior to `valid_from` **never** write to `entitlement_ledger` (`AND d.job_date >= ea.valid_from`). Enforce `UNIQUE (entitlement_account_id, execution_reference)` on `'consume'` entries. | **P0** |
| **2. Existing `missed` & `car_not_available` records preserved** | `bookings` cancellation/cleanup (`deallocateBookingOperationalState`) only deletes `auto_generated` with `actual_staff_id IS NULL AND photo_url IS NULL AND job_date >= istToday`, preserving historical `completed`/`missed`/`car_not_available`. Wait: `reconcileInactiveDccOperationalState` must keep that same guard. | Explicitly preserve `job_date < cutover_date` immutable read-only history (`status IN ('completed','missed','car_not_available')`) and block backfill scripts or renewal initializers from mutating historical `dcc_daily_jobs`. | **P0** |
| **3. Existing December jobs not regenerated** | `uq_dcc_daily_jobs_date_vehicle` (`job_date`, `vehicle_id`) blocks duplicate inserts for the same date/vehicle, **unless** jobs are deleted first (`deallocate` checks `job_date >= istToday`). | `generateForDate` must only run for `istDate >= cutover_date` (or `today_ist`), never back-filling `< 2026-12-21` without explicit override; existing unique key stays intact. | **P1** |
| **4. Historical records not assigned to future renewal cycles** | `dcc_daily_jobs` has `booking_id` only (`NO contract_id`, `NO entitlement_account_id`). Re-linking logic in `deallocateBookingOperationalState` (`1394`) only re-links `status = 'auto_generated' AND job_date >= istToday`. | Keep historical Dec 2026 `dcc_daily_jobs` scoped to `booking_id` (and `entitlement_account_id = NULL` for pre-cutover rows). Future cycles link `dcc_daily_jobs.contract_id` + `entitlement_account_id` strictly for `job_date >= ea.valid_from`. | **P0** |
| **5. Renewal initialization does not alter historical `bookings.start_date`** | Legacy `dccService.renewSubscription` (`320-345`) overwrites `subscriptions.end_date` in-place! | **Forbid in-place mutation of `bookings.start_date` or `contracts.start_date` on renewal.** Always create a **new** renewal child `contracts` row (and linked renewal cycle record) with `start_date = prev.end_date + 1`, preserving original Dec 2026 `bookings.start_date` (`2026-12-01` / `05` / `15`) intact. | **P0** |
| **6. Historical billing & entitlements not reconstructed without approved plan** | Production `bookings` hold Dec 2026 amounts/dues while `entitlement_accounts` / `invoices` hold 0 historical rows (`CWP_AUTH_PROD_READ_SCHEMA_DRIFT_REPORT.md:89-91`). | B5 onboarding for existing Dec 2026 customers must use an **explicit owner-approved cutover plan**: carry forward verified `bookings.due_amount` as legacy AR (surfaced in consolidated customer dues), and initialize B5 `contracts` + `entitlement_accounts(26)` strictly from their next billing anniversary without rewriting Dec 2026 financial history. | **P0** |

---

## 14. Security and Concurrency Findings

All 11 explicitly requested attack/race scenarios evaluated against verified code:

| # | Scenario | Current Vulnerability / Gap | Required Constraint / Lock / Idempotency Fix | Priority |
|---|---|---|---|---|
| **1** | **Two renewal attempts running simultaneously** | `contractsPgRepo.renewContract` (`448`) checks `parent.renewed_to_contract_id` inside `FOR UPDATE` on parent, **but** no `UNIQUE (parent_contract_id)` constraint exists on `contracts` (if lock bypassed/retried) and `dccService.renewSubscription` has zero lock. `server.js` cron runs inside single process, but horizontal/manual API + cron can overlap. | Add `UNIQUE (parent_contract_id) WHERE parent_contract_id IS NOT NULL AND status NOT IN ('cancelled')` + `renewal_runs UNIQUE (parent_contract_id, target_cycle_number)` + `pg_try_advisory_xact_lock` keyed by `parent_contract_id` + `SELECT ... FOR UPDATE` on parent `contracts` row + HTTP `Idempotency-Key`. | **P0** |
| **2** | **Duplicate monthly invoice generation** | `invoices` has `UNIQUE (invoice_number)` and `UNIQUE (idempotency_key)`, **but NO unique constraint on `(contract_id, billing_cycle_start, billing_cycle_end, doc_type)`** when `status <> 'cancelled'`. Calling `billContractPg` twice with different keys creates two unpaid invoices for the same month! | Add partial unique index `uq_invoices_contract_cycle_active ON public.invoices (contract_id, billing_cycle_start, billing_cycle_end) WHERE contract_id IS NOT NULL AND doc_type = 'tax_invoice' AND status <> 'cancelled'` (or `advance_receipt` / renewal trigger) and deterministic idempotency key `ren_inv:${contractId}:${cycleNumber}`. | **P0** |
| **3** | **Duplicate entitlement creation** | `entitlement_accounts` has **no unique constraint** on `(purchase_snapshot_id, service_id, entitlement_kind)` or `(contract_id, cycle_number)`. Parallel `POST /api/v1/contracts/:id/activate` calls lack a DB uniqueness guard if `idempotency_key` differs. | Add `contract_id` + `cycle_number` on `entitlement_accounts` + `UNIQUE (contract_id, cycle_number, entitlement_kind, COALESCE(vehicle_id, '00000000-...'::uuid)) WHERE status <> 'cancelled'` + serialize activation/renewal via `contracts FOR UPDATE`. | **P0** |
| **4** | **Duplicate job consumption** | `dccDailyJobsRepo.punchDccJob` uses `clientMutationId` + `uq_dcc_daily_jobs_date_vehicle`, which prevents duplicate `dcc_daily_jobs` rows for `(job_date, vehicle_id)`, **but** does not lock/deduct `entitlement_accounts`, and photo retakes (`isPhotoRetake` at `server.js:6624`) re-call `punchDccJob`! | Inside `db.withTransaction`: lock `dcc_daily_jobs` row `FOR UPDATE`; only consume entitlement when transitioning **from** non-completed (`status IN ('auto_generated','missed','car_not_available')`) **to** `'completed'` (skip when `existing.status === 'completed'` photo retake!), backed by `UNIQUE (entitlement_account_id, execution_reference) WHERE entry_type = 'consume' AND execution_reference IS NOT NULL`. | **P0** |
| **5** | **Renewal retry after partial failure** | `financeGstPgRepo.billContractPg` (`line 623`) runs `issueInvoice` in a separate pool TX from the contract lock TX; `server.js:9474+` creates `booking` and `route_stop` in separate TXs. Partial failure leaves orphaned contract/booking without invoice/entitlement. | Single ACID transaction wrapping: `lock parent -> quote -> insert child contract -> insert purchase_snapshot -> insert entitlement_account(26) + ledger('purchase') -> insert invoice + invoice_lines + financial_ledger_entries('contract_charge') -> record renewal_runs('succeeded')`. Only post-commit outbox notifications run outside TX. | **P0** |
| **6** | **Admin stopping renewal during running renewal process** | `stopCustomerDccSubscription` mutates `subscriptions` without locking `contracts`; `contractsPgRepo` has no `auto_renew` lock check during `renewContract`. | Both `stopRenewal` and `renewContract`/`generateDueRenewals` acquire `SELECT ... FOR UPDATE` on the **same canonical `contracts` row** (`NOWAIT` or wait-and-recheck `auto_renew === true && !['cancelled','terminated','expired','renewed'].includes(status)`). If stop commits first, renewal aborts cleanly without creating child contract/invoice. | **P0** |
| **7** | **Payment confirmation racing with invoice updates** | Currently disconnected (`paymentService` -> `bookings`, `financeRouter` -> `invoices`). Also `financeRouter` `/payments/:id/allocate` does not lock `payment` + `invoice` in consistent canonical ID order. | Enforce canonical lock order inside TX (`payments` `FOR UPDATE` -> `invoices` sorted by UUID `FOR UPDATE`) + `chk_invoice_receivable_invariant` + `payment.verification_status = 'confirmed'` re-checked inside lock + block allocating to `'cancelled'` invoices. | **P1** |
| **8** | **City/zone cross-access (IDOR)** | Verified gaps: `financeRouter.js:727` (`GET /receivables` missing `businessUnitId`/city scope), `financeRouter.js:652` (`/payments/:id/allocate` missing `assertBusinessUnitAccess`), `bookingsRouter.js:150` (`GET /calendar/history` missing BU/city scope), `bookingsRouter.js:619-621` (`POST /` passes `null` cityId), `server.js:7824,8690,10413-10479` (`stopCustomerService`, `generateDccDailyJobs`, legacy subscription endpoints lack `isRecordOutsideAdminScope`). | Mandatory `orgScopeService.assertBusinessUnitAccess` & `assertCityAccess(scope, target.business_unit_id, target.city_id, target.zone_id)` on **every** renewal, stop, receivable, invoice, allocation, job-gen, and roster endpoint (never pass `null` cityId for city-scoped admins). | **P0** |
| **9** | **Staff accessing jobs outside authorized scope** | `recordDailyCleanWithPhoto` (`server.js:6629-6648`) checks `assigned_staff_id === staff.id` OR active route stop / `route_temp_assignments` cover (good!). However, `/api/v1/workforce/assignments` and `dcc_daily_jobs` admin override endpoints check admin session, and staff self-endpoints need strict `staff.id` enforcement when switching to `/api/v1/workforce/me/*`. | Enforce `assigned_staff_id = authContext.staff.id` OR valid `route_temp_assignments` / approved `work_substitution_history` (`is_active = TRUE` on `job_date`) across both `POST /api` and any future `/api/v1/dcc/*` endpoints; reject unverified cross-city/cross-route mutations with 403 `ORG_SCOPE_DENIED`. | **P1** |
| **10** | **Historical data (`dcc_dec_prod_2026_12_21`) being overwritten** | Unbounded migrations or `dccService.renewSubscription` mutating `end_date` / deleting `bookings` or `dcc_daily_jobs` could distort Dec 2026 counts (`890` jobs, `44` active bookings). | Enforce DB immutability/guard or cutover boundary (`job_date >= cutover_date`) for entitlement deduction & job purge; forbid `UPDATE`/`DELETE` on `dcc_backfill_*_before_values` tables; enforce append-only child contract creation on renewal. | **P0** |
| **11** | **Transaction rollback completeness** | `adminService.stopCustomerService:4796,4804` uses `.catch(() => null)` inside `db.withTransaction` (swallowing errors leaves PG transaction in aborted state `25P02` or silently drops partial state!); `bookingsRepo.createBooking` swallows `bookingConsumablesRepo` `.catch(() => null)`; `billContractPg` leaks nested TX. | Remove all `.catch(() => null)` inside PG transactions (`db.withTransaction`); pass `client` consistently through every repo call (`contractsPgRepo`, `financeGstPgRepo`, `catalogueEntitlementsPgRepo`, `dccDailyJobsRepo`) so any error triggers full rollback. | **P0** |

---

## 15. Test Coverage Gap Analysis

### 15.1 Verified Existing Test Execution Results (Run in This Session, Zero `.env` DB Hits)

| Test Suite | Execution Result | Scope & Reality Note |
|---|---|---|
| `tests/test_b1_pg_closure_and_concurrency.js` | **5 passed, 0 failed** | Uses **mocked** PG pool/client (`bookingCalendarPgRepo` mocked); proves router/SQL-scoping/501 D-10 contracts, not live DB constraints. |
| `tests/test_b2a_price_book_and_rules.js` | **6 passed, 0 failed** | Pure in-memory/mocked catalogue & pricing rules. |
| `tests/test_phase3_catalogue_pricing_entitlements.js` | **6 passed, 0 failed** | In-memory `catalogueService`, `pricingService`, `entitlementService` (does NOT exercise PG repos). |
| `tests/test_phase4_booking_calendar_slots.js` | **5 passed, 0 failed** | In-memory `dccRecurrenceService`, `operationalCalendarService`, `slotCapacityService`. |
| `tests/test_phase5_contracts.js` | **11 passed, 0 failed** | In-memory `contractService`, `dccContractService` — masks the fact that `contractsPgRepo` lacks these features! |
| `tests/test_phase6_finance.js` | **9 passed, 0 failed** | In-memory `gstInvoiceService`, `receivablesService` — masks `financeGstPgRepo` & `payment_allocations.booking_id NOT NULL` PG bugs! |
| `tests/test_phase7_workforce_payroll.js` | **6 passed, 0 failed** | In-memory workforce/payroll service. |
| `tests/test_dcc_cancellation_cascade_qa.js` | **Passed** | Static source checks + mocked `deallocateBookingOperationalState`. |
| `tests/test_phase2_contracts_bookings_pg_qa.js` | **6 passed, 0 failed** | Mocked PG (`MOCK PG / PENDING DB-DEV`). |
| `tests/test_phase8_react_admin.js` | **5 passed, 0 failed** | React Admin Vite build + route/auth static contracts. |
| `tests/test_phase9_staff_pwa.js` | **5 passed, 0 failed** | Staff PWA Vite build + offline/CSRF static contracts. |
| `tests/test_db_guard_security.js` | **11 passed, 0 failed** | DB guard tests (`TEST_DATABASE_URL` validation). |
| `tests/test_dcc_core_operations_qa.js` | **FAILED** | Crashes with `Error: Cannot find module '../services/packageService'` (stale removed module). |
| `tests/test_dcc_route_booking_sync_qa.js` | **FAILED** | Fails at line 50: `AssertionError: v2-bookings.js must map routeId` (stale legacy Admin V2 assertion). |
| `tests/test_b3_catalogue_versioning.js`, `tests/test_b4_payroll_and_hours_classifier.js`, `tests/test_b2b_legacy_regression.js` | **Not Run (DB-gated)** | Require `DB_DEV_DATABASE_URL` (`ep-mute-breeze-bi93y919`), absent from `.env` (which points to stale `ep-wild-wave`). |

### 15.2 Proposed B5 Test Matrix (17 Mandatory Scenarios)

Every B5 test must verify **both** unit logic and real PostgreSQL transactions (`ep-mute-breeze-bi93y919` DB-DEV) plus Admin/Staff API contracts:

| # | Scenario | Existing Coverage | B5 Target Test Scope (DB-DEV TX + API + Concurrency) |
|---|---|---|---|
| 1 | **Normal monthly renewal** | In-memory only (`test_phase5_contracts`) | `Jan 15..Feb 14` (or `Apr 10..May 09`): advance invoice generated before anniversary, new `contracts` child row `start_date = prev.end_date + 1`, new `entitlement_accounts(26)` active on cycle start, parent `-> renewed`. |
| 2 | **Jan-to-Feb anniversary handling** | Partial in `dccRecurrenceService` (in-memory only) | Anchor day `31` (`Jan 31 -> Feb 28` non-leap / `Feb 29` leap -> `Mar 31`, NOT permanently clamped to `28th` for March!). Verify `anniversary_day` preservation. |
| 3 | **Leap-year February** | None in PG | Anchor `2024-01-30` & `2024-01-31` -> `2024-02-29` cycle end, next cycle starts `2024-03-01..2024-03-30`/`31`; compare `2026-02-28` non-leap. |
| 4 | **28/29/30/31-day cycle boundaries** | B4 payroll 30-day only (`test_b4`) | IST boundary checks (`2026-12-31 23:59:59+05:30` vs `2027-01-01 00:00:00+05:30`): job at `23:59 IST` consumes old cycle; job at `00:01 IST` consumes new cycle and triggers lapse of unused old credits. |
| 5 | **Renewal retries** | None in PG | Inject failure after contract insert/invoice calc -> full TX rollback -> retry succeeds with same idempotency key producing exactly 1 child contract, 1 invoice, 1 `entitlement_account(26)`, 1 `renewal_runs('succeeded')`. |
| 6 | **Concurrent renewal requests** | Mocked `activate` only (`test_phase5`) | `Promise.all` of 2+ simultaneous HTTP `POST /renew` & scheduler runs on same parent contract -> 1 succeeds (`200`/`201`), others return idempotent replay or `409 ALREADY_RENEWED`; DB holds exactly 1 child contract and 1 invoice. |
| 7 | **Unpaid renewal with continued service** | None | Parent contract has unpaid/overdue `invoices` (`outstanding_balance > 0`). Renewal still activates new cycle `26` credits, generates new month advance invoice, and `dccDailyJobsRepo.generateForDate` continues generating daily jobs. Customer profile & Admin Finance clearly aggregate total dues across cycles. |
| 8 | **Partial payments** | In-memory (`test_phase6`); bookings-only (`paymentsRepo`) | Record manual payment verified by Admin -> allocate partial amount directly to contract-linked renewal `invoice_id` (with `booking_id = NULL` allowed!) -> `invoices.outstanding_balance` decreases accurately, `chk_invoice_receivable_invariant` holds, derived state = `partially_paid`, service continues. |
| 9 | **Customer stop request** | None on `contracts`/PG | Customer/Admin records customer-requested stop with `effective_mode = 'end_of_cycle'`, `reason`, `actor`. Remaining cleans in current cycle continue until `end_date`; at `end_date + 1`, contract -> `expired`, unused credits lapse (`expired`), no next-month invoice/contract created. |
| 10 | **Admin stop action (immediate vs end-of-cycle)** | `stopCustomerService` (sledgehammer) | Admin immediate stop (`effective_mode = 'immediate'`) with mandatory `reason`: cancels contract, cancels remaining unconsumed entitlements (`entitlement_ledger('cancel')`), deallocates `route_stops` & future `auto_generated` jobs while keeping historical completed/missed logs intact; issues credit note if configured. |
| 11 | **Entitlement lapse** | Buggy in `catalogueEntitlementsPgRepo` (`'exhausted'`) | Customer completes `19/26` cleans by cycle `end_date`. At `end_date + 1`, cycle-end lapse job sets `expired_qty = 7`, `remaining_qty = 0`, `status = 'expired'`, logs `'expire'` in `entitlement_ledger`. Attempt to consume old account returns error (`ENTITLEMENT_EXPIRED`) with zero carry-forward to Month 2 (`purchased_qty = 26`). |
| 12 | **Duplicate consumption & photo retake** | Idempotency on `dcc_daily_jobs` only | Two concurrent `recordDailyCleanWithPhoto` calls (`clientMutationId` same & different) + photo retake on same day -> `entitlement_ledger` records **exactly 1** `'consume' (-1)` row; remaining balance = `25`. Admin toggle `completed -> missed` reverses `+1` iff cycle still active. |
| 13 | **Manual admin adjustments & discounts** | Partial in B3 (`manualDiscount`) | Superadmin applies manual discount on renewal quote with mandatory reason (403 for `city_manager`/`supervisor`, 400 without reason) -> persisted in `purchase_snapshots` + `invoice_lines` (`ratePolicy` preserved). Admin manual entitlement adjustment (`+1`/`-1`) enforces reason, RBAC, and `chk_entitlement_ledger_balance`. |
| 14 | **City/zone isolation (IDOR prevention)** | Partial (`bookingsRouter`/`contractsRouter`) | Noida `city_manager` cannot view, renew, stop, allocate invoice, generate jobs, or edit roster for Varanasi customers/contracts/staff (`403 ORG_SCOPE_DENIED`), including on `GET /api/v1/finance/receivables`, `/payments/:id/allocate`, and all B5 renewal/roster routes. |
| 15 | **Staff monthly roster & Wednesday substitution** | None for DCC job gen; B4 payroll reads `staff_weekly_off_schedules` | Staff `STF01` assigned Thursday off (not Wednesday!) via approved monthly roster; `STF02` has Wednesday off. On Wednesday: `STF01` gets DCC jobs generated & present attendance counts; `STF02` gets no jobs unless `route_temp_assignments` cover is active (which attributes job to cover staff). Approved mid-month swap updates Attendance, DCC Job Gen, and B4 Payroll identically. |
| 16 | **Historical December (`dcc_dec_prod_2026_12_21`) compatibility** | `dcc_dec_backfill.js` postcheck | Seed Dec 2026 fixture (`890` historical jobs, `44` active bookings with `bookings.start_date = 2026-12-01` & `due_amount > 0`). Initialize B5 renewal cutover on `2027-01-01`: historical `bookings.start_date` and Dec `dcc_daily_jobs` (`completed`/`missed`/`cna`) remain 100% unaltered, historical `completed` jobs trigger `0` ledger deductions, and Dec due balance stays visible alongside Jan renewal invoice. |
| 17 | **Full transaction rollback** | Partial (`test_phase6`, `test_b4`) | Simulate failure inside PG transaction at step 4 of renewal (e.g., invoice insert DB error) and inside `stopRenewal` and `punchDccJob`: verify `contracts`, `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger`, `invoices`, `dcc_daily_jobs`, `audit_logs` are 100% rolled back with zero orphan rows. |

---

## 16. Missing Architecture Capabilities

Summary of missing primitives between today's system and B5 readiness:
1. **PostgreSQL DCC Contract Auto-Initialization / Migration Bridge:** Live DCC runs on `bookings`, while B5 renewal/invoicing/entitlements rely on `contracts` + `entitlement_accounts` + `invoices`. There is no unified contract-backed DCC creation flow or Dec-2026->Jan-2027 cutover bridge.
2. **Anniversary Date Engine in SQL/Backend PG (`computeAnniversaryCycleRange`):** `dccRecurrenceService.js` has in-memory anniversary logic, but `server.js`, `bookingsRepo.js`, `contractsPgRepo.js`, and `dccService.js` do not use anniversary-day preservation (`28/29/30/31` clamping).
3. **Scheduled Renewal & Cycle-Expiry Orchestrator (`jobRunnerService`):** No background runner evaluates `renewal_due`, generates advance invoices in advance (`N` days before anniversary), activates queued renewals on cycle start, or lapses unused `entitlement_accounts` at `23:59`/`00:05 IST` cycle rollover.
4. **Renewal Ledger / Audit History (`contract_renewal_runs`):** No persisted execution/retry/failure history table per cycle.
5. **Reversible Stop-Renewal Workflow (`auto_renew = false` + Stop Metadata):** Missing persisted stop fields (`reason`, `effective_date`, `actor`, `source`) distinguishing end-of-cycle non-renewal from immediate cancellation.
6. **Transactional DCC Entitlement Hook:** `dccDailyJobsRepo` and `catalogueEntitlementsPgRepo` do not link `dcc_daily_jobs` completions/reversals to `entitlement_accounts(26)` / `entitlement_ledger`.
7. **Unified Receivables & Allocation Bridge:** `payment_allocations.booking_id NOT NULL` + disconnected `paymentService.js` vs `financeGstPgRepo.js` prevents end-to-end payment allocation against renewal `invoices`.
8. **Authoritative Staff Monthly Roster System & Company Policy:** No DB table/API/UI for monthly staff weekly-off plans, approved swaps, or BU/City default weekly-off policy consumed uniformly by Attendance, DCC Job Gen, and Payroll.

---

## 17. Recommended B5 Implementation Architecture

To preserve B1–B4 stability and historical Dec 2026 compatibility while delivering all approved business rules, B5 should standardize **PG-canonical Contract + Entitlement + Invoice execution** for all DCC subscriptions going forward:

1. **Single Authoritative DCC Lifecycle Entity (`contracts` linked via `bookings.contract_id`):**
   - Every new DCC booking and every migrated live Dec 2026 DCC booking at B5 cutover receives a canonical `contracts` row (`contract_type = 'dcc'`), preserving `bookings.contract_id` for backwards compatibility with `route_stops`, `dcc_daily_jobs`, and `BookingsPage.jsx`.
   - `anniversary_day` (`1..31`), `cycle_number` (`1, 2, ...`), `auto_renew` (default `true`), and `renewal_advance_days` (default `5` or configurable per BU policy) live directly on `contracts`.
   - Calendar cycle computation is centralized in one pure IST utility (`services/cycleCalendarService.js`) used by both `contractsPgRepo` and `dccRecurrenceService`:
     - Cycle `k` starting on `start_date` with preserved `anniversary_day` ends on `min(day = anniversary_day - 1 of next month, last_day_of_next_month)`? Careful — verify exact standard anniversary math: e.g., Start `2026-12-01` -> Cycle 1 `2026-12-01 .. 2026-12-31`, Cycle 2 starts `2027-01-01`; Start `2026-12-15` -> Cycle 1 `2026-12-15 .. 2027-01-14`, Cycle 2 starts `2027-01-15`; Start `2027-01-31` (`anniversary_day = 31`) -> Cycle 1 `2027-01-31 .. 2027-02-28` (`2027-02-29` in leap year), Cycle 2 starts `2027-03-01 .. 2027-03-30` (or `2027-02-28` -> next cycle starts `2027-03-01` / `31` per owner sign-off on edge-day `31` -> Feb `28` vs `Mar 1`; owner must explicitly approve exact end-date rule for `Jan 30/31 -> Feb -> Mar` before coding!).

2. **Two-Phase Advance Renewal Pipeline:**
   - **Stage A — Pre-Anniversary Renewal & Advance Invoice Generation (`T - advanceDays` before `end_date`):**
     - Scheduled cron (`05:10 IST` + catch-up) & idempotent admin trigger evaluate `active` DCC contracts where `auto_renew = true` and `renewed_to_contract_id IS NULL`.
     - Computes server-authoritative quote via `pricingService.calculateQuote` using **current published `package_version`** + preserved superadmin `manualDiscount` (if explicitly configured as recurring or new cycle adjustment per B3 `ratePolicy`) + BU `gst_tax_policies` (respecting `CWP_GST_IN_QUOTES` / `tax_display_mode`).
     - In one ACID TX: creates child `contracts` row (`status = 'renewal_pending'`, `start_date = prev.end_date + 1`, `cycle_number = prev.cycle_number + 1`), creates `purchase_snapshots`, issues **advance `invoices` row** (`doc_type = 'tax_invoice'` or configured proforma/advance invoice mode with `due_date = child.start_date`, `billing_trigger = 'periodic_contract'`), records `financial_ledger_entries('contract_charge')`, logs `contract_renewal_runs`, and sets `parent.renewed_to_contract_id = child.id` (or tracks via `renewal_runs` so parent stays `'active'` until cycle end!).
     - **Important nuance:** Keeping `parent.status = 'active'` until `parent.end_date` while `child.status = 'renewal_pending'` ensures `route_stops` and daily cleaning during days `T - 5 .. T` remain bound to the active parent contract!
   - **Stage B — Cycle Rollover & Lapse (`00:05 IST` / `05:00 IST` on `newStart = prev.end_date + 1`):**
     - In one ACID TX per contract:
       1. Expire old cycle's `entitlement_accounts` (`remaining_qty -> expired_qty`, `status -> 'expired'`, `entitlement_ledger('expire')`).
       2. Transition `parent.status -> 'renewed'`.
       3. Activate `child.status -> 'active'`, issue `entitlement_accounts` (`entitlement_kind = 'dcc_daily'`, `purchased_qty = 26`, `valid_from = child.start_date`, `valid_to = child.end_date`, `status = 'active'`, `entitlement_ledger('purchase', +26)`).
       4. Re-link `route_stops.booking_id` / `contract_id` (and `bookings.contract_id` or linked renewal booking row if `bookings` continues as the operational stop anchor) seamlessly — **regardless of whether the child invoice is `unpaid`, `partially_paid`, or `paid`** (Rule **7.3**!).

3. **Transactional Entitlement Consumption & 26-Clean Cap:**
   - Wire `dccDailyJobsRepo.punchDccJob` & `updateStatusByAdmin` into `catalogueEntitlementsPgRepo`:
     - Completing a DCC job (`status = 'completed'`) atomically locks `entitlement_accounts` (`FOR UPDATE`), verifies `status = 'active'`, `job_date BETWEEN valid_from AND valid_to`, and `remaining_qty >= 1`, and writes `entitlement_ledger('consume', -1, execution_reference = job.id)`.
     - Photo retakes on an already `'completed'` job skip ledger mutation.
     - Admin reverting `completed -> missed | car_not_available | customer_skipped` within the active cycle reverses `+1` (`entitlement_ledger('reverse')`); post-expiry reversals require explicit Admin adjustment (`'adjust'`) rather than reopening an expired cycle.
     - Fix `applyEntitlementEvent` `'expire'` status bug (`'expired'`, not `'exhausted'`).

4. **Unified Receivables & Manual Payments:**
   - Make `payment_allocations.booking_id` **nullable** (with `CHECK (booking_id IS NOT NULL OR invoice_id IS NOT NULL OR contract_id IS NOT NULL)`).
   - Route both `FinancePage.jsx` and `/api/v1/finance` through one shared PG service so allocating a verified manual payment to a contract/renewal `invoice` updates `invoices`, inserts `payment_allocations`, writes `financial_ledger_entries`, and recalculates `bookings.paid_amount`/`due_amount` when linked! Fix `financeGstPgRepo.billContractPg` nested-TX bug.

5. **Authoritative Monthly Staff Roster:**
   - Add `workforce_policies` (BU/City default weekly-off preference) + `staff_monthly_roster_days` (or structured monthly planned roster table with `draft | approved` + swap audit) that `attendanceDayClassifier`, `dccDailyJobsRepo.generateForDate`, and `workforcePayrollPgRepo.calculatePayrollRunPg` all query as the single source of truth.

---

## 18. Proposed Database Changes *(Documentation Only — Zero Migrations Created)*

All items below are **Recommendations** requiring owner review and migration approval after `B5-A`:

1. **`public.contracts` Additions:**
   - `anniversary_day SMALLINT NULL CHECK (anniversary_day BETWEEN 1 AND 31)`
   - `cycle_number INTEGER NOT NULL DEFAULT 1 CHECK (cycle_number >= 1)`
   - `auto_renew BOOLEAN NOT NULL DEFAULT TRUE`
   - `renewal_advance_days INTEGER NOT NULL DEFAULT 5 CHECK (renewal_advance_days BETWEEN 0 AND 28)`
   - `renewal_stopped_at TIMESTAMPTZ NULL`, `renewal_stopped_by VARCHAR(100) NULL`, `renewal_stop_reason TEXT NULL`, `renewal_stop_source VARCHAR(20) NULL CHECK (renewal_stop_source IN ('customer','admin'))`, `effective_stop_date DATE NULL`
   - Constraints:
     - `uq_contracts_parent_active UNIQUE (parent_contract_id) WHERE parent_contract_id IS NOT NULL AND status <> 'cancelled'`
     - `uq_contracts_active_dcc_asset UNIQUE (asset_id) WHERE contract_type = 'dcc' AND status IN ('active','renewal_pending')` *(Wait: use `status = 'active'` so `'renewal_pending'` child can coexist with active parent during pre-anniversary days!)*
2. **New Table `public.contract_renewal_runs`:**
   - `id UUID PK`, `parent_contract_id UUID NOT NULL REFERENCES contracts(id)`, `child_contract_id UUID NULL REFERENCES contracts(id)`, `cycle_number INTEGER NOT NULL`, `scheduled_for_date DATE NOT NULL`, `billing_cycle_start DATE NOT NULL`, `billing_cycle_end DATE NOT NULL`, `invoice_id UUID NULL REFERENCES invoices(id)`, `status VARCHAR(30) CHECK (status IN ('pending','invoice_generated','activated','skipped_stopped','failed','cancelled'))`, `failure_code VARCHAR(60)`, `failure_message TEXT`, `retry_count INTEGER NOT NULL DEFAULT 0`, `idempotency_key VARCHAR(160) UNIQUE`, `created_at TIMESTAMPTZ`, `updated_at TIMESTAMPTZ`.
   - `UNIQUE (parent_contract_id, cycle_number)`.
3. **`public.entitlement_accounts` & `public.entitlement_ledger` Additions:**
   - Add `contract_id UUID NULL REFERENCES contracts(id) ON DELETE RESTRICT`, `booking_id UUID NULL REFERENCES bookings(id) ON DELETE SET NULL`, `cycle_number INTEGER NULL`, `business_unit_id UUID NULL REFERENCES business_units(id)`, `city_id UUID NULL REFERENCES cities(id)`.
   - Index/Unique: `uq_entitlement_account_contract_cycle UNIQUE (contract_id, cycle_number, entitlement_kind, COALESCE(vehicle_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE contract_id IS NOT NULL AND status <> 'cancelled'`.
   - `entitlement_ledger`: `uq_entitlement_ledger_consume_exec UNIQUE (entitlement_account_id, execution_reference) WHERE entry_type = 'consume' AND execution_reference IS NOT NULL`.
4. **`public.dcc_daily_jobs` Additions & Constraint Fix:**
   - Add `contract_id UUID NULL REFERENCES contracts(id)`, `entitlement_account_id UUID NULL REFERENCES entitlement_accounts(id)`.
   - Update `dcc_daily_jobs_status_check` to include `'customer_skipped'` (`['auto_generated', 'completed', 'car_not_available', 'customer_skipped', 'missed']`), matching `dccDailyJobsRepo.updateStatusByAdmin:604`.
5. **`public.invoices` & `public.payment_allocations` Fixes:**
   - `invoices`: add `billing_cycle_start DATE NULL`, `billing_cycle_end DATE NULL`, `cycle_number INTEGER NULL`; add `uq_invoices_contract_cycle_active UNIQUE (contract_id, billing_cycle_start, billing_cycle_end, doc_type) WHERE contract_id IS NOT NULL AND status <> 'cancelled'`.
   - `payment_allocations`: `ALTER COLUMN booking_id DROP NOT NULL`; add `CHECK (booking_id IS NOT NULL OR invoice_id IS NOT NULL OR contract_id IS NOT NULL)`; add index `idx_payment_allocations_invoice ON payment_allocations(invoice_id) WHERE status = 'active'`.
6. **`public.bookings` Additions (Backwards Compatibility):**
   - `bookings_status_check`: optionally allow `'paused'` or keep operational pause mapped via `contracts.status = 'on_hold'|'suspended'`; add `auto_renew BOOLEAN`, `stopped_at`, `stopped_reason`, `stopped_by`, `stopped_source` if `bookings` remains dual-queried during transition.
7. **Workforce Roster Tables (`workforce_policies` + `staff_monthly_roster_days`):**
   - `public.workforce_policies`: `id UUID PK`, `business_unit_id UUID NOT NULL REFERENCES business_units(id)`, `city_id UUID NULL REFERENCES cities(id)`, `default_weekly_off_days JSONB NOT NULL DEFAULT '[0]'`, `effective_from DATE`, `updated_by`, `updated_at`, `UNIQUE (business_unit_id, COALESCE(city_id, '00000000-...'::uuid))`.
   - `public.staff_monthly_rosters`: `id UUID PK`, `staff_id UUID NOT NULL REFERENCES staff(id)`, `business_unit_id UUID NOT NULL`, `city_id UUID NULL`, `roster_month CHAR(7) NOT NULL` (`YYYY-MM`), `status VARCHAR(20) CHECK (status IN ('draft','approved','locked'))`, `approved_by`, `approved_at`, `UNIQUE (staff_id, roster_month)`.
   - `public.staff_roster_days`: `id UUID PK`, `roster_id UUID NOT NULL REFERENCES staff_monthly_rosters(id) ON DELETE CASCADE`, `staff_id UUID NOT NULL REFERENCES staff(id)`, `roster_date DATE NOT NULL`, `day_type VARCHAR(20) CHECK (day_type IN ('working','weekly_off','holiday'))`, `is_override BOOLEAN DEFAULT FALSE`, `swapped_with_date DATE NULL`, `reason TEXT NULL`, `approved_by VARCHAR(100)`, `UNIQUE (staff_id, roster_date)`.
   - Append-only `public.staff_roster_audit_events` for off-day edits & rescheduling.

---

## 19. Proposed API Contracts

All `/api/v1/*` routes enforce D-17 RBAC + BU/City/Zone scope + `Idempotency-Key` + `CWP_V1_PG_GUARD`:

| Endpoint | Method | Role / Permission | Request Body / Query | Response / Semantics |
|---|---|---|---|---|
| `/api/v1/contracts/:id/stop-renewal` | `POST` | `ops.contracts.manage` (or customer self-scope) | `{ stopSource: 'customer'\|'admin', effectiveMode: 'end_of_cycle'\|'immediate', reason, idempotencyKey }` | Sets `auto_renew=false` + stop metadata (`end_of_cycle`) or cancels immediately (`immediate`); cancels unactivated child/draft future invoice; returns updated contract & audit event. Requires non-empty `reason`. |
| `/api/v1/contracts/:id/resume-renewal` | `POST` | `ops.contracts.manage` | `{ reason, idempotencyKey }` | Re-enables `auto_renew = true` if contract is still `active` before `end_date`. |
| `/api/v1/contracts/:id/renew` *(fix existing)* | `POST` | `ops.contracts.manage` | `{ mode: 'advance_schedule'\|'activate_now', startDate?, manualDiscount?: { amount, reason }, idempotencyKey }` | Calls `pricingService.calculateQuote` on latest published `package_version`; requires superadmin for `manualDiscount`; creates child contract + `purchase_snapshot` + `entitlement_accounts(26)` (when activated) + advance `invoice`; returns `409` if `auto_renew=false` or already renewed (`unless admin force override`). |
| `/api/v1/contracts/:id/renewals` | `GET` | `ops.contracts.read` | — | Returns full renewal chain (`contracts` ancestors/descendants), `contract_renewal_runs`, `invoices` per cycle, `entitlement_accounts` + consumed/lapsed counts. |
| `/api/v1/contracts/renewals/run` | `POST` | `ops.contracts.manage` (superadmin / BU admin) | `{ asOfDate?, businessUnitId?, dryRun?: boolean }` | Runs idempotent batch renewal generation + cycle rollover + entitlement expiry within BU scope (same engine called by IST cron). |
| `/api/v1/entitlements/:id/adjust` | `POST` | `ops.contracts.manage` (superadmin / BU admin) | `{ deltaQty: int, reason, idempotencyKey }` | Audited `entitlement_ledger('adjust')` on active account (`remaining_qty + deltaQty >= 0`); requires reason. |
| `/api/v1/customers/:id/dues` | `GET` | `finance.ar.view` (or customer self-scope) | `{ businessUnitId? }` | Unified customer AR summary: unpaid/partially-paid/overdue `invoices` + legacy unpaid `bookings`, total outstanding balance, service-continuity status (`continues`). |
| `/api/v1/finance/payments/:id/allocate` *(fix existing)* | `POST` | `finance.payment.record` | `{ allocations: [{ invoiceId?, contractId?, bookingId?, amount }], idempotencyKey }` | Enforces BU access; supports invoice-only / contract-only allocations without requiring `bookingId`; locks `payments` + `invoices` + `bookings`; syncs both `invoices` & linked `bookings`. |
| `/api/v1/workforce/policies/weekly-off` | `GET`/`PUT` | `workforce.compensation.manage` / `staff.manage` | `{ businessUnitId, cityId?, defaultWeeklyOffDays: number[], reason }` | Reads/updates company/BU default weekly-off preference. |
| `/api/v1/workforce/rosters` & `/api/v1/workforce/rosters/:staffId/swap` | `GET`/`POST`/`PUT` | `staff.manage` / `workforce.attendance.override` | `{ staffId, month: 'YYYY-MM', days: [{ date, dayType }], status: 'draft'\|'approved', reason }` / `{ fromOffDate, toOffDate, reason }` | Creates/approves monthly staff roster in `staff_monthly_rosters` & `staff_roster_days`; audit logs swaps; reconciles future `auto_generated` `dcc_daily_jobs` & unassigned route alerts. |
| `/api/v1/dcc/cutover-prefill-preview` & `/execute` | `POST` | `superadmin` | `{ cutoverDate: '2027-01-01', dryRun: boolean }` | Dry-run & idempotent migration helper bridging Dec 2026 active `bookings` into B5 `contracts` starting at next cycle without modifying pre-cutover history. |

---

## 20. Proposed UI Workflow Changes *(Design Specification Only)*

### Admin React (`admin-react/`)
1. **`ContractsPage.jsx` + `CustomerProfileDrawer.jsx`:**
   - Wire Tab 1 & Customer Profile to canonical `contracts` + `entitlement_accounts` + `invoices`.
   - Display **Cycle Strip**: `Cycle #N (DD MMM – DD MMM) · Anniversary Day D · Entitlements: Completed / 26 Remaining (Lapses on end_date) · Auto-Renew: ON/STOPPED`.
   - Display **Financial Badge**: `Paid / Partially Paid / Unpaid · ₹X Outstanding` alongside `"Service Continues (Rule 7.3)"` notice when dues exist.
   - Add **Stop Auto-Renewal** modal (`Customer Request` vs `Admin Decision`, `End of Current Cycle` vs `Immediate Cancel`, mandatory `Reason`) + **Manual Renew Now / Discount Quote Preview** modal (showing current published rate, GST breakdown, inclusive/exclusive display mode, and superadmin-gated `Manual Discount` input with reason).
   - Add **Renewal History & Entitlement Lapse Audit** timeline tab inside contract detail drawer.
2. **`FinancePage.jsx`:**
   - Fix `billContractForm.docType` default from `'non_tax_receipt'` to `'tax_invoice'` (or `'advance_receipt'`).
   - Upgrade Payment Recording & Allocation drawer to list both **unpaid `invoices` (including monthly DCC renewals)** and legacy `bookings` under a unified Customer Outstanding Dues view.
   - Add `"DCC Renewal Invoices & Overdue"` filter view (`unpaid`, `partially_paid`, `overdue`).
3. **`StaffPage.jsx` / New Roster Sub-tab (`MonthlyRosterPanel`):**
   - Replace static single-day `weeklyOff` string dependency with **Monthly Staff Roster Calendar** per BU/City: seeds from company default weekly-off policy, allows per-staff planned weekly off days, Approve Monthly Roster action, and Mid-Month Off-Swap modal (with mandatory reason + route coverage prompt via `route_temp_assignments`).
4. **`OperationsPage.jsx` & `RoutesPage.jsx`:**
   - Show each vehicle's `X / 26` cycle progress + `"Off-Roster / Cover Assigned"` badge when the primary cleaner has an approved weekly off today.

### Staff React (`staff-react/`)
1. **`TodayPage.jsx` & `AttendancePage.jsx`:**
   - Consume resolved monthly roster from `/api/v1/workforce/me/today` so staff see their actual approved weekly-off dates for the month (not a stale static string).
2. **`JobsPage.jsx`:**
   - Show non-financial cycle indicator only if relevant (`Cycle ends DD MMM` or cover badge); never block jobs on unpaid customer dues; handle server response `ENTITLEMENT_EXHAUSTED` / `CYCLE_EXPIRED` cleanly in offline sync error UI (`syncEngine`).

---

## 21. Implementation Sequence and Dependencies

Execute in strict gated sub-phases (`B5-B`..`B5-F`), each verified on DB-DEV (`ep-mute-breeze-bi93y919`) before production rollout:

1. **B5-B — Foundation Fixes & Schema Migration (`071`):**
   - Resolve `.env` DB-DEV credentials (`ep-mute-breeze-bi93y919`) and fix stale tests (`test_dcc_core_operations_qa.js`, `test_dcc_route_booking_sync_qa.js`).
   - Apply additive migration `071_b5_dcc_renewal_entitlement_roster.sql` (contract renewal/stop metadata, `contract_renewal_runs`, `entitlement_accounts.contract_id`/`cycle_number` + unique indexes, `dcc_daily_jobs` `customer_skipped` + `contract_id`, `payment_allocations.booking_id DROP NOT NULL`, `workforce_policies` + `staff_monthly_rosters` + `staff_roster_days`).
   - Fix P0 pre-existing bugs: `applyEntitlementEvent` `'expired'` status + `valid_to` check; `billContractPg` single TX; `payment_allocations` nullable `booking_id`; missing org-scope checks on `financeRouter`, `bookingsRouter`, `server.js`.
2. **B5-C — Authoritative Monthly Roster & Job-Gen Alignment:**
   - Build `/api/v1/workforce/policies/weekly-off` + `/api/v1/workforce/rosters*` + Admin Monthly Roster UI.
   - Update `attendanceDayClassifier` / `workforcePayrollPgRepo` / `dccDailyJobsRepo.generateForDate` + Staff `/me/today` to read `staff_roster_days` (with fallback to `staff_weekly_off_schedules` -> `workforce_policies` -> `staff.weekly_off`).
3. **B5-D — DCC Cycle, Entitlements, Renewal Engine & Advance Invoicing:**
   - Implement `services/cycleCalendarService.js` (`28/29/30/31` anniversary math).
   - Upgrade `contractsPgRepo` (`create+activate` atomicity, `renewContract` with B3 `pricingService.calculateQuote` + `purchase_snapshots` + `entitlement_accounts(26)` + `financeGstPgRepo.issueInvoice`), `stopRenewal`, `expireElapsedCycles`.
   - Wire `dccDailyJobsRepo.punchDccJob` & `updateStatusByAdmin` to `entitlement_ledger` (`consume`/`reverse`).
   - Wire `server.js` IST schedulers (`05:00`/`05:10` IST renewal/rollover/lapse/job-gen).
4. **B5-E — Unified Finance & Admin/Staff React UI Integration:**
   - Unify `FinancePage.jsx` + `paymentService.js` + `financeRouter.js` around `invoices` + `bookings`.
   - Update `ContractsPage.jsx`, `CustomerProfileDrawer.jsx`, `BookingsPage.jsx`, `OperationsPage.jsx`, `StaffPage.jsx`, `staff-react/`.
5. **B5-F — Dec 2026 Production Cutover Dry-Run & Verification:**
   - Run full 17-scenario B5 test matrix on DB-DEV + Playwright Admin/Staff E2E + rehearsal dry-run of Dec 2026 -> Jan 2027 contract cutover script (preserving `dcc_dec_prod_2026_12_21` untouched).

---

## 22. Risks and Rollback Strategy

| Risk | Mitigation | Rollback Strategy |
|---|---|---|
| **Edge-case anniversary math disagreement (`Jan 30/31` -> Feb -> Mar)** | Get owner sign-off on exact anniversary calendar table during specification approval before `B5-D`. | Pure logic encapsulated in `cycleCalendarService.js`; configurable feature flag; pre-rollout dry-run previews `next_cycle_start`/`end_date` before committing. |
| **Existing active `bookings` without `contracts` (44 Prod DCC vehicles)** | Explicit idempotent cutover script initializes Cycle 1/2 `contracts` from next billing date without altering Dec `bookings.start_date` or `dcc_daily_jobs`. | Cutover script writes pre-cutover before-values snapshot table + `cutover_batch_id` so newly created draft/pending contracts can be cleanly deleted/cancelled without touching historical `bookings` or `dcc_daily_jobs`. |
| **Double invoicing or double entitlement consumption in rollout** | Enforce DB `UNIQUE` constraints (`uq_invoices_contract_cycle_active`, `uq_entitlement_ledger_consume_exec`, `contract_renewal_runs`) + feature flags (`CWP_B5_AUTO_RENEW_ENABLED`, `CWP_B5_DCC_ENTITLEMENTS_ENFORCED`) initially defaulted OFF for staged enablement. | Toggle feature flags OFF to fall back safely to manual review; void unallocated draft/issued cycle invoices via compensating `credit_note` / `cancelled` status (never hard-deleting financial audit rows). |
| **Cleaner weekly-off change breaks daily route expectations** | Route Roster panel prompts admin to assign `route_temp_assignments` cover when a cleaner's off-day falls on an active route day. | Keep `staff_weekly_off_schedules` backward fallback intact during transition; revert roster status to `draft` or assign immediate temporary route cover. |
| **Financial drift between `bookings.due_amount` and `invoices.outstanding_balance`** | Reconcile both inside single TX via `payment_allocations` linking both `invoice_id` and `booking_id`. | Automated reconciliation query (`/api/v1/finance/reconcile`) detects any mismatch immediately; compensating ledger entries repair imbalances without mutating historical entries. |

---

## 23. Acceptance Criteria

B5 implementation may be marked **Complete** only when ALL criteria below pass on DB-DEV and Production-mirror dry-run:
1. All **17 scenarios** in Section 15.2 pass against real PostgreSQL DB-DEV (`ep-mute-breeze-bi93y919`) with zero skipped/relaxed assertions, alongside existing B1–B4, Phase 8 Admin, and Phase 9 Staff Playwright E2E suites.
2. All stale QA tests (`test_dcc_core_operations_qa.js`, `test_dcc_route_booking_sync_qa.js`) are reconciled or replaced, and `npm test` exits `0`.
3. Concurrent stress tests prove zero duplicate `contracts`, zero duplicate `invoices`, zero duplicate `entitlement_accounts`, and zero duplicate `entitlement_ledger` `'consume'` rows across simultaneous API + cron triggers.
4. Dec 2026 historical backfill reconciliation checks verify `0` altered `dcc_daily_jobs` rows (`job_date < cutover_date`), `0` mutated `bookings.start_date` values on Dec bookings, and preserved `dcc_backfill_*_before_values` tables.
5. `invoices` GST math, `chk_invoice_receivable_invariant`, `chk_entitlement_ledger_balance`, and D-17 BU/City/Zone isolation hold 100% across Admin React and Staff React flows, including continued service delivery during unpaid/partially paid renewal cycles.
6. Admin can author/approve monthly staff weekly-off rosters (non-Wednesday allowed), and Attendance, DCC daily job generation, and B4 Payroll consume that exact same authoritative schedule.

---

## Final Verdict

**`B5 NOT READY — CRITICAL GAPS`**

**Rationale:** While strong domain specifications and in-memory prototypes exist from Phases 3–7 and solid foundations were merged in B1–B4, **PostgreSQL runtime wiring for B5 does not yet exist** and **7 P0 blockers** prevent direct implementation without prior specification sign-off and foundational fixes:
1. Live DCC runs on legacy `bookings`/`dcc_daily_jobs` with `0` `entitlement_accounts` / `invoices` integration.
2. `contractsPgRepo.renewContract` produces 1-day overlapping contracts without re-pricing, entitlements, invoicing, or parent lapse.
3. `catalogueEntitlementsPgRepo.applyEntitlementEvent` mis-marks expired accounts as `'exhausted'`, skips cycle-date checks, and excludes `dcc`.
4. `payment_allocations.booking_id NOT NULL`, `financeGstPgRepo.billContractPg` split-TX bug, and disconnected `FinancePage.jsx` prevent invoice-backed DCC billing/payments.
5. Missing `'stopped'` / `auto_renew` lifecycle state & end-of-cycle stop controls across `contracts` and `bookings`.
6. Missing monthly staff weekly-off roster authoring/policy APIs & UI, and `dccDailyJobsRepo.generateForDate` completely ignoring weekly offs.
7. Pre-existing org-scope IDOR holes on receivables/allocations/calendar/legacy stop actions and stale `.env` / test-suite drift.

> **Action Required Before Coding:** Owner review and approval of (a) this audit & Section 17–21 plan, (b) exact Jan 30/31 -> Feb -> Mar anniversary boundary rule, (c) Dec 2026 -> Jan 2027 existing-customer B5 cutover plan, and (d) restoration of valid `DB_DEV_DATABASE_URL` (`ep-mute-breeze-bi93y919`) in `.env` for B5-B implementation & testing.
