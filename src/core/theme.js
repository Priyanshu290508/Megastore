/**
 * MEGASTORE — Light & Dark Theme Controller
 * Light = Cream (#F3EEE3) + Ink (#111111)
 * Dark = Ink (#111111) + Cream (#F3EEE3)
 */

import { MallState, updateState } from './state.js';

export function resolveInitialTheme() {
  try {
    const saved = localStorage.getItem('theme');
    if (saved === 'dark' || saved === 'light') return saved;
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
  } catch {
    // Fallback to light cream
  }
  return 'light';
}

export function applyTheme(themeName, persist = true) {
  const theme = themeName === 'dark' ? 'dark' : 'light';
  const root = document.documentElement;

  root.classList.toggle('dark', theme === 'dark');
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme;

  if (persist) {
    try {
      localStorage.setItem('theme', theme);
    } catch {
      // Ignore storage error
    }
  }

  updateState({ theme });
  return theme;
}

export function toggleTheme() {
  const next = MallState.theme === 'dark' ? 'light' : 'dark';
  return applyTheme(next, true);
}

export function initTheme() {
  return applyTheme(resolveInitialTheme(), false);
}
