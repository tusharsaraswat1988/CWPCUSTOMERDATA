# CWP Phase 11.4 Startup & Deployment Safety Report

**Document ID:** `CWP_PHASE_11_4_STARTUP_AND_DEPLOYMENT_SAFETY`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Related:** `docs/roadmap/CWP_PHASE_11_3_PRODUCTION_DEPLOYMENT_ARCHITECTURE.md`

---

## 1. Startup Path Separation

- **Previous Risk:** Both `Procfile` (`web: node migrations/migrate.js && node server.js`) and `package.json` (`"start": "node migrations/migrate.js && node server.js"`) chained `migrations/migrate.js` ahead of `server.js`, causing every web process boot to attempt database migration execution even though `server.js` disables startup auto-migration by default via `startupSafety.evaluateMigrationPolicy()`.
- **Hardening Applied:**
  1. `Procfile`: Updated to `web: node server.js`.
  2. `package.json`: Updated `"start"` to `"node server.js"` and added explicit `"migrate": "node migrations/migrate.js"`.
  3. `server.js` & `lib/startupSafety.js`: Added `validateStartupConfig(process.env)` during `startServer()` to emit clear, secret-free configuration errors/warnings at boot while preserving fail-closed database behaviour.
- **Alternative Hooks Checked:** `rebuild_brd_schema.js` is a standalone manual reset script (not a boot hook). `server.js:11043-11063` only runs `migrate.runMigration({ source: 'server_startup' })` if `isNeonConfigured()` AND `AUTO_MIGRATE === 'true'` AND `evaluateMigrationPolicy()` permits it.

## 2. Explicit Migration Command (Future Authorized Releases)
- When authorized DDL execution is required, operators run `npm run migrate` (`node migrations/migrate.js`) as a separate, explicit CLI step prior to or outside normal web boot.
