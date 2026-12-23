# CWP Database Architecture 2.0 — Fresh Install Verification

**Document ID:** `CWP_DATABASE_ARCHITECTURE_2_0_FRESH_INSTALL_VERIFICATION`  
**Date (`Asia/Kolkata`):** 2026-12-22  
**Disposable Test Database:** `cwp_v2_blank_audit` on verified DB-DEV host (`ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech`, PostgreSQL 18.7) — dropped immediately after audit.

---

## 1. Fresh-Install Provisioning Sequence

1. Created empty database `cwp_v2_blank_audit` (`CREATE DATABASE cwp_v2_blank_audit`).
2. Executed `runMigration({ source: 'cli_migrate' })` ([migrations/migrate.js](file:///d:/cwp%20customer%20data%20app/migrations/migrate.js)):
   - Executed `000_baseline.sql` (`durationMs: 6363`).
   - Pre-recorded `000`–`066` in `meta.schema_migrations`.
   - Executed `067` through `076_canonical_v2_reconciliation.sql` sequentially in transactions.
   - Executed `syncSequences()`.
3. Executed repeat-run `runMigration({ source: 'cli_migrate' })`:
   - `appliedCount: 0`, `verifiedCount: 45`, `sequencesSynced: false` (idempotent).
4. Executed `db.readinessCheck()`:
   - `healthy: true`, `schemaReady: true`, `appliedMigrationCount: 46`, `expectedMigrationCount: 46`, `pendingMigrationCount: 0`, `checksumErrorCount: 0`, `missingTableCount: 0`, `missingColumnCount: 0`.

---

## 2. Normalized Schema Equivalence (Fresh Blank DB vs Upgraded DB-DEV)

| Dimension | DB-DEV (`neondb`, upgraded `075`->`076`) | Fresh Blank DB (`cwp_v2_blank_audit`, `000`->`076`) | Diff (`onlyInDev` / `onlyInBlank`) |
|---|---:|---:|---|
| `public` Base Tables | 117 | 117 | **0 / 0** |
| `public` Views | 1 | 1 | **0 / 0** |
| Columns (`table.col:type:nullable`) | All matched | All matched | **0 / 0** |
| Constraints | 1,822 | 1,822 | **0 / 0** |
| Indexes | 365 | 365 | **0 / 0** |
| Sequences | 6 | 6 | **0 / 0** |
| Functions | 44 | 44 | **0 / 0** |
| Triggers | 14 | 14 | **0 / 0** |
| `meta.schema_migrations` (`version:checksum`) | 46 | 46 | **0 / 0** |

---

## 3. Representative Workflow Smoke Test on Fresh Blank DB

- Inserted `business_units` -> `cities` -> `customers` -> `service_locations` -> `vehicles` -> `services` -> `bookings` -> `staff_designations` (`cleaner`) -> `staff` -> `routes` -> `route_stops` cleanly.
- Verified `uq_locations_one_primary` and `uq_route_stops_active_vehicle` reject duplicate active primary locations and duplicate active route stops with PostgreSQL `23505`.
- **Operational Note Caught:** `staff.designation_id` defaults to `'cleaner'` with FK `fk_staff_designation -> staff_designations(id)`, so `staff_designations` (`cleaner`) must be seeded during operational initialization before creating `staff` rows.
