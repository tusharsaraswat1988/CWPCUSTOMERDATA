# CWP Phase 11.3 Production Deployment Architecture

**Document ID:** `CWP_PHASE_11_3_PRODUCTION_DEPLOYMENT_ARCHITECTURE`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Repository:** `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA.git`  
**Current Workspace Branch / HEAD:** `handoff/office-laptop-dec-2026` @ `3855f7eab9837dea5dad1d6f4ac11b257083c71a`

---

## 1. Verified vs Inferred Deployment Topology

| Component | Configuration / Evidence | Status |
|---|---|---|
| **Runtime** | Node.js `>=18.0.0` (`package.json:7`), single monolith HTTP server (`server.js`) | **Verified** |
| **Process Entry (`Procfile` / `npm start`)** | `web: node migrations/migrate.js && node server.js` | **Verified** *(Flagged: auto-migrate on boot should be separated before live `049`–`056` rollout)* |
| **Admin React Build** | `npm run build:admin` (`vite.config.js`, `base: '/admin-react/'`, `outDir: 'public/admin-react'`, `sourcemap: false`) | **Verified** |
| **Staff React Build** | `npm run build:staff` (`vite.staff.config.js`, `base: '/staff-react/'`, `outDir: 'public/staff-react'`, `sourcemap: false`) | **Verified** |
| **Static Asset & SPA Routing (`server.js`)** | `/admin/react` -> `public/admin-react/index.html`; `/staff/react` -> `public/staff-react/index.html`; `/admin` -> `public/admin-v2/index.html`; `/admin-v2` -> `302 /admin`; `/staff` -> `Index.html`; `/icons/*` -> `icons/*` | **Verified** |
| **Health Check** | `GET /health`, `/healthz`, `/ping` (`server.js:2226`) returning JSON `{ status: 'ok', databaseHealthy, adminConfigured, cloudinary }` | **Verified** |
| **Railway Service & Production Branch** | `.env.example:12` references `cwpdata.up.railway.app`; Railway project/branch bindings are external to repo | **Inferred** (not verifiable without Railway access) |
