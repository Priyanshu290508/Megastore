-- =============================================================================
-- Megastore Phase 3 — Script 2 of 2: Extensions, RLS Policies, Triggers & RPCs
-- Non-destructive script: preserves existing tables, rows, buckets, and data.
-- =============================================================================

-- 1. User Profiles & RBAC Roles
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users (id) ON UPDATE CASCADE,
  email TEXT,
  full_name TEXT,
  display_name TEXT,
  first_name TEXT,
  last_name TEXT,
  role TEXT NOT NULL DEFAULT 'Staff' CHECK (role IN ('Admin', 'Mall Manager', 'Staff')),
  department TEXT DEFAULT 'Retail Operations',
  employee_id TEXT,
  phone TEXT,
  alt_phone TEXT,
  work_email TEXT,
  personal_email TEXT,
  reporting_manager TEXT,
  assigned_zones JSONB NOT NULL DEFAULT '[]'::jsonb,
  shift_timing TEXT,
  joining_date DATE,
  employment_type TEXT,
  address TEXT,
  city TEXT,
  state TEXT,
  pin_code TEXT,
  country TEXT,
  bio TEXT,
  avatar_url TEXT,
  emergency_contact JSONB NOT NULL DEFAULT '{}'::jsonb,
  preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Tenant Stores Directory (v2)
CREATE TABLE IF NOT EXISTS public.tenants_v2 (
  id TEXT PRIMARY KEY,
  mall_id TEXT NOT NULL DEFAULT 'MALL-001',
  mall_name TEXT,
  city TEXT,
  store_id TEXT NOT NULL,
  store_name TEXT NOT NULL,
  unit_number TEXT NOT NULL,
  floor TEXT NOT NULL DEFAULT 'Ground',
  zone TEXT,
  brand_category TEXT NOT NULL DEFAULT 'Fashion',
  store_type TEXT DEFAULT 'Retail',
  unit_status TEXT NOT NULL DEFAULT 'Active',
  primary_contact_name TEXT,
  primary_phone TEXT,
  primary_email TEXT,
  lease_start_date DATE,
  lease_end_date DATE,
  monthly_mg_rent_inr NUMERIC(14, 2) NOT NULL DEFAULT 0,
  rent_payment_status TEXT NOT NULL DEFAULT 'Paid',
  current_ar_overdue_inr NUMERIC(14, 2) NOT NULL DEFAULT 0,
  pos_status TEXT NOT NULL DEFAULT 'online',
  last_sync_at TIMESTAMPTZ DEFAULT NOW(),
  terminals_count INTEGER NOT NULL DEFAULT 2,
  stock_health_pct NUMERIC(5, 2) DEFAULT 100,
  turnover_rate_pct NUMERIC(6, 2) DEFAULT 0,
  image_url TEXT,
  extra JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (mall_id, store_id)
);

CREATE INDEX IF NOT EXISTS idx_tenants_v2_mall_status
  ON public.tenants_v2 (mall_id, unit_status, floor);

-- 3. Staff & Shift Duty Roster (v2)
CREATE TABLE IF NOT EXISTS public.staff_v2 (
  id TEXT PRIMARY KEY,
  mall_id TEXT NOT NULL DEFAULT 'MALL-001',
  staff_code TEXT,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL,
  assigned_zone TEXT,
  shift_status TEXT NOT NULL DEFAULT 'On Duty' CHECK (shift_status IN ('On Duty', 'On Break', 'Off Duty', 'Scheduled')),
  shift_timing TEXT,
  active_audits TEXT,
  contact_email TEXT,
  contact_phone TEXT,
  user_id UUID REFERENCES auth.users (id) ON UPDATE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staff_v2_mall_status
  ON public.staff_v2 (mall_id, shift_status);

-- 4. Operational Audit Logs
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES auth.users (id),
  user_email TEXT,
  mall_id TEXT,
  category TEXT NOT NULL,
  action TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created
  ON public.audit_logs (created_at DESC);


-- =============================================================================
-- Helper Functions & Auth Profile Trigger
-- =============================================================================

-- Reads caller role from profiles without triggering recursive RLS evaluation.
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid()),
    'Staff'
  );
$$;

-- Auto-creates a least-privilege 'Staff' profile whenever an auth user signs up.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_display TEXT;
BEGIN
  v_display := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data ->> 'full_name'), ''),
    SPLIT_PART(COALESCE(NEW.email, 'User'), '@', 1)
  );

  INSERT INTO public.profiles (id, email, full_name, display_name, role)
  VALUES (NEW.id, NEW.email, v_display, v_display, 'Staff')
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'on_auth_user_created'
  ) THEN
    CREATE TRIGGER on_auth_user_created
      AFTER INSERT ON auth.users
      FOR EACH ROW
      EXECUTE FUNCTION public.handle_new_user();
  END IF;
END $$;


-- =============================================================================
-- Atomic Operational RPCs
-- =============================================================================

-- Atomically deliver a PO, update stock in inventory_v2, and write an audit log.
CREATE OR REPLACE FUNCTION public.deliver_purchase_order(
  p_mall_id TEXT,
  p_reorder_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := public.current_user_role();
  v_po RECORD;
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

  IF v_po.po_status = 'Delivered' OR v_po.po_status = 'Fulfilled - Closed' THEN
    RAISE EXCEPTION 'Purchase order % is already delivered', p_reorder_id
      USING ERRCODE = 'P0001';
  END IF;

  IF v_po.po_status = 'Rejected' OR v_po.po_status = 'Cancelled - Store Exit Freeze' THEN
    RAISE EXCEPTION 'Cannot deliver a rejected purchase order (%).', p_reorder_id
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
    UPDATE public.inventory_v2
    SET
      qty_on_hand = COALESCE(qty_on_hand, 0) + v_add_qty,
      qty_available = COALESCE(qty_available, 0) + v_add_qty,
      stock_status = CASE
        WHEN (COALESCE(qty_available, 0) + v_add_qty) <= 0 THEN 'Out of Stock'
        WHEN (COALESCE(qty_available, 0) + v_add_qty) < COALESCE(reorder_point, 10) * 0.5 THEN 'Critical'
        WHEN (COALESCE(qty_available, 0) + v_add_qty) <= COALESCE(reorder_point, 10) THEN 'Low Buffer'
        ELSE 'Healthy'
      END,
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
      'added_qty', v_add_qty,
      'inventory_rows_updated', v_inv_updated,
      'delay_days', v_delay
    )
  );

  RETURN jsonb_build_object(
    'reorder_id', p_reorder_id,
    'status', 'Delivered',
    'added_qty', v_add_qty,
    'inventory_rows_updated', v_inv_updated,
    'delay_days', v_delay
  );
END;
$$;

-- Atomically restock multiple inventory_v2 SKUs from a single JSONB array payload.
CREATE OR REPLACE FUNCTION public.bulk_restock_inventory(
  p_mall_id TEXT,
  p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := public.current_user_role();
  v_item JSONB;
  v_inv_id TEXT;
  v_add_qty INTEGER;
  v_updated_total INTEGER := 0;
  v_row_count INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL OR v_role NOT IN ('Admin', 'Mall Manager') THEN
    RAISE EXCEPTION 'Permission denied: only Admin or Mall Manager may bulk restock inventory'
      USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'p_items must be a JSON array'
      USING ERRCODE = '22023';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_inv_id := v_item ->> 'inventory_id';
    v_add_qty := GREATEST(0, COALESCE((v_item ->> 'add_qty')::INTEGER, 0));

    IF v_inv_id IS NOT NULL AND v_add_qty > 0 THEN
      UPDATE public.inventory_v2
      SET
        qty_on_hand = COALESCE(qty_on_hand, 0) + v_add_qty,
        qty_available = COALESCE(qty_available, 0) + v_add_qty,
        stock_status = CASE
          WHEN (COALESCE(qty_available, 0) + v_add_qty) <= 0 THEN 'Out of Stock'
          WHEN (COALESCE(qty_available, 0) + v_add_qty) < COALESCE(reorder_point, 10) * 0.5 THEN 'Critical'
          WHEN (COALESCE(qty_available, 0) + v_add_qty) <= COALESCE(reorder_point, 10) THEN 'Low Buffer'
          ELSE 'Healthy'
        END,
        updated_at = NOW()
      WHERE mall_id = p_mall_id
        AND inventory_id = v_inv_id;

      GET DIAGNOSTICS v_row_count = ROW_COUNT;
      v_updated_total := v_updated_total + v_row_count;
    END IF;
  END LOOP;

  INSERT INTO public.audit_logs (user_id, mall_id, category, action, details)
  VALUES (
    auth.uid(),
    p_mall_id,
    'inventory',
    'bulk_restock_inventory',
    jsonb_build_object('updated_count', v_updated_total, 'items', p_items)
  );

  RETURN jsonb_build_object('updated_count', v_updated_total);
END;
$$;

-- Safe aggregate counters for public landing / module pages (zero PII exposed).
CREATE OR REPLACE FUNCTION public.get_public_stats()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_stores INTEGER := 0;
  v_skus INTEGER := 0;
  v_malls INTEGER := 0;
  v_open_pos INTEGER := 0;
BEGIN
  SELECT COUNT(*) INTO v_stores FROM public.tenants_v2;
  SELECT COUNT(*), COUNT(DISTINCT mall_id) INTO v_skus, v_malls FROM public.inventory_v2;
  SELECT COUNT(*) INTO v_open_pos
  FROM public.reordering_v2
  WHERE archived = FALSE AND po_status NOT IN ('Delivered', 'Rejected');

  RETURN jsonb_build_object(
    'stores', v_stores,
    'skus', v_skus,
    'malls', v_malls,
    'open_purchase_orders', v_open_pos
  );
END;
$$;


-- =============================================================================
-- Row-Level Security (RLS) Enablement & Non-Destructive Policies
-- =============================================================================

ALTER TABLE public.sales_daily_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reordering_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dashboard_kpis_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenants_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Shared helper pattern: policies created only if absent by exact policyname + tablename.

-- A. sales_daily_v2
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'sales_daily_v2' AND policyname = 'sales_daily_v2_select_auth') THEN
    CREATE POLICY "sales_daily_v2_select_auth" ON public.sales_daily_v2
      FOR SELECT TO authenticated USING (TRUE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'sales_daily_v2' AND policyname = 'sales_daily_v2_insert_mgr') THEN
    CREATE POLICY "sales_daily_v2_insert_mgr" ON public.sales_daily_v2
      FOR INSERT TO authenticated WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'sales_daily_v2' AND policyname = 'sales_daily_v2_update_mgr') THEN
    CREATE POLICY "sales_daily_v2_update_mgr" ON public.sales_daily_v2
      FOR UPDATE TO authenticated
      USING (public.current_user_role() IN ('Admin', 'Mall Manager'))
      WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager'));
  END IF;
END $$;

-- B. inventory_v2
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'inventory_v2' AND policyname = 'inventory_v2_select_auth') THEN
    CREATE POLICY "inventory_v2_select_auth" ON public.inventory_v2
      FOR SELECT TO authenticated USING (TRUE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'inventory_v2' AND policyname = 'inventory_v2_insert_mgr') THEN
    CREATE POLICY "inventory_v2_insert_mgr" ON public.inventory_v2
      FOR INSERT TO authenticated WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'inventory_v2' AND policyname = 'inventory_v2_update_mgr') THEN
    CREATE POLICY "inventory_v2_update_mgr" ON public.inventory_v2
      FOR UPDATE TO authenticated
      USING (public.current_user_role() IN ('Admin', 'Mall Manager'))
      WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'inventory_v2' AND policyname = 'inventory_v2_remove_admin') THEN
    CREATE POLICY "inventory_v2_remove_admin" ON public.inventory_v2
      FOR DELETE TO authenticated USING (public.current_user_role() IN ('Admin', 'Mall Manager'));
  END IF;
END $$;

-- C. reordering_v2 (Staff may read or submit Pending requests, never approve/ship/deliver/reject)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'reordering_v2' AND policyname = 'reordering_v2_select_auth') THEN
    CREATE POLICY "reordering_v2_select_auth" ON public.reordering_v2
      FOR SELECT TO authenticated USING (TRUE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'reordering_v2' AND policyname = 'reordering_v2_insert_scoped') THEN
    CREATE POLICY "reordering_v2_insert_scoped" ON public.reordering_v2
      FOR INSERT TO authenticated WITH CHECK (
        public.current_user_role() IN ('Admin', 'Mall Manager')
        OR (public.current_user_role() = 'Staff' AND po_status = 'Pending')
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'reordering_v2' AND policyname = 'reordering_v2_update_mgr') THEN
    CREATE POLICY "reordering_v2_update_mgr" ON public.reordering_v2
      FOR UPDATE TO authenticated
      USING (public.current_user_role() IN ('Admin', 'Mall Manager'))
      WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager'));
  END IF;
END $$;

-- D. dashboard_kpis_v2
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'dashboard_kpis_v2' AND policyname = 'dashboard_kpis_v2_select_auth') THEN
    CREATE POLICY "dashboard_kpis_v2_select_auth" ON public.dashboard_kpis_v2
      FOR SELECT TO authenticated USING (TRUE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'dashboard_kpis_v2' AND policyname = 'dashboard_kpis_v2_insert_mgr') THEN
    CREATE POLICY "dashboard_kpis_v2_insert_mgr" ON public.dashboard_kpis_v2
      FOR INSERT TO authenticated WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'dashboard_kpis_v2' AND policyname = 'dashboard_kpis_v2_update_mgr') THEN
    CREATE POLICY "dashboard_kpis_v2_update_mgr" ON public.dashboard_kpis_v2
      FOR UPDATE TO authenticated
      USING (public.current_user_role() IN ('Admin', 'Mall Manager'))
      WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager'));
  END IF;
END $$;

-- E. profiles (Users can view & edit their own profile without self-escalating role; Admin reads all)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'profiles_select_self_or_admin') THEN
    CREATE POLICY "profiles_select_self_or_admin" ON public.profiles
      FOR SELECT TO authenticated
      USING (id = auth.uid() OR public.current_user_role() = 'Admin');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'profiles_insert_self') THEN
    CREATE POLICY "profiles_insert_self" ON public.profiles
      FOR INSERT TO authenticated
      WITH CHECK (id = auth.uid() AND (role = 'Staff' OR public.current_user_role() = 'Admin'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'profiles_update_self_or_admin') THEN
    CREATE POLICY "profiles_update_self_or_admin" ON public.profiles
      FOR UPDATE TO authenticated
      USING (id = auth.uid() OR public.current_user_role() = 'Admin')
      WITH CHECK (
        public.current_user_role() = 'Admin'
        OR (id = auth.uid() AND role = public.current_user_role())
      );
  END IF;
END $$;

-- F. tenants_v2 (Staff view-only; Admin & Mall Manager onboard/update)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'tenants_v2' AND policyname = 'tenants_v2_select_auth') THEN
    CREATE POLICY "tenants_v2_select_auth" ON public.tenants_v2
      FOR SELECT TO authenticated USING (TRUE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'tenants_v2' AND policyname = 'tenants_v2_insert_mgr') THEN
    CREATE POLICY "tenants_v2_insert_mgr" ON public.tenants_v2
      FOR INSERT TO authenticated WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'tenants_v2' AND policyname = 'tenants_v2_update_mgr') THEN
    CREATE POLICY "tenants_v2_update_mgr" ON public.tenants_v2
      FOR UPDATE TO authenticated
      USING (public.current_user_role() IN ('Admin', 'Mall Manager'))
      WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager'));
  END IF;
END $$;

-- G. staff_v2 (Staff view-only; Admin & Mall Manager manage roster)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'staff_v2' AND policyname = 'staff_v2_select_auth') THEN
    CREATE POLICY "staff_v2_select_auth" ON public.staff_v2
      FOR SELECT TO authenticated USING (TRUE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'staff_v2' AND policyname = 'staff_v2_insert_mgr') THEN
    CREATE POLICY "staff_v2_insert_mgr" ON public.staff_v2
      FOR INSERT TO authenticated WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'staff_v2' AND policyname = 'staff_v2_update_mgr') THEN
    CREATE POLICY "staff_v2_update_mgr" ON public.staff_v2
      FOR UPDATE TO authenticated
      USING (public.current_user_role() IN ('Admin', 'Mall Manager'))
      WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'staff_v2' AND policyname = 'staff_v2_remove_mgr') THEN
    CREATE POLICY "staff_v2_remove_mgr" ON public.staff_v2
      FOR DELETE TO authenticated USING (public.current_user_role() IN ('Admin', 'Mall Manager'));
  END IF;
END $$;

-- H. audit_logs (Append-only for authenticated users; read own or all for Admin/Manager)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'audit_logs' AND policyname = 'audit_logs_select_scoped') THEN
    CREATE POLICY "audit_logs_select_scoped" ON public.audit_logs
      FOR SELECT TO authenticated
      USING (user_id = auth.uid() OR public.current_user_role() IN ('Admin', 'Mall Manager'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'audit_logs' AND policyname = 'audit_logs_insert_auth') THEN
    CREATE POLICY "audit_logs_insert_auth" ON public.audit_logs
      FOR INSERT TO authenticated
      WITH CHECK (user_id = auth.uid() OR user_id IS NULL);
  END IF;
END $$;


-- =============================================================================
-- Storage Bucket: avatars
-- =============================================================================

INSERT INTO storage.buckets (id, name, public)
VALUES ('avatars', 'avatars', TRUE)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'avatars_public_read') THEN
    CREATE POLICY "avatars_public_read" ON storage.objects
      FOR SELECT USING (bucket_id = 'avatars');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'avatars_user_insert') THEN
    CREATE POLICY "avatars_user_insert" ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'avatars' AND name LIKE (auth.uid()::text || '/%'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'avatars_user_update') THEN
    CREATE POLICY "avatars_user_update" ON storage.objects
      FOR UPDATE TO authenticated
      USING (bucket_id = 'avatars' AND name LIKE (auth.uid()::text || '/%'))
      WITH CHECK (bucket_id = 'avatars' AND name LIKE (auth.uid()::text || '/%'));
  END IF;
END $$;


-- =============================================================================
-- Explicit Role Privileges (RLS policies still enforce row-level role limits)
-- =============================================================================

GRANT USAGE ON SCHEMA public TO anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON public.sales_daily_v2 TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.inventory_v2 TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.reordering_v2 TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.dashboard_kpis_v2 TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tenants_v2 TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.staff_v2 TO authenticated;
GRANT SELECT, INSERT ON public.audit_logs TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.audit_logs_id_seq TO authenticated;

GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.deliver_purchase_order(TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bulk_restock_inventory(TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_stats() TO anon, authenticated;
