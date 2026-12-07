/**
 * MEGASTORE — Admin User Management View (/users & embedded in /profile)
 * Admin-only workspace to list users, change roles, assign/remove malls, and invite users by email.
 */

import { MALL_OPTIONS, MallState } from '../core/state.js';
import { can } from '../core/permissions.js';
import { navigate } from '../core/router.js';
import { displayText, escapeHTML, formatConsistentDate } from '../utils/formatters.js';
import { ToastProvider } from '../utils/toast.js';
import { withButtonFeedback } from '../utils/buttonFeedback.js';
import { renderButton } from '../components/button.js';
import { createDataTable } from '../components/dataTable.js';
import {
  adminAssignMall,
  adminChangeUserRole,
  adminInviteUser,
  adminRevokeInvite,
  adminRevokeMall,
  listUsersWithMalls,
} from '../services/profile.js';

const ROLE_OPTIONS = ['Staff', 'Mall Manager', 'Admin'];
const ASSIGNABLE_MALLS = MALL_OPTIONS.filter((m) => m.id !== 'ALL');

export function getRolePill(role) {
  if (role === 'Admin') return `<span class="ms-status ms-status--critical">Admin</span>`;
  if (role === 'Mall Manager') return `<span class="ms-status ms-status--info">Mall Manager</span>`;
  return `<span class="ms-status ms-status--healthy">Staff</span>`;
}

function renderMallChipsCell(row, mallAccessReady) {
  if (!mallAccessReady) {
    return `<span style="font-size:0.76rem;color:var(--muted);">Apply <code>supabase/06_mall_access.sql</code> to assign malls</span>`;
  }

  const assigned = Array.isArray(row.malls) ? row.malls : [];
  const availableToAdd = ASSIGNABLE_MALLS.filter((m) => !assigned.includes(m.id));

  const chipsHtml = assigned.length
    ? assigned
        .map(
          (mallId) => `
            <span class="ms-dt__batch" style="display:inline-flex;align-items:center;gap:5px;padding:3px 7px;">
              <span>${escapeHTML(mallId)}</span>
              <button
                type="button"
                data-row-action="revoke-mall"
                data-row-key="${escapeHTML(row.id)}"
                data-mall-id="${escapeHTML(mallId)}"
                aria-label="Remove ${escapeHTML(mallId)} from ${escapeHTML(displayText(row.email))}"
                title="Remove ${escapeHTML(mallId)}"
                style="border:0;background:transparent;color:inherit;font-weight:900;cursor:pointer;padding:0 2px;line-height:1;font-size:0.85rem;"
              >&times;</button>
            </span>
          `
        )
        .join('')
    : row.is_platform_admin
      ? `<span class="ms-status ms-status--info">Platform Access</span>`
      : `<span class="ms-status ms-status--low">Waiting for access</span>`;

  const assignControls = availableToAdd.length
    ? `
      <div class="ms-dt__btn-row" style="margin-top:6px;">
        <select
          class="ms-dt__select"
          style="min-width:140px;min-height:28px;padding:3px 6px;font-size:0.74rem;"
          data-assign-mall-select="${escapeHTML(row.id)}"
          aria-label="Assign mall to ${escapeHTML(displayText(row.email))}"
        >
          ${availableToAdd.map((m) => `<option value="${escapeHTML(m.id)}">${escapeHTML(m.id)} · ${escapeHTML(m.label.split('·')[1]?.trim() || m.label)}</option>`).join('')}
        </select>
        <button
          type="button"
          class="ms-dt__action-btn"
          data-row-action="assign-mall"
          data-row-key="${escapeHTML(row.id)}"
        >+ Assign</button>
      </div>
    `
    : `<div class="ms-dt__subline" style="margin-top:4px;">All catalog malls assigned</div>`;

  return `
    <div>
      <div style="display:flex;flex-wrap:wrap;gap:5px;align-items:center;">${chipsHtml}</div>
      ${assignControls}
    </div>
  `;
}

export async function mountUserManagementPanel(containerEl, { embedded = false } = {}) {
  if (!containerEl) return;

  if (!can(MallState.role, 'settings.global')) {
    containerEl.innerHTML = `
      <div class="ms-card p1-stack" style="border-color:var(--status-critical);">
        <span class="ms-status ms-status--critical" style="align-self:flex-start;">Admin Only</span>
        <h3 style="font-size:1.1rem;text-transform:uppercase;">Restricted Workspace</h3>
        <p style="font-size:0.875rem;color:var(--muted);max-width:56ch;">
          Only Administrators can view workspace users, change roles, assign malls, or send invitations.
          Your current role is <strong>${escapeHTML(MallState.role)}</strong>.
        </p>
        ${embedded ? '' : `<div>${renderButton({ id: 'usersDeniedBackBtn', label: 'Back to Dashboard', variant: 'outline', size: 'sm' })}</div>`}
      </div>
    `;
    containerEl.querySelector('#usersDeniedBackBtn')?.addEventListener('click', () => navigate('/dashboard'));
    return;
  }

  let userTable = null;
  let cachedUsers = [];
  let cachedInvites = [];
  let mallAccessReady = true;

  containerEl.innerHTML = `
    <div class="p1-stack">
      <section class="ms-card p1-stack" style="gap:12px;">
        <div style="display:flex;align-items:flex-end;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <span class="type-kicker">Invite &amp; Pre-Authorize</span>
            <h3 style="font-size:1.05rem;text-transform:uppercase;margin-top:4px;">Invite User by Email</h3>
            <p style="font-size:0.82rem;color:var(--muted);margin-top:2px;">
              Pre-assign a mall and role to an existing or new teammate. New users receive their mall access automatically when they confirm their email.
            </p>
          </div>
        </div>

        <form id="inviteUserForm" class="ms-form-grid ms-form-grid--3" style="align-items:end;" novalidate>
          <div>
            <label for="inviteUserEmail" style="display:block;font-size:0.78rem;font-weight:700;margin-bottom:5px;">Work Email *</label>
            <input id="inviteUserEmail" type="email" class="ms-input" placeholder="manager@megastore.com" required>
          </div>
          <div>
            <label for="inviteUserMall" style="display:block;font-size:0.78rem;font-weight:700;margin-bottom:5px;">Target Mall *</label>
            <select id="inviteUserMall" class="ms-select">
              ${ASSIGNABLE_MALLS.map((m) => `<option value="${escapeHTML(m.id)}">${escapeHTML(m.label)}</option>`).join('')}
            </select>
          </div>
          <div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;">
            <div style="flex:1 1 130px;">
              <label for="inviteUserRole" style="display:block;font-size:0.78rem;font-weight:700;margin-bottom:5px;">Role</label>
              <select id="inviteUserRole" class="ms-select">
                ${ROLE_OPTIONS.map((r) => `<option value="${r}" ${r === 'Staff' ? 'selected' : ''}>${r}</option>`).join('')}
              </select>
            </div>
            ${renderButton({ id: 'inviteUserSubmitBtn', type: 'submit', label: 'Send Invite', variant: 'orange', size: 'sm' })}
          </div>
        </form>

        <div id="inviteUserFeedback" style="display:none;padding:10px 12px;border:1px solid var(--border);font-size:0.82rem;"></div>
      </section>

      <section class="p1-stack" style="gap:10px;">
        <div id="adminUserTableMount"></div>
      </section>

      <section id="pendingInvitesSection" class="ms-card p1-stack" style="display:none;gap:10px;">
        <div>
          <span class="type-kicker">Pending Access Grants</span>
          <h3 style="font-size:0.98rem;text-transform:uppercase;margin-top:4px;">Pending Invitations</h3>
        </div>
        <div id="pendingInvitesMount" style="overflow:auto;"></div>
      </section>
    </div>
  `;

  const tableMount = containerEl.querySelector('#adminUserTableMount');
  const invitesSection = containerEl.querySelector('#pendingInvitesSection');
  const invitesMount = containerEl.querySelector('#pendingInvitesMount');
  const inviteForm = containerEl.querySelector('#inviteUserForm');
  const inviteFeedback = containerEl.querySelector('#inviteUserFeedback');

  function applyUsersFilterAndRender(queryState) {
    if (!userTable) return;
    const q = String(queryState.search || '').trim().toLowerCase();
    const roleFilter = queryState.filters?.role || 'all';
    const mallFilter = queryState.filters?.mall || 'all';
    const sortKey = queryState.sortKey || 'role';
    const mult = queryState.sortDir === 'desc' ? -1 : 1;

    let list = [...cachedUsers];
    if (q) {
      list = list.filter(
        (u) =>
          String(u.full_name || '').toLowerCase().includes(q) ||
          String(u.display_name || '').toLowerCase().includes(q) ||
          String(u.email || '').toLowerCase().includes(q) ||
          String(u.department || '').toLowerCase().includes(q) ||
          (u.malls || []).some((m) => m.toLowerCase().includes(q))
      );
    }
    if (roleFilter !== 'all') {
      list = list.filter((u) => u.role === roleFilter);
    }
    if (mallFilter === 'unassigned') {
      list = list.filter((u) => (!u.malls || u.malls.length === 0) && !u.is_platform_admin);
    } else if (mallFilter !== 'all') {
      list = list.filter((u) => (u.malls || []).includes(mallFilter));
    }

    list.sort((a, b) => {
      if (sortKey === 'email') return mult * String(a.email || '').localeCompare(String(b.email || ''));
      if (sortKey === 'name') {
        return mult * String(a.full_name || a.display_name || '').localeCompare(String(b.full_name || b.display_name || ''));
      }
      if (sortKey === 'created_at') return mult * String(a.created_at || '').localeCompare(String(b.created_at || ''));
      return mult * String(a.role || '').localeCompare(String(b.role || ''));
    });

    const pageSize = Math.max(1, Number(queryState.pageSize) || 10);
    const totalCount = list.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    const safePage = Math.min(Math.max(1, Number(queryState.page) || 1), totalPages);
    const start = (safePage - 1) * pageSize;

    userTable.setData({
      rows: list.slice(start, start + pageSize),
      totalCount,
      page: safePage,
      loading: false,
      error: null,
    });
  }

  function renderPendingInvites() {
    if (!invitesSection || !invitesMount) return;
    if (!cachedInvites.length) {
      invitesSection.style.display = 'none';
      invitesMount.innerHTML = '';
      return;
    }

    invitesSection.style.display = '';
    invitesMount.innerHTML = `
      <table class="ms-dt__table" style="font-size:0.8rem;">
        <thead>
          <tr>
            <th scope="col">Invited Email</th>
            <th scope="col">Target Mall</th>
            <th scope="col">Assigned Role</th>
            <th scope="col">Sent On</th>
            <th scope="col" class="ms-dt__actions-cell">Action</th>
          </tr>
        </thead>
        <tbody>
          ${cachedInvites
            .map(
              (inv) => `
              <tr>
                <td><strong>${escapeHTML(displayText(inv.email))}</strong></td>
                <td><span class="ms-dt__batch">${escapeHTML(inv.mall_id)}</span></td>
                <td>${getRolePill(inv.assigned_role)}</td>
                <td>${escapeHTML(formatConsistentDate(inv.created_at))}</td>
                <td class="ms-dt__actions-cell">
                  <button
                    type="button"
                    class="ms-dt__action-btn"
                    data-revoke-invite-id="${escapeHTML(String(inv.id))}"
                  >Revoke</button>
                </td>
              </tr>
            `
            )
            .join('')}
        </tbody>
      </table>
    `;

    invitesMount.querySelectorAll('[data-revoke-invite-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const inviteId = Number(btn.getAttribute('data-revoke-invite-id'));
        if (!inviteId) return;
        await withButtonFeedback(
          btn,
          async () => {
            await adminRevokeInvite(inviteId);
            ToastProvider.info('Pending invite revoked');
            await loadUsers();
          },
          { loadingText: 'Revoking...', successText: 'Revoked', errorText: 'Failed' }
        );
      });
    });
  }

  const loadUsers = async () => {
    if (!tableMount?.isConnected) return;
    userTable.setData({ loading: true, error: null });
    try {
      const res = await listUsersWithMalls();
      if (!tableMount.isConnected) return;
      cachedUsers = res.users || [];
      cachedInvites = res.pendingInvites || [];
      mallAccessReady = Boolean(res.mallAccessReady);
      applyUsersFilterAndRender(userTable.getState());
      renderPendingInvites();
    } catch (err) {
      if (!tableMount.isConnected) return;
      cachedUsers = [];
      cachedInvites = [];
      userTable.setData({
        rows: [],
        totalCount: 0,
        loading: false,
        error: err?.message || 'Unable to load workspace users.',
      });
    }
  };

  userTable = createDataTable(tableMount, {
    id: 'adminUserManagementTable',
    caption: 'Megastore registered accounts, roles, and per-mall access assignments',
    unitLabel: 'users',
    rowKey: (row) => row.id,
    stickyFirstCol: true,
    pageSizeOptions: [10, 25, 50],
    initialState: { page: 1, pageSize: 10, sortKey: 'role', sortDir: 'asc' },
    toolbar: {
      search: { placeholder: 'Search name, email, or mall...', label: 'Search users' },
      selects: [
        {
          id: 'role',
          label: 'Filter by role',
          value: 'all',
          options: [
            { value: 'all', label: 'All Roles' },
            { value: 'Admin', label: 'Admin' },
            { value: 'Mall Manager', label: 'Mall Manager' },
            { value: 'Staff', label: 'Staff' },
          ],
        },
        {
          id: 'mall',
          label: 'Filter by mall',
          value: 'all',
          options: [
            { value: 'all', label: 'All Malls' },
            { value: 'unassigned', label: 'Waiting for Access' },
            ...ASSIGNABLE_MALLS.map((m) => ({ value: m.id, label: m.id })),
          ],
        },
      ],
      actions: [{ id: 'refresh-users', label: 'Refresh Users', onClick: loadUsers }],
    },
    emptyState: {
      title: 'No Matching User Accounts',
      message: 'No registered profiles match the current search, role, or mall filter.',
    },
    columns: [
      {
        key: 'name',
        label: 'User',
        sortable: true,
        minWidth: '185px',
        render: (row) => `
          <div>
            <div class="ms-dt__primary-title">
              ${escapeHTML(displayText(row.full_name || row.display_name))}
              ${row.id === MallState.user?.id ? '<span class="ms-dt__batch" style="margin-left:6px;">You</span>' : ''}
            </div>
            <div class="ms-dt__subline">Joined ${escapeHTML(formatConsistentDate(row.created_at))}</div>
          </div>
        `,
      },
      {
        key: 'email',
        label: 'Email',
        sortable: true,
        minWidth: '205px',
        render: (row) => `<span>${escapeHTML(displayText(row.email))}</span>`,
      },
      {
        key: 'role',
        label: 'Current Role',
        sortable: true,
        minWidth: '130px',
        render: (row) => `
          <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-start;">
            ${getRolePill(row.role)}
            ${row.is_platform_admin ? '<span class="ms-dt__subline">Platform Admin</span>' : ''}
          </div>
        `,
      },
      {
        key: 'malls',
        label: 'Assigned Malls',
        minWidth: '275px',
        render: (row) => renderMallChipsCell(row, mallAccessReady),
      },
      {
        key: 'assign',
        label: 'Change Role',
        align: 'right',
        minWidth: '220px',
        tdClass: 'ms-dt__actions-cell',
        render: (row) => `
          <div class="ms-dt__btn-row">
            <select
              class="ms-dt__select"
              style="min-width:128px;min-height:30px;padding:4px 8px;font-size:0.75rem;"
              data-user-role-select="${escapeHTML(row.id)}"
              aria-label="Role for ${escapeHTML(displayText(row.email))}"
            >
              ${ROLE_OPTIONS.map((r) => `<option value="${r}" ${row.role === r ? 'selected' : ''}>${r}</option>`).join('')}
            </select>
            <button
              type="button"
              class="ms-dt__action-btn ms-dt__action-btn--accent"
              data-row-action="save-role"
              data-row-key="${escapeHTML(row.id)}"
            >Update</button>
          </div>
        `,
      },
    ],
    onQueryChange: applyUsersFilterAndRender,
    onRetry: loadUsers,
    onRowAction: async (action, row, btn) => {
      if (action === 'save-role') {
        const selectEl = tableMount.querySelector(`[data-user-role-select="${CSS.escape(row.id)}"]`);
        const nextRole = selectEl?.value || row.role;
        if (nextRole === row.role) {
          ToastProvider.info(`${displayText(row.email)} already has role ${nextRole}.`);
          return;
        }
        await withButtonFeedback(
          btn,
          async () => {
            await adminChangeUserRole(row.id, nextRole);
            ToastProvider.success(`Updated ${displayText(row.email)} to ${nextRole}`);
            await loadUsers();
          },
          { loadingText: 'Saving...', successText: 'Saved', errorText: 'Failed' }
        );
      } else if (action === 'assign-mall') {
        const mallSel = tableMount.querySelector(`[data-assign-mall-select="${CSS.escape(row.id)}"]`);
        const mallId = mallSel?.value;
        if (!mallId) return;
        await withButtonFeedback(
          btn,
          async () => {
            await adminAssignMall(row.id, mallId, row.role);
            ToastProvider.success(`Assigned ${mallId} to ${displayText(row.email)}`);
            await loadUsers();
          },
          { loadingText: 'Adding...', successText: 'Assigned', errorText: 'Failed' }
        );
      } else if (action === 'revoke-mall') {
        const mallId = btn?.getAttribute('data-mall-id');
        if (!mallId) return;
        if (row.id === MallState.user?.id && (row.malls || []).length <= 1 && !row.is_platform_admin) {
          ToastProvider.warning('Caution: removing your own last mall assignment would lock your workspace view.');
          return;
        }
        btn.disabled = true;
        try {
          await adminRevokeMall(row.id, mallId);
          ToastProvider.info(`Removed ${mallId} from ${displayText(row.email)}`);
          await loadUsers();
        } catch (err) {
          btn.disabled = false;
          ToastProvider.error(err?.message || `Unable to remove ${mallId}.`);
        }
      }
    },
  });

  inviteForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const emailEl = containerEl.querySelector('#inviteUserEmail');
    const mallEl = containerEl.querySelector('#inviteUserMall');
    const roleEl = containerEl.querySelector('#inviteUserRole');
    const submitBtn = containerEl.querySelector('#inviteUserSubmitBtn');

    const email = emailEl?.value.trim() || '';
    const mallId = mallEl?.value || '';
    const role = roleEl?.value || 'Staff';

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      if (inviteFeedback) {
        inviteFeedback.style.display = 'block';
        inviteFeedback.style.borderColor = 'var(--status-critical)';
        inviteFeedback.textContent = 'Enter a valid work email address.';
      }
      emailEl?.focus();
      return;
    }

    await withButtonFeedback(
      submitBtn,
      async () => {
        const result = await adminInviteUser({ email, mallId, role });
        if (inviteFeedback) {
          inviteFeedback.style.display = 'block';
          inviteFeedback.style.borderColor = result.warning ? 'var(--orange)' : 'var(--status-healthy)';
          inviteFeedback.textContent = result.message;
        }
        if (emailEl) emailEl.value = '';
        ToastProvider.success(result.existing_user_assigned ? `Assigned ${mallId} to ${email}` : `Invite saved for ${email}`);
        await loadUsers();
      },
      { loadingText: 'Inviting...', successText: 'Invited', errorText: 'Failed' }
    ).catch((err) => {
      if (inviteFeedback) {
        inviteFeedback.style.display = 'block';
        inviteFeedback.style.borderColor = 'var(--status-critical)';
        inviteFeedback.textContent = err?.message || 'Unable to create user invitation.';
      }
    });
  });

  await loadUsers();
}

export async function renderUsersView(workspaceEl) {
  if (!workspaceEl) return;

  workspaceEl.innerHTML = `
    <div class="ms-view-enter p1-stack">
      <div class="ms-card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div>
          <span class="type-kicker">Admin Governance</span>
          <h2 style="font-size:1.3rem;text-transform:uppercase;margin-top:4px;">User &amp; Mall Access Management</h2>
          <p style="font-size:0.85rem;color:var(--muted);margin-top:2px;">
            Assign malls, change user roles, or invite teammates by email. All database queries enforce these grants via Row-Level Security.
          </p>
        </div>
      </div>
      <div id="usersPageMount"></div>
    </div>
  `;

  await mountUserManagementPanel(workspaceEl.querySelector('#usersPageMount'));
}

export function refreshUsersView() {
  renderUsersView(document.getElementById('viewWorkspace'));
}
