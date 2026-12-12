-- =============================================================================
-- Duty Management System — Account 1 Additive Migration (0009)
-- Admin-Managed Android APK Update Policy Configuration (Singleton Row id = 1)
--
-- SAFETY GUARANTEES:
--   * 100% ADDITIVE — ZERO DROP / TRUNCATE / DELETE statements.
--   * ZERO modifications to existing employee, attendance, salary, face,
--     safety_passes, advertisements, or admin tables.
--   * Enables Row Level Security (RLS) on `public.app_update_settings` and
--     revokes all direct PostgREST privileges from PUBLIC, anon, and
--     authenticated so only server-side Next.js API routes can read/write.
--   * Defaults to OPTIONAL updates (`minimum_supported_version_code = 12`).
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.app_update_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  update_available BOOLEAN NOT NULL DEFAULT TRUE,
  update_mode TEXT NOT NULL DEFAULT 'OPTIONAL',
  minimum_supported_version_code INTEGER NOT NULL DEFAULT 12,
  latest_version_override TEXT,
  version_code_override INTEGER,
  download_url_override TEXT,
  sha256_override TEXT,
  release_notes_override TEXT,
  published_at_override TEXT,
  updated_by TEXT NOT NULL DEFAULT 'SYSTEM',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT app_update_settings_mode_chk
    CHECK (update_mode IN ('OPTIONAL', 'MANDATORY')),
  CONSTRAINT app_update_settings_min_vc_chk
    CHECK (minimum_supported_version_code >= 1),
  CONSTRAINT app_update_settings_vc_override_chk
    CHECK (version_code_override IS NULL OR version_code_override >= 1)
);

INSERT INTO public.app_update_settings (
  id,
  update_available,
  update_mode,
  minimum_supported_version_code,
  updated_by
)
VALUES (1, TRUE, 'OPTIONAL', 12, 'SYSTEM')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.app_update_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.app_update_settings FROM PUBLIC;
REVOKE ALL ON TABLE public.app_update_settings FROM anon;
REVOKE ALL ON TABLE public.app_update_settings FROM authenticated;

COMMIT;
