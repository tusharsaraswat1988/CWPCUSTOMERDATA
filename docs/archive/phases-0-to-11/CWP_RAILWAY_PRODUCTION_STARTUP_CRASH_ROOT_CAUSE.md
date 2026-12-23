# CWP — Railway Production Startup Crash Root Cause Report

**Document ID:** `CWP_RAILWAY_PRODUCTION_STARTUP_CRASH_ROOT_CAUSE`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Service:** Railway `Cwpdetailers` (`CWP DETAILERS PROD` / `production`)  
**Commit Observed in Logs:** `4c8d84b5`  
**Verdict:** `ROOT CAUSE CONFIRMED — CODE REMEDIATION PROPOSED`

---

## 1. Executive Summary

The Railway production service `Cwpdetailers` crashed during startup because the container entrypoint in [Dockerfile](file:///d:/cwp%20customer%20data%20app/Dockerfile#L14) runs `node migrations/migrate.js && node server.js`, and `migrations/migrate.js` exited with code `1` after `evaluateMigrationPolicy()` in [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L177-L187) returned `mode: 'BLOCKED_UNKNOWN_DATABASE_TARGET'`.

The new blank Production Neon PostgreSQL endpoint (`ep-sti***.c-5.ap-southeast-1.aws.neon.tech`, database `neondb`) was classified as `UNKNOWN` because:
1. Its hostname does not match any prefix in `defaultProdHosts` (`['ep-gentle-', 'ep-round-glitter', 'ep-gen.']`) in [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L88).
2. Neither `PROD_DB_HOSTS` nor `DB_ENVIRONMENT` was configured in Railway (and neither variable is documented in [CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md](file:///d:/cwp%20customer%20data%20app/CWP_B9_4_ENVIRONMENT_CONFIGURATION_CONTRACT.md) or [.env.example](file:///d:/cwp%20customer%20data%20app/.env.example)).
3. The database name (`neondb`) and hostname (`ep-sti***.c-5.ap-southeast-1.aws.neon.tech`) do not contain a `prod`/`production` token, and `classifyDatabaseTarget()` intentionally refuses to infer `PRODUCTION` from `neondb` alone.

Because `migrate.js` exited with `1`, the shell command `node migrations/migrate.js && node server.js` aborted before `server.js` could start or bind `PORT`, triggering a Railway crash loop.

---

## 2. Exact Execution & Failure Trace

1. **Container Entrypoint:** [Dockerfile](file:///d:/cwp%20customer%20data%20app/Dockerfile#L5-L14) sets `ENV NODE_ENV=production` and `CMD ["sh", "-c", "node migrations/migrate.js && node server.js"]`.
2. **CLI Invocation:** `node migrations/migrate.js` runs with `require.main === module`, setting `source = 'cli_migrate'` in [migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js#L184).
3. **URL Resolution:** `resolveDatabaseConfig(env.DATABASE_URL, env.DATABASE_URL_UNPOOLED)` in [db/connectionResolver.js](file:///d:/cwp%20customer%20data%20app/db/connectionResolver.js#L23-L85) parses `DATABASE_URL` (`neondb` on `ep-sti***.c-5.ap-southeast-1.aws.neon.tech`, `isConfigured: true`, `isNeon: true`).
4. **Environment Classification:**
   - `classifyRuntimeEnvironment()` returns `'PRODUCTION'` (`NODE_ENV=production`).
   - `classifyHostingEnvironment()` returns `'RAILWAY'` (Railway-injected `RAILWAY_*` variables present).
5. **Database Target Classification:** `classifyDatabaseTarget()` in [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L51-L129) evaluates:
   - `prodHostAllowlist` (`PROD_DB_HOSTS`): empty `[]` -> falls back to `defaultProdHosts = ['ep-gentle-', 'ep-round-glitter', 'ep-gen.']`.
   - `isKnownProdHost`: `false` (`ep-sti***` does not match).
   - `hasProdIndicator`: `false` (neither `neondb` nor `ep-sti***` matches `/(?:^|[_-])prod(?:uction)?(?:$|[_-])/i`).
   - `explicitEnv` (`DB_ENVIRONMENT`): empty `''`.
   - Result: `classification = 'UNKNOWN'`, `isProductionDb = false`.
6. **Policy Evaluation & Exit:** `evaluateMigrationPolicy()` in [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js#L177-L187) hits `if (dbTarget.classification === 'UNKNOWN')`, returning `allowed: false`, `mode: 'BLOCKED_UNKNOWN_DATABASE_TARGET'`. [migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js#L507-L509) then executes `process.exit(1)` without connecting to PostgreSQL.
7. **Crash Loop:** `&& node server.js` never runs; Railway marks the deployment `Crashed` and restarts it.

---

## 3. Hypothesis Evaluation

| # | Hypothesis | Result | Evidence |
|---|---|---|---|
| 1 | Database target classification mismatch | **Confirmed (Primary)** | `ep-sti***` is not in `defaultProdHosts`, `PROD_DB_HOSTS` / `DB_ENVIRONMENT` are unset, and `neondb` is not auto-classified as `PRODUCTION`. |
| 2 | Environment detection mismatch | **Ruled Out** | Logs confirm `hostingEnv: RAILWAY` and `runtimeEnv: PRODUCTION`. |
| 3 | Incorrect env-var selection or precedence | **Ruled Out** | `resolveDatabaseConfig()` selected `DATABASE_URL` with `neondb` and `ep-sti***.c-5.ap-southeast-1.aws.neon.tech`. |
| 4 | Migration startup command invoking unexpected path | **Contributing Factor** | `Dockerfile` runs `node migrations/migrate.js && node server.js` on every boot (unlike `Procfile`: `web: node server.js`), so any migration block prevents `server.js` from starting. |
| 5 | New Neon endpoint format not covered by classifier | **Confirmed (Manifestation of #1)** | Neon assigns random `ep-<adj>-<noun>-<id>` hostnames; `defaultProdHosts` only lists legacy prefixes (`ep-gentle-`, `ep-round-glitter`, `ep-gen.`). |
| 6 | Another startup failure before/after safety validation | **Ruled Out** | Process exits at `migrate.js` line 508 before any DB connection or `server.js` execution. |

---

## 4. Cross-References

- [CWP_DATABASE_TARGET_CLASSIFIER_AUDIT.md](file:///d:/cwp%20customer%20data%20app/CWP_DATABASE_TARGET_CLASSIFIER_AUDIT.md)
- [CWP_PRODUCTION_ENVIRONMENT_CONFIGURATION_AUDIT.md](file:///d:/cwp%20customer%20data%20app/CWP_PRODUCTION_ENVIRONMENT_CONFIGURATION_AUDIT.md)
- [CWP_MIGRATION_STARTUP_SAFETY_AUDIT.md](file:///d:/cwp%20customer%20data%20app/CWP_MIGRATION_STARTUP_SAFETY_AUDIT.md)
- [CWP_PRODUCTION_STARTUP_REMEDIATION_PROPOSAL.md](file:///d:/cwp%20customer%20data%20app/CWP_PRODUCTION_STARTUP_REMEDIATION_PROPOSAL.md)
