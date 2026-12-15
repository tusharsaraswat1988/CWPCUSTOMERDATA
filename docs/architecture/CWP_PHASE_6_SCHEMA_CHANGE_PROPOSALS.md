# CWP Phase 6 — Schema Change Proposals

**Status:** **LOCAL DRAFT ONLY — NOT EXECUTED**  
**Target Migration File:** `migrations/055_phase6_financial_gst_receivables.sql`  
**Prerequisites:** `049`–`054` (all unexecuted/gated pending owner DDL authorization).

---

## 1. Reuse of Phase 1A/1B Schema (Zero Competing Ledgers)

- Reuses `public.business_units`, `public.document_sequences`, `public.receiving_accounts`, `public.payments`, `public.payment_verification_events`, `public.payment_correction_events`, and `public.payment_allocations`.
- Extends `public.payment_allocations` additively with nullable `invoice_id` and `contract_id` (while preserving `booking_id`).
- Separates schema DDL (`055_phase6_financial_gst_receivables.sql`) from any future historical data corrections, invoice sequence initialization, legacy payment reconciliation, or receiving account reconciliation.

---

## 2. Proposed Tables in `055_phase6_financial_gst_receivables.sql`

1. **`public.financial_ledger_entries`** — Append-only canonical financial ledger (`transaction_ref`, `business_unit_id`, `city_id`, `customer_id`, `source_document_type`, `source_document_id`, `entry_type`, `direction`, `amount`, `currency`, `effective_date`, `recorded_at`, `actor`, `audit_ref`, `idempotency_key`).
2. **`public.gst_tax_policies`** — Central/BU GST configuration (`tax_enabled`, `rate_pct`, `sac_code`, `hsn_code`, `tax_mode`, `rounding_mode`, `seller_gstin`, `seller_state_code`).
3. **`public.invoices`** — Immutable issued GST tax invoices, advance receipts, credit notes, and debit notes (`invoice_number`, `financial_year`, `doc_type`, `status`, `business_unit_id`, `customer_id`, `booking_id`, `contract_id`, `place_of_supply_state_code`, `subtotal`, `discount_amount`, `taxable_value`, `cgst_amount`, `sgst_amount`, `igst_amount`, `round_off_amount`, `total_amount`, `allocated_amount`, `credited_amount`, `written_off_amount`, `outstanding_balance`, `due_date`, `immutable_snapshot`, `idempotency_key`).
4. **`public.invoice_lines`** — Line items linked to `public.invoices`.
5. **`public.refund_requests`** — Controlled refund lifecycle (`requested`, `approved`, `rejected`, `processing`, `completed`, `failed`) linked to `payment_id`, optional `credit_note_id`, and payout account details.
6. **`public.write_off_records`** — Permission-gated receivable write-offs linked to `invoice_id` and `financial_ledger_entries`.
