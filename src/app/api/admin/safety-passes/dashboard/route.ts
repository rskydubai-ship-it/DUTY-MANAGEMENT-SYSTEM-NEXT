import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/duty-utils";
import { buildSafeSafetyPassDbError } from "@/lib/safety-pass-db";
import {
  getSafetyPassDashboardData,
  updateSafetyPassSettings,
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

    const payload = await getSafetyPassDashboardData();
    return NextResponse.json(payload, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("[Admin Safety Pass Dashboard GET] Error:", error);
    const safeErr = buildSafeSafetyPassDbError(
      error,
      "Failed to load Safety Pass Management Dashboard."
    );
    return NextResponse.json(
      { error: safeErr.message, errorCode: safeErr.code },
      { status: safeErr.status, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}

export async function PATCH(req: NextRequest) {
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

    const body = await req.json();
    const expiringSoonDays = Number(body?.expiringSoonDays);
    const criticalDays =
      body?.criticalDays !== undefined ? Number(body.criticalDays) : 7;

    if (
      !Number.isFinite(expiringSoonDays) ||
      expiringSoonDays < 7 ||
      expiringSoonDays > 180
    ) {
      return NextResponse.json(
        {
          error:
            "Expiring soon threshold must be between 7 and 180 days.",
        },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    if (!Number.isFinite(criticalDays) || criticalDays < 1 || criticalDays > 30) {
      return NextResponse.json(
        { error: "Critical warning threshold must be between 1 and 30 days." },
        { status: 400, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const saved = await updateSafetyPassSettings({
      expiringSoonDays,
      criticalDays,
      updatedBy: auth.session.identifier,
    });

    return NextResponse.json(
      {
        ok: true,
        settings: saved,
        message: `Expiry warning threshold updated to ${saved.expiringSoonDays} days (critical: ${saved.criticalDays} days).`,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    console.error("[Admin Safety Pass Settings PATCH] Error:", error);
    const msg =
      error instanceof Error
        ? error.message
        : "Failed to save Safety Pass expiry settings.";
    return NextResponse.json(
      { error: msg },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}
