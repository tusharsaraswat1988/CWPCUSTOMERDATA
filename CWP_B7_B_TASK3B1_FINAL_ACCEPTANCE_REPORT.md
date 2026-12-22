# CWP — B7-B Task 3B.1: Final Acceptance Report

**Timestamp (IST):** 2026-12-22 11:02:00 IST  
**Final Verdict:** **PASS — ADMIN AND STAFF AUTHENTICATION ACCEPTED**

---

## 1. Acceptance Summary

1. **Defect 1 (`scripts/seed_dev_db.js` `hashTestPassword`):** Fixed `scryptSync` key length from `64` to `32` (`{ N: 16384, r: 8, p: 1 }`), matching `services/authService.js` `verifyPasswordScrypt()`. All 4 seeded Admin accounts (`test_superadmin`, `test_admin`, `test_ops_mgr`, `test_finance`) authenticate cleanly (`200`).
2. **Defect 2 (`routes/v1/workforceRouter.js` `reset-pin` & `unlock`):** Fixed positional arguments to options objects `{ staffId, newPin, adminUser }` and `{ staffCodeOrId, adminUser }`.
3. **Staff PIN Provisioning & Authentication:** Provisioned PINs via `POST /api/v1/workforce/staff/:staffId/reset-pin` for `TST-SUP-01` and `TST-CLN-01..03`. All 4 Staff accounts authenticate (`200`) and are isolated from Admin routes (`403`).
4. **Sequential Regression Verification:** All **13 / 13** regression suites passed (Task 3B.1 Auth Remediation, B7-A, B7-B1, Phase 11.4, Phase 10.1–10.3, Geofence Unit & PG, B5-C, B5-D, B6 Acceptance, B6 Playwright Browser E2E).

---

## 2. Non-Blocking Observations

- `scripts/seed_dev_db.js` seeds `test_admin`, `test_ops_mgr`, and `test_finance` with role strings `'admin'`, `'ops_manager'`, `'finance'` instead of D-17 role keys (`business_unit_admin`, `city_manager`, `finance_admin`). They authenticate (`200`) and are fail-closed by D-17 RBAC (`0` permissions).

---

## 3. Safety Confirmation

- DB-DEV (`ep-weathered-frost-bi6gwflo` / `neondb`) was preserved without a second reset.
- Zero DDL/migrations executed; schema and migration files untouched.
- Production, `.env.prod*`, Railway, and Google Sheets remained completely untouched.
