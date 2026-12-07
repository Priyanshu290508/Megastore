/**
 * MEGASTORE — User Profile View (/profile)
 * Lets signed-in users update their own safe fields (name, phone, department, bio, avatar)
 * and reuses Admin User Management panel on /users when signed in as Admin.
 */

import { MallState, findMallOption, updateState } from '../core/state.js';
import { can } from '../core/permissions.js';
import { applyTheme } from '../core/theme.js';
import { displayText, escapeHTML } from '../utils/formatters.js';
import { ToastProvider } from '../utils/toast.js';
import { withButtonFeedback } from '../utils/buttonFeedback.js';
import { renderButton } from '../components/button.js';
import { openSettingsModal } from '../components/modal.js';
import { getRolePill, mountUserManagementPanel } from './users.js';
import {
  getProfile,
  removeAvatar,
  updateProfile,
  uploadAvatar,
} from '../services/profile.js';

export async function saveActiveProfileForm(triggerBtn = null) {
  const form = document.getElementById('profileEditForm');
  if (!form || !MallState.user?.id) return;

  const fullName = form.querySelector('#profFullName')?.value.trim() || '';
  const displayName = form.querySelector('#profDisplayName')?.value.trim() || '';
  const phone = form.querySelector('#profPhone')?.value.trim() || '';
  const department = form.querySelector('#profDepartment')?.value.trim() || '';
  const shiftTiming = form.querySelector('#profShiftTiming')?.value.trim() || '';
  const bio = form.querySelector('#profBio')?.value.trim() || '';

  const nameErr = form.querySelector('#profNameErr');
  if (fullName.length < 2) {
    if (nameErr) nameErr.textContent = 'Full name must be at least 2 characters.';
    return;
  }
  if (nameErr) nameErr.textContent = '';

  const act = async () => {
    const updated = await updateProfile(MallState.user.id, {
      full_name: fullName,
      display_name: displayName || fullName,
      phone: phone || null,
      department: department || 'Retail Operations',
      shift_timing: shiftTiming || null,
      bio: bio || null,
    });
    updateState({ profile: updated });
    ToastProvider.success('Profile details saved');
  };

  const btn = triggerBtn || document.getElementById('profSaveBtn');
  if (btn) {
    await withButtonFeedback(btn, act, { loadingText: 'Saving...', successText: 'Saved', errorText: 'Failed' });
  } else {
    await act();
  }
}

export async function renderProfileView(workspaceEl) {
  if (!workspaceEl) return;

  let profile = MallState.profile;
  if (!profile && MallState.user?.id) {
    try {
      profile = await getProfile(MallState.user.id);
      if (profile) updateState({ profile });
    } catch {
      // Fallback gracefully
    }
  }

  const isAdmin = can(MallState.role, 'settings.global');
  const displayName = profile?.display_name || profile?.full_name || MallState.user?.email || 'Operator';
  const initials = String(displayName)
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase() || 'MS';

  workspaceEl.innerHTML = `
    <div class="ms-view-enter p1-stack">
      <div class="ms-card" style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap;">
          ${profile?.avatar_url
            ? `<img src="${escapeHTML(profile.avatar_url)}" alt="${escapeHTML(displayName)}" style="width:58px;height:58px;object-fit:cover;border:1px solid var(--border-strong);">`
            : `<div style="width:58px;height:58px;display:flex;align-items:center;justify-content:center;background:var(--ink);color:var(--cream);font-family:var(--font-display);font-weight:900;font-size:1.15rem;">${escapeHTML(initials)}</div>`}
          <div>
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
              <h2 style="font-size:1.35rem;text-transform:uppercase;">${escapeHTML(displayName)}</h2>
              ${getRolePill(MallState.role)}
            </div>
            <p style="font-size:0.85rem;color:var(--muted);margin-top:4px;">
              ${escapeHTML(MallState.user?.email || '-')} &middot; ${escapeHTML(displayText(profile?.department, 'Retail Operations'))}
            </p>
            <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">
              ${(MallState.assignedMalls || []).length
                ? MallState.assignedMalls.map((m) => `<span class="ms-dt__batch" title="${escapeHTML(findMallOption(m).label)}">${escapeHTML(findMallOption(m).label)}</span>`).join('')
                : MallState.isPlatformAdmin
                  ? '<span class="ms-status ms-status--info">Platform-Wide Admin Access</span>'
                  : '<span class="ms-status ms-status--low">Waiting for Mall Assignment</span>'}
            </div>
          </div>
        </div>
        <div class="p1-row">
          <label class="ms-btn ms-btn--outline ms-btn--sm" style="cursor:pointer;">
            Upload Photo
            <input type="file" id="profAvatarInput" accept="image/png,image/jpeg,image/webp" style="display:none;">
          </label>
          ${profile?.avatar_url ? renderButton({ id: 'profRemoveAvatarBtn', label: 'Remove Photo', variant: 'ghost', size: 'sm', arrow: false }) : ''}
          ${renderButton({ id: 'profOpenSettingsBtn', label: 'System Settings', variant: 'outline', size: 'sm', arrow: false })}
        </div>
      </div>

      <div class="ms-card p1-stack">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <span class="type-kicker">Account Details</span>
            <h3 style="font-size:1.05rem;text-transform:uppercase;margin-top:4px;">Profile &amp; Preferences</h3>
          </div>
          <span style="font-size:0.78rem;color:var(--muted);">
            Role changes require an Admin &middot; Active role: <strong>${escapeHTML(MallState.role)}</strong>
          </span>
        </div>

        <form id="profileEditForm" class="p1-stack" novalidate>
          <div class="ms-form-grid">
            <div>
              <label for="profFullName" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Full Name *</label>
              <input id="profFullName" type="text" class="ms-input" value="${escapeHTML(profile?.full_name || '')}" required>
              <div class="ms-field-error" id="profNameErr"></div>
            </div>
            <div>
              <label for="profDisplayName" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Display Name</label>
              <input id="profDisplayName" type="text" class="ms-input" value="${escapeHTML(profile?.display_name || '')}">
            </div>
          </div>

          <div class="ms-form-grid ms-form-grid--3">
            <div>
              <label for="profPhone" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Phone</label>
              <input id="profPhone" type="tel" class="ms-input" value="${escapeHTML(profile?.phone || '')}" placeholder="+91 98765 43210">
            </div>
            <div>
              <label for="profDepartment" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Department</label>
              <input id="profDepartment" type="text" class="ms-input" value="${escapeHTML(profile?.department || 'Retail Operations')}">
            </div>
            <div>
              <label for="profShiftTiming" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Shift Timing</label>
              <input id="profShiftTiming" type="text" class="ms-input" value="${escapeHTML(profile?.shift_timing || '')}" placeholder="09:00 AM – 06:00 PM">
            </div>
          </div>

          <div>
            <label for="profBio" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Operational Notes / Bio</label>
            <textarea id="profBio" class="ms-textarea" rows="2" placeholder="Assigned zones or escalation notes...">${escapeHTML(profile?.bio || '')}</textarea>
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <label class="ms-dt__toggle" for="profThemeToggle">
              <input type="checkbox" id="profThemeToggle" ${MallState.theme === 'dark' ? 'checked' : ''}>
              <span class="ms-dt__toggle-track" aria-hidden="true"><span class="ms-dt__toggle-thumb"></span></span>
              <span>Dark Interface Theme</span>
            </label>
            ${renderButton({ id: 'profSaveBtn', type: 'submit', label: 'Save Profile', variant: 'orange', size: 'sm' })}
          </div>
        </form>
      </div>

      ${isAdmin ? `
        <section id="adminUserMgmtSection" class="p1-stack">
          <div style="display:flex;align-items:flex-end;justify-content:space-between;gap:12px;flex-wrap:wrap;">
            <div>
              <span class="type-kicker">Admin Governance</span>
              <h3 style="font-size:1.15rem;text-transform:uppercase;margin-top:4px;">User Management</h3>
              <p style="font-size:0.82rem;color:var(--muted);margin-top:2px;">
                Review registered accounts and promote Staff to Mall Manager or Admin. All role changes are audited.
              </p>
            </div>
          </div>
          <div id="adminUserTableMount"></div>
        </section>
      ` : ''}
    </div>
  `;

  workspaceEl.querySelector('#profOpenSettingsBtn')?.addEventListener('click', openSettingsModal);

  workspaceEl.querySelector('#profThemeToggle')?.addEventListener('change', (e) => {
    const nextTheme = e.target.checked ? 'dark' : 'light';
    applyTheme(nextTheme, true);
    if (MallState.user?.id) {
      updateProfile(MallState.user.id, {
        preferences: { ...(profile?.preferences || {}), theme: nextTheme, currency: MallState.currency },
      }).catch(() => {});
    }
  });

  workspaceEl.querySelector('#profAvatarInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !MallState.user?.id) return;
    try {
      await uploadAvatar(MallState.user.id, file);
      ToastProvider.success('Profile photo updated');
      renderProfileView(workspaceEl);
    } catch (err) {
      ToastProvider.error(err?.message || 'Unable to upload photo.');
    }
  });

  workspaceEl.querySelector('#profRemoveAvatarBtn')?.addEventListener('click', async () => {
    if (!MallState.user?.id) return;
    try {
      await removeAvatar(MallState.user.id);
      ToastProvider.info('Profile photo removed');
      renderProfileView(workspaceEl);
    } catch (err) {
      ToastProvider.error(err?.message || 'Unable to remove photo.');
    }
  });

  workspaceEl.querySelector('#profileEditForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    saveActiveProfileForm(workspaceEl.querySelector('#profSaveBtn'));
  });

  if (isAdmin) {
    await mountUserManagementPanel(workspaceEl.querySelector('#adminUserTableMount'), { embedded: true });
  }
}

export function refreshProfileView() {
  renderProfileView(document.getElementById('viewWorkspace'));
}
