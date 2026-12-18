-- =========================================================================
-- Migration 061: Service Operational Duration & Scheduling Readiness
-- Forward-only, idempotent migration for public.services.
-- Adds operational duration, buffers, team size, and required skills.
-- =========================================================================

BEGIN;

ALTER TABLE public.services
    ADD COLUMN IF NOT EXISTS duration_minutes INTEGER NULL,
    ADD COLUMN IF NOT EXISTS buffer_before_minutes INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS buffer_after_minutes INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS required_team_size INTEGER NULL,
    ADD COLUMN IF NOT EXISTS required_skills TEXT[] NOT NULL DEFAULT '{}';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_services_duration_minutes_positive'
    ) THEN
        ALTER TABLE public.services
            ADD CONSTRAINT chk_services_duration_minutes_positive
            CHECK (duration_minutes IS NULL OR (duration_minutes > 0 AND duration_minutes <= 1440));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_services_buffer_before_nonneg'
    ) THEN
        ALTER TABLE public.services
            ADD CONSTRAINT chk_services_buffer_before_nonneg
            CHECK (buffer_before_minutes >= 0 AND buffer_before_minutes <= 240);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_services_buffer_after_nonneg'
    ) THEN
        ALTER TABLE public.services
            ADD CONSTRAINT chk_services_buffer_after_nonneg
            CHECK (buffer_after_minutes >= 0 AND buffer_after_minutes <= 240);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_services_required_team_size_positive'
    ) THEN
        ALTER TABLE public.services
            ADD CONSTRAINT chk_services_required_team_size_positive
            CHECK (required_team_size IS NULL OR (required_team_size > 0 AND required_team_size <= 20));
    END IF;
END $$;

COMMIT;
