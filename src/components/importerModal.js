/**
 * MEGASTORE — CSV / XLSX Dataset Importer Modal (Admin & Mall Manager only)
 * Uploads directly to Supabase tables in 250-row upsert batches.
 */

import { MallState, getAccessibleMallOptions, getDefaultWritableMall } from '../core/state.js';
import { navigate } from '../core/router.js';
import { can } from '../core/permissions.js';
import { escapeHTML } from '../utils/formatters.js';
import { ToastProvider } from '../utils/toast.js';
import { withButtonFeedback } from '../utils/buttonFeedback.js';
import { renderButton } from './button.js';
import { closeModal, openModal } from './modal.js';
import { uploadDatasetCSV } from '../services/api.js';

const DATASET_CHOICES = [
  { key: 'tenants', label: '1. Tenant Stores (tenants_v2)', hint: 'Required keys: mall_id, store_id, store_name, unit_number' },
  { key: 'inventory', label: '2. Inventory Catalog (inventory_v2)', hint: 'Required keys: mall_id, store_id, sku_id, product_name (plus optional inventory_id)' },
  { key: 'reordering', label: '3. Reordering / Purchase Orders (reordering_v2)', hint: 'Required keys: mall_id, reorder_id (or po_number), sku_id, ordered_qty' },
  { key: 'sales', label: '4. Daily POS Sales (sales_daily_v2)', hint: 'Required keys: mall_id, store_id, report_date, gross_sales_inr' },
  { key: 'kpis', label: '5. KPI Snapshots (dashboard_kpis_v2)', hint: 'Required keys: snapshot_date, mall_id, store_id, mtd_net_sales_inr' },
  { key: 'staff', label: '6. Staff Roster (staff_v2)', hint: 'Required keys: staff_id, mall_id, name/full_name, role, shift_status (On Duty, On Break, Off Duty, Scheduled)' },
];

export function openCsvImporterModal(defaultDataset = 'tenants', onSuccess = null) {
  if (!can(MallState.role, 'dataset.upload')) {
    ToastProvider.warning('Permission denied: only Admin or Mall Manager can upload datasets.');
    return;
  }

  const accessibleMalls = getAccessibleMallOptions(false);
  if (!accessibleMalls.length) {
    ToastProvider.warning('Your account has no assigned mall yet. Ask an Admin to grant mall access.');
    return;
  }
  const defaultMall = getDefaultWritableMall(MallState.selectedMall);

  openModal({
    title: 'Import CSV / Excel Dataset',
    width: '620px',
    bodyHtml: `
      <form id="csvImporterForm" class="p1-stack" novalidate>
        <p style="font-size:0.875rem;color:var(--muted);">
          Recommended import order: <strong>Tenants &rarr; Inventory &rarr; Reordering &rarr; Sales &rarr; KPIs</strong>. Files are parsed in your browser and upserted to Supabase in 250-row batches.
        </p>

        <div>
          <label for="importerDatasetSelect" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Target Dataset</label>
          <select id="importerDatasetSelect" class="ms-select">
            ${DATASET_CHOICES.map((d) => `
              <option value="${d.key}" ${d.key === defaultDataset ? 'selected' : ''}>${escapeHTML(d.label)}</option>
            `).join('')}
          </select>
          <p id="importerDatasetHint" style="font-size:0.78rem;color:var(--muted);margin-top:6px;">
            ${escapeHTML(DATASET_CHOICES.find((d) => d.key === defaultDataset)?.hint || '')}
          </p>
        </div>

        <div>
          <label for="importerMallSelect" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Fallback Mall ID (when missing in CSV rows)</label>
          <select id="importerMallSelect" class="ms-select">
            ${accessibleMalls.map((m) => `
              <option value="${escapeHTML(m.id)}" ${m.id === defaultMall ? 'selected' : ''}>${escapeHTML(m.label)}</option>
            `).join('')}
          </select>
        </div>

        <div>
          <label for="importerFileInput" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Select CSV or Excel File (.csv, .xlsx)</label>
          <input id="importerFileInput" type="file" accept=".csv,.xlsx,.xls" class="ms-input" required>
        </div>

        <div id="importerProgressBox" style="display:none;padding:12px;border:1px solid var(--border);border-radius:var(--radius-sm);">
          <div style="display:flex;justify-content:space-between;font-size:0.8rem;font-weight:700;margin-bottom:6px;">
            <span id="importerProgressLabel">Uploading batches...</span>
            <span id="importerProgressPct">0%</span>
          </div>
          <div style="height:8px;background:var(--surface-alt);border-radius:4px;overflow:hidden;">
            <div id="importerProgressBar" style="height:100%;width:0%;background:var(--orange);transition:width 180ms ease;"></div>
          </div>
        </div>

        <div id="importerErrorBox" class="ms-error-banner" role="alert" style="display:none;">
          <span id="importerErrorText" style="font-size:0.84rem;font-weight:600;"></span>
        </div>

        <div id="importerUnmatchedBox" class="ms-card p1-stack" style="display:none;padding:12px;border-left:4px solid var(--orange);"></div>
        <div id="importerRejectedBox" class="ms-card p1-stack" style="display:none;padding:12px;border-left:4px solid var(--status-critical);"></div>
      </form>
    `,
    footerHtml: `
      ${renderButton({ id: 'importerCancelBtn', label: 'Close', variant: 'outline', size: 'sm', arrow: false })}
      ${renderButton({ id: 'importerUploadBtn', label: 'Import to Supabase', variant: 'orange', size: 'sm' })}
    `,
    onMount: (root) => {
      const datasetSelect = root.querySelector('#importerDatasetSelect');
      const hintEl = root.querySelector('#importerDatasetHint');
      const errBox = root.querySelector('#importerErrorBox');
      const errText = root.querySelector('#importerErrorText');
      const unmatchedBox = root.querySelector('#importerUnmatchedBox');
      const rejectedBox = root.querySelector('#importerRejectedBox');
      const progBox = root.querySelector('#importerProgressBox');
      const progLabel = root.querySelector('#importerProgressLabel');
      const progPct = root.querySelector('#importerProgressPct');
      const progBar = root.querySelector('#importerProgressBar');

      datasetSelect?.addEventListener('change', () => {
        const match = DATASET_CHOICES.find((d) => d.key === datasetSelect.value);
        if (hintEl) hintEl.textContent = match?.hint || '';
      });

      root.querySelector('#importerCancelBtn')?.addEventListener('click', closeModal);

      root.querySelector('#importerUploadBtn')?.addEventListener('click', () => {
        const file = root.querySelector('#importerFileInput')?.files?.[0];
        const dataset = datasetSelect?.value || 'tenants';
        const fallbackMall = root.querySelector('#importerMallSelect')?.value || 'MALL-001';
        const uploadBtn = root.querySelector('#importerUploadBtn');

        if (errBox) errBox.style.display = 'none';
        if (unmatchedBox) unmatchedBox.style.display = 'none';
        if (rejectedBox) rejectedBox.style.display = 'none';

        withButtonFeedback(uploadBtn, async () => {
          try {
            if (progBox) progBox.style.display = 'block';
            const res = await uploadDatasetCSV(dataset, file, fallbackMall, (pct, done, total) => {
              if (progPct) progPct.textContent = `${pct}%`;
              if (progBar) progBar.style.width = `${pct}%`;
              if (progLabel) progLabel.textContent = `Upserted ${done} of ${total} rows...`;
            });
            if (res.rejectedRows?.length) {
              if (rejectedBox) {
                rejectedBox.style.display = 'flex';
                rejectedBox.innerHTML = `
                  <strong style="font-size:0.84rem;text-transform:uppercase;color:var(--status-critical);">Rejected Rows (${res.rejectedRows.length})</strong>
                  <p class="ms-dt__subline">These rows failed column or table constraint validation and were not imported:</p>
                  <ul style="margin:0;padding-left:18px;font-size:0.8rem;">
                    ${res.rejectedRows.map((rr) => `<li><strong>Row ${escapeHTML(String(rr.rowNumber))} (${escapeHTML(String(rr.key))})</strong>: ${escapeHTML(String(rr.reason))}</li>`).join('')}
                  </ul>
                `;
              }
            }
            if (res.unmatchedGroups?.length) {
              ToastProvider.warning(
                `Imported ${res.upsertedCount} matched row(s); ${res.unmatchedGroups.length} unknown store_id(s) need tenant creation.`
              );
              if (unmatchedBox) {
                unmatchedBox.style.display = 'flex';
                unmatchedBox.innerHTML = `
                  <strong style="font-size:0.84rem;text-transform:uppercase;">Unmatched Stores Held Safely (${res.unmatchedGroups.length})</strong>
                  <p class="ms-dt__subline">These store_ids do not exist in <code>tenants_v2</code> yet. Open Tenant Stores to onboard them and replay their rows.</p>
                  <ul style="margin:0;padding-left:18px;font-size:0.8rem;">
                    ${res.unmatchedGroups.map((g) => `<li><code>${escapeHTML(g.store_id)}</code> (${escapeHTML(g.mall_id)}) &mdash; ${g.rows.length} row(s)</li>`).join('')}
                  </ul>
                  <div>
                    <button type="button" id="importerGoTenantsBtn" class="ms-dt__action-btn ms-dt__action-btn--accent">Open Tenants &amp; Resolve Unmatched</button>
                  </div>
                `;
                unmatchedBox.querySelector('#importerGoTenantsBtn')?.addEventListener('click', () => {
                  closeModal();
                  navigate('/tenants');
                });
              }
              if (typeof onSuccess === 'function') onSuccess(res);
              return;
            }
            if (res.rejectedRows?.length) {
              ToastProvider.warning(
                `Imported ${res.upsertedCount} valid row(s) into ${res.table}; ${res.rejectedRows.length} row(s) rejected (see details).`
              );
              if (typeof onSuccess === 'function') onSuccess(res);
              return;
            }
            ToastProvider.success(
              `Imported ${res.upsertedCount} row(s) into ${res.table}`
            );
            closeModal();
            if (typeof onSuccess === 'function') onSuccess(res);
          } catch (err) {
            if (errText) errText.textContent = err?.message || 'Import failed.';
            if (errBox) errBox.style.display = 'flex';
            throw err;
          }
        }, { loadingText: 'Importing...', successText: 'Imported', errorText: 'Import Failed' });
      });
    },
  });
}
