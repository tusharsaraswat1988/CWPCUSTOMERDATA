# CWP Final Neon Financial and Data Reconciliation Report

**Document ID:** `CWP_FINAL_NEON_FINANCIAL_AND_DATA_RECONCILIATION`  
**Verified At (`Asia/Kolkata`):** `2026-12-16 18:35 +05:30` (Re-verified post-cutover & post-smoke test)  
**Target Database:** New Neon (`ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` / `neondb`)  
**Status:** **`RECONCILED_AND_VERIFIED_LIVE`**

---

## 1. Booking-Level Reconciliation (Live Post-Cutover State on New Neon)

Recalculated directly in a `READ ONLY` transaction from `public.bookings` (`49` rows) on `ep-round-glitter-bias6ik4` after UAT cleanup, `VNS-HQ` backfill, migration `058`, and live production smoke test cleanup:

| Metric | Pre-Sync New Neon | Post-Cutover Live New Neon | Expected Baseline | Status |
|---|---:|---:|---:|---|
| Booking Count | `49` | `49` | `49` | **PASS** |
| `SUM(total_amount)` | `₹67,800.00` | `₹67,800.00` | `₹67,800.00` | **PASS** |
| `SUM(paid_amount)` | `₹1,600.00` | `₹1,600.00` | `₹1,600.00` | **PASS** |
| `SUM(due_amount)` | `₹66,200.00` | `₹66,200.00` | `₹66,200.00` | **PASS** |
| Balance Variance (`total - paid - due`) | `₹0.00` | **`₹0.00`** | `₹0.00` | **PASS** |
| `business_unit_id IS NULL` (`VNS-HQ` Backfill) | `49` | **`0`** | `0` | **PASS** |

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

## 4. Executed Atomic Synchronization Actions & Post-Cutover Invariants (Completed)

Executed atomically inside one `BEGIN ... COMMIT` transaction on New Neon (`ep-round-glitter-bias6ik4`):

1. **Transferred `5` `PRODUCTION_ONLY` Telemetry Rows (A -> B):**
   - `staff_locations` (`3` rows -> `890` total), `staff_stoppages` (`1` row -> `128` total), `staff_tracking_events` (`1` row -> `31` total) via `INSERT ... ON CONFLICT (id) DO NOTHING`.
   - Preserved `staff_tracking_current` in B (newer `11:59:09Z` live state).
2. **Executed Approved `VNS-HQ` Backfill on `public.bookings`:**
   - Updated all `49` rows where `business_unit_id IS NULL` to `820ad6c1-a465-48b8-91ff-1cb879deb576` (`VNS-HQ`) -> `null_bu = 0`, logged `VNS_HQ_BU_BACKFILL` (`audit_logs` `#170`).
3. **Executed Owner-Approved UAT Cleanup on New Neon:**
   - Removed all `NEW_NEON_ONLY_UAT` records (`customers` `20` -> `58`, `vehicles` `19` -> `59`, `staff` `12` -> `4`, `payments` `6` -> `1` `₹1,600.00`, `invoices` `8` -> `0`, `financial_ledger_entries` `6` -> `2`, `receiving_accounts` `7` -> `3` active seeded accounts with `Cash Drawer (Office)` = `₹1,600.00`, `contracts` `24` -> `0`, `payroll_runs` `2` -> `0`, `service_jobs` `19` -> `9`).
   - Immutability triggers temporarily bypassed strictly inside the cleanup transaction (`prevent_payments_mutation`, `prevent_audit_logs_mutation`) and verified restored (`8` triggers, `0` disabled).
4. **Schema & Trigger Final State (Post-Migration `058` & Post-Smoke):**
   - `meta.schema_migrations`: `58` rows (`001`–`058`), `public.audit_logs.action` widened to `VARCHAR(100)`, `audit_logs_id_seq` = `174`, `STF01`/`STF02`/`STF04` device locks & sessions preserved.
