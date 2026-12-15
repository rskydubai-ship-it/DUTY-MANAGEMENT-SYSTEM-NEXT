"use client";

import React, { useEffect } from "react";
import { createPortal } from "react-dom";
import {
  X,
  UserCheck,
  RefreshCw,
  Loader2,
  Hash,
  User,
  Phone,
  Calendar,
  CalendarCheck2,
  Award,
  AlertCircle,
} from "lucide-react";

export interface EmployeeProfileDetailsData {
  spNumber: string;
  fullName: string;
  phoneNumber: string | null;
  department?: string | null;
  designation?: string | null;
  skillMatrix?: string | null;
  profilePhotoUrl: string | null;
  dob: string | null;
  doj: string | null;
  jntvtiResult: "PASS" | "FAIL" | "NOT DONE" | null;
  hasImportedDetails?: boolean;
  detailsUpdatedAt?: string | null;
}

interface EmployeeProfileDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  profile: EmployeeProfileDetailsData | null;
  loading?: boolean;
  error?: string | null;
  onRefresh?: () => Promise<void> | void;
}

function getInitials(name: string): string {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "EM";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function renderJntvtiBadge(result: EmployeeProfileDetailsData["jntvtiResult"]) {
  if (!result) {
    return (
      <span className="text-slate-500 dark:text-slate-400 font-semibold italic">
        Not Available
      </span>
    );
  }
  if (result === "PASS") {
    return (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-emerald-500/20 border border-emerald-400/50 text-emerald-700 dark:text-emerald-300">
        PASS
      </span>
    );
  }
  if (result === "FAIL") {
    return (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-rose-500/20 border border-rose-400/50 text-rose-700 dark:text-rose-300">
        FAIL
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-amber-500/20 border border-amber-400/50 text-amber-800 dark:text-amber-200">
      NOT DONE
    </span>
  );
}

export default function EmployeeProfileDetailsModal({
  isOpen,
  onClose,
  profile,
  loading = false,
  error = null,
  onRefresh,
}: EmployeeProfileDetailsModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === "undefined") return null;

  const displayName = profile?.fullName || "Not Available";
  const displaySp = profile?.spNumber || "Not Available";
  const displayPhone = profile?.phoneNumber?.trim() || "Not Available";
  const displayDob = profile?.dob?.trim() || "Not Available";
  const displayDoj = profile?.doj?.trim() || "Not Available";

  return createPortal(
    <div
      data-testid="profile-details-modal"
      onClick={onClose}
      className="fixed inset-0 z-[120] lg-modal-backdrop flex items-center justify-center p-3 sm:p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="lg-modal-enter w-full max-w-xl glass-card bg-white/95 dark:bg-[#0b132b]/95 backdrop-blur-2xl lg-holographic-rim rounded-[2rem] overflow-hidden flex flex-col max-h-[92dvh]"
      >
        {/* Top Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-gradient-to-r from-[#060d1f] via-[#15285c] to-[#0d3b5c] text-white flex items-center justify-between gap-2 border-b border-white/15">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-cyan-500/20 border border-cyan-300/45 flex items-center justify-center shrink-0">
              <UserCheck className="w-4 h-4 sm:w-5 sm:h-5 text-cyan-300 lg-icon-glow" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[13px] sm:text-base font-black tracking-tight sm:tracking-wide whitespace-nowrap">
                EMPLOYEE PROFILE DETAILS
              </h3>
              <p className="text-[11px] text-cyan-200 font-mono truncate">
                {displaySp}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onRefresh && (
              <button
                type="button"
                onClick={() => void onRefresh()}
                disabled={loading}
                className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 flex items-center justify-center cursor-pointer transition disabled:opacity-50"
                aria-label="Refresh profile details"
                title="Refresh"
              >
                <RefreshCw
                  className={`w-4 h-4 ${loading ? "animate-spin" : ""}`}
                />
              </button>
            )}
            <button
              type="button"
              data-testid="profile-details-close-btn"
              onClick={onClose}
              className="w-9 h-9 rounded-full bg-rose-500/25 hover:bg-rose-500/45 border border-rose-300/30 text-rose-100 flex items-center justify-center cursor-pointer transition"
              aria-label="Close profile details"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5">
          {error && (
            <div className="p-3 rounded-2xl bg-rose-500/15 border border-rose-400/40 text-rose-700 dark:text-rose-200 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* 1. Employee Photograph (from existing registered DP system) */}
          <div className="flex flex-col items-center text-center gap-3">
            {profile?.profilePhotoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={profile.profilePhotoUrl}
                alt={displayName}
                data-testid="profile-details-photo"
                className="w-28 h-28 sm:w-32 sm:h-32 rounded-[1.75rem] object-cover border-2 border-cyan-400/75 shadow-xl shadow-cyan-500/20"
              />
            ) : (
              <div
                data-testid="profile-details-photo-fallback"
                className="w-28 h-28 sm:w-32 sm:h-32 rounded-[1.75rem] bg-gradient-to-br from-blue-600 via-cyan-500 to-teal-400 text-white font-black text-3xl flex items-center justify-center border-2 border-cyan-300/75 shadow-xl select-none"
              >
                {getInitials(displayName)}
              </div>
            )}
            <div className="space-y-1">
              <h4 className="text-lg sm:text-xl font-black tracking-tight text-slate-900 dark:text-white">
                {displayName}
              </h4>
              {profile?.skillMatrix && (
                <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-violet-500/15 border border-violet-400/35 text-violet-700 dark:text-violet-300 text-[11px] font-extrabold">
                  <Award className="w-3 h-3" />
                  <span>{profile.skillMatrix}</span>
                </div>
              )}
            </div>
          </div>

          {/* 2–7. Ordered Employee Profile Details Table */}
          <div className="rounded-2xl lg-subpanel overflow-hidden border border-slate-200/70 dark:border-white/10">
            <div className="divide-y divide-slate-200/70 dark:divide-white/10">
              {/* 2. SP Number */}
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-slate-500 dark:text-slate-400 shrink-0">
                  <Hash className="w-3.5 h-3.5 text-cyan-500" />
                  SP Number
                </span>
                <span
                  data-testid="profile-details-sp"
                  className="text-sm font-mono font-extrabold text-cyan-700 dark:text-cyan-300 text-right break-all"
                >
                  {displaySp}
                </span>
              </div>

              {/* 3. Employee Name */}
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-slate-500 dark:text-slate-400 shrink-0">
                  <User className="w-3.5 h-3.5 text-blue-500" />
                  Name
                </span>
                <span
                  data-testid="profile-details-name"
                  className="text-sm font-bold text-slate-900 dark:text-white text-right"
                >
                  {displayName}
                </span>
              </div>

              {/* 4. Phone Number */}
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-slate-500 dark:text-slate-400 shrink-0">
                  <Phone className="w-3.5 h-3.5 text-teal-500" />
                  Phone Number
                </span>
                <span
                  data-testid="profile-details-phone"
                  className={`text-sm text-right ${
                    displayPhone === "Not Available"
                      ? "text-slate-500 dark:text-slate-400 font-semibold italic"
                      : "font-mono font-bold text-slate-900 dark:text-white"
                  }`}
                >
                  {displayPhone}
                </span>
              </div>

              {/* 5. Date of Birth (DOB) */}
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-slate-500 dark:text-slate-400 shrink-0">
                  <Calendar className="w-3.5 h-3.5 text-violet-500" />
                  DOB
                </span>
                <span
                  data-testid="profile-details-dob"
                  className={`text-sm text-right ${
                    loading
                      ? "inline-flex items-center gap-1.5 text-slate-400"
                      : displayDob === "Not Available"
                        ? "text-slate-500 dark:text-slate-400 font-semibold italic"
                        : "font-mono font-bold text-slate-900 dark:text-white"
                  }`}
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Loading...</span>
                    </>
                  ) : (
                    displayDob
                  )}
                </span>
              </div>

              {/* 6. Date of Joining (DOJ) */}
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-slate-500 dark:text-slate-400 shrink-0">
                  <CalendarCheck2 className="w-3.5 h-3.5 text-emerald-500" />
                  DOJ
                </span>
                <span
                  data-testid="profile-details-doj"
                  className={`text-sm text-right ${
                    loading
                      ? "inline-flex items-center gap-1.5 text-slate-400"
                      : displayDoj === "Not Available"
                        ? "text-slate-500 dark:text-slate-400 font-semibold italic"
                        : "font-mono font-bold text-slate-900 dark:text-white"
                  }`}
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Loading...</span>
                    </>
                  ) : (
                    displayDoj
                  )}
                </span>
              </div>

              {/* 7. JNTVTI Result */}
              <div className="px-4 py-3 flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wide text-slate-500 dark:text-slate-400 shrink-0">
                  <Award className="w-3.5 h-3.5 text-amber-500" />
                  JNTVTI Result
                </span>
                <span
                  data-testid="profile-details-jntvti"
                  className="text-sm text-right"
                >
                  {loading ? (
                    <span className="inline-flex items-center gap-1.5 text-slate-400">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Loading...</span>
                    </span>
                  ) : (
                    renderJntvtiBadge(profile?.jntvtiResult ?? null)
                  )}
                </span>
              </div>
            </div>
          </div>

          {/* Footer Close Button */}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto px-6 py-2.5 rounded-2xl lg-btn lg-btn-electric text-xs font-extrabold cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
