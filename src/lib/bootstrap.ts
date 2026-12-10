import { db } from "@/db";
import { adminUsers } from "@/db/schema";
import { getNowIST, hashPassword } from "./duty-utils";
import { count } from "drizzle-orm";

let bootstrapPromise: Promise<void> | null = null;

/**
 * Production-safe initial bootstrap:
 * - Only creates the initial administrator account when `admin_users` is empty
 *   AND `ADMIN_DEFAULT_PASSWORD` is configured in the environment.
 * - NEVER inserts fake/demo employee records or fake attendance records.
 */
export async function ensureAdminBootstrapped(): Promise<void> {
  if (bootstrapPromise) {
    return bootstrapPromise;
  }
  bootstrapPromise = runBootstrap().catch((err) => {
    console.error("[Bootstrap] Error:", err);
    bootstrapPromise = null;
  });
  return bootstrapPromise;
}

async function runBootstrap(): Promise<void> {
  const existing = await db.select({ value: count() }).from(adminUsers);
  if ((existing[0]?.value ?? 0) > 0) {
    return;
  }

  const defaultPassword = process.env.ADMIN_DEFAULT_PASSWORD?.trim();
  if (!defaultPassword) {
    console.warn(
      "[Bootstrap] admin_users is empty and ADMIN_DEFAULT_PASSWORD is not set. Configure ADMIN_DEFAULT_PASSWORD to initialize the primary administrator."
    );
    return;
  }

  const defaultUsername = (
    process.env.ADMIN_DEFAULT_USERNAME || "ADMIN01"
  )
    .trim()
    .toUpperCase();

  const nowIst = getNowIST();

  await db
    .insert(adminUsers)
    .values({
      username: defaultUsername,
      fullName: "System Administrator",
      email:
        process.env.ADMIN_RESET_EMAIL?.trim() || "prasenjithembram246@gmail.com",
      role: "CHIEF_DUTY_CONTROLLER",
      passwordHash: hashPassword(defaultPassword),
      lastLoginAt: nowIst.isoIst,
    })
    .onConflictDoNothing();
}
