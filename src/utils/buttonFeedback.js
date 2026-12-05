/**
 * MEGASTORE — Button Loading / Success / Error Feedback Utility
 * Adapted from existing buttonFeedback utility to preserve Megastore pill button layout.
 */

import { escapeHTML } from './formatters.js';
import { ToastProvider } from './toast.js';

export async function withButtonFeedback(buttonOrEvent, actionFn, {
  loadingText,
  successText,
  minLoadingMs = 300,
  successMs = 700,
} = {}) {
  let button = null;
  if (buttonOrEvent) {
    if (buttonOrEvent instanceof HTMLElement) {
      button = buttonOrEvent;
    } else if (buttonOrEvent.currentTarget instanceof HTMLElement) {
      button = buttonOrEvent.currentTarget;
    } else if (buttonOrEvent.target && typeof buttonOrEvent.target.closest === 'function') {
      button = buttonOrEvent.target.closest('button');
    }
  }

  if (!button) {
    return await actionFn();
  }

  if (button.classList.contains('is-loading')) {
    return undefined;
  }

  const originalHtml = button.innerHTML;
  const originalDisabled = button.disabled;
  const originalAriaBusy = button.getAttribute('aria-busy');
  const originalMinWidth = button.style.minWidth;

  const rect = button.getBoundingClientRect();
  if (rect.width > 0) {
    button.style.minWidth = `${Math.ceil(rect.width)}px`;
  }

  button.classList.add('is-loading');
  button.classList.remove('is-success', 'is-error');
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');

  const spinnerSvg = `
    <span class="btn-spinner" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
        <circle cx="12" cy="12" r="10" stroke-opacity="0.25"></circle>
        <path d="M12 2a10 10 0 0 1 10 10" stroke-linecap="round"></path>
      </svg>
    </span>
  `;

  const displayLabel = loadingText !== undefined ? loadingText : button.textContent.trim();
  button.innerHTML = `${spinnerSvg}<span class="ms-btn__label">${escapeHTML(displayLabel)}</span>`;

  function restore() {
    if (!button || !button.isConnected) return;
    button.classList.remove('is-loading', 'is-success', 'is-error');
    button.disabled = originalDisabled;
    if (originalAriaBusy !== null) {
      button.setAttribute('aria-busy', originalAriaBusy);
    } else {
      button.removeAttribute('aria-busy');
    }
    button.innerHTML = originalHtml;
    button.style.minWidth = originalMinWidth;
  }

  const startTime = Date.now();
  let actionResult;

  try {
    actionResult = await actionFn();
  } catch (err) {
    const elapsed = Date.now() - startTime;
    if (elapsed < minLoadingMs) {
      await new Promise((r) => setTimeout(r, minLoadingMs - elapsed));
    }

    if (button && button.isConnected) {
      button.classList.remove('is-loading');
      button.classList.add('is-error');
      button.removeAttribute('aria-busy');
      await new Promise((r) => setTimeout(r, 550));
      restore();
    }

    ToastProvider.error(err?.message || 'Operation failed');
    throw err;
  }

  const elapsed = Date.now() - startTime;
  if (elapsed < minLoadingMs) {
    await new Promise((r) => setTimeout(r, minLoadingMs - elapsed));
  }

  if (button && button.isConnected) {
    if (successText) {
      button.classList.remove('is-loading');
      button.classList.add('is-success');
      button.removeAttribute('aria-busy');
      button.innerHTML = `
        <span class="ms-btn__arrow" aria-hidden="true">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
        </span>
        <span class="ms-btn__label">${escapeHTML(successText)}</span>
      `;
      await new Promise((r) => setTimeout(r, successMs));
      restore();
    } else {
      restore();
    }
  }

  return actionResult;
}
