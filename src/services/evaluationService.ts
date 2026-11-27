import { isLocalSandboxActive, localSandbox } from '../testing/localSandbox';
import {
  ChroniclesSubmissionItem,
  JudgeSubmissionItem,
  SubmissionRound,
  TeamHeadDriveFolder,
  TeamHeadSubmissionItem,
} from '../types/domain';
import { CriterionDraftValue } from '../utils/scoring';
import { getSupabaseClient, invokeEdgeFunction } from './supabaseClient';

export interface JudgeScoreRow {
  evaluation_id: string;
  submission_id: string;
  blind_code: string;
  title: string;
  department: string | null;
  is_own_evaluation: boolean;
  judge_label: string;
  version_number: number;
  total_weighted_score: number;
  submitted_at: string;
  scores: Array<{
    criterion_id: string;
    score_numeric: number | null;
    score_label: string | null;
  }>;
}

export async function fetchJudgeQueue(
  eventId: string,
  round: SubmissionRound = 'prelims',
): Promise<JudgeSubmissionItem[]> {
  if (isLocalSandboxActive()) return localSandbox.fetchJudgeQueue(eventId, round);
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_judge_submissions', {
    p_event_id: eventId,
    p_round: round,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as JudgeSubmissionItem[];
}

export async function fetchTeamHeadQueue(
  eventId: string,
  round: SubmissionRound = 'prelims',
): Promise<TeamHeadSubmissionItem[]> {
  if (isLocalSandboxActive()) return localSandbox.fetchTeamHeadQueue(eventId, round);
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_team_head_submissions', {
    p_event_id: eventId,
    p_round: round,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as TeamHeadSubmissionItem[];
}

export async function submitJudgeEvaluation(params: {
  submissionId: string;
  drafts: Record<string, CriterionDraftValue>;
  overallComment?: string;
  isReevaluation: boolean;
}): Promise<{ evaluation_id: string; version_number: number; total_weighted_score: number }> {
  if (isLocalSandboxActive()) return localSandbox.submitJudgeEvaluation(params);
  const supabase = getSupabaseClient();
  const scoresPayload = Object.entries(params.drafts).map(([criterion_id, val]) => ({
    criterion_id,
    score_numeric: val.score_numeric ?? null,
    score_label: val.score_label ?? null,
    comment: val.comment?.trim() || null,
  }));

  const { data, error } = await supabase.rpc('submit_judge_evaluation', {
    p_submission_id: params.submissionId,
    p_scores: scoresPayload,
    p_overall_comment: params.overallComment?.trim() || null,
    p_is_reevaluation: params.isReevaluation,
  });

  if (error) throw new Error(error.message);
  return data as { evaluation_id: string; version_number: number; total_weighted_score: number };
}

export async function fetchJudgeScores(
  eventId: string,
  round: SubmissionRound = 'prelims',
): Promise<JudgeScoreRow[]> {
  if (isLocalSandboxActive()) return localSandbox.fetchJudgeScores(eventId, round);
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_judge_scores', {
    p_event_id: eventId,
    p_round: round,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as JudgeScoreRow[];
}

export async function fetchChroniclesSubmissions(
  eventId: string,
  round: SubmissionRound = 'prelims',
): Promise<ChroniclesSubmissionItem[]> {
  if (isLocalSandboxActive()) return localSandbox.fetchChroniclesSubmissions(eventId, round);
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_chronicles_submissions', {
    p_event_id: eventId,
    p_round: round,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as ChroniclesSubmissionItem[];
}

export async function triggerChroniclesExtraction(
  submissionId: string,
  force = false,
): Promise<void> {
  if (isLocalSandboxActive()) {
    localSandbox.extractChroniclesForSubmission(submissionId, force);
    return;
  }
  await invokeEdgeFunction('extract-chronicles', {
    submission_id: submissionId,
    ...(force ? { force: true } : {}),
  });
}

export async function triggerChroniclesEventBackfill(
  eventId: string,
  force = false,
): Promise<{
  processedCount: number;
  extractedCount: number;
  failedCount: number;
  remainingCount: number;
}> {
  if (isLocalSandboxActive()) {
    return localSandbox.extractChroniclesForEvent(eventId, force);
  }
  return await invokeEdgeFunction<{
    processedCount: number;
    extractedCount: number;
    failedCount: number;
    remainingCount: number;
  }>('extract-chronicles', {
    event_id: eventId,
    ...(force ? { force: true } : {}),
  });
}

export async function adminEditEvaluation(params: {
  evaluationId: string;
  drafts: Record<string, CriterionDraftValue>;
  overallComment: string;
  reason: string;
}): Promise<{ evaluation_id: string; version_number: number; total_weighted_score: number }> {
  if (isLocalSandboxActive()) return localSandbox.adminEditEvaluation(params);
  const supabase = getSupabaseClient();
  const scoresPayload = Object.entries(params.drafts).map(([criterion_id, val]) => ({
    criterion_id,
    score_numeric: val.score_numeric ?? null,
    score_label: val.score_label ?? null,
    comment: val.comment?.trim() || null,
  }));

  const { data, error } = await supabase.rpc('admin_edit_evaluation', {
    p_evaluation_id: params.evaluationId,
    p_scores: scoresPayload,
    p_overall_comment: params.overallComment.trim() || null,
    p_reason: params.reason.trim(),
  });
  if (error) throw new Error(error.message);
  return data as { evaluation_id: string; version_number: number; total_weighted_score: number };
}

export async function fetchTeamHeadDriveFolders(
  eventId: string,
  round: SubmissionRound = 'prelims',
): Promise<TeamHeadDriveFolder[]> {
  if (isLocalSandboxActive()) return localSandbox.getTeamHeadDriveFolders(eventId, round);
  const supabase = getSupabaseClient();
  const { data, error } = await supabase.rpc('get_team_head_drive_folders', {
    p_event_id: eventId,
    p_round: round,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as TeamHeadDriveFolder[];
}


