-- 0010_external_delegate_sources.sql
-- 1) Platform-admin external/same-DB delegate table connector configs
-- 2) Team-Head-only Drive folder visibility (drive_folder_id on get_team_head_submissions
--    + get_team_head_drive_folders RPC; zero exposure in get_judge_submissions).

CREATE TABLE IF NOT EXISTS public.external_delegate_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_name text NOT NULL,
  connection_mode text NOT NULL DEFAULT 'external_supabase'
    CHECK (connection_mode IN ('same_db_table', 'external_supabase')),
  external_supabase_url text,
  secret_env_key text NOT NULL DEFAULT 'EXTERNAL_DELEGATES_SUPABASE_SERVICE_KEY',
  source_table text NOT NULL,
  col_full_name text NOT NULL DEFAULT 'full_name',
  col_email text NOT NULL DEFAULT 'email',
  col_events text,
  col_phone text,
  col_college text,
  col_department text,
  filter_column text,
  filter_value text,
  default_event_id uuid REFERENCES public.events(id) ON DELETE SET NULL,
  sync_mode text NOT NULL DEFAULT 'append_update'
    CHECK (sync_mode IN ('append_update', 'synchronise')),
  last_synced_at timestamptz,
  last_sync_summary jsonb,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.external_delegate_sources ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS external_delegate_sources_admin_all ON public.external_delegate_sources;
CREATE POLICY external_delegate_sources_admin_all ON public.external_delegate_sources
  FOR ALL TO authenticated
  USING ((SELECT public.is_platform_admin()))
  WITH CHECK ((SELECT public.is_platform_admin()));

DROP TRIGGER IF EXISTS trg_external_delegate_sources_updated_at ON public.external_delegate_sources;
CREATE TRIGGER trg_external_delegate_sources_updated_at
  BEFORE UPDATE ON public.external_delegate_sources
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Recreate get_team_head_submissions including drive_folder_id (Team Head / Admin ONLY; zero exposure to Judges)
DROP FUNCTION IF EXISTS public.get_team_head_submissions(uuid, text);

CREATE FUNCTION public.get_team_head_submissions(
  p_event_id uuid,
  p_round text DEFAULT 'prelims'
)
RETURNS TABLE (
  submission_id uuid,
  event_id uuid,
  submission_round text,
  participant_id uuid,
  participant_name text,
  participant_email text,
  phone text,
  college text,
  department text,
  blind_code char(5),
  title text,
  status text,
  is_locked boolean,
  is_finalist boolean,
  submission_version integer,
  submission_type text,
  preview_mode text,
  drive_file_id text,
  drive_folder_id text,
  drive_preview_url text,
  drive_url text,
  submitted_at timestamptz,
  reopen_reason text,
  structured_content jsonb,
  extracted_media jsonb,
  structured_status text,
  evaluations jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT (public.is_platform_admin() OR public.has_event_role(p_event_id, 'team_head')) THEN
    RAISE EXCEPTION 'Forbidden: Admin or Team Head role required';
  END IF;

  RETURN QUERY
  SELECT
    s.id AS submission_id,
    s.event_id,
    s.submission_round,
    s.participant_id,
    p.full_name AS participant_name,
    p.email::text AS participant_email,
    p.phone,
    p.college,
    COALESCE(
      s.department,
      CASE WHEN p.department IS NOT NULL THEN public.normalize_medical_department(p.department) END,
      p.department
    ) AS department,
    s.blind_code,
    s.title,
    s.status,
    s.is_locked,
    COALESCE(reg.is_finalist, false) AS is_finalist,
    s.submission_version,
    CASE WHEN s.submission_round = 'finals' THEN ev.finals_submission_type ELSE ev.submission_type END AS submission_type,
    ev.preview_mode,
    COALESCE(s.drive_file_id, sf.object_path_or_file_id) AS drive_file_id,
    CASE WHEN sn.provider_type = 'google_drive' THEN sf.bucket_or_folder_id ELSE NULL END AS drive_folder_id,
    COALESCE(
      sf.drive_preview_url,
      CASE
        WHEN s.drive_file_id IS NOT NULL THEN 'https://drive.google.com/file/d/' || s.drive_file_id || '/preview'
        ELSE NULL
      END
    ) AS drive_preview_url,
    s.drive_url,
    s.submitted_at,
    s.reopen_reason,
    sf.structured_content,
    sf.extracted_media,
    COALESCE(sf.structured_status, 'not_applicable') AS structured_status,
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'evaluation_id', e.id,
            'judge_profile_id', e.judge_profile_id,
            'judge_name', jp.full_name,
            'judge_email', jp.email::text,
            'version_number', e.version_number,
            'total_weighted_score', e.total_weighted_score,
            'overall_comment', e.overall_comment,
            'submitted_at', e.submitted_at,
            'scores', COALESCE(
              (
                SELECT jsonb_agg(
                  jsonb_build_object(
                    'criterion_id', es.criterion_id,
                    'score_numeric', es.score_numeric,
                    'score_label', es.score_label,
                    'comment', es.comment
                  )
                )
                FROM public.evaluation_scores es
                WHERE es.evaluation_id = e.id
              ),
              '[]'::jsonb
            )
          ) ORDER BY e.submitted_at DESC
        )
        FROM public.evaluations e
        JOIN public.profiles jp ON jp.id = e.judge_profile_id
        WHERE e.submission_id = s.id AND e.is_active = true
      ),
      '[]'::jsonb
    ) AS evaluations
  FROM public.submissions s
  JOIN public.events ev ON ev.id = s.event_id
  JOIN public.profiles p ON p.id = s.participant_id
  LEFT JOIN public.event_registrations reg
    ON reg.event_id = s.event_id AND reg.profile_id = s.participant_id
  LEFT JOIN public.submission_files sf
    ON sf.submission_id = s.id AND sf.is_current = true
  LEFT JOIN public.storage_nodes sn
    ON sn.id = sf.storage_node_id
  WHERE s.event_id = p_event_id
    AND s.submission_round = p_round
    AND s.status <> 'uploading'
  ORDER BY s.submitted_at DESC NULLS LAST, p.full_name ASC;
END;
$$;

-- Team Head & Admin RPC listing active Google Drive folders for an event round
-- (event-round folders created by submissions + root Drive storage folders; zero secret leakage)
CREATE OR REPLACE FUNCTION public.get_team_head_drive_folders(
  p_event_id uuid,
  p_round text DEFAULT 'prelims'
)
RETURNS TABLE (
  folder_id text,
  label text,
  scope text,
  node_name text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT (public.is_platform_admin() OR public.has_event_role(p_event_id, 'team_head')) THEN
    RAISE EXCEPTION 'Forbidden: Admin or Team Head role required';
  END IF;

  RETURN QUERY
  SELECT DISTINCT
    sf.bucket_or_folder_id AS folder_id,
    CONCAT(
      CASE WHEN p_round = 'finals' THEN 'Finals' ELSE 'Prelims' END,
      ' / ',
      ev.name,
      ' (',
      sn.node_name,
      ')'
    ) AS label,
    'event_round'::text AS scope,
    sn.node_name
  FROM public.submission_files sf
  JOIN public.submissions s ON s.id = sf.submission_id
  JOIN public.events ev ON ev.id = s.event_id
  JOIN public.storage_nodes sn ON sn.id = sf.storage_node_id
  WHERE s.event_id = p_event_id
    AND s.submission_round = p_round
    AND sf.is_current = true
    AND sn.provider_type = 'google_drive'
    AND sf.bucket_or_folder_id IS NOT NULL
    AND NOT sf.bucket_or_folder_id LIKE 'CONFIGURE_%'

  UNION ALL

  SELECT
    sn.bucket_or_folder_id AS folder_id,
    CONCAT('Storage Root: ', sn.node_name) AS label,
    'storage_root'::text AS scope,
    sn.node_name
  FROM public.storage_nodes sn
  WHERE sn.provider_type = 'google_drive'
    AND sn.is_active = true
    AND sn.bucket_or_folder_id IS NOT NULL
    AND NOT sn.bucket_or_folder_id LIKE 'CONFIGURE_%';
END;
$$;

