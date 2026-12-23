# CWP — Consolidated Architecture Risk Register & Production Readiness Audit

**Audit Date:** 23 December 2026  
**Repository:** `tusharsaraswat1988/CWPCUSTOMERDATA`  
**Active Branch:** `feat/staff-app-phase2-remediation` (base `main` at `279bd3c2d63f6951d7f01139867468477d6c9bd6`)  
**Mode:** Strict Read-Only Forensic Audit (Zero code, migration, Git, Railway, DB, or Google Sheets mutations)

---

## 1. Executive Summary

This register consolidates all verified architectural, schema, financial, workforce, security, and deployment findings across the CWP MINOR App prior to the next production release.

- **Staff App Phase 2 (`279bd3c2d63f6951d7f01139867468477d6c9bd6`):** Deployed cleanly to Railway production (`ec02a0c3-9949-43f8-81c0-c6e5993fbeec`, `SUCCESS`) and verified via read-only HTTP GETs on `https://cwpdetailers.in/staff` (`200 OK`, exact Phase 2 asset hashes) and `/api/v1/workforce/me/today` (`401` unauthenticated). Development unit, contract, and Chromium Playwright E2E suites pass, except `REM-04` (Migration 089) remains deferred and authenticated/mutating production workflows remain **UNVERIFIED** under read-only restrictions.
- **Production Schema Readiness (`missingColumns: 4`, `readiness: "not_ready"`):** Strictly **predates** Staff App Phase 2 (`279bd3c` has zero references to the 4 columns). Caused by `080_fix_doc_type_column_widths.sql` dropping `079_billing_v2_3_schema.sql`'s aliased `VIEW public.invoices` (`invoice_number`, `status`, `parent_invoice_id`) + a `lib/schemaPreflight.js` parser false positive (`customer_credit_events.or`).
- **Confirmed P0/P1 Pre-Existing Finance & Contracts Defects:** Legacy `public.invoices` callers in `financeGstPgRepo.js`, `contractsPgRepo.js`, `contractsRouter.js`, `solarContractLifecycleService.js`, and `dccRenewalService.js` fail in PostgreSQL against the `080` view (while `billingV23Router.js` / `billingEngineService.js`, `commandCentreService.js`, `reportsExportService.js`, `paymentsRepo.js`, and `financeRouter.js` already target canonical `billing_documents` / `document_number` / `document_status`).
- **Payroll Working-Tree & B9.6 Status:** Pre-existing uncommitted payroll edits in `routes/v1/payrollRouter.js`, `db/repositories/workforcePayrollPgRepo.js`, `.env.example`, and `tests/test_p0_payroll_financial_integrity.js` are preserved untouched; `test_b9_6_workflow_assurance.js:234` fails (`404 !== 403`) solely because `mockDb`'s exact SQL regex does not match the expanded `SELECT` list in uncommitted `payrollRouter.js`.

---

## 2. Current Architecture Inventory (Workstream A)

| # | Domain | Source-of-Truth Files / Entrypoints | Main API Routes | Services & Repositories | Primary DB Tables / Views | Migration Dependencies | Frontend Consumers | Known Defects / Notes |
|---|---|---|---|---|---|---|---|---|
| 1 | **Customer / Public Web** | `public/home.html`, `public/careers.html`, `public/js/home.js` | `routes/v1/authRouter.js`, `crmRouter.js`, `billingV23Router.js` (`/my/documents/:id/render`) | `authService.js`, `crmService.js`, `documentRenderService.js` | `customers`, `bookings`, `billing_documents`, `customer_addresses` | `000`, `051`, `078`, `079`, `083`, `084`, `087` | Public web + Customer Portal endpoints | `public/home.html` marketing static; no React customer SPA in repo. |
| 2 | **Staff App / PWA** | `staff-react/src/` (`App.jsx`, `TodayPage`, `JobsPage`, `AttendancePage`, `ProfilePage`, `StaffSolarVisitsPanel`), `public/staff-react/` | `/api/v1/workforce/me/*`, `/api/v1/bookings/special-jobs/*`, `/api/v1/workforce/leave-requests` | `staffPortalService.js`, `staffAttendanceService.js`, `specialJobsService.js`, `solarContractLifecycleService.js`, `staffPushService.js` | `staff`, `attendance_logs`, `daily_jobs`, `service_jobs`, `work_occurrences`, `leave_requests`, `staff_push_subscriptions` *(pending 089)* | `000`, `045`, `046`, `064`, `074`, `081`, `083`, `088` *(089 deferred)* | `staff-react/src/*` | `REM-01`–`03`, `REM-05`–`10` fixed on `279bd3c` + B9.7 fixture on feature branch; `REM-04` (089) deferred. |
| 3 | **Admin Portal** | `admin-react/src/modules/*` (28 modules), `public/admin-react/` | All `/api/v1/*` admin & ops routes | All backend services | Full operational schema | `000`–`088` | `admin-react/src/*` | Legacy Vanilla Admin V2 retired. Contract & renewal tabs hit `contractsPgRepo`/`contractsRouter` defect. |
| 4 | **Backend API & Monolith** | `server.js`, `routes/v1/router.js`, `routes/v1/apiResponse.js` | 16 sub-routers under `/api/v1/*` | `orgScopeService.js`, `authSessionService.js`, `auditLogService.js` | `auth_sessions`, `audit_logs`, `business_units`, `cities` | `000`, `050`, `058` | Admin & Staff React apps | `readJsonBody` default 256 KB; Staff photo routes raised to 10–15 MB (`REM-01`). |
| 5 | **Booking & Scheduling** | `routes/v1/bookingsRouter.js`, `opsRouter.js`, `catalogueRouter.js` | `/api/v1/bookings/*`, `/api/v1/ops/*`, `/api/v1/catalogue/*` | `bookingService.js`, `specialJobsService.js`, `operatingCalendarService.js` | `bookings`, `service_jobs`, `operating_calendar`, `booking_slots`, `packages` | `000`, `052`, `053`, `061`, `062`, `065`, `082` | `BookingsPage`, `OperationsPage`, `JobsPage` | Cleaner `cancel` removed; `enroll` added (`REM-02`). |
| 6 | **DCC Execution & Entitlements** | `services/dccExecutionService.js`, `dccRenewalService.js` | `/api/v1/workforce/me/dcc-completions`, `/api/v1/contracts/admin/renewals*` | `dccExecutionService.js`, `dccRenewalService.js`, `contractsPgRepo.js` | `daily_jobs`, `contracts`, `entitlement_accounts`, `entitlement_ledger`, `contract_renewal_runs` | `000`, `037`, `047`, `071`, `073` | `JobsPage`, `ContractsPage`, `OperationsPage` | `dccRenewalService` & `contractsRouter` fail on `public.invoices` legacy columns (`ISS-02`, `ISS-03`). |
| 7 | **Solar Contracts & Visits** | `services/solarContractLifecycleService.js`, `staff-react/src/modules/StaffSolarVisitsPanel.jsx` | `/api/v1/workforce/me/solar-visits*`, `/api/v1/contracts/*` | `solarContractLifecycleService.js`, `financeGstPgRepo.js` | `contracts`, `work_occurrences`, `solar_inspection_records`, `solar_price_book` | `063`, `067`, `074`, `085` | `SolarWorkspacePage`, `SolarContractsVisitsTab`, `StaffSolarVisitsPanel` | `completeVisit` now validates & uploads proof (`REM-05`); `activateSolarContract` advance invoice calls broken `financeGstPgRepo.issueInvoice`. |
| 8 | **Finance, GST & Payments** | `routes/v1/financeRouter.js`, `billingV23Router.js` | `/api/v1/finance/*` | `billingEngineService.js`, `creditAndRefundService.js`, `paymentService.js`, `financeGstPgRepo.js`, `paymentsRepo.js` | `billing_documents`, `invoices` *(VIEW)*, `payments`, `payment_allocations`, `financial_ledger_entries`, `customer_credit_balances`, `customer_credit_events`, `refund_requests` | `042`, `055`, `072`, `079`, `080` | `FinancePage`, `CustomerProfileDrawer` | Split between Billing v2.3 (`billing_documents`) and legacy `financeGstPgRepo` (`public.invoices`). |
| 9 | **Payroll & Workforce** | `routes/v1/payrollRouter.js`, `workforceRouter.js` | `/api/v1/payroll/*`, `/api/v1/workforce/*` | `payrollEngineService.js`, `workforceMasterService.js`, `attendanceShiftService.js`, `workforcePayrollPgRepo.js` | `payroll_runs`, `payroll_items`, `staff_advances`, `fuel_claims`, `attendance_logs`, `leave_requests`, `training_sessions` | `000`, `045`, `056`, `070`, `075`, `081`, `088` | `PayrollPage`, `FuelClaimsPanel`, `PayrollAdvancesPanel`, `AttendancePage` | Uncommitted payroll changes in working tree; `test_b9_6` `mockDb` mismatch (`ISS-06`). |
| 10 | **Auth, RBAC & IDOR** | `services/authService.js`, `authSessionService.js`, `orgScopeService.js` | `/api/v1/auth/*` | `authService.js`, `authSessionService.js`, `orgScopeService.js` | `auth_sessions`, `staff`, `admin_users` | `000`, `050`, `088` | `StaffLoginGate`, Admin Login | D-17 RBAC & D-18 payroll isolation enforced; CSRF required on cookie mutations. |
| 11 | **Media Uploads & Proof** | `services/mediaSecurityService.js`, `mediaUploadService.js` | Check-in/out, DCC, Special Jobs, Solar, Staff photo | `mediaSecurityService.js`, `mediaUploadService.js` | Stored as Cloudinary/upload URLs | — | `PhotoCaptureField` | Magic-byte + MIME validation enforced (`REM-01`, `REM-05`). |
| 12 | **Notifications & Realtime** | `routes/v1/notificationsRouter.js`, `communicationsRouter.js` | `/api/v1/notifications/*`, `/api/v1/workforce/me/events`, `/api/v1/workforce/me/push/*` | `adminPushService.js`, `staffPushService.js`, `communicationService.js` | `admin_notifications`, `admin_push_subscriptions`, `admin_push_config`, `communication_*` | `043`, `059`, `060`, `086` *(089 deferred)* | `StaffShell`, `CommunicationsPage` | `adminPushService.js` still contains runtime `CREATE TABLE` DDL (`ISS-07`). |
| 13 | **DB Schema & Migrations** | `db/index.js`, `db/connectionResolver.js`, `lib/schemaPreflight.js`, `migrations/migrate.js` | `/health` | `db/index.js`, `lib/schemaPreflight.js` | `meta.schema_migrations` + 138 public tables/views | `000`–`088` (58 files) | `/health` readiness | `schemaReady: false` (`missingColumns: 4`) (`ISS-01`, `ISS-04`). |
| 14 | **Infra & Integrations** | Railway (`CWP DETAILERS PROD` / `Cwpdetailers`), Neon PG, Cloudinary, WhatsApp, Resend | — | — | — | — | — | Railway auto-deploys `main` (`source.branch: "main"`). |

---

## 3. Consolidated Defect Register (Workstream B)

| Issue ID | Domain | Title | Severity | Environment | Status | Evidence | Impact | Dependencies | Proposed Remediation | Auth Req | Verification |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **ISS-01** | Schema / Billing | Missing legacy compatibility aliases (`invoice_number`, `status`, `parent_invoice_id`) on `VIEW public.invoices` | **P0** | Production (`/health` `missingColumns: 4`) & DB-DEV (verified) | **Confirmed** | `079_billing_v2_3_schema.sql:277-281,917-965`; `080_fix_doc_type_column_widths.sql:7-19`; DB-DEV `pg_get_viewdef` | Breaks legacy `public.invoices` SQL callers and causes `/health` `readiness: "not_ready"`. | ISS-02, ISS-03, ISS-04 | Migrate legacy callers to `billing_documents` (`document_number`, `document_status`, `parent_document_id`) or restore view aliases in authorized migration `089+`. | Yes | `readinessCheck()` returns `missingColumns: 0`; affected queries pass on DB-DEV. |
| **ISS-02** | Finance / GST | `financeGstPgRepo.issueInvoice` & `issueCreditNotePg` insert non-existent view columns | **P0** | DB-DEV (verified `FAIL`) / Code | **Confirmed** | `db/repositories/financeGstPgRepo.js:136-138,299-301,329` | Legacy GST invoice issuance, credit-note issuance, and Solar advance invoicing fail with PG `42703`. | ISS-01 | Update `financeGstPgRepo.js` to write `public.billing_documents` (`document_number`, `document_status`, `parent_document_id`). | Yes | `issueInvoice` & `issueCreditNotePg` integration tests pass against DB-DEV. |
| **ISS-03** | Contracts & DCC Renewals | `contractsPgRepo`, `contractsRouter`, `dccRenewalService` query/update missing `invoice_number` / `status` | **P0** | DB-DEV (verified `FAIL`) / Code | **Confirmed** | `db/repositories/contractsPgRepo.js:857,862`; `routes/v1/contractsRouter.js:114,117`; `services/dccRenewalService.js:485,985-1014` | Contract listing, Admin renewal runs API, and DCC stop-renewal cancellation fail in PostgreSQL. | ISS-01, ISS-02 | Update `SELECT`/`UPDATE` queries to use `document_number AS invoice_number`, `document_status AS status` (or target `billing_documents`). | Yes | Contract & renewal integration tests pass against DB-DEV. |
| **ISS-04** | Schema Preflight | `lib/schemaPreflight.js` false positive (`customer_credit_events.or`) & missing `RENAME` tracking | **P1** | Production & DB-DEV (verified) | **Confirmed** | `lib/schemaPreflight.js:29-55`; `079_billing_v2_3_schema.sql:642` | Reports `schemaReady: false` even when schema matches migrations; misparses `OR refund_request_id` as column `or`. | ISS-01 | Track `ALTER TABLE ... RENAME TO` / `RENAME COLUMN` and skip `AND`/`OR` constraint continuations inside `CHECK (...)`. | Yes | `runSchemaPreflight` returns `ok: true` on DB-DEV with zero false positives. |
| **ISS-05** | Finance / Customer Ledger | `GET /api/v1/finance/customers/:id/ledger` returns `document_number` instead of `invoice_number` | **P2** | DB-DEV (`SELECT *` verified) / Code | **Confirmed (Code)** | `routes/v1/financeRouter.js:505` | API returns `document_number` / `document_status`; consumers expecting `invoice_number` / `status` read `undefined`. | ISS-01 | Explicit column list aliasing `document_number AS invoice_number, document_status AS status`. | Yes | Finance customer ledger contract test. |
| **ISS-06** | Payroll / Testing | `test_b9_6_workflow_assurance.js:234` fails (`404 !== 403`) against uncommitted `payrollRouter.js` | **P2** | Local Working Tree | **Confirmed** | `routes/v1/payrollRouter.js:286-290` (uncommitted); `tests/test_b9_6_workflow_assurance.js:185-187,234` | Blocks clean B9.6 suite pass while uncommitted payroll changes are present. | Uncommitted payroll diff | Update `mockDb` SQL regex in `test_b9_6_workflow_assurance.js:185` when committing payroll changes. | Yes | `node tests/test_b9_6_workflow_assurance.js` exits 0. |
| **ISS-07** | Notifications / DB Hygiene | Runtime `CREATE TABLE IF NOT EXISTS` DDL remains in `adminPushService.js` | **P2** | Code-only | **Confirmed** | `services/adminPushService.js:27,41` | Violates no-runtime-DDL architectural rule (unlike `staffPushService.js` fixed in `REM-04`). | — | Remove runtime DDL; rely on `043_admin_push_subscriptions.sql` + `to_regclass` check. | Yes | `grep` shows zero `CREATE TABLE` in `services/`. |
| **ISS-08** | Staff App / Push | Migration 089 (`staff_push_subscriptions`) not created; push subscribe returns `{ schemaPending: true }` | **P2** | Production & DB-DEV | **Deferred** | `services/staffPushService.js`; DB-DEV `to_regclass = null` | Staff Web Push subscription persistence inactive until Migration 089 is authorized. SSE remains active. | Migration 089 | Separate owner authorization for `089_staff_push_subscriptions.sql`. | Yes | Migration 089 + push subscribe test. |
| **ISS-09** | Staff App / Git Sync | B9.7 Test C valid JPEG fixture fix exists on `feat/staff-app-phase2-remediation`, not yet on `main` | **P2** | Branch Divergence | **Confirmed** | `tests/test_b9_7_gap_closure.js` on `feat/staff-app-phase2-remediation` vs `main` (`279bd3c`) | Running `test_b9_7_gap_closure.js` on `main` fails Test C until merged. | Railway auto-deploy on `main` | Include when owner authorizes next `main` release/merge. | Yes | `node tests/test_b9_7_gap_closure.js` passes 4/4. |
| **ISS-10** | Production Verification | Authenticated & mutating Staff App Phase 2 production workflows unverified | **P1** | Production (`cwpdetailers.in`) | **Deferred (Read-Only Boundary)** | `CWP_STAFF_PHASE2_FINAL_ACCEPTANCE_AND_PRODUCTION_SAFETY_AUDIT.md` | Login, attendance punch, special-job enroll, photo upload, and completion not exercised in prod. | — | Controlled post-release smoke test with test/staff account under owner approval. | Yes | Owner-supervised production smoke checklist. |

---

## 4. Finance & Billing Deep Trace (Workstream C)

| Workflow | API Endpoint | Service / Repo | SQL Object & Columns | Migration | DB-DEV Verification |
|---|---|---|---|---|---|
| 1. Legacy Invoice Creation & Numbering | `POST /api/v1/finance/invoices` | `financeGstPgRepo.issueInvoice` | `INSERT INTO public.invoices (invoice_number, status, parent_invoice_id, ...)` | `055`, `079`, `080` | **Confirmed Broken** (`42703` missing columns) |
| 2. Billing v2.3 Document Creation | `POST /api/v1/finance/documents` | `billingV23Router` -> `billingEngineService` | `public.billing_documents` (`document_number`, `document_status`) | `079`, `080` | **Verified Architecture** (targets `billing_documents`) |
| 3. Invoice Retrieval & Listing | `GET /api/v1/finance/invoices` | `financeRouter.js:106,324,1009` | `public.invoices` (`document_number AS invoice_number`, `document_status AS status`) | `079`, `080` | **Verified Working on DB-DEV** |
| 4. Invoice Status Transitions (Cancel) | Stop/cancel renewal | `dccRenewalService.js:1001,1011` | `UPDATE public.invoices SET status = 'cancelled'` | `073`, `080` | **Confirmed Broken** (`status` missing on view) |
| 5. Customer Ledger | `GET /api/v1/finance/customers/:id/ledger` | `financeRouter.js:505` | `SELECT * FROM public.invoices WHERE customer_id = $1` | `079`, `080` | **Potentially Affected** (returns `document_number`, not `invoice_number`) |
| 6. Payments & Allocations | `POST /api/v1/finance/payments` | `paymentService.js:283,508`, `paymentsRepo.js:338` | `UPDATE public.invoices SET allocated_amount, outstanding_balance`; `inv.document_number` | `042`, `079` | **Verified Working** (unchanged columns / `document_number`) |
| 7. Credit Notes & Parent-Child | `POST /api/v1/finance/invoices/:id/credit-note` | `financeGstPgRepo.issueCreditNotePg:299-301` | `INSERT INTO public.invoices (invoice_number, status, parent_invoice_id, ...)` | `055`, `079`, `080` | **Confirmed Broken** |
| 8. GST Receivables & Reconciliation | `GET /api/v1/finance/receivables`, `/reconcile` | `financeRouter.js:1048,1244` | `public.invoices` (`document_status = 'issued'`, `outstanding_balance`) | `079`, `080` | **Verified Working on DB-DEV** |
| 9. Contract Invoicing & Listing | `GET /api/v1/contracts*` | `contractsPgRepo.js:857-862` | `inv.invoice_number`, `inv.status` on `public.invoices` | `071`, `080` | **Confirmed Broken on DB-DEV** |
| 10. Solar Advance Invoicing | `activateSolarContract` | `solarContractLifecycleService.js:463` -> `financeGstPgRepo` | `issueInvoice` -> `public.invoices` | `074`, `080` | **Confirmed Broken** (calls broken `issueInvoice`) |
| 11. DCC Renewals | `GET /api/v1/contracts/admin/renewals` | `contractsRouter.js:114-117`, `dccRenewalService.js` | `inv.invoice_number`, `inv.status` | `073`, `080` | **Confirmed Broken on DB-DEV** |
| 12. Exports & Command Centre | `POST /api/v1/reports/export`, `/command-centre` | `reportsExportService.js:438`, `commandCentreService.js:1229` | `document_number AS invoice_number`, `document_status = 'issued'` | `079`, `080` | **Verified Working on DB-DEV** |

---

## 5. Database & Migration Integrity Findings (Workstream D)

- **Migration Tracking:** `58` files (`000_baseline.sql` through `088_sync_staff_is_active.sql`) match `meta.schema_migrations` (`pendingMigrations: 0`, `checksumErrors: 0`).
- **Critical Migration Dependency Chain:** `000` + `055` (`invoices` table) → `079` (`RENAME TO billing_documents` + aliased `VIEW public.invoices`) → `080` (`DROP VIEW` + `CREATE VIEW public.invoices AS SELECT * FROM public.billing_documents`).
- **Rollback Risk:** Rolling back `079` or `080` in production would risk **data loss / schema breakage** on `billing_documents`, `customer_credit_balances`, `customer_credit_events`, `billing_number_series`, and `VARCHAR(40)` `doc_type` values (`standard_service_bill`, `commercial_adjustment_note`). Forward-only fixes are mandatory.
- **Runtime DDL:** Removed from `staffPushService.js` (`REM-04`), but still present in `services/adminPushService.js:27,41`.

---

## 6. Staff App Acceptance & Production Status (Workstream E)

- **Development Verification (PASS):** `typecheck:staff` (0 errors), `build:staff` (clean), `test_staff_app_phase2_remediation.js` (8/8), Playwright Chromium mobile E2E (4/4 at `390x844` & `320x640`), `test_staff_app_remediation.js` (5/5), `test_phase1_closure.js` (10/10), `test_wp02_staff_me_today_auth.js`, `test_phase10_4_integration_contracts.js` (5/5), `test_b9_7_gap_closure.js` (4/4 on feature branch).
- **Production Read-Only HTTP Checks (PASS):** `GET /staff` (`200`, Phase 2 bundle hashes verified), `GET /admin` (`200`), `GET /staff/sw.js` (`200`), `GET /staff/manifest.json` (`200`), `GET /api/v1/workforce/me/today` (`401`).
- **Production Mutating / Authenticated Workflows:** **NOT VERIFIED** (prohibited under read-only restrictions).
- **Zero Finance/Billing Coupling:** `279bd3c` has zero references to `invoices`, `invoice_number`, `parent_invoice_id`, or `customer_credit_events`.

---

## 7. Payroll & Workforce Findings (Workstream F)

- **Preserved Uncommitted Files:** `.env.example`, `db/repositories/workforcePayrollPgRepo.js`, `routes/v1/payrollRouter.js`, `tests/test_p0_payroll_financial_integrity.js`, `scripts/issue_december_dcc_invoices.js` (all untouched).
- **B9.6 Mismatch:** `test_b9_6_workflow_assurance.js:234` (`404 !== 403`) is caused strictly by `mockDb` line 185 matching `SELECT fc.business_unit_id, s.city_id` while uncommitted `payrollRouter.js:286-290` selects additional columns. RBAC (`workforce.fuel.approve`) and BU/City isolation remain intact in code.
- **Shared Schema:** Payroll (`fuel_claims`, `payroll_runs`, `staff_advances`) has no dependency on `public.invoices` compatibility aliases.

---

## 8. Security & Data-Integrity Findings (Workstream G)

- **D-17 RBAC & D-18 Payroll Isolation:** Enforced server-side via `orgScopeService.js`; cleaners receive `403 ROLE_PERMISSION_DENIED` on payroll/advances and cannot cancel special jobs (`REM-10`).
- **IDOR & Ownership:** `specialJobsService.enrollSpecialJob`, `leave-requests` cleaner self-scoping, and `solarContractLifecycleService.completeVisit` enforce session-derived `staffId` ownership.
- **Media & Proof Hygiene:** `mediaSecurityService` validates magic bytes (`JPEG`/`PNG`/`WebP`) before upload (`REM-01`, `REM-05`); raw Base64 is never persisted in `work_occurrences.completion_proof`; DCC proof remains immutable.
- **No New P0 Security Gaps Identified** in Staff App Phase 2.

---

## 9. Production Readiness Assessment

- **Staff App Phase 2:** Ready for controlled owner-supervised production smoke verification (code + static bundle verified; authenticated workflows not yet exercised in prod).
- **Overall Platform Readiness:** **NOT READY (`readiness: "not_ready"`)** due to pre-existing `ISS-01`–`ISS-04` (Finance/Contracts `public.invoices` compatibility break from Migration 080 and `schemaPreflight.js` false positive).

---

## 10. Dependency-Aware Remediation Roadmap (Workstream H — Proposed Only)

| Phase | Objective | Issues | Prerequisites | Key Risk | Required Verification | Owner Gate |
|---|---|---|---|---|---|---|
| **Phase A** | Restore `readiness: "ready"` & fix preflight parser | ISS-01, ISS-04 | Read-only audit complete | Low (if parser + forward view/caller alignment tested first) | `runSchemaPreflight` `ok: true`, `/health` `readiness: "ready"` | Gate 1: Approve schema/parser strategy |
| **Phase B** | Fix Finance, Contracts & DCC Renewal `public.invoices` callers | ISS-02, ISS-03, ISS-05 | Phase A strategy selected | Medium (billing/contracts SQL) | `issueInvoice`, `issueCreditNotePg`, `contractsPgRepo`, `contractsRouter`, `dccRenewalService` tests on DB-DEV | Gate 2: Approve Finance/Contracts PR |
| **Phase C** | Reconcile uncommitted Payroll changes & fix B9.6 mock | ISS-06 | Owner review of uncommitted payroll diff | Medium (payroll calculations) | `test_p0_payroll_financial_integrity.js` + `test_b9_6_workflow_assurance.js` pass | Gate 3: Approve Payroll commit |
| **Phase D** | Sync `test_b9_7_gap_closure.js` & run Staff App prod smoke | ISS-09, ISS-10 | Phase A/B safe for `main` | Low | B9.7 4/4 + supervised prod Staff smoke | Gate 4: Approve `main` merge |
| **Phase E** | Remove `adminPushService.js` runtime DDL & authorize Migration 089 | ISS-07, ISS-08 | Separate Migration 089 approval | Low | Zero runtime DDL + push subscribe E2E | Gate 5: Authorize Migration 089 |

---

## 11. Owner Decisions & Authorization Gates

1. Choose **Option 2** (migrate remaining `public.invoices` callers to `billing_documents`) vs **Option 1** (re-expose legacy aliases on `VIEW public.invoices`) for `ISS-01`–`ISS-03`.
2. Authorize `lib/schemaPreflight.js` parser fix (`ISS-04`).
3. Review & authorize committing the pre-existing uncommitted payroll working-tree changes + B9.6 `mockDb` update (`ISS-06`).
4. Authorize merging `feat/staff-app-phase2-remediation` (`test_b9_7_gap_closure.js`) to `main` (triggering Railway auto-deploy).
5. Separate authorization for Migration 089 (`staff_push_subscriptions`) and `adminPushService.js` DDL cleanup.

---

## 12. Evidence Index & Verification Limitations

- **Direct Read-Only Evidence:** `db/index.js`, `lib/schemaPreflight.js`, `migrations/079_billing_v2_3_schema.sql`, `080_fix_doc_type_column_widths.sql`, `routes/v1/payrollRouter.js`, `routes/v1/contractsRouter.js`, `routes/v1/financeRouter.js`, `routes/v1/billingV23Router.js`, `db/repositories/financeGstPgRepo.js`, `db/repositories/contractsPgRepo.js`, `services/dccRenewalService.js`, `services/solarContractLifecycleService.js`, `services/adminPushService.js`, `scripts/issue_december_dcc_invoices.js`, live `GET https://cwpdetailers.in/{health,staff,admin,staff/sw.js,staff/manifest.json,api/v1/workforce/me/today}`, Railway MCP (`ec02a0c3-9949-43f8-81c0-c6e5993fbeec`), and read-only DB-DEV (`ep-weathered-frost-bi6gwflo`) SQL checks.
- **Limitations:** Production PostgreSQL (`ep-round-glitter`) was not queried directly; raw Railway log streaming (`get-logs`) is unavailable in the active MCP toolset; authenticated/mutating production workflows were not executed; `test_p0_payroll_financial_integrity.js` DB-writing section was not executed (`TEST_DATABASE_URL` intentionally unset).

**STOPPED — Strict read-only audit complete. Awaiting owner review and separate authorization.**
