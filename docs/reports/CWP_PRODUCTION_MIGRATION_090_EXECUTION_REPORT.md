# CWP — Production Migration 090 Execution Report

**Execution Date:** 24 December 2026  
**Migration Executed:** [migrations/090_payroll_work_attributions.sql](file:///d:/cwp%20customer%20data%20app/migrations/090_payroll_work_attributions.sql)  
**Target:** Neon Project `CWP DATA PRODUCTION`? **NO — Verified Active Production:** `CWP MINOR APP NEW PROD` (`dawn-lab-73463951`), branch `production` (`br-icy-cloud-biw470v6`), endpoint `ep-still-block-bifdmum1.c-5.ap-southeast-1.aws.neon.tech`, database `neondb`

---

## 1. Pre-Execution Gates (All 6 PASSED)

| Gate | Requirement | Verified Evidence |
|---|---|---|
| **1. Identity** | Confirm active Production DB target | `dawn-lab-73463951` (`ep-still-block-bifdmum1.c-5.ap-southeast-1.aws.neon.tech`, `neondb`). Confirmed `tiny-band-64812059` (`CWP DATA PRODUCTION`) is archived since `2026-12-21T10:08:12Z`. |
| **2. Backup** | Usable Neon backup/snapshot | Created branch **`backup-pre-mig090-20261224`** (`br-late-meadow-birb4sr9`, `parent_lsn: 0/3DE2930`), verified **`current_state: "ready"`**. |
| **3. Checksum** | Match `efd256ae9718` | Raw & LF-normalized SHA-256 = `efd256ae9718c53e76c7cf5347ff68080f3e9744bfc21bf1359cb5ead4ec14c9`. |
| **4. History** | Current migration state | `cnt: 58`, `max_ver: "088"` (`088_sync_staff_is_active.sql`). |
| **5. Not Applied** | Confirm `090` absent | `has_pwa: false`, `has_fn_fin: false`, `has_fn_void: false`. |
| **6. Prerequisites** | Required parent tables exist | `has_runs: true`, `has_items: true`, `has_staff: true`. |

---

## 2. Execution & Post-Execution Verification

- **Execution Result:** Applied atomically in **808 ms** inside `BEGIN` + `pg_advisory_xact_lock(742190, 1001)` + `INSERT INTO meta.schema_migrations (..., applied_by = 'owner_authorized_cli_migrate')` + `COMMIT`.
- **Note on Initial Attempt:** First attempt rolled back cleanly (`23502` on `meta.schema_migrations.applied_by NOT NULL`); second attempt included `applied_by` and committed atomically.
- **Migration History After Execution:** `cnt: 59`, latest rows: `088` (`f1a1003f4b7e...`), `090` (`efd256ae9718c53e76c7cf5347ff68080f3e9744bfc21bf1359cb5ead4ec14c9`). **`089_attendance_rejected_status.sql` was NOT executed.**
- **Table & Indexes Verified (`public.payroll_work_attributions`):**
  - `payroll_work_attributions_pkey` (UNIQUE on `id`)
  - `ux_payroll_work_attributions_active_source` (PARTIAL UNIQUE on `(source_table, source_record_id) WHERE status IN ('active', 'finalized')`)
  - `ix_payroll_work_attributions_run_status` (BTREE on `(payroll_run_id, status)`)
  - Foreign keys: `payroll_run_id`, `payroll_item_id`, `staff_id` (`ON DELETE RESTRICT`)
  - Check constraints: `amount >= 0`, `status IN ('active', 'finalized', 'voided')`
- **Functions Verified:**
  - `public.fn_payroll_finalize_work_attributions(p_payroll_run_id uuid)`: owner `neondb_owner`, `SECURITY DEFINER: true`, `search_path=pg_catalog, public`
  - `public.fn_payroll_void_work_attributions(p_payroll_run_id uuid, p_expected_mode text)`: owner `neondb_owner`, `SECURITY DEFINER: true`, `search_path=pg_catalog, public`
  - *Note (`RB-04` P2 hardening):* `PUBLIC` has default PostgreSQL `EXECUTE` grant; recommended to revoke in forward migration `091+`.

---

## 3. Production `/health` & Remaining Missing Columns

- Current deployed `main` (`e913645` / `279bd3c`) still runs the old `lib/schemaPreflight.js` parser and therefore continues to report **`missingColumns: 4`** (`invoices.invoice_number`, `invoices.status`, `invoices.parent_invoice_id`, and parser artifact `customer_credit_events.or`) until the reviewed release candidate (`fix/payroll-effective-date-safeguard`, `4ae4c92`) is deployed.

---

## 4. Strict Scope Confirmed

- **NOT executed:** Migration `089`, Railway deployment, `main` merge/push, Google Sheets modifications, or any other schema/data change.

**STOPPED — Awaiting owner authorization to proceed with merging/pushing the release candidate to `main` (triggering Railway auto-deploy).**
