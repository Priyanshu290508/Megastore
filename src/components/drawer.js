/**
 * MEGASTORE — Accessible Slide-Over Drawer Controller
 * Automatically updates MallState.activeDrawer so Breadcrumbs reflect drawer context.
 */

import { updateState } from '../core/state.js';
import { escapeHTML } from '../utils/formatters.js';

let drawerBackdrop = null;
let drawerEl = null;
let lastFocusedEl = null;
let activeOnClose = null;

function ensureDrawerDom() {
  if (drawerEl && drawerEl.isConnected) return;

  drawerBackdrop = document.getElementById('msDrawerBackdrop');
  if (!drawerBackdrop) {
    drawerBackdrop = document.createElement('div');
    drawerBackdrop.id = 'msDrawerBackdrop';
    drawerBackdrop.className = 'ms-backdrop';
    document.body.appendChild(drawerBackdrop);
  }

  drawerEl = document.getElementById('msSlideDrawer');
  if (!drawerEl) {
    drawerEl = document.createElement('aside');
    drawerEl.id = 'msSlideDrawer';
    drawerEl.className = 'ms-drawer';
    drawerEl.setAttribute('role', 'dialog');
    drawerEl.setAttribute('aria-modal', 'true');
    drawerEl.setAttribute('aria-labelledby', 'msDrawerTitle');
    document.body.appendChild(drawerEl);
  }

  drawerBackdrop.addEventListener('click', closeDrawer);
}

function onDrawerKeyDown(e) {
  if (!drawerEl?.classList.contains('is-open')) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    closeDrawer();
  }
}

export function openDrawer({
  id = 'drawer',
  title = 'Details',
  kicker = 'Inspector',
  bodyHtml = '',
  footerHtml = '',
  onMount = null,
  onClose = null,
} = {}) {
  ensureDrawerDom();
  lastFocusedEl = document.activeElement;
  activeOnClose = onClose;

  drawerEl.innerHTML = `
    <div class="ms-drawer__header">
      <div>
        <span class="type-kicker">${escapeHTML(kicker)}</span>
        <h2 id="msDrawerTitle" style="font-size:1.125rem;text-transform:uppercase;margin-top:4px;">${escapeHTML(title)}</h2>
      </div>
      <button type="button" class="ms-btn ms-btn--ghost ms-btn--icon" id="msDrawerCloseBtn" aria-label="Close drawer">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      </button>
    </div>
    <div class="ms-drawer__body">${bodyHtml}</div>
    ${footerHtml ? `<div class="ms-drawer__footer">${footerHtml}</div>` : ''}
  `;

  drawerEl.querySelector('#msDrawerCloseBtn')?.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', onDrawerKeyDown);

  drawerBackdrop.classList.add('is-open');
  drawerEl.classList.add('is-open');

  // Update MallState so breadcrumbs include the drawer title & clicking parent crumb closes drawer
  updateState({
    activeDrawer: {
      id,
      title,
      onClose: closeDrawer,
    },
  });

  if (typeof onMount === 'function') onMount(drawerEl);
  drawerEl.querySelector('#msDrawerCloseBtn')?.focus();
}

export function closeDrawer() {
  if (!drawerEl || !drawerEl.classList.contains('is-open')) return;

  drawerBackdrop?.classList.remove('is-open');
  drawerEl.classList.remove('is-open');
  document.removeEventListener('keydown', onDrawerKeyDown);

  updateState({ activeDrawer: null });

  if (typeof activeOnClose === 'function') {
    activeOnClose();
    activeOnClose = null;
  }

  if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
    lastFocusedEl.focus();
  }
}
