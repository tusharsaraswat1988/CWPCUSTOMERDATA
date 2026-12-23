# CWP Production Readiness Baseline

**Document ID:** `CWP_PRODUCTION_READINESS_BASELINE`  
**Generated (`Asia/Kolkata`):** `2026-12-16 17:35 +05:30`  
**Workspace:** `E:\CWP DATA APP\cwp customer data app`  
**Git Branch:** `handoff/office-laptop-dec-2026` (preserved untouched; no Git mutations)  
**Active Development Database:** New Neon Development DB (`ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech`, `/neondb`)  
**Original Production Neon:** `ep-gentle-flower-aoym4u09-pooler.c-2.ap-southeast-1.aws.neon.tech` (untouched; read-only boundary preserved)  
**Railway Production:** Untouched (`NO CHANGES`)  

---

## 1. Environment & Workspace Verification

| Check | Result |
|---|---|
| Active workspace | `E:\CWP DATA APP\cwp customer data app` |
| Active branch | `handoff/office-laptop-dec-2026` (`origin`: `github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git`) |
| `DB_PROVIDER` / `NODE_ENV` / `DISABLE_LIVE_SHEETS` | `neon` / `development` / `true` |
| Active DB host | `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`) |
| Production DB isolation | Confirmed `.env` does not point to `ep-gentle-flower-aoym4u09-pooler...` |

---

## 2. Database Schema & Migration State (Independently Verified)

Queried directly against `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech`:

- **Original 94 tables preserved:** `1` (`meta.schema_migrations`) + `9` (`neon_auth.*`) + `84` (`public.*`) = `94` baseline tables preserved with 0 semantic diffs at clone snapshot `2026-12-16T10:44:09.5677073Z` ([CWP_NEW_NEON_FULL_CLONE_VERIFICATION.md](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/CWP_NEW_NEON_FULL_CLONE_VERIFICATION.md)).
- **Current `public` schema:** `128` base tables (`84` original + `44` Phase 2–7 tables from migrations `050`–`056`) + `1` view (`public.v_payments_effective`). Total base tables across `meta`, `neon_auth`, `public`: `138`.
- **Migration history (`meta.schema_migrations`):** `57` rows (`001_brd_schema.sql` through `057_reconcile_dormant_052_columns.sql`). Migrations `049`–`057` were applied on `2026-12-16T10:57:46Z`–`10:58:46Z` by `Dev Clone Provisioner`.
- **Triggers:** `8` PostgreSQL triggers (`prevent_audit_logs_mutation`, `trg_immutable_entitlement_ledger`, `trg_validate_payment_allocation`, `prevent_pce_mutation`, `prevent_pve_mutation`, `prevent_payments_mutation`, `trg_immutable_purchase_snapshot`, `trg_staff_assignments_immutability`).
- **Booking BU Backfill (`VNS-HQ`) Status:** In `public.bookings`, all `49` rows currently have `business_unit_id = NULL` (approved by owner for production DDL window, not yet executed on dev or prod).

---

## 3. Financial Baseline Verification (Direct PostgreSQL Queries)

| Metric | Expected Reference | Actual Dev DB | Status |
|---|---:|---:|---|
| Bookings count | `49` | `49` | **MATCH** |
| Booking value (`SUM(total_amount)`) | `₹67,800` | `₹67,800.00` | **MATCH** |
| Booking collections (`SUM(paid_amount)`) | `₹1,600` | `₹1,600.00` | **MATCH** |
| Booking outstanding (`SUM(due_amount)`) | `₹66,200` | `₹66,200.00` | **MATCH** |
| Booking balance variance (`SUM(total - paid - due)`) | `₹0` | `₹0.00` | **MATCH** |
| Confirmed payments | `₹4,900` | `₹4,900.00` (`7` rows, all `confirmed`) | **MATCH** |
| Invoices | `—` | `8` rows (`total_amount = ₹4,300.00`) | **VERIFIED** |
| Invoice outstanding | `₹1,000` | `₹1,000.00` | **MATCH** |
| Historical waiver (Case A `0f1fa1c3`) | `₹1,900` | `₹1,900.00` (`financial_ledger_entries` `ccea3305-09c1-4d0c-bc70-e04c01db99f2`, `entry_type='write_off'`, `audit_ref='OWNER-WAIVER-0f1fa1c3'`) | **MATCH** |
| Duplicate payment records for `1b38c473` | `0` | `0` (`1` record: `c92e4653-5952-454f-a90b-4a2c4456128e`, `VNS/RCPT/26-27/0001`, `₹1,600.00`, `cash`) | **MATCH** |
| Duplicate ledger idempotency keys | `0` | `0` (`8` rows in `financial_ledger_entries`, all unique `idempotency_key`) | **MATCH** |

Additional financial breakdown observed:
- `public.payment_allocations`: `1` row (`booking_allocs = 1`, `invoice_allocs = 0`, `total_allocated = ₹1,600.00` for Case B `1b38c473`).
- `public.receiving_accounts`: `10` rows (`Cash Drawer (Office)` = `2` confirmed payments totaling `₹2,400.00` [`₹1,600.00` Case B + `₹800.00` UAT]; `5` `WF07 Test Account` UPI accounts = `₹500.00` each totaling `₹2,500.00`; `3` other accounts = `₹0.00`).
- `public.write_off_records`: `0` rows (Case A waiver is recorded in `public.financial_ledger_entries` + `public.bookings.historical_reconciliation_status = 'reconciled'` + `public.audit_logs` `#168`).
- `public.refund_requests`: `0` rows.

---

## 4. Domain & Application Persistence Baseline

Direct PostgreSQL counts in `public`:
- `customers`: `78` | `vehicles`: `78` | `staff`: `16` | `bookings`: `49`
- `contracts`: `24` | `contract_events`: `24` | `solar_inspection_records`: `12`
- `payroll_runs`: `2` | `service_versions`: `19` | `audit_logs`: `167`

Application & route architecture verified in repository:
- **Track B1 PG Adapters:** `db/repositories/{catalogueEntitlementsPgRepo,bookingCalendarPgRepo,contractsPgRepo,financeGstPgRepo,workforcePayrollPgRepo}.js` wired into `routes/v1/*`.
- **Command Centre:** `services/commandCentreService.js` + `routes/v1/commandCentreRouter.js` (12 widgets backed by PostgreSQL).
- **Admin & Staff Routes:** `server.js` + `routes/v1/{authRouter,bookingsRouter,catalogueRouter,commandCentreRouter,contractsRouter,crmRouter,financeRouter,orgRouter,payrollRouter,workforceRouter}.js`.
- **Auth & RBAC:** `services/authService.js`, `services/orgScopeService.js` (7-role authorization matrix), `services/adminSecurityService.js`, CSRF + isolated Admin/Staff cookie handling.
