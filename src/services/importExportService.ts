import { isLocalSandboxActive, localSandbox } from '../testing/localSandbox';
import { normalizeDepartment } from '../config/departments';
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

export interface DelegateEventRegistrationPatch {
  eventId: string;
  active: boolean;
  teamName?: string | null;
  teamRole?: string | null;
}

export interface UpdateDelegateDetailsInput {
  profileId: string;
  fullName: string;
  email: string;
  phone?: string | null;
  college?: string | null;
  department?: string | null;
  registrations: DelegateEventRegistrationPatch[];
}

export async function updateDelegateDetails(params: UpdateDelegateDetailsInput): Promise<void> {
  const cleanName = params.fullName.trim();
  const cleanEmail = params.email.trim().toLowerCase();
  if (cleanName.length < 2) {
    throw new Error('Delegate full name must be at least 2 characters.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Please enter a valid Google email address.');
  }
  const normalizedDept = params.department?.trim()
    ? normalizeDepartment(params.department) ?? params.department.trim()
    : null;

  const normalizedParams: UpdateDelegateDetailsInput = {
    ...params,
    fullName: cleanName,
    email: cleanEmail,
    phone: params.phone?.trim() || null,
    college: params.college?.trim() || null,
    department: normalizedDept,
  };

  if (isLocalSandboxActive()) {
    localSandbox.updateDelegateDetails(normalizedParams);
    return;
  }

  const supabase = getSupabaseClient();
  const { error: profErr } = await supabase
    .from('profiles')
    .update({
      full_name: normalizedParams.fullName,
      email: normalizedParams.email,
      phone: normalizedParams.phone,
      college: normalizedParams.college,
      department: normalizedParams.department,
    })
    .eq('id', normalizedParams.profileId);

  if (profErr) {
    if (profErr.code === '23505') {
      throw new Error(`Another profile already uses "${normalizedParams.email}".`);
    }
    throw new Error(profErr.message);
  }

  for (const reg of normalizedParams.registrations) {
    if (reg.active) {
      const { error: upErr } = await supabase.from('event_registrations').upsert(
        {
          event_id: reg.eventId,
          profile_id: normalizedParams.profileId,
          status: 'active',
          registration_source: 'manual',
          team_name: reg.teamName?.trim() || null,
          team_role: reg.teamRole?.trim() || null,
        },
        { onConflict: 'event_id,profile_id' },
      );
      if (upErr) throw new Error(upErr.message);
    } else {
      const { error: remErr } = await supabase
        .from('event_registrations')
        .update({ status: 'removed' })
        .eq('event_id', reg.eventId)
        .eq('profile_id', normalizedParams.profileId)
        .eq('status', 'active');
      if (remErr) throw new Error(remErr.message);
    }
  }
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


