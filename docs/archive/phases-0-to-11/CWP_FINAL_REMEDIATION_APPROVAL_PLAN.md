# CWP — Final Remediation Approval Plan

**Document ID:** `CWP_FINAL_REMEDIATION_APPROVAL_PLAN`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Status:** Awaiting explicit owner authorization — **zero changes implemented**  
**Verdict:** `READY FOR CONTROLLED REMEDIATION`

---

## 1. Approved-Design Scope (Smallest Secure Code + Config Changes)

### A. Code Changes (Pending Owner Approval)
1. **[lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js):**
   - **Pooled/Unpooled Normalization for Exact Host Matching:** Normalize `-pooler.` in `classifyDatabaseTarget()` (matching `extractNeonBranchKey` in [lib/testDbGuard.js](file:///d:/cwp%20customer%20data%20app/lib/testDbGuard.js#L28): `.replace(/-pooler\./, '.')`) when comparing `host` against `PROD_DB_HOSTS` / `DEV_DB_HOSTS`, so setting `PROD_DB_HOSTS` to the exact unpooled or pooled Neon hostname authorizes both forms of that exact endpoint without requiring broad substring prefixes.
   - **Actionable Diagnostics:** Update the `BLOCKED_UNKNOWN_DATABASE_TARGET` reason string (line 181) to state that `PROD_DB_HOSTS` must be configured to authorize a new production host, and emit a `validateStartupConfig()` warning when `runtimeEnv === 'PRODUCTION'` and `PROD_DB_HOSTS` / `DB_ENVIRONMENT` are unset.
   - **Safety Preservation:** Keep `UNKNOWN` hard-blocked, keep `isKnownDevHost` (`ep-weathered-frost-bi6gwflo` / `DEV_DB_HOSTS`) protected, keep `BLOCKED_PRODUCTION_TARGET` intact, and do not auto-classify `neondb` as `PRODUCTION`.
2. **[tests/test_startup_safety.js](file:///d:/cwp%20customer%20data%20app/tests/test_startup_safety.js):**
   - Add unit tests verifying:
     - `neondb` on an unknown Neon host in `RAILWAY` + `PRODUCTION` is `BLOCKED_UNKNOWN_DATABASE_TARGET` when `PROD_DB_HOSTS` is unset.
     - Setting `PROD_DB_HOSTS` to the exact unpooled hostname authorizes a pooled `DATABASE_URL` of the same Neon endpoint (`PRODUCTION_CLI`, `allowed: true`), and vice versa, while rejecting a different Neon endpoint.
3. **Documentation ([.env.example](file:///d:/cwp%20customer%20data%20app/.env.example) & [CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md)):**
   - Document `PROD_DB_HOSTS`, `EXPECTED_DB_HOST`, and `EXPECTED_DB_NAME` as part of the production environment contract.
4. **Optional Startup Separation (If Owner Approves):**
   - Move `node migrations/migrate.js` to Railway's Pre-Deploy Command and set [Dockerfile](file:///d:/cwp%20customer%20data%20app/Dockerfile#L14) `CMD` to `["node", "server.js"]` (or keep `Dockerfile` `CMD` unchanged for minimal blast radius during initial provisioning).

### B. Railway Configuration Change (Owner Action)
- Set `PROD_DB_HOSTS` in Railway `Cwpdetailers` (`production`) to the exact unmasked hostname of the new Neon Production endpoint (`ep-sti***.c-5.ap-southeast-1.aws.neon.tech`).
- *(Recommended)* Set `EXPECTED_DB_NAME=neondb` and `EXPECTED_DB_HOST=<exact-unpooled-or-pooled-host>` for post-connect identity verification.

---

## 2. Verification Plan After Authorization

1. Run mocked unit tests locally (zero DB connections):
   - `node tests/test_startup_safety.js`
   - `node tests/test_connection_resolver.js`
2. Verify `git diff` touches only the approved files and preserves all existing working-tree changes.
3. After owner sets `PROD_DB_HOSTS` in Railway and deploys:
   - Confirm deploy logs show `dbClassification: "PRODUCTION"`, `mode: "PRODUCTION_CLI"`, `allowed: true`, and `ALL MIGRATIONS COMPLETED SUCCESSFULLY`.
   - Confirm `GET /health` returns `200` with `databaseHealthy: true`.
