-- CWP AI & Product Intelligence Stabilization + ChatGPT OAuth 2.1 Persistence
-- Forward-only, idempotent migration (never modifies historical migrations).

-- 1. Activate crm.records.count (seeded unverified in 101_ai_read_gateway.sql)
UPDATE public.ai_capabilities
SET lifecycle = 'available',
    execution_enabled = TRUE,
    last_verified_at = COALESCE(last_verified_at, clock_timestamp()),
    updated_at = clock_timestamp()
WHERE capability_key = 'crm.records.count'
  AND lifecycle IN ('unverified', 'available');

-- 2. Polish snake_case business_title values seeded in 105_ai_detailed_read_capabilities.sql
UPDATE public.ai_capabilities
SET business_title = 'Search customers & leads',
    updated_at = clock_timestamp()
WHERE capability_key = 'crm.customers.search'
  AND business_title = 'customer_search';

UPDATE public.ai_capabilities
SET business_title = 'View customer profile & bookings',
    updated_at = clock_timestamp()
WHERE capability_key = 'crm.customers.detail'
  AND business_title = 'customer_detail';

UPDATE public.ai_capabilities
SET business_title = 'Lead pipeline summary',
    updated_at = clock_timestamp()
WHERE capability_key = 'crm.leads.pipeline'
  AND business_title = 'lead_pipeline_summary';

UPDATE public.ai_capabilities
SET business_title = 'Today job status summary',
    updated_at = clock_timestamp()
WHERE capability_key = 'ops.jobs.today.summary'
  AND business_title = 'today_job_status_summary';

-- 3. Connection test outcome persistence on ai_agent_connections
ALTER TABLE public.ai_agent_connections
  ADD COLUMN IF NOT EXISTS last_tested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_test_status VARCHAR(24),
  ADD COLUMN IF NOT EXISTS last_test_mode VARCHAR(32),
  ADD COLUMN IF NOT EXISTS last_test_business_unit_id UUID REFERENCES public.business_units(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS last_test_message VARCHAR(300);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ai_agent_connections_last_test_status_chk'
      AND conrelid = 'public.ai_agent_connections'::regclass
  ) THEN
    ALTER TABLE public.ai_agent_connections
      ADD CONSTRAINT ai_agent_connections_last_test_status_chk
      CHECK (last_test_status IS NULL OR last_test_status IN ('passed', 'failed'));
  END IF;
END $$;

-- 4. OAuth 2.1 + PKCE + DCR Persistence Tables
CREATE TABLE IF NOT EXISTS public.ai_oauth_clients (
  client_id TEXT PRIMARY KEY,
  client_name VARCHAR(160) NOT NULL,
  redirect_uris JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(redirect_uris) = 'array'),
  grant_types JSONB NOT NULL DEFAULT '["authorization_code","refresh_token"]'::jsonb CHECK (jsonb_typeof(grant_types) = 'array'),
  token_endpoint_auth_method VARCHAR(32) NOT NULL DEFAULT 'none',
  client_secret_hash CHAR(64),
  is_dynamic BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.ai_oauth_authorization_codes (
  code_hash CHAR(64) PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES public.ai_oauth_clients(client_id) ON DELETE RESTRICT,
  agent_id UUID NOT NULL REFERENCES public.ai_agent_connections(id) ON DELETE RESTRICT,
  owner_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
  redirect_uri TEXT NOT NULL,
  resource TEXT NOT NULL,
  scopes JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(scopes) = 'array'),
  code_challenge TEXT NOT NULL,
  code_challenge_method VARCHAR(16) NOT NULL DEFAULT 'S256' CHECK (code_challenge_method = 'S256'),
  security_epoch BIGINT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_oauth_auth_codes_expiry ON public.ai_oauth_authorization_codes(expires_at);

CREATE TABLE IF NOT EXISTS public.ai_oauth_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id UUID NOT NULL REFERENCES public.ai_agent_connections(id) ON DELETE RESTRICT,
  client_id TEXT NOT NULL REFERENCES public.ai_oauth_clients(client_id) ON DELETE RESTRICT,
  owner_id UUID NOT NULL REFERENCES public.admin_users(id) ON DELETE RESTRICT,
  business_unit_id UUID NOT NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
  scopes JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(scopes) = 'array'),
  security_epoch BIGINT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoked_reason VARCHAR(120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_oauth_grants_agent_owner ON public.ai_oauth_grants(agent_id, owner_id, revoked_at, expires_at);

CREATE TABLE IF NOT EXISTS public.ai_oauth_refresh_tokens (
  token_hash CHAR(64) PRIMARY KEY,
  grant_id UUID NOT NULL REFERENCES public.ai_oauth_grants(id) ON DELETE RESTRICT,
  parent_token_hash CHAR(64),
  expires_at TIMESTAMPTZ NOT NULL,
  rotated_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_oauth_refresh_grant ON public.ai_oauth_refresh_tokens(grant_id);

-- 5. Link read tokens to OAuth grants & auth_mode
ALTER TABLE public.ai_agent_read_tokens
  ADD COLUMN IF NOT EXISTS oauth_grant_id UUID REFERENCES public.ai_oauth_grants(id) ON DELETE RESTRICT;

ALTER TABLE public.ai_agent_read_tokens
  ADD COLUMN IF NOT EXISTS auth_mode VARCHAR(24) NOT NULL DEFAULT 'temporary_bearer';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ai_agent_read_tokens_auth_mode_chk'
      AND conrelid = 'public.ai_agent_read_tokens'::regclass
  ) THEN
    ALTER TABLE public.ai_agent_read_tokens
      ADD CONSTRAINT ai_agent_read_tokens_auth_mode_chk
      CHECK (auth_mode IN ('temporary_bearer', 'oauth_access'));
  END IF;
END $$;
