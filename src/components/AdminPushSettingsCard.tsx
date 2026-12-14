"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Send,
  Smartphone,
} from "lucide-react";
import LiquidGlassCard from "./LiquidGlassCard";
import {
  checkAndroidPushPermission,
  getCachedFcmToken,
  isNativeAndroidPlatform,
  triggerAndroidPushRegistration,
  type AndroidNotificationPermissionState,
} from "@/lib/android-push-client";
import type { AdminPushStatusPayload } from "@/lib/push-notifications-types";

interface AdminPushSettingsCardProps {
  onNotice: (type: "success" | "error", msg: string) => void;
}

export default function AdminPushSettingsCard({
  onNotice,
}: AdminPushSettingsCardProps) {
  const [status, setStatus] = useState<AdminPushStatusPayload | null>(null);
  const [permission, setPermission] =
    useState<AndroidNotificationPermissionState>("web_unsupported");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const isAndroid = isNativeAndroidPlatform();

  const loadStatus = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      const [perm, cachedToken] = await Promise.all([
        checkAndroidPushPermission(),
        Promise.resolve(getCachedFcmToken()),
      ]);
      setPermission(perm);

      const url = cachedToken
        ? `/api/admin/push-tokens?deviceToken=${encodeURIComponent(cachedToken)}`
        : "/api/admin/push-tokens";
      const res = await fetch(url, { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        setStatus(json.status || null);
      }
    } catch {
      // Non-blocking
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadStatus(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadStatus]);

  const handleToggleThisDevice = async () => {
    const token = getCachedFcmToken();
    if (!token || (isAndroid && !status?.currentDeviceRegistered)) {
      if (!isAndroid) {
        onNotice(
          "error",
          "Open the installed Android app to register this device for FCM push notifications."
        );
        return;
      }
      setBusy(true);
      try {
        const perm = await triggerAndroidPushRegistration(true);
        setPermission(perm);
        if (perm === "denied") {
          onNotice(
            "error",
            "Notification permission is denied. Enable it in Android Settings → Apps → Duty Management System → Notifications."
          );
        } else {
          await loadStatus(false);
          onNotice(
            "success",
            "Android device registered for Admin push notifications."
          );
          setTimeout(() => void loadStatus(false), 1500);
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    const nextEnabled = !(status?.currentDeviceEnabled ?? false);
    setBusy(true);
    try {
      const res = await fetch("/api/admin/push-tokens", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceToken: token, enabled: nextEnabled }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotice("error", json.error || "Unable to update device notification setting.");
        return;
      }
      if (json.status) setStatus(json.status);
      onNotice("success", json.message || "Notification preference updated.");
    } catch {
      onNotice("error", "Unable to update device notification setting.");
    } finally {
      setBusy(false);
    }
  };

  const handleSendTest = async () => {
    setBusy(true);
    try {
      const token = getCachedFcmToken();
      const res = await fetch("/api/admin/push-tokens", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SEND_TEST",
          deviceToken: token || undefined,
        }),
      });
      const json = await res.json();
      if (json.status) setStatus(json.status);
      if (!res.ok || !json.success) {
        onNotice(
          "error",
          json.error || json.message || "Unable to send test notification."
        );
        return;
      }
      onNotice("success", json.message || "Test notification sent.");
    } catch {
      onNotice("error", "Unable to send test notification right now.");
    } finally {
      setBusy(false);
    }
  };

  const permissionBadge =
    permission === "granted"
      ? {
          label: "Granted",
          cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-400/40",
        }
      : permission === "denied"
        ? {
            label: "Denied (Android Settings)",
            cls: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-400/40",
          }
        : permission === "prompt"
          ? {
              label: "Not Requested Yet",
              cls: "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-400/40",
            }
          : {
              label: "Web Browser (Android App Required)",
              cls: "bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-400/35",
            };

  return (
    <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h4 className="text-sm font-extrabold flex items-center gap-2">
            <Bell className="w-4 h-4 text-cyan-400 lg-icon-glow" />
            <span>Android Push Notifications (All Authorized Admins)</span>
          </h4>
          <p className="text-xs text-slate-600 dark:text-slate-300/85">
            Free Firebase Cloud Messaging (Spark Plan / FCM HTTP v1) alerts for
            new employee approval requests. Disabling this device never affects
            other Admins.
          </p>
        </div>
        <button
          type="button"
          disabled={loading || busy}
          onClick={() => void loadStatus()}
          className="w-8 h-8 rounded-full lg-btn-glass flex items-center justify-center text-slate-600 dark:text-cyan-300 cursor-pointer shrink-0 disabled:opacity-50"
          title="Refresh push notification status"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
          />
        </button>
      </div>

      {/* Migration / Firebase Server Setup Notices */}
      {status && !status.migration0010Applied && (
        <div className="p-3 rounded-2xl bg-amber-500/15 border border-amber-400/45 text-amber-900 dark:text-amber-200 text-xs font-semibold flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <span>
            Database migration <code>0010_admin_push_notifications.sql</code> is
            not applied on this database yet.
          </span>
        </div>
      )}

      {status && status.migration0010Applied && !status.firebaseConfigured && (
        <div className="p-3 rounded-2xl bg-amber-500/15 border border-amber-400/45 text-amber-900 dark:text-amber-200 text-xs font-semibold flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <span>
            Firebase Spark Admin SDK server credentials not configured yet
            (missing: {status.missingFirebaseVars.join(", ")}). Employee
            approval requests continue working normally; live FCM delivery
            activates automatically once configured.
          </span>
        </div>
      )}

      {/* Compact Status Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
        <div className="p-3 rounded-2xl lg-subpanel space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            FCM Server
          </div>
          <div className="font-extrabold flex items-center gap-1.5">
            {status?.firebaseConfigured ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span className="text-emerald-700 dark:text-emerald-300">
                  Spark Ready
                </span>
              </>
            ) : (
              <span className="text-amber-700 dark:text-amber-300">
                Setup Pending
              </span>
            )}
          </div>
        </div>

        <div className="p-3 rounded-2xl lg-subpanel space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            This Device
          </div>
          <div className="font-extrabold">
            {status?.currentDeviceRegistered ? (
              status.currentDeviceEnabled ? (
                <span className="text-emerald-700 dark:text-emerald-300">
                  Enabled
                </span>
              ) : (
                <span className="text-rose-600 dark:text-rose-300">
                  Paused (This Device)
                </span>
              )
            ) : isAndroid ? (
              <span className="text-amber-700 dark:text-amber-300">
                Not Registered
              </span>
            ) : (
              <span className="text-slate-500 dark:text-slate-400">
                Web Session
              </span>
            )}
          </div>
        </div>

        <div className="p-3 rounded-2xl lg-subpanel space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Your Active Phones
          </div>
          <div className="font-black text-sm">
            {status?.myActiveDeviceCount ?? 0}
          </div>
        </div>

        <div className="p-3 rounded-2xl lg-subpanel space-y-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            All Admin Devices
          </div>
          <div className="font-black text-sm">
            {status?.totalAuthorizedAdminDevices ?? 0}{" "}
            <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
              ({status?.totalActiveAdmins ?? 0} admin
              {(status?.totalActiveAdmins ?? 0) === 1 ? "" : "s"})
            </span>
          </div>
        </div>
      </div>

      {/* Android Notification Permission Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs p-3 rounded-2xl lg-subpanel">
        <div className="flex items-center gap-2">
          <Smartphone className="w-4 h-4 text-blue-500 dark:text-cyan-300 shrink-0" />
          <span className="font-bold">Android Notification Permission:</span>
        </div>
        <span
          className={`px-2.5 py-0.5 rounded-full border text-[11px] font-extrabold ${permissionBadge.cls}`}
        >
          {permissionBadge.label}
        </span>
      </div>

      {permission === "denied" && (
        <div className="p-3 rounded-2xl bg-rose-500/12 border border-rose-400/40 text-xs text-rose-800 dark:text-rose-200 space-y-1">
          <p className="font-extrabold">Notifications are blocked in Android</p>
          <p>
            To receive approval alerts on this phone, open{" "}
            <strong>
              Android Settings → Apps → Duty Management System → Notifications
            </strong>{" "}
            and turn on <strong>Allow notifications</strong> (and keep battery
            usage unrestricted for timely delivery).
          </p>
        </div>
      )}

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          disabled={busy || loading}
          onClick={() => void handleToggleThisDevice()}
          className="px-4 py-2 rounded-xl lg-btn-glass text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {busy ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : status?.currentDeviceEnabled ? (
            <BellOff className="w-3.5 h-3.5 text-rose-500" />
          ) : (
            <Bell className="w-3.5 h-3.5 text-emerald-500" />
          )}
          <span>
            {status?.currentDeviceRegistered
              ? status.currentDeviceEnabled
                ? "Disable on This Device"
                : "Enable on This Device"
              : "Register This Android Device"}
          </span>
        </button>

        <button
          type="button"
          disabled={busy || loading || !status?.migration0010Applied}
          onClick={() => void handleSendTest()}
          className="px-4 py-2 rounded-xl lg-btn lg-btn-electric text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {busy ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Send className="w-3.5 h-3.5" />
          )}
          <span>Send Test Notification</span>
        </button>
      </div>
    </LiquidGlassCard>
  );
}
