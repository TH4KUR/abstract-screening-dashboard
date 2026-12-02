-- ============================================================================
-- Migration 0015: Direct Video File Upload ('video_file') Submission Type &
--                 Dedicated Video Max File Size Selectors
-- ============================================================================

-- 1) Expand submission_type & finals_submission_type CHECK constraints to allow 'video_file'
ALTER TABLE public.events
  DROP CONSTRAINT IF EXISTS events_submission_type_check,
  DROP CONSTRAINT IF EXISTS events_finals_submission_type_check;

ALTER TABLE public.events
  ADD CONSTRAINT events_submission_type_check
    CHECK (submission_type IN ('document', 'video_link', 'video_file')),
  ADD CONSTRAINT events_finals_submission_type_check
    CHECK (finals_submission_type IN ('document', 'video_link', 'video_file'));

-- 2) Dedicated max file size columns strictly for direct 'video_file' uploads (default 100 MB)
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS video_max_file_size_bytes bigint NOT NULL DEFAULT 104857600
    CHECK (video_max_file_size_bytes > 0),
  ADD COLUMN IF NOT EXISTS finals_video_max_file_size_bytes bigint NOT NULL DEFAULT 104857600
    CHECK (finals_video_max_file_size_bytes > 0);

