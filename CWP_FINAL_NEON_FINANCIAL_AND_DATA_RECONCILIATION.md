# CWP Final Neon Financial and Data Reconciliation Report

**Document ID:** `CWP_FINAL_NEON_FINANCIAL_AND_DATA_RECONCILIATION`  
**Verified At (`Asia/Kolkata`):** `2026-12-16 18:12 +05:30`  
**Target Database:** New Neon (`ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` / `neondb`)  
**Status:** **`RECONCILED_WITH_PENDING_UAT_CLEANUP_AND_BU_BACKFILL`**

---

## 1. Booking-Level Reconciliation (Live Current State on New Neon)

Recalculated directly from `public.bookings` (`49` rows) on `ep-round-glitter-bias6ik4`:

| Metric | Current New Neon | Expected Post-Cutover Baseline | Status |
|---|---:|---:|---|
| Booking Count | `49` | `49` | **PASS** |
| `SUM(total_amount)` | `₹67,800.00` | `₹67,800.00` | **PASS** |
| `SUM(paid_amount)` | `₹1,600.00` | `₹1,600.00` | **PASS** |
| `SUM(due_amount)` | `₹66,200.00` | `₹66,200.00` | **PASS** |
| Balance Variance (`total - paid - due`) | **`₹0.00`** | `₹0.00` | **PASS** |
| `business_unit_id IS NULL` (`VNS-HQ` Backfill) | **`49`** | `0` | **PENDING EXECUTION** |

---

## 2. Owner-Approved Financial Corrections Verification

- **Case A (`0f1fa1c3-5ce5-42bc-be42-ca6397527580` — `Dilesh Motwani`):**
  - `status = 'cancelled'`, `total_amount = ₹0.00`, `paid_amount = ₹0.00`, `due_amount = ₹0.00`, `historical_reconciliation_status = 'reconciled'`.
  - Ledger entry `ccea3305-09c1-4d0c-bc70-e04c01db99f2` (`WAIVER-0F1FA1C3`, `write_off`, `credit`, `₹1,900.00`, `audit_ref = 'OWNER-WAIVER-0f1fa1c3'`).
  - Audit log `#168` (`WAIVER_ADJUSTMENT`).
- **Case B (`1b38c473-e517-4db9-a7a0-460a1f315234` — `Rohit Rupani`):**
  - `status = 'active'`, `total_amount = ₹1,600.00`, `paid_amount = ₹1,600.00`, `due_amount = ₹0.00`, `payment_status = 'paid'`, `historical_reconciliation_status = 'reconciled'`.
  - Payment `c92e4653-5952-454f-a90b-4a2c4456128e` (`VNS/RCPT/26-27/0001`, `cash`, `₹1,600.00`, `Cash Drawer (Office)` `a014d853`, `confirmed`).
  - Verification events: `c7f80294` (`submitted_by_staff`) -> `53bd6f79` (`confirmed_by_admin`).
  - Payment allocation: `98335b3e-3e8e-4585-b657-1ab497774a32` (`₹1,600.00`, `active`).
  - Ledger entry: `1f48e678-c80d-4258-9663-3f17b42ad884` (`VNS/RCPT/26-27/0001`, `manual_payment`, `credit`, `₹1,600.00`).
  - Document sequence: `35620a81-3008-4dc4-a1c1-58e22b865202` (`VNS-HQ`, `2026-27`, `receipt`, `last_seq = 1`).
  - Audit log `#169` (`CASH_RECONCILED`).

---

## 3. Payments, Invoices, Ledger & Receiving Account Reconciliation

| Table / Domain | Total Currently in New Neon | Legitimate / Approved | Identifiable UAT (`NEW_NEON_ONLY_UAT`) | Target State After Approved Cleanup |
|---|---|---|---|---|
| `payments` | `7` (`₹4,900.00`) | `1` (`c92e4653` `₹1,600.00`) | `6` (`WF07` `5×₹500` + `UAT-20261216-9619` `₹800` = `₹3,300.00`) | `1` (`₹1,600.00`) |
| `payment_allocations` | `1` (`₹1,600.00`) | `1` (`98335b3e` `₹1,600.00`) | `0` | `1` (`₹1,600.00`) |
| `invoices` | `8` (`₹4,300.00`, `₹1,000.00` due) | `0` | `8` (`WF07` `7×₹500` + `UAT` `1×₹800`) | `0` (`₹0.00`) |
| `financial_ledger_entries` | `8` (`₹6,800.00`) | `2` (`ccea3305` `₹1,900` + `1f48e678` `₹1,600`) | `6` (`pay-verify-*` = `₹3,300.00`) | `2` (`₹1,900` waiver + `₹1,600` cash) |
| `receiving_accounts` | `10` | `3` seeded (`Cash Drawer`, `Bank`, `UPI`) | `7` (`WF07 Test Account *`) | `3` seeded (`Cash Drawer` = `₹1,600.00`) |
| `refund_requests` / `write_off_records` | `0` / `0` | `0` / `0` | `0` | `0` / `0` |

---

## 4. Pending Idempotent Synchronization Actions (For Cutover Window)

1. **Transfer `5` `PRODUCTION_ONLY` Telemetry Rows (A -> B):**
   - `staff_locations` (`3` rows), `staff_stoppages` (`1` row), `staff_tracking_events` (`1` row) via `INSERT ... ON CONFLICT (id) DO NOTHING`.
   - Do **not** overwrite `staff_tracking_current` in B (B has newer `11:59:09Z` state).
2. **Execute Approved `VNS-HQ` Backfill on `public.bookings`:**
   - Update the `49` rows where `business_unit_id IS NULL` to `820ad6c1-a465-48b8-91ff-1cb879deb576` (`VNS-HQ`).
3. **Owner-Approved UAT Cleanup on New Neon (Requires Explicit Owner Consent):**
   - Dependency-ordered atomic cleanup of the `NEW_NEON_ONLY_UAT` records (`WF01`, `WF02`, `WF03`, `WF04`, `WF05`, `WF06`, `WF07`, `WF08`, `Browser UI Test Customer`, `UAT-20261216-9619`) so live production Finance, Customers, Staff, Contracts, and Payroll views contain zero synthetic test records.
4. **Schema & Trigger Check:**
   - `128` `public` base tables + `1` view (`v_payments_effective`), `57` rows in `meta.schema_migrations` (`001`–`057`), `8` immutability/validation triggers active (`16` trigger bindings across `8` tables), `0` missing objects.
