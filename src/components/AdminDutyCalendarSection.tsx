"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Search,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  Save,
  X,
  Loader2,
  UserCheck,
  ShieldAlert,
  Moon,
} from "lucide-react";
import LiquidGlassCard from "./LiquidGlassCard";
import type { AdminEmployee } from "./AdminConsole";
import type { AdminDutyCalendarDayRecord } from "@/app/api/admin/duty-calendar/route";

interface AdminDutyCalendarSectionProps {
  employeesList: AdminEmployee[];
  onNotice: (type: "success" | "error", msg: string) => void;
  onDataChanged: () => Promise<void>;
}

interface MonthlyCalendarPayload {
  employee: {
    id: number;
    spNumber: string;
    fullName: string;
    department: string;
    skillMatrix: string;
    isMasterActive: boolean;
  };
  year: number;
  month: number;
  todayDateIst: string;
  days: AdminDutyCalendarDayRecord[];
  summary: {
    approvedDays: number;
    pendingDays: number;
    missingPunchDays: number;
    offDays: number;
    leaveDays: number;
  };
}

const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const SHIFT_OPTIONS = [
  { code: "A", label: "Shift A (06:00 AM – 02:00 PM)", overnight: false },
  { code: "B", label: "Shift B (02:00 PM – 10:00 PM)", overnight: false },
  {
    code: "C",
    label: "Shift C (10:00 PM – 06:00 AM Next Day)",
    overnight: true,
  },
  { code: "G", label: "Shift G (09:00 AM – 05:00 PM)", overnight: false },
  { code: "OFF", label: "OFF DAY (No Duty / No Punch Required)", overnight: false },
] as const;

type AdminCalendarShiftCode = "A" | "B" | "C" | "G" | "OFF";

const SHIFT_BADGE_THEME: Record<string, { border: string; bg: string; tag: string }> = {
  A: {
    border: "border-l-emerald-500",
    bg: "bg-emerald-500/12 dark:bg-emerald-500/16 border-emerald-400/40",
    tag: "bg-gradient-to-r from-emerald-600 to-teal-500 text-white",
  },
  B: {
    border: "border-l-emerald-500",
    bg: "bg-emerald-500/12 dark:bg-emerald-500/16 border-emerald-400/40",
    tag: "bg-gradient-to-r from-emerald-600 to-cyan-500 text-white",
  },
  C: {
    border: "border-l-emerald-600",
    bg: "bg-emerald-500/14 dark:bg-emerald-500/18 border-emerald-400/45",
    tag: "bg-gradient-to-r from-emerald-700 to-blue-600 text-white",
  },
  G: {
    border: "border-l-emerald-500",
    bg: "bg-emerald-500/12 dark:bg-emerald-500/16 border-emerald-400/40",
    tag: "bg-gradient-to-r from-teal-600 to-emerald-500 text-white",
  },
  OFF: {
    border: "border-l-red-600",
    bg: "bg-red-500/16 dark:bg-red-500/24 border-red-400/60",
    tag: "bg-red-600 text-white",
  },
  LEAVE: {
    border: "border-l-amber-500",
    bg: "bg-amber-500/14 dark:bg-amber-500/18 border-amber-400/50",
    tag: "bg-amber-500 text-slate-950",
  },
};

function addDaysUtc(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(
    2,
    "0"
  )}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function formatTime24Preview(time24: string): string {
  if (!time24 || !/^\d{2}:\d{2}$/.test(time24)) return "—";
  const [hStr, mStr] = time24.split(":");
  const h24 = parseInt(hStr, 10);
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, "0")}:${mStr} ${period}`;
}

export default function AdminDutyCalendarSection({
  employeesList,
  onNotice,
  onDataChanged,
}: AdminDutyCalendarSectionProps) {
  const now = new Date();
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedSp, setSelectedSp] = useState<string>("");
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [jumpDate, setJumpDate] = useState("");

  const [calendarData, setCalendarData] =
    useState<MonthlyCalendarPayload | null>(null);
  const [loadingCal, setLoadingCal] = useState(false);

  // Day edit modal state
  const [editingDate, setEditingDate] = useState<string | null>(null);
  const [editingRecord, setEditingRecord] =
    useState<AdminDutyCalendarDayRecord | null>(null);
  const [formDutyDate, setFormDutyDate] = useState("");
  const [formShift, setFormShift] = useState<AdminCalendarShiftCode>("A");
  const [formIn24, setFormIn24] = useState("");
  const [formOut24, setFormOut24] = useState("");
  const [formOutNextDay, setFormOutNextDay] = useState(false);
  const [formRemarks, setFormRemarks] = useState("");
  const [modalError, setModalError] = useState<string | null>(null);
  const [confirmMode, setConfirmMode] = useState<
    null | "SAVE_OVERWRITE" | "SAVE_OFF_DAY" | "DELETE" | "REMOVE_OFF_DAY"
  >(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = employeesList || [];
    if (!q) return list.slice(0, 12);
    return list
      .filter(
        (e) =>
          e.spNumber.toLowerCase().includes(q) ||
          e.fullName.toLowerCase().includes(q)
      )
      .slice(0, 20);
  }, [employeesList, searchQuery]);

  const loadCalendar = useCallback(
    async (sp: string, targetYear: number, targetMonth: number) => {
      if (!sp) return;
      setLoadingCal(true);
      try {
        const qs = new URLSearchParams({
          spNumber: sp,
          year: String(targetYear),
          month: String(targetMonth),
        });
        const res = await fetch(`/api/admin/duty-calendar?${qs.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (!res.ok) {
          onNotice("error", json.error || "Failed to load employee calendar.");
          setCalendarData(null);
          return;
        }
        setCalendarData(json as MonthlyCalendarPayload);
      } catch {
        onNotice("error", "Network error loading duty punch calendar.");
      } finally {
        setLoadingCal(false);
      }
    },
    [onNotice]
  );

  useEffect(() => {
    if (!selectedSp) return;
    const timer = setTimeout(() => {
      void loadCalendar(selectedSp, year, month);
    }, 0);
    return () => clearTimeout(timer);
  }, [selectedSp, year, month, loadCalendar]);

  const dayMap = useMemo(() => {
    const m = new Map<string, AdminDutyCalendarDayRecord>();
    for (const d of calendarData?.days || []) {
      m.set(d.dutyDate, d);
    }
    return m;
  }, [calendarData?.days]);

  const openDayModal = (
    dateStr: string,
    existing: AdminDutyCalendarDayRecord | null
  ) => {
    setEditingDate(dateStr);
    setEditingRecord(existing);
    setFormDutyDate(dateStr);
    const existingShift = existing?.shiftCode?.toUpperCase() || "A";
    const isExistingOff =
      Boolean(existing?.isOffDay) ||
      existingShift === "OFF" ||
      existing?.attendanceStatus === "OFF";
    const safeShift: AdminCalendarShiftCode = isExistingOff
      ? "OFF"
      : existingShift === "A" ||
          existingShift === "B" ||
          existingShift === "C" ||
          existingShift === "G"
        ? existingShift
        : "A";
    setFormShift(safeShift);
    setFormIn24(isExistingOff ? "" : existing?.punchInTime24 || "");
    setFormOut24(isExistingOff ? "" : existing?.punchOutTime24 || "");
    setFormOutNextDay(
      !isExistingOff &&
        (Boolean(existing?.isOvernightOut) ||
          (safeShift === "C" &&
            Boolean(existing?.punchOutTime24) &&
            (existing?.punchOutTime24 || "") < "12:00"))
    );
    setFormRemarks(existing?.remarks || "");
    setModalError(null);
    setConfirmMode(null);
    setDeleteReason("");
  };

  const closeDayModal = () => {
    if (submitting) return;
    setEditingDate(null);
    setEditingRecord(null);
    setModalError(null);
    setConfirmMode(null);
  };

  const handleShiftChange = (nextShift: AdminCalendarShiftCode) => {
    setFormShift(nextShift);
    if (nextShift === "OFF") {
      setFormOutNextDay(false);
    } else if (nextShift === "C") {
      // Automatically use next calendar day when Shift C has morning punch-out
      if (formOut24 && (formOut24 < "12:00" || (formIn24 && formOut24 <= formIn24))) {
        setFormOutNextDay(true);
      }
    } else {
      setFormOutNextDay(false);
    }
    setModalError(null);
    setConfirmMode(null);
  };

  const handleOutTimeChange = (nextOut: string) => {
    setFormOut24(nextOut);
    if (
      formShift === "C" &&
      nextOut &&
      (nextOut < "12:00" || (formIn24 && nextOut <= formIn24))
    ) {
      setFormOutNextDay(true);
    }
    setConfirmMode(null);
  };

  const resolvedOutDate = useMemo(() => {
    if (!formOut24 || !formDutyDate) return "";
    return formOutNextDay ? addDaysUtc(formDutyDate, 1) : formDutyDate;
  }, [formOut24, formDutyDate, formOutNextDay]);

  const editingIsOffDay = Boolean(
    editingRecord &&
      (editingRecord.isOffDay ||
        editingRecord.shiftCode.toUpperCase() === "OFF" ||
        editingRecord.attendanceStatus === "OFF")
  );

  const executeSaveOffDay = async (confirmOverwrite: boolean) => {
    if (!selectedSp || !formDutyDate) return;
    setModalError(null);

    if (editingIsOffDay && formDutyDate === editingDate) {
      setModalError(
        `Off Day is already recorded for ${selectedSp} on ${formDutyDate}. Remove it below or switch to a working shift (A/B/C/G) to modify.`
      );
      return;
    }

    if (!confirmOverwrite) {
      setConfirmMode("SAVE_OFF_DAY");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/duty-calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SAVE_OFF_DAY",
          spNumber: selectedSp,
          dutyDate: formDutyDate,
          remarks: formRemarks,
          confirmOverwrite: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.requiresConfirmation) {
          setConfirmMode("SAVE_OFF_DAY");
          return;
        }
        setModalError(json.error || "Failed to save Off Day.");
        return;
      }

      onNotice("success", json.message || "Off Day saved successfully.");
      setEditingDate(null);
      setEditingRecord(null);
      setConfirmMode(null);

      const [savedY, savedM] = formDutyDate.split("-").map(Number);
      if (savedY && savedM && (savedY !== year || savedM !== month)) {
        setYear(savedY);
        setMonth(savedM);
      } else {
        await loadCalendar(selectedSp, year, month);
      }
      await onDataChanged();
    } catch {
      setModalError("Network error while saving Off Day.");
    } finally {
      setSubmitting(false);
    }
  };

  const executeRemoveOffDay = async () => {
    if (!selectedSp || !editingDate) return;
    setModalError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/duty-calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REMOVE_OFF_DAY",
          spNumber: selectedSp,
          dutyDate: editingDate,
          reason: deleteReason.trim(),
          confirmDelete: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setModalError(json.error || "Failed to remove Off Day.");
        return;
      }

      onNotice("success", json.message || "Off Day removed successfully.");
      setEditingDate(null);
      setEditingRecord(null);
      setConfirmMode(null);
      await loadCalendar(selectedSp, year, month);
      await onDataChanged();
    } catch {
      setModalError("Network error while removing Off Day.");
    } finally {
      setSubmitting(false);
    }
  };

  const executeSave = async (confirmOverwrite: boolean) => {
    if (!selectedSp || !editingDate) return;
    setModalError(null);

    if (formShift === "OFF") {
      await executeSaveOffDay(confirmOverwrite);
      return;
    }

    if (!formIn24 && !formOut24) {
      setModalError("Enter at least a Punch-IN time or Punch-OUT time.");
      return;
    }

    if (editingRecord && !confirmOverwrite) {
      setConfirmMode("SAVE_OVERWRITE");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/duty-calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SAVE_DUTY_PUNCH",
          spNumber: selectedSp,
          originalDutyDate: editingDate,
          dutyDate: formDutyDate,
          dutyEntryId: editingRecord?.dutyEntryId ?? null,
          approvedAttendanceId: editingRecord?.approvedAttendanceId ?? null,
          shiftCode: formShift,
          punchInTime24: formIn24 || null,
          punchOutTime24: formOut24 || null,
          punchOutDate: formOut24 ? resolvedOutDate : null,
          remarks: formRemarks,
          confirmOverwrite,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.requiresConfirmation) {
          setConfirmMode("SAVE_OVERWRITE");
          return;
        }
        setModalError(json.error || "Failed to save duty punch.");
        return;
      }

      onNotice("success", json.message || "Duty punch saved successfully.");
      setEditingDate(null);
      setEditingRecord(null);
      setConfirmMode(null);

      // If date moved into another month, switch view to that month cleanly
      const [savedY, savedM] = formDutyDate.split("-").map(Number);
      if (savedY && savedM && (savedY !== year || savedM !== month)) {
        setYear(savedY);
        setMonth(savedM);
      } else {
        await loadCalendar(selectedSp, year, month);
      }
      await onDataChanged();
    } catch {
      setModalError("Network error while saving duty punch.");
    } finally {
      setSubmitting(false);
    }
  };

  const executeRemove = async () => {
    if (!selectedSp || !editingDate || !editingRecord) return;
    setModalError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/duty-calendar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REMOVE_DUTY_PUNCH",
          spNumber: selectedSp,
          dutyDate: editingDate,
          dutyEntryId: editingRecord.dutyEntryId,
          approvedAttendanceId: editingRecord.approvedAttendanceId,
          reason: deleteReason.trim(),
          confirmDelete: true,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setModalError(json.error || "Failed to remove duty entry.");
        return;
      }

      onNotice("success", json.message || "Duty punch entry removed.");
      setEditingDate(null);
      setEditingRecord(null);
      setConfirmMode(null);
      await loadCalendar(selectedSp, year, month);
      await onDataChanged();
    } catch {
      setModalError("Network error while removing duty entry.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleJumpToDate = (val: string) => {
    setJumpDate(val);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return;
    const [y, m] = val.split("-").map(Number);
    if (y >= 2020 && y <= 2100 && m >= 1 && m <= 12) {
      setYear(y);
      setMonth(m);
    }
  };

  const handlePrevMonth = () => {
    if (month === 1) {
      setYear((y) => y - 1);
      setMonth(12);
    } else {
      setMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (month === 12) {
      setYear((y) => y + 1);
      setMonth(1);
    } else {
      setMonth((m) => m + 1);
    }
  };

  // Calendar grid computation
  const firstWeekday = new Date(year, month - 1, 1).getDay();
  const daysInMonth = new Date(year, month, 0).getDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  const cells: Array<number | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  const selectedEmpObj = useMemo(
    () => (employeesList || []).find((e) => e.spNumber === selectedSp) || null,
    [employeesList, selectedSp]
  );

  return (
    <div className="lg-page-enter space-y-5">
      {/* SECTION A: EMPLOYEE SEARCH & MONTH / DATE SELECTOR */}
      <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-black flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-cyan-500" />
              <span>DUTY PUNCH MODIFICATION</span>
            </h3>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
              Search an employee by SP Number or Name, pick a month/date, and click any day on the calendar to add, edit, or remove duty punches with full audit logging.
            </p>
          </div>
          {selectedEmpObj && (
            <span className="px-3 py-1 rounded-full bg-cyan-500/15 border border-cyan-400/40 text-cyan-800 dark:text-cyan-200 text-xs font-extrabold flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5" />
              <span>
                {selectedEmpObj.fullName} ({selectedEmpObj.spNumber})
              </span>
            </span>
          )}
        </div>

        {/* Search Input + Month/Year/Date Controls */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
          <div className="lg:col-span-5">
            <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 block">
              Search Employee (SP Number or Name)
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Type SP Number or Employee Name..."
                className="w-full rounded-xl pl-9 pr-3 py-2 text-xs font-semibold lg-input text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="lg:col-span-3">
            <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 block">
              Month
            </label>
            <select
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
              className="w-full rounded-xl px-3 py-2 text-xs font-bold lg-input text-slate-900 dark:text-white"
            >
              {MONTH_NAMES.map((name, i) => (
                <option key={name} value={i + 1}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2">
            <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 block">
              Year
            </label>
            <select
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="w-full rounded-xl px-3 py-2 text-xs font-bold lg-input text-slate-900 dark:text-white"
            >
              {[
                now.getFullYear() - 2,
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

          <div className="lg:col-span-2">
            <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 block">
              Jump to Date
            </label>
            <input
              type="date"
              value={jumpDate}
              onChange={(e) => handleJumpToDate(e.target.value)}
              className="w-full rounded-xl px-2.5 py-2 text-xs font-mono lg-input text-slate-900 dark:text-white"
            />
          </div>
        </div>

        {/* Search Results List */}
        <div className="space-y-1.5">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {searchQuery.trim()
              ? `Matching Employees (${searchResults.length})`
              : "Select an Employee to Manage Duty Punches"}
          </div>
          {searchResults.length === 0 ? (
            <div className="p-3 rounded-2xl lg-subpanel text-xs text-slate-500 dark:text-slate-400">
              No employees match &ldquo;{searchQuery}&rdquo;. Try another SP Number or name.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
              {searchResults.map((emp) => {
                const isSelected = selectedSp === emp.spNumber;
                return (
                  <button
                    key={emp.spNumber}
                    type="button"
                    onClick={() => setSelectedSp(emp.spNumber)}
                    className={`text-left px-3 py-2 rounded-2xl border transition cursor-pointer flex items-center justify-between gap-2 ${
                      isSelected
                        ? "lg-btn lg-btn-electric text-white border-cyan-300/60"
                        : "lg-subpanel hover:border-cyan-400/50 text-slate-800 dark:text-white"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold truncate">
                        {emp.fullName}
                      </div>
                      <div
                        className={`text-[10px] font-mono font-bold truncate ${
                          isSelected
                            ? "text-white/85"
                            : "text-blue-600 dark:text-cyan-300"
                        }`}
                      >
                        {emp.spNumber} · {emp.skillMatrix || "UNVERIFIED"}
                      </div>
                    </div>
                    {!emp.isMasterActive && (
                      <span className="px-1.5 py-0.5 rounded bg-rose-500/25 text-[9px] font-black shrink-0">
                        INACTIVE
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </LiquidGlassCard>

      {/* SECTION B: LARGE MONTHLY CALENDAR */}
      {selectedSp && (
        <LiquidGlassCard className="rounded-[2rem] p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                {calendarData?.employee.fullName || selectedEmpObj?.fullName}{" "}
                <span className="font-mono text-xs text-blue-600 dark:text-cyan-300">
                  ({selectedSp})
                </span>
              </h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {MONTH_NAMES[month - 1]} {year} · Tap any calendar day box to add, edit, or remove duty punches
              </p>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handlePrevMonth}
                className="w-8 h-8 rounded-full lg-btn-glass flex items-center justify-center cursor-pointer"
                title="Previous Month"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-3 py-1 rounded-full lg-subpanel text-xs font-extrabold">
                {MONTH_NAMES[month - 1]} {year}
              </span>
              <button
                type="button"
                onClick={handleNextMonth}
                className="w-8 h-8 rounded-full lg-btn-glass flex items-center justify-center cursor-pointer"
                title="Next Month"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Monthly Summary Chips */}
          {calendarData && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {[
                {
                  label: "Approved Duty",
                  val: calendarData.summary.approvedDays,
                  cls: "bg-emerald-500/14 border-emerald-400/45 text-emerald-800 dark:text-emerald-200",
                },
                {
                  label: "Pending Approval",
                  val: calendarData.summary.pendingDays,
                  cls: "bg-amber-500/14 border-amber-400/45 text-amber-800 dark:text-amber-200",
                },
                {
                  label: "Missing IN/OUT",
                  val: calendarData.summary.missingPunchDays,
                  cls: "bg-rose-500/14 border-rose-400/45 text-rose-800 dark:text-rose-200",
                },
                {
                  label: "OFF Days",
                  val: calendarData.summary.offDays,
                  cls: "bg-red-500/14 border-red-400/45 text-red-800 dark:text-red-200",
                },
                {
                  label: "Leaves",
                  val: calendarData.summary.leaveDays,
                  cls: "bg-violet-500/14 border-violet-400/45 text-violet-800 dark:text-violet-200",
                },
              ].map((s) => (
                <div
                  key={s.label}
                  className={`rounded-2xl border px-3 py-2 ${s.cls}`}
                >
                  <div className="text-[10px] font-bold uppercase tracking-wider opacity-85">
                    {s.label}
                  </div>
                  <div className="text-lg font-black leading-tight mt-0.5">
                    {s.val}
                  </div>
                </div>
              ))}
            </div>
          )}

          {loadingCal ? (
            <div className="py-12 text-center space-y-2">
              <Loader2 className="w-7 h-7 animate-spin text-cyan-500 mx-auto" />
              <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                Loading monthly duty calendar...
              </p>
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <div className="min-w-[640px] grid grid-cols-7 gap-1.5 sm:gap-2">
                {WEEKDAYS.map((wd) => (
                  <div
                    key={wd}
                    className="text-center text-[11px] font-extrabold tracking-wider text-slate-500 dark:text-cyan-200/75 py-1.5"
                  >
                    {wd}
                  </div>
                ))}

                {cells.map((day, idx) => {
                  if (day === null) {
                    return <div key={`empty-${idx}`} aria-hidden="true" />;
                  }

                  const dateStr = `${year}-${pad(month)}-${pad(day)}`;
                  const rec = dayMap.get(dateStr) || null;
                  const code = rec ? rec.shiftCode.toUpperCase() : "";
                  const theme = SHIFT_BADGE_THEME[code];
                  const isWork =
                    code === "A" || code === "B" || code === "C" || code === "G";
                  const isPending = rec?.approvalStatus === "PENDING";
                  const isToday = calendarData?.todayDateIst === dateStr;
                  const isJumpHighlight = jumpDate === dateStr;

                  const bgClass = rec
                    ? isPending
                      ? "border-l-4 border-l-amber-400 bg-amber-500/12 dark:bg-amber-500/16 border-amber-400/50"
                      : theme
                        ? `border-l-4 ${theme.border} ${theme.bg}`
                        : "lg-subpanel"
                    : "lg-subpanel hover:bg-white/40 dark:hover:bg-white/8";

                  return (
                    <button
                      key={dateStr}
                      type="button"
                      onClick={() => openDayModal(dateStr, rec)}
                      className={`min-h-[94px] sm:min-h-[112px] rounded-2xl border p-2 flex flex-col justify-between text-left transition-all duration-150 hover:-translate-y-0.5 hover:border-cyan-400/70 cursor-pointer overflow-hidden shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] ${bgClass} ${
                        isJumpHighlight
                          ? "ring-2 ring-cyan-400"
                          : isToday
                            ? "ring-1 ring-blue-500/70"
                            : ""
                      }`}
                    >
                      {/* Top row: Date + Shift & Approval Badges */}
                      <div className="flex items-start justify-between gap-1 w-full">
                        <span className="text-xs sm:text-sm font-black leading-none text-slate-900 dark:text-white">
                          {pad(day)}
                        </span>
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          {rec && code !== "OFF" && (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[8px] font-black leading-none ${
                                isPending
                                  ? "bg-amber-400 text-slate-950"
                                  : "bg-emerald-600 text-white"
                              }`}
                            >
                              {isPending ? "PENDING" : "APPROVED"}
                            </span>
                          )}
                          {rec && theme && (
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-black leading-none ${theme.tag}`}
                            >
                              {code === "OFF" ? "OFF DAY" : code}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Middle: Punch IN & Punch OUT times / Missing indicators */}
                      {rec ? (
                        isWork ? (
                          <div className="space-y-0.5 mt-1 w-full">
                            <div className="flex items-center justify-between gap-1 text-[10px] font-mono">
                              <span className="text-[9px] font-sans font-bold text-slate-500 dark:text-slate-400">
                                IN
                              </span>
                              {rec.isMissingIn ? (
                                <span className="font-black text-rose-600 dark:text-rose-400">
                                  MISSING IN
                                </span>
                              ) : (
                                <span className="font-bold text-slate-900 dark:text-emerald-100 truncate">
                                  {rec.dutyInTime}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center justify-between gap-1 text-[10px] font-mono">
                              <span className="text-[9px] font-sans font-bold text-slate-500 dark:text-slate-400">
                                OUT
                              </span>
                              {rec.isMissingOut ? (
                                <span className="font-black text-red-600 dark:text-red-400">
                                  MISSING OUT
                                </span>
                              ) : rec.isAutoPunchOut ? (
                                <span className="font-extrabold text-sky-700 dark:text-cyan-300 truncate">
                                  {rec.dutyOutTime} AUTO
                                </span>
                              ) : (
                                <span className="font-semibold text-slate-700 dark:text-emerald-200 truncate">
                                  {rec.dutyOutTime}
                                  {rec.isOvernightOut ? " +1d" : ""}
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div
                            className={`text-xs font-black mt-1 ${
                              code === "OFF"
                                ? "text-red-600 dark:text-red-300"
                                : "text-amber-700 dark:text-amber-300"
                            }`}
                          >
                            {code === "OFF" ? "OFF DAY" : "LEAVE"}
                          </div>
                        )
                      ) : (
                        <div className="text-[10px] text-slate-400 dark:text-slate-500 mt-1">
                          No punch · Click to add
                        </div>
                      )}

                      {/* Bottom status line */}
                      <div className="text-[9px] font-bold truncate text-slate-600 dark:text-slate-300/80 pt-1">
                        {rec
                          ? code === "OFF"
                            ? "Off Day (No Duty)"
                            : rec.attendanceStatus
                          : "Empty"}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-2 text-[10px] sm:text-xs text-slate-700 dark:text-slate-200 pt-1">
            {[
              { label: "Approved Present", cls: "bg-emerald-500" },
              { label: "Pending Approval", cls: "bg-amber-400" },
              { label: "Missing IN / OUT", cls: "bg-rose-600" },
              { label: "AUTO OUT", cls: "bg-cyan-500" },
              { label: "OFF DAY", cls: "bg-red-600" },
            ].map((l) => (
              <span
                key={l.label}
                className="inline-flex items-center gap-1.5 rounded-full lg-subpanel px-2.5 py-1"
              >
                <span className={`w-2 h-2 rounded-full ${l.cls}`} />
                <span className="font-bold">{l.label}</span>
              </span>
            ))}
          </div>
        </LiquidGlassCard>
      )}

      {/* SECTION C: DAY EDIT / ADD / REMOVE MODAL WITH BEFORE VS AFTER CONFIRMATION */}
      {editingDate && selectedSp && (
        <div className="fixed inset-0 z-[130] lg-modal-backdrop flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <LiquidGlassCard className="lg-modal-enter w-full max-w-xl rounded-[2rem] p-5 sm:p-6 space-y-4 my-auto max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="text-sm sm:text-base font-black flex items-center gap-2">
                  <Clock className="w-4 h-4 text-cyan-500" />
                  <span>
                    {editingRecord
                      ? "Modify Duty Punch Record"
                      : "Add Duty Punch Record"}
                  </span>
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                  <strong className="font-extrabold">
                    {calendarData?.employee.fullName || selectedEmpObj?.fullName}
                  </strong>{" "}
                  · <span className="font-mono font-bold">{selectedSp}</span> ·{" "}
                  <span className="font-mono">{editingDate}</span>
                </p>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={closeDayModal}
                className="w-8 h-8 lg-circle-btn flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Workflow Protection Note */}
            <div className="p-3 rounded-2xl bg-cyan-500/10 border border-cyan-400/35 text-[11px] font-semibold text-slate-700 dark:text-cyan-100 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-cyan-500 shrink-0 mt-0.5" />
              <span>
                {formShift === "OFF"
                  ? editingIsOffDay && formDutyDate === editingDate
                    ? "This date is already marked as OFF DAY. Remove the Off Day below to restore automatic Leave/attendance rules, or select a working shift (A/B/C/G) to convert it back to duty."
                    : "OFF DAY records 0 duty hours, does not count toward attendance or salary, overrides automatic Leave, and does not require Duty OUT."
                  : editingIsOffDay
                    ? "Converting an existing OFF DAY to a working shift removes the Off Day record and creates a PENDING duty entry for normal approval."
                    : editingRecord?.approvalStatus === "APPROVED"
                      ? "This record is APPROVED. Saving modifications preserves APPROVED status and syncs official attendance & salary calculations."
                      : editingRecord?.approvalStatus === "PENDING"
                        ? "This record is PENDING approval. Editing punch times will keep it PENDING (it will NOT be auto-approved)."
                        : "Adding a new duty punch creates a PENDING entry so it follows the normal Admin approval workflow."}
              </span>
            </div>

            {modalError && (
              <div className="p-3 rounded-2xl bg-rose-500/18 border border-rose-400/55 text-rose-800 dark:text-rose-200 text-xs font-bold flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{modalError}</span>
              </div>
            )}

            {/* Edit Form Inputs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 block">
                  Duty Date
                </label>
                <input
                  type="date"
                  value={formDutyDate}
                  onChange={(e) => {
                    setFormDutyDate(e.target.value);
                    setConfirmMode(null);
                  }}
                  className="w-full rounded-xl px-3 py-2 text-xs font-mono lg-input text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 block">
                  Assigned Shift / Status
                </label>
                <select
                  data-testid="admin-cal-shift-select"
                  value={formShift}
                  onChange={(e) =>
                    handleShiftChange(e.target.value as AdminCalendarShiftCode)
                  }
                  className="w-full rounded-xl px-3 py-2 text-xs font-bold lg-input text-slate-900 dark:text-white"
                >
                  {SHIFT_OPTIONS.map((opt) => (
                    <option key={opt.code} value={opt.code}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {formShift !== "OFF" && (
                <>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                        Punch-IN Time (IST)
                      </label>
                      {formIn24 && (
                        <button
                          type="button"
                          onClick={() => {
                            setFormIn24("");
                            setConfirmMode(null);
                          }}
                          className="text-[10px] font-bold text-rose-600 dark:text-rose-300 cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <input
                      type="time"
                      value={formIn24}
                      onChange={(e) => {
                        setFormIn24(e.target.value);
                        setConfirmMode(null);
                      }}
                      className="w-full rounded-xl px-3 py-2 text-xs font-mono lg-input text-slate-900 dark:text-white"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                        Punch-OUT Time (IST)
                      </label>
                      {formOut24 && (
                        <button
                          type="button"
                          onClick={() => {
                            setFormOut24("");
                            setFormOutNextDay(false);
                            setConfirmMode(null);
                          }}
                          className="text-[10px] font-bold text-rose-600 dark:text-rose-300 cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <input
                      type="time"
                      value={formOut24}
                      onChange={(e) => handleOutTimeChange(e.target.value)}
                      className="w-full rounded-xl px-3 py-2 text-xs font-mono lg-input text-slate-900 dark:text-white"
                    />
                  </div>
                </>
              )}
            </div>

            {/* Overnight Shift C Punch-OUT Next Calendar Day Toggle */}
            {formShift !== "OFF" && formOut24 && (
              <div className="p-3 rounded-2xl lg-subpanel flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-bold text-slate-700 dark:text-slate-200">
                  <Moon className="w-4 h-4 text-indigo-400" />
                  <span>
                    Punch-OUT Date:{" "}
                    <span className="font-mono text-blue-600 dark:text-cyan-300">
                      {resolvedOutDate}
                    </span>
                    {formOutNextDay ? " (Next Calendar Day)" : " (Same Day)"}
                  </span>
                </div>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-extrabold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formOutNextDay}
                    onChange={(e) => {
                      setFormOutNextDay(e.target.checked);
                      setConfirmMode(null);
                    }}
                    className="rounded"
                  />
                  <span>Next Day (Overnight Shift C)</span>
                </label>
              </div>
            )}

            <div>
              <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 block">
                Audit Remarks / Reason (Optional)
              </label>
              <input
                type="text"
                value={formRemarks}
                onChange={(e) => setFormRemarks(e.target.value)}
                placeholder="e.g. Added missing biometric punch-out per supervisor register"
                className="w-full rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
              />
            </div>

            {/* CLEAR BEFORE vs PROPOSED NEW VALUES COMPARISON */}
            <div className="rounded-2xl lg-subpanel p-3.5 space-y-2">
              <div className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Comparison: Existing Values vs Proposed New Values
              </div>
              <div className="grid grid-cols-3 gap-2 text-[11px] border-b border-slate-300/40 dark:border-white/10 pb-1 font-extrabold">
                <span>Field</span>
                <span className="text-slate-500 dark:text-slate-400">
                  Existing
                </span>
                <span className="text-blue-700 dark:text-cyan-300">
                  Proposed New
                </span>
              </div>
              {[
                {
                  label: "Duty Date",
                  before: editingRecord?.dutyDate || "None",
                  after: formDutyDate || "—",
                },
                {
                  label: "Shift",
                  before: editingRecord
                    ? editingIsOffDay
                      ? "OFF DAY"
                      : `Shift ${editingRecord.shiftCode}`
                    : "None",
                  after: formShift === "OFF" ? "OFF DAY" : `Shift ${formShift}`,
                },
                {
                  label: "Punch IN",
                  before: editingRecord
                    ? editingIsOffDay
                      ? "Not Required"
                      : editingRecord.isMissingIn
                        ? "MISSING IN"
                        : editingRecord.actualPunchInTime ||
                          editingRecord.dutyInTime ||
                          "—"
                    : "None",
                  after:
                    formShift === "OFF"
                      ? "Not Required"
                      : formIn24
                        ? formatTime24Preview(formIn24)
                        : "MISSING IN",
                },
                {
                  label: "Punch OUT",
                  before: editingRecord
                    ? editingIsOffDay
                      ? "Not Required"
                      : editingRecord.isMissingOut
                        ? "PENDING / MISSING"
                        : `${editingRecord.dutyOutTime}${
                            editingRecord.isOvernightOut ? " (+1d)" : ""
                          }`
                    : "None",
                  after:
                    formShift === "OFF"
                      ? "Not Required"
                      : formOut24
                        ? `${formatTime24Preview(formOut24)}${
                            formOutNextDay ? " (+1d)" : ""
                          }`
                        : "PENDING OUT",
                },
                {
                  label: "Status",
                  before: editingRecord
                    ? editingIsOffDay
                      ? "OFF DAY"
                      : editingRecord.approvalStatus
                    : "NEW",
                  after:
                    formShift === "OFF"
                      ? "OFF DAY"
                      : editingIsOffDay
                        ? "PENDING"
                        : editingRecord?.approvalStatus === "APPROVED"
                          ? "APPROVED"
                          : "PENDING",
                },
              ].map((row) => {
                const changed = row.before !== row.after;
                return (
                  <div
                    key={row.label}
                    className="grid grid-cols-3 gap-2 text-[11px] items-center"
                  >
                    <span className="font-bold text-slate-700 dark:text-slate-200">
                      {row.label}
                    </span>
                    <span className="font-mono text-slate-500 dark:text-slate-400 truncate">
                      {row.before}
                    </span>
                    <span
                      className={`font-mono truncate ${
                        changed
                          ? "font-black text-blue-700 dark:text-cyan-300"
                          : "text-slate-700 dark:text-slate-200"
                      }`}
                    >
                      {row.after}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* CONFIRMATION PANELS (NO SILENT OVERWRITE OR SILENT DELETE) */}
            {confirmMode === "SAVE_OFF_DAY" && (
              <div
                data-testid="admin-cal-confirm-offday-box"
                className="p-3.5 rounded-2xl bg-amber-500/18 border border-amber-400/60 space-y-2.5"
              >
                <div className="flex items-start gap-2 text-xs font-extrabold text-amber-900 dark:text-amber-200">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {editingRecord && !editingIsOffDay && editingRecord.approvalStatus === "APPROVED"
                      ? `WARNING: ${selectedSp} has APPROVED Present attendance (Shift ${editingRecord.shiftCode}) on ${formDutyDate}. Confirm replacing this approved attendance with an OFF DAY? Off Day counts 0 duty hours and will exclude this date from salary.`
                      : editingRecord && !editingIsOffDay
                        ? `Confirm replacing the existing ${editingRecord.approvalStatus} duty record on ${formDutyDate} with OFF DAY for ${selectedSp}?`
                        : `Confirm marking ${formDutyDate} as OFF DAY for ${selectedSp}? Off Day overrides automatic Leave and does not count as duty attendance or salary.`}
                  </span>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setConfirmMode(null)}
                    className="flex-1 py-2 rounded-xl lg-btn-glass text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="admin-cal-confirm-offday-btn"
                    disabled={submitting}
                    onClick={() => void executeSaveOffDay(true)}
                    className="flex-1 py-2 rounded-xl lg-btn bg-red-600 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                  >
                    {submitting ? "Saving..." : "Confirm Mark OFF DAY"}
                  </button>
                </div>
              </div>
            )}

            {confirmMode === "REMOVE_OFF_DAY" && editingRecord && (
              <div
                data-testid="admin-cal-remove-offday-box"
                className="p-3.5 rounded-2xl bg-rose-500/18 border border-rose-400/60 space-y-2.5"
              >
                <div className="flex items-start gap-2 text-xs font-extrabold text-rose-900 dark:text-rose-200">
                  <Trash2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Confirm removing OFF DAY for {selectedSp} on {editingDate}?
                    Removing the Off Day will restore normal automatic Leave and
                    attendance rules for this date.
                  </span>
                </div>
                <input
                  type="text"
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="Reason for removing Off Day (optional)"
                  className="w-full rounded-xl px-3 py-1.5 text-xs lg-input text-slate-900 dark:text-white"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setConfirmMode(null)}
                    className="flex-1 py-2 rounded-xl lg-btn-glass text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="admin-cal-confirm-remove-offday-btn"
                    disabled={submitting}
                    onClick={() => void executeRemoveOffDay()}
                    className="flex-1 py-2 rounded-xl lg-btn bg-rose-600 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                  >
                    {submitting ? "Removing..." : "Confirm Remove OFF DAY"}
                  </button>
                </div>
              </div>
            )}

            {confirmMode === "SAVE_OVERWRITE" && (
              <div className="p-3.5 rounded-2xl bg-amber-500/18 border border-amber-400/60 space-y-2.5">
                <div className="flex items-start gap-2 text-xs font-extrabold text-amber-900 dark:text-amber-200">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {editingIsOffDay
                      ? `Confirm converting the existing OFF DAY for ${selectedSp} on ${editingDate} to Shift ${formShift}? The Off Day will be removed and a PENDING duty record will be created for approval.`
                      : `Confirm modifying this existing duty record for ${selectedSp} on ${editingDate}? An audit log will record the before and after values.`}
                  </span>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setConfirmMode(null)}
                    className="flex-1 py-2 rounded-xl lg-btn-glass text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void executeSave(true)}
                    className="flex-1 py-2 rounded-xl lg-btn lg-btn-electric text-xs font-extrabold cursor-pointer disabled:opacity-50"
                  >
                    {submitting ? "Saving..." : "Confirm & Save Changes"}
                  </button>
                </div>
              </div>
            )}

            {confirmMode === "DELETE" && editingRecord && (
              <div className="p-3.5 rounded-2xl bg-rose-500/18 border border-rose-400/60 space-y-2.5">
                <div className="flex items-start gap-2 text-xs font-extrabold text-rose-900 dark:text-rose-200">
                  <Trash2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Confirm removing this duty entry ({selectedSp} on{" "}
                    {editingDate})?{" "}
                    {editingRecord.approvalStatus === "APPROVED"
                      ? "This will also remove the approved attendance record for this date so salary calculations stay accurate."
                      : "An immutable audit log will preserve the deleted record snapshot."}
                  </span>
                </div>
                <input
                  type="text"
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder="Reason for removing incorrect punch (optional)"
                  className="w-full rounded-xl px-3 py-1.5 text-xs lg-input text-slate-900 dark:text-white"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setConfirmMode(null)}
                    className="flex-1 py-2 rounded-xl lg-btn-glass text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void executeRemove()}
                    className="flex-1 py-2 rounded-xl lg-btn bg-rose-600 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                  >
                    {submitting ? "Removing..." : "Confirm Remove Entry"}
                  </button>
                </div>
              </div>
            )}

            {/* Primary Modal Action Buttons */}
            {!confirmMode && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {editingRecord ? (
                  <button
                    type="button"
                    data-testid={
                      editingIsOffDay
                        ? "admin-cal-remove-offday-btn"
                        : "admin-cal-remove-entry-btn"
                    }
                    disabled={submitting}
                    onClick={() =>
                      setConfirmMode(editingIsOffDay ? "REMOVE_OFF_DAY" : "DELETE")
                    }
                    className="px-3.5 py-2.5 rounded-xl bg-rose-500/15 border border-rose-400/45 text-rose-700 dark:text-rose-300 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer hover:bg-rose-500/25 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{editingIsOffDay ? "Remove Off Day" : "Remove Entry"}</span>
                  </button>
                ) : (
                  <div />
                )}

                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={closeDayModal}
                    className="px-4 py-2.5 rounded-xl lg-btn-glass text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="admin-cal-save-btn"
                    disabled={
                      submitting ||
                      (formShift === "OFF" &&
                        editingIsOffDay &&
                        formDutyDate === editingDate)
                    }
                    onClick={() => void executeSave(false)}
                    className={`px-4 py-2.5 rounded-xl lg-btn text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      formShift === "OFF"
                        ? "bg-red-600 text-white"
                        : "lg-btn-electric"
                    }`}
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>
                      {submitting
                        ? "Saving..."
                        : formShift === "OFF"
                          ? editingIsOffDay && formDutyDate === editingDate
                            ? "Already OFF DAY"
                            : "Mark as OFF DAY"
                          : editingIsOffDay
                            ? "Convert to Working Shift"
                            : editingRecord
                              ? "Review & Save Changes"
                              : "Add Duty Punch"}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </LiquidGlassCard>
        </div>
      )}
    </div>
  );
}
