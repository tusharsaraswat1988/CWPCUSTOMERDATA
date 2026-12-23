# CWP Approved Data Replay Report (Phase D)

**Document ID:** `CWP_APPROVED_DATA_REPLAY_REPORT`  
**Executed At (UTC):** `2026-12-16T12:22:00Z`  
**Target:** `ep-delicate-lab-bilnie07.c-5.ap-southeast-1.aws.neon.tech` / `cwp_rehearsal_staging`  
**Status:** **`PASS`** (All 3 approved items applied atomically; idempotency proven on retry)

---

## 1. Before-State vs After-State Aggregate (`public.bookings`, 49 Rows)

| Metric | Before Replay | After Replay | After Idempotent Retry |
|---|---:|---:|---:|
| Booking Count | 49 | 49 | 49 |
| `SUM(total_amount)` | ₹67,800.00 | ₹67,800.00 | ₹67,800.00 |
| `SUM(paid_amount)` | ₹0.00 | ₹1,600.00 | ₹1,600.00 |
| `SUM(due_amount)` | ₹68,100.00 | ₹66,200.00 | ₹66,200.00 |
| `business_unit_id IS NULL` | 49 | 0 | 0 |
| Balance Variance (`total - paid - due`) | -₹300.00 | **₹0.00** | **₹0.00** |

---

## 2. Item-by-Item Replay Evidence

### 2.1 VNS-HQ Business-Unit Backfill
- **Target Business Unit:** `820ad6c1-a465-48b8-91ff-1cb879deb576` (`VNS-HQ` — `CWP Varanasi HQ`)
- **Affected Rows:** `49` historical bookings (all had `business_unit_id IS NULL`; `0` conflicting business units)
- **Audit Event:** `public.audit_logs` `action = 'VNS_HQ_BU_BACKFILL'` (`entity_type = 'business_unit'`, `entity_id = '820ad6c1-a465-48b8-91ff-1cb879deb576'`)
- **Idempotency Retry (`run2`):** `0` rows updated.

### 2.2 Case A — Approved Full ₹1,900 Waiver
- **Booking ID:** `0f1fa1c3-5ce5-42bc-be42-ca6397527580` (`status = 'cancelled'`)
- **Before-State:** `total_amount = ₹0.00`, `paid_amount = ₹0.00`, `due_amount = ₹1,900.00`
- **Ledger Entry:** `public.financial_ledger_entries` id `2fd7b0d9-66e2-4f9b-958a-dcc12cd984e2` (`transaction_ref = 'TXN-WAIVER-0F1FA1C3'`, `entry_type = 'write_off'`, `direction = 'credit'`, `amount = ₹1,900.00`, `audit_ref = 'OWNER-WAIVER-0f1fa1c3'`, `idempotency_key = 'REPLAY-OWNER-WAIVER-0f1fa1c3'`)
- **After-State:** `status = 'cancelled'`, `total_amount = ₹0.00`, `paid_amount = ₹0.00`, `due_amount = ₹0.00`, `historical_reconciliation_status = 'reconciled'` (`0` payments created)
- **Audit Event:** `public.audit_logs` id `137` (`action = 'WAIVER_ADJUSTMENT'`); all original audit records (`1`–`132`) preserved untouched.
- **Idempotency Retry (`run2`):** `skipped: true`.

### 2.3 Case B — Approved ₹1,600 Confirmed Cash Payment
- **Booking ID:** `1b38c473-e517-4db9-a7a0-460a1f315234` (`status = 'active'`)
- **Before-State:** `total_amount = ₹1,600.00`, `paid_amount = ₹0.00`, `due_amount = ₹0.00`, `payment_status = 'unpaid'`
- **Document Sequence & Receipt:** `VNS/RCPT/26-27/0001` (allocated via `paymentsRepo.allocateDocumentNumber`)
- **Payment Record:** `public.payments` id `5f5b245b-6fe6-4c3a-a5a2-16adceac5f8f` (`payment_mode = 'cash'`, `amount = ₹1,600.00`, `payment_date = '2026-12-15'`, `receiving_account_id = 'a014d853-7f6f-43bc-96fd-e634ebaa9ea9'` `Cash Drawer (Office)`, `verification_status = 'confirmed'`, `idempotency_key = '1b38c473-0001-4000-8000-000000000001'`)
- **Verification Event:** `public.payment_verification_events` (`submitted_by_staff` -> `confirmed_by_admin`)
- **Allocation:** `public.payment_allocations` id `535ee0ff-9a3a-454d-a22e-b89558a8a29c` (`₹1,600.00`, `status = 'active'`, `idempotency_key = '1b38c473-0002-4000-8000-000000000002'`)
- **Ledger Entry:** `public.financial_ledger_entries` id `6dac21c1-2f20-452b-9d15-631f08f7a290` (`transaction_ref = 'TXN-CASH-1B38C473'`, `entry_type = 'manual_payment'`, `direction = 'credit'`, `amount = ₹1,600.00`, `idempotency_key = 'REPLAY-CASE-B-LEDGER-1b38c473'`)
- **After-State (`recalculateBookingPaymentSummary`):** `total_amount = ₹1,600.00`, `paid_amount = ₹1,600.00`, `due_amount = ₹0.00`, `payment_status = 'paid'`, `historical_reconciliation_status = 'reconciled'`
- **Audit Event:** `public.audit_logs` id `138` (`action = 'CASH_RECONCILED'`); all original audit records preserved untouched.
- **Idempotency Retry (`run2`):** `skipped: true` (no duplicate payment, allocation, or ledger entry).
