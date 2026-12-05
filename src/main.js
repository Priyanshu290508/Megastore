/**
 * MEGASTORE — Application Entrypoint
 */

import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/app.css';
import './styles/landing.css';

import { MallState, subscribeState } from './core/state.js';
import { initTheme } from './core/theme.js';
import { ROUTES, initRouter } from './core/router.js';
import { renderSidebar, setMobileSidebarOpen } from './components/sidebar.js';
import { renderHeader, refreshHeaderBreadcrumbs } from './components/header.js';
import { initCommandPaletteShortcut } from './components/commandPalette.js';
import { renderGlobalErrorBanner } from './components/emptyErrorState.js';
import { renderNotFoundView } from './views/notFound.js';
import { renderLandingPage } from './views/landing.js';
import { renderModuleDetailPage } from './views/moduleDetail.js';
import {
  renderPhase1AppView,
  renderPhase1LoginPreview,
} from './views/phase1Preview.js';

const appRoot = document.getElementById('appRoot');
let shellMounted = false;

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
    renderPhase1LoginPreview(appRoot);
    return;
  }

  // Protected App Shell
  mountAppShell();
  renderSidebar(document.getElementById('msSidebar'));
  renderHeader(document.getElementById('msHeader'));
  renderGlobalErrorBanner(document.getElementById('globalErrorContainer'), MallState.error);
  renderPhase1AppView(document.getElementById('viewWorkspace'), viewName);
}

function bootstrap() {
  initTheme();
  initCommandPaletteShortcut();

  subscribeState((state, patch) => {
    const viewName = state.route?.view;

    if ('activeDrawer' in patch && shellMounted) {
      refreshHeaderBreadcrumbs();
      return;
    }

    if (viewName === 'landing' || viewName === 'module-detail') return;

    if ('theme' in patch || 'selectedMall' in patch || 'role' in patch || 'currency' in patch) {
      if (viewName && !['route'].includes(Object.keys(patch)[0])) {
        renderActiveRoute(viewName, ROUTES[viewName], state.route?.query, state.route?.params);
      }
    }
  });

  initRouter((viewName, routeDef, query, params) => {
    renderActiveRoute(viewName, routeDef, query, params);
  });
}

bootstrap();
