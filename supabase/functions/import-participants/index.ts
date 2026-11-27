import { HttpError, requireAuthorisedProfile } from '../_shared/auth.ts';
import { errorResponse, getCorsHeaders, jsonResponse } from '../_shared/cors.ts';
import { SyncDelegateRowInput, syncDelegatesBatch } from '../_shared/delegateSync.ts';

interface ImportRequestBody {
  mode: 'append_update' | 'synchronise';
  syncEventIds?: string[];
  rows: SyncDelegateRowInput[];
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: getCorsHeaders(req) });
  }

  try {
    const { adminClient, profile } = await requireAuthorisedProfile(req);
    if (!profile.is_platform_admin) {
      throw new HttpError('Forbidden: Platform administrator required', 403, 'FORBIDDEN');
    }

    const body = (await req.json()) as ImportRequestBody;
    if (!body || !Array.isArray(body.rows) || !['append_update', 'synchronise'].includes(body.mode)) {
      throw new HttpError('Invalid import payload', 400, 'INVALID_PAYLOAD');
    }

    const result = await syncDelegatesBatch({
      adminClient,
      actorProfileId: profile.id,
      mode: body.mode,
      syncEventIds: body.syncEventIds,
      rows: body.rows,
      auditAction: `import_participants_${body.mode}`,
    });

    return jsonResponse(
      {
        success: true,
        mode: body.mode,
        ...result,
      },
      200,
      req,
    );
  } catch (err) {
    if (err instanceof HttpError) {
      return errorResponse(err.message, err.status, err.code, req);
    }
    console.error('[import-participants] internal error:', err);
    return errorResponse('Import failed', 500, 'INTERNAL_ERROR', req);
  }
});
