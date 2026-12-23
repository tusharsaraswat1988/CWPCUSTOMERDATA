# CWP Track B2B-1A — Preflight Harness Design

**Document ID:** `CWP_TRACK_B2B1A_PREFLIGHT_HARNESS_DESIGN`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Location:** `scripts/track-b2/staging-preflight/`

---

## 1. Modular Architecture

| Module | Responsibility |
|---|---|
| `envValidator.js` | Fail-closed validation of `CWP_PREFLIGHT_MODE=staging_read_only`, `CWP_EXPECTED_NEON_PROJECT_ID=tiny-band-64812059`, `CWP_EXPECTED_STAGING_BRANCH_NAME=staging/track-b2`, `CWP_EXPECTED_PARENT_BRANCH_ID=br-icy-resonance-aoscu22e`, `CWP_STAGING_DATABASE_URL` (no `DATABASE_URL` fallback), and `redactSecrets()`. |
| `branchIdentityVerifier.js` | Independently verifies Neon staging branch via `NEON_API_KEY` (Management API) or explicit `CWP_VERIFIED_STAGING_BRANCH_ID` (rejecting `br-icy-resonance-aoscu22e`). |
| `dbIdentityVerifier.js` | Queries `current_database()`, `current_user`, `version()`, `inet_server_addr()`, `pg_is_in_recovery()`. |
| `readOnlyGuard.js` | Wraps all queries in `BEGIN TRANSACTION READ ONLY` + `SET LOCAL statement_timeout`, enforces SQL allowlist (`SELECT`/`WITH` only), and executes `ROLLBACK` in `finally`. |
| `migrationHistoryInspector.js` | Compares `meta.schema_migrations` against local `migrations/*.sql` (001–056), reporting drift (`001`, `033`) and pending migrations (`049`–`056`). |
| `dormant052Inspector.js` | Inspects `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger` columns, constraints, indexes, triggers, and exact row counts. |
| `adapterCompatibilityInspector.js` | Checks `to_regclass` readiness for all 5 Track B1 PG adapters. |
| `reportGenerator.js` | Emits redacted JSON preflight report and flags blockers. |
| `index.js` | Fail-closed CLI orchestrator. |
