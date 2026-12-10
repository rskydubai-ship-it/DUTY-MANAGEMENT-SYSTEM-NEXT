-- =============================================================================
-- Duty Management System — Account 1 PREVIEW-ONLY Additive Migration (Revised)
--
-- SAFETY GUARANTEES:
--   * ZERO DROP / TRUNCATE / DELETE statements.
--   * ZERO UPDATE statements on any existing table.
--   * Existing employees default to skill_matrix = 'UNVERIFIED' (NOT SEMISKILLED).
--   * Existing profile_photo_url and department values remain 100% unchanged.
--   * RLS is NOT enabled on existing tables or new tables in this script.
--   * 100% additive & safe alongside live Production (`main`).
-- =============================================================================

BEGIN;

-- 1. Extend `employees` with new columns only (existing rows remain untouched)
ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS skill_matrix TEXT NOT NULL DEFAULT 'UNVERIFIED';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'employees_skill_matrix_check'
  ) THEN
    ALTER TABLE employees
      ADD CONSTRAINT employees_skill_matrix_check
      CHECK (skill_matrix IN ('SKILLED', 'SEMISKILLED', 'UNSKILLED', 'UNVERIFIED'));
  END IF;
END $$;

ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS uan_number TEXT;

ALTER TABLE employees
  ADD COLUMN IF NOT EXISTS esic_number TEXT;

-- Applies ONLY to future inserts that omit department; existing rows are NOT modified
ALTER TABLE employees
  ALTER COLUMN department SET DEFAULT 'DISPATCH';

CREATE INDEX IF NOT EXISTS employees_skill_matrix_idx
  ON employees (skill_matrix);

-- 2. Extend `duty_entries` and `approved_attendance` with Auto Duty OUT tracking
ALTER TABLE duty_entries
  ADD COLUMN IF NOT EXISTS is_auto_punch_out BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE duty_entries
  ADD COLUMN IF NOT EXISTS auto_punch_out_at TEXT;

ALTER TABLE approved_attendance
  ADD COLUMN IF NOT EXISTS is_auto_punch_out BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS duty_entries_open_in_idx
  ON duty_entries (sp_number, duty_date)
  WHERE duty_in_time IS NOT NULL AND (duty_out_time IS NULL OR duty_out_time = '');

-- 3. New Table: `salary_configs` (Versioned Admin Salary Rates & Allowances)
CREATE TABLE IF NOT EXISTS salary_configs (
  id SERIAL PRIMARY KEY,
  effective_from TEXT NOT NULL, -- YYYY-MM-DD
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  skilled_duty_rate NUMERIC(10, 2) NOT NULL DEFAULT 491.00,
  semiskilled_duty_rate NUMERIC(10, 2) NOT NULL DEFAULT 447.00,
  unskilled_duty_rate NUMERIC(10, 2) NOT NULL DEFAULT 406.00,
  skilled_attend_bonus NUMERIC(10, 2) NOT NULL DEFAULT 54.00,
  semiskilled_attend_bonus NUMERIC(10, 2) NOT NULL DEFAULT 52.00,
  unskilled_attend_bonus NUMERIC(10, 2) NOT NULL DEFAULT 50.00,
  skilled_food_allow NUMERIC(10, 2) NOT NULL DEFAULT 40.00,
  semiskilled_food_allow NUMERIC(10, 2) NOT NULL DEFAULT 40.00,
  unskilled_food_allow NUMERIC(10, 2) NOT NULL DEFAULT 40.00,
  skilled_other_allow NUMERIC(10, 2) NOT NULL DEFAULT 111.00,
  semiskilled_other_allow NUMERIC(10, 2) NOT NULL DEFAULT 105.00,
  unskilled_other_allow NUMERIC(10, 2) NOT NULL DEFAULT 98.00,
  pf_percent NUMERIC(6, 3) NOT NULL DEFAULT 12.000,
  esic_percent NUMERIC(6, 3) NOT NULL DEFAULT 0.750,
  default_ot_hours NUMERIC(8, 2) NOT NULL DEFAULT 0.00,
  ptax_formula TEXT NOT NULL DEFAULT 'IF(AND(T>=10000,T<20000),0,IF(AND(T>=20001,T<30000),100,IF(AND(T>=30001,T<50000),140,0)))',
  notes TEXT,
  updated_by TEXT NOT NULL,
  updated_at_ist TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS salary_configs_active_idx
  ON salary_configs (is_active);
CREATE INDEX IF NOT EXISTS salary_configs_effective_from_idx
  ON salary_configs (effective_from DESC);

-- Seed 1 baseline rate row ONLY if `salary_configs` is currently empty
INSERT INTO salary_configs (
  effective_from,
  is_active,
  skilled_duty_rate,
  semiskilled_duty_rate,
  unskilled_duty_rate,
  skilled_attend_bonus,
  semiskilled_attend_bonus,
  unskilled_attend_bonus,
  skilled_food_allow,
  semiskilled_food_allow,
  unskilled_food_allow,
  skilled_other_allow,
  semiskilled_other_allow,
  unskilled_other_allow,
  pf_percent,
  esic_percent,
  default_ot_hours,
  notes,
  updated_by,
  updated_at_ist
)
SELECT
  '2026-11-01',
  TRUE,
  491.00, 447.00, 406.00,
  54.00, 52.00, 50.00,
  40.00, 40.00, 40.00,
  111.00, 105.00, 98.00,
  12.000, 0.750, 0.00,
  'Initial KHAN ENTERPRISE Salary Rates & Allowances baseline',
  'SYSTEM_MIGRATION',
  TO_CHAR(NOW() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH12:MI AM') || ' IST'
WHERE NOT EXISTS (SELECT 1 FROM salary_configs);

-- 4. New Table: `monthly_salary_adjustments` (Employee-wise OT, Advance, Leave/Holiday/Extra)
CREATE TABLE IF NOT EXISTS monthly_salary_adjustments (
  id SERIAL PRIMARY KEY,
  sp_number TEXT NOT NULL,
  employee_id INTEGER REFERENCES employees(id) ON DELETE RESTRICT,
  salary_year INTEGER NOT NULL,
  salary_month INTEGER NOT NULL CHECK (salary_month >= 1 AND salary_month <= 12),
  ot_hours NUMERIC(8, 2) NOT NULL DEFAULT 0.00,
  advance_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  leave_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  holiday_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  extra_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  notes TEXT,
  updated_by TEXT NOT NULL,
  updated_at_ist TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS monthly_salary_adj_sp_ym_uniq
  ON monthly_salary_adjustments (sp_number, salary_year, salary_month);
CREATE INDEX IF NOT EXISTS monthly_salary_adj_ym_idx
  ON monthly_salary_adjustments (salary_year, salary_month);

-- 5. New Table: `salary_upload_batches` (Audit metadata for KHAN1/KHAN2 Excel uploads)
CREATE TABLE IF NOT EXISTS salary_upload_batches (
  id SERIAL PRIMARY KEY,
  salary_year INTEGER NOT NULL,
  salary_month INTEGER NOT NULL CHECK (salary_month >= 1 AND salary_month <= 12),
  file_name TEXT NOT NULL,
  worksheets_json TEXT NOT NULL,
  khan1_count INTEGER NOT NULL DEFAULT 0,
  khan2_count INTEGER NOT NULL DEFAULT 0,
  total_records INTEGER NOT NULL DEFAULT 0,
  total_gross NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  total_deduction NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  total_net NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  status TEXT NOT NULL DEFAULT 'IMPORTED', -- IMPORTED | SUPERSEDED
  uploaded_by TEXT NOT NULL,
  uploaded_at_ist TEXT NOT NULL,
  notes TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS salary_upload_batches_ym_idx
  ON salary_upload_batches (salary_year, salary_month);

-- 6. New Table: `monthly_salary_records` (Immutable historical KHAN1/KHAN2 payroll rows)
CREATE TABLE IF NOT EXISTS monthly_salary_records (
  id SERIAL PRIMARY KEY,
  batch_id INTEGER NOT NULL REFERENCES salary_upload_batches(id) ON DELETE RESTRICT,
  sp_number TEXT NOT NULL,
  employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  salary_year INTEGER NOT NULL,
  salary_month INTEGER NOT NULL CHECK (salary_month >= 1 AND salary_month <= 12),
  sheet_name TEXT NOT NULL,
  excel_row_number INTEGER NOT NULL,
  serial_no INTEGER,
  employee_name TEXT NOT NULL,
  allowance_flag TEXT NOT NULL DEFAULT 'YES',
  uan_number TEXT,
  esic_number TEXT,
  skill_matrix TEXT NOT NULL,
  duty_attend NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  ot_hours NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  daily_rate NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  ot_rate NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  basic_payment NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  ot_payment NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  attend_bonus NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  food_allow NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  other_allow NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  leave_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  holiday_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  extra_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  gross_payment NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  pf_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  esic_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  ptax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  advance_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  total_deduction NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  net_payable NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  attend_bonus_header TEXT,
  food_allow_header TEXT,
  other_allow_header TEXT,
  is_locked BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS monthly_salary_rec_sp_ym_uniq
  ON monthly_salary_records (sp_number, salary_year, salary_month);
CREATE INDEX IF NOT EXISTS monthly_salary_rec_ym_idx
  ON monthly_salary_records (salary_year, salary_month);
CREATE INDEX IF NOT EXISTS monthly_salary_rec_batch_idx
  ON monthly_salary_records (batch_id);

-- 7. New Table: `schedule_executions` (Idempotent audit log for Auto Duty OUT)
CREATE TABLE IF NOT EXISTS schedule_executions (
  id SERIAL PRIMARY KEY,
  execution_id TEXT NOT NULL UNIQUE,
  schedule_name TEXT NOT NULL,
  scheduled_at TEXT NOT NULL,
  processed_count INTEGER NOT NULL DEFAULT 0,
  executed_at_ist TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS schedule_executions_exec_id_idx
  ON schedule_executions (execution_id);

-- RLS intentionally NOT enabled on existing or new tables in this Preview migration.

COMMIT;
