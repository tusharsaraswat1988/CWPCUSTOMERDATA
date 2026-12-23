# CWP Finance & Billing — Canonical Architecture Remediation Final Report

**Report Date:** 23 December 2026  
**Feature Branch:** `feat/finance-canonical-billing-remediation` (`main` strictly untouched at `279bd3c2d63f6951d7f01139867468477d6c9bd6`)  
**Decision Executed:** Owner-Approved Option B (Migrate all remaining legacy application callers to `public.billing_documents` + fix `lib/schemaPreflight.js`)

---

## 1. Executive Summary

All legacy `public.invoices` application callers have been migrated to the canonical `public.billing_documents` table and its canonical columns (`document_number`, `document_status`, `parent_document_id`, `numbering_scope_id`), and `lib/schemaPreflight.js` has been fixed to accurately track `ALTER TABLE ... RENAME TO` / `RENAME COLUMN` and ignore SQL boolean continuations inside `CHECK (...)` constraints. Against **DB-DEV** (`ep-weathered-frost-bi6gwflo`), `runSchemaPreflight` now reports **`missingTables: []` and `missingColumns: []`** (down from 4), and the new DB-DEV integration test suite (`tests/test_finance_canonical_billing_remediation.js`) passes **6/6** inside a rolled-back transaction (including real PostgreSQL `chk_billing_docs_credited_identity` compliance).

---

## 2. Original Root Cause

1. `079_billing_v2_3_schema.sql` renamed `public.invoices` → `public.billing_documents` (`invoice_number` → `document_number`, `status` → `document_status`, `parent_invoice_id` → `parent_document_id`) and created an aliased compatibility view `public.invoices`.
2. `080_fix_doc_type_column_widths.sql` dropped and recreated `VIEW public.invoices` as `SELECT * FROM public.billing_documents`, removing the 3 legacy column aliases (`invoice_number`, `status`, `parent_invoice_id`).
3. Legacy callers (`financeGstPgRepo.js`, `contractsPgRepo.js`, `contractsRouter.js`, `dccRenewalService.js`, `solarContractLifecycleService.js`) still referenced `public.invoices` / legacy column names, and `financeGstPgRepo.issueCreditNotePg` did not update `credit_reapplied_to_parent` (`chk_billing_docs_credited_identity`).
4. `lib/schemaPreflight.js` did not parse `RENAME TO` / `RENAME COLUMN` and misparsed `OR refund_request_id IS NOT NULL` (`079:642`) as `customer_credit_events.or`.

---

## 3. Complete Legacy Dependency Inventory

See [FINANCE_CANONICAL_DEPENDENCY_AUDIT.md](file:///d:/cwp%20customer%20data%20app/docs/reports/FINANCE_CANONICAL_DEPENDENCY_AUDIT.md) and [FINANCE_CANONICAL_REMEDIATION_PLAN.md](file:///d:/cwp%20customer%20data%20app/docs/reports/FINANCE_CANONICAL_REMEDIATION_PLAN.md).

---

## 4. Files Changed

- [db/repositories/financeGstPgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/financeGstPgRepo.js) — Migrated `checkReadiness`, `issueInvoice`, `issueCreditNotePg`, `writeOffInvoicePg`, `reverseAllocationPg`, and `createAdvanceReceipt` to `public.billing_documents` (`document_number`, `document_status`, `parent_document_id`, `numbering_scope_id`, `credit_reapplied_to_parent`); added `externalClient` support to `issueCreditNotePg` and `normalizeBillingDoc` response mapping.
- [db/repositories/contractsPgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/contractsPgRepo.js) — Switched `LATERAL` invoice join (`listContracts`) from `public.invoices` to `public.billing_documents`.
- [routes/v1/contractsRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/contractsRouter.js) — Switched `GET /api/v1/contracts/admin/renewals/runs` join from `public.invoices` to `public.billing_documents` (`inv.document_number AS invoice_number`, `inv.document_status AS invoice_status`).
- [services/dccRenewalService.js](file:///d:/cwp%20customer%20data%20app/services/dccRenewalService.js) — Migrated `runRenewal`, `stopRenewal`, and `getContractRenewalChain` to `public.billing_documents` (`document_number`, `document_status = 'cancelled'`, `parentInvoiceId: inv.id`).
- [services/solarContractLifecycleService.js](file:///d:/cwp%20customer%20data%20app/services/solarContractLifecycleService.js) — Updated advance invoice number reads to `invoice.document_number || invoice.invoice_number`.
- [routes/v1/financeRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/financeRouter.js) — Switched all `public.invoices` references to `public.billing_documents`, and replaced `SELECT *` in `GET /api/v1/finance/customer/:customerId/summary` with explicit columns aliasing `document_number AS invoice_number, document_status AS status, parent_document_id AS parent_invoice_id`.
- [services/paymentService.js](file:///d:/cwp%20customer%20data%20app/services/paymentService.js), [db/repositories/paymentsRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/paymentsRepo.js), [services/commandCentreService.js](file:///d:/cwp%20customer%20data%20app/services/commandCentreService.js), [services/reportsExportService.js](file:///d:/cwp%20customer%20data%20app/services/reportsExportService.js) — Switched table references from `public.invoices` view to `public.billing_documents`.
- [lib/schemaPreflight.js](file:///d:/cwp%20customer%20data%20app/lib/schemaPreflight.js) — Added `ALTER TABLE ... RENAME TO` and `RENAME COLUMN` tracking, `DROP VIEW` handling, `CREATE SEQUENCE` tracking (`customer_code_seq`, `lead_code_seq`), parenthesis-depth tracking inside `CREATE TABLE`, and `AND`/`OR`/`NOT`/`LIKE`/`GENERATED` continuation filtering.
- [scripts/seed_dev_db.js](file:///d:/cwp%20customer%20data%20app/scripts/seed_dev_db.js), [tests/helpers/pgCustomerTestEnv.js](file:///d:/cwp%20customer%20data%20app/tests/helpers/pgCustomerTestEnv.js), [tests/test_b9_6_workflow_assurance.js](file:///d:/cwp%20customer%20data%20app/tests/test_b9_6_workflow_assurance.js), [tests/test_b5_b2_security_and_tx_remediation.js](file:///d:/cwp%20customer%20data%20app/tests/test_b5_b2_security_and_tx_remediation.js), [tests/test_b5_c_dcc_entitlements.js](file:///d:/cwp%20customer%20data%20app/tests/test_b5_c_dcc_entitlements.js), [tests/test_b5_d_dcc_renewal.js](file:///d:/cwp%20customer%20data%20app/tests/test_b5_d_dcc_renewal.js), [tests/test_b6_acceptance_audit.js](file:///d:/cwp%20customer%20data%20app/tests/test_b6_acceptance_audit.js), [tests/test_customer_crud_pg_rbac.js](file:///d:/cwp%20customer%20data%20app/tests/test_customer_crud_pg_rbac.js), [tests/test_phase1_gap_remediation_qa.js](file:///d:/cwp%20customer%20data%20app/tests/test_phase1_gap_remediation_qa.js), [tests/test_phase2_defect_remediations_qa.js](file:///d:/cwp%20customer%20data%20app/tests/test_phase2_defect_remediations_qa.js), [tests/test_track_b1_pg_adapters.js](file:///d:/cwp%20customer%20data%20app/tests/test_track_b1_pg_adapters.js) — Migrated remaining seed/test SQL references to `public.billing_documents` and resolved `test_b9_6` `mockDb` fuel-claim regex mismatch.
- [tests/test_finance_canonical_billing_remediation.js](file:///d:/cwp%20customer%20data%20app/tests/test_finance_canonical_billing_remediation.js) — New DB-DEV integration & `schemaPreflight` regression suite.
- **Reports:** [FINANCE_CANONICAL_DEPENDENCY_AUDIT.md](file:///d:/cwp%20customer%20data%20app/docs/reports/FINANCE_CANONICAL_DEPENDENCY_AUDIT.md), [FINANCE_CANONICAL_REMEDIATION_PLAN.md](file:///d:/cwp%20customer%20data%20app/docs/reports/FINANCE_CANONICAL_REMEDIATION_PLAN.md), and this report.

---

## 5. Canonical Architecture Implemented

`public.billing_documents` is now the single canonical PostgreSQL source across all Finance, GST, Contracts, DCC Renewal, Solar, Payments, Reports, and Command Centre callers. No runtime code depends on the legacy `public.invoices` view, and no DB migrations or legacy view aliases were added.

---

## 6. Schema Preflight Corrections

`runSchemaPreflight({ client: db })` and `db.readinessCheck()` on DB-DEV (`ep-weathered-frost-bi6gwflo`):
- `appliedMigrationCount: 58`, `expectedMigrationCount: 58`, `pendingMigrationCount: 0`, `checksumErrorCount: 0`
- `missingTableCount: 0`, `missingColumnCount: 0` (`missingColumns: []`)
- Negative check verified: removing `billing_documents.document_number` from a snapshot causes `runSchemaPreflight` to fail closed (`ok: false`).

---

## 7. Financial Workflows Verified (DB-DEV Rolled-Back TX)

- GST Invoice Issuance (`issueInvoice`) + idempotent replay + `invoice_lines`
- Credit Note Issuance (`issueCreditNotePg`) + `parent_document_id` linkage + `credit_reapplied_to_parent` (`chk_billing_docs_credited_identity`) + over-credit `409` rejection
- Receivable Write-Off (`writeOffInvoicePg`) + `write_off_records` + ledger entry
- Contract Listing (`contractsPg.listContracts`)
- Admin Renewal Runs (`GET /api/v1/contracts/admin/renewals/runs`)
- Customer Financial Summary / Ledger (`GET /api/v1/finance/customer/:customerId/summary`)

---

## 8. Before / After Behavior

- **Before:** `financeGstPgRepo` (`issueInvoice`, `issueCreditNotePg`), `contractsPgRepo`, `contractsRouter`, `dccRenewalService`, and `solarContractLifecycleService` failed on DB-DEV against `public.invoices`, `issueCreditNotePg` violated `chk_billing_docs_credited_identity`, and `schemaPreflight` reported `missingColumns: 4`.
- **After:** All callers target `public.billing_documents` directly, `chk_billing_docs_credited_identity` is satisfied, and `schemaPreflight` reports `missingColumns: 0`.

---

## 9. Database & Historical Data Integrity

- **Zero DDL/DML/migrations executed** on DB-DEV or Production; `tests/test_finance_canonical_billing_remediation.js` rolled back its entire transaction cleanly.
- Historical `billing_documents` rows and parent-child relationships (`parent_document_id`) remain untouched and readable.

---

## 10. Test Results (Exact Observed Counts)

| Test Suite | Result | Notes |
|---|---|---|
| `node --env-file=.env tests/test_finance_canonical_billing_remediation.js` | **PASS (6/6)** | DB-DEV rolled-back TX + positive/negative `schemaPreflight` |
| `node tests/test_phase1_closure.js` | **PASS (10/10)** | In-memory mode (`node tests/...`); note running with `--env-file=.env` fails test 4.2 on synthetic `"cust-1"` UUID |
| `node tests/test_phase10_stage10_1_command_centre.js` | **PASS (6/6)** | Command Centre & D-17 permissions |
| `node tests/test_phase10_4_integration_contracts.js` | **PASS (5/5)** | API contracts & CSRF |
| `node tests/test_b9_7_gap_closure.js` | **PASS (4/4)** | Finance, Attendance, Solar, Reports |
| `node tests/test_staff_app_phase2_remediation.js` | **PASS (8/8)** | Staff App Phase 2 |
| `node tests/test_staff_app_remediation.js` | **PASS (5/5)** | Staff App remediation |
| `node tests/test_db_guard_security.js` | **PASS** | DB isolation guard |
| `node tests/test_startup_safety.js` | **PASS** | Startup & migration gating |
| `node tests/test_connection_resolver.js` | **PASS (7/7)** | Neon/PG URL resolution |
| `node tests/test_wp02_staff_me_today_auth.js` | **PASS (7/7)** | Staff `/me/today` auth & IDOR |
| `npm run typecheck:staff` | **PASS** | 0 errors |
| `node tests/test_b9_6_workflow_assurance.js` | **PASS (3/3)** | Finance, Payroll/Workforce isolation & DB-DEV read-only checks |
| `node tests/test_phase1c_migration_safety.js` | **10 PASS / 1 FAIL (L266)** | `customer_code_seq`/`lead_code_seq` resolved via `CREATE SEQUENCE` parsing; remaining `repoReferencedTablesMissingInMigrations` items (`payroll_work_attributions`, `fn_payroll_finalize_work_attributions`, `fn_payroll_void_work_attributions`) are genuine missing migrations for uncommitted `workforcePayrollPgRepo.js` |
| `node tests/test_b5_b2_security_and_tx_remediation.js` | **7 PASS / 1 FAIL + DB BLOCKED** | Test 4 (`billContractPg` TX atomicity) PASS; Test 2 fails on pre-existing D-17 `finance.payment.allocate` permission; DB-writing section blocked (`TEST_DATABASE_URL` unset) |
| `node tests/test_phase1_gap_remediation_qa.js` | **4 PASS / 4 FAIL** | `P1-06` (`financeRouter` PG mutations) PASS; `P1-04`, `P1-05` (uncommitted `payrollRouter`), `P1-08`, `P1-07` are pre-existing unrelated failures |
| `node tests/test_track_b1_pg_adapters.js` | **5 PASS / 1 FAIL** | Workstream E (refund + invoice defaults to `advance`) PASS; Workstream F fails on uncommitted `workforcePayrollPgRepo.js` |
| `node tests/test_phase2_defect_remediations_qa.js` | **FAIL (L82)** | Pre-existing `eval` syntax/helper issue (`formatIstDateKey is not defined` at line 82) |

---

## 11. Remaining Limitations & Pre-Existing Risks

- **Repo-Wide `public.invoices` Search:** Zero SQL queries remain in `services/`, `db/`, `routes/`, `scripts/`, or integration tests (only 2 `actualSource` label strings in `commandCentreService.js:1259,1309`, 1 comment in `test_b6_acceptance_audit.js:237`, and the intentional `VIEW public.invoices` existence check in `test_billing_v2_3_comprehensive.js:134`).
- **Pre-Existing Uncommitted Payroll Diffs:** `test_phase1c_migration_safety.js:266` (`payroll_work_attributions`, `fn_payroll_*`), `test_phase1_gap_remediation_qa.js` (`P1-05`), and `test_track_b1_pg_adapters.js` (`Workstream F`) reflect the preserved uncommitted payroll changes in `workforcePayrollPgRepo.js` / `payrollRouter.js`.

---

## 12. Rollback Strategy

All changes live in application code and `lib/schemaPreflight.js` on isolated branch `feat/finance-canonical-billing-remediation`. Rolling back requires only a Git revert on the feature branch with zero database or schema impact.

---

## 13. Git Branch & Scope Details

- **Feature Branch:** `feat/finance-canonical-billing-remediation`
- **Main Branch:** Untouched at `279bd3c2d63f6951d7f01139867468477d6c9bd6` (no commits/merges/pushes to `main`)
- **Preserved Untouched:** `.env.example`, `db/repositories/workforcePayrollPgRepo.js`, `routes/v1/payrollRouter.js`, `tests/test_p0_payroll_financial_integrity.js`, `scripts/issue_december_dcc_invoices.js`

---

## 14. Production / Railway / Google Sheets Confirmation

**CONFIRMED UNTOUCHED:** Zero Production DB connections or writes, zero Railway configuration/deployment/restart/rollback actions, and zero Google Sheets modifications occurred.
