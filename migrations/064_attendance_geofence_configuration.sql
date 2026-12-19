-- =========================================================================
-- Migration 064: Attendance Geofence Configuration & Validation Evidence
-- Workstream: WS-05
-- Forward-only, idempotent migration for scoped geofence configuration,
-- immutable configuration audit history, and attendance validation evidence.
-- =========================================================================

CREATE TABLE IF NOT EXISTS public.attendance_geofences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  site_label TEXT,
  business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
  city_id UUID REFERENCES public.cities(id) ON DELETE RESTRICT,
  zone_id UUID REFERENCES public.zones(id) ON DELETE RESTRICT,
  latitude NUMERIC(10, 7) NOT NULL CHECK (latitude >= -90 AND latitude <= 90),
  longitude NUMERIC(10, 7) NOT NULL CHECK (longitude >= -180 AND longitude <= 180),
  radius_meters INTEGER NOT NULL CHECK (radius_meters > 0 AND radius_meters <= 50000),
  max_accuracy_meters INTEGER NOT NULL DEFAULT 100 CHECK (max_accuracy_meters > 0 AND max_accuracy_meters <= 5000),
  applies_to_checkin BOOLEAN NOT NULL DEFAULT TRUE,
  applies_to_checkout BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  effective_until TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  reason TEXT NOT NULL,
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deactivated_at TIMESTAMPTZ,
  CONSTRAINT chk_geofence_effective_range CHECK (effective_until IS NULL OR effective_until > effective_from),
  CONSTRAINT chk_geofence_zone_requires_city CHECK (zone_id IS NULL OR city_id IS NOT NULL),
  CONSTRAINT chk_geofence_nonzero_coords CHECK (NOT (latitude = 0 AND longitude = 0))
);

CREATE INDEX IF NOT EXISTS idx_attendance_geofences_scope_status
  ON public.attendance_geofences (business_unit_id, city_id, zone_id, status);

CREATE INDEX IF NOT EXISTS idx_attendance_geofences_effective
  ON public.attendance_geofences (status, effective_from, effective_until);

CREATE TABLE IF NOT EXISTS public.attendance_geofence_audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  geofence_id UUID NOT NULL REFERENCES public.attendance_geofences(id) ON DELETE RESTRICT,
  action TEXT NOT NULL CHECK (action IN ('create', 'update', 'activate', 'deactivate')),
  version INTEGER NOT NULL CHECK (version >= 1),
  before_state JSONB,
  after_state JSONB NOT NULL,
  reason TEXT,
  actor TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_geofence_audit_geofence_id
  ON public.attendance_geofence_audit_events (geofence_id, created_at DESC);

ALTER TABLE public.staff_attendance_logs
  ADD COLUMN IF NOT EXISTS checkin_geofence_id UUID REFERENCES public.attendance_geofences(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS checkin_geofence_version INTEGER,
  ADD COLUMN IF NOT EXISTS checkin_geofence_outcome TEXT,
  ADD COLUMN IF NOT EXISTS checkin_geofence_evaluated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS checkout_geofence_id UUID REFERENCES public.attendance_geofences(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS checkout_geofence_version INTEGER,
  ADD COLUMN IF NOT EXISTS checkout_geofence_outcome TEXT,
  ADD COLUMN IF NOT EXISTS checkout_geofence_evaluated_at TIMESTAMPTZ;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.staff_attendance_logs'::regclass
      AND conname = 'staff_attendance_logs_checkin_geofence_status_check'
  ) THEN
    ALTER TABLE public.staff_attendance_logs
      DROP CONSTRAINT staff_attendance_logs_checkin_geofence_status_check;
  END IF;

  ALTER TABLE public.staff_attendance_logs
    ADD CONSTRAINT staff_attendance_logs_checkin_geofence_status_check
    CHECK (checkin_geofence_status IN (
      'inside', 'outside', 'not_configured',
      'location_unavailable', 'location_inaccurate', 'invalid_location', 'config_conflict'
    ));

  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.staff_attendance_logs'::regclass
      AND conname = 'staff_attendance_logs_checkout_geofence_status_check'
  ) THEN
    ALTER TABLE public.staff_attendance_logs
      DROP CONSTRAINT staff_attendance_logs_checkout_geofence_status_check;
  END IF;

  ALTER TABLE public.staff_attendance_logs
    ADD CONSTRAINT staff_attendance_logs_checkout_geofence_status_check
    CHECK (checkout_geofence_status IN (
      'inside', 'outside', 'not_configured',
      'location_unavailable', 'location_inaccurate', 'invalid_location', 'config_conflict'
    ));
END $$;
