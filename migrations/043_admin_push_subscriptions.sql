-- 043_admin_push_subscriptions.sql
-- Stores Web Push (VAPID) subscriptions and VAPID configuration for Admin V2 background notifications

CREATE TABLE IF NOT EXISTS admin_push_subscriptions (
  id BIGSERIAL PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  admin_user VARCHAR(128) DEFAULT 'admin',
  device_label VARCHAR(255) DEFAULT '',
  user_agent TEXT DEFAULT '',
  is_active BOOLEAN DEFAULT TRUE,
  last_success_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_push_subs_active
  ON admin_push_subscriptions (is_active)
  WHERE is_active = TRUE;

CREATE TABLE IF NOT EXISTS admin_push_config (
  config_key VARCHAR(64) PRIMARY KEY,
  config_value TEXT NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
