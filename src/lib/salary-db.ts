import { db } from "@/db";
import {
  approvedAttendance,
  dutyEntries,
  employees,
  monthlySalaryAdjustments,
  monthlySalaryRecords,
  salaryConfigs,
} from "@/db/schema";
import { getNowIST } from "@/lib/duty-utils";
import {
  calculateSalaryFromAttendance,
  countApprovedPresentDutyDays,
  DEFAULT_SALARY_CONFIG,
  formatCurrentMonthCalculationPeriod,
  formatMonthYearDisplay,
  MISSING_SALARY_DATA_MESSAGE,
  normalizeSkillMatrix,
  SalaryRateConfig,
  SalarySlipData,
  UNVERIFIED_SKILL_SALARY_MESSAGE,
} from "@/lib/salary-calc";
import { and, desc, eq, like, lte, ne } from "drizzle-orm";

function mapConfigRow(row: typeof salaryConfigs.$inferSelect): SalaryRateConfig {
  return {
    id: row.id,
    effectiveFrom: row.effectiveFrom,
    isActive: row.isActive,
    skilledDutyRate: Number(row.skilledDutyRate),
    semiskilledDutyRate: Number(row.semiskilledDutyRate),
    unskilledDutyRate: Number(row.unskilledDutyRate),
    skilledAttendBonus: Number(row.skilledAttendBonus),
    semiskilledAttendBonus: Number(row.semiskilledAttendBonus),
    unskilledAttendBonus: Number(row.unskilledAttendBonus),
    skilledFoodAllow: Number(row.skilledFoodAllow),
    semiskilledFoodAllow: Number(row.semiskilledFoodAllow),
    unskilledFoodAllow: Number(row.unskilledFoodAllow),
    skilledOtherAllow: Number(row.skilledOtherAllow),
    semiskilledOtherAllow: Number(row.semiskilledOtherAllow),
    unskilledOtherAllow: Number(row.unskilledOtherAllow),
    pfPercent: Number(row.pfPercent),
    esicPercent: Number(row.esicPercent),
    defaultOtHours: Number(row.defaultOtHours),
    ptaxFormula: row.ptaxFormula,
    notes: row.notes,
    updatedBy: row.updatedBy,
    updatedAtIst: row.updatedAtIst,
  };
}

export async function getActiveSalaryConfig(): Promise<SalaryRateConfig> {
  const [active] = await db
    .select()
    .from(salaryConfigs)
    .where(eq(salaryConfigs.isActive, true))
    .orderBy(desc(salaryConfigs.effectiveFrom), desc(salaryConfigs.id))
    .limit(1);

  if (active) return mapConfigRow(active);

  const [latest] = await db
    .select()
    .from(salaryConfigs)
    .orderBy(desc(salaryConfigs.effectiveFrom), desc(salaryConfigs.id))
    .limit(1);

  return latest ? mapConfigRow(latest) : { ...DEFAULT_SALARY_CONFIG };
}

/**
 * Resolves the historical salary configuration effective for a specific (year, month)
 * so later rate changes never alter earlier attendance-based salary calculations (Case 1).
 */
export async function getEffectiveSalaryConfigForMonth(
  year: number,
  month: number
): Promise<SalaryRateConfig> {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthEndDate = `${year}-${String(month).padStart(2, "0")}-${String(
    lastDay
  ).padStart(2, "0")}`;

  const [effective] = await db
    .select()
    .from(salaryConfigs)
    .where(lte(salaryConfigs.effectiveFrom, monthEndDate))
    .orderBy(desc(salaryConfigs.effectiveFrom), desc(salaryConfigs.id))
    .limit(1);

  if (effective) return mapConfigRow(effective);

  // If no config predates that month, fall back to the earliest stored config or baseline default
  const all = await db
    .select()
    .from(salaryConfigs)
    .orderBy(salaryConfigs.effectiveFrom, salaryConfigs.id)
    .limit(1);

  return all[0] ? mapConfigRow(all[0]) : { ...DEFAULT_SALARY_CONFIG };
}

export interface ResolvedEmployeeSalaryResult {
  found: boolean;
  slip: SalarySlipData | null;
  message?: string;
  caseType:
    | "CASE_3_CURRENT_MONTH_LIVE"
    | "CASE_1_PREVIOUS_MONTH_ATTENDANCE"
    | "CASE_2_PREVIOUS_MONTH_EXCEL"
    | "SKILL_UNVERIFIED"
    | "NOT_FOUND";
}

/**
 * Resolves an employee's salary slip strictly following the 3-scenario source priority:
 * - Case 3 (Current Month): Approved attendance + active salary config + Admin-entered current-month OT/adjustments.
 * - Case 1 (Previous Month WITH saved attendance): Historical approved attendance + effective historical salary config + historical OT.
 * - Case 2 (Previous Month WITHOUT saved attendance): Immutable Admin-uploaded Excel record (KHAN1 or KHAN2), verbatim.
 * - Otherwise: Exact missing-data notice (never fakes or mixes sources).
 */
export async function resolveEmployeeSalaryForMonth(params: {
  spNumber: string;
  year: number;
  month: number;
}): Promise<ResolvedEmployeeSalaryResult> {
  const spNumber = params.spNumber.trim().toUpperCase();
  const { year, month } = params;
  const nowIst = getNowIST();
  const isCurrentMonth = year === nowIst.year && month === nowIst.month;
  const isFutureMonth =
    year > nowIst.year || (year === nowIst.year && month > nowIst.month);

  if (isFutureMonth) {
    return {
      found: false,
      slip: null,
      caseType: "NOT_FOUND",
      message: MISSING_SALARY_DATA_MESSAGE,
    };
  }

  const targetPrefix = `${year}-${String(month).padStart(2, "0")}-`;

  // Fetch all required salary data in ONE parallel round-trip:
  // - Omits multi-MB profile_photo_url blob from employees
  // - Filters approved_attendance and duty_entries to the target month (and <= today IST for current month) directly in SQL
  // - Fetches active/historical salary_configs in parallel (zero sequential waterfall, zero stale-cache risk)
  const [
    [emp],
    monthApproved,
    entriesInMonth,
    [adjustment],
    [excelRec],
    effectiveSalaryConfig,
  ] = await Promise.all([
    db
      .select({
        spNumber: employees.spNumber,
        fullName: employees.fullName,
        skillMatrix: employees.skillMatrix,
        uanNumber: employees.uanNumber,
        esicNumber: employees.esicNumber,
      })
      .from(employees)
      .where(eq(employees.spNumber, spNumber)),
    db
      .select({
        dutyDate: approvedAttendance.dutyDate,
        shiftCode: approvedAttendance.shiftCode,
        attendanceStatus: approvedAttendance.attendanceStatus,
      })
      .from(approvedAttendance)
      .where(
        isCurrentMonth
          ? and(
              eq(approvedAttendance.spNumber, spNumber),
              eq(approvedAttendance.year, year),
              eq(approvedAttendance.month, month),
              lte(approvedAttendance.dutyDate, nowIst.dateStr)
            )
          : and(
              eq(approvedAttendance.spNumber, spNumber),
              eq(approvedAttendance.year, year),
              eq(approvedAttendance.month, month)
            )
      ),
    db
      .select({
        dutyDate: dutyEntries.dutyDate,
        dutyInTime: dutyEntries.dutyInTime,
        dutyOutTime: dutyEntries.dutyOutTime,
        approvalStatus: dutyEntries.approvalStatus,
      })
      .from(dutyEntries)
      .where(
        isCurrentMonth
          ? and(
              eq(dutyEntries.spNumber, spNumber),
              like(dutyEntries.dutyDate, `${targetPrefix}%`),
              lte(dutyEntries.dutyDate, nowIst.dateStr),
              ne(dutyEntries.approvalStatus, "REJECTED")
            )
          : and(
              eq(dutyEntries.spNumber, spNumber),
              like(dutyEntries.dutyDate, `${targetPrefix}%`),
              ne(dutyEntries.approvalStatus, "REJECTED")
            )
      ),
    db
      .select()
      .from(monthlySalaryAdjustments)
      .where(
        and(
          eq(monthlySalaryAdjustments.spNumber, spNumber),
          eq(monthlySalaryAdjustments.salaryYear, year),
          eq(monthlySalaryAdjustments.salaryMonth, month)
        )
      ),
    db
      .select()
      .from(monthlySalaryRecords)
      .where(
        and(
          eq(monthlySalaryRecords.spNumber, spNumber),
          eq(monthlySalaryRecords.salaryYear, year),
          eq(monthlySalaryRecords.salaryMonth, month)
        )
      ),
    isCurrentMonth
      ? getActiveSalaryConfig()
      : getEffectiveSalaryConfigForMonth(year, month),
  ]);
  const pendingOrIncomplete = entriesInMonth.filter(
    (e) =>
      e.approvalStatus === "PENDING" ||
      (Boolean(e.dutyInTime) && (!e.dutyOutTime || e.dutyOutTime.trim() === ""))
  );

  const incompleteWarning =
    pendingOrIncomplete.length > 0
      ? `${pendingOrIncomplete.length} pending or incomplete attendance entr${
          pendingOrIncomplete.length === 1 ? "y" : "ies"
        } found for ${formatMonthYearDisplay(year, month)}. Calculation includes approved duties only until remaining punches are completed and approved.`
      : null;

  // Deduplicated count of approved Present work-shift days (A/B/C/G).
  // For current month, strictly excludes any future-dated attendance beyond today (IST).
  const approvedDutyDays = countApprovedPresentDutyDays(monthApproved, {
    maxDutyDate: isCurrentMonth ? nowIst.dateStr : undefined,
  });

  // =========================================================================
  // CASE 3: CURRENT MONTH LIVE SALARY
  // =========================================================================
  if (isCurrentMonth) {
    if (!emp) {
      return {
        found: false,
        slip: null,
        caseType: "NOT_FOUND",
        message: `Employee record for ${spNumber} not found.`,
      };
    }

    const skill = normalizeSkillMatrix(emp.skillMatrix);
    if (!skill) {
      return {
        found: false,
        slip: null,
        caseType: "SKILL_UNVERIFIED",
        message: UNVERIFIED_SKILL_SALARY_MESSAGE,
      };
    }

    const activeConfig = effectiveSalaryConfig;
    const otHours = adjustment
      ? Number(adjustment.otHours)
      : Number(activeConfig.defaultOtHours || 0);

    const slip = calculateSalaryFromAttendance({
      source: "CURRENT_MONTH_LIVE",
      spNumber: emp.spNumber,
      employeeName: emp.fullName,
      skillMatrix: skill,
      salaryYear: year,
      salaryMonth: month,
      uanNumber: emp.uanNumber,
      esicNumber: emp.esicNumber,
      dutyDays: approvedDutyDays,
      otHours,
      leaveAmount: adjustment ? Number(adjustment.leaveAmount) : 0,
      holidayAmount: adjustment ? Number(adjustment.holidayAmount) : 0,
      extraAmount: adjustment ? Number(adjustment.extraAmount) : 0,
      advanceAmount: adjustment ? Number(adjustment.advanceAmount) : 0,
      config: activeConfig,
      calculationPeriod: formatCurrentMonthCalculationPeriod(
        year,
        month,
        nowIst.dateStr
      ),
      calculatedAtDate: nowIst.displayDate,
      asOfDateIst: nowIst.dateStr,
      incompleteAttendanceWarning: incompleteWarning,
    });

    return {
      found: true,
      slip,
      caseType: "CASE_3_CURRENT_MONTH_LIVE",
    };
  }

  // =========================================================================
  // CASE 1: PREVIOUS MONTH WITH SAVED ATTENDANCE CALENDAR DATA
  // =========================================================================
  if (monthApproved.length > 0 && emp) {
    const skill = normalizeSkillMatrix(emp.skillMatrix);
    if (!skill) {
      return {
        found: false,
        slip: null,
        caseType: "SKILL_UNVERIFIED",
        message: UNVERIFIED_SKILL_SALARY_MESSAGE,
      };
    }

    const historicalConfig = effectiveSalaryConfig;

    // Fetch historical OT from Admin monthly adjustment first; fallback to uploaded Excel OT if present; never assume 0 when historical OT exists
    const historicalOt = adjustment
      ? Number(adjustment.otHours)
      : excelRec
        ? Number(excelRec.otHours)
        : 0;

    const slip = calculateSalaryFromAttendance({
      source: "PREVIOUS_MONTH_ATTENDANCE",
      spNumber: emp.spNumber,
      employeeName: emp.fullName,
      skillMatrix: skill,
      salaryYear: year,
      salaryMonth: month,
      uanNumber: emp.uanNumber || excelRec?.uanNumber || "",
      esicNumber: emp.esicNumber || excelRec?.esicNumber || "",
      dutyDays: approvedDutyDays,
      otHours: historicalOt,
      leaveAmount: adjustment ? Number(adjustment.leaveAmount) : 0,
      holidayAmount: adjustment ? Number(adjustment.holidayAmount) : 0,
      extraAmount: adjustment ? Number(adjustment.extraAmount) : 0,
      advanceAmount: adjustment
        ? Number(adjustment.advanceAmount)
        : excelRec
          ? Number(excelRec.advanceAmount)
          : 0,
      config: historicalConfig,
      incompleteAttendanceWarning: incompleteWarning,
    });

    return {
      found: true,
      slip,
      caseType: "CASE_1_PREVIOUS_MONTH_ATTENDANCE",
    };
  }

  // =========================================================================
  // CASE 2: PREVIOUS MONTH WITHOUT ATTENDANCE CALENDAR DATA -> EXCEL UPLOAD
  // =========================================================================
  if (excelRec) {
    const skill = normalizeSkillMatrix(excelRec.skillMatrix);
    if (!skill) {
      return {
        found: false,
        slip: null,
        caseType: "SKILL_UNVERIFIED",
        message: UNVERIFIED_SKILL_SALARY_MESSAGE,
      };
    }
    const slip: SalarySlipData = {
      source: "PREVIOUS_MONTH_EXCEL",
      sourceLabel: "Admin-Uploaded Historical Excel Sheet",
      employeeId: excelRec.spNumber,
      employeeName: excelRec.employeeName,
      skillMatrix: skill,
      salaryYear: excelRec.salaryYear,
      salaryMonth: excelRec.salaryMonth,
      monthDisplay: formatMonthYearDisplay(
        excelRec.salaryYear,
        excelRec.salaryMonth
      ),
      uanNumber: excelRec.uanNumber || emp?.uanNumber || "",
      esicNumber: excelRec.esicNumber || emp?.esicNumber || "",
      dutyDays: Number(excelRec.dutyAttend),
      dutyRate: Number(excelRec.dailyRate),
      basicPayment: Number(excelRec.basicPayment),
      otHours: Number(excelRec.otHours),
      otRate: Number(excelRec.otRate),
      otPayment: Number(excelRec.otPayment),
      attendBonus: Number(excelRec.attendBonus),
      attendBonusLabel:
        excelRec.attendBonusHeader || "ATTEND BONUS(S-54,SS-52,US-50)",
      foodAllow: Number(excelRec.foodAllow),
      foodAllowLabel: excelRec.foodAllowHeader || "FOOD ALLOW (ALL-40)",
      otherAllow: Number(excelRec.otherAllow),
      otherAllowLabel:
        excelRec.otherAllowHeader || "OTHER ALLOW (S-111,SS-105,US-98)",
      leaveAmount: Number(excelRec.leaveAmount),
      holidayAmount: Number(excelRec.holidayAmount),
      extraAmount: Number(excelRec.extraAmount),
      grossPayment: Number(excelRec.grossPayment),
      pfPercent: 12,
      pfAmount: Number(excelRec.pfAmount),
      esicPercent: 0.75,
      esicAmount: Number(excelRec.esicAmount),
      ptaxAmount: Number(excelRec.ptaxAmount),
      advanceAmount: Number(excelRec.advanceAmount),
      totalDeduction: Number(excelRec.totalDeduction),
      netPayable: Number(excelRec.netPayable),
      sheetName: excelRec.sheetName,
      incompleteAttendanceWarning: null,
    };

    return {
      found: true,
      slip,
      caseType: "CASE_2_PREVIOUS_MONTH_EXCEL",
    };
  }

  return {
    found: false,
    slip: null,
    caseType: "NOT_FOUND",
    message: MISSING_SALARY_DATA_MESSAGE,
  };
}
