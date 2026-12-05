-- Section 54: Add per-event Kakatiya Chronicles display mode ('structured_text' | 'image')
-- and configured Chronicles round ('prelims' | 'finals'), plus updated get_chronicles_submissions RPC.

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS chronicles_display_mode text NOT NULL DEFAULT 'structured_text',
  ADD COLUMN IF NOT EXISTS chronicles_round text NOT NULL DEFAULT 'prelims';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'events_chronicles_display_mode_check'
  ) THEN
    ALTER TABLE public.events
      ADD CONSTRAINT events_chronicles_display_mode_check
      CHECK (chronicles_display_mode IN ('structured_text', 'image'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'events_chronicles_round_check'
  ) THEN
    ALTER TABLE public.events
      ADD CONSTRAINT events_chronicles_round_check
      CHECK (chronicles_round IN ('prelims', 'finals'));
  END IF;
END $$;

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
  department text,
  team_id text,
  team_name text,
  team_members jsonb,
  blind_code text,
  title text,
  submitted_at timestamptz,
  drive_file_id text,
  drive_preview_url text,
  structured_content jsonb,
  extracted_media jsonb,
  structured_status text,
  structured_error text,
  extraction_version integer,
  chronicles_display_mode text,
  chronicles_round text,
  original_filename text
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
    COALESCE(s.department, public.normalize_medical_department(p.department), p.department) AS department,
    reg.team_id,
    reg.team_name,
    reg.team_members,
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
    sf.structured_error,
    COALESCE(sf.extraction_version, 1) AS extraction_version,
    COALESCE(ev.chronicles_display_mode, 'structured_text') AS chronicles_display_mode,
    COALESCE(ev.chronicles_round, 'prelims') AS chronicles_round,
    sf.original_filename
  FROM public.submissions s
  JOIN public.events ev ON ev.id = s.event_id
  JOIN public.profiles p ON p.id = s.participant_id
  JOIN public.event_registrations reg
    ON reg.event_id = s.event_id
    AND reg.profile_id = s.participant_id
    AND reg.status = 'active'
    AND reg.is_finalist = true
  LEFT JOIN public.submission_files sf
    ON sf.submission_id = s.id
    AND sf.file_slot = 'primary'
    AND sf.is_current = true
  WHERE s.event_id = p_event_id
    AND s.submission_round = p_round
    AND ev.expose_in_chronicles = true
    AND (
      CASE
        WHEN ev.round_mode = 'prelims_and_finals' THEN COALESCE(ev.chronicles_round, 'prelims')
        ELSE 'prelims'
      END
    ) = p_round
    AND (
      (p_round = 'prelims' AND ev.submission_type = 'document')
      OR (p_round = 'finals' AND ev.finals_submission_type = 'document')
    )
    AND s.status IN ('final', 'under_evaluation', 'evaluation_completed')
  ORDER BY s.submitted_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_chronicles_submissions(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_chronicles_submissions(uuid, text) TO authenticated;

