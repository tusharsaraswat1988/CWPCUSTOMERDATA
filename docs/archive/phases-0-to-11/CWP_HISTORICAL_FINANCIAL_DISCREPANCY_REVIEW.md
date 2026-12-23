# CWP Historical Financial Discrepancy Review (`-₹300.00` — RESOLVED)

**Document ID:** `CWP_HISTORICAL_FINANCIAL_DISCREPANCY_REVIEW`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:52 +05:30`  
**Status:** **OWNER_APPROVED & IMPLEMENTED (`PASS`)** on New Neon Dev DB (`ep-round-glitter-bias6ik4`)

---

## 1. Aggregate Reconciliation (`public.bookings`, 49 Original Rows)

| Metric | Before Corrections | After Corrections | Delta |
|---|---:|---:|---:|
| **`SUM(total_amount)`** | ₹67,800.00 | **₹67,800.00** | ₹0.00 |
| **`SUM(paid_amount)`** | ₹0.00 | **₹1,600.00** | +₹1,600.00 |
| **`SUM(due_amount)`** | ₹68,100.00 | **₹66,200.00** | -₹1,900.00 |
| **Net Discrepancy (`total - paid - due`)** | **-₹300.00** | **₹0.00** | **Resolved** |

---

## 2. Owner-Approved Corrections Executed

### Case A — Cancelled Booking `₹1,900.00` Waiver
- **Booking ID:** `0f1fa1c3-5ce5-42bc-be42-ca6397527580`
- **Verified Customer in DB:** `Dilesh Motwani` (`9161230009`) *(name preserved untouched; owner referred to "Nilesh Motwani")*
- **Before Values:** `status = 'cancelled'`, `total_amount = ₹0.00`, `paid_amount = ₹0.00`, `due_amount = ₹1,900.00`, `historical_reconciliation_status = null`
- **Adjustment Ledger Entry:** `public.financial_ledger_entries` id `ccea3305-09c1-4d0c-bc70-e04c01db99f2` (`entry_type = 'write_off'`, `direction = 'credit'`, `amount = ₹1,900.00`, `audit_ref = 'OWNER-WAIVER-0f1fa1c3'`)
- **Audit Log ID:** `168` (`WAIVER_ADJUSTMENT`, `changed_by = 'owner_authorized'`; original `id = 119` `CANCEL_AND_SETTLE` preserved)
- **After Values:** `status = 'cancelled'`, `total_amount = ₹0.00`, `paid_amount = ₹0.00`, `due_amount = ₹0.00`, `historical_reconciliation_status = 'reconciled'`

### Case B — Cash Payment `₹1,600.00`
- **Booking ID:** `1b38c473-e517-4db9-a7a0-460a1f315234`
- **Verified Customer in DB:** `Rohit Rupani` (`8960940001`) *(name preserved untouched; owner referred to "Rohit Rubani")*
- **Before Values:** `status = 'active'`, `total_amount = ₹1,600.00`, `paid_amount = ₹0.00`, `due_amount = ₹0.00`, `payment_status = 'unpaid'`
- **Manual Cash Payment Created:**
  - `public.payments` id: `c92e4653-5952-454f-a90b-4a2c4456128e`
  - `receipt_number`: `VNS/RCPT/26-27/0001`
  - `payment_mode`: `'cash'`, `receiving_account_id`: `a014d853-7f6f-43bc-96fd-e634ebaa9ea9` (`Cash Drawer (Office)`), `payment_date`: `'2026-12-15'`, `verification_status`: `'confirmed'`
- **Payment Allocation:** `public.payment_allocations` id `98335b3e-3e8e-4585-b657-1ab497774a32` (`allocated_amount = ₹1,600.00`, `status = 'active'`)
- **Ledger Entry:** `public.financial_ledger_entries` id `1f48e678-c80d-4258-9663-3f17b42ad884` (`entry_type = 'manual_payment'`, `direction = 'credit'`, `amount = ₹1,600.00`)
- **Audit Log ID:** `169` (`CASH_RECONCILED`, `changed_by = 'owner_authorized'`; original `id = 128` `convert_lead` preserved)
- **After Values:** `status = 'active'`, `total_amount = ₹1,600.00`, `paid_amount = ₹1,600.00`, `due_amount = ₹0.00`, `payment_status = 'paid'`, `historical_reconciliation_status = 'reconciled'`
