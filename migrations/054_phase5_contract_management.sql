-- =========================================================================
-- Migration 054: Phase 5 — DCC & Solar Contract Management Engine (SCHEMA-ONLY)
-- NOT EXECUTED: Requires 049-053 + explicit Phase 5 DDL authorization.
-- Preserves legacy public.subscriptions & public.subscription_vehicles intact.
-- =========================================================================

BEGIN;

-- 1. Canonical Contracts Table
CREATE TABLE IF NOT EXISTS public.contracts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contract_number VARCHAR(64) NOT NULL UNIQUE,
    contract_type VARCHAR(30) NOT NULL CHECK (contract_type IN ('dcc', 'solar_amc', 'detailing_amc', 'custom')),
    status VARCHAR(30) NOT NULL DEFAULT 'draft'
        CHECK (status IN (
            'draft', 'quoted', 'pending_confirmation', 'active',
            'suspended', 'on_hold', 'expired', 'renewal_pending',
            'renewed', 'cancelled', 'terminated'
        )),
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    asset_id UUID NULL,
    asset_type VARCHAR(30) NOT NULL DEFAULT 'vehicle' CHECK (asset_type IN ('vehicle', 'solar_installation', 'other')),
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    zone_id UUID NULL REFERENCES public.zones(id) ON DELETE RESTRICT,
    service_id UUID NULL REFERENCES public.services(id) ON DELETE RESTRICT,
    package_id UUID NULL REFERENCES public.packages(id) ON DELETE RESTRICT,
    catalogue_version_id UUID NULL,
    catalogue_version_number INTEGER NULL,
    commercial_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    first_booking_date DATE NULL,
    billing_frequency VARCHAR(30) NOT NULL DEFAULT 'monthly'
        CHECK (billing_frequency IN ('one_time', 'monthly', 'quarterly', 'semi_annual', 'annual', 'custom')),
    service_frequency VARCHAR(30) NOT NULL DEFAULT 'daily'
        CHECK (service_frequency IN ('daily', 'alternate', 'weekly', 'monthly', 'quarterly', 'semi_annual', 'annual', 'one_time', 'custom')),
    validity_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
    renewal_policy JSONB NOT NULL DEFAULT '{}'::jsonb,
    cancellation_policy JSONB NOT NULL DEFAULT '{}'::jsonb,
    purchase_snapshot_id UUID NULL REFERENCES public.purchase_snapshots(id) ON DELETE RESTRICT,
    parent_contract_id UUID NULL REFERENCES public.contracts(id) ON DELETE RESTRICT,
    renewed_to_contract_id UUID NULL REFERENCES public.contracts(id) ON DELETE RESTRICT,
    version_number INTEGER NOT NULL DEFAULT 1 CHECK (version_number >= 1),
    assigned_staff_id UUID NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    idempotency_key VARCHAR(160) NULL UNIQUE,
    created_by VARCHAR(100) NULL,
    updated_by VARCHAR(100) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_contract_dates CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_contracts_customer_status ON public.contracts (customer_id, status);
CREATE INDEX IF NOT EXISTS idx_contracts_scope_status ON public.contracts (business_unit_id, city_id, zone_id, status);
CREATE INDEX IF NOT EXISTS idx_contracts_end_date_status ON public.contracts (end_date, status);
CREATE INDEX IF NOT EXISTS idx_contracts_asset ON public.contracts (asset_type, asset_id);

-- 2. Append-Only Contract Staff Assignment & Substitution History
CREATE TABLE IF NOT EXISTS public.contract_staff_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contract_id UUID NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    previous_staff_id UUID NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    assignment_type VARCHAR(20) NOT NULL DEFAULT 'primary'
        CHECK (assignment_type IN ('primary', 'temp_cover', 'reassigned')),
    effective_from DATE NOT NULL,
    effective_to DATE NULL,
    reason TEXT NULL,
    assigned_by VARCHAR(100) NULL,
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_contract_staff_contract ON public.contract_staff_assignments (contract_id, assigned_at DESC);

-- 3. Immutable Contract Amendments & Upgrades/Downgrades
CREATE TABLE IF NOT EXISTS public.contract_amendments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contract_id UUID NOT NULL REFERENCES public.contracts(id) ON DELETE RESTRICT,
    amendment_type VARCHAR(30) NOT NULL
        CHECK (amendment_type IN ('upgrade', 'downgrade', 'addon_attach', 'schedule_change', 'asset_update')),
    before_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    after_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    price_delta NUMERIC(12, 2) NOT NULL DEFAULT 0,
    reason TEXT NULL,
    idempotency_key VARCHAR(160) NULL UNIQUE,
    amended_by VARCHAR(100) NULL,
    amended_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_contract_amendments_contract ON public.contract_amendments (contract_id, amended_at DESC);

-- 4. Append-Only Contract Lifecycle Audit & Timeline Events
CREATE TABLE IF NOT EXISTS public.contract_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contract_id UUID NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
    event_type VARCHAR(50) NOT NULL,
    from_status VARCHAR(30) NULL,
    to_status VARCHAR(30) NULL,
    actor VARCHAR(100) NULL,
    reason TEXT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_contract_events_contract ON public.contract_events (contract_id, created_at DESC);

-- 5. Asset-Specific Solar AMC Inspection & Service History
CREATE TABLE IF NOT EXISTS public.solar_inspection_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contract_id UUID NOT NULL REFERENCES public.contracts(id) ON DELETE RESTRICT,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    asset_id UUID NOT NULL,
    work_occurrence_id UUID NULL REFERENCES public.work_occurrences(id) ON DELETE RESTRICT,
    booking_id UUID NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
    panel_count_checked INTEGER NOT NULL CHECK (panel_count_checked > 0),
    pre_clean_output_kw NUMERIC(10, 2) NULL,
    post_clean_output_kw NUMERIC(10, 2) NULL,
    inverter_status VARCHAR(30) NULL DEFAULT 'normal',
    hotspot_detected BOOLEAN NOT NULL DEFAULT FALSE,
    water_used_liters NUMERIC(10, 2) NULL,
    technician_id UUID NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    notes TEXT NULL,
    inspected_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_solar_inspections_contract_asset
    ON public.solar_inspection_records (contract_id, asset_id, inspected_at DESC);

-- 6. Additive Foreign Key Links on Bookings & Work Occurrences
ALTER TABLE public.bookings
    ADD COLUMN IF NOT EXISTS contract_id UUID NULL REFERENCES public.contracts(id) ON DELETE RESTRICT;

ALTER TABLE public.work_occurrences
    ADD COLUMN IF NOT EXISTS contract_id UUID NULL REFERENCES public.contracts(id) ON DELETE RESTRICT;

COMMIT;
