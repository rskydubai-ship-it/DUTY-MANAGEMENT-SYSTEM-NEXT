import { NextResponse } from "next/server";
import { db } from "@/db";
import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

export async function GET() {
  try {
    await db.execute(sql`SELECT 1`);
    return NextResponse.json({
      ok: true,
      service: "duty-management-system",
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[Health] Database check failed:", error);
    return NextResponse.json(
      { ok: false, error: "Database connectivity check failed" },
      { status: 500 }
    );
  }
}
