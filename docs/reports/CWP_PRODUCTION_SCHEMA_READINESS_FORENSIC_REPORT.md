# CWP — Production Schema Readiness Forensic Report

**Report Date:** 23 December 2026  
**Mode:** Strict Read-Only Investigation  
**Trigger:** `https://cwpdetailers.in/health` reporting `appliedMigrations: 58/58`, `pendingMigrations: 0`, `databaseHealthy: true`, `schemaReady: false`, `readiness: "not_ready"`, `missingColumns: 4`

---

## 1. Executive Summary

The `missingColumns: 4` condition reported by `/health` **predates the Staff App Phase 2 deployment (`279bd3c2d63f6951d7f01139867468477d6c9bd6`)** and is caused by a combination of:
1. **3 real missing compatibility-view column aliases** on `VIEW public.invoices` (`invoice_number`, `status`, `parent_invoice_id`) introduced when `080_fix_doc_type_column_widths.sql` dropped and recreated `public.invoices` as `SELECT * FROM public.billing_documents` without restoring the column aliases from `079_billing_v2_3_schema.sql`; and
2. **1 static parser false positive** (`customer_credit_events.or`) in `lib/schemaPreflight.js`, which misparses `OR refund_request_id IS NOT NULL` inside a `CHECK` constraint in `079_billing_v2_3_schema.sql` as a column named `"or"`.

Commit `279bd3c` does **not** reference any of these four columns, and Staff App / Attendance / Special Jobs / Solar workflows are **not** affected. However, **confirmed SQL failures exist** in GST invoice/credit-note issuance (`financeGstPgRepo.js`), Admin contract/renewal queries (`contractsPgRepo.js`, `contractsRouter.js`), and DCC renewal stop/cancel (`dccRenewalService.js`) whenever those paths query or write `invoice_number`, `status`, or `parent_invoice_id` on `public.invoices`.

---

## 2. Exact Missing-Column Inventory

| # | Table / View | Column Name | Classification | Actual DB State (Verified on DB-DEV + Code) |
|---|---|---|---|---|
| 1 | `public.invoices` *(VIEW)* | `invoice_number` | **Real Missing View Alias** | `billing_documents` has `document_number`; `080` replaced `VIEW public.invoices` with `SELECT * FROM public.billing_documents`, omitting `AS invoice_number`. |
| 2 | `public.invoices` *(VIEW)* | `status` | **Real Missing View Alias** | `billing_documents` has `document_status`; `080` omitted `AS status`. |
| 3 | `public.invoices` *(VIEW)* | `parent_invoice_id` | **Real Missing View Alias** | `billing_documents` has `parent_document_id`; `080` omitted `AS parent_invoice_id`. |
| 4 | `public.customer_credit_events` *(TABLE)* | `or` | **Parser False Positive** | Not a real column. Artifact of `lib/schemaPreflight.js` line-by-line regex parsing `OR refund_request_id IS NOT NULL` (`079:642`). |

---

## 3. Migration Provenance & Why `58/58` Shows `schemaReady: false`

1. **`000_baseline.sql` (lines 812–824) & `055_phase6_financial_gst_receivables.sql` (lines 62–75):** Created `public.invoices` as a base table with `invoice_number`, `status`, and `parent_invoice_id`.
2. **`079_billing_v2_3_schema.sql` (lines 277–281):** Renamed `public.invoices` → `public.billing_documents` and renamed `invoice_number` → `document_number`, `status` → `document_status`, `parent_invoice_id` → `parent_document_id`.
3. **`079_billing_v2_3_schema.sql` (lines 917–965):** Created an auto-updatable compatibility `VIEW public.invoices` aliasing `document_number AS invoice_number`, `document_status AS status`, and `parent_document_id AS parent_invoice_id`.
4. **`080_fix_doc_type_column_widths.sql` (lines 7–19):** Executed `DROP VIEW IF EXISTS public.invoices;` to alter `billing_documents.doc_type` to `VARCHAR(40)`, then recreated `VIEW public.invoices` as `SELECT * FROM public.billing_documents;` — stripping the 3 compatibility aliases.
5. **`079_billing_v2_3_schema.sql` (line 642):** Inside `CREATE TABLE public.customer_credit_events`, `CONSTRAINT chk_cce_refund_link CHECK (... OR refund_request_id IS NOT NULL)` has `OR refund_request_id ...` on its own line, which `lib/schemaPreflight.js` (`extractExpectedSchemaFromMigrations`, lines 29–37) parses as column `"or"`.
6. **Why `appliedMigrations: 58/58` yet `schemaReady: false`:** All 58 migration files (`000`–`088`) ran and match `meta.schema_migrations` checksums (`pendingMigrations: 0`, `checksumErrors: 0`). `/health` calls `db.readinessCheck()` → `schemaPreflight.runSchemaPreflight()`, which compares `information_schema.columns` against `extractExpectedSchemaFromMigrations()`. Because `schemaPreflight.js` does not handle `ALTER TABLE ... RENAME TO` / `RENAME COLUMN`, it still expects `invoices.invoice_number`, `invoices.status`, and `invoices.parent_invoice_id` (all 3 missing from the `080` view), plus the false-positive `customer_credit_events.or` = **4 missing columns**.

---

## 4. Application Dependency Map (Confirmed Defects vs Theoretical Risks)

| File & Lines | Query / Reference | Status / Risk |
|---|---|---|
| [db/repositories/financeGstPgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/financeGstPgRepo.js#L136-L138) (`issueInvoice`), [L299-L301](file:///d:/cwp%20customer%20data%20app/db/repositories/financeGstPgRepo.js#L299-L301) (`issueCreditNote`) | `INSERT INTO public.invoices (invoice_number, ..., status, ..., parent_invoice_id, ...)` | **CONFIRMED DEFECT (High):** PostgreSQL rejects `INSERT` referencing non-existent view columns `invoice_number`, `status`, `parent_invoice_id`. |
| [db/repositories/contractsPgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/contractsPgRepo.js#L857-L862) | `SELECT inv.invoice_number AS latest_invoice_number, ..., inv.status AS latest_invoice_status FROM ... LEFT JOIN public.invoices inv` | **CONFIRMED DEFECT (High):** Fails when executing contract summary query referencing `inv.invoice_number` / `inv.status`. |
| [routes/v1/contractsRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/contractsRouter.js#L114-L117) | `SELECT inv.invoice_number, ..., inv.status AS invoice_status FROM ... LEFT JOIN public.invoices inv` | **CONFIRMED DEFECT (High):** Admin renewal runs listing (`GET /api/v1/contracts/admin/renewals`) fails on `inv.invoice_number` / `inv.status`. |
| [services/dccRenewalService.js](file:///d:/cwp%20customer%20data%20app/services/dccRenewalService.js#L1000-L1014) | `UPDATE public.invoices SET status = 'cancelled'` & reads `invoice.invoice_number` | **CONFIRMED DEFECT (High):** DCC stop-renewal / invoice cancellation paths fail on `status` / `invoice_number`. |
| [services/commandCentreService.js](file:///d:/cwp%20customer%20data%20app/services/commandCentreService.js#L1225-L1301), [services/reportsExportService.js](file:///d:/cwp%20customer%20data%20app/services/reportsExportService.js#L434-L438), [db/repositories/paymentsRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/paymentsRepo.js#L338-L342), [routes/v1/financeRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/financeRouter.js#L106-L1009) | Already updated to `document_number AS invoice_number`, `document_status AS status`, `document_status = 'issued'` | **SAFE (Not Affected):** Already migrated to `079` canonical column names. |
| **Staff App Phase 2 (`279bd3c`)** | `git show 279bd3c -- services/ routes/ staff-react/src/` | **SAFE (Zero References):** Zero references to `invoices`, `invoice_number`, `parent_invoice_id`, or `customer_credit_events`. |
| **Workforce / Payroll / Customer Bookings** | No queries on `public.invoices` legacy aliases | **SAFE (Not Affected).** |

---

## 5. Impact & Severity Assessment

- **Overall Readiness Impact:** `/health` returns HTTP `200`, `liveness: "alive"`, `databaseHealthy: true`, `readiness: "not_ready"`. Any load balancer/monitor strictly gating on `readiness === "ready"` treats the instance as not ready.
- **Confirmed Functional Severity:** **High (Pre-Existing Billing & Contracts Regression from Migration 080)** for GST invoice/credit-note issuance, Admin contract/renewal views, and DCC renewal cancellation paths.
- **Staff App Phase 2 Attribution:** **None.** The defect strictly predates `279bd3c` (introduced when `080_fix_doc_type_column_widths.sql` overwrote `079`'s aliased `public.invoices` view).

---

## 6. Recommended Remediation Options (Not Executed)

1. **Forward Migration (`089+` or next authorized migration) + Code Alignment (Recommended):**
   - Either update the 4 remaining legacy callers (`financeGstPgRepo.js`, `contractsPgRepo.js`, `contractsRouter.js`, `dccRenewalService.js`) to target `public.billing_documents` (`document_number`, `document_status`, `parent_document_id`), **or** recreate `VIEW public.invoices` in a new authorized migration with explicit `document_number AS invoice_number`, `document_status AS status`, and `parent_document_id AS parent_invoice_id` aliases (noting PostgreSQL `CREATE OR REPLACE VIEW` cannot drop/reorder columns if existing callers `SELECT *` expecting `document_number` — updating the 4 callers to `billing_documents` is cleaner and avoids view-column conflicts).
2. **Fix `lib/schemaPreflight.js` Parser:**
   - Teach `extractExpectedSchemaFromMigrations()` to track `ALTER TABLE ... RENAME TO` / `RENAME COLUMN` and skip `OR`/`AND` SQL boolean continuations inside `CHECK (...)` blocks so `customer_credit_events.or` is not falsely flagged.

---

## 7. Evidence & Limitations

- **Direct Evidence Used:** `server.js:1065-1128`, `db/index.js:156-195`, `lib/schemaPreflight.js:15-239`, `migrations/000_baseline.sql`, `055`, `079_billing_v2_3_schema.sql`, `080_fix_doc_type_column_widths.sql`, live `GET https://cwpdetailers.in/health`, and read-only `schemaPreflight` + `information_schema` inspection on **DB-DEV** (`ep-weathered-frost-bi6gwflo`, matching `missingColumns: 4`).
- **Limitation:** Production PostgreSQL (`ep-round-glitter`) was **not** queried directly per strict no-production-DB-access rules; the exact 4 column names on production are inferred from the identical `missingColumns: 4` count (`appliedMigrations: 58/58`, `missingTables: 0`) produced by the identical `lib/schemaPreflight.js` logic running against the same 58 migrations (`000`–`088`) on DB-DEV.

**STOPPED — No DDL, DML, migrations, Git operations, or Railway actions executed.**
