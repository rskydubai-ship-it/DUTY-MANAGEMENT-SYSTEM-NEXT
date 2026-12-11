import { NextResponse } from "next/server";
import { and, asc, eq, gt, lte } from "drizzle-orm";
import { db } from "@/db";
import { advertisements } from "@/db/schema";
import {
  AD_DEFAULT_PLAYBACK_MODE,
  computeCampaignSchedule,
  getTodayIstDateString,
  inferAdvertisementMediaType,
  type PublicAdvertisementItem,
} from "@/lib/advertisements";
import {
  getAdvertisementPlaybackMode,
  hasAdvertisementsTable,
} from "@/lib/advertisements-db";
import {
  ADVERTISEMENTS_BUCKET,
  ADVERTISEMENTS_SIGNED_URL_TTL_SECONDS,
  createAdvertisementSignedUrl,
} from "@/lib/supabase";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

/**
 * Public read-only Login Screen advertisement feed.
 *
 * Strictly enforces campaign visibility & Asia/Kolkata midnight expiry on the server:
 *   - is_active = TRUE
 *   - campaign_start_date <= todayIst   (excludes Scheduled ads before start date)
 *   - expiry_date > todayIst            (excludes Expired ads at 12:00 AM IST on expiryDate)
 *   - expiry_at > NOW()                 (exact UTC instant double-check)
 * Ordered deterministically by `display_order ASC, id ASC`.
 */
export async function GET() {
  try {
    const todayIst = getTodayIstDateString();
    const tableReady = await hasAdvertisementsTable();

    if (!tableReady) {
      return NextResponse.json(
        {
          advertisements: [],
          playbackMode: AD_DEFAULT_PLAYBACK_MODE,
          serverDateIst: todayIst,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const now = new Date();
    const [rows, playbackMode] = await Promise.all([
      db
        .select()
        .from(advertisements)
        .where(
          and(
            eq(advertisements.isActive, true),
            lte(advertisements.campaignStartDate, todayIst),
            gt(advertisements.expiryDate, todayIst),
            gt(advertisements.expiryAt, now)
          )
        )
        .orderBy(asc(advertisements.displayOrder), asc(advertisements.id)),
      getAdvertisementPlaybackMode(),
    ]);

    const resolved = await Promise.all(
      rows.map(async (row): Promise<PublicAdvertisementItem | null> => {
        const schedule = computeCampaignSchedule({
          campaignStartDate: row.campaignStartDate,
          campaignDurationDays: row.campaignDurationDays,
          isActive: row.isActive,
          todayIst,
        });

        // Double-check live status in Asia/Kolkata
        if (!schedule.isLiveNow) {
          return null;
        }

        const signedUrl = await createAdvertisementSignedUrl(
          row.storagePath,
          row.storageBucket || ADVERTISEMENTS_BUCKET,
          ADVERTISEMENTS_SIGNED_URL_TTL_SECONDS
        );

        if (!signedUrl) {
          return null;
        }

        const mediaType = inferAdvertisementMediaType(
          row.mimeType,
          row.mediaType
        );

        return {
          id: row.id,
          title: row.title,
          description: row.description,
          mediaType,
          mimeType: row.mimeType,
          imageUrl: signedUrl,
          mediaUrl: signedUrl,
          imageWidth: row.imageWidth ?? null,
          imageHeight: row.imageHeight ?? null,
          destinationUrl: row.destinationUrl ?? null,
          displayDurationSeconds: row.displayDurationSeconds,
          displayOrder: row.displayOrder,
          campaignStartDate: schedule.campaignStartDate,
          campaignDurationDays: schedule.campaignDurationDays,
          expiryDate: schedule.expiryDate,
          remainingDays: schedule.remainingDays,
        };
      })
    );

    const activeAds = resolved.filter(
      (item): item is PublicAdvertisementItem => item !== null
    );

    return NextResponse.json(
      {
        advertisements: activeAds,
        playbackMode,
        serverDateIst: todayIst,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("[Public Advertisements GET] Error:", error);
    return NextResponse.json(
      {
        advertisements: [],
        playbackMode: AD_DEFAULT_PLAYBACK_MODE,
        serverDateIst: getTodayIstDateString(),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }
}
