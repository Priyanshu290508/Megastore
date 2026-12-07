/**
 * MEGASTORE — Supabase Operational Data Service Layer
 * Implements real Supabase queries, RPC calls, CSV/XLSX batch upserts, and audit logs.
 */

import * as XLSX from 'xlsx';
import { MallState, getSelectedMallLabel, updateState } from '../core/state.js';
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
  return scoped || 'MALL-001';
}

function applyMallFilter(query, mallId) {
  const scoped = getSelectedMallLabel(mallId);
  return scoped ? query.eq('mall_id', scoped) : query;
}

async function runQuery(label, queryBuilder) {
  const { data, error } = await withTimeout(queryBuilder, SUPABASE_TIMEOUT_MS, label);
  if (error) {
    throw new Error(formatSupabaseError(error, label));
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
  return trimmed.length ? trimmed : null;
}

function mapInventoryRow(r) {
  return {
    ...r,
    id: r.inventory_id,
    sku: r.sku_id,
    name: r.product_name,
    storeId: r.store_id,
    tenant: r.store_name || r.store_id,
    category: r.category || 'General',
    stock: Number(r.qty_available ?? r.qty_on_hand ?? 0),
    minBuffer: Number(r.reorder_point ?? r.safety_stock ?? 10),
    price: Number(r.selling_price_inr ?? r.mrp_inr ?? r.unit_cost_inr ?? 0),
    mallId: r.mall_id,
  };
}

function mapReorderRow(r) {
  return {
    ...r,
    id: r.reorder_id,
    poNumber: r.po_number || r.reorder_id,
    mallId: r.mall_id,
    storeId: r.store_id,
    sku: r.sku_id,
    supplier: r.supplier_name || r.supplier_id || 'Vendor',
    tenant: r.store_name ? (r.unit ? `${r.store_name} (${r.unit})` : r.store_name) : r.store_id || '—',
    items: r.product_name || r.sku_id || 'Replenishment Item',
    value: Number(r.total_po_value_inr ?? r.subtotal_inr ?? 0),
    status: r.po_status || 'Pending',
    createdDate: r.created_date || '',
    expectedDelivery: r.expected_delivery_date || '',
    delivered: r.actual_delivery_date || null,
    delayDays: Number(r.delay_days ?? 0),
    leadTimeDays: Number(r.supplier_lead_time_days ?? 3),
    rejectionReason: r.rejected_reason || '',
  };
}

function mapTenantRow(r) {
  return {
    ...r,
    id: r.id || `${r.mall_id}_${r.store_id}`,
    mallId: r.mall_id,
    storeId: r.store_id,
    name: r.store_name,
    unit: r.unit_number,
    floor: r.floor,
    category: r.brand_category,
    department: r.store_type || 'Retail',
    status: r.unit_status,
    manager: r.primary_contact_name,
    phone: r.primary_phone,
    email: r.primary_email,
    leaseStart: r.lease_start_date,
    leaseEnd: r.lease_end_date,
    monthlyRent: Number(r.monthly_mg_rent_inr ?? 0),
    rentStatus: r.rent_payment_status || 'Paid',
    overdueAmount: Number(r.current_ar_overdue_inr ?? 0),
    posStatus: r.pos_status || 'online',
    lastSync: r.last_sync_at || null,
    terminals: Number(r.terminals_count ?? 2),
    stockHealth: Number(r.stock_health_pct ?? 100),
    turnoverRate: Number(r.turnover_rate_pct ?? 0),
    imageUrl: r.image_url || '',
  };
}

function mapStaffRow(r) {
  return {
    ...r,
    id: r.id,
    mallId: r.mall_id,
    name: r.full_name,
    role: r.role,
    zone: r.assigned_zone || 'Unassigned',
    status: r.shift_status || 'On Duty',
    shiftTiming: r.shift_timing || '',
    audits: r.active_audits || 'None',
    contact: r.contact_email || r.contact_phone || '',
  };
}

/**
 * Loads all 6 Supabase tables in parallel for the selected mall with strict timeout safety.
 */
export async function fetchMallBootstrap(mallId = MallState.selectedMall) {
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

  updateState({
    products: dataByKey.inventory_v2.map(mapInventoryRow),
    purchaseOrders: dataByKey.reordering_v2.map(mapReorderRow),
    kpiSnapshots: dataByKey.dashboard_kpis_v2,
    salesDaily: dataByKey.sales_daily_v2,
    tenants: dataByKey.tenants_v2.map(mapTenantRow),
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
      tenants: dataByKey.tenants_v2.length,
      staff: dataByKey.staff_v2.length,
    },
  };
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
    unit_cost_inr: toNumber(payload.unit_cost_inr, 0),
    mrp_inr: toNumber(payload.mrp_inr, 0),
    selling_price_inr: toNumber(payload.selling_price_inr, 0),
    qty_on_hand: toNumber(payload.qty_on_hand, 0),
    qty_available: toNumber(payload.qty_available, toNumber(payload.qty_on_hand, 0)),
    reorder_point: toNumber(payload.reorder_point, 10),
    safety_stock: toNumber(payload.safety_stock, 10),
    stock_status: payload.stock_status || 'Healthy',
    updated_at: new Date().toISOString(),
  };

  const data = await runQuery(
    'create SKU',
    client.from('inventory_v2').insert(row).select('*').single()
  );
  await logAuditEvent('inventory', 'create_sku', { mall_id: mallId, sku_id: row.sku_id });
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
  return true;
}

export async function bulkRestockSkus(mallId, items) {
  assertRolePermission('inventory.bulk_restock', 'bulk restock inventory');
  const client = requireSupabase();
  return runQuery(
    'bulk restock RPC',
    client.rpc('bulk_restock_inventory', { p_mall_id: mallId, p_items: items })
  );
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
  return (data || []).map(mapReorderRow);
}

export async function updatePOStatus(mallId, reorderId, nextStatus, extraFields = {}) {
  const requiredPerm = nextStatus === 'Shipped' ? 'po.ship_deliver' : 'po.approve_reject';
  assertRolePermission(requiredPerm, `set purchase order status to ${nextStatus}`);

  const client = requireSupabase();
  const patch = {
    po_status: nextStatus,
    ...extraFields,
    updated_at: new Date().toISOString(),
  };

  const data = await runQuery(
    `update PO status (${nextStatus})`,
    client
      .from('reordering_v2')
      .update(patch)
      .eq('mall_id', mallId)
      .eq('reorder_id', reorderId)
      .select('*')
      .single()
  );
  await logAuditEvent('reordering', `po_${String(nextStatus).toLowerCase()}`, {
    mall_id: mallId,
    reorder_id: reorderId,
  });
  return mapReorderRow(data);
}

export async function deliverPurchaseOrder(mallId, reorderId) {
  assertRolePermission('po.ship_deliver', 'mark purchase orders as delivered');
  const client = requireSupabase();
  return runQuery(
    'deliver purchase order RPC',
    client.rpc('deliver_purchase_order', { p_mall_id: mallId, p_reorder_id: reorderId })
  );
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
  return mapStaffRow(data);
}

export async function deleteStaff(id) {
  assertRolePermission('staff.manage', 'delete staff members');
  const client = requireSupabase();
  await runQuery('delete staff', client.from('staff_v2').delete().eq('id', id));
  await logAuditEvent('staff', 'delete_staff', { staff_id: id });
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
      mall_id: getSelectedMallLabel() || 'ALL',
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
    throw new Error(formatSupabaseError(error, 'fetching audit logs'));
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
      const qtyAvail = Math.max(0, toNumber(r.qty_available ?? r.stock, 0));
      const qtyHand = Math.max(0, toNumber(r.qty_on_hand, qtyAvail));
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
        unit_cost_inr: toNumber(r.unit_cost_inr, 0),
        mrp_inr: toNumber(r.mrp_inr, 0),
        selling_price_inr: toNumber(r.selling_price_inr ?? r.mrp_inr, 0),
        qty_on_hand: Math.round(qtyHand),
        qty_reserved: Math.round(toNumber(r.qty_reserved, 0)),
        qty_available: Math.round(qtyAvail),
        qty_in_transit: Math.round(toNumber(r.qty_in_transit, 0)),
        qty_damaged: Math.round(toNumber(r.qty_damaged, 0)),
        reorder_point: Math.round(toNumber(r.reorder_point ?? r.safety_stock, 10)),
        safety_stock: Math.round(toNumber(r.safety_stock ?? r.reorder_point, 10)),
        avg_daily_sales_units: toNumber(r.avg_daily_sales_units, 0),
        days_of_supply: toNumber(r.days_of_supply, 0),
        stock_status: cleanStr(r.stock_status) || 'Healthy',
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
    throw new Error(`Unsupported dataset "${dataset}". Choose one of: tenants, inventory, reordering, sales, or kpis.`);
  }

  const client = requireSupabase();
  const fallbackMall = activeMallScope(mallId);
  const rawRows = await parseSpreadsheetFile(file);
  const mappedRows = rawRows
    .map((r, idx) => spec.mapRow(r, fallbackMall, idx))
    .filter(Boolean);

  if (!mappedRows.length) {
    throw new Error(
      `No valid rows matched the ${spec.table} column format. Check required key columns for ${dataset}.`
    );
  }

  let upserted = 0;
  for (let i = 0; i < mappedRows.length; i += BATCH_UPSERT_SIZE) {
    const chunk = mappedRows.slice(i, i + BATCH_UPSERT_SIZE);
    await runQuery(
      `upload batch (${spec.table})`,
      client.from(spec.table).upsert(chunk, { onConflict: spec.onConflict })
    );
    upserted += chunk.length;
    if (typeof onProgress === 'function') {
      onProgress(Math.round((upserted / mappedRows.length) * 100), upserted, mappedRows.length);
    }
  }

  await logAuditEvent('importer', 'upload_dataset_csv', {
    dataset,
    table: spec.table,
    rows_upserted: upserted,
    filename: file.name,
  });

  await fetchMallBootstrap(MallState.selectedMall);
  return {
    table: spec.table,
    readCount: rawRows.length,
    upsertedCount: upserted,
    skippedCount: rawRows.length - mappedRows.length,
  };
}
