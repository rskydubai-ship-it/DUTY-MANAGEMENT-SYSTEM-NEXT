"use client";

import React, { useEffect, useState, useCallback } from "react";
import * as XLSX from "xlsx";
import { jsPDF } from "jspdf";
import {
  BarChart3,
  Download,
  FileSpreadsheet,
  FileText,
  Flame,
  RefreshCw,
  Filter,
} from "lucide-react";

interface DesignationRow {
  designation: string;
  employees: number;
  totalDuty: number;
  shiftA: number;
  shiftB: number;
  shiftC: number;
  shiftG: number;
  offDays: number;
  leaves: number;
}

interface EmployeeComparisonRow {
  spNumber: string;
  employeeName: string;
  designation: string;
  department: string;
  totalDuty: number;
  shiftA: number;
  shiftB: number;
  shiftC: number;
  shiftG: number;
  offDays: number;
  leaves: number;
}

interface ContinuousAlert {
  spNumber: string;
  employeeName: string;
  designation: string;
  department: string;
  maxStreak: number;
  currentStreak: number;
  streakStartDate: string;
  streakEndDate: string;
  shifts: string[];
}

interface ReportRecord {
  id: number;
  spNumber: string;
  employeeName: string;
  dutyDate: string;
  shiftCode: string;
  dutyInTime: string;
  dutyOutTime: string;
  attendanceStatus: string;
}

interface ReportResponse {
  shiftTotals: {
    A: number;
    B: number;
    C: number;
    G: number;
    OFF: number;
    LEAVE: number;
    totalDuty: number;
  };
  designationComparison: DesignationRow[];
  employeeComparison: EmployeeComparisonRow[];
  continuousDutyAlerts: ContinuousAlert[];
  offDayReport: ReportRecord[];
  leaveReport: ReportRecord[];
  records: ReportRecord[];
  availableDesignations: string[];
}

const MONTHS = [
  { value: "ALL", label: "Full Year (All Months)" },
  { value: "1", label: "January" },
  { value: "2", label: "February" },
  { value: "3", label: "March" },
  { value: "4", label: "April" },
  { value: "5", label: "May" },
  { value: "6", label: "June" },
  { value: "7", label: "July" },
  { value: "8", label: "August" },
  { value: "9", label: "September" },
  { value: "10", label: "October" },
  { value: "11", label: "November" },
  { value: "12", label: "December" },
];

export default function ReportsSection({
  employeesList,
}: {
  employeesList: Array<{ spNumber: string; fullName: string }>;
}) {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [month, setMonth] = useState("ALL");
  const [spFilter, setSpFilter] = useState("");
  const [designationFilter, setDesignationFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<ReportResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        year: String(year),
        month,
        ...(spFilter ? { spNumber: spFilter } : {}),
        ...(designationFilter ? { designation: designationFilter } : {}),
      });
      const res = await fetch(`/api/reports?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load report");
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Report failed");
    } finally {
      setLoading(false);
    }
  }, [year, month, spFilter, designationFilter]);

  useEffect(() => {
    const id = setTimeout(() => {
      void loadReport();
    }, 0);
    return () => clearTimeout(id);
  }, [loadReport]);

  const exportExcel = () => {
    if (!data) return;
    const wb = XLSX.utils.book_new();

    const empSheet = XLSX.utils.json_to_sheet(
      data.employeeComparison.map((e) => ({
        "SP Number": e.spNumber,
        "Employee Name": e.employeeName,
        Designation: e.designation,
        Department: e.department,
        "Total Duty": e.totalDuty,
        "Shift A": e.shiftA,
        "Shift B": e.shiftB,
        "Shift C": e.shiftC,
        "Shift G": e.shiftG,
        "OFF Days": e.offDays,
        Leaves: e.leaves,
      }))
    );
    XLSX.utils.book_append_sheet(wb, empSheet, "Employee Summary");

    const desigSheet = XLSX.utils.json_to_sheet(
      data.designationComparison.map((d) => ({
        Designation: d.designation,
        Employees: d.employees,
        "Total Duty": d.totalDuty,
        "Shift A": d.shiftA,
        "Shift B": d.shiftB,
        "Shift C": d.shiftC,
        "Shift G": d.shiftG,
        OFF: d.offDays,
        Leave: d.leaves,
      }))
    );
    XLSX.utils.book_append_sheet(wb, desigSheet, "Designation Comparison");

    const contSheet = XLSX.utils.json_to_sheet(
      data.continuousDutyAlerts.map((c) => ({
        "SP Number": c.spNumber,
        "Employee Name": c.employeeName,
        Designation: c.designation,
        "Max Consecutive Days": c.maxStreak,
        "Start Date": c.streakStartDate,
        "End Date": c.streakEndDate,
        Shifts: c.shifts.join(", "),
      }))
    );
    XLSX.utils.book_append_sheet(wb, contSheet, "Continuous Duty 6+");

    const ledgerSheet = XLSX.utils.json_to_sheet(
      data.records.map((r) => ({
        Date: r.dutyDate,
        "SP Number": r.spNumber,
        "Employee Name": r.employeeName,
        Shift: r.shiftCode,
        "Duty IN": r.dutyInTime,
        "Duty OUT": r.dutyOutTime,
        Status: r.attendanceStatus,
      }))
    );
    XLSX.utils.book_append_sheet(wb, ledgerSheet, "Attendance Ledger");

    XLSX.writeFile(wb, `DMS-Attendance-Report-${year}-${month}.xlsx`);
  };

  const exportPdf = () => {
    if (!data) return;
    const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
    doc.setFontSize(16);
    doc.text("DUTY MANAGEMENT SYSTEM — ATTENDANCE & ANALYTICS REPORT", 40, 44);
    doc.setFontSize(10);
    doc.text(
      `Period: ${month === "ALL" ? `Year ${year}` : `Month ${month}/${year}`}   |   Total Duty: ${data.shiftTotals.totalDuty}   |   A: ${data.shiftTotals.A}  B: ${data.shiftTotals.B}  C: ${data.shiftTotals.C}  G: ${data.shiftTotals.G}  OFF: ${data.shiftTotals.OFF}  Leave: ${data.shiftTotals.LEAVE}`,
      40,
      64
    );

    let y = 92;
    doc.setFontSize(11);
    doc.text("Employee-Wise Summary", 40, y);
    y += 18;
    doc.setFontSize(9);
    doc.text(
      "SP Number        Employee Name                  Designation              Duty   A    B    C    G   OFF  LV",
      40,
      y
    );
    y += 14;

    for (const row of data.employeeComparison.slice(0, 28)) {
      const line = `${row.spNumber.padEnd(16)} ${row.employeeName
        .slice(0, 28)
        .padEnd(30)} ${row.designation.slice(0, 22).padEnd(24)} ${String(
        row.totalDuty
      ).padStart(4)} ${String(row.shiftA).padStart(4)} ${String(
        row.shiftB
      ).padStart(4)} ${String(row.shiftC).padStart(4)} ${String(
        row.shiftG
      ).padStart(4)} ${String(row.offDays).padStart(4)} ${String(
        row.leaves
      ).padStart(4)}`;
      doc.text(line, 40, y);
      y += 14;
      if (y > 540) {
        doc.addPage();
        y = 50;
      }
    }

    if (data.continuousDutyAlerts.length > 0) {
      y += 16;
      doc.setFontSize(11);
      doc.text("Continuous Duty Alerts (6+ Consecutive Days)", 40, y);
      y += 16;
      doc.setFontSize(9);
      for (const c of data.continuousDutyAlerts.slice(0, 15)) {
        doc.text(
          `${c.spNumber} · ${c.employeeName} (${c.designation}) — ${c.maxStreak} days (${c.streakStartDate} to ${c.streakEndDate})`,
          40,
          y
        );
        y += 14;
      }
    }

    doc.save(`DMS-Report-${year}-${month}.pdf`);
  };

  const maxDesigDuty = Math.max(
    1,
    ...(data?.designationComparison.map((d) => d.totalDuty) || [1])
  );

  return (
    <div className="space-y-5">
      {/* Filter & Export Toolbar */}
      <div className="glass-card rounded-3xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white flex items-center justify-center shadow">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold">
                Reports &amp; Workforce Analytics
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Live PostgreSQL calculations · Continuous duty (6+ days) · Excel &amp; PDF exports
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadReport}
              disabled={loading}
              className="px-3 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={exportExcel}
              disabled={!data}
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1.5 shadow cursor-pointer disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
            <button
              type="button"
              onClick={exportPdf}
              disabled={!data}
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white flex items-center gap-1.5 shadow cursor-pointer disabled:opacity-50"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Export PDF</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="text-[11px] font-bold text-slate-500 uppercase flex items-center gap-1 mb-1">
              <Filter className="w-3 h-3" /> Year
            </label>
            <select
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="w-full rounded-xl px-3 py-2.5 text-xs font-semibold bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            >
              {[currentYear - 1, currentYear, currentYear + 1].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-500 uppercase mb-1 block">
              Month
            </label>
            <select
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="w-full rounded-xl px-3 py-2.5 text-xs font-semibold bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            >
              {MONTHS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-500 uppercase mb-1 block">
              Designation
            </label>
            <select
              value={designationFilter}
              onChange={(e) => setDesignationFilter(e.target.value)}
              className="w-full rounded-xl px-3 py-2.5 text-xs font-semibold bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            >
              <option value="">All Designations</option>
              {(data?.availableDesignations || []).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-500 uppercase mb-1 block">
              Employee
            </label>
            <select
              value={spFilter}
              onChange={(e) => setSpFilter(e.target.value)}
              className="w-full rounded-xl px-3 py-2.5 text-xs font-semibold bg-white/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-700"
            >
              <option value="">All Employees</option>
              {employeesList.map((e) => (
                <option key={e.spNumber} value={e.spNumber}>
                  {e.spNumber} — {e.fullName}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs font-semibold">
          {error}
        </div>
      )}

      {/* Shift Totals Row */}
      {data && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
            {[
              { label: "Total Duty", value: data.shiftTotals.totalDuty, color: "from-sky-500 to-indigo-600 text-white" },
              { label: "Shift A", value: data.shiftTotals.A, color: "bg-white/75 dark:bg-slate-900/70" },
              { label: "Shift B", value: data.shiftTotals.B, color: "bg-white/75 dark:bg-slate-900/70" },
              { label: "Shift C", value: data.shiftTotals.C, color: "bg-white/75 dark:bg-slate-900/70" },
              { label: "Shift G", value: data.shiftTotals.G, color: "bg-white/75 dark:bg-slate-900/70" },
              { label: "OFF Days", value: data.shiftTotals.OFF, color: "bg-red-500/10 text-red-700 dark:text-red-300 border-red-400/40" },
              { label: "Leaves", value: data.shiftTotals.LEAVE, color: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-400/40" },
            ].map((s) => (
              <div
                key={s.label}
                className={`rounded-2xl p-3.5 border border-slate-200/70 dark:border-slate-800 shadow-sm ${
                  s.color.startsWith("from-") ? `bg-gradient-to-br ${s.color}` : s.color
                }`}
              >
                <div className="text-[10px] font-bold uppercase opacity-80">
                  {s.label}
                </div>
                <div className="text-2xl font-black mt-0.5">{s.value}</div>
              </div>
            ))}
          </div>

          {/* Horizontal Designation Comparison Chart */}
          <div className="glass-card rounded-3xl p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-extrabold">
                Designation-Wise Horizontal Duty Comparison
              </h4>
              <span className="text-[11px] font-mono text-slate-500">
                {data.designationComparison.length} designation(s)
              </span>
            </div>

            {data.designationComparison.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                No approved attendance records match the selected period.
              </p>
            ) : (
              <div className="space-y-3">
                {data.designationComparison.map((row) => {
                  const pct = Math.max(
                    6,
                    Math.round((row.totalDuty / maxDesigDuty) * 100)
                  );
                  return (
                    <div key={row.designation} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-bold truncate">
                          {row.designation}{" "}
                          <span className="text-[11px] font-normal text-slate-500">
                            ({row.employees} emp)
                          </span>
                        </span>
                        <span className="font-mono font-extrabold text-sky-600 dark:text-sky-400 shrink-0">
                          {row.totalDuty} duties
                        </span>
                      </div>
                      <div className="w-full h-3.5 rounded-full bg-slate-200/70 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-sky-500 via-indigo-500 to-teal-400 transition-all duration-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap gap-2 text-[10px] font-mono text-slate-500">
                        <span>A:{row.shiftA}</span>
                        <span>B:{row.shiftB}</span>
                        <span>C:{row.shiftC}</span>
                        <span>G:{row.shiftG}</span>
                        <span className="text-red-500 font-bold">
                          OFF:{row.offDays}
                        </span>
                        <span className="text-amber-600 font-bold">
                          LV:{row.leaves}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Continuous Duty (6+ Consecutive Days) Detection */}
          <div className="glass-card rounded-3xl p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Flame className="w-4 h-4 text-rose-500" />
                <h4 className="text-sm font-extrabold">
                  Continuous Duty Report (6+ Consecutive Days)
                </h4>
              </div>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-rose-500/15 text-rose-600 dark:text-rose-300">
                {data.continuousDutyAlerts.length} Flagged
              </span>
            </div>

            {data.continuousDutyAlerts.length === 0 ? (
              <p className="text-xs text-slate-500 py-3">
                No employees worked 6 or more consecutive duty days in this period.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase text-slate-500">
                      <th className="py-2 pr-3">SP Number</th>
                      <th className="py-2 pr-3">Employee</th>
                      <th className="py-2 pr-3">Designation</th>
                      <th className="py-2 pr-3">Streak</th>
                      <th className="py-2">Period</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/60">
                    {data.continuousDutyAlerts.map((alert) => (
                      <tr key={alert.spNumber}>
                        <td className="py-2.5 pr-3 font-mono font-bold text-sky-600 dark:text-sky-400">
                          {alert.spNumber}
                        </td>
                        <td className="py-2.5 pr-3 font-semibold">
                          {alert.employeeName}
                        </td>
                        <td className="py-2.5 pr-3 text-slate-500">
                          {alert.designation}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white font-extrabold text-[11px]">
                            {alert.maxStreak} Days
                          </span>
                        </td>
                        <td className="py-2.5 font-mono text-[11px]">
                          {alert.streakStartDate} → {alert.streakEndDate}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Employee-Wise Comparison Table */}
          <div className="glass-card rounded-3xl p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-extrabold">
                Employee-Wise Attendance Summary
              </h4>
              <Download className="w-4 h-4 text-slate-400" />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase text-slate-500">
                    <th className="py-2 pr-3">SP Number</th>
                    <th className="py-2 pr-3">Name</th>
                    <th className="py-2 pr-3">Designation</th>
                    <th className="py-2 pr-2 text-right">Duty</th>
                    <th className="py-2 pr-2 text-right">A</th>
                    <th className="py-2 pr-2 text-right">B</th>
                    <th className="py-2 pr-2 text-right">C</th>
                    <th className="py-2 pr-2 text-right">G</th>
                    <th className="py-2 pr-2 text-right text-red-500">OFF</th>
                    <th className="py-2 text-right text-amber-600">LV</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-slate-800/60">
                  {data.employeeComparison.map((e) => (
                    <tr key={e.spNumber}>
                      <td className="py-2.5 pr-3 font-mono font-bold text-sky-600 dark:text-sky-400">
                        {e.spNumber}
                      </td>
                      <td className="py-2.5 pr-3 font-semibold">
                        {e.employeeName}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-500">
                        {e.designation}
                      </td>
                      <td className="py-2.5 pr-2 text-right font-extrabold">
                        {e.totalDuty}
                      </td>
                      <td className="py-2.5 pr-2 text-right">{e.shiftA}</td>
                      <td className="py-2.5 pr-2 text-right">{e.shiftB}</td>
                      <td className="py-2.5 pr-2 text-right">{e.shiftC}</td>
                      <td className="py-2.5 pr-2 text-right">{e.shiftG}</td>
                      <td className="py-2.5 pr-2 text-right font-bold text-red-600">
                        {e.offDays}
                      </td>
                      <td className="py-2.5 text-right font-bold text-amber-600">
                        {e.leaves}
                      </td>
                    </tr>
                  ))}
                  {data.employeeComparison.length === 0 && (
                    <tr>
                      <td
                        colSpan={10}
                        className="py-6 text-center text-slate-500"
                      >
                        No attendance data found for this filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
