# CWP WS-B10.2 — Remediation Changelog

**Date (`Asia/Kolkata`):** 2026-12-22

| File | Change Type | Summary |
|---|---|---|
| `lib/loadDevTestEnv.js` | **Added** | Safe DB-DEV read-only `.env` loader guarded by `testDbGuard.js` (`ep-weathered-frost-bi6gwflo`); never reads `.env.prod*` and never exports `TEST_DATABASE_URL`. |
| `tests/test_b9_6_workflow_assurance.js` | **Updated** | Wired `loadSafeDevTestEnv()` so live DB-DEV read-only consistency checks run automatically instead of skipping when `DATABASE_URL` is not pre-exported. |
| `tests/test_b9_7_gap_closure.js` | **Updated** | Wired `loadSafeDevTestEnv()` and ensured clean DB pool shutdown (`db.close()` + `process.exit(0)`). |
| `tests/test_b5_b2_security_and_tx_remediation.js` | **Updated** | Reconciled Tests `7` and `8` from deleted `services/dccService.js` / `POST /api` `generateDccDailyJobs` to verify retired artifact absence + canonical `contractsRouter.js` (`ops.contracts.*`) and `opsRouter.js` (`ops.routes.manage`) enforcement; kept Block `9` strictly gated behind `TEST_DATABASE_URL`. |
| `tests/test_phase10_4_integration_contracts.js` | **Updated** | Reconciled Checks `1`–`3` to assert zero legacy `postAction()`/`postStaffAction()`, verify `124` Admin + `15` Staff `/api/v1/*` integrations and `restRequest` `401`/`403` separation; added Check `5` verifying cookie-mutation `403 CSRF_INVALID` and `X-CSRF-Token` header wiring; guarded `!res.headersSent`. |
| `tests/test_phase1_closure.js` | **Updated** | Reconciled Tests `6.1`, `6.2`, `7.1` from retired `public/js/staff-portal.js`, `public/admin-v2/js/v2-bookings.js`, and `POST /api` bookings to verify retired artifact absence (`404` on retired `/api`), `staff-react` `JobsPage` failure handling, `BookingsPage`/`RoutesPage` `can_dcc` gating, and `/api/v1/bookings` + `/api/v1/workforce/me/today` auth/RBAC/validation/mass-assignment guards. |
| `admin-react/src/modules/PayrollAdvancesPanel.jsx` | **Fixed** | Fixed `Staff Member` dropdown options (`s.fullName || s.name || s.staffName`, `s.staffCode || s.staff_code`, `s.dbId || s.id`) resolving `"undefined ()"` labels caught during live browser regression. |
| `public/admin-react/*` | **Rebuilt** | Rebuilt React Admin production bundle (`npm run build:admin`, exit `0`). |
