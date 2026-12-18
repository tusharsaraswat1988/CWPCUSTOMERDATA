-- =========================================================================
-- Migration 062: Operating Calendar & Capacity Engine (Workstream 02)
-- Forward-only, idempotent migration for DB-DEV.
-- Ensures operating_hours, operational_closures, slot_reservations exist
-- and adds weekly windows, partial closures, effective dates, and audit log.
-- =========================================================================

BEGIN;

-- 1. Operational Hours & Capacity Configuration
CREATE TABLE IF NOT EXISTS public.operating_hours (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE CASCADE,
    city_id UUID NULL,
    zone_id UUID NULL,
    open_time TIME NOT NULL DEFAULT '08:00',
    close_time TIME NOT NULL DEFAULT '18:00',
    slot_step_minutes INTEGER NOT NULL DEFAULT 15 CHECK (slot_step_minutes >= 5),
    hourly_capacity INTEGER NOT NULL DEFAULT 8 CHECK (hourly_capacity >= 1),
    weekly_off_days INTEGER[] NOT NULL DEFAULT '{}',
    working_days INTEGER[] NOT NULL DEFAULT '{0,1,2,3,4,5,6}',
    timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE public.operating_hours
    ADD COLUMN IF NOT EXISTS service_id UUID NULL REFERENCES public.services(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS service_category VARCHAR(40) NULL,
    ADD COLUMN IF NOT EXISTS weekly_windows_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS effective_from DATE NULL,
    ADD COLUMN IF NOT EXISTS effective_to DATE NULL,
    ADD COLUMN IF NOT EXISTS updated_by VARCHAR(100) NULL;

-- 2. Operational Closures & Special Working Days
CREATE TABLE IF NOT EXISTS public.operational_closures (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE CASCADE,
    city_id UUID NULL,
    zone_id UUID NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    closure_policy VARCHAR(20) NULL CHECK (closure_policy IS NULL OR closure_policy IN ('exclude', 'reschedule', 'carry_forward')),
    is_special_working_day BOOLEAN NOT NULL DEFAULT FALSE,
    reason TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_closure_dates CHECK (end_date >= start_date)
);

ALTER TABLE public.operational_closures
    ADD COLUMN IF NOT EXISTS closure_name VARCHAR(120) NULL,
    ADD COLUMN IF NOT EXISTS closure_type VARCHAR(20) NOT NULL DEFAULT 'full_day',
    ADD COLUMN IF NOT EXISTS partial_windows_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS special_windows_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS created_by VARCHAR(100) NULL;

-- 3. Atomic Slot Reservations
CREATE TABLE IF NOT EXISTS public.slot_reservations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL,
    zone_id UUID NULL,
    booking_id UUID NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
    slot_date DATE NOT NULL,
    slot_time TIME NOT NULL,
    duration_minutes INTEGER NOT NULL DEFAULT 30 CHECK (duration_minutes > 0),
    status VARCHAR(20) NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'confirmed', 'released', 'expired')),
    idempotency_key VARCHAR(160) NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    confirmed_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE public.slot_reservations
    ADD COLUMN IF NOT EXISTS service_id UUID NULL REFERENCES public.services(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS buffer_before_minutes INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS buffer_after_minutes INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_slot_res_lookup ON public.slot_reservations (city_id, slot_date, status);

-- 4. Operating Calendar Audit Log
CREATE TABLE IF NOT EXISTS public.operating_calendar_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_type VARCHAR(40) NOT NULL,
    entity_id UUID NULL,
    business_unit_id UUID NULL,
    city_id UUID NULL,
    zone_id UUID NULL,
    action VARCHAR(40) NOT NULL,
    previous_value JSONB NULL,
    new_value JSONB NULL,
    effective_date DATE NULL,
    changed_by VARCHAR(100) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

COMMIT;
