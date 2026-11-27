-- 0004_iteration2_refinements.sql
-- Cross-event Kakatiya Chronicles toggle, manual shortlist publish/revoke, and admin score editing

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS expose_in_chronicles boolean NOT NULL DEFAULT false;

ALTER TABLE public.event_registrations
  ADD COLUMN IF NOT EXISTS finalist_published boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS finalist_published_at timestamptz,
  ADD COLUMN IF NOT EXISTS finalist_published_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

-- Recreate get_event_rankings with finalist_published column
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
  WITH eval_stats AS (
    SELECT
      s.id AS sub_id,
      COUNT(e.id) AS eval_cnt,
      ROUND(AVG(e.total_weighted_score), 2) AS avg_score,
      ROUND(COALESCE(SUM(e.total_weighted_score), 0), 2) AS sum_score,
      MIN(e.total_weighted_score) AS min_sc,
      MAX(e.total_weighted_score) AS max_sc
    FROM public.submissions s
    LEFT JOIN public.evaluations e
      ON e.submission_id = s.id AND e.is_active = true
    WHERE s.event_id = p_event_id
      AND s.submission_round = p_round
      AND s.status IN ('final', 'under_evaluation', 'evaluation_completed')
    GROUP BY s.id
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
      p.department,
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
    r.department,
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
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'criterion_id', crit.id,
            'criterion_name', crit.name,
            'avg_score', ROUND(AVG(evs.score_numeric), 2)
          ) ORDER BY crit.sort_order
        )
        FROM public.evaluations evl
        JOIN public.evaluation_scores evs ON evs.evaluation_id = evl.id
        JOIN public.judging_criteria crit ON crit.id = evs.criterion_id
        WHERE evl.submission_id = r.sub_id AND evl.is_active = true
        GROUP BY evl.submission_id
      ),
      '[]'::jsonb
    ) AS criterion_averages
  FROM ranked r
  JOIN tie_counts tc ON tc.rnk = r.rnk
  ORDER BY r.rnk ASC, r.submitted_at ASC;
END;
$$;

-- Cross-event Kakatiya Chronicles RPC (Admin & Team Head for events with expose_in_chronicles = true)
CREATE OR REPLACE FUNCTION public.get_chronicles_submissions(
  p_event_id uuid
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
BEGIN
  IF NOT (public.is_platform_admin() OR public.has_event_role(p_event_id, 'team_head')) THEN
    RAISE EXCEPTION 'Forbidden: Admin or Team Head access required';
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
  LEFT JOIN public.submission_files sf ON sf.submission_id = s.id AND sf.is_current = true
  WHERE s.event_id = p_event_id
    AND ev.expose_in_chronicles = true
    AND ev.submission_type = 'document'
    AND s.status IN ('final', 'under_evaluation', 'evaluation_completed')
  ORDER BY s.submitted_at DESC;
END;
$$;

-- Audited Platform Admin Evaluation Editor RPC (strictly Admin-only, preserves historical versions)
CREATE OR REPLACE FUNCTION public.admin_edit_evaluation(
  p_evaluation_id uuid,
  p_scores jsonb,
  p_overall_comment text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_admin_id uuid := public.current_profile_id();
  v_old_eval record;
  v_sub record;
  v_new_eval_id uuid;
  v_new_version integer;
  v_total_weighted numeric(10,2) := 0;
  v_crit record;
  v_item jsonb;
  v_num_val numeric;
  v_lbl_val text;
  v_comment_val text;
BEGIN
  IF NOT public.is_platform_admin() OR v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Forbidden: Platform administrator required';
  END IF;

  IF p_reason IS NULL OR length(trim(p_reason)) < 5 THEN
    RAISE EXCEPTION 'Administrative edit reason (minimum 5 characters) is required';
  END IF;

  SELECT * INTO v_old_eval FROM public.evaluations WHERE id = p_evaluation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Evaluation not found';
  END IF;

  IF NOT v_old_eval.is_active THEN
    RAISE EXCEPTION 'Only the currently active evaluation version can be edited';
  END IF;

  SELECT * INTO v_sub FROM public.submissions WHERE id = v_old_eval.submission_id;

  v_new_version := v_old_eval.version_number + 1;
  UPDATE public.evaluations SET is_active = false WHERE id = v_old_eval.id;

  INSERT INTO public.evaluations (
    submission_id,
    judge_profile_id,
    rubric_version_id,
    version_number,
    is_active,
    total_weighted_score,
    overall_comment,
    reevaluated_from_id
  ) VALUES (
    v_old_eval.submission_id,
    v_old_eval.judge_profile_id,
    v_old_eval.rubric_version_id,
    v_new_version,
    true,
    0,
    NULLIF(trim(COALESCE(p_overall_comment, '')), ''),
    v_old_eval.id
  )
  RETURNING id INTO v_new_eval_id;

  FOR v_crit IN
    SELECT * FROM public.judging_criteria
    WHERE rubric_version_id = v_old_eval.rubric_version_id
    ORDER BY sort_order ASC
  LOOP
    SELECT elem INTO v_item
    FROM jsonb_array_elements(p_scores) elem
    WHERE (elem->>'criterion_id')::uuid = v_crit.id
    LIMIT 1;

    IF v_item IS NULL THEN
      IF v_crit.is_mandatory THEN
        RAISE EXCEPTION 'Missing mandatory score for criterion: %', v_crit.name;
      END IF;
      CONTINUE;
    END IF;

    v_num_val := NULL;
    v_lbl_val := NULLIF(trim(COALESCE(v_item->>'score_label', '')), '');
    v_comment_val := NULLIF(trim(COALESCE(v_item->>'comment', '')), '');

    IF v_crit.criterion_type = 'numeric_scale' THEN
      v_num_val := (v_item->>'score_numeric')::numeric;
      IF v_num_val < v_crit.min_score OR v_num_val > v_crit.max_score THEN
        RAISE EXCEPTION 'Score % out of bounds (% to %) for %', v_num_val, v_crit.min_score, v_crit.max_score, v_crit.name;
      END IF;
      v_total_weighted := v_total_weighted + (v_num_val * v_crit.weight);
    ELSE
      IF v_lbl_val NOT IN ('Accept', 'Reject') THEN
        RAISE EXCEPTION 'Decision Accept/Reject required for criterion: %', v_crit.name;
      END IF;
      v_num_val := CASE WHEN v_lbl_val = 'Accept' THEN 1 ELSE 0 END;
      v_total_weighted := v_total_weighted + (v_num_val * v_crit.weight);
    END IF;

    INSERT INTO public.evaluation_scores (
      evaluation_id, criterion_id, score_numeric, score_label, comment
    ) VALUES (
      v_new_eval_id, v_crit.id, v_num_val, v_lbl_val, v_comment_val
    );
  END LOOP;

  UPDATE public.evaluations
  SET total_weighted_score = v_total_weighted
  WHERE id = v_new_eval_id;

  INSERT INTO public.audit_logs (
    actor_profile_id, action, entity_type, entity_id, event_id, metadata
  ) VALUES (
    v_admin_id,
    'admin_edit_evaluation',
    'evaluation',
    v_new_eval_id,
    v_sub.event_id,
    jsonb_build_object(
      'previous_evaluation_id', v_old_eval.id,
      'submission_id', v_sub.id,
      'version_number', v_new_version,
      'previous_total', v_old_eval.total_weighted_score,
      'new_total', v_total_weighted,
      'reason', trim(p_reason)
    )
  );

  RETURN jsonb_build_object(
    'evaluation_id', v_new_eval_id,
    'version_number', v_new_version,
    'total_weighted_score', v_total_weighted
  );
END;
$$;

