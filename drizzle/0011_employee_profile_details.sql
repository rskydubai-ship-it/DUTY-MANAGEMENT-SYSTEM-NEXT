-- =============================================================================
-- Duty Management System — Account 1 Additive Migration (0011)
-- Employee Profile Details (DOB, DOJ, JNTVTI Result) & Excel Upload Metadata
--
-- SAFETY GUARANTEES:
--   * 100% ADDITIVE — ZERO DROP / TRUNCATE / DELETE statements on existing tables.
--   * Never alters `employees`, `user_accounts`, `duty_entries`,
--     `approved_attendance`, `salary_*`, `safety_passes`, `face_profiles`, etc.
--   * Stores imported Employee Profile Details in dedicated tables linked via
--     `employee_id` and unique `sp_number` so replacements are atomic and never
--     modify Employee Master records.
--   * Enables Row Level Security (RLS) and revokes direct PostgREST access from
--     PUBLIC, anon, and authenticated on both new tables.
-- =============================================================================

BEGIN;

-- 1. Upload batch metadata (tracks active imported dataset & history)
CREATE TABLE IF NOT EXISTS public.employee_profile_detail_uploads (
  id SERIAL PRIMARY KEY,
  file_name TEXT NOT NULL,
  sheet_name TEXT NOT NULL DEFAULT 'Sheet1',
  record_count INTEGER NOT NULL DEFAULT 0,
  uploaded_by TEXT NOT NULL,
  uploaded_at_ist TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS employee_profile_detail_uploads_active_idx
  ON public.employee_profile_detail_uploads (is_active, id DESC);

-- 2. Active Employee Profile Details dataset (1 record per matched employee)
CREATE TABLE IF NOT EXISTS public.employee_profile_details (
  id SERIAL PRIMARY KEY,
  upload_id INTEGER
    REFERENCES public.employee_profile_detail_uploads(id) ON DELETE SET NULL,
  employee_id INTEGER NOT NULL
    REFERENCES public.employees(id) ON DELETE CASCADE,
  sp_number TEXT NOT NULL,
  excel_employee_name TEXT,
  dob_date TEXT NOT NULL, -- YYYY-MM-DD (rendered as DD-MM-YYYY)
  doj_date TEXT NOT NULL, -- YYYY-MM-DD (rendered as DD-MM-YYYY)
  jntvti_result TEXT,     -- PASS | FAIL | NOT DONE | NULL (blank -> Not Available)
  updated_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT employee_profile_details_jntvti_chk
    CHECK (
      jntvti_result IS NULL
      OR jntvti_result IN ('PASS', 'FAIL', 'NOT DONE')
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS employee_profile_details_sp_uniq
  ON public.employee_profile_details (sp_number);

CREATE UNIQUE INDEX IF NOT EXISTS employee_profile_details_emp_uniq
  ON public.employee_profile_details (employee_id);

-- 3. Strict Row Level Security & Privilege Hardening (server-side API only)
ALTER TABLE public.employee_profile_detail_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_profile_details ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.employee_profile_detail_uploads FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.employee_profile_details FROM PUBLIC, anon, authenticated;

COMMIT;
