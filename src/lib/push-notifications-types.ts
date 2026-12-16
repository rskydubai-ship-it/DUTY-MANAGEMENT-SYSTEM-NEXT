export const ANDROID_APPROVAL_CHANNEL_ID = "dms_admin_approvals";
export const ANDROID_APPROVAL_CHANNEL_NAME = "Admin Approval Requests";
export const ANDROID_APPROVAL_CHANNEL_DESCRIPTION =
  "High-priority notifications for employee duty and registration approval requests.";

export type PushNotificationEventType =
  | "DUTY_APPROVAL"
  | "REGISTRATION_APPROVAL"
  | "LEAVE_APPROVAL"
  | "ATTENDANCE_CORRECTION"
  | "TEST_NOTIFICATION"
  | "SAFETY_PASS_EXPIRED";

export type PushTargetSubSection =
  | "DUTY"
  | "REGISTRATION"
  | "LEAVE"
  | "CORRECTION"
  | "SAFETY_PASS_EXPIRED";

export type PushTargetTab = "APPROVALS" | "SAFETY_PASS";

export interface PushDeepLinkPayload {
  eventKey: string;
  eventType: PushNotificationEventType;
  approvalRequestId: string;
  targetTab: PushTargetTab;
  targetSubSection: PushTargetSubSection;
  spNumber?: string;
  title?: string;
  body?: string;
}

export interface AdminPushStatusPayload {
  migration0010Applied: boolean;
  firebaseConfigured: boolean;
  firebaseProjectId: string | null;
  missingFirebaseVars: string[];
  planNote: string;
  currentDeviceRegistered: boolean;
  currentDeviceEnabled: boolean;
  myActiveDeviceCount: number;
  totalAuthorizedAdminDevices: number;
  totalActiveAdmins: number;
  recentEvents: Array<{
    id: number;
    eventKey: string;
    eventType: string;
    approvalRequestId: string;
    title: string;
    recipientCount: number;
    successCount: number;
    failureCount: number;
    status: string;
    createdAt: string;
    sentAt: string | null;
  }>;
}

export const PENDING_APPROVAL_DEEPLINK_STORAGE_KEY =
  "dms_pending_approval_deeplink";

const PERMANENT_INVALID_FCM_ERROR_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/mismatched-credential",
]);

export function isPermanentInvalidFcmErrorCode(
  code: string | null | undefined,
  message?: string | null
): boolean {
  const norm = String(code || "").trim().toLowerCase();
  if (PERMANENT_INVALID_FCM_ERROR_CODES.has(norm)) {
    return true;
  }
  if (
    norm === "messaging/invalid-argument" &&
    /registration token|not a valid fcm/i.test(String(message || ""))
  ) {
    return true;
  }
  return false;
}

export function isTransientFcmErrorCode(
  code: string | null | undefined
): boolean {
  const norm = String(code || "").trim().toLowerCase();
  return (
    norm === "messaging/internal-error" ||
    norm === "messaging/server-unavailable" ||
    norm === "messaging/unknown-error" ||
    norm === "app/network-error" ||
    norm === "app/network-timeout"
  );
}

export function validateFcmDeviceToken(rawToken: unknown): {
  valid: boolean;
  token: string;
  error?: string;
} {
  const token = String(rawToken ?? "").trim();
  if (!token) {
    return { valid: false, token: "", error: "FCM device token is required." };
  }
  if (token.length < 32 || token.length > 512) {
    return {
      valid: false,
      token: "",
      error: "Invalid FCM device token length.",
    };
  }
  if (/\s/.test(token)) {
    return {
      valid: false,
      token: "",
      error: "FCM device token must not contain whitespace.",
    };
  }
  return { valid: true, token };
}

export function parsePushDeepLinkData(
  raw: Record<string, unknown> | null | undefined
): PushDeepLinkPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const eventTypeRaw = String(raw.eventType || "").trim().toUpperCase();
  const validTypes: PushNotificationEventType[] = [
    "DUTY_APPROVAL",
    "REGISTRATION_APPROVAL",
    "LEAVE_APPROVAL",
    "ATTENDANCE_CORRECTION",
    "TEST_NOTIFICATION",
    "SAFETY_PASS_EXPIRED",
  ];
  const eventType = validTypes.includes(eventTypeRaw as PushNotificationEventType)
    ? (eventTypeRaw as PushNotificationEventType)
    : "DUTY_APPROVAL";

  const subRaw = String(raw.targetSubSection || "").trim().toUpperCase();
  const validSubs: PushTargetSubSection[] = [
    "DUTY",
    "REGISTRATION",
    "LEAVE",
    "CORRECTION",
    "SAFETY_PASS_EXPIRED",
  ];
  const targetSubSection = validSubs.includes(subRaw as PushTargetSubSection)
    ? (subRaw as PushTargetSubSection)
    : eventType === "SAFETY_PASS_EXPIRED"
      ? "SAFETY_PASS_EXPIRED"
      : eventType === "REGISTRATION_APPROVAL"
        ? "REGISTRATION"
        : "DUTY";

  const tabRaw = String(raw.targetTab || "").trim().toUpperCase();
  const targetTab: PushTargetTab =
    tabRaw === "SAFETY_PASS" || eventType === "SAFETY_PASS_EXPIRED"
      ? "SAFETY_PASS"
      : "APPROVALS";

  const approvalRequestId = String(raw.approvalRequestId || "").trim();
  const eventKey = String(raw.eventKey || "").trim();
  const spNumber = String(raw.spNumber || "").trim().toUpperCase() || undefined;

  if (!approvalRequestId && !eventKey && !spNumber) {
    return null;
  }

  return {
    eventKey: eventKey || `notif:${approvalRequestId || spNumber}`,
    eventType,
    approvalRequestId: approvalRequestId || spNumber || "",
    targetTab,
    targetSubSection,
    spNumber,
    title: typeof raw.title === "string" ? raw.title : undefined,
    body: typeof raw.body === "string" ? raw.body : undefined,
  };
}
