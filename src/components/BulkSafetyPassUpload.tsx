"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type JSZip from "jszip";
import LiquidGlassCard from "@/components/LiquidGlassCard";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileArchive,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import {
  inspectSafetyPassFilename,
  SAFETY_PASS_MAX_ZIP_FILES,
  SAFETY_PASS_MAX_ZIP_UNCOMPRESSED_BYTES,
  validateSafetyPassImageBytes,
  type SafetyPassFilenameFormat,
} from "@/lib/safety-pass-validation";

type LocalIssueCategory =
  | "INVALID_FILENAME"
  | "MISSING_EXPIRY_DATE"
  | "INVALID_EXPIRY_DATE"
  | "DUPLICATE"
  | "INVALID_IMAGE"
  | "UNSUPPORTED_FORMAT"
  | "SECURITY_BLOCKED";

interface LocalIssueItem {
  entryKey: string;
  fileName: string;
  spNumber: string;
  category: LocalIssueCategory;
  reason: string;
}

interface MatchedEmployeePreview {
  entryKey: string;
  fileName: string;
  spNumber: string;
  employeeId: number;
  fullName: string;
  department: string;
  designation: string;
  skillMatrix: string;
  isMasterActive: boolean;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  expiryDate: string;
  expiryDateDisplay: string;
  formatType: SafetyPassFilenameFormat;
  willReplaceExisting: boolean;
  existingFilename: string | null;
  existingExpiryDate: string | null;
  existingExpiryDateDisplay: string | null;
  existingUpdatedAt: string | null;
  existingUploadedVia: string | null;
}

interface UnmatchedItem {
  entryKey: string;
  fileName: string;
  spNumber: string;
  reason: string;
}

interface UploadItemOutcome {
  entryKey: string;
  fileName: string;
  spNumber: string;
  employeeName?: string;
  status: "UPLOADED" | "REPLACED" | "SKIPPED" | "FAILED";
  error?: string;
}

interface UploadSuccessSummary {
  headline: string;
  isReplacement: boolean;
  zipFileName: string;
  completedAtLabel: string;
  totalProcessed: number;
  uploaded: number;
  replaced: number;
  failed: number;
}

interface BulkSafetyPassUploadProps {
  onUploadComplete: () => Promise<void> | void;
  onNotice?: (type: "success" | "error", text: string) => void;
}

const PREVIEW_PAGE_SIZE = 8;
const MAX_BATCH_FILES = 5;
const MAX_BATCH_BYTES = 2_400_000; // ~2.4 MB per batch (safely under Vercel's 4.5 MB limit)
const SUCCESS_MODAL_AUTO_RESET_MS = 3000;

function formatKb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatCurrentIstLabel(): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    }).format(new Date());
  } catch {
    return new Date().toLocaleString();
  }
}

function mapServerInvalidCategory(rawCategory?: string): LocalIssueCategory {
  if (rawCategory === "MISSING_EXPIRY_DATE") return "MISSING_EXPIRY_DATE";
  if (rawCategory === "INVALID_EXPIRY_DATE") return "INVALID_EXPIRY_DATE";
  if (rawCategory === "INVALID_SP_FILENAME") return "INVALID_FILENAME";
  if (rawCategory === "UNSUPPORTED_FORMAT") return "UNSUPPORTED_FORMAT";
  if (rawCategory === "SECURITY_BLOCKED") return "SECURITY_BLOCKED";
  return "INVALID_IMAGE";
}

function issueCategoryLabel(cat: LocalIssueCategory): string {
  switch (cat) {
    case "INVALID_FILENAME":
      return "Invalid Filename";
    case "MISSING_EXPIRY_DATE":
      return "Missing Expiry";
    case "INVALID_EXPIRY_DATE":
      return "Invalid Expiry";
    case "DUPLICATE":
      return "Duplicate SP";
    case "INVALID_IMAGE":
      return "Invalid Image";
    case "UNSUPPORTED_FORMAT":
      return "Unsupported";
    case "SECURITY_BLOCKED":
      return "Security Blocked";
  }
}

export default function BulkSafetyPassUpload({
  onUploadComplete,
  onNotice,
}: BulkSafetyPassUploadProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const zipArchiveRef = useRef<JSZip | null>(null);
  const thumbnailsRef = useRef<Record<string, string>>({});
  const autoResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);

  const [zipFileName, setZipFileName] = useState("");
  const [parsing, setParsing] = useState(false);
  const [parseProgress, setParseProgress] = useState({ done: 0, total: 0 });
  const [parseError, setParseError] = useState<string | null>(null);

  const [migration0007Applied, setMigration0007Applied] = useState(true);
  const [storageConfigured, setStorageConfigured] = useState(true);
  const [totalEntriesFound, setTotalEntriesFound] = useState(0);
  const [matchedItems, setMatchedItems] = useState<MatchedEmployeePreview[]>([]);
  const [unmatchedItems, setUnmatchedItems] = useState<UnmatchedItem[]>([]);
  const [localIssues, setLocalIssues] = useState<LocalIssueItem[]>([]);

  const [previewTab, setPreviewTab] = useState<
    "MATCHED" | "UNMATCHED" | "ISSUES"
  >("MATCHED");
  const [previewPage, setPreviewPage] = useState(1);
  const [pageThumbnails, setPageThumbnails] = useState<Record<string, string>>(
    {}
  );

  // Overwrite protection — Admin must explicitly confirm replacement showing old & new filenames/expiry dates
  const [overwriteMode, setOverwriteMode] = useState<"REPLACE" | "SKIP_EXISTING">(
    "REPLACE"
  );
  const [confirmOverwriteChecked, setConfirmOverwriteChecked] = useState(false);

  // Upload batching & retry-failed-only state
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState({ done: 0, total: 0 });
  const [outcomes, setOutcomes] = useState<Record<string, UploadItemOutcome>>({});
  const [successSummary, setSuccessSummary] =
    useState<UploadSuccessSummary | null>(null);
  const [lastCompletedBanner, setLastCompletedBanner] =
    useState<UploadSuccessSummary | null>(null);

  const clearAutoResetTimer = useCallback(() => {
    if (autoResetTimerRef.current !== null) {
      clearTimeout(autoResetTimerRef.current);
      autoResetTimerRef.current = null;
    }
  }, []);

  const resetAll = useCallback(
    (preserveBanner = false) => {
      clearAutoResetTimer();
      Object.values(thumbnailsRef.current).forEach((url) =>
        URL.revokeObjectURL(url)
      );
      thumbnailsRef.current = {};
      setPageThumbnails({});
      zipArchiveRef.current = null;
      setZipFileName("");
      setParsing(false);
      setParseProgress({ done: 0, total: 0 });
      setParseError(null);
      setMigration0007Applied(true);
      setStorageConfigured(true);
      setTotalEntriesFound(0);
      setMatchedItems([]);
      setUnmatchedItems([]);
      setLocalIssues([]);
      setPreviewTab("MATCHED");
      setPreviewPage(1);
      setOverwriteMode("REPLACE");
      setConfirmOverwriteChecked(false);
      setUploading(false);
      setUploadProgress({ done: 0, total: 0 });
      setOutcomes({});
      setSuccessSummary(null);
      if (!preserveBanner) {
        setLastCompletedBanner(null);
      }
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    },
    [clearAutoResetTimer]
  );

  // Revoke any object URLs and clear timers on unmount to prevent memory leaks
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearAutoResetTimer();
      Object.values(thumbnailsRef.current).forEach((url) =>
        URL.revokeObjectURL(url)
      );
      thumbnailsRef.current = {};
    };
  }, [clearAutoResetTimer]);

  const overwriteItems = useMemo(
    () => matchedItems.filter((m) => m.willReplaceExisting),
    [matchedItems]
  );
  const overwriteCount = overwriteItems.length;
  const newPassCount = matchedItems.length - overwriteCount;

  const invalidFilenameIssues = useMemo(
    () =>
      localIssues.filter(
        (i) =>
          i.category === "INVALID_FILENAME" ||
          i.category === "UNSUPPORTED_FORMAT" ||
          i.category === "SECURITY_BLOCKED"
      ),
    [localIssues]
  );
  const duplicateIssues = useMemo(
    () => localIssues.filter((i) => i.category === "DUPLICATE"),
    [localIssues]
  );
  const invalidImageIssues = useMemo(
    () => localIssues.filter((i) => i.category === "INVALID_IMAGE"),
    [localIssues]
  );
  const expiryDateIssues = useMemo(
    () =>
      localIssues.filter(
        (i) =>
          i.category === "MISSING_EXPIRY_DATE" ||
          i.category === "INVALID_EXPIRY_DATE"
      ),
    [localIssues]
  );

  const totalValidationErrors = localIssues.length + unmatchedItems.length;
  const hasBlockingValidationErrors = totalValidationErrors > 0;

  const totalPreviewPages = Math.max(
    1,
    Math.ceil(matchedItems.length / PREVIEW_PAGE_SIZE)
  );
  const visibleMatchedPage = useMemo(() => {
    const start = (previewPage - 1) * PREVIEW_PAGE_SIZE;
    return matchedItems.slice(start, start + PREVIEW_PAGE_SIZE);
  }, [matchedItems, previewPage]);

  // Lazy per-page thumbnail extraction so 250 full-size images NEVER live in RAM at once
  useEffect(() => {
    let cancelled = false;
    const createdUrls: string[] = [];

    const loadVisibleThumbnails = async () => {
      const archive = zipArchiveRef.current;
      if (!archive || visibleMatchedPage.length === 0) {
        Object.values(thumbnailsRef.current).forEach((u) =>
          URL.revokeObjectURL(u)
        );
        thumbnailsRef.current = {};
        setPageThumbnails({});
        return;
      }

      const nextMap: Record<string, string> = {};
      for (const item of visibleMatchedPage) {
        if (cancelled) break;
        const zipEntry = archive.file(item.entryKey);
        if (!zipEntry) continue;
        try {
          const blob = await zipEntry.async("blob");
          if (cancelled) break;
          const typedBlob = new Blob([blob], {
            type: item.mimeType || "image/png",
          });
          const objUrl = URL.createObjectURL(typedBlob);
          createdUrls.push(objUrl);
          nextMap[item.entryKey] = objUrl;
        } catch {
          // Ignore thumbnail error for single item
        }
      }

      if (cancelled) {
        createdUrls.forEach((u) => URL.revokeObjectURL(u));
        return;
      }

      Object.values(thumbnailsRef.current).forEach((u) =>
        URL.revokeObjectURL(u)
      );
      thumbnailsRef.current = nextMap;
      setPageThumbnails(nextMap);
    };

    void loadVisibleThumbnails();

    return () => {
      cancelled = true;
    };
  }, [visibleMatchedPage]);

  const handleZipSelection = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    resetAll(false);
    setZipFileName(file.name);

    if (!file.name.toLowerCase().endsWith(".zip")) {
      setParseError(
        "Please select a valid .zip archive containing JPG, JPEG, or PNG Safety Pass images."
      );
      return;
    }

    setParsing(true);
    setParseError(null);

    try {
      const JSZipModule = await import("jszip");
      const JSZipCtor = JSZipModule.default;
      const archive = await JSZipCtor.loadAsync(file);
      zipArchiveRef.current = archive;

      const allEntryKeys = Object.keys(archive.files);
      const issues: LocalIssueItem[] = [];
      const validFilenameCandidates: Array<{
        entryKey: string;
        fileName: string;
        spNumber: string;
        extension: string;
        expiryDate: string;
        expiryDateDisplay: string;
        formatType: SafetyPassFilenameFormat;
      }> = [];

      let nonIgnoredCount = 0;

      // Pass 1: Fast path-safety, extension, SP Number & Expiry Date extraction
      for (const key of allEntryKeys) {
        const entry = archive.files[key];
        if (entry.dir) continue;

        const inspection = inspectSafetyPassFilename(key);
        if (inspection.status === "IGNORE") continue;

        nonIgnoredCount++;

        if (inspection.status === "SECURITY_BLOCKED") {
          issues.push({
            entryKey: key,
            fileName: inspection.fileName,
            spNumber: "",
            category: "SECURITY_BLOCKED",
            reason: inspection.reason || "Unsafe ZIP path blocked.",
          });
          continue;
        }

        if (inspection.status === "UNSUPPORTED_FORMAT") {
          issues.push({
            entryKey: key,
            fileName: inspection.fileName,
            spNumber: "",
            category: "UNSUPPORTED_FORMAT",
            reason: inspection.reason || "Unsupported file format.",
          });
          continue;
        }

        if (inspection.status === "MISSING_EXPIRY_DATE") {
          issues.push({
            entryKey: key,
            fileName: inspection.fileName,
            spNumber: inspection.spNumber || "",
            category: "MISSING_EXPIRY_DATE",
            reason:
              inspection.reason ||
              "Filename is missing the mandatory Safety Pass expiry date.",
          });
          continue;
        }

        if (inspection.status === "INVALID_EXPIRY_DATE") {
          issues.push({
            entryKey: key,
            fileName: inspection.fileName,
            spNumber: inspection.spNumber || "",
            category: "INVALID_EXPIRY_DATE",
            reason:
              inspection.reason ||
              "Filename contains an invalid calendar expiry date.",
          });
          continue;
        }

        if (
          inspection.status !== "VALID_FILENAME" ||
          !inspection.spNumber ||
          !inspection.extension ||
          !inspection.expiryDate ||
          !inspection.expiryDateDisplay ||
          !inspection.formatType
        ) {
          issues.push({
            entryKey: key,
            fileName: inspection.fileName,
            spNumber: inspection.spNumber || "",
            category: "INVALID_FILENAME",
            reason:
              inspection.reason ||
              "Filename does not match SP_<SP>_VALID_DD_MM_YYYY.(jpg|jpeg|png) or <SP>_GP_Valid_DD_MM_YYYY.(jpg|jpeg|png).",
          });
          continue;
        }

        validFilenameCandidates.push({
          entryKey: key,
          fileName: inspection.fileName,
          spNumber: inspection.spNumber,
          extension: inspection.extension,
          expiryDate: inspection.expiryDate,
          expiryDateDisplay: inspection.expiryDateDisplay,
          formatType: inspection.formatType,
        });
      }

      setTotalEntriesFound(nonIgnoredCount);

      if (nonIgnoredCount === 0) {
        setParseError("This ZIP file does not contain any files.");
        setParsing(false);
        return;
      }

      if (nonIgnoredCount > SAFETY_PASS_MAX_ZIP_FILES) {
        setParseError(
          `ZIP contains ${nonIgnoredCount} files, which exceeds the ${SAFETY_PASS_MAX_ZIP_FILES}-file safety limit per ZIP. Split into smaller ZIP archives.`
        );
        setParsing(false);
        return;
      }

      // Detect duplicate SP Numbers across the entire ZIP before decoding bytes
      const spCounts = new Map<string, number>();
      for (const c of validFilenameCandidates) {
        spCounts.set(c.spNumber, (spCounts.get(c.spNumber) || 0) + 1);
      }

      const uniqueCandidates: typeof validFilenameCandidates = [];
      for (const c of validFilenameCandidates) {
        if ((spCounts.get(c.spNumber) || 0) > 1) {
          issues.push({
            entryKey: c.entryKey,
            fileName: c.fileName,
            spNumber: c.spNumber,
            category: "DUPLICATE",
            reason: `Duplicate SP Number ${c.spNumber} appears multiple times in ZIP.`,
          });
        } else {
          uniqueCandidates.push(c);
        }
      }

      // Pass 2: Lazy, chunked binary signature & extension-match validation with ZIP-bomb guard
      const manifestItems: Array<{
        entryKey: string;
        fileName: string;
        spNumber: string;
        mimeType: string;
        sizeBytes: number;
        width: number;
        height: number;
      }> = [];

      let totalUncompressedBytes = 0;
      setParseProgress({ done: 0, total: uniqueCandidates.length });

      for (let i = 0; i < uniqueCandidates.length; i++) {
        const cand = uniqueCandidates[i];
        const zipEntry = archive.file(cand.entryKey);
        if (!zipEntry) continue;

        try {
          const bytes = await zipEntry.async("uint8array");
          totalUncompressedBytes += bytes.byteLength;
          if (totalUncompressedBytes > SAFETY_PASS_MAX_ZIP_UNCOMPRESSED_BYTES) {
            setParseError(
              `ZIP archive exceeds the ${Math.round(
                SAFETY_PASS_MAX_ZIP_UNCOMPRESSED_BYTES / (1024 * 1024)
              )} MB total uncompressed safety limit (ZIP bomb protection). Split into smaller archives.`
            );
            setParsing(false);
            return;
          }

          const check = validateSafetyPassImageBytes(bytes, cand.extension);
          if (!check.valid || !check.mimeType) {
            issues.push({
              entryKey: cand.entryKey,
              fileName: cand.fileName,
              spNumber: cand.spNumber,
              category: "INVALID_IMAGE",
              reason: check.error || "Invalid or corrupted image binary.",
            });
          } else {
            manifestItems.push({
              entryKey: cand.entryKey,
              fileName: cand.fileName,
              spNumber: cand.spNumber,
              mimeType: check.mimeType,
              sizeBytes: check.sizeBytes,
              width: check.width || 0,
              height: check.height || 0,
            });
          }
        } catch {
          issues.push({
            entryKey: cand.entryKey,
            fileName: cand.fileName,
            spNumber: cand.spNumber,
            category: "INVALID_IMAGE",
            reason: "Failed to decompress image entry from ZIP.",
          });
        }

        if ((i + 1) % 10 === 0 || i + 1 === uniqueCandidates.length) {
          setParseProgress({ done: i + 1, total: uniqueCandidates.length });
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }

      // Pass 3: Validate lightweight manifest against PostgreSQL employees & existing passes
      if (manifestItems.length === 0) {
        setLocalIssues(issues);
        setMatchedItems([]);
        setUnmatchedItems([]);
        setPreviewTab("ISSUES");
        setParsing(false);
        return;
      }

      const res = await fetch("/api/admin/safety-passes/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: manifestItems }),
        cache: "no-store",
      });
      const json = await res.json();

      if (!res.ok) {
        setParseError(
          json.error || "Server validation failed. Please try again."
        );
        setLocalIssues(issues);
        setParsing(false);
        return;
      }

      const serverDupes: LocalIssueItem[] = (json.duplicates || []).map(
        (d: {
          entryKey: string;
          fileName: string;
          spNumber: string;
          reason: string;
        }) => ({
          entryKey: d.entryKey,
          fileName: d.fileName,
          spNumber: d.spNumber,
          category: "DUPLICATE" as const,
          reason: d.reason,
        })
      );
      const serverInvalid: LocalIssueItem[] = (json.invalid || []).map(
        (d: {
          entryKey: string;
          fileName: string;
          spNumber: string;
          category?: string;
          reason: string;
        }) => ({
          entryKey: d.entryKey,
          fileName: d.fileName,
          spNumber: d.spNumber,
          category: mapServerInvalidCategory(d.category),
          reason: d.reason,
        })
      );

      const combinedIssues = [...issues, ...serverDupes, ...serverInvalid];
      const serverMatched: MatchedEmployeePreview[] = json.matched || [];
      const serverUnmatched: UnmatchedItem[] = json.unmatched || [];

      setMigration0007Applied(json.migration0007Applied !== false);
      setStorageConfigured(json.storageConfigured !== false);
      setMatchedItems(serverMatched);
      setUnmatchedItems(serverUnmatched);
      setLocalIssues(combinedIssues);
      setPreviewPage(1);

      // If any validation issue exists, automatically focus the problematic tab so Admin sees it immediately
      if (combinedIssues.length > 0) {
        setPreviewTab("ISSUES");
      } else if (serverUnmatched.length > 0) {
        setPreviewTab("UNMATCHED");
      } else {
        setPreviewTab("MATCHED");
      }
    } catch (err) {
      setParseError(
        err instanceof Error
          ? `Could not read ZIP file: ${err.message}`
          : "Could not read ZIP file. Make sure it is a valid .zip archive."
      );
    } finally {
      setParsing(false);
    }
  };

  const itemsEligibleForUpload = useMemo(() => {
    return matchedItems.filter((item) => {
      if (overwriteMode === "SKIP_EXISTING" && item.willReplaceExisting) {
        return false;
      }
      const existingOutcome = outcomes[item.entryKey];
      // Never re-upload items that already succeeded!
      if (
        existingOutcome?.status === "UPLOADED" ||
        existingOutcome?.status === "REPLACED"
      ) {
        return false;
      }
      return true;
    });
  }, [matchedItems, overwriteMode, outcomes]);

  const failedItems = useMemo(
    () =>
      matchedItems.filter(
        (item) => outcomes[item.entryKey]?.status === "FAILED"
      ),
    [matchedItems, outcomes]
  );

  const outcomeCounts = useMemo(() => {
    const vals = Object.values(outcomes);
    return {
      uploaded: vals.filter((v) => v.status === "UPLOADED").length,
      replaced: vals.filter((v) => v.status === "REPLACED").length,
      skipped: vals.filter((v) => v.status === "SKIPPED").length,
      failed: vals.filter((v) => v.status === "FAILED").length,
    };
  }, [outcomes]);

  const needsOverwriteCheckbox =
    overwriteCount > 0 && overwriteMode === "REPLACE";

  const canStartUpload =
    !uploading &&
    !parsing &&
    !successSummary &&
    !hasBlockingValidationErrors &&
    migration0007Applied &&
    storageConfigured &&
    itemsEligibleForUpload.length > 0 &&
    (!needsOverwriteCheckbox || confirmOverwriteChecked);

  const runBatchUpload = async (targetItems: MatchedEmployeePreview[]) => {
    const archive = zipArchiveRef.current;
    if (!archive || targetItems.length === 0 || hasBlockingValidationErrors) {
      return;
    }

    clearAutoResetTimer();
    setSuccessSummary(null);
    setUploading(true);
    setUploadProgress({ done: 0, total: targetItems.length });

    // Group target items into Vercel-safe chunks (<= 5 files AND <= 2.4 MB per batch)
    const batches: MatchedEmployeePreview[][] = [];
    let currentBatch: MatchedEmployeePreview[] = [];
    let currentBatchBytes = 0;

    for (const item of targetItems) {
      if (
        currentBatch.length >= MAX_BATCH_FILES ||
        (currentBatch.length > 0 &&
          currentBatchBytes + item.sizeBytes > MAX_BATCH_BYTES)
      ) {
        batches.push(currentBatch);
        currentBatch = [];
        currentBatchBytes = 0;
      }
      currentBatch.push(item);
      currentBatchBytes += item.sizeBytes;
    }
    if (currentBatch.length > 0) {
      batches.push(currentBatch);
    }

    const mergedOutcomes: Record<string, UploadItemOutcome> = { ...outcomes };
    let processed = 0;
    let runUploaded = 0;
    let runReplaced = 0;

    for (const batch of batches) {
      const formData = new FormData();
      formData.append(
        "allowOverwrite",
        overwriteMode === "REPLACE" && confirmOverwriteChecked ? "true" : "false"
      );
      formData.append("batchLabel", zipFileName || "Bulk ZIP Upload");

      const includedInForm: MatchedEmployeePreview[] = [];

      for (const item of batch) {
        const zipEntry = archive.file(item.entryKey);
        if (!zipEntry) {
          const missingOutcome: UploadItemOutcome = {
            entryKey: item.entryKey,
            fileName: item.fileName,
            spNumber: item.spNumber,
            employeeName: item.fullName,
            status: "FAILED",
            error: "Entry missing from ZIP archive.",
          };
          mergedOutcomes[item.entryKey] = missingOutcome;
          setOutcomes((prev) => ({
            ...prev,
            [item.entryKey]: missingOutcome,
          }));
          processed++;
          continue;
        }
        const blob = await zipEntry.async("blob");
        const typedFile = new File([blob], item.fileName, {
          type: item.mimeType || "image/png",
        });
        formData.append("files", typedFile);
        formData.append("entryKeys", item.entryKey);
        includedInForm.push(item);
      }

      if (includedInForm.length === 0) {
        setUploadProgress({ done: processed, total: targetItems.length });
        continue;
      }

      try {
        const res = await fetch("/api/admin/safety-passes/bulk-upload", {
          method: "POST",
          body: formData,
        });
        const json = await res.json().catch(() => ({}));

        if (!res.ok) {
          const errMsg = json.error || `Batch failed (HTTP ${res.status}).`;
          const failedMap: Record<string, UploadItemOutcome> = {};
          for (const item of includedInForm) {
            failedMap[item.entryKey] = {
              entryKey: item.entryKey,
              fileName: item.fileName,
              spNumber: item.spNumber,
              employeeName: item.fullName,
              status: "FAILED",
              error: errMsg,
            };
          }
          Object.assign(mergedOutcomes, failedMap);
          setOutcomes((prev) => ({ ...prev, ...failedMap }));
          processed += includedInForm.length;
        } else {
          const batchResults: UploadItemOutcome[] = Array.isArray(json.results)
            ? json.results
            : [];
          const nextMap: Record<string, UploadItemOutcome> = {};
          for (const outcome of batchResults) {
            nextMap[outcome.entryKey] = outcome;
            if (outcome.status === "UPLOADED") runUploaded++;
            else if (outcome.status === "REPLACED") runReplaced++;
          }
          // Defensive server-confirmation check: every uploaded file must receive a server result
          for (const item of includedInForm) {
            if (!nextMap[item.entryKey]) {
              nextMap[item.entryKey] = {
                entryKey: item.entryKey,
                fileName: item.fileName,
                spNumber: item.spNumber,
                employeeName: item.fullName,
                status: "FAILED",
                error:
                  "Server did not confirm upload completion for this file. Use Retry Failed.",
              };
            }
          }
          Object.assign(mergedOutcomes, nextMap);
          setOutcomes((prev) => ({ ...prev, ...nextMap }));
          processed += includedInForm.length;
        }
      } catch {
        const failedMap: Record<string, UploadItemOutcome> = {};
        for (const item of includedInForm) {
          failedMap[item.entryKey] = {
            entryKey: item.entryKey,
            fileName: item.fileName,
            spNumber: item.spNumber,
            employeeName: item.fullName,
            status: "FAILED",
            error:
              "Network error during batch upload. Use Retry Failed to resume.",
          };
        }
        Object.assign(mergedOutcomes, failedMap);
        setOutcomes((prev) => ({ ...prev, ...failedMap }));
        processed += includedInForm.length;
      }

      setUploadProgress({ done: processed, total: targetItems.length });
    }

    setUploading(false);

    // Evaluate cumulative server-confirmed outcomes for this ZIP batch
    const expectedEntries = matchedItems.filter(
      (item) => !(overwriteMode === "SKIP_EXISTING" && item.willReplaceExisting)
    );
    const allOutcomes = Object.values(mergedOutcomes);
    const cumulativeUploaded = allOutcomes.filter(
      (o) => o.status === "UPLOADED"
    ).length;
    const cumulativeReplaced = allOutcomes.filter(
      (o) => o.status === "REPLACED"
    ).length;
    const cumulativeSkipped = allOutcomes.filter(
      (o) => o.status === "SKIPPED"
    ).length;
    const cumulativeFailed = allOutcomes.filter(
      (o) => o.status === "FAILED"
    ).length;
    const cumulativeSaved = cumulativeUploaded + cumulativeReplaced;

    if (runUploaded + runReplaced > 0) {
      try {
        await onUploadComplete();
      } catch {
        // Upload succeeded on the server; background dashboard refresh failure should not block confirmation
      }
    }

    if (!isMountedRef.current) return;

    const isCompleteSuccess =
      cumulativeFailed === 0 &&
      cumulativeSkipped === 0 &&
      cumulativeSaved > 0 &&
      expectedEntries.every((item) => {
        const st = mergedOutcomes[item.entryKey]?.status;
        return st === "UPLOADED" || st === "REPLACED";
      });

    if (isCompleteSuccess) {
      const isReplacement = cumulativeReplaced > 0;
      const headline = isReplacement
        ? "Safety Pass ZIP replaced successfully."
        : "Safety Pass ZIP uploaded successfully.";

      const summaryObj: UploadSuccessSummary = {
        headline,
        isReplacement,
        zipFileName: zipFileName || "Safety_Passes.zip",
        completedAtLabel: formatCurrentIstLabel(),
        totalProcessed: cumulativeSaved,
        uploaded: cumulativeUploaded,
        replaced: cumulativeReplaced,
        failed: 0,
      };

      setSuccessSummary(summaryObj);
      setLastCompletedBanner(summaryObj);

      if (onNotice) {
        onNotice(
          "success",
          `${headline} (${cumulativeSaved} processed: ${cumulativeUploaded} uploaded, ${cumulativeReplaced} replaced)`
        );
      }

      autoResetTimerRef.current = setTimeout(() => {
        autoResetTimerRef.current = null;
        if (isMountedRef.current) {
          resetAll(true);
        }
      }, SUCCESS_MODAL_AUTO_RESET_MS);
    } else if (cumulativeFailed > 0 && onNotice) {
      onNotice(
        "error",
        `Bulk upload finished with ${cumulativeFailed} failed item(s) (${cumulativeSaved} saved). Review the failed file details and click "Retry Failed".`
      );
    }
  };

  const hasAnalyzedZip =
    zipFileName.length > 0 && !parsing && !parseError && totalEntriesFound > 0;

  return (
    <div className="pt-4 mt-4 border-t border-white/15 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h5 className="text-xs sm:text-sm font-black flex items-center gap-2">
            <FileArchive className="w-4 h-4 text-cyan-400 lg-icon-glow" />
            <span>Bulk Safety Pass ZIP Upload</span>
          </h5>
          <p className="text-[11px] text-slate-600 dark:text-slate-300/85">
            Supports Standard{" "}
            <span className="font-mono font-bold text-blue-700 dark:text-cyan-300">
              SP_TW17878282_VALID_10_12_2027.jpg
            </span>{" "}
            and Legacy{" "}
            <span className="font-mono font-bold text-blue-700 dark:text-cyan-300">
              TW0924604180_GP_Valid_02_01_2027.png
            </span>{" "}
            formats (JPG, JPEG, PNG). Every file must include a valid expiry
            date and match an existing employee SP Number.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {zipFileName && (
            <button
              type="button"
              onClick={() => resetAll(false)}
              disabled={uploading || parsing || Boolean(successSummary)}
              className="px-3 py-2 rounded-xl lg-btn-glass text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear ZIP</span>
            </button>
          )}
          <label
            className={`px-3.5 py-2 rounded-xl lg-btn lg-btn-electric text-[11px] font-extrabold flex items-center gap-1.5 ${
              uploading || parsing || Boolean(successSummary)
                ? "opacity-50 pointer-events-none"
                : "cursor-pointer"
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>
              {zipFileName ? "Choose Another ZIP" : "Select Safety Pass ZIP"}
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,application/zip,application/x-zip-compressed"
              onChange={(e) => void handleZipSelection(e)}
              disabled={uploading || parsing || Boolean(successSummary)}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {/* Persistent Visible Confirmation Banner After ZIP Upload / Replacement */}
      {lastCompletedBanner && !successSummary && (
        <div
          role="status"
          className="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-400/45 flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-xs text-emerald-900 dark:text-emerald-100">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-500" />
            <div className="space-y-1">
              <p className="font-black text-xs sm:text-sm">
                {lastCompletedBanner.headline}
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
                <span>
                  ZIP:{" "}
                  <strong className="font-mono">
                    {lastCompletedBanner.zipFileName}
                  </strong>
                </span>
                <span>
                  Processed:{" "}
                  <strong className="font-mono">
                    {lastCompletedBanner.totalProcessed}
                  </strong>
                </span>
                <span>
                  Uploaded:{" "}
                  <strong className="font-mono">
                    {lastCompletedBanner.uploaded}
                  </strong>
                </span>
                <span>
                  Replaced:{" "}
                  <strong className="font-mono">
                    {lastCompletedBanner.replaced}
                  </strong>
                </span>
                <span className="opacity-80">
                  {lastCompletedBanner.completedAtLabel} IST
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setLastCompletedBanner(null)}
            aria-label="Dismiss ZIP confirmation"
            className="w-7 h-7 rounded-full lg-btn-glass flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {parsing && (
        <div className="p-4 rounded-2xl lg-subpanel space-y-2">
          <div className="flex items-center justify-between text-xs font-bold">
            <span className="flex items-center gap-2">
              <RefreshCw className="w-4 h-4 text-cyan-400 animate-spin" />
              <span>
                Validating ZIP filenames, expiry dates, image headers &amp; SP
                Numbers ({zipFileName})...
              </span>
            </span>
            {parseProgress.total > 0 && (
              <span className="font-mono text-cyan-600 dark:text-cyan-300">
                {parseProgress.done} / {parseProgress.total}
              </span>
            )}
          </div>
          {parseProgress.total > 0 && (
            <div className="w-full h-2 rounded-full bg-slate-200/60 dark:bg-white/10 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-blue-500 via-cyan-400 to-teal-400 transition-all duration-200"
                style={{
                  width: `${Math.round(
                    (parseProgress.done / Math.max(1, parseProgress.total)) * 100
                  )}%`,
                }}
              />
            </div>
          )}
        </div>
      )}

      {parseError && (
        <div className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-400/35 text-xs text-rose-700 dark:text-rose-200 flex items-start gap-2.5">
          <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-500" />
          <span>{parseError}</span>
        </div>
      )}

      {hasAnalyzedZip && (
        <div className="space-y-4">
          {(!migration0007Applied || !storageConfigured) && (
            <div className="p-3.5 rounded-2xl bg-amber-500/15 border border-amber-400/40 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
              <div className="space-y-1">
                <p className="font-extrabold">
                  Bulk Safety Pass Upload Setup Required in This Environment
                </p>
                <p className="text-[11px] opacity-90">
                  Validation &amp; employee SP Number matching succeeded, but
                  Bulk Upload is disabled until all server prerequisites are
                  ready:
                </p>
                <ul className="text-[11px] space-y-0.5 list-disc pl-4">
                  <li>
                    Database Migration{" "}
                    <span className="font-mono font-bold">
                      0007_bulk_safety_pass_storage.sql
                    </span>
                    :{" "}
                    <strong
                      className={
                        migration0007Applied
                          ? "text-emerald-700 dark:text-emerald-300"
                          : "text-rose-700 dark:text-rose-300"
                      }
                    >
                      {migration0007Applied ? "Applied" : "Not Applied"}
                    </strong>
                  </li>
                  <li>
                    Private Supabase Storage (
                    <span className="font-mono">NEXT_PUBLIC_SUPABASE_URL</span>{" "}
                    &amp;{" "}
                    <span className="font-mono">SUPABASE_SERVICE_ROLE_KEY</span>
                    ):{" "}
                    <strong
                      className={
                        storageConfigured
                          ? "text-emerald-700 dark:text-emerald-300"
                          : "text-rose-700 dark:text-rose-300"
                      }
                    >
                      {storageConfigured ? "Configured" : "Missing"}
                    </strong>
                  </li>
                </ul>
              </div>
            </div>
          )}

          {/* 7-Metric Validation Summary KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
            <div className="p-2.5 rounded-2xl lg-subpanel">
              <div className="text-[9.5px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                1. Total Found
              </div>
              <div className="mt-1 text-lg font-black font-mono">
                {totalEntriesFound}
              </div>
            </div>
            <div className="p-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-400/30">
              <div className="text-[9.5px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                2. Valid Files
              </div>
              <div className="mt-1 text-lg font-black font-mono text-emerald-700 dark:text-emerald-300">
                {matchedItems.length}
              </div>
              <div className="text-[9.5px] text-emerald-700/80 dark:text-emerald-200/80">
                {newPassCount} new · {overwriteCount} replace
              </div>
            </div>
            <div className="p-2.5 rounded-2xl bg-rose-500/10 border border-rose-400/30">
              <div className="text-[9.5px] font-bold uppercase tracking-wide text-rose-700 dark:text-rose-300">
                3. Invalid Names
              </div>
              <div className="mt-1 text-lg font-black font-mono text-rose-700 dark:text-rose-300">
                {invalidFilenameIssues.length}
              </div>
            </div>
            <div className="p-2.5 rounded-2xl bg-orange-500/10 border border-orange-400/30">
              <div className="text-[9.5px] font-bold uppercase tracking-wide text-orange-700 dark:text-orange-300">
                4. Duplicate SP
              </div>
              <div className="mt-1 text-lg font-black font-mono text-orange-700 dark:text-orange-300">
                {duplicateIssues.length}
              </div>
            </div>
            <div className="p-2.5 rounded-2xl bg-amber-500/10 border border-amber-400/30">
              <div className="text-[9.5px] font-bold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                5. Unknown SP
              </div>
              <div className="mt-1 text-lg font-black font-mono text-amber-700 dark:text-amber-300">
                {unmatchedItems.length}
              </div>
            </div>
            <div className="p-2.5 rounded-2xl bg-rose-500/10 border border-rose-400/30">
              <div className="text-[9.5px] font-bold uppercase tracking-wide text-rose-700 dark:text-rose-300">
                6. Invalid Images
              </div>
              <div className="mt-1 text-lg font-black font-mono text-rose-700 dark:text-rose-300">
                {invalidImageIssues.length}
              </div>
            </div>
            <div className="p-2.5 rounded-2xl bg-red-500/12 border border-red-400/35">
              <div className="text-[9.5px] font-bold uppercase tracking-wide text-red-700 dark:text-red-300">
                7. Expiry Errors
              </div>
              <div className="mt-1 text-lg font-black font-mono text-red-700 dark:text-red-300">
                {expiryDateIssues.length}
              </div>
            </div>
          </div>

          {/* Strict Validation Blocking Banner */}
          {hasBlockingValidationErrors && (
            <div
              role="alert"
              className="p-4 rounded-2xl bg-red-500/15 border border-red-500/45 text-xs text-red-900 dark:text-red-100 flex items-start gap-2.5"
            >
              <XCircle className="w-5 h-5 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
              <div className="space-y-1">
                <p className="font-black text-xs sm:text-sm">
                  ZIP Submission Blocked — {totalValidationErrors} Validation{" "}
                  {totalValidationErrors === 1 ? "Error" : "Errors"} Detected
                </p>
                <p className="text-[11px] opacity-95">
                  All files inside a Safety Pass ZIP must pass filename, expiry
                  date, image format, duplicate SP, and employee database
                  matching checks before submission is allowed. Inspect the{" "}
                  <strong>Unknown SP ({unmatchedItems.length})</strong> and{" "}
                  <strong>Validation Errors ({localIssues.length})</strong> tabs
                  below, correct the ZIP archive, and re-upload.
                </p>
              </div>
            </div>
          )}

          {/* Existing Safety Pass Replacement Confirmation Warning (Only shown when ZIP is clean) */}
          {!hasBlockingValidationErrors && overwriteCount > 0 && (
            <div className="p-4 rounded-2xl bg-amber-500/15 border border-amber-400/45 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
                <div className="text-xs text-amber-950 dark:text-amber-100">
                  <p className="font-extrabold">
                    Replacement Confirmation Required: {overwriteCount} matched
                    employee(s) already have an active Safety Pass.
                  </p>
                  <p className="text-[11px] opacity-90 mt-0.5">
                    Review the old vs. new filenames and expiry dates below.
                    Only matching employees are updated; unrelated employees are
                    never touched, and previous images remain safe if any upload
                    fails.
                  </p>
                </div>
              </div>

              {/* Scrollable Old -> New Replacement Comparison Preview */}
              <div className="max-h-40 overflow-y-auto rounded-xl bg-white/55 dark:bg-slate-950/45 border border-amber-400/30 divide-y divide-amber-400/20">
                {overwriteItems.map((item) => (
                  <div
                    key={item.entryKey}
                    className="px-3 py-2 text-[11px] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1"
                  >
                    <div className="min-w-0">
                      <span className="font-extrabold">{item.fullName}</span>{" "}
                      <span className="font-mono font-bold text-blue-700 dark:text-cyan-300">
                        ({item.spNumber})
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                      <span className="px-2 py-0.5 rounded bg-slate-500/15 text-slate-700 dark:text-slate-200">
                        Old: {item.existingFilename || "Existing Pass"} · Exp:{" "}
                        {item.existingExpiryDateDisplay || "Unverified"}
                      </span>
                      <span className="font-bold text-amber-600 dark:text-amber-300">
                        →
                      </span>
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 font-bold">
                        New: {item.fileName} · Exp: {item.expiryDateDisplay}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOverwriteMode("REPLACE")}
                  disabled={uploading}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold cursor-pointer transition ${
                    overwriteMode === "REPLACE"
                      ? "bg-amber-500 text-slate-950 shadow"
                      : "lg-btn-glass"
                  }`}
                >
                  Replace Existing ({overwriteCount}) + Upload New (
                  {newPassCount})
                </button>
                {newPassCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setOverwriteMode("SKIP_EXISTING");
                      setConfirmOverwriteChecked(false);
                    }}
                    disabled={uploading}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold cursor-pointer transition ${
                      overwriteMode === "SKIP_EXISTING"
                        ? "bg-teal-500 text-slate-950 shadow"
                        : "lg-btn-glass"
                    }`}
                  >
                    Skip Existing — Upload New Only ({newPassCount})
                  </button>
                )}
              </div>

              {overwriteMode === "REPLACE" && (
                <label className="flex items-center gap-2 text-xs font-bold text-amber-950 dark:text-amber-100 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={confirmOverwriteChecked}
                    onChange={(e) =>
                      setConfirmOverwriteChecked(e.target.checked)
                    }
                    disabled={uploading}
                    className="w-4 h-4 accent-amber-500 rounded"
                  />
                  <span>
                    I confirm replacing {overwriteCount} existing Safety Pass
                    image(s) and updating their expiry dates.
                  </span>
                </label>
              )}
            </div>
          )}

          {/* Preview Filter Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPreviewTab("MATCHED")}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold cursor-pointer transition ${
                  previewTab === "MATCHED"
                    ? "lg-btn lg-btn-teal"
                    : "lg-btn-glass"
                }`}
              >
                Valid &amp; Matched ({matchedItems.length})
              </button>
              <button
                type="button"
                onClick={() => setPreviewTab("UNMATCHED")}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold cursor-pointer transition ${
                  previewTab === "UNMATCHED"
                    ? "bg-amber-500/25 border border-amber-400/50 text-amber-800 dark:text-amber-200"
                    : "lg-btn-glass"
                }`}
              >
                Unknown SP ({unmatchedItems.length})
              </button>
              <button
                type="button"
                onClick={() => setPreviewTab("ISSUES")}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-extrabold cursor-pointer transition ${
                  previewTab === "ISSUES"
                    ? "bg-rose-500/25 border border-rose-400/50 text-rose-800 dark:text-rose-200"
                    : "lg-btn-glass"
                }`}
              >
                Validation Errors ({localIssues.length})
              </button>
            </div>

            {previewTab === "MATCHED" && totalPreviewPages > 1 && (
              <div className="flex items-center gap-1.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                  disabled={previewPage <= 1}
                  className="p-1.5 rounded-lg lg-btn-glass disabled:opacity-40 cursor-pointer"
                  aria-label="Previous preview page"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="font-mono px-1">
                  Page {previewPage} / {totalPreviewPages}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setPreviewPage((p) => Math.min(totalPreviewPages, p + 1))
                  }
                  disabled={previewPage >= totalPreviewPages}
                  className="p-1.5 rounded-lg lg-btn-glass disabled:opacity-40 cursor-pointer"
                  aria-label="Next preview page"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Preview Body */}
          {previewTab === "MATCHED" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {visibleMatchedPage.map((item) => {
                const outcome = outcomes[item.entryKey];
                const thumbUrl = pageThumbnails[item.entryKey];
                return (
                  <div
                    key={item.entryKey}
                    className="p-3 rounded-2xl lg-subpanel flex flex-col gap-2"
                  >
                    <div className="relative h-28 rounded-xl overflow-hidden bg-slate-950/25 border border-white/15 flex items-center justify-center">
                      {thumbUrl ? (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={thumbUrl}
                          alt={`Preview ${item.spNumber}`}
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <div className="text-[10px] text-slate-400 animate-pulse">
                          Loading preview...
                        </div>
                      )}
                      <span
                        className={`absolute top-1.5 right-1.5 px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                          outcome?.status === "UPLOADED" ||
                          outcome?.status === "REPLACED"
                            ? "bg-emerald-500 text-white"
                            : outcome?.status === "FAILED"
                              ? "bg-rose-500 text-white"
                              : outcome?.status === "SKIPPED"
                                ? "bg-slate-600 text-white"
                                : item.willReplaceExisting
                                  ? "bg-amber-500 text-slate-950"
                                  : "bg-cyan-500 text-slate-950"
                        }`}
                      >
                        {outcome?.status ||
                          (item.willReplaceExisting ? "Replace" : "New")}
                      </span>
                      <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-slate-950/75 text-white text-[9px] font-mono font-bold">
                        {item.formatType === "FILENAME_STANDARD"
                          ? "Standard"
                          : "Legacy"}
                      </span>
                    </div>

                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-extrabold truncate">
                        {item.fullName}
                      </div>
                      <div className="text-[11px] font-mono font-bold text-blue-600 dark:text-cyan-300 truncate">
                        {item.spNumber}
                      </div>
                      <div className="inline-flex items-center gap-1 text-[10px] font-mono font-bold text-emerald-700 dark:text-emerald-300">
                        <CalendarClock className="w-3 h-3 shrink-0" />
                        <span>Valid Until: {item.expiryDateDisplay}</span>
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {item.fileName} · {item.width}×{item.height} ·{" "}
                        {formatKb(item.sizeBytes)}
                      </div>
                      {item.willReplaceExisting && (
                        <div className="text-[10px] text-amber-700 dark:text-amber-300 truncate">
                          Replaces: {item.existingFilename || "Existing pass"} (
                          {item.existingExpiryDateDisplay || "Unverified"})
                        </div>
                      )}
                      {!item.isMasterActive && (
                        <div className="text-[10px] font-bold text-amber-600 dark:text-amber-300">
                          Inactive master employee
                        </div>
                      )}
                      {outcome?.error && (
                        <div className="text-[10px] font-semibold text-rose-600 dark:text-rose-300">
                          {outcome.error}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
              {matchedItems.length === 0 && (
                <div className="col-span-full p-4 rounded-2xl lg-subpanel text-center text-xs text-slate-500">
                  No valid ZIP entries matched existing employees in the
                  database.
                </div>
              )}
            </div>
          )}

          {previewTab === "UNMATCHED" && (
            <div className="max-h-60 overflow-y-auto rounded-2xl lg-subpanel divide-y divide-white/10">
              {unmatchedItems.length === 0 ? (
                <div className="p-4 text-center text-xs text-emerald-600 dark:text-emerald-300 font-bold">
                  All valid ZIP filenames matched existing employees.
                </div>
              ) : (
                unmatchedItems.map((u) => (
                  <div
                    key={u.entryKey}
                    className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-mono font-bold text-amber-700 dark:text-amber-300">
                      {u.fileName}{" "}
                      <span className="opacity-80">({u.spNumber})</span>
                    </span>
                    <span className="text-[11px] text-slate-600 dark:text-slate-300">
                      {u.reason}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}

          {previewTab === "ISSUES" && (
            <div className="max-h-60 overflow-y-auto rounded-2xl lg-subpanel divide-y divide-white/10">
              {localIssues.length === 0 ? (
                <div className="p-4 text-center text-xs text-emerald-600 dark:text-emerald-300 font-bold">
                  Zero filename, expiry date, duplicate, security, or image
                  errors detected.
                </div>
              ) : (
                localIssues.map((iss, idx) => (
                  <div
                    key={`${iss.entryKey}-${idx}`}
                    className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-rose-500/20 text-rose-700 dark:text-rose-200 uppercase shrink-0">
                        {issueCategoryLabel(iss.category)}
                      </span>
                      <span className="font-mono font-bold truncate">
                        {iss.fileName}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-600 dark:text-slate-300">
                      {iss.reason}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Upload Progress Bar & Summary */}
          {(uploading || Object.keys(outcomes).length > 0) && (
            <div className="p-4 rounded-2xl lg-subpanel space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold">
                <span className="flex items-center gap-2">
                  {uploading ? (
                    <RefreshCw className="w-4 h-4 text-cyan-400 animate-spin" />
                  ) : outcomeCounts.failed > 0 ? (
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  )}
                  <span>
                    {uploading
                      ? "Uploading Safety Passes in secure batches..."
                      : "Upload Summary"}
                  </span>
                </span>
                <span className="font-mono text-[11px]">
                  {uploadProgress.done} / {uploadProgress.total} (
                  {uploadProgress.total > 0
                    ? Math.round(
                        (uploadProgress.done / uploadProgress.total) * 100
                      )
                    : 100}
                  %)
                </span>
              </div>

              <div className="w-full h-2.5 rounded-full bg-slate-200/60 dark:bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-teal-500 via-cyan-400 to-blue-500 transition-all duration-200"
                  style={{
                    width: `${
                      uploadProgress.total > 0
                        ? Math.round(
                            (uploadProgress.done / uploadProgress.total) * 100
                          )
                        : 100
                    }%`,
                  }}
                />
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold">
                <span className="text-emerald-600 dark:text-emerald-300">
                  Uploaded: {outcomeCounts.uploaded}
                </span>
                <span className="text-cyan-600 dark:text-cyan-300">
                  Replaced: {outcomeCounts.replaced}
                </span>
                <span className="text-slate-500 dark:text-slate-300">
                  Skipped: {outcomeCounts.skipped}
                </span>
                <span className="text-rose-600 dark:text-rose-300">
                  Failed: {outcomeCounts.failed}
                </span>
              </div>

              {/* Explicit Warning Panel with Failed File Details — never cleared until resolved */}
              {!uploading && failedItems.length > 0 && (
                <div
                  role="alert"
                  className="mt-2 p-3.5 rounded-2xl bg-rose-500/12 border border-rose-400/40 space-y-2"
                >
                  <div className="flex items-start gap-2 text-xs text-rose-800 dark:text-rose-200">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-500" />
                    <div>
                      <p className="font-extrabold">
                        Upload Incomplete: {failedItems.length} file
                        {failedItems.length === 1 ? "" : "s"} failed to upload.
                      </p>
                      <p className="text-[11px] opacity-90 mt-0.5">
                        Successfully saved passes have been preserved, and
                        failed replacements kept their previous Safety Pass
                        images intact. Review the failed files below and click{" "}
                        <span className="font-bold">Retry Failed</span> to retry
                        only the failed uploads.
                      </p>
                    </div>
                  </div>
                  <div className="max-h-40 overflow-y-auto rounded-xl bg-white/50 dark:bg-slate-950/40 border border-rose-400/25 divide-y divide-rose-400/15">
                    {failedItems.map((item) => {
                      const failOutcome = outcomes[item.entryKey];
                      return (
                        <div
                          key={item.entryKey}
                          className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                        >
                          <div className="min-w-0">
                            <span className="font-mono font-bold text-rose-700 dark:text-rose-300">
                              {item.fileName}
                            </span>
                            <span className="text-slate-600 dark:text-slate-300">
                              {" "}
                              · {item.spNumber} ({item.fullName})
                            </span>
                          </div>
                          <span className="text-rose-700 dark:text-rose-200 font-semibold">
                            {failOutcome?.error || "Upload failed."}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Action Bar: Confirm & Upload + Retry Failed Only */}
          <div className="flex flex-wrap items-center justify-end gap-2.5">
            {failedItems.length > 0 && !uploading && (
              <button
                type="button"
                onClick={() => void runBatchUpload(failedItems)}
                className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black flex items-center gap-1.5 cursor-pointer shadow"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry Failed ({failedItems.length})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void runBatchUpload(itemsEligibleForUpload)}
              disabled={!canStartUpload}
              className="px-4 py-2.5 rounded-xl lg-btn lg-btn-teal text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>
                {uploading
                  ? "Uploading..."
                  : hasBlockingValidationErrors
                    ? `Blocked (${totalValidationErrors} Error${
                        totalValidationErrors === 1 ? "" : "s"
                      })`
                    : itemsEligibleForUpload.length === 0 &&
                        outcomeCounts.uploaded + outcomeCounts.replaced > 0
                      ? "All Matched Passes Saved"
                      : overwriteMode === "REPLACE" && overwriteCount > 0
                        ? `Confirm Replace & Upload (${itemsEligibleForUpload.length} Pass${
                            itemsEligibleForUpload.length === 1 ? "" : "es"
                          })`
                        : `Confirm & Upload (${itemsEligibleForUpload.length} Pass${
                            itemsEligibleForUpload.length === 1 ? "" : "es"
                          })`}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* 3D Liquid Glass Success Confirmation Modal with Animated Checkmark & 3s Auto-Reset */}
      {successSummary &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="bulk-pass-success-title"
            className="fixed inset-0 z-[140] lg-modal-backdrop flex items-center justify-center p-4"
          >
            <LiquidGlassCard className="lg-modal-enter w-full max-w-md rounded-[2rem] p-6 sm:p-7 space-y-5 text-center border border-emerald-400/35">
              {/* Animated 3D Glass Checkmark Badge */}
              <div className="relative mx-auto w-20 h-20 flex items-center justify-center">
                <div className="absolute inset-0 rounded-full bg-gradient-to-br from-emerald-400/30 via-teal-400/25 to-cyan-400/30 blur-xl animate-pulse" />
                <div className="lg-check-ring relative w-20 h-20 rounded-full bg-gradient-to-br from-emerald-500 via-teal-500 to-cyan-500 p-[2px] shadow-[0_14px_34px_-8px_rgba(16,185,129,0.65)]">
                  <div className="w-full h-full rounded-full bg-gradient-to-br from-emerald-500/95 via-teal-500/95 to-cyan-600/95 flex items-center justify-center border border-white/35">
                    <svg
                      viewBox="0 0 56 56"
                      className="w-12 h-12 text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.22)]"
                      fill="none"
                      aria-hidden="true"
                    >
                      <circle
                        cx="28"
                        cy="28"
                        r="24"
                        stroke="currentColor"
                        strokeOpacity="0.35"
                        strokeWidth="2.5"
                        className="lg-check-circle"
                      />
                      <path
                        d="M17 28.5L24.5 36L39.5 21"
                        stroke="currentColor"
                        strokeWidth="4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="lg-check-tick"
                      />
                    </svg>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <h3
                  id="bulk-pass-success-title"
                  className="text-base sm:text-lg font-black tracking-tight text-slate-900 dark:text-white"
                >
                  {successSummary.headline}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300/85">
                  All validated Safety Passes and verified expiry dates are
                  stored securely in private Storage and updated across the
                  dashboard.
                </p>
              </div>

              {/* Dynamic Upload Summary Stats */}
              <div className="grid grid-cols-2 gap-2.5 text-left">
                <div className="p-3 rounded-2xl lg-subpanel">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Total Processed
                  </div>
                  <div className="mt-1 text-lg font-black font-mono text-slate-900 dark:text-white">
                    {successSummary.totalProcessed}
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-emerald-500/12 border border-emerald-400/35">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                    Successfully Uploaded
                  </div>
                  <div className="mt-1 text-lg font-black font-mono text-emerald-700 dark:text-emerald-300">
                    {successSummary.uploaded}
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-cyan-500/12 border border-cyan-400/35">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-cyan-700 dark:text-cyan-300">
                    Successfully Replaced
                  </div>
                  <div className="mt-1 text-lg font-black font-mono text-cyan-700 dark:text-cyan-300">
                    {successSummary.replaced}
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-slate-500/10 border border-slate-400/30">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-slate-600 dark:text-slate-300">
                    Failed
                  </div>
                  <div className="mt-1 text-lg font-black font-mono text-slate-800 dark:text-slate-100">
                    {successSummary.failed}
                  </div>
                </div>
              </div>

              {/* 3-Second Auto-Reset Countdown Progress Bar */}
              <div className="space-y-1.5 pt-1">
                <div className="w-full h-1.5 rounded-full bg-slate-200/70 dark:bg-white/10 overflow-hidden">
                  <div className="lg-auto-reset-bar h-full w-full rounded-full bg-gradient-to-r from-emerald-400 via-teal-400 to-cyan-400" />
                </div>
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  Closing &amp; resetting ZIP picker in 3 seconds (summary
                  remains visible above)...
                </p>
              </div>
            </LiquidGlassCard>
          </div>,
          document.body
        )}
    </div>
  );
}
