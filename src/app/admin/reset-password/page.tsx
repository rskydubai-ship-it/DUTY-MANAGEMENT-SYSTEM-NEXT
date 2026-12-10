"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Shield,
  KeyRound,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowLeft,
} from "lucide-react";
import LiquidGlassCard from "@/components/LiquidGlassCard";

function ResetPasswordFormInner() {
  const searchParams = useSearchParams();
  const token = (searchParams.get("token") || "").trim();

  const [checking, setChecking] = useState(true);
  const [tokenValid, setTokenValid] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const id = setTimeout(async () => {
      if (!token) {
        if (active) {
          setTokenValid(false);
          setTokenError("Missing password reset token. Please open the link from your email.");
          setChecking(false);
        }
        return;
      }
      try {
        const res = await fetch(
          `/api/auth/admin-reset/verify?token=${encodeURIComponent(token)}`,
          { cache: "no-store" }
        );
        const json = await res.json();
        if (!active) return;
        if (json.valid) {
          setTokenValid(true);
          setTokenError(null);
        } else {
          setTokenValid(false);
          setTokenError(json.error || "This password reset link is invalid or expired.");
        }
      } catch {
        if (active) {
          setTokenValid(false);
          setTokenError("Unable to verify reset link right now. Please retry.");
        }
      } finally {
        if (active) setChecking(false);
      }
    }, 0);
    return () => {
      active = false;
      clearTimeout(id);
    };
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (newPassword.length < 8) {
      setSubmitError("New password must be at least 8 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setSubmitError("New Password and Confirm New Password do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/admin-reset/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, newPassword, confirmPassword }),
      });
      const json = await res.json();
      if (!res.ok) {
        setSubmitError(json.error || "Password reset failed.");
        return;
      }
      setSuccessMsg(
        json.message ||
          "Administrator password updated successfully. You may now sign in with your new password."
      );
      setNewPassword("");
      setConfirmPassword("");
    } catch {
      setSubmitError("Network error while updating password. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[100dvh] flex flex-col justify-center px-4 py-8">
      <div className="max-w-md w-full mx-auto space-y-4 lg-page-enter">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full lg-btn-glass text-xs font-bold text-slate-700 dark:text-slate-200"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Portal
        </Link>

        <LiquidGlassCard className="rounded-[2rem] p-6 sm:p-7 space-y-5">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#0b1630] via-blue-700 to-violet-600 text-white flex items-center justify-center shadow-lg border border-cyan-300/35 shrink-0">
              <Shield className="w-5 h-5 lg-icon-glow" />
            </div>
            <div>
              <h1 className="text-lg font-black tracking-tight">
                Reset Admin Password
              </h1>
              <p className="text-xs text-slate-600 dark:text-slate-300/80">
                Create a new secure administrator password
              </p>
            </div>
          </div>

          {checking ? (
            <div className="py-8 text-center space-y-2">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600 dark:text-cyan-300 mx-auto" />
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                Verifying secure reset link...
              </p>
            </div>
          ) : successMsg ? (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-emerald-500/15 border border-emerald-400/45 text-emerald-900 dark:text-emerald-200 text-xs font-bold flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
                <span>{successMsg}</span>
              </div>
              <Link
                href="/?screen=ADMIN_LOGIN"
                className="w-full py-3.5 rounded-2xl lg-btn lg-btn-navy font-extrabold text-sm flex items-center justify-center"
              >
                Go to Admin Login
              </Link>
            </div>
          ) : !tokenValid ? (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-rose-500/15 border border-rose-400/45 text-rose-800 dark:text-rose-200 text-xs font-bold flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
                <span>{tokenError}</span>
              </div>
              <Link
                href="/?screen=ADMIN_LOGIN"
                className="w-full py-3 rounded-2xl lg-btn-glass font-extrabold text-xs flex items-center justify-center"
              >
                Return to Admin Login
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              {submitError && (
                <div className="p-3 rounded-2xl bg-rose-500/15 border border-rose-400/45 text-rose-800 dark:text-rose-200 text-xs font-bold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                  <span>{submitError}</span>
                </div>
              )}

              <div>
                <label className="text-xs font-bold mb-1 block">
                  New Password *
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full rounded-2xl pl-10 pr-4 py-3 text-sm lg-input text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold mb-1 block">
                  Confirm New Password *
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className="w-full rounded-2xl pl-10 pr-4 py-3 text-sm lg-input text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3.5 rounded-2xl lg-btn lg-btn-navy font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Saving Password...</span>
                  </>
                ) : (
                  <span>Save New Password</span>
                )}
              </button>
            </form>
          )}
        </LiquidGlassCard>
      </div>
    </div>
  );
}

export default function AdminResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-[100dvh] flex items-center justify-center p-6 text-xs font-bold text-slate-500">
          Loading password reset page...
        </div>
      }
    >
      <ResetPasswordFormInner />
    </Suspense>
  );
}
