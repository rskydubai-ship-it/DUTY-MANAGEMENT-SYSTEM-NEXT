import * as XLSX from "xlsx";

export const PROFILE_DETAILS_REQUIRED_SHEET = "Sheet1";

export type JntvtiResultValue = "PASS" | "FAIL" | "NOT DONE" | null;

export interface ParsedProfileDetailRow {
  rowNumber: number;
  spNumber: string;
  excelEmployeeName: string;
  dobIso: string; // YYYY-MM-DD
  dobDisplay: string; // DD-MM-YYYY
  dojIso: string; // YYYY-MM-DD
  dojDisplay: string; // DD-MM-YYYY
  jntvtiResult: JntvtiResultValue;
}

export interface ProfileDetailsRowError {
  rowNumber: number;
  spNumber: string;
  field: string;
  message: string;
}

export interface ProfileDetailsDuplicateItem {
  spNumber: string;
  firstRow: number;
  duplicateRow: number;
}

export interface ProfileDetailsUnknownSpItem {
  rowNumber: number;
  spNumber: string;
  excelEmployeeName: string;
}

export interface ProfileDetailsValidationReport {
  valid: boolean;
  fileName: string;
  sheetName: string;
  totalRecords: number;
  validRecords: number;
  invalidRecords: number;
  emptyRowsSkipped: number;
  headerErrors: string[];
  duplicateSpNumbers: ProfileDetailsDuplicateItem[];
  unknownSpNumbers: ProfileDetailsUnknownSpItem[];
  rowErrors: ProfileDetailsRowError[];
  matchedRows: Array<
    ParsedProfileDetailRow & {
      employeeId: number;
      masterFullName: string;
    }
  >;
}

export function formatIsoToDDMMYYYY(isoDate: string | null | undefined): string {
  const clean = String(isoDate || "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!m) return clean;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function isValidYmd(year: number, month: number, day: number): boolean {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1940 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function toIsoYmd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Parses an Excel date cell into strict ISO YYYY-MM-DD without timezone drift.
 * Supports:
 *  - Excel numeric serial dates (via XLSX.SSF.parse_date_code)
 *  - Date instances (UTC date parts)
 *  - DD-MM-YYYY / DD/MM/YYYY / YYYY-MM-DD strings
 */
export function parseExcelDateCell(
  cell: XLSX.CellObject | undefined
): { ok: true; iso: string; display: string } | { ok: false; error: string } {
  if (!cell || cell.v === null || cell.v === undefined || cell.v === "") {
    return { ok: false, error: "Date value is missing." };
  }

  // 1. Real Excel date serial number (e.g. 38338 -> 2004-12-17)
  if (typeof cell.v === "number" && Number.isFinite(cell.v)) {
    // Reject absurd numbers that aren't valid Excel calendar dates (~1940..2100 -> 14611..73415)
    if (cell.v < 14611 || cell.v > 73415) {
      return {
        ok: false,
        error: `Numeric value "${cell.v}" is outside valid calendar date range.`,
      };
    }
    const parsed = XLSX.SSF.parse_date_code(cell.v);
    if (!parsed || !isValidYmd(parsed.y, parsed.m, parsed.d)) {
      return {
        ok: false,
        error: `Invalid Excel date serial "${cell.v}".`,
      };
    }
    const iso = toIsoYmd(parsed.y, parsed.m, parsed.d);
    return { ok: true, iso, display: formatIsoToDDMMYYYY(iso) };
  }

  // 2. Native Date instance
  if (cell.v instanceof Date && !Number.isNaN(cell.v.getTime())) {
    const y = cell.v.getUTCFullYear();
    const m = cell.v.getUTCMonth() + 1;
    const d = cell.v.getUTCDate();
    if (!isValidYmd(y, m, d)) {
      return { ok: false, error: "Date value is outside valid range." };
    }
    const iso = toIsoYmd(y, m, d);
    return { ok: true, iso, display: formatIsoToDDMMYYYY(iso) };
  }

  // 3. String date values (DD-MM-YYYY, DD/MM/YYYY, YYYY-MM-DD, YYYY/MM/DD)
  const raw = String(cell.v).trim();
  if (!raw) {
    return { ok: false, error: "Date value is missing." };
  }

  // ISO YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(raw);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10);
    const d = parseInt(isoMatch[3], 10);
    if (!isValidYmd(y, m, d)) {
      return { ok: false, error: `Invalid calendar date "${raw}".` };
    }
    const iso = toIsoYmd(y, m, d);
    return { ok: true, iso, display: formatIsoToDDMMYYYY(iso) };
  }

  // Indian DD-MM-YYYY or DD/MM/YYYY
  const dmyMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(raw);
  if (dmyMatch) {
    const d = parseInt(dmyMatch[1], 10);
    const m = parseInt(dmyMatch[2], 10);
    const y = parseInt(dmyMatch[3], 10);
    if (!isValidYmd(y, m, d)) {
      return { ok: false, error: `Invalid calendar date "${raw}" (expected DD-MM-YYYY).` };
    }
    const iso = toIsoYmd(y, m, d);
    return { ok: true, iso, display: formatIsoToDDMMYYYY(iso) };
  }

  return {
    ok: false,
    error: `Unsupported date format "${raw}" (expected Excel date cell or DD-MM-YYYY).`,
  };
}

export function normalizeJntvtiResult(
  rawValue: unknown
): { ok: true; value: JntvtiResultValue } | { ok: false; error: string } {
  const cleaned = String(rawValue ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");
  if (!cleaned) {
    return { ok: true, value: null };
  }
  if (cleaned === "PASS" || cleaned === "FAIL" || cleaned === "NOT DONE") {
    return { ok: true, value: cleaned };
  }
  return {
    ok: false,
    error: `Unsupported JNTVTI RESULT "${String(rawValue).trim()}" (allowed: PASS, FAIL, NOT DONE, or blank).`,
  };
}

function normalizeHeaderKey(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");
}

function compactHeaderKey(raw: unknown): string {
  return String(raw ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

type RequiredColKey = "spNumber" | "employeeName" | "dob" | "doj" | "jntvtiResult";

function identifyRequiredHeader(raw: unknown): RequiredColKey | null {
  const norm = normalizeHeaderKey(raw);
  const compact = compactHeaderKey(raw);
  if (!compact) return null;

  if (
    norm === "EMPLOYEE_CODE/SP_NO" ||
    compact === "employeecodespno" ||
    compact === "spno" ||
    compact === "spnumber"
  ) {
    return "spNumber";
  }
  if (norm === "EMPLOYEE_NAME" || compact === "employeename") {
    return "employeeName";
  }
  if (norm === "DOB(DD-MM-YYYY)" || compact === "dobddmmyyyy" || compact === "dob") {
    return "dob";
  }
  if (norm === "DOJ(DD-MM-YYYY)" || compact === "dojddmmyyyy" || compact === "doj") {
    return "doj";
  }
  if (norm === "JNTVTI RESULT" || compact === "jntvtiresult") {
    return "jntvtiResult";
  }
  return null;
}

export interface MasterEmployeeLookupEntry {
  id: number;
  spNumber: string;
  fullName: string;
}

/**
 * Parses and fully validates an Employee Profile Details Excel (.xlsx) buffer
 * against the existing Employee Master Database.
 */
export function parseAndValidateProfileDetailsWorkbook(params: {
  buffer: Buffer;
  fileName: string;
  masterEmployees: readonly MasterEmployeeLookupEntry[];
}): ProfileDetailsValidationReport {
  const { buffer, fileName, masterEmployees } = params;
  const headerErrors: string[] = [];
  const duplicateSpNumbers: ProfileDetailsDuplicateItem[] = [];
  const unknownSpNumbers: ProfileDetailsUnknownSpItem[] = [];
  const rowErrors: ProfileDetailsRowError[] = [];
  const matchedRows: ProfileDetailsValidationReport["matchedRows"] = [];

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, {
      type: "buffer",
      cellDates: false,
      cellFormula: false,
      cellNF: true,
    });
  } catch {
    return {
      valid: false,
      fileName,
      sheetName: PROFILE_DETAILS_REQUIRED_SHEET,
      totalRecords: 0,
      validRecords: 0,
      invalidRecords: 0,
      emptyRowsSkipped: 0,
      headerErrors: ["Unable to read Excel workbook. Ensure the file is a valid .xlsx file."],
      duplicateSpNumbers,
      unknownSpNumbers,
      rowErrors,
      matchedRows,
    };
  }

  const sheetName = workbook.SheetNames.find(
    (s) => s.trim().toLowerCase() === PROFILE_DETAILS_REQUIRED_SHEET.toLowerCase()
  );

  if (!sheetName) {
    return {
      valid: false,
      fileName,
      sheetName: PROFILE_DETAILS_REQUIRED_SHEET,
      totalRecords: 0,
      validRecords: 0,
      invalidRecords: 0,
      emptyRowsSkipped: 0,
      headerErrors: [
        `Required worksheet "${PROFILE_DETAILS_REQUIRED_SHEET}" was not found. Found sheet(s): ${
          workbook.SheetNames.join(", ") || "none"
        }.`,
      ],
      duplicateSpNumbers,
      unknownSpNumbers,
      rowErrors,
      matchedRows,
    };
  }

  const sheet = workbook.Sheets[sheetName];
  const ref = sheet?.["!ref"];
  if (!sheet || !ref) {
    return {
      valid: false,
      fileName,
      sheetName,
      totalRecords: 0,
      validRecords: 0,
      invalidRecords: 0,
      emptyRowsSkipped: 0,
      headerErrors: [`Worksheet "${sheetName}" is empty.`],
      duplicateSpNumbers,
      unknownSpNumbers,
      rowErrors,
      matchedRows,
    };
  }

  const range = XLSX.utils.decode_range(ref);
  const colIndex: Partial<Record<RequiredColKey, number>> = {};

  for (let c = range.s.c; c <= range.e.c; c++) {
    const cell = sheet[XLSX.utils.encode_cell({ r: range.s.r, c })];
    const key = identifyRequiredHeader(cell?.v);
    if (key && colIndex[key] === undefined) {
      colIndex[key] = c;
    }
  }

  const requiredLabels: Array<{ key: RequiredColKey; label: string }> = [
    { key: "spNumber", label: "Employee_Code/SP_NO" },
    { key: "employeeName", label: "Employee_Name" },
    { key: "dob", label: "DOB(DD-MM-YYYY)" },
    { key: "doj", label: "DOJ(DD-MM-YYYY)" },
    { key: "jntvtiResult", label: "JNTVTI RESULT" },
  ];

  for (const req of requiredLabels) {
    if (colIndex[req.key] === undefined) {
      headerErrors.push(
        `Missing required column header "${req.label}" in worksheet "${sheetName}".`
      );
    }
  }

  if (headerErrors.length > 0) {
    return {
      valid: false,
      fileName,
      sheetName,
      totalRecords: 0,
      validRecords: 0,
      invalidRecords: 0,
      emptyRowsSkipped: 0,
      headerErrors,
      duplicateSpNumbers,
      unknownSpNumbers,
      rowErrors,
      matchedRows,
    };
  }

  const masterBySp = new Map<string, MasterEmployeeLookupEntry>();
  for (const emp of masterEmployees) {
    masterBySp.set(emp.spNumber.trim().toUpperCase(), emp);
  }

  const spCol = colIndex.spNumber!;
  const nameCol = colIndex.employeeName!;
  const dobCol = colIndex.dob!;
  const dojCol = colIndex.doj!;
  const jntvtiCol = colIndex.jntvtiResult!;
  const checkedCols = [spCol, nameCol, dobCol, dojCol, jntvtiCol];

  const seenSpFirstRow = new Map<string, number>();
  let totalRecords = 0;
  let emptyRowsSkipped = 0;
  const invalidRowNumbers = new Set<number>();

  for (let r = range.s.r + 1; r <= range.e.r; r++) {
    const excelRowNum = r + 1;
    const isRowCompletelyEmpty = checkedCols.every((c) => {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })];
      return !cell || String(cell.v ?? "").trim() === "";
    });

    if (isRowCompletelyEmpty) {
      emptyRowsSkipped++;
      continue;
    }

    totalRecords++;

    const spCell = sheet[XLSX.utils.encode_cell({ r, c: spCol })];
    const nameCell = sheet[XLSX.utils.encode_cell({ r, c: nameCol })];
    const dobCell = sheet[XLSX.utils.encode_cell({ r, c: dobCol })];
    const dojCell = sheet[XLSX.utils.encode_cell({ r, c: dojCol })];
    const jntvtiCell = sheet[XLSX.utils.encode_cell({ r, c: jntvtiCol })];

    const rawSp = String(spCell?.v ?? "").trim().toUpperCase();
    const excelEmployeeName = String(nameCell?.v ?? "").trim();

    let rowHasError = false;

    if (!rawSp) {
      rowHasError = true;
      rowErrors.push({
        rowNumber: excelRowNum,
        spNumber: "(MISSING)",
        field: "Employee_Code/SP_NO",
        message: "SP Number is missing.",
      });
    } else if (!/^[A-Z0-9_-]{4,32}$/.test(rawSp)) {
      rowHasError = true;
      rowErrors.push({
        rowNumber: excelRowNum,
        spNumber: rawSp,
        field: "Employee_Code/SP_NO",
        message: `Invalid SP Number format "${rawSp}".`,
      });
    } else {
      const firstSeen = seenSpFirstRow.get(rawSp);
      if (firstSeen !== undefined) {
        rowHasError = true;
        duplicateSpNumbers.push({
          spNumber: rawSp,
          firstRow: firstSeen,
          duplicateRow: excelRowNum,
        });
        rowErrors.push({
          rowNumber: excelRowNum,
          spNumber: rawSp,
          field: "Employee_Code/SP_NO",
          message: `Duplicate SP Number "${rawSp}" (already listed on Row ${firstSeen}).`,
        });
      } else {
        seenSpFirstRow.set(rawSp, excelRowNum);
      }
    }

    const masterEmp = rawSp ? masterBySp.get(rawSp) : undefined;
    if (rawSp && /^[A-Z0-9_-]{4,32}$/.test(rawSp) && !masterEmp) {
      rowHasError = true;
      unknownSpNumbers.push({
        rowNumber: excelRowNum,
        spNumber: rawSp,
        excelEmployeeName,
      });
      rowErrors.push({
        rowNumber: excelRowNum,
        spNumber: rawSp,
        field: "Employee_Code/SP_NO",
        message: `SP Number "${rawSp}" was not found in the Employee Master database.`,
      });
    }

    const dobParsed = parseExcelDateCell(dobCell);
    if (!dobParsed.ok) {
      rowHasError = true;
      rowErrors.push({
        rowNumber: excelRowNum,
        spNumber: rawSp || "(MISSING)",
        field: "DOB(DD-MM-YYYY)",
        message: dobParsed.error,
      });
    }

    const dojParsed = parseExcelDateCell(dojCell);
    if (!dojParsed.ok) {
      rowHasError = true;
      rowErrors.push({
        rowNumber: excelRowNum,
        spNumber: rawSp || "(MISSING)",
        field: "DOJ(DD-MM-YYYY)",
        message: dojParsed.error,
      });
    }

    const jntvtiParsed = normalizeJntvtiResult(jntvtiCell?.v);
    if (!jntvtiParsed.ok) {
      rowHasError = true;
      rowErrors.push({
        rowNumber: excelRowNum,
        spNumber: rawSp || "(MISSING)",
        field: "JNTVTI RESULT",
        message: jntvtiParsed.error,
      });
    }

    if (rowHasError) {
      invalidRowNumbers.add(excelRowNum);
      continue;
    }

    if (masterEmp && dobParsed.ok && dojParsed.ok && jntvtiParsed.ok) {
      matchedRows.push({
        rowNumber: excelRowNum,
        employeeId: masterEmp.id,
        spNumber: masterEmp.spNumber,
        masterFullName: masterEmp.fullName,
        excelEmployeeName: excelEmployeeName || masterEmp.fullName,
        dobIso: dobParsed.iso,
        dobDisplay: dobParsed.display,
        dojIso: dojParsed.iso,
        dojDisplay: dojParsed.display,
        jntvtiResult: jntvtiParsed.value,
      });
    }
  }

  if (totalRecords === 0) {
    headerErrors.push(
      `No employee data rows were found in worksheet "${sheetName}".`
    );
  }

  const invalidRecords = invalidRowNumbers.size;
  const validRecords = matchedRows.length;
  const valid =
    headerErrors.length === 0 &&
    totalRecords > 0 &&
    invalidRecords === 0 &&
    duplicateSpNumbers.length === 0 &&
    unknownSpNumbers.length === 0 &&
    validRecords === totalRecords;

  return {
    valid,
    fileName,
    sheetName,
    totalRecords,
    validRecords,
    invalidRecords,
    emptyRowsSkipped,
    headerErrors,
    duplicateSpNumbers,
    unknownSpNumbers,
    rowErrors,
    matchedRows,
  };
}
