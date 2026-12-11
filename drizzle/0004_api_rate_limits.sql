-- =============================================================================
-- Duty Management System — Account 1 Additive Migration (0004)
-- Distributed PostgreSQL API Rate Limiting (`public.api_rate_limits`)
--
-- SAFETY GUARANTEES:
--   * ZERO DROP / TRUNCATE / DELETE statements on any existing tables.
--   * ZERO modifications to existing employee, admin, attendance, salary,
--     safety pass, or biometric tables.
--   * Stores ONLY keyed HMAC-SHA256 hashes of client IP + route bucket
--     (NEVER raw IP addresses, SP numbers, face embeddings, or secrets).
--   * Enables Row Level Security (RLS) on `public.api_rate_limits` and
--     revokes all direct privileges from PUBLIC, anon, and authenticated
--     with NO permissive public policies.
--   * 100% additive and safe alongside live Production (`main`).
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.api_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  route_scope TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS api_rate_limits_expires_at_idx
  ON public.api_rate_limits (expires_at);

CREATE INDEX IF NOT EXISTS api_rate_limits_scope_expires_idx
  ON public.api_rate_limits (route_scope, expires_at);

ALTER TABLE public.api_rate_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.api_rate_limits FROM PUBLIC;
REVOKE ALL ON TABLE public.api_rate_limits FROM anon;
REVOKE ALL ON TABLE public.api_rate_limits FROM authenticated;

COMMIT;
