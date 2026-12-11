import { NextRequest, NextResponse } from "next/server";
import { asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { advertisements, auditLogs } from "@/db/schema";
import {
  AD_DEFAULT_DISPLAY_DURATION_SECONDS,
  AD_DEFAULT_PLAYBACK_MODE,
  buildIstMidnightDate,
  computeCampaignSchedule,
  getAdMaxVideoBytes,
  getTodayIstDateString,
  inferAdvertisementMediaType,
  isValidAdvertisementPlaybackMode,
  isValidIstDateString,
  normalizeAdvertisementPlaybackMode,
  validateAdvertisementMediaBytes,
  validateCampaignDurationDays,
  validateDestinationUrl,
  validateDisplayDurationSeconds,
  type AdminAdvertisementItem,
  type AdvertisementMediaType,
  type AdvertisementMimeType,
} from "@/lib/advertisements";
import {
  extractSafeAdDbError,
  getAdvertisementPlaybackMode,
  hasAdvertisementsTable,
  saveAdvertisementPlaybackMode,
} from "@/lib/advertisements-db";
import {
  getNowIST,
  SESSION_COOKIE,
  verifySessionToken,
} from "@/lib/duty-utils";
import {
  ADVERTISEMENTS_BUCKET,
  ADVERTISEMENTS_SIGNED_URL_TTL_SECONDS,
  createAdvertisementSignedUrl,
  deleteAdvertisementFromPrivateStorage,
  fetchStoredAdvertisementMediaForVerification,
  isSupabaseStorageConfigured,
  uploadAdvertisementImageToPrivateStorage,
} from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

const SAFE_AD_STORAGE_PATH_RE =
  /^campaigns\/ad-\d+-[a-f0-9]+\.(jpg|png|webp|mp4|webm)$/i;

function requireAdmin(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = verifySessionToken(token);
  if (!session || session.role !== "ADMIN") {
    return null;
  }
  return session;
}

function parseBooleanInput(raw: unknown, fallback: boolean): boolean {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "string") {
    const lower = raw.trim().toLowerCase();
    if (lower === "true" || lower === "1" || lower === "yes") return true;
    if (lower === "false" || lower === "0" || lower === "no") return false;
  }
  return fallback;
}

function parsePositiveInt(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1) return null;
  return n;
}

interface VerifiedUploadedMedia {
  bucket: string;
  path: string;
  mediaType: AdvertisementMediaType;
  mimeType: AdvertisementMimeType;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  originalFilename: string | null;
}

/**
 * Verifies an object previously uploaded to private `advertisements` Storage via
 * single-use signed upload URL. Inspects actual binary magic bytes server-side
 * and immediately deletes the object if verification fails.
 */
async function verifyPreUploadedStorageMedia(params: {
  storagePath: string;
  originalFilename?: string | null;
  hintWidth?: number | null;
  hintHeight?: number | null;
}): Promise<
  | { ok: true; media: VerifiedUploadedMedia }
  | { ok: false; error: string; status: number }
> {
  const cleanPath = String(params.storagePath || "").trim();
  if (!SAFE_AD_STORAGE_PATH_RE.test(cleanPath)) {
    return {
      ok: false,
      error: "Invalid uploaded advertisement storage path.",
      status: 400,
    };
  }

  const isVideoExt = /\.(mp4|webm)$/i.test(cleanPath);
  try {
    // For videos, read only the first 64 KB header via HTTP Range (plus exact total bytes from Content-Range)
    // so 25 MB videos never exhaust serverless memory; for images (<= 5 MB), read full bytes for full validation.
    const fetched = await fetchStoredAdvertisementMediaForVerification({
      storagePath: cleanPath,
      bucket: ADVERTISEMENTS_BUCKET,
      rangeMaxBytes: isVideoExt ? 65_536 : undefined,
    });

    const check = validateAdvertisementMediaBytes(
      fetched.bytes,
      fetched.totalSizeBytes
    );
    if (!check.valid || !check.mimeType || !check.mediaType) {
      await deleteAdvertisementFromPrivateStorage(
        cleanPath,
        ADVERTISEMENTS_BUCKET
      );
      return {
        ok: false,
        error:
          check.error ||
          "Uploaded file failed server-side binary signature validation.",
        status: 400,
      };
    }

    return {
      ok: true,
      media: {
        bucket: ADVERTISEMENTS_BUCKET,
        path: cleanPath,
        mediaType: check.mediaType,
        mimeType: check.mimeType,
        sizeBytes: check.sizeBytes,
        width:
          check.width ??
          (params.hintWidth && params.hintWidth > 0 ? params.hintWidth : null),
        height:
          check.height ??
          (params.hintHeight && params.hintHeight > 0
            ? params.hintHeight
            : null),
        originalFilename: params.originalFilename
          ? String(params.originalFilename).slice(0, 200)
          : null,
      },
    };
  } catch (err) {
    await deleteAdvertisementFromPrivateStorage(
      cleanPath,
      ADVERTISEMENTS_BUCKET
    );
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : "Uploaded media could not be verified.",
      status: 400,
    };
  }
}

async function serializeAdminAdRow(
  row: typeof advertisements.$inferSelect,
  todayIst: string
): Promise<AdminAdvertisementItem> {
  const schedule = computeCampaignSchedule({
    campaignStartDate: row.campaignStartDate,
    campaignDurationDays: row.campaignDurationDays,
    isActive: row.isActive,
    todayIst,
  });

  const signedUrl = await createAdvertisementSignedUrl(
    row.storagePath,
    row.storageBucket || ADVERTISEMENTS_BUCKET,
    ADVERTISEMENTS_SIGNED_URL_TTL_SECONDS
  );

  const mediaType = inferAdvertisementMediaType(row.mimeType, row.mediaType);

  return {
    id: row.id,
    title: row.title,
    description: row.description,
    mediaType,
    mimeType: row.mimeType,
    imageUrl: signedUrl || "",
    mediaUrl: signedUrl || "",
    imageWidth: row.imageWidth ?? null,
    imageHeight: row.imageHeight ?? null,
    destinationUrl: row.destinationUrl ?? null,
    displayDurationSeconds: row.displayDurationSeconds,
    displayOrder: row.displayOrder,
    campaignStartDate: schedule.campaignStartDate,
    campaignDurationDays: schedule.campaignDurationDays,
    lastActiveDate: schedule.lastActiveDate,
    expiryDate: schedule.expiryDate,
    expiryAtIso: schedule.expiryAtIso,
    status: schedule.status,
    remainingDays: schedule.remainingDays,
    daysUntilStart: schedule.daysUntilStart,
    isActive: row.isActive,
    isLiveNow: schedule.isLiveNow,
    fileSizeBytes: row.fileSizeBytes,
    originalFilename: row.originalFilename ?? null,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : String(row.createdAt),
    updatedAt:
      row.updatedAt instanceof Date
        ? row.updatedAt.toISOString()
        : String(row.updatedAt),
  };
}

/**
 * GET /api/admin/advertisements
 * Admin-only listing of all advertisements, IST statuses, and Playback Mode.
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
    const todayIst = getTodayIstDateString();
    const maxVideoBytes = getAdMaxVideoBytes();
    const [migration0008Applied, storageConfigured] = await Promise.all([
      hasAdvertisementsTable(true),
      Promise.resolve(isSupabaseStorageConfigured()),
    ]);

    if (!migration0008Applied) {
      return NextResponse.json(
        {
          advertisements: [],
          playbackMode: AD_DEFAULT_PLAYBACK_MODE,
          maxVideoBytes,
          counts: { total: 0, active: 0, scheduled: 0, expired: 0, inactive: 0 },
          todayIst,
          migration0008Applied: false,
          storageConfigured,
          ready: false,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const [rows, playbackMode] = await Promise.all([
      db
        .select()
        .from(advertisements)
        .orderBy(asc(advertisements.displayOrder), asc(advertisements.id)),
      getAdvertisementPlaybackMode(),
    ]);

    const items = await Promise.all(
      rows.map((r) => serializeAdminAdRow(r, todayIst))
    );

    const counts = {
      total: items.length,
      active: items.filter((a) => a.status === "ACTIVE").length,
      scheduled: items.filter((a) => a.status === "SCHEDULED").length,
      expired: items.filter((a) => a.status === "EXPIRED").length,
      inactive: items.filter((a) => a.status === "INACTIVE").length,
    };

    return NextResponse.json(
      {
        advertisements: items,
        playbackMode,
        maxVideoBytes,
        counts,
        todayIst,
        migration0008Applied: true,
        storageConfigured,
        ready: storageConfigured,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Admin Advertisements GET] Error:", error);
    const safe = extractSafeAdDbError(error);
    return NextResponse.json({ error: safe.message }, { status: 500 });
  }
}

/**
 * POST /api/admin/advertisements
 * Admin-only creation of a new Image or Video advertisement.
 * Accepts either:
 *   - multipart/form-data with `media` or `image` file (direct upload)
 *   - multipart/form-data OR application/json with `uploadedStoragePath` (signed upload flow for larger MP4/WebM videos)
 */
export async function POST(req: NextRequest) {
  const admin = requireAdmin(req);
  if (!admin) {
    return NextResponse.json(
      { error: "Unauthorized: Administrator access required." },
      { status: 401 }
    );
  }

  const migration0008Applied = await hasAdvertisementsTable();
  if (!migration0008Applied) {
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
          "Supabase private Storage is not configured in this environment. Configure NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.",
      },
      { status: 503 }
    );
  }

  let uploadedStorage: { bucket: string; path: string } | null = null;

  try {
    const contentType = (req.headers.get("content-type") || "").toLowerCase();
    let title = "";
    let description = "";
    let rawDestUrl: unknown = "";
    let rawDisplayDur: unknown = AD_DEFAULT_DISPLAY_DURATION_SECONDS;
    let rawStartDate = "";
    let rawCampaignDays: unknown = 7;
    let rawDisplayOrder: unknown = null;
    let isActive = true;
    let uploadedStoragePath = "";
    let uploadedOriginalFilename: string | null = null;
    let hintWidth: number | null = null;
    let hintHeight: number | null = null;
    let directFile: File | null = null;

    if (contentType.includes("application/json")) {
      const body = await req.json();
      title = String(body.title || "").trim();
      description = String(body.description || "").trim();
      rawDestUrl = body.destinationUrl;
      rawDisplayDur =
        body.displayDurationSeconds ?? AD_DEFAULT_DISPLAY_DURATION_SECONDS;
      rawStartDate = String(body.campaignStartDate || "").trim();
      rawCampaignDays = body.campaignDurationDays;
      rawDisplayOrder = body.displayOrder;
      isActive = parseBooleanInput(body.isActive, true);
      uploadedStoragePath = String(body.uploadedStoragePath || "").trim();
      uploadedOriginalFilename = body.uploadedOriginalFilename
        ? String(body.uploadedOriginalFilename)
        : null;
      hintWidth = parsePositiveInt(body.mediaWidth);
      hintHeight = parsePositiveInt(body.mediaHeight);
    } else {
      const formData = await req.formData();
      const maybeFile = formData.get("media") || formData.get("image");
      if (maybeFile instanceof File && maybeFile.size > 0) {
        directFile = maybeFile;
      }
      title = String(formData.get("title") || "").trim();
      description = String(formData.get("description") || "").trim();
      rawDestUrl = formData.get("destinationUrl");
      rawDisplayDur =
        formData.get("displayDurationSeconds") ??
        AD_DEFAULT_DISPLAY_DURATION_SECONDS;
      rawStartDate = String(formData.get("campaignStartDate") || "").trim();
      rawCampaignDays = formData.get("campaignDurationDays");
      rawDisplayOrder = formData.get("displayOrder");
      isActive = parseBooleanInput(formData.get("isActive"), true);
      uploadedStoragePath = String(
        formData.get("uploadedStoragePath") || ""
      ).trim();
      uploadedOriginalFilename = formData.get("uploadedOriginalFilename")
        ? String(formData.get("uploadedOriginalFilename"))
        : null;
      hintWidth = parsePositiveInt(formData.get("mediaWidth"));
      hintHeight = parsePositiveInt(formData.get("mediaHeight"));
    }

    if (!title || title.length > 120) {
      if (uploadedStoragePath && SAFE_AD_STORAGE_PATH_RE.test(uploadedStoragePath)) {
        await deleteAdvertisementFromPrivateStorage(uploadedStoragePath);
      }
      return NextResponse.json(
        { error: "Advertisement Title is required (1 to 120 characters)." },
        { status: 400 }
      );
    }
    if (description.length > 400) {
      if (uploadedStoragePath && SAFE_AD_STORAGE_PATH_RE.test(uploadedStoragePath)) {
        await deleteAdvertisementFromPrivateStorage(uploadedStoragePath);
      }
      return NextResponse.json(
        { error: "Advertisement Description must be 400 characters or fewer." },
        { status: 400 }
      );
    }

    const urlCheck = validateDestinationUrl(rawDestUrl);
    if (!urlCheck.ok) {
      if (uploadedStoragePath && SAFE_AD_STORAGE_PATH_RE.test(uploadedStoragePath)) {
        await deleteAdvertisementFromPrivateStorage(uploadedStoragePath);
      }
      return NextResponse.json({ error: urlCheck.error }, { status: 400 });
    }

    const displayDurCheck = validateDisplayDurationSeconds(rawDisplayDur);
    if (!displayDurCheck.ok) {
      if (uploadedStoragePath && SAFE_AD_STORAGE_PATH_RE.test(uploadedStoragePath)) {
        await deleteAdvertisementFromPrivateStorage(uploadedStoragePath);
      }
      return NextResponse.json(
        { error: displayDurCheck.error },
        { status: 400 }
      );
    }

    const todayIst = getTodayIstDateString();
    const campaignStartDate = rawStartDate || todayIst;
    if (!isValidIstDateString(campaignStartDate)) {
      if (uploadedStoragePath && SAFE_AD_STORAGE_PATH_RE.test(uploadedStoragePath)) {
        await deleteAdvertisementFromPrivateStorage(uploadedStoragePath);
      }
      return NextResponse.json(
        { error: "Campaign Start Date must be a valid YYYY-MM-DD date." },
        { status: 400 }
      );
    }

    const campaignDurCheck = validateCampaignDurationDays(rawCampaignDays);
    if (!campaignDurCheck.ok) {
      if (uploadedStoragePath && SAFE_AD_STORAGE_PATH_RE.test(uploadedStoragePath)) {
        await deleteAdvertisementFromPrivateStorage(uploadedStoragePath);
      }
      return NextResponse.json(
        { error: campaignDurCheck.error },
        { status: 400 }
      );
    }

    let verifiedMedia: VerifiedUploadedMedia;

    if (uploadedStoragePath) {
      const check = await verifyPreUploadedStorageMedia({
        storagePath: uploadedStoragePath,
        originalFilename: uploadedOriginalFilename,
        hintWidth,
        hintHeight,
      });
      if (!check.ok) {
        return NextResponse.json(
          { error: check.error },
          { status: check.status }
        );
      }
      verifiedMedia = check.media;
      uploadedStorage = {
        bucket: verifiedMedia.bucket,
        path: verifiedMedia.path,
      };
    } else if (directFile) {
      const bytes = new Uint8Array(await directFile.arrayBuffer());
      const check = validateAdvertisementMediaBytes(bytes, bytes.length);
      if (!check.valid || !check.mimeType || !check.ext || !check.mediaType) {
        return NextResponse.json(
          {
            error:
              check.error ||
              "Invalid media file. Upload a valid Image (JPG, PNG, WebP) or Video (MP4, WebM).",
          },
          { status: 400 }
        );
      }
      const stored = await uploadAdvertisementImageToPrivateStorage({
        bytes,
        mimeType: check.mimeType,
        ext: check.ext,
      });
      uploadedStorage = { bucket: stored.bucket, path: stored.path };
      verifiedMedia = {
        bucket: stored.bucket,
        path: stored.path,
        mediaType: check.mediaType,
        mimeType: stored.mimeType,
        sizeBytes: stored.sizeBytes,
        width: check.width ?? hintWidth,
        height: check.height ?? hintHeight,
        originalFilename: String(directFile.name || "").slice(0, 200) || null,
      };
    } else {
      return NextResponse.json(
        {
          error:
            "Advertisement media is required (Image: JPG/JPEG/PNG/WebP up to 5 MB, or Video: MP4/WebM).",
        },
        { status: 400 }
      );
    }

    let displayOrder = parsePositiveInt(rawDisplayOrder);
    if (displayOrder === null) {
      const [maxRow] = await db
        .select({
          maxOrder: sql<number>`COALESCE(MAX(${advertisements.displayOrder}), 0)`,
        })
        .from(advertisements);
      displayOrder = Number(maxRow?.maxOrder ?? 0) + 1;
    }

    const schedule = computeCampaignSchedule({
      campaignStartDate,
      campaignDurationDays: campaignDurCheck.value,
      isActive,
      todayIst,
    });

    const nowIst = getNowIST();

    const [created] = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(advertisements)
        .values({
          title,
          description,
          mediaType: verifiedMedia.mediaType,
          storageBucket: verifiedMedia.bucket,
          storagePath: verifiedMedia.path,
          mimeType: verifiedMedia.mimeType,
          fileSizeBytes: verifiedMedia.sizeBytes,
          originalFilename: verifiedMedia.originalFilename,
          imageWidth: verifiedMedia.width,
          imageHeight: verifiedMedia.height,
          destinationUrl: urlCheck.value,
          displayDurationSeconds: displayDurCheck.value,
          campaignStartDate: schedule.campaignStartDate,
          campaignDurationDays: schedule.campaignDurationDays,
          expiryDate: schedule.expiryDate,
          expiryAt: buildIstMidnightDate(schedule.expiryDate),
          displayOrder,
          isActive,
          createdBy: admin.identifier,
          updatedBy: admin.identifier,
        })
        .returning();

      await tx.insert(auditLogs).values({
        actorRole: "ADMIN",
        actorIdentifier: admin.identifier,
        actionType: "ADVERTISEMENT_CREATED",
        targetEntity: "advertisements",
        targetIdentifier: String(inserted[0].id),
        afterSnapshot: JSON.stringify({
          title,
          mediaType: verifiedMedia.mediaType,
          mimeType: verifiedMedia.mimeType,
          displayDurationSeconds: displayDurCheck.value,
          campaignStartDate: schedule.campaignStartDate,
          campaignDurationDays: schedule.campaignDurationDays,
          expiryDate: schedule.expiryDate,
          displayOrder,
          isActive,
        }),
        timestampIst: nowIst.isoIst,
      });

      return inserted;
    });

    const item = await serializeAdminAdRow(created, todayIst);

    return NextResponse.json(
      {
        success: true,
        advertisement: item,
        message: `${
          verifiedMedia.mediaType === "VIDEO" ? "Video" : "Image"
        } advertisement "${title}" created successfully.`,
      },
      { status: 201 }
    );
  } catch (error) {
    if (uploadedStorage) {
      await deleteAdvertisementFromPrivateStorage(
        uploadedStorage.path,
        uploadedStorage.bucket
      );
    }
    console.error("[Admin Advertisements POST] Error:", error);
    const safe = extractSafeAdDbError(error);
    return NextResponse.json({ error: safe.message }, { status: 500 });
  }
}

/**
 * PATCH /api/admin/advertisements
 * Supports:
 *   - JSON quick actions: UPDATE_PLAYBACK_MODE, TOGGLE_ACTIVE, MOVE, REORDER, or metadata/signed-upload edit
 *   - multipart/form-data full edit (supports optional image/video replacement)
 */
export async function PATCH(req: NextRequest) {
  const admin = requireAdmin(req);
  if (!admin) {
    return NextResponse.json(
      { error: "Unauthorized: Administrator access required." },
      { status: 401 }
    );
  }

  const migration0008Applied = await hasAdvertisementsTable();
  if (!migration0008Applied) {
    return NextResponse.json(
      {
        error:
          "Advertisement database table is not initialized yet. Apply additive migration 0008_login_advertisements.sql first.",
      },
      { status: 503 }
    );
  }

  const contentType = (req.headers.get("content-type") || "").toLowerCase();
  const todayIst = getTodayIstDateString();
  const nowIst = getNowIST();

  // ---------------------------------------------------------------------------
  // Branch 1: JSON payload (Playback Mode, Toggle, Move, Reorder, or Edit with optional uploadedStoragePath)
  // ---------------------------------------------------------------------------
  if (contentType.includes("application/json")) {
    let newUploadedStorage: { bucket: string; path: string } | null = null;
    try {
      const body = await req.json();
      const action = String(body.action || "").toUpperCase();

      if (action === "UPDATE_PLAYBACK_MODE") {
        if (!isValidAdvertisementPlaybackMode(body.playbackMode)) {
          return NextResponse.json(
            {
              error:
                "Invalid Advertisement Playback Mode. Allowed values are LOOP or NO_LOOP.",
            },
            { status: 400 }
          );
        }
        const previousMode = await getAdvertisementPlaybackMode();
        const nextMode = normalizeAdvertisementPlaybackMode(body.playbackMode);
        const savedMode = await saveAdvertisementPlaybackMode(
          nextMode,
          admin.identifier
        );

        await db.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: admin.identifier,
          actionType: "ADVERTISEMENT_PLAYBACK_MODE_UPDATED",
          targetEntity: "advertisement_settings",
          targetIdentifier: "1",
          beforeSnapshot: JSON.stringify({ playbackMode: previousMode }),
          afterSnapshot: JSON.stringify({ playbackMode: savedMode }),
          timestampIst: nowIst.isoIst,
        });

        return NextResponse.json({
          success: true,
          playbackMode: savedMode,
          message:
            savedMode === "LOOP"
              ? "Advertisement Playback Mode saved: LOOP (repeats continuously until manually closed)."
              : "Advertisement Playback Mode saved: NO LOOP (plays once and stops after final ad).",
        });
      }

      if (action === "TOGGLE_ACTIVE") {
        const id = parsePositiveInt(body.id);
        if (!id) {
          return NextResponse.json(
            { error: "Valid advertisement id is required." },
            { status: 400 }
          );
        }
        const nextActive = parseBooleanInput(body.isActive, true);
        const [existing] = await db
          .select()
          .from(advertisements)
          .where(eq(advertisements.id, id))
          .limit(1);

        if (!existing) {
          return NextResponse.json(
            { error: "Advertisement not found." },
            { status: 404 }
          );
        }

        const [updated] = await db.transaction(async (tx) => {
          const res = await tx
            .update(advertisements)
            .set({
              isActive: nextActive,
              updatedBy: admin.identifier,
              updatedAt: new Date(),
            })
            .where(eq(advertisements.id, id))
            .returning();

          await tx.insert(auditLogs).values({
            actorRole: "ADMIN",
            actorIdentifier: admin.identifier,
            actionType: nextActive
              ? "ADVERTISEMENT_ACTIVATED"
              : "ADVERTISEMENT_DEACTIVATED",
            targetEntity: "advertisements",
            targetIdentifier: String(id),
            beforeSnapshot: JSON.stringify({ isActive: existing.isActive }),
            afterSnapshot: JSON.stringify({ isActive: nextActive }),
            timestampIst: nowIst.isoIst,
          });

          return res;
        });

        const item = await serializeAdminAdRow(updated, todayIst);
        return NextResponse.json({
          success: true,
          advertisement: item,
          message: nextActive
            ? `Advertisement "${updated.title}" activated.`
            : `Advertisement "${updated.title}" deactivated.`,
        });
      }

      if (action === "MOVE") {
        const id = parsePositiveInt(body.id);
        const direction = String(body.direction || "").toUpperCase();
        if (!id || (direction !== "UP" && direction !== "DOWN")) {
          return NextResponse.json(
            { error: "Provide valid advertisement id and direction (UP or DOWN)." },
            { status: 400 }
          );
        }

        const ordered = await db
          .select({ id: advertisements.id, displayOrder: advertisements.displayOrder })
          .from(advertisements)
          .orderBy(asc(advertisements.displayOrder), asc(advertisements.id));

        const idx = ordered.findIndex((a) => a.id === id);
        if (idx === -1) {
          return NextResponse.json(
            { error: "Advertisement not found." },
            { status: 404 }
          );
        }

        const swapIdx = direction === "UP" ? idx - 1 : idx + 1;
        if (swapIdx < 0 || swapIdx >= ordered.length) {
          return NextResponse.json({
            success: true,
            message: "Advertisement is already at the boundary of the display order.",
          });
        }

        const nextOrderIds = ordered.map((a) => a.id);
        [nextOrderIds[idx], nextOrderIds[swapIdx]] = [
          nextOrderIds[swapIdx],
          nextOrderIds[idx],
        ];

        await db.transaction(async (tx) => {
          for (let i = 0; i < nextOrderIds.length; i++) {
            await tx
              .update(advertisements)
              .set({
                displayOrder: i + 1,
                updatedBy: admin.identifier,
                updatedAt: new Date(),
              })
              .where(eq(advertisements.id, nextOrderIds[i]));
          }

          await tx.insert(auditLogs).values({
            actorRole: "ADMIN",
            actorIdentifier: admin.identifier,
            actionType: "ADVERTISEMENT_REORDERED",
            targetEntity: "advertisements",
            targetIdentifier: String(id),
            afterSnapshot: JSON.stringify({ direction, orderedIds: nextOrderIds }),
            timestampIst: nowIst.isoIst,
          });
        });

        return NextResponse.json({
          success: true,
          orderedIds: nextOrderIds,
          message: "Advertisement display order updated.",
        });
      }

      if (action === "REORDER") {
        const rawIds = Array.isArray(body.orderedIds) ? body.orderedIds : [];
        const orderedIds = rawIds
          .map((x: unknown) => parsePositiveInt(x))
          .filter((n: number | null): n is number => n !== null);
        if (orderedIds.length === 0) {
          return NextResponse.json(
            { error: "orderedIds array is required." },
            { status: 400 }
          );
        }

        await db.transaction(async (tx) => {
          for (let i = 0; i < orderedIds.length; i++) {
            await tx
              .update(advertisements)
              .set({
                displayOrder: i + 1,
                updatedBy: admin.identifier,
                updatedAt: new Date(),
              })
              .where(eq(advertisements.id, orderedIds[i]));
          }
          await tx.insert(auditLogs).values({
            actorRole: "ADMIN",
            actorIdentifier: admin.identifier,
            actionType: "ADVERTISEMENT_REORDERED",
            targetEntity: "advertisements",
            targetIdentifier: orderedIds.join(","),
            afterSnapshot: JSON.stringify({ orderedIds }),
            timestampIst: nowIst.isoIst,
          });
        });

        return NextResponse.json({
          success: true,
          orderedIds,
          message: "Advertisement display order saved.",
        });
      }

      // Direct JSON edit (metadata + optional signed-upload media replacement)
      const id = parsePositiveInt(body.id);
      if (!id) {
        return NextResponse.json(
          { error: "Valid advertisement id is required." },
          { status: 400 }
        );
      }

      const [existing] = await db
        .select()
        .from(advertisements)
        .where(eq(advertisements.id, id))
        .limit(1);
      if (!existing) {
        return NextResponse.json(
          { error: "Advertisement not found." },
          { status: 404 }
        );
      }

      const title =
        body.title !== undefined
          ? String(body.title).trim()
          : existing.title;
      const description =
        body.description !== undefined
          ? String(body.description).trim()
          : existing.description;
      if (!title || title.length > 120) {
        return NextResponse.json(
          { error: "Advertisement Title must be 1 to 120 characters." },
          { status: 400 }
        );
      }
      if (description.length > 400) {
        return NextResponse.json(
          { error: "Advertisement Description must be 400 characters or fewer." },
          { status: 400 }
        );
      }

      const urlCheck =
        body.destinationUrl !== undefined
          ? validateDestinationUrl(body.destinationUrl)
          : { ok: true, value: existing.destinationUrl };
      if (!urlCheck.ok) {
        return NextResponse.json({ error: urlCheck.error }, { status: 400 });
      }

      const displayDurCheck =
        body.displayDurationSeconds !== undefined
          ? validateDisplayDurationSeconds(body.displayDurationSeconds)
          : { ok: true, value: existing.displayDurationSeconds };
      if (!displayDurCheck.ok) {
        return NextResponse.json(
          { error: displayDurCheck.error },
          { status: 400 }
        );
      }

      const campaignStartDate =
        body.campaignStartDate !== undefined
          ? String(body.campaignStartDate).trim()
          : existing.campaignStartDate;
      if (!isValidIstDateString(campaignStartDate)) {
        return NextResponse.json(
          { error: "Campaign Start Date must be a valid YYYY-MM-DD date." },
          { status: 400 }
        );
      }

      const campaignDurCheck =
        body.campaignDurationDays !== undefined
          ? validateCampaignDurationDays(body.campaignDurationDays)
          : { ok: true, value: existing.campaignDurationDays };
      if (!campaignDurCheck.ok) {
        return NextResponse.json(
          { error: campaignDurCheck.error },
          { status: 400 }
        );
      }

      const displayOrder =
        body.displayOrder !== undefined
          ? parsePositiveInt(body.displayOrder) ?? existing.displayOrder
          : existing.displayOrder;
      const isActive = parseBooleanInput(body.isActive, existing.isActive);

      const schedule = computeCampaignSchedule({
        campaignStartDate,
        campaignDurationDays: campaignDurCheck.value,
        isActive,
        todayIst,
      });

      let nextMediaType = inferAdvertisementMediaType(
        existing.mimeType,
        existing.mediaType
      );
      let nextStorageBucket = existing.storageBucket;
      let nextStoragePath = existing.storagePath;
      let nextMimeType = existing.mimeType;
      let nextFileSizeBytes = existing.fileSizeBytes;
      let nextOriginalFilename = existing.originalFilename;
      let nextImageWidth = existing.imageWidth;
      let nextImageHeight = existing.imageHeight;
      let oldPathToDelete: { bucket: string; path: string } | null = null;

      const uploadedStoragePath = String(body.uploadedStoragePath || "").trim();
      if (uploadedStoragePath) {
        const check = await verifyPreUploadedStorageMedia({
          storagePath: uploadedStoragePath,
          originalFilename: body.uploadedOriginalFilename
            ? String(body.uploadedOriginalFilename)
            : null,
          hintWidth: parsePositiveInt(body.mediaWidth),
          hintHeight: parsePositiveInt(body.mediaHeight),
        });
        if (!check.ok) {
          return NextResponse.json(
            { error: check.error },
            { status: check.status }
          );
        }
        newUploadedStorage = {
          bucket: check.media.bucket,
          path: check.media.path,
        };
        oldPathToDelete = {
          bucket: existing.storageBucket,
          path: existing.storagePath,
        };
        nextMediaType = check.media.mediaType;
        nextStorageBucket = check.media.bucket;
        nextStoragePath = check.media.path;
        nextMimeType = check.media.mimeType;
        nextFileSizeBytes = check.media.sizeBytes;
        nextOriginalFilename = check.media.originalFilename;
        nextImageWidth = check.media.width;
        nextImageHeight = check.media.height;
      }

      const [updated] = await db.transaction(async (tx) => {
        const res = await tx
          .update(advertisements)
          .set({
            title,
            description,
            mediaType: nextMediaType,
            storageBucket: nextStorageBucket,
            storagePath: nextStoragePath,
            mimeType: nextMimeType,
            fileSizeBytes: nextFileSizeBytes,
            originalFilename: nextOriginalFilename,
            imageWidth: nextImageWidth,
            imageHeight: nextImageHeight,
            destinationUrl: urlCheck.value,
            displayDurationSeconds: displayDurCheck.value,
            campaignStartDate: schedule.campaignStartDate,
            campaignDurationDays: schedule.campaignDurationDays,
            expiryDate: schedule.expiryDate,
            expiryAt: buildIstMidnightDate(schedule.expiryDate),
            displayOrder,
            isActive,
            updatedBy: admin.identifier,
            updatedAt: new Date(),
          })
          .where(eq(advertisements.id, id))
          .returning();

        await tx.insert(auditLogs).values({
          actorRole: "ADMIN",
          actorIdentifier: admin.identifier,
          actionType: "ADVERTISEMENT_UPDATED",
          targetEntity: "advertisements",
          targetIdentifier: String(id),
          afterSnapshot: JSON.stringify({
            title,
            mediaType: nextMediaType,
            replacedMedia: Boolean(oldPathToDelete),
            displayDurationSeconds: displayDurCheck.value,
            campaignStartDate: schedule.campaignStartDate,
            campaignDurationDays: schedule.campaignDurationDays,
            expiryDate: schedule.expiryDate,
            displayOrder,
            isActive,
          }),
          timestampIst: nowIst.isoIst,
        });

        return res;
      });

      if (oldPathToDelete) {
        await deleteAdvertisementFromPrivateStorage(
          oldPathToDelete.path,
          oldPathToDelete.bucket
        );
      }

      const item = await serializeAdminAdRow(updated, todayIst);
      return NextResponse.json({
        success: true,
        advertisement: item,
        message: `Advertisement "${updated.title}" updated.`,
      });
    } catch (error) {
      if (newUploadedStorage) {
        await deleteAdvertisementFromPrivateStorage(
          newUploadedStorage.path,
          newUploadedStorage.bucket
        );
      }
      console.error("[Admin Advertisements PATCH JSON] Error:", error);
      const safe = extractSafeAdDbError(error);
      return NextResponse.json({ error: safe.message }, { status: 500 });
    }
  }

  // ---------------------------------------------------------------------------
  // Branch 2: multipart/form-data edit (optional image/video file replacement)
  // ---------------------------------------------------------------------------
  let newUploadedStorage: { bucket: string; path: string } | null = null;

  try {
    const formData = await req.formData();
    const id = parsePositiveInt(formData.get("id"));
    if (!id) {
      return NextResponse.json(
        { error: "Valid advertisement id is required." },
        { status: 400 }
      );
    }

    const [existing] = await db
      .select()
      .from(advertisements)
      .where(eq(advertisements.id, id))
      .limit(1);

    if (!existing) {
      return NextResponse.json(
        { error: "Advertisement not found." },
        { status: 404 }
      );
    }

    const title = String(formData.get("title") ?? existing.title).trim();
    const description = String(
      formData.get("description") ?? existing.description
    ).trim();
    if (!title || title.length > 120) {
      return NextResponse.json(
        { error: "Advertisement Title is required (1 to 120 characters)." },
        { status: 400 }
      );
    }
    if (description.length > 400) {
      return NextResponse.json(
        { error: "Advertisement Description must be 400 characters or fewer." },
        { status: 400 }
      );
    }

    const urlCheck = validateDestinationUrl(
      formData.has("destinationUrl")
        ? formData.get("destinationUrl")
        : existing.destinationUrl
    );
    if (!urlCheck.ok) {
      return NextResponse.json({ error: urlCheck.error }, { status: 400 });
    }

    const displayDurCheck = validateDisplayDurationSeconds(
      formData.get("displayDurationSeconds") ?? existing.displayDurationSeconds
    );
    if (!displayDurCheck.ok) {
      return NextResponse.json(
        { error: displayDurCheck.error },
        { status: 400 }
      );
    }

    const campaignStartDate = String(
      formData.get("campaignStartDate") ?? existing.campaignStartDate
    ).trim();
    if (!isValidIstDateString(campaignStartDate)) {
      return NextResponse.json(
        { error: "Campaign Start Date must be a valid YYYY-MM-DD date." },
        { status: 400 }
      );
    }

    const campaignDurCheck = validateCampaignDurationDays(
      formData.get("campaignDurationDays") ?? existing.campaignDurationDays
    );
    if (!campaignDurCheck.ok) {
      return NextResponse.json(
        { error: campaignDurCheck.error },
        { status: 400 }
      );
    }

    const displayOrder =
      parsePositiveInt(formData.get("displayOrder")) ?? existing.displayOrder;
    const isActive = parseBooleanInput(
      formData.get("isActive"),
      existing.isActive
    );

    const schedule = computeCampaignSchedule({
      campaignStartDate,
      campaignDurationDays: campaignDurCheck.value,
      isActive,
      todayIst,
    });

    const maybeFile = formData.get("media") || formData.get("image");
    const uploadedStoragePath = String(
      formData.get("uploadedStoragePath") || ""
    ).trim();

    let nextMediaType = inferAdvertisementMediaType(
      existing.mimeType,
      existing.mediaType
    );
    let nextStorageBucket = existing.storageBucket;
    let nextStoragePath = existing.storagePath;
    let nextMimeType = existing.mimeType;
    let nextFileSizeBytes = existing.fileSizeBytes;
    let nextOriginalFilename = existing.originalFilename;
    let nextImageWidth = existing.imageWidth;
    let nextImageHeight = existing.imageHeight;
    let oldPathToDelete: { bucket: string; path: string } | null = null;

    if (uploadedStoragePath) {
      const check = await verifyPreUploadedStorageMedia({
        storagePath: uploadedStoragePath,
        originalFilename: formData.get("uploadedOriginalFilename")
          ? String(formData.get("uploadedOriginalFilename"))
          : null,
        hintWidth: parsePositiveInt(formData.get("mediaWidth")),
        hintHeight: parsePositiveInt(formData.get("mediaHeight")),
      });
      if (!check.ok) {
        return NextResponse.json(
          { error: check.error },
          { status: check.status }
        );
      }
      newUploadedStorage = {
        bucket: check.media.bucket,
        path: check.media.path,
      };
      oldPathToDelete = {
        bucket: existing.storageBucket,
        path: existing.storagePath,
      };
      nextMediaType = check.media.mediaType;
      nextStorageBucket = check.media.bucket;
      nextStoragePath = check.media.path;
      nextMimeType = check.media.mimeType;
      nextFileSizeBytes = check.media.sizeBytes;
      nextOriginalFilename = check.media.originalFilename;
      nextImageWidth = check.media.width;
      nextImageHeight = check.media.height;
    } else if (maybeFile instanceof File && maybeFile.size > 0) {
      if (!isSupabaseStorageConfigured()) {
        return NextResponse.json(
          { error: "Supabase private Storage is not configured." },
          { status: 503 }
        );
      }
      const bytes = new Uint8Array(await maybeFile.arrayBuffer());
      const check = validateAdvertisementMediaBytes(bytes, bytes.length);
      if (!check.valid || !check.mimeType || !check.ext || !check.mediaType) {
        return NextResponse.json(
          { error: check.error || "Invalid advertisement media file." },
          { status: 400 }
        );
      }

      const stored = await uploadAdvertisementImageToPrivateStorage({
        bytes,
        mimeType: check.mimeType,
        ext: check.ext,
      });
      newUploadedStorage = { bucket: stored.bucket, path: stored.path };
      oldPathToDelete = {
        bucket: existing.storageBucket,
        path: existing.storagePath,
      };
      nextMediaType = check.mediaType;
      nextStorageBucket = stored.bucket;
      nextStoragePath = stored.path;
      nextMimeType = stored.mimeType;
      nextFileSizeBytes = stored.sizeBytes;
      nextOriginalFilename =
        String(maybeFile.name || "").slice(0, 200) || null;
      nextImageWidth = check.width ?? null;
      nextImageHeight = check.height ?? null;
    }

    const [updated] = await db.transaction(async (tx) => {
      const res = await tx
        .update(advertisements)
        .set({
          title,
          description,
          mediaType: nextMediaType,
          storageBucket: nextStorageBucket,
          storagePath: nextStoragePath,
          mimeType: nextMimeType,
          fileSizeBytes: nextFileSizeBytes,
          originalFilename: nextOriginalFilename,
          imageWidth: nextImageWidth,
          imageHeight: nextImageHeight,
          destinationUrl: urlCheck.value,
          displayDurationSeconds: displayDurCheck.value,
          campaignStartDate: schedule.campaignStartDate,
          campaignDurationDays: schedule.campaignDurationDays,
          expiryDate: schedule.expiryDate,
          expiryAt: buildIstMidnightDate(schedule.expiryDate),
          displayOrder,
          isActive,
          updatedBy: admin.identifier,
          updatedAt: new Date(),
        })
        .where(eq(advertisements.id, id))
        .returning();

      await tx.insert(auditLogs).values({
        actorRole: "ADMIN",
        actorIdentifier: admin.identifier,
        actionType: "ADVERTISEMENT_UPDATED",
        targetEntity: "advertisements",
        targetIdentifier: String(id),
        afterSnapshot: JSON.stringify({
          title,
          mediaType: nextMediaType,
          replacedMedia: Boolean(oldPathToDelete),
          displayDurationSeconds: displayDurCheck.value,
          campaignStartDate: schedule.campaignStartDate,
          campaignDurationDays: schedule.campaignDurationDays,
          expiryDate: schedule.expiryDate,
          displayOrder,
          isActive,
        }),
        timestampIst: nowIst.isoIst,
      });

      return res;
    });

    if (oldPathToDelete) {
      await deleteAdvertisementFromPrivateStorage(
        oldPathToDelete.path,
        oldPathToDelete.bucket
      );
    }

    const item = await serializeAdminAdRow(updated, todayIst);
    return NextResponse.json({
      success: true,
      advertisement: item,
      message: `Advertisement "${updated.title}" updated successfully.`,
    });
  } catch (error) {
    if (newUploadedStorage) {
      await deleteAdvertisementFromPrivateStorage(
        newUploadedStorage.path,
        newUploadedStorage.bucket
      );
    }
    console.error("[Admin Advertisements PATCH Form] Error:", error);
    const safe = extractSafeAdDbError(error);
    return NextResponse.json({ error: safe.message }, { status: 500 });
  }
}

/**
 * DELETE /api/admin/advertisements?id=123
 * Admin-only deletion of an advertisement and best-effort private Storage cleanup.
 */
export async function DELETE(req: NextRequest) {
  const admin = requireAdmin(req);
  if (!admin) {
    return NextResponse.json(
      { error: "Unauthorized: Administrator access required." },
      { status: 401 }
    );
  }

  const migration0008Applied = await hasAdvertisementsTable();
  if (!migration0008Applied) {
    return NextResponse.json(
      { error: "Advertisement table is not initialized yet." },
      { status: 503 }
    );
  }

  try {
    const { searchParams } = new URL(req.url);
    let id = parsePositiveInt(searchParams.get("id"));
    if (!id) {
      const body = await req.json().catch(() => ({}));
      id = parsePositiveInt(body.id);
    }

    if (!id) {
      return NextResponse.json(
        { error: "Valid advertisement id is required." },
        { status: 400 }
      );
    }

    const [existing] = await db
      .select()
      .from(advertisements)
      .where(eq(advertisements.id, id))
      .limit(1);

    if (!existing) {
      return NextResponse.json(
        { error: "Advertisement not found." },
        { status: 404 }
      );
    }

    const nowIst = getNowIST();

    await db.transaction(async (tx) => {
      await tx.delete(advertisements).where(eq(advertisements.id, id));
      await tx.insert(auditLogs).values({
        actorRole: "ADMIN",
        actorIdentifier: admin.identifier,
        actionType: "ADVERTISEMENT_DELETED",
        targetEntity: "advertisements",
        targetIdentifier: String(id),
        beforeSnapshot: JSON.stringify({
          title: existing.title,
          mediaType: existing.mediaType,
          campaignStartDate: existing.campaignStartDate,
          expiryDate: existing.expiryDate,
        }),
        timestampIst: nowIst.isoIst,
      });
    });

    await deleteAdvertisementFromPrivateStorage(
      existing.storagePath,
      existing.storageBucket
    );

    return NextResponse.json({
      success: true,
      deletedId: id,
      message: `Advertisement "${existing.title}" deleted.`,
    });
  } catch (error) {
    console.error("[Admin Advertisements DELETE] Error:", error);
    const safe = extractSafeAdDbError(error);
    return NextResponse.json({ error: safe.message }, { status: 500 });
  }
}
