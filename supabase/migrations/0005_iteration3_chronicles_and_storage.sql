-- 0005_iteration3_chronicles_and_storage.sql
-- Dedicated Kakatiya Chronicles team access, shortlisted-only & round-filtered Chronicles RPC

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_chronicles_team boolean NOT NULL DEFAULT false;

-- Allow Chronicles team members to view events exposed in Chronicles
CREATE POLICY events_select_chronicles_team ON public.events
  FOR SELECT TO authenticated
  USING (
    expose_in_chronicles = true
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.auth_user_id = auth.uid()
        AND p.is_active = true
        AND p.is_chronicles_team = true
    )
  );

-- Recreate get_chronicles_submissions with:
-- 1) Dedicated Chronicles Team / Admin authorization (NOT open to general Team Heads)
-- 2) Strictly shortlisted participants only (reg.is_finalist = true)
-- 3) Round filtering (p_round: 'prelims' | 'finals')
DROP FUNCTION IF EXISTS public.get_chronicles_submissions(uuid);
DROP FUNCTION IF EXISTS public.get_chronicles_submissions(uuid, text);

CREATE FUNCTION public.get_chronicles_submissions(
  p_event_id uuid,
  p_round text DEFAULT 'prelims'
)
RETURNS TABLE (
  submission_id uuid,
  event_id uuid,
  event_name text,
  submission_round text,
  participant_name text,
  participant_email text,
  college text,
  blind_code char(5),
  title text,
  submitted_at timestamptz,
  drive_file_id text,
  drive_preview_url text,
  structured_content jsonb,
  extracted_media jsonb,
  structured_status text,
  structured_error text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_chronicles boolean;
BEGIN
  SELECT COALESCE(p.is_chronicles_team AND p.is_active, false)
  INTO v_is_chronicles
  FROM public.profiles p
  WHERE p.auth_user_id = auth.uid()
  LIMIT 1;

  IF NOT (public.is_platform_admin() OR COALESCE(v_is_chronicles, false)) THEN
    RAISE EXCEPTION 'Forbidden: Administrator or Kakatiya Chronicles Team role required';
  END IF;

  RETURN QUERY
  SELECT
    s.id AS submission_id,
    s.event_id,
    ev.name AS event_name,
    s.submission_round,
    p.full_name AS participant_name,
    p.email::text AS participant_email,
    p.college,
    s.blind_code,
    s.title,
    s.submitted_at,
    COALESCE(s.drive_file_id, sf.object_path_or_file_id) AS drive_file_id,
    COALESCE(
      sf.drive_preview_url,
      CASE
        WHEN s.drive_file_id IS NOT NULL THEN 'https://drive.google.com/file/d/' || s.drive_file_id || '/preview'
        ELSE NULL
      END
    ) AS drive_preview_url,
    sf.structured_content,
    sf.extracted_media,
    COALESCE(sf.structured_status, 'not_applicable') AS structured_status,
    sf.structured_error
  FROM public.submissions s
  JOIN public.events ev ON ev.id = s.event_id
  JOIN public.profiles p ON p.id = s.participant_id
  JOIN public.event_registrations reg
    ON reg.event_id = s.event_id
    AND reg.profile_id = s.participant_id
    AND reg.status = 'active'
    AND reg.is_finalist = true
  LEFT JOIN public.submission_files sf ON sf.submission_id = s.id AND sf.is_current = true
  WHERE s.event_id = p_event_id
    AND s.submission_round = p_round
    AND ev.expose_in_chronicles = true
    AND ev.submission_type = 'document'
    AND s.status IN ('final', 'under_evaluation', 'evaluation_completed')
  ORDER BY s.submitted_at DESC;
END;
$$;

