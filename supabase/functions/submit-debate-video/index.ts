import {
  archiveSupersededSubmissionFiles,
  collectSiblingSubmissionNames,
} from '../_shared/archiveOldVersions.ts';
import { HttpError, requireAuthorisedProfile } from '../_shared/auth.ts';
import { generateUniqueEventBlindCode } from '../_shared/blindCode.ts';
import { errorResponse, getCorsHeaders, jsonResponse } from '../_shared/cors.ts';
import { normalizeDepartment } from '../_shared/departments.ts';
import { syncDriveFolderPermissions } from '../_shared/drive/DriveFolderPermissions.ts';
import { DriveVerificationError, verifyPublicDriveVideoLink } from '../_shared/drive/GoogleDriveVerifier.ts';
import {
  extractAndValidateExtraUploads,
  uploadValidatedExtraFiles,
} from '../_shared/extraUploadSlots.ts';
import { sanitizeStorageSegment } from '../_shared/filename.ts';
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
  const uploadedExtraObjectIds: string[] = [];

  try {
    const { adminClient, profile } = await requireAuthorisedProfile(req);
    const contentType = req.headers.get('content-type') ?? '';

    let formData: FormData | null = null;
    let eventId = '';
    let submissionRound: 'prelims' | 'finals' = 'prelims';
    let title = '';
    let rawDepartment = '';
    let driveUrl = '';
    let acknowledged = false;

    if (contentType.includes('multipart/form-data')) {
      formData = await req.formData();
      eventId = String(formData.get('event_id') ?? '').trim();
      submissionRound = String(formData.get('submission_round') ?? 'prelims').trim() as
        | 'prelims'
        | 'finals';
      title = String(formData.get('abstract_title') ?? '').trim();
      rawDepartment = String(formData.get('department') ?? '').trim();
      driveUrl = String(formData.get('drive_url') ?? '').trim();
      acknowledged = String(formData.get('acknowledged') ?? '') === 'true';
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

    const validatedExtraItems = await extractAndValidateExtraUploads(formData, event, {
      submissionRound,
    });
    const extraTotalIncomingBytes = validatedExtraItems.reduce(
      (sum, item) => sum + item.bytes.length,
      0,
    );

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

    let extraUploadedResults: Awaited<ReturnType<typeof uploadValidatedExtraFiles>> = [];
    let routingThresholds: Parameters<typeof recordUploadUsageAndThresholds>[4] | null = null;

    if (validatedExtraItems.length > 0) {
      const { node, provider, thresholds } = await selectRoutableStorageNode(
        adminClient,
        extraTotalIncomingBytes,
      );
      usedNode = node;
      routingThresholds = thresholds;

      const existingTitles = await collectSiblingSubmissionNames(
        adminClient,
        eventId,
        submissionRound,
        existing?.id,
      );
      const eventFolderName = sanitizeStorageSegment(event.name, event.slug);

      extraUploadedResults = await uploadValidatedExtraFiles({
        provider,
        eventSlug: event.slug,
        eventFolderName,
        submissionRound,
        abstractTitle: title,
        delegateName: profile.full_name,
        college: profile.college,
        nextVersion,
        blindCode,
        existingTitles,
        items: validatedExtraItems,
        onUploadedObjectId: (objId) => uploadedExtraObjectIds.push(objId),
      });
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

    if (extraUploadedResults.length > 0 && usedNode && routingThresholds) {
      const extraRows = extraUploadedResults.map(({ item, uploaded: exUp }) => ({
        submission_id: submissionRow.id,
        storage_node_id: usedNode!.id,
        file_slot: 'extra',
        file_slot_key: item.slot.id,
        slot_heading: item.slot.heading,
        submission_version: nextVersion,
        bucket_or_folder_id: exUp.bucketOrFolderId,
        object_path_or_file_id: exUp.objectPathOrFileId,
        drive_preview_url: exUp.previewUrl,
        original_filename: item.file.name,
        mime_type: item.validated.mimeType,
        file_size_bytes: exUp.sizeBytes,
        sha256_checksum: item.validated.sha256,
        structured_content: null,
        extracted_media: null,
        structured_status: 'not_applicable',
        structured_error: null,
        extraction_version: 1,
        is_current: true,
      }));
      const { error: extraFileErr } = await adminClient.from('submission_files').insert(extraRows);
      if (extraFileErr) throw new Error(`Failed saving additional file metadata: ${extraFileErr.message}`);

      const totalExtraBytes = extraUploadedResults.reduce((s, r) => s + r.uploaded.sizeBytes, 0);
      await recordUploadUsageAndThresholds(
        adminClient,
        usedNode,
        submissionRow.id,
        totalExtraBytes,
        routingThresholds,
      );

      if (nextVersion > 1) {
        await archiveSupersededSubmissionFiles({
          adminClient,
          submissionId: submissionRow.id,
          event: { slug: event.slug, name: event.name },
          submissionRound,
          keepFileIds: extraUploadedResults.map((r) => r.uploaded.objectPathOrFileId),
        }).catch((archErr) =>
          console.warn('[submit-debate-video] archive move warning:', archErr),
        );
      }

      if (usedNode.provider_type === 'google_drive') {
        const folderIds = Array.from(
          new Set(extraUploadedResults.map((r) => r.uploaded.bucketOrFolderId).filter(Boolean)),
        );
        for (const fId of folderIds) {
          await syncDriveFolderPermissions(adminClient, {
            nodeId: usedNode.id,
            eventId,
            folderId: fId,
          }).catch((syncErr) =>
            console.warn('[submit-debate-video] folder permission sync warning:', syncErr),
          );
        }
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
        extra_files_count: extraUploadedResults.length,
        extra_file_headings: extraUploadedResults.map((r) => r.item.slot.heading),
      },
    });

    const { blind_code: _omittedBlindCode, ...participantSubmission } = submissionRow;

    return jsonResponse({ success: true, submission: participantSubmission, verified }, 200, req);
  } catch (err) {
    if (usedNode && uploadedExtraObjectIds.length > 0) {
      const provider = createProviderForNode(usedNode);
      await Promise.all(
        uploadedExtraObjectIds.map((exId) => provider.deleteObject(exId).catch(() => undefined)),
      );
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
