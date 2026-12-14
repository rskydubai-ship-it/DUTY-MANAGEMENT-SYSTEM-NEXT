"use client";

import React, { memo } from "react";

export interface CalendarAttendanceItem {
  dutyDate: string; // YYYY-MM-DD
  shiftCode: string; // A | B | C | G | OFF | LEAVE
  dutyInTime: string; // Effective attendance start time (Later of Actual IN, Shift Start)
  actualPunchInTime?: string | null; // Audit actual punch-in time
  dutyOutTime: string;
  isDutyOutPending?: boolean;
  attendanceStatus: string; // Present | OFF | Leave | Pending Approval
  approvalStatus?: string;
  isAutoPunchOut?: boolean;
  isAutoLeave?: boolean;
}

interface AttendanceCalendarProps {
  year: number;
  month: number; // 1-12
  items: CalendarAttendanceItem[];
  loading?: boolean;
  todayDate?: string;
  selectable?: boolean;
  selectedDate?: string | null;
  compact?: boolean;
  onSelectDate?: (dateStr: string, item: CalendarAttendanceItem | null) => void;
}

const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

const SHIFT_THEME: Record<
  string,
  { border: string; bg: string; tag: string; label: string }
> = {
  // Business Rule: Present entries highlighted in GREEN, with shift code badge clearly identified
  A: {
    border: "border-l-emerald-500",
    bg: "bg-emerald-500/12 dark:bg-emerald-500/16 border-emerald-400/40 dark:border-emerald-500/35",
    tag: "bg-gradient-to-r from-emerald-600 to-teal-500 text-white",
    label: "A",
  },
  B: {
    border: "border-l-emerald-500",
    bg: "bg-emerald-500/12 dark:bg-emerald-500/16 border-emerald-400/40 dark:border-emerald-500/35",
    tag: "bg-gradient-to-r from-emerald-600 to-cyan-500 text-white",
    label: "B",
  },
  C: {
    border: "border-l-emerald-600",
    bg: "bg-emerald-500/14 dark:bg-emerald-500/18 border-emerald-400/45 dark:border-emerald-500/40",
    tag: "bg-gradient-to-r from-emerald-700 to-blue-600 text-white",
    label: "C",
  },
  G: {
    border: "border-l-emerald-500",
    bg: "bg-emerald-500/12 dark:bg-emerald-500/16 border-emerald-400/40 dark:border-emerald-500/35",
    tag: "bg-gradient-to-r from-teal-600 to-emerald-500 text-white",
    label: "G",
  },
  // Business Rule: OFF days MUST be visually highlighted in RED
  OFF: {
    border: "border-l-red-600",
    bg: "bg-red-500/16 dark:bg-red-500/24 border-red-400/60 dark:border-red-500/55",
    tag: "bg-red-600 text-white shadow-sm",
    label: "OFF",
  },
  // Business Rule: Leaves separately identified in AMBER
  LEAVE: {
    border: "border-l-amber-500",
    bg: "bg-amber-500/14 dark:bg-amber-500/18 border-amber-400/50",
    tag: "bg-amber-500 text-slate-950",
    label: "L",
  },
};

const WORK_SHIFTS = new Set(["A", "B", "C", "G"]);

function isOutPending(item: CalendarAttendanceItem): boolean {
  const code = (item.shiftCode || "").trim().toUpperCase();
  if (!WORK_SHIFTS.has(code)) return false;
  if (item.isDutyOutPending) return true;
  const raw = (item.dutyOutTime || "").trim().toUpperCase();
  return !raw || raw === "PENDING" || raw === "PENDING OUT";
}

function AttendanceCalendar({
  year,
  month,
  items,
  loading = false,
  todayDate,
  selectable = false,
  selectedDate,
  compact = false,
  onSelectDate,
}: AttendanceCalendarProps) {
  const byDate = new Map<string, CalendarAttendanceItem>();
  for (const item of items) {
    if (!item?.dutyDate) continue;
    const [y, m] = item.dutyDate.split("-").map(Number);
    if (y !== year || m !== month) continue;
    const existing = byDate.get(item.dutyDate);
    if (!existing || existing.approvalStatus === "PENDING") {
      byDate.set(item.dutyDate, item);
    }
  }

  const firstWeekday = new Date(year, month - 1, 1).getDay();
  const daysInMonth = new Date(year, month, 0).getDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  const dateFor = (day: number) => `${year}-${pad(month)}-${pad(day)}`;

  const cells: Array<number | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  return (
    <div className="w-full">
      <div
        className={`grid grid-cols-7 ${
          compact ? "gap-1" : "gap-1 sm:gap-1.5"
        }`}
      >
        {WEEKDAYS.map((wd) => (
          <div
            key={wd}
            className={`text-center font-extrabold tracking-wider text-slate-500 dark:text-cyan-200/70 ${
              compact
                ? "text-[9px] sm:text-[10px] py-0.5"
                : "text-[10px] sm:text-[11px] py-1"
            }`}
          >
            {wd}
          </div>
        ))}

        {cells.map((day, idx) => {
          if (day === null) {
            return <div key={`empty-${idx}`} aria-hidden="true" />;
          }

          const dateStr = dateFor(day);
          const item = byDate.get(dateStr) || null;
          const code = item ? item.shiftCode.toUpperCase() : "";
          const style = SHIFT_THEME[code];
          const isWork = WORK_SHIFTS.has(code);
          const isPendingApproval = item?.approvalStatus === "PENDING";
          const outPending = item ? isOutPending(item) : false;
          const isAutoOut = Boolean(item?.isAutoPunchOut) && !outPending;
          const isFuture = todayDate ? dateStr > todayDate : false;
          const isSelected = selectable && selectedDate === dateStr;
          const isOff = code === "OFF";
          const isLeave = code === "LEAVE";

          const cellBgClass = item
            ? isPendingApproval
              ? "border-l-4 border-l-amber-400 bg-amber-500/10 dark:bg-amber-500/14 border-amber-400/50"
              : style
                ? `border-l-4 ${style.border} ${style.bg}`
                : "lg-subpanel"
            : "lg-subpanel";

          const baseClasses = [
            compact
              ? "min-h-[42px] sm:min-h-[56px] rounded-xl border p-1 sm:p-1.5"
              : "min-h-[52px] sm:min-h-[68px] rounded-2xl border p-1 sm:p-2",
            "flex flex-col justify-between text-left transition-all duration-200 overflow-hidden shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]",
            cellBgClass,
            isPendingApproval ? "ring-1 ring-amber-400/80" : "",
            isSelected
              ? "ring-2 ring-cyan-400 border-cyan-400 shadow-[0_0_20px_-4px_rgba(6,182,212,0.55)]"
              : "",
            selectable && !loading
              ? "cursor-pointer hover:-translate-y-0.5 hover:border-cyan-400/60"
              : "cursor-default",
          ]
            .filter(Boolean)
            .join(" ");

          const outDisplayText = item
            ? outPending
              ? "PENDING"
              : isAutoOut
                ? `${item.dutyOutTime} AUTO`
                : item.dutyOutTime
            : "";

          const tooltipText = item
            ? isOff
              ? `${dateStr} · OFF DAY`
              : isLeave
                ? `${dateStr} · ${
                    item.isAutoLeave
                      ? "Leave (No Duty Punch)"
                      : item.attendanceStatus || "Leave"
                  }`
                : `${dateStr} · Shift ${code} · Attendance Start: ${item.dutyInTime}${
                    item.actualPunchInTime &&
                    item.actualPunchInTime !== item.dutyInTime
                      ? ` (Actual IN: ${item.actualPunchInTime})`
                      : ""
                  } · OUT: ${outDisplayText}${isAutoOut ? " (AUTO PUNCH OUT)" : ""} · ${item.attendanceStatus}`
            : dateStr;

          const inner = (
            <>
              <div className="flex items-center justify-between gap-0.5">
                <span
                  className={`${
                    compact
                      ? "text-[10px] sm:text-[11px]"
                      : "text-[11px] sm:text-xs"
                  } font-extrabold leading-none ${
                    isOff
                      ? "text-red-700 dark:text-red-300"
                      : isLeave
                        ? "text-amber-700 dark:text-amber-300"
                        : isWork && !isPendingApproval
                          ? "text-emerald-800 dark:text-emerald-200"
                          : isFuture && !item
                            ? "text-slate-400/60 dark:text-slate-600"
                            : "text-slate-800 dark:text-white"
                  }`}
                >
                  {pad(day)}
                </span>
                {item && style && (
                  <div className="flex items-center gap-0.5 shrink-0">
                    {isPendingApproval && (
                      <span
                        title="Pending Admin Approval"
                        className="px-1 py-0.5 rounded bg-amber-400 text-slate-950 text-[7px] font-black leading-none"
                      >
                        P
                      </span>
                    )}
                    <span
                      className={`px-1 py-0.5 rounded text-[7.5px] sm:text-[9px] font-extrabold leading-none ${style.tag}`}
                    >
                      {style.label}
                    </span>
                  </div>
                )}
              </div>

              {item && style ? (
                isWork ? (
                  /* Strictly two vertical rows: Row 1 = Effective IN time, Row 2 = Actual OUT / AUTO / red PENDING */
                  <div className="mt-0.5 flex flex-col gap-0.5 leading-tight">
                    <div className="font-mono text-[7px] sm:text-[9.5px] font-bold text-slate-800 dark:text-emerald-100 truncate">
                      {item.dutyInTime}
                    </div>
                    {outPending ? (
                      <div className="font-mono text-[7px] sm:text-[9.5px] font-black text-red-600 dark:text-red-400 tracking-tight truncate">
                        PENDING
                      </div>
                    ) : isAutoOut ? (
                      <div
                        title="AUTO PUNCH OUT"
                        className="font-mono text-[6.5px] sm:text-[9px] font-extrabold text-sky-700 dark:text-cyan-300 truncate"
                      >
                        {item.dutyOutTime} AUTO
                      </div>
                    ) : (
                      <div className="font-mono text-[7px] sm:text-[9.5px] text-slate-600 dark:text-emerald-200/85 truncate">
                        {item.dutyOutTime}
                      </div>
                    )}
                  </div>
                ) : (
                  <div
                    className={`${
                      compact ? "text-[7.5px] sm:text-[9px]" : "text-[8.5px] sm:text-[10px]"
                    } font-extrabold truncate ${
                      isOff
                        ? "text-red-600 dark:text-red-300"
                        : "text-amber-700 dark:text-amber-300"
                    }`}
                  >
                    {isOff ? "OFF DAY" : "LEAVE"}
                  </div>
                )
              ) : (
                <span className="text-[8px] text-slate-400/55 leading-none">—</span>
              )}
            </>
          );

          return selectable ? (
            <button
              key={dateStr}
              type="button"
              title={tooltipText}
              disabled={loading}
              onClick={() => onSelectDate?.(dateStr, item)}
              className={baseClasses}
            >
              {inner}
            </button>
          ) : (
            <div key={dateStr} title={tooltipText} className={baseClasses}>
              {inner}
            </div>
          );
        })}
      </div>

      {/* Compact Liquid Glass Legend */}
      <div
        className={`${
          compact
            ? "mt-2 gap-1 text-[9px] sm:text-[10px]"
            : "mt-3.5 gap-2 text-[10px] sm:text-xs"
        } flex flex-wrap items-center text-slate-700 dark:text-slate-200`}
      >
        {[
          { code: "PRESENT", label: "Present (A/B/C/G)", cls: "bg-emerald-500" },
          { code: "OFF", label: "OFF DAY (Red)", cls: "bg-red-600" },
          { code: "LEAVE", label: "Leave", cls: "bg-amber-500" },
          { code: "PENDING", label: "PENDING OUT (Red)", cls: "bg-red-500 ring-1 ring-red-700" },
          { code: "AUTO", label: "AUTO OUT", cls: "bg-cyan-500" },
        ].map((l) => (
          <span
            key={l.code}
            className={`inline-flex items-center gap-1 rounded-full lg-subpanel ${
              compact ? "px-2 py-0.5" : "px-2.5 py-1"
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${l.cls} shadow-sm`} />
            <span className="font-bold">{l.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export default memo(AttendanceCalendar);
