"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import dynamic from "next/dynamic";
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
  Award,
  Calculator,
  Building2,
  ScanFace,
  LogIn,
  Calendar,
  ChevronRight,
  Loader2,
  Mail,
  Lock,
  AlertTriangle,
  X,
  Headphones,
  Share2,
  Copy,
  MessageCircle,
  Send,
} from "lucide-react";
import FloatingNav, { ScreenType } from "./FloatingNav";
import FloatingGlassFab from "./FloatingGlassFab";
import LiquidGlassCard from "./LiquidGlassCard";
import type { CalendarAttendanceItem } from "./AttendanceCalendar";
import type { SafetyPassData } from "./SafetyPassModal";
import type { EmployeeProfileDetailsData } from "./EmployeeProfileDetailsModal";
import type { AdminDashboardPayload } from "./AdminConsole";
import {
  AD_DEFAULT_PLAYBACK_MODE,
  normalizeAdvertisementPlaybackMode,
  type AdvertisementPlaybackMode,
  type PublicAdvertisementItem,
} from "@/lib/advertisements";
import {
  attachAndroidPushListeners,
  clearPendingApprovalDeepLink,
  deactivateCurrentAdminPushDeviceOnLogout,
  readPendingApprovalDeepLink,
  triggerAndroidPushRegistration,
} from "@/lib/android-push-client";
import type { PushDeepLinkPayload } from "@/lib/push-notifications-types";
import PasswordInput from "./PasswordInput";
import {
  checkBackendReachability,
  classifyHttpFailure,
  classifyNetworkFailureSmart,
  classifyThrownError,
  CONNECTION_RESTORED_MESSAGE,
  isBrowserOffline,
  OFFLINE_REQUIRED_MESSAGE,
  REQUEST_TIMEOUT_MESSAGE,
} from "@/lib/connectivity";

// Lazy-load heavy non-initial views & modals so Login / Landing loads minimal JS
const FaceCaptureModal = dynamic(() => import("./FaceCaptureModal"), {
  ssr: false,
});

const AttendanceCalendar = dynamic(() => import("./AttendanceCalendar"), {
  ssr: false,
  loading: () => (
    <div className="py-6 text-center text-xs font-semibold text-slate-500 dark:text-slate-400">
      Loading calendar...
    </div>
  ),
});

const SafetyPassModal = dynamic(() => import("./SafetyPassModal"), {
  ssr: false,
});

const EmployeeProfileDetailsModal = dynamic(
  () => import("./EmployeeProfileDetailsModal"),
  {
    ssr: false,
  }
);

const LoginAdvertisementCarousel = dynamic(
  () => import("./LoginAdvertisementCarousel"),
  {
    ssr: false,
  }
);

const AndroidAppUpdater = dynamic(() => import("./AndroidAppUpdater"), {
  ssr: false,
});

const SalarySlipScreen = dynamic(() => import("./SalarySlipScreen"), {
  ssr: false,
  loading: () => (
    <LiquidGlassCard className="rounded-[2rem] p-8 text-center text-sm text-slate-500 dark:text-slate-300">
      Loading Salary Slip...
    </LiquidGlassCard>
  ),
});

const AdminConsole = dynamic(() => import("./AdminConsole"), {
  ssr: false,
  loading: () => (
    <LiquidGlassCard className="rounded-[2rem] p-8 text-center text-sm text-slate-500 dark:text-slate-300">
      Loading Administrator Console...
    </LiquidGlassCard>
  ),
});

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
  skillMatrix?: string;
  phoneNumber: string | null;
  defaultShift: string;
  profilePhotoUrl: string | null;
  accountStatus?: string;
}

function getInitials(name: string): string {
  const parts = (name || "EM").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "EM";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

type DutyInShiftCode = "A" | "B" | "C" | "G" | "OFF";

const DUTY_IN_SHIFT_OPTIONS: Array<{
  code: DutyInShiftCode;
  label: string;
  timing: string;
}> = [
  {
    code: "A",
    label: "Shift A – 06:00 AM to 02:00 PM",
    timing: "06:00 AM – 02:00 PM",
  },
  {
    code: "B",
    label: "Shift B – 02:00 PM to 10:00 PM",
    timing: "02:00 PM – 10:00 PM",
  },
  {
    code: "C",
    label: "Shift C – 10:00 PM to 06:00 AM (Next Day)",
    timing: "10:00 PM – 06:00 AM (Next Day)",
  },
  {
    code: "G",
    label: "Shift G – 09:00 AM to 05:00 PM",
    timing: "09:00 AM – 05:00 PM",
  },
  {
    code: "OFF",
    label: "Off Day",
    timing: "No Duty OUT required",
  },
];

function getShiftTimingLabel(code: string): string {
  const upper = (code || "").trim().toUpperCase();
  const found = DUTY_IN_SHIFT_OPTIONS.find((s) => s.code === upper);
  return found ? found.timing : "";
}

const ALREADY_PUNCHED_IN_NOTICE =
  "Already Registered! You have already punched in for this duty.";

// Android test builds share only their isolated test origin.
const PUBLIC_APP_URL = process.env.NEXT_PUBLIC_DMS_TEST_ORIGIN || "https://duty-management-system-next.vercel.app";
const LATEST_APK_SHARE_URL = `${PUBLIC_APP_URL}/api/app/latest-apk`;

const CUSTOMER_SUPPORT_EMAIL = "tskydubai@gmail.com";
const CUSTOMER_SUPPORT_SUBJECT = "Duty Management System – Customer Support";
const CUSTOMER_SUPPORT_BODY =
  "Hello Support Team,\n\nI need assistance with the Duty Management System.\n\nIssue description:\n\nThank you.";
const CUSTOMER_SUPPORT_MAILTO = `mailto:${CUSTOMER_SUPPORT_EMAIL}?subject=${encodeURIComponent(
  CUSTOMER_SUPPORT_SUBJECT
)}&body=${encodeURIComponent(CUSTOMER_SUPPORT_BODY)}`;

function isDuplicateDutyInResponse(
  status: number,
  payload: { alreadyPunchedIn?: boolean; code?: string; error?: string } | null | undefined
): boolean {
  if (!payload) return false;
  if (payload.alreadyPunchedIn === true || payload.code === "ALREADY_PUNCHED_IN") {
    return true;
  }
  if (
    status === 409 &&
    typeof payload.error === "string" &&
    /already punched in|duplicate duty in/i.test(payload.error)
  ) {
    return true;
  }
  return false;
}

interface DutyPortalData {
  employee: EmployeeProfile | null;
  safetyPass: SafetyPassData | null;
  todayDateIst?: string;
  joiningDateIst?: string | null;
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
    prominent?: boolean;
  } | null>(null);

  // Session state
  const [session, setSession] = useState<AuthSession | null>(null);
  const [authResolved, setAuthResolved] = useState(false);
  const [adminData, setAdminData] = useState<AdminDashboardPayload | null>(null);
  const [adminLoading, setAdminLoading] = useState(false);

  // Login Screen Advertisement Carousel state (loaded once per unauthenticated session)
  const [loginAds, setLoginAds] = useState<PublicAdvertisementItem[]>([]);
  const [loginAdsPlaybackMode, setLoginAdsPlaybackMode] =
    useState<AdvertisementPlaybackMode>(AD_DEFAULT_PLAYBACK_MODE);
  const [adsDismissed, setAdsDismissed] = useState(false);
  const loginAdsLoadedRef = useRef(false);
  // Minimal non-sensitive persistent marker (`"1"`) set when a device-local logout
  // could not reach the server. Survives force-stop, process kill, and phone reboot
  // so reconnecting/restarting completes server sign-out instead of restoring the old session.
  const PENDING_SERVER_LOGOUT_KEY = "dms.pendingServerLogout";
  const readPendingServerLogout = useCallback(() => {
    try {
      return window.localStorage.getItem(PENDING_SERVER_LOGOUT_KEY) === "1";
    } catch {
      return false;
    }
  }, []);
  const setPendingServerLogout = useCallback((pending: boolean) => {
    try {
      if (pending) {
        window.localStorage.setItem(PENDING_SERVER_LOGOUT_KEY, "1");
      } else {
        window.localStorage.removeItem(PENDING_SERVER_LOGOUT_KEY);
      }
    } catch {
      // Ignore storage quota/privacy mode failures
    }
  }, []);
  const loggedOutOfflineRef = useRef(false);
  const pendingLogoutPromiseRef = useRef<Promise<boolean> | null>(null);
  const authEpochRef = useRef(0);
  // Single-flight flush of an offline logout against the server with a bounded timeout.
  // Clears the persistent marker ONLY if the server confirms res.ok (and no newer auth event intervened).
  const flushPendingServerLogout = useCallback((): Promise<boolean> => {
    if (pendingLogoutPromiseRef.current) {
      return pendingLogoutPromiseRef.current;
    }
    const epoch = authEpochRef.current;
    const promise = (async () => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 8_000);
      try {
        const res = await fetch("/api/auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "LOGOUT" }),
          signal: controller.signal,
        });
        if (res.ok && authEpochRef.current === epoch) {
          loggedOutOfflineRef.current = false;
          setPendingServerLogout(false);
          return true;
        }
        return res.ok;
      } catch {
        return false;
      } finally {
        window.clearTimeout(timeout);
        pendingLogoutPromiseRef.current = null;
      }
    })();
    pendingLogoutPromiseRef.current = promise;
    return promise;
  }, [setPendingServerLogout]);

  // Employee Portal / Personal Dashboard state
  const now = new Date();
  const [calYear, setCalYear] = useState(now.getFullYear());
  const [calMonth, setCalMonth] = useState<string>(String(now.getMonth() + 1));
  const [portalData, setPortalData] = useState<DutyPortalData | null>(null);
  const [portalNotLinked, setPortalNotLinked] = useState(false);
  const [portalLoading, setPortalLoading] = useState(false);
  const [passModalOpen, setPassModalOpen] = useState(false);
  const [passImageLoading, setPassImageLoading] = useState(false);
  const [profileDetailsOpen, setProfileDetailsOpen] = useState(false);
  const [profileDetailsLoading, setProfileDetailsLoading] = useState(false);
  const [profileDetailsData, setProfileDetailsData] =
    useState<EmployeeProfileDetailsData | null>(null);
  const [profileDetailsError, setProfileDetailsError] = useState<string | null>(
    null
  );
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [editingPhone, setEditingPhone] = useState(false);
  const [phoneDraft, setPhoneDraft] = useState("");

  // Login forms
  const [empLogin, setEmpLogin] = useState({ spNumber: "", password: "" });
  const [adminLogin, setAdminLogin] = useState({
    username: "ADMIN01",
    password: "",
  });
  const [adminForgotMode, setAdminForgotMode] = useState(false);
  const [adminResetEmail, setAdminResetEmail] = useState("");
  const [adminResetBusy, setAdminResetBusy] = useState(false);
  const [adminResetSentMsg, setAdminResetSentMsg] = useState<string | null>(
    null
  );
  const [adminResetError, setAdminResetError] = useState<string | null>(null);
  const [forgotMode, setForgotMode] = useState(false);
  const [forgotForm, setForgotForm] = useState({
    spNumber: "",
    phoneNumber: "",
    newPassword: "",
  });

  // Registration form
  const [regForm, setRegForm] = useState({
    spNumber: "",
    skillMatrix: "",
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
    department?: string;
    skillMatrix?: string;
    error?: string;
  }>({ state: "idle" });
  const [regSuccessMsg, setRegSuccessMsg] = useState<string | null>(null);
  const [faceModalMode, setFaceModalMode] = useState<
    "REGISTER" | "DUTY_IN" | "DUTY_OUT" | null
  >(null);

  // Duty Punch state
  const [punchTab, setPunchTab] = useState<"IN" | "OUT">("IN");
  const [punchInShift, setPunchInShift] = useState<"" | DutyInShiftCode>("");
  const [punchInSp, setPunchInSp] = useState("");
  const [punchOutSp, setPunchOutSp] = useState("");
  const [punchOutOpenInfo, setPunchOutOpenInfo] = useState<{
    state: "idle" | "checking" | "open" | "none";
    spNumber?: string;
    fullName?: string;
    shiftCode?: string;
    scheduledTiming?: string;
    dutyInTime?: string;
    dutyDate?: string;
    message?: string;
  }>({ state: "idle" });
  const [punchInConfirm, setPunchInConfirm] = useState<{
    spNumber: string;
    fullName: string;
    department: string;
    skillMatrix?: string;
    shiftCode: DutyInShiftCode;
    scheduledTiming: string;
  } | null>(null);
  const [punchOutConfirm, setPunchOutConfirm] = useState<{
    spNumber: string;
    fullName: string;
    department: string;
    openShift: string;
    openScheduledTiming: string;
    openInTime: string;
    openDutyDate?: string;
  } | null>(null);
  const [punchBusy, setPunchBusy] = useState(false);
  const [punchInConfirmError, setPunchInConfirmError] = useState<string | null>(
    null
  );
  const [faceVerifyError, setFaceVerifyError] = useState<string | null>(null);

  // Refs for search cancellation, duplicate-call prevention, and stale-response protection
  const regAbortRef = useRef<AbortController | null>(null);
  const regReqSeqRef = useRef(0);
  const lastValidatedSpRef = useRef<string>("");
  const punchInAbortRef = useRef<AbortController | null>(null);
  const punchOutAbortRef = useRef<AbortController | null>(null);
  const punchOutPreviewAbortRef = useRef<AbortController | null>(null);
  const portalAbortRef = useRef<AbortController | null>(null);
  const portalCacheRef = useRef<Map<string, DutyPortalData>>(new Map());
  const portalProfileRef = useRef<{
    sessionKey: string;
    employee: EmployeeProfile | null;
    safetyPass: SafetyPassData | null;
  } | null>(null);
  const adminDataLoadedRef = useRef(false);
  const screenRef = useRef<ScreenType>(screen);
  const postCloseNoticeTimerRef = useRef<number | null>(null);
  const noticeAutoDismissTimerRef = useRef<number | null>(null);
  const [pendingApprovalDeepLink, setPendingApprovalDeepLink] =
    useState<PushDeepLinkPayload | null>(null);
  const sessionRef = useRef<AuthSession | null>(null);

  useEffect(() => {
    screenRef.current = screen;
  }, [screen]);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const showNotice = useCallback(
    (
      type: "success" | "error",
      text: string,
      options?: { prominent?: boolean; durationMs?: number }
    ) => {
      if (noticeAutoDismissTimerRef.current !== null) {
        window.clearTimeout(noticeAutoDismissTimerRef.current);
        noticeAutoDismissTimerRef.current = null;
      }
      const prominent = Boolean(options?.prominent);
      const durationMs = options?.durationMs ?? (prominent ? 6500 : 6000);
      setNotice({ type, text, prominent });
      noticeAutoDismissTimerRef.current = window.setTimeout(() => {
        noticeAutoDismissTimerRef.current = null;
        setNotice((prev) => (prev?.text === text ? null : prev));
      }, durationMs);
    },
    []
  );

  const scheduleNoticeAfterModalClose = (
    type: "success" | "error",
    text: string,
    options?: { prominent?: boolean; durationMs?: number }
  ) => {
    if (postCloseNoticeTimerRef.current !== null) {
      window.clearTimeout(postCloseNoticeTimerRef.current);
      postCloseNoticeTimerRef.current = null;
    }
    const fire = () => {
      postCloseNoticeTimerRef.current = null;
      showNotice(type, text, options);
    };
    if (
      typeof window !== "undefined" &&
      typeof window.requestAnimationFrame === "function"
    ) {
      window.requestAnimationFrame(() => {
        postCloseNoticeTimerRef.current = window.setTimeout(fire, 80);
      });
    } else {
      setTimeout(fire, 80);
    }
  };

  const closeDutyInAndShowAlreadyPunchedNotice = () => {
    setPunchInConfirm(null);
    setPunchInConfirmError(null);
    setFaceModalMode(null);
    setFaceVerifyError(null);
    setPunchInSp("");
    setPunchInShift("");
    scheduleNoticeAfterModalClose("error", ALREADY_PUNCHED_IN_NOTICE, {
      prominent: true,
      durationMs: 6500,
    });
  };

  useEffect(() => {
    return () => {
      if (postCloseNoticeTimerRef.current !== null) {
        window.clearTimeout(postCloseNoticeTimerRef.current);
      }
      if (noticeAutoDismissTimerRef.current !== null) {
        window.clearTimeout(noticeAutoDismissTimerRef.current);
      }
    };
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

  // Capacitor Android Hardware Back Button handler — mount once (only on native runtime)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const cap = (
      window as unknown as {
        Capacitor?: { isNativePlatform?: () => boolean };
      }
    ).Capacitor;
    if (!cap?.isNativePlatform?.()) return;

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
            if (screenRef.current !== "LANDING") {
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
  }, []);

  const loadAdminDashboard = useCallback(async (force = true) => {
    if (!force && adminDataLoadedRef.current) return;
    if (isBrowserOffline()) {
      showNotice("error", OFFLINE_REQUIRED_MESSAGE);
      return;
    }
    setAdminLoading(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch("/api/admin", {
        cache: "no-store",
        signal: controller.signal,
      });
      if (res.ok) {
        const json = await res.json();
        setAdminData(json);
        adminDataLoadedRef.current = true;
      } else {
        const json = await res.json().catch(() => null);
        const failure = classifyHttpFailure(
          res.status,
          json?.error,
          "Unable to load Admin Dashboard."
        );
        showNotice("error", failure.message);
      }
    } catch (error) {
      const classified = classifyThrownError(error, {
        timedOut: controller.signal.aborted,
      });
      showNotice("error", classified.message);
    } finally {
      window.clearTimeout(timeout);
      setAdminLoading(false);
    }
  }, [showNotice]);

  const invalidatePortalCache = useCallback(() => {
    portalCacheRef.current.clear();
    portalProfileRef.current = null;
  }, []);

  const loadPersonalPortal = useCallback(
    async (options?: { force?: boolean }) => {
      if (!session) return;
      const force = Boolean(options?.force);
      const sessionKey = `${session.role}:${session.identifier}`;
      const cacheKey = `${sessionKey}|${calYear}|${calMonth}`;

      if (!force) {
        const cached = portalCacheRef.current.get(cacheKey);
        if (cached) {
          setPortalNotLinked(false);
          setPortalData(cached);
          if (cached.employee?.phoneNumber) {
            setPhoneDraft(cached.employee.phoneNumber);
          }
          return;
        }
      }

      if (isBrowserOffline()) {
        showNotice("error", OFFLINE_REQUIRED_MESSAGE);
        return;
      }

      portalAbortRef.current?.abort();
      const controller = new AbortController();
      portalAbortRef.current = controller;
      const portalTimeout = window.setTimeout(() => controller.abort(), 15_000);
      setPortalLoading(true);
      setPortalNotLinked(false);
      try {
        // When switching months while the employee profile & DP are already loaded,
        // fetch ONLY calendar attendance records (avoids re-transferring DP/profile blobs).
        const hasLoadedProfile =
          !force &&
          portalProfileRef.current?.sessionKey === sessionKey &&
          Boolean(portalProfileRef.current.employee);

        const qs = new URLSearchParams({
          year: String(calYear),
          month: calMonth,
          ...(session.role === "ADMIN" ? { self: "1" } : {}),
          ...(hasLoadedProfile ? { calendarOnly: "1" } : {}),
        });
        const res = await fetch(`/api/duty?${qs.toString()}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        const json = await res.json();
        if (portalAbortRef.current !== controller) return;
        if (res.status === 404 && json.notLinked) {
          setPortalNotLinked(true);
          setPortalData(null);
        } else if (res.ok) {
          const merged: DutyPortalData = hasLoadedProfile
            ? {
                ...json,
                employee: portalProfileRef.current?.employee || json.employee,
                safetyPass:
                  portalProfileRef.current?.safetyPass ?? json.safetyPass,
              }
            : json;

          if (!hasLoadedProfile) {
            portalProfileRef.current = {
              sessionKey,
              employee: merged.employee,
              safetyPass: merged.safetyPass,
            };
          }
          portalCacheRef.current.set(cacheKey, merged);
          setPortalData(merged);
          if (merged.employee?.phoneNumber) {
            setPhoneDraft(merged.employee.phoneNumber);
          }
        } else {
          const failure = classifyHttpFailure(
            res.status,
            json?.error,
            "Unable to load attendance portal."
          );
          showNotice("error", failure.message);
        }
      } catch (err) {
        if (portalAbortRef.current !== controller) return;
        if (err instanceof DOMException && err.name === "AbortError") {
          showNotice("error", REQUEST_TIMEOUT_MESSAGE);
          return;
        }
        const classified = await classifyNetworkFailureSmart(err);
        showNotice("error", classified.message);
      } finally {
        window.clearTimeout(portalTimeout);
        if (portalAbortRef.current === controller) {
          setPortalLoading(false);
        }
      }
    },
    [session, calYear, calMonth, showNotice]
  );

  // Always fetch a fresh short-lived signed URL when employee clicks VIEW SAFETY PASS
  const handleOpenSafetyPass = useCallback(async () => {
    setPassModalOpen(true);
    if (!session) return;

    if (isBrowserOffline()) {
      showNotice("error", OFFLINE_REQUIRED_MESSAGE);
      return;
    }

    setPassImageLoading(true);
    try {
      const qs = new URLSearchParams(
        session.role === "ADMIN" ? { self: "1" } : {}
      );
      const url = qs.toString()
        ? `/api/safety-pass?${qs.toString()}`
        : "/api/safety-pass";
      const res = await fetch(url, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = await res.json();
      setPortalData((prev) =>
        prev ? { ...prev, safetyPass: json.safetyPass || null } : prev
      );
    } catch (error) {
      const classified = await classifyNetworkFailureSmart(error);
      showNotice("error", classified.message);
    } finally {
      setPassImageLoading(false);
    }
  }, [session, showNotice]);

  const handleOpenProfileDetails = useCallback(async () => {
    setProfileDetailsOpen(true);
    setProfileDetailsError(null);
    if (!session) return;

    // Seed immediate existing employee fields (photo, SP, Name, Phone) while DOB/DOJ/JNTVTI load
    const currentEmp = portalData?.employee;
    if (currentEmp) {
      setProfileDetailsData((prev) => ({
        spNumber: currentEmp.spNumber,
        fullName: currentEmp.fullName,
        phoneNumber: currentEmp.phoneNumber,
        department: currentEmp.department,
        designation: currentEmp.designation,
        skillMatrix: currentEmp.skillMatrix,
        profilePhotoUrl: currentEmp.profilePhotoUrl,
        dob: prev?.spNumber === currentEmp.spNumber ? prev.dob : null,
        doj: prev?.spNumber === currentEmp.spNumber ? prev.doj : null,
        jntvtiResult:
          prev?.spNumber === currentEmp.spNumber ? prev.jntvtiResult : null,
      }));
    }

    if (isBrowserOffline()) {
      setProfileDetailsError(OFFLINE_REQUIRED_MESSAGE);
      return;
    }

    setProfileDetailsLoading(true);
    try {
      const url =
        session.role === "ADMIN"
          ? "/api/profile-details?self=1"
          : "/api/profile-details";
      const res = await fetch(url, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) {
        const failure = classifyHttpFailure(
          res.status,
          json?.error,
          "Unable to load Employee Profile Details right now."
        );
        setProfileDetailsError(failure.message);
        return;
      }
      if (json?.profile) {
        setProfileDetailsData(json.profile as EmployeeProfileDetailsData);
      }
    } catch (error) {
      const classified = await classifyNetworkFailureSmart(error);
      setProfileDetailsError(classified.message);
    } finally {
      setProfileDetailsLoading(false);
    }
  }, [session, portalData]);

  // Restore session on mount using lightweight endpoint (?lite=1 skips heavy image blobs)
  // Bounded 10s timeout ensures a stalled network never blocks auth resolution or ads/UI.
  const restoreSession = useCallback(async () => {
    // If a previous offline logout could not reach the server (even across force-stop/reboot),
    // finish server sign-out and NEVER restore the old authenticated session.
    if (loggedOutOfflineRef.current || readPendingServerLogout()) {
      loggedOutOfflineRef.current = true;
      setSession(null);
      setAuthResolved(true);
      await flushPendingServerLogout();
      return;
    }
    const epoch = authEpochRef.current;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    try {
      const res = await fetch("/api/auth?lite=1", {
        cache: "no-store",
        signal: controller.signal,
      });
      const json = await res.json();
      if (authEpochRef.current !== epoch) return;
      if (json.authenticated && json.session) {
        setSession(json.session);
      } else {
        setSession(null);
      }
    } catch {
      // offline, timeout, or DB not yet ready — remain unauthenticated safely
    } finally {
      window.clearTimeout(timeout);
      setAuthResolved(true);
    }
  }, [flushPendingServerLogout, readPendingServerLogout]);

  // Load active Login Screen advertisements ONCE per unauthenticated session
  useEffect(() => {
    const isLoginSurface =
      screen === "LANDING" ||
      screen === "EMPLOYEE_LOGIN" ||
      screen === "ADMIN_LOGIN";

    if (
      !authResolved ||
      session ||
      !isLoginSurface ||
      adsDismissed ||
      loginAdsLoadedRef.current
    ) {
      return;
    }

    const controller = new AbortController();
    loginAdsLoadedRef.current = true;

    fetch("/api/advertisements", {
      signal: controller.signal,
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : { advertisements: [] }))
      .then((json) => {
        if (!controller.signal.aborted && Array.isArray(json.advertisements)) {
          setLoginAds(json.advertisements);
          setLoginAdsPlaybackMode(
            normalizeAdvertisementPlaybackMode(json.playbackMode)
          );
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          loginAdsLoadedRef.current = false;
        }
      });

    return () => {
      controller.abort();
    };
  }, [authResolved, session, screen, adsDismissed]);

  useEffect(() => {
    const id = setTimeout(() => {
      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        const requestedScreen = params.get("screen");
        if (requestedScreen === "ADMIN_LOGIN") {
          setScreen("ADMIN_LOGIN");
        }
      }
      void restoreSession();
    }, 0);
    return () => clearTimeout(id);
  }, [restoreSession]);

  // Automatically detect internet loss & restoration without app restart.
  // Never relies solely on navigator.onLine (verifies backend via GET /api/health).
  // Safely refreshes READ-ONLY state only — NEVER auto-retries any write operation.
  useEffect(() => {
    if (typeof window === "undefined") return;
    let wasOffline = isBrowserOffline();
    let probeInFlight = false;
    let debounceTimer: number | null = null;
    let lastProbeAt = 0;
    const PROBE_DEBOUNCE_MS = 2_000;

    const handleOffline = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      if (!wasOffline) {
        wasOffline = true;
        showNotice("error", OFFLINE_REQUIRED_MESSAGE);
      }
    };

    const runReconnectProbe = () => {
      if (probeInFlight || isBrowserOffline()) return;
      const pendingLogout =
        loggedOutOfflineRef.current || readPendingServerLogout();
      if (!wasOffline && !pendingLogout) return;
      const nowMs = Date.now();
      if (nowMs - lastProbeAt < PROBE_DEBOUNCE_MS) return;
      lastProbeAt = nowMs;
      probeInFlight = true;
      void checkBackendReachability(5_000)
        .then((status) => {
          if (status === "reachable") {
            wasOffline = false;
            showNotice("success", CONNECTION_RESTORED_MESSAGE, {
              durationMs: 4000,
            });
            // Safe read-only refreshes only (never retries punches/writes).
            // If the user logged out offline, finish server sign-out and NEVER restore the old session.
            loginAdsLoadedRef.current = false;
            if (
              (loggedOutOfflineRef.current || readPendingServerLogout()) &&
              !sessionRef.current
            ) {
              void flushPendingServerLogout();
            } else if (!sessionRef.current) {
              void restoreSession();
            } else if (screenRef.current === "EMPLOYEE_PORTAL") {
              void loadPersonalPortal({ force: true });
            } else if (
              sessionRef.current.role === "ADMIN" &&
              screenRef.current === "ADMIN_CONSOLE"
            ) {
              void loadAdminDashboard(true);
            }
          } else if (status === "offline") {
            wasOffline = true;
          }
        })
        .finally(() => {
          probeInFlight = false;
        });
    };

    const handlePotentialReconnect = () => {
      if (probeInFlight || isBrowserOffline()) return;
      if (
        !wasOffline &&
        !loggedOutOfflineRef.current &&
        !readPendingServerLogout()
      ) {
        return;
      }
      if (debounceTimer !== null) return;
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        runReconnectProbe();
      }, 300);
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        handlePotentialReconnect();
      }
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handlePotentialReconnect);
    document.addEventListener("visibilitychange", handleVisibility);

    let appStateCleanup: (() => void) | null = null;
    const cap = (
      window as unknown as {
        Capacitor?: { isNativePlatform?: () => boolean };
      }
    ).Capacitor;
    if (cap?.isNativePlatform?.()) {
      import("@capacitor/app")
        .then(({ App }) =>
          App.addListener("appStateChange", ({ isActive }) => {
            if (isActive) {
              handlePotentialReconnect();
            }
          })
        )
        .then((handle) => {
          appStateCleanup = () => {
            void handle.remove().catch(() => {});
          };
        })
        .catch(() => {});
    }

    return () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handlePotentialReconnect);
      document.removeEventListener("visibilitychange", handleVisibility);
      appStateCleanup?.();
    };
  }, [
    flushPendingServerLogout,
    loadAdminDashboard,
    loadPersonalPortal,
    readPendingServerLogout,
    restoreSession,
    showNotice,
  ]);

  // Automatically identify ONLY the previously selected shift from the employee's
  // active open Duty IN record when viewing the Duty OUT tab.
  useEffect(() => {
    punchOutPreviewAbortRef.current?.abort();
    if (screen !== "PUNCH" || punchTab !== "OUT") {
      return;
    }

    const typedSp = punchOutSp.trim().toUpperCase();
    const fallbackSp =
      session?.role === "EMPLOYEE"
        ? session.identifier
        : session?.linkedSpNumber || "";
    const targetSp = typedSp || fallbackSp;

    if (targetSp.length < 3) {
      const resetTimer = setTimeout(() => {
        setPunchOutOpenInfo({ state: "idle" });
      }, 0);
      return () => clearTimeout(resetTimer);
    }

    const timer = setTimeout(async () => {
      const controller = new AbortController();
      punchOutPreviewAbortRef.current = controller;
      setPunchOutOpenInfo({ state: "checking", spNumber: targetSp });
      try {
        const res = await fetch(
          `/api/employees/validate?spNumber=${encodeURIComponent(targetSp)}`,
          { signal: controller.signal, cache: "no-store" }
        );
        const json = await res.json();
        if (controller.signal.aborted) return;

        if (!json.valid) {
          setPunchOutOpenInfo({ state: "idle" });
          return;
        }
        if (json.openDutyEntry) {
          const code = String(json.openDutyEntry.shiftCode || "").toUpperCase();
          setPunchOutOpenInfo({
            state: "open",
            spNumber: json.employee.spNumber,
            fullName: json.employee.fullName,
            shiftCode: code,
            scheduledTiming:
              json.openDutyEntry.scheduledTiming || getShiftTimingLabel(code),
            dutyInTime: json.openDutyEntry.dutyInTime,
            dutyDate: json.openDutyEntry.dutyDate,
          });
        } else {
          const alreadyOut = json.todayDutyEntry?.dutyOutTime;
          setPunchOutOpenInfo({
            state: "none",
            spNumber: json.employee.spNumber,
            fullName: json.employee.fullName,
            message: alreadyOut
              ? json.todayDutyEntry.isAutoPunchOut
                ? `Duty OUT was already auto-recorded at ${alreadyOut} (AUTO PUNCH OUT).`
                : `Duty OUT was already completed at ${alreadyOut}.`
              : "No active open Duty IN record found. Please punch Duty IN first.",
          });
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setPunchOutOpenInfo({ state: "idle" });
      }
    }, 240);

    return () => {
      clearTimeout(timer);
      punchOutPreviewAbortRef.current?.abort();
    };
  }, [screen, punchTab, punchOutSp, session]);

  useEffect(() => {
    const id = setTimeout(() => {
      if (session?.role === "ADMIN" && screen === "ADMIN_CONSOLE") {
        void loadAdminDashboard(false);
      }
      if (session && screen === "EMPLOYEE_PORTAL") {
        void loadPersonalPortal();
      }
    }, 0);
    return () => clearTimeout(id);
  }, [session, screen, loadAdminDashboard, loadPersonalPortal]);

  // Real-time SP Number validation for Registration:
  // - Smart 180ms debounce (snappy feedback without spamming API)
  // - AbortController cancels outdated in-flight requests when user continues typing
  // - Monotonic request sequence prevents stale results from overwriting newer results
  // - Duplicate guard prevents redundant fetches for the exact same normalized SP Number
  useEffect(() => {
    const sp = regForm.spNumber.trim().toUpperCase();

    // Cancel any previous in-flight request immediately on every input change
    regAbortRef.current?.abort();

    if (sp.length < 3) {
      lastValidatedSpRef.current = "";
      const resetId = setTimeout(() => {
        setRegValidation({ state: "idle" });
      }, 0);
      return () => clearTimeout(resetId);
    }

    if (lastValidatedSpRef.current === sp) {
      return;
    }

    const reqId = ++regReqSeqRef.current;
    const checkingId = setTimeout(() => {
      if (regReqSeqRef.current === reqId) {
        setRegValidation({ state: "checking" });
      }
    }, 0);

    const timer = setTimeout(async () => {
      const controller = new AbortController();
      regAbortRef.current = controller;
      try {
        const res = await fetch(
          `/api/employees/validate?spNumber=${encodeURIComponent(sp)}`,
          { signal: controller.signal, cache: "no-store" }
        );
        const json = await res.json();
        if (controller.signal.aborted || regReqSeqRef.current !== reqId) {
          return;
        }
        lastValidatedSpRef.current = sp;
        if (json.valid && !json.isRegistered) {
          const masterSkill = String(json.employee.skillMatrix || "").toUpperCase();
          setRegValidation({
            state: "valid",
            employeeName: json.employee.fullName,
            department: json.employee.department || "DISPATCH",
            skillMatrix: masterSkill,
          });
          if (["SKILLED", "SEMISKILLED", "UNSKILLED"].includes(masterSkill)) {
            setRegForm((prev) =>
              prev.skillMatrix ? prev : { ...prev, skillMatrix: masterSkill }
            );
          }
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
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        if (regReqSeqRef.current === reqId) {
          setRegValidation({ state: "invalid", error: "Validation failed." });
        }
      }
    }, 180);

    return () => {
      clearTimeout(checkingId);
      clearTimeout(timer);
      regAbortRef.current?.abort();
    };
  }, [regForm.spNumber]);

  // Attach Capacitor 7 Android Push Notification listeners once (foreground + background/closed tap)
  useEffect(() => {
    let cleanup: (() => void) | null = null;
    void attachAndroidPushListeners({
      isAdminAuthenticated: () => sessionRef.current?.role === "ADMIN",
      onDeepLinkTap: (payload) => {
        setPendingApprovalDeepLink(payload);
        if (sessionRef.current?.role === "ADMIN") {
          setScreen("ADMIN_CONSOLE");
          void loadAdminDashboard(true);
        } else {
          // Never bypass Admin authentication — route to Admin Login first
          setScreen("ADMIN_LOGIN");
        }
      },
    }).then((fn) => {
      cleanup = fn;
    });
    return () => {
      cleanup?.();
    };
  }, [loadAdminDashboard]);

  // Register Android FCM token & consume any pending notification deep link once Admin authenticates
  useEffect(() => {
    if (!authResolved || session?.role !== "ADMIN") return;
    void triggerAndroidPushRegistration(false);
    const savedDeepLink = readPendingApprovalDeepLink();
    if (savedDeepLink) {
      const t = window.setTimeout(() => {
        setPendingApprovalDeepLink(savedDeepLink);
        setScreen("ADMIN_CONSOLE");
        void loadAdminDashboard(true);
      }, 0);
      return () => window.clearTimeout(t);
    }
  }, [authResolved, session, loadAdminDashboard]);

  const handleLogout = async () => {
    authEpochRef.current += 1;
    let serverLogoutOk = true;
    try {
      if (session?.role === "ADMIN") {
        await deactivateCurrentAdminPushDeviceOnLogout();
      }
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 8_000);
      try {
        const res = await fetch("/api/auth", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "LOGOUT" }),
          signal: controller.signal,
        });
        if (!res.ok) serverLogoutOk = false;
      } finally {
        window.clearTimeout(timeout);
      }
    } catch {
      serverLogoutOk = false;
    } finally {
      loggedOutOfflineRef.current = !serverLogoutOk;
      setPendingServerLogout(!serverLogoutOk);
      setSession(null);
      setAdminData(null);
      adminDataLoadedRef.current = false;
      loginAdsLoadedRef.current = false;
      setAdsDismissed(false);
      setLoginAds([]);
      invalidatePortalCache();
      setPortalData(null);
      setScreen("LANDING");
      setHistoryStack([]);
      showNotice(
        "success",
        serverLogoutOk
          ? "Signed out securely."
          : "Signed out on this device. Reconnect to complete server sign-out."
      );
    }
  };

  const copyTextToClipboard = async (text: string): Promise<boolean> => {
    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall through to legacy textarea copy (works in older Android WebViews)
      }
    }
    if (typeof document !== "undefined") {
      try {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        textarea.setAttribute("readonly", "");
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        textarea.style.pointerEvents = "none";
        document.body.appendChild(textarea);
        textarea.select();
        const copied = document.execCommand("copy");
        document.body.removeChild(textarea);
        return copied;
      } catch {
        return false;
      }
    }
    return false;
  };

  const SHARE_APP_TITLE = "Duty Management System — Latest Android APK";
  const SHARE_APP_TEXT =
    "Download and install the latest Duty Management System Android App (APK):";
  const SHARE_APP_FULL_MESSAGE = `${SHARE_APP_TEXT}\n${LATEST_APK_SHARE_URL}`;
  const WHATSAPP_SHARE_URL = `https://wa.me/?text=${encodeURIComponent(
    SHARE_APP_FULL_MESSAGE
  )}`;
  const TELEGRAM_SHARE_URL = `https://t.me/share/url?url=${encodeURIComponent(
    LATEST_APK_SHARE_URL
  )}&text=${encodeURIComponent(SHARE_APP_TEXT)}`;
  const EMAIL_SHARE_URL = `mailto:?subject=${encodeURIComponent(
    SHARE_APP_TITLE
  )}&body=${encodeURIComponent(`${SHARE_APP_TEXT}\n\n${LATEST_APK_SHARE_URL}`)}`;
  const SMS_SHARE_URL = `sms:?body=${encodeURIComponent(
    `${SHARE_APP_TEXT} ${LATEST_APK_SHARE_URL}`
  )}`;

  const handleCopyAppShareLink = async () => {
    const copied = await copyTextToClipboard(LATEST_APK_SHARE_URL);
    setShareModalOpen(false);
    if (copied) {
      showNotice(
        "success",
        `Latest APK download link copied: ${LATEST_APK_SHARE_URL}`
      );
    } else {
      showNotice(
        "success",
        `Share latest APK link: ${LATEST_APK_SHARE_URL}`
      );
    }
  };

  const handleShareApp = async () => {
    // 1. Native Android/iOS Share Sheet via Capacitor Share plugin (shows WhatsApp & all installed apps)
    try {
      const [{ Capacitor }, { Share }] = await Promise.all([
        import("@capacitor/core"),
        import("@capacitor/share"),
      ]);
      if (
        Capacitor.isNativePlatform() &&
        Capacitor.isPluginAvailable("Share")
      ) {
        await Share.share({
          title: SHARE_APP_TITLE,
          text: SHARE_APP_TEXT,
          url: LATEST_APK_SHARE_URL,
          dialogTitle: "Share Duty Management System App",
        });
        showNotice("success", "Latest APK link shared successfully.");
        return;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? "");
      if (
        /cancel/i.test(msg) ||
        (err instanceof Error && err.name === "AbortError")
      ) {
        return;
      }
      // Fall through to Web Share API / Share Options modal
    }

    // 2. Native OS / Mobile Browser Web Share API (WhatsApp & installed apps)
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.share === "function"
    ) {
      try {
        await navigator.share({
          title: SHARE_APP_TITLE,
          text: SHARE_APP_TEXT,
          url: LATEST_APK_SHARE_URL,
        });
        showNotice("success", "Latest APK link shared successfully.");
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        // Fall through to compact WhatsApp / Other Apps Share modal
      }
    }

    // 3. Fallback for desktop browsers or older WebViews: open compact WhatsApp & Apps Share Sheet
    setShareModalOpen(true);
  };

  const requestLogin = async (role: "EMPLOYEE" | "ADMIN") => {
    // Strictly order any in-flight pending server logout BEFORE login so a delayed
    // LOGOUT response cannot wipe the newly issued session cookie.
    if (pendingLogoutPromiseRef.current) {
      await pendingLogoutPromiseRef.current;
    }
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const credentials = role === "ADMIN" ? adminLogin : empLogin;
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: `${role}_LOGIN`, ...credentials }),
        signal: controller.signal,
      });
      const json = await res.json();
      if (!res.ok) {
        const fallback = role === "ADMIN" ? "Admin login failed." : "Login failed.";
        const failure = classifyHttpFailure(res.status, json?.error, fallback);
        showNotice("error", failure.message);
        return null;
      }

      const id = role === "ADMIN" ? json?.username : json?.spNumber;
      if (
        json?.success !== true || json.role !== role ||
        typeof id !== "string" || !id.trim() ||
        typeof json.fullName !== "string" || !json.fullName.trim()
      ) {
        showNotice("error", "Sign-in could not be confirmed. Please try again.");
        return null;
      }
      return json;
    } catch (error) {
      const classified = await classifyNetworkFailureSmart(error, {
        timedOut: controller.signal.aborted,
        invalidResponseMessage: "Sign-in could not be confirmed. Please try again.",
      });
      showNotice("error", classified.message);
      return null;
    } finally {
      window.clearTimeout(timeout);
    }
  };

  const handleEmployeeLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const json = await requestLogin("EMPLOYEE");
    if (!json) return;
    authEpochRef.current += 1;
    loggedOutOfflineRef.current = false;
    setPendingServerLogout(false);
    invalidatePortalCache();
    // Directly hydrate session from login response (eliminates redundant GET /api/auth round-trip)
    setSession({
      role: "EMPLOYEE",
      identifier: json.spNumber,
      name: json.fullName,
    });
    setScreen("EMPLOYEE_PORTAL");
    showNotice("success", `Welcome back, ${json.fullName}!`);
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const json = await requestLogin("ADMIN");
    if (!json) return;
    authEpochRef.current += 1;
    loggedOutOfflineRef.current = false;
    setPendingServerLogout(false);
    adminDataLoadedRef.current = false;
    invalidatePortalCache();
    // Directly hydrate session from login response (eliminates redundant GET /api/auth round-trip)
    setSession({
      role: "ADMIN",
      identifier: json.username,
      name: json.fullName,
      linkedSpNumber: json.linkedSpNumber ?? null,
    });
    setScreen("ADMIN_CONSOLE");
    showNotice("success", `Administrator signed in (${json.username}).`);
  };

  const handleAdminForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (adminResetBusy) return;
    const email = adminResetEmail.trim().toLowerCase();
    setAdminResetSentMsg(null);
    setAdminResetError(null);

    if (!email) {
      const msg = "Please enter your email address.";
      setAdminResetError(msg);
      showNotice("error", msg);
      return;
    }

    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      const msg = "Please enter a valid email address.";
      setAdminResetError(msg);
      showNotice("error", msg);
      return;
    }

    if (isBrowserOffline()) {
      setAdminResetError(OFFLINE_REQUIRED_MESSAGE);
      showNotice("error", OFFLINE_REQUIRED_MESSAGE);
      return;
    }

    setAdminResetBusy(true);
    try {
      const res = await fetch("/api/auth/admin-reset/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const json = await res.json();
      if (!res.ok) {
        const failure = classifyHttpFailure(
          res.status,
          json?.error,
          "Unable to process password reset request."
        );
        setAdminResetError(failure.message);
        showNotice("error", failure.message);
        return;
      }
      const msg =
        json.message ||
        "If that email address matches a registered administrator account, a secure password reset link has been sent. Please check your inbox.";
      setAdminResetSentMsg(msg);
      showNotice("success", msg);
    } catch (error) {
      const classified = await classifyNetworkFailureSmart(error);
      setAdminResetError(classified.message);
      showNotice("error", classified.message);
    } finally {
      setAdminResetBusy(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBrowserOffline()) {
      showNotice("error", OFFLINE_REQUIRED_MESSAGE);
      return;
    }
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "FORGOT_PASSWORD", ...forgotForm }),
      });
      const json = await res.json();
      if (!res.ok) {
        const failure = classifyHttpFailure(
          res.status,
          json?.error,
          "Password reset failed."
        );
        showNotice("error", failure.message);
        return;
      }
      showNotice("success", json.message);
      setForgotMode(false);
    } catch (error) {
      const classified = await classifyNetworkFailureSmart(error);
      showNotice("error", classified.message);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegSuccessMsg(null);
    if (isBrowserOffline()) {
      showNotice("error", OFFLINE_REQUIRED_MESSAGE);
      return;
    }
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REGISTER", ...regForm }),
      });
      const json = await res.json();
      if (!res.ok) {
        const failure = classifyHttpFailure(
          res.status,
          json?.error,
          "Registration failed."
        );
        showNotice("error", failure.message);
        return;
      }
      setRegSuccessMsg(json.message);
      showNotice("success", json.message);
      setRegForm({
        spNumber: "",
        skillMatrix: "",
        phoneNumber: "",
        password: "",
        confirmPassword: "",
        facePhotoData: "",
        faceDescriptor: "",
        requireAdminApproval: true,
      });
      setRegValidation({ state: "idle" });
    } catch (error) {
      const classified = await classifyNetworkFailureSmart(error);
      showNotice("error", classified.message);
    }
  };

  const handleLookupDutyIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!punchInShift) {
      showNotice(
        "error",
        "Please select a shift (Shift A, Shift B, Shift C, Shift G, or Off Day) before continuing."
      );
      return;
    }
    const sp = punchInSp.trim().toUpperCase();
    if (!sp || punchBusy) return;
    if (isBrowserOffline()) {
      showNotice("error", OFFLINE_REQUIRED_MESSAGE);
      return;
    }
    punchInAbortRef.current?.abort();
    const controller = new AbortController();
    punchInAbortRef.current = controller;
    setPunchBusy(true);
    try {
      const res = await fetch(
        `/api/employees/validate?spNumber=${encodeURIComponent(sp)}`,
        { signal: controller.signal, cache: "no-store" }
      );
      const json = await res.json();
      if (controller.signal.aborted) return;
      if (!json.valid) {
        showNotice("error", json.error || "Invalid SP Number.");
        return;
      }
      if (json.isTodayOffDay) {
        showNotice(
          "error",
          `Off Day is already recorded for ${json.employee.fullName} (${json.employee.spNumber}) today.`
        );
        return;
      }
      if (
        json.todayDutyEntry &&
        json.todayDutyEntry.dutyInTime &&
        json.todayDutyEntry.approvalStatus !== "REJECTED"
      ) {
        closeDutyInAndShowAlreadyPunchedNotice();
        return;
      }
      setPunchInConfirmError(null);
      setPunchInConfirm({
        spNumber: json.employee.spNumber,
        fullName: json.employee.fullName,
        department: json.employee.department || "DISPATCH",
        skillMatrix: json.employee.skillMatrix,
        shiftCode: punchInShift,
        scheduledTiming: getShiftTimingLabel(punchInShift),
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      const classified = await classifyNetworkFailureSmart(err);
      showNotice("error", classified.message);
    } finally {
      if (!controller.signal.aborted) {
        setPunchBusy(false);
      }
    }
  };

  const handleConfirmDutyIn = async () => {
    if (!punchInConfirm || punchBusy) return;
    if (isBrowserOffline()) {
      setPunchInConfirmError(OFFLINE_REQUIRED_MESSAGE);
      return;
    }
    setPunchBusy(true);
    setPunchInConfirmError(null);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch("/api/duty", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          punchType: "DUTY_IN",
          method: "SP_NUMBER_PUNCH",
          spNumber: punchInConfirm.spNumber,
          shiftCode: punchInConfirm.shiftCode,
        }),
      });
      const json = await res.json();
      if (isDuplicateDutyInResponse(res.status, json)) {
        closeDutyInAndShowAlreadyPunchedNotice();
        return;
      }
      if (!res.ok) {
        const failure = classifyHttpFailure(
          res.status,
          json?.error,
          "Duty IN failed."
        );
        setPunchInConfirmError(failure.message);
        return;
      }
      setPunchInConfirm(null);
      setPunchInConfirmError(null);
      setPunchInSp("");
      setPunchInShift("");
      invalidatePortalCache();
      adminDataLoadedRef.current = false;
      scheduleNoticeAfterModalClose("success", json.message);
    } catch (err) {
      const classified = await classifyNetworkFailureSmart(err, {
        timedOut: controller.signal.aborted,
      });
      setPunchInConfirmError(
        classified.kind === "timeout"
          ? `${classified.message} The server may still have processed this punch. Please check your attendance before trying again.`
          : classified.message
      );
    } finally {
      window.clearTimeout(timeout);
      setPunchBusy(false);
    }
  };

  const handleDutyInFaceVerified = async (result: {
    photoDataUrl: string;
    faceDescriptor: string;
  }) => {
    if (!punchInShift) {
      setFaceVerifyError(
        "Please select a shift (Shift A, Shift B, Shift C, Shift G, or Off Day) before continuing."
      );
      return;
    }
    if (isBrowserOffline()) {
      setFaceVerifyError(OFFLINE_REQUIRED_MESSAGE);
      return;
    }
    setPunchBusy(true);
    setFaceVerifyError(null);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch("/api/duty", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          punchType: "DUTY_IN",
          method: "FACE_RECOGNITION",
          spNumber: punchInSp.trim().toUpperCase(),
          shiftCode: punchInShift,
          faceDescriptor: result.faceDescriptor,
        }),
      });
      const json = await res.json();
      if (isDuplicateDutyInResponse(res.status, json)) {
        closeDutyInAndShowAlreadyPunchedNotice();
        return;
      }
      if (!res.ok) {
        const failure = classifyHttpFailure(
          res.status,
          json?.error,
          "Face verification failed."
        );
        setFaceVerifyError(failure.message);
        return;
      }
      setFaceModalMode(null);
      setFaceVerifyError(null);
      setPunchInSp("");
      setPunchInShift("");
      invalidatePortalCache();
      adminDataLoadedRef.current = false;
      scheduleNoticeAfterModalClose("success", json.message);
    } catch (err) {
      const classified = await classifyNetworkFailureSmart(err, {
        timedOut: controller.signal.aborted,
      });
      setFaceVerifyError(
        classified.kind === "timeout"
          ? `${classified.message} The server may still have processed this punch. Please check your attendance before trying again.`
          : classified.message
      );
    } finally {
      window.clearTimeout(timeout);
      setPunchBusy(false);
    }
  };

  const handleDutyOutFaceVerified = async (result: {
    photoDataUrl: string;
    faceDescriptor: string;
  }) => {
    if (isBrowserOffline()) {
      setFaceVerifyError(OFFLINE_REQUIRED_MESSAGE);
      return;
    }
    setPunchBusy(true);
    setFaceVerifyError(null);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch("/api/duty", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          punchType: "DUTY_OUT",
          method: "FACE_RECOGNITION",
          spNumber: punchOutSp.trim().toUpperCase(),
          faceDescriptor: result.faceDescriptor,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        const failure = classifyHttpFailure(
          res.status,
          json?.error,
          "Duty OUT failed."
        );
        setFaceVerifyError(failure.message);
        return;
      }
      setFaceModalMode(null);
      setFaceVerifyError(null);
      setPunchOutSp("");
      setPunchOutOpenInfo({ state: "idle" });
      invalidatePortalCache();
      adminDataLoadedRef.current = false;
      scheduleNoticeAfterModalClose("success", json.message);
    } catch (err) {
      const classified = await classifyNetworkFailureSmart(err, {
        timedOut: controller.signal.aborted,
      });
      setFaceVerifyError(
        classified.kind === "timeout"
          ? `${classified.message} The server may still have processed this punch. Please check your attendance before trying again.`
          : classified.message
      );
    } finally {
      window.clearTimeout(timeout);
      setPunchBusy(false);
    }
  };

  const handleLookupDutyOut = async (e: React.FormEvent) => {
    e.preventDefault();
    const sp = punchOutSp.trim().toUpperCase();
    if (!sp || punchBusy) return;
    if (isBrowserOffline()) {
      showNotice("error", OFFLINE_REQUIRED_MESSAGE);
      return;
    }
    punchOutAbortRef.current?.abort();
    const controller = new AbortController();
    punchOutAbortRef.current = controller;
    setPunchBusy(true);
    try {
      const res = await fetch(
        `/api/employees/validate?spNumber=${encodeURIComponent(sp)}`,
        { signal: controller.signal, cache: "no-store" }
      );
      const json = await res.json();
      if (controller.signal.aborted) return;
      if (!json.valid) {
        showNotice("error", json.error || "Invalid SP Number.");
        return;
      }
      if (!json.openDutyEntry) {
        const alreadyOut = json.todayDutyEntry?.dutyOutTime;
        if (alreadyOut) {
          showNotice(
            "error",
            json.todayDutyEntry.isAutoPunchOut
              ? `Duty OUT for ${json.employee.fullName} (${json.employee.spNumber}) was already auto-generated at ${alreadyOut} (AUTO PUNCH OUT).`
              : `Duplicate Duty OUT blocked: ${json.employee.fullName} (${json.employee.spNumber}) already punched OUT at ${alreadyOut}.`
          );
        } else {
          showNotice(
            "error",
            `No active open Duty IN record found for ${json.employee.fullName} (${json.employee.spNumber}). Please punch Duty IN first.`
          );
        }
        return;
      }
      const openShiftCode = String(
        json.openDutyEntry.shiftCode || ""
      ).toUpperCase();
      setPunchOutConfirm({
        spNumber: json.employee.spNumber,
        fullName: json.employee.fullName,
        department: json.employee.department || "DISPATCH",
        openShift: openShiftCode,
        openScheduledTiming:
          json.openDutyEntry.scheduledTiming ||
          getShiftTimingLabel(openShiftCode),
        openInTime: json.openDutyEntry.dutyInTime,
        openDutyDate: json.openDutyEntry.dutyDate,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      const classified = await classifyNetworkFailureSmart(err);
      showNotice("error", classified.message);
    } finally {
      if (!controller.signal.aborted) {
        setPunchBusy(false);
      }
    }
  };

  const handleConfirmDutyOut = async () => {
    if (!punchOutConfirm) return;
    if (isBrowserOffline()) {
      showNotice("error", OFFLINE_REQUIRED_MESSAGE);
      return;
    }
    setPunchBusy(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch("/api/duty", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          punchType: "DUTY_OUT",
          method: "SP_NUMBER_PUNCH",
          spNumber: punchOutConfirm.spNumber,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        const failure = classifyHttpFailure(
          res.status,
          json?.error,
          "Duty OUT failed."
        );
        showNotice("error", failure.message);
        return;
      }
      showNotice("success", json.message);
      setPunchOutConfirm(null);
      setPunchOutSp("");
      setPunchOutOpenInfo({ state: "idle" });
      invalidatePortalCache();
      adminDataLoadedRef.current = false;
    } catch (err) {
      const classified = await classifyNetworkFailureSmart(err, {
        timedOut: controller.signal.aborted,
      });
      showNotice(
        "error",
        classified.kind === "timeout"
          ? `${classified.message} The server may still have processed this punch. Please check your attendance before trying again.`
          : classified.message
      );
    } finally {
      window.clearTimeout(timeout);
      setPunchBusy(false);
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (isBrowserOffline()) {
      showNotice("error", OFFLINE_REQUIRED_MESSAGE);
      e.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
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
          invalidatePortalCache();
          void loadPersonalPortal({ force: true });
        } else {
          const failure = classifyHttpFailure(
            res.status,
            json?.error,
            "Photo upload failed."
          );
          showNotice("error", failure.message);
        }
      } catch (err) {
        const classified = await classifyNetworkFailureSmart(err);
        showNotice("error", classified.message);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleDeletePhoto = async () => {
    if (isBrowserOffline()) {
      showNotice("error", OFFLINE_REQUIRED_MESSAGE);
      return;
    }
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "DELETE_PROFILE_PHOTO" }),
      });
      const json = await res.json();
      if (res.ok) {
        showNotice("success", json.message);
        invalidatePortalCache();
        void loadPersonalPortal({ force: true });
      } else {
        const failure = classifyHttpFailure(
          res.status,
          json?.error,
          "Could not remove profile photo."
        );
        showNotice("error", failure.message);
      }
    } catch (err) {
      const classified = await classifyNetworkFailureSmart(err);
      showNotice("error", classified.message);
    }
  };

  const handleUpdatePhone = async () => {
    if (isBrowserOffline()) {
      showNotice("error", OFFLINE_REQUIRED_MESSAGE);
      return;
    }
    try {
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
        invalidatePortalCache();
        void loadPersonalPortal({ force: true });
      } else {
        const failure = classifyHttpFailure(
          res.status,
          json?.error,
          "Update failed."
        );
        showNotice("error", failure.message);
      }
    } catch (err) {
      const classified = await classifyNetworkFailureSmart(err);
      showNotice("error", classified.message);
    }
  };

  const showFloatingBottomNav =
    Boolean(session) &&
    (screen === "EMPLOYEE_PORTAL" ||
      screen === "SALARY_SLIP" ||
      screen === "ADMIN_CONSOLE" ||
      (session?.role === "ADMIN" &&
        (screen === "PUNCH" || screen === "REGISTER")));

  return (
    <div className="min-h-[100dvh] flex flex-col safe-top">
      {/* Spatial Floating Liquid Glass Top Bar */}
      <header className="sticky top-0 z-40 px-3 sm:px-6 pt-3 pb-2">
        <div className="max-w-6xl mx-auto glass-card lg-holographic-rim rounded-full px-3.5 sm:px-5 py-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setScreen("LANDING")}
            className="flex items-center gap-2.5 text-left min-w-0 cursor-pointer group"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/app-logo.png"
              alt="Duty Management System Logo"
              width={36}
              height={36}
              decoding="async"
              fetchPriority="high"
              className="w-9 h-9 rounded-xl object-cover shrink-0 shadow-md border border-white/25"
            />
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-black tracking-tight truncate text-slate-900 dark:text-white">
                DUTY MANAGEMENT SYSTEM
              </div>
              <div className="text-[10px] text-slate-600 dark:text-cyan-200/75 truncate font-medium">
                {session
                  ? `${session.role} · ${session.name} (${session.identifier})`
                  : "Spatial Workforce Operations"}
              </div>
            </div>
          </button>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label="Toggle theme"
              title={darkMode ? "Switch to Crystal Light Mode" : "Switch to Midnight Dark Mode"}
              className="w-9 h-9 lg-circle-btn flex items-center justify-center cursor-pointer"
            >
              {darkMode ? (
                <Sun className="w-4 h-4 text-amber-300 lg-icon-glow" />
              ) : (
                <Moon className="w-4 h-4 text-blue-700" />
              )}
            </button>
            {session && (
              <button
                type="button"
                onClick={handleLogout}
                className="px-3.5 h-9 rounded-full lg-btn bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-700 dark:text-rose-200 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Logout</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Global Liquid Glass Toast Notice */}
      {notice &&
        (notice.prominent ? (
          <div
            className="fixed inset-x-0 top-0 z-[200] pointer-events-none flex justify-center px-3 sm:px-6"
            style={{
              paddingTop: "calc(env(safe-area-inset-top, 0px) + 14px)",
            }}
          >
            <div
              role="alert"
              aria-live="assertive"
              className="lg-modal-enter pointer-events-auto w-full max-w-lg sm:max-w-xl rounded-3xl px-4 py-4 sm:px-6 sm:py-5 bg-gradient-to-r from-red-600/95 via-rose-600/95 to-red-700/95 backdrop-blur-xl border border-red-200/55 shadow-[0_22px_50px_-10px_rgba(220,38,38,0.68),inset_0_1.5px_0_rgba(255,255,255,0.38)] text-white flex items-center gap-3.5 sm:gap-4"
            >
              <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-white/20 border border-white/35 flex items-center justify-center shrink-0 shadow-inner">
                <AlertTriangle
                  className="w-5 h-5 sm:w-6 sm:h-6 text-white drop-shadow"
                  aria-hidden="true"
                />
              </div>
              <p className="flex-1 text-sm sm:text-base font-extrabold leading-snug tracking-tight text-white">
                {notice.text}
              </p>
              <button
                type="button"
                onClick={() => {
                  if (noticeAutoDismissTimerRef.current !== null) {
                    window.clearTimeout(noticeAutoDismissTimerRef.current);
                    noticeAutoDismissTimerRef.current = null;
                  }
                  setNotice(null);
                }}
                aria-label="Dismiss notification"
                className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : (
          <div className="sticky top-[68px] z-50 px-3 sm:px-6 pt-1">
            <div
              role="status"
              aria-live="polite"
              className={`lg-page-enter max-w-3xl mx-auto glass-card rounded-2xl px-4 py-3 text-xs font-bold flex items-center gap-2.5 border ${
                notice.type === "success"
                  ? "border-teal-400/50 text-teal-900 dark:text-teal-200 bg-teal-500/15"
                  : "border-rose-400/50 text-rose-900 dark:text-rose-200 bg-rose-500/15"
              }`}
            >
              {notice.type === "success" ? (
                <CheckCircle2 className="w-4 h-4 text-teal-500 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
              )}
              <span className="flex-1">{notice.text}</span>
            </div>
          </div>
        ))}

      {/* Main Spatial Content Stage */}
      <main
        className={`flex-1 w-full max-w-6xl mx-auto px-3 sm:px-6 py-4 ${
          showFloatingBottomNav ? "pb-28" : "pb-20"
        }`}
      >
        {/* ----------------------------------------------------------------- */}
        {/* 1. LANDING PAGE (3D Liquid Glass Spatial Hub — 4 Cards Visible)   */}
        {/* ----------------------------------------------------------------- */}
        {screen === "LANDING" && (
          <div
            className={`lg-page-enter max-w-2xl mx-auto py-1 sm:py-3 ${
              !session && !adsDismissed && loginAds.length > 0
                ? "space-y-3"
                : "min-h-[calc(100dvh-120px)] flex flex-col justify-center sm:py-4"
            }`}
          >
            {/* Flipkart-Style Large Advertisement Media Box (Duty Punch stays visible below) */}
            {authResolved &&
              !session &&
              !adsDismissed &&
              loginAds.length > 0 && (
                <LoginAdvertisementCarousel
                  ads={loginAds}
                  playbackMode={loginAdsPlaybackMode}
                  onDismiss={() => setAdsDismissed(true)}
                  maxWidthClass="max-w-2xl"
                />
              )}

            <div
              className={`text-center ${
                !session && !adsDismissed && loginAds.length > 0
                  ? "space-y-1 mb-3"
                  : "space-y-2.5 mb-5 sm:mb-7"
              }`}
            >
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-[11px] font-bold glass-card text-blue-700 dark:text-cyan-300 border border-cyan-400/35">
                <Clock className="w-3.5 h-3.5 text-cyan-500 dark:text-cyan-300" />
                <span>IST Synchronized · Enterprise Spatial Portal</span>
              </span>
              <h1 className="text-2xl sm:text-4xl font-black tracking-tight bg-gradient-to-r from-[#0b1630] via-blue-600 to-cyan-500 dark:from-white dark:via-cyan-200 dark:to-violet-300 bg-clip-text text-transparent">
                DUTY MANAGEMENT SYSTEM
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300/85 max-w-md mx-auto">
                Select a module below to punch duty, access your attendance
                portal, or register.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
              {[
                {
                  title: "DUTY PUNCH",
                  desc: "SP Number & Face Verification IN / OUT",
                  icon: Fingerprint,
                  pod: "from-blue-500 via-cyan-500 to-teal-400 shadow-cyan-500/35",
                  action: () => navigateTo("PUNCH"),
                },
                {
                  title: "EMPLOYEE LOGIN",
                  desc: "Attendance calendar, shifts & safety pass",
                  icon: UserCheck,
                  pod: "from-violet-600 via-indigo-500 to-blue-500 shadow-violet-500/35",
                  action: () =>
                    session?.role === "EMPLOYEE"
                      ? navigateTo("EMPLOYEE_PORTAL")
                      : navigateTo("EMPLOYEE_LOGIN"),
                },
                {
                  title: "ADMIN LOGIN",
                  desc: "Approvals, roster, reports & master data",
                  icon: Shield,
                  pod: "from-[#0b1630] via-blue-700 to-violet-600 shadow-blue-700/40",
                  action: () =>
                    session?.role === "ADMIN"
                      ? navigateTo("ADMIN_CONSOLE")
                      : navigateTo("ADMIN_LOGIN"),
                },
                {
                  title: "REGISTER",
                  desc: "New employee SP verification & face setup",
                  icon: UserPlus,
                  pod: "from-teal-500 via-cyan-500 to-blue-500 shadow-teal-500/35",
                  action: () => navigateTo("REGISTER"),
                },
              ].map((card) => {
                const Icon = card.icon;
                return (
                  <LiquidGlassCard
                    key={card.title}
                    interactive
                    holographic
                    tilt
                    className="rounded-3xl"
                  >
                    <button
                      type="button"
                      onClick={card.action}
                      className="w-full p-4 sm:p-5 text-left flex items-center gap-3.5 sm:gap-4 cursor-pointer group"
                    >
                      <div
                        className={`w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-gradient-to-br ${card.pod} text-white flex items-center justify-center shadow-lg border border-white/30 shrink-0 transition-transform duration-300 group-hover:scale-105`}
                      >
                        <Icon className="w-6 h-6 lg-icon-glow" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm sm:text-base font-black tracking-tight text-slate-900 dark:text-white flex items-center justify-between gap-1">
                          <span className="truncate">{card.title}</span>
                          <ChevronRight className="w-4 h-4 text-slate-400 dark:text-cyan-300/70 group-hover:translate-x-0.5 transition-transform shrink-0" />
                        </div>
                        <div className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-300/80 leading-snug mt-0.5">
                          {card.desc}
                        </div>
                      </div>
                    </button>
                  </LiquidGlassCard>
                );
              })}
            </div>

            {/* Subtle 3D Liquid Glass Utility Bar: Customer Support & Share This App */}
            <div className="mt-5 sm:mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <a
                href={CUSTOMER_SUPPORT_MAILTO}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full lg-btn-glass text-xs font-bold text-slate-700 dark:text-slate-100 hover:text-blue-600 dark:hover:text-cyan-300 transition cursor-pointer"
              >
                <Headphones className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-300" />
                <span>Customer Support</span>
              </a>
              <button
                type="button"
                onClick={() => void handleShareApp()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full lg-btn-glass text-xs font-bold text-slate-700 dark:text-slate-100 hover:text-blue-600 dark:hover:text-cyan-300 transition cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-300" />
                <span>Share This App</span>
              </button>
            </div>
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* 2. DUTY PUNCH SCREEN (SP Number + Face Verification for IN & OUT) */}
        {/* ----------------------------------------------------------------- */}
        {screen === "PUNCH" && (
          <div className="lg-page-enter max-w-lg mx-auto space-y-4">
            <button
              type="button"
              onClick={() => setScreen("LANDING")}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full lg-btn-glass text-xs font-bold text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-cyan-300 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Home
            </button>

            <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-7 space-y-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg sm:text-xl font-black tracking-tight">
                    Duty Punch Station
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-300/80">
                    Choose SP Number verification or Camera Face Scan for Duty IN
                    and Duty OUT
                  </p>
                </div>
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-500 to-cyan-400 text-white flex items-center justify-center shadow-lg border border-white/30 shrink-0">
                  <Fingerprint className="w-5 h-5 lg-icon-glow" />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 p-1.5 rounded-2xl lg-subpanel">
                <button
                  type="button"
                  onClick={() => setPunchTab("IN")}
                  className={`py-2.5 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                    punchTab === "IN"
                      ? "lg-btn lg-btn-electric text-white"
                      : "text-slate-600 dark:text-slate-300 hover:bg-white/30 dark:hover:bg-white/5"
                  }`}
                >
                  DUTY IN
                </button>
                <button
                  type="button"
                  onClick={() => setPunchTab("OUT")}
                  className={`py-2.5 rounded-xl text-xs font-extrabold transition cursor-pointer ${
                    punchTab === "OUT"
                      ? "lg-btn lg-btn-teal text-white"
                      : "text-slate-600 dark:text-slate-300 hover:bg-white/30 dark:hover:bg-white/5"
                  }`}
                >
                  DUTY OUT
                </button>
              </div>

              {punchTab === "IN" ? (
                <div className="space-y-4">
                  {/* Mandatory Shift Selection for Duty IN ONLY */}
                  <div className="p-4 rounded-2xl lg-subpanel space-y-2 border border-blue-400/25">
                    <label
                      htmlFor="duty-in-shift-select"
                      className="text-[11px] font-black uppercase tracking-wider text-blue-700 dark:text-cyan-300 flex items-center gap-1.5"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>Select Shift (Required for Duty IN) *</span>
                    </label>
                    <select
                      id="duty-in-shift-select"
                      required
                      value={punchInShift}
                      onChange={(e) =>
                        setPunchInShift(e.target.value as "" | DutyInShiftCode)
                      }
                      className="w-full rounded-2xl px-4 py-3 text-sm font-bold lg-input text-slate-900 dark:text-white"
                    >
                      <option value="">-- Choose Your Shift --</option>
                      {DUTY_IN_SHIFT_OPTIONS.map((shift) => (
                        <option key={shift.code} value={shift.code}>
                          {shift.label}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {punchInShift === "OFF"
                        ? "Off Day selected — saves today as an Off Day (no Duty OUT required)."
                        : "Select Shift A, B, C, G, or Off Day before confirming via SP Number or Camera."}
                    </p>
                  </div>

                  {/* Option 1: Enter SP Number */}
                  <form
                    onSubmit={handleLookupDutyIn}
                    className="p-4 rounded-2xl lg-subpanel space-y-3"
                  >
                    <div className="text-[11px] font-black uppercase tracking-wider text-blue-700 dark:text-cyan-300">
                      Option 1 · Enter SP Number
                    </div>
                    <input
                      type="text"
                      required
                      value={punchInSp}
                      onChange={(e) => setPunchInSp(e.target.value.toUpperCase())}
                      placeholder="ENTER SP NUMBER (AUTO-UPPERCASE)"
                      className="w-full rounded-2xl px-4 py-3 text-sm font-mono uppercase lg-input text-slate-900 dark:text-white placeholder:text-slate-400"
                    />
                    <button
                      type="submit"
                      disabled={punchBusy || !punchInSp.trim() || !punchInShift}
                      className="w-full py-3 rounded-2xl lg-btn lg-btn-electric font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      {punchBusy ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Verifying SP Number...</span>
                        </>
                      ) : (
                        <span>
                          {punchInShift === "OFF"
                            ? "Submit SP Number & Confirm Off Day"
                            : "Submit SP Number & Punch IN"}
                        </span>
                      )}
                    </button>
                  </form>

                  <div className="flex items-center gap-3 text-[10px] font-extrabold uppercase tracking-widest text-slate-400">
                    <span className="flex-1 h-px bg-slate-300/60 dark:bg-white/15" />
                    <span>OR</span>
                    <span className="flex-1 h-px bg-slate-300/60 dark:bg-white/15" />
                  </div>

                  {/* Option 2: Open Camera & Punch IN */}
                  <div className="p-4 rounded-2xl lg-subpanel space-y-2.5">
                    <div className="text-[11px] font-black uppercase tracking-wider text-cyan-700 dark:text-cyan-300">
                      Option 2 · Face Verification
                    </div>
                    <button
                      type="button"
                      disabled={punchBusy || !punchInShift}
                      onClick={() => {
                        if (!punchInShift) {
                          showNotice(
                            "error",
                            "Please select a shift (Shift A, Shift B, Shift C, Shift G, or Off Day) before opening the camera."
                          );
                          return;
                        }
                        setFaceVerifyError(null);
                        setFaceModalMode("DUTY_IN");
                      }}
                      className="w-full py-3.5 rounded-2xl lg-btn lg-btn-electric font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      <ScanFace className="w-5 h-5 lg-icon-glow" />
                      <span>
                        {punchInShift === "OFF"
                          ? "Open Camera & Mark Off Day"
                          : "Open Camera & Punch IN"}
                      </span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Locked Shift Display for Duty OUT (No 4-shift selector) */}
                  <div className="p-3.5 rounded-2xl lg-subpanel border border-teal-400/25 space-y-1.5">
                    <div className="text-[11px] font-black uppercase tracking-wider text-teal-700 dark:text-teal-300 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5" />
                      <span>Active Duty Shift (Locked from Duty IN)</span>
                    </div>
                    {punchOutOpenInfo.state === "checking" ? (
                      <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-500" />
                        <span>Checking active Duty IN shift...</span>
                      </div>
                    ) : punchOutOpenInfo.state === "open" ? (
                      <div className="rounded-xl px-3 py-2 bg-teal-500/15 border border-teal-400/40 text-xs text-teal-900 dark:text-teal-100 flex flex-wrap items-center justify-between gap-2">
                        <span className="font-extrabold">
                          Shift {punchOutOpenInfo.shiftCode} (
                          {punchOutOpenInfo.scheduledTiming})
                        </span>
                        <span className="font-mono text-[11px] font-bold opacity-90">
                          IN: {punchOutOpenInfo.dutyInTime}
                        </span>
                      </div>
                    ) : punchOutOpenInfo.state === "none" ? (
                      <div className="rounded-xl px-3 py-2 bg-amber-500/15 border border-amber-400/40 text-xs font-bold text-amber-900 dark:text-amber-200">
                        {punchOutOpenInfo.fullName} ({punchOutOpenInfo.spNumber}
                        ): {punchOutOpenInfo.message}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Your shift is automatically loaded from your open Duty
                        IN record and cannot be changed during Duty OUT.
                      </p>
                    )}
                  </div>

                  {/* Option 1: Enter SP Number */}
                  <form
                    onSubmit={handleLookupDutyOut}
                    className="p-4 rounded-2xl lg-subpanel space-y-3"
                  >
                    <div className="text-[11px] font-black uppercase tracking-wider text-teal-700 dark:text-teal-300">
                      Option 1 · Enter SP Number
                    </div>
                    <input
                      type="text"
                      required
                      value={punchOutSp}
                      onChange={(e) => setPunchOutSp(e.target.value.toUpperCase())}
                      placeholder="ENTER SP NUMBER (AUTO-UPPERCASE)"
                      className="w-full rounded-2xl px-4 py-3 text-sm font-mono uppercase lg-input text-slate-900 dark:text-white placeholder:text-slate-400"
                    />
                    <button
                      type="submit"
                      disabled={punchBusy || !punchOutSp.trim()}
                      className="w-full py-3 rounded-2xl lg-btn lg-btn-teal font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      {punchBusy ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Verifying SP Number...</span>
                        </>
                      ) : (
                        <span>Submit SP Number &amp; Punch OUT</span>
                      )}
                    </button>
                  </form>

                  <div className="flex items-center gap-3 text-[10px] font-extrabold uppercase tracking-widest text-slate-400">
                    <span className="flex-1 h-px bg-slate-300/60 dark:bg-white/15" />
                    <span>OR</span>
                    <span className="flex-1 h-px bg-slate-300/60 dark:bg-white/15" />
                  </div>

                  {/* Option 2: Open Camera & Punch OUT */}
                  <div className="p-4 rounded-2xl lg-subpanel space-y-2.5">
                    <div className="text-[11px] font-black uppercase tracking-wider text-teal-700 dark:text-teal-300">
                      Option 2 · Face Verification
                    </div>
                    <button
                      type="button"
                      disabled={punchBusy}
                      onClick={() => {
                        setFaceVerifyError(null);
                        setFaceModalMode("DUTY_OUT");
                      }}
                      className="w-full py-3.5 rounded-2xl lg-btn lg-btn-teal font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      <ScanFace className="w-5 h-5 lg-icon-glow" />
                      <span>Open Camera &amp; Punch OUT</span>
                    </button>
                  </div>
                </div>
              )}
            </LiquidGlassCard>
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* 3. PUBLIC EMPLOYEE REGISTRATION SCREEN                            */}
        {/* ----------------------------------------------------------------- */}
        {screen === "REGISTER" && (
          <div className="lg-page-enter max-w-lg mx-auto space-y-4">
            <button
              type="button"
              onClick={() => setScreen("LANDING")}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full lg-btn-glass text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Home
            </button>

            <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-7 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg sm:text-xl font-black tracking-tight">
                    Employee Registration
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-300/80">
                    Verify your authorized SP Number and enroll your face profile.
                  </p>
                </div>
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-teal-500 to-cyan-500 text-white flex items-center justify-center shadow-lg border border-white/30 shrink-0">
                  <UserPlus className="w-5 h-5" />
                </div>
              </div>

              {regSuccessMsg && (
                <div className="p-4 rounded-2xl bg-emerald-500/15 border border-emerald-400/45 text-emerald-900 dark:text-emerald-200 text-xs font-bold flex items-start gap-2.5">
                  <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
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
                    className="w-full rounded-2xl px-4 py-2.5 text-sm font-mono uppercase lg-input text-slate-900 dark:text-white"
                  />
                  {regValidation.state === "checking" && (
                    <div className="mt-2 p-2.5 rounded-xl bg-blue-500/12 border border-blue-400/35 text-blue-800 dark:text-cyan-200 text-xs font-bold flex items-center gap-2">
                      <Loader2 className="w-4 h-4 text-blue-500 dark:text-cyan-300 animate-spin shrink-0" />
                      <span>Validating SP Number...</span>
                    </div>
                  )}
                  {regValidation.state === "valid" && (
                    <div className="mt-2 p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-400/45 text-emerald-900 dark:text-emerald-200 text-xs font-bold flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>
                        Verified: {regValidation.employeeName} (
                        {regValidation.department || "DISPATCH"})
                      </span>
                    </div>
                  )}
                  {regValidation.state === "invalid" && (
                    <div className="mt-2 p-2.5 rounded-xl bg-rose-500/15 border border-rose-400/45 text-rose-800 dark:text-rose-200 text-xs font-bold flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                      <span>{regValidation.error}</span>
                    </div>
                  )}
                </div>

                <div>
                  <label className="text-xs font-bold mb-1 block">
                    Skill Matrix *
                  </label>
                  <select
                    required
                    value={regForm.skillMatrix}
                    onChange={(e) =>
                      setRegForm({ ...regForm, skillMatrix: e.target.value })
                    }
                    className="w-full rounded-2xl px-4 py-2.5 text-sm font-bold lg-input text-slate-900 dark:text-white"
                  >
                    <option value="">Select Skill Matrix</option>
                    <option value="SKILLED">SKILLED</option>
                    <option value="SEMISKILLED">SEMISKILLED</option>
                    <option value="UNSKILLED">UNSKILLED</option>
                  </select>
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
                    className="w-full rounded-2xl px-4 py-2.5 text-sm lg-input text-slate-900 dark:text-white"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3">
                  <div>
                    <label className="text-xs font-bold mb-1 block">
                      Password *
                    </label>
                    <PasswordInput
                      required
                      minLength={6}
                      inputSize="medium"
                      autoComplete="new-password"
                      value={regForm.password}
                      onChange={(e) =>
                        setRegForm({ ...regForm, password: e.target.value })
                      }
                      placeholder="Min 6 characters"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold mb-1 block">
                      Confirm Password *
                    </label>
                    <PasswordInput
                      required
                      minLength={6}
                      inputSize="medium"
                      autoComplete="new-password"
                      value={regForm.confirmPassword}
                      onChange={(e) =>
                        setRegForm({
                          ...regForm,
                          confirmPassword: e.target.value,
                        })
                      }
                      placeholder="Repeat password"
                    />
                  </div>
                </div>

                {/* Mandatory Face Capture (Strict separation from DP) */}
                <div className="p-4 rounded-2xl lg-subpanel flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {regForm.facePhotoData ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={regForm.facePhotoData}
                        alt="Captured face"
                        className="w-12 h-12 rounded-2xl object-cover border-2 border-teal-400 shadow shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-2xl bg-cyan-500/15 border border-cyan-400/35 text-cyan-600 dark:text-cyan-300 flex items-center justify-center shrink-0">
                        <Camera className="w-5 h-5" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold">
                        {regForm.facePhotoData
                          ? "Face Reference Captured"
                          : "Face Capture Required *"}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        Face verification only (separate from Profile Photo)
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFaceVerifyError(null);
                      setFaceModalMode("REGISTER");
                    }}
                    className="px-4 py-2 rounded-xl lg-btn lg-btn-electric text-xs font-bold shrink-0 cursor-pointer"
                  >
                    {regForm.facePhotoData ? "Retake" : "Capture"}
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={
                    regValidation.state !== "valid" ||
                    !regForm.skillMatrix ||
                    !regForm.facePhotoData
                  }
                  className="w-full py-3.5 rounded-2xl lg-btn lg-btn-teal font-extrabold text-sm cursor-pointer disabled:opacity-45"
                >
                  Complete Registration
                </button>
              </form>
            </LiquidGlassCard>
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* 4. EMPLOYEE LOGIN & FORGOT PASSWORD                               */}
        {/* ----------------------------------------------------------------- */}
        {screen === "EMPLOYEE_LOGIN" && (
          <div className="lg-page-enter max-w-md mx-auto space-y-4">
            <button
              type="button"
              onClick={() => setScreen("LANDING")}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full lg-btn-glass text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Home
            </button>

            {authResolved &&
              !session &&
              !adsDismissed &&
              loginAds.length > 0 && (
                <LoginAdvertisementCarousel
                  ads={loginAds}
                  playbackMode={loginAdsPlaybackMode}
                  onDismiss={() => setAdsDismissed(true)}
                  maxWidthClass="max-w-md"
                />
              )}

            <LiquidGlassCard className="rounded-[2rem] p-6 sm:p-7 space-y-5">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-violet-600 via-indigo-500 to-blue-500 text-white flex items-center justify-center shadow-lg border border-white/30">
                  <LogIn className="w-5 h-5 lg-icon-glow" />
                </div>
                <div>
                  <h2 className="text-lg font-black tracking-tight">
                    {forgotMode ? "Reset Password" : "Employee Login"}
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-300/80">
                    {forgotMode
                      ? "Verify SP Number and registered phone"
                      : "Sign in with your SP Number and password"}
                  </p>
                </div>
              </div>

              {!forgotMode ? (
                <div className="space-y-3.5">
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
                      className="w-full rounded-2xl px-4 py-3 text-sm font-mono uppercase lg-input text-slate-900 dark:text-white"
                    />
                    <PasswordInput
                      required
                      autoComplete="current-password"
                      value={empLogin.password}
                      onChange={(e) =>
                        setEmpLogin({ ...empLogin, password: e.target.value })
                      }
                      placeholder="Password"
                    />
                    <button
                      type="submit"
                      className="w-full py-3.5 rounded-2xl lg-btn lg-btn-violet font-extrabold text-sm cursor-pointer"
                    >
                      Sign In
                    </button>
                  </form>
                  <button
                    type="button"
                    onClick={() => setForgotMode(true)}
                    className="w-full text-xs font-bold text-blue-600 dark:text-cyan-300 hover:underline cursor-pointer"
                  >
                    Forgot Password?
                  </button>
                  <div className="pt-3 border-t border-slate-200/60 dark:border-white/10 text-center">
                    <a
                      href={CUSTOMER_SUPPORT_MAILTO}
                      className="inline-flex items-center justify-center gap-1.5 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-cyan-300 transition"
                    >
                      <Headphones className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-300" />
                      <span>Need help? Contact Customer Support</span>
                    </a>
                  </div>
                </div>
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
                    className="w-full rounded-2xl px-4 py-3 text-sm font-mono uppercase lg-input text-slate-900 dark:text-white"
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
                    className="w-full rounded-2xl px-4 py-3 text-sm lg-input text-slate-900 dark:text-white"
                  />
                  <PasswordInput
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={forgotForm.newPassword}
                    onChange={(e) =>
                      setForgotForm({
                        ...forgotForm,
                        newPassword: e.target.value,
                      })
                    }
                    placeholder="New Password (min 6 chars)"
                  />
                  <button
                    type="submit"
                    className="w-full py-3.5 rounded-2xl lg-btn lg-btn-electric font-bold text-sm cursor-pointer"
                  >
                    Reset Password
                  </button>
                  <button
                    type="button"
                    onClick={() => setForgotMode(false)}
                    className="w-full text-xs font-bold text-slate-500 dark:text-slate-400 cursor-pointer"
                  >
                    Back to Login
                  </button>
                </form>
              )}
            </LiquidGlassCard>
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* 5. ADMIN LOGIN & SECURE PASSWORD RESET                            */}
        {/* ----------------------------------------------------------------- */}
        {screen === "ADMIN_LOGIN" && (
          <div className="lg-page-enter max-w-md mx-auto space-y-4">
            <button
              type="button"
              onClick={() => {
                setAdminForgotMode(false);
                setAdminResetSentMsg(null);
                setAdminResetError(null);
                setScreen("LANDING");
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full lg-btn-glass text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Home
            </button>

            {authResolved &&
              !session &&
              !adsDismissed &&
              loginAds.length > 0 && (
                <LoginAdvertisementCarousel
                  ads={loginAds}
                  playbackMode={loginAdsPlaybackMode}
                  onDismiss={() => setAdsDismissed(true)}
                  maxWidthClass="max-w-md"
                />
              )}

            <LiquidGlassCard className="rounded-[2rem] p-6 sm:p-7 space-y-5">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#0b1630] via-blue-700 to-violet-600 text-white flex items-center justify-center shadow-lg border border-cyan-300/35">
                  {adminForgotMode ? (
                    <Mail className="w-5 h-5 lg-icon-glow" />
                  ) : (
                    <Shield className="w-5 h-5 lg-icon-glow" />
                  )}
                </div>
                <div>
                  <h2 className="text-lg font-black tracking-tight">
                    {adminForgotMode
                      ? "Admin Password Reset"
                      : "Administrator Login"}
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-300/80">
                    {adminForgotMode
                      ? "Enter your registered Admin email to receive a reset link"
                      : "Authorized duty controllers only"}
                  </p>
                </div>
              </div>

              {!adminForgotMode ? (
                <div className="space-y-3.5">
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
                      className="w-full rounded-2xl px-4 py-3 text-sm font-mono uppercase lg-input text-slate-900 dark:text-white"
                    />
                    <PasswordInput
                      required
                      autoComplete="current-password"
                      value={adminLogin.password}
                      onChange={(e) =>
                        setAdminLogin({
                          ...adminLogin,
                          password: e.target.value,
                        })
                      }
                      placeholder="Admin Password"
                    />
                    <button
                      type="submit"
                      className="w-full py-3.5 rounded-2xl lg-btn lg-btn-navy font-extrabold text-sm cursor-pointer"
                    >
                      Sign In as Administrator
                    </button>
                  </form>
                  <button
                    type="button"
                    onClick={() => {
                      setAdminResetSentMsg(null);
                      setAdminResetError(null);
                      setAdminForgotMode(true);
                    }}
                    className="w-full text-xs font-bold text-blue-600 dark:text-cyan-300 hover:underline cursor-pointer"
                  >
                    Forgot Password?
                  </button>
                  <div className="pt-3 border-t border-slate-200/60 dark:border-white/10 text-center">
                    <a
                      href={CUSTOMER_SUPPORT_MAILTO}
                      className="inline-flex items-center justify-center gap-1.5 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-cyan-300 transition"
                    >
                      <Headphones className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-300" />
                      <span>Need help? Contact Customer Support</span>
                    </a>
                  </div>
                </div>
              ) : (
                <div className="space-y-3.5">
                  {adminResetError && (
                    <div className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-400/45 text-rose-800 dark:text-rose-200 text-xs font-bold flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                      <span>{adminResetError}</span>
                    </div>
                  )}
                  {adminResetSentMsg && (
                    <div className="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-400/45 text-emerald-900 dark:text-emerald-200 text-xs font-bold flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                      <span>{adminResetSentMsg}</span>
                    </div>
                  )}
                  <form
                    onSubmit={handleAdminForgotSubmit}
                    noValidate
                    className="space-y-3.5"
                  >
                    <input
                      type="email"
                      autoComplete="email"
                      value={adminResetEmail}
                      onChange={(e) => {
                        setAdminResetEmail(e.target.value);
                        if (adminResetError) setAdminResetError(null);
                      }}
                      placeholder="Registered Admin Email Address"
                      className="w-full rounded-2xl px-4 py-3 text-sm lg-input text-slate-900 dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={adminResetBusy}
                      className="w-full py-3.5 rounded-2xl lg-btn lg-btn-electric font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      {adminResetBusy ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Sending Reset Link...</span>
                        </>
                      ) : (
                        <span>Send Reset Link</span>
                      )}
                    </button>
                  </form>
                  <button
                    type="button"
                    onClick={() => {
                      setAdminForgotMode(false);
                      setAdminResetSentMsg(null);
                      setAdminResetError(null);
                    }}
                    className="w-full text-xs font-bold text-slate-500 dark:text-slate-400 hover:underline cursor-pointer"
                  >
                    Back to Admin Login
                  </button>
                </div>
              )}
            </LiquidGlassCard>
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* 6. EMPLOYEE PERSONAL DASHBOARD (Compact One-Screen Mobile Fit)    */}
        {/* ----------------------------------------------------------------- */}
        {screen === "EMPLOYEE_PORTAL" && (
          <div className="lg-page-enter space-y-2.5 sm:space-y-3">
            {portalNotLinked ? (
              <LiquidGlassCard className="rounded-[2rem] p-8 text-center max-w-lg mx-auto space-y-3">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/15 border border-amber-400/40 flex items-center justify-center">
                  <AlertCircle className="w-7 h-7 text-amber-400" />
                </div>
                <h3 className="text-base font-extrabold">
                  Personal Employee Profile Not Linked
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300/85">
                  Your administrator account ({session?.identifier}) is not yet
                  linked to an employee SP Number. Link your own SP Number in
                  the Admin Console Overview to view your personal attendance
                  dashboard.
                </p>
                <button
                  type="button"
                  onClick={() => setScreen("ADMIN_CONSOLE")}
                  className="px-5 py-2.5 rounded-2xl lg-btn lg-btn-electric text-xs font-extrabold cursor-pointer"
                >
                  Open Admin Console
                </button>
              </LiquidGlassCard>
            ) : portalData?.employee ? (
              <>
                {/* Compact Spatial Employee Profile Glass Card */}
                <LiquidGlassCard className="rounded-3xl p-3 sm:p-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="relative shrink-0">
                      {portalData.employee.profilePhotoUrl ? (
                        <>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={portalData.employee.profilePhotoUrl}
                            alt={portalData.employee.fullName}
                            className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl object-cover border-2 border-cyan-400/75 shadow-lg"
                          />
                          <button
                            type="button"
                            onClick={() => void handleDeletePhoto()}
                            title="Remove Profile Photo (DP)"
                            aria-label="Remove Profile Photo"
                            className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-500/90 hover:bg-rose-600 text-white border border-white/60 flex items-center justify-center shadow cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </>
                      ) : (
                        <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-br from-blue-600 via-cyan-500 to-teal-400 text-white font-black text-lg flex items-center justify-center border-2 border-cyan-300/75 shadow-lg select-none">
                          {getInitials(portalData.employee.fullName)}
                        </div>
                      )}
                      <label
                        title="Upload or Replace Profile Photo (DP)"
                        className="absolute -bottom-1 -right-1 w-6 h-6 sm:w-7 sm:h-7 rounded-full lg-btn lg-btn-electric flex items-center justify-center cursor-pointer"
                      >
                        <Camera className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handlePhotoUpload}
                          className="hidden"
                        />
                      </label>
                    </div>
                    <div className="min-w-0 space-y-1 flex-1">
                      <h2 className="text-sm sm:text-lg font-black tracking-tight truncate leading-tight">
                        {portalData.employee.fullName}
                      </h2>
                      <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 text-[10px] sm:text-xs">
                        <span className="px-1.5 sm:px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-cyan-700 dark:text-cyan-300 font-mono font-bold">
                          {portalData.employee.spNumber}
                        </span>
                        <span
                          className={`inline-flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-2 py-0.5 rounded-full font-extrabold border ${
                            !portalData.employee.skillMatrix ||
                            portalData.employee.skillMatrix === "UNVERIFIED"
                              ? "bg-amber-500/18 border-amber-400/50 text-amber-800 dark:text-amber-200"
                              : "bg-violet-500/15 border-violet-400/35 text-violet-700 dark:text-violet-300"
                          }`}
                        >
                          <Award className="w-2.5 h-2.5 shrink-0" />
                          {portalData.employee.skillMatrix || "UNVERIFIED"}
                        </span>
                        <button
                          type="button"
                          data-testid="profile-details-btn"
                          onClick={() => void handleOpenProfileDetails()}
                          className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-0.5 rounded-full lg-btn lg-btn-electric text-[9px] sm:text-[10.5px] font-extrabold tracking-tight sm:tracking-wide cursor-pointer whitespace-nowrap"
                        >
                          <UserCheck className="hidden sm:inline-block w-3 h-3 shrink-0" />
                          <span>PROFILE DETAILS</span>
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] sm:text-[11px] text-slate-600 dark:text-slate-300/85">
                        <span className="inline-flex items-center gap-1 font-bold">
                          <Building2 className="w-3 h-3 text-violet-400" />
                          {portalData.employee.department || "DISPATCH"}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Phone className="w-3 h-3 text-teal-400" />
                          {editingPhone ? (
                            <span className="inline-flex items-center gap-1">
                              <input
                                type="tel"
                                value={phoneDraft}
                                onChange={(e) => setPhoneDraft(e.target.value)}
                                className="w-24 px-1.5 py-0.5 rounded-lg lg-input text-[11px]"
                              />
                              <button
                                type="button"
                                onClick={handleUpdatePhone}
                                className="text-teal-500 font-extrabold cursor-pointer"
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
                                  className="text-blue-600 dark:text-cyan-300 font-bold ml-0.5 cursor-pointer"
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

                  {/* Side-by-side VIEW SAFETY PASS + small CALCULATE SALARY buttons */}
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleOpenSafetyPass()}
                      className="flex-1 sm:flex-initial px-3 py-2 rounded-xl lg-btn lg-btn-teal text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 lg-icon-glow" />
                      <span>VIEW SAFETY PASS</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateTo("SALARY_SLIP")}
                      className="flex-1 sm:flex-initial px-3 py-2 rounded-xl lg-btn lg-btn-electric text-[11px] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Calculator className="w-3.5 h-3.5 lg-icon-glow" />
                      <span>CALCULATE SALARY</span>
                    </button>
                  </div>
                </LiquidGlassCard>

                {/* Duty Summary: 7 Compact Boxes in EXACTLY Two Rows (4 + 3) */}
                <div className="space-y-1.5">
                  <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
                    {[
                      {
                        label: "Total Duty Days",
                        val: portalData.summary.totalDuty,
                        cls: "lg-btn lg-btn-electric text-white",
                      },
                      {
                        label: "Shift A",
                        val: portalData.summary.aShiftTotal,
                        cls: "glass-card lg-holographic-rim",
                      },
                      {
                        label: "Shift B",
                        val: portalData.summary.bShiftTotal,
                        cls: "glass-card lg-holographic-rim",
                      },
                      {
                        label: "Shift C",
                        val: portalData.summary.cShiftTotal,
                        cls: "glass-card lg-holographic-rim",
                      },
                    ].map((s) => (
                      <div
                        key={s.label}
                        className={`rounded-xl px-2 py-1.5 sm:px-3 sm:py-2 ${s.cls}`}
                      >
                        <div className="text-[8.5px] sm:text-[10px] font-bold uppercase tracking-wider opacity-85 truncate">
                          {s.label}
                        </div>
                        <div className="text-base sm:text-xl font-black leading-tight mt-0.5">
                          {s.val}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                    {[
                      {
                        label: "Shift G",
                        val: portalData.summary.gShiftTotal,
                        cls: "glass-card lg-holographic-rim",
                      },
                      {
                        label: "Total Off Days",
                        val: portalData.summary.totalOffDays,
                        cls: "glass-card bg-red-500/15 border-red-400/50 text-red-700 dark:text-red-300",
                      },
                      {
                        label: "Total Leave Days",
                        val: portalData.summary.totalLeaves,
                        cls: "glass-card bg-amber-500/15 border-amber-400/50 text-amber-800 dark:text-amber-300",
                      },
                    ].map((s) => (
                      <div
                        key={s.label}
                        className={`rounded-xl px-2.5 py-1.5 sm:px-3 sm:py-2 ${s.cls}`}
                      >
                        <div className="text-[8.5px] sm:text-[10px] font-bold uppercase tracking-wider opacity-85 truncate">
                          {s.label}
                        </div>
                        <div className="text-base sm:text-xl font-black leading-tight mt-0.5">
                          {s.val}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Compact Attendance Calendar Spatial Card */}
                <LiquidGlassCard className="rounded-3xl p-2.5 sm:p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-cyan-400 lg-icon-glow" />
                      <h3 className="text-xs sm:text-sm font-extrabold">
                        Attendance Calendar
                      </h3>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={calMonth}
                        onChange={(e) => setCalMonth(e.target.value)}
                        className="rounded-xl px-2.5 py-1 text-[11px] font-semibold lg-input text-slate-900 dark:text-white"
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
                        className="rounded-xl px-2.5 py-1 text-[11px] font-semibold lg-input text-slate-900 dark:text-white"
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
                      compact
                      todayDate={
                        portalData.todayDateIst || now.toISOString().slice(0, 10)
                      }
                    />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-white/15 text-[10px] uppercase text-slate-500 dark:text-slate-400">
                            <th className="py-2 pr-3">Date</th>
                            <th className="py-2 pr-3">Shift</th>
                            <th className="py-2 pr-3">IN</th>
                            <th className="py-2 pr-3">OUT</th>
                            <th className="py-2">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/40 dark:divide-white/10">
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
                                {r.shiftCode === "OFF" ||
                                r.shiftCode === "LEAVE" ? (
                                  <span>{r.dutyOutTime || "--"}</span>
                                ) : r.isDutyOutPending ||
                                  !r.dutyOutTime ||
                                  r.dutyOutTime.trim().toUpperCase() ===
                                    "PENDING" ? (
                                  <span className="font-extrabold text-red-600 dark:text-red-400">
                                    PENDING
                                  </span>
                                ) : r.isAutoPunchOut ? (
                                  <span>
                                    {r.dutyOutTime}{" "}
                                    <span className="ml-0.5 px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-800 dark:text-cyan-200 text-[9px] font-extrabold">
                                      AUTO
                                    </span>
                                  </span>
                                ) : (
                                  <span>{r.dutyOutTime}</span>
                                )}
                              </td>
                              <td className="py-2">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                                    r.shiftCode === "OFF"
                                      ? "bg-red-600 text-white"
                                      : r.shiftCode === "LEAVE"
                                        ? "bg-amber-500 text-slate-950"
                                        : r.approvalStatus === "PENDING"
                                          ? "bg-amber-400/25 text-amber-800 dark:text-amber-200 border border-amber-400/45"
                                          : "bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 border border-emerald-400/40"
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
                </LiquidGlassCard>

                {passModalOpen && (
                  <SafetyPassModal
                    isOpen={passModalOpen}
                    onClose={() => setPassModalOpen(false)}
                    employeeName={portalData.employee.fullName}
                    spNumber={portalData.employee.spNumber}
                    safetyPass={portalData.safetyPass}
                    loading={passImageLoading}
                    downloadUrl={
                      session?.role === "ADMIN"
                        ? "/api/safety-pass?self=1&download=1"
                        : "/api/safety-pass?download=1"
                    }
                    onRefresh={handleOpenSafetyPass}
                  />
                )}

                {profileDetailsOpen && (
                  <EmployeeProfileDetailsModal
                    isOpen={profileDetailsOpen}
                    onClose={() => setProfileDetailsOpen(false)}
                    profile={
                      profileDetailsData || {
                        spNumber: portalData.employee.spNumber,
                        fullName: portalData.employee.fullName,
                        phoneNumber: portalData.employee.phoneNumber,
                        department: portalData.employee.department,
                        designation: portalData.employee.designation,
                        skillMatrix: portalData.employee.skillMatrix,
                        profilePhotoUrl: portalData.employee.profilePhotoUrl,
                        dob: null,
                        doj: null,
                        jntvtiResult: null,
                      }
                    }
                    loading={profileDetailsLoading}
                    error={profileDetailsError}
                    onRefresh={handleOpenProfileDetails}
                  />
                )}
              </>
            ) : (
              <LiquidGlassCard className="rounded-3xl p-8 text-center text-sm text-slate-500 dark:text-slate-300">
                Loading your attendance portal...
              </LiquidGlassCard>
            )}
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* 6B. EMPLOYEE SALARY SLIP SCREEN                                   */}
        {/* ----------------------------------------------------------------- */}
        {screen === "SALARY_SLIP" && session && (
          <SalarySlipScreen
            onBack={() => setScreen("EMPLOYEE_PORTAL")}
            onNotice={showNotice}
          />
        )}

        {/* ----------------------------------------------------------------- */}
        {/* 7. ADMIN MANAGEMENT CONSOLE                                       */}
        {/* ----------------------------------------------------------------- */}
        {screen === "ADMIN_CONSOLE" && session?.role === "ADMIN" && (
          <div className="lg-page-enter">
            <AdminConsole
              data={adminData}
              loading={adminLoading}
              onRefresh={() => loadAdminDashboard(true)}
              onNotice={showNotice}
              deepLinkRequest={pendingApprovalDeepLink}
              onConsumeDeepLink={() => {
                clearPendingApprovalDeepLink();
                setPendingApprovalDeepLink(null);
              }}
            />
          </div>
        )}
      </main>

      {/* visionOS Floating Pill Bottom Navigation (Authenticated Screens Only) */}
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

      {/* Expandable Transparent 3D Liquid Glass FAB */}
      <FloatingGlassFab
        activeScreen={screen}
        role={session?.role || null}
        darkMode={darkMode}
        hasBottomNav={showFloatingBottomNav}
        onToggleTheme={() => setDarkMode((d) => !d)}
        onNavigate={navigateTo}
        onShareApp={() => void handleShareApp()}
        onLogout={handleLogout}
      />

      {/* Duty IN Employee Confirmation Liquid Glass Popup */}
      {punchInConfirm && (
        <div className="fixed inset-0 z-[120] lg-modal-backdrop flex items-center justify-center p-4">
          <LiquidGlassCard className="lg-modal-enter w-full max-w-sm rounded-[2rem] p-6 space-y-4 text-center">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-500 to-cyan-400 text-white flex items-center justify-center mx-auto shadow-lg border border-white/30">
              <CheckCircle2 className="w-7 h-7 lg-icon-glow" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-cyan-300">
                {punchInConfirm.shiftCode === "OFF"
                  ? "Verified Employee · Confirm Off Day"
                  : "Verified Employee · Confirm Duty IN"}
              </p>
              <h3 className="text-lg font-black mt-0.5">
                {punchInConfirm.fullName}
              </h3>
              <p className="text-xs font-mono text-blue-600 dark:text-cyan-300">
                {punchInConfirm.spNumber} · {punchInConfirm.department}
              </p>
              <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-500/15 border border-blue-400/40 text-xs font-extrabold text-blue-800 dark:text-cyan-200">
                <Clock className="w-3.5 h-3.5" />
                <span>
                  {punchInConfirm.shiftCode === "OFF"
                    ? "Off Day · No Duty OUT required"
                    : `Shift ${punchInConfirm.shiftCode} · ${punchInConfirm.scheduledTiming}`}
                </span>
              </div>
              {punchInConfirm.skillMatrix && (
                <p className="text-[11px] font-bold text-slate-500 dark:text-slate-300 mt-1.5">
                  Skill Matrix: {punchInConfirm.skillMatrix}
                </p>
              )}
            </div>
            {punchInConfirmError && (
              <div className="p-3 rounded-2xl bg-rose-500/15 border border-rose-400/45 text-rose-800 dark:text-rose-200 text-xs font-bold flex items-start gap-2 text-left">
                <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                <span className="flex-1">{punchInConfirmError}</span>
              </div>
            )}
            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                disabled={punchBusy}
                onClick={() => {
                  setPunchInConfirmError(null);
                  setPunchInConfirm(null);
                }}
                className="flex-1 py-2.5 rounded-2xl lg-btn-glass text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={punchBusy}
                onClick={handleConfirmDutyIn}
                className="flex-1 py-2.5 rounded-2xl lg-btn lg-btn-electric text-xs font-extrabold cursor-pointer"
              >
                {punchInConfirm.shiftCode === "OFF"
                  ? "Confirm Off Day"
                  : "Confirm Duty IN"}
              </button>
            </div>
          </LiquidGlassCard>
        </div>
      )}

      {/* Duty OUT Employee Confirmation Liquid Glass Popup */}
      {punchOutConfirm && (
        <div className="fixed inset-0 z-[120] lg-modal-backdrop flex items-center justify-center p-4">
          <LiquidGlassCard className="lg-modal-enter w-full max-w-sm rounded-[2rem] p-6 space-y-4 text-center">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-teal-500 to-cyan-500 text-white flex items-center justify-center mx-auto shadow-lg border border-white/30">
              <CheckCircle2 className="w-7 h-7 lg-icon-glow" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-cyan-600 dark:text-cyan-300">
                Verified Employee · Confirm Duty OUT
              </p>
              <h3 className="text-lg font-black mt-0.5">
                {punchOutConfirm.fullName}
              </h3>
              <p className="text-xs font-mono text-blue-600 dark:text-cyan-300">
                {punchOutConfirm.spNumber} · {punchOutConfirm.department}
              </p>
              <div className="mt-2.5 p-2.5 rounded-2xl bg-teal-500/15 border border-teal-400/40 space-y-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-teal-800 dark:text-teal-200">
                  <Lock className="w-3.5 h-3.5" />
                  <span>
                    Shift {punchOutConfirm.openShift} (
                    {punchOutConfirm.openScheduledTiming})
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Attendance Start:{" "}
                  <strong className="font-mono">
                    {punchOutConfirm.openInTime}
                  </strong>
                </p>
              </div>
            </div>
            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setPunchOutConfirm(null)}
                className="flex-1 py-2.5 rounded-2xl lg-btn-glass text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={punchBusy}
                onClick={handleConfirmDutyOut}
                className="flex-1 py-2.5 rounded-2xl lg-btn lg-btn-teal text-xs font-extrabold cursor-pointer"
              >
                Confirm Duty OUT
              </button>
            </div>
          </LiquidGlassCard>
        </div>
      )}

      {/* Share Latest APK via WhatsApp & Other Apps Fallback Modal */}
      {shareModalOpen && (
        <div
          className="fixed inset-0 z-[120] lg-modal-backdrop flex items-center justify-center p-4"
          onClick={() => setShareModalOpen(false)}
        >
          <LiquidGlassCard
            className="lg-modal-enter w-full max-w-sm rounded-[2rem] p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-500 via-cyan-500 to-teal-400 text-white flex items-center justify-center shadow-lg border border-white/30 shrink-0">
                  <Share2 className="w-5 h-5 lg-icon-glow" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-black tracking-tight text-slate-900 dark:text-white">
                    Share This App
                  </h3>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300/85">
                    Share the latest Android APK download link
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShareModalOpen(false)}
                aria-label="Close share dialog"
                className="w-8 h-8 rounded-full lg-btn-glass flex items-center justify-center text-slate-600 dark:text-slate-200 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-2.5 rounded-2xl lg-subpanel text-[11px] font-mono text-blue-700 dark:text-cyan-300 break-all select-all">
              {LATEST_APK_SHARE_URL}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <a
                href={WHATSAPP_SHARE_URL}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setShareModalOpen(false)}
                className="py-2.5 px-3 rounded-2xl lg-btn bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/45 text-emerald-800 dark:text-emerald-200 text-xs font-extrabold flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <MessageCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-300 shrink-0" />
                <span>WhatsApp</span>
              </a>
              <a
                href={TELEGRAM_SHARE_URL}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setShareModalOpen(false)}
                className="py-2.5 px-3 rounded-2xl lg-btn bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/45 text-sky-800 dark:text-sky-200 text-xs font-extrabold flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <Send className="w-4 h-4 text-sky-600 dark:text-sky-300 shrink-0" />
                <span>Telegram</span>
              </a>
              <a
                href={EMAIL_SHARE_URL}
                onClick={() => setShareModalOpen(false)}
                className="py-2.5 px-3 rounded-2xl lg-btn-glass text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <Mail className="w-4 h-4 text-blue-600 dark:text-cyan-300 shrink-0" />
                <span>Email</span>
              </a>
              <a
                href={SMS_SHARE_URL}
                onClick={() => setShareModalOpen(false)}
                className="py-2.5 px-3 rounded-2xl lg-btn-glass text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <Phone className="w-4 h-4 text-teal-600 dark:text-teal-300 shrink-0" />
                <span>Messages</span>
              </a>
            </div>

            <button
              type="button"
              onClick={() => void handleCopyAppShareLink()}
              className="w-full py-2.5 rounded-2xl lg-btn lg-btn-electric text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Copy className="w-4 h-4" />
              <span>Copy APK Download Link</span>
            </button>
          </LiquidGlassCard>
        </div>
      )}

      {/* Face Capture / Verification Modal (dynamically loaded ONLY when opened) */}
      {Boolean(faceModalMode) && (
        <FaceCaptureModal
          isOpen={Boolean(faceModalMode)}
          onClose={() => {
            setFaceVerifyError(null);
            setFaceModalMode(null);
          }}
          mode={faceModalMode || "DUTY_IN"}
          submitting={punchBusy}
          verificationError={faceVerifyError}
          spNumber={
            faceModalMode === "REGISTER"
              ? regForm.spNumber
              : faceModalMode === "DUTY_OUT"
                ? punchOutSp
                : punchInSp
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
            } else if (faceModalMode === "DUTY_OUT") {
              void handleDutyOutFaceVerified(res);
            } else {
              void handleDutyInFaceVerified(res);
            }
          }}
        />
      )}

      {/* Native Android In-App APK Update Checker & Installer */}
      <AndroidAppUpdater />
    </div>
  );
}
