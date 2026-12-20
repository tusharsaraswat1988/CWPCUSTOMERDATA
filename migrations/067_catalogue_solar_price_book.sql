-- =========================================================================
-- Migration 067: Catalogue tax_display_mode & Solar Plan Slabs (B2a)
-- Additive only. Zero rate seeds. Existing solar_pricing_tiers marked legacy.
-- =========================================================================

BEGIN;

-- 1. Display-only GST mode on catalogue entities (stored prices remain ex-GST base)
ALTER TABLE public.services
    ADD COLUMN IF NOT EXISTS tax_display_mode VARCHAR(20) NOT NULL DEFAULT 'exclusive';
ALTER TABLE public.services
    DROP CONSTRAINT IF EXISTS chk_services_tax_display_mode;
ALTER TABLE public.services
    ADD CONSTRAINT chk_services_tax_display_mode CHECK (tax_display_mode IN ('inclusive', 'exclusive'));

ALTER TABLE public.packages
    ADD COLUMN IF NOT EXISTS tax_display_mode VARCHAR(20) NOT NULL DEFAULT 'inclusive';
ALTER TABLE public.packages
    DROP CONSTRAINT IF EXISTS chk_packages_tax_display_mode;
ALTER TABLE public.packages
    ADD CONSTRAINT chk_packages_tax_display_mode CHECK (tax_display_mode IN ('inclusive', 'exclusive'));

ALTER TABLE public.addons
    ADD COLUMN IF NOT EXISTS tax_display_mode VARCHAR(20) NOT NULL DEFAULT 'exclusive';
ALTER TABLE public.addons
    DROP CONSTRAINT IF EXISTS chk_addons_tax_display_mode;
ALTER TABLE public.addons
    ADD CONSTRAINT chk_addons_tax_display_mode CHECK (tax_display_mode IN ('inclusive', 'exclusive'));

ALTER TABLE public.service_versions
    ADD COLUMN IF NOT EXISTS tax_display_mode VARCHAR(20) NOT NULL DEFAULT 'exclusive';
ALTER TABLE public.service_versions
    DROP CONSTRAINT IF EXISTS chk_service_versions_tax_display_mode;
ALTER TABLE public.service_versions
    ADD CONSTRAINT chk_service_versions_tax_display_mode CHECK (tax_display_mode IN ('inclusive', 'exclusive'));

ALTER TABLE public.package_versions
    ADD COLUMN IF NOT EXISTS tax_display_mode VARCHAR(20) NOT NULL DEFAULT 'inclusive';
ALTER TABLE public.package_versions
    DROP CONSTRAINT IF EXISTS chk_package_versions_tax_display_mode;
ALTER TABLE public.package_versions
    ADD CONSTRAINT chk_package_versions_tax_display_mode CHECK (tax_display_mode IN ('inclusive', 'exclusive'));

-- 2. Mark legacy solar_pricing_tiers rows without mutating or deleting them
ALTER TABLE public.solar_pricing_tiers
    ADD COLUMN IF NOT EXISTS is_legacy BOOLEAN NOT NULL DEFAULT TRUE;

-- 3. Version-scoped Solar Plan Slabs (plan_type x panel_slab, zero hardcoded rates)
CREATE TABLE IF NOT EXISTS public.solar_plan_slabs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    package_version_id UUID NULL REFERENCES public.package_versions(id) ON DELETE CASCADE,
    service_version_id UUID NULL REFERENCES public.service_versions(id) ON DELETE CASCADE,
    slab_label VARCHAR(80) NOT NULL,
    min_panels INTEGER NOT NULL CHECK (min_panels >= 1),
    max_panels INTEGER NULL CHECK (max_panels IS NULL OR max_panels >= min_panels),
    per_panel_rate NUMERIC(12,2) NULL CHECK (per_panel_rate IS NULL OR per_panel_rate >= 0),
    requires_negotiated_quote BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_solar_plan_slab_owner CHECK (
        (package_version_id IS NOT NULL AND service_version_id IS NULL) OR
        (package_version_id IS NULL AND service_version_id IS NOT NULL)
    ),
    CONSTRAINT chk_solar_plan_slab_rate_or_quote CHECK (
        (requires_negotiated_quote = TRUE) OR (per_panel_rate IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS idx_solar_plan_slabs_pkg_ver
    ON public.solar_plan_slabs (package_version_id, min_panels);

CREATE INDEX IF NOT EXISTS idx_solar_plan_slabs_svc_ver
    ON public.solar_plan_slabs (service_version_id, min_panels);

COMMIT;
