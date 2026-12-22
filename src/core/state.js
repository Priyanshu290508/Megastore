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

export function findMallOption(mallId) {
  const clean = String(mallId || '').trim().toUpperCase();
  if (!clean) return { id: '', label: 'Unassigned' };
  const found = MALL_OPTIONS.find((m) => m.id === clean);
  return found || { id: clean, label: clean };
}

function normalizeAssignedMalls(malls) {
  const arr = Array.isArray(malls) ? malls : [];
  const seen = new Set();
  const out = [];
  arr.forEach((m) => {
    const clean = String(m || '').trim().toUpperCase();
    if (clean && clean !== 'ALL' && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  });
  return out;
}

export function clampSelectedMall(
  candidate,
  assignedMalls = MallState.assignedMalls,
  loaded = MallState.assignedMallsLoaded,
  isPlatformAdmin = MallState.isPlatformAdmin
) {
  const malls = normalizeAssignedMalls(assignedMalls);
  const cleanCandidate = String(candidate || '').trim().toUpperCase();

  if (!loaded) {
    if (!cleanCandidate || cleanCandidate === 'ALL') return 'ALL';
    return cleanCandidate;
  }

  if (malls.length === 0) {
    if (isPlatformAdmin) {
      if (!cleanCandidate || cleanCandidate === 'ALL') return 'ALL';
      return cleanCandidate;
    }
    return '';
  }

  if (malls.length === 1) {
    return malls[0];
  }

  if (cleanCandidate === 'ALL' || !cleanCandidate) return 'ALL';
  if (malls.includes(cleanCandidate)) return cleanCandidate;
  return 'ALL';
}

const listeners = new Set();

function readCurrencyPref() {
  const saved = readStorage(STORAGE_KEYS.CURRENCY, 'INR');
  return saved === 'USD' || saved === 'INR' ? saved : 'INR';
}

export const MallState = {
  // Configuration & UI preferences
  theme: 'light',
  currency: readCurrencyPref(),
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

  // Auth, RBAC & Per-Mall Access (populated strictly by Supabase Auth, profiles & user_malls)
  user: null,
  profile: null,
  profileError: null,
  role: 'Staff',
  isPlatformAdmin: false,
  assignedMalls: [],
  assignedMallsLoaded: false,
  authReady: false,

  // Real Supabase Domain Collections & Live Views
  products: [],
  purchaseOrders: [],
  tenants: [],
  staff: [],
  salesDaily: [],
  kpiSnapshots: [],
  auditLogs: [],
  liveKpis: null,
  unmatchedImports: [],
  dataVersion: 0,
  staleModules: [],
  viewsAvailable: true,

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
  const nextPatch = { ...patch };

  if ('assignedMalls' in nextPatch) {
    nextPatch.assignedMalls = normalizeAssignedMalls(nextPatch.assignedMalls);
  }

  const nextMalls = 'assignedMalls' in nextPatch ? nextPatch.assignedMalls : MallState.assignedMalls;
  const nextLoaded = 'assignedMallsLoaded' in nextPatch ? nextPatch.assignedMallsLoaded : MallState.assignedMallsLoaded;
  const nextPlatformAdmin = 'isPlatformAdmin' in nextPatch ? nextPatch.isPlatformAdmin : MallState.isPlatformAdmin;

  if (
    'selectedMall' in nextPatch ||
    'assignedMalls' in nextPatch ||
    'assignedMallsLoaded' in nextPatch ||
    'isPlatformAdmin' in nextPatch
  ) {
    const candidate = 'selectedMall' in nextPatch ? nextPatch.selectedMall : MallState.selectedMall;
    nextPatch.selectedMall = clampSelectedMall(candidate, nextMalls, nextLoaded, nextPlatformAdmin);
  }

  Object.assign(MallState, nextPatch);

  if ('currency' in nextPatch) writeStorage(STORAGE_KEYS.CURRENCY, MallState.currency);
  if ('selectedMall' in nextPatch && MallState.selectedMall) {
    writeStorage(STORAGE_KEYS.SELECTED_MALL, MallState.selectedMall);
  }
  if ('sidebarCollapsed' in nextPatch) writeStorage(STORAGE_KEYS.SIDEBAR_COLLAPSED, MallState.sidebarCollapsed);
  if ('exportIncludeTotals' in nextPatch) writeStorage(STORAGE_KEYS.EXPORT_TOTALS, MallState.exportIncludeTotals);

  if (notify) {
    listeners.forEach((fn) => {
      try {
        fn(MallState, nextPatch);
      } catch (err) {
        console.error('MallState subscriber error:', err);
      }
    });
  }
  return MallState;
}

export function hasNoAssignedMall() {
  return Boolean(
    MallState.user &&
    MallState.assignedMallsLoaded &&
    (!Array.isArray(MallState.assignedMalls) || MallState.assignedMalls.length === 0) &&
    !MallState.isPlatformAdmin
  );
}

export function getAccessibleMallOptions(includeAll = false) {
  const malls = normalizeAssignedMalls(MallState.assignedMalls);

  if (!MallState.assignedMallsLoaded) {
    if (!includeAll) return MALL_OPTIONS.filter((m) => m.id !== 'ALL');
    return [];
  }

  if (malls.length === 0) {
    if (MallState.isPlatformAdmin) {
      const base = MALL_OPTIONS.filter((m) => m.id !== 'ALL');
      return includeAll ? [MALL_OPTIONS[0], ...base] : base;
    }
    return [];
  }

  const mapped = malls.map((id) => findMallOption(id));
  if (includeAll && malls.length > 1) {
    return [MALL_OPTIONS[0], ...mapped];
  }
  return mapped;
}

export function getDefaultWritableMall(preferred = MallState.selectedMall) {
  const malls = normalizeAssignedMalls(MallState.assignedMalls);
  const cleanPref = String(preferred || '').trim().toUpperCase();
  if (cleanPref && cleanPref !== 'ALL') {
    if (malls.includes(cleanPref) || MallState.isPlatformAdmin) return cleanPref;
  }
  if (malls.length > 0) return malls[0];
  if (MallState.isPlatformAdmin) return 'MALL-001';
  return '';
}

export function getSelectedMallLabel(mallId = MallState.selectedMall) {
  const malls = normalizeAssignedMalls(MallState.assignedMalls);
  if (MallState.assignedMallsLoaded && malls.length === 0 && !MallState.isPlatformAdmin) {
    return '__NO_MALL__';
  }
  if (MallState.assignedMallsLoaded && malls.length === 1 && !MallState.isPlatformAdmin) {
    return malls[0];
  }
  if (!mallId || mallId === 'ALL') {
    if (MallState.assignedMallsLoaded && malls.length === 1) return malls[0];
    return null;
  }
  const clean = String(mallId).trim().toUpperCase();
  if (MallState.assignedMallsLoaded && !MallState.isPlatformAdmin && malls.length > 0 && !malls.includes(clean)) {
    return malls[0];
  }
  const found = MALL_OPTIONS.find((m) => m.id === clean);
  return found ? found.id : clean;
}

export function invalidateModules(modules = ['dashboard', 'inventory', 'reordering', 'sales', 'tenants', 'export']) {
  const nextSet = new Set(MallState.staleModules || []);
  modules.forEach((m) => nextSet.add(m));
  return updateState({
    dataVersion: (MallState.dataVersion || 0) + 1,
    staleModules: Array.from(nextSet),
    lastSyncedAt: new Date().toISOString(),
  });
}

export function clearModuleStale(moduleName) {
  const next = (MallState.staleModules || []).filter((m) => m !== moduleName);
  updateState({ staleModules: next }, false);
}

export function formatRelativeSync(isoStr = MallState.lastSyncedAt) {
  if (!isoStr) return 'Not synced';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return 'Not synced';
  const diffSec = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000));
  if (diffSec < 60) return 'Updated just now';
  if (diffSec < 3600) return `Updated ${Math.floor(diffSec / 60)}m ago`;
  return `Updated ${Math.floor(diffSec / 3600)}h ago`;
}
