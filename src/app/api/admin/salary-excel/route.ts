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
import { and, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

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

    // Check if an upload batch already exists for this month/year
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
      );

    if (mode === "validate") {
      return NextResponse.json({
        mode: "validate",
        validation,
        existingMonthBatch: existingBatches[0] || null,
      });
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
          error: `Salary records for ${validation.monthDisplay} have already been imported (${existingBatches[0].fileName}, ${existingBatches[0].totalRecords} records). Enable audited replacement to supersede that month.`,
          existingMonthBatch: existingBatches[0],
        },
        { status: 409 }
      );
    }

    const nowIst = getNowIST();
    const khan1Summary = validation.sheetSummaries.find(
      (s) => s.sheetName.trim().toUpperCase() === "KHAN1"
    );
    const khan2Summary = validation.sheetSummaries.find(
      (s) => s.sheetName.trim().toUpperCase() === "KHAN2"
    );

    const totalGross = validation.rows.reduce(
      (acc, r) => acc + r.grossPayment,
      0
    );
    const totalDeduction = validation.rows.reduce(
      (acc, r) => acc + r.totalDeduction,
      0
    );
    const totalNet = validation.rows.reduce((acc, r) => acc + r.netPayable, 0);

    const batchId = await db.transaction(async (tx) => {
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

      if (existingBatches.length > 0) {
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
          fileName: validation.fileName.slice(0, 200),
          worksheetsJson: JSON.stringify(validation.worksheetNames),
          khan1Count: khan1Summary?.employeeCount || 0,
          khan2Count: khan2Summary?.employeeCount || 0,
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
          skillMatrix: r.skillMatrix || "SEMISKILLED",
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

      await tx.insert(auditLogs).values({
        actorRole: "ADMIN",
        actorIdentifier: session.identifier,
        actionType: "SALARY_EXCEL_IMPORTED",
        targetEntity: "salary_upload_batches",
        targetIdentifier: String(batch.id),
        beforeSnapshot:
          existingBatches.length > 0
            ? JSON.stringify(existingBatches[0])
            : null,
        afterSnapshot: JSON.stringify({
          salaryYear,
          salaryMonth,
          fileName: validation.fileName,
          khan1Count: khan1Summary?.employeeCount || 0,
          khan2Count: khan2Summary?.employeeCount || 0,
          totalRecords: validation.rows.length,
          totalGross,
          totalNet,
          spOverrides,
        }),
        timestampIst: nowIst.isoIst,
      });

      return batch.id;
    });

    return NextResponse.json({
      success: true,
      batchId,
      message: `Imported ${validation.rows.length} salary records for ${validation.monthDisplay} (KHAN1: ${khan1Summary?.employeeCount || 0}, KHAN2: ${khan2Summary?.employeeCount || 0}).`,
    });
  } catch (error) {
    console.error("[Admin Salary Excel] Error:", error);
    return NextResponse.json(
      { error: "Failed to process salary Excel workbook." },
      { status: 500 }
    );
  }
}
