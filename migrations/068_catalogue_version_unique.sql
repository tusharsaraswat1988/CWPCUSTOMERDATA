-- =========================================================================
-- Migration 068: Ensure UNIQUE (service_id, version_number) on service_versions
-- Additive only; package_versions already has uq_package_version_num.
-- =========================================================================

BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_service_version_num'
          AND connamespace = 'public'::regnamespace
    ) THEN
        ALTER TABLE public.service_versions
            ADD CONSTRAINT uq_service_version_num UNIQUE (service_id, version_number);
    END IF;
END $$;

COMMIT;
