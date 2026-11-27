import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2.49.1';
import { HttpError, requireAuthorisedProfile } from '../_shared/auth.ts';
import { errorResponse, getCorsHeaders, jsonResponse } from '../_shared/cors.ts';
import {
  SyncDelegateRowInput,
  syncDelegatesBatch,
  SyncTeamMemberInput,
} from '../_shared/delegateSync.ts';

const IDENTIFIER_REGEX = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/;
const SECRET_ENV_REGEX = /^[A-Z][A-Z0-9_]{2,63}$/;

const BLOCKED_SAME_DB_TABLES = new Set([
  'storage_nodes',
  'storage_config',
  'storage_routing_logs',
  'storage_alerts',
  'audit_logs',
  'evaluations',
  'evaluation_scores',
  'submissions',
  'submission_files',
  'external_delegate_sources',
  'ranking_judge_exclusions',
]);

interface SourceConfigRecord {
  id: string;
  source_name: string;
  connection_mode: 'same_db_table' | 'external_supabase';
  external_supabase_url: string | null;
  secret_env_key: string;
  source_table: string;
  col_full_name: string;
  col_email: string;
  col_events: string | null;
  col_phone: string | null;
  col_college: string | null;
  col_department: string | null;
  col_team_id: string | null;
  col_team_name: string | null;
  col_team_role: string | null;
  col_team_members: string | null;
  team_table: string | null;
  team_table_id_col: string | null;
  team_table_name_col: string | null;
  team_members_table: string | null;
  team_member_team_id_col: string | null;
  team_member_email_col: string | null;
  team_member_name_col: string | null;
  team_member_role_col: string | null;
  filter_column: string | null;
  filter_value: string | null;
  default_event_id: string | null;
  sync_mode: 'append_update' | 'synchronise';
  last_synced_at: string | null;
  last_sync_summary: Record<string, unknown> | null;
}

type ActionPayload =
  | { action: 'list_sources' }
  | {
      action: 'save_source';
      id?: string;
      source_name: string;
      connection_mode: 'same_db_table' | 'external_supabase';
      external_supabase_url?: string | null;
      secret_env_key?: string;
      source_table: string;
      col_full_name: string;
      col_email: string;
      col_events?: string | null;
      col_phone?: string | null;
      col_college?: string | null;
      col_department?: string | null;
      col_team_id?: string | null;
      col_team_name?: string | null;
      col_team_role?: string | null;
      col_team_members?: string | null;
      team_table?: string | null;
      team_table_id_col?: string | null;
      team_table_name_col?: string | null;
      team_members_table?: string | null;
      team_member_team_id_col?: string | null;
      team_member_email_col?: string | null;
      team_member_name_col?: string | null;
      team_member_role_col?: string | null;
      filter_column?: string | null;
      filter_value?: string | null;
      default_event_id?: string | null;
      sync_mode: 'append_update' | 'synchronise';
    }
  | { action: 'delete_source'; source_id: string }
  | { action: 'preview_source'; source_id: string }
  | { action: 'sync_source'; source_id: string };

function assertSafeIdentifier(raw: string | null | undefined, label: string, required = true): string | null {
  const val = (raw ?? '').trim();
  if (!val) {
    if (required) throw new HttpError(`Missing ${label}`, 400, 'INVALID_IDENTIFIER');
    return null;
  }
  if (!IDENTIFIER_REGEX.test(val)) {
    throw new HttpError(
      `Invalid SQL identifier for ${label}: use letters, numbers, and underscores only.`,
      400,
      'INVALID_IDENTIFIER',
    );
  }
  return val;
}

function validateExternalSupabaseUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new HttpError('Invalid external Supabase URL', 400, 'INVALID_URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new HttpError('External Supabase URL must use https://', 400, 'INVALID_URL');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2[0-9]|3[01])\./.test(host) ||
    host === '169.254.169.254' ||
    host.endsWith('.internal')
  ) {
    throw new HttpError('Blocked non-public external host URL', 400, 'SSRF_BLOCKED');
  }
  return `${parsed.origin}`;
}

async function fetchMappedRowsFromSource(
  adminClient: SupabaseClient,
  src: SourceConfigRecord,
): Promise<{ mappedRows: SyncDelegateRowInput[]; rawCount: number }> {
  const tableName = assertSafeIdentifier(src.source_table, 'source_table')!;
  const colName = assertSafeIdentifier(src.col_full_name, 'col_full_name')!;
  const colEmail = assertSafeIdentifier(src.col_email, 'col_email')!;
  const colEvents = assertSafeIdentifier(src.col_events, 'col_events', false);
  const colPhone = assertSafeIdentifier(src.col_phone, 'col_phone', false);
  const colCollege = assertSafeIdentifier(src.col_college, 'col_college', false);
  const colDept = assertSafeIdentifier(src.col_department, 'col_department', false);
  const colTeamId = assertSafeIdentifier(src.col_team_id, 'col_team_id', false);
  const colTeamName = assertSafeIdentifier(src.col_team_name, 'col_team_name', false);
  const colTeamRole = assertSafeIdentifier(src.col_team_role, 'col_team_role', false);
  const colTeamMembers = assertSafeIdentifier(src.col_team_members, 'col_team_members', false);
  const teamTable = assertSafeIdentifier(src.team_table, 'team_table', false);
  const teamTableIdCol = assertSafeIdentifier(src.team_table_id_col, 'team_table_id_col', false) ?? 'id';
  const teamTableNameCol = assertSafeIdentifier(src.team_table_name_col, 'team_table_name_col', false) ?? 'name';
  const teamMembersTable = assertSafeIdentifier(src.team_members_table, 'team_members_table', false);
  const tmTeamIdCol =
    assertSafeIdentifier(src.team_member_team_id_col, 'team_member_team_id_col', false) ?? 'team_id';
  const tmEmailCol =
    assertSafeIdentifier(src.team_member_email_col, 'team_member_email_col', false) ?? 'email';
  const tmNameCol =
    assertSafeIdentifier(src.team_member_name_col, 'team_member_name_col', false) ?? 'full_name';
  const tmRoleCol = assertSafeIdentifier(src.team_member_role_col, 'team_member_role_col', false);
  const filterCol = assertSafeIdentifier(src.filter_column, 'filter_column', false);

  let defaultEventName: string | null = null;
  if (src.default_event_id) {
    const { data: ev } = await adminClient
      .from('events')
      .select('id, name, slug')
      .eq('id', src.default_event_id)
      .maybeSingle();
    if (!ev) {
      throw new HttpError('Configured fallback default event no longer exists', 400, 'EVENT_NOT_FOUND');
    }
    defaultEventName = ev.name;
  }

  if (!colEvents && !defaultEventName) {
    throw new HttpError(
      'Specify either an Events column mapping or select a fallback Default Event.',
      400,
      'EVENTS_MAPPING_REQUIRED',
    );
  }

  let sourceClient: SupabaseClient;
  if (src.connection_mode === 'same_db_table') {
    if (BLOCKED_SAME_DB_TABLES.has(tableName.toLowerCase())) {
      throw new HttpError(
        `Table "${tableName}" cannot be used as a delegate import source.`,
        403,
        'TABLE_FORBIDDEN',
      );
    }
    sourceClient = adminClient;
  } else {
    if (!src.external_supabase_url) {
      throw new HttpError('External Supabase URL is missing', 400, 'INVALID_URL');
    }
    const safeUrl = validateExternalSupabaseUrl(src.external_supabase_url);
    if (!SECRET_ENV_REGEX.test(src.secret_env_key)) {
      throw new HttpError('Invalid Edge Function secret env key format', 400, 'INVALID_SECRET_KEY');
    }
    const extKey = Deno.env.get(src.secret_env_key);
    if (!extKey) {
      throw new HttpError(
        `Missing Supabase Edge Function secret "${src.secret_env_key}". Set it with: supabase secrets set ${src.secret_env_key}="YOUR_SERVICE_ROLE_KEY"`,
        400,
        'SECRET_NOT_CONFIGURED',
      );
    }
    sourceClient = createClient(safeUrl, extKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }

  const selectCols = Array.from(
    new Set(
      [
        colEmail,
        colName,
        colEvents,
        colPhone,
        colCollege,
        colDept,
        colTeamId,
        colTeamName,
        colTeamRole,
        colTeamMembers,
      ].filter(Boolean) as string[],
    ),
  ).join(', ');

  let query = sourceClient.from(tableName).select(selectCols).limit(5000);
  if (filterCol && src.filter_value !== null && src.filter_value !== undefined && src.filter_value !== '') {
    query = query.eq(filterCol, src.filter_value);
  }

  const { data: rawRows, error: fetchErr } = await query;
  if (fetchErr) {
    console.error('[sync-external-delegates] source query failed:', fetchErr.message);
    throw new HttpError(`Source table read failed: ${fetchErr.message}`, 400, 'SOURCE_QUERY_ERROR');
  }

  // Optional companion team tables (e.g., `teams` + `team_members`)
  const teamNameById = new Map<string, string>();
  const membersByTeamId = new Map<string, SyncTeamMemberInput[]>();
  const membershipByEmail = new Map<string, { teamId: string; role?: string }>();

  if (teamTable) {
    if (src.connection_mode === 'same_db_table' && BLOCKED_SAME_DB_TABLES.has(teamTable.toLowerCase())) {
      throw new HttpError(`Table "${teamTable}" is blocked for direct import mapping.`, 403, 'TABLE_FORBIDDEN');
    }
    const { data: teamRows, error: teamErr } = await sourceClient
      .from(teamTable)
      .select(`${teamTableIdCol}, ${teamTableNameCol}`)
      .limit(5000);
    if (teamErr) {
      throw new HttpError(`Companion team table read failed: ${teamErr.message}`, 400, 'TEAM_QUERY_ERROR');
    }
    for (const t of (teamRows ?? []) as Array<Record<string, unknown>>) {
      const tid = String(t[teamTableIdCol] ?? '').trim();
      const tname = String(t[teamTableNameCol] ?? '').trim();
      if (tid && tname) teamNameById.set(tid, tname);
    }
  }

  if (teamMembersTable) {
    if (
      src.connection_mode === 'same_db_table' &&
      BLOCKED_SAME_DB_TABLES.has(teamMembersTable.toLowerCase())
    ) {
      throw new HttpError(
        `Table "${teamMembersTable}" is blocked for direct import mapping.`,
        403,
        'TABLE_FORBIDDEN',
      );
    }
    const tmCols = Array.from(
      new Set([tmTeamIdCol, tmEmailCol, tmNameCol, tmRoleCol].filter(Boolean) as string[]),
    ).join(', ');
    const { data: tmRows, error: tmErr } = await sourceClient
      .from(teamMembersTable)
      .select(tmCols)
      .limit(10000);
    if (tmErr) {
      throw new HttpError(
        `Companion team members table read failed: ${tmErr.message}`,
        400,
        'TEAM_MEMBERS_QUERY_ERROR',
      );
    }
    for (const m of (tmRows ?? []) as Array<Record<string, unknown>>) {
      const tid = String(m[tmTeamIdCol] ?? '').trim();
      const emailVal = String(m[tmEmailCol] ?? '').trim().toLowerCase();
      const nameVal = String(m[tmNameCol] ?? emailVal).trim();
      const roleVal = tmRoleCol && m[tmRoleCol] != null ? String(m[tmRoleCol]).trim() : undefined;
      if (!tid) continue;
      if (emailVal) {
        membershipByEmail.set(emailVal, { teamId: tid, role: roleVal });
      }
      const list = membersByTeamId.get(tid) ?? [];
      list.push({
        full_name: nameVal,
        email: emailVal,
        role: roleVal ?? null,
      });
      membersByTeamId.set(tid, list);
    }
  }

  const mappedRows: SyncDelegateRowInput[] = [];
  for (const r of (rawRows ?? []) as Array<Record<string, unknown>>) {
    const email = String(r[colEmail] ?? '').trim().toLowerCase();
    const fullName = String(r[colName] ?? '').trim();

    let eventNames: string[] = [];
    if (colEvents && r[colEvents] !== undefined && r[colEvents] !== null) {
      const rawEvVal = r[colEvents];
      if (Array.isArray(rawEvVal)) {
        eventNames = rawEvVal.map((v) => String(v).trim()).filter(Boolean);
      } else {
        eventNames = String(rawEvVal)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
      }
    }
    if (eventNames.length === 0 && defaultEventName) {
      eventNames = [defaultEventName];
    }

    const emailMembership = email ? membershipByEmail.get(email) : undefined;
    const rawTeamId =
      (colTeamId && r[colTeamId] != null ? String(r[colTeamId]).trim() : '') ||
      emailMembership?.teamId ||
      '';
    const resolvedTeamName =
      (colTeamName && r[colTeamName] != null ? String(r[colTeamName]).trim() : '') ||
      (rawTeamId ? teamNameById.get(rawTeamId) ?? '' : '');
    const resolvedTeamRole =
      (colTeamRole && r[colTeamRole] != null ? String(r[colTeamRole]).trim() : '') ||
      emailMembership?.role ||
      '';

    let inlineMembers: SyncTeamMemberInput[] | undefined;
    if (colTeamMembers && r[colTeamMembers] != null) {
      const rawTm = r[colTeamMembers];
      if (Array.isArray(rawTm)) {
        inlineMembers = rawTm
          .map((entry) =>
            typeof entry === 'string'
              ? { full_name: entry.trim(), email: '' }
              : {
                  full_name: String((entry as Record<string, unknown>)?.full_name ?? (entry as Record<string, unknown>)?.name ?? '').trim(),
                  email: String((entry as Record<string, unknown>)?.email ?? '').trim().toLowerCase(),
                },
          )
          .filter((x) => x.full_name || x.email);
      } else {
        inlineMembers = String(rawTm)
          .split(/[,;]/)
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => ({ full_name: s, email: '' }));
      }
    }
    const companionMembers = rawTeamId ? membersByTeamId.get(rawTeamId) : undefined;
    const mergedMembers =
      companionMembers && companionMembers.length > 0 ? companionMembers : inlineMembers;

    mappedRows.push({
      fullName,
      email,
      eventNames,
      phone: colPhone && r[colPhone] != null ? String(r[colPhone]).trim() : undefined,
      college: colCollege && r[colCollege] != null ? String(r[colCollege]).trim() : undefined,
      department: colDept && r[colDept] != null ? String(r[colDept]).trim() : undefined,
      teamId: rawTeamId || undefined,
      teamName: resolvedTeamName || undefined,
      teamRole: resolvedTeamRole || undefined,
      teamMembers: mergedMembers,
    });
  }

  return { mappedRows, rawCount: (rawRows ?? []).length };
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

    const body = (await req.json()) as ActionPayload;

    switch (body.action) {
      case 'list_sources': {
        const { data: sources, error } = await adminClient
          .from('external_delegate_sources')
          .select('*')
          .order('created_at', { ascending: false });
        if (error) throw new Error(error.message);

        const secretReadiness: Record<string, boolean> = {};
        for (const s of (sources ?? []) as SourceConfigRecord[]) {
          secretReadiness[s.id] =
            s.connection_mode === 'same_db_table' ? true : Boolean(Deno.env.get(s.secret_env_key));
        }

        return jsonResponse({ sources: sources ?? [], secretReadiness }, 200, req);
      }

      case 'save_source': {
        const sourceName = (body.source_name ?? '').trim();
        if (!sourceName) throw new HttpError('Source name is required', 400, 'INVALID_INPUT');

        const sourceTable = assertSafeIdentifier(body.source_table, 'source_table')!;
        if (body.connection_mode === 'same_db_table' && BLOCKED_SAME_DB_TABLES.has(sourceTable.toLowerCase())) {
          throw new HttpError(
            `Table "${sourceTable}" is blocked for direct import mapping.`,
            403,
            'TABLE_FORBIDDEN',
          );
        }

        const extUrl =
          body.connection_mode === 'external_supabase'
            ? validateExternalSupabaseUrl(body.external_supabase_url ?? '')
            : null;

        const secretKey =
          (body.secret_env_key ?? 'EXTERNAL_DELEGATES_SUPABASE_SERVICE_KEY').trim().toUpperCase();
        if (body.connection_mode === 'external_supabase' && !SECRET_ENV_REGEX.test(secretKey)) {
          throw new HttpError(
            'Secret env key must match ^[A-Z][A-Z0-9_]{2,63}$ (e.g., EXTERNAL_DELEGATES_KEY)',
            400,
            'INVALID_SECRET_KEY',
          );
        }

        const payload = {
          source_name: sourceName,
          connection_mode: body.connection_mode,
          external_supabase_url: extUrl,
          secret_env_key: secretKey,
          source_table: sourceTable,
          col_full_name: assertSafeIdentifier(body.col_full_name, 'col_full_name')!,
          col_email: assertSafeIdentifier(body.col_email, 'col_email')!,
          col_events: assertSafeIdentifier(body.col_events, 'col_events', false),
          col_phone: assertSafeIdentifier(body.col_phone, 'col_phone', false),
          col_college: assertSafeIdentifier(body.col_college, 'col_college', false),
          col_department: assertSafeIdentifier(body.col_department, 'col_department', false),
          col_team_id: assertSafeIdentifier(body.col_team_id, 'col_team_id', false),
          col_team_name: assertSafeIdentifier(body.col_team_name, 'col_team_name', false),
          col_team_role: assertSafeIdentifier(body.col_team_role, 'col_team_role', false),
          col_team_members: assertSafeIdentifier(body.col_team_members, 'col_team_members', false),
          team_table: assertSafeIdentifier(body.team_table, 'team_table', false),
          team_table_id_col: assertSafeIdentifier(body.team_table_id_col, 'team_table_id_col', false),
          team_table_name_col: assertSafeIdentifier(body.team_table_name_col, 'team_table_name_col', false),
          team_members_table: assertSafeIdentifier(body.team_members_table, 'team_members_table', false),
          team_member_team_id_col: assertSafeIdentifier(
            body.team_member_team_id_col,
            'team_member_team_id_col',
            false,
          ),
          team_member_email_col: assertSafeIdentifier(
            body.team_member_email_col,
            'team_member_email_col',
            false,
          ),
          team_member_name_col: assertSafeIdentifier(
            body.team_member_name_col,
            'team_member_name_col',
            false,
          ),
          team_member_role_col: assertSafeIdentifier(
            body.team_member_role_col,
            'team_member_role_col',
            false,
          ),
          filter_column: assertSafeIdentifier(body.filter_column, 'filter_column', false),
          filter_value: body.filter_value?.trim() || null,
          default_event_id: body.default_event_id?.trim() || null,
          sync_mode: body.sync_mode ?? 'append_update',
          created_by: profile.id,
        };

        if (body.id) {
          const { data: updated, error } = await adminClient
            .from('external_delegate_sources')
            .update(payload)
            .eq('id', body.id)
            .select('*')
            .single();
          if (error) throw new Error(error.message);
          return jsonResponse({ success: true, source: updated }, 200, req);
        }

        const { data: created, error } = await adminClient
          .from('external_delegate_sources')
          .insert(payload)
          .select('*')
          .single();
        if (error) throw new Error(error.message);
        return jsonResponse({ success: true, source: created }, 200, req);
      }

      case 'delete_source': {
        const { error } = await adminClient
          .from('external_delegate_sources')
          .delete()
          .eq('id', body.source_id);
        if (error) throw new Error(error.message);
        return jsonResponse({ success: true }, 200, req);
      }

      case 'preview_source': {
        const { data: src, error } = await adminClient
          .from('external_delegate_sources')
          .select('*')
          .eq('id', body.source_id)
          .maybeSingle();
        if (error || !src) throw new HttpError('Source configuration not found', 404, 'NOT_FOUND');

        const { mappedRows, rawCount } = await fetchMappedRowsFromSource(
          adminClient,
          src as SourceConfigRecord,
        );
        return jsonResponse(
          {
            success: true,
            rawCount,
            sampleRows: mappedRows.slice(0, 15).map((r) => ({
              fullName: r.fullName,
              email: r.email,
              matchedEventNames: r.eventNames,
              phone: r.phone,
              college: r.college,
              department: r.department,
              teamId: r.teamId,
              teamName: r.teamName,
              teamRole: r.teamRole,
              teamMembersSummary: (r.teamMembers ?? [])
                .map((m) => m.full_name || m.email)
                .filter(Boolean)
                .join(', '),
            })),
            unknownEventNames: [],
            invalidRows: [],
          },
          200,
          req,
        );
      }

      case 'sync_source': {
        const { data: src, error } = await adminClient
          .from('external_delegate_sources')
          .select('*')
          .eq('id', body.source_id)
          .maybeSingle();
        if (error || !src) throw new HttpError('Source configuration not found', 404, 'NOT_FOUND');

        const typedSrc = src as SourceConfigRecord;
        const { mappedRows } = await fetchMappedRowsFromSource(adminClient, typedSrc);

        const syncEventIds = typedSrc.default_event_id ? [typedSrc.default_event_id] : undefined;
        const result = await syncDelegatesBatch({
          adminClient,
          actorProfileId: profile.id,
          mode: typedSrc.sync_mode,
          syncEventIds,
          rows: mappedRows,
          auditAction: `sync_external_delegates_${typedSrc.sync_mode}`,
          extraMetadata: {
            source_id: typedSrc.id,
            source_name: typedSrc.source_name,
            connection_mode: typedSrc.connection_mode,
            source_table: typedSrc.source_table,
          },
        });

        await adminClient
          .from('external_delegate_sources')
          .update({
            last_synced_at: new Date().toISOString(),
            last_sync_summary: {
              profilesUpserted: result.profilesUpserted,
              registrationsActivated: result.registrationsActivated,
              registrationsRemoved: result.registrationsRemoved,
              invalidCount: result.invalidRows.length,
            },
          })
          .eq('id', typedSrc.id);

        return jsonResponse(
          {
            success: true,
            mode: typedSrc.sync_mode,
            ...result,
          },
          200,
          req,
        );
      }

      default:
        throw new HttpError('Unsupported action', 400, 'UNSUPPORTED_ACTION');
    }
  } catch (err) {
    if (err instanceof HttpError) {
      return errorResponse(err.message, err.status, err.code, req);
    }
    console.error('[sync-external-delegates] internal error:', err);
    return errorResponse('External delegate sync failed', 500, 'INTERNAL_ERROR', req);
  }
});

