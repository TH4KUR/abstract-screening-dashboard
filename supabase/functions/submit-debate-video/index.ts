import { HttpError, requireAuthorisedProfile } from '../_shared/auth.ts';
import { generateUniqueEventBlindCode } from '../_shared/blindCode.ts';
import { errorResponse, getCorsHeaders, jsonResponse } from '../_shared/cors.ts';
import { normalizeDepartment } from '../_shared/departments.ts';
import { syncDriveFolderPermissions } from '../_shared/drive/DriveFolderPermissions.ts';
import { DriveVerificationError, verifyPublicDriveVideoLink } from '../_shared/drive/GoogleDriveVerifier.ts';
import { validateDocumentBytes } from '../_shared/fileMagic.ts';
import { buildSubmissionFilename, sanitizeStorageSegment } from '../_shared/filename.ts';
import {
  createProviderForNode,
  recordUploadUsageAndThresholds,
  selectRoutableStorageNode,
} from '../_shared/storage/StorageService.ts';
import { StorageNodeRecord } from '../_shared/storage/StorageProvider.ts';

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

  let usedNode: StorageNodeRecord | null = null;
  let uploadedExtraObjectId: string | null = null;

  try {
    const { adminClient, profile } = await requireAuthorisedProfile(req);
    const contentType = req.headers.get('content-type') ?? '';

    let eventId = '';
    let submissionRound: 'prelims' | 'finals' = 'prelims';
    let title = '';
    let rawDepartment = '';
    let driveUrl = '';
    let acknowledged = false;
    let extraFile: File | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      eventId = String(formData.get('event_id') ?? '').trim();
      submissionRound = String(formData.get('submission_round') ?? 'prelims').trim() as
        | 'prelims'
        | 'finals';
      title = String(formData.get('abstract_title') ?? '').trim();
      rawDepartment = String(formData.get('department') ?? '').trim();
      driveUrl = String(formData.get('drive_url') ?? '').trim();
      acknowledged = String(formData.get('acknowledged') ?? '') === 'true';
      const maybeExtra = formData.get('extra_file');
      if (maybeExtra instanceof File) extraFile = maybeExtra;
    } else {
      const body = (await req.json()) as DebateVideoBody;
      eventId = (body.event_id ?? '').trim();
      submissionRound = body.submission_round ?? 'prelims';
      title = (body.abstract_title ?? '').trim();
      rawDepartment = (body.department ?? '').trim();
      driveUrl = (body.drive_url ?? '').trim();
      acknowledged = Boolean(body.acknowledged);
    }

    if (!eventId || !['prelims', 'finals'].includes(submissionRound)) {
      throw new HttpError('Invalid event or round', 400, 'INVALID_INPUT');
    }
    if (!acknowledged) {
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

    const extraUploadEnabled = Boolean(event.extra_upload_enabled);
    const extraUploadRequired = Boolean(event.extra_upload_required);
    const extraHeading = String(event.extra_upload_heading ?? '').trim() || 'Additional Files';

    if (extraUploadEnabled && extraUploadRequired && !extraFile) {
      throw new HttpError(
        `"${extraHeading}" file upload is required for this event.`,
        400,
        'EXTRA_FILE_REQUIRED',
      );
    }
    if (!extraUploadEnabled && extraFile) {
      throw new HttpError('Additional file upload is not enabled for this event.', 400, 'EXTRA_UPLOAD_DISABLED');
    }

    let extraBytes: Uint8Array | null = null;
    let validatedExtra: Awaited<ReturnType<typeof validateDocumentBytes>> | null = null;
    if (extraUploadEnabled && extraFile) {
      const extraAcceptedExts: string[] = Array.isArray(event.extra_upload_accepted_extensions) &&
        event.extra_upload_accepted_extensions.length > 0
        ? event.extra_upload_accepted_extensions
        : ['.doc', '.docx', '.ppt', '.pptx', '.pdf', '.jpg', '.jpeg', '.png', '.webp'];
      const extraMaxBytes = Number(event.extra_upload_max_file_size_bytes || 10 * 1024 * 1024);
      extraBytes = new Uint8Array(await extraFile.arrayBuffer());
      validatedExtra = await validateDocumentBytes(
        extraBytes,
        extraFile.name,
        extraFile.type,
        extraAcceptedExts,
        extraMaxBytes,
      );
    }

    const verified = await verifyPublicDriveVideoLink(driveUrl);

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

    const nextVersion = existing ? Number(existing.submission_version) + 1 : 1;
    const blindCode =
      existing?.blind_code ?? (await generateUniqueEventBlindCode(adminClient, eventId));

    let extraUploaded: {
      objectPathOrFileId: string;
      bucketOrFolderId: string;
      previewUrl: string | null;
      sizeBytes: number;
    } | null = null;
    let routingThresholds: Parameters<typeof recordUploadUsageAndThresholds>[4] | null = null;

    if (extraFile && extraBytes && validatedExtra) {
      const { node, provider, thresholds } = await selectRoutableStorageNode(
        adminClient,
        extraBytes.length,
      );
      usedNode = node;
      routingThresholds = thresholds;

      const { data: siblingTitleRows } = await adminClient
        .from('submissions')
        .select('id, title')
        .eq('event_id', eventId)
        .eq('submission_round', submissionRound);

      const existingTitles = (siblingTitleRows ?? [])
        .filter((r: { id: string }) => r.id !== existing?.id)
        .map((r: { title: string }) => r.title);
      const eventFolderName = sanitizeStorageSegment(event.name, event.slug);
      const extraFilename = buildSubmissionFilename({
        title,
        version: nextVersion,
        extension: validatedExtra.extension,
        blindCode,
        existingTitles,
      });

      extraUploaded = await provider.uploadBlindDocument({
        eventSlug: event.slug,
        eventFolderName,
        submissionRound,
        subfolderName: extraHeading,
        blindFilename: extraFilename,
        mimeType: validatedExtra.mimeType,
        bytes: extraBytes,
      });
      uploadedExtraObjectId = extraUploaded.objectPathOrFileId;
    }

    const nowIso = new Date().toISOString();
    let submissionRow;

    if (existing && existing.status === 'administratively_reopened') {
      const { data, error } = await adminClient
        .from('submissions')
        .update({
          title,
          department: canonicalDepartment,
          blind_code: blindCode,
          status: 'final',
          submission_version: nextVersion,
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

      await adminClient
        .from('submission_files')
        .update({ is_current: false })
        .eq('submission_id', existing.id);
    } else {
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

    if (extraUploaded && usedNode && extraFile && validatedExtra && routingThresholds) {
      const { error: extraFileErr } = await adminClient.from('submission_files').insert({
        submission_id: submissionRow.id,
        storage_node_id: usedNode.id,
        file_slot: 'extra',
        slot_heading: extraHeading,
        submission_version: nextVersion,
        bucket_or_folder_id: extraUploaded.bucketOrFolderId,
        object_path_or_file_id: extraUploaded.objectPathOrFileId,
        drive_preview_url: extraUploaded.previewUrl,
        original_filename: extraFile.name,
        mime_type: validatedExtra.mimeType,
        file_size_bytes: extraUploaded.sizeBytes,
        sha256_checksum: validatedExtra.sha256,
        structured_content: null,
        extracted_media: null,
        structured_status: 'not_applicable',
        structured_error: null,
        extraction_version: 1,
        is_current: true,
      });
      if (extraFileErr) throw new Error(`Failed saving additional file metadata: ${extraFileErr.message}`);

      await recordUploadUsageAndThresholds(
        adminClient,
        usedNode,
        submissionRow.id,
        extraUploaded.sizeBytes,
        routingThresholds,
      );

      if (usedNode.provider_type === 'google_drive' && extraUploaded.bucketOrFolderId) {
        await syncDriveFolderPermissions(adminClient, {
          nodeId: usedNode.id,
          eventId,
          folderId: extraUploaded.bucketOrFolderId,
        }).catch((syncErr) =>
          console.warn('[submit-debate-video] folder permission sync warning:', syncErr),
        );
      }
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
        has_extra_file: Boolean(extraUploaded),
        extra_file_heading: extraUploaded ? extraHeading : null,
      },
    });

    return jsonResponse({ success: true, submission: submissionRow, verified }, 200, req);
  } catch (err) {
    if (usedNode && uploadedExtraObjectId) {
      const provider = createProviderForNode(usedNode);
      await provider.deleteObject(uploadedExtraObjectId).catch(() => undefined);
    }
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
