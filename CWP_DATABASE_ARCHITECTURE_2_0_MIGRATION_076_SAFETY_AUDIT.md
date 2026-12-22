# CWP Database Architecture 2.0 — Migration 076 Safety Audit

**Document ID:** `CWP_DATABASE_ARCHITECTURE_2_0_MIGRATION_076_SAFETY_AUDIT`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**File Audited:** [migrations/076_canonical_v2_reconciliation.sql](file:///d:/cwp%20customer%20data%20app/migrations/076_canonical_v2_reconciliation.sql)

---

## 1. Destructive & Structural Operations Review

1. **Dropped Legacy Columns (`DROP COLUMN IF EXISTS`):**
   - `route_stops.subscription_id`, `route_stops.subscription_vehicle_id`, `service_jobs.package_id`, `staff.staff_type_id`, `packages.vehicle_segment_id`.
   - Verified zero repository SQL dependencies remain on any of these 5 columns.
2. **Dropped Tables (`DROP TABLE IF EXISTS ... CASCADE`):**
   - `16` retired `LEGACY_ACTIVE_DEPENDENCY` tables + `12` retired `LEGACY_UNUSED_CANDIDATE` tables = `28` tables.
   - `staff_attendance_locations` is **not** dropped (retained for `staffAttendanceRepo.js` and `staff_attendance_logs.location_id` FK).
3. **Duplicate Primary-Location Normalization:**
   - Before `CREATE UNIQUE INDEX IF NOT EXISTS uq_locations_one_primary`, a CTE (`ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY created_at ASC, id ASC)`) demotes duplicate `is_primary = TRUE` rows (`rn > 1`) to `FALSE`.
   - On a blank database (0 rows), `0` rows are updated; on existing databases with legacy duplicate primaries, the earliest primary is preserved deterministically.
4. **Transaction Boundaries & Repeat-Execution:**
   - Wrapped in `BEGIN; ... COMMIT;` — any failure rolls back atomically.
   - All `DROP COLUMN IF EXISTS`, `DROP TABLE IF EXISTS`, `CREATE UNIQUE INDEX IF NOT EXISTS`, and `DO $$ IF NOT EXISTS ... uq_zones_city_code` statements are idempotent.
5. **Schema Equivalence:**
   - Verified 0 diffs between fresh-install (`000`->`076`) and upgrade (`075`->`076`) across all `117` tables, `1` view, `1,822` constraints, `365` indexes, `6` sequences, `44` functions, and `14` triggers.
6. **Historical Integrity:** `000`–`075` remain completely unmodified.
