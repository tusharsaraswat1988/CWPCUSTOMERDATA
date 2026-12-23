# CWP — Finance & Billing Compatibility Forensic Audit

**Audit Date:** 23 December 2026  
**Mode:** Strict Read-Only — No Remediation Executed  
**Scope:** Missing legacy compatibility aliases on `public.invoices` (`invoice_number`, `status`, `parent_invoice_id`) and `schemaPreflight.js` parser behavior.

---

## Workstream A — Schema Compatibility

### A.1 Migration Provenance
- **`000_baseline.sql` (L812–824) & `055_phase6_financial_gst_receivables.sql` (L62–75):** Defined `public.invoices` as a base table with columns `invoice_number`, `status`, and `parent_invoice_id`.
- **`079_billing_v2_3_schema.sql` (L277–281):**
  - `ALTER TABLE public.invoices RENAME TO billing_documents;`
  - `ALTER TABLE public.billing_documents RENAME COLUMN invoice_number TO document_number;`
  - `ALTER TABLE public.billing_documents RENAME COLUMN status TO document_status;`
  - `ALTER TABLE public.billing_documents RENAME COLUMN parent_invoice_id TO parent_document_id;`
- **`079_billing_v2_3_schema.sql` (L917–965):** Created an auto-updatable compatibility view `CREATE OR REPLACE VIEW public.invoices AS SELECT ... document_number AS invoice_number, ... document_status AS status, ... parent_document_id AS parent_invoice_id ... FROM public.billing_documents WHERE doc_type IN (...)`.
- **`080_fix_doc_type_column_widths.sql` (L7–19):** Executed `DROP VIEW IF EXISTS public.invoices;` in order to widen `billing_documents.doc_type` to `VARCHAR(40)`, then recreated the view as:
  ```sql
  CREATE OR REPLACE VIEW public.invoices AS
    SELECT * FROM public.billing_documents;
  ```
  This unintentionally removed the 3 legacy column aliases (`invoice_number`, `status`, `parent_invoice_id`) and the `doc_type` filter.

### A.2 Expected vs Actual Columns on DB-DEV (`ep-weathered-frost-bi6gwflo`)
- **`public.invoices` (`table_type: VIEW`):** Exposes `billing_documents` canonical columns (`document_number`, `document_status`, `parent_document_id`, etc.).
- **Missing Legacy Aliases:** `invoice_number`, `status`, `parent_invoice_id` are absent from `information_schema.columns` for `public.invoices`.
- **Preflight Result (`lib/schemaPreflight.js`):** Reports `missingColumns: 4` (`invoices.invoice_number`, `invoices.status`, `invoices.parent_invoice_id`, plus parser artifact `customer_credit_events.or`).

---

## Workstream B — Application Dependency Audit

### B.1 Active Legacy References That Fail Against `080` View
| File & Line | Operation | Calling API / Service | Active? | Expected Behavior on Missing Column |
|---|---|---|---|---|
| [db/repositories/financeGstPgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/financeGstPgRepo.js#L136-L138) | `INSERT INTO public.invoices (invoice_number, ..., status, ..., parent_invoice_id, ...)` | `issueInvoice` ← `POST /api/v1/finance/invoices`, `dccRenewalService`, `solarContractLifecycleService` | **Yes** | **PostgreSQL Error (`42703`):** `column "invoice_number" of relation "invoices" does not exist`. |
| [db/repositories/financeGstPgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/financeGstPgRepo.js#L299-L301), [L329](file:///d:/cwp%20customer%20data%20app/db/repositories/financeGstPgRepo.js#L329) | `INSERT INTO public.invoices (invoice_number, ..., status, ..., parent_invoice_id, ...)` + `parent.invoice_number` | `issueCreditNotePg` ← `POST /api/v1/finance/invoices/:id/credit-note`, `dccRenewalService.stopRenewal` | **Yes** | **PostgreSQL Error (`42703`):** `column "invoice_number" of relation "invoices" does not exist`. |
| [db/repositories/financeGstPgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/financeGstPgRepo.js#L699) | `issued.invoice.invoice_number` | `createAdvanceReceipt` / `auditRef` | **Yes** | `undefined` (or prior `issueInvoice` failure). |
| [db/repositories/contractsPgRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/contractsPgRepo.js#L857-L862) | `SELECT inv.invoice_number AS latest_invoice_number, ..., inv.status AS latest_invoice_status` | Contract list/detail queries (`GET /api/v1/contracts*`) | **Yes** | **Verified FAIL on DB-DEV:** `column inv.invoice_number does not exist`. |
| [routes/v1/contractsRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/contractsRouter.js#L114-L117) | `SELECT inv.invoice_number, ..., inv.status AS invoice_status` | `GET /api/v1/contracts/admin/renewals` | **Yes** | **Verified FAIL on DB-DEV:** `column inv.invoice_number does not exist`. |
| [services/dccRenewalService.js](file:///d:/cwp%20customer%20data%20app/services/dccRenewalService.js#L1001-L1014) | `UPDATE public.invoices SET status = 'cancelled'` | `stopRenewal` / `cancelRenewal` | **Yes** | **PostgreSQL Error (`42703`):** `column "status" of relation "invoices" does not exist`. |
| [services/dccRenewalService.js](file:///d:/cwp%20customer%20data%20app/services/dccRenewalService.js#L485), [L985-L994](file:///d:/cwp%20customer%20data%20app/services/dccRenewalService.js#L985-L994) | Reads `invoice.invoice_number` / `inv.invoice_number` | `runRenewal` / `stopRenewal` | **Yes** | Reads `undefined` (`SELECT * FROM public.invoices` returns `document_number`). |
| [services/solarContractLifecycleService.js](file:///d:/cwp%20customer%20data%20app/services/solarContractLifecycleService.js#L514-L526) | Reads `invoice.invoice_number` | `activateSolarContract` | **Yes** | `issueInvoice` fails first; if reached, `invoice.invoice_number` is `undefined`. |
| [scripts/seed_dev_db.js](file:///d:/cwp%20customer%20data%20app/scripts/seed_dev_db.js#L461-L462) | `INSERT INTO public.invoices (id, invoice_number, ..., status, ...)` | Dev seeding script | Manual | Fails if run against `080+` schema. |
| [tests/helpers/pgCustomerTestEnv.js](file:///d:/cwp%20customer%20data%20app/tests/helpers/pgCustomerTestEnv.js#L362), `tests/test_b5_c_dcc_entitlements.js`, `tests/test_b5_d_dcc_renewal.js` | `INSERT` / `SELECT ... status` on `public.invoices` | Integration test suites | Test-only | Fails against `080+` schema. |

### B.2 Updated References Already Using Canonical Columns (`document_number` / `document_status`)
- [services/commandCentreService.js](file:///d:/cwp%20customer%20data%20app/services/commandCentreService.js#L1225-L1301): Uses `document_status = 'issued'`.
- [services/reportsExportService.js](file:///d:/cwp%20customer%20data%20app/services/reportsExportService.js#L438): Uses `i.document_number AS invoice_number, i.document_status AS status`.
- [db/repositories/paymentsRepo.js](file:///d:/cwp%20customer%20data%20app/db/repositories/paymentsRepo.js#L338): Uses `inv.document_number AS invoice_number`.
- [routes/v1/financeRouter.js](file:///d:/cwp%20customer%20data%20app/routes/v1/financeRouter.js#L106), [L324](file:///d:/cwp%20customer%20data%20app/routes/v1/financeRouter.js#L324), [L1009](file:///d:/cwp%20customer%20data%20app/routes/v1/financeRouter.js#L1009), [L1048](file:///d:/cwp%20customer%20data%20app/routes/v1/financeRouter.js#L1048): Uses `document_number AS invoice_number`, `document_status AS status`, `document_status = 'issued'`.
- [services/paymentService.js](file:///d:/cwp%20customer%20data%20app/services/paymentService.js#L283-L287), [L508-L512](file:///d:/cwp%20customer%20data%20app/services/paymentService.js#L508-L512): Only updates `allocated_amount` and `outstanding_balance` (unchanged column names).

---

## Workstream C — Workflow Risk Assessment

| # | Workflow | Classification | Evidence |
|---|---|---|---|
| 1 | **Invoice creation & numbering** (`POST /api/v1/finance/invoices`, `financeGstPgRepo.issueInvoice`) | **Confirmed broken in DB-DEV** *(Note: Billing v2.3 `billingV23Router` / `billingEngineService` targets `billing_documents` directly; legacy `financeGstPgRepo` targets `public.invoices`)* | `financeGstPgRepo.js:136-138` inserts `invoice_number`, `status`, `parent_invoice_id` into `public.invoices`, which fails on DB-DEV (`column "parent_invoice_id" does not exist` verified; `invoice_number` / `status` also absent). |
| 2 | **Invoice retrieval & listing** (`GET /api/v1/finance/invoices`, `reportsExportService`) | **Verified working in DB-DEV** | Direct read-only `SELECT` queries (`financeRouter_list_alias`, `reportsExport_finance_invoices`) succeeded on DB-DEV because they alias `document_number AS invoice_number` and `document_status AS status`. |
| 3 | **Invoice status transitions** (`dccRenewalService` stop/cancel) | **Confirmed broken in DB-DEV** | `dccRenewalService.js:1001,1011` executes `UPDATE public.invoices SET status = 'cancelled'`, while `status` is absent on `public.invoices`. |
| 4 | **GST reporting & reconciliation** (`financeRouter.js` `/receivables`, `/reconcile`, `commandCentreService`, `reportsExportService`) | **Verified working in DB-DEV** | `financeRouter.js:1048` & `commandCentreService.js:1229` use `document_status = 'issued'` and `outstanding_balance`/`total_amount`. |
| 5 | **Contract invoice generation & listing** (`contractsPgRepo.js:857-862`, `solarContractLifecycleService.js:463`) | **Confirmed broken in DB-DEV** | `contractsPgRepo_latest_inv` failed on DB-DEV (`column inv.invoice_number does not exist`); `solarContractLifecycleService` calls `financeGstPgRepo.issueInvoice`. |
| 6 | **DCC renewal & renewal invoicing** (`contractsRouter.js:114-117`, `dccRenewalService.js:409,485,985-1014`) | **Confirmed broken in DB-DEV** | `contractsRouter_renewals` failed on DB-DEV (`column inv.invoice_number does not exist`); `dccRenewalService` calls `financeGstPgRepo.issueInvoice`, `issueCreditNotePg`, and `UPDATE public.invoices SET status = 'cancelled'`. |
| 7 | **Credit notes, refunds & parent-child relationships** (`financeGstPgRepo.issueCreditNotePg`) | **Confirmed broken in DB-DEV** | `financeGstPgRepo.js:299-301` inserts `invoice_number`, `status`, `parent_invoice_id` into `public.invoices`. |
| 8 | **Customer invoice history** (`GET /api/v1/finance/customers/:id/ledger` at `financeRouter.js:505`) | **Potentially affected** | `SELECT * FROM public.invoices WHERE customer_id = $1` executes cleanly (`OK: financeRouter_customer_ledger_star` on DB-DEV), **but** returns `document_number` and `document_status` instead of `invoice_number` and `status`, so any UI consumer expecting `invoice_number`/`status` receives `undefined`. |

---

## Workstream D — Schema Preflight Parser (`lib/schemaPreflight.js`)

1. **Exact Parser Defect (`OR refund_request_id IS NOT NULL`):**
   - In `extractExpectedSchemaFromMigrations()` ([lib/schemaPreflight.js](file:///d:/cwp%20customer%20data%20app/lib/schemaPreflight.js#L29-L38)), each line inside `CREATE TABLE ... ( ... );` is filtered only against `/^(PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY|CONSTRAINT|CHECK|EXCLUDE|REFERENCES|ON\s+DELETE|ON\s+UPDATE)\b/i` and then matched with `/^"?([a-z_][a-z0-9_]*)"?\s+[a-z"]/i`.
   - Line 642 of `079_billing_v2_3_schema.sql` is `OR refund_request_id IS NOT NULL` inside a multi-line `CONSTRAINT ... CHECK (...)`. Because `OR` is not in the skip regex and is followed by `refund_request_id` (`[a-z"]`), `colMatch[1]` captures `"or"` as a column name.
2. **Other Constructs Producing False Positives:**
   - Any un-parenthesized `AND <ident>` or `OR <ident>` continuation inside multi-line `CHECK` constraints; `LIKE`, `GENERATED`, or `COMMENT` clauses; or `app_settings.key` (already flagged in our static scan: `SUSPICIOUS_PARSED_COL: app_settings key`).
3. **False Negatives & Migration/Validation Disagreement:**
   - Does **not** parse `ALTER TABLE ... RENAME TO ...` or `ALTER TABLE ... RENAME COLUMN ... TO ...` (causing `079` renames to leave stale `invoices` expectations).
   - Does **not** parse `CREATE VIEW` column aliases, `DO $$ ... $$` dynamic DDL blocks, `ALTER TABLE ... ALTER COLUMN`, or `DROP VIEW`.
   - Consequently, `meta.schema_migrations` (`58/58` applied, `0` checksum errors) can disagree with `schemaPreflight` (`schemaReady: false`) whenever migrations rename tables/columns or use multi-line `CHECK` clauses.

---

## Workstream E — Remediation Options (Not Selected or Implemented)

### Option 1: Restore the Three Legacy Compatibility Aliases on `VIEW public.invoices`
- **Mechanism:** New authorized forward migration (`089+`) recreating `VIEW public.invoices` with `document_number AS invoice_number`, `document_status AS status`, `parent_document_id AS parent_invoice_id` (plus `doc_type` filter as in `079`).
- **Pros:** Immediately unblocks `financeGstPgRepo.js`, `contractsPgRepo.js`, `contractsRouter.js`, `dccRenewalService.js`, and existing integration tests without touching multiple services.
- **Risks:** Any caller querying `document_number` or `document_status` from `public.invoices` (like `financeRouter.js`, `commandCentreService.js`, `reportsExportService.js`) would **break** unless the view exposes **both** sets of names (or `SELECT *` + aliases), and PostgreSQL `CREATE OR REPLACE VIEW` forbids changing existing column names/order without `DROP VIEW` + `CREATE VIEW`.

### Option 2: Update Application Queries to Canonical `billing_documents` Columns
- **Mechanism:** Update `financeGstPgRepo.js`, `contractsPgRepo.js`, `contractsRouter.js`, `dccRenewalService.js`, and `financeRouter.js:505` to query/write `public.billing_documents` (`document_number`, `document_status`, `parent_document_id`) directly, aliasing `AS invoice_number` / `AS status` in `SELECT`s for API backward compatibility.
- **Pros:** Zero database DDL/migration needed for the codebase; aligns all callers with `079` canonical schema and `billingEngineService`.
- **Risks:** Requires coordinated code + integration-test updates across 4+ backend modules and thorough regression testing of GST/Contracts/DCC renewals.

### Option 3: Fix `lib/schemaPreflight.js` Parser
- **Mechanism:** Track `ALTER TABLE ... RENAME TO` / `RENAME COLUMN`, ignore `AND`/`OR` constraint continuations (or track parenthesis depth inside `CHECK (...)`), and inspect `CREATE VIEW` column projections.
- **Pros:** Eliminates the `customer_credit_events.or` false positive and prevents false `schemaReady: false` on valid renames.
- **Risks:** Purely diagnostic/readiness change; does **not** fix the broken SQL callers (`financeGstPgRepo`, `contractsPgRepo`, `contractsRouter`, `dccRenewalService`) if Option 1 or Option 2 is not also applied.

### Recommended Sequence (For Future Owner Authorization)
1. **Option 2** (migrate remaining `public.invoices` callers to `public.billing_documents` with response aliases, or **Option 1** exposing both canonical + legacy columns in a non-breaking view) — verified in DB-DEV.
2. **Option 3** (`lib/schemaPreflight.js` parser fix) — verified so `schemaReady: true` reflects real DB compatibility.

**STOPPED — Strict read-only audit complete. Awaiting owner authorization.**
