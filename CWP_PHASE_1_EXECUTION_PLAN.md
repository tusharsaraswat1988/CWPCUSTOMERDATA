# CWP Phase 1 Execution Plan — Immediate Critical Fixes

**Target Scope:** Security, Financial Integrity, Historical Data Immutability & Core Operational Reliability  
**Audit Date (`Asia/Kolkata`):** `2026-12-17`  
**Execution Status:** **PLANNING ONLY — DO NOT START IMPLEMENTATION UNTIL OWNER SIGN-OFF**  

> **Phase 1 Environment Pre-Condition (Zero Prod Risk):**  
> Before executing any PG-backed integration test in Phase 1, confirm local `d:\cwp customer data app\.env` points to a fresh **Development Neon Branch** cloned from `ep-round-glitter-bias6ik4` (migrations `001–058`), **not** the stale `046` branch (`ep-wild-wave-b3b9l7xf`) and **never** frozen DB-A (`ep-gentle-flower-aoym4u09`) or live production DB-B directly.

---

## Phase 1 Summary Table (`P1-01`–`P1-10`)

| Task ID | Gap(s) | Focus Area | Execution Category | DB Write Required? |
|---|---|---|---|---|
| `P1-01` | `GAP-001` | Close D-17 RBAC bypasses on `POST /api` (`ACTION_POLICY` + `server.js`) & `/api/v1/finance` | Category A (Code-Only) | **No** |
| `P1-02` | `GAP-002` | Stop `catalogRepo.savePackage` mutating historical `bookings` & `booking_consumables` | Category A (Code-Only) | **No** |
| `P1-03` | `GAP-006` | Replace hard `DELETE` on `services`/`addons` with soft retirement (`is_active = FALSE`) | Category A (Code-Only) | **No** |
| `P1-04` | `GAP-003` | Wire `/api/v1/catalogue/pricing/quote` to PG (`052`) & strip `unitPrice` from `PricingPackagesPage` | Category A (Code-Only) | **No** (reads existing `052` tables) |
| `P1-05` | `GAP-004` | Fix Payroll PG bugs (`listCompensationConfigs`, D-09 fields, BU UUID selector, permissions, `usePg` run lifecycle) | Category A (Code-Only) | **Dev E2E writes to existing `056` tables only** |
| `P1-06` | `GAP-005` | Wire `usePg` onto remaining `financeRouter.js` mutations (`credit-note`, `write-off`, `allocations/:id/reverse`, `refunds/:id/approve|process`, `billing/contract`) | Category A (Code-Only) | **Dev E2E writes to existing `055` tables only** |
| `P1-07` | `GAP-007` | Enforce mandatory override reason, clear `completed_at` on reset & write `audit_logs` on DCC status override | Category A (Code-Only) | **Dev E2E writes to existing `dcc_daily_jobs` + `audit_logs`** |
| `P1-08` | `GAP-012` | Build Admin Manual Non-DCC Job Override UI (`OperationsPage.jsx`), enforce mandatory reason, distinct `overrideActor` audit, duplicate lock & Reopen flow | Category A (Code-Only) | **Dev E2E writes to existing `service_jobs` + `audit_logs`** |
| `P1-09` | `GAP-011` | Fix `StaffPage.jsx` `d?.logs` mismatch so Admin `Attendance & Exceptions` displays check-in/out logs | Category A (Code-Only) | **No** |
| `P1-10` | `GAP-010` | Re-point local `.env` to `058` Dev Neon branch; produce owner sign-off pack for `OBS-Q1-LEG` & `OPS-P1C-PIN` | Category B (Dev Env) + Category C (Approval Pack Only) | **No Prod DB Write** |

---

## Detailed Task Specifications

### `P1-01` — Server-Side D-17 Authorization Enforcement Across `POST /api` & `/api/v1/finance` (`GAP-001`)
- **Priority:** `P0 — Security`
- **Exact Files:**
  - `services/securityPolicyService.js` (`register(...)` lines `262–328`, `enforceActionPolicy`)
  - `services/orgScopeService.js` (`D17_ROLE_PERMISSIONS`, `evaluatePermission`)
  - `server.js` (`POST /api` dispatcher, lines `4461` `adminUpdateAttendanceStatus`, `5596` `deleteStaffMember`, `7803–8003` Catalogue, `9603–9701` Finance `verifyStaffPayment`/`allocatePayment`/`correctOrReversePayment`, `10254–10450` Routes, `11002+` Deletes, Leads actions)
  - `routes/v1/financeRouter.js` (`L343` `write-off`, `L713` `POST /refunds`, `L747` `refunds/:id/process` — currently checking read-only `finance.ar.view`!)
- **APIs:** `POST /api` (all ~50 currently unguarded admin mutations in `ACTION_POLICY`), `POST /api/v1/finance/invoices/:id/write-off`, `POST /api/v1/finance/refunds`, `POST /api/v1/finance/refunds/:id/process`
- **DB Objects:** `public.admin_sessions`, `public.admin_role_assignments` (read-only lookup)
- **Dependencies:** None
- **Risk:** Medium — roles that previously accessed actions implicitly via `actor: 'admin'` will now strictly receive `403`. Must validate against approved D-17 matrix before rollout.
- **Database Write Required:** **No**
- **Test Cases:**
  1. `supervisor` / `city_manager` calling `verifyStaffPayment`, `allocatePayment`, `correctOrReversePayment` -> `403 ROLE_PERMISSION_DENIED`.
  2. `supervisor` calling `deleteStaffMember`, `saveService`, `deleteService`, `savePackage`, `saveLead`, `convertLead` -> `403`.
  3. `city_manager` with read-only `finance.ar.view` calling `/api/v1/finance/invoices/:id/write-off` or `/refunds` -> `403` (must require write permission).
  4. `superadmin` & properly scoped `finance_admin` / `business_unit_admin` succeed with `200`/`201`.
- **Acceptance Criteria:** Zero admin mutation endpoints in `ACTION_POLICY` or `financeRouter.js` allow privilege escalation beyond `D17_ROLE_PERMISSIONS`; `test_phase2_d17_rbac.js` + new `POST /api` RBAC regression suite pass 100%.

---

### `P1-02` — Stop Historical Booking & Entitlement Mutation on Package Edit (`GAP-002`)
- **Priority:** `P0 — Financial & Historical Data Integrity`
- **Exact Files:**
  - `db/repositories/catalogRepo.js` (`savePackage` lines `199–345`, specifically remove lines `292–331` mutating `public.booking_consumables` & `public.bookings`)
  - `services/catalogService.js` / `server.js:7823`
- **APIs:** `POST /api` (`savePackage`)
- **DB Objects:** `public.packages`, `public.package_items`, `public.package_versions` (`052`); read-only verification on `public.booking_consumables`, `public.bookings`
- **Dependencies:** None
- **Risk:** Low — eliminates silent corruption of active customer entitlements (`total_count`, `remaining_count`).
- **Database Write Required:** **No schema or historical backfill** (only stops future package edits from mutating existing bookings)
- **Test Cases:**
  1. Create booking with 5-visit package -> edit package visit count to 10 -> assert existing booking's `bookings.total_count`, `bookings.remaining_count`, and `booking_consumables.total_qty` remain `5`.
  2. New booking created after edit receives updated package terms (`10`).
- **Acceptance Criteria:** Editing a package in Admin never modifies `public.bookings` or `public.booking_consumables` rows of prior purchases.

---

### `P1-03` — Replace Hard `DELETE` With Soft Retirement in Catalogue (`GAP-006`)
- **Priority:** `P0 — Data Integrity`
- **Exact Files:**
  - `db/repositories/catalogRepo.js` (`deleteService` line `130`, `deleteAddon` line `522`)
  - `server.js` (`L7941` `deleteService`, `L7989` `deleteAddon`)
  - `admin-react/src/modules/CataloguePage.jsx` (confirm modal wording `Retire` vs `Delete`, show retired badge/filter)
- **APIs:** `POST /api` (`deleteService`, `deleteAddon`)
- **DB Objects:** `public.services` (`is_active`), `public.addons` (`is_active`)
- **Dependencies:** `P1-01` (`ops.bookings.manage` guard)
- **Risk:** Low — non-destructive `UPDATE ... SET is_active = FALSE`.
- **Database Write Required:** **No** (no migration needed; `is_active` columns already exist)
- **Test Cases:**
  1. Retire an active service linked to past bookings -> `UPDATE is_active = FALSE`, historical `service_jobs` & `packages` remain intact, service no longer selectable for new bookings.
  2. Repeat call on add-on -> soft-retired without SQL foreign-key crash.
- **Acceptance Criteria:** Zero `DELETE FROM public.services` or `DELETE FROM public.addons` statements remain in `catalogRepo.js`.

---

### `P1-04` — Fix Pricing Quote Simulator (`usePg` Query + Remove Client Price) (`GAP-003`)
- **Priority:** `P0 — Pricing Integrity`
- **Exact Files:**
  - `routes/v1/catalogueRouter.js` (`POST /pricing/quote` lines `181–211`)
  - `db/repositories/catalogueEntitlementsPgRepo.js` (add read helper for `service_versions`, `package_versions`, `addon_versions`, `packages`/`services`/`solar_pricing_tiers` fallback map during bridge)
  - `admin-react/src/modules/PricingPackagesPage.jsx` (`quoteMut` lines `210–268` — remove `unitPrice` payload field)
- **APIs:** `POST /api/v1/catalogue/pricing/quote`
- **DB Objects:** `public.package_versions`, `public.service_versions`, `public.addon_versions`, `public.packages`, `public.services`, `public.solar_pricing_tiers`
- **Dependencies:** None (Car Wash / Detailing / Package PG quote); `D-01/02/11/19/20` remain cleanly fail-closed when Solar/Coupon policies are unconfigured
- **Risk:** Medium — `packages` created via legacy `PricingPackagesPage` may lack `package_versions` (`052`) until Phase 2 catalogue UI cutover; quote lookup must read canonical `*_versions` first and cleanly reject unknown/unversioned prices rather than trusting client prices.
- **Database Write Required:** **No**
- **Test Cases:**
  1. Request `POST /api/v1/catalogue/pricing/quote` with `{ unitPrice: 1 }` -> rejected (`400 CLIENT_PRICE_REJECTED`).
  2. Request quote for PG `serviceVersionId` / `packageVersionId` with `vehicleSegment: '5_plus_seater'` & `cityId` -> returns deterministic server-calculated breakdown (`200`).
  3. Quote Simulator in `PricingPackagesPage.jsx` displays breakdown with zero `CLIENT_PRICE_REJECTED` error.
- **Acceptance Criteria:** Pricing Quote Simulator computes deterministic server-authoritative totals directly from PostgreSQL without submitting `unitPrice`.

---

### `P1-05` — Fix Payroll PG Bugs, D-09 Persistence, Permission Names & Run Lifecycle `usePg` (`GAP-004`)
- **Priority:** `P0 — Financial & RBAC Integrity`
- **Exact Files:**
  - `db/repositories/workforcePayrollPgRepo.js` (`listCompensationConfigs` L48-60, `createCompensationConfig` L64-100, add `getPayrollRunById`, `calculatePayrollRunPg`, `transitionPayrollRunStatusPg`, `listPayrollAuditEventsPg`, `getEffectiveCompensationRulePg`)
  - `routes/v1/payrollRouter.js` (fix permissions: `workforce.compensation.manage` on `POST /compensation-rules`, `workforce.payroll.view` on `GET`, `workforce.payroll.finalize` on `/finalize`, `workforce.payroll.settle` on `/settle`; add `usePg` + `assertPermission` on `compensation-rules/effective`, `compensation-rules/audit`, `runs/:id`, `calculate`, `submit`, `approve`, `reverse`, `runs/:id/audit`)
  - `admin-react/src/modules/PayrollPage.jsx` (`tpBuId` UUID selector loaded from `/api/v1/org/business-units` instead of `'VNS-HQ'`, `DataTable` `emptyTitle`/`keyField`, New Run modal & `Submit` button)
- **APIs:** `/api/v1/payroll/compensation-rules*`, `/api/v1/payroll/runs*`
- **DB Objects:** `public.staff_compensation_configs`, `public.payroll_runs`, `public.payroll_items`, `public.salary_settlements`, `public.payroll_audit_events`, `public.staff_attendance_logs`, `public.business_units`
- **Dependencies:** `P1-01` (D-17 consistency); D-10 fuel/proration remain intentionally disabled/fail-closed
- **Risk:** High if run calculation touches wrong attendance rows — keep D-09 & base salary strictly deterministic and gated (`fuel = 0` until `D-10`).
- **Database Write Required:** **No schema migration (`056` deployed)**; Dev DB E2E writes test rules/runs on existing `056` tables
- **Test Cases:**
  1. `GET /api/v1/payroll/compensation-rules` with no `businessUnitId` returns active rules (not `0` due to `= NULL`).
  2. `business_unit_admin` saves D-09 training policy (`cleaner` `fixed_stipend`) with real BU UUID -> persists `attendance_adjustment_rules` in PG and reloads on `GET /compensation-rules/effective` & `/audit` across server restart.
  3. `PayrollPage` loads cleanly -> creates run -> calculates -> submits -> `finance_admin` approves -> finalizes -> settles in PG -> restart preserves state and `payroll_audit_events`.
  4. `D-10` fuel/proration flags remain `Not Integrated` and unfabricated.
- **Acceptance Criteria:** Zero `VNS-HQ` UUID syntax errors; `business_unit_admin` can save D-09 rules; `finance_admin` can run `calculate -> submit -> approve -> finalize -> settle -> reverse` end-to-end in PG.

---

### `P1-06` — Wire Missing PG Handlers in `financeRouter.js` (`GAP-005`)
- **Priority:** `P0 — Financial Ledger Integrity`
- **Exact Files:**
  - `db/repositories/financeGstPgRepo.js` (add transactional `issueCreditNote`, `writeOffInvoice`, `reversePaymentAllocationPg`, `approveRefundPg`, `processRefundPg`, `billContractPg`)
  - `routes/v1/financeRouter.js` (lines `332`, `343`, `674`, `735`, `747`, `756`)
  - Preserve `D-12` (`TAX_POLICY_INCOMPLETE`) & `D-13` (`maxRefundThreshold: 0` unless superadmin or configured threshold)
- **APIs:**
  - `POST /api/v1/finance/invoices/:id/credit-note`
  - `POST /api/v1/finance/invoices/:id/write-off`
  - `POST /api/v1/finance/allocations/:id/reverse`
  - `POST /api/v1/finance/refunds/:id/approve`
  - `POST /api/v1/finance/refunds/:id/process`
  - `POST /api/v1/finance/billing/contract`
- **DB Objects:** `public.invoices`, `public.invoice_lines`, `public.payment_allocations`, `public.payments`, `public.bookings`, `public.write_off_records`, `public.refund_requests`, `public.financial_ledger_entries`, `public.contracts` (`055`)
- **Dependencies:** `P1-01` (`financeRouter` permission alignment)
- **Risk:** High — every mutation must run inside `BEGIN ... FOR UPDATE ... COMMIT` and update `financial_ledger_entries` + `bookings`/`invoices` balances atomically.
- **Database Write Required:** **No DDL migration (`055` deployed)**; Dev DB tests exercise existing `055` tables
- **Test Cases:**
  1. Reverse an active PG `payment_allocation` via `/api/v1/finance/allocations/:id/reverse` -> flips allocation `reversed`, appends debit/reversal `financial_ledger_entries`, recalculates `bookings.paid_amount`/`due_amount`, idempotent on repeat.
  2. Non-superadmin `refunds/:id/approve` still fails closed (`403`) under `D-13`; `superadmin` approval + `process` persists in PG.
  3. Credit note & write-off persist to PG and update `invoices.outstanding_balance`.
- **Acceptance Criteria:** Zero in-memory fallbacks remain on any `POST /api/v1/finance/*` route when PostgreSQL is configured.

---

### `P1-07` — Enforce Mandatory Reason & `audit_logs` on Admin DCC Override (`GAP-007`)
- **Priority:** `P0 — Operational & Audit Integrity`
- **Exact Files:**
  - `server.js` (`updateDailyCleanReportStatus` lines `6894–6955`)
  - `db/repositories/dccDailyJobsRepo.js` (`updateStatus` lines `602–619`)
  - `admin-react/src/modules/OperationsPage.jsx` (`dccModal` lines `1105–1141` — require non-empty reason input, add `customer_skipped` option)
- **APIs:** `POST /api` (`updateDailyCleanReportStatus`)
- **DB Objects:** `public.dcc_daily_jobs`, `public.audit_logs`
- **Dependencies:** `P1-01` (`ops.work.verify` / `ops.work.override` check)
- **Risk:** Low
- **Database Write Required:** **No DDL**
- **Test Cases:**
  1. `updateDailyCleanReportStatus` with empty `reason` when changing status -> `400 OVERRIDE_REASON_REQUIRED`.
  2. Override to `completed` -> records `overrideActor`, `previousStatus`, `newStatus`, `reason`, and `isManualOverride: true` in `public.audit_logs`.
  3. Reset back to `auto_generated` -> clears `completed_at = NULL`.
- **Acceptance Criteria:** No Admin DCC status override can occur silently without a reason and an immutable `audit_logs` record.

---

### `P1-08` — Expose Admin Manual Non-DCC Job Completion Override + Reopen Workflow (`GAP-012`)
- **Priority:** `P1 — Operational Blocker`
- **Exact Files:**
  - `server.js` (`completeSpecialJob` lines `10793–10970`, add `reopenSpecialJob` or `adminOverrideSpecialJob` handler)
  - `services/bookingService.js` (`completeJob` / `reopenJob`)
  - `admin-react/src/modules/OperationsPage.jsx` (`SpecialJobDrawer` lines `1152–1193` — add `Manual Complete (Override)` modal with mandatory reason, actual performer selector, optional evidence/notes, customer confirmation flag; add `Reopen` modal for mistaken override)
- **APIs:** `POST /api` (`completeSpecialJob` with `adminManualOverride: true`, new `reopenSpecialJob`)
- **DB Objects:** `public.service_jobs`, `public.booking_consumables`, `public.bookings`, `public.audit_logs`
- **Dependencies:** `P1-01`, `P1-07`
- **Risk:** Medium — duplicate completion (`completed`/`verified` job completed twice) would double-consume credits; server must lock row `FOR UPDATE` and return `409` on duplicate completion.
- **Database Write Required:** **No DDL**
- **Test Cases:**
  1. Admin opens `scheduled` / `in_progress` job whose staff phone failed -> `Manual Complete (Override)` requires `reason` and actual staff performer; missing reason returns `400`.
  2. Succeeds -> updates `service_jobs`, consumes credit once, writes `audit_logs` with `isManualOverride: true`, `overrideActor`, `actualPerformerStaffId`, `reason`.
  3. Clicking twice / concurrent retry -> `409 JOB_ALREADY_COMPLETED` (no double credit consumption).
  4. Reopen -> transitions back with mandatory reason + releases/restores credit + `audit_logs`.
- **Acceptance Criteria:** Admin can safely resolve stuck Non-DCC jobs without Staff App access, with full audit attribution and idempotent credit accounting.

---

### `P1-09` — Fix Admin Attendance UI Response-Key Mismatch (`GAP-011`)
- **Priority:** `P1 — Operational Blocker`
- **Exact Files:**
  - `admin-react/src/modules/StaffPage.jsx` (lines `210–216`: read `d?.logs ?? d?.records ?? d?.attendance ?? d?.rows ?? []`)
  - Optionally alias `records: result.logs` cleanly in `server.js:4447` (`adminGetStaffAttendance`) for backward safety
- **APIs:** `POST /api` (`adminGetStaffAttendance`)
- **DB Objects:** `public.staff_attendance_logs` (`045`, read-only)
- **Dependencies:** None
- **Risk:** Very Low — immediate fix for empty Attendance screen shown in Screenshot 8.
- **Database Write Required:** **No**
- **Test Cases:**
  1. Mock/Dev PG row in `staff_attendance_logs` for IST today -> `/admin/staff` `Attendance & Exceptions` displays check-in time, selfie, GPS distance, geofence flag, and exception count > 0.
- **Acceptance Criteria:** Real `staff_attendance_logs` records render in Admin UI immediately after Staff PWA check-in.

---

### `P1-10` — Workspace Dev Environment Resync & Owner Hygiene Gate Pack (`GAP-010`)
- **Priority:** `P0 — Environment Parity`
- **Exact Files:**
  - Local developer `.env` configuration (**git-ignored**; point local dev to fresh Neon dev branch of DB-B `058`, replacing stale DB-C `ep-wild-wave-b3b9l7xf` `046`)
  - `CWP_OWNER_DECISIONS_AND_DEPENDENCIES.md` (present `OBS-Q1-LEG` 19 `subscriptions` & `OPS-P1C-PIN` `display_pin` retirement pack for explicit owner sign-off)
- **APIs:** `/health` (confirm `058` migrations + `VNS-HQ` present)
- **DB Objects:** Dev Neon branch of `ep-round-glitter-bias6ik4` (cloned, zero Prod writes); read-only parity verification
- **Dependencies:** Owner providing Dev Neon branch connection string for `.env`
- **Risk:** Low when executed strictly on an isolated Neon dev branch; zero mutations to DB-A or Prod DB-B.
- **Database Write Required:** **Category B (Dev Neon branch setup only)** · **No Prod DB Write**
- **Test Cases:**
  1. Local `/health` + `SELECT MAX(version) FROM meta.schema_migrations` = `'058'`.
  2. Local `bookings` parity check: `49` rows, `0` null-BU rows, `₹0.00` aggregate variance.
  3. Run Phase 1 PG integration suite against local `.env` Dev branch -> 100% PASS.
- **Acceptance Criteria:** Developer workspace `.env` matches Production DB-B schema (`058`) and clean baseline data (`49` bookings, `₹0` variance, `0` null-BU), eliminating `.env` environment drift.
