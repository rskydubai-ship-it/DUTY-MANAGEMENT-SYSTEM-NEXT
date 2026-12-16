/**
 * Shared client + server validation & expiry-classification helpers for
 * Bulk ZIP, Individual Manual Upload, and Safety Pass Management Dashboard.
 *
 * Pure TypeScript (zero Node-only or browser-only imports) so the exact same
 * filename parsing, calendar-date validation, ZIP security checks, binary
 * image-signature checks, and Asia/Kolkata expiry sorting run identically on
 * both client and server.
 */

export const SAFETY_PASS_MAX_BYTES = 5 * 1024 * 1024; // 5 MB per image
export const SAFETY_PASS_MAX_DIMENSION = 10_000; // Guard against pixel-flood decompression bombs
export const SAFETY_PASS_MAX_ZIP_FILES = 500; // Safe upper bound (supports 20/30/100/250+ employees)
export const SAFETY_PASS_MAX_ZIP_UNCOMPRESSED_BYTES = 150 * 1024 * 1024; // 150 MB total uncompressed guard
export const SAFETY_PASS_SP_REGEX = /^[A-Z0-9][A-Z0-9-]{1,31}$/;

export const SAFETY_PASS_ALLOWED_EXTENSIONS = new Set(["jpg", "jpeg", "png"]);
export type SafetyPassMimeType = "image/jpeg" | "image/png";
export type SafetyPassExtension = "jpg" | "png";
export type SafetyPassFilenameFormat =
  | "FILENAME_STANDARD"
  | "FILENAME_LEGACY";

export interface ImageValidationResult {
  valid: boolean;
  mimeType?: SafetyPassMimeType;
  ext?: SafetyPassExtension;
  width?: number;
  height?: number;
  sizeBytes: number;
  error?: string;
}

export interface ZipEntryFilenameInspection {
  status:
    | "IGNORE"
    | "SECURITY_BLOCKED"
    | "UNSUPPORTED_FORMAT"
    | "MISSING_EXPIRY_DATE"
    | "INVALID_EXPIRY_DATE"
    | "INVALID_SP_FILENAME"
    | "VALID_FILENAME";
  entryPath: string;
  fileName: string;
  extension: string;
  spNumber: string | null;
  expiryDate: string | null; // YYYY-MM-DD
  expiryDateDisplay: string | null; // DD-MM-YYYY
  formatType: SafetyPassFilenameFormat | null;
  reason?: string;
}

export type SafetyPassExpiryStatus =
  | "EXPIRED"
  | "ABOUT_TO_EXPIRE"
  | "VALID"
  | "UNVERIFIED_EXPIRY"
  | "NOT_ISSUED";

export type SafetyPassSeverity = "CRITICAL" | "WARNING" | "OK" | "NONE";

export interface SafetyPassExpiryClassification {
  status: SafetyPassExpiryStatus;
  severity: SafetyPassSeverity;
  remainingDays: number | null;
  expiryDateDisplay: string | null;
  statusLabel: string;
  remainingLabel: string;
  sortPriority: number;
}

export function isValidIsoCalendarDate(iso: string | null | undefined): boolean {
  const s = String(iso || "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const year = parseInt(m[1], 10);
  const month = parseInt(m[2], 10);
  const day = parseInt(m[3], 10);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function formatIsoDateToDDMMYYYY(iso: string | null | undefined): string {
  const s = String(iso || "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return s || "—";
  return `${m[3]}-${m[2]}-${m[1]}`;
}

/**
 * Computes exact signed calendar-day difference (`toIso - fromIso`) using
 * date-only UTC-midnight arithmetic so Asia/Kolkata comparisons never suffer
 * UTC hour offsets or DST drift.
 */
export function diffCalendarDays(fromIso: string, toIso: string): number | null {
  if (!isValidIsoCalendarDate(fromIso) || !isValidIsoCalendarDate(toIso)) {
    return null;
  }
  const [fy, fm, fd] = fromIso.split("-").map(Number);
  const [ty, tm, td] = toIso.split("-").map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / 86_400_000);
}

/**
 * Classifies an employee's Safety Pass expiry status using date-only
 * Asia/Kolkata comparison (`todayDateIst` = `YYYY-MM-DD`).
 *
 * Rules:
 * - Not issued (`!hasRealPass`): NOT_ISSUED
 * - Real pass without verified expiry date: UNVERIFIED_EXPIRY (never invents fake date)
 * - Verified `remainingDays < 0`: EXPIRED (CRITICAL RED)
 * - Verified `0 <= remainingDays <= criticalDays` (default 7): ABOUT_TO_EXPIRE (CRITICAL RED)
 * - Verified `criticalDays < remainingDays <= expiringSoonDays` (default 30): ABOUT_TO_EXPIRE (WARNING)
 * - Verified `remainingDays > expiringSoonDays`: VALID (OK)
 */
export function classifySafetyPassExpiry(params: {
  hasRealPass: boolean;
  expiryDate: string | null | undefined;
  expiryDateVerified: boolean;
  todayDateIst: string;
  expiringSoonDays?: number;
  criticalDays?: number;
}): SafetyPassExpiryClassification {
  const {
    hasRealPass,
    expiryDate,
    expiryDateVerified,
    todayDateIst,
    expiringSoonDays = 30,
    criticalDays = 7,
  } = params;

  if (!hasRealPass) {
    return {
      status: "NOT_ISSUED",
      severity: "NONE",
      remainingDays: null,
      expiryDateDisplay: null,
      statusLabel: "Not Issued",
      remainingLabel: "—",
      sortPriority: 5,
    };
  }

  const cleanExpiry = String(expiryDate || "").trim();
  if (!expiryDateVerified || !isValidIsoCalendarDate(cleanExpiry)) {
    return {
      status: "UNVERIFIED_EXPIRY",
      severity: "WARNING",
      remainingDays: null,
      expiryDateDisplay: null,
      statusLabel: "Requires Validation",
      remainingLabel: "Expiry date unverified",
      sortPriority: 4,
    };
  }

  const remaining = diffCalendarDays(todayDateIst, cleanExpiry);
  const display = formatIsoDateToDDMMYYYY(cleanExpiry);

  if (remaining === null) {
    return {
      status: "UNVERIFIED_EXPIRY",
      severity: "WARNING",
      remainingDays: null,
      expiryDateDisplay: null,
      statusLabel: "Requires Validation",
      remainingLabel: "Expiry date unverified",
      sortPriority: 4,
    };
  }

  if (remaining < 0) {
    const daysAgo = Math.abs(remaining);
    return {
      status: "EXPIRED",
      severity: "CRITICAL",
      remainingDays: remaining,
      expiryDateDisplay: display,
      statusLabel: "Expired",
      remainingLabel: `Expired ${daysAgo} day${daysAgo === 1 ? "" : "s"} ago`,
      sortPriority: 1,
    };
  }

  if (remaining <= expiringSoonDays) {
    const isCritical = remaining <= criticalDays;
    return {
      status: "ABOUT_TO_EXPIRE",
      severity: isCritical ? "CRITICAL" : "WARNING",
      remainingDays: remaining,
      expiryDateDisplay: display,
      statusLabel:
        remaining === 0
          ? "Expires Today"
          : isCritical
            ? "Expiring Critical"
            : "About to Expire",
      remainingLabel:
        remaining === 0
          ? "Expires today"
          : `${remaining} day${remaining === 1 ? "" : "s"} left`,
      sortPriority: 2,
    };
  }

  return {
    status: "VALID",
    severity: "OK",
    remainingDays: remaining,
    expiryDateDisplay: display,
    statusLabel: "Valid",
    remainingLabel: `${remaining} days left`,
    sortPriority: 3,
  };
}

/**
 * Deterministic sorting order for the Admin Safety Pass Management Dashboard:
 * 1. EXPIRED (earliest expiry / most overdue first)
 * 2. ABOUT_TO_EXPIRE (nearest upcoming expiry first — 0d, 1–7d critical, 8–30d)
 * 3. VALID (nearest upcoming expiry first)
 * 4. UNVERIFIED_EXPIRY (legacy passes needing renewal/expiry validation)
 * 5. NOT_ISSUED (sorted by SP Number)
 */
export function compareSafetyPassDashboardRows(
  a: { sortPriority: number; remainingDays: number | null; spNumber: string },
  b: { sortPriority: number; remainingDays: number | null; spNumber: string }
): number {
  if (a.sortPriority !== b.sortPriority) {
    return a.sortPriority - b.sortPriority;
  }
  if (a.remainingDays !== null && b.remainingDays !== null) {
    if (a.remainingDays !== b.remainingDays) {
      return a.remainingDays - b.remainingDays;
    }
  }
  return a.spNumber.localeCompare(b.spNumber);
}

/**
 * Returns true if a ZIP entry path is a directory or harmless OS metadata file
 * (such as macOS `__MACOSX/`, `.DS_Store`, `._*` AppleDouble files, or `Thumbs.db`).
 */
export function isIgnorableOsZipArtifact(rawPath: string): boolean {
  const normalized = String(rawPath || "").replace(/\\/g, "/");
  if (!normalized || normalized.endsWith("/")) return true;

  const segments = normalized.split("/").filter(Boolean);
  if (segments.length === 0) return true;

  if (segments.some((seg) => seg === "__MACOSX")) return true;

  const base = segments[segments.length - 1];
  const lower = base.toLowerCase();
  if (
    lower === ".ds_store" ||
    lower === "thumbs.db" ||
    lower === "desktop.ini" ||
    base.startsWith("._")
  ) {
    return true;
  }

  return false;
}

/**
 * Strictly guards against ZIP path traversal (Zip Slip), null bytes,
 * Windows drive letters, absolute paths, and control characters.
 */
export function isSafeZipEntryPath(rawPath: string): boolean {
  if (!rawPath || typeof rawPath !== "string") return false;
  if (rawPath.includes("\0")) return false;
  if (/[\x00-\x1F\x7F]/.test(rawPath)) return false;
  if (rawPath.startsWith("/") || rawPath.startsWith("\\")) return false;
  if (/^[A-Za-z]:/.test(rawPath)) return false;

  const segments = rawPath.split(/[\\/]/);
  for (const seg of segments) {
    if (seg === "..") return false;
  }
  return true;
}

/**
 * Verifies that a file extension (`.jpg`/`.jpeg`/`.png`) matches the detected
 * binary MIME type (`image/jpeg` or `image/png`) so mismatched/renamed files
 * are caught cleanly.
 */
export function doesExtensionMatchMimeType(
  extension: string,
  mimeType: SafetyPassMimeType | undefined
): boolean {
  const ext = String(extension || "").trim().toLowerCase().replace(/^\./, "");
  if (!mimeType) return false;
  if (mimeType === "image/png") return ext === "png";
  if (mimeType === "image/jpeg") return ext === "jpg" || ext === "jpeg";
  return false;
}

function validateFilenameDateParts(
  ddStr: string,
  mmStr: string,
  yyyyStr: string
): { ok: true; iso: string; display: string } | { ok: false; error: string } {
  const dd = parseInt(ddStr, 10);
  const mm = parseInt(mmStr, 10);
  const yyyy = parseInt(yyyyStr, 10);
  const rawDisp = `${ddStr}-${mmStr}-${yyyyStr}`;
  if (
    !Number.isInteger(dd) ||
    !Number.isInteger(mm) ||
    !Number.isInteger(yyyy) ||
    yyyy < 2000 ||
    yyyy > 2100 ||
    mm < 1 ||
    mm > 12 ||
    dd < 1 ||
    dd > 31
  ) {
    return {
      ok: false,
      error: `Invalid expiry date "${rawDisp}" in filename (expected valid DD_MM_YYYY).`,
    };
  }
  const iso = `${yyyy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
  if (!isValidIsoCalendarDate(iso)) {
    return {
      ok: false,
      error: `Impossible calendar expiry date "${rawDisp}" in filename.`,
    };
  }
  return { ok: true, iso, display: `${String(dd).padStart(2, "0")}-${String(mm).padStart(2, "0")}-${yyyy}` };
}

/**
 * Parses and strictly validates a Safety Pass filename (ZIP entry or single upload).
 *
 * Supported naming formats:
 *  1. Standard Format: `SP_<SP_NUMBER>_VALID_DD_MM_YYYY.(jpg|jpeg|png)`
 *     Example: `SP_TW17878282_VALID_10_12_2027.jpg`
 *  2. Legacy Reference Format: `<SP_NUMBER>_GP_Valid_DD_MM_YYYY.(jpg|jpeg|png)`
 *     Example: `TW0924604180_GP_Valid_02_01_2027.png`
 */
export function inspectSafetyPassFilename(
  rawPath: string
): ZipEntryFilenameInspection {
  const entryPath = String(rawPath || "");

  if (!isSafeZipEntryPath(entryPath)) {
    return {
      status: "SECURITY_BLOCKED",
      entryPath,
      fileName: entryPath,
      extension: "",
      spNumber: null,
      expiryDate: null,
      expiryDateDisplay: null,
      formatType: null,
      reason: "Unsafe ZIP path detected (path traversal or illegal characters).",
    };
  }

  if (isIgnorableOsZipArtifact(entryPath)) {
    return {
      status: "IGNORE",
      entryPath,
      fileName: entryPath,
      extension: "",
      spNumber: null,
      expiryDate: null,
      expiryDateDisplay: null,
      formatType: null,
    };
  }

  const normalized = entryPath.replace(/\\/g, "/");
  const segments = normalized.split("/").filter(Boolean);
  const fileName = segments[segments.length - 1] || "";

  const lastDot = fileName.lastIndexOf(".");
  if (lastDot <= 0 || lastDot === fileName.length - 1) {
    return {
      status: "UNSUPPORTED_FORMAT",
      entryPath,
      fileName,
      extension: "",
      spNumber: null,
      expiryDate: null,
      expiryDateDisplay: null,
      formatType: null,
      reason:
        "Missing file extension. Only JPG, JPEG, and PNG images are allowed.",
    };
  }

  const stem = fileName.slice(0, lastDot).trim();
  const extension = fileName.slice(lastDot + 1).trim().toLowerCase();

  if (!SAFETY_PASS_ALLOWED_EXTENSIONS.has(extension)) {
    return {
      status: "UNSUPPORTED_FORMAT",
      entryPath,
      fileName,
      extension,
      spNumber: null,
      expiryDate: null,
      expiryDateDisplay: null,
      formatType: null,
      reason: `Unsupported file format (.${extension}). Only JPG, JPEG, and PNG are allowed.`,
    };
  }

  // 1. Standard Format: SP_<SP_NUMBER>_VALID_DD_MM_YYYY
  const stdMatch = /^SP_([A-Za-z0-9-]+)_VALID_(\d{1,2})_(\d{1,2})_(\d{4})$/i.exec(
    stem
  );
  if (stdMatch) {
    const spNumber = stdMatch[1].toUpperCase();
    if (!SAFETY_PASS_SP_REGEX.test(spNumber)) {
      return {
        status: "INVALID_SP_FILENAME",
        entryPath,
        fileName,
        extension,
        spNumber: null,
        expiryDate: null,
        expiryDateDisplay: null,
        formatType: null,
        reason: `Invalid SP Number "${stdMatch[1]}" in filename. Expected SP_<SP_NUMBER>_VALID_DD_MM_YYYY.${extension}.`,
      };
    }
    if (stdMatch[2].length !== 2 || stdMatch[3].length !== 2) {
      return {
        status: "INVALID_EXPIRY_DATE",
        entryPath,
        fileName,
        extension,
        spNumber,
        expiryDate: null,
        expiryDateDisplay: null,
        formatType: null,
        reason: `Expiry date must use two-digit DD_MM_YYYY format (got "${stdMatch[2]}_${stdMatch[3]}_${stdMatch[4]}").`,
      };
    }
    const dateCheck = validateFilenameDateParts(
      stdMatch[2],
      stdMatch[3],
      stdMatch[4]
    );
    if (!dateCheck.ok) {
      return {
        status: "INVALID_EXPIRY_DATE",
        entryPath,
        fileName,
        extension,
        spNumber,
        expiryDate: null,
        expiryDateDisplay: null,
        formatType: null,
        reason: dateCheck.error,
      };
    }
    return {
      status: "VALID_FILENAME",
      entryPath,
      fileName,
      extension,
      spNumber,
      expiryDate: dateCheck.iso,
      expiryDateDisplay: dateCheck.display,
      formatType: "FILENAME_STANDARD",
    };
  }

  // 2. Legacy Reference Format: <SP_NUMBER>_GP_Valid_DD_MM_YYYY
  const legacyMatch =
    /^([A-Za-z0-9-]+)_GP_VALID_(\d{1,2})_(\d{1,2})_(\d{4})$/i.exec(stem);
  if (legacyMatch) {
    const spNumber = legacyMatch[1].toUpperCase();
    if (!SAFETY_PASS_SP_REGEX.test(spNumber)) {
      return {
        status: "INVALID_SP_FILENAME",
        entryPath,
        fileName,
        extension,
        spNumber: null,
        expiryDate: null,
        expiryDateDisplay: null,
        formatType: null,
        reason: `Invalid SP Number "${legacyMatch[1]}" in legacy filename.`,
      };
    }
    if (legacyMatch[2].length !== 2 || legacyMatch[3].length !== 2) {
      return {
        status: "INVALID_EXPIRY_DATE",
        entryPath,
        fileName,
        extension,
        spNumber,
        expiryDate: null,
        expiryDateDisplay: null,
        formatType: null,
        reason: `Expiry date must use two-digit DD_MM_YYYY format (got "${legacyMatch[2]}_${legacyMatch[3]}_${legacyMatch[4]}").`,
      };
    }
    const dateCheck = validateFilenameDateParts(
      legacyMatch[2],
      legacyMatch[3],
      legacyMatch[4]
    );
    if (!dateCheck.ok) {
      return {
        status: "INVALID_EXPIRY_DATE",
        entryPath,
        fileName,
        extension,
        spNumber,
        expiryDate: null,
        expiryDateDisplay: null,
        formatType: null,
        reason: dateCheck.error,
      };
    }
    return {
      status: "VALID_FILENAME",
      entryPath,
      fileName,
      extension,
      spNumber,
      expiryDate: dateCheck.iso,
      expiryDateDisplay: dateCheck.display,
      formatType: "FILENAME_LEGACY",
    };
  }

  // 3. Detect specific diagnostic category: missing expiry date vs malformed date vs invalid filename
  //    e.g., `TW0924604122.png`, `SP_TW0924604122.jpg`, `SP_TW0924604122_VALID.jpg`, `TW0924604122_GP_Valid.png`
  const missingDateMatch =
    /^(?:SP_)?([A-Za-z0-9-]+)(?:_(?:GP_)?VALID)?_?$/i.exec(stem);
  if (missingDateMatch && SAFETY_PASS_SP_REGEX.test(missingDateMatch[1].toUpperCase())) {
    return {
      status: "MISSING_EXPIRY_DATE",
      entryPath,
      fileName,
      extension,
      spNumber: missingDateMatch[1].toUpperCase(),
      expiryDate: null,
      expiryDateDisplay: null,
      formatType: null,
      reason:
        "Missing expiry date in filename. Expected SP_<SP_NUMBER>_VALID_DD_MM_YYYY.jpg (or legacy <SP_NUMBER>_GP_Valid_DD_MM_YYYY.png).",
    };
  }

  const badDateTailMatch =
    /^(?:SP_([A-Za-z0-9-]+)_VALID_|([A-Za-z0-9-]+)_GP_VALID_)(.+)$/i.exec(stem);
  if (badDateTailMatch) {
    const candidateSp = (badDateTailMatch[1] || badDateTailMatch[2] || "").toUpperCase();
    return {
      status: "INVALID_EXPIRY_DATE",
      entryPath,
      fileName,
      extension,
      spNumber: SAFETY_PASS_SP_REGEX.test(candidateSp) ? candidateSp : null,
      expiryDate: null,
      expiryDateDisplay: null,
      formatType: null,
      reason: `Malformed expiry date "${badDateTailMatch[3]}" in filename. Expected DD_MM_YYYY (e.g., 10_12_2027).`,
    };
  }

  return {
    status: "INVALID_SP_FILENAME",
    entryPath,
    fileName,
    extension,
    spNumber: null,
    expiryDate: null,
    expiryDateDisplay: null,
    formatType: null,
    reason:
      "Malformed Safety Pass filename. Use SP_<SP_NUMBER>_VALID_DD_MM_YYYY.jpg (e.g., SP_TW17878282_VALID_10_12_2027.jpg) or legacy <SP_NUMBER>_GP_Valid_DD_MM_YYYY.png.",
  };
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    ((bytes[offset + 1] << 16) >>> 0) +
    ((bytes[offset + 2] << 8) >>> 0) +
    (bytes[offset + 3] >>> 0)
  );
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 8) | bytes[offset + 1]) >>> 0;
}

function validatePngBytes(bytes: Uint8Array): ImageValidationResult {
  if (bytes.length < 45) {
    return {
      valid: false,
      sizeBytes: bytes.length,
      error: "PNG file is truncated or incomplete.",
    };
  }

  if (
    bytes[12] !== 0x49 || // I
    bytes[13] !== 0x48 || // H
    bytes[14] !== 0x44 || // D
    bytes[15] !== 0x52 // R
  ) {
    return {
      valid: false,
      sizeBytes: bytes.length,
      error: "Invalid PNG structure (missing IHDR header).",
    };
  }

  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);

  if (
    width < 1 ||
    height < 1 ||
    width > SAFETY_PASS_MAX_DIMENSION ||
    height > SAFETY_PASS_MAX_DIMENSION
  ) {
    return {
      valid: false,
      sizeBytes: bytes.length,
      error: `Invalid PNG dimensions (${width}x${height}).`,
    };
  }

  const scanStart = Math.max(24, bytes.length - 64);
  let hasIend = false;
  for (let i = scanStart; i <= bytes.length - 4; i++) {
    if (
      bytes[i] === 0x49 &&
      bytes[i + 1] === 0x45 &&
      bytes[i + 2] === 0x4e &&
      bytes[i + 3] === 0x44
    ) {
      hasIend = true;
      break;
    }
  }
  if (!hasIend) {
    return {
      valid: false,
      sizeBytes: bytes.length,
      error: "Corrupted or truncated PNG file (missing IEND trailer).",
    };
  }

  return {
    valid: true,
    mimeType: "image/png",
    ext: "png",
    width,
    height,
    sizeBytes: bytes.length,
  };
}

function validateJpegBytes(bytes: Uint8Array): ImageValidationResult {
  if (bytes.length < 64) {
    return {
      valid: false,
      sizeBytes: bytes.length,
      error: "JPEG file is truncated or incomplete.",
    };
  }

  const tailStart = Math.max(2, bytes.length - 64);
  let hasEoi = false;
  for (let i = bytes.length - 2; i >= tailStart; i--) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) {
      hasEoi = true;
      break;
    }
  }
  if (!hasEoi) {
    return {
      valid: false,
      sizeBytes: bytes.length,
      error: "Corrupted or truncated JPEG file (missing EOI marker).",
    };
  }

  let offset = 2;
  let width = 0;
  let height = 0;

  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset++;
      continue;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset++;
    }
    if (offset >= bytes.length) break;

    const marker = bytes[offset++];
    if (
      marker === 0xd8 ||
      marker === 0xd9 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      continue;
    }
    if (offset + 2 > bytes.length) break;

    const segmentLen = readUint16BE(bytes, offset);
    if (segmentLen < 2 || offset + segmentLen > bytes.length) break;

    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);

    if (isSof && segmentLen >= 7 && offset + 7 <= bytes.length) {
      height = readUint16BE(bytes, offset + 3);
      width = readUint16BE(bytes, offset + 5);
      break;
    }

    if (marker === 0xda) break;

    offset += segmentLen;
  }

  if (
    width < 1 ||
    height < 1 ||
    width > SAFETY_PASS_MAX_DIMENSION ||
    height > SAFETY_PASS_MAX_DIMENSION
  ) {
    return {
      valid: false,
      sizeBytes: bytes.length,
      error: "Invalid or unreadable JPEG image dimensions.",
    };
  }

  return {
    valid: true,
    mimeType: "image/jpeg",
    ext: "jpg",
    width,
    height,
    sizeBytes: bytes.length,
  };
}

/**
 * Validates raw binary image bytes by magic header, internal structure,
 * dimensions, and max file size. Rejects SVG, HTML, PDF, scripts, and
 * corrupted/spoofed files regardless of file extension.
 */
export function validateSafetyPassImageBytes(
  bytes: Uint8Array,
  expectedExtension?: string
): ImageValidationResult {
  if (!bytes || bytes.length === 0) {
    return {
      valid: false,
      sizeBytes: 0,
      error: "Image file is empty (0 bytes).",
    };
  }

  if (bytes.length > SAFETY_PASS_MAX_BYTES) {
    return {
      valid: false,
      sizeBytes: bytes.length,
      error: `Image exceeds the 5 MB limit (${(bytes.length / (1024 * 1024)).toFixed(2)} MB).`,
    };
  }

  let check: ImageValidationResult;

  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    check = validatePngBytes(bytes);
  } else if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    check = validateJpegBytes(bytes);
  } else {
    return {
      valid: false,
      sizeBytes: bytes.length,
      error:
        "Invalid image signature. File content is not a valid JPG/JPEG or PNG image.",
    };
  }

  if (
    check.valid &&
    expectedExtension &&
    !doesExtensionMatchMimeType(expectedExtension, check.mimeType)
  ) {
    return {
      valid: false,
      sizeBytes: bytes.length,
      error: `File extension (.${expectedExtension.toLowerCase()}) does not match actual image format (${check.mimeType}).`,
    };
  }

  return check;
}

/**
 * Determines whether a stored `safety_passes` row represents a real uploaded
 * raster Safety Pass image (as opposed to an auto-generated placeholder SVG).
 */
export function isRealUploadedSafetyPass(
  pass:
    | {
        storagePath?: string | null;
        uploadedVia?: string | null;
        passImageData?: string | null;
      }
    | null
    | undefined
): boolean {
  if (!pass) return false;
  if (pass.storagePath && pass.storagePath.trim().length > 0) return true;
  if (pass.uploadedVia === "BULK_ZIP") return true;
  const img = String(pass.passImageData || "").trim();
  if (!img) return false;
  if (/^data:image\/svg\+xml/i.test(img)) return false;
  return (
    /^data:image\/(?:png|jpe?g|webp);base64,/i.test(img) ||
    /^https?:\/\//i.test(img)
  );
}

/**
 * Decodes a base64 image data URL into raw bytes and validates its real binary
 * signature (JPG/PNG). Used by the manual single Safety Pass upload route.
 */
export function decodeAndValidateSafetyPassDataUrl(dataUrl: string): {
  valid: boolean;
  bytes?: Uint8Array;
  mimeType?: SafetyPassMimeType;
  ext?: SafetyPassExtension;
  width?: number;
  height?: number;
  sizeBytes: number;
  error?: string;
} {
  const match = String(dataUrl || "").match(
    /^data:image\/(?:png|jpe?g);base64,([A-Za-z0-9+/=\r\n]+)$/i
  );
  if (!match) {
    return {
      valid: false,
      sizeBytes: 0,
      error: "Safety Pass must be a valid JPG, JPEG, or PNG image.",
    };
  }

  const base64Clean = match[1].replace(/\s+/g, "");
  const bytes =
    typeof Buffer !== "undefined"
      ? new Uint8Array(Buffer.from(base64Clean, "base64"))
      : Uint8Array.from(atob(base64Clean), (c) => c.charCodeAt(0));

  const check = validateSafetyPassImageBytes(bytes);
  if (!check.valid) {
    return {
      valid: false,
      sizeBytes: check.sizeBytes,
      error: check.error,
    };
  }

  return {
    valid: true,
    bytes,
    mimeType: check.mimeType,
    ext: check.ext,
    width: check.width,
    height: check.height,
    sizeBytes: check.sizeBytes,
  };
}
