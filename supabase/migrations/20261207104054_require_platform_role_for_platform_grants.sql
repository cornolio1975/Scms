-- Restrictive policies preserve existing rules for ordinary club roles.
CREATE POLICY scms_platform_grant_insert_guard
  ON public.user_roles AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (role::text NOT IN ('SUPERADMIN', 'SYSTEM_ADMIN', 'OBSERVER') OR public.is_superadmin());

CREATE POLICY scms_platform_grant_update_guard
  ON public.user_roles AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (role::text NOT IN ('SUPERADMIN', 'SYSTEM_ADMIN', 'OBSERVER') OR public.is_superadmin())
  WITH CHECK (role::text NOT IN ('SUPERADMIN', 'SYSTEM_ADMIN', 'OBSERVER') OR public.is_superadmin());

CREATE POLICY scms_platform_grant_delete_guard
  ON public.user_roles AS RESTRICTIVE FOR DELETE TO authenticated
  USING (role::text NOT IN ('SUPERADMIN', 'SYSTEM_ADMIN', 'OBSERVER') OR public.is_superadmin());

-- Privileged writes and global profile lookup belong to trusted server handlers.
-- Resolve overloads from the catalog for installations with legacy RPCs.
DO $$
DECLARE
  target regprocedure;
BEGIN
  FOR target IN
    SELECT p.oid::regprocedure
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'assign_branch_manager_atomic', 'create_member_atomic', 'find_profile_by_email',
        'auto_confirm_email', 'guard_club_branch_update', 'guard_profile_email_immutable',
        'handle_new_user', 'rls_auto_enable'
      )
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', target);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', target);
  END LOOP;
END;
$$;
