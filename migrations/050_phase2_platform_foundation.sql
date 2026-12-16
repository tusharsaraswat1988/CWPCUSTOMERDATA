-- =========================================================================
-- Migration 050: Phase 2 — Canonical Platform Foundation (SCHEMA-ONLY)
-- NOT EXECUTED: Requires Phase 1C (049) + explicit Phase 2 DDL authorization.
-- =========================================================================

BEGIN;

-- 1. Cities (Business Unit -> City)
CREATE TABLE IF NOT EXISTS public.cities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    code VARCHAR(20) NOT NULL UNIQUE,
    name VARCHAR(80) NOT NULL,
    state_name VARCHAR(80) NOT NULL DEFAULT 'Uttar Pradesh',
    state_code CHAR(2) NOT NULL DEFAULT '09',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Reconcile dormant prod public.cities columns if table pre-existed untracked
ALTER TABLE public.cities
    ADD COLUMN IF NOT EXISTS business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS code VARCHAR(20) NULL,
    ADD COLUMN IF NOT EXISTS state_name VARCHAR(80) NOT NULL DEFAULT 'Uttar Pradesh',
    ADD COLUMN IF NOT EXISTS state_code CHAR(2) NOT NULL DEFAULT '09',
    ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS idx_cities_bu ON public.cities (business_unit_id) WHERE is_active = TRUE;

-- 2. Zones (City -> Zone)
CREATE TABLE IF NOT EXISTS public.zones (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    city_id UUID NOT NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    code VARCHAR(30) NOT NULL,
    name VARCHAR(100) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_zones_city_code UNIQUE (city_id, code)
);

-- Reconcile dormant prod public.zones columns if table pre-existed untracked
ALTER TABLE public.zones
    ADD COLUMN IF NOT EXISTS city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS code VARCHAR(30) NULL,
    ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS idx_zones_city ON public.zones (city_id) WHERE is_active = TRUE;

-- 3. Explicit City & Zone Access Tables (D-17 RBAC)
CREATE TABLE IF NOT EXISTS public.user_city_access (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_user_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE CASCADE,
    city_id UUID NOT NULL REFERENCES public.cities(id) ON DELETE CASCADE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    granted_by VARCHAR(100) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    revoked_at TIMESTAMPTZ NULL,
    CONSTRAINT uq_user_city_access UNIQUE (admin_user_id, city_id)
);

CREATE TABLE IF NOT EXISTS public.user_zone_access (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_user_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE CASCADE,
    zone_id UUID NOT NULL REFERENCES public.zones(id) ON DELETE CASCADE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    granted_by VARCHAR(100) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    revoked_at TIMESTAMPTZ NULL,
    CONSTRAINT uq_user_zone_access UNIQUE (admin_user_id, zone_id)
);

-- 4. Additive Nullable Scope Columns on Operational Tables
ALTER TABLE public.customers
    ADD COLUMN IF NOT EXISTS business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS zone_id UUID NULL REFERENCES public.zones(id) ON DELETE RESTRICT;

ALTER TABLE public.service_locations
    ADD COLUMN IF NOT EXISTS city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS zone_id UUID NULL REFERENCES public.zones(id) ON DELETE RESTRICT;

ALTER TABLE public.staff
    ADD COLUMN IF NOT EXISTS business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS zone_id UUID NULL REFERENCES public.zones(id) ON DELETE RESTRICT;

ALTER TABLE public.routes
    ADD COLUMN IF NOT EXISTS business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS zone_id UUID NULL REFERENCES public.zones(id) ON DELETE RESTRICT;

-- 5. Persistent Rate Limiting & CAPTCHA Nonces (S-13)
CREATE TABLE IF NOT EXISTS public.auth_rate_limits (
    bucket_key VARCHAR(200) PRIMARY KEY,
    bucket_type VARCHAR(30) NOT NULL,
    attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    first_fail_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    window_start TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    locked_until TIMESTAMPTZ NULL,
    recently_locked BOOLEAN NOT NULL DEFAULT FALSE,
    expires_at TIMESTAMPTZ NOT NULL,
    metadata JSONB NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_expires ON public.auth_rate_limits (expires_at);

-- 6. Persistent Cron / Job Execution Logs (OBS-01..04)
CREATE TABLE IF NOT EXISTS public.job_execution_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_name VARCHAR(80) NOT NULL,
    correlation_id VARCHAR(64) NULL,
    status VARCHAR(20) NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'skipped')),
    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TIMESTAMPTZ NULL,
    duration_ms INTEGER NULL,
    records_processed INTEGER NOT NULL DEFAULT 0,
    error_summary TEXT NULL,
    metadata JSONB NULL
);

CREATE INDEX IF NOT EXISTS idx_job_exec_logs_name_started ON public.job_execution_logs (job_name, started_at DESC);

-- 7. Idempotency Keys & Domain Outbox Events (Package G)
CREATE TABLE IF NOT EXISTS public.idempotency_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope VARCHAR(80) NOT NULL,
    idempotency_key VARCHAR(160) NOT NULL,
    request_hash CHAR(64) NOT NULL,
    status VARCHAR(20) NOT NULL CHECK (status IN ('in_progress', 'completed', 'failed')),
    response_status INTEGER NULL,
    response_body JSONB NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_idempotency_scope_key UNIQUE (scope, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_idempotency_expires ON public.idempotency_keys (expires_at);

CREATE TABLE IF NOT EXISTS public.domain_outbox_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    aggregate_type VARCHAR(60) NOT NULL,
    aggregate_id UUID NOT NULL,
    event_type VARCHAR(100) NOT NULL,
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    correlation_id VARCHAR(64) NULL,
    idempotency_key VARCHAR(160) NULL,
    payload JSONB NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'dispatched', 'failed', 'dead_letter')),
    retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
    next_retry_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_error TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    dispatched_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_outbox_pending ON public.domain_outbox_events (status, next_retry_at) WHERE status IN ('pending', 'failed');

COMMIT;
