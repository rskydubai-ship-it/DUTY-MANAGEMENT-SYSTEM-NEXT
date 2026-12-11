"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  CheckCircle2,
  Clock,
  Edit3,
  Eye,
  Film,
  Image as ImageIcon,
  Link2,
  Loader2,
  Megaphone,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Repeat,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import LiquidGlassCard from "@/components/LiquidGlassCard";
import AdvertisementMediaFrame from "@/components/AdvertisementMediaFrame";
import {
  AD_DEFAULT_CAMPAIGN_DURATION_DAYS,
  AD_DEFAULT_DISPLAY_DURATION_SECONDS,
  AD_DEFAULT_PLAYBACK_MODE,
  AD_DISPLAY_DURATION_PRESETS,
  AD_MAX_CAMPAIGN_DURATION_DAYS,
  AD_MAX_DISPLAY_DURATION_SECONDS,
  AD_MAX_IMAGE_BYTES,
  AD_MIN_CAMPAIGN_DURATION_DAYS,
  AD_MIN_DISPLAY_DURATION_SECONDS,
  computeCampaignSchedule,
  formatIstDateHuman,
  getAdMaxVideoBytes,
  getTodayIstDateString,
  normalizeAdvertisementPlaybackMode,
  validateAdvertisementMediaBytes,
  type AdminAdvertisementItem,
  type AdvertisementCampaignStatus,
  type AdvertisementMediaType,
  type AdvertisementPlaybackMode,
} from "@/lib/advertisements";

interface AdminAdsSectionProps {
  onNotice: (type: "success" | "error", msg: string) => void;
}

interface AdFormState {
  id: number | null;
  title: string;
  description: string;
  destinationUrl: string;
  displayDurationSeconds: number;
  campaignStartDate: string;
  campaignDurationDays: number;
  displayOrder: number;
  isActive: boolean;
  existingMediaUrl: string;
  existingMediaType: AdvertisementMediaType;
  existingMimeType: string;
}

interface PreviewModalData {
  title: string;
  description: string;
  mediaUrl: string;
  mediaType: AdvertisementMediaType;
  mimeType: string;
  destinationUrl: string | null;
  displayDurationSeconds: number;
  status: AdvertisementCampaignStatus;
  campaignStartDate: string;
  lastActiveDate: string;
  expiryDate: string;
  remainingDays: number;
  campaignDurationDays: number;
}

interface SelectedMediaMeta {
  mediaType: AdvertisementMediaType;
  mimeType: string;
  width: number | null;
  height: number | null;
  sizeBytes: number;
}

const SIGNED_UPLOAD_THRESHOLD_BYTES = 3_500_000;

function probeVideoDimensions(
  objectUrl: string
): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    if (typeof document === "undefined") {
      resolve(null);
      return;
    }
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    let settled = false;
    const finish = (dims: { width: number; height: number } | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute("src");
      try {
        video.load();
      } catch {
        // Ignore cleanup errors
      }
      resolve(dims);
    };
    const timer = setTimeout(() => finish(null), 2000);
    video.onloadedmetadata = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        finish({ width: video.videoWidth, height: video.videoHeight });
      } else {
        finish(null);
      }
    };
    video.onerror = () => finish(null);
    video.src = objectUrl;
  });
}

function buildEmptyForm(todayIst: string, nextOrder: number): AdFormState {
  return {
    id: null,
    title: "",
    description: "",
    destinationUrl: "",
    displayDurationSeconds: AD_DEFAULT_DISPLAY_DURATION_SECONDS,
    campaignStartDate: todayIst,
    campaignDurationDays: AD_DEFAULT_CAMPAIGN_DURATION_DAYS,
    displayOrder: nextOrder,
    isActive: true,
    existingMediaUrl: "",
    existingMediaType: "IMAGE",
    existingMimeType: "",
  };
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getStatusBadgeClasses(status: AdvertisementCampaignStatus): string {
  switch (status) {
    case "ACTIVE":
      return "bg-emerald-500/18 border-emerald-400/50 text-emerald-700 dark:text-emerald-300";
    case "SCHEDULED":
      return "bg-cyan-500/18 border-cyan-400/50 text-cyan-700 dark:text-cyan-300";
    case "EXPIRED":
      return "bg-rose-500/18 border-rose-400/50 text-rose-700 dark:text-rose-300";
    case "INACTIVE":
    default:
      return "bg-slate-500/18 border-slate-400/45 text-slate-700 dark:text-slate-300";
  }
}

export default function AdminAdsSection({ onNotice }: AdminAdsSectionProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const localPreviewUrlRef = useRef<string | null>(null);

  const [todayIst, setTodayIst] = useState<string>(() =>
    getTodayIstDateString()
  );
  const [ads, setAds] = useState<AdminAdvertisementItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [migration0008Applied, setMigration0008Applied] = useState(true);
  const [storageConfigured, setStorageConfigured] = useState(true);
  const [maxVideoBytes, setMaxVideoBytes] = useState<number>(() =>
    getAdMaxVideoBytes()
  );
  const [statusFilter, setStatusFilter] = useState<
    "ALL" | AdvertisementCampaignStatus
  >("ALL");
  const [savedPlaybackMode, setSavedPlaybackMode] =
    useState<AdvertisementPlaybackMode>(AD_DEFAULT_PLAYBACK_MODE);
  const [playbackModeDraft, setPlaybackModeDraft] =
    useState<AdvertisementPlaybackMode>(AD_DEFAULT_PLAYBACK_MODE);
  const [savingPlaybackMode, setSavingPlaybackMode] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<AdFormState>(() =>
    buildEmptyForm(getTodayIstDateString(), 1)
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedMediaMeta, setSelectedMediaMeta] =
    useState<SelectedMediaMeta | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string>("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [uploadStageLabel, setUploadStageLabel] = useState<string | null>(null);

  const [previewAd, setPreviewAd] = useState<PreviewModalData | null>(null);
  const [deleteTarget, setDeleteTarget] =
    useState<AdminAdvertisementItem | null>(null);

  const revokeLocalPreview = useCallback(() => {
    if (localPreviewUrlRef.current) {
      URL.revokeObjectURL(localPreviewUrlRef.current);
      localPreviewUrlRef.current = null;
    }
    setLocalPreviewUrl("");
  }, []);

  useEffect(() => {
    return () => {
      if (localPreviewUrlRef.current) {
        URL.revokeObjectURL(localPreviewUrlRef.current);
        localPreviewUrlRef.current = null;
      }
    };
  }, []);

  const fetchAds = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/advertisements", {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok) {
        onNotice("error", json.error || "Failed to load advertisements.");
        return;
      }
      setAds(json.advertisements || []);
      if (json.todayIst) setTodayIst(json.todayIst);
      if (json.playbackMode) {
        const mode = normalizeAdvertisementPlaybackMode(json.playbackMode);
        setSavedPlaybackMode(mode);
        setPlaybackModeDraft(mode);
      }
      if (typeof json.maxVideoBytes === "number" && json.maxVideoBytes > 0) {
        setMaxVideoBytes(json.maxVideoBytes);
      }
      setMigration0008Applied(json.migration0008Applied !== false);
      setStorageConfigured(json.storageConfigured !== false);
    } catch {
      onNotice("error", "Network error loading advertisements.");
    } finally {
      setLoading(false);
    }
  }, [onNotice]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchAds();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchAds]);

  const counts = useMemo(
    () => ({
      total: ads.length,
      active: ads.filter((a) => a.status === "ACTIVE").length,
      scheduled: ads.filter((a) => a.status === "SCHEDULED").length,
      expired: ads.filter((a) => a.status === "EXPIRED").length,
      inactive: ads.filter((a) => a.status === "INACTIVE").length,
    }),
    [ads]
  );

  const filteredAds = useMemo(() => {
    if (statusFilter === "ALL") return ads;
    return ads.filter((a) => a.status === statusFilter);
  }, [ads, statusFilter]);

  const liveFormSchedule = useMemo(
    () =>
      computeCampaignSchedule({
        campaignStartDate: form.campaignStartDate,
        campaignDurationDays: form.campaignDurationDays,
        isActive: form.isActive,
        todayIst,
      }),
    [form.campaignStartDate, form.campaignDurationDays, form.isActive, todayIst]
  );

  const openCreateForm = () => {
    revokeLocalPreview();
    setSelectedFile(null);
    setSelectedMediaMeta(null);
    setFileError(null);
    setFormError(null);
    setUploadStageLabel(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    const nextOrder =
      ads.length > 0 ? Math.max(...ads.map((a) => a.displayOrder)) + 1 : 1;
    setForm(buildEmptyForm(todayIst, nextOrder));
    setShowForm(true);
  };

  const openEditForm = (ad: AdminAdvertisementItem) => {
    revokeLocalPreview();
    setSelectedFile(null);
    setSelectedMediaMeta({
      mediaType: ad.mediaType,
      mimeType: ad.mimeType,
      width: ad.imageWidth ?? null,
      height: ad.imageHeight ?? null,
      sizeBytes: ad.fileSizeBytes,
    });
    setFileError(null);
    setFormError(null);
    setUploadStageLabel(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setForm({
      id: ad.id,
      title: ad.title,
      description: ad.description,
      destinationUrl: ad.destinationUrl || "",
      displayDurationSeconds: ad.displayDurationSeconds,
      campaignStartDate: ad.campaignStartDate,
      campaignDurationDays: ad.campaignDurationDays,
      displayOrder: ad.displayOrder,
      isActive: ad.isActive,
      existingMediaUrl: ad.mediaUrl || ad.imageUrl,
      existingMediaType: ad.mediaType,
      existingMimeType: ad.mimeType,
    });
    setShowForm(true);
  };

  const closeForm = () => {
    revokeLocalPreview();
    setSelectedFile(null);
    setSelectedMediaMeta(null);
    setFileError(null);
    setFormError(null);
    setUploadStageLabel(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setShowForm(false);
  };

  const handleMediaPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileError(null);
    setFormError(null);

    try {
      const maxVideoMb = Math.round(maxVideoBytes / (1024 * 1024));
      if (file.size <= 0) {
        setFileError("Selected file is empty (0 bytes).");
        if (fileInputRef.current) fileInputRef.current.value = "";
        return;
      }

      // Inspect header first (64 KB) for instant video detection without loading multi-MB video into RAM
      const headerBytes = new Uint8Array(
        await file.slice(0, Math.min(file.size, 65536)).arrayBuffer()
      );
      const looksLikeVideo =
        (headerBytes.length >= 12 &&
          headerBytes[4] === 0x66 &&
          headerBytes[5] === 0x74 &&
          headerBytes[6] === 0x79 &&
          headerBytes[7] === 0x70) ||
        (headerBytes.length >= 4 &&
          headerBytes[0] === 0x1a &&
          headerBytes[1] === 0x45 &&
          headerBytes[2] === 0xdf &&
          headerBytes[3] === 0xa3);

      let check;
      if (looksLikeVideo) {
        if (file.size > maxVideoBytes) {
          setSelectedFile(null);
          revokeLocalPreview();
          setFileError(
            `Video exceeds the ${maxVideoMb} MB limit (${formatBytes(file.size)}).`
          );
          if (fileInputRef.current) fileInputRef.current.value = "";
          return;
        }
        check = validateAdvertisementMediaBytes(headerBytes, file.size);
      } else {
        if (file.size > AD_MAX_IMAGE_BYTES) {
          setSelectedFile(null);
          revokeLocalPreview();
          setFileError(
            `Image exceeds the 5 MB limit (${formatBytes(file.size)}). For videos, upload MP4 or WebM up to ${maxVideoMb} MB.`
          );
          if (fileInputRef.current) fileInputRef.current.value = "";
          return;
        }
        const fullBytes = new Uint8Array(await file.arrayBuffer());
        check = validateAdvertisementMediaBytes(fullBytes, file.size);
      }

      if (!check.valid || !check.mediaType || !check.mimeType) {
        setSelectedFile(null);
        revokeLocalPreview();
        setFileError(
          check.error ||
            "Please select a valid Image (JPG, JPEG, PNG, WebP) or Video (MP4, WebM)."
        );
        if (fileInputRef.current) fileInputRef.current.value = "";
        return;
      }

      revokeLocalPreview();
      const objUrl = URL.createObjectURL(file);
      localPreviewUrlRef.current = objUrl;
      setLocalPreviewUrl(objUrl);
      setSelectedFile(file);

      const initialMeta: SelectedMediaMeta = {
        mediaType: check.mediaType,
        mimeType: check.mimeType,
        width: check.width ?? null,
        height: check.height ?? null,
        sizeBytes: file.size,
      };
      setSelectedMediaMeta(initialMeta);

      // Probe video resolution asynchronously for metadata display & server record
      if (check.mediaType === "VIDEO") {
        const dims = await probeVideoDimensions(objUrl);
        if (dims && localPreviewUrlRef.current === objUrl) {
          setSelectedMediaMeta((prev) =>
            prev
              ? { ...prev, width: dims.width, height: dims.height }
              : initialMeta
          );
        }
      }
    } catch {
      setFileError("Unable to read selected advertisement file.");
    }
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const trimmedTitle = form.title.trim();
    if (!trimmedTitle) {
      setFormError("Advertisement Title is required.");
      return;
    }
    if (!form.id && !selectedFile) {
      setFormError(
        "Please upload an advertisement image (JPG, JPEG, PNG, WebP) or video (MP4, WebM)."
      );
      return;
    }

    setBusy(true);
    try {
      const useSignedDirectUpload = Boolean(
        selectedFile &&
          selectedMediaMeta &&
          (selectedMediaMeta.mediaType === "VIDEO" ||
            selectedFile.size > SIGNED_UPLOAD_THRESHOLD_BYTES)
      );

      let res: Response;
      if (useSignedDirectUpload && selectedFile && selectedMediaMeta) {
        // Step 1: Mint single-use signed upload URL from Admin API (bypasses 4.5 MB serverless body limit)
        setUploadStageLabel("Preparing secure upload...");
        const signRes = await fetch("/api/admin/advertisements/upload-url", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileName: selectedFile.name,
            mimeType: selectedMediaMeta.mimeType,
            sizeBytes: selectedFile.size,
          }),
        });
        const signJson = await signRes.json().catch(() => ({}));
        if (!signRes.ok || !signJson.uploadUrl || !signJson.storagePath) {
          setFormError(
            signJson.error || "Unable to initialize secure media upload."
          );
          return;
        }

        // Step 2: Upload raw media directly to Supabase private Storage via signed URL
        setUploadStageLabel(
          selectedMediaMeta.mediaType === "VIDEO"
            ? "Uploading video..."
            : "Uploading media..."
        );
        const putRes = await fetch(signJson.uploadUrl, {
          method: "PUT",
          headers: {
            "Content-Type": selectedMediaMeta.mimeType,
            "x-upsert": "false",
          },
          body: selectedFile,
        });
        if (!putRes.ok) {
          setFormError(
            "Direct media upload to private Storage failed. Please verify the file and try again."
          );
          return;
        }

        // Step 3: Finalize DB record & trigger server-side binary signature verification
        setUploadStageLabel("Verifying media & saving...");
        res = await fetch("/api/admin/advertisements", {
          method: form.id !== null ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(form.id !== null ? { id: form.id } : {}),
            title: trimmedTitle,
            description: form.description.trim(),
            destinationUrl: form.destinationUrl.trim(),
            displayDurationSeconds: form.displayDurationSeconds,
            campaignStartDate: form.campaignStartDate,
            campaignDurationDays: form.campaignDurationDays,
            displayOrder: form.displayOrder,
            isActive: form.isActive,
            uploadedStoragePath: signJson.storagePath,
            uploadedOriginalFilename: selectedFile.name,
            mediaWidth: selectedMediaMeta.width,
            mediaHeight: selectedMediaMeta.height,
          }),
        });
      } else {
        setUploadStageLabel("Saving...");
        const fd = new FormData();
        if (form.id !== null) {
          fd.append("id", String(form.id));
        }
        fd.append("title", trimmedTitle);
        fd.append("description", form.description.trim());
        fd.append("destinationUrl", form.destinationUrl.trim());
        fd.append(
          "displayDurationSeconds",
          String(form.displayDurationSeconds)
        );
        fd.append("campaignStartDate", form.campaignStartDate);
        fd.append("campaignDurationDays", String(form.campaignDurationDays));
        fd.append("displayOrder", String(form.displayOrder));
        fd.append("isActive", form.isActive ? "true" : "false");
        if (selectedFile) {
          fd.append("media", selectedFile);
        }

        res = await fetch("/api/admin/advertisements", {
          method: form.id !== null ? "PATCH" : "POST",
          body: fd,
        });
      }

      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(json.error || "Could not save advertisement.");
        return;
      }

      onNotice(
        "success",
        json.message ||
          (form.id !== null
            ? "Advertisement updated."
            : "Advertisement created.")
      );
      closeForm();
      await fetchAds();
    } catch {
      setFormError("Network error while saving advertisement.");
    } finally {
      setUploadStageLabel(null);
      setBusy(false);
    }
  };

  const handleSavePlaybackMode = async () => {
    setSavingPlaybackMode(true);
    try {
      const res = await fetch("/api/admin/advertisements", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_PLAYBACK_MODE",
          playbackMode: playbackModeDraft,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onNotice("error", json.error || "Unable to save playback mode.");
        return;
      }
      const saved = normalizeAdvertisementPlaybackMode(
        json.playbackMode ?? playbackModeDraft
      );
      setSavedPlaybackMode(saved);
      setPlaybackModeDraft(saved);
      onNotice(
        "success",
        json.message ||
          `Advertisement Playback Mode saved (${
            saved === "LOOP" ? "LOOP" : "NO LOOP"
          }).`
      );
    } catch {
      onNotice("error", "Network error saving Advertisement Playback Mode.");
    } finally {
      setSavingPlaybackMode(false);
    }
  };

  const handleToggleActive = async (ad: AdminAdvertisementItem) => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/advertisements", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "TOGGLE_ACTIVE",
          id: ad.id,
          isActive: !ad.isActive,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onNotice("error", json.error || "Unable to update status.");
        return;
      }
      onNotice("success", json.message || "Advertisement status updated.");
      await fetchAds();
    } catch {
      onNotice("error", "Network error updating advertisement status.");
    } finally {
      setBusy(false);
    }
  };

  const handleMoveOrder = async (
    ad: AdminAdvertisementItem,
    direction: "UP" | "DOWN"
  ) => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/advertisements", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "MOVE",
          id: ad.id,
          direction,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onNotice("error", json.error || "Unable to change display order.");
        return;
      }
      onNotice("success", json.message || "Display order updated.");
      await fetchAds();
    } catch {
      onNotice("error", "Network error changing display order.");
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/admin/advertisements?id=${encodeURIComponent(deleteTarget.id)}`,
        { method: "DELETE" }
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        onNotice("error", json.error || "Failed to delete advertisement.");
        return;
      }
      onNotice("success", json.message || "Advertisement deleted.");
      if (form.id === deleteTarget.id) {
        closeForm();
      }
      setDeleteTarget(null);
      await fetchAds();
    } catch {
      onNotice("error", "Network error deleting advertisement.");
    } finally {
      setBusy(false);
    }
  };

  const openDraftPreview = () => {
    const mediaUrl = localPreviewUrl || form.existingMediaUrl;
    if (!mediaUrl) {
      setFormError("Upload an advertisement image or video to preview it.");
      return;
    }
    const mediaType: AdvertisementMediaType = localPreviewUrl
      ? selectedMediaMeta?.mediaType || "IMAGE"
      : form.existingMediaType;
    const mimeType = localPreviewUrl
      ? selectedMediaMeta?.mimeType || ""
      : form.existingMimeType;
    setPreviewAd({
      title: form.title.trim() || "Untitled Advertisement",
      description: form.description.trim(),
      mediaUrl,
      mediaType,
      mimeType,
      destinationUrl: form.destinationUrl.trim() || null,
      displayDurationSeconds: form.displayDurationSeconds,
      status: liveFormSchedule.status,
      campaignStartDate: liveFormSchedule.campaignStartDate,
      lastActiveDate: liveFormSchedule.lastActiveDate,
      expiryDate: liveFormSchedule.expiryDate,
      remainingDays: liveFormSchedule.remainingDays,
      campaignDurationDays: liveFormSchedule.campaignDurationDays,
    });
  };

  const openSavedPreview = (ad: AdminAdvertisementItem) => {
    setPreviewAd({
      title: ad.title,
      description: ad.description,
      mediaUrl: ad.mediaUrl || ad.imageUrl,
      mediaType: ad.mediaType,
      mimeType: ad.mimeType,
      destinationUrl: ad.destinationUrl,
      displayDurationSeconds: ad.displayDurationSeconds,
      status: ad.status,
      campaignStartDate: ad.campaignStartDate,
      lastActiveDate: ad.lastActiveDate,
      expiryDate: ad.expiryDate,
      remainingDays: ad.remainingDays,
      campaignDurationDays: ad.campaignDurationDays,
    });
  };

  const systemReady = migration0008Applied && storageConfigured;
  const activePreviewMediaUrl = localPreviewUrl || form.existingMediaUrl;
  const activePreviewMediaType: AdvertisementMediaType = localPreviewUrl
    ? selectedMediaMeta?.mediaType || "IMAGE"
    : form.existingMediaType;
  const activePreviewMimeType = localPreviewUrl
    ? selectedMediaMeta?.mimeType || ""
    : form.existingMimeType;
  const maxVideoMb = Math.round(maxVideoBytes / (1024 * 1024));

  return (
    <div className="lg-page-enter space-y-5">
      {/* Header & Action Bar */}
      <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-600 via-violet-600 to-cyan-500 text-white flex items-center justify-center shadow-lg border border-white/30 shrink-0">
              <Megaphone className="w-5 h-5 lg-icon-glow" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-black tracking-tight">
                Login Screen Advertisement Manager
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300/80">
                Manage sliding carousel advertisements with independent slide
                timers &amp; Asia/Kolkata campaign schedules · IST Today:{" "}
                <span className="font-mono font-bold text-blue-700 dark:text-cyan-300">
                  {formatIstDateHuman(todayIst)}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchAds()}
              disabled={loading || busy}
              className="w-9 h-9 lg-circle-btn flex items-center justify-center text-slate-700 dark:text-cyan-300 cursor-pointer disabled:opacity-50"
              title="Refresh Advertisements"
            >
              <RefreshCw
                className={`w-4 h-4 ${loading ? "animate-spin" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={showForm ? closeForm : openCreateForm}
              disabled={!systemReady || busy}
              className="px-4 py-2.5 rounded-2xl lg-btn lg-btn-electric text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {showForm ? (
                <>
                  <X className="w-4 h-4" />
                  <span>Close Form</span>
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  <span>Add New Advertisement</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Setup Prerequisite Warning if 0008 or Storage Missing */}
        {!systemReady && (
          <div className="p-4 rounded-2xl bg-amber-500/15 border border-amber-400/45 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
            <div className="space-y-1">
              <p className="font-extrabold">
                Advertisement Storage Setup Required in This Environment
              </p>
              <ul className="text-[11px] list-disc pl-4 space-y-0.5">
                <li>
                  Migration{" "}
                  <span className="font-mono font-bold">
                    0008_login_advertisements.sql
                  </span>
                  :{" "}
                  <strong>
                    {migration0008Applied ? "Applied" : "Not Applied"}
                  </strong>
                </li>
                <li>
                  Private Supabase Storage (
                  <span className="font-mono">advertisements</span> bucket):{" "}
                  <strong>
                    {storageConfigured ? "Configured" : "Missing"}
                  </strong>
                </li>
              </ul>
            </div>
          </div>
        )}

        {/* KPI Status Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          {[
            {
              key: "ALL" as const,
              label: "Total Ads",
              value: counts.total,
              tone: "lg-subpanel",
              text: "text-slate-900 dark:text-white",
            },
            {
              key: "ACTIVE" as const,
              label: "Active Now",
              value: counts.active,
              tone: "bg-emerald-500/12 border border-emerald-400/35",
              text: "text-emerald-700 dark:text-emerald-300",
            },
            {
              key: "SCHEDULED" as const,
              label: "Scheduled",
              value: counts.scheduled,
              tone: "bg-cyan-500/12 border border-cyan-400/35",
              text: "text-cyan-700 dark:text-cyan-300",
            },
            {
              key: "EXPIRED" as const,
              label: "Expired",
              value: counts.expired,
              tone: "bg-rose-500/12 border border-rose-400/35",
              text: "text-rose-700 dark:text-rose-300",
            },
            {
              key: "INACTIVE" as const,
              label: "Inactive",
              value: counts.inactive,
              tone: "bg-slate-500/10 border border-slate-400/30",
              text: "text-slate-700 dark:text-slate-300",
            },
          ].map((stat) => {
            const selected = statusFilter === stat.key;
            return (
              <button
                key={stat.key}
                type="button"
                onClick={() => setStatusFilter(stat.key)}
                className={`p-3 rounded-2xl text-left transition cursor-pointer ${
                  stat.tone
                } ${selected ? "ring-2 ring-cyan-400/80 shadow" : ""}`}
              >
                <div className="text-[10px] font-bold uppercase tracking-wide opacity-80">
                  {stat.label}
                </div>
                <div className={`mt-1 text-xl font-black font-mono ${stat.text}`}>
                  {stat.value}
                </div>
              </button>
            );
          })}
        </div>

        {/* Advertisement Playback Mode Setting (LOOP / NO LOOP) */}
        <div className="p-4 rounded-2xl lg-subpanel border border-violet-400/30 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs sm:text-sm font-black flex items-center gap-1.5 text-slate-900 dark:text-white">
                <Repeat className="w-4 h-4 text-violet-500 dark:text-cyan-300" />
                <span>Advertisement Playback Mode</span>
              </h4>
              <p className="text-[11px] text-slate-600 dark:text-slate-300/80 mt-0.5">
                Controls whether the Login Advertisement Carousel repeats
                indefinitely or stops displaying after playing all active ads
                once. Video ads always play completely before advancing.
              </p>
            </div>
            <span
              data-testid="ad-playback-mode-saved"
              className={`px-2.5 py-1 rounded-full text-[10px] font-black border uppercase tracking-wide ${
                savedPlaybackMode === "LOOP"
                  ? "bg-violet-500/18 border-violet-400/50 text-violet-800 dark:text-violet-200"
                  : "bg-cyan-500/18 border-cyan-400/50 text-blue-800 dark:text-cyan-200"
              }`}
            >
              Active Mode: {savedPlaybackMode === "LOOP" ? "LOOP" : "NO LOOP"}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              data-testid="ad-mode-no-loop"
              disabled={savingPlaybackMode || !migration0008Applied}
              onClick={() => setPlaybackModeDraft("NO_LOOP")}
              className={`p-3 rounded-2xl text-left transition cursor-pointer border disabled:opacity-50 ${
                playbackModeDraft === "NO_LOOP"
                  ? "bg-cyan-500/16 border-cyan-400/70 ring-2 ring-cyan-400/60 shadow"
                  : "lg-btn-glass border-white/25"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-slate-900 dark:text-white">
                  NO LOOP (Default)
                </span>
                {playbackModeDraft === "NO_LOOP" && (
                  <CheckCircle2 className="w-4 h-4 text-cyan-500 shrink-0" />
                )}
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300/85 mt-1">
                Play all active advertisements once in order, then automatically
                close after the final ad finishes.
              </p>
            </button>

            <button
              type="button"
              data-testid="ad-mode-loop"
              disabled={savingPlaybackMode || !migration0008Applied}
              onClick={() => setPlaybackModeDraft("LOOP")}
              className={`p-3 rounded-2xl text-left transition cursor-pointer border disabled:opacity-50 ${
                playbackModeDraft === "LOOP"
                  ? "bg-violet-500/16 border-violet-400/70 ring-2 ring-violet-400/60 shadow"
                  : "lg-btn-glass border-white/25"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-slate-900 dark:text-white">
                  LOOP
                </span>
                {playbackModeDraft === "LOOP" && (
                  <CheckCircle2 className="w-4 h-4 text-violet-500 dark:text-violet-300 shrink-0" />
                )}
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300/85 mt-1">
                Slide smoothly back to the first advertisement after the last
                one and repeat continuously until manually closed.
              </p>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Applies to desktop &amp; mobile without changing slide durations
              or campaign expiry dates.
            </span>
            <button
              type="button"
              data-testid="ad-mode-save"
              disabled={
                savingPlaybackMode ||
                !migration0008Applied ||
                playbackModeDraft === savedPlaybackMode
              }
              onClick={() => void handleSavePlaybackMode()}
              className="px-4 py-2 rounded-xl lg-btn lg-btn-electric text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {savingPlaybackMode ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Save Playback Mode</span>
                </>
              )}
            </button>
          </div>
        </div>
      </LiquidGlassCard>

      {/* ================================================================= */}
      {/* CREATE / EDIT ADVERTISEMENT FORM                                  */}
      {/* ================================================================= */}
      {showForm && (
        <LiquidGlassCard className="lg-page-enter rounded-[2rem] p-5 sm:p-6 space-y-5 border border-cyan-400/35">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm sm:text-base font-black flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-cyan-400 lg-icon-glow" />
                <span>
                  {form.id !== null
                    ? `Edit Advertisement #${form.id}`
                    : "Create New Login Advertisement"}
                </span>
              </h4>
              <p className="text-[11px] text-slate-600 dark:text-slate-300/80">
                Upload an image or video, configure title, slide duration, and
                Asia/Kolkata campaign schedule independently.
              </p>
            </div>
            <button
              type="button"
              onClick={closeForm}
              className="px-3 py-1.5 rounded-xl lg-btn-glass text-xs font-bold cursor-pointer"
            >
              Cancel
            </button>
          </div>

          {formError && (
            <div className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-400/40 text-xs font-bold text-rose-700 dark:text-rose-200">
              {formError}
            </div>
          )}

          <form onSubmit={handleSubmitForm} className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Left Column: Image / Video Upload + Live Preview */}
              <div className="lg:col-span-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-extrabold block">
                    Advertisement Media (Image / Video){" "}
                    {form.id === null ? "*" : "(Optional replacement)"}
                  </label>
                  {activePreviewMediaUrl && (
                    <span
                      data-testid="ad-detected-media-type"
                      className={`px-2 py-0.5 rounded-full text-[10px] font-black border inline-flex items-center gap-1 ${
                        activePreviewMediaType === "VIDEO"
                          ? "bg-violet-500/18 border-violet-400/50 text-violet-700 dark:text-violet-200"
                          : "bg-cyan-500/18 border-cyan-400/50 text-blue-700 dark:text-cyan-200"
                      }`}
                    >
                      {activePreviewMediaType === "VIDEO" ? (
                        <Film className="w-3 h-3" />
                      ) : (
                        <ImageIcon className="w-3 h-3" />
                      )}
                      <span>
                        Auto-Detected:{" "}
                        {activePreviewMediaType === "VIDEO" ? "VIDEO" : "IMAGE"}
                      </span>
                    </span>
                  )}
                </div>

                <div className="rounded-2xl lg-subpanel p-3 space-y-3">
                  {/* Live Display & Crop Preview matching the Login Advertisement Box */}
                  <div className="flex items-center justify-between gap-2 px-0.5">
                    <span className="text-[10px] font-black uppercase tracking-wide text-slate-600 dark:text-slate-300">
                      {activePreviewMediaType === "VIDEO"
                        ? "Live Video Frame Preview"
                        : "Live Login Frame Preview (100% Full-Bleed · Centered)"}
                    </span>
                    {activePreviewMediaUrl && (
                      <button
                        type="button"
                        onClick={openDraftPreview}
                        data-testid="ad-live-check-crop-btn"
                        className="text-[10px] font-extrabold text-blue-600 dark:text-cyan-300 hover:underline cursor-pointer"
                      >
                        Full Preview
                      </button>
                    )}
                  </div>

                  <div className="relative glass-card lg-holographic-rim rounded-[1.5rem] overflow-hidden border border-cyan-400/35 shadow-[0_12px_32px_-14px_rgba(11,22,48,0.28)]">
                    <AdvertisementMediaFrame
                      mediaUrl={activePreviewMediaUrl}
                      mediaType={activePreviewMediaType}
                      mimeType={activePreviewMimeType}
                      alt={form.title.trim() || "Advertisement preview"}
                      variant="stage"
                      showVideoControls={activePreviewMediaType === "VIDEO"}
                      videoLoop={activePreviewMediaType === "VIDEO"}
                      emptyTitle="No image or video selected yet"
                      emptySubtitle="Auto-detects Images (JPG, JPEG, PNG, WebP) and Videos (MP4, WebM) — banner images fill 100% frame centered"
                      className="border-0 rounded-none"
                    />
                    {(form.title.trim() || form.description.trim()) && (
                      <div className="px-3.5 py-2 min-h-[2.75rem] bg-white/65 dark:bg-[#071127]/75 backdrop-blur-md border-t border-white/25 flex flex-col justify-center">
                        {form.title.trim() && (
                          <div className="text-xs font-black tracking-tight text-slate-900 dark:text-white leading-snug line-clamp-1">
                            {form.title.trim()}
                          </div>
                        )}
                        {form.description.trim() && (
                          <div className="text-[10px] text-slate-600 dark:text-slate-300/85 leading-snug mt-0.5 line-clamp-1">
                            {form.description.trim()}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {selectedMediaMeta && (
                    <div className="text-[10px] font-mono font-bold text-center text-blue-700 dark:text-cyan-300">
                      {selectedMediaMeta.mediaType === "VIDEO"
                        ? "VIDEO"
                        : "IMAGE"}
                      {" · "}
                      {selectedMediaMeta.width && selectedMediaMeta.height
                        ? `${selectedMediaMeta.width}×${selectedMediaMeta.height} · `
                        : ""}
                      {formatBytes(selectedMediaMeta.sizeBytes)}
                      {selectedMediaMeta.mediaType === "IMAGE"
                        ? " · Fills 100% frame (centered cover — inspect crop above before saving)"
                        : " · Aspect ratio preserved"}
                    </div>
                  )}

                  <label className="w-full py-2.5 px-3.5 rounded-xl lg-btn lg-btn-electric text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer">
                    <Upload className="w-4 h-4" />
                    <span className="truncate">
                      {selectedFile
                        ? `Selected: ${selectedFile.name}`
                        : form.id !== null
                          ? "Replace Image or Video"
                          : "Upload Image or Video"}
                    </span>
                    <input
                      ref={fileInputRef}
                      data-testid="ad-media-file-input"
                      type="file"
                      accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,.jpg,.jpeg,.png,.webp,.mp4,.webm"
                      onChange={(e) => void handleMediaPick(e)}
                      disabled={busy}
                      className="hidden"
                    />
                  </label>

                  <p className="text-[10px] text-slate-500 dark:text-slate-400 text-center">
                    Images: JPG, JPEG, PNG, WebP (max 5 MB) · Videos: MP4, WebM
                    (max {maxVideoMb} MB) · Stored in private Supabase Storage
                  </p>

                  {fileError && (
                    <p
                      data-testid="ad-media-file-error"
                      className="text-[11px] font-bold text-rose-600 dark:text-rose-300 text-center"
                    >
                      {fileError}
                    </p>
                  )}
                </div>
              </div>

              {/* Right Column: Details + Two Independent Duration Sections */}
              <div className="lg:col-span-7 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="ad-title-input"
                      className="text-xs font-extrabold mb-1 block"
                    >
                      Advertisement Title *
                    </label>
                    <input
                      id="ad-title-input"
                      type="text"
                      required
                      maxLength={120}
                      value={form.title}
                      onChange={(e) =>
                        setForm({ ...form, title: e.target.value })
                      }
                      placeholder="e.g. Plant Safety Week Announcement"
                      className="w-full rounded-2xl px-3.5 py-2.5 text-sm lg-input text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="ad-order-input"
                      className="text-xs font-extrabold mb-1 block"
                    >
                      Display Order
                    </label>
                    <input
                      id="ad-order-input"
                      type="number"
                      min={1}
                      max={9999}
                      value={form.displayOrder}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          displayOrder: Math.max(
                            1,
                            Number(e.target.value) || 1
                          ),
                        })
                      }
                      className="w-full rounded-2xl px-3.5 py-2.5 text-sm font-mono lg-input text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="ad-desc-input"
                    className="text-xs font-extrabold mb-1 block"
                  >
                    Advertisement Description
                  </label>
                  <textarea
                    id="ad-desc-input"
                    rows={2}
                    maxLength={400}
                    value={form.description}
                    onChange={(e) =>
                      setForm({ ...form, description: e.target.value })
                    }
                    placeholder="Brief announcement or campaign details shown beneath the image..."
                    className="w-full rounded-2xl px-3.5 py-2.5 text-sm lg-input text-slate-900 dark:text-white resize-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="ad-url-input"
                    className="text-xs font-extrabold mb-1 flex items-center gap-1.5"
                  >
                    <Link2 className="w-3.5 h-3.5 text-cyan-500" />
                    <span>Destination URL (Optional)</span>
                  </label>
                  <input
                    id="ad-url-input"
                    type="url"
                    maxLength={500}
                    value={form.destinationUrl}
                    onChange={(e) =>
                      setForm({ ...form, destinationUrl: e.target.value })
                    }
                    placeholder="https://example.com/announcement"
                    className="w-full rounded-2xl px-3.5 py-2.5 text-sm lg-input text-slate-900 dark:text-white"
                  />
                </div>

                {/* SETTING A: POPUP DISPLAY DURATION (SECONDS) */}
                <div className="p-4 rounded-2xl lg-subpanel border border-violet-400/30 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="ad-display-duration"
                      className="text-xs font-black flex items-center gap-1.5 text-violet-700 dark:text-violet-300"
                    >
                      <Clock className="w-4 h-4" />
                      <span>A. Popup Display Duration (Seconds per Slide)</span>
                    </label>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-700 dark:text-violet-200">
                      Independent of campaign days
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {AD_DISPLAY_DURATION_PRESETS.map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() =>
                          setForm({ ...form, displayDurationSeconds: sec })
                        }
                        className={`px-3 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer transition ${
                          form.displayDurationSeconds === sec
                            ? "lg-btn lg-btn-violet text-white"
                            : "lg-btn-glass"
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                    <div className="flex items-center gap-1.5 ml-auto">
                      <input
                        id="ad-display-duration"
                        type="number"
                        min={AD_MIN_DISPLAY_DURATION_SECONDS}
                        max={AD_MAX_DISPLAY_DURATION_SECONDS}
                        value={form.displayDurationSeconds}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            displayDurationSeconds: Math.max(
                              AD_MIN_DISPLAY_DURATION_SECONDS,
                              Math.min(
                                AD_MAX_DISPLAY_DURATION_SECONDS,
                                Math.trunc(Number(e.target.value) || 2)
                              )
                            ),
                          })
                        }
                        className="w-20 rounded-xl px-2.5 py-1.5 text-xs font-mono font-bold lg-input text-slate-900 dark:text-white"
                      />
                      <span className="text-[11px] font-bold text-slate-500 dark:text-slate-300">
                        sec (1–60)
                      </span>
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    Used for Image slides (and fallback if a video cannot play).
                    Playable Video ads always finish completely before advancing.
                  </p>
                </div>

                {/* SETTING B: CAMPAIGN DURATION (DAYS · ASIA/KOLKATA) */}
                <div className="p-4 rounded-2xl lg-subpanel border border-cyan-400/30 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-black flex items-center gap-1.5 text-blue-700 dark:text-cyan-300">
                      <Calendar className="w-4 h-4" />
                      <span>B. Campaign Duration (Asia/Kolkata Schedule)</span>
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-black border ${getStatusBadgeClasses(
                        liveFormSchedule.status
                      )}`}
                    >
                      Preview Status: {liveFormSchedule.status}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="ad-start-date"
                        className="text-[11px] font-bold mb-1 block text-slate-600 dark:text-slate-300"
                      >
                        Campaign Start Date (IST) *
                      </label>
                      <input
                        id="ad-start-date"
                        type="date"
                        required
                        value={form.campaignStartDate}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            campaignStartDate: e.target.value,
                          })
                        }
                        className="w-full rounded-xl px-3 py-2 text-xs font-mono font-bold lg-input text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="ad-campaign-days"
                        className="text-[11px] font-bold mb-1 block text-slate-600 dark:text-slate-300"
                      >
                        Campaign Duration (Days) *
                      </label>
                      <input
                        id="ad-campaign-days"
                        type="number"
                        required
                        min={AD_MIN_CAMPAIGN_DURATION_DAYS}
                        max={AD_MAX_CAMPAIGN_DURATION_DAYS}
                        value={form.campaignDurationDays}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            campaignDurationDays: Math.max(
                              AD_MIN_CAMPAIGN_DURATION_DAYS,
                              Math.min(
                                AD_MAX_CAMPAIGN_DURATION_DAYS,
                                Math.trunc(Number(e.target.value) || 1)
                              )
                            ),
                          })
                        }
                        className="w-full rounded-xl px-3 py-2 text-xs font-mono font-bold lg-input text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  {/* Auto-calculated Expiry Date & Remaining Days */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-[11px]">
                    <div className="p-2.5 rounded-xl bg-white/45 dark:bg-slate-950/35 border border-white/25">
                      <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                        Active Dates (IST)
                      </div>
                      <div className="font-extrabold mt-0.5">
                        {formatIstDateHuman(liveFormSchedule.campaignStartDate)}{" "}
                        – {formatIstDateHuman(liveFormSchedule.lastActiveDate)}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white/45 dark:bg-slate-950/35 border border-white/25">
                      <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                        Auto Expiry (12:00 AM IST)
                      </div>
                      <div className="font-extrabold text-rose-700 dark:text-rose-300 mt-0.5">
                        {formatIstDateHuman(liveFormSchedule.expiryDate)}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white/45 dark:bg-slate-950/35 border border-white/25">
                      <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                        Remaining Days
                      </div>
                      <div className="font-mono font-black text-blue-700 dark:text-cyan-300 mt-0.5">
                        {liveFormSchedule.remainingDays} day
                        {liveFormSchedule.remainingDays === 1 ? "" : "s"}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Activation Checkbox + Preview / Save Actions */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs font-extrabold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.isActive}
                      onChange={(e) =>
                        setForm({ ...form, isActive: e.target.checked })
                      }
                      className="w-4 h-4 accent-cyan-500 rounded"
                    />
                    <span>
                      Active (eligible to display on Login Screen during
                      campaign dates)
                    </span>
                  </label>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={openDraftPreview}
                      disabled={!activePreviewMediaUrl}
                      className="px-3.5 py-2.5 rounded-2xl lg-btn-glass text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                    >
                      <Eye className="w-4 h-4 text-cyan-500" />
                      <span>Preview Ad</span>
                    </button>
                    <button
                      type="submit"
                      disabled={busy || !systemReady}
                      className="px-5 py-2.5 rounded-2xl lg-btn lg-btn-teal text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                    >
                      {busy ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>{uploadStageLabel || "Saving..."}</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-4 h-4" />
                          <span>
                            {form.id !== null
                              ? "Update Advertisement"
                              : "Save Advertisement"}
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </form>
        </LiquidGlassCard>
      )}

      {/* ================================================================= */}
      {/* ALL ADVERTISEMENTS LIST                                           */}
      {/* ================================================================= */}
      <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-black">
            Advertisements ({filteredAds.length}
            {statusFilter !== "ALL" ? ` · ${statusFilter}` : ""})
          </h4>
          {statusFilter !== "ALL" && (
            <button
              type="button"
              onClick={() => setStatusFilter("ALL")}
              className="text-xs font-bold text-blue-600 dark:text-cyan-300 hover:underline cursor-pointer"
            >
              Show All ({ads.length})
            </button>
          )}
        </div>

        {loading ? (
          <div className="py-10 text-center space-y-2">
            <Loader2 className="w-6 h-6 animate-spin text-cyan-500 mx-auto" />
            <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
              Loading advertisements...
            </p>
          </div>
        ) : filteredAds.length === 0 ? (
          <div className="p-8 rounded-2xl lg-subpanel text-center space-y-2">
            <Megaphone className="w-8 h-8 text-cyan-500/60 mx-auto" />
            <p className="text-sm font-extrabold">
              {ads.length === 0
                ? "No advertisements created yet"
                : `No ${statusFilter.toLowerCase()} advertisements`}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {ads.length === 0
                ? 'Click "Add New Advertisement" to upload 1 to 5+ banners. Active advertisements automatically slide horizontally on the Login Screen.'
                : "Try selecting another status filter above."}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredAds.map((ad) => {
              const globalIdx = ads.findIndex((item) => item.id === ad.id);
              const isFirst = globalIdx <= 0;
              const isLast = globalIdx === -1 || globalIdx >= ads.length - 1;

              return (
                <div
                  key={ad.id}
                  className="p-3.5 sm:p-4 rounded-2xl lg-subpanel flex flex-col md:flex-row gap-4 items-stretch md:items-center"
                >
                  {/* Aspect-Ratio-Preserving Image or Video Thumbnail */}
                  <AdvertisementMediaFrame
                    mediaUrl={ad.mediaUrl || ad.imageUrl}
                    mediaType={ad.mediaType}
                    mimeType={ad.mimeType}
                    alt={ad.title}
                    variant="thumb"
                    badge={
                      <span className="absolute top-1.5 left-1.5 z-[2] px-2 py-0.5 rounded-full text-[10px] font-black bg-slate-950/75 text-cyan-300 border border-white/20 font-mono">
                        #{ad.displayOrder}
                      </span>
                    }
                  />

                  {/* Metadata & Independent Duration Badges */}
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-black border uppercase tracking-wide ${getStatusBadgeClasses(
                          ad.status
                        )}`}
                      >
                        {ad.status}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black border uppercase tracking-wide inline-flex items-center gap-1 ${
                          ad.mediaType === "VIDEO"
                            ? "bg-violet-500/18 border-violet-400/45 text-violet-700 dark:text-violet-200"
                            : "bg-blue-500/12 border-blue-400/35 text-blue-700 dark:text-cyan-200"
                        }`}
                      >
                        {ad.mediaType === "VIDEO" ? (
                          <Film className="w-2.5 h-2.5" />
                        ) : (
                          <ImageIcon className="w-2.5 h-2.5" />
                        )}
                        <span>{ad.mediaType}</span>
                      </span>
                      <h5 className="text-sm font-black truncate">{ad.title}</h5>
                    </div>

                    {ad.description && (
                      <p className="text-xs text-slate-600 dark:text-slate-300/85 line-clamp-2">
                        {ad.description}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-violet-500/12 border border-violet-400/30 text-violet-700 dark:text-violet-200 font-bold">
                        <Clock className="w-3 h-3" />
                        <span>
                          {ad.mediaType === "VIDEO"
                            ? `Plays full video (fallback ${ad.displayDurationSeconds}s)`
                            : `Slide: ${ad.displayDurationSeconds}s`}
                        </span>
                      </span>

                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-cyan-500/12 border border-cyan-400/30 text-blue-800 dark:text-cyan-200 font-bold">
                        <Calendar className="w-3 h-3" />
                        <span>
                          {formatIstDateHuman(ad.campaignStartDate)} →{" "}
                          {formatIstDateHuman(ad.expiryDate)} (
                          {ad.campaignDurationDays}d ·{" "}
                          {ad.status === "SCHEDULED"
                            ? `starts in ${ad.daysUntilStart}d`
                            : `${ad.remainingDays}d left`}
                          )
                        </span>
                      </span>

                      {ad.destinationUrl && (
                        <span
                          title={ad.destinationUrl}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-blue-500/10 border border-blue-400/25 text-blue-700 dark:text-cyan-300 font-bold"
                        >
                          <Link2 className="w-3 h-3" />
                          <span>URL Configured</span>
                        </span>
                      )}

                      <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                        {ad.imageWidth && ad.imageHeight
                          ? `${ad.imageWidth}×${ad.imageHeight} · `
                          : ""}
                        {formatBytes(ad.fileSizeBytes)}
                      </span>
                    </div>
                  </div>

                  {/* Controls: Reorder, Preview, Activate/Deactivate, Edit, Delete */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busy || isFirst}
                      onClick={() => void handleMoveOrder(ad, "UP")}
                      title="Move Up"
                      aria-label={`Move ${ad.title} up`}
                      className="p-2 rounded-xl lg-btn-glass cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy || isLast}
                      onClick={() => void handleMoveOrder(ad, "DOWN")}
                      title="Move Down"
                      aria-label={`Move ${ad.title} down`}
                      className="p-2 rounded-xl lg-btn-glass cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busy || !(ad.mediaUrl || ad.imageUrl)}
                      onClick={() => openSavedPreview(ad)}
                      title="Preview Advertisement"
                      className="px-2.5 py-2 rounded-xl lg-btn-glass text-[11px] font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-40"
                    >
                      <Eye className="w-3.5 h-3.5 text-cyan-500" />
                      <span>Preview</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleToggleActive(ad)}
                      className={`px-2.5 py-2 rounded-xl text-[11px] font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-45 ${
                        ad.isActive
                          ? "bg-amber-500/20 border border-amber-400/50 text-amber-800 dark:text-amber-200"
                          : "lg-btn lg-btn-teal text-white"
                      }`}
                    >
                      {ad.isActive ? (
                        <>
                          <PauseCircle className="w-3.5 h-3.5" />
                          <span>Deactivate</span>
                        </>
                      ) : (
                        <>
                          <PlayCircle className="w-3.5 h-3.5" />
                          <span>Activate</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => openEditForm(ad)}
                      className="px-2.5 py-2 rounded-xl lg-btn-glass text-[11px] font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-45"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-blue-500" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setDeleteTarget(ad)}
                      className="px-2.5 py-2 rounded-xl bg-rose-500/18 border border-rose-400/45 text-rose-700 dark:text-rose-200 text-[11px] font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-45"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </LiquidGlassCard>

      {/* ================================================================= */}
      {/* LIVE LOGIN POPUP PREVIEW MODAL                                    */}
      {/* ================================================================= */}
      {previewAd &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[140] lg-modal-backdrop flex items-center justify-center p-4"
            onClick={() => setPreviewAd(null)}
          >
            <LiquidGlassCard
              data-testid="ad-preview-modal"
              className="lg-modal-enter w-full max-w-2xl rounded-[2rem] p-5 sm:p-6 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-black border ${getStatusBadgeClasses(
                      previewAd.status
                    )}`}
                  >
                    {previewAd.status}
                  </span>
                  <span className="text-xs font-extrabold text-slate-600 dark:text-slate-300 truncate">
                    {previewAd.mediaType === "VIDEO"
                      ? "Actual Login Display Preview · Plays full video"
                      : `Actual Login Display Preview · ${previewAd.displayDurationSeconds}s slide`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewAd(null)}
                  aria-label="Close preview"
                  className="w-8 h-8 lg-circle-btn flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* 1:1 Match of the Flipkart-Style Login Advertisement Media Box */}
              <div className="relative glass-card lg-holographic-rim rounded-[1.5rem] sm:rounded-[1.75rem] overflow-hidden border border-cyan-400/35 shadow-[0_18px_46px_-16px_rgba(11,22,48,0.28)]">
                <AdvertisementMediaFrame
                  mediaUrl={previewAd.mediaUrl}
                  mediaType={previewAd.mediaType}
                  mimeType={previewAd.mimeType}
                  alt={previewAd.title}
                  variant="banner"
                  showVideoControls={previewAd.mediaType === "VIDEO"}
                  videoLoop={previewAd.mediaType === "VIDEO"}
                  onMediaClick={
                    previewAd.mediaType === "IMAGE" && previewAd.destinationUrl
                      ? () =>
                          window.open(
                            previewAd.destinationUrl!,
                            "_blank",
                            "noopener,noreferrer"
                          )
                      : undefined
                  }
                  className="border-0 rounded-none"
                />

                {(previewAd.title || previewAd.description) && (
                  <div className="px-4 py-2.5 min-h-[3rem] bg-white/65 dark:bg-[#071127]/75 backdrop-blur-md border-t border-white/25 flex flex-col justify-center">
                    {previewAd.title && (
                      <h4 className="text-xs sm:text-sm font-black tracking-tight text-slate-900 dark:text-white leading-snug line-clamp-1">
                        {previewAd.title}
                      </h4>
                    )}
                    {previewAd.description && (
                      <p className="text-[11px] text-slate-600 dark:text-slate-300/85 leading-snug mt-0.5 line-clamp-1">
                        {previewAd.description}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/15 text-[11px]">
                <span className="text-slate-500 dark:text-slate-400 font-semibold">
                  Active: {formatIstDateHuman(previewAd.campaignStartDate)} –{" "}
                  {formatIstDateHuman(previewAd.lastActiveDate)} (Expires{" "}
                  {formatIstDateHuman(previewAd.expiryDate)} 12:00 AM IST)
                </span>
                {previewAd.mediaType === "IMAGE" && (
                  <span className="text-[10px] font-bold text-blue-700 dark:text-cyan-300">
                    Full-bleed centered cover · Check cropping before saving
                  </span>
                )}
              </div>
            </LiquidGlassCard>
          </div>,
          document.body
        )}

      {/* ================================================================= */}
      {/* DELETE CONFIRMATION MODAL                                         */}
      {/* ================================================================= */}
      {deleteTarget &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[140] lg-modal-backdrop flex items-center justify-center p-4"
            onClick={() => !busy && setDeleteTarget(null)}
          >
            <LiquidGlassCard
              className="lg-modal-enter w-full max-w-sm rounded-[2rem] p-6 space-y-4 text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-12 h-12 rounded-2xl bg-rose-500/20 border border-rose-400/45 text-rose-500 flex items-center justify-center mx-auto">
                <Trash2 className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h4 className="text-base font-black">Delete Advertisement?</h4>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Permanently remove{" "}
                  <strong className="text-slate-900 dark:text-white">
                    &ldquo;{deleteTarget.title}&rdquo;
                  </strong>{" "}
                  and its stored media file? This cannot be undone.
                </p>
              </div>
              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setDeleteTarget(null)}
                  className="flex-1 py-2.5 rounded-2xl lg-btn-glass text-xs font-extrabold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConfirmDelete()}
                  className="flex-1 py-2.5 rounded-2xl lg-btn bg-rose-600 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                >
                  {busy ? "Deleting..." : "Confirm Delete"}
                </button>
              </div>
            </LiquidGlassCard>
          </div>,
          document.body
        )}
    </div>
  );
}
