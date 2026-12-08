"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  Users,
  ClipboardCheck,
  CalendarClock,
  ShieldCheck,
  BarChart3,
  History,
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
} from "lucide-react";
import AttendanceCalendar, {
  CalendarAttendanceItem,
} from "./AttendanceCalendar";
import ReportsSection from "./ReportsSection";
import SafetyPassModal, { SafetyPassData } from "./SafetyPassModal";
import LiquidGlassCard from "./LiquidGlassCard";

export interface AdminEmployee {
  id: number;
  spNumber: string;
  fullName: string;
  department: string;
  designation: string;
  phoneNumber: string | null;
  registeredPhone: string;
  defaultShift: string;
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
    dutyInFaceScore: string | null;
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
  | "DUTY_SHIFTS"
  | "SAFETY_PASS"
  | "REPORTS"
  | "AUDITS";

interface AdminConsoleProps {
  data: AdminDashboardPayload | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onNotice: (type: "success" | "error", msg: string) => void;
}

const PAGE_SIZE = 20;

export default function AdminConsole({
  data,
  loading,
  onRefresh,
  onNotice,
}: AdminConsoleProps) {
  const [tab, setTab] = useState<AdminTab>("OVERVIEW");
  const [busy, setBusy] = useState(false);

  const [empSearch, setEmpSearch] = useState("");
  const [empPage, setEmpPage] = useState(1);

  const [newEmp, setNewEmp] = useState({
    spNumber: "",
    fullName: "",
    department: "Operations Division",
    designation: "",
    phoneNumber: "",
    defaultShift: "A",
  });

  const [editingEmp, setEditingEmp] = useState<AdminEmployee | null>(null);
  const [editForm, setEditForm] = useState({
    fullName: "",
    department: "",
    designation: "",
    phoneNumber: "",
    defaultShift: "A",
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

  const now = new Date();
  const [attSp, setAttSp] = useState("");
  const [attYear, setAttYear] = useState(now.getFullYear());
  const [attMonth, setAttMonth] = useState(now.getMonth() + 1);
  const [attRecords, setAttRecords] = useState<CalendarAttendanceItem[]>([]);
  const [dutyForm, setDutyForm] = useState({
    dutyDate: now.toISOString().slice(0, 10),
    shiftCode: "A",
    dutyInTime: "06:00 AM",
    dutyOutTime: "02:00 PM",
    remarks: "",
  });

  const [shiftForm, setShiftForm] = useState({
    spNumber: "",
    shiftCode: "A",
    dutyDate: now.toISOString().slice(0, 10),
    notes: "",
  });

  const [linkSpInput, setLinkSpInput] = useState("");

  const [passViewer, setPassViewer] = useState<{
    employeeName: string;
    spNumber: string;
    safetyPass: SafetyPassData | null;
    loading?: boolean;
  } | null>(null);

  const calAbortRef = useRef<AbortController | null>(null);
  const passAbortRef = useRef<AbortController | null>(null);

  const openSafetyPassViewer = async (emp: AdminEmployee) => {
    passAbortRef.current?.abort();
    if (!emp.safetyPass) {
      setPassViewer({
        employeeName: emp.fullName,
        spNumber: emp.spNumber,
        safetyPass: null,
        loading: false,
      });
      return;
    }
    if (emp.safetyPass.passImageData) {
      setPassViewer({
        employeeName: emp.fullName,
        spNumber: emp.spNumber,
        safetyPass: emp.safetyPass,
        loading: false,
      });
      return;
    }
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
        safetyPass: json.safetyPass || emp.safetyPass,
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

  const loadEmployeeCalendar = useCallback(async () => {
    calAbortRef.current?.abort();
    if (!attSp) {
      setAttRecords([]);
      return;
    }
    const controller = new AbortController();
    calAbortRef.current = controller;
    try {
      const res = await fetch(
        `/api/duty?spNumber=${encodeURIComponent(attSp)}&year=${attYear}&month=${attMonth}`,
        { signal: controller.signal, cache: "no-store" }
      );
      const json = await res.json();
      if (!controller.signal.aborted && res.ok && Array.isArray(json.records)) {
        setAttRecords(json.records);
      }
    } catch {
      // ignore aborted or transient
    }
  }, [attSp, attYear, attMonth]);

  useEffect(() => {
    if (tab === "DUTY_SHIFTS" && attSp) {
      const id = setTimeout(() => {
        void loadEmployeeCalendar();
      }, 0);
      return () => clearTimeout(id);
    }
  }, [tab, attSp, attYear, attMonth, loadEmployeeCalendar]);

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
      });
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  // Precompute normalized lowercase search index once per data refresh for
  // sub-millisecond employee filtering without redundant API calls.
  const indexedEmployees = useMemo(() => {
    const list = data?.employees || [];
    return list.map((e) => ({
      emp: e,
      haystack: `${e.spNumber} ${e.fullName} ${e.designation} ${e.department}`.toLowerCase(),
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

  const tabs: Array<{
    id: AdminTab;
    label: string;
    icon: React.ElementType;
    badge?: number;
  }> = [
    { id: "OVERVIEW", label: "Overview", icon: LayoutGrid },
    {
      id: "APPROVALS",
      label: "Approvals",
      icon: ClipboardCheck,
      badge: data.kpis.pendingDutyApprovals + data.kpis.pendingRegistrations,
    },
    { id: "EMPLOYEES", label: "Employees", icon: Users },
    { id: "DUTY_SHIFTS", label: "Duty & Shifts", icon: CalendarClock },
    { id: "SAFETY_PASS", label: "Safety Pass", icon: ShieldCheck },
    { id: "REPORTS", label: "Reports", icon: BarChart3 },
    { id: "AUDITS", label: "Audit Logs", icon: History },
  ];

  return (
    <div className="space-y-5">
      {/* Floating Spatial Admin Pill Navigation */}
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

      {/* TAB 1: OVERVIEW KPIs */}
      {tab === "OVERVIEW" && (
        <div className="lg-page-enter space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {[
              { label: "Total Employees", value: data.kpis.totalMasterEmployees, accent: "lg-btn lg-btn-electric text-white" },
              { label: "Active Accounts", value: data.kpis.activeEmployees, accent: "lg-btn lg-btn-teal text-white" },
              { label: "Pending Registrations", value: data.kpis.pendingRegistrations, accent: "glass-card lg-holographic-rim bg-amber-500/12 border-amber-400/45 text-amber-800 dark:text-amber-300" },
              { label: "Pending Duty Approvals", value: data.kpis.pendingDutyApprovals, accent: "glass-card lg-holographic-rim bg-violet-500/12 border-violet-400/45 text-violet-800 dark:text-violet-300" },
              { label: "Rejected Accounts", value: data.kpis.rejectedRegistrations, accent: "glass-card lg-holographic-rim bg-rose-500/12 border-rose-400/40 text-rose-700 dark:text-rose-300" },
              { label: "Today Present", value: data.kpis.todayPresentEmployees, accent: "glass-card lg-holographic-rim" },
              { label: "Today OFF Days", value: data.kpis.todayOffEmployees, accent: "glass-card lg-holographic-rim bg-red-500/12 border-red-400/45 text-red-700 dark:text-red-300" },
              { label: "Today On Leave", value: data.kpis.employeesOnLeave, accent: "glass-card lg-holographic-rim" },
              { label: "Total Duty Entries", value: data.kpis.totalDutyEntries, accent: "glass-card lg-holographic-rim" },
              { label: "Approved Employees", value: data.kpis.approvedEmployees, accent: "glass-card lg-holographic-rim" },
            ].map((kpi) => (
              <div
                key={kpi.label}
                className={`rounded-3xl p-4 transition-transform duration-200 hover:-translate-y-0.5 ${kpi.accent}`}
              >
                <p className="text-[11px] font-bold uppercase tracking-wider opacity-80">
                  {kpi.label}
                </p>
                <p className="text-3xl font-black mt-1">{kpi.value}</p>
              </div>
            ))}
          </div>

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
        </div>
      )}

      {/* TAB 2: PENDING APPROVALS */}
      {tab === "APPROVALS" && (
        <div className="lg-page-enter space-y-5">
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
                        {emp.spNumber} · {emp.designation} · {emp.registeredPhone}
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
            <h3 className="text-sm font-extrabold">
              Pending Duty Punches ({data.pendingDutyApprovalsList.length})
            </h3>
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
                          Shift {entry.shiftCode}
                        </span>
                      </div>
                      <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        Date: {entry.dutyDate} · IN: {entry.dutyInTime || "—"} · OUT:{" "}
                        {entry.dutyOutTime || "Pending"}
                        {entry.dutyInFaceScore
                          ? ` · Face: ${entry.dutyInFaceScore}`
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

      {/* TAB 3: EMPLOYEES MASTER + EXCEL IMPORT */}
      {tab === "EMPLOYEES" && (
        <div className="lg-page-enter space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-3">
              <h4 className="text-sm font-extrabold flex items-center gap-2">
                <Plus className="w-4 h-4 text-cyan-400" /> Add Master Employee
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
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
                  placeholder="Full Name *"
                  value={newEmp.fullName}
                  onChange={(e) =>
                    setNewEmp({ ...newEmp, fullName: e.target.value })
                  }
                  className="rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
                />
                <input
                  type="text"
                  placeholder="Designation *"
                  value={newEmp.designation}
                  onChange={(e) =>
                    setNewEmp({ ...newEmp, designation: e.target.value })
                  }
                  className="rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
                />
                <input
                  type="text"
                  placeholder="Department"
                  value={newEmp.department}
                  onChange={(e) =>
                    setNewEmp({ ...newEmp, department: e.target.value })
                  }
                  className="rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
                />
                <input
                  type="tel"
                  placeholder="Phone Number"
                  value={newEmp.phoneNumber}
                  onChange={(e) =>
                    setNewEmp({ ...newEmp, phoneNumber: e.target.value })
                  }
                  className="rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
                />
                <select
                  value={newEmp.defaultShift}
                  onChange={(e) =>
                    setNewEmp({ ...newEmp, defaultShift: e.target.value })
                  }
                  className="rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
                >
                  <option value="A">Shift A (06:00–14:00)</option>
                  <option value="B">Shift B (14:00–22:00)</option>
                  <option value="C">Shift C (22:00–06:00)</option>
                  <option value="G">Shift G (09:00–17:00)</option>
                </select>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const ok = await postAdmin({
                    action: "ADD_EMPLOYEE",
                    ...newEmp,
                  });
                  if (ok) {
                    setNewEmp({
                      spNumber: "",
                      fullName: "",
                      department: "Operations Division",
                      designation: "",
                      phoneNumber: "",
                      defaultShift: "A",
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
                <Upload className="w-4 h-4 text-teal-400" /> Bulk Import Master (.xlsx)
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-300/80">
                Upload an Excel workbook containing columns{" "}
                <span className="font-mono">SAFETYPASSNO / SP Number</span>,{" "}
                <span className="font-mono">EMPNAME</span>, and{" "}
                <span className="font-mono">Designation</span>.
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
                  placeholder="Search SP, name, role..."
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
                    <th className="py-2 pr-3">Designation</th>
                    <th className="py-2 pr-3">Shift</th>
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
                      <td className="py-2.5 pr-3 text-slate-600 dark:text-slate-300">
                        {emp.designation}
                      </td>
                      <td className="py-2.5 pr-3 font-mono font-bold">
                        {emp.defaultShift}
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
                                  : "bg-slate-500/15 text-slate-600 dark:text-slate-300"
                          }`}
                        >
                          {!emp.isMasterActive ? "INACTIVE" : emp.accountStatus}
                        </span>
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingEmp(emp);
                            setEditForm({
                              fullName: emp.fullName,
                              department: emp.department,
                              designation: emp.designation,
                              phoneNumber: emp.registeredPhone || "",
                              defaultShift: emp.defaultShift,
                              accountStatus: emp.accountStatus,
                              resetPassword: "",
                            });
                          }}
                          className="px-2.5 py-1 rounded-lg bg-blue-500/15 border border-blue-400/30 text-blue-700 dark:text-cyan-300 font-bold hover:bg-blue-500/25 cursor-pointer inline-flex items-center gap-1"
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
                            className="px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-400/30 text-rose-700 dark:text-rose-300 font-bold hover:bg-rose-500/25 cursor-pointer inline-flex items-center gap-1"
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
                        colSpan={6}
                        className="py-6 text-center text-slate-500 dark:text-slate-400"
                      >
                        No employees found. Add employees above or import an Excel sheet.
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

      {/* TAB 4: ADMIN DUTY ENTRY & SHIFT MANAGEMENT */}
      {tab === "DUTY_SHIFTS" && (
        <div className="lg-page-enter space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-3">
              <h4 className="text-sm font-extrabold">
                Admin Duty Entry &amp; Attendance Adjustment
              </h4>
              <select
                value={attSp}
                onChange={(e) => setAttSp(e.target.value)}
                className="w-full rounded-xl px-3 py-2.5 text-xs font-semibold lg-input text-slate-900 dark:text-white"
              >
                <option value="">Select Employee (SP Number)...</option>
                {activeEmployeesList.map((e) => (
                  <option key={e.spNumber} value={e.spNumber}>
                    {e.spNumber} — {e.fullName} (Shift {e.defaultShift})
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="date"
                  value={dutyForm.dutyDate}
                  onChange={(e) =>
                    setDutyForm({ ...dutyForm, dutyDate: e.target.value })
                  }
                  className="rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
                />
                <select
                  value={dutyForm.shiftCode}
                  onChange={(e) => {
                    const sc = e.target.value;
                    const defaults: Record<string, [string, string]> = {
                      A: ["06:00 AM", "02:00 PM"],
                      B: ["02:00 PM", "10:00 PM"],
                      C: ["10:00 PM", "06:00 AM"],
                      G: ["09:00 AM", "05:00 PM"],
                      OFF: ["----", "----"],
                      LEAVE: ["------", "------"],
                    };
                    const [inT, outT] = defaults[sc] || ["06:00 AM", "02:00 PM"];
                    setDutyForm({
                      ...dutyForm,
                      shiftCode: sc,
                      dutyInTime: inT,
                      dutyOutTime: outT,
                    });
                  }}
                  className="rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
                >
                  <option value="A">Shift A (06:00–14:00)</option>
                  <option value="B">Shift B (14:00–22:00)</option>
                  <option value="C">Shift C (22:00–06:00 Overnight)</option>
                  <option value="G">Shift G (09:00–17:00)</option>
                  <option value="OFF">OFF Day</option>
                  <option value="LEAVE">Leave</option>
                </select>
                {["A", "B", "C", "G"].includes(dutyForm.shiftCode) && (
                  <>
                    <input
                      type="text"
                      placeholder="IN (e.g. 06:00 AM)"
                      value={dutyForm.dutyInTime}
                      onChange={(e) =>
                        setDutyForm({ ...dutyForm, dutyInTime: e.target.value })
                      }
                      className="rounded-xl px-3 py-2 text-xs font-mono lg-input text-slate-900 dark:text-white"
                    />
                    <input
                      type="text"
                      placeholder="OUT (e.g. 02:00 PM)"
                      value={dutyForm.dutyOutTime}
                      onChange={(e) =>
                        setDutyForm({
                          ...dutyForm,
                          dutyOutTime: e.target.value,
                        })
                      }
                      className="rounded-xl px-3 py-2 text-xs font-mono lg-input text-slate-900 dark:text-white"
                    />
                  </>
                )}
              </div>
              <input
                type="text"
                placeholder="Remarks (optional)"
                value={dutyForm.remarks}
                onChange={(e) =>
                  setDutyForm({ ...dutyForm, remarks: e.target.value })
                }
                className="w-full rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
              />
              <button
                type="button"
                disabled={busy || !attSp}
                onClick={async () => {
                  const ok = await postAdmin({
                    action: "UPSERT_DUTY_RECORD",
                    spNumber: attSp,
                    ...dutyForm,
                  });
                  if (ok) loadEmployeeCalendar();
                }}
                className="w-full py-2.5 rounded-xl lg-btn lg-btn-electric text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                Save &amp; Approve Duty Record
              </button>
            </LiquidGlassCard>

            <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-3">
              <h4 className="text-sm font-extrabold">
                Assign / Change Employee Shift
              </h4>
              <select
                value={shiftForm.spNumber}
                onChange={(e) =>
                  setShiftForm({ ...shiftForm, spNumber: e.target.value })
                }
                className="w-full rounded-xl px-3 py-2.5 text-xs font-semibold lg-input text-slate-900 dark:text-white"
              >
                <option value="">Select Employee...</option>
                {activeEmployeesList.map((e) => (
                  <option key={e.spNumber} value={e.spNumber}>
                    {e.spNumber} — {e.fullName} (Current: {e.defaultShift})
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2.5">
                <select
                  value={shiftForm.shiftCode}
                  onChange={(e) =>
                    setShiftForm({ ...shiftForm, shiftCode: e.target.value })
                  }
                  className="rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
                >
                  <option value="A">Shift A (06:00–14:00)</option>
                  <option value="B">Shift B (14:00–22:00)</option>
                  <option value="C">Shift C (22:00–06:00)</option>
                  <option value="G">Shift G (09:00–17:00)</option>
                </select>
                <input
                  type="date"
                  value={shiftForm.dutyDate}
                  onChange={(e) =>
                    setShiftForm({ ...shiftForm, dutyDate: e.target.value })
                  }
                  className="rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
                />
              </div>
              <input
                type="text"
                placeholder="Shift change notes"
                value={shiftForm.notes}
                onChange={(e) =>
                  setShiftForm({ ...shiftForm, notes: e.target.value })
                }
                className="w-full rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
              />
              <button
                type="button"
                disabled={busy || !shiftForm.spNumber}
                onClick={() =>
                  postAdmin({ action: "ASSIGN_SHIFT", ...shiftForm })
                }
                className="w-full py-2.5 rounded-xl lg-btn lg-btn-teal text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                Update Shift Assignment
              </button>
            </LiquidGlassCard>
          </div>

          {attSp && (
            <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-extrabold">
                  Attendance Calendar — {attSp} (Click any date to edit)
                </h4>
                <div className="flex items-center gap-2">
                  <select
                    value={attMonth}
                    onChange={(e) => setAttMonth(Number(e.target.value))}
                    className="rounded-xl px-2.5 py-1.5 text-xs lg-input text-slate-900 dark:text-white"
                  >
                    {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                      <option key={m} value={m}>
                        Month {m}
                      </option>
                    ))}
                  </select>
                  <select
                    value={attYear}
                    onChange={(e) => setAttYear(Number(e.target.value))}
                    className="rounded-xl px-2.5 py-1.5 text-xs lg-input text-slate-900 dark:text-white"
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
              <AttendanceCalendar
                year={attYear}
                month={attMonth}
                items={attRecords}
                selectable
                selectedDate={dutyForm.dutyDate}
                onSelectDate={(dateStr, item) => {
                  setDutyForm({
                    dutyDate: dateStr,
                    shiftCode: item?.shiftCode || "A",
                    dutyInTime: item?.dutyInTime || "06:00 AM",
                    dutyOutTime: item?.dutyOutTime || "02:00 PM",
                    remarks: "",
                  });
                }}
              />
            </LiquidGlassCard>
          )}
        </div>
      )}

      {/* TAB 5: SAFETY PASS MANAGEMENT */}
      {tab === "SAFETY_PASS" && (
        <LiquidGlassCard className="lg-page-enter rounded-[2rem] p-5 sm:p-6 space-y-4">
          <h3 className="text-sm font-extrabold">
            Employee Safety Pass Certificates
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {activeEmployeesList.map((emp) => (
              <div
                key={emp.spNumber}
                className="p-4 rounded-2xl lg-subpanel space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold truncate">{emp.fullName}</p>
                    <p className="text-xs font-mono text-blue-600 dark:text-cyan-300">
                      {emp.spNumber}
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                      emp.safetyPass
                        ? "bg-teal-500/20 text-teal-800 dark:text-teal-200 border border-teal-400/35"
                        : "bg-slate-400/20 text-slate-500"
                    }`}
                  >
                    {emp.safetyPass ? "Active" : "None"}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openSafetyPassViewer(emp)}
                    className="flex-1 py-2 rounded-xl lg-btn-glass text-xs font-bold cursor-pointer"
                  >
                    View Pass
                  </button>
                  <label className="flex-1 py-2 rounded-xl lg-btn lg-btn-electric text-xs font-bold text-center cursor-pointer">
                    Upload JPG/PNG
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => handleSafetyPassFile(emp.spNumber, e)}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>
        </LiquidGlassCard>
      )}

      {/* TAB 6: REPORTS & ANALYTICS */}
      {tab === "REPORTS" && (
        <div className="lg-page-enter">
          <ReportsSection
            employeesList={data.employees.map((e) => ({
              spNumber: e.spNumber,
              fullName: e.fullName,
            }))}
          />
        </div>
      )}

      {/* TAB 7: AUDIT LOGS */}
      {tab === "AUDITS" && (
        <LiquidGlassCard className="lg-page-enter rounded-[2rem] p-5 sm:p-6 space-y-3">
          <h3 className="text-sm font-extrabold">
            Immutable Security &amp; Operations Audit Trail
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/15 text-[10px] uppercase text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3">Timestamp (IST)</th>
                  <th className="py-2 pr-3">Actor</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2">Target</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/40 dark:divide-white/10">
                {data.auditLogsList.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 pr-3 font-mono text-[11px] whitespace-nowrap">
                      {log.timestampIst}
                    </td>
                    <td className="py-2.5 pr-3 font-semibold">
                      {log.actorRole}:{log.actorIdentifier}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-blue-600 dark:text-cyan-300">
                      {log.actionType}
                    </td>
                    <td className="py-2.5 font-mono text-[11px]">
                      {log.targetEntity} ({log.targetIdentifier})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </LiquidGlassCard>
      )}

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
              <input
                type="text"
                value={editForm.designation}
                onChange={(e) =>
                  setEditForm({ ...editForm, designation: e.target.value })
                }
                placeholder="Designation"
                className="w-full rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
              />
              <input
                type="text"
                value={editForm.department}
                onChange={(e) =>
                  setEditForm({ ...editForm, department: e.target.value })
                }
                placeholder="Department"
                className="w-full rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
              />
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
                <select
                  value={editForm.defaultShift}
                  onChange={(e) =>
                    setEditForm({ ...editForm, defaultShift: e.target.value })
                  }
                  className="rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
                >
                  <option value="A">Shift A</option>
                  <option value="B">Shift B</option>
                  <option value="C">Shift C</option>
                  <option value="G">Shift G</option>
                </select>
                <select
                  value={editForm.accountStatus}
                  onChange={(e) =>
                    setEditForm({ ...editForm, accountStatus: e.target.value })
                  }
                  className="rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="PENDING_APPROVAL">PENDING_APPROVAL</option>
                  <option value="DEACTIVATED">DEACTIVATED</option>
                  <option value="REJECTED">REJECTED</option>
                </select>
              </div>
              <div className="relative">
                <KeyRound className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="password"
                  value={editForm.resetPassword}
                  onChange={(e) =>
                    setEditForm({ ...editForm, resetPassword: e.target.value })
                  }
                  placeholder="Reset Password (optional, min 6 chars)"
                  className="w-full pl-8 pr-3 py-2 text-xs rounded-xl lg-input text-slate-900 dark:text-white"
                />
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                const ok = await postAdmin({
                  action: "UPDATE_EMPLOYEE",
                  employeeId: editingEmp.id,
                  ...editForm,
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
      />
    </div>
  );
}
