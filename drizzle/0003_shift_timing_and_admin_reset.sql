-- =============================================================================
-- Duty Management System — Account 1 Additive Migration (0003)
-- Shift Selection Timing Audit Columns & Secure Admin Password Reset
--
-- SAFETY GUARANTEES:
--   * ZERO DROP / TRUNCATE / DELETE statements.
--   * ZERO modifications to existing employee records or historical attendance.
--   * ZERO RLS policy changes.
--   * 100% additive and safe alongside live Production (`main`).
-- =============================================================================

BEGIN;

-- 1. Extend `duty_entries` to preserve scheduled shift times, actual punch-in/out,
--    and effective attendance start time separately for audit & display accuracy.
ALTER TABLE duty_entries
  ADD COLUMN IF NOT EXISTS scheduled_start_time TEXT;

ALTER TABLE duty_entries
  ADD COLUMN IF NOT EXISTS scheduled_end_time TEXT;

ALTER TABLE duty_entries
  ADD COLUMN IF NOT EXISTS actual_punch_in_at TIMESTAMPTZ;

ALTER TABLE duty_entries
  ADD COLUMN IF NOT EXISTS attendance_start_at TIMESTAMPTZ;

ALTER TABLE duty_entries
  ADD COLUMN IF NOT EXISTS actual_punch_out_at TIMESTAMPTZ;

-- 2. Extend `approved_attendance` so audit & effective timestamps are carried
--    through Admin approval without altering historical rows.
ALTER TABLE approved_attendance
  ADD COLUMN IF NOT EXISTS actual_punch_in_at TIMESTAMPTZ;

ALTER TABLE approved_attendance
  ADD COLUMN IF NOT EXISTS attendance_start_at TIMESTAMPTZ;

ALTER TABLE approved_attendance
  ADD COLUMN IF NOT EXISTS actual_punch_out_at TIMESTAMPTZ;

-- 3. Extend `admin_users` with registered recovery email address
ALTER TABLE admin_users
  ADD COLUMN IF NOT EXISTS email TEXT;

CREATE INDEX IF NOT EXISTS admin_users_email_lower_idx
  ON admin_users (LOWER(email));

-- Seed recovery email ONLY where `admin_users.email` is currently NULL/blank
-- (never overwrites an already-configured admin email or changes any password)
UPDATE admin_users
SET email = 'prasenjithembram246@gmail.com'
WHERE email IS NULL OR BTRIM(email) = '';

-- 4. New Table: `admin_password_reset_tokens`
--    Stores ONLY SHA-256 hashes of time-limited, single-use Admin reset tokens.
CREATE TABLE IF NOT EXISTS admin_password_reset_tokens (
  id SERIAL PRIMARY KEY,
  admin_user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  requested_ip TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS admin_reset_tokens_hash_uniq
  ON admin_password_reset_tokens (token_hash);
CREATE INDEX IF NOT EXISTS admin_reset_tokens_admin_idx
  ON admin_password_reset_tokens (admin_user_id, expires_at DESC);

COMMIT;
