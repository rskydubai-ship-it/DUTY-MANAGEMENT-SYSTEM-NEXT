"use client";

import React, { useState } from "react";
import { createPortal } from "react-dom";
import {
  ShieldCheck,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  X,
  Lock,
  Download,
  RefreshCw,
  Upload,
} from "lucide-react";

export interface SafetyPassData {
  passNumber: string;
  issueDate: string;
  expiryDate: string;
  expiryDateVerified?: boolean;
  expirySource?: string;
  uploadedAtIst?: string | null;
  hazardClearanceLevel: string;
  passImageData: string;
  issuedByAdmin: string;
  signedUrl?: string | null;
  signedUrlExpiresIn?: number | null;
  mimeType?: string | null;
  fileSizeBytes?: number | null;
  originalFilename?: string | null;
  uploadedVia?: string | null;
  hasUploadedPass?: boolean;
  updatedAt?: string | null;
}

interface SafetyPassModalProps {
  isOpen: boolean;
  onClose: () => void;
  employeeName: string;
  spNumber: string;
  safetyPass: SafetyPassData | null;
  loading?: boolean;
  downloadUrl?: string;
  statusLabel?: string;
  statusSeverity?: "CRITICAL" | "WARNING" | "OK" | "NONE";
  expiryDateDisplay?: string | null;
  expiryDateVerified?: boolean;
  onRefresh?: () => Promise<void> | void;
  onReplaceClick?: () => void;
}

function isAndroidWebView(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Android/i.test(navigator.userAgent) && /; wv\)/i.test(navigator.userAgent);
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let chunk = "";
    for (let j = 0; j < slice.length; j++) {
      chunk += String.fromCharCode(slice[j]);
    }
    binary += chunk;
  }
  return btoa(binary);
}

export default function SafetyPassModal({
  isOpen,
  onClose,
  employeeName,
  spNumber,
  safetyPass,
  loading = false,
  downloadUrl,
  statusLabel,
  statusSeverity,
  expiryDateDisplay,
  expiryDateVerified,
  onRefresh,
  onReplaceClick,
}: SafetyPassModalProps) {
  const [zoom, setZoom] = useState(1);
  const [downloading, setDownloading] = useState(false);
  const [downloadMsg, setDownloadMsg] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const imageSrc = safetyPass?.signedUrl || safetyPass?.passImageData || "";
  const imgLoadError = Boolean(imageSrc && failedSrc === imageSrc);

  if (!isOpen || typeof document === "undefined") return null;

  const resolvedDownloadUrl =
    downloadUrl ||
    `/api/safety-pass?download=1&spNumber=${encodeURIComponent(spNumber)}`;

  const handleDownload = async () => {
    if (downloading || !safetyPass) return;
    setDownloading(true);
    setDownloadMsg(null);

    try {
      const res = await fetch(resolvedDownloadUrl, { cache: "no-store" });
      if (!res.ok) {
        setDownloadMsg("Unable to download Safety Pass right now.");
        return;
      }

      const contentType = res.headers.get("Content-Type") || "image/png";
      const ext = contentType.includes("jpeg") || contentType.includes("jpg")
        ? "jpg"
        : contentType.includes("svg")
          ? "svg"
          : "png";
      const safeFileName = `${spNumber.replace(/[^A-Z0-9_-]/gi, "")}_Safety_Pass.${ext}`;
      const blob = await res.blob();

      // 1. Installed Android Capacitor APK: save natively via @capacitor/filesystem & share
      try {
        const capCore = await import("@capacitor/core");
        if (capCore.Capacitor?.isNativePlatform?.()) {
          const { Filesystem, Directory } = await import("@capacitor/filesystem");
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const base64Data = bytesToBase64(bytes);

          const saved = await Filesystem.writeFile({
            path: `DutyManagement/${safeFileName}`,
            data: base64Data,
            directory: Directory.Documents,
            recursive: true,
          }).catch(() =>
            Filesystem.writeFile({
              path: safeFileName,
              data: base64Data,
              directory: Directory.Cache,
            })
          );

          try {
            const { Share } = await import("@capacitor/share");
            await Share.share({
              title: `Safety Pass - ${spNumber}`,
              text: `Safety Pass for ${employeeName} (${spNumber})`,
              url: saved.uri,
            });
          } catch {
            // User cancelled share sheet; file is still saved
          }

          setDownloadMsg(`Saved ${safeFileName}`);
          return;
        }
      } catch {
        // Not running in Capacitor native runtime — fall through to web download
      }

      // 2. Non-Capacitor Android WebView fallback
      if (isAndroidWebView()) {
        window.location.assign(resolvedDownloadUrl);
        setDownloadMsg(`Downloading ${safeFileName}...`);
        return;
      }

      // 3. Desktop & mobile browsers: standard Blob download
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = safeFileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 5_000);
      setDownloadMsg(`Downloaded ${safeFileName}`);
    } catch {
      setDownloadMsg("Download failed. Please check your connection and try again.");
    } finally {
      setDownloading(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[120] lg-modal-backdrop flex items-center justify-center p-3 sm:p-6">
      <div className="lg-modal-enter w-full max-w-3xl glass-card lg-holographic-rim rounded-[2rem] overflow-hidden flex flex-col max-h-[92dvh]">
        <div className="px-4 sm:px-6 py-4 bg-gradient-to-r from-[#060d1f] via-[#15285c] to-[#0d3b5c] text-white flex flex-wrap items-center justify-between gap-2 border-b border-white/15">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-teal-500/20 border border-teal-300/45 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-teal-300 lg-icon-glow" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-extrabold truncate">
                Safety Pass — {employeeName}
              </h3>
              <p className="text-xs text-cyan-200 font-mono truncate">
                SP: {spNumber}
                {safetyPass ? ` · #${safetyPass.passNumber}` : ""}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {safetyPass && imageSrc && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setZoom((z) => Math.max(0.75, +(z - 0.25).toFixed(2)))
                  }
                  className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 flex items-center justify-center cursor-pointer transition"
                  aria-label="Zoom out"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="text-xs font-mono font-bold px-1.5">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))
                  }
                  className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 flex items-center justify-center cursor-pointer transition"
                  aria-label="Zoom in"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 flex items-center justify-center cursor-pointer transition"
                  aria-label="Reset zoom"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownload()}
                  disabled={downloading}
                  className="h-9 px-3 rounded-full bg-teal-500/30 hover:bg-teal-500/50 border border-teal-300/40 text-teal-100 flex items-center gap-1.5 text-xs font-bold cursor-pointer transition disabled:opacity-50"
                  aria-label="Download safety pass"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">
                    {downloading ? "Saving..." : "Download"}
                  </span>
                </button>
                {onReplaceClick && (
                  <button
                    type="button"
                    data-testid="sp-viewer-replace-btn"
                    onClick={onReplaceClick}
                    className="h-9 px-3 rounded-full bg-blue-500/35 hover:bg-blue-500/55 border border-cyan-300/45 text-cyan-50 flex items-center gap-1.5 text-xs font-extrabold cursor-pointer transition"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Replace Pass</span>
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-full bg-rose-500/25 hover:bg-rose-500/45 border border-rose-300/30 text-rose-100 flex items-center justify-center cursor-pointer transition"
              aria-label="Close safety pass"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {loading ? (
          <div className="p-8 sm:p-12 text-center">
            <p className="text-sm font-bold text-slate-600 dark:text-slate-300">
              Loading Safety Pass certificate...
            </p>
          </div>
        ) : !safetyPass || !imageSrc ? (
          <div className="p-8 sm:p-12 text-center">
            <div className="w-16 h-16 mx-auto rounded-2xl lg-subpanel flex items-center justify-center">
              <Lock className="w-7 h-7 text-slate-400" />
            </div>
            <h4 className="mt-4 text-base font-extrabold">
              Safety Pass Not Uploaded
            </h4>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              No safety pass image is currently linked to SP{" "}
              <span className="font-mono font-semibold">{spNumber}</span>.
              Contact your Administrator.
            </p>
          </div>
        ) : imgLoadError ? (
          <div className="p-8 sm:p-12 text-center space-y-3">
            <p className="text-sm font-bold text-rose-600 dark:text-rose-300">
              Safety Pass secure link expired or failed to load.
            </p>
            {onRefresh && (
              <button
                type="button"
                onClick={() => void onRefresh()}
                className="px-4 py-2 rounded-xl lg-btn lg-btn-teal text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh Secure Link</span>
              </button>
            )}
          </div>
        ) : (
          <>
            <div
              className="flex-1 overflow-auto p-4 sm:p-8 flex items-center justify-center bg-slate-950/20 dark:bg-slate-950/60"
              style={{ touchAction: "pan-x pan-y pinch-zoom" }}
            >
              <div
                className="transition-transform duration-200 origin-center"
                style={{ transform: `scale(${zoom})` }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={imageSrc}
                  alt={`Safety Pass for ${employeeName}`}
                  onError={() => setFailedSrc(imageSrc)}
                  className="max-w-full h-auto rounded-2xl shadow-2xl border border-white/30 select-none"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-white/15 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 dark:text-slate-200">
              <div className="flex flex-wrap items-center gap-2">
                {statusLabel && (
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-black ${
                      statusSeverity === "CRITICAL"
                        ? "bg-red-600 text-white"
                        : statusSeverity === "WARNING"
                          ? "bg-amber-500/20 border border-amber-400/50 text-amber-800 dark:text-amber-200"
                          : statusSeverity === "OK"
                            ? "bg-emerald-500/20 border border-emerald-400/50 text-emerald-800 dark:text-emerald-200"
                            : "bg-slate-500/15 text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    {statusLabel}
                  </span>
                )}
                <span className="flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-teal-500 shrink-0" />
                  <span>
                    Clearance:{" "}
                    <strong>
                      {safetyPass.hazardClearanceLevel || "Standard"}
                    </strong>
                  </span>
                </span>
              </div>
              <span className="font-mono text-[11px]">
                {downloadMsg ? (
                  <strong className="text-teal-600 dark:text-teal-300">
                    {downloadMsg}
                  </strong>
                ) : (
                  <>
                    Expiry:{" "}
                    <strong>
                      {expiryDateDisplay ||
                        (expiryDateVerified || safetyPass.expiryDateVerified
                          ? safetyPass.expiryDate
                          : "Requires Validation")}
                    </strong>{" "}
                    (By {safetyPass.issuedByAdmin})
                  </>
                )}
              </span>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}
