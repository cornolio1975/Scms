CREATE TABLE public.scms_daily_attendance (
  club_id uuid NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.club_branches(id) ON DELETE CASCADE,
  member_id uuid NOT NULL,
  attendance_date date NOT NULL,
  status text NOT NULL CHECK (status IN ('Present', 'Absent', 'Late', 'Excused')),
  recorded_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (club_id, branch_id, attendance_date, member_id)
);

CREATE INDEX scms_daily_attendance_club_date
  ON public.scms_daily_attendance (club_id, attendance_date, member_id);

-- Keep the original scope and member identifiers on issued payment documents.
CREATE TABLE public.scms_fee_collections (
  id uuid PRIMARY KEY,
  document_no bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  club_id uuid NOT NULL,
  branch_id uuid,
  member_id uuid NOT NULL,
  member_name text NOT NULL,
  description text NOT NULL CHECK (length(description) BETWEEN 1 AND 160),
  amount_sen integer NOT NULL CHECK (amount_sen BETWEEN 1 AND 99999999),
  method text NOT NULL CHECK (method IN ('Cash', 'DuitNow QR', 'Bank Transfer', 'FPX', 'Credit Card')),
  reference text CHECK (length(reference) <= 100),
  collected_by uuid NOT NULL,
  collected_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX scms_fee_collections_club_history
  ON public.scms_fee_collections (club_id, collected_at DESC, document_no DESC);
CREATE INDEX scms_fee_collections_branch_history
  ON public.scms_fee_collections (club_id, branch_id, collected_at DESC, document_no DESC);

ALTER TABLE public.scms_daily_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scms_fee_collections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scms_daily_attendance, public.scms_fee_collections FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.scms_daily_attendance TO service_role;
GRANT SELECT, INSERT ON public.scms_fee_collections TO service_role;
GRANT USAGE ON SEQUENCE public.scms_fee_collections_document_no_seq TO service_role;
