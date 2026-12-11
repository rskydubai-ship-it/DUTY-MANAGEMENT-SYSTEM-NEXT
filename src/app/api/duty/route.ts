import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  approvedAttendance,
  auditLogs,
  dutyEntries,
  employees,
  faceProfiles,
  safetyPasses,
  shiftAssignments,
  userAccounts,
} from "@/db/schema";
import { ensureAdminBootstrapped } from "@/lib/bootstrap";
import { resolveAdminEmployee } from "@/lib/admin-employee";
import {
  computeEffectiveAttendanceStart,
  formatIstTime12h,
  formatToDDMMYYYY,
  getDayOfWeekFromDateStr,
  getNowIST,
  isWorkShiftCode,
  SESSION_COOKIE,
  verifySessionToken,
} from "@/lib/duty-utils";
import {
  BIOMETRIC_MODEL_VERSION,
  FACE_NOT_DETECTED_MESSAGE,
  matchBiometric1To1,
  matchBiometric1ToN,
  resolveIndependentProfilePhotoUrl,
  validateBiometricProbe,
} from "@/lib/biometrics";
import { evaluateEmployeeAccountAccess } from "@/lib/account-guards";
import {
  buildRateLimitExceededResponse,
  checkDistributedRateLimit,
  RATE_LIMIT_RULES,
} from "@/lib/rate-limit";
import { and, desc, eq, isNull, or } from "drizzle-orm";

export const preferredRegion = "sin1";

async function verifyFaceAgainstRegistration(
  rawSp: string,
  probeDescriptor: number[]
): Promise<
  | {
      ok: true;
      spNumber: string;
      confidenceScore: string;
      distance: number;
    }
  | { ok: false; code: string; error: string; status: number }
> {
  if (rawSp) {
    const [targetFace] = await db
      .select({
        spNumber: faceProfiles.spNumber,
        faceDescriptor: faceProfiles.faceDescriptor,
      })
      .from(faceProfiles)
      .where(eq(faceProfiles.spNumber, rawSp));

    const match = matchBiometric1To1(probeDescriptor, targetFace || null);
    if (!match.matched) {
      return {
        ok: false,
        code: match.code,
        error: match.error,
        status: match.status,
      };
    }

    return {
      ok: true,
      spNumber: match.spNumber,
      confidenceScore: match.confidenceScore,
      distance: match.distance,
    };
  }

  // 1:N server-side biometric identification across active registered face profiles
  // Raw embeddings never leave the server.
  const [allProfiles, activeEmps] = await Promise.all([
    db
      .select({
        spNumber: faceProfiles.spNumber,
        faceDescriptor: faceProfiles.faceDescriptor,
      })
      .from(faceProfiles),
    db
      .select({ spNumber: employees.spNumber })
      .from(employees)
      .where(eq(employees.isMasterActive, true)),
  ]);

  const activeSet = new Set(activeEmps.map((e) => e.spNumber));
  const activeProfiles = allProfiles.filter((fp) => activeSet.has(fp.spNumber));

  const match = matchBiometric1ToN(probeDescriptor, activeProfiles);
  if (!match.matched) {
    return {
      ok: false,
      code: match.code,
      error: match.error,
      status: match.status,
    };
  }

  return {
    ok: true,
    spNumber: match.spNumber,
    confidenceScore: match.confidenceScore,
    distance: match.distance,
  };
}

export async function GET(req: NextRequest) {
  try {
    await ensureAdminBootstrapped();
    const { searchParams } = new URL(req.url);
    const token = req.cookies.get(SESSION_COOKIE)?.value;
    const session = verifySessionToken(token);

    if (!session) {
      return NextResponse.json(
        { error: "Sign in to view attendance records." },
        { status: 401 }
      );
    }

    const selfOnly = searchParams.get("self") === "1";
    let spNumber = (searchParams.get("spNumber") || "").trim().toUpperCase();

    if (session.role === "EMPLOYEE") {
      spNumber = session.identifier;
      const [[empRow], [accRow]] = await Promise.all([
        db
          .select({ isMasterActive: employees.isMasterActive })
          .from(employees)
          .where(eq(employees.spNumber, spNumber)),
        db
          .select({ accountStatus: userAccounts.accountStatus })
          .from(userAccounts)
          .where(eq(userAccounts.spNumber, spNumber)),
      ]);
      const access = evaluateEmployeeAccountAccess({
        isMasterActive: empRow?.isMasterActive,
        accountStatus: accRow?.accountStatus,
      });
      if (!access.allowed) {
        return NextResponse.json(
          { error: access.error },
          { status: access.status }
        );
      }
    } else if (selfOnly) {
      const { linkedSpNumber } = await resolveAdminEmployee(session.identifier);
      if (!linkedSpNumber) {
        return NextResponse.json(
          {
            error:
              "No employee record is linked to your administrator account. Link your SP Number in Admin Settings to view your personal dashboard.",
            notLinked: true,
          },
          { status: 404 }
        );
      }
      spNumber = linkedSpNumber;
    } else if (!spNumber) {
      return NextResponse.json(
        { error: "spNumber is required for admin attendance queries." },
        { status: 400 }
      );
    }

    const nowIst = getNowIST();
    const yearParam = parseInt(
      searchParams.get("year") || String(nowIst.year),
      10
    );
    const monthParam = searchParams.get("month") || String(nowIst.month);

    const [[emp], [pass], [faceRef], allApprovedForYear, rawEntries, recentShifts] =
      await Promise.all([
        db.select().from(employees).where(eq(employees.spNumber, spNumber)),
        db
          .select()
          .from(safetyPasses)
          .where(eq(safetyPasses.spNumber, spNumber)),
        db
          .select({ referencePhotoData: faceProfiles.referencePhotoData })
          .from(faceProfiles)
          .where(eq(faceProfiles.spNumber, spNumber)),
        db
          .select()
          .from(approvedAttendance)
          .where(
            and(
              eq(approvedAttendance.spNumber, spNumber),
              eq(approvedAttendance.year, yearParam)
            )
          )
          .orderBy(desc(approvedAttendance.dutyDate)),
        db
          .select()
          .from(dutyEntries)
          .where(eq(dutyEntries.spNumber, spNumber))
          .orderBy(desc(dutyEntries.dutyDate), desc(dutyEntries.id))
          .limit(60),
        db
          .select()
          .from(shiftAssignments)
          .where(eq(shiftAssignments.spNumber, spNumber))
          .orderBy(desc(shiftAssignments.dutyDate), desc(shiftAssignments.id))
          .limit(20),
      ]);

    const filteredApproved =
      monthParam === "ALL"
        ? allApprovedForYear
        : allApprovedForYear.filter(
            (r) => r.month === parseInt(monthParam, 10)
          );

    const filteredPending = rawEntries.filter((entry) => {
      if (entry.approvalStatus !== "PENDING") return false;
      const [y, m] = entry.dutyDate.split("-").map(Number);
      if (y !== yearParam) return false;
      if (monthParam !== "ALL" && m !== parseInt(monthParam, 10)) return false;
      return true;
    });

    let totalDuty = 0;
    let aShiftTotal = 0;
    let bShiftTotal = 0;
    let cShiftTotal = 0;
    let gShiftTotal = 0;
    let totalOffDays = 0;
    let totalLeaves = 0;

    for (const rec of filteredApproved) {
      const shift = rec.shiftCode.toUpperCase();
      if (shift === "A" && rec.attendanceStatus === "Present") {
        aShiftTotal++;
        totalDuty++;
      } else if (shift === "B" && rec.attendanceStatus === "Present") {
        bShiftTotal++;
        totalDuty++;
      } else if (shift === "C" && rec.attendanceStatus === "Present") {
        cShiftTotal++;
        totalDuty++;
      } else if (shift === "G" && rec.attendanceStatus === "Present") {
        gShiftTotal++;
        totalDuty++;
      } else if (shift === "OFF" || rec.attendanceStatus === "OFF") {
        totalOffDays++;
      } else if (shift === "LEAVE" || rec.attendanceStatus === "Leave") {
        totalLeaves++;
      }
    }

    const records = [
      ...filteredPending.map((p) => ({
        id: `pending-${p.id}`,
        dutyEntryId: p.id,
        dutyDate: p.dutyDate,
        displayDate: formatToDDMMYYYY(p.dutyDate),
        dayOfWeek: getDayOfWeekFromDateStr(p.dutyDate),
        shiftCode: p.shiftCode,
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
        isOvernightShift: p.shiftCode === "C",
        approvalStatus: "PENDING",
      })),
      ...filteredApproved.map((a) => ({
        id: `approved-${a.id}`,
        recordId: a.id,
        dutyEntryId: a.dutyEntryId,
        dutyDate: a.dutyDate,
        displayDate: formatToDDMMYYYY(a.dutyDate),
        dayOfWeek: a.dayOfWeek,
        shiftCode: a.shiftCode,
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
        isOvernightShift: a.isOvernightShift,
        approvalStatus: "APPROVED",
      })),
    ].sort((a, b) => b.dutyDate.localeCompare(a.dutyDate));

    return NextResponse.json({
      employee: emp
        ? {
            ...emp,
            // STRICT SEPARATION: Never expose registration biometric capture as Profile DP
            profilePhotoUrl: resolveIndependentProfilePhotoUrl(
              emp.profilePhotoUrl,
              faceRef?.referencePhotoData
            ),
            department: emp.department || "DISPATCH",
            skillMatrix: emp.skillMatrix || "UNVERIFIED",
          }
        : null,
      safetyPass: pass || null,
      filters: { year: yearParam, month: monthParam },
      summary: {
        totalDuty,
        aShiftTotal,
        bShiftTotal,
        cShiftTotal,
        gShiftTotal,
        totalOffDays,
        totalLeaves,
        pendingCount: filteredPending.length,
      },
      records,
      shiftHistory: recentShifts,
      rawEntries: rawEntries.slice(0, 20),
    });
  } catch (error) {
    console.error("[Duty GET] Error:", error);
    return NextResponse.json(
      { error: "Failed to load attendance data." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const rateResult = await checkDistributedRateLimit(
      req,
      RATE_LIMIT_RULES.DUTY_POST
    );
    if (!rateResult.allowed) {
      return buildRateLimitExceededResponse(
        rateResult,
        RATE_LIMIT_RULES.DUTY_POST
      );
    }

    await ensureAdminBootstrapped();
    const body = await req.json();
    const punchType = body.punchType as "DUTY_IN" | "DUTY_OUT";
    const method = body.method as
      | "FACE_RECOGNITION"
      | "SP_NUMBER_PUNCH"
      | "ADMIN_ENTRY";
    const rawSp = String(body.spNumber || "").trim().toUpperCase();
    const requestedShift = String(body.shiftCode || "").trim().toUpperCase();

    const nowIst = getNowIST();
    let verifiedSpNumber = "";
    let faceConfidenceScore: string | null = null;
    let faceLivenessMethod: string | null = null;
    let resolvedMethod: "FACE_RECOGNITION" | "SP_NUMBER_PUNCH" =
      method === "FACE_RECOGNITION" ? "FACE_RECOGNITION" : "SP_NUMBER_PUNCH";

    if (punchType === "DUTY_IN" || punchType === "DUTY_OUT") {
      if (method === "FACE_RECOGNITION") {
        // CASE C & Quality/Liveness Gate: Reject empty/non-human/multi-face/spoofed probes before matching
        const probeValidation = validateBiometricProbe(
          body.faceDescriptor,
          "ATTENDANCE"
        );
        if (!probeValidation.ok || !probeValidation.descriptor) {
          return NextResponse.json(
            {
              code: probeValidation.code || "FACE_NOT_DETECTED",
              error: probeValidation.error || FACE_NOT_DETECTED_MESSAGE,
            },
            { status: 400 }
          );
        }

        // CASE A (matched) vs CASE B (face detected but not matched)
        const match = await verifyFaceAgainstRegistration(
          rawSp,
          probeValidation.descriptor
        );
        if (!match.ok) {
          return NextResponse.json(
            { code: match.code, error: match.error },
            { status: match.status }
          );
        }
        verifiedSpNumber = match.spNumber;
        faceConfidenceScore = match.confidenceScore;
        faceLivenessMethod =
          probeValidation.payload?.liveness?.method || "BLINK";
        resolvedMethod = "FACE_RECOGNITION";
      } else {
        // Option 1: Enter SP Number (supported for BOTH Duty IN and Duty OUT)
        if (!rawSp) {
          return NextResponse.json(
            {
              error: `SP Number is required for ${punchType === "DUTY_IN" ? "Duty IN" : "Duty OUT"}.`,
            },
            { status: 400 }
          );
        }
        verifiedSpNumber = rawSp;
        resolvedMethod = "SP_NUMBER_PUNCH";
      }
    } else {
      return NextResponse.json(
        { error: "Invalid punchType. Expected DUTY_IN or DUTY_OUT." },
        { status: 400 }
      );
    }

    const [emp] = await db
      .select()
      .from(employees)
      .where(eq(employees.spNumber, verifiedSpNumber));

    if (!emp || !emp.isMasterActive) {
      return NextResponse.json(
        {
          error: `Active employee record not found for SP Number ${verifiedSpNumber}.`,
        },
        { status: 404 }
      );
    }

    const [account] = await db
      .select({ accountStatus: userAccounts.accountStatus })
      .from(userAccounts)
      .where(eq(userAccounts.spNumber, verifiedSpNumber));

    if (
      account &&
      (account.accountStatus === "DEACTIVATED" ||
        account.accountStatus === "REJECTED")
    ) {
      return NextResponse.json(
        {
          error: `Account for ${verifiedSpNumber} is ${account.accountStatus}. Contact the Administrator.`,
        },
        { status: 403 }
      );
    }

    if (punchType === "DUTY_IN") {
      // Shift selection is MANDATORY during Duty IN (Shift A, B, C, or G)
      if (!isWorkShiftCode(requestedShift)) {
        return NextResponse.json(
          {
            error:
              "Please select a shift (Shift A, Shift B, Shift C, or Shift G) before confirming Duty IN.",
          },
          { status: 400 }
        );
      }

      const existingToday = await db
        .select()
        .from(dutyEntries)
        .where(
          and(
            eq(dutyEntries.spNumber, verifiedSpNumber),
            eq(dutyEntries.dutyDate, nowIst.dateStr)
          )
        );

      const activeEntry = existingToday.find(
        (e) => e.approvalStatus !== "REJECTED"
      );

      if (activeEntry && activeEntry.dutyInTime) {
        return NextResponse.json(
          {
            code: "ALREADY_PUNCHED_IN",
            alreadyPunchedIn: true,
            message:
              "Already Registered! You have already punched in for this duty.",
            error: `Duplicate Duty IN blocked: ${emp.fullName} (${verifiedSpNumber}) already punched IN at ${activeEntry.dutyInTime} on ${formatToDDMMYYYY(nowIst.dateStr)}.`,
          },
          { status: 409 }
        );
      }

      // Attendance Start Time = Later of (Actual Punch IN Time, Scheduled Shift Start Time)
      // Preserves BOTH `actual_punch_in_at` (audit) and `attendance_start_at` (effective display/calc).
      const timing = computeEffectiveAttendanceStart({
        shiftCode: requestedShift,
        dutyDate: nowIst.dateStr,
        actualPunchInDate: nowIst.nowDate,
      });

      const methodLabel =
        resolvedMethod === "FACE_RECOGNITION"
          ? "Face Verification"
          : "SP Number Verification";
      const remarks = timing.wasAdjustedToShiftStart
        ? `Duty IN via ${methodLabel} (Shift ${timing.shiftCode} · Actual IN ${timing.actualPunchInDisplay} → Effective Start ${timing.effectiveDutyInTime})`
        : `Duty IN via ${methodLabel} (Shift ${timing.shiftCode} · IN ${timing.effectiveDutyInTime})`;

      const [created] = await db.transaction(async (tx) => {
        const inserted = await tx
          .insert(dutyEntries)
          .values({
            spNumber: verifiedSpNumber,
            employeeId: emp.id,
            employeeName: emp.fullName,
            dutyDate: nowIst.dateStr,
            shiftCode: timing.shiftCode,
            scheduledTiming: timing.scheduledTiming,
            scheduledStartTime: timing.scheduledStartTime,
            scheduledEndTime: timing.scheduledEndTime,
            dutyInTime: timing.effectiveDutyInTime,
            dutyInTimestamp: nowIst.isoIst,
            actualPunchInAt: timing.actualPunchInAt,
            attendanceStartAt: timing.attendanceStartAt,
            dutyInMethod: resolvedMethod,
            dutyInFaceScore: faceConfidenceScore,
            dutyOutTime: null,
            dutyOutTimestamp: null,
            actualPunchOutAt: null,
            isAutoPunchOut: false,
            approvalStatus: "PENDING",
            remarks,
          })
          .returning();

        await tx.insert(auditLogs).values({
          actorRole: "EMPLOYEE",
          actorIdentifier: verifiedSpNumber,
          actionType: "DUTY_IN_PUNCH",
          targetEntity: "duty_entries",
          targetIdentifier: String(inserted[0].id),
          afterSnapshot: JSON.stringify({
            dutyDate: nowIst.dateStr,
            shiftCode: timing.shiftCode,
            scheduledStartTime: timing.scheduledStartTime,
            scheduledEndTime: timing.scheduledEndTime,
            actualPunchInAt: timing.actualPunchInAt.toISOString(),
            actualPunchInTime: timing.actualPunchInDisplay,
            attendanceStartAt: timing.attendanceStartAt.toISOString(),
            effectiveDutyInTime: timing.effectiveDutyInTime,
            wasAdjustedToShiftStart: timing.wasAdjustedToShiftStart,
            dutyInMethod: resolvedMethod,
            faceScore: faceConfidenceScore,
            biometricModel:
              resolvedMethod === "FACE_RECOGNITION"
                ? BIOMETRIC_MODEL_VERSION
                : null,
            livenessMethod: faceLivenessMethod,
          }),
          timestampIst: nowIst.isoIst,
        });

        return inserted;
      });

      return NextResponse.json({
        success: true,
        entry: created,
        employee: emp,
        faceConfidenceScore,
        message: timing.wasAdjustedToShiftStart
          ? `Duty IN recorded for ${emp.fullName} (${verifiedSpNumber}) — Shift ${timing.shiftCode}. Effective Attendance Start: ${timing.effectiveDutyInTime} (Actual Punch IN: ${timing.actualPunchInDisplay}). Pending Admin Approval.`
          : `Duty IN recorded for ${emp.fullName} (${verifiedSpNumber}) at ${timing.effectiveDutyInTime} IST (Shift ${timing.shiftCode}, ${resolvedMethod === "FACE_RECOGNITION" ? "Face Verified" : "SP Verified"}). Pending Admin Approval.`,
      });
    }

    // DUTY_OUT: find the latest open IN entry (supports overnight Shift C across midnight!)
    const recentEntries = await db
      .select()
      .from(dutyEntries)
      .where(eq(dutyEntries.spNumber, verifiedSpNumber))
      .orderBy(desc(dutyEntries.id))
      .limit(10);

    const openInEntry = recentEntries.find(
      (e) =>
        Boolean(e.dutyInTime) &&
        !e.dutyOutTime &&
        e.approvalStatus !== "REJECTED"
    );

    if (!openInEntry) {
      const alreadyOutToday = recentEntries.find(
        (e) =>
          e.dutyDate === nowIst.dateStr &&
          Boolean(e.dutyInTime) &&
          Boolean(e.dutyOutTime)
      );
      if (alreadyOutToday) {
        return NextResponse.json(
          {
            error: alreadyOutToday.isAutoPunchOut
              ? `Duty OUT for ${emp.fullName} (${verifiedSpNumber}) was already auto-generated at ${alreadyOutToday.dutyOutTime} (AUTO PUNCH OUT). Contact Admin if a correction is needed.`
              : `Duplicate Duty OUT blocked: ${emp.fullName} (${verifiedSpNumber}) already punched OUT at ${alreadyOutToday.dutyOutTime}.`,
          },
          { status: 409 }
        );
      }

      return NextResponse.json(
        {
          error: `No active Duty IN found for ${emp.fullName} (${verifiedSpNumber}). Please punch Duty IN first.`,
        },
        { status: 400 }
      );
    }

    const isOvernightC =
      openInEntry.shiftCode === "C" && openInEntry.dutyDate !== nowIst.dateStr;

    const [updated] = await db.transaction(async (tx) => {
      const rows = await tx
        .update(dutyEntries)
        .set({
          dutyOutTime: nowIst.timeStr,
          dutyOutTimestamp: nowIst.isoIst,
          actualPunchOutAt: nowIst.nowDate,
          dutyOutMethod: resolvedMethod,
          dutyOutFaceScore: faceConfidenceScore,
          isAutoPunchOut: false,
          approvalStatus: "PENDING",
          remarks: isOvernightC
            ? `Overnight Shift C (${openInEntry.dutyDate}): IN ${openInEntry.dutyInTime} → OUT ${nowIst.timeStr} (Next Day, ${resolvedMethod === "FACE_RECOGNITION" ? "Face Verified" : "SP Verified"})`
            : `Shift ${openInEntry.shiftCode}: IN (${openInEntry.dutyInTime}) → OUT (${nowIst.timeStr}) completed (${resolvedMethod === "FACE_RECOGNITION" ? "Face Verified" : "SP Verified"})`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(dutyEntries.id, openInEntry.id),
            or(isNull(dutyEntries.dutyOutTime), eq(dutyEntries.dutyOutTime, ""))
          )
        )
        .returning();

      if (rows.length === 0) {
        return [];
      }

      // If Admin had already approved the Duty IN while Duty OUT was PENDING,
      // update that approved_attendance row with the actual Duty OUT time too.
      await tx
        .update(approvedAttendance)
        .set({
          dutyOutTime: nowIst.timeStr,
          actualPunchOutAt: nowIst.nowDate,
          isAutoPunchOut: false,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(approvedAttendance.dutyEntryId, rows[0].id),
            or(
              eq(approvedAttendance.dutyOutTime, "PENDING"),
              eq(approvedAttendance.dutyOutTime, "")
            )
          )
        );

      await tx.insert(auditLogs).values({
        actorRole: "EMPLOYEE",
        actorIdentifier: verifiedSpNumber,
        actionType: "DUTY_OUT_PUNCH",
        targetEntity: "duty_entries",
        targetIdentifier: String(rows[0].id),
        afterSnapshot: JSON.stringify({
          dutyDate: rows[0].dutyDate,
          shiftCode: rows[0].shiftCode,
          dutyInTime: rows[0].dutyInTime,
          dutyOutTime: nowIst.timeStr,
          actualPunchOutAt: nowIst.nowDate.toISOString(),
          dutyOutMethod: resolvedMethod,
          faceScore: faceConfidenceScore,
          biometricModel:
            resolvedMethod === "FACE_RECOGNITION"
              ? BIOMETRIC_MODEL_VERSION
              : null,
          livenessMethod: faceLivenessMethod,
          isOvernightC,
        }),
        timestampIst: nowIst.isoIst,
      });

      return rows;
    });

    if (!updated) {
      return NextResponse.json(
        {
          error: `Duty OUT was already recorded for ${emp.fullName} (${verifiedSpNumber}). Duplicate Duty OUT blocked.`,
        },
        { status: 409 }
      );
    }

    return NextResponse.json({
      success: true,
      entry: updated,
      employee: emp,
      faceConfidenceScore,
      message: `Duty OUT recorded for ${emp.fullName} (${verifiedSpNumber}) — Shift ${openInEntry.shiftCode} at ${nowIst.timeStr} IST (${resolvedMethod === "FACE_RECOGNITION" ? "Face Verified" : "SP Verified"})${isOvernightC ? ` — credited to overnight Shift C on ${formatToDDMMYYYY(openInEntry.dutyDate)}` : ""}.`,
    });
  } catch (error) {
    console.error("[Duty POST] Error:", error);
    return NextResponse.json(
      { error: "Failed to process duty punch." },
      { status: 500 }
    );
  }
}
