import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/duty-utils";
import {
  getSafetyPassDashboardData,
  processExpiredSafetyPassAlertsAndNotify,
} from "@/lib/safety-pass-expiry-service";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

function verifyAdminRequest(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = verifySessionToken(token);
  if (!session) return { ok: false as const, status: 401 };
  if (session.role !== "ADMIN") return { ok: false as const, status: 403 };
  return { ok: true as const, session };
}

export async function GET(req: NextRequest) {
  try {
    const auth = verifyAdminRequest(req);
    if (!auth.ok) {
      return NextResponse.json(
        {
          error:
            auth.status === 401
              ? "Unauthorized: Administrator session required."
              : "Forbidden: Administrator privileges required.",
        },
        { status: auth.status, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const dashboard = await getSafetyPassDashboardData();
    return NextResponse.json(
      {
        todayDateIst: dashboard.todayDateIst,
        expiredCount: dashboard.summary.expiredCount,
        expiredAlerts: dashboard.expiredAlerts,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    console.error("[Admin Safety Pass Notifications GET] Error:", error);
    return NextResponse.json(
      { error: "Failed to load Safety Pass expiry alerts." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = verifyAdminRequest(req);
    if (!auth.ok) {
      return NextResponse.json(
        {
          error:
            auth.status === 401
              ? "Unauthorized: Administrator session required."
              : "Forbidden: Administrator privileges required.",
        },
        { status: auth.status, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const result = await processExpiredSafetyPassAlertsAndNotify();
    return NextResponse.json(
      {
        ok: true,
        ...result,
        message:
          result.newlyAlertedCount > 0
            ? `Dispatched ${result.newlyAlertedCount} new expired Safety Pass alert(s) to authorized Admins (${result.pushSentCount} push delivered).`
            : result.checkedExpiredCount > 0
              ? `All ${result.checkedExpiredCount} expired Safety Pass alert(s) have already been recorded (0 duplicate notifications sent).`
              : "No expired Safety Passes found today.",
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    console.error("[Admin Safety Pass Notifications POST] Error:", error);
    return NextResponse.json(
      { error: "Failed to check expired Safety Pass notifications." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}
