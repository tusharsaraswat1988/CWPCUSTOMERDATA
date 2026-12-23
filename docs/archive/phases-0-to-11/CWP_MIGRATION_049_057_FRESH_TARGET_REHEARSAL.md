# CWP Migration 049–057 Fresh Target Rehearsal (Phase C)

**Document ID:** `CWP_MIGRATION_049_057_FRESH_TARGET_REHEARSAL`  
**Executed At (UTC):** `2026-12-16T12:18:47Z` – `2026-12-16T12:18:53Z`  
**Target:** `ep-delicate-lab-bilnie07.c-5.ap-southeast-1.aws.neon.tech` / `cwp_rehearsal_staging`  
**Status:** **`PASS_WITH_OPERATIONAL_FINDINGS`**

---

## 1. Operational Findings Discovered During Real Runner Execution

1. **`startupSafety.js` `neondb` Production Classification:** Running `node migrations/migrate.js` from a local machine against any database named `neondb` is blocked (`BLOCKED_PRODUCTION_TARGET`) unless `RAILWAY_ENVIRONMENT` + `NODE_ENV=production` are set. Creating `cwp_rehearsal_staging` on the isolated Neon project allowed `migrate.js` to run natively as `LOCAL_CLI` (`DEVELOPMENT`).
2. **Historical Checksum Drift on `001` & `033` (and CRLF/LF on `034`–`048`):** Default `node migrations/migrate.js` (`allowHistoricalDrift = false`) failed with `MIGRATION_CHECKSUM_MISMATCH` on `001_brd_schema.sql` (`recorded=32887c02...`, `local_raw=80f676ed...`, `local_norm=e4b63dc9...`). Running `runMigration({ allowHistoricalDrift: true })` preserved all historical checksums in `meta.schema_migrations` without overwriting them and executed `049`–`057` cleanly.
3. **Missing `002`–`032` Files:** Only `001` and `033`–`057` exist in `migrations/`; `002`–`032` exist in `meta.schema_migrations` from pre-BRD history and were preserved untouched.

---

## 2. Sequential Migration Execution (`049`–`057`)

| Version | File | Applied At (UTC) | SHA-256 Checksum (prefix) | Status | Key Objects / Changes |
|---|---|---|---|---|---|
| `049` | `049_reconcile_baseline_columns.sql` | `2026-12-16T12:18:47.291Z` | `c8ff67722482` | **PASS** | Idempotent `ADD COLUMN IF NOT EXISTS` (`service_jobs.scheduled_time`, `customers.source_row_index`) |
| `050` | `050_phase2_platform_foundation.sql` | `2026-12-16T12:18:48.793Z` | `706062ab93a1` | **PASS** | `cities`, `zones`, `user_city_access`, `user_zone_access`, `auth_rate_limits`, `job_execution_logs`, `idempotency_keys`, `domain_outbox_events`, scope columns |
| `051` | `051_phase2_crm_and_constraints.sql` | `2026-12-16T12:18:49.192Z` | `af21f8a46cad` | **PASS** | `leads`, customer merge columns, `NOT VALID` constraints (`chk_vehicles_reg_nonempty`, `chk_solar_panel_positive`) |
| `052` | `052_phase3_catalogue_pricing_entitlements.sql` | `2026-12-16T12:18:49.700Z` | `4a81149a5295` | **PASS** | `service_versions`, `package_versions`, `addon_versions`, `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger` |
| `053` | `053_phase4_booking_calendar_slots.sql` | `2026-12-16T12:18:50.120Z` | `76e8facacab6` | **PASS** | `operating_hours`, `operational_closures`, `slot_reservations`, `work_occurrences`, `work_assignments`, `carry_forward_obligations`, booking lifecycle cols |
| `054` | `054_phase5_contract_management.sql` | `2026-12-16T12:18:50.849Z` | `3190dd7fd16e` | **PASS** | `contracts`, `contract_staff_assignments`, `contract_amendments`, `contract_events`, `solar_inspection_records` |
| `055` | `055_phase6_financial_gst_receivables.sql` | `2026-12-16T12:18:51.648Z` | `933064d513d0` | **PASS** | `financial_ledger_entries`, `gst_tax_policies`, `invoices`, `invoice_lines`, `refund_requests`, `write_off_records` |
| `056` | `056_phase7_workforce_attendance_payroll.sql` | `2026-12-16T12:18:52.428Z` | `2fce718ac7d6` | **PASS** | `designations`, `staff_employment_periods`, `staff_kyc_documents`, `shift_definitions`, leave/attendance/payroll tables |
| `057` | `057_reconcile_dormant_052_columns.sql` | `2026-12-16T12:18:52.821Z` | `610faa65d465` | **PASS** | Reconciles dormant `service_versions` (preserving 2 rows), `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger` |

---

## 3. Post-057 Verification Summary

- **Base Tables:** `138` (`public: 128`, `neon_auth: 9`, `meta: 1`) — matches development baseline (`GATE-01`).
- **Migrations Recorded:** `57` (`001`–`057`).
- **Invalid Indexes:** `0`.
- **Unvalidated Constraints:** `2` (`chk_solar_panel_positive`, `chk_vehicles_reg_nonempty` — intentionally `NOT VALID` in `051`).
- **Triggers:** `8` (all intact).
- **Historical Data Integrity:** `bookings = 49` (`total: ₹67,800.00`, `paid: ₹0.00`, `due: ₹68,100.00`), `audit_logs = 132` — **0 unintended changes**.
