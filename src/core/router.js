/**
 * MEGASTORE — History API SPA Router & Lifecycle Manager
 * Supports all public routes (/, /modules/:slug, /login), protected views, and 404.
 * Runs cleanup callbacks (e.g. GSAP ScrollTriggers & Lenis) on every route change.
 */

import { MallState, updateState } from './state.js';
import { playSlashWipe } from '../utils/motion.js';
import { cleanupClickTransition, hideViewCursor, playSlantedClickTransition } from '../utils/transition.js';

export const ROUTES = {
  landing: {
    path: '/',
    title: 'Megastore — Mall Operations & Inventory Platform',
    pageTitle: 'Megastore',
    subtitle: 'Multi-tenant mall operations',
    isPublic: true,
    showBreadcrumbs: false,
  },
  'module-detail': {
    path: '/modules',
    title: 'Module — Megastore',
    pageTitle: 'Modules',
    subtitle: 'Megastore operational capability',
    isPublic: true,
    showBreadcrumbs: true,
  },
  login: {
    path: '/login',
    title: 'Sign In — Megastore',
    pageTitle: 'Sign In',
    subtitle: 'Authenticate with your Megastore workspace account',
    isPublic: true,
    showBreadcrumbs: false,
  },
  signup: {
    path: '/signup',
    title: 'Create Account — Megastore',
    pageTitle: 'Create Account',
    subtitle: 'Register a new Megastore workspace account (starts as Staff)',
    isPublic: true,
    showBreadcrumbs: true,
  },
  dashboard: {
    path: '/dashboard',
    title: 'Executive Dashboard — Megastore',
    pageTitle: 'Executive Dashboard',
    subtitle: 'Real-time multi-mall KPIs, sales trend & module health',
    isPublic: false,
    showBreadcrumbs: true,
  },
  inventory: {
    path: '/inventory',
    title: 'Inventory Management — Megastore',
    pageTitle: 'Inventory Management',
    subtitle: 'Multi-batch SKU stock, safety buffers & expiry telemetry',
    isPublic: false,
    showBreadcrumbs: true,
  },
  reordering: {
    path: '/reordering',
    title: 'Reordering System — Megastore',
    pageTitle: 'Reordering System',
    subtitle: 'Purchase order lifecycle, vendor SLAs & automated replenishment',
    isPublic: false,
    showBreadcrumbs: true,
  },
  sales: {
    path: '/sales',
    title: 'Manage Sales — Megastore',
    pageTitle: 'Manage Sales',
    subtitle: 'POS revenue analytics, store leaderboard & 7-day trends',
    isPublic: false,
    showBreadcrumbs: true,
  },
  tenants: {
    path: '/tenants',
    title: 'Tenant Stores — Megastore',
    pageTitle: 'Tenant Stores',
    subtitle: 'Store directory, lease status, POS heartbeats & rent overview',
    isPublic: false,
    showBreadcrumbs: true,
  },
  staff: {
    path: '/staff',
    title: 'Staff Management — Megastore',
    pageTitle: 'Staff Management',
    subtitle: 'Duty roster, zone coverage & active store audits',
    isPublic: false,
    showBreadcrumbs: true,
  },
  export: {
    path: '/export',
    title: 'Export Center — Megastore',
    pageTitle: 'Export Center',
    subtitle: 'Client-side CSV, multi-sheet Excel & executive PDF reports',
    isPublic: false,
    showBreadcrumbs: true,
  },
  profile: {
    path: '/profile',
    title: 'My Profile — Megastore',
    pageTitle: 'My Profile',
    subtitle: 'Account governance, security, preferences & audit trail',
    isPublic: false,
    showBreadcrumbs: true,
  },
  users: {
    path: '/users',
    title: 'User Management — Megastore',
    pageTitle: 'User Management',
    subtitle: 'Admin-only user roles, mall access control & email invitations',
    isPublic: false,
    showBreadcrumbs: true,
  },
  'not-found': {
    path: '/404',
    title: 'Page Not Found — Megastore',
    pageTitle: '404 — Route Not Found',
    subtitle: 'This Megastore route does not exist',
    isPublic: true,
    showBreadcrumbs: false,
  },
};

const ALIAS_TO_VIEW = {
  '': 'landing',
  '/': 'landing',
  '/landing': 'landing',
  '/landing.html': 'landing',
  '/home': 'landing',
  '/home.html': 'landing',
  '/login': 'login',
  '/signin': 'login',
  '/signup': 'signup',
  '/register': 'signup',
  '/dashboard': 'dashboard',
  '/index': 'dashboard',
  '/index.html': 'dashboard',
  '/inventory': 'inventory',
  '/reordering': 'reordering',
  '/reorder': 'reordering',
  '/sales': 'sales',
  '/tenants': 'tenants',
  '/staff': 'staff',
  '/export': 'export',
  '/profile': 'profile',
  '/users': 'users',
  '/user-management': 'users',
};

const MODULE_SLUGS = new Set([
  'inventory',
  'reordering',
  'sales',
  'tenants',
  'staff',
  'exports',
]);

const routeCleanups = new Set();
let onRouteChangeCallback = null;
let authGuardHook = null;

export function registerRouteCleanup(fn) {
  if (typeof fn === 'function') routeCleanups.add(fn);
  return () => routeCleanups.delete(fn);
}

function runRouteCleanups() {
  routeCleanups.forEach((fn) => {
    try {
      fn();
    } catch (err) {
      console.error('Route cleanup error:', err);
    }
  });
  routeCleanups.clear();
}

export function setAuthGuard(fn) {
  authGuardHook = fn;
}

export function parseLocation(rawUrl = window.location.pathname + window.location.search + window.location.hash) {
  const url = new URL(rawUrl, window.location.origin);
  let pathname = url.pathname.replace(/\/+$/, '') || '/';
  if (pathname !== '/' && pathname.startsWith('//')) {
    pathname = pathname.replace(/^\/+/, '/');
  }

  let view = ALIAS_TO_VIEW[pathname] || 'not-found';
  const params = {};

  const modMatch = pathname.match(/^\/modules\/([a-z0-9-]+)$/i);
  if (modMatch) {
    const slug = modMatch[1].toLowerCase();
    if (MODULE_SLUGS.has(slug)) {
      view = 'module-detail';
      params.slug = slug;
    }
  }

  const query = {};
  url.searchParams.forEach((val, key) => {
    query[key] = val;
  });
  return { pathname, view, query, params, hash: url.hash || '' };
}

export async function navigate(target, { replace = false, wipe = false, clickOrigin = null } = {}) {
  const parsed = parseLocation(target);
  let nextView = parsed.view;
  let nextQuery = { ...parsed.query };
  const nextParams = parsed.params;
  let shouldReplace = replace;

  if (typeof authGuardHook === 'function') {
    const guarded = authGuardHook(nextView, parsed);
    if (typeof guarded === 'string' && guarded !== nextView) {
      nextView = guarded;
    } else if (guarded && typeof guarded === 'object') {
      if (guarded.view) nextView = guarded.view;
      if (guarded.query) nextQuery = guarded.query;
      if (typeof guarded.replace === 'boolean') shouldReplace = guarded.replace;
    }
  }

  const routeDef = ROUTES[nextView] || ROUTES['not-found'];
  let canonicalPath = routeDef.path;
  if (nextView === 'module-detail') {
    canonicalPath = `/modules/${nextParams.slug}`;
  } else if (nextView === 'not-found') {
    canonicalPath = parsed.pathname;
  }

  const searchStr = new URLSearchParams(nextQuery).toString();
  const fullUrl = (searchStr ? `${canonicalPath}?${searchStr}` : canonicalPath) + (parsed.hash || '');

  const commitNavigation = () => {
    hideViewCursor();
    runRouteCleanups();

    if (shouldReplace) {
      window.history.replaceState({ view: nextView, params: nextParams }, '', fullUrl);
    } else if (window.location.pathname + window.location.search + window.location.hash !== fullUrl) {
      window.history.pushState({ view: nextView, params: nextParams }, '', fullUrl);
    }

    if (nextView === 'module-detail' && nextParams.slug) {
      const cap = nextParams.slug.charAt(0).toUpperCase() + nextParams.slug.slice(1);
      document.title = `${cap} Module — Megastore`;
    } else {
      document.title = routeDef.title;
    }

    const nextProfileTab =
      nextView === 'profile' && nextQuery.tab ? nextQuery.tab : MallState.activeProfileTab || 'personal';

    updateState({
      route: {
        path: canonicalPath,
        view: nextView,
        query: nextQuery,
        params: nextParams,
      },
      activeDrawer: null,
      activeProfileTab: nextProfileTab,
    });

    if (typeof onRouteChangeCallback === 'function') {
      onRouteChangeCallback(nextView, routeDef, nextQuery, nextParams);
    }

    if (parsed.hash) {
      requestAnimationFrame(() => {
        const el = document.querySelector(parsed.hash);
        if (el) el.scrollIntoView({ behavior: 'auto', block: 'start' });
        else window.scrollTo({ top: 0, behavior: 'auto' });
      });
    } else {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  };

  if (clickOrigin) {
    await playSlantedClickTransition(clickOrigin, commitNavigation);
    return;
  }

  // Always clear any lingering click-transition overlay on direct nav / back button
  cleanupClickTransition();

  const prevView = MallState.route?.view;
  const switchingLayoutZone =
    prevView &&
    ((prevView === 'landing' && nextView !== 'landing' && nextView !== 'module-detail') ||
      (prevView !== 'landing' && prevView !== 'module-detail' && (nextView === 'landing' || nextView === 'module-detail')) ||
      (prevView === 'login' && nextView !== 'login'));

  if (wipe || switchingLayoutZone) {
    await playSlashWipe();
  }

  commitNavigation();
}

export function initRouter(onChange) {
  onRouteChangeCallback = onChange;

  window.addEventListener('popstate', () => {
    navigate(window.location.pathname + window.location.search + window.location.hash, { replace: true });
  });

  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-route]');
    if (!link) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const href = link.getAttribute('href');
    if (!href || href.startsWith('http')) return;
    event.preventDefault();
    navigate(href);
  });

  navigate(window.location.pathname + window.location.search + window.location.hash, { replace: true });
}
