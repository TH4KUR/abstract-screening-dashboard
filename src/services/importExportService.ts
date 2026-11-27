import { isLocalSandboxActive, localSandbox } from '../testing/localSandbox';
import {
  ExternalSourcePreviewResponse,
  ExternalSourcesListResponse,
  ExternalSourceSyncResponse,
  ImportParticipantsResponse,
} from '../types/api';
import { ExternalDelegateSource } from '../types/domain';
import { ParsedDelegateRow } from '../utils/importParser';
import { getSupabaseClient, invokeEdgeFunction } from './supabaseClient';

export async function runParticipantImport(params: {
  mode: 'append_update' | 'synchronise';
  syncEventIds?: string[];
  rows: ParsedDelegateRow[];
}): Promise<ImportParticipantsResponse> {
  if (isLocalSandboxActive()) return localSandbox.runParticipantImport(params);
  return await invokeEdgeFunction<ImportParticipantsResponse>('import-participants', {
    mode: params.mode,
    syncEventIds: params.syncEventIds,
    rows: params.rows.map((r) => ({
      fullName: r.fullName,
      email: r.email,
      eventNames: r.matchedEventNames,
      phone: r.phone,
      college: r.college,
      department: r.department,
      teamId: r.teamId,
      teamName: r.teamName,
      teamRole: r.teamRole,
      teamMembers: r.teamMembers,
    })),
  });
}

export async function fetchEventRegistrationsWithProfiles(eventId?: string) {
  if (isLocalSandboxActive()) return localSandbox.fetchRegistrationsWithProfiles(eventId);
  const supabase = getSupabaseClient();
  let query = supabase
    .from('event_registrations')
    .select(
      'id, event_id, profile_id, status, is_finalist, team_id, team_name, team_role, team_members, created_at, events(id, name), profiles!event_registrations_profile_id_fkey(id, full_name, email, phone, college, department)',
    )
    .eq('status', 'active')
    .order('created_at', { ascending: false });

  if (eventId) {
    query = query.eq('event_id', eventId);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function listExternalDelegateSources(): Promise<ExternalSourcesListResponse> {
  if (isLocalSandboxActive()) return localSandbox.listExternalSources();
  return await invokeEdgeFunction<ExternalSourcesListResponse>('sync-external-delegates', {
    action: 'list_sources',
  });
}

export async function saveExternalDelegateSource(
  payload: Omit<ExternalDelegateSource, 'id' | 'is_active' | 'last_synced_at' | 'last_sync_summary' | 'created_at'> & {
    id?: string;
  },
): Promise<{ success: boolean; source: ExternalDelegateSource }> {
  if (isLocalSandboxActive()) return localSandbox.saveExternalSource(payload);
  return await invokeEdgeFunction<{ success: boolean; source: ExternalDelegateSource }>(
    'sync-external-delegates',
    {
      action: 'save_source',
      ...payload,
    },
  );
}

export async function deleteExternalDelegateSource(sourceId: string): Promise<void> {
  if (isLocalSandboxActive()) {
    localSandbox.deleteExternalSource(sourceId);
    return;
  }
  await invokeEdgeFunction('sync-external-delegates', {
    action: 'delete_source',
    source_id: sourceId,
  });
}

export async function previewExternalDelegateSource(
  sourceId: string,
): Promise<ExternalSourcePreviewResponse> {
  if (isLocalSandboxActive()) return localSandbox.previewExternalSource(sourceId);
  return await invokeEdgeFunction<ExternalSourcePreviewResponse>('sync-external-delegates', {
    action: 'preview_source',
    source_id: sourceId,
  });
}

export async function syncExternalDelegateSource(
  sourceId: string,
): Promise<ExternalSourceSyncResponse> {
  if (isLocalSandboxActive()) return localSandbox.syncExternalSource(sourceId);
  return await invokeEdgeFunction<ExternalSourceSyncResponse>('sync-external-delegates', {
    action: 'sync_source',
    source_id: sourceId,
  });
}


