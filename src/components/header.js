/**
 * MEGASTORE — Two-Row Sticky Operations Header
 * Row 1 (Utility): Mobile toggle, Search (Ctrl+K), Mall Switcher, Date chip,
 *   Refresh button, Notifications dropdown, Theme toggle, Profile dropdown.
 * Row 2 (Page): Dynamic Breadcrumbs, Title & Subtitle, Upload CSV, Export dropdown, Primary CTA.
 */

import { MALL_OPTIONS, MallState, updateState } from '../core/state.js';
import { ROUTES, navigate } from '../core/router.js';
import { renderBreadcrumbs } from '../core/breadcrumbs.js';
import { toggleTheme } from '../core/theme.js';
import { can } from '../core/permissions.js';
import { escapeHTML, formatShortDate } from '../utils/formatters.js';
import { ToastProvider } from '../utils/toast.js';
import { openCommandPalette } from './commandPalette.js';
import { openSettingsModal } from './modal.js';
import { setMobileSidebarOpen } from './sidebar.js';
import { renderButton } from './button.js';

const VIEW_PRIMARY_CTA = {
  dashboard: { label: 'New Purchase Order', action: 'reordering' },
  inventory: { label: 'Add SKU Product', action: 'add-sku' },
  reordering: { label: 'Batch Reorder Low Stock', action: 'batch-reorder' },
  sales: { label: 'Export Sales PDF', action: 'export-sales' },
  staff: { label: 'Schedule Staff', action: 'schedule-staff' },
  tenants: { label: 'Onboard Tenant', action: 'onboard-tenant' },
  export: { label: 'Full Report (PDF)', action: 'full-report' },
  profile: { label: 'Save Changes', action: 'save-profile' },
};

let docClickBound = false;

export function renderHeader(containerEl, {
  onRefresh,
  onUploadCSV,
  onExport,
  onPrimaryAction,
  onLogout,
} = {}) {
  if (!containerEl) return;

  const view = MallState.route?.view || 'dashboard';
  const routeDef = ROUTES[view] || ROUTES.dashboard;
  const primaryCta = VIEW_PRIMARY_CTA[view];
  const isDark = MallState.theme === 'dark';
  const canUpload = can(MallState.role, 'dataset.upload');

  const critAlerts = (MallState.products || []).filter((p) => Number(p.stock) < Number(p.minBuffer || 10) * 0.5).length;
  const overdueTenants = (MallState.tenants || []).filter((t) => String(t.rentStatus || '').toLowerCase() === 'overdue').length;
  const pendingPos = (MallState.purchaseOrders || []).filter((po) => po.status === 'Pending').length;
  const activeAlertCount = critAlerts + overdueTenants + pendingPos;

  containerEl.innerHTML = `
    <div class="ms-header__utility">
      <div class="ms-header__utility-left">
        <button type="button" id="mobileMenuBtn" class="ms-btn ms-btn--outline ms-btn--icon ms-mobile-menu-btn" aria-label="Open navigation menu">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
            <line x1="3" y1="6" x2="21" y2="6"></line>
            <line x1="3" y1="12" x2="21" y2="12"></line>
            <line x1="3" y1="18" x2="21" y2="18"></line>
          </svg>
        </button>

        <button type="button" id="headerGlobalSearchBtn" class="ms-search-trigger" aria-label="Open global command palette">
          <span style="display:inline-flex;align-items:center;gap:8px;overflow:hidden;">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
              <circle cx="11" cy="11" r="8"></circle>
              <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            </svg>
            <span>Search Megastore...</span>
          </span>
          <span class="ms-kbd">Ctrl K</span>
        </button>

        <select id="headerMallSelector" class="ms-select ms-mall-select" aria-label="Select Mall Property">
          ${MALL_OPTIONS.map((m) => `<option value="${escapeHTML(m.id)}" ${MallState.selectedMall === m.id ? 'selected' : ''}>${escapeHTML(m.label)}</option>`).join('')}
        </select>

        <span class="ms-date-chip" id="headerLiveDate">${escapeHTML(formatShortDate(new Date()))}</span>
      </div>

      <div class="ms-header__utility-right">
        <button type="button" id="headerRefreshDataBtn" class="ms-btn ms-btn--outline ms-btn--sm" title="Refresh Supabase data">
          <span class="ms-btn__fill" aria-hidden="true"></span>
          <span class="ms-btn__label">Refresh</span>
        </button>

        <div class="ms-dropdown-wrap">
          <button type="button" id="headerNotificationBtn" class="ms-btn ms-btn--outline ms-btn--icon" aria-label="Notifications" aria-expanded="false">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" aria-hidden="true">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
              <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
            </svg>
            <span id="notificationBadge" class="ms-badge-dot"></span>
          </button>
          <div id="notificationDropdown" class="ms-dropdown" style="min-width:290px;" role="menu">
            <div style="padding:8px 10px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;">
              <strong style="font-size:0.78rem;text-transform:uppercase;letter-spacing:0.06em;">Live Alerts</strong>
              <span class="ms-status ${activeAlertCount > 0 ? 'ms-status--low' : 'ms-status--neutral'}">${activeAlertCount} Active</span>
            </div>
            <div style="padding:12px 10px;font-size:0.8125rem;color:var(--muted);display:flex;flex-direction:column;gap:6px;">
              ${activeAlertCount > 0
                ? `
                  <span>&bull; Critical low-stock SKUs: <strong>${critAlerts}</strong></span>
                  <span>&bull; Overdue tenant rents: <strong>${overdueTenants}</strong></span>
                  <span>&bull; Pending PO approvals: <strong>${pendingPos}</strong></span>
                `
                : '<span>No critical stock, overdue rent, or pending PO alerts.</span>'}
            </div>
          </div>
        </div>

        <button type="button" id="headerThemeToggleBtn" class="ms-btn ms-btn--outline ms-btn--icon" aria-label="Toggle Light or Dark theme" title="Toggle Light / Dark theme">
          ${isDark
            ? `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" aria-hidden="true"><circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line></svg>`
            : `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>`}
        </button>

        <div class="ms-dropdown-wrap">
          <button type="button" id="headerProfileBtn" class="ms-btn ms-btn--outline ms-btn--sm" aria-expanded="false">
            <span class="ms-btn__fill" aria-hidden="true"></span>
            <span class="ms-btn__label">${escapeHTML(MallState.role || 'Account')}</span>
          </button>
          <div id="headerProfileDropdown" class="ms-dropdown" role="menu">
            <button type="button" class="ms-dropdown__item" data-profile-action="profile">My Profile</button>
            <button type="button" class="ms-dropdown__item" data-profile-action="settings">Inventory Settings</button>
            <button type="button" class="ms-dropdown__item" data-profile-action="theme">Switch to ${isDark ? 'Light' : 'Dark'} Mode</button>
            <button type="button" class="ms-dropdown__item" data-profile-action="logout" style="color:var(--status-critical);">Sign Out</button>
          </div>
        </div>
      </div>
    </div>

    <div class="ms-header__page">
      <div class="ms-header__title-group">
        <div id="headerBreadcrumbMount"></div>
        <h1 id="pageMainTitle" class="ms-header__title">${escapeHTML(routeDef.pageTitle)}</h1>
        <p id="pageMainSubtitle" class="ms-header__subtitle">${escapeHTML(routeDef.subtitle)}</p>
      </div>

      <div class="ms-header__actions">
        ${canUpload ? renderButton({ id: 'headerUploadCsvBtn', label: 'Upload CSV', variant: 'outline', size: 'sm', arrow: false }) : ''}

        <div class="ms-dropdown-wrap">
          ${renderButton({ id: 'headerExportBtn', label: 'Export', variant: 'outline', size: 'sm' })}
          <div id="headerExportDropdown" class="ms-dropdown" role="menu">
            <button type="button" class="ms-dropdown__item" data-export-fmt="csv">Export Filtered CSV</button>
            <button type="button" class="ms-dropdown__item" data-export-fmt="xlsx">Export Excel (.xlsx)</button>
            <button type="button" class="ms-dropdown__item" data-export-fmt="pdf">Export PDF Report</button>
          </div>
        </div>

        ${primaryCta ? renderButton({ id: 'headerPrimaryCtaBtn', label: primaryCta.label, variant: 'orange', size: 'sm', magnetic: true }) : ''}
      </div>
    </div>
  `;

  // Mount dynamic breadcrumbs
  const crumbMount = containerEl.querySelector('#headerBreadcrumbMount');
  renderBreadcrumbs(crumbMount, MallState);

  // Wire event listeners
  containerEl.querySelector('#mobileMenuBtn')?.addEventListener('click', () => setMobileSidebarOpen(true));
  containerEl.querySelector('#headerGlobalSearchBtn')?.addEventListener('click', openCommandPalette);

  containerEl.querySelector('#headerMallSelector')?.addEventListener('change', (e) => {
    updateState({ selectedMall: e.target.value });
    ToastProvider.info(`Workspace scoped to ${e.target.value}`);
  });

  containerEl.querySelector('#headerRefreshDataBtn')?.addEventListener('click', () => {
    if (typeof onRefresh === 'function') onRefresh();
    else ToastProvider.info('Syncing Supabase workspace...');
  });

  containerEl.querySelector('#headerThemeToggleBtn')?.addEventListener('click', () => {
    const next = toggleTheme();
    ToastProvider.info(`Theme: ${next}`);
  });

  containerEl.querySelector('#headerUploadCsvBtn')?.addEventListener('click', () => {
    if (typeof onUploadCSV === 'function') onUploadCSV();
    else ToastProvider.info('CSV/Excel batch uploader connects in Phase 6');
  });

  // Dropdown toggles
  const notifBtn = containerEl.querySelector('#headerNotificationBtn');
  const notifMenu = containerEl.querySelector('#notificationDropdown');
  const profileBtn = containerEl.querySelector('#headerProfileBtn');
  const profileMenu = containerEl.querySelector('#headerProfileDropdown');
  const exportBtn = containerEl.querySelector('#headerExportBtn');
  const exportMenu = containerEl.querySelector('#headerExportDropdown');

  const closeAllDropdowns = () => {
    [notifMenu, profileMenu, exportMenu].forEach((m) => m?.classList.remove('is-open'));
    [notifBtn, profileBtn].forEach((b) => b?.setAttribute('aria-expanded', 'false'));
  };

  notifBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = !notifMenu.classList.contains('is-open');
    closeAllDropdowns();
    notifMenu.classList.toggle('is-open', opening);
    notifBtn.setAttribute('aria-expanded', String(opening));
  });

  profileBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = !profileMenu.classList.contains('is-open');
    closeAllDropdowns();
    profileMenu.classList.toggle('is-open', opening);
    profileBtn.setAttribute('aria-expanded', String(opening));
  });

  exportBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = !exportMenu.classList.contains('is-open');
    closeAllDropdowns();
    exportMenu.classList.toggle('is-open', opening);
  });

  profileMenu?.querySelectorAll('[data-profile-action]').forEach((item) => {
    item.addEventListener('click', () => {
      closeAllDropdowns();
      const act = item.getAttribute('data-profile-action');
      if (act === 'profile') navigate('/profile');
      else if (act === 'settings') openSettingsModal();
      else if (act === 'theme') toggleTheme();
      else if (act === 'logout') {
        if (typeof onLogout === 'function') onLogout();
        else navigate('/login');
      }
    });
  });

  exportMenu?.querySelectorAll('[data-export-fmt]').forEach((item) => {
    item.addEventListener('click', () => {
      closeAllDropdowns();
      const fmt = item.getAttribute('data-export-fmt');
      if (typeof onExport === 'function') onExport(fmt);
      else ToastProvider.info(`Export (${fmt.toUpperCase()}) connects to live data in Phases 4–6`);
    });
  });

  containerEl.querySelector('#headerPrimaryCtaBtn')?.addEventListener('click', () => {
    if (typeof onPrimaryAction === 'function') onPrimaryAction(primaryCta.action);
    else ToastProvider.info(`${primaryCta.label} connects in Phase 4–5`);
  });

  if (!docClickBound) {
    docClickBound = true;
    document.addEventListener('click', () => {
      document.querySelectorAll('.ms-dropdown.is-open').forEach((m) => m.classList.remove('is-open'));
    });
  }
}

export function refreshHeaderBreadcrumbs() {
  const mount = document.getElementById('headerBreadcrumbMount');
  if (mount) renderBreadcrumbs(mount, MallState);
}
