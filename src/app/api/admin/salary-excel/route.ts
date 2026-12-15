import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  auditLogs,
  employees,
  monthlySalaryRecords,
  salaryUploadBatches,
} from "@/db/schema";
import { ensureAdminBootstrapped } from "@/lib/bootstrap";
import { getNowIST, SESSION_COOKIE, verifySessionToken } from "@/lib/duty-utils";
import { parseAndValidateSalaryWorkbook } from "@/lib/salary-calc";
import { and, desc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export async function POST(req: NextRequest) {
  try {
    const token = req.cookies.get(SESSION_COOKIE)?.value;
    const session = verifySessionToken(token);
    if (session?.role !== "ADMIN") {
      return NextResponse.json(
        { error: "Unauthorized: Administrator session required." },
        { status: 401 }
      );
    }

    await ensureAdminBootstrapped();

    const form = await req.formData();
    const mode = String(form.get("mode") || "validate").toLowerCase();
    const salaryYear = parseInt(String(form.get("salaryYear") || ""), 10);
    const salaryMonth = parseInt(String(form.get("salaryMonth") || ""), 10);
    const allowReplaceExistingMonth =
      String(form.get("allowReplaceExistingMonth") || "") === "true";
    const file = form.get("file");

    let spOverrides: Record<string, string> = {};
    const rawOverrides = form.get("spOverrides");
    if (typeof rawOverrides === "string" && rawOverrides.trim()) {
      try {
        const parsed = JSON.parse(rawOverrides);
        if (parsed && typeof parsed === "object") {
          spOverrides = parsed as Record<string, string>;
        }
      } catch {
        return NextResponse.json(
          { error: "Invalid SP override mapping." },
          { status: 400 }
        );
      }
    }

    if (
      !Number.isInteger(salaryYear) ||
      salaryYear < 2020 ||
      salaryYear > 2100 ||
      !Number.isInteger(salaryMonth) ||
      salaryMonth < 1 ||
      salaryMonth > 12
    ) {
      return NextResponse.json(
        { error: "Please select a valid Salary Month (1-12) and Year." },
        { status: 400 }
      );
    }

    if (!file || typeof file === "string") {
      return NextResponse.json(
        { error: "Please select an .xlsx salary workbook to validate." },
        { status: 400 }
      );
    }
    if (!/\.xlsx$/i.test(file.name)) {
      return NextResponse.json(
        { error: "Only .xlsx Excel workbooks are supported." },
        { status: 400 }
      );
    }
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: "Workbook exceeds maximum 10 MB limit." },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      return NextResponse.json(
        { error: "Invalid .xlsx file header." },
        { status: 400 }
      );
    }

    const validation = parseAndValidateSalaryWorkbook({
      buffer,
      fileName: file.name,
      salaryYear,
      salaryMonth,
      spOverrides,
    });

    // Check if an active upload batch already exists for this exact month/year (latest first)
    const existingBatches = await db
      .select({
        id: salaryUploadBatches.id,
        fileName: salaryUploadBatches.fileName,
        totalRecords: salaryUploadBatches.totalRecords,
        uploadedAtIst: salaryUploadBatches.uploadedAtIst,
        uploadedBy: salaryUploadBatches.uploadedBy,
      })
      .from(salaryUploadBatches)
      .where(
        and(
          eq(salaryUploadBatches.salaryYear, salaryYear),
          eq(salaryUploadBatches.salaryMonth, salaryMonth),
          eq(salaryUploadBatches.status, "IMPORTED")
        )
      )
      .orderBy(desc(salaryUploadBatches.id));

    const monthName = MONTH_NAMES[salaryMonth - 1] || `Month ${salaryMonth}`;

    if (mode === "validate") {
      return NextResponse.json(
        {
          mode: "validate",
          monthName,
          salaryYear,
          salaryMonth,
          validation,
          existingMonthBatch: existingBatches[0] || null,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (mode !== "commit") {
      return NextResponse.json(
        { error: 'Invalid mode. Expected "validate" or "commit".' },
        { status: 400 }
      );
    }

    // HARD BLOCK: Never allow commit when duplicate SPs or any blocking errors exist
    if (!validation.canConfirmImport) {
      return NextResponse.json(
        {
          error: `Import blocked: resolve ${validation.duplicateSpCount} duplicate SP conflict(s) and ${validation.blockingErrorCount} blocking error(s) before confirming import.`,
          validation,
        },
        { status: 400 }
      );
    }

    // Immutability protection: require explicit Admin confirmation to supersede an existing month's batch
    if (existingBatches.length > 0 && !allowReplaceExistingMonth) {
      return NextResponse.json(
        {
          error: `Salary records for ${monthName} ${salaryYear} have already been imported (${existingBatches[0].fileName}, ${existingBatches[0].totalRecords} records). Confirm replacement to supersede ${monthName}.`,
          requiresReplaceConfirmation: true,
          existingMonthBatch: existingBatches[0],
        },
        { status: 409 }
      );
    }

    const nowIst = getNowIST();
    const khan1Count =
      validation.sheetSummaries.find(
        (s) => s.sheetName.trim().toUpperCase() === "KHAN1"
      )?.employeeCount || 0;
    const khan2Count =
      validation.sheetSummaries.find(
        (s) => s.sheetName.trim().toUpperCase() === "KHAN2"
      )?.employeeCount || 0;

    const totalGross = validation.rows.reduce(
      (acc, r) => acc + r.grossPayment,
      0
    );
    const totalDeduction = validation.rows.reduce(
      (acc, r) => acc + r.totalDeduction,
      0
    );
    const totalNet = validation.rows.reduce((acc, r) => acc + r.netPayable, 0);
    const storedFileName = validation.fileName.slice(0, 200);

    const commitOutcome = await db.transaction(async (tx) => {
      // Re-read active batch inside transaction to prevent race conditions and guarantee atomic month-only replacement
      const activeTxBatches = await tx
        .select({
          id: salaryUploadBatches.id,
          fileName: salaryUploadBatches.fileName,
          totalRecords: salaryUploadBatches.totalRecords,
          uploadedAtIst: salaryUploadBatches.uploadedAtIst,
          uploadedBy: salaryUploadBatches.uploadedBy,
        })
        .from(salaryUploadBatches)
        .where(
          and(
            eq(salaryUploadBatches.salaryYear, salaryYear),
            eq(salaryUploadBatches.salaryMonth, salaryMonth),
            eq(salaryUploadBatches.status, "IMPORTED")
          )
        )
        .orderBy(desc(salaryUploadBatches.id));

      const previousBatch = activeTxBatches[0] || null;
      if (previousBatch && !allowReplaceExistingMonth) {
        return {
          conflict: true as const,
          existingMonthBatch: previousBatch,
        };
      }

      // Load existing employees to link employee_id and safely enrich missing UAN/ESIC
      const allEmps = await tx
        .select({
          id: employees.id,
          spNumber: employees.spNumber,
          uanNumber: employees.uanNumber,
          esicNumber: employees.esicNumber,
        })
        .from(employees);
      const empBySp = new Map(allEmps.map((e) => [e.spNumber, e]));

      if (previousBatch) {
        // Strictly scope replacement to the selected (salaryYear, salaryMonth) ONLY
        await tx
          .update(salaryUploadBatches)
          .set({ status: "SUPERSEDED" })
          .where(
            and(
              eq(salaryUploadBatches.salaryYear, salaryYear),
              eq(salaryUploadBatches.salaryMonth, salaryMonth),
              eq(salaryUploadBatches.status, "IMPORTED")
            )
          );

        await tx
          .delete(monthlySalaryRecords)
          .where(
            and(
              eq(monthlySalaryRecords.salaryYear, salaryYear),
              eq(monthlySalaryRecords.salaryMonth, salaryMonth)
            )
          );
      }

      const [batch] = await tx
        .insert(salaryUploadBatches)
        .values({
          salaryYear,
          salaryMonth,
          fileName: storedFileName,
          worksheetsJson: JSON.stringify(validation.worksheetNames),
          khan1Count,
          khan2Count,
          totalRecords: validation.rows.length,
          totalGross: totalGross.toFixed(2),
          totalDeduction: totalDeduction.toFixed(2),
          totalNet: totalNet.toFixed(2),
          status: "IMPORTED",
          uploadedBy: session.identifier,
          uploadedAtIst: nowIst.isoIst,
          notes:
            Object.keys(spOverrides).length > 0
              ? `Admin resolved SP conflicts: ${JSON.stringify(spOverrides)}`
              : previousBatch
                ? `Replaced previous batch #${previousBatch.id} (${previousBatch.fileName})`
                : null,
        })
        .returning();

      // Insert all rows verbatim in chunks
      const valuesToInsert = validation.rows.map((r) => {
        const linked = empBySp.get(r.spNumber);
        return {
          batchId: batch.id,
          spNumber: r.spNumber,
          employeeId: linked?.id ?? null,
          salaryYear,
          salaryMonth,
          sheetName: r.sheetName,
          excelRowNumber: r.excelRowNumber,
          serialNo: r.serialNo,
          employeeName: r.employeeName,
          allowanceFlag: r.allowanceFlag,
          uanNumber: r.uanNumber || null,
          esicNumber: r.esicNumber || null,
          skillMatrix: r.skillMatrix || "UNVERIFIED",
          dutyAttend: r.dutyAttend.toFixed(2),
          otHours: r.otHours.toFixed(2),
          dailyRate: r.dailyRate.toFixed(2),
          otRate: r.otRate.toFixed(2),
          basicPayment: r.basicPayment.toFixed(2),
          otPayment: r.otPayment.toFixed(2),
          attendBonus: r.attendBonus.toFixed(2),
          foodAllow: r.foodAllow.toFixed(2),
          otherAllow: r.otherAllow.toFixed(2),
          leaveAmount: r.leaveAmount.toFixed(2),
          holidayAmount: r.holidayAmount.toFixed(2),
          extraAmount: r.extraAmount.toFixed(2),
          grossPayment: r.grossPayment.toFixed(2),
          pfAmount: r.pfAmount.toFixed(2),
          esicAmount: r.esicAmount.toFixed(2),
          ptaxAmount: r.ptaxAmount.toFixed(2),
          advanceAmount: r.advanceAmount.toFixed(2),
          totalDeduction: r.totalDeduction.toFixed(2),
          netPayable: r.netPayable.toFixed(2),
          attendBonusHeader: r.attendBonusHeader || null,
          foodAllowHeader: r.foodAllowHeader || null,
          otherAllowHeader: r.otherAllowHeader || null,
          isLocked: true,
        };
      });

      const CHUNK = 100;
      for (let i = 0; i < valuesToInsert.length; i += CHUNK) {
        await tx
          .insert(monthlySalaryRecords)
          .values(valuesToInsert.slice(i, i + CHUNK));
      }

      // Safely fill missing UAN / ESIC on matching master employees without overwriting existing values
      for (const r of validation.rows) {
        const linked = empBySp.get(r.spNumber);
        if (!linked) continue;
        const needUan = !linked.uanNumber && r.uanNumber;
        const needEsic = !linked.esicNumber && r.esicNumber;
        if (needUan || needEsic) {
          await tx
            .update(employees)
            .set({
              ...(needUan ? { uanNumber: r.uanNumber } : {}),
              ...(needEsic ? { esicNumber: r.esicNumber } : {}),
              updatedAt: new Date(),
            })
            .where(eq(employees.id, linked.id));
        }
      }

      const isReplacement = Boolean(previousBatch);
      await tx.insert(auditLogs).values({
        actorRole: "ADMIN",
        actorIdentifier: session.identifier,
        actionType: isReplacement
          ? "SALARY_EXCEL_REPLACED"
          : "SALARY_EXCEL_IMPORTED",
        targetEntity: "salary_upload_batches",
        targetIdentifier: String(batch.id),
        beforeSnapshot: previousBatch ? JSON.stringify(previousBatch) : null,
        afterSnapshot: JSON.stringify({
          salaryYear,
          salaryMonth,
          monthName,
          fileName: storedFileName,
          previousFileName: previousBatch?.fileName || null,
          khan1Count,
          khan2Count,
          totalRecords: validation.rows.length,
          totalGross,
          totalNet,
          spOverrides,
        }),
        timestampIst: nowIst.isoIst,
      });

      return {
        conflict: false as const,
        batchId: batch.id,
        isReplacement,
        previousBatch,
      };
    });

    if (commitOutcome.conflict) {
      return NextResponse.json(
        {
          error: `Salary records for ${monthName} ${salaryYear} have already been imported (${commitOutcome.existingMonthBatch.fileName}, ${commitOutcome.existingMonthBatch.totalRecords} records). Confirm replacement to supersede ${monthName}.`,
          requiresReplaceConfirmation: true,
          existingMonthBatch: commitOutcome.existingMonthBatch,
        },
        { status: 409 }
      );
    }

    const message = commitOutcome.isReplacement
      ? `${monthName} salary data replaced successfully.`
      : `${monthName} salary data uploaded successfully.`;

    return NextResponse.json(
      {
        success: true,
        batchId: commitOutcome.batchId,
        isReplacement: commitOutcome.isReplacement,
        salaryYear,
        salaryMonth,
        monthName,
        monthDisplay: validation.monthDisplay,
        fileName: storedFileName,
        previousFileName: commitOutcome.previousBatch?.fileName || null,
        previousRecordCount: commitOutcome.previousBatch?.totalRecords || 0,
        recordCount: validation.rows.length,
        khan1Count,
        khan2Count,
        uploadedAtIst: nowIst.isoIst,
        uploadedBy: session.identifier,
        message,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Admin Salary Excel] Error:", error);
    return NextResponse.json(
      { error: "Failed to process salary Excel workbook." },
      { status: 500 }
    );
  }
}
