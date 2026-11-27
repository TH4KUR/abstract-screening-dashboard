-- ============================================================================
-- Migration 0012: Extraction Schema Versioning (v2), Team Formation Fields,
--                 and Non-Blinded Team Display Across Team Head / Ranking / Chronicles
-- ============================================================================

-- 1) Track structured_content extractor schema version (1 = legacy flat blocks, 2 = grouped lists)
ALTER TABLE public.submission_files
  ADD COLUMN IF NOT EXISTS extraction_version integer NOT NULL DEFAULT 1;

-- 2) Team metadata on event registrations (synced from external/same DB tables or CSV import)
ALTER TABLE public.event_registrations
  ADD COLUMN IF NOT EXISTS team_id text,
  ADD COLUMN IF NOT EXISTS team_name text,
  ADD COLUMN IF NOT EXISTS team_role text,
  ADD COLUMN IF NOT EXISTS team_members jsonb;

-- 3) Extend external_delegate_sources with optional flat & companion team-table mappings
ALTER TABLE public.external_delegate_sources
  ADD COLUMN IF NOT EXISTS col_team_id text,
  ADD COLUMN IF NOT EXISTS col_team_name text,
  ADD COLUMN IF NOT EXISTS col_team_role text,
  ADD COLUMN IF NOT EXISTS col_team_members text,
  ADD COLUMN IF NOT EXISTS team_table text,
  ADD COLUMN IF NOT EXISTS team_table_id_col text,
  ADD COLUMN IF NOT EXISTS team_table_name_col text,
  ADD COLUMN IF NOT EXISTS team_members_table text,
  ADD COLUMN IF NOT EXISTS team_member_team_id_col text,
  ADD COLUMN IF NOT EXISTS team_member_email_col text,
  ADD COLUMN IF NOT EXISTS team_member_name_col text,
  ADD COLUMN IF NOT EXISTS team_member_role_col text;

-- 4) Update get_team_head_submissions to include drive_folder_id + team metadata (Team Head / Admin ONLY)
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
  team_id text,
  team_name text,
  team_role text,
  team_members jsonb,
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
    reg.team_id,
    reg.team_name,
    reg.team_role,
    reg.team_members,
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

-- 5) Update get_event_rankings to expose team_id / team_name / team_members to Team Head & Admin
DROP FUNCTION IF EXISTS public.get_event_rankings(uuid, text);

CREATE FUNCTION public.get_event_rankings(
  p_event_id uuid,
  p_round text DEFAULT 'prelims'
)
RETURNS TABLE (
  rank_position bigint,
  is_tied boolean,
  submission_id uuid,
  registration_id uuid,
  participant_id uuid,
  participant_name text,
  participant_email text,
  college text,
  department text,
  team_id text,
  team_name text,
  team_members jsonb,
  blind_code char(5),
  title text,
  submission_status text,
  submitted_at timestamptz,
  evaluations_count bigint,
  avg_weighted_score numeric,
  total_score_sum numeric,
  min_score numeric,
  max_score numeric,
  is_finalist boolean,
  finalist_published boolean,
  finalist_published_at timestamptz,
  finalist_selection_method text,
  finalist_selected_at timestamptz,
  criterion_averages jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT (public.is_platform_admin() OR public.has_event_role(p_event_id, 'team_head')) THEN
    RAISE EXCEPTION 'Forbidden: Admin or Team Head access required for rankings';
  END IF;

  RETURN QUERY
  WITH excluded_judges AS (
    SELECT rge.judge_profile_id
    FROM public.ranking_judge_exclusions rge
    WHERE rge.event_id = p_event_id
      AND rge.submission_round = p_round
  ),
  eligible_evals AS (
    SELECT
      e.id AS evaluation_id,
      e.submission_id,
      e.total_weighted_score
    FROM public.evaluations e
    JOIN public.submissions s ON s.id = e.submission_id
    WHERE s.event_id = p_event_id
      AND s.submission_round = p_round
      AND s.status IN ('final', 'under_evaluation', 'evaluation_completed')
      AND e.is_active = true
      AND NOT EXISTS (
        SELECT 1 FROM excluded_judges ej WHERE ej.judge_profile_id = e.judge_profile_id
      )
  ),
  eval_stats AS (
    SELECT
      s.id AS sub_id,
      COUNT(ee.evaluation_id) AS eval_cnt,
      ROUND(AVG(ee.total_weighted_score), 2) AS avg_score,
      ROUND(COALESCE(SUM(ee.total_weighted_score), 0), 2) AS sum_score,
      MIN(ee.total_weighted_score) AS min_sc,
      MAX(ee.total_weighted_score) AS max_sc
    FROM public.submissions s
    LEFT JOIN eligible_evals ee ON ee.submission_id = s.id
    WHERE s.event_id = p_event_id
      AND s.submission_round = p_round
      AND s.status IN ('final', 'under_evaluation', 'evaluation_completed')
    GROUP BY s.id
  ),
  crit_per_sub AS (
    SELECT
      ee.submission_id AS sub_id,
      crit.id AS criterion_id,
      crit.name AS criterion_name,
      crit.sort_order,
      ROUND(AVG(evs.score_numeric), 2) AS avg_score
    FROM eligible_evals ee
    JOIN public.evaluation_scores evs ON evs.evaluation_id = ee.evaluation_id
    JOIN public.judging_criteria crit ON crit.id = evs.criterion_id
    GROUP BY ee.submission_id, crit.id, crit.name, crit.sort_order
  ),
  crit_agg_by_sub AS (
    SELECT
      cps.sub_id,
      jsonb_agg(
        jsonb_build_object(
          'criterion_id', cps.criterion_id,
          'criterion_name', cps.criterion_name,
          'avg_score', cps.avg_score
        ) ORDER BY cps.sort_order
      ) AS criterion_averages
    FROM crit_per_sub cps
    GROUP BY cps.sub_id
  ),
  ranked AS (
    SELECT
      RANK() OVER (
        ORDER BY es.avg_score DESC NULLS LAST, s.submitted_at ASC
      ) AS rnk,
      s.id AS sub_id,
      reg.id AS reg_id,
      p.id AS prof_id,
      p.full_name,
      p.email::text AS email_txt,
      p.college,
      COALESCE(
        s.department,
        CASE WHEN p.department IS NOT NULL THEN public.normalize_medical_department(p.department) END,
        p.department
      ) AS dept_txt,
      reg.team_id AS t_id,
      reg.team_name AS t_name,
      reg.team_members AS t_members,
      s.blind_code,
      s.title,
      s.status AS sub_status,
      s.submitted_at,
      es.eval_cnt,
      es.avg_score,
      es.sum_score,
      es.min_sc,
      es.max_sc,
      COALESCE(reg.is_finalist, false) AS finalist_flag,
      COALESCE(reg.finalist_published, false) AS finalist_pub_flag,
      reg.finalist_published_at,
      reg.finalist_selection_method,
      reg.finalist_selected_at
    FROM eval_stats es
    JOIN public.submissions s ON s.id = es.sub_id
    JOIN public.profiles p ON p.id = s.participant_id
    LEFT JOIN public.event_registrations reg
      ON reg.event_id = s.event_id AND reg.profile_id = s.participant_id
  ),
  tie_counts AS (
    SELECT rnk, COUNT(*) AS cnt FROM ranked GROUP BY rnk
  )
  SELECT
    r.rnk AS rank_position,
    (tc.cnt > 1 AND r.avg_score IS NOT NULL) AS is_tied,
    r.sub_id AS submission_id,
    r.reg_id AS registration_id,
    r.prof_id AS participant_id,
    r.full_name AS participant_name,
    r.email_txt AS participant_email,
    r.college,
    r.dept_txt AS department,
    r.t_id AS team_id,
    r.t_name AS team_name,
    r.t_members AS team_members,
    r.blind_code,
    r.title,
    r.sub_status AS submission_status,
    r.submitted_at,
    r.eval_cnt AS evaluations_count,
    r.avg_score AS avg_weighted_score,
    r.sum_score AS total_score_sum,
    r.min_sc AS min_score,
    r.max_sc AS max_score,
    r.finalist_flag AS is_finalist,
    r.finalist_pub_flag AS finalist_published,
    r.finalist_published_at,
    r.finalist_selection_method,
    r.finalist_selected_at,
    COALESCE(ca.criterion_averages, '[]'::jsonb) AS criterion_averages
  FROM ranked r
  JOIN tie_counts tc ON tc.rnk = r.rnk
  LEFT JOIN crit_agg_by_sub ca ON ca.sub_id = r.sub_id
  ORDER BY r.rnk ASC, r.submitted_at ASC;
END;
$$;

-- 6) Update get_chronicles_submissions to include extraction_version + team metadata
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
  blind_code char(5),
  title text,
  submitted_at timestamptz,
  drive_file_id text,
  drive_preview_url text,
  structured_content jsonb,
  extracted_media jsonb,
  structured_status text,
  structured_error text,
  extraction_version integer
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
    COALESCE(sf.extraction_version, 1) AS extraction_version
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

