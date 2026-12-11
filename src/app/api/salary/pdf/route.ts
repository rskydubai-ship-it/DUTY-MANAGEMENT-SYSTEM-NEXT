import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { employees, userAccounts } from "@/db/schema";
import { ensureAdminBootstrapped } from "@/lib/bootstrap";
import { resolveAdminEmployee } from "@/lib/admin-employee";
import { evaluateEmployeeAccountAccess } from "@/lib/account-guards";
import { getNowIST, SESSION_COOKIE, verifySessionToken } from "@/lib/duty-utils";
import { resolveEmployeeSalaryForMonth } from "@/lib/salary-db";
import {
  buildSalarySlipFileName,
  generateSalarySlipPdfBuffer,
} from "@/lib/salary-pdf";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

/**
 * Authenticated server-side PDF generator for KHAN ENTERPRISE Monthly Pay Slip.
 * Enables reliable downloads on Android mobile WebView (where client blob: URLs
 * are ignored by WebView's download manager) as well as desktop & mobile browsers.
 */
export async function GET(req: NextRequest) {
  try {
    await ensureAdminBootstrapped();
    const token = req.cookies.get(SESSION_COOKIE)?.value;
    const session = verifySessionToken(token);

    if (!session) {
      return NextResponse.json(
        { error: "Unauthorized: Sign in to download salary slips." },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const nowIst = getNowIST();

    let spNumber = (searchParams.get("spNumber") || "").trim().toUpperCase();
    if (session.role === "EMPLOYEE") {
      spNumber = session.identifier;
      const [[empRow], [accRow]] = await Promise.all([
        db
          .select({ isMasterActive: employees.isMasterActive })
          .from(employees)
          .where(eq(employees.spNumber, spNumber)),
        db
          .select({ accountStatus: userAccounts.accountStatus })
          .from(userAccounts)
          .where(eq(userAccounts.spNumber, spNumber)),
      ]);
      const access = evaluateEmployeeAccountAccess({
        isMasterActive: empRow?.isMasterActive,
        accountStatus: accRow?.accountStatus,
      });
      if (!access.allowed) {
        return NextResponse.json(
          { error: access.error },
          { status: access.status }
        );
      }
    } else if (!spNumber) {
      const { linkedSpNumber } = await resolveAdminEmployee(session.identifier);
      if (!linkedSpNumber) {
        return NextResponse.json(
          {
            error:
              "No employee record is linked to your administrator account.",
          },
          { status: 404 }
        );
      }
      spNumber = linkedSpNumber;
    }

    const mode = (searchParams.get("mode") || "current").toLowerCase();
    const year =
      mode === "current"
        ? nowIst.year
        : parseInt(searchParams.get("year") || String(nowIst.year), 10);
    const month =
      mode === "current"
        ? nowIst.month
        : parseInt(searchParams.get("month") || String(nowIst.month), 10);

    if (
      !Number.isInteger(year) ||
      year < 2020 ||
      year > 2100 ||
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12
    ) {
      return NextResponse.json(
        { error: "Please select a valid month (1-12) and year." },
        { status: 400 }
      );
    }

    const resolved = await resolveEmployeeSalaryForMonth({
      spNumber,
      year,
      month,
    });

    if (!resolved.found || !resolved.slip) {
      return NextResponse.json(
        {
          error:
            resolved.message ||
            "Salary data has not been uploaded by Admin for the selected month.",
        },
        { status: 404 }
      );
    }

    const fileName = buildSalarySlipFileName(resolved.slip);
    const pdfBytes = generateSalarySlipPdfBuffer(resolved.slip);
    const inline = searchParams.get("inline") === "1";

    return new NextResponse(Buffer.from(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${fileName}"`,
        "Content-Length": String(pdfBytes.byteLength),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("[Salary PDF GET] Error:", error);
    return NextResponse.json(
      { error: "Failed to generate salary slip PDF." },
      { status: 500 }
    );
  }
}
