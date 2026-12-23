# CWP Owner-Approved Historical Financial Corrections Report

**Document ID:** `CWP_OWNER_APPROVED_FINANCIAL_CORRECTIONS_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:52 +05:30`  
**Target Database:** New Neon Dev DB (`ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech`)  
**Overall Status:** **PASS**

---

## 1. Booking Identities Verified (Before Any Write)

- **Case A (`0f1fa1c3-5ce5-42bc-be42-ca6397527580`):** Customer `Dilesh Motwani` (`9161230009`), `status = 'cancelled'`, `notes = "[CANCELLED | Customer asked to stop] [Waived / No Charge]"`, `total_amount = ₹0.00`, `paid_amount = ₹0.00`, `due_amount = ₹1,900.00`. Customer name preserved untouched.
- **Case B (`1b38c473-e517-4db9-a7a0-460a1f315234`):** Customer `Rohit Rupani` (`8960940001`), `status = 'active'`, `total_amount = ₹1,600.00`, `paid_amount = ₹0.00`, `due_amount = ₹0.00`, `payment_status = 'unpaid'`. Customer name preserved untouched.

---

## 2. Corrections Executed in Single Atomic Transaction

- **Case A Waiver Ledger Entry:** `public.financial_ledger_entries` id `ccea3305-09c1-4d0c-bc70-e04c01db99f2` (`entry_type = 'write_off'`, `direction = 'credit'`, `amount = ₹1,900.00`, `audit_ref = 'OWNER-WAIVER-0f1fa1c3'`). Booking `due_amount` updated to `₹0.00`, `historical_reconciliation_status = 'reconciled'`.
- **Case B Cash Payment & Allocation:**
  - `public.payments` id: `c92e4653-5952-454f-a90b-4a2c4456128e` (`VNS/RCPT/26-27/0001`, `payment_mode = 'cash'`, `receiving_account_id = a014d853-7f6f-43bc-96fd-e634ebaa9ea9` `Cash Drawer (Office)`, `payment_date = '2026-12-15'`, `verification_status = 'confirmed'`).
  - `public.payment_verification_events`: `submitted_by_staff` -> `confirmed_by_admin`.
  - `public.payment_allocations` id: `98335b3e-3e8e-4585-b657-1ab497774a32` (`₹1,600.00`, `status = 'active'`).
  - `public.financial_ledger_entries` id: `1f48e678-c80d-4258-9663-3f17b42ad884` (`entry_type = 'manual_payment'`, `direction = 'credit'`, `amount = ₹1,600.00`).
  - `recalculateBookingPaymentSummary`: `paid_amount = ₹1,600.00`, `due_amount = ₹0.00`, `payment_status = 'paid'`.

---

## 3. Aggregate Financial Reconciliation (`public.bookings`, 49 Rows)

- **Before:** `SUM(total_amount)` = ₹67,800.00 | `SUM(paid_amount)` = ₹0.00 | `SUM(due_amount)` = ₹68,100.00 | Variance = **`-₹300.00`**
- **After:** `SUM(total_amount)` = ₹67,800.00 | `SUM(paid_amount)` = **₹1,600.00** | `SUM(due_amount)` = **₹66,200.00** | Variance = **`₹0.00`** (`discrepantRemaining = 0`)

---

## 4. Audit History, Browser & Regression Verification

- **Audit Logs:** Appended `168` (`WAIVER_ADJUSTMENT`) and `169` (`CASH_RECONCILED`); original `119` (`CANCEL_AND_SETTLE`) and `128` (`convert_lead`) preserved untouched.
- **Browser & API:** Verified `Rohit Rupani` / `VNS/RCPT/26-27/0001` in `/admin/react/finance`, Command Centre (`12/12 Live PG`), and `GET /api/v1/finance/reconcile` (`bookingBalanceVariance: 0`). Screenshots saved in `test-artifacts/owner-financial-corrections-2026-12-16/`.
- **Regression Tests:** `test_track_b1_pg_adapters.js` (`6/6 PASS`) and `test_phase10_4_integration_contracts.js` (`4/4 PASS`).
- **Remaining Financial Exceptions:** None on `public.bookings` (`0` discrepant rows).
