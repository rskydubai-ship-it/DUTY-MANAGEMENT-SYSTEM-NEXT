import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { appUpdateSettings, auditLogs } from "@/db/schema";
import {
  APP_PACKAGE_ID,
  APP_SIGNING_KEY_ALIAS,
  isValidAppUpdateMode,
  isValidHttpsApkUrl,
  isValidSemverLabel,
  normalizeAppUpdateMode,
  normalizeSha256Hex,
  PINNED_RELEASE_CERT_SHA256,
} from "@/lib/app-update";
import {
  getAdminAppUpdatePolicy,
  hasAppUpdateSettingsTable,
  resolveEffectiveAppVersionConfig,
} from "@/lib/app-update-db";
import { getNowIST, SESSION_COOKIE, verifySessionToken } from "@/lib/duty-utils";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

function requireAdmin(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = verifySessionToken(token);
  if (!session || session.role !== "ADMIN") return null;
  return session;
}

/**
 * GET /api/admin/app-update
 * Admin-only inspection of published GitHub Release APK version, pinned permanent
 * signing certificate SHA-256, and Admin update policy overrides.
 */
export async function GET(req: NextRequest) {
  const admin = requireAdmin(req);
  if (!admin) {
    return NextResponse.json(
      { error: "Unauthorized: Administrator access required." },
      { status: 401 }
    );
  }

  try {
    const resolved = await resolveEffectiveAppVersionConfig();
    return NextResponse.json(
      {
        ...resolved,
        packageId: APP_PACKAGE_ID,
        keyAlias: APP_SIGNING_KEY_ALIAS,
        pinnedCertSha256: PINNED_RELEASE_CERT_SHA256,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[Admin App Update GET] Error:", err);
    return NextResponse.json(
      { error: "Failed to load Android update configuration." },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/admin/app-update
 * Admin-only update of Android APK update policy (OPTIONAL vs MANDATORY,
 * minimumSupportedVersionCode, publish/pause toggle, release notes, and
 * optional artifact overrides). Audited in `audit_logs`.
 */
export async function PATCH(req: NextRequest) {
  const admin = requireAdmin(req);
  if (!admin) {
    return NextResponse.json(
      { error: "Unauthorized: Administrator access required." },
      { status: 401 }
    );
  }

  const migrationReady = await hasAppUpdateSettingsTable(true);
  if (!migrationReady) {
    return NextResponse.json(
      {
        error:
          "App Update policy table is not initialized yet in this environment. Review and apply additive migration drizzle/0009_app_update_settings.sql first.",
      },
      { status: 503 }
    );
  }

  try {
    const body = await req.json();

    if (!isValidAppUpdateMode(body.updateMode)) {
      return NextResponse.json(
        { error: "Update Mode must be OPTIONAL or MANDATORY." },
        { status: 400 }
      );
    }

    const updateMode = normalizeAppUpdateMode(body.updateMode);
    const updateAvailable = Boolean(body.updateAvailable);
    const minSupported = Number(body.minimumSupportedVersionCode);
    if (!Number.isInteger(minSupported) || minSupported < 1 || minSupported > 1_000_000) {
      return NextResponse.json(
        { error: "Minimum Supported Version Code must be a positive integer." },
        { status: 400 }
      );
    }

    const latestVersionOverride = String(body.latestVersionOverride || "").trim() || null;
    if (latestVersionOverride && !isValidSemverLabel(latestVersionOverride)) {
      return NextResponse.json(
        { error: "Latest Version override must follow semantic versioning (e.g. 1.0.13)." },
        { status: 400 }
      );
    }

    const rawVcOverride = body.versionCodeOverride;
    let versionCodeOverride: number | null = null;
    if (rawVcOverride !== undefined && rawVcOverride !== null && String(rawVcOverride).trim() !== "") {
      const parsed = Number(rawVcOverride);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1_000_000) {
        return NextResponse.json(
          { error: "Version Code override must be a positive integer." },
          { status: 400 }
        );
      }
      versionCodeOverride = parsed;
    }

    const downloadUrlOverride = String(body.downloadUrlOverride || "").trim() || null;
    if (downloadUrlOverride && !isValidHttpsApkUrl(downloadUrlOverride)) {
      return NextResponse.json(
        { error: "Download URL override must be a valid HTTPS URL (no placeholders)." },
        { status: 400 }
      );
    }

    const rawSha = String(body.sha256Override || "").trim();
    const sha256Override = rawSha ? normalizeSha256Hex(rawSha) : null;
    if (rawSha && !sha256Override) {
      return NextResponse.json(
        { error: "APK SHA-256 override must be a valid 64-character hex digest." },
        { status: 400 }
      );
    }

    const releaseNotesOverride =
      String(body.releaseNotesOverride || "").trim().slice(0, 600) || null;
    const publishedAtOverride =
      String(body.publishedAtOverride || "").trim() || null;

    const { policy: beforePolicy } = await getAdminAppUpdatePolicy(true);
    const nowIst = getNowIST();

    await db.transaction(async (tx) => {
      await tx
        .insert(appUpdateSettings)
        .values({
          id: 1,
          updateAvailable,
          updateMode,
          minimumSupportedVersionCode: minSupported,
          latestVersionOverride,
          versionCodeOverride,
          downloadUrlOverride,
          sha256Override,
          releaseNotesOverride,
          publishedAtOverride,
          updatedBy: admin.identifier,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: appUpdateSettings.id,
          set: {
            updateAvailable,
            updateMode,
            minimumSupportedVersionCode: minSupported,
            latestVersionOverride,
            versionCodeOverride,
            downloadUrlOverride,
            sha256Override,
            releaseNotesOverride,
            publishedAtOverride,
            updatedBy: admin.identifier,
            updatedAt: new Date(),
          },
        });

      await tx.insert(auditLogs).values({
        actorRole: "ADMIN",
        actorIdentifier: admin.identifier,
        actionType: "APP_UPDATE_POLICY_UPDATED",
        targetEntity: "app_update_settings",
        targetIdentifier: "1",
        beforeSnapshot: beforePolicy ? JSON.stringify(beforePolicy) : null,
        afterSnapshot: JSON.stringify({
          updateAvailable,
          updateMode,
          minimumSupportedVersionCode: minSupported,
          hasOverrides: Boolean(
            latestVersionOverride ||
              versionCodeOverride ||
              downloadUrlOverride ||
              sha256Override
          ),
        }),
        timestampIst: nowIst.isoIst,
      });
    });

    const resolved = await resolveEffectiveAppVersionConfig();
    return NextResponse.json({
      success: true,
      message: `Android App Update policy saved (${updateMode}, min versionCode ${minSupported}, ${
        updateAvailable ? "Published" : "Paused"
      }).`,
      ...resolved,
    });
  } catch (err) {
    console.error("[Admin App Update PATCH] Error:", err);
    return NextResponse.json(
      { error: "Unable to save Android update configuration." },
      { status: 500 }
    );
  }
}
