/**
 * MEGASTORE — Application Entrypoint
 */

import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/app.css';
import './styles/landing.css';

import { MallState, formatRelativeSync, hasNoAssignedMall, subscribeState, updateState } from './core/state.js';
import { initTheme } from './core/theme.js';
import { ROUTES, initRouter, navigate, parseLocation, setAuthGuard } from './core/router.js';
import { can } from './core/permissions.js';
import { renderSidebar, setMobileSidebarOpen } from './components/sidebar.js';
import { renderHeader, refreshHeaderBreadcrumbs } from './components/header.js';
import { initCommandPaletteShortcut } from './components/commandPalette.js';
import { openCsvImporterModal } from './components/importerModal.js';
import { renderEmptyState, renderGlobalErrorBanner, renderLoadingSkeleton } from './components/emptyErrorState.js';
import { ToastProvider } from './utils/toast.js';
import { initAuthSession, refreshMyAccess, signOut } from './services/auth.js';
import { fetchDashboardLiveKpis, fetchMallBootstrap } from './services/api.js';
import { startRealtimeSync, stopRealtimeSync } from './services/realtime.js';
import { renderNotFoundView } from './views/notFound.js';
import { renderLandingPage } from './views/landing.js';
import { renderModuleDetailPage } from './views/moduleDetail.js';
import { renderLoginView } from './views/login.js';
import { renderWorkspaceStatusView } from './views/workspaceStatus.js';
import { refreshDashboardView, renderDashboardView } from './views/dashboard.js';
import {
  exportInventorySnapshot,
  openAddSkuModal,
  refreshInventoryTable,
  renderInventoryView,
} from './views/inventory.js';
import {
  exportReorderingSnapshot,
  openBatchReorderModal,
  refreshReorderingTable,
  renderReorderingView,
} from './views/reordering.js';
import {
  exportSalesSnapshot,
  refreshSalesView,
  renderSalesView,
} from './views/sales.js';
import {
  exportTenantsSnapshot,
  openOnboardTenantModal,
  refreshTenantsView,
  renderTenantsView,
} from './views/tenants.js';
import {
  exportStaffSnapshot,
  openStaffModal,
  refreshStaffView,
  renderStaffView,
} from './views/staff.js';
import {
  refreshExportView,
  renderExportView,
  runExportAction,
} from './views/export.js';
import {
  refreshProfileView,
  renderProfileView,
  saveActiveProfileForm,
} from './views/profile.js';
import {
  refreshUsersView,
  renderUsersView,
} from './views/users.js';

const appRoot = document.getElementById('appRoot');
let shellMounted = false;
let initialSyncTriggered = false;
let syncTickerStarted = false;

const SELF_MANAGED_VIEWS = new Set(['dashboard', 'inventory', 'reordering', 'sales', 'tenants', 'staff', 'export', 'profile', 'users']);

const VIEW_DEFAULT_DATASET = {
  inventory: 'inventory',
  reordering: 'reordering',
  sales: 'sales',
  tenants: 'tenants',
  staff: 'staff',
};

function renderWaitingForAccess(workspaceEl, viewName) {
  if (!workspaceEl) return;
  workspaceEl.innerHTML = `
    <div class="ms-view-enter p1-stack">
      ${renderEmptyState({
        title: 'Waiting for Mall Access',
        message: 'Your account is waiting for access. Ask an Admin to assign you to a mall.',
        actionLabel: 'Refresh Access',
        actionId: 'wsRefreshMallAccessBtn',
      })}
      <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;">
        <button type="button" id="wsOpenProfileWaitBtn" class="ms-btn ms-btn--outline ms-btn--sm">My Profile</button>
        <button type="button" id="wsSignOutWaitBtn" class="ms-btn ms-btn--ghost ms-btn--sm">Sign Out</button>
      </div>
    </div>
  `;
  workspaceEl.querySelector('#wsRefreshMallAccessBtn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn) btn.disabled = true;
    try {
      const updated = await refreshMyAccess();
      renderShellChrome(viewName);
      if (updated && (updated.assignedMalls?.length || updated.isPlatformAdmin)) {
        ToastProvider.success('Mall access verified.');
        initialSyncTriggered = false;
        handleProtectedSync();
        refreshActivePage(viewName);
      } else {
        ToastProvider.info('Still waiting for an Admin to assign a mall.');
        if (btn) btn.disabled = false;
      }
    } catch (err) {
      ToastProvider.error(err?.message || 'Unable to verify mall access.');
      if (btn) btn.disabled = false;
    }
  });
  workspaceEl.querySelector('#wsOpenProfileWaitBtn')?.addEventListener('click', () => navigate('/profile'));
  workspaceEl.querySelector('#wsSignOutWaitBtn')?.addEventListener('click', () => signOut());
}

function refreshActivePage(viewName) {
  const workspaceEl = document.getElementById('viewWorkspace');
  if (hasNoAssignedMall() && viewName !== 'profile' && viewName !== 'users') {
    renderWaitingForAccess(workspaceEl, viewName);
    return;
  }
  if (viewName === 'dashboard') refreshDashboardView();
  else if (viewName === 'inventory') refreshInventoryTable();
  else if (viewName === 'reordering') refreshReorderingTable();
  else if (viewName === 'sales') refreshSalesView();
  else if (viewName === 'tenants') refreshTenantsView();
  else if (viewName === 'staff') refreshStaffView();
  else if (viewName === 'export') refreshExportView();
  else if (viewName === 'profile') refreshProfileView();
  else if (viewName === 'users') refreshUsersView();
}

function handleProtectedSync() {
  if (!MallState.user || hasNoAssignedMall()) return;
  Promise.all([
    fetchMallBootstrap(MallState.selectedMall),
    fetchDashboardLiveKpis(MallState.selectedMall).catch(() => null),
  ]).catch((err) => {
    ToastProvider.error(err?.message || 'Unable to sync Supabase workspace.');
  });
}

function ensureSyncRuntime() {
  if (!MallState.user) return;
  startRealtimeSync((affectedModules) => {
    const viewName = MallState.route?.view;
    fetchDashboardLiveKpis(MallState.selectedMall).catch(() => null);
    if (viewName && affectedModules.includes(viewName)) {
      refreshActivePage(viewName);
    }
  });
  if (!syncTickerStarted) {
    syncTickerStarted = true;
    setInterval(() => {
      const badge = document.getElementById('headerLiveSyncBadge');
      if (badge && MallState.lastSyncedAt) {
        const label = formatRelativeSync(MallState.lastSyncedAt);
        const textEl = badge.querySelector('.ms-sync-status__text');
        if (textEl) textEl.textContent = label;
        badge.setAttribute('title', label);
        badge.setAttribute('aria-label', label);
      }
    }, 30000);
  }
}

function handleOpenImporter() {
  if (!can(MallState.role, 'dataset.upload')) {
    ToastProvider.warning(`Permission denied: role "${MallState.role}" cannot upload datasets.`);
    return;
  }
  const view = MallState.route?.view;
  const defaultDataset = VIEW_DEFAULT_DATASET[view] || 'tenants';
  openCsvImporterModal(defaultDataset, () => refreshActivePage(view));
}

function handleHeaderExport(viewName, fmt) {
  if (viewName === 'inventory') exportInventorySnapshot(fmt);
  else if (viewName === 'reordering') exportReorderingSnapshot(fmt);
  else if (viewName === 'sales') exportSalesSnapshot(fmt);
  else if (viewName === 'tenants') exportTenantsSnapshot(fmt);
  else if (viewName === 'staff') exportStaffSnapshot(fmt);
  else ToastProvider.info('Select a dataset module or use Export Center.');
}

function handlePrimaryCta(viewName, action) {
  if (viewName === 'inventory' && action === 'add-sku') openAddSkuModal();
  else if (viewName === 'reordering' && action === 'batch-reorder') openBatchReorderModal();
  else if (viewName === 'sales' && action === 'export-sales') exportSalesSnapshot('pdf');
  else if (viewName === 'tenants' && action === 'onboard-tenant') openOnboardTenantModal(null, refreshTenantsView);
  else if (viewName === 'staff' && action === 'schedule-staff') openStaffModal(null);
  else if (viewName === 'export' && action === 'full-report') runExportAction('full-pdf');
  else if (viewName === 'profile' && action === 'save-profile') saveActiveProfileForm();
  else ToastProvider.info('Open the relevant operations view to continue.');
}

function mountAppShell() {
  if (shellMounted && document.getElementById('appLayout')) return;
  shellMounted = true;

  appRoot.innerHTML = `
    <div id="appLayout" class="app-layout">
      <div id="sidebarBackdrop" class="ms-sidebar-backdrop"></div>
      <aside id="msSidebar" class="ms-sidebar"></aside>
      <main class="ms-main">
        <header id="msHeader" class="ms-header"></header>
        <div class="ms-workspace">
          <div id="globalErrorContainer"></div>
          <div id="viewWorkspace"></div>
        </div>
      </main>
    </div>
  `;

  document.getElementById('sidebarBackdrop')?.addEventListener('click', () => {
    setMobileSidebarOpen(false);
  });
}

function renderShellChrome(viewName) {
  renderSidebar(document.getElementById('msSidebar'), {
    onCreateOrder: () => navigate('/reordering'),
    onLogout: () => signOut(),
  });
  renderHeader(document.getElementById('msHeader'), {
    onRefresh: () => {
      handleProtectedSync();
      refreshActivePage(viewName);
    },
    onUploadCSV: handleOpenImporter,
    onExport: (fmt) => handleHeaderExport(viewName, fmt),
    onPrimaryAction: (act) => handlePrimaryCta(viewName, act),
    onLogout: () => signOut(),
  });

  const showTopBanner = Boolean(
    MallState.error && (MallState.lastSyncedAt || SELF_MANAGED_VIEWS.has(viewName))
  );
  renderGlobalErrorBanner(
    document.getElementById('globalErrorContainer'),
    showTopBanner ? MallState.error : '',
    handleProtectedSync
  );
}

function renderActiveRoute(viewName, routeDef, query = {}, params = {}) {
  if (!routeDef || !ROUTES[viewName] || viewName === 'not-found') {
    shellMounted = false;
    renderNotFoundView(appRoot);
    return;
  }

  if (viewName === 'landing') {
    shellMounted = false;
    renderLandingPage(appRoot);
    return;
  }

  if (viewName === 'module-detail') {
    shellMounted = false;
    renderModuleDetailPage(appRoot, params.slug || 'inventory');
    return;
  }

  if (viewName === 'login' || viewName === 'signup') {
    shellMounted = false;
    renderLoginView(appRoot, query, { initialMode: viewName === 'signup' ? 'signup' : '' });
    return;
  }

  mountAppShell();
  renderShellChrome(viewName);

  const workspaceEl = document.getElementById('viewWorkspace');
  if (hasNoAssignedMall() && viewName !== 'profile' && viewName !== 'users') {
    renderWaitingForAccess(workspaceEl, viewName);
    return;
  }

  ensureSyncRuntime();

  if (MallState.user && !initialSyncTriggered && !MallState.loading && !MallState.lastSyncedAt) {
    initialSyncTriggered = true;
    handleProtectedSync();
  }

  if (viewName === 'dashboard') renderDashboardView(workspaceEl);
  else if (viewName === 'inventory') renderInventoryView(workspaceEl);
  else if (viewName === 'reordering') renderReorderingView(workspaceEl);
  else if (viewName === 'sales') renderSalesView(workspaceEl);
  else if (viewName === 'tenants') renderTenantsView(workspaceEl);
  else if (viewName === 'staff') renderStaffView(workspaceEl);
  else if (viewName === 'export') renderExportView(workspaceEl);
  else if (viewName === 'profile') renderProfileView(workspaceEl);
  else if (viewName === 'users') renderUsersView(workspaceEl);
  else renderWorkspaceStatusView(workspaceEl, viewName);
}

function installAuthGuard() {
  setAuthGuard((nextView, parsed) => {
    const def = ROUTES[nextView] || ROUTES['not-found'];

    if (!def.isPublic && !MallState.user) {
      const nextPath = parsed?.pathname && parsed.pathname !== '/login' && parsed.pathname !== '/signup' ? parsed.pathname : '/dashboard';
      return {
        view: 'login',
        query: { next: nextPath },
        replace: true,
      };
    }

    if (nextView === 'users' && MallState.authReady && MallState.user && !can(MallState.role, 'settings.global')) {
      ToastProvider.warning('Admin access required to open User Management.');
      return {
        view: 'dashboard',
        query: {},
        replace: true,
      };
    }

    if ((nextView === 'login' || nextView === 'signup') && MallState.user && parsed?.query?.mode !== 'recovery') {
      const requested = String(parsed?.query?.next || '').trim();
      const safeTarget = requested.startsWith('/') && !requested.startsWith('//') ? requested : '/dashboard';
      const targetParsed = parseLocation(safeTarget);
      return {
        view: targetParsed.view !== 'login' && targetParsed.view !== 'signup' ? targetParsed.view : 'dashboard',
        query: targetParsed.query || {},
        replace: true,
      };
    }

    return nextView;
  });
}

async function bootstrap() {
  initTheme();
  initCommandPaletteShortcut();
  installAuthGuard();

  const initialParsed = parseLocation();
  const initialDef = ROUTES[initialParsed.view] || ROUTES['not-found'];

  if (!initialDef.isPublic) {
    appRoot.innerHTML = `
      <div style="min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--bg);">
        <div style="width:min(460px,100%);">
          ${renderLoadingSkeleton(3)}
          <p style="text-align:center;font-size:0.82rem;color:var(--muted);margin-top:12px;">
            Checking Supabase session (8s timeout guard)...
          </p>
        </div>
      </div>
    `;
    await initAuthSession();
  } else {
    initAuthSession().catch((err) => {
      updateState({ authReady: true, error: err?.message || 'Session check failed.' });
    });
  }

  subscribeState((state, patch) => {
    const viewName = state.route?.view;

    if ('activeDrawer' in patch && shellMounted) {
      refreshHeaderBreadcrumbs();
      return;
    }

    if (!viewName || viewName === 'landing' || viewName === 'module-detail' || viewName === 'login' || viewName === 'signup') return;

    if ('assignedMalls' in patch && state.user) {
      renderShellChrome(viewName);
      if (hasNoAssignedMall() && viewName !== 'profile' && viewName !== 'users') {
        renderWaitingForAccess(document.getElementById('viewWorkspace'), viewName);
      } else {
        handleProtectedSync();
        refreshActivePage(viewName);
      }
      return;
    }

    if ('selectedMall' in patch && state.user) {
      handleProtectedSync();
      refreshActivePage(viewName);
      return;
    }

    if ('user' in patch && !state.user) {
      initialSyncTriggered = false;
      stopRealtimeSync();
      const currentDef = ROUTES[viewName];
      if (currentDef && !currentDef.isPublic) {
        navigate(`/login?next=${encodeURIComponent(state.route?.path || '/dashboard')}`, { replace: true });
        return;
      }
    }

    // Preserve active DataTable search/filter/page state during background bootstrap refreshes
    if (SELF_MANAGED_VIEWS.has(viewName)) {
      if ('theme' in patch || 'role' in patch || 'currency' in patch) {
        renderActiveRoute(viewName, ROUTES[viewName], state.route?.query, state.route?.params);
        return;
      }
      const shellKeys = ['profile', 'products', 'tenants', 'purchaseOrders', 'liveKpis', 'lastSyncedAt', 'error'];
      if (shellKeys.some((k) => k in patch)) {
        renderShellChrome(viewName);
      }
      return;
    }

    const rerenderKeys = [
      'theme',
      'role',
      'currency',
      'profile',
      'loading',
      'error',
      'lastSyncedAt',
      'products',
      'purchaseOrders',
      'tenants',
      'staff',
      'salesDaily',
      'kpiSnapshots',
    ];
    if (rerenderKeys.some((k) => k in patch) && !('route' in patch)) {
      renderActiveRoute(viewName, ROUTES[viewName], state.route?.query, state.route?.params);
    }
  });

  initRouter((viewName, routeDef, query, params) => {
    renderActiveRoute(viewName, routeDef, query, params);
  });
}

bootstrap();
