/**
 * MEGASTORE — Phase 3 Protected Workspace View (Live Supabase Sync, Empty & Error States)
 * Replaces Phase 1 static placeholder cards with real auth, RBAC, timeout-guarded fetch,
 * empty-table CSV import guidance, and retryable error reporting.
 */

import { MallState } from '../core/state.js';
import { ROUTES } from '../core/router.js';
import { can, getRoleSummary } from '../core/permissions.js';
import { escapeHTML, formatShortDate } from '../utils/formatters.js';
import { renderButton, renderStatusPill } from '../components/button.js';
import {
  renderEmptyState,
  renderErrorState,
  renderLoadingSkeleton,
} from '../components/emptyErrorState.js';
import { openCsvImporterModal } from '../components/importerModal.js';
import { fetchMallBootstrap } from '../services/api.js';

const VIEW_DATASET_MAP = {
  inventory: 'inventory',
  reordering: 'reordering',
  sales: 'sales',
  tenants: 'tenants',
  dashboard: 'kpis',
};

export function renderWorkspaceStatusView(workspaceEl, viewName) {
  if (!workspaceEl) return;

  if (MallState.loading && !MallState.lastSyncedAt) {
    workspaceEl.innerHTML = `<div class="ms-view-enter">${renderLoadingSkeleton(5)}</div>`;
    return;
  }

  if (MallState.error && !MallState.lastSyncedAt) {
    workspaceEl.innerHTML = `
      <div class="ms-view-enter">
        ${renderErrorState({
          title: 'Supabase Sync Error',
          message: MallState.error,
          retryId: 'wsRetrySyncBtn',
          retryLabel: 'Retry Supabase Sync',
        })}
      </div>
    `;
    workspaceEl.querySelector('#wsRetrySyncBtn')?.addEventListener('click', () => {
      fetchMallBootstrap(MallState.selectedMall);
    });
    return;
  }

  const routeDef = ROUTES[viewName] || ROUTES.dashboard;
  const counts = [
    { label: 'Tenants (tenants_v2)', count: MallState.tenants.length, dataset: 'tenants' },
    { label: 'Inventory (inventory_v2)', count: MallState.products.length, dataset: 'inventory' },
    { label: 'Purchase Orders (reordering_v2)', count: MallState.purchaseOrders.length, dataset: 'reordering' },
    { label: 'Sales Daily (sales_daily_v2)', count: MallState.salesDaily.length, dataset: 'sales' },
    { label: 'KPI Snapshots (dashboard_kpis_v2)', count: MallState.kpiSnapshots.length, dataset: 'kpis' },
    { label: 'Staff Roster (staff_v2)', count: MallState.staff.length, dataset: null },
  ];

  const totalRows = counts.reduce((sum, c) => sum + c.count, 0);
  const canUpload = can(MallState.role, 'dataset.upload');
  const defaultDataset = VIEW_DATASET_MAP[viewName] || 'tenants';
  const rolePerms = getRoleSummary(MallState.role);

  workspaceEl.innerHTML = `
    <div class="ms-view-enter p1-stack">
      <div class="ms-card" style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;">
        <div>
          <span class="type-kicker">Connected to Supabase</span>
          <h2 style="font-size:1.35rem;text-transform:uppercase;margin-top:4px;">${escapeHTML(routeDef.pageTitle)}</h2>
          <p style="font-size:0.875rem;color:var(--muted);margin-top:4px;">
            Signed in as <strong>${escapeHTML(MallState.user?.email || 'Unknown')}</strong> &middot;
            Role: <strong>${escapeHTML(MallState.role)}</strong> &middot;
            Last sync: ${MallState.lastSyncedAt ? escapeHTML(formatShortDate(MallState.lastSyncedAt)) : 'Ready'}
          </p>
        </div>
        <div class="p1-row">
          ${renderStatusPill(MallState.error ? 'Partial Sync Warning' : 'Supabase Connected', MallState.error ? 'low' : 'healthy')}
          ${renderButton({ id: 'wsManualSyncBtn', label: MallState.loading ? 'Syncing...' : 'Refresh Sync', variant: 'outline', size: 'sm', arrow: false, disabled: MallState.loading })}
        </div>
      </div>

      <div class="ms-card p1-stack">
        <span class="type-kicker">Live Table Counts (${escapeHTML(MallState.selectedMall)})</span>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px;">
          ${counts.map((c) => `
            <div style="padding:12px;border:1px solid var(--border);border-radius:var(--radius-sm);display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <span style="font-size:0.8rem;font-weight:600;color:var(--muted);">${escapeHTML(c.label)}</span>
              <strong style="font-size:1.1rem;">${c.count}</strong>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="ms-grid-12">
        <div class="p1-stack p1-col-6">
          ${totalRows === 0
            ? renderEmptyState({
                title: 'Connected — No records imported yet',
                message: canUpload
                  ? 'Your Supabase tables are ready and currently empty. Import your 5 CSV files in order (Tenants, Inventory, Reordering, Sales, KPIs) using Upload CSV.'
                  : 'Your Supabase tables are currently empty. Ask an Admin or Mall Manager to upload the 5 operational CSV datasets.',
                actionLabel: canUpload ? 'Open CSV Importer' : '',
                actionId: canUpload ? 'wsOpenImporterBtn' : '',
              })
            : renderEmptyState({
                title: `${routeDef.pageTitle} module builds in Phase 4`,
                message: `Supabase currently holds ${totalRows} synced record(s) for ${MallState.selectedMall}. Page-specific views and workflows connect next.`,
                actionLabel: canUpload ? 'Import / Update CSV Data' : '',
                actionId: canUpload ? 'wsOpenImporterBtn' : '',
              })}
        </div>

        <div class="ms-card p1-stack p1-col-6">
          <span class="type-kicker">Active Role Permissions (${escapeHTML(MallState.role)})</span>
          <p style="font-size:0.82rem;color:var(--muted);">
            Enforced from <code>profiles.role</code> in Supabase RLS and the UI permission matrix.
          </p>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:8px;">
            ${rolePerms.map((item) => `
              <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border:1px solid var(--border);border-radius:8px;font-size:0.78rem;">
                <code>${escapeHTML(item.permission)}</code>
                ${renderStatusPill(item.allowed ? 'Allow' : 'Deny', item.allowed ? 'healthy' : 'critical')}
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    </div>
  `;

  workspaceEl.querySelector('#wsManualSyncBtn')?.addEventListener('click', () => {
    fetchMallBootstrap(MallState.selectedMall);
  });

  workspaceEl.querySelector('#wsOpenImporterBtn')?.addEventListener('click', () => {
    openCsvImporterModal(defaultDataset);
  });
}
