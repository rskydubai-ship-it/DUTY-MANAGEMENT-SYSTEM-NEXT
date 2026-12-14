import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { adminPasswordResetTokens, adminUsers, auditLogs } from "@/db/schema";
import { ensureAdminBootstrapped } from "@/lib/bootstrap";
import {
  ADMIN_RESET_MESSAGES,
  ADMIN_RESET_TOKEN_TTL_MS,
  buildAdminResetUrl,
  DEFAULT_ADMIN_RESET_EMAIL,
  generateAdminResetToken,
  getClientIp,
  resolveAppPublicUrl,
  validateAdminResetEmail,
} from "@/lib/admin-reset";
import {
  getNowIST,
  SESSION_COOKIE,
  verifySessionToken,
} from "@/lib/duty-utils";
import {
  isEmailTransportConfigured,
  sendAdminPasswordResetEmail,
} from "@/lib/email";
import {
  buildRateLimitExceededResponse,
  checkDistributedRateLimit,
  RATE_LIMIT_RULES,
} from "@/lib/rate-limit";
import { and, eq, isNull, sql } from "drizzle-orm";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

export async function POST(req: NextRequest) {
  try {
    const rateResult = await checkDistributedRateLimit(
      req,
      RATE_LIMIT_RULES.ADMIN_RESET_REQUEST
    );
    if (!rateResult.allowed) {
      return buildRateLimitExceededResponse(
        rateResult,
        RATE_LIMIT_RULES.ADMIN_RESET_REQUEST
      );
    }

    const ip = getClientIp(req);

    const body = await req.json();
    const validation = validateAdminResetEmail(body.email);
    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }
    const rawEmail = validation.email;

    // Specific registered/unregistered email feedback is ONLY permitted for an
    // already-authenticated Admin session; public callers always receive a
    // neutral response to prevent admin email enumeration.
    const sessionToken = req.cookies.get(SESSION_COOKIE)?.value;
    const session = verifySessionToken(sessionToken);
    const isAuthenticatedAdmin = session?.role === "ADMIN";

    // Check email delivery config and explicit APP_PUBLIC_URL BEFORE querying admin records (no account enumeration)
    if (!isEmailTransportConfigured()) {
      console.error(
        "[Admin Reset Request] Email provider not configured. Set RESEND_API_KEY or SMTP_USER + SMTP_PASS in Vercel Environment Variables."
      );
      return NextResponse.json(
        {
          error:
            "Password reset email delivery is not configured on the server yet. Please configure the email provider environment variables.",
        },
        { status: 503 }
      );
    }

    const appPublicUrl = resolveAppPublicUrl();
    if (!appPublicUrl) {
      console.error(
        "[Admin Reset Request] APP_PUBLIC_URL is missing or invalid. Set APP_PUBLIC_URL (e.g. https://your-deployment-url.vercel.app) in Vercel Environment Variables."
      );
      return NextResponse.json(
        {
          error:
            "Password reset base URL (APP_PUBLIC_URL) is not configured on the server. Please configure APP_PUBLIC_URL and redeploy.",
        },
        { status: 503 }
      );
    }

    await ensureAdminBootstrapped();

    const configuredFallbackEmail = (
      process.env.ADMIN_RESET_EMAIL?.trim() || DEFAULT_ADMIN_RESET_EMAIL
    ).toLowerCase();

    // Match registered admin email case-insensitively (explicit columns for pre-0010 compatibility)
    let [admin] = await db
      .select({
        id: adminUsers.id,
        username: adminUsers.username,
        fullName: adminUsers.fullName,
        email: adminUsers.email,
      })
      .from(adminUsers)
      .where(sql`LOWER(${adminUsers.email}) = ${rawEmail}`)
      .limit(1);

    // Backward-compatible fallback if primary admin row existed before email column was populated
    if (!admin && rawEmail === configuredFallbackEmail) {
      const [primaryAdmin] = await db
        .select({
          id: adminUsers.id,
          username: adminUsers.username,
          fullName: adminUsers.fullName,
          email: adminUsers.email,
        })
        .from(adminUsers)
        .orderBy(adminUsers.id)
        .limit(1);
      if (primaryAdmin && (!primaryAdmin.email || !primaryAdmin.email.trim())) {
        admin = primaryAdmin;
      }
    }

    // Never reveal whether the email matched an account to unauthenticated/public callers.
    // Only an authenticated Admin session receives specific unregistered-email feedback.
    if (!admin) {
      if (isAuthenticatedAdmin) {
        return NextResponse.json(
          { error: ADMIN_RESET_MESSAGES.AUTHENTICATED_INVALID_EMAIL },
          { status: 400 }
        );
      }
      return NextResponse.json({
        success: true,
        message: ADMIN_RESET_MESSAGES.PUBLIC_GENERIC_SUCCESS,
      });
    }

    const targetEmail = (admin.email || configuredFallbackEmail).trim();
    const { rawToken, tokenHash } = generateAdminResetToken();
    const expiresAt = new Date(Date.now() + ADMIN_RESET_TOKEN_TTL_MS);
    const nowIst = getNowIST();

    await db.transaction(async (tx) => {
      // Invalidate any previously issued unused tokens for this admin
      await tx
        .update(adminPasswordResetTokens)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(adminPasswordResetTokens.adminUserId, admin.id),
            isNull(adminPasswordResetTokens.usedAt)
          )
        );

      await tx.insert(adminPasswordResetTokens).values({
        adminUserId: admin.id,
        tokenHash,
        expiresAt,
        requestedIp: ip.slice(0, 120),
      });

      await tx.insert(auditLogs).values({
        actorRole: "ADMIN",
        actorIdentifier: admin.username,
        actionType: "ADMIN_PASSWORD_RESET_REQUESTED",
        targetEntity: "admin_users",
        targetIdentifier: admin.username,
        afterSnapshot: JSON.stringify({
          expiresAt: expiresAt.toISOString(),
        }),
        ipOrDevice: ip.slice(0, 120),
        timestampIst: nowIst.isoIst,
      });
    });

    const resetUrl = buildAdminResetUrl(appPublicUrl, rawToken);

    await sendAdminPasswordResetEmail({
      to: targetEmail,
      adminName: admin.fullName,
      resetUrl,
      expiresMinutes: 30,
    });

    return NextResponse.json({
      success: true,
      message: isAuthenticatedAdmin
        ? ADMIN_RESET_MESSAGES.AUTHENTICATED_SUCCESS
        : ADMIN_RESET_MESSAGES.PUBLIC_GENERIC_SUCCESS,
    });
  } catch (error) {
    console.error("[Admin Reset Request] Error:", error);
    return NextResponse.json(
      { error: "Unable to process password reset request right now." },
      { status: 500 }
    );
  }
}
