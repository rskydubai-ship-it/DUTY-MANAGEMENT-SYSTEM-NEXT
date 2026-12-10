import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { adminPasswordResetTokens } from "@/db/schema";
import { hashAdminResetToken } from "@/lib/admin-reset";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const rawToken = String(searchParams.get("token") || "").trim();

    if (!rawToken || rawToken.length < 32) {
      return NextResponse.json(
        {
          valid: false,
          reason: "INVALID",
          error: "This password reset link is invalid.",
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const tokenHash = hashAdminResetToken(rawToken);
    const [record] = await db
      .select({
        id: adminPasswordResetTokens.id,
        expiresAt: adminPasswordResetTokens.expiresAt,
        usedAt: adminPasswordResetTokens.usedAt,
      })
      .from(adminPasswordResetTokens)
      .where(eq(adminPasswordResetTokens.tokenHash, tokenHash))
      .limit(1);

    if (!record) {
      return NextResponse.json(
        {
          valid: false,
          reason: "INVALID",
          error: "This password reset link is invalid.",
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (record.usedAt) {
      return NextResponse.json(
        {
          valid: false,
          reason: "USED",
          error:
            "This password reset link has already been used. Please request a new reset link if needed.",
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (record.expiresAt.getTime() <= Date.now()) {
      return NextResponse.json(
        {
          valid: false,
          reason: "EXPIRED",
          error:
            "This password reset link has expired. Please request a new reset link.",
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    return NextResponse.json(
      {
        valid: true,
        expiresAt: record.expiresAt.toISOString(),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Admin Reset Verify] Error:", error);
    return NextResponse.json(
      { valid: false, error: "Unable to verify password reset link." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
