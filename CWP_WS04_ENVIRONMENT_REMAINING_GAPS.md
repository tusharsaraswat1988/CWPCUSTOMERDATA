# CWP Workstream 04 — Remaining Gaps & Remediation Proposal

**Date:** 2026-12-19  
**Workstream:** Workstream 04 — Service Consumption History & Entitlement Ledger Detail

---

## 1. Unresolved Identity / Configuration Discrepancies

1. **DB-DEV Database Name Mismatch in Documentation:**
   - The audit prompt expected DB-DEV database name `cwp_customer_db`.
   - Authoritative Neon API (`/projects/muddy-water-04232205/branches/br-noisy-morning-bifzqug4/databases`) and `SELECT current_database()` prove DB-DEV (`ep-royal-moon-bipdfo5t`) uses database **`neondb`** (not `cwp_customer_db`).
2. **DB-DEV Missing Workstream 01–03 Migrations (`061`–`063`):**
   - `meta.schema_migrations` on DB-DEV (`ep-royal-moon-bipdfo5t`) contains `001`–`060` and `064_attendance_geofence_configuration.sql` (61 rows), but is **missing `061_service_operational_duration.sql`, `062_operating_calendar_capacity_engine.sql`, and `063_entitlement_service_visit_scheduling.sql`**.
   - As a result, `public.entitlement_visit_events` does not exist on DB-DEV (`TABLE_MISSING`).
3. **DB-C Has Unrecorded Schema Drift:**
   - DB-C (`ep-wild-wave-b3b9l7xf`) has `meta.schema_migrations` max version `046` (15 rows), yet `public.entitlement_visit_events` and `public.slot_reservations` exist on DB-C (likely from direct DDL execution during WS-01–04 development).

---

## 2. Test Harness Issues (WS-04 Scripts)

1. `tests/test_service_consumption_history_qa.js` and `tests/test_ws04_history_browser_e2e.js`:
   - Load `.env` directly (which points to DB-C) instead of preferring `TEST_DATABASE_URL`.
   - Do **not** invoke `lib/testDbGuard.js` (`assertSafeTestDatabaseUrl` and `verifyDbDevBaseline`).
   - Print `DB-DEV Host Verified: ${u.hostname}` unconditionally regardless of which database was actually connected.
   - **Remediation Proposal (Separate Task):** Update both scripts to read `TEST_DATABASE_URL || DATABASE_URL`, call `assertSafeTestDatabaseUrl(...)` and `verifyDbDevBaseline(db, { minMigration: '063' })` from `lib/testDbGuard.js`, and fail closed (exit `2`) if DB-A, DB-B, or DB-C is targeted.

---

## 3. Legacy Phase 1 / Phase 2 Preflight Blocker (Stage G)

The WS-04 verification report (`CWP_SERVICE_CONSUMPTION_HISTORY_VERIFICATION_REPORT.md` line 24) claimed:
> *"Both scripts invoke `tests/preflight_phase1d.js`, which still contains a static endpoint blocklist treating `ep-wild-wave-b3b9l7xf-pooler.c-4.ap-southeast-1.aws.neon.tech` as stale DB-C rather than recognizing the newly provisioned DB-DEV branch (`dev-release-verify`)."*

**Forensic Findings:**
1. **Incorrect script attribution:** `tests/test_phase1_pg_integration.js` and `tests/test_phase2_pg_integration.js` do **not** invoke `tests/preflight_phase1d.js`. They invoke `lib/testDbGuard.js` (`assertSafeTestDatabaseUrl` and `verifyDbDevBaseline`). `tests/preflight_phase1d.js` is a standalone legacy Phase 1D script that requires `/cwp_customer_db` and `0` public tables.
2. **`lib/testDbGuard.js` is accurate:** `ep-wild-wave-b3b9l7xf` really **is** DB-C (`royal-river-43863980`, `br-holy-paper-b3dsx8nf`), not DB-DEV (`muddy-water-04232205`, `br-noisy-morning-bifzqug4`, `ep-royal-moon-bipdfo5t`). The Phase 1/2 scripts exited with `BLOCKED` because `TEST_DATABASE_URL` was unset and `.env` pointed to DB-C.
3. **No guard weakening required:** `lib/testDbGuard.js` must **not** be modified to allow `ep-wild-wave-b3b9l7xf`.

---

## 4. Recommended Next Actions

1. **Apply missing migrations `061`–`063` to DB-DEV (`ep-royal-moon-bipdfo5t`, `neondb`)** via an authorized migration run (after confirming `061`–`063` idempotency and checksums).
2. **Harden WS-04 test scripts** (`test_service_consumption_history_qa.js`, `test_ws04_history_browser_e2e.js`) to enforce `lib/testDbGuard.js` and prefer `TEST_DATABASE_URL`.
3. **Re-run WS-04 QA and Browser E2E** with `TEST_DATABASE_URL` (and `DATABASE_URL` for child `server.js`) explicitly set to **DB-DEV** (`ep-royal-moon-bipdfo5t-pooler.c-5.ap-southeast-1.aws.neon.tech` / `neondb`), and verify zero leftovers afterward.
