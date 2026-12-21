-- =========================================================================
-- Migration 074: B6 Solar Contracts, Pricing Quotes, Visits & Staff Rules
-- Additive, idempotent, reproducible from blank DB via migrate.js.
-- =========================================================================

BEGIN;

-- -------------------------------------------------------------------------
-- 1. Solar Sites (solar_installations) & Panel-Count History
-- -------------------------------------------------------------------------
ALTER TABLE public.solar_installations
    ADD COLUMN IF NOT EXISTS site_label VARCHAR(120) NULL,
    ADD COLUMN IF NOT EXISTS business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS zone_id UUID NULL REFERENCES public.zones(id) ON DELETE RESTRICT;

CREATE TABLE IF NOT EXISTS public.solar_panel_count_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    solar_installation_id UUID NOT NULL REFERENCES public.solar_installations(id) ON DELETE CASCADE,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
    previous_panel_count INTEGER NOT NULL CHECK (previous_panel_count > 0),
    new_panel_count INTEGER NOT NULL CHECK (new_panel_count > 0),
    reason TEXT NULL,
    changed_by VARCHAR(100) NOT NULL DEFAULT 'admin',
    changed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_solar_panel_history_inst
    ON public.solar_panel_count_history (solar_installation_id, changed_at DESC);

-- -------------------------------------------------------------------------
-- 2. Immutable Solar Quotes
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.solar_quotes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    quote_number VARCHAR(64) NOT NULL UNIQUE,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    solar_installation_id UUID NOT NULL REFERENCES public.solar_installations(id) ON DELETE RESTRICT,
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    zone_id UUID NULL REFERENCES public.zones(id) ON DELETE RESTRICT,
    package_version_id UUID NULL REFERENCES public.package_versions(id) ON DELETE RESTRICT,
    service_version_id UUID NULL REFERENCES public.service_versions(id) ON DELETE RESTRICT,
    panel_count_snapshot INTEGER NOT NULL CHECK (panel_count_snapshot > 0),
    pricing_model VARCHAR(30) NOT NULL CHECK (pricing_model IN ('annual_panel', 'per_visit_panel', 'negotiated_fixed')),
    slab_calculation_method VARCHAR(20) NOT NULL DEFAULT 'single_slab' CHECK (slab_calculation_method IN ('single_slab', 'progressive')),
    visit_count INTEGER NOT NULL DEFAULT 1 CHECK (visit_count >= 1),
    base_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    addons_subtotal NUMERIC(12,2) NOT NULL DEFAULT 0,
    discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    taxable_subtotal NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 0,
    tax_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    total_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    pricing_hash VARCHAR(128) NOT NULL,
    quote_snapshot JSONB NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'quoted' CHECK (status IN ('draft', 'quoted', 'accepted', 'expired', 'cancelled')),
    valid_until DATE NULL,
    accepted_at TIMESTAMPTZ NULL,
    accepted_by VARCHAR(100) NULL,
    contract_id UUID NULL REFERENCES public.contracts(id) ON DELETE SET NULL,
    created_by VARCHAR(100) NOT NULL DEFAULT 'admin',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_solar_quotes_customer
    ON public.solar_quotes (customer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_solar_quotes_site
    ON public.solar_quotes (solar_installation_id, created_at DESC);

-- -------------------------------------------------------------------------
-- 3. Canonical Solar Contract Lifecycle Extensions
-- -------------------------------------------------------------------------
ALTER TABLE public.contracts
    DROP CONSTRAINT IF EXISTS contracts_status_check;

ALTER TABLE public.contracts
    ADD CONSTRAINT contracts_status_check
    CHECK (status::text = ANY (ARRAY[
        'draft'::character varying,
        'quoted'::character varying,
        'accepted'::character varying,
        'pending_confirmation'::character varying,
        'active'::character varying,
        'visits_due'::character varying,
        'completed'::character varying,
        'suspended'::character varying,
        'on_hold'::character varying,
        'expired'::character varying,
        'renewal_pending'::character varying,
        'renewed'::character varying,
        'cancelled'::character varying,
        'terminated'::character varying,
        'closed'::character varying
    ]::text[]));

ALTER TABLE public.contracts
    ADD COLUMN IF NOT EXISTS quote_id UUID NULL REFERENCES public.solar_quotes(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS pricing_model VARCHAR(30) NULL,
    ADD COLUMN IF NOT EXISTS panel_count_snapshot INTEGER NULL,
    ADD COLUMN IF NOT EXISTS planned_visits INTEGER NULL,
    ADD COLUMN IF NOT EXISTS next_visit_date DATE NULL;

-- -------------------------------------------------------------------------
-- 4. Solar Visit Scheduling on Canonical work_occurrences & Add-ons
-- -------------------------------------------------------------------------
ALTER TABLE public.work_occurrences
    ALTER COLUMN booking_id DROP NOT NULL;

ALTER TABLE public.work_occurrences
    ADD COLUMN IF NOT EXISTS contract_visit_number INTEGER NULL,
    ADD COLUMN IF NOT EXISTS solar_installation_id UUID NULL REFERENCES public.solar_installations(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS entitlement_account_id UUID NULL REFERENCES public.entitlement_accounts(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS entitlement_ledger_id UUID NULL REFERENCES public.entitlement_ledger(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS completion_proof JSONB NULL,
    ADD COLUMN IF NOT EXISTS rescheduled_from_date DATE NULL,
    ADD COLUMN IF NOT EXISTS reschedule_reason TEXT NULL,
    ADD COLUMN IF NOT EXISTS cancellation_reason TEXT NULL,
    ADD COLUMN IF NOT EXISTS outcome_notes TEXT NULL,
    ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS completed_by VARCHAR(100) NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_work_occ_contract_visit
    ON public.work_occurrences (contract_id, contract_visit_number)
    WHERE contract_id IS NOT NULL AND contract_visit_number IS NOT NULL AND work_status <> 'cancelled';

CREATE UNIQUE INDEX IF NOT EXISTS uq_work_occ_entitlement_ledger
    ON public.work_occurrences (entitlement_ledger_id)
    WHERE entitlement_ledger_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_work_occ_contract_date
    ON public.work_occurrences (contract_id, scheduled_date)
    WHERE contract_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.solar_visit_addons (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    contract_id UUID NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
    work_occurrence_id UUID NULL REFERENCES public.work_occurrences(id) ON DELETE CASCADE,
    entitlement_account_id UUID NULL REFERENCES public.entitlement_accounts(id) ON DELETE RESTRICT,
    addon_id UUID NULL REFERENCES public.addons(id) ON DELETE RESTRICT,
    addon_version_id UUID NULL REFERENCES public.addon_versions(id) ON DELETE RESTRICT,
    addon_name VARCHAR(150) NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
    unit_price NUMERIC(12,2) NOT NULL DEFAULT 0,
    is_free BOOLEAN NOT NULL DEFAULT FALSE,
    status VARCHAR(30) NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'performed', 'cancelled')),
    entitlement_ledger_id UUID NULL REFERENCES public.entitlement_ledger(id) ON DELETE RESTRICT,
    performed_at TIMESTAMPTZ NULL,
    performed_by VARCHAR(100) NULL,
    idempotency_key VARCHAR(160) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_solar_visit_addons_ledger
    ON public.solar_visit_addons (entitlement_ledger_id)
    WHERE entitlement_ledger_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_solar_visit_addons_idempotency
    ON public.solar_visit_addons (idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_solar_visit_addons_occ
    ON public.solar_visit_addons (work_occurrence_id);

-- -------------------------------------------------------------------------
-- 5. Workforce: Weekly-Off Substitutions & Training Sessions/Attendance
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_weekly_off_substitutions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
    original_off_date DATE NOT NULL,
    substitute_off_date DATE NOT NULL,
    reason TEXT NOT NULL,
    authorized_by VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_staff_weekly_off_sub UNIQUE (staff_id, original_off_date),
    CONSTRAINT chk_weekly_off_sub_diff CHECK (original_off_date <> substitute_off_date)
);

CREATE TABLE IF NOT EXISTS public.training_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    title VARCHAR(150) NOT NULL,
    training_date DATE NOT NULL,
    start_time TIME NULL,
    end_time TIME NULL,
    pay_treatment VARCHAR(30) NOT NULL DEFAULT 'paid_full'
        CHECK (pay_treatment IN ('paid_full', 'paid_half', 'unpaid', 'stipend')),
    stipend_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
    notes TEXT NULL,
    created_by VARCHAR(100) NOT NULL DEFAULT 'admin',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_training_sessions_bu_date
    ON public.training_sessions (business_unit_id, training_date DESC);

CREATE TABLE IF NOT EXISTS public.training_attendance (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    training_session_id UUID NOT NULL REFERENCES public.training_sessions(id) ON DELETE CASCADE,
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
    attendance_status VARCHAR(30) NOT NULL DEFAULT 'enrolled'
        CHECK (attendance_status IN ('enrolled', 'attended', 'absent', 'excused')),
    marked_by VARCHAR(100) NULL,
    marked_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_training_attendance_staff UNIQUE (training_session_id, staff_id)
);

COMMIT;
