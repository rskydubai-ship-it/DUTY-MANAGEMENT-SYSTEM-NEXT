-- =============================================================================
-- Duty Management System — Account 1 Additive Migration (0012)
-- Safety Pass Management Dashboard, Verified Expiry Metadata & Expiry Alerts
--
-- SAFETY GUARANTEES:
--   * 100% ADDITIVE — ZERO DROP TABLE / TRUNCATE / DELETE statements on existing
--     business tables (`employees`, `safety_passes`, `duty_entries`, `salary_*`,
--     `face_profiles`, `user_accounts`, `admin_users`, etc.).
--   * Preserves all existing `safety_passes` rows untouched. Existing rows
--     default `expiry_date_verified = FALSE` so legacy placeholder dates are
--     NEVER treated as invented verified expiry dates.
--   * Adds `safety_pass_settings` (configurable expiry warning threshold, default
--     30 days) and `safety_pass_expiry_alerts` (persistent Admin expiry alerts
--     with unique `alert_key` preventing duplicate notifications).
--   * Safely widens `push_notification_events_type_chk` (when table exists) to
--     include `'SAFETY_PASS_EXPIRED'`.
--   * Enables Row Level Security (RLS) and revokes direct PostgREST access from
--     PUBLIC, anon, and authenticated on all new tables.
-- =============================================================================

BEGIN;

-- 1. Additive verified-expiry metadata columns on `public.safety_passes`
ALTER TABLE public.safety_passes
  ADD COLUMN IF NOT EXISTS expiry_date_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS expiry_source TEXT NOT NULL DEFAULT 'UNVERIFIED',
  ADD COLUMN IF NOT EXISTS uploaded_at_ist TEXT;

CREATE INDEX IF NOT EXISTS safety_passes_expiry_idx
  ON public.safety_passes (is_active, expiry_date_verified, expiry_date);

-- 2. Configurable expiry warning settings (singleton row id = 1, default 30 days)
CREATE TABLE IF NOT EXISTS public.safety_pass_settings (
  id INTEGER PRIMARY KEY,
  expiring_soon_days INTEGER NOT NULL DEFAULT 30,
  critical_days INTEGER NOT NULL DEFAULT 7,
  updated_by TEXT NOT NULL DEFAULT 'SYSTEM',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT safety_pass_settings_singleton_chk CHECK (id = 1),
  CONSTRAINT safety_pass_settings_expiring_days_chk
    CHECK (expiring_soon_days >= 7 AND expiring_soon_days <= 180),
  CONSTRAINT safety_pass_settings_critical_days_chk
    CHECK (critical_days >= 1 AND critical_days <= 30)
);

INSERT INTO public.safety_pass_settings (id, expiring_soon_days, critical_days, updated_by)
VALUES (1, 30, 7, 'SYSTEM')
ON CONFLICT (id) DO NOTHING;

-- 3. Persistent Admin Safety Pass Expiry Alerts (preserved even if push fails)
CREATE TABLE IF NOT EXISTS public.safety_pass_expiry_alerts (
  id SERIAL PRIMARY KEY,
  employee_id INTEGER NOT NULL
    REFERENCES public.employees(id) ON DELETE CASCADE,
  sp_number TEXT NOT NULL,
  employee_name TEXT NOT NULL,
  expiry_date TEXT NOT NULL, -- YYYY-MM-DD (Asia/Kolkata)
  alert_key TEXT NOT NULL,   -- Unique per (sp_number, expiry_date)
  status TEXT NOT NULL DEFAULT 'ACTIVE', -- ACTIVE | RESOLVED
  push_event_id INTEGER,
  push_status TEXT NOT NULL DEFAULT 'PENDING',
  push_error TEXT,
  notified_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  resolved_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT safety_pass_expiry_alerts_status_chk
    CHECK (status IN ('ACTIVE', 'RESOLVED'))
);

CREATE UNIQUE INDEX IF NOT EXISTS safety_pass_expiry_alerts_key_uniq
  ON public.safety_pass_expiry_alerts (alert_key);

CREATE INDEX IF NOT EXISTS safety_pass_expiry_alerts_status_idx
  ON public.safety_pass_expiry_alerts (status, expiry_date);

CREATE INDEX IF NOT EXISTS safety_pass_expiry_alerts_sp_idx
  ON public.safety_pass_expiry_alerts (sp_number, status);

-- 4. Safely widen `push_notification_events_type_chk` to allow SAFETY_PASS_EXPIRED
DO $$
BEGIN
  IF to_regclass('public.push_notification_events') IS NOT NULL THEN
    ALTER TABLE public.push_notification_events
      DROP CONSTRAINT IF EXISTS push_notification_events_type_chk;

    ALTER TABLE public.push_notification_events
      ADD CONSTRAINT push_notification_events_type_chk
      CHECK (
        event_type IN (
          'DUTY_APPROVAL',
          'REGISTRATION_APPROVAL',
          'LEAVE_APPROVAL',
          'ATTENDANCE_CORRECTION',
          'TEST_NOTIFICATION',
          'SAFETY_PASS_EXPIRED'
        )
      );
  END IF;
END $$;

-- 5. Strict Row Level Security & Privilege Hardening
ALTER TABLE public.safety_pass_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.safety_pass_expiry_alerts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.safety_pass_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.safety_pass_expiry_alerts FROM PUBLIC, anon, authenticated;

COMMIT;
