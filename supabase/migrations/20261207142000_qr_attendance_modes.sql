CREATE OR REPLACE FUNCTION public.scms_qr_member_matches_by_mode(
  p_code uuid, p_user uuid, p_digits text, p_mode text
) RETURNS TABLE (
  member_id uuid, club_id uuid, branch_id uuid, full_name text, member_no text,
  branch_name text, avatar_url text, avatar_owner uuid, can_link_parent boolean
) LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT m.id, m.club_id, m.branch_id, m.full_name, m.member_no,
    coalesce(b.display_name, b.name, c.display_name, c.name), member_profile.avatar_url, member_profile.id,
    (p_mode = 'staff') AND public.scms_qr_attendance_staff(p_user, m.club_id, m.branch_id, true)
  FROM public.scms_attendance_qr_codes qr
  JOIN public.clubs c ON c.id = qr.club_id
  JOIN public.members m ON m.club_id = qr.club_id AND (qr.branch_id IS NULL OR m.branch_id = qr.branch_id)
  LEFT JOIN public.club_branches b ON b.id = m.branch_id AND b.club_id = m.club_id
  LEFT JOIN public.profiles member_profile ON member_profile.id = coalesce(m.profile_id, m.id)
  WHERE qr.code = p_code AND lower(m.status) = 'active'
    AND NOT EXISTS (
      SELECT 1 FROM public.profiles actor
      WHERE actor.id = p_user AND (
        actor.status IN ('INACTIVE', 'SUSPENDED')
        OR (actor.status = 'PENDING' AND (p_mode = 'staff' OR NOT EXISTS (
          SELECT 1 FROM public.guardian_relationships guardian
          WHERE guardian.child_member_id = m.id AND guardian.guardian_profile_id = p_user
        )))
      )
    )
    AND CASE WHEN p_mode = 'parent' THEN
      EXISTS (
        SELECT 1 FROM public.guardian_relationships g
        WHERE g.child_member_id = m.id AND g.guardian_profile_id = p_user
      )
      AND (
        EXISTS (
          SELECT 1 FROM public.profiles parent_profile
          WHERE parent_profile.id = p_user AND (
            (btrim(parent_profile.ic_passport) !~* '^TMP[-:]'
             AND right(regexp_replace(parent_profile.ic_passport, '[^0-9]', '', 'g'), 4) = p_digits)
            OR right(regexp_replace(parent_profile.phone, '[^0-9]', '', 'g'), 4) = p_digits
          )
        ) OR EXISTS (
          SELECT 1 FROM public.guardian_relationships saved
          JOIN public.members child ON child.id = saved.child_member_id AND child.club_id = qr.club_id
          WHERE saved.guardian_profile_id = p_user AND (
            saved.guardian_ic_last4 = p_digits
            OR right(regexp_replace(saved.phone, '[^0-9]', '', 'g'), 4) = p_digits
          )
        )
      )
    WHEN p_mode IN ('self', 'staff') THEN
      btrim(m.ic_passport) !~* '^TMP[-:]'
      AND right(regexp_replace(m.ic_passport, '[^0-9]', '', 'g'), 4) = p_digits
      AND CASE WHEN p_mode = 'staff' THEN
        public.scms_qr_attendance_staff(p_user, m.club_id, m.branch_id, false)
      ELSE m.profile_id = p_user OR m.id = p_user END
    ELSE false END;
$$;

CREATE OR REPLACE FUNCTION public.scms_qr_attendance_workflow_by_mode(
  p_code uuid, p_user uuid, p_digits text, p_mode text,
  p_action text, p_member uuid, p_parent_email text
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  attempts public.scms_qr_lookup_attempts%ROWTYPE;
  candidates jsonb;
  selected record;
  mark public.scms_daily_attendance%ROWTYPE;
  verified_member boolean := false;
  scan_time timestamptz;
  attendance_day date;
  outcome text;
BEGIN
  IF p_user IS NULL OR (p_mode IS NULL OR p_mode NOT IN ('self', 'parent', 'staff')) OR p_digits IS NULL OR p_digits !~ '^[0-9]{4}$'
    OR p_action IS NULL OR p_action NOT IN ('lookup', 'in', 'out', 'photo', 'link')
    OR (p_action <> 'lookup' AND p_member IS NULL) THEN
    RETURN jsonb_build_object('outcome', 'invalid');
  END IF;

  IF p_action = 'link' THEN
    IF p_mode <> 'staff' THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;
    RETURN public.scms_qr_attendance_workflow(p_code, p_user, p_digits, true, p_action, p_member, p_parent_email);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.scms_attendance_qr_codes WHERE code = p_code) THEN
    RETURN jsonb_build_object('outcome', 'unknown_code');
  END IF;

  INSERT INTO public.scms_qr_lookup_attempts (user_id, reset_at)
    VALUES (p_user, now() + interval '5 minutes') ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO attempts FROM public.scms_qr_lookup_attempts WHERE user_id = p_user FOR UPDATE;
  IF attempts.reset_at <= clock_timestamp() THEN
    UPDATE public.scms_qr_lookup_attempts SET failures = 0, reset_at = clock_timestamp() + interval '5 minutes'
    WHERE user_id = p_user RETURNING * INTO attempts;
  END IF;
  IF attempts.failures >= 8 THEN RETURN jsonb_build_object('outcome', 'wait'); END IF;

  IF p_action = 'lookup' THEN
    SELECT jsonb_agg(to_jsonb(candidate)) INTO candidates FROM (
      SELECT * FROM public.scms_qr_member_matches_by_mode(p_code, p_user, p_digits, p_mode)
      ORDER BY full_name, member_id LIMIT 21
    ) candidate;
    IF coalesce(jsonb_array_length(candidates), 0) > 20 THEN
      RETURN jsonb_build_object('outcome', 'too_many');
    END IF;

    IF candidates IS NOT NULL THEN RETURN jsonb_build_object('outcome', 'matched', 'candidates', candidates); END IF;
  ELSE
    -- Serialize attendance and link writes for a member, then recheck the current scope and ID.
    PERFORM m.id FROM public.members m WHERE m.id = p_member AND EXISTS (
      SELECT 1 FROM public.scms_qr_member_matches_by_mode(p_code, p_user, p_digits, p_mode) x WHERE x.member_id = m.id
    ) FOR NO KEY UPDATE;
    IF FOUND THEN
      SELECT * INTO selected FROM public.scms_qr_member_matches_by_mode(p_code, p_user, p_digits, p_mode)
      WHERE member_id = p_member;
      verified_member := FOUND;
    END IF;
    IF verified_member THEN
      IF p_action = 'photo' THEN
        IF p_mode <> 'staff' THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;
        RETURN jsonb_build_object('outcome', 'photo_allowed', 'club_id', selected.club_id);
      END IF;

      scan_time := clock_timestamp();
      attendance_day := (scan_time AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
      IF p_action = 'in' THEN
        INSERT INTO public.scms_daily_attendance AS daily (
          club_id, branch_id, member_id, attendance_date, status, recorded_by, updated_at, checked_in_at, checked_in_by
        ) VALUES (
          selected.club_id, selected.branch_id, p_member, attendance_day, 'Present', p_user, scan_time, scan_time, p_user
        )
        ON CONFLICT (club_id, branch_id, attendance_date, member_id) DO UPDATE
          SET checked_in_at = excluded.checked_in_at, checked_in_by = excluded.checked_in_by, updated_at = excluded.updated_at
          WHERE daily.checked_in_at IS NULL AND daily.status IN ('Present', 'Late')
        RETURNING * INTO mark;
        IF FOUND THEN outcome := 'checked_in'; END IF;
      ELSE
        UPDATE public.scms_daily_attendance
        SET checked_out_at = greatest(scan_time, checked_in_at), checked_out_by = p_user, updated_at = scan_time
        WHERE club_id = selected.club_id AND branch_id IS NOT DISTINCT FROM selected.branch_id
          AND member_id = p_member AND attendance_date = attendance_day
          AND checked_in_at IS NOT NULL AND checked_out_at IS NULL
        RETURNING * INTO mark;
        IF FOUND THEN outcome := 'checked_out'; END IF;
      END IF;
      IF outcome IS NULL THEN
        SELECT * INTO mark FROM public.scms_daily_attendance
        WHERE club_id = selected.club_id AND branch_id IS NOT DISTINCT FROM selected.branch_id
          AND member_id = p_member AND attendance_date = attendance_day;
        outcome := CASE
          WHEN p_action = 'in' AND mark.checked_in_at IS NOT NULL THEN 'already_in'
          WHEN p_action = 'in' THEN 'existing_mark'
          WHEN mark.checked_out_at IS NOT NULL THEN 'already_out'
          ELSE 'check_in_required'
        END;
      END IF;
      RETURN jsonb_build_object('outcome', outcome, 'checked_in_at', mark.checked_in_at, 'checked_out_at', mark.checked_out_at);
    END IF;
  END IF;

  UPDATE public.scms_qr_lookup_attempts SET failures = failures + 1 WHERE user_id = p_user;
  RETURN jsonb_build_object('outcome', 'no_match');
END;
$$;

REVOKE ALL ON FUNCTION public.scms_qr_member_matches_by_mode(uuid, uuid, text, text),
  public.scms_qr_attendance_workflow_by_mode(uuid, uuid, text, text, text, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scms_qr_member_matches_by_mode(uuid, uuid, text, text),
  public.scms_qr_attendance_workflow_by_mode(uuid, uuid, text, text, text, uuid, text)
  TO service_role;
