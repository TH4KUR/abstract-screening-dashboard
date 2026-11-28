-- ============================================================================
-- Migration 0013: Extended File Types (PPT, PDF, Images) & Per-Event Additional
--                 File Upload Slot with Custom Heading Subfolder & Description
-- ============================================================================

-- 1) Event-level additional file upload configuration
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS extra_upload_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS extra_upload_required boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS extra_upload_heading text,
  ADD COLUMN IF NOT EXISTS extra_upload_description text,
  ADD COLUMN IF NOT EXISTS extra_upload_accepted_extensions text[] NOT NULL DEFAULT ARRAY[
    '.doc', '.docx', '.ppt', '.pptx', '.pdf', '.jpg', '.jpeg', '.png', '.webp'
  ],
  ADD COLUMN IF NOT EXISTS extra_upload_max_file_size_bytes bigint NOT NULL DEFAULT 10485760
    CHECK (extra_upload_max_file_size_bytes > 0);

-- 2) Distinguish primary vs extra submission files cleanly without duplicating submission joins
ALTER TABLE public.submission_files
  ADD COLUMN IF NOT EXISTS file_slot text NOT NULL DEFAULT 'primary'
    CHECK (file_slot IN ('primary', 'extra')),
  ADD COLUMN IF NOT EXISTS slot_heading text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_current_file_per_submission_slot
  ON public.submission_files(submission_id, file_slot)
  WHERE is_current = true;

-- 3) Update get_judge_submissions (returns primary + extra file preview metadata; ZERO PII)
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
  extra_file_heading text,
  extra_drive_file_id text,
  extra_drive_preview_url text,
  extra_original_filename text,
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
    COALESCE(sf_extra.slot_heading, ev.extra_upload_heading) AS extra_file_heading,
    sf_extra.object_path_or_file_id AS extra_drive_file_id,
    sf_extra.drive_preview_url AS extra_drive_preview_url,
    sf_extra.original_filename AS extra_original_filename,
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
  LEFT JOIN public.submission_files sf
    ON sf.submission_id = s.id
    AND sf.file_slot = 'primary'
    AND sf.is_current = true
  LEFT JOIN public.submission_files sf_extra
    ON sf_extra.submission_id = s.id
    AND sf_extra.file_slot = 'extra'
    AND sf_extra.is_current = true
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

-- 4) Update get_team_head_submissions (Team Head / Admin oversight + extra file metadata)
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
  extra_file_heading text,
  extra_drive_file_id text,
  extra_drive_folder_id text,
  extra_drive_preview_url text,
  extra_original_filename text,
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
    COALESCE(sf_extra.slot_heading, ev.extra_upload_heading) AS extra_file_heading,
    sf_extra.object_path_or_file_id AS extra_drive_file_id,
    CASE WHEN sn_extra.provider_type = 'google_drive' THEN sf_extra.bucket_or_folder_id ELSE NULL END AS extra_drive_folder_id,
    sf_extra.drive_preview_url AS extra_drive_preview_url,
    sf_extra.original_filename AS extra_original_filename,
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
    ON sf.submission_id = s.id
    AND sf.file_slot = 'primary'
    AND sf.is_current = true
  LEFT JOIN public.storage_nodes sn
    ON sn.id = sf.storage_node_id
  LEFT JOIN public.submission_files sf_extra
    ON sf_extra.submission_id = s.id
    AND sf_extra.file_slot = 'extra'
    AND sf_extra.is_current = true
  LEFT JOIN public.storage_nodes sn_extra
    ON sn_extra.id = sf_extra.storage_node_id
  WHERE s.event_id = p_event_id
    AND s.submission_round = p_round
    AND s.status <> 'uploading'
  ORDER BY s.submitted_at DESC NULLS LAST, p.full_name ASC;
END;
$$;

-- 5) Filter Chronicles query strictly to primary submission files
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
  LEFT JOIN public.submission_files sf
    ON sf.submission_id = s.id
    AND sf.file_slot = 'primary'
    AND sf.is_current = true
  WHERE s.event_id = p_event_id
    AND s.submission_round = p_round
    AND ev.expose_in_chronicles = true
    AND ev.submission_type = 'document'
    AND s.status IN ('final', 'under_evaluation', 'evaluation_completed')
  ORDER BY s.submitted_at DESC;
END;
$$;

-- 6) Distinguish extra heading subfolders cleanly in get_team_head_drive_folders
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
    CASE
      WHEN sf.file_slot = 'extra' AND NULLIF(trim(COALESCE(sf.slot_heading, '')), '') IS NOT NULL THEN
        CONCAT(
          CASE WHEN p_round = 'finals' THEN 'Finals' ELSE 'Prelims' END,
          ' / ',
          ev.name,
          ' / ',
          trim(sf.slot_heading),
          ' (',
          sn.node_name,
          ')'
        )
      ELSE
        CONCAT(
          CASE WHEN p_round = 'finals' THEN 'Finals' ELSE 'Prelims' END,
          ' / ',
          ev.name,
          ' (',
          sn.node_name,
          ')'
        )
    END AS label,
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
    AND NOT sf.bucket_or_folder_id LIKE 'CONFIGURE_%';
END;
$$;

