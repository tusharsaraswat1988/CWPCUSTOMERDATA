# CWP Finance & Billing — Phase B: Canonical Remediation Plan

**Plan Date:** 23 December 2026  
**Target Branch:** `feat/finance-canonical-billing-remediation` (isolated from `main`)

---

## File-by-File Implementation Plan

1. **`db/repositories/financeGstPgRepo.js`**
   - **Existing:** Queries/inserts/updates `public.invoices` with `invoice_number`, `status`, `parent_invoice_id`, missing `numbering_scope_id`.
   - **Canonical:** Target `public.billing_documents` using `document_number`, `document_status`, `parent_document_id`, and `numbering_scope_id: header.numberingScopeId || header.businessUnitId` (or `parent.numbering_scope_id || parent.business_unit_id` for credit notes). Return normalized row fields (`document_number`, `document_status`, `parent_document_id` plus `invoice_number`, `status`, `parent_invoice_id` in JS return object) so all callers and existing unit mocks remain compatible without DB view aliases.
   - **Financial Impact:** Restores PG GST invoice issuance, credit-note issuance, write-offs, and allocation reversals without altering tax/amount math.

2. **`db/repositories/contractsPgRepo.js`**
   - **Existing:** `L857, L862, L880` select `inv.invoice_number`, `inv.status` from `public.invoices`.
   - **Canonical:** Join `public.billing_documents inv` and select `inv.document_number AS latest_invoice_number`, `inv.document_status AS latest_invoice_status` (and `inv.document_number AS invoice_number`, `inv.document_status AS status` in detail queries).
   - **Tests:** Contract listing/detail query verification on DB-DEV.

3. **`routes/v1/contractsRouter.js`**
   - **Existing:** `L114–123` (`GET /api/v1/contracts/admin/renewals`) selects `inv.invoice_number`, `inv.status` from `public.invoices`.
   - **Canonical:** Join `public.billing_documents inv` using `inv.document_number AS invoice_number`, `inv.document_status AS invoice_status`.

4. **`services/dccRenewalService.js`**
   - **Existing:** `L462, L485, L975, L985-1014, L1246` use `public.invoices`, `invoice.invoice_number`, `SET status = 'cancelled'`.
   - **Canonical:** Use `public.billing_documents`, `document_number`, and `SET document_status = 'cancelled'`.

5. **`services/solarContractLifecycleService.js`**
   - **Existing:** `L514, L526` read `invoice.invoice_number` after `finRepo.issueInvoice()`.
   - **Canonical:** Read `invoice.document_number || invoice.invoice_number`.

6. **`routes/v1/financeRouter.js`, `services/paymentService.js`, `db/repositories/paymentsRepo.js`, `services/commandCentreService.js`, `services/reportsExportService.js`**
   - **Existing:** Already use canonical column names (`document_number`, `document_status`, `allocated_amount`, `outstanding_balance`) except `financeRouter.js:505` (`SELECT * FROM public.invoices`), while still referencing the `public.invoices` view name.
   - **Canonical:** Point queries directly to `public.billing_documents` and replace `SELECT *` in `financeRouter.js:505` with explicit columns aliasing `document_number AS invoice_number, document_status AS status, parent_document_id AS parent_invoice_id`.

7. **`lib/schemaPreflight.js`**
   - **Existing:** Misparses `OR refund_request_id IS NOT NULL` (`079:642`) as `customer_credit_events.or` and ignores `ALTER TABLE ... RENAME TO` / `RENAME COLUMN`.
   - **Canonical:**
     - Skip SQL boolean/clause continuations (`AND`, `OR`, `NOT`, `LIKE`, `GENERATED`) inside `CREATE TABLE` body parsing.
     - Handle `ALTER TABLE [IF EXISTS] [public.]old RENAME TO new` (moving `tables` entry + updating `views` if applicable).
     - Handle `ALTER TABLE [IF EXISTS] [public.]tbl RENAME COLUMN old_col TO new_col`.
     - Handle `CREATE [OR REPLACE] VIEW` / `DROP VIEW` cleanly without falsely registering views as missing base-table columns.
   - **Verification:** `runSchemaPreflight({ client: db })` on DB-DEV returns `ok: true`, `missingColumns: []`, `missingTables: []`, while a synthetic test with a genuinely dropped/missing column still fails closed (`ok: false`).

8. **Rollback Considerations**
   - All changes are application-layer and preflight-parser changes on an isolated feature branch (`feat/finance-canonical-billing-remediation`). Zero DB migrations or DDL changes are required, so rollback is a clean Git revert on the feature branch with zero schema/data risk.
