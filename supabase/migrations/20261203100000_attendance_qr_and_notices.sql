CREATE TABLE public.scms_attendance_qr_sessions (
  token_hash text PRIMARY KEY,
  club_id uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.club_branches(id) ON DELETE CASCADE,
  created_by uuid NOT NULL,
  attendance_date date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '15 minutes')
);

CREATE TABLE public.scms_club_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.club_branches(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_by uuid NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz
);

CREATE INDEX scms_club_notices_active
  ON public.scms_club_notices (club_id, branch_id, published_at DESC)
  WHERE withdrawn_at IS NULL;

ALTER TABLE public.scms_attendance_qr_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scms_club_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scms_attendance_qr_sessions, public.scms_club_notices
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.scms_attendance_qr_sessions TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.scms_club_notices TO service_role;

CREATE FUNCTION public.scms_check_in_with_qr(p_token_hash text, p_user_id uuid)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  session_row public.scms_attendance_qr_sessions%ROWTYPE;
  member_row public.members%ROWTYPE;
  matching_members uuid[];
  attendance_day date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
BEGIN
  SELECT * INTO session_row
  FROM public.scms_attendance_qr_sessions
  WHERE token_hash = p_token_hash AND expires_at > now()
    AND attendance_date = attendance_day;
  IF NOT FOUND THEN
    RETURN 'expired';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_user_id AND status IN ('PENDING', 'INACTIVE', 'SUSPENDED')
  ) THEN
    RETURN 'ineligible';
  END IF;

  SELECT array_agg(candidate.id) INTO matching_members
  FROM (
    SELECT id FROM public.members
    WHERE club_id = session_row.club_id
      AND (session_row.branch_id IS NULL OR branch_id = session_row.branch_id)
      AND (profile_id = p_user_id OR id = p_user_id)
      AND lower(status) = 'active'
    ORDER BY id LIMIT 2 FOR SHARE
  ) candidate;
  IF coalesce(cardinality(matching_members), 0) <> 1 THEN
    RETURN 'ineligible';
  END IF;

  SELECT * INTO member_row FROM public.members WHERE id = matching_members[1];
  INSERT INTO public.scms_daily_attendance (
    club_id, branch_id, member_id, attendance_date, status, recorded_by
  ) VALUES (
    session_row.club_id, member_row.branch_id, member_row.id, attendance_day, 'Present', p_user_id
  ) ON CONFLICT (club_id, branch_id, attendance_date, member_id) DO NOTHING;
  IF FOUND THEN
    RETURN 'recorded';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.scms_daily_attendance
    WHERE club_id = session_row.club_id AND branch_id IS NOT DISTINCT FROM member_row.branch_id
      AND member_id = member_row.id AND attendance_date = attendance_day
      AND status IN ('Present', 'Late')
  ) THEN
    RETURN 'already_checked_in';
  END IF;
  RETURN 'existing_mark';
END;
$$;

REVOKE ALL ON FUNCTION public.scms_check_in_with_qr(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scms_check_in_with_qr(text, uuid) TO service_role;
