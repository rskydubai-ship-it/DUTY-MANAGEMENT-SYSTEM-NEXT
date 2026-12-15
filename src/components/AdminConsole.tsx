"use client";

import React, { useState, useMemo, useRef, useEffect } from "react";
import dynamic from "next/dynamic";
import {
  Users,
  ClipboardCheck,
  ShieldCheck,
  LayoutGrid,
  Plus,
  Search,
  Upload,
  Check,
  X,
  UserX,
  RefreshCw,
  Link2,
  Edit3,
  KeyRound,
  IndianRupee,
  Camera,
  RotateCcw,
  Clock,
  Award,
  CalendarClock,
  Megaphone,
  Smartphone,
} from "lucide-react";
import type { SafetyPassData } from "./SafetyPassModal";
import type { PushDeepLinkPayload } from "@/lib/push-notifications-types";
import LiquidGlassCard from "./LiquidGlassCard";
import PasswordInput from "./PasswordInput";

const SafetyPassModal = dynamic(() => import("./SafetyPassModal"), {
  ssr: false,
});
const BulkSafetyPassUpload = dynamic(() => import("./BulkSafetyPassUpload"), {
  ssr: false,
});

const AdminProfileDetailsUpload = dynamic(
  () => import("./AdminProfileDetailsUpload"),
  {
    ssr: false,
  }
);

const AdminSafetyPassSection = dynamic(
  () => import("./AdminSafetyPassSection"),
  {
    ssr: false,
    loading: () => (
      <LiquidGlassCard className="rounded-[2rem] p-8 text-center text-sm text-slate-500 dark:text-slate-300">
        Loading Safety Pass Management Dashboard...
      </LiquidGlassCard>
    ),
  }
);

const AdminSalarySection = dynamic(() => import("./AdminSalarySection"), {
  ssr: false,
  loading: () => (
    <LiquidGlassCard className="rounded-[2rem] p-8 text-center text-sm text-slate-500 dark:text-slate-300">
      Loading Salary Modification...
    </LiquidGlassCard>
  ),
});

const AdminDutyCalendarSection = dynamic(
  () => import("./AdminDutyCalendarSection"),
  {
    ssr: false,
    loading: () => (
      <LiquidGlassCard className="rounded-[2rem] p-8 text-center text-sm text-slate-500 dark:text-slate-300">
        Loading Duty Punch Modification...
      </LiquidGlassCard>
    ),
  }
);

const AdminAdsSection = dynamic(() => import("./AdminAdsSection"), {
  ssr: false,
  loading: () => (
    <LiquidGlassCard className="rounded-[2rem] p-8 text-center text-sm text-slate-500 dark:text-slate-300">
      Loading Advertisement Manager...
    </LiquidGlassCard>
  ),
});

const AdminAppUpdateSection = dynamic(
  () => import("./AdminAppUpdateSection"),
  {
    ssr: false,
    loading: () => (
      <LiquidGlassCard className="rounded-[2rem] p-8 text-center text-sm text-slate-500 dark:text-slate-300">
        Loading Android App Update Manager...
      </LiquidGlassCard>
    ),
  }
);

const AdminPushSettingsCard = dynamic(
  () => import("./AdminPushSettingsCard"),
  {
    ssr: false,
  }
);

export interface AdminEmployee {
  id: number;
  spNumber: string;
  fullName: string;
  department: string;
  designation: string;
  skillMatrix?: string;
  uanNumber?: string | null;
  esicNumber?: string | null;
  phoneNumber: string | null;
  registeredPhone: string;
  defaultShift: string;
  hasProfilePhoto?: boolean;
  profilePhotoUrl: string | null;
  isMasterActive: boolean;
  accountStatus: string;
  isRegistered: boolean;
  hasFaceProfile: boolean;
  safetyPass: SafetyPassData | null;
}

export interface AdminDashboardPayload {
  admin: {
    identifier: string;
    name: string;
    linkedSpNumber: string | null;
  };
  linkedEmployee: AdminEmployee | null;
  kpis: {
    totalMasterEmployees: number;
    activeEmployees: number;
    pendingRegistrations: number;
    approvedEmployees: number;
    rejectedRegistrations: number;
    totalDutyEntries: number;
    pendingDutyApprovals: number;
    todayPresentEmployees: number;
    todayOffEmployees: number;
    employeesOnLeave: number;
  };
  employees: AdminEmployee[];
  pendingDutyApprovalsList: Array<{
    id: number;
    spNumber: string;
    employeeName: string;
    dutyDate: string;
    shiftCode: string;
    dutyInTime: string | null;
    dutyOutTime: string | null;
    dutyInMethod: string | null;
    dutyOutMethod?: string | null;
    dutyInFaceScore: string | null;
    dutyOutFaceScore?: string | null;
    isAutoPunchOut?: boolean;
    remarks: string | null;
  }>;
  shiftAssignmentsList: Array<{
    id: number;
    spNumber: string;
    dutyDate: string;
    shiftCode: string;
    shiftTiming: string;
    assignedBy: string;
    notes: string | null;
  }>;
  auditLogsList: Array<{
    id: number;
    actorRole: string;
    actorIdentifier: string;
    actionType: string;
    targetEntity: string;
    targetIdentifier: string;
    timestampIst: string;
  }>;
}

type AdminTab =
  | "OVERVIEW"
  | "APPROVALS"
  | "EMPLOYEES"
  | "SAFETY_PASS"
  | "SALARY_MODIFICATION"
  | "DUTY_PUNCH_MODIFICATION"
  | "ADS"
  | "APP_UPDATES";

type OverviewBoxKey =
  | "PENDING_REGISTRATION"
  | "PENDING_DUTY"
  | "APPROVED_EMPLOYEES"
  | "REJECTED_ACCOUNTS";

interface AdminConsoleProps {
  data: AdminDashboardPayload | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onNotice: (type: "success" | "error", msg: string) => void;
  deepLinkRequest?: PushDeepLinkPayload | null;
  onConsumeDeepLink?: () => void;
}

const PAGE_SIZE = 20;

function getInitials(name: string): string {
  const parts = (name || "EM").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "EM";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function AdminConsole({
  data,
  loading,
  onRefresh,
  onNotice,
  deepLinkRequest,
  onConsumeDeepLink,
}: AdminConsoleProps) {
  const [tab, setTab] = useState<AdminTab>("OVERVIEW");
  const [deepLinkSafetyPassSp, setDeepLinkSafetyPassSp] = useState<
    string | null
  >(null);
  const [activeDeepLinkBanner, setActiveDeepLinkBanner] = useState<{
    approvalRequestId: string;
    targetSubSection: string;
    label: string;
    latestStatus: string;
  } | null>(null);

  useEffect(() => {
    if (!deepLinkRequest) return;

    if (
      deepLinkRequest.targetTab === "SAFETY_PASS" ||
      deepLinkRequest.eventType === "SAFETY_PASS_EXPIRED"
    ) {
      const targetSp = (
        deepLinkRequest.spNumber ||
        deepLinkRequest.approvalRequestId ||
        ""
      )
        .trim()
        .toUpperCase();
      const navTimer = window.setTimeout(() => {
        setTab("SAFETY_PASS");
        if (targetSp) {
          setDeepLinkSafetyPassSp(targetSp);
        }
        onConsumeDeepLink?.();
      }, 0);
      return () => {
        window.clearTimeout(navTimer);
      };
    }

    const navTimer = window.setTimeout(() => {
      setTab("APPROVALS");
      void onRefresh();
    }, 0);

    let cancelled = false;
    const { targetSubSection, approvalRequestId } = deepLinkRequest;
    if (approvalRequestId) {
      fetch(
        `/api/admin/push-tokens?lookupSubSection=${encodeURIComponent(
          targetSubSection
        )}&lookupRequestId=${encodeURIComponent(approvalRequestId)}`,
        { cache: "no-store" }
      )
        .then((res) => (res.ok ? res.json() : null))
        .then((json) => {
          if (cancelled) return;
          if (json?.latest) {
            setActiveDeepLinkBanner({
              approvalRequestId,
              targetSubSection,
              label: json.latest.label,
              latestStatus: json.latest.status,
            });
          }
        })
        .catch(() => {});
    }
    onConsumeDeepLink?.();

    return () => {
      window.clearTimeout(navTimer);
      cancelled = true;
    };
  }, [deepLinkRequest, onRefresh, onConsumeDeepLink]);
  const [activeOverviewBox, setActiveOverviewBox] = useState<OverviewBoxKey>(
    "PENDING_REGISTRATION"
  );
  const [approvedSearch, setApprovedSearch] = useState("");
  const [busy, setBusy] = useState(false);

  // Employee directory search & pagination
  const [empSearch, setEmpSearch] = useState("");
  const [empPage, setEmpPage] = useState(1);

  // Safety Pass & Profile Photo (DP) Management inside EMPLOYEES
  const [mediaSpQuery, setMediaSpQuery] = useState("");
  const [selectedMediaSp, setSelectedMediaSp] = useState("");
  const [selectedDpUrl, setSelectedDpUrl] = useState<string | null>(null);
  const [dpLoading, setDpLoading] = useState(false);

  const [newEmp, setNewEmp] = useState({
    spNumber: "",
    fullName: "",
    department: "DISPATCH",
    skillMatrix: "",
    uanNumber: "",
    esicNumber: "",
  });

  const [editingEmp, setEditingEmp] = useState<AdminEmployee | null>(null);
  const [reregisterEmp, setReregisterEmp] = useState<AdminEmployee | null>(
    null
  );
  const [editForm, setEditForm] = useState({
    fullName: "",
    department: "DISPATCH",
    skillMatrix: "UNVERIFIED",
    phoneNumber: "",
    uanNumber: "",
    esicNumber: "",
    accountStatus: "",
    resetPassword: "",
  });

  const [excelPreview, setExcelPreview] = useState<{
    fileName: string;
    totalRows: number;
    validCount: number;
    invalidCount: number;
    duplicateCount: number;
    alreadyExistsCount: number;
    rows: Array<{
      rowNumber: number;
      spNumber: string;
      fullName: string;
      department: string;
      designation: string;
      phoneNumber: string;
      defaultShift: string;
      status: string;
      issues: string[];
    }>;
  } | null>(null);

  const [linkSpInput, setLinkSpInput] = useState("");

  const [passViewer, setPassViewer] = useState<{
    employeeName: string;
    spNumber: string;
    safetyPass: SafetyPassData | null;
    loading?: boolean;
  } | null>(null);

  const passAbortRef = useRef<AbortController | null>(null);
  const dpAbortRef = useRef<AbortController | null>(null);

  const openSafetyPassViewer = async (emp: AdminEmployee) => {
    passAbortRef.current?.abort();
    const controller = new AbortController();
    passAbortRef.current = controller;
    setPassViewer({
      employeeName: emp.fullName,
      spNumber: emp.spNumber,
      safetyPass: emp.safetyPass,
      loading: true,
    });
    try {
      const res = await fetch(
        `/api/admin?safetyPassSp=${encodeURIComponent(emp.spNumber)}`,
        { signal: controller.signal, cache: "no-store" }
      );
      const json = await res.json();
      if (controller.signal.aborted) return;
      setPassViewer({
        employeeName: emp.fullName,
        spNumber: emp.spNumber,
        safetyPass: json.safetyPass || null,
        loading: false,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setPassViewer({
        employeeName: emp.fullName,
        spNumber: emp.spNumber,
        safetyPass: emp.safetyPass,
        loading: false,
      });
    }
  };

  // Load selected employee's independent Profile Photo (DP) on demand
  useEffect(() => {
    dpAbortRef.current?.abort();
    const controller = new AbortController();
    dpAbortRef.current = controller;
    const timer = setTimeout(() => {
      if (!selectedMediaSp) {
        setSelectedDpUrl(null);
        setDpLoading(false);
        return;
      }
      setDpLoading(true);
      fetch(`/api/admin?profilePhotoSp=${encodeURIComponent(selectedMediaSp)}`, {
        signal: controller.signal,
        cache: "no-store",
      })
        .then((res) => res.json())
        .then((json) => {
          if (!controller.signal.aborted) {
            setSelectedDpUrl(json.profilePhotoUrl || null);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setSelectedDpUrl(null);
        })
        .finally(() => {
          if (!controller.signal.aborted) setDpLoading(false);
        });
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [selectedMediaSp]);

  const postAdmin = async (payload: Record<string, unknown>) => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Action failed");
      onNotice("success", json.message || "Operation completed.");
      await onRefresh();
      return json;
    } catch (err) {
      onNotice("error", err instanceof Error ? err.message : "Action failed");
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/admin/excel", { method: "POST", body: fd });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Preview failed");
      setExcelPreview(json);
      onNotice(
        "success",
        `Parsed ${json.totalRows} rows (${json.validCount} ready to import).`
      );
    } catch (err) {
      onNotice("error", err instanceof Error ? err.message : "Excel error");
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  };

  const handleConfirmExcelImport = async () => {
    if (!excelPreview) return;
    const validRows = excelPreview.rows.filter((r) => r.status === "VALID");
    if (validRows.length === 0) {
      onNotice("error", "No valid new rows to import.");
      return;
    }
    const ok = await postAdmin({
      action: "IMPORT_MASTER_EXCEL",
      fileName: excelPreview.fileName,
      records: validRows,
    });
    if (ok) setExcelPreview(null);
  };

  const handleSafetyPassFile = async (
    spNumber: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const result = String(reader.result || "");
      await postAdmin({
        action: "UPLOAD_SAFETY_PASS",
        spNumber,
        passImageData: result,
        originalFilename: file.name,
      });
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleAdminDpFile = async (
    spNumber: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const result = String(reader.result || "");
      const ok = await postAdmin({
        action: "ADMIN_UPDATE_DP",
        spNumber,
        profilePhotoUrl: result,
      });
      if (ok && selectedMediaSp === spNumber) {
        setSelectedDpUrl(result);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  // Precomputed filtered views
  const indexedEmployees = useMemo(() => {
    const list = data?.employees || [];
    return list.map((e) => ({
      emp: e,
      haystack: `${e.spNumber} ${e.fullName} ${e.skillMatrix || ""} ${e.department || ""}`.toLowerCase(),
    }));
  }, [data?.employees]);

  const activeEmployeesList = useMemo(
    () => (data?.employees || []).filter((e) => e.isMasterActive),
    [data?.employees]
  );

  const filteredEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    if (!q) return indexedEmployees.map((x) => x.emp);
    return indexedEmployees
      .filter((x) => x.haystack.includes(q))
      .map((x) => x.emp);
  }, [indexedEmployees, empSearch]);

  const pendingRegList = useMemo(
    () =>
      (data?.employees || []).filter(
        (e) => e.isMasterActive && e.accountStatus === "PENDING_APPROVAL"
      ),
    [data?.employees]
  );

  const approvedEmployeesList = useMemo(
    () =>
      (data?.employees || []).filter(
        (e) => e.isMasterActive && e.accountStatus === "ACTIVE"
      ),
    [data?.employees]
  );

  const filteredApprovedList = useMemo(() => {
    const q = approvedSearch.trim().toLowerCase();
    if (!q) return approvedEmployeesList;
    return approvedEmployeesList.filter(
      (e) =>
        e.spNumber.toLowerCase().includes(q) ||
        e.fullName.toLowerCase().includes(q)
    );
  }, [approvedEmployeesList, approvedSearch]);

  const rejectedAccountsList = useMemo(
    () =>
      (data?.employees || []).filter((e) => e.accountStatus === "REJECTED"),
    [data?.employees]
  );

  // SP lookup match for Safety Pass & DP card inside EMPLOYEES
  const mediaMatches = useMemo(() => {
    const q = mediaSpQuery.trim().toUpperCase();
    if (!q) return [];
    return activeEmployeesList
      .filter(
        (e) =>
          e.spNumber.toUpperCase().includes(q) ||
          e.fullName.toUpperCase().includes(q)
      )
      .slice(0, 8);
  }, [activeEmployeesList, mediaSpQuery]);

  const selectedMediaEmployee = useMemo(() => {
    if (!selectedMediaSp) return null;
    return (
      (data?.employees || []).find((e) => e.spNumber === selectedMediaSp) ||
      null
    );
  }, [data?.employees, selectedMediaSp]);

  if (!data) {
    return (
      <LiquidGlassCard className="rounded-[2rem] p-8 text-center text-sm text-slate-500 dark:text-slate-300">
        Loading Administrator Console...
      </LiquidGlassCard>
    );
  }

  const totalPages = Math.max(
    1,
    Math.ceil(filteredEmployees.length / PAGE_SIZE)
  );
  const pagedEmployees = filteredEmployees.slice(
    (empPage - 1) * PAGE_SIZE,
    empPage * PAGE_SIZE
  );

  // EXACTLY 4 VISIBLE ADMIN NAVIGATION TABS
  const tabs: Array<{
    id: AdminTab;
    label: string;
    icon: React.ElementType;
    badge?: number;
  }> = [
    { id: "OVERVIEW", label: "OVERVIEW", icon: LayoutGrid },
    {
      id: "APPROVALS",
      label: "APPROVALS",
      icon: ClipboardCheck,
      badge: data.kpis.pendingDutyApprovals + data.kpis.pendingRegistrations,
    },
    { id: "EMPLOYEES", label: "EMPLOYEES", icon: Users },
    { id: "SAFETY_PASS", label: "SAFETY PASS", icon: ShieldCheck },
    {
      id: "SALARY_MODIFICATION",
      label: "SALARY MODIFICATION",
      icon: IndianRupee,
    },
    {
      id: "DUTY_PUNCH_MODIFICATION",
      label: "DUTY PUNCH MODIFICATION",
      icon: CalendarClock,
    },
    {
      id: "ADS",
      label: "ADS",
      icon: Megaphone,
    },
    {
      id: "APP_UPDATES",
      label: "APP UPDATES",
      icon: Smartphone,
    },
  ];

  const renderPunchTypeLabel = (
    entry: AdminDashboardPayload["pendingDutyApprovalsList"][number]
  ) => {
    const inTag =
      entry.dutyInMethod === "FACE_RECOGNITION" ? "Face IN" : "SP IN";
    if (!entry.dutyOutTime) return `${inTag} · OUT Pending`;
    if (entry.isAutoPunchOut || entry.dutyOutMethod === "AUTO_PUNCH_OUT") {
      return `${inTag} + AUTO PUNCH OUT`;
    }
    const outTag =
      entry.dutyOutMethod === "FACE_RECOGNITION" ? "Face OUT" : "SP OUT";
    return `${inTag} + ${outTag}`;
  };

  return (
    <div className="space-y-5">
      {/* Floating Spatial Admin Pill Navigation — 4 Tabs */}
      <div className="glass-card lg-holographic-rim rounded-full p-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2 rounded-full text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer shrink-0 ${
                active
                  ? "lg-btn lg-btn-electric text-white"
                  : "text-slate-700 dark:text-slate-300 hover:bg-white/40 dark:hover:bg-white/10"
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? "lg-icon-glow" : ""}`} />
              <span>{t.label}</span>
              {t.badge ? (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-amber-400 text-slate-950 shadow-sm">
                  {t.badge}
                </span>
              ) : null}
            </button>
          );
        })}
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="ml-auto w-9 h-9 lg-circle-btn flex items-center justify-center text-slate-700 dark:text-cyan-300 cursor-pointer shrink-0"
          title="Refresh Admin Data"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {/* ================================================================= */}
      {/* TAB 1: OVERVIEW (Top 2 KPIs + 4 Clickable Action Boxes)           */}
      {/* ================================================================= */}
      {tab === "OVERVIEW" && (
        <div className="lg-page-enter space-y-5">
          {/* Top Summary Cards */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-3xl p-4 sm:p-5 lg-btn lg-btn-electric text-white">
              <p className="text-[11px] font-bold uppercase tracking-wider opacity-85">
                Total Employees
              </p>
              <p className="text-3xl sm:text-4xl font-black mt-1">
                {data.kpis.totalMasterEmployees}
              </p>
            </div>
            <div className="rounded-3xl p-4 sm:p-5 lg-btn lg-btn-teal text-white">
              <p className="text-[11px] font-bold uppercase tracking-wider opacity-85">
                Active Accounts
              </p>
              <p className="text-3xl sm:text-4xl font-black mt-1">
                {data.kpis.activeEmployees}
              </p>
            </div>
          </div>

          {/* 4 Clickable Overview Boxes */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              {
                key: "PENDING_REGISTRATION" as OverviewBoxKey,
                label: "PENDING REGISTRATION",
                value: pendingRegList.length,
                cls: "bg-amber-500/14 border-amber-400/50 text-amber-900 dark:text-amber-200",
                ring: "ring-2 ring-amber-400",
              },
              {
                key: "PENDING_DUTY" as OverviewBoxKey,
                label: "PENDING DUTY APPROVALS",
                value: data.pendingDutyApprovalsList.length,
                cls: "bg-violet-500/14 border-violet-400/50 text-violet-900 dark:text-violet-200",
                ring: "ring-2 ring-violet-400",
              },
              {
                key: "APPROVED_EMPLOYEES" as OverviewBoxKey,
                label: "APPROVED EMPLOYEES",
                value: approvedEmployeesList.length,
                cls: "bg-emerald-500/14 border-emerald-400/50 text-emerald-900 dark:text-emerald-200",
                ring: "ring-2 ring-emerald-400",
              },
              {
                key: "REJECTED_ACCOUNTS" as OverviewBoxKey,
                label: "REJECTED ACCOUNTS",
                value: rejectedAccountsList.length,
                cls: "bg-rose-500/14 border-rose-400/50 text-rose-900 dark:text-rose-200",
                ring: "ring-2 ring-rose-400",
              },
            ].map((box) => {
              const selected = activeOverviewBox === box.key;
              return (
                <button
                  key={box.key}
                  type="button"
                  onClick={() => setActiveOverviewBox(box.key)}
                  className={`text-left rounded-3xl p-4 glass-card lg-holographic-rim border transition-all duration-200 hover:-translate-y-0.5 cursor-pointer ${
                    box.cls
                  } ${selected ? `${box.ring} shadow-lg` : ""}`}
                >
                  <p className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider opacity-90">
                    {box.label}
                  </p>
                  <p className="text-3xl font-black mt-1">{box.value}</p>
                  <p className="text-[10px] font-bold opacity-75 mt-1">
                    {selected ? "Viewing below ↓" : "Click to inspect"}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Clickable Box Live Detail Drawer */}
          <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-3">
            {activeOverviewBox === "PENDING_REGISTRATION" && (
              <>
                <h3 className="text-sm font-black">
                  PENDING REGISTRATION ({pendingRegList.length})
                </h3>
                {pendingRegList.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No pending registrations awaiting approval.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {pendingRegList.map((emp) => (
                      <div
                        key={emp.spNumber}
                        className="p-3.5 rounded-2xl lg-subpanel flex flex-wrap items-center justify-between gap-3"
                      >
                        <div>
                          <p className="text-sm font-bold">{emp.fullName}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                            {emp.spNumber} · {emp.skillMatrix || "UNVERIFIED"} ·{" "}
                            {emp.registeredPhone || "No phone"}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              postAdmin({
                                action: "DECIDE_REGISTRATION",
                                spNumber: emp.spNumber,
                                decision: "ACTIVE",
                              })
                            }
                            className="px-3.5 py-1.5 rounded-xl lg-btn lg-btn-teal text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" /> Approve
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              postAdmin({
                                action: "DECIDE_REGISTRATION",
                                spNumber: emp.spNumber,
                                decision: "REJECTED",
                              })
                            }
                            className="px-3.5 py-1.5 rounded-xl lg-btn bg-rose-600 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" /> Reject
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {activeOverviewBox === "PENDING_DUTY" && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-black">
                    PENDING DUTY APPROVALS ({data.pendingDutyApprovalsList.length})
                  </h3>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => postAdmin({ action: "RUN_AUTO_PUNCH_OUT" })}
                    className="px-3 py-1.5 rounded-full lg-btn-glass text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5 text-cyan-500" />
                    <span>Check Overdue Auto Duty OUT</span>
                  </button>
                </div>
                {data.pendingDutyApprovalsList.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No pending duty punches awaiting review.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {data.pendingDutyApprovalsList.map((entry) => (
                      <div
                        key={entry.id}
                        className="p-3.5 rounded-2xl lg-subpanel flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-bold">
                              {entry.employeeName}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-cyan-700 dark:text-cyan-300 font-mono text-[11px] font-bold">
                              {entry.spNumber}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-violet-500/15 border border-violet-400/35 text-violet-700 dark:text-violet-300 text-[10px] font-extrabold">
                              {renderPunchTypeLabel(entry)}
                            </span>
                            {entry.isAutoPunchOut && (
                              <span className="px-2 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/45 text-sky-800 dark:text-cyan-200 text-[10px] font-black">
                                AUTO PUNCH OUT
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            Date: {entry.dutyDate} · Shift {entry.shiftCode} ·
                            IN: {entry.dutyInTime || "—"} · OUT:{" "}
                            {entry.dutyOutTime || "Pending"}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              postAdmin({
                                action: "APPROVE_DUTY",
                                entryId: entry.id,
                              })
                            }
                            className="px-3.5 py-1.5 rounded-xl lg-btn lg-btn-teal text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" /> Approve
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              postAdmin({
                                action: "REJECT_DUTY",
                                entryId: entry.id,
                              })
                            }
                            className="px-3.5 py-1.5 rounded-xl lg-btn bg-rose-600 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" /> Reject
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {activeOverviewBox === "APPROVED_EMPLOYEES" && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-black">
                    APPROVED EMPLOYEES ({filteredApprovedList.length})
                  </h3>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={approvedSearch}
                      onChange={(e) => setApprovedSearch(e.target.value)}
                      placeholder="Search by Name or SP Number..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl text-xs lg-input text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
                {filteredApprovedList.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No approved employees match your search.
                  </p>
                ) : (
                  <div className="overflow-x-auto max-h-80 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-white/15 text-[10px] uppercase text-slate-500 dark:text-slate-400">
                          <th className="py-2 pr-3">SP Number</th>
                          <th className="py-2 pr-3">Employee Name</th>
                          <th className="py-2 pr-3">Department</th>
                          <th className="py-2 pr-3">Skill Matrix</th>
                          <th className="py-2">Phone</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/40 dark:divide-white/10">
                        {filteredApprovedList.slice(0, 100).map((emp) => (
                          <tr key={emp.id}>
                            <td className="py-2 pr-3 font-mono font-bold text-blue-600 dark:text-cyan-300">
                              {emp.spNumber}
                            </td>
                            <td className="py-2 pr-3 font-bold">
                              {emp.fullName}
                            </td>
                            <td className="py-2 pr-3">
                              {emp.department || "DISPATCH"}
                            </td>
                            <td className="py-2 pr-3 font-bold">
                              <span
                                className={
                                  !emp.skillMatrix ||
                                  emp.skillMatrix === "UNVERIFIED"
                                    ? "px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-800 dark:text-amber-200 text-[10px] font-black"
                                    : ""
                                }
                              >
                                {emp.skillMatrix || "UNVERIFIED"}
                              </span>
                            </td>
                            <td className="py-2 font-mono">
                              {emp.registeredPhone || "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}

            {activeOverviewBox === "REJECTED_ACCOUNTS" && (
              <>
                <h3 className="text-sm font-black">
                  REJECTED ACCOUNTS ({rejectedAccountsList.length})
                </h3>
                {rejectedAccountsList.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No rejected employee accounts.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {rejectedAccountsList.map((emp) => (
                      <div
                        key={emp.spNumber}
                        className="p-3.5 rounded-2xl lg-subpanel flex flex-wrap items-center justify-between gap-3"
                      >
                        <div>
                          <p className="text-sm font-bold">{emp.fullName}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                            {emp.spNumber} · {emp.skillMatrix || "UNVERIFIED"} ·{" "}
                            {emp.registeredPhone || "No phone"}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            postAdmin({
                              action: "DECIDE_REGISTRATION",
                              spNumber: emp.spNumber,
                              decision: "ACTIVE",
                            })
                          }
                          className="px-3.5 py-1.5 rounded-xl lg-btn lg-btn-teal text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Restore /
                          Approve
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </LiquidGlassCard>

          {/* Admin -> Personal Employee Identity Linking */}
          <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h4 className="text-sm font-extrabold flex items-center gap-2">
                <Link2 className="w-4 h-4 text-cyan-400 lg-icon-glow" />
                <span>Admin Personal Employee Identity</span>
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-300/85">
                {data.linkedEmployee
                  ? `Linked to ${data.linkedEmployee.fullName} (${data.linkedEmployee.spNumber}). Tapping DASHBOARD in the bottom bar opens your personal dashboard.`
                  : "Not linked to an employee record yet. Link your own SP Number to view your personal dashboard."}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                type="text"
                value={linkSpInput}
                onChange={(e) => setLinkSpInput(e.target.value.toUpperCase())}
                placeholder="Your SP Number"
                className="rounded-xl px-3 py-2 text-xs font-mono uppercase lg-input text-slate-900 dark:text-white w-40"
              />
              <button
                type="button"
                disabled={busy || !linkSpInput.trim()}
                onClick={async () => {
                  const ok = await postAdmin({
                    action: "LINK_ADMIN_EMPLOYEE",
                    spNumber: linkSpInput.trim(),
                  });
                  if (ok) setLinkSpInput("");
                }}
                className="px-4 py-2 rounded-xl lg-btn lg-btn-electric text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                Link Profile
              </button>
            </div>
          </LiquidGlassCard>

          {/* Admin Android Push Notification Settings (Firebase Spark / FCM HTTP v1) */}
          <AdminPushSettingsCard onNotice={onNotice} />
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: APPROVALS (Pending Registrations + Pending Duty Punches)   */}
      {/* ================================================================= */}
      {tab === "APPROVALS" && (
        <div className="lg-page-enter space-y-5">
          {activeDeepLinkBanner && (
            <LiquidGlassCard className="rounded-[2rem] p-4 border border-cyan-400/50 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 text-xs">
                <p className="font-extrabold text-blue-700 dark:text-cyan-300 uppercase tracking-wider text-[10px]">
                  Opened from Notification · Live Status
                </p>
                <p className="font-bold text-slate-900 dark:text-white">
                  {activeDeepLinkBanner.label} — Current Status:{" "}
                  <span className="font-black text-cyan-700 dark:text-cyan-300">
                    {activeDeepLinkBanner.latestStatus}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveDeepLinkBanner(null)}
                className="px-3 py-1 rounded-full lg-btn-glass text-[11px] font-bold cursor-pointer"
              >
                Dismiss
              </button>
            </LiquidGlassCard>
          )}
          <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-3">
            <h3 className="text-sm font-extrabold">
              Pending Employee Registrations ({pendingRegList.length})
            </h3>
            {pendingRegList.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No pending registrations awaiting review.
              </p>
            ) : (
              <div className="space-y-2.5">
                {pendingRegList.map((emp) => (
                  <div
                    key={emp.spNumber}
                    className="p-3.5 rounded-2xl lg-subpanel flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-bold">{emp.fullName}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                        {emp.spNumber} · {emp.skillMatrix || "UNVERIFIED"} ·{" "}
                        {emp.department || "DISPATCH"} · {emp.registeredPhone}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          postAdmin({
                            action: "DECIDE_REGISTRATION",
                            spNumber: emp.spNumber,
                            decision: "ACTIVE",
                          })
                        }
                        className="px-3.5 py-1.5 rounded-xl lg-btn lg-btn-teal text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" /> Approve
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          postAdmin({
                            action: "DECIDE_REGISTRATION",
                            spNumber: emp.spNumber,
                            decision: "REJECTED",
                          })
                        }
                        className="px-3.5 py-1.5 rounded-xl lg-btn bg-rose-600 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" /> Reject
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </LiquidGlassCard>

          <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold">
                Pending Duty Approvals ({data.pendingDutyApprovalsList.length})
              </h3>
              <button
                type="button"
                disabled={busy}
                onClick={() => postAdmin({ action: "RUN_AUTO_PUNCH_OUT" })}
                className="px-3 py-1.5 rounded-full lg-btn-glass text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Clock className="w-3.5 h-3.5 text-cyan-500" />
                <span>Check Overdue Auto Duty OUT</span>
              </button>
            </div>
            {data.pendingDutyApprovalsList.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                All duty punches have been processed.
              </p>
            ) : (
              <div className="space-y-2.5">
                {data.pendingDutyApprovalsList.map((entry) => (
                  <div
                    key={entry.id}
                    className="p-3.5 rounded-2xl lg-subpanel flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold">
                          {entry.employeeName}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-cyan-700 dark:text-cyan-300 font-mono text-[11px] font-bold">
                          {entry.spNumber}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-violet-500/15 border border-violet-400/35 text-violet-700 dark:text-violet-300 text-[11px] font-bold">
                          Shift {entry.shiftCode} · {renderPunchTypeLabel(entry)}
                        </span>
                        {entry.isAutoPunchOut && (
                          <span className="px-2 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/45 text-sky-800 dark:text-cyan-200 text-[10px] font-black">
                            AUTO PUNCH OUT
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        Date: {entry.dutyDate} · IN: {entry.dutyInTime || "—"} ·
                        OUT: {entry.dutyOutTime || "Pending"}
                        {entry.dutyInFaceScore
                          ? ` · IN Face: ${entry.dutyInFaceScore}`
                          : ""}
                        {entry.dutyOutFaceScore
                          ? ` · OUT Face: ${entry.dutyOutFaceScore}`
                          : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          postAdmin({
                            action: "APPROVE_DUTY",
                            entryId: entry.id,
                          })
                        }
                        className="px-3.5 py-1.5 rounded-xl lg-btn lg-btn-teal text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" /> Approve
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          postAdmin({
                            action: "REJECT_DUTY",
                            entryId: entry.id,
                          })
                        }
                        className="px-3.5 py-1.5 rounded-xl lg-btn bg-rose-600 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" /> Reject
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </LiquidGlassCard>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: EMPLOYEES (Safety Pass + DP Management + Master Directory) */}
      {/* ================================================================= */}
      {tab === "EMPLOYEES" && (
        <div className="lg-page-enter space-y-5">
          {/* Dedicated Safety Pass & Employee DP Upload Card */}
          <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-black flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-teal-400 lg-icon-glow" />
                  <span>Safety Pass &amp; Employee Profile Photo (DP) Management</span>
                </h4>
                <p className="text-[11px] text-slate-600 dark:text-slate-300/80">
                  Search by SP Number to view/upload Safety Pass or independently
                  upload/replace Employee DP (strictly separate from registration
                  face data).
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={mediaSpQuery}
                    onChange={(e) => {
                      const val = e.target.value.toUpperCase();
                      setMediaSpQuery(val);
                      const exact = activeEmployeesList.find(
                        (emp) => emp.spNumber.toUpperCase() === val.trim()
                      );
                      if (exact) setSelectedMediaSp(exact.spNumber);
                    }}
                    placeholder="Search SP Number or Name (e.g. TW0924603982)..."
                    className="w-full pl-8 pr-3 py-2.5 rounded-xl text-xs font-mono uppercase lg-input text-slate-900 dark:text-white"
                  />
                </div>
                {mediaMatches.length > 0 && (
                  <div className="max-h-40 overflow-y-auto rounded-xl lg-subpanel divide-y divide-white/10">
                    {mediaMatches.map((emp) => (
                      <button
                        key={emp.spNumber}
                        type="button"
                        onClick={() => {
                          setSelectedMediaSp(emp.spNumber);
                          setMediaSpQuery(emp.spNumber);
                        }}
                        className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 hover:bg-white/25 dark:hover:bg-white/10 cursor-pointer ${
                          selectedMediaSp === emp.spNumber
                            ? "bg-cyan-500/15 font-extrabold"
                            : ""
                        }`}
                      >
                        <span className="truncate font-bold">{emp.fullName}</span>
                        <span className="font-mono text-[11px] text-blue-600 dark:text-cyan-300 shrink-0">
                          {emp.spNumber}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {selectedMediaEmployee ? (
                <div className="p-4 rounded-2xl lg-subpanel space-y-3">
                  <div className="flex items-center gap-3">
                    {dpLoading ? (
                      <div className="w-14 h-14 rounded-2xl bg-slate-200/50 dark:bg-white/10 animate-pulse shrink-0" />
                    ) : selectedDpUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={selectedDpUrl}
                        alt={selectedMediaEmployee.fullName}
                        className="w-14 h-14 rounded-2xl object-cover border-2 border-cyan-400/75 shadow shrink-0"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-600 via-cyan-500 to-teal-400 text-white font-black text-base flex items-center justify-center border-2 border-cyan-300/75 shadow shrink-0">
                        {getInitials(selectedMediaEmployee.fullName)}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-black truncate">
                        {selectedMediaEmployee.fullName}
                      </div>
                      <div className="text-xs font-mono text-blue-600 dark:text-cyan-300">
                        {selectedMediaEmployee.spNumber}
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">
                        {selectedMediaEmployee.department || "DISPATCH"} ·{" "}
                        {selectedMediaEmployee.skillMatrix || "UNVERIFIED"}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => openSafetyPassViewer(selectedMediaEmployee)}
                      className="py-2 px-2.5 rounded-xl lg-btn-glass text-[11px] font-extrabold cursor-pointer text-center"
                    >
                      View Safety Pass
                    </button>
                    <label className="py-2 px-2.5 rounded-xl lg-btn lg-btn-teal text-[11px] font-extrabold text-center cursor-pointer flex items-center justify-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Upload Pass</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) =>
                          handleSafetyPassFile(selectedMediaEmployee.spNumber, e)
                        }
                        className="hidden"
                      />
                    </label>
                    <label className="py-2 px-2.5 rounded-xl lg-btn lg-btn-electric text-[11px] font-extrabold text-center cursor-pointer flex items-center justify-center gap-1">
                      <Camera className="w-3.5 h-3.5" />
                      <span>Upload DP</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) =>
                          handleAdminDpFile(selectedMediaEmployee.spNumber, e)
                        }
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-2xl lg-subpanel flex items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400">
                  Enter an SP Number on the left (or click Pass / DP on any
                  employee below) to manage their Safety Pass and Profile Photo.
                </div>
              )}
            </div>

            <BulkSafetyPassUpload
              onUploadComplete={onRefresh}
              onNotice={onNotice}
            />
          </LiquidGlassCard>

          {/* 2. Employee Profile Details Upload (strictly between Safety Pass Upload & Master Data Upload) */}
          <AdminProfileDetailsUpload
            onUploadComplete={onRefresh}
            onNotice={onNotice}
          />

          {/* Add Master Employee & Bulk Master Import */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <LiquidGlassCard
              data-testid="add-master-employee-card"
              className="rounded-[2rem] p-5 sm:p-6 space-y-3"
            >
              <h4 className="text-sm font-extrabold flex items-center gap-2">
                <Plus className="w-4 h-4 text-cyan-400" /> Add Master Employee
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  data-testid="add-emp-sp"
                  placeholder="SP Number *"
                  value={newEmp.spNumber}
                  onChange={(e) =>
                    setNewEmp({
                      ...newEmp,
                      spNumber: e.target.value.toUpperCase(),
                    })
                  }
                  className="rounded-xl px-3 py-2 text-xs font-mono uppercase lg-input text-slate-900 dark:text-white"
                />
                <input
                  type="text"
                  data-testid="add-emp-name"
                  placeholder="Full Name *"
                  value={newEmp.fullName}
                  onChange={(e) =>
                    setNewEmp({ ...newEmp, fullName: e.target.value })
                  }
                  className="rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
                />
                <select
                  data-testid="add-emp-skill"
                  value={newEmp.skillMatrix}
                  onChange={(e) =>
                    setNewEmp({ ...newEmp, skillMatrix: e.target.value })
                  }
                  className="rounded-xl px-3 py-2 text-xs font-bold lg-input text-slate-900 dark:text-white"
                >
                  <option value="">Select Skill Matrix *</option>
                  <option value="SKILLED">SKILLED</option>
                  <option value="SEMISKILLED">SEMISKILLED</option>
                  <option value="UNSKILLED">UNSKILLED</option>
                </select>
                <input
                  type="text"
                  data-testid="add-emp-dept"
                  placeholder="Department (Default: DISPATCH)"
                  value={newEmp.department}
                  onChange={(e) =>
                    setNewEmp({ ...newEmp, department: e.target.value })
                  }
                  className="rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
                />
                <input
                  type="text"
                  data-testid="add-emp-uan"
                  placeholder="UAN Number (optional)"
                  value={newEmp.uanNumber}
                  onChange={(e) =>
                    setNewEmp({ ...newEmp, uanNumber: e.target.value })
                  }
                  className="rounded-xl px-3 py-2 text-xs font-mono lg-input text-slate-900 dark:text-white"
                />
                <input
                  type="text"
                  data-testid="add-emp-esic"
                  placeholder="ESIC Number (optional)"
                  value={newEmp.esicNumber}
                  onChange={(e) =>
                    setNewEmp({ ...newEmp, esicNumber: e.target.value })
                  }
                  className="rounded-xl px-3 py-2 text-xs font-mono lg-input text-slate-900 dark:text-white"
                />
              </div>
              <button
                type="button"
                data-testid="add-emp-submit"
                disabled={busy}
                onClick={async () => {
                  const spClean = newEmp.spNumber
                    .trim()
                    .toUpperCase()
                    .replace(/\s+/g, "");
                  const nameClean = newEmp.fullName.trim();
                  if (!spClean || !nameClean) {
                    onNotice("error", "SP Number and Full Name are required.");
                    return;
                  }
                  if (!newEmp.skillMatrix) {
                    onNotice(
                      "error",
                      "Please select a verified Skill Matrix (SKILLED, SEMISKILLED, or UNSKILLED)."
                    );
                    return;
                  }
                  const ok = await postAdmin({
                    action: "ADD_EMPLOYEE",
                    spNumber: spClean,
                    fullName: nameClean,
                    department: newEmp.department.trim() || "DISPATCH",
                    skillMatrix: newEmp.skillMatrix,
                    uanNumber: newEmp.uanNumber.trim(),
                    esicNumber: newEmp.esicNumber.trim(),
                  });
                  if (ok) {
                    setNewEmp({
                      spNumber: "",
                      fullName: "",
                      department: "DISPATCH",
                      skillMatrix: "",
                      uanNumber: "",
                      esicNumber: "",
                    });
                  }
                }}
                className="w-full py-2.5 rounded-xl lg-btn lg-btn-electric text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                Add Employee to Master
              </button>
            </LiquidGlassCard>

            <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-3">
              <h4 className="text-sm font-extrabold flex items-center gap-2">
                <Upload className="w-4 h-4 text-teal-400" /> Bulk Import Master
                (.xlsx)
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-300/80">
                Upload an Excel workbook containing columns{" "}
                <span className="font-mono">SAFETYPASSNO / SP Number</span>,{" "}
                <span className="font-mono">EMPNAME</span>, and{" "}
                <span className="font-mono">Skill / Designation</span>.
              </p>
              <label className="flex items-center justify-center gap-2 py-6 rounded-2xl border-2 border-dashed border-cyan-400/40 hover:border-cyan-400 lg-subpanel cursor-pointer text-xs font-extrabold text-blue-600 dark:text-cyan-300 transition">
                <Upload className="w-4 h-4" />
                <span>Choose .xlsx Workbook to Preview</span>
                <input
                  type="file"
                  accept=".xlsx"
                  onChange={handleExcelUpload}
                  className="hidden"
                />
              </label>

              {excelPreview && (
                <div className="p-3.5 rounded-2xl bg-teal-500/15 border border-teal-400/40 space-y-2 text-xs">
                  <div className="font-bold">
                    {excelPreview.fileName}: {excelPreview.validCount} valid ·{" "}
                    {excelPreview.alreadyExistsCount} existing ·{" "}
                    {excelPreview.invalidCount} invalid
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy || excelPreview.validCount === 0}
                      onClick={handleConfirmExcelImport}
                      className="px-3.5 py-1.5 rounded-xl lg-btn lg-btn-teal font-bold cursor-pointer disabled:opacity-50"
                    >
                      Confirm Import ({excelPreview.validCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setExcelPreview(null)}
                      className="px-3 py-1.5 rounded-xl lg-btn-glass font-bold cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </LiquidGlassCard>
          </div>

          {/* Employee Master Directory */}
          <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h4 className="text-sm font-extrabold">
                Employee Master Directory ({filteredEmployees.length})
              </h4>
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={empSearch}
                  onChange={(e) => {
                    setEmpSearch(e.target.value);
                    setEmpPage(1);
                  }}
                  placeholder="Search SP, name, skill..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl text-xs lg-input text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/15 text-[10px] uppercase text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-3">SP Number</th>
                    <th className="py-2 pr-3">Employee</th>
                    <th className="py-2 pr-3">Dept &amp; Skill</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/40 dark:divide-white/10">
                  {pagedEmployees.map((emp) => (
                    <tr
                      key={emp.id}
                      className={!emp.isMasterActive ? "opacity-55" : ""}
                    >
                      <td className="py-2.5 pr-3 font-mono font-bold text-blue-600 dark:text-cyan-300">
                        {emp.spNumber}
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-bold">{emp.fullName}</div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          {emp.registeredPhone || "No phone"}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-bold text-slate-700 dark:text-slate-200">
                          {emp.department || "DISPATCH"}
                        </div>
                        <div
                          className={`inline-flex items-center gap-1 text-[10px] font-extrabold ${
                            !emp.skillMatrix || emp.skillMatrix === "UNVERIFIED"
                              ? "px-2 py-0.5 mt-0.5 rounded-full bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-400/45"
                              : "text-violet-700 dark:text-violet-300"
                          }`}
                        >
                          <Award className="w-2.5 h-2.5" />
                          {emp.skillMatrix || "UNVERIFIED"}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                            !emp.isMasterActive
                              ? "bg-slate-400/20 text-slate-600 dark:text-slate-400"
                              : emp.accountStatus === "ACTIVE"
                                ? "bg-teal-500/20 text-teal-800 dark:text-teal-200 border border-teal-400/35"
                                : emp.accountStatus === "PENDING_APPROVAL"
                                  ? "bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-400/35"
                                  : emp.accountStatus === "REJECTED"
                                    ? "bg-rose-500/20 text-rose-700 dark:text-rose-200 border border-rose-400/35"
                                    : "bg-slate-500/15 text-slate-600 dark:text-slate-300"
                          }`}
                        >
                          {!emp.isMasterActive ? "INACTIVE" : emp.accountStatus}
                        </span>
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                        <button
                          type="button"
                          onClick={() => openSafetyPassViewer(emp)}
                          className="px-2 py-1 rounded-lg bg-teal-500/15 border border-teal-400/30 text-teal-700 dark:text-teal-300 font-bold hover:bg-teal-500/25 cursor-pointer inline-flex items-center gap-1"
                        >
                          <ShieldCheck className="w-3 h-3" /> Pass
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setReregisterEmp(emp)}
                          className="px-2 py-1 rounded-lg bg-violet-500/15 border border-violet-400/30 text-violet-700 dark:text-violet-300 font-bold hover:bg-violet-500/25 cursor-pointer inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" /> Re-register
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingEmp(emp);
                            setEditForm({
                              fullName: emp.fullName,
                              department: emp.department || "DISPATCH",
                              skillMatrix: emp.skillMatrix || "UNVERIFIED",
                              phoneNumber: emp.registeredPhone || "",
                              uanNumber: emp.uanNumber || "",
                              esicNumber: emp.esicNumber || "",
                              accountStatus: !emp.isMasterActive
                                ? "DEACTIVATED"
                                : emp.isRegistered
                                  ? emp.accountStatus
                                  : "ACTIVE",
                              resetPassword: "",
                            });
                          }}
                          className="px-2 py-1 rounded-lg bg-blue-500/15 border border-blue-400/30 text-blue-700 dark:text-cyan-300 font-bold hover:bg-blue-500/25 cursor-pointer inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3 h-3" /> Edit
                        </button>
                        {emp.isMasterActive && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              postAdmin({
                                action: "REMOVE_EMPLOYEE",
                                spNumber: emp.spNumber,
                              })
                            }
                            className="px-2 py-1 rounded-lg bg-rose-500/15 border border-rose-400/30 text-rose-700 dark:text-rose-300 font-bold hover:bg-rose-500/25 cursor-pointer inline-flex items-center gap-1"
                          >
                            <UserX className="w-3 h-3" /> Deactivate
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {pagedEmployees.length === 0 && (
                    <tr>
                      <td
                        colSpan={5}
                        className="py-6 text-center text-slate-500 dark:text-slate-400"
                      >
                        No employees found. Add employees above or import an
                        Excel sheet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between text-xs pt-2">
                <span className="text-slate-500 dark:text-slate-400">
                  Page {empPage} of {totalPages}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={empPage <= 1}
                    onClick={() => setEmpPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1 rounded-full lg-btn-glass disabled:opacity-40 cursor-pointer"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={empPage >= totalPages}
                    onClick={() =>
                      setEmpPage((p) => Math.min(totalPages, p + 1))
                    }
                    className="px-3 py-1 rounded-full lg-btn-glass disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </LiquidGlassCard>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3B: SAFETY PASS MANAGEMENT DASHBOARD                          */}
      {/* ================================================================= */}
      {tab === "SAFETY_PASS" && (
        <AdminSafetyPassSection
          onRefreshGlobal={onRefresh}
          onNotice={onNotice}
          initialSelectedSp={deepLinkSafetyPassSp}
          onConsumedInitialSp={() => setDeepLinkSafetyPassSp(null)}
        />
      )}

      {/* ================================================================= */}
      {/* TAB 4: SALARY MODIFICATION                                        */}
      {/* ================================================================= */}
      {tab === "SALARY_MODIFICATION" && (
        <AdminSalarySection
          employeesList={activeEmployeesList}
          onNotice={onNotice}
        />
      )}

      {/* ================================================================= */}
      {/* TAB 5: DUTY PUNCH MODIFICATION                                    */}
      {/* ================================================================= */}
      {tab === "DUTY_PUNCH_MODIFICATION" && (
        <AdminDutyCalendarSection
          employeesList={data.employees}
          onNotice={onNotice}
          onDataChanged={onRefresh}
        />
      )}

      {/* ================================================================= */}
      {/* TAB 6: ADS (LOGIN SCREEN ADVERTISEMENT MANAGER)                   */}
      {/* ================================================================= */}
      {tab === "ADS" && <AdminAdsSection onNotice={onNotice} />}

      {/* ================================================================= */}
      {/* TAB 7: ANDROID APP UPDATES (IN-APP APK UPDATE CONTROLLER)         */}
      {/* ================================================================= */}
      {tab === "APP_UPDATES" && <AdminAppUpdateSection onNotice={onNotice} />}

      {/* EDIT EMPLOYEE LIQUID GLASS MODAL */}
      {editingEmp && (
        <div className="fixed inset-0 z-[120] lg-modal-backdrop flex items-center justify-center p-4">
          <LiquidGlassCard className="lg-modal-enter w-full max-w-md rounded-[2rem] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-extrabold">
                Edit Employee — {editingEmp.spNumber}
              </h4>
              <button
                type="button"
                onClick={() => setEditingEmp(null)}
                className="w-8 h-8 lg-circle-btn flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2.5">
              <input
                type="text"
                value={editForm.fullName}
                onChange={(e) =>
                  setEditForm({ ...editForm, fullName: e.target.value })
                }
                placeholder="Full Name"
                className="w-full rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={editForm.skillMatrix}
                  onChange={(e) =>
                    setEditForm({ ...editForm, skillMatrix: e.target.value })
                  }
                  className="rounded-xl px-3 py-2 text-xs font-bold lg-input text-slate-900 dark:text-white"
                >
                  {editForm.skillMatrix === "UNVERIFIED" && (
                    <option value="UNVERIFIED">
                      UNVERIFIED (Confirm Skill)
                    </option>
                  )}
                  <option value="SKILLED">SKILLED</option>
                  <option value="SEMISKILLED">SEMISKILLED</option>
                  <option value="UNSKILLED">UNSKILLED</option>
                </select>
                <input
                  type="text"
                  value={editForm.department}
                  onChange={(e) =>
                    setEditForm({ ...editForm, department: e.target.value })
                  }
                  placeholder="Department (DISPATCH)"
                  className="rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
                />
              </div>
              <input
                type="tel"
                value={editForm.phoneNumber}
                onChange={(e) =>
                  setEditForm({ ...editForm, phoneNumber: e.target.value })
                }
                placeholder="Phone Number"
                className="w-full rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={editForm.uanNumber}
                  onChange={(e) =>
                    setEditForm({ ...editForm, uanNumber: e.target.value })
                  }
                  placeholder="UAN Number"
                  className="rounded-xl px-3 py-2 text-xs font-mono lg-input text-slate-900 dark:text-white"
                />
                <input
                  type="text"
                  value={editForm.esicNumber}
                  onChange={(e) =>
                    setEditForm({ ...editForm, esicNumber: e.target.value })
                  }
                  placeholder="ESIC Number"
                  className="rounded-xl px-3 py-2 text-xs font-mono lg-input text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 block">
                  Account Status
                </label>
                <select
                  value={editForm.accountStatus}
                  onChange={(e) =>
                    setEditForm({ ...editForm, accountStatus: e.target.value })
                  }
                  className="w-full rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="PENDING_APPROVAL">PENDING_APPROVAL</option>
                  <option value="DEACTIVATED">DEACTIVATED</option>
                  <option value="REJECTED">REJECTED</option>
                </select>
              </div>
              <PasswordInput
                inputSize="compact"
                autoComplete="new-password"
                leftIcon={<KeyRound className="w-3.5 h-3.5" />}
                value={editForm.resetPassword}
                onChange={(e) =>
                  setEditForm({ ...editForm, resetPassword: e.target.value })
                }
                placeholder="Reset Password (optional, min 6 chars)"
              />
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const ok = await postAdmin({
                  action: "UPDATE_EMPLOYEE",
                  employeeId: editingEmp.id,
                  ...editForm,
                  isMasterActive: editForm.accountStatus !== "DEACTIVATED",
                });
                if (ok) setEditingEmp(null);
              }}
              className="w-full py-2.5 rounded-xl lg-btn lg-btn-electric text-xs font-extrabold cursor-pointer"
            >
              Save Changes
            </button>
          </LiquidGlassCard>
        </div>
      )}

      {/* RE-REGISTER EMPLOYEE CONFIRMATION MODAL */}
      {reregisterEmp && (
        <div className="fixed inset-0 z-[120] lg-modal-backdrop flex items-center justify-center p-4">
          <LiquidGlassCard className="lg-modal-enter w-full max-w-md rounded-[2rem] p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-violet-500" />
                <span>Re-register Employee</span>
              </h4>
              <button
                type="button"
                disabled={busy}
                onClick={() => setReregisterEmp(null)}
                className="w-8 h-8 lg-circle-btn flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3.5 rounded-2xl lg-subpanel space-y-1.5 text-xs">
              <div className="font-extrabold text-slate-900 dark:text-white">
                {reregisterEmp.fullName}
              </div>
              <div className="font-mono text-blue-600 dark:text-cyan-300 font-bold">
                {reregisterEmp.spNumber} ·{" "}
                {!reregisterEmp.isMasterActive
                  ? "INACTIVE"
                  : reregisterEmp.accountStatus}
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 pt-1 leading-relaxed">
                This resets only the employee&apos;s login account and face
                recognition enrollment so they can complete fresh registration on
                the Register page (and reactivates their master record if
                inactive). Their master employee profile, Safety Pass,
                attendance history, and salary records will remain untouched.
              </p>
            </div>
            <div className="flex gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => setReregisterEmp(null)}
                className="flex-1 py-2.5 rounded-xl lg-btn-glass text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const ok = await postAdmin({
                    action: "ALLOW_REREGISTER",
                    spNumber: reregisterEmp.spNumber,
                  });
                  if (ok) setReregisterEmp(null);
                }}
                className="flex-1 py-2.5 rounded-xl lg-btn lg-btn-violet text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                {busy ? "Processing..." : "Allow Re-register"}
              </button>
            </div>
          </LiquidGlassCard>
        </div>
      )}

      {Boolean(passViewer) && (
        <SafetyPassModal
          isOpen={Boolean(passViewer)}
          onClose={() => {
            passAbortRef.current?.abort();
            setPassViewer(null);
          }}
          employeeName={passViewer?.employeeName || ""}
          spNumber={passViewer?.spNumber || ""}
          safetyPass={passViewer?.safetyPass || null}
          loading={Boolean(passViewer?.loading)}
          downloadUrl={
            passViewer?.spNumber
              ? `/api/safety-pass?download=1&spNumber=${encodeURIComponent(passViewer.spNumber)}`
              : undefined
          }
          onRefresh={() => {
            if (!passViewer) return;
            const match = (data?.employees || []).find(
              (e) => e.spNumber === passViewer.spNumber
            );
            if (match) void openSafetyPassViewer(match);
          }}
        />
      )}
    </div>
  );
}
