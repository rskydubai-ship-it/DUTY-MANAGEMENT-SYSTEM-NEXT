import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { approvedAttendance, employees } from "@/db/schema";
import {
  detectContinuousDuty,
  getNowIST,
  SESSION_COOKIE,
  verifySessionToken,
} from "@/lib/duty-utils";
import { and, desc, eq } from "drizzle-orm";

export const preferredRegion = "sin1";

export async function GET(req: NextRequest) {
  try {
    const token = req.cookies.get(SESSION_COOKIE)?.value;
    const session = verifySessionToken(token);
    if (session?.role !== "ADMIN") {
      return NextResponse.json(
        { error: "Unauthorized: Administrator session required." },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const nowIst = getNowIST();
    const year = parseInt(searchParams.get("year") || String(nowIst.year), 10);
    const monthParam = searchParams.get("month") || "ALL";
    const spFilter = (searchParams.get("spNumber") || "").trim().toUpperCase();
    const designationFilter = (searchParams.get("designation") || "").trim();

    const attendanceFilters = [eq(approvedAttendance.year, year)];
    if (monthParam !== "ALL") {
      const mNum = parseInt(monthParam, 10);
      if (Number.isInteger(mNum) && mNum >= 1 && mNum <= 12) {
        attendanceFilters.push(eq(approvedAttendance.month, mNum));
      }
    }
    if (spFilter) {
      attendanceFilters.push(eq(approvedAttendance.spNumber, spFilter));
    }

    const [allEmployees, yearRecords] = await Promise.all([
      db
        .select({
          spNumber: employees.spNumber,
          fullName: employees.fullName,
          designation: employees.designation,
          department: employees.department,
          isMasterActive: employees.isMasterActive,
        })
        .from(employees)
        .orderBy(employees.spNumber),
      db
        .select()
        .from(approvedAttendance)
        .where(and(...attendanceFilters))
        .orderBy(desc(approvedAttendance.dutyDate)),
    ]);

    const empMeta = new Map(
      allEmployees.map((e) => [
        e.spNumber,
        {
          fullName: e.fullName,
          designation: e.designation,
          department: e.department,
          isMasterActive: e.isMasterActive,
        },
      ])
    );

    const filtered = yearRecords.filter((rec) => {
      if (monthParam !== "ALL" && rec.month !== parseInt(monthParam, 10)) {
        return false;
      }
      if (spFilter && rec.spNumber !== spFilter) {
        return false;
      }
      if (designationFilter) {
        const meta = empMeta.get(rec.spNumber);
        if (!meta || meta.designation !== designationFilter) return false;
      }
      return true;
    });

    // 1. Shift-wise totals
    const shiftTotals = { A: 0, B: 0, C: 0, G: 0, OFF: 0, LEAVE: 0, totalDuty: 0 };

    // 2. Employee-wise comparison
    const byEmployee = new Map<
      string,
      {
        spNumber: string;
        employeeName: string;
        designation: string;
        department: string;
        totalDuty: number;
        shiftA: number;
        shiftB: number;
        shiftC: number;
        shiftG: number;
        offDays: number;
        leaves: number;
      }
    >();

    // 3. Designation-wise comparison (for horizontal comparison bar chart)
    const byDesignation = new Map<
      string,
      {
        designation: string;
        employeeCount: Set<string>;
        totalDuty: number;
        shiftA: number;
        shiftB: number;
        shiftC: number;
        shiftG: number;
        offDays: number;
        leaves: number;
      }
    >();

    for (const r of filtered) {
      const meta = empMeta.get(r.spNumber);
      const desig = meta?.designation || "Unassigned";
      const dept = meta?.department || "Operations";
      const code = r.shiftCode.toUpperCase();

      if (!byEmployee.has(r.spNumber)) {
        byEmployee.set(r.spNumber, {
          spNumber: r.spNumber,
          employeeName: r.employeeName,
          designation: desig,
          department: dept,
          totalDuty: 0,
          shiftA: 0,
          shiftB: 0,
          shiftC: 0,
          shiftG: 0,
          offDays: 0,
          leaves: 0,
        });
      }
      const eRow = byEmployee.get(r.spNumber)!;

      if (!byDesignation.has(desig)) {
        byDesignation.set(desig, {
          designation: desig,
          employeeCount: new Set<string>(),
          totalDuty: 0,
          shiftA: 0,
          shiftB: 0,
          shiftC: 0,
          shiftG: 0,
          offDays: 0,
          leaves: 0,
        });
      }
      const dRow = byDesignation.get(desig)!;
      dRow.employeeCount.add(r.spNumber);

      if (code === "A" && r.attendanceStatus === "Present") {
        shiftTotals.A++;
        shiftTotals.totalDuty++;
        eRow.shiftA++;
        eRow.totalDuty++;
        dRow.shiftA++;
        dRow.totalDuty++;
      } else if (code === "B" && r.attendanceStatus === "Present") {
        shiftTotals.B++;
        shiftTotals.totalDuty++;
        eRow.shiftB++;
        eRow.totalDuty++;
        dRow.shiftB++;
        dRow.totalDuty++;
      } else if (code === "C" && r.attendanceStatus === "Present") {
        shiftTotals.C++;
        shiftTotals.totalDuty++;
        eRow.shiftC++;
        eRow.totalDuty++;
        dRow.shiftC++;
        dRow.totalDuty++;
      } else if (code === "G" && r.attendanceStatus === "Present") {
        shiftTotals.G++;
        shiftTotals.totalDuty++;
        eRow.shiftG++;
        eRow.totalDuty++;
        dRow.shiftG++;
        dRow.totalDuty++;
      } else if (code === "OFF" || r.attendanceStatus === "OFF") {
        shiftTotals.OFF++;
        eRow.offDays++;
        dRow.offDays++;
      } else if (code === "LEAVE" || r.attendanceStatus === "Leave") {
        shiftTotals.LEAVE++;
        eRow.leaves++;
        dRow.leaves++;
      }
    }

    // 4. Continuous Duty Detection (6 or more consecutive Present days)
    const continuousDutyAlerts = detectContinuousDuty(filtered, empMeta, 6);

    const designationComparison = Array.from(byDesignation.values())
      .map((d) => ({
        designation: d.designation,
        employees: d.employeeCount.size,
        totalDuty: d.totalDuty,
        shiftA: d.shiftA,
        shiftB: d.shiftB,
        shiftC: d.shiftC,
        shiftG: d.shiftG,
        offDays: d.offDays,
        leaves: d.leaves,
      }))
      .sort((a, b) => b.totalDuty - a.totalDuty);

    const employeeComparison = Array.from(byEmployee.values()).sort(
      (a, b) => b.totalDuty - a.totalDuty
    );

    const offDayReport = filtered.filter(
      (r) => r.shiftCode === "OFF" || r.attendanceStatus === "OFF"
    );
    const leaveReport = filtered.filter(
      (r) => r.shiftCode === "LEAVE" || r.attendanceStatus === "Leave"
    );

    const availableDesignations = Array.from(
      new Set(allEmployees.map((e) => e.designation).filter(Boolean))
    ).sort();

    return NextResponse.json({
      filters: {
        year,
        month: monthParam,
        spNumber: spFilter || null,
        designation: designationFilter || null,
      },
      shiftTotals,
      designationComparison,
      employeeComparison,
      continuousDutyAlerts,
      offDayReport: offDayReport.slice(0, 200),
      leaveReport: leaveReport.slice(0, 200),
      records: filtered.slice(0, 500),
      availableDesignations,
    });
  } catch (error) {
    console.error("[Reports GET] Error:", error);
    return NextResponse.json(
      { error: "Failed to generate analytics report." },
      { status: 500 }
    );
  }
}
