/**
 * MEGASTORE — Global Reactive Application State (window.MallState)
 * Preserves the `MallState` code identifier per specification rules.
 * Holds only real runtime/Supabase state — never seeded mock statistics.
 */

const STORAGE_KEYS = {
  CURRENCY: 'megastore_currency',
  SELECTED_MALL: 'megastore_selected_mall',
  SIDEBAR_COLLAPSED: 'megastore_sidebar_collapsed',
  EXPORT_TOTALS: 'megastore_export_totals',
};

function readStorage(key, fallback) {
  try {
    const val = localStorage.getItem(key);
    return val !== null ? val : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export const MALL_OPTIONS = [
  { id: 'ALL', label: 'All Mall Properties' },
  { id: 'MALL-001', label: 'MALL-001 · Central Atrium' },
  { id: 'MALL-002', label: 'MALL-002 · Westgate Plaza' },
  { id: 'MALL-003', label: 'MALL-003 · Northbridge Galleria' },
  { id: 'MALL-004', label: 'MALL-004 · Harbourside Walk' },
  { id: 'MALL-005', label: 'MALL-005 · Skyline Pavilion' },
  { id: 'MALL-006', label: 'MALL-006 · Midtown Exchange' },
  { id: 'MALL-007', label: 'MALL-007 · Eastview Commons' },
  { id: 'MALL-008', label: 'MALL-008 · Metro Arcade' },
];

const listeners = new Set();

export const MallState = {
  // Configuration & UI preferences
  theme: 'light',
  currency: readStorage(STORAGE_KEYS.CURRENCY, 'USD'),
  selectedMall: readStorage(STORAGE_KEYS.SELECTED_MALL, 'ALL'),
  sidebarCollapsed: readStorage(STORAGE_KEYS.SIDEBAR_COLLAPSED, 'false') === 'true',
  exportIncludeTotals: readStorage(STORAGE_KEYS.EXPORT_TOTALS, 'true') !== 'false',

  // Router & navigation context
  route: {
    path: '/',
    view: 'landing',
    query: {},
  },
  activeDrawer: null, // { id, title, parentView }
  activeProfileTab: 'personal',

  // Auth & RBAC (populated by Supabase Auth in Phase 3)
  user: null,
  profile: null,
  role: 'Admin', // Phase 1 shell preview default; Phase 3 binds strictly to profiles.role
  authReady: false,

  // Real Supabase Domain Collections (populated in Phases 4-5)
  products: [],
  purchaseOrders: [],
  tenants: [],
  staff: [],
  salesDaily: [],
  kpiSnapshots: [],
  auditLogs: [],

  // Network / Loading / Error State
  loading: false,
  error: null,
  lastSyncedAt: null,
};

if (typeof window !== 'undefined') {
  window.MallState = MallState;
}

export function subscribeState(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function updateState(patch, notify = true) {
  Object.assign(MallState, patch);

  if ('currency' in patch) writeStorage(STORAGE_KEYS.CURRENCY, MallState.currency);
  if ('selectedMall' in patch) writeStorage(STORAGE_KEYS.SELECTED_MALL, MallState.selectedMall);
  if ('sidebarCollapsed' in patch) writeStorage(STORAGE_KEYS.SIDEBAR_COLLAPSED, MallState.sidebarCollapsed);
  if ('exportIncludeTotals' in patch) writeStorage(STORAGE_KEYS.EXPORT_TOTALS, MallState.exportIncludeTotals);

  if (notify) {
    listeners.forEach((fn) => {
      try {
        fn(MallState, patch);
      } catch (err) {
        console.error('MallState subscriber error:', err);
      }
    });
  }
  return MallState;
}

export function getSelectedMallLabel(mallId = MallState.selectedMall) {
  if (!mallId || mallId === 'ALL') return null;
  const found = MALL_OPTIONS.find((m) => m.id === mallId);
  return found ? found.id : mallId;
}
