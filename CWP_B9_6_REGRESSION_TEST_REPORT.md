# CWP WS-B9.6 — Regression Test Report

**Timestamp (`Asia/Kolkata`):** 2026-12-22 17:52 IST  
**Database Target:** Neon DB-DEV (`ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech`)

---

## 1. Post-Edit Build, Typecheck & Regression Suite Execution

| Command | Result | Scope & Notes |
|---|---|---|
| `npm run build:admin` | **PASS** (`1.85s`) | Rebuilt `public/admin-react/` (`130` modules transformed, `0` errors) |
| `npm run build:staff` | **PASS** (`1.32s`) | Rebuilt `public/staff-react/` (`106` modules transformed, `0` errors) |
| `npm run typecheck:staff` | **PASS** (`0` errors) | TypeScript `--noEmit` check on `staff-react/jsconfig.json` |
| `node --env-file=.env tests/test_b9_6_workflow_assurance.js` | **PASS** (`3/3`) | Finance reject decision & pending BU scope; Payroll & Workforce cross-BU/city isolation; Live DB-DEV receivables/Command Centre/D-18 checks |
| `node --env-file=.env tests/test_b9_5_closure.js` | **PASS** (`4/4`) | 401 auth, CRM pagination/sort/scope, Command Centre D-17 RBAC, Reports D-18/CSRF/CSV sanitization |
| `node --env-file=.env tests/test_b9_2_approved_and_fail_closed.js` | **PASS** (`3/3`) | D-12, D-13, D-01/D-19/D-20, D-10 fail-closed guards; D-08 & D-18 isolation |
| `node tests/test_d09_training_pay_policy.js` | **PASS** (`3/3`) | D-09 config validation, PAID roles, HTTP RBAC & BU isolation |

## 2. Pre-Edit Baseline Suites Executed Against DB-DEV

| Command | Result | Scope & Notes |
|---|---|---|
| `node --env-file=.env tests/test_b9_3_integrated_rc.js` | **PASS** (`6/6`) | CRM/Catalogue/Slots/Routes, DCC Renewals, Solar fail-closed, Workforce/Staff `/me/*`, Finance AR/CSRF, Admin+Staff Playwright smoke |
| `node --env-file=.env tests/test_b8_2_isolation_and_offline.js` | **PASS** (`4/4`) | OfflineSyncService idempotency, Multi-city Admin Playwright isolation, IndexedDB persistence across reload, 503 recovery sync |
| `node --env-file=.env tests/test_b8_4_remediation.js` | **PASS** (`3/3`) | Legacy CRM D-17 RBAC, Fuel claims D-10 fail-closed, Admin LoginGate browser sign-in |

## 3. Live Browser Verification (`/browser` Subagent)
- **Target:** `http://127.0.0.1:5998/admin` and `http://127.0.0.1:5998/staff` (verified via `BROWSER_HOST_FACTS`: `visited_origins: http://127.0.0.1:5998`, `blocked_origins: none`).
- **Result:** Both React Admin V2 LoginGate (`CWP Admin — Operations Portal`) and Staff PWA LoginGate (`CWP Staff — Field Operations`) rendered with `200 OK`, all form controls visible and enabled, and `0` console or uncaught page errors.
