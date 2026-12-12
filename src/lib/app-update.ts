/**
 * Smart Android APK Update Constants, Validation, and Decision Engine
 * Account 1 — Duty Management System (`com.dutymanagement.system`)
 *
 * PERMANENT RELEASE SIGNING IDENTITY (DO NOT CHANGE WITHOUT EXPLICIT OWNER APPROVAL):
 *   Keystore: duty-management-release.p12 (PKCS12, stored ONLY in GitHub Actions Secrets)
 *   Alias:    duty-management
 *   SHA-256:  C5:76:1E:94:83:2B:42:F4:63:D8:A2:FA:72:95:75:62:F6:23:C4:9E:CE:74:E7:39:E3:8A:F8:D6:8E:21:62:C2
 */

export const APP_PACKAGE_ID = "com.dutymanagement.system";
export const APP_DISPLAY_NAME = "Duty Management System";
export const APP_SIGNING_KEY_ALIAS = "duty-management";
export const APP_BASELINE_VERSION_CODE = 12;

export const PINNED_RELEASE_CERT_SHA256 =
  "C5:76:1E:94:83:2B:42:F4:63:D8:A2:FA:72:95:75:62:F6:23:C4:9E:CE:74:E7:39:E3:8A:F8:D6:8E:21:62:C2";
export const PINNED_RELEASE_CERT_SHA256_HEX =
  "c5761e94832b42f463d8a2fa72957562f623c49ece74e739e38af8d68e2162c2";

export const GITHUB_OWNER = "rskydubai-ship-it";
export const GITHUB_REPO = "DUTY-MANAGEMENT-SYSTEM-NEXT";
export const GITHUB_RELEASE_TAG = "latest-apk";
export const GITHUB_VERSION_JSON_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/${GITHUB_RELEASE_TAG}/version.json`;

export type AppUpdateMode = "OPTIONAL" | "MANDATORY";

export interface AppVersionConfig {
  packageId: string;
  latestVersion: string;
  versionCode: number;
  minimumSupportedVersionCode: number;
  updateAvailable: boolean;
  updateMode: AppUpdateMode;
  downloadUrl: string;
  sha256: string;
  signingCertSha256: string;
  releaseNotes: string;
  publishedAt: string;
  sizeBytes?: number | null;
  source?: "GITHUB_RELEASE" | "ADMIN_OVERRIDE" | "UNAVAILABLE";
}

export interface InstalledAndroidAppInfo {
  packageName: string;
  versionName: string;
  versionCode: number;
  signingCertSha256: string;
}

export type AppUpdateDecisionStatus =
  | "UP_TO_DATE"
  | "OPTIONAL_UPDATE"
  | "MANDATORY_UPDATE"
  | "INVALID_CONFIG";

export interface AppUpdateDecision {
  status: AppUpdateDecisionStatus;
  requiresReinstallMigration: boolean;
  reason: string;
  config: AppVersionConfig | null;
}

const FORBIDDEN_URL_PLACEHOLDERS = [
  "ACTUAL_SECURE_APK_URL",
  "YOUR_APK_URL",
  "PLACEHOLDER",
  "EXAMPLE.COM",
];

export function normalizeSha256Hex(value: unknown): string {
  const cleaned = String(value ?? "")
    .replace(/[^a-fA-F0-9]/g, "")
    .toLowerCase();
  return cleaned.length === 64 ? cleaned : "";
}

export function formatSha256Colons(value: unknown): string {
  const hex = normalizeSha256Hex(value);
  if (!hex) return "";
  return hex
    .toUpperCase()
    .match(/.{2}/g)!
    .join(":");
}

export function normalizeAppUpdateMode(value: unknown): AppUpdateMode {
  return String(value ?? "").trim().toUpperCase() === "MANDATORY"
    ? "MANDATORY"
    : "OPTIONAL";
}

export function isValidAppUpdateMode(value: unknown): value is AppUpdateMode {
  const s = String(value ?? "").trim().toUpperCase();
  return s === "OPTIONAL" || s === "MANDATORY";
}

export function isValidHttpsApkUrl(value: unknown): boolean {
  const raw = String(value ?? "").trim();
  if (!raw) return false;
  const upper = raw.toUpperCase();
  if (FORBIDDEN_URL_PLACEHOLDERS.some((p) => upper.includes(p))) {
    return false;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return false;
    if (!parsed.hostname || parsed.hostname === "localhost") return false;
    return true;
  } catch {
    return false;
  }
}

export function isValidSemverLabel(value: unknown): boolean {
  const raw = String(value ?? "").trim();
  return /^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$/.test(raw);
}

/**
 * Validates raw `version.json` or API payload strictly so malformed, incomplete,
 * unsigned, or certificate-mismatched configurations NEVER trigger false updates.
 */
export function validateAppVersionConfig(
  raw: unknown
): { valid: true; config: AppVersionConfig } | { valid: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { valid: false, error: "Version configuration must be a JSON object." };
  }

  const obj = raw as Record<string, unknown>;
  const packageId = String(obj.packageId || APP_PACKAGE_ID).trim();
  if (packageId !== APP_PACKAGE_ID) {
    return {
      valid: false,
      error: `Unexpected packageId "${packageId}" (expected ${APP_PACKAGE_ID}).`,
    };
  }

  const latestVersion = String(obj.latestVersion || "").trim();
  if (!isValidSemverLabel(latestVersion)) {
    return { valid: false, error: "Invalid latestVersion format." };
  }

  const versionCode = Number(obj.versionCode);
  if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > 1_000_000) {
    return { valid: false, error: "Invalid integer versionCode." };
  }

  const minSupportedRaw =
    obj.minimumSupportedVersionCode !== undefined &&
    obj.minimumSupportedVersionCode !== null
      ? Number(obj.minimumSupportedVersionCode)
      : APP_BASELINE_VERSION_CODE;
  const minimumSupportedVersionCode =
    Number.isInteger(minSupportedRaw) && minSupportedRaw >= 1
      ? Math.min(minSupportedRaw, versionCode)
      : APP_BASELINE_VERSION_CODE;

  const updateAvailable = Boolean(obj.updateAvailable);
  const updateMode = normalizeAppUpdateMode(obj.updateMode);

  const downloadUrl = String(obj.downloadUrl || "").trim();
  const sha256 = normalizeSha256Hex(obj.sha256);

  if (updateAvailable) {
    if (!isValidHttpsApkUrl(downloadUrl)) {
      return {
        valid: false,
        error: "Published update requires a valid HTTPS APK downloadUrl.",
      };
    }
    if (!sha256) {
      return {
        valid: false,
        error: "Published update requires a valid 64-character SHA-256 checksum.",
      };
    }
  }

  const certHex = normalizeSha256Hex(
    obj.signingCertSha256 || PINNED_RELEASE_CERT_SHA256
  );
  if (certHex !== PINNED_RELEASE_CERT_SHA256_HEX) {
    return {
      valid: false,
      error:
        "Signing certificate fingerprint in version configuration does not match the pinned permanent release certificate.",
    };
  }

  const releaseNotes = String(
    obj.releaseNotes ||
      "Android improvements, stability fixes, and native functionality updates."
  )
    .trim()
    .slice(0, 600);

  const publishedAt = String(obj.publishedAt || "").trim() || new Date().toISOString();
  const sizeBytesRaw = Number(obj.sizeBytes);
  const sizeBytes =
    Number.isFinite(sizeBytesRaw) && sizeBytesRaw > 0 ? Math.trunc(sizeBytesRaw) : null;

  return {
    valid: true,
    config: {
      packageId,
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
      sizeBytes,
      source:
        obj.source === "ADMIN_OVERRIDE" || obj.source === "GITHUB_RELEASE"
          ? obj.source
          : "GITHUB_RELEASE",
    },
  };
}

/**
 * Deterministic in-app update evaluator:
 *   - Scenario A: installed >= latest -> UP_TO_DATE (no popup)
 *   - Scenario B: installed < latest & OPTIONAL (or >= minSupported) -> OPTIONAL_UPDATE
 *   - Scenario C: MANDATORY & installed < minimumSupportedVersionCode -> MANDATORY_UPDATE
 *   - Invalid/unpublished config -> INVALID_CONFIG (safe no-op, never blocks app)
 */
export function evaluateAppUpdateDecision(params: {
  installed: InstalledAndroidAppInfo;
  rawConfig: unknown;
}): AppUpdateDecision {
  const { installed, rawConfig } = params;

  if (
    !installed ||
    installed.packageName !== APP_PACKAGE_ID ||
    !Number.isInteger(installed.versionCode) ||
    installed.versionCode < 1
  ) {
    return {
      status: "INVALID_CONFIG",
      requiresReinstallMigration: false,
      reason: "Invalid installed application metadata.",
      config: null,
    };
  }

  const check = validateAppVersionConfig(rawConfig);
  if (!check.valid) {
    return {
      status: "INVALID_CONFIG",
      requiresReinstallMigration: false,
      reason: check.error,
      config: null,
    };
  }

  const { config } = check;
  if (!config.updateAvailable || !config.downloadUrl || !config.sha256) {
    return {
      status: "UP_TO_DATE",
      requiresReinstallMigration: false,
      reason: "No published update currently available.",
      config,
    };
  }

  if (installed.versionCode >= config.versionCode) {
    return {
      status: "UP_TO_DATE",
      requiresReinstallMigration: false,
      reason: `Installed versionCode ${installed.versionCode} is up to date (latest ${config.versionCode}).`,
      config,
    };
  }

  const installedCertHex = normalizeSha256Hex(installed.signingCertSha256);
  const requiresReinstallMigration =
    Boolean(installedCertHex) && installedCertHex !== PINNED_RELEASE_CERT_SHA256_HEX;

  if (
    installed.versionCode < config.minimumSupportedVersionCode ||
    config.updateMode === "MANDATORY"
  ) {
    return {
      status: "MANDATORY_UPDATE",
      requiresReinstallMigration,
      reason:
        installed.versionCode < config.minimumSupportedVersionCode
          ? `Installed versionCode ${installed.versionCode} is below minimum supported ${config.minimumSupportedVersionCode}.`
          : `Mandatory update required: v${config.latestVersion} (versionCode ${config.versionCode}).`,
      config,
    };
  }

  return {
    status: "OPTIONAL_UPDATE",
    requiresReinstallMigration,
    reason: `Update available: v${config.latestVersion} (versionCode ${config.versionCode}).`,
    config,
  };
}
