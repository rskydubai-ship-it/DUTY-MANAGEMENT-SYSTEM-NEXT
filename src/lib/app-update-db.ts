/**
 * Server-only helpers for resolving Android APK `version.json` and Admin update policy.
 *
 * Pre-0009 safe: if `drizzle/0009_app_update_settings.sql` has not yet been applied
 * to an environment's database, reads fall back cleanly to the published GitHub Release
 * `version.json` without ever throwing PostgreSQL `42P01`.
 */

import { eq } from "drizzle-orm";
import { db, getPool } from "@/db";
import { appUpdateSettings } from "@/db/schema";
import {
  APP_BASELINE_VERSION_CODE,
  APP_PACKAGE_ID,
  GITHUB_VERSION_JSON_URL,
  normalizeAppUpdateMode,
  normalizeSha256Hex,
  PINNED_RELEASE_CERT_SHA256,
  validateAppVersionConfig,
  type AppUpdateMode,
  type AppVersionConfig,
} from "@/lib/app-update";

const SCHEMA_CACHE_TTL_MS = 30_000;
let cachedTableReady: { value: boolean; checkedAt: number } | null = null;

export interface AdminAppUpdatePolicyRow {
  updateAvailable: boolean;
  updateMode: AppUpdateMode;
  minimumSupportedVersionCode: number;
  latestVersionOverride: string | null;
  versionCodeOverride: number | null;
  downloadUrlOverride: string | null;
  sha256Override: string | null;
  releaseNotesOverride: string | null;
  publishedAtOverride: string | null;
  updatedBy: string;
  updatedAt: string;
}

export async function hasAppUpdateSettingsTable(
  forceRefresh = false
): Promise<boolean> {
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedTableReady &&
    (cachedTableReady.value || now - cachedTableReady.checkedAt < SCHEMA_CACHE_TTL_MS)
  ) {
    return cachedTableReady.value;
  }

  try {
    const res = await getPool().query<{ exists_regclass: string | null }>(
      `SELECT to_regclass('public.app_update_settings')::text AS exists_regclass`
    );
    const ready = Boolean(res.rows[0]?.exists_regclass);
    cachedTableReady = { value: ready, checkedAt: now };
    return ready;
  } catch (err) {
    console.error("[App Update DB] Schema check error:", err);
    return false;
  }
}

export async function getAdminAppUpdatePolicy(
  forceSchemaRefresh = false
): Promise<{
  migration0009Applied: boolean;
  policy: AdminAppUpdatePolicyRow | null;
}> {
  const ready = await hasAppUpdateSettingsTable(forceSchemaRefresh);
  if (!ready) {
    return { migration0009Applied: false, policy: null };
  }

  try {
    const [row] = await db
      .select()
      .from(appUpdateSettings)
      .where(eq(appUpdateSettings.id, 1))
      .limit(1);

    if (!row) {
      return {
        migration0009Applied: true,
        policy: {
          updateAvailable: true,
          updateMode: "OPTIONAL",
          minimumSupportedVersionCode: APP_BASELINE_VERSION_CODE,
          latestVersionOverride: null,
          versionCodeOverride: null,
          downloadUrlOverride: null,
          sha256Override: null,
          releaseNotesOverride: null,
          publishedAtOverride: null,
          updatedBy: "SYSTEM",
          updatedAt: new Date().toISOString(),
        },
      };
    }

    return {
      migration0009Applied: true,
      policy: {
        updateAvailable: row.updateAvailable,
        updateMode: normalizeAppUpdateMode(row.updateMode),
        minimumSupportedVersionCode: row.minimumSupportedVersionCode,
        latestVersionOverride: row.latestVersionOverride ?? null,
        versionCodeOverride: row.versionCodeOverride ?? null,
        downloadUrlOverride: row.downloadUrlOverride ?? null,
        sha256Override: row.sha256Override ?? null,
        releaseNotesOverride: row.releaseNotesOverride ?? null,
        publishedAtOverride: row.publishedAtOverride ?? null,
        updatedBy: row.updatedBy,
        updatedAt:
          row.updatedAt instanceof Date
            ? row.updatedAt.toISOString()
            : String(row.updatedAt),
      },
    };
  } catch (err) {
    console.error("[App Update DB] Policy read error:", err);
    return { migration0009Applied: true, policy: null };
  }
}

export async function fetchPublishedGithubVersionJson(): Promise<AppVersionConfig | null> {
  try {
    const res = await fetch(GITHUB_VERSION_JSON_URL, {
      cache: "no-store",
      redirect: "follow",
      signal: AbortSignal.timeout(6000),
      headers: {
        Accept: "application/json",
        "User-Agent": "DutyManagementSystem-AppUpdater",
      },
    });
    if (!res.ok) return null;
    const raw = await res.json();
    const checked = validateAppVersionConfig({
      ...(raw && typeof raw === "object" ? raw : {}),
      source: "GITHUB_RELEASE",
    });
    return checked.valid ? checked.config : null;
  } catch {
    return null;
  }
}

/**
 * Resolves the effective published Android update configuration by combining:
 *   1. The verified GitHub Releases `version.json` asset (published LAST after APK validation), and
 *   2. Any Admin-configured policy overrides in `public.app_update_settings` (when migration 0009 is applied).
 */
export async function resolveEffectiveAppVersionConfig(): Promise<{
  migration0009Applied: boolean;
  publishedGithubVersion: AppVersionConfig | null;
  adminPolicy: AdminAppUpdatePolicyRow | null;
  effectiveConfig: AppVersionConfig;
}> {
  const [publishedGithubVersion, { migration0009Applied, policy }] =
    await Promise.all([
      fetchPublishedGithubVersionJson(),
      getAdminAppUpdatePolicy(),
    ]);

  const fallbackUnavailable: AppVersionConfig = {
    packageId: APP_PACKAGE_ID,
    latestVersion: `1.0.${APP_BASELINE_VERSION_CODE}`,
    versionCode: APP_BASELINE_VERSION_CODE,
    minimumSupportedVersionCode: APP_BASELINE_VERSION_CODE,
    updateAvailable: false,
    updateMode: "OPTIONAL",
    downloadUrl: "",
    sha256: "",
    signingCertSha256: PINNED_RELEASE_CERT_SHA256,
    releaseNotes: "No published Android release update available yet.",
    publishedAt: new Date(0).toISOString(),
    sizeBytes: null,
    source: "UNAVAILABLE",
  };

  const hasAdminArtifacts = Boolean(
    policy?.latestVersionOverride &&
      policy?.versionCodeOverride &&
      policy?.downloadUrlOverride &&
      policy?.sha256Override
  );

  if (!publishedGithubVersion && !hasAdminArtifacts) {
    return {
      migration0009Applied,
      publishedGithubVersion: null,
      adminPolicy: policy,
      effectiveConfig: fallbackUnavailable,
    };
  }

  const latestVersion =
    policy?.latestVersionOverride || publishedGithubVersion?.latestVersion || "";
  const versionCode =
    policy?.versionCodeOverride || publishedGithubVersion?.versionCode || 0;
  const downloadUrl =
    policy?.downloadUrlOverride || publishedGithubVersion?.downloadUrl || "";
  const sha256 = normalizeSha256Hex(
    policy?.sha256Override || publishedGithubVersion?.sha256 || ""
  );
  const releaseNotes =
    policy?.releaseNotesOverride ||
    publishedGithubVersion?.releaseNotes ||
    "Android improvements and native functionality updates.";
  const publishedAt =
    policy?.publishedAtOverride ||
    publishedGithubVersion?.publishedAt ||
    new Date().toISOString();

  const updateMode: AppUpdateMode = policy
    ? policy.updateMode
    : publishedGithubVersion?.updateMode || "OPTIONAL";

  const minimumSupportedVersionCode = policy
    ? policy.minimumSupportedVersionCode
    : publishedGithubVersion?.minimumSupportedVersionCode || APP_BASELINE_VERSION_CODE;

  // Admin can pause update publication cleanly via updateAvailable = false
  const updateAvailable = policy
    ? Boolean(
        policy.updateAvailable &&
          (publishedGithubVersion?.updateAvailable !== false || hasAdminArtifacts)
      )
    : Boolean(publishedGithubVersion?.updateAvailable);

  const mergedCandidate = {
    packageId: APP_PACKAGE_ID,
    latestVersion,
    versionCode,
    minimumSupportedVersionCode,
    updateAvailable,
    updateMode,
    downloadUrl,
    sha256,
    signingCertSha256: PINNED_RELEASE_CERT_SHA256,
    releaseNotes,
    publishedAt,
    sizeBytes: publishedGithubVersion?.sizeBytes ?? null,
    source: policy && hasAdminArtifacts ? "ADMIN_OVERRIDE" : "GITHUB_RELEASE",
  };

  const checked = validateAppVersionConfig(mergedCandidate);
  return {
    migration0009Applied,
    publishedGithubVersion,
    adminPolicy: policy,
    effectiveConfig: checked.valid ? checked.config : fallbackUnavailable,
  };
}
