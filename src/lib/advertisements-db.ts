/**
 * Server-only database helpers for `public.advertisements` and
 * `public.advertisement_settings` with safe pre-0008 migration detection so
 * environments where migration `0008_login_advertisements.sql` has not yet been
 * applied never crash with PostgreSQL `42P01`.
 */

import { eq } from "drizzle-orm";
import { db, getPool } from "@/db";
import { advertisementSettings } from "@/db/schema";
import {
  AD_DEFAULT_PLAYBACK_MODE,
  normalizeAdvertisementPlaybackMode,
  type AdvertisementPlaybackMode,
} from "@/lib/advertisements";

const SCHEMA_CACHE_TTL_MS = 30_000;
let cachedTableReady: { value: boolean; checkedAt: number } | null = null;
let cachedSettingsReady: { value: boolean; checkedAt: number } | null = null;

export async function hasAdvertisementsTable(
  forceRefresh = false
): Promise<boolean> {
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedTableReady &&
    now - cachedTableReady.checkedAt < SCHEMA_CACHE_TTL_MS
  ) {
    return cachedTableReady.value;
  }

  try {
    const res = await getPool().query<{ exists_regclass: string | null }>(
      `SELECT to_regclass('public.advertisements')::text AS exists_regclass`
    );
    const ready = Boolean(res.rows[0]?.exists_regclass);
    cachedTableReady = { value: ready, checkedAt: now };
    return ready;
  } catch (err) {
    console.error("[Advertisements DB] Schema detection error:", err);
    return false;
  }
}

export async function hasAdvertisementSettingsTable(
  forceRefresh = false
): Promise<boolean> {
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedSettingsReady &&
    now - cachedSettingsReady.checkedAt < SCHEMA_CACHE_TTL_MS
  ) {
    return cachedSettingsReady.value;
  }

  try {
    const res = await getPool().query<{ exists_regclass: string | null }>(
      `SELECT to_regclass('public.advertisement_settings')::text AS exists_regclass`
    );
    const ready = Boolean(res.rows[0]?.exists_regclass);
    cachedSettingsReady = { value: ready, checkedAt: now };
    return ready;
  } catch (err) {
    console.error("[Advertisements DB] Settings schema detection error:", err);
    return false;
  }
}

/**
 * Reads the persisted global Advertisement Playback Mode (`LOOP` | `NO_LOOP`).
 * Defaults safely to `NO_LOOP` for existing installations or pre-migration DBs.
 */
export async function getAdvertisementPlaybackMode(): Promise<AdvertisementPlaybackMode> {
  try {
    const ready = await hasAdvertisementSettingsTable();
    if (!ready) return AD_DEFAULT_PLAYBACK_MODE;

    const [row] = await db
      .select({ playbackMode: advertisementSettings.playbackMode })
      .from(advertisementSettings)
      .where(eq(advertisementSettings.id, 1))
      .limit(1);

    if (!row) return AD_DEFAULT_PLAYBACK_MODE;
    return normalizeAdvertisementPlaybackMode(row.playbackMode);
  } catch (err) {
    console.error("[Advertisements DB] Playback mode read error:", err);
    return AD_DEFAULT_PLAYBACK_MODE;
  }
}

/**
 * Persists the global Advertisement Playback Mode (`LOOP` | `NO_LOOP`).
 */
export async function saveAdvertisementPlaybackMode(
  mode: AdvertisementPlaybackMode,
  adminIdentifier: string
): Promise<AdvertisementPlaybackMode> {
  const normalized = normalizeAdvertisementPlaybackMode(mode);
  const ready = await hasAdvertisementSettingsTable(true);
  if (!ready) {
    throw new Error(
      "Advertisement settings table is not initialized yet. Apply additive migration 0008_login_advertisements.sql first."
    );
  }

  await db
    .insert(advertisementSettings)
    .values({
      id: 1,
      playbackMode: normalized,
      updatedBy: adminIdentifier,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: advertisementSettings.id,
      set: {
        playbackMode: normalized,
        updatedBy: adminIdentifier,
        updatedAt: new Date(),
      },
    });

  return normalized;
}

export function extractSafeAdDbError(error: unknown): {
  code: string | null;
  message: string;
} {
  const e = error as { code?: string; cause?: { code?: string } } | null;
  const code = e?.code || e?.cause?.code || null;

  if (code === "42P01") {
    return {
      code,
      message:
        "Advertisement table is not initialized yet. Apply additive migration 0008_login_advertisements.sql first.",
    };
  }
  if (code === "23514") {
    return {
      code,
      message:
        "Invalid advertisement duration, playback mode, or display order value rejected by database constraint.",
    };
  }
  return {
    code,
    message: "Unable to process advertisement request due to a server error.",
  };
}
