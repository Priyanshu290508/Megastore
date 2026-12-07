/**
 * MEGASTORE — Supabase Realtime Cross-Tab & Multi-User Synchronization
 * Subscribes to inventory_v2, reordering_v2, sales_daily_v2, sales_items_v2, tenants_v2.
 */

import { MallState, invalidateModules } from '../core/state.js';
import { isSupabaseConfigured, requireSupabase } from './supabaseClient.js';

let activeChannel = null;
let debounceTimer = null;
const pendingTables = new Set();

const TABLE_TO_MODULES = {
  inventory_v2: ['inventory', 'reordering', 'tenants', 'dashboard', 'export'],
  reordering_v2: ['reordering', 'inventory', 'tenants', 'dashboard', 'export'],
  sales_daily_v2: ['sales', 'tenants', 'dashboard', 'export'],
  sales_items_v2: ['sales', 'inventory', 'tenants', 'dashboard', 'export'],
  tenants_v2: ['tenants', 'inventory', 'sales', 'reordering', 'dashboard', 'export'],
};

export function startRealtimeSync(onInvalidateCallback = null) {
  if (!isSupabaseConfigured() || !MallState.user) return null;
  if (activeChannel) return activeChannel;

  const client = requireSupabase();
  const channel = client.channel('megastore-live-sync');

  const handleEvent = (tableName) => {
    pendingTables.add(tableName);
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      const affected = new Set();
      pendingTables.forEach((tbl) => {
        (TABLE_TO_MODULES[tbl] || []).forEach((m) => affected.add(m));
      });
      pendingTables.clear();
      const moduleList = Array.from(affected);
      if (moduleList.length) {
        invalidateModules(moduleList);
        if (typeof onInvalidateCallback === 'function') {
          onInvalidateCallback(moduleList);
        }
      }
    }, 350);
  };

  Object.keys(TABLE_TO_MODULES).forEach((tbl) => {
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: tbl },
      () => handleEvent(tbl)
    );
  });

  channel.subscribe();
  activeChannel = channel;
  return activeChannel;
}

export function stopRealtimeSync() {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  pendingTables.clear();
  if (activeChannel && isSupabaseConfigured()) {
    try {
      requireSupabase().removeChannel(activeChannel);
    } catch {
      // Ignore cleanup failures
    }
  }
  activeChannel = null;
}
