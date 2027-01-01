-- =========================================================================
-- Migration 128: CWP Advanced Admin Security Shield v1.0 — Foundation
-- Additive & idempotent schema evolution (reproducible from blank DB).
-- Preserves all migrations 000..127 and existing operational data.
-- =========================================================================

-- 1. Extend public.admin_users for multi-factor auth, password metadata, and lockouts
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'admin_users'
      AND column_name = 'role'
      AND COALESCE(character_maximum_length, 0) < 40
  ) THEN
    ALTER TABLE public.admin_users ALTER COLUMN role TYPE VARCHAR(40);
  END IF;
END $$;

ALTER TABLE public.admin_users
  ADD COLUMN IF NOT EXISTS email VARCHAR(255),
  ADD COLUMN IF NOT EXISTS display_name VARCHAR(120),
  ADD COLUMN IF NOT EXISTS password_algo VARCHAR(24) NOT NULL DEFAULT 'scrypt',
  ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS mfa_enforced BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS totp_enrolled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS recovery_codes_generated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS security_epoch BIGINT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS failed_attempts INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_by VARCHAR(100),
  ADD COLUMN IF NOT EXISTS updated_by VARCHAR(100);

-- 2. Admin WebAuthn / Passkey credentials
CREATE TABLE IF NOT EXISTS public.admin_webauthn_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE,
  credential_name VARCHAR(80) NOT NULL DEFAULT 'Passkey',
  public_key BYTEA NOT NULL,
  signature_counter BIGINT NOT NULL DEFAULT 0 CHECK (signature_counter >= 0),
  transports JSONB NOT NULL DEFAULT '[]'::jsonb,
  device_type VARCHAR(32),
  backed_up BOOLEAN NOT NULL DEFAULT FALSE,
  aaguid VARCHAR(64),
  is_backup BOOLEAN NOT NULL DEFAULT FALSE,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  revoked_by VARCHAR(100)
);

CREATE INDEX IF NOT EXISTS idx_admin_webauthn_creds_active
  ON public.admin_webauthn_credentials (admin_id)
  WHERE revoked_at IS NULL;

-- 3. Admin WebAuthn challenges (single-use atomic consumption, hashed)
CREATE TABLE IF NOT EXISTS public.admin_webauthn_challenges (
  challenge_hash CHAR(64) PRIMARY KEY,
  admin_id UUID REFERENCES public.admin_users(id) ON DELETE CASCADE,
  purpose VARCHAR(32) NOT NULL CHECK (purpose IN ('login', 'enroll', 'step_up', 'recovery')),
  expected_origin TEXT NOT NULL,
  expected_rp_id TEXT NOT NULL,
  client_ip VARCHAR(64),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_webauthn_challenges_expires
  ON public.admin_webauthn_challenges (expires_at);

-- 4. Admin TOTP factors (AES-256-GCM encrypted secrets, replay step tracking)
CREATE TABLE IF NOT EXISTS public.admin_totp_factors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE CASCADE,
  secret_ciphertext TEXT NOT NULL,
  secret_iv TEXT NOT NULL,
  secret_tag TEXT NOT NULL,
  key_version SMALLINT NOT NULL DEFAULT 1,
  issuer VARCHAR(64) NOT NULL DEFAULT 'CWP Admin',
  account_label VARCHAR(120) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'revoked')),
  last_verified_step BIGINT,
  confirmed_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  revoked_by VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_admin_totp_active_per_admin
  ON public.admin_totp_factors (admin_id)
  WHERE status = 'active' AND revoked_at IS NULL;

-- 5. Single-use admin recovery codes (hashed)
CREATE TABLE IF NOT EXISTS public.admin_recovery_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE CASCADE,
  batch_id UUID NOT NULL,
  code_hash CHAR(64) NOT NULL,
  used_at TIMESTAMPTZ,
  used_ip VARCHAR(64),
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_recovery_codes_active
  ON public.admin_recovery_codes (admin_id, batch_id)
  WHERE used_at IS NULL AND revoked_at IS NULL;

-- 6. Extend public.auth_sessions for security epochs, MFA state, location & rotation lineage
ALTER TABLE public.auth_sessions
  ADD COLUMN IF NOT EXISTS session_epoch BIGINT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS auth_method VARCHAR(32) NOT NULL DEFAULT 'password',
  ADD COLUMN IF NOT EXISTS mfa_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS mfa_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approximate_location VARCHAR(120),
  ADD COLUMN IF NOT EXISTS rotated_from_hash CHAR(64);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_admin_active_created
  ON public.auth_sessions (admin_id, created_at)
  WHERE user_type = 'admin' AND revoked_at IS NULL;

-- 7. Extend public.admin_trusted_devices for masked IP & approximate location metadata
ALTER TABLE public.admin_trusted_devices
  ADD COLUMN IF NOT EXISTS approximate_location VARCHAR(120),
  ADD COLUMN IF NOT EXISTS ip_masked VARCHAR(64),
  ADD COLUMN IF NOT EXISTS last_ip_masked VARCHAR(64),
  ADD COLUMN IF NOT EXISTS enrolled_via VARCHAR(32);
