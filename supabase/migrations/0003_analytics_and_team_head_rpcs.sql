-- 0003_analytics_and_team_head_rpcs.sql
-- Team Head & Admin oversight, View Scores, and Analytics RPCs

CREATE OR REPLACE FUNCTION public.get_team_head_submissions(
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
    p.department,
    s.blind_code,
    s.title,
    s.status,
    s.is_locked,
    COALESCE(reg.is_finalist, false) AS is_finalist,
    s.submission_version,
    CASE WHEN s.submission_round = 'finals' THEN ev.finals_submission_type ELSE ev.submission_type END AS submission_type,
    ev.preview_mode,
    COALESCE(s.drive_file_id, sf.object_path_or_file_id) AS drive_file_id,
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
  WHERE s.event_id = p_event_id
    AND s.submission_round = p_round
    AND s.status <> 'uploading'
  ORDER BY s.submitted_at DESC NULLS LAST, p.full_name ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_event_analytics(
  p_event_id uuid DEFAULT NULL,
  p_round text DEFAULT 'prelims'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total_registered bigint := 0;
  v_total_submissions bigint := 0;
  v_pending_submissions bigint := 0;
  v_completed_submissions bigint := 0;
  v_pending_evaluations bigint := 0;
  v_completed_evaluations bigint := 0;
  v_avg_score numeric := 0;
  v_eval_pct numeric := 0;
  v_distribution jsonb := '[]'::jsonb;
  v_judge_progress jsonb := '[]'::jsonb;
BEGIN
  IF p_event_id IS NULL THEN
    IF NOT public.is_platform_admin() THEN
      RAISE EXCEPTION 'Forbidden: Platform Admin required for cross-event analytics';
    END IF;
  ELSE
    IF NOT (public.is_platform_admin() OR public.has_event_role(p_event_id, 'team_head')) THEN
      RAISE EXCEPTION 'Forbidden: Admin or Team Head required';
    END IF;
  END IF;

  SELECT COUNT(*) INTO v_total_registered
  FROM public.event_registrations reg
  WHERE reg.status = 'active'
    AND (p_event_id IS NULL OR reg.event_id = p_event_id)
    AND (p_round = 'prelims' OR reg.is_finalist = true);

  SELECT COUNT(*) INTO v_total_submissions
  FROM public.submissions s
  WHERE s.submission_round = p_round
    AND s.status IN ('final', 'under_evaluation', 'evaluation_completed')
    AND (p_event_id IS NULL OR s.event_id = p_event_id);

  v_completed_submissions := v_total_submissions;
  v_pending_submissions := GREATEST(v_total_registered - v_total_submissions, 0);

  SELECT COUNT(*) INTO v_completed_evaluations
  FROM public.submissions s
  WHERE s.submission_round = p_round
    AND s.status = 'evaluation_completed'
    AND (p_event_id IS NULL OR s.event_id = p_event_id);

  SELECT COUNT(*) INTO v_pending_evaluations
  FROM public.submissions s
  WHERE s.submission_round = p_round
    AND s.status IN ('final', 'under_evaluation')
    AND (p_event_id IS NULL OR s.event_id = p_event_id);

  IF v_total_submissions > 0 THEN
    v_eval_pct := ROUND((v_completed_evaluations::numeric / v_total_submissions::numeric) * 100, 1);
  END IF;

  SELECT COALESCE(ROUND(AVG(e.total_weighted_score), 2), 0) INTO v_avg_score
  FROM public.evaluations e
  JOIN public.submissions s ON s.id = e.submission_id
  WHERE e.is_active = true
    AND s.submission_round = p_round
    AND (p_event_id IS NULL OR s.event_id = p_event_id);

  SELECT COALESCE(jsonb_agg(jsonb_build_object('range', bucket_label, 'count', cnt) ORDER BY bucket_order), '[]'::jsonb)
  INTO v_distribution
  FROM (
    SELECT
      CASE
        WHEN e.total_weighted_score < 10 THEN '0–9'
        WHEN e.total_weighted_score < 20 THEN '10–19'
        WHEN e.total_weighted_score < 30 THEN '20–29'
        WHEN e.total_weighted_score < 40 THEN '30–39'
        ELSE '40+'
      END AS bucket_label,
      CASE
        WHEN e.total_weighted_score < 10 THEN 1
        WHEN e.total_weighted_score < 20 THEN 2
        WHEN e.total_weighted_score < 30 THEN 3
        WHEN e.total_weighted_score < 40 THEN 4
        ELSE 5
      END AS bucket_order,
      COUNT(*) AS cnt
    FROM public.evaluations e
    JOIN public.submissions s ON s.id = e.submission_id
    WHERE e.is_active = true
      AND s.submission_round = p_round
      AND (p_event_id IS NULL OR s.event_id = p_event_id)
    GROUP BY bucket_label, bucket_order
  ) dist;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'judge_id', jp.id,
        'judge_name', jp.full_name,
        'judge_email', jp.email::text,
        'completed_count', COALESCE(jc.completed_cnt, 0),
        'total_submissions', v_total_submissions
      ) ORDER BY jp.full_name
    ),
    '[]'::jsonb
  ) INTO v_judge_progress
  FROM (
    SELECT DISTINCT er.profile_id
    FROM public.event_roles er
    WHERE er.role = 'judge'
      AND er.is_active = true
      AND (p_event_id IS NULL OR er.event_id = p_event_id)
  ) judges
  JOIN public.profiles jp ON jp.id = judges.profile_id
  LEFT JOIN (
    SELECT e.judge_profile_id, COUNT(*) AS completed_cnt
    FROM public.evaluations e
    JOIN public.submissions s ON s.id = e.submission_id
    WHERE e.is_active = true
      AND s.submission_round = p_round
      AND (p_event_id IS NULL OR s.event_id = p_event_id)
    GROUP BY e.judge_profile_id
  ) jc ON jc.judge_profile_id = jp.id;

  RETURN jsonb_build_object(
    'total_registered', v_total_registered,
    'total_submissions', v_total_submissions,
    'pending_submissions', v_pending_submissions,
    'completed_submissions', v_completed_submissions,
    'pending_evaluations', v_pending_evaluations,
    'completed_evaluations', v_completed_evaluations,
    'evaluation_completion_pct', v_eval_pct,
    'average_score', v_avg_score,
    'score_distribution', v_distribution,
    'judge_progress', v_judge_progress
  );
END;
$$;

