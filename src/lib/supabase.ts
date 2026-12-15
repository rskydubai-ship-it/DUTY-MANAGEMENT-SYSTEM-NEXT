import { createClient } from "@supabase/supabase-js";
import crypto from "crypto";
import {
  isRealUploadedSafetyPass,
  type SafetyPassExtension,
  type SafetyPassMimeType,
} from "./safety-pass-validation";
import type {
  AdvertisementExtension,
  AdvertisementMimeType,
} from "./advertisements";

export const SAFETY_PASS_BUCKET = "safety-passes" as const;
export const SAFETY_PASS_SIGNED_URL_TTL_SECONDS = 120; // Short-lived 2-minute signed URL
export const ADVERTISEMENTS_BUCKET = "advertisements" as const;
export const ADVERTISEMENTS_SIGNED_URL_TTL_SECONDS = 900; // 15-minute signed URL for active login ads

/**
 * Server-only Supabase client using the Service Role key for private Storage
 * bucket operations (employee profile photos, face references, safety passes).
 * NEVER import this file in client components.
 */
export function getSupabaseAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    return null;
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function isSupabaseStorageConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  );
}

/**
 * Builds a deterministic, collision-free versioned storage path keyed by SP Number.
 * Versioning ensures replacing an employee's pass NEVER overwrites or destroys the
 * previous image before the PostgreSQL transaction commits cleanly.
 */
export function buildSafetyPassStoragePath(
  spNumber: string,
  ext: SafetyPassExtension
): string {
  const cleanSp = spNumber
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "");
  const stamp = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  return `${cleanSp}/${cleanSp}-${stamp}.${ext}`;
}

export async function uploadPrivateImageIfConfigured(params: {
  bucket: "profile-photos" | "face-profiles" | "safety-passes";
  path: string;
  dataUrl: string;
}): Promise<string | null> {
  const client = getSupabaseAdminClient();
  if (!client) return null;

  const match = params.dataUrl.match(
    /^data:(image\/(?:png|jpe?g|webp|gif));base64,(.+)$/i
  );
  if (!match) return null;

  const contentType = match[1].toLowerCase();
  const buffer = Buffer.from(match[2], "base64");

  const { error } = await client.storage
    .from(params.bucket)
    .upload(params.path, buffer, {
      contentType,
      upsert: true,
    });

  if (error) {
    console.warn(
      `[Supabase Storage] Upload skipped (${params.bucket}/${params.path}):`,
      error.message
    );
    return null;
  }

  return `${params.bucket}/${params.path}`;
}

/**
 * Uploads a validated binary Safety Pass image directly to the private
 * `safety-passes` Supabase Storage bucket at a fresh versioned path.
 * Never makes the bucket public and never overwrites an existing object in place.
 */
export async function uploadSafetyPassToPrivateStorage(params: {
  spNumber: string;
  bytes: Uint8Array;
  mimeType: SafetyPassMimeType;
  ext: SafetyPassExtension;
}): Promise<{
  bucket: string;
  path: string;
  mimeType: SafetyPassMimeType;
  sizeBytes: number;
}> {
  const client = getSupabaseAdminClient();
  if (!client) {
    throw new Error(
      "Supabase private Storage is not configured (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing)."
    );
  }

  const storagePath = buildSafetyPassStoragePath(params.spNumber, params.ext);
  const buffer = Buffer.from(
    params.bytes.buffer,
    params.bytes.byteOffset,
    params.bytes.byteLength
  );

  const { error } = await client.storage
    .from(SAFETY_PASS_BUCKET)
    .upload(storagePath, buffer, {
      contentType: params.mimeType,
      cacheControl: "3600",
      upsert: false,
    });

  if (error) {
    throw new Error(`Private Storage upload failed: ${error.message}`);
  }

  return {
    bucket: SAFETY_PASS_BUCKET,
    path: storagePath,
    mimeType: params.mimeType,
    sizeBytes: buffer.length,
  };
}

/**
 * Mints a short-lived signed URL for viewing a private Safety Pass image.
 */
export async function createSafetyPassSignedUrl(
  storagePath: string,
  bucket: string = SAFETY_PASS_BUCKET,
  expiresInSeconds: number = SAFETY_PASS_SIGNED_URL_TTL_SECONDS
): Promise<string | null> {
  const client = getSupabaseAdminClient();
  if (!client || !storagePath) return null;

  const { data, error } = await client.storage
    .from(bucket || SAFETY_PASS_BUCKET)
    .createSignedUrl(storagePath, expiresInSeconds);

  if (error || !data?.signedUrl) {
    console.error(
      `[Supabase Storage] Signed URL generation failed (${bucket}/${storagePath}):`,
      error?.message || "No signed URL returned"
    );
    return null;
  }

  return data.signedUrl;
}

/**
 * Downloads the raw binary bytes of a private Safety Pass object server-side
 * for authenticated download streaming (desktop & Android Capacitor WebView).
 */
export async function downloadSafetyPassFromPrivateStorage(
  storagePath: string,
  bucket: string = SAFETY_PASS_BUCKET
): Promise<{ bytes: Buffer; contentType: string } | null> {
  const client = getSupabaseAdminClient();
  if (!client || !storagePath) return null;

  const { data, error } = await client.storage
    .from(bucket || SAFETY_PASS_BUCKET)
    .download(storagePath);

  if (error || !data) {
    console.error(
      `[Supabase Storage] Private download failed (${bucket}/${storagePath}):`,
      error?.message || "No data"
    );
    return null;
  }

  const arrBuf = await data.arrayBuffer();
  return {
    bytes: Buffer.from(arrBuf),
    contentType: data.type || "image/png",
  };
}

/**
 * Best-effort deletion of a superseded or rolled-back private Storage object.
 * Only called AFTER a DB commit succeeds (for old pass cleanup) or during
 * rollback of a failed upload (for orphan new object cleanup).
 */
export async function deleteSafetyPassFromPrivateStorage(
  storagePath: string,
  bucket: string = SAFETY_PASS_BUCKET
): Promise<void> {
  const client = getSupabaseAdminClient();
  if (!client || !storagePath) return;

  const { error } = await client.storage
    .from(bucket || SAFETY_PASS_BUCKET)
    .remove([storagePath]);

  if (error) {
    console.warn(
      `[Supabase Storage] Cleanup skipped (${bucket}/${storagePath}):`,
      error.message
    );
  }
}

/**
 * Builds a collision-free versioned storage path for an advertisement image
 * inside the private `advertisements` bucket.
 */
export function buildAdvertisementStoragePath(
  ext: AdvertisementExtension
): string {
  const stamp = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
  return `campaigns/ad-${stamp}.${ext}`;
}

/**
 * Uploads a validated advertisement image directly to the private `advertisements`
 * Supabase Storage bucket using the server-only Service Role key.
 */
export async function uploadAdvertisementImageToPrivateStorage(params: {
  bytes: Uint8Array;
  mimeType: AdvertisementMimeType;
  ext: AdvertisementExtension;
}): Promise<{
  bucket: string;
  path: string;
  mimeType: AdvertisementMimeType;
  sizeBytes: number;
}> {
  const client = getSupabaseAdminClient();
  if (!client) {
    throw new Error(
      "Supabase private Storage is not configured (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing)."
    );
  }

  const storagePath = buildAdvertisementStoragePath(params.ext);
  const buffer = Buffer.from(
    params.bytes.buffer,
    params.bytes.byteOffset,
    params.bytes.byteLength
  );

  const { error } = await client.storage
    .from(ADVERTISEMENTS_BUCKET)
    .upload(storagePath, buffer, {
      contentType: params.mimeType,
      cacheControl: "3600",
      upsert: false,
    });

  if (error) {
    throw new Error(`Advertisement Storage upload failed: ${error.message}`);
  }

  return {
    bucket: ADVERTISEMENTS_BUCKET,
    path: storagePath,
    mimeType: params.mimeType,
    sizeBytes: buffer.length,
  };
}

/**
 * Mints a signed URL for viewing a stored advertisement image without exposing
 * service credentials or making the Storage bucket public.
 */
export async function createAdvertisementSignedUrl(
  storagePath: string,
  bucket: string = ADVERTISEMENTS_BUCKET,
  expiresInSeconds: number = ADVERTISEMENTS_SIGNED_URL_TTL_SECONDS
): Promise<string | null> {
  const client = getSupabaseAdminClient();
  if (!client || !storagePath) return null;

  const { data, error } = await client.storage
    .from(bucket || ADVERTISEMENTS_BUCKET)
    .createSignedUrl(storagePath, expiresInSeconds);

  if (error || !data?.signedUrl) {
    console.error(
      `[Supabase Storage] Advertisement signed URL failed (${bucket}/${storagePath}):`,
      error?.message || "No signed URL returned"
    );
    return null;
  }

  return data.signedUrl;
}

/**
 * Mints a signed single-use upload URL for direct browser-to-Supabase upload
 * into the private `advertisements` bucket (allows videos up to 25 MB without
 * hitting Vercel's 4.5 MB serverless body limit, while keeping the bucket private
 * and never exposing SUPABASE_SERVICE_ROLE_KEY to the browser).
 */
export async function createAdvertisementSignedUploadUrl(
  ext: AdvertisementExtension
): Promise<{
  bucket: string;
  path: string;
  signedUrl: string;
  token: string;
}> {
  const client = getSupabaseAdminClient();
  if (!client) {
    throw new Error(
      "Supabase private Storage is not configured (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing)."
    );
  }

  const storagePath = buildAdvertisementStoragePath(ext);
  const { data, error } = await client.storage
    .from(ADVERTISEMENTS_BUCKET)
    .createSignedUploadUrl(storagePath);

  if (error || !data?.signedUrl) {
    throw new Error(
      `Failed to prepare secure upload URL: ${error?.message || "Unknown error"}`
    );
  }

  return {
    bucket: ADVERTISEMENTS_BUCKET,
    path: data.path || storagePath,
    signedUrl: data.signedUrl,
    token: data.token,
  };
}

/**
 * Inspects an already-uploaded object in the private `advertisements` bucket
 * using a bounded HTTP Range fetch (first 64 KB for videos, or full object for images <= 5 MB)
 * so the server can cryptographically verify real binary signatures & exact byte size
 * before committing any database row.
 */
export async function fetchStoredAdvertisementMediaForVerification(params: {
  storagePath: string;
  bucket?: string;
  rangeMaxBytes?: number;
}): Promise<{
  bytes: Uint8Array;
  totalSizeBytes: number;
  contentType: string;
}> {
  const bucket = params.bucket || ADVERTISEMENTS_BUCKET;
  const signedUrl = await createAdvertisementSignedUrl(
    params.storagePath,
    bucket,
    120
  );
  if (!signedUrl) {
    throw new Error("Uploaded advertisement media could not be located in private Storage.");
  }

  const headers: Record<string, string> = {};
  if (params.rangeMaxBytes && params.rangeMaxBytes > 0) {
    headers.Range = `bytes=0-${params.rangeMaxBytes - 1}`;
  }

  const res = await fetch(signedUrl, { headers, cache: "no-store" });
  if (!res.ok && res.status !== 206) {
    throw new Error(
      `Uploaded advertisement media verification failed (HTTP ${res.status}).`
    );
  }

  const buf = new Uint8Array(await res.arrayBuffer());
  let totalSizeBytes = buf.length;
  const contentRange = res.headers.get("content-range") || "";
  const rangeMatch = contentRange.match(/\/(\d+)$/);
  if (rangeMatch) {
    totalSizeBytes = Number(rangeMatch[1]);
  } else {
    const cl = Number(res.headers.get("content-length") || 0);
    if (Number.isFinite(cl) && cl > 0) {
      totalSizeBytes = cl;
    }
  }

  return {
    bytes: buf,
    totalSizeBytes,
    contentType: res.headers.get("content-type") || "",
  };
}

/**
 * Best-effort deletion of a replaced or deleted advertisement Storage object.
 */
export async function deleteAdvertisementFromPrivateStorage(
  storagePath: string,
  bucket: string = ADVERTISEMENTS_BUCKET
): Promise<void> {
  const client = getSupabaseAdminClient();
  if (!client || !storagePath) return;

  const { error } = await client.storage
    .from(bucket || ADVERTISEMENTS_BUCKET)
    .remove([storagePath]);

  if (error) {
    console.warn(
      `[Supabase Storage] Advertisement cleanup skipped (${bucket}/${storagePath}):`,
      error.message
    );
  }
}

export interface SafetyPassRowLike {
  spNumber: string;
  passNumber: string;
  issueDate: string;
  expiryDate: string;
  hazardClearanceLevel: string;
  passImageData: string;
  storageBucket?: string | null;
  storagePath?: string | null;
  mimeType?: string | null;
  fileSizeBytes?: number | null;
  originalFilename?: string | null;
  uploadedVia?: string | null;
  issuedByAdmin: string;
  expiryDateVerified?: boolean | null;
  expirySource?: string | null;
  uploadedAtIst?: string | null;
  isActive?: boolean;
  updatedAt?: Date | string | null;
}

export interface ResolvedSafetyPassPayload {
  spNumber: string;
  passNumber: string;
  issueDate: string;
  expiryDate: string;
  expiryDateVerified: boolean;
  expirySource: string;
  uploadedAtIst: string | null;
  hazardClearanceLevel: string;
  passImageData: string;
  signedUrl: string | null;
  signedUrlExpiresIn: number | null;
  mimeType: string | null;
  fileSizeBytes: number | null;
  originalFilename: string | null;
  uploadedVia: string;
  hasUploadedPass: boolean;
  issuedByAdmin: string;
  updatedAt: string | null;
}

/**
 * Converts a `safety_passes` database row into a safe client payload.
 * When backed by private Supabase Storage, mints a short-lived signed URL
 * on every view request instead of exposing raw bucket keys or megabyte blobs.
 */
export async function resolveSafetyPassForClient(
  passRow: SafetyPassRowLike | null | undefined
): Promise<ResolvedSafetyPassPayload | null> {
  if (!passRow) return null;

  const updatedAtIso =
    passRow.updatedAt instanceof Date
      ? passRow.updatedAt.toISOString()
      : passRow.updatedAt
        ? String(passRow.updatedAt)
        : null;

  let resolvedImageUrl = "";
  let signedUrl: string | null = null;
  let signedUrlExpiresIn: number | null = null;

  if (passRow.storagePath && passRow.storagePath.trim().length > 0) {
    signedUrl = await createSafetyPassSignedUrl(
      passRow.storagePath,
      passRow.storageBucket || SAFETY_PASS_BUCKET,
      SAFETY_PASS_SIGNED_URL_TTL_SECONDS
    );
    if (signedUrl) {
      resolvedImageUrl = signedUrl;
      signedUrlExpiresIn = SAFETY_PASS_SIGNED_URL_TTL_SECONDS;
    } else if (
      passRow.passImageData &&
      !passRow.passImageData.startsWith("storage://")
    ) {
      // Graceful fallback ONLY if a legacy inline data URL is still present
      resolvedImageUrl = passRow.passImageData;
    }
  } else if (
    passRow.passImageData &&
    !passRow.passImageData.startsWith("storage://")
  ) {
    resolvedImageUrl = passRow.passImageData;
  }

  return {
    spNumber: passRow.spNumber,
    passNumber: passRow.passNumber,
    issueDate: passRow.issueDate,
    expiryDate: passRow.expiryDate,
    expiryDateVerified: Boolean(passRow.expiryDateVerified),
    expirySource: passRow.expirySource || "UNVERIFIED",
    uploadedAtIst: passRow.uploadedAtIst || null,
    hazardClearanceLevel: passRow.hazardClearanceLevel,
    passImageData: resolvedImageUrl,
    signedUrl,
    signedUrlExpiresIn,
    mimeType: passRow.mimeType || null,
    fileSizeBytes: passRow.fileSizeBytes ?? null,
    originalFilename: passRow.originalFilename || null,
    uploadedVia: passRow.uploadedVia || "SINGLE",
    hasUploadedPass: isRealUploadedSafetyPass(passRow),
    issuedByAdmin: passRow.issuedByAdmin,
    updatedAt: updatedAtIso,
  };
}
