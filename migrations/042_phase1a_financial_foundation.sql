-- =========================================================================
-- Migration 041: Phase 1A — Operational Financial Subledger Foundation
-- Preserves existing booking/entitlement workflows; zero synthetic payments.
-- =========================================================================

-- 1. Fix public.service_jobs schema inconsistency (deleted_at referenced by bookingService.js)
ALTER TABLE public.service_jobs
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS is_billable BOOLEAN NOT NULL DEFAULT TRUE;

-- 2. Business Units (City / Branch Financial Scoping)
CREATE TABLE IF NOT EXISTS public.business_units (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(20) NOT NULL UNIQUE,
    name VARCHAR(120) NOT NULL,
    city VARCHAR(80) NOT NULL,
    state_name VARCHAR(80) NOT NULL,
    state_code CHAR(2) NOT NULL,
    legal_entity_name VARCHAR(160) NOT NULL,
    gstin VARCHAR(15) NULL,
    receipt_prefix VARCHAR(16) NOT NULL DEFAULT 'RCPT',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO public.business_units (code, name, city, state_name, state_code, legal_entity_name, receipt_prefix)
VALUES ('VNS-HQ', 'CWP Varanasi HQ', 'Varanasi', 'Uttar Pradesh', '09', 'CWP Detailers & Motors', 'VNS')
ON CONFLICT (code) DO NOTHING;

-- 3. Multi-City User Access Mapping
CREATE TABLE IF NOT EXISTS public.user_business_unit_access (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_user_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE CASCADE,
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE CASCADE,
    role_scope VARCHAR(30) NOT NULL CHECK (role_scope IN ('city_manager', 'finance_admin', 'operations_admin', 'auditor_readonly')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_user_bu_access UNIQUE (admin_user_id, business_unit_id)
);

-- 4. Financial-Year Monotonic Document Sequences
CREATE TABLE IF NOT EXISTS public.document_sequences (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    financial_year VARCHAR(9) NOT NULL,
    doc_type VARCHAR(20) NOT NULL CHECK (doc_type IN ('receipt', 'invoice', 'credit_note', 'refund', 'estimate')),
    last_seq INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_doc_seq_bu_fy_type UNIQUE (business_unit_id, financial_year, doc_type)
);

-- 5. Receiving Accounts (Cash, Bank, UPI, Wallet)
CREATE TABLE IF NOT EXISTS public.receiving_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    name VARCHAR(120) NOT NULL,
    account_type VARCHAR(20) NOT NULL CHECK (account_type IN ('cash', 'bank', 'upi', 'wallet')),
    account_identifier VARCHAR(120) NOT NULL,
    ifsc_code VARCHAR(20) NULL,
    upi_id VARCHAR(120) NULL,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_receiving_accounts_bu_name UNIQUE (business_unit_id, name)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_receiving_accounts_default_per_type
    ON public.receiving_accounts (business_unit_id, account_type)
    WHERE is_default = TRUE AND is_active = TRUE;

INSERT INTO public.receiving_accounts (business_unit_id, name, account_type, account_identifier, is_default)
SELECT bu.id, seed.name, seed.account_type, seed.account_identifier, seed.is_default
FROM public.business_units bu
CROSS JOIN (
    VALUES
        ('Cash Drawer (Office)', 'cash', 'CASH-MAIN', TRUE),
        ('Company Bank Current A/c', 'bank', 'BANK-PRIMARY', TRUE),
        ('Business UPI', 'upi', 'UPI-PRIMARY', TRUE)
) AS seed(name, account_type, account_identifier, is_default)
WHERE bu.code = 'VNS-HQ'
ON CONFLICT (business_unit_id, name) DO NOTHING;

-- 6. Extend public.bookings with non-destructive financial summary & historical classification
ALTER TABLE public.bookings
    ADD COLUMN IF NOT EXISTS business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
    ADD COLUMN IF NOT EXISTS due_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (due_amount >= 0),
    ADD COLUMN IF NOT EXISTS historical_classification VARCHAR(25) NOT NULL DEFAULT 'verified',
    ADD COLUMN IF NOT EXISTS historical_reconciliation_status VARCHAR(30) NULL;

DO $$
DECLARE
    c_name TEXT;
BEGIN
    FOR c_name IN
        SELECT conname FROM pg_constraint
        WHERE conrelid = 'public.bookings'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%payment_status%'
    LOOP
        EXECUTE format('ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS %I', c_name);
    END LOOP;
END $$;

ALTER TABLE public.bookings
    ADD CONSTRAINT chk_bookings_payment_status_v2
    CHECK (payment_status IN ('paid', 'unpaid', 'partial', 'overpaid', 'refund_pending', 'refunded', 'legacy_unverified'));

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.bookings'::regclass AND conname = 'chk_bookings_hist_class'
    ) THEN
        ALTER TABLE public.bookings
            ADD CONSTRAINT chk_bookings_hist_class
            CHECK (historical_classification IN ('verified', 'legacy_unverified', 'legacy_unassigned', 'unpaid', 'excluded'));
    END IF;
END $$;

-- Classify legacy bookings WITHOUT fabricating synthetic payments
UPDATE public.bookings
SET historical_classification = CASE
        WHEN payment_status = 'paid' THEN 'legacy_unverified'
        WHEN status = 'cancelled' AND COALESCE(total_amount, 0) = 0 THEN 'excluded'
        WHEN payment_status IN ('unpaid', 'partial') THEN 'unpaid'
        ELSE historical_classification
    END,
    payment_status = CASE
        WHEN payment_status = 'paid' THEN 'legacy_unverified'
        ELSE payment_status
    END,
    historical_reconciliation_status = CASE
        WHEN payment_status = 'paid' THEN 'pending_review'
        ELSE historical_reconciliation_status
    END,
    due_amount = CASE
        WHEN payment_status IN ('unpaid', 'partial') AND status <> 'cancelled' THEN COALESCE(total_amount, 0)
        ELSE 0
    END
WHERE historical_classification = 'verified'
  AND created_at < CURRENT_TIMESTAMP;

-- 7. Immutable Payments Ledger
CREATE TABLE IF NOT EXISTS public.payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    receipt_number VARCHAR(40) NOT NULL UNIQUE,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    booking_id UUID NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
    currency_code CHAR(3) NOT NULL DEFAULT 'INR',
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    payment_mode VARCHAR(20) NOT NULL CHECK (payment_mode IN ('cash', 'upi', 'netbanking', 'bank_transfer', 'online')),
    receiving_account_id UUID NOT NULL REFERENCES public.receiving_accounts(id) ON DELETE RESTRICT,
    payment_date DATE NOT NULL,
    reference_no VARCHAR(100) NULL,
    verification_status VARCHAR(25) NOT NULL DEFAULT 'confirmed'
        CHECK (verification_status IN ('pending_verification', 'confirmed', 'rejected', 'reversed')),
    collected_by_staff_id UUID NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    recorded_by VARCHAR(100) NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    notes TEXT NULL,
    idempotency_key UUID NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_payments_customer ON public.payments (customer_id);
CREATE INDEX IF NOT EXISTS idx_payments_date_account ON public.payments (payment_date, receiving_account_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON public.payments (verification_status);

CREATE OR REPLACE FUNCTION public.fn_prevent_payments_mutation()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'payments table is immutable: DELETE is forbidden';
    END IF;
    IF OLD.id IS DISTINCT FROM NEW.id
       OR OLD.business_unit_id IS DISTINCT FROM NEW.business_unit_id
       OR OLD.receipt_number IS DISTINCT FROM NEW.receipt_number
       OR OLD.customer_id IS DISTINCT FROM NEW.customer_id
       OR OLD.booking_id IS DISTINCT FROM NEW.booking_id
       OR OLD.currency_code IS DISTINCT FROM NEW.currency_code
       OR OLD.amount IS DISTINCT FROM NEW.amount
       OR OLD.payment_mode IS DISTINCT FROM NEW.payment_mode
       OR OLD.receiving_account_id IS DISTINCT FROM NEW.receiving_account_id
       OR OLD.payment_date IS DISTINCT FROM NEW.payment_date
       OR OLD.reference_no IS DISTINCT FROM NEW.reference_no
       OR OLD.collected_by_staff_id IS DISTINCT FROM NEW.collected_by_staff_id
       OR OLD.recorded_by IS DISTINCT FROM NEW.recorded_by
       OR OLD.recorded_at IS DISTINCT FROM NEW.recorded_at THEN
        RAISE EXCEPTION 'payments original facts are immutable; use payment_correction_events';
    END IF;
    IF OLD.verification_status IS DISTINCT FROM NEW.verification_status THEN
        IF NOT (
            (OLD.verification_status = 'pending_verification' AND NEW.verification_status IN ('confirmed', 'rejected'))
            OR (OLD.verification_status = 'confirmed' AND NEW.verification_status = 'reversed')
        ) THEN
            RAISE EXCEPTION 'Invalid payment verification_status transition: % -> %', OLD.verification_status, NEW.verification_status;
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS prevent_payments_mutation ON public.payments;
CREATE TRIGGER prevent_payments_mutation
    BEFORE UPDATE OR DELETE ON public.payments
    FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_payments_mutation();

-- 8. Append-Only Verification & Correction Events
CREATE TABLE IF NOT EXISTS public.payment_verification_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id UUID NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
    event_type VARCHAR(30) NOT NULL CHECK (event_type IN ('submitted_by_staff', 'confirmed_by_admin', 'rejected_by_admin')),
    previous_status VARCHAR(25) NULL,
    new_status VARCHAR(25) NOT NULL,
    reason TEXT NULL,
    actor VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS public.payment_correction_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id UUID NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
    event_type VARCHAR(35) NOT NULL CHECK (event_type IN (
        'false_confirmation_reversal', 'bank_upi_bounce', 'data_entry_reversal',
        'account_reclassification', 'date_correction'
    )),
    effective_receiving_account_id UUID NULL REFERENCES public.receiving_accounts(id) ON DELETE RESTRICT,
    effective_payment_date DATE NULL,
    reason TEXT NOT NULL,
    actor VARCHAR(100) NOT NULL,
    idempotency_key UUID NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE OR REPLACE FUNCTION public.fn_prevent_append_only_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'Table % is append-only: % is forbidden', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS prevent_pve_mutation ON public.payment_verification_events;
CREATE TRIGGER prevent_pve_mutation
    BEFORE UPDATE OR DELETE ON public.payment_verification_events
    FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_append_only_mutation();

DROP TRIGGER IF EXISTS prevent_pce_mutation ON public.payment_correction_events;
CREATE TRIGGER prevent_pce_mutation
    BEFORE UPDATE OR DELETE ON public.payment_correction_events
    FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_append_only_mutation();

-- 9. Payment Allocations (Supports Unallocated Customer Credit + Reversal)
CREATE TABLE IF NOT EXISTS public.payment_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id UUID NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
    booking_id UUID NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
    invoice_id UUID NULL,
    allocated_amount NUMERIC(12, 2) NOT NULL CHECK (allocated_amount > 0),
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reversed')),
    allocated_by VARCHAR(100) NOT NULL,
    allocated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reversed_by VARCHAR(100) NULL,
    reversed_at TIMESTAMPTZ NULL,
    reversal_reason TEXT NULL,
    idempotency_key UUID NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_payment_allocations_payment ON public.payment_allocations (payment_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_payment_allocations_booking ON public.payment_allocations (booking_id) WHERE status = 'active';

CREATE OR REPLACE FUNCTION public.fn_validate_payment_allocation()
RETURNS TRIGGER AS $$
DECLARE
    p_rec RECORD;
    b_cust_id UUID;
    total_alloc NUMERIC(12, 2);
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.status = 'active' AND NEW.status = 'reversed' THEN
        RETURN NEW;
    END IF;
    SELECT customer_id, amount, verification_status INTO p_rec
    FROM public.payments WHERE id = NEW.payment_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment % not found', NEW.payment_id;
    END IF;
    IF p_rec.verification_status <> 'confirmed' THEN
        RAISE EXCEPTION 'Only confirmed payments can be allocated (status=%)', p_rec.verification_status;
    END IF;
    SELECT customer_id INTO b_cust_id FROM public.bookings WHERE id = NEW.booking_id;
    IF NOT FOUND OR b_cust_id <> p_rec.customer_id THEN
        RAISE EXCEPTION 'Customer mismatch between payment and booking';
    END IF;
    SELECT COALESCE(SUM(allocated_amount), 0) INTO total_alloc
    FROM public.payment_allocations
    WHERE payment_id = NEW.payment_id AND status = 'active' AND id <> NEW.id;
    IF (total_alloc + NEW.allocated_amount) > p_rec.amount THEN
        RAISE EXCEPTION 'Allocation exceeds payment amount (% + % > %)', total_alloc, NEW.allocated_amount, p_rec.amount;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_validate_payment_allocation ON public.payment_allocations;
CREATE TRIGGER trg_validate_payment_allocation
    BEFORE INSERT OR UPDATE ON public.payment_allocations
    FOR EACH ROW EXECUTE FUNCTION public.fn_validate_payment_allocation();

-- 10. Effective-Facts Projection View
CREATE OR REPLACE VIEW public.v_payments_effective AS
SELECT
    p.id,
    p.business_unit_id,
    bu.code AS business_unit_code,
    bu.name AS business_unit_name,
    p.receipt_number,
    p.customer_id,
    c.name AS customer_name,
    c.phone AS customer_phone,
    p.booking_id,
    p.currency_code,
    p.amount,
    p.payment_mode,
    p.receiving_account_id AS original_receiving_account_id,
    COALESCE(acct_corr.effective_receiving_account_id, p.receiving_account_id) AS effective_receiving_account_id,
    ra_eff.name AS effective_receiving_account_name,
    ra_eff.account_type AS effective_account_type,
    p.payment_date AS original_payment_date,
    COALESCE(date_corr.effective_payment_date, p.payment_date) AS effective_payment_date,
    p.reference_no,
    p.verification_status,
    p.collected_by_staff_id,
    p.recorded_by,
    p.recorded_at,
    p.notes,
    COALESCE(alloc.allocated_total, 0)::NUMERIC(12, 2) AS allocated_amount,
    CASE
        WHEN p.verification_status = 'confirmed'
            THEN GREATEST(0, p.amount - COALESCE(alloc.allocated_total, 0))::NUMERIC(12, 2)
        ELSE 0::NUMERIC(12, 2)
    END AS unallocated_credit_amount
FROM public.payments p
JOIN public.business_units bu ON p.business_unit_id = bu.id
JOIN public.customers c ON p.customer_id = c.id
LEFT JOIN LATERAL (
    SELECT effective_receiving_account_id
    FROM public.payment_correction_events
    WHERE payment_id = p.id AND event_type = 'account_reclassification' AND effective_receiving_account_id IS NOT NULL
    ORDER BY created_at DESC LIMIT 1
) acct_corr ON TRUE
LEFT JOIN LATERAL (
    SELECT effective_payment_date
    FROM public.payment_correction_events
    WHERE payment_id = p.id AND event_type = 'date_correction' AND effective_payment_date IS NOT NULL
    ORDER BY created_at DESC LIMIT 1
) date_corr ON TRUE
JOIN public.receiving_accounts ra_eff
    ON ra_eff.id = COALESCE(acct_corr.effective_receiving_account_id, p.receiving_account_id)
LEFT JOIN LATERAL (
    SELECT SUM(pa.allocated_amount) AS allocated_total
    FROM public.payment_allocations pa
    WHERE pa.payment_id = p.id AND pa.status = 'active'
) alloc ON TRUE;
