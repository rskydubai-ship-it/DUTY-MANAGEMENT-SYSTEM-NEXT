import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { employees } from "@/db/schema";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/duty-utils";
import {
  buildSafeSafetyPassDbError,
  hasSafetyPassStorageSchema,
  selectSafetyPassSummariesBySpArray,
} from "@/lib/safety-pass-db";
import {
  formatIsoDateToDDMMYYYY,
  inspectSafetyPassFilename,
  isRealUploadedSafetyPass,
  SAFETY_PASS_MAX_BYTES,
  SAFETY_PASS_MAX_ZIP_FILES,
  SAFETY_PASS_SP_REGEX,
  type SafetyPassFilenameFormat,
} from "@/lib/safety-pass-validation";
import { isSupabaseStorageConfigured } from "@/lib/supabase";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

interface ManifestItemInput {
  entryKey: string;
  fileName: string;
  spNumber: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
}

function verifyAdminRequest(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = verifySessionToken(token);
  return session?.role === "ADMIN" ? session : null;
}

export async function POST(req: NextRequest) {
  try {
    const adminSession = verifyAdminRequest(req);
    if (!adminSession) {
      return NextResponse.json(
        { error: "Unauthorized: Administrator session required." },
        { status: 401 }
      );
    }

    const body = await req.json();
    const rawItems = Array.isArray(body?.items)
      ? (body.items as ManifestItemInput[])
      : [];

    if (rawItems.length === 0) {
      return NextResponse.json(
        { error: "No valid image entries were provided for validation." },
        { status: 400 }
      );
    }

    if (rawItems.length > SAFETY_PASS_MAX_ZIP_FILES) {
      return NextResponse.json(
        {
          error: `ZIP contains too many image entries (${rawItems.length}). Maximum allowed per batch is ${SAFETY_PASS_MAX_ZIP_FILES}.`,
        },
        { status: 400 }
      );
    }

    // Authoritatively re-inspect every filename server-side (supports Standard & Legacy valid-date formats)
    const spCounts = new Map<string, number>();
    const normalizedItems = rawItems.map((item) => {
      const fileName = String(item?.fileName || "").trim();
      const entryKey = String(item?.entryKey || fileName);
      const inspection = inspectSafetyPassFilename(fileName);
      const spNumber =
        inspection.spNumber ||
        String(item?.spNumber || "").trim().toUpperCase();
      if (inspection.status === "VALID_FILENAME" && spNumber) {
        spCounts.set(spNumber, (spCounts.get(spNumber) || 0) + 1);
      }
      return {
        entryKey,
        fileName,
        spNumber,
        inspection,
        mimeType: String(item?.mimeType || "").toLowerCase(),
        sizeBytes: Number(item?.sizeBytes || 0),
        width: Number(item?.width || 0),
        height: Number(item?.height || 0),
      };
    });

    const validCandidateSps = Array.from(
      new Set(
        normalizedItems
          .filter(
            (i) =>
              i.inspection.status === "VALID_FILENAME" &&
              SAFETY_PASS_SP_REGEX.test(i.spNumber) &&
              (spCounts.get(i.spNumber) || 0) === 1
          )
          .map((i) => i.spNumber)
      )
    );

    const employeeMap = new Map<
      string,
      {
        id: number;
        spNumber: string;
        fullName: string;
        department: string;
        designation: string;
        skillMatrix: string;
        isMasterActive: boolean;
        existingPass: {
          hasRealUploadedPass: boolean;
          passNumber: string | null;
          originalFilename: string | null;
          expiryDate: string | null;
          expiryDateDisplay: string | null;
          expiryDateVerified: boolean;
          uploadedVia: string | null;
          updatedAt: string | null;
        };
      }
    >();

    let migration0007Applied = await hasSafetyPassStorageSchema();
    let migration0012Applied = false;

    if (validCandidateSps.length > 0) {
      const spArrayLiteral = `{${validCandidateSps
        .map((s) => `"${s.replace(/["\\]/g, "")}"`)
        .join(",")}}`;

      const [empRows, passResult] = await Promise.all([
        db
          .select({
            id: employees.id,
            spNumber: employees.spNumber,
            fullName: employees.fullName,
            department: employees.department,
            designation: employees.designation,
            skillMatrix: employees.skillMatrix,
            isMasterActive: employees.isMasterActive,
          })
          .from(employees)
          .where(sql`UPPER(${employees.spNumber}) = ANY(${spArrayLiteral}::text[])`),
        selectSafetyPassSummariesBySpArray(spArrayLiteral),
      ]);

      migration0007Applied = passResult.migration0007Applied;
      migration0012Applied = passResult.migration0012Applied;
      const passRows = passResult.rows;

      const passBySp = new Map(
        passRows.map((p) => [p.spNumber.trim().toUpperCase(), p])
      );

      for (const emp of empRows) {
        const key = emp.spNumber.trim().toUpperCase();
        const existing = passBySp.get(key);
        const hasReal = isRealUploadedSafetyPass(existing);
        employeeMap.set(key, {
          id: emp.id,
          spNumber: emp.spNumber,
          fullName: emp.fullName,
          department: emp.department,
          designation: emp.designation,
          skillMatrix: emp.skillMatrix,
          isMasterActive: emp.isMasterActive,
          existingPass: {
            hasRealUploadedPass: hasReal,
            passNumber: existing?.passNumber || null,
            originalFilename: existing?.originalFilename || null,
            expiryDate: existing?.expiryDateVerified
              ? existing.expiryDate
              : null,
            expiryDateDisplay: existing?.expiryDateVerified
              ? formatIsoDateToDDMMYYYY(existing.expiryDate)
              : null,
            expiryDateVerified: Boolean(existing?.expiryDateVerified),
            uploadedVia: existing?.uploadedVia || null,
            updatedAt: existing?.updatedAt
              ? existing.updatedAt.toISOString()
              : null,
          },
        });
      }
    }

    const matched: Array<{
      entryKey: string;
      fileName: string;
      spNumber: string;
      employeeId: number;
      fullName: string;
      department: string;
      designation: string;
      skillMatrix: string;
      isMasterActive: boolean;
      mimeType: string;
      sizeBytes: number;
      width: number;
      height: number;
      expiryDate: string;
      expiryDateDisplay: string;
      formatType: SafetyPassFilenameFormat;
      willReplaceExisting: boolean;
      existingFilename: string | null;
      existingExpiryDate: string | null;
      existingExpiryDateDisplay: string | null;
      existingUpdatedAt: string | null;
      existingUploadedVia: string | null;
    }> = [];

    const unmatched: Array<{
      entryKey: string;
      fileName: string;
      spNumber: string;
      reason: string;
    }> = [];

    const duplicates: Array<{
      entryKey: string;
      fileName: string;
      spNumber: string;
      reason: string;
    }> = [];

    const invalid: Array<{
      entryKey: string;
      fileName: string;
      spNumber: string;
      category?: string;
      reason: string;
    }> = [];

    for (const item of normalizedItems) {
      if (
        item.inspection.status !== "VALID_FILENAME" ||
        !item.inspection.spNumber ||
        !item.inspection.expiryDate ||
        !item.inspection.expiryDateDisplay ||
        !item.inspection.formatType
      ) {
        invalid.push({
          entryKey: item.entryKey,
          fileName: item.fileName,
          spNumber: item.spNumber,
          category: item.inspection.status,
          reason:
            item.inspection.reason ||
            "Invalid Safety Pass filename or missing/invalid expiry date.",
        });
        continue;
      }

      if ((spCounts.get(item.spNumber) || 0) > 1) {
        duplicates.push({
          entryKey: item.entryKey,
          fileName: item.fileName,
          spNumber: item.spNumber,
          reason: `Duplicate SP Number (${item.spNumber}) appears multiple times in ZIP.`,
        });
        continue;
      }

      if (item.sizeBytes <= 0 || item.sizeBytes > SAFETY_PASS_MAX_BYTES) {
        invalid.push({
          entryKey: item.entryKey,
          fileName: item.fileName,
          spNumber: item.spNumber,
          category: "INVALID_IMAGE",
          reason: "Image file size must be between 1 byte and 5 MB.",
        });
        continue;
      }

      const emp = employeeMap.get(item.spNumber);
      if (!emp) {
        unmatched.push({
          entryKey: item.entryKey,
          fileName: item.fileName,
          spNumber: item.spNumber,
          reason: `No employee found in database with SP Number ${item.spNumber}.`,
        });
        continue;
      }

      matched.push({
        entryKey: item.entryKey,
        fileName: item.fileName,
        spNumber: emp.spNumber,
        employeeId: emp.id,
        fullName: emp.fullName,
        department: emp.department,
        designation: emp.designation,
        skillMatrix: emp.skillMatrix,
        isMasterActive: emp.isMasterActive,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        width: item.width,
        height: item.height,
        expiryDate: item.inspection.expiryDate,
        expiryDateDisplay: item.inspection.expiryDateDisplay,
        formatType: item.inspection.formatType,
        willReplaceExisting: emp.existingPass.hasRealUploadedPass,
        existingFilename: emp.existingPass.originalFilename,
        existingExpiryDate: emp.existingPass.expiryDate,
        existingExpiryDateDisplay: emp.existingPass.expiryDateDisplay,
        existingUpdatedAt: emp.existingPass.updatedAt,
        existingUploadedVia: emp.existingPass.uploadedVia,
      });
    }

    const overwriteCount = matched.filter((m) => m.willReplaceExisting).length;
    const newCount = matched.length - overwriteCount;
    const legacyFormatCount = matched.filter(
      (m) => m.formatType === "FILENAME_LEGACY"
    ).length;
    const standardFormatCount = matched.length - legacyFormatCount;

    const storageConfigured = isSupabaseStorageConfigured();
    const uploadReady = migration0007Applied && storageConfigured;

    return NextResponse.json(
      {
        migration0007Applied,
        migration0012Applied,
        storageConfigured,
        uploadReady,
        matched,
        unmatched,
        duplicates,
        invalid,
        summary: {
          submittedCount: normalizedItems.length,
          matchedCount: matched.length,
          newCount,
          overwriteCount,
          unmatchedCount: unmatched.length,
          duplicateCount: duplicates.length,
          invalidCount: invalid.length,
          legacyFormatCount,
          standardFormatCount,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Admin Bulk Safety Pass Validate] Error:", error);
    const safeErr = buildSafeSafetyPassDbError(
      error,
      "Failed to validate Safety Pass manifest against database."
    );
    return NextResponse.json(
      { error: safeErr.message, errorCode: safeErr.code },
      { status: safeErr.status, headers: { "Cache-Control": "no-store" } }
    );
  }
}
