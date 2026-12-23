# CWP — Production Deployment Final Readiness

**Document ID:** `CWP_PRODUCTION_DEPLOYMENT_FINAL_READINESS`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Status:** **CODE-LEVEL REMEDIATION COMPLETE — READY FOR OWNER PRODUCTION AUTHORIZATION**

---

## 1. Completion Checklist

- [x] Database identity strictly requires explicit canonical hostname authorization (`PROD_DB_HOSTS` / `CANONICAL_LEGACY_PROD_HOSTS`); naming tokens (`prod`/`production`) and `DB_ENVIRONMENT=production` cannot bypass host identity.
- [x] Pooled/unpooled Neon normalization, strict hostname equality, DB-DEV protection, `CONFLICT` rejection, and `UNKNOWN` rejection verified.
- [x] `db.readinessCheck()` and `/ready` (`/readyz`) verify DB connectivity, complete migration history (`000`–`075`), zero pending migrations, checksum integrity, required schema objects, and operational config without executing DDL/DML or exposing credentials.
- [x] `Dockerfile` `CMD` (`["node", "server.js"]`) cleanly separated from `node migrations/migrate.js`.
- [x] All 4 regression/security/readiness suites pass (`0` failures) after the final edit.
- [x] Zero unauthorized Railway, Neon, DB, or Git operations occurred; all pre-existing working-tree changes preserved.

---

## 2. Owner Actions Required When Authorizing Production Configuration & Provisioning

1. **Railway Pre-Deploy Command:** Set to `node migrations/migrate.js`.
2. **Railway Production Variables:**
   - `NODE_ENV=production`
   - `DATABASE_URL=<neon-production-url>`
   - `PROD_DB_HOSTS=<exact-unmasked-prod-neon-hostname>`
   - `EXPECTED_DB_NAME=neondb` *(recommended)*
   - `EXPECTED_DB_HOST=<exact-unmasked-prod-neon-hostname>` *(recommended)*
   - `ADMIN_PASSWORD=<strong-secret>`
   - `ALLOWED_ORIGINS=https://cwpdetailers.in`
3. **Post-Provisioning Verification:**
   - Confirm Pre-Deploy logs show `mode: "PRODUCTION_CLI"`, `allowed: true`, and `ALL MIGRATIONS COMPLETED SUCCESSFULLY`.
   - Confirm `GET /health` returns `200` (`liveness: "alive"`) and `GET /ready` returns `200` (`status: "ready"`, `pendingMigrations: 0`, `checksumErrors: 0`).
   - Execute operational bootstrap (`business_units`, `admin_users`, `staff`, catalogue, `operating_hours`, `receiving_accounts`, `gst_tax_policies`) per [CWP_B9_4_DATABASE_INITIALIZATION_RUNBOOK.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_4_DATABASE_INITIALIZATION_RUNBOOK.md).
