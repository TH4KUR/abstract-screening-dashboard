-- ============================================================================
-- Migration 0014: Expandable Multiple Additional File Uploads & Per-Slot
--                 Judge Visibility Toggle
-- ============================================================================

-- 1) Store ordered array of additional upload slots on events
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS extra_upload_slots jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Backfill any existing 0013 single-slot extra upload configuration cleanly
UPDATE public.events
SET extra_upload_slots = jsonb_build_array(
  jsonb_build_object(
    'id', 'slot-1',
    'heading', COALESCE(NULLIF(trim(extra_upload_heading), ''), 'Additional Files'),
    'description', extra_upload_description,
    'required', COALESCE(extra_upload_required, false),
    'judges_can_view', true,
    'accepted_extensions', COALESCE(
      to_jsonb(extra_upload_accepted_extensions),
      '[".doc", ".docx", ".ppt", ".pptx", ".pdf", ".jpg", ".jpeg", ".png", ".webp"]'::jsonb
    ),
    'max_file_size_bytes', COALESCE(extra_upload_max_file_size_bytes, 10485760)
  )
)
WHERE extra_upload_enabled = true
  AND jsonb_array_length(COALESCE(extra_upload_slots, '[]'::jsonb)) = 0;

-- 2) Support multiple active 'extra' files per submission via stable slot_key
ALTER TABLE public.submission_files
  ADD COLUMN IF NOT EXISTS file_slot_key text NOT NULL DEFAULT 'primary';

UPDATE public.submission_files
SET file_slot_key = 'slot-1'
WHERE file_slot = 'extra'
  AND file_slot_key = 'primary';

DROP INDEX IF EXISTS public.uq_current_file_per_submission_slot;

CREATE UNIQUE INDEX IF NOT EXISTS uq_current_file_per_submission_slot_key
  ON public.submission_files(submission_id, file_slot, file_slot_key)
  WHERE is_current = true;

-- 3) Update get_judge_submissions: strictly filter extra_files to slots with judges_can_view = true (ZERO PII)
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
  extra_files jsonb,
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
    (ef.visible_extra_files->0->>'heading')::text AS extra_file_heading,
    (ef.visible_extra_files->0->>'drive_file_id')::text AS extra_drive_file_id,
    (ef.visible_extra_files->0->>'drive_preview_url')::text AS extra_drive_preview_url,
    (ef.visible_extra_files->0->>'original_filename')::text AS extra_original_filename,
    COALESCE(ef.visible_extra_files, '[]'::jsonb) AS extra_files,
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
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(
      jsonb_build_object(
        'slot_key', sf_e.file_slot_key,
        'heading', COALESCE(NULLIF(trim(COALESCE(sf_e.slot_heading, '')), ''), slot_cfg.heading, ev.extra_upload_heading, 'Additional File'),
        'drive_file_id', sf_e.object_path_or_file_id,
        'drive_preview_url', sf_e.drive_preview_url,
        'original_filename', sf_e.original_filename
      )
      ORDER BY COALESCE(slot_cfg.ord, 9999), sf_e.uploaded_at ASC
    ) AS visible_extra_files
    FROM public.submission_files sf_e
    LEFT JOIN LATERAL (
      SELECT
        (elem->>'heading') AS heading,
        COALESCE((elem->>'judges_can_view')::boolean, false) AS judges_can_view,
        ord
      FROM jsonb_array_elements(COALESCE(ev.extra_upload_slots, '[]'::jsonb)) WITH ORDINALITY AS t(elem, ord)
      WHERE elem->>'id' = sf_e.file_slot_key
         OR (
           sf_e.slot_heading IS NOT NULL
           AND lower(trim(COALESCE(elem->>'heading', ''))) = lower(trim(sf_e.slot_heading))
         )
      ORDER BY CASE WHEN elem->>'id' = sf_e.file_slot_key THEN 0 ELSE 1 END, ord ASC
      LIMIT 1
    ) slot_cfg ON true
    WHERE sf_e.submission_id = s.id
      AND sf_e.file_slot = 'extra'
      AND sf_e.is_current = true
      AND (
        CASE
          WHEN jsonb_array_length(COALESCE(ev.extra_upload_slots, '[]'::jsonb)) > 0
            THEN COALESCE(slot_cfg.judges_can_view, false)
          ELSE COALESCE(ev.extra_upload_enabled, false)
        END
      )
  ) ef ON true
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

-- 4) Update get_team_head_submissions: return ALL extra_files (with drive_folder_id) for Team Head / Admin oversight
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
  extra_files jsonb,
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
    (ef.all_extra_files->0->>'heading')::text AS extra_file_heading,
    (ef.all_extra_files->0->>'drive_file_id')::text AS extra_drive_file_id,
    (ef.all_extra_files->0->>'drive_folder_id')::text AS extra_drive_folder_id,
    (ef.all_extra_files->0->>'drive_preview_url')::text AS extra_drive_preview_url,
    (ef.all_extra_files->0->>'original_filename')::text AS extra_original_filename,
    COALESCE(ef.all_extra_files, '[]'::jsonb) AS extra_files,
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
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(
      jsonb_build_object(
        'slot_key', sf_e.file_slot_key,
        'heading', COALESCE(NULLIF(trim(COALESCE(sf_e.slot_heading, '')), ''), slot_cfg.heading, ev.extra_upload_heading, 'Additional File'),
        'drive_file_id', sf_e.object_path_or_file_id,
        'drive_folder_id', CASE WHEN sn_e.provider_type = 'google_drive' THEN sf_e.bucket_or_folder_id ELSE NULL END,
        'drive_preview_url', sf_e.drive_preview_url,
        'original_filename', sf_e.original_filename
      )
      ORDER BY COALESCE(slot_cfg.ord, 9999), sf_e.uploaded_at ASC
    ) AS all_extra_files
    FROM public.submission_files sf_e
    LEFT JOIN public.storage_nodes sn_e
      ON sn_e.id = sf_e.storage_node_id
    LEFT JOIN LATERAL (
      SELECT
        (elem->>'heading') AS heading,
        ord
      FROM jsonb_array_elements(COALESCE(ev.extra_upload_slots, '[]'::jsonb)) WITH ORDINALITY AS t(elem, ord)
      WHERE elem->>'id' = sf_e.file_slot_key
         OR (
           sf_e.slot_heading IS NOT NULL
           AND lower(trim(COALESCE(elem->>'heading', ''))) = lower(trim(sf_e.slot_heading))
         )
      ORDER BY CASE WHEN elem->>'id' = sf_e.file_slot_key THEN 0 ELSE 1 END, ord ASC
      LIMIT 1
    ) slot_cfg ON true
    WHERE sf_e.submission_id = s.id
      AND sf_e.file_slot = 'extra'
      AND sf_e.is_current = true
  ) ef ON true
  WHERE s.event_id = p_event_id
    AND s.submission_round = p_round
    AND s.status <> 'uploading'
  ORDER BY s.submitted_at DESC NULLS LAST, p.full_name ASC;
END;
$$;
