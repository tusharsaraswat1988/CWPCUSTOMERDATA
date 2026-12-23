# CWP — Railway Deployment Configuration Readiness

**Document ID:** `CWP_RAILWAY_DEPLOYMENT_CONFIGURATION_READINESS`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Files Audited:** [Dockerfile](file:///d:/cwp%20customer%20data%20app/Dockerfile), [Procfile](file:///d:/cwp%20customer%20data%20app/Procfile), [package.json](file:///d:/cwp%20customer%20data%20app/package.json), [server.js](file:///d:/cwp%20customer%20data%20app/server.js), [migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js)

---

## 1. Repository Configuration Consistency

| Artifact | Command / Config | Consistent with Target Architecture? |
|---|---|---|
| [Dockerfile](file:///d:/cwp%20customer%20data%20app/Dockerfile) | `NODE_ENV=production`, `EXPOSE 3000`, `CMD ["node", "server.js"]` | **Yes** (no `migrate.js` in `CMD`) |
| [Procfile](file:///d:/cwp%20customer%20data%20app/Procfile) | `web: node server.js` | **Yes** |
| [package.json](file:///d:/cwp%20customer%20data%20app/package.json) | `"start": "node server.js"`, `"migrate": "node migrations/migrate.js"` | **Yes** |
| Railway config files (`railway.json` / `railway.toml`) | None present in repo | **N/A** (configured in Railway Dashboard) |
| [server.js](file:///d:/cwp%20customer%20data%20app/server.js) | `AUTO_MIGRATE` disabled by default in `PRODUCTION`; `SIGTERM`/`SIGINT` graceful shutdown (`handleShutdown`); binds `0.0.0.0:${PORT}`; `/health` (`200`) & `/ready` (`200`/`503`) | **Yes** |

---

## 2. Docker & Runtime Verification

- **Docker CLI:** Not installed on this Windows host (`docker` command not found); container build/run was not executed locally.
- **Static & Local Node Verification:** Verified `Dockerfile` syntax (`node:22-slim`, `npm ci --omit=dev`, `CMD ["node", "server.js"]`), live `node server.js` startup without migration execution, `PORT` binding, `/health` (`200`), `/ready` (`503` when unprovisioned), and `SIGTERM` termination.

---

## 3. Required Railway Configuration (To Be Applied After Authorization)

1. **Pre-Deploy Command:** `node migrations/migrate.js`
2. **Start Command (from Dockerfile):** `node server.js`
3. **Environment Variables (`production`):**
   - `NODE_ENV=production`
   - `DATABASE_URL=<neon-production-url>`
   - `PROD_DB_HOSTS=<exact-unmasked-prod-neon-hostname>`
   - `EXPECTED_DB_NAME=neondb` *(recommended)*
   - `EXPECTED_DB_HOST=<exact-unmasked-prod-neon-hostname>` *(recommended)*
   - `ADMIN_PASSWORD=<strong-secret>`
   - `ALLOWED_ORIGINS=https://cwpdetailers.in`
4. **Healthcheck Path:** `/ready` (or `/health` for liveness).
