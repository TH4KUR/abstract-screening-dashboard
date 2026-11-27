import { HttpError, requireAuthorisedProfile } from '../_shared/auth.ts';
import { generateUniqueEventBlindCode } from '../_shared/blindCode.ts';
import { errorResponse, getCorsHeaders, jsonResponse } from '../_shared/cors.ts';
import { normalizeDepartment } from '../_shared/departments.ts';
import { DriveVerificationError, verifyPublicDriveVideoLink } from '../_shared/drive/GoogleDriveVerifier.ts';

interface DebateVideoBody {
  event_id: string;
  submission_round?: 'prelims' | 'finals';
  abstract_title: string;
  department?: string | null;
  drive_url: string;
  acknowledged: boolean;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: getCorsHeaders(req) });
  }

  try {
    const { adminClient, profile } = await requireAuthorisedProfile(req);
    const body = (await req.json()) as DebateVideoBody;

    const eventId = (body.event_id ?? '').trim();
    const submissionRound = body.submission_round ?? 'prelims';
    const title = (body.abstract_title ?? '').trim();

    if (!eventId || !['prelims', 'finals'].includes(submissionRound)) {
      throw new HttpError('Invalid event or round', 400, 'INVALID_INPUT');
    }
    if (!body.acknowledged) {
      throw new HttpError('Final submission acknowledgement is required', 400, 'ACKNOWLEDGEMENT_REQUIRED');
    }
    if (!title || title.length < 3) {
      throw new HttpError('Submission title is required', 400, 'TITLE_REQUIRED');
    }

    const { data: event } = await adminClient
      .from('events')
      .select('*')
      .eq('id', eventId)
      .maybeSingle();

    if (!event) throw new HttpError('Event not found', 404, 'EVENT_NOT_FOUND');
    if (event.status !== 'active') throw new HttpError('Event is not active', 400, 'EVENT_INACTIVE');

    const rawDepartment = (body.department ?? '').trim();
    const canonicalDepartment = normalizeDepartment(rawDepartment);
    if (event.requires_department !== false && !canonicalDepartment) {
      throw new HttpError(
        'Please select a valid canonical medical department from the dropdown.',
        400,
        'DEPARTMENT_REQUIRED',
      );
    }
    if (rawDepartment && !canonicalDepartment) {
      throw new HttpError(
        'Unrecognized department name. Please choose a canonical medical department.',
        400,
        'INVALID_DEPARTMENT',
      );
    }

    if (submissionRound === 'finals') {
      if (event.round_mode !== 'prelims_and_finals' || !event.finals_submission_open) {
        throw new HttpError('Finals round is not currently open', 403, 'FINALS_CLOSED');
      }
    }

    const subType =
      submissionRound === 'finals' ? event.finals_submission_type : event.submission_type;
    if (subType !== 'video_link') {
      throw new HttpError('This event round requires document upload rather than a video link', 400, 'WRONG_TYPE');
    }

    const deadlineStr =
      submissionRound === 'finals' ? event.finals_deadline : event.submission_deadline;
    if (deadlineStr && Date.now() > new Date(deadlineStr).getTime()) {
      throw new HttpError('Submission deadline has passed', 403, 'DEADLINE_PASSED');
    }

    const { data: reg } = await adminClient
      .from('event_registrations')
      .select('id, is_finalist, finalist_published')
      .eq('event_id', eventId)
      .eq('profile_id', profile.id)
      .eq('status', 'active')
      .maybeSingle();

    if (!reg) throw new HttpError('You are not registered for this event', 403, 'NOT_REGISTERED');
    if (submissionRound === 'finals' && (!reg.is_finalist || !reg.finalist_published)) {
      throw new HttpError('Only published shortlisted finalists can submit to Finals', 403, 'NOT_FINALIST');
    }

    const verified = await verifyPublicDriveVideoLink(body.drive_url ?? '');

    const { data: existing } = await adminClient
      .from('submissions')
      .select('id, status, blind_code, submission_version')
      .eq('event_id', eventId)
      .eq('participant_id', profile.id)
      .eq('submission_round', submissionRound)
      .in('status', ['final', 'under_evaluation', 'evaluation_completed', 'administratively_reopened'])
      .maybeSingle();

    if (existing && existing.status !== 'administratively_reopened') {
      throw new HttpError('Final submission already received and locked', 409, 'ALREADY_SUBMITTED');
    }

    const nowIso = new Date().toISOString();
    let submissionRow;

    if (existing && existing.status === 'administratively_reopened') {
      const blindCode = existing.blind_code ?? (await generateUniqueEventBlindCode(adminClient, eventId));
      const { data, error } = await adminClient
        .from('submissions')
        .update({
          title,
          department: canonicalDepartment,
          blind_code: blindCode,
          status: 'final',
          submission_version: Number(existing.submission_version) + 1,
          is_locked: true,
          drive_file_id: verified.fileId,
          drive_url: verified.previewUrl,
          drive_metadata: verified,
          submitted_at: nowIso,
        })
        .eq('id', existing.id)
        .select('*')
        .single();
      if (error || !data) throw new Error(error?.message ?? 'Update failed');
      submissionRow = data;
    } else {
      const blindCode = await generateUniqueEventBlindCode(adminClient, eventId);
      const { data, error } = await adminClient
        .from('submissions')
        .insert({
          event_id: eventId,
          participant_id: profile.id,
          submission_round: submissionRound,
          title,
          department: canonicalDepartment,
          blind_code: blindCode,
          status: 'final',
          submission_version: 1,
          is_locked: true,
          drive_file_id: verified.fileId,
          drive_url: verified.previewUrl,
          drive_metadata: verified,
          submitted_at: nowIso,
        })
        .select('*')
        .single();
      if (error || !data) throw new Error(error?.message ?? 'Insert failed');
      submissionRow = data;
    }

    await adminClient.from('audit_logs').insert({
      actor_profile_id: profile.id,
      action: 'submit_debate_video',
      entity_type: 'submission',
      entity_id: submissionRow.id,
      event_id: eventId,
      metadata: {
        submission_round: submissionRound,
        drive_file_id: verified.fileId,
        blind_code: submissionRow.blind_code,
        department: canonicalDepartment,
      },
    });

    return jsonResponse({ success: true, submission: submissionRow, verified }, 200, req);
  } catch (err) {
    if (err instanceof HttpError || err instanceof DriveVerificationError) {
      return errorResponse(err.message, err.status, err.code, req);
    }
    return errorResponse(
      err instanceof Error ? err.message : 'Video verification failed',
      400,
      'VIDEO_ERROR',
      req,
    );
  }
});

