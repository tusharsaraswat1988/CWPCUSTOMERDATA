-- =========================================================================
-- Migration 071: B5-C Canonical DCC Entitlement Foundation & Nullable Allocation Booking FK
-- Additive, idempotent, zero historical Dec 2026 data mutation.
-- =========================================================================

BEGIN;

-- 1. entitlement_accounts: contract/cycle/booking/org-scope links
ALTER TABLE public.entitlement_accounts
    ADD COLUMN IF NOT EXISTS contract_id UUID NULL REFERENCES public.contracts(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS booking_id UUID NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS cycle_number INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT;

DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_entitlement_cycle_positive' AND connamespace = 'public'::regnamespace
    ) THEN
        ALTER TABLE public.entitlement_accounts
            ADD CONSTRAINT chk_entitlement_cycle_positive CHECK (cycle_number >= 1);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_entitlement_valid_window' AND connamespace = 'public'::regnamespace
    ) THEN
        ALTER TABLE public.entitlement_accounts
            ADD CONSTRAINT chk_entitlement_valid_window CHECK (valid_to IS NULL OR valid_to >= valid_from);
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_entitlement_account_contract_cycle
    ON public.entitlement_accounts (
        contract_id,
        cycle_number,
        entitlement_kind,
        COALESCE(vehicle_id, asset_id, '00000000-0000-0000-0000-000000000000'::uuid)
    )
    WHERE contract_id IS NOT NULL AND status <> 'cancelled';

CREATE INDEX IF NOT EXISTS idx_entitlement_accounts_contract
    ON public.entitlement_accounts (contract_id)
    WHERE contract_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_entitlement_accounts_dcc_lookup
    ON public.entitlement_accounts (customer_id, vehicle_id, entitlement_kind, status, valid_from, valid_to)
    WHERE entitlement_kind = 'dcc_daily';

-- 2. entitlement_ledger: DB-level duplicate-reversal protection & execution lookup
CREATE UNIQUE INDEX IF NOT EXISTS uq_entitlement_ledger_reverse_target
    ON public.entitlement_ledger (entitlement_account_id, reference_id)
    WHERE COALESCE(entry_type, event_type) = 'reverse'
      AND reference_type = 'entitlement_ledger'
      AND reference_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_entitlement_ledger_exec_ref
    ON public.entitlement_ledger (execution_reference)
    WHERE execution_reference IS NOT NULL;

-- 3. dcc_daily_jobs: contract/entitlement/cancellation audit columns + status constraint alignment
ALTER TABLE public.dcc_daily_jobs
    ADD COLUMN IF NOT EXISTS contract_id UUID NULL REFERENCES public.contracts(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS entitlement_account_id UUID NULL REFERENCES public.entitlement_accounts(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS entitlement_ledger_id UUID NULL REFERENCES public.entitlement_ledger(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS cancelled_by VARCHAR(100) NULL,
    ADD COLUMN IF NOT EXISTS cancellation_reason TEXT NULL;

ALTER TABLE public.dcc_daily_jobs
    DROP CONSTRAINT IF EXISTS dcc_daily_jobs_status_check;
ALTER TABLE public.dcc_daily_jobs
    ADD CONSTRAINT dcc_daily_jobs_status_check
    CHECK (status::text = ANY (ARRAY[
        'auto_generated'::character varying::text,
        'completed'::character varying::text,
        'car_not_available'::character varying::text,
        'customer_skipped'::character varying::text,
        'missed'::character varying::text,
        'cancelled'::character varying::text
    ]));

DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_dcc_job_ledger_only_when_completed' AND connamespace = 'public'::regnamespace
    ) THEN
        ALTER TABLE public.dcc_daily_jobs
            ADD CONSTRAINT chk_dcc_job_ledger_only_when_completed
            CHECK (status = 'completed' OR entitlement_ledger_id IS NULL);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_dcc_job_cancelled_audit' AND connamespace = 'public'::regnamespace
    ) THEN
        ALTER TABLE public.dcc_daily_jobs
            ADD CONSTRAINT chk_dcc_job_cancelled_audit
            CHECK (
                status <> 'cancelled'
                OR (
                    cancelled_at IS NOT NULL
                    AND NULLIF(TRIM(cancelled_by), '') IS NOT NULL
                    AND NULLIF(TRIM(cancellation_reason), '') IS NOT NULL
                )
            );
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_dcc_daily_jobs_entitlement_ledger
    ON public.dcc_daily_jobs (entitlement_ledger_id)
    WHERE entitlement_ledger_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_dcc_daily_jobs_contract_date
    ON public.dcc_daily_jobs (contract_id, job_date)
    WHERE contract_id IS NOT NULL;

-- 4. payment_allocations: nullable booking_id with strict non-empty target invariant
ALTER TABLE public.payment_allocations
    ALTER COLUMN booking_id DROP NOT NULL;

DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_payment_allocation_target' AND connamespace = 'public'::regnamespace
    ) THEN
        ALTER TABLE public.payment_allocations
            ADD CONSTRAINT chk_payment_allocation_target
            CHECK (booking_id IS NOT NULL OR invoice_id IS NOT NULL OR contract_id IS NOT NULL);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_payment_allocations_invoice
    ON public.payment_allocations (invoice_id)
    WHERE invoice_id IS NOT NULL AND status = 'active';

CREATE INDEX IF NOT EXISTS idx_payment_allocations_contract
    ON public.payment_allocations (contract_id)
    WHERE contract_id IS NOT NULL AND status = 'active';

COMMIT;
