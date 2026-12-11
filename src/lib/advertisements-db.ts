/**
 * Server-only database helpers for `public.advertisements` with safe pre-0008
 * migration detection so environments where migration `0008_login_advertisements.sql`
 * has not yet been applied never crash with PostgreSQL `42P01`.
 */

import { getPool } from "@/db";

const SCHEMA_CACHE_TTL_MS = 30_000;
let cachedTableReady: { value: boolean; checkedAt: number } | null = null;

export async function hasAdvertisementsTable(forceRefresh = false): Promise<boolean> {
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
        "Invalid advertisement duration or display order value rejected by database constraint.",
    };
  }
  return {
    code,
    message: "Unable to process advertisement request due to a server error.",
  };
}
