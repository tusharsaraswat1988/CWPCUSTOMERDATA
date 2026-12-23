# CWP Finance & Billing — Phase A: Complete Canonical Dependency Audit

**Audit Date:** 23 December 2026  
**Target Canonical Source:** `public.billing_documents` (introduced in `079_billing_v2_3_schema.sql`, widened in `080_fix_doc_type_column_widths.sql`)  
**DB-DEV Verification Host:** `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`)

---

## 1. Canonical Schema Verification (`public.billing_documents`)

Verified via `information_schema.columns` on DB-DEV (`public.billing_documents` = `BASE TABLE`):

| Legacy Name (`000`/`055`) | Canonical Name (`079`/`080`) | Data Type | Nullable | Notes |
|---|---|---|---|---|
| `invoices` | `billing_documents` | BASE TABLE | — | `public.invoices` is now `VIEW AS SELECT * FROM public.billing_documents` |
| `invoice_number` | `document_number` | `character varying` | `YES` | Nullable for drafts (`079:289`) |
| `status` | `document_status` | `character varying` | `NO` | Lifecycle state (`draft`, `issued`, `cancelled`, etc.) |
| `parent_invoice_id` | `parent_document_id` | `uuid` | `YES` | Parent invoice/document FK for credit/debit notes |
| *(new required)* | `numbering_scope_id` | `uuid` | `NO` | **NOT NULL** (`business_unit_id` when BU-scoped) |

---

## 2. Complete Repository Dependency Inventory (`public.invoices`, `invoice_number`, `status`, `parent_invoice_id`)

### 2.1 Files Requiring Canonical Migration (Confirmed Broken or Incomplete)
1. **`db/repositories/financeGstPgRepo.js`**
   - `L32`: `assertReady()` checks `to_regclass('public.invoices')` → migrate to `to_regclass('public.billing_documents')`.
   - `L126`: `SELECT * FROM public.invoices WHERE idempotency_key = $1` → `public.billing_documents` (normalizing `invoice_number: row.document_number`, `status: row.document_status`, `parent_invoice_id: row.parent_document_id` for caller compatibility or canonical fields).
   - `L136–170` (`issueInvoice`): `INSERT INTO public.invoices (invoice_number, ..., status, ..., parent_invoice_id, ...)` → **Fails (`42703`)** + missing `numbering_scope_id`. Must `INSERT INTO public.billing_documents (document_number, ..., document_status, ..., parent_document_id, numbering_scope_id, ...)`.
   - `L273, L276`: `SELECT * FROM public.invoices` in `issueCreditNotePg` → `public.billing_documents`.
   - `L299–335` (`issueCreditNotePg`): `INSERT INTO public.invoices (invoice_number, ..., status, ..., parent_invoice_id, ...)` + `parent.invoice_number` + `UPDATE public.invoices` → Must `INSERT INTO public.billing_documents (document_number, ..., document_status, ..., parent_document_id, numbering_scope_id, ...)` and use `parent.document_number`.
   - `L377, L416` (`writeOffInvoicePg`), `L506` (`reverseAllocation`): `public.invoices` → `public.billing_documents`.
   - `L699` (`createAdvanceReceipt`): `issued.invoice.invoice_number || issued.invoice.document_number`.
2. **`db/repositories/contractsPgRepo.js`**
   - `L857, L862`: `inv.invoice_number AS latest_invoice_number`, `inv.status AS latest_invoice_status` on `LEFT JOIN public.invoices inv` → **Fails on DB-DEV (`column inv.invoice_number does not exist`)**. Must join `public.billing_documents inv` using `inv.document_number AS latest_invoice_number`, `inv.document_status AS latest_invoice_status`.
   - `L879–880`: `FROM public.invoices` → `FROM public.billing_documents`.
3. **`routes/v1/contractsRouter.js`**
   - `L114–123` (`GET /api/v1/contracts/admin/renewals`): `inv.invoice_number`, `inv.status AS invoice_status` on `LEFT JOIN public.invoices inv` → **Fails on DB-DEV (`column inv.invoice_number does not exist`)**. Must join `public.billing_documents inv` using `inv.document_number AS invoice_number`, `inv.document_status AS invoice_status`.
4. **`services/dccRenewalService.js`**
   - `L462`: `UPDATE public.invoices` → `UPDATE public.billing_documents`.
   - `L485`: `auditRef: invoice.document_number || invoice.invoice_number`.
   - `L975`: `SELECT * FROM public.invoices` → `SELECT id, document_number, document_status, total_amount, allocated_amount, outstanding_balance FROM public.billing_documents`.
   - `L985–994`: Uses `inv.invoice_number` → `inv.document_number || inv.invoice_number`.
   - `L1001–1014`: `UPDATE public.invoices SET status = 'cancelled'` → **Fails (`status` absent)**. Must `UPDATE public.billing_documents SET document_status = 'cancelled'`.
   - `L1246`: `SELECT * FROM public.invoices` → `SELECT ... FROM public.billing_documents`.
5. **`services/solarContractLifecycleService.js`**
   - `L514, L526`: `invoice.invoice_number` → `invoice.document_number || invoice.invoice_number` (plus `financeGstPgRepo.issueInvoice` at `L463`).
6. **`routes/v1/financeRouter.js`**
   - `L330, L420, L487, L1010, L1075, L1244`: Currently query `public.invoices` (view). Should point directly to `public.billing_documents` for zero legacy view dependency.
   - `L505` (`GET /api/v1/finance/customers/:id/ledger`): `SELECT * FROM public.invoices WHERE customer_id = $1` → Returns `document_number`/`document_status` instead of `invoice_number`/`status`. Must query `public.billing_documents` with explicit columns including `document_number AS invoice_number, document_status AS status, parent_document_id AS parent_invoice_id`.
7. **`services/paymentService.js`, `db/repositories/paymentsRepo.js`, `services/commandCentreService.js`, `services/reportsExportService.js`**
   - Already use canonical `document_number` / `document_status` / unchanged `allocated_amount` / `outstanding_balance`, but still reference `public.invoices` view name. Migrating table references to `public.billing_documents` eliminates all runtime dependency on the `public.invoices` view.
8. **Schema Preflight (`lib/schemaPreflight.js`)**
   - `extractExpectedSchemaFromMigrations()` misses `ALTER TABLE ... RENAME TO`, `ALTER TABLE ... RENAME COLUMN ... TO ...`, and misparses `OR refund_request_id IS NOT NULL` (`079:642`) as `customer_credit_events.or`.

### 2.2 Transaction Boundaries & Sensitive Operations
- `financeGstPgRepo.issueInvoice` & `issueCreditNotePg`: Atomic `db.withTransaction` (or passed `externalClient`), writing document header + `invoice_lines` + `financial_ledger_entries` + updating parent `credited_amount` / `outstanding_balance`.
- `dccRenewalService` (`runRenewal`, `stopRenewal`): Atomic transaction linking renewal run, contract, entitlement account, and invoice/credit note.
- `solarContractLifecycleService.activateSolarContract`: Atomic transaction linking contract activation, entitlement account, scheduled `work_occurrences`, and optional advance invoice.

### 2.3 Excluded / Preserved Files
- **Payroll Working-Tree Files:** `.env.example`, `db/repositories/workforcePayrollPgRepo.js`, `routes/v1/payrollRouter.js`, `tests/test_p0_payroll_financial_integrity.js`, `scripts/issue_december_dcc_invoices.js` — untouched.
- **Migrations 079 & 080:** Preserved untouched (no retroactive migration edits).
