/**
 * MEGASTORE — Tenant Stores Directory View (/tenants)
 * 4 live KPI cards, unified Grid/List DataTable with persisted toggle, store_id deduplication,
 * real heartbeat POS status, 90d lease expiry checks, 5-section Tenant Drawer & Onboard/Edit modal.
 */

import { MallState, clearModuleStale, getAccessibleMallOptions, getDefaultWritableMall } from '../core/state.js';
import { ROUTES, navigate } from '../core/router.js';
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
import { exportToCSV, exportToExcel, exportToPDF } from '../utils/exportData.js';
import { renderButton } from '../components/button.js';
import { openDrawer, closeDrawer } from '../components/drawer.js';
import { openModal, closeModal } from '../components/modal.js';
import { openCsvImporterModal } from '../components/importerModal.js';
import { createDataTable } from '../components/dataTable.js';
import {
  fetchDashboardLiveKpis,
  fetchInventoryPage,
  fetchSalesByDateRange,
  fetchTenantFacets,
  fetchTenantsPage,
  manageTenantLifecycle,
  onboardTenant,
  replayUnmatchedImportGroup,
  updateTenant,
} from '../services/api.js';

const VIEW_STORAGE_KEY = 'megastore_tenant_view';
const FLOOR_OPTIONS = ['Ground', 'Floor 1', 'Floor 2', 'Floor 3', 'Basement'];
const CATEGORY_OPTIONS = ['Fashion', 'Electronics', 'Footwear', 'Cosmetics', 'Dining', 'Apparel', 'General'];
const STATUS_OPTIONS = [
  { value: 'all', label: 'All Statuses' },
  { value: 'Active', label: 'Active (POS Online)' },
  { value: 'Delayed', label: 'Delayed POS' },
  { value: 'Offline', label: 'Offline POS' },
  { value: 'Lease Expiring', label: 'Lease Expiring (90d)' },
  { value: 'Inactive', label: 'Deactivated Stores' },
];

let activeTable = null;
let lastLoadedRows = [];

function getPersistedViewMode() {
  try {
    return localStorage.getItem(VIEW_STORAGE_KEY) === 'grid' ? 'grid' : 'list';
  } catch {
    return 'list';
  }
}

function saveViewMode(mode) {
  try {
    localStorage.setItem(VIEW_STORAGE_KEY, mode);
  } catch {
    // Ignore storage error
  }
}

function getRentPill(rentStatus) {
  const s = String(rentStatus || '-');
  const lower = s.toLowerCase();
  if (lower === 'paid') return `<span class="ms-status ms-status--healthy">Paid</span>`;
  if (lower.includes('overdue') || lower === 'disputed') return `<span class="ms-status ms-status--critical">${escapeHTML(s)}</span>`;
  if (lower === 'partial' || lower === 'rent-free') return `<span class="ms-status ms-status--low">${escapeHTML(s)}</span>`;
  return `<span class="ms-status ms-status--neutral">${escapeHTML(displayText(s))}</span>`;
}

function getPosPill(posHealth) {
  const ph = posHealth || { label: 'Unknown', tone: 'neutral', heartbeatText: '-' };
  const cls =
    ph.code === 'online'
      ? 'ms-status--healthy'
      : ph.code === 'delayed'
        ? 'ms-status--low'
        : ph.code === 'offline'
          ? 'ms-status--critical'
          : 'ms-status--neutral';
  return `
    <div>
      <span class="ms-status ${cls}">${escapeHTML(ph.label)}</span>
      ${ph.heartbeatText && ph.heartbeatText !== '-' ? `<div class="ms-dt__subline">${escapeHTML(ph.heartbeatText)}</div>` : ''}
    </div>
  `;
}

async function renderSummaryStrip(stripEl, tableRef) {
  if (!stripEl) return;
  try {
    const facets = await fetchTenantFacets(MallState.selectedMall);
    if (!stripEl.isConnected) return;
    const { summary, floors, categories } = facets;

    tableRef?.updateSelectOptions('floor', [
      { value: 'all', label: 'All Floors' },
      ...floors.map((f) => ({ value: f, label: f })),
    ]);
    tableRef?.updateSelectOptions('category', [
      { value: 'all', label: 'All Categories' },
      ...categories.map((c) => ({ value: c, label: c })),
    ]);

    stripEl.innerHTML = `
      <div class="ms-kpi-card">
        <div class="ms-kpi-card__head">
          <span class="ms-kpi-card__label">Total Stores</span>
        </div>
        <div class="ms-kpi-card__value">${summary.totalStores}</div>
        <div class="ms-kpi-card__sub">Deduplicated retail units</div>
      </div>

      <div class="ms-kpi-card">
        <div class="ms-kpi-card__head">
          <span class="ms-kpi-card__label">POS Online</span>
          <span class="ms-status ms-status--healthy">Live</span>
        </div>
        <div class="ms-kpi-card__value">${summary.onlineCount}</div>
        <div class="ms-kpi-card__sub">Healthy register heartbeat</div>
      </div>

      <div class="ms-kpi-card">
        <div class="ms-kpi-card__head">
          <span class="ms-kpi-card__label">POS Offline</span>
          <span class="ms-status ${summary.offlineCount > 0 ? 'ms-status--critical' : 'ms-status--healthy'}">
            ${summary.offlineCount > 0 ? 'Alert' : 'Clear'}
          </span>
        </div>
        <div class="ms-kpi-card__value" style="${summary.offlineCount > 0 ? 'color:var(--status-critical);' : ''}">${summary.offlineCount}</div>
        <div class="ms-kpi-card__sub">${summary.offlineCount > 0 ? 'Sync offline / interrupted' : 'Zero offline terminals'}</div>
      </div>

      <div class="ms-kpi-card">
        <div class="ms-kpi-card__head">
          <span class="ms-kpi-card__label">Leases Expiring (90d)</span>
          <span class="ms-status ${summary.expiringCount > 0 ? 'ms-status--low' : 'ms-status--healthy'}">
            ${summary.expiringCount > 0 ? 'Renewal Due' : 'Current'}
          </span>
        </div>
        <div class="ms-kpi-card__value">${summary.expiringCount}</div>
        <div class="ms-kpi-card__sub">Renewals due within 90 days</div>
      </div>
    `;
  } catch {
    // Error handled inside DataTable
  }
}

export function openOnboardTenantModal(existing = null, onDone = null) {
  if (!can(MallState.role, 'tenants.manage')) {
    ToastProvider.warning(`Permission denied: role "${MallState.role}" cannot onboard or edit tenants.`);
    return;
  }

  const isEdit = Boolean(existing && !existing.isNewDraft);
  const accessibleMalls = getAccessibleMallOptions(false);
  const defaultMall = existing?.mall_id || getDefaultWritableMall(MallState.selectedMall);
  const mallSelectList = existing?.mall_id && !accessibleMalls.some((m) => m.id === existing.mall_id)
    ? [{ id: existing.mall_id, label: existing.mall_id }, ...accessibleMalls]
    : accessibleMalls;
  const currencyLabel = MallState.currency === 'INR' ? 'INR (₹)' : 'USD ($)';

  openModal({
    title: isEdit ? `Edit Tenant · ${existing.name}` : 'Onboard New Tenant Store',
    width: '660px',
    bodyHtml: `
      <form id="tenantModalForm" class="p1-stack" novalidate>
        <div class="ms-form-grid">
          <div>
            <label for="tenStoreName" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Store Name *</label>
            <input id="tenStoreName" type="text" class="ms-input" value="${escapeHTML(existing?.store_name || '')}" placeholder="e.g. Zara Flagship" required>
            <div class="ms-field-error" id="tenStoreNameErr"></div>
          </div>
          <div>
            <label for="tenStoreId" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Store ID *</label>
            <input id="tenStoreId" type="text" class="ms-input" value="${escapeHTML(existing?.store_id || '')}" placeholder="e.g. STR-104" ${isEdit ? 'readonly' : 'required'}>
            <div class="ms-field-error" id="tenStoreIdErr"></div>
          </div>
        </div>

        <div class="ms-form-grid--3">
          <div>
            <label for="tenMall" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Mall *</label>
            <select id="tenMall" class="ms-select" ${isEdit ? 'disabled' : ''}>
              ${mallSelectList.map((m) => `
                <option value="${escapeHTML(m.id)}" ${m.id === defaultMall ? 'selected' : ''}>${escapeHTML(m.label)}</option>
              `).join('')}
            </select>
          </div>
          <div>
            <label for="tenFloor" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Floor *</label>
            <select id="tenFloor" class="ms-select">
              ${Array.from(new Set([...FLOOR_OPTIONS, existing?.floor].filter(Boolean))).map((f) => `
                <option value="${escapeHTML(f)}" ${existing?.floor === f ? 'selected' : ''}>${escapeHTML(f)}</option>
              `).join('')}
            </select>
          </div>
          <div>
            <label for="tenUnit" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Unit *</label>
            <input id="tenUnit" type="text" class="ms-input" value="${escapeHTML(existing?.unit_number || '')}" placeholder="e.g. #104, East Wing" required>
            <div class="ms-field-error" id="tenUnitErr"></div>
          </div>
        </div>

        <div class="ms-form-grid--3">
          <div>
            <label for="tenCategory" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Category *</label>
            <select id="tenCategory" class="ms-select">
              ${Array.from(new Set([...CATEGORY_OPTIONS, existing?.brand_category].filter(Boolean))).map((c) => `
                <option value="${escapeHTML(c)}" ${existing?.brand_category === c ? 'selected' : ''}>${escapeHTML(c)}</option>
              `).join('')}
            </select>
          </div>
          <div>
            <label for="tenRentStatus" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Rent Status</label>
            <select id="tenRentStatus" class="ms-select">
              ${['Paid', 'Overdue', 'Partial', 'Disputed'].map((s) => `
                <option value="${s}" ${existing?.rent_payment_status === s ? 'selected' : ''}>${s}</option>
              `).join('')}
            </select>
          </div>
          <div>
            <label for="tenPosStatus" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">POS Heartbeat</label>
            <select id="tenPosStatus" class="ms-select">
              ${['online', 'delayed', 'offline'].map((p) => `
                <option value="${p}" ${existing?.posStatus === p ? 'selected' : ''}>${p.toUpperCase()}</option>
              `).join('')}
            </select>
          </div>
        </div>

        <div class="ms-form-grid">
          <div>
            <label for="tenManager" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Store Manager *</label>
            <input id="tenManager" type="text" class="ms-input" value="${escapeHTML(existing?.primary_contact_name || '')}" placeholder="e.g. Sarah Connor" required>
            <div class="ms-field-error" id="tenManagerErr"></div>
          </div>
          <div>
            <label for="tenPhone" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Contact Phone *</label>
            <input id="tenPhone" type="tel" class="ms-input" value="${escapeHTML(existing?.primary_phone || '')}" placeholder="+1 555-234-5678" required>
            <div class="ms-field-error" id="tenPhoneErr"></div>
          </div>
        </div>

        <div class="ms-form-grid--2-1">
          <div>
            <label for="tenEmail" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Manager Email *</label>
            <input id="tenEmail" type="email" class="ms-input" value="${escapeHTML(existing?.primary_email || '')}" placeholder="manager@store.com" required>
            <div class="ms-field-error" id="tenEmailErr"></div>
          </div>
          <div>
            <label for="tenRent" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Monthly Rent (${escapeHTML(currencyLabel)}) *</label>
            <input id="tenRent" type="number" min="100" step="50" class="ms-input" value="${existing?.monthlyRent ?? ''}" placeholder="7500" required>
            <div class="ms-field-error" id="tenRentErr"></div>
          </div>
        </div>

        <div class="ms-form-grid">
          <div>
            <label for="tenLeaseStart" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Lease Start Date *</label>
            <input id="tenLeaseStart" type="date" class="ms-input" value="${escapeHTML(existing?.lease_start_date ? String(existing.lease_start_date).slice(0, 10) : '')}" required>
            <div class="ms-field-error" id="tenLeaseStartErr"></div>
          </div>
          <div>
            <label for="tenLeaseEnd" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Lease End Date *</label>
            <input id="tenLeaseEnd" type="date" class="ms-input" value="${escapeHTML(existing?.lease_end_date ? String(existing.lease_end_date).slice(0, 10) : '')}" required>
            <div class="ms-field-error" id="tenLeaseEndErr"></div>
          </div>
        </div>

        <div id="tenModalErrBox" class="ms-error-banner" role="alert" style="display:none;margin:0;">
          <span id="tenModalErrText" style="font-size:0.84rem;font-weight:600;"></span>
        </div>
      </form>
    `,
    footerHtml: `
      ${renderButton({ id: 'tenCancelBtn', label: 'Cancel', variant: 'outline', size: 'sm', arrow: false })}
      ${renderButton({ id: 'tenSaveBtn', label: isEdit ? 'Save Changes' : 'Complete Onboarding', variant: 'orange', size: 'sm' })}
    `,
    onMount: (root) => {
      root.querySelector('#tenCancelBtn')?.addEventListener('click', closeModal);
      root.querySelector('#tenSaveBtn')?.addEventListener('click', () => {
        const nameVal = root.querySelector('#tenStoreName')?.value.trim() || '';
        const storeIdVal = root.querySelector('#tenStoreId')?.value.trim().toUpperCase() || '';
        const mallVal = root.querySelector('#tenMall')?.value || defaultMall;
        const floorVal = root.querySelector('#tenFloor')?.value || 'Ground';
        const unitVal = root.querySelector('#tenUnit')?.value.trim() || '';
        const catVal = root.querySelector('#tenCategory')?.value || 'Fashion';
        const rentStatusVal = root.querySelector('#tenRentStatus')?.value || 'Paid';
        const posVal = root.querySelector('#tenPosStatus')?.value || 'online';
        const mgrVal = root.querySelector('#tenManager')?.value.trim() || '';
        const phoneVal = root.querySelector('#tenPhone')?.value.trim() || '';
        const emailVal = root.querySelector('#tenEmail')?.value.trim() || '';
        const rentNum = parseNullableNumber(root.querySelector('#tenRent')?.value);
        const startVal = root.querySelector('#tenLeaseStart')?.value || '';
        const endVal = root.querySelector('#tenLeaseEnd')?.value || '';

        let valid = true;
        const setErr = (id, msg) => {
          const el = root.querySelector(id);
          if (el) el.textContent = msg;
          if (msg) valid = false;
        };

        setErr('#tenStoreNameErr', nameVal.length < 2 ? 'Store name required (min 2 chars)' : '');
        setErr('#tenStoreIdErr', !storeIdVal ? 'Store ID required' : '');
        setErr('#tenUnitErr', !unitVal ? 'Unit number required' : '');
        setErr('#tenManagerErr', mgrVal.length < 2 ? 'Manager name required' : '');
        setErr('#tenPhoneErr', !/^[\d\s\+\-\(\)]{7,20}$/.test(phoneVal) ? 'Enter a valid phone number' : '');
        setErr('#tenEmailErr', !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal) ? 'Enter a valid email address' : '');
        setErr('#tenRentErr', rentNum === null || rentNum < 100 ? 'Minimum rent is 100' : '');
        setErr('#tenLeaseStartErr', !startVal ? 'Start date required' : '');
        setErr('#tenLeaseEndErr', !endVal ? 'End date required' : (startVal && endVal <= startVal ? 'End date must be after start date' : ''));

        if (!valid) return;

        const btn = root.querySelector('#tenSaveBtn');
        const errBox = root.querySelector('#tenModalErrBox');
        const errTxt = root.querySelector('#tenModalErrText');
        if (errBox) errBox.style.display = 'none';

        withButtonFeedback(btn, async () => {
          try {
            const payload = {
              store_name: nameVal,
              floor: floorVal,
              unit_number: unitVal,
              brand_category: catVal,
              rent_payment_status: rentStatusVal,
              pos_status: posVal,
              last_sync_at: posVal === 'online' ? new Date().toISOString() : existing?.last_sync_at,
              primary_contact_name: mgrVal,
              primary_phone: phoneVal,
              primary_email: emailVal,
              lease_start_date: startVal,
              lease_end_date: endVal,
              monthly_mg_rent_inr: rentNum,
            };

            if (isEdit) {
              await updateTenant(existing.id, payload);
              ToastProvider.success(`Updated tenant store "${nameVal}"`);
            } else {
              await onboardTenant({ ...payload, mall_id: mallVal, store_id: storeIdVal });
              ToastProvider.success(`Onboarded tenant store "${nameVal}"`);
            }
            closeModal();
            if (typeof onDone === 'function') onDone();
            else refreshTenantsView();
          } catch (err) {
            if (errTxt) errTxt.textContent = err?.message || 'Unable to save tenant.';
            if (errBox) errBox.style.display = 'flex';
            throw err;
          }
        }, { loadingText: 'Saving...', successText: 'Saved', errorText: 'Failed' });
      });
    },
  });
}

async function openTenantDetailDrawer(store, onRefresh) {
  const canManage = can(MallState.role, 'tenants.manage');

  openDrawer({
    id: `tenant-${store.storeId}`,
    title: displayText(store.name),
    kicker: `${displayText(store.floor)} · ${displayText(store.unit)} · ${displayText(store.category)}`,
    bodyHtml: `
      <div class="p1-stack">
        <div class="ms-card" style="padding:14px;">
          <span class="type-kicker">1. Store Management &amp; Contact</span>
          <strong style="display:block;font-size:1rem;margin-top:6px;">${escapeHTML(displayText(store.manager))}</strong>
          <div style="display:flex;gap:12px;flex-wrap:wrap;margin-top:8px;font-size:0.84rem;">
            <span>Phone: ${store.phone ? `<a href="tel:${escapeHTML(store.phone)}" style="color:var(--brand-accent-text);font-weight:600;">${escapeHTML(store.phone)}</a>` : '-'}</span>
            <span>Email: ${store.email ? `<a href="mailto:${escapeHTML(store.email)}" style="color:var(--brand-accent-text);font-weight:600;">${escapeHTML(store.email)}</a>` : '-'}</span>
          </div>
        </div>

        <div class="ms-card" style="padding:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <span class="type-kicker">2. Lease &amp; Billing</span>
            ${getRentPill(store.rentStatus)}
          </div>
          <div class="ms-form-grid" style="margin-top:10px;">
            <div>
              <span class="ms-dt__subline">Lease Term</span>
              <strong style="display:block;font-size:0.85rem;">${escapeHTML(formatConsistentDate(store.leaseStart))} – ${escapeHTML(formatConsistentDate(store.leaseEnd))}</strong>
            </div>
            <div>
              <span class="ms-dt__subline">Monthly Base Rent</span>
              <strong style="display:block;font-size:0.95rem;">${escapeHTML(formatNullableCurrency(store.monthlyRent, MallState.currency))}</strong>
            </div>
          </div>
        </div>

        <div class="ms-card" style="padding:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="type-kicker">3. Hardware, Stock &amp; Live Store Health</span>
            <span class="ms-status ${store.isActive !== false ? 'ms-status--healthy' : 'ms-status--neutral'}">
              ${store.isActive !== false ? 'Active Unit' : 'Deactivated'}
            </span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-top:10px;">
            <div>
              <span class="ms-dt__subline">SKU Count</span>
              <strong style="display:block;font-size:0.95rem;">${escapeHTML(formatNullableNumber(store.skuCount))}</strong>
            </div>
            <div>
              <span class="ms-dt__subline">Units in Stock</span>
              <strong style="display:block;font-size:0.95rem;">${escapeHTML(formatNullableNumber(store.unitsInStock))}</strong>
            </div>
            <div>
              <span class="ms-dt__subline">Low Stock SKUs</span>
              <strong style="display:block;font-size:0.95rem;color:${(store.lowStockSkuCount || 0) > 0 ? 'var(--status-critical)' : 'inherit'};">${escapeHTML(formatNullableNumber(store.lowStockSkuCount))}</strong>
            </div>
            <div>
              <span class="ms-dt__subline">Open POs</span>
              <strong style="display:block;font-size:0.95rem;">${escapeHTML(formatNullableNumber(store.openPoCount))}</strong>
            </div>
          </div>
          <div style="margin-top:10px;display:flex;justify-content:space-between;align-items:center;gap:10px;padding-top:10px;border-top:1px solid var(--border);">
            ${getPosPill(store.posHealth)}
            <span class="ms-dt__subline">Stock Health: <strong>${store.stockHealth !== null ? `${store.stockHealth}%` : '-'}</strong> &middot; Heartbeat: <strong>${escapeHTML(store.posHealth?.heartbeatText || '-')}</strong></span>
          </div>
        </div>

        <div class="ms-card" style="padding:14px;" id="tenantDrawerSalesBox">
          <span class="type-kicker">4. Live Store Sales Performance</span>
          <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:8px;">
            <div>
              <span class="ms-dt__subline">Sales Today</span>
              <strong style="display:block;font-size:0.95rem;">${escapeHTML(formatNullableCurrency(store.salesTodayInr, MallState.currency, { allowZero: true }))}</strong>
            </div>
            <div>
              <span class="ms-dt__subline">Last 7 Days</span>
              <strong style="display:block;font-size:0.95rem;">${escapeHTML(formatNullableCurrency(store.sales7dInr, MallState.currency, { allowZero: true }))}</strong>
            </div>
            <div>
              <span class="ms-dt__subline">MTD Sales</span>
              <strong style="display:block;font-size:0.95rem;">${escapeHTML(formatNullableCurrency(store.salesMtdInr, MallState.currency, { allowZero: true }))}</strong>
            </div>
          </div>
        </div>

        <div class="ms-card" style="padding:14px;" id="tenantDrawerStockBox">
          <span class="type-kicker">5. Store Inventory Alerts (Top 5)</span>
          <p class="ms-dt__subline" style="margin-top:6px;">Loading low-stock SKUs from Supabase...</p>
        </div>
      </div>
    `,
    footerHtml: `
      ${canManage ? renderButton({ id: 'tenDrawerDeleteBtn', label: 'Delete Store', variant: 'outline', size: 'sm', arrow: false }) : ''}
      ${canManage ? renderButton({ id: 'tenDrawerLifecycleBtn', label: store.isActive !== false ? 'Deactivate' : 'Reactivate', variant: 'outline', size: 'sm', arrow: false }) : ''}
      ${canManage ? renderButton({ id: 'tenDrawerToggleRentBtn', label: store.rentStatus === 'Overdue' ? 'Mark Rent Paid' : 'Mark Rent Overdue', variant: 'outline', size: 'sm', arrow: false }) : ''}
      ${canManage ? renderButton({ id: 'tenDrawerEditBtn', label: 'Edit Tenant', variant: 'outline', size: 'sm', arrow: false }) : ''}
      ${renderButton({ id: 'tenDrawerCloseBtn', label: 'Close', variant: 'orange', size: 'sm', arrow: false })}
    `,
    onMount: async (root) => {
      root.querySelector('#tenDrawerCloseBtn')?.addEventListener('click', closeDrawer);
      root.querySelector('#tenDrawerEditBtn')?.addEventListener('click', () => {
        closeDrawer();
        openOnboardTenantModal(store, onRefresh);
      });
      root.querySelector('#tenDrawerToggleRentBtn')?.addEventListener('click', async (e) => {
        const nextRent = store.rentStatus === 'Overdue' ? 'Paid' : 'Overdue';
        await withButtonFeedback(e.currentTarget, async () => {
          await updateTenant(store.id, { rent_payment_status: nextRent });
          ToastProvider.success(`Updated ${store.name} rent status to ${nextRent}`);
          closeDrawer();
          onRefresh();
        }, { loadingText: 'Saving...', successText: 'Updated' });
      });

      root.querySelector('#tenDrawerLifecycleBtn')?.addEventListener('click', async (e) => {
        const action = store.isActive !== false ? 'deactivate' : 'reactivate';
        await withButtonFeedback(e.currentTarget, async () => {
          await manageTenantLifecycle(store.mall_id || store.mallId, store.storeId, action);
          ToastProvider.info(`${store.name} ${action === 'deactivate' ? 'deactivated (inventory & sales preserved)' : 'reactivated'}`);
          closeDrawer();
          onRefresh();
        }, { loadingText: 'Saving...', successText: 'Done' });
      });

      root.querySelector('#tenDrawerDeleteBtn')?.addEventListener('click', async (e) => {
        await withButtonFeedback(e.currentTarget, async () => {
          try {
            await manageTenantLifecycle(store.mall_id || store.mallId, store.storeId, 'check_delete');
            ToastProvider.info('No linked records found — deactivate instead or remove from SQL Admin if no longer needed.');
          } catch (err) {
            ToastProvider.warning(err?.message || 'Cannot delete tenant with linked inventory or sales. Use Deactivate instead.');
          }
        }, { loadingText: 'Checking...', successText: 'Checked' });
      });

      const salesBox = root.querySelector('#tenantDrawerSalesBox');
      const stockBox = root.querySelector('#tenantDrawerStockBox');

      try {
        const [salesRows, invRes] = await Promise.all([
          fetchSalesByDateRange(store.mall_id || MallState.selectedMall, null, null),
          fetchInventoryPage({
            mallId: store.mall_id || MallState.selectedMall,
            page: 1,
            pageSize: 5,
            storeId: store.storeId,
            lowStockOnly: true,
            sortKey: 'stock',
            sortDir: 'asc',
          }),
        ]);

        const storeSales = (salesRows || []).filter((r) => r.store_id === store.storeId && String(r.submission_status || '').toLowerCase() !== 'missing');
        const totalRev = storeSales.reduce((s, r) => s + (parseNullableNumber(r.gross_sales_inr) || 0), 0);
        const totalUnits = storeSales.reduce((s, r) => s + (parseNullableNumber(r.units_sold) || 0), 0);

        if (salesBox && store.salesTodayInr === null) {
          salesBox.innerHTML = `
            <span class="type-kicker">4. Recorded Store Sales (${storeSales.length} days)</span>
            <div class="ms-form-grid" style="margin-top:8px;">
              <div>
                <span class="ms-dt__subline">Total Gross Sales</span>
                <strong style="display:block;font-size:1rem;">${escapeHTML(storeSales.length ? formatNullableCurrency(totalRev, MallState.currency, { allowZero: true }) : '-')}</strong>
              </div>
              <div>
                <span class="ms-dt__subline">Units Sold</span>
                <strong style="display:block;font-size:1rem;">${escapeHTML(storeSales.length ? formatNullableNumber(totalUnits) : '-')}</strong>
              </div>
            </div>
          `;
        }

        const skus = (invRes?.rows || []).slice(0, 5);
        if (stockBox) {
          stockBox.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <span class="type-kicker">5. Priority Low-Stock SKUs (Top 5)</span>
              <button type="button" id="tenGoInventoryBtn" class="ms-dt__action-btn ms-dt__action-btn--accent">Filter in Inventory</button>
            </div>
            ${skus.length === 0
              ? `<p class="ms-dt__subline" style="margin-top:8px;">No urgent low-stock alerts for ${escapeHTML(store.name)}.</p>`
              : `<div class="p1-stack" style="gap:8px;margin-top:10px;">
                  ${skus.map((item) => `
                    <div style="display:flex;justify-content:space-between;gap:8px;font-size:0.82rem;padding-top:6px;border-top:1px solid var(--border);">
                      <div>
                        <strong>${escapeHTML(displayText(item.name))}</strong>
                        <div class="ms-dt__subline">${escapeHTML(displayText(item.sku))}</div>
                      </div>
                      <span style="font-variant-numeric:tabular-nums;"><strong>${escapeHTML(formatNullableNumber(item.stock))}</strong> / ${escapeHTML(formatNullableNumber(item.minBuffer))}</span>
                    </div>
                  `).join('')}
                </div>`}
          `;
          stockBox.querySelector('#tenGoInventoryBtn')?.addEventListener('click', () => {
            closeDrawer();
            navigate(`${ROUTES.inventory.path}?store=${encodeURIComponent(store.storeId)}`);
          });
        }
      } catch {
        if (stockBox) stockBox.innerHTML = '<span class="type-kicker">5. Priority Low-Stock SKUs</span><p class="ms-dt__subline">Unable to load inventory alerts.</p>';
      }
    },
  });
}

function renderTenantCardHtml(row, canManage) {
  const k = row.storeId;
  return `
    <div class="ms-tenant-card" data-row-key="${escapeHTML(k)}" data-card-clickable="true" tabindex="0" style="${row.isActive === false ? 'opacity:0.65;' : ''}">
      <div class="ms-tenant-card__top">
        <div>
          <strong style="display:block;font-size:0.98rem;">${escapeHTML(displayText(row.name))}</strong>
          <span class="ms-dt__subline">${escapeHTML(displayText(row.floor))} &middot; ${escapeHTML(displayText(row.unit))}</span>
        </div>
        <span class="ms-dt__batch">${escapeHTML(displayText(row.category))}</span>
      </div>

      <div class="ms-tenant-card__metrics">
        <div>
          <span class="ms-dt__subline">SKUs / Low</span>
          <strong style="display:block;font-size:0.84rem;">${escapeHTML(formatNullableNumber(row.skuCount))} / ${escapeHTML(formatNullableNumber(row.lowStockSkuCount))}</strong>
        </div>
        <div>
          <span class="ms-dt__subline">Sales Today / 7d</span>
          <strong style="display:block;font-size:0.84rem;">${escapeHTML(formatNullableCurrency(row.salesTodayInr, MallState.currency, { allowZero: true }))}</strong>
        </div>
        <div>
          <span class="ms-dt__subline">Rent &middot; Open POs</span>
          <div style="margin-top:4px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;">${getRentPill(row.rentStatus)} <span class="ms-dt__subline">${row.openPoCount ?? 0} PO</span></div>
        </div>
        <div>
          <span class="ms-dt__subline">POS &middot; Stock Health</span>
          <div style="margin-top:4px;">${getPosPill(row.posHealth)}</div>
        </div>
      </div>

      <div class="ms-tenant-card__foot">
        <span>${escapeHTML(row.stockHealth !== null ? `${row.stockHealth}% health` : '-')} &middot; ${escapeHTML(formatNullableNumber(row.unitsInStock))} units</span>
        <div class="ms-dt__btn-row">
          <button type="button" class="ms-dt__action-btn" data-row-action="details" data-row-key="${escapeHTML(k)}">Details</button>
          ${canManage ? `<button type="button" class="ms-dt__action-btn" data-row-action="edit" data-row-key="${escapeHTML(k)}">Edit</button>` : ''}
        </div>
      </div>
    </div>
  `;
}

export function exportTenantsSnapshot(format = 'csv') {
  if (!lastLoadedRows.length) {
    ToastProvider.warning('No tenant stores on this page to export.');
    return;
  }
  const cfg = {
    filename: 'megastore-tenants',
    moduleKey: 'tenants',
    moduleTitle: 'Tenant Stores Directory',
    scopeLabel: 'Current Page',
    mallLabel: MallState.selectedMall,
    includeTotals: MallState.exportIncludeTotals,
    data: lastLoadedRows,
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
  };

  if (format === 'xlsx') exportToExcel(cfg);
  else if (format === 'pdf') exportToPDF(cfg);
  else exportToCSV(cfg);
  ToastProvider.success(`Tenants ${format.toUpperCase()} exported`);
}

function renderUnmatchedBanner(unmatchedEl, canManage, onResolved) {
  if (!unmatchedEl) return;
  const pending = MallState.unmatchedImports || [];
  if (!pending.length) {
    unmatchedEl.innerHTML = '';
    return;
  }

  unmatchedEl.innerHTML = `
    <div class="ms-card p1-stack" style="margin-bottom:16px;border-left:4px solid var(--orange);">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <div>
          <span class="type-kicker">CSV Import Integrity &middot; Unknown store_id Detected</span>
          <h3 style="font-size:1rem;text-transform:uppercase;margin-top:4px;">Unmatched Stores (${pending.length})</h3>
        </div>
        <span class="ms-status ms-status--low">Action Needed</span>
      </div>
      <div class="ms-table-wrap">
        <table class="ms-table">
          <thead>
            <tr>
              <th scope="col">Store ID</th>
              <th scope="col">Mall</th>
              <th scope="col">Source Dataset</th>
              <th scope="col" class="ms-dt__num">Pending Rows</th>
              <th scope="col" class="ms-dt__actions-cell">Action</th>
            </tr>
          </thead>
          <tbody>
            ${pending.map((g, idx) => `
              <tr>
                <td><span class="ms-dt__sku">${escapeHTML(g.store_id)}</span> <span class="ms-dt__subline">${escapeHTML(g.store_name || '')}</span></td>
                <td>${escapeHTML(g.mall_id)}</td>
                <td><code>${escapeHTML(g.table)}</code></td>
                <td class="ms-dt__num"><strong>${g.rows.length}</strong></td>
                <td class="ms-dt__actions-cell">
                  ${canManage
                    ? `<button type="button" class="ms-dt__action-btn ms-dt__action-btn--accent" data-create-unmatched-idx="${idx}">Create Tenant &amp; Import</button>`
                    : `<span class="ms-dt__subline">Manager required</span>`}
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  unmatchedEl.querySelectorAll('[data-create-unmatched-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const grp = pending[Number(btn.getAttribute('data-create-unmatched-idx'))];
      if (!grp) return;
      const gKey = `${grp.dataset}::${grp.id}`;
      openOnboardTenantModal(
        {
          isNewDraft: true,
          mall_id: grp.mall_id,
          store_id: grp.store_id,
          store_name: grp.store_name === grp.store_id ? '' : grp.store_name,
        },
        async () => {
          try {
            const res = await replayUnmatchedImportGroup(gKey);
            if (res?.upsertedCount) {
              ToastProvider.success(`Imported ${res.upsertedCount} pending ${grp.dataset} row(s) for ${grp.store_id}`);
            }
          } catch (err) {
            ToastProvider.error(err?.message || 'Tenant created, but replay failed.');
          }
          if (typeof onResolved === 'function') onResolved();
        }
      );
    });
  });
}

export async function renderTenantsView(workspaceEl) {
  if (!workspaceEl) return;

  workspaceEl.innerHTML = `
    <div class="ms-view-enter">
      <div class="ms-kpi-strip" id="tenantsKpiStrip"></div>
      <div id="tenantsUnmatchedMount"></div>
      <div id="tenantsTableMount"></div>
    </div>
  `;

  const stripEl = workspaceEl.querySelector('#tenantsKpiStrip');
  const unmatchedEl = workspaceEl.querySelector('#tenantsUnmatchedMount');
  const mountEl = workspaceEl.querySelector('#tenantsTableMount');
  const canUpload = can(MallState.role, 'dataset.upload');
  const canManage = can(MallState.role, 'tenants.manage');
  const initialMode = getPersistedViewMode();

  const refreshAll = () => {
    renderSummaryStrip(stripEl, activeTable);
    renderUnmatchedBanner(unmatchedEl, canManage, refreshAll);
    activeTable?.refresh();
    fetchDashboardLiveKpis().catch(() => {});
  };

  const loadPage = async (queryState) => {
    if (!mountEl.isConnected) return;
    activeTable.setData({ loading: true, error: null });
    try {
      const res = await fetchTenantsPage({
        mallId: MallState.selectedMall,
        page: queryState.page,
        pageSize: queryState.pageSize,
        search: queryState.search,
        floor: queryState.filters?.floor || 'all',
        category: queryState.filters?.category || 'all',
        status: queryState.filters?.status || 'all',
        sortKey: queryState.sortKey || 'store',
        sortDir: queryState.sortDir || 'asc',
      });
      if (!mountEl.isConnected) return;
      clearModuleStale('tenants');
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
        error: err?.message || 'Unable to load tenant stores from Supabase.',
      });
    }
  };

  activeTable = createDataTable(mountEl, {
    id: 'tenantsDataTable',
    caption: 'Mall tenant stores directory with lease and POS telemetry',
    unitLabel: 'stores',
    rowKey: (row) => row.storeId,
    stickyFirstCol: true,
    viewMode: initialMode === 'grid' ? 'cards' : 'table',
    renderCard: (row) => renderTenantCardHtml(row, canManage),
    viewSwitch: {
      value: initialMode,
      onChange: (nextMode) => saveViewMode(nextMode),
    },
    pageSizeOptions: [10, 25, 50],
    initialState: { page: 1, pageSize: 10, sortKey: 'store', sortDir: 'asc' },
    toolbar: {
      search: {
        placeholder: 'Search store name, unit, floor, category, or manager...',
        label: 'Search tenants',
      },
      selects: [
        { id: 'floor', label: 'Filter by floor', value: 'all', options: [{ value: 'all', label: 'All Floors' }] },
        { id: 'category', label: 'Filter by category', value: 'all', options: [{ value: 'all', label: 'All Categories' }] },
        { id: 'status', label: 'Filter by status', value: 'all', options: STATUS_OPTIONS },
      ],
      actions: canUpload
        ? [{ id: 'import-tenants', label: 'Import Tenants CSV', onClick: () => openCsvImporterModal('tenants', refreshAll) }]
        : [],
    },
    emptyState: {
      title: 'No Tenant Stores Found',
      message: canUpload
        ? 'No stores matched your active filters, or tenants_v2 is empty. Import your Tenants CSV or click Onboard Tenant.'
        : 'No tenant stores matched your active filters.',
      actionLabel: canManage ? 'Onboard Tenant' : '',
      onAction: canManage ? () => openOnboardTenantModal(null, refreshAll) : null,
    },
    columns: [
      {
        key: 'store',
        label: 'Store',
        sortable: true,
        minWidth: '185px',
        render: (row) => `
          <div>
            <div class="ms-dt__primary-title">${escapeHTML(displayText(row.name))}</div>
            <div class="ms-dt__subline">${escapeHTML(displayText(row.unit))}</div>
          </div>
        `,
      },
      {
        key: 'floor',
        label: 'Floor',
        sortable: true,
        minWidth: '95px',
        render: (row) => `<span>${escapeHTML(displayText(row.floor))}</span>`,
      },
      {
        key: 'category',
        label: 'Category',
        sortable: true,
        minWidth: '110px',
        render: (row) => `<span class="ms-dt__batch">${escapeHTML(displayText(row.category))}</span>`,
      },
      {
        key: 'manager',
        label: 'Manager',
        sortable: true,
        minWidth: '170px',
        render: (row) => `
          <div>
            <span>${escapeHTML(displayText(row.manager))}</span>
            ${row.email || row.phone ? `<div class="ms-dt__subline">${escapeHTML(displayText(row.email || row.phone))}</div>` : ''}
          </div>
        `,
      },
      {
        key: 'leaseEnd',
        label: 'Lease End',
        sortable: true,
        minWidth: '130px',
        render: (row) => `
          <div>
            <span>${escapeHTML(formatConsistentDate(row.leaseEnd))}</span>
            ${row.expiringSoon ? '<div class="ms-dt__subline" style="color:var(--status-low);font-weight:700;">Expiring (&le;90d)</div>' : ''}
          </div>
        `,
      },
      {
        key: 'rentStatus',
        label: 'Rent Status',
        sortable: true,
        minWidth: '135px',
        render: (row) => `
          <div>
            ${getRentPill(row.rentStatus)}
            ${row.monthlyRent !== null && row.monthlyRent > 0 ? `<div class="ms-dt__subline">${escapeHTML(formatNullableCurrency(row.monthlyRent, MallState.currency))}</div>` : ''}
          </div>
        `,
      },
      {
        key: 'posStatus',
        label: 'POS Status',
        sortable: true,
        minWidth: '140px',
        render: (row) => getPosPill(row.posHealth),
      },
      {
        key: 'actions',
        label: 'Actions',
        align: 'right',
        minWidth: '195px',
        tdClass: 'ms-dt__actions-cell',
        render: (row) => {
          const k = row.storeId;
          return `
            <div class="ms-dt__btn-row">
              <button type="button" class="ms-dt__action-btn" data-row-action="details" data-row-key="${escapeHTML(k)}">Details</button>
              ${canManage ? `
                <button type="button" class="ms-dt__action-btn" data-row-action="edit" data-row-key="${escapeHTML(k)}">Edit</button>
                <button type="button" class="ms-dt__action-btn" data-row-action="toggle-rent" data-row-key="${escapeHTML(k)}">
                  ${row.rentStatus === 'Overdue' ? 'Paid' : 'Overdue'}
                </button>
              ` : ''}
            </div>
          `;
        },
      },
    ],
    onQueryChange: loadPage,
    onRetry: refreshAll,
    onRowClick: (row) => openTenantDetailDrawer(row, refreshAll),
    onRowAction: async (action, row, btn) => {
      if (action === 'details') {
        openTenantDetailDrawer(row, refreshAll);
      } else if (action === 'edit') {
        openOnboardTenantModal(row, refreshAll);
      } else if (action === 'toggle-rent') {
        const nextRent = row.rentStatus === 'Overdue' ? 'Paid' : 'Overdue';
        await withButtonFeedback(btn, async () => {
          await updateTenant(row.id, { rent_payment_status: nextRent });
          ToastProvider.success(`Updated ${row.name} rent status to ${nextRent}`);
          refreshAll();
        }, { loadingText: '...', successText: 'Saved' });
      }
    },
  });

  renderSummaryStrip(stripEl, activeTable);
  renderUnmatchedBanner(unmatchedEl, canManage, refreshAll);
  await loadPage(activeTable.getState());
}

export function refreshTenantsView() {
  const canManage = can(MallState.role, 'tenants.manage');
  renderSummaryStrip(document.getElementById('tenantsKpiStrip'), activeTable);
  renderUnmatchedBanner(document.getElementById('tenantsUnmatchedMount'), canManage, refreshTenantsView);
  activeTable?.refresh();
}
