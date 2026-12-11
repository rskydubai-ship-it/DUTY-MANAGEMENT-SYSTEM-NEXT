"use client";

import React, { useCallback, useState } from "react";
import {
  ArrowLeft,
  Download,
  Share2,
  History,
  AlertTriangle,
  Loader2,
  FileText,
  Calendar,
  Calculator,
  ChevronRight,
} from "lucide-react";
import LiquidGlassCard from "./LiquidGlassCard";
import { COMPANY_HEADER, SalarySlipData } from "@/lib/salary-constants";

interface SalarySlipScreenProps {
  onBack: () => void;
  onNotice: (type: "success" | "error", text: string) => void;
}

interface SalaryApiResponse {
  found: boolean;
  caseType:
    | "CASE_3_CURRENT_MONTH_LIVE"
    | "CASE_1_PREVIOUS_MONTH_ATTENDANCE"
    | "CASE_2_PREVIOUS_MONTH_EXCEL"
    | "SKILL_UNVERIFIED"
    | "NOT_FOUND";
  slip: SalarySlipData | null;
  message: string | null;
  currentIst?: { year: number; month: number };
  error?: string;
}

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

function fmtVal(value: number): string {
  const num = Number(value) || 0;
  return Number.isInteger(num)
    ? String(num)
    : num.toFixed(2).replace(/\.00$/, "");
}

export default function SalarySlipScreen({
  onBack,
  onNotice,
}: SalarySlipScreenProps) {
  const now = new Date();
  const [activeTab, setActiveTab] = useState<"menu" | "current" | "previous">(
    "menu"
  );

  // Default previous month selector to last month
  const defaultPrevDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const [selYear, setSelYear] = useState(defaultPrevDate.getFullYear());
  const [selMonth, setSelMonth] = useState(defaultPrevDate.getMonth() + 1);

  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [data, setData] = useState<SalaryApiResponse | null>(null);

  const fetchSalary = useCallback(
    async (targetMode: "current" | "history", year?: number, month?: number) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams({ mode: targetMode });
        if (targetMode === "history" && year && month) {
          qs.set("year", String(year));
          qs.set("month", String(month));
        }
        const res = await fetch(`/api/salary?${qs.toString()}`, {
          cache: "no-store",
        });
        const json = (await res.json()) as SalaryApiResponse;
        if (!res.ok) {
          onNotice("error", json.error || "Unable to load salary slip.");
          setData(null);
          return;
        }
        setData(json);
      } catch {
        onNotice("error", "Network error while loading salary slip.");
      } finally {
        setLoading(false);
      }
    },
    [onNotice]
  );

  const handleOpenCurrentSalary = () => {
    setActiveTab("current");
    void fetchSalary("current");
  };

  const handleOpenPreviousSalary = () => {
    setActiveTab("previous");
    setData(null);
  };

  const handleLoadPrevious = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveTab("previous");
    void fetchSalary("history", selYear, selMonth);
  };

  const buildServerPdfUrl = (targetSlip: SalarySlipData): string => {
    const modeParam = activeTab === "previous" ? "history" : "current";
    const qs = new URLSearchParams({ mode: modeParam });
    if (modeParam === "history") {
      qs.set("year", String(targetSlip.salaryYear));
      qs.set("month", String(targetSlip.salaryMonth));
    }
    return `/api/salary/pdf?${qs.toString()}`;
  };

  const handleDownloadPdf = async () => {
    if (!data?.slip || downloading) return;
    setDownloading(true);
    try {
      // Lazy-load jsPDF + Capacitor Filesystem bundle ONLY when user requests PDF download
      const { downloadSalarySlipPdf } = await import("@/lib/salary-pdf");
      const result = await downloadSalarySlipPdf(data.slip, {
        serverPdfUrl: buildServerPdfUrl(data.slip),
      });
      if (result.usedNativeFilesystem && result.savedLocation) {
        onNotice("success", `Saved PDF to ${result.savedLocation}`);
      } else {
        onNotice("success", `Downloaded ${result.fileName}`);
      }
    } catch (err) {
      console.error("[Salary PDF Download] Error:", err);
      onNotice("error", "Could not generate PDF file. Please try again.");
    } finally {
      setDownloading(false);
    }
  };

  const handleSharePdf = async () => {
    if (!data?.slip || sharing) return;
    setSharing(true);
    try {
      // Lazy-load jsPDF bundle ONLY when user requests PDF sharing
      const { shareSalarySlipPdf } = await import("@/lib/salary-pdf");
      const outcome = await shareSalarySlipPdf(data.slip, {
        serverPdfUrl: buildServerPdfUrl(data.slip),
      });
      if (outcome === "cancelled") {
        return;
      }
      if (outcome === "shared_file") {
        onNotice("success", "Pay Slip PDF shared successfully.");
      } else if (outcome === "shared_summary") {
        onNotice(
          "success",
          "Pay Slip summary shared. Use Download PDF anytime to save the PDF file."
        );
      } else {
        onNotice(
          "success",
          "Direct sharing is not supported on this device — Pay Slip PDF has been saved so you can share it from your device."
        );
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return;
      }
      console.error("[Salary PDF Share] Error:", err);
      onNotice("error", "Could not share Pay Slip PDF. Please use Download PDF.");
    } finally {
      setSharing(false);
    }
  };

  const slip = data?.slip || null;

  return (
    <div className="lg-page-enter max-w-2xl mx-auto space-y-3.5">
      {/* Top Action Bar */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full lg-btn-glass text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Dashboard
        </button>
      </div>

      {/* Two Vertical Row-by-Row Salary Section Buttons (NEVER side-by-side) */}
      <LiquidGlassCard className="rounded-3xl p-4 space-y-2.5">
        <div className="flex flex-col gap-2.5 w-full">
          <button
            type="button"
            onClick={handleOpenCurrentSalary}
            disabled={loading && activeTab === "current"}
            className={`w-full px-4 py-3.5 rounded-2xl text-left flex items-center justify-between gap-3 cursor-pointer transition disabled:opacity-60 ${
              activeTab === "current"
                ? "lg-btn lg-btn-electric text-white shadow-lg"
                : "lg-btn-glass text-slate-900 dark:text-white hover:border-cyan-400/50"
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <span
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  activeTab === "current"
                    ? "bg-white/20 text-white"
                    : "bg-blue-500/15 text-blue-600 dark:text-cyan-300"
                }`}
              >
                <Calculator className="w-4 h-4" />
              </span>
              <span className="min-w-0">
                <span className="block text-xs sm:text-sm font-black tracking-wide uppercase">
                  CURRENT SALARY
                </span>
                <span
                  className={`block text-[10px] sm:text-[11px] font-semibold truncate ${
                    activeTab === "current"
                      ? "text-white/85"
                      : "text-slate-500 dark:text-slate-400"
                  }`}
                >
                  Live calculation up to today from approved attendance
                </span>
              </span>
            </span>
            <ChevronRight className="w-4 h-4 shrink-0 opacity-80" />
          </button>

          <button
            type="button"
            onClick={handleOpenPreviousSalary}
            className={`w-full px-4 py-3.5 rounded-2xl text-left flex items-center justify-between gap-3 cursor-pointer transition ${
              activeTab === "previous"
                ? "lg-btn lg-btn-electric text-white shadow-lg"
                : "lg-btn-glass text-slate-900 dark:text-white hover:border-cyan-400/50"
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <span
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  activeTab === "previous"
                    ? "bg-white/20 text-white"
                    : "bg-violet-500/15 text-violet-600 dark:text-violet-300"
                }`}
              >
                <History className="w-4 h-4" />
              </span>
              <span className="min-w-0">
                <span className="block text-xs sm:text-sm font-black tracking-wide uppercase">
                  PREVIOUS SALARY
                </span>
                <span
                  className={`block text-[10px] sm:text-[11px] font-semibold truncate ${
                    activeTab === "previous"
                      ? "text-white/85"
                      : "text-slate-500 dark:text-slate-400"
                  }`}
                >
                  View historical salary slips by month and year
                </span>
              </span>
            </span>
            <ChevronRight className="w-4 h-4 shrink-0 opacity-80" />
          </button>
        </div>
      </LiquidGlassCard>

      {/* Previous Month / Year Selector (Preserved Previous Salary Flow) */}
      {activeTab === "previous" && (
        <LiquidGlassCard className="rounded-3xl p-4">
          <form
            onSubmit={handleLoadPrevious}
            className="flex flex-wrap items-end gap-2.5"
          >
            <div className="flex-1 min-w-[130px]">
              <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 block">
                Select Month
              </label>
              <select
                value={selMonth}
                onChange={(e) => setSelMonth(Number(e.target.value))}
                className="w-full rounded-xl px-3 py-2 text-xs font-bold lg-input text-slate-900 dark:text-white"
              >
                {MONTH_NAMES.map((name, i) => (
                  <option key={name} value={i + 1}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div className="w-28">
              <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1 block">
                Year
              </label>
              <select
                value={selYear}
                onChange={(e) => setSelYear(Number(e.target.value))}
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
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-2 rounded-xl lg-btn lg-btn-teal text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>View Pay Slip</span>
            </button>
          </form>
        </LiquidGlassCard>
      )}

      {/* Loading State */}
      {loading ? (
        <LiquidGlassCard className="rounded-[2rem] p-10 text-center space-y-2">
          <Loader2 className="w-7 h-7 animate-spin text-cyan-500 mx-auto" />
          <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
            Calculating Monthly Pay Slip...
          </p>
        </LiquidGlassCard>
      ) : activeTab === "menu" ? null : !data ? null : !data.found || !slip ? (
        /* Missing Data or UNVERIFIED Skill Matrix Notice */
        <LiquidGlassCard className="rounded-[2rem] p-7 text-center space-y-3">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/15 border border-amber-400/45 flex items-center justify-center">
            {data?.caseType === "SKILL_UNVERIFIED" ? (
              <AlertTriangle className="w-7 h-7 text-amber-500" />
            ) : (
              <FileText className="w-7 h-7 text-amber-500" />
            )}
          </div>
          <h3 className="text-base font-black text-slate-900 dark:text-white">
            {data?.caseType === "SKILL_UNVERIFIED"
              ? "Skill Matrix Verification Required"
              : "Salary Slip Not Available"}
          </h3>
          <p className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 max-w-md mx-auto">
            {data?.message ||
              "Salary data has not been uploaded by Admin for the selected month. Please contact Admin."}
          </p>
          {activeTab === "previous" && (
            <div className="pt-2">
              <button
                type="button"
                onClick={handleOpenCurrentSalary}
                className="px-5 py-2.5 rounded-2xl lg-btn lg-btn-electric text-xs font-extrabold cursor-pointer"
              >
                Open Current Salary
              </button>
            </div>
          )}
        </LiquidGlassCard>
      ) : (
        /* Exact KHAN ENTERPRISE Pay Slip View */
        <LiquidGlassCard className="rounded-[2rem] p-3.5 sm:p-6 space-y-3.5">
          {/* Dynamic Calculation Period & Calculation Date Banner (Current Salary) */}
          {slip.calculationPeriod && slip.calculatedAtDate && (
            <div className="p-3 rounded-2xl bg-cyan-500/12 border border-cyan-400/40 text-slate-800 dark:text-cyan-100 text-[11px] font-semibold flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong className="font-black">Calculation Period:</strong>{" "}
                {slip.calculationPeriod}
              </span>
              <span>
                <strong className="font-black">Calculated On:</strong>{" "}
                {slip.calculatedAtDate} (IST)
              </span>
            </div>
          )}

          {/* Incomplete attendance / verification warning */}
          {slip.incompleteAttendanceWarning && (
            <div className="p-3 rounded-2xl bg-amber-500/15 border border-amber-400/50 text-amber-900 dark:text-amber-200 text-[11px] font-semibold flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
              <span>{slip.incompleteAttendanceWarning}</span>
            </div>
          )}

          {/* Authentic Print-Ready KHAN ENTERPRISE Pay Slip Sheet */}
          <div className="bg-white text-slate-950 rounded-xl border-2 border-slate-900 overflow-hidden shadow-md">
            {/* Company Header */}
            <div className="text-center px-3 py-2.5 border-b-2 border-slate-900 bg-slate-50">
              <div className="text-base sm:text-lg font-black tracking-wide uppercase">
                {COMPANY_HEADER.name}
              </div>
              <div className="text-[11px] sm:text-xs font-extrabold tracking-tight uppercase mt-0.5">
                {COMPANY_HEADER.address}
              </div>
            </div>

            {/* MONTHLY PAY SLIP Banner */}
            <div className="text-center py-1.5 border-b-2 border-slate-900 bg-slate-100 text-xs sm:text-sm font-black tracking-wider uppercase">
              {COMPANY_HEADER.documentTitle}
            </div>

            {/* Employee Info 4-Column Grid */}
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[11px] sm:text-xs">
                <tbody>
                  <tr className="border-b border-slate-900">
                    <td className="border-r border-slate-900 px-2 py-1.5 font-extrabold text-center w-[24%]">
                      EMPLOYEE ID
                    </td>
                    <td className="border-r border-slate-900 px-2 py-1.5 font-mono font-bold text-center w-[26%]">
                      {slip.employeeId}
                    </td>
                    <td className="border-r border-slate-900 px-2 py-1.5 font-extrabold w-[16%]">
                      NAME
                    </td>
                    <td className="px-2 py-1.5 font-extrabold text-center w-[34%]">
                      {slip.employeeName}
                    </td>
                  </tr>
                  <tr className="border-b-2 border-slate-900">
                    <td className="border-r border-slate-900 px-2 py-1.5 font-extrabold">
                      SKILL MATRIX
                    </td>
                    <td className="border-r border-slate-900 px-2 py-1.5 font-bold text-center">
                      {slip.skillMatrix}
                    </td>
                    <td className="border-r border-slate-900 px-2 py-1.5 font-extrabold">
                      MONTH
                    </td>
                    <td className="px-2 py-1.5 font-bold text-center">
                      {slip.monthDisplay}
                    </td>
                  </tr>

                  {/* EARNINGS Section Title */}
                  <tr className="border-b border-slate-900 bg-slate-100">
                    <td
                      colSpan={5}
                      className="py-1.5 text-center font-black tracking-wider uppercase"
                    >
                      EARNINGS
                    </td>
                  </tr>
                </tbody>
              </table>

              {/* EARNINGS & DEDUCTIONS Main 5-Column Slip Table */}
              <table className="w-full border-collapse text-[11px] sm:text-xs">
                <colgroup>
                  <col className="w-[12%]" />
                  <col className="w-[28%]" />
                  <col className="w-[22%]" />
                  <col className="w-[16%]" />
                  <col className="w-[22%]" />
                </colgroup>
                <thead>
                  <tr className="border-b border-slate-900 bg-slate-50">
                    <th className="border-r border-slate-900 px-1.5 py-1.5 font-black text-center">
                      SL.NO
                    </th>
                    <th
                      colSpan={2}
                      className="border-r border-slate-900 px-2 py-1.5 font-black text-center"
                    >
                      DESCRIPTION
                    </th>
                    <th className="border-r border-slate-900 px-1.5 py-1.5 font-black text-center">
                      RATE
                    </th>
                    <th className="px-2 py-1.5 font-black text-center">
                      TOTAL
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {/* Row 1: DUTY */}
                  <tr className="border-b border-slate-900">
                    <td className="border-r border-slate-900 px-1.5 py-1.5 font-extrabold text-center">
                      1
                    </td>
                    <td className="border-r border-slate-900 px-2 py-1.5 font-semibold">
                      DUTY
                    </td>
                    <td className="border-r border-slate-900 px-2 py-1.5 font-extrabold text-center">
                      {fmtVal(slip.dutyDays)}
                    </td>
                    <td className="border-r border-slate-900 px-1.5 py-1.5 font-extrabold text-center">
                      {fmtVal(slip.dutyRate)}
                    </td>
                    <td className="px-2 py-1.5 font-extrabold text-center">
                      {fmtVal(slip.basicPayment)}
                    </td>
                  </tr>

                  {/* Row 2: OT */}
                  <tr className="border-b border-slate-900">
                    <td className="border-r border-slate-900 px-1.5 py-1.5 font-extrabold text-center">
                      2
                    </td>
                    <td className="border-r border-slate-900 px-2 py-1.5 font-semibold">
                      OT
                    </td>
                    <td className="border-r border-slate-900 px-2 py-1.5 font-extrabold text-center">
                      {fmtVal(slip.otHours)}
                    </td>
                    <td className="border-r border-slate-900 px-1.5 py-1.5 font-extrabold text-center">
                      {fmtVal(slip.otRate)}
                    </td>
                    <td className="px-2 py-1.5 font-extrabold text-center">
                      {fmtVal(slip.otPayment)}
                    </td>
                  </tr>

                  {/* Rows 3-8 */}
                  {[
                    [
                      "3",
                      slip.attendBonusLabel || "ATTEND BONUS",
                      slip.attendBonus,
                    ],
                    ["4", slip.foodAllowLabel || "FOOD ALLOW", slip.foodAllow],
                    [
                      "5",
                      slip.otherAllowLabel || "OTHER ALLOW",
                      slip.otherAllow,
                    ],
                    ["6", "LEAVE", slip.leaveAmount],
                    ["7", "HOLIDAY", slip.holidayAmount],
                    ["8", "EXTRA", slip.extraAmount],
                  ].map(([sl, desc, val]) => (
                    <tr key={String(sl)} className="border-b border-slate-900">
                      <td className="border-r border-slate-900 px-1.5 py-1.5 font-extrabold text-center">
                        {sl}
                      </td>
                      <td
                        colSpan={3}
                        className="border-r border-slate-900 px-2 py-1.5 font-semibold"
                      >
                        {desc}
                      </td>
                      <td className="px-2 py-1.5 font-extrabold text-center">
                        {fmtVal(Number(val))}
                      </td>
                    </tr>
                  ))}

                  {/* GROSS PAYMENT */}
                  <tr className="border-b-2 border-slate-900 bg-slate-50">
                    <td
                      colSpan={4}
                      className="border-r border-slate-900 px-2 py-1.5 font-black uppercase"
                    >
                      GROSS PAYMENT
                    </td>
                    <td className="px-2 py-1.5 font-black text-center">
                      {fmtVal(slip.grossPayment)}
                    </td>
                  </tr>

                  {/* EXPENSE / DEDUCTIONS Section Banner */}
                  <tr className="border-b border-slate-900 bg-slate-100">
                    <td
                      colSpan={5}
                      className="py-1.5 text-center font-black tracking-wider uppercase"
                    >
                      EXPENSE / DEDUCTIONS
                    </td>
                  </tr>

                  {/* Deductions Header */}
                  <tr className="border-b border-slate-900 bg-slate-50">
                    <td className="border-r border-slate-900 px-1.5 py-1 font-black text-center">
                      SL.NO
                    </td>
                    <td className="border-r border-slate-900 px-2 py-1 font-black text-center">
                      DESCRIPTION
                    </td>
                    <td
                      colSpan={2}
                      className="border-r border-slate-900 px-2 py-1 font-black text-center"
                    >
                      DETAILS
                    </td>
                    <td className="px-2 py-1 font-black text-center">TOTAL</td>
                  </tr>

                  {/* Row 9: PF */}
                  <tr className="border-b border-slate-900">
                    <td className="border-r border-slate-900 px-1.5 py-1.5 font-extrabold text-center">
                      9
                    </td>
                    <td className="border-r border-slate-900 px-2 py-1.5 font-semibold">
                      P.F.-{fmtVal(slip.pfPercent)}%
                    </td>
                    <td
                      colSpan={2}
                      className="border-r border-slate-900 px-2 py-1.5 font-mono text-[11px]"
                    >
                      {slip.uanNumber || "—"}
                    </td>
                    <td className="px-2 py-1.5 font-extrabold text-center">
                      {fmtVal(slip.pfAmount)}
                    </td>
                  </tr>

                  {/* Row 10: ESIC */}
                  <tr className="border-b border-slate-900">
                    <td className="border-r border-slate-900 px-1.5 py-1.5 font-extrabold text-center">
                      10
                    </td>
                    <td className="border-r border-slate-900 px-2 py-1.5 font-semibold">
                      ESIC-{fmtVal(slip.esicPercent)}%
                    </td>
                    <td
                      colSpan={2}
                      className="border-r border-slate-900 px-2 py-1.5 font-mono text-[11px]"
                    >
                      {slip.esicNumber || "—"}
                    </td>
                    <td className="px-2 py-1.5 font-extrabold text-center">
                      {fmtVal(slip.esicAmount)}
                    </td>
                  </tr>

                  {/* Row 11: P-TAX */}
                  <tr className="border-b border-slate-900">
                    <td className="border-r border-slate-900 px-1.5 py-1.5 font-extrabold text-center">
                      11
                    </td>
                    <td className="border-r border-slate-900 px-2 py-1.5 font-semibold">
                      P-TAX
                    </td>
                    <td
                      colSpan={2}
                      className="border-r border-slate-900 px-2 py-1.5"
                    />
                    <td className="px-2 py-1.5 font-extrabold text-center">
                      {fmtVal(slip.ptaxAmount)}
                    </td>
                  </tr>

                  {/* Row 12: ADVANCE */}
                  <tr className="border-b border-slate-900">
                    <td className="border-r border-slate-900 px-1.5 py-1.5 font-extrabold text-center">
                      12
                    </td>
                    <td className="border-r border-slate-900 px-2 py-1.5 font-semibold">
                      ADVANCE
                    </td>
                    <td
                      colSpan={2}
                      className="border-r border-slate-900 px-2 py-1.5"
                    />
                    <td className="px-2 py-1.5 font-extrabold text-center">
                      {fmtVal(slip.advanceAmount)}
                    </td>
                  </tr>

                  {/* TOTAL DEDUCTION */}
                  <tr className="border-b-2 border-slate-900 bg-slate-50">
                    <td
                      colSpan={4}
                      className="border-r border-slate-900 px-2 py-1.5 font-black uppercase"
                    >
                      TOTAL DEDUCTION
                    </td>
                    <td className="px-2 py-1.5 font-black text-center">
                      {fmtVal(slip.totalDeduction)}
                    </td>
                  </tr>

                  {/* NET PAYABLE AMOUNT */}
                  <tr className="bg-emerald-50">
                    <td
                      colSpan={4}
                      className="border-r border-slate-900 px-2 py-2 font-black text-xs sm:text-sm uppercase text-emerald-950"
                    >
                      NET PAYABLE AMOUNT
                    </td>
                    <td className="px-2 py-2 font-black text-xs sm:text-sm text-center text-emerald-950">
                      ₹{fmtVal(slip.netPayable)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Data Source Tag & PDF Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
            <span className="text-[10px] sm:text-[11px] font-bold px-3 py-1 rounded-full lg-subpanel text-slate-600 dark:text-cyan-200/85">
              Source: {slip.sourceLabel}
              {slip.sheetName ? ` (${slip.sheetName})` : ""}
            </span>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={downloading}
                onClick={() => void handleDownloadPdf()}
                className="px-4 py-2 rounded-2xl lg-btn lg-btn-electric text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{downloading ? "Saving PDF..." : "Download PDF"}</span>
              </button>
              <button
                type="button"
                disabled={sharing}
                onClick={() => void handleSharePdf()}
                className="px-4 py-2 rounded-2xl lg-btn lg-btn-teal text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>{sharing ? "Sharing..." : "Share PDF"}</span>
              </button>
            </div>
          </div>
        </LiquidGlassCard>
      )}
    </div>
  );
}
