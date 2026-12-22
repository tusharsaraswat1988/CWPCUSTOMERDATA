# CWP — Readiness and Migration Compatibility Audit

**Document ID:** `CWP_READINESS_AND_MIGRATION_COMPATIBILITY_AUDIT`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Files Audited:** [db/index.js](file:///d:/cwp%20customer%20data%20app/db/index.js), [server.js](file:///d:/cwp%20customer%20data%20app/server.js), [lib/schemaPreflight.js](file:///d:/cwp%20customer%20data%20app/lib/schemaPreflight.js)  
**Audit Status:** **REMEDIATION REQUIRED (`db.readinessCheck()` too shallow)**

---

## 1. Readiness Requirement Check

| Readiness Requirement | Current Implementation (`db/index.js` + `server.js`) | Status |
|---|---|---|
| **Process liveness vs readiness separation** | `/health` (`/healthz`, `/ping`) returns `200` (`liveness: 'alive'`); `/ready` (`/readyz`) returns `200` or `503` | **PASS** |
| **Database connectivity** | `db.healthCheck()` executes `SELECT 1, current_database(), ...` | **PASS** |
| **Required startup configuration** | `startupSafety.validateStartupConfig(process.env).ok` | **PASS** |
| **Complete expected migration history** | Only checks `COUNT(*) > 0` in `meta.schema_migrations`! Does **not** verify all `45` discovered migrations (`000`..`075`) are present. | **FAIL** |
| **No pending migrations** | Does **not** compare `meta.schema_migrations` rows against `discoverMigrations()` — a partially migrated DB (`000`–`070` without `071`–`075`) would falsely report `schemaReady: true`! | **FAIL** |
| **Migration checksum integrity** | Does **not** call `verifyAppliedMigrationChecksum()` on recorded rows. | **FAIL** |
| **Required schema compatibility** | Does **not** verify repository-referenced tables exist in `information_schema` / `schemaPreflight`. | **FAIL** |
| **Zero credential/sensitive exposure** | Responses omit URLs, hostnames, passwords, and `db_user` | **PASS** |

---

## 2. Required Fix for `db.readinessCheck()`

Update `db.readinessCheck()` in [db/index.js](file:///d:/cwp%20customer%20data%20app/db/index.js) to:
1. Query `SELECT version, name, checksum FROM meta.schema_migrations` and compare against `discoverMigrations()` (`migrations/migrate.js`):
   - `pendingMigrations === 0` (every discovered migration version is recorded).
   - `checksumErrors === 0` (`verifyAppliedMigrationChecksum()` passes for all recorded migrations).
2. Verify required schema compatibility (all `schemaPreflight.extractRepoTableReferences()` / expected tables exist in `information_schema.tables` for `table_schema = 'public'`).
3. Set `schemaReady = (pendingMigrations === 0 && checksumErrors === 0 && missingTables === 0)`, returning sanitized counts only (`appliedMigrationCount`, `expectedMigrationCount`, `pendingMigrationCount`, `checksumErrorCount`, `missingTableCount`) in `/ready`.
