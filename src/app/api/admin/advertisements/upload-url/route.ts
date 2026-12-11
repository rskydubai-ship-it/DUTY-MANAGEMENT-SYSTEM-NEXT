import { NextRequest, NextResponse } from "next/server";
import {
  AD_MAX_IMAGE_BYTES,
  getAdMaxVideoBytes,
  type AdvertisementExtension,
  type AdvertisementMediaType,
  type AdvertisementMimeType,
} from "@/lib/advertisements";
import { hasAdvertisementsTable } from "@/lib/advertisements-db";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/duty-utils";
import {
  createAdvertisementSignedUploadUrl,
  isSupabaseStorageConfigured,
} from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

const MIME_TO_SPEC: Record<
  string,
  {
    mediaType: AdvertisementMediaType;
    mimeType: AdvertisementMimeType;
    ext: AdvertisementExtension;
  }
> = {
  "image/jpeg": { mediaType: "IMAGE", mimeType: "image/jpeg", ext: "jpg" },
  "image/jpg": { mediaType: "IMAGE", mimeType: "image/jpeg", ext: "jpg" },
  "image/png": { mediaType: "IMAGE", mimeType: "image/png", ext: "png" },
  "image/webp": { mediaType: "IMAGE", mimeType: "image/webp", ext: "webp" },
  "video/mp4": { mediaType: "VIDEO", mimeType: "video/mp4", ext: "mp4" },
  "video/webm": { mediaType: "VIDEO", mimeType: "video/webm", ext: "webm" },
};

const EXT_TO_SPEC: Record<
  string,
  {
    mediaType: AdvertisementMediaType;
    mimeType: AdvertisementMimeType;
    ext: AdvertisementExtension;
  }
> = {
  jpg: { mediaType: "IMAGE", mimeType: "image/jpeg", ext: "jpg" },
  jpeg: { mediaType: "IMAGE", mimeType: "image/jpeg", ext: "jpg" },
  png: { mediaType: "IMAGE", mimeType: "image/png", ext: "png" },
  webp: { mediaType: "IMAGE", mimeType: "image/webp", ext: "webp" },
  mp4: { mediaType: "VIDEO", mimeType: "video/mp4", ext: "mp4" },
  webm: { mediaType: "VIDEO", mimeType: "video/webm", ext: "webm" },
};

/**
 * POST /api/admin/advertisements/upload-url
 * Admin-only endpoint that mints a single-use signed Supabase Storage upload URL
 * inside the private `advertisements` bucket so Admins can upload MP4/WebM videos
 * (up to configurable AD_MAX_VIDEO_MB, default 25 MB) and images without hitting
 * Vercel's 4.5 MB serverless body cap, while keeping SUPABASE_SERVICE_ROLE_KEY
 * strictly server-side. Actual file binary signatures are verified server-side
 * during POST/PATCH finalize before any DB record is committed.
 */
export async function POST(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = verifySessionToken(token);
  if (!session || session.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Unauthorized: Administrator access required." },
      { status: 401 }
    );
  }

  const tableReady = await hasAdvertisementsTable();
  if (!tableReady) {
    return NextResponse.json(
      {
        error:
          "Advertisement database table is not initialized yet. Apply additive migration 0008_login_advertisements.sql first.",
      },
      { status: 503 }
    );
  }

  if (!isSupabaseStorageConfigured()) {
    return NextResponse.json(
      {
        error:
          "Supabase private Storage is not configured in this environment.",
      },
      { status: 503 }
    );
  }

  try {
    const body = await req.json();
    const fileName = String(body.fileName || "").trim();
    const rawMime = String(body.mimeType || "").trim().toLowerCase();
    const sizeBytes = Number(body.sizeBytes || 0);

    const extFromName = fileName.includes(".")
      ? fileName.slice(fileName.lastIndexOf(".") + 1).toLowerCase()
      : "";

    const spec = MIME_TO_SPEC[rawMime] || EXT_TO_SPEC[extFromName];
    if (!spec) {
      return NextResponse.json(
        {
          error:
            "Unsupported file type. Only Images (JPG, JPEG, PNG, WebP) and Videos (MP4, WebM) are allowed.",
        },
        { status: 400 }
      );
    }

    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
      return NextResponse.json(
        { error: "File size must be greater than 0 bytes." },
        { status: 400 }
      );
    }

    const maxBytes =
      spec.mediaType === "VIDEO" ? getAdMaxVideoBytes() : AD_MAX_IMAGE_BYTES;
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    if (sizeBytes > maxBytes) {
      return NextResponse.json(
        {
          error: `${
            spec.mediaType === "VIDEO" ? "Video" : "Image"
          } exceeds the ${maxMb} MB maximum size limit.`,
        },
        { status: 400 }
      );
    }

    const signed = await createAdvertisementSignedUploadUrl(spec.ext);

    return NextResponse.json({
      success: true,
      uploadUrl: signed.signedUrl,
      token: signed.token,
      storageBucket: signed.bucket,
      storagePath: signed.path,
      mediaType: spec.mediaType,
      mimeType: spec.mimeType,
      maxVideoBytes: getAdMaxVideoBytes(),
    });
  } catch (error) {
    console.error("[Admin Advertisements Upload URL] Error:", error);
    return NextResponse.json(
      { error: "Unable to prepare secure advertisement upload right now." },
      { status: 500 }
    );
  }
}
