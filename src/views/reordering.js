/**
 * MEGASTORE — Reordering System View (/reordering)
 * 4 live KPI cards, server-paginated reordering_v2 DataTable, Approve/Reject/Ship/Deliver/Archive,
 * atomic deliver_purchase_order RPC, Batch Reorder modal, and PO Detail drawer + PDF.
 */

import { MallState, clearModuleStale } from '../core/state.js';
import { can } from '../core/permissions.js';
import {
  displayText,
  escapeHTML,
  formatConsistentDate,
  formatNullableCurrency,
  formatNullableNumber,
  parseNullableNumber,
} from '../utils/formatters.js';
import { ToastProvider } from '../utils/toast.js';
import { withButtonFeedback } from '../utils/buttonFeedback.js';
import { exportSinglePOToPDF, exportToCSV, exportToExcel, exportToPDF } from '../utils/exportData.js';
import { renderButton } from '../components/button.js';
import { openDrawer, closeDrawer } from '../components/drawer.js';
import { openModal, closeModal } from '../components/modal.js';
import { openCsvImporterModal } from '../components/importerModal.js';
import { createDataTable } from '../components/dataTable.js';
import {
  batchCreatePurchaseOrders,
  createPurchaseOrder,
  deliverPurchaseOrder,
  fetchDashboardLiveKpis,
  fetchMallBootstrap,
  fetchReorderSuggestions,
  fetchReorderingMetrics,
  fetchReorderingPage,
  transitionPurchaseOrder,
} from '../services/api.js';

const PO_STATUS_OPTIONS = [
  { value: 'all', label: 'All Statuses' },
  { value: 'Pending', label: 'Pending' },
  { value: 'Approved', label: 'Approved' },
  { value: 'Shipped', label: 'Shipped' },
  { value: 'Delivered', label: 'Delivered' },
  { value: 'Rejected', label: 'Rejected' },
];

let activeTable = null;
let lastLoadedRows = [];

function getPoStatusTone(status) {
  if (status === 'Delivered') return 'ms-status--healthy';
  if (status === 'Rejected') return 'ms-status--critical';
  if (status === 'Approved' || status === 'Shipped') return 'ms-status--info';
  if (status === 'Pending') return 'ms-status--low';
  return 'ms-status--neutral';
}

function renderPoStatusPill(po) {
  return `
    <span class="ms-status ${getPoStatusTone(po.status)}">${escapeHTML(po.status || 'Pending')}</span>
    ${po.archived ? '<span class="ms-dt__batch" style="margin-left:4px;">Archived</span>' : ''}
  `;
}

async function renderKpiStrip(stripEl) {
  if (!stripEl) return;
  try {
    const metrics = await fetchReorderingMetrics(MallState.selectedMall);
    if (!stripEl.isConnected) return;
    const rateLabel = metrics.onTimeRate !== null ? `${metrics.onTimeRate}%` : '-';
    const delaySub = metrics.avgDelayDays !== null
      ? (metrics.avgDelayDays === 0 ? 'Zero avg delay' : `Avg delay: ${metrics.avgDelayDays}d`)
      : 'No delivered SLA history yet';

    stripEl.innerHTML = `
      <div class="ms-kpi-card">
        <div class="ms-kpi-card__head">
          <span class="ms-kpi-card__label">Pending Approval Queue</span>
          <span class="ms-status ${metrics.pendingCount > 0 ? 'ms-status--low' : 'ms-status--healthy'}">
            ${metrics.pendingCount > 0 ? 'Review' : 'Clear'}
          </span>
        </div>
        <div class="ms-kpi-card__value">${metrics.pendingCount} Orders</div>
        <div class="ms-kpi-card__sub">${metrics.pendingCount > 0 ? 'Awaiting manager sign-off' : 'No unapproved orders'}</div>
      </div>

      <div class="ms-kpi-card">
        <div class="ms-kpi-card__head">
          <span class="ms-kpi-card__label">Pending PO Valuation</span>
        </div>
        <div class="ms-kpi-card__value" style="color:var(--brand-accent-text);">
          ${escapeHTML(formatNullableCurrency(metrics.pendingValue, MallState.currency))}
        </div>
        <div class="ms-kpi-card__sub">${metrics.pendingCount > 0 ? 'Pending commitment total' : 'No pending PO value'}</div>
      </div>

      <div class="ms-kpi-card">
        <div class="ms-kpi-card__head">
          <span class="ms-kpi-card__label">Delivered This Cycle</span>
          <span class="ms-status ms-status--healthy">Stock Synced</span>
        </div>
        <div class="ms-kpi-card__value">${metrics.deliveredCount}</div>
        <div class="ms-kpi-card__sub">Fulfilled &amp; added to inventory</div>
      </div>

      <div class="ms-kpi-card">
        <div class="ms-kpi-card__head">
          <span class="ms-kpi-card__label">On-Time Logistics Rate</span>
        </div>
        <div class="ms-kpi-card__value">${escapeHTML(rateLabel)}</div>
        <div class="ms-kpi-card__sub">${escapeHTML(delaySub)}</div>
      </div>
    `;
  } catch {
    // Error surfaces in table state
  }
}

function openRejectPoModal(po, onDone) {
  if (!can(MallState.role, 'po.approve_reject')) {
    ToastProvider.warning(`Permission denied: role "${MallState.role}" cannot reject purchase orders.`);
    return;
  }

  openModal({
    title: `Reject Purchase Order · ${po.poNumber}`,
    width: '480px',
    bodyHtml: `
      <div class="p1-stack">
        <div class="ms-card" style="padding:14px;">
          <div class="ms-dt__primary-title">${escapeHTML(displayText(po.items))}</div>
          <div class="ms-dt__subline">
            ${escapeHTML(displayText(po.supplier))} &middot; Value: <strong>${escapeHTML(formatNullableCurrency(po.value, MallState.currency))}</strong>
          </div>
        </div>
        <div>
          <label for="rejectReasonInput" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">
            Rejection Reason (Required) *
          </label>
          <textarea id="rejectReasonInput" class="ms-textarea" rows="3" placeholder="Explain why this PO is rejected (e.g. duplicate requisition, price variance)..." required></textarea>
          <div class="ms-field-error" id="rejectReasonErr"></div>
        </div>
      </div>
    `,
    footerHtml: `
      ${renderButton({ id: 'rejectCancelBtn', label: 'Cancel', variant: 'outline', size: 'sm', arrow: false })}
      ${renderButton({ id: 'rejectConfirmBtn', label: 'Confirm Rejection', variant: 'solid', size: 'sm' })}
    `,
    onMount: (root) => {
      root.querySelector('#rejectCancelBtn')?.addEventListener('click', closeModal);
      root.querySelector('#rejectConfirmBtn')?.addEventListener('click', () => {
        const reason = root.querySelector('#rejectReasonInput')?.value.trim() || '';
        const errEl = root.querySelector('#rejectReasonErr');
        const btn = root.querySelector('#rejectConfirmBtn');

        if (reason.length < 3) {
          if (errEl) errEl.textContent = 'Please enter a rejection comment (at least 3 characters).';
          return;
        }
        if (errEl) errEl.textContent = '';

        withButtonFeedback(btn, async () => {
          await transitionPurchaseOrder(po.mall_id, po.reorder_id, 'reject', reason);
          ToastProvider.info(`Rejected PO ${po.poNumber}`);
          closeModal();
          closeDrawer();
          fetchDashboardLiveKpis().catch(() => {});
          if (typeof onDone === 'function') onDone();
        }, { loadingText: 'Rejecting...', successText: 'Rejected', errorText: 'Failed' });
      });
    },
  });
}

async function runPoTransition(po, action, btn, onDone) {
  try {
    await withButtonFeedback(btn, async () => {
      if (action === 'approve') {
        await transitionPurchaseOrder(po.mall_id, po.reorder_id, 'approve');
        ToastProvider.success(`Approved PO ${po.poNumber}`);
      } else if (action === 'ship') {
        await transitionPurchaseOrder(po.mall_id, po.reorder_id, 'ship');
        ToastProvider.success(`Marked PO ${po.poNumber} as Shipped`);
      } else if (action === 'deliver') {
        const res = await deliverPurchaseOrder(po.mall_id, po.reorder_id);
        if (res?.already_delivered) {
          ToastProvider.info(`PO ${po.poNumber} was already delivered`);
        } else {
          ToastProvider.success(`Delivered PO ${po.poNumber} (+${res?.added_qty ?? po.orderedQty ?? 0} units added to inventory)`);
        }
        fetchMallBootstrap(MallState.selectedMall).catch(() => {});
      } else if (action === 'archive') {
        await transitionPurchaseOrder(po.mall_id, po.reorder_id, 'archive');
        ToastProvider.info(`Archived PO ${po.poNumber}`);
      }
      closeDrawer();
      fetchDashboardLiveKpis().catch(() => {});
      if (typeof onDone === 'function') onDone();
    }, { loadingText: 'Saving...', successText: 'Done', errorText: 'Failed' });
  } catch (err) {
    ToastProvider.error(err?.message || 'Unable to update purchase order.');
  }
}

function openPoDetailDrawer(po, onDone) {
  const isPending = po.status === 'Pending';
  const isApproved = po.status === 'Approved';
  const isShipped = po.status === 'Shipped';
  const isRejected = po.status === 'Rejected';
  const isDelivered = po.status === 'Delivered';

  const canApproveReject = can(MallState.role, 'po.approve_reject');
  const canShipDeliver = can(MallState.role, 'po.ship_deliver');

  const steps = [
    { label: 'Created', done: true, time: formatConsistentDate(po.createdDate) },
    { label: 'Approved', done: isApproved || isShipped || isDelivered, time: po.approved_at ? formatConsistentDate(po.approved_at) : (isPending ? 'Awaiting sign-off' : '-') },
    { label: 'Shipped', done: isShipped || isDelivered, time: po.shipped_at ? formatConsistentDate(po.shipped_at) : (isApproved ? 'Dispatch queue' : '-') },
    { label: 'Delivered', done: isDelivered, time: formatConsistentDate(po.delivered) },
  ];

  openDrawer({
    id: `po-${po.reorder_id}`,
    title: `Purchase Order ${po.poNumber}`,
    kicker: `${displayText(po.mall_id)} · Purchase Order Inspector`,
    bodyHtml: `
      <div class="p1-stack">
        ${po.reason ? `
          <div class="ms-card" style="padding:14px;border-left:3px solid var(--orange);">
            <strong style="display:block;font-size:0.78rem;text-transform:uppercase;letter-spacing:0.05em;">Replenishment Trigger</strong>
            <p style="font-size:0.85rem;margin-top:4px;color:var(--muted-strong);">${escapeHTML(po.reason)}</p>
          </div>
        ` : ''}

        ${isRejected ? `
          <div class="ms-error-banner" style="margin:0;">
            <div>
              <strong style="display:block;font-size:0.78rem;text-transform:uppercase;">Rejection Reason (${escapeHTML(formatConsistentDate(po.rejected_at))})</strong>
              <p style="font-size:0.85rem;margin-top:4px;">${escapeHTML(displayText(po.rejectionReason, 'No comment recorded'))}</p>
            </div>
          </div>
        ` : ''}

        <div>
          <span class="type-kicker" style="display:block;margin-bottom:8px;">4-Stage Fulfillment Timeline</span>
          <div class="ms-po-timeline">
            ${steps.map((s) => `
              <div class="ms-po-step ${isRejected && s.label === 'Approved' ? 'is-rejected' : (s.done ? 'is-done' : '')}">
                <strong style="display:block;font-size:0.76rem;text-transform:uppercase;">${escapeHTML(s.label)}</strong>
                <span style="font-size:0.74rem;color:var(--muted);">${escapeHTML(s.time)}</span>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="ms-form-grid">
          <div class="ms-card" style="padding:14px;">
            <span class="ms-dt__subline">Vendor / Supplier</span>
            <strong style="display:block;margin-top:2px;">${escapeHTML(displayText(po.supplier))}</strong>
            <span class="ms-dt__subline">${escapeHTML(displayText(po.supplierCode || po.vendor_contact))}</span>
          </div>
          <div class="ms-card" style="padding:14px;">
            <span class="ms-dt__subline">Expected Delivery &amp; SLA</span>
            <strong style="display:block;margin-top:2px;color:var(--brand-accent-text);">${escapeHTML(formatConsistentDate(po.expectedDelivery))}</strong>
            <span class="ms-dt__subline">${po.leadTimeDays !== null ? `${po.leadTimeDays} day SLA` : '-'}</span>
          </div>
        </div>

        <div class="ms-table-wrap">
          <table class="ms-table">
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col">SKU</th>
                <th scope="col" class="ms-dt__num">Qty</th>
                <th scope="col" class="ms-dt__num">Unit Cost</th>
                <th scope="col" class="ms-dt__num">Total Value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>${escapeHTML(displayText(po.items))}</strong></td>
                <td><span class="ms-dt__sku">${escapeHTML(displayText(po.sku))}</span></td>
                <td class="ms-dt__num">${escapeHTML(formatNullableNumber(po.orderedQty))}</td>
                <td class="ms-dt__num">${escapeHTML(formatNullableCurrency(po.unitCost, MallState.currency))}</td>
                <td class="ms-dt__num"><strong>${escapeHTML(formatNullableCurrency(po.value, MallState.currency))}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `,
    footerHtml: `
      ${renderButton({ id: 'poDrawerPdfBtn', label: 'Download PO (PDF)', variant: 'outline', size: 'sm', arrow: false })}
      ${isPending && canApproveReject ? renderButton({ id: 'poDrawerRejectBtn', label: 'Reject PO', variant: 'outline', size: 'sm', arrow: false }) : ''}
      ${isPending && canApproveReject ? renderButton({ id: 'poDrawerApproveBtn', label: 'Approve PO', variant: 'orange', size: 'sm' }) : ''}
      ${isApproved && canShipDeliver ? renderButton({ id: 'poDrawerShipBtn', label: 'Mark Shipped', variant: 'orange', size: 'sm' }) : ''}
      ${isShipped && canShipDeliver ? renderButton({ id: 'poDrawerDeliverBtn', label: 'Mark Delivered', variant: 'orange', size: 'sm' }) : ''}
      ${(isDelivered || isRejected) && !po.archived && canApproveReject ? renderButton({ id: 'poDrawerArchiveBtn', label: 'Archive', variant: 'outline', size: 'sm', arrow: false }) : ''}
    `,
    onMount: (root) => {
      root.querySelector('#poDrawerPdfBtn')?.addEventListener('click', () => {
        exportSinglePOToPDF(po, MallState.currency);
        ToastProvider.success(`Downloaded PO ${po.poNumber} PDF`);
      });
      root.querySelector('#poDrawerRejectBtn')?.addEventListener('click', () => openRejectPoModal(po, onDone));
      root.querySelector('#poDrawerApproveBtn')?.addEventListener('click', (e) => runPoTransition(po, 'approve', e.currentTarget, onDone));
      root.querySelector('#poDrawerShipBtn')?.addEventListener('click', (e) => runPoTransition(po, 'ship', e.currentTarget, onDone));
      root.querySelector('#poDrawerDeliverBtn')?.addEventListener('click', (e) => runPoTransition(po, 'deliver', e.currentTarget, onDone));
      root.querySelector('#poDrawerArchiveBtn')?.addEventListener('click', (e) => runPoTransition(po, 'archive', e.currentTarget, onDone));
    },
  });
}

export async function openBatchReorderModal() {
  if (!can(MallState.role, 'po.create')) {
    ToastProvider.warning(`Permission denied: role "${MallState.role}" cannot create purchase orders.`);
    return;
  }

  let lowItems = [];
  let inProgressCount = 0;
  try {
    const allSuggestions = await fetchReorderSuggestions(MallState.selectedMall);
    inProgressCount = (allSuggestions || []).filter((s) => s.has_open_po).length;
    lowItems = (allSuggestions || []).filter((s) => !s.has_open_po);
  } catch (err) {
    ToastProvider.error(err?.message || 'Unable to scan inventory for low-stock SKUs.');
    return;
  }

  const totalCost = lowItems.reduce((sum, p) => {
    const qty = Number(p.suggested_qty || 1);
    const price = parseNullableNumber(p.unit_cost_inr) || 0;
    return sum + (qty * price);
  }, 0);

  openModal({
    title: 'Batch Reorder Low-Stock SKUs',
    width: '740px',
    bodyHtml: lowItems.length === 0
      ? `
        <div class="ms-state-box">
          <span class="ms-status ms-status--healthy">${inProgressCount > 0 ? `${inProgressCount} PO(s) In Progress` : 'All Levels Healthy'}</span>
          <h3 style="font-size:1rem;text-transform:uppercase;">${inProgressCount > 0 ? 'All Low-Stock SKUs Already Have Open POs' : 'All Inventory Levels Healthy'}</h3>
          <p style="max-width:46ch;font-size:0.875rem;color:var(--muted);">
            ${inProgressCount > 0
              ? 'Every SKU at or below its reorder point already has a Pending, Approved, or Shipped PO in progress.'
              : 'No SKUs are currently at or below reorder point thresholds.'}
          </p>
        </div>
      `
      : `
        <div class="p1-stack">
          <div class="ms-kpi-strip ms-kpi-strip--3" style="margin-bottom:0;">
            <div class="ms-kpi-card">
              <span class="ms-kpi-card__label">POs to Generate</span>
              <strong class="ms-kpi-card__value">${lowItems.length}</strong>
            </div>
            <div class="ms-kpi-card">
              <span class="ms-kpi-card__label">Estimated Total</span>
              <strong class="ms-kpi-card__value" style="color:var(--brand-accent-text);">
                ${escapeHTML(formatNullableCurrency(totalCost > 0 ? totalCost : null, MallState.currency))}
              </strong>
            </div>
            <div class="ms-kpi-card">
              <span class="ms-kpi-card__label">Buffer Policy</span>
              <strong class="ms-kpi-card__value" style="font-size:1rem;">3&times; Reorder Point</strong>
            </div>
          </div>

          <div class="ms-table-wrap" style="max-height:320px;overflow:auto;">
            <table class="ms-table">
              <thead>
                <tr>
                  <th scope="col">Product / SKU</th>
                  <th scope="col">Tenant</th>
                  <th scope="col" class="ms-dt__num">Avail / RP</th>
                  <th scope="col" class="ms-dt__num">Suggested Qty</th>
                  <th scope="col" class="ms-dt__num">Subtotal</th>
                </tr>
              </thead>
              <tbody>
                ${lowItems.map((p) => {
                  const qty = Number(p.suggested_qty || 1);
                  const unitPrice = parseNullableNumber(p.unit_cost_inr);
                  const sub = unitPrice !== null && unitPrice > 0 ? qty * unitPrice : null;
                  return `
                    <tr>
                      <td>
                        <strong>${escapeHTML(displayText(p.product_name))}</strong>
                        <div class="ms-dt__subline">${escapeHTML(displayText(p.sku_id))}</div>
                      </td>
                      <td>${escapeHTML(displayText(p.store_name))}</td>
                      <td class="ms-dt__num">${escapeHTML(formatNullableNumber(p.qty_available))} / ${escapeHTML(formatNullableNumber(p.reorder_point))}</td>
                      <td class="ms-dt__num"><strong>+${qty}</strong></td>
                      <td class="ms-dt__num">${escapeHTML(formatNullableCurrency(sub, MallState.currency))}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `,
    footerHtml: `
      ${renderButton({ id: 'batchCancelBtn', label: 'Close', variant: 'outline', size: 'sm', arrow: false })}
      ${lowItems.length ? renderButton({ id: 'batchConfirmBtn', label: `Generate ${lowItems.length} Pending POs`, variant: 'orange', size: 'sm' }) : ''}
    `,
    onMount: (root) => {
      root.querySelector('#batchCancelBtn')?.addEventListener('click', closeModal);
      root.querySelector('#batchConfirmBtn')?.addEventListener('click', () => {
        const btn = root.querySelector('#batchConfirmBtn');

        const payloads = lowItems.map((p, idx) => {
          const qty = Number(p.suggested_qty || 1);
          const lead = Number(p.lead_time_days || 3);
          const expectedDate = new Date();
          expectedDate.setDate(expectedDate.getDate() + lead);
          const unitPrice = parseNullableNumber(p.unit_cost_inr) || 0;
          const total = Number((qty * unitPrice).toFixed(2));
          return {
            mall_id: p.mall_id,
            reorder_id: `PO-BATCH-${Date.now()}-${idx + 1}`,
            store_id: p.store_id,
            store_name: p.store_name,
            sku_id: p.sku_id,
            product_name: p.product_name,
            supplier_id: p.supplier_id || null,
            supplier_name: p.supplier_name || 'Megastore Consolidated Supply',
            supplier_lead_time_days: lead,
            ordered_qty: qty,
            po_unit_cost_inr: unitPrice,
            subtotal_inr: total,
            total_po_value_inr: total,
            urgency_level: 'High',
            trigger_source: `Suggested Reorder (${p.computed_status || 'Low Stock'})`,
            expected_delivery_date: expectedDate.toISOString().slice(0, 10),
          };
        });

        withButtonFeedback(btn, async () => {
          await batchCreatePurchaseOrders(payloads);
          ToastProvider.success(`Created ${payloads.length} Pending purchase order(s)`);
          closeModal();
          refreshReorderingTable();
        }, { loadingText: 'Creating POs...', successText: 'Created', errorText: 'Failed' });
      });
    },
  });
}

export function exportReorderingSnapshot(format = 'csv') {
  if (!lastLoadedRows.length) {
    ToastProvider.warning('No purchase orders on this page to export.');
    return;
  }
  const cfg = {
    filename: 'megastore-reordering',
    moduleKey: 'reorder',
    moduleTitle: 'Purchase Orders',
    scopeLabel: 'Current Page',
    mallLabel: MallState.selectedMall,
    includeTotals: MallState.exportIncludeTotals,
    data: lastLoadedRows,
    columns: [
      { key: 'poNumber', label: 'PO Number' },
      { key: 'supplier', label: 'Vendor' },
      { key: 'items', label: 'Item' },
      { key: 'reason', label: 'Auto-Reorder Reason' },
      { key: 'tenant', label: 'Supplier / Target Store' },
      { key: 'value', label: 'Total Value', excelType: 'number', format: (v) => formatNullableCurrency(v, MallState.currency) },
      { key: 'status', label: 'Status' },
      { key: 'createdDate', label: 'Created Date', format: (v) => formatConsistentDate(v) },
    ],
  };

  if (format === 'xlsx') exportToExcel(cfg);
  else if (format === 'pdf') exportToPDF(cfg);
  else exportToCSV(cfg);
  ToastProvider.success(`Reordering ${format.toUpperCase()} exported`);
}

async function renderSuggestionsPanel(panelEl, canCreatePo, onCreated) {
  if (!panelEl) return;
  try {
    const suggestions = await fetchReorderSuggestions(MallState.selectedMall);
    if (!panelEl.isConnected) return;

    const readyCount = suggestions.filter((s) => !s.has_open_po).length;
    const inProgressCount = suggestions.length - readyCount;

    panelEl.innerHTML = `
      <div class="ms-card p1-stack" style="margin-bottom:16px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <span class="type-kicker">Inventory &rarr; Reordering (v_reorder_suggestions)</span>
            <h2 style="font-size:1.08rem;text-transform:uppercase;margin-top:4px;">Suggested Reorders</h2>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="ms-status ${readyCount > 0 ? 'ms-status--low' : 'ms-status--healthy'}">${readyCount} Ready</span>
            <span class="ms-status ms-status--info">${inProgressCount} PO in Progress</span>
            ${canCreatePo && readyCount > 0 ? `<button type="button" id="reordBatchAllSuggBtn" class="ms-dt__action-btn ms-dt__action-btn--accent">Batch Reorder Ready (${readyCount})</button>` : ''}
          </div>
        </div>

        ${suggestions.length === 0
          ? `<p class="ms-dt__subline">All active SKUs are above reorder point thresholds.</p>`
          : `
            <div class="ms-table-wrap" style="max-height:270px;overflow:auto;">
              <table class="ms-table">
                <thead>
                  <tr>
                    <th scope="col">Product / SKU</th>
                    <th scope="col">Store</th>
                    <th scope="col">Supplier &amp; SLA</th>
                    <th scope="col" class="ms-dt__num">Avail / RP</th>
                    <th scope="col" class="ms-dt__num">Suggested Qty</th>
                    <th scope="col" class="ms-dt__num">Est. Value</th>
                    <th scope="col" class="ms-dt__actions-cell">Status / Action</th>
                  </tr>
                </thead>
                <tbody>
                  ${suggestions.map((s, idx) => `
                    <tr>
                      <td>
                        <strong>${escapeHTML(displayText(s.product_name))}</strong>
                        <div class="ms-dt__subline"><span class="ms-dt__sku">${escapeHTML(displayText(s.sku_id))}</span> &middot; ${escapeHTML(displayText(s.computed_status))}</div>
                      </td>
                      <td>${escapeHTML(displayText(s.store_name))}</td>
                      <td>
                        <span>${escapeHTML(displayText(s.supplier_name))}</span>
                        <div class="ms-dt__subline">${Number(s.lead_time_days || 3)}d lead time</div>
                      </td>
                      <td class="ms-dt__num">${escapeHTML(formatNullableNumber(s.qty_available))} / ${escapeHTML(formatNullableNumber(s.reorder_point))}</td>
                      <td class="ms-dt__num"><strong>+${escapeHTML(formatNullableNumber(s.suggested_qty))}</strong></td>
                      <td class="ms-dt__num">${escapeHTML(formatNullableCurrency(s.estimated_value_inr, MallState.currency))}</td>
                      <td class="ms-dt__actions-cell">
                        ${s.has_open_po
                          ? `<span class="ms-status ms-status--info" title="${escapeHTML(displayText(s.open_po_number))}">PO in progress (${escapeHTML(displayText(s.open_po_status, 'Open'))})</span>`
                          : (canCreatePo
                              ? `<button type="button" class="ms-dt__action-btn ms-dt__action-btn--accent" data-create-sugg-idx="${idx}">Create PO</button>`
                              : `<span class="ms-status ms-status--low">Low Stock</span>`)}
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
      </div>
    `;

    panelEl.querySelector('#reordBatchAllSuggBtn')?.addEventListener('click', openBatchReorderModal);
    panelEl.querySelectorAll('[data-create-sugg-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = suggestions[Number(btn.getAttribute('data-create-sugg-idx'))];
        if (!s || s.has_open_po) return;
        const lead = Number(s.lead_time_days || 3);
        const expDate = new Date();
        expDate.setDate(expDate.getDate() + lead);
        const qty = Number(s.suggested_qty || 1);
        const cost = parseNullableNumber(s.unit_cost_inr) || 0;
        const total = Number((qty * cost).toFixed(2));

        withButtonFeedback(btn, async () => {
          const po = await createPurchaseOrder({
            mall_id: s.mall_id,
            store_id: s.store_id,
            store_name: s.store_name,
            sku_id: s.sku_id,
            product_name: s.product_name,
            supplier_id: s.supplier_id || null,
            supplier_name: s.supplier_name || 'Megastore Consolidated Supply',
            supplier_lead_time_days: lead,
            ordered_qty: qty,
            po_unit_cost_inr: cost,
            subtotal_inr: total,
            total_po_value_inr: total,
            urgency_level: 'High',
            trigger_source: `Suggested Reorder (${s.computed_status || 'Low Stock'})`,
            expected_delivery_date: expDate.toISOString().slice(0, 10),
          });
          ToastProvider.success(`Created PO ${po.poNumber} for ${s.sku_id}`);
          if (typeof onCreated === 'function') onCreated();
        }, { loadingText: 'Creating...', successText: 'Created', errorText: 'Failed' });
      });
    });
  } catch {
    if (panelEl.isConnected) panelEl.innerHTML = '';
  }
}

export async function renderReorderingView(workspaceEl) {
  if (!workspaceEl) return;

  workspaceEl.innerHTML = `
    <div class="ms-view-enter">
      <div class="ms-kpi-strip" id="reorderingKpiStrip"></div>
      <div id="reorderingSuggestionsMount"></div>
      <div id="reorderingTableMount"></div>
    </div>
  `;

  const stripEl = workspaceEl.querySelector('#reorderingKpiStrip');
  const suggestionsEl = workspaceEl.querySelector('#reorderingSuggestionsMount');
  const mountEl = workspaceEl.querySelector('#reorderingTableMount');
  const canUpload = can(MallState.role, 'dataset.upload');
  const canApprove = can(MallState.role, 'po.approve_reject');
  const canShipDeliver = can(MallState.role, 'po.ship_deliver');
  const canCreatePo = can(MallState.role, 'po.create');

  const refreshAll = () => {
    renderKpiStrip(stripEl);
    renderSuggestionsPanel(suggestionsEl, canCreatePo, refreshAll);
    activeTable?.refresh();
    fetchDashboardLiveKpis().catch(() => {});
  };

  const loadPage = async (queryState) => {
    if (!mountEl.isConnected) return;
    activeTable.setData({ loading: true, error: null });
    try {
      const res = await fetchReorderingPage({
        mallId: MallState.selectedMall,
        page: queryState.page,
        pageSize: queryState.pageSize,
        search: queryState.search,
        status: queryState.filters?.status || 'all',
        showArchived: Boolean(queryState.toggles?.showArchived),
        sortKey: queryState.sortKey || 'created_date',
        sortDir: queryState.sortDir || 'desc',
      });
      if (!mountEl.isConnected) return;
      clearModuleStale('reordering');
      lastLoadedRows = res.rows;
      activeTable.setData({
        rows: res.rows,
        totalCount: res.totalCount,
        page: res.page,
        loading: false,
        error: null,
      });
    } catch (err) {
      if (!mountEl.isConnected) return;
      lastLoadedRows = [];
      activeTable.setData({
        rows: [],
        totalCount: 0,
        loading: false,
        error: err?.message || 'Unable to load purchase orders from Supabase.',
      });
    }
  };

  activeTable = createDataTable(mountEl, {
    id: 'reorderingDataTable',
    caption: 'Automated purchase orders and supplier replenishment lifecycle',
    unitLabel: 'orders',
    rowKey: (row) => `${row.mall_id}::${row.reorder_id}`,
    stickyFirstCol: true,
    pageSizeOptions: [10, 25, 50],
    initialState: { page: 1, pageSize: 10, sortKey: 'created_date', sortDir: 'desc' },
    toolbar: {
      search: {
        placeholder: 'Search PO number, vendor, item, SKU, or store...',
        label: 'Search purchase orders',
      },
      selects: [
        { id: 'status', label: 'Filter by PO status', value: 'all', options: PO_STATUS_OPTIONS },
      ],
      actions: canUpload
        ? [{ id: 'import-pos', label: 'Import Reordering CSV', onClick: () => openCsvImporterModal('reordering', refreshAll) }]
        : [],
      toggles: [
        { id: 'showArchived', label: 'Show archived', checked: false },
      ],
    },
    emptyState: {
      title: 'No Purchase Orders Found',
      message: canUpload
        ? 'No purchase orders matched your filters, or reordering_v2 is empty. Import your Reordering CSV or use Batch Reorder.'
        : 'No purchase orders matched your current filters.',
      actionLabel: canUpload ? 'Import Reordering CSV' : '',
      onAction: canUpload ? () => openCsvImporterModal('reordering', refreshAll) : null,
    },
    columns: [
      {
        key: 'po_number',
        label: 'PO Number',
        sortable: true,
        minWidth: '150px',
        render: (row) => `
          <div>
            <span class="ms-dt__sku">${escapeHTML(displayText(row.poNumber))}</span>
            <div class="ms-dt__subline">${escapeHTML(formatConsistentDate(row.createdDate))}</div>
          </div>
        `,
      },
      {
        key: 'vendor',
        label: 'Vendor',
        sortable: true,
        minWidth: '185px',
        render: (row) => {
          const noteLine = row.note || (row.leadTimeDays !== null ? `${row.leadTimeDays}d SLA` : '');
          return `
            <div>
              <div class="ms-dt__primary-title">${escapeHTML(displayText(row.supplier))}</div>
              ${noteLine ? `<div class="ms-dt__subline">${escapeHTML(noteLine)}</div>` : ''}
            </div>
          `;
        },
      },
      {
        key: 'item',
        label: 'Item',
        sortable: true,
        minWidth: '215px',
        render: (row) => `
          <div>
            <div class="ms-dt__primary-title">${escapeHTML(displayText(row.items))}</div>
            ${row.reason ? `<div class="ms-dt__subline">${escapeHTML(row.reason)}</div>` : ''}
          </div>
        `,
      },
      {
        key: 'supplier',
        label: 'Supplier',
        sortable: true,
        minWidth: '150px',
        render: (row) => `
          <div>
            <span>${escapeHTML(displayText(row.supplierCode || row.supplier))}</span>
            ${row.tenant ? `<div class="ms-dt__subline">Store: ${escapeHTML(row.tenant)}</div>` : ''}
          </div>
        `,
      },
      {
        key: 'total_value',
        label: 'Total Value',
        sortable: true,
        align: 'right',
        minWidth: '115px',
        render: (row) => `<strong>${escapeHTML(formatNullableCurrency(row.value, MallState.currency))}</strong>`,
      },
      {
        key: 'status',
        label: 'Status',
        sortable: true,
        minWidth: '130px',
        render: (row) => renderPoStatusPill(row),
      },
      {
        key: 'actions',
        label: 'Actions',
        align: 'right',
        minWidth: '210px',
        tdClass: 'ms-dt__actions-cell',
        render: (row) => {
          const k = `${row.mall_id}::${row.reorder_id}`;
          return `
            <div class="ms-dt__btn-row">
              ${row.status === 'Pending' && canApprove ? `
                <button type="button" class="ms-dt__action-btn ms-dt__action-btn--accent" data-row-action="approve" data-row-key="${escapeHTML(k)}">Approve</button>
                <button type="button" class="ms-dt__action-btn" data-row-action="reject" data-row-key="${escapeHTML(k)}">Reject</button>
              ` : ''}
              ${row.status === 'Approved' && canShipDeliver ? `
                <button type="button" class="ms-dt__action-btn ms-dt__action-btn--accent" data-row-action="ship" data-row-key="${escapeHTML(k)}">Ship</button>
              ` : ''}
              ${row.status === 'Shipped' && canShipDeliver ? `
                <button type="button" class="ms-dt__action-btn ms-dt__action-btn--accent" data-row-action="deliver" data-row-key="${escapeHTML(k)}">Deliver</button>
              ` : ''}
              ${(row.status === 'Delivered' || row.status === 'Rejected') && !row.archived && canApprove ? `
                <button type="button" class="ms-dt__action-btn" data-row-action="archive" data-row-key="${escapeHTML(k)}">Archive</button>
              ` : ''}
              <button type="button" class="ms-dt__action-btn" data-row-action="view" data-row-key="${escapeHTML(k)}">View</button>
            </div>
          `;
        },
      },
    ],
    onQueryChange: loadPage,
    onRetry: () => loadPage(activeTable.getState()),
    onRowClick: (row) => openPoDetailDrawer(row, refreshAll),
    onRowAction: (action, row, btn) => {
      if (action === 'view') {
        openPoDetailDrawer(row, refreshAll);
      } else if (action === 'reject') {
        openRejectPoModal(row, refreshAll);
      } else {
        runPoTransition(row, action, btn, refreshAll);
      }
    },
  });

  renderKpiStrip(stripEl);
  renderSuggestionsPanel(suggestionsEl, canCreatePo, refreshAll);
  await loadPage(activeTable.getState());
}

export function refreshReorderingTable() {
  const canCreatePo = can(MallState.role, 'po.create');
  const stripEl = document.getElementById('reorderingKpiStrip');
  const suggestionsEl = document.getElementById('reorderingSuggestionsMount');
  renderKpiStrip(stripEl);
  renderSuggestionsPanel(suggestionsEl, canCreatePo, refreshReorderingTable);
  activeTable?.refresh();
}
