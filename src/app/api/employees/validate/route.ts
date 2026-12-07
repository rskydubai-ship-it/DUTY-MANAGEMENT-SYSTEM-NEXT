import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  dutyEntries,
  employees,
  faceProfiles,
  safetyPasses,
  userAccounts,
} from "@/db/schema";
import { ensureAdminBootstrapped } from "@/lib/bootstrap";
import { desc, eq } from "drizzle-orm";
import {
  getNowIST,
  SESSION_COOKIE,
  SHIFT_DEFINITIONS,
  verifySessionToken,
} from "@/lib/duty-utils";

export async function GET(req: NextRequest) {
  try {
    await ensureAdminBootstrapped();
    const token = req.cookies.get(SESSION_COOKIE)?.value;
    const session = verifySessionToken(token);
    const isAdmin = session?.role === "ADMIN";

    const { searchParams } = new URL(req.url);
    const spNumber = (searchParams.get("spNumber") || "").trim().toUpperCase();

    if (!spNumber) {
      return NextResponse.json(
        { valid: false, error: "Please enter an SP Number." },
        { status: 400 }
      );
    }

    const [emp] = await db
      .select()
      .from(employees)
      .where(eq(employees.spNumber, spNumber));

    if (!emp) {
      return NextResponse.json({
        valid: false,
        spNumber,
        error: `SP Number "${spNumber}" was not found in the authorized Employee Master.`,
      });
    }

    const [account] = await db
      .select()
      .from(userAccounts)
      .where(eq(userAccounts.spNumber, spNumber));

    if (
      !emp.isMasterActive ||
      account?.accountStatus === "DEACTIVATED" ||
      account?.accountStatus === "REJECTED"
    ) {
      return NextResponse.json({
        valid: false,
        spNumber,
        error:
          "This employee account is inactive or deactivated. Please contact the Administrator.",
      });
    }

    const [[face], [pass], recentEntries] = await Promise.all([
      db
        .select({ id: faceProfiles.id })
        .from(faceProfiles)
        .where(eq(faceProfiles.spNumber, spNumber)),
      db
        .select({ id: safetyPasses.id })
        .from(safetyPasses)
        .where(eq(safetyPasses.spNumber, spNumber)),
      db
        .select()
        .from(dutyEntries)
        .where(eq(dutyEntries.spNumber, spNumber))
        .orderBy(desc(dutyEntries.id))
        .limit(5),
    ]);

    const nowIst = getNowIST();
    const openDutyEntry =
      recentEntries.find(
        (e) =>
          Boolean(e.dutyInTime) &&
          !e.dutyOutTime &&
          e.approvalStatus !== "REJECTED"
      ) || null;
    const todayDutyEntry =
      recentEntries.find((e) => e.dutyDate === nowIst.dateStr) || null;

    // Security: NEVER expose employee phone number on public validation endpoint
    return NextResponse.json({
      valid: true,
      employee: {
        id: emp.id,
        spNumber: emp.spNumber,
        fullName: emp.fullName,
        department: emp.department,
        designation: emp.designation,
        ...(isAdmin ? { phoneNumber: emp.phoneNumber } : {}),
        defaultShift: emp.defaultShift,
        scheduledTiming:
          SHIFT_DEFINITIONS[emp.defaultShift]?.timing || "06:00 AM – 02:00 PM",
        profilePhotoUrl: emp.profilePhotoUrl,
        isMasterActive: emp.isMasterActive,
      },
      isRegistered: Boolean(account),
      accountStatus: account?.accountStatus || "UNREGISTERED",
      hasFaceProfile: Boolean(face),
      hasSafetyPass: Boolean(pass),
      openDutyEntry,
      todayDutyEntry,
      currentIst: nowIst,
    });
  } catch (error) {
    console.error("[Validate SP] Error:", error);
    return NextResponse.json(
      { valid: false, error: "Unable to validate SP Number right now." },
      { status: 500 }
    );
  }
}
