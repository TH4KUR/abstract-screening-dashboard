// Pure JS reconciliation utilities shared across Node CLI scripts, Edge Functions, and Vitest.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeSlugToken(raw) {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Pick first non-empty scalar string from candidate property names on a row object. */
export function pickField(row, candidates) {
  if (!row || typeof row !== 'object') return '';
  for (const key of candidates) {
    const val = row[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return '';
}

function tryParseJson(value) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed || (trimmed[0] !== '[' && trimmed[0] !== '{')) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

/**
 * Normalize an arbitrary KRITI row (webhook payload JSON, Supabase export row, or external Postgres table row)
 * into a standard IngestPayload-compatible object plus storage path hints for external bucket signing.
 */
export function normalizeKritiCandidateRow(raw, options = {}) {
  const rec = raw && typeof raw === 'object' ? raw : {};
  const participantObj =
    rec.participant && typeof rec.participant === 'object' && !Array.isArray(rec.participant)
      ? rec.participant
      : null;

  const externalRef =
    pickField(rec, ['external_ref', 'submission_ref', 'ref', 'reference', 'code', 'id']) ||
    pickField(participantObj, ['ref']);
  const eventKey = pickField(rec, [
    'event_key',
    'event_slug',
    'slug',
    'event',
    'event_name',
    'category',
  ]);
  const roundRaw = pickField(rec, ['round', 'submission_round']).toLowerCase();
  const round = roundRaw === 'finals' ? 'finals' : 'prelims';
  const actionRaw = pickField(rec, ['action', 'status']).toLowerCase();
  const action = actionRaw === 'withdrawn' || actionRaw === 'archived' ? 'withdrawn' : 'submitted';

  const submittedRaw =
    pickField(rec, ['submitted_at', 'created_at', 'updated_at']) || new Date().toISOString();
  const parsedDate = new Date(submittedRaw);
  const submittedAt = Number.isNaN(parsedDate.getTime())
    ? new Date().toISOString()
    : parsedDate.toISOString();

  const participantEmail = (
    pickField(participantObj, ['email']) ||
    pickField(rec, ['participant_email', 'email', 'user_email', 'delegate_email', 'author_email'])
  ).toLowerCase();
  const participantName =
    pickField(participantObj, ['name', 'full_name']) ||
    pickField(rec, ['participant_name', 'full_name', 'delegate_name', 'name', 'author_name']) ||
    (participantEmail ? participantEmail.split('@')[0] : '');
  const participantCollege =
    pickField(participantObj, ['college', 'institution']) ||
    pickField(rec, ['college', 'institution', 'participant_college', 'medical_college']);

  const title = pickField(rec, ['title', 'abstract_title', 'submission_title', 'topic']);

  const parsedTeam = tryParseJson(rec.team);
  const team =
    parsedTeam && typeof parsedTeam === 'object' && !Array.isArray(parsedTeam)
      ? {
          ref: pickField(parsedTeam, ['ref', 'id', 'team_id']),
          name: pickField(parsedTeam, ['name', 'team_name']),
          role: pickField(parsedTeam, ['role', 'team_role']) === 'captain' ? 'captain' : 'member',
          members: Array.isArray(parsedTeam.members)
            ? parsedTeam.members
                .filter((m) => m && typeof m === 'object' && EMAIL_RE.test(String(m.email ?? '').trim()))
                .map((m) => ({
                  name: String(m.name ?? m.full_name ?? '').trim() || String(m.email).split('@')[0],
                  email: String(m.email).trim().toLowerCase(),
                }))
            : [],
        }
      : pickField(rec, ['team_id', 'team_name'])
        ? {
            ref: pickField(rec, ['team_id']),
            name: pickField(rec, ['team_name']),
            role: pickField(rec, ['team_role']) === 'captain' ? 'captain' : 'member',
            members: [],
          }
        : null;

  const rawTexts = tryParseJson(rec.texts);
  const texts = Array.isArray(rawTexts)
    ? rawTexts
        .filter((t) => t && typeof t === 'object' && String(t.text ?? '').trim())
        .map((t) => ({
          key: String(t.key ?? 'abstract').trim(),
          label: String(t.label ?? 'Abstract').trim(),
          text: String(t.text ?? '').trim(),
        }))
    : pickField(rec, ['abstract_text', 'abstract', 'text', 'body', 'content'])
      ? [
          {
            key: 'abstract',
            label: 'Abstract',
            text: pickField(rec, ['abstract_text', 'abstract', 'text', 'body', 'content']),
          },
        ]
      : [];

  const files = [];
  const storageObjectRefs = [];
  const rawFiles = tryParseJson(rec.files);

  if (Array.isArray(rawFiles)) {
    for (const f of rawFiles) {
      if (!f || typeof f !== 'object') continue;
      const itemKey = String(f.item_key ?? f.slot ?? f.key ?? 'primary').trim() || 'primary';
      const filename = String(f.filename ?? f.original_filename ?? f.name ?? `${itemKey}.pdf`).trim();
      const mime = String(f.mime ?? f.mime_type ?? 'application/octet-stream').trim();
      const bytes = Number(f.bytes ?? f.file_size_bytes ?? f.size ?? 1024) || 1024;
      const sha256 = String(f.sha256 ?? '').trim().toLowerCase();
      const driveId = String(f.drive_file_id ?? '').trim();
      const url = String(f.url ?? '').trim();
      const storagePath = String(f.storage_path ?? f.object_path ?? f.path ?? '').trim();

      if (driveId) {
        files.push({ item_key: itemKey, filename, mime, bytes, sha256, drive_file_id: driveId });
      } else if (/^https:\/\//i.test(url)) {
        files.push({ item_key: itemKey, filename, mime, bytes, sha256, url });
      } else if (storagePath) {
        storageObjectRefs.push({
          item_key: itemKey,
          filename,
          mime,
          bytes,
          sha256,
          bucket: String(f.bucket ?? options.defaultBucket ?? 'submissions'),
          storage_path: storagePath,
        });
      }
    }
  } else {
    const columnPairs = [
      { key: 'primary', cols: ['file_url', 'document_url', 'poster_url', 'paper_url', 'url'] },
      { key: 'video', cols: ['video_drive_file_id', 'drive_file_id'] },
      { key: 'attestation', cols: ['attestation_url', 'attestation_file_url'] },
    ];
    for (const group of columnPairs) {
      const val = pickField(rec, group.cols);
      if (!val) continue;
      if (group.cols[0].includes('drive_file_id') && !val.startsWith('http')) {
        files.push({
          item_key: group.key,
          filename: pickField(rec, ['video_filename', 'filename']) || `${group.key}.mp4`,
          mime: 'video/mp4',
          bytes: Number(rec.video_bytes ?? rec.bytes ?? 1024) || 1024,
          sha256: '',
          drive_file_id: val,
        });
      } else if (/^https:\/\//i.test(val)) {
        const defaultName =
          group.key === 'attestation'
            ? pickField(rec, ['attestation_filename']) || 'attestation.pdf'
            : pickField(rec, ['filename', 'original_filename']) || `${group.key}.pdf`;
        files.push({
          item_key: group.key,
          filename: defaultName,
          mime: 'application/octet-stream',
          bytes: Number(rec.bytes ?? rec.file_size_bytes ?? 1024) || 1024,
          sha256: '',
          url: val,
        });
      }
    }

    const pathPairs = [
      { key: 'primary', pathCols: ['file_path', 'storage_path', 'poster_path', 'paper_path', 'abstract_path'], nameCols: ['filename', 'original_filename'] },
      { key: 'attestation', pathCols: ['attestation_path', 'attestation_storage_path'], nameCols: ['attestation_filename'] },
    ];
    for (const group of pathPairs) {
      const sp = pickField(rec, group.pathCols);
      if (!sp) continue;
      const fname = pickField(rec, group.nameCols) || sp.split('/').pop() || `${group.key}.pdf`;
      storageObjectRefs.push({
        item_key: group.key,
        filename: fname,
        mime: 'application/octet-stream',
        bytes: 1024,
        sha256: '',
        bucket: options.defaultBucket ?? 'submissions',
        storage_path: sp,
      });
    }
  }

  return {
    externalRef,
    eventKey,
    round,
    action,
    submittedAt,
    title,
    participant: {
      name: participantName,
      email: participantEmail,
      ...(participantCollege ? { college: participantCollege } : {}),
    },
    team,
    texts,
    files,
    storageObjectRefs,
    isValidCandidate:
      Boolean(externalRef) &&
      Boolean(eventKey) &&
      EMAIL_RE.test(participantEmail) &&
      (action === 'withdrawn' || files.length > 0 || storageObjectRefs.length > 0 || texts.length > 0),
  };
}

/**
 * Diff normalized KRITI submission records against Central Dashboard's existing submissions & events.
 */
export function diffKritiSubmissionsAgainstCentral(kritiRows, centralSubmissions, events) {
  const eventByNormSlug = new Map();
  for (const ev of events ?? []) {
    if (ev.slug) eventByNormSlug.set(normalizeSlugToken(ev.slug), ev);
    if (ev.name) eventByNormSlug.set(normalizeSlugToken(ev.name), ev);
  }

  const subByExternalRef = new Map();
  const subByParticipantRound = new Map();
  for (const s of centralSubmissions ?? []) {
    if (s.external_ref) {
      subByExternalRef.set(String(s.external_ref).trim(), s);
    }
    const email = String(s.participant_email ?? '').trim().toLowerCase();
    if (s.event_id && email) {
      subByParticipantRound.set(`${s.event_id}::${email}::${s.submission_round ?? 'prelims'}`, s);
    }
  }

  return (kritiRows ?? []).map((row) => {
    const matchedEvent = eventByNormSlug.get(normalizeSlugToken(row.eventKey)) ?? null;
    const byRef = row.externalRef ? subByExternalRef.get(row.externalRef) : null;
    const byParticipant =
      matchedEvent && row.participant?.email
        ? subByParticipantRound.get(
            `${matchedEvent.id}::${row.participant.email}::${row.round ?? 'prelims'}`,
          )
        : null;
    const matched = byRef ?? byParticipant ?? null;

    const expectedFileCount = (row.files?.length ?? 0) + (row.storageObjectRefs?.length ?? 0);
    const existingFileCount = Number(matched?.current_file_count ?? 0);

    let status = 'missing';
    if (!row.isValidCandidate) {
      status = 'invalid_source_row';
    } else if (!matchedEvent) {
      status = 'event_unmatched';
    } else if (matched) {
      if (matched.status === 'uploading') {
        status = 'stuck_uploading';
      } else if (expectedFileCount > existingFileCount) {
        status = 'partial_missing_extras';
      } else {
        status = 'synced';
      }
    }

    return {
      candidate: row,
      matchedEvent: matchedEvent ? { id: matchedEvent.id, name: matchedEvent.name, slug: matchedEvent.slug } : null,
      matchedSubmission: matched
        ? {
            id: matched.id,
            status: matched.status,
            blind_code: matched.blind_code ?? null,
            current_file_count: existingFileCount,
          }
        : null,
      status,
    };
  });
}

/** Find scanned files under KRITI_DRIVE_FOLDER_ID that are not yet tracked in Central Dashboard. */
export function filterUntrackedDriveFiles(scannedFiles, trackedObjectIds) {
  const trackedSet = new Set(Array.from(trackedObjectIds ?? []).filter(Boolean));
  return (scannedFiles ?? []).filter((f) => f && f.id && !trackedSet.has(f.id));
}

