-- ============================================================================
-- Migration 0011: Restrict Team Head Drive Folders Strictly to Event Round
-- - Ensures Team Heads see ONLY folders containing their assigned event's
--   submitted abstracts (never the shared global storage_nodes root folder).
-- ============================================================================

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
    CONCAT(
      CASE WHEN p_round = 'finals' THEN 'Finals' ELSE 'Prelims' END,
      ' / ',
      ev.name,
      ' (',
      sn.node_name,
      ')'
    ) AS label,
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

