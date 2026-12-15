-- =========================================================================
-- Migration 052: Phase 3 — Catalogue, Pricing, Add-ons & Entitlements (SCHEMA-ONLY)
-- NOT EXECUTED: Requires 049, 050, 051 + explicit Phase 3 DDL authorization.
-- Reuses existing dormant prod SEE tables where present (never drops/recreates).
-- =========================================================================

BEGIN;

-- 1. Extend public.services for multi-city & future categories
ALTER TABLE public.services
    ADD COLUMN IF NOT EXISTS service_code VARCHAR(50) NULL,
    ADD COLUMN IF NOT EXISTS service_model VARCHAR(30) NOT NULL DEFAULT 'one_time',
    ADD COLUMN IF NOT EXISTS asset_type VARCHAR(20) NOT NULL DEFAULT 'vehicle',
    ADD COLUMN IF NOT EXISTS config_json JSONB NULL;

-- 2. Immutable Service Versions (reuses dormant table if present)
CREATE TABLE IF NOT EXISTS public.service_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_id UUID NOT NULL REFERENCES public.services(id) ON DELETE RESTRICT,
    version_number INTEGER NOT NULL CHECK (version_number > 0),
    status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'retired')),
    all_cities BOOLEAN NOT NULL DEFAULT FALSE,
    city_ids UUID[] NOT NULL DEFAULT '{}',
    zone_ids UUID[] NOT NULL DEFAULT '{}',
    effective_from TIMESTAMPTZ NULL,
    effective_to TIMESTAMPTZ NULL,
    pricing_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    published_at TIMESTAMPTZ NULL,
    published_by VARCHAR(100) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_service_version_num UNIQUE (service_id, version_number)
);

-- 3. Immutable Package Versions
CREATE TABLE IF NOT EXISTS public.package_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    package_id UUID NOT NULL REFERENCES public.packages(id) ON DELETE RESTRICT,
    version_number INTEGER NOT NULL CHECK (version_number > 0),
    status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'retired')),
    all_cities BOOLEAN NOT NULL DEFAULT FALSE,
    city_ids UUID[] NOT NULL DEFAULT '{}',
    zone_ids UUID[] NOT NULL DEFAULT '{}',
    effective_from TIMESTAMPTZ NULL,
    effective_to TIMESTAMPTZ NULL,
    validity_days INTEGER NOT NULL DEFAULT 30 CHECK (validity_days > 0),
    pricing_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    included_services_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    published_at TIMESTAMPTZ NULL,
    published_by VARCHAR(100) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_package_version_num UNIQUE (package_id, version_number)
);

-- 4. Immutable Add-on Versions
CREATE TABLE IF NOT EXISTS public.addon_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    addon_id UUID NOT NULL REFERENCES public.addons(id) ON DELETE RESTRICT,
    version_number INTEGER NOT NULL CHECK (version_number > 0),
    status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'retired')),
    all_cities BOOLEAN NOT NULL DEFAULT FALSE,
    city_ids UUID[] NOT NULL DEFAULT '{}',
    applicable_service_codes TEXT[] NOT NULL DEFAULT '{}',
    applicable_package_codes TEXT[] NOT NULL DEFAULT '{}',
    min_qty INTEGER NOT NULL DEFAULT 1 CHECK (min_qty >= 1),
    max_qty INTEGER NOT NULL DEFAULT 10 CHECK (max_qty >= min_qty),
    pricing_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    published_at TIMESTAMPTZ NULL,
    published_by VARCHAR(100) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_addon_version_num UNIQUE (addon_id, version_number)
);

-- 5. Purchase Snapshots (reuses dormant prod table if present)
CREATE TABLE IF NOT EXISTS public.purchase_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_reference VARCHAR(120) NOT NULL UNIQUE,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    package_id UUID NULL REFERENCES public.packages(id) ON DELETE RESTRICT,
    package_version_id UUID NULL REFERENCES public.package_versions(id) ON DELETE RESTRICT,
    pricing_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_by VARCHAR(100) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 6. Entitlement Accounts & Append-Only Ledger (reuses dormant prod tables if present)
CREATE TABLE IF NOT EXISTS public.entitlement_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    purchase_snapshot_id UUID NOT NULL REFERENCES public.purchase_snapshots(id) ON DELETE RESTRICT,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    service_id UUID NULL REFERENCES public.services(id) ON DELETE RESTRICT,
    asset_id UUID NULL,
    purchased_qty INTEGER NOT NULL CHECK (purchased_qty > 0),
    adjusted_qty INTEGER NOT NULL DEFAULT 0,
    reserved_qty INTEGER NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
    consumed_qty INTEGER NOT NULL DEFAULT 0 CHECK (consumed_qty >= 0),
    expired_qty INTEGER NOT NULL DEFAULT 0 CHECK (expired_qty >= 0),
    refunded_qty INTEGER NOT NULL DEFAULT 0 CHECK (refunded_qty >= 0),
    remaining_qty INTEGER NOT NULL CHECK (remaining_qty >= 0),
    valid_from TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    valid_to TIMESTAMPTZ NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'exhausted', 'expired', 'cancelled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_entitlement_balance CHECK (
        remaining_qty = purchased_qty + adjusted_qty - reserved_qty - consumed_qty - expired_qty - refunded_qty
    )
);

CREATE TABLE IF NOT EXISTS public.entitlement_ledger (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entitlement_account_id UUID NOT NULL REFERENCES public.entitlement_accounts(id) ON DELETE RESTRICT,
    event_type VARCHAR(30) NOT NULL CHECK (event_type IN ('issue', 'reserve', 'consume', 'release', 'reverse', 'adjust', 'expire', 'cancel')),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
    work_occurrence_id UUID NULL,
    idempotency_key VARCHAR(160) NULL UNIQUE,
    actor VARCHAR(100) NULL,
    reason TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

COMMIT;
