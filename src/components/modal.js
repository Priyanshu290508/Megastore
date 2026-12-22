/**
 * MEGASTORE — Accessible Focus-Trapped Modal Controller + Shared Settings Modal
 */

import { MallState, updateState } from '../core/state.js';
import { applyTheme } from '../core/theme.js';
import { can } from '../core/permissions.js';
import { navigate } from '../core/router.js';
import { adminChangeUserRole, listAllProfiles, updateProfile } from '../services/profile.js';
import { displayText, escapeHTML } from '../utils/formatters.js';
import { ToastProvider } from '../utils/toast.js';
import { withButtonFeedback } from '../utils/buttonFeedback.js';
import { renderButton } from './button.js';

let modalBackdrop = null;
let modalEl = null;
let lastFocusedEl = null;
let activeOnClose = null;

function ensureModalDom() {
  if (modalEl && modalEl.isConnected) return;

  modalBackdrop = document.getElementById('msModalBackdrop');
  if (!modalBackdrop) {
    modalBackdrop = document.createElement('div');
    modalBackdrop.id = 'msModalBackdrop';
    modalBackdrop.className = 'ms-backdrop';
    document.body.appendChild(modalBackdrop);
  }

  modalEl = document.getElementById('msModalDialog');
  if (!modalEl) {
    modalEl = document.createElement('div');
    modalEl.id = 'msModalDialog';
    modalEl.className = 'ms-modal';
    modalEl.setAttribute('role', 'dialog');
    modalEl.setAttribute('aria-modal', 'true');
    modalEl.setAttribute('aria-labelledby', 'msModalTitle');
    document.body.appendChild(modalEl);
  }

  modalBackdrop.addEventListener('click', closeModal);
}

function onKeyDown(e) {
  if (!modalEl?.classList.contains('is-open')) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    closeModal();
    return;
  }
  if (e.key === 'Tab') {
    const focusables = modalEl.querySelectorAll(
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
}

export function openModal({ title = 'Dialog', bodyHtml = '', footerHtml = '', width = '560px', onMount = null, onClose = null } = {}) {
  ensureModalDom();
  lastFocusedEl = document.activeElement;
  activeOnClose = onClose;

  modalEl.style.width = `min(${width}, calc(100vw - 32px))`;
  modalEl.innerHTML = `
    <div class="ms-modal__header">
      <h2 id="msModalTitle" style="font-size:1.125rem;text-transform:uppercase;">${escapeHTML(title)}</h2>
      <button type="button" class="ms-btn ms-btn--ghost ms-btn--icon" id="msModalCloseBtn" aria-label="Close modal">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      </button>
    </div>
    <div class="ms-modal__body">${bodyHtml}</div>
    ${footerHtml ? `<div class="ms-modal__footer">${footerHtml}</div>` : ''}
  `;

  modalEl.querySelector('#msModalCloseBtn')?.addEventListener('click', closeModal);
  document.addEventListener('keydown', onKeyDown);

  modalBackdrop.classList.add('is-open');
  modalEl.classList.add('is-open');

  if (typeof onMount === 'function') onMount(modalEl);

  const firstInput = modalEl.querySelector('input, select, textarea, button:not(#msModalCloseBtn)');
  (firstInput || modalEl.querySelector('#msModalCloseBtn'))?.focus();
}

export function closeModal() {
  if (!modalEl) return;
  modalBackdrop?.classList.remove('is-open');
  modalEl.classList.remove('is-open');
  document.removeEventListener('keydown', onKeyDown);

  if (typeof activeOnClose === 'function') {
    activeOnClose();
    activeOnClose = null;
  }
  if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
    lastFocusedEl.focus();
  }
}

export function openSettingsModal() {
  const isAdmin = can(MallState.role, 'settings.global');

  openModal({
    title: 'Inventory & System Settings',
    width: isAdmin ? '680px' : '560px',
    bodyHtml: `
      <div class="p1-stack">
        <div class="ms-card" style="padding:16px;">
          <label for="settingsCurrencySelect" style="display:block;font-weight:700;font-size:0.85rem;margin-bottom:8px;">Display Currency</label>
          <select id="settingsCurrencySelect" class="ms-select" ${!isAdmin ? 'disabled' : ''}>
            <option value="INR" ${MallState.currency === 'INR' ? 'selected' : ''}>INR (₹) — Indian Rupee</option>
            <option value="USD" ${MallState.currency === 'USD' ? 'selected' : ''}>USD ($) — US Dollar</option>
          </select>
        </div>
        <div class="ms-card" style="padding:16px;">
          <label for="settingsThemeSelect" style="display:block;font-weight:700;font-size:0.85rem;margin-bottom:8px;">Interface Theme</label>
          <select id="settingsThemeSelect" class="ms-select">
            <option value="light" ${MallState.theme === 'light' ? 'selected' : ''}>Light — Warm Cream & Ink</option>
            <option value="dark" ${MallState.theme === 'dark' ? 'selected' : ''}>Dark — Deep Ink & Cream</option>
          </select>
        </div>
        <label class="ms-card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px;cursor:pointer;">
          <span>
            <strong style="display:block;font-size:0.875rem;">Include Summary Totals in Exports</strong>
            <span style="font-size:0.8rem;color:var(--muted);">Appends totals row in CSV, Excel and PDF exports.</span>
          </span>
          <input type="checkbox" id="settingsExportTotals" ${MallState.exportIncludeTotals ? 'checked' : ''} ${!isAdmin ? 'disabled' : ''} style="width:20px;height:20px;accent-color:var(--orange);">
        </label>
        ${isAdmin ? `
          <div class="ms-card p1-stack" style="padding:16px;gap:10px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <div>
                <span class="type-kicker">Admin Governance</span>
                <strong style="display:block;font-size:0.9rem;margin-top:2px;">User Management &amp; Roles</strong>
              </div>
              ${renderButton({ id: 'settingsOpenProfileUsersBtn', label: 'Full Page (/users)', variant: 'outline', size: 'sm', arrow: false })}
            </div>
            <div id="settingsUserMgmtMount" style="max-height:220px;overflow:auto;border-top:1px solid var(--border);padding-top:10px;">
              <span style="font-size:0.8rem;color:var(--muted);">Loading registered workspace users...</span>
            </div>
          </div>
        ` : `<p style="font-size:0.8rem;color:var(--muted);">Note: Global currency, export defaults, and User Management are restricted to Admin (${escapeHTML(MallState.role)} active).</p>`}
      </div>
    `,
    footerHtml: `
      ${renderButton({ id: 'settingsCancelBtn', label: 'Close', variant: 'outline', size: 'sm', arrow: false })}
      ${renderButton({ id: 'settingsSaveBtn', label: 'Save Settings', variant: 'orange', size: 'sm' })}
    `,
    onMount: (root) => {
      root.querySelector('#settingsCancelBtn')?.addEventListener('click', closeModal);
      root.querySelector('#settingsSaveBtn')?.addEventListener('click', () => {
        const nextCurrency = root.querySelector('#settingsCurrencySelect')?.value || MallState.currency;
        const nextTheme = root.querySelector('#settingsThemeSelect')?.value || MallState.theme;
        const nextTotals = Boolean(root.querySelector('#settingsExportTotals')?.checked);

        const resolvedCurrency = isAdmin ? nextCurrency : MallState.currency;
        const resolvedTotals = isAdmin ? nextTotals : MallState.exportIncludeTotals;
        const saveBtn = root.querySelector('#settingsSaveBtn');

        withButtonFeedback(saveBtn, async () => {
          applyTheme(nextTheme, true);
          updateState({
            currency: resolvedCurrency,
            exportIncludeTotals: resolvedTotals,
          });
          if (MallState.user?.id) {
            await updateProfile(MallState.user.id, {
              preferences: {
                ...(MallState.profile?.preferences || {}),
                theme: nextTheme,
                currency: resolvedCurrency,
                exportIncludeTotals: resolvedTotals,
              },
            });
          }
          ToastProvider.success(`Settings saved (${resolvedCurrency})`);
          closeModal();
        }, { loadingText: 'Saving...', successText: 'Saved' }).catch((err) => {
          ToastProvider.error(err?.message || 'Unable to save settings to profile.');
        });
      });

      if (isAdmin) {
        root.querySelector('#settingsOpenProfileUsersBtn')?.addEventListener('click', () => {
          closeModal();
          navigate('/users');
        });

        const mount = root.querySelector('#settingsUserMgmtMount');
        const loadSettingsUsers = async () => {
          if (!mount) return;
          try {
            const users = await listAllProfiles();
            if (!mount.isConnected) return;
            if (!users.length) {
              mount.innerHTML = `<span style="font-size:0.8rem;color:var(--muted);">No registered user profiles found.</span>`;
              return;
            }
            mount.innerHTML = `
              <table class="ms-dt__table" style="font-size:0.8rem;">
                <thead>
                  <tr>
                    <th scope="col">User</th>
                    <th scope="col">Role</th>
                    <th scope="col" class="ms-dt__actions-cell">Action</th>
                  </tr>
                </thead>
                <tbody>
                  ${users.map((u) => `
                    <tr>
                      <td>
                        <strong>${escapeHTML(displayText(u.full_name || u.display_name))}</strong>
                        <div class="ms-dt__subline">${escapeHTML(displayText(u.email))}</div>
                      </td>
                      <td>
                        <select class="ms-dt__select" style="min-width:120px;min-height:28px;padding:3px 6px;font-size:0.75rem;" data-settings-role="${escapeHTML(u.id)}">
                          ${['Staff', 'Mall Manager', 'Admin'].map((r) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${r}</option>`).join('')}
                        </select>
                      </td>
                      <td class="ms-dt__actions-cell">
                        <button type="button" class="ms-dt__action-btn ms-dt__action-btn--accent" data-settings-save-role="${escapeHTML(u.id)}">Save</button>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            `;

            mount.querySelectorAll('[data-settings-save-role]').forEach((btn) => {
              btn.addEventListener('click', async () => {
                const uid = btn.getAttribute('data-settings-save-role');
                const sel = mount.querySelector(`[data-settings-role="${CSS.escape(uid)}"]`);
                const nextRole = sel?.value;
                if (!uid || !nextRole) return;
                btn.disabled = true;
                try {
                  await adminChangeUserRole(uid, nextRole);
                  ToastProvider.success(`Role updated to ${nextRole}`);
                  await loadSettingsUsers();
                } catch (err) {
                  ToastProvider.error(err?.message || 'Unable to update role.');
                  btn.disabled = false;
                }
              });
            });
          } catch (err) {
            if (mount) {
              mount.innerHTML = `<span style="font-size:0.8rem;color:var(--status-critical);">${escapeHTML(err?.message || 'Unable to load users.')}</span>`;
            }
          }
        };
        loadSettingsUsers();
      }
    },
  });
}
