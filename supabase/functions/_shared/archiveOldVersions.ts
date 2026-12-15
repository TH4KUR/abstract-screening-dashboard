import { formatDelegateCollegeStem, sanitizeStorageSegment } from './filename.ts';
import { GoogleDriveStorageProvider } from './storage/GoogleDriveStorageProvider.ts';
import { StorageNodeRecord, StorageProvider } from './storage/StorageProvider.ts';

interface AdminQueryLike {
  from: (table: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    select: (cols: string) => any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    update: (patch: Record<string, unknown>) => any;
  };
}

export async function collectSiblingSubmissionNames(
  adminClient: unknown,
  eventId: string,
  submissionRound: string,
  excludeSubmissionId?: string | null,
): Promise<string[]> {
  const db = adminClient as AdminQueryLike;
  let query = db
    .from('submissions')
    .select('id, title, participant:profiles!submissions_participant_id_fkey(full_name, college)')
    .eq('event_id', eventId)
    .eq('submission_round', submissionRound);

  if (excludeSubmissionId) {
    query = query.neq('id', excludeSubmissionId);
  }

  const { data } = await query;
  const names: string[] = [];
  for (const row of (data ?? []) as Array<{
    title?: string;
    participant?:
      | { full_name?: string; college?: string }
      | Array<{ full_name?: string; college?: string }>;
  }>) {
    if (row.title) names.push(row.title);
    const p = Array.isArray(row.participant) ? row.participant[0] : row.participant;
    const stem = formatDelegateCollegeStem(p?.full_name, p?.college);
    if (stem) names.push(stem);
  }
  return names;
}

export interface ArchiveSweepSummary {
  archivedCount: number;
  skippedCount: number;
  warnings: string[];
}

interface ArchivableFileRow {
  id: string;
  submission_id: string;
  storage_node_id: string | null;
  storage_provider: string;
  object_path_or_file_id: string | null;
  bucket_or_folder_id: string | null;
}

/**
 * Move superseded (`is_current = false`) Google Drive files for one submission into `<Event Folder>/archive/`
 * without altering their Drive file IDs, keeping only current/final files in the main event Drive folder.
 */
export async function archiveSupersededSubmissionFiles(params: {
  adminClient: unknown;
  submissionId: string;
  event: { slug: string; name?: string | null };
  submissionRound: string;
  keepFileIds?: string[];
  providerOverride?: StorageProvider;
}): Promise<ArchiveSweepSummary> {
  const db = params.adminClient as AdminQueryLike;
  const { data: rows, error } = await db
    .from('submission_files')
    .select('id, submission_id, storage_node_id, storage_provider, object_path_or_file_id, bucket_or_folder_id')
    .eq('submission_id', params.submissionId)
    .eq('is_current', false)
    .eq('storage_provider', 'google_drive');

  if (error) {
    return {
      archivedCount: 0,
      skippedCount: 0,
      warnings: [`Archive lookup failed: ${error.message}`],
    };
  }

  return await moveRowsToEventArchive({
    adminClient: params.adminClient,
    rows: (rows ?? []) as ArchivableFileRow[],
    eventBySubmissionId: new Map([
      [
        params.submissionId,
        {
          eventSlug: params.event.slug,
          eventFolderName: sanitizeStorageSegment(
            params.event.name || params.event.slug,
            params.event.slug,
          ),
          submissionRound: params.submissionRound,
        },
      ],
    ]),
    keepFileIds: new Set(params.keepFileIds ?? []),
    providerOverride: params.providerOverride,
  });
}

/**
 * Sweep all existing `is_current = false` Google Drive files across submissions into their event `archive/` subfolders.
 */
export async function sweepAllSupersededDriveFiles(
  adminClient: unknown,
  options: { eventId?: string } = {},
): Promise<ArchiveSweepSummary> {
  const db = adminClient as AdminQueryLike;
  const { data: rows, error: fileErr } = await db
    .from('submission_files')
    .select('id, submission_id, storage_node_id, storage_provider, object_path_or_file_id, bucket_or_folder_id')
    .eq('is_current', false)
    .eq('storage_provider', 'google_drive')
    .not('object_path_or_file_id', 'is', null);

  if (fileErr) {
    throw new Error(fileErr.message);
  }

  const candidateRows = (rows ?? []) as ArchivableFileRow[];
  if (candidateRows.length === 0) {
    return { archivedCount: 0, skippedCount: 0, warnings: [] };
  }

  const subIds = Array.from(new Set(candidateRows.map((r) => r.submission_id)));
  const { data: subs, error: subErr } = await db
    .from('submissions')
    .select('id, event_id, submission_round')
    .in('id', subIds);
  if (subErr) throw new Error(subErr.message);

  type SubLite = { id: string; event_id: string; submission_round: string | null };
  const filteredSubs = ((subs ?? []) as SubLite[]).filter(
    (s) => !options.eventId || s.event_id === options.eventId,
  );
  const eventIds = Array.from(new Set(filteredSubs.map((s) => s.event_id)));
  if (eventIds.length === 0) {
    return { archivedCount: 0, skippedCount: candidateRows.length, warnings: [] };
  }

  const { data: events, error: evErr } = await db
    .from('events')
    .select('id, slug, name')
    .in('id', eventIds);
  if (evErr) throw new Error(evErr.message);

  type EventLite = { id: string; slug: string; name: string | null };
  const eventMap = new Map(((events ?? []) as EventLite[]).map((e) => [e.id, e]));
  const eventBySubmissionId = new Map<
    string,
    { eventSlug: string; eventFolderName: string; submissionRound: string }
  >();

  for (const sub of filteredSubs) {
    const ev = eventMap.get(sub.event_id);
    if (!ev) continue;
    eventBySubmissionId.set(sub.id, {
      eventSlug: ev.slug,
      eventFolderName: sanitizeStorageSegment(ev.name || ev.slug, ev.slug),
      submissionRound: sub.submission_round ?? 'prelims',
    });
  }

  return await moveRowsToEventArchive({
    adminClient,
    rows: candidateRows,
    eventBySubmissionId,
    keepFileIds: new Set(),
  });
}

async function moveRowsToEventArchive(params: {
  adminClient: unknown;
  rows: ArchivableFileRow[];
  eventBySubmissionId: Map<
    string,
    { eventSlug: string; eventFolderName: string; submissionRound: string }
  >;
  keepFileIds: Set<string>;
  providerOverride?: StorageProvider;
}): Promise<ArchiveSweepSummary> {
  const db = params.adminClient as AdminQueryLike;
  let archivedCount = 0;
  let skippedCount = 0;
  const warnings: string[] = [];

  const eligible = params.rows.filter(
    (r) =>
      r.object_path_or_file_id &&
      !params.keepFileIds.has(r.object_path_or_file_id) &&
      params.eventBySubmissionId.has(r.submission_id),
  );
  if (eligible.length === 0) {
    return { archivedCount: 0, skippedCount: params.rows.length, warnings: [] };
  }

  const nodeIds = Array.from(
    new Set(eligible.map((r) => r.storage_node_id).filter((id): id is string => Boolean(id))),
  );
  const providerCache = new Map<string, StorageProvider>();
  if (!params.providerOverride && nodeIds.length > 0) {
    const { data: nodes } = await db
      .from('storage_nodes')
      .select(
        'id, node_key, provider_type, node_name, project_identifier, bucket_or_folder_id, status, priority, capacity_limit_bytes, used_storage_bytes, is_active',
      )
      .in('id', nodeIds);

    for (const node of (nodes ?? []) as StorageNodeRecord[]) {
      if (node.provider_type !== 'google_drive') continue;
      try {
        providerCache.set(node.id, new GoogleDriveStorageProvider(node));
      } catch (err) {
        warnings.push(
          `Could not open storage node ${node.node_key} for archival: ${
            err instanceof Error ? err.message : 'Unknown error'
          }`,
        );
      }
    }
  }

  for (const row of eligible) {
    const meta = params.eventBySubmissionId.get(row.submission_id)!;
    const provider =
      params.providerOverride ?? (row.storage_node_id ? providerCache.get(row.storage_node_id) : undefined);

    if (!provider?.archiveFileObject || !row.object_path_or_file_id) {
      skippedCount += 1;
      continue;
    }

    try {
      const { archiveFolderId } = await provider.archiveFileObject({
        fileId: row.object_path_or_file_id,
        previousParentId: row.bucket_or_folder_id,
        eventSlug: meta.eventSlug,
        eventFolderName: meta.eventFolderName,
        submissionRound: meta.submissionRound,
      });

      if (archiveFolderId && row.bucket_or_folder_id !== archiveFolderId) {
        await db
          .from('submission_files')
          .update({ bucket_or_folder_id: archiveFolderId })
          .eq('id', row.id);
      }
      archivedCount += 1;
    } catch (err) {
      warnings.push(
        `Archive move failed for file ${row.object_path_or_file_id}: ${
          err instanceof Error ? err.message : 'Unknown error'
        }`,
      );
      skippedCount += 1;
    }
  }

  return { archivedCount, skippedCount, warnings };
}
