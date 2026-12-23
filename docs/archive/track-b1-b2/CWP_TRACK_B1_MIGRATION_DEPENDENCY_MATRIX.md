# CWP Track B1 — Migration Dependency Matrix (049–056)

**Document ID:** `CWP_TRACK_B1_MIGRATION_DEPENDENCY_MATRIX`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Execution Status:** **NOT EXECUTED** (schema-only; no DDL/DML run in Track B1).

---

| Migration | Dependencies | Destructive Ops? | Primary Tables / Columns Added | Recovery Strategy | Affected PG Adapter |
|---|---|---|---|---|---|
| `049_reconcile_baseline_columns.sql` | `001`–`048` | **None** (`ADD COLUMN IF NOT EXISTS`) | Reconciles `service_jobs`, `customers` | Forward-only additive | Baseline existing repos |
| `050_phase2_platform_foundation.sql` | `049` | **None** | `cities`, `zones`, `user_city_access`, `user_zone_access`, `auth_rate_limits`, `job_execution_logs`, `idempotency_keys`, `domain_outbox_events` | Forward-only additive; verify existing `customers`/`staff`/`routes` rows | `orgAccessRepo`, `authRateLimitsRepo`, `outboxRepo` |
| `051_phase2_crm_and_constraints.sql` | `049`–`050` | **None** | `leads`, additive columns on `customers`, `vehicles`, `solar_installations` | Forward-only additive | `crmService` / existing CRM repos |
| `052_phase3_catalogue_pricing_entitlements.sql` | `049`–`051` | **None** | `service_versions`, `package_versions`, `addon_versions`, `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger` | Reuses dormant prod SEE tables via `IF NOT EXISTS` | `catalogueEntitlementsPgRepo.js` |
| `053_phase4_booking_calendar_slots.sql` | `049`–`052` | **None** | `operating_hours`, `operational_closures`, `slot_reservations`, `work_occurrences`, `work_assignments`, `carry_forward_obligations`, additive `bookings` cols | Forward-only additive; `bookings` backcompat preserved | `bookingCalendarPgRepo.js` |
| `054_phase5_contract_management.sql` | `049`–`053` | **None** | `contracts`, `contract_staff_assignments`, `contract_amendments`, `contract_events`, `solar_inspection_records`, FK cols on `bookings`/`work_occurrences` | Preserves legacy `subscriptions` & `subscription_vehicles` intact | `contractsPgRepo.js` |
| `055_phase6_financial_gst_receivables.sql` | `049`–`054` | **None** | `financial_ledger_entries`, `gst_tax_policies`, `invoices`, `invoice_lines`, `refund_requests`, `write_off_records`, additive `payment_allocations` cols | Reuses Phase 1A/1B `payments`/`payment_allocations`; `tax_enabled = FALSE` default | `financeGstPgRepo.js` |
| `056_phase7_workforce_attendance_payroll.sql` | `049`–`055` | **None** | `designations`, `staff_employment_periods`, `staff_kyc_documents`, `shift_definitions`, `leave_types`, `leave_requests`, `staff_compensation_configs`, `payroll_runs`, `payroll_items` (2 partial unique indexes), `staff_advances`, `salary_settlements`, `payroll_audit_events` | Forward-only additive; duplicate payout prevention via partial unique indexes | `workforcePayrollPgRepo.js` |

**Referenced Existing Reports:** `docs/architecture/CWP_PRODUCTION_SCHEMA_COMPARISON_REPORT.md`, `CWP_PRODUCTION_SCHEMA_DIFFERENCE_REGISTER.md`, `CWP_PRODUCTION_MIGRATION_READINESS_PLAN.md`.
