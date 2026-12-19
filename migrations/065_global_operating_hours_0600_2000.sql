-- =========================================================================
-- Migration 065: Global Default Operating Hours Policy (06:00 AM - 08:00 PM)
-- Depends on: 062_operating_calendar_capacity_engine.sql
-- Forward-only, idempotent migration:
--   1. Sets column defaults on public.operating_hours to 06:00-20:00, Mon-Sun.
--   2. Seeds an active global default row (06:00-20:00, all 7 days open)
--      only when no active global operating_hours row exists.
-- =========================================================================

BEGIN;

ALTER TABLE public.operating_hours
    ALTER COLUMN open_time SET DEFAULT '06:00',
    ALTER COLUMN close_time SET DEFAULT '20:00',
    ALTER COLUMN weekly_off_days SET DEFAULT '{}',
    ALTER COLUMN working_days SET DEFAULT '{0,1,2,3,4,5,6}';

INSERT INTO public.operating_hours (
    business_unit_id,
    city_id,
    zone_id,
    open_time,
    close_time,
    slot_step_minutes,
    hourly_capacity,
    weekly_off_days,
    working_days,
    weekly_windows_json,
    timezone,
    is_active,
    updated_by
)
SELECT
    NULL,
    NULL,
    NULL,
    '06:00'::time,
    '20:00'::time,
    15,
    8,
    '{}'::integer[],
    '{0,1,2,3,4,5,6}'::integer[],
    '{}'::jsonb,
    'Asia/Kolkata',
    TRUE,
    'migration_065'
WHERE NOT EXISTS (
    SELECT 1
    FROM public.operating_hours
    WHERE is_active = TRUE
      AND business_unit_id IS NULL
      AND city_id IS NULL
      AND zone_id IS NULL
);

COMMIT;
