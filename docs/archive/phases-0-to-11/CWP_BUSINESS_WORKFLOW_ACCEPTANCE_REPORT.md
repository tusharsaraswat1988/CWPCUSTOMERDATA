# CWP — Business Workflow Acceptance & Integration Validation Report

**Document ID:** `CWP_BUSINESS_WORKFLOW_ACCEPTANCE_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16 16:00 +05:30`  
**Branch / HEAD:** `handoff/office-laptop-dec-2026` @ `3855f7eab9837dea5dad1d6f4ac11b257083c71a` (all uncommitted workspace changes preserved)  
**Target Server:** `node server.js` on `http://127.0.0.1:3299` (`NODE_ENV=development`, `DATABASE_URL=""`, isolated `DATA_FILE` copy)  
**Neon Hold Status:** **ACTIVE** (zero Neon connections, zero `DATABASE_URL` probing, zero migrations `049`–`056`, zero DDL/DML/backfills)

---

## 1. Executive Summary & Four Independent Conclusions

1. **UI and Application Functionality:**
   - **PASS (with honest DB-unavailable states):** Both React Admin (`/admin/react`, desktop `1440x900` & mobile `390x844`) and React Staff PWA (`/staff/react`, mobile `390x844`) render cleanly with `0` uncaught JS console/page errors, enforce `HttpOnly` cookie + CSRF authentication (`401`/`403` on unauthenticated/invalid credentials, `409` on Staff single-device lock), and surface honest `Not Integrated` / `Database Unavailable` states when `DATABASE_URL` is absent.
   - **UI-to-Persistence Gaps Found:** React Admin `/customers` Add Customer form submits `phone` / `vehicles` fields that `local_data.json` fallback `saveCustomer` drops (`mobile`/`carNumber` saved empty, and UI shows `500` from background `org/business-units` & `org/cities` calls — `DEF-WF01-01`); `/contracts` main list reads `persistenceMode: unavailable` rather than the in-memory `/api/v1/contracts` store.

2. **Database-Independent Business Workflow Functionality:**
   - **PARTIAL (`VERIFIED_IN_MEMORY` + `VERIFIED_PERSISTENT_LEGACY`):**
     - **Can be safely demonstrated & operated locally (in-memory / `DATA_FILE`):**
       - **WF-01 (CRM Core):** `saveCustomer`, `getAllCustomers`, `updateCustomer`, `saveLead`, `getLeads`, `updateLeadStage`, `convertLead` persist to `DATA_FILE` (`VERIFIED_PERSISTENT_LEGACY`). Multi-location/profile (`saveCustomerLocation`, `getCustomerProfile`) require PG (`BLOCKED_BY_NEON`).
       - **WF-02 (Catalogue & Pricing v1):** `/api/v1/catalogue/*` versioning, publishing, vehicle-segment pricing (`5_seater` / `5_plus_seater`), add-on calculation, GST quote, and client-price tamper rejection (`400`) all pass **in-memory** (`VERIFIED_IN_MEMORY`).
       - **WF-03 (Bookings v1):** `/api/v1/bookings` slot availability, client financial override rejection (`400`), idempotent booking creation (`201`), and cancellation (`200`) pass **in-memory** (`VERIFIED_IN_MEMORY`).
       - **WF-04 (Staff Auth & Work Execution):** `verifyStaffPin`, `/api/v1/workforce/me/today` (`200` on isolated staff session), legacy IDOR rejection (`403`), single-device lock (`409`), and v1 assign -> start -> complete + idempotent duplicate complete pass (`VERIFIED_IN_MEMORY` / `VERIFIED_PERSISTENT_LEGACY` for auth).
       - **WF-05 (DCC Operations v1):** `/api/v1/contracts` DCC create -> activate -> staff-assign -> reconcile (`consistent: true`) pass **in-memory** (`VERIFIED_IN_MEMORY`).
       - **WF-06 (Solar Operations v1):** `/api/v1/contracts` Solar AMC create (`half_yearly`, `full_advance` D-08) -> activate -> panel-count inspection (`12` panels) pass **in-memory** (`VERIFIED_IN_MEMORY`).
       - **WF-08 (Attendance & Payroll v1):** Compensation rule, D-10 missing-rate fail-closed (`400 FUEL_RATE_NOT_CONFIGURED`), km fuel claim submit/approve, joining-date proration, incentive tiers, payroll run submit/approve/finalize, and post-finalize immutability (`409`) pass **in-memory** (`VERIFIED_IN_MEMORY`).
     - **Blocked / Defective in DB-less Local Mode:**
       - **WF-07 (Finance v1):** GST policy + invoice generation (`₹1,000` + 18% GST = `₹1,180`) pass in-memory, **but** `POST /api/v1/finance/payments` fails with `404 RECEIVING_ACCOUNT_NOT_FOUND` because `financeRouter.js` initializes `defaultReceivables` with an empty `receivingAccounts` Map and exposes no `POST /api/v1/finance/receiving-accounts` route (`DEF-WF07-01`).
       - **Restart Persistence:** Confirmed via server restart (`task-49` -> `task-158`) that `v1` services (`catalogue`, `bookings`, `contracts`, `finance`, `payroll`) reset to `0` records on restart (`IN-MEMORY`), and `saveStaffMember` in `local_data.json` mode did not survive server restart (`DEF-WF04-02`).

3. **Persistent PostgreSQL Business Functionality:**
   - **BLOCKED BY NEON (`0%` Live PG Verified in This Mission):** All PostgreSQL-backed legacy endpoints (`createBooking`, `saveService`, `saveAddon`, `savePackage`, `saveCustomerLocation`, `getCustomerProfile`, `getFinanceBootstrap`, `getPayments`, `adminGetStaffAttendance`, `getAllRoutes`, `getAuditLogs`, `/api/v1/org/*`, `/api/v1/command-centre/*` live data) and Migrations `049`–`056` + Track B1 PG adapters remain unverified against live PostgreSQL until the Neon hold is lifted.

4. **Production Readiness:**
   - **NOT PRODUCTION READY (`BLOCKED`):** Cannot be accepted for production until: (a) Neon staging branch `staging/track-b2` is provisioned and Migrations `049`–`056` + Track B1 PG adapters are wired and integration-tested, (b) `DEF-WF01-01`, `DEF-WF04-01`, `DEF-WF04-02`, and `DEF-WF07-01` are resolved, (c) remaining Owner Policy Decisions (`D-01`–`D-07`, `D-10`–`D-15`, `D-19`, `D-20`, `CUST-P10`) are approved, and (d) physical Android/iOS Staff PWA UAT is completed.

---

## 2. Test Fixtures & Cleanup

All tests ran against an isolated copy of `local_data.json` stored outside the repository (`<artifactDir>/scratch/isolated_data.json`). Production data and the owner's `local_data.json` were **never modified**.

| Fixture ID | Entity Type | Identifier / Credentials | Scope | Cleanup |
|---|---|---|---|---|
| `TEST-CUSTOMER-WF01` | Customer (`DATA_FILE`) | `mobile: 9988776601`, `UP65WF0101` | WF-01..WF-06 | Isolated scratch `DATA_FILE` |
| `TEST-CUSTOMER-UI` | Customer (Browser UI) | `TEST-CUSTOMER-UI`, `cust_1797416850292_byr3j` | Browser WF-01 | Isolated scratch `DATA_FILE` |
| `TEST-LEAD-WF01` | Lead (`DATA_FILE`) | `phone: 9988776602`, Solar | WF-01 | Isolated scratch `DATA_FILE` |
| `TEST-V1-WASH-*` / `PKG-*` | Catalogue v1 (In-memory) | `5_seater: 500/1800`, `5_plus_seater: 650/2200` | WF-02..WF-05 | Cleared on server stop |
| `TEST-STF01` | Staff (`DATA_FILE` / API) | `phone: 9876500001`, `pin: 1234` | WF-04..WF-08 | Cleared on server stop |
| `TEST-STF02` | Staff IDOR Target | `phone: 9876500002`, `pin: 5678` | WF-04 IDOR | Cleared on server stop |
| `TEST-STF03` | Staff Browser User | `phone: 9876500003`, `pin: 1234` | Staff PWA Browser | Cleared on server stop |
| `TEST-SOLAR-01` | Solar Asset | `panelCount: 12`, `half_yearly`, `full_advance` | WF-06 | Cleared on server stop |
| `bu-vns` / `GST18_SAC998599` | Finance Tax Policy | `ratePct: 18`, `mode: exclusive`, `GSTIN: 09AAACC1234F1Z5` | WF-07 | Cleared on server stop |

---

## 3. Baseline Regression Suites (Executed Pre-Validation)

- `npm test` (`tests/test_phase1_closure.js` .. `tests/e2e_brd/run_e2e.js --dry-run`): **PASS** (Exit 0)
- `node tests/test_wp01_payroll_fuel_proration_incentives.js`: **4/4 PASS**
- `node tests/test_wp02_staff_me_today_auth.js`: **7/7 PASS**
- `node tests/test_d09_training_pay_policy.js`: **3/3 PASS**

---

## 4. Eight Business Workflow Matrices

### WF-01: CRM (Original SOT Phase 2 / Impl Phase 2)

| Step | Operation | Frontend | API / Endpoint | Backend / Persistence | Outcome & Evidence | Status |
|---|---|---|---|---|---|---|
| WF01-01 | Create Customer | `CustomersPage.jsx` / `POST /api` | `POST /api` (`saveCustomer`) | `server.js` -> `DATA_FILE` | API `200` (`cust_1797416784978_d0k03`); **survived server restart** (`isolated_data.json`). UI submit hit `DEF-WF01-01`. | `VERIFIED_PERSISTENT_LEGACY` (API) / `FAILED_DEFECT` (UI) |
| WF01-02 | Duplicate Prevention | `CustomersPage.jsx` | `POST /api` (`saveCustomer`) | `server.js` -> `DATA_FILE` | Repeat mobile `9988776601` returned `200` and upserted (1 record kept in `DATA_FILE`). | `VERIFIED_PERSISTENT_LEGACY` |
| WF01-03 | Edit Customer | `CustomersPage.jsx` | `POST /api` (`updateCustomer`) | `server.js` -> `DATA_FILE` | `200 OK` updated customer record. | `VERIFIED_PERSISTENT_LEGACY` |
| WF01-04 | Multi-Location / Profile | `CustomersPage.jsx` | `POST /api` (`saveCustomerLocation`, `getCustomerProfile`) | PG-only (`repos.customers`) | `503 Database not configured` when `DATABASE_URL` unset. | `BLOCKED_BY_NEON` |
| WF01-05 | Lead Create -> Stage -> Convert | `LeadsPage.jsx` | `POST /api` (`saveLead`, `updateLeadStage`, `convertLead`) | `server.js` -> `DATA_FILE` | `create=200`, `stage=200`, `convert=200`, `repeatConvert=200`. | `VERIFIED_PERSISTENT_LEGACY` |
| WF01-06 | Duplicate Detection v1 | — | `GET /api/v1/crm/customers/duplicates` | `crmRouter.js` | `200 OK` (`duplicates: []`). | `VERIFIED_IN_MEMORY` |

### WF-02: Catalogue and Pricing (Original SOT Phase 3 / Impl Phase 3)

| Step | Operation | Frontend | API / Endpoint | Backend / Persistence | Outcome & Evidence | Status |
|---|---|---|---|---|---|---|
| WF02-01 | Legacy Catalogue CRUD | `CataloguePage.jsx` | `POST /api` (`saveService`, `saveAddon`, `savePackage`) | PG-only (`repos.catalog`) | `400 [Database] CRITICAL: DATABASE_URL is not set in environment.` | `BLOCKED_BY_NEON` |
| WF02-02 | v1 Service/Addon/Package + Publish | — | `POST /api/v1/catalogue/{services,addons,packages}` + `/publish` | `catalogueService.js` (In-Memory) | `201`/`200`; reset to `0` after server restart. | `VERIFIED_IN_MEMORY` |
| WF02-03 | Quote Simulation & Tamper Guard | `PricingPackagesPage.jsx` | `POST /api/v1/catalogue/pricing/quote` | `pricingService.js` (In-Memory) | SUV (`650`) + Addon (`150`) + 18% GST = `₹944` (`200`). Client `unitPrice: 1` rejected (`400`). | `VERIFIED_IN_MEMORY` |

### WF-03: Booking (Original SOT Phase 4 / Impl Phase 4)

| Step | Operation | Frontend | API / Endpoint | Backend / Persistence | Outcome & Evidence | Status |
|---|---|---|---|---|---|---|
| WF03-01 | Legacy Booking Create | `BookingsPage.jsx` | `POST /api` (`createBooking`) | PG-only (`bookingService.js`) | `503 Database not configured`. | `BLOCKED_BY_NEON` |
| WF03-02 | Slot Availability & Financial Guard | `BookingsPage.jsx` | `GET /api/v1/bookings/slots`, `POST /api/v1/bookings` | `slotCapacityService.js`, `unifiedBookingService.js` (In-Memory) | `slots=200`; client `paymentStatus: 'paid', unitPrice: 0` rejected (`400`). | `VERIFIED_IN_MEMORY` |
| WF03-03 | Idempotent Create & Cancel | `BookingsPage.jsx` | `POST /api/v1/bookings`, `POST /api/v1/bookings/:id/cancel` | `unifiedBookingService.js` (In-Memory) | `create=201`, duplicate `idempotencyKey` returned same booking ID, `cancel=200`. | `VERIFIED_IN_MEMORY` |

### WF-04: Staff Assignment and Work Execution (Original SOT Phase 4 & 7 / Impl Phase 4, 7 & 9)

| Step | Operation | Frontend | API / Endpoint | Backend / Persistence | Outcome & Evidence | Status |
|---|---|---|---|---|---|---|
| WF04-01 | Staff Create & PIN Auth | `StaffPage.jsx`, `StaffLoginGate.jsx` | `POST /api` (`saveStaffMember`, `verifyStaffPin`) | `server.js` (In-memory `staffList` fallback) | `saveStaffMember=200`, `verifyStaffPin=200` (cookie+CSRF), wrong PIN=`401`, second device=`409`. Did not survive restart (`DEF-WF04-02`). | `VERIFIED_IN_MEMORY` / `FAILED_DEFECT` (restart) |
| WF04-02 | Staff Self-Scope `/me/today` | `TodayPage.jsx` | `GET /api/v1/workforce/me/today` | `workforceRouter.js`, `orgScopeService.js` | `200 OK` on isolated staff session; `403` when browser shares origin with Admin cookie (`DEF-WF04-01`). | `VERIFIED_IN_MEMORY` / `FAILED_DEFECT` (shared-origin) |
| WF04-03 | IDOR Rejection | — | `POST /api` (`getStaffData` for `TEST-STF02`) | `server.js` | `403 Forbidden` when `TEST-STF01` requests `TEST-STF02` data. | `VERIFIED_IN_MEMORY` |
| WF04-04 | Assign -> Start -> Complete -> Replay | — | `POST /api/v1/bookings/:id/{assign,start,complete}` | `unifiedBookingService.js` (In-Memory) | `assign=200`, `start=200`, `complete=200`, duplicate `complete` returned `idempotentReplay: true`. | `VERIFIED_IN_MEMORY` |
| WF04-05 | Offline Queue & Sync | `syncEngine.jsx` | IndexedDB `cwp_staff_react_offline_v1` | `offlineStore.js` | Verified in `test_phase9_browser_e2e.js` (5/5 PASS) and live UI queue panel (`Waiting for sync: 0`). | `VERIFIED_MOCKED_ONLY` |

### WF-05: DCC Operations (Original SOT Phase 5 / Impl Phase 5)

| Step | Operation | Frontend | API / Endpoint | Backend / Persistence | Outcome & Evidence | Status |
|---|---|---|---|---|---|---|
| WF05-01 | DCC Contract Create -> Activate -> Assign -> Reconcile | `ContractsPage.jsx` | `POST /api/v1/contracts`, `/{activate,staff-assign}`, `GET /reconcile` | `contractService.js`, `dccRecurrenceService.js` (In-Memory) | `create=201`, `activate=200`, `staff-assign=200`, `reconcile=200` (`consistent: true`). Unresolved `D-03`–`D-06` not invented. | `VERIFIED_IN_MEMORY` |
| WF05-02 | Legacy DCC Daily Jobs / Routes | `OperationsPage.jsx` | `POST /api` (`getAllRoutes`) | PG-only (`routesRepo.js`) | `500 DATABASE_URL is not set in environment`. | `BLOCKED_BY_NEON` |

### WF-06: Solar Operations (Original SOT Phase 6 / Impl Phase 5)

| Step | Operation | Frontend | API / Endpoint | Backend / Persistence | Outcome & Evidence | Status |
|---|---|---|---|---|---|---|
| WF06-01 | Solar AMC Create -> Activate -> Inspection | `ContractsPage.jsx` | `POST /api/v1/contracts`, `/activate`, `/inspections` | `solarAmcService.js`, `contractService.js` (In-Memory) | `create=201` (`half_yearly`, `full_advance` D-08), `activate=200`, `inspections=201` (`verifiedPanelCount: 12`). Unresolved `D-01,02,07,19,20` not invented. | `VERIFIED_IN_MEMORY` |

### WF-07: Finance (Original SOT Phase 8 / Impl Phase 1B & 6)

| Step | Operation | Frontend | API / Endpoint | Backend / Persistence | Outcome & Evidence | Status |
|---|---|---|---|---|---|---|
| WF07-01 | Legacy Manual Payment Ledger | `FinancePage.jsx` | `POST /api` (`getFinanceBootstrap`, `getPayments`) | PG-only (`paymentsRepo.js`) | `403 Forbidden: Business unit access denied` (requires PG UUID + `user_business_unit_access`). UI shows `Database Unavailable`. | `BLOCKED_BY_NEON` |
| WF07-02 | v1 GST Policy & Invoice Calculation | — | `POST /api/v1/finance/gst-policy`, `POST /api/v1/finance/invoices` | `gstInvoiceService.js` (In-Memory) | `gst-policy=200`, `invoices=201` (`₹1,000` + 18% GST = `₹1,180`). | `VERIFIED_IN_MEMORY` |
| WF07-03 | v1 Manual Payment -> Verify -> Allocate | — | `POST /api/v1/finance/payments` | `financeRouter.js`, `receivablesService.js` | `404 RECEIVING_ACCOUNT_NOT_FOUND` (no receiving accounts seeded or creatable via `/api/v1/finance/*` in DB-less mode — `DEF-WF07-01`). | `FAILED_DEFECT` |

### WF-08: Attendance and Payroll (Original SOT Phase 7 & 9 / Impl Phase 7)

| Step | Operation | Frontend | API / Endpoint | Backend / Persistence | Outcome & Evidence | Status |
|---|---|---|---|---|---|---|
| WF08-01 | Attendance PG Endpoints | `StaffPage.jsx`, `AttendancePage.jsx` | `POST /api` (`adminGetStaffAttendance`, `getStaffAttendance`) | PG-only (`staffAttendanceService.js`) | `500 DATABASE_URL is not set in environment`. | `BLOCKED_BY_NEON` |
| WF08-02 | Comp Rule & Missing D-10 Rate Fail-Closed | `PayrollPage.jsx` | `POST /api/v1/payroll/compensation-rules`, `/fuel-claims` | `compensationService.js`, `payrollEngineService.js` (In-Memory) | `comp=201`; unconfigured staff fuel claim rejected `400 FUEL_RATE_NOT_CONFIGURED`. | `VERIFIED_IN_MEMORY` |
| WF08-03 | Fuel Claim Submit -> Approve | — | `POST /api/v1/payroll/fuel-claims`, `/:id/approve` | `payrollEngineService.js` (In-Memory) | `submit=201`, `approve=200`. | `VERIFIED_IN_MEMORY` |
| WF08-04 | Payroll Run Calculate -> Finalize -> Lock | `PayrollPage.jsx` | `POST /api/v1/payroll/runs`, `/calculate`, `/submit`, `/approve`, `/finalize` | `payrollEngineService.js` (In-Memory) | `create=201`, `calculate=200`, `submit=200`, `approve=200`, `finalize=200`, post-finalize `calculate=409`. Run visible in live React Admin `/payroll` UI. | `VERIFIED_IN_MEMORY` |

---

## 5. Browser Acceptance & Screenshots

All browser checks ran against `http://127.0.0.1:3299` with `0` uncaught JS console/page errors. Screenshots are archived under `test-artifacts/acceptance-2026-12-16/`.

| Portal | Scenario | Viewport | Screenshot File |
|---|---|---|---|
| React Admin | Authorization Failure (`WrongPass123` -> `401`) | `1440x900` | [step_4_shot_1_admin_auth_fail.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/acceptance-2026-12-16/step_4_shot_1_admin_auth_fail.png) |
| React Admin | Dashboard Honest `Not Integrated` (12/12 Widgets) | `1440x900` | [step_6_shot_1_admin_dashboard_desktop.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/acceptance-2026-12-16/step_6_shot_1_admin_dashboard_desktop.png) |
| React Admin | Customer Form Validation Errors | `1440x900` | [step_12_shot_1_admin_cust_validation.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/acceptance-2026-12-16/step_12_shot_1_admin_cust_validation.png) |
| React Admin | Customer Post-Reload State (`DEF-WF01-01`) | `1440x900` | [step_14_shot_1_admin_cust_created.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/acceptance-2026-12-16/step_14_shot_1_admin_cust_created.png) |
| React Admin | Contracts `Database Unavailable` State | `1440x900` | [step_20_shot_1_admin_contracts.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/acceptance-2026-12-16/step_20_shot_1_admin_contracts.png) |
| React Admin | Finance `403` / `Database Unavailable` Banner | `1440x900` | [step_22_shot_1_admin_finance_db_unavail.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/acceptance-2026-12-16/step_22_shot_1_admin_finance_db_unavail.png) |
| React Admin | Payroll Finalized Run + `D-09` / `056` Guards | `1440x900` | [step_24_shot_1_admin_payroll.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/acceptance-2026-12-16/step_24_shot_1_admin_payroll.png) |
| React Admin | Mobile Dashboard + Drawer | `390x844` | [step_30_shot_1_admin_mobile.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/acceptance-2026-12-16/step_30_shot_1_admin_mobile.png) |
| React Staff PWA | Wrong PIN Auth Failure (`401`) | `390x844` | [step_4_shot_1_staff_auth_fail.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/acceptance-2026-12-16/step_4_shot_1_staff_auth_fail.png) |
| React Staff PWA | Single-Device Lock Conflict (`409`) | `390x844` | [step_12_shot_1_staff_device_lock.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/acceptance-2026-12-16/step_12_shot_1_staff_device_lock.png) |
| React Staff PWA | Today Tab (`TEST-STAFF-BROWSER`) | `390x844` | [step_14_shot_1_staff_today.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/acceptance-2026-12-16/step_14_shot_1_staff_today.png) |
| React Staff PWA | Jobs Tab Empty State | `390x844` | [step_16_shot_1_staff_jobs_empty.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/acceptance-2026-12-16/step_16_shot_1_staff_jobs_empty.png) |
| React Staff PWA | Attendance Tab (Check-In Gate) | `390x844` | [step_16_shot_2_staff_attendance.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/acceptance-2026-12-16/step_16_shot_2_staff_attendance.png) |
| React Staff PWA | Profile Tab (`D-18` Zero Salary) | `390x844` | [step_16_shot_3_staff_profile.png](file:///E:/CWP%20DATA%20APP/cwp%20customer%20data%20app/test-artifacts/acceptance-2026-12-16/step_16_shot_3_staff_profile.png) |

---

## 6. Defect Register & Fixed Defects

### Open Defects Discovered During Acceptance

| ID | Workflow | Severity | Description & Root Cause | Fixability |
|---|---|---|---|---|
| `DEF-WF01-01` | WF-01 | Medium | `CustomersPage.jsx` Add Customer submits `phone`/`vehicles` while `local_data.json` `saveCustomer` reads `mobile`/`carNumber`, saving `TEST-CUSTOMER-UI` with empty `mobile`/`carNumber`; background `/api/v1/org/business-units` & `/cities` return `500` without DB. | Safe local UI/fallback alignment possible (or resolved by PG cutover). |
| `DEF-WF04-01` | WF-04 | Medium | Shared-origin cookie precedence: when both `cwp_sess` (Admin) and `cwp_staff_sess` (Staff) cookies exist on the same origin (`127.0.0.1:3299`), `securityPolicyService.authenticateRequest(..., { actor: 'admin_or_staff' })` resolves `admin` first, causing `GET /api/v1/workforce/me/today` to return `403 ROLE_PERMISSION_DENIED`. | Safe DB-independent fix: `/workforce/me/*` should prefer staff session or specify `actor: 'staff'`. |
| `DEF-WF04-02` | WF-04 | Medium | `saveStaffMember` in `local_data.json` DB-less mode does not persist `TEST-STF01` across server restart (`staffList` reset to `[]` on restart). | Safe DB-independent fix in `server.js` `saveData()`/`saveStaffMember`. |
| `DEF-WF07-01` | WF-07 | High | `routes/v1/financeRouter.js` initializes `defaultReceivables` with an empty `receivingAccounts` Map and exposes no `POST /api/v1/finance/receiving-accounts` route, causing `POST /api/v1/finance/payments` to always return `404 RECEIVING_ACCOUNT_NOT_FOUND` in DB-less mode. | Safe DB-independent route/adapter fix (or resolved by `055` PG adapter wiring). |

### Previously Fixed Defects Verified Non-Regressing

- **WP-01 (Payroll Fuel, Proration & Incentives):** `test_wp01_payroll_fuel_proration_incentives.js` **4/4 PASS** + live `/api/v1/payroll/*` verified.
- **WP-02 (Staff `/api/v1/workforce/me/today` Auth):** `test_wp02_staff_me_today_auth.js` **7/7 PASS** + `200 OK` on isolated staff session.

---

## 7. Neon Blockers, Owner Decisions & Remaining Production Acceptance Requirements

1. **Neon Database Blockers (`ACTIVE HOLD`):** Provisioning `staging/track-b2`, running `049`–`056`, wiring Track B1 PG adapters (`catalogueEntitlementsPgRepo.js`, `bookingCalendarPgRepo.js`, `contractsPgRepo.js`, `financeGstPgRepo.js`, `workforcePayrollPgRepo.js`), running `backfill_49_bookings_vns_hq.sql`, and reconciling `-₹300` discrepancies + `19` legacy subscriptions.
2. **Pending Owner Policy Decisions:** `D-01`–`D-07`, `D-10` (fuel rates/evidence), `D-11`–`D-15`, `D-19`, `D-20`, `CUST-P10`.
3. **Remaining Production Acceptance:** Live PostgreSQL end-to-end integration validation across WF-01..WF-08, physical Android Chrome & iOS Safari Staff PWA UAT (`CWP_STAFF_PWA_ACCEPTANCE_CHECKLIST.md`), and resolution of `DEF-WF01-01`, `DEF-WF04-01`, `DEF-WF04-02`, and `DEF-WF07-01`.
