import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  auditLogs,
  employees,
  monthlySalaryAdjustments,
  salaryConfigs,
  salaryUploadBatches,
} from "@/db/schema";
import { ensureAdminBootstrapped } from "@/lib/bootstrap";
import {
  getNowIST,
  isValidCalendarDate,
  SESSION_COOKIE,
  verifySessionToken,
} from "@/lib/duty-utils";
import { getActiveSalaryConfig } from "@/lib/salary-db";
import { and, desc, eq } from "drizzle-orm";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

function verifyAdminRequest(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = verifySessionToken(token);
  return session?.role === "ADMIN" ? session : null;
}

function parsePositiveNum(value: unknown, fallback = 0): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

export async function GET(req: NextRequest) {
  try {
    const admin = verifyAdminRequest(req);
    if (!admin) {
      return NextResponse.json(
        { error: "Unauthorized: Administrator session required." },
        { status: 401 }
      );
    }

    await ensureAdminBootstrapped();
    const { searchParams } = new URL(req.url);
    const nowIst = getNowIST();
    const adjYear = parseInt(
      searchParams.get("year") || String(nowIst.year),
      10
    );
    const adjMonth = parseInt(
      searchParams.get("month") || String(nowIst.month),
      10
    );

    const [activeConfig, configHistory, uploadBatches, monthAdjustments] =
      await Promise.all([
        getActiveSalaryConfig(),
        db
          .select()
          .from(salaryConfigs)
          .orderBy(desc(salaryConfigs.effectiveFrom), desc(salaryConfigs.id))
          .limit(30),
        db
          .select()
          .from(salaryUploadBatches)
          .orderBy(
            desc(salaryUploadBatches.salaryYear),
            desc(salaryUploadBatches.salaryMonth),
            desc(salaryUploadBatches.id)
          )
          .limit(40),
        db
          .select()
          .from(monthlySalaryAdjustments)
          .where(
            and(
              eq(monthlySalaryAdjustments.salaryYear, adjYear),
              eq(monthlySalaryAdjustments.salaryMonth, adjMonth)
            )
          )
          .orderBy(monthlySalaryAdjustments.spNumber),
      ]);

    return NextResponse.json(
      {
        activeConfig,
        configHistory: configHistory.map((c) => ({
          id: c.id,
          effectiveFrom: c.effectiveFrom,
          isActive: c.isActive,
          skilledDutyRate: Number(c.skilledDutyRate),
          semiskilledDutyRate: Number(c.semiskilledDutyRate),
          unskilledDutyRate: Number(c.unskilledDutyRate),
          skilledAttendBonus: Number(c.skilledAttendBonus),
          semiskilledAttendBonus: Number(c.semiskilledAttendBonus),
          unskilledAttendBonus: Number(c.unskilledAttendBonus),
          skilledFoodAllow: Number(c.skilledFoodAllow),
          semiskilledFoodAllow: Number(c.semiskilledFoodAllow),
          unskilledFoodAllow: Number(c.unskilledFoodAllow),
          skilledOtherAllow: Number(c.skilledOtherAllow),
          semiskilledOtherAllow: Number(c.semiskilledOtherAllow),
          unskilledOtherAllow: Number(c.unskilledOtherAllow),
          pfPercent: Number(c.pfPercent),
          esicPercent: Number(c.esicPercent),
          defaultOtHours: Number(c.defaultOtHours),
          ptaxFormula: c.ptaxFormula,
          notes: c.notes,
          updatedBy: c.updatedBy,
          updatedAtIst: c.updatedAtIst,
        })),
        uploadBatches: uploadBatches.map((b) => ({
          id: b.id,
          salaryYear: b.salaryYear,
          salaryMonth: b.salaryMonth,
          fileName: b.fileName,
          worksheets: (() => {
            try {
              return JSON.parse(b.worksheetsJson);
            } catch {
              return [];
            }
          })(),
          khan1Count: b.khan1Count,
          khan2Count: b.khan2Count,
          totalRecords: b.totalRecords,
          totalGross: Number(b.totalGross),
          totalDeduction: Number(b.totalDeduction),
          totalNet: Number(b.totalNet),
          status: b.status,
          uploadedBy: b.uploadedBy,
          uploadedAtIst: b.uploadedAtIst,
          notes: b.notes,
        })),
        adjustmentsPeriod: { year: adjYear, month: adjMonth },
        monthAdjustments: monthAdjustments.map((a) => ({
          id: a.id,
          spNumber: a.spNumber,
          salaryYear: a.salaryYear,
          salaryMonth: a.salaryMonth,
          otHours: Number(a.otHours),
          advanceAmount: Number(a.advanceAmount),
          leaveAmount: Number(a.leaveAmount),
          holidayAmount: Number(a.holidayAmount),
          extraAmount: Number(a.extraAmount),
          notes: a.notes,
          updatedBy: a.updatedBy,
          updatedAtIst: a.updatedAtIst,
        })),
        currentIst: { year: nowIst.year, month: nowIst.month, dateStr: nowIst.dateStr },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Admin Salary GET] Error:", error);
    return NextResponse.json(
      { error: "Failed to load Salary Modification configuration." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = verifyAdminRequest(req);
    if (!admin) {
      return NextResponse.json(
        { error: "Unauthorized: Administrator session required." },
        { status: 401 }
      );
    }

    await ensureAdminBootstrapped();
    const body = await req.json();
    const action = String(body.action || "");
    const nowIst = getNowIST();

    // 1. SAVE SALARY RATES & ALLOWANCES (versioned with effective date, never overwrites history)
    if (action === "SAVE_SALARY_CONFIG") {
      const effectiveFrom = String(body.effectiveFrom || nowIst.dateStr).trim();
      if (!isValidCalendarDate(effectiveFrom)) {
        return NextResponse.json(
          { error: "Valid Effective Date (YYYY-MM-DD) is required." },
          { status: 400 }
        );
      }

      const skilledDutyRate = parsePositiveNum(body.skilledDutyRate, -1);
      const semiskilledDutyRate = parsePositiveNum(body.semiskilledDutyRate, -1);
      const unskilledDutyRate = parsePositiveNum(body.unskilledDutyRate, -1);
      const skilledAttendBonus = parsePositiveNum(body.skilledAttendBonus, -1);
      const semiskilledAttendBonus = parsePositiveNum(
        body.semiskilledAttendBonus,
        -1
      );
      const unskilledAttendBonus = parsePositiveNum(
        body.unskilledAttendBonus,
        -1
      );
      const skilledFoodAllow = parsePositiveNum(body.skilledFoodAllow, -1);
      const semiskilledFoodAllow = parsePositiveNum(
        body.semiskilledFoodAllow,
        -1
      );
      const unskilledFoodAllow = parsePositiveNum(body.unskilledFoodAllow, -1);
      const skilledOtherAllow = parsePositiveNum(body.skilledOtherAllow, -1);
      const semiskilledOtherAllow = parsePositiveNum(
        body.semiskilledOtherAllow,
        -1
      );
      const unskilledOtherAllow = parsePositiveNum(body.unskilledOtherAllow, -1);
      const pfPercent = parsePositiveNum(body.pfPercent, -1);
      const esicPercent = parsePositiveNum(body.esicPercent, -1);
      const defaultOtHours = parsePositiveNum(body.defaultOtHours, 0);

      if (
        [
          skilledDutyRate,
          semiskilledDutyRate,
          unskilledDutyRate,
          skilledAttendBonus,
          semiskilledAttendBonus,
          unskilledAttendBonus,
          skilledFoodAllow,
          semiskilledFoodAllow,
          unskilledFoodAllow,
          skilledOtherAllow,
          semiskilledOtherAllow,
          unskilledOtherAllow,
          pfPercent,
          esicPercent,
        ].some((v) => v < 0)
      ) {
        return NextResponse.json(
          { error: "All salary rates and percentages must be valid non-negative numbers." },
          { status: 400 }
        );
      }

      if (pfPercent > 100 || esicPercent > 100) {
        return NextResponse.json(
          { error: "PF and ESIC percentages cannot exceed 100%." },
          { status: 400 }
        );
      }

      const notes = String(body.notes || "").trim() || null;

      const [saved] = await db.transaction(async (tx) => {
        await tx
          .update(salaryConfigs)
          .set({ isActive: false })
          .where(eq(salaryConfigs.isActive, true));

        const inserted = await tx
          .insert(salaryConfigs)
          .values({
            effectiveFrom,
            isActive: true,
            skilledDutyRate: skilledDutyRate.toFixed(2),
            semiskilledDutyRate: semiskilledDutyRate.toFixed(2),
            unskilledDutyRate: unskilledDutyRate.toFixed(2),
            skilledAttendBonus: skilledAttendBonus.toFixed(2),
            semiskilledAttendBonus: semiskilledAttendBonus.toFixed(2),
            unskilledAttendBonus: unskilledAttendBonus.toFixed(2),
            skilledFoodAllow: skilledFoodAllow.toFixed(2),
            semiskilledFoodAllow: semiskilledFoodAllow.toFixed(2),
            unskilledFoodAllow: unskilledFoodAllow.toFixed(2),
            skilledOtherAllow: skilledOtherAllow.toFixed(2),
            semiskilledOtherAllow: semiskilledOtherAllow.toFixed(2),
            unskilledOtherAllow: unskilledOtherAllow.toFixed(2),
            pfPercent: pfPercent.toFixed(3),
            esicPercent: esicPercent.toFixed(3),
            defaultOtHours: defaultOtHours.toFixed(2),
            notes,
            updatedBy: admin.identifier,
            updatedAtIst: nowIst.isoIst,
          })
          .returning();

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: admin.identifier,
          actionType: "SALARY_CONFIG_SAVED",
          targetEntity: "salary_configs",
          targetIdentifier: String(inserted[0].id),
          afterSnapshot: JSON.stringify({
            effectiveFrom,
            skilledDutyRate,
            semiskilledDutyRate,
            unskilledDutyRate,
            skilledAttendBonus,
            semiskilledAttendBonus,
            unskilledAttendBonus,
            skilledFoodAllow,
            semiskilledFoodAllow,
            unskilledFoodAllow,
            skilledOtherAllow,
            semiskilledOtherAllow,
            unskilledOtherAllow,
            pfPercent,
            esicPercent,
          }),
          timestampIst: nowIst.isoIst,
        });

        return inserted;
      });

      return NextResponse.json({
        success: true,
        configId: saved.id,
        message: `Saved Salary Rates & Allowances (effective from ${effectiveFrom}). Historical configurations preserved.`,
      });
    }

    // 2. UPSERT EMPLOYEE-WISE MONTHLY OT & ADJUSTMENTS (Current or Target Month)
    if (action === "SAVE_EMPLOYEE_ADJUSTMENT") {
      const spNumber = String(body.spNumber || "").trim().toUpperCase();
      const salaryYear = Number(body.salaryYear);
      const salaryMonth = Number(body.salaryMonth);
      const otHours = parsePositiveNum(body.otHours, -1);
      const advanceAmount = parsePositiveNum(body.advanceAmount, 0);
      const leaveAmount = parsePositiveNum(body.leaveAmount, 0);
      const holidayAmount = parsePositiveNum(body.holidayAmount, 0);
      const extraAmount = parsePositiveNum(body.extraAmount, 0);
      const notes = String(body.notes || "").trim() || null;

      if (
        !spNumber ||
        !Number.isInteger(salaryYear) ||
        !Number.isInteger(salaryMonth) ||
        salaryMonth < 1 ||
        salaryMonth > 12 ||
        otHours < 0
      ) {
        return NextResponse.json(
          { error: "Valid SP Number, Year, Month, and non-negative OT hours are required." },
          { status: 400 }
        );
      }

      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.spNumber, spNumber));

      if (!emp) {
        return NextResponse.json(
          { error: `Employee ${spNumber} not found in Employee Master.` },
          { status: 404 }
        );
      }

      await db.transaction(async (tx) => {
        await tx
          .insert(monthlySalaryAdjustments)
          .values({
            spNumber: emp.spNumber,
            employeeId: emp.id,
            salaryYear,
            salaryMonth,
            otHours: otHours.toFixed(2),
            advanceAmount: advanceAmount.toFixed(2),
            leaveAmount: leaveAmount.toFixed(2),
            holidayAmount: holidayAmount.toFixed(2),
            extraAmount: extraAmount.toFixed(2),
            notes,
            updatedBy: admin.identifier,
            updatedAtIst: nowIst.isoIst,
          })
          .onConflictDoUpdate({
            target: [
              monthlySalaryAdjustments.spNumber,
              monthlySalaryAdjustments.salaryYear,
              monthlySalaryAdjustments.salaryMonth,
            ],
            set: {
              otHours: otHours.toFixed(2),
              advanceAmount: advanceAmount.toFixed(2),
              leaveAmount: leaveAmount.toFixed(2),
              holidayAmount: holidayAmount.toFixed(2),
              extraAmount: extraAmount.toFixed(2),
              notes,
              updatedBy: admin.identifier,
              updatedAtIst: nowIst.isoIst,
              updatedAt: new Date(),
            },
          });

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: admin.identifier,
          actionType: "EMPLOYEE_SALARY_ADJUSTMENT_SAVED",
          targetEntity: "monthly_salary_adjustments",
          targetIdentifier: `${emp.spNumber}:${salaryYear}-${String(salaryMonth).padStart(2, "0")}`,
          afterSnapshot: JSON.stringify({
            spNumber: emp.spNumber,
            employeeName: emp.fullName,
            salaryYear,
            salaryMonth,
            otHours,
            advanceAmount,
            leaveAmount,
            holidayAmount,
            extraAmount,
          }),
          timestampIst: nowIst.isoIst,
        });
      });

      return NextResponse.json({
        success: true,
        message: `Saved OT (${otHours} hrs) & adjustments for ${emp.fullName} (${emp.spNumber}) — ${salaryMonth}/${salaryYear}.`,
      });
    }

    return NextResponse.json(
      { error: "Unsupported salary admin action." },
      { status: 400 }
    );
  } catch (error) {
    console.error("[Admin Salary POST] Error:", error);
    return NextResponse.json(
      { error: "Salary configuration operation failed." },
      { status: 500 }
    );
  }
}
