import { NextRequest, NextResponse } from "next/server";
import { db, getPool } from "@/db";
import {
  adminUsers,
  approvalHistory,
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
import { ensureAdminBootstrapped } from "@/lib/bootstrap";
import { resolveAdminEmployee } from "@/lib/admin-employee";
import { processOverdueAutoPunchOuts } from "@/lib/auto-punch-out";
import { resolveIndependentProfilePhotoUrl } from "@/lib/biometrics";
import {
  deleteSafetyPassFromPrivateStorage,
  isSupabaseStorageConfigured,
  resolveSafetyPassForClient,
  SAFETY_PASS_BUCKET,
  uploadPrivateImageIfConfigured,
  uploadSafetyPassToPrivateStorage,
} from "@/lib/supabase";
import {
  hasSafetyPassStorageSchema,
  insertCoreSafetyPassRow,
  selectSafetyPassBySp,
  upsertLegacySafetyPassRow,
} from "@/lib/safety-pass-db";
import { decodeAndValidateSafetyPassDataUrl } from "@/lib/safety-pass-validation";
import {
  generateSafetyPassSvg,
  getDayOfWeekFromDateStr,
  getNowIST,
  hashPassword,
  isValidCalendarDate,
  isValidImageDataUrl,
  SESSION_COOKIE,
  SHIFT_DEFINITIONS,
  verifySessionToken,
} from "@/lib/duty-utils";
import { and, desc, eq, sql } from "drizzle-orm";

function parseVerifiedSkillMatrix(value: unknown): string | null {
  const clean = String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, "");
  if (clean === "SKILLED" || clean === "S") return "SKILLED";
  if (clean === "SEMISKILLED" || clean === "SS") return "SEMISKILLED";
  if (clean === "UNSKILLED" || clean === "US") return "UNSKILLED";
  return null;
}

export const preferredRegion = "sin1";

function verifyAdminRequest(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = verifySessionToken(token);
  if (session?.role === "ADMIN") {
    return session;
  }
  return null;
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

    const { searchParams } = new URL(req.url);
    const safetyPassSp = (searchParams.get("safetyPassSp") || "")
      .trim()
      .toUpperCase();
    const profilePhotoSp = (searchParams.get("profilePhotoSp") || "")
      .trim()
      .toUpperCase();

    // Fast on-demand single Safety Pass image fetch (avoids transferring
    // megabytes of pass_image_data for every employee on initial Admin load,
    // and mints a fresh short-lived signed URL when backed by private Storage)
    if (safetyPassSp) {
      const pass = await selectSafetyPassBySp(safetyPassSp);
      const resolved = await resolveSafetyPassForClient(pass);
      return NextResponse.json(
        { safetyPass: resolved },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    }

    // Fast on-demand single Profile Photo (DP) fetch — strictly reads ONLY
    // `employees.profile_photo_url` (NEVER exposes `face_profiles.reference_photo_data`)
    if (profilePhotoSp) {
      const [[emp], [faceRef]] = await Promise.all([
        db
          .select({
            spNumber: employees.spNumber,
            fullName: employees.fullName,
            profilePhotoUrl: employees.profilePhotoUrl,
          })
          .from(employees)
          .where(eq(employees.spNumber, profilePhotoSp)),
        db
          .select({ referencePhotoData: faceProfiles.referencePhotoData })
          .from(faceProfiles)
          .where(eq(faceProfiles.spNumber, profilePhotoSp)),
      ]);
      return NextResponse.json(
        {
          spNumber: emp?.spNumber || profilePhotoSp,
          fullName: emp?.fullName || null,
          profilePhotoUrl: resolveIndependentProfilePhotoUrl(
            emp?.profilePhotoUrl,
            faceRef?.referencePhotoData
          ),
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const nowIst = getNowIST();
    const includeLogs = searchParams.get("includeLogs") === "1";

    interface EnrichedEmployeeSqlRow {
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
      is_master_active: boolean;
      has_profile_photo: boolean;
      created_at: Date;
      updated_at: Date;
      account_status: string | null;
      registered_phone: string | null;
      last_login_at: string | null;
      has_face_profile: boolean;
      pass_id: number | null;
      pass_number: string | null;
      pass_issue_date: string | null;
      pass_expiry_date: string | null;
      pass_hazard_level: string | null;
      pass_issued_by: string | null;
      pass_is_active: boolean | null;
    }

    // 4 lean parallel queries instead of 10 heavy bulk table scans:
    // 1. Single SQL LEFT JOIN combining employees + user_accounts + safety_passes metadata + EXISTS(face_profiles) (ZERO megabyte blobs!)
    // 2. ONLY PENDING duty_entries + lightweight total COUNT(*)
    // 3. Today's KPI aggregate via SQL COUNT(*) FILTER (1 row instead of 500 historical rows!)
    // 4. Admin's linked employee metadata
    const [
      employeeDirectoryRes,
      pendingDutyRows,
      dutyCountRes,
      todayKpiRes,
      { linkedEmployee, linkedSpNumber },
      optionalLogs,
    ] = await Promise.all([
      getPool().query<EnrichedEmployeeSqlRow>(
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
            e.is_master_active,
            (e.profile_photo_url IS NOT NULL AND e.profile_photo_url <> '') AS has_profile_photo,
            e.created_at,
            e.updated_at,
            ua.account_status,
            ua.phone_number AS registered_phone,
            ua.last_login_at,
            EXISTS(SELECT 1 FROM face_profiles fp WHERE fp.sp_number = e.sp_number) AS has_face_profile,
            sp.id AS pass_id,
            sp.pass_number,
            sp.issue_date AS pass_issue_date,
            sp.expiry_date AS pass_expiry_date,
            sp.hazard_clearance_level AS pass_hazard_level,
            sp.issued_by_admin AS pass_issued_by,
            sp.is_active AS pass_is_active
          FROM employees e
          LEFT JOIN user_accounts ua ON ua.sp_number = e.sp_number
          LEFT JOIN safety_passes sp ON sp.sp_number = e.sp_number
          ORDER BY e.sp_number
        `
      ),
      db
        .select()
        .from(dutyEntries)
        .where(eq(dutyEntries.approvalStatus, "PENDING"))
        .orderBy(desc(dutyEntries.id))
        .limit(300),
      db
        .select({ total: sql<number>`COUNT(*)::int` })
        .from(dutyEntries),
      getPool().query<{
        present_count: number;
        off_count: number;
        leave_count: number;
      }>(
        `
          SELECT
            COUNT(*) FILTER (WHERE attendance_status = 'Present')::int AS present_count,
            COUNT(*) FILTER (WHERE attendance_status = 'OFF')::int AS off_count,
            COUNT(*) FILTER (WHERE attendance_status = 'Leave')::int AS leave_count
          FROM approved_attendance
          WHERE duty_date = $1
        `,
        [nowIst.dateStr]
      ),
      resolveAdminEmployee(adminSession.identifier),
      includeLogs
        ? Promise.all([
            db
              .select()
              .from(shiftAssignments)
              .orderBy(desc(shiftAssignments.id))
              .limit(100),
            db
              .select()
              .from(approvalHistory)
              .orderBy(desc(approvalHistory.id))
              .limit(100),
            db.select().from(auditLogs).orderBy(desc(auditLogs.id)).limit(120),
          ])
        : Promise.resolve([[], [], []] as const),
    ]);

    const [allShifts, allHistory, allAudits] = optionalLogs;
    const empMetaMap = new Map<
      string,
      { department: string; designation: string; skillMatrix: string }
    >();

    let totalMasterEmployees = 0;
    let activeEmployees = 0;
    let pendingRegistrations = 0;
    let rejectedRegistrations = 0;

    const enrichedEmployees = employeeDirectoryRes.rows.map((emp) => {
      const dept = emp.department || "DISPATCH";
      const skill = emp.skill_matrix || "UNVERIFIED";
      const status = emp.account_status || "UNREGISTERED";
      empMetaMap.set(emp.sp_number, {
        department: dept,
        designation: emp.designation,
        skillMatrix: skill,
      });

      if (emp.is_master_active) {
        totalMasterEmployees++;
        if (status === "ACTIVE") activeEmployees++;
        else if (status === "PENDING_APPROVAL") pendingRegistrations++;
      }
      if (status === "REJECTED") rejectedRegistrations++;

      return {
        id: emp.id,
        spNumber: emp.sp_number,
        fullName: emp.full_name,
        department: dept,
        designation: emp.designation,
        skillMatrix: skill,
        uanNumber: emp.uan_number,
        esicNumber: emp.esic_number,
        phoneNumber: emp.phone_number,
        defaultShift: emp.default_shift,
        isMasterActive: emp.is_master_active,
        hasProfilePhoto: Boolean(emp.has_profile_photo),
        profilePhotoUrl: null,
        createdAt: emp.created_at,
        updatedAt: emp.updated_at,
        accountStatus: status,
        isRegistered: Boolean(emp.account_status),
        registeredPhone: emp.registered_phone || emp.phone_number || "",
        lastLoginAt: emp.last_login_at || null,
        safetyPass:
          emp.pass_id !== null
            ? {
                id: emp.pass_id,
                spNumber: emp.sp_number,
                employeeId: emp.id,
                passNumber: emp.pass_number || "",
                issueDate: emp.pass_issue_date || "",
                expiryDate: emp.pass_expiry_date || "",
                hazardClearanceLevel: emp.pass_hazard_level || "",
                issuedByAdmin: emp.pass_issued_by || "",
                isActive: Boolean(emp.pass_is_active),
                passImageData: "",
              }
            : null,
        hasFaceProfile: Boolean(emp.has_face_profile),
      };
    });

    const pendingDutyList = pendingDutyRows.map((d) => {
      const meta = empMetaMap.get(d.spNumber);
      return {
        ...d,
        isAutoPunchOut: Boolean(d.isAutoPunchOut),
        profilePhotoUrl: "",
        department: meta?.department || "DISPATCH",
        designation: meta?.designation || "",
        skillMatrix: meta?.skillMatrix || "UNVERIFIED",
      };
    });

    const linkedEmployeeLite = linkedEmployee
      ? { ...linkedEmployee, profilePhotoUrl: null }
      : null;

    const approvedEmployees = activeEmployees;
    const pendingDutyApprovals = pendingDutyList.length;
    const totalDutyEntries = Number(dutyCountRes[0]?.total ?? 0);
    const todayCounts = todayKpiRes.rows[0];
    const todayPresentEmployees = Number(todayCounts?.present_count ?? 0);
    const todayOffEmployees = Number(todayCounts?.off_count ?? 0);
    const employeesOnLeave = Number(todayCounts?.leave_count ?? 0);

    return NextResponse.json(
      {
        admin: {
          ...adminSession,
          linkedSpNumber,
        },
        linkedEmployee: linkedEmployeeLite,
        kpis: {
          totalMasterEmployees,
          activeEmployees,
          pendingRegistrations,
          approvedEmployees,
          rejectedRegistrations,
          totalDutyEntries,
          pendingDutyApprovals,
          todayPresentEmployees,
          todayOffEmployees,
          employeesOnLeave,
        },
        employees: enrichedEmployees,
        pendingDutyApprovalsList: pendingDutyList,
        shiftAssignmentsList: allShifts,
        approvalHistoryList: allHistory,
        auditLogsList: allAudits,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Admin GET] Error:", error);
    return NextResponse.json(
      { error: "Failed to load Admin Dashboard data." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureAdminBootstrapped();
    const adminSession = verifyAdminRequest(req);
    if (!adminSession) {
      return NextResponse.json(
        { error: "Unauthorized: Administrator session required." },
        { status: 401 }
      );
    }

    const body = await req.json();
    const action = String(body.action || "");
    const nowIst = getNowIST();
    const adminUsername = adminSession.identifier;

    // 1. APPROVE DUTY ENTRY
    if (action === "APPROVE_DUTY") {
      const entryId = Number(body.entryId);
      if (!Number.isInteger(entryId) || entryId <= 0) {
        return NextResponse.json(
          { error: "Valid duty entryId is required." },
          { status: 400 }
        );
      }

      const [entry] = await db
        .select()
        .from(dutyEntries)
        .where(eq(dutyEntries.id, entryId));

      if (!entry) {
        return NextResponse.json(
          { error: "Duty entry not found." },
          { status: 404 }
        );
      }

      const shiftCode = String(body.shiftCode || entry.shiftCode || "A")
        .trim()
        .toUpperCase();
      if (!SHIFT_DEFINITIONS[shiftCode]) {
        return NextResponse.json(
          { error: `Invalid shift code "${shiftCode}".` },
          { status: 400 }
        );
      }

      const dutyInTime =
        body.dutyInTime ||
        entry.dutyInTime ||
        (shiftCode === "OFF"
          ? "----"
          : shiftCode === "LEAVE"
            ? "------"
            : "06:00 AM");
      const dutyOutTime =
        body.dutyOutTime ||
        entry.dutyOutTime ||
        (shiftCode === "OFF"
          ? "----"
          : shiftCode === "LEAVE"
            ? "------"
            : "PENDING");

      const attendanceStatus =
        shiftCode === "OFF"
          ? "OFF"
          : shiftCode === "LEAVE"
            ? "Leave"
            : "Present";
      const scheduledTiming = SHIFT_DEFINITIONS[shiftCode].timing;
      const [y, m] = entry.dutyDate.split("-").map(Number);
      const dayOfWeek = getDayOfWeekFromDateStr(entry.dutyDate);
      const adminModifiedOutTime =
        Boolean(body.dutyOutTime) &&
        String(body.dutyOutTime).trim() !==
          String(entry.dutyOutTime || "").trim();
      const preserveAutoPunchOut =
        Boolean(entry.isAutoPunchOut) && !adminModifiedOutTime;

      await db.transaction(async (tx) => {
        await tx
          .update(dutyEntries)
          .set({
            shiftCode,
            scheduledTiming,
            dutyInTime,
            // Preserve NULL on duty_entries while Duty OUT is still pending so
            // open-entry lookup, manual Duty OUT, and server-side Auto Duty OUT
            // all recognize the shift as still open.
            dutyOutTime: dutyOutTime === "PENDING" ? null : dutyOutTime,
            isAutoPunchOut: preserveAutoPunchOut,
            approvalStatus: "APPROVED",
            approvedBy: adminUsername,
            approvedAt: nowIst.isoIst,
            updatedAt: new Date(),
          })
          .where(eq(dutyEntries.id, entryId));

        await tx
          .insert(approvedAttendance)
          .values({
            dutyEntryId: entry.id,
            spNumber: entry.spNumber,
            employeeId: entry.employeeId,
            employeeName: entry.employeeName,
            dutyDate: entry.dutyDate,
            year: y,
            month: m,
            dayOfWeek,
            shiftCode,
            scheduledTiming,
            dutyInTime,
            dutyOutTime,
            actualPunchInAt: entry.actualPunchInAt ?? null,
            attendanceStartAt: entry.attendanceStartAt ?? null,
            actualPunchOutAt: entry.actualPunchOutAt ?? null,
            isOvernightShift: shiftCode === "C",
            isAutoPunchOut: preserveAutoPunchOut,
            attendanceStatus,
            approvedBy: adminUsername,
            approvedAt: nowIst.isoIst,
          })
          .onConflictDoUpdate({
            target: [approvedAttendance.spNumber, approvedAttendance.dutyDate],
            set: {
              dutyEntryId: entry.id,
              shiftCode,
              scheduledTiming,
              dutyInTime,
              dutyOutTime,
              actualPunchInAt: entry.actualPunchInAt ?? null,
              attendanceStartAt: entry.attendanceStartAt ?? null,
              actualPunchOutAt: entry.actualPunchOutAt ?? null,
              isOvernightShift: shiftCode === "C",
              isAutoPunchOut: preserveAutoPunchOut,
              attendanceStatus,
              approvedBy: adminUsername,
              approvedAt: nowIst.isoIst,
              updatedAt: new Date(),
            },
          });

        await tx.insert(approvalHistory).values({
          dutyEntryId: entry.id,
          spNumber: entry.spNumber,
          employeeName: entry.employeeName,
          dutyDate: entry.dutyDate,
          action: "APPROVED",
          adminUsername,
          actionTimestamp: nowIst.isoIst,
          details: `Approved ${shiftCode} Shift (${dutyInTime} - ${dutyOutTime}) as ${attendanceStatus}`,
        });

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: adminUsername,
          actionType: "DUTY_ENTRY_APPROVED",
          targetEntity: "duty_entries",
          targetIdentifier: String(entry.id),
          afterSnapshot: JSON.stringify({
            spNumber: entry.spNumber,
            dutyDate: entry.dutyDate,
            shiftCode,
            dutyInTime,
            dutyOutTime,
            attendanceStatus,
          }),
          timestampIst: nowIst.isoIst,
        });
      });

      return NextResponse.json({
        success: true,
        message: `Approved duty record for ${entry.employeeName} (${entry.spNumber}) on ${entry.dutyDate}.`,
      });
    }

    // 2. REJECT DUTY ENTRY
    if (action === "REJECT_DUTY") {
      const entryId = Number(body.entryId);
      if (!Number.isInteger(entryId) || entryId <= 0) {
        return NextResponse.json(
          { error: "Valid duty entryId is required." },
          { status: 400 }
        );
      }
      const rejectionReason =
        String(body.rejectionReason || "").trim() ||
        "Rejected by Administrator during verification";

      const [entry] = await db
        .select()
        .from(dutyEntries)
        .where(eq(dutyEntries.id, entryId));

      if (!entry) {
        return NextResponse.json(
          { error: "Duty entry not found." },
          { status: 404 }
        );
      }

      await db.transaction(async (tx) => {
        await tx
          .update(dutyEntries)
          .set({
            approvalStatus: "REJECTED",
            approvedBy: adminUsername,
            approvedAt: nowIst.isoIst,
            rejectionReason,
            updatedAt: new Date(),
          })
          .where(eq(dutyEntries.id, entryId));

        await tx.insert(approvalHistory).values({
          dutyEntryId: entry.id,
          spNumber: entry.spNumber,
          employeeName: entry.employeeName,
          dutyDate: entry.dutyDate,
          action: "REJECTED",
          adminUsername,
          actionTimestamp: nowIst.isoIst,
          details: `Rejected duty entry: ${rejectionReason}`,
        });

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: adminUsername,
          actionType: "DUTY_ENTRY_REJECTED",
          targetEntity: "duty_entries",
          targetIdentifier: String(entry.id),
          afterSnapshot: JSON.stringify({
            spNumber: entry.spNumber,
            dutyDate: entry.dutyDate,
            rejectionReason,
          }),
          timestampIst: nowIst.isoIst,
        });
      });

      return NextResponse.json({
        success: true,
        message: `Rejected duty entry for ${entry.employeeName} (${entry.spNumber}).`,
      });
    }

    // 3. APPROVE OR REJECT EMPLOYEE REGISTRATION
    if (action === "DECIDE_REGISTRATION") {
      const spNumber = String(body.spNumber || "").trim().toUpperCase();
      const decision = String(body.decision || "").toUpperCase(); // ACTIVE | REJECTED | DEACTIVATED

      if (!spNumber || !["ACTIVE", "REJECTED", "DEACTIVATED"].includes(decision)) {
        return NextResponse.json(
          { error: "Valid SP Number and decision (ACTIVE/REJECTED/DEACTIVATED) are required." },
          { status: 400 }
        );
      }

      const [[acc], [emp]] = await Promise.all([
        db.select().from(userAccounts).where(eq(userAccounts.spNumber, spNumber)),
        db.select().from(employees).where(eq(employees.spNumber, spNumber)),
      ]);

      if (!acc || !emp) {
        return NextResponse.json(
          { error: `Registered account for ${spNumber} not found.` },
          { status: 404 }
        );
      }

      await db.transaction(async (tx) => {
        if (decision === "ACTIVE" && !emp.isMasterActive) {
          await tx
            .update(employees)
            .set({ isMasterActive: true, updatedAt: new Date() })
            .where(eq(employees.id, emp.id));
        } else if (decision === "DEACTIVATED" && emp.isMasterActive) {
          await tx
            .update(employees)
            .set({ isMasterActive: false, updatedAt: new Date() })
            .where(eq(employees.id, emp.id));
        }

        await tx
          .update(userAccounts)
          .set({
            accountStatus: decision,
            approvedBy: adminUsername,
            approvedAt: nowIst.isoIst,
            updatedAt: new Date(),
          })
          .where(eq(userAccounts.id, acc.id));

        await tx.insert(approvalHistory).values({
          spNumber,
          employeeName: emp.fullName,
          dutyDate: nowIst.dateStr,
          action:
            decision === "ACTIVE"
              ? "REGISTRATION_APPROVED"
              : "REGISTRATION_REJECTED",
          adminUsername,
          actionTimestamp: nowIst.isoIst,
          details: `Account status changed from ${acc.accountStatus} to ${decision}`,
        });

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: adminUsername,
          actionType: "REGISTRATION_DECISION",
          targetEntity: "user_accounts",
          targetIdentifier: spNumber,
          beforeSnapshot: JSON.stringify({ accountStatus: acc.accountStatus }),
          afterSnapshot: JSON.stringify({ accountStatus: decision }),
          timestampIst: nowIst.isoIst,
        });
      });

      return NextResponse.json({
        success: true,
        message: `Updated ${emp.fullName} (${spNumber}) account status to ${decision}.`,
      });
    }

    // 4. ADMIN DUTY ENTRY / UPSERT ATTENDANCE RECORD
    if (action === "UPSERT_DUTY_RECORD") {
      const spNumber = String(body.spNumber || "").trim().toUpperCase();
      const dutyDate = String(body.dutyDate || "").trim();
      const shiftCode = String(body.shiftCode || "A").trim().toUpperCase();

      if (!spNumber) {
        return NextResponse.json(
          { error: "SP Number is required." },
          { status: 400 }
        );
      }
      if (!isValidCalendarDate(dutyDate)) {
        return NextResponse.json(
          { error: `Invalid duty date "${dutyDate}". Use YYYY-MM-DD.` },
          { status: 400 }
        );
      }
      if (!SHIFT_DEFINITIONS[shiftCode]) {
        return NextResponse.json(
          { error: `Invalid shift code "${shiftCode}". Use A, B, C, G, OFF, or LEAVE.` },
          { status: 400 }
        );
      }

      const isWorkShift = ["A", "B", "C", "G"].includes(shiftCode);
      const timePattern = /^(0?[1-9]|1[0-2]):([0-5][0-9])\s?(AM|PM)$/i;
      const normalizeTime = (value: string) => {
        const m = value.trim().match(timePattern);
        if (!m) return null;
        return `${m[1].padStart(2, "0")}:${m[2]} ${m[3].toUpperCase()}`;
      };

      let dutyInTime: string;
      let dutyOutTime: string;
      if (isWorkShift) {
        const inNorm = normalizeTime(String(body.dutyInTime ?? ""));
        const outNorm = normalizeTime(String(body.dutyOutTime ?? ""));
        if (!inNorm || !outNorm) {
          return NextResponse.json(
            { error: "IN and OUT times must follow hh:mm AM/PM format (e.g., 06:00 AM)." },
            { status: 400 }
          );
        }
        dutyInTime = inNorm;
        dutyOutTime = outNorm;
      } else {
        dutyInTime = shiftCode === "OFF" ? "----" : "------";
        dutyOutTime = shiftCode === "OFF" ? "----" : "------";
      }

      const remarks =
        String(body.remarks || "").trim() ||
        "Admin duty entry / attendance adjustment";

      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.spNumber, spNumber));

      if (!emp) {
        return NextResponse.json(
          { error: `Employee with SP Number ${spNumber} not found.` },
          { status: 404 }
        );
      }

      const [y, m] = dutyDate.split("-").map(Number);
      const dayOfWeek = getDayOfWeekFromDateStr(dutyDate);
      const scheduledTiming = SHIFT_DEFINITIONS[shiftCode].timing;
      const attendanceStatus =
        shiftCode === "OFF"
          ? "OFF"
          : shiftCode === "LEAVE"
            ? "Leave"
            : "Present";

      let wasUpdate = false;

      await db.transaction(async (tx) => {
        const [existingApproved] = await tx
          .select()
          .from(approvedAttendance)
          .where(
            and(
              eq(approvedAttendance.spNumber, emp.spNumber),
              eq(approvedAttendance.dutyDate, dutyDate)
            )
          );
        wasUpdate = Boolean(existingApproved);

        const sameDayEntries = await tx
          .select()
          .from(dutyEntries)
          .where(
            and(
              eq(dutyEntries.spNumber, emp.spNumber),
              eq(dutyEntries.dutyDate, dutyDate)
            )
          );

        const targetEntry =
          (existingApproved?.dutyEntryId &&
            sameDayEntries.find((e) => e.id === existingApproved.dutyEntryId)) ||
          sameDayEntries.find((e) => e.approvalStatus !== "REJECTED") ||
          null;

        const entryValues = {
          shiftCode,
          scheduledTiming,
          dutyInTime,
          dutyInTimestamp: `${dutyDate} ${dutyInTime} IST`,
          dutyInMethod: "ADMIN_ENTRY",
          dutyOutTime,
          dutyOutTimestamp: `${dutyDate} ${dutyOutTime} IST`,
          dutyOutMethod: "ADMIN_ENTRY",
          approvalStatus: "APPROVED",
          approvedBy: adminUsername,
          approvedAt: nowIst.isoIst,
          remarks,
          updatedAt: new Date(),
        };

        let entryId: number;
        if (targetEntry) {
          const [upd] = await tx
            .update(dutyEntries)
            .set(entryValues)
            .where(eq(dutyEntries.id, targetEntry.id))
            .returning();
          entryId = upd.id;
        } else {
          const [ins] = await tx
            .insert(dutyEntries)
            .values({
              spNumber: emp.spNumber,
              employeeId: emp.id,
              employeeName: emp.fullName,
              dutyDate,
              ...entryValues,
            })
            .returning();
          entryId = ins.id;
        }

        await tx
          .insert(approvedAttendance)
          .values({
            dutyEntryId: entryId,
            spNumber: emp.spNumber,
            employeeId: emp.id,
            employeeName: emp.fullName,
            dutyDate,
            year: y,
            month: m,
            dayOfWeek,
            shiftCode,
            scheduledTiming,
            dutyInTime,
            dutyOutTime,
            isOvernightShift: shiftCode === "C",
            attendanceStatus,
            approvedBy: adminUsername,
            approvedAt: nowIst.isoIst,
          })
          .onConflictDoUpdate({
            target: [approvedAttendance.spNumber, approvedAttendance.dutyDate],
            set: {
              dutyEntryId: entryId,
              shiftCode,
              scheduledTiming,
              dutyInTime,
              dutyOutTime,
              isOvernightShift: shiftCode === "C",
              attendanceStatus,
              approvedBy: adminUsername,
              approvedAt: nowIst.isoIst,
              updatedAt: new Date(),
            },
          });

        if (shiftCode === "OFF") {
          await tx
            .insert(offDayRecords)
            .values({
              spNumber: emp.spNumber,
              employeeId: emp.id,
              offDate: dutyDate,
              reason: remarks,
              assignedBy: adminUsername,
            })
            .onConflictDoNothing();
        } else if (shiftCode === "LEAVE") {
          await tx
            .insert(leaveRecords)
            .values({
              spNumber: emp.spNumber,
              employeeId: emp.id,
              leaveDate: dutyDate,
              leaveType: "Admin Recorded Leave",
              reason: remarks,
              approvedBy: adminUsername,
            })
            .onConflictDoNothing();
        }

        await tx.insert(approvalHistory).values({
          dutyEntryId: entryId,
          spNumber: emp.spNumber,
          employeeName: emp.fullName,
          dutyDate,
          action: "CORRECTED",
          adminUsername,
          actionTimestamp: nowIst.isoIst,
          details: `Admin set ${dutyDate} as ${shiftCode} (${dutyInTime} – ${dutyOutTime})`,
        });

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: adminUsername,
          actionType: "UPSERT_DUTY_RECORD",
          targetEntity: "approved_attendance",
          targetIdentifier: `${emp.spNumber}:${dutyDate}`,
          beforeSnapshot: existingApproved
            ? JSON.stringify(existingApproved)
            : null,
          afterSnapshot: JSON.stringify({
            spNumber: emp.spNumber,
            dutyDate,
            shiftCode,
            dutyInTime,
            dutyOutTime,
            attendanceStatus,
            remarks,
          }),
          timestampIst: nowIst.isoIst,
        });
      });

      return NextResponse.json({
        success: true,
        message: `${wasUpdate ? "Updated" : "Saved"} ${shiftCode} record for ${emp.fullName} (${emp.spNumber}) on ${dutyDate}.`,
      });
    }

    // 5. ADD NEW EMPLOYEE TO MASTER DATABASE (Mobile number intentionally omitted — collected during Employee Registration)
    if (action === "ADD_EMPLOYEE") {
      const spNumber = String(body.spNumber || "")
        .trim()
        .toUpperCase()
        .replace(/\s+/g, "");
      const fullName = String(body.fullName || "").trim();
      const department =
        String(body.department || "").trim() || "DISPATCH";
      const designation =
        String(body.designation || "").trim() || "DISPATCH";
      const skillMatrix = parseVerifiedSkillMatrix(body.skillMatrix);
      const uanNumber = String(body.uanNumber || "").trim() || null;
      const esicNumber = String(body.esicNumber || "").trim() || null;
      const defaultShift = String(body.defaultShift || "A")
        .trim()
        .toUpperCase();

      if (!spNumber || !fullName) {
        return NextResponse.json(
          { error: "SP Number and Full Name are required." },
          { status: 400 }
        );
      }
      if (!skillMatrix) {
        return NextResponse.json(
          {
            error:
              "Please select a verified Skill Matrix (SKILLED, SEMISKILLED, or UNSKILLED).",
          },
          { status: 400 }
        );
      }

      const [dup] = await db
        .select()
        .from(employees)
        .where(sql`UPPER(${employees.spNumber}) = ${spNumber}`);

      if (dup) {
        return NextResponse.json(
          {
            error: `SP Number ${spNumber} already exists (${dup.fullName}).`,
          },
          { status: 409 }
        );
      }

      const passNo = `SP-PASS-${spNumber.slice(-4)}`;
      const passSvg = generateSafetyPassSvg({
        fullName,
        spNumber,
        department,
        designation,
        passNumber: passNo,
        issueDate: nowIst.displayDate,
        expiryDate: "31-12-2028",
        hazardLevel: "LEVEL-4 PLANT SAFETY CLEARANCE",
      });

      const [created] = await db.transaction(async (tx) => {
        const ins = await tx
          .insert(employees)
          .values({
            spNumber,
            fullName,
            department,
            designation,
            skillMatrix,
            uanNumber,
            esicNumber,
            phoneNumber: null,
            defaultShift: SHIFT_DEFINITIONS[defaultShift] ? defaultShift : "A",
            profilePhotoUrl: null,
            isMasterActive: true,
          })
          .returning();

        // Schema-safe core insert: works on both pre-0007 Production and 0007-migrated databases
        await insertCoreSafetyPassRow(tx, {
          spNumber,
          employeeId: ins[0].id,
          passNumber: passNo,
          issueDate: nowIst.dateStr,
          expiryDate: "2028-12-31",
          hazardClearanceLevel: "LEVEL-4 PLANT SAFETY CLEARANCE",
          passImageData: passSvg,
          issuedByAdmin: adminUsername,
          isActive: true,
        });

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: adminUsername,
          actionType: "ADD_MASTER_EMPLOYEE",
          targetEntity: "employees",
          targetIdentifier: spNumber,
          afterSnapshot: JSON.stringify({
            spNumber,
            fullName,
            department,
            skillMatrix,
            defaultShift,
          }),
          timestampIst: nowIst.isoIst,
        });

        return ins;
      });

      return NextResponse.json({
        success: true,
        employee: created,
        message: `Added ${fullName} (${spNumber}) to Employee Master.`,
      });
    }

    // 6. UPDATE EMPLOYEE / PASSWORD RESET / STATUS
    if (action === "UPDATE_EMPLOYEE") {
      const employeeId = Number(body.employeeId);
      if (!Number.isInteger(employeeId) || employeeId <= 0) {
        return NextResponse.json(
          { error: "Valid employeeId is required." },
          { status: 400 }
        );
      }

      const [existing] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, employeeId));

      if (!existing) {
        return NextResponse.json(
          { error: "Employee record not found." },
          { status: 404 }
        );
      }

      const fullName = String(body.fullName || existing.fullName).trim();
      const department =
        String(body.department || existing.department || "DISPATCH").trim() ||
        "DISPATCH";
      const designation = String(
        body.designation || existing.designation || "DISPATCH"
      ).trim();
      const requestedSkillRaw = String(body.skillMatrix ?? "").trim().toUpperCase();
      let skillMatrix = existing.skillMatrix || "UNVERIFIED";
      if (requestedSkillRaw && requestedSkillRaw !== "UNVERIFIED") {
        const parsedSkill = parseVerifiedSkillMatrix(requestedSkillRaw);
        if (!parsedSkill) {
          return NextResponse.json(
            {
              error:
                "Skill Matrix must be SKILLED, SEMISKILLED, or UNSKILLED.",
            },
            { status: 400 }
          );
        }
        skillMatrix = parsedSkill;
      } else if (requestedSkillRaw === "UNVERIFIED") {
        skillMatrix = "UNVERIFIED";
      }
      const uanNumber =
        body.uanNumber !== undefined
          ? String(body.uanNumber || "").trim() || null
          : existing.uanNumber;
      const esicNumber =
        body.esicNumber !== undefined
          ? String(body.esicNumber || "").trim() || null
          : existing.esicNumber;
      const phoneNumber = String(
        body.phoneNumber ?? existing.phoneNumber ?? ""
      ).replace(/[^\d]/g, "");
      const defaultShift = String(
        body.defaultShift || existing.defaultShift
      )
        .trim()
        .toUpperCase();
      const requestedAccountStatus = String(body.accountStatus ?? "")
        .trim()
        .toUpperCase();
      const VALID_ACCOUNT_STATUSES = new Set([
        "ACTIVE",
        "PENDING_APPROVAL",
        "DEACTIVATED",
        "REJECTED",
      ]);

      // Keep `employees.isMasterActive` synchronized with reactivation/deactivation
      // so reactivating a previously deactivated employee via Edit Employee works
      // for both registered and unregistered master employees.
      let nextIsMasterActive = existing.isMasterActive;
      if (typeof body.isMasterActive === "boolean") {
        nextIsMasterActive = body.isMasterActive;
      } else if (requestedAccountStatus === "DEACTIVATED") {
        nextIsMasterActive = false;
      } else if (
        requestedAccountStatus === "ACTIVE" ||
        requestedAccountStatus === "PENDING_APPROVAL" ||
        requestedAccountStatus === "UNREGISTERED"
      ) {
        nextIsMasterActive = true;
      }

      let previousAccountStatus: string | null = null;
      let nextAccountStatus: string | null = null;

      await db.transaction(async (tx) => {
        await tx
          .update(employees)
          .set({
            fullName,
            department,
            designation,
            skillMatrix,
            uanNumber,
            esicNumber,
            phoneNumber: phoneNumber || null,
            defaultShift: SHIFT_DEFINITIONS[defaultShift]
              ? defaultShift
              : existing.defaultShift,
            isMasterActive: nextIsMasterActive,
            updatedAt: new Date(),
          })
          .where(eq(employees.id, employeeId));

        const [acc] = await tx
          .select()
          .from(userAccounts)
          .where(eq(userAccounts.employeeId, employeeId));

        if (acc) {
          previousAccountStatus = acc.accountStatus;
          const accUpdates: Partial<typeof userAccounts.$inferInsert> = {
            phoneNumber: phoneNumber || acc.phoneNumber,
            updatedAt: new Date(),
          };

          if (VALID_ACCOUNT_STATUSES.has(requestedAccountStatus)) {
            accUpdates.accountStatus = requestedAccountStatus;
          } else if (!nextIsMasterActive) {
            accUpdates.accountStatus = "DEACTIVATED";
          } else if (nextIsMasterActive && acc.accountStatus === "DEACTIVATED") {
            accUpdates.accountStatus = "ACTIVE";
          }

          if (accUpdates.accountStatus === "ACTIVE") {
            accUpdates.approvedBy = adminUsername;
            accUpdates.approvedAt = nowIst.isoIst;
          }
          nextAccountStatus = accUpdates.accountStatus ?? acc.accountStatus;

          if (body.resetPassword && String(body.resetPassword).length >= 6) {
            accUpdates.passwordHash = hashPassword(String(body.resetPassword));
          }
          await tx
            .update(userAccounts)
            .set(accUpdates)
            .where(eq(userAccounts.id, acc.id));
        }

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: adminUsername,
          actionType: "UPDATE_EMPLOYEE_MASTER",
          targetEntity: "employees",
          targetIdentifier: existing.spNumber,
          beforeSnapshot: JSON.stringify({
            fullName: existing.fullName,
            department: existing.department,
            skillMatrix: existing.skillMatrix,
            defaultShift: existing.defaultShift,
            isMasterActive: existing.isMasterActive,
            accountStatus: previousAccountStatus,
          }),
          afterSnapshot: JSON.stringify({
            fullName,
            department,
            skillMatrix,
            defaultShift,
            isMasterActive: nextIsMasterActive,
            accountStatus: nextAccountStatus ?? requestedAccountStatus,
            passwordReset: Boolean(body.resetPassword),
          }),
          timestampIst: nowIst.isoIst,
        });
      });

      const wasReactivated = !existing.isMasterActive && nextIsMasterActive;
      return NextResponse.json({
        success: true,
        isMasterActive: nextIsMasterActive,
        accountStatus: nextAccountStatus,
        message: wasReactivated
          ? `Reactivated and updated ${fullName} (${existing.spNumber}).`
          : `Updated ${fullName} (${existing.spNumber}).`,
      });
    }

    // 6B. ADMIN UPLOAD / REPLACE EMPLOYEE PROFILE PHOTO (DP) — STRICTLY SEPARATE FROM FACE RECOGNITION DATA
    if (action === "ADMIN_UPDATE_DP") {
      const spNumber = String(body.spNumber || "").trim().toUpperCase();
      const profilePhotoUrl = String(body.profilePhotoUrl || "");

      if (!spNumber || !profilePhotoUrl) {
        return NextResponse.json(
          { error: "SP Number and Profile Photo image data are required." },
          { status: 400 }
        );
      }
      if (
        !isValidImageDataUrl(profilePhotoUrl, [
          "png",
          "jpeg",
          "jpg",
          "webp",
          "gif",
        ])
      ) {
        return NextResponse.json(
          { error: "Profile photo must be a valid PNG, JPG, WEBP, or GIF image." },
          { status: 400 }
        );
      }
      if (profilePhotoUrl.length > 7_500_000) {
        return NextResponse.json(
          { error: "Profile photo exceeds maximum 5 MB limit." },
          { status: 400 }
        );
      }

      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.spNumber, spNumber));

      if (!emp) {
        return NextResponse.json(
          { error: `Employee ${spNumber} not found.` },
          { status: 404 }
        );
      }

      await uploadPrivateImageIfConfigured({
        bucket: "profile-photos",
        path: `${spNumber}/avatar.png`,
        dataUrl: profilePhotoUrl,
      });

      // Strictly update ONLY `employees.profile_photo_url` (NEVER touch `face_profiles`)
      await db.transaction(async (tx) => {
        await tx
          .update(employees)
          .set({ profilePhotoUrl, updatedAt: new Date() })
          .where(eq(employees.id, emp.id));

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: adminUsername,
          actionType: "ADMIN_UPDATE_PROFILE_PHOTO",
          targetEntity: "employees",
          targetIdentifier: spNumber,
          timestampIst: nowIst.isoIst,
        });
      });

      return NextResponse.json({
        success: true,
        message: `Profile Photo (DP) updated for ${emp.fullName} (${spNumber}). Face verification data untouched.`,
      });
    }

    if (action === "ADMIN_DELETE_DP") {
      const spNumber = String(body.spNumber || "").trim().toUpperCase();
      if (!spNumber) {
        return NextResponse.json(
          { error: "SP Number is required." },
          { status: 400 }
        );
      }

      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.spNumber, spNumber));

      if (!emp) {
        return NextResponse.json(
          { error: `Employee ${spNumber} not found.` },
          { status: 404 }
        );
      }

      // Strictly clear ONLY `employees.profile_photo_url` (NEVER touch `face_profiles`)
      await db.transaction(async (tx) => {
        await tx
          .update(employees)
          .set({ profilePhotoUrl: null, updatedAt: new Date() })
          .where(eq(employees.id, emp.id));

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: adminUsername,
          actionType: "ADMIN_DELETE_PROFILE_PHOTO",
          targetEntity: "employees",
          targetIdentifier: spNumber,
          timestampIst: nowIst.isoIst,
        });
      });

      return NextResponse.json({
        success: true,
        message: `Profile Photo (DP) removed for ${emp.fullName} (${spNumber}). Face verification data untouched.`,
      });
    }

    // 6C. ADMIN TRIGGER OVERDUE AUTO DUTY OUT CHECK
    if (action === "RUN_AUTO_PUNCH_OUT") {
      const result = await processOverdueAutoPunchOuts({
        scheduleName: `admin-manual:${adminUsername}`,
      });
      return NextResponse.json({
        success: true,
        result,
        message: `Auto Duty OUT check completed: checked ${result.checkedOpenCount} open entries, auto-closed ${result.autoClosedCount}.`,
      });
    }

    // 7. SOFT-DEACTIVATE EMPLOYEE (NEVER HARD DELETE)
    if (action === "REMOVE_EMPLOYEE") {
      const spNumber = String(body.spNumber || "").trim().toUpperCase();
      if (!spNumber) {
        return NextResponse.json(
          { error: "SP Number is required." },
          { status: 400 }
        );
      }

      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.spNumber, spNumber));

      if (!emp) {
        return NextResponse.json(
          { error: `Employee ${spNumber} not found.` },
          { status: 404 }
        );
      }
      if (!emp.isMasterActive) {
        return NextResponse.json(
          { error: `${emp.fullName} (${spNumber}) is already deactivated.` },
          { status: 409 }
        );
      }

      await db.transaction(async (tx) => {
        await tx
          .update(employees)
          .set({ isMasterActive: false, updatedAt: new Date() })
          .where(eq(employees.id, emp.id));

        await tx
          .update(userAccounts)
          .set({ accountStatus: "DEACTIVATED", updatedAt: new Date() })
          .where(eq(userAccounts.spNumber, spNumber));

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: adminUsername,
          actionType: "REMOVE_EMPLOYEE",
          targetEntity: "employees",
          targetIdentifier: spNumber,
          beforeSnapshot: JSON.stringify({ isMasterActive: true }),
          afterSnapshot: JSON.stringify({ isMasterActive: false }),
          timestampIst: nowIst.isoIst,
        });
      });

      return NextResponse.json({
        success: true,
        message: `Soft-deactivated ${emp.fullName} (${spNumber}). All attendance & audit history preserved.`,
      });
    }

    // 7B. ENABLE EMPLOYEE RE-REGISTRATION (CLEARS ONLY LOGIN & FACE ENROLLMENT; PRESERVES MASTER, SAFETY PASS, ATTENDANCE & SALARY)
    if (action === "ALLOW_REREGISTER") {
      const spNumber = String(body.spNumber || "").trim().toUpperCase();
      if (!spNumber) {
        return NextResponse.json(
          { error: "SP Number is required." },
          { status: 400 }
        );
      }

      const [[emp], [existingAcc], [existingFace]] = await Promise.all([
        db.select().from(employees).where(eq(employees.spNumber, spNumber)),
        db
          .select()
          .from(userAccounts)
          .where(eq(userAccounts.spNumber, spNumber)),
        db
          .select({ id: faceProfiles.id })
          .from(faceProfiles)
          .where(eq(faceProfiles.spNumber, spNumber)),
      ]);

      if (!emp) {
        return NextResponse.json(
          { error: `Employee ${spNumber} not found in Employee Master.` },
          { status: 404 }
        );
      }

      const hadRegistration = Boolean(existingAcc || existingFace);

      await db.transaction(async (tx) => {
        // Ensure master employee record is active so SP Number validates on Register screen
        if (!emp.isMasterActive) {
          await tx
            .update(employees)
            .set({ isMasterActive: true, updatedAt: new Date() })
            .where(eq(employees.id, emp.id));
        }

        // Remove ONLY login credentials and face reference so employee can re-register
        // cleanly without creating any duplicate employee record. Safety Pass, DP,
        // attendance history, and salary records remain 100% preserved.
        if (existingAcc) {
          await tx
            .delete(userAccounts)
            .where(eq(userAccounts.spNumber, spNumber));
        }
        if (existingFace) {
          await tx
            .delete(faceProfiles)
            .where(eq(faceProfiles.spNumber, spNumber));
        }

        await tx.insert(approvalHistory).values({
          spNumber,
          employeeName: emp.fullName,
          dutyDate: nowIst.dateStr,
          action: "REREGISTRATION_ENABLED",
          adminUsername,
          actionTimestamp: nowIst.isoIst,
          details: hadRegistration
            ? `Admin cleared previous registration (${existingAcc?.accountStatus ?? "FACE_ONLY"}) to allow fresh employee re-registration. Master record, Safety Pass, attendance, and salary preserved.`
            : `Admin confirmed ${spNumber} active and ready for employee registration.`,
        });

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: adminUsername,
          actionType: "ALLOW_EMPLOYEE_REREGISTER",
          targetEntity: "employees",
          targetIdentifier: spNumber,
          beforeSnapshot: JSON.stringify({
            isMasterActive: emp.isMasterActive,
            accountStatus: existingAcc?.accountStatus ?? "UNREGISTERED",
            hadFaceProfile: Boolean(existingFace),
          }),
          afterSnapshot: JSON.stringify({
            isMasterActive: true,
            accountStatus: "UNREGISTERED",
            hadFaceProfile: false,
            safetyPassPreserved: true,
          }),
          timestampIst: nowIst.isoIst,
        });
      });

      return NextResponse.json({
        success: true,
        hadRegistration,
        message: hadRegistration
          ? `Re-registration enabled for ${emp.fullName} (${spNumber}). They can now register fresh on the Register screen. Safety Pass, attendance, and salary records are preserved.`
          : `${emp.fullName} (${spNumber}) is active and ready to register on the Register screen.`,
      });
    }

    // 8. ASSIGN SHIFT
    if (action === "ASSIGN_SHIFT") {
      const spNumber = String(body.spNumber || "").trim().toUpperCase();
      const shiftCode = String(body.shiftCode || "A").trim().toUpperCase();
      const dutyDate = String(body.dutyDate || nowIst.dateStr).trim();
      const notes =
        String(body.notes || "").trim() || "Assigned via Admin Shift Manager";

      if (!SHIFT_DEFINITIONS[shiftCode]) {
        return NextResponse.json(
          { error: `Invalid shift code "${shiftCode}".` },
          { status: 400 }
        );
      }

      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.spNumber, spNumber));

      if (!emp) {
        return NextResponse.json(
          { error: "Employee not found." },
          { status: 404 }
        );
      }

      const shiftTiming = SHIFT_DEFINITIONS[shiftCode].timing;

      await db.transaction(async (tx) => {
        await tx
          .update(employees)
          .set({ defaultShift: shiftCode, updatedAt: new Date() })
          .where(eq(employees.id, emp.id));

        await tx.insert(shiftAssignments).values({
          spNumber,
          employeeId: emp.id,
          dutyDate,
          shiftCode,
          shiftTiming,
          assignedBy: adminUsername,
          notes,
        });

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: adminUsername,
          actionType: "SHIFT_ASSIGNMENT_UPDATED",
          targetEntity: "shift_assignments",
          targetIdentifier: `${spNumber}:${dutyDate}`,
          afterSnapshot: JSON.stringify({ spNumber, dutyDate, shiftCode, shiftTiming }),
          timestampIst: nowIst.isoIst,
        });
      });

      return NextResponse.json({
        success: true,
        message: `Assigned Shift ${shiftCode} (${shiftTiming}) to ${emp.fullName} (${spNumber}).`,
      });
    }

    // 9. UPLOAD / REPLACE SAFETY PASS IMAGE (Manual Single Upload — preserved & hardened)
    if (action === "UPLOAD_SAFETY_PASS") {
      const spNumber = String(body.spNumber || "").trim().toUpperCase();
      const passImageData = String(body.passImageData || "");
      const originalFilename = String(body.originalFilename || "")
        .trim()
        .slice(0, 200);

      if (!isValidImageDataUrl(passImageData, ["jpeg", "jpg", "png", "webp"])) {
        return NextResponse.json(
          { error: "Safety Pass must be a valid JPG, PNG, or WEBP image." },
          { status: 400 }
        );
      }
      if (passImageData.length > 7_500_000) {
        return NextResponse.json(
          { error: "Safety Pass image exceeds 5 MB limit." },
          { status: 400 }
        );
      }

      const [emp] = await db
        .select()
        .from(employees)
        .where(eq(employees.spNumber, spNumber));

      if (!emp) {
        return NextResponse.json(
          { error: `Employee ${spNumber} not found.` },
          { status: 404 }
        );
      }

      const migration0007Applied = await hasSafetyPassStorageSchema();
      const existingPass = await selectSafetyPassBySp(emp.spNumber);

      const decoded = decodeAndValidateSafetyPassDataUrl(passImageData);
      let uploaded: Awaited<
        ReturnType<typeof uploadSafetyPassToPrivateStorage>
      > | null = null;

      if (
        migration0007Applied &&
        isSupabaseStorageConfigured() &&
        decoded.valid &&
        decoded.bytes &&
        decoded.mimeType &&
        decoded.ext
      ) {
        // Upload to a fresh versioned path first so the old pass is preserved on failure
        uploaded = await uploadSafetyPassToPrivateStorage({
          spNumber: emp.spNumber,
          bytes: decoded.bytes,
          mimeType: decoded.mimeType,
          ext: decoded.ext,
        });
      }

      try {
        await db.transaction(async (tx) => {
          const persistedImageData = uploaded
            ? `storage://${uploaded.bucket}/${uploaded.path}`
            : passImageData;

          if (migration0007Applied) {
            await tx
              .insert(safetyPasses)
              .values({
                spNumber: emp.spNumber,
                employeeId: emp.id,
                passNumber: `SP-PASS-${emp.spNumber.slice(-4)}`,
                issueDate: nowIst.dateStr,
                expiryDate: String(body.expiryDate || "2028-12-31"),
                hazardClearanceLevel: String(
                  body.hazardClearanceLevel || "LEVEL-4 PLANT SAFETY CLEARANCE"
                ),
                passImageData: persistedImageData,
                storageBucket: uploaded?.bucket ?? null,
                storagePath: uploaded?.path ?? null,
                mimeType: uploaded?.mimeType ?? decoded.mimeType ?? null,
                fileSizeBytes: uploaded?.sizeBytes ?? (decoded.sizeBytes || null),
                originalFilename:
                  originalFilename ||
                  (decoded.ext ? `${emp.spNumber}.${decoded.ext}` : null),
                uploadedVia: "SINGLE",
                issuedByAdmin: adminUsername,
                isActive: true,
              })
              .onConflictDoUpdate({
                target: safetyPasses.spNumber,
                set: {
                  passImageData: persistedImageData,
                  storageBucket: uploaded?.bucket ?? null,
                  storagePath: uploaded?.path ?? null,
                  mimeType: uploaded?.mimeType ?? decoded.mimeType ?? null,
                  fileSizeBytes: uploaded?.sizeBytes ?? (decoded.sizeBytes || null),
                  originalFilename:
                    originalFilename ||
                    (decoded.ext ? `${emp.spNumber}.${decoded.ext}` : null),
                  uploadedVia: "SINGLE",
                  issuedByAdmin: adminUsername,
                  isActive: true,
                  updatedAt: new Date(),
                },
              });
          } else {
            // Pre-0007 legacy database compatibility — explicit core columns avoid Drizzle emitting missing 0007 columns
            await upsertLegacySafetyPassRow(tx, {
              spNumber: emp.spNumber,
              employeeId: emp.id,
              passNumber: `SP-PASS-${emp.spNumber.slice(-4)}`,
              issueDate: nowIst.dateStr,
              expiryDate: String(body.expiryDate || "2028-12-31"),
              hazardClearanceLevel: String(
                body.hazardClearanceLevel || "LEVEL-4 PLANT SAFETY CLEARANCE"
              ),
              passImageData: persistedImageData,
              issuedByAdmin: adminUsername,
              isActive: true,
            });
          }

          await tx.insert(auditLogs).values({
            actorRole: "ADMIN",
            actorIdentifier: adminUsername,
            actionType: "SAFETY_PASS_UPDATED",
            targetEntity: "safety_passes",
            targetIdentifier: spNumber,
            beforeSnapshot: existingPass
              ? JSON.stringify({
                  storagePath: existingPass.storagePath,
                  originalFilename: existingPass.originalFilename,
                })
              : null,
            afterSnapshot: JSON.stringify({
              storagePath: uploaded?.path ?? null,
              uploadedVia: "SINGLE",
            }),
            timestampIst: nowIst.isoIst,
          });
        });

        // Clean up superseded Storage object ONLY after DB commit succeeded
        if (
          uploaded &&
          existingPass?.storagePath &&
          existingPass.storagePath !== uploaded.path
        ) {
          await deleteSafetyPassFromPrivateStorage(
            existingPass.storagePath,
            existingPass.storageBucket || SAFETY_PASS_BUCKET
          );
        }
      } catch (err) {
        // Rollback newly uploaded orphan file; old Safety Pass remains intact
        if (uploaded?.path) {
          await deleteSafetyPassFromPrivateStorage(
            uploaded.path,
            uploaded.bucket
          );
        }
        throw err;
      }

      return NextResponse.json({
        success: true,
        message: `Safety Pass updated for ${emp.fullName} (${spNumber}).`,
      });
    }

    // 10. LINK ADMIN TO THEIR OWN EMPLOYEE RECORD
    if (action === "LINK_ADMIN_EMPLOYEE") {
      const spNumber = String(body.spNumber || "").trim().toUpperCase();
      if (!spNumber) {
        return NextResponse.json(
          { error: "SP Number is required to link your employee profile." },
          { status: 400 }
        );
      }

      const [emp] = await db
        .select()
        .from(employees)
        .where(
          and(eq(employees.spNumber, spNumber), eq(employees.isMasterActive, true))
        );

      if (!emp) {
        return NextResponse.json(
          { error: `Active employee ${spNumber} not found.` },
          { status: 404 }
        );
      }

      await db
        .update(adminUsers)
        .set({ employeeId: emp.id, spNumber: emp.spNumber })
        .where(eq(adminUsers.username, adminUsername));

      await db.insert(auditLogs).values({
        actorRole: "ADMIN",
        actorIdentifier: adminUsername,
        actionType: "LINK_ADMIN_EMPLOYEE",
        targetEntity: "admin_users",
        targetIdentifier: adminUsername,
        afterSnapshot: JSON.stringify({ linkedSpNumber: emp.spNumber }),
        timestampIst: nowIst.isoIst,
      });

      return NextResponse.json({
        success: true,
        linkedEmployee: emp,
        message: `Linked Admin ${adminUsername} to employee ${emp.fullName} (${emp.spNumber}).`,
      });
    }

    // 11. IMPORT MASTER DATA FROM EXCEL
    if (action === "IMPORT_MASTER_EXCEL") {
      const fileName = String(body.fileName || "excel-upload").slice(0, 120);
      const records = Array.isArray(body.records) ? body.records : [];
      if (records.length === 0 || records.length > 2000) {
        return NextResponse.json(
          { error: "Provide between 1 and 2000 employee records to import." },
          { status: 400 }
        );
      }

      const imported: string[] = [];
      const reactivated: string[] = [];
      const skipped: { spNumber: string; reason: string }[] = [];

      await db.transaction(async (tx) => {
        const existingEmps = await tx.select().from(employees);
        const existingBySp = new Map(existingEmps.map((e) => [e.spNumber, e]));
        const seen = new Set<string>();

        for (const raw of records) {
          const spNumber = String(raw?.spNumber || "")
            .trim()
            .toUpperCase()
            .replace(/\s+/g, "");
          const fullName = String(raw?.fullName || "").trim();
          const department = String(raw?.department || "").trim();
          const designation = String(raw?.designation || "").trim();
          const phoneNumber = String(raw?.phoneNumber || "").replace(/[^\d]/g, "");
          const defaultShift = String(raw?.defaultShift || "")
            .trim()
            .toUpperCase();

          if (!spNumber || !fullName || !designation) {
            skipped.push({
              spNumber: spNumber || "(blank)",
              reason: "Missing SP Number, Name, or Designation",
            });
            continue;
          }
          if (seen.has(spNumber)) {
            skipped.push({ spNumber, reason: "Duplicate in file" });
            continue;
          }
          seen.add(spNumber);

          const existing = existingBySp.get(spNumber);
          if (existing && existing.isMasterActive) {
            skipped.push({ spNumber, reason: "Already active in Master" });
            continue;
          }

          if (existing && !existing.isMasterActive) {
            await tx
              .update(employees)
              .set({
                isMasterActive: true,
                fullName,
                designation,
                ...(department ? { department } : {}),
                ...(phoneNumber ? { phoneNumber } : {}),
                ...(SHIFT_DEFINITIONS[defaultShift] ? { defaultShift } : {}),
                updatedAt: new Date(),
              })
              .where(eq(employees.id, existing.id));
            reactivated.push(`${fullName} (${spNumber})`);
            continue;
          }

          const newDept = department || "DISPATCH";
          const newShift = SHIFT_DEFINITIONS[defaultShift] ? defaultShift : "A";
          const newSkill =
            parseVerifiedSkillMatrix(raw?.skillMatrix) || "UNVERIFIED";
          const newUan = String(raw?.uanNumber || "").trim() || null;
          const newEsic = String(raw?.esicNumber || "").trim() || null;
          const [created] = await tx
            .insert(employees)
            .values({
              spNumber,
              fullName,
              department: newDept,
              designation: designation || "DISPATCH",
              skillMatrix: newSkill,
              uanNumber: newUan,
              esicNumber: newEsic,
              phoneNumber: phoneNumber || null,
              defaultShift: newShift,
              profilePhotoUrl: null,
              isMasterActive: true,
            })
            .returning();

          const passNo = `SP-PASS-${spNumber.slice(-4)}`;
          await insertCoreSafetyPassRow(tx, {
            spNumber,
            employeeId: created.id,
            passNumber: passNo,
            issueDate: nowIst.dateStr,
            expiryDate: "2028-12-31",
            hazardClearanceLevel: "LEVEL-4 PLANT SAFETY CLEARANCE",
            passImageData: generateSafetyPassSvg({
              fullName,
              spNumber,
              department: newDept,
              designation,
              passNumber: passNo,
              issueDate: nowIst.displayDate,
              expiryDate: "31-12-2028",
              hazardLevel: "LEVEL-4 PLANT SAFETY CLEARANCE",
            }),
            issuedByAdmin: adminUsername,
            isActive: true,
          });
          imported.push(`${fullName} (${spNumber})`);
        }

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: adminUsername,
          actionType: "MASTER_EXCEL_IMPORTED",
          targetEntity: "employees",
          targetIdentifier: fileName,
          afterSnapshot: JSON.stringify({
            imported: imported.length,
            reactivated: reactivated.length,
            skipped: skipped.length,
          }),
          timestampIst: nowIst.isoIst,
        });
      });

      return NextResponse.json({
        success: true,
        imported,
        reactivated,
        skipped,
        message: `Import complete: ${imported.length} added, ${reactivated.length} reactivated, ${skipped.length} skipped.`,
      });
    }

    return NextResponse.json({ error: "Unknown admin action." }, { status: 400 });
  } catch (error) {
    console.error("[Admin POST] Error:", error);
    const e = error as {
      code?: string;
      message?: string;
      cause?: { code?: string; message?: string };
    } | null;
    const pgCode = e?.code || e?.cause?.code || "";
    const rawMsg = `${e?.message || ""} ${e?.cause?.message || ""}`;

    if (pgCode === "23505") {
      return NextResponse.json(
        {
          error:
            "A record with this identifier already exists (for example, duplicate SP Number).",
        },
        { status: 409 }
      );
    }
    if (pgCode === "23502") {
      return NextResponse.json(
        {
          error:
            "A required field is missing. Please verify all mandatory fields and try again.",
        },
        { status: 400 }
      );
    }
    if (pgCode === "22P02") {
      return NextResponse.json(
        {
          error:
            "One or more entered values have an invalid format. Please review your input.",
        },
        { status: 400 }
      );
    }
    if (pgCode === "42703") {
      return NextResponse.json(
        {
          error:
            "Database schema mismatch detected for this operation. Please contact the system administrator.",
        },
        { status: 503 }
      );
    }
    if (
      pgCode === "57P01" ||
      pgCode === "53300" ||
      /timeout|ECONNREFUSED|ENOTFOUND/i.test(rawMsg)
    ) {
      return NextResponse.json(
        {
          error:
            "Database connection is temporarily unavailable. Please retry in a moment.",
        },
        { status: 503 }
      );
    }

    return NextResponse.json(
      {
        error:
          "Unable to complete the administrator action due to an unexpected server error. Please retry.",
      },
      { status: 500 }
    );
  }
}
