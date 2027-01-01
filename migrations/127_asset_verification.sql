-- =========================================================================
-- Migration 127: Unified On-Site Asset Verification (Vehicle + Solar)
-- Additive & idempotent schema evolution for DEV (reproducible from blank DB).
-- Preserves all canonical asset IDs, immutable purchase snapshots, issued
-- billing documents, DCC punches, and audit trails.
-- =========================================================================

-- 1. VEHICLES: allow NULL registration_no ONLY for explicit pending/exception state
ALTER TABLE public.vehicles
  ALTER COLUMN registration_no DROP NOT NULL;

ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS verification_status VARCHAR(32) NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS registration_normalized VARCHAR(32),
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS verified_by VARCHAR(120),
  ADD COLUMN IF NOT EXISTS last_verification_request_id UUID,
  ADD COLUMN IF NOT EXISTS verification_notes TEXT,
  ADD COLUMN IF NOT EXISTS legacy_raw_registration VARCHAR(64);

-- Add/replace verification_status CHECK constraint safely
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.vehicles'::regclass
      AND conname = 'chk_vehicles_verification_status'
  ) THEN
    ALTER TABLE public.vehicles
      ADD CONSTRAINT chk_vehicles_verification_status
      CHECK (verification_status IN (
        'pending_registration',
        'unverified',
        'pending_review',
        'verified',
        'recheck_required',
        'exception_pending'
      ));
  END IF;
END $$;

-- Reclassify clear artificial placeholders safely while preserving legacy raw value & asset ID
UPDATE public.vehicles
SET legacy_raw_registration = COALESCE(legacy_raw_registration, registration_no),
    registration_no = NULL,
    registration_normalized = NULL,
    verification_status = 'pending_registration',
    verification_notes = COALESCE(verification_notes, 'Reclassified artificial placeholder to pending_registration (migration 127)'),
    updated_at = CURRENT_TIMESTAMP
WHERE deleted_at IS NULL
  AND registration_no IS NOT NULL
  AND (
    UPPER(TRIM(registration_no)) ~ '^(PENDING([-_\s]*\d+)?|PLATE[-_\s]*PENDING([-_\s]*\d+)?|N/?A|TBD|UNKNOWN|NO[-_\s]*PLATE|TEMP([-_\s]*\d+)?|0+)$'
  )
  AND verification_status <> 'pending_registration';

-- Populate normalized registration for existing non-null registrations
UPDATE public.vehicles
SET registration_normalized = UPPER(REGEXP_REPLACE(TRIM(registration_no), '[^A-Za-z0-9]', '', 'g'))
WHERE registration_no IS NOT NULL
  AND TRIM(registration_no) <> ''
  AND (registration_normalized IS NULL OR registration_normalized <> UPPER(REGEXP_REPLACE(TRIM(registration_no), '[^A-Za-z0-9]', '', 'g')));

-- Replace chk_vehicles_reg_nonempty with explicit state-aware constraint
ALTER TABLE public.vehicles DROP CONSTRAINT IF EXISTS chk_vehicles_reg_nonempty;
ALTER TABLE public.vehicles DROP CONSTRAINT IF EXISTS chk_vehicles_reg_state;
ALTER TABLE public.vehicles
  ADD CONSTRAINT chk_vehicles_reg_state
  CHECK (
    (registration_no IS NOT NULL AND TRIM(registration_no) <> '')
    OR verification_status IN ('pending_registration', 'exception_pending', 'pending_review', 'recheck_required')
  ) NOT VALID;

-- Normalized case/space-insensitive uniqueness per customer (non-null real registrations only)
-- Skip creating strict unique index only if pre-existing dirty duplicates exist; create safely otherwise.
DO $$
DECLARE
  v_dup_count INT := 0;
BEGIN
  SELECT count(*) INTO v_dup_count FROM (
    SELECT customer_id, UPPER(REGEXP_REPLACE(TRIM(registration_no), '[^A-Za-z0-9]', '', 'g')) AS norm
    FROM public.vehicles
    WHERE deleted_at IS NULL
      AND registration_no IS NOT NULL
      AND TRIM(registration_no) <> ''
    GROUP BY customer_id, norm
    HAVING count(*) > 1
  ) t;

  IF v_dup_count = 0 THEN
    EXECUTE '
      CREATE UNIQUE INDEX IF NOT EXISTS uq_vehicles_cust_reg_norm
      ON public.vehicles (customer_id, UPPER(REGEXP_REPLACE(TRIM(registration_no), ''[^A-Za-z0-9]'', '''', ''g'')))
      WHERE deleted_at IS NULL
        AND registration_no IS NOT NULL
        AND TRIM(registration_no) <> ''''
    ';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_vehicles_reg_norm
  ON public.vehicles (registration_normalized)
  WHERE deleted_at IS NULL AND registration_normalized IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_vehicles_verification_status
  ON public.vehicles (verification_status)
  WHERE deleted_at IS NULL;

-- 2. SOLAR INSTALLATIONS: explicit estimate & verification tracking
ALTER TABLE public.solar_installations
  ADD COLUMN IF NOT EXISTS verification_status VARCHAR(32) NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS is_estimated BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS verified_by VARCHAR(120),
  ADD COLUMN IF NOT EXISTS last_verification_request_id UUID,
  ADD COLUMN IF NOT EXISTS verification_notes TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.solar_installations'::regclass
      AND conname = 'chk_solar_verification_status'
  ) THEN
    ALTER TABLE public.solar_installations
      ADD CONSTRAINT chk_solar_verification_status
      CHECK (verification_status IN (
        'estimated',
        'unverified',
        'pending_review',
        'verified',
        'recheck_required'
      ));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_solar_verification_status
  ON public.solar_installations (verification_status)
  WHERE deleted_at IS NULL;

-- 3. BOOKINGS: commercial reconciliation metadata (never overwrites immutable purchase_snapshots)
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS commercial_status VARCHAR(40) NOT NULL DEFAULT 'confirmed',
  ADD COLUMN IF NOT EXISTS estimated_panel_count INT,
  ADD COLUMN IF NOT EXISTS verified_panel_count INT,
  ADD COLUMN IF NOT EXISTS revised_quote_amount NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS customer_ack_status VARCHAR(32),
  ADD COLUMN IF NOT EXISTS customer_ack_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS customer_ack_by VARCHAR(120),
  ADD COLUMN IF NOT EXISTS customer_ack_notes TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.bookings'::regclass
      AND conname = 'chk_bookings_commercial_status'
  ) THEN
    ALTER TABLE public.bookings
      ADD CONSTRAINT chk_bookings_commercial_status
      CHECK (commercial_status IN (
        'confirmed',
        'provisional_estimate',
        'pending_verification',
        'awaiting_customer_ack',
        'pending_finance_settlement',
        'reconciled'
      ));
  END IF;
END $$;

-- 4. SERVICE JOBS & SOLAR INSPECTIONS: keep cleaned quantity separate from installed panel_count
ALTER TABLE public.service_jobs
  ADD COLUMN IF NOT EXISTS cleaned_panel_count INT,
  ADD COLUMN IF NOT EXISTS panel_access_exception TEXT,
  ADD COLUMN IF NOT EXISTS asset_verification_id UUID;

ALTER TABLE public.solar_inspection_records
  ADD COLUMN IF NOT EXISTS cleaned_panel_count INT,
  ADD COLUMN IF NOT EXISTS panel_access_exception TEXT;

-- 5. UNIFIED ASSET VERIFICATION REQUESTS TABLE (Vehicle + Solar)
CREATE TABLE IF NOT EXISTS public.asset_verification_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_number VARCHAR(40) NOT NULL UNIQUE,
  asset_type VARCHAR(16) NOT NULL CHECK (asset_type IN ('vehicle', 'solar')),
  vehicle_id UUID REFERENCES public.vehicles(id) ON DELETE RESTRICT,
  solar_installation_id UUID REFERENCES public.solar_installations(id) ON DELETE RESTRICT,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  business_unit_id UUID,
  city_id UUID,
  zone_id UUID,
  booking_id UUID REFERENCES public.bookings(id) ON DELETE SET NULL,
  service_job_id UUID REFERENCES public.service_jobs(id) ON DELETE SET NULL,
  dcc_daily_job_id UUID REFERENCES public.dcc_daily_jobs(id) ON DELETE SET NULL,
  work_occurrence_id UUID REFERENCES public.work_occurrences(id) ON DELETE SET NULL,
  contract_id UUID REFERENCES public.contracts(id) ON DELETE SET NULL,
  source_channel VARCHAR(32) NOT NULL DEFAULT 'staff_job',
  request_kind VARCHAR(40) NOT NULL CHECK (request_kind IN (
    'pending_plate_capture',
    'plate_unavailable_exception',
    'plate_correction',
    'solar_count_confirm',
    'solar_count_change',
    'solar_recheck'
  )),
  status VARCHAR(32) NOT NULL DEFAULT 'pending_review' CHECK (status IN (
    'pending_review',
    'approved',
    'corrected_and_approved',
    'rejected',
    'recheck_requested',
    'conflict_review',
    'cancelled'
  )),
  old_value_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  proposed_value_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  approved_value_json JSONB,
  evidence_id UUID REFERENCES public.service_evidence_records(id) ON DELETE SET NULL,
  evidence_url TEXT,
  reason TEXT,
  exception_code VARCHAR(48),
  conflict_vehicle_id UUID REFERENCES public.vehicles(id) ON DELETE SET NULL,
  conflict_scope VARCHAR(32) CHECK (conflict_scope IS NULL OR conflict_scope IN ('same_customer', 'other_customer')),
  original_quote_amount NUMERIC(12,2),
  revised_quote_amount NUMERIC(12,2),
  price_delta NUMERIC(12,2),
  pricing_snapshot_json JSONB,
  requires_negotiated_quote BOOLEAN NOT NULL DEFAULT FALSE,
  customer_ack_status VARCHAR(32) CHECK (customer_ack_status IS NULL OR customer_ack_status IN ('not_required', 'pending', 'accepted', 'refused', 'disputed')),
  customer_ack_at TIMESTAMPTZ,
  customer_ack_by VARCHAR(120),
  customer_ack_notes TEXT,
  finance_action_status VARCHAR(40) NOT NULL DEFAULT 'none' CHECK (finance_action_status IN (
    'none',
    'bill_created',
    'debit_note_created',
    'credit_note_created',
    'customer_credit_created',
    'contract_amendment_proposed',
    'contract_amendment_applied',
    'pending_finance_review',
    'no_change'
  )),
  finance_document_id UUID,
  finance_note TEXT,
  submitted_by_staff_id UUID REFERENCES public.staff(id) ON DELETE SET NULL,
  submitted_by VARCHAR(120) NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_by VARCHAR(120),
  reviewed_at TIMESTAMPTZ,
  review_reason TEXT,
  revision INT NOT NULL DEFAULT 1,
  idempotency_key VARCHAR(128) UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT chk_avr_asset_ref CHECK (
    (asset_type = 'vehicle' AND vehicle_id IS NOT NULL AND solar_installation_id IS NULL)
    OR (asset_type = 'solar' AND solar_installation_id IS NOT NULL AND vehicle_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_avr_status_type
  ON public.asset_verification_requests (status, asset_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_avr_customer
  ON public.asset_verification_requests (customer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_avr_vehicle
  ON public.asset_verification_requests (vehicle_id, created_at DESC)
  WHERE vehicle_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_avr_solar
  ON public.asset_verification_requests (solar_installation_id, created_at DESC)
  WHERE solar_installation_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_avr_scope
  ON public.asset_verification_requests (business_unit_id, city_id, status);

CREATE INDEX IF NOT EXISTS idx_avr_staff
  ON public.asset_verification_requests (submitted_by_staff_id, created_at DESC)
  WHERE submitted_by_staff_id IS NOT NULL;

-- 6. Extend evidence_capture_sessions / service_evidence_records check constraints if present
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN (
    SELECT conname, pg_get_constraintdef(oid) AS def, conrelid::regclass::text AS tbl
    FROM pg_constraint
    WHERE conrelid IN ('public.evidence_capture_sessions'::regclass, 'public.service_evidence_records'::regclass)
      AND contype = 'c'
      AND (pg_get_constraintdef(oid) LIKE '%target_type%' OR pg_get_constraintdef(oid) LIKE '%evidence_type%')
  ) LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT IF EXISTS %I', r.tbl, r.conname);
  END LOOP;
END $$;

ALTER TABLE public.evidence_capture_sessions
  ADD CONSTRAINT chk_ecs_target_type CHECK (target_type IN ('dcc_job', 'service_job', 'solar_visit', 'asset_verification')),
  ADD CONSTRAINT chk_ecs_evidence_type CHECK (evidence_type IN (
    'dcc_after', 'dcc_car_not_present', 'job_before', 'job_after', 'solar_after',
    'vehicle_plate_proof', 'vehicle_plate_exception', 'solar_panel_proof'
  ));

ALTER TABLE public.service_evidence_records
  ADD CONSTRAINT chk_ser_target_type CHECK (target_type IN ('dcc_job', 'service_job', 'solar_visit', 'asset_verification')),
  ADD CONSTRAINT chk_ser_evidence_type CHECK (evidence_type IN (
    'dcc_after', 'dcc_car_not_present', 'job_before', 'job_after', 'solar_after',
    'vehicle_plate_proof', 'vehicle_plate_exception', 'solar_panel_proof'
  ));

-- 7. Record applied migration cleanly in schema_migrations if the table has version/name/checksum columns
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'schema_migrations' AND column_name = 'version'
  ) THEN
    -- Migration runner records checksum automatically; leave to migrate.js
    NULL;
  END IF;
END $$;
