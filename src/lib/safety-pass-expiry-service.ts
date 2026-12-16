import { db, getPool } from "@/db";
import {
  auditLogs,
  safetyPassExpiryAlerts,
  safetyPassSettings,
} from "@/db/schema";
import { notifyAllAuthorizedAdminsForApproval } from "@/lib/admin-push-service";
import { getNowIST } from "@/lib/duty-utils";
import type { FcmMulticastSender } from "@/lib/firebase-admin";
import {
  hasSafetyPassManagement0012Schema,
  hasSafetyPassStorageSchema,
} from "@/lib/safety-pass-db";
import {
  classifySafetyPassExpiry,
  compareSafetyPassDashboardRows,
  formatIsoDateToDDMMYYYY,
  isRealUploadedSafetyPass,
  isValidIsoCalendarDate,
  type SafetyPassExpiryStatus,
  type SafetyPassSeverity,
} from "@/lib/safety-pass-validation";
import { isSupabaseStorageConfigured } from "@/lib/supabase";
import { and, desc, eq } from "drizzle-orm";

export interface SafetyPassSettingsData {
  expiringSoonDays: number;
  criticalDays: number;
  updatedBy: string;
  updatedAt: string | null;
}

export interface SafetyPassDashboardRow {
  employeeId: number;
  spNumber: string;
  fullName: string;
  department: string;
  designation: string;
  skillMatrix: string;
  hasIssuedPass: boolean;
  status: SafetyPassExpiryStatus;
  severity: SafetyPassSeverity;
  statusLabel: string;
  remainingLabel: string;
  sortPriority: number;
  expiryDate: string | null;
  expiryDateDisplay: string | null;
  remainingDays: number | null;
  expiryDateVerified: boolean;
  expirySource: string;
  originalFilename: string | null;
  uploadedVia: string | null;
  issuedByAdmin: string | null;
  uploadedAtIst: string | null;
  updatedAt: string | null;
  activeAlertId: number | null;
  activeAlertPushStatus: string | null;
}

export interface SafetyPassExpiryAlertItem {
  id: number;
  employeeId: number;
  spNumber: string;
  employeeName: string;
  expiryDate: string;
  expiryDateDisplay: string;
  daysExpired: number;
  alertKey: string;
  status: string;
  pushStatus: string;
  pushError: string | null;
  notifiedAt: string | null;
  createdAt: string;
}

export interface SafetyPassDashboardPayload {
  todayDateIst: string;
  migration0007Applied: boolean;
  migration0012Applied: boolean;
  storageConfigured: boolean;
  settings: SafetyPassSettingsData;
  summary: {
    totalEmployees: number;
    issuedCount: number;
    notIssuedCount: number;
    expiredCount: number;
    aboutToExpireCount: number;
    criticalExpiringCount: number;
    validCount: number;
    unverifiedExpiryCount: number;
  };
  employees: SafetyPassDashboardRow[];
  expiredAlerts: SafetyPassExpiryAlertItem[];
}

export async function getSafetyPassSettings(): Promise<SafetyPassSettingsData> {
  const has0012 = await hasSafetyPassManagement0012Schema();
  if (!has0012) {
    return {
      expiringSoonDays: 30,
      criticalDays: 7,
      updatedBy: "SYSTEM",
      updatedAt: null,
    };
  }

  const [row] = await db
    .select()
    .from(safetyPassSettings)
    .where(eq(safetyPassSettings.id, 1))
    .limit(1);

  if (!row) {
    return {
      expiringSoonDays: 30,
      criticalDays: 7,
      updatedBy: "SYSTEM",
      updatedAt: null,
    };
  }

  return {
    expiringSoonDays: row.expiringSoonDays,
    criticalDays: row.criticalDays,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function updateSafetyPassSettings(params: {
  expiringSoonDays: number;
  criticalDays?: number;
  updatedBy: string;
}): Promise<SafetyPassSettingsData> {
  const has0012 = await hasSafetyPassManagement0012Schema();
  if (!has0012) {
    throw new Error(
      "Database migration 0012 (drizzle/0012_safety_pass_management.sql) is required to save Safety Pass settings."
    );
  }

  const cleanExpiring = Math.max(
    7,
    Math.min(180, Math.round(Number(params.expiringSoonDays) || 30))
  );
  const cleanCritical = Math.max(
    1,
    Math.min(
      Math.min(30, cleanExpiring),
      Math.round(Number(params.criticalDays ?? 7) || 7)
    )
  );
  const nowIst = getNowIST();

  const [saved] = await db.transaction(async (tx) => {
    const [prev] = await tx
      .select()
      .from(safetyPassSettings)
      .where(eq(safetyPassSettings.id, 1))
      .limit(1);

    const rows = await tx
      .insert(safetyPassSettings)
      .values({
        id: 1,
        expiringSoonDays: cleanExpiring,
        criticalDays: cleanCritical,
        updatedBy: params.updatedBy,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: safetyPassSettings.id,
        set: {
          expiringSoonDays: cleanExpiring,
          criticalDays: cleanCritical,
          updatedBy: params.updatedBy,
          updatedAt: new Date(),
        },
      })
      .returning();

    await tx.insert(auditLogs).values({
      actorRole: "ADMIN",
      actorIdentifier: params.updatedBy,
      actionType: "SAFETY_PASS_SETTINGS_UPDATED",
      targetEntity: "safety_pass_settings",
      targetIdentifier: "1",
      beforeSnapshot: prev ? JSON.stringify(prev) : null,
      afterSnapshot: JSON.stringify({
        expiringSoonDays: cleanExpiring,
        criticalDays: cleanCritical,
      }),
      timestampIst: nowIst.isoIst,
    });

    return rows;
  });

  return {
    expiringSoonDays: saved.expiringSoonDays,
    criticalDays: saved.criticalDays,
    updatedBy: saved.updatedBy,
    updatedAt: saved.updatedAt.toISOString(),
  };
}

interface JoinedEmployeePassRow {
  employee_id: number;
  sp_number: string;
  full_name: string;
  department: string | null;
  designation: string | null;
  skill_matrix: string | null;
  pass_id: number | null;
  pass_is_active: boolean | null;
  pass_expiry_date: string | null;
  pass_expiry_verified: boolean | null;
  pass_expiry_source: string | null;
  pass_uploaded_at_ist: string | null;
  pass_storage_path: string | null;
  pass_original_filename: string | null;
  pass_uploaded_via: string | null;
  pass_issued_by_admin: string | null;
  pass_image_prefix: string | null;
  pass_updated_at: Date | null;
}

async function fetchActiveEmployeesWithSafetyPasses(
  has0007: boolean,
  has0012: boolean
): Promise<JoinedEmployeePassRow[]> {
  const select0007 = has0007
    ? `
        sp.storage_path AS pass_storage_path,
        sp.original_filename AS pass_original_filename,
        sp.uploaded_via AS pass_uploaded_via,
      `
    : `
        NULL::text AS pass_storage_path,
        NULL::text AS pass_original_filename,
        'LEGACY'::text AS pass_uploaded_via,
      `;

  const select0012 = has0012
    ? `
        sp.expiry_date_verified AS pass_expiry_verified,
        sp.expiry_source AS pass_expiry_source,
        sp.uploaded_at_ist AS pass_uploaded_at_ist,
      `
    : `
        FALSE AS pass_expiry_verified,
        'UNVERIFIED'::text AS pass_expiry_source,
        NULL::text AS pass_uploaded_at_ist,
      `;

  const res = await getPool().query<JoinedEmployeePassRow>(`
    SELECT
      e.id AS employee_id,
      e.sp_number,
      e.full_name,
      e.department,
      e.designation,
      e.skill_matrix,
      sp.id AS pass_id,
      sp.is_active AS pass_is_active,
      sp.expiry_date AS pass_expiry_date,
      ${select0012}
      ${select0007}
      sp.issued_by_admin AS pass_issued_by_admin,
      LEFT(COALESCE(sp.pass_image_data, ''), 40) AS pass_image_prefix,
      sp.updated_at AS pass_updated_at
    FROM public.employees e
    LEFT JOIN public.safety_passes sp
      ON UPPER(sp.sp_number) = UPPER(e.sp_number)
     AND sp.is_active = TRUE
    WHERE e.is_master_active = TRUE
    ORDER BY e.sp_number ASC
  `);

  return res.rows;
}

/**
 * Resolves any ACTIVE expiry alerts for an employee when a renewed valid
 * Safety Pass has been uploaded. Safe no-op on pre-0012 databases.
 */
export async function resolveSafetyPassExpiryAlertsForEmployee(params: {
  spNumber: string;
  resolvedBy: string;
}): Promise<number> {
  const has0012 = await hasSafetyPassManagement0012Schema();
  if (!has0012) return 0;

  const cleanSp = params.spNumber.trim().toUpperCase();
  if (!cleanSp) return 0;

  const updated = await db
    .update(safetyPassExpiryAlerts)
    .set({
      status: "RESOLVED",
      resolvedAt: new Date(),
      resolvedBy: params.resolvedBy,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(safetyPassExpiryAlerts.spNumber, cleanSp),
        eq(safetyPassExpiryAlerts.status, "ACTIVE")
      )
    )
    .returning({ id: safetyPassExpiryAlerts.id });

  return updated.length;
}

export interface ExpiryNotificationSweepResult {
  todayDateIst: string;
  checkedExpiredCount: number;
  newlyAlertedCount: number;
  deduplicatedCount: number;
  resolvedCount: number;
  pushSentCount: number;
  pushFailedOrSkippedCount: number;
  migration0012Applied: boolean;
}

/**
 * Scans active employees for expired Safety Passes (Asia/Kolkata date-only
 * comparison), creates persistent Admin alert rows in `safety_pass_expiry_alerts`,
 * auto-resolves alerts whose passes were renewed, and sends AT MOST ONE FCM push
 * notification per `(spNumber, expiryDate)` to ALL active authorized Admins.
 *
 * Guarantees:
 * - Never notifies ordinary employees or disabled Admins.
 * - Strictly idempotent: repeated calls (dashboard loads, retries, scheduled runs)
 *   NEVER send duplicate notifications for the same employee + expiry date.
 * - If FCM push fails or is unconfigured, the alert remains persisted in
 *   `safety_pass_expiry_alerts` so Admins never lose visibility in the dashboard.
 */
export async function processExpiredSafetyPassAlertsAndNotify(options?: {
  todayDateIstOverride?: string;
  fcmSender?: FcmMulticastSender;
  onlySpNumbers?: string[];
  skipPush?: boolean;
}): Promise<ExpiryNotificationSweepResult> {
  const todayDateIst =
    options?.todayDateIstOverride &&
    isValidIsoCalendarDate(options.todayDateIstOverride)
      ? options.todayDateIstOverride
      : getNowIST().dateStr;

  const [has0007, has0012] = await Promise.all([
    hasSafetyPassStorageSchema(),
    hasSafetyPassManagement0012Schema(),
  ]);

  if (!has0012) {
    return {
      todayDateIst,
      checkedExpiredCount: 0,
      newlyAlertedCount: 0,
      deduplicatedCount: 0,
      resolvedCount: 0,
      pushSentCount: 0,
      pushFailedOrSkippedCount: 0,
      migration0012Applied: false,
    };
  }

  const rows = await fetchActiveEmployeesWithSafetyPasses(has0007, has0012);
  const spFilter =
    options?.onlySpNumbers && options.onlySpNumbers.length > 0
      ? new Set(options.onlySpNumbers.map((s) => s.trim().toUpperCase()))
      : null;

  const expiredEmployees: Array<{
    employeeId: number;
    spNumber: string;
    fullName: string;
    expiryDate: string;
    expiryDateDisplay: string;
  }> = [];
  const currentlyExpiredKeys = new Set<string>();

  for (const row of rows) {
    const cleanSp = row.sp_number.trim().toUpperCase();
    if (spFilter && !spFilter.has(cleanSp)) continue;

    const hasReal = isRealUploadedSafetyPass({
      storagePath: row.pass_storage_path,
      uploadedVia: row.pass_uploaded_via,
      passImageData: row.pass_image_prefix,
    });
    const cls = classifySafetyPassExpiry({
      hasRealPass: hasReal && Boolean(row.pass_is_active),
      expiryDate: row.pass_expiry_date,
      expiryDateVerified: Boolean(row.pass_expiry_verified),
      todayDateIst,
    });

    if (cls.status === "EXPIRED" && row.pass_expiry_date) {
      const alertKey = `sp-expired:${cleanSp}:${row.pass_expiry_date}`;
      currentlyExpiredKeys.add(alertKey);
      expiredEmployees.push({
        employeeId: row.employee_id,
        spNumber: cleanSp,
        fullName: row.full_name,
        expiryDate: row.pass_expiry_date,
        expiryDateDisplay: formatIsoDateToDDMMYYYY(row.pass_expiry_date),
      });
    }
  }

  // 1. Auto-resolve stale ACTIVE alerts for passes that have since been renewed or deactivated
  let resolvedCount = 0;
  const activeAlerts = await db
    .select({
      id: safetyPassExpiryAlerts.id,
      spNumber: safetyPassExpiryAlerts.spNumber,
      alertKey: safetyPassExpiryAlerts.alertKey,
    })
    .from(safetyPassExpiryAlerts)
    .where(eq(safetyPassExpiryAlerts.status, "ACTIVE"));

  for (const alert of activeAlerts) {
    if (spFilter && !spFilter.has(alert.spNumber.trim().toUpperCase())) continue;
    if (!currentlyExpiredKeys.has(alert.alertKey)) {
      await db
        .update(safetyPassExpiryAlerts)
        .set({
          status: "RESOLVED",
          resolvedAt: new Date(),
          resolvedBy: "SYSTEM_RENEWAL_CHECK",
          updatedAt: new Date(),
        })
        .where(eq(safetyPassExpiryAlerts.id, alert.id));
      resolvedCount++;
    }
  }

  // 2. Claim each expired pass idempotently via unique `alert_key`
  let newlyAlertedCount = 0;
  let deduplicatedCount = 0;
  let pushSentCount = 0;
  let pushFailedOrSkippedCount = 0;

  for (const exp of expiredEmployees) {
    const alertKey = `sp-expired:${exp.spNumber}:${exp.expiryDate}`;

    const inserted = await db
      .insert(safetyPassExpiryAlerts)
      .values({
        employeeId: exp.employeeId,
        spNumber: exp.spNumber,
        employeeName: exp.fullName,
        expiryDate: exp.expiryDate,
        alertKey,
        status: "ACTIVE",
        pushStatus: options?.skipPush ? "SKIPPED_NO_TOKENS" : "PENDING",
      })
      .onConflictDoNothing({ target: safetyPassExpiryAlerts.alertKey })
      .returning({ id: safetyPassExpiryAlerts.id });

    if (inserted.length === 0) {
      deduplicatedCount++;
      continue;
    }

    newlyAlertedCount++;
    const alertId = inserted[0].id;

    if (options?.skipPush) {
      pushFailedOrSkippedCount++;
      continue;
    }

    const pushRes = await notifyAllAuthorizedAdminsForApproval({
      eventKey: alertKey,
      eventType: "SAFETY_PASS_EXPIRED",
      approvalRequestId: exp.spNumber,
      targetTab: "SAFETY_PASS",
      targetSubSection: "SAFETY_PASS_EXPIRED",
      spNumber: exp.spNumber,
      title: "SAFETY PASS EXPIRED",
      body: `Employee: ${exp.fullName} (${exp.spNumber}) · Expiry: ${exp.expiryDateDisplay}. Employee Safety Pass has expired. Please upload a renewed Safety Pass.`,
      fcmSender: options?.fcmSender,
    });

    await db
      .update(safetyPassExpiryAlerts)
      .set({
        pushEventId: pushRes.eventId,
        pushStatus: pushRes.status,
        pushError: pushRes.errorMessage || null,
        notifiedAt:
          pushRes.status === "SENT" || pushRes.status === "PARTIAL"
            ? new Date()
            : null,
        updatedAt: new Date(),
      })
      .where(eq(safetyPassExpiryAlerts.id, alertId));

    if (pushRes.status === "SENT" || pushRes.status === "PARTIAL") {
      pushSentCount++;
    } else {
      pushFailedOrSkippedCount++;
    }
  }

  return {
    todayDateIst,
    checkedExpiredCount: expiredEmployees.length,
    newlyAlertedCount,
    deduplicatedCount,
    resolvedCount,
    pushSentCount,
    pushFailedOrSkippedCount,
    migration0012Applied: true,
  };
}

/**
 * Builds the complete Admin Safety Pass Management Dashboard payload.
 * Read-only query — NEVER triggers repeated push notifications on page load.
 */
export async function getSafetyPassDashboardData(options?: {
  todayDateIstOverride?: string;
}): Promise<SafetyPassDashboardPayload> {
  const todayDateIst =
    options?.todayDateIstOverride &&
    isValidIsoCalendarDate(options.todayDateIstOverride)
      ? options.todayDateIstOverride
      : getNowIST().dateStr;

  const [has0007, has0012, settings] = await Promise.all([
    hasSafetyPassStorageSchema(),
    hasSafetyPassManagement0012Schema(),
    getSafetyPassSettings(),
  ]);

  const [joinedRows, rawActiveAlerts] = await Promise.all([
    fetchActiveEmployeesWithSafetyPasses(has0007, has0012),
    has0012
      ? db
          .select()
          .from(safetyPassExpiryAlerts)
          .where(eq(safetyPassExpiryAlerts.status, "ACTIVE"))
          .orderBy(
            safetyPassExpiryAlerts.expiryDate,
            desc(safetyPassExpiryAlerts.id)
          )
      : Promise.resolve([]),
  ]);

  const activeAlertBySp = new Map(
    rawActiveAlerts.map((a) => [a.spNumber.trim().toUpperCase(), a])
  );

  // Deduplicate strictly by SP Number in case legacy data ever had duplicates
  const seenSp = new Set<string>();
  const employeesList: SafetyPassDashboardRow[] = [];

  for (const row of joinedRows) {
    const cleanSp = row.sp_number.trim().toUpperCase();
    if (seenSp.has(cleanSp)) continue;
    seenSp.add(cleanSp);

    const hasReal =
      Boolean(row.pass_is_active) &&
      isRealUploadedSafetyPass({
        storagePath: row.pass_storage_path,
        uploadedVia: row.pass_uploaded_via,
        passImageData: row.pass_image_prefix,
      });

    const expiryVerified = Boolean(row.pass_expiry_verified);
    const cls = classifySafetyPassExpiry({
      hasRealPass: hasReal,
      expiryDate: row.pass_expiry_date,
      expiryDateVerified: expiryVerified,
      todayDateIst,
      expiringSoonDays: settings.expiringSoonDays,
      criticalDays: settings.criticalDays,
    });

    const activeAlert = activeAlertBySp.get(cleanSp) || null;

    employeesList.push({
      employeeId: row.employee_id,
      spNumber: row.sp_number,
      fullName: row.full_name,
      department: row.department || "DISPATCH",
      designation: row.designation || "",
      skillMatrix: row.skill_matrix || "UNVERIFIED",
      hasIssuedPass: hasReal,
      status: cls.status,
      severity: cls.severity,
      statusLabel: cls.statusLabel,
      remainingLabel: cls.remainingLabel,
      sortPriority: cls.sortPriority,
      expiryDate: hasReal && expiryVerified ? row.pass_expiry_date : null,
      expiryDateDisplay: cls.expiryDateDisplay,
      remainingDays: cls.remainingDays,
      expiryDateVerified: hasReal && expiryVerified,
      expirySource: hasReal ? row.pass_expiry_source || "UNVERIFIED" : "NONE",
      originalFilename: hasReal ? row.pass_original_filename : null,
      uploadedVia: hasReal ? row.pass_uploaded_via : null,
      issuedByAdmin: hasReal ? row.pass_issued_by_admin : null,
      uploadedAtIst: hasReal ? row.pass_uploaded_at_ist : null,
      updatedAt:
        hasReal && row.pass_updated_at
          ? row.pass_updated_at.toISOString()
          : null,
      activeAlertId: activeAlert?.id ?? null,
      activeAlertPushStatus: activeAlert?.pushStatus ?? null,
    });
  }

  employeesList.sort(compareSafetyPassDashboardRows);

  const totalEmployees = employeesList.length;
  const issuedCount = employeesList.filter((e) => e.hasIssuedPass).length;
  const notIssuedCount = totalEmployees - issuedCount;
  const expiredCount = employeesList.filter(
    (e) => e.status === "EXPIRED"
  ).length;
  const aboutToExpireCount = employeesList.filter(
    (e) => e.status === "ABOUT_TO_EXPIRE"
  ).length;
  const criticalExpiringCount = employeesList.filter(
    (e) => e.status === "ABOUT_TO_EXPIRE" && e.severity === "CRITICAL"
  ).length;
  const validCount = employeesList.filter((e) => e.status === "VALID").length;
  const unverifiedExpiryCount = employeesList.filter(
    (e) => e.status === "UNVERIFIED_EXPIRY"
  ).length;

  // Build visible expired alerts list combining persisted alert rows + any currently expired passes
  const alertItems: SafetyPassExpiryAlertItem[] = [];
  const seenAlertSps = new Set<string>();

  for (const a of rawActiveAlerts) {
    const cleanSp = a.spNumber.trim().toUpperCase();
    const empRow = employeesList.find(
      (e) => e.spNumber.trim().toUpperCase() === cleanSp
    );
    if (!empRow || empRow.status !== "EXPIRED") continue;
    seenAlertSps.add(cleanSp);
    alertItems.push({
      id: a.id,
      employeeId: a.employeeId,
      spNumber: a.spNumber,
      employeeName: empRow.fullName,
      expiryDate: a.expiryDate,
      expiryDateDisplay: formatIsoDateToDDMMYYYY(a.expiryDate),
      daysExpired: empRow.remainingDays !== null ? Math.abs(empRow.remainingDays) : 0,
      alertKey: a.alertKey,
      status: a.status,
      pushStatus: a.pushStatus,
      pushError: a.pushError || null,
      notifiedAt: a.notifiedAt ? a.notifiedAt.toISOString() : null,
      createdAt: a.createdAt.toISOString(),
    });
  }

  for (const empRow of employeesList) {
    const cleanSp = empRow.spNumber.trim().toUpperCase();
    if (empRow.status !== "EXPIRED" || !empRow.expiryDate || seenAlertSps.has(cleanSp)) {
      continue;
    }
    alertItems.push({
      id: 0,
      employeeId: empRow.employeeId,
      spNumber: empRow.spNumber,
      employeeName: empRow.fullName,
      expiryDate: empRow.expiryDate,
      expiryDateDisplay: formatIsoDateToDDMMYYYY(empRow.expiryDate),
      daysExpired:
        empRow.remainingDays !== null ? Math.abs(empRow.remainingDays) : 0,
      alertKey: `sp-expired:${cleanSp}:${empRow.expiryDate}`,
      status: "ACTIVE",
      pushStatus: "PENDING",
      pushError: null,
      notifiedAt: null,
      createdAt: new Date().toISOString(),
    });
  }

  alertItems.sort((a, b) => b.daysExpired - a.daysExpired || a.spNumber.localeCompare(b.spNumber));

  return {
    todayDateIst,
    migration0007Applied: has0007,
    migration0012Applied: has0012,
    storageConfigured: isSupabaseStorageConfigured(),
    settings,
    summary: {
      totalEmployees,
      issuedCount,
      notIssuedCount,
      expiredCount,
      aboutToExpireCount,
      criticalExpiringCount,
      validCount,
      unverifiedExpiryCount,
    },
    employees: employeesList,
    expiredAlerts: alertItems,
  };
}
