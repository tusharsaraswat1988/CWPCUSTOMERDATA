-- =========================================================================
-- Migration 053: Phase 4 — Booking, Calendar, Slot & Work Execution (SCHEMA-ONLY)
-- NOT EXECUTED: Requires 049–052 + explicit Phase 4 DDL authorization.
-- =========================================================================

BEGIN;

-- 1. Operational Hours & Capacity Configuration
CREATE TABLE IF NOT EXISTS public.operating_hours (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE CASCADE,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE CASCADE,
    zone_id UUID NULL REFERENCES public.zones(id) ON DELETE CASCADE,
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

-- 2. Operational Closures & Special Working Days
CREATE TABLE IF NOT EXISTS public.operational_closures (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE CASCADE,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE CASCADE,
    zone_id UUID NULL REFERENCES public.zones(id) ON DELETE CASCADE,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    closure_policy VARCHAR(20) NULL CHECK (closure_policy IS NULL OR closure_policy IN ('exclude', 'reschedule', 'carry_forward')),
    is_special_working_day BOOLEAN NOT NULL DEFAULT FALSE,
    reason TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_closure_dates CHECK (end_date >= start_date)
);

-- 3. Atomic Slot Reservations
CREATE TABLE IF NOT EXISTS public.slot_reservations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    zone_id UUID NULL REFERENCES public.zones(id) ON DELETE RESTRICT,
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

CREATE INDEX IF NOT EXISTS idx_slot_res_lookup ON public.slot_reservations (city_id, slot_date, status);

-- 4. Work Occurrences & Append-Only Assignment History
CREATE TABLE IF NOT EXISTS public.work_occurrences (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id UUID NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
    customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    zone_id UUID NULL REFERENCES public.zones(id) ON DELETE RESTRICT,
    scheduled_date DATE NOT NULL,
    scheduled_time TIME NULL,
    assigned_staff_id UUID NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    work_status VARCHAR(30) NOT NULL DEFAULT 'unassigned'
        CHECK (work_status IN ('unassigned', 'assigned', 'in_progress', 'completed', 'customer_unavailable', 'company_missed', 'rescheduled', 'cancelled', 'failed')),
    cycle_start DATE NULL,
    cycle_end DATE NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_work_occ_booking_date UNIQUE (booking_id, scheduled_date)
);

CREATE TABLE IF NOT EXISTS public.work_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    work_occurrence_id UUID NOT NULL REFERENCES public.work_occurrences(id) ON DELETE CASCADE,
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
    assignment_type VARCHAR(20) NOT NULL DEFAULT 'primary' CHECK (assignment_type IN ('primary', 'temp_cover', 'reassigned')),
    assigned_by VARCHAR(100) NULL,
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 5. Company-Missed Carry-Forward Obligations
CREATE TABLE IF NOT EXISTS public.carry_forward_obligations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id UUID NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
    original_date DATE NOT NULL,
    reason TEXT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'scheduled', 'fulfilled', 'settled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 6. Additive Booking Lifecycle Columns
ALTER TABLE public.bookings
    ADD COLUMN IF NOT EXISTS booking_status VARCHAR(30) NULL,
    ADD COLUMN IF NOT EXISTS work_status VARCHAR(30) NULL,
    ADD COLUMN IF NOT EXISTS entitlement_status VARCHAR(30) NULL,
    ADD COLUMN IF NOT EXISTS invoice_status VARCHAR(30) NULL DEFAULT 'not_issued',
    ADD COLUMN IF NOT EXISTS purchase_snapshot_id UUID NULL REFERENCES public.purchase_snapshots(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(160) NULL UNIQUE;

COMMIT;
