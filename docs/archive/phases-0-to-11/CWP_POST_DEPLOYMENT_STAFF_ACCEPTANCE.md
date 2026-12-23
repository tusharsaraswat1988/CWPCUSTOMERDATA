# CWP Post-Deployment Staff Acceptance Report

**Date:** 2026-12-16  
**Domain:** `https://cwpdetailers.in`  
**Railway Project:** `CWP DETAILERS PROD` (`b235e7c0-a6bf-4940-9196-fbade39540c4`)  
**Current Active Production Deployment (Rollback Target):** `3d49a137-a00e-47df-b99e-412798c0fb8b` (commit `d89542f` on `main`, `SUCCESS`)

---

## 1. Execution Status Matrix

| Category | Status | Details |
|---|---|---|
| **Implemented** | **Yes** | `staffRepo.js`, `adminService.js`, `server.js` (D-17 RBAC + BU/City/Zone/Employment fields), `StaffFormDialog.jsx`, `StaffPage.jsx`, plus P0 fixes in `CustomersPage.jsx`, `LeadsPage.jsx`, `CataloguePage.jsx`, `BookingsPage.jsx`. |
| **Tested Locally** | **Yes** | `npm run build:admin` (PASS), `npm run build:staff` (PASS), `npm test` (PASS), `node tests/test_staff_crud_lifecycle.js` (4/4 PASS), `node tests/test_staff_crud_browser_e2e.js` (Playwright Chromium E2E PASS). |
| **Tested in Isolated DB** | **Deferred / Not Run** | Browser E2E ran against isolated `NODE_ENV=test` local server (`local_data.json` mode); `TEST_DATABASE_URL` isolated Neon branch was not separately provisioned in this session. |
| **Verified in Live Production Browser** | **Pending Deployment** | `https://cwpdetailers.in/health` verified healthy (`neon_postgresql`, `databaseHealthy: true`). New Staff CRUD changes are not yet deployed to Railway because Railway CLI (`railway up`) is not installed locally and Git commit/push was held per *"Do not commit or push additional Git changes unless separately authorized."* |

---

## 2. Deployment & Rollback Plan

1. **Pre-Deployment Gate:** All local builds, unit/RBAC tests, and Playwright E2E tests have passed.
2. **To Deploy:** Authorize `git commit` + `git push origin main` (which triggers Railway auto-deploy / `railway_mcp` deployment) OR run `railway up` via Railway CLI.
3. **Rollback Target:** `3d49a137-a00e-47df-b99e-412798c0fb8b` (`can roll back: true` in `CWP DETAILERS PROD`).
4. **Post-Deployment Verification Checklist:**
   - Open `https://cwpdetailers.in/admin/staff` and confirm `Add Staff` and `Edit` buttons appear for authorized roles.
   - Verify existing 4 staff records remain intact (`STF01`–`STF04`).
   - Verify non-authorized roles receive HTTP 403 on `saveStaffMember` / `resetStaffPin`.
   - Verify zero console errors and zero HTTP 5xx responses.
