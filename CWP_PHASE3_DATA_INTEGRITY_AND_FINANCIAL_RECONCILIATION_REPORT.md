# CWP Phase 3 — Data Integrity & Financial Reconciliation Report

**Date (`Asia/Kolkata`):** 30 December 2026 | **Environment:** `DB-DEV` (`ep-weathered-frost-bi6gwflo`, database `neondb`).  
**Privacy:** Aggregate counts and totals only — zero customer PII reproduced.

---

## 1. Schema & Migration Ledger Integrity

| Metric | Value | Status |
|---|---|---|
| Applied migrations (`migrations/migrate.js --status`) | `83` (`000`–`113`, incl. `113_evidence_capture_security.sql`) | **PASS** |
| Checksum verification | `13` exact match, `70` CRLF/LF normalized match, **`0` drift**, **`0` historical exceptions** | **PASS** |
| Base tables (`public`) | `168` | Verified |
| Foreign keys / Uniques / CHECKs | `429` FKs · `89` UNIQUE · `1,990` CHECK | Verified |
| Indexes / Triggers | `537` indexes · `38` triggers | Verified |

---

## 2. Read-Only Referential Integrity Audit (DB-DEV Aggregates)

| Check | Count | Expected | Status |
|---|---:|---:|---|
| `vehicles` with missing customer | `0` | `0` | **PASS** |
| `solar_installations` with missing customer | `0` | `0` | **PASS** |
| `bookings` with missing customer | `0` | `0` | **PASS** |
| `service_jobs` with missing booking | `0` | `0` | **PASS** |
| `payment_allocations` with missing payment / doc / booking | `0` | `0` | **PASS** |
| `entitlement_accounts` with missing customer | `0` | `0` | **PASS** |
| `staff_time_reservations` with missing staff / booking | `0` | `0` | **PASS** |
| `staff_attendance_logs` with missing staff | `0` | `0` | **PASS** |
| `billing_documents` / `payments` with missing customer | `0` | `0` | **PASS** |
| Active `service_jobs` assigned to inactive staff | `0` | `0` | **PASS** |

**Row Counts Snapshot (DB-DEV):** `customers=181`, `vehicles=96`, `solar_installations=50`, `service_locations=119`, `bookings=19` (all `active`), `service_jobs=0`, `contracts=129`, `billing_documents=463`, `payments=197`, `payment_allocations=89`, `financial_ledger_entries=634`, `entitlement_accounts=152`, `staff=50`, `staff_attendance_logs=16`, `leave_requests=0`, `payroll_runs=37`, `refund_requests=4`.

---

## 3. Financial Reconciliation Invariants (DB-DEV)

| Invariant | Result | Status |
|---|---:|---|
| `billing_documents` negative `outstanding_balance` | `0` | **PASS** |
| Issued debit docs with balance formula mismatch (`> ₹0.05`) | `0` | **PASS** |
| `payments` over-allocated (`SUM(active alloc) > amount + 0.01`) | `0` | **PASS** |
| Unverified payments with active allocations | `0` | **PASS** |
| **Historical Anomaly (`FIN-DEV-01`)** | **`13` issued `standard_service_bill`/`tax_invoice` rows** have `allocated_amount = ₹9,087.00` vs `payment_allocations` active sum `= ₹0.00` | **DOCUMENTED (Read-Only)** |

**Billing Totals by Status:** `issued=406`, `draft=29`, `cancelled=18`, `void_draft=10`.  
**Issued Receivable Breakdown:**
- `standard_service_bill` (`149`): total `₹78,287.00`, allocated `₹24,647.00`, outstanding `₹36,390.00`.
- `tax_invoice` (`12`): total `₹18,648.00`, allocated `₹2,116.00`, outstanding `₹16,532.00`.
- `advance_receipt` (`16`): total `₹19,950.00`, allocated `₹2,500.00`, outstanding `₹17,450.00`.
- `credit_note` (`57`): total `₹5,700.00`, allocated `₹5,700.00`.
- `payment_receipt` (`133`): total `₹27,458.00`.
- `commercial_adjustment_note` (`39`): total `₹14,650.00`.

**Payments by Verification Status:** `confirmed=61 (₹39,950.00)`, `pending_verification=16 (₹4,245.00)`, `rejected=17 (₹85.00)`, `reversed=103 (₹8,511.00)`.  
**Payments by Custody Status:** `direct=195 (₹52,441.00)`, `converted_to_advance=1 (₹200.00)`, `handed_over=1 (₹150.00)`.

**Note on `FIN-DEV-01`:** DB-DEV is disposable test data; those 13 historical documents were **not** silently modified. Before production cutover, run the exact same read-only query against active production during an owner-authorized window to confirm whether any production invoices exhibit `allocated_amount > SUM(active payment_allocations)`.

---

## 4. Entitlement, Attendance, Leave & Payroll Invariants

| Invariant | Result | Status |
|---|---:|---|
| `entitlement_accounts` negative `remaining_qty` | `0` | **PASS** |
| `entitlement_accounts` equation mismatch (`remaining != purchased - reserved - consumed - expired + adjusted - refunded`) | `0` | **PASS** |
| Duplicate `(staff_id, attendance_date)` in `staff_attendance_logs` | `0` | **PASS** |
| Overlapping `pending`/`approved` `leave_requests` | `0` | **PASS** |
| Duplicate active `(business_unit_id, city_id, period_code)` in `payroll_runs` | `0` | **PASS** |
| `payroll_runs` by status | `draft=4`, `calculated=4`, `finalized=24`, `reversed=5` | Verified |
