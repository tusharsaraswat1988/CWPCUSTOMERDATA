# CWP — Track B: Payroll Work Attribution Migration Architecture Plan

**Design Date:** 24 December 2026  
**Branch:** `feat/finance-canonical-billing-remediation` (`211e7bb`)  
**Mode:** Read-Only Architecture Design (No payroll files modified, no migrations created or executed)

---

## 1. Required Database Objects (Verified from `db/repositories/workforcePayrollPgRepo.js`)

`workforcePayrollPgRepo.js` (preserved uncommitted working-tree diff) depends on 3 objects absent from `migrations/000`–`088`:

1. **Table `public.payroll_work_attributions`** (`L1150–1156`):
   - Columns used: `id` (UUID PK), `payroll_run_id` (UUID FK → `payroll_runs`), `payroll_item_id` (UUID FK → `payroll_items`), `staff_id` (UUID FK → `staff`), `source_table` (`VARCHAR(64)`), `source_record_id` (`UUID`), `amount` (`NUMERIC(12,2)`), `status` (`VARCHAR(24)`: `'active'`, `'finalized'`, `'voided'`), `finalized_at` (`TIMESTAMPTZ`), `voided_at` (`TIMESTAMPTZ`), `void_reason` (`TEXT`), `created_at` (`TIMESTAMPTZ`).
   - **Critical Constraint:** Partial unique index on `(source_table, source_record_id) WHERE status IN ('active', 'finalized')` — required so duplicate attribution raises PostgreSQL `23505`, which `insertAttributionRow` (`L1156`) catches and maps to `409 WORK_ALREADY_ATTRIBUTED`.
2. **Function `public.fn_payroll_finalize_work_attributions(p_run_id UUID)`** (`L1626`):
   - Transitions `status = 'active'` → `'finalized'` (`finalized_at = CURRENT_TIMESTAMP`) for `payroll_run_id = p_run_id` inside the `finalize` transaction.
3. **Function `public.fn_payroll_void_work_attributions(p_run_id UUID, p_reason TEXT)`** (`L934, L1628`):
   - Called during `recalculate` (`p_reason = 'recalculate'`) and `reverse` (`p_reason = 'reverse'`).
   - Transitions `status = 'voided'`, `voided_at = CURRENT_TIMESTAMP`, `void_reason = p_reason` for `payroll_run_id = p_run_id`:
     - On `'recalculate'`: voids only `status = 'active'` (never finalized rows).
     - On `'reverse'`: voids `status IN ('active', 'finalized')` so reversed run work can be cleanly re-attributed in a future run.

---

## 2. Proposed Migration SQL (`migrations/089_payroll_work_attributions.sql` — Numbering Subject to Owner Sequencing with Push Migration)

```sql
BEGIN;

CREATE TABLE IF NOT EXISTS public.payroll_work_attributions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payroll_run_id UUID NOT NULL REFERENCES public.payroll_runs(id) ON DELETE RESTRICT,
  payroll_item_id UUID NOT NULL REFERENCES public.payroll_items(id) ON DELETE RESTRICT,
  staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  source_table VARCHAR(64) NOT NULL,
  source_record_id UUID NOT NULL,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  status VARCHAR(24) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'finalized', 'voided')),
  finalized_at TIMESTAMPTZ NULL,
  voided_at TIMESTAMPTZ NULL,
  void_reason TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_payroll_work_attributions_active_source
  ON public.payroll_work_attributions (source_table, source_record_id)
  WHERE status IN ('active', 'finalized');

CREATE INDEX IF NOT EXISTS ix_payroll_work_attributions_run_status
  ON public.payroll_work_attributions (payroll_run_id, status);

CREATE OR REPLACE FUNCTION public.fn_payroll_finalize_work_attributions(p_run_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE public.payroll_work_attributions
     SET status = 'finalized',
         finalized_at = CURRENT_TIMESTAMP
   WHERE payroll_run_id = p_run_id
     AND status = 'active';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_payroll_void_work_attributions(p_run_id UUID, p_reason TEXT DEFAULT 'recalculate')
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE public.payroll_work_attributions
     SET status = 'voided',
         voided_at = CURRENT_TIMESTAMP,
         void_reason = p_reason
   WHERE payroll_run_id = p_run_id
     AND (
       status = 'active'
       OR (p_reason = 'reverse' AND status = 'finalized')
     );
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

COMMIT;
```

---

## 3. Dependency Map, Rollback & Test Plan

- **Transaction Boundaries:** All `insertAttributionRow`, `fn_payroll_finalize_work_attributions`, and `fn_payroll_void_work_attributions` calls execute inside `withTransaction` in `workforcePayrollPgRepo.js`, alongside `payroll_items` and `payroll_audit_events`.
- **Rollback Considerations:** Dropping `payroll_work_attributions` after production runs would lose audit linkage of which `service_jobs` / `daily_jobs` were paid in each run; any post-deploy fix must be **forward-only** (never `DROP TABLE` in production).
- **Required Verification (When Authorized on DB-DEV):**
  1. `migrate.js` applies migration cleanly via `DB_DEV_DATABASE_URL_UNPOOLED`.
  2. `test_phase1c_migration_safety.js` passes (`repoReferencedTablesMissingInMigrations === []`).
  3. `test_p0_payroll_financial_integrity.js` passes against `TEST_DATABASE_URL` (DB-DEV), proving `23505` → `409 WORK_ALREADY_ATTRIBUTED`, `recalculate` voiding, `finalize`, and `reverse` re-attribution.

**STOPPED — Awaiting owner authorization before creating or executing any payroll migration.**
