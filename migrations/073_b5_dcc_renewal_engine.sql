-- =========================================================================
-- Migration 073: CWP B5-D — Automated Monthly DCC Renewal Engine
-- Additive, idempotent, preserves B5-C & historical Dec 2026 data.
-- =========================================================================

BEGIN;

-- 1. public.contracts: anniversary anchor, cycle numbering, auto-renew & stop metadata
ALTER TABLE public.contracts
    ADD COLUMN IF NOT EXISTS anniversary_day SMALLINT NULL,
    ADD COLUMN IF NOT EXISTS cycle_number INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS auto_renew BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS renewal_advance_days INTEGER NOT NULL DEFAULT 5,
    ADD COLUMN IF NOT EXISTS renewal_stopped_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS renewal_stopped_by VARCHAR(100) NULL,
    ADD COLUMN IF NOT EXISTS renewal_stop_reason TEXT NULL,
    ADD COLUMN IF NOT EXISTS renewal_stop_source VARCHAR(20) NULL,
    ADD COLUMN IF NOT EXISTS effective_stop_date DATE NULL;

DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_contracts_anniversary_day' AND connamespace = 'public'::regnamespace
    ) THEN
        ALTER TABLE public.contracts
            ADD CONSTRAINT chk_contracts_anniversary_day
            CHECK (anniversary_day IS NULL OR (anniversary_day BETWEEN 1 AND 31));
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_contracts_cycle_number' AND connamespace = 'public'::regnamespace
    ) THEN
        ALTER TABLE public.contracts
            ADD CONSTRAINT chk_contracts_cycle_number
            CHECK (cycle_number >= 1);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_contracts_renewal_advance_days' AND connamespace = 'public'::regnamespace
    ) THEN
        ALTER TABLE public.contracts
            ADD CONSTRAINT chk_contracts_renewal_advance_days
            CHECK (renewal_advance_days BETWEEN 0 AND 30);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_contracts_renewal_stop_source' AND connamespace = 'public'::regnamespace
    ) THEN
        ALTER TABLE public.contracts
            ADD CONSTRAINT chk_contracts_renewal_stop_source
            CHECK (renewal_stop_source IS NULL OR renewal_stop_source IN ('customer', 'admin', 'system'));
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_contracts_parent_active
    ON public.contracts (parent_contract_id)
    WHERE parent_contract_id IS NOT NULL AND status <> 'cancelled';

CREATE UNIQUE INDEX IF NOT EXISTS uq_contracts_active_dcc_asset
    ON public.contracts (asset_id)
    WHERE contract_type = 'dcc'
      AND status = 'active'
      AND asset_id IS NOT NULL
      AND anniversary_day IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_contracts_dcc_renewal_due
    ON public.contracts (end_date, auto_renew, status)
    WHERE contract_type = 'dcc' AND status IN ('active', 'renewal_pending');

-- 2. public.invoices: cycle references & duplicate cycle-invoice guard
ALTER TABLE public.invoices
    ADD COLUMN IF NOT EXISTS cycle_number INTEGER NULL,
    ADD COLUMN IF NOT EXISTS billing_cycle_start DATE NULL,
    ADD COLUMN IF NOT EXISTS billing_cycle_end DATE NULL;

DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_invoices_cycle_number' AND connamespace = 'public'::regnamespace
    ) THEN
        ALTER TABLE public.invoices
            ADD CONSTRAINT chk_invoices_cycle_number
            CHECK (cycle_number IS NULL OR cycle_number >= 1);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'chk_invoices_cycle_bounds' AND connamespace = 'public'::regnamespace
    ) THEN
        ALTER TABLE public.invoices
            ADD CONSTRAINT chk_invoices_cycle_bounds
            CHECK (billing_cycle_end IS NULL OR billing_cycle_start IS NULL OR billing_cycle_end >= billing_cycle_start);
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_invoices_contract_cycle_active
    ON public.invoices (contract_id, cycle_number, doc_type)
    WHERE contract_id IS NOT NULL AND cycle_number IS NOT NULL AND status <> 'cancelled';

-- 3. public.contract_renewal_runs: idempotent Stage A/B & failure/retry audit table
CREATE TABLE IF NOT EXISTS public.contract_renewal_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    parent_contract_id UUID NOT NULL REFERENCES public.contracts(id) ON DELETE RESTRICT,
    child_contract_id UUID NULL REFERENCES public.contracts(id) ON DELETE RESTRICT,
    cycle_number INTEGER NOT NULL CHECK (cycle_number >= 2),
    scheduled_for_date DATE NOT NULL,
    billing_cycle_start DATE NOT NULL,
    billing_cycle_end DATE NOT NULL,
    invoice_id UUID NULL REFERENCES public.invoices(id) ON DELETE RESTRICT,
    status VARCHAR(30) NOT NULL CHECK (status IN ('pending', 'invoice_generated', 'activated', 'failed', 'cancelled')),
    failure_code VARCHAR(80) NULL,
    failure_message TEXT NULL,
    retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
    last_attempt_at TIMESTAMPTZ NULL,
    notification_status VARCHAR(30) NULL CHECK (notification_status IS NULL OR notification_status IN ('not_required', 'sent', 'failed_provider_unconfigured', 'failed')),
    notification_error TEXT NULL,
    replacement_package_id UUID NULL REFERENCES public.packages(id) ON DELETE RESTRICT,
    mapped_by VARCHAR(100) NULL,
    mapped_reason TEXT NULL,
    mapped_at TIMESTAMPTZ NULL,
    idempotency_key VARCHAR(120) UNIQUE NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_contract_renewal_runs_parent_cycle UNIQUE (parent_contract_id, cycle_number),
    CONSTRAINT chk_renewal_run_cycle_bounds CHECK (billing_cycle_end >= billing_cycle_start)
);

CREATE INDEX IF NOT EXISTS idx_contract_renewal_runs_status
    ON public.contract_renewal_runs (status, scheduled_for_date);

CREATE INDEX IF NOT EXISTS idx_contract_renewal_runs_child
    ON public.contract_renewal_runs (child_contract_id)
    WHERE child_contract_id IS NOT NULL;

-- 4. public.bookings: cutover bridge columns (populated only when cutover is explicitly executed)
ALTER TABLE public.bookings
    ADD COLUMN IF NOT EXISTS migrated_to_contract_id UUID NULL REFERENCES public.contracts(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS cutover_at TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_bookings_migrated_contract
    ON public.bookings (migrated_to_contract_id)
    WHERE migrated_to_contract_id IS NOT NULL;

COMMIT;
