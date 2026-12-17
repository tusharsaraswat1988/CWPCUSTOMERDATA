-- =========================================================================
-- Migration 060: Per-Recipient Admin Notification Reads (P2-DEF-005)
-- Idempotent DDL for public.admin_notification_reads so one admin's
-- mark-read action does not mutate unread state for other recipients.
-- =========================================================================

BEGIN;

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
