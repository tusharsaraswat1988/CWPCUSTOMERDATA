# CWP Product Architecture V2 — Acceptance, Traceability & Engineering Report

**Date:** 25 December 2026  
**Baseline Commit:** `6df6091` (`Complete customer 360 business workflows and contextual finance navigation`)  
**Environment:** Development only (`DB-DEV`, host `ep-weathered-frost-bi6gwflo`, database `neondb`). No production reads/writes, no Railway deploy, no Git commits/pushes, no credential rotation, no DB schema mutations executed.

---

## 1. Requirement-by-Requirement Traceability Matrix

> Status definitions: **Done** = implemented in code and verified with automated/browser evidence; **Partial** = substantive work completed with documented remaining scope; **Blocked (Owner Action)** = cannot be completed without owner policy decision, credential/Git approval, or missing host tooling.

| ID | Original Requirement | Current Implementation | Key Files / Dependencies | Status | Remaining Gaps | Verification Evidence |
|---|---|---|---|---|---|---|
| **ENG-01** | Runtime Playwright PDF renderer & clean Docker image | `playwright@1.66.0` moved to runtime `dependencies`; `Dockerfile` sets `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright` & installs Chromium; disconnect/rejection promise reset in `documentRenderService.js` | `package.json`, `package-lock.json`, `Dockerfile`, `services/documentRenderService.js` | **Partial** | Clean Linux `docker build` could not run (`DOCKER_CLI_NOT_FOUND` on this Windows host) | Local A4 (`40002` B) & A5 (`40075` B) `%PDF-` bytes verified (`verify_v2_phases.js`) |
| **ENG-02** | Secure sensitive historical exports | Excluded `data/brd_export*.json` and `data/legacy_raw_backup*.json` in `.dockerignore` and `.gitignore` | `.dockerignore`, `.gitignore`, 4 tracked files in `data/` | **Blocked (Owner Action)** | All 4 files (6.96 MB total) remain tracked in Git & Git history; requires encrypted archive move, `git rm --cached`, credential rotation review, and history rewrite decision | `git ls-files data/` & file metadata audit (zero record contents read) |
| **ENG-03 / F02** | Remove misleading Finance fallbacks | Removed silent `.catch()` fallbacks on staff & custody queries; added `DependencyErrorBanner` with retry and last-updated timestamp; disabled submit when dependencies fail | `FinancePage.jsx`, `RecordPaymentPage.jsx`, `OperationalStatePanel.jsx` | **Done** | — | Build clean + `verify_v2_phases.js` + Chromium screenshots |
| **ENG-04 / W02** | Remove silent Payroll fallbacks | Removed `.catch()` fallbacks on staff, attendance policy, fuel claims; separated `LoadingState` vs blocked error card listing exact failed inputs | `PayrollPage.jsx` | **Done** | — | `verify_v2_phases.js` + Chromium `07_monthly_salaries.png` (React #310 hook bug caught & fixed) |
| **ENG-05** | Website lead submission reliability | Double-submit guard (`leadSubmitting`), response/JSON check, inline `role="alert"` status panel, form preservation on 400/429/500/network error, explicit WhatsApp fallback link | `public/js/home.js` | **Done** | Rate-limit server policy review remains optional | Chromium simulated HTTP `500` retained input & rendered inline error + WhatsApp fallback link |
| **ENG-06** | Bounded, SQL-scoped contracts list | Pushed multi-BU & multi-city scope into SQL (`ANY($n::uuid[])`), bounded `limit` (default `100`, max `500`), deterministic `ORDER BY c.created_at DESC, c.id DESC`, `pagination` metadata; updated `ContractsPage`, `SolarWorkspacePage`, `SolarContractsVisitsTab`, and `ReportsPage` (full-page CSV loop) | `db/repositories/contractsPgRepo.js`, `routes/v1/contractsRouter.js`, `ContractsPage.jsx`, `ReportsPage.jsx`, `SolarWorkspacePage.jsx`, `SolarContractsVisitsTab.jsx` | **Partial** | `ContractsPage.jsx` fetches `limit=500` (covers DB-DEV's 125 rows) rather than server-driven page buttons for >500 contracts; `DB-DEV` EXPLAIN index check pending | `verify_v2_phases.js` SQL pushdown & clamp-to-500 test PASS |
| **ENG-07** | Eliminate implicit BU fallback on contract create | `ORDER BY id LIMIT 2`; returns `400 BUSINESS_UNIT_REQUIRED` when >1 active BU exists and caller omits `businessUnitId` | `routes/v1/contractsRouter.js` | **Done** | Customer/asset BU auto-derivation optional enhancement | `verify_v2_phases.js` mock 2-BU test PASS |
| **ENG-08** | Fix broken prod maintenance scripts | Replaced unreachable broken code in `clone_dev_to_prod.js` and `purge_test_data_from_prod.js` with safe retired stubs (exit 1) | `scripts/clone_dev_to_prod.js`, `scripts/purge_test_data_from_prod.js` | **Done** | — | Both pass `node --check` |
| **ENG-09 / F02** | Consolidate fragmented Billing workspace | Streamlined 8 tabs → 5 business tabs (`Bills`, `Payments`, `Verify Queue`, `Credits & Refunds`, `Reconciliation`); removed redundant `Accounts` & `Settings` tabs (with backward-compatible redirects to `/settings`); unified Bills via `BillingDocumentsTab` + `Bill Contract` shortcut + contextual `Receive Payment` | `FinancePage.jsx`, `BillingDocumentsTab.jsx` | **Done** | Legacy invoice table reconciliation for pre-v2.3 historical rows not audited row-by-row | `01_finance_bills.png`, `02_finance_payments_custody.png` + `verify_v2_phases.js` |
| **F03** | Fix `advance_receipt` default & raw Contract UUID | Changed default to `standard_service_bill` / `periodic_contract`; replaced raw Contract UUID input with searchable contract dropdown (`/api/v1/contracts?limit=100`) | `FinancePage.jsx` | **Done** | — | `verify_v2_phases.js` assertion PASS |
| **ENG-10 / F01** | Shared Receive Payment helpers | Extracted `FINANCE_PAYMENT_INVALIDATION_KEYS`, account filtering, and payload builder into `paymentFormHelpers.js`; reused in `RecordPaymentPage.jsx` & `FinancePage.jsx`; Finance header `Receive Payment` routes to `/record-payment` | `admin-react/src/lib/paymentFormHelpers.js`, `RecordPaymentPage.jsx`, `FinancePage.jsx` | **Done** | Full single-component `<ReceivePaymentForm>` extraction optional (both share canonical helpers & keys) | Build clean + `03_record_payment.png` |
| **ENG-11** | Authorized Send Bill from document toolbar | Added `POST /api/v1/finance/documents/:id/send` using `communicationEngineService`, `invoice.issued`/`payment.received` templates, BU/city scope check, `issued`-only guard, audit event `DOCUMENT_SEND_REQUESTED`, no public PDF link; added `Send` button & language modal in `BillingDocumentsTab.jsx` | `routes/v1/billingV23Router.js`, `BillingDocumentsTab.jsx` | **Done** | Live provider delivery requires configured WhatsApp/Email BSP credentials | `verify_v2_phases.js` (draft→400, cleaner→403) |
| **ENG-12** | Dedicated authenticated customer portal | Not implemented | `server.js` | **Blocked (Owner Action)** | Awaits owner decision on customer identity model & self-service scope | Documented in owner decisions |
| **ENG-13** | Production PG guard fails closed | Changed `NODE_ENV === 'production'` default in `resolveV1PgGuardMode()` from `warn` to `strict` (`503 PG_REQUIRED`) | `routes/v1/router.js` | **Done** | — | `verify_v2_phases.js` PASS |
| **ENG-14** | Consolidate Services & Packages | Wired `?tab=solar`/`?tab=versions` deep-linking in `PricingPackagesPage.jsx`; clarified canonical ownership in `SolarWorkspacePage.jsx` | `PricingPackagesPage.jsx`, `SolarWorkspacePage.jsx` | **Partial** | `DB-DEV` `solar_pricing_tiers` table is empty while `SolarPriceBookPanel` reads package-versioned slabs; full retirement of duplicate Solar AMC editor deferred pending owner approval | `08_pricing_solar_deeplink.png`, `09_solar_workspace.png` |
| **ENG-15** | Categorized CWP Settings (11 sections) | Built `/settings` with 11 grouped, searchable sections (`Business & Branches`, `Customer Settings`, `Staff & Workforce`, `Attendance & Shifts`, `Salary & Compensation`, `Training`, `Billing & Invoicing`, `Payments & Accounts`, `Booking & Operations`, `Communications`, `Services & Packages`), reusing canonical editors & live org/policy/catalogue counts; `/security` stays isolated; zero double headers | `CwpSettingsPage.jsx`, `routeRegistry.js`, `App.jsx` | **Done** | Individual inline editors for Customer/Staff/Training policy JSON await owner policy approval (`D-09`, `D-10`, etc.) | `04_settings_business.png`, `05_settings_salary.png`, `06_settings_billing.png` + RBAC test |
| **ENG-16** | Release test suite reliability | Fixed real `saveStaffMember` crash (`adminService.js`); fixed `staffFilters.js` fail-closed DCC check; updated 3 stale test assertions with policy citations (`OD-ATT-02`, 19-route D-17 matrix, `staffMatchesCategory`) and isolated `test_b9_7_gap_closure.js` | `adminService.js`, `staffFilters.js`, `test_phase1_closure.js`, `test_phase10_stage10_1_command_centre.js`, `test_b9_6_workflow_assurance.js`, `test_b9_7_gap_closure.js`, `test_b4_payroll_and_hours_classifier.js` | **Partial** | Full CI manifest automation & `test_b4` PG-tx block against migration-095 schema remain follow-ups | **12/12 targeted & default suites PASS (`EXIT=0`)** |
| **ENG-17** | Decompose large orchestration files | Cohesive extractions added (`paymentFormHelpers.js`, `CwpSettingsPage.jsx`, `Staff360Panels.jsx`, `DependencyErrorBanner`); `FinancePage` & `SecuritySettingsPage` shrunk in bundle size | Multiple | **Partial** | Full split of `adminService.js` (4906 L), `server.js` (2887 L), `workforcePgRepo.js` (3048 L) intentionally deferred | Vite bundle metrics verified |
| **ENG-18** | Customer profile dependency failures | Added explicit error tracking + `DependencyErrorBanner` with retry for routes/packages/services/staff preloads | `CustomersPage.jsx` | **Done** | — | Build clean |
| **Ch. 06** | Separate Payment Status vs Cash Custody | Two distinct columns (`PAYMENT STATUS` and `CASH CUSTODY`) inside Finance Payments & Verify Queue tables | `FinancePage.jsx` | **Done** | Customer settlement timing policy remains owner decision | `02_finance_payments_custody.png` |
| **Ch. 07** | Staff 360 contextual profile | Built permission-gated `Staff360Panels.jsx` (`Performance & Training`, `Salary & Advances`, `Fuel Claims`, `Collections Held`) integrated into Staff Drawer (`Overview`, `Work`, `Performance`, `Salary`, `Collections`, `KYC`, `Audit`); `Salary` gated by `workforce.payroll.view`, `Collections` gated by `finance.ar.view` | `Staff360Panels.jsx`, `StaffPage.jsx` | **Done** | Contextual inline "Issue Advance" modal still links to `/payroll?tab=advances` | `10_staff_360_salary.png`, `11_staff_360_collections.png` + `supervisor` RBAC negative check |
| **Ch. 08** | Operational Monthly Salaries workspace | Renamed route to **Monthly Salaries**; default tab = `Monthly Processing`; added Salary Month picker + Business Unit filter + live readiness strip (`Eligible Staff`, `Runs This Month`, `Pending Fuel Claims`, `Active Salary Rules`); moved `Access Matrix` out of daily tabs; fixed React error #310 hook ordering | `PayrollPage.jsx`, `routeRegistry.js` | **Done** | Detailed per-run exception resolution drawer retains existing backend lifecycle | `07_monthly_salaries.png` (clean, zero errors) |
| **F06** | Ledger vs Reconciliation UI discrepancy | Verified on `DB-DEV`: **243** `financial_ledger_entries`, **221** `billing_documents`, **56** `payments` — **0 rows have NULL `business_unit_id`**. Query `/api/v1/finance/reconcile` matches table counts directly. Prior screenshot ("0 ledger entries") reflected an earlier pre-migration-079/empty DB state. | `routes/v1/financeRouter.js` | **Done (Investigated)** | Investigate production read-only separately only after owner authorization | `deep_audit_db.js` aggregate output |

---

## 2. Database Migration Readiness Report (`093`–`095`)

### Schema-vs-Ledger Drift Discovered on `DB-DEV` (`ep-weathered-frost-bi6gwflo`)

| Migration File | Tables / Columns Checked | Present in DB-DEV Schema? | Recorded in `meta.schema_migrations`? |
|---|---|---|---|
| `093_solar_site_visit_requests.sql` | `public.solar_site_visit_requests` + 3 indexes | **YES** (`exists_093 = true`) | **NO** (`max_ver = 092`) |
| `094_staff_cash_custody.sql` | `payments.custody_status`, `staff_collection_channel`, `handed_over_at`, `linked_advance_id` | **YES** (all 4 columns present) | **NO** (`max_ver = 092`) |
| `095_authoritative_workforce_shifts_weekly_off.sql` | `staff_shift_assignments`, `staff_shift_assignment_audit`, `shift_definitions.break_duration_minutes`, `is_overnight` | **YES** (both tables + both columns present) | **NO** (`max_ver = 092`) |

**Risk & Dependencies:**
- All three migrations are **additive** (`CREATE TABLE IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS` / `DO $$ IF NOT EXISTS $$` guards) and safe to re-run for ledger reconciliation, **except** `095` attaches trigger `trg_prevent_staff_shift_audit_mutation` referencing `public.fn_prevent_append_only_mutation()`.
- **No database mutations were executed.**

### Safe Execution Plan (Pending Owner Approval)
1. Confirm `DB_DEV_DATABASE_URL_UNPOOLED` points to `ep-weathered-frost-bi6gwflo` (never pooled, never prod).
2. Take a Neon branch snapshot of `DB-DEV` prior to running `migrations/migrate.js`.
3. Verify `public.fn_prevent_append_only_mutation()` exists and run `node migrations/migrate.js` to reconcile `meta.schema_migrations` (`093`–`095`) idempotently.
4. Confirm `SELECT MAX(version) FROM meta.schema_migrations` returns `'095'` and `SELECT COUNT(*) FROM public.solar_site_visit_requests` / `staff_shift_assignments` remain intact.
5. Rollback plan: restore Neon branch snapshot (preferred) or remove ledger entries only if needed; **never** drop `staff_advances`, `payments`, or `staff_shift_assignment_audit` destructively.

---

## 3. Sensitive Export Remediation & Credential Exposure Assessment (ENG-02)

Four sensitive historical JSON exports remain **tracked in Git** (contents NOT read):

| File | Size | Last Modified |
|---|---|---|
| `data/brd_export_20261128T134519Z.json` | 555,377 bytes | 2026-11-28 |
| `data/brd_export_20261128T140701Z.json` | 554,117 bytes | 2026-11-28 |
| `data/brd_export_latest.json` | 554,117 bytes | 2026-11-28 |
| `data/legacy_raw_backup_20261128T134519Z.json` | 5,297,547 bytes | 2026-11-28 |

- **Mitigated today:** Excluded from Docker image context (`.dockerignore`) and future untracked additions (`.gitignore`).
- **Pending Owner Approval:**
  1. Archive files to approved encrypted off-repo storage.
  2. Untrack with `git rm --cached data/brd_export*.json data/legacy_raw_backup*.json`.
  3. Assess whether repository collaborators/forks had access and rotate any admin/staff auth secrets or session tokens derived from Nov 2026 exports.
  4. Decide whether to rewrite Git history (`git filter-repo`) with a coordinated backup/force-push plan.

---

## 4. Before-and-After UI Screenshot Index

All screenshots captured in headless Chromium (1440×900, real read-only `DB-DEV` API responses) inside the conversation artifact directory:
`C:/Users/ishit/.gemini/antigravity/brain/1eaaf4f6-6b44-4eb6-b38d-4a20c0225a2c/screenshots/`

- **Before (`screenshots/before/`):** `01_finance_overview.png` (8 tabs, merged custody column), `02_record_payment.png`, `03_settings.png` (6 sections, double header), `04_staff.png`, `05_payroll.png` (technical overview default), `06_pricing.png`, `07_solar.png`, `08_catalogue.png`, `09_contracts.png`.
- **After (`screenshots/after/`):** `01_finance_bills.png` (5 tabs, unified Bills register, Receive Payment + Bill Contract), `02_finance_payments_custody.png` (separate Payment Status & Cash Custody columns), `03_record_payment.png`, `04_settings_business.png` (11 categorized sections, zero double header, live org counts), `05_settings_salary.png`, `06_settings_billing.png`, `07_monthly_salaries.png` (Salary Month picker, live readiness strip, operational default), `08_pricing_solar_deeplink.png` (`?tab=solar` working), `09_solar_workspace.png`, `10_staff_360_salary.png`, `11_staff_360_collections.png`.

---

## 5. Regression & Acceptance Test Summary

| Suite | Result |
|---|---|
| `npm run build:admin` | **PASS (exit 0)** |
| `npm run build:staff` | **PASS (exit 0)** |
| `npm run typecheck:staff` | **PASS (exit 0)** |
| `verify_v2_phases.js` (ENG-01, 04, 05, 06, 07, 11, 13, 15, F03) | **8/8 PASS** |
| `tests/test_phase1_closure.js` | **10/10 PASS** (fixed `adminService.js` + shared helper check) |
| `tests/test_connection_resolver.js` | **7/7 PASS** |
| `tests/test_db_guard_security.js` | **16/16 PASS** |
| `tests/test_startup_safety.js` | **PASS** |
| `tests/test_phase1c_migration_safety.js` | **11/11 PASS** |
| `tests/test_phase10_stage10_1_command_centre.js` | **6/6 PASS** (updated to 19-route D-17 matrix) |
| `tests/test_phase10_4_integration_contracts.js` | **5/5 PASS** |
| `tests/test_wp02_staff_me_today_auth.js` | **7/7 PASS** |
| `tests/test_b9_6_workflow_assurance.js` (live `DB-DEV`) | **PASS** |
| `tests/test_b9_7_gap_closure.js` (live `DB-DEV`) | **PASS** |
| `tests/test_od_phc_04_and_od_att_02.js` | **9/9 PASS** |
| `tests/test_b4_payroll_and_hours_classifier.js` (unit `1`–`8c`) | **All unit checks PASS** (`8c` aligned to approved `OD-ATT-02`); PG tx block still fails against post-095 schema (tracked in Issue Register) |

---

## 6. Deployment Readiness Checklist

- [x] `admin-react` and `staff-react` build cleanly; Staff TypeScript passes.
- [x] Production `CWP_V1_PG_GUARD` defaults to `strict` (fail-closed `503`).
- [x] `playwright@1.66.0` promoted to runtime dependency + `Dockerfile` Chromium install configured.
- [x] Retired destructive maintenance scripts (`clone_dev_to_prod.js`, `purge_test_data_from_prod.js`).
- [x] Local A4 & A5 PDF rendering verified.
- [ ] **BLOCKER:** Clean Linux Docker image build & container smoke test (no `docker` CLI on this machine).
- [ ] **BLOCKER:** Sensitive export remediation (`ENG-02`) — untrack, archive, rotate credentials.
- [ ] **BLOCKER:** Reconcile `meta.schema_migrations` (`093`–`095`) on `DB-DEV` after owner approval.
- [ ] **BLOCKER:** Fix `test_b4_payroll_and_hours_classifier.js` PG-tx block for migration `095` schema.
- [ ] **GATE:** Owner sign-off on unresolved business decisions below before any production rollout.

---

## 7. Consolidated Owner Decision Register (Pending Approval)

1. **ENG-02 Exports:** Approve encrypted archive + `git rm --cached` + credential rotation review + optional Git history rewrite.
2. **DB-DEV Migrations `093`–`095`:** Approve running `migrations/migrate.js` with Neon snapshot to reconcile `meta.schema_migrations` drift.
3. **ENG-12 Customer Portal:** Confirm whether an authenticated self-service customer app is in scope and define its identity model.
4. **Solar Pricing Storage (`ENG-14`):** Confirm whether legacy `solar_pricing_tiers` table should be deprecated in favor of package-versioned `SolarPriceBookPanel` slabs.
5. **Existing Unresolved Business Rules (`CWP_B9_1_MASTER_OWNER_DECISION_REGISTER.md` & Architecture V2 Ch. 12):** Customer settlement vs staff custody timing, direct cashier verification, billing cycle & due date, discount/refund/write-off authority, `D-09` training pay stipends, `D-10` fuel rate per km, `D-12` GST configuration, `D-13` refund policy, and `D-19`/`D-20` solar pricing.
