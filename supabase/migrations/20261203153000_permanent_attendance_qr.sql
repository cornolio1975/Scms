CREATE TABLE public.scms_attendance_qr_codes (
  code uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.club_branches(id) ON DELETE CASCADE,
  UNIQUE NULLS NOT DISTINCT (club_id, branch_id)
);

ALTER TABLE public.scms_attendance_qr_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scms_attendance_qr_codes FROM public, anon, authenticated;
GRANT SELECT, INSERT ON public.scms_attendance_qr_codes TO service_role;

ALTER TABLE public.scms_daily_attendance
  ADD COLUMN checked_in_at timestamptz,
  ADD COLUMN checked_out_at timestamptz,
  ADD CONSTRAINT valid_attendance_check_out CHECK (
    checked_out_at IS NULL OR (checked_in_at IS NOT NULL AND checked_out_at >= checked_in_at)
  );

CREATE FUNCTION public.scms_get_or_create_attendance_qr(p_club_id uuid, p_branch_id uuid)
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

CREATE FUNCTION public.scms_record_attendance_qr(p_code uuid, p_user_id uuid, p_direction text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  qr public.scms_attendance_qr_codes%ROWTYPE;
  member_row public.members%ROWTYPE;
  mark public.scms_daily_attendance%ROWTYPE;
  matching_members uuid[];
  scan_time timestamptz := now();
  attendance_day date := (scan_time AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  outcome text;
BEGIN
  IF p_direction IS NULL OR p_direction NOT IN ('in', 'out') THEN
    RETURN jsonb_build_object('outcome', 'invalid');
  END IF;
  SELECT * INTO qr FROM public.scms_attendance_qr_codes WHERE code = p_code;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'unknown_code'); END IF;

  IF EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_user_id AND status IN ('PENDING', 'INACTIVE', 'SUSPENDED')
  ) THEN
    RETURN jsonb_build_object('outcome', 'ineligible');
  END IF;

  -- Serialize requests for the same member, including simultaneous in/out scans.
  SELECT array_agg(candidate.id) INTO matching_members FROM (
    SELECT id FROM public.members
    WHERE club_id = qr.club_id AND (qr.branch_id IS NULL OR branch_id = qr.branch_id)
      AND (profile_id = p_user_id OR id = p_user_id) AND lower(status) = 'active'
    ORDER BY id LIMIT 2 FOR NO KEY UPDATE
  ) candidate;
  IF coalesce(cardinality(matching_members), 0) <> 1 THEN
    RETURN jsonb_build_object('outcome', 'ineligible');
  END IF;

  SELECT * INTO member_row FROM public.members WHERE id = matching_members[1];
  -- Use the server timestamp after obtaining the member lock.
  scan_time := clock_timestamp();
  attendance_day := (scan_time AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  IF p_direction = 'in' THEN
    INSERT INTO public.scms_daily_attendance AS daily (
      club_id, branch_id, member_id, attendance_date, status, recorded_by, updated_at, checked_in_at
    ) VALUES (
      qr.club_id, member_row.branch_id, member_row.id, attendance_day, 'Present', p_user_id, scan_time, scan_time
    )
    ON CONFLICT (club_id, branch_id, attendance_date, member_id) DO UPDATE
      SET checked_in_at = excluded.checked_in_at, updated_at = excluded.updated_at
      WHERE daily.checked_in_at IS NULL AND daily.status IN ('Present', 'Late')
    RETURNING * INTO mark;
    IF FOUND THEN outcome := 'checked_in'; END IF;
  ELSE
    UPDATE public.scms_daily_attendance
    SET checked_out_at = greatest(scan_time, checked_in_at), updated_at = scan_time
    WHERE club_id = qr.club_id AND branch_id IS NOT DISTINCT FROM member_row.branch_id
      AND member_id = member_row.id AND attendance_date = attendance_day
      AND checked_in_at IS NOT NULL AND checked_out_at IS NULL
    RETURNING * INTO mark;
    IF FOUND THEN outcome := 'checked_out'; END IF;
  END IF;

  IF outcome IS NULL THEN
    SELECT * INTO mark FROM public.scms_daily_attendance
    WHERE club_id = qr.club_id AND branch_id IS NOT DISTINCT FROM member_row.branch_id
      AND member_id = member_row.id AND attendance_date = attendance_day;
    outcome := CASE
      WHEN p_direction = 'in' AND mark.checked_in_at IS NOT NULL THEN 'already_in'
      WHEN p_direction = 'in' THEN 'existing_mark'
      WHEN mark.checked_out_at IS NOT NULL THEN 'already_out'
      ELSE 'check_in_required'
    END;
  END IF;
  RETURN jsonb_build_object('outcome', outcome, 'checked_in_at', mark.checked_in_at, 'checked_out_at', mark.checked_out_at);
END;
$$;

CREATE FUNCTION public.scms_attendance_report_summary(
  p_club_id uuid, p_branch_id uuid, p_start date, p_end date, p_threshold integer
)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH marks AS (
    SELECT branch_id, member_id, attendance_date, status
    FROM public.scms_daily_attendance
    WHERE club_id = p_club_id AND (p_branch_id IS NULL OR branch_id = p_branch_id)
      AND attendance_date BETWEEN p_start AND p_end
  ), totals AS (
    SELECT count(*) FILTER (WHERE status = 'Present') AS present,
      count(*) FILTER (WHERE status = 'Late') AS late,
      count(*) FILTER (WHERE status = 'Absent') AS absent,
      count(*) FILTER (WHERE status = 'Excused') AS excused
    FROM marks
  ), warnings AS (
    SELECT m.id, m.full_name, m.member_no, m.guardian_phone, m.phone,
      count(DISTINCT marks.attendance_date) AS absence_days
    FROM marks
    JOIN public.members m ON m.id = marks.member_id AND m.club_id = p_club_id
      AND m.branch_id IS NOT DISTINCT FROM marks.branch_id
    WHERE marks.status = 'Absent' AND lower(m.status) = 'active'
    GROUP BY m.id
    HAVING count(DISTINCT marks.attendance_date) >= p_threshold
  )
  SELECT jsonb_build_object(
    'totals', to_jsonb(totals),
    'warnings', coalesce((SELECT jsonb_agg(to_jsonb(w) ORDER BY w.absence_days DESC, w.full_name, w.id) FROM warnings w), '[]'::jsonb)
  )
  FROM totals;
$$;

REVOKE ALL ON FUNCTION public.scms_get_or_create_attendance_qr(uuid, uuid),
  public.scms_record_attendance_qr(uuid, uuid, text),
  public.scms_attendance_report_summary(uuid, uuid, date, date, integer)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scms_get_or_create_attendance_qr(uuid, uuid),
  public.scms_record_attendance_qr(uuid, uuid, text),
  public.scms_attendance_report_summary(uuid, uuid, date, date, integer)
  TO service_role;
