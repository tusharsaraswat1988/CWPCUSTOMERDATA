# CWP Production Database Synchronization Plan

**Document ID:** `CWP_PRODUCTION_DATABASE_SYNCHRONIZATION_PLAN`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:55 +05:30`  
**Authoritative Source:** Original Production Neon (`ep-gentle-flower-aoym4u09-pooler.c-2.ap-southeast-1.aws.neon.tech`, PostgreSQL 18.7)  
**Historical Clone Cutoff (UTC):** `2026-12-16T10:44:09.5677073Z`  

---

## 1. Verified Source Capabilities & Constraints

Checked directly on `ep-gentle-flower-aoym4u09` inside `BEGIN READ ONLY`:
- **PostgreSQL Version:** `18.7` (`aarch64-unknown-linux-gnu`)
- **`wal_level`:** **`replica`** (not `logical`) — native PostgreSQL logical replication (`CREATE PUBLICATION` / `CREATE SUBSCRIPTION`) is **not supported** without enabling `wal_level=logical` in Neon (which restarts compute).
- **Local CLI Tools:** `pg_dump`, `pg_restore`, and `psql` are **not installed** on the local Windows workstation; Node.js `pg` (`^8.23.1`) is available, and `pg_dump`/`pg_restore` can be used from a Linux/Docker/Neon-supported environment or Node.js transactional copy.
- **Current Source State (`2026-12-16 17:55 +05:30`):** `94` base tables (`1` `meta`, `9` `neon_auth`, `84` `public`), `48` migrations (`001`–`048`), `49` bookings (`total_amount = 67800.00`, `paid_amount = 0.00`, `due_amount = 68100.00`), `132` `audit_logs` (`max_id = 133`, `max_ts = 2026-12-16T10:36:27.757Z`).

---

## 2. Full Synchronization Inventory

Because the current Dev DB (`ep-round-glitter-bias6ik4`) contains `UAT_TEST_DATA` (`₹3,300.00` test payments, `8` test invoices, `20` test customers, `12` test staff, `24` test contracts, `2` test payroll runs, `33` test audit logs) in append-only trigger-protected tables, **the Dev DB must NOT be promoted directly to production**.

Instead, a **clean UAT-free destination database** must be synchronized from `ep-gentle-flower-aoym4u09` across all domains:

| Domain | Source Tables (048) | Target Phase 2–7 Tables (049–057) | Sync Scope |
|---|---|---|---|
| **CRM & Assets** | `customers`, `vehicles`, `leads`, `customer_notes` | `customer_addresses`, `vehicle_profiles` | Full copy + FK integrity |
| **Staff & Auth** | `staff`, `staff_auth`, `staff_sessions` | `admin_role_assignments`, `staff_devices`, `workforce_profiles` | Full copy + `admin_role_assignments` seed |
| **Bookings & Ops** | `bookings`, `booking_consumables`, `dcc_daily_jobs`, `service_jobs`, `route_stops`, `subscriptions` | `slot_reservations`, `operational_closures`, `carry_forward_obligations`, `dcc_cycles` | Full copy + `VNS-HQ` backfill (`49` rows) |
| **Finance & GST** | `payments`, `payment_allocations`, `payment_correction_events`, `payment_verification_events`, `v_payments_effective` | `invoices`, `invoice_lines`, `financial_ledger_entries`, `receiving_accounts`, `refund_requests`, `write_off_records` | Full copy + `3` seeded `receiving_accounts` + **Case A (`₹1,900` waiver) & Case B (`₹1,600` cash)** |
| **Contracts & Solar** | `solar_cleaning_logs` | `contracts`, `contract_events`, `contract_amendments`, `entitlement_ledger`, `solar_inspection_records` | Full copy (empty in source) |
| **Attendance & Payroll** | `staff_attendance_logs`, `staff_locations` | `staff_compensation_configs`, `payroll_runs`, `payroll_adjustments`, `payroll_audit_events` | Full copy |
| **Catalogue & Config** | `packages`, `service_versions`, `cities`, `zones`, `business_units` | `service_catalog`, `pricing_tiers`, `coupons`, `tax_policies` | Full copy + `052`/`057` schema |
| **Audit & Meta** | `audit_logs`, `meta.schema_migrations`, `neon_auth.*` | `notification_outbox`, `idempotency_keys` | Full copy + `049`–`057` migration rows |

Also synchronize **all database objects**:
- **Sequences (`6`+):** `setval()` for `audit_logs_id_seq` and all `serial`/`identity` sequences to `MAX(id)` after data load.
- **Constraints, Indexes, Functions (`44`), Triggers (`8`), Views (`v_payments_effective`), Extensions (`pgcrypto`, `plpgsql`), Grants (`neondb_owner`)**: Verified 1:1 against source + `049`–`057` additions.

---

## 3. Recommended Synchronization Design (Controlled Write Freeze + Clean Snapshot)

1. **Controlled Write Freeze (Requires Owner Authorization + Brief Downtime):**
   - Put Railway production into maintenance mode / disable write endpoints (`POST`/`PUT`/`PATCH`/`DELETE`) so zero new writes hit `ep-gentle-flower-aoym4u09`.
2. **Final Source Snapshot & Backup:**
   - Capture a Neon branch/snapshot of `ep-gentle-flower-aoym4u09` before any cutover action.
3. **Clean Destination Provisioning & Data Transfer:**
   - Provision a clean Neon production target (either a fresh Neon branch/DB cloned from `ep-gentle-flower-aoym4u09` at freeze time, or full schema + dependency-ordered data copy from `ep-gentle-flower-aoym4u09` into a fresh clean database).
4. **Schema Upgrade (`049`–`057`) & Sequence Sync:**
   - Run `node migrations/migrate.js` (`049`–`057`) against the clean destination.
   - Verify `meta.schema_migrations` = `57` rows and all `8` triggers intact.
   - Synchronize all sequence values (`setval`).
5. **Approved Data Backfill & Historical Financial Corrections:**
   - Execute `backfill_49_bookings_vns_hq.sql` (`49` bookings -> `VNS-HQ`).
   - Seed `admin_role_assignments` (`D-17`).
   - Execute the atomic **Case A (`0f1fa1c3` `₹1,900` waiver)** + **Case B (`1b38c473` `₹1,600` cash `VNS/RCPT/26-27/0001`)** transaction.
6. **Deterministic & Financial Integrity Validation:**
   - Run 94-table MD5 checksum comparison against the source snapshot (before `049`–`057` mutations) + post-migration financial reconciliation.

---

## 4. Financial Reconciliation Gates (Mandatory Before Opening Traffic)

Every check below must pass deterministically (never rely on row counts alone):
- `bookings`: `49` rows, `SUM(total_amount) = ₹67,800.00`, `SUM(paid_amount) = ₹1,600.00`, `SUM(due_amount) = ₹66,200.00`, **`bookingBalanceVariance = ₹0.00`**.
- `payments`: `1` confirmed payment (`c92e4653`, `VNS/RCPT/26-27/0001`, `₹1,600.00`), `0` duplicate payments, `0` UAT payments.
- `payment_allocations`: `1` active allocation (`₹1,600.00` to `1b38c473`), `0` unallocated UAT payments.
- `invoices`: `0` UAT invoices (`outstanding_balance = ₹0.00`).
- `financial_ledger_entries`: `2` entries (`ccea3305` `write_off` `₹1,900.00` + `1f48e678` `manual_payment` `₹1,600.00`), `0` duplicate `idempotency_key`s.
- `receiving_accounts`: `3` seeded accounts (`Cash Drawer (Office)` = `₹1,600.00`, `Business UPI` = `₹0.00`, `Company Bank Current A/c` = `₹0.00`), `0` `WF07 Test Account` rows.
- `audit_logs`: `134` rows (`132` original `#1`–`#133` + `#168`/`#169` equivalents for Case A/B), `0` UAT audit rows.
