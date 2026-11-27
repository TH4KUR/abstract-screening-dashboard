-- 0007_ranking_judge_exclusions.sql
-- Per-event/round Judge Ranking Inclusion/Exclusion controls, completion stats RPC,
-- and updated get_event_rankings that excludes selected judges without deleting scores.

CREATE TABLE IF NOT EXISTS public.ranking_judge_exclusions (
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  submission_round text NOT NULL DEFAULT 'prelims'
    CHECK (submission_round IN ('prelims', 'finals')),
  judge_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  excluded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  excluded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, submission_round, judge_profile_id)
);

CREATE INDEX IF NOT EXISTS idx_ranking_judge_exclusions_event_round
  ON public.ranking_judge_exclusions(event_id, submission_round);

ALTER TABLE public.ranking_judge_exclusions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ranking_exclusions_select_admin_head ON public.ranking_judge_exclusions;
CREATE POLICY ranking_exclusions_select_admin_head ON public.ranking_judge_exclusions
  FOR SELECT TO authenticated
  USING (
    public.is_platform_admin()
    OR public.has_event_role(event_id, 'team_head')
  );

DROP POLICY IF EXISTS ranking_exclusions_admin_write ON public.ranking_judge_exclusions;
CREATE POLICY ranking_exclusions_admin_write ON public.ranking_judge_exclusions
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

-- Per-judge completion & scoring statistics for an event round
CREATE OR REPLACE FUNCTION public.get_ranking_judge_stats(
  p_event_id uuid,
  p_round text DEFAULT 'prelims'
)
RETURNS TABLE (
  judge_profile_id uuid,
  judge_name text,
  judge_email text,
  evaluated_count bigint,
  total_submissions bigint,
  completion_pct numeric,
  avg_score_given numeric,
  min_score_given numeric,
  max_score_given numeric,
  is_complete boolean,
  is_excluded boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total_submissions bigint := 0;
BEGIN
  IF NOT (public.is_platform_admin() OR public.has_event_role(p_event_id, 'team_head')) THEN
    RAISE EXCEPTION 'Forbidden: Admin or Team Head access required';
  END IF;

  SELECT COUNT(*)
  INTO v_total_submissions
  FROM public.submissions s
  WHERE s.event_id = p_event_id
    AND s.submission_round = p_round
    AND s.status IN ('final', 'under_evaluation', 'evaluation_completed');

  RETURN QUERY
  WITH event_judges AS (
    SELECT DISTINCT er.profile_id AS jp_id
    FROM public.event_roles er
    WHERE er.event_id = p_event_id
      AND er.role = 'judge'
      AND er.is_active = true
    UNION
    SELECT DISTINCT e.judge_profile_id AS jp_id
    FROM public.evaluations e
    JOIN public.submissions s ON s.id = e.submission_id
    WHERE s.event_id = p_event_id
      AND s.submission_round = p_round
      AND e.is_active = true
  ),
  judge_evals AS (
    SELECT
      e.judge_profile_id AS jp_id,
      COUNT(DISTINCT s.id) AS eval_cnt,
      ROUND(AVG(e.total_weighted_score), 2) AS avg_sc,
      MIN(e.total_weighted_score) AS min_sc,
      MAX(e.total_weighted_score) AS max_sc
    FROM public.evaluations e
    JOIN public.submissions s ON s.id = e.submission_id
    WHERE s.event_id = p_event_id
      AND s.submission_round = p_round
      AND s.status IN ('final', 'under_evaluation', 'evaluation_completed')
      AND e.is_active = true
    GROUP BY e.judge_profile_id
  )
  SELECT
    p.id AS judge_profile_id,
    p.full_name AS judge_name,
    p.email::text AS judge_email,
    COALESCE(je.eval_cnt, 0) AS evaluated_count,
    v_total_submissions AS total_submissions,
    CASE
      WHEN v_total_submissions > 0 THEN ROUND((COALESCE(je.eval_cnt, 0)::numeric / v_total_submissions::numeric) * 100, 1)
      ELSE 0::numeric
    END AS completion_pct,
    je.avg_sc AS avg_score_given,
    je.min_sc AS min_score_given,
    je.max_sc AS max_score_given,
    (v_total_submissions > 0 AND COALESCE(je.eval_cnt, 0) >= v_total_submissions) AS is_complete,
    (rge.judge_profile_id IS NOT NULL) AS is_excluded
  FROM event_judges ej
  JOIN public.profiles p ON p.id = ej.jp_id
  LEFT JOIN judge_evals je ON je.jp_id = ej.jp_id
  LEFT JOIN public.ranking_judge_exclusions rge
    ON rge.event_id = p_event_id
    AND rge.submission_round = p_round
    AND rge.judge_profile_id = ej.jp_id
  ORDER BY is_excluded ASC, COALESCE(je.eval_cnt, 0) DESC, p.full_name ASC;
END;
$$;

-- Admin-only toggle for including/excluding an individual judge's scores from ranking
CREATE OR REPLACE FUNCTION public.set_ranking_judge_exclusion(
  p_event_id uuid,
  p_round text,
  p_judge_profile_id uuid,
  p_excluded boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_admin_id uuid := public.current_profile_id();
BEGIN
  IF NOT public.is_platform_admin() OR v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Forbidden: Administrator role required';
  END IF;

  IF p_excluded THEN
    INSERT INTO public.ranking_judge_exclusions (event_id, submission_round, judge_profile_id, excluded_by)
    VALUES (p_event_id, p_round, p_judge_profile_id, v_admin_id)
    ON CONFLICT (event_id, submission_round, judge_profile_id) DO NOTHING;
  ELSE
    DELETE FROM public.ranking_judge_exclusions
    WHERE event_id = p_event_id
      AND submission_round = p_round
      AND judge_profile_id = p_judge_profile_id;
  END IF;

  INSERT INTO public.audit_logs (actor_profile_id, action, entity_type, entity_id, event_id, metadata)
  VALUES (
    v_admin_id,
    CASE WHEN p_excluded THEN 'exclude_judge_from_ranking' ELSE 'include_judge_in_ranking' END,
    'profile',
    p_judge_profile_id,
    p_event_id,
    jsonb_build_object('submission_round', p_round, 'excluded', p_excluded)
  );
END;
$$;

-- Admin-only bulk exclude incomplete judges or reset to include all judges
CREATE OR REPLACE FUNCTION public.bulk_set_incomplete_judges_exclusion(
  p_event_id uuid,
  p_round text,
  p_exclude_incomplete boolean
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_admin_id uuid := public.current_profile_id();
  v_total_submissions bigint := 0;
  v_affected integer := 0;
BEGIN
  IF NOT public.is_platform_admin() OR v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Forbidden: Administrator role required';
  END IF;

  IF NOT p_exclude_incomplete THEN
    DELETE FROM public.ranking_judge_exclusions
    WHERE event_id = p_event_id
      AND submission_round = p_round;
    GET DIAGNOSTICS v_affected = ROW_COUNT;

    INSERT INTO public.audit_logs (actor_profile_id, action, entity_type, event_id, metadata)
    VALUES (
      v_admin_id,
      'include_all_judges_in_ranking',
      'event',
      p_event_id,
      jsonb_build_object('submission_round', p_round, 'cleared_count', v_affected)
    );
    RETURN v_affected;
  END IF;

  SELECT COUNT(*)
  INTO v_total_submissions
  FROM public.submissions s
  WHERE s.event_id = p_event_id
    AND s.submission_round = p_round
    AND s.status IN ('final', 'under_evaluation', 'evaluation_completed');

  INSERT INTO public.ranking_judge_exclusions (event_id, submission_round, judge_profile_id, excluded_by)
  SELECT
    p_event_id,
    p_round,
    ej.jp_id,
    v_admin_id
  FROM (
    SELECT DISTINCT er.profile_id AS jp_id
    FROM public.event_roles er
    WHERE er.event_id = p_event_id AND er.role = 'judge' AND er.is_active = true
    UNION
    SELECT DISTINCT e.judge_profile_id AS jp_id
    FROM public.evaluations e
    JOIN public.submissions s ON s.id = e.submission_id
    WHERE s.event_id = p_event_id AND s.submission_round = p_round AND e.is_active = true
  ) ej
  LEFT JOIN (
    SELECT e.judge_profile_id AS jp_id, COUNT(DISTINCT s.id) AS eval_cnt
    FROM public.evaluations e
    JOIN public.submissions s ON s.id = e.submission_id
    WHERE s.event_id = p_event_id
      AND s.submission_round = p_round
      AND s.status IN ('final', 'under_evaluation', 'evaluation_completed')
      AND e.is_active = true
    GROUP BY e.judge_profile_id
  ) cnt ON cnt.jp_id = ej.jp_id
  WHERE COALESCE(cnt.eval_cnt, 0) < v_total_submissions
  ON CONFLICT (event_id, submission_round, judge_profile_id) DO NOTHING;

  GET DIAGNOSTICS v_affected = ROW_COUNT;

  INSERT INTO public.audit_logs (actor_profile_id, action, entity_type, event_id, metadata)
  VALUES (
    v_admin_id,
    'exclude_all_incomplete_judges_from_ranking',
    'event',
    p_event_id,
    jsonb_build_object('submission_round', p_round, 'newly_excluded_count', v_affected)
  );
  RETURN v_affected;
END;
$$;

-- Recreate get_event_rankings excluding any judge present in ranking_judge_exclusions for (event_id, submission_round)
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
      ON e.submission_id = s.id
      AND e.is_active = true
      AND NOT EXISTS (
        SELECT 1
        FROM public.ranking_judge_exclusions rge
        WHERE rge.event_id = s.event_id
          AND rge.submission_round = s.submission_round
          AND rge.judge_profile_id = e.judge_profile_id
      )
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
      COALESCE(s.department, public.normalize_medical_department(p.department), p.department) AS dept_txt,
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
        WHERE evl.submission_id = r.sub_id
          AND evl.is_active = true
          AND NOT EXISTS (
            SELECT 1
            FROM public.ranking_judge_exclusions rge
            WHERE rge.event_id = p_event_id
              AND rge.submission_round = p_round
              AND rge.judge_profile_id = evl.judge_profile_id
          )
        GROUP BY evl.submission_id
      ),
      '[]'::jsonb
    ) AS criterion_averages
  FROM ranked r
  JOIN tie_counts tc ON tc.rnk = r.rnk
  ORDER BY r.rnk ASC, r.submitted_at ASC;
END;
$$;

