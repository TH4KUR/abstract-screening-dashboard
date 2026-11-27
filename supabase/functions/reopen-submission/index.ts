import { HttpError, requireAuthorisedProfile } from '../_shared/auth.ts';
import { errorResponse, getCorsHeaders, jsonResponse } from '../_shared/cors.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: getCorsHeaders(req) });
  }

  try {
    const { adminClient, profile } = await requireAuthorisedProfile(req);
    if (!profile.is_platform_admin) {
      throw new HttpError('Forbidden: Only administrators can reopen final submissions', 403, 'FORBIDDEN');
    }

    const body = (await req.json()) as { submission_id: string; reason: string };
    const submissionId = (body.submission_id ?? '').trim();
    const reason = (body.reason ?? '').trim();

    if (!submissionId) throw new HttpError('submission_id is required', 400, 'INVALID_INPUT');
    if (reason.length < 5) {
      throw new HttpError('A mandatory administrative reason (at least 5 characters) is required', 400, 'REASON_REQUIRED');
    }

    const { data: sub, error: findErr } = await adminClient
      .from('submissions')
      .select('*')
      .eq('id', submissionId)
      .maybeSingle();

    if (findErr || !sub) throw new HttpError('Submission not found', 404, 'NOT_FOUND');
    if (sub.status === 'administratively_reopened') {
      throw new HttpError('Submission is already reopened', 409, 'ALREADY_REOPENED');
    }

    const nowIso = new Date().toISOString();
    const { data: updated, error: upErr } = await adminClient
      .from('submissions')
      .update({
        status: 'administratively_reopened',
        is_locked: false,
        reopened_at: nowIso,
        reopened_by: profile.id,
        reopen_reason: reason,
      })
      .eq('id', submissionId)
      .select('*')
      .single();

    if (upErr || !updated) throw new Error(upErr?.message ?? 'Failed to reopen submission');

    await adminClient.from('audit_logs').insert({
      actor_profile_id: profile.id,
      action: 'reopen_final_submission',
      entity_type: 'submission',
      entity_id: submissionId,
      event_id: sub.event_id,
      metadata: {
        previous_status: sub.status,
        submission_version: sub.submission_version,
        reason,
        reopened_at: nowIso,
      },
    });

    return jsonResponse({ success: true, submission: updated }, 200, req);
  } catch (err) {
    if (err instanceof HttpError) {
      return errorResponse(err.message, err.status, err.code, req);
    }
    console.error('[reopen-submission] internal error:', err);
    return errorResponse('Reopen failed', 500, 'INTERNAL_ERROR', req);
  }
});

