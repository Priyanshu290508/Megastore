/**
 * MEGASTORE — Live Executive Dashboard (/dashboard)
 * Reads single-source KPIs from v_dashboard_kpis, v_store_summary, sales_daily_v2,
 * dashboard_kpis_v2 snapshots, and audit_logs. Zero separate/hardcoded copies.
 */

import { MallState, clearModuleStale, findMallOption, formatRelativeSync } from '../core/state.js';
import { navigate } from '../core/router.js';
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
import { renderButton } from '../components/button.js';
import { renderErrorState, renderLoadingSkeleton } from '../components/emptyErrorState.js';
import {
  fetchAuditLogs,
  fetchDashboardLiveKpis,
  fetchSalesByDateRange,
  fetchTenantsPage,
  refreshDashboardSnapshot,
} from '../services/api.js';

function getMallLabel() {
  if (!MallState.selectedMall) return 'No Mall Assigned';
  return findMallOption(MallState.selectedMall).label;
}

function renderSalesTrendSvg(dailyRows = []) {
  const byDate = new Map();
  (dailyRows || []).forEach((r) => {
    if (String(r.submission_status || '').toLowerCase() === 'missing') return;
    const d = String(r.report_date || '').slice(0, 10);
    if (!d) return;
    byDate.set(d, (byDate.get(d) || 0) + (parseNullableNumber(r.gross_sales_inr) || 0));
  });

  const sorted = Array.from(byDate.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-14);

  if (!sorted.length) {
    return `
      <div class="ms-state-box" style="padding:24px;">
        <p style="font-size:0.85rem;color:var(--muted);">No daily POS revenue records loaded yet. Record a sale or import Sales CSV to view trend.</p>
      </div>
    `;
  }

  const maxVal = Math.max(...sorted.map(([, v]) => v), 1);
  const w = 740;
  const h = 190;
  const padX = 28;
  const padTop = 18;
  const padBot = 30;
  const plotH = h - padTop - padBot;
  const step = sorted.length > 1 ? (w - padX * 2) / (sorted.length - 1) : 0;

  const pts = sorted.map(([dateStr, val], i) => {
    const x = padX + i * step;
    const y = padTop + plotH - (val / maxVal) * plotH;
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), dateStr, val };
  });

  const polyline = pts.map((p) => `${p.x},${p.y}`).join(' ');
  const area = `${pts[0].x},${h - padBot} ${polyline} ${pts[pts.length - 1].x},${h - padBot}`;

  return `
    <div style="width:100%;overflow-x:auto;">
      <svg viewBox="0 0 ${w} ${h}" style="width:100%;min-width:440px;height:190px;display:block;" role="img" aria-label="14-day sales revenue trend">
        <polygon points="${area}" fill="rgba(217, 84, 30, 0.12)"></polygon>
        <polyline fill="none" stroke="var(--orange)" stroke-width="2.5" points="${polyline}"></polyline>
        ${pts.map((p, i) => `
          <circle cx="${p.x}" cy="${p.y}" r="3.5" fill="var(--ink)">
            <title>${escapeHTML(formatConsistentDate(p.dateStr))}: ${escapeHTML(formatNullableCurrency(p.val, MallState.currency, { allowZero: true }))}</title>
          </circle>
          ${i === 0 || i === pts.length - 1 || i % 3 === 0 ? `
            <text x="${p.x}" y="${h - 8}" text-anchor="middle" fill="var(--muted)" font-size="10" font-weight="700">
              ${escapeHTML(p.dateStr.slice(5))}
            </text>
          ` : ''}
        `).join('')}
      </svg>
    </div>
  `;
}

export async function renderDashboardView(workspaceEl) {
  if (!workspaceEl) return;

  workspaceEl.innerHTML = `<div class="ms-view-enter">${renderLoadingSkeleton(5)}</div>`;

  try {
    const [kpis, salesRows, topStoresRes, auditRes] = await Promise.all([
      fetchDashboardLiveKpis(MallState.selectedMall),
      fetchSalesByDateRange(MallState.selectedMall, null, null),
      fetchTenantsPage({
        mallId: MallState.selectedMall,
        page: 1,
        pageSize: 5,
        sortKey: 'store',
        sortDir: 'asc',
      }),
      fetchAuditLogs('ALL', 1, 6).catch(() => ({ rows: [], total: 0 })),
    ]);

    if (!workspaceEl.isConnected) return;
    clearModuleStale('dashboard');

    const cur = MallState.currency;
    const latestSnap = (MallState.kpiSnapshots || [])[0]?.snapshot_date || null;
    const todayIso = new Date().toISOString().slice(0, 10);
    const snapStale = latestSnap && latestSnap < todayIso;

    const negCount = kpis.negative_stock_count || 0;
    const outTotalCount = kpis.out_of_stock_count || 0;
    const outOnlyCount = Math.max(0, outTotalCount - negCount);
    const lowCount = kpis.low_stock_count || 0;
    const expiredCount = kpis.expired_count || 0;
    const expSoonCount = kpis.expiring_soon_count || 0;
    const critOnlyCount = kpis.critical_only_count || 0;
    const lowBufCount = kpis.low_buffer_count || 0;
    const healthyCount = kpis.healthy_count ?? Math.max(0, (kpis.total_skus || 0) - lowCount);
    const reorderNeededCount = kpis.reorder_needed_count || 0;
    const pendCount = kpis.pending_po_count || 0;
    const overdueCount = kpis.overdue_rent_count || 0;
    const activeStores = kpis.active_pos_stores || 0;
    const totalStores = kpis.total_stores || 0;
    const staffOnDuty = kpis.staff_on_duty || 0;
    const staffTotal = kpis.staff_total || 0;
    const lowBreakdownParts = [
      ...(negCount > 0 ? [`${negCount} Negative Stock`] : []),
      `${outOnlyCount} Out of Stock`,
      `${critOnlyCount} Critical`,
      `${lowBufCount} Low Buffer`,
      `${expiredCount} Expired`,
      `${expSoonCount} Expiring Soon`,
    ];

    const fmtMoney = (n) => formatNullableCurrency(n, cur, { allowZero: true });
    const topStores = (topStoresRes?.rows || [])
      .slice()
      .sort((a, b) => (b.sales7dInr ?? b.salesTodayInr ?? 0) - (a.sales7dInr ?? a.salesTodayInr ?? 0));
    const logs = auditRes?.rows || [];

    workspaceEl.innerHTML = `
      <div class="ms-view-enter p1-stack">
        ${MallState.viewsAvailable === false ? `
          <div class="ms-card" style="padding:12px 16px;border-left:4px solid var(--orange);">
            <strong style="font-size:0.85rem;">SQL Migration Pending:</strong>
            <span style="font-size:0.82rem;color:var(--muted);">
              Showing fallback totals until <code>supabase/05_connected_flows.sql</code> views &amp; RPCs are approved and applied.
            </span>
          </div>
        ` : ''}

        <div class="ms-period-bar" style="margin-bottom:0;">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <span class="type-kicker">Single-Source DB Telemetry &middot; ${escapeHTML(getMallLabel())}</span>
            <span class="ms-status ms-status--healthy">${escapeHTML(formatRelativeSync(MallState.lastSyncedAt))}</span>
            <span class="ms-dt__subline">
              Snapshot: <strong>${latestSnap ? escapeHTML(formatConsistentDate(latestSnap)) : 'Live View'}</strong>
              ${snapStale ? ' (Live KPIs shown below)' : ''}
            </span>
          </div>
          <div class="p1-row">
            ${can(MallState.role, 'view.core') ? renderButton({ id: 'dashRefreshSnapBtn', label: "Refresh Today's Snapshot", variant: 'outline', size: 'sm', arrow: false }) : ''}
            ${renderButton({ id: 'dashQuickSaleBtn', label: 'Record Sale', variant: 'orange', size: 'sm' })}
          </div>
        </div>

        <div class="ms-kpi-strip" style="margin-bottom:0;">
          <div class="ms-kpi-card">
            <div class="ms-kpi-card__head">
              <span class="ms-kpi-card__label">MTD Gross Revenue</span>
              <span class="ms-status ms-status--healthy">Live</span>
            </div>
            <div class="ms-kpi-card__value" style="color:var(--brand-accent-text);">${escapeHTML(fmtMoney(kpis.mtd_revenue_inr))}</div>
            <div class="ms-kpi-card__sub">Today: ${escapeHTML(fmtMoney(kpis.sales_today_inr))} &middot; 7d: ${escapeHTML(fmtMoney(kpis.sales_7d_inr))}</div>
          </div>

          <div class="ms-kpi-card">
            <div class="ms-kpi-card__head">
              <span class="ms-kpi-card__label">Attention &amp; Low Stock</span>
              <span class="ms-status ${outTotalCount > 0 ? 'ms-status--critical' : lowCount > 0 ? 'ms-status--low' : 'ms-status--healthy'}">
                ${outOnlyCount} Out of Stock
              </span>
            </div>
            <div class="ms-kpi-card__value">${lowCount}</div>
            <div class="ms-kpi-card__sub">${escapeHTML(lowBreakdownParts.join(' · '))}</div>
            <div class="ms-kpi-card__sub" style="margin-top:2px;">${healthyCount} Healthy &middot; ${kpis.total_skus || 0} Total SKUs</div>
          </div>

          <div class="ms-kpi-card">
            <div class="ms-kpi-card__head">
              <span class="ms-kpi-card__label">Pending Purchase Orders</span>
              <span class="ms-status ${pendCount > 0 ? 'ms-status--low' : 'ms-status--healthy'}">${pendCount} Pending</span>
            </div>
            <div class="ms-kpi-card__value">${escapeHTML(fmtMoney(kpis.pending_po_value_inr))}</div>
            <div class="ms-kpi-card__sub">${kpis.open_po_count || 0} open orders (Pending / Approved / Shipped)</div>
          </div>

          <div class="ms-kpi-card">
            <div class="ms-kpi-card__head">
              <span class="ms-kpi-card__label">POS Online / Rent Alerts</span>
              <span class="ms-status ${overdueCount > 0 ? 'ms-status--critical' : 'ms-status--healthy'}">${overdueCount} Overdue</span>
            </div>
            <div class="ms-kpi-card__value">${activeStores} / ${totalStores}</div>
            <div class="ms-kpi-card__sub">Overdue Rent: ${escapeHTML(fmtMoney(kpis.overdue_rent_inr))} &middot; Staff on Duty: ${staffOnDuty}/${staffTotal}</div>
          </div>
        </div>

        <div class="ms-grid-12">
          <div class="ms-chart-card p1-col-7" style="margin-bottom:0;">
            <div class="ms-chart-card__head">
              <div>
                <span class="type-kicker">POS Daily Revenue Stream</span>
                <h2 style="font-size:1.08rem;text-transform:uppercase;margin-top:4px;">14-Day Sales Trajectory</h2>
              </div>
              <button type="button" id="dashGoSalesBtn" class="ms-dt__action-btn ms-dt__action-btn--accent">Open Sales</button>
            </div>
            ${renderSalesTrendSvg(salesRows)}
          </div>

          <div class="ms-card p1-col-5 p1-stack">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <div>
                <span class="type-kicker">Live Alerts &amp; Activity</span>
                <h2 style="font-size:1.08rem;text-transform:uppercase;margin-top:4px;">Recent Operational Events</h2>
              </div>
              <span class="ms-status ms-status--neutral">${logs.length} Events</span>
            </div>
            ${logs.length === 0
              ? `<p class="ms-dt__subline">No recent transactions or status transitions audited yet.</p>`
              : `<div class="p1-stack" style="gap:8px;">
                  ${logs.map((log) => `
                    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding-top:8px;border-top:1px solid var(--border);font-size:0.8rem;">
                      <div>
                        <strong style="text-transform:uppercase;">${escapeHTML(String(log.action || '').replace(/_/g, ' '))}</strong>
                        <div class="ms-dt__subline">${escapeHTML(displayText(log.category))} &middot; ${escapeHTML(displayText(log.mall_id))}</div>
                      </div>
                      <span class="ms-dt__subline">${escapeHTML(formatConsistentDate(log.created_at))}</span>
                    </div>
                  `).join('')}
                </div>`}
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(215px,1fr));gap:12px;">
          <div class="ms-card p1-stack" style="padding:16px;justify-content:space-between;">
            <div>
              <span class="type-kicker">01 / Inventory</span>
              <strong style="display:block;font-size:1.1rem;margin-top:4px;">${kpis.total_skus || 0} Total SKUs</strong>
              <p class="ms-dt__subline" style="margin-top:4px;">${lowCount} attention (${outOnlyCount} Out of Stock, ${critOnlyCount} Critical, ${lowBufCount} Low Buffer, ${expiredCount} Expired, ${expSoonCount} Expiring Soon) &middot; ${healthyCount} Healthy</p>
            </div>
            <button type="button" class="ms-dt__action-btn" data-dash-nav="/inventory">Open Inventory</button>
          </div>

          <div class="ms-card p1-stack" style="padding:16px;justify-content:space-between;">
            <div>
              <span class="type-kicker">02 / Reordering</span>
              <strong style="display:block;font-size:1.1rem;margin-top:4px;">${kpis.open_po_count || 0} Open POs</strong>
              <p class="ms-dt__subline" style="margin-top:4px;">${pendCount} pending (${escapeHTML(fmtMoney(kpis.pending_po_value_inr))}) &middot; ${reorderNeededCount} SKUs at/below reorder point</p>
            </div>
            <button type="button" class="ms-dt__action-btn" data-dash-nav="/reordering">Open Reordering</button>
          </div>

          <div class="ms-card p1-stack" style="padding:16px;justify-content:space-between;">
            <div>
              <span class="type-kicker">03 / Sales</span>
              <strong style="display:block;font-size:1.1rem;margin-top:4px;">${escapeHTML(fmtMoney(kpis.sales_today_inr))} Today</strong>
              <p class="ms-dt__subline" style="margin-top:4px;">${formatNullableNumber(kpis.mtd_units_sold)} units sold MTD</p>
            </div>
            <button type="button" class="ms-dt__action-btn" data-dash-nav="/sales">Open Sales</button>
          </div>

          <div class="ms-card p1-stack" style="padding:16px;justify-content:space-between;">
            <div>
              <span class="type-kicker">04 / Tenants</span>
              <strong style="display:block;font-size:1.1rem;margin-top:4px;">${totalStores} Active Stores</strong>
              <p class="ms-dt__subline" style="margin-top:4px;">${activeStores} POS online &middot; ${overdueCount} overdue rent</p>
            </div>
            <button type="button" class="ms-dt__action-btn" data-dash-nav="/tenants">Open Tenants</button>
          </div>

          <div class="ms-card p1-stack" style="padding:16px;justify-content:space-between;">
            <div>
              <span class="type-kicker">05 / Staff</span>
              <strong style="display:block;font-size:1.1rem;margin-top:4px;">${staffOnDuty} / ${staffTotal} On Duty</strong>
              <p class="ms-dt__subline" style="margin-top:4px;">Duty roster &amp; active floor audits</p>
            </div>
            <button type="button" class="ms-dt__action-btn" data-dash-nav="/staff">Open Staff</button>
          </div>
        </div>

        ${topStores.length ? `
          <div class="ms-card p1-stack">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <div>
                <span class="type-kicker">Store Health Snapshot (v_store_summary)</span>
                <h3 style="font-size:1rem;text-transform:uppercase;margin-top:4px;">Connected Store Telemetry</h3>
              </div>
              <button type="button" class="ms-dt__action-btn" data-dash-nav="/tenants">View All Stores</button>
            </div>
            <div class="ms-table-wrap">
              <table class="ms-table">
                <thead>
                  <tr>
                    <th scope="col">Store</th>
                    <th scope="col" class="ms-dt__num">SKUs / Low</th>
                    <th scope="col" class="ms-dt__num">Sales Today</th>
                    <th scope="col" class="ms-dt__num">7d Sales</th>
                    <th scope="col" class="ms-dt__num">Open POs</th>
                    <th scope="col">Stock Health</th>
                  </tr>
                </thead>
                <tbody>
                  ${topStores.map((st) => `
                    <tr>
                      <td><strong>${escapeHTML(displayText(st.name))}</strong> <span class="ms-dt__subline">(${escapeHTML(displayText(st.floor))})</span></td>
                      <td class="ms-dt__num">${escapeHTML(formatNullableNumber(st.skuCount))} / <strong style="color:${(st.lowStockSkuCount || 0) > 0 ? 'var(--status-low)' : 'inherit'};">${escapeHTML(formatNullableNumber(st.lowStockSkuCount))}</strong></td>
                      <td class="ms-dt__num">${escapeHTML(fmtMoney(st.salesTodayInr))}</td>
                      <td class="ms-dt__num"><strong>${escapeHTML(fmtMoney(st.sales7dInr))}</strong></td>
                      <td class="ms-dt__num">${escapeHTML(formatNullableNumber(st.openPoCount))}</td>
                      <td>${st.stockHealth !== null ? `${st.stockHealth}%` : '-'}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        ` : ''}
      </div>
    `;

    workspaceEl.querySelectorAll('[data-dash-nav]').forEach((btn) => {
      btn.addEventListener('click', () => navigate(btn.getAttribute('data-dash-nav')));
    });
    workspaceEl.querySelector('#dashGoSalesBtn')?.addEventListener('click', () => navigate('/sales'));
    workspaceEl.querySelector('#dashQuickSaleBtn')?.addEventListener('click', () => navigate('/sales?action=record-sale'));
    workspaceEl.querySelector('#dashRefreshSnapBtn')?.addEventListener('click', async (e) => {
      await withButtonFeedback(e.currentTarget, async () => {
        const res = await refreshDashboardSnapshot(MallState.selectedMall);
        ToastProvider.success(`Refreshed ${res?.stores_refreshed ?? 0} store snapshot(s) for today`);
        await renderDashboardView(workspaceEl);
      }, { loadingText: 'Syncing...', successText: 'Synced' });
    });
  } catch (err) {
    if (!workspaceEl.isConnected) return;
    workspaceEl.innerHTML = `
      <div class="ms-view-enter">
        ${renderErrorState({
          title: 'Unable to Load Dashboard KPIs',
          message: err?.message || 'Verify Supabase connection and retry.',
          retryId: 'dashRetryBtn',
          retryLabel: 'Retry Dashboard',
        })}
      </div>
    `;
    workspaceEl.querySelector('#dashRetryBtn')?.addEventListener('click', () => renderDashboardView(workspaceEl));
  }
}

export function refreshDashboardView() {
  renderDashboardView(document.getElementById('viewWorkspace'));
}
