/**
 * MEGASTORE — Accessible Stacked Toast Notification System
 * Adapted from existing ToastProvider with clean event listeners.
 * Supports success, error, info, warning variants, 4s auto-dismiss, role="status".
 */

import { escapeHTML } from './formatters.js';

class ToastManagerImpl {
  constructor() {
    this.container = null;
    this.toasts = [];
    this.counter = 0;
  }

  ensureContainer() {
    if (!this.container || !this.container.isConnected) {
      let el = document.getElementById('toastContainer');
      if (!el) {
        el = document.createElement('div');
        el.id = 'toastContainer';
        el.className = 'toast-container';
        document.body.appendChild(el);
      }
      this.container = el;
    }
    return this.container;
  }

  show(message, type = 'info', options = {}) {
    const container = this.ensureContainer();
    const id = `toast-${++this.counter}`;
    const duration = options.duration !== undefined ? options.duration : 4000;

    let iconSvg = '';
    if (type === 'success') {
      iconSvg = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
    } else if (type === 'error' || type === 'danger') {
      iconSvg = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>`;
    } else if (type === 'warning') {
      iconSvg = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>`;
    } else {
      iconSvg = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>`;
    }

    const normalizedType = type === 'danger' ? 'error' : type;
    const toastEl = document.createElement('div');
    toastEl.id = id;
    toastEl.className = `toast toast-${normalizedType}`;
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');

    toastEl.innerHTML = `
      <div class="toast-icon-wrap toast-icon-${normalizedType}">${iconSvg}</div>
      <div class="toast-body"><span class="toast-msg">${escapeHTML(message)}</span></div>
      <button type="button" class="toast-close-btn" aria-label="Close notification">&times;</button>
      <div class="toast-progress-bar" style="animation-duration: ${duration}ms;"></div>
    `;

    toastEl.querySelector('.toast-close-btn')?.addEventListener('click', () => this.dismiss(id));
    container.appendChild(toastEl);

    requestAnimationFrame(() => toastEl.classList.add('toast-visible'));

    let timer = null;
    if (duration > 0) {
      timer = setTimeout(() => this.dismiss(id), duration);
    }

    this.toasts.push({ id, element: toastEl, timer });
    return id;
  }

  dismiss(id) {
    const idx = this.toasts.findIndex((t) => t.id === id);
    if (idx === -1) return;

    const { element, timer } = this.toasts[idx];
    if (timer) clearTimeout(timer);
    this.toasts.splice(idx, 1);

    element.classList.remove('toast-visible');
    element.classList.add('toast-leaving');
    setTimeout(() => {
      if (element.parentNode) element.parentNode.removeChild(element);
    }, 260);
  }

  clearAll() {
    [...this.toasts].forEach((t) => this.dismiss(t.id));
  }
}

const toastManager = new ToastManagerImpl();

export const ToastProvider = {
  show: (msg, type = 'info', opts = {}) => toastManager.show(msg, type, opts),
  success: (msg, opts = {}) => toastManager.show(msg, 'success', opts),
  error: (msg, opts = {}) => toastManager.show(msg, 'error', opts),
  info: (msg, opts = {}) => toastManager.show(msg, 'info', opts),
  warning: (msg, opts = {}) => toastManager.show(msg, 'warning', opts),
  dismiss: (id) => toastManager.dismiss(id),
  clear: () => toastManager.clearAll(),
};

export function useToast() {
  return ToastProvider;
}
