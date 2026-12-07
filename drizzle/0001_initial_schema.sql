-- Duty Management System — Initial Independent PostgreSQL Schema (Supabase)
-- Safe to run directly in Supabase SQL Editor or via `npm run db:push`.

CREATE TABLE IF NOT EXISTS employees (
  id SERIAL PRIMARY KEY,
  sp_number TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT 'Operations Division',
  designation TEXT NOT NULL,
  phone_number TEXT,
  default_shift TEXT NOT NULL DEFAULT 'A',
  profile_photo_url TEXT,
  is_master_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS employees_sp_number_idx ON employees (sp_number);
CREATE INDEX IF NOT EXISTS employees_active_idx ON employees (is_master_active);
CREATE INDEX IF NOT EXISTS employees_designation_idx ON employees (designation);

CREATE TABLE IF NOT EXISTS user_accounts (
  id SERIAL PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  sp_number TEXT NOT NULL UNIQUE,
  phone_number TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  account_status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
  approved_by TEXT,
  approved_at TEXT,
  last_login_at TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS user_accounts_sp_number_idx ON user_accounts (sp_number);
CREATE INDEX IF NOT EXISTS user_accounts_status_idx ON user_accounts (account_status);

CREATE TABLE IF NOT EXISTS face_profiles (
  id SERIAL PRIMARY KEY,
  sp_number TEXT NOT NULL UNIQUE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  reference_photo_data TEXT NOT NULL,
  face_descriptor TEXT NOT NULL,
  capture_device TEXT DEFAULT 'Web / Android Camera',
  verified_status TEXT NOT NULL DEFAULT 'VERIFIED',
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS face_profiles_sp_number_idx ON face_profiles (sp_number);

CREATE TABLE IF NOT EXISTS safety_passes (
  id SERIAL PRIMARY KEY,
  sp_number TEXT NOT NULL UNIQUE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  pass_number TEXT NOT NULL,
  issue_date TEXT NOT NULL,
  expiry_date TEXT NOT NULL,
  hazard_clearance_level TEXT NOT NULL,
  pass_image_data TEXT NOT NULL,
  issued_by_admin TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS safety_passes_sp_number_idx ON safety_passes (sp_number);

CREATE TABLE IF NOT EXISTS duty_entries (
  id SERIAL PRIMARY KEY,
  sp_number TEXT NOT NULL,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  employee_name TEXT NOT NULL,
  duty_date TEXT NOT NULL,
  shift_code TEXT NOT NULL,
  scheduled_timing TEXT NOT NULL,
  duty_in_time TEXT,
  duty_in_timestamp TEXT,
  duty_in_method TEXT,
  duty_in_face_score TEXT,
  duty_out_time TEXT,
  duty_out_timestamp TEXT,
  duty_out_method TEXT,
  duty_out_face_score TEXT,
  approval_status TEXT NOT NULL DEFAULT 'PENDING',
  approved_by TEXT,
  approved_at TEXT,
  rejection_reason TEXT,
  remarks TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS duty_entries_sp_date_idx ON duty_entries (sp_number, duty_date);
CREATE INDEX IF NOT EXISTS duty_entries_status_idx ON duty_entries (approval_status);

CREATE TABLE IF NOT EXISTS approved_attendance (
  id SERIAL PRIMARY KEY,
  duty_entry_id INTEGER,
  sp_number TEXT NOT NULL,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  employee_name TEXT NOT NULL,
  duty_date TEXT NOT NULL,
  year INTEGER NOT NULL,
  month INTEGER NOT NULL,
  day_of_week TEXT NOT NULL,
  shift_code TEXT NOT NULL,
  scheduled_timing TEXT NOT NULL,
  duty_in_time TEXT NOT NULL,
  duty_out_time TEXT NOT NULL,
  is_overnight_shift BOOLEAN NOT NULL DEFAULT FALSE,
  attendance_status TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  approved_at TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS approved_attendance_sp_date_uniq ON approved_attendance (sp_number, duty_date);
CREATE INDEX IF NOT EXISTS approved_attendance_year_month_idx ON approved_attendance (year, month);

CREATE TABLE IF NOT EXISTS shift_assignments (
  id SERIAL PRIMARY KEY,
  sp_number TEXT NOT NULL,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  duty_date TEXT NOT NULL,
  shift_code TEXT NOT NULL,
  shift_timing TEXT NOT NULL,
  assigned_by TEXT NOT NULL,
  notes TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS shift_assignments_sp_date_idx ON shift_assignments (sp_number, duty_date);

CREATE TABLE IF NOT EXISTS leave_records (
  id SERIAL PRIMARY KEY,
  sp_number TEXT NOT NULL,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  leave_date TEXT NOT NULL,
  leave_type TEXT NOT NULL DEFAULT 'Authorized Leave',
  reason TEXT,
  approved_by TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS leave_records_sp_date_uniq ON leave_records (sp_number, leave_date);

CREATE TABLE IF NOT EXISTS off_day_records (
  id SERIAL PRIMARY KEY,
  sp_number TEXT NOT NULL,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  off_date TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT 'Scheduled Weekly OFF',
  assigned_by TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS off_day_records_sp_date_uniq ON off_day_records (sp_number, off_date);

CREATE TABLE IF NOT EXISTS admin_users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'CHIEF_DUTY_CONTROLLER',
  password_hash TEXT NOT NULL,
  employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  sp_number TEXT,
  last_login_at TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS admin_users_username_idx ON admin_users (username);

CREATE TABLE IF NOT EXISTS approval_history (
  id SERIAL PRIMARY KEY,
  duty_entry_id INTEGER,
  sp_number TEXT NOT NULL,
  employee_name TEXT NOT NULL,
  duty_date TEXT NOT NULL,
  action TEXT NOT NULL,
  admin_username TEXT NOT NULL,
  action_timestamp TEXT NOT NULL,
  details TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS approval_history_sp_idx ON approval_history (sp_number);

CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY,
  actor_role TEXT NOT NULL,
  actor_identifier TEXT NOT NULL,
  action_type TEXT NOT NULL,
  target_entity TEXT NOT NULL,
  target_identifier TEXT NOT NULL,
  before_snapshot TEXT,
  after_snapshot TEXT,
  ip_or_device TEXT DEFAULT 'Web / Android Client',
  timestamp_ist TEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS audit_logs_actor_idx ON audit_logs (actor_identifier);
CREATE INDEX IF NOT EXISTS audit_logs_action_idx ON audit_logs (action_type);
