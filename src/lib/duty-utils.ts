import crypto from "crypto";

export const SESSION_COOKIE = "dms_session";

let devEphemeralSecret: string | null = null;

function getAuthSecret(): string {
  const envSecret = process.env.AUTH_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "AUTH_SECRET environment variable must be set (minimum 16 characters) in production."
    );
  }
  if (!devEphemeralSecret) {
    devEphemeralSecret = crypto.randomBytes(32).toString("hex");
  }
  return devEphemeralSecret;
}

export interface ShiftDefinition {
  code: string;
  name: string;
  timing: string;
  shortTiming: string;
  isOvernight: boolean;
  hex: string;
}

export const SHIFT_DEFINITIONS: Record<string, ShiftDefinition> = {
  A: {
    code: "A",
    name: "Shift A (Morning)",
    timing: "06:00 AM – 02:00 PM",
    shortTiming: "06:00–14:00",
    isOvernight: false,
    hex: "#0EA5E9",
  },
  B: {
    code: "B",
    name: "Shift B (Afternoon)",
    timing: "02:00 PM – 10:00 PM",
    shortTiming: "14:00–22:00",
    isOvernight: false,
    hex: "#8B5CF6",
  },
  C: {
    code: "C",
    name: "Shift C (Night · Overnight)",
    timing: "10:00 PM – 06:00 AM (Next Day)",
    shortTiming: "22:00–06:00",
    isOvernight: true,
    hex: "#4F46E5",
  },
  G: {
    code: "G",
    name: "Shift G (General)",
    timing: "09:00 AM – 05:00 PM",
    shortTiming: "09:00–17:00",
    isOvernight: false,
    hex: "#14B8A6",
  },
  OFF: {
    code: "OFF",
    name: "Weekly / Scheduled OFF",
    timing: "----",
    shortTiming: "OFF",
    isOvernight: false,
    hex: "#EF4444",
  },
  LEAVE: {
    code: "LEAVE",
    name: "Authorized Leave",
    timing: "------",
    shortTiming: "LEAVE",
    isOvernight: false,
    hex: "#F59E0B",
  },
};

export const WORK_SHIFT_CODES = ["A", "B", "C", "G"] as const;
export type WorkShiftCode = (typeof WORK_SHIFT_CODES)[number];

export interface WorkShiftScheduleSpec {
  code: WorkShiftCode;
  label: string;
  startHour24: string;
  endHour24: string;
  startTime: string;
  endTime: string;
  endNextDay: boolean;
  timing: string;
}

export const WORK_SHIFT_SCHEDULES: Record<WorkShiftCode, WorkShiftScheduleSpec> = {
  A: {
    code: "A",
    label: "Shift A (06:00 AM – 02:00 PM)",
    startHour24: "06:00:00",
    endHour24: "14:00:00",
    startTime: "06:00 AM",
    endTime: "02:00 PM",
    endNextDay: false,
    timing: "06:00 AM – 02:00 PM",
  },
  B: {
    code: "B",
    label: "Shift B (02:00 PM – 10:00 PM)",
    startHour24: "14:00:00",
    endHour24: "22:00:00",
    startTime: "02:00 PM",
    endTime: "10:00 PM",
    endNextDay: false,
    timing: "02:00 PM – 10:00 PM",
  },
  C: {
    code: "C",
    label: "Shift C (10:00 PM – 06:00 AM Next Day)",
    startHour24: "22:00:00",
    endHour24: "06:00:00",
    startTime: "10:00 PM",
    endTime: "06:00 AM",
    endNextDay: true,
    timing: "10:00 PM – 06:00 AM (Next Day)",
  },
  G: {
    code: "G",
    label: "Shift G (09:00 AM – 05:00 PM)",
    startHour24: "09:00:00",
    endHour24: "17:00:00",
    startTime: "09:00 AM",
    endTime: "05:00 PM",
    endNextDay: false,
    timing: "09:00 AM – 05:00 PM",
  },
};

export function isWorkShiftCode(value: string): value is WorkShiftCode {
  return value === "A" || value === "B" || value === "C" || value === "G";
}

/**
 * Deterministically formats a Date into `hh:mm AM/PM` in Asia/Kolkata (IST, UTC+05:30).
 */
export function formatIstTime12h(date: Date): string {
  const istMs = date.getTime() + 330 * 60_000;
  const d = new Date(istMs);
  const h24 = d.getUTCHours();
  const min = d.getUTCMinutes();
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, "0")}:${String(min).padStart(2, "0")} ${period}`;
}

export interface EffectiveDutyInResult {
  shiftCode: WorkShiftCode;
  scheduledStartTime: string;
  scheduledEndTime: string;
  scheduledTiming: string;
  actualPunchInAt: Date;
  actualPunchInDisplay: string;
  attendanceStartAt: Date;
  effectiveDutyInTime: string;
  wasAdjustedToShiftStart: boolean;
}

/**
 * Rule: Attendance Start Time = Later of (Actual Punch IN Time, Scheduled Shift Start Time).
 * Preserves BOTH `actualPunchInAt` (audit) and `attendanceStartAt` (effective attendance/display).
 */
export function computeEffectiveAttendanceStart(params: {
  shiftCode: WorkShiftCode;
  dutyDate: string; // YYYY-MM-DD in IST
  actualPunchInDate: Date;
}): EffectiveDutyInResult {
  const spec = WORK_SHIFT_SCHEDULES[params.shiftCode];
  const scheduledStartAt = new Date(
    `${params.dutyDate}T${spec.startHour24}+05:30`
  );
  const actualMin = Math.floor(params.actualPunchInDate.getTime() / 60_000);
  const scheduledMin = Math.floor(scheduledStartAt.getTime() / 60_000);
  const actualPunchInDisplay = formatIstTime12h(params.actualPunchInDate);

  if (actualMin < scheduledMin) {
    return {
      shiftCode: spec.code,
      scheduledStartTime: spec.startTime,
      scheduledEndTime: spec.endTime,
      scheduledTiming: spec.timing,
      actualPunchInAt: params.actualPunchInDate,
      actualPunchInDisplay,
      attendanceStartAt: scheduledStartAt,
      effectiveDutyInTime: spec.startTime,
      wasAdjustedToShiftStart: true,
    };
  }

  return {
    shiftCode: spec.code,
    scheduledStartTime: spec.startTime,
    scheduledEndTime: spec.endTime,
    scheduledTiming: spec.timing,
    actualPunchInAt: params.actualPunchInDate,
    actualPunchInDisplay,
    attendanceStartAt: params.actualPunchInDate,
    effectiveDutyInTime: actualPunchInDisplay,
    wasAdjustedToShiftStart: false,
  };
}

// -----------------------------------------------------------------------------
// Password Hashing (scrypt with 16-byte cryptographic random salt)
// -----------------------------------------------------------------------------
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  try {
    const [salt, key] = storedHash.split(":");
    if (!salt || !key) return false;
    const derived = crypto.scryptSync(password, salt, 64);
    const keyBuffer = Buffer.from(key, "hex");
    if (derived.length !== keyBuffer.length) return false;
    return crypto.timingSafeEqual(derived, keyBuffer);
  } catch {
    return false;
  }
}

// -----------------------------------------------------------------------------
// Signed Session Tokens (HMAC-SHA256 + Timing-Safe Comparison)
// -----------------------------------------------------------------------------
export interface SessionPayload {
  role: "ADMIN" | "EMPLOYEE";
  identifier: string; // username for ADMIN, spNumber for EMPLOYEE
  name: string;
  exp: number;
}

export function signSessionToken(
  payload: Omit<SessionPayload, "exp">
): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 5, // 5 days fixed expiry
  };
  const data = Buffer.from(JSON.stringify(fullPayload)).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getAuthSecret())
    .update(data)
    .digest("base64url");
  return `${data}.${sig}`;
}

export function verifySessionToken(
  token?: string | null
): SessionPayload | null {
  if (!token) return null;
  try {
    const [data, sig] = token.split(".");
    if (!data || !sig) return null;
    const expectedSig = crypto
      .createHmac("sha256", getAuthSecret())
      .update(data)
      .digest("base64url");
    const sigBuf = Buffer.from(sig, "utf-8");
    const expectedBuf = Buffer.from(expectedSig, "utf-8");
    if (
      sigBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(sigBuf, expectedBuf)
    ) {
      return null;
    }
    const parsed = JSON.parse(
      Buffer.from(data, "base64url").toString("utf-8")
    ) as SessionPayload;
    if (
      !parsed ||
      (parsed.role !== "ADMIN" && parsed.role !== "EMPLOYEE") ||
      typeof parsed.identifier !== "string" ||
      !parsed.identifier ||
      typeof parsed.name !== "string" ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

// -----------------------------------------------------------------------------
// Asia/Kolkata (IST) Date & Time Utilities
// -----------------------------------------------------------------------------
export function getNowIST(): {
  nowDate: Date;
  dateStr: string;
  displayDate: string;
  timeStr: string;
  isoIst: string;
  year: number;
  month: number;
  dayName: string;
} {
  const now = new Date();
  const istMs = now.getTime() + 330 * 60_000;
  const istDate = new Date(istMs);
  const year = istDate.getUTCFullYear();
  const month = istDate.getUTCMonth() + 1;
  const day = String(istDate.getUTCDate()).padStart(2, "0");
  const dateStr = `${year}-${String(month).padStart(2, "0")}-${day}`;
  const displayDate = `${day}-${String(month).padStart(2, "0")}-${year}`;
  const timeStr = formatIstTime12h(now);
  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const dayName = dayNames[istDate.getUTCDay()] || "Mon";
  return {
    nowDate: now,
    dateStr,
    displayDate,
    timeStr,
    isoIst: `${dateStr} ${timeStr} IST`,
    year,
    month,
    dayName,
  };
}

export function getDayOfWeekFromDateStr(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return "Mon";
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    timeZone: "Asia/Kolkata",
  }).format(dt);
}

export function formatToDDMMYYYY(dateStr: string): string {
  const parts = dateStr.split("-");
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}

export function isValidCalendarDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === m - 1 &&
    probe.getUTCDate() === d
  );
}

// -----------------------------------------------------------------------------
// Face Descriptor Cosine Similarity & Validation
// -----------------------------------------------------------------------------
export function parseFaceDescriptor(raw: unknown): number[] | null {
  try {
    const arr = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(arr) || arr.length < 16 || arr.length > 512) {
      return null;
    }
    const nums = arr.map(Number);
    if (nums.some((n) => !Number.isFinite(n))) return null;
    return nums;
  } catch {
    return null;
  }
}

export function computeFaceSimilarity(
  descriptorAJson: string,
  descriptorBJson: string
): number {
  const vecA = parseFaceDescriptor(descriptorAJson);
  const vecB = parseFaceDescriptor(descriptorBJson);
  if (!vecA || !vecB) return 0;
  const len = Math.min(vecA.length, vecB.length);
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i++) {
    dot += vecA[i] * vecB[i];
    magA += vecA[i] * vecA[i];
    magB += vecB[i] * vecB[i];
  }
  if (magA === 0 || magB === 0) return 0;
  const cosine = dot / (Math.sqrt(magA) * Math.sqrt(magB));
  return Math.max(0, Math.min(1, cosine));
}

// -----------------------------------------------------------------------------
// Continuous Duty Detection (6 or more consecutive Present duty days)
// -----------------------------------------------------------------------------
export interface ContinuousDutyStreak {
  spNumber: string;
  employeeName: string;
  designation: string;
  department: string;
  maxStreak: number;
  currentStreak: number;
  streakStartDate: string;
  streakEndDate: string;
  shifts: string[];
}

export function detectContinuousDuty(
  records: Array<{
    spNumber: string;
    employeeName: string;
    dutyDate: string;
    shiftCode: string;
    attendanceStatus: string;
  }>,
  employeeMeta: Map<string, { designation: string; department: string }>,
  minDays = 6
): ContinuousDutyStreak[] {
  const byEmp = new Map<
    string,
    Array<{ dutyDate: string; shiftCode: string; employeeName: string }>
  >();

  for (const r of records) {
    if (
      r.attendanceStatus === "Present" &&
      ["A", "B", "C", "G"].includes(r.shiftCode.toUpperCase())
    ) {
      const list = byEmp.get(r.spNumber) || [];
      list.push({
        dutyDate: r.dutyDate,
        shiftCode: r.shiftCode.toUpperCase(),
        employeeName: r.employeeName,
      });
      byEmp.set(r.spNumber, list);
    }
  }

  const results: ContinuousDutyStreak[] = [];

  for (const [spNumber, items] of byEmp.entries()) {
    // Deduplicate by date and sort ascending
    const uniqueByDate = new Map<string, { shiftCode: string; employeeName: string }>();
    for (const it of items) {
      uniqueByDate.set(it.dutyDate, {
        shiftCode: it.shiftCode,
        employeeName: it.employeeName,
      });
    }
    const sortedDates = Array.from(uniqueByDate.keys()).sort();
    if (sortedDates.length < minDays) continue;

    let bestLen = 1;
    let bestStart = sortedDates[0];
    let bestEnd = sortedDates[0];
    let bestShifts: string[] = [uniqueByDate.get(sortedDates[0])!.shiftCode];

    let curLen = 1;
    let curStart = sortedDates[0];
    let curShifts: string[] = [uniqueByDate.get(sortedDates[0])!.shiftCode];

    for (let i = 1; i < sortedDates.length; i++) {
      const prevMs = Date.parse(`${sortedDates[i - 1]}T00:00:00Z`);
      const curMs = Date.parse(`${sortedDates[i]}T00:00:00Z`);
      const diffDays = Math.round((curMs - prevMs) / 86_400_000);

      if (diffDays === 1) {
        curLen++;
        curShifts.push(uniqueByDate.get(sortedDates[i])!.shiftCode);
        if (curLen >= bestLen) {
          bestLen = curLen;
          bestStart = curStart;
          bestEnd = sortedDates[i];
          bestShifts = [...curShifts];
        }
      } else {
        curLen = 1;
        curStart = sortedDates[i];
        curShifts = [uniqueByDate.get(sortedDates[i])!.shiftCode];
      }
    }

    if (bestLen >= minDays) {
      const meta = employeeMeta.get(spNumber);
      results.push({
        spNumber,
        employeeName: uniqueByDate.get(sortedDates[0])!.employeeName,
        designation: meta?.designation || "Employee",
        department: meta?.department || "Operations",
        maxStreak: bestLen,
        currentStreak: curLen,
        streakStartDate: bestStart,
        streakEndDate: bestEnd,
        shifts: bestShifts,
      });
    }
  }

  return results.sort((a, b) => b.maxStreak - a.maxStreak);
}

// -----------------------------------------------------------------------------
// Safe Image Validation & XML-Escaped SVG Generators
// -----------------------------------------------------------------------------
export function isValidImageDataUrl(
  value: string,
  allowedFormats: ("png" | "jpeg" | "jpg" | "webp" | "gif")[] = [
    "png",
    "jpeg",
    "jpg",
    "webp",
  ]
): boolean {
  const pattern = new RegExp(
    `^data:image\\/(${allowedFormats.join("|")});base64,[A-Za-z0-9+/=]+$`,
    "i"
  );
  return pattern.test(value);
}

export function escapeXml(value: string): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function generateEmployeeAvatarSvg(
  fullName: string,
  spNumber: string,
  accentHex = "#0EA5E9"
): string {
  const safeHex = /^#[0-9A-Fa-f]{6}$/.test(accentHex) ? accentHex : "#0EA5E9";
  const initials = escapeXml(
    fullName
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() || "")
      .join("") || "EM"
  );
  const safeSp = escapeXml(spNumber);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240">
    <defs>
      <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#0F172A" />
        <stop offset="100%" stop-color="${safeHex}" />
      </linearGradient>
    </defs>
    <rect width="240" height="240" rx="56" fill="url(#g)" />
    <circle cx="120" cy="94" r="44" fill="rgba(255,255,255,0.14)" stroke="rgba(255,255,255,0.45)" stroke-width="2.5" />
    <text x="120" y="108" font-family="system-ui, sans-serif" font-size="36" font-weight="700" fill="#FFFFFF" text-anchor="middle">${initials}</text>
    <rect x="28" y="180" width="184" height="32" rx="12" fill="rgba(15,23,42,0.72)" />
    <text x="120" y="201" font-family="monospace" font-size="13" font-weight="700" fill="#38BDF8" text-anchor="middle">${safeSp}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function generateSafetyPassSvg(params: {
  fullName: string;
  spNumber: string;
  department: string;
  designation: string;
  passNumber: string;
  issueDate: string;
  expiryDate: string;
  hazardLevel: string;
}): string {
  const safeName = escapeXml(params.fullName);
  const safeSp = escapeXml(params.spNumber);
  const safeDept = escapeXml(params.department);
  const safeDesig = escapeXml(params.designation);
  const safePassNo = escapeXml(params.passNumber);
  const safeIssue = escapeXml(params.issueDate);
  const safeExpiry = escapeXml(params.expiryDate);
  const safeHazard = escapeXml(params.hazardLevel);
  const initials = escapeXml(
    params.fullName
      .split(" ")
      .filter(Boolean)
      .map((s) => s[0]?.toUpperCase() || "")
      .join("")
      .slice(0, 2) || "SP"
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="480" viewBox="0 0 800 480">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#0F172A" />
        <stop offset="55%" stop-color="#1E293B" />
        <stop offset="100%" stop-color="#0369A1" />
      </linearGradient>
    </defs>
    <rect width="800" height="480" rx="28" fill="url(#bg)" />
    <rect x="18" y="18" width="764" height="444" rx="22" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="2" />
    <text x="48" y="68" font-family="system-ui, sans-serif" font-size="22" font-weight="800" fill="#FFFFFF">DUTY MANAGEMENT SYSTEM — SAFETY PASS</text>
    <text x="48" y="94" font-family="system-ui, sans-serif" font-size="13" fill="#94A3B8">OFFICIAL INDUSTRIAL CLEARANCE CREDENTIAL</text>
    <rect x="608" y="42" width="144" height="38" rx="19" fill="#10B981" />
    <text x="680" y="66" font-family="system-ui, sans-serif" font-size="13" font-weight="800" fill="#FFFFFF" text-anchor="middle">VERIFIED ACTIVE</text>

    <rect x="48" y="128" width="170" height="210" rx="20" fill="rgba(255,255,255,0.08)" stroke="rgba(56,189,248,0.5)" stroke-width="2" />
    <circle cx="133" cy="204" r="42" fill="#0EA5E9" />
    <text x="133" y="216" font-family="system-ui, sans-serif" font-size="28" font-weight="800" fill="#FFFFFF" text-anchor="middle">${initials}</text>
    <text x="133" y="284" font-family="monospace" font-size="15" font-weight="700" fill="#38BDF8" text-anchor="middle">${safeSp}</text>
    <text x="133" y="314" font-family="system-ui, sans-serif" font-size="11" fill="#CBD5E1" text-anchor="middle">AUTHORIZED HOLDER</text>

    <text x="248" y="152" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="#94A3B8">EMPLOYEE NAME</text>
    <text x="248" y="182" font-family="system-ui, sans-serif" font-size="26" font-weight="800" fill="#FFFFFF">${safeName}</text>

    <text x="248" y="224" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="#94A3B8">SP NUMBER</text>
    <text x="248" y="252" font-family="monospace" font-size="20" font-weight="700" fill="#38BDF8">${safeSp}</text>

    <text x="510" y="224" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="#94A3B8">PASS NUMBER</text>
    <text x="510" y="252" font-family="monospace" font-size="18" font-weight="700" fill="#F8FAFC">${safePassNo}</text>

    <text x="248" y="294" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="#94A3B8">DEPARTMENT &amp; DESIGNATION</text>
    <text x="248" y="320" font-family="system-ui, sans-serif" font-size="16" font-weight="700" fill="#E2E8F0">${safeDept} · ${safeDesig}</text>

    <rect x="248" y="346" width="270" height="36" rx="10" fill="rgba(16,185,129,0.18)" stroke="#10B981" stroke-width="1.5" />
    <text x="383" y="369" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="#6EE7B7" text-anchor="middle">${safeHazard}</text>

    <text x="540" y="360" font-family="system-ui, sans-serif" font-size="11" font-weight="700" fill="#94A3B8">VALIDITY</text>
    <text x="540" y="380" font-family="monospace" font-size="13" font-weight="700" fill="#FFFFFF">${safeIssue} → ${safeExpiry}</text>

    <line x1="48" y1="414" x2="752" y2="414" stroke="rgba(255,255,255,0.16)" stroke-dasharray="5,5" />
    <text x="48" y="442" font-family="system-ui, sans-serif" font-size="12" fill="#94A3B8">ISSUED BY: DUTY MANAGEMENT ADMINISTRATION</text>
    <text x="752" y="442" font-family="monospace" font-size="12" font-weight="700" fill="#38BDF8" text-anchor="end">DMS-VERIFIED</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
