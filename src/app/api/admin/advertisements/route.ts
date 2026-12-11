import { NextRequest, NextResponse } from "next/server";
import { asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { advertisements, auditLogs } from "@/db/schema";
import {
  AD_DEFAULT_DISPLAY_DURATION_SECONDS,
  AD_DEFAULT_PLAYBACK_MODE,
  buildIstMidnightDate,
  computeCampaignSchedule,
  getTodayIstDateString,
  isValidAdvertisementPlaybackMode,
  isValidIstDateString,
  normalizeAdvertisementPlaybackMode,
  validateAdvertisementImageBytes,
  validateCampaignDurationDays,
  validateDestinationUrl,
  validateDisplayDurationSeconds,
  type AdminAdvertisementItem,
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
  isSupabaseStorageConfigured,
  uploadAdvertisementImageToPrivateStorage,
} from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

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

  return {
    id: row.id,
    title: row.title,
    description: row.description,
    imageUrl: signedUrl || "",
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
    mimeType: row.mimeType,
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
 * Admin-only listing of all advertisements with computed IST campaign statuses.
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
    const [migration0008Applied, storageConfigured] = await Promise.all([
      hasAdvertisementsTable(true),
      Promise.resolve(isSupabaseStorageConfigured()),
    ]);

    if (!migration0008Applied) {
      return NextResponse.json(
        {
          advertisements: [],
          playbackMode: AD_DEFAULT_PLAYBACK_MODE,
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
 * Admin-only creation of a new advertisement (multipart/form-data with image upload).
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
    const formData = await req.formData();
    const imageFile = formData.get("image");
    const title = String(formData.get("title") || "").trim();
    const description = String(formData.get("description") || "").trim();
    const rawDestUrl = formData.get("destinationUrl");
    const rawDisplayDur =
      formData.get("displayDurationSeconds") ??
      AD_DEFAULT_DISPLAY_DURATION_SECONDS;
    const rawStartDate = String(formData.get("campaignStartDate") || "").trim();
    const rawCampaignDays = formData.get("campaignDurationDays");
    const rawDisplayOrder = formData.get("displayOrder");
    const isActive = parseBooleanInput(formData.get("isActive"), true);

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

    const urlCheck = validateDestinationUrl(rawDestUrl);
    if (!urlCheck.ok) {
      return NextResponse.json({ error: urlCheck.error }, { status: 400 });
    }

    const displayDurCheck = validateDisplayDurationSeconds(rawDisplayDur);
    if (!displayDurCheck.ok) {
      return NextResponse.json(
        { error: displayDurCheck.error },
        { status: 400 }
      );
    }

    const todayIst = getTodayIstDateString();
    const campaignStartDate = rawStartDate || todayIst;
    if (!isValidIstDateString(campaignStartDate)) {
      return NextResponse.json(
        { error: "Campaign Start Date must be a valid YYYY-MM-DD date." },
        { status: 400 }
      );
    }

    const campaignDurCheck = validateCampaignDurationDays(rawCampaignDays);
    if (!campaignDurCheck.ok) {
      return NextResponse.json(
        { error: campaignDurCheck.error },
        { status: 400 }
      );
    }

    if (!(imageFile instanceof File) || imageFile.size === 0) {
      return NextResponse.json(
        {
          error:
            "Advertisement image is required (JPG, JPEG, PNG, or WebP up to 5 MB).",
        },
        { status: 400 }
      );
    }

    const imageBytes = new Uint8Array(await imageFile.arrayBuffer());
    const imgCheck = validateAdvertisementImageBytes(imageBytes);
    if (!imgCheck.valid || !imgCheck.mimeType || !imgCheck.ext) {
      return NextResponse.json(
        { error: imgCheck.error || "Invalid advertisement image." },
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

    // 1. Upload validated image bytes to private `advertisements` bucket
    const stored = await uploadAdvertisementImageToPrivateStorage({
      bytes: imageBytes,
      mimeType: imgCheck.mimeType,
      ext: imgCheck.ext,
    });
    uploadedStorage = { bucket: stored.bucket, path: stored.path };

    const nowIst = getNowIST();

    // 2. Persist DB row + audit log atomically
    const [created] = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(advertisements)
        .values({
          title,
          description,
          storageBucket: stored.bucket,
          storagePath: stored.path,
          mimeType: stored.mimeType,
          fileSizeBytes: stored.sizeBytes,
          originalFilename: String(imageFile.name || "").slice(0, 200) || null,
          imageWidth: imgCheck.width ?? null,
          imageHeight: imgCheck.height ?? null,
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
        message: `Advertisement "${title}" created successfully.`,
      },
      { status: 201 }
    );
  } catch (error) {
    // Clean up orphaned Storage object if DB write failed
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
 *   - JSON quick actions: TOGGLE_ACTIVE, MOVE (UP/DOWN), REORDER (orderedIds[]), or metadata update
 *   - multipart/form-data full edit (with optional image replacement; preserves old image on failure)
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
  // Branch 1: JSON payload (TOGGLE_ACTIVE, MOVE, REORDER, or metadata edit)
  // ---------------------------------------------------------------------------
  if (contentType.includes("application/json")) {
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
              : "Advertisement Playback Mode saved: NO LOOP (plays once and auto-closes after final ad).",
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

      // Direct JSON metadata update (without image change)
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

      const [updated] = await db.transaction(async (tx) => {
        const res = await tx
          .update(advertisements)
          .set({
            title,
            description,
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

      const item = await serializeAdminAdRow(updated, todayIst);
      return NextResponse.json({
        success: true,
        advertisement: item,
        message: `Advertisement "${updated.title}" updated.`,
      });
    } catch (error) {
      console.error("[Admin Advertisements PATCH JSON] Error:", error);
      const safe = extractSafeAdDbError(error);
      return NextResponse.json({ error: safe.message }, { status: 500 });
    }
  }

  // ---------------------------------------------------------------------------
  // Branch 2: multipart/form-data edit (supports optional image replacement)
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

    // Optional image replacement
    const maybeImage = formData.get("image");
    let nextStorageBucket = existing.storageBucket;
    let nextStoragePath = existing.storagePath;
    let nextMimeType = existing.mimeType;
    let nextFileSizeBytes = existing.fileSizeBytes;
    let nextOriginalFilename = existing.originalFilename;
    let nextImageWidth = existing.imageWidth;
    let nextImageHeight = existing.imageHeight;
    let oldPathToDelete: { bucket: string; path: string } | null = null;

    if (maybeImage instanceof File && maybeImage.size > 0) {
      if (!isSupabaseStorageConfigured()) {
        return NextResponse.json(
          { error: "Supabase private Storage is not configured." },
          { status: 503 }
        );
      }
      const bytes = new Uint8Array(await maybeImage.arrayBuffer());
      const imgCheck = validateAdvertisementImageBytes(bytes);
      if (!imgCheck.valid || !imgCheck.mimeType || !imgCheck.ext) {
        return NextResponse.json(
          { error: imgCheck.error || "Invalid advertisement image." },
          { status: 400 }
        );
      }

      const stored = await uploadAdvertisementImageToPrivateStorage({
        bytes,
        mimeType: imgCheck.mimeType,
        ext: imgCheck.ext,
      });
      newUploadedStorage = { bucket: stored.bucket, path: stored.path };
      oldPathToDelete = {
        bucket: existing.storageBucket,
        path: existing.storagePath,
      };
      nextStorageBucket = stored.bucket;
      nextStoragePath = stored.path;
      nextMimeType = stored.mimeType;
      nextFileSizeBytes = stored.sizeBytes;
      nextOriginalFilename =
        String(maybeImage.name || "").slice(0, 200) || null;
      nextImageWidth = imgCheck.width ?? null;
      nextImageHeight = imgCheck.height ?? null;
    }

    const [updated] = await db.transaction(async (tx) => {
      const res = await tx
        .update(advertisements)
        .set({
          title,
          description,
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
          replacedImage: Boolean(oldPathToDelete),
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

    // Clean up superseded image ONLY after DB commit succeeded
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
    // Preserve previous image by cleaning up only the failed replacement object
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
