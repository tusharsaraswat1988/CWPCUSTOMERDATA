-- Migration 111: Booking Serviceability Coverage, Immutable Location Snapshots & Unified Staff Time Reservations
-- Additive, backward-compatible, forward-only migration on verified DB-DEV.
-- Zero destructive edits; zero fabricated historical coordinates, zones, or snapshots.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- 1. Bookings: additive operational/commercial context columns
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS city_id uuid,
  ADD COLUMN IF NOT EXISTS zone_id uuid,
  ADD COLUMN IF NOT EXISTS commercial_mode varchar(40),
  ADD COLUMN IF NOT EXISTS scheduled_start_at timestamptz,
  ADD COLUMN IF NOT EXISTS scheduled_end_at timestamptz,
  ADD COLUMN IF NOT EXISTS serviceability_status varchar(40);

-- 2. Service Jobs: normalized interval bounds, buffers & staff mismatch exception fields
ALTER TABLE public.service_jobs
  ADD COLUMN IF NOT EXISTS scheduled_start_at timestamptz,
  ADD COLUMN IF NOT EXISTS scheduled_end_at timestamptz,
  ADD COLUMN IF NOT EXISTS buffer_before_minutes integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS buffer_after_minutes integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS mismatch_exception_type varchar(60),
  ADD COLUMN IF NOT EXISTS mismatch_exception_notes text,
  ADD COLUMN IF NOT EXISTS mismatch_reported_at timestamptz,
  ADD COLUMN IF NOT EXISTS mismatch_reported_by varchar(120);

-- 3. Work Occurrences (Solar AMC / Contract Visits): location snapshot & timing columns
ALTER TABLE public.work_occurrences
  ADD COLUMN IF NOT EXISTS location_id uuid,
  ADD COLUMN IF NOT EXISTS address_snapshot jsonb,
  ADD COLUMN IF NOT EXISTS duration_minutes integer,
  ADD COLUMN IF NOT EXISTS buffer_before_minutes integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS buffer_after_minutes integer DEFAULT 0;

-- 4. Slot Reservations: optional staff/source linkage for traceability
ALTER TABLE public.slot_reservations
  ADD COLUMN IF NOT EXISTS staff_id uuid,
  ADD COLUMN IF NOT EXISTS source_type varchar(40);

-- 5. Service Coverage Rules (explicit BU / City / Zone / Service enablement — no hardcoded areas)
CREATE TABLE IF NOT EXISTS public.service_coverage_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_unit_id uuid NULL REFERENCES public.business_units(id) ON DELETE CASCADE,
  city_id uuid NULL REFERENCES public.cities(id) ON DELETE CASCADE,
  zone_id uuid NULL REFERENCES public.zones(id) ON DELETE CASCADE,
  service_id uuid NULL REFERENCES public.services(id) ON DELETE CASCADE,
  service_category varchar(60) NULL,
  coverage_status varchar(32) NOT NULL DEFAULT 'active'
    CHECK (coverage_status IN ('active', 'disabled', 'review_required')),
  effective_from date NULL,
  effective_to date NULL,
  access_requirements text NULL,
  notes text NULL,
  created_by varchar(120) NULL,
  updated_by varchar(120) NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_service_coverage_rules_scope
  ON public.service_coverage_rules (business_unit_id, city_id, zone_id, service_id, coverage_status);

-- 6. Unified Cross-Domain Staff Time Reservations
-- Single DB-level concurrency guard preventing double-booking across service_jobs,
-- work_occurrences (Solar AMC), DCC route windows, and temp route covers.
CREATE TABLE IF NOT EXISTS public.staff_time_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  source_type varchar(40) NOT NULL
    CHECK (source_type IN ('service_job', 'work_occurrence', 'dcc_route_window', 'temp_route_cover')),
  source_id uuid NOT NULL,
  booking_id uuid NULL REFERENCES public.bookings(id) ON DELETE SET NULL,
  business_unit_id uuid NULL,
  city_id uuid NULL,
  zone_id uuid NULL,
  service_date date NOT NULL,
  occupied_start_at timestamptz NOT NULL,
  occupied_end_at timestamptz NOT NULL,
  occupied_range tstzrange GENERATED ALWAYS AS (tstzrange(occupied_start_at, occupied_end_at, '[)')) STORED,
  buffer_before_minutes integer NOT NULL DEFAULT 0,
  buffer_after_minutes integer NOT NULL DEFAULT 0,
  status varchar(30) NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('reserved', 'confirmed', 'in_progress', 'completed', 'released', 'cancelled')),
  expires_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT chk_staff_time_res_positive CHECK (occupied_end_at > occupied_start_at),
  CONSTRAINT uq_staff_time_res_source UNIQUE (source_type, source_id),
  CONSTRAINT excl_staff_time_res_no_overlap
    EXCLUDE USING gist (staff_id WITH =, occupied_range WITH &&)
    WHERE (status IN ('reserved', 'confirmed', 'in_progress'))
);

CREATE INDEX IF NOT EXISTS idx_staff_time_res_staff_date
  ON public.staff_time_reservations (staff_id, service_date, status);

CREATE INDEX IF NOT EXISTS idx_service_jobs_staff_date_active
  ON public.service_jobs (assigned_staff_id, scheduled_date)
  WHERE deleted_at IS NULL AND status IN ('scheduled', 'assigned', 'enrolled', 'in_progress');

CREATE INDEX IF NOT EXISTS idx_work_occurrences_staff_date_active
  ON public.work_occurrences (assigned_staff_id, scheduled_date)
  WHERE work_status IN ('unassigned', 'assigned', 'rescheduled', 'in_progress');

CREATE INDEX IF NOT EXISTS idx_bookings_scope_created
  ON public.bookings (business_unit_id, city_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_service_locations_review
  ON public.service_locations (needs_address_review, is_active)
  WHERE deleted_at IS NULL;
