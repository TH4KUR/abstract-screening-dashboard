-- 0002_rls_and_security_functions.sql
-- Database-enforced RBAC, Judge PII blinding, and atomic RPCs

-- Helper functions (SECURITY DEFINER so RLS checks never suffer recursion)
CREATE OR REPLACE FUNCTION public.current_profile_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT id
  FROM public.profiles
  WHERE auth_user_id = auth.uid()
    AND is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_platform_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (
      SELECT is_platform_admin AND is_active
      FROM public.profiles
      WHERE auth_user_id = auth.uid()
      LIMIT 1
    ),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.has_event_role(p_event_id uuid, p_role text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.event_roles er
    JOIN public.profiles p ON p.id = er.profile_id
    WHERE p.auth_user_id = auth.uid()
      AND p.is_active = true
      AND er.event_id = p_event_id
      AND er.role = p_role
      AND er.is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_registered_participant(p_event_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.event_registrations reg
    JOIN public.profiles p ON p.id = reg.profile_id
    WHERE p.auth_user_id = auth.uid()
      AND p.is_active = true
      AND reg.event_id = p_event_id
      AND reg.status = 'active'
  );
$$;

-- Enable RLS on ALL tables
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rubric_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.judging_criteria ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_routing_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.submission_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.judge_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evaluation_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- PROFILES POLICIES (Judges CANNOT read other users' profiles!)
CREATE POLICY profiles_select_own ON public.profiles
  FOR SELECT TO authenticated
  USING (auth_user_id = auth.uid());

CREATE POLICY profiles_select_admin ON public.profiles
  FOR SELECT TO authenticated
  USING (public.is_platform_admin());

CREATE POLICY profiles_select_team_head ON public.profiles
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.event_registrations reg
      WHERE reg.profile_id = profiles.id
        AND reg.status = 'active'
        AND public.has_event_role(reg.event_id, 'team_head')
    )
    OR EXISTS (
      SELECT 1
      FROM public.event_roles er
      WHERE er.profile_id = profiles.id
        AND er.is_active = true
        AND public.has_event_role(er.event_id, 'team_head')
    )
  );

CREATE POLICY profiles_admin_all ON public.profiles
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

-- EVENTS POLICIES
CREATE POLICY events_admin_all ON public.events
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

CREATE POLICY events_select_authorised ON public.events
  FOR SELECT TO authenticated
  USING (
    status <> 'draft'
    AND (
      public.is_registered_participant(id)
      OR public.has_event_role(id, 'judge')
      OR public.has_event_role(id, 'team_head')
    )
  );

-- EVENT REGISTRATIONS POLICIES (Judges CANNOT read registrations!)
CREATE POLICY registrations_admin_all ON public.event_registrations
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

CREATE POLICY registrations_select_own ON public.event_registrations
  FOR SELECT TO authenticated
  USING (profile_id = public.current_profile_id() AND status = 'active');

CREATE POLICY registrations_select_team_head ON public.event_registrations
  FOR SELECT TO authenticated
  USING (public.has_event_role(event_id, 'team_head'));

-- EVENT ROLES POLICIES
CREATE POLICY event_roles_admin_all ON public.event_roles
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

CREATE POLICY event_roles_select_own ON public.event_roles
  FOR SELECT TO authenticated
  USING (profile_id = public.current_profile_id() AND is_active = true);

CREATE POLICY event_roles_select_team_head ON public.event_roles
  FOR SELECT TO authenticated
  USING (public.has_event_role(event_id, 'team_head'));

-- RUBRICS & CRITERIA POLICIES
CREATE POLICY rubrics_admin_all ON public.rubric_versions
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

CREATE POLICY rubrics_select_staff ON public.rubric_versions
  FOR SELECT TO authenticated
  USING (
    public.has_event_role(event_id, 'judge')
    OR public.has_event_role(event_id, 'team_head')
  );

CREATE POLICY criteria_admin_all ON public.judging_criteria
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

CREATE POLICY criteria_select_staff ON public.judging_criteria
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.rubric_versions rv
      WHERE rv.id = judging_criteria.rubric_version_id
        AND (
          public.has_event_role(rv.event_id, 'judge')
          OR public.has_event_role(rv.event_id, 'team_head')
        )
    )
  );

-- SUBMISSIONS POLICIES
-- CRITICAL: Judges have NO direct SELECT on submissions (prevents participant_id leakage).
-- Participants have SELECT ONLY on own rows (zero INSERT/UPDATE/DELETE from client).
CREATE POLICY submissions_admin_all ON public.submissions
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

CREATE POLICY submissions_select_own ON public.submissions
  FOR SELECT TO authenticated
  USING (participant_id = public.current_profile_id());

CREATE POLICY submissions_select_team_head ON public.submissions
  FOR SELECT TO authenticated
  USING (public.has_event_role(event_id, 'team_head'));

-- SUBMISSION FILES POLICIES
CREATE POLICY submission_files_admin_all ON public.submission_files
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

CREATE POLICY submission_files_select_own ON public.submission_files
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.submissions s
      WHERE s.id = submission_files.submission_id
        AND s.participant_id = public.current_profile_id()
    )
  );

CREATE POLICY submission_files_select_team_head ON public.submission_files
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.submissions s
      WHERE s.id = submission_files.submission_id
        AND public.has_event_role(s.event_id, 'team_head')
    )
  );

-- JUDGE ASSIGNMENTS POLICIES
CREATE POLICY judge_assignments_admin_all ON public.judge_assignments
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

CREATE POLICY judge_assignments_select_team_head ON public.judge_assignments
  FOR SELECT TO authenticated
  USING (public.has_event_role(event_id, 'team_head'));

CREATE POLICY judge_assignments_select_own ON public.judge_assignments
  FOR SELECT TO authenticated
  USING (judge_profile_id = public.current_profile_id());

-- EVALUATIONS & SCORES POLICIES (mutations happen via submit_judge_evaluation RPC)
CREATE POLICY evaluations_admin_all ON public.evaluations
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

CREATE POLICY evaluations_select_own ON public.evaluations
  FOR SELECT TO authenticated
  USING (judge_profile_id = public.current_profile_id());

CREATE POLICY evaluations_select_team_head ON public.evaluations
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.submissions s
      WHERE s.id = evaluations.submission_id
        AND public.has_event_role(s.event_id, 'team_head')
    )
  );

CREATE POLICY eval_scores_admin_all ON public.evaluation_scores
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

CREATE POLICY eval_scores_select_own ON public.evaluation_scores
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.evaluations e
      WHERE e.id = evaluation_scores.evaluation_id
        AND e.judge_profile_id = public.current_profile_id()
    )
  );

CREATE POLICY eval_scores_select_team_head ON public.evaluation_scores
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.evaluations e
      JOIN public.submissions s ON s.id = e.submission_id
      WHERE e.id = evaluation_scores.evaluation_id
        AND public.has_event_role(s.event_id, 'team_head')
    )
  );

-- STORAGE & AUDIT POLICIES (Admin only)
CREATE POLICY storage_nodes_admin_all ON public.storage_nodes
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

CREATE POLICY storage_config_admin_all ON public.storage_config
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

CREATE POLICY storage_logs_admin_all ON public.storage_routing_logs
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

CREATE POLICY storage_alerts_admin_all ON public.storage_alerts
  FOR ALL TO authenticated
  USING (public.is_platform_admin())
  WITH CHECK (public.is_platform_admin());

CREATE POLICY audit_logs_admin_select ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.is_platform_admin());

-- ============================================================================
-- STRICTLY BLINDED JUDGE RPCs & TEAM HEAD / RANKING / ANALYTICS RPCs
-- ============================================================================

-- 1. Blinded Judge Submission Queue (ZERO PII, ZERO participant_id)
CREATE OR REPLACE FUNCTION public.get_judge_submissions(
  p_event_id uuid,
  p_round text DEFAULT 'prelims'
)
RETURNS TABLE (
  submission_id uuid,
  event_id uuid,
  submission_round text,
  blind_code char(5),
  title text,
  status text,
  submission_type text,
  preview_mode text,
  drive_file_id text,
  drive_preview_url text,
  drive_url text,
  submitted_at timestamptz,
  structured_content jsonb,
  extracted_media jsonb,
  structured_status text,
  my_evaluation_id uuid,
  my_total_weighted_score numeric,
  my_overall_comment text,
  my_evaluated_at timestamptz,
  my_scores jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_profile_id uuid := public.current_profile_id();
  v_has_explicit_assignments boolean;
BEGIN
  IF v_profile_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF NOT (public.is_platform_admin() OR public.has_event_role(p_event_id, 'judge')) THEN
    RAISE EXCEPTION 'Forbidden: Judge role required for event';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.judge_assignments ja
    WHERE ja.event_id = p_event_id
  ) INTO v_has_explicit_assignments;

  RETURN QUERY
  SELECT
    s.id AS submission_id,
    s.event_id,
    s.submission_round,
    s.blind_code,
    s.title,
    s.status,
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
    sf.structured_content,
    sf.extracted_media,
    COALESCE(sf.structured_status, 'not_applicable') AS structured_status,
    e.id AS my_evaluation_id,
    e.total_weighted_score AS my_total_weighted_score,
    e.overall_comment AS my_overall_comment,
    e.submitted_at AS my_evaluated_at,
    COALESCE(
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
    ) AS my_scores
  FROM public.submissions s
  JOIN public.events ev ON ev.id = s.event_id
  LEFT JOIN public.submission_files sf
    ON sf.submission_id = s.id AND sf.is_current = true
  LEFT JOIN public.evaluations e
    ON e.submission_id = s.id
    AND e.judge_profile_id = v_profile_id
    AND e.is_active = true
  WHERE s.event_id = p_event_id
    AND s.submission_round = p_round
    AND s.status IN ('final', 'under_evaluation', 'evaluation_completed')
    AND (
      NOT v_has_explicit_assignments
      OR public.is_platform_admin()
      OR EXISTS (
        SELECT 1 FROM public.judge_assignments ja
        WHERE ja.submission_id = s.id
          AND ja.judge_profile_id = v_profile_id
      )
    )
  ORDER BY s.blind_code ASC, s.submitted_at ASC;
END;
$$;

-- 2. Atomic Judge Evaluation & Non-Destructive Re-Evaluation RPC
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

  UPDATE public.submissions
  SET status = 'evaluation_completed'
  WHERE id = p_submission_id
    AND status IN ('final', 'under_evaluation');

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

-- 3. Blinded Judge View Scores RPC (own scores, or cross-judge if event allows; ZERO PII)
CREATE OR REPLACE FUNCTION public.get_judge_scores(
  p_event_id uuid,
  p_round text DEFAULT 'prelims'
)
RETURNS TABLE (
  evaluation_id uuid,
  submission_id uuid,
  blind_code char(5),
  title text,
  is_own_evaluation boolean,
  judge_label text,
  version_number integer,
  total_weighted_score numeric,
  submitted_at timestamptz,
  scores jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_profile_id uuid := public.current_profile_id();
  v_allow_cross boolean;
BEGIN
  IF v_profile_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF NOT (public.is_platform_admin() OR public.has_event_role(p_event_id, 'judge')) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  SELECT allow_cross_judge_scores INTO v_allow_cross
  FROM public.events WHERE id = p_event_id;

  RETURN QUERY
  SELECT
    e.id AS evaluation_id,
    s.id AS submission_id,
    s.blind_code,
    s.title,
    (e.judge_profile_id = v_profile_id) AS is_own_evaluation,
    CASE
      WHEN e.judge_profile_id = v_profile_id THEN 'You'
      ELSE 'Peer Judge'
    END AS judge_label,
    e.version_number,
    e.total_weighted_score,
    e.submitted_at,
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'criterion_id', es.criterion_id,
            'score_numeric', es.score_numeric,
            'score_label', es.score_label
          )
        )
        FROM public.evaluation_scores es
        WHERE es.evaluation_id = e.id
      ),
      '[]'::jsonb
    ) AS scores
  FROM public.submissions s
  JOIN public.evaluations e
    ON e.submission_id = s.id AND e.is_active = true
  WHERE s.event_id = p_event_id
    AND s.submission_round = p_round
    AND (
      e.judge_profile_id = v_profile_id
      OR COALESCE(v_allow_cross, false) = true
      OR public.is_platform_admin()
    )
  ORDER BY s.blind_code ASC, e.submitted_at DESC;
END;
$$;

-- 4. Ranking & Finalist Shortlisting RPC (Admin & Team Head ONLY; never Judges)
CREATE OR REPLACE FUNCTION public.get_event_rankings(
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

