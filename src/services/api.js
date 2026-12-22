/**
 * MEGASTORE — Supabase Operational Data Service Layer
 * Implements real Supabase queries, RPC calls, CSV/XLSX batch upserts, and audit logs.
 */

import * as XLSX from 'xlsx';
import {
  MallState,
  getDefaultWritableMall,
  getSelectedMallLabel,
  hasNoAssignedMall,
  invalidateModules,
  updateState,
} from '../core/state.js';
import { can } from '../core/permissions.js';
import {
  formatSupabaseError,
  requireSupabase,
  SUPABASE_TIMEOUT_MS,
  withTimeout,
} from './supabaseClient.js';

const BATCH_UPSERT_SIZE = 250;

function assertRolePermission(permission, actionLabel) {
  if (!can(MallState.role, permission)) {
    throw new Error(
      `Permission denied: your role (${MallState.role}) cannot ${actionLabel}. Admin or Mall Manager access is required.`
    );
  }
}

function activeMallScope(mallId) {
  const scoped = getSelectedMallLabel(mallId);
  if (scoped === '__NO_MALL__') return '__NO_MALL__';
  return scoped || getDefaultWritableMall();
}

function applyMallFilter(query, mallId) {
  const scoped = getSelectedMallLabel(mallId);
  if (scoped === '__NO_MALL__') return query.eq('mall_id', '__NO_MALL__');
  return scoped ? query.eq('mall_id', scoped) : query;
}

async function throwMappedSupabaseError(client, error, label) {
  const code = String(error?.code || '').toUpperCase();
  const msg = String(error?.message || '').toLowerCase();
  if (code === '42501' || code === 'PGRST301' || msg.includes('jwt') || msg.includes('permission denied')) {
    try {
      const { data } = await client.auth.getSession();
      let activeSession = data?.session || null;
      const expired = !activeSession?.access_token || (activeSession.expires_at && activeSession.expires_at * 1000 <= Date.now() + 5000);
      if (expired) {
        const refreshed = await client.auth.refreshSession().catch(() => ({ data: { session: null } }));
        activeSession = refreshed?.data?.session || null;
      }
      if (!activeSession?.access_token) {
        await client.auth.signOut({ scope: 'local' }).catch(() => {});
        const sessionMsg = 'Your Supabase session has expired. Please sign in again.';
        updateState({
          user: null,
          profile: null,
          profileError: null,
          role: 'Staff',
          lastSyncedAt: null,
          loading: false,
          error: sessionMsg,
        });
        throw new Error(sessionMsg);
      }
    } catch (innerErr) {
      if (innerErr?.message?.includes('session has expired')) throw innerErr;
    }
  }
  throw new Error(formatSupabaseError(error, label));
}

async function runQuery(label, queryBuilder) {
  const { data, error } = await withTimeout(queryBuilder, SUPABASE_TIMEOUT_MS, label);
  if (error) {
    await throwMappedSupabaseError(requireSupabase(), error, label);
  }
  return data;
}

function toNumber(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const cleaned = Number(String(val).replace(/[₹$€£,\s]/g, ''));
  return Number.isFinite(cleaned) ? cleaned : fallback;
}

function toNullableNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const cleaned = Number(String(val).replace(/[₹$€£,\s]/g, ''));
  return Number.isFinite(cleaned) ? cleaned : null;
}

function toIsoDate(val) {
  if (!val) return null;
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

function cleanStr(val) {
  if (val === null || val === undefined) return null;
  const trimmed = String(val).trim();
  if (!trimmed || /^(undefined|null|n\/a)$/i.test(trimmed)) return null;
  return trimmed;
}

export function dedupeByKey(list = [], keyFn) {
  const map = new Map();
  for (const item of list) {
    const key = keyFn(item);
    if (key && !map.has(key)) {
      map.set(key, item);
    }
  }
  return Array.from(map.values());
}

export function computeInventoryStatus(item = {}) {
  const rawQty = item.qty_available ?? item.qty_on_hand ?? item.stock;
  const qty = rawQty === null || rawQty === undefined || rawQty === '' ? null : Number(rawQty);
  const rawBuf = item.reorder_point ?? item.safety_stock ?? item.minBuffer;
  const buffer = rawBuf === null || rawBuf === undefined || rawBuf === '' ? null : Number(rawBuf);

  if (qty !== null && Number.isFinite(qty) && qty < 0) {
    return { label: 'Negative Stock', tone: 'negative', isUrgent: true };
  }

  if (item.expiry_date) {
    const iso = String(item.expiry_date).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    const exp = iso
      ? new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))
      : new Date(item.expiry_date);
    if (!Number.isNaN(exp.getTime())) {
      const now = new Date();
      const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const diffDays = Math.floor((exp - todayMid) / (1000 * 60 * 60 * 24));
      if (diffDays < 0) {
        return { label: 'Expired', tone: 'expired', isUrgent: true };
      }
      if (diffDays <= 30) {
        return { label: 'Expiring Soon', tone: 'low', isUrgent: true };
      }
    }
  }

  if (qty !== null && Number.isFinite(qty)) {
    if (qty === 0) return { label: 'Out of Stock', tone: 'critical', isUrgent: true };
    if (buffer !== null && Number.isFinite(buffer) && buffer > 0) {
      if (qty < buffer * 0.5) return { label: 'Critical', tone: 'critical', isUrgent: true };
      if (qty <= buffer) return { label: 'Low Buffer', tone: 'low', isUrgent: true };
    }
    return { label: 'Healthy', tone: 'healthy', isUrgent: false };
  }

  const dbStatus = cleanStr(item.stock_status);
  if (dbStatus) {
    const lower = dbStatus.toLowerCase();
    if (lower.includes('negative')) return { label: 'Negative Stock', tone: 'negative', isUrgent: true };
    if (lower.includes('expired')) return { label: 'Expired', tone: 'expired', isUrgent: true };
    if (lower.includes('expiring')) return { label: 'Expiring Soon', tone: 'low', isUrgent: true };
    if (lower.includes('out')) return { label: 'Out of Stock', tone: 'critical', isUrgent: true };
    if (lower.includes('critical')) return { label: 'Critical', tone: 'critical', isUrgent: true };
    if (lower.includes('low')) return { label: 'Low Buffer', tone: 'low', isUrgent: true };
    return { label: dbStatus, tone: 'healthy', isUrgent: false };
  }

  return { label: 'Unknown', tone: 'neutral', isUrgent: false };
}

function isViewMissingErr(err) {
  const code = String(err?.code || '').toUpperCase();
  const msg = String(err?.message || '').toLowerCase();
  return code === '42P01' || code === 'PGRST205' || msg.includes('does not exist') || msg.includes('schema cache');
}

function mapInventoryRow(r) {
  const qty = toNullableNumber(r.qty_available ?? r.qty_on_hand);
  const minBuffer = toNullableNumber(r.reorder_point ?? r.safety_stock);
  const price = toNullableNumber(r.selling_price_inr ?? r.mrp_inr ?? r.unit_cost_inr);
  const computed = r.computed_status
    ? computeInventoryStatus({ ...r, qty_available: qty, reorder_point: minBuffer, stock_status: r.computed_status })
    : computeInventoryStatus({ ...r, qty_available: qty, reorder_point: minBuffer });
  return {
    ...r,
    id: r.inventory_id,
    sku: cleanStr(r.sku_id) || '-',
    name: cleanStr(r.product_name) || '-',
    storeId: cleanStr(r.store_id) || '-',
    tenant: cleanStr(r.store_name) || cleanStr(r.store_id) || '-',
    category: cleanStr(r.category) || '-',
    batch: cleanStr(r.batch_lot_number),
    stock: qty,
    minBuffer,
    price,
    mallId: r.mall_id,
    computedStatus: computed,
    hasOpenPo: Boolean(r.has_open_po),
    openPoNumber: cleanStr(r.open_po_number),
    openPoStatus: cleanStr(r.open_po_status),
  };
}

export function normalizePOStatus(rawStatus, rejectionReason = null) {
  const raw = cleanStr(rawStatus) || 'Pending';
  const lower = raw.toLowerCase();
  if (lower.includes('reject') || lower.includes('cancel') || rejectionReason) return 'Rejected';
  if (lower.includes('deliver') || lower.includes('fulfilled') || lower.includes('partially received')) return 'Delivered';
  if (lower.includes('ship') || lower.includes('transit')) return 'Shipped';
  if (lower.includes('pending') || lower.includes('awaiting')) return 'Pending';
  if (lower.includes('approved') || lower.includes('delayed')) return 'Approved';
  return 'Pending';
}

function mapReorderRow(r) {
  const rejReason = cleanStr(r.rejected_reason);
  const normStatus = normalizePOStatus(r.po_status, rejReason);
  return {
    ...r,
    id: r.reorder_id,
    poNumber: cleanStr(r.po_number) || cleanStr(r.reorder_id) || '-',
    mallId: r.mall_id,
    storeId: cleanStr(r.store_id),
    storeName: cleanStr(r.store_name),
    sku: cleanStr(r.sku_id),
    supplier: cleanStr(r.supplier_name),
    supplierCode: cleanStr(r.supplier_id),
    tenant: cleanStr(r.store_name)
      ? (cleanStr(r.unit) ? `${cleanStr(r.store_name)} (${cleanStr(r.unit)})` : cleanStr(r.store_name))
      : cleanStr(r.store_id),
    items: cleanStr(r.product_name) || cleanStr(r.sku_id),
    reason: cleanStr(r.trigger_source),
    note: cleanStr(r.notes),
    value: toNullableNumber(r.total_po_value_inr ?? r.subtotal_inr),
    unitCost: toNullableNumber(r.po_unit_cost_inr),
    orderedQty: toNullableNumber(r.ordered_qty),
    receivedQty: toNullableNumber(r.received_qty),
    status: normStatus,
    rawStatus: cleanStr(r.po_status) || normStatus,
    archived: Boolean(r.archived),
    createdDate: cleanStr(r.created_date),
    expectedDelivery: cleanStr(r.expected_delivery_date),
    delivered: cleanStr(r.actual_delivery_date),
    delayDays: toNullableNumber(r.delay_days),
    leadTimeDays: toNullableNumber(r.supplier_lead_time_days),
    rejectionReason: rejReason,
  };
}

export function isLeaseExpiringSoon(leaseEnd, withinDays = 90) {
  if (!leaseEnd) return false;
  const iso = String(leaseEnd).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  const end = iso
    ? new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))
    : new Date(leaseEnd);
  if (Number.isNaN(end.getTime())) return false;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.floor((end - today) / (1000 * 60 * 60 * 24));
  return diffDays >= 0 && diffDays <= withinDays;
}

export function computeTenantPosHealth(row = {}) {
  const rawPos = cleanStr(row.pos_status || row.posStatus)?.toLowerCase() || '';
  const unitStatus = cleanStr(row.unit_status || row.status)?.toLowerCase() || '';
  const lastSyncRaw = cleanStr(row.last_sync_at || row.lastSync);

  let ageHours = null;
  let syncText = '-';
  if (lastSyncRaw) {
    const dt = new Date(lastSyncRaw);
    if (!Number.isNaN(dt.getTime())) {
      const diffMs = Math.max(0, Date.now() - dt.getTime());
      const diffMins = Math.floor(diffMs / 60000);
      ageHours = diffMs / 3600000;
      if (diffMins < 2) syncText = 'Just now';
      else if (diffMins < 60) syncText = `${diffMins} min ago`;
      else if (ageHours < 48) syncText = `${Math.floor(ageHours)}h ago`;
      else syncText = `${dt.getDate().toString().padStart(2, '0')} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][dt.getMonth()]} ${dt.getFullYear()}`;
    }
  }

  if (rawPos === 'offline' || unitStatus === 'offline' || (ageHours !== null && ageHours > 72 && rawPos !== 'online')) {
    return { label: 'Offline', tone: 'critical', code: 'offline', heartbeatText: syncText };
  }
  if (rawPos === 'delayed' || (ageHours !== null && ageHours > 24 && ageHours <= 72)) {
    return { label: 'Delayed', tone: 'low', code: 'delayed', heartbeatText: syncText };
  }
  if (rawPos === 'online' || (ageHours !== null && ageHours <= 24)) {
    return { label: 'Online', tone: 'healthy', code: 'online', heartbeatText: syncText };
  }
  return { label: 'Unknown', tone: 'neutral', code: 'unknown', heartbeatText: syncText };
}

function mapTenantRow(r) {
  const posHealth = computeTenantPosHealth(r);
  const expiring = isLeaseExpiringSoon(r.lease_end_date);
  return {
    ...r,
    id: r.id || `${r.mall_id}_${r.store_id}`,
    mallId: r.mall_id,
    storeId: cleanStr(r.store_id) || r.id,
    name: cleanStr(r.store_name) || '-',
    unit: cleanStr(r.unit_number) || '-',
    floor: cleanStr(r.floor) || '-',
    category: cleanStr(r.brand_category) || '-',
    department: cleanStr(r.store_type) || 'Retail',
    status: cleanStr(r.unit_status) || 'Active',
    expiringSoon: expiring,
    manager: cleanStr(r.primary_contact_name),
    phone: cleanStr(r.primary_phone),
    email: cleanStr(r.primary_email),
    leaseStart: cleanStr(r.lease_start_date),
    leaseEnd: cleanStr(r.lease_end_date),
    monthlyRent: toNullableNumber(r.monthly_mg_rent_inr),
    rentStatus: cleanStr(r.rent_payment_status) || '-',
    overdueAmount: toNullableNumber(r.current_ar_overdue_inr),
    posStatus: posHealth.code,
    posHealth,
    lastSync: cleanStr(r.last_sync_at),
    terminals: toNullableNumber(r.terminals_count),
    stockHealth: toNullableNumber(r.live_stock_health_pct ?? r.stock_health_pct),
    turnoverRate: toNullableNumber(r.turnover_rate_pct),
    imageUrl: cleanStr(r.image_url) || '',
    isActive: r.is_active !== false && String(r.unit_status || '').toLowerCase() !== 'inactive',
    skuCount: toNullableNumber(r.sku_count),
    unitsInStock: toNullableNumber(r.units_in_stock),
    lowStockSkuCount: toNullableNumber(r.low_stock_sku_count),
    outOfStockSkuCount: toNullableNumber(r.out_of_stock_sku_count),
    salesTodayInr: toNullableNumber(r.sales_today_inr),
    sales7dInr: toNullableNumber(r.sales_7d_inr),
    salesMtdInr: toNullableNumber(r.sales_mtd_inr),
    openPoCount: toNullableNumber(r.open_po_count),
    openPoValueInr: toNullableNumber(r.open_po_value_inr),
  };
}

function mapStaffRow(r) {
  return {
    ...r,
    id: r.id,
    staffCode: cleanStr(r.staff_code) || cleanStr(r.id) || '-',
    mallId: r.mall_id,
    name: cleanStr(r.full_name) || '-',
    role: cleanStr(r.role) || '-',
    zone: cleanStr(r.assigned_zone),
    status: cleanStr(r.shift_status) || 'On Duty',
    shiftTiming: cleanStr(r.shift_timing),
    audits: cleanStr(r.active_audits),
    email: cleanStr(r.contact_email),
    phone: cleanStr(r.contact_phone),
    contact: cleanStr(r.contact_email) || cleanStr(r.contact_phone),
  };
}

/**
 * Loads all 6 Supabase tables in parallel for the selected mall with strict timeout safety.
 */
export async function fetchMallBootstrap(mallId = MallState.selectedMall) {
  if (hasNoAssignedMall()) {
    updateState({
      products: [],
      purchaseOrders: [],
      kpiSnapshots: [],
      salesDaily: [],
      tenants: [],
      staff: [],
      loading: false,
      error: null,
    });
    return {
      ok: true,
      errors: [],
      counts: { inventory: 0, reordering: 0, sales: 0, kpis: 0, tenants: 0, staff: 0 },
    };
  }
  const client = requireSupabase();
  updateState({ loading: true, error: null });

  const queries = [
    {
      key: 'inventory_v2',
      promise: runQuery(
        'inventory_v2',
        applyMallFilter(client.from('inventory_v2').select('*'), mallId).order('product_name', { ascending: true })
      ),
    },
    {
      key: 'reordering_v2',
      promise: runQuery(
        'reordering_v2',
        applyMallFilter(client.from('reordering_v2').select('*'), mallId).order('created_date', { ascending: false })
      ),
    },
    {
      key: 'dashboard_kpis_v2',
      promise: runQuery(
        'dashboard_kpis_v2',
        applyMallFilter(client.from('dashboard_kpis_v2').select('*'), mallId).order('snapshot_date', { ascending: false })
      ),
    },
    {
      key: 'sales_daily_v2',
      promise: runQuery(
        'sales_daily_v2',
        applyMallFilter(client.from('sales_daily_v2').select('*'), mallId).order('report_date', { ascending: false })
      ),
    },
    {
      key: 'tenants_v2',
      promise: runQuery(
        'tenants_v2',
        applyMallFilter(client.from('tenants_v2').select('*'), mallId).order('store_name', { ascending: true })
      ),
    },
    {
      key: 'staff_v2',
      promise: runQuery(
        'staff_v2',
        applyMallFilter(client.from('staff_v2').select('*'), mallId).order('full_name', { ascending: true })
      ),
    },
  ];

  const settled = await Promise.allSettled(queries.map((q) => q.promise));
  const dataByKey = {};
  const errors = [];

  settled.forEach((res, idx) => {
    const key = queries[idx].key;
    if (res.status === 'fulfilled') {
      dataByKey[key] = res.value || [];
    } else {
      dataByKey[key] = [];
      errors.push(`${key}: ${res.reason?.message || res.reason}`);
    }
  });

  const combinedError = errors[0] || MallState.profileError || null;

  const tenantsMapped = dedupeByKey(
    dataByKey.tenants_v2.map(mapTenantRow),
    (t) => t.store_id || t.storeId || t.id
  );

  updateState({
    products: dataByKey.inventory_v2.map(mapInventoryRow),
    purchaseOrders: dataByKey.reordering_v2.map(mapReorderRow),
    kpiSnapshots: dataByKey.dashboard_kpis_v2,
    salesDaily: dataByKey.sales_daily_v2,
    tenants: tenantsMapped,
    staff: dataByKey.staff_v2.map(mapStaffRow),
    loading: false,
    error: combinedError,
    lastSyncedAt: errors.length < queries.length ? new Date().toISOString() : MallState.lastSyncedAt,
  });

  return {
    ok: errors.length === 0,
    errors,
    counts: {
      inventory: dataByKey.inventory_v2.length,
      reordering: dataByKey.reordering_v2.length,
      sales: dataByKey.sales_daily_v2.length,
      kpis: dataByKey.dashboard_kpis_v2.length,
      tenants: tenantsMapped.length,
      staff: dataByKey.staff_v2.length,
    },
  };
}

const INVENTORY_SORT_COLUMNS = {
  product: 'product_name',
  name: 'product_name',
  sku: 'sku_id',
  store: 'store_name',
  category: 'category',
  stock: 'qty_available',
  minBuffer: 'reorder_point',
  price: 'selling_price_inr',
};

/**
 * Queries inventory_v2 with server-side .range() pagination and exact counts.
 */
export async function fetchInventoryPage({
  mallId = MallState.selectedMall,
  page = 1,
  pageSize = 10,
  search = '',
  category = 'all',
  storeId = 'all',
  status = 'all',
  lowStockOnly = false,
  sortKey = 'product',
  sortDir = 'asc',
} = {}) {
  const client = requireSupabase();
  const safePage = Math.max(1, Number(page) || 1);
  const safeSize = Math.max(1, Math.min(100, Number(pageSize) || 10));
  const cleanSearch = String(search || '').replace(/[,()%]/g, ' ').trim();
  const dbSortCol = INVENTORY_SORT_COLUMNS[sortKey] || 'product_name';
  const ascending = sortDir !== 'desc';

  const buildBaseQuery = (tableName = 'v_inventory_status') => {
    let q = applyMallFilter(client.from(tableName).select('*', { count: 'exact' }), mallId);
    if (cleanSearch) {
      const pat = `%${cleanSearch}%`;
      q = q.or(`product_name.ilike.${pat},sku_id.ilike.${pat},store_name.ilike.${pat},category.ilike.${pat}`);
    }
    if (category && category !== 'all') {
      q = q.eq('category', category);
    }
    if (storeId && storeId !== 'all') {
      q = q.eq('store_id', storeId);
    }
    return q.order(dbSortCol, { ascending, nullsFirst: false });
  };

  let sourceName = 'v_inventory_status';
  const probeQuery = () => buildBaseQuery(sourceName);
  const needsComputedFilter = Boolean(lowStockOnly || (status && status !== 'all'));

  if (!needsComputedFilter) {
    const from = (safePage - 1) * safeSize;
    const to = from + safeSize - 1;
    let { data, count, error } = await withTimeout(
      probeQuery().range(from, to),
      SUPABASE_TIMEOUT_MS,
      'Inventory page fetch'
    );
    if (error && isViewMissingErr(error)) {
      sourceName = 'inventory_v2';
      updateState({ viewsAvailable: false }, false);
      ({ data, count, error } = await withTimeout(
        probeQuery().range(from, to),
        SUPABASE_TIMEOUT_MS,
        'Inventory page fetch'
      ));
    } else if (!error) {
      updateState({ viewsAvailable: true }, false);
    }
    if (error) {
      await throwMappedSupabaseError(client, error, 'fetching inventory');
    }

    const totalCount = Number(count || 0);
    if (totalCount > 0 && from >= totalCount) {
      const lastPage = Math.max(1, Math.ceil(totalCount / safeSize));
      const nextFrom = (lastPage - 1) * safeSize;
      const retry = await withTimeout(
        buildBaseQuery(sourceName).range(nextFrom, nextFrom + safeSize - 1),
        SUPABASE_TIMEOUT_MS,
        'Inventory page clamp'
      );
      if (retry.error) {
        await throwMappedSupabaseError(client, retry.error, 'fetching inventory');
      }
      return {
        rows: dedupeByKey((retry.data || []).map(mapInventoryRow), (r) => `${r.mall_id}_${r.inventory_id}`),
        totalCount,
        page: lastPage,
      };
    }

    return {
      rows: dedupeByKey((data || []).map(mapInventoryRow), (r) => `${r.mall_id}_${r.inventory_id}`),
      totalCount,
      page: safePage,
    };
  }

  // Computed filters (expiry window + buffer comparison)
  let { data, error } = await withTimeout(
    probeQuery().range(0, 999),
    SUPABASE_TIMEOUT_MS,
    'Inventory filtered fetch'
  );
  if (error && isViewMissingErr(error)) {
    sourceName = 'inventory_v2';
    updateState({ viewsAvailable: false }, false);
    ({ data, error } = await withTimeout(
      buildBaseQuery(sourceName).range(0, 999),
      SUPABASE_TIMEOUT_MS,
      'Inventory filtered fetch'
    ));
  } else if (!error) {
    updateState({ viewsAvailable: true }, false);
  }
  if (error) {
    await throwMappedSupabaseError(client, error, 'filtering inventory');
  }

  const allMapped = dedupeByKey((data || []).map(mapInventoryRow), (r) => `${r.mall_id}_${r.inventory_id}`);
  const filtered = allMapped.filter((row) => {
    if (lowStockOnly && !row.computedStatus?.isUrgent) return false;
    if (status && status !== 'all' && row.computedStatus?.label !== status) return false;
    return true;
  });

  const totalCount = filtered.length;
  const maxPage = Math.max(1, Math.ceil(totalCount / safeSize));
  const clampedPage = Math.min(safePage, maxPage);
  const start = (clampedPage - 1) * safeSize;

  return {
    rows: filtered.slice(start, start + safeSize),
    totalCount,
    page: clampedPage,
  };
}

export async function fetchInventoryFacets(mallId = MallState.selectedMall) {
  const client = requireSupabase();
  const [catRes, storeRes] = await Promise.all([
    withTimeout(
      applyMallFilter(client.from('inventory_v2').select('category'), mallId),
      SUPABASE_TIMEOUT_MS,
      'Inventory categories'
    ),
    withTimeout(
      applyMallFilter(client.from('tenants_v2').select('store_id,store_name,mall_id,floor,unit_number'), mallId),
      SUPABASE_TIMEOUT_MS,
      'Tenant stores list'
    ),
  ]);

  const categories = Array.from(
    new Set(
      (catRes?.data || [])
        .map((r) => cleanStr(r.category))
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b));

  const stores = dedupeByKey(
    (storeRes?.data || []).filter((s) => cleanStr(s.store_id)),
    (s) => s.store_id
  ).sort((a, b) => String(a.store_name || a.store_id).localeCompare(String(b.store_name || b.store_id)));

  return { categories, stores };
}

// =============================================================================
// Inventory CRUD & Bulk Restock RPC
// =============================================================================

export async function createSku(payload) {
  assertRolePermission('inventory.create', 'create inventory SKUs');
  const client = requireSupabase();
  const mallId = payload.mall_id || activeMallScope();
  const row = {
    mall_id: mallId,
    inventory_id: payload.inventory_id || `INV-${Date.now()}`,
    store_id: payload.store_id,
    store_name: payload.store_name || payload.tenant || null,
    sku_id: payload.sku_id,
    product_name: payload.product_name,
    category: payload.category || 'General',
    batch_lot_number: payload.batch_lot_number || null,
    expiry_date: payload.expiry_date || null,
    unit_cost_inr: toNullableNumber(payload.unit_cost_inr),
    mrp_inr: toNullableNumber(payload.mrp_inr),
    selling_price_inr: toNullableNumber(payload.selling_price_inr),
    qty_on_hand: toNumber(payload.qty_on_hand, 0),
    qty_available: toNumber(payload.qty_available, toNumber(payload.qty_on_hand, 0)),
    reorder_point: toNullableNumber(payload.reorder_point) ?? 10,
    safety_stock: toNullableNumber(payload.safety_stock) ?? 10,
    stock_status: payload.stock_status || computeInventoryStatus(payload).label,
    updated_at: new Date().toISOString(),
  };

  const data = await runQuery(
    'create SKU',
    client.from('inventory_v2').insert(row).select('*').single()
  );
  await logAuditEvent('inventory', 'create_sku', { mall_id: mallId, sku_id: row.sku_id });
  invalidateModules(['inventory', 'reordering', 'tenants', 'dashboard', 'export']);
  return mapInventoryRow(data);
}

export async function updateSku(mallId, inventoryId, patch) {
  assertRolePermission('inventory.edit', 'edit inventory SKUs');
  const client = requireSupabase();
  const data = await runQuery(
    'update SKU',
    client
      .from('inventory_v2')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('mall_id', mallId)
      .eq('inventory_id', inventoryId)
      .select('*')
      .single()
  );
  await logAuditEvent('inventory', 'update_sku', { mall_id: mallId, inventory_id: inventoryId });
  invalidateModules(['inventory', 'reordering', 'tenants', 'dashboard', 'export']);
  return mapInventoryRow(data);
}

export async function deleteSku(mallId, inventoryId) {
  assertRolePermission('inventory.delete', 'delete inventory SKUs');
  const client = requireSupabase();
  await runQuery(
    'delete SKU',
    client.from('inventory_v2').delete().eq('mall_id', mallId).eq('inventory_id', inventoryId)
  );
  await logAuditEvent('inventory', 'delete_sku', { mall_id: mallId, inventory_id: inventoryId });
  invalidateModules(['inventory', 'reordering', 'tenants', 'dashboard', 'export']);
  return true;
}

export async function bulkRestockSkus(mallId, items) {
  assertRolePermission('inventory.bulk_restock', 'bulk restock inventory');
  const client = requireSupabase();
  const res = await runQuery(
    'bulk restock RPC',
    client.rpc('bulk_restock_inventory', { p_mall_id: mallId, p_items: items })
  );
  invalidateModules(['inventory', 'reordering', 'tenants', 'dashboard', 'export']);
  return res;
}

// =============================================================================
// Purchase Orders Lifecycle & Atomic Delivery RPC
// =============================================================================

export async function createPurchaseOrder(payload) {
  assertRolePermission('po.create', 'create purchase orders');
  const client = requireSupabase();
  const mallId = payload.mall_id || activeMallScope();
  const reorderId = payload.reorder_id || `PO-${Date.now()}`;
  const row = {
    mall_id: mallId,
    reorder_id: reorderId,
    po_number: payload.po_number || reorderId,
    store_id: payload.store_id || null,
    store_name: payload.store_name || null,
    unit: payload.unit || null,
    sku_id: payload.sku_id || null,
    product_name: payload.product_name || null,
    supplier_id: payload.supplier_id || null,
    supplier_name: payload.supplier_name || null,
    vendor_contact: payload.vendor_contact || null,
    supplier_lead_time_days: toNumber(payload.supplier_lead_time_days, 3),
    ordered_qty: toNumber(payload.ordered_qty, 1),
    po_unit_cost_inr: toNumber(payload.po_unit_cost_inr, 0),
    subtotal_inr: toNumber(payload.subtotal_inr, 0),
    gst_inr: toNumber(payload.gst_inr, 0),
    total_po_value_inr: toNumber(payload.total_po_value_inr, 0),
    po_status: 'Pending',
    urgency_level: payload.urgency_level || 'Normal',
    trigger_source: payload.trigger_source || 'Manual Replenishment',
    expected_delivery_date: payload.expected_delivery_date || null,
    notes: payload.notes || null,
    updated_at: new Date().toISOString(),
  };

  const data = await runQuery(
    'create purchase order',
    client.from('reordering_v2').insert(row).select('*').single()
  );
  await logAuditEvent('reordering', 'create_po', { mall_id: mallId, reorder_id: reorderId });
  invalidateModules(['reordering', 'inventory', 'tenants', 'dashboard', 'export']);
  return mapReorderRow(data);
}

export async function batchCreatePurchaseOrders(items = []) {
  assertRolePermission('po.create', 'create batch purchase orders');
  const client = requireSupabase();
  const rows = items.map((item, idx) => {
    const mallId = item.mall_id || activeMallScope();
    const reorderId = item.reorder_id || `PO-${Date.now()}-${idx + 1}`;
    return {
      ...item,
      mall_id: mallId,
      reorder_id: reorderId,
      po_number: item.po_number || reorderId,
      po_status: 'Pending',
      updated_at: new Date().toISOString(),
    };
  });

  const data = await runQuery(
    'batch create purchase orders',
    client.from('reordering_v2').insert(rows).select('*')
  );
  await logAuditEvent('reordering', 'batch_create_po', { count: rows.length });
  invalidateModules(['reordering', 'inventory', 'tenants', 'dashboard', 'export']);
  return (data || []).map(mapReorderRow);
}

export async function transitionPurchaseOrder(mallId, reorderId, action, reason = null) {
  const perm = action === 'ship' || action === 'deliver' ? 'po.ship_deliver' : 'po.approve_reject';
  assertRolePermission(perm, `${action} purchase orders`);
  const client = requireSupabase();
  if (action === 'deliver') {
    return deliverPurchaseOrder(mallId, reorderId);
  }
  const { data, error } = await withTimeout(
    client.rpc('transition_purchase_order', {
      p_mall_id: mallId,
      p_reorder_id: reorderId,
      p_action: action,
      p_reason: reason,
    }),
    SUPABASE_TIMEOUT_MS,
    `PO ${action} RPC`
  );
  if (error) {
    if (isViewMissingErr(error)) {
      const statusMap = { approve: 'Approved', reject: 'Rejected', ship: 'Shipped', archive: null };
      const extra =
        action === 'approve'
          ? { approved_by: MallState.user?.email || 'Manager', approved_at: new Date().toISOString() }
          : action === 'reject'
            ? { rejected_reason: reason, rejected_at: new Date().toISOString() }
            : action === 'ship'
              ? { shipped_at: new Date().toISOString() }
              : { archived: true };
      return updatePOStatus(mallId, reorderId, statusMap[action], extra);
    }
    await throwMappedSupabaseError(client, error, `${action} purchase order`);
  }
  invalidateModules(['reordering', 'inventory', 'tenants', 'dashboard', 'export']);
  return data;
}

export async function updatePOStatus(mallId, reorderId, nextStatus, extraFields = {}) {
  const requiredPerm = nextStatus === 'Shipped' ? 'po.ship_deliver' : 'po.approve_reject';
  assertRolePermission(requiredPerm, `set purchase order status to ${nextStatus}`);

  const client = requireSupabase();
  const patch = {
    ...extraFields,
    updated_at: new Date().toISOString(),
  };
  if (nextStatus) {
    patch.po_status = nextStatus;
  }

  const data = await runQuery(
    `update PO status (${nextStatus || 'update'})`,
    client
      .from('reordering_v2')
      .update(patch)
      .eq('mall_id', mallId)
      .eq('reorder_id', reorderId)
      .select('*')
      .single()
  );
  await logAuditEvent('reordering', `po_${String(nextStatus || 'update').toLowerCase()}`, {
    mall_id: mallId,
    reorder_id: reorderId,
  });
  invalidateModules(['reordering', 'inventory', 'tenants', 'dashboard', 'export']);
  return mapReorderRow(data);
}

export async function fetchReorderSuggestions(mallId = MallState.selectedMall) {
  const client = requireSupabase();
  const { data, error } = await withTimeout(
    applyMallFilter(client.from('v_reorder_suggestions').select('*'), mallId)
      .order('has_open_po', { ascending: true })
      .order('qty_available', { ascending: true }),
    SUPABASE_TIMEOUT_MS,
    'Suggested reorders view'
  );
  if (error && isViewMissingErr(error)) {
    updateState({ viewsAvailable: false }, false);
    const [invRes, poRes] = await Promise.all([
      withTimeout(applyMallFilter(client.from('inventory_v2').select('*'), mallId), SUPABASE_TIMEOUT_MS, 'Low-stock scan'),
      withTimeout(applyMallFilter(client.from('reordering_v2').select('*').eq('archived', false), mallId), SUPABASE_TIMEOUT_MS, 'Open PO scan'),
    ]);
    const openPos = (poRes.data || []).filter((r) => ['Pending', 'Approved', 'Shipped'].includes(normalizePOStatus(r.po_status, r.rejected_reason)));
    return (invRes.data || [])
      .filter((i) => (toNullableNumber(i.qty_available) ?? 0) <= (toNullableNumber(i.reorder_point) ?? 10))
      .map((i) => {
        const matchPo = openPos.find((po) => po.mall_id === i.mall_id && po.sku_id === i.sku_id && (!po.store_id || po.store_id === i.store_id));
        const curHand = toNullableNumber(i.qty_on_hand) ?? toNullableNumber(i.qty_available) ?? 0;
        const rp = toNullableNumber(i.reorder_point) ?? 10;
        const sugg = Math.max(1, (rp * 3) - curHand);
        const ucost = toNullableNumber(i.unit_cost_inr ?? i.selling_price_inr ?? i.mrp_inr) || 0;
        return {
          ...i,
          suggested_qty: sugg,
          supplier_name: 'Megastore Consolidated Supply',
          lead_time_days: 3,
          unit_cost_inr: ucost,
          estimated_value_inr: sugg * ucost,
          computed_status: computeInventoryStatus(i).label,
          has_open_po: Boolean(matchPo),
          open_po_number: matchPo ? (matchPo.po_number || matchPo.reorder_id) : null,
          open_po_status: matchPo ? normalizePOStatus(matchPo.po_status, matchPo.rejected_reason) : null,
          suggestion_state: matchPo ? 'PO in progress' : 'Ready to reorder',
        };
      });
  }
  if (error) {
    await throwMappedSupabaseError(client, error, 'fetching suggested reorders');
  }
  updateState({ viewsAvailable: true }, false);
  return data || [];
}

const REORDER_SORT_COLUMNS = {
  po_number: 'po_number',
  vendor: 'supplier_name',
  item: 'product_name',
  supplier: 'store_name',
  total_value: 'total_po_value_inr',
  status: 'po_status',
  created_date: 'created_date',
};

export async function fetchReorderingPage({
  mallId = MallState.selectedMall,
  page = 1,
  pageSize = 10,
  search = '',
  status = 'all',
  showArchived = false,
  sortKey = 'created_date',
  sortDir = 'desc',
} = {}) {
  const client = requireSupabase();
  const safePage = Math.max(1, Number(page) || 1);
  const safeSize = Math.max(1, Math.min(100, Number(pageSize) || 10));
  const cleanSearch = String(search || '').replace(/[,()%]/g, ' ').trim();
  const dbSortCol = REORDER_SORT_COLUMNS[sortKey] || 'created_date';
  const ascending = sortDir === 'asc';

  const buildQuery = () => {
    let q = applyMallFilter(client.from('reordering_v2').select('*', { count: 'exact' }), mallId);
    if (!showArchived) {
      q = q.eq('archived', false);
    }
    if (cleanSearch) {
      const pat = `%${cleanSearch}%`;
      q = q.or(`po_number.ilike.${pat},reorder_id.ilike.${pat},supplier_name.ilike.${pat},product_name.ilike.${pat},store_name.ilike.${pat},sku_id.ilike.${pat}`);
    }
    return q.order(dbSortCol, { ascending, nullsFirst: false });
  };

  if (!status || status === 'all') {
    const from = (safePage - 1) * safeSize;
    const to = from + safeSize - 1;
    const { data, count, error } = await withTimeout(
      buildQuery().range(from, to),
      SUPABASE_TIMEOUT_MS,
      'Reordering page fetch'
    );
    if (error) {
      await throwMappedSupabaseError(client, error, 'fetching purchase orders');
    }
    const totalCount = Number(count || 0);
    if (totalCount > 0 && from >= totalCount) {
      const lastPage = Math.max(1, Math.ceil(totalCount / safeSize));
      const nextFrom = (lastPage - 1) * safeSize;
      const retry = await withTimeout(
        buildQuery().range(nextFrom, nextFrom + safeSize - 1),
        SUPABASE_TIMEOUT_MS,
        'Reordering page clamp'
      );
      if (retry.error) await throwMappedSupabaseError(client, retry.error, 'fetching purchase orders');
      return {
        rows: dedupeByKey((retry.data || []).map(mapReorderRow), (r) => `${r.mall_id}_${r.reorder_id}`),
        totalCount,
        page: lastPage,
      };
    }
    return {
      rows: dedupeByKey((data || []).map(mapReorderRow), (r) => `${r.mall_id}_${r.reorder_id}`),
      totalCount,
      page: safePage,
    };
  }

  // Normalized status filter spans legacy imported PO status strings accurately
  const { data, error } = await withTimeout(
    buildQuery().range(0, 999),
    SUPABASE_TIMEOUT_MS,
    'Reordering filtered fetch'
  );
  if (error) await throwMappedSupabaseError(client, error, 'filtering purchase orders');
  const mapped = dedupeByKey((data || []).map(mapReorderRow), (r) => `${r.mall_id}_${r.reorder_id}`)
    .filter((po) => po.status === status);
  const totalCount = mapped.length;
  const maxPage = Math.max(1, Math.ceil(totalCount / safeSize));
  const clamped = Math.min(safePage, maxPage);
  const start = (clamped - 1) * safeSize;
  return { rows: mapped.slice(start, start + safeSize), totalCount, page: clamped };
}

export async function fetchReorderingMetrics(mallId = MallState.selectedMall) {
  const client = requireSupabase();
  const data = await runQuery(
    'reordering metrics',
    applyMallFilter(
      client
        .from('reordering_v2')
        .select('po_status,total_po_value_inr,subtotal_inr,delay_days,archived,rejected_reason')
        .eq('archived', false),
      mallId
    )
  );
  const rows = (data || []).map(mapReorderRow);
  const pending = rows.filter((r) => r.status === 'Pending');
  const delivered = rows.filter((r) => r.status === 'Delivered');
  const pendingValue = pending.reduce((sum, r) => sum + (Number(r.value) || 0), 0);
  const deliveredWithDelayInfo = delivered.filter((r) => r.delayDays !== null);
  const onTimeCount = deliveredWithDelayInfo.filter((r) => Number(r.delayDays) <= 0).length;
  const onTimeRate = deliveredWithDelayInfo.length > 0
    ? Number(((onTimeCount / deliveredWithDelayInfo.length) * 100).toFixed(1))
    : null;
  const avgDelayDays = deliveredWithDelayInfo.length > 0
    ? Number((deliveredWithDelayInfo.reduce((s, r) => s + Number(r.delayDays), 0) / deliveredWithDelayInfo.length).toFixed(1))
    : null;

  return {
    pendingCount: pending.length,
    pendingValue: pending.length > 0 ? pendingValue : null,
    deliveredCount: delivered.length,
    onTimeRate,
    avgDelayDays,
    totalActive: rows.length,
  };
}

export async function deliverPurchaseOrder(mallId, reorderId) {
  assertRolePermission('po.ship_deliver', 'mark purchase orders as delivered');
  const client = requireSupabase();
  const res = await runQuery(
    'deliver purchase order RPC',
    client.rpc('deliver_purchase_order', { p_mall_id: mallId, p_reorder_id: reorderId })
  );
  invalidateModules(['reordering', 'inventory', 'tenants', 'dashboard', 'export']);
  return res;
}

// =============================================================================
// Atomic Sales & Returns RPCs + Line Items
// =============================================================================

export async function recordSale({
  mallId = activeMallScope(),
  storeId,
  items = [],
  discount = 0,
  payment = 'Card',
} = {}) {
  assertRolePermission('sales.record', 'record sales transactions');
  const client = requireSupabase();
  const res = await runQuery(
    'record sale RPC',
    client.rpc('record_sale', {
      p_mall_id: mallId,
      p_store_id: storeId,
      p_items: items,
      p_discount: toNumber(discount, 0),
      p_payment: payment || 'Card',
    })
  );
  invalidateModules(['inventory', 'sales', 'reordering', 'tenants', 'dashboard', 'export']);
  return res;
}

export async function recordReturn({
  mallId = activeMallScope(),
  storeId,
  items = [],
  reason = 'Customer return',
} = {}) {
  assertRolePermission('sales.record', 'record sales returns');
  const client = requireSupabase();
  const res = await runQuery(
    'record return RPC',
    client.rpc('record_return', {
      p_mall_id: mallId,
      p_store_id: storeId,
      p_items: items,
      p_reason: reason || 'Customer return',
    })
  );
  invalidateModules(['inventory', 'sales', 'reordering', 'tenants', 'dashboard', 'export']);
  return res;
}

export async function fetchRecentSalesItems(mallId = MallState.selectedMall, limit = 25) {
  const client = requireSupabase();
  const { data, error } = await withTimeout(
    applyMallFilter(client.from('sales_items_v2').select('*'), mallId)
      .order('sold_at', { ascending: false })
      .limit(limit),
    SUPABASE_TIMEOUT_MS,
    'Recent sales items'
  );
  if (error && isViewMissingErr(error)) return [];
  if (error) await throwMappedSupabaseError(client, error, 'fetching recent sales items');
  return data || [];
}

// =============================================================================
// Sales Queries
// =============================================================================

export async function fetchSalesByDateRange(mallId = MallState.selectedMall, startDate, endDate) {
  const client = requireSupabase();
  let q = applyMallFilter(client.from('sales_daily_v2').select('*'), mallId);
  if (startDate) q = q.gte('report_date', startDate);
  if (endDate) q = q.lte('report_date', endDate);
  return runQuery('sales date range', q.order('report_date', { ascending: false }));
}

export async function fetchSalesTrend(mallId = MallState.selectedMall, days = 30) {
  const start = new Date();
  start.setDate(start.getDate() - Math.max(1, Number(days) || 30));
  const startDate = start.toISOString().slice(0, 10);
  return fetchSalesByDateRange(mallId, startDate, null);
}

/**
 * Fetches period sales, 14-day history for real sparklines & WoW %, and deduplicated store metadata.
 */
export async function fetchSalesAnalytics({
  mallId = MallState.selectedMall,
  rangeMode = '30d',
  startDate = null,
  endDate = null,
} = {}) {
  const client = requireSupabase();

  // Discover latest report_date in selected mall so demo CSVs work cleanly regardless of date lag
  const latestRes = await runQuery(
    'latest sales date',
    applyMallFilter(client.from('sales_daily_v2').select('report_date'), mallId)
      .order('report_date', { ascending: false })
      .limit(1)
  );
  const anchorIso = latestRes?.[0]?.report_date || new Date().toISOString().slice(0, 10);
  const anchorDate = new Date(`${anchorIso}T00:00:00`);

  let effectiveStart = startDate;
  let effectiveEnd = endDate;
  if (rangeMode !== 'custom') {
    effectiveEnd = anchorIso;
    const d = new Date(anchorDate);
    if (rangeMode === 'today') {
      effectiveStart = anchorIso;
    } else if (rangeMode === '7d') {
      d.setDate(d.getDate() - 6);
      effectiveStart = d.toISOString().slice(0, 10);
    } else {
      d.setDate(d.getDate() - 29);
      effectiveStart = d.toISOString().slice(0, 10);
    }
  }

  // Query 14-day window ending at anchorDate for real 7-day sparkline + WoW %
  const trendStartObj = new Date(anchorDate);
  trendStartObj.setDate(trendStartObj.getDate() - 13);
  const trendStart = trendStartObj.toISOString().slice(0, 10);

  const [periodRows, trendRows, tenantRows, invRows] = await Promise.all([
    fetchSalesByDateRange(mallId, effectiveStart, effectiveEnd),
    fetchSalesByDateRange(mallId, trendStart, anchorIso),
    runQuery('sales tenant directory', applyMallFilter(client.from('tenants_v2').select('*'), mallId)),
    runQuery(
      'sales inventory stock',
      applyMallFilter(client.from('inventory_v2').select('store_id,qty_available'), mallId)
    ),
  ]);

  const dedupedTenants = dedupeByKey((tenantRows || []).map(mapTenantRow), (t) => t.storeId);
  const tenantMap = new Map(dedupedTenants.map((t) => [t.storeId, t]));

  const storeStockMap = new Map();
  (invRows || []).forEach((item) => {
    const sid = cleanStr(item.store_id);
    if (!sid) return;
    const qty = toNullableNumber(item.qty_available) ?? 0;
    storeStockMap.set(sid, (storeStockMap.get(sid) || 0) + Math.max(0, qty));
  });

  const periodAgg = new Map();
  (periodRows || []).forEach((r) => {
    const sid = cleanStr(r.store_id);
    if (!sid) return;
    if (String(r.submission_status || '').toLowerCase() === 'missing') return;
    const cur = periodAgg.get(sid) || {
      storeId: sid,
      storeName: cleanStr(r.store_name),
      grossSales: 0,
      hasSales: false,
      unitsSold: 0,
      hasUnits: false,
    };
    const gross = toNullableNumber(r.gross_sales_inr ?? r.taxable_net_sales_inr ?? r.total_net_collected_inr);
    const units = toNullableNumber(r.units_sold);
    if (gross !== null) {
      cur.grossSales += gross;
      cur.hasSales = true;
    }
    if (units !== null) {
      cur.unitsSold += units;
      cur.hasUnits = true;
    }
    if (!cur.storeName && r.store_name) cur.storeName = cleanStr(r.store_name);
    periodAgg.set(sid, cur);
  });

  // Group 14-day history per store_id for 7-day sparklines & WoW
  const splitObj = new Date(anchorDate);
  splitObj.setDate(splitObj.getDate() - 6);
  const last7Start = splitObj.toISOString().slice(0, 10);

  const trendByStore = new Map();
  (trendRows || []).forEach((r) => {
    const sid = cleanStr(r.store_id);
    if (!sid || String(r.submission_status || '').toLowerCase() === 'missing') return;
    const arr = trendByStore.get(sid) || [];
    arr.push(r);
    trendByStore.set(sid, arr);
  });

  const allStoreIds = new Set([...tenantMap.keys(), ...periodAgg.keys()]);
  const leaderboard = Array.from(allStoreIds).map((sid) => {
    const tenant = tenantMap.get(sid);
    const agg = periodAgg.get(sid);
    const tRecords = (trendByStore.get(sid) || []).sort((a, b) =>
      String(a.report_date || '').localeCompare(String(b.report_date || ''))
    );

    const last7Recs = tRecords.filter((r) => r.report_date >= last7Start);
    const prev7Recs = tRecords.filter((r) => r.report_date < last7Start);
    const sparkline = last7Recs
      .map((r) => toNullableNumber(r.gross_sales_inr ?? r.taxable_net_sales_inr))
      .filter((n) => n !== null);

    const last7Sum = last7Recs.reduce((s, r) => s + (toNullableNumber(r.gross_sales_inr ?? r.taxable_net_sales_inr) || 0), 0);
    const prev7Sum = prev7Recs.reduce((s, r) => s + (toNullableNumber(r.gross_sales_inr ?? r.taxable_net_sales_inr) || 0), 0);
    const wowPct = prev7Recs.length > 0 && prev7Sum > 0
      ? Number((((last7Sum - prev7Sum) / prev7Sum) * 100).toFixed(1))
      : null;

    const unitsSold = agg?.hasUnits ? agg.unitsSold : null;
    const grossSales = agg?.hasSales ? agg.grossSales : null;

    let turnoverRate = tenant?.turnoverRate ?? null;
    if (turnoverRate === null && unitsSold !== null && storeStockMap.has(sid)) {
      const stockTotal = storeStockMap.get(sid) || 0;
      const denom = stockTotal + unitsSold;
      if (denom > 0) turnoverRate = Number(((unitsSold / denom) * 100).toFixed(1));
    }

    const posHealth = tenant?.posHealth || { label: 'Unknown', tone: 'neutral', code: 'unknown', heartbeatText: '-' };

    return {
      storeId: sid,
      name: tenant?.name || agg?.storeName || sid,
      floor: tenant?.floor || '-',
      category: tenant?.category || '-',
      unit: tenant?.unit || '-',
      unitsSold,
      grossSales,
      sparkline,
      last7Sum,
      prev7Sum: prev7Recs.length > 0 ? prev7Sum : null,
      wowPct,
      turnoverRate,
      posHealth,
      posStatus: posHealth.code,
    };
  });

  // Sort by grossSales descending cleanly to assign canonical base Rank
  leaderboard.sort((a, b) => (b.grossSales ?? -1) - (a.grossSales ?? -1) || a.name.localeCompare(b.name));
  leaderboard.forEach((row, i) => { row.rank = i + 1; });

  return {
    rows: dedupeByKey(leaderboard, (r) => r.storeId),
    anchorDate: anchorIso,
    startDate: effectiveStart,
    endDate: effectiveEnd,
  };
}

// =============================================================================
// Paginated Tenants & Staff Server Queries
// =============================================================================

const TENANT_SORT_COLUMNS = {
  store: 'store_name',
  name: 'store_name',
  floor: 'floor',
  category: 'brand_category',
  manager: 'primary_contact_name',
  leaseEnd: 'lease_end_date',
  rentStatus: 'rent_payment_status',
  posStatus: 'pos_status',
};

export async function fetchTenantsPage({
  mallId = MallState.selectedMall,
  page = 1,
  pageSize = 10,
  search = '',
  floor = 'all',
  category = 'all',
  status = 'all',
  sortKey = 'store',
  sortDir = 'asc',
} = {}) {
  const client = requireSupabase();
  const safePage = Math.max(1, Number(page) || 1);
  const safeSize = Math.max(1, Math.min(100, Number(pageSize) || 10));
  const cleanSearch = String(search || '').replace(/[,()%]/g, ' ').trim();
  const dbSortCol = TENANT_SORT_COLUMNS[sortKey] || 'store_name';
  const ascending = sortDir !== 'desc';

  const buildTenantQuery = (source = 'v_store_summary') => {
    let q = applyMallFilter(client.from(source).select('*', { count: 'exact' }), mallId);
    if (cleanSearch) {
      const pat = `%${cleanSearch}%`;
      q = q.or(`store_name.ilike.${pat},store_id.ilike.${pat},unit_number.ilike.${pat},floor.ilike.${pat},brand_category.ilike.${pat},primary_contact_name.ilike.${pat}`);
    }
    if (floor && floor !== 'all') q = q.eq('floor', floor);
    if (category && category !== 'all') q = q.eq('brand_category', category);
    return q.order(dbSortCol, { ascending, nullsFirst: false });
  };

  let sourceName = 'v_store_summary';
  const canUseDirectRange = Boolean(getSelectedMallLabel(mallId) && (!status || status === 'all'));

  if (canUseDirectRange) {
    const from = (safePage - 1) * safeSize;
    const to = from + safeSize - 1;
    let { data, count, error } = await withTimeout(
      buildTenantQuery(sourceName).range(from, to),
      SUPABASE_TIMEOUT_MS,
      'Tenants page fetch'
    );
    if (error && isViewMissingErr(error)) {
      sourceName = 'tenants_v2';
      ({ data, count, error } = await withTimeout(
        buildTenantQuery(sourceName).range(from, to),
        SUPABASE_TIMEOUT_MS,
        'Tenants page fetch'
      ));
    }
    if (error) await throwMappedSupabaseError(client, error, 'fetching tenant stores');
    const totalCount = Number(count || 0);
    return {
      rows: dedupeByKey((data || []).map(mapTenantRow), (t) => t.storeId),
      totalCount,
      page: safePage,
    };
  }

  let { data, error } = await withTimeout(
    buildTenantQuery(sourceName).range(0, 999),
    SUPABASE_TIMEOUT_MS,
    'Tenants directory fetch'
  );
  if (error && isViewMissingErr(error)) {
    sourceName = 'tenants_v2';
    ({ data, error } = await withTimeout(
      buildTenantQuery(sourceName).range(0, 999),
      SUPABASE_TIMEOUT_MS,
      'Tenants directory fetch'
    ));
  }
  if (error) await throwMappedSupabaseError(client, error, 'fetching tenant stores');

  let list = dedupeByKey((data || []).map(mapTenantRow), (t) => t.storeId);
  if (status && status !== 'all') {
    if (status === 'Offline') {
      list = list.filter((t) => t.posHealth.code === 'offline' || String(t.status).toLowerCase() === 'offline');
    } else if (status === 'Delayed') {
      list = list.filter((t) => t.posHealth.code === 'delayed');
    } else if (status === 'Inactive') {
      list = list.filter((t) => !t.isActive);
    } else if (status === 'Lease Expiring') {
      list = list.filter((t) => t.expiringSoon || String(t.status).toLowerCase().includes('expir'));
    } else if (status === 'Active') {
      list = list.filter((t) => t.isActive && t.posHealth.code === 'online' && String(t.status).toLowerCase() !== 'offline');
    }
  }

  const totalCount = list.length;
  const maxPage = Math.max(1, Math.ceil(totalCount / safeSize));
  const clamped = Math.min(safePage, maxPage);
  const start = (clamped - 1) * safeSize;
  return { rows: list.slice(start, start + safeSize), totalCount, page: clamped };
}

export async function fetchTenantFacets(mallId = MallState.selectedMall) {
  const client = requireSupabase();
  let { data, error } = await withTimeout(
    applyMallFilter(client.from('v_store_summary').select('*'), mallId),
    SUPABASE_TIMEOUT_MS,
    'tenant summary & facets'
  );
  if (error && isViewMissingErr(error)) {
    ({ data, error } = await withTimeout(
      applyMallFilter(client.from('tenants_v2').select('*'), mallId),
      SUPABASE_TIMEOUT_MS,
      'tenant summary & facets'
    ));
  }
  if (error) await throwMappedSupabaseError(client, error, 'loading tenant summary');
  const deduped = dedupeByKey((data || []).map(mapTenantRow), (t) => t.storeId);
  const floors = Array.from(new Set(deduped.map((t) => t.floor).filter((f) => f && f !== '-'))).sort();
  const categories = Array.from(new Set(deduped.map((t) => t.category).filter((c) => c && c !== '-'))).sort();

  const totalStores = deduped.length;
  const onlineCount = deduped.filter((t) => t.isActive && t.posHealth.code === 'online').length;
  const offlineCount = deduped.filter((t) => t.posHealth.code === 'offline' || !t.isActive).length;
  const expiringCount = deduped.filter((t) => t.expiringSoon).length;

  return {
    floors,
    categories,
    summary: { totalStores, onlineCount, offlineCount, expiringCount },
  };
}

export async function manageTenantLifecycle(mallId, storeId, action) {
  assertRolePermission('tenants.manage', `${action} tenant stores`);
  const client = requireSupabase();
  const res = await runQuery(
    `tenant ${action} RPC`,
    client.rpc('manage_tenant_lifecycle', {
      p_mall_id: mallId,
      p_store_id: storeId,
      p_action: action,
    })
  );
  invalidateModules(['tenants', 'inventory', 'sales', 'reordering', 'dashboard', 'export']);
  return res;
}

export async function fetchDashboardLiveKpis(mallId = MallState.selectedMall) {
  const client = requireSupabase();
  const { data, error } = await withTimeout(
    applyMallFilter(client.from('v_dashboard_kpis').select('*'), mallId),
    SUPABASE_TIMEOUT_MS,
    'Live dashboard KPIs view'
  );

  if (error && isViewMissingErr(error)) {
    updateState({ viewsAvailable: false }, false);
    const inv = MallState.products || [];
    const pos = MallState.purchaseOrders || [];
    const ten = MallState.tenants || [];
    const stf = MallState.staff || [];
    const byLabel = (lbl) => inv.filter((p) => p.computedStatus?.label === lbl).length;
    const negCount = byLabel('Negative Stock');
    const expCount = byLabel('Expired');
    const expSoonCount = byLabel('Expiring Soon');
    const outOnlyCount = byLabel('Out of Stock');
    const critOnlyCount = byLabel('Critical');
    const lowBufCount = byLabel('Low Buffer');
    const healthyCount = byLabel('Healthy');
    const outCount = outOnlyCount + negCount;
    const lowCount = inv.filter((p) => p.computedStatus?.isUrgent).length;
    const reorderNeeded = inv.filter((p) => (p.stock ?? 0) <= (p.minBuffer ?? 10)).length;
    const pendPos = pos.filter((r) => r.status === 'Pending');
    const summary = {
      viewsAvailable: false,
      total_skus: inv.length,
      out_of_stock_count: outCount,
      critical_low_count: negCount + expCount + outOnlyCount + critOnlyCount,
      low_stock_count: lowCount,
      negative_stock_count: negCount,
      expired_count: expCount,
      expiring_soon_count: expSoonCount,
      critical_only_count: critOnlyCount,
      low_buffer_count: lowBufCount,
      healthy_count: healthyCount,
      reorder_needed_count: reorderNeeded,
      pending_po_count: pendPos.length,
      pending_po_value_inr: pendPos.reduce((s, r) => s + (r.value || 0), 0),
      open_po_count: pos.filter((r) => ['Pending', 'Approved', 'Shipped'].includes(r.status)).length,
      mtd_revenue_inr: (MallState.kpiSnapshots || []).reduce((s, k) => s + (toNullableNumber(k.mtd_net_sales_inr) || 0), 0),
      sales_today_inr: 0,
      sales_7d_inr: 0,
      mtd_units_sold: 0,
      total_stores: ten.length,
      active_pos_stores: ten.filter((t) => t.posHealth?.code === 'online').length,
      overdue_rent_count: ten.filter((t) => String(t.rentStatus || '').toLowerCase().includes('overdue')).length,
      overdue_rent_inr: ten.reduce((s, t) => s + (t.overdueAmount || 0), 0),
      staff_on_duty: stf.filter((s) => s.status === 'On Duty').length,
      staff_total: stf.length,
    };
    updateState({ liveKpis: summary }, false);
    return summary;
  }

  if (error) {
    await throwMappedSupabaseError(client, error, 'loading live dashboard KPIs');
  }

  const rows = data || [];
  const sumNum = (field) => rows.reduce((s, r) => s + (Number(r?.[field]) || 0), 0);
  const aggregated = {
    viewsAvailable: true,
    total_skus: sumNum('total_skus'),
    out_of_stock_count: sumNum('out_of_stock_count'),
    critical_low_count: sumNum('critical_low_count'),
    low_stock_count: sumNum('low_stock_count'),
    negative_stock_count: sumNum('negative_stock_count'),
    expired_count: sumNum('expired_count'),
    expiring_soon_count: sumNum('expiring_soon_count'),
    critical_only_count: sumNum('critical_only_count'),
    low_buffer_count: sumNum('low_buffer_count'),
    healthy_count: sumNum('healthy_count'),
    reorder_needed_count: sumNum('reorder_needed_count'),
    pending_po_count: sumNum('pending_po_count'),
    pending_po_value_inr: sumNum('pending_po_value_inr'),
    open_po_count: sumNum('open_po_count'),
    mtd_revenue_inr: sumNum('mtd_revenue_inr'),
    sales_today_inr: sumNum('sales_today_inr'),
    sales_7d_inr: sumNum('sales_7d_inr'),
    mtd_units_sold: sumNum('mtd_units_sold'),
    total_stores: sumNum('total_stores'),
    active_pos_stores: sumNum('active_pos_stores'),
    overdue_rent_count: sumNum('overdue_rent_count'),
    overdue_rent_inr: sumNum('overdue_rent_inr'),
    staff_on_duty: sumNum('staff_on_duty'),
    staff_total: sumNum('staff_total'),
  };
  updateState({ liveKpis: aggregated, viewsAvailable: true }, false);
  return aggregated;
}

export async function refreshDashboardSnapshot(mallId = MallState.selectedMall) {
  const client = requireSupabase();
  const res = await runQuery(
    'refresh dashboard snapshot RPC',
    client.rpc('refresh_dashboard_kpis_snapshot', {
      p_mall_id: mallId === 'ALL' ? null : mallId,
    })
  );
  invalidateModules(['dashboard']);
  return res;
}

const STAFF_SORT_COLUMNS = {
  name: 'full_name',
  role: 'role',
  zone: 'assigned_zone',
  status: 'shift_status',
  shiftTiming: 'shift_timing',
};

export async function fetchStaffPage({
  mallId = MallState.selectedMall,
  page = 1,
  pageSize = 10,
  search = '',
  shiftStatus = 'all',
  sortKey = 'name',
  sortDir = 'asc',
} = {}) {
  const client = requireSupabase();
  const safePage = Math.max(1, Number(page) || 1);
  const safeSize = Math.max(1, Math.min(100, Number(pageSize) || 10));
  const cleanSearch = String(search || '').replace(/[,()%]/g, ' ').trim();
  const dbSortCol = STAFF_SORT_COLUMNS[sortKey] || 'full_name';
  const ascending = sortDir !== 'desc';

  let q = applyMallFilter(client.from('staff_v2').select('*', { count: 'exact' }), mallId);
  if (cleanSearch) {
    const pat = `%${cleanSearch}%`;
    q = q.or(`full_name.ilike.${pat},staff_code.ilike.${pat},id.ilike.${pat},role.ilike.${pat},assigned_zone.ilike.${pat},contact_email.ilike.${pat}`);
  }
  if (shiftStatus && shiftStatus !== 'all') {
    q = q.eq('shift_status', shiftStatus);
  }
  q = q.order(dbSortCol, { ascending, nullsFirst: false });

  const from = (safePage - 1) * safeSize;
  const to = from + safeSize - 1;
  const { data, count, error } = await withTimeout(
    q.range(from, to),
    SUPABASE_TIMEOUT_MS,
    'Staff page fetch'
  );
  if (error) await throwMappedSupabaseError(client, error, 'fetching staff roster');

  const totalCount = Number(count || 0);
  if (totalCount > 0 && from >= totalCount) {
    const lastPage = Math.max(1, Math.ceil(totalCount / safeSize));
    const nextFrom = (lastPage - 1) * safeSize;
    const retry = await withTimeout(
      q.range(nextFrom, nextFrom + safeSize - 1),
      SUPABASE_TIMEOUT_MS,
      'Staff page clamp'
    );
    if (retry.error) await throwMappedSupabaseError(client, retry.error, 'fetching staff roster');
    return {
      rows: dedupeByKey((retry.data || []).map(mapStaffRow), (s) => s.id),
      totalCount,
      page: lastPage,
    };
  }

  return {
    rows: dedupeByKey((data || []).map(mapStaffRow), (s) => s.id),
    totalCount,
    page: safePage,
  };
}

// =============================================================================
// Tenants & Staff CRUD
// =============================================================================

export async function onboardTenant(payload) {
  assertRolePermission('tenants.manage', 'onboard tenants');
  const client = requireSupabase();
  const mallId = payload.mall_id || activeMallScope();
  const storeId = payload.store_id || `STR-${Date.now()}`;
  const row = {
    id: payload.id || `${mallId}_${storeId}`,
    mall_id: mallId,
    store_id: storeId,
    store_name: payload.store_name,
    unit_number: payload.unit_number,
    floor: payload.floor || 'Ground',
    zone: payload.zone || null,
    brand_category: payload.brand_category || 'Fashion',
    unit_status: payload.unit_status || 'Active',
    primary_contact_name: payload.primary_contact_name || null,
    primary_phone: payload.primary_phone || null,
    primary_email: payload.primary_email || null,
    lease_start_date: payload.lease_start_date || null,
    lease_end_date: payload.lease_end_date || null,
    monthly_mg_rent_inr: toNumber(payload.monthly_mg_rent_inr, 0),
    rent_payment_status: payload.rent_payment_status || 'Paid',
    pos_status: payload.pos_status || 'online',
    updated_at: new Date().toISOString(),
  };

  const data = await runQuery(
    'onboard tenant',
    client.from('tenants_v2').insert(row).select('*').single()
  );
  await logAuditEvent('tenants', 'onboard_tenant', { mall_id: mallId, store_id: storeId });
  invalidateModules(['tenants', 'inventory', 'sales', 'reordering', 'dashboard', 'export']);
  return mapTenantRow(data);
}

export async function updateTenant(id, patch) {
  assertRolePermission('tenants.manage', 'update tenant stores');
  const client = requireSupabase();
  const data = await runQuery(
    'update tenant',
    client
      .from('tenants_v2')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .single()
  );
  await logAuditEvent('tenants', 'update_tenant', { tenant_id: id });
  invalidateModules(['tenants', 'inventory', 'sales', 'reordering', 'dashboard', 'export']);
  return mapTenantRow(data);
}

export async function createStaff(payload) {
  assertRolePermission('staff.manage', 'add staff members');
  const client = requireSupabase();
  const mallId = payload.mall_id || activeMallScope();
  const row = {
    id: payload.id || `STF-${Date.now()}`,
    mall_id: mallId,
    staff_code: payload.staff_code || payload.id || null,
    full_name: payload.full_name,
    role: payload.role,
    assigned_zone: payload.assigned_zone || null,
    shift_status: payload.shift_status || 'On Duty',
    shift_timing: payload.shift_timing || null,
    active_audits: payload.active_audits || null,
    contact_email: payload.contact_email || null,
    contact_phone: payload.contact_phone || null,
    updated_at: new Date().toISOString(),
  };

  const data = await runQuery(
    'create staff',
    client.from('staff_v2').insert(row).select('*').single()
  );
  await logAuditEvent('staff', 'create_staff', { staff_id: row.id, mall_id: mallId });
  invalidateModules(['staff', 'dashboard', 'export']);
  return mapStaffRow(data);
}

export async function updateStaff(id, patch) {
  assertRolePermission('staff.manage', 'edit staff members');
  const client = requireSupabase();
  const data = await runQuery(
    'update staff',
    client
      .from('staff_v2')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select('*')
      .single()
  );
  await logAuditEvent('staff', 'update_staff', { staff_id: id });
  invalidateModules(['staff', 'dashboard', 'export']);
  return mapStaffRow(data);
}

export async function deleteStaff(id) {
  assertRolePermission('staff.manage', 'delete staff members');
  const client = requireSupabase();
  await runQuery('delete staff', client.from('staff_v2').delete().eq('id', id));
  await logAuditEvent('staff', 'delete_staff', { staff_id: id });
  invalidateModules(['staff', 'dashboard', 'export']);
  return true;
}

// =============================================================================
// Audit Logs & Public Stats
// =============================================================================

export async function logAuditEvent(category, action, details = {}) {
  try {
    const client = requireSupabase();
    if (!MallState.user?.id) return null;
    const payload = {
      user_id: MallState.user.id,
      user_email: MallState.user.email || null,
      mall_id: details?.mall_id || getSelectedMallLabel() || getDefaultWritableMall() || 'MALL-001',
      category,
      action,
      details,
    };
    const { data } = await withTimeout(
      client.from('audit_logs').insert(payload).select('*').single(),
      SUPABASE_TIMEOUT_MS,
      'Audit log write'
    );
    return data || null;
  } catch {
    return null;
  }
}

export async function fetchAuditLogs(category = 'ALL', page = 1, pageSize = 20) {
  const client = requireSupabase();
  const from = Math.max(0, (page - 1) * pageSize);
  const to = from + pageSize - 1;
  let q = client.from('audit_logs').select('*', { count: 'exact' }).order('created_at', { ascending: false });
  if (category && category !== 'ALL') {
    q = q.eq('category', category);
  }
  const { data, count, error } = await withTimeout(
    q.range(from, to),
    SUPABASE_TIMEOUT_MS,
    'Audit logs fetch'
  );
  if (error) {
    await throwMappedSupabaseError(client, error, 'fetching audit logs');
  }
  return { rows: data || [], total: count || 0 };
}

export async function fetchPublicStats() {
  const client = requireSupabase();
  return runQuery('public stats RPC', client.rpc('get_public_stats'));
}

// =============================================================================
// CSV / XLSX Dataset Importer (Admin & Mall Manager only)
// =============================================================================

const DATASET_SPECS = {
  tenants: {
    table: 'tenants_v2',
    onConflict: 'mall_id,store_id',
    mapRow: (r, fallbackMall) => {
      const mallId = cleanStr(r.mall_id) || fallbackMall;
      const storeId = cleanStr(r.store_id) || cleanStr(r.id);
      if (!storeId) return null;
      return {
        id: cleanStr(r.id) || `${mallId}_${storeId}`,
        mall_id: mallId,
        mall_name: cleanStr(r.mall_name),
        city: cleanStr(r.city),
        store_id: storeId,
        store_name: cleanStr(r.store_name) || `Store ${storeId}`,
        unit_number: cleanStr(r.unit_number) || cleanStr(r.unit) || '—',
        floor: cleanStr(r.floor) || 'Ground',
        zone: cleanStr(r.zone),
        brand_category: cleanStr(r.brand_category) || cleanStr(r.category) || 'General',
        store_type: cleanStr(r.store_type) || 'Retail',
        unit_status: cleanStr(r.unit_status) || cleanStr(r.status) || 'Active',
        primary_contact_name: cleanStr(r.primary_contact_name) || cleanStr(r.manager),
        primary_phone: cleanStr(r.primary_phone) || cleanStr(r.phone),
        primary_email: cleanStr(r.primary_email) || cleanStr(r.email),
        lease_start_date: toIsoDate(r.lease_start_date),
        lease_end_date: toIsoDate(r.lease_end_date),
        monthly_mg_rent_inr: toNumber(r.monthly_mg_rent_inr, 0),
        rent_payment_status: cleanStr(r.rent_payment_status) || 'Paid',
        current_ar_overdue_inr: toNumber(r.current_ar_overdue_inr, 0),
        pos_status: (cleanStr(r.pos_status) || 'online').toLowerCase(),
        updated_at: new Date().toISOString(),
      };
    },
  },
  inventory: {
    table: 'inventory_v2',
    onConflict: 'mall_id,inventory_id',
    mapRow: (r, fallbackMall) => {
      const mallId = cleanStr(r.mall_id) || fallbackMall;
      const skuId = cleanStr(r.sku_id) || cleanStr(r.sku);
      const storeId = cleanStr(r.store_id);
      const invId = cleanStr(r.inventory_id) || (storeId && skuId ? `${storeId}_${skuId}` : skuId);
      if (!invId || !storeId || !skuId) return null;
      const qtyAvail = toNullableNumber(r.qty_available ?? r.stock);
      const qtyHand = toNullableNumber(r.qty_on_hand) ?? qtyAvail;
      const reorderPt = toNullableNumber(r.reorder_point ?? r.safety_stock);
      const safetyStock = toNullableNumber(r.safety_stock ?? r.reorder_point);
      const computedStatus = computeInventoryStatus({
        qty_available: qtyAvail,
        reorder_point: reorderPt,
        expiry_date: toIsoDate(r.expiry_date),
        stock_status: cleanStr(r.stock_status),
      });
      return {
        mall_id: mallId,
        inventory_id: invId,
        mall_name: cleanStr(r.mall_name),
        store_id: storeId,
        store_name: cleanStr(r.store_name),
        sku_id: skuId,
        barcode_ean: cleanStr(r.barcode_ean),
        product_name: cleanStr(r.product_name) || cleanStr(r.name) || `SKU ${skuId}`,
        brand: cleanStr(r.brand),
        category: cleanStr(r.category) || 'General',
        sub_category: cleanStr(r.sub_category),
        supplier_id: cleanStr(r.supplier_id),
        batch_lot_number: cleanStr(r.batch_lot_number),
        expiry_date: toIsoDate(r.expiry_date),
        unit_cost_inr: toNullableNumber(r.unit_cost_inr),
        mrp_inr: toNullableNumber(r.mrp_inr),
        selling_price_inr: toNullableNumber(r.selling_price_inr ?? r.mrp_inr),
        qty_on_hand: qtyHand !== null ? Math.round(qtyHand) : 0,
        qty_reserved: Math.round(toNumber(r.qty_reserved, 0)),
        qty_available: qtyAvail !== null ? Math.round(qtyAvail) : 0,
        qty_in_transit: Math.round(toNumber(r.qty_in_transit, 0)),
        qty_damaged: Math.round(toNumber(r.qty_damaged, 0)),
        reorder_point: reorderPt !== null ? Math.round(reorderPt) : 10,
        safety_stock: safetyStock !== null ? Math.round(safetyStock) : 10,
        avg_daily_sales_units: toNullableNumber(r.avg_daily_sales_units) ?? 0,
        days_of_supply: toNullableNumber(r.days_of_supply) ?? 0,
        stock_status: cleanStr(r.stock_status) || computedStatus.label,
        updated_at: new Date().toISOString(),
      };
    },
  },
  reordering: {
    table: 'reordering_v2',
    onConflict: 'mall_id,reorder_id',
    mapRow: (r, fallbackMall, idx) => {
      const mallId = cleanStr(r.mall_id) || fallbackMall;
      const reorderId = cleanStr(r.reorder_id) || cleanStr(r.po_number) || `PO-${Date.now()}-${idx}`;
      if (!reorderId) return null;
      return {
        mall_id: mallId,
        reorder_id: reorderId,
        po_number: cleanStr(r.po_number) || reorderId,
        store_id: cleanStr(r.store_id),
        store_name: cleanStr(r.store_name),
        unit: cleanStr(r.unit),
        sku_id: cleanStr(r.sku_id),
        product_name: cleanStr(r.product_name),
        supplier_id: cleanStr(r.supplier_id),
        supplier_name: cleanStr(r.supplier_name),
        supplier_lead_time_days: Math.round(toNumber(r.supplier_lead_time_days, 3)),
        ordered_qty: Math.round(toNumber(r.ordered_qty, 0)),
        received_qty: Math.round(toNumber(r.received_qty, 0)),
        po_unit_cost_inr: toNumber(r.po_unit_cost_inr, 0),
        subtotal_inr: toNumber(r.subtotal_inr, 0),
        gst_inr: toNumber(r.gst_inr, 0),
        total_po_value_inr: toNumber(r.total_po_value_inr ?? r.subtotal_inr, 0),
        po_status: cleanStr(r.po_status) || 'Pending',
        urgency_level: cleanStr(r.urgency_level) || 'Normal',
        trigger_source: cleanStr(r.trigger_source),
        created_date: toIsoDate(r.created_date) || new Date().toISOString().slice(0, 10),
        expected_delivery_date: toIsoDate(r.expected_delivery_date),
        actual_delivery_date: toIsoDate(r.actual_delivery_date),
        delay_days: Math.round(toNumber(r.delay_days, 0)),
        notes: cleanStr(r.notes),
        updated_at: new Date().toISOString(),
      };
    },
  },
  sales: {
    table: 'sales_daily_v2',
    onConflict: 'mall_id,sales_record_id',
    mapRow: (r, fallbackMall, idx) => {
      const mallId = cleanStr(r.mall_id) || fallbackMall;
      const storeId = cleanStr(r.store_id);
      const reportDate = toIsoDate(r.report_date);
      const recordId = cleanStr(r.sales_record_id) || (storeId && reportDate ? `${storeId}_${reportDate}` : `SLS-${idx}`);
      if (!recordId || !reportDate) return null;
      const status = cleanStr(r.submission_status) || 'Submitted';
      const isMissing = status.toLowerCase() === 'missing';
      return {
        mall_id: mallId,
        sales_record_id: recordId,
        store_id: storeId,
        store_name: cleanStr(r.store_name),
        report_date: reportDate,
        submission_status: status,
        gross_sales_inr: isMissing ? null : toNullableNumber(r.gross_sales_inr),
        discounts_inr: isMissing ? null : toNullableNumber(r.discounts_inr),
        returns_refunds_inr: isMissing ? null : toNullableNumber(r.returns_refunds_inr),
        taxable_net_sales_inr: isMissing ? null : toNullableNumber(r.taxable_net_sales_inr),
        total_net_collected_inr: isMissing ? null : toNullableNumber(r.total_net_collected_inr),
        total_transactions: isMissing ? null : toNullableNumber(r.total_transactions),
        units_sold: isMissing ? null : toNullableNumber(r.units_sold),
        footfall_count: isMissing ? null : toNullableNumber(r.footfall_count),
        conversion_rate_pct: isMissing ? null : toNullableNumber(r.conversion_rate_pct),
        staff_on_duty: isMissing ? null : toNullableNumber(r.staff_on_duty),
        pos_reconciliation_diff_inr: isMissing ? null : toNullableNumber(r.pos_reconciliation_diff_inr),
      };
    },
  },
  kpis: {
    table: 'dashboard_kpis_v2',
    onConflict: 'snapshot_date,mall_id,store_id',
    mapRow: (r, fallbackMall) => {
      const snapshotDate = toIsoDate(r.snapshot_date);
      const mallId = cleanStr(r.mall_id) || fallbackMall;
      const storeId = cleanStr(r.store_id);
      if (!snapshotDate || !storeId) return null;
      return {
        snapshot_date: snapshotDate,
        mall_id: mallId,
        mall_name: cleanStr(r.mall_name),
        period_type: cleanStr(r.period_type) || 'daily',
        store_id: storeId,
        store_name: cleanStr(r.store_name),
        floor: cleanStr(r.floor),
        brand_category: cleanStr(r.brand_category),
        unit_status: cleanStr(r.unit_status),
        leasable_area_sqft: toNullableNumber(r.leasable_area_sqft),
        mtd_net_sales_inr: toNumber(r.mtd_net_sales_inr, 0),
        sales_per_sqft_inr: toNumber(r.sales_per_sqft_inr, 0),
        wow_sales_change_pct: toNumber(r.wow_sales_change_pct, 0),
        yoy_sales_change_pct: toNumber(r.yoy_sales_change_pct, 0),
        mtd_footfall: Math.round(toNumber(r.mtd_footfall, 0)),
        conversion_rate_pct: toNumber(r.conversion_rate_pct, 0),
        monthly_mg_rent_inr: toNumber(r.monthly_mg_rent_inr, 0),
        calculated_rev_share_inr: toNumber(r.calculated_rev_share_inr, 0),
        total_billed_rent_cam_inr: toNumber(r.total_billed_rent_cam_inr, 0),
        ar_overdue_inr: toNumber(r.ar_overdue_inr, 0),
        compliance_status: cleanStr(r.compliance_status),
        inventory_health_score: toNumber(r.inventory_health_score, 100),
        stockout_risk_skus: Math.round(toNumber(r.stockout_risk_skus, 0)),
        ai_risk_level: cleanStr(r.ai_risk_level),
        ai_alert_summary: cleanStr(r.ai_alert_summary),
      };
    },
  },
  staff: {
    table: 'staff_v2',
    onConflict: 'id',
    mapRow: (r, fallbackMall) => {
      const mallId = cleanStr(r.mall_id) || fallbackMall;
      const staffId = cleanStr(r.staff_id) || cleanStr(r.staff_code) || cleanStr(r.id);
      const fullName = cleanStr(r.name) || cleanStr(r.full_name);
      const role = cleanStr(r.role);
      const rawStatus = cleanStr(r.shift_status) || 'On Duty';
      const allowedStatuses = ['On Duty', 'On Break', 'Off Duty', 'Scheduled'];

      if (!staffId || !fullName || !role) {
        return {
          __rejected: true,
          key: staffId || fullName || '(blank)',
          reason: 'Missing required column(s): staff_id, name/full_name, or role.',
        };
      }
      if (!allowedStatuses.includes(rawStatus)) {
        return {
          __rejected: true,
          key: `${staffId} (${fullName})`,
          reason: `Invalid shift_status "${rawStatus}" — violates staff_v2_shift_status_check (allowed: ${allowedStatuses.join(', ')}).`,
        };
      }

      let shiftTiming = cleanStr(r.shift_timing);
      if (!shiftTiming) {
        const sName = cleanStr(r.shift_name);
        const sStart = cleanStr(r.shift_start);
        const sEnd = cleanStr(r.shift_end);
        if (sStart && sEnd) {
          shiftTiming = sName ? `${sName} (${sStart}–${sEnd})` : `${sStart}–${sEnd}`;
        } else {
          shiftTiming = sName || null;
        }
      }

      return {
        id: staffId,
        mall_id: mallId,
        staff_code: cleanStr(r.staff_code) || staffId,
        full_name: fullName,
        role,
        assigned_zone: cleanStr(r.assigned_zone) || cleanStr(r.zone),
        shift_status: rawStatus,
        shift_timing: shiftTiming,
        active_audits: cleanStr(r.active_audits),
        contact_email: cleanStr(r.contact_email) || cleanStr(r.email),
        contact_phone: cleanStr(r.contact_phone) || cleanStr(r.phone),
        user_id: cleanStr(r.user_id) || null,
        updated_at: new Date().toISOString(),
      };
    },
  },
};

export async function parseSpreadsheetFile(file) {
  if (!file) throw new Error('Please choose a CSV or Excel file to upload.');
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  const firstSheet = workbook.SheetNames[0];
  if (!firstSheet) throw new Error('The uploaded file contains no readable sheets.');
  const rawRows = XLSX.utils.sheet_to_json(workbook.Sheets[firstSheet], { defval: '', raw: false });
  if (!rawRows.length) throw new Error('The uploaded file has no data rows.');

  // Normalize headers to lowercase snake_case keys cleanly
  return rawRows.map((row) => {
    const out = {};
    Object.entries(row).forEach(([k, v]) => {
      const normalizedKey = String(k || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
      if (normalizedKey) out[normalizedKey] = v;
    });
    return out;
  });
}

export async function uploadDatasetCSV(dataset, file, mallId = MallState.selectedMall, onProgress = null) {
  assertRolePermission('dataset.upload', 'upload datasets to Supabase');
  const spec = DATASET_SPECS[dataset];
  if (!spec) {
    throw new Error(`Unsupported dataset "${dataset}". Choose one of: tenants, inventory, reordering, sales, kpis, or staff.`);
  }

  const client = requireSupabase();
  const fallbackMall = activeMallScope(mallId);
  const rawRows = await parseSpreadsheetFile(file);
  const mappedRows = [];
  const rejectedRows = [];

  rawRows.forEach((r, idx) => {
    const mapped = spec.mapRow(r, fallbackMall, idx);
    if (!mapped) {
      rejectedRows.push({
        rowNumber: idx + 2,
        key: cleanStr(r.sku_id || r.store_id || r.reorder_id || r.staff_id || r.id) || `Row ${idx + 2}`,
        reason: `Missing required identifier or key fields for ${spec.table}.`,
      });
    } else if (mapped.__rejected) {
      rejectedRows.push({
        rowNumber: idx + 2,
        key: mapped.key || `Row ${idx + 2}`,
        reason: mapped.reason || 'Validation failed.',
      });
    } else {
      mappedRows.push(mapped);
    }
  });

  if (!mappedRows.length && !rejectedRows.length) {
    throw new Error(
      `No valid rows matched the ${spec.table} column format. Check required key columns for ${dataset}.`
    );
  }

  // Validate foreign keys where applicable before upserting
  let rowsToUpsert = mappedRows;
  const unmatchedGroupsMap = new Map();

  if (dataset !== 'tenants' && dataset !== 'staff') {
    const existingStores = await runQuery(
      'check tenant stores',
      client.from('tenants_v2').select('mall_id,store_id')
    );
    const knownKeys = new Set((existingStores || []).map((t) => `${t.mall_id}::${t.store_id}`));
    const matched = [];

    mappedRows.forEach((row, idx) => {
      const sid = cleanStr(row.store_id);
      if (!sid) {
        if (dataset === 'reordering') matched.push(row);
        else {
          rejectedRows.push({
            rowNumber: idx + 2,
            key: row.sku_id || row.inventory_id || row.sales_record_id || `Row ${idx + 2}`,
            reason: 'Missing store_id foreign key.',
          });
        }
        return;
      }
      const compositeKey = `${row.mall_id}::${sid}`;
      if (knownKeys.has(compositeKey)) {
        matched.push(row);
      } else {
        const grp = unmatchedGroupsMap.get(compositeKey) || {
          id: compositeKey,
          mall_id: row.mall_id,
          store_id: sid,
          store_name: row.store_name || sid,
          dataset,
          table: spec.table,
          onConflict: spec.onConflict,
          rows: [],
        };
        grp.rows.push(row);
        unmatchedGroupsMap.set(compositeKey, grp);
      }
    });

    rowsToUpsert = matched;
  } else if (dataset === 'staff') {
    const withUserId = mappedRows.filter((row) => cleanStr(row.user_id));
    if (withUserId.length) {
      const profilesData = await runQuery('check staff user_id FK', client.from('profiles').select('id'));
      const validUserIds = new Set((profilesData || []).map((p) => p.id));
      const matchedStaff = [];
      mappedRows.forEach((row) => {
        if (row.user_id && !validUserIds.has(row.user_id)) {
          rejectedRows.push({
            rowNumber: '-',
            key: row.id,
            reason: `Foreign key mismatch: user_id "${row.user_id}" does not exist in auth.users/profiles.`,
          });
        } else {
          matchedStaff.push(row);
        }
      });
      rowsToUpsert = matchedStaff;
    }
  }

  const unmatchedGroups = Array.from(unmatchedGroupsMap.values());
  if (unmatchedGroups.length) {
    const existingPending = Array.isArray(MallState.unmatchedImports) ? MallState.unmatchedImports : [];
    const mergedMap = new Map(existingPending.map((g) => [`${g.dataset}::${g.id}`, g]));
    unmatchedGroups.forEach((g) => mergedMap.set(`${g.dataset}::${g.id}`, g));
    updateState({ unmatchedImports: Array.from(mergedMap.values()) });
  }

  let upserted = 0;
  for (let i = 0; i < rowsToUpsert.length; i += BATCH_UPSERT_SIZE) {
    const chunk = rowsToUpsert.slice(i, i + BATCH_UPSERT_SIZE);
    await runQuery(
      `upload batch (${spec.table})`,
      client.from(spec.table).upsert(chunk, { onConflict: spec.onConflict })
    );
    upserted += chunk.length;
    if (typeof onProgress === 'function') {
      onProgress(Math.round((upserted / Math.max(1, rowsToUpsert.length)) * 100), upserted, rowsToUpsert.length);
    }
  }

  await logAuditEvent('importer', 'upload_dataset_csv', {
    dataset,
    table: spec.table,
    rows_upserted: upserted,
    rejected_count: rejectedRows.length,
    unmatched_stores: unmatchedGroups.map((g) => g.store_id),
    filename: file.name,
  });

  await fetchMallBootstrap(MallState.selectedMall);
  invalidateModules(['dashboard', 'inventory', 'reordering', 'sales', 'tenants', 'staff', 'export']);
  return {
    table: spec.table,
    readCount: rawRows.length,
    upsertedCount: upserted,
    skippedCount: rejectedRows.length,
    rejectedRows,
    unmatchedGroups,
  };
}

export async function replayUnmatchedImportGroup(groupKey) {
  assertRolePermission('dataset.upload', 'replay unmatched import rows');
  const pending = MallState.unmatchedImports || [];
  const target = pending.find((g) => `${g.dataset}::${g.id}` === groupKey);
  if (!target) return { upsertedCount: 0 };

  const client = requireSupabase();
  let upserted = 0;
  for (let i = 0; i < target.rows.length; i += BATCH_UPSERT_SIZE) {
    const chunk = target.rows.slice(i, i + BATCH_UPSERT_SIZE);
    await runQuery(
      `import matched rows (${target.table})`,
      client.from(target.table).upsert(chunk, { onConflict: target.onConflict })
    );
    upserted += chunk.length;
  }

  const remaining = pending.filter((g) => `${g.dataset}::${g.id}` !== groupKey);
  updateState({ unmatchedImports: remaining });
  invalidateModules(['dashboard', 'inventory', 'reordering', 'sales', 'tenants', 'export']);
  return { upsertedCount: upserted };
}
