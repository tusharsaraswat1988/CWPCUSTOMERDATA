-- Migration 114: Staff Android Device Security (Phase 4) & Native Tracking Provenance (Phase 5)
-- Strictly additive & backward-compatible; preserves all existing PWA auth and tracking data.

CREATE TABLE IF NOT EXISTS public.staff_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  device_installation_id VARCHAR(128) NOT NULL,
  platform VARCHAR(16) NOT NULL DEFAULT 'android' CHECK (platform IN ('android', 'ios', 'web')),
  device_model VARCHAR(120) NULL,
  os_version VARCHAR(40) NULL,
  app_version VARCHAR(40) NULL,
  public_key_spki TEXT NULL,
  key_algorithm VARCHAR(32) NULL DEFAULT 'ES256',
  key_storage_tier VARCHAR(32) NULL DEFAULT 'unknown',
  biometric_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  integrity_status VARCHAR(32) NOT NULL DEFAULT 'unverified' CHECK (integrity_status IN (
    'unverified', 'verified', 'mock_detected', 'emulator_warning', 'compromised'
  )),
  status VARCHAR(24) NOT NULL DEFAULT 'active' CHECK (status IN (
    'pending_approval', 'active', 'suspended', 'revoked', 'replaced'
  )),
  last_auth_at TIMESTAMPTZ NULL,
  last_seen_at TIMESTAMPTZ NULL,
  revoked_at TIMESTAMPTZ NULL,
  revoked_by VARCHAR(100) NULL,
  revoke_reason TEXT NULL,
  replaced_by_device_id UUID NULL REFERENCES public.staff_devices(id) ON DELETE SET NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (staff_id, device_installation_id)
);

CREATE INDEX IF NOT EXISTS idx_staff_devices_staff_status ON public.staff_devices (staff_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_staff_devices_install_id ON public.staff_devices (device_installation_id);

CREATE TABLE IF NOT EXISTS public.staff_device_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES public.staff_devices(id) ON DELETE CASCADE,
  challenge_hash TEXT NOT NULL UNIQUE,
  purpose VARCHAR(32) NOT NULL DEFAULT 'auth' CHECK (purpose IN ('auth', 'enroll', 'duty_start')),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_sdc_device_expires ON public.staff_device_challenges (device_id, expires_at DESC);

-- Phase 4: Optional link from auth_sessions to registered native device
ALTER TABLE public.auth_sessions
  ADD COLUMN IF NOT EXISTS staff_device_id UUID NULL REFERENCES public.staff_devices(id) ON DELETE SET NULL;

-- Phase 5: Optional native provenance columns on existing tracking tables
ALTER TABLE public.staff_locations
  ADD COLUMN IF NOT EXISTS source_platform VARCHAR(16) NULL DEFAULT 'pwa',
  ADD COLUMN IF NOT EXISTS duty_session_id UUID NULL,
  ADD COLUMN IF NOT EXISTS staff_device_id UUID NULL REFERENCES public.staff_devices(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS movement_state VARCHAR(24) NULL,
  ADD COLUMN IF NOT EXISTS app_integrity_status VARCHAR(32) NULL;

ALTER TABLE public.staff_location_pings
  ADD COLUMN IF NOT EXISTS source_platform VARCHAR(16) NULL,
  ADD COLUMN IF NOT EXISTS duty_session_id UUID NULL,
  ADD COLUMN IF NOT EXISTS staff_device_id UUID NULL REFERENCES public.staff_devices(id) ON DELETE SET NULL;

COMMENT ON TABLE public.staff_devices IS 'Registered staff mobile devices with Keystore-backed public keys, integrity status, and revocation controls.';
COMMENT ON TABLE public.staff_device_challenges IS 'Short-lived single-use cryptographic authentication challenges for native device signature verification.';
