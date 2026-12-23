# CWP — Payroll Migration 090 Security Review

**Audit Date:** 24 December 2026  
**Migration:** [migrations/090_payroll_work_attributions.sql](file:///d:/cwp%20customer%20data%20app/migrations/090_payroll_work_attributions.sql) (`efd256ae9718`)  
**Target:** DB-DEV (`ep-weathered-frost-bi6gwflo`)

---

## 1. Function Ownership, `SECURITY DEFINER`, `search_path` & `EXECUTE` Privileges
Verified via `pg_proc` and `information_schema.routine_privileges` on DB-DEV:
- `public.fn_payroll_finalize_work_attributions(p_payroll_run_id uuid)`:
  - **Owner:** `neondb_owner`
  - **`SECURITY DEFINER`:** `true` (`prosecdef: true`)
  - **`search_path`:** Fixed `["search_path=pg_catalog, public"]` (prevents search_path hijacking)
  - **`EXECUTE` grants in `routine_privileges`:** `neondb_owner` *(Note: PostgreSQL grants `EXECUTE` to `PUBLIC` by default unless `REVOKE ALL ON FUNCTION ... FROM PUBLIC` is explicitly executed; low-risk in single-role app connections, but explicit `REVOKE ... FROM PUBLIC` is recommended for future hardening).*
- `public.fn_payroll_void_work_attributions(p_payroll_run_id uuid, p_expected_mode text)`:
  - **Owner:** `neondb_owner`, `SECURITY DEFINER: true`, `search_path=pg_catalog, public`, `EXECUTE` granted to `neondb_owner`.

## 2. Table, Constraints & Indexes (`public.payroll_work_attributions`)
Verified via `pg_constraint` & `pg_indexes` on DB-DEV:
- **Referential Integrity:**
  - `fk_pwa_item_run_staff`: Composite FK `(payroll_item_id, payroll_run_id, staff_id) REFERENCES payroll_items(id, payroll_run_id, staff_id) ON DELETE RESTRICT`
  - `payroll_work_attributions_payroll_run_id_fkey` (`ON DELETE RESTRICT`), `payroll_work_attributions_staff_id_fkey` (`ON DELETE RESTRICT`)
- **Lifecycle & Value Invariants:**
  - `payroll_work_attributions_status_check`: `status IN ('active', 'finalized', 'voided')`
  - `chk_pwa_lifecycle_timestamps`: Enforces `active` (`finalized_at IS NULL AND voided_at IS NULL`), `finalized` (`finalized_at IS NOT NULL AND voided_at IS NULL`), and `voided` (`finalized_at IS NULL AND voided_at IS NOT NULL`).
  - `payroll_work_attributions_source_table_check`: `source_table IN ('service_jobs', 'work_occurrences', 'dcc_daily_jobs')`
  - `payroll_work_attributions_amount_check`: `amount >= 0`
- **Duplicate Attribution & Concurrency Protection:**
  - Partial unique index `ux_payroll_work_attributions_active_source` (and pre-existing `uq_payroll_work_attr_locked`) on `(source_table, source_record_id) WHERE status IN ('active', 'finalized')` enforces database-level uniqueness under concurrent runs (`23505` → `409 WORK_ALREADY_ATTRIBUTED`).
  - *(Note: `090` created `ux_payroll_work_attributions_active_source` and `ix_payroll_work_attributions_run_status` alongside pre-existing identical `uq_payroll_work_attr_locked` and `idx_payroll_work_attr_run`; harmless, zero conflict.)*
- **State Transition & Settled-Run Immutability:**
  - `fn_payroll_finalize_work_attributions` locks `payroll_runs` (`FOR UPDATE`), requires `status IN ('approved', 'finalized')`, and atomically transitions `active` → `finalized`.
  - `fn_payroll_void_work_attributions` locks `payroll_runs` (`FOR UPDATE`), blocks voiding if `COALESCE(total_settled, 0) > 0` (`PAYROLL_ATTRIBUTION_IMMUTABLE`), requires `draft`/`calculated` for `'recalculate'` or `reversed` for `'reverse'`, and rejects unsupported modes.
- **Application Entry-Point Isolation:** `routes/v1/payrollRouter.js` enforces D-17 `workforce.payroll.*` permissions and `assertRunScope` BU/City isolation before invoking `workforcePayrollPgRepo.js`.
