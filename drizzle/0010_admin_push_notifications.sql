-- =============================================================================
-- Duty Management System — Account 1 Additive Migration (0010)
-- Free Android Push Notifications (Firebase Cloud Messaging HTTP v1 / Spark Plan)
--
-- SAFETY GUARANTEES:
--   * 100% ADDITIVE — ZERO DROP / TRUNCATE / DELETE statements.
--   * Preserves all existing admin_users, employees, attendance, salary, face,
--     safety_passes, advertisements, and app_update_settings records.
--   * Adds `admin_users.is_active` (DEFAULT TRUE) so disabled Admin accounts are
--     excluded from authentication and push notifications.
--   * Creates `admin_push_tokens`, `push_notification_events`, and
--     `push_notification_deliveries` with strict uniqueness constraints
--     (preventing duplicate device registrations and duplicate notifications).
--   * Enables Row Level Security (RLS) and revokes direct PostgREST access from
--     PUBLIC, anon, and authenticated on all three new tables.
-- =============================================================================

BEGIN;

-- 1. Support active/disabled status on authorized Admin accounts
ALTER TABLE public.admin_users
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS admin_users_active_idx
  ON public.admin_users (is_active);

-- 2. Registered Android FCM device tokens belonging strictly to authorized Admins
CREATE TABLE IF NOT EXISTS public.admin_push_tokens (
  id SERIAL PRIMARY KEY,
  admin_user_id INTEGER NOT NULL
    REFERENCES public.admin_users(id) ON DELETE CASCADE,
  admin_username TEXT NOT NULL,
  device_token TEXT NOT NULL,
  device_id TEXT,
  device_label TEXT NOT NULL DEFAULT 'Android Device',
  platform TEXT NOT NULL DEFAULT 'android',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  disabled_by_user BOOLEAN NOT NULL DEFAULT FALSE,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT admin_push_tokens_platform_chk
    CHECK (platform IN ('android'))
);

CREATE UNIQUE INDEX IF NOT EXISTS admin_push_tokens_token_uniq
  ON public.admin_push_tokens (device_token);

CREATE INDEX IF NOT EXISTS admin_push_tokens_admin_active_idx
  ON public.admin_push_tokens (admin_user_id, is_active);

CREATE INDEX IF NOT EXISTS admin_push_tokens_dispatch_idx
  ON public.admin_push_tokens (is_active, disabled_by_user);

-- 3. Idempotent Push Notification Events (1 unique event_key per approval request)
CREATE TABLE IF NOT EXISTS public.push_notification_events (
  id SERIAL PRIMARY KEY,
  event_key TEXT NOT NULL,
  event_type TEXT NOT NULL,
  approval_request_id TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  target_tab TEXT NOT NULL DEFAULT 'APPROVALS',
  target_sub_section TEXT NOT NULL DEFAULT 'DUTY',
  recipient_count INTEGER NOT NULL DEFAULT 0,
  success_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PENDING',
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  CONSTRAINT push_notification_events_type_chk
    CHECK (
      event_type IN (
        'DUTY_APPROVAL',
        'REGISTRATION_APPROVAL',
        'LEAVE_APPROVAL',
        'ATTENDANCE_CORRECTION',
        'TEST_NOTIFICATION'
      )
    ),
  CONSTRAINT push_notification_events_status_chk
    CHECK (
      status IN (
        'PENDING',
        'SENT',
        'PARTIAL',
        'FAILED',
        'SKIPPED_NO_TOKENS',
        'SKIPPED_UNCONFIGURED'
      )
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS push_notification_events_key_uniq
  ON public.push_notification_events (event_key);

CREATE INDEX IF NOT EXISTS push_notification_events_type_created_idx
  ON public.push_notification_events (event_type, created_at DESC);

-- 4. Per-Device Delivery Ledger (prevents duplicate delivery per event + device)
CREATE TABLE IF NOT EXISTS public.push_notification_deliveries (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL
    REFERENCES public.push_notification_events(id) ON DELETE CASCADE,
  recipient_admin_id INTEGER NOT NULL
    REFERENCES public.admin_users(id) ON DELETE CASCADE,
  device_token_id INTEGER
    REFERENCES public.admin_push_tokens(id) ON DELETE SET NULL,
  status TEXT NOT NULL,
  fcm_message_id TEXT,
  error_code TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  CONSTRAINT push_notification_deliveries_status_chk
    CHECK (status IN ('SENT', 'FAILED', 'INVALID_TOKEN_REMOVED'))
);

CREATE UNIQUE INDEX IF NOT EXISTS push_notification_deliveries_event_token_uniq
  ON public.push_notification_deliveries (event_id, device_token_id)
  WHERE device_token_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS push_notification_deliveries_event_idx
  ON public.push_notification_deliveries (event_id);

-- 5. Strict Row Level Security & Privilege Hardening (server-side API only)
ALTER TABLE public.admin_push_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_notification_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_notification_deliveries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.admin_push_tokens FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.push_notification_events FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.push_notification_deliveries FROM PUBLIC, anon, authenticated;

COMMIT;
