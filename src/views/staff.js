/**
 * MEGASTORE — Staff & Shift Duty Roster View (/staff)
 * Server-paginated staff_v2 DataTable with Add/Schedule modal, Edit modal,
 * shift status toggle, Delete confirmation, and strict Admin/Mall Manager RBAC.
 */

import { MallState, getAccessibleMallOptions, getDefaultWritableMall } from '../core/state.js';
import { can } from '../core/permissions.js';
import { displayText, escapeHTML } from '../utils/formatters.js';
import { ToastProvider } from '../utils/toast.js';
import { withButtonFeedback } from '../utils/buttonFeedback.js';
import { exportToCSV, exportToExcel, exportToPDF } from '../utils/exportData.js';
import { renderButton } from '../components/button.js';
import { openModal, closeModal } from '../components/modal.js';
import { createDataTable } from '../components/dataTable.js';
import {
  createStaff,
  deleteStaff,
  fetchStaffPage,
  updateStaff,
} from '../services/api.js';

const SHIFT_STATUS_OPTIONS = [
  { value: 'all', label: 'All Shifts' },
  { value: 'On Duty', label: 'On Duty' },
  { value: 'On Break', label: 'On Break' },
  { value: 'Scheduled', label: 'Scheduled' },
  { value: 'Off Duty', label: 'Off Duty' },
];

const SHIFT_STATUS_CHOICES = ['On Duty', 'On Break', 'Scheduled', 'Off Duty'];

let activeTable = null;
let lastLoadedRows = [];

function getShiftPill(status) {
  const s = displayText(status, 'On Duty');
  if (s === 'On Duty') return `<span class="ms-status ms-status--healthy">${escapeHTML(s)}</span>`;
  if (s === 'On Break') return `<span class="ms-status ms-status--low">${escapeHTML(s)}</span>`;
  if (s === 'Scheduled') return `<span class="ms-status ms-status--info">${escapeHTML(s)}</span>`;
  return `<span class="ms-status ms-status--neutral">${escapeHTML(s)}</span>`;
}

export function openStaffModal(existing = null) {
  if (!can(MallState.role, 'staff.manage')) {
    ToastProvider.warning(`Permission denied: role "${MallState.role}" cannot schedule or edit staff.`);
    return;
  }

  const isEdit = Boolean(existing);
  const accessibleMalls = getAccessibleMallOptions(false);
  const defaultMall = existing?.mall_id || getDefaultWritableMall(MallState.selectedMall);
  const mallSelectList = existing?.mall_id && !accessibleMalls.some((m) => m.id === existing.mall_id)
    ? [{ id: existing.mall_id, label: existing.mall_id }, ...accessibleMalls]
    : accessibleMalls;

  openModal({
    title: isEdit ? `Edit Staff · ${existing.name}` : 'Add / Schedule Staff Member',
    width: '600px',
    bodyHtml: `
      <form id="staffModalForm" class="p1-stack" novalidate>
        <div class="ms-form-grid">
          <div>
            <label for="stfFullName" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Full Name *</label>
            <input id="stfFullName" type="text" class="ms-input" value="${escapeHTML(existing?.full_name || '')}" placeholder="e.g. Elena Rostova" required>
            <div class="ms-field-error" id="stfNameErr"></div>
          </div>
          <div>
            <label for="stfCode" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Staff ID Code *</label>
            <input id="stfCode" type="text" class="ms-input" value="${escapeHTML(existing?.staff_code || existing?.id || '')}" placeholder="e.g. STF-105" ${isEdit ? 'readonly' : 'required'}>
            <div class="ms-field-error" id="stfCodeErr"></div>
          </div>
        </div>

        <div class="ms-form-grid">
          <div>
            <label for="stfRole" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Operational Role *</label>
            <input id="stfRole" type="text" class="ms-input" value="${escapeHTML(existing?.role && existing.role !== '-' ? existing.role : '')}" placeholder="e.g. Lead Inventory Auditor" required>
            <div class="ms-field-error" id="stfRoleErr"></div>
          </div>
          <div>
            <label for="stfMall" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Assigned Mall *</label>
            <select id="stfMall" class="ms-select" ${isEdit ? 'disabled' : ''}>
              ${mallSelectList.map((m) => `
                <option value="${escapeHTML(m.id)}" ${m.id === defaultMall ? 'selected' : ''}>${escapeHTML(m.label)}</option>
              `).join('')}
            </select>
          </div>
        </div>

        <div class="ms-form-grid">
          <div>
            <label for="stfZone" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Assigned Mall Zone *</label>
            <input id="stfZone" type="text" class="ms-input" value="${escapeHTML(existing?.zone || '')}" placeholder="e.g. Floor 1 · Luxury Wing" required>
            <div class="ms-field-error" id="stfZoneErr"></div>
          </div>
          <div>
            <label for="stfShiftStatus" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Shift Status</label>
            <select id="stfShiftStatus" class="ms-select">
              ${SHIFT_STATUS_CHOICES.map((s) => `
                <option value="${s}" ${existing?.status === s ? 'selected' : ''}>${s}</option>
              `).join('')}
            </select>
          </div>
        </div>

        <div class="ms-form-grid">
          <div>
            <label for="stfShiftTiming" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Shift Timing</label>
            <input id="stfShiftTiming" type="text" class="ms-input" value="${escapeHTML(existing?.shiftTiming || '')}" placeholder="e.g. 09:00 AM – 06:00 PM">
          </div>
          <div>
            <label for="stfAudits" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Active Audits</label>
            <input id="stfAudits" type="text" class="ms-input" value="${escapeHTML(existing?.audits || '')}" placeholder="e.g. Nike &amp; Sephora Stock Audit">
          </div>
        </div>

        <div class="ms-form-grid">
          <div>
            <label for="stfEmail" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Contact Email *</label>
            <input id="stfEmail" type="email" class="ms-input" value="${escapeHTML(existing?.email || '')}" placeholder="staff@megastore.app" required>
            <div class="ms-field-error" id="stfEmailErr"></div>
          </div>
          <div>
            <label for="stfPhone" style="display:block;font-size:0.8rem;font-weight:700;margin-bottom:6px;">Contact Phone</label>
            <input id="stfPhone" type="tel" class="ms-input" value="${escapeHTML(existing?.phone || '')}" placeholder="+1 555-234-5678">
          </div>
        </div>

        <div id="stfErrBox" class="ms-error-banner" role="alert" style="display:none;margin:0;">
          <span id="stfErrText" style="font-size:0.84rem;font-weight:600;"></span>
        </div>
      </form>
    `,
    footerHtml: `
      ${renderButton({ id: 'stfCancelBtn', label: 'Cancel', variant: 'outline', size: 'sm', arrow: false })}
      ${renderButton({ id: 'stfSaveBtn', label: isEdit ? 'Save Staff' : 'Add Staff', variant: 'orange', size: 'sm' })}
    `,
    onMount: (root) => {
      root.querySelector('#stfCancelBtn')?.addEventListener('click', closeModal);
      root.querySelector('#stfSaveBtn')?.addEventListener('click', () => {
        const nameVal = root.querySelector('#stfFullName')?.value.trim() || '';
        const codeVal = root.querySelector('#stfCode')?.value.trim().toUpperCase() || '';
        const roleVal = root.querySelector('#stfRole')?.value.trim() || '';
        const mallVal = root.querySelector('#stfMall')?.value || defaultMall;
        const zoneVal = root.querySelector('#stfZone')?.value.trim() || '';
        const statusVal = root.querySelector('#stfShiftStatus')?.value || 'On Duty';
        const timingVal = root.querySelector('#stfShiftTiming')?.value.trim() || null;
        const auditsVal = root.querySelector('#stfAudits')?.value.trim() || null;
        const emailVal = root.querySelector('#stfEmail')?.value.trim() || '';
        const phoneVal = root.querySelector('#stfPhone')?.value.trim() || null;

        let valid = true;
        const setErr = (id, msg) => {
          const el = root.querySelector(id);
          if (el) el.textContent = msg;
          if (msg) valid = false;
        };

        setErr('#stfNameErr', nameVal.length < 2 ? 'Full name required' : '');
        setErr('#stfCodeErr', !codeVal ? 'Staff ID required' : '');
        setErr('#stfRoleErr', roleVal.length < 2 ? 'Role required' : '');
        setErr('#stfZoneErr', !zoneVal ? 'Assigned zone required' : '');
        setErr('#stfEmailErr', !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal) ? 'Enter a valid email' : '');

        if (!valid) return;

        const btn = root.querySelector('#stfSaveBtn');
        const errBox = root.querySelector('#stfErrBox');
        const errTxt = root.querySelector('#stfErrText');
        if (errBox) errBox.style.display = 'none';

        withButtonFeedback(btn, async () => {
          try {
            const payload = {
              full_name: nameVal,
              role: roleVal,
              assigned_zone: zoneVal,
              shift_status: statusVal,
              shift_timing: timingVal,
              active_audits: auditsVal,
              contact_email: emailVal,
              contact_phone: phoneVal,
            };
            if (isEdit) {
              await updateStaff(existing.id, payload);
              ToastProvider.success(`Updated ${nameVal}`);
            } else {
              await createStaff({ ...payload, id: codeVal, staff_code: codeVal, mall_id: mallVal });
              ToastProvider.success(`Scheduled ${nameVal} (${codeVal})`);
            }
            closeModal();
            activeTable?.refresh();
          } catch (err) {
            if (errTxt) errTxt.textContent = err?.message || 'Unable to save staff member.';
            if (errBox) errBox.style.display = 'flex';
            throw err;
          }
        }, { loadingText: 'Saving...', successText: 'Saved', errorText: 'Failed' });
      });
    },
  });
}

function openDeleteStaffModal(member) {
  if (!can(MallState.role, 'staff.manage')) {
    ToastProvider.warning(`Permission denied: role "${MallState.role}" cannot remove staff.`);
    return;
  }

  openModal({
    title: 'Remove Staff Member',
    width: '440px',
    bodyHtml: `
      <p style="font-size:0.9rem;">
        Remove <strong>${escapeHTML(displayText(member.name))}</strong> (<code>${escapeHTML(displayText(member.staffCode))}</code>) from the Megastore duty roster?
      </p>
    `,
    footerHtml: `
      ${renderButton({ id: 'stfDelCancelBtn', label: 'Cancel', variant: 'outline', size: 'sm', arrow: false })}
      ${renderButton({ id: 'stfDelConfirmBtn', label: 'Delete Record', variant: 'solid', size: 'sm' })}
    `,
    onMount: (root) => {
      root.querySelector('#stfDelCancelBtn')?.addEventListener('click', closeModal);
      root.querySelector('#stfDelConfirmBtn')?.addEventListener('click', () => {
        const btn = root.querySelector('#stfDelConfirmBtn');
        withButtonFeedback(btn, async () => {
          await deleteStaff(member.id);
          ToastProvider.info(`Removed ${member.name} from duty roster`);
          closeModal();
          activeTable?.refresh();
        }, { loadingText: 'Removing...', successText: 'Removed' });
      });
    },
  });
}

export function exportStaffSnapshot(format = 'csv') {
  if (!lastLoadedRows.length) {
    ToastProvider.warning('No staff records on this page to export.');
    return;
  }
  const cfg = {
    filename: 'megastore-staff',
    moduleKey: 'staff',
    moduleTitle: 'Staff Directory',
    scopeLabel: 'Current Page',
    mallLabel: MallState.selectedMall,
    includeTotals: false,
    data: lastLoadedRows,
    columns: [
      { key: 'name', label: 'Staff Name' },
      { key: 'staffCode', label: 'Staff ID' },
      { key: 'role', label: 'Role' },
      { key: 'zone', label: 'Zone' },
      { key: 'status', label: 'Shift Status' },
      { key: 'shiftTiming', label: 'Shift Timing' },
      { key: 'audits', label: 'Active Audits' },
      { key: 'contact', label: 'Contact' },
    ],
  };

  if (format === 'xlsx') exportToExcel(cfg);
  else if (format === 'pdf') exportToPDF(cfg);
  else exportToCSV(cfg);
  ToastProvider.success(`Staff ${format.toUpperCase()} exported`);
}

export async function renderStaffView(workspaceEl) {
  if (!workspaceEl) return;

  workspaceEl.innerHTML = `<div class="ms-view-enter" id="staffTableMount"></div>`;
  const mountEl = workspaceEl.querySelector('#staffTableMount');
  const canManage = can(MallState.role, 'staff.manage');

  const loadPage = async (queryState) => {
    if (!mountEl.isConnected) return;
    activeTable.setData({ loading: true, error: null });
    try {
      const res = await fetchStaffPage({
        mallId: MallState.selectedMall,
        page: queryState.page,
        pageSize: queryState.pageSize,
        search: queryState.search,
        shiftStatus: queryState.filters?.shiftStatus || 'all',
        sortKey: queryState.sortKey || 'name',
        sortDir: queryState.sortDir || 'asc',
      });
      if (!mountEl.isConnected) return;
      lastLoadedRows = res.rows;
      activeTable.setData({
        rows: res.rows,
        totalCount: res.totalCount,
        page: res.page,
        loading: false,
        error: null,
      });
    } catch (err) {
      if (!mountEl.isConnected) return;
      lastLoadedRows = [];
      activeTable.setData({
        rows: [],
        totalCount: 0,
        loading: false,
        error: err?.message || 'Unable to load staff roster from Supabase.',
      });
    }
  };

  activeTable = createDataTable(mountEl, {
    id: 'staffDataTable',
    caption: 'Mall staff duty roster and shift schedules',
    unitLabel: 'staff members',
    rowKey: (row) => row.id,
    stickyFirstCol: true,
    pageSizeOptions: [10, 25, 50],
    initialState: { page: 1, pageSize: 10, sortKey: 'name', sortDir: 'asc' },
    toolbar: {
      search: {
        placeholder: 'Search name, ID, role, zone, or email...',
        label: 'Search staff roster',
      },
      selects: [
        { id: 'shiftStatus', label: 'Filter by shift status', value: 'all', options: SHIFT_STATUS_OPTIONS },
      ],
      actions: canManage
        ? [{ id: 'add-staff', label: 'Add / Schedule Staff', variant: 'accent', onClick: () => openStaffModal(null) }]
        : [],
    },
    emptyState: {
      title: 'No Staff Members Scheduled',
      message: canManage
        ? 'No staff members match your active filters yet. Click "Add / Schedule Staff" to create your first roster entry.'
        : 'No staff roster entries match your filters.',
      actionLabel: canManage ? 'Add Staff Member' : '',
      onAction: canManage ? () => openStaffModal(null) : null,
    },
    columns: [
      {
        key: 'name',
        label: 'Staff Name & ID',
        sortable: true,
        minWidth: '185px',
        render: (row) => `
          <div>
            <div class="ms-dt__primary-title">${escapeHTML(displayText(row.name))}</div>
            <div class="ms-dt__subline"><span class="ms-dt__sku">${escapeHTML(displayText(row.staffCode))}</span></div>
          </div>
        `,
      },
      {
        key: 'role',
        label: 'Role',
        sortable: true,
        minWidth: '165px',
        render: (row) => `<span>${escapeHTML(displayText(row.role))}</span>`,
      },
      {
        key: 'zone',
        label: 'Zone',
        sortable: true,
        minWidth: '155px',
        render: (row) => `<span>${escapeHTML(displayText(row.zone))}</span>`,
      },
      {
        key: 'status',
        label: 'Shift Status',
        sortable: true,
        minWidth: '125px',
        render: (row) => getShiftPill(row.status),
      },
      {
        key: 'shiftTiming',
        label: 'Shift Timing',
        sortable: true,
        minWidth: '150px',
        render: (row) => `<span>${escapeHTML(displayText(row.shiftTiming))}</span>`,
      },
      {
        key: 'audits',
        label: 'Active Audits',
        minWidth: '175px',
        render: (row) => `<span>${escapeHTML(displayText(row.audits))}</span>`,
      },
      {
        key: 'contact',
        label: 'Contact',
        minWidth: '180px',
        render: (row) => {
          if (!row.email && !row.phone) return '<span>-</span>';
          return `
            <div>
              ${row.email ? `<a href="mailto:${escapeHTML(row.email)}" style="color:var(--brand-accent-text);font-weight:600;font-size:0.82rem;">${escapeHTML(row.email)}</a>` : ''}
              ${row.phone ? `<div class="ms-dt__subline">${escapeHTML(row.phone)}</div>` : ''}
            </div>
          `;
        },
      },
      {
        key: 'actions',
        label: 'Actions',
        align: 'right',
        minWidth: '215px',
        tdClass: 'ms-dt__actions-cell',
        render: (row) => {
          if (!canManage) {
            return `<span class="ms-dt__subline">View only</span>`;
          }
          const nextShift = row.status === 'On Duty' ? 'Off Duty' : 'On Duty';
          return `
            <div class="ms-dt__btn-row">
              <button type="button" class="ms-dt__action-btn" data-row-action="toggle-shift" data-row-key="${escapeHTML(row.id)}">
                ${escapeHTML(nextShift)}
              </button>
              <button type="button" class="ms-dt__action-btn" data-row-action="edit" data-row-key="${escapeHTML(row.id)}">Edit</button>
              <button type="button" class="ms-dt__action-btn" data-row-action="delete" data-row-key="${escapeHTML(row.id)}">Delete</button>
            </div>
          `;
        },
      },
    ],
    onQueryChange: loadPage,
    onRetry: () => loadPage(activeTable.getState()),
    onRowAction: async (action, row, btn) => {
      if (action === 'edit') {
        openStaffModal(row);
      } else if (action === 'delete') {
        openDeleteStaffModal(row);
      } else if (action === 'toggle-shift') {
        const nextStatus = row.status === 'On Duty' ? 'Off Duty' : 'On Duty';
        await withButtonFeedback(btn, async () => {
          await updateStaff(row.id, { shift_status: nextStatus });
          ToastProvider.info(`Updated ${row.name} shift to ${nextStatus}`);
          activeTable?.refresh();
        }, { loadingText: '...', successText: 'Saved' });
      }
    },
  });

  await loadPage(activeTable.getState());
}

export function refreshStaffView() {
  activeTable?.refresh();
}
