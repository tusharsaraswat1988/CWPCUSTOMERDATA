# CWP New Neon Migration Readiness Report (049–056)

**Document ID:** `CWP_NEW_NEON_MIGRATION_READINESS`  
**Date (`Asia/Kolkata`):** `2026-12-16 16:32 +05:30`  
**Target Database:** `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`, Development Clone)  
**Overall Readiness:** **PASS** (with `MIGRATION_ALLOW_HISTORICAL_DRIFT=true` and `052` dormant-table column reconciliation noted)

---

## 1. Historical Migration Drift & Missing Files (`001`–`048`)

Inspection of `meta.schema_migrations` (48 applied rows) against `migrations/*.sql`:

| Range | Finding | Root Cause | Handling |
|---|---|---|---|
| `001` | Hard checksum drift (`001_initial_cwp_customer_db_schema.sql` recorded `32887c02ef07` vs local `001_brd_schema.sql`) | Consolidated BRD schema replaced initial schema file | Preserve `meta.schema_migrations` row; pass `MIGRATION_ALLOW_HISTORICAL_DRIFT=true` |
| `002`–`032` | 31 files missing from `migrations/` | Pre-BRD incremental migrations consolidated into `001`/`033` | Preserve `meta.schema_migrations` rows `002`–`032` untouched |
| `033` | Hard checksum drift (`5098e6593840` vs local `e594c5b59d30`) | Consolidated upgrade file modified after initial prod run | Preserve `meta.schema_migrations` row; pass `MIGRATION_ALLOW_HISTORICAL_DRIFT=true` |
| `034`–`048` | CRLF vs LF line-ending difference only (`normalizedChecksum` matches 100%) | Windows checkout CRLF | `migrate.js` automatically accepts `normalized_match` with warning |

---

## 2. Per-Migration Readiness Review (`049`–`056`)

| Migration | Pre-existing Objects | Idempotent? | Assumes Empty Schema? | Conflicts with Restored Schema? | Needs Data Backfill? | Historical Data Impact | Owner Decision Required? | Safe Recovery Strategy |
|---|---|---|---|---|---|---|---|---|
| **049** (`049_reconcile_baseline_columns.sql`) | `service_jobs.scheduled_time`, `customers.source_row_index` already exist | Yes (`ADD COLUMN IF NOT EXISTS`) | No | None (exact type match) | No | None (no-op) | No | Transactional DDL; rollback on error |
| **050** (`050_phase2_platform_foundation.sql`) | `cities`, `zones` exist (dormant); others new | Yes (`IF NOT EXISTS` + `ALTER TABLE ADD COLUMN IF NOT EXISTS` for `cities`/`zones`) | No | None | Optional (`VNS-HQ` city/zone scope backfill for legacy rows) | None (all new scope columns nullable) | No for DDL; yes if enforcing strict non-null BU later | Single `BEGIN...COMMIT` transaction |
| **051** (`051_phase2_crm_and_constraints.sql`) | None (`leads` is new) | Yes (`IF NOT EXISTS`, `DO $$` guard on constraints) | No | None | No | None (`NOT VALID` constraints do not rewrite/fail on legacy rows) | No | Single `BEGIN...COMMIT` transaction |
| **052** (`052_phase3_catalogue_pricing_entitlements.sql`) | `service_versions` (2 rows), `purchase_snapshots` (0 rows), `entitlement_accounts` (0 rows), `entitlement_ledger` (0 rows) pre-exist from SEE (`025`–`031`) | Yes (`IF NOT EXISTS`) | **Partially** — `CREATE TABLE IF NOT EXISTS` skips creating `052`-named columns on the 4 pre-existing tables | **Schema alignment needed**: `service_versions` uses `version`/`snapshot` instead of `version_number`/`pricing_json`; `purchase_snapshots` lacks `package_version_id`/`pricing_snapshot`/`business_unit_id`/`city_id`; `entitlement_accounts` lacks `asset_id`; `entitlement_ledger` uses `entry_type` instead of `event_type`/`work_occurrence_id` | No (0 rows in `purchase_snapshots`/`entitlement_*`; 2 rows in `service_versions` preserved) | None (preserves existing 2 `service_versions` rows) | No for additive column alignment | Run `052` + additive `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` reconciliation so `catalogueEntitlementsPgRepo.js` has all expected columns |
| **053** (`053_phase4_booking_calendar_slots.sql`) | None | Yes (`IF NOT EXISTS`) | No | None (`49/49` bookings have `business_unit_id IS NULL`, allowed) | Optional (`operating_hours` default seed) | None | No | Single `BEGIN...COMMIT` transaction |
| **054** (`054_phase5_contract_management.sql`) | None (preserves `subscriptions` & `subscription_vehicles`) | Yes (`IF NOT EXISTS`) | No | None | No | None | No | Single `BEGIN...COMMIT` transaction |
| **055** (`055_phase6_financial_gst_receivables.sql`) | None (preserves `payments`, `payment_allocations`, `receiving_accounts`) | Yes (`IF NOT EXISTS`) | No | None | No | None (preserves ₹300 booking discrepancy untouched) | No (GST policy defaults remain configurable) | Single `BEGIN...COMMIT` transaction |
| **056** (`056_phase7_workforce_attendance_payroll.sql`) | None (preserves `staff`, `staff_auth`, `staff_attendance_logs`, `staff_attendance_locations`) | Yes (`IF NOT EXISTS`) | No | None | Optional (default `designations` / `shift_definitions`) | None | No for DDL (D-09 policies already documented) | Single `BEGIN...COMMIT` transaction |

---

## 3. Execution Decision

- **Authorized Target:** New Neon development database (`ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech`) ONLY.
- **Forbidden Targets:** Original production source (`ep-gentle-flower-aoym4u09`) and Railway production remain untouched.
- **Action:** Execute `049`–`056` via `migrations/migrate.js` with `MIGRATION_ALLOW_HISTORICAL_DRIFT=true` on the new Neon dev DB, then verify all created objects and add additive column reconciliation for the 4 pre-existing `052` tables.
