# CWP — Database Readiness Verification Implementation

**Document ID:** `CWP_DATABASE_READINESS_VERIFICATION_IMPLEMENTATION`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Files Modified:** [db/index.js](file:///d:/cwp%20customer%20data%20app/db/index.js), [server.js](file:///d:/cwp%20customer%20data%20app/server.js)  
**Shared Modules Reused:** [lib/schemaPreflight.js](file:///d:/cwp%20customer%20data%20app/lib/schemaPreflight.js), [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js)

---

## 1. Architecture & Shared-Logic Reuse

`db.readinessCheck()` in [db/index.js](file:///d:/cwp%20customer%20data%20app/db/index.js#L144-L202) reuses `schemaPreflight.readSnapshotFromClient({ query })` and `schemaPreflight.runSchemaPreflight({ snapshot })` (which internally calls `discoverMigrations()` and `verifyAppliedMigrationChecksum()` from `migrations/migrate.js`), avoiding duplicate migration or checksum logic.

---

## 2. Readiness Checks & Fail-Closed Guarantees

| Check | Implementation | Failure Behavior |
|---|---|---|
| **Database connectivity** | `db.healthCheck()` (`SELECT 1 ...`) | `healthy: false`, `schemaReady: false`, `/ready` returns `503` |
| **Expected migration history & no pending migrations** | `preflight.unappliedRepoMigrations.length === 0` across all `45` migrations (`000`–`075`) | `pendingMigrationCount > 0`, `schemaReady: false`, `/ready` returns `503` |
| **Migration checksum integrity** | `preflight.checksumMismatches.length === 0` via `verifyAppliedMigrationChecksum()` | `checksumErrorCount > 0`, `schemaReady: false`, `/ready` returns `503` |
| **Required schema objects** | `preflight.missingTables.length === 0 && preflight.missingColumns.length === 0` | `missingTableCount > 0` / `missingColumnCount > 0`, `schemaReady: false`, `/ready` returns `503` |
| **Operational configuration** | `startupSafety.validateStartupConfig(process.env).ok` | `configReady: false`, `/ready` returns `503` |
| **Liveness vs Readiness separation** | `/health`, `/healthz`, `/ping` return HTTP `200` (`liveness: 'alive'`); `/ready`, `/readyz` return `200` or `503` | Container remains live for diagnostics while `/ready` blocks traffic until ready |
| **Sanitized diagnostics** | Returns booleans and counts only (`appliedMigrations`, `expectedMigrations`, `pendingMigrations`, `checksumErrors`, `missingTables`, `missingColumns`) | Zero credentials, URLs, hostnames, `db_user`, or raw SQL errors exposed |
| **Read-only guarantee** | Executes `SELECT` queries only (`healthCheck`, `meta.schema_migrations`, `information_schema.columns`) | Never executes migrations or DDL/DML |
