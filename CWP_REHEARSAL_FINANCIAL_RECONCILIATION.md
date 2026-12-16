# CWP Rehearsal Financial Integrity & Reconciliation (Phase F)

**Document ID:** `CWP_REHEARSAL_FINANCIAL_RECONCILIATION`  
**Verified At (UTC):** `2026-12-16T12:23:22Z`  
**Target:** `ep-delicate-lab-bilnie07.c-5.ap-southeast-1.aws.neon.tech` / `cwp_rehearsal_staging`  
**Status:** **`PASS`** (`0` variance between direct SQL and `GET /api/v1/finance/reconcile`)

---

## 1. Booking-Level Reconciliation (`public.bookings`, 49 Rows)

| Metric | Direct SQL | `GET /api/v1/finance/reconcile` | Expected | Status |
|---|---:|---:|---:|---|
| Booking Count | 49 | 49 | 49 | **PASS** |
| Booking Total (`SUM(total_amount)`) | ₹67,800.00 | ₹67,800.00 | ₹67,800.00 | **PASS** |
| Booking Paid (`SUM(paid_amount)`) | ₹1,600.00 | ₹1,600.00 | ₹1,600.00 | **PASS** |
| Booking Due (`SUM(due_amount)`) | ₹66,200.00 | ₹66,200.00 | ₹66,200.00 | **PASS** |
| Balance Variance (`total - paid - due`) | ₹0.00 | ₹0 | ₹0 | **PASS** |
| Discrepant Rows (`ABS(total - paid - due) > 0.01`) | 0 | — | 0 | **PASS** |

---

## 2. Case-Level Verification

- **Case A (`0f1fa1c3-5ce5-42bc-be42-ca6397527580`):**
  - Write-off ledger entry: `TXN-WAIVER-0F1FA1C3` (`₹1,900.00`, `write_off`, `credit`, `OWNER-WAIVER-0f1fa1c3`)
  - Payments: `0`
  - Due: `₹0.00` (`status = 'cancelled'`, `historical_reconciliation_status = 'reconciled'`)
- **Case B (`1b38c473-e517-4db9-a7a0-460a1f315234`):**
  - Confirmed cash payment: `VNS/RCPT/26-27/0001` (`₹1,600.00`, `2026-12-15`, `Cash Drawer (Office)`)
  - Allocations: `1` active (`₹1,600.00`)
  - Due: `₹0.00` (`paid_amount = ₹1,600.00`, `payment_status = 'paid'`)

---

## 3. Ledger, Invoice & Receiving Account Integrity

- **Ledger Entries (`public.financial_ledger_entries`):** `2` (`TXN-WAIVER-0F1FA1C3` ₹1,900.00 + `TXN-CASH-1B38C473` ₹1,600.00) — matches `ledgerEntriesCount: 2` in API.
- **Duplicate Idempotency Keys:** `0` on `financial_ledger_entries`, `0` on `payments`.
- **Orphaned Allocations / Payments:** `0` (`orphan_alloc_pay = 0`, `orphan_alloc_bk = 0`, `orphan_pay_ra = 0`).
- **Invoices (`public.invoices`):** `0` (all 8 UAT invoices excluded; API confirms `count: 0`).
- **Receiving Accounts (`public.receiving_accounts`):**
  - `Cash Drawer (Office)` (`cash`): `1` confirmed payment = `₹1,600.00`
  - `Business UPI` (`upi`): `0` payments = `₹0.00`
  - `Company Bank Current A/c` (`bank`): `0` payments = `₹0.00`
- **API Endpoint Security:** Unauthenticated `GET /api/v1/finance/reconcile` returned HTTP `401`; authenticated Admin session returned HTTP `200`.
