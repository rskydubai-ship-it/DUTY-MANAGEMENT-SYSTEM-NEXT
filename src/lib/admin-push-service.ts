import { db, getPool } from "@/db";
import {
  adminPushTokens,
  adminUsers,
  pushNotificationDeliveries,
  pushNotificationEvents,
} from "@/db/schema";
import {
  getFirebaseAdminConfigStatus,
  sendFcmMulticastViaFirebaseAdmin,
  type FcmMulticastSender,
  type FcmTokenSendOutcome,
} from "./firebase-admin";
import {
  isPermanentInvalidFcmErrorCode,
  isTransientFcmErrorCode,
  validateFcmDeviceToken,
  type AdminPushStatusPayload,
  type PushNotificationEventType,
  type PushTargetSubSection,
  type PushTargetTab,
} from "./push-notifications-types";
import { and, desc, eq, ne, sql } from "drizzle-orm";

const SCHEMA_CACHE_TTL_MS = 30_000;
let schemaCache: { checkedAt: number; applied: boolean } | null = null;

export async function isPushMigration0010Applied(
  forceRefresh = false
): Promise<boolean> {
  const now = Date.now();
  if (
    !forceRefresh &&
    schemaCache &&
    now - schemaCache.checkedAt < SCHEMA_CACHE_TTL_MS
  ) {
    return schemaCache.applied;
  }

  try {
    const res = await getPool().query<{ ok: boolean }>(`
      SELECT (
        to_regclass('public.admin_push_tokens') IS NOT NULL
        AND to_regclass('public.push_notification_events') IS NOT NULL
        AND to_regclass('public.push_notification_deliveries') IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'admin_users'
            AND column_name = 'is_active'
        )
      ) AS ok
    `);
    const applied = Boolean(res.rows[0]?.ok);
    schemaCache = { checkedAt: now, applied };
    return applied;
  } catch {
    return false;
  }
}

export interface ActiveAdminRecord {
  id: number;
  username: string;
  fullName: string;
  isActive: boolean;
}

/**
 * Resolves an authenticated Admin from `admin_users` safely across both
 * pre-0010 and post-0010 schemas. Returns null if not found.
 */
export async function findAdminAccountByUsername(
  username: string
): Promise<ActiveAdminRecord | null> {
  const cleanUsername = username.trim().toUpperCase();
  if (!cleanUsername) return null;

  const has0010 = await isPushMigration0010Applied();
  if (has0010) {
    const [row] = await db
      .select({
        id: adminUsers.id,
        username: adminUsers.username,
        fullName: adminUsers.fullName,
        isActive: adminUsers.isActive,
      })
      .from(adminUsers)
      .where(eq(adminUsers.username, cleanUsername))
      .limit(1);
    return row || null;
  }

  const res = await getPool().query<{
    id: number;
    username: string;
    full_name: string;
  }>(
    `SELECT id, username, full_name FROM public.admin_users WHERE username = $1 LIMIT 1`,
    [cleanUsername]
  );
  const r = res.rows[0];
  if (!r) return null;
  return {
    id: r.id,
    username: r.username,
    fullName: r.full_name,
    isActive: true,
  };
}

export async function registerAdminPushToken(params: {
  adminUserId: number;
  adminUsername: string;
  deviceToken: string;
  deviceId?: string | null;
  deviceLabel?: string | null;
}): Promise<{ ok: true; tokenId: number; disabledByUser: boolean } | { ok: false; error: string }> {
  const has0010 = await isPushMigration0010Applied();
  if (!has0010) {
    return {
      ok: false,
      error: "Database migration 0010_admin_push_notifications.sql has not been applied yet.",
    };
  }

  const check = validateFcmDeviceToken(params.deviceToken);
  if (!check.valid) {
    return { ok: false, error: check.error || "Invalid device token." };
  }

  const cleanDeviceId = params.deviceId
    ? String(params.deviceId).trim().slice(0, 120)
    : null;
  const cleanLabel =
    String(params.deviceLabel || "Android Device")
      .trim()
      .slice(0, 80) || "Android Device";

  const now = new Date();

  const [upserted] = await db.transaction(async (tx) => {
    // If this Admin's physical device rotated its FCM token, deactivate the old token
    if (cleanDeviceId) {
      await tx
        .update(adminPushTokens)
        .set({
          isActive: false,
          updatedAt: now,
        })
        .where(
          and(
            eq(adminPushTokens.adminUserId, params.adminUserId),
            eq(adminPushTokens.deviceId, cleanDeviceId),
            ne(adminPushTokens.deviceToken, check.token),
            eq(adminPushTokens.isActive, true)
          )
        );
    }

    return tx
      .insert(adminPushTokens)
      .values({
        adminUserId: params.adminUserId,
        adminUsername: params.adminUsername,
        deviceToken: check.token,
        deviceId: cleanDeviceId,
        deviceLabel: cleanLabel,
        platform: "android",
        isActive: true,
        disabledByUser: false,
        lastSeenAt: now,
        lastError: null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: adminPushTokens.deviceToken,
        set: {
          adminUserId: params.adminUserId,
          adminUsername: params.adminUsername,
          deviceId: cleanDeviceId,
          deviceLabel: cleanLabel,
          isActive: true,
          lastSeenAt: now,
          lastError: null,
          updatedAt: now,
        },
      })
      .returning({
        id: adminPushTokens.id,
        disabledByUser: adminPushTokens.disabledByUser,
      });
  });

  return {
    ok: true,
    tokenId: upserted.id,
    disabledByUser: upserted.disabledByUser,
  };
}

export async function setAdminDevicePushEnabled(params: {
  adminUserId: number;
  deviceToken: string;
  enabled: boolean;
}): Promise<{ ok: true; enabled: boolean } | { ok: false; error: string }> {
  const has0010 = await isPushMigration0010Applied();
  if (!has0010) {
    return {
      ok: false,
      error: "Database migration 0010_admin_push_notifications.sql has not been applied yet.",
    };
  }

  const check = validateFcmDeviceToken(params.deviceToken);
  if (!check.valid) {
    return { ok: false, error: check.error || "Invalid device token." };
  }

  const rows = await db
    .update(adminPushTokens)
    .set({
      disabledByUser: !params.enabled,
      isActive: true,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(adminPushTokens.adminUserId, params.adminUserId),
        eq(adminPushTokens.deviceToken, check.token)
      )
    )
    .returning({ id: adminPushTokens.id });

  if (rows.length === 0) {
    return {
      ok: false,
      error: "This Android device is not currently registered for push notifications.",
    };
  }

  return { ok: true, enabled: params.enabled };
}

export async function deactivateAdminPushToken(params: {
  adminUserId: number;
  deviceToken: string;
}): Promise<{ ok: true; deactivatedCount: number }> {
  const has0010 = await isPushMigration0010Applied();
  if (!has0010) return { ok: true, deactivatedCount: 0 };

  const token = String(params.deviceToken || "").trim();
  if (!token) return { ok: true, deactivatedCount: 0 };

  const rows = await db
    .update(adminPushTokens)
    .set({
      isActive: false,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(adminPushTokens.adminUserId, params.adminUserId),
        eq(adminPushTokens.deviceToken, token)
      )
    )
    .returning({ id: adminPushTokens.id });

  return { ok: true, deactivatedCount: rows.length };
}

export async function getAdminPushStatus(params: {
  adminUserId: number;
  currentDeviceToken?: string | null;
}): Promise<AdminPushStatusPayload> {
  const fb = getFirebaseAdminConfigStatus();
  const has0010 = await isPushMigration0010Applied();

  if (!has0010) {
    return {
      migration0010Applied: false,
      firebaseConfigured: fb.configured,
      firebaseProjectId: fb.projectId,
      missingFirebaseVars: fb.missingVars,
      planNote: fb.planNote,
      currentDeviceRegistered: false,
      currentDeviceEnabled: false,
      myActiveDeviceCount: 0,
      totalAuthorizedAdminDevices: 0,
      totalActiveAdmins: 0,
      recentEvents: [],
    };
  }

  const cleanCurrentToken = String(params.currentDeviceToken || "").trim();

  const [countsRes, myCurrentTokenRows, recentEventsRows] = await Promise.all([
    getPool().query<{
      my_active_devices: number;
      total_authorized_devices: number;
      total_active_admins: number;
    }>(
      `
        SELECT
          (
            SELECT COUNT(*)::int
            FROM public.admin_push_tokens t
            WHERE t.admin_user_id = $1
              AND t.is_active = TRUE
              AND t.disabled_by_user = FALSE
          ) AS my_active_devices,
          (
            SELECT COUNT(*)::int
            FROM public.admin_push_tokens t
            INNER JOIN public.admin_users au ON au.id = t.admin_user_id
            WHERE au.is_active = TRUE
              AND t.is_active = TRUE
              AND t.disabled_by_user = FALSE
              AND t.platform = 'android'
          ) AS total_authorized_devices,
          (
            SELECT COUNT(*)::int
            FROM public.admin_users au
            WHERE au.is_active = TRUE
          ) AS total_active_admins
      `,
      [params.adminUserId]
    ),
    cleanCurrentToken
      ? db
          .select({
            id: adminPushTokens.id,
            isActive: adminPushTokens.isActive,
            disabledByUser: adminPushTokens.disabledByUser,
          })
          .from(adminPushTokens)
          .where(
            and(
              eq(adminPushTokens.adminUserId, params.adminUserId),
              eq(adminPushTokens.deviceToken, cleanCurrentToken)
            )
          )
          .limit(1)
      : Promise.resolve([]),
    db
      .select({
        id: pushNotificationEvents.id,
        eventKey: pushNotificationEvents.eventKey,
        eventType: pushNotificationEvents.eventType,
        approvalRequestId: pushNotificationEvents.approvalRequestId,
        title: pushNotificationEvents.title,
        recipientCount: pushNotificationEvents.recipientCount,
        successCount: pushNotificationEvents.successCount,
        failureCount: pushNotificationEvents.failureCount,
        status: pushNotificationEvents.status,
        createdAt: pushNotificationEvents.createdAt,
        sentAt: pushNotificationEvents.sentAt,
      })
      .from(pushNotificationEvents)
      .orderBy(desc(pushNotificationEvents.id))
      .limit(10),
  ]);

  const counts = countsRes.rows[0];
  const currentRow = myCurrentTokenRows[0] || null;

  return {
    migration0010Applied: true,
    firebaseConfigured: fb.configured,
    firebaseProjectId: fb.projectId,
    missingFirebaseVars: fb.missingVars,
    planNote: fb.planNote,
    currentDeviceRegistered: Boolean(currentRow && currentRow.isActive),
    currentDeviceEnabled: Boolean(
      currentRow && currentRow.isActive && !currentRow.disabledByUser
    ),
    myActiveDeviceCount: Number(counts?.my_active_devices ?? 0),
    totalAuthorizedAdminDevices: Number(counts?.total_authorized_devices ?? 0),
    totalActiveAdmins: Number(counts?.total_active_admins ?? 0),
    recentEvents: recentEventsRows.map((e) => ({
      id: e.id,
      eventKey: e.eventKey,
      eventType: e.eventType,
      approvalRequestId: e.approvalRequestId,
      title: e.title,
      recipientCount: e.recipientCount,
      successCount: e.successCount,
      failureCount: e.failureCount,
      status: e.status,
      createdAt: e.createdAt.toISOString(),
      sentAt: e.sentAt ? e.sentAt.toISOString() : null,
    })),
  };
}

export interface NotifyAdminsInput {
  eventKey: string;
  eventType: PushNotificationEventType;
  approvalRequestId: string;
  title: string;
  body: string;
  targetTab?: PushTargetTab;
  targetSubSection: PushTargetSubSection;
  /** Optional SP Number carried in deep-link payload (e.g. SAFETY_PASS_EXPIRED) */
  spNumber?: string;
  /** Used ONLY for Admin self-test notifications; leave undefined to notify ALL active Admins. */
  onlyAdminUserId?: number;
  /** Optional dependency injection strictly for automated tests. */
  fcmSender?: FcmMulticastSender;
}

export interface NotifyAdminsResult {
  deduplicated: boolean;
  eventId: number | null;
  status:
    | "SENT"
    | "PARTIAL"
    | "FAILED"
    | "SKIPPED_NO_TOKENS"
    | "SKIPPED_UNCONFIGURED"
    | "SKIPPED_PRE_MIGRATION";
  recipientCount: number;
  successCount: number;
  failureCount: number;
  invalidTokensDeactivated: number;
  errorMessage?: string;
}

interface RecipientTokenRow {
  token_id: number;
  admin_user_id: number;
  device_token: string;
}

/**
 * Sends an idempotent FCM HTTP v1 notification to ALL active authorized Admins
 * across ALL their active Android devices.
 *
 * Guarantees:
 * - Called ONLY after the approval request DB transaction has committed.
 * - Uses unique `event_key` (`ON CONFLICT DO NOTHING`) so refreshes, retries,
 *   or repeated API calls NEVER produce duplicate notifications.
 * - Never throws into the caller — temporary FCM failures cannot break
 *   employee duty punch or registration submission.
 * - Permanently invalid/expired FCM tokens are automatically deactivated.
 * - Transient FCM failures get 1 safe retry strictly for failed tokens only.
 */
export async function notifyAllAuthorizedAdminsForApproval(
  input: NotifyAdminsInput
): Promise<NotifyAdminsResult> {
  try {
    const has0010 = await isPushMigration0010Applied();
    if (!has0010) {
      return {
        deduplicated: false,
        eventId: null,
        status: "SKIPPED_PRE_MIGRATION",
        recipientCount: 0,
        successCount: 0,
        failureCount: 0,
        invalidTokensDeactivated: 0,
      };
    }

    const cleanEventKey = input.eventKey.trim().slice(0, 180);
    const cleanTitle = input.title.trim().slice(0, 120);
    const cleanBody = input.body.trim().slice(0, 240);

    const resolvedTargetTab: PushTargetTab =
      input.targetTab ||
      (input.eventType === "SAFETY_PASS_EXPIRED" ? "SAFETY_PASS" : "APPROVALS");

    // 1. Atomic idempotency claim: if `event_key` already exists, do NOTHING!
    const claimed = await db
      .insert(pushNotificationEvents)
      .values({
        eventKey: cleanEventKey,
        eventType: input.eventType,
        approvalRequestId: String(input.approvalRequestId || "").slice(0, 120),
        title: cleanTitle,
        body: cleanBody,
        targetTab: resolvedTargetTab,
        targetSubSection: input.targetSubSection,
        status: "PENDING",
      })
      .onConflictDoNothing({ target: pushNotificationEvents.eventKey })
      .returning({ id: pushNotificationEvents.id });

    if (claimed.length === 0) {
      return {
        deduplicated: true,
        eventId: null,
        status: "SENT",
        recipientCount: 0,
        successCount: 0,
        failureCount: 0,
        invalidTokensDeactivated: 0,
      };
    }

    const eventId = claimed[0].id;

    // 2. Fetch ALL active authorized Admin Android tokens (strictly excluding disabled Admins & disabled devices)
    const tokenRes = input.onlyAdminUserId
      ? await getPool().query<RecipientTokenRow>(
          `
            SELECT t.id AS token_id, t.admin_user_id, t.device_token
            FROM public.admin_push_tokens t
            INNER JOIN public.admin_users au ON au.id = t.admin_user_id
            WHERE au.is_active = TRUE
              AND t.is_active = TRUE
              AND t.disabled_by_user = FALSE
              AND t.platform = 'android'
              AND t.admin_user_id = $1
            ORDER BY t.id ASC
          `,
          [input.onlyAdminUserId]
        )
      : await getPool().query<RecipientTokenRow>(
          `
            SELECT t.id AS token_id, t.admin_user_id, t.device_token
            FROM public.admin_push_tokens t
            INNER JOIN public.admin_users au ON au.id = t.admin_user_id
            WHERE au.is_active = TRUE
              AND t.is_active = TRUE
              AND t.disabled_by_user = FALSE
              AND t.platform = 'android'
            ORDER BY t.id ASC
          `
        );

    const recipients = tokenRes.rows;

    if (recipients.length === 0) {
      await db
        .update(pushNotificationEvents)
        .set({
          recipientCount: 0,
          status: "SKIPPED_NO_TOKENS",
          errorMessage: "No active registered Android Admin devices found.",
        })
        .where(eq(pushNotificationEvents.id, eventId));

      return {
        deduplicated: false,
        eventId,
        status: "SKIPPED_NO_TOKENS",
        recipientCount: 0,
        successCount: 0,
        failureCount: 0,
        invalidTokensDeactivated: 0,
      };
    }

    const sender = input.fcmSender ?? sendFcmMulticastViaFirebaseAdmin;
    const fbConfig = getFirebaseAdminConfigStatus();
    if (!input.fcmSender && !fbConfig.configured) {
      const msg = `Firebase Admin SDK not configured (${fbConfig.missingVars.join(", ")}).`;
      await db
        .update(pushNotificationEvents)
        .set({
          recipientCount: recipients.length,
          status: "SKIPPED_UNCONFIGURED",
          errorMessage: msg,
        })
        .where(eq(pushNotificationEvents.id, eventId));

      return {
        deduplicated: false,
        eventId,
        status: "SKIPPED_UNCONFIGURED",
        recipientCount: recipients.length,
        successCount: 0,
        failureCount: 0,
        invalidTokensDeactivated: 0,
        errorMessage: msg,
      };
    }

    // Strictly non-sensitive deep-link data payload
    const dataPayload: Record<string, string> = {
      eventKey: cleanEventKey,
      eventType: input.eventType,
      approvalRequestId: String(input.approvalRequestId || ""),
      targetTab: resolvedTargetTab,
      targetSubSection: input.targetSubSection,
      ...(input.spNumber ? { spNumber: input.spNumber.trim().toUpperCase() } : {}),
    };

    const byToken = new Map<string, RecipientTokenRow>();
    for (const r of recipients) {
      byToken.set(r.device_token, r);
    }

    // 3. Initial FCM send + 1 bounded retry strictly for transient failures
    const finalOutcomes = new Map<string, FcmTokenSendOutcome>();
    const initialOutcomes = await sender({
      tokens: recipients.map((r) => r.device_token),
      title: cleanTitle,
      body: cleanBody,
      eventKey: cleanEventKey,
      data: dataPayload,
    });

    const transientRetryTokens: string[] = [];
    for (const o of initialOutcomes) {
      finalOutcomes.set(o.token, o);
      if (!o.success && isTransientFcmErrorCode(o.errorCode)) {
        transientRetryTokens.push(o.token);
      }
    }

    if (transientRetryTokens.length > 0) {
      try {
        const retryOutcomes = await sender({
          tokens: transientRetryTokens,
          title: cleanTitle,
          body: cleanBody,
          eventKey: cleanEventKey,
          data: dataPayload,
        });
        for (const ro of retryOutcomes) {
          finalOutcomes.set(ro.token, ro);
        }
      } catch {
        // Keep initial error outcome cleanly
      }
    }

    // 4. Persist per-device delivery ledger & deactivate permanently invalid tokens
    let successCount = 0;
    let failureCount = 0;
    let invalidTokensDeactivated = 0;
    const now = new Date();
    const firstErrorMessages: string[] = [];

    for (const rec of recipients) {
      const outcome = finalOutcomes.get(rec.device_token) || {
        token: rec.device_token,
        success: false,
        errorCode: "messaging/no-response",
        errorMessage: "No delivery outcome returned from FCM.",
      };

      let deliveryStatus: "SENT" | "FAILED" | "INVALID_TOKEN_REMOVED" = "FAILED";

      if (outcome.success) {
        successCount++;
        deliveryStatus = "SENT";
      } else {
        failureCount++;
        const isPermanentInvalid = isPermanentInvalidFcmErrorCode(
          outcome.errorCode,
          outcome.errorMessage
        );
        if (isPermanentInvalid) {
          deliveryStatus = "INVALID_TOKEN_REMOVED";
          invalidTokensDeactivated++;
          await db
            .update(adminPushTokens)
            .set({
              isActive: false,
              lastError: `${outcome.errorCode || "invalid"}: ${String(
                outcome.errorMessage || "Removed invalid FCM token"
              ).slice(0, 180)}`,
              updatedAt: now,
            })
            .where(eq(adminPushTokens.id, rec.token_id));
        }
        if (firstErrorMessages.length < 3) {
          firstErrorMessages.push(
            `${outcome.errorCode || "error"}: ${outcome.errorMessage || "Delivery failed"}`
          );
        }
      }

      await db
        .insert(pushNotificationDeliveries)
        .values({
          eventId,
          recipientAdminId: rec.admin_user_id,
          deviceTokenId: rec.token_id,
          status: deliveryStatus,
          fcmMessageId: outcome.messageId || null,
          errorCode: outcome.errorCode || null,
          errorMessage: outcome.errorMessage
            ? String(outcome.errorMessage).slice(0, 240)
            : null,
          sentAt: outcome.success ? now : null,
        })
        .onConflictDoNothing();
    }

    const finalStatus: "SENT" | "PARTIAL" | "FAILED" =
      successCount === recipients.length
        ? "SENT"
        : successCount > 0
          ? "PARTIAL"
          : "FAILED";

    await db
      .update(pushNotificationEvents)
      .set({
        recipientCount: recipients.length,
        successCount,
        failureCount,
        status: finalStatus,
        errorMessage:
          firstErrorMessages.length > 0
            ? firstErrorMessages.join(" | ").slice(0, 400)
            : null,
        sentAt: successCount > 0 ? now : null,
      })
      .where(eq(pushNotificationEvents.id, eventId));

    return {
      deduplicated: false,
      eventId,
      status: finalStatus,
      recipientCount: recipients.length,
      successCount,
      failureCount,
      invalidTokensDeactivated,
      errorMessage:
        firstErrorMessages.length > 0 ? firstErrorMessages[0] : undefined,
    };
  } catch (err) {
    // NEVER fail the employee approval request submission because of push notification failure
    const msg =
      err instanceof Error ? err.message : "Unexpected push notification error.";
    console.error("[AdminPushService] Safe error:", msg);
    return {
      deduplicated: false,
      eventId: null,
      status: "FAILED",
      recipientCount: 0,
      successCount: 0,
      failureCount: 0,
      invalidTokensDeactivated: 0,
      errorMessage: msg,
    };
  }
}

/**
 * Helper to fetch the exact latest status of a deep-linked approval item
 * without bypassing Admin auth (called from authenticated Admin Console).
 */
export async function lookupApprovalRequestLatestStatus(params: {
  targetSubSection: string;
  approvalRequestId: string;
}): Promise<{ found: boolean; label: string; status: string }> {
  const idStr = params.approvalRequestId.trim();
  if (!idStr) {
    return { found: false, label: "Approval Request", status: "UNKNOWN" };
  }

  if (params.targetSubSection === "REGISTRATION") {
    const res = await getPool().query<{
      full_name: string;
      account_status: string;
    }>(
      `
        SELECT e.full_name, ua.account_status
        FROM public.user_accounts ua
        INNER JOIN public.employees e ON e.sp_number = ua.sp_number
        WHERE ua.sp_number = $1
        LIMIT 1
      `,
      [idStr.toUpperCase()]
    );
    const row = res.rows[0];
    if (!row) {
      return {
        found: false,
        label: `Registration (${idStr})`,
        status: "NOT_FOUND",
      };
    }
    return {
      found: true,
      label: `${row.full_name} (${idStr.toUpperCase()})`,
      status: row.account_status,
    };
  }

  const numericId = Number(idStr);
  if (Number.isInteger(numericId) && numericId > 0) {
    const res = await getPool().query<{
      employee_name: string;
      sp_number: string;
      duty_date: string;
      shift_code: string;
      approval_status: string;
    }>(
      `
        SELECT employee_name, sp_number, duty_date, shift_code, approval_status
        FROM public.duty_entries
        WHERE id = $1
        LIMIT 1
      `,
      [numericId]
    );
    const row = res.rows[0];
    if (!row) {
      return {
        found: false,
        label: `Duty Request #${numericId}`,
        status: "NOT_FOUND",
      };
    }
    return {
      found: true,
      label: `${row.employee_name} (${row.sp_number}) · Shift ${row.shift_code} · ${row.duty_date}`,
      status: row.approval_status,
    };
  }

  return { found: false, label: `Request ${idStr}`, status: "UNKNOWN" };
}

export { sql };
