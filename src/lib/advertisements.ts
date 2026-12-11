/**
 * Shared client + server domain logic for the Admin-Managed Login Screen
 * Advertisement System.
 *
 * Strictly separates:
 *   1. Popup Display Duration (seconds per slide, independent per ad, default 2s)
 *   2. Campaign Duration (Asia/Kolkata calendar days with server-enforced midnight expiry)
 */

import { validateSafetyPassImageBytes } from "./safety-pass-validation";

export const AD_MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const AD_MAX_DIMENSION = 10_000;
export const AD_DEFAULT_DISPLAY_DURATION_SECONDS = 2;
export const AD_MIN_DISPLAY_DURATION_SECONDS = 1;
export const AD_MAX_DISPLAY_DURATION_SECONDS = 60;
export const AD_DISPLAY_DURATION_PRESETS = [2, 5, 10, 15] as const;

export const AD_DEFAULT_CAMPAIGN_DURATION_DAYS = 7;
export const AD_MIN_CAMPAIGN_DURATION_DAYS = 1;
export const AD_MAX_CAMPAIGN_DURATION_DAYS = 365;

export type AdvertisementMimeType = "image/jpeg" | "image/png" | "image/webp";
export type AdvertisementExtension = "jpg" | "png" | "webp";
export type AdvertisementCampaignStatus =
  | "ACTIVE"
  | "SCHEDULED"
  | "EXPIRED"
  | "INACTIVE";
export type AdvertisementPlaybackMode = "LOOP" | "NO_LOOP";

export const AD_DEFAULT_PLAYBACK_MODE: AdvertisementPlaybackMode = "NO_LOOP";

export function normalizeAdvertisementPlaybackMode(
  raw: unknown
): AdvertisementPlaybackMode {
  const normalized = String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  return normalized === "LOOP" ? "LOOP" : "NO_LOOP";
}

export function isValidAdvertisementPlaybackMode(
  raw: unknown
): raw is AdvertisementPlaybackMode {
  const normalized = String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  return normalized === "LOOP" || normalized === "NO_LOOP";
}

export interface AdvertisementImageValidationResult {
  valid: boolean;
  mimeType?: AdvertisementMimeType;
  ext?: AdvertisementExtension;
  width?: number;
  height?: number;
  sizeBytes: number;
  error?: string;
}

export interface CampaignScheduleMetrics {
  campaignStartDate: string; // YYYY-MM-DD (Asia/Kolkata)
  campaignDurationDays: number;
  lastActiveDate: string; // YYYY-MM-DD (inclusive final active date)
  expiryDate: string; // YYYY-MM-DD (exclusive 12:00 AM IST expiry boundary)
  expiryAtIso: string; // ISO string for `${expiryDate}T00:00:00+05:30`
  status: AdvertisementCampaignStatus;
  remainingDays: number;
  daysUntilStart: number;
  isLiveNow: boolean;
}

export interface PublicAdvertisementItem {
  id: number;
  title: string;
  description: string;
  imageUrl: string;
  imageWidth: number | null;
  imageHeight: number | null;
  destinationUrl: string | null;
  displayDurationSeconds: number;
  displayOrder: number;
  campaignStartDate: string;
  campaignDurationDays: number;
  expiryDate: string;
  remainingDays: number;
}

export interface AdminAdvertisementItem extends PublicAdvertisementItem {
  mimeType: string;
  fileSizeBytes: number;
  originalFilename: string | null;
  lastActiveDate: string;
  expiryAtIso: string;
  status: AdvertisementCampaignStatus;
  daysUntilStart: number;
  isActive: boolean;
  isLiveNow: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

const YYYY_MM_DD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidIstDateString(dateStr: string): boolean {
  const m = YYYY_MM_DD_RE.exec(String(dateStr || "").trim());
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 2020 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) {
    return false;
  }
  const probe = new Date(Date.UTC(y, mo - 1, d));
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === mo - 1 &&
    probe.getUTCDate() === d
  );
}

/**
 * Adds `days` calendar days to an Asia/Kolkata `YYYY-MM-DD` date string using
 * pure UTC date arithmetic (zero host-timezone drift).
 */
export function addIstCalendarDays(dateStr: string, days: number): string {
  const m = YYYY_MM_DD_RE.exec(dateStr.trim());
  if (!m) return dateStr;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  dt.setUTCDate(dt.getUTCDate() + Math.trunc(days));
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

/**
 * Signed difference in calendar days: `endDateStr - startDateStr`.
 */
export function diffIstCalendarDays(
  startDateStr: string,
  endDateStr: string
): number {
  const a = YYYY_MM_DD_RE.exec(startDateStr.trim());
  const b = YYYY_MM_DD_RE.exec(endDateStr.trim());
  if (!a || !b) return 0;
  const msA = Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  const msB = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
  return Math.round((msB - msA) / 86_400_000);
}

/**
 * Returns the exact UTC instant corresponding to 12:00 AM (00:00:00) Asia/Kolkata
 * on the given `YYYY-MM-DD` calendar date.
 */
export function buildIstMidnightDate(dateStr: string): Date {
  return new Date(`${dateStr.trim()}T00:00:00+05:30`);
}

/**
 * Returns today's `YYYY-MM-DD` calendar date in Asia/Kolkata (UTC+05:30)
 * safe on both server and browser without relying on host ICU timezone data.
 */
export function getTodayIstDateString(now: Date = new Date()): string {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const y = ist.getUTCFullYear();
  const mo = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const d = String(ist.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

const MONTH_SHORT_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function formatIstDateHuman(dateStr: string): string {
  const m = YYYY_MM_DD_RE.exec(String(dateStr || "").trim());
  if (!m) return dateStr;
  const day = Number(m[3]);
  const monthIdx = Number(m[2]) - 1;
  const year = m[1];
  const monthName = MONTH_SHORT_NAMES[monthIdx] || m[2];
  return `${day} ${monthName} ${year}`;
}

/**
 * Authoritative campaign schedule calculation in Asia/Kolkata.
 *
 * Example:
 *   campaignStartDate = "2026-12-11", campaignDurationDays = 4
 *   -> Active Dates: 2026-12-11, 2026-12-12, 2026-12-13, 2026-12-14
 *   -> lastActiveDate = "2026-12-14"
 *   -> expiryDate     = "2026-12-15" (15 Dec 2026 at 12:00 AM IST)
 */
export function computeCampaignSchedule(params: {
  campaignStartDate: string;
  campaignDurationDays: number;
  isActive: boolean;
  todayIst?: string;
}): CampaignScheduleMetrics {
  const todayIst = params.todayIst || getTodayIstDateString();
  const safeDuration = Math.max(
    AD_MIN_CAMPAIGN_DURATION_DAYS,
    Math.min(
      AD_MAX_CAMPAIGN_DURATION_DAYS,
      Math.trunc(Number(params.campaignDurationDays) || AD_DEFAULT_CAMPAIGN_DURATION_DAYS)
    )
  );
  const start = isValidIstDateString(params.campaignStartDate)
    ? params.campaignStartDate.trim()
    : todayIst;

  const lastActiveDate = addIstCalendarDays(start, safeDuration - 1);
  const expiryDate = addIstCalendarDays(start, safeDuration);
  const expiryAtIso = buildIstMidnightDate(expiryDate).toISOString();

  // Expired takes strict precedence once Asia/Kolkata reaches 12:00 AM on expiryDate
  if (todayIst >= expiryDate) {
    return {
      campaignStartDate: start,
      campaignDurationDays: safeDuration,
      lastActiveDate,
      expiryDate,
      expiryAtIso,
      status: "EXPIRED",
      remainingDays: 0,
      daysUntilStart: 0,
      isLiveNow: false,
    };
  }

  if (!params.isActive) {
    const remainingFromWindow =
      todayIst < start
        ? safeDuration
        : Math.max(0, diffIstCalendarDays(todayIst, expiryDate));
    return {
      campaignStartDate: start,
      campaignDurationDays: safeDuration,
      lastActiveDate,
      expiryDate,
      expiryAtIso,
      status: "INACTIVE",
      remainingDays: remainingFromWindow,
      daysUntilStart: todayIst < start ? diffIstCalendarDays(todayIst, start) : 0,
      isLiveNow: false,
    };
  }

  if (todayIst < start) {
    return {
      campaignStartDate: start,
      campaignDurationDays: safeDuration,
      lastActiveDate,
      expiryDate,
      expiryAtIso,
      status: "SCHEDULED",
      remainingDays: safeDuration,
      daysUntilStart: diffIstCalendarDays(todayIst, start),
      isLiveNow: false,
    };
  }

  return {
    campaignStartDate: start,
    campaignDurationDays: safeDuration,
    lastActiveDate,
    expiryDate,
    expiryAtIso,
    status: "ACTIVE",
    remainingDays: Math.max(1, diffIstCalendarDays(todayIst, expiryDate)),
    daysUntilStart: 0,
    isLiveNow: true,
  };
}

export function validateDestinationUrl(raw: unknown): {
  ok: boolean;
  value: string | null;
  error?: string;
} {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }
  if (trimmed.length > 500) {
    return {
      ok: false,
      value: null,
      error: "Destination URL must be 500 characters or fewer.",
    };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return {
        ok: false,
        value: null,
        error: "Destination URL must start with https:// or http://.",
      };
    }
    return { ok: true, value: parsed.toString() };
  } catch {
    return {
      ok: false,
      value: null,
      error: "Please enter a valid destination URL (e.g. https://example.com).",
    };
  }
}

export function validateDisplayDurationSeconds(raw: unknown): {
  ok: boolean;
  value: number;
  error?: string;
} {
  const num = Number(raw);
  if (
    !Number.isFinite(num) ||
    !Number.isInteger(num) ||
    num < AD_MIN_DISPLAY_DURATION_SECONDS ||
    num > AD_MAX_DISPLAY_DURATION_SECONDS
  ) {
    return {
      ok: false,
      value: AD_DEFAULT_DISPLAY_DURATION_SECONDS,
      error: `Popup display duration must be a whole number between ${AD_MIN_DISPLAY_DURATION_SECONDS} and ${AD_MAX_DISPLAY_DURATION_SECONDS} seconds.`,
    };
  }
  return { ok: true, value: num };
}

export function validateCampaignDurationDays(raw: unknown): {
  ok: boolean;
  value: number;
  error?: string;
} {
  const num = Number(raw);
  if (
    !Number.isFinite(num) ||
    !Number.isInteger(num) ||
    num < AD_MIN_CAMPAIGN_DURATION_DAYS ||
    num > AD_MAX_CAMPAIGN_DURATION_DAYS
  ) {
    return {
      ok: false,
      value: AD_DEFAULT_CAMPAIGN_DURATION_DAYS,
      error: `Campaign duration must be a whole number between ${AD_MIN_CAMPAIGN_DURATION_DAYS} and ${AD_MAX_CAMPAIGN_DURATION_DAYS} days.`,
    };
  }
  return { ok: true, value: num };
}

function validateWebpBytes(bytes: Uint8Array): AdvertisementImageValidationResult {
  if (bytes.length < 30) {
    return {
      valid: false,
      sizeBytes: bytes.length,
      error: "WebP image file is truncated or incomplete.",
    };
  }

  // RIFF (0..3) + fileSize (4..7) + WEBP (8..11) + chunk FourCC (12..15)
  const fourCC = String.fromCharCode(
    bytes[12],
    bytes[13],
    bytes[14],
    bytes[15]
  );
  let width = 0;
  let height = 0;

  if (fourCC === "VP8 " && bytes.length >= 30) {
    // Lossy VP8 bitstream header: start code 9D 01 2A at bytes 23..25
    if (bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
      height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
    }
  } else if (fourCC === "VP8L" && bytes.length >= 25) {
    // Lossless VP8L: signature byte 0x2F at offset 20
    if (bytes[20] === 0x2f) {
      const bits =
        bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24);
      width = (bits & 0x3fff) + 1;
      height = ((bits >> 14) & 0x3fff) + 1;
    }
  } else if (fourCC === "VP8X" && bytes.length >= 30) {
    // Extended WebP: 24-bit (width - 1) at 24..26, 24-bit (height - 1) at 27..29
    width = (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)) + 1;
    height = (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) + 1;
  }

  if (
    width < 1 ||
    height < 1 ||
    width > AD_MAX_DIMENSION ||
    height > AD_MAX_DIMENSION
  ) {
    return {
      valid: false,
      sizeBytes: bytes.length,
      error: "Invalid or unreadable WebP image dimensions.",
    };
  }

  return {
    valid: true,
    mimeType: "image/webp",
    ext: "webp",
    width,
    height,
    sizeBytes: bytes.length,
  };
}

/**
 * Validates raw uploaded advertisement image bytes by binary magic signature
 * (JPG/JPEG, PNG, or WebP), dimensions, and 5 MB max size. Rejects SVG, HTML,
 * scripts, and corrupted files regardless of extension or claimed Content-Type.
 */
export function validateAdvertisementImageBytes(
  bytes: Uint8Array
): AdvertisementImageValidationResult {
  if (!bytes || bytes.length === 0) {
    return {
      valid: false,
      sizeBytes: 0,
      error: "Advertisement image file is empty (0 bytes).",
    };
  }
  if (bytes.length > AD_MAX_IMAGE_BYTES) {
    return {
      valid: false,
      sizeBytes: bytes.length,
      error: `Advertisement image exceeds the 5 MB limit (${(
        bytes.length /
        (1024 * 1024)
      ).toFixed(2)} MB).`,
    };
  }

  // WebP magic signature: RIFF....WEBP
  if (
    bytes.length >= 16 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  ) {
    return validateWebpBytes(bytes);
  }

  // Delegate PNG & JPEG binary verification to existing battle-tested validator
  const rasterCheck = validateSafetyPassImageBytes(bytes);
  if (rasterCheck.valid && rasterCheck.mimeType && rasterCheck.ext) {
    return {
      valid: true,
      mimeType: rasterCheck.mimeType,
      ext: rasterCheck.ext,
      width: rasterCheck.width,
      height: rasterCheck.height,
      sizeBytes: rasterCheck.sizeBytes,
    };
  }

  return {
    valid: false,
    sizeBytes: bytes.length,
    error:
      rasterCheck.error ||
      "Invalid image file. Only JPG, JPEG, PNG, and WebP images up to 5 MB are allowed.",
  };
}
