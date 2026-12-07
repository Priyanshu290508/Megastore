/**
 * MEGASTORE — Client-Side Export Engine (CSV, Excel .xlsx, PDF, PO & Full Report)
 * Uses Megastore brand palette (#111111 Ink, #D9541E Burnt Orange, #F3EEE3 Cream)
 * and null-safe formatting ('-' for missing values, zero hardcoded fallbacks).
 */

import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  displayText,
  formatConsistentDate,
  formatNullableCurrency,
  parseNullableNumber,
} from './formatters.js';

const HISTORY_KEY = 'megastore_export_history';
const LAST_EXPORT_KEY = 'megastore_export_last_times';
const MAX_HISTORY = 10;

const INK_RGB = [17, 17, 17];
const ORANGE_RGB = [217, 84, 30];
const CREAM_RGB = [243, 238, 227];

function readJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore private mode / storage quota errors
  }
}

export function getExportHistory() {
  const list = readJsonStorage(HISTORY_KEY, []);
  return Array.isArray(list) ? list : [];
}

export function clearExportHistory() {
  writeJsonStorage(HISTORY_KEY, []);
}

export function getLastExportTimes() {
  const obj = readJsonStorage(LAST_EXPORT_KEY, {});
  return obj && typeof obj === 'object' ? obj : {};
}

export function recordExportEvent({ fileName, datasetLabel, moduleKey, format, recordCount }) {
  const nowIso = new Date().toISOString();
  const history = getExportHistory();
  const entry = {
    id: `exp-${Date.now()}`,
    fileName,
    datasetLabel,
    moduleKey,
    format: String(format || 'CSV').toUpperCase(),
    recordCount: Number(recordCount) || 0,
    generatedAt: nowIso,
  };
  const updated = [entry, ...history].slice(0, MAX_HISTORY);
  writeJsonStorage(HISTORY_KEY, updated);

  if (moduleKey) {
    const lastMap = getLastExportTimes();
    lastMap[moduleKey] = nowIso;
    writeJsonStorage(LAST_EXPORT_KEY, lastMap);
  }
  return entry;
}

function formatCellValue(col, row) {
  if (typeof col.format === 'function') {
    const out = col.format(row?.[col.key], row);
    return displayText(out);
  }
  return displayText(row?.[col.key]);
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportToCSV({
  filename = 'megastore-export',
  moduleKey = 'custom',
  moduleTitle = 'Dataset',
  scopeLabel = 'All Records',
  columns = [],
  data = [],
  summaryRow = null,
  includeTotals = true,
}) {
  const stamp = new Date().toISOString().slice(0, 10);
  const fullName = `${filename}-${stamp}.csv`;

  const headers = columns.map((c) => `"${String(c.label).replace(/"/g, '""')}"`).join(',');
  const lines = data.map((row) =>
    columns
      .map((col) => `"${String(formatCellValue(col, row)).replace(/"/g, '""')}"`)
      .join(',')
  );

  if (includeTotals && summaryRow && data.length > 0) {
    lines.push(
      columns
        .map((col) => `"${String(summaryRow[col.key] ?? '').replace(/"/g, '""')}"`)
        .join(',')
    );
  }

  const csvContent = '\uFEFF' + [headers, ...lines].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, fullName);

  recordExportEvent({
    fileName: fullName,
    datasetLabel: `${moduleTitle} (${scopeLabel})`,
    moduleKey,
    format: 'CSV',
    recordCount: data.length,
  });

  return fullName;
}

function buildWorksheet({ columns = [], data = [], summaryRow = null, includeTotals = true }) {
  const headers = columns.map((c) => c.label);
  const aoa = [headers];

  data.forEach((row) => {
    aoa.push(
      columns.map((col) => {
        if (col.excelType === 'number') {
          const n = parseNullableNumber(row?.[col.key]);
          if (n !== null) return n;
        }
        return formatCellValue(col, row);
      })
    );
  });

  if (includeTotals && summaryRow && data.length > 0) {
    aoa.push(columns.map((col) => summaryRow[col.key] ?? ''));
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = columns.map((col, idx) => {
    const maxCell = aoa.reduce((maxLen, r) => Math.max(maxLen, String(r[idx] ?? '').length), col.label.length);
    return { wch: Math.min(44, Math.max(12, maxCell + 3)) };
  });
  ws['!freeze'] = { xSplit: 0, ySplit: 1 };
  return ws;
}

export function exportToExcel({
  filename = 'megastore-export',
  moduleKey = 'custom',
  moduleTitle = 'Dataset',
  scopeLabel = 'All Records',
  columns = [],
  data = [],
  summaryRow = null,
  includeTotals = true,
  sheets = null,
}) {
  const stamp = new Date().toISOString().slice(0, 10);
  const fullName = `${filename}-${stamp}.xlsx`;
  const wb = XLSX.utils.book_new();

  let totalRecords = 0;
  if (Array.isArray(sheets) && sheets.length > 0) {
    sheets.forEach((s) => {
      const sheetRows = Array.isArray(s.data) ? s.data : [];
      totalRecords += sheetRows.length;
      const ws = buildWorksheet({
        columns: s.columns || [],
        data: sheetRows,
        summaryRow: s.summaryRow || null,
        includeTotals,
      });
      XLSX.utils.book_append_sheet(wb, ws, String(s.sheetName || 'Sheet').slice(0, 31));
    });
  } else {
    totalRecords = data.length;
    const ws = buildWorksheet({ columns, data, summaryRow, includeTotals });
    XLSX.utils.book_append_sheet(wb, ws, String(moduleTitle || 'Sheet').slice(0, 31));
  }

  XLSX.writeFile(wb, fullName);

  recordExportEvent({
    fileName: fullName,
    datasetLabel: `${moduleTitle} (${scopeLabel})`,
    moduleKey,
    format: 'EXCEL',
    recordCount: totalRecords,
  });

  return fullName;
}

function drawPdfHeader(doc, title, subtitle) {
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFillColor(...INK_RGB);
  doc.rect(0, 0, pageWidth, 54, 'F');
  doc.setFillColor(...ORANGE_RGB);
  doc.rect(0, 52, pageWidth, 4, 'F');

  doc.setTextColor(...CREAM_RGB);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(title, 28, 28);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(subtitle, 28, 43);
}

export function exportToPDF({
  filename = 'megastore-report',
  moduleKey = 'custom',
  moduleTitle = 'Report',
  scopeLabel = 'All Records',
  mallLabel = 'All Mall Properties',
  columns = [],
  data = [],
  summaryRow = null,
  includeTotals = true,
  orientation = 'landscape',
}) {
  const stamp = new Date().toISOString().slice(0, 10);
  const fullName = `${filename}-${stamp}.pdf`;

  const doc = new jsPDF({ orientation, unit: 'pt', format: 'a4' });
  drawPdfHeader(
    doc,
    `MEGASTORE · ${moduleTitle.toUpperCase()}`,
    `Scope: ${mallLabel} (${scopeLabel}) · Generated: ${formatConsistentDate(stamp)} · Rows: ${data.length}`
  );

  const head = [columns.map((c) => c.label)];
  const body = data.map((row) => columns.map((col) => formatCellValue(col, row)));
  if (includeTotals && summaryRow && data.length > 0) {
    body.push(columns.map((col) => String(summaryRow[col.key] ?? '')));
  }

  autoTable(doc, {
    startY: 70,
    head,
    body,
    styles: { fontSize: 8, cellPadding: 5, textColor: [17, 17, 17] },
    headStyles: { fillColor: INK_RGB, textColor: CREAM_RGB, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 245, 238] },
    didParseCell: (hookData) => {
      if (includeTotals && summaryRow && data.length > 0 && hookData.row.index === body.length - 1) {
        hookData.cell.styles.fontStyle = 'bold';
        hookData.cell.styles.fillColor = [234, 226, 211];
      }
    },
  });

  doc.save(fullName);

  recordExportEvent({
    fileName: fullName,
    datasetLabel: `${moduleTitle} (${scopeLabel})`,
    moduleKey,
    format: 'PDF',
    recordCount: data.length,
  });

  return fullName;
}

export function exportSinglePOToPDF(po, currency = 'USD') {
  const poNum = displayText(po.poNumber || po.reorder_id, 'PO');
  const fullName = `megastore-po-${poNum.replace(/[^a-z0-9-_]/gi, '_')}.pdf`;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });

  drawPdfHeader(
    doc,
    `MEGASTORE PURCHASE ORDER · ${poNum}`,
    `Mall: ${displayText(po.mall_id)} · Status: ${displayText(po.status)} · Created: ${formatConsistentDate(po.createdDate)}`
  );

  autoTable(doc, {
    startY: 74,
    head: [['Field', 'Value']],
    body: [
      ['PO Identifier', poNum],
      ['Vendor / Supplier', displayText(po.supplier)],
      ['Supplier Code', displayText(po.supplierCode)],
      ['Target Tenant Store', displayText(po.tenant)],
      ['Item / SKU', `${displayText(po.items)} (${displayText(po.sku)})`],
      ['Ordered Quantity', String(po.orderedQty ?? '-')],
      ['Unit Cost', formatNullableCurrency(po.unitCost, currency)],
      ['Total PO Valuation', formatNullableCurrency(po.value, currency)],
      ['Trigger / Reason', displayText(po.reason)],
      ['Expected Delivery', formatConsistentDate(po.expectedDelivery)],
      ['Actual Delivery', formatConsistentDate(po.delivered)],
      ['Notes', displayText(po.note)],
    ],
    styles: { fontSize: 9, cellPadding: 6 },
    headStyles: { fillColor: INK_RGB, textColor: CREAM_RGB },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 160 } },
  });

  doc.save(fullName);
  recordExportEvent({
    fileName: fullName,
    datasetLabel: `Purchase Order (${poNum})`,
    moduleKey: 'reorder',
    format: 'PDF',
    recordCount: 1,
  });
  return fullName;
}

export function exportFullReportToPDF({
  mallLabel = 'All Mall Properties',
  currency = 'USD',
  products = [],
  purchaseOrders = [],
  salesRows = [],
  tenants = [],
  staff = [],
}) {
  const stamp = new Date().toISOString().slice(0, 10);
  const fullName = `megastore-executive-report-${stamp}.pdf`;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });

  const totalSales = salesRows.reduce((s, r) => s + (parseNullableNumber(r.grossSales) || 0), 0);
  const hasSales = salesRows.some((r) => parseNullableNumber(r.grossSales) !== null);
  const lowStockCount = products.filter((p) => p.computedStatus?.isUrgent).length;
  const openPOs = purchaseOrders.filter((po) => po.status !== 'Delivered' && po.status !== 'Rejected').length;
  const overdueTenants = tenants.filter((t) => String(t.rentStatus || '').toLowerCase() === 'overdue').length;

  // Page 1: Executive Summary + Purchase Orders Snapshot
  drawPdfHeader(
    doc,
    'MEGASTORE EXECUTIVE OPERATIONS REPORT (PAGE 1/3)',
    `${mallLabel} · Generated: ${formatConsistentDate(stamp)}`
  );

  autoTable(doc, {
    startY: 70,
    head: [['Operational KPI', 'Live Supabase Value']],
    body: [
      ['Total Period Gross Sales', hasSales ? formatNullableCurrency(totalSales, currency, { allowZero: true }) : '-'],
      ['Active Retail Tenants', String(tenants.length)],
      ['Catalogued SKUs (Urgent / Low Stock)', `${products.length} total (${lowStockCount} urgent)`],
      ['Open Purchase Orders', String(openPOs)],
      ['Staff Roster Count', String(staff.length)],
      ['Tenants with Overdue Rent', String(overdueTenants)],
    ],
    styles: { fontSize: 9, cellPadding: 6 },
    headStyles: { fillColor: INK_RGB, textColor: CREAM_RGB },
  });

  // Page 2: Sales Leaderboard
  doc.addPage();
  drawPdfHeader(
    doc,
    'MEGASTORE STORE REVENUE & POS LEADERBOARD (PAGE 2/3)',
    `${mallLabel} · Top ${Math.min(20, salesRows.length)} stores`
  );
  autoTable(doc, {
    startY: 70,
    head: [['Rank', 'Store', 'Floor', 'Category', 'Units Sold', 'Gross Sales', 'POS Status']],
    body: salesRows.slice(0, 20).map((r) => [
      `#${String(r.rank).padStart(2, '0')}`,
      displayText(r.name),
      displayText(r.floor),
      displayText(r.category),
      r.unitsSold !== null && r.unitsSold !== undefined ? String(r.unitsSold) : '-',
      formatNullableCurrency(r.grossSales, currency),
      r.posHealth?.label || '-',
    ]),
    styles: { fontSize: 8, cellPadding: 5 },
    headStyles: { fillColor: INK_RGB, textColor: CREAM_RGB },
  });

  // Page 3: Urgent Inventory & Reordering
  doc.addPage();
  drawPdfHeader(
    doc,
    'MEGASTORE INVENTORY ALERTS & PURCHASE ORDERS (PAGE 3/3)',
    `${mallLabel} · Priority SKUs & Recent Orders`
  );
  autoTable(doc, {
    startY: 70,
    head: [['SKU', 'Product', 'Store', 'Stock', 'Min Buffer', 'Status', 'Unit Price']],
    body: products.slice(0, 25).map((p) => [
      displayText(p.sku),
      displayText(p.name),
      displayText(p.tenant),
      p.stock !== null && p.stock !== undefined ? String(p.stock) : '-',
      p.minBuffer !== null && p.minBuffer !== undefined ? String(p.minBuffer) : '-',
      p.computedStatus?.label || '-',
      formatNullableCurrency(p.price, currency),
    ]),
    styles: { fontSize: 8, cellPadding: 5 },
    headStyles: { fillColor: INK_RGB, textColor: CREAM_RGB },
  });

  doc.save(fullName);
  recordExportEvent({
    fileName: fullName,
    datasetLabel: `Full Executive Report (${mallLabel})`,
    moduleKey: 'full_report',
    format: 'PDF',
    recordCount: products.length + purchaseOrders.length + salesRows.length + tenants.length + staff.length,
  });
  return fullName;
}
