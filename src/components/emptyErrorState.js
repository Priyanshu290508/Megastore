/**
 * MEGASTORE — Reusable Loading, Empty, and Error States
 */

import { escapeHTML } from '../utils/formatters.js';
import { renderButton } from './button.js';

export function renderLoadingSkeleton(rows = 4) {
  const lines = Array.from({ length: rows }, (_, i) => {
    const width = 92 - ((i * 13) % 35);
    return `<div class="ms-skeleton" style="width:${width}%;height:18px;"></div>`;
  }).join('');

  return `
    <div class="ms-card p1-stack" role="status" aria-live="polite" aria-label="Loading data">
      <div class="p1-row">
        <div class="ms-slash-loader" aria-hidden="true"><span></span><span></span><span></span></div>
        <span style="font-size:0.875rem;color:var(--muted);font-weight:600;">Loading workspace data...</span>
      </div>
      ${lines}
    </div>
  `;
}

export function renderEmptyState({
  title = 'No records yet',
  message = 'Records matching the selected mall and filters will appear here once synced.',
  actionLabel = '',
  actionId = '',
} = {}) {
  const actionBtn = actionLabel
    ? renderButton({ id: actionId, label: actionLabel, variant: 'orange', size: 'sm' })
    : '';

  return `
    <div class="ms-state-box">
      <div class="ms-slash-loader" aria-hidden="true"><span></span><span></span><span></span></div>
      <h3 style="font-size:1.05rem;text-transform:uppercase;">${escapeHTML(title)}</h3>
      <p style="max-width:46ch;font-size:0.875rem;color:var(--muted);">${escapeHTML(message)}</p>
      ${actionBtn}
    </div>
  `;
}

export function renderErrorState({
  title = 'Unable to load data',
  message = 'Please verify your network or Supabase connection and retry.',
  retryId = 'btnRetryState',
  retryLabel = 'Retry',
} = {}) {
  return `
    <div class="ms-state-box ms-state-box--error" role="alert">
      <span class="ms-status ms-status--critical">Connection Error</span>
      <h3 style="font-size:1.05rem;text-transform:uppercase;">${escapeHTML(title)}</h3>
      <p style="max-width:46ch;font-size:0.875rem;">${escapeHTML(message)}</p>
      ${renderButton({ id: retryId, label: retryLabel, variant: 'solid', size: 'sm' })}
    </div>
  `;
}

export function renderGlobalErrorBanner(container, message = '', onRetry = null) {
  if (!container) return;
  if (!message) {
    container.innerHTML = '';
    return;
  }

  container.innerHTML = `
    <div class="ms-error-banner" role="alert">
      <div style="display:flex;align-items:center;gap:10px;">
        <span class="ms-status ms-status--critical">Error</span>
        <span style="font-size:0.875rem;font-weight:600;">${escapeHTML(message)}</span>
      </div>
      <div class="p1-row">
        ${onRetry ? renderButton({ id: 'globalBannerRetryBtn', label: 'Retry', variant: 'outline', size: 'sm', arrow: false }) : ''}
        <button type="button" class="ms-btn ms-btn--ghost ms-btn--sm" id="globalBannerDismissBtn" aria-label="Dismiss error">Dismiss</button>
      </div>
    </div>
  `;

  container.querySelector('#globalBannerDismissBtn')?.addEventListener('click', () => {
    container.innerHTML = '';
  });
  if (onRetry) {
    container.querySelector('#globalBannerRetryBtn')?.addEventListener('click', onRetry);
  }
}
