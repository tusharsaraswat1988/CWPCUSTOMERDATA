-- =========================================================================
-- Migration 063: Entitlement-Aware Service Visit Scheduling (Workstream 03)
-- Forward-only, idempotent migration for DB-DEV.
-- Links public.service_jobs to booking_consumables and slot_reservations.
-- =========================================================================

BEGIN;

ALTER TABLE public.service_jobs
    ADD COLUMN IF NOT EXISTS consumable_id UUID NULL REFERENCES public.booking_consumables(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS slot_reservation_id UUID NULL REFERENCES public.slot_reservations(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS scheduled_time TIME NULL,
    ADD COLUMN IF NOT EXISTS duration_minutes INTEGER NULL CHECK (duration_minutes IS NULL OR duration_minutes > 0),
    ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(160) NULL UNIQUE;

CREATE INDEX IF NOT EXISTS idx_service_jobs_consumable ON public.service_jobs (consumable_id, scheduled_date, status);

CREATE TABLE IF NOT EXISTS public.entitlement_visit_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id UUID NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
    consumable_id UUID NOT NULL REFERENCES public.booking_consumables(id) ON DELETE CASCADE,
    service_job_id UUID NULL REFERENCES public.service_jobs(id) ON DELETE SET NULL,
    slot_reservation_id UUID NULL REFERENCES public.slot_reservations(id) ON DELETE SET NULL,
    event_type VARCHAR(40) NOT NULL CHECK (event_type IN ('reserved', 'started', 'completed', 'consumed', 'cancelled', 'rescheduled', 'released')),
    actor VARCHAR(100) NULL,
    reason TEXT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

COMMIT;
