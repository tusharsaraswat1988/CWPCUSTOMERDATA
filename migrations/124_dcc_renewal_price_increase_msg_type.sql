-- =========================================================================
-- Migration 124: Inactive DCC Renewal Price-Increase Message Type (D-14)
-- Additive, idempotent. Does NOT enable any external channel or invent
-- DLT / WhatsApp template IDs. Stays inactive until owner approves
-- templates and provider credentials.
-- =========================================================================

BEGIN;

INSERT INTO public.communication_message_types (
    message_type, display_name, description, message_category,
    is_security_critical, retry_budget, default_channels, requires_consent, respects_marketing_opt_out
) VALUES (
    'dcc.renewal_price_increase',
    'DCC Renewal Price Increase Notice',
    'Advance notice sent before a DCC auto-renewal cycle when the published package price increases above the previous cycle total. Typed variables: customer_name, contract_number, vehicle_reg, previous_amount, new_amount, effective_date, opt_out_url.',
    'transactional',
    FALSE,
    3,
    ARRAY[]::text[],
    TRUE,
    FALSE
)
ON CONFLICT (message_type) DO NOTHING;

-- Inactive global routing rule (all channels disabled until templates approved & owner activates)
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
    FALSE,
    FALSE,
    FALSE,
    FALSE,
    1,
    TRUE,
    'system_migration_124',
    'Inactive baseline pending approved DLT/WhatsApp templates and owner activation (D-14)'
FROM public.communication_message_types mt
WHERE mt.message_type = 'dcc.renewal_price_increase'
AND NOT EXISTS (
    SELECT 1 FROM public.communication_routing_rules r
    WHERE r.message_type = mt.message_type
      AND r.scope_level = 'global'
      AND r.is_active = TRUE
);

COMMIT;
