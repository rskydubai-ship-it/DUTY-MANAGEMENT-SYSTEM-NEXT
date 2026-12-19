"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import LiquidGlassCard from "@/components/LiquidGlassCard";
import {
  APP_DISPLAY_NAME,
  APP_PACKAGE_ID,
  evaluateAppUpdateDecision,
  PINNED_RELEASE_CERT_SHA256,
  type AppUpdateDecision,
  type AppVersionConfig,
  type InstalledAndroidAppInfo,
} from "@/lib/app-update";

interface DownloadProgressEvent {
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
}

interface AppUpdaterNativePlugin {
  getInstalledInfo(): Promise<{
    packageName: string;
    versionName: string;
    versionCode: number;
    signingCertSha256: string;
    matchesPinnedReleaseCert: boolean;
  }>;
  canRequestPackageInstalls(): Promise<{ granted: boolean }>;
  openInstallPermissionSettings(): Promise<{ opened: boolean }>;
  cancelDownload(): Promise<{ cancelled: boolean }>;
  downloadAndVerifyApk(options: {
    downloadUrl: string;
    expectedSha256: string;
    expectedCertSha256: string;
    expectedPackageId: string;
  }): Promise<{
    verified: boolean;
    packageName: string;
    versionName: string;
    versionCode: number;
    sha256: string;
    certSha256: string;
    installedCertMatches: boolean;
    requiresReinstallMigration: boolean;
  }>;
  installVerifiedApk(): Promise<{
    launched: boolean;
    permissionRequired: boolean;
  }>;
  addListener(
    eventName: "downloadProgress",
    listenerFunc: (event: DownloadProgressEvent) => void
  ): Promise<PluginListenerHandle>;
}

const AppUpdaterNative = registerPlugin<AppUpdaterNativePlugin>("AppUpdater");

const RESUME_CHECK_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes
const SESSION_DISMISSED_VC_KEY = "dms_android_update_dismissed_vc";

function readSessionDismissedVersionCode(): number | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_DISMISSED_VC_KEY);
    if (!raw) return null;
    const num = Number(raw);
    return Number.isInteger(num) && num >= 1 ? num : null;
  } catch {
    return null;
  }
}

function writeSessionDismissedVersionCode(vc: number): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(SESSION_DISMISSED_VC_KEY, String(vc));
  } catch {
    // Storage unavailable in restricted WebView context; in-memory state still applies
  }
}

type UpdateFlowPhase =
  | "IDLE"
  | "DOWNLOADING"
  | "VERIFYING"
  | "PERMISSION_REQUIRED"
  | "INSTALLER_OPENED"
  | "ERROR";

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getPreviewSimulationInstalledInfo(): InstalledAndroidAppInfo | null {
  if (typeof window === "undefined") return null;
  // Strictly allow URL-param preview simulation ONLY on localhost or Vercel Preview domains
  // — NEVER enabled on Production (`duty-management-system-next.vercel.app`).
  const host = window.location.hostname.toLowerCase();
  const isPreviewHost =
    host === "localhost" ||
    host === "127.0.0.1" ||
    host.endsWith("-rskydubai-8194.vercel.app");
  if (!isPreviewHost) return null;

  const params = new URLSearchParams(window.location.search);
  const vcRaw = params.get("__test_android_vc");
  if (!vcRaw) return null;
  const vc = Number(vcRaw);
  if (!Number.isInteger(vc) || vc < 1) return null;

  const certParam = params.get("__test_android_cert");
  return {
    packageName: APP_PACKAGE_ID,
    versionName: `1.0.${vc}`,
    versionCode: vc,
    signingCertSha256: certParam || PINNED_RELEASE_CERT_SHA256,
  };
}

/**
 * In-App Automatic Android APK Update Checker.
 *
 * Runs strictly inside the installed Capacitor 7 Android app (zero impact on
 * desktop/mobile web users). Checks `/api/app/version` on launch and foreground
 * resume (rate-limited), verifies SHA-256 + pinned release certificate natively,
 * and hands off to Android's official Package Installer via FileProvider.
 */
export default function AndroidAppUpdater() {
  const [decision, setDecision] = useState<AppUpdateDecision | null>(null);
  const [installedInfo, setInstalledInfo] =
    useState<InstalledAndroidAppInfo | null>(null);
  const [dismissedVersionCode, setDismissedVersionCode] = useState<number | null>(
    () => readSessionDismissedVersionCode()
  );
  const [phase, setPhase] = useState<UpdateFlowPhase>("IDLE");
  const [progress, setProgress] = useState<DownloadProgressEvent>({
    downloadedBytes: 0,
    totalBytes: 0,
    percent: 0,
  });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSignatureBlocked, setIsSignatureBlocked] = useState<boolean>(false);

  const lastCheckedAtRef = useRef<number>(0);
  const checkingRef = useRef<boolean>(false);
  const isNativeAndroidRef = useRef<boolean>(false);

  const checkForUpdates = useCallback(async (force = false) => {
    if (checkingRef.current) return;
    const now = Date.now();
    if (!force && now - lastCheckedAtRef.current < RESUME_CHECK_COOLDOWN_MS) {
      return;
    }

    const nativeAndroid =
      Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
    isNativeAndroidRef.current = nativeAndroid;

    const simulated = nativeAndroid ? null : getPreviewSimulationInstalledInfo();
    if (!nativeAndroid && !simulated) {
      return;
    }

    checkingRef.current = true;
    try {
      let currentInstalled: InstalledAndroidAppInfo | null = simulated;
      if (nativeAndroid) {
        const info = await AppUpdaterNative.getInstalledInfo();
        currentInstalled = {
          packageName: info.packageName,
          versionName: info.versionName,
          versionCode: Number(info.versionCode),
          signingCertSha256: info.signingCertSha256 || "",
        };
      }

      if (!currentInstalled) return;
      // Explicitly disable production update checks, downloads, and installer handoffs
      // on staging or any non-production package ID.
      if (currentInstalled.packageName !== APP_PACKAGE_ID) {
        setInstalledInfo(currentInstalled);
        setDecision(null);
        return;
      }
      setInstalledInfo(currentInstalled);

      // Offline / unreachable server: fail silently, never crash or block startup
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        return;
      }

      const res = await fetch("/api/app/version", {
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return;
      const rawConfig = await res.json();
      lastCheckedAtRef.current = Date.now();

      const nextDecision = evaluateAppUpdateDecision({
        installed: currentInstalled,
        rawConfig,
      });

      if (
        nextDecision.status === "OPTIONAL_UPDATE" ||
        nextDecision.status === "MANDATORY_UPDATE"
      ) {
        setDecision(nextDecision);
      } else {
        setDecision(null);
      }
    } catch {
      // Safe diagnostic fallback: offline or server unavailable never crashes or blocks app
    } finally {
      checkingRef.current = false;
    }
  }, []);

  useEffect(() => {
    const startTimer = setTimeout(() => {
      void checkForUpdates(true);
    }, 1200);

    let appStateHandle: PluginListenerHandle | null = null;
    let progressHandle: PluginListenerHandle | null = null;

    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
      void CapacitorApp.addListener("appStateChange", ({ isActive }) => {
        if (isActive) {
          void checkForUpdates(false);
        }
      }).then((h) => {
        appStateHandle = h;
      });

      void AppUpdaterNative.addListener("downloadProgress", (evt) => {
        setProgress(evt);
        if (evt.percent >= 100) {
          setPhase("VERIFYING");
        }
      }).then((h) => {
        progressHandle = h;
      });
    }

    return () => {
      clearTimeout(startTimer);
      void appStateHandle?.remove();
      void progressHandle?.remove();
    };
  }, [checkForUpdates]);

  const handleLaunchInstaller = useCallback(async () => {
    if (installedInfo && installedInfo.packageName !== APP_PACKAGE_ID) {
      return;
    }
    setErrorMessage(null);
    try {
      const installRes = await AppUpdaterNative.installVerifiedApk();
      if (installRes.permissionRequired) {
        setPhase("PERMISSION_REQUIRED");
        return;
      }
      if (installRes.launched) {
        setPhase("INSTALLER_OPENED");
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Unable to open Android Package Installer.";
      setIsSignatureBlocked(/signature|certificate|sha-256/i.test(msg));
      setErrorMessage(msg);
      setPhase("ERROR");
    }
  }, [installedInfo]);

  const handleStartUpdate = useCallback(
    async (config: AppVersionConfig) => {
      setErrorMessage(null);
      setIsSignatureBlocked(false);
      setProgress({ downloadedBytes: 0, totalBytes: config.sizeBytes || 0, percent: 0 });

      if (!isNativeAndroidRef.current) {
        // Preview/browser simulation fallback: open direct verified HTTPS download link
        window.open(config.downloadUrl, "_blank", "noopener,noreferrer");
        return;
      }

      if (installedInfo && installedInfo.packageName !== APP_PACKAGE_ID) {
        return;
      }
      setPhase("DOWNLOADING");
      try {
        const res = await AppUpdaterNative.downloadAndVerifyApk({
          downloadUrl: config.downloadUrl,
          expectedSha256: config.sha256,
          expectedCertSha256: PINNED_RELEASE_CERT_SHA256,
          expectedPackageId: APP_PACKAGE_ID,
        });

        if (!res.verified) {
          setErrorMessage("APK verification failed. Please retry.");
          setPhase("ERROR");
          return;
        }

        await handleLaunchInstaller();
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Update download or verification failed. Please retry.";
        setIsSignatureBlocked(/signature|certificate|mismatch/i.test(msg));
        setErrorMessage(msg);
        setPhase("ERROR");
      }
    },
    [handleLaunchInstaller, installedInfo]
  );

  const handleOpenSettings = async () => {
    try {
      await AppUpdaterNative.openInstallPermissionSettings();
    } catch {
      setErrorMessage(
        "Open Android Settings → Apps → Special app access → Install unknown apps → Allow Duty Management System, then tap Retry Install."
      );
    }
  };

  const handleLater = () => {
    if (!decision?.config || decision.status === "MANDATORY_UPDATE") return;
    if (phase === "DOWNLOADING") {
      void AppUpdaterNative.cancelDownload().catch(() => {});
    }
    setPhase("IDLE");
    setErrorMessage(null);
    writeSessionDismissedVersionCode(decision.config.versionCode);
    setDismissedVersionCode(decision.config.versionCode);
  };

  if (
    !decision ||
    !decision.config ||
    (decision.status !== "OPTIONAL_UPDATE" &&
      decision.status !== "MANDATORY_UPDATE")
  ) {
    return null;
  }

  const isMandatory = decision.status === "MANDATORY_UPDATE";
  if (!isMandatory && dismissedVersionCode === decision.config.versionCode) {
    return null;
  }

  if (typeof document === "undefined") {
    return null;
  }

  const cfg = decision.config;
  const isBusy = phase === "DOWNLOADING" || phase === "VERIFYING";

  return createPortal(
    <div
      role={isMandatory ? "alertdialog" : "dialog"}
      aria-modal="true"
      data-testid="android-update-modal"
      data-update-mode={isMandatory ? "MANDATORY" : "OPTIONAL"}
      data-latest-version-code={cfg.versionCode}
      className="fixed inset-0 z-[160] lg-modal-backdrop flex items-center justify-center p-4"
      onClick={isMandatory || isBusy ? undefined : handleLater}
    >
      <LiquidGlassCard
        className="lg-modal-enter w-full max-w-md rounded-[2rem] p-6 space-y-4 border border-cyan-400/40"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center text-white shadow-lg border border-white/30 shrink-0 ${
                isMandatory
                  ? "bg-gradient-to-br from-rose-600 via-orange-500 to-amber-500"
                  : "bg-gradient-to-br from-blue-600 via-violet-600 to-cyan-500"
              }`}
            >
              {isMandatory ? (
                <ShieldAlert className="w-6 h-6 lg-icon-glow" />
              ) : (
                <Sparkles className="w-6 h-6 lg-icon-glow" />
              )}
            </div>
            <div>
              <span
                className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border ${
                  isMandatory
                    ? "bg-rose-500/20 border-rose-400/50 text-rose-700 dark:text-rose-200"
                    : "bg-cyan-500/18 border-cyan-400/50 text-blue-700 dark:text-cyan-200"
                }`}
              >
                {isMandatory ? "Mandatory Security Update" : "Update Available"}
              </span>
              <h3 className="text-base sm:text-lg font-black tracking-tight mt-0.5 text-slate-900 dark:text-white">
                {isMandatory ? "UPDATE REQUIRED" : "NEW UPDATE AVAILABLE!"}
              </h3>
            </div>
          </div>

          {!isMandatory && !isBusy && (
            <button
              type="button"
              onClick={handleLater}
              aria-label="Close update popup"
              data-testid="android-update-close"
              className="w-8 h-8 lg-circle-btn flex items-center justify-center cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Version Info Card */}
        <div className="p-3.5 rounded-2xl lg-subpanel space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-black text-slate-900 dark:text-white">
              {APP_DISPLAY_NAME}
            </span>
            <span className="px-2.5 py-0.5 rounded-full font-mono font-black text-[11px] bg-blue-600/15 border border-blue-400/40 text-blue-700 dark:text-cyan-300">
              Version {cfg.latestVersion}
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {isMandatory
              ? "A new version of Duty Management System is required to continue using the app securely."
              : cfg.releaseNotes}
          </p>
          {isMandatory && cfg.releaseNotes && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 border-t border-white/15 pt-2">
              {cfg.releaseNotes}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-mono text-slate-500 dark:text-slate-400 pt-1">
            {installedInfo && (
              <span>
                Installed: v{installedInfo.versionName} (#{installedInfo.versionCode})
              </span>
            )}
            <span>Latest: #{cfg.versionCode}</span>
            {cfg.sizeBytes ? <span>Size: {formatBytes(cfg.sizeBytes)}</span> : null}
          </div>
        </div>

        {/* One-time Debug -> Permanent Release Keystore Migration Notice */}
        {decision.requiresReinstallMigration && (
          <div className="p-3 rounded-2xl bg-amber-500/15 border border-amber-400/45 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
            <div>
              <p className="font-extrabold">One-Time Release Signing Upgrade</p>
              <p className="mt-0.5 leading-snug">
                Your current app uses an older test signature. If Android reports a package
                conflict, uninstall this version once and install v{cfg.latestVersion}. All
                employee, attendance, and salary records are stored safely in the cloud.
              </p>
            </div>
          </div>
        )}

        {/* Download & Verification Progress */}
        {(phase === "DOWNLOADING" || phase === "VERIFYING") && (
          <div className="p-3.5 rounded-2xl lg-subpanel space-y-2">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="flex items-center gap-1.5 text-blue-700 dark:text-cyan-300">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>
                  {phase === "VERIFYING"
                    ? "Verifying SHA-256 & signing certificate..."
                    : "Downloading signed APK..."}
                </span>
              </span>
              <span className="font-mono font-black">
                {progress.percent >= 0 ? `${progress.percent}%` : "..."}
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-300/50 dark:bg-slate-800/80 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-blue-600 via-cyan-500 to-violet-500 transition-[width] duration-200"
                style={{
                  width: `${Math.max(4, Math.min(100, progress.percent >= 0 ? progress.percent : 30))}%`,
                }}
              />
            </div>
            {progress.downloadedBytes > 0 && (
              <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 text-right">
                {formatBytes(progress.downloadedBytes)}
                {progress.totalBytes > 0 ? ` / ${formatBytes(progress.totalBytes)}` : ""}
              </p>
            )}
          </div>
        )}

        {/* Official Unknown-App-Sources Permission Guidance */}
        {phase === "PERMISSION_REQUIRED" && (
          <div className="p-3.5 rounded-2xl bg-blue-500/15 border border-blue-400/45 text-xs space-y-2.5 text-slate-800 dark:text-slate-100">
            <div className="flex items-start gap-2">
              <Settings className="w-4 h-4 shrink-0 mt-0.5 text-cyan-500" />
              <div>
                <p className="font-extrabold">Allow App Updates in Android Settings</p>
                <p className="text-[11px] opacity-85 mt-0.5">
                  The APK passed SHA-256 and certificate verification. Enable{" "}
                  <strong>Allow from this source</strong> for Duty Management System in
                  Android&apos;s official settings, then tap <strong>Retry Install</strong>.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleOpenSettings()}
                className="flex-1 py-2 px-3 rounded-xl lg-btn lg-btn-electric text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Settings</span>
              </button>
              <button
                type="button"
                onClick={() => void handleLaunchInstaller()}
                className="flex-1 py-2 px-3 rounded-xl lg-btn lg-btn-teal text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry Install</span>
              </button>
            </div>
          </div>
        )}

        {/* Installer Hand-Off Confirmation */}
        {phase === "INSTALLER_OPENED" && (
          <div className="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-400/45 text-xs text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-500" />
            <div>
              <p className="font-extrabold">Verified APK Ready — Confirm in Android Installer</p>
              <p className="text-[11px] mt-0.5 opacity-90">
                SHA-256 and signing certificate verified. Follow Android&apos;s installation prompt
                to finish updating. If cancelled, tap Update again anytime.
              </p>
            </div>
          </div>
        )}

        {/* Error / Signature Mismatch Block */}
        {phase === "ERROR" && errorMessage && (
          <div className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-400/45 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-500" />
            <div>
              <p className="font-extrabold">
                {isSignatureBlocked
                  ? "Installation Blocked — Signature Security Check Failed"
                  : "Update Could Not Complete"}
              </p>
              <p className="text-[11px] mt-0.5">{errorMessage}</p>
            </div>
          </div>
        )}

        {/* Security Assurance Footnote */}
        <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          <span>Verified via HTTPS, SHA-256 checksum &amp; pinned release signature</span>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2.5 pt-1">
          {!isMandatory && (
            <button
              type="button"
              data-testid="android-update-later"
              disabled={isBusy}
              onClick={handleLater}
              className="flex-1 py-2.5 rounded-2xl lg-btn-glass text-xs font-extrabold cursor-pointer disabled:opacity-45"
            >
              LATER
            </button>
          )}
          <button
            type="button"
            data-testid="android-update-confirm"
            disabled={isBusy || isSignatureBlocked}
            onClick={() => void handleStartUpdate(cfg)}
            className="flex-1 py-2.5 rounded-2xl lg-btn lg-btn-electric text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
          >
            {isBusy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{phase === "VERIFYING" ? "VERIFYING..." : "DOWNLOADING..."}</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                <span>
                  {phase === "ERROR"
                    ? "RETRY UPDATE"
                    : isMandatory
                      ? "UPDATE NOW"
                      : "UPDATE"}
                </span>
              </>
            )}
          </button>
        </div>
      </LiquidGlassCard>
    </div>,
    document.body
  );
}
