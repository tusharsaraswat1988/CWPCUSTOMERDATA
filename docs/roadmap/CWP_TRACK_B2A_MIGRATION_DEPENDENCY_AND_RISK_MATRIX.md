# CWP Track B2A — Migration Dependency & Risk Matrix (049–056)

**Document ID:** `CWP_TRACK_B2A_MIGRATION_DEPENDENCY_AND_RISK_MATRIX`  
**Date (`Asia/Kolkata`):** `2026-12-16`

---

## 1. Exact Execution Order, Checksums & Dependencies

| Order | File | SHA-256 (Raw) | Depends On | Key Objects Created / Altered |
|---|---|---|---|---|
| 1 | `049_reconcile_baseline_columns.sql` | `c8ff677224825fddf028309ef569d7103d81169d8458d11f7bca7b5daf9cc135` | `001`–`048` | `service_jobs.scheduled_time`, `customers.source_row_index` |
| 2 | `050_phase2_platform_foundation.sql` | `468cdcfd9eaf3c6d23d55c7210de8beb4be3ad7519b0b332538d8b408b5e8e5a` | `049`, `business_units`, `admin_users` | `cities`, `zones`, `user_city_access`, `user_zone_access`, scope cols on `customers`/`service_locations`/`staff`/`routes`, `auth_rate_limits`, `job_execution_logs`, `idempotency_keys`, `domain_outbox_events` |
| 3 | `051_phase2_crm_and_constraints.sql` | `af21f8a46cad07fc51dcdeede701a7663bf14f37f0aa28d1df7fc1682b27abc3` | `050` | `leads`, customer merge cols, `NOT VALID` checks on `vehicles` & `solar_installations` |
| 4 | `052_phase3_catalogue_pricing_entitlements.sql` | `4a81149a52954c7e32da08c6b45e7a8292c6772b6057a5df206e2759b6b08b20` | `049`–`051`, `services`, `packages`, `addons` | `service_versions`, `package_versions`, `addon_versions`, `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger` |
| 5 | `053_phase4_booking_calendar_slots.sql` | `76e8facacab6d8ae5147841b9a9000a918df7f614f6f0d9a10878c5d4fb6b15e` | `049`–`052`, `bookings`, `staff` | `operating_hours`, `operational_closures`, `slot_reservations`, `work_occurrences`, `work_assignments`, `carry_forward_obligations`, additive `bookings` cols |
| 6 | `054_phase5_contract_management.sql` | `3190dd7fd16e8aec2984c6b9af0a98881ff1d6163b3b7c9a7f251034f498b66e` | `049`–`053` | `contracts`, `contract_staff_assignments`, `contract_amendments`, `contract_events`, `solar_inspection_records`, `contract_id` on `bookings` & `work_occurrences` |
| 7 | `055_phase6_financial_gst_receivables.sql` | `933064d513d0318fa474c1dd8fa472d9b573decf1a2fe548d9124af1996d1d9c` | `049`–`054`, `payments`, `payment_allocations` | `financial_ledger_entries`, `gst_tax_policies`, `invoices`, `invoice_lines`, `refund_requests`, `write_off_records`, additive `payment_allocations` cols |
| 8 | `056_phase7_workforce_attendance_payroll.sql` | `2fce718ac7d67a5ac61d76d4e22c84325c915210c3b88dedb3e1dcfd817165ad` | `049`–`055`, `staff`, `staff_attendance_logs`, `receiving_accounts` | `designations`, `staff_employment_periods`, `staff_kyc_documents`, `shift_definitions`, `leave_types`, `leave_requests`, `staff_compensation_configs`, `payroll_runs`, `payroll_items` (2 partial unique indexes), `staff_advances`, `salary_settlements`, `payroll_audit_events` |

---

## 2. Risk & Compatibility Assessment

| Risk Area | Affected Migration(s) | Finding & Mitigation |
|---|---|---|
| **Historical Checksum Drift** | `001`, `033` (blocks `migrate.js`) | `migrate.js` fails closed unless `allowHistoricalDrift` is explicitly enabled for the staging run. |
| **Dormant Prod Tables (`IF NOT EXISTS` No-Op)** | `052` (`purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger`) | Production already has these 3 tables from `002`–`032` with active immutability triggers. Verify exact column parity on staging (`sale_reference`, `idempotency_key`, `business_unit_id`, `city_id`) before wiring `catalogueEntitlementsPgRepo.js`. |
| **Duplicate / Null Data Risks** | `050` (`cities`/`zones`), `056` (`uq_staff_bu_code_active`) | `056` creates `uq_staff_bu_code_active` on `(business_unit_id, UPPER(staff_code)) WHERE business_unit_id IS NOT NULL AND active = TRUE`. Currently prod `staff.business_unit_id` is nullable; verify no duplicate `(business_unit_id, UPPER(staff_code))` before/during backfill. |
| **49 Null-BU & 2 Drifted Bookings** | `053`–`055` | `053`–`055` do NOT force `NOT NULL` on existing `bookings.business_unit_id`, so DDL will not fail. `VNS-HQ` backfill + `-₹300` reconciliation remain required before strict BU enforcement. |
| **Table-Rewrite / Lock Risk** | `049`–`056` | Low risk on current small row counts (PG 18.7 instant `ADD COLUMN ... DEFAULT` for non-volatile defaults; `051` uses `NOT VALID` constraints). Still execute inside staging maintenance window. |
| **Destructive Operations** | `049`–`056` | **Zero** `DROP TABLE`, `DROP COLUMN`, or `TRUNCATE`. Legacy `subscriptions` & `subscription_vehicles` (`19` rows) remain untouched. |
| **Rollback Strategy** | `049`–`056` | Every migration is wrapped in `BEGIN; ... COMMIT;`. If any single migration fails, PostgreSQL rolls back that file atomically. For post-commit recovery on Neon staging, **drop/re-branch the Neon staging clone** from production snapshot (zero manual destructive `DROP` scripts needed). |
