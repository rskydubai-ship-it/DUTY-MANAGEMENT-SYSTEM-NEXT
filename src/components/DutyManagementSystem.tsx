"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Fingerprint,
  UserCheck,
  Shield,
  UserPlus,
  Sun,
  Moon,
  LogOut,
  CheckCircle2,
  AlertCircle,
  Camera,
  ShieldCheck,
  Clock,
  ArrowLeft,
  Phone,
  Briefcase,
  Building2,
  ScanFace,
  LogIn,
  Calendar,
} from "lucide-react";
import FloatingNav, { ScreenType } from "./FloatingNav";
import FaceCaptureModal from "./FaceCaptureModal";
import AttendanceCalendar, {
  CalendarAttendanceItem,
} from "./AttendanceCalendar";
import SafetyPassModal, { SafetyPassData } from "./SafetyPassModal";
import AdminConsole, { AdminDashboardPayload } from "./AdminConsole";

interface AuthSession {
  role: "ADMIN" | "EMPLOYEE";
  identifier: string;
  name: string;
  linkedSpNumber?: string | null;
}

interface EmployeeProfile {
  id: number;
  spNumber: string;
  fullName: string;
  department: string;
  designation: string;
  phoneNumber: string | null;
  defaultShift: string;
  profilePhotoUrl: string | null;
  accountStatus?: string;
}

interface DutyPortalData {
  employee: EmployeeProfile | null;
  safetyPass: SafetyPassData | null;
  summary: {
    totalDuty: number;
    aShiftTotal: number;
    bShiftTotal: number;
    cShiftTotal: number;
    gShiftTotal: number;
    totalOffDays: number;
    totalLeaves: number;
    pendingCount: number;
  };
  records: Array<
    CalendarAttendanceItem & {
      id: string;
      displayDate: string;
      dayOfWeek: string;
      scheduledTiming: string;
    }
  >;
  shiftHistory?: Array<{
    id: number;
    dutyDate: string;
    shiftCode: string;
    shiftTiming: string;
    assignedBy: string;
  }>;
}

export default function DutyManagementSystem() {
  const [darkMode, setDarkMode] = useState(false);
  const [screen, setScreen] = useState<ScreenType>("LANDING");
  const [, setHistoryStack] = useState<ScreenType[]>([]);
  const [notice, setNotice] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Session state
  const [session, setSession] = useState<AuthSession | null>(null);
  const [adminData, setAdminData] = useState<AdminDashboardPayload | null>(null);
  const [adminLoading, setAdminLoading] = useState(false);

  // Employee Portal / Personal Dashboard state
  const now = new Date();
  const [calYear, setCalYear] = useState(now.getFullYear());
  const [calMonth, setCalMonth] = useState<string>(String(now.getMonth() + 1));
  const [portalData, setPortalData] = useState<DutyPortalData | null>(null);
  const [portalNotLinked, setPortalNotLinked] = useState(false);
  const [portalLoading, setPortalLoading] = useState(false);
  const [passModalOpen, setPassModalOpen] = useState(false);
  const [editingPhone, setEditingPhone] = useState(false);
  const [phoneDraft, setPhoneDraft] = useState("");

  // Login forms
  const [empLogin, setEmpLogin] = useState({ spNumber: "", password: "" });
  const [adminLogin, setAdminLogin] = useState({
    username: "ADMIN01",
    password: "",
  });
  const [forgotMode, setForgotMode] = useState(false);
  const [forgotForm, setForgotForm] = useState({
    spNumber: "",
    phoneNumber: "",
    newPassword: "",
  });

  // Registration form
  const [regForm, setRegForm] = useState({
    spNumber: "",
    phoneNumber: "",
    password: "",
    confirmPassword: "",
    facePhotoData: "",
    faceDescriptor: "",
    requireAdminApproval: true,
  });
  const [regValidation, setRegValidation] = useState<{
    state: "idle" | "checking" | "valid" | "invalid";
    employeeName?: string;
    designation?: string;
    department?: string;
    error?: string;
  }>({ state: "idle" });
  const [regSuccessMsg, setRegSuccessMsg] = useState<string | null>(null);
  const [faceModalMode, setFaceModalMode] = useState<"REGISTER" | "DUTY_IN" | null>(
    null
  );

  // Duty Punch state
  const [punchTab, setPunchTab] = useState<"IN" | "OUT">("IN");
  const [punchInSp, setPunchInSp] = useState("");
  const [punchOutSp, setPunchOutSp] = useState("");
  const [punchOutConfirm, setPunchOutConfirm] = useState<{
    spNumber: string;
    fullName: string;
    designation: string;
    openShift?: string;
    openInTime?: string;
  } | null>(null);
  const [punchBusy, setPunchBusy] = useState(false);

  const showNotice = useCallback((type: "success" | "error", text: string) => {
    setNotice({ type, text });
    setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 6000);
  }, []);

  const navigateTo = useCallback(
    (next: ScreenType) => {
      setHistoryStack((prev) => [...prev.slice(-12), screen]);
      setScreen(next);
    },
    [screen]
  );

  // Theme sync
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add("dark");
    else root.classList.remove("dark");
  }, [darkMode]);

  // Capacitor Android Hardware Back Button handler
  useEffect(() => {
    let cleanup: (() => void) | undefined;
    import("@capacitor/app")
      .then(({ App }) => {
        const listener = App.addListener("backButton", () => {
          setHistoryStack((prev) => {
            if (prev.length > 0) {
              const last = prev[prev.length - 1];
              setScreen(last);
              return prev.slice(0, -1);
            }
            if (screen !== "LANDING") {
              setScreen("LANDING");
              return prev;
            }
            App.exitApp();
            return prev;
          });
        });
        cleanup = () => {
          listener.then((h) => h.remove()).catch(() => {});
        };
      })
      .catch(() => {});
    return () => cleanup?.();
  }, [screen]);

  const loadAdminDashboard = useCallback(async () => {
    setAdminLoading(true);
    try {
      const res = await fetch("/api/admin");
      if (res.ok) {
        const json = await res.json();
        setAdminData(json);
      }
    } finally {
      setAdminLoading(false);
    }
  }, []);

  const loadPersonalPortal = useCallback(async () => {
    if (!session) return;
    setPortalLoading(true);
    setPortalNotLinked(false);
    try {
      const qs = new URLSearchParams({
        year: String(calYear),
        month: calMonth,
        ...(session.role === "ADMIN" ? { self: "1" } : {}),
      });
      const res = await fetch(`/api/duty?${qs.toString()}`);
      const json = await res.json();
      if (res.status === 404 && json.notLinked) {
        setPortalNotLinked(true);
        setPortalData(null);
      } else if (res.ok) {
        setPortalData(json);
        if (json.employee?.phoneNumber) {
          setPhoneDraft(json.employee.phoneNumber);
        }
      }
    } finally {
      setPortalLoading(false);
    }
  }, [session, calYear, calMonth]);

  // Restore session on mount
  const restoreSession = useCallback(async () => {
    try {
      const res = await fetch("/api/auth");
      const json = await res.json();
      if (json.authenticated && json.session) {
        setSession(json.session);
      } else {
        setSession(null);
      }
    } catch {
      // offline or DB not yet ready
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      void restoreSession();
    }, 0);
    return () => clearTimeout(id);
  }, [restoreSession]);

  useEffect(() => {
    const id = setTimeout(() => {
      if (session?.role === "ADMIN" && screen === "ADMIN_CONSOLE") {
        void loadAdminDashboard();
      }
      if (session && screen === "EMPLOYEE_PORTAL") {
        void loadPersonalPortal();
      }
    }, 0);
    return () => clearTimeout(id);
  }, [session, screen, loadAdminDashboard, loadPersonalPortal]);

  // Real-time SP Number validation for Registration
  useEffect(() => {
    const sp = regForm.spNumber.trim().toUpperCase();
    const timer = setTimeout(async () => {
      if (sp.length < 3) {
        setRegValidation({ state: "idle" });
        return;
      }
      setRegValidation({ state: "checking" });
      try {
        const res = await fetch(
          `/api/employees/validate?spNumber=${encodeURIComponent(sp)}`
        );
        const json = await res.json();
        if (json.valid && !json.isRegistered) {
          setRegValidation({
            state: "valid",
            employeeName: json.employee.fullName,
            designation: json.employee.designation,
            department: json.employee.department,
          });
        } else if (json.valid && json.isRegistered) {
          setRegValidation({
            state: "invalid",
            error: `${json.employee.fullName} (${sp}) is already registered (${json.accountStatus}).`,
          });
        } else {
          setRegValidation({
            state: "invalid",
            error: json.error || "SP Number not found in authorized master list.",
          });
        }
      } catch {
        setRegValidation({ state: "invalid", error: "Validation failed." });
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [regForm.spNumber]);

  const handleLogout = async () => {
    await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "LOGOUT" }),
    });
    setSession(null);
    setAdminData(null);
    setPortalData(null);
    setScreen("LANDING");
    setHistoryStack([]);
    showNotice("success", "Signed out securely.");
  };

  const handleEmployeeLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "EMPLOYEE_LOGIN", ...empLogin }),
    });
    const json = await res.json();
    if (!res.ok) {
      showNotice("error", json.error || "Login failed.");
      return;
    }
    await restoreSession();
    setScreen("EMPLOYEE_PORTAL");
    showNotice("success", `Welcome back, ${json.fullName}!`);
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "ADMIN_LOGIN", ...adminLogin }),
    });
    const json = await res.json();
    if (!res.ok) {
      showNotice("error", json.error || "Admin login failed.");
      return;
    }
    await restoreSession();
    setScreen("ADMIN_CONSOLE");
    showNotice("success", `Administrator signed in (${json.username}).`);
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "FORGOT_PASSWORD", ...forgotForm }),
    });
    const json = await res.json();
    if (!res.ok) {
      showNotice("error", json.error || "Password reset failed.");
      return;
    }
    showNotice("success", json.message);
    setForgotMode(false);
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegSuccessMsg(null);
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "REGISTER", ...regForm }),
    });
    const json = await res.json();
    if (!res.ok) {
      showNotice("error", json.error || "Registration failed.");
      return;
    }
    // Requirement: Remain on registration screen and display clear confirmation
    setRegSuccessMsg(json.message);
    showNotice("success", json.message);
    setRegForm({
      spNumber: "",
      phoneNumber: "",
      password: "",
      confirmPassword: "",
      facePhotoData: "",
      faceDescriptor: "",
      requireAdminApproval: true,
    });
    setRegValidation({ state: "idle" });
  };

  const handleDutyInFaceVerified = async (result: {
    photoDataUrl: string;
    faceDescriptor: string;
  }) => {
    setFaceModalMode(null);
    setPunchBusy(true);
    try {
      const res = await fetch("/api/duty", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          punchType: "DUTY_IN",
          method: "FACE_RECOGNITION",
          spNumber: punchInSp.trim().toUpperCase(),
          faceDescriptor: result.faceDescriptor,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Duty IN failed");
      showNotice("success", json.message);
      setPunchInSp("");
    } catch (err) {
      showNotice("error", err instanceof Error ? err.message : "Duty IN error");
    } finally {
      setPunchBusy(false);
    }
  };

  const handleLookupDutyOut = async (e: React.FormEvent) => {
    e.preventDefault();
    const sp = punchOutSp.trim().toUpperCase();
    if (!sp) return;
    setPunchBusy(true);
    try {
      const res = await fetch(
        `/api/employees/validate?spNumber=${encodeURIComponent(sp)}`
      );
      const json = await res.json();
      if (!json.valid) {
        showNotice("error", json.error || "Invalid SP Number.");
        return;
      }
      setPunchOutConfirm({
        spNumber: json.employee.spNumber,
        fullName: json.employee.fullName,
        designation: json.employee.designation,
        openShift: json.openDutyEntry?.shiftCode,
        openInTime: json.openDutyEntry?.dutyInTime,
      });
    } finally {
      setPunchBusy(false);
    }
  };

  const handleConfirmDutyOut = async () => {
    if (!punchOutConfirm) return;
    setPunchBusy(true);
    try {
      const res = await fetch("/api/duty", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          punchType: "DUTY_OUT",
          method: "SP_NUMBER_PUNCH",
          spNumber: punchOutConfirm.spNumber,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Duty OUT failed");
      showNotice("success", json.message);
      setPunchOutConfirm(null);
      setPunchOutSp("");
    } catch (err) {
      showNotice("error", err instanceof Error ? err.message : "Duty OUT error");
    } finally {
      setPunchBusy(false);
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_PROFILE_PHOTO",
          profilePhotoUrl: String(reader.result || ""),
        }),
      });
      const json = await res.json();
      if (res.ok) {
        showNotice("success", json.message);
        loadPersonalPortal();
      } else {
        showNotice("error", json.error || "Photo upload failed");
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleUpdatePhone = async () => {
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "UPDATE_PROFILE",
        phoneNumber: phoneDraft,
      }),
    });
    const json = await res.json();
    if (res.ok) {
      showNotice("success", json.message);
      setEditingPhone(false);
      loadPersonalPortal();
    } else {
      showNotice("error", json.error || "Update failed");
    }
  };

  // Show authenticated floating bottom navigation ONLY on authenticated screens
  // (NEVER on Landing, standalone Login, or Public Registration screens!)
  const showFloatingBottomNav =
    Boolean(session) &&
    (screen === "EMPLOYEE_PORTAL" ||
      screen === "ADMIN_CONSOLE" ||
      (session?.role === "ADMIN" &&
        (screen === "PUNCH" || screen === "REGISTER")));

  return (
    <div className="min-h-[100dvh] flex flex-col safe-top">
      {/* Compact Floating Glass Top Header */}
      <header className="sticky top-0 z-40 px-3 sm:px-6 pt-2.5 pb-2">
        <div className="max-w-6xl mx-auto glass-card rounded-2xl px-3.5 sm:px-5 py-2.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setScreen("LANDING")}
            className="flex items-center gap-2.5 text-left min-w-0 cursor-pointer"
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white flex items-center justify-center shadow shrink-0">
              <Shield className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-black tracking-tight truncate">
                DUTY MANAGEMENT SYSTEM
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                {session
                  ? `${session.role}: ${session.name} (${session.identifier})`
                  : "Workforce Attendance & Shift Platform"}
              </div>
            </div>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label="Toggle theme"
              className="w-9 h-9 rounded-xl bg-slate-200/70 dark:bg-slate-800/80 flex items-center justify-center cursor-pointer"
            >
              {darkMode ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-indigo-600" />
              )}
            </button>
            {session && (
              <button
                type="button"
                onClick={handleLogout}
                className="px-3 h-9 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Logout</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Global Toast Notice */}
      {notice && (
        <div className="px-3 sm:px-6 pt-1">
          <div
            className={`max-w-3xl mx-auto rounded-2xl px-4 py-3 text-xs font-bold flex items-center gap-2.5 shadow-lg border ${
              notice.type === "success"
                ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-800 dark:text-emerald-200"
                : "bg-rose-500/15 border-rose-500/40 text-rose-800 dark:text-rose-200"
            }`}
          >
            {notice.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span className="flex-1">{notice.text}</span>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main
        className={`flex-1 w-full max-w-6xl mx-auto px-3 sm:px-6 py-4 ${
          showFloatingBottomNav ? "pb-24" : "pb-8"
        }`}
      >
        {/* ----------------------------------------------------------------- */}
        {/* 1. LANDING PAGE (4 Floating Options Visible Without Scrolling)    */}
        {/* ----------------------------------------------------------------- */}
        {screen === "LANDING" && (
          <div className="min-h-[calc(100dvh-110px)] flex flex-col justify-center max-w-xl mx-auto py-2">
            <div className="text-center space-y-2 mb-6">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-sky-500/12 text-sky-700 dark:text-sky-300 border border-sky-400/30">
                <Clock className="w-3.5 h-3.5" /> IST Synchronized · Enterprise Portal
              </span>
              <h1 className="text-2xl sm:text-4xl font-black tracking-tight bg-gradient-to-r from-slate-900 via-indigo-700 to-sky-600 dark:from-white dark:via-sky-300 dark:to-indigo-300 bg-clip-text text-transparent">
                DUTY MANAGEMENT SYSTEM
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                Select an option below to punch duty, access your dashboard, or register.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {[
                {
                  title: "DUTY PUNCH",
                  desc: "Face Duty IN & SP Number Duty OUT",
                  icon: Fingerprint,
                  grad: "from-sky-500 to-cyan-500",
                  action: () => navigateTo("PUNCH"),
                },
                {
                  title: "EMPLOYEE LOGIN",
                  desc: "Attendance calendar, shifts & safety pass",
                  icon: UserCheck,
                  grad: "from-indigo-500 to-violet-600",
                  action: () =>
                    session?.role === "EMPLOYEE"
                      ? navigateTo("EMPLOYEE_PORTAL")
                      : navigateTo("EMPLOYEE_LOGIN"),
                },
                {
                  title: "ADMIN LOGIN",
                  desc: "Approvals, roster, reports & master data",
                  icon: Shield,
                  grad: "from-slate-800 to-indigo-900",
                  action: () =>
                    session?.role === "ADMIN"
                      ? navigateTo("ADMIN_CONSOLE")
                      : navigateTo("ADMIN_LOGIN"),
                },
                {
                  title: "REGISTER",
                  desc: "New employee SP verification & face setup",
                  icon: UserPlus,
                  grad: "from-emerald-500 to-teal-600",
                  action: () => navigateTo("REGISTER"),
                },
              ].map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.title}
                    type="button"
                    onClick={card.action}
                    className="glass-card rounded-3xl p-4 sm:p-5 text-left flex items-center gap-4 hover:scale-[1.015] active:scale-[0.99] transition-all cursor-pointer group"
                  >
                    <div
                      className={`w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-br ${card.grad} text-white flex items-center justify-center shadow-lg shrink-0 group-hover:shadow-xl transition`}
                    >
                      <Icon className="w-6 h-6" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm sm:text-base font-black tracking-tight">
                        {card.title}
                      </div>
                      <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                        {card.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* 2. DUTY PUNCH SCREEN (Face Duty IN + SP Number Duty OUT)          */}
        {/* ----------------------------------------------------------------- */}
        {screen === "PUNCH" && (
          <div className="max-w-lg mx-auto space-y-4">
            <button
              type="button"
              onClick={() => setScreen("LANDING")}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" /> Back to Home
            </button>

            <div className="glass-card rounded-3xl p-5 sm:p-6 space-y-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-black">Duty Punch Station</h2>
                  <p className="text-xs text-slate-500">
                    Record Duty IN via face verification or Duty OUT via SP Number
                  </p>
                </div>
                <Fingerprint className="w-7 h-7 text-sky-500 shrink-0" />
              </div>

              <div className="grid grid-cols-2 gap-2 p-1.5 rounded-2xl bg-slate-200/70 dark:bg-slate-800/80">
                <button
                  type="button"
                  onClick={() => setPunchTab("IN")}
                  className={`py-2.5 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                    punchTab === "IN"
                      ? "bg-gradient-to-r from-sky-500 to-indigo-600 text-white shadow"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  DUTY IN (Face)
                </button>
                <button
                  type="button"
                  onClick={() => setPunchTab("OUT")}
                  className={`py-2.5 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                    punchTab === "OUT"
                      ? "bg-gradient-to-r from-emerald-500 to-teal-600 text-white shadow"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  DUTY OUT (SP No.)
                </button>
              </div>

              {punchTab === "IN" ? (
                <div className="space-y-4">
                  <div>
                    <label className="text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5 block">
                      SP Number (Optional — speeds up 1:1 face verification)
                    </label>
                    <input
                      type="text"
                      value={punchInSp}
                      onChange={(e) => setPunchInSp(e.target.value.toUpperCase())}
                      placeholder="e.g. TW0924604182"
                      className="w-full rounded-2xl px-4 py-3 text-sm font-mono uppercase bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={punchBusy}
                    onClick={() => setFaceModalMode("DUTY_IN")}
                    className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-sky-500 to-indigo-600 text-white font-extrabold text-sm shadow-lg flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <ScanFace className="w-5 h-5" />
                    <span>Open Camera &amp; Punch Duty IN</span>
                  </button>
                </div>
              ) : (
                <form onSubmit={handleLookupDutyOut} className="space-y-4">
                  <div>
                    <label className="text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5 block">
                      Enter Your SP Number (Auto-Uppercase)
                    </label>
                    <input
                      type="text"
                      required
                      value={punchOutSp}
                      onChange={(e) => setPunchOutSp(e.target.value.toUpperCase())}
                      placeholder="ENTER SP NUMBER"
                      className="w-full rounded-2xl px-4 py-3 text-sm font-mono uppercase bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={punchBusy || !punchOutSp.trim()}
                    className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-extrabold text-sm shadow-lg cursor-pointer disabled:opacity-50"
                  >
                    Validate SP Number &amp; Continue
                  </button>
                </form>
              )}
            </div>
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* 3. PUBLIC EMPLOYEE REGISTRATION SCREEN                            */}
        {/* ----------------------------------------------------------------- */}
        {screen === "REGISTER" && (
          <div className="max-w-lg mx-auto space-y-4">
            <button
              type="button"
              onClick={() => setScreen("LANDING")}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" /> Back to Home
            </button>

            <div className="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
              <div>
                <h2 className="text-lg font-black">Employee Registration</h2>
                <p className="text-xs text-slate-500">
                  Verify your authorized SP Number and enroll your face profile.
                </p>
              </div>

              {regSuccessMsg && (
                <div className="p-4 rounded-2xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-800 dark:text-emerald-200 text-xs font-bold flex items-start gap-2.5">
                  <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                  <div>
                    <p>{regSuccessMsg}</p>
                    <button
                      type="button"
                      onClick={() => navigateTo("EMPLOYEE_LOGIN")}
                      className="mt-2 underline font-extrabold cursor-pointer"
                    >
                      Go to Employee Login →
                    </button>
                  </div>
                </div>
              )}

              <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
                <div>
                  <label className="text-xs font-bold mb-1 block">
                    SP Number *
                  </label>
                  <input
                    type="text"
                    required
                    value={regForm.spNumber}
                    onChange={(e) =>
                      setRegForm({
                        ...regForm,
                        spNumber: e.target.value.toUpperCase(),
                      })
                    }
                    placeholder="ENTER AUTHORIZED SP NUMBER"
                    className="w-full rounded-2xl px-4 py-2.5 text-sm font-mono uppercase bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                  />
                  {regValidation.state === "valid" && (
                    <div className="mt-2 p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-800 dark:text-emerald-200 text-xs font-bold flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>
                        Verified: {regValidation.employeeName} (
                        {regValidation.designation})
                      </span>
                    </div>
                  )}
                  {regValidation.state === "invalid" && (
                    <div className="mt-2 p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{regValidation.error}</span>
                    </div>
                  )}
                </div>

                <div>
                  <label className="text-xs font-bold mb-1 block">
                    Phone Number *
                  </label>
                  <input
                    type="tel"
                    required
                    value={regForm.phoneNumber}
                    onChange={(e) =>
                      setRegForm({ ...regForm, phoneNumber: e.target.value })
                    }
                    placeholder="10-digit mobile number"
                    className="w-full rounded-2xl px-4 py-2.5 text-sm bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold mb-1 block">
                      Password *
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={regForm.password}
                      onChange={(e) =>
                        setRegForm({ ...regForm, password: e.target.value })
                      }
                      placeholder="Min 6 characters"
                      className="w-full rounded-2xl px-4 py-2.5 text-sm bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold mb-1 block">
                      Confirm Password *
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={regForm.confirmPassword}
                      onChange={(e) =>
                        setRegForm({
                          ...regForm,
                          confirmPassword: e.target.value,
                        })
                      }
                      placeholder="Repeat password"
                      className="w-full rounded-2xl px-4 py-2.5 text-sm bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                    />
                  </div>
                </div>

                {/* Mandatory Face Capture */}
                <div className="p-4 rounded-2xl bg-slate-100/80 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {regForm.facePhotoData ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={regForm.facePhotoData}
                        alt="Captured face"
                        className="w-12 h-12 rounded-xl object-cover border-2 border-emerald-500 shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-xl bg-sky-500/15 text-sky-600 flex items-center justify-center shrink-0">
                        <Camera className="w-5 h-5" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold">
                        {regForm.facePhotoData
                          ? "Face Reference Captured"
                          : "Face Capture Required *"}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        Used for Duty IN verification
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFaceModalMode("REGISTER")}
                    className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shrink-0 cursor-pointer"
                  >
                    {regForm.facePhotoData ? "Retake" : "Capture"}
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={
                    regValidation.state !== "valid" || !regForm.facePhotoData
                  }
                  className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-extrabold text-sm shadow-lg cursor-pointer disabled:opacity-45"
                >
                  Complete Registration
                </button>
              </form>
            </div>
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* 4. EMPLOYEE LOGIN & FORGOT PASSWORD                               */}
        {/* ----------------------------------------------------------------- */}
        {screen === "EMPLOYEE_LOGIN" && (
          <div className="max-w-md mx-auto space-y-4">
            <button
              type="button"
              onClick={() => setScreen("LANDING")}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" /> Back to Home
            </button>

            <div className="glass-card rounded-3xl p-6 space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white flex items-center justify-center shadow">
                  <LogIn className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-black">
                    {forgotMode ? "Reset Password" : "Employee Login"}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {forgotMode
                      ? "Verify SP Number and registered phone"
                      : "Sign in with your SP Number and password"}
                  </p>
                </div>
              </div>

              {!forgotMode ? (
                <form onSubmit={handleEmployeeLogin} className="space-y-3.5">
                  <input
                    type="text"
                    required
                    value={empLogin.spNumber}
                    onChange={(e) =>
                      setEmpLogin({
                        ...empLogin,
                        spNumber: e.target.value.toUpperCase(),
                      })
                    }
                    placeholder="SP Number"
                    className="w-full rounded-2xl px-4 py-3 text-sm font-mono uppercase bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                  />
                  <input
                    type="password"
                    required
                    value={empLogin.password}
                    onChange={(e) =>
                      setEmpLogin({ ...empLogin, password: e.target.value })
                    }
                    placeholder="Password"
                    className="w-full rounded-2xl px-4 py-3 text-sm bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                  />
                  <button
                    type="submit"
                    className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-indigo-500 to-violet-600 text-white font-extrabold text-sm shadow-lg cursor-pointer"
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => setForgotMode(true)}
                    className="w-full text-xs font-bold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                  >
                    Forgot Password?
                  </button>
                </form>
              ) : (
                <form onSubmit={handleForgotPassword} className="space-y-3.5">
                  <input
                    type="text"
                    required
                    value={forgotForm.spNumber}
                    onChange={(e) =>
                      setForgotForm({
                        ...forgotForm,
                        spNumber: e.target.value.toUpperCase(),
                      })
                    }
                    placeholder="SP Number"
                    className="w-full rounded-2xl px-4 py-3 text-sm font-mono uppercase bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                  />
                  <input
                    type="tel"
                    required
                    value={forgotForm.phoneNumber}
                    onChange={(e) =>
                      setForgotForm({
                        ...forgotForm,
                        phoneNumber: e.target.value,
                      })
                    }
                    placeholder="Registered Phone Number"
                    className="w-full rounded-2xl px-4 py-3 text-sm bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={forgotForm.newPassword}
                    onChange={(e) =>
                      setForgotForm({
                        ...forgotForm,
                        newPassword: e.target.value,
                      })
                    }
                    placeholder="New Password (min 6 chars)"
                    className="w-full rounded-2xl px-4 py-3 text-sm bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                  />
                  <button
                    type="submit"
                    className="w-full py-3 rounded-2xl bg-sky-600 text-white font-bold text-sm cursor-pointer"
                  >
                    Reset Password
                  </button>
                  <button
                    type="button"
                    onClick={() => setForgotMode(false)}
                    className="w-full text-xs font-bold text-slate-500 cursor-pointer"
                  >
                    Back to Login
                  </button>
                </form>
              )}
            </div>
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* 5. ADMIN LOGIN                                                    */}
        {/* ----------------------------------------------------------------- */}
        {screen === "ADMIN_LOGIN" && (
          <div className="max-w-md mx-auto space-y-4">
            <button
              type="button"
              onClick={() => setScreen("LANDING")}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" /> Back to Home
            </button>

            <div className="glass-card rounded-3xl p-6 space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-slate-800 to-indigo-900 text-white flex items-center justify-center shadow">
                  <Shield className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-black">Administrator Login</h2>
                  <p className="text-xs text-slate-500">
                    Authorized duty controllers only
                  </p>
                </div>
              </div>

              <form onSubmit={handleAdminLogin} className="space-y-3.5">
                <input
                  type="text"
                  required
                  value={adminLogin.username}
                  onChange={(e) =>
                    setAdminLogin({
                      ...adminLogin,
                      username: e.target.value.toUpperCase(),
                    })
                  }
                  placeholder="Admin Username"
                  className="w-full rounded-2xl px-4 py-3 text-sm font-mono uppercase bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                />
                <input
                  type="password"
                  required
                  value={adminLogin.password}
                  onChange={(e) =>
                    setAdminLogin({ ...adminLogin, password: e.target.value })
                  }
                  placeholder="Admin Password"
                  className="w-full rounded-2xl px-4 py-3 text-sm bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                />
                <button
                  type="submit"
                  className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-slate-900 to-indigo-800 text-white font-extrabold text-sm shadow-lg cursor-pointer"
                >
                  Sign In as Administrator
                </button>
              </form>
            </div>
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* 6. EMPLOYEE PERSONAL DASHBOARD (Employee OR Linked Admin)         */}
        {/* ----------------------------------------------------------------- */}
        {screen === "EMPLOYEE_PORTAL" && (
          <div className="space-y-5">
            {portalNotLinked ? (
              <div className="glass-card rounded-3xl p-8 text-center max-w-lg mx-auto space-y-3">
                <AlertCircle className="w-10 h-10 text-amber-500 mx-auto" />
                <h3 className="text-base font-extrabold">
                  Personal Employee Profile Not Linked
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Your administrator account ({session?.identifier}) is not yet
                  linked to an employee SP Number. Link your own SP Number in
                  the Admin Console Overview to view your personal attendance
                  dashboard.
                </p>
                <button
                  type="button"
                  onClick={() => setScreen("ADMIN_CONSOLE")}
                  className="px-5 py-2.5 rounded-2xl bg-gradient-to-r from-sky-500 to-indigo-600 text-white text-xs font-bold shadow cursor-pointer"
                >
                  Open Admin Console
                </button>
              </div>
            ) : portalData?.employee ? (
              <>
                {/* Employee Profile Card */}
                <div className="glass-card rounded-3xl p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="relative shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={portalData.employee.profilePhotoUrl || ""}
                        alt={portalData.employee.fullName}
                        className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl object-cover border-2 border-sky-400 shadow"
                      />
                      <label
                        title="Update Profile Photo"
                        className="absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-xl bg-sky-600 text-white flex items-center justify-center shadow cursor-pointer"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handlePhotoUpload}
                          className="hidden"
                        />
                      </label>
                    </div>
                    <div className="min-w-0 space-y-1">
                      <h2 className="text-base sm:text-xl font-black truncate">
                        {portalData.employee.fullName}
                      </h2>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="px-2 py-0.5 rounded-lg bg-sky-500/15 text-sky-700 dark:text-sky-300 font-mono font-bold">
                          {portalData.employee.spNumber}
                        </span>
                        <span className="px-2 py-0.5 rounded-lg bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-bold">
                          Shift {portalData.employee.defaultShift}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <Briefcase className="w-3 h-3" />{" "}
                          {portalData.employee.designation}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Building2 className="w-3 h-3" />{" "}
                          {portalData.employee.department}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Phone className="w-3 h-3" />
                          {editingPhone ? (
                            <span className="inline-flex items-center gap-1">
                              <input
                                type="tel"
                                value={phoneDraft}
                                onChange={(e) => setPhoneDraft(e.target.value)}
                                className="w-28 px-2 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs"
                              />
                              <button
                                type="button"
                                onClick={handleUpdatePhone}
                                className="text-emerald-600 font-bold cursor-pointer"
                              >
                                Save
                              </button>
                            </span>
                          ) : (
                            <>
                              <span>
                                {portalData.employee.phoneNumber || "Not set"}
                              </span>
                              {session?.role === "EMPLOYEE" && (
                                <button
                                  type="button"
                                  onClick={() => setEditingPhone(true)}
                                  className="text-sky-600 font-bold ml-1 cursor-pointer"
                                >
                                  Edit
                                </button>
                              )}
                            </>
                          )}
                        </span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setPassModalOpen(true)}
                    className="px-4 py-2.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white text-xs font-extrabold shadow flex items-center gap-2 cursor-pointer shrink-0"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>View Safety Pass</span>
                  </button>
                </div>

                {/* Monthly Summary Cards */}
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
                  {[
                    { label: "Total Duty", val: portalData.summary.totalDuty, cls: "bg-gradient-to-br from-sky-500 to-indigo-600 text-white" },
                    { label: "Shift A", val: portalData.summary.aShiftTotal, cls: "glass-card" },
                    { label: "Shift B", val: portalData.summary.bShiftTotal, cls: "glass-card" },
                    { label: "Shift C", val: portalData.summary.cShiftTotal, cls: "glass-card" },
                    { label: "Shift G", val: portalData.summary.gShiftTotal, cls: "glass-card" },
                    { label: "OFF Days", val: portalData.summary.totalOffDays, cls: "bg-red-500/12 border border-red-400/40 text-red-700 dark:text-red-300" },
                    { label: "Leaves", val: portalData.summary.totalLeaves, cls: "bg-amber-500/12 border border-amber-400/40 text-amber-700 dark:text-amber-300" },
                  ].map((s) => (
                    <div key={s.label} className={`rounded-2xl p-3.5 ${s.cls}`}>
                      <div className="text-[10px] font-bold uppercase opacity-80">
                        {s.label}
                      </div>
                      <div className="text-2xl font-black mt-0.5">{s.val}</div>
                    </div>
                  ))}
                </div>

                {/* Attendance Calendar Card */}
                <div className="glass-card rounded-3xl p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Calendar className="w-4 h-4 text-sky-500" />
                      <h3 className="text-sm font-extrabold">
                        Attendance Calendar
                      </h3>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={calMonth}
                        onChange={(e) => setCalMonth(e.target.value)}
                        className="rounded-xl px-2.5 py-1.5 text-xs font-semibold bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                      >
                        <option value="ALL">Full Year</option>
                        {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                          <option key={m} value={String(m)}>
                            {new Date(2026, m - 1, 1).toLocaleString("en-US", {
                              month: "long",
                            })}
                          </option>
                        ))}
                      </select>
                      <select
                        value={calYear}
                        onChange={(e) => setCalYear(Number(e.target.value))}
                        className="rounded-xl px-2.5 py-1.5 text-xs font-semibold bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
                      >
                        {[
                          now.getFullYear() - 1,
                          now.getFullYear(),
                          now.getFullYear() + 1,
                        ].map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {calMonth !== "ALL" ? (
                    <AttendanceCalendar
                      year={calYear}
                      month={Number(calMonth)}
                      items={portalData.records}
                      loading={portalLoading}
                      todayDate={now.toISOString().slice(0, 10)}
                    />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase text-slate-500">
                            <th className="py-2 pr-3">Date</th>
                            <th className="py-2 pr-3">Shift</th>
                            <th className="py-2 pr-3">IN</th>
                            <th className="py-2 pr-3">OUT</th>
                            <th className="py-2">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/60">
                          {portalData.records.map((r) => (
                            <tr key={r.id}>
                              <td className="py-2 pr-3 font-mono font-bold">
                                {r.displayDate} ({r.dayOfWeek})
                              </td>
                              <td className="py-2 pr-3 font-bold">
                                {r.shiftCode}
                              </td>
                              <td className="py-2 pr-3 font-mono">
                                {r.dutyInTime}
                              </td>
                              <td className="py-2 pr-3 font-mono">
                                {r.dutyOutTime}
                              </td>
                              <td className="py-2">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                                    r.shiftCode === "OFF"
                                      ? "bg-red-600 text-white"
                                      : r.shiftCode === "LEAVE"
                                        ? "bg-amber-500 text-slate-950"
                                        : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                  }`}
                                >
                                  {r.attendanceStatus}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <SafetyPassModal
                  isOpen={passModalOpen}
                  onClose={() => setPassModalOpen(false)}
                  employeeName={portalData.employee.fullName}
                  spNumber={portalData.employee.spNumber}
                  safetyPass={portalData.safetyPass}
                />
              </>
            ) : (
              <div className="glass-card rounded-3xl p-8 text-center text-sm text-slate-500">
                Loading your attendance portal...
              </div>
            )}
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* 7. ADMIN MANAGEMENT CONSOLE                                       */}
        {/* ----------------------------------------------------------------- */}
        {screen === "ADMIN_CONSOLE" && session?.role === "ADMIN" && (
          <AdminConsole
            data={adminData}
            loading={adminLoading}
            onRefresh={loadAdminDashboard}
            onNotice={showNotice}
          />
        )}
      </main>

      {/* Floating Bottom Navigation (Authenticated Screens Only) */}
      {showFloatingBottomNav && session && (
        <FloatingNav
          role={session.role}
          activeScreen={screen}
          onNavigate={navigateTo}
          pendingApprovals={
            (adminData?.kpis.pendingDutyApprovals || 0) +
            (adminData?.kpis.pendingRegistrations || 0)
          }
        />
      )}

      {/* Duty OUT Employee Confirmation Popup */}
      {punchOutConfirm && (
        <div className="fixed inset-0 z-[120] bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-sm glass-card rounded-3xl p-6 space-y-4 text-center">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 text-emerald-600 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase text-slate-500">
                Confirm Duty OUT
              </p>
              <h3 className="text-lg font-black mt-0.5">
                {punchOutConfirm.fullName}
              </h3>
              <p className="text-xs font-mono text-sky-600 dark:text-sky-400">
                {punchOutConfirm.spNumber} · {punchOutConfirm.designation}
              </p>
              {punchOutConfirm.openInTime && (
                <p className="text-xs text-slate-500 mt-2">
                  Active Shift {punchOutConfirm.openShift} · Punched IN at{" "}
                  <strong>{punchOutConfirm.openInTime}</strong>
                </p>
              )}
            </div>
            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setPunchOutConfirm(null)}
                className="flex-1 py-2.5 rounded-2xl border border-slate-300 dark:border-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={punchBusy}
                onClick={handleConfirmDutyOut}
                className="flex-1 py-2.5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white text-xs font-extrabold shadow cursor-pointer"
              >
                Confirm Duty OUT
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Face Capture / Verification Modal */}
      <FaceCaptureModal
        isOpen={Boolean(faceModalMode)}
        onClose={() => setFaceModalMode(null)}
        mode={faceModalMode || "DUTY_IN"}
        spNumber={
          faceModalMode === "REGISTER" ? regForm.spNumber : punchInSp
        }
        employeeName={
          faceModalMode === "REGISTER"
            ? regValidation.employeeName || ""
            : ""
        }
        onCaptureSuccess={(res) => {
          if (faceModalMode === "REGISTER") {
            setRegForm((prev) => ({
              ...prev,
              facePhotoData: res.photoDataUrl,
              faceDescriptor: res.faceDescriptor,
            }));
            setFaceModalMode(null);
            showNotice("success", "Face reference captured successfully.");
          } else {
            handleDutyInFaceVerified(res);
          }
        }}
      />
    </div>
  );
}
