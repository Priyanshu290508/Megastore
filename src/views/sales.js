/**
 * MEGASTORE — Sales Leaderboard View (/sales)
 * Period filter (Today, 7 Days, 30 Days, Custom), Top-6 Revenue SVG bar chart,
 * and store-deduplicated DataTable with 7-day sparklines, WoW %, turnover bars & real POS heartbeat.
 */

import { MALL_OPTIONS, MallState, clearModuleStale } from '../core/state.js';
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
import { renderButton } from '../components/button.js';
import { closeModal, openModal } from '../components/modal.js';
import { exportToCSV, exportToExcel, exportToPDF } from '../utils/exportData.js';
import { openCsvImporterModal } from '../components/importerModal.js';
import { createDataTable } from '../components/dataTable.js';
import {
  fetchDashboardLiveKpis,
  fetchInventoryPage,
  fetchRecentSalesItems,
  fetchSalesAnalytics,
  fetchTenantsPage,
  recordReturn,
  recordSale,
} from '../services/api.js';

let activeTable = null;
let allStoreRows = [];
let currentFilteredRows = [];
let rangeMode = '30d';
let customStart = '';
let customEnd = '';

const POS_FILTER_OPTIONS = [
  { value: 'all', label: 'All POS States' },
  { value: 'online', label: 'Online' },
  { value: 'delayed', label: 'Delayed' },
  { value: 'offline', label: 'Offline' },
];

function renderSparklineSvg(points = [], isPositive = true) {
  if (!Array.isArray(points) || points.length < 2) {
    return '<span style="color:var(--muted);font-size:0.75rem;">-</span>';
  }
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min || 1;
  const w = 68;
  const h = 22;
  const step = w / (points.length - 1);
  const coords = points
    .map((v, i) => {
      const x = (i * step).toFixed(1);
      const y = (h - 3 - ((v - min) / range) * (h - 6)).toFixed(1);
      return `${x},${y}`;
    })
    .join(' ');
  const stroke = isPositive ? 'var(--status-healthy)' : 'var(--status-critical)';
  return `
    <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true" style="display:block;flex-shrink:0;">
      <polyline fill="none" stroke="${stroke}" stroke-width="2" points="${coords}" />
    </svg>
  `;
}

function getPosPillTone(code) {
  if (code === 'online') return 'ms-status--healthy';
  if (code === 'delayed') return 'ms-status--low';
  if (code === 'offline') return 'ms-status--critical';
  return 'ms-status--neutral';
}

function renderTop6Chart(chartCardEl, rows = [], meta = {}) {
  if (!chartCardEl) return;

  const top6 = [...rows]
    .filter((r) => parseNullableNumber(r.grossSales) !== null && Number(r.grossSales) > 0)
    .sort((a, b) => (b.grossSales || 0) - (a.grossSales || 0))
    .slice(0, 6);

  const periodTotal = rows.reduce((s, r) => s + (parseNullableNumber(r.grossSales) || 0), 0);
  const hasAnySales = rows.some((r) => parseNullableNumber(r.grossSales) !== null);
  const dateLabel = meta.startDate && meta.endDate
    ? `${formatConsistentDate(meta.startDate)} – ${formatConsistentDate(meta.endDate)}`
    : 'Selected Period';

  chartCardEl.innerHTML = `
    <div class="ms-chart-card__head">
      <div>
        <span class="type-kicker">${escapeHTML(dateLabel)}</span>
        <h2 style="font-size:1.15rem;text-transform:uppercase;margin-top:4px;">Revenue by Store (Top 6 Stores)</h2>
      </div>
      <div style="text-align:right;">
        <span class="ms-dt__subline" style="display:block;">Period Gross Revenue</span>
        <strong style="font-size:1.25rem;color:var(--brand-accent-text);font-variant-numeric:tabular-nums;">
          ${escapeHTML(hasAnySales ? formatNullableCurrency(periodTotal, MallState.currency, { allowZero: true }) : '-')}
        </strong>
      </div>
    </div>
    ${top6.length === 0
      ? `<div class="ms-state-box" style="padding:24px;">
          <p style="font-size:0.875rem;color:var(--muted);">No sales records found for this date window.</p>
        </div>`
      : `
        <div id="salesTop6SvgWrap" style="width:100%;overflow-x:auto;">
          <svg id="salesTop6Svg" viewBox="0 0 760 220" style="width:100%;min-width:460px;height:220px;display:block;" role="img" aria-label="Top 6 stores gross revenue bar chart">
            ${(() => {
              const maxVal = Math.max(...top6.map((t) => t.grossSales || 0), 1);
              const chartTop = 18;
              const chartBottom = 176;
              const chartHeight = chartBottom - chartTop;
              const barSlot = 720 / 6;
              return top6.map((store, idx) => {
                const ratio = (store.grossSales || 0) / maxVal;
                const barH = Math.max(4, Math.round(ratio * chartHeight));
                const x = 32 + idx * barSlot;
                const barW = Math.min(72, barSlot - 28);
                const y = chartBottom - barH;
                const label = store.name.length > 14 ? store.name.slice(0, 13) + '…' : store.name;
                return `
                  <g class="ms-bar-group" data-bar-idx="${idx}" tabindex="0" style="cursor:pointer;">
                    <rect
                      x="${x}"
                      y="${y}"
                      width="${barW}"
                      height="${barH}"
                      fill="${idx === 0 ? 'var(--orange)' : 'var(--ink)'}"
                    ></rect>
                    <text x="${x + barW / 2}" y="${y - 6}" text-anchor="middle" fill="var(--text)" font-size="10" font-weight="700">
                      ${escapeHTML(formatNullableCurrency(store.grossSales, MallState.currency))}
                    </text>
                    <text x="${x + barW / 2}" y="198" text-anchor="middle" fill="var(--muted-strong)" font-size="11" font-weight="700">
                      ${escapeHTML(label)}
                    </text>
                  </g>
                `;
              }).join('');
            })()}
          </svg>
        </div>
        <div id="salesChartTooltip" class="ms-chart-tooltip"></div>
      `}
  `;

  const tooltip = chartCardEl.querySelector('#salesChartTooltip');
  chartCardEl.querySelectorAll('.ms-bar-group').forEach((grp) => {
    const idx = Number(grp.getAttribute('data-bar-idx'));
    const store = top6[idx];
    if (!store || !tooltip) return;

    const showTip = (e) => {
      tooltip.style.display = 'block';
      tooltip.textContent = `${store.name} (${store.floor}): ${formatNullableCurrency(store.grossSales, MallState.currency)}`;
      const clientX = e.clientX || (grp.getBoundingClientRect().left + 20);
      const clientY = e.clientY || (grp.getBoundingClientRect().top);
      tooltip.style.left = `${Math.min(window.innerWidth - 220, clientX + 12)}px`;
      tooltip.style.top = `${Math.max(12, clientY - 36)}px`;
    };
    const hideTip = () => { tooltip.style.display = 'none'; };

    grp.addEventListener('mouseenter', showTip);
    grp.addEventListener('mousemove', showTip);
    grp.addEventListener('mouseleave', hideTip);
    grp.addEventListener('focus', showTip);
    grp.addEventListener('blur', hideTip);
  });
}

function applyClientFilterSortPaginate(queryState) {
  const q = String(queryState.search || '').trim().toLowerCase();
  const posFilter = queryState.filters?.posStatus || 'all';
  const sortKey = queryState.sortKey || 'rank';
  const mult = queryState.sortDir === 'desc' ? -1 : 1;

  let list = [...allStoreRows];
  if (q) {
    list = list.filter((r) =>
      r.name.toLowerCase().includes(q)
      || r.floor.toLowerCase().includes(q)
      || r.category.toLowerCase().includes(q)
      || r.storeId.toLowerCase().includes(q)
    );
  }
  if (posFilter !== 'all') {
    list = list.filter((r) => r.posStatus === posFilter);
  }

  list.sort((a, b) => {
    if (sortKey === 'rank') return mult * ((a.rank || 0) - (b.rank || 0));
    if (sortKey === 'store') return mult * a.name.localeCompare(b.name);
    if (sortKey === 'unitsSold') return mult * ((a.unitsSold ?? -1) - (b.unitsSold ?? -1));
    if (sortKey === 'grossSales') return mult * ((a.grossSales ?? -1) - (b.grossSales ?? -1));
    if (sortKey === 'trend') return mult * ((a.wowPct ?? -999999) - (b.wowPct ?? -999999));
    if (sortKey === 'turnoverRate') return mult * ((a.turnoverRate ?? -1) - (b.turnoverRate ?? -1));
    if (sortKey === 'posStatus') return mult * (a.posHealth?.label || '').localeCompare(b.posHealth?.label || '');
    return 0;
  });

  currentFilteredRows = list;

  const pageSize = Math.max(1, Number(queryState.pageSize) || 10);
  const totalCount = list.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.min(Math.max(1, Number(queryState.page) || 1), totalPages);
  const start = (safePage - 1) * pageSize;

  activeTable?.setData({
    rows: list.slice(start, start + pageSize),
    totalCount,
    page: safePage,
    loading: false,
    error: null,
  });
}

export function exportSalesSnapshot(format = 'csv') {
  if (!currentFilteredRows.length) {
    ToastProvider.warning('No sales records loaded to export.');
    return;
  }
  const cfg = {
    filename: 'megastore-sales-leaderboard',
    moduleKey: 'sales',
    moduleTitle: 'Sales Analytics',
    scopeLabel: rangeMode.toUpperCase(),
    mallLabel: MallState.selectedMall,
    includeTotals: MallState.exportIncludeTotals,
    data: currentFilteredRows,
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
  };

  if (format === 'xlsx') exportToExcel(cfg);
  else if (format === 'pdf') exportToPDF(cfg);
  else exportToCSV(cfg);
  ToastProvider.success(`Sales ${format.toUpperCase()} exported`);
}

export async function openPosSaleModal(onDone = null) {
  if (!can(MallState.role, 'sales.record')) {
    ToastProvider.warning(`Permission denied: role "${MallState.role}" cannot record sales.`);
    return;
  }

  let stores = [];
  let storeInventory = [];
  let txMode = 'sale';

  try {
    const tRes = await fetchTenantsPage({ mallId: MallState.selectedMall, page: 1, pageSize: 200 });
    stores = (tRes?.rows || []).filter((t) => t.isActive !== false);
  } catch (err) {
    ToastProvider.error(err?.message || 'Unable to load tenant stores.');
    return;
  }

  if (!stores.length) {
    ToastProvider.warning('Onboard or activate a tenant store before recording POS sales.');
    return;
  }

  const lineItems = [{ sku_id: '', inventory_id: '', qty: 1, unit_price: 0 }];

  openModal({
    title: 'Record Multi-Item POS Sale / Return',
    width: '720px',
    bodyHtml: `
      <form id="posMultiSaleForm" class="p1-stack" novalidate>
        <div class="ms-dt__seg" role="group" aria-label="POS Transaction Mode">
          <button type="button" class="ms-dt__seg-btn is-active" data-pos-mode="sale">Record Sale (-Stock)</button>
          <button type="button" class="ms-dt__seg-btn" data-pos-mode="return">Process Return (+Stock)</button>
        </div>

        <div class="ms-form-grid">
          <div>
            <label for="posStoreSelect" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Store *</label>
            <select id="posStoreSelect" class="ms-select">
              ${stores.map((s) => `
                <option value="${escapeHTML(s.storeId)}" data-mall-id="${escapeHTML(s.mallId || 'MALL-001')}">
                  ${escapeHTML(s.name)} (${escapeHTML(s.storeId)})
                </option>
              `).join('')}
            </select>
          </div>
          <div id="posPayWrap">
            <label for="posPaymentSelect" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Payment Method</label>
            <select id="posPaymentSelect" class="ms-select">
              <option value="Card">Card / POS Terminal</option>
              <option value="UPI">UPI / Instant</option>
              <option value="Cash">Cash</option>
            </select>
          </div>
        </div>

        <div id="posLinesWrap" class="p1-stack" style="gap:10px;">
          <span class="ms-dt__subline">Loading store SKUs...</span>
        </div>

        <div>
          <button type="button" id="posAddLineBtn" class="ms-dt__action-btn">+ Add Another Item</button>
        </div>

        <div class="ms-form-grid" id="posTotalsBar">
          <div>
            <label id="posDiscOrReasonLabel" for="posOrderDiscount" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Order Discount (${escapeHTML(MallState.currency)})</label>
            <input id="posOrderDiscount" type="number" min="0" step="0.01" class="ms-input" value="0">
            <input id="posReturnReason" type="text" class="ms-input" placeholder="e.g. Size exchange or defective unit" style="display:none;">
          </div>
          <div class="ms-card" style="padding:12px;display:flex;justify-content:space-between;align-items:center;">
            <span class="ms-dt__subline">Net Total</span>
            <strong id="posNetPreview" style="font-size:1.15rem;color:var(--brand-accent-text);">-</strong>
          </div>
        </div>

        <div id="posSaleErrBox" class="ms-error-banner" role="alert" style="display:none;margin:0;">
          <span id="posSaleErrText" style="font-size:0.84rem;font-weight:600;"></span>
        </div>
      </form>
    `,
    footerHtml: `
      ${renderButton({ id: 'posCancelBtn', label: 'Cancel', variant: 'outline', size: 'sm', arrow: false })}
      ${renderButton({ id: 'posConfirmBtn', label: 'Complete Sale', variant: 'orange', size: 'sm' })}
    `,
    onMount: async (root) => {
      const storeSel = root.querySelector('#posStoreSelect');
      const linesWrap = root.querySelector('#posLinesWrap');
      const discEl = root.querySelector('#posOrderDiscount');
      const reasonEl = root.querySelector('#posReturnReason');
      const netPreview = root.querySelector('#posNetPreview');
      const confirmBtn = root.querySelector('#posConfirmBtn');
      const errBox = root.querySelector('#posSaleErrBox');
      const errTxt = root.querySelector('#posSaleErrText');

      const updateTotalPreview = () => {
        const gross = lineItems.reduce((sum, li) => sum + ((Number(li.qty) || 0) * (Number(li.unit_price) || 0)), 0);
        const disc = txMode === 'sale' ? Math.max(0, Number(discEl?.value || 0)) : 0;
        const net = Math.max(0, gross - disc);
        if (netPreview) {
          netPreview.textContent = `${txMode === 'return' ? '-' : ''}${formatNullableCurrency(net, MallState.currency, { allowZero: true })}`;
        }
      };

      const renderLines = () => {
        if (!linesWrap) return;
        const usableSkus = txMode === 'sale'
          ? storeInventory.filter((p) => p.computedStatus?.label !== 'Expired')
          : storeInventory;

        if (!usableSkus.length) {
          linesWrap.innerHTML = `<p class="ms-dt__subline" style="color:var(--status-critical);">No active SKUs found for this store.</p>`;
          updateTotalPreview();
          return;
        }

        linesWrap.innerHTML = lineItems.map((li, idx) => {
          const chosen = usableSkus.find((s) => s.inventory_id === li.inventory_id) || usableSkus[0];
          if (chosen && !li.inventory_id) {
            li.inventory_id = chosen.inventory_id;
            li.sku_id = chosen.sku_id;
            li.unit_price = parseNullableNumber(chosen.price) || 0;
          }
          return `
            <div style="display:grid;grid-template-columns:2fr 90px 110px auto;gap:8px;align-items:center;">
              <select class="ms-select" data-pos-sku-idx="${idx}" aria-label="Select SKU">
                ${usableSkus.map((sku) => `
                  <option value="${escapeHTML(sku.inventory_id)}" ${sku.inventory_id === li.inventory_id ? 'selected' : ''}>
                    ${escapeHTML(sku.name)} (${escapeHTML(sku.sku)}) — Avail: ${sku.stock ?? 0} @ ${formatNullableCurrency(sku.price, MallState.currency, { allowZero: true })}
                  </option>
                `).join('')}
              </select>
              <input type="number" min="1" step="1" class="ms-input" value="${li.qty}" data-pos-qty-idx="${idx}" aria-label="Quantity">
              <span class="ms-dt__num" style="font-size:0.84rem;font-weight:700;">
                ${escapeHTML(formatNullableCurrency((li.qty || 0) * (li.unit_price || 0), MallState.currency, { allowZero: true }))}
              </span>
              ${lineItems.length > 1 ? `<button type="button" class="ms-dt__action-btn" data-pos-del-idx="${idx}">Remove</button>` : '<span></span>'}
            </div>
          `;
        }).join('');

        linesWrap.querySelectorAll('[data-pos-sku-idx]').forEach((sel) => {
          sel.addEventListener('change', () => {
            const idx = Number(sel.getAttribute('data-pos-sku-idx'));
            const match = usableSkus.find((u) => u.inventory_id === sel.value);
            if (match && lineItems[idx]) {
              lineItems[idx].inventory_id = match.inventory_id;
              lineItems[idx].sku_id = match.sku_id;
              lineItems[idx].unit_price = parseNullableNumber(match.price) || 0;
              renderLines();
            }
          });
        });

        linesWrap.querySelectorAll('[data-pos-qty-idx]').forEach((inp) => {
          inp.addEventListener('input', () => {
            const idx = Number(inp.getAttribute('data-pos-qty-idx'));
            if (lineItems[idx]) lineItems[idx].qty = Math.max(1, Math.round(Number(inp.value || 1)));
            updateTotalPreview();
          });
        });

        linesWrap.querySelectorAll('[data-pos-del-idx]').forEach((btn) => {
          btn.addEventListener('click', () => {
            lineItems.splice(Number(btn.getAttribute('data-pos-del-idx')), 1);
            renderLines();
          });
        });

        updateTotalPreview();
      };

      const loadStoreSkus = async () => {
        const sid = storeSel?.value;
        const mallId = storeSel?.selectedOptions?.[0]?.getAttribute('data-mall-id') || 'MALL-001';
        if (!sid) return;
        const invRes = await fetchInventoryPage({ mallId, storeId: sid, page: 1, pageSize: 200 });
        storeInventory = invRes?.rows || [];
        lineItems.length = 1;
        lineItems[0] = { sku_id: '', inventory_id: '', qty: 1, unit_price: 0 };
        renderLines();
      };

      root.querySelectorAll('[data-pos-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          txMode = btn.getAttribute('data-pos-mode') || 'sale';
          root.querySelectorAll('[data-pos-mode]').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-pos-mode') === txMode));
          if (discEl) discEl.style.display = txMode === 'sale' ? 'block' : 'none';
          if (reasonEl) reasonEl.style.display = txMode === 'return' ? 'block' : 'none';
          const lblEl = root.querySelector('#posDiscOrReasonLabel');
          if (lblEl) lblEl.textContent = txMode === 'return' ? 'Return Reason' : `Order Discount (${MallState.currency})`;
          const payWrap = root.querySelector('#posPayWrap');
          if (payWrap) payWrap.style.display = txMode === 'sale' ? 'block' : 'none';
          const btnLbl = confirmBtn?.querySelector('.ms-btn__label');
          if (btnLbl) btnLbl.textContent = txMode === 'return' ? 'Process Return' : 'Complete Sale';
          renderLines();
        });
      });

      storeSel?.addEventListener('change', loadStoreSkus);
      discEl?.addEventListener('input', updateTotalPreview);
      root.querySelector('#posAddLineBtn')?.addEventListener('click', () => {
        lineItems.push({ sku_id: '', inventory_id: '', qty: 1, unit_price: 0 });
        renderLines();
      });
      root.querySelector('#posCancelBtn')?.addEventListener('click', closeModal);

      confirmBtn?.addEventListener('click', () => {
        const sid = storeSel?.value;
        const mallId = storeSel?.selectedOptions?.[0]?.getAttribute('data-mall-id') || 'MALL-001';
        const payment = root.querySelector('#posPaymentSelect')?.value || 'Card';
        const discount = Math.max(0, Number(discEl?.value || 0));
        const reason = reasonEl?.value.trim() || 'Customer return';

        if (errBox) errBox.style.display = 'none';
        const validItems = lineItems.filter((li) => li.inventory_id && li.sku_id && li.qty > 0);
        if (!validItems.length) {
          if (errTxt) errTxt.textContent = 'Select at least one SKU with quantity >= 1.';
          if (errBox) errBox.style.display = 'flex';
          return;
        }

        if (txMode === 'sale') {
          for (const li of validItems) {
            const sku = storeInventory.find((u) => u.inventory_id === li.inventory_id);
            if (!sku || (sku.stock ?? 0) < li.qty) {
              if (errTxt) errTxt.textContent = `Insufficient stock for ${sku?.sku || li.sku_id}: only ${sku?.stock ?? 0} available.`;
              if (errBox) errBox.style.display = 'flex';
              return;
            }
          }
        }

        withButtonFeedback(confirmBtn, async () => {
          try {
            if (txMode === 'return') {
              await recordReturn({ mallId, storeId: sid, items: validItems, reason });
              ToastProvider.success('Return recorded & stock restored');
            } else {
              const res = await recordSale({ mallId, storeId: sid, items: validItems, discount, payment });
              ToastProvider.success(`Sale ${res?.sale_id || ''} recorded (${validItems.reduce((s, x) => s + x.qty, 0)} units)`);
            }
            closeModal();
            if (typeof onDone === 'function') onDone();
          } catch (err) {
            if (errTxt) errTxt.textContent = err?.message || 'Unable to process transaction.';
            if (errBox) errBox.style.display = 'flex';
            throw err;
          }
        }, { loadingText: 'Processing...', successText: 'Done', errorText: 'Failed' });
      });

      await loadStoreSkus();
    },
  });
}

export async function renderSalesView(workspaceEl) {
  if (!workspaceEl) return;

  const canUpload = can(MallState.role, 'dataset.upload');
  const canRecordSale = can(MallState.role, 'sales.record');

  workspaceEl.innerHTML = `
    <div class="ms-view-enter">
      <div class="ms-period-bar" id="salesPeriodBar">
        <div class="ms-dt__toolbar-left" style="flex:0 1 auto;">
          <span class="type-kicker">Sales Period</span>
          <div class="ms-dt__seg" role="group" aria-label="Sales timeframe">
            ${['today', '7d', '30d', 'custom'].map((m) => `
              <button
                type="button"
                class="ms-dt__seg-btn ${rangeMode === m ? 'is-active' : ''}"
                data-sales-range="${m}"
              >${m === 'today' ? 'Today' : m === '7d' ? '7 Days' : m === '30d' ? '30 Days' : 'Custom'}</button>
            `).join('')}
          </div>
        </div>

        <div id="salesCustomDatesWrap" class="p1-row" style="display:${rangeMode === 'custom' ? 'flex' : 'none'};">
          <input type="date" id="salesStartDate" class="ms-dt__select" value="${escapeHTML(customStart)}" aria-label="Start date">
          <input type="date" id="salesEndDate" class="ms-dt__select" value="${escapeHTML(customEnd)}" aria-label="End date">
          <button type="button" id="salesApplyCustomBtn" class="ms-dt__action-btn ms-dt__action-btn--accent">Apply</button>
        </div>

        ${canRecordSale ? renderButton({ id: 'salesOpenPosBtn', label: 'Record Sale / Return', variant: 'orange', size: 'sm' }) : ''}
      </div>

      <div class="ms-chart-card" id="salesTop6ChartCard"></div>
      <div id="salesTableMount"></div>
      <div id="salesRecentItemsMount" style="margin-top:16px;"></div>
    </div>
  `;

  const chartCardEl = workspaceEl.querySelector('#salesTop6ChartCard');
  const mountEl = workspaceEl.querySelector('#salesTableMount');
  const recentEl = workspaceEl.querySelector('#salesRecentItemsMount');

  const renderRecentTransactions = async () => {
    if (!recentEl?.isConnected) return;
    const recent = await fetchRecentSalesItems(MallState.selectedMall, 12).catch(() => []);
    if (!recentEl.isConnected) return;
    if (!recent.length) {
      recentEl.innerHTML = '';
      return;
    }
    recentEl.innerHTML = `
      <div class="ms-card p1-stack">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <div>
            <span class="type-kicker">Atomic POS Line Items (sales_items_v2)</span>
            <h3 style="font-size:1rem;text-transform:uppercase;margin-top:4px;">Recent Recorded Sales &amp; Returns</h3>
          </div>
          <span class="ms-status ms-status--healthy">${recent.length} Recent</span>
        </div>
        <div class="ms-table-wrap">
          <table class="ms-table">
            <thead>
              <tr>
                <th scope="col">Sale ID</th>
                <th scope="col">SKU / Product</th>
                <th scope="col">Store</th>
                <th scope="col" class="ms-dt__num">Qty</th>
                <th scope="col" class="ms-dt__num">Total</th>
                <th scope="col">Method</th>
                <th scope="col">Timestamp</th>
              </tr>
            </thead>
            <tbody>
              ${recent.map((it) => `
                <tr>
                  <td><span class="ms-dt__sku">${escapeHTML(displayText(it.sale_id))}</span></td>
                  <td><strong>${escapeHTML(displayText(it.product_name))}</strong> <span class="ms-dt__subline">(${escapeHTML(displayText(it.sku_id))})</span></td>
                  <td>${escapeHTML(displayText(it.store_id))}</td>
                  <td class="ms-dt__num"><strong>${it.is_return ? escapeHTML(String(it.qty)) : `+${escapeHTML(String(it.qty))}`}</strong></td>
                  <td class="ms-dt__num">${escapeHTML(formatNullableCurrency(it.line_total, MallState.currency, { allowZero: true }))}</td>
                  <td><span class="ms-status ${it.is_return ? 'ms-status--low' : 'ms-status--healthy'}">${escapeHTML(displayText(it.payment_method))}</span></td>
                  <td>${escapeHTML(formatConsistentDate(it.sold_at))}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  };

  const fetchAndRender = async () => {
    if (!mountEl.isConnected) return;
    activeTable.setData({ loading: true, error: null });
    try {
      const res = await fetchSalesAnalytics({
        mallId: MallState.selectedMall,
        rangeMode,
        startDate: customStart || null,
        endDate: customEnd || null,
      });
      if (!mountEl.isConnected) return;
      clearModuleStale('sales');
      allStoreRows = res.rows || [];
      renderTop6Chart(chartCardEl, allStoreRows, res);
      applyClientFilterSortPaginate(activeTable.getState());
      renderRecentTransactions();
      fetchDashboardLiveKpis().catch(() => {});
    } catch (err) {
      if (!mountEl.isConnected) return;
      allStoreRows = [];
      renderTop6Chart(chartCardEl, [], {});
      activeTable.setData({
        rows: [],
        totalCount: 0,
        loading: false,
        error: err?.message || 'Unable to load sales telemetry from Supabase.',
      });
    }
  };

  workspaceEl.querySelector('#salesOpenPosBtn')?.addEventListener('click', () => openPosSaleModal(fetchAndRender));

  workspaceEl.querySelectorAll('[data-sales-range]').forEach((btn) => {
    btn.addEventListener('click', () => {
      rangeMode = btn.getAttribute('data-sales-range') || '30d';
      workspaceEl.querySelectorAll('[data-sales-range]').forEach((b) => {
        b.classList.toggle('is-active', b.getAttribute('data-sales-range') === rangeMode);
      });
      const customWrap = workspaceEl.querySelector('#salesCustomDatesWrap');
      if (customWrap) customWrap.style.display = rangeMode === 'custom' ? 'flex' : 'none';
      if (rangeMode !== 'custom') {
        fetchAndRender();
      }
    });
  });

  workspaceEl.querySelector('#salesApplyCustomBtn')?.addEventListener('click', () => {
    customStart = workspaceEl.querySelector('#salesStartDate')?.value || '';
    customEnd = workspaceEl.querySelector('#salesEndDate')?.value || '';
    if (!customStart || !customEnd) {
      ToastProvider.warning('Select both a start and end date.');
      return;
    }
    if (customEnd < customStart) {
      ToastProvider.warning('End date must be on or after start date.');
      return;
    }
    fetchAndRender();
  });

  activeTable = createDataTable(mountEl, {
    id: 'salesLeaderboardTable',
    caption: 'Store revenue leaderboard with 7-day trend and POS heartbeat',
    unitLabel: 'stores',
    rowKey: (row) => row.storeId,
    stickyFirstCol: true,
    pageSizeOptions: [10, 25, 50],
    initialState: { page: 1, pageSize: 10, sortKey: 'rank', sortDir: 'asc' },
    toolbar: {
      search: {
        placeholder: 'Search store name, floor, or category...',
        label: 'Search sales leaderboard',
      },
      selects: [
        { id: 'posStatus', label: 'Filter by POS status', value: 'all', options: POS_FILTER_OPTIONS },
      ],
      actions: canUpload
        ? [{ id: 'import-sales', label: 'Import Sales CSV', onClick: () => openCsvImporterModal('sales', fetchAndRender) }]
        : [],
    },
    emptyState: {
      title: 'No Sales Telemetry Found',
      message: canUpload
        ? 'No store sales matched your filter, or sales_daily_v2 is empty. Import your Sales CSV to populate analytics.'
        : 'No store sales matched your active filters.',
      actionLabel: canUpload ? 'Import Sales CSV' : '',
      onAction: canUpload ? () => openCsvImporterModal('sales', fetchAndRender) : null,
    },
    columns: [
      {
        key: 'rank',
        label: 'Rank',
        sortable: true,
        minWidth: '78px',
        render: (row) => `<strong>#${String(row.rank || 0).padStart(2, '0')}</strong>`,
      },
      {
        key: 'store',
        label: 'Store',
        sortable: true,
        minWidth: '195px',
        render: (row) => `
          <div>
            <div class="ms-dt__primary-title">${escapeHTML(displayText(row.name))}</div>
            <div class="ms-dt__subline">${escapeHTML(displayText(row.floor))} &middot; ${escapeHTML(displayText(row.category))}</div>
          </div>
        `,
      },
      {
        key: 'unitsSold',
        label: 'Units Sold',
        sortable: true,
        align: 'right',
        minWidth: '105px',
        render: (row) => `<span>${escapeHTML(formatNullableNumber(row.unitsSold))}</span>`,
      },
      {
        key: 'grossSales',
        label: 'Gross Sales',
        sortable: true,
        align: 'right',
        minWidth: '130px',
        render: (row) => `<strong>${escapeHTML(formatNullableCurrency(row.grossSales, MallState.currency))}</strong>`,
      },
      {
        key: 'trend',
        label: '7-Day Trend',
        sortable: true,
        minWidth: '155px',
        render: (row) => {
          const wowText = formatChangePercent(row.last7Sum, row.prev7Sum);
          const hasPct = wowText !== '-';
          const isPositive = row.wowPct === null || row.wowPct >= 0;
          return `
            <div style="display:flex;align-items:center;gap:8px;">
              ${renderSparklineSvg(row.sparkline, isPositive)}
              <span style="font-weight:700;font-size:0.78rem;font-variant-numeric:tabular-nums;color:${hasPct ? (isPositive ? 'var(--status-healthy)' : 'var(--status-critical)') : 'var(--muted)'};">
                ${escapeHTML(wowText)}
              </span>
            </div>
          `;
        },
      },
      {
        key: 'turnoverRate',
        label: 'Turnover Rate',
        sortable: true,
        align: 'right',
        minWidth: '145px',
        render: (row) => {
          const val = row.turnoverRate;
          if (val === null || val === undefined) {
            return `<span style="color:var(--muted);">-</span>`;
          }
          const pct = Math.max(0, Math.min(100, Number(val)));
          const barColor = pct >= 85 ? 'var(--status-healthy)' : pct >= 70 ? 'var(--status-low)' : 'var(--status-critical)';
          return `
            <div class="ms-turnover">
              <div class="ms-turnover__track" aria-hidden="true">
                <div class="ms-turnover__fill" style="width:${pct}%;background:${barColor};"></div>
              </div>
              <strong>${pct.toFixed(1)}%</strong>
            </div>
          `;
        },
      },
      {
        key: 'posStatus',
        label: 'POS Status',
        sortable: true,
        minWidth: '145px',
        render: (row) => {
          const ph = row.posHealth || { label: 'Unknown', tone: 'neutral', heartbeatText: '-' };
          return `
            <div>
              <span class="ms-status ${getPosPillTone(row.posStatus)}">${escapeHTML(ph.label)}</span>
              ${ph.heartbeatText !== '-' ? `<div class="ms-dt__subline">${escapeHTML(ph.heartbeatText)}</div>` : ''}
            </div>
          `;
        },
      },
    ],
    onQueryChange: applyClientFilterSortPaginate,
    onRetry: fetchAndRender,
  });

  await fetchAndRender();
  if (MallState.route?.query?.action === 'record-sale' && canRecordSale) {
    openPosSaleModal(fetchAndRender);
  }
}

export function refreshSalesView() {
  renderSalesView(document.getElementById('viewWorkspace'));
}
