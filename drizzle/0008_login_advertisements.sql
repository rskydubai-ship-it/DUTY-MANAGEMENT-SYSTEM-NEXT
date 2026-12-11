-- =============================================================================
-- Duty Management System — Account 1 Additive Migration (0008)
-- Admin-Managed Login Screen Advertisement System & Private Storage Bucket
--
-- SAFETY GUARANTEES:
--   * 100% ADDITIVE — ZERO DROP / TRUNCATE / DELETE statements.
--   * ZERO modifications to existing employee, attendance, salary, face,
--     safety_passes, or admin tables.
--   * Stores both independent durations:
--       1. `display_duration_seconds` (per-slide carousel timer, default 2s)
--       2. `campaign_start_date`, `campaign_duration_days`, `expiry_date`,
--          `expiry_at` (Asia/Kolkata midnight campaign expiry enforced on server)
--   * Enables Row Level Security (RLS) on `public.advertisements` and revokes
--     all direct client PostgREST privileges from PUBLIC, anon, and authenticated.
--   * Provisions the private `advertisements` Supabase Storage bucket
--     (`public = FALSE`, 25 MB max file size, JPEG / PNG / WebP / MP4 / WebM).
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.advertisements (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  media_type TEXT NOT NULL DEFAULT 'IMAGE',
  storage_bucket TEXT NOT NULL DEFAULT 'advertisements',
  storage_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL,
  original_filename TEXT,
  image_width INTEGER,
  image_height INTEGER,
  destination_url TEXT,
  display_duration_seconds INTEGER NOT NULL DEFAULT 2,
  campaign_start_date TEXT NOT NULL,
  campaign_duration_days INTEGER NOT NULL DEFAULT 7,
  expiry_date TEXT NOT NULL,
  expiry_at TIMESTAMPTZ NOT NULL,
  display_order INTEGER NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT advertisements_media_type_chk
    CHECK (media_type IN ('IMAGE', 'VIDEO')),
  CONSTRAINT advertisements_display_duration_chk
    CHECK (display_duration_seconds >= 1 AND display_duration_seconds <= 60),
  CONSTRAINT advertisements_campaign_duration_chk
    CHECK (campaign_duration_days >= 1 AND campaign_duration_days <= 365),
  CONSTRAINT advertisements_display_order_chk
    CHECK (display_order >= 1)
);

-- Additive column upgrade if `public.advertisements` was created before video support
ALTER TABLE public.advertisements
  ADD COLUMN IF NOT EXISTS media_type TEXT NOT NULL DEFAULT 'IMAGE';

CREATE INDEX IF NOT EXISTS advertisements_active_schedule_idx
  ON public.advertisements (is_active, campaign_start_date, expiry_date, display_order, id);

CREATE INDEX IF NOT EXISTS advertisements_order_idx
  ON public.advertisements (display_order, id);

-- Lock down `public.advertisements` with RLS and revoke direct client roles
ALTER TABLE public.advertisements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.advertisements FROM PUBLIC;
REVOKE ALL ON TABLE public.advertisements FROM anon;
REVOKE ALL ON TABLE public.advertisements FROM authenticated;

REVOKE ALL ON SEQUENCE public.advertisements_id_seq FROM PUBLIC;
REVOKE ALL ON SEQUENCE public.advertisements_id_seq FROM anon;
REVOKE ALL ON SEQUENCE public.advertisements_id_seq FROM authenticated;

-- Provision private `advertisements` bucket in Supabase Storage (never public)
-- Supports Images (JPEG/PNG/WebP) and Videos (MP4/WebM) up to 25 MB
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'advertisements',
  'advertisements',
  FALSE,
  26214400,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm']
)
ON CONFLICT (id) DO UPDATE SET
  public = FALSE,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Global Advertisement Playback Mode setting (singleton row id = 1, defaults to NO_LOOP)
CREATE TABLE IF NOT EXISTS public.advertisement_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  playback_mode TEXT NOT NULL DEFAULT 'NO_LOOP',
  updated_by TEXT NOT NULL DEFAULT 'SYSTEM',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT advertisement_settings_playback_mode_chk
    CHECK (playback_mode IN ('LOOP', 'NO_LOOP'))
);

INSERT INTO public.advertisement_settings (id, playback_mode, updated_by)
VALUES (1, 'NO_LOOP', 'SYSTEM')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.advertisement_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.advertisement_settings FROM PUBLIC;
REVOKE ALL ON TABLE public.advertisement_settings FROM anon;
REVOKE ALL ON TABLE public.advertisement_settings FROM authenticated;

COMMIT;
