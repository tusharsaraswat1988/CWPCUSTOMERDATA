# CWP — Payroll Attribution Migration Report (Track B)

**Date:** 24 December 2026  
**Branch:** `feat/finance-canonical-billing-remediation`  
**Target Database:** DB-DEV only (`ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` unpooled, `neondb`)

## 1. Migration Implemented & Executed
- **File:** [migrations/090_payroll_work_attributions.sql](file:///d:/cwp%20customer%20data%20app/migrations/090_payroll_work_attributions.sql) *(numbered `090` because `089_attendance_rejected_status.sql` already existed untracked in the working tree)*
- **Objects Created / Verified:**
  1. `public.payroll_work_attributions` (`id UUID PK`, `payroll_run_id`, `payroll_item_id`, `staff_id`, `source_table`, `source_record_id`, `amount`, `status CHECK ('active','finalized','voided')`, `created_at`, `finalized_at`, `voided_at`)
  2. `ux_payroll_work_attributions_active_source` partial unique index `(source_table, source_record_id) WHERE status IN ('active', 'finalized')`
  3. `ix_payroll_work_attributions_run_status` index `(payroll_run_id, status)`
  4. `public.fn_payroll_finalize_work_attributions(p_payroll_run_id UUID)` (`SECURITY DEFINER`, `SET search_path TO 'pg_catalog', 'public'`)
  5. `public.fn_payroll_void_work_attributions(p_payroll_run_id UUID, p_expected_mode TEXT)` (`SECURITY DEFINER`, `SET search_path TO 'pg_catalog', 'public'`)

## 2. DB-DEV Execution Evidence
- Ran `migrations/migrate.js` against `DB_DEV_DATABASE_URL_UNPOOLED` (`ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech`):
  - `089_attendance_rejected_status.sql` (`2e8ec3c44c0a`) applied (603ms)
  - `090_payroll_work_attributions.sql` (`efd256ae9718`) applied (438ms)
  - Summary: `appliedCount: 1, verifiedCount: 58, historicalExceptionCount: 0, sequencesSynced: true`
- Final `db.readinessCheck()` on DB-DEV:
  - `{"healthy":true,"schemaReady":true,"appliedMigrationCount":60,"expectedMigrationCount":60,"pendingMigrationCount":0,"checksumErrorCount":0,"missingTableCount":0,"missingColumnCount":0}`

## 3. Rollback Strategy
Forward-only migration. Dropping `payroll_work_attributions` after runs are finalized would destroy work-to-payroll audit linkage; any future adjustments must be additive forward migrations.

## 4. Verification Results
- **`node tests/test_p0_payroll_financial_integrity.js` (against DB-DEV `TEST_DATABASE_URL`):** **ALL P0 PAYROLL FINANCIAL INTEGRITY TESTS PASSED (7 checks)** (`FIN-01`, `FIN-04`, `FIN-06`, rollback, cross-BU isolation).
- **`node --env-file=.env tests/test_d17_rbac_and_payroll_attribution_migration.js`:** **PASS (5/5)** (Track B.1 `23505` duplicate rejection, Track B.2 `fn_payroll_finalize_work_attributions` status guard + atomic finalization, Track B.3 `fn_payroll_void_work_attributions` recalculate void + re-attribution).
- **`node tests/test_phase1c_migration_safety.js`:** **PASS (11/11)** (`schemaPreflight` also updated in [lib/schemaPreflight.js](file:///d:/cwp%20customer%20data%20app/lib/schemaPreflight.js) to track `CREATE FUNCTION`).
- **`node tests/test_track_b1_pg_adapters.js`:** **PASS (6/6)**
- **`node tests/test_b9_6_workflow_assurance.js`:** **PASS (3/3)**
- **`node --env-file=.env tests/test_finance_canonical_billing_remediation.js`:** **PASS (6/6)**
