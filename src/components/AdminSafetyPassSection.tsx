"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import LiquidGlassCard from "./LiquidGlassCard";
import type { SafetyPassData } from "./SafetyPassModal";
import type {
  SafetyPassDashboardPayload,
  SafetyPassDashboardRow,
} from "@/lib/safety-pass-expiry-service";
import {
  inspectSafetyPassFilename,
  validateSafetyPassImageBytes,
} from "@/lib/safety-pass-validation";
import {
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Search,
  RefreshCw,
  Upload,
  Eye,
  BellRing,
  SlidersHorizontal,
  FileArchive,
  ChevronLeft,
  ChevronRight,
  Loader2,
  X,
  CalendarClock,
  Users,
} from "lucide-react";

const BulkSafetyPassUpload = dynamic(() => import("./BulkSafetyPassUpload"), {
  ssr: false,
});

const SafetyPassModal = dynamic(() => import("./SafetyPassModal"), {
  ssr: false,
});

type FilterMode =
  | "ALL"
  | "EXPIRED"
  | "ABOUT_TO_EXPIRE"
  | "VALID"
  | "UNVERIFIED_EXPIRY"
  | "NOT_ISSUED";

interface IndividualValidationResponse {
  valid: boolean;
  parsed?: {
    fileName: string;
    spNumber: string;
    expiryDate: string;
    expiryDateDisplay: string;
    formatType: string;
    mimeType: string;
    sizeBytes: number;
    width?: number;
    height?: number;
  };
  willReplaceExisting?: boolean;
  previousPass?: {
    originalFilename: string | null;
    expiryDate: string | null;
    expiryDateDisplay: string | null;
    expiryDateVerified: boolean;
    uploadedAtIst: string | null;
    issuedByAdmin: string | null;
  } | null;
  error?: string;
}

interface IndividualSuccessInfo {
  isReplacement: boolean;
  message: string;
  spNumber: string;
  employeeName: string;
  fileName: string;
  expiryDateDisplay: string;
  previousFileName: string | null;
  previousExpiryDateDisplay: string | null;
  uploadedAtIst: string;
}

interface AdminSafetyPassSectionProps {
  onRefreshGlobal?: () => Promise<void> | void;
  onNotice?: (type: "success" | "error", msg: string) => void;
  initialSelectedSp?: string | null;
  onConsumedInitialSp?: () => void;
}

const PAGE_SIZE = 25;

export default function AdminSafetyPassSection({
  onRefreshGlobal,
  onNotice,
  initialSelectedSp,
  onConsumedInitialSp,
}: AdminSafetyPassSectionProps) {
  const [dashboard, setDashboard] = useState<SafetyPassDashboardPayload | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [filterMode, setFilterMode] = useState<FilterMode>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);
  const [showBulkZip, setShowBulkZip] = useState(false);

  // Configurable expiry warning threshold
  const [thresholdInput, setThresholdInput] = useState("30");
  const [savingThreshold, setSavingThreshold] = useState(false);
  const [checkingAlerts, setCheckingAlerts] = useState(false);
  const [alertSweepBanner, setAlertSweepBanner] = useState<string | null>(null);

  // Persistent dashboard-level confirmation banner for individual upload/replace
  const [lastUploadSuccess, setLastUploadSuccess] =
    useState<IndividualSuccessInfo | null>(null);

  // Safety Pass Viewer modal state
  const [viewerEmp, setViewerEmp] = useState<SafetyPassDashboardRow | null>(
    null
  );
  const [viewerPass, setViewerPass] = useState<SafetyPassData | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);

  // Individual Upload / Replace modal state
  const [uploadEmp, setUploadEmp] = useState<SafetyPassDashboardRow | null>(
    null
  );
  const [indFile, setIndFile] = useState<File | null>(null);
  const [indPreviewUrl, setIndPreviewUrl] = useState<string | null>(null);
  const [indLocalError, setIndLocalError] = useState<string | null>(null);
  const [indValidating, setIndValidating] = useState(false);
  const [indValidation, setIndValidation] =
    useState<IndividualValidationResponse | null>(null);
  const [indConfirmReplace, setIndConfirmReplace] = useState(false);
  const [indSubmitting, setIndSubmitting] = useState(false);
  const [indSuccess, setIndSuccess] = useState<IndividualSuccessInfo | null>(
    null
  );
  const indFileInputRef = useRef<HTMLInputElement | null>(null);
  const consumedDeepLinkSpRef = useRef<string | null>(null);

  const fetchDashboard = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/admin/safety-passes/dashboard", {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) {
        setLoadError(
          json?.error || "Failed to load Safety Pass Management Dashboard."
        );
        return;
      }
      const data = json as SafetyPassDashboardPayload;
      setDashboard(data);
      setThresholdInput(String(data.settings?.expiringSoonDays ?? 30));
    } catch {
      setLoadError("Network error while loading Safety Pass Dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/admin/safety-passes/dashboard", {
          cache: "no-store",
        });
        const json = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setLoadError(
            json?.error || "Failed to load Safety Pass Management Dashboard."
          );
          return;
        }
        const data = json as SafetyPassDashboardPayload;
        setDashboard(data);
        setThresholdInput(String(data.settings?.expiringSoonDays ?? 30));
      } catch {
        if (!cancelled) {
          setLoadError("Network error while loading Safety Pass Dashboard.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Revoke object preview URL on cleanup
  useEffect(() => {
    return () => {
      if (indPreviewUrl) URL.revokeObjectURL(indPreviewUrl);
    };
  }, [indPreviewUrl]);

  const openIndividualUploadModal = useCallback(
    (emp: SafetyPassDashboardRow) => {
      if (indPreviewUrl) {
        URL.revokeObjectURL(indPreviewUrl);
      }
      setUploadEmp(emp);
      setIndFile(null);
      setIndPreviewUrl(null);
      setIndLocalError(null);
      setIndValidation(null);
      setIndConfirmReplace(false);
      setIndSubmitting(false);
      setIndSuccess(null);
      if (indFileInputRef.current) {
        indFileInputRef.current.value = "";
      }
    },
    [indPreviewUrl]
  );

  // Deep-link handling: when Admin taps an expired Safety Pass notification,
  // auto-select the affected employee and open their individual upload/replace modal
  useEffect(() => {
    const cleanSp = (initialSelectedSp || "").trim().toUpperCase();
    if (!cleanSp || !dashboard || consumedDeepLinkSpRef.current === cleanSp) {
      return;
    }
    const target = dashboard.employees.find(
      (e) => e.spNumber.trim().toUpperCase() === cleanSp
    );
    if (!target) return;

    consumedDeepLinkSpRef.current = cleanSp;
    const timer = window.setTimeout(() => {
      setSearchQuery(target.spNumber);
      setFilterMode("ALL");
      openIndividualUploadModal(target);
      onConsumedInitialSp?.();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [initialSelectedSp, dashboard, openIndividualUploadModal, onConsumedInitialSp]);

  const handleOpenViewer = async (emp: SafetyPassDashboardRow) => {
    setViewerEmp(emp);
    setViewerPass(null);
    setViewerLoading(true);
    try {
      const res = await fetch(
        `/api/safety-pass?spNumber=${encodeURIComponent(emp.spNumber)}`,
        { cache: "no-store" }
      );
      if (!res.ok) return;
      const json = await res.json();
      setViewerPass(json.safetyPass || null);
    } finally {
      setViewerLoading(false);
    }
  };

  const handleSaveThreshold = async () => {
    const days = parseInt(thresholdInput, 10);
    if (!Number.isFinite(days) || days < 7 || days > 180) {
      onNotice?.("error", "Expiry warning threshold must be between 7 and 180 days.");
      return;
    }
    setSavingThreshold(true);
    try {
      const res = await fetch("/api/admin/safety-passes/dashboard", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expiringSoonDays: days, criticalDays: 7 }),
      });
      const json = await res.json();
      if (!res.ok) {
        onNotice?.("error", json?.error || "Failed to update expiry threshold.");
        return;
      }
      onNotice?.("success", json.message || "Expiry warning threshold saved.");
      await fetchDashboard();
    } catch {
      onNotice?.("error", "Network error updating expiry threshold.");
    } finally {
      setSavingThreshold(false);
    }
  };

  const handleCheckAndNotifyExpired = async () => {
    if (checkingAlerts) return;
    setCheckingAlerts(true);
    setAlertSweepBanner(null);
    try {
      const res = await fetch("/api/admin/safety-passes/notifications", {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) {
        onNotice?.("error", json?.error || "Failed to dispatch expiry alerts.");
        return;
      }
      setAlertSweepBanner(json.message || "Expiry alert check completed.");
      onNotice?.("success", json.message || "Expiry alert check completed.");
      await fetchDashboard();
    } catch {
      onNotice?.("error", "Network error checking expired Safety Pass alerts.");
    } finally {
      setCheckingAlerts(false);
    }
  };

  const handleIndFileSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0] || null;
    if (indPreviewUrl) URL.revokeObjectURL(indPreviewUrl);
    setIndPreviewUrl(null);
    setIndLocalError(null);
    setIndValidation(null);
    setIndConfirmReplace(false);
    setIndSuccess(null);

    if (!file || !uploadEmp) {
      setIndFile(null);
      return;
    }

    setIndFile(file);

    // Client-side immediate filename + binary preview validation
    const inspection = inspectSafetyPassFilename(file.name);
    if (
      inspection.status !== "VALID_FILENAME" ||
      !inspection.spNumber ||
      !inspection.expiryDate
    ) {
      setIndLocalError(
        inspection.reason ||
          "Invalid filename. Expected SP_<SP_NUMBER>_VALID_DD_MM_YYYY.jpg (or legacy <SP_NUMBER>_GP_Valid_DD_MM_YYYY.png)."
      );
      return;
    }
    if (inspection.spNumber !== uploadEmp.spNumber.toUpperCase()) {
      setIndLocalError(
        `Filename SP Number (${inspection.spNumber}) does not match selected employee (${uploadEmp.spNumber}).`
      );
      return;
    }

    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const imgCheck = validateSafetyPassImageBytes(bytes, inspection.extension);
      if (!imgCheck.valid) {
        setIndLocalError(
          imgCheck.error || "Invalid or corrupted JPG/JPEG/PNG image file."
        );
        return;
      }
      const objUrl = URL.createObjectURL(file);
      setIndPreviewUrl(objUrl);
    } catch {
      setIndLocalError("Unable to read selected image file.");
    }
  };

  const handleValidateIndividual = async () => {
    if (!uploadEmp || !indFile || indValidating || indSubmitting) return;
    setIndValidating(true);
    setIndLocalError(null);
    setIndValidation(null);
    setIndConfirmReplace(false);
    setIndSuccess(null);

    try {
      const fd = new FormData();
      fd.append("spNumber", uploadEmp.spNumber);
      fd.append("mode", "VALIDATE");
      fd.append("file", indFile);

      const res = await fetch("/api/admin/safety-passes/individual", {
        method: "POST",
        body: fd,
      });
      const json = (await res.json()) as IndividualValidationResponse;
      if (!res.ok || !json.valid) {
        setIndLocalError(json.error || "Validation failed.");
        return;
      }
      setIndValidation(json);
    } catch {
      setIndLocalError("Network error while validating Safety Pass image.");
    } finally {
      setIndValidating(false);
    }
  };

  const handleSubmitIndividual = async () => {
    if (
      !uploadEmp ||
      !indFile ||
      !indValidation?.valid ||
      indSubmitting ||
      indValidating
    ) {
      return;
    }
    const isReplace = Boolean(indValidation.willReplaceExisting);
    if (isReplace && !indConfirmReplace) {
      setIndLocalError(
        "Please check the confirmation box before replacing the existing Safety Pass."
      );
      return;
    }

    setIndSubmitting(true);
    setIndLocalError(null);

    try {
      const fd = new FormData();
      fd.append("spNumber", uploadEmp.spNumber);
      fd.append("mode", "COMMIT");
      fd.append("confirmReplace", isReplace ? "true" : "false");
      fd.append("file", indFile);

      const res = await fetch("/api/admin/safety-passes/individual", {
        method: "POST",
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) {
        setIndLocalError(
          json?.error ||
            "Upload failed. Any existing valid Safety Pass remains unchanged."
        );
        onNotice?.("error", json?.error || "Safety Pass upload failed.");
        return;
      }

      const successObj: IndividualSuccessInfo = {
        isReplacement: Boolean(json.isReplacement),
        message:
          json.message ||
          (json.isReplacement
            ? "Safety Pass replaced successfully."
            : "Safety Pass uploaded successfully."),
        spNumber: uploadEmp.spNumber,
        employeeName: uploadEmp.fullName,
        fileName: json.safetyPass?.originalFilename || indFile.name,
        expiryDateDisplay:
          json.safetyPass?.expiryDateDisplay ||
          indValidation.parsed?.expiryDateDisplay ||
          "—",
        previousFileName: json.previousPass?.originalFilename || null,
        previousExpiryDateDisplay:
          json.previousPass?.expiryDateDisplay || null,
        uploadedAtIst: json.safetyPass?.uploadedAtIst || "",
      };

      setIndSuccess(successObj);
      setLastUploadSuccess(successObj);
      setIndFile(null);
      setIndValidation(null);
      setIndConfirmReplace(false);
      if (indFileInputRef.current) {
        indFileInputRef.current.value = "";
      }
      onNotice?.("success", successObj.message);
      await fetchDashboard();
      await onRefreshGlobal?.();
    } catch {
      const msg =
        "Network error while uploading Safety Pass. Previous valid Safety Pass remains intact.";
      setIndLocalError(msg);
      onNotice?.("error", msg);
    } finally {
      setIndSubmitting(false);
    }
  };

  const filteredEmployees = useMemo(() => {
    const list = dashboard?.employees || [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((e) => {
      if (filterMode === "EXPIRED" && e.status !== "EXPIRED") return false;
      if (filterMode === "ABOUT_TO_EXPIRE" && e.status !== "ABOUT_TO_EXPIRE")
        return false;
      if (filterMode === "VALID" && e.status !== "VALID") return false;
      if (
        filterMode === "UNVERIFIED_EXPIRY" &&
        e.status !== "UNVERIFIED_EXPIRY"
      )
        return false;
      if (filterMode === "NOT_ISSUED" && e.status !== "NOT_ISSUED")
        return false;

      if (!q) return true;
      return (
        e.spNumber.toLowerCase().includes(q) ||
        e.fullName.toLowerCase().includes(q) ||
        e.department.toLowerCase().includes(q)
      );
    });
  }, [dashboard?.employees, filterMode, searchQuery]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredEmployees.length / PAGE_SIZE)
  );
  const safePage = Math.min(page, totalPages);
  const pagedEmployees = filteredEmployees.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE
  );

  const renderStatusBadge = (row: SafetyPassDashboardRow) => {
    if (row.status === "EXPIRED") {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-red-600 text-white shadow-sm">
          <ShieldAlert className="w-3 h-3 shrink-0" />
          <span>EXPIRED</span>
        </span>
      );
    }
    if (row.status === "ABOUT_TO_EXPIRE") {
      const isCrit = row.severity === "CRITICAL";
      return (
        <span
          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black ${
            isCrit
              ? "bg-red-500/20 border border-red-500/65 text-red-700 dark:text-red-300"
              : "bg-amber-500/20 border border-amber-400/60 text-amber-800 dark:text-amber-200"
          }`}
        >
          <AlertTriangle className="w-3 h-3 shrink-0" />
          <span>{isCrit ? "CRITICAL EXPIRING" : "ABOUT TO EXPIRE"}</span>
        </span>
      );
    }
    if (row.status === "VALID") {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/20 border border-emerald-400/50 text-emerald-800 dark:text-emerald-200">
          <CheckCircle2 className="w-3 h-3 shrink-0" />
          <span>VALID</span>
        </span>
      );
    }
    if (row.status === "UNVERIFIED_EXPIRY") {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-500/15 border border-amber-400/50 text-amber-800 dark:text-amber-200">
          <AlertTriangle className="w-3 h-3 shrink-0" />
          <span>REQUIRES VALIDATION</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-500/15 border border-slate-400/35 text-slate-600 dark:text-slate-300">
        <span>NOT ISSUED</span>
      </span>
    );
  };

  if (loading && !dashboard) {
    return (
      <LiquidGlassCard className="rounded-[2rem] p-8 text-center text-sm text-slate-500 dark:text-slate-300">
        Loading Safety Pass Management Dashboard...
      </LiquidGlassCard>
    );
  }

  const summary = dashboard?.summary || {
    totalEmployees: 0,
    issuedCount: 0,
    notIssuedCount: 0,
    expiredCount: 0,
    aboutToExpireCount: 0,
    criticalExpiringCount: 0,
    validCount: 0,
    unverifiedExpiryCount: 0,
  };

  return (
    <div
      data-testid="admin-safety-pass-dashboard"
      className="lg-page-enter space-y-5"
    >
      {/* Header & Top Action Bar */}
      <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-sm sm:text-base font-black tracking-tight flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-teal-500 dark:text-teal-300 lg-icon-glow" />
              <span>SAFETY PASS MANAGEMENT DASHBOARD</span>
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300/85">
              Monitor employee Safety Pass issuance, expiry dates (Asia/Kolkata:{" "}
              <span className="font-mono font-bold">
                {dashboard?.todayDateIst || "IST"}
              </span>
              ), expired alerts, Bulk ZIP uploads, and individual renewals.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="sp-toggle-bulk-zip-btn"
              onClick={() => setShowBulkZip((v) => !v)}
              className="px-3.5 py-2 rounded-xl lg-btn lg-btn-electric text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              <FileArchive className="w-3.5 h-3.5" />
              <span>{showBulkZip ? "Hide Bulk ZIP Upload" : "Bulk ZIP Upload"}</span>
            </button>

            <button
              type="button"
              data-testid="sp-check-alerts-btn"
              disabled={checkingAlerts}
              onClick={() => void handleCheckAndNotifyExpired()}
              className="px-3.5 py-2 rounded-xl lg-btn lg-btn-teal text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {checkingAlerts ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <BellRing className="w-3.5 h-3.5" />
              )}
              <span>Check &amp; Notify Expired</span>
            </button>

            <button
              type="button"
              onClick={() => void fetchDashboard()}
              disabled={loading}
              className="px-3 py-2 rounded-xl lg-btn-glass text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Migration / Error Notices */}
        {loadError && (
          <div className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-400/50 text-rose-800 dark:text-rose-200 text-xs font-bold flex items-center gap-2">
            <XCircle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
        )}

        {dashboard && !dashboard.migration0012Applied && (
          <div className="p-3.5 rounded-2xl bg-amber-500/15 border border-amber-400/50 text-amber-800 dark:text-amber-200 text-xs font-semibold flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
            <span>
              Migration{" "}
              <span className="font-mono">
                0012_safety_pass_management.sql
              </span>{" "}
              is not yet applied on this database. Existing passes are shown as
              requiring expiry validation until migration 0012 is applied.
            </span>
          </div>
        )}

        {alertSweepBanner && (
          <div
            data-testid="sp-alert-sweep-banner"
            className="p-3 rounded-2xl bg-cyan-500/15 border border-cyan-400/45 text-cyan-900 dark:text-cyan-100 text-xs font-bold flex items-center justify-between gap-2"
          >
            <span className="flex items-center gap-2">
              <BellRing className="w-4 h-4 text-cyan-500 shrink-0" />
              <span>{alertSweepBanner}</span>
            </span>
            <button
              type="button"
              onClick={() => setAlertSweepBanner(null)}
              className="text-[10px] font-extrabold underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Persistent Individual Upload / Replacement Confirmation Banner */}
        {lastUploadSuccess && (
          <div
            role="status"
            data-testid="sp-dashboard-upload-confirmation"
            className="p-4 rounded-2xl bg-emerald-500/15 border border-emerald-400/55 text-emerald-950 dark:text-emerald-100 space-y-1.5 text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="font-black text-sm text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>{lastUploadSuccess.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setLastUploadSuccess(null)}
                className="px-2 py-0.5 rounded-lg bg-emerald-500/20 text-[10px] font-extrabold cursor-pointer"
              >
                Dismiss
              </button>
            </div>
            <div className="text-[11px] flex flex-wrap gap-x-4 gap-y-1">
              <span>
                Employee:{" "}
                <strong>
                  {lastUploadSuccess.employeeName} ({lastUploadSuccess.spNumber})
                </strong>
              </span>
              <span>
                File:{" "}
                <strong className="font-mono">
                  {lastUploadSuccess.fileName}
                </strong>
              </span>
              <span>
                Expiry:{" "}
                <strong className="font-mono">
                  {lastUploadSuccess.expiryDateDisplay}
                </strong>
              </span>
              {lastUploadSuccess.isReplacement &&
                lastUploadSuccess.previousFileName && (
                  <span className="opacity-80">
                    Replaced:{" "}
                    <span className="font-mono line-through">
                      {lastUploadSuccess.previousFileName}
                    </span>
                  </span>
                )}
            </div>
          </div>
        )}

        {/* 6 Mandatory Summary Cards (Calculated from Actual DB Records) */}
        <div
          data-testid="sp-summary-cards"
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5"
        >
          <button
            type="button"
            onClick={() => {
              setFilterMode("ALL");
              setPage(1);
            }}
            className="text-left p-3.5 rounded-2xl lg-subpanel border border-cyan-400/30 hover:border-cyan-400/60 transition cursor-pointer"
          >
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <Users className="w-3 h-3 text-cyan-500" />
              <span>Total Employees</span>
            </div>
            <div
              data-testid="sp-card-total"
              className="text-2xl font-black font-mono mt-1 text-slate-900 dark:text-white"
            >
              {summary.totalEmployees}
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setFilterMode("ALL");
              setPage(1);
            }}
            className="text-left p-3.5 rounded-2xl bg-blue-500/12 border border-blue-400/40 hover:border-blue-400/70 transition cursor-pointer"
          >
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-blue-700 dark:text-blue-300">
              Passes Issued
            </div>
            <div
              data-testid="sp-card-issued"
              className="text-2xl font-black font-mono mt-1 text-blue-800 dark:text-blue-200"
            >
              {summary.issuedCount}
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setFilterMode("NOT_ISSUED");
              setPage(1);
            }}
            className="text-left p-3.5 rounded-2xl bg-slate-500/12 border border-slate-400/35 hover:border-slate-400/70 transition cursor-pointer"
          >
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
              Not Yet Issued
            </div>
            <div
              data-testid="sp-card-not-issued"
              className="text-2xl font-black font-mono mt-1 text-slate-800 dark:text-slate-100"
            >
              {summary.notIssuedCount}
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setFilterMode("EXPIRED");
              setPage(1);
            }}
            className="text-left p-3.5 rounded-2xl bg-red-500/16 border border-red-500/55 hover:border-red-500 transition cursor-pointer"
          >
            <div className="text-[10px] font-black uppercase tracking-wider text-red-700 dark:text-red-300 flex items-center gap-1">
              <ShieldAlert className="w-3 h-3" />
              <span>Expired</span>
            </div>
            <div
              data-testid="sp-card-expired"
              className="text-2xl font-black font-mono mt-1 text-red-700 dark:text-red-200"
            >
              {summary.expiredCount}
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setFilterMode("ABOUT_TO_EXPIRE");
              setPage(1);
            }}
            className="text-left p-3.5 rounded-2xl bg-amber-500/16 border border-amber-400/55 hover:border-amber-400 transition cursor-pointer"
          >
            <div className="text-[10px] font-black uppercase tracking-wider text-amber-800 dark:text-amber-200">
              About to Expire (≤{dashboard?.settings.expiringSoonDays ?? 30}d)
            </div>
            <div
              data-testid="sp-card-expiring"
              className="text-2xl font-black font-mono mt-1 text-amber-900 dark:text-amber-100 flex items-baseline gap-1.5"
            >
              <span>{summary.aboutToExpireCount}</span>
              {summary.criticalExpiringCount > 0 && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-red-600 text-white font-black">
                  {summary.criticalExpiringCount} critical
                </span>
              )}
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setFilterMode("VALID");
              setPage(1);
            }}
            className="text-left p-3.5 rounded-2xl bg-emerald-500/14 border border-emerald-400/45 hover:border-emerald-400 transition cursor-pointer"
          >
            <div className="text-[10px] font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
              Valid Passes
            </div>
            <div
              data-testid="sp-card-valid"
              className="text-2xl font-black font-mono mt-1 text-emerald-800 dark:text-emerald-200"
            >
              {summary.validCount}
            </div>
          </button>
        </div>

        {/* Configurable Expiry Warning Threshold Control */}
        <div className="p-3 rounded-2xl lg-subpanel flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 font-bold text-slate-700 dark:text-slate-200">
            <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
            <span>
              Expiry Warning Window: 1–{dashboard?.settings.criticalDays ?? 7}{" "}
              days = Critical RED ·{" "}
              {(dashboard?.settings.criticalDays ?? 7) + 1}–
              {dashboard?.settings.expiringSoonDays ?? 30} days = About to
              Expire
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              Threshold (days):
            </label>
            <input
              type="number"
              min={7}
              max={180}
              value={thresholdInput}
              onChange={(e) => setThresholdInput(e.target.value)}
              className="w-16 rounded-lg px-2 py-1 text-xs font-mono font-bold lg-input text-slate-900 dark:text-white"
            />
            <button
              type="button"
              disabled={savingThreshold || !dashboard?.migration0012Applied}
              onClick={() => void handleSaveThreshold()}
              className="px-3 py-1 rounded-lg lg-btn lg-btn-electric text-[11px] font-extrabold cursor-pointer disabled:opacity-45"
            >
              {savingThreshold ? "Saving..." : "Save"}
            </button>
          </div>
        </div>
      </LiquidGlassCard>

      {/* Collapsible Bulk ZIP Upload Panel */}
      {showBulkZip && (
        <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6">
          <BulkSafetyPassUpload
            onUploadComplete={async () => {
              await fetchDashboard();
              await onRefreshGlobal?.();
            }}
            onNotice={onNotice}
          />
        </LiquidGlassCard>
      )}

      {/* Admin-Visible Expired Safety Pass Alerts Panel */}
      {(dashboard?.expiredAlerts?.length || 0) > 0 && (
        <LiquidGlassCard
          data-testid="sp-expired-alerts-panel"
          className="rounded-[2rem] p-5 sm:p-6 space-y-3 border border-red-500/45"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-black text-red-700 dark:text-red-300 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>
                SAFETY PASS EXPIRED ALERTS ({dashboard?.expiredAlerts.length})
              </span>
            </h4>
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Persisted in Admin Dashboard even if push delivery is unavailable
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {dashboard?.expiredAlerts.map((alert) => {
              const matchedEmp = dashboard.employees.find(
                (e) =>
                  e.spNumber.trim().toUpperCase() ===
                  alert.spNumber.trim().toUpperCase()
              );
              return (
                <div
                  key={alert.alertKey}
                  className="p-3.5 rounded-2xl bg-red-500/12 border border-red-500/45 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-black text-red-800 dark:text-red-200 truncate">
                      {alert.employeeName}{" "}
                      <span className="font-mono text-[11px]">
                        ({alert.spNumber})
                      </span>
                    </div>
                    <div className="text-[11px] text-red-700/90 dark:text-red-300 font-semibold">
                      Expiry Date:{" "}
                      <span className="font-mono font-bold">
                        {alert.expiryDateDisplay}
                      </span>{" "}
                      · Expired {alert.daysExpired} day
                      {alert.daysExpired === 1 ? "" : "s"} ago
                    </div>
                    <div className="text-[10px] text-slate-600 dark:text-slate-300">
                      Employee Safety Pass has expired. Please upload a renewed
                      Safety Pass.
                    </div>
                  </div>
                  {matchedEmp && (
                    <button
                      type="button"
                      onClick={() => openIndividualUploadModal(matchedEmp)}
                      className="px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-[11px] font-extrabold flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Upload className="w-3 h-3" />
                      <span>Replace Pass</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </LiquidGlassCard>
      )}

      {/* Searchable, Filterable & Priority-Sorted Employee Safety Pass Status Table */}
      <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {/* Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "ALL", label: `All (${summary.totalEmployees})` },
                { id: "EXPIRED", label: `Expired (${summary.expiredCount})` },
                {
                  id: "ABOUT_TO_EXPIRE",
                  label: `About to Expire (${summary.aboutToExpireCount})`,
                },
                {
                  id: "VALID",
                  label: `Valid (${summary.validCount})`,
                },
                ...(summary.unverifiedExpiryCount > 0
                  ? [
                      {
                        id: "UNVERIFIED_EXPIRY" as FilterMode,
                        label: `Requires Validation (${summary.unverifiedExpiryCount})`,
                      },
                    ]
                  : []),
                {
                  id: "NOT_ISSUED",
                  label: `Not Issued (${summary.notIssuedCount})`,
                },
              ] as Array<{ id: FilterMode; label: string }>
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                data-testid={`sp-filter-${f.id.toLowerCase()}`}
                onClick={() => {
                  setFilterMode(f.id);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded-full text-[11px] font-extrabold cursor-pointer transition ${
                  filterMode === f.id
                    ? f.id === "EXPIRED"
                      ? "bg-red-600 text-white"
                      : "lg-btn lg-btn-electric text-white"
                    : "lg-btn-glass text-slate-700 dark:text-slate-200"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Search Input */}
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-testid="sp-search-input"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search SP, Name, Department..."
              className="w-full rounded-xl pl-8 pr-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
            />
          </div>
        </div>

        {/* Employee Safety Pass Table */}
        <div className="overflow-x-auto rounded-2xl border border-slate-200/60 dark:border-white/10">
          <table
            data-testid="sp-status-table"
            className="w-full text-left text-xs"
          >
            <thead>
              <tr className="bg-slate-100/80 dark:bg-white/5 border-b border-slate-200/70 dark:border-white/10 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-3">SP Number</th>
                <th className="py-2.5 px-3">Employee Name</th>
                <th className="py-2.5 px-3">Department</th>
                <th className="py-2.5 px-3">Safety Pass Status</th>
                <th className="py-2.5 px-3">Expiry Date</th>
                <th className="py-2.5 px-3">Remaining Days</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/50 dark:divide-white/10">
              {pagedEmployees.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="py-8 text-center text-xs text-slate-500 dark:text-slate-400"
                  >
                    No employees match the current Safety Pass filter.
                  </td>
                </tr>
              ) : (
                pagedEmployees.map((row) => (
                  <tr
                    key={row.spNumber}
                    className={
                      row.status === "EXPIRED"
                        ? "bg-red-500/8"
                        : row.status === "ABOUT_TO_EXPIRE" &&
                            row.severity === "CRITICAL"
                          ? "bg-red-500/5"
                          : ""
                    }
                  >
                    <td className="py-2.5 px-3 font-mono font-extrabold text-cyan-700 dark:text-cyan-300 whitespace-nowrap">
                      {row.spNumber}
                    </td>
                    <td className="py-2.5 px-3 font-bold text-slate-900 dark:text-white">
                      <div>{row.fullName}</div>
                      {row.originalFilename && (
                        <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                          {row.originalFilename}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {row.department || "—"}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {renderStatusBadge(row)}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold whitespace-nowrap">
                      {row.expiryDateDisplay ? (
                        <span
                          className={
                            row.status === "EXPIRED"
                              ? "text-red-700 dark:text-red-300"
                              : row.status === "ABOUT_TO_EXPIRE" &&
                                  row.severity === "CRITICAL"
                                ? "text-red-600 dark:text-red-300"
                                : ""
                          }
                        >
                          {row.expiryDateDisplay}
                        </span>
                      ) : row.status === "UNVERIFIED_EXPIRY" ? (
                        <span className="text-[11px] font-sans italic text-amber-700 dark:text-amber-300">
                          Requires Validation
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] font-bold whitespace-nowrap">
                      <span
                        className={
                          row.status === "EXPIRED"
                            ? "text-red-700 dark:text-red-300"
                            : row.status === "ABOUT_TO_EXPIRE" &&
                                row.severity === "CRITICAL"
                              ? "text-red-600 dark:text-red-300"
                              : row.status === "ABOUT_TO_EXPIRE"
                                ? "text-amber-800 dark:text-amber-200"
                                : row.status === "VALID"
                                  ? "text-emerald-700 dark:text-emerald-300"
                                  : "text-slate-500 dark:text-slate-400"
                        }
                      >
                        {row.remainingLabel}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {row.hasIssuedPass && (
                          <button
                            type="button"
                            data-testid={`sp-view-btn-${row.spNumber}`}
                            onClick={() => void handleOpenViewer(row)}
                            className="px-2.5 py-1.5 rounded-lg lg-btn-glass text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3 h-3" />
                            <span>View</span>
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid={`sp-action-btn-${row.spNumber}`}
                          onClick={() => openIndividualUploadModal(row)}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer ${
                            row.status === "EXPIRED"
                              ? "bg-red-600 hover:bg-red-700 text-white"
                              : row.hasIssuedPass
                                ? "lg-btn lg-btn-electric text-white"
                                : "lg-btn lg-btn-teal text-white"
                          }`}
                        >
                          <Upload className="w-3 h-3" />
                          <span>{row.hasIssuedPass ? "Replace" : "Upload"}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between text-xs pt-1">
            <span className="text-slate-600 dark:text-slate-300 font-semibold">
              Showing {(safePage - 1) * PAGE_SIZE + 1}–
              {Math.min(safePage * PAGE_SIZE, filteredEmployees.length)} of{" "}
              {filteredEmployees.length} employees
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded-xl lg-btn-glass disabled:opacity-40 cursor-pointer flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>
              <span className="font-mono font-bold px-2">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-2.5 py-1 rounded-xl lg-btn-glass disabled:opacity-40 cursor-pointer flex items-center gap-1"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </LiquidGlassCard>

      {/* Safety Pass Image Viewer Modal (with direct Admin Replace action) */}
      {viewerEmp && (
        <SafetyPassModal
          isOpen={Boolean(viewerEmp)}
          onClose={() => {
            setViewerEmp(null);
            setViewerPass(null);
          }}
          employeeName={viewerEmp.fullName}
          spNumber={viewerEmp.spNumber}
          safetyPass={viewerPass}
          loading={viewerLoading}
          downloadUrl={`/api/safety-pass?download=1&spNumber=${encodeURIComponent(
            viewerEmp.spNumber
          )}`}
          statusLabel={viewerEmp.statusLabel}
          statusSeverity={viewerEmp.severity}
          expiryDateDisplay={viewerEmp.expiryDateDisplay}
          expiryDateVerified={viewerEmp.expiryDateVerified}
          onRefresh={() => void handleOpenViewer(viewerEmp)}
          onReplaceClick={() => {
            const target = viewerEmp;
            setViewerEmp(null);
            setViewerPass(null);
            openIndividualUploadModal(target);
          }}
        />
      )}

      {/* Individual Manual Upload / Replace Safety Pass Modal */}
      {uploadEmp &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            data-testid="sp-individual-modal"
            onClick={() => {
              if (!indSubmitting) setUploadEmp(null);
            }}
            className="fixed inset-0 z-[130] lg-modal-backdrop flex items-center justify-center p-3 sm:p-6"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="lg-modal-enter w-full max-w-lg glass-card bg-white/95 dark:bg-[#0b132b]/95 backdrop-blur-2xl lg-holographic-rim rounded-[2rem] overflow-hidden flex flex-col max-h-[92dvh]"
            >
              {/* Modal Header */}
              <div className="px-5 py-4 bg-gradient-to-r from-[#060d1f] via-[#15285c] to-[#0d3b5c] text-white flex items-center justify-between gap-2 border-b border-white/15">
                <div className="min-w-0">
                  <h3
                    data-testid="sp-individual-modal-title"
                    className="text-sm sm:text-base font-black tracking-tight truncate"
                  >
                    {uploadEmp.hasIssuedPass
                      ? "Replace Safety Pass"
                      : "Upload Safety Pass"}
                  </h3>
                  <p className="text-xs text-cyan-200 font-mono truncate">
                    {uploadEmp.fullName} · {uploadEmp.spNumber}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={indSubmitting}
                  onClick={() => setUploadEmp(null)}
                  className="w-8 h-8 rounded-full bg-rose-500/25 hover:bg-rose-500/45 border border-rose-300/30 text-rose-100 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-5 overflow-y-auto space-y-4 text-xs">
                {/* Current Employee & Safety Pass Status Summary */}
                <div className="p-3.5 rounded-2xl lg-subpanel space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-500 dark:text-slate-400">
                      Current Status
                    </span>
                    {renderStatusBadge(uploadEmp)}
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-500 dark:text-slate-400">
                      Current Expiry Date
                    </span>
                    <span className="font-mono font-bold">
                      {uploadEmp.expiryDateDisplay ||
                        (uploadEmp.hasIssuedPass
                          ? "Requires Validation"
                          : "Not Issued")}
                    </span>
                  </div>
                  {uploadEmp.originalFilename && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-500 dark:text-slate-400">
                        Current Filename
                      </span>
                      <span className="font-mono text-[11px] truncate max-w-[230px]">
                        {uploadEmp.originalFilename}
                      </span>
                    </div>
                  )}
                </div>

                {/* Persistent Success Confirmation Inside Modal */}
                {indSuccess && (
                  <div
                    data-testid="sp-individual-success-banner"
                    className="p-4 rounded-2xl bg-emerald-500/15 border border-emerald-400/55 text-emerald-950 dark:text-emerald-100 space-y-1.5"
                  >
                    <div className="font-black text-sm text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>{indSuccess.message}</span>
                    </div>
                    <div className="text-[11px] space-y-0.5">
                      <div>
                        File:{" "}
                        <strong className="font-mono">
                          {indSuccess.fileName}
                        </strong>
                      </div>
                      <div>
                        Expiry Date:{" "}
                        <strong className="font-mono">
                          {indSuccess.expiryDateDisplay}
                        </strong>
                      </div>
                      {indSuccess.uploadedAtIst && (
                        <div>
                          Saved At:{" "}
                          <span className="font-mono">
                            {indSuccess.uploadedAtIst}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Naming Format Guide */}
                <div className="p-3 rounded-2xl bg-cyan-500/10 border border-cyan-400/35 text-[11px] space-y-1 text-slate-700 dark:text-cyan-100">
                  <div className="font-extrabold flex items-center gap-1.5">
                    <CalendarClock className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                    <span>Required Filename Format (JPG / JPEG / PNG):</span>
                  </div>
                  <div className="font-mono text-[10.5px]">
                    Standard:{" "}
                    <strong>
                      SP_{uploadEmp.spNumber}_VALID_DD_MM_YYYY.jpg
                    </strong>
                  </div>
                  <div className="font-mono text-[10.5px] opacity-85">
                    Legacy:{" "}
                    <strong>
                      {uploadEmp.spNumber}_GP_Valid_DD_MM_YYYY.png
                    </strong>
                  </div>
                </div>

                {/* File Picker */}
                <label className="flex flex-col items-center justify-center gap-1.5 p-4 rounded-2xl border-2 border-dashed border-cyan-400/45 hover:border-cyan-400 lg-subpanel cursor-pointer text-center">
                  <Upload className="w-4 h-4 text-cyan-500" />
                  <span className="font-extrabold text-blue-700 dark:text-cyan-300">
                    {indFile
                      ? `${indFile.name} (${(indFile.size / 1024).toFixed(1)} KB)`
                      : "Select Safety Pass Image (.jpg, .jpeg, .png)"}
                  </span>
                  <input
                    ref={indFileInputRef}
                    data-testid="sp-individual-file-input"
                    type="file"
                    accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                    onChange={(e) => void handleIndFileSelected(e)}
                    disabled={indValidating || indSubmitting}
                    className="hidden"
                  />
                </label>

                {/* Error Banner */}
                {indLocalError && (
                  <div
                    data-testid="sp-individual-error-banner"
                    className="p-3 rounded-2xl bg-rose-500/15 border border-rose-400/50 text-rose-800 dark:text-rose-200 font-bold flex items-start gap-2"
                  >
                    <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                    <span>{indLocalError}</span>
                  </div>
                )}

                {/* Image Preview */}
                {indPreviewUrl && (
                  <div className="rounded-2xl overflow-hidden border border-slate-200/70 dark:border-white/15 bg-slate-950/15 p-2 flex flex-col items-center gap-1.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={indPreviewUrl}
                      alt="Selected Safety Pass Preview"
                      className="max-h-48 w-auto rounded-xl object-contain"
                    />
                  </div>
                )}

                {/* Validation Result & Replacement Confirmation */}
                {indValidation?.valid && indValidation.parsed && (
                  <div
                    data-testid="sp-individual-validation-result"
                    className="p-3.5 rounded-2xl bg-emerald-500/12 border border-emerald-400/45 space-y-2"
                  >
                    <div className="font-extrabold text-emerald-800 dark:text-emerald-200 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                      <span>Filename &amp; Image Validated</span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                      <div>
                        SP Number:{" "}
                        <strong className="font-mono">
                          {indValidation.parsed.spNumber}
                        </strong>
                      </div>
                      <div>
                        Extracted Expiry:{" "}
                        <strong className="font-mono">
                          {indValidation.parsed.expiryDateDisplay}
                        </strong>
                      </div>
                      <div className="col-span-2">
                        New Filename:{" "}
                        <strong className="font-mono break-all">
                          {indValidation.parsed.fileName}
                        </strong>
                      </div>
                    </div>

                    {indValidation.willReplaceExisting && (
                      <div
                        data-testid="sp-individual-replace-confirm-box"
                        className="p-3 rounded-xl bg-amber-500/18 border border-amber-400/55 space-y-2 text-amber-950 dark:text-amber-100"
                      >
                        <div className="font-extrabold flex items-start gap-1.5">
                          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                          <span>Confirm Safety Pass Replacement</span>
                        </div>
                        <div className="grid grid-cols-1 gap-1 text-[11px]">
                          <div>
                            Employee:{" "}
                            <strong>
                              {uploadEmp.fullName} ({uploadEmp.spNumber})
                            </strong>
                          </div>
                          <div>
                            Previous Filename:{" "}
                            <span className="font-mono">
                              {indValidation.previousPass?.originalFilename ||
                                "Existing Safety Pass"}
                            </span>
                          </div>
                          <div>
                            Previous Expiry:{" "}
                            <span className="font-mono">
                              {indValidation.previousPass?.expiryDateDisplay ||
                                "Unverified"}
                            </span>
                          </div>
                          <div>
                            New Filename:{" "}
                            <strong className="font-mono">
                              {indValidation.parsed.fileName}
                            </strong>
                          </div>
                          <div>
                            New Expiry:{" "}
                            <strong className="font-mono">
                              {indValidation.parsed.expiryDateDisplay}
                            </strong>
                          </div>
                        </div>
                        <label className="flex items-start gap-2 font-bold cursor-pointer pt-1">
                          <input
                            data-testid="sp-individual-replace-checkbox"
                            type="checkbox"
                            checked={indConfirmReplace}
                            onChange={(e) =>
                              setIndConfirmReplace(e.target.checked)
                            }
                            className="mt-0.5 rounded accent-amber-500"
                          />
                          <span>
                            I confirm replacing the existing Safety Pass image
                            and expiry date for {uploadEmp.spNumber}.
                          </span>
                        </label>
                      </div>
                    )}
                  </div>
                )}

                {/* Modal Action Buttons */}
                <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    disabled={indSubmitting}
                    onClick={() => setUploadEmp(null)}
                    className="px-4 py-2 rounded-xl lg-btn-glass font-bold cursor-pointer"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    data-testid="sp-individual-validate-btn"
                    disabled={
                      !indFile ||
                      Boolean(indLocalError) ||
                      indValidating ||
                      indSubmitting
                    }
                    onClick={() => void handleValidateIndividual()}
                    className="px-4 py-2 rounded-xl lg-btn lg-btn-electric font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                  >
                    {indValidating ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5" />
                    )}
                    <span>{indValidating ? "Validating..." : "Validate"}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="sp-individual-submit-btn"
                    disabled={
                      !indValidation?.valid ||
                      indSubmitting ||
                      (Boolean(indValidation.willReplaceExisting) &&
                        !indConfirmReplace)
                    }
                    onClick={() => void handleSubmitIndividual()}
                    className="px-4 py-2 rounded-xl lg-btn lg-btn-teal font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                  >
                    {indSubmitting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {indSubmitting
                        ? "Saving..."
                        : uploadEmp.hasIssuedPass
                          ? "Replace Safety Pass"
                          : "Upload Safety Pass"}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
