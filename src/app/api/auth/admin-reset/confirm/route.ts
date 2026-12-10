import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { adminPasswordResetTokens, adminUsers, auditLogs } from "@/db/schema";
import { getClientIp, hashAdminResetToken } from "@/lib/admin-reset";
import { getNowIST, hashPassword } from "@/lib/duty-utils";
import { and, eq, gt, isNull } from "drizzle-orm";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const rawToken = String(body.token || "").trim();
    const newPassword = String(body.newPassword || "");
    const confirmPassword = String(body.confirmPassword || "");

    if (!rawToken || rawToken.length < 32) {
      return NextResponse.json(
        { error: "Invalid password reset link." },
        { status: 400 }
      );
    }
    if (newPassword.length < 8) {
      return NextResponse.json(
        { error: "New password must be at least 8 characters long." },
        { status: 400 }
      );
    }
    if (newPassword !== confirmPassword) {
      return NextResponse.json(
        { error: "New Password and Confirm New Password do not match." },
        { status: 400 }
      );
    }

    const tokenHash = hashAdminResetToken(rawToken);
    const now = new Date();
    const nowIst = getNowIST();
    const ip = getClientIp(req);

    const outcome = await db.transaction(async (tx) => {
      // Atomic single-use consumption: fails cleanly if already used or expired
      const consumed = await tx
        .update(adminPasswordResetTokens)
        .set({ usedAt: now })
        .where(
          and(
            eq(adminPasswordResetTokens.tokenHash, tokenHash),
            isNull(adminPasswordResetTokens.usedAt),
            gt(adminPasswordResetTokens.expiresAt, now)
          )
        )
        .returning({
          id: adminPasswordResetTokens.id,
          adminUserId: adminPasswordResetTokens.adminUserId,
        });

      if (consumed.length === 0) {
        const [existing] = await tx
          .select({
            usedAt: adminPasswordResetTokens.usedAt,
            expiresAt: adminPasswordResetTokens.expiresAt,
          })
          .from(adminPasswordResetTokens)
          .where(eq(adminPasswordResetTokens.tokenHash, tokenHash))
          .limit(1);

        if (!existing) {
          return { ok: false as const, error: "Invalid password reset link." };
        }
        if (existing.usedAt) {
          return {
            ok: false as const,
            error:
              "This password reset link has already been used. Please request a new reset link.",
          };
        }
        return {
          ok: false as const,
          error:
            "This password reset link has expired. Please request a new reset link.",
        };
      }

      const adminUserId = consumed[0].adminUserId;
      const [admin] = await tx
        .select({
          id: adminUsers.id,
          username: adminUsers.username,
        })
        .from(adminUsers)
        .where(eq(adminUsers.id, adminUserId))
        .limit(1);

      if (!admin) {
        return { ok: false as const, error: "Administrator account not found." };
      }

      // Hash with the exact existing scrypt + 16-byte salt method
      const passwordHash = hashPassword(newPassword);

      await tx
        .update(adminUsers)
        .set({ passwordHash })
        .where(eq(adminUsers.id, admin.id));

      // Invalidate any other open tokens for this admin
      await tx
        .update(adminPasswordResetTokens)
        .set({ usedAt: now })
        .where(
          and(
            eq(adminPasswordResetTokens.adminUserId, admin.id),
            isNull(adminPasswordResetTokens.usedAt)
          )
        );

      await tx.insert(auditLogs).values({
        actorRole: "ADMIN",
        actorIdentifier: admin.username,
        actionType: "ADMIN_PASSWORD_RESET_COMPLETED",
        targetEntity: "admin_users",
        targetIdentifier: admin.username,
        ipOrDevice: ip.slice(0, 120),
        timestampIst: nowIst.isoIst,
      });

      return { ok: true as const };
    });

    if (!outcome.ok) {
      return NextResponse.json({ error: outcome.error }, { status: 400 });
    }

    return NextResponse.json({
      success: true,
      message:
        "Administrator password updated successfully. You may now sign in with your new password.",
    });
  } catch (error) {
    console.error("[Admin Reset Confirm] Error:", error);
    return NextResponse.json(
      { error: "Unable to complete password reset right now." },
      { status: 500 }
    );
  }
}
