import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  approvalHistory,
  approvedAttendance,
  auditLogs,
  dutyEntries,
  employees,
  leaveRecords,
  offDayRecords,
} from "@/db/schema";
import { ensureAdminBootstrapped } from "@/lib/bootstrap";
import {
  getDayOfWeekFromDateStr,
  getNowIST,
  isValidCalendarDate,
  SESSION_COOKIE,
  verifySessionToken,
} from "@/lib/duty-utils";
import {
  extractIstDateStr,
  formatIstTime24,
  parseDisplayTime12hTo24h,
  resolveApprovalStatusAfterAdminEdit,
  validateAndPrepareAdminDutyPunch,
} from "@/lib/admin-duty-calendar";
import { and, desc, eq, ilike, ne, or } from "drizzle-orm";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

function verifyAdminRequest(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = verifySessionToken(token);
  if (session?.role === "ADMIN") {
    return session;
  }
  return null;
}

function isOutPendingValue(val: string | null | undefined): boolean {
  const raw = String(val || "").trim().toUpperCase();
  return !raw || raw === "PENDING" || raw === "PENDING OUT";
}

function isMissingInValue(val: string | null | undefined): boolean {
  const raw = String(val || "").trim().toUpperCase();
  return !raw || raw === "MISSING" || raw === "PENDING";
}

export interface AdminDutyCalendarDayRecord {
  dutyDate: string;
  dutyEntryId: number | null;
  approvedAttendanceId: number | null;
  shiftCode: string;
  scheduledTiming: string;
  dutyInTime: string;
  actualPunchInTime: string | null;
  punchInTime24: string;
  dutyOutTime: string;
  punchOutTime24: string;
  punchOutDate: string;
  isOvernightOut: boolean;
  isAutoPunchOut: boolean;
  isMissingIn: boolean;
  isMissingOut: boolean;
  attendanceStatus: string;
  approvalStatus: "APPROVED" | "PENDING" | "REJECTED";
  remarks: string | null;
}

export async function GET(req: NextRequest) {
  try {
    const adminSession = verifyAdminRequest(req);
    if (!adminSession) {
      return NextResponse.json(
        { error: "Unauthorized: Administrator session required." },
        { status: 401 }
      );
    }

    await ensureAdminBootstrapped();
    const { searchParams } = new URL(req.url);

    // Mode 1: Search employees by SP Number or Name
    const q = (searchParams.get("q") || "").trim();
    const spParam = (searchParams.get("spNumber") || "").trim().toUpperCase();

    if (!spParam) {
      const pattern = `%${q}%`;
      const matched = q
        ? await db
            .select({
              id: employees.id,
              spNumber: employees.spNumber,
              fullName: employees.fullName,
              department: employees.department,
              skillMatrix: employees.skillMatrix,
              isMasterActive: employees.isMasterActive,
            })
            .from(employees)
            .where(
              or(
                ilike(employees.spNumber, pattern),
                ilike(employees.fullName, pattern)
              )
            )
            .orderBy(employees.spNumber)
            .limit(30)
        : await db
            .select({
              id: employees.id,
              spNumber: employees.spNumber,
              fullName: employees.fullName,
              department: employees.department,
              skillMatrix: employees.skillMatrix,
              isMasterActive: employees.isMasterActive,
            })
            .from(employees)
            .orderBy(employees.spNumber)
            .limit(30);

      return NextResponse.json(
        { employees: matched },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    // Mode 2: Fetch employee monthly calendar data
    const nowIst = getNowIST();
    const year = parseInt(
      searchParams.get("year") || String(nowIst.year),
      10
    );
    const month = parseInt(
      searchParams.get("month") || String(nowIst.month),
      10
    );

    if (
      !Number.isInteger(year) ||
      year < 2020 ||
      year > 2100 ||
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12
    ) {
      return NextResponse.json(
        { error: "Please select a valid month (1-12) and year." },
        { status: 400 }
      );
    }

    const [[emp], monthApproved, allEntries] = await Promise.all([
      db
        .select({
          id: employees.id,
          spNumber: employees.spNumber,
          fullName: employees.fullName,
          department: employees.department,
          skillMatrix: employees.skillMatrix,
          isMasterActive: employees.isMasterActive,
        })
        .from(employees)
        .where(eq(employees.spNumber, spParam)),
      db
        .select()
        .from(approvedAttendance)
        .where(
          and(
            eq(approvedAttendance.spNumber, spParam),
            eq(approvedAttendance.year, year),
            eq(approvedAttendance.month, month)
          )
        ),
      db
        .select()
        .from(dutyEntries)
        .where(eq(dutyEntries.spNumber, spParam))
        .orderBy(desc(dutyEntries.id)),
    ]);

    if (!emp) {
      return NextResponse.json(
        { error: `Employee "${spParam}" not found.` },
        { status: 404 }
      );
    }

    const prefix = `${year}-${String(month).padStart(2, "0")}-`;
    const monthEntries = allEntries.filter((e) => e.dutyDate.startsWith(prefix));

    const byDate = new Map<string, AdminDutyCalendarDayRecord>();

    // First populate from official approved_attendance
    for (const a of monthApproved) {
      const code = a.shiftCode.toUpperCase();
      const isWork = code === "A" || code === "B" || code === "C" || code === "G";
      const missingIn = isWork && isMissingInValue(a.dutyInTime);
      const missingOut = isWork && isOutPendingValue(a.dutyOutTime);
      const in24 = a.actualPunchInAt
        ? formatIstTime24(a.actualPunchInAt)
        : parseDisplayTime12hTo24h(a.dutyInTime);
      const out24 = missingOut
        ? ""
        : a.actualPunchOutAt
          ? formatIstTime24(a.actualPunchOutAt)
          : parseDisplayTime12hTo24h(a.dutyOutTime);
      const outDate =
        (!missingOut && extractIstDateStr(a.actualPunchOutAt)) ||
        (a.isOvernightShift && !missingOut && out24 && out24 < "12:00"
          ? (() => {
              const d = new Date(`${a.dutyDate}T00:00:00Z`);
              d.setUTCDate(d.getUTCDate() + 1);
              return d.toISOString().slice(0, 10);
            })()
          : a.dutyDate);

      byDate.set(a.dutyDate, {
        dutyDate: a.dutyDate,
        dutyEntryId: a.dutyEntryId ?? null,
        approvedAttendanceId: a.id,
        shiftCode: code,
        scheduledTiming: a.scheduledTiming,
        dutyInTime: missingIn ? "" : a.dutyInTime,
        actualPunchInTime: a.actualPunchInAt
          ? new Intl.DateTimeFormat("en-US", {
              hour: "2-digit",
              minute: "2-digit",
              hour12: true,
              timeZone: "Asia/Kolkata",
            }).format(a.actualPunchInAt)
          : null,
        punchInTime24: in24,
        dutyOutTime: missingOut ? "PENDING" : a.dutyOutTime,
        punchOutTime24: out24,
        punchOutDate: outDate,
        isOvernightOut: !missingOut && outDate !== a.dutyDate,
        isAutoPunchOut: Boolean(a.isAutoPunchOut) && !missingOut,
        isMissingIn: missingIn,
        isMissingOut: missingOut,
        attendanceStatus: a.attendanceStatus,
        approvalStatus: "APPROVED",
        remarks: null,
      });
    }

    // Attach remarks / linked entry info and populate PENDING (and fallback REJECTED) duty_entries
    for (const e of monthEntries) {
      const existing = byDate.get(e.dutyDate);
      if (existing) {
        if (!existing.dutyEntryId && e.approvalStatus === "APPROVED") {
          existing.dutyEntryId = e.id;
        }
        if (existing.dutyEntryId === e.id && e.remarks) {
          existing.remarks = e.remarks;
        }
        continue;
      }

      if (e.approvalStatus === "REJECTED") {
        // Keep rejected entries visible only if no active/pending entry exists on that date
        continue;
      }

      const code = e.shiftCode.toUpperCase();
      const isWork = code === "A" || code === "B" || code === "C" || code === "G";
      const missingIn = isWork && isMissingInValue(e.dutyInTime);
      const missingOut = isWork && isOutPendingValue(e.dutyOutTime);
      const in24 = e.actualPunchInAt
        ? formatIstTime24(e.actualPunchInAt)
        : parseDisplayTime12hTo24h(e.dutyInTime);
      const out24 = missingOut
        ? ""
        : e.actualPunchOutAt
          ? formatIstTime24(e.actualPunchOutAt)
          : parseDisplayTime12hTo24h(e.dutyOutTime);
      const outDateFromTs = !missingOut
        ? extractIstDateStr(e.actualPunchOutAt)
        : null;
      const outDateFromStr =
        !missingOut && e.dutyOutTimestamp
          ? /^\d{4}-\d{2}-\d{2}/.exec(e.dutyOutTimestamp)?.[0] || null
          : null;
      const outDate = outDateFromTs || outDateFromStr || e.dutyDate;

      byDate.set(e.dutyDate, {
        dutyDate: e.dutyDate,
        dutyEntryId: e.id,
        approvedAttendanceId: null,
        shiftCode: code,
        scheduledTiming: e.scheduledTiming,
        dutyInTime: missingIn ? "" : e.dutyInTime || "",
        actualPunchInTime: e.actualPunchInAt
          ? new Intl.DateTimeFormat("en-US", {
              hour: "2-digit",
              minute: "2-digit",
              hour12: true,
              timeZone: "Asia/Kolkata",
            }).format(e.actualPunchInAt)
          : null,
        punchInTime24: in24,
        dutyOutTime: missingOut ? "PENDING" : e.dutyOutTime || "PENDING",
        punchOutTime24: out24,
        punchOutDate: outDate,
        isOvernightOut: !missingOut && outDate !== e.dutyDate,
        isAutoPunchOut: Boolean(e.isAutoPunchOut) && !missingOut,
        isMissingIn: missingIn,
        isMissingOut: missingOut,
        attendanceStatus:
          e.approvalStatus === "PENDING"
            ? "Pending Approval"
            : code === "OFF"
              ? "OFF"
              : code === "LEAVE"
                ? "Leave"
                : "Present",
        approvalStatus:
          e.approvalStatus === "APPROVED" ? "APPROVED" : "PENDING",
        remarks: e.remarks || null,
      });
    }

    const days = Array.from(byDate.values()).sort((a, b) =>
      a.dutyDate.localeCompare(b.dutyDate)
    );

    const summary = {
      approvedDays: days.filter(
        (d) =>
          d.approvalStatus === "APPROVED" &&
          d.attendanceStatus === "Present" &&
          ["A", "B", "C", "G"].includes(d.shiftCode)
      ).length,
      pendingDays: days.filter((d) => d.approvalStatus === "PENDING").length,
      missingPunchDays: days.filter((d) => d.isMissingIn || d.isMissingOut)
        .length,
      offDays: days.filter(
        (d) => d.shiftCode === "OFF" || d.attendanceStatus === "OFF"
      ).length,
      leaveDays: days.filter(
        (d) => d.shiftCode === "LEAVE" || d.attendanceStatus === "Leave"
      ).length,
    };

    return NextResponse.json(
      {
        employee: emp,
        year,
        month,
        todayDateIst: nowIst.dateStr,
        days,
        summary,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Admin Duty Calendar GET] Error:", error);
    return NextResponse.json(
      { error: "Failed to load employee duty punch calendar." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const adminSession = verifyAdminRequest(req);
    if (!adminSession) {
      return NextResponse.json(
        { error: "Unauthorized: Administrator session required." },
        { status: 401 }
      );
    }

    await ensureAdminBootstrapped();
    const body = await req.json();
    const action = String(body.action || "").trim().toUpperCase();
    const nowIst = getNowIST();
    const adminUsername = adminSession.identifier;

    const spNumber = String(body.spNumber || "").trim().toUpperCase();
    if (!spNumber) {
      return NextResponse.json(
        { error: "Valid employee SP Number is required." },
        { status: 400 }
      );
    }

    const [emp] = await db
      .select()
      .from(employees)
      .where(eq(employees.spNumber, spNumber));

    if (!emp) {
      return NextResponse.json(
        { error: `Employee "${spNumber}" not found.` },
        { status: 404 }
      );
    }

    // =========================================================================
    // ACTION 1: ADD OR MODIFY DUTY PUNCH
    // =========================================================================
    if (action === "SAVE_DUTY_PUNCH") {
      const preparedRes = validateAndPrepareAdminDutyPunch({
        dutyDate: body.dutyDate,
        shiftCode: body.shiftCode,
        punchInTime24: body.punchInTime24,
        punchOutTime24: body.punchOutTime24,
        punchOutDate: body.punchOutDate,
        remarks: body.remarks,
      });

      if (!preparedRes.ok) {
        return NextResponse.json({ error: preparedRes.error }, { status: 400 });
      }

      const prepared = preparedRes.data;
      const originalDutyDate = String(
        body.originalDutyDate || prepared.dutyDate
      ).trim();
      if (!isValidCalendarDate(originalDutyDate)) {
        return NextResponse.json(
          { error: "Invalid original duty date." },
          { status: 400 }
        );
      }

      const dutyEntryIdParam =
        body.dutyEntryId != null && Number.isInteger(Number(body.dutyEntryId))
          ? Number(body.dutyEntryId)
          : null;
      const approvedAttendanceIdParam =
        body.approvedAttendanceId != null &&
        Number.isInteger(Number(body.approvedAttendanceId))
          ? Number(body.approvedAttendanceId)
          : null;
      const confirmOverwrite = Boolean(body.confirmOverwrite);
      const isDateMoved = originalDutyDate !== prepared.dutyDate;

      // Locate existing record(s) for originalDutyDate
      const [existingEntryRows, existingApprovedRows] = await Promise.all([
        dutyEntryIdParam
          ? db
              .select()
              .from(dutyEntries)
              .where(
                and(
                  eq(dutyEntries.id, dutyEntryIdParam),
                  eq(dutyEntries.spNumber, spNumber)
                )
              )
          : db
              .select()
              .from(dutyEntries)
              .where(
                and(
                  eq(dutyEntries.spNumber, spNumber),
                  eq(dutyEntries.dutyDate, originalDutyDate),
                  ne(dutyEntries.approvalStatus, "REJECTED")
                )
              )
              .orderBy(desc(dutyEntries.id)),
        approvedAttendanceIdParam
          ? db
              .select()
              .from(approvedAttendance)
              .where(
                and(
                  eq(approvedAttendance.id, approvedAttendanceIdParam),
                  eq(approvedAttendance.spNumber, spNumber)
                )
              )
          : db
              .select()
              .from(approvedAttendance)
              .where(
                and(
                  eq(approvedAttendance.spNumber, spNumber),
                  eq(approvedAttendance.dutyDate, originalDutyDate)
                )
              ),
      ]);

      const existingEntry = existingEntryRows[0] || null;
      const existingApproved = existingApprovedRows[0] || null;
      const hasExisting = Boolean(existingEntry || existingApproved);

      // Duplicate protection: if adding new OR moving to a different date,
      // check that target dutyDate does not already have a separate active record.
      if (!hasExisting || isDateMoved) {
        const [targetEntries, targetApproved] = await Promise.all([
          db
            .select()
            .from(dutyEntries)
            .where(
              and(
                eq(dutyEntries.spNumber, spNumber),
                eq(dutyEntries.dutyDate, prepared.dutyDate),
                ne(dutyEntries.approvalStatus, "REJECTED")
              )
            ),
          db
            .select()
            .from(approvedAttendance)
            .where(
              and(
                eq(approvedAttendance.spNumber, spNumber),
                eq(approvedAttendance.dutyDate, prepared.dutyDate)
              )
            ),
        ]);

        const conflictingEntry = targetEntries.find(
          (e) => !existingEntry || e.id !== existingEntry.id
        );
        const conflictingApproved = targetApproved.find(
          (a) => !existingApproved || a.id !== existingApproved.id
        );

        if (conflictingEntry || conflictingApproved) {
          return NextResponse.json(
            {
              error: `A duty record already exists for ${emp.fullName} (${spNumber}) on ${prepared.dutyDate}. Open that date directly to modify or remove it instead of creating a duplicate.`,
            },
            { status: 409 }
          );
        }
      }

      // Never silently overwrite an existing punch record without explicit confirmation
      if (hasExisting && !confirmOverwrite) {
        return NextResponse.json(
          {
            error:
              "Confirmation required before modifying an existing duty punch record.",
            requiresConfirmation: true,
            existing: {
              dutyDate: existingEntry?.dutyDate || existingApproved?.dutyDate,
              shiftCode:
                existingEntry?.shiftCode || existingApproved?.shiftCode,
              dutyInTime:
                existingEntry?.dutyInTime || existingApproved?.dutyInTime || null,
              dutyOutTime:
                existingEntry?.dutyOutTime ||
                existingApproved?.dutyOutTime ||
                null,
              approvalStatus: existingApproved
                ? "APPROVED"
                : existingEntry?.approvalStatus || "PENDING",
            },
          },
          { status: 409 }
        );
      }

      const existingStatus: "APPROVED" | "PENDING" | "REJECTED" | "NONE" =
        existingApproved
          ? "APPROVED"
          : existingEntry?.approvalStatus === "APPROVED"
            ? "APPROVED"
            : existingEntry?.approvalStatus === "PENDING"
              ? "PENDING"
              : existingEntry?.approvalStatus === "REJECTED"
                ? "REJECTED"
                : "NONE";

      // CRITICAL: Preserve approval workflow — never auto-approve PENDING entries!
      const { nextApprovalStatus, syncApprovedAttendance } =
        resolveApprovalStatusAfterAdminEdit(existingStatus);

      const beforeSnapshot = hasExisting
        ? {
            dutyEntry: existingEntry
              ? {
                  id: existingEntry.id,
                  dutyDate: existingEntry.dutyDate,
                  shiftCode: existingEntry.shiftCode,
                  dutyInTime: existingEntry.dutyInTime,
                  dutyInTimestamp: existingEntry.dutyInTimestamp,
                  dutyOutTime: existingEntry.dutyOutTime,
                  dutyOutTimestamp: existingEntry.dutyOutTimestamp,
                  approvalStatus: existingEntry.approvalStatus,
                  isAutoPunchOut: existingEntry.isAutoPunchOut,
                  remarks: existingEntry.remarks,
                }
              : null,
            approvedAttendance: existingApproved
              ? {
                  id: existingApproved.id,
                  dutyDate: existingApproved.dutyDate,
                  shiftCode: existingApproved.shiftCode,
                  dutyInTime: existingApproved.dutyInTime,
                  dutyOutTime: existingApproved.dutyOutTime,
                  attendanceStatus: existingApproved.attendanceStatus,
                  isAutoPunchOut: existingApproved.isAutoPunchOut,
                }
              : null,
          }
        : null;

      const [targetY, targetM] = prepared.dutyDate.split("-").map(Number);
      const targetDow = getDayOfWeekFromDateStr(prepared.dutyDate);
      const adminRemark =
        prepared.remarks ||
        (hasExisting
          ? `Modified by Admin (${adminUsername}) via Duty Punch Modification`
          : `Added by Admin (${adminUsername}) via Duty Punch Modification`);

      const savedIds = await db.transaction(async (tx) => {
        let finalDutyEntryId = existingEntry?.id ?? null;

        if (existingEntry) {
          await tx
            .update(dutyEntries)
            .set({
              dutyDate: prepared.dutyDate,
              shiftCode: prepared.shiftCode,
              scheduledTiming: prepared.scheduledTiming,
              scheduledStartTime: prepared.scheduledStartTime,
              scheduledEndTime: prepared.scheduledEndTime,
              dutyInTime: prepared.effectiveDutyInTime,
              dutyInTimestamp: prepared.dutyInTimestamp,
              actualPunchInAt: prepared.actualPunchInAt,
              attendanceStartAt: prepared.attendanceStartAt,
              dutyInMethod: prepared.hasPunchIn
                ? existingEntry.dutyInMethod || "ADMIN_ENTRY"
                : null,
              dutyOutTime: prepared.dutyOutTime,
              dutyOutTimestamp: prepared.dutyOutTimestamp,
              actualPunchOutAt: prepared.actualPunchOutAt,
              dutyOutMethod: prepared.hasPunchOut ? "ADMIN_ENTRY" : null,
              isAutoPunchOut: false,
              approvalStatus: nextApprovalStatus,
              remarks: adminRemark,
              updatedAt: new Date(),
            })
            .where(eq(dutyEntries.id, existingEntry.id));
        } else {
          const [inserted] = await tx
            .insert(dutyEntries)
            .values({
              spNumber: emp.spNumber,
              employeeId: emp.id,
              employeeName: emp.fullName,
              dutyDate: prepared.dutyDate,
              shiftCode: prepared.shiftCode,
              scheduledTiming: prepared.scheduledTiming,
              scheduledStartTime: prepared.scheduledStartTime,
              scheduledEndTime: prepared.scheduledEndTime,
              dutyInTime: prepared.effectiveDutyInTime,
              dutyInTimestamp: prepared.dutyInTimestamp,
              actualPunchInAt: prepared.actualPunchInAt,
              attendanceStartAt: prepared.attendanceStartAt,
              dutyInMethod: prepared.hasPunchIn ? "ADMIN_ENTRY" : null,
              dutyOutTime: prepared.dutyOutTime,
              dutyOutTimestamp: prepared.dutyOutTimestamp,
              actualPunchOutAt: prepared.actualPunchOutAt,
              dutyOutMethod: prepared.hasPunchOut ? "ADMIN_ENTRY" : null,
              isAutoPunchOut: false,
              approvalStatus: nextApprovalStatus,
              approvedBy:
                nextApprovalStatus === "APPROVED" ? adminUsername : null,
              approvedAt:
                nextApprovalStatus === "APPROVED" ? nowIst.isoIst : null,
              remarks: adminRemark,
            })
            .returning({ id: dutyEntries.id });
          finalDutyEntryId = inserted.id;
        }

        let finalApprovedId = existingApproved?.id ?? null;

        // ONLY update approved_attendance when the record was ALREADY APPROVED
        if (syncApprovedAttendance) {
          const approvedInDisplay = prepared.effectiveDutyInTime || "MISSING";
          const approvedOutDisplay = prepared.dutyOutTime || "PENDING";

          if (existingApproved) {
            await tx
              .update(approvedAttendance)
              .set({
                dutyEntryId: finalDutyEntryId,
                dutyDate: prepared.dutyDate,
                year: targetY,
                month: targetM,
                dayOfWeek: targetDow,
                shiftCode: prepared.shiftCode,
                scheduledTiming: prepared.scheduledTiming,
                dutyInTime: approvedInDisplay,
                dutyOutTime: approvedOutDisplay,
                actualPunchInAt: prepared.actualPunchInAt,
                attendanceStartAt: prepared.attendanceStartAt,
                actualPunchOutAt: prepared.actualPunchOutAt,
                isOvernightShift: prepared.isOvernightShift,
                isAutoPunchOut: false,
                attendanceStatus: "Present",
                updatedAt: new Date(),
              })
              .where(eq(approvedAttendance.id, existingApproved.id));
          } else {
            const [upserted] = await tx
              .insert(approvedAttendance)
              .values({
                dutyEntryId: finalDutyEntryId,
                spNumber: emp.spNumber,
                employeeId: emp.id,
                employeeName: emp.fullName,
                dutyDate: prepared.dutyDate,
                year: targetY,
                month: targetM,
                dayOfWeek: targetDow,
                shiftCode: prepared.shiftCode,
                scheduledTiming: prepared.scheduledTiming,
                dutyInTime: approvedInDisplay,
                dutyOutTime: approvedOutDisplay,
                actualPunchInAt: prepared.actualPunchInAt,
                attendanceStartAt: prepared.attendanceStartAt,
                actualPunchOutAt: prepared.actualPunchOutAt,
                isOvernightShift: prepared.isOvernightShift,
                isAutoPunchOut: false,
                attendanceStatus: "Present",
                approvedBy: existingEntry?.approvedBy || adminUsername,
                approvedAt: existingEntry?.approvedAt || nowIst.isoIst,
              })
              .onConflictDoUpdate({
                target: [approvedAttendance.spNumber, approvedAttendance.dutyDate],
                set: {
                  dutyEntryId: finalDutyEntryId,
                  shiftCode: prepared.shiftCode,
                  scheduledTiming: prepared.scheduledTiming,
                  dutyInTime: approvedInDisplay,
                  dutyOutTime: approvedOutDisplay,
                  actualPunchInAt: prepared.actualPunchInAt,
                  attendanceStartAt: prepared.attendanceStartAt,
                  actualPunchOutAt: prepared.actualPunchOutAt,
                  isOvernightShift: prepared.isOvernightShift,
                  isAutoPunchOut: false,
                  attendanceStatus: "Present",
                  updatedAt: new Date(),
                },
              })
              .returning({ id: approvedAttendance.id });
            finalApprovedId = upserted.id;
          }
          // Clear any conflicting Off Day / Leave record when Admin confirms Present duty on this date
          await tx
            .delete(offDayRecords)
            .where(
              and(
                eq(offDayRecords.spNumber, emp.spNumber),
                eq(offDayRecords.offDate, prepared.dutyDate)
              )
            );
          await tx
            .delete(leaveRecords)
            .where(
              and(
                eq(leaveRecords.spNumber, emp.spNumber),
                eq(leaveRecords.leaveDate, prepared.dutyDate)
              )
            );
        }

        const afterSnapshot = {
          spNumber: emp.spNumber,
          employeeName: emp.fullName,
          dutyDate: prepared.dutyDate,
          shiftCode: prepared.shiftCode,
          dutyInTime: prepared.effectiveDutyInTime,
          actualPunchInDisplay: prepared.actualPunchInDisplay,
          dutyOutTime: prepared.dutyOutTime,
          punchOutDate: prepared.punchOutDate,
          isOvernightOut: prepared.isOvernightOut,
          approvalStatus: nextApprovalStatus,
          syncedApprovedAttendance: syncApprovedAttendance,
          remarks: adminRemark,
        };

        await tx.insert(approvalHistory).values({
          dutyEntryId: finalDutyEntryId,
          spNumber: emp.spNumber,
          employeeName: emp.fullName,
          dutyDate: prepared.dutyDate,
          action: "CORRECTED",
          adminUsername,
          actionTimestamp: nowIst.isoIst,
          details: `${hasExisting ? "Modified" : "Added"} Shift ${prepared.shiftCode} (${
            prepared.effectiveDutyInTime || "MISSING IN"
          } - ${prepared.dutyOutTime || "PENDING OUT"}${
            prepared.isOvernightOut ? " +1d" : ""
          }) [Status preserved: ${nextApprovalStatus}]`,
        });

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: adminUsername,
          actionType: hasExisting
            ? "ADMIN_DUTY_PUNCH_MODIFIED"
            : "ADMIN_DUTY_PUNCH_ADDED",
          targetEntity: "duty_entries",
          targetIdentifier: String(finalDutyEntryId ?? `${emp.spNumber}:${prepared.dutyDate}`),
          beforeSnapshot: beforeSnapshot ? JSON.stringify(beforeSnapshot) : null,
          afterSnapshot: JSON.stringify(afterSnapshot),
          timestampIst: nowIst.isoIst,
        });

        return { finalDutyEntryId, finalApprovedId };
      });

      return NextResponse.json({
        success: true,
        dutyEntryId: savedIds.finalDutyEntryId,
        approvedAttendanceId: savedIds.finalApprovedId,
        approvalStatus: nextApprovalStatus,
        message: hasExisting
          ? `Updated duty punch for ${emp.fullName} (${emp.spNumber}) on ${prepared.dutyDate} (${nextApprovalStatus}).`
          : `Added duty punch for ${emp.fullName} (${emp.spNumber}) on ${prepared.dutyDate} as PENDING approval.`,
      });
    }

    // =========================================================================
    // ACTION 2: REMOVE INCORRECT DUTY PUNCH / ENTRY (WITH CONFIRMATION + AUDIT)
    // =========================================================================
    if (action === "REMOVE_DUTY_PUNCH") {
      const dutyDate = String(body.dutyDate || "").trim();
      if (!isValidCalendarDate(dutyDate)) {
        return NextResponse.json(
          { error: "Valid dutyDate (YYYY-MM-DD) is required." },
          { status: 400 }
        );
      }

      if (!body.confirmDelete) {
        return NextResponse.json(
          { error: "Explicit confirmation is required before removing a duty punch." },
          { status: 400 }
        );
      }

      const reason =
        String(body.reason || "").trim().slice(0, 300) ||
        `Removed incorrect duty entry by Admin (${adminUsername})`;

      const dutyEntryIdParam =
        body.dutyEntryId != null && Number.isInteger(Number(body.dutyEntryId))
          ? Number(body.dutyEntryId)
          : null;
      const approvedAttendanceIdParam =
        body.approvedAttendanceId != null &&
        Number.isInteger(Number(body.approvedAttendanceId))
          ? Number(body.approvedAttendanceId)
          : null;

      const [matchedEntries, matchedApproved] = await Promise.all([
        dutyEntryIdParam
          ? db
              .select()
              .from(dutyEntries)
              .where(
                and(
                  eq(dutyEntries.id, dutyEntryIdParam),
                  eq(dutyEntries.spNumber, spNumber)
                )
              )
          : db
              .select()
              .from(dutyEntries)
              .where(
                and(
                  eq(dutyEntries.spNumber, spNumber),
                  eq(dutyEntries.dutyDate, dutyDate),
                  ne(dutyEntries.approvalStatus, "REJECTED")
                )
              ),
        approvedAttendanceIdParam
          ? db
              .select()
              .from(approvedAttendance)
              .where(
                and(
                  eq(approvedAttendance.id, approvedAttendanceIdParam),
                  eq(approvedAttendance.spNumber, spNumber)
                )
              )
          : db
              .select()
              .from(approvedAttendance)
              .where(
                and(
                  eq(approvedAttendance.spNumber, spNumber),
                  eq(approvedAttendance.dutyDate, dutyDate)
                )
              ),
      ]);

      if (matchedEntries.length === 0 && matchedApproved.length === 0) {
        return NextResponse.json(
          { error: `No duty punch record found for ${spNumber} on ${dutyDate}.` },
          { status: 404 }
        );
      }

      const beforeSnapshot = {
        dutyEntries: matchedEntries.map((e) => ({
          id: e.id,
          dutyDate: e.dutyDate,
          shiftCode: e.shiftCode,
          dutyInTime: e.dutyInTime,
          dutyOutTime: e.dutyOutTime,
          approvalStatus: e.approvalStatus,
        })),
        approvedAttendance: matchedApproved.map((a) => ({
          id: a.id,
          dutyDate: a.dutyDate,
          shiftCode: a.shiftCode,
          dutyInTime: a.dutyInTime,
          dutyOutTime: a.dutyOutTime,
          attendanceStatus: a.attendanceStatus,
        })),
      };

      await db.transaction(async (tx) => {
        for (const e of matchedEntries) {
          await tx.delete(dutyEntries).where(eq(dutyEntries.id, e.id));
        }
        for (const a of matchedApproved) {
          await tx
            .delete(approvedAttendance)
            .where(eq(approvedAttendance.id, a.id));
        }

        await tx.insert(approvalHistory).values({
          dutyEntryId: matchedEntries[0]?.id ?? null,
          spNumber: emp.spNumber,
          employeeName: emp.fullName,
          dutyDate,
          action: "CORRECTED",
          adminUsername,
          actionTimestamp: nowIst.isoIst,
          details: `Removed duty entry on ${dutyDate}. Reason: ${reason}`,
        });

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: adminUsername,
          actionType: "ADMIN_DUTY_PUNCH_REMOVED",
          targetEntity: "duty_entries",
          targetIdentifier: `${emp.spNumber}:${dutyDate}`,
          beforeSnapshot: JSON.stringify(beforeSnapshot),
          afterSnapshot: JSON.stringify({
            removed: true,
            spNumber: emp.spNumber,
            dutyDate,
            reason,
          }),
          timestampIst: nowIst.isoIst,
        });
      });

      return NextResponse.json({
        success: true,
        message: `Removed duty punch record for ${emp.fullName} (${emp.spNumber}) on ${dutyDate}.`,
      });
    }

    return NextResponse.json(
      { error: `Unknown duty-calendar action "${action}".` },
      { status: 400 }
    );
  } catch (error) {
    console.error("[Admin Duty Calendar POST] Error:", error);
    return NextResponse.json(
      { error: "Failed to save duty punch modification." },
      { status: 500 }
    );
  }
}
