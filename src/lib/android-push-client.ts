"use client";

import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { LocalNotifications } from "@capacitor/local-notifications";
import {
  ANDROID_APPROVAL_CHANNEL_DESCRIPTION,
  ANDROID_APPROVAL_CHANNEL_ID,
  ANDROID_APPROVAL_CHANNEL_NAME,
  parsePushDeepLinkData,
  PENDING_APPROVAL_DEEPLINK_STORAGE_KEY,
  type PushDeepLinkPayload,
} from "./push-notifications-types";

const DEVICE_ID_STORAGE_KEY = "dms_android_push_device_id";
const CACHED_TOKEN_STORAGE_KEY = "dms_android_fcm_token";
const PERMISSION_ASKED_STORAGE_KEY = "dms_android_push_perm_asked";

export type AndroidNotificationPermissionState =
  | "granted"
  | "denied"
  | "prompt"
  | "web_unsupported";

export function isNativeAndroidPlatform(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
  } catch {
    return false;
  }
}

export function getOrCreateAndroidDeviceId(): string {
  if (typeof window === "undefined") return "android-unknown";
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.length >= 8) return existing;
    const generated =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? `and-${crypto.randomUUID()}`
        : `and-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `and-${Date.now()}`;
  }
}

export function getCachedFcmToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(CACHED_TOKEN_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

export function setCachedFcmToken(token: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (token) {
      window.localStorage.setItem(CACHED_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(CACHED_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted WebViews
  }
}

export function savePendingApprovalDeepLink(payload: PushDeepLinkPayload): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      PENDING_APPROVAL_DEEPLINK_STORAGE_KEY,
      JSON.stringify(payload)
    );
  } catch {
    // Ignore storage errors
  }
}

export function readPendingApprovalDeepLink(): PushDeepLinkPayload | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(
      PENDING_APPROVAL_DEEPLINK_STORAGE_KEY
    );
    if (!raw) return null;
    return parsePushDeepLinkData(JSON.parse(raw) as Record<string, unknown>);
  } catch {
    return null;
  }
}

export function clearPendingApprovalDeepLink(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(PENDING_APPROVAL_DEEPLINK_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export async function ensureAndroidApprovalChannel(): Promise<void> {
  if (!isNativeAndroidPlatform()) return;
  const channelSpec = {
    id: ANDROID_APPROVAL_CHANNEL_ID,
    name: ANDROID_APPROVAL_CHANNEL_NAME,
    description: ANDROID_APPROVAL_CHANNEL_DESCRIPTION,
    importance: 4 as const, // IMPORTANCE_HIGH (heads-up WhatsApp-style alert + sound + lock screen)
    visibility: 1 as const, // VISIBILITY_PUBLIC
    sound: "default",
    vibration: true,
    lights: true,
  };
  await Promise.allSettled([
    PushNotifications.createChannel(channelSpec),
    LocalNotifications.createChannel(channelSpec),
  ]);
}

export async function checkAndroidPushPermission(): Promise<AndroidNotificationPermissionState> {
  if (!isNativeAndroidPlatform()) return "web_unsupported";
  try {
    const perm = await PushNotifications.checkPermissions();
    if (perm.receive === "granted") return "granted";
    if (perm.receive === "denied") return "denied";
    return "prompt";
  } catch {
    return "web_unsupported";
  }
}

export async function requestAndroidPushPermissionOnce(
  forcePrompt = false
): Promise<AndroidNotificationPermissionState> {
  if (!isNativeAndroidPlatform()) return "web_unsupported";
  try {
    const current = await checkAndroidPushPermission();
    if (current === "granted") return "granted";

    // Never repeatedly harass the user if they already denied notification permission
    const alreadyAsked =
      typeof window !== "undefined" &&
      window.localStorage.getItem(PERMISSION_ASKED_STORAGE_KEY) === "1";

    if (current === "denied" && !forcePrompt) {
      return "denied";
    }
    if (alreadyAsked && !forcePrompt) {
      return current;
    }

    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(PERMISSION_ASKED_STORAGE_KEY, "1");
      } catch {
        // Ignore storage error
      }
    }

    const res = await PushNotifications.requestPermissions();
    if (res.receive === "granted") {
      await LocalNotifications.requestPermissions().catch(() => {});
      return "granted";
    }
    return res.receive === "denied" ? "denied" : "prompt";
  } catch {
    return "denied";
  }
}

export async function syncAdminFcmTokenWithServer(
  token: string
): Promise<boolean> {
  try {
    const deviceId = getOrCreateAndroidDeviceId();
    const res = await fetch("/api/admin/push-tokens", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceToken: token,
        deviceId,
        deviceLabel: "Android Mobile App",
      }),
    });
    if (res.ok) {
      setCachedFcmToken(token);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function deactivateCurrentAdminPushDeviceOnLogout(): Promise<void> {
  const token = getCachedFcmToken();
  if (!token) return;
  try {
    await fetch("/api/admin/push-tokens", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceToken: token }),
    });
  } catch {
    // Non-blocking on logout
  }
}

function stableNotificationIntId(eventKey: string): number {
  let hash = 0;
  for (let i = 0; i < eventKey.length; i++) {
    hash = (hash * 31 + eventKey.charCodeAt(i)) | 0;
  }
  return Math.abs(hash % 2_000_000_000) + 1;
}

export interface AttachAndroidPushListenersOptions {
  isAdminAuthenticated: () => boolean;
  onTokenSynced?: (token: string) => void;
  onRegistrationError?: (message: string) => void;
  onDeepLinkTap?: (payload: PushDeepLinkPayload) => void;
}

let listenersReadyPromise: Promise<void> | null = null;

/**
 * Attaches Capacitor 7 PushNotifications + LocalNotifications listeners cleanly:
 * - Background / closed / locked notifications are shown natively by Android OS FCM.
 * - Foreground notifications fire `pushNotificationReceived` and are displayed ONCE
 *   via LocalNotifications (deduplicated by `eventKey`) so zero duplicates appear.
 * - Notification taps from ANY app state trigger `onDeepLinkTap` and persist the
 *   pending deep link in `sessionStorage` so logged-out Admins route right after login.
 */
export async function attachAndroidPushListeners(
  options: AttachAndroidPushListenersOptions
): Promise<() => void> {
  if (!isNativeAndroidPlatform()) {
    return () => {};
  }

  let resolveReady!: () => void;
  listenersReadyPromise = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  const seenForegroundKeys = new Set<string>();
  const handles: PluginListenerHandle[] = [];

  try {
    await ensureAndroidApprovalChannel();

    const handleTap = (rawData: Record<string, unknown> | undefined) => {
      const parsed = parsePushDeepLinkData(rawData);
      if (!parsed) return;
      savePendingApprovalDeepLink(parsed);
      options.onDeepLinkTap?.(parsed);
    };

    handles.push(
      await PushNotifications.addListener("registration", (tokenObj) => {
        const fcmToken = String(tokenObj?.value || "").trim();
        if (!fcmToken) return;
        setCachedFcmToken(fcmToken);
        if (options.isAdminAuthenticated()) {
          void syncAdminFcmTokenWithServer(fcmToken).then((ok) => {
            if (ok) options.onTokenSynced?.(fcmToken);
          });
        }
      })
    );

    handles.push(
      await PushNotifications.addListener("registrationError", (err) => {
        const msg =
          err && typeof err === "object" && "error" in err
            ? String((err as { error?: unknown }).error || "FCM registration failed.")
            : "FCM registration failed.";
        options.onRegistrationError?.(msg);
      })
    );

    handles.push(
      await PushNotifications.addListener("pushNotificationReceived", (notif) => {
        const rawData = (notif?.data || {}) as Record<string, unknown>;
        const eventKey = String(
          rawData.eventKey || notif?.id || `${notif?.title}:${notif?.body}`
        );
        if (seenForegroundKeys.has(eventKey)) {
          return; // Prevent any duplicate foreground notification
        }
        seenForegroundKeys.add(eventKey);
        if (seenForegroundKeys.size > 100) {
          const oldest = seenForegroundKeys.values().next().value;
          if (oldest) seenForegroundKeys.delete(oldest);
        }

        const title =
          notif?.title ||
          (typeof rawData.title === "string" ? rawData.title : "") ||
          "New Approval Required";
        const body =
          notif?.body ||
          (typeof rawData.body === "string" ? rawData.body : "") ||
          "An employee submitted a request awaiting Admin approval.";

        void LocalNotifications.schedule({
          notifications: [
            {
              id: stableNotificationIntId(eventKey),
              title,
              body,
              channelId: ANDROID_APPROVAL_CHANNEL_ID,
              sound: "default",
              smallIcon: "ic_launcher",
              extra: rawData,
            },
          ],
        }).catch(() => {});
      })
    );

    handles.push(
      await PushNotifications.addListener(
        "pushNotificationActionPerformed",
        (action) => {
          const rawData = (action?.notification?.data || {}) as Record<
            string,
            unknown
          >;
          handleTap(rawData);
        }
      )
    );

    handles.push(
      await LocalNotifications.addListener(
        "localNotificationActionPerformed",
        (action) => {
          const rawData = (action?.notification?.extra || {}) as Record<
            string,
            unknown
          >;
          handleTap(rawData);
        }
      )
    );
  } finally {
    resolveReady();
  }

  return () => {
    listenersReadyPromise = null;
    for (const h of handles) {
      void h.remove().catch(() => {});
    }
  };
}

export async function triggerAndroidPushRegistration(
  forcePermissionPrompt = false
): Promise<AndroidNotificationPermissionState> {
  if (!isNativeAndroidPlatform()) return "web_unsupported";
  if (listenersReadyPromise) {
    await listenersReadyPromise;
  }
  await ensureAndroidApprovalChannel();
  const perm = await requestAndroidPushPermissionOnce(forcePermissionPrompt);
  if (perm === "granted") {
    // Re-sync cached FCM token immediately (prevents post-logout re-login delay)
    const cached = getCachedFcmToken();
    if (cached) {
      await syncAdminFcmTokenWithServer(cached);
    }
    try {
      await PushNotifications.register();
    } catch {
      // Handled safely via registrationError listener
    }
  }
  return perm;
}
