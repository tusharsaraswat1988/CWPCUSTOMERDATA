# CWP — Railway Startup Architecture Review

**Document ID:** `CWP_RAILWAY_STARTUP_ARCHITECTURE_REVIEW`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Files Audited:** [Dockerfile](file:///d:/cwp%20customer%20data%20app/Dockerfile), [Procfile](file:///d:/cwp%20customer%20data%20app/Procfile), [package.json](file:///d:/cwp%20customer%20data%20app/package.json), [server.js](file:///d:/cwp%20customer%20data%20app/server.js)

---

## 1. Evaluation of the Three Independent Responsibilities

| Responsibility | Current Owner | Current Coupling on Railway |
|---|---|---|
| **A. Database Authorization** | [lib/startupSafety.js](file:///d:/cwp%20customer%20data%20app/lib/startupSafety.js) (`classifyDatabaseTarget`, `evaluateMigrationPolicy`) | Evaluated inside `migrate.js` (`cli_migrate`) **before** `server.js` starts, and again inside `server.js` (`getStartupSummary`). |
| **B. Explicit Database Provisioning** | [migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js) (`npm run migrate`) | Coupled to container boot via [Dockerfile](file:///d:/cwp%20customer%20data%20app/Dockerfile#L14): `CMD ["sh", "-c", "node migrations/migrate.js && node server.js"]`. |
| **C. Application Server Startup** | [server.js](file:///d:/cwp%20customer%20data%20app/server.js#L3049-L3123) (`npm start`, [Procfile](file:///d:/cwp%20customer%20data%20app/Procfile)) | Blocked from starting whenever `migrate.js` exits non-zero (`BLOCKED_*`, transient Neon wake-up/network error, or lock timeout). |

---

## 2. Does the Current Architecture Force Migrations on Every Restart?

**Yes.** Because [Dockerfile](file:///d:/cwp%20customer%20data%20app/Dockerfile#L14) uses `CMD ["sh", "-c", "node migrations/migrate.js && node server.js"]`, Railway executes `node migrations/migrate.js` on **every** deployment, container restart, or replica scale-out—even though [server.js](file:///d:/cwp%20customer%20data%20app/server.js#L3069-L3087) intentionally disables `AUTO_MIGRATE` by default in `PRODUCTION` and [Procfile](file:///d:/cwp%20customer%20data%20app/Procfile) specifies `web: node server.js`.

While `migrate.js` is idempotent once the database is authorized and provisioned, chaining `migrate.js && server.js` in `Dockerfile` `CMD` means:
- Any migration policy block (`BLOCKED_*`) kills the web server before `PORT` is bound, causing a Railway crash loop.
- Any transient Neon cold-start / advisory-lock contention during a container restart delays or aborts HTTP readiness.

---

## 3. Recommended Startup Architecture (Preserving Full Migration Safety)

1. **Keep `migrate.js` as the single explicit provisioning entrypoint** (`npm run migrate` / `node migrations/migrate.js`), with all existing `evaluateMigrationPolicy()`, advisory lock, and checksum verification guards intact.
2. **Keep `server.js` decoupled from schema provisioning** (`AUTO_MIGRATE` disabled by default in `PRODUCTION`).
3. **Deployment Wiring:**
   - **Preferred (Cleanest Separation):** Configure Railway's **Pre-Deploy Command** to `node migrations/migrate.js` and change [Dockerfile](file:///d:/cwp%20customer%20data%20app/Dockerfile#L14) `CMD` to `["node", "server.js"]` (matching [Procfile](file:///d:/cwp%20customer%20data%20app/Procfile) and [package.json](file:///d:/cwp%20customer%20data%20app/package.json#L10)). Migrations run once per deploy before traffic shifts, and container restarts do not re-run `migrate.js`.
   - **Minimal-Diff Alternative (No Railway Build/Deploy Setting Change Required):** Keep `Dockerfile` `CMD` as-is during initial blank-DB launch once `PROD_DB_HOSTS` is configured, and defer the `Dockerfile` `CMD` + Pre-Deploy split to a follow-up hardening change if desired.
