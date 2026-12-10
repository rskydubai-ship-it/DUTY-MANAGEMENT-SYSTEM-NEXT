import { db } from "@/db";
import {
  approvedAttendance,
  auditLogs,
  dutyEntries,
  scheduleExecutions,
} from "@/db/schema";
import { getNowIST } from "@/lib/duty-utils";
import { and, eq, isNotNull, ne, or, isNull } from "drizzle-orm";

export interface ScheduledShiftEnd {
  shiftCode: "A" | "B" | "C" | "G";
  dutyDate: string;
  endDateStr: string; // YYYY-MM-DD (next day for Shift C)
  displayEndTime: string; // "02:00 PM" | "10:00 PM" | "06:00 AM" | "05:00 PM"
  endIsoIst: string; // e.g. "2026-12-09T06:00:00+05:30"
  endEpochMs: number;
  isOvernight: boolean;
}

const SHIFT_END_SPEC: Record<
  "A" | "B" | "C" | "G",
  { hour24: string; displayTime: string; nextDay: boolean }
> = {
  A: { hour24: "14:00:00", displayTime: "02:00 PM", nextDay: false },
  B: { hour24: "22:00:00", displayTime: "10:00 PM", nextDay: false },
  C: { hour24: "06:00:00", displayTime: "06:00 AM", nextDay: true },
  G: { hour24: "17:00:00", displayTime: "05:00 PM", nextDay: false },
};

export function addCalendarDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function computeScheduledShiftEnd(
  dutyDate: string,
  shiftCode: string
): ScheduledShiftEnd | null {
  const code = shiftCode.trim().toUpperCase() as "A" | "B" | "C" | "G";
  const spec = SHIFT_END_SPEC[code];
  if (!spec || !/^\d{4}-\d{2}-\d{2}$/.test(dutyDate)) {
    return null;
  }
  const endDateStr = spec.nextDay ? addCalendarDays(dutyDate, 1) : dutyDate;
  const endIsoIst = `${endDateStr}T${spec.hour24}+05:30`;
  const endEpochMs = Date.parse(endIsoIst);
  if (!Number.isFinite(endEpochMs)) return null;

  return {
    shiftCode: code,
    dutyDate,
    endDateStr,
    displayEndTime: spec.displayTime,
    endIsoIst,
    endEpochMs,
    isOvernight: spec.nextDay,
  };
}

export interface AutoPunchOutRunResult {
  skippedDuplicateExecution: boolean;
  checkedOpenCount: number;
  autoClosedCount: number;
  closedEntryIds: number[];
  executedAtIst: string;
}

/**
 * Server-side idempotent processor for Automatic Duty OUT.
 * - Never depends on the employee keeping the app open.
 * - Never overwrites an existing genuine Duty OUT punch.
 * - Correctly handles overnight Shift C (06:00 AM next day).
 * - Tags generated entries with `duty_out_method = 'AUTO_PUNCH_OUT'` and `is_auto_punch_out = true`.
 * - Records immutable `audit_logs` entries for every auto-generated OUT punch.
 */
export async function processOverdueAutoPunchOuts(options?: {
  executionId?: string;
  scheduleName?: string;
  scheduledAt?: string;
  nowMs?: number;
}): Promise<AutoPunchOutRunResult> {
  const nowIst = getNowIST();
  const nowMs = options?.nowMs ?? Date.now();

  // Idempotency guard for Vercel Schedule retries/re-deliveries
  if (options?.executionId) {
    const [existingExec] = await db
      .select({ id: scheduleExecutions.id })
      .from(scheduleExecutions)
      .where(eq(scheduleExecutions.executionId, options.executionId));

    if (existingExec) {
      return {
        skippedDuplicateExecution: true,
        checkedOpenCount: 0,
        autoClosedCount: 0,
        closedEntryIds: [],
        executedAtIst: nowIst.isoIst,
      };
    }
  }

  // Fetch all open entries that have Duty IN recorded and NO Duty OUT yet
  const openEntries = await db
    .select()
    .from(dutyEntries)
    .where(
      and(
        isNotNull(dutyEntries.dutyInTime),
        ne(dutyEntries.dutyInTime, ""),
        or(isNull(dutyEntries.dutyOutTime), eq(dutyEntries.dutyOutTime, "")),
        ne(dutyEntries.approvalStatus, "REJECTED")
      )
    );

  const closedEntryIds: number[] = [];

  for (const entry of openEntries) {
    const scheduled = computeScheduledShiftEnd(entry.dutyDate, entry.shiftCode);
    if (!scheduled) continue;
    if (nowMs < scheduled.endEpochMs) continue;

    const autoOutTimestamp = `${scheduled.endDateStr} ${scheduled.displayEndTime} IST`;
    const autoRemarks = scheduled.isOvernight
      ? `AUTO PUNCH OUT — Overnight Shift C (${entry.dutyDate}) closed at scheduled end ${scheduled.displayEndTime} next day (${scheduled.endDateStr})`
      : `AUTO PUNCH OUT — Shift ${scheduled.shiftCode} closed at scheduled end ${scheduled.displayEndTime}`;

    await db.transaction(async (tx) => {
      // Atomic guard: ONLY update if duty_out_time is still empty (NEVER overwrite a genuine OUT punch)
      const updatedRows = await tx
        .update(dutyEntries)
        .set({
          dutyOutTime: scheduled.displayEndTime,
          dutyOutTimestamp: autoOutTimestamp,
          dutyOutMethod: "AUTO_PUNCH_OUT",
          isAutoPunchOut: true,
          autoPunchOutAt: nowIst.isoIst,
          remarks: entry.remarks
            ? `${entry.remarks} | ${autoRemarks}`
            : autoRemarks,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(dutyEntries.id, entry.id),
            or(isNull(dutyEntries.dutyOutTime), eq(dutyEntries.dutyOutTime, "")),
            isNull(dutyEntries.actualPunchOutAt)
          )
        )
        .returning({ id: dutyEntries.id });

      if (updatedRows.length === 0) {
        return;
      }

      // If Admin already approved this entry while Duty OUT was still PENDING,
      // sync the approved_attendance row without ever overwriting a genuine manual OUT punch.
      await tx
        .update(approvedAttendance)
        .set({
          dutyOutTime: scheduled.displayEndTime,
          isAutoPunchOut: true,
        })
        .where(
          and(
            eq(approvedAttendance.dutyEntryId, entry.id),
            isNull(approvedAttendance.actualPunchOutAt),
            or(
              eq(approvedAttendance.dutyOutTime, "PENDING"),
              eq(approvedAttendance.dutyOutTime, "")
            )
          )
        );

      closedEntryIds.push(entry.id);

      await tx.insert(auditLogs).values({
        actorRole: "SYSTEM",
        actorIdentifier: options?.scheduleName || "AUTO_DUTY_OUT_SCHEDULER",
        actionType: "AUTO_PUNCH_OUT",
        targetEntity: "duty_entries",
        targetIdentifier: String(entry.id),
        beforeSnapshot: JSON.stringify({
          spNumber: entry.spNumber,
          dutyDate: entry.dutyDate,
          shiftCode: entry.shiftCode,
          dutyInTime: entry.dutyInTime,
          dutyOutTime: entry.dutyOutTime,
        }),
        afterSnapshot: JSON.stringify({
          spNumber: entry.spNumber,
          dutyDate: entry.dutyDate,
          shiftCode: entry.shiftCode,
          dutyInTime: entry.dutyInTime,
          dutyOutTime: scheduled.displayEndTime,
          dutyOutTimestamp: autoOutTimestamp,
          dutyOutMethod: "AUTO_PUNCH_OUT",
          isAutoPunchOut: true,
          isOvernight: scheduled.isOvernight,
        }),
        ipOrDevice: "Vercel Scheduled Function",
        timestampIst: nowIst.isoIst,
      });
    });
  }

  if (options?.executionId) {
    await db
      .insert(scheduleExecutions)
      .values({
        executionId: options.executionId,
        scheduleName: options.scheduleName || "auto-duty-out",
        scheduledAt: options.scheduledAt || new Date(nowMs).toISOString(),
        processedCount: closedEntryIds.length,
        executedAtIst: nowIst.isoIst,
      })
      .onConflictDoNothing();
  }

  return {
    skippedDuplicateExecution: false,
    checkedOpenCount: openEntries.length,
    autoClosedCount: closedEntryIds.length,
    closedEntryIds,
    executedAtIst: nowIst.isoIst,
  };
}
