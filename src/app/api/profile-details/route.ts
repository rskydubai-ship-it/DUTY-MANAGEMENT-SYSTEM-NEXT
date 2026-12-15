import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/db";
import { evaluateEmployeeAccountAccess } from "@/lib/account-guards";
import { resolveAdminEmployee } from "@/lib/admin-employee";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/duty-utils";
import { getEmployeeProfileDetailsBySp } from "@/lib/employee-profile-details-db";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

interface EmployeeProfilePhotoRow {
  id: number;
  sp_number: string;
  full_name: string;
  department: string | null;
  designation: string | null;
  skill_matrix: string | null;
  phone_number: string | null;
  registered_phone: string | null;
  profile_photo_url: string | null;
  is_master_active: boolean;
  account_status: string | null;
}

export async function GET(req: NextRequest) {
  try {
    const token = req.cookies.get(SESSION_COOKIE)?.value;
    const session = verifySessionToken(token);
    if (!session) {
      return NextResponse.json(
        { error: "Sign in to view Employee Profile Details." },
        { status: 401, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const { searchParams } = new URL(req.url);
    const requestedSp = (searchParams.get("spNumber") || "")
      .trim()
      .toUpperCase();
    const selfOnly = searchParams.get("self") === "1";

    let targetSp = "";

    if (session.role === "EMPLOYEE") {
      if (requestedSp && requestedSp !== session.identifier) {
        return NextResponse.json(
          { error: "Forbidden: You can only view your own Profile Details." },
          { status: 403, headers: { "Cache-Control": "private, no-store" } }
        );
      }
      targetSp = session.identifier;
    } else if (session.role === "ADMIN") {
      if (selfOnly || !requestedSp) {
        const { linkedSpNumber } = await resolveAdminEmployee(
          session.identifier
        );
        if (!linkedSpNumber) {
          return NextResponse.json(
            {
              error:
                "No employee record is linked to your administrator account.",
              notLinked: true,
            },
            { status: 404, headers: { "Cache-Control": "private, no-store" } }
          );
        }
        targetSp = linkedSpNumber;
      } else {
        targetSp = requestedSp;
      }
    } else {
      return NextResponse.json(
        { error: "Unauthorized session role." },
        { status: 401, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const [empRes, imported] = await Promise.all([
      getPool().query<EmployeeProfilePhotoRow>(
        `
          SELECT
            e.id,
            e.sp_number,
            e.full_name,
            e.department,
            e.designation,
            e.skill_matrix,
            e.phone_number,
            ua.phone_number AS registered_phone,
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
            ua.account_status
          FROM employees e
          LEFT JOIN user_accounts ua ON ua.sp_number = e.sp_number
          WHERE UPPER(e.sp_number) = $1
          LIMIT 1
        `,
        [targetSp]
      ),
      getEmployeeProfileDetailsBySp(targetSp),
    ]);

    const empRow = empRes.rows[0];
    if (!empRow) {
      return NextResponse.json(
        { error: "Employee profile not found." },
        { status: 404, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    if (session.role === "EMPLOYEE") {
      const access = evaluateEmployeeAccountAccess({
        isMasterActive: empRow.is_master_active,
        accountStatus: empRow.account_status,
      });
      if (!access.allowed) {
        return NextResponse.json(
          { error: access.error },
          { status: access.status, headers: { "Cache-Control": "private, no-store" } }
        );
      }
    }

    const phone =
      (empRow.registered_phone || empRow.phone_number || "").trim() || null;

    return NextResponse.json(
      {
        profile: {
          spNumber: empRow.sp_number,
          fullName: empRow.full_name,
          phoneNumber: phone,
          department: empRow.department || "DISPATCH",
          designation: empRow.designation || "",
          skillMatrix: empRow.skill_matrix || "UNVERIFIED",
          profilePhotoUrl: empRow.profile_photo_url,
          dob: imported.details?.dobDisplay ?? null,
          doj: imported.details?.dojDisplay ?? null,
          jntvtiResult: imported.details?.jntvtiResult ?? null,
          hasImportedDetails: Boolean(imported.details),
          detailsUpdatedAt: imported.details?.updatedAt
            ? imported.details.updatedAt.toISOString()
            : null,
        },
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    console.error("GET /api/profile-details error:", err);
    return NextResponse.json(
      { error: "Failed to load Employee Profile Details." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}
