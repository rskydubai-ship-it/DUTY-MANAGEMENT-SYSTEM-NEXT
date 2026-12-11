/**
 * Shared client + server domain logic for the Admin-Managed Login Screen
 * Advertisement System.
 *
 * Strictly separates:
 *   1. Popup Display Duration (seconds per slide, independent per ad, default 2s)
 *   2. Campaign Duration (Asia/Kolkata calendar days with server-enforced midnight expiry)
 */

import { validateSafetyPassImageBytes } from "./safety-pass-validation";

export const AD_MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB for images
export const AD_DEFAULT_MAX_VIDEO_MB = 25; // Configurable via NEXT_PUBLIC_AD_MAX_VIDEO_MB / AD_MAX_VIDEO_MB (1..50 MB)
export const AD_MAX_DIMENSION = 10_000;
export const AD_DEFAULT_DISPLAY_DURATION_SECONDS = 2;
export const AD_MIN_DISPLAY_DURATION_SECONDS = 1;
export const AD_MAX_DISPLAY_DURATION_SECONDS = 60;
export const AD_DISPLAY_DURATION_PRESETS = [2, 5, 10, 15] as const;

export const AD_DEFAULT_CAMPAIGN_DURATION_DAYS = 7;
export const AD_MIN_CAMPAIGN_DURATION_DAYS = 1;
export const AD_MAX_CAMPAIGN_DURATION_DAYS = 365;

export function getAdMaxVideoBytes(): number {
  const raw =
    (typeof process !== "undefined" &&
      (process.env?.AD_MAX_VIDEO_MB ||
        process.env?.NEXT_PUBLIC_AD_MAX_VIDEO_MB)) ||
    "";
  const parsed = Number(raw);
  const mb =
    Number.isFinite(parsed) && parsed >= 1 && parsed <= 50
      ? Math.floor(parsed)
      : AD_DEFAULT_MAX_VIDEO_MB;
  return mb * 1024 * 1024;
}

export type AdvertisementMediaType = "IMAGE" | "VIDEO";
export type AdvertisementImageMimeType = "image/jpeg" | "image/png" | "image/webp";
export type AdvertisementVideoMimeType = "video/mp4" | "video/webm";
export type AdvertisementMimeType =
  | AdvertisementImageMimeType
  | AdvertisementVideoMimeType;
export type AdvertisementExtension = "jpg" | "png" | "webp" | "mp4" | "webm";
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
  mediaType?: AdvertisementMediaType;
  mimeType?: AdvertisementMimeType;
  ext?: AdvertisementExtension;
  width?: number;
  height?: number;
  sizeBytes: number;
  error?: string;
}

export function inferAdvertisementMediaType(
  mimeType?: string | null,
  storedMediaType?: string | null
): AdvertisementMediaType {
  if (String(storedMediaType || "").toUpperCase() === "VIDEO") return "VIDEO";
  if (String(mimeType || "").toLowerCase().startsWith("video/")) return "VIDEO";
  return "IMAGE";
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
  mediaType: AdvertisementMediaType;
  mimeType: string;
  imageUrl: string;
  mediaUrl: string;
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
    mediaType: "IMAGE",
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
      mediaType: "IMAGE",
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

/**
 * Validates raw MP4 or WebM video header bytes by actual binary container signature
 * (ISO BMFF `ftyp` box for MP4; EBML `1A 45 DF A3` + `webm` DocType for WebM)
 * and total file size against the configurable video limit (default 25 MB).
 */
export function validateAdvertisementVideoBytes(
  headerBytes: Uint8Array,
  totalSizeBytes: number = headerBytes.length
): AdvertisementImageValidationResult {
  const maxVideoBytes = getAdMaxVideoBytes();
  const maxVideoMb = Math.round(maxVideoBytes / (1024 * 1024));

  if (!headerBytes || headerBytes.length < 16 || totalSizeBytes <= 0) {
    return {
      valid: false,
      sizeBytes: totalSizeBytes,
      error: "Video file is empty or truncated.",
    };
  }

  if (totalSizeBytes > maxVideoBytes) {
    return {
      valid: false,
      sizeBytes: totalSizeBytes,
      error: `Video exceeds the ${maxVideoMb} MB limit (${(
        totalSizeBytes /
        (1024 * 1024)
      ).toFixed(2)} MB).`,
    };
  }

  // 1. MP4 (ISO Base Media File Format): bytes 4..7 === 'ftyp' (0x66 0x74 0x79 0x70)
  if (
    headerBytes[4] === 0x66 &&
    headerBytes[5] === 0x74 &&
    headerBytes[6] === 0x79 &&
    headerBytes[7] === 0x70
  ) {
    const boxSize =
      ((headerBytes[0] << 24) >>> 0) +
      ((headerBytes[1] << 16) >>> 0) +
      ((headerBytes[2] << 8) >>> 0) +
      (headerBytes[3] >>> 0);
    const majorBrand = String.fromCharCode(
      headerBytes[8],
      headerBytes[9],
      headerBytes[10],
      headerBytes[11]
    );
    const allowedMp4Brands = new Set([
      "isom",
      "iso2",
      "iso3",
      "iso4",
      "iso5",
      "iso6",
      "mp41",
      "mp42",
      "avc1",
      "M4V ",
      "M4VH",
      "M4VP",
      "MSNV",
      "dash",
      "qt  ",
      "3gp4",
      "3gp5",
    ]);
    if (boxSize >= 16 && allowedMp4Brands.has(majorBrand)) {
      return {
        valid: true,
        mediaType: "VIDEO",
        mimeType: "video/mp4",
        ext: "mp4",
        sizeBytes: totalSizeBytes,
      };
    }
    return {
      valid: false,
      sizeBytes: totalSizeBytes,
      error: `Unsupported ISO media container brand (${majorBrand.trim() || "unknown"}). Please upload a standard MP4 video.`,
    };
  }

  // 2. WebM (Matroska/EBML): magic bytes 1A 45 DF A3 + "webm" DocType in header
  if (
    headerBytes[0] === 0x1a &&
    headerBytes[1] === 0x45 &&
    headerBytes[2] === 0xdf &&
    headerBytes[3] === 0xa3
  ) {
    const scanLimit = Math.min(headerBytes.length, 4096);
    let hasWebmBrand = false;
    for (let i = 4; i <= scanLimit - 4; i++) {
      if (
        headerBytes[i] === 0x77 && // w
        headerBytes[i + 1] === 0x65 && // e
        headerBytes[i + 2] === 0x62 && // b
        headerBytes[i + 3] === 0x6d // m
      ) {
        hasWebmBrand = true;
        break;
      }
    }
    if (hasWebmBrand) {
      return {
        valid: true,
        mediaType: "VIDEO",
        mimeType: "video/webm",
        ext: "webm",
        sizeBytes: totalSizeBytes,
      };
    }
    return {
      valid: false,
      sizeBytes: totalSizeBytes,
      error:
        "EBML container is not a valid WebM video (missing webm DocType). Only MP4 and WebM videos are allowed.",
    };
  }

  return {
    valid: false,
    sizeBytes: totalSizeBytes,
    error:
      "Invalid video file signature. Only genuine MP4 and WebM video files are allowed.",
  };
}

/**
 * Automatic media validator for both Images (JPG, JPEG, PNG, WebP) and Videos (MP4, WebM).
 * Inspects actual binary magic bytes rather than trusting filename extensions or claimed MIME types.
 */
export function validateAdvertisementMediaBytes(
  bytes: Uint8Array,
  totalSizeBytes: number = bytes.length
): AdvertisementImageValidationResult {
  if (!bytes || bytes.length === 0 || totalSizeBytes <= 0) {
    return {
      valid: false,
      sizeBytes: 0,
      error: "Advertisement media file is empty (0 bytes).",
    };
  }

  // Detect video signatures first (MP4 `ftyp` or WebM `1A 45 DF A3`)
  const looksMp4 =
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70;
  const looksEbml =
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3;

  if (looksMp4 || looksEbml) {
    return validateAdvertisementVideoBytes(bytes, totalSizeBytes);
  }

  // Otherwise validate as a complete raster image (JPG/JPEG, PNG, WebP)
  const imgResult = validateAdvertisementImageBytes(bytes);
  if (imgResult.valid) {
    return {
      ...imgResult,
      mediaType: "IMAGE",
    };
  }

  return {
    valid: false,
    sizeBytes: totalSizeBytes,
    error:
      "Unsupported or invalid media file. Upload a valid Image (JPG, JPEG, PNG, WebP up to 5 MB) or Video (MP4, WebM).",
  };
}
