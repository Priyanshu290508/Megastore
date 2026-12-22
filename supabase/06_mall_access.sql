-- =============================================================================
-- Megastore — Script 6: Per-Mall Access Control (`user_malls`, RLS & RPCs)
-- Non-destructive migration: zero DROP, TRUNCATE, or DELETE statements.
-- Safe for existing users, profiles, tables, and operational data.
-- =============================================================================

-- =============================================================================
-- 1. Schema: Platform Flag, User-Mall Membership, and Mall Invitations
-- =============================================================================
 
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_platform_admin BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS public.user_malls (
  user_id UUID NOT NULL REFERENCES auth.users (id) ON UPDATE CASCADE,
  mall_id TEXT NOT NULL,
  role TEXT CHECK (role IS NULL OR role IN ('Admin', 'Mall Manager', 'Staff')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, mall_id),
  UNIQUE (user_id, mall_id)
);

CREATE INDEX IF NOT EXISTS idx_user_malls_mall_active
  ON public.user_malls (mall_id, active, user_id);

CREATE TABLE IF NOT EXISTS public.mall_invites (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  mall_id TEXT NOT NULL,
  assigned_role TEXT NOT NULL DEFAULT 'Staff' CHECK (assigned_role IN ('Admin', 'Mall Manager', 'Staff')),
  invited_by UUID REFERENCES auth.users (id) ON UPDATE CASCADE,
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Accepted', 'Revoked')),
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mall_invites_email_status
  ON public.mall_invites (LOWER(email), status);


-- =============================================================================
-- 2. Access Helper, Signup Trigger & Profile Guard
-- =============================================================================

-- Returns TRUE only when the signed-in caller has an active assignment to p_mall_id,
-- or (when p_mall_id IS NULL or platform-level) has Admin + is_platform_admin = TRUE.
CREATE OR REPLACE FUNCTION public.has_mall_access(p_mall_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    CASE
      WHEN auth.uid() IS NULL THEN FALSE
      WHEN NULLIF(TRIM(COALESCE(p_mall_id, '')), '') IS NULL THEN EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND p.role = 'Admin'
          AND COALESCE(p.is_platform_admin, FALSE) = TRUE
      )
      ELSE (
        EXISTS (
          SELECT 1
          FROM public.user_malls um
          WHERE um.user_id = auth.uid()
            AND um.mall_id = p_mall_id
            AND um.active = TRUE
        )
        OR EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = auth.uid()
            AND p.role = 'Admin'
            AND COALESCE(p.is_platform_admin, FALSE) = TRUE
        )
      )
    END;
$$;

-- New user trigger: starts with role = 'Staff' and NO malls unless a matching Pending Admin invite exists.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_display TEXT;
  v_invite RECORD;
  v_role TEXT := 'Staff';
BEGIN
  v_display := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(TRIM(NEW.raw_user_meta_data ->> 'display_name'), ''),
    SPLIT_PART(COALESCE(NEW.email, 'User'), '@', 1)
  );

  SELECT id, mall_id, assigned_role
  INTO v_invite
  FROM public.mall_invites
  WHERE LOWER(email) = LOWER(COALESCE(NEW.email, ''))
    AND status = 'Pending'
  ORDER BY created_at DESC
  LIMIT 1;

  IF FOUND AND v_invite.assigned_role IN ('Admin', 'Mall Manager', 'Staff') THEN
    v_role := v_invite.assigned_role;
  END IF;

  INSERT INTO public.profiles (id, email, full_name, display_name, role, is_platform_admin)
  VALUES (NEW.id, NEW.email, v_display, v_display, v_role, FALSE)
  ON CONFLICT (id) DO NOTHING;

  -- Grant mall(s) ONLY from verified Admin invites; public signups start with zero mall rows.
  IF FOUND THEN
    INSERT INTO public.user_malls (user_id, mall_id, role, active, revoked_at)
    SELECT NEW.id, mi.mall_id, mi.assigned_role, TRUE, NULL
    FROM public.mall_invites mi
    WHERE LOWER(mi.email) = LOWER(COALESCE(NEW.email, ''))
      AND mi.status = 'Pending'
    ON CONFLICT (user_id, mall_id) DO UPDATE SET
      active = TRUE,
      revoked_at = NULL,
      role = EXCLUDED.role;

    UPDATE public.mall_invites
    SET status = 'Accepted', accepted_at = NOW()
    WHERE LOWER(email) = LOWER(COALESCE(NEW.email, ''))
      AND status = 'Pending';
  END IF;

  RETURN NEW;
END;
$$;

-- Trigger guard preventing non-Admin or non-platform-admin self-escalation on profiles
CREATE OR REPLACE FUNCTION public.enforce_profile_role_security()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_uid UUID := auth.uid();
  v_caller_role TEXT := public.current_user_role();
BEGIN
  IF v_caller_uid IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_caller_role <> 'Admin' THEN
      IF NEW.role IS DISTINCT FROM 'Staff' OR COALESCE(NEW.is_platform_admin, FALSE) = TRUE THEN
        RAISE EXCEPTION 'Permission denied: new accounts must start with Staff role'
          USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF (NEW.role IS DISTINCT FROM OLD.role OR NEW.is_platform_admin IS DISTINCT FROM OLD.is_platform_admin)
       AND v_caller_role <> 'Admin' THEN
      RAISE EXCEPTION 'Permission denied: only an Admin may modify roles or platform flags'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_profiles_role_guard') THEN
    CREATE TRIGGER trg_profiles_role_guard
      BEFORE INSERT OR UPDATE ON public.profiles
      FOR EACH ROW
      EXECUTE FUNCTION public.enforce_profile_role_security();
  END IF;
END $$;


-- =============================================================================
-- 3. RLS Policies on user_malls, mall_invites & All 8 Operational Tables
-- =============================================================================

ALTER TABLE public.user_malls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mall_invites ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_malls' AND policyname = 'user_malls_select_self_or_admin') THEN
    CREATE POLICY "user_malls_select_self_or_admin" ON public.user_malls
      FOR SELECT TO authenticated
      USING (user_id = auth.uid() OR public.current_user_role() = 'Admin');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_malls' AND policyname = 'user_malls_insert_admin') THEN
    CREATE POLICY "user_malls_insert_admin" ON public.user_malls
      FOR INSERT TO authenticated
      WITH CHECK (public.current_user_role() = 'Admin');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user_malls' AND policyname = 'user_malls_update_admin') THEN
    CREATE POLICY "user_malls_update_admin" ON public.user_malls
      FOR UPDATE TO authenticated
      USING (public.current_user_role() = 'Admin')
      WITH CHECK (public.current_user_role() = 'Admin');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'mall_invites' AND policyname = 'mall_invites_admin_all') THEN
    CREATE POLICY "mall_invites_admin_all" ON public.mall_invites
      FOR ALL TO authenticated
      USING (public.current_user_role() = 'Admin')
      WITH CHECK (public.current_user_role() = 'Admin');
  END IF;
END $$;

-- Update existing permissive RLS policies in place (no DROP) AND add RESTRICTIVE mall gates

-- A. sales_daily_v2
ALTER POLICY "sales_daily_v2_select_auth" ON public.sales_daily_v2
  USING (public.has_mall_access(mall_id));
ALTER POLICY "sales_daily_v2_insert_mgr" ON public.sales_daily_v2
  WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id));
ALTER POLICY "sales_daily_v2_update_mgr" ON public.sales_daily_v2
  USING (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id))
  WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id));

-- B. sales_items_v2
ALTER POLICY "sales_items_v2_select_auth" ON public.sales_items_v2
  USING (public.has_mall_access(mall_id));
ALTER POLICY "sales_items_v2_insert_auth" ON public.sales_items_v2
  WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager', 'Staff') AND public.has_mall_access(mall_id));

-- C. inventory_v2
ALTER POLICY "inventory_v2_select_auth" ON public.inventory_v2
  USING (public.has_mall_access(mall_id));
ALTER POLICY "inventory_v2_insert_mgr" ON public.inventory_v2
  WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id));
ALTER POLICY "inventory_v2_update_mgr" ON public.inventory_v2
  USING (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id))
  WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id));
ALTER POLICY "inventory_v2_remove_admin" ON public.inventory_v2
  USING (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id));

-- D. reordering_v2
ALTER POLICY "reordering_v2_select_auth" ON public.reordering_v2
  USING (public.has_mall_access(mall_id));
ALTER POLICY "reordering_v2_insert_scoped" ON public.reordering_v2
  WITH CHECK (
    public.has_mall_access(mall_id)
    AND (
      public.current_user_role() IN ('Admin', 'Mall Manager')
      OR (public.current_user_role() = 'Staff' AND po_status = 'Pending')
    )
  );
ALTER POLICY "reordering_v2_update_mgr" ON public.reordering_v2
  USING (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id))
  WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id));

-- E. dashboard_kpis_v2
ALTER POLICY "dashboard_kpis_v2_select_auth" ON public.dashboard_kpis_v2
  USING (public.has_mall_access(mall_id));
ALTER POLICY "dashboard_kpis_v2_insert_mgr" ON public.dashboard_kpis_v2
  WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id));
ALTER POLICY "dashboard_kpis_v2_update_mgr" ON public.dashboard_kpis_v2
  USING (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id))
  WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id));

-- F. tenants_v2
ALTER POLICY "tenants_v2_select_auth" ON public.tenants_v2
  USING (public.has_mall_access(mall_id));
ALTER POLICY "tenants_v2_insert_mgr" ON public.tenants_v2
  WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id));
ALTER POLICY "tenants_v2_update_mgr" ON public.tenants_v2
  USING (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id))
  WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id));

-- G. staff_v2
ALTER POLICY "staff_v2_select_auth" ON public.staff_v2
  USING (public.has_mall_access(mall_id));
ALTER POLICY "staff_v2_insert_mgr" ON public.staff_v2
  WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id));
ALTER POLICY "staff_v2_update_mgr" ON public.staff_v2
  USING (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id))
  WITH CHECK (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id));
ALTER POLICY "staff_v2_remove_mgr" ON public.staff_v2
  USING (public.current_user_role() IN ('Admin', 'Mall Manager') AND public.has_mall_access(mall_id));

-- H. audit_logs
ALTER POLICY "audit_logs_select_scoped" ON public.audit_logs
  USING (
    public.has_mall_access(NULLIF(mall_id, 'ALL'))
    AND (user_id = auth.uid() OR public.current_user_role() IN ('Admin', 'Mall Manager'))
  );
ALTER POLICY "audit_logs_insert_auth" ON public.audit_logs
  WITH CHECK (
    (user_id = auth.uid() OR user_id IS NULL)
    AND public.has_mall_access(NULLIF(mall_id, 'ALL'))
  );

-- Defense-in-depth RESTRICTIVE policies ensuring no permissive policy can leak cross-mall rows
DO $$
DECLARE
  v_tbl TEXT;
  v_pol TEXT;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'sales_daily_v2', 'sales_items_v2', 'inventory_v2', 'reordering_v2',
    'dashboard_kpis_v2', 'tenants_v2', 'staff_v2'
  ]
  LOOP
    v_pol := v_tbl || '_restrict_mall_access';
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = v_tbl AND policyname = v_pol
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (public.has_mall_access(mall_id)) WITH CHECK (public.has_mall_access(mall_id));',
        v_pol, v_tbl
      );
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'audit_logs' AND policyname = 'audit_logs_restrict_mall_access'
  ) THEN
    CREATE POLICY "audit_logs_restrict_mall_access" ON public.audit_logs
      AS RESTRICTIVE FOR ALL TO authenticated
      USING (public.has_mall_access(NULLIF(mall_id, 'ALL')))
      WITH CHECK (public.has_mall_access(NULLIF(mall_id, 'ALL')));
  END IF;
END $$;


-- =============================================================================
-- 4. Update Operational RPCs with `has_mall_access` Checks
-- =============================================================================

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
  v_norm_status TEXT;
  v_add_qty INTEGER;
  v_delay INTEGER := 0;
  v_inv_updated INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_mall_access(p_mall_id) THEN
    RAISE EXCEPTION 'Access denied: you do not have access to mall %', p_mall_id
      USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('Admin', 'Mall Manager') THEN
    RAISE EXCEPTION 'Permission denied: only Admin or Mall Manager may mark POs delivered'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_po FROM public.reordering_v2
  WHERE mall_id = p_mall_id AND reorder_id = p_reorder_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase order % not found for mall %', p_reorder_id, p_mall_id
      USING ERRCODE = 'P0002';
  END IF;

  v_norm_status := public.normalize_po_status_label(v_po.po_status, v_po.rejected_reason);
  IF v_norm_status = 'Delivered' THEN
    RETURN jsonb_build_object('reorder_id', p_reorder_id, 'status', 'Delivered', 'already_delivered', TRUE, 'added_qty', 0, 'inventory_rows_updated', 0, 'delay_days', COALESCE(v_po.delay_days, 0));
  END IF;
  IF v_norm_status = 'Rejected' THEN
    RAISE EXCEPTION 'Cannot deliver a rejected purchase order (%).', p_reorder_id USING ERRCODE = 'P0001';
  END IF;
  IF v_norm_status NOT IN ('Approved', 'Shipped') THEN
    RAISE EXCEPTION 'Purchase order % must be Approved or Shipped before delivery (current: %).', p_reorder_id, v_norm_status USING ERRCODE = 'P0001';
  END IF;

  v_add_qty := GREATEST(0, COALESCE(NULLIF(v_po.received_qty, 0), v_po.ordered_qty, 0));
  IF v_po.expected_delivery_date IS NOT NULL THEN
    v_delay := GREATEST(0, (CURRENT_DATE - v_po.expected_delivery_date));
  END IF;

  UPDATE public.reordering_v2
  SET po_status = 'Delivered', actual_delivery_date = CURRENT_DATE, received_qty = v_add_qty, delay_days = v_delay, updated_at = NOW()
  WHERE mall_id = p_mall_id AND reorder_id = p_reorder_id;

  IF v_po.sku_id IS NOT NULL AND v_add_qty > 0 THEN
    PERFORM 1 FROM public.inventory_v2
    WHERE mall_id = p_mall_id AND sku_id = v_po.sku_id AND (v_po.store_id IS NULL OR store_id = v_po.store_id)
    FOR UPDATE;

    UPDATE public.inventory_v2
    SET
      qty_on_hand = COALESCE(qty_on_hand, 0) + v_add_qty,
      qty_available = COALESCE(qty_available, 0) + v_add_qty,
      stock_status = public.compute_stock_status_label(COALESCE(qty_available, 0) + v_add_qty, reorder_point, expiry_date),
      updated_at = NOW()
    WHERE mall_id = p_mall_id AND sku_id = v_po.sku_id AND (v_po.store_id IS NULL OR store_id = v_po.store_id);

    GET DIAGNOSTICS v_inv_updated = ROW_COUNT;
  END IF;

  INSERT INTO public.audit_logs (user_id, mall_id, category, action, details)
  VALUES (
    auth.uid(), p_mall_id, 'reordering', 'deliver_purchase_order',
    jsonb_build_object('reorder_id', p_reorder_id, 'po_number', v_po.po_number, 'sku_id', v_po.sku_id, 'store_id', v_po.store_id, 'added_qty', v_add_qty, 'inventory_rows_updated', v_inv_updated, 'delay_days', v_delay)
  );

  PERFORM public.refresh_dashboard_kpis_snapshot(p_mall_id, CURRENT_DATE);

  RETURN jsonb_build_object('reorder_id', p_reorder_id, 'status', 'Delivered', 'already_delivered', FALSE, 'added_qty', v_add_qty, 'inventory_rows_updated', v_inv_updated, 'delay_days', v_delay);
END;
$$;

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
  IF auth.uid() IS NULL OR NOT public.has_mall_access(p_mall_id) THEN
    RAISE EXCEPTION 'Access denied: you do not have access to mall %', p_mall_id
      USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('Admin', 'Mall Manager') THEN
    RAISE EXCEPTION 'Permission denied: only Admin or Mall Manager may bulk restock inventory'
      USING ERRCODE = '42501';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'p_items must be a JSON array' USING ERRCODE = '22023';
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
        stock_status = public.compute_stock_status_label(COALESCE(qty_available, 0) + v_add_qty, reorder_point, expiry_date),
        updated_at = NOW()
      WHERE mall_id = p_mall_id AND inventory_id = v_inv_id;

      GET DIAGNOSTICS v_row_count = ROW_COUNT;
      v_updated_total := v_updated_total + v_row_count;
    END IF;
  END LOOP;

  INSERT INTO public.audit_logs (user_id, mall_id, category, action, details)
  VALUES (auth.uid(), p_mall_id, 'inventory', 'bulk_restock_inventory', jsonb_build_object('updated_count', v_updated_total, 'items', p_items));

  RETURN jsonb_build_object('updated_count', v_updated_total);
END;
$$;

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
AS $$
DECLARE
  v_role TEXT := public.current_user_role();
  v_po RECORD;
  v_curr TEXT;
  v_next TEXT;
  v_email TEXT;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_mall_access(p_mall_id) THEN
    RAISE EXCEPTION 'Access denied: you do not have access to mall %', p_mall_id USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('Admin', 'Mall Manager') THEN
    RAISE EXCEPTION 'Permission denied: only Admin or Mall Manager can approve, reject, ship, or archive POs' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_po FROM public.reordering_v2 WHERE mall_id = p_mall_id AND reorder_id = p_reorder_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase order % not found', p_reorder_id USING ERRCODE = 'P0002';
  END IF;

  v_curr := public.normalize_po_status_label(v_po.po_status, v_po.rejected_reason);
  SELECT email INTO v_email FROM public.profiles WHERE id = auth.uid();

  IF p_action = 'approve' THEN
    IF v_curr <> 'Pending' THEN
      RAISE EXCEPTION 'PO % cannot be approved because its status is already %', COALESCE(v_po.po_number, p_reorder_id), v_curr USING ERRCODE = 'P0001';
    END IF;
    v_next := 'Approved';
    UPDATE public.reordering_v2 SET po_status = 'Approved', approved_by = COALESCE(v_email, 'Manager'), approved_at = NOW(), updated_at = NOW() WHERE mall_id = p_mall_id AND reorder_id = p_reorder_id;
  ELSIF p_action = 'reject' THEN
    IF v_curr <> 'Pending' THEN
      RAISE EXCEPTION 'PO % cannot be rejected because its status is already %', COALESCE(v_po.po_number, p_reorder_id), v_curr USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(TRIM(COALESCE(p_reason, '')), '') IS NULL THEN
      RAISE EXCEPTION 'A rejection reason is required' USING ERRCODE = '22023';
    END IF;
    v_next := 'Rejected';
    UPDATE public.reordering_v2 SET po_status = 'Rejected', rejected_reason = TRIM(p_reason), rejected_at = NOW(), updated_at = NOW() WHERE mall_id = p_mall_id AND reorder_id = p_reorder_id;
  ELSIF p_action = 'ship' THEN
    IF v_curr <> 'Approved' THEN
      RAISE EXCEPTION 'PO % must be Approved before shipping (current: %)', COALESCE(v_po.po_number, p_reorder_id), v_curr USING ERRCODE = 'P0001';
    END IF;
    v_next := 'Shipped';
    UPDATE public.reordering_v2 SET po_status = 'Shipped', shipped_at = NOW(), updated_at = NOW() WHERE mall_id = p_mall_id AND reorder_id = p_reorder_id;
  ELSIF p_action = 'archive' THEN
    v_next := v_curr;
    UPDATE public.reordering_v2 SET archived = TRUE, updated_at = NOW() WHERE mall_id = p_mall_id AND reorder_id = p_reorder_id;
  ELSE
    RAISE EXCEPTION 'Unsupported PO action: %', p_action USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.audit_logs (user_id, mall_id, category, action, details)
  VALUES (auth.uid(), p_mall_id, 'reordering', 'po_' || p_action, jsonb_build_object('reorder_id', p_reorder_id, 'previous_status', v_curr, 'new_status', v_next));

  RETURN jsonb_build_object('reorder_id', p_reorder_id, 'previous_status', v_curr, 'status', v_next);
END;
$$;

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
AS $$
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
  IF auth.uid() IS NULL OR NOT public.has_mall_access(p_mall_id) THEN
    RAISE EXCEPTION 'Access denied: you do not have access to mall %', p_mall_id USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('Admin', 'Mall Manager', 'Staff') THEN
    RAISE EXCEPTION 'Permission denied: signed-in access required' USING ERRCODE = '42501';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'At least one sale item is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_store FROM public.tenants_v2 WHERE mall_id = p_mall_id AND store_id = p_store_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Store % does not exist in %', p_store_id, p_mall_id USING ERRCODE = 'P0002';
  END IF;
  IF COALESCE(v_store.is_active, TRUE) = FALSE THEN
    RAISE EXCEPTION 'Store % (%) is deactivated and cannot record new sales', v_store.store_name, p_store_id USING ERRCODE = 'P0001';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_idx := v_idx + 1;
    v_qty := COALESCE((v_item ->> 'qty')::INTEGER, 0);
    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Sale quantity must be at least 1' USING ERRCODE = '22023';
    END IF;

    IF NULLIF(v_item ->> 'inventory_id', '') IS NOT NULL THEN
      SELECT * INTO v_inv FROM public.inventory_v2 WHERE mall_id = p_mall_id AND inventory_id = (v_item ->> 'inventory_id') FOR UPDATE;
    ELSE
      SELECT * INTO v_inv FROM public.inventory_v2 WHERE mall_id = p_mall_id AND store_id = p_store_id AND sku_id = (v_item ->> 'sku_id') ORDER BY updated_at DESC LIMIT 1 FOR UPDATE;
    END IF;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'SKU % not found in %', COALESCE(v_item ->> 'sku_id', v_item ->> 'inventory_id'), p_mall_id USING ERRCODE = 'P0002';
    END IF;
    IF v_inv.store_id <> p_store_id THEN
      RAISE EXCEPTION 'SKU % belongs to store %, not selected store %', v_inv.sku_id, v_inv.store_id, p_store_id USING ERRCODE = '22023';
    END IF;
    IF v_inv.expiry_date IS NOT NULL AND v_inv.expiry_date < CURRENT_DATE THEN
      RAISE EXCEPTION 'Cannot sell expired SKU % (expired on %)', v_inv.sku_id, v_inv.expiry_date USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(v_inv.qty_available, 0) < v_qty THEN
      RAISE EXCEPTION 'Insufficient stock for % (%): only % available, requested %', v_inv.product_name, v_inv.sku_id, COALESCE(v_inv.qty_available, 0), v_qty USING ERRCODE = 'P0001';
    END IF;

    v_unit_price := COALESCE(NULLIF((v_item ->> 'unit_price')::NUMERIC, 0), v_inv.selling_price_inr, v_inv.mrp_inr, v_inv.unit_cost_inr, 0);
    v_line_disc := GREATEST(0, COALESCE((v_item ->> 'discount')::NUMERIC, 0));
    v_line_gross := ROUND(v_unit_price * v_qty, 2);

    UPDATE public.inventory_v2
    SET qty_on_hand = COALESCE(qty_on_hand, 0) - v_qty,
        qty_available = COALESCE(qty_available, 0) - v_qty,
        stock_status = public.compute_stock_status_label(COALESCE(qty_available, 0) - v_qty, reorder_point, expiry_date),
        updated_at = NOW()
    WHERE mall_id = p_mall_id AND inventory_id = v_inv.inventory_id;

    INSERT INTO public.sales_items_v2 (
      id, sale_id, mall_id, store_id, inventory_id, sku_id, product_name,
      qty, unit_price, discount, line_total, payment_method, is_return, recorded_by, sold_at
    ) VALUES (
      v_sale_id || '-' || v_idx, v_sale_id, p_mall_id, p_store_id, v_inv.inventory_id, v_inv.sku_id, v_inv.product_name,
      v_qty, v_unit_price, v_line_disc, GREATEST(0, v_line_gross - v_line_disc), COALESCE(NULLIF(TRIM(p_payment), ''), 'Card'), FALSE, auth.uid(), NOW()
    );

    v_total_gross := v_total_gross + v_line_gross;
    v_total_disc := v_total_disc + v_line_disc;
    v_total_units := v_total_units + v_qty;
  END LOOP;

  v_total_net := GREATEST(0, ROUND(v_total_gross - v_total_disc, 2));

  SELECT sales_record_id INTO v_daily_id
  FROM public.sales_daily_v2
  WHERE mall_id = p_mall_id AND store_id = p_store_id AND report_date = v_today
  ORDER BY created_at DESC LIMIT 1 FOR UPDATE;

  IF v_daily_id IS NOT NULL THEN
    UPDATE public.sales_daily_v2
    SET store_name = COALESCE(store_name, v_store.store_name),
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
    auth.uid(), p_mall_id, 'sales', 'record_sale',
    jsonb_build_object('sale_id', v_sale_id, 'store_id', p_store_id, 'units_sold', v_total_units, 'gross_sales_inr', v_total_gross, 'discount_inr', v_total_disc, 'net_sales_inr', v_total_net, 'payment', p_payment)
  );

  PERFORM public.refresh_dashboard_kpis_snapshot(p_mall_id, v_today);

  RETURN jsonb_build_object('sale_id', v_sale_id, 'mall_id', p_mall_id, 'store_id', p_store_id, 'units_sold', v_total_units, 'gross_sales_inr', v_total_gross, 'net_sales_inr', v_total_net);
END;
$$;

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
AS $$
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
  IF auth.uid() IS NULL OR NOT public.has_mall_access(p_mall_id) THEN
    RAISE EXCEPTION 'Access denied: you do not have access to mall %', p_mall_id USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('Admin', 'Mall Manager', 'Staff') THEN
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
      SELECT * INTO v_inv FROM public.inventory_v2 WHERE mall_id = p_mall_id AND inventory_id = (v_item ->> 'inventory_id') FOR UPDATE;
    ELSE
      SELECT * INTO v_inv FROM public.inventory_v2 WHERE mall_id = p_mall_id AND store_id = p_store_id AND sku_id = (v_item ->> 'sku_id') ORDER BY updated_at DESC LIMIT 1 FOR UPDATE;
    END IF;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'SKU % not found', COALESCE(v_item ->> 'sku_id', v_item ->> 'inventory_id') USING ERRCODE = 'P0002';
    END IF;
    IF v_inv.store_id <> p_store_id THEN
      RAISE EXCEPTION 'SKU % belongs to store %, not %', v_inv.sku_id, v_inv.store_id, p_store_id USING ERRCODE = '22023';
    END IF;

    v_unit_price := COALESCE(NULLIF((v_item ->> 'unit_price')::NUMERIC, 0), v_inv.selling_price_inr, v_inv.mrp_inr, v_inv.unit_cost_inr, 0);
    v_line_refund := ROUND(v_unit_price * v_qty, 2);

    UPDATE public.inventory_v2
    SET qty_on_hand = COALESCE(qty_on_hand, 0) + v_qty,
        qty_available = COALESCE(qty_available, 0) + v_qty,
        stock_status = public.compute_stock_status_label(COALESCE(qty_available, 0) + v_qty, reorder_point, expiry_date),
        updated_at = NOW()
    WHERE mall_id = p_mall_id AND inventory_id = v_inv.inventory_id;

    INSERT INTO public.sales_items_v2 (
      id, sale_id, mall_id, store_id, inventory_id, sku_id, product_name,
      qty, unit_price, discount, line_total, payment_method, is_return, recorded_by, sold_at
    ) VALUES (
      v_return_id || '-' || v_idx, v_return_id, p_mall_id, p_store_id, v_inv.inventory_id, v_inv.sku_id, v_inv.product_name,
      -v_qty, v_unit_price, 0, -v_line_refund, COALESCE(NULLIF(TRIM(p_reason), ''), 'Customer Return'), TRUE, auth.uid(), NOW()
    );

    v_total_refund := v_total_refund + v_line_refund;
    v_total_units := v_total_units + v_qty;
  END LOOP;

  SELECT sales_record_id INTO v_daily_id
  FROM public.sales_daily_v2
  WHERE mall_id = p_mall_id AND store_id = p_store_id AND report_date = v_today
  ORDER BY created_at DESC LIMIT 1 FOR UPDATE;

  IF v_daily_id IS NOT NULL THEN
    UPDATE public.sales_daily_v2
    SET returns_refunds_inr = COALESCE(returns_refunds_inr, 0) + v_total_refund,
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
    auth.uid(), p_mall_id, 'sales', 'record_return',
    jsonb_build_object('return_id', v_return_id, 'store_id', p_store_id, 'units_returned', v_total_units, 'returns_inr', v_total_refund, 'reason', p_reason)
  );

  PERFORM public.refresh_dashboard_kpis_snapshot(p_mall_id, v_today);

  RETURN jsonb_build_object('return_id', v_return_id, 'units_returned', v_total_units, 'returns_inr', v_total_refund);
END;
$$;

CREATE OR REPLACE FUNCTION public.manage_tenant_lifecycle(
  p_mall_id TEXT,
  p_store_id TEXT,
  p_action TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := public.current_user_role();
  v_inv_cnt INTEGER := 0;
  v_sales_cnt INTEGER := 0;
  v_po_cnt INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_mall_access(p_mall_id) THEN
    RAISE EXCEPTION 'Access denied: you do not have access to mall %', p_mall_id USING ERRCODE = '42501';
  END IF;
  IF v_role NOT IN ('Admin', 'Mall Manager') THEN
    RAISE EXCEPTION 'Permission denied: only Admin or Mall Manager can manage tenant status' USING ERRCODE = '42501';
  END IF;

  SELECT COUNT(*)::INTEGER INTO v_inv_cnt FROM public.inventory_v2 WHERE mall_id = p_mall_id AND store_id = p_store_id;
  SELECT COUNT(*)::INTEGER INTO v_sales_cnt FROM public.sales_daily_v2 WHERE mall_id = p_mall_id AND store_id = p_store_id;
  SELECT COUNT(*)::INTEGER INTO v_po_cnt FROM public.reordering_v2 WHERE mall_id = p_mall_id AND store_id = p_store_id;

  IF p_action = 'check_delete' OR p_action = 'delete' THEN
    IF (v_inv_cnt + v_sales_cnt + v_po_cnt) > 0 THEN
      RAISE EXCEPTION 'Cannot delete store %: % inventory, % sales, and % PO record(s) are linked. Deactivate the tenant instead.',
        p_store_id, v_inv_cnt, v_sales_cnt, v_po_cnt USING ERRCODE = '23503';
    END IF;
    RETURN jsonb_build_object('can_delete', TRUE, 'store_id', p_store_id);
  ELSIF p_action = 'deactivate' THEN
    UPDATE public.tenants_v2 SET is_active = FALSE, unit_status = 'Inactive', deactivated_at = NOW(), updated_at = NOW() WHERE mall_id = p_mall_id AND store_id = p_store_id;
    INSERT INTO public.audit_logs (user_id, mall_id, category, action, details) VALUES (auth.uid(), p_mall_id, 'tenants', 'deactivate_tenant', jsonb_build_object('store_id', p_store_id));
    RETURN jsonb_build_object('store_id', p_store_id, 'is_active', FALSE, 'unit_status', 'Inactive');
  ELSIF p_action = 'reactivate' THEN
    UPDATE public.tenants_v2 SET is_active = TRUE, unit_status = 'Active', deactivated_at = NULL, updated_at = NOW() WHERE mall_id = p_mall_id AND store_id = p_store_id;
    INSERT INTO public.audit_logs (user_id, mall_id, category, action, details) VALUES (auth.uid(), p_mall_id, 'tenants', 'reactivate_tenant', jsonb_build_object('store_id', p_store_id));
    RETURN jsonb_build_object('store_id', p_store_id, 'is_active', TRUE, 'unit_status', 'Active');
  ELSE
    RAISE EXCEPTION 'Unsupported action: %', p_action USING ERRCODE = '22023';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.refresh_dashboard_kpis_snapshot(
  p_mall_id TEXT DEFAULT NULL,
  p_snapshot_date DATE DEFAULT CURRENT_DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_upserted INTEGER := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required to refresh KPI snapshots' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(TRIM(COALESCE(p_mall_id, '')), '') IS NOT NULL AND p_mall_id <> 'ALL' THEN
    IF NOT public.has_mall_access(p_mall_id) THEN
      RAISE EXCEPTION 'Access denied: you do not have access to mall %', p_mall_id USING ERRCODE = '42501';
    END IF;
  END IF;

  INSERT INTO public.dashboard_kpis_v2 (
    snapshot_date, mall_id, mall_name, period_type, store_id, store_name,
    floor, brand_category, unit_status, mtd_net_sales_inr,
    monthly_mg_rent_inr, ar_overdue_inr, inventory_health_score, stockout_risk_skus
  )
  SELECT
    p_snapshot_date, s.mall_id, s.mall_name, 'daily', s.store_id, s.store_name,
    s.floor, s.brand_category, s.unit_status, s.sales_mtd_inr,
    COALESCE(s.monthly_mg_rent_inr, 0), COALESCE(s.current_ar_overdue_inr, 0),
    s.live_stock_health_pct, s.low_stock_sku_count
  FROM public.tenants_v2 s_base
  JOIN public.v_store_summary s ON s.mall_id = s_base.mall_id AND s.store_id = s_base.store_id
  WHERE public.has_mall_access(s.mall_id)
    AND (p_mall_id IS NULL OR p_mall_id = 'ALL' OR s.mall_id = p_mall_id)
  ON CONFLICT (snapshot_date, mall_id, store_id) DO UPDATE SET
    store_name = EXCLUDED.store_name,
    unit_status = EXCLUDED.unit_status,
    mtd_net_sales_inr = EXCLUDED.mtd_net_sales_inr,
    ar_overdue_inr = EXCLUDED.ar_overdue_inr,
    inventory_health_score = EXCLUDED.inventory_health_score,
    stockout_risk_skus = EXCLUDED.stockout_risk_skus;

  GET DIAGNOSTICS v_upserted = ROW_COUNT;

  RETURN jsonb_build_object('snapshot_date', p_snapshot_date, 'stores_refreshed', v_upserted);
END;
$$;


-- =============================================================================
-- 5. Admin Governance RPCs (Assign / Revoke Mall, Role Updates, Invite User)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.admin_assign_user_mall(
  p_target_user_id UUID,
  p_mall_id TEXT,
  p_mall_role TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_uid UUID := auth.uid();
  v_caller_role TEXT := public.current_user_role();
  v_clean_mall TEXT := UPPER(TRIM(COALESCE(p_mall_id, '')));
  v_target_email TEXT;
BEGIN
  IF v_caller_uid IS NULL OR v_caller_role <> 'Admin' THEN
    RAISE EXCEPTION 'Permission denied: only an Admin can assign mall access' USING ERRCODE = '42501';
  END IF;
  IF v_clean_mall = '' OR v_clean_mall = 'ALL' THEN
    RAISE EXCEPTION 'Invalid mall_id "%"', p_mall_id USING ERRCODE = '22023';
  END IF;
  IF p_mall_role IS NOT NULL AND p_mall_role NOT IN ('Admin', 'Mall Manager', 'Staff') THEN
    RAISE EXCEPTION 'Invalid role "%"', p_mall_role USING ERRCODE = '22023';
  END IF;

  SELECT email INTO v_target_email FROM public.profiles WHERE id = p_target_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User profile % not found', p_target_user_id USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.user_malls (user_id, mall_id, role, active, revoked_at)
  VALUES (p_target_user_id, v_clean_mall, p_mall_role, TRUE, NULL)
  ON CONFLICT (user_id, mall_id) DO UPDATE SET
    active = TRUE,
    revoked_at = NULL,
    role = COALESCE(EXCLUDED.role, user_malls.role);

  INSERT INTO public.audit_logs (user_id, mall_id, category, action, details)
  VALUES (
    v_caller_uid, v_clean_mall, 'security', 'admin_assign_user_mall',
    jsonb_build_object('target_user_id', p_target_user_id, 'target_email', v_target_email, 'mall_id', v_clean_mall, 'role', p_mall_role)
  );

  RETURN jsonb_build_object('user_id', p_target_user_id, 'mall_id', v_clean_mall, 'active', TRUE);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_revoke_user_mall(
  p_target_user_id UUID,
  p_mall_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_uid UUID := auth.uid();
  v_caller_role TEXT := public.current_user_role();
  v_clean_mall TEXT := UPPER(TRIM(COALESCE(p_mall_id, '')));
  v_remaining INTEGER := 0;
BEGIN
  IF v_caller_uid IS NULL OR v_caller_role <> 'Admin' THEN
    RAISE EXCEPTION 'Permission denied: only an Admin can revoke mall access' USING ERRCODE = '42501';
  END IF;

  -- Prevent Admin from locking themselves out if they hold no platform flag and only one mall
  IF p_target_user_id = v_caller_uid THEN
    SELECT COUNT(*) INTO v_remaining
    FROM public.user_malls
    WHERE user_id = v_caller_uid AND mall_id <> v_clean_mall AND active = TRUE;
    IF v_remaining = 0 THEN
      RAISE EXCEPTION 'Cannot remove your own last assigned mall (prevents Admin lockout)' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Soft-revoke (active = FALSE) avoids DELETE while preserving access history
  UPDATE public.user_malls
  SET active = FALSE, revoked_at = NOW()
  WHERE user_id = p_target_user_id AND mall_id = v_clean_mall;

  INSERT INTO public.audit_logs (user_id, mall_id, category, action, details)
  VALUES (
    v_caller_uid, v_clean_mall, 'security', 'admin_revoke_user_mall',
    jsonb_build_object('target_user_id', p_target_user_id, 'mall_id', v_clean_mall)
  );

  RETURN jsonb_build_object('user_id', p_target_user_id, 'mall_id', v_clean_mall, 'active', FALSE);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_user_role(
  p_target_user_id UUID,
  p_new_role TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_uid UUID := auth.uid();
  v_caller_role TEXT := public.current_user_role();
  v_target RECORD;
  v_other_admins INTEGER := 0;
BEGIN
  IF v_caller_uid IS NULL OR v_caller_role <> 'Admin' THEN
    RAISE EXCEPTION 'Permission denied: only an Admin can assign or change user roles' USING ERRCODE = '42501';
  END IF;
  IF p_new_role NOT IN ('Admin', 'Mall Manager', 'Staff') THEN
    RAISE EXCEPTION 'Invalid role "%". Allowed roles: Admin, Mall Manager, Staff', p_new_role USING ERRCODE = '22023';
  END IF;

  SELECT id, email, full_name, display_name, role INTO v_target FROM public.profiles WHERE id = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User profile % not found', p_target_user_id USING ERRCODE = 'P0002';
  END IF;

  IF p_target_user_id = v_caller_uid AND v_target.role = 'Admin' AND p_new_role <> 'Admin' THEN
    SELECT COUNT(*) INTO v_other_admins FROM public.profiles WHERE role = 'Admin' AND id <> v_caller_uid;
    IF v_other_admins = 0 THEN
      RAISE EXCEPTION 'Cannot remove Admin role from the last remaining Admin account' USING ERRCODE = '42501';
    END IF;
  END IF;

  UPDATE public.profiles SET role = p_new_role, updated_at = NOW() WHERE id = p_target_user_id;

  INSERT INTO public.audit_logs (user_id, mall_id, category, action, details)
  VALUES (
    v_caller_uid, 'ALL', 'security', 'admin_change_user_role',
    jsonb_build_object('target_user_id', p_target_user_id, 'target_email', v_target.email, 'previous_role', v_target.role, 'new_role', p_new_role)
  );

  RETURN jsonb_build_object('id', p_target_user_id, 'email', v_target.email, 'previous_role', v_target.role, 'role', p_new_role);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_create_mall_invite(
  p_email TEXT,
  p_mall_id TEXT,
  p_role TEXT DEFAULT 'Staff'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_uid UUID := auth.uid();
  v_caller_role TEXT := public.current_user_role();
  v_clean_email TEXT := LOWER(TRIM(COALESCE(p_email, '')));
  v_clean_mall TEXT := UPPER(TRIM(COALESCE(p_mall_id, '')));
  v_existing_profile RECORD;
  v_invite_id BIGINT;
BEGIN
  IF v_caller_uid IS NULL OR v_caller_role <> 'Admin' THEN
    RAISE EXCEPTION 'Permission denied: only an Admin can invite users to malls' USING ERRCODE = '42501';
  END IF;
  IF v_clean_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Please provide a valid work email address' USING ERRCODE = '22023';
  END IF;
  IF v_clean_mall = '' OR v_clean_mall = 'ALL' THEN
    RAISE EXCEPTION 'Please select a valid target mall' USING ERRCODE = '22023';
  END IF;
  IF p_role NOT IN ('Admin', 'Mall Manager', 'Staff') THEN
    RAISE EXCEPTION 'Invalid invite role "%"', p_role USING ERRCODE = '22023';
  END IF;

  -- If user already has an account, assign mall immediately & log invite as Accepted
  SELECT id, role INTO v_existing_profile FROM public.profiles WHERE LOWER(email) = v_clean_email LIMIT 1;
  IF FOUND THEN
    PERFORM public.admin_assign_user_mall(v_existing_profile.id, v_clean_mall, p_role);
    IF p_role IS DISTINCT FROM v_existing_profile.role THEN
      PERFORM public.admin_update_user_role(v_existing_profile.id, p_role);
    END IF;
    RETURN jsonb_build_object('email', v_clean_email, 'mall_id', v_clean_mall, 'role', p_role, 'existing_user_assigned', TRUE);
  END IF;

  INSERT INTO public.mall_invites (email, mall_id, assigned_role, invited_by, status)
  VALUES (v_clean_email, v_clean_mall, p_role, v_caller_uid, 'Pending')
  RETURNING id INTO v_invite_id;

  INSERT INTO public.audit_logs (user_id, mall_id, category, action, details)
  VALUES (
    v_caller_uid, v_clean_mall, 'security', 'admin_invite_user',
    jsonb_build_object('invite_id', v_invite_id, 'email', v_clean_email, 'mall_id', v_clean_mall, 'role', p_role)
  );

  RETURN jsonb_build_object('invite_id', v_invite_id, 'email', v_clean_email, 'mall_id', v_clean_mall, 'role', p_role, 'existing_user_assigned', FALSE);
END;
$$;


-- =============================================================================
-- 6. Grants & Existing Users Safety Seed (Never Lock Out Current Users)
-- =============================================================================

GRANT SELECT, INSERT, UPDATE ON public.user_malls TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.mall_invites TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.mall_invites_id_seq TO authenticated;

REVOKE EXECUTE ON FUNCTION public.has_mall_access(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_mall_access(TEXT) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_assign_user_mall(UUID, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_revoke_user_mall(UUID, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_create_mall_invite(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_update_user_role(UUID, TEXT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.admin_assign_user_mall(UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_revoke_user_mall(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_mall_invite(TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_user_role(UUID, TEXT) TO authenticated;

-- Assign all pre-existing profiles (including Admin account) to MALL-001 safely.
-- Any future public signups without a mall_invites row start with zero rows in user_malls.
INSERT INTO public.user_malls (user_id, mall_id, role, active)
SELECT p.id, 'MALL-001', p.role, TRUE
FROM public.profiles p
ON CONFLICT (user_id, mall_id) DO NOTHING;
