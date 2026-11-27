import { SupabaseClient } from 'npm:@supabase/supabase-js@2.49.1';

export interface SyncDelegateRowInput {
  fullName: string;
  email: string;
  eventNames: string[];
  phone?: string;
  college?: string;
  department?: string;
}

export interface SyncDelegateResult {
  profilesUpserted: number;
  registrationsActivated: number;
  registrationsRemoved: number;
  invalidRows: Array<{ rowNumber: number; email: string; reason: string }>;
}

const CHUNK_SIZE = 200;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function syncDelegatesBatch(params: {
  adminClient: SupabaseClient;
  actorProfileId: string;
  mode: 'append_update' | 'synchronise';
  syncEventIds?: string[];
  rows: SyncDelegateRowInput[];
  auditAction: string;
  extraMetadata?: Record<string, unknown>;
}): Promise<SyncDelegateResult> {
  const { adminClient, actorProfileId, mode, syncEventIds, rows, auditAction, extraMetadata } =
    params;

  const { data: allEvents, error: eventsErr } = await adminClient
    .from('events')
    .select('id, name, slug');
  if (eventsErr) throw new Error(eventsErr.message);

  const eventByName = new Map<string, { id: string; name: string }>();
  for (const ev of allEvents ?? []) {
    if (ev.slug) {
      eventByName.set(ev.slug.trim().toLowerCase(), { id: ev.id, name: ev.name });
    }
  }
  for (const ev of allEvents ?? []) {
    eventByName.set(ev.name.trim().toLowerCase(), { id: ev.id, name: ev.name });
  }

  const seenEmails = new Map<string, SyncDelegateRowInput>();
  const invalidRows: Array<{ rowNumber: number; email: string; reason: string }> = [];

  rows.forEach((raw, idx) => {
    const normalizedEmail = (raw.email ?? '').trim().toLowerCase();
    const fullName = (raw.fullName ?? '').trim();
    if (!fullName) {
      invalidRows.push({
        rowNumber: idx + 1,
        email: normalizedEmail,
        reason: 'Missing Delegate Name',
      });
      return;
    }
    if (!EMAIL_REGEX.test(normalizedEmail)) {
      invalidRows.push({
        rowNumber: idx + 1,
        email: normalizedEmail,
        reason: 'Invalid email address',
      });
      return;
    }
    const eventList = (raw.eventNames ?? []).map((n) => n.trim()).filter(Boolean);
    if (eventList.length === 0) {
      invalidRows.push({
        rowNumber: idx + 1,
        email: normalizedEmail,
        reason: 'No events specified',
      });
      return;
    }
    const unknownEvents = eventList.filter((n) => !eventByName.has(n.toLowerCase()));
    if (unknownEvents.length > 0) {
      invalidRows.push({
        rowNumber: idx + 1,
        email: normalizedEmail,
        reason: `Unknown event(s): ${unknownEvents.join(', ')}`,
      });
      return;
    }

    if (seenEmails.has(normalizedEmail)) {
      const prev = seenEmails.get(normalizedEmail)!;
      seenEmails.set(normalizedEmail, {
        ...prev,
        eventNames: Array.from(new Set([...prev.eventNames, ...eventList])),
        phone: prev.phone || raw.phone?.trim() || undefined,
        college: prev.college || raw.college?.trim() || undefined,
        department: prev.department || raw.department?.trim() || undefined,
      });
    } else {
      seenEmails.set(normalizedEmail, {
        fullName,
        email: normalizedEmail,
        eventNames: eventList,
        phone: raw.phone?.trim() || undefined,
        college: raw.college?.trim() || undefined,
        department: raw.department?.trim() || undefined,
      });
    }
  });

  let profilesUpserted = 0;
  let registrationsActivated = 0;
  let registrationsRemoved = 0;
  const touchedEventIds = new Set<string>(syncEventIds ?? []);
  const desiredPairs = new Set<string>();

  const allRows = Array.from(seenEmails.values());
  const existingByEmail = new Map<
    string,
    { id: string; phone: string | null; college: string | null; department: string | null }
  >();

  for (let i = 0; i < allRows.length; i += CHUNK_SIZE) {
    const emailsChunk = allRows.slice(i, i + CHUNK_SIZE).map((r) => r.email);
    const { data: existingRows, error: fetchProfErr } = await adminClient
      .from('profiles')
      .select('id, email, phone, college, department')
      .in('email', emailsChunk);
    if (fetchProfErr) throw new Error(fetchProfErr.message);

    for (const ep of existingRows ?? []) {
      existingByEmail.set(String(ep.email).toLowerCase(), {
        id: ep.id,
        phone: ep.phone,
        college: ep.college,
        department: ep.department,
      });
    }
  }

  const profilePayloads = allRows.map((row) => {
    const prev = existingByEmail.get(row.email);
    return {
      email: row.email,
      full_name: row.fullName,
      phone: row.phone ?? prev?.phone ?? null,
      college: row.college ?? prev?.college ?? null,
      department: row.department ?? prev?.department ?? null,
      is_active: true,
    };
  });

  const profileIdByEmail = new Map<string, string>();
  for (let i = 0; i < profilePayloads.length; i += CHUNK_SIZE) {
    const chunk = profilePayloads.slice(i, i + CHUNK_SIZE);
    const { data: upsertedRows, error: upProfErr } = await adminClient
      .from('profiles')
      .upsert(chunk, { onConflict: 'email' })
      .select('id, email');
    if (upProfErr) throw new Error(upProfErr.message);

    for (const p of upsertedRows ?? []) {
      profileIdByEmail.set(String(p.email).toLowerCase(), p.id);
    }
    profilesUpserted += (upsertedRows ?? []).length;
  }

  const registrationPayloads: Array<{
    event_id: string;
    profile_id: string;
    registration_source: 'import';
    status: 'active';
  }> = [];

  for (const row of allRows) {
    const profileId = profileIdByEmail.get(row.email);
    if (!profileId) continue;

    const uniqueEventIdsForRow = new Set<string>();
    for (const evName of row.eventNames) {
      const ev = eventByName.get(evName.trim().toLowerCase());
      if (ev) uniqueEventIdsForRow.add(ev.id);
    }

    for (const evId of uniqueEventIdsForRow) {
      touchedEventIds.add(evId);
      desiredPairs.add(`${evId}:${profileId}`);
      registrationPayloads.push({
        event_id: evId,
        profile_id: profileId,
        registration_source: 'import',
        status: 'active',
      });
    }
  }

  for (let i = 0; i < registrationPayloads.length; i += CHUNK_SIZE) {
    const regChunk = registrationPayloads.slice(i, i + CHUNK_SIZE);
    const { error: regErr } = await adminClient
      .from('event_registrations')
      .upsert(regChunk, { onConflict: 'event_id,profile_id' });
    if (regErr) throw new Error(regErr.message);
    registrationsActivated += regChunk.length;
  }

  if (mode === 'synchronise' && touchedEventIds.size > 0) {
    const eventIdsArr = Array.from(touchedEventIds);
    const { data: existingRegs } = await adminClient
      .from('event_registrations')
      .select('id, event_id, profile_id, status')
      .in('event_id', eventIdsArr)
      .eq('status', 'active');

    const toRemoveIds: string[] = [];
    for (const reg of existingRegs ?? []) {
      if (!desiredPairs.has(`${reg.event_id}:${reg.profile_id}`)) {
        toRemoveIds.push(reg.id);
      }
    }

    for (let i = 0; i < toRemoveIds.length; i += CHUNK_SIZE) {
      const remChunk = toRemoveIds.slice(i, i + CHUNK_SIZE);
      const { error: remErr } = await adminClient
        .from('event_registrations')
        .update({ status: 'removed' })
        .in('id', remChunk);
      if (remErr) throw new Error(remErr.message);
      registrationsRemoved += remChunk.length;
    }
  }

  await adminClient.from('audit_logs').insert({
    actor_profile_id: actorProfileId,
    action: auditAction,
    entity_type: 'event_registrations',
    metadata: {
      profilesUpserted,
      registrationsActivated,
      registrationsRemoved,
      invalidCount: invalidRows.length,
      ...(extraMetadata ?? {}),
    },
  });

  return {
    profilesUpserted,
    registrationsActivated,
    registrationsRemoved,
    invalidRows,
  };
}

