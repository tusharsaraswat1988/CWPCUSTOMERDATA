# CWP Phase B9 — WS-B9.5: Security & Regression Verification Report

**Date (`Asia/Kolkata`):** 2026-12-22  
**Database Target:** Neon DB-DEV (`ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech`)  
**Status:** **ALL SUITES & BUILDS PASSED**

---

## 1. Build & Typecheck Verification

| Check | Command | Result |
|---|---|---|
| Admin React Build | `npm run build:admin` | **PASS** (`2.63s`, 130 modules, `ReportsPage` chunk `18.59 kB`) |
| Staff React Build | `npm run build:staff` | **PASS** (`1.40s`, 106 modules) |
| Staff Typecheck | `npm run typecheck:staff` | **PASS** (`0` errors) |

---

## 2. Automated Security & Regression Suites

| Suite | Scope Verified | Result |
|---|---|---|
| `node tests/test_b9_5_closure.js` | Unauthenticated `401`, CRM pagination (`page`, `limit`, invalid params `400`, search, sort, zero cross-page duplicates, cross-BU/city `403`), Command Centre 12 widgets + D-17 `restricted`, Reports/D-18 payroll isolation (`403` for non-payroll/Staff), CSRF `403`, CSV formula sanitization | **PASS (4/4 groups)** |
| `node tests/test_phase10_stage10_1_command_centre.js` | `routeRegistry.js` D-17 alignment (14 routes including `/reports`, 7 IA groups), all 7 D-17 roles + aliases, PG vs unavailable honesty, BU/city/zone isolation | **PASS (6/6)** |
| `node tests/test_b7_a_v1_api_migration.js` | Zero legacy `POST /api` in React apps, `/api/v1/auth/*`, `/org/*`, `/crm/*`, `/finance/*`, `/workforce/*`, `/ops/*` RBAC & BU isolation | **PASS (7/7)** |
| `node tests/test_b9_3_integrated_rc.js` | Integrated CRM, Catalogue, Slots, Routes, DCC Contracts, Solar fail-closed, Workforce/D-18, Finance, Playwright browser smoke | **PASS (6/6 scenarios)** |
| `node tests/test_b8_4_remediation.js` | Legacy `/api/customers` & `/api/leads` D-17 RBAC & scope, D-10 fuel claim fail-closed, `LoginGate.jsx` sign-in for all 4 named accounts | **PASS (3/3)** |
