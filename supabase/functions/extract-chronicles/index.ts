import { HttpError, requireAuthorisedProfile } from '../_shared/auth.ts';
import { errorResponse, getCorsHeaders, jsonResponse } from '../_shared/cors.ts';
import { extractDocxStructuredContent } from '../_shared/docxExtractor.ts';
import { GoogleDriveClient } from '../_shared/drive/GoogleDriveClient.ts';
import { sanitizeStorageSegment } from '../_shared/filename.ts';
import { createProviderForNode } from '../_shared/storage/StorageService.ts';
import { StorageNodeRecord } from '../_shared/storage/StorageProvider.ts';

const DRIVE_OBJECT_ID_REGEX = /^[a-zA-Z0-9_-]{5,128}$/;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: getCorsHeaders(req) });
  }

  try {
    const { adminClient, profile } = await requireAuthorisedProfile(req);
    const body = (await req.json()) as { submission_id: string };
    const submissionId = (body.submission_id ?? '').trim();
    if (!submissionId) throw new HttpError('submission_id is required', 400, 'INVALID_INPUT');

    const { data: fileRow, error: fileErr } = await adminClient
      .from('submission_files')
      .select('*, submissions!inner(*, events!inner(*)), storage_nodes!inner(*)')
      .eq('submission_id', submissionId)
      .eq('is_current', true)
      .maybeSingle();

    if (fileErr || !fileRow) {
      throw new HttpError('Submission file not found', 404, 'NOT_FOUND');
    }

    const event = fileRow.submissions.events;
    if (!profile.is_platform_admin && !profile.is_chronicles_team) {
      throw new HttpError(
        'Forbidden: Administrator or Kakatiya Chronicles Team access required',
        403,
        'FORBIDDEN',
      );
    }

    if (fileRow.structured_status === 'ready' && fileRow.structured_content) {
      return jsonResponse({ success: true, alreadyReady: true });
    }

    const node = fileRow.storage_nodes as StorageNodeRecord;
    const provider = createProviderForNode(node);

    // Fetch raw file bytes from Google Drive node
    const keyUpper = node.node_key.toUpperCase();
    const refreshToken = Deno.env.get(`STORAGE_${keyUpper}_DRIVE_REFRESH_TOKEN`);
    if (!refreshToken) throw new Error(`Missing Drive refresh token for ${node.node_key}`);

    if (!DRIVE_OBJECT_ID_REGEX.test(String(fileRow.object_path_or_file_id ?? '').trim())) {
      throw new HttpError('Invalid stored Drive file identifier', 400, 'INVALID_FILE_ID');
    }

    const driveClient = new GoogleDriveClient(refreshToken);
    const accessToken = await driveClient.getAccessToken();
    const dlResp = await fetch(
      `https://www.googleapis.com/drive/v3/files/${fileRow.object_path_or_file_id.trim()}?alt=media`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!dlResp.ok) {
      throw new Error(`Failed downloading original document (${dlResp.status})`);
    }
    let docxBytes = new Uint8Array(await dlResp.arrayBuffer());

    if (fileRow.original_filename.toLowerCase().endsWith('.doc')) {
      if (!provider.convertLegacyDocToDocx) {
        throw new Error('Legacy .doc conversion unsupported on this storage provider');
      }
      docxBytes = await provider.convertLegacyDocToDocx(
        docxBytes,
        `${fileRow.submissions.blind_code}_${submissionId}`,
      );
    }

    const extracted = await extractDocxStructuredContent(docxBytes);
    const mediaAssets: Array<{
      index: number;
      driveFileId: string;
      viewUrl: string;
      filename: string;
      mimeType: string;
      width: number | null;
      height: number | null;
    }> = [];
    const mediaMap = new Map<string, { fileId: string; viewUrl: string }>();

    if (extracted.images.length > 0 && provider.uploadSupportingAsset) {
      const eventFolderName = sanitizeStorageSegment(event.name, event.slug);
      const assetFolderName = `${sanitizeStorageSegment(fileRow.submissions.title ?? '', fileRow.submissions.blind_code)} (${fileRow.submissions.blind_code})_v${fileRow.submission_version}`;
      const preparedFolderId = provider.prepareAssetFolder
        ? await provider.prepareAssetFolder({
            eventSlug: event.slug,
            eventFolderName,
            submissionRound: fileRow.submissions.submission_round,
            assetFolderName,
          })
        : undefined;

      for (let i = 0; i < extracted.images.length; i += 3) {
        const batch = extracted.images.slice(i, i + 3);
        const batchResults = await Promise.all(
          batch.map(async (img) => {
            const res = await provider.uploadSupportingAsset!({
              eventSlug: event.slug,
              eventFolderName,
              submissionRound: fileRow.submissions.submission_round,
              assetFolderName,
              preparedFolderId,
              filename: `${String(img.index + 1).padStart(2, '0')}_${img.filename}`,
              mimeType: img.mimeType,
              bytes: img.bytes,
            });
            return { img, res };
          }),
        );
        for (const { img, res } of batchResults) {
          mediaMap.set(img.filename, res);
          mediaAssets.push({
            index: img.index,
            driveFileId: res.fileId,
            viewUrl: res.viewUrl,
            filename: img.filename,
            mimeType: img.mimeType,
            width: img.width,
            height: img.height,
          });
        }
      }
    }

    const structuredContent = extracted.blocks.map((blk) => {
      if (blk.type === 'image') {
        const asset = mediaMap.get(blk.filename);
        return { ...blk, driveFileId: asset?.fileId ?? null, viewUrl: asset?.viewUrl ?? null };
      }
      return blk;
    });

    await adminClient
      .from('submission_files')
      .update({
        structured_content: structuredContent,
        extracted_media: mediaAssets,
        structured_status: 'ready',
        structured_error: null,
      })
      .eq('id', fileRow.id);

    return jsonResponse({ success: true, structured_content: structuredContent });
  } catch (err) {
    if (err instanceof HttpError) {
      return errorResponse(err.message, err.status, err.code);
    }
    return errorResponse(
      err instanceof Error ? err.message : 'Chronicles extraction failed',
      500,
      'EXTRACTION_FAILED',
    );
  }
});

