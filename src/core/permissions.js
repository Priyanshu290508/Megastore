/**
 * MEGASTORE — Role-Based Access Control (RBAC) Matrix
 * Directly reflects PROJECT.md Section 3 (Admin, Mall Manager, Staff).
 * Enforced in UI here and mirrored at database level via Supabase RLS in Phase 3.
 */

export const ROLES = {
  ADMIN: 'Admin',
  MALL_MANAGER: 'Mall Manager',
  STAFF: 'Staff',
};

const PERMISSION_MATRIX = {
  'view.core': [ROLES.ADMIN, ROLES.MALL_MANAGER, ROLES.STAFF],
  'inventory.create': [ROLES.ADMIN, ROLES.MALL_MANAGER],
  'inventory.edit': [ROLES.ADMIN, ROLES.MALL_MANAGER],
  'inventory.delete': [ROLES.ADMIN, ROLES.MALL_MANAGER],
  'inventory.restock_request': [ROLES.ADMIN, ROLES.MALL_MANAGER, ROLES.STAFF],
  'inventory.bulk_restock': [ROLES.ADMIN, ROLES.MALL_MANAGER],
  'sales.record': [ROLES.ADMIN, ROLES.MALL_MANAGER, ROLES.STAFF],
  'po.create': [ROLES.ADMIN, ROLES.MALL_MANAGER, ROLES.STAFF],
  'po.approve_reject': [ROLES.ADMIN, ROLES.MALL_MANAGER],
  'po.ship_deliver': [ROLES.ADMIN, ROLES.MALL_MANAGER],
  'tenants.manage': [ROLES.ADMIN, ROLES.MALL_MANAGER],
  'staff.manage': [ROLES.ADMIN, ROLES.MALL_MANAGER],
  'dataset.upload': [ROLES.ADMIN, ROLES.MALL_MANAGER],
  'reports.export': [ROLES.ADMIN, ROLES.MALL_MANAGER, ROLES.STAFF],
  'settings.global': [ROLES.ADMIN],
};

export function normalizeRole(role) {
  const r = String(role || '').trim().toLowerCase();
  if (r === 'admin') return ROLES.ADMIN;
  if (r === 'mall manager' || r === 'mall_manager' || r === 'manager') return ROLES.MALL_MANAGER;
  if (r === 'staff') return ROLES.STAFF;
  return ROLES.STAFF;
}

export function can(role, permission) {
  const normalized = normalizeRole(role);
  const allowed = PERMISSION_MATRIX[permission];
  if (!allowed) return false;
  return allowed.includes(normalized);
}

export function getRoleSummary(role) {
  const normalized = normalizeRole(role);
  return Object.keys(PERMISSION_MATRIX).map((perm) => ({
    permission: perm,
    allowed: PERMISSION_MATRIX[perm].includes(normalized),
  }));
}
