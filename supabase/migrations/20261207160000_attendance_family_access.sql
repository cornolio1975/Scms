CREATE OR REPLACE FUNCTION public.scms_save_attendance_family_access(
  p_actor uuid, p_club uuid, p_branch uuid, p_name text, p_email text,
  p_phone text, p_ic_last4 text, p_hash text, p_children uuid[],
  p_replace_code boolean, p_replace_children boolean
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  code_issued boolean;
BEGIN
  -- The existing registration function checks administrator and child scope
  -- and locks the parent row until this transaction commits.
  code_issued := public.scms_save_attendance_family(
    p_actor, p_club, p_branch, p_name, p_email, p_phone, p_ic_last4,
    p_hash, p_children, coalesce(p_replace_code, false) OR coalesce(p_replace_children, false)
  );

  IF p_replace_children THEN
    DELETE FROM public.scms_attendance_family_children links
    USING public.scms_attendance_families family
    WHERE links.family_id = family.id AND family.club_id = p_club
      AND family.branch_id = p_branch AND family.email = lower(btrim(p_email))
      AND NOT (links.member_id = ANY(p_children));
  END IF;

  RETURN code_issued;
END;
$$;

REVOKE ALL ON FUNCTION public.scms_save_attendance_family_access(
  uuid, uuid, uuid, text, text, text, text, text, uuid[], boolean, boolean
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scms_save_attendance_family_access(
  uuid, uuid, uuid, text, text, text, text, text, uuid[], boolean, boolean
) TO service_role;
GRANT DELETE ON public.scms_attendance_family_children TO service_role;
