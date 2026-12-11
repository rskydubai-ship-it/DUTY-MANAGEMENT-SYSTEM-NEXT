import * as XLSX from "xlsx";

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
  return value >= 0 ? Math.floor(value + 0.5 + 1e-12) : Math.ceil(value - 0.5 - 1e-12);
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
 *
 * NOTE: Attendance Bonus = Applicable Skill Rate × Total Approved Duty Days
 * (direct formula with NO unconfirmed minimum-day threshold).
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

// =============================================================================
// MULTI-SHEET KHAN ENTERPRISE EXCEL PARSER & VALIDATOR (KHAN1 + KHAN2)
// =============================================================================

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

type PayrollColumnKey =
  | "serialNo"
  | "spNumber"
  | "employeeName"
  | "allowanceFlag"
  | "uanNumber"
  | "esicNumber"
  | "skillMatrix"
  | "dutyAttend"
  | "otHours"
  | "dailyRate"
  | "otRate"
  | "basicPayment"
  | "otPayment"
  | "attendBonus"
  | "foodAllow"
  | "otherAllow"
  | "leaveAmount"
  | "holidayAmount"
  | "extraAmount"
  | "grossPayment"
  | "pfAmount"
  | "esicAmount"
  | "ptaxAmount"
  | "advanceAmount"
  | "totalDeduction"
  | "netPayable";

const REQUIRED_PAYROLL_COLUMNS: PayrollColumnKey[] = [
  "spNumber",
  "employeeName",
  "skillMatrix",
  "dutyAttend",
  "otHours",
  "dailyRate",
  "otRate",
  "basicPayment",
  "otPayment",
  "attendBonus",
  "foodAllow",
  "otherAllow",
  "leaveAmount",
  "holidayAmount",
  "extraAmount",
  "grossPayment",
  "pfAmount",
  "esicAmount",
  "ptaxAmount",
  "advanceAmount",
  "totalDeduction",
  "netPayable",
];

function normalizeHeaderToken(v: unknown): string {
  return String(v ?? "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

function compactHeaderToken(v: unknown): string {
  return String(v ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function matchPayrollColumn(rawHeader: unknown): PayrollColumnKey | null {
  const c = compactHeaderToken(rawHeader);
  if (!c) return null;

  if (c === "slno" || c === "sno" || c === "serialno") return "serialNo";
  if (
    c === "biometriccode" ||
    c === "spnumber" ||
    c === "spno" ||
    c === "employeeid" ||
    c === "safetypassno"
  ) {
    return "spNumber";
  }
  if (c === "name" || c === "employeename" || c === "empname") {
    return "employeeName";
  }
  if (c.startsWith("allowanceyesno") || c === "allowance") {
    return "allowanceFlag";
  }
  if (c === "uanno" || c === "uan" || c === "uannumber") return "uanNumber";
  if (c === "esicno" || c === "esicnumber") return "esicNumber";
  if (c === "skillmatrix" || c === "skill") return "skillMatrix";
  if (c === "dutyattend" || c === "duty" || c === "dutydays") {
    return "dutyAttend";
  }
  if (c === "ot" || c === "othours" || c === "overtime") return "otHours";
  if (c === "dalyrate" || c === "dailyrate" || c === "dutyrate") {
    return "dailyRate";
  }
  if (c === "otrate") return "otRate";
  if (c === "basicpayment" || c === "basic") return "basicPayment";
  if (c === "otpayment") return "otPayment";
  if (c.startsWith("attendbonus") || c.startsWith("attendancebonus")) {
    return "attendBonus";
  }
  if (c.startsWith("foodallow")) return "foodAllow";
  if (c.startsWith("otherallow")) return "otherAllow";
  if (c === "leave") return "leaveAmount";
  if (c === "holiday") return "holidayAmount";
  if (c === "extra") return "extraAmount";
  if (c === "grosspayment" || c === "gross") return "grossPayment";
  if (c.startsWith("pf")) return "pfAmount";
  if (c.startsWith("esic")) return "esicAmount";
  if (c === "ptax" || c === "proftax" || c === "professionaltax") {
    return "ptaxAmount";
  }
  if (c === "advance") return "advanceAmount";
  if (c === "totaldedcation" || c === "totaldeduction") {
    return "totalDeduction";
  }
  if (
    c === "payblenetpayment" ||
    c === "payablenetpayment" ||
    c === "netpayable" ||
    c === "netpayableamount" ||
    c === "netpayment"
  ) {
    return "netPayable";
  }
  return null;
}

function parseExcelNumber(
  raw: unknown
): { value: number; valid: boolean; rawStr: string } {
  if (raw === null || raw === undefined || raw === "") {
    return { value: 0, valid: true, rawStr: "" };
  }
  if (typeof raw === "number") {
    return {
      value: Number.isFinite(raw) ? raw : 0,
      valid: Number.isFinite(raw),
      rawStr: String(raw),
    };
  }
  const str = String(raw).replace(/,/g, "").trim();
  if (str === "" || str === "-") {
    return { value: 0, valid: true, rawStr: str };
  }
  const n = Number(str);
  return {
    value: Number.isFinite(n) ? n : 0,
    valid: Number.isFinite(n),
    rawStr: str,
  };
}

function parseExcelIdString(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? String(Math.trunc(raw)) : "";
  }
  return String(raw).trim();
}

function extractRateTripletFromHeader(
  header: string,
  fallback: { S: number; SS: number; US: number }
): { S: number; SS: number; US: number } {
  const sMatch = header.match(/S\s*-\s*([0-9]+(?:\.[0-9]+)?)/i);
  const ssMatch = header.match(/SS\s*-\s*([0-9]+(?:\.[0-9]+)?)/i);
  const usMatch = header.match(/US\s*-\s*([0-9]+(?:\.[0-9]+)?)/i);
  return {
    S: sMatch ? Number(sMatch[1]) : fallback.S,
    SS: ssMatch ? Number(ssMatch[1]) : fallback.SS,
    US: usMatch ? Number(usMatch[1]) : fallback.US,
  };
}

function extractFoodRateFromHeader(header: string, fallback = 40): number {
  const m = header.match(/ALL\s*-\s*([0-9]+(?:\.[0-9]+)?)/i);
  return m ? Number(m[1]) : fallback;
}

/**
 * Parses and validates the multi-sheet KHAN ENTERPRISE salary Excel workbook
 * (`KHAN1` + `KHAN2`). Never silently skips either sheet or overwrites duplicates.
 */
export function parseAndValidateSalaryWorkbook(params: {
  buffer: Buffer;
  fileName: string;
  salaryYear: number;
  salaryMonth: number;
  spOverrides?: Record<string, string>; // optional explicit Admin conflict resolution map: { "KHAN1:135": "NEW_SP" }
}): SalaryExcelValidationResult {
  const { buffer, fileName, salaryYear, salaryMonth, spOverrides = {} } = params;
  const workbook = XLSX.read(buffer, {
    type: "buffer",
    raw: true,
    cellFormula: false,
  });

  const worksheetNames = workbook.SheetNames || [];
  const blockingErrors: BlockingErrorItem[] = [];
  const formulaDiscrepancies: FormulaDiscrepancyItem[] = [];
  const warnings: string[] = [];
  const sheetSummaries: SheetValidationSummary[] = [];
  const rows: ParsedSalaryExcelRow[] = [];

  // Identify target worksheets (KHAN1 and KHAN2 are expected; preserve order)
  const targetSheetNames = worksheetNames.filter((n) =>
    ["KHAN1", "KHAN2"].includes(n.trim().toUpperCase())
  );

  const upperSheets = new Set(worksheetNames.map((n) => n.trim().toUpperCase()));
  if (!upperSheets.has("KHAN1")) {
    blockingErrors.push({
      sheetName: "WORKBOOK",
      excelRowNumber: 0,
      spNumber: "",
      employeeName: "",
      category: "MISSING_SHEET",
      message: 'Required worksheet "KHAN1" was not found in the workbook.',
    });
  }
  if (!upperSheets.has("KHAN2")) {
    blockingErrors.push({
      sheetName: "WORKBOOK",
      excelRowNumber: 0,
      spNumber: "",
      employeeName: "",
      category: "MISSING_SHEET",
      message: 'Required worksheet "KHAN2" was not found in the workbook.',
    });
  }

  const sheetsToProcess =
    targetSheetNames.length > 0 ? targetSheetNames : worksheetNames;

  let missingSpCount = 0;
  let missingNameCount = 0;
  let invalidSalaryCount = 0;

  for (const sheetName of sheetsToProcess) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;

    // Limit column scan safely to A..AB (col index 0..27) so stray XFD cells never blow up parsing
    const rawRef = sheet["!ref"];
    const decodedRange = rawRef
      ? XLSX.utils.decode_range(rawRef)
      : { s: { r: 0, c: 0 }, e: { r: 0, c: 27 } };
    const safeRange = {
      s: { r: decodedRange.s.r, c: 0 },
      e: { r: decodedRange.e.r, c: Math.min(decodedRange.e.c, 27) },
    };

    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: "",
      blankrows: true,
      range: safeRange,
    });

    // Find header row within first 10 rows
    let headerRowIdx = -1;
    let colMap: Partial<Record<PayrollColumnKey, number>> = {};
    let headerRowRaw: unknown[] = [];

    for (let i = 0; i < Math.min(matrix.length, 10); i++) {
      const candidate = matrix[i] || [];
      const found: Partial<Record<PayrollColumnKey, number>> = {};
      for (let c = 0; c < Math.min(candidate.length, 26); c++) {
        const key = matchPayrollColumn(candidate[c]);
        if (key && found[key] === undefined) {
          found[key] = c;
        }
      }
      if (
        found.spNumber !== undefined &&
        found.employeeName !== undefined &&
        found.grossPayment !== undefined
      ) {
        headerRowIdx = i;
        colMap = found;
        headerRowRaw = candidate;
        break;
      }
    }

    if (headerRowIdx < 0) {
      blockingErrors.push({
        sheetName,
        excelRowNumber: 0,
        spNumber: "",
        employeeName: "",
        category: "MISSING_COLUMNS",
        message: `Worksheet "${sheetName}" does not contain a recognized KHAN ENTERPRISE payroll header row.`,
      });
      continue;
    }

    const missingCols = REQUIRED_PAYROLL_COLUMNS.filter(
      (k) => colMap[k] === undefined
    );
    if (missingCols.length > 0) {
      blockingErrors.push({
        sheetName,
        excelRowNumber: headerRowIdx + 1,
        spNumber: "",
        employeeName: "",
        category: "MISSING_COLUMNS",
        message: `Worksheet "${sheetName}" is missing required payroll columns: ${missingCols.join(", ")}.`,
      });
      continue;
    }

    const attendBonusHeader = normalizeHeaderToken(
      headerRowRaw[colMap.attendBonus!]
    );
    const foodAllowHeader = normalizeHeaderToken(
      headerRowRaw[colMap.foodAllow!]
    );
    const otherAllowHeader = normalizeHeaderToken(
      headerRowRaw[colMap.otherAllow!]
    );

    const bonusRates = extractRateTripletFromHeader(attendBonusHeader, {
      S: 54,
      SS: 52,
      US: 50,
    });
    const foodRate = extractFoodRateFromHeader(foodAllowHeader, 40);
    const otherRates = extractRateTripletFromHeader(otherAllowHeader, {
      S: 111,
      SS: 105,
      US: 98,
    });

    let sheetEmpCount = 0;
    let sheetTotalDuty = 0;
    let sheetTotalOt = 0;
    let sheetTotalGross = 0;
    let sheetTotalDed = 0;
    let sheetTotalNet = 0;
    let sheetTotalRowNumber: number | null = null;
    let sheetTotalMatched: boolean | null = null;

    for (let r = headerRowIdx + 1; r < matrix.length; r++) {
      const rowArr = matrix[r] || [];
      const excelRowNumber = safeRange.s.r + r + 1;

      // Inspect only payroll columns A..Z (0..25)
      const payrollSlice = rowArr.slice(0, 26);
      const isCompletelyBlank = payrollSlice.every(
        (v) => v === null || v === undefined || String(v).trim() === ""
      );
      if (isCompletelyBlank) {
        continue;
      }

      const firstCellText = String(rowArr[colMap.serialNo ?? 0] ?? "")
        .trim()
        .toUpperCase();
      const spRawCell = String(rowArr[colMap.spNumber!] ?? "").trim();
      const nameRawCell = String(rowArr[colMap.employeeName!] ?? "").trim();

      // Detect TOTAL row and cross-check totals
      if (
        firstCellText.includes("TOTAL") ||
        (!spRawCell && !nameRawCell && firstCellText === "TOTAL")
      ) {
        sheetTotalRowNumber = excelRowNumber;
        const sheetGrossTotal = parseExcelNumber(rowArr[colMap.grossPayment!]).value;
        const sheetNetTotal = parseExcelNumber(rowArr[colMap.netPayable!]).value;
        const sheetDedTotal = parseExcelNumber(rowArr[colMap.totalDeduction!]).value;
        const sheetDutyTotal = parseExcelNumber(rowArr[colMap.dutyAttend!]).value;
        sheetTotalMatched =
          Math.abs(sheetGrossTotal - sheetTotalGross) < 1 &&
          Math.abs(sheetNetTotal - sheetTotalNet) < 1 &&
          Math.abs(sheetDedTotal - sheetTotalDed) < 1 &&
          Math.abs(sheetDutyTotal - sheetTotalDuty) < 0.01;
        if (!sheetTotalMatched) {
          warnings.push(
            `${sheetName} Row ${excelRowNumber} TOTAL row differs from summed employee rows (Sheet Gross ₹${sheetGrossTotal} vs Sum ₹${sheetTotalGross}, Sheet Net ₹${sheetNetTotal} vs Sum ₹${sheetTotalNet}).`
          );
        }
        // Stop scanning blank/footer rows after the TOTAL row
        break;
      }

      const rowKey = `${sheetName}:${excelRowNumber}`;
      const originalSpNumber = spRawCell.toUpperCase().replace(/\s+/g, "");
      const overriddenSp = spOverrides[rowKey]
        ? String(spOverrides[rowKey]).trim().toUpperCase().replace(/\s+/g, "")
        : "";
      const spNumber = overriddenSp || originalSpNumber;
      const employeeName = nameRawCell.replace(/\s+/g, " ").trim();
      const allowanceFlag = String(
        colMap.allowanceFlag !== undefined ? rowArr[colMap.allowanceFlag] : "YES"
      )
        .trim()
        .toUpperCase() || "YES";
      const uanNumber =
        colMap.uanNumber !== undefined
          ? parseExcelIdString(rowArr[colMap.uanNumber])
          : "";
      const esicNumber =
        colMap.esicNumber !== undefined
          ? parseExcelIdString(rowArr[colMap.esicNumber])
          : "";
      const serialNoParsed =
        colMap.serialNo !== undefined
          ? parseExcelNumber(rowArr[colMap.serialNo])
          : { value: 0, valid: true, rawStr: "" };
      const serialNo = serialNoParsed.rawStr
        ? Math.trunc(serialNoParsed.value)
        : null;

      const skillParsed = normalizeSkillMatrix(rowArr[colMap.skillMatrix!]);

      const rowErrors: string[] = [];
      const rowDiscrepancies: string[] = [];

      if (!spNumber) {
        missingSpCount++;
        const msg = `${sheetName} Row ${excelRowNumber}: Missing BIO METRIC CODE / SP Number.`;
        rowErrors.push(msg);
        blockingErrors.push({
          sheetName,
          excelRowNumber,
          spNumber: "",
          employeeName,
          category: "MISSING_SP",
          message: msg,
        });
      }

      if (!employeeName) {
        missingNameCount++;
        const msg = `${sheetName} Row ${excelRowNumber}: Missing Employee Name.`;
        rowErrors.push(msg);
        blockingErrors.push({
          sheetName,
          excelRowNumber,
          spNumber,
          employeeName: "",
          category: "MISSING_NAME",
          message: msg,
        });
      }

      if (!skillParsed) {
        const rawSkill = String(rowArr[colMap.skillMatrix!] ?? "").trim();
        const msg = `${sheetName} Row ${excelRowNumber} (${spNumber || "no SP"}): Invalid Skill Matrix "${rawSkill}". Expected SKILLED, SEMISKILLED, or UNSKILLED.`;
        rowErrors.push(msg);
        blockingErrors.push({
          sheetName,
          excelRowNumber,
          spNumber,
          employeeName,
          category: "INVALID_SKILL",
          message: msg,
        });
      }

      const numFields: Array<[PayrollColumnKey, string]> = [
        ["dutyAttend", "DUTY ATTEND"],
        ["otHours", "OT"],
        ["dailyRate", "DAILY RATE"],
        ["otRate", "OT RATE"],
        ["basicPayment", "BASIC PAYMENT"],
        ["otPayment", "OT PAYMENT"],
        ["attendBonus", "ATTEND BONUS"],
        ["foodAllow", "FOOD ALLOW"],
        ["otherAllow", "OTHER ALLOW"],
        ["leaveAmount", "LEAVE"],
        ["holidayAmount", "HOLIDAY"],
        ["extraAmount", "EXTRA"],
        ["grossPayment", "GROSS PAYMENT"],
        ["pfAmount", "P.F.-12%"],
        ["esicAmount", "ESIC-0.75%"],
        ["ptaxAmount", "P-TAX"],
        ["advanceAmount", "ADVANCE"],
        ["totalDeduction", "TOTAL DEDUCTION"],
        ["netPayable", "PAYABLE NET PAYMENT"],
      ];

      const nums: Record<string, number> = {};
      let hasInvalidSalary = false;
      for (const [k, label] of numFields) {
        const parsed = parseExcelNumber(rowArr[colMap[k]!]);
        nums[k] = parsed.value;
        if (!parsed.valid || parsed.value < 0) {
          hasInvalidSalary = true;
          const msg = `${sheetName} Row ${excelRowNumber} (${spNumber || employeeName}): Invalid ${label} value "${parsed.rawStr}".`;
          rowErrors.push(msg);
          blockingErrors.push({
            sheetName,
            excelRowNumber,
            spNumber,
            employeeName,
            category: "INVALID_SALARY",
            message: msg,
          });
        }
      }
      if (hasInvalidSalary) {
        invalidSalaryCount++;
      }

      // Formula cross-checks (reported transparently; uploaded values are preserved verbatim!)
      if (!hasInvalidSalary && skillParsed) {
        const expBasic = excelRound(nums.dutyAttend * nums.dailyRate);
        const expOtRate = excelRound(nums.dailyRate / 4);
        const expOtPay = excelRound(nums.otHours * nums.otRate);
        const bRate =
          skillParsed === "SKILLED"
            ? bonusRates.S
            : skillParsed === "UNSKILLED"
              ? bonusRates.US
              : bonusRates.SS;
        const oRate =
          skillParsed === "SKILLED"
            ? otherRates.S
            : skillParsed === "UNSKILLED"
              ? otherRates.US
              : otherRates.SS;

        const expBonus = excelRound(nums.dutyAttend * bRate);
        const expFood = excelRound(nums.dutyAttend * foodRate);
        const expOther = excelRound(nums.dutyAttend * oRate);
        const expGross = excelRound(
          nums.basicPayment +
            nums.otPayment +
            nums.attendBonus +
            nums.foodAllow +
            nums.otherAllow +
            nums.leaveAmount +
            nums.holidayAmount +
            nums.extraAmount
        );
        const expPf = excelRound(nums.basicPayment * 0.12);
        const expEsic = excelRoundUp(nums.grossPayment * 0.0075);
        const expPTax = calculateExcelPTax(nums.grossPayment);
        const expTotDed = excelRound(
          nums.pfAmount + nums.esicAmount + nums.ptaxAmount + nums.advanceAmount
        );
        const expNet = excelRound(nums.grossPayment - nums.totalDeduction);

        const checks: Array<[string, number, number]> = [
          ["OT RATE", nums.otRate, expOtRate],
          ["BASIC PAYMENT", nums.basicPayment, expBasic],
          ["OT PAYMENT", nums.otPayment, expOtPay],
          ["ATTEND BONUS", nums.attendBonus, expBonus],
          ["FOOD ALLOW", nums.foodAllow, expFood],
          ["OTHER ALLOW", nums.otherAllow, expOther],
          ["GROSS PAYMENT", nums.grossPayment, expGross],
          ["P.F.-12%", nums.pfAmount, expPf],
          ["ESIC-0.75%", nums.esicAmount, expEsic],
          ["P-TAX", nums.ptaxAmount, expPTax],
          ["TOTAL DEDUCTION", nums.totalDeduction, expTotDed],
          ["PAYABLE NET PAYMENT", nums.netPayable, expNet],
        ];

        for (const [field, actual, expected] of checks) {
          if (Math.abs(actual - expected) > 0.01) {
            const detail = `${sheetName} Row ${excelRowNumber} (${spNumber} · ${employeeName}): ${field} is ₹${actual} in sheet vs formula ₹${expected} (original sheet value will be preserved).`;
            rowDiscrepancies.push(detail);
            formulaDiscrepancies.push({
              sheetName,
              excelRowNumber,
              spNumber,
              employeeName,
              field,
              sheetValue: actual,
              expectedValue: expected,
              detail,
            });
          }
        }
      }

      sheetEmpCount++;
      sheetTotalDuty += nums.dutyAttend;
      sheetTotalOt += nums.otHours;
      sheetTotalGross += nums.grossPayment;
      sheetTotalDed += nums.totalDeduction;
      sheetTotalNet += nums.netPayable;

      rows.push({
        rowKey,
        sheetName,
        excelRowNumber,
        serialNo,
        spNumber,
        originalSpNumber,
        employeeName,
        allowanceFlag,
        uanNumber,
        esicNumber,
        skillMatrix: skillParsed || "",
        dutyAttend: nums.dutyAttend,
        otHours: nums.otHours,
        dailyRate: nums.dailyRate,
        otRate: nums.otRate,
        basicPayment: nums.basicPayment,
        otPayment: nums.otPayment,
        attendBonus: nums.attendBonus,
        foodAllow: nums.foodAllow,
        otherAllow: nums.otherAllow,
        leaveAmount: nums.leaveAmount,
        holidayAmount: nums.holidayAmount,
        extraAmount: nums.extraAmount,
        grossPayment: nums.grossPayment,
        pfAmount: nums.pfAmount,
        esicAmount: nums.esicAmount,
        ptaxAmount: nums.ptaxAmount,
        advanceAmount: nums.advanceAmount,
        totalDeduction: nums.totalDeduction,
        netPayable: nums.netPayable,
        attendBonusHeader,
        foodAllowHeader,
        otherAllowHeader,
        status:
          rowErrors.length > 0
            ? "ERROR"
            : rowDiscrepancies.length > 0
              ? "WARNING"
              : "VALID",
        errors: rowErrors,
        discrepancies: rowDiscrepancies,
      });
    }

    sheetSummaries.push({
      sheetName,
      headerRowNumber: headerRowIdx + 1,
      employeeCount: sheetEmpCount,
      validCount: 0, // populated after duplicate check
      errorCount: 0,
      duplicateCount: 0,
      warningCount: 0,
      totalDuty: sheetTotalDuty,
      totalOt: sheetTotalOt,
      totalGross: sheetTotalGross,
      totalDeduction: sheetTotalDed,
      totalNet: sheetTotalNet,
      sheetTotalRowNumber,
      sheetTotalMatched,
    });
  }

  // Mandatory Duplicate SP Number detection across BOTH KHAN1 & KHAN2
  const bySp = new Map<string, ParsedSalaryExcelRow[]>();
  for (const row of rows) {
    if (!row.spNumber) continue;
    const list = bySp.get(row.spNumber) || [];
    list.push(row);
    bySp.set(row.spNumber, list);
  }

  const duplicateConflicts: DuplicateSpConflict[] = [];
  for (const [spNumber, group] of bySp.entries()) {
    if (group.length > 1) {
      duplicateConflicts.push({
        spNumber,
        occurrences: group.map((g) => ({
          rowKey: g.rowKey,
          sheetName: g.sheetName,
          excelRowNumber: g.excelRowNumber,
          serialNo: g.serialNo,
          employeeName: g.employeeName,
          uanNumber: g.uanNumber,
          esicNumber: g.esicNumber,
          skillMatrix: g.skillMatrix,
          dutyAttend: g.dutyAttend,
          grossPayment: g.grossPayment,
          netPayable: g.netPayable,
        })),
      });

      const locations = group
        .map((g) => `${g.sheetName} Row ${g.excelRowNumber} (${g.employeeName})`)
        .join(" vs ");

      for (const g of group) {
        g.status = "DUPLICATE";
        const msg = `Duplicate SP Number ${spNumber}: ${locations}. Resolve before importing.`;
        g.errors.push(msg);
        blockingErrors.push({
          sheetName: g.sheetName,
          excelRowNumber: g.excelRowNumber,
          spNumber,
          employeeName: g.employeeName,
          category: "DUPLICATE_SP",
          message: msg,
        });
      }
    }
  }

  // Finalize per-sheet counts
  const summaryBySheet = new Map(sheetSummaries.map((s) => [s.sheetName, s]));
  let validRecords = 0;
  for (const row of rows) {
    const s = summaryBySheet.get(row.sheetName);
    if (!s) continue;
    if (row.status === "DUPLICATE") {
      s.duplicateCount++;
    } else if (row.status === "ERROR") {
      s.errorCount++;
    } else if (row.status === "WARNING") {
      s.warningCount++;
      s.validCount++;
      validRecords++;
    } else {
      s.validCount++;
      validRecords++;
    }
  }

  const duplicateSpCount = duplicateConflicts.length;
  const blockingErrorCount = blockingErrors.length;
  const canConfirmImport =
    rows.length > 0 && blockingErrorCount === 0 && duplicateSpCount === 0;

  return {
    fileName,
    salaryYear,
    salaryMonth,
    monthDisplay: formatMonthYearDisplay(salaryYear, salaryMonth),
    worksheetNames: sheetsToProcess,
    sheetSummaries,
    totalRecords: rows.length,
    validRecords,
    blockingErrorCount,
    duplicateSpCount,
    missingSpCount,
    missingNameCount,
    invalidSalaryCount,
    formulaDiscrepancyCount: formulaDiscrepancies.length,
    canConfirmImport,
    blockingErrors,
    duplicateConflicts,
    formulaDiscrepancies,
    warnings,
    rows,
  };
}
