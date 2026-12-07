-- =============================================================================
-- Megastore Phase 3 — Script 1 of 2: Core Operational Tables (v2)
-- Safe for existing Supabase data: uses CREATE TABLE IF NOT EXISTS,
-- ADD COLUMN IF NOT EXISTS, and CREATE INDEX IF NOT EXISTS only.
-- =============================================================================

-- 1. Daily POS Sales Telemetry
CREATE TABLE IF NOT EXISTS public.sales_daily_v2 (
  mall_id TEXT NOT NULL,
  sales_record_id TEXT NOT NULL,
  store_id TEXT,
  store_name TEXT,
  report_date DATE NOT NULL,
  submission_status TEXT NOT NULL DEFAULT 'Submitted',
  gross_sales_inr NUMERIC(14, 2),
  discounts_inr NUMERIC(14, 2),
  returns_refunds_inr NUMERIC(14, 2),
  taxable_net_sales_inr NUMERIC(14, 2),
  total_net_collected_inr NUMERIC(14, 2),
  total_transactions INTEGER,
  units_sold INTEGER,
  footfall_count INTEGER,
  conversion_rate_pct NUMERIC(6, 2),
  staff_on_duty INTEGER,
  pos_reconciliation_diff_inr NUMERIC(14, 2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (mall_id, sales_record_id)
);

ALTER TABLE public.sales_daily_v2 ADD COLUMN IF NOT EXISTS store_name TEXT;
ALTER TABLE public.sales_daily_v2 ADD COLUMN IF NOT EXISTS submission_status TEXT DEFAULT 'Submitted';
ALTER TABLE public.sales_daily_v2 ADD COLUMN IF NOT EXISTS pos_reconciliation_diff_inr NUMERIC(14, 2);
ALTER TABLE public.sales_daily_v2 ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_sales_daily_v2_mall_date
  ON public.sales_daily_v2 (mall_id, report_date DESC);

CREATE INDEX IF NOT EXISTS idx_sales_daily_v2_mall_store_date
  ON public.sales_daily_v2 (mall_id, store_id, report_date DESC);


-- 2. Multi-Batch Inventory Catalog
CREATE TABLE IF NOT EXISTS public.inventory_v2 (
  mall_id TEXT NOT NULL,
  inventory_id TEXT NOT NULL,
  mall_name TEXT,
  store_id TEXT NOT NULL,
  store_name TEXT,
  sku_id TEXT NOT NULL,
  barcode_ean TEXT,
  product_name TEXT NOT NULL,
  brand TEXT,
  category TEXT,
  sub_category TEXT,
  supplier_id TEXT,
  batch_lot_number TEXT,
  expiry_date DATE,
  unit_cost_inr NUMERIC(12, 2) DEFAULT 0,
  mrp_inr NUMERIC(12, 2) DEFAULT 0,
  selling_price_inr NUMERIC(12, 2) DEFAULT 0,
  qty_on_hand INTEGER NOT NULL DEFAULT 0,
  qty_reserved INTEGER NOT NULL DEFAULT 0,
  qty_available INTEGER NOT NULL DEFAULT 0,
  qty_in_transit INTEGER NOT NULL DEFAULT 0,
  qty_damaged INTEGER NOT NULL DEFAULT 0,
  reorder_point INTEGER NOT NULL DEFAULT 10,
  safety_stock INTEGER NOT NULL DEFAULT 10,
  avg_daily_sales_units NUMERIC(10, 2) DEFAULT 0,
  days_of_supply NUMERIC(10, 2) DEFAULT 0,
  stock_status TEXT DEFAULT 'Healthy',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (mall_id, inventory_id)
);

ALTER TABLE public.inventory_v2 ADD COLUMN IF NOT EXISTS store_name TEXT;
ALTER TABLE public.inventory_v2 ADD COLUMN IF NOT EXISTS qty_in_transit INTEGER DEFAULT 0;
ALTER TABLE public.inventory_v2 ADD COLUMN IF NOT EXISTS stock_status TEXT DEFAULT 'Healthy';
ALTER TABLE public.inventory_v2 ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_inventory_v2_mall_sku
  ON public.inventory_v2 (mall_id, store_id, sku_id);


-- 3. Automated Reordering & Purchase Orders
CREATE TABLE IF NOT EXISTS public.reordering_v2 (
  mall_id TEXT NOT NULL,
  reorder_id TEXT NOT NULL,
  po_number TEXT,
  store_id TEXT,
  store_name TEXT,
  unit TEXT,
  sku_id TEXT,
  product_name TEXT,
  supplier_id TEXT,
  supplier_name TEXT,
  vendor_contact TEXT,
  supplier_lead_time_days INTEGER DEFAULT 3,
  ordered_qty INTEGER NOT NULL DEFAULT 0,
  received_qty INTEGER NOT NULL DEFAULT 0,
  po_unit_cost_inr NUMERIC(12, 2) DEFAULT 0,
  subtotal_inr NUMERIC(14, 2) DEFAULT 0,
  gst_inr NUMERIC(14, 2) DEFAULT 0,
  total_po_value_inr NUMERIC(14, 2) DEFAULT 0,
  po_status TEXT NOT NULL DEFAULT 'Pending',
  urgency_level TEXT DEFAULT 'Normal',
  trigger_source TEXT,
  auto_approved BOOLEAN NOT NULL DEFAULT FALSE,
  ai_confidence_score NUMERIC(5, 2),
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  shipped_at TIMESTAMPTZ,
  rejected_reason TEXT,
  rejected_at TIMESTAMPTZ,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  created_date DATE NOT NULL DEFAULT CURRENT_DATE,
  expected_delivery_date DATE,
  actual_delivery_date DATE,
  delay_days INTEGER DEFAULT 0,
  notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (mall_id, reorder_id)
);

ALTER TABLE public.reordering_v2 ADD COLUMN IF NOT EXISTS unit TEXT;
ALTER TABLE public.reordering_v2 ADD COLUMN IF NOT EXISTS vendor_contact TEXT;
ALTER TABLE public.reordering_v2 ADD COLUMN IF NOT EXISTS approved_by TEXT;
ALTER TABLE public.reordering_v2 ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
ALTER TABLE public.reordering_v2 ADD COLUMN IF NOT EXISTS shipped_at TIMESTAMPTZ;
ALTER TABLE public.reordering_v2 ADD COLUMN IF NOT EXISTS rejected_reason TEXT;
ALTER TABLE public.reordering_v2 ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ;
ALTER TABLE public.reordering_v2 ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.reordering_v2 ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_reordering_v2_mall_status
  ON public.reordering_v2 (mall_id, po_status, archived);


-- 4. Store-Level KPI Snapshots
CREATE TABLE IF NOT EXISTS public.dashboard_kpis_v2 (
  snapshot_date DATE NOT NULL,
  mall_id TEXT NOT NULL,
  mall_name TEXT,
  period_type TEXT NOT NULL DEFAULT 'daily',
  store_id TEXT NOT NULL,
  store_name TEXT,
  floor TEXT,
  brand_category TEXT,
  unit_status TEXT,
  leasable_area_sqft NUMERIC(12, 2),
  mtd_net_sales_inr NUMERIC(14, 2) DEFAULT 0,
  sales_per_sqft_inr NUMERIC(12, 2) DEFAULT 0,
  wow_sales_change_pct NUMERIC(7, 2) DEFAULT 0,
  yoy_sales_change_pct NUMERIC(7, 2) DEFAULT 0,
  mtd_footfall INTEGER DEFAULT 0,
  conversion_rate_pct NUMERIC(6, 2) DEFAULT 0,
  monthly_mg_rent_inr NUMERIC(14, 2) DEFAULT 0,
  calculated_rev_share_inr NUMERIC(14, 2) DEFAULT 0,
  total_billed_rent_cam_inr NUMERIC(14, 2) DEFAULT 0,
  ar_overdue_inr NUMERIC(14, 2) DEFAULT 0,
  compliance_status TEXT,
  inventory_health_score NUMERIC(5, 2) DEFAULT 100,
  stockout_risk_skus INTEGER DEFAULT 0,
  ai_risk_level TEXT,
  ai_alert_summary TEXT,
  PRIMARY KEY (snapshot_date, mall_id, store_id)
);

CREATE INDEX IF NOT EXISTS idx_dashboard_kpis_v2_mall_date
  ON public.dashboard_kpis_v2 (mall_id, snapshot_date DESC);
