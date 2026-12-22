/**
 * MEGASTORE — Ctrl+K / Cmd+K Global Command Palette
 * Clean callback registry (zero inline stringified onclick bugs).
 */

import { MallState, updateState } from '../core/state.js';
import { can } from '../core/permissions.js';
import { navigate } from '../core/router.js';
import { toggleTheme } from '../core/theme.js';
import { updateProfile } from '../services/profile.js';
import { escapeHTML } from '../utils/formatters.js';
import { ToastProvider } from '../utils/toast.js';
import { openSettingsModal } from './modal.js';

let backdropEl = null;
let paletteEl = null;
let inputEl = null;
let listEl = null;
let activeIndex = 0;
let currentResults = [];
let initialized = false;

function getCommands() {
  const base = [
    { id: 'go-dashboard', title: 'Go to Executive Dashboard', category: 'Navigation', hint: '/dashboard', run: () => navigate('/dashboard') },
    { id: 'go-inventory', title: 'Go to Inventory Management', category: 'Navigation', hint: '/inventory', run: () => navigate('/inventory') },
    { id: 'go-reordering', title: 'Go to Reordering System', category: 'Navigation', hint: '/reordering', run: () => navigate('/reordering') },
    { id: 'go-sales', title: 'Go to Manage Sales', category: 'Navigation', hint: '/sales', run: () => navigate('/sales') },
    { id: 'go-tenants', title: 'Go to Tenant Stores', category: 'Navigation', hint: '/tenants', run: () => navigate('/tenants') },
    { id: 'go-staff', title: 'Go to Staff Management', category: 'Navigation', hint: '/staff', run: () => navigate('/staff') },
    { id: 'go-export', title: 'Go to Export Center', category: 'Navigation', hint: '/export', run: () => navigate('/export') },
    { id: 'go-profile', title: 'Go to My Profile', category: 'Account', hint: '/profile', run: () => navigate('/profile?tab=personal') },
    { id: 'go-landing', title: 'View Public Landing / Preview', category: 'Public', hint: '/', run: () => navigate('/') },
    { id: 'act-theme', title: `Switch to ${MallState.theme === 'dark' ? 'Light' : 'Dark'} Theme`, category: 'Action', hint: 'Theme', run: () => { const t = toggleTheme(); ToastProvider.info(`Switched to ${t} theme`); } },
    {
      id: 'act-currency',
      title: `Switch Currency to ${MallState.currency === 'INR' ? 'USD ($)' : 'INR (₹)'}`,
      category: 'Action',
      hint: 'Currency',
      run: () => {
        if (!can(MallState.role, 'settings.global')) {
          ToastProvider.warning('Global currency is configured by Admin in Inventory Settings.');
          return;
        }
        const next = MallState.currency === 'INR' ? 'USD' : 'INR';
        updateState({ currency: next });
        if (MallState.user?.id) {
          updateProfile(MallState.user.id, {
            preferences: { ...(MallState.profile?.preferences || {}), currency: next },
          }).catch(() => {});
        }
        ToastProvider.success(`Currency set to ${next}`);
      },
    },
    { id: 'act-settings', title: 'Open Inventory & System Settings', category: 'Action', hint: 'Modal', run: () => openSettingsModal() },
  ];

  // Also include live loaded records when available in MallState
  MallState.products.slice(0, 8).forEach((p) => {
    base.push({
      id: `sku-${p.sku || p.id}`,
      title: `${p.name || 'SKU'} (${p.sku || p.id})`,
      category: 'Inventory SKU',
      hint: p.tenant || p.mall_id || 'SKU',
      run: () => navigate('/inventory'),
    });
  });

  MallState.tenants.slice(0, 8).forEach((t) => {
    base.push({
      id: `tenant-${t.id || t.store_id}`,
      title: t.name || t.store_name || 'Tenant Store',
      category: 'Tenant Store',
      hint: t.unit || t.mall_id || 'Store',
      run: () => navigate('/tenants'),
    });
  });

  return base;
}

function renderResults(query = '') {
  if (!listEl) return;
  const q = query.trim().toLowerCase();
  const all = getCommands();
  currentResults = q
    ? all.filter((c) => `${c.title} ${c.category} ${c.hint}`.toLowerCase().includes(q))
    : all;

  if (activeIndex >= currentResults.length) activeIndex = 0;

  if (currentResults.length === 0) {
    listEl.innerHTML = `<div style="padding:24px;text-align:center;color:var(--muted);font-size:0.875rem;">No matching routes or records for "${escapeHTML(query)}".</div>`;
    return;
  }

  listEl.innerHTML = currentResults
    .map(
      (item, idx) => `
      <button type="button" class="ms-cmdk__item ${idx === activeIndex ? 'is-active' : ''}" data-cmdk-idx="${idx}">
        <div>
          <strong style="display:block;font-size:0.875rem;">${escapeHTML(item.title)}</strong>
          <span style="font-size:0.75rem;color:var(--muted);">${escapeHTML(item.category)}</span>
        </div>
        <span class="ms-cmdk__meta">${escapeHTML(item.hint)}</span>
      </button>
    `
    )
    .join('');

  listEl.querySelectorAll('.ms-cmdk__item').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-cmdk-idx'));
      executeCommand(idx);
    });
  });
}

function executeCommand(idx) {
  const cmd = currentResults[idx];
  if (!cmd) return;
  closeCommandPalette();
  cmd.run();
}

function ensurePaletteDom() {
  if (paletteEl && paletteEl.isConnected) return;

  backdropEl = document.createElement('div');
  backdropEl.id = 'msCmdkBackdrop';
  backdropEl.className = 'ms-backdrop';
  backdropEl.addEventListener('click', closeCommandPalette);

  paletteEl = document.createElement('div');
  paletteEl.id = 'msCommandPalette';
  paletteEl.className = 'ms-cmdk';
  paletteEl.setAttribute('role', 'dialog');
  paletteEl.setAttribute('aria-modal', 'true');
  paletteEl.setAttribute('aria-label', 'Command Palette');

  paletteEl.innerHTML = `
    <div class="ms-cmdk__search">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
        <circle cx="11" cy="11" r="8"></circle>
        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
      </svg>
      <input type="text" id="msCmdkInput" class="ms-cmdk__input" placeholder="Jump to a module, SKU, tenant, or action..." aria-label="Search commands">
      <span class="ms-kbd">ESC</span>
    </div>
    <div class="ms-cmdk__list" id="msCmdkList"></div>
  `;

  document.body.appendChild(backdropEl);
  document.body.appendChild(paletteEl);

  inputEl = paletteEl.querySelector('#msCmdkInput');
  listEl = paletteEl.querySelector('#msCmdkList');

  inputEl.addEventListener('input', () => {
    activeIndex = 0;
    renderResults(inputEl.value);
  });

  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (currentResults.length) {
        activeIndex = (activeIndex + 1) % currentResults.length;
        renderResults(inputEl.value);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (currentResults.length) {
        activeIndex = (activeIndex - 1 + currentResults.length) % currentResults.length;
        renderResults(inputEl.value);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      executeCommand(activeIndex);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeCommandPalette();
    }
  });
}

export function openCommandPalette() {
  ensurePaletteDom();
  activeIndex = 0;
  inputEl.value = '';
  renderResults('');
  backdropEl.classList.add('is-open');
  paletteEl.classList.add('is-open');
  inputEl.focus();
}

export function closeCommandPalette() {
  if (!paletteEl) return;
  backdropEl?.classList.remove('is-open');
  paletteEl.classList.remove('is-open');
}

export function initCommandPaletteShortcut() {
  if (initialized) return;
  initialized = true;

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (paletteEl?.classList.contains('is-open')) {
        closeCommandPalette();
      } else {
        openCommandPalette();
      }
    }
  });
}
