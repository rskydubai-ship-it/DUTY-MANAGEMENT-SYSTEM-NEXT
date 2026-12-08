"use client";

import React from "react";

export interface CalendarAttendanceItem {
  dutyDate: string; // YYYY-MM-DD
  shiftCode: string; // A | B | C | G | OFF | LEAVE
  dutyInTime: string;
  dutyOutTime: string;
  attendanceStatus: string; // Present | OFF | Leave | Pending Approval
  approvalStatus?: string;
}

interface AttendanceCalendarProps {
  year: number;
  month: number; // 1-12
  items: CalendarAttendanceItem[];
  loading?: boolean;
  todayDate?: string;
  selectable?: boolean;
  selectedDate?: string | null;
  onSelectDate?: (dateStr: string, item: CalendarAttendanceItem | null) => void;
}

const WEEKDAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

const SHIFT_THEME: Record<
  string,
  { border: string; bg: string; tag: string; label: string }
> = {
  A: {
    border: "border-l-blue-500",
    bg: "bg-blue-500/10 dark:bg-blue-500/14",
    tag: "bg-gradient-to-r from-blue-600 to-cyan-500 text-white",
    label: "A",
  },
  B: {
    border: "border-l-violet-500",
    bg: "bg-violet-500/10 dark:bg-violet-500/15",
    tag: "bg-gradient-to-r from-violet-600 to-indigo-500 text-white",
    label: "B",
  },
  C: {
    border: "border-l-cyan-500",
    bg: "bg-indigo-900/14 dark:bg-cyan-500/12",
    tag: "bg-gradient-to-r from-[#0b1630] to-blue-700 text-cyan-200 dark:from-cyan-400 dark:to-blue-500 dark:text-slate-950",
    label: "C",
  },
  G: {
    border: "border-l-teal-500",
    bg: "bg-teal-500/10 dark:bg-teal-500/14",
    tag: "bg-gradient-to-r from-teal-500 to-cyan-400 text-slate-950",
    label: "G",
  },
  // Business Rule preserved: OFF days MUST be visually highlighted in RED
  OFF: {
    border: "border-l-red-600",
    bg: "bg-red-500/15 dark:bg-red-500/22 border-red-400/55 dark:border-red-500/50",
    tag: "bg-red-600 text-white shadow-sm",
    label: "OFF",
  },
  LEAVE: {
    border: "border-l-amber-500",
    bg: "bg-amber-500/12 dark:bg-amber-500/16",
    tag: "bg-amber-500 text-slate-950",
    label: "L",
  },
};

const WORK_SHIFTS = new Set(["A", "B", "C", "G"]);

export default function AttendanceCalendar({
  year,
  month,
  items,
  loading = false,
  todayDate,
  selectable = false,
  selectedDate,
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

  const compactTime = (t: string) =>
    (t || "----")
      .replace(/^0/, "")
      .replace(/\s+(AM|PM)$/i, (_m, p: string) => p[0].toUpperCase());

  return (
    <div className="w-full">
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
        {WEEKDAYS.map((wd) => (
          <div
            key={wd}
            className="text-center text-[10px] sm:text-[11px] font-extrabold tracking-wider text-slate-500 dark:text-cyan-200/70 py-1"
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
          const isPending = item?.approvalStatus === "PENDING";
          const isFuture = todayDate ? dateStr > todayDate : false;
          const isSelected = selectable && selectedDate === dateStr;
          const isOff = code === "OFF";

          const baseClasses = [
            "min-h-[48px] sm:min-h-[64px] rounded-2xl border p-1 sm:p-2 flex flex-col justify-between text-left transition-all duration-200 overflow-hidden shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]",
            item && style
              ? `border-l-4 ${style.border} ${style.bg}`
              : "lg-subpanel",
            !isOff && item ? "border-white/40 dark:border-white/15" : "",
            isPending ? "ring-1 ring-amber-400" : "",
            isSelected
              ? "ring-2 ring-cyan-400 border-cyan-400 shadow-[0_0_20px_-4px_rgba(6,182,212,0.55)]"
              : "",
            selectable && !loading
              ? "cursor-pointer hover:-translate-y-0.5 hover:border-cyan-400/60"
              : "cursor-default",
          ]
            .filter(Boolean)
            .join(" ");

          const inner = (
            <>
              <div className="flex items-center justify-between gap-0.5">
                <span
                  className={`text-[11px] sm:text-xs font-extrabold leading-none ${
                    isOff
                      ? "text-red-700 dark:text-red-300"
                      : isFuture && !item
                        ? "text-slate-400/60 dark:text-slate-600"
                        : "text-slate-800 dark:text-white"
                  }`}
                >
                  {pad(day)}
                </span>
                {item && style && (
                  <span
                    className={`px-1 sm:px-1.5 py-0.5 rounded-md text-[8px] sm:text-[10px] font-extrabold leading-none ${style.tag}`}
                  >
                    {style.label}
                  </span>
                )}
              </div>

              {item && style ? (
                isWork ? (
                  <div className="mt-0.5 space-y-0.5">
                    <div className="hidden md:block font-mono text-[10px] leading-tight text-slate-700 dark:text-slate-100 truncate">
                      IN {item.dutyInTime}
                    </div>
                    <div className="hidden md:block font-mono text-[10px] leading-tight text-slate-500 dark:text-cyan-200/75 truncate">
                      OUT {item.dutyOutTime}
                    </div>
                    <div className="md:hidden font-mono text-[8px] leading-tight text-slate-700 dark:text-slate-100 truncate">
                      {compactTime(item.dutyInTime)}
                    </div>
                    <div className="md:hidden font-mono text-[8px] leading-tight text-slate-500 dark:text-cyan-200/75 truncate">
                      {compactTime(item.dutyOutTime)}
                    </div>
                  </div>
                ) : (
                  <div
                    className={`text-[9px] sm:text-[10px] font-extrabold truncate ${
                      isOff
                        ? "text-red-600 dark:text-red-300"
                        : "text-amber-700 dark:text-amber-300"
                    }`}
                  >
                    {isOff ? "OFF DAY" : "LEAVE"}
                  </div>
                )
              ) : (
                <span className="text-[9px] text-slate-400/60">—</span>
              )}
            </>
          );

          return selectable ? (
            <button
              key={dateStr}
              type="button"
              disabled={loading}
              onClick={() => onSelectDate?.(dateStr, item)}
              className={baseClasses}
            >
              {inner}
            </button>
          ) : (
            <div key={dateStr} className={baseClasses}>
              {inner}
            </div>
          );
        })}
      </div>

      {/* Liquid Glass Shift Legend */}
      <div className="mt-3.5 flex flex-wrap items-center gap-2 text-[10px] sm:text-xs text-slate-700 dark:text-slate-200">
        {[
          { code: "A", label: "Shift A (06–14)", cls: "bg-blue-500" },
          { code: "B", label: "Shift B (14–22)", cls: "bg-violet-500" },
          { code: "C", label: "Shift C (22–06)", cls: "bg-cyan-500" },
          { code: "G", label: "Shift G (09–17)", cls: "bg-teal-400" },
          { code: "OFF", label: "OFF Day (Red)", cls: "bg-red-600" },
          { code: "LEAVE", label: "Leave", cls: "bg-amber-500" },
        ].map((l) => (
          <span
            key={l.code}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full lg-subpanel"
          >
            <span className={`w-2 h-2 rounded-full ${l.cls} shadow-sm`} />
            <span className="font-bold">{l.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
