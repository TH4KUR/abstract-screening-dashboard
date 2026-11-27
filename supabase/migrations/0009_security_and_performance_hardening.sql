-- 0009_security_and_performance_hardening.sql
-- Composite indexes, initPlan RLS helper caching, SQL storage aggregation,
-- immutable privilege audit triggers, and single-pass CTE ranking RPC.

-- 1. Missing indexes for analytics, judge scorebooks, chronicles, and storage monitoring
CREATE INDEX IF NOT EXISTS idx_evaluations_judge_active
  ON public.evaluations(judge_profile_id, is_active)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_submissions_round_status
  ON public.submissions(submission_round, status, event_id);

CREATE INDEX IF NOT EXISTS idx_storage_logs_created_desc
  ON public.storage_routing_logs(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_storage_alerts_ack_created_desc
  ON public.storage_alerts(acknowledged, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_events_chronicles_active
  ON public.events(expose_in_chronicles, submission_type)
  WHERE expose_in_chronicles = true;

-- 2. Statement-cached (initPlan) RLS helper wrapping for hot select policies
DROP POLICY IF EXISTS profiles_select_admin ON public.profiles;
CREATE POLICY profiles_select_admin ON public.profiles
  FOR SELECT TO authenticated
  USING ((SELECT public.is_platform_admin()));

DROP POLICY IF EXISTS submissions_select_own ON public.submissions;
CREATE POLICY submissions_select_own ON public.submissions
  FOR SELECT TO authenticated
  USING (participant_id = (SELECT public.current_profile_id()));

DROP POLICY IF EXISTS evaluations_select_own ON public.evaluations;
CREATE POLICY evaluations_select_own ON public.evaluations
  FOR SELECT TO authenticated
  USING (judge_profile_id = (SELECT public.current_profile_id()));

-- 3. Database-side byte summation per storage node (avoids fetching all file rows in Edge Functions)
CREATE OR REPLACE FUNCTION public.get_storage_node_byte_totals()
RETURNS TABLE (
  storage_node_id uuid,
  total_bytes bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'Forbidden: Administrator or service_role required';
  END IF;

  RETURN QUERY
  SELECT
    sf.storage_node_id,
    COALESCE(SUM(sf.file_size_bytes), 0)::bigint AS total_bytes
  FROM public.submission_files sf
  GROUP BY sf.storage_node_id;
END;
$$;

-- 4. Automatic immutable audit trail for privilege and role grants/revocations
CREATE OR REPLACE FUNCTION public.audit_role_and_privilege_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := public.current_profile_id();
BEGIN
  IF TG_TABLE_NAME = 'event_roles' THEN
    INSERT INTO public.audit_logs (
      actor_profile_id, action, entity_type, entity_id, event_id, metadata
    ) VALUES (
      v_actor,
      CASE
        WHEN TG_OP = 'INSERT' THEN 'grant_event_role'
        WHEN NEW.is_active = false AND COALESCE(OLD.is_active, true) = true THEN 'revoke_event_role'
        ELSE 'update_event_role'
      END,
      'event_role',
      NEW.id,
      NEW.event_id,
      jsonb_build_object(
        'target_profile_id', NEW.profile_id,
        'role', NEW.role,
        'is_active', NEW.is_active
      )
    );
  ELSIF TG_TABLE_NAME = 'profiles' THEN
    IF NEW.is_platform_admin IS DISTINCT FROM OLD.is_platform_admin
       OR NEW.is_chronicles_team IS DISTINCT FROM OLD.is_chronicles_team
       OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      INSERT INTO public.audit_logs (
        actor_profile_id, action, entity_type, entity_id, metadata
      ) VALUES (
        v_actor,
        'update_profile_privileges',
        'profile',
        NEW.id,
        jsonb_build_object(
          'is_platform_admin', NEW.is_platform_admin,
          'is_chronicles_team', NEW.is_chronicles_team,
          'is_active', NEW.is_active
        )
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_event_roles_changes ON public.event_roles;
CREATE TRIGGER trg_audit_event_roles_changes
  AFTER INSERT OR UPDATE ON public.event_roles
  FOR EACH ROW
  EXECUTE FUNCTION public.audit_role_and_privilege_changes();

DROP TRIGGER IF EXISTS trg_audit_profile_privileges ON public.profiles;
CREATE TRIGGER trg_audit_profile_privileges
  AFTER UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.audit_role_and_privilege_changes();

-- 5. Single-pass CTE optimization for get_event_rankings (eliminates correlated O(N*E) subquery)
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
    COALESCE(ca.criterion_averages, '[]'::jsonb) AS criterion_averages
  FROM ranked r
  JOIN tie_counts tc ON tc.rnk = r.rnk
  LEFT JOIN crit_agg_by_sub ca ON ca.sub_id = r.sub_id
  ORDER BY r.rnk ASC, r.submitted_at ASC;
END;
$$;

