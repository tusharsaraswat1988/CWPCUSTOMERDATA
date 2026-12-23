# CWP Original Phase 10 — Stage 10.2 Test Report

**Document ID:** `CWP_PHASE_10_STAGE_10_2_TEST_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Branch / HEAD:** `feat/phase-1b-financial-integrity` @ `2fc70e3436100ebd8aa1b8e156500d586635a23c`

---

## 1. Execution Summary

All Stage 10.2 targeted suites, Vite production build, Playwright Chromium browser E2E checks, Phase 1A/1B security & financial suites, Phase 2–6 domain suites, and the full `npm test` regression suite executed after final edits with **zero failures**.

| Suite / Command | Scope Covered | Result | Exit Code |
|---|---|---|---:|
| `node -c server.js && node -c services/securityPolicyService.js` | Syntax integrity of modified backend entrypoints | **PASS** | `0` |
| `npm run build:admin` | React 19 + Vite production build (112 modules, lazy chunks `BookingsPage`, `OperationsPage`, `ContractsPage`, `DashboardPage`, `CustomersPage`, `LeadsPage`, `CataloguePage`, `PricingPackagesPage`) | **PASS (947ms)** | `0` |
| `node tests/test_phase10_stage10_2_operational_modules.js` | Drill-down URL query serialization, IST midnight/leap-year math, DCC & non-DCC status distinctions, overdue guard, SOT contract/entitlement calculations, 7-role D-17 `POST /api` RBAC, BU/City/Zone/Route scope isolation, `052`/`053`/`054` Not Integrated guards & Vanilla coexistence | **5 passed, 0 failed** | `0` |
| `node tests/test_phase10_stage10_1_command_centre.js` | Command Centre 12-widget API contract, `D17_ROLE_PERMISSIONS` alignment across 7 roles + `team_lead` + `field_staff`, no `ui-lab` in prod nav, BU/City/Zone fail-closed enforcement | **6 passed, 0 failed** | `0` |
| `node tests/test_phase8_react_admin.js` | Vite dist assets, code-split chunks (including `BookingsPage`, `OperationsPage`, `ContractsPage`), CWP tokens, coexistence routing, CSRF | **5 passed, 0 failed** | `0` |
| `node tests/test_phase8_browser_e2e.js` | Headless Chromium UI E2E (mocked HTTP API): LoginGate, Command Centre, Customers CRUD, Leads/Catalogue/Pricing, Vanilla bridge, mobile drawer, supervisor nav/route guard on `/finance` & `/bookings`, Command Centre drill-down to `/operations`, distinct DCC badges, `/bookings?tab=slots` (`053`), `/contracts?tab=not_integrated` (`052`/`054`) | **6 passed, 0 failed** | `0` |
| `node tests/test_phase1a_security.js` | Dispatcher policy coverage, auth/CSRF/CORS isolation, PIN security, upload security, staff/admin boundary invariants | **25 passed, 0 failed** | `0` |
| `node tests/test_phase1b_financial_integrity.js` | Server pricing, payment allocation ceiling, rollback on audit failure, idempotent offline credit deduction, cron IST scoping | **13 passed, 0 failed** | `0` |
| `node tests/test_phase2_d17_rbac.js` | All 7 D-17 canonical roles + multi-city/zone/route fail-closed boundaries | **10 passed, 0 failed** | `0` |
| `node tests/test_phase3_catalogue_pricing_entitlements.js` | Phase 3 in-memory catalogue, solar slabs & entitlement engine verification | **6 passed, 0 failed** | `0` |
| `node tests/test_phase4_booking_calendar_slots.js` | Phase 4 in-memory calendar, slots, locking & DCC recurrence | **5 passed, 0 failed** | `0` |
| `node tests/test_phase5_contracts.js` | Phase 5 in-memory contract lifecycle, Solar AMC & carry-forward checks | **11 passed, 0 failed** | `0` |
| `node tests/test_phase6_finance.js` | Stage 10.1 advance billing default, pending verification receivables handling & GST/ledger invariants | **9 passed, 0 failed** | `0` |
| `npm test` | Repository default regression suite (18 suites incl. `test_leads_convert_catalog_qa.js` + `e2e_brd/run_e2e.js --self-test --dry-run` validating 132 cases) | **PASS** | `0` |

---

## 2. Defect Found & Fixed During Testing

- **Legacy Customer Unavailable Note Matching in `OperationsPage.jsx`:**
  - *Symptom:* First run of `test_phase10_stage10_2_operational_modules.js` failed on assertion `{ status: 'completed', notes: 'Car nhi hai' }` returning `'completed'` instead of `'car_not_available'`.
  - *Fix:* Aligned `classifyDccStatus` regex with `bookingConsumablesRepo.js` (`/(car_not_present|car\s*nhi\s*hai|car\s*nahi\s*hai|not\s*available)/i`).
  - *Verification:* Rebuilt Vite (`npm run build:admin`) and re-ran `test_phase10_stage10_2_operational_modules.js` -> `5 passed, 0 failed`.
- **Browser E2E Selector Disambiguation in `test_phase8_browser_e2e.js`:**
  - *Fix:* Scoped table status badge assertions (`table >> text=Work Completed`, `table >> text=Customer Unavailable`, `table >> text=Company Missed Work`) so Chromium checks visible `StatusBadge` cells rather than hidden `<select><option>` elements.

---

## 3. Honesty & Mock Scope Statement

- Browser E2E (`test_phase8_browser_e2e.js`) and Phase 2–6 backend domain tests use mocked HTTP routes / in-memory stores.
- **No staging or production database commands, DDL/DML queries, or migrations (`049`–`056`) were executed.** Live staging PostgreSQL verification remains gated under Track B.
