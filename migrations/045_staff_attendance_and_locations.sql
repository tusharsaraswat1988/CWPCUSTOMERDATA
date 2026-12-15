-- =========================================================================
-- Migration 045: Staff Attendance (Check-In / Check-Out) & Geofence Locations
-- Supports daily staff attendance, live camera photo, GPS coordinates,
-- device ID mismatch detection, admin-defined geofence locations, and
-- daily status/leave tracking for future salary calculation.
-- =========================================================================

ALTER TABLE public.staff
  ADD COLUMN IF NOT EXISTS primary_device_id TEXT;

CREATE TABLE IF NOT EXISTS public.staff_attendance_locations (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  address_text TEXT,
  latitude NUMERIC(10, 7) NOT NULL,
  longitude NUMERIC(10, 7) NOT NULL,
  radius_meters INTEGER NOT NULL DEFAULT 50 CHECK (radius_meters > 0 AND radius_meters <= 10000),
  applies_to_checkin BOOLEAN NOT NULL DEFAULT FALSE,
  applies_to_checkout BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_staff_attendance_locations_active
  ON public.staff_attendance_locations (is_active, applies_to_checkout, applies_to_checkin);

CREATE TABLE IF NOT EXISTS public.staff_attendance_logs (
  id SERIAL PRIMARY KEY,
  staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
  attendance_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'present'
    CHECK (status IN ('present', 'half_day', 'absent', 'on_leave', 'weekly_off')),

  -- Morning Check-In
  checkin_at TIMESTAMPTZ,
  checkin_photo_url TEXT,
  checkin_lat NUMERIC(10, 7),
  checkin_lng NUMERIC(10, 7),
  checkin_accuracy_m NUMERIC(8, 2),
  checkin_device_id TEXT,
  checkin_device_mismatch BOOLEAN NOT NULL DEFAULT FALSE,
  checkin_location_id INTEGER REFERENCES public.staff_attendance_locations(id) ON DELETE SET NULL,
  checkin_location_name TEXT,
  checkin_distance_m NUMERIC(10, 2),
  checkin_geofence_status TEXT NOT NULL DEFAULT 'not_configured'
    CHECK (checkin_geofence_status IN ('inside', 'outside', 'not_configured')),

  -- Evening Check-Out
  checkout_at TIMESTAMPTZ,
  checkout_photo_url TEXT,
  checkout_lat NUMERIC(10, 7),
  checkout_lng NUMERIC(10, 7),
  checkout_accuracy_m NUMERIC(8, 2),
  checkout_device_id TEXT,
  checkout_device_mismatch BOOLEAN NOT NULL DEFAULT FALSE,
  checkout_location_id INTEGER REFERENCES public.staff_attendance_locations(id) ON DELETE SET NULL,
  checkout_location_name TEXT,
  checkout_distance_m NUMERIC(10, 2),
  checkout_geofence_status TEXT NOT NULL DEFAULT 'not_configured'
    CHECK (checkout_geofence_status IN ('inside', 'outside', 'not_configured')),
  checkout_outside_confirmed BOOLEAN NOT NULL DEFAULT FALSE,

  -- Admin Audit / Leave Notes
  admin_note TEXT,
  updated_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

  UNIQUE (staff_id, attendance_date)
);

CREATE INDEX IF NOT EXISTS idx_staff_attendance_logs_date
  ON public.staff_attendance_logs (attendance_date DESC, staff_id);

CREATE INDEX IF NOT EXISTS idx_staff_attendance_logs_geofence
  ON public.staff_attendance_logs (checkout_geofence_status, attendance_date DESC);
