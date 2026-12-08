import { getPool } from "@/db";
import { employees } from "@/db/schema";

export type LinkedEmployeeRecord = typeof employees.$inferSelect;

export interface AdminEmployeeLink {
  linkedEmployee: LinkedEmployeeRecord | null;
  linkedSpNumber: string | null;
}

interface LinkedEmployeeRow {
  id: number;
  sp_number: string;
  full_name: string;
  department: string;
  designation: string;
  skill_matrix: string | null;
  uan_number: string | null;
  esic_number: string | null;
  phone_number: string | null;
  default_shift: string;
  is_master_active: boolean;
  created_at: Date;
  updated_at: Date;
}

/**
 * Resolves the active employee record belonging to an authenticated admin
 * using ONLY verified explicit relationships in a single lightweight query
 * (omitting heavy profile_photo_url blobs):
 * 1. `admin_users.employee_id` -> active `employees.id`
 * 2. `admin_users.sp_number` -> active `employees.sp_number`
 * 3. Exact match of `admin_users.username` against active `employees.sp_number`
 *
 * NEVER falls back to an arbitrary employee in the database.
 */
export async function resolveAdminEmployee(
  adminUsername?: string | null
): Promise<AdminEmployeeLink> {
  const cleanUsername = (adminUsername || "").trim().toUpperCase();
  if (!cleanUsername) {
    return { linkedEmployee: null, linkedSpNumber: null };
  }

  const res = await getPool().query<LinkedEmployeeRow>(
    `
    SELECT
      e.id,
      e.sp_number,
      e.full_name,
      e.department,
      e.designation,
      e.skill_matrix,
      e.uan_number,
      e.esic_number,
      e.phone_number,
      e.default_shift,
      e.is_master_active,
      e.created_at,
      e.updated_at
    FROM admin_users a
    JOIN employees e
      ON e.is_master_active = TRUE
     AND (
       (a.employee_id IS NOT NULL AND e.id = a.employee_id)
       OR (a.employee_id IS NULL AND a.sp_number IS NOT NULL AND e.sp_number = UPPER(TRIM(a.sp_number)))
       OR (a.employee_id IS NULL AND a.sp_number IS NULL AND e.sp_number = UPPER(TRIM(a.username)))
     )
    WHERE a.username = $1
    LIMIT 1
    `,
    [cleanUsername]
  );

  const row = res.rows[0];
  if (!row) {
    return { linkedEmployee: null, linkedSpNumber: null };
  }

  return {
    linkedEmployee: {
      id: row.id,
      spNumber: row.sp_number,
      fullName: row.full_name,
      department: row.department || "DISPATCH",
      designation: row.designation,
      skillMatrix: row.skill_matrix || "SEMISKILLED",
      uanNumber: row.uan_number,
      esicNumber: row.esic_number,
      phoneNumber: row.phone_number,
      defaultShift: row.default_shift,
      profilePhotoUrl: null,
      isMasterActive: row.is_master_active,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    },
    linkedSpNumber: row.sp_number,
  };
}
