import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { db } from "@/db";
import { employees } from "@/db/schema";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/duty-utils";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 2000;

const HEADER_ALIASES: Record<string, string[]> = {
  spNumber: [
    "safetypassno",
    "safetypassnumber",
    "safetypass",
    "spnumber",
    "spno",
    "sp",
    "employeeno",
    "employeeid",
  ],
  fullName: [
    "empname",
    "employeename",
    "employeefullname",
    "fullname",
    "name",
    "employee",
  ],
  department: ["department", "dept", "division", "unit"],
  designation: ["designation", "role", "position", "jobtitle", "grade"],
  phoneNumber: ["phonenumber", "phone", "mobile", "mobileno", "contact"],
  defaultShift: ["defaultshift", "shift", "shiftcode", "assignedshift"],
};

const normalizeHeader = (v: unknown) =>
  String(v ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const cellText = (v: unknown) =>
  v === null || v === undefined ? "" : String(v).trim();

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

    const form = await req.formData();
    const file = form.get("file");
    if (!file || typeof file === "string") {
      return NextResponse.json(
        { error: "Please upload an .xlsx Excel workbook." },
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
        { error: "Workbook exceeds maximum 5 MB limit." },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      return NextResponse.json(
        { error: "Invalid .xlsx file format." },
        { status: 400 }
      );
    }

    const workbook = XLSX.read(buffer, { type: "buffer" });
    let matchedSheet = "";
    let matrix: unknown[][] = [];
    let headerRowIdx = -1;
    let columnOf: Partial<Record<keyof typeof HEADER_ALIASES, number>> = {};

    for (const name of workbook.SheetNames) {
      const sheet = workbook.Sheets[name];
      if (!sheet) continue;
      const m = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        raw: false,
        defval: "",
        blankrows: true,
      });
      for (let i = 0; i < Math.min(m.length, 10); i++) {
        const hdr = (m[i] || []).map(normalizeHeader);
        const cols: typeof columnOf = {};
        for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
          const idx = hdr.findIndex((h) => aliases.includes(h));
          if (idx >= 0) cols[field as keyof typeof HEADER_ALIASES] = idx;
        }
        if (
          cols.spNumber !== undefined &&
          cols.fullName !== undefined &&
          cols.designation !== undefined
        ) {
          matchedSheet = name;
          matrix = m;
          headerRowIdx = i;
          columnOf = cols;
          break;
        }
      }
      if (matchedSheet) break;
    }

    if (!matchedSheet) {
      return NextResponse.json(
        {
          error:
            "Could not find required columns: SP Number (SAFETYPASSNO), Employee Name (EMPNAME), and Designation.",
        },
        { status: 400 }
      );
    }

    const existing = await db.select().from(employees);
    const existingBySp = new Map(existing.map((e) => [e.spNumber, e]));
    const seen = new Set<string>();

    const rows = [];
    let validCount = 0;
    let invalidCount = 0;
    let duplicateCount = 0;
    let alreadyExistsCount = 0;

    for (
      let r = headerRowIdx + 1;
      r < matrix.length && rows.length < MAX_ROWS;
      r++
    ) {
      const raw = matrix[r] || [];
      if (raw.every((c) => cellText(c) === "")) continue;

      const get = (f: keyof typeof HEADER_ALIASES) =>
        columnOf[f] === undefined ? "" : cellText(raw[columnOf[f] as number]);

      const spNumber = get("spNumber").toUpperCase().replace(/\s+/g, "");
      const fullName = get("fullName");
      const department = get("department");
      const designation = get("designation");
      const phoneNumber = get("phoneNumber").replace(/[^\d]/g, "");
      const defaultShift = get("defaultShift").toUpperCase();

      const issues: string[] = [];
      if (!spNumber) issues.push("Missing SP Number");
      if (!fullName) issues.push("Missing Name");
      if (!designation) issues.push("Missing Designation");

      let status: "VALID" | "INVALID" | "DUPLICATE" | "ALREADY EXISTS" = "VALID";
      const dbEmp = spNumber ? existingBySp.get(spNumber) : undefined;

      if (issues.length > 0) {
        status = "INVALID";
        invalidCount++;
      } else if (seen.has(spNumber)) {
        status = "DUPLICATE";
        duplicateCount++;
        issues.push("Duplicate SP Number in workbook");
      } else if (dbEmp && dbEmp.isMasterActive) {
        status = "ALREADY EXISTS";
        alreadyExistsCount++;
        issues.push(`Already exists (${dbEmp.fullName})`);
      } else {
        seen.add(spNumber);
        validCount++;
      }

      rows.push({
        rowNumber: r + 1,
        spNumber,
        fullName,
        department,
        designation,
        phoneNumber,
        defaultShift: ["A", "B", "C", "G"].includes(defaultShift)
          ? defaultShift
          : "",
        status,
        issues,
      });
    }

    return NextResponse.json({
      fileName: file.name,
      sheetName: matchedSheet,
      totalRows: rows.length,
      validCount,
      invalidCount,
      duplicateCount,
      alreadyExistsCount,
      rows,
    });
  } catch (error) {
    console.error("[Admin Excel] Error:", error);
    return NextResponse.json(
      { error: "Failed to parse Excel workbook." },
      { status: 500 }
    );
  }
}
