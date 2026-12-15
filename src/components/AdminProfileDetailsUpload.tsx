"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import LiquidGlassCard from "./LiquidGlassCard";
import {
  FileSpreadsheet,
  Upload,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Database,
  RotateCcw,
} from "lucide-react";

interface ActiveUploadMeta {
  id: number;
  fileName: string;
  sheetName: string;
  recordCount: number;
  uploadedBy: string;
  uploadedAtIst: string;
}

interface ValidationSummary {
  totalRecords: number;
  validRecords: number;
  invalidRecords: number;
  emptyRowsSkipped: number;
  duplicateSpCount: number;
  unknownSpCount: number;
}

interface DuplicateSpItem {
  spNumber: string;
  firstRow: number;
  duplicateRow: number;
}

interface UnknownSpItem {
  rowNumber: number;
  spNumber: string;
  excelEmployeeName: string;
}

interface RowErrorItem {
  rowNumber: number;
  spNumber: string;
  field: string;
  message: string;
}

interface PreviewRowItem {
  rowNumber: number;
  spNumber: string;
  masterFullName: string;
  excelEmployeeName: string;
  dobDisplay: string;
  dojDisplay: string;
  jntvtiResult: "PASS" | "FAIL" | "NOT DONE" | null;
}

interface ValidationResponse {
  valid: boolean;
  fileName: string;
  sheetName: string;
  summary: ValidationSummary;
  headerErrors: string[];
  duplicateSpNumbers: DuplicateSpItem[];
  unknownSpNumbers: UnknownSpItem[];
  rowErrors: RowErrorItem[];
  totalRowErrors: number;
  previewRows: PreviewRowItem[];
  existingCount: number;
  activeUpload: ActiveUploadMeta | null;
  requiresReplaceConfirmation: boolean;
  error?: string;
}

interface AdminProfileDetailsUploadProps {
  onUploadComplete?: () => Promise<void> | void;
  onNotice?: (type: "success" | "error", text: string) => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function AdminProfileDetailsUpload({
  onUploadComplete,
  onNotice,
}: AdminProfileDetailsUploadProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [statusLoading, setStatusLoading] = useState(true);
  const [migration0011Applied, setMigration0011Applied] = useState(true);
  const [existingCount, setExistingCount] = useState(0);
  const [activeUpload, setActiveUpload] = useState<ActiveUploadMeta | null>(
    null
  );

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [validating, setValidating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressLabel, setProgressLabel] = useState("");

  const [validation, setValidation] = useState<ValidationResponse | null>(null);
  const [confirmReplaceChecked, setConfirmReplaceChecked] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [showPreviewTable, setShowPreviewTable] = useState(false);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const res = await fetch("/api/admin/profile-details", {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      setMigration0011Applied(Boolean(data.migration0011Applied));
      setExistingCount(Number(data.existingCount || 0));
      setActiveUpload(data.activeUpload || null);
    } catch {
      // Keep previous status gracefully
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/admin/profile-details", {
          cache: "no-store",
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (cancelled) return;
        setMigration0011Applied(Boolean(data.migration0011Applied));
        setExistingCount(Number(data.existingCount || 0));
        setActiveUpload(data.activeUpload || null);
      } catch {
        // Keep previous status gracefully
      } finally {
        if (!cancelled) {
          setStatusLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleReset = () => {
    setSelectedFile(null);
    setValidation(null);
    setConfirmReplaceChecked(false);
    setErrorMsg(null);
    setProgressPct(0);
    setProgressLabel("");
    setShowPreviewTable(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setErrorMsg(null);
    setSuccessMsg(null);
    setValidation(null);
    setConfirmReplaceChecked(false);
    setProgressPct(0);
    setProgressLabel("");
    setShowPreviewTable(false);

    if (!file) {
      setSelectedFile(null);
      return;
    }

    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      setSelectedFile(null);
      setErrorMsg(
        "Unsupported file format. Please select a valid .xlsx Excel workbook."
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    setSelectedFile(file);
  };

  const handleValidate = async () => {
    if (!selectedFile || validating || submitting) return;
    setValidating(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setValidation(null);
    setConfirmReplaceChecked(false);
    setProgressPct(35);
    setProgressLabel("Validating Sheet1, headers, SP Numbers, DOB, DOJ & JNTVTI...");

    try {
      const fd = new FormData();
      fd.append("file", selectedFile);
      fd.append("mode", "VALIDATE");

      const res = await fetch("/api/admin/profile-details", {
        method: "POST",
        body: fd,
      });
      const data = await res.json();
      setProgressPct(100);

      if (!res.ok) {
        if (data?.migration0011Applied === false) {
          setMigration0011Applied(false);
        }
        setErrorMsg(data?.error || "Failed to validate Excel workbook.");
        setProgressLabel("");
        return;
      }

      setValidation(data as ValidationResponse);
      setExistingCount(Number(data.existingCount || 0));
      setActiveUpload(data.activeUpload || null);
      setShowPreviewTable(Boolean(data.valid));
      setProgressLabel(
        data.valid
          ? `Validation passed (${data.summary.validRecords} employee records ready).`
          : "Validation failed. Fix errors in Excel before uploading."
      );
    } catch {
      setErrorMsg("Network error while validating Excel workbook.");
      setProgressPct(0);
      setProgressLabel("");
    } finally {
      setValidating(false);
    }
  };

  const handleCommit = async () => {
    if (!selectedFile || !validation?.valid || submitting || validating) return;
    const isReplacement = existingCount > 0 || validation.requiresReplaceConfirmation;
    if (isReplacement && !confirmReplaceChecked) {
      setErrorMsg(
        "Please check the replacement confirmation box before overwriting the existing profile details dataset."
      );
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    setProgressPct(55);
    setProgressLabel(
      isReplacement
        ? "Atomically replacing Employee Profile Details in database..."
        : "Saving Employee Profile Details to database..."
    );

    try {
      const fd = new FormData();
      fd.append("file", selectedFile);
      fd.append("mode", "COMMIT");
      fd.append("confirmReplace", isReplacement ? "true" : "false");

      const res = await fetch("/api/admin/profile-details", {
        method: "POST",
        body: fd,
      });
      const data = await res.json();

      if (!res.ok) {
        setProgressPct(0);
        setProgressLabel("");
        if (data?.summary) {
          setValidation(data as ValidationResponse);
        }
        const msg =
          data?.error ||
          "Upload failed. Any previous Employee Profile Details dataset remains unchanged.";
        setErrorMsg(msg);
        onNotice?.("error", msg);
        return;
      }

      setProgressPct(100);
      setProgressLabel("Completed.");
      const msg =
        data.message ||
        (data.isReplacement
          ? "Employee Profile Details replaced successfully."
          : "Employee Profile Details uploaded successfully.");
      setSuccessMsg(msg);
      setExistingCount(Number(data.existingCount ?? data.savedCount ?? 0));
      setActiveUpload(data.activeUpload || null);
      setSelectedFile(null);
      setValidation(null);
      setConfirmReplaceChecked(false);
      setShowPreviewTable(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      onNotice?.("success", msg);
      await onUploadComplete?.();
    } catch {
      setProgressPct(0);
      setProgressLabel("");
      const msg =
        "Network error while saving Employee Profile Details. Previous dataset remains unchanged.";
      setErrorMsg(msg);
      onNotice?.("error", msg);
    } finally {
      setSubmitting(false);
    }
  };

  const isReplacementPending =
    Boolean(validation?.valid) &&
    (existingCount > 0 || Boolean(validation?.requiresReplaceConfirmation));

  return (
    <LiquidGlassCard
      data-testid="admin-profile-details-upload-card"
      className="rounded-[2rem] p-5 sm:p-6 space-y-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h4 className="text-sm font-extrabold flex items-center gap-2 tracking-wide">
            <FileSpreadsheet className="w-4 h-4 text-cyan-500 dark:text-cyan-300" />
            <span>EMPLOYEE PROFILE DETAILS UPLOAD</span>
          </h4>
          <p className="text-xs text-slate-600 dark:text-slate-300/85">
            Upload an Excel (<span className="font-mono">.xlsx</span>, sheet{" "}
            <span className="font-mono font-bold">Sheet1</span>) workbook with{" "}
            <span className="font-mono">Employee_Code/SP_NO</span>,{" "}
            <span className="font-mono">Employee_Name</span>,{" "}
            <span className="font-mono">DOB(DD-MM-YYYY)</span>,{" "}
            <span className="font-mono">DOJ(DD-MM-YYYY)</span>, and{" "}
            <span className="font-mono">JNTVTI RESULT</span>. Master employee
            records and photos are never modified.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={statusLoading || validating || submitting}
          className="px-3 py-1.5 rounded-xl lg-btn-glass text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${statusLoading ? "animate-spin" : ""}`}
          />
          <span>Refresh</span>
        </button>
      </div>

      {/* Migration 0011 Pre-Check Banner */}
      {!migration0011Applied && (
        <div
          data-testid="profile-details-migration-warning"
          className="p-3.5 rounded-2xl bg-amber-500/15 border border-amber-400/50 text-amber-800 dark:text-amber-200 text-xs space-y-1"
        >
          <p className="font-extrabold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Migration 0011 Not Applied</span>
          </p>
          <p>
            Apply <span className="font-mono">drizzle/0011_employee_profile_details.sql</span>{" "}
            to enable Employee Profile Details upload on this database.
          </p>
        </div>
      )}

      {/* Active Dataset Metadata */}
      {migration0011Applied && (
        <div
          data-testid="profile-details-active-status"
          className="p-3.5 rounded-2xl lg-subpanel flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          {statusLoading ? (
            <span className="inline-flex items-center gap-2 text-slate-500 dark:text-slate-400 font-semibold">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Checking active profile details dataset...
            </span>
          ) : existingCount > 0 ? (
            <div className="space-y-0.5">
              <p className="font-extrabold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Active Dataset: {existingCount} employee profile detail
                  {existingCount === 1 ? "" : "s"}
                </span>
              </p>
              {activeUpload && (
                <p className="text-[11px] text-slate-600 dark:text-slate-300/85">
                  File: <span className="font-mono font-semibold">{activeUpload.fileName}</span>{" "}
                  · Uploaded by{" "}
                  <span className="font-bold">{activeUpload.uploadedBy}</span> on{" "}
                  <span className="font-mono">{activeUpload.uploadedAtIst}</span>
                </p>
              )}
            </div>
          ) : (
            <span className="text-slate-600 dark:text-slate-300 font-semibold flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-slate-400" />
              No Employee Profile Details uploaded yet. Ready for first upload.
            </span>
          )}
        </div>
      )}

      {/* File Picker + Action Controls */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <label
          className={`flex-1 px-4 py-2.5 rounded-2xl lg-input border border-dashed border-cyan-400/50 flex items-center justify-between gap-2 text-xs cursor-pointer hover:border-cyan-400 transition ${
            !migration0011Applied || validating || submitting
              ? "opacity-50 pointer-events-none"
              : ""
          }`}
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <Upload className="w-4 h-4 text-cyan-500 dark:text-cyan-300 shrink-0" />
            <span className="truncate font-semibold text-slate-800 dark:text-slate-100">
              {selectedFile
                ? `${selectedFile.name} (${formatFileSize(selectedFile.size)})`
                : "Select Excel Workbook (.xlsx)"}
            </span>
          </span>
          <span className="px-2 py-0.5 rounded-lg bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 font-bold text-[10px] shrink-0">
            BROWSE
          </span>
          <input
            ref={fileInputRef}
            data-testid="profile-details-file-input"
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={handleFileChange}
            disabled={!migration0011Applied || validating || submitting}
            className="hidden"
          />
        </label>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="profile-details-validate-btn"
            onClick={() => void handleValidate()}
            disabled={
              !migration0011Applied || !selectedFile || validating || submitting
            }
            className="flex-1 sm:flex-initial px-4 py-2.5 rounded-2xl lg-btn lg-btn-electric text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {validating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5" />
            )}
            <span>{validating ? "Validating..." : "Validate Excel"}</span>
          </button>

          {(selectedFile || validation || errorMsg) && (
            <button
              type="button"
              onClick={handleReset}
              disabled={validating || submitting}
              className="px-3 py-2.5 rounded-2xl lg-btn-glass text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
              title="Reset selection"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Progress / Status Bar */}
      {(validating || submitting || progressPct > 0) && progressLabel && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300">
            <span>{progressLabel}</span>
            <span className="font-mono">{progressPct}%</span>
          </div>
          <div className="w-full h-2 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-cyan-500 via-blue-500 to-teal-400 transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(5, progressPct))}%` }}
            />
          </div>
        </div>
      )}

      {/* Success Banner */}
      {successMsg && (
        <div
          data-testid="profile-details-success-banner"
          className="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-400/50 text-emerald-800 dark:text-emerald-200 text-xs font-extrabold flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-500" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Error Banner */}
      {errorMsg && (
        <div
          data-testid="profile-details-error-banner"
          className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-400/50 text-rose-800 dark:text-rose-200 text-xs font-bold flex items-start gap-2"
        >
          <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-500" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Validation Result Report */}
      {validation && (
        <div
          data-testid="profile-details-validation-report"
          className="space-y-3 p-4 rounded-2xl lg-subpanel border border-slate-200/70 dark:border-white/10"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {validation.valid ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 text-rose-500 shrink-0" />
              )}
              <span className="text-xs font-extrabold">
                {validation.valid
                  ? "Validation Passed — Ready to Submit"
                  : "Validation Failed — Upload Blocked"}
              </span>
            </div>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Sheet: {validation.sheetName}
              {validation.summary.emptyRowsSkipped > 0
                ? ` · ${validation.summary.emptyRowsSkipped} blank row(s) skipped`
                : ""}
            </span>
          </div>

          {/* 5 Mandatory Summary Counters */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <div className="p-2.5 rounded-xl bg-white/50 dark:bg-white/5 border border-slate-200/70 dark:border-white/10 text-center">
              <div className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                Total Records
              </div>
              <div className="text-base font-black font-mono text-slate-900 dark:text-white">
                {validation.summary.totalRecords}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-400/35 text-center">
              <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
                Valid
              </div>
              <div className="text-base font-black font-mono text-emerald-700 dark:text-emerald-300">
                {validation.summary.validRecords}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-400/35 text-center">
              <div className="text-[10px] font-bold uppercase text-rose-700 dark:text-rose-300">
                Invalid
              </div>
              <div className="text-base font-black font-mono text-rose-700 dark:text-rose-300">
                {validation.summary.invalidRecords}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-400/35 text-center">
              <div className="text-[10px] font-bold uppercase text-amber-800 dark:text-amber-300">
                Duplicate SPs
              </div>
              <div className="text-base font-black font-mono text-amber-800 dark:text-amber-300">
                {validation.summary.duplicateSpCount}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-violet-500/10 border border-violet-400/35 text-center col-span-2 sm:col-span-1">
              <div className="text-[10px] font-bold uppercase text-violet-800 dark:text-violet-300">
                Unknown SPs
              </div>
              <div className="text-base font-black font-mono text-violet-800 dark:text-violet-300">
                {validation.summary.unknownSpCount}
              </div>
            </div>
          </div>

          {/* Header Errors */}
          {validation.headerErrors.length > 0 && (
            <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-400/40 space-y-1 text-xs text-rose-800 dark:text-rose-200">
              <p className="font-extrabold">Worksheet / Header Errors:</p>
              <ul className="list-disc pl-4 space-y-0.5">
                {validation.headerErrors.map((err, idx) => (
                  <li key={idx}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Row-Level Validation Errors */}
          {validation.rowErrors.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-extrabold text-rose-700 dark:text-rose-300">
                Row-Level Errors ({validation.totalRowErrors}):
              </p>
              <div className="max-h-56 overflow-y-auto rounded-xl border border-rose-400/35 bg-white/50 dark:bg-slate-950/50 divide-y divide-rose-300/25 text-[11px]">
                {validation.rowErrors.map((err, idx) => (
                  <div
                    key={`${err.rowNumber}-${err.field}-${idx}`}
                    className="px-3 py-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5"
                  >
                    <span className="font-mono font-extrabold text-rose-700 dark:text-rose-300 shrink-0">
                      Row {err.rowNumber}
                    </span>
                    <span className="font-mono font-bold text-slate-700 dark:text-slate-200 shrink-0">
                      [{err.spNumber}]
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 shrink-0">
                      {err.field}:
                    </span>
                    <span className="text-rose-800 dark:text-rose-200">
                      {err.message}
                    </span>
                  </div>
                ))}
                {validation.totalRowErrors > validation.rowErrors.length && (
                  <div className="px-3 py-2 text-center text-slate-500 dark:text-slate-400 font-semibold">
                    Showing first {validation.rowErrors.length} of{" "}
                    {validation.totalRowErrors} errors.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Matched Records Preview */}
          {validation.valid && validation.previewRows.length > 0 && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setShowPreviewTable((prev) => !prev)}
                className="text-xs font-extrabold text-blue-700 dark:text-cyan-300 underline cursor-pointer"
              >
                {showPreviewTable
                  ? `Hide Validated Records Preview (${validation.previewRows.length})`
                  : `Show Validated Records Preview (${validation.previewRows.length})`}
              </button>

              {showPreviewTable && (
                <div className="max-h-60 overflow-auto rounded-xl border border-slate-200/70 dark:border-white/10 bg-white/55 dark:bg-slate-950/45">
                  <table className="w-full text-[11px] text-left">
                    <thead className="sticky top-0 bg-slate-100/95 dark:bg-slate-900/95 border-b border-slate-200/70 dark:border-white/10">
                      <tr>
                        <th className="px-2.5 py-2 font-extrabold">Row</th>
                        <th className="px-2.5 py-2 font-extrabold">SP Number</th>
                        <th className="px-2.5 py-2 font-extrabold">Employee Name</th>
                        <th className="px-2.5 py-2 font-extrabold">DOB</th>
                        <th className="px-2.5 py-2 font-extrabold">DOJ</th>
                        <th className="px-2.5 py-2 font-extrabold">JNTVTI</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                      {validation.previewRows.map((row) => (
                        <tr key={row.spNumber}>
                          <td className="px-2.5 py-1.5 font-mono text-slate-500">
                            {row.rowNumber}
                          </td>
                          <td className="px-2.5 py-1.5 font-mono font-bold text-cyan-700 dark:text-cyan-300">
                            {row.spNumber}
                          </td>
                          <td className="px-2.5 py-1.5 font-semibold">
                            {row.masterFullName}
                          </td>
                          <td className="px-2.5 py-1.5 font-mono">
                            {row.dobDisplay}
                          </td>
                          <td className="px-2.5 py-1.5 font-mono">
                            {row.dojDisplay}
                          </td>
                          <td className="px-2.5 py-1.5 font-bold">
                            {row.jntvtiResult || "Not Available"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Subsequent Upload Replacement Confirmation */}
          {isReplacementPending && (
            <div
              data-testid="profile-details-replace-confirm-box"
              className="p-3.5 rounded-2xl bg-amber-500/15 border border-amber-400/50 space-y-2.5 text-xs text-amber-900 dark:text-amber-100"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-extrabold">
                    Replacement Confirmation Required ({existingCount} Existing
                    Record{existingCount === 1 ? "" : "s"} Will Be Replaced)
                  </p>
                  <p className="text-[11px] opacity-90">
                    Submitting will atomically replace all{" "}
                    <span className="font-mono font-extrabold">
                      {existingCount}
                    </span>{" "}
                    existing imported profile detail record
                    {existingCount === 1 ? "" : "s"} with{" "}
                    <span className="font-mono font-extrabold">
                      {validation.summary.validRecords}
                    </span>{" "}
                    validated record
                    {validation.summary.validRecords === 1 ? "" : "s"}. Employee
                    Master records, photos, attendance, salary, safety passes,
                    and login accounts will remain completely untouched.
                  </p>
                </div>
              </div>

              <label className="flex items-start gap-2 cursor-pointer select-none font-bold">
                <input
                  type="checkbox"
                  data-testid="profile-details-replace-checkbox"
                  checked={confirmReplaceChecked}
                  onChange={(e) => setConfirmReplaceChecked(e.target.checked)}
                  className="mt-0.5 rounded border-amber-400 accent-amber-500"
                />
                <span>
                  I confirm replacing all {existingCount} existing Employee
                  Profile Details record{existingCount === 1 ? "" : "s"} with
                  this workbook.
                </span>
              </label>
            </div>
          )}

          {/* Submit / Upload Button */}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              data-testid="profile-details-submit-btn"
              onClick={() => void handleCommit()}
              disabled={
                !validation.valid ||
                submitting ||
                validating ||
                (isReplacementPending && !confirmReplaceChecked)
              }
              className={`px-5 py-2.5 rounded-2xl lg-btn text-xs font-extrabold flex items-center gap-2 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                isReplacementPending ? "lg-btn-electric" : "lg-btn-teal"
              }`}
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Upload className="w-4 h-4" />
              )}
              <span>
                {submitting
                  ? isReplacementPending
                    ? "Replacing..."
                    : "Uploading..."
                  : isReplacementPending
                    ? `Confirm & Replace (${validation.summary.validRecords} Records)`
                    : `Submit & Upload (${validation.summary.validRecords} Records)`}
              </span>
            </button>
          </div>
        </div>
      )}
    </LiquidGlassCard>
  );
}
