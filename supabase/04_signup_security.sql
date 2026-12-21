-- =============================================================================
-- Megastore — Script 4: Secure Sign Up, Anti-Escalation Guard & Admin Role RPC
-- Non-destructive migration: zero DROP, TRUNCATE, or DELETE statements.
-- Safe for existing users, profiles, tables, and operational data.
-- =============================================================================

-- 1. Enforce role = 'Staff' on every new signup (never trusts client metadata/form)
-- Safe guard: if Script 6 (mall_invites) is already installed, keep its superset trigger intact.
DO $m04_new_user$
BEGIN
  IF to_regclass('public.mall_invites') IS NULL THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.handle_new_user()
      RETURNS TRIGGER
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public
      AS $body$
      DECLARE
        v_display TEXT;
      BEGIN
        v_display := COALESCE(
          NULLIF(TRIM(NEW.raw_user_meta_data ->> 'full_name'), ''),
          NULLIF(TRIM(NEW.raw_user_meta_data ->> 'display_name'), ''),
          SPLIT_PART(COALESCE(NEW.email, 'User'), '@', 1)
        );

        -- Always assign least-privilege 'Staff' regardless of raw_user_meta_data contents.
        INSERT INTO public.profiles (id, email, full_name, display_name, role)
        VALUES (NEW.id, NEW.email, v_display, v_display, 'Staff')
        ON CONFLICT (id) DO NOTHING;

        RETURN NEW;
      END;
      $body$;
    $fn$;
  END IF;
END $m04_new_user$;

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


-- 2. Database-level trigger guard blocking any non-Admin role assignment/change
-- Safe guard: if Script 6 (user_malls / is_platform_admin guard) is already installed, preserve it.
DO $m04_role_guard$
BEGIN
  IF to_regclass('public.user_malls') IS NULL THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.enforce_profile_role_security()
      RETURNS TRIGGER
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public
      AS $body$
      DECLARE
        v_caller_uid UUID := auth.uid();
        v_caller_role TEXT := public.current_user_role();
      BEGIN
        -- Bypass trigger check only for internal Postgres / SQL Editor sessions (no PostgREST JWT)
        IF v_caller_uid IS NULL THEN
          RETURN NEW;
        END IF;

        IF TG_OP = 'INSERT' THEN
          IF v_caller_role <> 'Admin' AND NEW.role IS DISTINCT FROM 'Staff' THEN
            RAISE EXCEPTION 'Permission denied: new accounts must start with Staff role'
              USING ERRCODE = '42501';
          END IF;
          RETURN NEW;
        END IF;

        IF TG_OP = 'UPDATE' THEN
          IF NEW.role IS DISTINCT FROM OLD.role AND v_caller_role <> 'Admin' THEN
            RAISE EXCEPTION 'Permission denied: only an Admin may change user roles'
              USING ERRCODE = '42501';
          END IF;
          RETURN NEW;
        END IF;

        RETURN NEW;
      END;
      $body$;
    $fn$;
  END IF;
END $m04_role_guard$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'trg_profiles_role_guard'
  ) THEN
    CREATE TRIGGER trg_profiles_role_guard
      BEFORE INSERT OR UPDATE ON public.profiles
      FOR EACH ROW
      EXECUTE FUNCTION public.enforce_profile_role_security();
  END IF;
END $$;


-- 3. Verify RLS & least-privilege policies on public.profiles (idempotent)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'profiles_select_self_or_admin'
  ) THEN
    CREATE POLICY "profiles_select_self_or_admin" ON public.profiles
      FOR SELECT TO authenticated
      USING (id = auth.uid() OR public.current_user_role() = 'Admin');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'profiles_insert_self'
  ) THEN
    CREATE POLICY "profiles_insert_self" ON public.profiles
      FOR INSERT TO authenticated
      WITH CHECK (
        id = auth.uid()
        AND (role = 'Staff' OR public.current_user_role() = 'Admin')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'profiles_update_self_or_admin'
  ) THEN
    CREATE POLICY "profiles_update_self_or_admin" ON public.profiles
      FOR UPDATE TO authenticated
      USING (id = auth.uid() OR public.current_user_role() = 'Admin')
      WITH CHECK (
        public.current_user_role() = 'Admin'
        OR (id = auth.uid() AND role = public.current_user_role())
      );
  END IF;
END $$;


-- 4. Audited Admin-only RPC to promote/assign user roles ('Admin', 'Mall Manager', 'Staff')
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
    RAISE EXCEPTION 'Permission denied: only an Admin can assign or change user roles'
      USING ERRCODE = '42501';
  END IF;

  IF p_new_role NOT IN ('Admin', 'Mall Manager', 'Staff') THEN
    RAISE EXCEPTION 'Invalid role "%". Allowed roles: Admin, Mall Manager, Staff', p_new_role
      USING ERRCODE = '22023';
  END IF;

  SELECT id, email, full_name, display_name, role
  INTO v_target
  FROM public.profiles
  WHERE id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User profile % not found', p_target_user_id
      USING ERRCODE = 'P0002';
  END IF;

  IF p_target_user_id = v_caller_uid AND v_target.role = 'Admin' AND p_new_role <> 'Admin' THEN
    SELECT COUNT(*) INTO v_other_admins
    FROM public.profiles
    WHERE role = 'Admin' AND id <> v_caller_uid;

    IF v_other_admins = 0 THEN
      RAISE EXCEPTION 'Cannot remove Admin role from the last remaining Admin account'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  UPDATE public.profiles
  SET
    role = p_new_role,
    updated_at = NOW()
  WHERE id = p_target_user_id;

  INSERT INTO public.audit_logs (user_id, mall_id, category, action, details)
  VALUES (
    v_caller_uid,
    'ALL',
    'security',
    'admin_change_user_role',
    jsonb_build_object(
      'target_user_id', p_target_user_id,
      'target_email', v_target.email,
      'previous_role', v_target.role,
      'new_role', p_new_role
    )
  );

  RETURN jsonb_build_object(
    'id', p_target_user_id,
    'email', v_target.email,
    'previous_role', v_target.role,
    'role', p_new_role
  );
END;
$$;

-- Tighten privileges: zero anon access on profiles or admin role RPC
REVOKE EXECUTE ON FUNCTION public.admin_update_user_role(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_user_role(UUID, TEXT) TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
