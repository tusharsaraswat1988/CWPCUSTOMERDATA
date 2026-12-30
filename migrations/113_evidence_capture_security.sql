-- Migration 113: Service Evidence Capture Sessions & Anti-Fraud Evidence Ledger
-- Backward-compatible additive migration; preserves all historical job/DCC/solar photo data.

CREATE TABLE IF NOT EXISTS public.evidence_capture_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_token_hash TEXT NOT NULL UNIQUE,
  nonce TEXT NOT NULL,
  staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  business_unit_id UUID NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('dcc_job', 'service_job', 'solar_visit')),
  target_id TEXT NOT NULL,
  booking_id UUID NULL,
  customer_id UUID NULL,
  vehicle_id UUID NULL,
  solar_id UUID NULL,
  service_id UUID NULL,
  evidence_type TEXT NOT NULL CHECK (evidence_type IN (
    'dcc_after', 'dcc_car_not_present', 'job_before', 'job_after', 'solar_after'
  )),
  stage TEXT NULL,
  status TEXT NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'consumed', 'expired', 'revoked')),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NULL,
  consumed_evidence_id UUID NULL,
  client_ip TEXT NULL,
  user_agent TEXT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_ecs_staff_status ON public.evidence_capture_sessions (staff_id, status, expires_at DESC);
CREATE INDEX IF NOT EXISTS idx_ecs_target ON public.evidence_capture_sessions (target_type, target_id, status);

CREATE TABLE IF NOT EXISTS public.service_evidence_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  capture_session_id UUID NULL REFERENCES public.evidence_capture_sessions(id) ON DELETE SET NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('dcc_job', 'service_job', 'solar_visit')),
  target_id TEXT NOT NULL,
  job_id UUID NULL,
  booking_id UUID NULL,
  staff_id UUID NULL REFERENCES public.staff(id) ON DELETE SET NULL,
  customer_id UUID NULL,
  vehicle_id UUID NULL,
  solar_id UUID NULL,
  service_id UUID NULL,
  business_unit_id UUID NULL,
  evidence_type TEXT NOT NULL,
  storage_provider TEXT NOT NULL DEFAULT 'local_uploads',
  storage_ref TEXT NOT NULL,
  sha256_hash TEXT NOT NULL,
  perceptual_hash TEXT NULL,
  mime_type TEXT NULL,
  byte_size INTEGER NULL,
  image_width INTEGER NULL,
  image_height INTEGER NULL,
  gps_lat DOUBLE PRECISION NULL,
  gps_lng DOUBLE PRECISION NULL,
  gps_accuracy_meters DOUBLE PRECISION NULL,
  gps_captured_at TIMESTAMPTZ NULL,
  client_captured_at TIMESTAMPTZ NULL,
  server_received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  gps_distance_meters DOUBLE PRECISION NULL,
  geofence_radius_meters DOUBLE PRECISION NULL,
  geofence_result TEXT NOT NULL DEFAULT 'unknown',
  evidence_source TEXT NOT NULL DEFAULT 'live_camera_pwa' CHECK (evidence_source IN (
    'live_camera_pwa', 'offline_live_camera', 'admin_exception', 'legacy_migrated'
  )),
  verification_status TEXT NOT NULL DEFAULT 'pending_verification' CHECK (verification_status IN (
    'checks_passed', 'pending_verification', 'location_unverified', 'suspicious_evidence',
    'offline_evidence', 'admin_exception', 'legacy_evidence', 'rejected_evidence'
  )),
  fraud_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  duplicate_of_evidence_id UUID NULL REFERENCES public.service_evidence_records(id) ON DELETE SET NULL,
  duplicate_scope TEXT NULL,
  is_invalidated BOOLEAN NOT NULL DEFAULT FALSE,
  invalidated_at TIMESTAMPTZ NULL,
  invalidated_by TEXT NULL,
  invalidation_reason TEXT NULL,
  audit_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ser_sha256 ON public.service_evidence_records (sha256_hash);
CREATE INDEX IF NOT EXISTS idx_ser_phash ON public.service_evidence_records (perceptual_hash) WHERE perceptual_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ser_target ON public.service_evidence_records (target_type, target_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ser_staff ON public.service_evidence_records (staff_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ser_bu_status ON public.service_evidence_records (business_unit_id, verification_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ser_session ON public.service_evidence_records (capture_session_id) WHERE capture_session_id IS NOT NULL;

COMMENT ON TABLE public.evidence_capture_sessions IS 'Short-lived, single-use server-issued capture sessions bound to staff, target job/vehicle/visit, and evidence type.';
COMMENT ON TABLE public.service_evidence_records IS 'Immutable canonical ledger of accepted service evidence metadata, hashes, GPS metrics, verification status, and fraud flags.';
