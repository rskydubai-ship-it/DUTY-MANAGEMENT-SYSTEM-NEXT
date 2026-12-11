import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { auditLogs, employees, userAccounts } from "@/db/schema";
import { evaluateEmployeeAccountAccess } from "@/lib/account-guards";
import { resolveAdminEmployee } from "@/lib/admin-employee";
import { getNowIST, SESSION_COOKIE, verifySessionToken } from "@/lib/duty-utils";
import {
  buildSafeSafetyPassDbError,
  selectSafetyPassBySp,
} from "@/lib/safety-pass-db";
import {
  downloadSafetyPassFromPrivateStorage,
  resolveSafetyPassForClient,
  SAFETY_PASS_BUCKET,
} from "@/lib/supabase";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

/**
 * Authenticated Safety Pass View & Download endpoint.
 *
 * CRITICAL PRIVACY CONTRACT:
 * - EMPLOYEE sessions can ONLY view/download their own Safety Pass
 *   (`session.identifier`). Any explicit request for another SP Number is
 *   immediately rejected with HTTP 403 Forbidden and logged to `audit_logs`.
 * - ADMIN sessions can view/download their linked employee pass (`?self=1`)
 *   or any employee's Safety Pass (`?spNumber=...`).
 * - View mode returns a short-lived (120s) signed URL from private Supabase Storage.
 * - Download mode (`?download=1`) streams the raw PNG/JPEG securely with
 *   `Content-Disposition: attachment` for desktop & Android Capacitor WebView.
 */
export async function GET(req: NextRequest) {
  try {
    const token = req.cookies.get(SESSION_COOKIE)?.value;
    const session = verifySessionToken(token);
    if (!session) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(req.url);
    const requestedSp = (searchParams.get("spNumber") || "")
      .trim()
      .toUpperCase();
    const selfOnly = searchParams.get("self") === "1";
    const isDownload = searchParams.get("download") === "1";

    let targetSp = "";

    if (session.role === "EMPLOYEE") {
      const ownSp = session.identifier.trim().toUpperCase();

      // Explicit IDOR / cross-employee access rejection + security audit log
      if (requestedSp && requestedSp !== ownSp) {
        const nowIst = getNowIST();
        await db
          .insert(auditLogs)
          .values({
            actorRole: "EMPLOYEE",
            actorIdentifier: ownSp,
            actionType: "SAFETY_PASS_UNAUTHORIZED_ACCESS_BLOCKED",
            targetEntity: "safety_passes",
            targetIdentifier: requestedSp,
            timestampIst: nowIst.isoIst,
          })
          .catch(() => {});

        return NextResponse.json(
          { error: "Forbidden: You can only access your own Safety Pass." },
          { status: 403, headers: { "Cache-Control": "private, no-store" } }
        );
      }

      // Enforce active employee & ACTIVE account status
      const [[empRow], [accRow]] = await Promise.all([
        db
          .select({ isMasterActive: employees.isMasterActive })
          .from(employees)
          .where(eq(employees.spNumber, ownSp)),
        db
          .select({ accountStatus: userAccounts.accountStatus })
          .from(userAccounts)
          .where(eq(userAccounts.spNumber, ownSp)),
      ]);

      const access = evaluateEmployeeAccountAccess({
        isMasterActive: empRow?.isMasterActive,
        accountStatus: accRow?.accountStatus,
      });
      if (!access.allowed) {
        return NextResponse.json(
          { error: access.error },
          { status: access.status, headers: { "Cache-Control": "private, no-store" } }
        );
      }

      targetSp = ownSp;
    } else if (session.role === "ADMIN") {
      if (selfOnly || !requestedSp) {
        const { linkedSpNumber } = await resolveAdminEmployee(session.identifier);
        if (!linkedSpNumber) {
          return NextResponse.json(
            { error: "No employee record is linked to your administrator account." },
            { status: 404 }
          );
        }
        targetSp = linkedSpNumber.trim().toUpperCase();
      } else {
        targetSp = requestedSp;
      }
    } else {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const pass = await selectSafetyPassBySp(targetSp);

    if (!pass || !pass.isActive) {
      if (isDownload) {
        return NextResponse.json(
          { error: "No Safety Pass has been uploaded for this employee." },
          { status: 404, headers: { "Cache-Control": "private, no-store" } }
        );
      }
      return NextResponse.json(
        { spNumber: targetSp, safetyPass: null },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    }

    // Authenticated binary download stream (works cleanly in desktop & Android WebView)
    if (isDownload) {
      let fileBytes: Buffer | null = null;
      let contentType = pass.mimeType || "image/png";

      if (pass.storagePath && pass.storagePath.trim().length > 0) {
        const downloaded = await downloadSafetyPassFromPrivateStorage(
          pass.storagePath,
          pass.storageBucket || SAFETY_PASS_BUCKET
        );
        if (downloaded) {
          fileBytes = downloaded.bytes;
          contentType = pass.mimeType || downloaded.contentType || "image/png";
        }
      }

      // Legacy fallback for inline data URLs
      if (!fileBytes && pass.passImageData) {
        const match = pass.passImageData.match(
          /^data:(image\/(?:png|jpe?g|webp|svg\+xml));base64,(.+)$/i
        );
        if (match) {
          contentType = match[1].toLowerCase();
          fileBytes = Buffer.from(match[2], "base64");
        }
      }

      if (!fileBytes || fileBytes.length === 0) {
        return NextResponse.json(
          { error: "Safety Pass image is currently unavailable for download." },
          { status: 404, headers: { "Cache-Control": "private, no-store" } }
        );
      }

      const ext = contentType.includes("jpeg") || contentType.includes("jpg")
        ? "jpg"
        : contentType.includes("svg")
          ? "svg"
          : "png";
      const safeFileName = `${targetSp.replace(/[^A-Z0-9_-]/g, "")}_Safety_Pass.${ext}`;

      return new NextResponse(new Uint8Array(fileBytes), {
        status: 200,
        headers: {
          "Content-Type": contentType,
          "Content-Disposition": `attachment; filename="${safeFileName}"`,
          "Content-Length": String(fileBytes.length),
          "Cache-Control": "private, no-store, max-age=0",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    // View mode: return metadata + fresh short-lived (120s) signed URL
    const resolved = await resolveSafetyPassForClient(pass);

    return NextResponse.json(
      {
        spNumber: targetSp,
        safetyPass: resolved,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    console.error("[Safety Pass GET] Error:", error);
    const safeErr = buildSafeSafetyPassDbError(
      error,
      "Failed to retrieve Safety Pass."
    );
    return NextResponse.json(
      { error: safeErr.message, errorCode: safeErr.code },
      { status: safeErr.status, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}
