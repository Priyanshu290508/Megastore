/**
 * MEGASTORE — Application Entrypoint
 */

import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/app.css';
import './styles/landing.css';

import { MallState, subscribeState, updateState } from './core/state.js';
import { initTheme } from './core/theme.js';
import { ROUTES, initRouter, navigate, parseLocation, setAuthGuard } from './core/router.js';
import { can } from './core/permissions.js';
import { renderSidebar, setMobileSidebarOpen } from './components/sidebar.js';
import { renderHeader, refreshHeaderBreadcrumbs } from './components/header.js';
import { initCommandPaletteShortcut } from './components/commandPalette.js';
import { openCsvImporterModal } from './components/importerModal.js';
import { renderGlobalErrorBanner, renderLoadingSkeleton } from './components/emptyErrorState.js';
import { ToastProvider } from './utils/toast.js';
import { initAuthSession, signOut } from './services/auth.js';
import { fetchMallBootstrap } from './services/api.js';
import { renderNotFoundView } from './views/notFound.js';
import { renderLandingPage } from './views/landing.js';
import { renderModuleDetailPage } from './views/moduleDetail.js';
import { renderLoginView } from './views/login.js';
import { renderWorkspaceStatusView } from './views/workspaceStatus.js';

const appRoot = document.getElementById('appRoot');
let shellMounted = false;
let initialSyncTriggered = false;

function handleProtectedSync() {
  if (!MallState.user) return;
  fetchMallBootstrap(MallState.selectedMall).catch((err) => {
    ToastProvider.error(err?.message || 'Unable to sync Supabase workspace.');
  });
}

function handleOpenImporter() {
  if (!can(MallState.role, 'dataset.upload')) {
    ToastProvider.warning(`Permission denied: role "${MallState.role}" cannot upload datasets.`);
    return;
  }
  openCsvImporterModal();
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

  if (viewName === 'login') {
    shellMounted = false;
    renderLoginView(appRoot, query);
    return;
  }

  // Protected App Shell
  mountAppShell();
  renderSidebar(document.getElementById('msSidebar'), {
    onCreateOrder: () => navigate('/reordering'),
    onLogout: () => signOut(),
  });
  renderHeader(document.getElementById('msHeader'), {
    onRefresh: handleProtectedSync,
    onUploadCSV: handleOpenImporter,
    onLogout: () => signOut(),
  });
  // Avoid rendering duplicate error boxes when full-page sync error state is active.
  const showTopBanner = Boolean(MallState.error && MallState.lastSyncedAt);
  renderGlobalErrorBanner(
    document.getElementById('globalErrorContainer'),
    showTopBanner ? MallState.error : '',
    handleProtectedSync
  );

  if (MallState.user && !initialSyncTriggered && !MallState.loading && !MallState.lastSyncedAt) {
    initialSyncTriggered = true;
    handleProtectedSync();
  }

  renderWorkspaceStatusView(document.getElementById('viewWorkspace'), viewName);
}

function installAuthGuard() {
  setAuthGuard((nextView, parsed) => {
    const def = ROUTES[nextView] || ROUTES['not-found'];

    if (!def.isPublic && !MallState.user) {
      const nextPath = parsed?.pathname && parsed.pathname !== '/login' ? parsed.pathname : '/dashboard';
      return {
        view: 'login',
        query: { next: nextPath },
        replace: true,
      };
    }

    if (nextView === 'login' && MallState.user && parsed?.query?.mode !== 'recovery') {
      const requested = String(parsed?.query?.next || '').trim();
      const safeTarget = requested.startsWith('/') && !requested.startsWith('//') ? requested : '/dashboard';
      const targetParsed = parseLocation(safeTarget);
      return {
        view: targetParsed.view !== 'login' ? targetParsed.view : 'dashboard',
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

  // Avoid flashing the app shell before Supabase auth session check completes on protected routes.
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

    if (!viewName || viewName === 'landing' || viewName === 'module-detail' || viewName === 'login') return;

    if ('selectedMall' in patch && state.user) {
      handleProtectedSync();
      return;
    }

    if ('user' in patch && !state.user) {
      initialSyncTriggered = false;
      const currentDef = ROUTES[viewName];
      if (currentDef && !currentDef.isPublic) {
        navigate(`/login?next=${encodeURIComponent(state.route?.path || '/dashboard')}`, { replace: true });
        return;
      }
    }

    const rerenderKeys = [
      'theme',
      'selectedMall',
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
