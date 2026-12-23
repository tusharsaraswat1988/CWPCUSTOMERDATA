# CWP — Migration Startup Safety Audit

**Document ID:** `CWP_MIGRATION_STARTUP_SAFETY_AUDIT`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Files Audited:** [Dockerfile](file:///d:/cwp%20customer%20data%20app/Dockerfile), [Procfile](file:///d:/cwp%20customer%20data%20app/Procfile), [package.json](file:///d:/cwp%20customer%20data%20app/package.json), [migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js), [server.js](file:///d:/cwp%20customer%20data%20app/server.js)

---

## 1. Exact Startup Command Running on Railway

- **[Dockerfile](file:///d:/cwp%20customer%20data%20app/Dockerfile#L14):**
  ```dockerfile
  CMD ["sh", "-c", "node migrations/migrate.js && node server.js"]
  ```
- **[Procfile](file:///d:/cwp%20customer%20data%20app/Procfile#L1):**
  ```text
  web: node server.js
  ```
- **[package.json](file:///d:/cwp%20customer%20data%20app/package.json#L10-L11):**
  `"start": "node server.js"`, `"migrate": "node migrations/migrate.js"`.

Because `Dockerfile` is present in the repository root, Railway builds and runs the Docker image, executing `node migrations/migrate.js` (`source: 'cli_migrate'`) **before** `node server.js` on **every** container start/restart. (Note: `CWP_RAILWAY_PRODUCTION_CUTOVER_RUNBOOK.md` inaccurately described `Procfile` as running `node migrations/migrate.js && node server.js`; that command actually lives in `Dockerfile`.)

---

## 2. Migration vs. Sequence Synchronization

Inside [migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js):
- **Separate Operations, Same Runner:** `syncSequences(client)` ([lines 457-487](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js#L457-L487)) is a separate function invoked only at [lines 413-418](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js#L413-L418) when `appliedCount > 0 || env.FORCE_SYNC_SEQUENCES === 'true'`. When `0` new migrations are applied on an already-provisioned database, `syncSequences` is skipped.
- **Safety Gate:** Both migrations and `syncSequences` are gated behind `evaluateMigrationPolicy()` and PostgreSQL advisory lock `(742190, 1001)`.

---

## 3. Startup Independence & Crash-Loop Behavior

- **Can `server.js` start independently of schema provisioning?**  
  Yes, at the HTTP/process level: `server.js` skips auto-migration by default in `PRODUCTION` unless `AUTO_MIGRATE=true` ([server.js](file:///d:/cwp%20customer%20data%20app/server.js#L3069-L3087)) and listens on `PORT` ([line 3108](file:///d:/cwp%20customer%20data%20app/server.js#L3108)). However, on a **blank** database with zero tables, PostgreSQL-backed API routes will fail until `migrations/migrate.js` has provisioned `000_baseline.sql` + `067`–`075`.
- **Crash-Loop Risk:**  
  Because `Dockerfile` chains `node migrations/migrate.js && node server.js`, **any** `BLOCKED_*` policy result (which causes `migrate.js` to call `process.exit(1)` at [line 508](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js#L508)), transient Neon connection failure, or checksum mismatch aborts container startup before `server.js` can bind `PORT`, causing Railway to restart in a tight crash loop (observed twice in `17:51:25` in the deploy logs).
- **Idempotency on Normal Restarts:**  
  Once the target database is classified as `PRODUCTION` and provisioned, subsequent restarts run `migrate.js`, verify checksums against `meta.schema_migrations` under advisory lock, apply `0` migrations, skip `syncSequences`, and proceed to `node server.js`.
