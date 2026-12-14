import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/duty-utils";
import {
  deactivateAdminPushToken,
  findAdminAccountByUsername,
  getAdminPushStatus,
  lookupApprovalRequestLatestStatus,
  notifyAllAuthorizedAdminsForApproval,
  registerAdminPushToken,
  setAdminDevicePushEnabled,
} from "@/lib/admin-push-service";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

async function requireActiveAdmin(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = verifySessionToken(token);
  if (!session) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "Unauthorized: Administrator authentication required." },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      ),
    };
  }
  if (session.role !== "ADMIN") {
    return {
      ok: false as const,
      response: NextResponse.json(
        {
          error:
            "Forbidden: Only authorized Administrators can register or manage Admin push notifications.",
        },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      ),
    };
  }

  const admin = await findAdminAccountByUsername(session.identifier);
  if (!admin || !admin.isActive) {
    return {
      ok: false as const,
      response: NextResponse.json(
        {
          error:
            "Forbidden: Administrator account is inactive or unauthorized.",
        },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      ),
    };
  }

  return { ok: true as const, admin };
}

/**
 * GET /api/admin/push-tokens
 * Returns Admin push notification status, Firebase Spark readiness, and optionally
 * resolves the latest live status of a deep-linked approval request.
 * Never returns raw FCM device tokens or Firebase credentials.
 */
export async function GET(req: NextRequest) {
  try {
    const auth = await requireActiveAdmin(req);
    if (!auth.ok) return auth.response;

    const { searchParams } = new URL(req.url);
    const currentDeviceToken = searchParams.get("deviceToken") || null;
    const lookupSub = searchParams.get("lookupSubSection");
    const lookupId = searchParams.get("lookupRequestId");

    if (lookupSub && lookupId) {
      const latest = await lookupApprovalRequestLatestStatus({
        targetSubSection: lookupSub,
        approvalRequestId: lookupId,
      });
      return NextResponse.json(
        { latest },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const status = await getAdminPushStatus({
      adminUserId: auth.admin.id,
      currentDeviceToken,
    });

    return NextResponse.json(
      { status },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Admin Push Tokens GET] Error:", error);
    return NextResponse.json(
      { error: "Unable to load push notification status." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

/**
 * POST /api/admin/push-tokens
 * Registers or refreshes an Android FCM device token for the authenticated active Admin.
 */
export async function POST(req: NextRequest) {
  try {
    const auth = await requireActiveAdmin(req);
    if (!auth.ok) return auth.response;

    const body = await req.json().catch(() => ({}));
    const result = await registerAdminPushToken({
      adminUserId: auth.admin.id,
      adminUsername: auth.admin.username,
      deviceToken: body.deviceToken,
      deviceId: body.deviceId,
      deviceLabel: body.deviceLabel,
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const status = await getAdminPushStatus({
      adminUserId: auth.admin.id,
      currentDeviceToken: body.deviceToken,
    });

    return NextResponse.json(
      {
        success: true,
        registered: true,
        disabledByUser: result.disabledByUser,
        status,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Admin Push Tokens POST] Error:", error);
    return NextResponse.json(
      { error: "Unable to register Android push device token." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

/**
 * PATCH /api/admin/push-tokens
 * Supports:
 *   1. Toggling notifications ON/OFF for THIS Admin's device only (never affects other Admins).
 *   2. Sending a verified test FCM notification to the requesting Admin's registered devices.
 */
export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireActiveAdmin(req);
    if (!auth.ok) return auth.response;

    const body = await req.json().catch(() => ({}));

    if (body.action === "SEND_TEST") {
      const eventKey = `test:${auth.admin.id}:${Date.now()}`;
      const delivery = await notifyAllAuthorizedAdminsForApproval({
        eventKey,
        eventType: "TEST_NOTIFICATION",
        approvalRequestId: `TEST-${auth.admin.username}`,
        title: "Duty Management System — Test Alert",
        body: `Push notifications are active for ${auth.admin.fullName} (${auth.admin.username}).`,
        targetSubSection: "DUTY",
        onlyAdminUserId: auth.admin.id,
      });

      const status = await getAdminPushStatus({
        adminUserId: auth.admin.id,
        currentDeviceToken: body.deviceToken || null,
      });

      if (delivery.status === "SKIPPED_UNCONFIGURED") {
        return NextResponse.json(
          {
            success: false,
            error:
              delivery.errorMessage ||
              "Firebase Admin SDK credentials are not configured on the server yet.",
            delivery,
            status,
          },
          { status: 503, headers: { "Cache-Control": "no-store" } }
        );
      }

      if (delivery.status === "SKIPPED_NO_TOKENS") {
        return NextResponse.json(
          {
            success: false,
            error:
              "No active registered Android devices found for your Admin account. Open the installed Android app and grant Notification permission first.",
            delivery,
            status,
          },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        );
      }

      return NextResponse.json(
        {
          success: delivery.successCount > 0,
          message:
            delivery.successCount > 0
              ? `Test notification sent to ${delivery.successCount} of ${delivery.recipientCount} active Android device(s).`
              : delivery.errorMessage || "Test notification delivery failed.",
          delivery,
          status,
        },
        {
          status: delivery.successCount > 0 ? 200 : 502,
          headers: { "Cache-Control": "no-store" },
        }
      );
    }

    if (typeof body.enabled !== "boolean") {
      return NextResponse.json(
        { error: "enabled (boolean) or action='SEND_TEST' is required." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const updated = await setAdminDevicePushEnabled({
      adminUserId: auth.admin.id,
      deviceToken: body.deviceToken,
      enabled: body.enabled,
    });

    if (!updated.ok) {
      return NextResponse.json(
        { error: updated.error },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const status = await getAdminPushStatus({
      adminUserId: auth.admin.id,
      currentDeviceToken: body.deviceToken,
    });

    return NextResponse.json(
      {
        success: true,
        enabled: updated.enabled,
        message: updated.enabled
          ? "Push notifications enabled on this device."
          : "Push notifications disabled on this device. Other Admins and devices are unaffected.",
        status,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Admin Push Tokens PATCH] Error:", error);
    return NextResponse.json(
      { error: "Unable to update push notification setting." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

/**
 * DELETE /api/admin/push-tokens
 * Deactivates the Admin's device token on logout so logged-out phones stop receiving Admin alerts.
 */
export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireActiveAdmin(req);
    if (!auth.ok) return auth.response;

    const body = await req.json().catch(() => ({}));
    const result = await deactivateAdminPushToken({
      adminUserId: auth.admin.id,
      deviceToken: body.deviceToken,
    });

    return NextResponse.json(
      { success: true, deactivatedCount: result.deactivatedCount },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Admin Push Tokens DELETE] Error:", error);
    return NextResponse.json(
      { error: "Unable to deactivate push device token." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
