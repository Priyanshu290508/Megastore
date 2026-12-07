/**
 * MEGASTORE — Data Export Center View (/export)
 * Bulk Full Report (PDF) & Export Everything (Excel), 5 dataset cards with live counts
 * & last export times, date-range + summary totals controls, and DataTable Export History.
 */

import { MallState, findMallOption, updateState } from '../core/state.js';
import { can } from '../core/permissions.js';
import {
  displayText,
  escapeHTML,
  formatChangePercent,
  formatConsistentDate,
  formatNullableCurrency,
  formatNullableNumber,
  parseNullableNumber,
} from '../utils/formatters.js';
import { ToastProvider } from '../utils/toast.js';
import { withButtonFeedback } from '../utils/buttonFeedback.js';
import {
  clearExportHistory,
  exportFullReportToPDF,
  exportToCSV,
  exportToExcel,
  exportToPDF,
  getExportHistory,
  getLastExportTimes,
} from '../utils/exportData.js';
import { renderButton } from '../components/button.js';
import { createDataTable } from '../components/dataTable.js';
import { fetchMallBootstrap, fetchSalesAnalytics } from '../services/api.js';

let historyTable = null;
let rangeMode = '30d';
let customStart = '';
let customEnd = '';
let cachedSalesRows = [];

function getMallDisplayLabel() {
  if (!MallState.selectedMall) return 'No Mall Assigned';
  return findMallOption(MallState.selectedMall).label;
}

function formatExportTimestamp(isoStr) {
  if (!isoStr) return 'Never';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return 'Never';
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return `${formatConsistentDate(isoStr)}, ${hh}:${mm}`;
}

function getDateWindowBounds() {
  if (rangeMode === 'custom' && customStart && customEnd) {
    return { startDate: customStart, endDate: customEnd, label: `${customStart} to ${customEnd}` };
  }
  const end = new Date();
  const start = new Date();
  if (rangeMode === 'today') {
    const iso = end.toISOString().slice(0, 10);
    return { startDate: iso, endDate: iso, label: 'Today' };
  }
  const days = rangeMode === '7d' ? 7 : 30;
  start.setDate(end.getDate() - (days - 1));
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
    label: rangeMode === '7d' ? 'Last 7 Days' : 'Last 30 Days',
  };
}

function getDatasetConfigs() {
  const { startDate, endDate, label } = getDateWindowBounds();
  const poFiltered = (MallState.purchaseOrders || []).filter((po) => {
    if (!po.createdDate) return true;
    return po.createdDate >= startDate && po.createdDate <= endDate;
  });
  const poRows = poFiltered.length ? poFiltered : (MallState.purchaseOrders || []);
  const products = MallState.products || [];
  const tenants = MallState.tenants || [];
  const staff = MallState.staff || [];
  const salesRows = cachedSalesRows;

  return {
    inventory: {
      moduleKey: 'inventory',
      moduleTitle: 'Inventory Catalog',
      sheetName: 'Inventory',
      filename: 'megastore-inventory',
      description: 'Multi-batch SKUs, stock quantities, safety buffers, expiry dates, and unit pricing.',
      scopeLabel: getMallDisplayLabel(),
      data: products,
      columns: [
        { key: 'name', label: 'Product' },
        { key: 'sku', label: 'SKU' },
        { key: 'batch', label: 'Batch' },
        { key: 'tenant', label: 'Tenant Store' },
        { key: 'category', label: 'Category' },
        { key: 'stock', label: 'Stock Qty', excelType: 'number', format: (v) => formatNullableNumber(v) },
        { key: 'minBuffer', label: 'Min Buffer', excelType: 'number', format: (v) => formatNullableNumber(v) },
        { key: 'price', label: 'Unit Price', excelType: 'number', format: (v) => formatNullableCurrency(v, MallState.currency) },
        { key: 'computedStatus', label: 'Status', format: (v) => v?.label || '-' },
      ],
      summaryRow: null,
    },
    reorder: {
      moduleKey: 'reorder',
      moduleTitle: 'Purchase Orders',
      sheetName: 'Purchase Orders',
      filename: 'megastore-reordering',
      description: 'Vendor POs, replenishment reasons, fulfillment stages, and SLA delivery dates.',
      scopeLabel: label,
      data: poRows,
      columns: [
        { key: 'poNumber', label: 'PO Number' },
        { key: 'supplier', label: 'Vendor' },
        { key: 'items', label: 'Item' },
        { key: 'reason', label: 'Auto-Reorder Reason' },
        { key: 'tenant', label: 'Target Store' },
        { key: 'value', label: 'Total Value', excelType: 'number', format: (v) => formatNullableCurrency(v, MallState.currency) },
        { key: 'status', label: 'Status' },
        { key: 'createdDate', label: 'Created Date', format: (v) => formatConsistentDate(v) },
      ],
      summaryRow: {
        poNumber: 'TOTALS',
        supplier: `${poRows.length} Orders`,
        value: formatNullableCurrency(
          poRows.reduce((s, r) => s + (parseNullableNumber(r.value) || 0), 0),
          MallState.currency,
          { allowZero: true }
        ),
      },
    },
    sales: {
      moduleKey: 'sales',
      moduleTitle: 'Sales Analytics',
      sheetName: 'Sales Analytics',
      filename: 'megastore-sales',
      description: 'Store revenue leaderboard, units sold, 7-day WoW deltas, turnover rate, and POS sync.',
      scopeLabel: label,
      data: salesRows,
      columns: [
        { key: 'rank', label: 'Rank', format: (v) => `#${String(v).padStart(2, '0')}` },
        { key: 'name', label: 'Store' },
        { key: 'floor', label: 'Floor' },
        { key: 'category', label: 'Category' },
        { key: 'unitsSold', label: 'Units Sold', excelType: 'number', format: (v) => formatNullableNumber(v) },
        { key: 'grossSales', label: 'Gross Sales', excelType: 'number', format: (v) => formatNullableCurrency(v, MallState.currency) },
        { key: 'wowPct', label: 'WoW %', format: (_, row) => formatChangePercent(row.last7Sum, row.prev7Sum) },
        { key: 'turnoverRate', label: 'Turnover %', excelType: 'number', format: (v) => (v !== null && v !== undefined ? `${v}%` : '-') },
        { key: 'posHealth', label: 'POS Status', format: (v) => v?.label || '-' },
      ],
      summaryRow: {
        rank: 'TOTAL',
        name: `${salesRows.length} Stores`,
        unitsSold: formatNullableNumber(salesRows.reduce((s, r) => s + (parseNullableNumber(r.unitsSold) || 0), 0)),
        grossSales: formatNullableCurrency(
          salesRows.reduce((s, r) => s + (parseNullableNumber(r.grossSales) || 0), 0),
          MallState.currency,
          { allowZero: true }
        ),
      },
    },
    staff: {
      moduleKey: 'staff',
      moduleTitle: 'Staff Directory',
      sheetName: 'Staff Directory',
      filename: 'megastore-staff',
      description: 'Duty roster, operational roles, assigned mall zones, shift timings, and contact directory.',
      scopeLabel: getMallDisplayLabel(),
      data: staff,
      columns: [
        { key: 'name', label: 'Staff Name' },
        { key: 'staffCode', label: 'Staff ID' },
        { key: 'role', label: 'Role' },
        { key: 'zone', label: 'Zone' },
        { key: 'status', label: 'Shift Status' },
        { key: 'shiftTiming', label: 'Shift Timing' },
        { key: 'audits', label: 'Active Audits' },
        { key: 'contact', label: 'Contact' },
      ],
      summaryRow: null,
    },
    tenants: {
      moduleKey: 'tenants',
      moduleTitle: 'Tenant Stores Directory',
      sheetName: 'Tenant Stores',
      filename: 'megastore-tenants',
      description: 'Deduplicated store units, lease expirations, rent payment status, and POS heartbeat health.',
      scopeLabel: getMallDisplayLabel(),
      data: tenants,
      columns: [
        { key: 'name', label: 'Store' },
        { key: 'floor', label: 'Floor' },
        { key: 'category', label: 'Category' },
        { key: 'manager', label: 'Manager' },
        { key: 'leaseEnd', label: 'Lease End', format: (v) => formatConsistentDate(v) },
        { key: 'rentStatus', label: 'Rent Status' },
        { key: 'posHealth', label: 'POS Status', format: (v) => v?.label || '-' },
        { key: 'monthlyRent', label: 'Monthly Rent', excelType: 'number', format: (v) => formatNullableCurrency(v, MallState.currency) },
      ],
      summaryRow: {
        name: 'TOTALS',
        floor: `${tenants.length} Stores`,
        monthlyRent: formatNullableCurrency(
          tenants.reduce((s, t) => s + (parseNullableNumber(t.monthlyRent) || 0), 0),
          MallState.currency,
          { allowZero: true }
        ),
      },
    },
  };
}

function renderDatasetCards(cardsEl) {
  if (!cardsEl) return;
  const configs = getDatasetConfigs();
  const lastTimes = getLastExportTimes();
  const canExport = can(MallState.role, 'reports.export');
  const keys = ['inventory', 'reorder', 'sales', 'staff', 'tenants'];

  cardsEl.innerHTML = keys.map((key) => {
    const cfg = configs[key];
    const lastStr = formatExportTimestamp(lastTimes[cfg.moduleKey]);
    return `
      <article class="ms-export-card">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
            <span class="type-kicker">${escapeHTML(cfg.sheetName)}</span>
            <span class="ms-status ms-status--neutral">${cfg.data.length} Records</span>
          </div>
          <h3 style="font-size:1.05rem;text-transform:uppercase;margin-top:8px;">${escapeHTML(cfg.moduleTitle)}</h3>
          <p style="font-size:0.82rem;color:var(--muted);margin-top:6px;">${escapeHTML(cfg.description)}</p>
        </div>

        <div style="border-top:1px solid var(--border);padding-top:10px;display:flex;flex-direction:column;gap:10px;">
          <div class="ms-dt__subline">Last exported: <strong>${escapeHTML(lastStr)}</strong></div>
          <div class="ms-dt__btn-row" style="justify-content:flex-start;">
            ${['csv', 'xlsx', 'pdf'].map((fmt) => `
              <button
                type="button"
                class="ms-dt__action-btn ${fmt === 'pdf' ? 'ms-dt__action-btn--accent' : ''}"
                data-export-card="${escapeHTML(key)}"
                data-export-format="${fmt}"
                ${!canExport ? 'disabled' : ''}
              >${fmt === 'xlsx' ? 'Excel' : fmt.toUpperCase()}</button>
            `).join('')}
          </div>
        </div>
      </article>
    `;
  }).join('');

  cardsEl.querySelectorAll('[data-export-card]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dsKey = btn.getAttribute('data-export-card');
      const fmt = btn.getAttribute('data-export-format');
      const cfg = getDatasetConfigs()[dsKey];
      if (!cfg) return;
      if (!cfg.data.length) {
        ToastProvider.warning(`No ${cfg.moduleTitle} rows available to export yet.`);
        return;
      }

      const payload = {
        ...cfg,
        mallLabel: getMallDisplayLabel(),
        includeTotals: MallState.exportIncludeTotals,
      };
      if (fmt === 'xlsx') exportToExcel(payload);
      else if (fmt === 'pdf') exportToPDF(payload);
      else exportToCSV(payload);

      ToastProvider.success(`Exported ${cfg.moduleTitle} (${fmt.toUpperCase()})`);
      renderDatasetCards(cardsEl);
      refreshHistoryTable();
    });
  });
}

function getFormatPill(fmt) {
  const f = String(fmt || 'CSV').toUpperCase();
  if (f === 'PDF') return `<span class="ms-status ms-status--critical">PDF</span>`;
  if (f === 'EXCEL') return `<span class="ms-status ms-status--healthy">EXCEL</span>`;
  return `<span class="ms-status ms-status--info">CSV</span>`;
}

function refreshHistoryTable(queryStateOverride = null) {
  if (!historyTable) return;
  const qState = queryStateOverride || historyTable.getState();
  const q = String(qState.search || '').trim().toLowerCase();
  const fmtFilter = qState.filters?.format || 'all';
  const sortKey = qState.sortKey || 'generatedAt';
  const mult = qState.sortDir === 'asc' ? 1 : -1;

  let list = getExportHistory();
  if (q) {
    list = list.filter((h) =>
      String(h.fileName || '').toLowerCase().includes(q)
      || String(h.datasetLabel || '').toLowerCase().includes(q)
    );
  }
  if (fmtFilter !== 'all') {
    list = list.filter((h) => String(h.format || '').toUpperCase() === fmtFilter);
  }

  list.sort((a, b) => {
    if (sortKey === 'fileName') return mult * String(a.fileName || '').localeCompare(String(b.fileName || ''));
    if (sortKey === 'datasetLabel') return mult * String(a.datasetLabel || '').localeCompare(String(b.datasetLabel || ''));
    if (sortKey === 'format') return mult * String(a.format || '').localeCompare(String(b.format || ''));
    if (sortKey === 'recordCount') return mult * ((a.recordCount || 0) - (b.recordCount || 0));
    return mult * String(a.generatedAt || '').localeCompare(String(b.generatedAt || ''));
  });

  const pageSize = Math.max(1, Number(qState.pageSize) || 10);
  const totalCount = list.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.min(Math.max(1, Number(qState.page) || 1), totalPages);
  const start = (safePage - 1) * pageSize;

  historyTable.setData({
    rows: list.slice(start, start + pageSize),
    totalCount,
    page: safePage,
    loading: false,
    error: null,
  });
}

export async function runExportAction(kind = 'full-pdf', triggerBtn = null) {
  const configs = getDatasetConfigs();
  const act = async () => {
    if (kind === 'excel-all') {
      exportToExcel({
        filename: 'megastore-complete-workbook',
        moduleKey: 'excel_all',
        moduleTitle: 'All Operations Workbook',
        scopeLabel: getMallDisplayLabel(),
        includeTotals: MallState.exportIncludeTotals,
        sheets: Object.values(configs).map((c) => ({
          sheetName: c.sheetName,
          columns: c.columns,
          data: c.data,
          summaryRow: c.summaryRow,
        })),
      });
      ToastProvider.success('Exported 5-sheet Megastore Excel workbook');
    } else {
      exportFullReportToPDF({
        mallLabel: getMallDisplayLabel(),
        currency: MallState.currency,
        products: MallState.products || [],
        purchaseOrders: MallState.purchaseOrders || [],
        salesRows: cachedSalesRows,
        tenants: MallState.tenants || [],
        staff: MallState.staff || [],
      });
      ToastProvider.success('Generated 3-page Megastore Executive PDF');
    }
    const cardsEl = document.getElementById('exportDatasetCardsGrid');
    if (cardsEl) renderDatasetCards(cardsEl);
    refreshHistoryTable();
  };

  if (triggerBtn) {
    await withButtonFeedback(triggerBtn, act, { loadingText: 'Generating...', successText: 'Exported' });
  } else {
    await act();
  }
}

export async function renderExportView(workspaceEl) {
  if (!workspaceEl) return;

  workspaceEl.innerHTML = `
    <div class="ms-view-enter">
      <div class="ms-card" style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:16px;background:var(--ink);color:var(--cream);border-color:var(--ink);">
        <div>
          <span class="type-kicker" style="color:var(--orange-bright);">Executive Snapshots</span>
          <h2 style="font-size:1.35rem;text-transform:uppercase;margin-top:4px;color:var(--cream);">Multi-Format Data Export Center</h2>
          <p style="font-size:0.85rem;color:#DCD4C6;margin-top:4px;">
            Generate live CSV, multi-sheet Excel, or executive PDF reports scoped to <strong>${escapeHTML(getMallDisplayLabel())}</strong>.
          </p>
        </div>
        <div class="p1-row">
          ${renderButton({ id: 'expHeroAllExcelBtn', label: 'Export Everything (Excel)', variant: 'outline', size: 'sm', extraClass: 'ms-btn-on-dark', arrow: false })}
          ${renderButton({ id: 'expHeroFullPdfBtn', label: 'Full Report (PDF)', variant: 'orange', size: 'sm' })}
        </div>
      </div>

      <div class="ms-period-bar">
        <div class="ms-dt__toolbar-left" style="flex:0 1 auto;">
          <span class="type-kicker">Export Date Range</span>
          <div class="ms-dt__seg" role="group" aria-label="Export date range">
            ${['today', '7d', '30d', 'custom'].map((m) => `
              <button type="button" class="ms-dt__seg-btn ${rangeMode === m ? 'is-active' : ''}" data-exp-range="${m}">
                ${m === 'today' ? 'Today' : m === '7d' ? '7 Days' : m === '30d' ? '30 Days' : 'Custom'}
              </button>
            `).join('')}
          </div>
          <div id="expCustomDates" class="p1-row" style="display:${rangeMode === 'custom' ? 'flex' : 'none'};">
            <input type="date" id="expStartDate" class="ms-dt__select" value="${escapeHTML(customStart)}" aria-label="Export start date">
            <input type="date" id="expEndDate" class="ms-dt__select" value="${escapeHTML(customEnd)}" aria-label="Export end date">
            <button type="button" id="expApplyCustomBtn" class="ms-dt__action-btn ms-dt__action-btn--accent">Apply</button>
          </div>
        </div>

        <label class="ms-dt__toggle" for="expIncludeTotalsSwitch">
          <input type="checkbox" id="expIncludeTotalsSwitch" ${MallState.exportIncludeTotals ? 'checked' : ''}>
          <span class="ms-dt__toggle-track" aria-hidden="true"><span class="ms-dt__toggle-thumb"></span></span>
          <span>Include summary row (totals)</span>
        </label>
      </div>

      <div class="ms-export-grid" id="exportDatasetCardsGrid"></div>

      <div style="margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;">
        <span class="type-kicker">Export History (Last 10 Downloads)</span>
      </div>
      <div id="exportHistoryTableMount"></div>
    </div>
  `;

  const cardsEl = workspaceEl.querySelector('#exportDatasetCardsGrid');
  const historyMountEl = workspaceEl.querySelector('#exportHistoryTableMount');

  const syncAllDatasets = async () => {
    try {
      const { startDate, endDate } = getDateWindowBounds();
      const [bootRes, salesRes] = await Promise.all([
        fetchMallBootstrap(MallState.selectedMall),
        fetchSalesAnalytics({ mallId: MallState.selectedMall, rangeMode, startDate, endDate }),
      ]);
      if (!workspaceEl.isConnected) return;
      cachedSalesRows = salesRes?.rows || [];
      if (bootRes?.errors?.length) {
        ToastProvider.error(bootRes.errors[0]);
      }
    } catch (err) {
      if (!workspaceEl.isConnected) return;
      ToastProvider.error(err?.message || 'Unable to sync Export Center datasets.');
    }
    if (cardsEl?.isConnected) renderDatasetCards(cardsEl);
  };

  workspaceEl.querySelector('#expHeroFullPdfBtn')?.addEventListener('click', (e) => runExportAction('full-pdf', e.currentTarget));
  workspaceEl.querySelector('#expHeroAllExcelBtn')?.addEventListener('click', (e) => runExportAction('excel-all', e.currentTarget));

  workspaceEl.querySelector('#expIncludeTotalsSwitch')?.addEventListener('change', (e) => {
    updateState({ exportIncludeTotals: Boolean(e.target.checked) }, false);
    ToastProvider.info(`Summary totals in exports: ${e.target.checked ? 'On' : 'Off'}`);
  });

  workspaceEl.querySelectorAll('[data-exp-range]').forEach((btn) => {
    btn.addEventListener('click', () => {
      rangeMode = btn.getAttribute('data-exp-range') || '30d';
      workspaceEl.querySelectorAll('[data-exp-range]').forEach((b) => {
        b.classList.toggle('is-active', b.getAttribute('data-exp-range') === rangeMode);
      });
      const customWrap = workspaceEl.querySelector('#expCustomDates');
      if (customWrap) customWrap.style.display = rangeMode === 'custom' ? 'flex' : 'none';
      if (rangeMode !== 'custom') syncAllDatasets();
    });
  });

  workspaceEl.querySelector('#expApplyCustomBtn')?.addEventListener('click', () => {
    customStart = workspaceEl.querySelector('#expStartDate')?.value || '';
    customEnd = workspaceEl.querySelector('#expEndDate')?.value || '';
    if (!customStart || !customEnd || customEnd < customStart) {
      ToastProvider.warning('Select a valid start and end date.');
      return;
    }
    syncAllDatasets();
  });

  historyTable = createDataTable(historyMountEl, {
    id: 'exportHistoryTable',
    caption: 'Recent client-side export history',
    unitLabel: 'exports',
    rowKey: (row) => row.id,
    stickyFirstCol: true,
    pageSizeOptions: [10, 25, 50],
    initialState: { page: 1, pageSize: 10, sortKey: 'generatedAt', sortDir: 'desc' },
    toolbar: {
      search: { placeholder: 'Search exported file name or dataset...', label: 'Search export history' },
      selects: [
        {
          id: 'format',
          label: 'Filter by file format',
          value: 'all',
          options: [
            { value: 'all', label: 'All Formats' },
            { value: 'CSV', label: 'CSV' },
            { value: 'EXCEL', label: 'Excel (.xlsx)' },
            { value: 'PDF', label: 'PDF' },
          ],
        },
      ],
      actions: [
        {
          id: 'clear-history',
          label: 'Clear History',
          onClick: () => {
            clearExportHistory();
            refreshHistoryTable();
            ToastProvider.info('Export history cleared');
          },
        },
      ],
    },
    emptyState: {
      title: 'No Exports Generated Yet',
      message: 'Click CSV, Excel, or PDF on any dataset card above to generate your first downloadable file.',
    },
    columns: [
      {
        key: 'fileName',
        label: 'File Name',
        sortable: true,
        minWidth: '220px',
        render: (row) => `<span class="ms-dt__sku">${escapeHTML(displayText(row.fileName))}</span>`,
      },
      {
        key: 'datasetLabel',
        label: 'Dataset / Scope',
        sortable: true,
        minWidth: '200px',
        render: (row) => `<strong>${escapeHTML(displayText(row.datasetLabel))}</strong>`,
      },
      {
        key: 'format',
        label: 'Format',
        sortable: true,
        minWidth: '100px',
        render: (row) => getFormatPill(row.format),
      },
      {
        key: 'recordCount',
        label: 'Record Count',
        sortable: true,
        align: 'right',
        minWidth: '115px',
        render: (row) => `<span>${escapeHTML(formatNullableNumber(row.recordCount))}</span>`,
      },
      {
        key: 'generatedAt',
        label: 'Generated Timestamp',
        sortable: true,
        minWidth: '170px',
        render: (row) => `<span>${escapeHTML(formatExportTimestamp(row.generatedAt))}</span>`,
      },
    ],
    onQueryChange: refreshHistoryTable,
  });

  renderDatasetCards(cardsEl);
  refreshHistoryTable();
  await syncAllDatasets();
}

export function refreshExportView() {
  renderExportView(document.getElementById('viewWorkspace'));
}
