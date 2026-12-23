# CWP Database Environment Topology

**Document ID:** `CWP_DATABASE_ENVIRONMENT_TOPOLOGY`  
**Workstream:** Track B2B-1B — Existing Neon Environment & Production Data Alignment  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Branch / HEAD:** `handoff/office-laptop-dec-2026` @ `3855f7eab9837dea5dad1d6f4ac11b257083c71a`

---

## 1. Environment Discovery Findings

1. **Authoritative Workspace (`E:\CWP DATA APP\cwp customer data app`):**
   - **No `local.env` file exists** in the repository or parent directory.
   - Contains `.env.example` only (`.env` is absent and gitignored).
   - `server.js` and `migrations/migrate.js` load `.env` from the workspace root when present; `db/connectionResolver.js` and `db/index.js` consume `DATABASE_URL` (and optional `DATABASE_URL_UNPOOLED` / `USE_UNPOOLED`).
   - **Current `npm test` (19 steps), Stage 10.3 tests, Track B1 adapter tests, and Track B2B-1A preflight tests** all run with **mocked/local fixtures** and do **not** require a live Neon database connection.
2. **Parent Workspace (`E:\CWP DATA APP\`):**
   - Contains `.env` (`1049 bytes`) and `.env.prod.txt` (`518 bytes`) outside the authoritative repo. Untouched and unread for credentials per Track B2B-1B security rules.
3. **Railway Production Neon (Verified via `AUTH-PROD-SCHEMA-READ`, `2026-12-16`):**
   - **Neon Project:** `CWP DATA PRODUCTION` (`tiny-band-64812059`)
   - **Branch:** `production` (`br-icy-resonance-aoscu22e`)
   - **Database:** `neondb` (`PostgreSQL 18.7`)
   - **Deployment:** Railway Nixpacks (`Procfile: web: node migrations/migrate.js && node server.js`), `DATABASE_URL` injected via Railway service variables.
   - *(Historical note: Nov 21 `PHASE_2A_RAILWAY_READINESS.md` referenced an earlier `cwp_customer_db` / `royal-river-43863980` target; `AUTH-PROD-SCHEMA-READ` on `2026-12-16` is the authoritative live production topology.)*

---

## 2. Recommended Simplest Safe Staging Strategy

- **Keep existing local testing untouched** (mocked/offline suites continue running without Neon dependencies).
- **Provision one isolated Neon staging branch (`staging/track-b2`)** cloned from `production` (`br-icy-resonance-aoscu22e`) for:
  1. Read-only preflight verification via `scripts/track-b2/staging-preflight/` (`CWP_STAGING_DATABASE_URL`).
  2. Rehearsing Migrations `049`–`056` + `VNS-HQ` backfill + `-₹300` reconciliation.
  3. Live Track B1 repository adapter integration testing and `/api/v1/*` DI cutover verification before any production action.
