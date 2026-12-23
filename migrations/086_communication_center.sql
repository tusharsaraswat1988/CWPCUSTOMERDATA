-- =========================================================================
-- Migration 086: CWP Communication Center (Phase 2)
-- Implements the 9 core Communication Center tables + atomic manual retry
-- reservation table, Mandatory Corrections A, B, and C, indexes, triggers,
-- and safe default registry/template seeds.
-- =========================================================================

BEGIN;

-- -------------------------------------------------------------------------
-- Prerequisite for Mandatory Correction B (D-17 Composite FK Referential Integrity)
-- Ensure public.cities has UNIQUE (id, business_unit_id) so child tables can
-- enforce that any non-null city_id strictly belongs to business_unit_id.
-- -------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.cities'::regclass
          AND conname = 'uq_cities_id_business_unit'
    ) THEN
        ALTER TABLE public.cities
            ADD CONSTRAINT uq_cities_id_business_unit UNIQUE (id, business_unit_id);
    END IF;
END $$;

-- -------------------------------------------------------------------------
-- Extend public.domain_outbox_events with lease & deduplication support
-- -------------------------------------------------------------------------
ALTER TABLE public.domain_outbox_events
    ADD COLUMN IF NOT EXISTS claimed_by VARCHAR(80) NULL,
    ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_domain_outbox_idempotency_key
    ON public.domain_outbox_events (idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_domain_outbox_lease
    ON public.domain_outbox_events (status, lease_expires_at)
    WHERE status = 'processing';

-- -------------------------------------------------------------------------
-- 1. communication_message_types (Message Type Registry + Mandatory Correction A)
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.communication_message_types (
    message_type VARCHAR(80) PRIMARY KEY,
    display_name VARCHAR(120) NOT NULL,
    description TEXT NULL,
    message_category VARCHAR(30) NOT NULL CHECK (message_category IN ('security_otp', 'transactional', 'operational_alert', 'reminder', 'marketing')),
    is_security_critical BOOLEAN NOT NULL DEFAULT FALSE,
    retry_budget SMALLINT NOT NULL DEFAULT 3 CHECK (retry_budget >= 0 AND retry_budget <= 10),
    default_channels TEXT[] NOT NULL DEFAULT ARRAY['whatsapp']::text[],
    requires_consent BOOLEAN NOT NULL DEFAULT FALSE,
    respects_marketing_opt_out BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_comm_msg_type_otp_critical CHECK (message_category <> 'security_otp' OR is_security_critical = TRUE),
    CONSTRAINT chk_comm_msg_type_security_zero_retry CHECK ((message_category <> 'security_otp' AND is_security_critical = FALSE) OR retry_budget = 0)
);

-- -------------------------------------------------------------------------
-- 2. communication_routing_rules (COMM-D21, COMM-D22 + Mandatory Correction B)
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.communication_routing_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_type VARCHAR(80) NOT NULL REFERENCES public.communication_message_types(message_type) ON DELETE RESTRICT,
    scope_level VARCHAR(20) NOT NULL CHECK (scope_level IN ('global', 'business_unit', 'city')),
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    sms_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    whatsapp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    email_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    global_mandatory_deny BOOLEAN NOT NULL DEFAULT FALSE,
    policy_version INTEGER NOT NULL DEFAULT 1 CHECK (policy_version >= 1),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    updated_by VARCHAR(100) NULL,
    reason TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_comm_routing_city_requires_bu CHECK (city_id IS NULL OR business_unit_id IS NOT NULL),
    CONSTRAINT fk_comm_routing_city_bu FOREIGN KEY (city_id, business_unit_id) REFERENCES public.cities(id, business_unit_id) ON DELETE RESTRICT,
    CONSTRAINT chk_comm_routing_scope_match CHECK ((scope_level = 'global' AND business_unit_id IS NULL AND city_id IS NULL) OR (scope_level = 'business_unit' AND business_unit_id IS NOT NULL AND city_id IS NULL) OR (scope_level = 'city' AND business_unit_id IS NOT NULL AND city_id IS NOT NULL)),
    CONSTRAINT chk_comm_routing_global_deny CHECK (scope_level = 'global' OR global_mandatory_deny = FALSE)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_comm_routing_active_global
    ON public.communication_routing_rules (message_type)
    WHERE scope_level = 'global' AND is_active = TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_comm_routing_active_bu
    ON public.communication_routing_rules (message_type, business_unit_id)
    WHERE scope_level = 'business_unit' AND is_active = TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_comm_routing_active_city
    ON public.communication_routing_rules (message_type, business_unit_id, city_id)
    WHERE scope_level = 'city' AND is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_comm_routing_lookup
    ON public.communication_routing_rules (message_type, scope_level, business_unit_id, city_id, is_active);

-- -------------------------------------------------------------------------
-- 3. communication_security_state (OTP emergency shutdown & security limits)
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.communication_security_state (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope_key VARCHAR(80) NOT NULL UNIQUE,
    otp_emergency_shutdown BOOLEAN NOT NULL DEFAULT FALSE,
    shutdown_reason TEXT NULL,
    shutdown_by VARCHAR(100) NULL,
    shutdown_at TIMESTAMPTZ NULL,
    resumed_by VARCHAR(100) NULL,
    resumed_at TIMESTAMPTZ NULL,
    max_otp_per_mobile_hour INTEGER NOT NULL DEFAULT 5 CHECK (max_otp_per_mobile_hour >= 1 AND max_otp_per_mobile_hour <= 50),
    max_otp_per_ip_hour INTEGER NOT NULL DEFAULT 20 CHECK (max_otp_per_ip_hour >= 1 AND max_otp_per_ip_hour <= 500),
    otp_cooldown_seconds INTEGER NOT NULL DEFAULT 60 CHECK (otp_cooldown_seconds >= 10 AND otp_cooldown_seconds <= 600),
    otp_expiry_seconds INTEGER NOT NULL DEFAULT 300 CHECK (otp_expiry_seconds >= 60 AND otp_expiry_seconds <= 1800),
    max_verify_attempts SMALLINT NOT NULL DEFAULT 5 CHECK (max_verify_attempts >= 1 AND max_verify_attempts <= 10),
    updated_by VARCHAR(100) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- -------------------------------------------------------------------------
-- 4. communication_templates (Bilingual EN/HI versioned templates)
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.communication_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    template_key VARCHAR(100) NOT NULL,
    message_type VARCHAR(80) NOT NULL REFERENCES public.communication_message_types(message_type) ON DELETE RESTRICT,
    channel VARCHAR(20) NOT NULL CHECK (channel IN ('sms', 'whatsapp', 'email')),
    language VARCHAR(10) NOT NULL CHECK (language IN ('en', 'hi')),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    subject_template TEXT NULL,
    body_template TEXT NOT NULL,
    variables_schema JSONB NOT NULL DEFAULT '[]'::jsonb,
    provider_template_id VARCHAR(150) NULL,
    dlt_template_id VARCHAR(100) NULL,
    approval_status VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (approval_status IN ('draft', 'pending_approval', 'approved', 'rejected', 'archived')),
    approved_by VARCHAR(100) NULL,
    approved_at TIMESTAMPTZ NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by VARCHAR(100) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_comm_template_version UNIQUE (template_key, channel, language, version),
    CONSTRAINT chk_comm_tpl_body_nonempty CHECK (TRIM(body_template) <> '')
);

CREATE INDEX IF NOT EXISTS idx_comm_templates_lookup
    ON public.communication_templates (message_type, channel, language, approval_status, is_active, version DESC);

CREATE OR REPLACE FUNCTION public.prevent_approved_comm_template_mutation()
RETURNS TRIGGER AS $$
BEGIN
    IF OLD.approval_status = 'approved' THEN
        IF NEW.body_template IS DISTINCT FROM OLD.body_template
           OR NEW.subject_template IS DISTINCT FROM OLD.subject_template
           OR NEW.variables_schema IS DISTINCT FROM OLD.variables_schema
           OR NEW.channel IS DISTINCT FROM OLD.channel
           OR NEW.language IS DISTINCT FROM OLD.language
           OR NEW.message_type IS DISTINCT FROM OLD.message_type
           OR NEW.version IS DISTINCT FROM OLD.version THEN
            RAISE EXCEPTION 'Approved communication template version % cannot be modified in place; create a new version', OLD.version
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_comm_templates_immutable_approved ON public.communication_templates;
CREATE TRIGGER trg_comm_templates_immutable_approved
    BEFORE UPDATE ON public.communication_templates
    FOR EACH ROW
    EXECUTE FUNCTION public.prevent_approved_comm_template_mutation();

-- -------------------------------------------------------------------------
-- 5. communication_preferences (Consent, Opt-out, Complaints + Correction B)
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.communication_preferences (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    party_type VARCHAR(20) NOT NULL CHECK (party_type IN ('customer', 'staff', 'lead')),
    party_id UUID NOT NULL,
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    preferred_language VARCHAR(10) NOT NULL DEFAULT 'en' CHECK (preferred_language IN ('en', 'hi')),
    sms_opt_in BOOLEAN NOT NULL DEFAULT TRUE,
    whatsapp_opt_in BOOLEAN NOT NULL DEFAULT TRUE,
    email_opt_in BOOLEAN NOT NULL DEFAULT TRUE,
    marketing_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
    marketing_opt_out BOOLEAN NOT NULL DEFAULT FALSE,
    marketing_opt_out_at TIMESTAMPTZ NULL,
    marketing_opt_out_reason TEXT NULL,
    email_bounced BOOLEAN NOT NULL DEFAULT FALSE,
    email_bounced_at TIMESTAMPTZ NULL,
    email_bounce_reason TEXT NULL,
    email_complaint_recorded BOOLEAN NOT NULL DEFAULT FALSE,
    email_complaint_at TIMESTAMPTZ NULL,
    email_complaint_evidence JSONB NULL,
    transactional_eligible BOOLEAN NOT NULL DEFAULT TRUE,
    consent_source VARCHAR(60) NULL,
    updated_by VARCHAR(100) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_comm_pref_party UNIQUE (party_type, party_id),
    CONSTRAINT chk_comm_pref_city_requires_bu CHECK (city_id IS NULL OR business_unit_id IS NOT NULL),
    CONSTRAINT fk_comm_pref_city_bu FOREIGN KEY (city_id, business_unit_id) REFERENCES public.cities(id, business_unit_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_comm_prefs_scope
    ON public.communication_preferences (business_unit_id, city_id, party_type);

-- -------------------------------------------------------------------------
-- 6. communication_messages (Per-channel dispatch + Corrections A & B)
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.communication_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dispatch_group_id UUID NOT NULL,
    parent_message_id UUID NULL REFERENCES public.communication_messages(id) ON DELETE RESTRICT,
    outbox_event_id UUID NULL REFERENCES public.domain_outbox_events(id) ON DELETE SET NULL,
    idempotency_key VARCHAR(180) NOT NULL UNIQUE,
    message_type VARCHAR(80) NOT NULL REFERENCES public.communication_message_types(message_type) ON DELETE RESTRICT,
    message_category VARCHAR(30) NOT NULL CHECK (message_category IN ('security_otp', 'transactional', 'operational_alert', 'reminder', 'marketing')),
    is_security_critical BOOLEAN NOT NULL DEFAULT FALSE,
    channel VARCHAR(20) NOT NULL CHECK (channel IN ('sms', 'whatsapp', 'email')),
    provider_key VARCHAR(60) NOT NULL,
    recipient_type VARCHAR(20) NOT NULL CHECK (recipient_type IN ('customer', 'staff', 'lead', 'admin', 'external')),
    recipient_id UUID NULL,
    recipient_address_masked VARCHAR(160) NOT NULL,
    recipient_address_hash CHAR(64) NULL,
    rendered_content_enc TEXT NULL,
    payload_redacted JSONB NOT NULL DEFAULT '{}'::jsonb,
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    template_id UUID NULL REFERENCES public.communication_templates(id) ON DELETE RESTRICT,
    template_version INTEGER NULL,
    language VARCHAR(10) NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'hi')),
    linked_entity_type VARCHAR(60) NULL,
    linked_entity_id VARCHAR(100) NULL,
    correlation_id VARCHAR(64) NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'claimed', 'provider_accepted', 'submitted', 'delivered', 'read', 'failed', 'dead_letter', 'suppressed', 'receipt_unconfirmed', 'cancelled')),
    retry_count SMALLINT NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
    retry_budget SMALLINT NOT NULL DEFAULT 3 CHECK (retry_budget >= 0 AND retry_budget <= 10),
    manual_retry_index SMALLINT NOT NULL DEFAULT 0 CHECK (manual_retry_index >= 0),
    is_manual_retry BOOLEAN NOT NULL DEFAULT FALSE,
    manual_retry_reason TEXT NULL,
    manual_retry_by VARCHAR(100) NULL,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    claimed_by VARCHAR(80) NULL,
    claimed_at TIMESTAMPTZ NULL,
    lease_expires_at TIMESTAMPTZ NULL,
    provider_message_id VARCHAR(180) NULL,
    provider_acceptance_state VARCHAR(30) NOT NULL DEFAULT 'none' CHECK (provider_acceptance_state IN ('none', 'accepted', 'uncertain', 'rejected')),
    receipt_deadline_at TIMESTAMPTZ NULL,
    receipt_confirmed_at TIMESTAMPTZ NULL,
    suppression_reason VARCHAR(120) NULL,
    error_code VARCHAR(80) NULL,
    error_message TEXT NULL,
    sent_at TIMESTAMPTZ NULL,
    delivered_at TIMESTAMPTZ NULL,
    failed_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_comm_msg_security_zero_retry CHECK ((message_category <> 'security_otp' AND is_security_critical = FALSE) OR retry_budget = 0),
    CONSTRAINT chk_comm_msg_retry_within_budget CHECK (retry_count <= retry_budget),
    CONSTRAINT chk_comm_msg_city_requires_bu CHECK (city_id IS NULL OR business_unit_id IS NOT NULL),
    CONSTRAINT fk_comm_msg_city_bu FOREIGN KEY (city_id, business_unit_id) REFERENCES public.cities(id, business_unit_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_comm_msg_worker_claim
    ON public.communication_messages (status, next_attempt_at, created_at)
    WHERE status = 'queued';

CREATE INDEX IF NOT EXISTS idx_comm_msg_lease_recovery
    ON public.communication_messages (status, lease_expires_at)
    WHERE status = 'claimed';

CREATE INDEX IF NOT EXISTS idx_comm_msg_receipt_deadline
    ON public.communication_messages (status, receipt_deadline_at)
    WHERE status IN ('provider_accepted', 'submitted');

CREATE INDEX IF NOT EXISTS idx_comm_msg_dispatch_group
    ON public.communication_messages (dispatch_group_id, created_at);

CREATE INDEX IF NOT EXISTS idx_comm_msg_scope_created
    ON public.communication_messages (business_unit_id, city_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_comm_msg_provider_ref
    ON public.communication_messages (provider_key, provider_message_id)
    WHERE provider_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_comm_msg_recipient_hash
    ON public.communication_messages (recipient_address_hash)
    WHERE recipient_address_hash IS NOT NULL;

-- -------------------------------------------------------------------------
-- 6b. communication_manual_retries (Mandatory Correction C: Atomic Reservation Ledger)
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.communication_manual_retries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dispatch_group_id UUID NOT NULL,
    source_message_id UUID NOT NULL REFERENCES public.communication_messages(id) ON DELETE RESTRICT,
    child_message_id UUID NULL REFERENCES public.communication_messages(id) ON DELETE RESTRICT,
    retry_sequence SMALLINT NOT NULL CHECK (retry_sequence BETWEEN 1 AND 3),
    actor_key VARCHAR(120) NOT NULL,
    actor_role VARCHAR(40) NOT NULL,
    reason TEXT NOT NULL CHECK (LENGTH(REGEXP_REPLACE(reason, '\s+', '', 'g')) >= 10),
    duplicate_risk_acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
    reconciliation_result VARCHAR(40) NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'dispatched', 'suppressed', 'cancelled')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_comm_manual_retry_group_seq UNIQUE (dispatch_group_id, retry_sequence),
    CONSTRAINT uq_comm_manual_retry_source_msg UNIQUE (source_message_id)
);

CREATE INDEX IF NOT EXISTS idx_comm_manual_retry_actor_time
    ON public.communication_manual_retries (actor_key, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_comm_manual_retry_group_time
    ON public.communication_manual_retries (dispatch_group_id, created_at DESC);

-- -------------------------------------------------------------------------
-- 7. communication_status_events (Immutable lifecycle + webhook idempotency)
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.communication_status_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id UUID NOT NULL REFERENCES public.communication_messages(id) ON DELETE CASCADE,
    event_type VARCHAR(40) NOT NULL,
    status_after VARCHAR(30) NOT NULL,
    provider_key VARCHAR(60) NULL,
    provider_event_id VARCHAR(180) NULL,
    raw_payload_redacted JSONB NOT NULL DEFAULT '{}'::jsonb,
    actor VARCHAR(100) NULL,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_comm_status_provider_event
    ON public.communication_status_events (provider_key, provider_event_id)
    WHERE provider_key IS NOT NULL AND provider_event_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_comm_status_events_msg
    ON public.communication_status_events (message_id, occurred_at ASC);

-- -------------------------------------------------------------------------
-- 8. communication_conversations & communication_conversation_messages (Inbox)
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.communication_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    channel VARCHAR(20) NOT NULL CHECK (channel IN ('whatsapp', 'sms', 'email')),
    party_type VARCHAR(20) NOT NULL DEFAULT 'customer' CHECK (party_type IN ('customer', 'staff', 'lead', 'unknown')),
    party_id UUID NULL,
    customer_name VARCHAR(150) NULL,
    external_address_masked VARCHAR(160) NOT NULL,
    external_address_hash CHAR(64) NOT NULL,
    subject VARCHAR(200) NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'assigned', 'pending_customer', 'resolved', 'closed')),
    assigned_to_user_id UUID NULL REFERENCES public.admin_users(id) ON DELETE SET NULL,
    assigned_to_username VARCHAR(100) NULL,
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    last_message_preview TEXT NULL,
    last_message_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    unread_count INTEGER NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_comm_conv_city_requires_bu CHECK (city_id IS NULL OR business_unit_id IS NOT NULL),
    CONSTRAINT fk_comm_conv_city_bu FOREIGN KEY (city_id, business_unit_id) REFERENCES public.cities(id, business_unit_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_comm_conv_scope_status
    ON public.communication_conversations (business_unit_id, city_id, status, last_message_at DESC);

CREATE TABLE IF NOT EXISTS public.communication_conversation_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES public.communication_conversations(id) ON DELETE CASCADE,
    communication_message_id UUID NULL REFERENCES public.communication_messages(id) ON DELETE SET NULL,
    direction VARCHAR(20) NOT NULL CHECK (direction IN ('inbound', 'outbound', 'internal_note')),
    sender_type VARCHAR(20) NOT NULL CHECK (sender_type IN ('customer', 'staff', 'admin', 'system')),
    sender_label VARCHAR(120) NULL,
    body_text TEXT NOT NULL,
    provider_message_id VARCHAR(180) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_comm_conv_msgs_conv
    ON public.communication_conversation_messages (conversation_id, created_at ASC);

-- -------------------------------------------------------------------------
-- 9. otp_challenges (Phase 5 OTP Engine + OTP-RETRY-01)
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.otp_challenges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    purpose VARCHAR(60) NOT NULL,
    mobile_masked VARCHAR(24) NOT NULL,
    mobile_hash CHAR(64) NOT NULL,
    otp_hash VARCHAR(255) NOT NULL,
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    dispatch_group_id UUID NOT NULL,
    parent_challenge_id UUID NULL REFERENCES public.otp_challenges(id) ON DELETE SET NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'verified', 'expired', 'locked', 'superseded', 'blocked')),
    attempt_count SMALLINT NOT NULL DEFAULT 0 CHECK (attempt_count >= 0 AND attempt_count <= 5),
    max_attempts SMALLINT NOT NULL DEFAULT 5 CHECK (max_attempts = 5),
    resend_count SMALLINT NOT NULL DEFAULT 0 CHECK (resend_count >= 0),
    cooldown_until TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    verified_at TIMESTAMPTZ NULL,
    consumed_at TIMESTAMPTZ NULL,
    client_ip_masked VARCHAR(64) NULL,
    client_ip_hash CHAR(64) NULL,
    correlation_id VARCHAR(64) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_otp_city_requires_bu CHECK (city_id IS NULL OR business_unit_id IS NOT NULL),
    CONSTRAINT fk_otp_city_bu FOREIGN KEY (city_id, business_unit_id) REFERENCES public.cities(id, business_unit_id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_otp_mobile_created
    ON public.otp_challenges (mobile_hash, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_otp_ip_created
    ON public.otp_challenges (client_ip_hash, created_at DESC)
    WHERE client_ip_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_otp_active_mobile_purpose
    ON public.otp_challenges (mobile_hash, purpose, status)
    WHERE status = 'active';

-- -------------------------------------------------------------------------
-- 10. Idempotent Initial Seeds (Registry, Security State, Global Routing, Templates)
-- -------------------------------------------------------------------------
INSERT INTO public.communication_security_state (
    scope_key, otp_emergency_shutdown, max_otp_per_mobile_hour, max_otp_per_ip_hour,
    otp_cooldown_seconds, otp_expiry_seconds, max_verify_attempts, updated_by
) VALUES (
    'global_otp', FALSE, 5, 20, 60, 300, 5, 'system_migration_086'
) ON CONFLICT (scope_key) DO NOTHING;

INSERT INTO public.communication_message_types (
    message_type, display_name, description, message_category,
    is_security_critical, retry_budget, default_channels, requires_consent, respects_marketing_opt_out
) VALUES
    ('otp.verification', 'OTP Verification', 'One-time verification passcode for customer/staff actions', 'security_otp', TRUE, 0, ARRAY['sms', 'whatsapp'], FALSE, FALSE),
    ('otp.login', 'OTP Login', 'One-time login passcode', 'security_otp', TRUE, 0, ARRAY['sms', 'whatsapp'], FALSE, FALSE),
    ('otp.step_up', 'OTP Step-Up Security', 'High-risk action verification OTP', 'security_otp', TRUE, 0, ARRAY['sms'], FALSE, FALSE),
    ('booking.confirmed', 'Booking Confirmed', 'Customer booking confirmation notice', 'transactional', FALSE, 3, ARRAY['whatsapp', 'email'], FALSE, FALSE),
    ('booking.rescheduled', 'Booking Rescheduled', 'Booking schedule change notice', 'transactional', FALSE, 3, ARRAY['whatsapp', 'email'], FALSE, FALSE),
    ('booking.cancelled', 'Booking Cancelled', 'Booking cancellation confirmation', 'transactional', FALSE, 3, ARRAY['whatsapp', 'email'], FALSE, FALSE),
    ('work.assigned', 'Work Assigned', 'Staff work assignment notification', 'operational_alert', FALSE, 3, ARRAY['whatsapp', 'sms'], FALSE, FALSE),
    ('work.completed', 'Work Completed', 'Service completion update to customer', 'transactional', FALSE, 3, ARRAY['whatsapp', 'email'], FALSE, FALSE),
    ('dcc.company_missed', 'DCC Company Missed Alert', 'Operational alert for missed DCC service', 'operational_alert', FALSE, 3, ARRAY['whatsapp', 'email'], FALSE, FALSE),
    ('solar.amc_visit_due', 'Solar AMC Visit Due', 'Reminder for scheduled solar AMC visit', 'reminder', FALSE, 3, ARRAY['whatsapp', 'email'], FALSE, FALSE),
    ('package.expiring', 'Package Expiring', 'Package renewal reminder', 'reminder', FALSE, 3, ARRAY['whatsapp', 'email'], FALSE, FALSE),
    ('invoice.issued', 'Invoice Issued', 'Customer invoice notification', 'transactional', FALSE, 3, ARRAY['whatsapp', 'email'], FALSE, FALSE),
    ('payment.received', 'Payment Received', 'Payment receipt notification', 'transactional', FALSE, 3, ARRAY['whatsapp', 'email'], FALSE, FALSE),
    ('staff.attendance_exception', 'Staff Attendance Exception', 'Operations alert for attendance exception', 'operational_alert', FALSE, 3, ARRAY['whatsapp'], FALSE, FALSE),
    ('marketing.promo', 'Promotional Offer', 'Marketing and promotional campaign message', 'marketing', FALSE, 2, ARRAY[]::text[], TRUE, TRUE),
    ('feedback.request', 'Service Feedback Request', 'Post-service customer feedback request', 'marketing', FALSE, 2, ARRAY[]::text[], TRUE, TRUE)
ON CONFLICT (message_type) DO NOTHING;

INSERT INTO public.communication_routing_rules (
    message_type, scope_level, business_unit_id, city_id,
    sms_enabled, whatsapp_enabled, email_enabled, global_mandatory_deny,
    policy_version, is_active, updated_by, reason
)
SELECT
    mt.message_type,
    'global',
    NULL,
    NULL,
    ('sms' = ANY(mt.default_channels)),
    ('whatsapp' = ANY(mt.default_channels)),
    ('email' = ANY(mt.default_channels)),
    FALSE,
    1,
    TRUE,
    'system_migration_086',
    'Initial baseline global routing policy'
FROM public.communication_message_types mt
WHERE NOT EXISTS (
    SELECT 1 FROM public.communication_routing_rules r
    WHERE r.message_type = mt.message_type
      AND r.scope_level = 'global'
      AND r.is_active = TRUE
);

INSERT INTO public.communication_templates (
    template_key, message_type, channel, language, version,
    subject_template, body_template, variables_schema, approval_status, approved_by, approved_at, created_by
) VALUES
    ('otp_verification_sms', 'otp.verification', 'sms', 'en', 1, NULL, 'Your CWP verification code is {{otp}}. Valid for {{expiryMinutes}} minutes. Do not share this code with anyone.', '["otp","expiryMinutes"]'::jsonb, 'approved', 'system_migration_086', CURRENT_TIMESTAMP, 'system_migration_086'),
    ('otp_verification_sms', 'otp.verification', 'sms', 'hi', 1, NULL, 'आपका CWP सत्यापन कोड {{otp}} है। यह {{expiryMinutes}} मिनट के लिए मान्य है। इसे किसी के साथ साझा न करें।', '["otp","expiryMinutes"]'::jsonb, 'approved', 'system_migration_086', CURRENT_TIMESTAMP, 'system_migration_086'),
    ('otp_verification_wa', 'otp.verification', 'whatsapp', 'en', 1, NULL, 'Your CWP verification code is {{otp}}. Valid for {{expiryMinutes}} minutes. Please do not share it.', '["otp","expiryMinutes"]'::jsonb, 'approved', 'system_migration_086', CURRENT_TIMESTAMP, 'system_migration_086'),
    ('otp_verification_wa', 'otp.verification', 'whatsapp', 'hi', 1, NULL, 'आपका CWP सत्यापन कोड {{otp}} है। यह {{expiryMinutes}} मिनट तक वैध है। कृपया इसे किसी के साथ साझा न करें।', '["otp","expiryMinutes"]'::jsonb, 'approved', 'system_migration_086', CURRENT_TIMESTAMP, 'system_migration_086'),
    ('booking_confirmed_wa', 'booking.confirmed', 'whatsapp', 'en', 1, NULL, 'Hello {{customerName}}, your CWP booking {{bookingRef}} for {{serviceName}} on {{serviceDate}} is confirmed.', '["customerName","bookingRef","serviceName","serviceDate"]'::jsonb, 'approved', 'system_migration_086', CURRENT_TIMESTAMP, 'system_migration_086'),
    ('booking_confirmed_wa', 'booking.confirmed', 'whatsapp', 'hi', 1, NULL, 'नमस्ते {{customerName}}, आपकी CWP बुकिंग {{bookingRef}} ({{serviceName}}) दिनांक {{serviceDate}} के लिए कन्फर्म हो गई है।', '["customerName","bookingRef","serviceName","serviceDate"]'::jsonb, 'approved', 'system_migration_086', CURRENT_TIMESTAMP, 'system_migration_086'),
    ('booking_confirmed_email', 'booking.confirmed', 'email', 'en', 1, 'CWP Booking Confirmed - {{bookingRef}}', 'Hello {{customerName}}, your CWP service booking {{bookingRef}} for {{serviceName}} scheduled on {{serviceDate}} is confirmed.', '["customerName","bookingRef","serviceName","serviceDate"]'::jsonb, 'approved', 'system_migration_086', CURRENT_TIMESTAMP, 'system_migration_086'),
    ('booking_confirmed_email', 'booking.confirmed', 'email', 'hi', 1, 'CWP बुकिंग कन्फर्म - {{bookingRef}}', 'नमस्ते {{customerName}}, आपकी CWP सेवा बुकिंग {{bookingRef}} ({{serviceName}}) दिनांक {{serviceDate}} के लिए कन्फर्म हो गई है।', '["customerName","bookingRef","serviceName","serviceDate"]'::jsonb, 'approved', 'system_migration_086', CURRENT_TIMESTAMP, 'system_migration_086'),
    ('payment_received_email', 'payment.received', 'email', 'en', 1, 'CWP Payment Receipt - {{receiptNo}}', 'Thank you {{customerName}}. We received INR {{amount}} against {{invoiceNo}} (Receipt: {{receiptNo}}).', '["customerName","amount","invoiceNo","receiptNo"]'::jsonb, 'approved', 'system_migration_086', CURRENT_TIMESTAMP, 'system_migration_086'),
    ('payment_received_email', 'payment.received', 'email', 'hi', 1, 'CWP भुगतान रसीद - {{receiptNo}}', 'धन्यवाद {{customerName}}। हमें {{invoiceNo}} के विरुद्ध ₹{{amount}} प्राप्त हुए हैं (रसीद: {{receiptNo}})।', '["customerName","amount","invoiceNo","receiptNo"]'::jsonb, 'approved', 'system_migration_086', CURRENT_TIMESTAMP, 'system_migration_086'),
    ('payment_received_wa', 'payment.received', 'whatsapp', 'en', 1, NULL, 'Thank you {{customerName}}! Payment of INR {{amount}} received for {{invoiceNo}}. Receipt: {{receiptNo}}.', '["customerName","amount","invoiceNo","receiptNo"]'::jsonb, 'approved', 'system_migration_086', CURRENT_TIMESTAMP, 'system_migration_086'),
    ('invoice_issued_email', 'invoice.issued', 'email', 'en', 1, 'CWP Invoice {{invoiceNo}}', 'Hello {{customerName}}, invoice {{invoiceNo}} for INR {{amount}} has been issued.', '["customerName","invoiceNo","amount"]'::jsonb, 'approved', 'system_migration_086', CURRENT_TIMESTAMP, 'system_migration_086'),
    ('marketing_promo_email', 'marketing.promo', 'email', 'en', 1, 'CWP Care Update - {{offerTitle}}', 'Hello {{customerName}}, explore our latest seasonal service care offer: {{offerTitle}}.', '["customerName","offerTitle"]'::jsonb, 'approved', 'system_migration_086', CURRENT_TIMESTAMP, 'system_migration_086'),
    ('marketing_promo_wa', 'marketing.promo', 'whatsapp', 'en', 1, NULL, 'Hello {{customerName}}, CWP Care Update: {{offerTitle}}.', '["customerName","offerTitle"]'::jsonb, 'approved', 'system_migration_086', CURRENT_TIMESTAMP, 'system_migration_086')
ON CONFLICT (template_key, channel, language, version) DO NOTHING;

COMMIT;
