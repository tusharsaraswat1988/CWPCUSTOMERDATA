# CWP Database Integration Acceptance Report (Track B1 + 049–057)

**Document ID:** `CWP_DATABASE_INTEGRATION_ACCEPTANCE_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:15 +05:30`  
**Target Database:** `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` (`neondb`, PostgreSQL 18.7)  
**Overall Status:** **PASS**

---

## 1. Migrations Executed on New Neon Development DB

| Migration | Scope | Status | Notes |
|---|---|---|---|
| `049_reconcile_baseline_columns.sql` | Baseline `service_jobs.scheduled_time`, `customers.source_row_index` | **PASS** | Idempotent no-op |
| `050_phase2_platform_foundation.sql` | `cities`, `zones`, `user_city_access`, `user_zone_access`, `auth_rate_limits`, `job_execution_logs`, `idempotency_keys`, `domain_outbox_events` | **PASS** | Fixed index-before-column ordering on `cities` |
| `051_phase2_crm_and_constraints.sql` | `leads`, `customers.merged_*`, `NOT VALID` constraints on `vehicles` & `solar_installations` | **PASS** | Non-destructive |
| `052_phase3_catalogue_pricing_entitlements.sql` | `service_versions`, `package_versions`, `addon_versions`, `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger` | **PASS** | Paired with `057` for dormant SEE table column parity |
| `053_phase4_booking_calendar_slots.sql` | `operating_hours`, `operational_closures`, `slot_reservations`, `work_occurrences`, `work_assignments`, `carry_forward_obligations` | **PASS** | Applied cleanly |
| `054_phase5_contract_management.sql` | `contracts`, `contract_staff_assignments`, `contract_amendments`, `contract_events`, `solar_inspection_records` | **PASS** | Preserves legacy `subscriptions` intact |
| `055_phase6_financial_gst_receivables.sql` | `financial_ledger_entries`, `gst_tax_policies`, `invoices`, `invoice_lines`, `refund_requests`, `write_off_records` | **PASS** | Preserves ₹300 booking discrepancy untouched |
| `056_phase7_workforce_attendance_payroll.sql` | `designations`, `staff_employment_periods`, `staff_kyc_documents`, `shift_definitions`, `leave_requests`, `staff_compensation_configs`, `payroll_runs`, `payroll_audit_events`, etc. | **PASS** | Preserves legacy `staff` & `staff_auth` |
| `057_reconcile_dormant_052_columns.sql` | Additive column reconciliation for pre-existing `service_versions`, `purchase_snapshots`, `entitlement_accounts`, `entitlement_ledger` | **PASS** | Preserves 2 existing `service_versions` rows |

---

## 2. Track B1 PostgreSQL Adapter Verification

| Adapter | Wired Router(s) | Live PG Checks | Unit Suite (`test_track_b1_pg_adapters.js`) | Status |
|---|---|---|---|---|
| `catalogueEntitlementsPgRepo.js` | `routes/v1/catalogueRouter.js` | `checkReadiness()` ready; `createServiceVersion` + publish persisted in `public.service_versions` | PASS | **PASS** |
| `bookingCalendarPgRepo.js` | `routes/v1/bookingsRouter.js` | `checkReadiness()` ready; fixed `FOR UPDATE` aggregate bug & `expires_at` default; `reserveSlot` + 15-min step validation + capacity limit verified in `public.slot_reservations` | PASS | **PASS** |
| `contractsPgRepo.js` | `routes/v1/contractsRouter.js` | `checkReadiness()` ready; DCC & Solar AMC contracts, `contract_events`, `contract_amendments`, `solar_inspection_records` verified in PG | PASS | **PASS** |
| `financeGstPgRepo.js` | `routes/v1/financeRouter.js` | `checkReadiness()` ready; `receiving_accounts`, `invoices`, `payments` (with UUID idempotency mapping), `financial_ledger_entries`, `payment_allocations`, `reconcile` (`-₹300` variance preserved) verified | PASS | **PASS** |
| `workforcePayrollPgRepo.js` | `routes/v1/payrollRouter.js`, `routes/v1/workforceRouter.js` | `checkReadiness()` ready; `staff_compensation_configs`, `payroll_runs`, `finalize` + `payroll_audit_events` verified in PG | PASS | **PASS** |
