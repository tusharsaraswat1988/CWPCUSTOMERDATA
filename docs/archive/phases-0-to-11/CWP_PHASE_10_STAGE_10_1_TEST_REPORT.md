# CWP Original Phase 10 — Stage 10.1 Test & Build Verification Report

**Document ID:** `CWP_PHASE_10_STAGE_10_1_TEST_REPORT`  
**Date:** 2026-12-16 03:39:23 +05:30 (`Asia/Kolkata`)  
**Branch / HEAD:** `feat/phase-1b-financial-integrity` @ `2fc70e3436100ebd8aa1b8e156500d586635a23c`  
**Database Isolation Note:** All suites executed locally against isolated in-memory stores / mocked PostgreSQL clients (`DATABASE_URL=''` / `NODE_ENV=test`). Zero production or staging databases were accessed or modified.

---

## 1. Build & Syntax Checks

| Check | Command | Outcome | Exit Code |
|---|---|---|---|
| React Admin Production Build | `npm run build:admin` (`vite build --config vite.config.js`) | Pass — 107 modules transformed (`981ms`), emitted `public/admin-react/` | `0` |
| Backend Syntax Verification | `node --check server.js`, `commandCentreService.js`, `commandCentreRouter.js`, `router.js`, `billingIntegrationService.js`, `receivablesService.js`, `reconciliationService.js`, `financeRouter.js` | Pass (all 8 files valid) | `0` |

---

## 2. Targeted Stage 10.1 & Regression Test Results

| Suite | Scope & Isolation | Passed | Failed | Exit Code |
|---|---|---:|---:|---:|
| [`tests/test_phase10_stage10_1_command_centre.js`](file:///d:/cwp%20customer%20data%20app/tests/test_phase10_stage10_1_command_centre.js) | `routeRegistry.js` D-17 canonical alignment, 7 roles + `team_lead` + `field_staff`, `ui-lab` removal, 12-widget contract (PG vs `unavailable` / zero fake zeros), HTTP `/api/v1/command-centre/*` BU/city/zone/route isolation & `050` fail-closed guard | 6 | 0 | `0` |
| [`tests/test_phase8_react_admin.js`](file:///d:/cwp%20customer%20data%20app/tests/test_phase8_react_admin.js) | React Admin chunks, brand tokens, `/admin` vs `/admin/react` coexistence, canonical D-17 route permissions, 7 IA groups, `ui-lab` exclusion | 5 | 0 | `0` |
| [`tests/test_phase8_browser_e2e.js`](file:///d:/cwp%20customer%20data%20app/tests/test_phase8_browser_e2e.js) | Headless Chromium (`1280x800` + `390x844` mobile) + mocked API: LoginGate, Command Centre live/not-integrated/alerts rendering, Customers CRUD, Leads/Catalogue/Pricing/Finance bridge, and `supervisor` nav/guard enforcement | 5 | 0 | `0` |
| [`tests/test_phase6_finance.js`](file:///d:/cwp%20customer%20data%20app/tests/test_phase6_finance.js) | In-memory & mocked HTTP: manual payments, `advance` default vs `periodic_contract` contract billing, `pending_verification` non-reduction of receivables, `verifyManualPayment` (`confirm`/`reject` + idempotency), HTTP `/payments/pending` & `/payments/:id/verify`, GST, refunds, reconciliation | 9 | 0 | `0` |
| [`tests/test_phase2_d17_rbac.js`](file:///d:/cwp%20customer%20data%20app/tests/test_phase2_d17_rbac.js) | D-17 7-role RBAC, Varanasi vs Noida isolation, fail-closed `orgAccessRepo`, escalation stripping, concurrent `convertLead` idempotency | 10 | 0 | `0` |
| [`tests/test_phase2_platform_foundation.js`](file:///d:/cwp%20customer%20data%20app/tests/test_phase2_platform_foundation.js) | Org scope containment, CRM lead SM, asset delete guards, customer merge, S-13 rate limits, observability, outbox | 12 | 0 | `0` |
| [`tests/test_phase1a_security.js`](file:///d:/cwp%20customer%20data%20app/tests/test_phase1a_security.js) | Security policy, session/CSRF/CORS isolation, staff capability guards, KYC upload/streaming, PIN remediation | 25 | 0 | `0` |
| [`tests/test_phase1b_financial_integrity.js`](file:///d:/cwp%20customer%20data%20app/tests/test_phase1b_financial_integrity.js) | Phase 1B financial subledger, `paymentsRepo`, server-side pricing/allocation invariants, cron jobs | 13 | 0 | `0` |
| [`tests/test_phase1c_migration_safety.js`](file:///d:/cwp%20customer%20data%20app/tests/test_phase1c_migration_safety.js) | Migration runner discovery, drift rejection, advisory locks, rollback, `startupSafety`, `schemaPreflight` | 9 | 0 | `0` |
| [`tests/test_leads_convert_catalog_qa.js`](file:///d:/cwp%20customer%20data%20app/tests/test_leads_convert_catalog_qa.js) | Fixed cache-buster assertion (`v2-leads.js?v=2.2.7`), live catalog conversion UI, `convertLeadToCustomer` tx safety | 3/3 checks (PASS) | 0 | `0` |

---

## 3. Full Baseline Chained Suite (`npm test`)

Command: `npm test` (executes all 19 chained scripts in `package.json`, including `test_leads_convert_catalog_qa.js`, `e2e_brd/run_e2e.js --self-test --tier=all --browser=http` [132 cases], and `e2e_brd/run_e2e.js --dry-run` [132 cases]).

- **Outcome:** **PASS** (previously failed at step 17/19 on `test_leads_convert_catalog_qa.js`; now all 19/19 steps passed).
- **Exit Code:** `0`

---

## 4. Failures Encountered & Fixed During Implementation

1. **Permission Key Validation Catch (`test_phase10_stage10_1_command_centre.js` run 1):** `ops.staff.progress.view` on `/operations` was present under `supervisor` in `D17_ROLE_PERMISSIONS` but omitted from `superadmin` keys. Resolved by using canonical `['ops.work.verify', 'ops.routes.manage']` (present on `superadmin`, `business_unit_admin`, `city_manager`, and `supervisor`). Re-run passed.
2. **Widget #12 Unconfigured DB Catch (`test_phase10_stage10_1_command_centre.js` run 2):** When `pgConfigured === false`, Widget #12 returned `{ totalAlerts: 0, alerts: [], unavailableSourcesCount: 11 }` instead of `metrics: null`. Fixed in `services/commandCentreService.js` so `metrics` is `null` whenever `status === 'unavailable'`. Re-run passed (`6 passed, 0 failed`, exit `0`).
