# CWP Track B2A — Staging Execution Runbook (Authorized Staging Only)

**Document ID:** `CWP_TRACK_B2A_STAGING_EXECUTION_RUNBOOK`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Notice:** **DO NOT EXECUTE** without explicit Owner DDL Authorization in [`CWP_TRACK_B2A_OWNER_AUTHORIZATION_CHECKLIST.md`](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/docs/roadmap/CWP_TRACK_B2A_OWNER_AUTHORIZATION_CHECKLIST.md).

---

## 1. Pre-Execution Identity & Safety Gates

1. **Git Identity Verification:** Confirm `handoff/office-laptop-dec-2026` branch and expected commit; verify SHA-256 checksums of `migrations/049–056` match [`CWP_TRACK_B2A_MIGRATION_DEPENDENCY_AND_RISK_MATRIX.md`](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/docs/roadmap/CWP_TRACK_B2A_MIGRATION_DEPENDENCY_AND_RISK_MATRIX.md).
2. **Database Identity Verification (MANDATORY FAIL-CLOSED):**
   - Create a fresh **Neon Staging Branch** cloned from production (`tiny-band-64812059` -> new staging branch, NEVER `production` / `br-icy-resonance-aoscu22e`).
   - Verify `SELECT current_database(), inet_server_addr();` and confirm `DATABASE_URL` points **only** to the staging branch endpoint.
3. **Backup & Recovery Prerequisite:** Record the staging branch parent snapshot LSN / timestamp so recovery is an instant Neon branch reset/re-clone.
4. **Pre-Migration Schema Snapshot:** Capture `meta.schema_migrations` rows and `information_schema.columns` for dormant prod tables (`cities`, `zones`, `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger`).

---

## 2. Ordered Staging Execution Procedure

1. **Run `049`–`056` sequentially** via `migrations/migrate.js` with `MIGRATION_ALLOW_HISTORICAL_DRIFT=true` (strictly for `001` & `033` historical drift on staging).
2. **Post-Migration Schema Verification:**
   - Verify `meta.schema_migrations` records `049` through `056` with matching checksums.
   - Verify `checkReadiness()` returns `{ ready: true, persistenceMode: 'postgresql' }` on all 5 Track B1 adapters.
   - Inspect `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger` columns against `052` (if dormant prod tables lacked any `052` column, author an additive `052b` reconciliation migration before router cutover).
3. **Data Integrity Checks (Read-Only):**
   - Confirm `bookings` (49 rows), `subscriptions` (19 rows), `customers` (58 rows) row counts unchanged.
   - Confirm `entitlement_ledger` / `financial_ledger_entries` / `invoices` constraints and triggers active.
4. **Repository Adapter Integration Tests (Live Staging):**
   - Run live staging integration tests against the 5 Track B1 adapters (transactions, rollback, idempotency, concurrency locks, append-only ledgers).
5. **Router DI Cutover (Staging Only):**
   - Wire `catalogueEntitlementsPgRepo`, `bookingCalendarPgRepo`, `contractsPgRepo`, `financeGstPgRepo`, and `workforcePayrollPgRepo` into `/api/v1/*` routers and re-run `npm test` + Playwright E2E against staging.

---

## 3. Rollback & Recovery Criteria

- **Per-File Failure:** `050`–`056` each wrap DDL in `BEGIN; ... COMMIT;`; any SQL error rolls back that migration cleanly.
- **Post-Commit Anomaly / Data Corruption:** **Do NOT run ad-hoc `DROP` scripts.** Immediately reset or re-clone the Neon staging branch from its pre-migration snapshot.

---

## 4. Test Scope Distinction

- **No-DB Tests (Already Passed):** `tests/test_track_b1_pg_adapters.js` (6/6 mocked), `tests/test_phase10_stage10_3_admin_modules.js` (8/8), `tests/test_phase10_stage10_3_browser_e2e.js` (7/7 mocked), `npm test` (19/19).
- **Staging-DB Required Tests (Pending Track B2):** Live `049`–`056` DDL execution, dormant-table column parity check, live PG adapter integration suite, and staging `/api/v1/*` E2E.
