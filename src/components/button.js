/**
 * MEGASTORE — Reusable Editorial Pill Button Builder
 * Generates pill buttons with upward colour wipe, animated arrow, magnetic desktop pull,
 * focus rings, disabled state, and loading feedback support.
 */

import { escapeHTML } from '../utils/formatters.js';

export function renderButton({
  id = '',
  label = 'Action',
  variant = 'solid', // solid | orange | outline | ghost
  size = 'md',       // sm | md | lg
  magnetic = false,
  arrow = true,
  type = 'button',
  disabled = false,
  extraClass = '',
  attrs = '',
} = {}) {
  const classes = [
    'ms-btn',
    `ms-btn--${variant}`,
    size !== 'md' ? `ms-btn--${size}` : '',
    magnetic ? 'ms-magnetic' : '',
    extraClass,
  ]
    .filter(Boolean)
    .join(' ');

  const idAttr = id ? `id="${escapeHTML(id)}"` : '';
  const disabledAttr = disabled ? 'disabled' : '';
  const arrowHtml = arrow
    ? `<span class="ms-btn__arrow" aria-hidden="true">
         <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
           <line x1="7" y1="17" x2="17" y2="7"></line>
           <polyline points="7 7 17 7 17 17"></polyline>
         </svg>
       </span>`
    : '';

  return `
    <button type="${escapeHTML(type)}" ${idAttr} class="${classes}" ${disabledAttr} ${attrs}>
      <span class="ms-btn__fill" aria-hidden="true"></span>
      <span class="ms-btn__label">${escapeHTML(label)}</span>
      ${arrowHtml}
    </button>
  `;
}

export function renderStatusPill(label, tone = 'neutral') {
  const validTones = new Set(['healthy', 'low', 'critical', 'info', 'neutral']);
  const safeTone = validTones.has(tone) ? tone : 'neutral';
  return `<span class="ms-status ms-status--${safeTone}">${escapeHTML(label)}</span>`;
}
