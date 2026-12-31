-- =========================================================================
-- Migration 118: Fast2SMS Production Integration & Dynamic DLT Management
-- Additive, backward-compatible migration extending the existing CWP
-- Communication Center without duplicating tables or engines.
-- =========================================================================

BEGIN;

-- -------------------------------------------------------------------------
-- 1. communication_dlt_identities (Reusable DLT Business Identities)
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.communication_dlt_identities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    identity_code VARCHAR(60) NOT NULL UNIQUE,
    brand_name VARCHAR(150) NOT NULL,
    provider_key VARCHAR(60) NOT NULL,
    dlt_entity_id VARCHAR(64) NOT NULL,
    sender_id VARCHAR(20) NOT NULL,
    telemarketer_name VARCHAR(150) NULL,
    telemarketer_id VARCHAR(64) NULL,
    pe_tm_binding_status VARCHAR(30) NOT NULL DEFAULT 'pending'
        CHECK (pe_tm_binding_status IN ('pending', 'approved', 'rejected', 'expired')),
    approval_status VARCHAR(30) NOT NULL DEFAULT 'pending'
        CHECK (approval_status IN ('pending', 'approved', 'rejected', 'suspended')),
    is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    verified_at TIMESTAMPTZ NULL,
    verified_by VARCHAR(100) NULL,
    notes TEXT NULL,
    created_by VARCHAR(100) NULL,
    updated_by VARCHAR(100) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_comm_dlt_identity_provider_sender UNIQUE (provider_key, sender_id),
    CONSTRAINT chk_comm_dlt_sender_nonempty CHECK (TRIM(sender_id) <> ''),
    CONSTRAINT chk_comm_dlt_entity_nonempty CHECK (TRIM(dlt_entity_id) <> '')
);

CREATE INDEX IF NOT EXISTS idx_comm_dlt_identities_provider_enabled
    ON public.communication_dlt_identities (provider_key, is_enabled, approval_status);

-- -------------------------------------------------------------------------
-- 2. communication_provider_configs (DB-Driven Non-Secret Provider Settings)
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.communication_provider_configs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider_code VARCHAR(60) NOT NULL UNIQUE,
    display_name VARCHAR(120) NOT NULL,
    channel VARCHAR(20) NOT NULL CHECK (channel IN ('sms', 'whatsapp', 'email')),
    provider_type VARCHAR(40) NOT NULL DEFAULT 'dlt_sms',
    is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    mode VARCHAR(20) NOT NULL DEFAULT 'sandbox' CHECK (mode IN ('sandbox', 'live')),
    credential_ref VARCHAR(100) NULL,
    default_dlt_identity_id UUID NULL REFERENCES public.communication_dlt_identities(id) ON DELETE SET NULL,
    readiness_status VARCHAR(40) NOT NULL DEFAULT 'incomplete'
        CHECK (readiness_status IN ('incomplete', 'sandbox_ready', 'live_ready', 'error', 'disabled')),
    wallet_balance NUMERIC(12, 2) NULL,
    wallet_currency VARCHAR(10) NOT NULL DEFAULT 'INR',
    wallet_last_refreshed_at TIMESTAMPTZ NULL,
    low_balance_threshold NUMERIC(12, 2) NOT NULL DEFAULT 100.00 CHECK (low_balance_threshold >= 0),
    last_connection_test_at TIMESTAMPTZ NULL,
    last_connection_test_status VARCHAR(30) NULL,
    last_delivery_verified_at TIMESTAMPTZ NULL,
    settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_by VARCHAR(100) NULL,
    updated_by VARCHAR(100) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_comm_provider_configs_channel
    ON public.communication_provider_configs (channel, is_enabled);

-- -------------------------------------------------------------------------
-- 3. Extend communication_templates with DLT & Dynamic Variable Mapping
-- -------------------------------------------------------------------------
ALTER TABLE public.communication_templates
    ADD COLUMN IF NOT EXISTS provider_key VARCHAR(60) NULL,
    ADD COLUMN IF NOT EXISTS dlt_identity_id UUID NULL REFERENCES public.communication_dlt_identities(id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS template_category VARCHAR(40) NULL,
    ADD COLUMN IF NOT EXISTS description TEXT NULL,
    ADD COLUMN IF NOT EXISTS variable_mappings JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS dlt_verification_status VARCHAR(30) NOT NULL DEFAULT 'unverified',
    ADD COLUMN IF NOT EXISTS dlt_verified_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS local_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS last_test_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS last_test_status VARCHAR(30) NULL,
    ADD COLUMN IF NOT EXISTS last_test_note TEXT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.communication_templates'::regclass
          AND conname = 'chk_comm_tpl_dlt_verif_status'
    ) THEN
        ALTER TABLE public.communication_templates
            ADD CONSTRAINT chk_comm_tpl_dlt_verif_status
            CHECK (dlt_verification_status IN ('unverified', 'pending', 'verified', 'rejected'));
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.communication_templates'::regclass
          AND conname = 'chk_comm_tpl_last_test_status'
    ) THEN
        ALTER TABLE public.communication_templates
            ADD CONSTRAINT chk_comm_tpl_last_test_status
            CHECK (last_test_status IS NULL OR last_test_status IN ('untested', 'accepted', 'delivered', 'failed'));
    END IF;
END $$;

-- Prevent duplicate active provider Message ID mappings within the same provider + DLT identity
-- Note: Multiple versions of the SAME template_key are allowed to share historical IDs,
-- so we index active approved templates on (provider_key, dlt_identity_id, provider_template_id, template_key).
CREATE UNIQUE INDEX IF NOT EXISTS uq_comm_tpl_sms_active_msg_id
    ON public.communication_templates (provider_key, dlt_identity_id, provider_template_id)
    WHERE channel = 'sms'
      AND is_active = TRUE
      AND local_enabled = TRUE
      AND approval_status = 'approved'
      AND provider_template_id IS NOT NULL
      AND dlt_identity_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_comm_tpl_dlt_lookup
    ON public.communication_templates (channel, provider_key, dlt_identity_id, local_enabled, approval_status);

-- -------------------------------------------------------------------------
-- 4. Idempotent Initial Verified CWP Configuration
--    NOTE: Live SMS remains DISABLED by default until owner configures
--    SMS_API_KEY and executes authorized live test delivery.
--    KLNSLR and BIDWRR are intentionally outside scope and untouched.
-- -------------------------------------------------------------------------
INSERT INTO public.communication_dlt_identities (
    identity_code, brand_name, provider_key, dlt_entity_id, sender_id,
    telemarketer_name, telemarketer_id, pe_tm_binding_status, approval_status,
    is_enabled, verified_at, verified_by, notes, created_by, updated_by
) VALUES (
    'cwp_motors',
    'CWP DETAILERS AND MOTORS',
    'fast2sms',
    '1201177913893668687',
    'CWPDTL',
    'SID GROUPS PRIVATE LIMITED',
    '1702178720558766591',
    'approved',
    'approved',
    TRUE,
    CURRENT_TIMESTAMP,
    'owner_dashboard_verification',
    'Verified on Fast2SMS DLT dashboard. Other registered Sender IDs (KLNSLR, BIDWRR) are outside current activation scope.',
    'system_migration_118',
    'system_migration_118'
) ON CONFLICT (identity_code) DO NOTHING;

INSERT INTO public.communication_provider_configs (
    provider_code, display_name, channel, provider_type,
    is_enabled, mode, credential_ref, default_dlt_identity_id,
    readiness_status, wallet_currency, low_balance_threshold,
    settings, created_by, updated_by
)
SELECT
    'fast2sms',
    'Fast2SMS (Indian DLT)',
    'sms',
    'dlt_sms',
    FALSE,
    'sandbox',
    'SMS_API_KEY',
    i.id,
    'incomplete',
    'INR',
    100.00,
    jsonb_build_object(
        'endpoint', 'https://www.fast2sms.com/dev/bulkV2',
        'walletEndpoint', 'https://www.fast2sms.com/dev/wallet',
        'route', 'dlt',
        'flash', '0',
        'variableSeparator', '|',
        'maxVariableLength', 30,
        'quickSmsDisabled', true
    ),
    'system_migration_118',
    'system_migration_118'
FROM public.communication_dlt_identities i
WHERE i.identity_code = 'cwp_motors'
ON CONFLICT (provider_code) DO NOTHING;

-- Insert the verified approved CWP OTP template (Fast2SMS Message ID: 219740).
-- Full DLT Content Template ID is masked in owner dashboard screenshot, so leave NULL.
-- last_test_status is 'untested' because CWP app delivery has not yet been live-tested.
INSERT INTO public.communication_templates (
    template_key, message_type, channel, language, version,
    subject_template, body_template, variables_schema,
    provider_template_id, dlt_template_id,
    provider_key, dlt_identity_id, template_category, description,
    variable_mappings, dlt_verification_status, dlt_verified_at,
    local_enabled, last_test_status, last_test_note,
    approval_status, approved_by, approved_at, is_active, created_by
)
SELECT
    'CWP_LOGIN_OTP',
    'otp.login',
    'sms',
    'en',
    1,
    NULL,
    E'Hey {#VAR#},\n\nYour OTP is {#VAR#}\n\nDo not share it with anyone.\n\nCWP DETAILERS AND MOTORS',
    '["recipientName","otp"]'::jsonb,
    '219740',
    NULL,
    'fast2sms',
    i.id,
    'service',
    'Verified Fast2SMS DLT Service OTP template for CWP login & verification.',
    '[
        {"position":1,"label":"Recipient Name","source":"recipient.name","dataType":"string","required":true,"maxLength":30,"fallback":"Customer","sensitive":false},
        {"position":2,"label":"OTP Code","source":"otp.code","dataType":"numeric_otp","required":true,"maxLength":30,"fallback":null,"sensitive":true}
    ]'::jsonb,
    'verified',
    CURRENT_TIMESTAMP,
    TRUE,
    'untested',
    'Dashboard test SMS confirmed by owner; CWP application live delivery not yet tested.',
    'approved',
    'owner_dashboard_verification',
    CURRENT_TIMESTAMP,
    TRUE,
    'system_migration_118'
FROM public.communication_dlt_identities i
WHERE i.identity_code = 'cwp_motors'
  AND NOT EXISTS (
      SELECT 1 FROM public.communication_templates t
      WHERE t.template_key = 'CWP_LOGIN_OTP'
        AND t.channel = 'sms'
        AND t.language = 'en'
        AND t.version = 1
  );

COMMIT;
