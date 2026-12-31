-- =========================================================================
-- Migration 119: Canonical Business Event Types for Dynamic DLT SMS
-- Additive, idempotent migration (Migration 118 remains FROZEN).
--
-- Registers missing canonical message types for future DLT SMS templates:
--   1. customer.welcome             (New customer onboarding completed)
--   2. lead.enquiry_received        (Lead / enquiry successfully submitted)
--   3. payment.outstanding_reminder (Active receivable payment reminder)
--   4. work.completed.car_wash      (Car wash / daily car cleaning completed)
--   5. work.completed.solar_cleaning(Solar panel cleaning completed)
--
-- All new message types default to EMPTY default_channels (all disabled)
-- and NO fabricated DLT/Message IDs or templates are seeded.
-- =========================================================================

BEGIN;

INSERT INTO public.communication_message_types (
    message_type, display_name, description, message_category,
    is_security_critical, retry_budget, default_channels, requires_consent, respects_marketing_opt_out
) VALUES
    ('customer.welcome', 'New Customer Welcome', 'One-time welcome notification after successful customer onboarding persistence', 'transactional', FALSE, 3, ARRAY[]::text[], FALSE, FALSE),
    ('lead.enquiry_received', 'Lead / Enquiry Acknowledgement', 'Acknowledgement sent once after successful lead or public enquiry persistence', 'transactional', FALSE, 3, ARRAY[]::text[], FALSE, FALSE),
    ('payment.outstanding_reminder', 'Outstanding Payment Reminder', 'Reminder for genuine active receivable balances (excludes cancelled, voided, settled, and non-receivable bookings)', 'reminder', FALSE, 2, ARRAY[]::text[], FALSE, FALSE),
    ('work.completed.car_wash', 'Car Wash / DCC Completion', 'Completion confirmation for daily car cleaning or car wash jobs', 'transactional', FALSE, 3, ARRAY[]::text[], FALSE, FALSE),
    ('work.completed.solar_cleaning', 'Solar Cleaning Completion', 'Completion confirmation for solar panel cleaning jobs', 'transactional', FALSE, 3, ARRAY[]::text[], FALSE, FALSE)
ON CONFLICT (message_type) DO NOTHING;

-- Seed inactive global routing rules (all channels disabled until DLT approved & owner activates)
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
    'system_migration_119',
    'Inactive baseline pending DLT template approval and owner activation'
FROM public.communication_message_types mt
WHERE mt.message_type IN (
    'customer.welcome',
    'lead.enquiry_received',
    'payment.outstanding_reminder',
    'work.completed.car_wash',
    'work.completed.solar_cleaning'
)
AND NOT EXISTS (
    SELECT 1 FROM public.communication_routing_rules r
    WHERE r.message_type = mt.message_type
      AND r.scope_level = 'global'
      AND r.is_active = TRUE
);

COMMIT;
