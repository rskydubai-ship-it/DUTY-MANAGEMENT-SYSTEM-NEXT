import { jsPDF } from "jspdf";
import { COMPANY_HEADER, SalarySlipData } from "./salary-constants";

function fmtAmt(value: number): string {
  const num = Number(value) || 0;
  return Number.isInteger(num)
    ? String(num)
    : num.toFixed(2).replace(/\.00$/, "");
}

/**
 * Ensures text rendered with jsPDF built-in Helvetica (WinAnsi) never contains
 * unencodable Unicode glyphs like Indian Rupee (₹) or curly punctuation.
 */
function pdfSafeText(value: unknown, fallback = ""): string {
  const raw = String(value ?? "").trim();
  if (!raw) return fallback;
  return raw
    .replace(/\u20B9/g, "Rs. ")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u00B7/g, "-")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildSalarySlipFileName(slip: SalarySlipData): string {
  const safeSp = String(slip.employeeId || "EMPLOYEE").replace(
    /[^A-Z0-9_-]/gi,
    ""
  );
  const safeMonth = String(slip.monthDisplay || "PAYSLIP").replace(
    /[^A-Z0-9_-]/gi,
    ""
  );
  return `KHAN-ENTERPRISE-PaySlip-${safeSp}-${safeMonth}.pdf`;
}

export function buildSalarySlipSummaryText(slip: SalarySlipData): string {
  return [
    `${COMPANY_HEADER.name} - ${COMPANY_HEADER.documentTitle}`,
    `Month: ${slip.monthDisplay}`,
    `Employee: ${slip.employeeName} (${slip.employeeId})`,
    `Skill Matrix: ${slip.skillMatrix}`,
    `Duty: ${fmtAmt(slip.dutyDays)} days x Rs.${fmtAmt(slip.dutyRate)} = Rs.${fmtAmt(slip.basicPayment)}`,
    `OT: ${fmtAmt(slip.otHours)} hrs x Rs.${fmtAmt(slip.otRate)} = Rs.${fmtAmt(slip.otPayment)}`,
    `Attend Bonus: Rs.${fmtAmt(slip.attendBonus)} | Food Allow: Rs.${fmtAmt(slip.foodAllow)} | Other Allow: Rs.${fmtAmt(slip.otherAllow)}`,
    `Gross Payment: Rs.${fmtAmt(slip.grossPayment)}`,
    `Deductions (PF Rs.${fmtAmt(slip.pfAmount)} + ESIC Rs.${fmtAmt(slip.esicAmount)} + P-TAX Rs.${fmtAmt(slip.ptaxAmount)} + Advance Rs.${fmtAmt(slip.advanceAmount)}): Rs.${fmtAmt(slip.totalDeduction)}`,
    `Net Payable Amount: Rs.${fmtAmt(slip.netPayable)}`,
  ].join("\n");
}

/**
 * Generates an A4 print-friendly Monthly Pay Slip PDF following the exact
 * company structure and field order of the KHAN ENTERPRISE reference slip.
 */
export function generateSalarySlipPdf(slip: SalarySlipData): jsPDF {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageW = 210;
  const marginX = 16;
  const tableW = pageW - marginX * 2; // 178mm

  // Column layout matching the exact KHAN ENTERPRISE slip grid:
  // Col 1: SL.NO (22mm) | Col 2: LABEL (46mm) | Col 3: QTY / DETAILS (44mm) | Col 4: RATE (28mm) | Col 5: TOTAL (38mm)
  const c1 = marginX;
  const w1 = 22;
  const c2 = c1 + w1;
  const w2 = 46;
  const c3 = c2 + w2;
  const w3 = 44;
  const c4 = c3 + w3;
  const w4 = 28;
  const c5 = c4 + w4;
  const w5 = tableW - (w1 + w2 + w3 + w4); // 38mm

  doc.setDrawColor(20, 20, 20);
  doc.setTextColor(15, 23, 42);

  let y = 18;

  const drawBox = (
    x: number,
    top: number,
    w: number,
    h: number,
    fillRgb?: [number, number, number]
  ) => {
    doc.setLineWidth(0.35);
    if (fillRgb) {
      doc.setFillColor(fillRgb[0], fillRgb[1], fillRgb[2]);
      doc.rect(x, top, w, h, "FD");
    } else {
      doc.rect(x, top, w, h, "S");
    }
  };

  // Outer header block: KHAN ENTERPRISE + Address
  const headerH = 22;
  drawBox(marginX, y, tableW, headerH, [248, 250, 252]);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(COMPANY_HEADER.name, pageW / 2, y + 8.5, { align: "center" });
  doc.setFontSize(11);
  doc.text(COMPANY_HEADER.address, pageW / 2, y + 17, { align: "center" });
  y += headerH;

  // MONTHLY PAY SLIP title row
  const titleH = 10;
  drawBox(marginX, y, tableW, titleH, [241, 245, 249]);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text(COMPANY_HEADER.documentTitle, pageW / 2, y + 6.8, {
    align: "center",
  });
  y += titleH;

  // Employee Info Grid (2 rows x 4 cells)
  const infoH = 9.5;
  const eW1 = 44; // EMPLOYEE ID / SKILL MATRIX
  const eW2 = 46; // ID value / SKILL value
  const eW3 = 30; // NAME / MONTH
  const eW4 = tableW - (eW1 + eW2 + eW3); // 58mm Name / Month value

  // Row 1: EMPLOYEE ID | <id> | NAME | <name>
  drawBox(marginX, y, eW1, infoH);
  drawBox(marginX + eW1, y, eW2, infoH);
  drawBox(marginX + eW1 + eW2, y, eW3, infoH);
  drawBox(marginX + eW1 + eW2 + eW3, y, eW4, infoH);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("EMPLOYEE ID", marginX + eW1 / 2, y + 6.3, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.text(pdfSafeText(slip.employeeId), marginX + eW1 + eW2 / 2, y + 6.3, {
    align: "center",
  });
  doc.setFont("helvetica", "bold");
  doc.text("NAME", marginX + eW1 + eW2 + 3, y + 6.3);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.text(
    pdfSafeText(slip.employeeName).slice(0, 28),
    marginX + eW1 + eW2 + eW3 + eW4 / 2,
    y + 6.3,
    { align: "center" }
  );
  y += infoH;

  // Row 2: SKILL MATRIX | <skill> | MONTH | <month>
  drawBox(marginX, y, eW1, infoH);
  drawBox(marginX + eW1, y, eW2, infoH);
  drawBox(marginX + eW1 + eW2, y, eW3, infoH);
  drawBox(marginX + eW1 + eW2 + eW3, y, eW4, infoH);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("SKILL MATRIX", marginX + 3, y + 6.3);
  doc.setFont("helvetica", "normal");
  doc.text(pdfSafeText(slip.skillMatrix), marginX + eW1 + eW2 / 2, y + 6.3, {
    align: "center",
  });
  doc.setFont("helvetica", "bold");
  doc.text("MONTH", marginX + eW1 + eW2 + 3, y + 6.3);
  doc.setFont("helvetica", "normal");
  doc.text(
    pdfSafeText(slip.monthDisplay),
    marginX + eW1 + eW2 + eW3 + eW4 / 2,
    y + 6.3,
    {
      align: "center",
    }
  );
  y += infoH;

  // EARNINGS Section Banner
  const secH = 9;
  drawBox(marginX, y, tableW, secH, [241, 245, 249]);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("EARNINGS", pageW / 2, y + 6.2, { align: "center" });
  y += secH;

  // EARNINGS Table Header: SL.NO | DESCRIPTION (w2+w3) | RATE (w4) | TOTAL (w5)
  const thH = 9;
  drawBox(c1, y, w1, thH);
  drawBox(c2, y, w2 + w3, thH);
  drawBox(c4, y, w4, thH);
  drawBox(c5, y, w5, thH);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("SL.NO", c1 + w1 / 2, y + 6, { align: "center" });
  doc.text("DESCRIPTION", c2 + (w2 + w3) / 2, y + 6, { align: "center" });
  doc.text("RATE", c4 + w4 / 2, y + 6, { align: "center" });
  doc.text("TOTAL", c5 + w5 / 2, y + 6, { align: "center" });
  y += thH;

  const rowH = 9.5;
  // Row 1: DUTY
  drawBox(c1, y, w1, rowH);
  drawBox(c2, y, w2, rowH);
  drawBox(c3, y, w3, rowH);
  drawBox(c4, y, w4, rowH);
  drawBox(c5, y, w5, rowH);
  doc.setFont("helvetica", "bold");
  doc.text("1", c1 + w1 / 2, y + 6.2, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.text("DUTY", c2 + 3, y + 6.2);
  doc.setFont("helvetica", "bold");
  doc.text(fmtAmt(slip.dutyDays), c3 + w3 / 2, y + 6.2, { align: "center" });
  doc.text(fmtAmt(slip.dutyRate), c4 + w4 / 2, y + 6.2, { align: "center" });
  doc.text(fmtAmt(slip.basicPayment), c5 + w5 / 2, y + 6.2, {
    align: "center",
  });
  y += rowH;

  // Row 2: OT
  drawBox(c1, y, w1, rowH);
  drawBox(c2, y, w2, rowH);
  drawBox(c3, y, w3, rowH);
  drawBox(c4, y, w4, rowH);
  drawBox(c5, y, w5, rowH);
  doc.setFont("helvetica", "bold");
  doc.text("2", c1 + w1 / 2, y + 6.2, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.text("OT", c2 + 3, y + 6.2);
  doc.setFont("helvetica", "bold");
  doc.text(fmtAmt(slip.otHours), c3 + w3 / 2, y + 6.2, { align: "center" });
  doc.text(fmtAmt(slip.otRate), c4 + w4 / 2, y + 6.2, { align: "center" });
  doc.text(fmtAmt(slip.otPayment), c5 + w5 / 2, y + 6.2, { align: "center" });
  y += rowH;

  // Rows 3–8: Merged DESCRIPTION+RATE column + TOTAL column (exact image structure)
  const mergedW = w2 + w3 + w4;
  const earningRows: Array<[string, string, number]> = [
    [
      "3",
      pdfSafeText(slip.attendBonusLabel, "ATTEND BONUS"),
      slip.attendBonus,
    ],
    ["4", pdfSafeText(slip.foodAllowLabel, "FOOD ALLOW"), slip.foodAllow],
    ["5", pdfSafeText(slip.otherAllowLabel, "OTHER ALLOW"), slip.otherAllow],
    ["6", "LEAVE", slip.leaveAmount],
    ["7", "HOLIDAY", slip.holidayAmount],
    ["8", "EXTRA", slip.extraAmount],
  ];

  for (const [sl, desc, total] of earningRows) {
    const lines = doc.splitTextToSize(desc, mergedW - 6) as string[];
    const h = Math.max(rowH, lines.length * 5.2 + 4);
    drawBox(c1, y, w1, h);
    drawBox(c2, y, mergedW, h);
    drawBox(c5, y, w5, h);

    const midY = y + h / 2 + 1.5;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text(sl, c1 + w1 / 2, midY, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    const startTextY = y + (h - lines.length * 4.8) / 2 + 3.8;
    doc.text(lines, c2 + 3, startTextY);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text(fmtAmt(total), c5 + w5 / 2, midY, { align: "center" });
    y += h;
  }

  // GROSS PAYMENT Row
  drawBox(marginX, y, tableW - w5, rowH, [248, 250, 252]);
  drawBox(c5, y, w5, rowH, [248, 250, 252]);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.text("GROSS PAYMENT", marginX + 3, y + 6.3);
  doc.text(fmtAmt(slip.grossPayment), c5 + w5 / 2, y + 6.3, {
    align: "center",
  });
  y += rowH;

  // EXPENSE / DEDUCTIONS Banner
  drawBox(marginX, y, tableW, secH, [241, 245, 249]);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("EXPENSE / DEDUCTIONS", pageW / 2, y + 6.2, { align: "center" });
  y += secH;

  // Deductions Header: SL.NO | DESCRIPTION | DETAILS | TOTAL
  drawBox(c1, y, w1, thH);
  drawBox(c2, y, w2, thH);
  drawBox(c3, y, w3 + w4, thH);
  drawBox(c5, y, w5, thH);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.text("SL.NO", c1 + w1 / 2, y + 6, { align: "center" });
  doc.text("DESCRIPTION", c2 + w2 / 2, y + 6, { align: "center" });
  doc.text("DETAILS", c3 + (w3 + w4) / 2, y + 6, { align: "center" });
  doc.text("TOTAL", c5 + w5 / 2, y + 6, { align: "center" });
  y += thH;

  const deductionRows: Array<[string, string, string, number]> = [
    [
      "9",
      `P.F.-${fmtAmt(slip.pfPercent)}%`,
      pdfSafeText(slip.uanNumber, "-"),
      slip.pfAmount,
    ],
    [
      "10",
      `ESIC-${fmtAmt(slip.esicPercent)}%`,
      pdfSafeText(slip.esicNumber, "-"),
      slip.esicAmount,
    ],
    ["11", "P-TAX", "", slip.ptaxAmount],
    ["12", "ADVANCE", "", slip.advanceAmount],
  ];

  for (const [sl, label, details, total] of deductionRows) {
    drawBox(c1, y, w1, rowH);
    drawBox(c2, y, w2, rowH);
    drawBox(c3, y, w3 + w4, rowH);
    drawBox(c5, y, w5, rowH);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text(sl, c1 + w1 / 2, y + 6.2, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.text(label, c2 + 3, y + 6.2);
    if (details) {
      doc.setFont("helvetica", "normal");
      doc.text(details, c3 + 3, y + 6.2);
    }
    doc.setFont("helvetica", "bold");
    doc.text(fmtAmt(total), c5 + w5 / 2, y + 6.2, { align: "center" });
    y += rowH;
  }

  // TOTAL DEDUCTION Row
  drawBox(marginX, y, tableW - w5, rowH, [248, 250, 252]);
  drawBox(c5, y, w5, rowH, [248, 250, 252]);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.text("TOTAL DEDUCTION", marginX + 3, y + 6.3);
  doc.text(fmtAmt(slip.totalDeduction), c5 + w5 / 2, y + 6.3, {
    align: "center",
  });
  y += rowH;

  // NET PAYABLE AMOUNT Row
  const netH = 11;
  drawBox(marginX, y, tableW - w5, netH, [236, 253, 245]);
  drawBox(c5, y, w5, netH, [236, 253, 245]);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11.5);
  doc.text("NET PAYABLE AMOUNT", marginX + 3, y + 7.2);
  doc.text(`Rs. ${fmtAmt(slip.netPayable)}`, c5 + w5 / 2, y + 7.2, {
    align: "center",
  });
  y += netH;

  // Crisp outer border around the entire pay slip
  doc.setLineWidth(0.75);
  doc.rect(marginX, 18, tableW, y - 18, "S");

  // Footer audit line
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    pdfSafeText(
      `Source: ${slip.sourceLabel}${slip.sheetName ? ` (${slip.sheetName})` : ""} - Computer-generated pay slip`
    ),
    pageW / 2,
    y + 8,
    { align: "center" }
  );

  return doc;
}

/**
 * Generates and validates raw PDF bytes (`%PDF-` signature + non-empty payload).
 */
export function generateSalarySlipPdfBuffer(slip: SalarySlipData): Uint8Array {
  const doc = generateSalarySlipPdf(slip);
  const arrayBuffer = doc.output("arraybuffer");
  const bytes = new Uint8Array(arrayBuffer);
  const header = String.fromCharCode(
    bytes[0] || 0,
    bytes[1] || 0,
    bytes[2] || 0,
    bytes[3] || 0,
    bytes[4] || 0
  );
  if (header !== "%PDF-" || bytes.byteLength < 1000) {
    throw new Error("Generated salary slip PDF failed integrity validation.");
  }
  return bytes;
}

export function isAndroidWebViewClient(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return false;
  }
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
  };
  if (win.Capacitor?.isNativePlatform?.()) {
    return true;
  }
  const ua = navigator.userAgent || "";
  return /Android/i.test(ua) && /;\s*wv\)/i.test(ua);
}

function triggerBrowserBlobDownload(blob: Blob, fileName: string): void {
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = fileName;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Generous delay before revoking so mobile Safari / Firefox / Chrome complete saving
  window.setTimeout(() => {
    URL.revokeObjectURL(blobUrl);
  }, 60_000);
}

export interface SalaryPdfActionOptions {
  /** Authenticated HTTPS PDF endpoint for Android WebView and fallback downloads */
  serverPdfUrl?: string;
}

export function downloadSalarySlipPdf(
  slip: SalarySlipData,
  options?: SalaryPdfActionOptions
): "downloaded" {
  const fileName = buildSalarySlipFileName(slip);
  const bytes = generateSalarySlipPdfBuffer(slip);

  // Android Capacitor WebView silently ignores blob: <a download> links;
  // route through our authenticated HTTPS application/pdf endpoint instead.
  if (isAndroidWebViewClient() && options?.serverPdfUrl) {
    window.location.assign(options.serverPdfUrl);
    return "downloaded";
  }

  try {
    const blob = new Blob([bytes.buffer as ArrayBuffer], {
      type: "application/pdf",
    });
    triggerBrowserBlobDownload(blob, fileName);
    return "downloaded";
  } catch (err) {
    if (options?.serverPdfUrl) {
      window.location.assign(options.serverPdfUrl);
      return "downloaded";
    }
    throw err;
  }
}

export type SalaryPdfShareOutcome =
  | "shared_file"
  | "shared_summary"
  | "downloaded"
  | "cancelled";

export async function shareSalarySlipPdf(
  slip: SalarySlipData,
  options?: SalaryPdfActionOptions
): Promise<SalaryPdfShareOutcome> {
  const fileName = buildSalarySlipFileName(slip);
  const bytes = generateSalarySlipPdfBuffer(slip);
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: "application/pdf",
  });
  const title = `${COMPANY_HEADER.name} Pay Slip - ${slip.monthDisplay}`;
  const shortText = `Monthly Pay Slip for ${slip.employeeName} (${slip.employeeId}) - ${slip.monthDisplay}`;

  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    // Tier 1: Native OS file share with actual PDF attachment
    if (typeof File !== "undefined") {
      try {
        const file = new File([blob], fileName, { type: "application/pdf" });
        const supportsFileShare =
          typeof navigator.canShare === "function"
            ? navigator.canShare({ files: [file] })
            : false;

        if (supportsFileShare) {
          await navigator.share({
            title,
            text: shortText,
            files: [file],
          });
          return "shared_file";
        }
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return "cancelled";
        }
        // Fall through cleanly if the browser/WebView rejects PDF file sharing
      }
    }

    // Tier 2: Native OS share sheet with full pay slip summary (when file attach isn't supported)
    try {
      await navigator.share({
        title,
        text: buildSalarySlipSummaryText(slip),
      });
      return "shared_summary";
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return "cancelled";
      }
      // Fall through cleanly to reliable PDF download fallback
    }
  }

  // Tier 3: Reliable download fallback on browsers/WebViews without Web Share API
  downloadSalarySlipPdf(slip, options);
  return "downloaded";
}
