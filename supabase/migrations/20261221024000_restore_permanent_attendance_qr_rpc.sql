-- Restore the permanent QR RPC without changing existing QR rows.
CREATE OR REPLACE FUNCTION public.scms_get_or_create_attendance_qr(p_club_id uuid, p_branch_id uuid)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  existing_code uuid;
BEGIN
  IF p_branch_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.club_branches WHERE id = p_branch_id AND club_id = p_club_id
  ) THEN
    RAISE EXCEPTION 'Branch does not belong to the club';
  END IF;

  SELECT code INTO existing_code FROM public.scms_attendance_qr_codes
  WHERE club_id = p_club_id AND branch_id IS NOT DISTINCT FROM p_branch_id;
  IF FOUND THEN RETURN existing_code; END IF;

  INSERT INTO public.scms_attendance_qr_codes (club_id, branch_id)
    VALUES (p_club_id, p_branch_id)
    ON CONFLICT (club_id, branch_id) DO NOTHING
    RETURNING code INTO existing_code;
  IF FOUND THEN RETURN existing_code; END IF;

  SELECT code INTO existing_code FROM public.scms_attendance_qr_codes
  WHERE club_id = p_club_id AND branch_id IS NOT DISTINCT FROM p_branch_id;
  RETURN existing_code;
END;
$$;

REVOKE ALL ON FUNCTION public.scms_get_or_create_attendance_qr(uuid, uuid)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scms_get_or_create_attendance_qr(uuid, uuid)
  TO service_role;

NOTIFY pgrst, 'reload schema';
