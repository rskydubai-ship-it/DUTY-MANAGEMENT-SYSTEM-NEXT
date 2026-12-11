import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/db";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/duty-utils";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

/**
 * TEMPORARY READ-ONLY DIAGNOSTIC ROUTE (PREVIEW ONLY, ADMIN AUTHENTICATED)
 * Executes ONLY the read-only pg_roles role/rolbypassrls verification through
 * the live application `getPool()` / `DATABASE_URL` connection.
 * Must be removed immediately after verification.
 */
export async function GET(req: NextRequest) {
  // Strictly Preview-only — refuse execution in Production or any non-preview env
  if (process.env.VERCEL_ENV !== "preview") {
    return NextResponse.json({ error: "Not Found" }, { status: 404 });
  }

  // Strictly Admin-authenticated via existing signed HttpOnly session cookie
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = verifySessionToken(token);
  if (session?.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Unauthorized: Administrator session required." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const result = await getPool().query<{
      current_user: string;
      session_user: string;
      rolbypassrls: boolean;
    }>(`
      SELECT
        current_user,
        session_user,
        r.rolbypassrls
      FROM pg_roles r
      WHERE r.rolname = current_user;
    `);

    const row = result.rows[0] ?? null;
    if (row) {
      console.log(
        `[TempDiagDbRole] current_user=${row.current_user} session_user=${row.session_user} rolbypassrls=${String(row.rolbypassrls)}`
      );
    }

    return NextResponse.json(
      {
        ok: true,
        environment: "preview",
        current_user: row?.current_user ?? null,
        session_user: row?.session_user ?? null,
        rolbypassrls: row?.rolbypassrls ?? null,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: "Read-only database role query failed." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
