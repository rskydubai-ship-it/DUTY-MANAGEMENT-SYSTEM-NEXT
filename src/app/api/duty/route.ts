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
  computeFaceSimilarity,
  formatToDDMMYYYY,
  getDayOfWeekFromDateStr,
  getNowIST,
  parseFaceDescriptor,
  SESSION_COOKIE,
  SHIFT_DEFINITIONS,
  verifySessionToken,
} from "@/lib/duty-utils";
import { and, desc, eq } from "drizzle-orm";

export const preferredRegion = "sin1";

const FACE_MATCH_THRESHOLD = 0.72;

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

    const [[emp], [pass], allApprovedForYear, rawEntries, recentShifts] =
      await Promise.all([
        db.select().from(employees).where(eq(employees.spNumber, spNumber)),
        db
          .select()
          .from(safetyPasses)
          .where(eq(safetyPasses.spNumber, spNumber)),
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
        dutyOutTime: p.dutyOutTime || "Pending OUT",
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
        dutyOutTime: a.dutyOutTime,
        attendanceStatus: a.attendanceStatus,
        isOvernightShift: a.isOvernightShift,
        approvalStatus: "APPROVED",
      })),
    ].sort((a, b) => b.dutyDate.localeCompare(a.dutyDate));

    return NextResponse.json({
      employee: emp || null,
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
    await ensureAdminBootstrapped();
    const body = await req.json();
    const punchType = body.punchType as "DUTY_IN" | "DUTY_OUT";
    const method = body.method as
      | "FACE_RECOGNITION"
      | "SP_NUMBER_PUNCH"
      | "ADMIN_ENTRY";
    const rawSp = String(body.spNumber || "").trim().toUpperCase();
    const capturedDescriptor = parseFaceDescriptor(body.faceDescriptor);
    const requestedShift = String(body.shiftCode || "").trim().toUpperCase();

    const nowIst = getNowIST();
    let verifiedSpNumber = "";
    let faceConfidenceScore: string | null = null;

    if (punchType === "DUTY_IN") {
      // Duty IN requires face verification against stored biometric descriptor
      if (method !== "FACE_RECOGNITION" || !capturedDescriptor) {
        return NextResponse.json(
          {
            error:
              "Duty IN requires live camera face verification. Please capture your face.",
          },
          { status: 400 }
        );
      }

      const probeJson = JSON.stringify(capturedDescriptor);

      if (rawSp) {
        const [targetFace] = await db
          .select()
          .from(faceProfiles)
          .where(eq(faceProfiles.spNumber, rawSp));

        if (!targetFace) {
          return NextResponse.json(
            {
              error: `No registered face profile found for SP Number ${rawSp}. Please complete Registration first.`,
            },
            { status: 404 }
          );
        }

        const sim = computeFaceSimilarity(targetFace.faceDescriptor, probeJson);
        if (sim < FACE_MATCH_THRESHOLD) {
          return NextResponse.json(
            {
              error: `Face verification did not match enrolled profile for ${rawSp} (score ${(sim * 100).toFixed(1)}%). Ensure good lighting and face the camera directly.`,
            },
            { status: 401 }
          );
        }

        verifiedSpNumber = targetFace.spNumber;
        faceConfidenceScore = `${(sim * 100).toFixed(1)}%`;
      } else {
        // 1:N identification across active enrolled profiles
        const [allProfiles, activeEmps] = await Promise.all([
          db.select().from(faceProfiles),
          db
            .select({ spNumber: employees.spNumber })
            .from(employees)
            .where(eq(employees.isMasterActive, true)),
        ]);

        const activeSet = new Set(activeEmps.map((e) => e.spNumber));
        let bestMatch: (typeof allProfiles)[number] | null = null;
        let bestSim = 0;

        for (const fp of allProfiles) {
          if (!activeSet.has(fp.spNumber)) continue;
          const sim = computeFaceSimilarity(fp.faceDescriptor, probeJson);
          if (sim > bestSim) {
            bestSim = sim;
            bestMatch = fp;
          }
        }

        if (!bestMatch || bestSim < FACE_MATCH_THRESHOLD) {
          return NextResponse.json(
            {
              error:
                "Face could not be matched to any active registered employee. Enter your SP Number or retry in better lighting.",
            },
            { status: 401 }
          );
        }

        verifiedSpNumber = bestMatch.spNumber;
        faceConfidenceScore = `${(bestSim * 100).toFixed(1)}%`;
      }
    } else if (punchType === "DUTY_OUT") {
      // Duty OUT supports SP Number workflow (with confirmation popup on client)
      if (!rawSp) {
        return NextResponse.json(
          { error: "SP Number is required for Duty OUT." },
          { status: 400 }
        );
      }
      verifiedSpNumber = rawSp;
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
      const [assignedRoster] = await db
        .select()
        .from(shiftAssignments)
        .where(
          and(
            eq(shiftAssignments.spNumber, verifiedSpNumber),
            eq(shiftAssignments.dutyDate, nowIst.dateStr)
          )
        );

      const shiftCode =
        (SHIFT_DEFINITIONS[requestedShift] ? requestedShift : "") ||
        assignedRoster?.shiftCode ||
        emp.defaultShift ||
        "A";
      const scheduledTiming =
        SHIFT_DEFINITIONS[shiftCode]?.timing || "06:00 AM – 02:00 PM";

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
            error: `Duplicate Duty IN blocked: ${emp.fullName} (${verifiedSpNumber}) already punched IN at ${activeEntry.dutyInTime} on ${formatToDDMMYYYY(nowIst.dateStr)}.`,
          },
          { status: 409 }
        );
      }

      const [created] = await db.transaction(async (tx) => {
        const inserted = await tx
          .insert(dutyEntries)
          .values({
            spNumber: verifiedSpNumber,
            employeeId: emp.id,
            employeeName: emp.fullName,
            dutyDate: nowIst.dateStr,
            shiftCode,
            scheduledTiming,
            dutyInTime: nowIst.timeStr,
            dutyInTimestamp: nowIst.isoIst,
            dutyInMethod: "FACE_RECOGNITION",
            dutyInFaceScore: faceConfidenceScore,
            dutyOutTime: null,
            dutyOutTimestamp: null,
            approvalStatus: "PENDING",
            remarks: `Duty IN via Face Verification (${shiftCode} Shift)`,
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
            dutyInTime: nowIst.timeStr,
            shiftCode,
            faceScore: faceConfidenceScore,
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
        message: `Duty IN recorded for ${emp.fullName} (${verifiedSpNumber}) at ${nowIst.timeStr} IST (${shiftCode} Shift). Pending Admin Approval.`,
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
            error: `Duplicate Duty OUT blocked: ${emp.fullName} (${verifiedSpNumber}) already punched OUT at ${alreadyOutToday.dutyOutTime}.`,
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
          dutyOutMethod: method || "SP_NUMBER_PUNCH",
          approvalStatus: "PENDING",
          remarks: isOvernightC
            ? `Overnight Shift C (${openInEntry.dutyDate}): IN ${openInEntry.dutyInTime} → OUT ${nowIst.timeStr} (Next Day)`
            : `Duty IN (${openInEntry.dutyInTime}) → OUT (${nowIst.timeStr}) completed`,
          updatedAt: new Date(),
        })
        .where(eq(dutyEntries.id, openInEntry.id))
        .returning();

      await tx.insert(auditLogs).values({
        actorRole: "EMPLOYEE",
        actorIdentifier: verifiedSpNumber,
        actionType: "DUTY_OUT_PUNCH",
        targetEntity: "duty_entries",
        targetIdentifier: String(rows[0].id),
        afterSnapshot: JSON.stringify({
          dutyDate: rows[0].dutyDate,
          dutyInTime: rows[0].dutyInTime,
          dutyOutTime: nowIst.timeStr,
          isOvernightC,
        }),
        timestampIst: nowIst.isoIst,
      });

      return rows;
    });

    return NextResponse.json({
      success: true,
      entry: updated,
      employee: emp,
      message: `Duty OUT recorded for ${emp.fullName} (${verifiedSpNumber}) at ${nowIst.timeStr} IST${isOvernightC ? ` (credited to overnight Shift C on ${formatToDDMMYYYY(openInEntry.dutyDate)})` : ""}.`,
    });
  } catch (error) {
    console.error("[Duty POST] Error:", error);
    return NextResponse.json(
      { error: "Failed to process duty punch." },
      { status: 500 }
    );
  }
}
