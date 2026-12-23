-- =========================================================================
-- MIGRATION PROPOSAL: P0 Payroll Financial Integrity (FIN-02, FIN-03, FIN-05)
-- STATUS: PROPOSED FOR OWNER REVIEW — DO NOT EXECUTE WITHOUT APPROVAL
-- Target Environment: DB-DEV (ep-weathered-frost-bi6gwflo) first, then Prod.
-- Additive & idempotent. Preserves all existing historical rows.
-- =========================================================================

BEGIN;

-- -------------------------------------------------------------------------
-- 1. FIN-02: Fuel Claims Finalization Lock, Approved KM & Idempotency
-- -------------------------------------------------------------------------
ALTER TABLE public.fuel_claims
    ADD COLUMN IF NOT EXISTS finalized_payroll_run_id UUID NULL REFERENCES public.payroll_runs(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS approved_kilometers NUMERIC(10, 2) NULL CHECK (approved_kilometers IS NULL OR approved_kilometers >= 0),
    ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(160) NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_fuel_claims_idempotency
    ON public.fuel_claims (idempotency_key)
    WHERE idempotency_key IS NOT NULL;

-- Prevent duplicate active fuel claims for the same staff + date
CREATE UNIQUE INDEX IF NOT EXISTS uq_fuel_claims_staff_date_active
    ON public.fuel_claims (staff_id, claim_date)
    WHERE status IN ('pending', 'approved');

CREATE INDEX IF NOT EXISTS idx_fuel_claims_finalized_run
    ON public.fuel_claims (finalized_payroll_run_id)
    WHERE finalized_payroll_run_id IS NOT NULL;

-- -------------------------------------------------------------------------
-- 2. FIN-03: Piece-Rate Unique Work Attribution (Across All Job Sources)
-- Prevents double-payment of service_jobs, work_occurrences, and dcc_daily_jobs
-- across overlapping or supplemental payroll runs.
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payroll_work_attributions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payroll_run_id UUID NOT NULL REFERENCES public.payroll_runs(id) ON DELETE RESTRICT,
    payroll_item_id UUID NOT NULL REFERENCES public.payroll_items(id) ON DELETE RESTRICT,
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    source_table VARCHAR(40) NOT NULL CHECK (source_table IN ('service_jobs', 'work_occurrences', 'dcc_daily_jobs')),
    source_record_id UUID NOT NULL,
    amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'voided')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_payroll_work_attr_active
    ON public.payroll_work_attributions (source_table, source_record_id, staff_id)
    WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_payroll_work_attr_run
    ON public.payroll_work_attributions (payroll_run_id, status);

-- -------------------------------------------------------------------------
-- 3. FIN-05: Staff Salary Settlement Support in Financial Ledger
-- Allows posting salary_settlement entries keyed by staff_id without a dummy
-- customer_id, while preserving strict counterparty integrity.
-- -------------------------------------------------------------------------
ALTER TABLE public.financial_ledger_entries
    ALTER COLUMN customer_id DROP NOT NULL;

ALTER TABLE public.financial_ledger_entries
    ADD COLUMN IF NOT EXISTS staff_id UUID NULL REFERENCES public.staff(id) ON DELETE RESTRICT;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_fin_ledger_counterparty'
          AND conrelid = 'public.financial_ledger_entries'::regclass
    ) THEN
        ALTER TABLE public.financial_ledger_entries
            ADD CONSTRAINT chk_fin_ledger_counterparty
            CHECK (customer_id IS NOT NULL OR staff_id IS NOT NULL);
    END IF;
END $$;

ALTER TABLE public.financial_ledger_entries
    DROP CONSTRAINT IF EXISTS financial_ledger_entries_source_document_type_check;

ALTER TABLE public.financial_ledger_entries
    ADD CONSTRAINT financial_ledger_entries_source_document_type_check
    CHECK ((source_document_type)::text = ANY (ARRAY[
        'booking', 'contract', 'invoice', 'payment', 'refund',
        'credit_note', 'debit_note', 'write_off', 'adjustment',
        'standard_service_bill', 'commercial_adjustment_note',
        'bill_of_supply', 'gst_receipt_voucher', 'gst_refund_voucher',
        'customer_credit', 'salary_settlement', 'payroll_run'
    ]::text[]));

ALTER TABLE public.financial_ledger_entries
    DROP CONSTRAINT IF EXISTS financial_ledger_entries_entry_type_check;

ALTER TABLE public.financial_ledger_entries
    ADD CONSTRAINT financial_ledger_entries_entry_type_check
    CHECK ((entry_type)::text = ANY (ARRAY[
        'customer_charge', 'booking_charge', 'contract_charge',
        'manual_payment', 'payment_allocation', 'allocation_reversal',
        'advance_receipt', 'advance_adjustment',
        'refund', 'credit_note', 'debit_note', 'adjustment', 'write_off',
        'credit_reapplication', 'credit_carry_forward',
        'credit_application_reversal', 'refund_reversal',
        'document_cancellation', 'tax_reversal', 'salary_settlement'
    ]::text[]));

CREATE INDEX IF NOT EXISTS idx_fin_ledger_staff_date
    ON public.financial_ledger_entries (business_unit_id, staff_id, effective_date DESC)
    WHERE staff_id IS NOT NULL;

COMMIT;
