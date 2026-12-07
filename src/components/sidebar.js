/**
 * MEGASTORE — Collapsible Navigation Sidebar (256px / 72px, Ctrl+[)
 * Strictly follows PROJECT.md Section 4 — zero AI Copilot items.
 */

import { MallState, updateState } from '../core/state.js';
import { can } from '../core/permissions.js';
import { navigate } from '../core/router.js';
import { escapeHTML } from '../utils/formatters.js';
import { ToastProvider } from '../utils/toast.js';
import { openSettingsModal } from './modal.js';

const NAV_ITEMS = [
  {
    view: 'dashboard',
    path: '/dashboard',
    label: 'Dashboard',
    icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="9" rx="1"></rect><rect x="14" y="3" width="7" height="5" rx="1"></rect><rect x="14" y="12" width="7" height="9" rx="1"></rect><rect x="3" y="16" width="7" height="5" rx="1"></rect></svg>`,
  },
  {
    view: 'inventory',
    path: '/inventory',
    label: 'Inventory',
    icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line></svg>`,
  },
  {
    view: 'reordering',
    path: '/reordering',
    label: 'Reordering System',
    icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="3" width="15" height="13" rx="1"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>`,
  },
  {
    view: 'sales',
    path: '/sales',
    label: 'Manage Sales',
    icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="20" x2="18" y2="10"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="6" y1="20" x2="6" y2="14"></line></svg>`,
  },
  {
    view: 'staff',
    path: '/staff',
    label: 'Staff Management',
    icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>`,
  },
  {
    view: 'tenants',
    path: '/tenants',
    label: 'Tenant Stores',
    icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>`,
  },
  {
    view: 'export',
    path: '/export',
    label: 'Export Center',
    icon: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>`,
  },
];

let shortcutBound = false;

export function toggleSidebarCollapse() {
  const next = !MallState.sidebarCollapsed;
  document.body.classList.toggle('sidebar-is-collapsed', next);
  updateState({ sidebarCollapsed: next });
}

export function setMobileSidebarOpen(isOpen) {
  document.body.classList.toggle('sidebar-mobile-open', Boolean(isOpen));
}

export function renderSidebar(containerEl, { onCreateOrder, onLogout } = {}) {
  if (!containerEl) return;

  document.body.classList.toggle('sidebar-is-collapsed', Boolean(MallState.sidebarCollapsed));

  const currentView = MallState.route?.view;
  const isAdmin = can(MallState.role, 'settings.global');
  const userName = MallState.profile?.display_name || MallState.user?.email || 'Operations User';
  const userRole = MallState.role || 'Staff';
  const initials = String(userName)
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase() || 'MS';

  containerEl.innerHTML = `
    <div class="ms-sidebar__top">
      <a href="/" data-route class="ms-sidebar__brand" title="Megastore Home">
        <span class="ms-logo-wrap ms-logo-wrap--auto" style="height:36px;">
          <img src="/brand/logo.png" alt="Megastore" class="ms-logo-img ms-logo-img--light">
          <img src="/brand/logo-dark.png" alt="Megastore" class="ms-logo-img ms-logo-img--dark">
        </span>
        <span class="ms-sidebar__brand-name">Megastore</span>
      </a>
      <button type="button" id="sidebarCollapseBtn" class="ms-btn ms-btn--ghost ms-btn--icon" aria-label="Toggle sidebar width (Ctrl+[)" title="Collapse sidebar (Ctrl+[)">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
          <polyline points="15 18 9 12 15 6"></polyline>
        </svg>
      </button>
    </div>

    <button type="button" id="sidebarCreateOrderBtn" class="ms-btn ms-btn--orange ms-sidebar__cta" style="width:100%;">
      <span class="ms-btn__fill" aria-hidden="true"></span>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true" style="position:relative;z-index:1;">
        <line x1="12" y1="5" x2="12" y2="19"></line>
        <line x1="5" y1="12" x2="19" y2="12"></line>
      </svg>
      <span class="ms-btn__label ms-sidebar__cta-label">Create New Order</span>
    </button>

    <nav class="ms-sidebar__nav" aria-label="Main Navigation">
      ${NAV_ITEMS.map((item) => `
        <button
          type="button"
          id="nav-${item.view}"
          class="ms-nav-item ${currentView === item.view ? 'is-active' : ''}"
          data-nav-path="${item.path}"
          aria-current="${currentView === item.view ? 'page' : 'false'}"
          title="${escapeHTML(item.label)}"
        >
          <span class="ms-nav-item__icon" aria-hidden="true">${item.icon}</span>
          <span class="ms-nav-item__label">${escapeHTML(item.label)}</span>
        </button>
      `).join('')}

      ${isAdmin ? `
        <button
          type="button"
          id="nav-users"
          class="ms-nav-item ${currentView === 'users' ? 'is-active' : ''}"
          data-nav-path="/users"
          aria-current="${currentView === 'users' ? 'page' : 'false'}"
          title="User Management"
        >
          <span class="ms-nav-item__icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="8.5" cy="7" r="4"></circle><polyline points="17 11 19 13 23 9"></polyline></svg>
          </span>
          <span class="ms-nav-item__label">User Management</span>
        </button>
      ` : ''}

      <button type="button" id="nav-settings" class="ms-nav-item" title="Inventory Settings">
        <span class="ms-nav-item__icon" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>
        </span>
        <span class="ms-nav-item__label">Inventory Settings</span>
      </button>
    </nav>

    <div class="ms-sidebar__footer">
      <button type="button" id="sidebarProfileBtn" class="ms-sidebar__user" title="My Profile">
        <span class="ms-avatar">${escapeHTML(initials)}</span>
        <span class="ms-sidebar__user-meta">
          <span class="ms-sidebar__user-name">${escapeHTML(userName)}</span>
          <span class="ms-sidebar__user-role">${escapeHTML(userRole)}</span>
        </span>
      </button>
      <button type="button" id="sidebarLogoutBtn" class="ms-btn ms-btn--ghost ms-btn--icon" aria-label="Sign out" title="Sign out">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
          <polyline points="16 17 21 12 16 7"></polyline>
          <line x1="21" y1="12" x2="9" y2="12"></line>
        </svg>
      </button>
    </div>
  `;

  containerEl.querySelector('#sidebarCollapseBtn')?.addEventListener('click', toggleSidebarCollapse);
  containerEl.querySelector('#sidebarCreateOrderBtn')?.addEventListener('click', () => {
    setMobileSidebarOpen(false);
    if (typeof onCreateOrder === 'function') onCreateOrder();
    else ToastProvider.info('Order creation workflow connects in Phase 4');
  });

  containerEl.querySelectorAll('[data-nav-path]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setMobileSidebarOpen(false);
      navigate(btn.getAttribute('data-nav-path'));
    });
  });

  containerEl.querySelector('#nav-settings')?.addEventListener('click', () => {
    setMobileSidebarOpen(false);
    openSettingsModal();
  });

  containerEl.querySelector('#sidebarProfileBtn')?.addEventListener('click', () => {
    setMobileSidebarOpen(false);
    navigate('/profile');
  });

  containerEl.querySelector('#sidebarLogoutBtn')?.addEventListener('click', () => {
    setMobileSidebarOpen(false);
    if (typeof onLogout === 'function') onLogout();
    else navigate('/login');
  });

  if (!shortcutBound) {
    shortcutBound = true;
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === '[') {
        e.preventDefault();
        toggleSidebarCollapse();
      }
    });
  }
}
