import { isLocalSandboxActive, localSandbox } from '../testing/localSandbox';
import { SubmissionRound } from '../types/domain';
import { getSupabaseClient, invokeEdgeFunction } from './supabaseClient';

export interface ParticipantSubmissionView {
  id: string;
  event_id: string;
  submission_round: SubmissionRound;
  title: string;
  department: string | null;
  blind_code: string | null;
  status: string;
  submission_version: number;
  is_locked: boolean;
  drive_file_id: string | null;
  drive_url: string | null;
  submitted_at: string | null;
  reopen_reason: string | null;
  submission_files?: Array<{
    id: string;
    file_slot?: 'primary' | 'extra';
    slot_heading?: string | null;
    original_filename: string;
    file_size_bytes: number;
    drive_preview_url: string | null;
    uploaded_at: string;
    is_current: boolean;
  }>;
}

export async function fetchMySubmissions(): Promise<ParticipantSubmissionView[]> {
  if (isLocalSandboxActive()) return localSandbox.fetchMySubmissions();
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from('submissions')
    .select(
      'id, event_id, submission_round, title, department, blind_code, status, submission_version, is_locked, drive_file_id, drive_url, submitted_at, reopen_reason, submission_files(id, file_slot, slot_heading, original_filename, file_size_bytes, drive_preview_url, uploaded_at, is_current)',
    )
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []) as ParticipantSubmissionView[];
}

export async function submitFinalAbstract(params: {
  eventId: string;
  submissionRound: SubmissionRound;
  abstractTitle: string;
  department: string | null;
  file: File;
  extraFile?: File | null;
  acknowledged: boolean;
}): Promise<{ submission: ParticipantSubmissionView; blind_code: string }> {
  if (isLocalSandboxActive()) return localSandbox.submitFinalAbstract(params);
  const formData = new FormData();
  formData.append('event_id', params.eventId);
  formData.append('submission_round', params.submissionRound);
  formData.append('abstract_title', params.abstractTitle.trim());
  if (params.department) {
    formData.append('department', params.department);
  }
  formData.append('acknowledged', String(params.acknowledged));
  formData.append('file', params.file);
  if (params.extraFile) {
    formData.append('extra_file', params.extraFile);
  }

  return await invokeEdgeFunction<{
    success: boolean;
    submission: ParticipantSubmissionView;
    blind_code: string;
  }>('submit-abstract', formData);
}

export async function submitDebateVideo(params: {
  eventId: string;
  submissionRound: SubmissionRound;
  abstractTitle: string;
  department: string | null;
  driveUrl: string;
  extraFile?: File | null;
  acknowledged: boolean;
}): Promise<{ submission: ParticipantSubmissionView }> {
  if (isLocalSandboxActive()) return localSandbox.submitDebateVideo(params);
  if (params.extraFile) {
    const formData = new FormData();
    formData.append('event_id', params.eventId);
    formData.append('submission_round', params.submissionRound);
    formData.append('abstract_title', params.abstractTitle.trim());
    if (params.department) {
      formData.append('department', params.department);
    }
    formData.append('drive_url', params.driveUrl.trim());
    formData.append('acknowledged', String(params.acknowledged));
    formData.append('extra_file', params.extraFile);
    return await invokeEdgeFunction<{
      success: boolean;
      submission: ParticipantSubmissionView;
    }>('submit-debate-video', formData);
  }

  return await invokeEdgeFunction<{
    success: boolean;
    submission: ParticipantSubmissionView;
  }>('submit-debate-video', {
    event_id: params.eventId,
    submission_round: params.submissionRound,
    abstract_title: params.abstractTitle.trim(),
    department: params.department,
    drive_url: params.driveUrl.trim(),
    acknowledged: params.acknowledged,
  });
}

export async function reopenFinalSubmission(submissionId: string, reason: string): Promise<void> {
  if (isLocalSandboxActive()) {
    localSandbox.reopenFinalSubmission(submissionId, reason.trim());
    return;
  }
  await invokeEdgeFunction('reopen-submission', {
    submission_id: submissionId,
    reason: reason.trim(),
  });
}

