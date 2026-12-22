-- =============================================================================
-- Megastore — Script 5: Connected Module Flows (Views, FKs, Atomic RPCs, Realtime)
-- Non-destructive migration: zero DROP, TRUNCATE, or DELETE statements.
-- Safe for existing tables, rows, constraints, and historical snapshots.
-- =============================================================================

-- =============================================================================
-- 1. Schema Extensions: Tenant Soft-Deactivation & Sales Line Items Table
-- =============================================================================

ALTER TABLE public.tenants_v2 ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.tenants_v2 ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.sales_items_v2 (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL,
  mall_id TEXT NOT NULL,
  store_id TEXT NOT NULL,
  inventory_id TEXT,
  sku_id TEXT NOT NULL,
  product_name TEXT,
  qty INTEGER NOT NULL,
  unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
  discount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  line_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
  payment_method TEXT,
  is_return BOOLEAN NOT NULL DEFAULT FALSE,
  recorded_by UUID REFERENCES auth.users (id) ON UPDATE CASCADE,
  sold_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sales_items_v2_mall_store_date
  ON public.sales_items_v2 (mall_id, store_id, sold_at DESC);

CREATE INDEX IF NOT EXISTS idx_sales_items_v2_sale_id
  ON public.sales_items_v2 (sale_id);

-- Ensure sales_daily_v2 supports quick store/date aggregation on (mall_id, store_id, report_date)
CREATE INDEX IF NOT EXISTS idx_sales_daily_v2_store_date
  ON public.sales_daily_v2 (mall_id, store_id, report_date DESC);

-- Ensure returns_refunds_inr exists safely if an older CSV created table differently
ALTER TABLE public.sales_daily_v2 ADD COLUMN IF NOT EXISTS returns_refunds_inr NUMERIC(14, 2);

-- Safe Foreign Keys referencing tenants_v2(mall_id, store_id)
-- Added only when all existing rows match so existing data is never broken.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_inventory_v2_tenant') THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.inventory_v2 i
      LEFT JOIN public.tenants_v2 t ON t.mall_id = i.mall_id AND t.store_id = i.store_id
      WHERE t.store_id IS NULL
    ) THEN
      ALTER TABLE public.inventory_v2
        ADD CONSTRAINT fk_inventory_v2_tenant
        FOREIGN KEY (mall_id, store_id)
        REFERENCES public.tenants_v2 (mall_id, store_id)
        ON UPDATE CASCADE ON DELETE RESTRICT;
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sales_daily_v2_tenant') THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.sales_daily_v2 s
      LEFT JOIN public.tenants_v2 t ON t.mall_id = s.mall_id AND t.store_id = s.store_id
      WHERE s.store_id IS NOT NULL AND t.store_id IS NULL
    ) THEN
      ALTER TABLE public.sales_daily_v2
        ADD CONSTRAINT fk_sales_daily_v2_tenant
        FOREIGN KEY (mall_id, store_id)
        REFERENCES public.tenants_v2 (mall_id, store_id)
        ON UPDATE CASCADE ON DELETE RESTRICT;
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_sales_items_v2_tenant') THEN
    ALTER TABLE public.sales_items_v2
      ADD CONSTRAINT fk_sales_items_v2_tenant
      FOREIGN KEY (mall_id, store_id)
      REFERENCES public.tenants_v2 (mall_id, store_id)
      ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
END $$;

-- RLS + Privileges on sales_items_v2
ALTER TABLE public.sales_items_v2 ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'sales_items_v2' AND policyname = 'sales_items_v2_select_auth'
  ) THEN
    CREATE POLICY "sales_items_v2_select_auth" ON public.sales_items_v2
      FOR SELECT TO authenticated USING (TRUE);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'sales_items_v2' AND policyname = 'sales_items_v2_insert_auth'
  ) THEN
    CREATE POLICY "sales_items_v2_insert_auth" ON public.sales_items_v2
      FOR INSERT TO authenticated
      WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager', 'Staff'));
  END IF;
END $$;

GRANT SELECT, INSERT ON public.sales_items_v2 TO authenticated;


-- =============================================================================
-- 2. Single-Source Stock Status Function & Canonical Database Views
-- =============================================================================

CREATE OR REPLACE FUNCTION public.compute_stock_status_label(
  p_qty_available INTEGER,
  p_reorder_point INTEGER,
  p_expiry_date DATE
)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN COALESCE(p_qty_available, 0) < 0 THEN 'Negative Stock'
    WHEN p_expiry_date IS NOT NULL AND p_expiry_date < CURRENT_DATE THEN 'Expired'
    WHEN p_expiry_date IS NOT NULL AND p_expiry_date <= (CURRENT_DATE + 30) THEN 'Expiring Soon'
    WHEN COALESCE(p_qty_available, 0) = 0 THEN 'Out of Stock'
    WHEN COALESCE(p_qty_available, 0) < (COALESCE(p_reorder_point, 10) * 0.5) THEN 'Critical'
    WHEN COALESCE(p_qty_available, 0) <= COALESCE(p_reorder_point, 10) THEN 'Low Buffer'
    ELSE 'Healthy'
  END;
$$;

-- Canonical PO status normalizer across live & imported legacy strings
CREATE OR REPLACE FUNCTION public.normalize_po_status_label(
  p_po_status TEXT,
  p_rejected_reason TEXT DEFAULT NULL
)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN LOWER(COALESCE(p_po_status, '')) LIKE '%reject%'
      OR LOWER(COALESCE(p_po_status, '')) LIKE '%cancel%'
      OR NULLIF(TRIM(COALESCE(p_rejected_reason, '')), '') IS NOT NULL THEN 'Rejected'
    WHEN LOWER(COALESCE(p_po_status, '')) LIKE '%deliver%'
      OR LOWER(COALESCE(p_po_status, '')) LIKE '%fulfilled%'
      OR LOWER(COALESCE(p_po_status, '')) LIKE '%partially received%' THEN 'Delivered'
    WHEN LOWER(COALESCE(p_po_status, '')) LIKE '%ship%'
      OR LOWER(COALESCE(p_po_status, '')) LIKE '%transit%' THEN 'Shipped'
    WHEN LOWER(COALESCE(p_po_status, '')) LIKE '%pending%'
      OR LOWER(COALESCE(p_po_status, '')) LIKE '%awaiting%' THEN 'Pending'
    WHEN LOWER(COALESCE(p_po_status, '')) LIKE '%approved%'
      OR LOWER(COALESCE(p_po_status, '')) LIKE '%delayed%' THEN 'Approved'
    ELSE 'Pending'
  END;
$$;

-- View 1: v_inventory_status (Single source of truth for SKU health & open PO state)
CREATE OR REPLACE VIEW public.v_inventory_status
WITH (security_invoker = true) AS
SELECT
  i.*,
  public.compute_stock_status_label(i.qty_available, i.reorder_point, i.expiry_date) AS computed_status,
  (
    COALESCE(i.qty_available, 0) <= COALESCE(i.reorder_point, 10)
    OR (i.expiry_date IS NOT NULL AND i.expiry_date <= (CURRENT_DATE + 30))
  ) AS is_low_stock,
  (
    COALESCE(i.qty_available, 0) < (COALESCE(i.reorder_point, 10) * 0.5)
    OR COALESCE(i.qty_available, 0) <= 0
    OR (i.expiry_date IS NOT NULL AND i.expiry_date < CURRENT_DATE)
  ) AS is_critical_or_out,
  open_po.reorder_id AS open_po_id,
  open_po.po_number AS open_po_number,
  open_po.norm_status AS open_po_status,
  open_po.ordered_qty AS open_po_qty,
  (open_po.reorder_id IS NOT NULL) AS has_open_po
FROM public.inventory_v2 i
LEFT JOIN LATERAL (
  SELECT
    r.reorder_id,
    r.po_number,
    public.normalize_po_status_label(r.po_status, r.rejected_reason) AS norm_status,
    r.ordered_qty
  FROM public.reordering_v2 r
  WHERE r.mall_id = i.mall_id
    AND r.sku_id = i.sku_id
    AND (r.store_id IS NULL OR r.store_id = i.store_id)
    AND COALESCE(r.archived, FALSE) = FALSE
    AND public.normalize_po_status_label(r.po_status, r.rejected_reason) IN ('Pending', 'Approved', 'Shipped')
  ORDER BY r.created_date DESC, r.updated_at DESC
  LIMIT 1
) open_po ON TRUE;

-- View 2: v_reorder_suggestions (Live suggestions + PO in progress indicator)
CREATE OR REPLACE VIEW public.v_reorder_suggestions
WITH (security_invoker = true) AS
SELECT
  v.mall_id,
  v.inventory_id,
  v.store_id,
  COALESCE(t.store_name, v.store_name, v.store_id) AS store_name,
  v.sku_id,
  v.product_name,
  v.category,
  v.supplier_id,
  COALESCE(last_po.supplier_name, 'Megastore Consolidated Supply') AS supplier_name,
  COALESCE(last_po.supplier_lead_time_days, 3) AS lead_time_days,
  v.qty_on_hand,
  v.qty_available,
  COALESCE(v.reorder_point, 10) AS reorder_point,
  GREATEST(1, (COALESCE(v.reorder_point, 10) * 3) - COALESCE(v.qty_on_hand, 0)) AS suggested_qty,
  COALESCE(v.unit_cost_inr, v.selling_price_inr, v.mrp_inr, 0) AS unit_cost_inr,
  GREATEST(1, (COALESCE(v.reorder_point, 10) * 3) - COALESCE(v.qty_on_hand, 0))
    * COALESCE(v.unit_cost_inr, v.selling_price_inr, v.mrp_inr, 0) AS estimated_value_inr,
  v.computed_status,
  v.expiry_date,
  v.has_open_po,
  v.open_po_id,
  v.open_po_number,
  v.open_po_status,
  v.open_po_qty,
  CASE WHEN v.has_open_po THEN 'PO in progress' ELSE 'Ready to reorder' END AS suggestion_state
FROM public.v_inventory_status v
LEFT JOIN public.tenants_v2 t
  ON t.mall_id = v.mall_id AND t.store_id = v.store_id
LEFT JOIN LATERAL (
  SELECT r.supplier_name, r.supplier_lead_time_days
  FROM public.reordering_v2 r
  WHERE r.mall_id = v.mall_id AND r.sku_id = v.sku_id
  ORDER BY r.created_date DESC
  LIMIT 1
) last_po ON TRUE
WHERE COALESCE(v.qty_available, 0) <= COALESCE(v.reorder_point, 10)
  AND COALESCE(t.is_active, TRUE) = TRUE;

-- View 3: v_store_summary (Tenants <-> Inventory <-> Sales <-> Reordering live rollup)
CREATE OR REPLACE VIEW public.v_store_summary
WITH (security_invoker = true) AS
SELECT
  t.*,
  COALESCE(inv.sku_count, 0)::INTEGER AS sku_count,
  COALESCE(inv.units_in_stock, 0)::INTEGER AS units_in_stock,
  COALESCE(inv.low_stock_sku_count, 0)::INTEGER AS low_stock_sku_count,
  COALESCE(inv.out_of_stock_sku_count, 0)::INTEGER AS out_of_stock_sku_count,
  COALESCE(inv.healthy_sku_count, 0)::INTEGER AS healthy_sku_count,
  CASE
    WHEN COALESCE(inv.sku_count, 0) > 0
      THEN ROUND((inv.healthy_sku_count::NUMERIC / inv.sku_count::NUMERIC) * 100, 1)
    ELSE 100.0
  END AS live_stock_health_pct,
  COALESCE(sls.sales_today_inr, 0)::NUMERIC(14, 2) AS sales_today_inr,
  COALESCE(sls.sales_7d_inr, 0)::NUMERIC(14, 2) AS sales_7d_inr,
  COALESCE(sls.sales_mtd_inr, 0)::NUMERIC(14, 2) AS sales_mtd_inr,
  COALESCE(sls.units_sold_today, 0)::INTEGER AS units_sold_today,
  COALESCE(sls.units_sold_7d, 0)::INTEGER AS units_sold_7d,
  COALESCE(pos.open_po_count, 0)::INTEGER AS open_po_count,
  COALESCE(pos.open_po_value_inr, 0)::NUMERIC(14, 2) AS open_po_value_inr
FROM public.tenants_v2 t
LEFT JOIN LATERAL (
  SELECT
    COUNT(*)::INTEGER AS sku_count,
    COALESCE(SUM(GREATEST(0, COALESCE(v.qty_available, 0))), 0)::INTEGER AS units_in_stock,
    COUNT(*) FILTER (WHERE v.is_low_stock)::INTEGER AS low_stock_sku_count,
    COUNT(*) FILTER (WHERE COALESCE(v.qty_available, 0) <= 0)::INTEGER AS out_of_stock_sku_count,
    COUNT(*) FILTER (WHERE v.computed_status = 'Healthy')::INTEGER AS healthy_sku_count
  FROM public.v_inventory_status v
  WHERE v.mall_id = t.mall_id AND v.store_id = t.store_id
) inv ON TRUE
LEFT JOIN LATERAL (
  SELECT
    COALESCE(SUM(COALESCE(s.gross_sales_inr, 0)) FILTER (WHERE s.report_date = CURRENT_DATE), 0) AS sales_today_inr,
    COALESCE(SUM(COALESCE(s.gross_sales_inr, 0)) FILTER (WHERE s.report_date >= CURRENT_DATE - 6), 0) AS sales_7d_inr,
    COALESCE(SUM(COALESCE(s.gross_sales_inr, 0)) FILTER (WHERE DATE_TRUNC('month', s.report_date) = DATE_TRUNC('month', CURRENT_DATE)), 0) AS sales_mtd_inr,
    COALESCE(SUM(COALESCE(s.units_sold, 0)) FILTER (WHERE s.report_date = CURRENT_DATE), 0) AS units_sold_today,
    COALESCE(SUM(COALESCE(s.units_sold, 0)) FILTER (WHERE s.report_date >= CURRENT_DATE - 6), 0) AS units_sold_7d
  FROM public.sales_daily_v2 s
  WHERE s.mall_id = t.mall_id
    AND s.store_id = t.store_id
    AND LOWER(COALESCE(s.submission_status, 'submitted')) <> 'missing'
) sls ON TRUE
LEFT JOIN LATERAL (
  SELECT
    COUNT(*)::INTEGER AS open_po_count,
    COALESCE(SUM(COALESCE(r.total_po_value_inr, r.subtotal_inr, 0)), 0) AS open_po_value_inr
  FROM public.reordering_v2 r
  WHERE r.mall_id = t.mall_id
    AND r.store_id = t.store_id
    AND COALESCE(r.archived, FALSE) = FALSE
    AND public.normalize_po_status_label(r.po_status, r.rejected_reason) IN ('Pending', 'Approved', 'Shipped')
) pos ON TRUE;

-- View 4: v_dashboard_kpis (Live unified operations KPIs per mall)
CREATE OR REPLACE VIEW public.v_dashboard_kpis
WITH (security_invoker = true) AS
SELECT
  m.mall_id,
  COALESCE(inv.total_skus, 0)::INTEGER AS total_skus,
  COALESCE(inv.out_of_stock_count, 0)::INTEGER AS out_of_stock_count,
  COALESCE(inv.critical_low_count, 0)::INTEGER AS critical_low_count,
  COALESCE(inv.low_stock_count, 0)::INTEGER AS low_stock_count,
  COALESCE(po.pending_po_count, 0)::INTEGER AS pending_po_count,
  COALESCE(po.pending_po_value_inr, 0)::NUMERIC(14, 2) AS pending_po_value_inr,
  COALESCE(po.open_po_count, 0)::INTEGER AS open_po_count,
  COALESCE(sls.mtd_revenue_inr, 0)::NUMERIC(14, 2) AS mtd_revenue_inr,
  COALESCE(sls.sales_today_inr, 0)::NUMERIC(14, 2) AS sales_today_inr,
  COALESCE(sls.sales_7d_inr, 0)::NUMERIC(14, 2) AS sales_7d_inr,
  COALESCE(sls.mtd_units_sold, 0)::INTEGER AS mtd_units_sold,
  COALESCE(ten.total_stores, 0)::INTEGER AS total_stores,
  COALESCE(ten.active_pos_stores, 0)::INTEGER AS active_pos_stores,
  COALESCE(ten.overdue_rent_count, 0)::INTEGER AS overdue_rent_count,
  COALESCE(ten.overdue_rent_inr, 0)::NUMERIC(14, 2) AS overdue_rent_inr,
  COALESCE(stf.staff_on_duty, 0)::INTEGER AS staff_on_duty,
  COALESCE(stf.staff_total, 0)::INTEGER AS staff_total,
  COALESCE(inv.negative_stock_count, 0)::INTEGER AS negative_stock_count,
  COALESCE(inv.expired_count, 0)::INTEGER AS expired_count,
  COALESCE(inv.expiring_soon_count, 0)::INTEGER AS expiring_soon_count,
  COALESCE(inv.critical_only_count, 0)::INTEGER AS critical_only_count,
  COALESCE(inv.low_buffer_count, 0)::INTEGER AS low_buffer_count,
  COALESCE(inv.healthy_count, 0)::INTEGER AS healthy_count,
  COALESCE(inv.reorder_needed_count, 0)::INTEGER AS reorder_needed_count
FROM (
  SELECT DISTINCT mall_id FROM public.tenants_v2
  UNION
  SELECT DISTINCT mall_id FROM public.inventory_v2
  UNION
  SELECT DISTINCT mall_id FROM public.reordering_v2
  UNION
  SELECT DISTINCT mall_id FROM public.sales_daily_v2
  UNION
  SELECT DISTINCT mall_id FROM public.staff_v2
) m
LEFT JOIN LATERAL (
  SELECT
    COUNT(*)::INTEGER AS total_skus,
    COUNT(*) FILTER (WHERE v.computed_status IN ('Out of Stock', 'Negative Stock'))::INTEGER AS out_of_stock_count,
    COUNT(*) FILTER (WHERE v.is_critical_or_out)::INTEGER AS critical_low_count,
    COUNT(*) FILTER (WHERE v.computed_status <> 'Healthy')::INTEGER AS low_stock_count,
    COUNT(*) FILTER (WHERE v.computed_status = 'Negative Stock')::INTEGER AS negative_stock_count,
    COUNT(*) FILTER (WHERE v.computed_status = 'Expired')::INTEGER AS expired_count,
    COUNT(*) FILTER (WHERE v.computed_status = 'Expiring Soon')::INTEGER AS expiring_soon_count,
    COUNT(*) FILTER (WHERE v.computed_status = 'Critical')::INTEGER AS critical_only_count,
    COUNT(*) FILTER (WHERE v.computed_status = 'Low Buffer')::INTEGER AS low_buffer_count,
    COUNT(*) FILTER (WHERE v.computed_status = 'Healthy')::INTEGER AS healthy_count,
    COUNT(*) FILTER (WHERE COALESCE(v.qty_available, 0) <= COALESCE(v.reorder_point, 10))::INTEGER AS reorder_needed_count
  FROM public.v_inventory_status v
  WHERE v.mall_id = m.mall_id
) inv ON TRUE
LEFT JOIN LATERAL (
  SELECT
    COUNT(*) FILTER (WHERE public.normalize_po_status_label(r.po_status, r.rejected_reason) = 'Pending')::INTEGER AS pending_po_count,
    COALESCE(SUM(COALESCE(r.total_po_value_inr, r.subtotal_inr, 0)) FILTER (WHERE public.normalize_po_status_label(r.po_status, r.rejected_reason) = 'Pending'), 0) AS pending_po_value_inr,
    COUNT(*) FILTER (WHERE public.normalize_po_status_label(r.po_status, r.rejected_reason) IN ('Pending', 'Approved', 'Shipped'))::INTEGER AS open_po_count
  FROM public.reordering_v2 r
  WHERE r.mall_id = m.mall_id AND COALESCE(r.archived, FALSE) = FALSE
) po ON TRUE
LEFT JOIN LATERAL (
  SELECT
    COALESCE(SUM(COALESCE(s.gross_sales_inr, 0)) FILTER (WHERE DATE_TRUNC('month', s.report_date) = DATE_TRUNC('month', CURRENT_DATE)), 0) AS mtd_revenue_inr,
    COALESCE(SUM(COALESCE(s.gross_sales_inr, 0)) FILTER (WHERE s.report_date = CURRENT_DATE), 0) AS sales_today_inr,
    COALESCE(SUM(COALESCE(s.gross_sales_inr, 0)) FILTER (WHERE s.report_date >= CURRENT_DATE - 6), 0) AS sales_7d_inr,
    COALESCE(SUM(COALESCE(s.units_sold, 0)) FILTER (WHERE DATE_TRUNC('month', s.report_date) = DATE_TRUNC('month', CURRENT_DATE)), 0) AS mtd_units_sold
  FROM public.sales_daily_v2 s
  WHERE s.mall_id = m.mall_id AND LOWER(COALESCE(s.submission_status, 'submitted')) <> 'missing'
) sls ON TRUE
LEFT JOIN LATERAL (
  SELECT
    COUNT(*) FILTER (WHERE COALESCE(t.is_active, TRUE) = TRUE)::INTEGER AS total_stores,
    COUNT(*) FILTER (WHERE COALESCE(t.is_active, TRUE) = TRUE AND LOWER(COALESCE(t.pos_status, '')) = 'online')::INTEGER AS active_pos_stores,
    COUNT(*) FILTER (WHERE LOWER(COALESCE(t.rent_payment_status, '')) LIKE '%overdue%')::INTEGER AS overdue_rent_count,
    COALESCE(SUM(COALESCE(t.current_ar_overdue_inr, 0)) FILTER (WHERE LOWER(COALESCE(t.rent_payment_status, '')) LIKE '%overdue%'), 0) AS overdue_rent_inr
  FROM public.tenants_v2 t
  WHERE t.mall_id = m.mall_id
) ten ON TRUE
LEFT JOIN LATERAL (
  SELECT
    COUNT(*) FILTER (WHERE sf.shift_status = 'On Duty')::INTEGER AS staff_on_duty,
    COUNT(*)::INTEGER AS staff_total
  FROM public.staff_v2 sf
  WHERE sf.mall_id = m.mall_id
) stf ON TRUE;

GRANT SELECT ON public.v_inventory_status TO authenticated;
GRANT SELECT ON public.v_reorder_suggestions TO authenticated;
GRANT SELECT ON public.v_store_summary TO authenticated;
GRANT SELECT ON public.v_dashboard_kpis TO authenticated;


-- =============================================================================
-- 3. Snapshot Refresher & Atomic Operational RPCs (Locked, Idempotent, Audited)
-- Safe guard: if Script 6 (has_mall_access) is already installed, keep its
-- mall-scoped RPC definitions intact instead of overwriting them without mall checks.
-- =============================================================================

DO $m05_rpcs$
BEGIN
  IF to_regprocedure('public.has_mall_access(text)') IS NULL THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.refresh_dashboard_kpis_snapshot(
        p_mall_id TEXT DEFAULT NULL,
        p_snapshot_date DATE DEFAULT CURRENT_DATE
      )
      RETURNS JSONB
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public
      AS $body$
DECLARE
  v_upserted INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required to refresh KPI snapshots'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.dashboard_kpis_v2 (
    snapshot_date, mall_id, mall_name, period_type, store_id, store_name,
    floor, brand_category, unit_status, mtd_net_sales_inr,
    monthly_mg_rent_inr, ar_overdue_inr, inventory_health_score, stockout_risk_skus
  )
  SELECT
    p_snapshot_date,
    s.mall_id,
    s.mall_name,
    'daily',
    s.store_id,
    s.store_name,
    s.floor,
    s.brand_category,
    s.unit_status,
    s.sales_mtd_inr,
    COALESCE(s.monthly_mg_rent_inr, 0),
    COALESCE(s.current_ar_overdue_inr, 0),
    s.live_stock_health_pct,
    s.low_stock_sku_count
  FROM public.v_store_summary s
  WHERE p_mall_id IS NULL OR p_mall_id = 'ALL' OR s.mall_id = p_mall_id
  ON CONFLICT (snapshot_date, mall_id, store_id) DO UPDATE SET
    store_name = EXCLUDED.store_name,
    unit_status = EXCLUDED.unit_status,
    mtd_net_sales_inr = EXCLUDED.mtd_net_sales_inr,
    ar_overdue_inr = EXCLUDED.ar_overdue_inr,
    inventory_health_score = EXCLUDED.inventory_health_score,
    stockout_risk_skus = EXCLUDED.stockout_risk_skus;

  GET DIAGNOSTICS v_upserted = ROW_COUNT;

  RETURN jsonb_build_object(
    'snapshot_date', p_snapshot_date,
    'stores_refreshed', v_upserted
  );
END;
$body$;

-- Hardened, idempotent deliver_purchase_order RPC (double-click safe + row lock)
CREATE OR REPLACE FUNCTION public.deliver_purchase_order(
  p_mall_id TEXT,
  p_reorder_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $body$
DECLARE
  v_role TEXT := public.current_user_role();
  v_po RECORD;
  v_norm_status TEXT;
  v_add_qty INTEGER;
  v_delay INTEGER := 0;
  v_inv_updated INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL OR v_role NOT IN ('Admin', 'Mall Manager') THEN
    RAISE EXCEPTION 'Permission denied: only Admin or Mall Manager may mark POs delivered'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_po
  FROM public.reordering_v2
  WHERE mall_id = p_mall_id
    AND reorder_id = p_reorder_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase order % not found for mall %', p_reorder_id, p_mall_id
      USING ERRCODE = 'P0002';
  END IF;

  v_norm_status := public.normalize_po_status_label(v_po.po_status, v_po.rejected_reason);

  -- Idempotent guard if delivery button was double-clicked
  IF v_norm_status = 'Delivered' THEN
    RETURN jsonb_build_object(
      'reorder_id', p_reorder_id,
      'status', 'Delivered',
      'already_delivered', TRUE,
      'added_qty', 0,
      'inventory_rows_updated', 0,
      'delay_days', COALESCE(v_po.delay_days, 0)
    );
  END IF;

  IF v_norm_status = 'Rejected' THEN
    RAISE EXCEPTION 'Cannot deliver a rejected purchase order (%).', p_reorder_id
      USING ERRCODE = 'P0001';
  END IF;

  IF v_norm_status NOT IN ('Approved', 'Shipped') THEN
    RAISE EXCEPTION 'Purchase order % must be Approved or Shipped before delivery (current: %).', p_reorder_id, v_norm_status
      USING ERRCODE = 'P0001';
  END IF;

  v_add_qty := GREATEST(0, COALESCE(NULLIF(v_po.received_qty, 0), v_po.ordered_qty, 0));

  IF v_po.expected_delivery_date IS NOT NULL THEN
    v_delay := GREATEST(0, (CURRENT_DATE - v_po.expected_delivery_date));
  END IF;

  UPDATE public.reordering_v2
  SET
    po_status = 'Delivered',
    actual_delivery_date = CURRENT_DATE,
    received_qty = v_add_qty,
    delay_days = v_delay,
    updated_at = NOW()
  WHERE mall_id = p_mall_id
    AND reorder_id = p_reorder_id;

  IF v_po.sku_id IS NOT NULL AND v_add_qty > 0 THEN
    -- Lock matching inventory rows before updating stock
    PERFORM 1 FROM public.inventory_v2
    WHERE mall_id = p_mall_id
      AND sku_id = v_po.sku_id
      AND (v_po.store_id IS NULL OR store_id = v_po.store_id)
    FOR UPDATE;

    UPDATE public.inventory_v2
    SET
      qty_on_hand = COALESCE(qty_on_hand, 0) + v_add_qty,
      qty_available = COALESCE(qty_available, 0) + v_add_qty,
      stock_status = public.compute_stock_status_label(
        COALESCE(qty_available, 0) + v_add_qty,
        reorder_point,
        expiry_date
      ),
      updated_at = NOW()
    WHERE mall_id = p_mall_id
      AND sku_id = v_po.sku_id
      AND (v_po.store_id IS NULL OR store_id = v_po.store_id);

    GET DIAGNOSTICS v_inv_updated = ROW_COUNT;
  END IF;

  INSERT INTO public.audit_logs (user_id, mall_id, category, action, details)
  VALUES (
    auth.uid(),
    p_mall_id,
    'reordering',
    'deliver_purchase_order',
    jsonb_build_object(
      'reorder_id', p_reorder_id,
      'po_number', v_po.po_number,
      'sku_id', v_po.sku_id,
      'store_id', v_po.store_id,
      'added_qty', v_add_qty,
      'inventory_rows_updated', v_inv_updated,
      'delay_days', v_delay
    )
  );

  PERFORM public.refresh_dashboard_kpis_snapshot(p_mall_id, CURRENT_DATE);

  RETURN jsonb_build_object(
    'reorder_id', p_reorder_id,
    'status', 'Delivered',
    'already_delivered', FALSE,
    'added_qty', v_add_qty,
    'inventory_rows_updated', v_inv_updated,
    'delay_days', v_delay
  );
END;
$body$;

-- Concurrent-safe PO transition RPC (Approve, Reject, Ship, Archive)
CREATE OR REPLACE FUNCTION public.transition_purchase_order(
  p_mall_id TEXT,
  p_reorder_id TEXT,
  p_action TEXT,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $body$
DECLARE
  v_role TEXT := public.current_user_role();
  v_po RECORD;
  v_curr TEXT;
  v_next TEXT;
  v_email TEXT;
BEGIN
  IF auth.uid() IS NULL OR v_role NOT IN ('Admin', 'Mall Manager') THEN
    RAISE EXCEPTION 'Permission denied: only Admin or Mall Manager can approve, reject, ship, or archive POs'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_po
  FROM public.reordering_v2
  WHERE mall_id = p_mall_id AND reorder_id = p_reorder_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase order % not found', p_reorder_id USING ERRCODE = 'P0002';
  END IF;

  v_curr := public.normalize_po_status_label(v_po.po_status, v_po.rejected_reason);
  SELECT email INTO v_email FROM public.profiles WHERE id = auth.uid();

  IF p_action = 'approve' THEN
    IF v_curr <> 'Pending' THEN
      RAISE EXCEPTION 'PO % cannot be approved because its status is already %', COALESCE(v_po.po_number, p_reorder_id), v_curr
        USING ERRCODE = 'P0001';
    END IF;
    v_next := 'Approved';
    UPDATE public.reordering_v2
    SET po_status = 'Approved', approved_by = COALESCE(v_email, 'Manager'), approved_at = NOW(), updated_at = NOW()
    WHERE mall_id = p_mall_id AND reorder_id = p_reorder_id;
  ELSIF p_action = 'reject' THEN
    IF v_curr <> 'Pending' THEN
      RAISE EXCEPTION 'PO % cannot be rejected because its status is already %', COALESCE(v_po.po_number, p_reorder_id), v_curr
        USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(TRIM(COALESCE(p_reason, '')), '') IS NULL THEN
      RAISE EXCEPTION 'A rejection reason is required' USING ERRCODE = '22023';
    END IF;
    v_next := 'Rejected';
    UPDATE public.reordering_v2
    SET po_status = 'Rejected', rejected_reason = TRIM(p_reason), rejected_at = NOW(), updated_at = NOW()
    WHERE mall_id = p_mall_id AND reorder_id = p_reorder_id;
  ELSIF p_action = 'ship' THEN
    IF v_curr <> 'Approved' THEN
      RAISE EXCEPTION 'PO % must be Approved before shipping (current: %)', COALESCE(v_po.po_number, p_reorder_id), v_curr
        USING ERRCODE = 'P0001';
    END IF;
    v_next := 'Shipped';
    UPDATE public.reordering_v2
    SET po_status = 'Shipped', shipped_at = NOW(), updated_at = NOW()
    WHERE mall_id = p_mall_id AND reorder_id = p_reorder_id;
  ELSIF p_action = 'archive' THEN
    v_next := v_curr;
    UPDATE public.reordering_v2
    SET archived = TRUE, updated_at = NOW()
    WHERE mall_id = p_mall_id AND reorder_id = p_reorder_id;
  ELSE
    RAISE EXCEPTION 'Unsupported PO action: %', p_action USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.audit_logs (user_id, mall_id, category, action, details)
  VALUES (
    auth.uid(),
    p_mall_id,
    'reordering',
    'po_' || p_action,
    jsonb_build_object('reorder_id', p_reorder_id, 'previous_status', v_curr, 'new_status', v_next)
  );

  RETURN jsonb_build_object('reorder_id', p_reorder_id, 'previous_status', v_curr, 'status', v_next);
END;
$body$;

-- Atomic POS Sale RPC (Checks store match, expiry, stock availability, updates daily + items)
CREATE OR REPLACE FUNCTION public.record_sale(
  p_mall_id TEXT,
  p_store_id TEXT,
  p_items JSONB,
  p_discount NUMERIC DEFAULT 0,
  p_payment TEXT DEFAULT 'Card'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $body$
DECLARE
  v_role TEXT := public.current_user_role();
  v_store RECORD;
  v_item JSONB;
  v_inv RECORD;
  v_qty INTEGER;
  v_unit_price NUMERIC(12, 2);
  v_line_disc NUMERIC(12, 2);
  v_line_gross NUMERIC(14, 2);
  v_total_gross NUMERIC(14, 2) := 0;
  v_total_disc NUMERIC(14, 2) := GREATEST(0, COALESCE(p_discount, 0));
  v_total_net NUMERIC(14, 2) := 0;
  v_total_units INTEGER := 0;
  v_sale_id TEXT := 'SALE-' || to_char(CLOCK_TIMESTAMP(), 'YYYYMMDDHH24MISSMS');
  v_today DATE := CURRENT_DATE;
  v_daily_id TEXT;
  v_idx INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL OR v_role NOT IN ('Admin', 'Mall Manager', 'Staff') THEN
    RAISE EXCEPTION 'Permission denied: signed-in Staff, Mall Manager, or Admin access required'
      USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'At least one sale item is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_store
  FROM public.tenants_v2
  WHERE mall_id = p_mall_id AND store_id = p_store_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Store % does not exist in %', p_store_id, p_mall_id USING ERRCODE = 'P0002';
  END IF;

  IF COALESCE(v_store.is_active, TRUE) = FALSE THEN
    RAISE EXCEPTION 'Store % (%) is deactivated and cannot record new sales', v_store.store_name, p_store_id
      USING ERRCODE = 'P0001';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_idx := v_idx + 1;
    v_qty := COALESCE((v_item ->> 'qty')::INTEGER, 0);
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Sale quantity must be at least 1' USING ERRCODE = '22023';
    END IF;

    -- Lock inventory row first to prevent race conditions across concurrent sales
    IF NULLIF(v_item ->> 'inventory_id', '') IS NOT NULL THEN
      SELECT * INTO v_inv
      FROM public.inventory_v2
      WHERE mall_id = p_mall_id AND inventory_id = (v_item ->> 'inventory_id')
      FOR UPDATE;
    ELSE
      SELECT * INTO v_inv
      FROM public.inventory_v2
      WHERE mall_id = p_mall_id AND store_id = p_store_id AND sku_id = (v_item ->> 'sku_id')
      ORDER BY updated_at DESC
      LIMIT 1
      FOR UPDATE;
    END IF;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'SKU % not found in %', COALESCE(v_item ->> 'sku_id', v_item ->> 'inventory_id'), p_mall_id
        USING ERRCODE = 'P0002';
    END IF;

    -- Edge case: Reject SKU belonging to a different tenant store
    IF v_inv.store_id <> p_store_id THEN
      RAISE EXCEPTION 'SKU % belongs to store %, not selected store %', v_inv.sku_id, v_inv.store_id, p_store_id
        USING ERRCODE = '22023';
    END IF;

    -- Edge case: Block expired SKUs from being sold
    IF v_inv.expiry_date IS NOT NULL AND v_inv.expiry_date < CURRENT_DATE THEN
      RAISE EXCEPTION 'Cannot sell expired SKU % (expired on %)', v_inv.sku_id, v_inv.expiry_date
        USING ERRCODE = 'P0001';
    END IF;

    -- Edge case: Check stock availability strictly (zero negative stock)
    IF COALESCE(v_inv.qty_available, 0) < v_qty THEN
      RAISE EXCEPTION 'Insufficient stock for % (%): only % available, requested %',
        v_inv.product_name, v_inv.sku_id, COALESCE(v_inv.qty_available, 0), v_qty
        USING ERRCODE = 'P0001';
    END IF;

    v_unit_price := COALESCE(
      NULLIF((v_item ->> 'unit_price')::NUMERIC, 0),
      v_inv.selling_price_inr,
      v_inv.mrp_inr,
      v_inv.unit_cost_inr,
      0
    );
    v_line_disc := GREATEST(0, COALESCE((v_item ->> 'discount')::NUMERIC, 0));
    v_line_gross := ROUND(v_unit_price * v_qty, 2);

    UPDATE public.inventory_v2
    SET
      qty_on_hand = COALESCE(qty_on_hand, 0) - v_qty,
      qty_available = COALESCE(qty_available, 0) - v_qty,
      stock_status = public.compute_stock_status_label(
        COALESCE(qty_available, 0) - v_qty,
        reorder_point,
        expiry_date
      ),
      updated_at = NOW()
    WHERE mall_id = p_mall_id AND inventory_id = v_inv.inventory_id;

    INSERT INTO public.sales_items_v2 (
      id, sale_id, mall_id, store_id, inventory_id, sku_id, product_name,
      qty, unit_price, discount, line_total, payment_method, is_return, recorded_by, sold_at
    ) VALUES (
      v_sale_id || '-' || v_idx,
      v_sale_id,
      p_mall_id,
      p_store_id,
      v_inv.inventory_id,
      v_inv.sku_id,
      v_inv.product_name,
      v_qty,
      v_unit_price,
      v_line_disc,
      GREATEST(0, v_line_gross - v_line_disc),
      COALESCE(NULLIF(TRIM(p_payment), ''), 'Card'),
      FALSE,
      auth.uid(),
      NOW()
    );

    v_total_gross := v_total_gross + v_line_gross;
    v_total_disc := v_total_disc + v_line_disc;
    v_total_units := v_total_units + v_qty;
  END LOOP;

  v_total_net := GREATEST(0, ROUND(v_total_gross - v_total_disc, 2));

  -- Lock & accumulate onto today's sales_daily_v2 row if one exists, else insert today's row
  SELECT sales_record_id INTO v_daily_id
  FROM public.sales_daily_v2
  WHERE mall_id = p_mall_id AND store_id = p_store_id AND report_date = v_today
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_daily_id IS NOT NULL THEN
    UPDATE public.sales_daily_v2
    SET
      store_name = COALESCE(store_name, v_store.store_name),
      submission_status = 'Submitted',
      gross_sales_inr = COALESCE(gross_sales_inr, 0) + v_total_gross,
      discounts_inr = COALESCE(discounts_inr, 0) + v_total_disc,
      taxable_net_sales_inr = COALESCE(taxable_net_sales_inr, 0) + v_total_net,
      total_net_collected_inr = COALESCE(total_net_collected_inr, 0) + v_total_net,
      total_transactions = COALESCE(total_transactions, 0) + 1,
      units_sold = COALESCE(units_sold, 0) + v_total_units
    WHERE mall_id = p_mall_id AND sales_record_id = v_daily_id;
  ELSE
    v_daily_id := p_store_id || '_' || to_char(v_today, 'YYYY-MM-DD');
    INSERT INTO public.sales_daily_v2 (
      mall_id, sales_record_id, store_id, store_name, report_date, submission_status,
      gross_sales_inr, discounts_inr, returns_refunds_inr, taxable_net_sales_inr,
      total_net_collected_inr, total_transactions, units_sold
    ) VALUES (
      p_mall_id, v_daily_id, p_store_id, v_store.store_name, v_today, 'Submitted',
      v_total_gross, v_total_disc, 0, v_total_net, v_total_net, 1, v_total_units
    )
    ON CONFLICT (mall_id, sales_record_id) DO UPDATE SET
      gross_sales_inr = COALESCE(sales_daily_v2.gross_sales_inr, 0) + EXCLUDED.gross_sales_inr,
      discounts_inr = COALESCE(sales_daily_v2.discounts_inr, 0) + EXCLUDED.discounts_inr,
      taxable_net_sales_inr = COALESCE(sales_daily_v2.taxable_net_sales_inr, 0) + EXCLUDED.taxable_net_sales_inr,
      total_net_collected_inr = COALESCE(sales_daily_v2.total_net_collected_inr, 0) + EXCLUDED.total_net_collected_inr,
      total_transactions = COALESCE(sales_daily_v2.total_transactions, 0) + 1,
      units_sold = COALESCE(sales_daily_v2.units_sold, 0) + EXCLUDED.units_sold;
  END IF;

  INSERT INTO public.audit_logs (user_id, mall_id, category, action, details)
  VALUES (
    auth.uid(),
    p_mall_id,
    'sales',
    'record_sale',
    jsonb_build_object(
      'sale_id', v_sale_id,
      'store_id', p_store_id,
      'units_sold', v_total_units,
      'gross_sales_inr', v_total_gross,
      'discount_inr', v_total_disc,
      'net_sales_inr', v_total_net,
      'payment', p_payment
    )
  );

  PERFORM public.refresh_dashboard_kpis_snapshot(p_mall_id, v_today);

  RETURN jsonb_build_object(
    'sale_id', v_sale_id,
    'mall_id', p_mall_id,
    'store_id', p_store_id,
    'units_sold', v_total_units,
    'gross_sales_inr', v_total_gross,
    'net_sales_inr', v_total_net
  );
END;
$body$;

-- Atomic Return RPC (Restores inventory stock & adds to returns_refunds_inr)
CREATE OR REPLACE FUNCTION public.record_return(
  p_mall_id TEXT,
  p_store_id TEXT,
  p_items JSONB,
  p_reason TEXT DEFAULT 'Customer return'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $body$
DECLARE
  v_role TEXT := public.current_user_role();
  v_store RECORD;
  v_item JSONB;
  v_inv RECORD;
  v_qty INTEGER;
  v_unit_price NUMERIC(12, 2);
  v_line_refund NUMERIC(14, 2);
  v_total_refund NUMERIC(14, 2) := 0;
  v_total_units INTEGER := 0;
  v_return_id TEXT := 'RET-' || to_char(CLOCK_TIMESTAMP(), 'YYYYMMDDHH24MISSMS');
  v_today DATE := CURRENT_DATE;
  v_daily_id TEXT;
  v_idx INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL OR v_role NOT IN ('Admin', 'Mall Manager', 'Staff') THEN
    RAISE EXCEPTION 'Permission denied: signed-in access required' USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'At least one return item is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_store FROM public.tenants_v2 WHERE mall_id = p_mall_id AND store_id = p_store_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Store % not found in %', p_store_id, p_mall_id USING ERRCODE = 'P0002';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_idx := v_idx + 1;
    v_qty := COALESCE((v_item ->> 'qty')::INTEGER, 0);
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Return quantity must be at least 1' USING ERRCODE = '22023';
    END IF;

    IF NULLIF(v_item ->> 'inventory_id', '') IS NOT NULL THEN
      SELECT * INTO v_inv FROM public.inventory_v2
      WHERE mall_id = p_mall_id AND inventory_id = (v_item ->> 'inventory_id')
      FOR UPDATE;
    ELSE
      SELECT * INTO v_inv FROM public.inventory_v2
      WHERE mall_id = p_mall_id AND store_id = p_store_id AND sku_id = (v_item ->> 'sku_id')
      ORDER BY updated_at DESC LIMIT 1
      FOR UPDATE;
    END IF;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'SKU % not found', COALESCE(v_item ->> 'sku_id', v_item ->> 'inventory_id')
        USING ERRCODE = 'P0002';
    END IF;

    IF v_inv.store_id <> p_store_id THEN
      RAISE EXCEPTION 'SKU % belongs to store %, not %', v_inv.sku_id, v_inv.store_id, p_store_id
        USING ERRCODE = '22023';
    END IF;

    v_unit_price := COALESCE(
      NULLIF((v_item ->> 'unit_price')::NUMERIC, 0),
      v_inv.selling_price_inr,
      v_inv.mrp_inr,
      v_inv.unit_cost_inr,
      0
    );
    v_line_refund := ROUND(v_unit_price * v_qty, 2);

    UPDATE public.inventory_v2
    SET
      qty_on_hand = COALESCE(qty_on_hand, 0) + v_qty,
      qty_available = COALESCE(qty_available, 0) + v_qty,
      stock_status = public.compute_stock_status_label(
        COALESCE(qty_available, 0) + v_qty,
        reorder_point,
        expiry_date
      ),
      updated_at = NOW()
    WHERE mall_id = p_mall_id AND inventory_id = v_inv.inventory_id;

    INSERT INTO public.sales_items_v2 (
      id, sale_id, mall_id, store_id, inventory_id, sku_id, product_name,
      qty, unit_price, discount, line_total, payment_method, is_return, recorded_by, sold_at
    ) VALUES (
      v_return_id || '-' || v_idx,
      v_return_id,
      p_mall_id,
      p_store_id,
      v_inv.inventory_id,
      v_inv.sku_id,
      v_inv.product_name,
      -v_qty,
      v_unit_price,
      0,
      -v_line_refund,
      COALESCE(NULLIF(TRIM(p_reason), ''), 'Customer Return'),
      TRUE,
      auth.uid(),
      NOW()
    );

    v_total_refund := v_total_refund + v_line_refund;
    v_total_units := v_total_units + v_qty;
  END LOOP;

  SELECT sales_record_id INTO v_daily_id
  FROM public.sales_daily_v2
  WHERE mall_id = p_mall_id AND store_id = p_store_id AND report_date = v_today
  ORDER BY created_at DESC LIMIT 1
  FOR UPDATE;

  IF v_daily_id IS NOT NULL THEN
    UPDATE public.sales_daily_v2
    SET
      returns_refunds_inr = COALESCE(returns_refunds_inr, 0) + v_total_refund,
      taxable_net_sales_inr = GREATEST(0, COALESCE(taxable_net_sales_inr, 0) - v_total_refund),
      total_net_collected_inr = GREATEST(0, COALESCE(total_net_collected_inr, 0) - v_total_refund)
    WHERE mall_id = p_mall_id AND sales_record_id = v_daily_id;
  ELSE
    v_daily_id := p_store_id || '_' || to_char(v_today, 'YYYY-MM-DD');
    INSERT INTO public.sales_daily_v2 (
      mall_id, sales_record_id, store_id, store_name, report_date, submission_status,
      gross_sales_inr, discounts_inr, returns_refunds_inr, taxable_net_sales_inr,
      total_net_collected_inr, total_transactions, units_sold
    ) VALUES (
      p_mall_id, v_daily_id, p_store_id, v_store.store_name, v_today, 'Submitted',
      0, 0, v_total_refund, 0, 0, 1, 0
    );
  END IF;

  INSERT INTO public.audit_logs (user_id, mall_id, category, action, details)
  VALUES (
    auth.uid(),
    p_mall_id,
    'sales',
    'record_return',
    jsonb_build_object(
      'return_id', v_return_id,
      'store_id', p_store_id,
      'units_returned', v_total_units,
      'returns_inr', v_total_refund,
      'reason', p_reason
    )
  );

  PERFORM public.refresh_dashboard_kpis_snapshot(p_mall_id, v_today);

  RETURN jsonb_build_object(
    'return_id', v_return_id,
    'units_returned', v_total_units,
    'returns_inr', v_total_refund
  );
END;
$body$;

-- Safe Tenant Deactivate / Reactivate / Guarded Delete RPC
CREATE OR REPLACE FUNCTION public.manage_tenant_lifecycle(
  p_mall_id TEXT,
  p_store_id TEXT,
  p_action TEXT -- 'deactivate' | 'reactivate' | 'check_delete'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $body$
DECLARE
  v_role TEXT := public.current_user_role();
  v_inv_cnt INTEGER := 0;
  v_sales_cnt INTEGER := 0;
  v_po_cnt INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL OR v_role NOT IN ('Admin', 'Mall Manager') THEN
    RAISE EXCEPTION 'Permission denied: only Admin or Mall Manager can manage tenant status'
      USING ERRCODE = '42501';
  END IF;

  SELECT COUNT(*)::INTEGER INTO v_inv_cnt FROM public.inventory_v2 WHERE mall_id = p_mall_id AND store_id = p_store_id;
  SELECT COUNT(*)::INTEGER INTO v_sales_cnt FROM public.sales_daily_v2 WHERE mall_id = p_mall_id AND store_id = p_store_id;
  SELECT COUNT(*)::INTEGER INTO v_po_cnt FROM public.reordering_v2 WHERE mall_id = p_mall_id AND store_id = p_store_id;

  IF p_action = 'check_delete' OR p_action = 'delete' THEN
    IF (v_inv_cnt + v_sales_cnt + v_po_cnt) > 0 THEN
      RAISE EXCEPTION 'Cannot delete store %: % inventory, % sales, and % PO record(s) are linked. Deactivate the tenant instead.',
        p_store_id, v_inv_cnt, v_sales_cnt, v_po_cnt
        USING ERRCODE = '23503';
    END IF;
    RETURN jsonb_build_object('can_delete', TRUE, 'store_id', p_store_id);
  ELSIF p_action = 'deactivate' THEN
    UPDATE public.tenants_v2
    SET is_active = FALSE, unit_status = 'Inactive', deactivated_at = NOW(), updated_at = NOW()
    WHERE mall_id = p_mall_id AND store_id = p_store_id;

    INSERT INTO public.audit_logs (user_id, mall_id, category, action, details)
    VALUES (auth.uid(), p_mall_id, 'tenants', 'deactivate_tenant', jsonb_build_object('store_id', p_store_id));

    RETURN jsonb_build_object('store_id', p_store_id, 'is_active', FALSE, 'unit_status', 'Inactive');
  ELSIF p_action = 'reactivate' THEN
    UPDATE public.tenants_v2
    SET is_active = TRUE, unit_status = 'Active', deactivated_at = NULL, updated_at = NOW()
    WHERE mall_id = p_mall_id AND store_id = p_store_id;

    INSERT INTO public.audit_logs (user_id, mall_id, category, action, details)
    VALUES (auth.uid(), p_mall_id, 'tenants', 'reactivate_tenant', jsonb_build_object('store_id', p_store_id));

    RETURN jsonb_build_object('store_id', p_store_id, 'is_active', TRUE, 'unit_status', 'Active');
  ELSE
    RAISE EXCEPTION 'Unsupported action: %', p_action USING ERRCODE = '22023';
  END IF;
END;
$body$;
    $fn$;
  END IF;
END $m05_rpcs$;

-- =============================================================================
-- 4. RPC Execute Privileges & Supabase Realtime Publication Tables
-- =============================================================================

REVOKE EXECUTE ON FUNCTION public.refresh_dashboard_kpis_snapshot(TEXT, DATE) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.transition_purchase_order(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.record_sale(TEXT, TEXT, JSONB, NUMERIC, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.record_return(TEXT, TEXT, JSONB, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.manage_tenant_lifecycle(TEXT, TEXT, TEXT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.compute_stock_status_label(INTEGER, INTEGER, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.normalize_po_status_label(TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_dashboard_kpis_snapshot(TEXT, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.transition_purchase_order(TEXT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_sale(TEXT, TEXT, JSONB, NUMERIC, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_return(TEXT, TEXT, JSONB, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.manage_tenant_lifecycle(TEXT, TEXT, TEXT) TO authenticated;

DO $$
DECLARE
  v_tbl TEXT;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['inventory_v2', 'reordering_v2', 'sales_daily_v2', 'sales_items_v2', 'tenants_v2']
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = v_tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
    END IF;
  END LOOP;
END $$;
