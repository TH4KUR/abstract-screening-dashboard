-- 0006_canonical_departments.sql
-- Canonical Medical College & Hospital departments lookup, strict DB normalization trigger on submissions,
-- per-event requires_department toggle, and updated Judge (blind PII + visible department) & oversight RPCs.

-- 1. Canonical departments lookup table
CREATE TABLE IF NOT EXISTS public.departments (
  canonical_name text PRIMARY KEY,
  category text NOT NULL,
  aliases text[] NOT NULL DEFAULT '{}',
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS departments_select_authenticated ON public.departments;
CREATE POLICY departments_select_authenticated ON public.departments
  FOR SELECT TO authenticated
  USING (is_active = true);

INSERT INTO public.departments (canonical_name, category, aliases, sort_order) VALUES
  -- Pre-Clinical
  ('Anatomy', 'Pre-Clinical', ARRAY['anatomy', 'anat'], 10),
  ('Physiology', 'Pre-Clinical', ARRAY['physiology', 'physiol'], 20),
  ('Biochemistry', 'Pre-Clinical', ARRAY['biochemistry', 'biochem', 'clinical biochemistry'], 30),

  -- Para-Clinical
  ('Pathology', 'Para-Clinical', ARRAY['pathology', 'path', 'histopathology', 'clinical pathology'], 40),
  ('Microbiology', 'Para-Clinical', ARRAY['microbiology', 'micro', 'medical microbiology'], 50),
  ('Pharmacology', 'Para-Clinical', ARRAY['pharmacology', 'pharma', 'clinical pharmacology'], 60),
  ('Forensic Medicine & Toxicology', 'Para-Clinical', ARRAY['forensic medicine and toxicology', 'forensic medicine', 'fmt', 'forensic science'], 70),
  ('Community Medicine', 'Para-Clinical', ARRAY['community medicine', 'psm', 'spm', 'preventive and social medicine', 'social and preventive medicine', 'public health'], 80),

  -- Clinical — Medical & Allied
  ('General Medicine', 'Clinical — Medical & Allied', ARRAY['general medicine', 'medicine', 'internal medicine', 'gen medicine', 'gen med'], 90),
  ('Paediatrics', 'Clinical — Medical & Allied', ARRAY['paediatrics', 'pediatrics', 'paeds', 'peds', 'child health'], 100),
  ('Dermatology, Venereology & Leprology', 'Clinical — Medical & Allied', ARRAY['dermatology venereology and leprology', 'dermatology', 'dvl', 'derma', 'skin and vd', 'venereology'], 110),
  ('Psychiatry', 'Clinical — Medical & Allied', ARRAY['psychiatry', 'psych', 'mental health', 'behavioural sciences', 'behavioral sciences'], 120),
  ('Respiratory Medicine', 'Clinical — Medical & Allied', ARRAY['respiratory medicine', 'pulmonology', 'pulmonary medicine', 'tb and chest', 'chest medicine'], 130),
  ('Emergency Medicine', 'Clinical — Medical & Allied', ARRAY['emergency medicine', 'emergency', 'casualty', 'trauma and emergency'], 140),
  ('Physical Medicine & Rehabilitation', 'Clinical — Medical & Allied', ARRAY['physical medicine and rehabilitation', 'pmr', 'rehabilitation medicine'], 150),
  ('Family Medicine', 'Clinical — Medical & Allied', ARRAY['family medicine'], 160),
  ('Geriatrics', 'Clinical — Medical & Allied', ARRAY['geriatrics', 'geriatric medicine'], 170),

  -- Clinical — Surgical & Allied
  ('General Surgery', 'Clinical — Surgical & Allied', ARRAY['general surgery', 'surgery', 'gen surgery', 'gen surg'], 180),
  ('Orthopaedics', 'Clinical — Surgical & Allied', ARRAY['orthopaedics', 'orthopedics', 'ortho', 'orthopaedic surgery', 'orthopedic surgery'], 190),
  ('Obstetrics & Gynaecology', 'Clinical — Surgical & Allied', ARRAY['obstetrics and gynaecology', 'obstetrics and gynecology', 'obg', 'obgyn', 'ob gyn', 'obs and gynae', 'gynaecology', 'gynecology'], 200),
  ('Ophthalmology', 'Clinical — Surgical & Allied', ARRAY['ophthalmology', 'opthalmology', 'ophthal', 'opthal', 'eye'], 210),
  ('Otorhinolaryngology (ENT)', 'Clinical — Surgical & Allied', ARRAY['otorhinolaryngology', 'otorhinolaryngology ent', 'ent', 'ear nose throat', 'ear nose and throat'], 220),
  ('Anaesthesiology', 'Clinical — Surgical & Allied', ARRAY['anaesthesiology', 'anesthesiology', 'anaesthesia', 'anesthesia', 'critical care', 'anaesthesiology and critical care'], 230),
  ('Dentistry', 'Clinical — Surgical & Allied', ARRAY['dentistry', 'dental', 'dental surgery', 'oral and maxillofacial surgery'], 240),
  ('Radiodiagnosis', 'Clinical — Surgical & Allied', ARRAY['radiodiagnosis', 'radiology', 'radio diagnosis', 'radio', 'diagnostic radiology'], 250),
  ('Radiotherapy & Oncology', 'Clinical — Surgical & Allied', ARRAY['radiotherapy and oncology', 'radiotherapy', 'radiation oncology'], 260),

  -- Super-Specialties & Hospital Services
  ('Cardiology', 'Super-Specialties & Hospital Services', ARRAY['cardiology', 'cardio', 'cardiovascular medicine'], 270),
  ('Neurology', 'Super-Specialties & Hospital Services', ARRAY['neurology', 'neuro', 'neuromedicine'], 280),
  ('Nephrology', 'Super-Specialties & Hospital Services', ARRAY['nephrology', 'nephro', 'renal medicine'], 290),
  ('Gastroenterology', 'Super-Specialties & Hospital Services', ARRAY['gastroenterology', 'gastro', 'medical gastroenterology', 'hepatology'], 300),
  ('Endocrinology', 'Super-Specialties & Hospital Services', ARRAY['endocrinology', 'endocrine'], 310),
  ('Medical Oncology', 'Super-Specialties & Hospital Services', ARRAY['medical oncology', 'oncology'], 320),
  ('Haematology', 'Super-Specialties & Hospital Services', ARRAY['haematology', 'hematology', 'clinical haematology', 'clinical hematology'], 330),
  ('Neurosurgery', 'Super-Specialties & Hospital Services', ARRAY['neurosurgery', 'neuro surgery'], 340),
  ('Cardiothoracic & Vascular Surgery', 'Super-Specialties & Hospital Services', ARRAY['cardiothoracic and vascular surgery', 'ctvs', 'cardiothoracic surgery'], 350),
  ('Urology', 'Super-Specialties & Hospital Services', ARRAY['urology', 'genitourinary surgery'], 360),
  ('Plastic & Reconstructive Surgery', 'Super-Specialties & Hospital Services', ARRAY['plastic and reconstructive surgery', 'plastic surgery'], 370),
  ('Paediatric Surgery', 'Super-Specialties & Hospital Services', ARRAY['paediatric surgery', 'pediatric surgery'], 380),
  ('Surgical Gastroenterology', 'Super-Specialties & Hospital Services', ARRAY['surgical gastroenterology', 'sge'], 390),
  ('Surgical Oncology', 'Super-Specialties & Hospital Services', ARRAY['surgical oncology', 'oncosurgery'], 400),
  ('Transfusion Medicine & Immunohematology', 'Super-Specialties & Hospital Services', ARRAY['transfusion medicine and immunohematology', 'transfusion medicine', 'blood bank', 'immunohematology'], 410),
  ('Hospital Administration', 'Super-Specialties & Hospital Services', ARRAY['hospital administration', 'healthcare administration'], 420),
  ('Medical Education & Interdisciplinary', 'Super-Specialties & Hospital Services', ARRAY['medical education and interdisciplinary', 'medical education', 'meu', 'interdisciplinary'], 430),
  ('Other Medical / Allied', 'Super-Specialties & Hospital Services', ARRAY['other medical allied', 'other medical', 'other allied', 'other'], 440)
ON CONFLICT (canonical_name) DO UPDATE
  SET category = EXCLUDED.category,
      aliases = EXCLUDED.aliases,
      sort_order = EXCLUDED.sort_order;

-- 2. SQL Normalization helper
CREATE OR REPLACE FUNCTION public.normalize_medical_department(p_input text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_norm text;
  v_match text;
BEGIN
  IF p_input IS NULL THEN
    RETURN NULL;
  END IF;

  v_norm := lower(btrim(p_input));
  v_norm := regexp_replace(v_norm, '^(department|dept\.?)\s+of\s+', '', 'i');
  v_norm := replace(v_norm, '&', ' and ');
  v_norm := regexp_replace(v_norm, '[(),/.-]+', ' ', 'g');
  v_norm := btrim(regexp_replace(v_norm, '\s+', ' ', 'g'));

  IF v_norm = '' THEN
    RETURN NULL;
  END IF;

  SELECT d.canonical_name
  INTO v_match
  FROM public.departments d
  WHERE d.is_active = true
    AND (
      btrim(regexp_replace(regexp_replace(replace(lower(d.canonical_name), '&', ' and '), '[(),/.-]+', ' ', 'g'), '\s+', ' ', 'g')) = v_norm
      OR v_norm = ANY (d.aliases)
    )
  LIMIT 1;

  RETURN v_match;
END;
$$;

-- 3. Schema updates on events & submissions
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS requires_department boolean NOT NULL DEFAULT true;

ALTER TABLE public.submissions
  ADD COLUMN IF NOT EXISTS department text REFERENCES public.departments(canonical_name);

-- Trigger to strictly normalize submissions.department to canonical form before insert/update
CREATE OR REPLACE FUNCTION public.enforce_submission_canonical_department()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_canonical text;
BEGIN
  IF NEW.department IS NOT NULL AND btrim(NEW.department) <> '' THEN
    v_canonical := public.normalize_medical_department(NEW.department);
    IF v_canonical IS NULL THEN
      RAISE EXCEPTION 'Invalid department "%". Please select a canonical medical department.', NEW.department;
    END IF;
    NEW.department := v_canonical;
  ELSE
    NEW.department := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_submission_canonical_department ON public.submissions;
CREATE TRIGGER trg_enforce_submission_canonical_department
  BEFORE INSERT OR UPDATE OF department ON public.submissions
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_submission_canonical_department();

-- 4. Update get_judge_submissions (returns canonical department while keeping ZERO PII & ZERO participant_id)
DROP FUNCTION IF EXISTS public.get_judge_submissions(uuid, text);

CREATE FUNCTION public.get_judge_submissions(
  p_event_id uuid,
  p_round text DEFAULT 'prelims'
)
RETURNS TABLE (
  submission_id uuid,
  event_id uuid,
  submission_round text,
  blind_code char(5),
  title text,
  department text,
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
    COALESCE(s.department, public.normalize_medical_department(p.department)) AS department,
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
  JOIN public.profiles p ON p.id = s.participant_id
  LEFT JOIN public.submission_files sf ON sf.submission_id = s.id AND sf.is_current = true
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
        WHERE ja.event_id = p_event_id
          AND ja.judge_profile_id = v_profile_id
          AND (ja.submission_id = s.id OR ja.submission_id IS NULL)
      )
    )
  ORDER BY s.submitted_at ASC, s.blind_code ASC;
END;
$$;

-- 5. Update get_judge_scores (returns canonical department; ZERO PII)
DROP FUNCTION IF EXISTS public.get_judge_scores(uuid, text);

CREATE FUNCTION public.get_judge_scores(
  p_event_id uuid,
  p_round text DEFAULT 'prelims'
)
RETURNS TABLE (
  evaluation_id uuid,
  submission_id uuid,
  blind_code char(5),
  title text,
  department text,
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
    COALESCE(s.department, public.normalize_medical_department(p.department)) AS department,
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
  JOIN public.profiles p ON p.id = s.participant_id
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

-- 6. Update get_team_head_submissions, get_event_rankings, and get_chronicles_submissions to prioritize canonical submission department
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
    COALESCE(s.department, public.normalize_medical_department(p.department), p.department) AS department,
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
    COALESCE(s.department, public.normalize_medical_department(p.department), p.department) AS department,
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

