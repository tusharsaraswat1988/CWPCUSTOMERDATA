# CWP — Railway Deployment Architecture

**Document ID:** `CWP_RAILWAY_DEPLOYMENT_ARCHITECTURE`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Primary Files:** [Dockerfile](file:///d:/cwp%20customer%20data%20app/Dockerfile), [Procfile](file:///d:/cwp%20customer%20data%20app/Procfile), [package.json](file:///d:/cwp%20customer%20data%20app/package.json), [server.js](file:///d:/cwp%20customer%20data%20app/server.js), [db/index.js](file:///d:/cwp%20customer%20data%20app/db/index.js)

---

## 1. Separated Lifecycle Responsibilities

| Stage | Command / Endpoint | Responsibility |
|---|---|---|
| **A. Database Provisioning (Pre-Deploy)** | `node migrations/migrate.js` | Evaluates `PROD_DB_HOSTS` & runtime safety, acquires advisory lock, provisions `000_baseline.sql` + `067`–`075`, syncs sequences if `appliedCount > 0`. |
| **B. Application Startup (Container CMD)** | `node server.js` ([Dockerfile](file:///d:/cwp%20customer%20data%20app/Dockerfile#L16), [Procfile](file:///d:/cwp%20customer%20data%20app/Procfile#L1)) | Starts HTTP server only (`AUTO_MIGRATE` disabled by default in `PRODUCTION`); never runs automatic DDL on ordinary restarts. |
| **C. Process Liveness** | `GET /health`, `/healthz`, `/ping` | Returns HTTP `200` (`liveness: 'alive'`) with sanitized `readiness` and `checks` summary. |
| **D. Application Readiness** | `GET /ready`, `/readyz` | Returns HTTP `200` (`status: 'ready'`) **only** when DB is configured, `db.readinessCheck()` confirms connectivity + `meta.schema_migrations` (`appliedMigrations > 0`), and `validateStartupConfig()` is valid; otherwise returns HTTP `503` (`status: 'not_ready'`). |

---

## 2. Required Railway Configuration (Owner Action Required Before Deploy)

> **Not yet applied to Railway** (pending separate owner authorization).

1. **Service -> Settings -> Deploy -> Pre-Deploy Command:**  
   `node migrations/migrate.js`
2. **Service -> Variables (`production`):**
   - `NODE_ENV=production`
   - `DATABASE_URL=<neon-production-url>` (pooled or direct; `resolveDatabaseConfig` auto-derives the counterpart)
   - `PROD_DB_HOSTS=<exact-unmasked-prod-neon-hostname>`
   - `EXPECTED_DB_NAME=neondb` *(recommended)*
   - `EXPECTED_DB_HOST=<exact-unmasked-prod-neon-hostname>` *(recommended)*
   - `ADMIN_PASSWORD=<strong-secret>`
   - `ALLOWED_ORIGINS=https://cwpdetailers.in` (comma-separated HTTPS origins, no `*`)
3. **Healthcheck Path (optional Railway setting):**  
   Use `/ready` (or `/health` for liveness + `/ready` for traffic readiness).
