"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import LiquidGlassCard from "@/components/LiquidGlassCard";
import {
  APP_BASELINE_VERSION_CODE,
  APP_PACKAGE_ID,
  APP_SIGNING_KEY_ALIAS,
  PINNED_RELEASE_CERT_SHA256,
  type AppUpdateMode,
  type AppVersionConfig,
} from "@/lib/app-update";

interface AdminAppUpdateSectionProps {
  onNotice: (type: "success" | "error", msg: string) => void;
}

interface AdminPolicyPayload {
  updateAvailable: boolean;
  updateMode: AppUpdateMode;
  minimumSupportedVersionCode: number;
  latestVersionOverride: string | null;
  versionCodeOverride: number | null;
  downloadUrlOverride: string | null;
  sha256Override: string | null;
  releaseNotesOverride: string | null;
  publishedAtOverride: string | null;
  updatedBy: string;
  updatedAt: string;
}

interface AdminAppUpdateResponse {
  migration0009Applied: boolean;
  publishedGithubVersion: AppVersionConfig | null;
  adminPolicy: AdminPolicyPayload | null;
  effectiveConfig: AppVersionConfig;
  packageId: string;
  keyAlias: string;
  pinnedCertSha256: string;
}

export default function AdminAppUpdateSection({
  onNotice,
}: AdminAppUpdateSectionProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [data, setData] = useState<AdminAppUpdateResponse | null>(null);

  const [updateAvailable, setUpdateAvailable] = useState(true);
  const [updateMode, setUpdateMode] = useState<AppUpdateMode>("OPTIONAL");
  const [minSupported, setMinSupported] = useState(APP_BASELINE_VERSION_CODE);
  const [releaseNotesOverride, setReleaseNotesOverride] = useState("");
  const [latestVersionOverride, setLatestVersionOverride] = useState("");
  const [versionCodeOverride, setVersionCodeOverride] = useState("");
  const [downloadUrlOverride, setDownloadUrlOverride] = useState("");
  const [sha256Override, setSha256Override] = useState("");
  const [showAdvancedOverrides, setShowAdvancedOverrides] = useState(false);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/app-update", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) {
        onNotice("error", json.error || "Failed to load Android update settings.");
        return;
      }
      setData(json);
      const pol: AdminPolicyPayload | null = json.adminPolicy || null;
      if (pol) {
        setUpdateAvailable(Boolean(pol.updateAvailable));
        setUpdateMode(pol.updateMode === "MANDATORY" ? "MANDATORY" : "OPTIONAL");
        setMinSupported(pol.minimumSupportedVersionCode || APP_BASELINE_VERSION_CODE);
        setReleaseNotesOverride(pol.releaseNotesOverride || "");
        setLatestVersionOverride(pol.latestVersionOverride || "");
        setVersionCodeOverride(
          pol.versionCodeOverride ? String(pol.versionCodeOverride) : ""
        );
        setDownloadUrlOverride(pol.downloadUrlOverride || "");
        setSha256Override(pol.sha256Override || "");
      }
    } catch {
      onNotice("error", "Network error loading Android update settings.");
    } finally {
      setLoading(false);
    }
  }, [onNotice]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadConfig();
    }, 0);
    return () => clearTimeout(t);
  }, [loadConfig]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/admin/app-update", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          updateAvailable,
          updateMode,
          minimumSupportedVersionCode: minSupported,
          releaseNotesOverride: releaseNotesOverride.trim() || null,
          latestVersionOverride: latestVersionOverride.trim() || null,
          versionCodeOverride: versionCodeOverride.trim()
            ? Number(versionCodeOverride.trim())
            : null,
          downloadUrlOverride: downloadUrlOverride.trim() || null,
          sha256Override: sha256Override.trim() || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onNotice("error", json.error || "Unable to save Android update policy.");
        return;
      }
      onNotice("success", json.message || "Android update policy saved.");
      await loadConfig();
    } catch {
      onNotice("error", "Network error saving Android update policy.");
    } finally {
      setSaving(false);
    }
  };

  const migrationReady = data?.migration0009Applied !== false;
  const effective = data?.effectiveConfig;

  return (
    <div className="lg-page-enter space-y-5" data-testid="admin-app-updates-section">
      {/* Header & Pinned Permanent Signing Identity */}
      <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-600 via-violet-600 to-cyan-500 text-white flex items-center justify-center shadow-lg border border-white/30 shrink-0">
              <Smartphone className="w-5 h-5 lg-icon-glow" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-black tracking-tight">
                Android APK Release &amp; In-App Update Manager
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300/80">
                Manage OPTIONAL / MANDATORY updates, minimum version policy, and verified HTTPS
                APK distribution for <span className="font-mono font-bold">{APP_PACKAGE_ID}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadConfig()}
            disabled={loading || saving}
            className="w-9 h-9 lg-circle-btn flex items-center justify-center text-slate-700 dark:text-cyan-300 cursor-pointer disabled:opacity-50"
            title="Refresh Android Update Status"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>

        {/* Pinned Signing Identity Info (Public Fingerprint Only) */}
        <div className="p-4 rounded-2xl lg-subpanel border border-emerald-400/35 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-black flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="w-4 h-4" />
              <span>Pinned Permanent Release Signing Identity</span>
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/15 border border-emerald-400/45 text-emerald-700 dark:text-emerald-200 font-mono">
              Alias: {data?.keyAlias || APP_SIGNING_KEY_ALIAS}
            </span>
          </div>
          <p className="text-[11px] font-mono break-all text-slate-700 dark:text-cyan-200">
            SHA-256: {data?.pinnedCertSha256 || PINNED_RELEASE_CERT_SHA256}
          </p>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">
            Both GitHub Actions release verification and the native Android updater reject any APK
            whose signing certificate does not match this permanent fingerprint.
          </p>
        </div>

        {/* Live Effective Version Summary */}
        {effective && (
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <div className="p-3 rounded-2xl lg-subpanel">
              <div className="text-[10px] font-bold uppercase opacity-75">Effective Status</div>
              <div
                data-testid="admin-app-update-status"
                className={`mt-1 text-sm font-black ${
                  effective.updateAvailable
                    ? "text-emerald-700 dark:text-emerald-300"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                {effective.updateAvailable ? "PUBLISHED" : "PAUSED / NONE"}
              </div>
            </div>
            <div className="p-3 rounded-2xl lg-subpanel">
              <div className="text-[10px] font-bold uppercase opacity-75">Latest Version</div>
              <div className="mt-1 text-sm font-black font-mono text-blue-700 dark:text-cyan-300">
                v{effective.latestVersion} (#{effective.versionCode})
              </div>
            </div>
            <div className="p-3 rounded-2xl lg-subpanel">
              <div className="text-[10px] font-bold uppercase opacity-75">Update Mode</div>
              <div
                data-testid="admin-app-update-mode-badge"
                className={`mt-1 text-sm font-black ${
                  effective.updateMode === "MANDATORY"
                    ? "text-rose-600 dark:text-rose-300"
                    : "text-violet-700 dark:text-violet-300"
                }`}
              >
                {effective.updateMode}
              </div>
            </div>
            <div className="p-3 rounded-2xl lg-subpanel">
              <div className="text-[10px] font-bold uppercase opacity-75">Min Version Code</div>
              <div className="mt-1 text-sm font-black font-mono">
                #{effective.minimumSupportedVersionCode}
              </div>
            </div>
          </div>
        )}

        {effective?.downloadUrl && (
          <div className="p-3 rounded-2xl lg-subpanel flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="font-bold text-slate-700 dark:text-slate-200 truncate">
                APK URL: <span className="font-mono">{effective.downloadUrl}</span>
              </div>
              {effective.sha256 && (
                <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate">
                  SHA-256: {effective.sha256}
                </div>
              )}
            </div>
            <a
              href={effective.downloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-xl lg-btn-glass text-[11px] font-extrabold inline-flex items-center gap-1 shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-cyan-500" />
              <span>Test Link</span>
            </a>
          </div>
        )}

        {/* Migration 0009 Prerequisite Banner if Not Yet Applied */}
        {!loading && !migrationReady && (
          <div className="p-4 rounded-2xl bg-amber-500/15 border border-amber-400/45 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
            <div className="space-y-1">
              <p className="font-extrabold">
                Policy Table Setup Required to Save Custom Overrides
              </p>
              <p className="text-[11px]">
                <span className="font-mono font-bold">
                  drizzle/0009_app_update_settings.sql
                </span>{" "}
                is not applied in this environment yet. Public{" "}
                <span className="font-mono">/api/app/version</span> continues serving the
                published GitHub Release <span className="font-mono">version.json</span> safely.
                Apply migration 0009 after review to save Admin overrides here.
              </p>
            </div>
          </div>
        )}
      </LiquidGlassCard>

      {/* Admin Policy Configuration Form */}
      <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-4">
        <h4 className="text-sm font-black">Update Delivery Policy</h4>

        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              data-testid="admin-app-mode-optional"
              disabled={saving || !migrationReady}
              onClick={() => setUpdateMode("OPTIONAL")}
              className={`p-3.5 rounded-2xl text-left border transition cursor-pointer disabled:opacity-50 ${
                updateMode === "OPTIONAL"
                  ? "bg-cyan-500/16 border-cyan-400/70 ring-2 ring-cyan-400/60"
                  : "lg-btn-glass border-white/25"
              }`}
            >
              <div className="text-xs font-black">OPTIONAL (Recommended)</div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300/85 mt-1">
                Shows UPDATE and LATER buttons. Users can defer until the next app launch.
              </p>
            </button>

            <button
              type="button"
              data-testid="admin-app-mode-mandatory"
              disabled={saving || !migrationReady}
              onClick={() => setUpdateMode("MANDATORY")}
              className={`p-3.5 rounded-2xl text-left border transition cursor-pointer disabled:opacity-50 ${
                updateMode === "MANDATORY"
                  ? "bg-rose-500/16 border-rose-400/70 ring-2 ring-rose-400/60"
                  : "lg-btn-glass border-white/25"
              }`}
            >
              <div className="text-xs font-black text-rose-700 dark:text-rose-200">
                MANDATORY (Blocks Older APKs)
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300/85 mt-1">
                Blocks apps below Minimum Supported Version Code with UPDATE NOW only.
              </p>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="app-min-vc"
                className="text-xs font-extrabold mb-1 block"
              >
                Minimum Supported Version Code *
              </label>
              <input
                id="app-min-vc"
                data-testid="admin-app-min-vc"
                type="number"
                min={1}
                max={999999}
                disabled={saving || !migrationReady}
                value={minSupported}
                onChange={(e) =>
                  setMinSupported(Math.max(1, Math.trunc(Number(e.target.value) || 1)))
                }
                className="w-full rounded-2xl px-3.5 py-2.5 text-sm font-mono font-bold lg-input text-slate-900 dark:text-white"
              />
            </div>

            <div className="flex items-end pb-1">
              <label className="inline-flex items-center gap-2.5 text-xs font-extrabold cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="admin-app-published-toggle"
                  disabled={saving || !migrationReady}
                  checked={updateAvailable}
                  onChange={(e) => setUpdateAvailable(e.target.checked)}
                  className="w-4 h-4 accent-cyan-500 rounded"
                />
                <span>Publish Update Notification to Installed Android Apps</span>
              </label>
            </div>
          </div>

          <div>
            <label
              htmlFor="app-release-notes"
              className="text-xs font-extrabold mb-1 block"
            >
              Release Notes Override (Optional — leave blank to use GitHub Release notes)
            </label>
            <textarea
              id="app-release-notes"
              data-testid="admin-app-release-notes"
              rows={2}
              maxLength={600}
              disabled={saving || !migrationReady}
              value={releaseNotesOverride}
              onChange={(e) => setReleaseNotesOverride(e.target.value)}
              placeholder="Android improvements, stability fixes, and native updates..."
              className="w-full rounded-2xl px-3.5 py-2.5 text-xs lg-input text-slate-900 dark:text-white resize-none"
            />
          </div>

          {/* Optional Advanced Artifact Overrides */}
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowAdvancedOverrides((v) => !v)}
              className="text-xs font-extrabold text-blue-600 dark:text-cyan-300 hover:underline cursor-pointer"
            >
              {showAdvancedOverrides
                ? "Hide Advanced Artifact Overrides ▲"
                : "Show Advanced Artifact Overrides (Version / URL / SHA-256) ▼"}
            </button>

            {showAdvancedOverrides && (
              <div className="mt-3 p-4 rounded-2xl lg-subpanel grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold block mb-1">
                    Latest Version Override (e.g. 1.0.13)
                  </label>
                  <input
                    type="text"
                    data-testid="admin-app-version-override"
                    disabled={saving || !migrationReady}
                    value={latestVersionOverride}
                    onChange={(e) => setLatestVersionOverride(e.target.value)}
                    placeholder="Leave blank to use GitHub Release"
                    className="w-full rounded-xl px-3 py-2 text-xs font-mono lg-input text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold block mb-1">
                    Version Code Override (integer)
                  </label>
                  <input
                    type="number"
                    data-testid="admin-app-vc-override"
                    min={1}
                    disabled={saving || !migrationReady}
                    value={versionCodeOverride}
                    onChange={(e) => setVersionCodeOverride(e.target.value)}
                    placeholder="e.g. 13"
                    className="w-full rounded-xl px-3 py-2 text-xs font-mono lg-input text-slate-900 dark:text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="text-[11px] font-bold block mb-1">
                    HTTPS APK Download URL Override
                  </label>
                  <input
                    type="url"
                    data-testid="admin-app-url-override"
                    disabled={saving || !migrationReady}
                    value={downloadUrlOverride}
                    onChange={(e) => setDownloadUrlOverride(e.target.value)}
                    placeholder="https://github.com/rskydubai-ship-it/DUTY-MANAGEMENT-SYSTEM-NEXT/releases/download/..."
                    className="w-full rounded-xl px-3 py-2 text-xs font-mono lg-input text-slate-900 dark:text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="text-[11px] font-bold block mb-1">
                    APK File SHA-256 Override (64 hex chars)
                  </label>
                  <input
                    type="text"
                    data-testid="admin-app-sha-override"
                    disabled={saving || !migrationReady}
                    value={sha256Override}
                    onChange={(e) => setSha256Override(e.target.value)}
                    placeholder="64-character SHA-256 hex checksum of signed release APK"
                    className="w-full rounded-xl px-3 py-2 text-xs font-mono lg-input text-slate-900 dark:text-white"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              data-testid="admin-app-save-btn"
              disabled={saving || !migrationReady}
              className="px-5 py-2.5 rounded-2xl lg-btn lg-btn-electric text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Save Update Policy</span>
                </>
              )}
            </button>
          </div>
        </form>
      </LiquidGlassCard>
    </div>
  );
}
