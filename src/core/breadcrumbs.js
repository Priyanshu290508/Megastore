/**
 * MEGASTORE — Router-Driven Accessible Breadcrumb System
 * - Hidden on landing (/) and login (/login) and 404.
 * - Supports Public Module Detail routes: Home / Modules / Inventory.
 * - Supports Protected App routes + selectedMall + open drawer + Profile ?tab=.
 */

import { MallState } from './state.js';
import { ROUTES, navigate } from './router.js';

const PROFILE_TAB_LABELS = {
  personal: 'Personal Info',
  work: 'Work Details',
  contact: 'Contact & Emergency',
  security: 'Security',
  preferences: 'Preferences',
  activity: 'Activity',
};

const MODULE_LABELS = {
  inventory: 'Inventory',
  reordering: 'Reordering',
  sales: 'Sales',
  tenants: 'Tenants',
  staff: 'Staff',
  exports: 'Exports',
};

export function buildBreadcrumbTrail(state = MallState) {
  const view = state.route?.view || 'landing';
  const routeDef = ROUTES[view];

  if (!routeDef || !routeDef.showBreadcrumbs) {
    return [];
  }

  if (view === 'signup') {
    return [
      {
        label: 'Home',
        href: '/',
        onClick: () => navigate('/'),
      },
      {
        label: 'Sign In',
        href: '/login',
        onClick: () => navigate('/login'),
      },
      {
        label: 'Create Account',
        href: null,
        isCurrent: true,
      },
    ];
  }

  if (view === 'module-detail') {
    const slug = state.route?.params?.slug || 'inventory';
    const label = MODULE_LABELS[slug] || slug;
    return [
      {
        label: 'Home',
        href: '/',
        onClick: () => navigate('/'),
      },
      {
        label: 'Modules',
        href: '/#modules',
        onClick: () => navigate('/#modules'),
      },
      {
        label,
        href: null,
        isCurrent: true,
      },
    ];
  }

  const trail = [
    {
      label: 'Home',
      href: '/dashboard',
      onClick: () => navigate('/dashboard'),
    },
  ];

  if (state.selectedMall && state.selectedMall !== 'ALL' && view !== 'profile' && view !== 'users') {
    trail.push({
      label: state.selectedMall,
      href: '/dashboard',
      onClick: () => navigate('/dashboard'),
    });
  }

  const baseLabel = routeDef.pageTitle;
  const hasDrawer = Boolean(state.activeDrawer && state.activeDrawer.title);
  const isProfileWithSubtab = view === 'profile' && Boolean(state.activeProfileTab);

  if (hasDrawer) {
    trail.push({
      label: baseLabel,
      href: routeDef.path,
      onClick: () => {
        if (typeof state.activeDrawer?.onClose === 'function') {
          state.activeDrawer.onClose();
        }
      },
    });
    trail.push({
      label: state.activeDrawer.title,
      href: null,
      isCurrent: true,
    });
  } else if (isProfileWithSubtab) {
    trail.push({
      label: baseLabel,
      href: '/profile',
      onClick: () => navigate('/profile?tab=personal'),
    });
    trail.push({
      label: PROFILE_TAB_LABELS[state.activeProfileTab] || state.activeProfileTab,
      href: null,
      isCurrent: true,
    });
  } else {
    trail.push({
      label: baseLabel,
      href: null,
      isCurrent: true,
    });
  }

  return trail;
}

export function renderBreadcrumbs(mountEl, state = MallState) {
  if (!mountEl) return;

  const trail = buildBreadcrumbTrail(state);
  if (trail.length === 0) {
    mountEl.innerHTML = '';
    mountEl.hidden = true;
    return;
  }

  mountEl.hidden = false;
  mountEl.innerHTML = '';

  const hasMiddleItems = trail.length > 2;
  const nav = document.createElement('nav');
  nav.className = `ms-breadcrumbs${hasMiddleItems ? ' has-collapsed' : ''}`;
  nav.setAttribute('aria-label', 'Breadcrumb');

  const ol = document.createElement('ol');
  ol.className = 'ms-breadcrumbs__list';

  trail.forEach((crumb, idx) => {
    const isFirst = idx === 0;
    const isLast = idx === trail.length - 1;
    const isMiddle = !isFirst && !isLast;

    if (idx === 1 && hasMiddleItems) {
      const ellLi = document.createElement('li');
      ellLi.className = 'ms-breadcrumbs__item ms-breadcrumbs__ellipsis-sep';

      const ellBtn = document.createElement('button');
      ellBtn.type = 'button';
      ellBtn.className = 'ms-breadcrumbs__ellipsis-btn';
      ellBtn.setAttribute('aria-expanded', 'false');
      ellBtn.setAttribute('aria-label', 'Show full breadcrumb path');
      ellBtn.textContent = '···';
      ellBtn.addEventListener('click', () => {
        const expanded = nav.classList.toggle('is-expanded');
        ellBtn.setAttribute('aria-expanded', String(expanded));
      });

      const sep = document.createElement('span');
      sep.className = 'ms-breadcrumbs__sep';
      sep.setAttribute('aria-hidden', 'true');
      sep.textContent = '/';

      ellLi.appendChild(ellBtn);
      ellLi.appendChild(sep);
      ol.appendChild(ellLi);
    }

    const li = document.createElement('li');
    li.className = `ms-breadcrumbs__item${isMiddle ? ' ms-breadcrumbs__item--middle' : ''}`;

    if (isLast) {
      const span = document.createElement('span');
      span.className = 'ms-breadcrumbs__current';
      span.setAttribute('aria-current', 'page');
      span.textContent = crumb.label;
      li.appendChild(span);
    } else {
      const link = document.createElement('a');
      link.className = 'ms-breadcrumbs__link';
      link.href = crumb.href || '#';
      link.textContent = crumb.label;
      link.addEventListener('click', (e) => {
        e.preventDefault();
        if (typeof crumb.onClick === 'function') {
          crumb.onClick();
        } else if (crumb.href) {
          navigate(crumb.href);
        }
      });

      const sep = document.createElement('span');
      sep.className = 'ms-breadcrumbs__sep';
      sep.setAttribute('aria-hidden', 'true');
      sep.textContent = '/';

      li.appendChild(link);
      li.appendChild(sep);
    }

    ol.appendChild(li);
  });

  nav.appendChild(ol);
  mountEl.appendChild(nav);
}
