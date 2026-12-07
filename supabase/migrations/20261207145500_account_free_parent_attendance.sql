CREATE TABLE public.scms_attendance_families (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES public.club_branches(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  email text NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  phone text NOT NULL CHECK (phone ~ '^[0-9]{7,15}$'),
  ic_last4 text NOT NULL CHECK (ic_last4 ~ '^[0-9]{4}$'),
  access_hash text NOT NULL UNIQUE CHECK (access_hash ~ '^[a-f0-9]{64}$'),
  failures integer NOT NULL DEFAULT 0,
  reset_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (club_id, branch_id, email)
);

CREATE TABLE public.scms_attendance_family_children (
  family_id uuid NOT NULL REFERENCES public.scms_attendance_families(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  PRIMARY KEY (family_id, member_id)
);

ALTER TABLE public.scms_daily_attendance
  ALTER COLUMN recorded_by DROP NOT NULL,
  ADD COLUMN checked_in_family_id uuid REFERENCES public.scms_attendance_families(id) ON DELETE SET NULL,
  ADD COLUMN checked_out_family_id uuid REFERENCES public.scms_attendance_families(id) ON DELETE SET NULL;

ALTER TABLE public.scms_attendance_families ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scms_attendance_family_children ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scms_attendance_families, public.scms_attendance_family_children FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.scms_attendance_families TO service_role;
GRANT SELECT, INSERT ON public.scms_attendance_family_children TO service_role;

CREATE FUNCTION public.scms_save_attendance_family(
  p_actor uuid, p_club uuid, p_branch uuid, p_name text, p_email text,
  p_phone text, p_ic_last4 text, p_hash text, p_children uuid[], p_replace_code boolean
) RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  family uuid;
  code_issued boolean;
BEGIN
  IF p_actor IS NULL OR p_club IS NULL OR p_branch IS NULL OR NOT EXISTS (
    SELECT FROM public.profiles WHERE id = p_actor AND status::text = 'ACTIVE'
  ) OR NOT EXISTS (
    SELECT FROM public.club_branches WHERE id = p_branch AND club_id = p_club
  ) OR NOT public.scms_qr_attendance_staff(p_actor, p_club, p_branch, true) THEN
    RAISE EXCEPTION 'You cannot manage parents for this dojo' USING ERRCODE = '42501';
  END IF;
  IF coalesce(cardinality(p_children), 0) NOT BETWEEN 1 AND 30 OR EXISTS (
    SELECT FROM unnest(p_children) AS child(id)
    WHERE NOT EXISTS (
      SELECT FROM public.members m
      WHERE m.id = child.id AND m.club_id = p_club AND m.branch_id = p_branch AND lower(m.status) = 'active'
    )
  ) THEN
    RAISE EXCEPTION 'Select active children in the same dojo' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.scms_attendance_families AS f
    (club_id, branch_id, name, email, phone, ic_last4, access_hash)
  VALUES (p_club, p_branch, btrim(p_name), lower(btrim(p_email)), p_phone, p_ic_last4, p_hash)
  ON CONFLICT (club_id, branch_id, email) DO UPDATE SET
    name = excluded.name, phone = excluded.phone, ic_last4 = excluded.ic_last4,
    access_hash = CASE WHEN p_replace_code THEN excluded.access_hash ELSE f.access_hash END,
    failures = CASE WHEN p_replace_code THEN 0 ELSE f.failures END,
    reset_at = CASE WHEN p_replace_code THEN now() ELSE f.reset_at END
  RETURNING id, access_hash = p_hash INTO family, code_issued;

  INSERT INTO public.scms_attendance_family_children (family_id, member_id)
  SELECT family, id FROM unnest(p_children) AS child(id)
  ON CONFLICT DO NOTHING;
  RETURN code_issued;
END;
$$;

CREATE FUNCTION public.scms_family_qr_attendance(
  p_qr uuid, p_hash text, p_digits text, p_action text, p_member uuid
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  family public.scms_attendance_families%ROWTYPE;
  children jsonb;
  mark public.scms_daily_attendance%ROWTYPE;
  scan_time timestamptz;
  attendance_day date;
  outcome text;
BEGIN
  IF p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' OR p_digits IS NULL OR p_digits !~ '^[0-9]{4}$'
    OR p_action IS NULL OR p_action NOT IN ('lookup', 'in', 'out')
    OR (p_action <> 'lookup' AND p_member IS NULL) THEN
    RETURN jsonb_build_object('outcome', 'invalid');
  END IF;
  SELECT f.* INTO family FROM public.scms_attendance_families f
  JOIN public.scms_attendance_qr_codes q ON q.club_id = f.club_id AND (q.branch_id IS NULL OR q.branch_id = f.branch_id)
  WHERE f.access_hash = p_hash AND q.code = p_qr
  FOR NO KEY UPDATE OF f;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'no_match'); END IF;

  IF family.reset_at <= clock_timestamp() THEN
    UPDATE public.scms_attendance_families SET failures = 0, reset_at = clock_timestamp() + interval '5 minutes'
    WHERE id = family.id RETURNING * INTO family;
  END IF;
  IF family.failures >= 8 THEN RETURN jsonb_build_object('outcome', 'wait'); END IF;
  IF p_digits NOT IN (family.ic_last4, right(family.phone, 4)) THEN
    UPDATE public.scms_attendance_families SET failures = failures + 1 WHERE id = family.id;
    RETURN jsonb_build_object('outcome', 'no_match');
  END IF;

  IF p_action = 'lookup' THEN
    SELECT jsonb_agg(jsonb_build_object('id', m.id, 'name', m.full_name) ORDER BY m.full_name, m.id) INTO children
    FROM public.scms_attendance_family_children fc
    JOIN public.members m ON m.id = fc.member_id
    WHERE fc.family_id = family.id AND m.club_id = family.club_id AND m.branch_id = family.branch_id
      AND lower(m.status) = 'active';
    IF children IS NULL THEN RETURN jsonb_build_object('outcome', 'no_match'); END IF;
    RETURN jsonb_build_object('outcome', 'matched', 'children', children);
  END IF;

  PERFORM m.id FROM public.scms_attendance_family_children fc
  JOIN public.members m ON m.id = fc.member_id
  WHERE fc.family_id = family.id AND m.id = p_member AND m.club_id = family.club_id
    AND m.branch_id = family.branch_id AND lower(m.status) = 'active'
  FOR NO KEY UPDATE OF m;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'no_match'); END IF;

  scan_time := clock_timestamp();
  attendance_day := (scan_time AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  IF p_action = 'in' THEN
    INSERT INTO public.scms_daily_attendance AS daily
      (club_id, branch_id, member_id, attendance_date, status, updated_at, checked_in_at, checked_in_family_id)
    VALUES (family.club_id, family.branch_id, p_member, attendance_day, 'Present', scan_time, scan_time, family.id)
    ON CONFLICT (club_id, branch_id, attendance_date, member_id) DO UPDATE SET
      checked_in_at = excluded.checked_in_at, checked_in_family_id = excluded.checked_in_family_id,
      updated_at = excluded.updated_at
    WHERE daily.checked_in_at IS NULL AND daily.status IN ('Present', 'Late')
    RETURNING * INTO mark;
    IF FOUND THEN outcome := 'checked_in'; END IF;
  ELSE
    UPDATE public.scms_daily_attendance
    SET checked_out_at = greatest(scan_time, checked_in_at), checked_out_family_id = family.id, updated_at = scan_time
    WHERE club_id = family.club_id AND branch_id = family.branch_id AND member_id = p_member
      AND attendance_date = attendance_day AND checked_in_at IS NOT NULL AND checked_out_at IS NULL
    RETURNING * INTO mark;
    IF FOUND THEN outcome := 'checked_out'; END IF;
  END IF;
  IF outcome IS NULL THEN
    SELECT * INTO mark FROM public.scms_daily_attendance
    WHERE club_id = family.club_id AND branch_id = family.branch_id
      AND member_id = p_member AND attendance_date = attendance_day;
    outcome := CASE
      WHEN p_action = 'in' AND mark.checked_in_at IS NOT NULL THEN 'already_in'
      WHEN p_action = 'in' THEN 'existing_mark'
      WHEN mark.checked_out_at IS NOT NULL THEN 'already_out'
      ELSE 'check_in_required'
    END;
  END IF;
  RETURN jsonb_build_object('outcome', outcome, 'checked_in_at', mark.checked_in_at, 'checked_out_at', mark.checked_out_at);
END;
$$;

REVOKE ALL ON FUNCTION public.scms_save_attendance_family(uuid, uuid, uuid, text, text, text, text, text, uuid[], boolean),
  public.scms_family_qr_attendance(uuid, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scms_save_attendance_family(uuid, uuid, uuid, text, text, text, text, text, uuid[], boolean),
  public.scms_family_qr_attendance(uuid, text, text, text, uuid) TO service_role;
