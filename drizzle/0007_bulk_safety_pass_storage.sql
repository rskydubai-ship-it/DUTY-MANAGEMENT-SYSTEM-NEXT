-- =============================================================================
-- Duty Management System — Account 1 Additive Migration (0007)
-- Bulk Safety Pass Private Supabase Storage & Security Hardening
--
-- SAFETY GUARANTEES:
--   * 100% ADDITIVE — ZERO DROP / TRUNCATE / DELETE statements.
--   * ZERO modifications to existing employee, attendance, salary, or face data.
--   * Preserves legacy `safety_passes.pass_image_data` column for backward
--     compatibility while adding Supabase Storage object metadata columns.
--   * Enables Row Level Security (RLS) on `public.safety_passes` and revokes
--     all direct PostgREST privileges from PUBLIC, anon, and authenticated so
--     only authenticated server-side Next.js API routes can read/write passes.
--   * Provisions the private `safety-passes` Supabase Storage bucket
--     (`public = FALSE`, 5 MB max file size, `image/jpeg` & `image/png` only).
-- =============================================================================

BEGIN;

-- 1. Additive private Storage metadata columns on `public.safety_passes`
ALTER TABLE public.safety_passes
  ADD COLUMN IF NOT EXISTS storage_bucket TEXT;

ALTER TABLE public.safety_passes
  ADD COLUMN IF NOT EXISTS storage_path TEXT;

ALTER TABLE public.safety_passes
  ADD COLUMN IF NOT EXISTS mime_type TEXT;

ALTER TABLE public.safety_passes
  ADD COLUMN IF NOT EXISTS file_size_bytes INTEGER;

ALTER TABLE public.safety_passes
  ADD COLUMN IF NOT EXISTS original_filename TEXT;

ALTER TABLE public.safety_passes
  ADD COLUMN IF NOT EXISTS uploaded_via TEXT NOT NULL DEFAULT 'SINGLE';

CREATE INDEX IF NOT EXISTS safety_passes_storage_path_idx
  ON public.safety_passes (storage_path)
  WHERE storage_path IS NOT NULL;

-- 2. Lock down `public.safety_passes` with RLS and revoke direct client roles
ALTER TABLE public.safety_passes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.safety_passes FROM PUBLIC;
REVOKE ALL ON TABLE public.safety_passes FROM anon;
REVOKE ALL ON TABLE public.safety_passes FROM authenticated;

-- 3. Provision private `safety-passes` bucket in Supabase Storage (never public)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'safety-passes',
  'safety-passes',
  FALSE,
  5242880,
  ARRAY['image/jpeg', 'image/png']
)
ON CONFLICT (id) DO UPDATE SET
  public = FALSE,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

COMMIT;
