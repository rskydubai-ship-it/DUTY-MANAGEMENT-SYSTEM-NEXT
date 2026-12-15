"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  IndianRupee,
  Save,
  Clock,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Eye,
  XCircle,
  History,
  FileSpreadsheet,
  Loader2,
  Search,
  Edit3,
} from "lucide-react";
import LiquidGlassCard from "./LiquidGlassCard";
import {
  DEFAULT_SALARY_CONFIG,
  excelRound,
  SalaryExcelValidationResult,
} from "@/lib/salary-constants";

interface EmployeeLite {
  spNumber: string;
  fullName: string;
  skillMatrix?: string;
  department?: string;
}

interface SalaryConfigRecord {
  id: number;
  effectiveFrom: string;
  isActive: boolean;
  skilledDutyRate: number;
  semiskilledDutyRate: number;
  unskilledDutyRate: number;
  skilledAttendBonus: number;
  semiskilledAttendBonus: number;
  unskilledAttendBonus: number;
  skilledFoodAllow: number;
  semiskilledFoodAllow: number;
  unskilledFoodAllow: number;
  skilledOtherAllow: number;
  semiskilledOtherAllow: number;
  unskilledOtherAllow: number;
  pfPercent: number;
  esicPercent: number;
  defaultOtHours: number;
  ptaxFormula?: string;
  notes?: string | null;
  updatedBy: string;
  updatedAtIst: string;
}

interface UploadBatchRecord {
  id: number;
  salaryYear: number;
  salaryMonth: number;
  fileName: string;
  worksheets: string[];
  khan1Count: number;
  khan2Count: number;
  totalRecords: number;
  totalGross: number;
  totalDeduction: number;
  totalNet: number;
  status: string;
  uploadedBy: string;
  uploadedAtIst: string;
  notes?: string | null;
}

interface SalaryExcelUploadConfirmation {
  isReplacement: boolean;
  monthName: string;
  salaryYear: number;
  salaryMonth: number;
  fileName: string;
  previousFileName: string | null;
  previousRecordCount: number;
  recordCount: number;
  khan1Count: number;
  khan2Count: number;
  uploadedAtIst: string;
  uploadedBy: string;
  message: string;
}

interface MonthlyAdjustmentRecord {
  id: number;
  spNumber: string;
  salaryYear: number;
  salaryMonth: number;
  otHours: number;
  advanceAmount: number;
  leaveAmount: number;
  holidayAmount: number;
  extraAmount: number;
  notes?: string | null;
  updatedBy: string;
  updatedAtIst: string;
}

interface AdminSalarySectionProps {
  employeesList: EmployeeLite[];
  onNotice: (type: "success" | "error", msg: string) => void;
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

function fmtNum(v: number): string {
  const n = Number(v) || 0;
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.00$/, "");
}

export default function AdminSalarySection({
  employeesList,
  onNotice,
}: AdminSalarySectionProps) {
  const now = new Date();
  const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);

  const [loading, setLoading] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [savingAdj, setSavingAdj] = useState(false);

  // 1. SALARY RATES & ALLOWANCES Form State
  const [configForm, setConfigForm] = useState({
    effectiveFrom: now.toISOString().slice(0, 10),
    skilledDutyRate: String(DEFAULT_SALARY_CONFIG.skilledDutyRate),
    semiskilledDutyRate: String(DEFAULT_SALARY_CONFIG.semiskilledDutyRate),
    unskilledDutyRate: String(DEFAULT_SALARY_CONFIG.unskilledDutyRate),
    skilledAttendBonus: String(DEFAULT_SALARY_CONFIG.skilledAttendBonus),
    semiskilledAttendBonus: String(DEFAULT_SALARY_CONFIG.semiskilledAttendBonus),
    unskilledAttendBonus: String(DEFAULT_SALARY_CONFIG.unskilledAttendBonus),
    skilledFoodAllow: String(DEFAULT_SALARY_CONFIG.skilledFoodAllow),
    semiskilledFoodAllow: String(DEFAULT_SALARY_CONFIG.semiskilledFoodAllow),
    unskilledFoodAllow: String(DEFAULT_SALARY_CONFIG.unskilledFoodAllow),
    skilledOtherAllow: String(DEFAULT_SALARY_CONFIG.skilledOtherAllow),
    semiskilledOtherAllow: String(DEFAULT_SALARY_CONFIG.semiskilledOtherAllow),
    unskilledOtherAllow: String(DEFAULT_SALARY_CONFIG.unskilledOtherAllow),
    pfPercent: String(DEFAULT_SALARY_CONFIG.pfPercent),
    esicPercent: String(DEFAULT_SALARY_CONFIG.esicPercent),
    defaultOtHours: String(DEFAULT_SALARY_CONFIG.defaultOtHours),
    notes: "",
  });
  const [configHistory, setConfigHistory] = useState<SalaryConfigRecord[]>([]);
  const [showConfigHistory, setShowConfigHistory] = useState(false);

  // 2. Employee-Wise Monthly OT & Deductions State
  const [adjYear, setAdjYear] = useState(now.getFullYear());
  const [adjMonth, setAdjMonth] = useState(now.getMonth() + 1);
  const [adjSearch, setAdjSearch] = useState("");
  const [adjForm, setAdjForm] = useState({
    spNumber: "",
    otHours: "0",
    advanceAmount: "0",
    leaveAmount: "0",
    holidayAmount: "0",
    extraAmount: "0",
    notes: "",
  });
  const [monthAdjustments, setMonthAdjustments] = useState<
    MonthlyAdjustmentRecord[]
  >([]);

  // 3. Previous Salary Excel Upload State (KHAN1 + KHAN2)
  const [excelYear, setExcelYear] = useState(prevMonthDate.getFullYear());
  const [excelMonth, setExcelMonth] = useState(prevMonthDate.getMonth() + 1);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [validatingExcel, setValidatingExcel] = useState(false);
  const [importingExcel, setImportingExcel] = useState(false);
  const [validationResult, setValidationResult] =
    useState<SalaryExcelValidationResult | null>(null);
  const [existingMonthBatch, setExistingMonthBatch] = useState<{
    id: number;
    fileName: string;
    totalRecords: number;
    uploadedAtIst: string;
    uploadedBy: string;
  } | null>(null);
  const [allowReplaceMonth, setAllowReplaceMonth] = useState(false);
  const [spOverrides, setSpOverrides] = useState<Record<string, string>>({});
  const [showPreviewTable, setShowPreviewTable] = useState(false);
  const [previewSheetFilter, setPreviewSheetFilter] = useState<string>("ALL");
  const [previewSearch, setPreviewSearch] = useState("");
  const [previewPage, setPreviewPage] = useState(1);
  const [uploadBatches, setUploadBatches] = useState<UploadBatchRecord[]>([]);
  const [excelUploadConfirmation, setExcelUploadConfirmation] =
    useState<SalaryExcelUploadConfirmation | null>(null);
  const [excelActionError, setExcelActionError] = useState<string | null>(null);
  const importingExcelRef = React.useRef(false);
  const confirmationPanelRef = React.useRef<HTMLDivElement | null>(null);

  const activeBatchForSelectedMonth = useMemo(
    () =>
      uploadBatches.find(
        (b) =>
          b.salaryYear === excelYear &&
          b.salaryMonth === excelMonth &&
          b.status === "IMPORTED"
      ) || null,
    [uploadBatches, excelYear, excelMonth]
  );

  const loadSalaryAdminData = useCallback(
    async (targetYear: number, targetMonth: number, syncConfig = false) => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/admin/salary?year=${targetYear}&month=${targetMonth}`,
          { cache: "no-store" }
        );
        const json = await res.json();
        if (!res.ok) {
          onNotice("error", json.error || "Failed to load salary settings.");
          return;
        }
        setConfigHistory(json.configHistory || []);
        setUploadBatches(json.uploadBatches || []);
        setMonthAdjustments(json.monthAdjustments || []);

        if (syncConfig && json.activeConfig) {
          const c = json.activeConfig;
          setConfigForm({
            effectiveFrom:
              json.currentIst?.dateStr || now.toISOString().slice(0, 10),
            skilledDutyRate: String(c.skilledDutyRate),
            semiskilledDutyRate: String(c.semiskilledDutyRate),
            unskilledDutyRate: String(c.unskilledDutyRate),
            skilledAttendBonus: String(c.skilledAttendBonus),
            semiskilledAttendBonus: String(c.semiskilledAttendBonus),
            unskilledAttendBonus: String(c.unskilledAttendBonus),
            skilledFoodAllow: String(c.skilledFoodAllow),
            semiskilledFoodAllow: String(c.semiskilledFoodAllow),
            unskilledFoodAllow: String(c.unskilledFoodAllow),
            skilledOtherAllow: String(c.skilledOtherAllow),
            semiskilledOtherAllow: String(c.semiskilledOtherAllow),
            unskilledOtherAllow: String(c.unskilledOtherAllow),
            pfPercent: String(c.pfPercent),
            esicPercent: String(c.esicPercent),
            defaultOtHours: String(c.defaultOtHours ?? 0),
            notes: "",
          });
        }
      } catch {
        onNotice("error", "Network error loading salary configuration.");
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onNotice]
  );

  const didSyncConfigRef = React.useRef(false);

  useEffect(() => {
    const shouldSyncConfig = !didSyncConfigRef.current;
    didSyncConfigRef.current = true;
    const id = setTimeout(() => {
      void loadSalaryAdminData(adjYear, adjMonth, shouldSyncConfig);
    }, 0);
    return () => clearTimeout(id);
  }, [adjYear, adjMonth, loadSalaryAdminData]);

  const empBySp = useMemo(
    () => new Map(employeesList.map((e) => [e.spNumber, e])),
    [employeesList]
  );

  const filteredAdjEmployees = useMemo(() => {
    const q = adjSearch.trim().toLowerCase();
    if (!q) return employeesList.slice(0, 60);
    return employeesList
      .filter(
        (e) =>
          e.spNumber.toLowerCase().includes(q) ||
          e.fullName.toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [employeesList, adjSearch]);

  const selectedAdjEmp = adjForm.spNumber
    ? empBySp.get(adjForm.spNumber) || null
    : null;

  const estimatedOtPreview = useMemo(() => {
    const skill = (selectedAdjEmp?.skillMatrix || "UNVERIFIED").toUpperCase();
    if (!["SKILLED", "SEMISKILLED", "UNSKILLED"].includes(skill)) {
      return { verified: false, dutyRate: 0, otRate: 0, otPay: 0 };
    }
    const dutyRate =
      skill === "SKILLED"
        ? Number(configForm.skilledDutyRate) || 491
        : skill === "UNSKILLED"
          ? Number(configForm.unskilledDutyRate) || 406
          : Number(configForm.semiskilledDutyRate) || 447;
    const otRate = excelRound(dutyRate / 4);
    const hours = Number(adjForm.otHours) || 0;
    const otPay = excelRound(hours * otRate);
    return { verified: true, dutyRate, otRate, otPay };
  }, [selectedAdjEmp, configForm, adjForm.otHours]);

  // Save SALARY RATES & ALLOWANCES
  const handleSaveSalaryConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    try {
      const res = await fetch("/api/admin/salary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SAVE_SALARY_CONFIG",
          effectiveFrom: configForm.effectiveFrom,
          skilledDutyRate: Number(configForm.skilledDutyRate),
          semiskilledDutyRate: Number(configForm.semiskilledDutyRate),
          unskilledDutyRate: Number(configForm.unskilledDutyRate),
          skilledAttendBonus: Number(configForm.skilledAttendBonus),
          semiskilledAttendBonus: Number(configForm.semiskilledAttendBonus),
          unskilledAttendBonus: Number(configForm.unskilledAttendBonus),
          skilledFoodAllow: Number(configForm.skilledFoodAllow),
          semiskilledFoodAllow: Number(configForm.semiskilledFoodAllow),
          unskilledFoodAllow: Number(configForm.unskilledFoodAllow),
          skilledOtherAllow: Number(configForm.skilledOtherAllow),
          semiskilledOtherAllow: Number(configForm.semiskilledOtherAllow),
          unskilledOtherAllow: Number(configForm.unskilledOtherAllow),
          pfPercent: Number(configForm.pfPercent),
          esicPercent: Number(configForm.esicPercent),
          defaultOtHours: Number(configForm.defaultOtHours),
          notes: configForm.notes,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to save salary rates.");
      onNotice("success", json.message);
      await loadSalaryAdminData(adjYear, adjMonth, true);
    } catch (err) {
      onNotice(
        "error",
        err instanceof Error ? err.message : "Failed to save salary rates."
      );
    } finally {
      setSavingConfig(false);
    }
  };

  // Save Employee-Wise Monthly OT & Adjustments
  const handleSaveEmployeeAdj = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjForm.spNumber) {
      onNotice("error", "Please select an employee SP Number first.");
      return;
    }
    setSavingAdj(true);
    try {
      const res = await fetch("/api/admin/salary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SAVE_EMPLOYEE_ADJUSTMENT",
          spNumber: adjForm.spNumber,
          salaryYear: adjYear,
          salaryMonth: adjMonth,
          otHours: Number(adjForm.otHours),
          advanceAmount: Number(adjForm.advanceAmount),
          leaveAmount: Number(adjForm.leaveAmount),
          holidayAmount: Number(adjForm.holidayAmount),
          extraAmount: Number(adjForm.extraAmount),
          notes: adjForm.notes,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to save OT adjustment.");
      onNotice("success", json.message);
      await loadSalaryAdminData(adjYear, adjMonth, false);
    } catch (err) {
      onNotice(
        "error",
        err instanceof Error ? err.message : "Failed to save OT adjustment."
      );
    } finally {
      setSavingAdj(false);
    }
  };

  // 3A. VALIDATE EXCEL (Never imports automatically!)
  const handleValidateExcel = async (overrideMap?: Record<string, string>) => {
    if (validatingExcel || importingExcelRef.current) return;
    setExcelActionError(null);
    setExcelUploadConfirmation(null);
    if (!selectedFile) {
      const msg = "Please choose an .xlsx salary workbook first.";
      setExcelActionError(msg);
      onNotice("error", msg);
      return;
    }
    setValidatingExcel(true);
    try {
      const overridesToSend = overrideMap ?? spOverrides;
      const fd = new FormData();
      fd.append("mode", "validate");
      fd.append("salaryYear", String(excelYear));
      fd.append("salaryMonth", String(excelMonth));
      fd.append("file", selectedFile);
      if (Object.keys(overridesToSend).length > 0) {
        fd.append("spOverrides", JSON.stringify(overridesToSend));
      }

      const res = await fetch("/api/admin/salary-excel", {
        method: "POST",
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Excel validation failed.");
      }
      setValidationResult(json.validation);
      setExistingMonthBatch(json.existingMonthBatch || null);
      setAllowReplaceMonth(false);
      setPreviewPage(1);

      const v = json.validation as SalaryExcelValidationResult;
      if (v.canConfirmImport) {
        setExcelActionError(null);
        onNotice(
          "success",
          `Validation passed: ${v.totalRecords} records ready (${v.sheetSummaries
            .map((s) => `${s.sheetName}: ${s.employeeCount}`)
            .join(", ")}). Preview data and click CONFIRM IMPORT.`
        );
      } else {
        const msg = `Validation found ${v.duplicateSpCount} duplicate SP conflict(s) and ${v.blockingErrorCount} blocking error(s). Resolve them before importing.`;
        setExcelActionError(msg);
        onNotice("error", msg);
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Excel validation error.";
      setExcelActionError(msg);
      onNotice("error", msg);
    } finally {
      setValidatingExcel(false);
    }
  };

  // 3B. CONFIRM IMPORT (Explicit Admin confirmation ONLY when validation passes)
  const handleConfirmExcelImport = async () => {
    if (importingExcelRef.current || importingExcel) return;
    if (!selectedFile || !validationResult?.canConfirmImport) return;
    setExcelActionError(null);

    if (existingMonthBatch && !allowReplaceMonth) {
      const msg =
        "Tick the replacement confirmation box to supersede this month's existing salary workbook.";
      setExcelActionError(msg);
      onNotice("error", msg);
      return;
    }

    importingExcelRef.current = true;
    setImportingExcel(true);
    try {
      const fd = new FormData();
      fd.append("mode", "commit");
      fd.append("salaryYear", String(excelYear));
      fd.append("salaryMonth", String(excelMonth));
      fd.append(
        "allowReplaceExistingMonth",
        allowReplaceMonth ? "true" : "false"
      );
      fd.append("file", selectedFile);
      if (Object.keys(spOverrides).length > 0) {
        fd.append("spOverrides", JSON.stringify(spOverrides));
      }

      const res = await fetch("/api/admin/salary-excel", {
        method: "POST",
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.validation) setValidationResult(json.validation);
        if (json.existingMonthBatch) {
          setExistingMonthBatch(json.existingMonthBatch);
        }
        throw new Error(json.error || "Import failed.");
      }

      const resolvedMonthName =
        json.monthName || MONTH_NAMES[excelMonth - 1] || `Month ${excelMonth}`;
      const isReplacement = Boolean(json.isReplacement);
      const confirmMsg =
        json.message ||
        (isReplacement
          ? `${resolvedMonthName} salary data replaced successfully.`
          : `${resolvedMonthName} salary data uploaded successfully.`);

      setExcelUploadConfirmation({
        isReplacement,
        monthName: resolvedMonthName,
        salaryYear: Number(json.salaryYear ?? excelYear),
        salaryMonth: Number(json.salaryMonth ?? excelMonth),
        fileName: String(json.fileName || selectedFile.name),
        previousFileName: json.previousFileName || null,
        previousRecordCount: Number(json.previousRecordCount || 0),
        recordCount: Number(json.recordCount ?? validationResult.totalRecords),
        khan1Count: Number(json.khan1Count || 0),
        khan2Count: Number(json.khan2Count || 0),
        uploadedAtIst: String(json.uploadedAtIst || ""),
        uploadedBy: String(json.uploadedBy || ""),
        message: confirmMsg,
      });

      onNotice("success", confirmMsg);
      handleCancelExcel(true);
      await loadSalaryAdminData(adjYear, adjMonth, false);
      setTimeout(() => {
        confirmationPanelRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
      }, 60);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Import error.";
      setExcelActionError(msg);
      onNotice("error", msg);
    } finally {
      importingExcelRef.current = false;
      setImportingExcel(false);
    }
  };

  // 3C. CANCEL Excel Session
  const handleCancelExcel = (preserveConfirmation = false) => {
    setSelectedFile(null);
    setValidationResult(null);
    setExistingMonthBatch(null);
    setAllowReplaceMonth(false);
    setSpOverrides({});
    setShowPreviewTable(false);
    setPreviewSearch("");
    setPreviewSheetFilter("ALL");
    setPreviewPage(1);
    setExcelActionError(null);
    if (!preserveConfirmation) {
      setExcelUploadConfirmation(null);
    }
  };

  const filteredPreviewRows = useMemo(() => {
    if (!validationResult) return [];
    const q = previewSearch.trim().toLowerCase();
    return validationResult.rows.filter((r) => {
      if (
        previewSheetFilter !== "ALL" &&
        r.sheetName.toUpperCase() !== previewSheetFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        r.spNumber.toLowerCase().includes(q) ||
        r.employeeName.toLowerCase().includes(q) ||
        r.skillMatrix.toLowerCase().includes(q)
      );
    });
  }, [validationResult, previewSheetFilter, previewSearch]);

  const PREVIEW_PAGE_SIZE = 25;
  const previewTotalPages = Math.max(
    1,
    Math.ceil(filteredPreviewRows.length / PREVIEW_PAGE_SIZE)
  );
  const pagedPreviewRows = filteredPreviewRows.slice(
    (previewPage - 1) * PREVIEW_PAGE_SIZE,
    previewPage * PREVIEW_PAGE_SIZE
  );

  return (
    <div className="lg-page-enter space-y-5">
      {/* ================================================================= */}
      {/* SECTION 1: SALARY RATES & ALLOWANCES (Versioned with History)     */}
      {/* ================================================================= */}
      <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-black tracking-tight flex items-center gap-2">
              <IndianRupee className="w-4 h-4 text-cyan-500 lg-icon-glow" />
              <span>SALARY RATES &amp; ALLOWANCES</span>
            </h3>
            <p className="text-[11px] text-slate-600 dark:text-slate-300/80">
              Configure skill-wise Duty Rate, Attendance Bonus, Food Allowance,
              Other Allowance, PF &amp; ESIC. Saving creates a versioned record
              preserving previous months&apos; rates.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowConfigHistory((v) => !v)}
            className="px-3 py-1.5 rounded-full lg-btn-glass text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <History className="w-3.5 h-3.5" />
            <span>
              {showConfigHistory ? "Hide History" : `Rate History (${configHistory.length})`}
            </span>
          </button>
        </div>

        {loading && configHistory.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading salary
            configuration...
          </div>
        ) : (
          <form onSubmit={handleSaveSalaryConfig} className="space-y-4">
            {/* Skill-Matrix Rate Grid */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-white/15 text-[10px] uppercase text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-2">Component</th>
                    <th className="py-2 px-2">SKILLED (₹)</th>
                    <th className="py-2 px-2">SEMISKILLED (₹)</th>
                    <th className="py-2 pl-2">UNSKILLED (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/40 dark:divide-white/10">
                  <tr>
                    <td className="py-2.5 pr-2 font-extrabold">
                      A. Duty Rate (per day)
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        value={configForm.skilledDutyRate}
                        onChange={(e) =>
                          setConfigForm({
                            ...configForm,
                            skilledDutyRate: e.target.value,
                          })
                        }
                        className="w-full min-w-[85px] rounded-xl px-2.5 py-1.5 font-mono font-bold lg-input text-slate-900 dark:text-white"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        value={configForm.semiskilledDutyRate}
                        onChange={(e) =>
                          setConfigForm({
                            ...configForm,
                            semiskilledDutyRate: e.target.value,
                          })
                        }
                        className="w-full min-w-[85px] rounded-xl px-2.5 py-1.5 font-mono font-bold lg-input text-slate-900 dark:text-white"
                      />
                    </td>
                    <td className="py-2 pl-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        value={configForm.unskilledDutyRate}
                        onChange={(e) =>
                          setConfigForm({
                            ...configForm,
                            unskilledDutyRate: e.target.value,
                          })
                        }
                        className="w-full min-w-[85px] rounded-xl px-2.5 py-1.5 font-mono font-bold lg-input text-slate-900 dark:text-white"
                      />
                    </td>
                  </tr>

                  <tr>
                    <td className="py-2.5 pr-2">
                      <div className="font-extrabold">
                        B. Attendance Bonus (per duty day)
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        Skill Rate × Approved Duty Days
                      </div>
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        value={configForm.skilledAttendBonus}
                        onChange={(e) =>
                          setConfigForm({
                            ...configForm,
                            skilledAttendBonus: e.target.value,
                          })
                        }
                        className="w-full min-w-[85px] rounded-xl px-2.5 py-1.5 font-mono font-bold lg-input text-slate-900 dark:text-white"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        value={configForm.semiskilledAttendBonus}
                        onChange={(e) =>
                          setConfigForm({
                            ...configForm,
                            semiskilledAttendBonus: e.target.value,
                          })
                        }
                        className="w-full min-w-[85px] rounded-xl px-2.5 py-1.5 font-mono font-bold lg-input text-slate-900 dark:text-white"
                      />
                    </td>
                    <td className="py-2 pl-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        value={configForm.unskilledAttendBonus}
                        onChange={(e) =>
                          setConfigForm({
                            ...configForm,
                            unskilledAttendBonus: e.target.value,
                          })
                        }
                        className="w-full min-w-[85px] rounded-xl px-2.5 py-1.5 font-mono font-bold lg-input text-slate-900 dark:text-white"
                      />
                    </td>
                  </tr>

                  <tr>
                    <td className="py-2.5 pr-2">
                      <div className="font-extrabold">
                        C. Food Allowance (per duty day)
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        All categories ₹40 × Duty Days
                      </div>
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        value={configForm.skilledFoodAllow}
                        onChange={(e) =>
                          setConfigForm({
                            ...configForm,
                            skilledFoodAllow: e.target.value,
                          })
                        }
                        className="w-full min-w-[85px] rounded-xl px-2.5 py-1.5 font-mono font-bold lg-input text-slate-900 dark:text-white"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        value={configForm.semiskilledFoodAllow}
                        onChange={(e) =>
                          setConfigForm({
                            ...configForm,
                            semiskilledFoodAllow: e.target.value,
                          })
                        }
                        className="w-full min-w-[85px] rounded-xl px-2.5 py-1.5 font-mono font-bold lg-input text-slate-900 dark:text-white"
                      />
                    </td>
                    <td className="py-2 pl-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        value={configForm.unskilledFoodAllow}
                        onChange={(e) =>
                          setConfigForm({
                            ...configForm,
                            unskilledFoodAllow: e.target.value,
                          })
                        }
                        className="w-full min-w-[85px] rounded-xl px-2.5 py-1.5 font-mono font-bold lg-input text-slate-900 dark:text-white"
                      />
                    </td>
                  </tr>

                  <tr>
                    <td className="py-2.5 pr-2">
                      <div className="font-extrabold">
                        D. Other Allowance (per duty day)
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        Skill Rate × Approved Duty Days
                      </div>
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        value={configForm.skilledOtherAllow}
                        onChange={(e) =>
                          setConfigForm({
                            ...configForm,
                            skilledOtherAllow: e.target.value,
                          })
                        }
                        className="w-full min-w-[85px] rounded-xl px-2.5 py-1.5 font-mono font-bold lg-input text-slate-900 dark:text-white"
                      />
                    </td>
                    <td className="py-2 px-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        value={configForm.semiskilledOtherAllow}
                        onChange={(e) =>
                          setConfigForm({
                            ...configForm,
                            semiskilledOtherAllow: e.target.value,
                          })
                        }
                        className="w-full min-w-[85px] rounded-xl px-2.5 py-1.5 font-mono font-bold lg-input text-slate-900 dark:text-white"
                      />
                    </td>
                    <td className="py-2 pl-2">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        value={configForm.unskilledOtherAllow}
                        onChange={(e) =>
                          setConfigForm({
                            ...configForm,
                            unskilledOtherAllow: e.target.value,
                          })
                        }
                        className="w-full min-w-[85px] rounded-xl px-2.5 py-1.5 font-mono font-bold lg-input text-slate-900 dark:text-white"
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Deductions, Default OT & Effective Date */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
              <div>
                <label className="text-[11px] font-bold mb-1 block">
                  PF Rate (%)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  required
                  value={configForm.pfPercent}
                  onChange={(e) =>
                    setConfigForm({ ...configForm, pfPercent: e.target.value })
                  }
                  className="w-full rounded-xl px-3 py-2 text-xs font-mono font-bold lg-input text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold mb-1 block">
                  ESIC Rate (%)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="100"
                  required
                  value={configForm.esicPercent}
                  onChange={(e) =>
                    setConfigForm({
                      ...configForm,
                      esicPercent: e.target.value,
                    })
                  }
                  className="w-full rounded-xl px-3 py-2 text-xs font-mono font-bold lg-input text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold mb-1 block">
                  Default Current OT (hrs)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  required
                  value={configForm.defaultOtHours}
                  onChange={(e) =>
                    setConfigForm({
                      ...configForm,
                      defaultOtHours: e.target.value,
                    })
                  }
                  className="w-full rounded-xl px-3 py-2 text-xs font-mono font-bold lg-input text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold mb-1 block">
                  Effective Date *
                </label>
                <input
                  type="date"
                  required
                  value={configForm.effectiveFrom}
                  onChange={(e) =>
                    setConfigForm({
                      ...configForm,
                      effectiveFrom: e.target.value,
                    })
                  }
                  className="w-full rounded-xl px-3 py-2 text-xs font-mono lg-input text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                value={configForm.notes}
                onChange={(e) =>
                  setConfigForm({ ...configForm, notes: e.target.value })
                }
                placeholder="Revision notes (optional, e.g. Revised Q1 wage rates)"
                className="flex-1 min-w-[200px] rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={savingConfig}
                className="px-5 py-2.5 rounded-xl lg-btn lg-btn-electric text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {savingConfig ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>Save Salary Rates &amp; Allowances</span>
              </button>
            </div>

            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              P-TAX automatically applies the KHAN ENTERPRISE slab (₹10,000–19,999
              → ₹0; ₹20,001–29,999 → ₹100; ₹30,001–49,999 → ₹140). ADVANCE is
              entered separately per employee below.
            </p>
          </form>
        )}

        {/* Versioned Salary Config History */}
        {showConfigHistory && configHistory.length > 0 && (
          <div className="pt-2 border-t border-white/15 overflow-x-auto">
            <h4 className="text-xs font-extrabold mb-2">
              Salary Configuration History (Effective Dates)
            </h4>
            <table className="w-full text-left text-[11px]">
              <thead>
                <tr className="border-b border-white/15 text-[10px] uppercase text-slate-500 dark:text-slate-400">
                  <th className="py-1.5 pr-2">Effective From</th>
                  <th className="py-1.5 pr-2">Duty (S/SS/US)</th>
                  <th className="py-1.5 pr-2">Bonus (S/SS/US)</th>
                  <th className="py-1.5 pr-2">Food</th>
                  <th className="py-1.5 pr-2">Other (S/SS/US)</th>
                  <th className="py-1.5 pr-2">PF / ESIC</th>
                  <th className="py-1.5">Saved By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/40 dark:divide-white/10">
                {configHistory.map((h) => (
                  <tr key={h.id}>
                    <td className="py-2 pr-2 font-mono font-bold whitespace-nowrap">
                      {h.effectiveFrom}
                      {h.isActive && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[9px] font-black">
                          ACTIVE
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-2 font-mono">
                      {h.skilledDutyRate}/{h.semiskilledDutyRate}/
                      {h.unskilledDutyRate}
                    </td>
                    <td className="py-2 pr-2 font-mono">
                      {h.skilledAttendBonus}/{h.semiskilledAttendBonus}/
                      {h.unskilledAttendBonus}
                    </td>
                    <td className="py-2 pr-2 font-mono">
                      {h.skilledFoodAllow}
                    </td>
                    <td className="py-2 pr-2 font-mono">
                      {h.skilledOtherAllow}/{h.semiskilledOtherAllow}/
                      {h.unskilledOtherAllow}
                    </td>
                    <td className="py-2 pr-2 font-mono">
                      {h.pfPercent}% / {h.esicPercent}%
                    </td>
                    <td className="py-2 text-slate-500 dark:text-slate-400">
                      {h.updatedBy}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </LiquidGlassCard>

      {/* ================================================================= */}
      {/* SECTION 2: EMPLOYEE-WISE MONTHLY OT & ADJUSTMENTS                 */}
      {/* ================================================================= */}
      <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-black tracking-tight flex items-center gap-2">
              <Clock className="w-4 h-4 text-teal-400 lg-icon-glow" />
              <span>Employee-Wise OT &amp; Monthly Adjustments</span>
            </h3>
            <p className="text-[11px] text-slate-600 dark:text-slate-300/80">
              Current month OT defaults to 0. Enter employee-wise OT hours,
              Advance, Leave, Holiday, or Extra amounts for live calculation.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={adjMonth}
              onChange={(e) => setAdjMonth(Number(e.target.value))}
              className="rounded-xl px-2.5 py-1.5 text-xs font-bold lg-input text-slate-900 dark:text-white"
            >
              {MONTH_NAMES.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
            <select
              value={adjYear}
              onChange={(e) => setAdjYear(Number(e.target.value))}
              className="rounded-xl px-2.5 py-1.5 text-xs font-bold lg-input text-slate-900 dark:text-white"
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

        <form onSubmit={handleSaveEmployeeAdj} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={adjSearch}
                onChange={(e) => setAdjSearch(e.target.value)}
                placeholder="Filter employee by SP or Name..."
                className="w-full pl-8 pr-3 py-2 rounded-xl text-xs lg-input text-slate-900 dark:text-white"
              />
            </div>
            <select
              required
              value={adjForm.spNumber}
              onChange={(e) => {
                const sp = e.target.value;
                const existing = monthAdjustments.find((a) => a.spNumber === sp);
                setAdjForm({
                  spNumber: sp,
                  otHours: existing ? String(existing.otHours) : "0",
                  advanceAmount: existing ? String(existing.advanceAmount) : "0",
                  leaveAmount: existing ? String(existing.leaveAmount) : "0",
                  holidayAmount: existing ? String(existing.holidayAmount) : "0",
                  extraAmount: existing ? String(existing.extraAmount) : "0",
                  notes: existing?.notes || "",
                });
              }}
              className="w-full rounded-xl px-3 py-2 text-xs font-semibold lg-input text-slate-900 dark:text-white"
            >
              <option value="">Select Employee (SP Number) *</option>
              {filteredAdjEmployees.map((e) => (
                <option key={e.spNumber} value={e.spNumber}>
                  {e.spNumber} — {e.fullName} ({e.skillMatrix || "UNVERIFIED"})
                </option>
              ))}
            </select>
          </div>

          {selectedAdjEmp && (
            <div className="p-3 rounded-2xl lg-subpanel flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-extrabold">{selectedAdjEmp.fullName}</span>{" "}
                <span className="font-mono text-blue-600 dark:text-cyan-300">
                  ({selectedAdjEmp.spNumber})
                </span>{" "}
                · Skill:{" "}
                <strong>{selectedAdjEmp.skillMatrix || "UNVERIFIED"}</strong>
              </div>
              {estimatedOtPreview.verified ? (
                <div className="font-mono text-[11px] font-bold text-teal-700 dark:text-teal-300">
                  OT Rate: ₹{estimatedOtPreview.otRate}/hr · Est. OT Pay: ₹
                  {estimatedOtPreview.otPay}
                </div>
              ) : (
                <div className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                  UNVERIFIED — Confirm skill in Employees tab before salary
                  calculation
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div>
              <label className="text-[10px] font-bold block mb-1">
                OT Hours
              </label>
              <input
                type="number"
                step="0.5"
                min="0"
                required
                value={adjForm.otHours}
                onChange={(e) =>
                  setAdjForm({ ...adjForm, otHours: e.target.value })
                }
                className="w-full rounded-xl px-2.5 py-2 text-xs font-mono font-bold lg-input text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold block mb-1">
                Advance (₹)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                value={adjForm.advanceAmount}
                onChange={(e) =>
                  setAdjForm({ ...adjForm, advanceAmount: e.target.value })
                }
                className="w-full rounded-xl px-2.5 py-2 text-xs font-mono font-bold lg-input text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold block mb-1">
                Leave Pay (₹)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                value={adjForm.leaveAmount}
                onChange={(e) =>
                  setAdjForm({ ...adjForm, leaveAmount: e.target.value })
                }
                className="w-full rounded-xl px-2.5 py-2 text-xs font-mono font-bold lg-input text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold block mb-1">
                Holiday (₹)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                value={adjForm.holidayAmount}
                onChange={(e) =>
                  setAdjForm({ ...adjForm, holidayAmount: e.target.value })
                }
                className="w-full rounded-xl px-2.5 py-2 text-xs font-mono font-bold lg-input text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="text-[10px] font-bold block mb-1">
                Extra (₹)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                value={adjForm.extraAmount}
                onChange={(e) =>
                  setAdjForm({ ...adjForm, extraAmount: e.target.value })
                }
                className="w-full rounded-xl px-2.5 py-2 text-xs font-mono font-bold lg-input text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              placeholder="Remarks (optional)"
              value={adjForm.notes}
              onChange={(e) =>
                setAdjForm({ ...adjForm, notes: e.target.value })
              }
              className="flex-1 min-w-[180px] rounded-xl px-3 py-2 text-xs lg-input text-slate-900 dark:text-white"
            />
            <button
              type="submit"
              disabled={savingAdj || !adjForm.spNumber}
              className="px-4 py-2 rounded-xl lg-btn lg-btn-teal text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {savingAdj ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>Save Employee OT &amp; Adjustments</span>
            </button>
          </div>
        </form>

        {/* Saved Adjustments Table for Selected Month */}
        {monthAdjustments.length > 0 && (
          <div className="pt-2 border-t border-white/15 overflow-x-auto">
            <div className="text-[11px] font-extrabold mb-1.5">
              Saved Adjustments — {MONTH_NAMES[adjMonth - 1]} {adjYear} (
              {monthAdjustments.length})
            </div>
            <table className="w-full text-left text-[11px]">
              <thead>
                <tr className="border-b border-white/15 text-[10px] uppercase text-slate-500 dark:text-slate-400">
                  <th className="py-1.5 pr-2">SP Number</th>
                  <th className="py-1.5 pr-2">Employee</th>
                  <th className="py-1.5 pr-2">OT Hrs</th>
                  <th className="py-1.5 pr-2">Advance</th>
                  <th className="py-1.5 pr-2">Leave/Hol/Ext</th>
                  <th className="py-1.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/40 dark:divide-white/10">
                {monthAdjustments.map((a) => {
                  const emp = empBySp.get(a.spNumber);
                  return (
                    <tr key={a.id}>
                      <td className="py-2 pr-2 font-mono font-bold text-blue-600 dark:text-cyan-300">
                        {a.spNumber}
                      </td>
                      <td className="py-2 pr-2 font-semibold">
                        {emp?.fullName || a.spNumber}
                      </td>
                      <td className="py-2 pr-2 font-mono font-bold">
                        {fmtNum(a.otHours)}
                      </td>
                      <td className="py-2 pr-2 font-mono">
                        ₹{fmtNum(a.advanceAmount)}
                      </td>
                      <td className="py-2 pr-2 font-mono">
                        ₹{fmtNum(a.leaveAmount)} / ₹{fmtNum(a.holidayAmount)} /
                        ₹{fmtNum(a.extraAmount)}
                      </td>
                      <td className="py-2 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setAdjForm({
                              spNumber: a.spNumber,
                              otHours: String(a.otHours),
                              advanceAmount: String(a.advanceAmount),
                              leaveAmount: String(a.leaveAmount),
                              holidayAmount: String(a.holidayAmount),
                              extraAmount: String(a.extraAmount),
                              notes: a.notes || "",
                            })
                          }
                          className="px-2.5 py-1 rounded-lg bg-blue-500/15 border border-blue-400/30 text-blue-700 dark:text-cyan-300 font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3 h-3" /> Edit
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </LiquidGlassCard>

      {/* ================================================================= */}
      {/* SECTION 3: PREVIOUS SALARY EXCEL UPLOAD (KHAN1 + KHAN2)           */}
      {/* ================================================================= */}
      <LiquidGlassCard className="rounded-[2rem] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-black tracking-tight flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-violet-400 lg-icon-glow" />
              <span>Previous Month Salary Excel Upload (KHAN1 &amp; KHAN2)</span>
            </h3>
            <p className="text-[11px] text-slate-600 dark:text-slate-300/80">
              Select Month &amp; Year and upload the historical salary workbook.
              Data is NEVER imported automatically — validate, resolve any
              duplicates, preview, and explicitly confirm.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              data-testid="salary-excel-month-select"
              value={excelMonth}
              onChange={(e) => {
                setExcelMonth(Number(e.target.value));
                setValidationResult(null);
                setExistingMonthBatch(null);
                setAllowReplaceMonth(false);
                setSpOverrides({});
                setShowPreviewTable(false);
                setExcelActionError(null);
                setExcelUploadConfirmation(null);
              }}
              className="rounded-xl px-2.5 py-1.5 text-xs font-bold lg-input text-slate-900 dark:text-white"
            >
              {MONTH_NAMES.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
            <select
              data-testid="salary-excel-year-select"
              value={excelYear}
              onChange={(e) => {
                setExcelYear(Number(e.target.value));
                setValidationResult(null);
                setExistingMonthBatch(null);
                setAllowReplaceMonth(false);
                setSpOverrides({});
                setShowPreviewTable(false);
                setExcelActionError(null);
                setExcelUploadConfirmation(null);
              }}
              className="rounded-xl px-2.5 py-1.5 text-xs font-bold lg-input text-slate-900 dark:text-white"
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
        </div>

        {/* Selected Month Active Workbook Status */}
        <div
          data-testid="salary-excel-active-month-status"
          className="px-3.5 py-2.5 rounded-2xl lg-subpanel flex flex-wrap items-center justify-between gap-2 text-[11px]"
        >
          {activeBatchForSelectedMonth ? (
            <div className="space-y-0.5">
              <div className="font-extrabold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Active Workbook for {MONTH_NAMES[excelMonth - 1]} {excelYear}:{" "}
                  <span className="font-mono">
                    {activeBatchForSelectedMonth.fileName}
                  </span>
                </span>
              </div>
              <div className="text-[10px] text-slate-600 dark:text-slate-300/85">
                Records: <strong>{activeBatchForSelectedMonth.totalRecords}</strong>{" "}
                (KHAN1: {activeBatchForSelectedMonth.khan1Count}, KHAN2:{" "}
                {activeBatchForSelectedMonth.khan2Count}) · Uploaded by{" "}
                <strong>{activeBatchForSelectedMonth.uploadedBy}</strong> on{" "}
                <span className="font-mono">
                  {activeBatchForSelectedMonth.uploadedAtIst}
                </span>
              </div>
            </div>
          ) : (
            <span className="text-slate-600 dark:text-slate-300 font-semibold">
              No salary workbook uploaded yet for {MONTH_NAMES[excelMonth - 1]}{" "}
              {excelYear}.
            </span>
          )}
        </div>

        {/* Persistent Upload / Replacement Success Confirmation Panel */}
        {excelUploadConfirmation && (
          <div
            ref={confirmationPanelRef}
            role="status"
            aria-live="polite"
            data-testid="salary-excel-confirmation-panel"
            className="p-4 rounded-2xl bg-emerald-500/15 border border-emerald-400/55 text-emerald-950 dark:text-emerald-100 space-y-2.5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-300 shrink-0 mt-0.5" />
                <div>
                  <div
                    data-testid="salary-excel-confirmation-title"
                    className="text-sm font-black tracking-tight text-emerald-800 dark:text-emerald-200"
                  >
                    {excelUploadConfirmation.message}
                  </div>
                  <div className="text-[11px] font-semibold text-emerald-800/85 dark:text-emerald-200/85 mt-0.5">
                    Database transaction completed. This workbook is now active
                    for {excelUploadConfirmation.monthName}{" "}
                    {excelUploadConfirmation.salaryYear}.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setExcelUploadConfirmation(null)}
                className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-[10px] font-extrabold text-emerald-800 dark:text-emerald-200 cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs pt-2 border-t border-emerald-400/30">
              <div>
                <span className="font-bold opacity-75">Month:</span>{" "}
                <span className="font-extrabold">
                  {excelUploadConfirmation.monthName}{" "}
                  {excelUploadConfirmation.salaryYear}
                </span>
              </div>
              <div>
                <span className="font-bold opacity-75">
                  {excelUploadConfirmation.isReplacement
                    ? "Records Replaced / Uploaded:"
                    : "Records Uploaded:"}
                </span>{" "}
                <span className="font-mono font-extrabold">
                  {excelUploadConfirmation.recordCount}
                </span>{" "}
                <span className="text-[10px] font-mono opacity-80">
                  (KHAN1: {excelUploadConfirmation.khan1Count}, KHAN2:{" "}
                  {excelUploadConfirmation.khan2Count})
                </span>
              </div>
              {excelUploadConfirmation.isReplacement &&
                excelUploadConfirmation.previousFileName && (
                  <div className="sm:col-span-2">
                    <span className="font-bold opacity-75">Previous File:</span>{" "}
                    <span className="font-mono font-semibold line-through opacity-80">
                      {excelUploadConfirmation.previousFileName}
                    </span>
                    {excelUploadConfirmation.previousRecordCount > 0 && (
                      <span className="text-[10px] ml-1 opacity-75">
                        ({excelUploadConfirmation.previousRecordCount} records)
                      </span>
                    )}
                  </div>
                )}
              <div className="sm:col-span-2">
                <span className="font-bold opacity-75">
                  {excelUploadConfirmation.isReplacement
                    ? "Latest File:"
                    : "Uploaded File:"}
                </span>{" "}
                <span
                  data-testid="salary-excel-confirmation-filename"
                  className="font-mono font-extrabold"
                >
                  {excelUploadConfirmation.fileName}
                </span>
              </div>
              <div className="sm:col-span-2">
                <span className="font-bold opacity-75">
                  {excelUploadConfirmation.isReplacement
                    ? "Replaced On:"
                    : "Uploaded On:"}
                </span>{" "}
                <span className="font-mono font-bold">
                  {excelUploadConfirmation.uploadedAtIst}
                </span>
                {excelUploadConfirmation.uploadedBy && (
                  <span className="ml-1.5 opacity-80">
                    by <strong>{excelUploadConfirmation.uploadedBy}</strong>
                  </span>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Inline Error Banner (Validation / Server / Duplicate Protection Errors) */}
        {excelActionError && (
          <div
            role="alert"
            data-testid="salary-excel-error-banner"
            className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-400/50 text-rose-800 dark:text-rose-200 text-xs font-bold flex items-start gap-2"
          >
            <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
            <span>{excelActionError}</span>
          </div>
        )}

        {/* File Picker (Only selects file, NEVER auto-imports) */}
        <label className="flex flex-col sm:flex-row items-center justify-center gap-2 py-5 px-4 rounded-2xl border-2 border-dashed border-cyan-400/45 hover:border-cyan-400 lg-subpanel cursor-pointer text-xs font-extrabold text-blue-700 dark:text-cyan-300 transition">
          <Upload className="w-4 h-4 shrink-0" />
          <span>
            {selectedFile
              ? `Selected: ${selectedFile.name} (${(selectedFile.size / 1024).toFixed(1)} KB)`
              : "Choose Salary Excel Workbook (.xlsx) — Supports KHAN1 & KHAN2"}
          </span>
          <input
            data-testid="salary-excel-file-input"
            type="file"
            accept=".xlsx"
            onChange={(e) => {
              const f = e.target.files?.[0] || null;
              setSelectedFile(f);
              setValidationResult(null);
              setExistingMonthBatch(null);
              setAllowReplaceMonth(false);
              setSpOverrides({});
              setShowPreviewTable(false);
              setExcelActionError(null);
              setExcelUploadConfirmation(null);
              e.target.value = "";
            }}
            className="hidden"
          />
        </label>

        {/* 4 Explicit Action Buttons: VALIDATE EXCEL | PREVIEW DATA | CONFIRM IMPORT | CANCEL */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="salary-excel-validate-btn"
            disabled={!selectedFile || validatingExcel || importingExcel}
            onClick={() => void handleValidateExcel()}
            className="px-4 py-2.5 rounded-xl lg-btn lg-btn-electric text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
          >
            {validatingExcel ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            <span>{validatingExcel ? "VALIDATING..." : "VALIDATE EXCEL"}</span>
          </button>

          <button
            type="button"
            disabled={!validationResult}
            onClick={() => setShowPreviewTable((v) => !v)}
            className="px-4 py-2.5 rounded-xl lg-btn-glass text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>{showPreviewTable ? "HIDE PREVIEW" : "PREVIEW DATA"}</span>
          </button>

          <button
            type="button"
            data-testid="salary-excel-confirm-btn"
            disabled={
              !validationResult ||
              !validationResult.canConfirmImport ||
              importingExcel ||
              (Boolean(existingMonthBatch) && !allowReplaceMonth)
            }
            onClick={() => void handleConfirmExcelImport()}
            className="px-4 py-2.5 rounded-xl lg-btn lg-btn-teal text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            {importingExcel ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span>
              {importingExcel
                ? existingMonthBatch
                  ? "REPLACING..."
                  : "UPLOADING..."
                : existingMonthBatch
                  ? "CONFIRM REPLACE"
                  : "CONFIRM IMPORT"}
            </span>
          </button>

          <button
            type="button"
            disabled={!selectedFile && !validationResult && !excelActionError}
            onClick={() => handleCancelExcel(false)}
            className="px-4 py-2.5 rounded-xl lg-btn bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-700 dark:text-rose-200 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <XCircle className="w-3.5 h-3.5" />
            <span>CANCEL</span>
          </button>
        </div>

        {/* Validation Summary Report */}
        {validationResult && (
          <div className="space-y-3 pt-2 border-t border-white/15">
            <div className="p-4 rounded-2xl lg-subpanel space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-black">
                  Validation Report: {validationResult.fileName} (
                  {validationResult.monthDisplay})
                </div>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-black ${
                    validationResult.canConfirmImport
                      ? "bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 border border-emerald-400/40"
                      : "bg-rose-500/20 text-rose-800 dark:text-rose-200 border border-rose-400/40"
                  }`}
                >
                  {validationResult.canConfirmImport
                    ? "READY TO IMPORT"
                    : "IMPORT BLOCKED — RESOLVE CONFLICTS"}
                </span>
              </div>

              {/* Worksheets Detected + Counts */}
              <div className="text-[11px] text-slate-600 dark:text-slate-300">
                Worksheets detected:{" "}
                <strong className="font-mono">
                  {validationResult.worksheetNames.join(", ") || "None"}
                </strong>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                {validationResult.sheetSummaries.map((s) => (
                  <div
                    key={s.sheetName}
                    className="p-2.5 rounded-xl bg-white/40 dark:bg-white/5 border border-white/20"
                  >
                    <div className="text-[10px] font-black uppercase text-blue-700 dark:text-cyan-300">
                      {s.sheetName}
                    </div>
                    <div className="text-lg font-black">{s.employeeCount}</div>
                    <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                      Net: ₹{Math.round(s.totalNet).toLocaleString("en-IN")}
                    </div>
                    {s.sheetTotalRowNumber !== null && (
                      <div
                        className={`text-[9px] font-bold mt-0.5 ${
                          s.sheetTotalMatched
                            ? "text-emerald-600 dark:text-emerald-300"
                            : "text-amber-600 dark:text-amber-300"
                        }`}
                      >
                        {s.sheetTotalMatched
                          ? "TOTAL Row Verified ✓"
                          : "TOTAL Row Variance"}
                      </div>
                    )}
                  </div>
                ))}
                <div className="p-2.5 rounded-xl bg-white/40 dark:bg-white/5 border border-white/20">
                  <div className="text-[10px] font-black uppercase opacity-75">
                    Total Records
                  </div>
                  <div className="text-lg font-black">
                    {validationResult.totalRecords}
                  </div>
                  <div className="text-[10px] text-emerald-700 dark:text-emerald-300 font-bold">
                    Valid: {validationResult.validRecords}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-white/40 dark:bg-white/5 border border-white/20">
                  <div className="text-[10px] font-black uppercase opacity-75">
                    Checks
                  </div>
                  <div className="text-[11px] font-bold space-y-0.5 mt-0.5">
                    <div
                      className={
                        validationResult.duplicateSpCount > 0
                          ? "text-rose-600 dark:text-rose-300"
                          : "text-emerald-600 dark:text-emerald-300"
                      }
                    >
                      Duplicate SPs: {validationResult.duplicateSpCount}
                    </div>
                    <div>
                      Missing SP/Name: {validationResult.missingSpCount}/
                      {validationResult.missingNameCount}
                    </div>
                    <div>
                      Invalid Values: {validationResult.invalidSalaryCount}
                    </div>
                    <div>
                      Formula Notes: {validationResult.formulaDiscrepancyCount}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Existing Month Audited Replace Protection */}
            {existingMonthBatch && (
              <div
                data-testid="salary-excel-replace-confirm-box"
                className="p-3.5 rounded-2xl bg-amber-500/15 border border-amber-400/50 text-xs space-y-2"
              >
                <div className="font-extrabold text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  <span>
                    Replacement Confirmation Required for{" "}
                    {MONTH_NAMES[excelMonth - 1]} {excelYear}: Existing active
                    workbook{" "}
                    <span className="font-mono">
                      {existingMonthBatch.fileName}
                    </span>{" "}
                    ({existingMonthBatch.totalRecords} records, uploaded by{" "}
                    {existingMonthBatch.uploadedBy} on{" "}
                    {existingMonthBatch.uploadedAtIst}) will be replaced by{" "}
                    <span className="font-mono">
                      {validationResult.fileName}
                    </span>{" "}
                    ({validationResult.totalRecords} records). Other months will
                    NOT be affected.
                  </span>
                </div>
                <label className="inline-flex items-center gap-2 font-bold cursor-pointer">
                  <input
                    data-testid="salary-excel-replace-checkbox"
                    type="checkbox"
                    checked={allowReplaceMonth}
                    onChange={(e) => setAllowReplaceMonth(e.target.checked)}
                    className="rounded"
                  />
                  <span>
                    I confirm replacing the existing{" "}
                    {MONTH_NAMES[excelMonth - 1]} {excelYear} salary workbook
                    (full audit history will be preserved)
                  </span>
                </label>
              </div>
            )}

            {/* Duplicate SP Conflict Resolver */}
            {validationResult.duplicateConflicts.length > 0 && (
              <div className="p-4 rounded-2xl bg-rose-500/15 border border-rose-400/50 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-black text-rose-800 dark:text-rose-200 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
                    <span>
                      Duplicate SP Number Conflict(s) Detected — Import Blocked
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={validatingExcel}
                    onClick={() => void handleValidateExcel(spOverrides)}
                    className="px-3.5 py-1.5 rounded-xl lg-btn lg-btn-electric text-[11px] font-extrabold cursor-pointer"
                  >
                    Re-Validate with SP Corrections
                  </button>
                </div>

                {validationResult.duplicateConflicts.map((conflict) => (
                  <div
                    key={conflict.spNumber}
                    className="p-3 rounded-xl bg-white/60 dark:bg-slate-950/50 border border-rose-400/35 space-y-2"
                  >
                    <div className="text-xs font-mono font-black text-rose-700 dark:text-rose-300">
                      Duplicate SP: {conflict.spNumber} (
                      {conflict.occurrences.length} rows)
                    </div>
                    <div className="space-y-1.5">
                      {conflict.occurrences.map((occ) => {
                        const rowKey = `${occ.sheetName}:${occ.excelRowNumber}`;
                        return (
                          <div
                            key={rowKey}
                            className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-white/70 dark:bg-white/5 text-[11px]"
                          >
                            <div className="space-y-0.5">
                              <div className="font-bold">
                                {occ.sheetName} Row {occ.excelRowNumber} ·{" "}
                                {occ.employeeName}
                              </div>
                              <div className="font-mono text-[10px] text-slate-600 dark:text-slate-400">
                                UAN: {occ.uanNumber || "—"} · ESIC:{" "}
                                {occ.esicNumber || "—"} · Gross: ₹
                                {occ.grossPayment} · Net: ₹{occ.netPayable}
                              </div>
                            </div>
                            <input
                              type="text"
                              value={spOverrides[rowKey] ?? ""}
                              onChange={(e) =>
                                setSpOverrides((prev) => ({
                                  ...prev,
                                  [rowKey]: e.target.value.toUpperCase(),
                                }))
                              }
                              placeholder="Enter corrected SP (optional)"
                              className="w-48 rounded-lg px-2.5 py-1 text-[11px] font-mono uppercase lg-input text-slate-900 dark:text-white"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Blocking Errors & Formula Discrepancy Warnings */}
            {validationResult.blockingErrors.length > 0 && (
              <div className="p-3.5 rounded-2xl bg-rose-500/12 border border-rose-400/40 text-[11px] space-y-1 max-h-40 overflow-y-auto">
                <div className="font-black text-rose-800 dark:text-rose-200">
                  Blocking Errors ({validationResult.blockingErrors.length})
                </div>
                {validationResult.blockingErrors.slice(0, 30).map((err, i) => (
                  <div key={i} className="font-mono">
                    • {err.sheetName}
                    {err.excelRowNumber ? ` Row ${err.excelRowNumber}` : ""}:{" "}
                    {err.message}
                  </div>
                ))}
              </div>
            )}

            {validationResult.formulaDiscrepancies.length > 0 && (
              <div className="p-3.5 rounded-2xl bg-amber-500/12 border border-amber-400/40 text-[11px] space-y-1 max-h-40 overflow-y-auto">
                <div className="font-black text-amber-900 dark:text-amber-200">
                  Formula Discrepancy Notes (
                  {validationResult.formulaDiscrepancies.length}) — Original
                  Excel values will be preserved verbatim
                </div>
                {validationResult.formulaDiscrepancies
                  .slice(0, 30)
                  .map((w, i) => (
                    <div key={i} className="font-mono">
                      • {w.sheetName} Row {w.excelRowNumber} ({w.spNumber || "—"}
                      ): {w.detail}
                    </div>
                  ))}
              </div>
            )}

            {/* Preview Data Table */}
            {showPreviewTable && (
              <div className="space-y-2.5 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {["ALL", ...validationResult.sheetSummaries.map((s) => s.sheetName.toUpperCase())].map(
                      (sh) => (
                        <button
                          key={sh}
                          type="button"
                          onClick={() => {
                            setPreviewSheetFilter(sh);
                            setPreviewPage(1);
                          }}
                          className={`px-3 py-1 rounded-full text-[11px] font-extrabold cursor-pointer ${
                            previewSheetFilter === sh
                              ? "lg-btn lg-btn-electric text-white"
                              : "lg-btn-glass"
                          }`}
                        >
                          {sh}
                        </button>
                      )
                    )}
                  </div>
                  <input
                    type="text"
                    value={previewSearch}
                    onChange={(e) => {
                      setPreviewSearch(e.target.value);
                      setPreviewPage(1);
                    }}
                    placeholder="Search SP or Name..."
                    className="w-52 rounded-xl px-3 py-1.5 text-xs lg-input text-slate-900 dark:text-white"
                  />
                </div>

                <div className="overflow-x-auto rounded-2xl border border-white/15">
                  <table className="w-full text-left text-[11px]">
                    <thead>
                      <tr className="border-b border-white/15 bg-white/25 dark:bg-white/5 text-[10px] uppercase">
                        <th className="py-2 px-2">Sheet/Row</th>
                        <th className="py-2 px-2">SP Number</th>
                        <th className="py-2 px-2">Name</th>
                        <th className="py-2 px-2">Skill</th>
                        <th className="py-2 px-2">Duty/OT</th>
                        <th className="py-2 px-2">Gross</th>
                        <th className="py-2 px-2">Ded</th>
                        <th className="py-2 px-2">Net</th>
                        <th className="py-2 px-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/40 dark:divide-white/10">
                      {pagedPreviewRows.map((r) => (
                        <tr key={`${r.sheetName}:${r.excelRowNumber}`}>
                          <td className="py-1.5 px-2 font-mono whitespace-nowrap">
                            {r.sheetName}:{r.excelRowNumber}
                          </td>
                          <td className="py-1.5 px-2 font-mono font-bold text-blue-600 dark:text-cyan-300">
                            {r.spNumber || "—"}
                          </td>
                          <td className="py-1.5 px-2 font-semibold">
                            {r.employeeName}
                          </td>
                          <td className="py-1.5 px-2">{r.skillMatrix}</td>
                          <td className="py-1.5 px-2 font-mono">
                            {r.dutyAttend}d / {r.otHours}h
                          </td>
                          <td className="py-1.5 px-2 font-mono">
                            ₹{r.grossPayment}
                          </td>
                          <td className="py-1.5 px-2 font-mono">
                            ₹{r.totalDeduction}
                          </td>
                          <td className="py-1.5 px-2 font-mono font-extrabold text-emerald-700 dark:text-emerald-300">
                            ₹{r.netPayable}
                          </td>
                          <td className="py-1.5 px-2">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[9px] font-black ${
                                r.status === "VALID"
                                  ? "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                                  : r.status === "WARNING"
                                    ? "bg-amber-500/20 text-amber-800 dark:text-amber-300"
                                    : "bg-rose-500/20 text-rose-700 dark:text-rose-300"
                              }`}
                            >
                              {r.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {previewTotalPages > 1 && (
                  <div className="flex items-center justify-between text-xs">
                    <span>
                      Page {previewPage} of {previewTotalPages} (
                      {filteredPreviewRows.length} rows)
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={previewPage <= 1}
                        onClick={() =>
                          setPreviewPage((p) => Math.max(1, p - 1))
                        }
                        className="px-3 py-1 rounded-full lg-btn-glass disabled:opacity-40 cursor-pointer"
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={previewPage >= previewTotalPages}
                        onClick={() =>
                          setPreviewPage((p) =>
                            Math.min(previewTotalPages, p + 1)
                          )
                        }
                        className="px-3 py-1 rounded-full lg-btn-glass disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Excel Upload Batch History */}
        {uploadBatches.length > 0 && (
          <div className="pt-3 border-t border-white/15 overflow-x-auto">
            <h4 className="text-xs font-extrabold mb-2">
              Imported Historical Salary Workbooks ({uploadBatches.length})
            </h4>
            <table className="w-full text-left text-[11px]">
              <thead>
                <tr className="border-b border-white/15 text-[10px] uppercase text-slate-500 dark:text-slate-400">
                  <th className="py-1.5 pr-2">Month</th>
                  <th className="py-1.5 pr-2">Workbook</th>
                  <th className="py-1.5 pr-2">KHAN1 / KHAN2</th>
                  <th className="py-1.5 pr-2">Total Net</th>
                  <th className="py-1.5 pr-2">Status</th>
                  <th className="py-1.5 pr-2">Uploaded By</th>
                  <th className="py-1.5">Uploaded At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/40 dark:divide-white/10">
                {uploadBatches.map((b) => (
                  <tr key={b.id}>
                    <td className="py-2 pr-2 font-mono font-bold whitespace-nowrap">
                      {MONTH_NAMES[b.salaryMonth - 1]?.slice(0, 3).toUpperCase()}
                      -{b.salaryYear}
                    </td>
                    <td className="py-2 pr-2 truncate max-w-[200px]" title={b.fileName}>
                      {b.fileName}
                    </td>
                    <td className="py-2 pr-2 font-mono">
                      {b.khan1Count} / {b.khan2Count} ({b.totalRecords})
                    </td>
                    <td className="py-2 pr-2 font-mono font-bold">
                      ₹{Math.round(b.totalNet).toLocaleString("en-IN")}
                    </td>
                    <td className="py-2 pr-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[9px] font-black ${
                          b.status === "IMPORTED"
                            ? "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                            : "bg-slate-400/20 text-slate-500"
                        }`}
                      >
                        {b.status === "IMPORTED" ? "ACTIVE" : b.status}
                      </span>
                    </td>
                    <td className="py-2 pr-2 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {b.uploadedBy}
                    </td>
                    <td className="py-2 font-mono text-[10px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {b.uploadedAtIst}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </LiquidGlassCard>
    </div>
  );
}
