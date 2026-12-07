/**
 * MEGASTORE — Reusable Server-Paginated DataTable Component
 * Supports sticky headers, sortable columns, search + select + toggle toolbars,
 * bulk selection + action bar, pinned left column on mobile scroll,
 * skeleton rows, empty states, retryable error states, and numeric pagination.
 */

import { escapeHTML } from '../utils/formatters.js';

function getPaginationRange(currentPage, totalPages) {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  if (currentPage <= 4) {
    return [1, 2, 3, 4, 5, '...', totalPages];
  }
  if (currentPage >= totalPages - 3) {
    return [1, '...', totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
  }
  return [1, '...', currentPage - 1, currentPage, currentPage + 1, '...', totalPages];
}

export function createDataTable(containerEl, config = {}) {
  const {
    id = 'msDataTable',
    caption = 'Data table',
    unitLabel = 'items',
    rowKey = (row) => String(row?.id ?? ''),
    striped = false,
    selectable = false,
    stickyFirstCol = true,
    bulkActions = [],
    toolbar = {},
    columns = [],
    pageSizeOptions = [10, 25, 50],
    initialState = {},
    emptyState = {
      title: 'No matching records',
      message: 'No data matches your current search or filters.',
    },
    onQueryChange = null,
    onRetry = null,
    onRowAction = null,
    onRowClick = null,
    viewMode = 'table',
    renderCard = null,
    viewSwitch = null,
  } = config;

  let currentViewMode = viewMode === 'cards' ? 'cards' : 'table';
  let activeViewSwitchValue = viewSwitch?.value || (currentViewMode === 'cards' ? 'grid' : 'list');

  const state = {
    page: Math.max(1, Number(initialState.page) || 1),
    pageSize: pageSizeOptions.includes(Number(initialState.pageSize)) ? Number(initialState.pageSize) : 10,
    sortKey: initialState.sortKey || '',
    sortDir: initialState.sortDir === 'desc' ? 'desc' : 'asc',
    search: String(initialState.search || ''),
    filters: { ...(initialState.filters || {}) },
    toggles: { ...(initialState.toggles || {}) },
  };

  (toolbar.selects || []).forEach((s) => {
    if (!(s.id in state.filters)) {
      state.filters[s.id] = s.value ?? 'all';
    }
  });
  (toolbar.toggles || []).forEach((t) => {
    if (!(t.id in state.toggles)) {
      state.toggles[t.id] = Boolean(t.checked);
    }
  });

  let rows = [];
  let totalCount = 0;
  let loading = false;
  let error = null;
  let searchDebounceTimer = null;

  const selectedKeys = new Set();
  const selectedRowCache = new Map();

  containerEl.innerHTML = `
    <div class="ms-dt ${selectable ? 'ms-dt--selectable' : ''}" id="${escapeHTML(id)}">
      <div class="ms-dt__toolbar" data-dt-toolbar></div>
      <div class="ms-dt__bulk" data-dt-bulk style="display:none;"></div>
      <div class="ms-dt__scroll" data-dt-scroll>
        <table class="ms-dt__table ${striped ? 'ms-dt__table--striped' : ''}">
          <caption>${escapeHTML(caption)}</caption>
          <thead data-dt-thead></thead>
          <tbody data-dt-tbody></tbody>
        </table>
      </div>
      <div class="ms-dt__cards-wrap" data-dt-cards style="display:none;"></div>
      <div class="ms-dt__footer" data-dt-footer></div>
    </div>
  `;

  const toolbarEl = containerEl.querySelector('[data-dt-toolbar]');
  const bulkEl = containerEl.querySelector('[data-dt-bulk]');
  const scrollEl = containerEl.querySelector('[data-dt-scroll]');
  const cardsEl = containerEl.querySelector('[data-dt-cards]');
  const theadEl = containerEl.querySelector('[data-dt-thead]');
  const tbodyEl = containerEl.querySelector('[data-dt-tbody]');
  const footerEl = containerEl.querySelector('[data-dt-footer]');

  function triggerQueryChange() {
    if (typeof onQueryChange === 'function') {
      onQueryChange({
        ...state,
        filters: { ...state.filters },
        toggles: { ...state.toggles },
      });
    }
  }

  function renderToolbar() {
    const searchCfg = toolbar.search;
    const selects = toolbar.selects || [];
    const toggles = toolbar.toggles || [];
    const actions = toolbar.actions || [];
    const hasControls = Boolean(searchCfg || selects.length || toggles.length || actions.length || viewSwitch);

    if (!hasControls) {
      toolbarEl.style.display = 'none';
      return;
    }
    toolbarEl.style.display = 'flex';

    toolbarEl.innerHTML = `
      <div class="ms-dt__toolbar-left">
        ${searchCfg ? `
          <div class="ms-dt__search-wrap">
            <svg class="ms-dt__search-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
              <circle cx="11" cy="11" r="8"></circle>
              <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            </svg>
            <input
              type="search"
              id="${escapeHTML(id)}-search"
              class="ms-dt__search"
              placeholder="${escapeHTML(searchCfg.placeholder || 'Search...')}"
              value="${escapeHTML(state.search)}"
              aria-label="${escapeHTML(searchCfg.label || searchCfg.placeholder || 'Search table')}"
            >
            <button
              type="button"
              id="${escapeHTML(id)}-search-clear"
              class="ms-dt__search-clear"
              aria-label="Clear search"
              style="display:${state.search ? 'inline-block' : 'none'};"
            >&times;</button>
          </div>
        ` : ''}

        ${selects.map((sel) => `
          <select
            id="${escapeHTML(id)}-filter-${escapeHTML(sel.id)}"
            data-filter-id="${escapeHTML(sel.id)}"
            class="ms-dt__select"
            aria-label="${escapeHTML(sel.label || sel.id)}"
          >
            ${(sel.options || []).map((opt) => `
              <option value="${escapeHTML(opt.value)}" ${String(state.filters[sel.id]) === String(opt.value) ? 'selected' : ''}>
                ${escapeHTML(opt.label)}
              </option>
            `).join('')}
          </select>
        `).join('')}
      </div>

      <div class="ms-dt__toolbar-right">
        ${actions.map((act) => `
          <button
            type="button"
            id="${escapeHTML(id)}-act-${escapeHTML(act.id)}"
            data-toolbar-act="${escapeHTML(act.id)}"
            class="ms-dt__action-btn ${act.variant === 'accent' ? 'ms-dt__action-btn--accent' : ''}"
            ${act.disabled ? 'disabled' : ''}
          >${escapeHTML(act.label)}</button>
        `).join('')}

        ${toggles.map((tog) => `
          <label class="ms-dt__toggle" for="${escapeHTML(id)}-tog-${escapeHTML(tog.id)}">
            <input
              type="checkbox"
              id="${escapeHTML(id)}-tog-${escapeHTML(tog.id)}"
              data-toggle-id="${escapeHTML(tog.id)}"
              ${state.toggles[tog.id] ? 'checked' : ''}
            >
            <span class="ms-dt__toggle-track" aria-hidden="true">
              <span class="ms-dt__toggle-thumb"></span>
            </span>
            <span>${escapeHTML(tog.label)}</span>
          </label>
        `).join('')}

        ${viewSwitch ? `
          <div class="ms-dt__seg" role="group" aria-label="View mode">
            <button
              type="button"
              class="ms-dt__seg-btn ${activeViewSwitchValue === 'grid' ? 'is-active' : ''}"
              data-view-switch="grid"
              aria-pressed="${activeViewSwitchValue === 'grid' ? 'true' : 'false'}"
            >Grid</button>
            <button
              type="button"
              class="ms-dt__seg-btn ${activeViewSwitchValue === 'list' ? 'is-active' : ''}"
              data-view-switch="list"
              aria-pressed="${activeViewSwitchValue === 'list' ? 'true' : 'false'}"
            >List</button>
          </div>
        ` : ''}
      </div>
    `;

    const searchInput = toolbarEl.querySelector(`#${id}-search`);
    const searchClear = toolbarEl.querySelector(`#${id}-search-clear`);

    searchInput?.addEventListener('input', (e) => {
      state.search = e.target.value;
      if (searchClear) searchClear.style.display = state.search ? 'inline-block' : 'none';
      if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        state.page = 1;
        triggerQueryChange();
      }, 220);
    });

    searchInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
        state.page = 1;
        triggerQueryChange();
      }
    });

    searchClear?.addEventListener('click', () => {
      if (searchInput) searchInput.value = '';
      if (searchClear) searchClear.style.display = 'none';
      state.search = '';
      state.page = 1;
      triggerQueryChange();
      searchInput?.focus();
    });

    toolbarEl.querySelectorAll('[data-filter-id]').forEach((el) => {
      el.addEventListener('change', (e) => {
        const fId = e.target.getAttribute('data-filter-id');
        state.filters[fId] = e.target.value;
        state.page = 1;
        triggerQueryChange();
      });
    });

    toolbarEl.querySelectorAll('[data-toggle-id]').forEach((el) => {
      el.addEventListener('change', (e) => {
        const tId = e.target.getAttribute('data-toggle-id');
        state.toggles[tId] = Boolean(e.target.checked);
        state.page = 1;
        triggerQueryChange();
      });
    });

    toolbarEl.querySelectorAll('[data-toolbar-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const actId = btn.getAttribute('data-toolbar-act');
        const found = actions.find((a) => a.id === actId);
        if (found && typeof found.onClick === 'function') found.onClick(btn, state);
      });
    });

    toolbarEl.querySelectorAll('[data-view-switch]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextVal = btn.getAttribute('data-view-switch');
        activeViewSwitchValue = nextVal;
        toolbarEl.querySelectorAll('[data-view-switch]').forEach((b) => {
          const on = b.getAttribute('data-view-switch') === nextVal;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-pressed', String(on));
        });
        setViewMode(nextVal === 'grid' ? 'cards' : 'table');
        if (typeof viewSwitch?.onChange === 'function') {
          viewSwitch.onChange(nextVal);
        }
      });
    });
  }

  function renderHeader() {
    theadEl.innerHTML = `
      <tr>
        ${selectable ? `
          <th scope="col" class="ms-dt__pin-check">
            <input
              type="checkbox"
              id="${escapeHTML(id)}-select-all"
              class="ms-dt__checkbox"
              aria-label="Select all visible rows"
            >
          </th>
        ` : ''}
        ${columns.map((col, idx) => {
          const isPinned = stickyFirstCol && idx === 0;
          const isSorted = state.sortKey === (col.sortKey || col.key);
          const arrow = isSorted ? (state.sortDir === 'asc' ? '↑' : '↓') : '↕';
          const ariaSort = col.sortable
            ? (isSorted ? (state.sortDir === 'asc' ? 'ascending' : 'descending') : 'none')
            : '';
          const classes = [
            col.align === 'right' ? 'ms-dt__num' : '',
            col.align === 'center' ? 'ms-dt__center' : '',
            isPinned ? 'ms-dt__pin-primary' : '',
            col.thClass || '',
          ].filter(Boolean).join(' ');

          const minWidthStyle = col.minWidth ? `style="min-width:${col.minWidth};"` : '';

          if (!col.sortable) {
            return `<th scope="col" class="${escapeHTML(classes)}" ${minWidthStyle}>${escapeHTML(col.label)}</th>`;
          }

          return `
            <th scope="col" class="${escapeHTML(classes)}" aria-sort="${ariaSort}" ${minWidthStyle}>
              <button
                type="button"
                class="ms-dt__sort-btn ${isSorted ? 'is-sorted' : ''}"
                data-sort-key="${escapeHTML(col.sortKey || col.key)}"
                aria-label="Sort by ${escapeHTML(col.label)}"
              >
                <span>${escapeHTML(col.label)}</span>
                <span class="ms-dt__sort-arrow" aria-hidden="true">${arrow}</span>
              </button>
            </th>
          `;
        }).join('')}
      </tr>
    `;

    theadEl.querySelectorAll('[data-sort-key]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextKey = btn.getAttribute('data-sort-key');
        if (state.sortKey === nextKey) {
          state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sortKey = nextKey;
          state.sortDir = 'asc';
        }
        state.page = 1;
        renderHeader();
        triggerQueryChange();
      });
    });

    theadEl.querySelector(`#${id}-select-all`)?.addEventListener('change', (e) => {
      const checked = Boolean(e.target.checked);
      rows.forEach((row) => {
        const key = String(rowKey(row));
        if (!key) return;
        if (checked) {
          selectedKeys.add(key);
          selectedRowCache.set(key, row);
        } else {
          selectedKeys.delete(key);
          selectedRowCache.delete(key);
        }
      });
      syncSelectionUI();
    });
  }

  function renderBulkBar() {
    if (!selectable || selectedKeys.size === 0) {
      bulkEl.style.display = 'none';
      bulkEl.innerHTML = '';
      return;
    }

    bulkEl.style.display = 'flex';
    bulkEl.innerHTML = `
      <span class="ms-dt__bulk-count">${selectedKeys.size} selected</span>
      <div class="ms-dt__btn-row">
        ${bulkActions.map((act) => `
          <button
            type="button"
            class="ms-dt__action-btn ${act.variant === 'accent' ? 'ms-dt__action-btn--accent' : ''}"
            data-bulk-act="${escapeHTML(act.id)}"
            ${act.disabled ? 'disabled' : ''}
            style="${act.variant === 'accent' ? '' : 'color:inherit;border-color:currentColor;'}"
          >${escapeHTML(act.label)}</button>
        `).join('')}
        <button
          type="button"
          class="ms-dt__action-btn"
          data-bulk-clear
          style="color:inherit;border-color:currentColor;"
        >Clear</button>
      </div>
    `;

    bulkEl.querySelector('[data-bulk-clear]')?.addEventListener('click', () => {
      clearSelection();
    });

    bulkEl.querySelectorAll('[data-bulk-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const actId = btn.getAttribute('data-bulk-act');
        const found = bulkActions.find((a) => a.id === actId);
        if (found && typeof found.onAction === 'function') {
          const pickedRows = Array.from(selectedKeys)
            .map((k) => selectedRowCache.get(k))
            .filter(Boolean);
          found.onAction(pickedRows, Array.from(selectedKeys), btn);
        }
      });
    });
  }

  function syncSelectionUI() {
    renderBulkBar();

    const visibleKeys = rows.map((r) => String(rowKey(r))).filter(Boolean);
    const selectedVisibleCount = visibleKeys.filter((k) => selectedKeys.has(k)).length;
    const selectAllEl = theadEl.querySelector(`#${id}-select-all`);
    if (selectAllEl) {
      selectAllEl.checked = visibleKeys.length > 0 && selectedVisibleCount === visibleKeys.length;
      selectAllEl.indeterminate = selectedVisibleCount > 0 && selectedVisibleCount < visibleKeys.length;
    }

    tbodyEl.querySelectorAll('tr[data-row-key]').forEach((tr) => {
      const k = tr.getAttribute('data-row-key');
      const isChecked = selectedKeys.has(k);
      tr.classList.toggle('is-selected', isChecked);
      const chk = tr.querySelector('.ms-dt__row-check');
      if (chk) chk.checked = isChecked;
    });
  }

  function bindInteractionHandlers(scopeEl) {
    if (!scopeEl) return;

    if (typeof onRowAction === 'function') {
      scopeEl.querySelectorAll('[data-row-action]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const act = btn.getAttribute('data-row-action');
          const key = btn.getAttribute('data-row-key');
          const rowObj = rows.find((r) => String(rowKey(r)) === key);
          if (rowObj) onRowAction(act, rowObj, btn, e);
        });
      });
    }

    if (typeof onRowClick === 'function') {
      scopeEl.querySelectorAll('[data-row-key]').forEach((el) => {
        if (el.tagName === 'TR' || el.hasAttribute('data-card-clickable')) {
          el.style.cursor = 'pointer';
          el.addEventListener('click', (e) => {
            if (e.target.closest('button, a, input, select, label')) return;
            const key = el.getAttribute('data-row-key');
            const rowObj = rows.find((r) => String(rowKey(r)) === key);
            if (rowObj) onRowClick(rowObj, el, e);
          });
        }
      });
    }
  }

  function renderCardsBody() {
    if (!cardsEl) return;
    if (loading) {
      cardsEl.innerHTML = `
        <div class="ms-dt__cards-grid">
          ${Array.from({ length: Math.min(state.pageSize, 6) }, () => `
            <div class="ms-tenant-card" aria-hidden="true">
              <div class="ms-skeleton" style="width:65%;height:18px;margin-bottom:10px;"></div>
              <div class="ms-skeleton" style="width:45%;height:12px;margin-bottom:16px;"></div>
              <div class="ms-skeleton" style="width:100%;height:40px;"></div>
            </div>
          `).join('')}
        </div>
      `;
      return;
    }

    if (error) {
      cardsEl.innerHTML = `
        <div style="padding:20px;">
          <div class="ms-state-box ms-state-box--error" role="alert">
            <span class="ms-status ms-status--critical">Sync Failed</span>
            <h3 style="font-size:1rem;text-transform:uppercase;">Unable to load ${escapeHTML(unitLabel)}</h3>
            <p style="max-width:52ch;font-size:0.875rem;">${escapeHTML(error)}</p>
            <button type="button" class="ms-dt__action-btn ms-dt__action-btn--accent" id="${escapeHTML(id)}-cards-retry-btn">
              Retry
            </button>
          </div>
        </div>
      `;
      cardsEl.querySelector(`#${id}-cards-retry-btn`)?.addEventListener('click', () => {
        if (typeof onRetry === 'function') onRetry();
        else triggerQueryChange();
      });
      return;
    }

    if (!rows.length) {
      const hasActiveFilters = Boolean(state.search)
        || Object.values(state.filters).some((v) => v && v !== 'all')
        || Object.values(state.toggles).some(Boolean);
      cardsEl.innerHTML = `
        <div style="padding:20px;">
          <div class="ms-state-box">
            <h3 style="font-size:1rem;text-transform:uppercase;">${escapeHTML(emptyState.title || 'No records found')}</h3>
            <p style="max-width:52ch;font-size:0.875rem;color:var(--muted);">
              ${escapeHTML(emptyState.message || 'No matching rows were returned.')}
            </p>
            <div class="ms-dt__btn-row" style="margin-top:4px;">
              ${hasActiveFilters ? `<button type="button" class="ms-dt__action-btn" id="${escapeHTML(id)}-cards-clear-btn">Clear Filters</button>` : ''}
              ${emptyState.actionLabel ? `<button type="button" class="ms-dt__action-btn ms-dt__action-btn--accent" id="${escapeHTML(id)}-cards-empty-cta">${escapeHTML(emptyState.actionLabel)}</button>` : ''}
            </div>
          </div>
        </div>
      `;
      cardsEl.querySelector(`#${id}-cards-clear-btn`)?.addEventListener('click', () => resetFilters());
      cardsEl.querySelector(`#${id}-cards-empty-cta`)?.addEventListener('click', () => {
        if (typeof emptyState.onAction === 'function') emptyState.onAction();
      });
      return;
    }

    cardsEl.innerHTML = `
      <div class="ms-dt__cards-grid">
        ${rows.map((row, idx) => renderCard(row, idx)).join('')}
      </div>
    `;
    bindInteractionHandlers(cardsEl);
  }

  function renderBody() {
    if (currentViewMode === 'cards' && typeof renderCard === 'function') {
      if (scrollEl) scrollEl.style.display = 'none';
      if (cardsEl) cardsEl.style.display = 'block';
      renderCardsBody();
      return;
    }
    if (scrollEl) scrollEl.style.display = 'block';
    if (cardsEl) cardsEl.style.display = 'none';

    const colSpan = columns.length + (selectable ? 1 : 0);

    if (loading) {
      tbodyEl.innerHTML = Array.from({ length: Math.min(state.pageSize, 8) }, () => `
        <tr aria-hidden="true">
          ${selectable ? '<td class="ms-dt__pin-check"><div class="ms-skeleton" style="width:16px;height:16px;margin:auto;"></div></td>' : ''}
          ${columns.map((col, idx) => `
            <td class="${stickyFirstCol && idx === 0 ? 'ms-dt__pin-primary' : ''} ${col.align === 'right' ? 'ms-dt__num' : ''}">
              <div class="ms-skeleton" style="width:${col.align === 'right' ? '64px' : (idx === 0 ? '160px' : '96px')};height:14px;${col.align === 'right' ? 'margin-left:auto;' : ''}"></div>
            </td>
          `).join('')}
        </tr>
      `).join('');
      return;
    }

    if (error) {
      tbodyEl.innerHTML = `
        <tr>
          <td colspan="${colSpan}" class="ms-dt__state-cell">
            <div class="ms-state-box ms-state-box--error" role="alert">
              <span class="ms-status ms-status--critical">Sync Failed</span>
              <h3 style="font-size:1rem;text-transform:uppercase;">Unable to load ${escapeHTML(unitLabel)}</h3>
              <p style="max-width:52ch;font-size:0.875rem;">${escapeHTML(error)}</p>
              <button type="button" class="ms-dt__action-btn ms-dt__action-btn--accent" id="${escapeHTML(id)}-retry-btn">
                Retry
              </button>
            </div>
          </td>
        </tr>
      `;
      tbodyEl.querySelector(`#${id}-retry-btn`)?.addEventListener('click', () => {
        if (typeof onRetry === 'function') onRetry();
        else triggerQueryChange();
      });
      return;
    }

    if (!rows.length) {
      const hasActiveFilters = Boolean(state.search)
        || Object.values(state.filters).some((v) => v && v !== 'all')
        || Object.values(state.toggles).some(Boolean);

      tbodyEl.innerHTML = `
        <tr>
          <td colspan="${colSpan}" class="ms-dt__state-cell">
            <div class="ms-state-box">
              <h3 style="font-size:1rem;text-transform:uppercase;">${escapeHTML(emptyState.title || 'No records found')}</h3>
              <p style="max-width:52ch;font-size:0.875rem;color:var(--muted);">
                ${escapeHTML(emptyState.message || 'No matching rows were returned.')}
              </p>
              <div class="ms-dt__btn-row" style="margin-top:4px;">
                ${hasActiveFilters ? `
                  <button type="button" class="ms-dt__action-btn" id="${escapeHTML(id)}-clear-filters-btn">
                    Clear Filters
                  </button>
                ` : ''}
                ${emptyState.actionLabel ? `
                  <button type="button" class="ms-dt__action-btn ms-dt__action-btn--accent" id="${escapeHTML(id)}-empty-cta-btn">
                    ${escapeHTML(emptyState.actionLabel)}
                  </button>
                ` : ''}
              </div>
            </div>
          </td>
        </tr>
      `;
      tbodyEl.querySelector(`#${id}-clear-filters-btn`)?.addEventListener('click', () => resetFilters());
      tbodyEl.querySelector(`#${id}-empty-cta-btn`)?.addEventListener('click', () => {
        if (typeof emptyState.onAction === 'function') emptyState.onAction();
      });
      return;
    }

    tbodyEl.innerHTML = rows.map((row, rowIndex) => {
      const key = String(rowKey(row));
      if (key && selectedKeys.has(key)) selectedRowCache.set(key, row);
      const isSelected = Boolean(key && selectedKeys.has(key));

      return `
        <tr data-row-key="${escapeHTML(key)}" class="${isSelected ? 'is-selected' : ''}">
          ${selectable ? `
            <td class="ms-dt__pin-check">
              <input
                type="checkbox"
                class="ms-dt__checkbox ms-dt__row-check"
                data-row-key="${escapeHTML(key)}"
                ${isSelected ? 'checked' : ''}
                aria-label="Select row ${escapeHTML(key)}"
              >
            </td>
          ` : ''}
          ${columns.map((col, colIndex) => {
            const isPinned = stickyFirstCol && colIndex === 0;
            const classes = [
              col.align === 'right' ? 'ms-dt__num' : '',
              col.align === 'center' ? 'ms-dt__center' : '',
              isPinned ? 'ms-dt__pin-primary' : '',
              col.tdClass || '',
            ].filter(Boolean).join(' ');
            const cellHtml = typeof col.render === 'function'
              ? col.render(row, rowIndex)
              : escapeHTML(row[col.key] ?? '-');

            return `<td class="${escapeHTML(classes)}">${cellHtml}</td>`;
          }).join('')}
        </tr>
      `;
    }).join('');

    tbodyEl.querySelectorAll('.ms-dt__row-check').forEach((chk) => {
      chk.addEventListener('change', (e) => {
        const key = e.target.getAttribute('data-row-key');
        const rowObj = rows.find((r) => String(rowKey(r)) === key);
        if (e.target.checked) {
          selectedKeys.add(key);
          if (rowObj) selectedRowCache.set(key, rowObj);
        } else {
          selectedKeys.delete(key);
          selectedRowCache.delete(key);
        }
        syncSelectionUI();
      });
    });

    bindInteractionHandlers(tbodyEl);
  }

  function renderFooter() {
    const totalPages = Math.max(1, Math.ceil(totalCount / state.pageSize));
    const startIdx = totalCount === 0 ? 0 : (state.page - 1) * state.pageSize + 1;
    const endIdx = Math.min(state.page * state.pageSize, totalCount);
    const pageRange = getPaginationRange(state.page, totalPages);

    footerEl.innerHTML = `
      <div class="ms-dt__rpp">
        <label for="${escapeHTML(id)}-rpp">Rows per page</label>
        <select id="${escapeHTML(id)}-rpp" aria-label="Rows per page">
          ${pageSizeOptions.map((n) => `
            <option value="${n}" ${state.pageSize === n ? 'selected' : ''}>${n}</option>
          `).join('')}
        </select>
      </div>

      <div class="ms-dt__info" aria-live="polite">
        ${totalCount === 0
          ? `Showing 0 of 0 ${escapeHTML(unitLabel)}`
          : `Showing ${startIdx} to ${endIdx} of ${totalCount} ${escapeHTML(unitLabel)}`}
      </div>

      <div class="ms-dt__pages" role="navigation" aria-label="Pagination">
        <button
          type="button"
          class="ms-dt__page-btn"
          data-page="${state.page - 1}"
          ${state.page <= 1 || loading ? 'disabled' : ''}
        >&lsaquo; Previous</button>

        ${pageRange.map((item) => {
          if (item === '...') {
            return `<span class="ms-dt__ellipsis" aria-hidden="true">&hellip;</span>`;
          }
          return `
            <button
              type="button"
              class="ms-dt__page-btn ${item === state.page ? 'is-active' : ''}"
              data-page="${item}"
              aria-current="${item === state.page ? 'page' : 'false'}"
              ${loading ? 'disabled' : ''}
            >${item}</button>
          `;
        }).join('')}

        <button
          type="button"
          class="ms-dt__page-btn"
          data-page="${state.page + 1}"
          ${state.page >= totalPages || loading ? 'disabled' : ''}
        >Next &rsaquo;</button>
      </div>
    `;

    footerEl.querySelector(`#${id}-rpp`)?.addEventListener('change', (e) => {
      state.pageSize = Number(e.target.value) || 10;
      state.page = 1;
      triggerQueryChange();
    });

    footerEl.querySelectorAll('[data-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetPage = Number(btn.getAttribute('data-page'));
        if (!targetPage || targetPage < 1 || targetPage > totalPages || targetPage === state.page) return;
        state.page = targetPage;
        triggerQueryChange();
      });
    });
  }

  function setData(next = {}) {
    if ('rows' in next) rows = Array.isArray(next.rows) ? next.rows : [];
    if ('totalCount' in next) totalCount = Math.max(0, Number(next.totalCount) || 0);
    if ('loading' in next) loading = Boolean(next.loading);
    if ('error' in next) error = next.error || null;
    if ('page' in next && Number(next.page) > 0) state.page = Number(next.page);

    renderHeader();
    renderBody();
    renderFooter();
    syncSelectionUI();
  }

  function updateSelectOptions(filterId, options = []) {
    const sel = toolbarEl.querySelector(`[data-filter-id="${filterId}"]`);
    if (!sel) return;
    const currentVal = String(state.filters[filterId] ?? 'all');
    sel.innerHTML = options.map((opt) => `
      <option value="${escapeHTML(opt.value)}" ${String(opt.value) === currentVal ? 'selected' : ''}>
        ${escapeHTML(opt.label)}
      </option>
    `).join('');
  }

  function resetFilters(trigger = true) {
    state.search = '';
    Object.keys(state.filters).forEach((k) => { state.filters[k] = 'all'; });
    Object.keys(state.toggles).forEach((k) => { state.toggles[k] = false; });
    state.page = 1;
    renderToolbar();
    if (trigger) triggerQueryChange();
  }

  function clearSelection() {
    selectedKeys.clear();
    selectedRowCache.clear();
    syncSelectionUI();
  }

  function setViewMode(mode) {
    currentViewMode = mode === 'cards' ? 'cards' : 'table';
    renderBody();
  }

  renderToolbar();
  renderHeader();
  renderBody();
  renderFooter();

  return {
    getState: () => ({ ...state, filters: { ...state.filters }, toggles: { ...state.toggles } }),
    setData,
    setViewMode,
    updateSelectOptions,
    resetFilters,
    clearSelection,
    getSelectedKeys: () => Array.from(selectedKeys),
    refresh: () => triggerQueryChange(),
  };
}
