import { db } from "@/db";
import { adminUsers, employees } from "@/db/schema";
import { and, eq } from "drizzle-orm";

export type LinkedEmployeeRecord = typeof employees.$inferSelect;

export interface AdminEmployeeLink {
  linkedEmployee: LinkedEmployeeRecord | null;
  linkedSpNumber: string | null;
}

/**
 * Resolves the active employee record belonging to an authenticated admin
 * using ONLY verified explicit relationships:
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

  const [admin] = await db
    .select({
      employeeId: adminUsers.employeeId,
      spNumber: adminUsers.spNumber,
    })
    .from(adminUsers)
    .where(eq(adminUsers.username, cleanUsername));

  if (admin?.employeeId) {
    const [byId] = await db
      .select()
      .from(employees)
      .where(
        and(
          eq(employees.id, admin.employeeId),
          eq(employees.isMasterActive, true)
        )
      );
    return byId
      ? { linkedEmployee: byId, linkedSpNumber: byId.spNumber }
      : { linkedEmployee: null, linkedSpNumber: null };
  }

  if (admin?.spNumber) {
    const cleanSp = admin.spNumber.trim().toUpperCase();
    const [bySp] = await db
      .select()
      .from(employees)
      .where(
        and(
          eq(employees.spNumber, cleanSp),
          eq(employees.isMasterActive, true)
        )
      );
    return bySp
      ? { linkedEmployee: bySp, linkedSpNumber: bySp.spNumber }
      : { linkedEmployee: null, linkedSpNumber: null };
  }

  const [directMatch] = await db
    .select()
    .from(employees)
    .where(
      and(
        eq(employees.spNumber, cleanUsername),
        eq(employees.isMasterActive, true)
      )
    );

  if (directMatch) {
    return {
      linkedEmployee: directMatch,
      linkedSpNumber: directMatch.spNumber,
    };
  }

  return { linkedEmployee: null, linkedSpNumber: null };
}
