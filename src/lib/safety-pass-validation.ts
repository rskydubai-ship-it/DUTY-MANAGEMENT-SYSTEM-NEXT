/**
 * Shared client + server validation helpers for Bulk & Manual Safety Pass uploads.
 * Pure TypeScript with zero Node-only or browser-only imports so the exact same
 * filename, SP Number, ZIP path safety, and binary image-signature rules run on
 * both the client preview and the authoritative server upload API.
 */

export const SAFETY_PASS_MAX_BYTES = 5 * 1024 * 1024; // 5 MB per image
export const SAFETY_PASS_MAX_DIMENSION = 10_000; // Guard against pixel-flood decompression bombs
export const SAFETY_PASS_MAX_ZIP_FILES = 500; // Safe upper bound (supports 20/30/100/250+ employees)
export const SAFETY_PASS_SP_REGEX = /^[A-Z0-9][A-Z0-9_-]{1,31}$/;

export const SAFETY_PASS_ALLOWED_EXTENSIONS = new Set(["jpg", "jpeg", "png"]);
export type SafetyPassMimeType = "image/jpeg" | "image/png";
export type SafetyPassExtension = "jpg" | "png";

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
    | "INVALID_SP_FILENAME"
    | "VALID_FILENAME";
  entryPath: string;
  fileName: string;
  extension: string;
  spNumber: string | null;
  reason?: string;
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
 * Extracts basename, extension, and normalized exact alphanumeric SP Number
 * from a ZIP entry path or standalone uploaded filename.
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
      reason: "Missing file extension. Only JPG, JPEG, and PNG images are allowed.",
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
      reason: `Unsupported file format (.${extension}). Only JPG, JPEG, and PNG are allowed.`,
    };
  }

  const spNumber = stem.toUpperCase();
  if (!SAFETY_PASS_SP_REGEX.test(spNumber)) {
    return {
      status: "INVALID_SP_FILENAME",
      entryPath,
      fileName,
      extension,
      spNumber: null,
      reason:
        "Filename stem must be an exact alphanumeric SP Number (e.g. TW0924604122.png or 10001.jpg).",
    };
  }

  return {
    status: "VALID_FILENAME",
    entryPath,
    fileName,
    extension,
    spNumber,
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
  // Minimum PNG: 8-byte signature + 25-byte IHDR + 12-byte IEND = 45 bytes
  if (bytes.length < 45) {
    return {
      valid: false,
      sizeBytes: bytes.length,
      error: "PNG file is truncated or incomplete.",
    };
  }

  // Verify IHDR chunk header at bytes 12..15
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

  // Verify trailing IEND chunk exists near end of file (guards against truncated files)
  const scanStart = Math.max(24, bytes.length - 64);
  let hasIend = false;
  for (let i = scanStart; i <= bytes.length - 4; i++) {
    if (
      bytes[i] === 0x49 && // I
      bytes[i + 1] === 0x45 && // E
      bytes[i + 2] === 0x4e && // N
      bytes[i + 3] === 0x44 // D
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

  // Check EOI marker (FF D9) near the tail of the file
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

  // Walk JPEG segments to locate SOF marker and validate dimensions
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
    // Standalone markers without length field
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (offset + 2 > bytes.length) break;

    const segmentLen = readUint16BE(bytes, offset);
    if (segmentLen < 2 || offset + segmentLen > bytes.length) break;

    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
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

    // Stop scanning at Start of Scan (compressed image payload)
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
  bytes: Uint8Array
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

  // PNG magic signature: 89 50 4E 47 0D 0A 1A 0A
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
    return validatePngBytes(bytes);
  }

  // JPEG magic signature: FF D8 FF
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return validateJpegBytes(bytes);
  }

  return {
    valid: false,
    sizeBytes: bytes.length,
    error:
      "Invalid image signature. File content is not a valid JPG/JPEG or PNG image.",
  };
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
  return /^data:image\/(?:png|jpe?g|webp);base64,/i.test(img) || /^https?:\/\//i.test(img);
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
