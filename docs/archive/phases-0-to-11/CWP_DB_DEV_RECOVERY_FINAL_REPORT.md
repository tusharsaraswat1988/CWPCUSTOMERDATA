# CWP DB-DEV Baseline Recovery & Test Infrastructure Security — Final Report

**Date:** 2026-12-19  
**Execution Mode:** Read-only DB-DEV forensic audit + local test harness security remediation + non-destructive verification  
**Database Writes / Migrations Executed:** **ZERO**

---

## 1. Verified Facts

- **DB-DEV Identity:** Neon project `muddy-water-04232205` (`CWP MINOR APP PROD DB`), branch `dev-release-verify` (`br-noisy-morning-bifzqug4`), endpoint `ep-royal-moon-bipdfo5t-pooler.c-5.ap-southeast-1.aws.neon.tech`, database `neondb`, PostgreSQL `18.7 (fc890652)`.
- **DB-DEV Schema Gap:** `meta.schema_migrations` has 61 rows (`001`–`060`, `064`). Migrations `061`, `062`, and `063` are **NOT_APPLIED**; `public.operating_calendar_audit_logs` and `public.entitlement_visit_events` are **MISSING**, and `services`, `operating_hours`, `operational_closures`, `slot_reservations`, and `service_jobs` are missing their `061`–`063` columns.
- **Migration 064:** Orthogonal to `061`–`063`, `exact_match` checksum (`2717c5ca0328dee7`), and all WS-05 tables/columns/constraints are intact on DB-DEV. No repair needed.

## 2. Historical Reported Results vs Current Findings

- Previous WS-04 PostgreSQL and Browser E2E reports (`CWP_SERVICE_CONSUMPTION_HISTORY_VERIFICATION_REPORT.md`) are **REJECTED — WRONG DATABASE USED** because they ran against DB-C (`ep-wild-wave-b3b9l7xf`).
- WS-01, WS-02, and WS-03 QA scripts (`test_service_duration_qa.js`, `test_operating_calendar_qa.js`, `test_entitlement_scheduling_qa.js`) had the identical `.env` / `DATABASE_URL` fallback defect.

## 3. Remediation Completed (Local Code & Tests Only)

- Hardened `lib/testDbGuard.js` with `resolveVerifiedTestDatabaseUrl()` and `assertSafeTestServerEnv()`.
- Remediated `tests/test_service_consumption_history_qa.js`, `tests/test_ws04_history_browser_e2e.js`, `tests/test_service_duration_qa.js`, `tests/test_operating_calendar_qa.js`, and `tests/test_entitlement_scheduling_qa.js` to require explicit `TEST_DATABASE_URL`, invoke `lib/testDbGuard.js`, verify `verifyDbDevBaseline`, and never fall back to `.env` or `DATABASE_URL`.
- Verified **11/11** guard security scenarios (`node tests/test_db_guard_security.js`), **37/37** unit-only WS-01..05 scenarios, `npm run build:admin` (122 modules), and `npm run build:staff` (102 modules) with zero DB writes.

## 4. Operations Requiring Explicit Owner Authorization

1. Execute `migrations/migrate.js` against DB-DEV (`ep-royal-moon-bipdfo5t` / `neondb`) to apply missing migrations `061` → `062` → `063`.
2. Re-run WS-01 through WS-05 PostgreSQL and Browser E2E suites against verified DB-DEV (`TEST_DATABASE_URL` explicitly set to `ep-royal-moon-bipdfo5t` / `neondb`) with post-run zero-leftover checks.
