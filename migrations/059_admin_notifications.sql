-- =========================================================================
-- Migration 059: Persistent Admin Notifications (GAP-023 / WS-2C)
-- SCHEMA-ONLY: NOT EXECUTED against any database in Wave 1.
-- Idempotent DDL for public.admin_notifications with dedupe suppression,
-- BU/City/Zone scoping, target_roles filtering, and read-state tracking.
-- Explicitly excludes sensitive financial, salary, PIN, or KYC columns.
-- =========================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.admin_notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dedupe_key VARCHAR(160) NULL,
    severity VARCHAR(20) NOT NULL DEFAULT 'info'
        CHECK (severity IN ('info', 'warning', 'high', 'critical', 'error')),
    category VARCHAR(60) NOT NULL DEFAULT 'system',
    title VARCHAR(200) NOT NULL,
    message TEXT NOT NULL,
    entity_type VARCHAR(60) NULL,
    entity_id VARCHAR(120) NULL,
    business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE RESTRICT,
    city_id UUID NULL REFERENCES public.cities(id) ON DELETE RESTRICT,
    zone_id UUID NULL REFERENCES public.zones(id) ON DELETE RESTRICT,
    target_roles TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    read_by JSONB NOT NULL DEFAULT '[]'::jsonb,
    read_by_actor VARCHAR(120) NULL,
    read_at TIMESTAMPTZ NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_by VARCHAR(120) NULL,
    expires_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_admin_notifications_title_nonempty CHECK (TRIM(title) <> ''),
    CONSTRAINT chk_admin_notifications_message_nonempty CHECK (TRIM(message) <> '')
);

-- Dedupe suppression: identical non-null dedupe_key is suppressed at DB layer
CREATE UNIQUE INDEX IF NOT EXISTS uq_admin_notifications_dedupe_key
    ON public.admin_notifications (dedupe_key)
    WHERE dedupe_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_admin_notifications_unread_created
    ON public.admin_notifications (is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_notifications_bu_city
    ON public.admin_notifications (business_unit_id, city_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_notifications_category
    ON public.admin_notifications (category, severity, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_notifications_target_roles
    ON public.admin_notifications USING GIN (target_roles);

-- Per-recipient read state (prevents one admin's mark-read from mutating unread state for other recipients)
CREATE TABLE IF NOT EXISTS public.admin_notification_reads (
    notification_id UUID NOT NULL REFERENCES public.admin_notifications(id) ON DELETE CASCADE,
    recipient_key VARCHAR(160) NOT NULL,
    actor_id VARCHAR(120) NULL,
    username VARCHAR(120) NULL,
    read_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (notification_id, recipient_key)
);

CREATE INDEX IF NOT EXISTS idx_admin_notification_reads_recipient
    ON public.admin_notification_reads (recipient_key, read_at DESC);

COMMIT;
