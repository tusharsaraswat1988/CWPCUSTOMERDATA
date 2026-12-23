# CWP — Production Startup Remediation Proposal

**Document ID:** `CWP_PRODUCTION_STARTUP_REMEDIATION_PROPOSAL`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Status:** Proposed only — **not implemented**

---

## 1. Can the New Blank Production Database Be Recognized Safely?

**Yes.** The existing architecture in [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L77-L90) already provides `PROD_DB_HOSTS` (and `DB_ENVIRONMENT=production`) specifically to authorize a new production database host without weakening:
- `BLOCKED_UNKNOWN_DATABASE_TARGET` (unrecognized targets remain hard-blocked).
- `BLOCKED_PRODUCTION_TARGET` (local/non-Railway runtimes remain hard-blocked from migrating production targets).

---

## 2. Smallest Secure Code & Configuration Remediation

### A. Primary Configuration Fix (Required in Railway)
Set `PROD_DB_HOSTS` in the Railway `Cwpdetailers` (`production`) service variables to the **unmasked** new Production Neon endpoint hostname (or its exact `ep-sti...` endpoint prefix, without credentials):
- `PROD_DB_HOSTS=<new-prod-neon-host>`
- Optionally set `EXPECTED_DB_NAME=neondb` and `EXPECTED_DB_HOST=<new-prod-neon-host>` for post-connect identity verification in `migrations/migrate.js`.

> Setting `PROD_DB_HOSTS` overrides `defaultProdHosts` in [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L89), ensuring **only** the designated new Production host is classified as `PRODUCTION`.

### B. Smallest Secure Code Change (Proposed)
1. **[lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js):**
   - Improve the `BLOCKED_UNKNOWN_DATABASE_TARGET` reason message (line 181) to include actionable remediation guidance (`Set PROD_DB_HOSTS (or DB_ENVIRONMENT=production in RAILWAY) to authorize a newly provisioned target host`).
   - Optionally, in `validateStartupConfig(env)` (lines 303-315), emit a clear warning when `runtimeEnv === 'PRODUCTION'` and neither `PROD_DB_HOSTS` nor `DB_ENVIRONMENT` is set.
   - Do **not** change `UNKNOWN` to `PRODUCTION`, do **not** bypass `evaluateMigrationPolicy`, and do **not** auto-classify `neondb` as `PRODUCTION`.
   - *(Optional alternative if hardcoded host recognition is also desired:)* Add the exact unmasked `ep-sti...` host prefix (provided by the owner, never inferred from masked logs) to `defaultProdHosts`, while keeping `PROD_DB_HOSTS` as the primary override.
2. **Documentation & Contract Alignment:**
   - Document `PROD_DB_HOSTS`, `DB_ENVIRONMENT`, `EXPECTED_DB_HOST`, and `EXPECTED_DB_NAME` in [.env.example](file:///d:/cwp%20customer%20data%20app/.env.example) and [CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md).
3. **Unit Test Coverage:**
   - Add a test case in [tests/test_startup_safety.js](file:///d:/cwp%20customer%20data%20app/tests/test_startup_safety.js) verifying that a `neondb` host on `RAILWAY` + `PRODUCTION` is `BLOCKED_UNKNOWN_DATABASE_TARGET` without `PROD_DB_HOSTS`, and transitions to `PRODUCTION_CLI` (`allowed: true`) when `PROD_DB_HOSTS` matches that host.

---

## 3. Schema Provisioning & Pre-Deployment Checklist

- **Does the proposed code/config change require a new database migration?**  
  **No.** No SQL migration file or DDL change is needed for this fix. However, once `PROD_DB_HOSTS` is set and the new blank Production database is authorized, `node migrations/migrate.js` in `Dockerfile` will execute the existing repository schema provisioning (`000_baseline.sql` + `067`–`075`) on that blank database.
- **Steps Required Before Next Deployment:**
  1. Confirm the exact unmasked hostname of the new blank Production Neon endpoint (`ep-sti***.c-5.ap-southeast-1.aws.neon.tech`).
  2. Set `PROD_DB_HOSTS` in Railway `Cwpdetailers` (`production`) to that host (and verify `NODE_ENV=production`, `DATABASE_URL`, `ADMIN_PASSWORD`, `ALLOWED_ORIGINS` are set).
  3. *(If applying the small code/test/doc improvement)*: Apply the `lib/startupSafety.js` diagnostic/test/doc updates, run `node tests/test_startup_safety.js` and `node tests/test_connection_resolver.js`, and push to `main`.
  4. Monitor Railway deploy logs for `mode: "PRODUCTION_CLI"`, `allowed: true`, `ALL MIGRATIONS COMPLETED SUCCESSFULLY`, and `GET /health` returning `200` with `databaseHealthy: true`.
