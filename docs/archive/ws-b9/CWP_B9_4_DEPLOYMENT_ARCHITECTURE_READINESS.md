# CWP Phase B9 — WS-B9.4: Deployment Architecture & Co-Location Readiness

**Date (`Asia/Kolkata`):** 2026-12-22  
**Status:** Architecture blueprint only — **no Railway or Production changes executed**.

---

## 1. Target Runtime Topology

| Layer | Component | Notes |
|---|---|---|
| **Admin Frontend** | Static SPA served by `server.js` at `/admin` (`public/admin-react/`) | React 19 + Vite 6 + Tailwind v4; `Cache-Control: public, max-age=86400` on hashed assets. |
| **Staff PWA** | Static PWA served by `server.js` at `/staff` (`public/staff-react/`) | Scoped Service Worker (`/staff/sw.js`) + IndexedDB (`cwp_staff_react_offline_v1`). |
| **Canonical Backend** | Node.js modular monolith (`server.js` -> `routes/v1/*`) | Enforces D-17 RBAC, CSRF (`cwp_csrf`), `HttpOnly`/`SameSite=Lax`/`Secure` cookies, `CWP_V1_PG_GUARD=strict`. |
| **Database** | Neon PostgreSQL (`ap-southeast-1` Singapore) | Pooled (`DATABASE_URL`) for runtime; unpooled (`DATABASE_URL_UNPOOLED`) for `migrations/migrate.js` only. |
| **Media / Push** | Cloudinary (`cloudinary` SDK) & Web Push (`web-push`) | Photo proof validation via magic bytes (`mediaSecurityService.js`). |
| **Observability** | `/health` + structured JSON logs (`lib/logger.js`) | `X-Request-Id` correlation across HTTP and audit logs. |

---

## 2. Infrastructure Co-Location Evaluation (`ap-southeast-1`)

- **Current Benchmark Evidence (Local Windows -> Neon `ap-southeast-1`):**
  - ~110 ms TLS RTT per DB query caused `GET /api/v1/crm/customers` (`1,798.4 ms` p95) and `GET /api/v1/command-centre/overview` (`3,306.6 ms` p95 at 10c) to exceed targets despite Postgres `EXPLAIN ANALYZE` execution times of `< 1.1 ms`.
- **Expected Co-Location Impact:** Deploying the Node.js application in `ap-southeast-1` (same region as Neon) reduces per-query RTT from ~110 ms to ~1–3 ms.
- **Limitations & Required Code Follow-Up:** Co-location alone does not eliminate `crm/customers` 500-row hydration payload size (~58 KB) or 10-connection pool queueing under burst load; server-side pagination (`limit=50`) and `PG_POOL_MAX` tuning remain recommended.
- **Post-Co-Location Benchmark Criteria:** `GET /api/v1/crm/customers` p95 `< 500 ms`, `GET /api/v1/command-centre/overview` p95 `< 1,000 ms`, error rate `< 1%`.
- **Rollback Strategy:** Revert Railway service to previous release tag; no DB schema changes required for co-location.
