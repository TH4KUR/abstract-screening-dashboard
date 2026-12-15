-- KRITI Bridge & Archive Enhancements (15 Dec 2026):
-- 1) Backfill unconfigured KRITI / external additional files into events.extra_upload_slots
--    so Admin UI controls & Judge visibility work immediately without manual pre-configuration.
-- 2) Update get_judge_submissions to safely expose non-sensitive external extra deliverables
--    while continuing to hide sensitive compliance forms (attestation, consent, IDs, receipts)
--    unless explicitly toggled visible by an Admin.

CREATE OR REPLACE FUNCTION public.is_sensitive_extra_slot(p_key text, p_heading text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT regexp_replace(
    COALESCE(p_key, '') || ' ' || COALESCE(p_heading, ''),
    '[_-]+',
    ' ',
    'g'
  ) ~* '(\yattestation\y|\yconsent\y|\ydeclaration\y|\ynoc\y|\ybonafide\y|\bid\s*card\y|\yidentity\y|\yreceipt\y|\ypayment\y|\ycertificate\y|\yundertaking\y|\yaffidavit\y)';
$$;

DO $$
DECLARE
  ev_rec RECORD;
  extra_rec RECORD;
  new_slots jsonb;
  existing_ids text[];
  slot_key_clean text;
  slot_heading_clean text;
  is_sensitive boolean;
  has_prelims boolean;
  has_finals boolean;
  default_exts jsonb := '[".doc",".docx",".ppt",".pptx",".pdf",".jpg",".jpeg",".png",".webp",".mp4",".mov",".webm",".mkv",".avi",".m4v"]'::jsonb;
BEGIN
  FOR ev_rec IN SELECT id, extra_upload_slots, extra_upload_enabled, extra_upload_finals_enabled FROM public.events LOOP
    new_slots := COALESCE(ev_rec.extra_upload_slots, '[]'::jsonb);
    IF jsonb_typeof(new_slots) <> 'array' THEN
      new_slots := '[]'::jsonb;
    END IF;

    SELECT COALESCE(array_agg(lower(trim(elem->>'id'))), ARRAY[]::text[])
    INTO existing_ids
    FROM jsonb_array_elements(new_slots) AS elem
    WHERE elem->>'id' IS NOT NULL;

    has_prelims := COALESCE(ev_rec.extra_upload_enabled, false);
    has_finals := COALESCE(ev_rec.extra_upload_finals_enabled, false);

    FOR extra_rec IN
      SELECT DISTINCT
        COALESCE(NULLIF(trim(sf.file_slot_key), ''), 'extra_file') AS raw_key,
        MAX(NULLIF(trim(sf.slot_heading), '')) AS raw_heading,
        bool_or(s.submission_round = 'prelims') AS in_prelims,
        bool_or(s.submission_round = 'finals') AS in_finals
      FROM public.submission_files sf
      JOIN public.submissions s ON s.id = sf.submission_id
      WHERE s.event_id = ev_rec.id
        AND sf.file_slot = 'extra'
        AND sf.is_current = true
      GROUP BY COALESCE(NULLIF(trim(sf.file_slot_key), ''), 'extra_file')
    LOOP
      slot_key_clean := regexp_replace(lower(trim(extra_rec.raw_key)), '[^a-z0-9_-]+', '_', 'g');
      slot_key_clean := trim(both '_' from slot_key_clean);
      IF slot_key_clean = '' THEN
        slot_key_clean := 'extra_file';
      END IF;

      slot_heading_clean := COALESCE(
        extra_rec.raw_heading,
        initcap(replace(replace(slot_key_clean, '_', ' '), '-', ' '))
      );

      IF extra_rec.in_prelims THEN has_prelims := true; END IF;
      IF extra_rec.in_finals THEN has_finals := true; END IF;

      IF NOT (lower(slot_key_clean) = ANY(existing_ids)) THEN
        is_sensitive := public.is_sensitive_extra_slot(slot_key_clean, slot_heading_clean);

        new_slots := new_slots || jsonb_build_array(
          jsonb_build_object(
            'id', slot_key_clean,
            'heading', slot_heading_clean,
            'required', false,
            'judges_can_view', (NOT is_sensitive),
            'include_in_prelims', true,
            'include_in_finals', true,
            'accepted_extensions', default_exts,
            'max_file_size_bytes', 52428800
          )
        );
        existing_ids := array_append(existing_ids, lower(slot_key_clean));
      END IF;
    END LOOP;

    IF new_slots IS DISTINCT FROM COALESCE(ev_rec.extra_upload_slots, '[]'::jsonb)
       OR has_prelims IS DISTINCT FROM COALESCE(ev_rec.extra_upload_enabled, false)
       OR has_finals IS DISTINCT FROM COALESCE(ev_rec.extra_upload_finals_enabled, false) THEN
      UPDATE public.events
      SET
        extra_upload_slots = new_slots,
        extra_upload_enabled = has_prelims,
        extra_upload_finals_enabled = has_finals
      WHERE id = ev_rec.id;
    END IF;
  END LOOP;
END $$;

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
            THEN COALESCE(
              slot_cfg.judges_can_view,
              (
                s.external_source IS NOT NULL
                AND NOT public.is_sensitive_extra_slot(sf_e.file_slot_key, sf_e.slot_heading)
              )
            )
          ELSE (
            COALESCE(ev.extra_upload_enabled, false)
            OR (
              s.external_source IS NOT NULL
              AND NOT public.is_sensitive_extra_slot(sf_e.file_slot_key, sf_e.slot_heading)
            )
          )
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

REVOKE ALL ON FUNCTION public.get_judge_submissions(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_judge_submissions(uuid, text) TO authenticated;

