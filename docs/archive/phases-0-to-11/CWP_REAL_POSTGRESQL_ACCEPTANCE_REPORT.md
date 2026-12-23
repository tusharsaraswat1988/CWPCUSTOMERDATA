# CWP Real PostgreSQL Acceptance Report (DB-DEV)

**Date:** 2026-12-17  
**Target:** Isolated Neon DB-DEV branch `dev-release-verify` (`ep-royal-moon-bipdfo5t-pooler.c-5.ap-southeast-1.aws.neon.tech` / `neondb`, PostgreSQL 18.7, schema `060`)

---

## 1. Execution Summary

| Suite / Check | Initial Run | Final Run | Status | Notes |
| --- | --- | --- | --- | --- |
| `tests/test_phase1_pg_integration.js` | **FAIL** (3 distinct errors caught) | **PASS** (exit 0) | **PASS** | Caught 1 test-fixture column mismatch (`customers.status`) and 2 real PostgreSQL bugs in `catalogueEntitlementsPgRepo.js` that mocked tests missed. |
| `tests/test_phase2_pg_integration.js` | **PASS** (exit 0) | **PASS** (exit 0) | **PASS** | All 4 assertions passed and rolled back cleanly. |
| `tests/test_phase3_catalogue_pricing_entitlements.js` | — | **PASS** (6/6) | **PASS** | Verified unit regression after `catalogueEntitlementsPgRepo.js` fixes. |
| Targeted PG SQL Evidence (locks, constraints, cross-BU isolation, cleanup) | — | **PASS** (exit 0) | **PASS** | Verified `FOR UPDATE NOWAIT` (`55P03`), `CHECK` constraint (`23514`), cross-BU isolation, and 0 leftover test rows. |
| Browser E2E / Playwright against DB-DEV | — | — | **NOT TESTED** | Out of scope for DB-DEV PostgreSQL integration preflight. |

---

## 2. Failures Diagnosed & Remediated (Phase 1 Real PG Catch)

Running `tests/test_phase1_pg_integration.js` against real PostgreSQL 18.7 exposed three defects that mocked tests had not caught:

1. **Test Fixture Schema Mismatch (`tests/test_phase1_pg_integration.js:91-96`) — Initial FAIL:**
   - **Error:** `column "status" of relation "customers" does not exist`
   - **Root Cause:** `public.customers` uses `is_active` (boolean), not `status`.
   - **Fix:** Updated the test fixture `INSERT INTO public.customers` to use `is_active = TRUE`.

2. **Invalid `TIMESTAMPTZ` Input from `Date` Stringification (`db/repositories/catalogueEntitlementsPgRepo.js:686-688, 723-729`) — Initial FAIL:**
   - **Error:** `invalid input syntax for type timestamp with time zone: "Wed Dec 16T00:00:00+05:30"`
   - **Root Cause:** `pg` returns PostgreSQL `DATE` columns as JavaScript `Date` objects; `String(val).slice(0, 10)` produced `"Wed Dec 16"` instead of `"YYYY-MM-DD"`.
   - **Fix:** Added `toIsoDateOnly(val)` helper using `getFullYear()`, `getMonth() + 1`, `getDate()` for `Date` instances before appending `T00:00:00+05:30` / `T23:59:59+05:30`.

3. **Missing `entitlement_kind` Column in `INSERT` (`db/repositories/catalogueEntitlementsPgRepo.js:611, 739`) — Initial FAIL:**
   - **Error:** `new row for relation "entitlement_accounts" violates check constraint "entitlement_accounts_entitlement_kind_check"`
   - **Root Cause:** `public.entitlement_accounts.entitlement_kind` defaults to `'wash'`, which is not in the `CHECK` constraint (`'dcc_daily'`, `'wash_credit'`, `'solar_visit'`, `'detailing_visit'`, `'addon_credit'`, `'custom'`). Both `issueEntitlements` and `issueBookingEntitlements` omitted `entitlement_kind`.
   - **Fix:** Mapped `service_category` (`dcc` -> `dcc_daily`, `car_wash` -> `wash_credit`, `solar` -> `solar_visit`, `detailing` -> `detailing_visit`, addon -> `addon_credit`) and passed `entitlement_kind` explicitly in both `INSERT` statements.

*(Note: One intermediate run also encountered a transient `read ECONNRESET` TLS socket drop from Neon during execution; re-running after the fixes completed cleanly with exit code 0.)*

---

## 3. Real PostgreSQL SQL Evidence

- **Phase 1 (`tests/test_phase1_pg_integration.js`):**
  - `Verified DB-DEV target host: ep-royal-moon-bipdfo5t-pooler.c-5.ap-southeast-1.aws.neon.tech (schema 060, 60 migrations)`
  - `PASS  All DB-DEV PostgreSQL integration checks passed and rolled back cleanly.`
  - Verified atomic `bookingsRepo.createBooking` -> `purchase_snapshots` + `entitlement_accounts` (`remaining_qty = 3`) -> 6 append-only `entitlement_ledger` events (`issue`, `reserve`, `consume`, `reverse`, `release`, `cancel`) -> `status = 'cancelled'`, `remaining_qty = 0`, `refunded_qty = 3` -> `loadQuoteCatalogueEntities` -> explicit transaction `ROLLBACK`.
- **Phase 2 (`tests/test_phase2_pg_integration.js`):**
  - `PASS: 1. Migrations 059 & 060 idempotent DDL verified`
  - `PASS: 2. All Phase 2 PG repository readiness checks pass`
  - `PASS: 3. Real PG notification dedupe & recipient-specific read state verified`
  - `PASS: 4. Real PG booking slot reservation query verified`
  - `Phase 2 Real PostgreSQL Acceptance Suite Complete (ROLLED BACK cleanly).`
- **Row Locks, Constraints, Cross-BU Isolation & Clean State:**
  - `ROW_LOCK_VERIFIED`: `lockedBuCode: "VNS-HQ"`, `concurrentNowaitSqlState: "55P03"` (`lock_not_available`).
  - `CROSS_BU_ISOLATION_VERIFIED`: `bu1Count: 1`, `bu2SeesBu1: false`.
  - `CHECK_CONSTRAINT_VERIFIED`: `table: "entitlement_accounts"`, `sqlState: "23514"` (`check_violation` on invalid `entitlement_kind = 'wash'`).
  - `CLEAN_STATE_AFTER`: `{"test_customers":0,"test_vehicles":0,"test_notifs":0}`.
