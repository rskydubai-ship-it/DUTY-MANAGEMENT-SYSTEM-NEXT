import { db, getPool } from "@/db";
import { safetyPasses } from "@/db/schema";
import { eq, sql } from "drizzle-orm";

const REQUIRED_MIGRATION_0007_COLUMNS = [
  "storage_bucket",
  "storage_path",
  "mime_type",
  "file_size_bytes",
  "original_filename",
  "uploaded_via",
] as const;

let cachedSchemaApplied: boolean | null = null;
let cachedFalseExpiresAt = 0;

let cached0012Applied: boolean | null = null;
let cached0012FalseExpiresAt = 0;

export interface NormalizedSafetyPassRow {
  id: number;
  spNumber: string;
  employeeId: number;
  passNumber: string;
  issueDate: string;
  expiryDate: string;
  expiryDateVerified: boolean;
  expirySource: string;
  uploadedAtIst: string | null;
  hazardClearanceLevel: string;
  passImageData: string;
  storageBucket: string | null;
  storagePath: string | null;
  mimeType: string | null;
  fileSizeBytes: number | null;
  originalFilename: string | null;
  uploadedVia: string;
  issuedByAdmin: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export function isMissingColumnPgError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; message?: string; cause?: { code?: string; message?: string } };
  if (e.code === "42703" || e.cause?.code === "42703") return true;
  const msg = `${e.message || ""} ${e.cause?.message || ""}`;
  return /column "[^"]+" does not exist/i.test(msg);
}

/**
 * Checks whether additive migration `drizzle/0007_bulk_safety_pass_storage.sql`
 * columns are present on `public.safety_passes`.
 * - Caches `true` for the warm serverless instance (zero overhead once migrated).
 * - Caches `false` briefly (15s) so applying migration 0007 is picked up live
 *   without requiring a redeploy.
 */
export async function hasSafetyPassStorageSchema(): Promise<boolean> {
  if (cachedSchemaApplied === true) {
    return true;
  }
  if (cachedSchemaApplied === false && Date.now() < cachedFalseExpiresAt) {
    return false;
  }

  const res = await getPool().query<{ column_name: string }>(
    `
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'safety_passes'
        AND column_name = ANY($1::text[])
    `,
    [REQUIRED_MIGRATION_0007_COLUMNS]
  );

  const present = new Set(res.rows.map((r) => r.column_name));
  const allPresent = REQUIRED_MIGRATION_0007_COLUMNS.every((col) =>
    present.has(col)
  );

  if (allPresent) {
    cachedSchemaApplied = true;
  } else {
    cachedSchemaApplied = false;
    cachedFalseExpiresAt = Date.now() + 15_000;
  }

  return allPresent;
}

/**
 * Checks whether additive migration `drizzle/0012_safety_pass_management.sql`
 * columns and tables (`expiry_date_verified`, `safety_pass_settings`,
 * `safety_pass_expiry_alerts`) are present in this environment's database.
 */
export async function hasSafetyPassManagement0012Schema(): Promise<boolean> {
  if (cached0012Applied === true) {
    return true;
  }
  if (cached0012Applied === false && Date.now() < cached0012FalseExpiresAt) {
    return false;
  }

  try {
    const res = await getPool().query<{ ok: boolean }>(`
      SELECT (
        to_regclass('public.safety_pass_settings') IS NOT NULL
        AND to_regclass('public.safety_pass_expiry_alerts') IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'safety_passes'
            AND column_name = 'expiry_date_verified'
        )
        AND EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'safety_passes'
            AND column_name = 'expiry_source'
        )
        AND EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'safety_passes'
            AND column_name = 'uploaded_at_ist'
        )
      ) AS ok
    `);

    const applied = Boolean(res.rows[0]?.ok);
    if (applied) {
      cached0012Applied = true;
    } else {
      cached0012Applied = false;
      cached0012FalseExpiresAt = Date.now() + 15_000;
    }
    return applied;
  } catch {
    return false;
  }
}

/**
 * Selects a single employee's Safety Pass row safely across pre-0007, 0007-only,
 * and 0012-migrated databases without crashing on missing columns.
 */
export async function selectSafetyPassBySp(
  spNumber: string
): Promise<NormalizedSafetyPassRow | null> {
  const cleanSp = spNumber.trim().toUpperCase();
  if (!cleanSp) return null;

  const [hasStorageCols, has0012] = await Promise.all([
    hasSafetyPassStorageSchema(),
    hasSafetyPassManagement0012Schema(),
  ]);

  if (hasStorageCols && has0012) {
    const [row] = await db
      .select()
      .from(safetyPasses)
      .where(eq(safetyPasses.spNumber, cleanSp));
    return row || null;
  }

  if (hasStorageCols) {
    const [row0007] = await db
      .select({
        id: safetyPasses.id,
        spNumber: safetyPasses.spNumber,
        employeeId: safetyPasses.employeeId,
        passNumber: safetyPasses.passNumber,
        issueDate: safetyPasses.issueDate,
        expiryDate: safetyPasses.expiryDate,
        hazardClearanceLevel: safetyPasses.hazardClearanceLevel,
        passImageData: safetyPasses.passImageData,
        storageBucket: safetyPasses.storageBucket,
        storagePath: safetyPasses.storagePath,
        mimeType: safetyPasses.mimeType,
        fileSizeBytes: safetyPasses.fileSizeBytes,
        originalFilename: safetyPasses.originalFilename,
        uploadedVia: safetyPasses.uploadedVia,
        issuedByAdmin: safetyPasses.issuedByAdmin,
        isActive: safetyPasses.isActive,
        createdAt: safetyPasses.createdAt,
        updatedAt: safetyPasses.updatedAt,
      })
      .from(safetyPasses)
      .where(eq(safetyPasses.spNumber, cleanSp));

    if (!row0007) return null;
    return {
      ...row0007,
      expiryDateVerified: false,
      expirySource: "UNVERIFIED",
      uploadedAtIst: null,
    };
  }

  const [legacy] = await db
    .select({
      id: safetyPasses.id,
      spNumber: safetyPasses.spNumber,
      employeeId: safetyPasses.employeeId,
      passNumber: safetyPasses.passNumber,
      issueDate: safetyPasses.issueDate,
      expiryDate: safetyPasses.expiryDate,
      hazardClearanceLevel: safetyPasses.hazardClearanceLevel,
      passImageData: safetyPasses.passImageData,
      issuedByAdmin: safetyPasses.issuedByAdmin,
      isActive: safetyPasses.isActive,
      createdAt: safetyPasses.createdAt,
      updatedAt: safetyPasses.updatedAt,
    })
    .from(safetyPasses)
    .where(eq(safetyPasses.spNumber, cleanSp));

  if (!legacy) return null;

  return {
    ...legacy,
    expiryDateVerified: false,
    expirySource: "UNVERIFIED",
    uploadedAtIst: null,
    storageBucket: null,
    storagePath: null,
    mimeType: null,
    fileSizeBytes: null,
    originalFilename: null,
    uploadedVia: "LEGACY",
  };
}

export interface SafetyPassSummaryRow {
  spNumber: string;
  passNumber: string;
  expiryDate: string;
  expiryDateVerified: boolean;
  expirySource: string;
  passImageData: string;
  storagePath: string | null;
  originalFilename: string | null;
  uploadedVia: string | null;
  uploadedAtIst: string | null;
  updatedAt: Date;
}

/**
 * Selects Safety Pass metadata for a batch of SP Numbers safely across pre-0007,
 * 0007-only, and 0012-migrated databases.
 */
export async function selectSafetyPassSummariesBySpArray(
  spArrayLiteral: string
): Promise<{
  migration0007Applied: boolean;
  migration0012Applied: boolean;
  rows: SafetyPassSummaryRow[];
}> {
  const [hasStorageCols, has0012] = await Promise.all([
    hasSafetyPassStorageSchema(),
    hasSafetyPassManagement0012Schema(),
  ]);

  if (hasStorageCols && has0012) {
    const rows = await db
      .select({
        spNumber: safetyPasses.spNumber,
        passNumber: safetyPasses.passNumber,
        expiryDate: safetyPasses.expiryDate,
        expiryDateVerified: safetyPasses.expiryDateVerified,
        expirySource: safetyPasses.expirySource,
        passImageData: safetyPasses.passImageData,
        storagePath: safetyPasses.storagePath,
        originalFilename: safetyPasses.originalFilename,
        uploadedVia: safetyPasses.uploadedVia,
        uploadedAtIst: safetyPasses.uploadedAtIst,
        updatedAt: safetyPasses.updatedAt,
      })
      .from(safetyPasses)
      .where(
        sql`UPPER(${safetyPasses.spNumber}) = ANY(${spArrayLiteral}::text[])`
      );
    return { migration0007Applied: true, migration0012Applied: true, rows };
  }

  if (hasStorageCols) {
    const rows0007 = await db
      .select({
        spNumber: safetyPasses.spNumber,
        passNumber: safetyPasses.passNumber,
        expiryDate: safetyPasses.expiryDate,
        passImageData: safetyPasses.passImageData,
        storagePath: safetyPasses.storagePath,
        originalFilename: safetyPasses.originalFilename,
        uploadedVia: safetyPasses.uploadedVia,
        updatedAt: safetyPasses.updatedAt,
      })
      .from(safetyPasses)
      .where(
        sql`UPPER(${safetyPasses.spNumber}) = ANY(${spArrayLiteral}::text[])`
      );
    return {
      migration0007Applied: true,
      migration0012Applied: false,
      rows: rows0007.map((r) => ({
        ...r,
        expiryDateVerified: false,
        expirySource: "UNVERIFIED",
        uploadedAtIst: null,
      })),
    };
  }

  const legacyRows = await db
    .select({
      spNumber: safetyPasses.spNumber,
      passNumber: safetyPasses.passNumber,
      expiryDate: safetyPasses.expiryDate,
      passImageData: safetyPasses.passImageData,
      updatedAt: safetyPasses.updatedAt,
    })
    .from(safetyPasses)
    .where(
      sql`UPPER(${safetyPasses.spNumber}) = ANY(${spArrayLiteral}::text[])`
    );

  return {
    migration0007Applied: false,
    migration0012Applied: false,
    rows: legacyRows.map((r) => ({
      ...r,
      expiryDateVerified: false,
      expirySource: "UNVERIFIED",
      storagePath: null,
      originalFilename: null,
      uploadedVia: "LEGACY",
      uploadedAtIst: null,
    })),
  };
}

/**
 * Maps PostgreSQL errors to clear, safe, non-secret operational error messages
 * so real database failures are surfaced honestly instead of hidden.
 */
export function buildSafeSafetyPassDbError(
  err: unknown,
  fallbackMessage: string
): { message: string; status: number; code: string } {
  const e = err as {
    code?: string;
    message?: string;
    cause?: { code?: string; message?: string };
  };
  const pgCode = e?.code || e?.cause?.code || "";

  if (pgCode === "42703" || isMissingColumnPgError(err)) {
    return {
      status: 503,
      code: "MIGRATION_0007_REQUIRED",
      message:
        "Database schema is missing migration 0007 columns on safety_passes. Apply drizzle/0007_bulk_safety_pass_storage.sql to this environment's database.",
    };
  }
  if (pgCode === "42P01") {
    return {
      status: 503,
      code: "SCHEMA_NOT_INITIALIZED",
      message:
        "Required database tables (employees / safety_passes) are missing in this environment.",
    };
  }
  if (
    pgCode === "57P01" ||
    pgCode === "53300" ||
    /timeout|ECONNREFUSED|ENOTFOUND/i.test(
      `${e?.message || ""} ${e?.cause?.message || ""}`
    )
  ) {
    return {
      status: 503,
      code: "DATABASE_UNAVAILABLE",
      message:
        "Database connection unavailable or timed out while validating Safety Passes. Please retry.",
    };
  }

  return {
    status: 500,
    code: pgCode || "DATABASE_ERROR",
    message: fallbackMessage,
  };
}

export interface CoreSafetyPassInsertInput {
  spNumber: string;
  employeeId: number;
  passNumber: string;
  issueDate: string;
  expiryDate: string;
  hazardClearanceLevel: string;
  passImageData: string;
  issuedByAdmin: string;
  isActive?: boolean;
}

type SqlExecutor = Pick<typeof db, "execute">;

/**
 * Inserts a default Safety Pass row using ONLY the core pre-0007 columns.
 * Unlike `tx.insert(safetyPasses).values(...)` — where Drizzle emits all 18 schema
 * columns including migration-0007 `storage_bucket` / `storage_path` — this explicit
 * column list works identically on both pre-0007 Production databases and 0007-migrated
 * databases (where 0007 columns default to NULL / 'SINGLE').
 */
export async function insertCoreSafetyPassRow(
  executor: SqlExecutor,
  input: CoreSafetyPassInsertInput
): Promise<void> {
  await executor.execute(sql`
    INSERT INTO public.safety_passes (
      sp_number,
      employee_id,
      pass_number,
      issue_date,
      expiry_date,
      hazard_clearance_level,
      pass_image_data,
      issued_by_admin,
      is_active
    )
    VALUES (
      ${input.spNumber},
      ${input.employeeId},
      ${input.passNumber},
      ${input.issueDate},
      ${input.expiryDate},
      ${input.hazardClearanceLevel},
      ${input.passImageData},
      ${input.issuedByAdmin},
      ${input.isActive ?? true}
    )
  `);
}

/**
 * Legacy pre-0007 upsert helper for single manual Safety Pass upload when migration
 * 0007 columns are not yet present on `public.safety_passes`.
 */
export async function upsertLegacySafetyPassRow(
  executor: SqlExecutor,
  input: CoreSafetyPassInsertInput
): Promise<void> {
  await executor.execute(sql`
    INSERT INTO public.safety_passes (
      sp_number,
      employee_id,
      pass_number,
      issue_date,
      expiry_date,
      hazard_clearance_level,
      pass_image_data,
      issued_by_admin,
      is_active
    )
    VALUES (
      ${input.spNumber},
      ${input.employeeId},
      ${input.passNumber},
      ${input.issueDate},
      ${input.expiryDate},
      ${input.hazardClearanceLevel},
      ${input.passImageData},
      ${input.issuedByAdmin},
      ${input.isActive ?? true}
    )
    ON CONFLICT (sp_number) DO UPDATE SET
      pass_image_data = EXCLUDED.pass_image_data,
      issued_by_admin = EXCLUDED.issued_by_admin,
      is_active = EXCLUDED.is_active,
      updated_at = NOW()
  `);
}
