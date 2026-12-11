-- =============================================================================
-- Migration 0006: Evidence-Based PostgreSQL Performance Indexes (Account 1)
-- Purely additive (`CREATE INDEX IF NOT EXISTS`).
-- Zero table, column, data, or RLS policy modifications.
-- Preserves all RLS lockdowns and privilege revocations from migrations 0004 & 0005.
-- =============================================================================

-- 1. Accelerates Employee Dashboard, Calendar Month Switch, and Salary Calculation:
--    WHERE sp_number = $1 AND year = $2 AND month = $3 ORDER BY duty_date DESC
CREATE INDEX IF NOT EXISTS approved_attendance_sp_ym_date_idx
  ON public.approved_attendance (sp_number, year, month, duty_date DESC);

-- 2. Accelerates Admin Dashboard Today KPI aggregate:
--    WHERE duty_date = $1
CREATE INDEX IF NOT EXISTS approved_attendance_duty_date_idx
  ON public.approved_attendance (duty_date);

-- 3. Accelerates Admin Dashboard Pending Duty Approvals queue (tiny partial index):
--    WHERE approval_status = 'PENDING' ORDER BY id DESC
CREATE INDEX IF NOT EXISTS duty_entries_pending_id_idx
  ON public.duty_entries (id DESC)
  WHERE approval_status = 'PENDING';

-- 4. Accelerates Duty OUT open-shift lookup, SP validation, and Auto Duty OUT scheduler:
--    WHERE sp_number = $1 AND (duty_out_time IS NULL OR duty_out_time = '') AND approval_status <> 'REJECTED' ORDER BY id DESC
CREATE INDEX IF NOT EXISTS duty_entries_open_sp_idx
  ON public.duty_entries (sp_number, id DESC)
  WHERE (duty_out_time IS NULL OR duty_out_time = '') AND approval_status <> 'REJECTED';
