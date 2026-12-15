-- =========================================================================
-- Migration 051: Phase 2 — CRM Separation & Constraint Parity (SCHEMA-ONLY)
-- NOT EXECUTED: Requires 050 + explicit Phase 2 DDL authorization.
-- =========================================================================

BEGIN;

-- 1. Separated Leads Table (DOM-A-01, DOM-A-02)
CREATE TABLE IF NOT EXISTS public.leads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    lead_code VARCHAR(32) NOT NULL UNIQUE,
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    zone_id UUID NULL REFERENCES public.zones(id) ON DELETE RESTRICT,
    name VARCHAR(150) NOT NULL,
    phone VARCHAR(15) NULL,
    email VARCHAR(150) NULL,
    lead_stage VARCHAR(40) NOT NULL DEFAULT 'new'
        CHECK (lead_stage IN ('new', 'contacted', 'qualified', 'quote_sent', 'negotiating', 'converted', 'lost', 'archived')),
    lead_source VARCHAR(60) NULL,
    interested_service VARCHAR(100) NULL,
    notes TEXT NULL,
    lead_notes JSONB NULL,
    converted_customer_id UUID NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    converted_at TIMESTAMPTZ NULL,
    converted_by VARCHAR(100) NULL,
    conversion_idempotency_key VARCHAR(160) NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_leads_stage_city ON public.leads (lead_stage, city_id) WHERE deleted_at IS NULL;

-- 2. Customer Merge Provenance Columns (DOM-A-02)
ALTER TABLE public.customers
    ADD COLUMN IF NOT EXISTS merged_into_customer_id UUID NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS merged_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS merged_by VARCHAR(100) NULL;

-- 3. R-09 Safe Non-Destructive Constraint Parity Check
-- Ensures vehicles & solar_installations retain positive/non-empty invariants if upgraded from legacy 033.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_vehicles_reg_nonempty'
    ) THEN
        ALTER TABLE public.vehicles
            ADD CONSTRAINT chk_vehicles_reg_nonempty CHECK (TRIM(registration_no) <> '') NOT VALID;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_solar_panel_positive'
    ) THEN
        ALTER TABLE public.solar_installations
            ADD CONSTRAINT chk_solar_panel_positive CHECK (panel_count > 0) NOT VALID;
    END IF;
END $$;

COMMIT;
