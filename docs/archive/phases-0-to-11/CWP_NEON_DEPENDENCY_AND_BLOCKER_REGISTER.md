# CWP Neon Dependency & Blocker Register

**Document ID:** `CWP_NEON_DEPENDENCY_AND_BLOCKER_REGISTER`  
**Date (`Asia/Kolkata`):** `2026-12-16 15:40 +05:30`  
**Hold Status:** **ACTIVE** (per `CWP_DATABASE_WORK_HOLD_AND_RESUMPTION_PLAN.md`)

---

## 1. Strictly Prohibited Actions (Under Active Hold)
- No Neon connection or `DATABASE_URL` probing.
- No migration execution (`049`–`056`).
- No DDL/DML, staging branch creation, backfills, or data reconciliation.

---

## 2. Database-Blocked Features & Dependencies

| Blocker ID | Item Blocked | Migration / Table Dependency | Impact on Application |
|---|---|---|---|
| **DB-BLK-01** | Fresh-DB & Schema Compatibility (`049`) | `049_*.sql`, `service_jobs.scheduled_time`, `customers.source_row_index` | Prevents fresh Postgres replay and `display_pin` conditional drop (`OPS-P1C-PIN`) |
| **DB-BLK-02** | Multi-City RBAC, Org Scope & Outbox (`050`–`051`) | `cities`, `zones`, `business_units`, `admin_role_assignments`, `auth_rate_limits`, `domain_outbox_events` | `/api/v1/org/*` returns 500 locally; `city_manager`/`supervisor` Command Centre widgets fail closed as `unavailable` |
| **DB-BLK-03** | Catalogue Versioning & Entitlement Ledger (`052`) | `service_versions`, `package_versions`, `purchase_snapshots`, `entitlement_ledger` | `/api/v1/catalogue/*` runs in-memory; `catalogueEntitlementsPgRepo.js` awaits DB |
| **DB-BLK-04** | 15-min Slot Locks, Closures & Work Occurrences (`053`) | `operating_hours`, `operational_closures`, `slot_capacity_policies`, `work_occurrences` | Command Centre Widget #8 (`Closures & Schedule Conflicts`) is `Not Integrated`; `/api/v1/bookings/*` runs in-memory |
| **DB-BLK-05** | DCC Anniversary Cycles, Carry-Forward & Solar AMC (`054`) | `contracts`, `contract_visits`, `dcc_service_cycles`, `dcc_carry_forwards` | Command Centre Widget #9 (`Solar AMC Visits`) is `Not Integrated`; `/api/v1/contracts/*` runs in-memory |
| **DB-BLK-06** | GST Invoices, Credit Notes, Refunds & AR (`055`) | `tax_policies`, `invoices`, `credit_notes`, `refunds` | `/api/v1/finance/*` runs in-memory; `getFinanceBootstrap`/`getPayments` (`042`–`044`) fail without PG |
| **DB-BLK-07** | Workforce Attendance, Leave, Training & Payroll (`056`) | `leave_requests`, `training_sessions`, `staff_compensation_configs`, `payroll_runs`, `payroll_items` | `PayrollPage` & `D-09` run in-memory; `adminGetStaffAttendance` & `getAllRoutes` require PG |
| **DB-BLK-08** | Production Data Backfills & Reconciliation | `backfill_49_bookings_vns_hq.sql`, `-₹300` (`0f1fa1c3`, `1b38c473`), `19` legacy `subscriptions` (`OBS-Q1-LEG`) | Blocks production cutover and `chk_bookings_balance_eq` |
