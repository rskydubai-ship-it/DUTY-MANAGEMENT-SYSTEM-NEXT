import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/db";
import {
  getNowIST,
  SESSION_COOKIE,
  SHIFT_DEFINITIONS,
  verifySessionToken,
} from "@/lib/duty-utils";
import {
  buildRateLimitExceededResponse,
  checkDistributedRateLimit,
  RATE_LIMIT_RULES,
} from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

interface ValidateQueryRow {
  id: number;
  sp_number: string;
  full_name: string;
  department: string;
  designation: string;
  skill_matrix: string | null;
  phone_number: string | null;
  default_shift: string;
  is_master_active: boolean;
  profile_photo_url?: string | null;
  account_status: string | null;
  has_face_profile: boolean;
  has_safety_pass: boolean;
  open_duty_entry: Record<string, unknown> | null;
  today_duty_entry: Record<string, unknown> | null;
  is_today_off_day: boolean;
}

function mapDutyEntryRow(row: Record<string, unknown> | null) {
  if (!row) return null;
  return {
    id: row.id,
    spNumber: row.sp_number,
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    dutyDate: row.duty_date,
    shiftCode: row.shift_code,
    scheduledTiming: row.scheduled_timing,
    scheduledStartTime: row.scheduled_start_time ?? null,
    scheduledEndTime: row.scheduled_end_time ?? null,
    dutyInTime: row.duty_in_time,
    dutyInTimestamp: row.duty_in_timestamp,
    actualPunchInAt: row.actual_punch_in_at ?? null,
    attendanceStartAt: row.attendance_start_at ?? null,
    dutyInMethod: row.duty_in_method,
    dutyInFaceScore: row.duty_in_face_score,
    dutyOutTime: row.duty_out_time,
    dutyOutTimestamp: row.duty_out_timestamp,
    actualPunchOutAt: row.actual_punch_out_at ?? null,
    dutyOutMethod: row.duty_out_method,
    dutyOutFaceScore: row.duty_out_face_score,
    isAutoPunchOut: Boolean(row.is_auto_punch_out),
    approvalStatus: row.approval_status,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at,
    rejectionReason: row.rejection_reason,
    remarks: row.remarks,
  };
}

export async function GET(req: NextRequest) {
  try {
    const rateResult = await checkDistributedRateLimit(
      req,
      RATE_LIMIT_RULES.EMPLOYEES_VALIDATE_GET
    );
    if (!rateResult.allowed) {
      return buildRateLimitExceededResponse(
        rateResult,
        RATE_LIMIT_RULES.EMPLOYEES_VALIDATE_GET
      );
    }

    const token = req.cookies.get(SESSION_COOKIE)?.value;
    const session = verifySessionToken(token);
    const isAdmin = session?.role === "ADMIN";

    const { searchParams } = new URL(req.url);
    const spNumber = (searchParams.get("spNumber") || "").trim().toUpperCase();
    const includePhoto = searchParams.get("includePhoto") === "1";

    if (!spNumber) {
      return NextResponse.json(
        { valid: false, error: "Please enter an SP Number." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const nowIst = getNowIST();

    // Single indexed round-trip combining employee, user_account, face_profile,
    // safety_pass, open duty entry, and today's duty entry without transferring
    // multi-megabyte base64 profile_photo_url blobs unless explicitly requested.
    const queryText = `
      SELECT
        e.id,
        e.sp_number,
        e.full_name,
        e.department,
        e.designation,
        e.skill_matrix,
        e.phone_number,
        e.default_shift,
        e.is_master_active,
        ${
          includePhoto
            ? `CASE
          WHEN e.profile_photo_url IS NOT NULL
            AND e.profile_photo_url <> ''
            AND e.profile_photo_url IS DISTINCT FROM (
              SELECT fp.reference_photo_data FROM face_profiles fp WHERE fp.sp_number = e.sp_number LIMIT 1
            )
          THEN e.profile_photo_url
          ELSE NULL
        END AS profile_photo_url,`
            : ""
        }
        ua.account_status,
        EXISTS(SELECT 1 FROM face_profiles fp WHERE fp.sp_number = e.sp_number) AS has_face_profile,
        EXISTS(SELECT 1 FROM safety_passes sp WHERE sp.sp_number = e.sp_number) AS has_safety_pass,
        (
          SELECT row_to_json(de_open)
          FROM (
            SELECT id, sp_number, employee_id, employee_name, duty_date, shift_code,
                   scheduled_timing, scheduled_start_time, scheduled_end_time,
                   duty_in_time, duty_in_timestamp, actual_punch_in_at, attendance_start_at,
                   duty_in_method, duty_in_face_score, duty_out_time, duty_out_timestamp,
                   actual_punch_out_at, duty_out_method, duty_out_face_score,
                   is_auto_punch_out, approval_status, approved_by, approved_at,
                   rejection_reason, remarks
            FROM duty_entries
            WHERE sp_number = e.sp_number
              AND duty_in_time IS NOT NULL
              AND duty_in_time <> ''
              AND (duty_out_time IS NULL OR duty_out_time = '')
              AND approval_status <> 'REJECTED'
            ORDER BY id DESC
            LIMIT 1
          ) de_open
        ) AS open_duty_entry,
        (
          SELECT row_to_json(de_today)
          FROM (
            SELECT id, sp_number, employee_id, employee_name, duty_date, shift_code,
                   scheduled_timing, scheduled_start_time, scheduled_end_time,
                   duty_in_time, duty_in_timestamp, actual_punch_in_at, attendance_start_at,
                   duty_in_method, duty_in_face_score, duty_out_time, duty_out_timestamp,
                   actual_punch_out_at, duty_out_method, duty_out_face_score,
                   is_auto_punch_out, approval_status, approved_by, approved_at,
                   rejection_reason, remarks
            FROM duty_entries
            WHERE sp_number = e.sp_number
              AND duty_date = $2
            ORDER BY id DESC
            LIMIT 1
          ) de_today
        ) AS today_duty_entry,
        (
          EXISTS(
            SELECT 1 FROM off_day_records odr
            WHERE odr.sp_number = e.sp_number AND odr.off_date = $2
          )
          OR EXISTS(
            SELECT 1 FROM approved_attendance aa
            WHERE aa.sp_number = e.sp_number
              AND aa.duty_date = $2
              AND (aa.shift_code = 'OFF' OR aa.attendance_status = 'OFF')
          )
        ) AS is_today_off_day
      FROM employees e
      LEFT JOIN user_accounts ua ON ua.sp_number = e.sp_number
      WHERE e.sp_number = $1
      LIMIT 1
    `;

    const result = await getPool().query<ValidateQueryRow>(queryText, [
      spNumber,
      nowIst.dateStr,
    ]);
    const row = result.rows[0];

    if (!row) {
      return NextResponse.json(
        {
          valid: false,
          spNumber,
          error: `SP Number "${spNumber}" was not found in the authorized Employee Master.`,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (
      !row.is_master_active ||
      row.account_status === "DEACTIVATED" ||
      row.account_status === "REJECTED"
    ) {
      return NextResponse.json(
        {
          valid: false,
          spNumber,
          error:
            "This employee account is inactive or deactivated. Please contact the Administrator.",
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    // Security: NEVER expose employee phone number on public validation endpoint
    return NextResponse.json(
      {
        valid: true,
        employee: {
          id: row.id,
          spNumber: row.sp_number,
          fullName: row.full_name,
          department: row.department || "DISPATCH",
          designation: row.designation,
          skillMatrix: row.skill_matrix || "UNVERIFIED",
          ...(isAdmin ? { phoneNumber: row.phone_number } : {}),
          defaultShift: row.default_shift,
          scheduledTiming:
            SHIFT_DEFINITIONS[row.default_shift]?.timing ||
            "06:00 AM – 02:00 PM",
          profilePhotoUrl: includePhoto ? (row.profile_photo_url ?? null) : null,
          isMasterActive: row.is_master_active,
        },
        isRegistered: Boolean(row.account_status),
        accountStatus: row.account_status || "UNREGISTERED",
        hasFaceProfile: Boolean(row.has_face_profile),
        hasSafetyPass: Boolean(row.has_safety_pass),
        openDutyEntry: mapDutyEntryRow(row.open_duty_entry),
        todayDutyEntry: mapDutyEntryRow(row.today_duty_entry),
        isTodayOffDay: Boolean(row.is_today_off_day),
        currentIst: nowIst,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Validate SP] Error:", error);
    return NextResponse.json(
      { valid: false, error: "Unable to validate SP Number right now." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
