import { NextRequest, NextResponse } from "next/server";
import { db, getPool } from "@/db";
import {
  approvedAttendance,
  auditLogs,
  dutyEntries,
  employees,
  faceProfiles,
  leaveRecords,
  offDayRecords,
  safetyPasses,
  shiftAssignments,
  userAccounts,
} from "@/db/schema";
import { resolveAdminEmployee } from "@/lib/admin-employee";
import { notifyAllAuthorizedAdminsForApproval } from "@/lib/admin-push-service";
import {
  computeAttendanceSummaryAndRecords,
  resolveEffectiveJoiningDateIst,
} from "@/lib/attendance-summary";
import { selectSafetyPassBySp } from "@/lib/safety-pass-db";
import { resolveSafetyPassForClient } from "@/lib/supabase";
import {
  computeEffectiveAttendanceStart,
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
  validateBiometricProbe,
} from "@/lib/biometrics";
import { evaluateEmployeeAccountAccess } from "@/lib/account-guards";
import {
  buildRateLimitExceededResponse,
  checkDistributedRateLimit,
  RATE_LIMIT_RULES,
} from "@/lib/rate-limit";
import { and, desc, eq, inArray, isNull, like, or } from "drizzle-orm";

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
  // Single indexed JOIN (omits multi-MB reference_photo_data; raw embeddings stay server-side).
  const activeProfilesRes = await getPool().query<{
    sp_number: string;
    face_descriptor: string;
  }>(
    `
      SELECT fp.sp_number, fp.face_descriptor
      FROM face_profiles fp
      INNER JOIN employees e ON e.sp_number = fp.sp_number
      WHERE e.is_master_active = TRUE
    `
  );
  const activeProfiles = activeProfilesRes.rows.map((r) => ({
    spNumber: r.sp_number,
    faceDescriptor: r.face_descriptor,
  }));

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

interface PortalProfileRow {
  id: number;
  sp_number: string;
  full_name: string;
  department: string;
  designation: string;
  skill_matrix: string | null;
  uan_number: string | null;
  esic_number: string | null;
  phone_number: string | null;
  default_shift: string;
  profile_photo_url: string | null;
  is_master_active: boolean;
  created_at: Date | string | null;
  account_status: string | null;
  registered_phone: string | null;
}

export async function GET(req: NextRequest) {
  try {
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
    const safetyPassOnly = searchParams.get("safetyPassOnly") === "1";
    const calendarOnly = searchParams.get("calendarOnly") === "1";
    const includePassImage = searchParams.get("includePassImage") === "1";
    const includeShifts = searchParams.get("includeShifts") === "1";
    const requestedSpNumber = (searchParams.get("spNumber") || "")
      .trim()
      .toUpperCase();
    let spNumber = requestedSpNumber;

    if (session.role === "EMPLOYEE") {
      if (safetyPassOnly && requestedSpNumber && requestedSpNumber !== session.identifier) {
        return NextResponse.json(
          { error: "Forbidden: You can only view your own Safety Pass." },
          { status: 403, headers: { "Cache-Control": "private, no-store" } }
        );
      }
      spNumber = session.identifier;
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

    // Fast on-demand Safety Pass image fetch ONLY when employee clicks VIEW SAFETY PASS
    // Mints a fresh short-lived signed URL when backed by private Supabase Storage
    if (safetyPassOnly) {
      if (session.role === "EMPLOYEE") {
        const [[empRow], [accRow], pass] = await Promise.all([
          db
            .select({ isMasterActive: employees.isMasterActive })
            .from(employees)
            .where(eq(employees.spNumber, spNumber)),
          db
            .select({ accountStatus: userAccounts.accountStatus })
            .from(userAccounts)
            .where(eq(userAccounts.spNumber, spNumber)),
          selectSafetyPassBySp(spNumber),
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
        const resolved = await resolveSafetyPassForClient(pass);
        return NextResponse.json(
          { safetyPass: resolved },
          { headers: { "Cache-Control": "private, no-store" } }
        );
      }

      const pass = await selectSafetyPassBySp(spNumber);
      const resolved = await resolveSafetyPassForClient(pass);
      return NextResponse.json(
        { safetyPass: resolved },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const nowIst = getNowIST();
    const yearParam = parseInt(
      searchParams.get("year") || String(nowIst.year),
      10
    );
    const monthParam = searchParams.get("month") || String(nowIst.month);
    const monthNum =
      monthParam === "ALL" ? null : parseInt(monthParam, 10);
    const validMonth =
      monthNum !== null &&
      Number.isInteger(monthNum) &&
      monthNum >= 1 &&
      monthNum <= 12
        ? monthNum
        : null;
    const dutyDatePrefix = validMonth
      ? `${yearParam}-${String(validMonth).padStart(2, "0")}-`
      : `${yearParam}-`;

    // Build SQL-filtered queries (fetches ONLY selected month + PENDING entries in DB,
    // computes DP vs biometric reference separation in SQL without sending face blobs over the wire,
    // and omits multi-MB safetyPass.passImageData until VIEW SAFETY PASS is clicked).
    const profileQuery = calendarOnly
      ? getPool().query<{
          is_master_active: boolean;
          created_at: Date | string | null;
          account_status: string | null;
        }>(
          `
            SELECT e.is_master_active, e.created_at, ua.account_status
            FROM employees e
            LEFT JOIN user_accounts ua ON ua.sp_number = e.sp_number
            WHERE e.sp_number = $1
            LIMIT 1
          `,
          [spNumber]
        )
      : getPool().query<PortalProfileRow>(
          `
            SELECT
              e.id,
              e.sp_number,
              e.full_name,
              e.department,
              e.designation,
              e.skill_matrix,
              e.uan_number,
              e.esic_number,
              e.phone_number,
              e.default_shift,
              CASE
                WHEN e.profile_photo_url IS NOT NULL
                  AND e.profile_photo_url <> ''
                  AND e.profile_photo_url IS DISTINCT FROM (
                    SELECT fp.reference_photo_data
                    FROM face_profiles fp
                    WHERE fp.sp_number = e.sp_number
                    LIMIT 1
                  )
                THEN e.profile_photo_url
                ELSE NULL
              END AS profile_photo_url,
              e.is_master_active,
              e.created_at,
              ua.account_status,
              ua.phone_number AS registered_phone
            FROM employees e
            LEFT JOIN user_accounts ua ON ua.sp_number = e.sp_number
            WHERE e.sp_number = $1
            LIMIT 1
          `,
          [spNumber]
        );

    const passQuery = calendarOnly
      ? Promise.resolve([])
      : includePassImage
        ? selectSafetyPassBySp(spNumber).then((row) => (row ? [row] : []))
        : db
            .select({
              id: safetyPasses.id,
              spNumber: safetyPasses.spNumber,
              employeeId: safetyPasses.employeeId,
              passNumber: safetyPasses.passNumber,
              issueDate: safetyPasses.issueDate,
              expiryDate: safetyPasses.expiryDate,
              hazardClearanceLevel: safetyPasses.hazardClearanceLevel,
              issuedByAdmin: safetyPasses.issuedByAdmin,
              isActive: safetyPasses.isActive,
            })
            .from(safetyPasses)
            .where(eq(safetyPasses.spNumber, spNumber));

    const approvedConditions = [
      eq(approvedAttendance.spNumber, spNumber),
      eq(approvedAttendance.year, yearParam),
    ];
    if (validMonth !== null) {
      approvedConditions.push(eq(approvedAttendance.month, validMonth));
    }

    const [
      profileRes,
      passRows,
      filteredApproved,
      filteredPending,
      filteredOffDays,
      filteredLeaves,
      periodShiftExceptions,
      earliestRecordRes,
      recentShifts,
    ] = await Promise.all([
      profileQuery,
      passQuery,
      db
        .select()
        .from(approvedAttendance)
        .where(and(...approvedConditions))
        .orderBy(desc(approvedAttendance.dutyDate)),
      db
        .select()
        .from(dutyEntries)
        .where(
          and(
            eq(dutyEntries.spNumber, spNumber),
            eq(dutyEntries.approvalStatus, "PENDING"),
            like(dutyEntries.dutyDate, `${dutyDatePrefix}%`)
          )
        )
        .orderBy(desc(dutyEntries.dutyDate), desc(dutyEntries.id))
        .limit(60),
      db
        .select({
          id: offDayRecords.id,
          offDate: offDayRecords.offDate,
          reason: offDayRecords.reason,
        })
        .from(offDayRecords)
        .where(
          and(
            eq(offDayRecords.spNumber, spNumber),
            like(offDayRecords.offDate, `${dutyDatePrefix}%`)
          )
        ),
      db
        .select({
          id: leaveRecords.id,
          leaveDate: leaveRecords.leaveDate,
          leaveType: leaveRecords.leaveType,
          reason: leaveRecords.reason,
        })
        .from(leaveRecords)
        .where(
          and(
            eq(leaveRecords.spNumber, spNumber),
            like(leaveRecords.leaveDate, `${dutyDatePrefix}%`)
          )
        ),
      db
        .select({
          dutyDate: shiftAssignments.dutyDate,
          shiftCode: shiftAssignments.shiftCode,
        })
        .from(shiftAssignments)
        .where(
          and(
            eq(shiftAssignments.spNumber, spNumber),
            like(shiftAssignments.dutyDate, `${dutyDatePrefix}%`),
            inArray(shiftAssignments.shiftCode, ["OFF", "LEAVE"])
          )
        ),
      getPool().query<{ earliest_date: string | null }>(
        `
          SELECT MIN(d) AS earliest_date
          FROM (
            SELECT MIN(duty_date) AS d FROM approved_attendance WHERE sp_number = $1
            UNION ALL
            SELECT MIN(duty_date) AS d FROM duty_entries WHERE sp_number = $1 AND approval_status <> 'REJECTED'
            UNION ALL
            SELECT MIN(off_date) AS d FROM off_day_records WHERE sp_number = $1
            UNION ALL
            SELECT MIN(leave_date) AS d FROM leave_records WHERE sp_number = $1
          ) t
          WHERE d IS NOT NULL AND d <> ''
        `,
        [spNumber]
      ),
      includeShifts
        ? db
            .select()
            .from(shiftAssignments)
            .where(eq(shiftAssignments.spNumber, spNumber))
            .orderBy(desc(shiftAssignments.dutyDate), desc(shiftAssignments.id))
            .limit(20)
        : Promise.resolve([]),
    ]);

    const profileRow = profileRes?.rows?.[0] || null;

    if (session.role === "EMPLOYEE") {
      const access = evaluateEmployeeAccountAccess({
        isMasterActive: profileRow?.is_master_active,
        accountStatus: profileRow?.account_status,
      });
      if (!access.allowed) {
        return NextResponse.json(
          { error: access.error },
          { status: access.status }
        );
      }
    }

    const fullProfile = !calendarOnly
      ? (profileRow as PortalProfileRow | null)
      : null;
    const rawPass = passRows[0] || null;
    const passPayload = rawPass
      ? includePassImage && "passImageData" in rawPass
        ? await resolveSafetyPassForClient(rawPass)
        : {
            ...rawPass,
            passImageData: "",
          }
      : null;

    const joiningDateIst = resolveEffectiveJoiningDateIst({
      employeeCreatedAt: profileRow?.created_at ?? null,
      earliestRecordDate: earliestRecordRes?.rows?.[0]?.earliest_date ?? null,
    });

    const { summary, records } = computeAttendanceSummaryAndRecords({
      year: yearParam,
      month: validMonth,
      todayDateIst: nowIst.dateStr,
      joiningDateIst,
      approvedRows: filteredApproved,
      pendingRows: filteredPending,
      offDayRows: filteredOffDays,
      leaveRows: filteredLeaves,
      shiftExceptionRows: periodShiftExceptions,
    });

    return NextResponse.json(
      {
        employee: fullProfile
          ? {
              id: fullProfile.id,
              spNumber: fullProfile.sp_number,
              fullName: fullProfile.full_name,
              department: fullProfile.department || "DISPATCH",
              designation: fullProfile.designation,
              skillMatrix: fullProfile.skill_matrix || "UNVERIFIED",
              uanNumber: fullProfile.uan_number,
              esicNumber: fullProfile.esic_number,
              phoneNumber:
                fullProfile.registered_phone || fullProfile.phone_number,
              defaultShift: fullProfile.default_shift,
              // STRICT SEPARATION enforced in SQL above (IS DISTINCT FROM face_profiles)
              profilePhotoUrl: fullProfile.profile_photo_url,
              isMasterActive: fullProfile.is_master_active,
              accountStatus: fullProfile.account_status || undefined,
            }
          : null,
        safetyPass: passPayload,
        filters: { year: yearParam, month: monthParam },
        todayDateIst: nowIst.dateStr,
        joiningDateIst,
        summary,
        records,
        shiftHistory: recentShifts,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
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

    const isOffDayRequest =
      punchType === "DUTY_IN" && requestedShift === "OFF";

    if (
      punchType === "DUTY_IN" &&
      !isOffDayRequest &&
      !isWorkShiftCode(requestedShift)
    ) {
      return NextResponse.json(
        {
          error:
            "Please select a shift (Shift A, Shift B, Shift C, Shift G, or Off Day) before confirming.",
        },
        { status: 400 }
      );
    }

    // Parallelize lean employee (no profile_photo_url blob), account status,
    // today/open duty entries, and today's off-day check into ONE DB round-trip.
    const [[emp], [account], dutyContextEntries, [existingOffRecord], [existingApprovedToday]] =
      await Promise.all([
        db
          .select({
            id: employees.id,
            spNumber: employees.spNumber,
            fullName: employees.fullName,
            department: employees.department,
            designation: employees.designation,
            skillMatrix: employees.skillMatrix,
            isMasterActive: employees.isMasterActive,
          })
          .from(employees)
          .where(eq(employees.spNumber, verifiedSpNumber)),
        db
          .select({ accountStatus: userAccounts.accountStatus })
          .from(userAccounts)
          .where(eq(userAccounts.spNumber, verifiedSpNumber)),
        punchType === "DUTY_IN"
          ? db
              .select()
              .from(dutyEntries)
              .where(
                and(
                  eq(dutyEntries.spNumber, verifiedSpNumber),
                  eq(dutyEntries.dutyDate, nowIst.dateStr)
                )
              )
          : db
              .select()
              .from(dutyEntries)
              .where(eq(dutyEntries.spNumber, verifiedSpNumber))
              .orderBy(desc(dutyEntries.id))
              .limit(10),
        db
          .select({ id: offDayRecords.id, offDate: offDayRecords.offDate })
          .from(offDayRecords)
          .where(
            and(
              eq(offDayRecords.spNumber, verifiedSpNumber),
              eq(offDayRecords.offDate, nowIst.dateStr)
            )
          )
          .limit(1),
        db
          .select({
            id: approvedAttendance.id,
            shiftCode: approvedAttendance.shiftCode,
            attendanceStatus: approvedAttendance.attendanceStatus,
          })
          .from(approvedAttendance)
          .where(
            and(
              eq(approvedAttendance.spNumber, verifiedSpNumber),
              eq(approvedAttendance.dutyDate, nowIst.dateStr)
            )
          )
          .limit(1),
      ]);

    if (!emp || !emp.isMasterActive) {
      return NextResponse.json(
        {
          error: `Active employee record not found for SP Number ${verifiedSpNumber}.`,
        },
        { status: 404 }
      );
    }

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

    const isAlreadyOffToday =
      Boolean(existingOffRecord) ||
      (existingApprovedToday &&
        (existingApprovedToday.shiftCode.toUpperCase() === "OFF" ||
          existingApprovedToday.attendanceStatus === "OFF"));

    if (punchType === "DUTY_IN" && isOffDayRequest) {
      if (isAlreadyOffToday) {
        return NextResponse.json(
          {
            code: "ALREADY_OFF_DAY",
            alreadyOffDay: true,
            error: `Off Day is already recorded for ${emp.fullName} (${verifiedSpNumber}) on ${formatToDDMMYYYY(nowIst.dateStr)}.`,
          },
          { status: 409 }
        );
      }

      const activeWorkEntryToday = dutyContextEntries.find(
        (e) => e.approvalStatus !== "REJECTED" && Boolean(e.dutyInTime)
      );
      const approvedPresentToday =
        existingApprovedToday &&
        existingApprovedToday.attendanceStatus === "Present" &&
        isWorkShiftCode(existingApprovedToday.shiftCode.toUpperCase());

      if (activeWorkEntryToday || approvedPresentToday) {
        return NextResponse.json(
          {
            code: "ALREADY_PUNCHED_IN",
            alreadyPunchedIn: true,
            error: `Duty IN is already recorded for ${emp.fullName} (${verifiedSpNumber}) on ${formatToDDMMYYYY(nowIst.dateStr)}. Contact Admin if you need to change today to Off Day.`,
          },
          { status: 409 }
        );
      }

      const methodLabel =
        resolvedMethod === "FACE_RECOGNITION"
          ? "Face Verification"
          : "SP Number Verification";
      const dayOfWeek = getDayOfWeekFromDateStr(nowIst.dateStr);

      // Save Off Day strictly in `off_day_records` + `approved_attendance` (OFF).
      // Deliberately does NOT insert a `duty_entries` row so no Duty OUT or pending
      // punch-out is ever created, no duty hours are calculated, and salary/OT are unaffected.
      await db.transaction(async (tx) => {
        await tx
          .insert(offDayRecords)
          .values({
            spNumber: verifiedSpNumber,
            employeeId: emp.id,
            offDate: nowIst.dateStr,
            reason: `Employee Marked Off Day (${methodLabel})`,
            assignedBy: verifiedSpNumber,
          })
          .onConflictDoNothing();

        await tx
          .insert(approvedAttendance)
          .values({
            dutyEntryId: null,
            spNumber: verifiedSpNumber,
            employeeId: emp.id,
            employeeName: emp.fullName,
            dutyDate: nowIst.dateStr,
            year: nowIst.year,
            month: nowIst.month,
            dayOfWeek,
            shiftCode: "OFF",
            scheduledTiming: "----",
            dutyInTime: "----",
            dutyOutTime: "----",
            isOvernightShift: false,
            isAutoPunchOut: false,
            attendanceStatus: "OFF",
            approvedBy: verifiedSpNumber,
            approvedAt: nowIst.isoIst,
          })
          .onConflictDoUpdate({
            target: [approvedAttendance.spNumber, approvedAttendance.dutyDate],
            set: {
              dutyEntryId: null,
              shiftCode: "OFF",
              scheduledTiming: "----",
              dutyInTime: "----",
              dutyOutTime: "----",
              isOvernightShift: false,
              isAutoPunchOut: false,
              attendanceStatus: "OFF",
              approvedBy: verifiedSpNumber,
              approvedAt: nowIst.isoIst,
              updatedAt: new Date(),
            },
          });

        await tx.insert(auditLogs).values({
          actorRole: "EMPLOYEE",
          actorIdentifier: verifiedSpNumber,
          actionType: "OFF_DAY_MARKED",
          targetEntity: "off_day_records",
          targetIdentifier: `${verifiedSpNumber}:${nowIst.dateStr}`,
          afterSnapshot: JSON.stringify({
            offDate: nowIst.dateStr,
            shiftCode: "OFF",
            attendanceStatus: "OFF",
            method: resolvedMethod,
            faceScore: faceConfidenceScore,
          }),
          timestampIst: nowIst.isoIst,
        });
      });

      return NextResponse.json({
        success: true,
        isOffDay: true,
        offDate: nowIst.dateStr,
        employee: emp,
        faceConfidenceScore,
        message: `Off Day recorded for ${emp.fullName} (${verifiedSpNumber}) on ${formatToDDMMYYYY(nowIst.dateStr)} (${resolvedMethod === "FACE_RECOGNITION" ? "Face Verified" : "SP Verified"}). No Duty OUT is required.`,
      });
    }

    if (punchType === "DUTY_IN") {
      // Shift selection is MANDATORY during Duty IN (Shift A, B, C, or G)
      if (!isWorkShiftCode(requestedShift)) {
        return NextResponse.json(
          {
            error:
              "Please select a shift (Shift A, Shift B, Shift C, Shift G, or Off Day) before confirming.",
          },
          { status: 400 }
        );
      }

      if (isAlreadyOffToday) {
        return NextResponse.json(
          {
            code: "ALREADY_OFF_DAY",
            alreadyOffDay: true,
            error: `Today (${formatToDDMMYYYY(nowIst.dateStr)}) is already recorded as an Off Day for ${emp.fullName} (${verifiedSpNumber}). Contact Admin if you need to change it to a duty shift.`,
          },
          { status: 409 }
        );
      }

      const existingToday = dutyContextEntries;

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

      // Notify ALL active authorized Admins strictly AFTER Duty IN transaction commits
      await notifyAllAuthorizedAdminsForApproval({
        eventKey: `duty-in:${created.id}`,
        eventType: "DUTY_APPROVAL",
        approvalRequestId: String(created.id),
        title: "New Duty Approval Required",
        body: `${emp.fullName} (${verifiedSpNumber}) submitted Shift ${timing.shiftCode} duty attendance for ${formatToDDMMYYYY(nowIst.dateStr)}.`,
        targetSubSection: "DUTY",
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
    const recentEntries = dutyContextEntries;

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

      if (isAlreadyOffToday) {
        return NextResponse.json(
          {
            error: `Today (${formatToDDMMYYYY(nowIst.dateStr)}) is recorded as an Off Day for ${emp.fullName} (${verifiedSpNumber}). Duty OUT is not required.`,
          },
          { status: 400 }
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

    // Only emit a new notification on Duty OUT if Admin had already approved the Duty IN
    // (transitioning APPROVED -> PENDING creates a genuine new review event; avoids duplicate
    // notifications when the entry is already awaiting approval from Duty IN).
    if (openInEntry.approvalStatus === "APPROVED") {
      await notifyAllAuthorizedAdminsForApproval({
        eventKey: `duty-out:${updated.id}`,
        eventType: "DUTY_APPROVAL",
        approvalRequestId: String(updated.id),
        title: "Duty OUT Approval Required",
        body: `${emp.fullName} (${verifiedSpNumber}) completed Shift ${openInEntry.shiftCode} Duty OUT for ${formatToDDMMYYYY(openInEntry.dutyDate)}.`,
        targetSubSection: "DUTY",
      });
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
