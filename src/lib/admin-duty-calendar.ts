import {
  computeEffectiveAttendanceStart,
  formatIstTime12h,
  isValidCalendarDate,
  isWorkShiftCode,
  WORK_SHIFT_SCHEDULES,
  WorkShiftCode,
} from "@/lib/duty-utils";
import { addCalendarDays } from "@/lib/auto-punch-out";

export const TIME_24H_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Parses a YYYY-MM-DD date + HH:mm (24h) time into an Asia/Kolkata (IST, +05:30) Date.
 */
export function parseIstDateTime24(
  dateStr: string,
  time24: string
): Date | null {
  const cleanDate = String(dateStr || "").trim();
  const cleanTime = String(time24 || "").trim();
  if (!isValidCalendarDate(cleanDate) || !TIME_24H_REGEX.test(cleanTime)) {
    return null;
  }
  const dt = new Date(`${cleanDate}T${cleanTime}:00+05:30`);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

/**
 * Formats a Date or ISO timestamp into `HH:mm` in IST (UTC+05:30).
 */
export function formatIstTime24(value: Date | string | null | undefined): string {
  if (!value) return "";
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return "";
  const istMs = dt.getTime() + 330 * 60_000;
  const d = new Date(istMs);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/**
 * Extracts `YYYY-MM-DD` in IST from a Date or ISO timestamp.
 */
export function extractIstDateStr(
  value: Date | string | null | undefined
): string | null {
  if (!value) return null;
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return null;
  const istMs = dt.getTime() + 330 * 60_000;
  const d = new Date(istMs);
  const yy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

/**
 * Converts a 12-hour display time string like "02:30 PM" or "06:00 AM" to 24h "14:30" / "06:00".
 * Returns "" for empty, PENDING, or dash placeholders.
 */
export function parseDisplayTime12hTo24h(
  displayTime: string | null | undefined
): string {
  const raw = String(displayTime || "").trim().toUpperCase();
  if (
    !raw ||
    raw === "PENDING" ||
    raw === "PENDING OUT" ||
    raw === "----" ||
    raw === "------" ||
    raw === "--"
  ) {
    return "";
  }
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/.exec(raw);
  if (!m) {
    if (TIME_24H_REGEX.test(raw)) return raw;
    return "";
  }
  let hours = parseInt(m[1], 10);
  const mins = parseInt(m[2], 10);
  const period = m[3];
  if (hours < 1 || hours > 12 || mins < 0 || mins > 59) return "";
  if (period === "AM") {
    if (hours === 12) hours = 0;
  } else {
    if (hours !== 12) hours += 12;
  }
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

/**
 * Resolves the approval workflow outcome when an Admin edits or adds a duty punch.
 * CRITICAL RULE:
 * - Never auto-approves PENDING attendance just because Admin edited a punch.
 * - Brand-new entries added by Admin start as PENDING (preserving approval workflow).
 * - Already APPROVED records remain APPROVED and sync `approved_attendance` so
 *   live/historical salary calculations reflect the corrected approved attendance.
 */
export function resolveApprovalStatusAfterAdminEdit(
  existingStatus: "APPROVED" | "PENDING" | "REJECTED" | "NONE"
): {
  nextApprovalStatus: "APPROVED" | "PENDING";
  syncApprovedAttendance: boolean;
} {
  if (existingStatus === "APPROVED") {
    return {
      nextApprovalStatus: "APPROVED",
      syncApprovedAttendance: true,
    };
  }
  return {
    nextApprovalStatus: "PENDING",
    syncApprovedAttendance: false,
  };
}

export interface AdminDutyPunchInput {
  dutyDate: string; // YYYY-MM-DD
  shiftCode: string; // A | B | C | G
  punchInTime24?: string | null; // HH:mm or empty
  punchOutTime24?: string | null; // HH:mm or empty
  punchOutDate?: string | null; // YYYY-MM-DD (optional; auto-handles overnight Shift C)
  remarks?: string | null;
}

export interface PreparedAdminDutyPunch {
  dutyDate: string;
  shiftCode: WorkShiftCode;
  scheduledStartTime: string;
  scheduledEndTime: string;
  scheduledTiming: string;
  isOvernightShift: boolean;
  // Punch IN (preserves BOTH actualPunchInAt audit & effective attendanceStartAt)
  hasPunchIn: boolean;
  actualPunchInAt: Date | null;
  attendanceStartAt: Date | null;
  effectiveDutyInTime: string | null;
  actualPunchInDisplay: string | null;
  dutyInTimestamp: string | null;
  // Punch OUT
  hasPunchOut: boolean;
  actualPunchOutAt: Date | null;
  dutyOutTime: string | null;
  dutyOutTimestamp: string | null;
  punchOutDate: string | null;
  isOvernightOut: boolean;
  remarks: string | null;
}

export type AdminDutyPunchValidationResult =
  | { ok: true; data: PreparedAdminDutyPunch }
  | { ok: false; error: string };

/**
 * Validates and prepares Admin duty punch inputs while preserving all shift rules:
 * - A: 06:00–14:00
 * - B: 14:00–22:00
 * - C: 22:00–06:00 (Next Day overnight)
 * - G: 09:00–17:00
 * - Effective Attendance Start = Later of (Actual Punch IN, Scheduled Shift Start)
 * - Overnight Shift C next-day punch-out date handled cleanly & validated against IN.
 */
export function validateAndPrepareAdminDutyPunch(
  input: AdminDutyPunchInput
): AdminDutyPunchValidationResult {
  const dutyDate = String(input.dutyDate || "").trim();
  if (!isValidCalendarDate(dutyDate)) {
    return {
      ok: false,
      error: "Please select a valid duty date (YYYY-MM-DD).",
    };
  }

  const rawShift = String(input.shiftCode || "").trim().toUpperCase();
  if (!isWorkShiftCode(rawShift)) {
    return {
      ok: false,
      error: "Assigned shift must be Shift A, Shift B, Shift C, or Shift G.",
    };
  }
  const shiftCode: WorkShiftCode = rawShift;
  const spec = WORK_SHIFT_SCHEDULES[shiftCode];

  const cleanIn = String(input.punchInTime24 || "").trim();
  const cleanOut = String(input.punchOutTime24 || "").trim();
  const rawOutDate = String(input.punchOutDate || "").trim();

  if (!cleanIn && !cleanOut) {
    return {
      ok: false,
      error: "Enter at least a Punch-IN time or Punch-OUT time to save.",
    };
  }

  if (cleanIn && !TIME_24H_REGEX.test(cleanIn)) {
    return {
      ok: false,
      error: "Punch-IN time must be in valid 24-hour HH:mm format.",
    };
  }

  if (cleanOut && !TIME_24H_REGEX.test(cleanOut)) {
    return {
      ok: false,
      error: "Punch-OUT time must be in valid 24-hour HH:mm format.",
    };
  }

  const nextDay = addCalendarDays(dutyDate, 1);

  let actualPunchInAt: Date | null = null;
  let attendanceStartAt: Date | null = null;
  let effectiveDutyInTime: string | null = null;
  let actualPunchInDisplay: string | null = null;
  let dutyInTimestamp: string | null = null;

  if (cleanIn) {
    const inDate = parseIstDateTime24(dutyDate, cleanIn);
    if (!inDate) {
      return { ok: false, error: "Invalid Punch-IN date or time." };
    }
    const effective = computeEffectiveAttendanceStart({
      shiftCode,
      dutyDate,
      actualPunchInDate: inDate,
    });
    actualPunchInAt = effective.actualPunchInAt;
    attendanceStartAt = effective.attendanceStartAt;
    effectiveDutyInTime = effective.effectiveDutyInTime;
    actualPunchInDisplay = effective.actualPunchInDisplay;
    dutyInTimestamp = `${dutyDate} ${effective.actualPunchInDisplay} IST`;
  }

  let actualPunchOutAt: Date | null = null;
  let dutyOutTime: string | null = null;
  let dutyOutTimestamp: string | null = null;
  let resolvedOutDate: string | null = null;
  let isOvernightOut = false;

  if (cleanOut) {
    if (rawOutDate) {
      if (!isValidCalendarDate(rawOutDate)) {
        return {
          ok: false,
          error: "Punch-OUT date must be a valid calendar date.",
        };
      }
      if (rawOutDate !== dutyDate && rawOutDate !== nextDay) {
        return {
          ok: false,
          error:
            "Punch-OUT date must be either the same duty date or the next calendar day (for overnight shifts).",
        };
      }
      resolvedOutDate = rawOutDate;
    } else if (shiftCode === "C") {
      // Overnight Shift C (22:00 -> 06:00 next day): morning out times or times <= punch-in
      // naturally occur on the next calendar date.
      const outHour = parseInt(cleanOut.slice(0, 2), 10);
      if ((cleanIn && cleanOut <= cleanIn) || outHour < 12) {
        resolvedOutDate = nextDay;
      } else {
        resolvedOutDate = dutyDate;
      }
    } else {
      resolvedOutDate = dutyDate;
    }

    const outDate = parseIstDateTime24(resolvedOutDate, cleanOut);
    if (!outDate) {
      return { ok: false, error: "Invalid Punch-OUT date or time." };
    }

    if (actualPunchInAt) {
      const diffMs = outDate.getTime() - actualPunchInAt.getTime();
      if (diffMs <= 0) {
        return {
          ok: false,
          error:
            shiftCode === "C"
              ? "Punch-OUT time must be after Punch-IN time. For overnight Shift C, select the Next Day punch-out date."
              : "Punch-OUT time must be later than Punch-IN time.",
        };
      }
      if (diffMs > 24 * 60 * 60 * 1000) {
        return {
          ok: false,
          error: "Duty duration between Punch-IN and Punch-OUT cannot exceed 24 hours.",
        };
      }
    }

    actualPunchOutAt = outDate;
    dutyOutTime = formatIstTime12h(outDate);
    dutyOutTimestamp = `${resolvedOutDate} ${dutyOutTime} IST`;
    isOvernightOut = resolvedOutDate === nextDay;
  }

  const cleanRemarks = String(input.remarks || "").trim().slice(0, 300) || null;

  return {
    ok: true,
    data: {
      dutyDate,
      shiftCode,
      scheduledStartTime: spec.startTime,
      scheduledEndTime: spec.endTime,
      scheduledTiming: spec.timing,
      isOvernightShift: spec.endNextDay,
      hasPunchIn: Boolean(actualPunchInAt),
      actualPunchInAt,
      attendanceStartAt,
      effectiveDutyInTime,
      actualPunchInDisplay,
      dutyInTimestamp,
      hasPunchOut: Boolean(actualPunchOutAt),
      actualPunchOutAt,
      dutyOutTime,
      dutyOutTimestamp,
      punchOutDate: resolvedOutDate,
      isOvernightOut,
      remarks: cleanRemarks,
    },
  };
}
