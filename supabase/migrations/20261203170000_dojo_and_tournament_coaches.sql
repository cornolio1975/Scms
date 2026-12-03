CREATE TABLE public.scms_tournament_coaches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.club_branches(id) ON DELETE SET NULL,
  member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  tournament_id text NOT NULL CHECK (char_length(tournament_id) BETWEEN 1 AND 128),
  tournament_name text NOT NULL CHECK (char_length(tournament_name) BETWEEN 1 AND 240),
  tournament_date date NOT NULL,
  assigned_by uuid NOT NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (club_id, tournament_id, member_id)
);
CREATE INDEX scms_tournament_coaches_club_date ON public.scms_tournament_coaches (club_id, tournament_date DESC, id);
ALTER TABLE public.scms_tournament_coaches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scms_tournament_coaches FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.scms_tournament_coaches TO service_role;

CREATE FUNCTION public.scms_set_dojo_coach(
  p_actor uuid, p_club uuid, p_branch uuid, p_member uuid, p_assign boolean
) RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  student public.members%ROWTYPE;
BEGIN
  IF p_assign IS NULL OR NOT public.scms_qr_attendance_staff(p_actor, p_club, p_branch, true)
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id = p_actor AND status IN ('PENDING','INACTIVE','SUSPENDED')) THEN
    RETURN 'forbidden';
  END IF;
  SELECT * INTO student FROM public.members WHERE id = p_member AND club_id = p_club
    AND (p_branch IS NULL OR branch_id = p_branch) FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN 'unavailable'; END IF;

  IF p_assign THEN
    IF lower(student.status) IS DISTINCT FROM 'active' THEN RETURN 'unavailable'; END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.member_roles WHERE member_id = student.id AND role = 'COACH'
        AND club_id = p_club AND branch_id IS NOT DISTINCT FROM student.branch_id
    ) THEN
      INSERT INTO public.member_roles (member_id, club_id, branch_id, role, granted_by)
        VALUES (student.id, p_club, student.branch_id, 'COACH', p_actor);
    END IF;
  ELSE
    DELETE FROM public.member_roles WHERE member_id = student.id AND role = 'COACH'
      AND club_id = p_club AND branch_id IS NOT DISTINCT FROM student.branch_id;
  END IF;
  RETURN 'ok';
END;
$$;

CREATE FUNCTION public.scms_set_tournament_coach(
  p_actor uuid, p_club uuid, p_member uuid, p_tournament text, p_name text, p_date date, p_remove_id uuid
) RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  coach public.members%ROWTYPE;
BEGIN
  IF NOT public.scms_qr_attendance_staff(p_actor, p_club, NULL, true)
    OR EXISTS (SELECT 1 FROM public.profiles WHERE id = p_actor AND status IN ('PENDING','INACTIVE','SUSPENDED')) THEN
    RETURN 'forbidden';
  END IF;

  IF p_remove_id IS NOT NULL THEN
    DELETE FROM public.scms_tournament_coaches WHERE id = p_remove_id AND club_id = p_club;
    IF NOT FOUND THEN RETURN 'unavailable'; END IF;
    RETURN 'ok';
  END IF;

  SELECT * INTO coach FROM public.members WHERE id = p_member AND club_id = p_club FOR NO KEY UPDATE;
  IF NOT FOUND OR lower(coach.status) IS DISTINCT FROM 'active' OR NOT EXISTS (
    SELECT 1 FROM public.member_roles WHERE club_id = p_club AND member_id = p_member AND role = 'COACH'
      AND branch_id IS NOT DISTINCT FROM coach.branch_id
  ) THEN RETURN 'unavailable'; END IF;

  INSERT INTO public.scms_tournament_coaches (club_id, branch_id, member_id, tournament_id, tournament_name, tournament_date, assigned_by)
    VALUES (p_club, coach.branch_id, p_member, p_tournament, p_name, p_date, p_actor)
    ON CONFLICT (club_id, tournament_id, member_id) DO UPDATE
      SET branch_id = excluded.branch_id, tournament_name = excluded.tournament_name, tournament_date = excluded.tournament_date;
  RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION public.scms_set_dojo_coach(uuid,uuid,uuid,uuid,boolean),
  public.scms_set_tournament_coach(uuid,uuid,uuid,text,text,date,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.scms_set_dojo_coach(uuid,uuid,uuid,uuid,boolean),
  public.scms_set_tournament_coach(uuid,uuid,uuid,text,text,date,uuid) TO service_role;
