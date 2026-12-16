-- =========================================================================
-- Migration 057: Reconcile Dormant SEE Tables with Phase 3 (052) Schema
-- Additive & non-destructive: preserves existing 2 service_versions rows.
-- =========================================================================

BEGIN;

-- 1. service_versions
ALTER TABLE public.service_versions
    ADD COLUMN IF NOT EXISTS version_number INTEGER NULL,
    ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'draft',
    ADD COLUMN IF NOT EXISTS all_cities BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS city_ids UUID[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS zone_ids UUID[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS effective_from TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS effective_to TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS pricing_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS published_by VARCHAR(100) NULL;

UPDATE public.service_versions
SET version_number = COALESCE(version_number, version, 1),
    pricing_json = COALESCE(pricing_json, snapshot, '{}'::jsonb)
WHERE version_number IS NULL;

ALTER TABLE public.service_versions
    ALTER COLUMN version DROP NOT NULL,
    ALTER COLUMN snapshot DROP NOT NULL;

-- 2. purchase_snapshots
ALTER TABLE public.purchase_snapshots
    ADD COLUMN IF NOT EXISTS business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS package_version_id UUID NULL REFERENCES public.package_versions(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS pricing_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.purchase_snapshots
    ALTER COLUMN package_code DROP NOT NULL,
    ALTER COLUMN package_name DROP NOT NULL;

-- 3. entitlement_accounts
ALTER TABLE public.entitlement_accounts
    ADD COLUMN IF NOT EXISTS asset_id UUID NULL;

ALTER TABLE public.entitlement_accounts
    ALTER COLUMN entitlement_kind SET DEFAULT 'wash';

-- 4. entitlement_ledger
ALTER TABLE public.entitlement_ledger
    ADD COLUMN IF NOT EXISTS event_type VARCHAR(30) NULL,
    ADD COLUMN IF NOT EXISTS work_occurrence_id UUID NULL;

ALTER TABLE public.entitlement_ledger
    ALTER COLUMN entry_type DROP NOT NULL,
    ALTER COLUMN reason DROP NOT NULL;

COMMIT;
