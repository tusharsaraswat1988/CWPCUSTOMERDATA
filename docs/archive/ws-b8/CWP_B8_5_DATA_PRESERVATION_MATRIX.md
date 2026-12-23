# CWP Phase B8 — WS-B8.5: Data Preservation & Financial Integrity Matrix

**Date (`Asia/Kolkata`):** 2026-12-22  
**Scope:** Workstream D — Classification of data required in clean Production, regenerable config, disposable test data, and historical audit retention.

---

## 1. Preservation Matrix by Domain

| Domain | Authoritative Tables | Preservation Category | Rationale |
|---|---|---|---|
| **Customer Identity & Assets** | `customers`, `service_locations`, `vehicles`, `solar_installations` | **REQUIRED IN PRODUCTION** | Core CRM master data & asset ownership; never delete where financial/service history exists. |
| **Contracts & Purchase Snapshots** | `contracts`, `purchase_snapshots`, `contract_events`, `contract_renewal_runs`, `solar_quotes` | **REQUIRED IN PRODUCTION (Immutable)** | Legal/commercial agreements and point-in-time pricing snapshots. |
| **Entitlement Ledger** | `entitlement_accounts`, `entitlement_ledger`, `carry_forward_obligations` | **REQUIRED IN PRODUCTION (Append-Only)** | Auditable service credit balances and compensating reversal entries. |
| **Invoices, Payments & Subledger** | `invoices`, `invoice_lines`, `payments`, `payment_allocations`, `receiving_accounts`, `financial_ledger_entries`, `refund_requests`, `write_off_records`, `v_payments_effective` | **REQUIRED IN PRODUCTION (Immutable Financial History)** | Statutory GST/AR compliance; never erase or hard-delete. |
| **Payroll & Compensation** | `staff_compensation_configs`, `payroll_runs`, `payroll_line_items`, `staff_advances`, `fuel_claims` | **REQUIRED IN PRODUCTION (Financial/Audit)** | Compensation rule versions, settled payroll runs, advances, and approved fuel claims. |
| **Workforce & Attendance** | `staff`, `staff_auth`, `staff_employment_periods`, `staff_attendance_logs`, `leave_requests`, `work_assignments`, `shift_definitions` | **REQUIRED IN PRODUCTION** | Staff identity, `scrypt:` auth, attendance, and assignment history. *(Note: `staff_auth.display_pin` to be dropped post-cutover per `OPS-P1C-PIN`.)* |
| **Bookings, Ops & Job Execution** | `bookings`, `dcc_daily_jobs`, `service_jobs`, `work_occurrences`, `job_execution_logs`, `routes`, `route_stops`, `solar_inspection_records`, `booking_consumables` | **REQUIRED IN PRODUCTION** | Operational execution, photo proof, and solar inspection evidence. |
| **Audit & Security Logs** | `audit_logs`, `admin_users`, `user_business_unit_access`, `user_city_access`, `auth_sessions` | **REQUIRED IN PRODUCTION (`audit_logs` Immutable)** | Regulatory and security accountability trail. |
| **Config & Reference Data** | `business_units`, `cities`, `zones`, `services`, `service_versions`, `packages`, `package_versions`, `addons`, `solar_pricing_tiers`, `operating_hours`, `operational_closures`, `attendance_geofences`, `service_categories`, `service_frequencies`, `staff_designations`, `designations` | **REGENERABLE / SEEDABLE CONFIG** | Can be initialized cleanly from owner-approved configuration at cutover (`D-12`, `D-19`, `D-20`). |
| **DB-DEV Seed / Test Fixtures** | Synthetic `TEST-*`, `B5C*`, `B5D*`, `WS05*` rows on DB-DEV | **TEST-ONLY / DISPOSABLE** | Never migrate DB-DEV test data to Production. |
| **Legacy Historical Rows (Prod)** | `19` active legacy `subscriptions` (`OBS-Q1-LEG`), `49` `bookings` (`backfill_49_bookings_vns_hq.sql`) | **ARCHIVE / RETAIN READ-ONLY** | Preserve existing Production business history; never delete without explicit owner sign-off. |
