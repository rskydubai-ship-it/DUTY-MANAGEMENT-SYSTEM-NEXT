"use client";

import React, { useState } from "react";
import {
  ShieldCheck,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  X,
  Lock,
} from "lucide-react";

export interface SafetyPassData {
  passNumber: string;
  issueDate: string;
  expiryDate: string;
  hazardClearanceLevel: string;
  passImageData: string;
  issuedByAdmin: string;
}

interface SafetyPassModalProps {
  isOpen: boolean;
  onClose: () => void;
  employeeName: string;
  spNumber: string;
  safetyPass: SafetyPassData | null;
}

export default function SafetyPassModal({
  isOpen,
  onClose,
  employeeName,
  spNumber,
  safetyPass,
}: SafetyPassModalProps) {
  const [zoom, setZoom] = useState(1);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[120] bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-3 sm:p-6">
      <div className="w-full max-w-3xl glass-card rounded-3xl overflow-hidden flex flex-col max-h-[92dvh]">
        <div className="px-4 sm:px-6 py-4 bg-gradient-to-r from-slate-900 via-indigo-950 to-sky-900 text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-400/50 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-emerald-300" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold truncate">
                Safety Pass — {employeeName}
              </h3>
              <p className="text-xs text-sky-200 font-mono truncate">
                SP: {spNumber}
                {safetyPass ? ` · #${safetyPass.passNumber}` : ""}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {safetyPass && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setZoom((z) => Math.max(0.75, +(z - 0.25).toFixed(2)))
                  }
                  className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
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
                    setZoom((z) => Math.min(2.5, +(z + 0.25).toFixed(2)))
                  }
                  className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                  aria-label="Zoom in"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                  aria-label="Reset zoom"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl bg-rose-500/20 hover:bg-rose-500/40 text-rose-200 flex items-center justify-center cursor-pointer"
              aria-label="Close safety pass"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {!safetyPass ? (
          <div className="p-8 sm:p-12 text-center">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-slate-200/70 dark:bg-slate-800 flex items-center justify-center">
              <Lock className="w-7 h-7 text-slate-400" />
            </div>
            <h4 className="mt-4 text-base font-bold">
              Safety Pass Not Uploaded
            </h4>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              No safety pass image is currently linked to SP{" "}
              <span className="font-mono font-semibold">{spNumber}</span>.
              Contact your Administrator.
            </p>
          </div>
        ) : (
          <>
            <div className="flex-1 overflow-auto p-4 sm:p-8 flex items-center justify-center bg-slate-100/80 dark:bg-slate-950/70">
              <div
                className="transition-transform duration-200 origin-center"
                style={{ transform: `scale(${zoom})` }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={safetyPass.passImageData}
                  alt={`Safety Pass for ${employeeName}`}
                  className="max-w-full h-auto rounded-2xl shadow-2xl border border-slate-300 dark:border-slate-700"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
              <span className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>
                  Clearance:{" "}
                  <strong>
                    {safetyPass.hazardClearanceLevel || "Standard"}
                  </strong>
                </span>
              </span>
              <span className="font-mono text-[11px]">
                Valid: {safetyPass.issueDate || "—"} →{" "}
                {safetyPass.expiryDate || "—"} (By {safetyPass.issuedByAdmin})
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
