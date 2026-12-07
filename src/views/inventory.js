/**
 * MEGASTORE — Inventory Management View (/inventory)
 * Server-paginated inventory_v2 DataTable, 7-state computed stock pills,
 * bulk restock RPC bar, Restock PO drawer, Add/Edit SKU modal, and Add Stock modal.
 */

import { MallState, getAccessibleMallOptions, getDefaultWritableMall } from '../core/state.js';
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
  bulkRestockSkus,
  computeInventoryStatus,
  createPurchaseOrder,
  createSku,
  fetchDashboardLiveKpis,
  fetchInventoryFacets,
  fetchInventoryPage,
  recordReturn,
  recordSale,
  updateSku,
} from '../services/api.js';
import { clearModuleStale } from '../core/state.js';

const VENDOR_OPTIONS = [
  { name: 'Inditex Global Logistics', note: 'Express Freight', leadDays: 3 },
  { name: 'Apple Retail Supply Ops', note: 'Direct Air', leadDays: 2 },
  { name: 'Nike Distribution Hub', note: 'Regional Hub', leadDays: 4 },
  { name: 'LVMH Luxury Supply', note: 'Secure Transit', leadDays: 3 },
  { name: 'H&M Supply Chain Services', note: 'Standard Road', leadDays: 3 },
  { name: 'Starbucks Supply Chain Logistics', note: 'Cold Chain', leadDays: 2 },
  { name: 'Megastore Express Delivery', note: 'Priority Intra-Mall', leadDays: 1 },
  { name: 'Global Consolidated Freight', note: 'Bulk Freight', leadDays: 5 },
];

const STATUS_FILTER_OPTIONS = [
  { value: 'all', label: 'All Statuses' },
  { value: 'Negative Stock', label: 'Negative Stock' },
  { value: 'Expired', label: 'Expired' },
  { value: 'Expiring Soon', label: 'Expiring Soon' },
  { value: 'Out of Stock', label: 'Out of Stock' },
  { value: 'Critical', label: 'Critical' },
  { value: 'Low Buffer', label: 'Low Buffer' },
  { value: 'Healthy', label: 'Healthy' },
];

const CATEGORY_PRESETS = ['Fashion', 'Electronics', 'Footwear', 'Cosmetics', 'Dining', 'Apparel', 'General'];

let activeTable = null;
let cachedFacets = { mallId: null, categories: [], stores: [] };
let lastLoadedRows = [];

function getStatusPillTone(tone) {
  if (tone === 'expired') return 'ms-status--expired';
  if (tone === 'negative') return 'ms-status--negative';
  if (tone === 'critical') return 'ms-status--critical';
  if (tone === 'low') return 'ms-status--low';
  if (tone === 'healthy') return 'ms-status--healthy';
  return 'ms-status--neutral';
}

function renderInventoryStatusPill(statusObj) {
  const label = statusObj?.label || 'Unknown';
  const cls = getStatusPillTone(statusObj?.tone);
  return `<span class="ms-status ${cls}">${escapeHTML(label)}</span>`;
}

async function ensureFacets(mallId, force = false) {
  if (!force && cachedFacets.mallId === mallId && (cachedFacets.categories.length || cachedFacets.stores.length)) {
    return cachedFacets;
  }
  try {
    const facets = await fetchInventoryFacets(mallId);
    cachedFacets = { mallId, ...facets };
  } catch {
    cachedFacets = { mallId, categories: [], stores: [] };
  }
  return cachedFacets;
}

export function openAddSkuModal(existing = null) {
  const isEdit = Boolean(existing);
  const perm = isEdit ? 'inventory.edit' : 'inventory.create';
  if (!can(MallState.role, perm)) {
    ToastProvider.warning(`Permission denied: role "${MallState.role}" cannot ${isEdit ? 'edit' : 'add'} SKUs.`);
    return;
  }

  const stores = cachedFacets.stores.length ? cachedFacets.stores : (MallState.tenants || []);
  const categories = Array.from(new Set([...CATEGORY_PRESETS, ...cachedFacets.categories])).sort();
  const accessibleMalls = getAccessibleMallOptions(false);
  const defaultMall = existing?.mall_id || getDefaultWritableMall(MallState.selectedMall);
  const mallSelectList = existing?.mall_id && !accessibleMalls.some((m) => m.id === existing.mall_id)
    ? [{ id: existing.mall_id, label: existing.mall_id }, ...accessibleMalls]
    : accessibleMalls;
  const currencyLabel = MallState.currency === 'INR' ? 'INR (₹)' : 'USD ($)';

  const storeOptionsHtml = stores.length
    ? stores.map((s) => {
      const sid = s.store_id || s.storeId;
      const sname = s.store_name || s.name || sid;
      const selected = existing?.store_id === sid ? 'selected' : '';
      return `<option value="${escapeHTML(sid)}" data-store-name="${escapeHTML(sname)}" ${selected}>${escapeHTML(sname)} (${escapeHTML(sid)})</option>`;
    }).join('')
    : `<option value="${escapeHTML(existing?.store_id || 'STR-001')}">${escapeHTML(existing?.store_name || existing?.store_id || 'STR-001')}</option>`;

  openModal({
    title: isEdit ? `Edit SKU · ${existing.sku}` : 'Add SKU Product',
    width: '640px',
    bodyHtml: `
      <form id="skuModalForm" class="p1-stack" novalidate>
        <div class="ms-form-grid">
          <div>
            <label for="skuProdName" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Product Name *</label>
            <input id="skuProdName" type="text" class="ms-input" value="${escapeHTML(existing?.product_name || '')}" placeholder="e.g. Slim Fit Denim Jacket" required>
            <div class="ms-field-error" id="skuProdNameErr"></div>
          </div>
          <div>
            <label for="skuCodeInput" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">SKU Code *</label>
            <input id="skuCodeInput" type="text" class="ms-input" value="${escapeHTML(existing?.sku_id || '')}" placeholder="e.g. SKU-APP-104" ${isEdit ? 'readonly' : 'required'}>
            <div class="ms-field-error" id="skuCodeErr"></div>
          </div>
        </div>

        <div class="ms-form-grid">
          <div>
            <label for="skuMallSelect" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Mall Property *</label>
            <select id="skuMallSelect" class="ms-select" ${isEdit ? 'disabled' : ''}>
              ${mallSelectList.map((m) => `
                <option value="${escapeHTML(m.id)}" ${m.id === defaultMall ? 'selected' : ''}>${escapeHTML(m.label)}</option>
              `).join('')}
            </select>
          </div>
          <div>
            <label for="skuStoreSelect" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Tenant Store *</label>
            ${stores.length
        ? `<select id="skuStoreSelect" class="ms-select" ${isEdit ? 'disabled' : ''}>${storeOptionsHtml}</select>`
        : `<input id="skuStoreManual" type="text" class="ms-input" value="${escapeHTML(existing?.store_id || '')}" placeholder="e.g. STR-001 (Store ID)" ${isEdit ? 'readonly' : 'required'}>`}
          </div>
        </div>

        <div class="ms-form-grid">
          <div>
            <label for="skuCatSelect" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Category *</label>
            <select id="skuCatSelect" class="ms-select">
              ${categories.map((c) => `
                <option value="${escapeHTML(c)}" ${existing?.category === c ? 'selected' : ''}>${escapeHTML(c)}</option>
              `).join('')}
            </select>
          </div>
          <div>
            <label for="skuBatchInput" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Batch / Lot Code</label>
            <input id="skuBatchInput" type="text" class="ms-input" value="${escapeHTML(existing?.batch_lot_number || '')}" placeholder="Optional e.g. LOT-24B">
          </div>
        </div>

        <div class="ms-form-grid" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr));">
          <div>
            <label for="skuStockInput" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Stock Qty *</label>
            <input id="skuStockInput" type="number" step="1" class="ms-input" value="${existing?.stock ?? ''}" placeholder="50" required>
            <div class="ms-field-error" id="skuStockErr"></div>
          </div>
          <div>
            <label for="skuBufferInput" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Min Buffer *</label>
            <input id="skuBufferInput" type="number" min="0" step="1" class="ms-input" value="${existing?.minBuffer ?? 10}" placeholder="10" required>
            <div class="ms-field-error" id="skuBufferErr"></div>
          </div>
          <div>
            <label for="skuPriceInput" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Unit Price (${escapeHTML(currencyLabel)})</label>
            <input id="skuPriceInput" type="number" min="0" step="0.01" class="ms-input" value="${existing?.price ?? ''}" placeholder="e.g. 1499.00">
          </div>
          <div>
            <label for="skuExpiryInput" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Expiry Date</label>
            <input id="skuExpiryInput" type="date" class="ms-input" value="${escapeHTML(existing?.expiry_date ? String(existing.expiry_date).slice(0, 10) : '')}">
          </div>
        </div>

        <div id="skuModalErrBox" class="ms-error-banner" role="alert" style="display:none;margin:0;">
          <span id="skuModalErrText" style="font-size:0.84rem;font-weight:600;"></span>
        </div>
      </form>
    `,
    footerHtml: `
      ${renderButton({ id: 'skuModalCancelBtn', label: 'Cancel', variant: 'outline', size: 'sm', arrow: false })}
      ${renderButton({ id: 'skuModalSaveBtn', label: isEdit ? 'Save SKU' : 'Create SKU', variant: 'orange', size: 'sm' })}
    `,
    onMount: (root) => {
      root.querySelector('#skuModalCancelBtn')?.addEventListener('click', closeModal);
      root.querySelector('#skuModalSaveBtn')?.addEventListener('click', () => {
        const nameVal = root.querySelector('#skuProdName')?.value.trim() || '';
        const skuVal = root.querySelector('#skuCodeInput')?.value.trim().toUpperCase() || '';
        const mallVal = root.querySelector('#skuMallSelect')?.value || defaultMall;
        const storeSel = root.querySelector('#skuStoreSelect');
        const storeManual = root.querySelector('#skuStoreManual');
        const storeId = (storeSel ? storeSel.value : storeManual?.value.trim()) || 'STR-001';
        const storeName = storeSel?.selectedOptions?.[0]?.getAttribute('data-store-name') || existing?.store_name || storeId;
        const catVal = root.querySelector('#skuCatSelect')?.value || 'General';
        const batchVal = root.querySelector('#skuBatchInput')?.value.trim() || null;
        const qtyRaw = root.querySelector('#skuStockInput')?.value;
        const bufRaw = root.querySelector('#skuBufferInput')?.value;
        const priceRaw = root.querySelector('#skuPriceInput')?.value;
        const expVal = root.querySelector('#skuExpiryInput')?.value || null;

        let valid = true;
        const setErr = (id, msg) => {
          const el = root.querySelector(id);
          if (el) el.textContent = msg;
          if (msg) valid = false;
        };

        setErr('#skuProdNameErr', nameVal.length < 2 ? 'Product name required (min 2 chars)' : '');
        setErr('#skuCodeErr', !skuVal ? 'SKU code required' : '');

        const qtyNum = parseNullableNumber(qtyRaw);
        const bufNum = parseNullableNumber(bufRaw);
        setErr('#skuStockErr', qtyNum === null ? 'Enter valid stock integer' : '');
        setErr('#skuBufferErr', bufNum === null || bufNum < 0 ? 'Buffer must be 0 or greater' : '');

        if (!valid) return;

        const priceNum = parseNullableNumber(priceRaw);
        const saveBtn = root.querySelector('#skuModalSaveBtn');
        const errBox = root.querySelector('#skuModalErrBox');
        const errTxt = root.querySelector('#skuModalErrText');
        if (errBox) errBox.style.display = 'none';

        withButtonFeedback(saveBtn, async () => {
          try {
            if (isEdit) {
              const statusObj = computeInventoryStatus({
                qty_available: Math.round(qtyNum),
                reorder_point: Math.round(bufNum),
                expiry_date: expVal,
              });
              await updateSku(existing.mall_id, existing.inventory_id, {
                product_name: nameVal,
                category: catVal,
                batch_lot_number: batchVal,
                expiry_date: expVal,
                qty_available: Math.round(qtyNum),
                qty_on_hand: Math.round(qtyNum),
                reorder_point: Math.round(bufNum),
                safety_stock: Math.round(bufNum),
                selling_price_inr: priceNum,
                stock_status: statusObj.label,
              });
              ToastProvider.success(`Updated SKU ${existing.sku}`);
            } else {
              await createSku({
                mall_id: mallVal,
                inventory_id: `${storeId}_${skuVal}_${Date.now()}`,
                store_id: storeId,
                store_name: storeName,
                sku_id: skuVal,
                product_name: nameVal,
                category: catVal,
                batch_lot_number: batchVal,
                expiry_date: expVal,
                qty_on_hand: Math.round(qtyNum),
                qty_available: Math.round(qtyNum),
                reorder_point: Math.round(bufNum),
                safety_stock: Math.round(bufNum),
                selling_price_inr: priceNum,
              });
              ToastProvider.success(`Created SKU ${skuVal}`);
            }
            closeModal();
            cachedFacets.mallId = null;
            activeTable?.refresh();
          } catch (err) {
            if (errTxt) errTxt.textContent = err?.message || 'Unable to save SKU.';
            if (errBox) errBox.style.display = 'flex';
            throw err;
          }
        }, { loadingText: 'Saving...', successText: 'Saved', errorText: 'Failed' });
      });
    },
  });
}

function openAddStockModal(item) {
  if (!can(MallState.role, 'inventory.bulk_restock')) {
    ToastProvider.warning(`Permission denied: role "${MallState.role}" cannot directly adjust stock.`);
    return;
  }

  const curQty = parseNullableNumber(item.stock) ?? 0;
  const minBuf = parseNullableNumber(item.minBuffer) ?? 10;
  const suggested = Math.max(10, (minBuf * 3) - curQty);

  openModal({
    title: `Add Stock · ${item.sku}`,
    width: '440px',
    bodyHtml: `
      <div class="p1-stack">
        <div class="ms-card" style="padding:14px;">
          <div class="ms-dt__primary-title">${escapeHTML(displayText(item.name))}</div>
          <div class="ms-dt__subline">${escapeHTML(displayText(item.tenant))} &middot; Current Stock: <strong>${escapeHTML(formatNullableNumber(item.stock))}</strong></div>
        </div>

        <div>
          <label for="quickAddQtyInput" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Units to Add *</label>
          <input id="quickAddQtyInput" type="number" min="1" step="1" class="ms-input" value="${suggested}" required>
          <p class="ms-dt__subline">Atomically increments on-hand &amp; available stock via Supabase RPC.</p>
        </div>

        <div id="addStockErrBox" class="ms-error-banner" role="alert" style="display:none;margin:0;">
          <span id="addStockErrText" style="font-size:0.84rem;font-weight:600;"></span>
        </div>
      </div>
    `,
    footerHtml: `
      ${renderButton({ id: 'addStockCancelBtn', label: 'Cancel', variant: 'outline', size: 'sm', arrow: false })}
      ${renderButton({ id: 'addStockConfirmBtn', label: 'Add Units', variant: 'orange', size: 'sm' })}
    `,
    onMount: (root) => {
      root.querySelector('#addStockCancelBtn')?.addEventListener('click', closeModal);
      root.querySelector('#addStockConfirmBtn')?.addEventListener('click', () => {
        const addQty = Math.round(Number(root.querySelector('#quickAddQtyInput')?.value || 0));
        const btn = root.querySelector('#addStockConfirmBtn');
        const errBox = root.querySelector('#addStockErrBox');
        const errTxt = root.querySelector('#addStockErrText');

        if (!addQty || addQty < 1) {
          if (errTxt) errTxt.textContent = 'Enter a positive integer quantity (minimum 1).';
          if (errBox) errBox.style.display = 'flex';
          return;
        }

        if (errBox) errBox.style.display = 'none';
        withButtonFeedback(btn, async () => {
          try {
            await bulkRestockSkus(item.mall_id, [{ inventory_id: item.inventory_id, add_qty: addQty }]);
            ToastProvider.success(`Added +${addQty} units to ${item.sku}`);
            closeModal();
            activeTable?.refresh();
          } catch (err) {
            if (errTxt) errTxt.textContent = err?.message || 'Unable to add stock.';
            if (errBox) errBox.style.display = 'flex';
            throw err;
          }
        }, { loadingText: 'Updating...', successText: 'Updated', errorText: 'Failed' });
      });
    },
  });
}

function openRestockDrawer(item) {
  if (!can(MallState.role, 'po.create')) {
    ToastProvider.warning(`Permission denied: role "${MallState.role}" cannot create purchase orders.`);
    return;
  }

  const curStock = parseNullableNumber(item.stock) ?? 0;
  const minBuf = parseNullableNumber(item.minBuffer) ?? 10;
  const suggestedQty = Math.max(1, (minBuf * 3) - curStock);
  const unitPrice = parseNullableNumber(item.price);

  const tenantFirst = String(item.tenant || '').split(' ')[0].toLowerCase();
  const defaultVendorIdx = Math.max(
    0,
    VENDOR_OPTIONS.findIndex((v) => tenantFirst && v.name.toLowerCase().includes(tenantFirst))
  );

  openDrawer({
    id: `restock-${item.sku}`,
    title: `Restock ${displayText(item.name)}`,
    kicker: 'Automated Replenishment PO',
    bodyHtml: `
      <div class="p1-stack">
        <div class="ms-card" style="padding:16px;">
          <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start;">
            <div>
              <strong style="display:block;font-size:1rem;">${escapeHTML(displayText(item.name))}</strong>
              <div class="ms-dt__code-group" style="margin-top:6px;">
                <span class="ms-dt__sku">${escapeHTML(displayText(item.sku))}</span>
                ${item.batch ? `<span class="ms-dt__batch">${escapeHTML(item.batch)}</span>` : ''}
                <span class="ms-dt__subline">${escapeHTML(displayText(item.tenant))}</span>
              </div>
            </div>
            ${renderInventoryStatusPill(item.computedStatus)}
          </div>

          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:14px;padding-top:12px;border-top:1px solid var(--border);">
            <div>
              <span class="ms-dt__subline">Current Stock</span>
              <strong style="display:block;font-size:1rem;font-variant-numeric:tabular-nums;">${escapeHTML(formatNullableNumber(item.stock))}</strong>
            </div>
            <div>
              <span class="ms-dt__subline">Min Buffer</span>
              <strong style="display:block;font-size:1rem;font-variant-numeric:tabular-nums;">${escapeHTML(formatNullableNumber(item.minBuffer))}</strong>
            </div>
            <div>
              <span class="ms-dt__subline">Unit Price</span>
              <strong style="display:block;font-size:1rem;font-variant-numeric:tabular-nums;">${escapeHTML(formatNullableCurrency(unitPrice, MallState.currency))}</strong>
            </div>
          </div>
        </div>

        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <label for="restockQtyInput" style="font-size:0.8rem;font-weight:700;">Reorder Quantity</label>
            <span class="ms-status ms-status--info">Suggested: ${suggestedQty}</span>
          </div>
          <div class="ms-stepper">
            <button type="button" class="ms-stepper__btn" id="restockMinusBtn" aria-label="Decrease quantity">&minus;</button>
            <input id="restockQtyInput" type="number" min="1" step="1" value="${suggestedQty}" class="ms-stepper__input">
            <button type="button" class="ms-stepper__btn" id="restockPlusBtn" aria-label="Increase quantity">+</button>
          </div>
          <p class="ms-dt__subline" style="margin-top:6px;">
            Target 3&times; buffer: (${minBuf} &times; 3) &minus; ${curStock} = ${suggestedQty} units
          </p>
        </div>

        <div>
          <label for="restockVendorSelect" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Vendor / Supplier</label>
          <select id="restockVendorSelect" class="ms-select">
            ${VENDOR_OPTIONS.map((v, i) => `
              <option value="${escapeHTML(v.name)}" data-lead="${v.leadDays}" ${i === defaultVendorIdx ? 'selected' : ''}>
                ${escapeHTML(v.name)} (${escapeHTML(v.note)})
              </option>
            `).join('')}
          </select>
          <p class="ms-dt__subline" id="restockLeadText" style="margin-top:6px;">
            Estimated SLA lead time: ${VENDOR_OPTIONS[defaultVendorIdx].leadDays} business day(s)
          </p>
        </div>

        <div class="ms-card" style="padding:14px;display:flex;justify-content:space-between;align-items:center;">
          <div>
            <strong style="display:block;font-size:0.85rem;">Estimated Order Value</strong>
            <span class="ms-dt__subline" id="restockFormulaText"></span>
          </div>
          <strong id="restockTotalVal" style="font-size:1.15rem;color:var(--brand-accent-text);font-variant-numeric:tabular-nums;"></strong>
        </div>

        <div id="restockErrBox" class="ms-error-banner" role="alert" style="display:none;margin:0;">
          <span id="restockErrText" style="font-size:0.84rem;font-weight:600;"></span>
        </div>
      </div>
    `,
    footerHtml: `
      ${renderButton({ id: 'restockCancelBtn', label: 'Cancel', variant: 'outline', size: 'sm', arrow: false })}
      ${renderButton({ id: 'restockCreatePoBtn', label: 'Create Purchase Order', variant: 'orange', size: 'sm' })}
    `,
    onMount: (root) => {
      const qtyEl = root.querySelector('#restockQtyInput');
      const vendorEl = root.querySelector('#restockVendorSelect');
      const leadEl = root.querySelector('#restockLeadText');
      const formulaEl = root.querySelector('#restockFormulaText');
      const totalEl = root.querySelector('#restockTotalVal');

      const syncCostPreview = () => {
        const qty = Math.max(1, Math.round(Number(qtyEl?.value || 0)));
        if (unitPrice === null || unitPrice <= 0) {
          if (formulaEl) formulaEl.textContent = `${qty} units × -`;
          if (totalEl) totalEl.textContent = '-';
        } else {
          if (formulaEl) formulaEl.textContent = `${qty} units × ${formatNullableCurrency(unitPrice, MallState.currency)}`;
          if (totalEl) totalEl.textContent = formatNullableCurrency(qty * unitPrice, MallState.currency);
        }
      };

      const syncVendorLead = () => {
        const lead = vendorEl?.selectedOptions?.[0]?.getAttribute('data-lead') || '3';
        if (leadEl) leadEl.textContent = `Estimated SLA lead time: ${lead} business day(s)`;
      };

      root.querySelector('#restockMinusBtn')?.addEventListener('click', () => {
        const next = Math.max(1, Math.round(Number(qtyEl.value || 1)) - 5);
        qtyEl.value = String(next);
        syncCostPreview();
      });

      root.querySelector('#restockPlusBtn')?.addEventListener('click', () => {
        const next = Math.max(1, Math.round(Number(qtyEl.value || 0)) + 5);
        qtyEl.value = String(next);
        syncCostPreview();
      });

      qtyEl?.addEventListener('input', syncCostPreview);
      vendorEl?.addEventListener('change', syncVendorLead);
      root.querySelector('#restockCancelBtn')?.addEventListener('click', closeDrawer);

      syncCostPreview();
      syncVendorLead();

      root.querySelector('#restockCreatePoBtn')?.addEventListener('click', () => {
        const qty = Math.round(Number(qtyEl?.value || 0));
        const vendor = vendorEl?.value || VENDOR_OPTIONS[0].name;
        const leadDays = Number(vendorEl?.selectedOptions?.[0]?.getAttribute('data-lead') || 3);
        const btn = root.querySelector('#restockCreatePoBtn');
        const errBox = root.querySelector('#restockErrBox');
        const errTxt = root.querySelector('#restockErrText');

        if (!qty || qty < 1) {
          if (errTxt) errTxt.textContent = 'Enter a valid quantity of at least 1 unit.';
          if (errBox) errBox.style.display = 'flex';
          return;
        }

        const expectedDate = new Date();
        expectedDate.setDate(expectedDate.getDate() + leadDays);
        const subtotal = unitPrice !== null && unitPrice > 0 ? Number((qty * unitPrice).toFixed(2)) : 0;

        if (errBox) errBox.style.display = 'none';
        withButtonFeedback(btn, async () => {
          try {
            const po = await createPurchaseOrder({
              mall_id: item.mall_id,
              store_id: item.store_id,
              store_name: item.store_name || item.tenant,
              sku_id: item.sku_id,
              product_name: item.product_name || item.name,
              supplier_name: vendor,
              supplier_lead_time_days: leadDays,
              ordered_qty: qty,
              po_unit_cost_inr: unitPrice ?? 0,
              subtotal_inr: subtotal,
              total_po_value_inr: subtotal,
              urgency_level: item.computedStatus?.isUrgent ? 'High' : 'Normal',
              trigger_source: `Inventory Restock (${item.computedStatus?.label || 'Manual'})`,
              expected_delivery_date: expectedDate.toISOString().slice(0, 10),
            });
            ToastProvider.success(`Created Pending PO ${po.poNumber} (+${qty} units of ${item.sku})`);
            closeDrawer();
            activeTable?.refresh();
            fetchDashboardLiveKpis().catch(() => { });
          } catch (err) {
            if (errTxt) errTxt.textContent = err?.message || 'Unable to create purchase order.';
            if (errBox) errBox.style.display = 'flex';
            throw err;
          }
        }, { loadingText: 'Creating PO...', successText: 'PO Created', errorText: 'Failed' });
      });
    },
  });
}

function openRecordSaleOrReturnModal(item) {
  if (!can(MallState.role, 'sales.record')) {
    ToastProvider.warning(`Permission denied: role "${MallState.role}" cannot record sales.`);
    return;
  }

  const curQty = parseNullableNumber(item.stock) ?? 0;
  const unitPrice = parseNullableNumber(item.price) || 0;
  const isExpired = item.computedStatus?.label === 'Expired';
  let txType = isExpired ? 'return' : 'sale';

  openModal({
    title: `POS Transaction · ${item.sku}`,
    width: '500px',
    bodyHtml: `
      <form id="invSaleForm" class="p1-stack" novalidate>
        <div class="ms-card" style="padding:14px;">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
            <div>
              <div class="ms-dt__primary-title">${escapeHTML(displayText(item.name))}</div>
              <div class="ms-dt__subline">${escapeHTML(displayText(item.tenant))} &middot; Stock Available: <strong>${escapeHTML(formatNullableNumber(item.stock))}</strong></div>
            </div>
            ${renderInventoryStatusPill(item.computedStatus)}
          </div>
          ${isExpired ? `
            <p style="font-size:0.78rem;color:var(--status-critical);font-weight:700;margin-top:8px;">
              Expired SKU (${escapeHTML(formatConsistentDate(item.expiry_date))}): new sales are blocked; returns remain allowed.
            </p>
          ` : ''}
        </div>

        <div class="ms-dt__seg" role="group" aria-label="Transaction type">
          <button type="button" class="ms-dt__seg-btn ${txType === 'sale' ? 'is-active' : ''}" data-inv-tx="sale" ${isExpired ? 'disabled' : ''}>Record Sale (-Stock)</button>
          <button type="button" class="ms-dt__seg-btn ${txType === 'return' ? 'is-active' : ''}" data-inv-tx="return">Process Return (+Stock)</button>
        </div>

        <div class="ms-form-grid">
          <div>
            <label for="invTxQty" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Quantity *</label>
            <input id="invTxQty" type="number" min="1" step="1" class="ms-input" value="1" required>
            <div class="ms-field-error" id="invTxQtyErr"></div>
          </div>
          <div>
            <label for="invTxDiscount" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Discount (${MallState.currency})</label>
            <input id="invTxDiscount" type="number" min="0" step="0.01" class="ms-input" value="0">
          </div>
        </div>

        <div class="ms-form-grid" id="invTxExtraRow">
          <div>
            <label for="invTxPayment" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Payment Method</label>
            <select id="invTxPayment" class="ms-select">
              <option value="Card">Card / POS Terminal</option>
              <option value="UPI">UPI / Instant</option>
              <option value="Cash">Cash</option>
            </select>
          </div>
          <div>
            <span class="ms-dt__subline" style="display:block;margin-bottom:6px;">Estimated Net Impact</span>
            <strong id="invTxPreview" style="font-size:1.1rem;color:var(--brand-accent-text);">
              ${escapeHTML(formatNullableCurrency(unitPrice, MallState.currency, { allowZero: true }))}
            </strong>
          </div>
        </div>

        <div id="invSaleErrBox" class="ms-error-banner" role="alert" style="display:none;margin:0;">
          <span id="invSaleErrText" style="font-size:0.84rem;font-weight:600;"></span>
        </div>
      </form>
    `,
    footerHtml: `
      ${renderButton({ id: 'invTxCancelBtn', label: 'Cancel', variant: 'outline', size: 'sm', arrow: false })}
      ${renderButton({ id: 'invTxConfirmBtn', label: txType === 'return' ? 'Confirm Return' : 'Confirm Sale', variant: 'orange', size: 'sm' })}
    `,
    onMount: (root) => {
      const qtyInput = root.querySelector('#invTxQty');
      const discInput = root.querySelector('#invTxDiscount');
      const previewEl = root.querySelector('#invTxPreview');
      const confirmBtn = root.querySelector('#invTxConfirmBtn');

      const syncPreview = () => {
        const q = Math.max(0, Math.round(Number(qtyInput?.value || 0)));
        const d = Math.max(0, Number(discInput?.value || 0));
        const val = Math.max(0, (q * unitPrice) - (txType === 'sale' ? d : 0));
        if (previewEl) {
          previewEl.textContent = `${txType === 'return' ? '-' : ''}${formatNullableCurrency(val, MallState.currency, { allowZero: true })}`;
        }
      };

      root.querySelectorAll('[data-inv-tx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          txType = btn.getAttribute('data-inv-tx') || 'sale';
          root.querySelectorAll('[data-inv-tx]').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-inv-tx') === txType));
          if (discInput) discInput.disabled = txType === 'return';
          const lbl = confirmBtn?.querySelector('.ms-btn__label');
          if (lbl) lbl.textContent = txType === 'return' ? 'Confirm Return' : 'Confirm Sale';
          syncPreview();
        });
      });

      qtyInput?.addEventListener('input', syncPreview);
      discInput?.addEventListener('input', syncPreview);
      root.querySelector('#invTxCancelBtn')?.addEventListener('click', closeModal);

      confirmBtn?.addEventListener('click', () => {
        const qty = Math.round(Number(qtyInput?.value || 0));
        const discount = Math.max(0, Number(discInput?.value || 0));
        const payment = root.querySelector('#invTxPayment')?.value || 'Card';
        const qtyErrEl = root.querySelector('#invTxQtyErr');
        const errBox = root.querySelector('#invSaleErrBox');
        const errTxt = root.querySelector('#invSaleErrText');

        if (qtyErrEl) qtyErrEl.textContent = '';
        if (errBox) errBox.style.display = 'none';

        if (!qty || qty < 1) {
          if (qtyErrEl) qtyErrEl.textContent = 'Enter quantity of at least 1.';
          return;
        }
        if (txType === 'sale' && qty > curQty) {
          const msg = `Cannot sell ${qty} units: only ${curQty} available in stock.`;
          if (qtyErrEl) qtyErrEl.textContent = msg;
          if (errTxt) errTxt.textContent = msg;
          if (errBox) errBox.style.display = 'flex';
          return;
        }

        withButtonFeedback(confirmBtn, async () => {
          try {
            if (txType === 'return') {
              await recordReturn({
                mallId: item.mall_id,
                storeId: item.store_id,
                items: [{ inventory_id: item.inventory_id, sku_id: item.sku_id, qty, unit_price: unitPrice }],
                reason: 'Inventory desk return',
              });
              ToastProvider.success(`Processed return of ${qty} × ${item.sku} (+stock updated)`);
            } else {
              await recordSale({
                mallId: item.mall_id,
                storeId: item.store_id,
                items: [{ inventory_id: item.inventory_id, sku_id: item.sku_id, qty, unit_price: unitPrice }],
                discount,
                payment,
              });
              ToastProvider.success(`Recorded sale of ${qty} × ${item.sku}`);
            }
            closeModal();
            activeTable?.refresh();
            fetchDashboardLiveKpis().catch(() => { });
          } catch (err) {
            if (errTxt) errTxt.textContent = err?.message || 'Transaction failed.';
            if (errBox) errBox.style.display = 'flex';
            throw err;
          }
        }, { loadingText: 'Saving...', successText: 'Recorded', errorText: 'Failed' });
      });
    },
  });
}

async function handleBulkRestock(selectedRows, _keys, triggerBtn) {
  if (!can(MallState.role, 'inventory.bulk_restock')) {
    ToastProvider.warning(`Permission denied: role "${MallState.role}" cannot bulk restock SKUs.`);
    return;
  }
  if (!selectedRows.length) return;

  const groupedByMall = new Map();
  selectedRows.forEach((row) => {
    const cur = parseNullableNumber(row.stock) ?? 0;
    const buf = parseNullableNumber(row.minBuffer) ?? 10;
    const addQty = Math.max(10, (buf * 3) - cur);
    const list = groupedByMall.get(row.mall_id) || [];
    list.push({ inventory_id: row.inventory_id, add_qty: addQty });
    groupedByMall.set(row.mall_id, list);
  });

  await withButtonFeedback(triggerBtn, async () => {
    let totalUpdated = 0;
    for (const [mallId, items] of groupedByMall.entries()) {
      const res = await bulkRestockSkus(mallId, items);
      totalUpdated += Number(res?.updated_count || items.length);
    }
    ToastProvider.success(`Bulk restocked ${totalUpdated} SKU(s) cleanly`);
    activeTable?.clearSelection();
    activeTable?.refresh();
  }, { loadingText: 'Restocking...', successText: 'Restocked', errorText: 'Failed' });
}

export function exportInventorySnapshot(format = 'csv') {
  if (!lastLoadedRows.length) {
    ToastProvider.warning('No inventory rows loaded on this page to export.');
    return;
  }

  const cfg = {
    filename: 'megastore-inventory',
    moduleKey: 'inventory',
    moduleTitle: 'Inventory Catalog',
    scopeLabel: 'Current Page',
    mallLabel: MallState.selectedMall,
    includeTotals: MallState.exportIncludeTotals,
    data: lastLoadedRows,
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
  };

  if (format === 'xlsx') exportToExcel(cfg);
  else if (format === 'pdf') exportToPDF(cfg);
  else exportToCSV(cfg);
  ToastProvider.success(`Inventory ${format.toUpperCase()} exported`);
}

export async function renderInventoryView(workspaceEl) {
  if (!workspaceEl) return;

  workspaceEl.innerHTML = `<div class="ms-view-enter" id="inventoryTableMount"></div>`;
  const mountEl = workspaceEl.querySelector('#inventoryTableMount');

  const canUpload = can(MallState.role, 'dataset.upload');
  const canEditSku = can(MallState.role, 'inventory.edit');
  const canDirectRestock = can(MallState.role, 'inventory.bulk_restock');
  const canCreatePo = can(MallState.role, 'po.create');
  const canSell = can(MallState.role, 'sales.record');

  const routeStore = String(MallState.route?.query?.store || 'all');
  const routeLowOnly = MallState.route?.query?.lowStock === '1';

  const facets = await ensureFacets(MallState.selectedMall);
  const categoryOptions = [
    { value: 'all', label: 'All Departments' },
    ...facets.categories.map((c) => ({ value: c, label: c })),
  ];
  const storeOptions = [
    { value: 'all', label: 'All Stores' },
    ...facets.stores.map((s) => ({ value: s.store_id, label: `${s.store_name || s.store_id} (${s.store_id})` })),
  ];

  const loadPage = async (queryState) => {
    activeTable.setData({ loading: true, error: null });
    try {
      const res = await fetchInventoryPage({
        mallId: MallState.selectedMall,
        page: queryState.page,
        pageSize: queryState.pageSize,
        search: queryState.search,
        category: queryState.filters?.category || 'all',
        storeId: queryState.filters?.storeId || 'all',
        status: queryState.filters?.status || 'all',
        lowStockOnly: Boolean(queryState.toggles?.lowStockOnly),
        sortKey: queryState.sortKey || 'product',
        sortDir: queryState.sortDir || 'asc',
      });
      clearModuleStale('inventory');
      lastLoadedRows = res.rows;
      activeTable.setData({
        rows: res.rows,
        totalCount: res.totalCount,
        page: res.page,
        loading: false,
        error: null,
      });
    } catch (err) {
      lastLoadedRows = [];
      activeTable.setData({
        rows: [],
        totalCount: 0,
        loading: false,
        error: err?.message || 'Failed to load inventory records from Supabase.',
      });
    }
  };

  activeTable = createDataTable(mountEl, {
    id: 'inventoryDataTable',
    caption: 'Inventory catalog across mall tenant stores',
    unitLabel: 'products',
    rowKey: (row) => `${row.mall_id}::${row.inventory_id}`,
    selectable: true,
    stickyFirstCol: true,
    pageSizeOptions: [10, 25, 50],
    initialState: {
      page: 1,
      pageSize: 10,
      sortKey: 'product',
      sortDir: 'asc',
      filters: { category: 'all', storeId: routeStore, status: 'all' },
      toggles: { lowStockOnly: routeLowOnly },
    },
    bulkActions: canDirectRestock
      ? [{
        id: 'bulk-restock',
        label: 'Restock Selected',
        variant: 'accent',
        onAction: handleBulkRestock,
      }]
      : [],
    toolbar: {
      search: {
        placeholder: 'Search by SKU, product, tenant, or category...',
        label: 'Search inventory',
      },
      selects: [
        { id: 'storeId', label: 'Filter by store', value: routeStore, options: storeOptions },
        { id: 'category', label: 'Filter by department', value: 'all', options: categoryOptions },
        { id: 'status', label: 'Filter by stock status', value: 'all', options: STATUS_FILTER_OPTIONS },
      ],
      actions: canUpload
        ? [{
          id: 'import-products',
          label: 'Import Products',
          onClick: () => openCsvImporterModal('inventory', () => activeTable?.refresh()),
        }]
        : [],
      toggles: [
        { id: 'lowStockOnly', label: 'Low stock only', checked: routeLowOnly },
      ],
    },
    emptyState: {
      title: 'No Inventory SKUs Found',
      message: canUpload
        ? 'No products matched your filters, or inventory_v2 has no data yet. Import your Inventory CSV to populate this table.'
        : 'No products matched your active filters.',
      actionLabel: canUpload ? 'Import Inventory CSV' : '',
      onAction: canUpload ? () => openCsvImporterModal('inventory') : null,
    },
    columns: [
      {
        key: 'product',
        label: 'Product',
        sortable: true,
        minWidth: '210px',
        render: (row) => `
          <div>
            <div class="ms-dt__primary-title">${escapeHTML(displayText(row.name))}</div>
            <div class="ms-dt__subline">${escapeHTML(displayText(row.tenant))}${row.expiry_date ? ` &middot; Exp ${escapeHTML(formatConsistentDate(row.expiry_date))}` : ''}</div>
          </div>
        `,
      },
      {
        key: 'sku',
        label: 'SKU Code',
        sortable: true,
        minWidth: '170px',
        render: (row) => `
          <div class="ms-dt__code-group">
            <span class="ms-dt__sku">${escapeHTML(displayText(row.sku))}</span>
            ${row.batch ? `<span class="ms-dt__batch">${escapeHTML(row.batch)}</span>` : ''}
          </div>
        `,
      },
      {
        key: 'store',
        label: 'Tenant Store',
        sortable: true,
        minWidth: '140px',
        render: (row) => `<span>${escapeHTML(displayText(row.tenant))}</span>`,
      },
      {
        key: 'category',
        label: 'Category',
        sortable: true,
        minWidth: '110px',
        render: (row) => `<span class="ms-dt__batch">${escapeHTML(displayText(row.category))}</span>`,
      },
      {
        key: 'stock',
        label: 'Stock Qty',
        sortable: true,
        align: 'right',
        minWidth: '190px',
        render: (row) => `
          <div class="ms-dt__stock-wrap">
            <span class="ms-dt__stock-qty">${escapeHTML(formatNullableNumber(row.stock))}</span>
            ${renderInventoryStatusPill(row.computedStatus)}
          </div>
        `,
      },
      {
        key: 'minBuffer',
        label: 'Min Buffer',
        sortable: true,
        align: 'right',
        minWidth: '105px',
        render: (row) => `<span>${escapeHTML(formatNullableNumber(row.minBuffer))}</span>`,
      },
      {
        key: 'price',
        label: 'Unit Price',
        sortable: true,
        align: 'right',
        minWidth: '115px',
        render: (row) => `<strong>${escapeHTML(formatNullableCurrency(row.price, MallState.currency))}</strong>`,
      },
      {
        key: 'actions',
        label: 'Actions',
        align: 'right',
        minWidth: '285px',
        tdClass: 'ms-dt__actions-cell',
        render: (row) => {
          const rowKeyStr = `${row.mall_id}::${row.inventory_id}`;
          const urgent = Boolean(row.computedStatus?.isUrgent);
          return `
            <div class="ms-dt__btn-row">
              ${canSell ? `
                <button
                  type="button"
                  class="ms-dt__action-btn"
                  data-row-action="record-sale"
                  data-row-key="${escapeHTML(rowKeyStr)}"
                >Record Sale</button>
              ` : ''}
              ${row.hasOpenPo ? `
                <span class="ms-status ms-status--info" title="${escapeHTML(row.openPoNumber || 'Open PO')}">PO in progress</span>
              ` : (canCreatePo ? `
                <button
                  type="button"
                  class="ms-dt__action-btn ${urgent ? 'ms-dt__action-btn--accent' : ''}"
                  data-row-action="restock"
                  data-row-key="${escapeHTML(rowKeyStr)}"
                >Restock</button>
              ` : '')}
              ${canDirectRestock ? `
                <button
                  type="button"
                  class="ms-dt__action-btn"
                  data-row-action="add-stock"
                  data-row-key="${escapeHTML(rowKeyStr)}"
                >+ Add Stock</button>
              ` : ''}
              ${canEditSku ? `
                <button
                  type="button"
                  class="ms-dt__action-btn"
                  data-row-action="edit"
                  data-row-key="${escapeHTML(rowKeyStr)}"
                >Edit</button>
              ` : ''}
            </div>
          `;
        },
      },
    ],
    onQueryChange: loadPage,
    onRetry: () => loadPage(activeTable.getState()),
    onRowAction: (action, row) => {
      if (action === 'record-sale') openRecordSaleOrReturnModal(row);
      else if (action === 'restock') openRestockDrawer(row);
      else if (action === 'add-stock') openAddStockModal(row);
      else if (action === 'edit') openAddSkuModal(row);
    },
  });

  await loadPage(activeTable.getState());
}

export function refreshInventoryTable() {
  cachedFacets.mallId = null;
  if (activeTable) activeTable.refresh();
}
