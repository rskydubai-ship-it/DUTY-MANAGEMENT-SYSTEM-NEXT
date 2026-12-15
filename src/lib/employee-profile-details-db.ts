import { db, getPool } from "@/db";
import {
  auditLogs,
  employeeProfileDetails,
  employeeProfileDetailUploads,
} from "@/db/schema";
import {
  formatIsoToDDMMYYYY,
  type JntvtiResultValue,
  type ProfileDetailsValidationReport,
} from "@/lib/employee-profile-details";
import { desc, eq, sql } from "drizzle-orm";

const REQUIRED_TABLES = [
  "employee_profile_detail_uploads",
  "employee_profile_details",
] as const;

let cachedSchemaApplied: boolean | null = null;
let cachedFalseExpiresAt = 0;

export interface ActiveProfileDetailsUploadMeta {
  id: number;
  fileName: string;
  sheetName: string;
  recordCount: number;
  uploadedBy: string;
  uploadedAtIst: string;
  createdAt: Date;
}

export interface ProfileDetailsAdminStatus {
  migration0011Applied: boolean;
  existingCount: number;
  activeUpload: ActiveProfileDetailsUploadMeta | null;
}

export interface EmployeeImportedProfileDetails {
  spNumber: string;
  dobIso: string;
  dobDisplay: string;
  dojIso: string;
  dojDisplay: string;
  jntvtiResult: JntvtiResultValue;
  updatedBy: string;
  updatedAt: Date;
}

/**
 * Checks whether additive migration `drizzle/0011_employee_profile_details.sql`
 * has been applied to the active database.
 * - Caches `true` for the warm instance.
 * - Caches `false` briefly (15s) so applying migration 0011 is picked up live
 *   without requiring a redeploy.
 */
export async function hasProfileDetailsSchema(): Promise<boolean> {
  if (cachedSchemaApplied === true) {
    return true;
  }
  if (cachedSchemaApplied === false && Date.now() < cachedFalseExpiresAt) {
    return false;
  }

  const res = await getPool().query<{ table_name: string }>(
    `
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = ANY($1::text[])
    `,
    [REQUIRED_TABLES]
  );

  const present = new Set(res.rows.map((r) => r.table_name));
  const allPresent = REQUIRED_TABLES.every((t) => present.has(t));

  if (allPresent) {
    cachedSchemaApplied = true;
  } else {
    cachedSchemaApplied = false;
    cachedFalseExpiresAt = Date.now() + 15_000;
  }

  return allPresent;
}

export async function getProfileDetailsAdminStatus(): Promise<ProfileDetailsAdminStatus> {
  const applied = await hasProfileDetailsSchema();
  if (!applied) {
    return {
      migration0011Applied: false,
      existingCount: 0,
      activeUpload: null,
    };
  }

  const [countRes, activeRows] = await Promise.all([
    db
      .select({ count: sql<number>`COUNT(*)::int` })
      .from(employeeProfileDetails),
    db
      .select()
      .from(employeeProfileDetailUploads)
      .where(eq(employeeProfileDetailUploads.isActive, true))
      .orderBy(desc(employeeProfileDetailUploads.id))
      .limit(1),
  ]);

  const active = activeRows[0] || null;
  return {
    migration0011Applied: true,
    existingCount: countRes[0]?.count ?? 0,
    activeUpload: active
      ? {
          id: active.id,
          fileName: active.fileName,
          sheetName: active.sheetName,
          recordCount: active.recordCount,
          uploadedBy: active.uploadedBy,
          uploadedAtIst: active.uploadedAtIst,
          createdAt: active.createdAt,
        }
      : null,
  };
}

export async function getEmployeeProfileDetailsBySp(
  spNumber: string
): Promise<{
  migration0011Applied: boolean;
  details: EmployeeImportedProfileDetails | null;
}> {
  const cleanSp = spNumber.trim().toUpperCase();
  if (!cleanSp) {
    return { migration0011Applied: true, details: null };
  }

  const applied = await hasProfileDetailsSchema();
  if (!applied) {
    return { migration0011Applied: false, details: null };
  }

  const [row] = await db
    .select()
    .from(employeeProfileDetails)
    .where(sql`UPPER(${employeeProfileDetails.spNumber}) = ${cleanSp}`)
    .limit(1);

  if (!row) {
    return { migration0011Applied: true, details: null };
  }

  const normalizedJntvti =
    row.jntvtiResult === "PASS" ||
    row.jntvtiResult === "FAIL" ||
    row.jntvtiResult === "NOT DONE"
      ? row.jntvtiResult
      : null;

  return {
    migration0011Applied: true,
    details: {
      spNumber: row.spNumber,
      dobIso: row.dobDate,
      dobDisplay: formatIsoToDDMMYYYY(row.dobDate),
      dojIso: row.dojDate,
      dojDisplay: formatIsoToDDMMYYYY(row.dojDate),
      jntvtiResult: normalizedJntvti,
      updatedBy: row.updatedBy,
      updatedAt: row.updatedAt,
    },
  };
}

export interface AtomicReplaceProfileDetailsParams {
  fileName: string;
  sheetName: string;
  uploadedBy: string;
  uploadedAtIst: string;
  matchedRows: ProfileDetailsValidationReport["matchedRows"];
  /** Internal test hook for transaction rollback verification; never wired to HTTP */
  onBeforeCommitForTest?: () => void | Promise<void>;
}

export interface AtomicReplaceProfileDetailsResult {
  isReplacement: boolean;
  previousCount: number;
  savedCount: number;
  uploadId: number;
  uploadedAtIst: string;
  message: string;
  activeUpload: ActiveProfileDetailsUploadMeta;
}

/**
 * Atomically replaces ONLY the imported Employee Profile Details dataset inside
 * a single PostgreSQL transaction.
 *
 * GUARANTEES:
 * - Never modifies `employees`, `user_accounts`, `duty_entries`,
 *   `approved_attendance`, `salary_*`, `safety_passes`, `face_profiles`, etc.
 * - If any insert or step fails mid-way, PostgreSQL rolls back the entire
 *   transaction so the previous imported dataset remains 100% intact.
 * - Only one upload batch is marked `is_active = true` at any time.
 */
export async function replaceEmployeeProfileDetailsAtomic(
  params: AtomicReplaceProfileDetailsParams
): Promise<AtomicReplaceProfileDetailsResult> {
  const {
    fileName,
    sheetName,
    uploadedBy,
    uploadedAtIst,
    matchedRows,
    onBeforeCommitForTest,
  } = params;

  if (matchedRows.length === 0) {
    throw new Error("Cannot commit an empty Employee Profile Details dataset.");
  }

  return await db.transaction(async (tx) => {
    const [existingCountRow] = await tx
      .select({ count: sql<number>`COUNT(*)::int` })
      .from(employeeProfileDetails);
    const previousCount = existingCountRow?.count ?? 0;

    const [prevUpload] = await tx
      .select()
      .from(employeeProfileDetailUploads)
      .where(eq(employeeProfileDetailUploads.isActive, true))
      .orderBy(desc(employeeProfileDetailUploads.id))
      .limit(1);

    // 1. Deactivate any prior active upload batch
    await tx
      .update(employeeProfileDetailUploads)
      .set({ isActive: false })
      .where(eq(employeeProfileDetailUploads.isActive, true));

    // 2. Insert new upload metadata record
    const [insertedUpload] = await tx
      .insert(employeeProfileDetailUploads)
      .values({
        fileName,
        sheetName,
        recordCount: matchedRows.length,
        uploadedBy,
        uploadedAtIst,
        isActive: true,
      })
      .returning();

    // 3. Clear ONLY the imported profile-details table (atomic replacement — zero duplicates)
    await tx.delete(employeeProfileDetails);

    // 4. Bulk-insert all validated profile detail records in chunks
    const CHUNK_SIZE = 100;
    for (let i = 0; i < matchedRows.length; i += CHUNK_SIZE) {
      const chunk = matchedRows.slice(i, i + CHUNK_SIZE);
      await tx.insert(employeeProfileDetails).values(
        chunk.map((row) => ({
          uploadId: insertedUpload.id,
          employeeId: row.employeeId,
          spNumber: row.spNumber,
          excelEmployeeName: row.excelEmployeeName,
          dobDate: row.dobIso,
          dojDate: row.dojIso,
          jntvtiResult: row.jntvtiResult,
          updatedBy: uploadedBy,
        }))
      );
    }

    if (onBeforeCommitForTest) {
      await onBeforeCommitForTest();
    }

    const isReplacement = previousCount > 0;
    const message = isReplacement
      ? "Employee Profile Details replaced successfully."
      : "Employee Profile Details uploaded successfully.";

    // 5. Record immutable audit log
    await tx.insert(auditLogs).values({
      actorRole: "ADMIN",
      actorIdentifier: uploadedBy,
      actionType: isReplacement
        ? "EMPLOYEE_PROFILE_DETAILS_REPLACED"
        : "EMPLOYEE_PROFILE_DETAILS_UPLOADED",
      targetEntity: "EMPLOYEE_PROFILE_DETAILS",
      targetIdentifier: `UPLOAD_${insertedUpload.id}`,
      beforeSnapshot: JSON.stringify({
        previousCount,
        previousUploadId: prevUpload?.id ?? null,
        previousFileName: prevUpload?.fileName ?? null,
      }),
      afterSnapshot: JSON.stringify({
        uploadId: insertedUpload.id,
        fileName,
        sheetName,
        savedCount: matchedRows.length,
        uploadedAtIst,
      }),
      timestampIst: uploadedAtIst,
    });

    return {
      isReplacement,
      previousCount,
      savedCount: matchedRows.length,
      uploadId: insertedUpload.id,
      uploadedAtIst,
      message,
      activeUpload: {
        id: insertedUpload.id,
        fileName: insertedUpload.fileName,
        sheetName: insertedUpload.sheetName,
        recordCount: insertedUpload.recordCount,
        uploadedBy: insertedUpload.uploadedBy,
        uploadedAtIst: insertedUpload.uploadedAtIst,
        createdAt: insertedUpload.createdAt,
      },
    };
  });
}
