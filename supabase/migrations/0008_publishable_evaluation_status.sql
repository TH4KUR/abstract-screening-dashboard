-- 0008_publishable_evaluation_status.sql
-- Make evaluation_completed explicitly publishable alongside Shortlist Publication rather than
-- auto-updating on judge score submission. Non-shortlisted delegates remain on 'final'.

-- 1. Reset any auto-updated 'evaluation_completed' prelims submissions where the delegate is NOT
--    an actively published shortlisted finalist.
UPDATE public.submissions s
SET status = 'final'
WHERE s.submission_round = 'prelims'
  AND s.status IN ('under_evaluation', 'evaluation_completed')
  AND NOT EXISTS (
    SELECT 1
    FROM public.event_registrations reg
    WHERE reg.event_id = s.event_id
      AND reg.profile_id = s.participant_id
      AND reg.status = 'active'
      AND reg.is_finalist = true
      AND reg.finalist_published = true
  );

-- Reset any finals submissions that were auto-marked (Finals uses judge evaluations directly)
UPDATE public.submissions
SET status = 'final'
WHERE submission_round = 'finals'
  AND status IN ('under_evaluation', 'evaluation_completed');

-- 2. Replace submit_judge_evaluation so judging NEVER auto-promotes submissions.status
--    to 'evaluation_completed' (only explicit shortlist publication updates shortlisted finalists).
CREATE OR REPLACE FUNCTION public.submit_judge_evaluation(
  p_submission_id uuid,
  p_scores jsonb,
  p_overall_comment text DEFAULT NULL,
  p_is_reevaluation boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_profile_id uuid := public.current_profile_id();
  v_sub record;
  v_event record;
  v_rubric_id uuid;
  v_existing_eval record;
  v_new_eval_id uuid;
  v_new_version integer := 1;
  v_total_weighted numeric(10,2) := 0;
  v_crit record;
  v_item jsonb;
  v_num_val numeric;
  v_lbl_val text;
  v_comment_val text;
  v_has_explicit boolean;
BEGIN
  IF v_profile_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT * INTO v_sub FROM public.submissions WHERE id = p_submission_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Submission not found';
  END IF;

  IF v_sub.status NOT IN ('final', 'under_evaluation', 'evaluation_completed') THEN
    RAISE EXCEPTION 'Submission is not in an evaluable state (current: %)', v_sub.status;
  END IF;

  SELECT * INTO v_event FROM public.events WHERE id = v_sub.event_id;
  IF v_event.status = 'archived' THEN
    RAISE EXCEPTION 'Cannot evaluate submissions for an archived event';
  END IF;

  IF NOT (public.is_platform_admin() OR public.has_event_role(v_sub.event_id, 'judge')) THEN
    RAISE EXCEPTION 'Forbidden: Active judge role required';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.judge_assignments WHERE event_id = v_sub.event_id
  ) INTO v_has_explicit;

  IF v_has_explicit AND NOT public.is_platform_admin() THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.judge_assignments
      WHERE submission_id = p_submission_id AND judge_profile_id = v_profile_id
    ) THEN
      RAISE EXCEPTION 'Forbidden: Submission is not assigned to this judge';
    END IF;
  END IF;

  SELECT id INTO v_rubric_id
  FROM public.rubric_versions
  WHERE event_id = v_sub.event_id
    AND submission_round = v_sub.submission_round
    AND is_active = true
  LIMIT 1;

  IF v_rubric_id IS NULL THEN
    RAISE EXCEPTION 'No active rubric configured for this event round';
  END IF;

  SELECT * INTO v_existing_eval
  FROM public.evaluations
  WHERE submission_id = p_submission_id
    AND judge_profile_id = v_profile_id
    AND is_active = true;

  IF FOUND THEN
    IF NOT p_is_reevaluation THEN
      RAISE EXCEPTION 'Evaluation already exists. Use re-evaluate confirmation to submit a new version.';
    END IF;
    IF NOT v_event.allow_reevaluation AND NOT public.is_platform_admin() THEN
      RAISE EXCEPTION 'Re-evaluation is disabled for this event';
    END IF;
    v_new_version := v_existing_eval.version_number + 1;
    UPDATE public.evaluations SET is_active = false WHERE id = v_existing_eval.id;
  END IF;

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
    p_submission_id,
    v_profile_id,
    v_rubric_id,
    v_new_version,
    true,
    0,
    NULLIF(trim(COALESCE(p_overall_comment, '')), ''),
    CASE WHEN v_existing_eval.id IS NOT NULL THEN v_existing_eval.id ELSE NULL END
  )
  RETURNING id INTO v_new_eval_id;

  FOR v_crit IN
    SELECT * FROM public.judging_criteria
    WHERE rubric_version_id = v_rubric_id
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

    IF v_crit.comment_required AND v_comment_val IS NULL THEN
      RAISE EXCEPTION 'Comment required for criterion: %', v_crit.name;
    END IF;

    IF v_crit.criterion_type = 'numeric_scale' THEN
      IF v_item->>'score_numeric' IS NULL OR trim(v_item->>'score_numeric') = '' THEN
        IF v_crit.is_mandatory THEN
          RAISE EXCEPTION 'Numeric score required for criterion: %', v_crit.name;
        END IF;
        CONTINUE;
      END IF;
      v_num_val := (v_item->>'score_numeric')::numeric;
      IF v_num_val < v_crit.min_score OR v_num_val > v_crit.max_score THEN
        RAISE EXCEPTION 'Score % out of bounds (% to %) for %', v_num_val, v_crit.min_score, v_crit.max_score, v_crit.name;
      END IF;
      v_total_weighted := v_total_weighted + (v_num_val * v_crit.weight);
    ELSE
      IF v_lbl_val IS NULL OR v_lbl_val NOT IN ('Accept', 'Reject') THEN
        IF v_crit.is_mandatory THEN
          RAISE EXCEPTION 'Decision Accept/Reject required for criterion: %', v_crit.name;
        END IF;
        CONTINUE;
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

  -- Note: submissions.status intentionally remains 'final'. Admin shortlist publication
  -- promotes ONLY shortlisted finalists to 'evaluation_completed'.

  INSERT INTO public.audit_logs (
    actor_profile_id, action, entity_type, entity_id, event_id, metadata
  ) VALUES (
    v_profile_id,
    CASE WHEN p_is_reevaluation THEN 'reevaluate_submission' ELSE 'submit_evaluation' END,
    'evaluation',
    v_new_eval_id,
    v_sub.event_id,
    jsonb_build_object(
      'submission_id', p_submission_id,
      'version_number', v_new_version,
      'total_weighted_score', v_total_weighted
    )
  );

  RETURN jsonb_build_object(
    'evaluation_id', v_new_eval_id,
    'version_number', v_new_version,
    'total_weighted_score', v_total_weighted
  );
END;
$$;

-- 3. Update get_event_analytics to measure judging progress via active evaluations rather
--    than relying on submissions.status = 'evaluation_completed'.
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
    AND s.status IN ('final', 'under_evaluation', 'evaluation_completed')
    AND (p_event_id IS NULL OR s.event_id = p_event_id)
    AND EXISTS (
      SELECT 1 FROM public.evaluations e
      WHERE e.submission_id = s.id AND e.is_active = true
    );

  v_pending_evaluations := GREATEST(v_total_submissions - v_completed_evaluations, 0);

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

