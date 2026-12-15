-- =========================================================================
-- Migration 055: Phase 6 — Financial Completion, GST Invoicing & Receivables (SCHEMA-ONLY)
-- NOT EXECUTED: Requires 049-054 + explicit Phase 6 DDL authorization.
-- Reuses Phase 1A/1B business_units, document_sequences, receiving_accounts,
-- payments, and payment_allocations without creating competing ledgers.
-- =========================================================================

BEGIN;

-- 1. Append-Only Canonical Financial Ledger
CREATE TABLE IF NOT EXISTS public.financial_ledger_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_ref VARCHAR(64) NOT NULL UNIQUE,
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    source_document_type VARCHAR(30) NOT NULL
        CHECK (source_document_type IN ('booking', 'contract', 'invoice', 'payment', 'refund', 'credit_note', 'debit_note', 'write_off', 'adjustment')),
    source_document_id UUID NOT NULL,
    parent_entry_id UUID NULL REFERENCES public.financial_ledger_entries(id) ON DELETE RESTRICT,
    entry_type VARCHAR(40) NOT NULL
        CHECK (entry_type IN (
            'customer_charge', 'booking_charge', 'contract_charge',
            'manual_payment', 'payment_allocation', 'allocation_reversal',
            'advance_receipt', 'advance_adjustment',
            'refund', 'credit_note', 'debit_note', 'adjustment', 'write_off'
        )),
    direction VARCHAR(10) NOT NULL CHECK (direction IN ('debit', 'credit')),
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    currency CHAR(3) NOT NULL DEFAULT 'INR',
    effective_date DATE NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    actor VARCHAR(100) NOT NULL,
    audit_ref VARCHAR(120) NULL,
    idempotency_key VARCHAR(160) NULL UNIQUE,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_fin_ledger_bu_cust_date
    ON public.financial_ledger_entries (business_unit_id, customer_id, effective_date DESC);
CREATE INDEX IF NOT EXISTS idx_fin_ledger_source
    ON public.financial_ledger_entries (source_document_type, source_document_id);

-- 2. Configurable GST Tax Policies (No hardcoded rates)
CREATE TABLE IF NOT EXISTS public.gst_tax_policies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    service_code VARCHAR(50) NULL,
    tax_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    rate_pct NUMERIC(5, 2) NULL CHECK (rate_pct IS NULL OR (rate_pct >= 0 AND rate_pct <= 100)),
    sac_code VARCHAR(20) NULL,
    hsn_code VARCHAR(20) NULL,
    tax_mode VARCHAR(15) NOT NULL DEFAULT 'exclusive' CHECK (tax_mode IN ('exclusive', 'inclusive')),
    rounding_mode VARCHAR(20) NOT NULL DEFAULT 'paise' CHECK (rounding_mode IN ('paise', 'nearest_rupee')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    updated_by VARCHAR(100) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 3. Immutable GST Invoices, Advance Receipts, Credit & Debit Notes
CREATE TABLE IF NOT EXISTS public.invoices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_number VARCHAR(64) NOT NULL UNIQUE,
    financial_year VARCHAR(9) NOT NULL,
    doc_type VARCHAR(20) NOT NULL CHECK (doc_type IN ('tax_invoice', 'advance_receipt', 'credit_note', 'debit_note')),
    billing_trigger VARCHAR(30) NOT NULL DEFAULT 'post_completion'
        CHECK (billing_trigger IN ('post_completion', 'periodic_contract', 'advance', 'one_time', 'cancellation_charge', 'adjustment')),
    status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'cancelled')),
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    booking_id UUID NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
    contract_id UUID NULL REFERENCES public.contracts(id) ON DELETE RESTRICT,
    parent_invoice_id UUID NULL REFERENCES public.invoices(id) ON DELETE RESTRICT,
    seller_gstin VARCHAR(15) NULL,
    seller_state_code CHAR(2) NULL,
    buyer_gstin VARCHAR(15) NULL,
    place_of_supply_state_code CHAR(2) NULL,
    subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
    discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    taxable_value NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (taxable_value >= 0),
    cgst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (cgst_amount >= 0),
    sgst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (sgst_amount >= 0),
    igst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (igst_amount >= 0),
    round_off_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
    total_amount NUMERIC(12, 2) NOT NULL CHECK (total_amount >= 0),
    allocated_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (allocated_amount >= 0),
    credited_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (credited_amount >= 0),
    written_off_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (written_off_amount >= 0),
    outstanding_balance NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (outstanding_balance >= 0),
    issue_date DATE NOT NULL,
    due_date DATE NOT NULL,
    immutable_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    idempotency_key VARCHAR(160) NULL UNIQUE,
    issued_by VARCHAR(100) NULL,
    issued_at TIMESTAMPTZ NULL,
    cancelled_by VARCHAR(100) NULL,
    cancelled_at TIMESTAMPTZ NULL,
    cancellation_reason TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_invoice_receivable_invariant CHECK (
        total_amount = allocated_amount + credited_amount + written_off_amount + outstanding_balance
    )
);

CREATE INDEX IF NOT EXISTS idx_invoices_bu_cust_status ON public.invoices (business_unit_id, customer_id, status);
CREATE INDEX IF NOT EXISTS idx_invoices_due_outstanding ON public.invoices (due_date, status) WHERE outstanding_balance > 0;

CREATE TABLE IF NOT EXISTS public.invoice_lines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_id UUID NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
    description TEXT NOT NULL,
    sac_hsn_code VARCHAR(20) NULL,
    quantity NUMERIC(10, 2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
    unit_price NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
    discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    taxable_value NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (taxable_value >= 0),
    tax_rate_pct NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (tax_rate_pct >= 0),
    cgst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    sgst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    igst_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
    line_total NUMERIC(12, 2) NOT NULL CHECK (line_total >= 0)
);

-- 4. Additive Invoice & Contract Linkage on payment_allocations
ALTER TABLE public.payment_allocations
    ADD COLUMN IF NOT EXISTS invoice_id UUID NULL REFERENCES public.invoices(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS contract_id UUID NULL REFERENCES public.contracts(id) ON DELETE RESTRICT;

-- 5. Controlled Refund Requests
CREATE TABLE IF NOT EXISTS public.refund_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    refund_number VARCHAR(64) NOT NULL UNIQUE,
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    payment_id UUID NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
    credit_note_id UUID NULL REFERENCES public.invoices(id) ON DELETE RESTRICT,
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    status VARCHAR(20) NOT NULL DEFAULT 'requested'
        CHECK (status IN ('requested', 'approved', 'rejected', 'processing', 'completed', 'failed')),
    reason TEXT NOT NULL,
    payout_account_details JSONB NOT NULL DEFAULT '{}'::jsonb,
    payout_reference VARCHAR(120) NULL,
    failure_reason TEXT NULL,
    requested_by VARCHAR(100) NOT NULL,
    approved_by VARCHAR(100) NULL,
    approved_at TIMESTAMPTZ NULL,
    processed_by VARCHAR(100) NULL,
    completed_at TIMESTAMPTZ NULL,
    idempotency_key VARCHAR(160) NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 6. Permission-Gated Receivable Write-Offs
CREATE TABLE IF NOT EXISTS public.write_off_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    invoice_id UUID NOT NULL REFERENCES public.invoices(id) ON DELETE RESTRICT,
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    reason TEXT NOT NULL,
    ledger_entry_id UUID NULL REFERENCES public.financial_ledger_entries(id) ON DELETE RESTRICT,
    approved_by VARCHAR(100) NOT NULL,
    idempotency_key VARCHAR(160) NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

COMMIT;
