-- =========================================================================
-- Migration 091: Smart Attendance Voice Assistant & Staff Push Persistence
-- Feature ID: STAFF-ATTENDANCE-VOICE-01 (Owner Decision D-VOICE-05)
--
-- Scope: DB-DEV first; additive, idempotent, zero impact on existing
-- attendance, geofence, or payroll tables.
--
-- Creates:
--   1. public.staff_push_subscriptions (referenced by services/staffPushService.js)
--   2. public.attendance_reminders (durable state, idempotency, lease recovery)
--   3. public.attendance_reminder_audit_events (append-only event ledger)
--
-- Rollback (if ever needed before production usage):
--   DROP TABLE IF EXISTS public.attendance_reminder_audit_events;
--   DROP TABLE IF EXISTS public.attendance_reminders;
--   DROP TABLE IF EXISTS public.staff_push_subscriptions;
-- =========================================================================

BEGIN;

-- -------------------------------------------------------------------------
-- 1. Staff PWA Web Push Subscriptions
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_push_subscriptions (
  id BIGSERIAL PRIMARY KEY,
  staff_id UUID NULL REFERENCES public.staff(id) ON DELETE CASCADE,
  staff_code VARCHAR(64) NOT NULL,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device_label VARCHAR(255) NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_success_at TIMESTAMPTZ NULL,
  last_error TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_staff_push_subscriptions_endpoint UNIQUE (endpoint)
);

CREATE INDEX IF NOT EXISTS idx_staff_push_subs_active_staff
  ON public.staff_push_subscriptions (staff_id, staff_code)
  WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_staff_push_subs_inactive_cleanup
  ON public.staff_push_subscriptions (updated_at)
  WHERE is_active = FALSE;

-- -------------------------------------------------------------------------
-- 2. Durable Attendance Reminders (Idempotency, Lease Recovery & Metrics)
-- Stores NO raw message text, salary, PIN, or KYC data.
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.attendance_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reminder_key VARCHAR(240) NOT NULL,
  staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
  staff_code VARCHAR(64) NOT NULL,
  business_unit_id UUID NULL REFERENCES public.business_units(id) ON DELETE SET NULL,
  city_id UUID NULL REFERENCES public.cities(id) ON DELETE SET NULL,
  shift_id UUID NULL REFERENCES public.shift_definitions(id) ON DELETE SET NULL,
  shift_source VARCHAR(24) NOT NULL DEFAULT 'staff_profile'
    CHECK (shift_source IN ('shift_definition', 'staff_profile', 'unconfigured')),
  operational_date DATE NOT NULL,
  reminder_type VARCHAR(24) NOT NULL
    CHECK (reminder_type IN ('morning_checkin', 'checkout_pre_15', 'checkout_due', 'checkout_overdue')),
  slot_key VARCHAR(24) NOT NULL,
  scheduled_for TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  slot_expires_at TIMESTAMPTZ NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'claimed', 'dispatched', 'delivered', 'displayed', 'acknowledged', 'suppressed', 'failed')),
  suppressed_reason VARCHAR(64) NULL,
  channel VARCHAR(32) NOT NULL DEFAULT 'none',
  push_dispatch_attempts INTEGER NOT NULL DEFAULT 0 CHECK (push_dispatch_attempts >= 0),
  push_service_accepted_count INTEGER NOT NULL DEFAULT 0 CHECK (push_service_accepted_count >= 0),
  push_confirmed_delivered BOOLEAN NOT NULL DEFAULT FALSE,
  sse_clients_notified INTEGER NOT NULL DEFAULT 0 CHECK (sse_clients_notified >= 0),
  voice_played BOOLEAN NOT NULL DEFAULT FALSE,
  voice_error VARCHAR(120) NULL,
  claimed_by VARCHAR(100) NULL,
  claim_lease_until TIMESTAMPTZ NULL,
  claim_count INTEGER NOT NULL DEFAULT 0 CHECK (claim_count >= 0),
  dispatched_at TIMESTAMPTZ NULL,
  delivered_at TIMESTAMPTZ NULL,
  displayed_at TIMESTAMPTZ NULL,
  acknowledged_at TIMESTAMPTZ NULL,
  checkout_after_reminder BOOLEAN NOT NULL DEFAULT FALSE,
  last_error TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_attendance_reminders_key UNIQUE (reminder_key),
  -- Second line of defense: prevents duplicate slots even if shift_id changes mid-day
  CONSTRAINT uq_attendance_reminders_staff_slot UNIQUE (staff_id, operational_date, reminder_type, slot_key)
);

CREATE INDEX IF NOT EXISTS idx_att_rem_staff_date
  ON public.attendance_reminders (staff_id, operational_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_att_rem_metrics
  ON public.attendance_reminders (operational_date, business_unit_id, city_id, reminder_type, status);

CREATE INDEX IF NOT EXISTS idx_att_rem_stale_claims
  ON public.attendance_reminders (claim_lease_until)
  WHERE status = 'claimed';

CREATE INDEX IF NOT EXISTS idx_att_rem_pending_cancel
  ON public.attendance_reminders (staff_id, operational_date)
  WHERE status IN ('scheduled', 'claimed');

-- -------------------------------------------------------------------------
-- 3. Append-Only Attendance Reminder Audit Events
-- -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.attendance_reminder_audit_events (
  id BIGSERIAL PRIMARY KEY,
  reminder_id UUID NULL REFERENCES public.attendance_reminders(id) ON DELETE SET NULL,
  staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
  operational_date DATE NOT NULL,
  event_type VARCHAR(48) NOT NULL,
  actor_type VARCHAR(24) NOT NULL DEFAULT 'scheduler'
    CHECK (actor_type IN ('scheduler', 'staff', 'admin', 'system')),
  actor_id VARCHAR(100) NULL,
  reason VARCHAR(120) NULL,
  channel VARCHAR(32) NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_att_rem_audit_reminder
  ON public.attendance_reminder_audit_events (reminder_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_att_rem_audit_staff_date
  ON public.attendance_reminder_audit_events (staff_id, operational_date DESC);

COMMIT;
