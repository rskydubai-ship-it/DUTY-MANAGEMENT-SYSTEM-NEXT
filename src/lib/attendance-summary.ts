import {
  formatIstTime12h,
  formatToDDMMYYYY,
  getDayOfWeekFromDateStr,
  isWorkShiftCode,
} from "./duty-utils";

export interface ApprovedAttendanceLike {
  id: number;
  dutyEntryId: number | null;
  dutyDate: string;
  dayOfWeek: string;
  shiftCode: string;
  scheduledTiming: string;
  dutyInTime: string;
  actualPunchInAt?: Date | null;
  dutyOutTime: string;
  isAutoPunchOut?: boolean;
  attendanceStatus: string;
  isOvernightShift?: boolean;
}

export interface PendingDutyEntryLike {
  id: number;
  dutyDate: string;
  shiftCode: string;
  scheduledTiming: string;
  dutyInTime: string | null;
  actualPunchInAt?: Date | null;
  dutyOutTime: string | null;
  dutyInMethod?: string | null;
  dutyOutMethod?: string | null;
  isAutoPunchOut?: boolean;
  approvalStatus: string;
}

export interface OffDayRecordLike {
  id: number;
  offDate: string;
  reason?: string | null;
}

export interface LeaveRecordLike {
  id: number;
  leaveDate: string;
  leaveType?: string | null;
  reason?: string | null;
}

export interface ShiftExceptionLike {
  dutyDate: string;
  shiftCode: string;
}

export interface ComputedAttendanceRecord {
  id: string;
  recordId?: number;
  dutyEntryId?: number | null;
  dutyDate: string;
  displayDate: string;
  dayOfWeek: string;
  shiftCode: string;
  scheduledTiming: string;
  dutyInTime: string;
  actualPunchInTime: string | null;
  dutyOutTime: string;
  isDutyOutPending: boolean;
  dutyInMethod?: string | null;
  dutyOutMethod?: string | null;
  isAutoPunchOut: boolean;
  attendanceStatus: string;
  isOvernightShift: boolean;
  approvalStatus: string;
  isAutoLeave?: boolean;
}

export interface ComputedAttendanceSummary {
  totalDuty: number;
  aShiftTotal: number;
  bShiftTotal: number;
  cShiftTotal: number;
  gShiftTotal: number;
  totalOffDays: number;
  totalLeaves: number;
  explicitLeaves: number;
  autoLeaves: number;
  pendingCount: number;
}

/**
 * Formats a Date or ISO timestamp into `YYYY-MM-DD` in Asia/Kolkata (IST, UTC+05:30).
 */
export function toIstDateStr(
  value: Date | string | null | undefined
): string | null {
  if (!value) return null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return value.trim();
  }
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
 * Resolves the employee's effective joining date (IST `YYYY-MM-DD`) so dates
 * before joining are NEVER counted as Leave. Uses the earlier of `employees.createdAt`
 * (IST) and any historical recorded attendance/off/leave date when available.
 */
export function resolveEffectiveJoiningDateIst(params: {
  employeeCreatedAt?: Date | string | null;
  earliestRecordDate?: string | null;
}): string | null {
  const createdIst = toIstDateStr(params.employeeCreatedAt);
  const earliest =
    params.earliestRecordDate &&
    /^\d{4}-\d{2}-\d{2}$/.test(params.earliestRecordDate)
      ? params.earliestRecordDate
      : null;

  if (createdIst && earliest) {
    return earliest < createdIst ? earliest : createdIst;
  }
  return createdIst || earliest || null;
}

/**
 * Enumerates calendar dates `YYYY-MM-DD` for a given year (and optional 1-12 month)
 * strictly within `[startDate, endDate]` inclusive.
 */
export function enumerateElapsedDatesInPeriod(params: {
  year: number;
  month: number | null; // 1-12 or null for full year
  joiningDateIst: string | null;
  todayDateIst: string; // Strictly excluded from auto-leave (day still in progress)
}): string[] {
  const { year, month, joiningDateIst, todayDateIst } = params;
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(todayDateIst)) return [];

  const pad = (n: number) => String(n).padStart(2, "0");
  const periodStart =
    month !== null ? `${year}-${pad(month)}-01` : `${year}-01-01`;
  const lastDay =
    month !== null
      ? new Date(Date.UTC(year, month, 0)).getUTCDate()
      : 31;
  const periodEnd =
    month !== null
      ? `${year}-${pad(month)}-${pad(lastDay)}`
      : `${year}-12-31`;

  // Elapsed days end strictly BEFORE todayDateIst (yesterday IST).
  const [ty, tm, td] = todayDateIst.split("-").map(Number);
  const yesterdayDt = new Date(Date.UTC(ty, tm - 1, td - 1));
  const yesterdayIst = `${yesterdayDt.getUTCFullYear()}-${pad(
    yesterdayDt.getUTCMonth() + 1
  )}-${pad(yesterdayDt.getUTCDate())}`;

  const effectiveStart =
    joiningDateIst && joiningDateIst > periodStart
      ? joiningDateIst
      : periodStart;
  const effectiveEnd =
    yesterdayIst < periodEnd ? yesterdayIst : periodEnd;

  if (effectiveStart > effectiveEnd) {
    return [];
  }

  const dates: string[] = [];
  const [sy, sm, sd] = effectiveStart.split("-").map(Number);
  const cursor = new Date(Date.UTC(sy, sm - 1, sd));

  while (true) {
    const curStr = `${cursor.getUTCFullYear()}-${pad(
      cursor.getUTCMonth() + 1
    )}-${pad(cursor.getUTCDate())}`;
    if (curStr > effectiveEnd) break;
    dates.push(curStr);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return dates;
}

/**
 * Pure, deterministic attendance & automatic Leave Day calculator.
 *
 * Precedence per date (deduplicated strictly by `YYYY-MM-DD`):
 *   1. Approved Present work shift (A/B/C/G)  -> Duty Day (counts in totalDuty)
 *   2. Pending non-rejected work punch        -> Pending Approval (NOT Leave, NOT Off)
 *   3. Explicit Off Day (approved_attendance OFF, off_day_records, or shift_assignments OFF)
 *                                             -> OFF DAY (counts in totalOffDays, overrides Leave)
 *   4. Explicit Leave (approved_attendance Leave, leave_records, or shift_assignments LEAVE)
 *                                             -> Leave (counts ONCE in totalLeaves)
 *   5. Elapsed working day (`joiningDateIst <= D < todayDateIst`) with no record above
 *                                             -> Automatic Leave (computed in memory, zero DB writes)
 *
 * Dates before `joiningDateIst`, today (`todayDateIst`), and future dates are NEVER auto-counted as Leave.
 */
export function computeAttendanceSummaryAndRecords(params: {
  year: number;
  month: number | null;
  todayDateIst: string;
  joiningDateIst: string | null;
  approvedRows: ReadonlyArray<ApprovedAttendanceLike>;
  pendingRows: ReadonlyArray<PendingDutyEntryLike>;
  offDayRows?: ReadonlyArray<OffDayRecordLike>;
  leaveRows?: ReadonlyArray<LeaveRecordLike>;
  shiftExceptionRows?: ReadonlyArray<ShiftExceptionLike>;
}): {
  summary: ComputedAttendanceSummary;
  records: ComputedAttendanceRecord[];
} {
  const {
    year,
    month,
    todayDateIst,
    joiningDateIst,
    approvedRows,
    pendingRows,
    offDayRows = [],
    leaveRows = [],
    shiftExceptionRows = [],
  } = params;

  const byDate = new Map<string, ComputedAttendanceRecord>();
  const datesWithDutyPunch = new Set<string>();
  const datesWithOffDay = new Set<string>();
  const datesWithExplicitLeave = new Set<string>();

  let totalDuty = 0;
  let aShiftTotal = 0;
  let bShiftTotal = 0;
  let cShiftTotal = 0;
  let gShiftTotal = 0;

  // 1. Approved attendance ledger (Present work shifts, explicit OFF, explicit Leave)
  for (const a of approvedRows) {
    if (!a.dutyDate) continue;
    const shift = a.shiftCode.trim().toUpperCase();
    const status = a.attendanceStatus;

    if (isWorkShiftCode(shift) && status === "Present") {
      if (!datesWithDutyPunch.has(a.dutyDate)) {
        datesWithDutyPunch.add(a.dutyDate);
        totalDuty++;
        if (shift === "A") aShiftTotal++;
        else if (shift === "B") bShiftTotal++;
        else if (shift === "C") cShiftTotal++;
        else if (shift === "G") gShiftTotal++;
      }

      byDate.set(a.dutyDate, {
        id: `approved-${a.id}`,
        recordId: a.id,
        dutyEntryId: a.dutyEntryId,
        dutyDate: a.dutyDate,
        displayDate: formatToDDMMYYYY(a.dutyDate),
        dayOfWeek: a.dayOfWeek || getDayOfWeekFromDateStr(a.dutyDate),
        shiftCode: shift,
        scheduledTiming: a.scheduledTiming,
        dutyInTime: a.dutyInTime,
        actualPunchInTime: a.actualPunchInAt
          ? formatIstTime12h(a.actualPunchInAt)
          : null,
        dutyOutTime: a.dutyOutTime,
        isDutyOutPending:
          !a.dutyOutTime || a.dutyOutTime.trim().toUpperCase() === "PENDING",
        isAutoPunchOut: Boolean(a.isAutoPunchOut),
        attendanceStatus: a.attendanceStatus,
        isOvernightShift: Boolean(a.isOvernightShift),
        approvalStatus: "APPROVED",
      });
    } else if (shift === "OFF" || status === "OFF") {
      if (!datesWithDutyPunch.has(a.dutyDate)) {
        datesWithOffDay.add(a.dutyDate);
        byDate.set(a.dutyDate, {
          id: `approved-${a.id}`,
          recordId: a.id,
          dutyEntryId: a.dutyEntryId,
          dutyDate: a.dutyDate,
          displayDate: formatToDDMMYYYY(a.dutyDate),
          dayOfWeek: a.dayOfWeek || getDayOfWeekFromDateStr(a.dutyDate),
          shiftCode: "OFF",
          scheduledTiming: "----",
          dutyInTime: "----",
          actualPunchInTime: null,
          dutyOutTime: "----",
          isDutyOutPending: false,
          isAutoPunchOut: false,
          attendanceStatus: "OFF",
          isOvernightShift: false,
          approvalStatus: "APPROVED",
        });
      }
    } else if (shift === "LEAVE" || status === "Leave") {
      if (!datesWithDutyPunch.has(a.dutyDate) && !datesWithOffDay.has(a.dutyDate)) {
        datesWithExplicitLeave.add(a.dutyDate);
        byDate.set(a.dutyDate, {
          id: `approved-${a.id}`,
          recordId: a.id,
          dutyEntryId: a.dutyEntryId,
          dutyDate: a.dutyDate,
          displayDate: formatToDDMMYYYY(a.dutyDate),
          dayOfWeek: a.dayOfWeek || getDayOfWeekFromDateStr(a.dutyDate),
          shiftCode: "LEAVE",
          scheduledTiming: "------",
          dutyInTime: "------",
          actualPunchInTime: null,
          dutyOutTime: "------",
          isDutyOutPending: false,
          isAutoPunchOut: false,
          attendanceStatus: "Leave",
          isOvernightShift: false,
          approvalStatus: "APPROVED",
        });
      }
    }
  }

  // 2. Pending non-rejected work duty punches (prevents false Leave while awaiting approval)
  const pendingRecords: ComputedAttendanceRecord[] = [];
  for (const p of pendingRows) {
    if (!p.dutyDate || p.approvalStatus === "REJECTED") continue;
    const shift = p.shiftCode.trim().toUpperCase();
    if (!isWorkShiftCode(shift)) continue;

    datesWithDutyPunch.add(p.dutyDate);
    // If an employee has an active work punch on this date, it supersedes any stale off/leave marker
    datesWithOffDay.delete(p.dutyDate);
    datesWithExplicitLeave.delete(p.dutyDate);

    const pendingItem: ComputedAttendanceRecord = {
      id: `pending-${p.id}`,
      dutyEntryId: p.id,
      dutyDate: p.dutyDate,
      displayDate: formatToDDMMYYYY(p.dutyDate),
      dayOfWeek: getDayOfWeekFromDateStr(p.dutyDate),
      shiftCode: shift,
      scheduledTiming: p.scheduledTiming,
      dutyInTime: p.dutyInTime || "----",
      actualPunchInTime: p.actualPunchInAt
        ? formatIstTime12h(p.actualPunchInAt)
        : null,
      dutyOutTime: p.dutyOutTime || "",
      isDutyOutPending: !p.dutyOutTime || p.dutyOutTime.trim() === "",
      dutyInMethod: p.dutyInMethod,
      dutyOutMethod: p.dutyOutMethod,
      isAutoPunchOut: Boolean(p.isAutoPunchOut),
      attendanceStatus: "Pending Approval",
      isOvernightShift: shift === "C",
      approvalStatus: "PENDING",
    };

    const existingForDate = byDate.get(p.dutyDate);
    if (
      !existingForDate ||
      existingForDate.shiftCode === "OFF" ||
      existingForDate.shiftCode === "LEAVE"
    ) {
      byDate.set(p.dutyDate, pendingItem);
    } else {
      pendingRecords.push(pendingItem);
    }
  }

  // 3. Explicit Off Day records (`off_day_records` + `shift_assignments` OFF)
  for (const off of offDayRows) {
    if (!off.offDate) continue;
    if (datesWithDutyPunch.has(off.offDate)) continue;
    datesWithOffDay.add(off.offDate);
    datesWithExplicitLeave.delete(off.offDate);
    if (!byDate.has(off.offDate) || byDate.get(off.offDate)?.shiftCode === "LEAVE") {
      byDate.set(off.offDate, {
        id: `off-${off.id}`,
        dutyDate: off.offDate,
        displayDate: formatToDDMMYYYY(off.offDate),
        dayOfWeek: getDayOfWeekFromDateStr(off.offDate),
        shiftCode: "OFF",
        scheduledTiming: "----",
        dutyInTime: "----",
        actualPunchInTime: null,
        dutyOutTime: "----",
        isDutyOutPending: false,
        isAutoPunchOut: false,
        attendanceStatus: "OFF",
        isOvernightShift: false,
        approvalStatus: "APPROVED",
      });
    }
  }

  for (const ex of shiftExceptionRows) {
    if (!ex.dutyDate) continue;
    const code = ex.shiftCode.trim().toUpperCase();
    if (code === "OFF") {
      if (datesWithDutyPunch.has(ex.dutyDate)) continue;
      datesWithOffDay.add(ex.dutyDate);
      datesWithExplicitLeave.delete(ex.dutyDate);
      if (!byDate.has(ex.dutyDate) || byDate.get(ex.dutyDate)?.shiftCode === "LEAVE") {
        byDate.set(ex.dutyDate, {
          id: `shift-off-${ex.dutyDate}`,
          dutyDate: ex.dutyDate,
          displayDate: formatToDDMMYYYY(ex.dutyDate),
          dayOfWeek: getDayOfWeekFromDateStr(ex.dutyDate),
          shiftCode: "OFF",
          scheduledTiming: "----",
          dutyInTime: "----",
          actualPunchInTime: null,
          dutyOutTime: "----",
          isDutyOutPending: false,
          isAutoPunchOut: false,
          attendanceStatus: "OFF",
          isOvernightShift: false,
          approvalStatus: "APPROVED",
        });
      }
    }
  }

  // 4. Explicit Leave records (`leave_records` + `shift_assignments` LEAVE)
  for (const lv of leaveRows) {
    if (!lv.leaveDate) continue;
    if (datesWithDutyPunch.has(lv.leaveDate) || datesWithOffDay.has(lv.leaveDate)) {
      continue;
    }
    datesWithExplicitLeave.add(lv.leaveDate);
    if (!byDate.has(lv.leaveDate)) {
      byDate.set(lv.leaveDate, {
        id: `leave-${lv.id}`,
        dutyDate: lv.leaveDate,
        displayDate: formatToDDMMYYYY(lv.leaveDate),
        dayOfWeek: getDayOfWeekFromDateStr(lv.leaveDate),
        shiftCode: "LEAVE",
        scheduledTiming: "------",
        dutyInTime: "------",
        actualPunchInTime: null,
        dutyOutTime: "------",
        isDutyOutPending: false,
        isAutoPunchOut: false,
        attendanceStatus: "Leave",
        isOvernightShift: false,
        approvalStatus: "APPROVED",
      });
    }
  }

  for (const ex of shiftExceptionRows) {
    if (!ex.dutyDate) continue;
    const code = ex.shiftCode.trim().toUpperCase();
    if (code === "LEAVE") {
      if (datesWithDutyPunch.has(ex.dutyDate) || datesWithOffDay.has(ex.dutyDate)) {
        continue;
      }
      datesWithExplicitLeave.add(ex.dutyDate);
      if (!byDate.has(ex.dutyDate)) {
        byDate.set(ex.dutyDate, {
          id: `shift-leave-${ex.dutyDate}`,
          dutyDate: ex.dutyDate,
          displayDate: formatToDDMMYYYY(ex.dutyDate),
          dayOfWeek: getDayOfWeekFromDateStr(ex.dutyDate),
          shiftCode: "LEAVE",
          scheduledTiming: "------",
          dutyInTime: "------",
          actualPunchInTime: null,
          dutyOutTime: "------",
          isDutyOutPending: false,
          isAutoPunchOut: false,
          attendanceStatus: "Leave",
          isOvernightShift: false,
          approvalStatus: "APPROVED",
        });
      }
    }
  }

  // 5. Automatic Leave calculation for elapsed scheduled working days (strictly in memory — zero DB writes)
  const elapsedDates = enumerateElapsedDatesInPeriod({
    year,
    month,
    joiningDateIst,
    todayDateIst,
  });

  let autoLeaves = 0;
  for (const dateStr of elapsedDates) {
    if (
      datesWithDutyPunch.has(dateStr) ||
      datesWithOffDay.has(dateStr) ||
      datesWithExplicitLeave.has(dateStr)
    ) {
      continue;
    }
    autoLeaves++;
    byDate.set(dateStr, {
      id: `auto-leave-${dateStr}`,
      dutyDate: dateStr,
      displayDate: formatToDDMMYYYY(dateStr),
      dayOfWeek: getDayOfWeekFromDateStr(dateStr),
      shiftCode: "LEAVE",
      scheduledTiming: "No Duty Punch",
      dutyInTime: "------",
      actualPunchInTime: null,
      dutyOutTime: "------",
      isDutyOutPending: false,
      isAutoPunchOut: false,
      attendanceStatus: "Leave",
      isOvernightShift: false,
      approvalStatus: "AUTO",
      isAutoLeave: true,
    });
  }

  const totalOffDays = datesWithOffDay.size;
  const explicitLeaves = datesWithExplicitLeave.size;
  const totalLeaves = explicitLeaves + autoLeaves;

  const records = [...Array.from(byDate.values()), ...pendingRecords].sort(
    (a, b) => b.dutyDate.localeCompare(a.dutyDate)
  );

  return {
    summary: {
      totalDuty,
      aShiftTotal,
      bShiftTotal,
      cShiftTotal,
      gShiftTotal,
      totalOffDays,
      totalLeaves,
      explicitLeaves,
      autoLeaves,
      pendingCount: pendingRows.length,
    },
    records,
  };
}
