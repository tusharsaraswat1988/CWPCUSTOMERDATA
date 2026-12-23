# CWP — Professional Architecture Remediation Report

**Document ID:** `CWP_PROFESSIONAL_ARCHITECTURE_REMEDIATION_REPORT`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Status:** Code-level implementation & local/static verification **COMPLETE**; Railway/Production deployment **AWAITING OWNER AUTHORIZATION**

---

## 1. Executive Summary

The repository-side architecture for **Production Database Identity**, **Migration Lifecycle**, **Railway Startup Separation**, and **Application Readiness** has been implemented and verified with zero unauthorized infrastructure operations:
- **Database Identity:** Replaced substring/prefix allowlist matching with strict canonical hostname equality and Neon `-pooler.` normalization, rejected partial/wildcard allowlist entries, blocked conflicting Production/Development identities, and prevented `DB_ENVIRONMENT=production` from bypassing host identity.
- **Baseline & Migration Lifecycle:** Independently verified `000_baseline.sql` against cumulative `001`–`066` (`134` baseline tables, `0` missing tables/columns/views) after fixing quoted-identifier parsing in `lib/schemaPreflight.js`.
- **Railway Startup Separation:** Decoupled `Dockerfile` `CMD` (`["node", "server.js"]`) from `node migrations/migrate.js` (designed for Railway's Pre-Deploy Command), ensuring normal production restarts never run automatic schema provisioning.
- **Application Readiness:** Added `db.readinessCheck()` and `/ready` (`/readyz`) distinguishing process liveness (`/health` `200`) from database connectivity, `meta.schema_migrations` provisioning, and operational config validity (`/ready` `200` vs `503`).

---

## 2. Exact Files Changed & Added

| File | Type | Reason |
|---|---|---|
| [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js) | Modified | Canonical Neon pooled/unpooled normalization, strict hostname equality, allowlist validation, conflict detection, `DB_ENVIRONMENT=production` hardening, actionable diagnostics |
| [lib/schemaPreflight.js](file:///d:/cwp%20customer%20data%20app/lib/schemaPreflight.js) | Modified | Support double-quoted identifiers (`"?public"?."?table"?`) so `000_baseline.sql` is parsed accurately |
| [Dockerfile](file:///d:/cwp%20customer%20data%20app/Dockerfile) | Modified | Separated container startup (`CMD ["node", "server.js"]`) from `node migrations/migrate.js` |
| [db/index.js](file:///d:/cwp%20customer%20data%20app/db/index.js) | Modified | Added `readinessCheck()` verifying both PostgreSQL connectivity and `meta.schema_migrations` provisioning |
| [server.js](file:///d:/cwp%20customer%20data%20app/server.js) | Modified | Added `/ready` & `/readyz` (`200`/`503`) and enriched `/health` (`/healthz`, `/ping`) with `liveness`, `readiness`, `schemaReady`, `configReady`, and sanitized `checks` |
| [.env.example](file:///d:/cwp%20customer%20data%20app/.env.example) | Modified | Documented `PROD_DB_HOSTS`, `EXPECTED_DB_NAME`, and `EXPECTED_DB_HOST` |
| [CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md) | Modified | Documented `PROD_DB_HOSTS`, `EXPECTED_DB_NAME`, `EXPECTED_DB_HOST`, and `migrate.js` auto-derivation |
| [tests/test_startup_safety.js](file:///d:/cwp%20customer%20data%20app/tests/test_startup_safety.js) | Modified | Added canonical normalization, strict equality, partial-prefix rejection, conflict rejection, `DB_ENVIRONMENT=production` bypass rejection, and `validateStartupConfig` tests |
| [tests/test_phase1c_migration_safety.js](file:///d:/cwp%20customer%20data%20app/tests/test_phase1c_migration_safety.js) | Modified | Updated legacy partial-prefix mock host to canonical host and updated static `schemaPreflight` assertion after quoted-table parser fix |
| [tests/test_baseline_and_readiness.js](file:///d:/cwp%20customer%20data%20app/tests/test_baseline_and_readiness.js) | Added | Automated verification of `000_baseline.sql` vs `001`–`066`, `Dockerfile` separation, `db.readinessCheck()`, and live HTTP `/health` (`200`) vs `/ready` (`503`) |

---

## 3. Remaining Risks & Deployment Prerequisites

- **Railway Pre-Deploy & Variables (Not Yet Configured):**
  1. Set Railway **Pre-Deploy Command** to `node migrations/migrate.js`.
  2. Set `PROD_DB_HOSTS=<exact-unmasked-prod-neon-host>` in Railway `Cwpdetailers` (`production`) variables (and optionally `EXPECTED_DB_NAME=neondb` and `EXPECTED_DB_HOST=<exact-unmasked-prod-neon-host>`).
  3. Confirm `NODE_ENV=production`, `DATABASE_URL`, `ADMIN_PASSWORD`, and `ALLOWED_ORIGINS` are set.
- **Post-Provisioning Operational Bootstrap:** `000`–`075` provision schema only (`0` operational rows). Business units, `admin_users`, `staff`, `services`/`packages`, `operating_hours`, `receiving_accounts`, and `gst_tax_policies` must be initialized per [CWP_B9_4_DATABASE_INITIALIZATION_RUNBOOK.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md) after schema provisioning.
- **Live DB Integration Testing:** Only mocked/static/local-HTTP verification was performed; no Neon or Production database was touched.
