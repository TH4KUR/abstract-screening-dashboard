-- 0001_initial_schema.sql
-- Centralised Multi-Event Abstract Submission, Screening & Judging Platform

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

-- Shared updated_at trigger helper
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- 1. Profiles (pre-populated via Excel import or admin; bound to auth.users on first OAuth login)
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  email citext UNIQUE NOT NULL,
  full_name text NOT NULL,
  phone text,
  college text,
  department text,
  is_platform_admin boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_email_lowercase CHECK (email::text = lower(email::text))
);

CREATE INDEX idx_profiles_auth_user_id ON public.profiles(auth_user_id);

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 2. Events (no hardcoded event names, rubrics, or workflows)
CREATE TABLE public.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text UNIQUE NOT NULL,
  name text UNIQUE NOT NULL,
  description text,
  round_mode text NOT NULL DEFAULT 'single_round'
    CHECK (round_mode IN ('single_round', 'prelims_and_finals')),
  submission_type text NOT NULL DEFAULT 'document'
    CHECK (submission_type IN ('document', 'video_link')),
  preview_mode text NOT NULL DEFAULT 'drive_preview'
    CHECK (preview_mode IN ('drive_preview', 'structured_copy')),
  requires_abstract_title boolean NOT NULL DEFAULT true,
  accepted_extensions text[] NOT NULL DEFAULT ARRAY['.doc', '.docx'],
  max_file_size_bytes bigint NOT NULL DEFAULT 5242880 CHECK (max_file_size_bytes > 0),
  submission_deadline timestamptz NOT NULL,
  finals_submission_open boolean NOT NULL DEFAULT false,
  finals_submission_type text NOT NULL DEFAULT 'document'
    CHECK (finals_submission_type IN ('document', 'video_link')),
  finals_accepted_extensions text[] NOT NULL DEFAULT ARRAY['.doc', '.docx'],
  finals_max_file_size_bytes bigint NOT NULL DEFAULT 5242880 CHECK (finals_max_file_size_bytes > 0),
  finals_deadline timestamptz,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'closed', 'archived')),
  allow_reevaluation boolean NOT NULL DEFAULT true,
  allow_cross_judge_scores boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_events_updated_at
  BEFORE UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. Event Registrations (multi-event participant whitelist + finalist status)
CREATE TABLE public.event_registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  registration_source text NOT NULL DEFAULT 'import'
    CHECK (registration_source IN ('import', 'manual')),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'removed')),
  is_finalist boolean NOT NULL DEFAULT false,
  finalist_selected_at timestamptz,
  finalist_selected_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  finalist_selection_method text
    CHECK (finalist_selection_method IN ('group_range', 'individual')),
  finalist_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, profile_id)
);

CREATE INDEX idx_event_registrations_event ON public.event_registrations(event_id, status);
CREATE INDEX idx_event_registrations_profile ON public.event_registrations(profile_id, status);

CREATE TRIGGER trg_event_registrations_updated_at
  BEFORE UPDATE ON public.event_registrations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Event Roles (event-scoped Team Head and Judge assignments)
CREATE TABLE public.event_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('team_head', 'judge')),
  is_active boolean NOT NULL DEFAULT true,
  assigned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, profile_id, role)
);

CREATE INDEX idx_event_roles_lookup ON public.event_roles(profile_id, event_id, role, is_active);

CREATE TRIGGER trg_event_roles_updated_at
  BEFORE UPDATE ON public.event_roles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5. Rubric Versions (per event + round, immutable once evaluated)
CREATE TABLE public.rubric_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  submission_round text NOT NULL DEFAULT 'prelims'
    CHECK (submission_round IN ('prelims', 'finals')),
  version_number integer NOT NULL CHECK (version_number >= 1),
  title text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, submission_round, version_number)
);

CREATE UNIQUE INDEX uq_active_rubric_per_event_round
  ON public.rubric_versions(event_id, submission_round)
  WHERE is_active = true;

-- 6. Judging Criteria
CREATE TABLE public.judging_criteria (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rubric_version_id uuid NOT NULL REFERENCES public.rubric_versions(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  criterion_type text NOT NULL DEFAULT 'numeric_scale'
    CHECK (criterion_type IN ('numeric_scale', 'binary_decision')),
  min_score numeric NOT NULL DEFAULT 1,
  max_score numeric NOT NULL DEFAULT 10,
  weight numeric NOT NULL DEFAULT 1 CHECK (weight >= 0),
  is_mandatory boolean NOT NULL DEFAULT true,
  comment_required boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_score_range CHECK (max_score >= min_score)
);

CREATE INDEX idx_judging_criteria_rubric ON public.judging_criteria(rubric_version_id, sort_order);

-- 7. Storage Nodes & Config (credentials stored ONLY in Edge Function secrets)
CREATE TABLE public.storage_nodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  node_key text UNIQUE NOT NULL,
  provider_type text NOT NULL DEFAULT 'google_drive'
    CHECK (provider_type IN ('google_drive', 'supabase')),
  node_name text NOT NULL,
  project_identifier text NOT NULL,
  bucket_or_folder_id text NOT NULL,
  status text NOT NULL DEFAULT 'standby'
    CHECK (status IN ('active', 'standby', 'full', 'unavailable', 'retired')),
  priority integer NOT NULL DEFAULT 10,
  capacity_limit_bytes bigint NOT NULL DEFAULT 16106127360 CHECK (capacity_limit_bytes > 0),
  used_storage_bytes bigint NOT NULL DEFAULT 0 CHECK (used_storage_bytes >= 0),
  last_usage_check timestamptz,
  is_active boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_storage_nodes_updated_at
  BEFORE UPDATE ON public.storage_nodes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.storage_config (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  info_threshold_pct numeric(5,2) NOT NULL DEFAULT 70.00,
  warning_threshold_pct numeric(5,2) NOT NULL DEFAULT 75.00,
  recommend_threshold_pct numeric(5,2) NOT NULL DEFAULT 85.00,
  stop_threshold_pct numeric(5,2) NOT NULL DEFAULT 90.00,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.storage_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 8. Submissions (strict one final submission per participant per event round)
CREATE TABLE public.submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  participant_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  submission_round text NOT NULL DEFAULT 'prelims'
    CHECK (submission_round IN ('prelims', 'finals')),
  title text NOT NULL,
  blind_code char(5),
  status text NOT NULL DEFAULT 'uploading'
    CHECK (status IN (
      'draft',
      'uploading',
      'final',
      'under_evaluation',
      'evaluation_completed',
      'administratively_reopened',
      'archived'
    )),
  submission_version integer NOT NULL DEFAULT 1,
  is_locked boolean NOT NULL DEFAULT false,
  drive_file_id text,
  drive_url text,
  drive_metadata jsonb,
  upload_started_at timestamptz,
  submitted_at timestamptz,
  reopened_at timestamptz,
  reopened_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reopen_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_one_active_final_submission_round
  ON public.submissions(event_id, participant_id, submission_round)
  WHERE status IN ('final', 'under_evaluation', 'evaluation_completed');

CREATE UNIQUE INDEX uq_one_uploading_submission_round
  ON public.submissions(event_id, participant_id, submission_round)
  WHERE status = 'uploading';

CREATE UNIQUE INDEX uq_blind_code_per_event
  ON public.submissions(event_id, blind_code)
  WHERE blind_code IS NOT NULL;

CREATE INDEX idx_submissions_event_round ON public.submissions(event_id, submission_round, status);
CREATE INDEX idx_submissions_participant ON public.submissions(participant_id, event_id);

CREATE TRIGGER trg_submissions_updated_at
  BEFORE UPDATE ON public.submissions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 9. Submission Files (tracks Drive/Storage location + Kakatiya structured extraction)
CREATE TABLE public.submission_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES public.submissions(id) ON DELETE CASCADE,
  storage_node_id uuid NOT NULL REFERENCES public.storage_nodes(id) ON DELETE RESTRICT,
  submission_version integer NOT NULL DEFAULT 1,
  bucket_or_folder_id text NOT NULL,
  object_path_or_file_id text NOT NULL,
  drive_preview_url text,
  original_filename text NOT NULL,
  mime_type text NOT NULL,
  file_size_bytes bigint NOT NULL CHECK (file_size_bytes > 0),
  sha256_checksum text,
  structured_content jsonb,
  extracted_media jsonb,
  structured_status text NOT NULL DEFAULT 'not_applicable'
    CHECK (structured_status IN ('not_applicable', 'pending', 'processing', 'ready', 'failed')),
  structured_error text,
  is_current boolean NOT NULL DEFAULT true,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_submission_files_submission ON public.submission_files(submission_id, is_current);
CREATE INDEX idx_submission_files_node ON public.submission_files(storage_node_id);

-- 10. Storage Routing Logs & Alerts
CREATE TABLE public.storage_routing_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_node_id uuid REFERENCES public.storage_nodes(id) ON DELETE SET NULL,
  submission_id uuid REFERENCES public.submissions(id) ON DELETE SET NULL,
  action text NOT NULL,
  bytes_delta bigint NOT NULL DEFAULT 0,
  utilization_pct numeric(5,2),
  details jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.storage_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  storage_node_id uuid REFERENCES public.storage_nodes(id) ON DELETE SET NULL,
  severity text NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  threshold_pct numeric(5,2),
  message text NOT NULL,
  acknowledged boolean NOT NULL DEFAULT false,
  acknowledged_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  acknowledged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 11. Judge Assignments (optional explicit per-submission assignment)
CREATE TABLE public.judge_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  submission_id uuid NOT NULL REFERENCES public.submissions(id) ON DELETE CASCADE,
  judge_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (submission_id, judge_profile_id)
);

CREATE INDEX idx_judge_assignments_judge ON public.judge_assignments(judge_profile_id, event_id);

-- 12. Evaluations & Criterion Scores (non-destructive versioned history)
CREATE TABLE public.evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES public.submissions(id) ON DELETE CASCADE,
  judge_profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  rubric_version_id uuid NOT NULL REFERENCES public.rubric_versions(id) ON DELETE RESTRICT,
  version_number integer NOT NULL DEFAULT 1,
  is_active boolean NOT NULL DEFAULT true,
  total_weighted_score numeric(10,2) NOT NULL DEFAULT 0,
  overall_comment text,
  reevaluated_from_id uuid REFERENCES public.evaluations(id) ON DELETE SET NULL,
  submitted_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_active_evaluation_per_judge_submission
  ON public.evaluations(submission_id, judge_profile_id)
  WHERE is_active = true;

CREATE INDEX idx_evaluations_submission ON public.evaluations(submission_id, is_active);

CREATE TABLE public.evaluation_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  evaluation_id uuid NOT NULL REFERENCES public.evaluations(id) ON DELETE CASCADE,
  criterion_id uuid NOT NULL REFERENCES public.judging_criteria(id) ON DELETE RESTRICT,
  score_numeric numeric,
  score_label text,
  comment text,
  UNIQUE (evaluation_id, criterion_id)
);

-- 13. Audit Logs
CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  event_id uuid REFERENCES public.events(id) ON DELETE SET NULL,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_logs_event ON public.audit_logs(event_id, created_at DESC);
CREATE INDEX idx_audit_logs_created ON public.audit_logs(created_at DESC);

