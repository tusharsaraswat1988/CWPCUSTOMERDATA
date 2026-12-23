# CWP Phase 6 — Receivables, Manual Payments & Refunds Specification

## 1. Receivables & Invariant

- **Core Invariant:** `invoice_total = allocated_payments + credited_amount + written_off_amount + outstanding_balance` (for standard invoices without credit notes/write-offs: `invoice_total = allocated_payments + outstanding_balance`).
- **Granularity:** Customer outstanding, booking-wise outstanding, contract-wise outstanding, invoice-wise outstanding, and unallocated advance balances.
- **Legacy-Unverified Preservation:** Bookings/records with `paymentStatus === 'legacy_unverified'` or `historicalClassification === 'legacy_unverified'` are surfaced distinctly and never falsely treated as settled.
- **Ageing Buckets:** Based on `dueDate` vs `asOfDate`: `current` (not yet due), `1_30`, `31_60`, `61_90`, `90_plus`.
- **Write-Offs:** Requires `finance.writeoff.approve` (`superadmin` / explicitly authorized `finance_admin`) with mandatory reason and ledger/audit entry.

---

## 2. Manual Payment Operations (No Payment Gateway)

- **Supported Methods:** `cash`, `upi`, `bank_transfer`, `netbanking`, plus any explicitly configured methods in `configuredPaymentMethods`.
- **Separation of Recording & Allocation:** Recording a manual payment creates an immutable payment receipt (`unallocatedAmount = amount`). Allocations to one or more invoices/bookings/contracts happen explicitly and are capped at `unallocatedAmount` and target `outstandingBalance`.
- **Overpayments & Advances:** Excess payment amount remains as customer `unallocatedAdvanceBalance` and can be applied to future invoices (`applyAdvanceToInvoice`).
- **Duplicate Detection:** Rejects duplicate `idempotencyKey` (idempotent replay) and duplicate `(businessUnitId, paymentMode, referenceNo)` UTR/cheque references (`409 DUPLICATE_PAYMENT_REFERENCE`).
- **Allocation Reversal:** Appends `allocation_reversal` ledger entry, restores `payment.unallocatedAmount` and `invoice.outstandingBalance`, and records audit reason.

---

## 3. Controlled Refund Workflow

- **States:** `requested` -> `approved` | `rejected`; `approved` -> `processing` -> `completed` | `failed`.
- **Fail-Closed Threshold (`D-17`):** Non-superadmin `finance_admin` refund approval fails closed (`403 REFUND_THRESHOLD_NOT_CONFIGURED` or `REFUND_THRESHOLD_EXCEEDED`) unless threshold is explicitly configured.
- **Approved != Paid:** Approving a refund never marks it `completed` or deducts payout balances until explicit processing/completion is recorded with payout account details.
- **Ceiling Guard:** Cumulative requested/approved/completed refunds for a payment cannot exceed `payment.amount`.
