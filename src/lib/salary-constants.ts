// Pure zero-dependency salary constants, types, and calculation formulas.
// Keeping this module free of `xlsx` ensures client components (SalarySlipScreen,
// AdminSalarySection, salary-pdf) never pull SheetJS into browser bundles.

export const SKILL_MATRIX_OPTIONS = [
  "SKILLED",
  "SEMISKILLED",
  "UNSKILLED",
] as const;

export type SkillMatrix = (typeof SKILL_MATRIX_OPTIONS)[number];

export const MONTH_NAMES_UPPER = [
  "JANUARY",
  "FEBRUARY",
  "MARCH",
  "APRIL",
  "MAY",
  "JUNE",
  "JULY",
  "AUGUST",
  "SEPTEMBER",
  "OCTOBER",
  "NOVEMBER",
  "DECEMBER",
] as const;

export const COMPANY_HEADER = {
  name: "KHAN ENTERPRISE",
  address: "MAHESHPUR, SAMRAIPUR, PASCHIM MEDINIPUR, 721301",
  documentTitle: "MONTHLY PAY SLIP",
} as const;

export const MISSING_SALARY_DATA_MESSAGE =
  "Salary data has not been uploaded by Admin for the selected month. Please contact Admin.";

export const UNVERIFIED_SKILL_SALARY_MESSAGE =
  "Your Skill Matrix is currently UNVERIFIED. Please contact Admin to confirm your skill category (SKILLED, SEMISKILLED, or UNSKILLED) before calculating salary.";

export interface SalaryRateConfig {
  id?: number;
  effectiveFrom: string; // YYYY-MM-DD
  isActive?: boolean;
  skilledDutyRate: number;
  semiskilledDutyRate: number;
  unskilledDutyRate: number;
  skilledAttendBonus: number;
  semiskilledAttendBonus: number;
  unskilledAttendBonus: number;
  skilledFoodAllow: number;
  semiskilledFoodAllow: number;
  unskilledFoodAllow: number;
  skilledOtherAllow: number;
  semiskilledOtherAllow: number;
  unskilledOtherAllow: number;
  pfPercent: number;
  esicPercent: number;
  defaultOtHours: number;
  ptaxFormula?: string;
  notes?: string | null;
  updatedBy?: string;
  updatedAtIst?: string;
}

export const DEFAULT_SALARY_CONFIG: SalaryRateConfig = {
  effectiveFrom: "2026-11-01",
  isActive: true,
  skilledDutyRate: 491,
  semiskilledDutyRate: 447,
  unskilledDutyRate: 406,
  skilledAttendBonus: 54,
  semiskilledAttendBonus: 52,
  unskilledAttendBonus: 50,
  skilledFoodAllow: 40,
  semiskilledFoodAllow: 40,
  unskilledFoodAllow: 40,
  skilledOtherAllow: 111,
  semiskilledOtherAllow: 105,
  unskilledOtherAllow: 98,
  pfPercent: 12,
  esicPercent: 0.75,
  defaultOtHours: 0,
  ptaxFormula:
    "IF(AND(T>=10000,T<20000),0,IF(AND(T>=20001,T<30000),100,IF(AND(T>=30001,T<50000),140,0)))",
};

export interface SalarySlipData {
  source:
    | "CURRENT_MONTH_LIVE"
    | "PREVIOUS_MONTH_ATTENDANCE"
    | "PREVIOUS_MONTH_EXCEL";
  sourceLabel: string;
  employeeId: string; // SP Number
  employeeName: string;
  skillMatrix: SkillMatrix;
  salaryYear: number;
  salaryMonth: number; // 1-12
  monthDisplay: string; // e.g. JUNE-2026
  uanNumber: string;
  esicNumber: string;
  dutyDays: number;
  dutyRate: number;
  basicPayment: number;
  otHours: number;
  otRate: number;
  otPayment: number;
  attendBonus: number;
  attendBonusLabel: string;
  foodAllow: number;
  foodAllowLabel: string;
  otherAllow: number;
  otherAllowLabel: string;
  leaveAmount: number;
  holidayAmount: number;
  extraAmount: number;
  grossPayment: number;
  pfPercent: number;
  pfAmount: number;
  esicPercent: number;
  esicAmount: number;
  ptaxAmount: number;
  advanceAmount: number;
  totalDeduction: number;
  netPayable: number;
  sheetName?: string | null;
  effectiveConfigDate?: string | null;
  calculationPeriod?: string | null;
  calculatedAtDate?: string | null;
  asOfDateIst?: string | null;
  incompleteAttendanceWarning?: string | null;
}

export interface ParsedSalaryExcelRow {
  rowKey: string; // e.g. "KHAN1:22"
  sheetName: string;
  excelRowNumber: number; // 1-based Excel row number
  serialNo: number | null;
  spNumber: string;
  originalSpNumber: string;
  employeeName: string;
  allowanceFlag: string;
  uanNumber: string;
  esicNumber: string;
  skillMatrix: SkillMatrix | "";
  dutyAttend: number;
  otHours: number;
  dailyRate: number;
  otRate: number;
  basicPayment: number;
  otPayment: number;
  attendBonus: number;
  foodAllow: number;
  otherAllow: number;
  leaveAmount: number;
  holidayAmount: number;
  extraAmount: number;
  grossPayment: number;
  pfAmount: number;
  esicAmount: number;
  ptaxAmount: number;
  advanceAmount: number;
  totalDeduction: number;
  netPayable: number;
  attendBonusHeader: string;
  foodAllowHeader: string;
  otherAllowHeader: string;
  status: "VALID" | "ERROR" | "DUPLICATE" | "WARNING";
  errors: string[];
  discrepancies: string[];
}

export interface DuplicateSpConflict {
  spNumber: string;
  occurrences: Array<{
    rowKey: string;
    sheetName: string;
    excelRowNumber: number;
    serialNo: number | null;
    employeeName: string;
    uanNumber: string;
    esicNumber: string;
    skillMatrix: string;
    dutyAttend: number;
    grossPayment: number;
    netPayable: number;
  }>;
}

export interface SheetValidationSummary {
  sheetName: string;
  headerRowNumber: number;
  employeeCount: number;
  validCount: number;
  errorCount: number;
  duplicateCount: number;
  warningCount: number;
  totalDuty: number;
  totalOt: number;
  totalGross: number;
  totalDeduction: number;
  totalNet: number;
  sheetTotalRowNumber: number | null;
  sheetTotalMatched: boolean | null;
}

export interface FormulaDiscrepancyItem {
  sheetName: string;
  excelRowNumber: number;
  spNumber: string;
  employeeName: string;
  field: string;
  sheetValue: number;
  expectedValue: number;
  detail: string;
}

export interface BlockingErrorItem {
  sheetName: string;
  excelRowNumber: number;
  spNumber: string;
  employeeName: string;
  category:
    | "MISSING_SHEET"
    | "MISSING_COLUMNS"
    | "MISSING_SP"
    | "MISSING_NAME"
    | "DUPLICATE_SP"
    | "INVALID_SALARY"
    | "INVALID_SKILL";
  message: string;
}

export interface SalaryExcelValidationResult {
  fileName: string;
  salaryYear: number;
  salaryMonth: number;
  monthDisplay: string;
  worksheetNames: string[];
  sheetSummaries: SheetValidationSummary[];
  totalRecords: number;
  validRecords: number;
  blockingErrorCount: number;
  duplicateSpCount: number;
  missingSpCount: number;
  missingNameCount: number;
  invalidSalaryCount: number;
  formulaDiscrepancyCount: number;
  canConfirmImport: boolean;
  blockingErrors: BlockingErrorItem[];
  duplicateConflicts: DuplicateSpConflict[];
  formulaDiscrepancies: FormulaDiscrepancyItem[];
  warnings: string[];
  rows: ParsedSalaryExcelRow[];
}

export function normalizeSkillMatrix(value: unknown): SkillMatrix | null {
  const clean = String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, "");
  if (clean === "SKILLED" || clean === "S") return "SKILLED";
  if (clean === "SEMISKILLED" || clean === "SS") return "SEMISKILLED";
  if (clean === "UNSKILLED" || clean === "US") return "UNSKILLED";
  return null;
}

export function formatMonthYearDisplay(year: number, month: number): string {
  const mIdx = Math.max(0, Math.min(11, month - 1));
  return `${MONTH_NAMES_UPPER[mIdx]}-${year}`;
}

const MONTH_SHORT_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function formatCurrentMonthCalculationPeriod(
  year: number,
  month: number,
  asOfDateIst: string
): string {
  const mIdx = Math.max(0, Math.min(11, month - 1));
  const monShort = MONTH_SHORT_NAMES[mIdx];
  const dayMatch = /^\d{4}-\d{2}-(\d{2})$/.exec(asOfDateIst);
  const endDay = dayMatch ? dayMatch[1] : "01";
  return `01 ${monShort} ${year} – ${endDay} ${monShort} ${year}`;
}

/**
 * Counts unique approved Present work-shift duty days (A/B/C/G).
 * - Excludes OFF, Leave, non-Present statuses, and invalid shifts.
 * - Deduplicates by `dutyDate` so duplicate duty records can never double-count.
 * - When `maxDutyDate` (YYYY-MM-DD) is provided (e.g. Current Month Live Salary),
 *   strictly excludes any future-dated attendance beyond `maxDutyDate`.
 */
export function countApprovedPresentDutyDays(
  rows: ReadonlyArray<{
    dutyDate: string;
    shiftCode: string;
    attendanceStatus: string;
  }>,
  options?: { maxDutyDate?: string }
): number {
  const uniqueDates = new Set<string>();
  const maxDate = options?.maxDutyDate;
  for (const r of rows) {
    if (!r?.dutyDate) continue;
    if (maxDate && r.dutyDate > maxDate) continue;
    if (r.attendanceStatus !== "Present") continue;
    const shift = String(r.shiftCode || "").trim().toUpperCase();
    if (shift !== "A" && shift !== "B" && shift !== "C" && shift !== "G") {
      continue;
    }
    uniqueDates.add(r.dutyDate);
  }
  return uniqueDates.size;
}

/**
 * Matches Excel's `ROUND(x, 0)` (half away from zero).
 */
export function excelRound(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value >= 0
    ? Math.floor(value + 0.5 + 1e-12)
    : Math.ceil(value - 0.5 - 1e-12);
}

/**
 * Matches Excel's `ROUNDUP(x, 0)`.
 */
export function excelRoundUp(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  if (value > 0) return Math.ceil(value - 1e-12);
  return Math.floor(value + 1e-12);
}

/**
 * Preserves the exact P-TAX formula from the KHAN ENTERPRISE Excel workbook:
 * `=IF(AND(T>=10000,T<20000),0,IF(AND(T>=20001,T<30000),100,IF(AND(T>=30001,T<50000),140,0)))`
 */
export function calculateExcelPTax(grossPayment: number): number {
  if (!Number.isFinite(grossPayment)) return 0;
  if (grossPayment >= 10000 && grossPayment < 20000) return 0;
  if (grossPayment >= 20001 && grossPayment < 30000) return 100;
  if (grossPayment >= 30001 && grossPayment < 50000) return 140;
  return 0;
}

export function getSkillRates(config: SalaryRateConfig, skill: SkillMatrix) {
  if (skill === "SKILLED") {
    return {
      dailyRate: Number(config.skilledDutyRate),
      attendBonusRate: Number(config.skilledAttendBonus),
      foodAllowRate: Number(config.skilledFoodAllow),
      otherAllowRate: Number(config.skilledOtherAllow),
    };
  }
  if (skill === "UNSKILLED") {
    return {
      dailyRate: Number(config.unskilledDutyRate),
      attendBonusRate: Number(config.unskilledAttendBonus),
      foodAllowRate: Number(config.unskilledFoodAllow),
      otherAllowRate: Number(config.unskilledOtherAllow),
    };
  }
  return {
    dailyRate: Number(config.semiskilledDutyRate),
    attendBonusRate: Number(config.semiskilledAttendBonus),
    foodAllowRate: Number(config.semiskilledFoodAllow),
    otherAllowRate: Number(config.semiskilledOtherAllow),
  };
}

export function buildAllowanceLabels(config: SalaryRateConfig) {
  const fmt = (n: number) =>
    Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
  const foodAllSame =
    config.skilledFoodAllow === config.semiskilledFoodAllow &&
    config.semiskilledFoodAllow === config.unskilledFoodAllow;

  return {
    attendBonusLabel: `ATTEND BONUS(S-${fmt(config.skilledAttendBonus)},SS-${fmt(config.semiskilledAttendBonus)},US-${fmt(config.unskilledAttendBonus)})`,
    foodAllowLabel: foodAllSame
      ? `FOOD ALLOW (ALL-${fmt(config.skilledFoodAllow)})`
      : `FOOD ALLOW (S-${fmt(config.skilledFoodAllow)},SS-${fmt(config.semiskilledFoodAllow)},US-${fmt(config.unskilledFoodAllow)})`,
    otherAllowLabel: `OTHER ALLOW(S-${fmt(config.skilledOtherAllow)},SS-${fmt(config.semiskilledOtherAllow)},US-${fmt(config.unskilledOtherAllow)})`,
  };
}

/**
 * Calculates a complete salary slip from approved attendance days, skill matrix,
 * active/historical salary rate config, and Admin-entered OT/adjustments.
 */
export function calculateSalaryFromAttendance(params: {
  source: "CURRENT_MONTH_LIVE" | "PREVIOUS_MONTH_ATTENDANCE";
  spNumber: string;
  employeeName: string;
  skillMatrix: SkillMatrix;
  salaryYear: number;
  salaryMonth: number;
  uanNumber?: string | null;
  esicNumber?: string | null;
  dutyDays: number;
  otHours: number;
  leaveAmount?: number;
  holidayAmount?: number;
  extraAmount?: number;
  advanceAmount?: number;
  config: SalaryRateConfig;
  calculationPeriod?: string | null;
  calculatedAtDate?: string | null;
  asOfDateIst?: string | null;
  incompleteAttendanceWarning?: string | null;
}): SalarySlipData {
  const { config, skillMatrix } = params;
  const dutyDays = Math.max(0, Number(params.dutyDays) || 0);
  const otHours = Math.max(0, Number(params.otHours) || 0);
  const leaveAmount = Math.max(0, Number(params.leaveAmount) || 0);
  const holidayAmount = Math.max(0, Number(params.holidayAmount) || 0);
  const extraAmount = Math.max(0, Number(params.extraAmount) || 0);
  const advanceAmount = Math.max(0, Number(params.advanceAmount) || 0);

  const rates = getSkillRates(config, skillMatrix);
  const otRate = excelRound(rates.dailyRate / 4);
  const basicPayment = excelRound(dutyDays * rates.dailyRate);
  const otPayment = excelRound(otHours * otRate);
  const attendBonus = excelRound(dutyDays * rates.attendBonusRate);
  const foodAllow = excelRound(dutyDays * rates.foodAllowRate);
  const otherAllow = excelRound(dutyDays * rates.otherAllowRate);

  const grossPayment = excelRound(
    basicPayment +
      otPayment +
      attendBonus +
      foodAllow +
      otherAllow +
      leaveAmount +
      holidayAmount +
      extraAmount
  );

  const pfPercent = Number(config.pfPercent);
  const esicPercent = Number(config.esicPercent);
  const pfAmount = excelRound(basicPayment * (pfPercent / 100));
  const esicAmount = excelRoundUp(grossPayment * (esicPercent / 100));
  const ptaxAmount = calculateExcelPTax(grossPayment);
  const totalDeduction = excelRound(
    pfAmount + esicAmount + ptaxAmount + advanceAmount
  );
  const netPayable = excelRound(grossPayment - totalDeduction);

  const labels = buildAllowanceLabels(config);

  return {
    source: params.source,
    sourceLabel:
      params.source === "CURRENT_MONTH_LIVE"
        ? "Current Month Live Calculation (Approved Attendance)"
        : "Historical Calculation (Saved Attendance + Effective Month Rates)",
    employeeId: params.spNumber,
    employeeName: params.employeeName,
    skillMatrix,
    salaryYear: params.salaryYear,
    salaryMonth: params.salaryMonth,
    monthDisplay: formatMonthYearDisplay(params.salaryYear, params.salaryMonth),
    uanNumber: params.uanNumber || "",
    esicNumber: params.esicNumber || "",
    dutyDays,
    dutyRate: rates.dailyRate,
    basicPayment,
    otHours,
    otRate,
    otPayment,
    attendBonus,
    attendBonusLabel: labels.attendBonusLabel,
    foodAllow,
    foodAllowLabel: labels.foodAllowLabel,
    otherAllow,
    otherAllowLabel: labels.otherAllowLabel,
    leaveAmount,
    holidayAmount,
    extraAmount,
    grossPayment,
    pfPercent,
    pfAmount,
    esicPercent,
    esicAmount,
    ptaxAmount,
    advanceAmount,
    totalDeduction,
    netPayable,
    effectiveConfigDate: config.effectiveFrom,
    calculationPeriod: params.calculationPeriod || null,
    calculatedAtDate: params.calculatedAtDate || null,
    asOfDateIst: params.asOfDateIst || null,
    incompleteAttendanceWarning: params.incompleteAttendanceWarning || null,
  };
}
