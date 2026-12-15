import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { employees } from "@/db/schema";
import {
  getNowIST,
  SESSION_COOKIE,
  verifySessionToken,
} from "@/lib/duty-utils";
import { parseAndValidateProfileDetailsWorkbook } from "@/lib/employee-profile-details";
import {
  getProfileDetailsAdminStatus,
  hasProfileDetailsSchema,
  replaceEmployeeProfileDetailsAtomic,
} from "@/lib/employee-profile-details-db";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

const MAX_EXCEL_BYTES = 10 * 1024 * 1024; // 10 MB

function getAdminAuthResult(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = verifySessionToken(token);
  if (!session) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "Unauthorized: Administrator sign-in required." },
        { status: 401, headers: { "Cache-Control": "private, no-store" } }
      ),
    };
  }
  if (session.role !== "ADMIN") {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "Forbidden: Administrator privileges required." },
        { status: 403, headers: { "Cache-Control": "private, no-store" } }
      ),
    };
  }
  return { ok: true as const, session };
}

export async function GET(req: NextRequest) {
  try {
    const auth = getAdminAuthResult(req);
    if (!auth.ok) return auth.response;

    const status = await getProfileDetailsAdminStatus();
    return NextResponse.json(status, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    console.error("GET /api/admin/profile-details error:", err);
    return NextResponse.json(
      { error: "Failed to load Employee Profile Details status." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = getAdminAuthResult(req);
    if (!auth.ok) return auth.response;

    const schemaReady = await hasProfileDetailsSchema();
    if (!schemaReady) {
      return NextResponse.json(
        {
          error:
            "Employee Profile Details database tables are not ready yet (Migration 0011 has not been applied to this database).",
          migration0011Applied: false,
        },
        { status: 503, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return NextResponse.json(
        { error: "Invalid multipart form upload." },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const modeRaw = String(formData.get("mode") || "VALIDATE")
      .trim()
      .toUpperCase();
    const mode = modeRaw === "COMMIT" ? "COMMIT" : "VALIDATE";
    const confirmReplace =
      String(formData.get("confirmReplace") || "false")
        .trim()
        .toLowerCase() === "true";

    const fileEntry = formData.get("file");
    if (!fileEntry || typeof fileEntry === "string") {
      return NextResponse.json(
        { error: "Please select an Excel (.xlsx) workbook first." },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const fileName = (fileEntry.name || "profile-details.xlsx").trim();
    if (!fileName.toLowerCase().endsWith(".xlsx")) {
      return NextResponse.json(
        {
          error:
            "Unsupported file format. Please upload a valid Excel (.xlsx) workbook.",
        },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    if (fileEntry.size <= 0) {
      return NextResponse.json(
        { error: "The selected Excel file is empty." },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    if (fileEntry.size > MAX_EXCEL_BYTES) {
      return NextResponse.json(
        { error: "Excel workbook exceeds the 10 MB maximum file size." },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const arrayBuffer = await fileEntry.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const [masterEmployees, currentStatus] = await Promise.all([
      db
        .select({
          id: employees.id,
          spNumber: employees.spNumber,
          fullName: employees.fullName,
        })
        .from(employees),
      getProfileDetailsAdminStatus(),
    ]);

    const report = parseAndValidateProfileDetailsWorkbook({
      buffer,
      fileName,
      masterEmployees,
    });

    const validationPayload = {
      valid: report.valid,
      fileName: report.fileName,
      sheetName: report.sheetName,
      summary: {
        totalRecords: report.totalRecords,
        validRecords: report.validRecords,
        invalidRecords: report.invalidRecords,
        emptyRowsSkipped: report.emptyRowsSkipped,
        duplicateSpCount: report.duplicateSpNumbers.length,
        unknownSpCount: report.unknownSpNumbers.length,
      },
      headerErrors: report.headerErrors,
      duplicateSpNumbers: report.duplicateSpNumbers.slice(0, 200),
      unknownSpNumbers: report.unknownSpNumbers.slice(0, 200),
      rowErrors: report.rowErrors.slice(0, 300),
      totalRowErrors: report.rowErrors.length,
      previewRows: report.matchedRows.slice(0, 300).map((r) => ({
        rowNumber: r.rowNumber,
        spNumber: r.spNumber,
        masterFullName: r.masterFullName,
        excelEmployeeName: r.excelEmployeeName,
        dobDisplay: r.dobDisplay,
        dojDisplay: r.dojDisplay,
        jntvtiResult: r.jntvtiResult,
      })),
      existingCount: currentStatus.existingCount,
      activeUpload: currentStatus.activeUpload,
      requiresReplaceConfirmation:
        report.valid && currentStatus.existingCount > 0,
    };

    if (mode === "VALIDATE") {
      return NextResponse.json(
        {
          mode: "VALIDATE",
          ...validationPayload,
        },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    }

    // COMMIT mode: strictly block submission if validation fails
    if (!report.valid) {
      return NextResponse.json(
        {
          error:
            "Excel validation failed. Fix all reported errors before uploading.",
          mode: "COMMIT",
          ...validationPayload,
        },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    // Subsequent upload requires explicit Admin replacement confirmation
    if (currentStatus.existingCount > 0 && !confirmReplace) {
      return NextResponse.json(
        {
          error: `An existing dataset of ${currentStatus.existingCount} employee profile detail record(s) will be replaced. Explicit confirmation is required before replacing.`,
          mode: "COMMIT",
          ...validationPayload,
          requiresReplaceConfirmation: true,
          existingCount: currentStatus.existingCount,
        },
        { status: 409, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const nowIst = getNowIST();
    const committed = await replaceEmployeeProfileDetailsAtomic({
      fileName,
      sheetName: report.sheetName,
      uploadedBy: auth.session.identifier,
      uploadedAtIst: nowIst.isoIst,
      matchedRows: report.matchedRows,
    });

    return NextResponse.json(
      {
        ok: true,
        mode: "COMMIT",
        isReplacement: committed.isReplacement,
        previousCount: committed.previousCount,
        savedCount: committed.savedCount,
        uploadId: committed.uploadId,
        uploadedAtIst: committed.uploadedAtIst,
        message: committed.message,
        activeUpload: committed.activeUpload,
        existingCount: committed.savedCount,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    console.error("POST /api/admin/profile-details error:", err);
    return NextResponse.json(
      {
        error:
          "Failed to process Employee Profile Details Excel workbook. Any previous dataset remains unchanged.",
      },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}
