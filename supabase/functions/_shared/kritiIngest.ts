// The KRITI bridge payload, validated and turned into the shapes this project stores. Deno-free so Vitest covers it;
// the Edge Functions are thin around these pure functions.
//
// The contract lives in docs/kriti-integration.md and is pinned by tests on both sides.

import {
  DEFAULT_VIDEO_EXTENSIONS,
  resolveDriveItemSpec,
} from './fileMagic.ts';
import {
  humanizeExtraSlotHeading,
  normalizeExtraSlotId,
} from './extraSlotConfig.ts';

export class KritiHttpError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 400, code = 'BAD_PAYLOAD') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * One file. A file KRITI keeps in its bucket comes as a short-lived https `url`; a video KRITI keeps on Drive comes as a
 * `drive_file_id` instead (KRITI's Drive is this project's Node A account), and is copied inside Drive, never downloaded.
 */
export interface IngestFile {
  item_key: string;
  filename: string;
  mime: string;
  bytes: number;
  sha256: string;
  url?: string;
  drive_file_id?: string;
}

export interface IngestText {
  key: string;
  label: string;
  text: string;
}

export interface IngestPayload {
  external_ref: string;
  external_source: string;
  event_key: string;
  round: 'prelims' | 'finals';
  action: 'submitted' | 'withdrawn';
  submitted_at: string;
  title: string;
  participant: { name: string; email: string; college?: string; ref?: string };
  team: { ref: string; name: string; role: 'captain' | 'member'; members: { name: string; email: string }[] } | null;
  texts: IngestText[];
  files: IngestFile[];
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DRIVE_ID = /^[a-zA-Z0-9_-]{5,128}$/;
const str = (v: unknown, max = 300): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Extract a Google Drive file ID if a webhook passes a Drive URL inside files[].url. */
export function extractDriveFileIdFromUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (!/^(drive|docs)\.google\.com$/i.test(parsed.hostname)) return null;
    const pathMatch = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]{5,128})/);
    if (pathMatch && DRIVE_ID.test(pathMatch[1])) return pathMatch[1];
    const queryId = parsed.searchParams.get('id');
    if (queryId && DRIVE_ID.test(queryId)) return queryId;
    return null;
  } catch {
    return null;
  }
}

/** Block private/loopback hosts and apply optional comma-separated KRITI_ALLOWED_FILE_HOSTS allowlist. */
export function assertSafeExternalFileUrl(rawUrl: string, allowlistRaw = ''): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new KritiHttpError('Invalid file URL', 400, 'FILE_UNAVAILABLE');
  }
  if (parsed.protocol !== 'https:') {
    throw new KritiHttpError('Only HTTPS file URLs are accepted', 400, 'FILE_UNAVAILABLE');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '[::1]' ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new KritiHttpError('Refused non-public file URL host', 400, 'FILE_UNAVAILABLE');
  }
  const allowHosts = allowlistRaw
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (
    allowHosts.length > 0 &&
    !allowHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
  ) {
    throw new KritiHttpError(`Host ${host} is not in KRITI_ALLOWED_FILE_HOSTS`, 400, 'FILE_UNAVAILABLE');
  }
  return parsed;
}

/** Validate and normalise a bridge payload. Anything wrong is a KritiHttpError with BAD_PAYLOAD. */
export function parseIngestPayload(raw: unknown): IngestPayload {
  if (!isObj(raw)) throw new KritiHttpError('The body must be a JSON object', 400, 'BAD_PAYLOAD');
  const external_ref = str(raw.external_ref, 64);
  if (!external_ref) throw new KritiHttpError('external_ref is required', 400, 'BAD_PAYLOAD');
  const event_key = str(raw.event_key, 120);
  if (!event_key) throw new KritiHttpError('event_key is required', 400, 'BAD_PAYLOAD');
  const action = raw.action === 'withdrawn' ? 'withdrawn' : raw.action === 'submitted' ? 'submitted' : null;
  if (!action) throw new KritiHttpError("action must be 'submitted' or 'withdrawn'", 400, 'BAD_PAYLOAD');
  const round = raw.round === undefined ? 'prelims' : raw.round === 'finals' ? 'finals' : raw.round === 'prelims' ? 'prelims' : null;
  if (!round) throw new KritiHttpError("round must be 'prelims' or 'finals'", 400, 'BAD_PAYLOAD');
  const submitted = new Date(str(raw.submitted_at, 40));
  if (Number.isNaN(submitted.getTime())) throw new KritiHttpError('submitted_at must be an ISO date', 400, 'BAD_PAYLOAD');

  const participant = isObj(raw.participant) ? raw.participant : {};
  const email = str(participant.email, 200).toLowerCase();
  if (!EMAIL.test(email)) throw new KritiHttpError('participant.email is required and must be valid', 400, 'BAD_PAYLOAD');
  const name = str(participant.name, 120);
  if (!name) throw new KritiHttpError('participant.name is required', 400, 'BAD_PAYLOAD');

  const teamRaw = isObj(raw.team) ? raw.team : null;
  const team = teamRaw
    ? {
        ref: str(teamRaw.ref, 40),
        name: str(teamRaw.name, 120),
        role: teamRaw.role === 'captain' ? ('captain' as const) : ('member' as const),
        members: list(teamRaw.members)
          .filter(isObj)
          .map((m) => ({ name: str(m.name, 120), email: str(m.email, 200).toLowerCase() }))
          .filter((m) => m.name && EMAIL.test(m.email)),
      }
    : null;

  const texts = list(raw.texts)
    .filter(isObj)
    .map((t) => ({ key: str(t.key, 40), label: str(t.label, 60), text: str(t.text, 20000) }))
    .filter((t) => t.key && t.text);

  const files: IngestFile[] = list(raw.files)
    .filter(isObj)
    .map((f): IngestFile => {
      const common = {
        item_key: str(f.item_key, 40),
        filename: str(f.filename, 200),
        mime: str(f.mime, 120),
        bytes: Number(f.bytes),
        sha256: str(f.sha256, 64).toLowerCase(),
      };
      const driveId = str(f.drive_file_id, 128);
      if (driveId) return { ...common, drive_file_id: DRIVE_ID.test(driveId) ? driveId : '' };
      const rawUrl = str(f.url, 2000);
      const extractedDriveId = rawUrl ? extractDriveFileIdFromUrl(rawUrl) : null;
      if (extractedDriveId) {
        return { ...common, drive_file_id: extractedDriveId };
      }
      return { ...common, url: rawUrl };
    })
    .filter(
      (f) =>
        f.item_key &&
        f.filename &&
        Number.isFinite(f.bytes) &&
        f.bytes > 0 &&
        (f.drive_file_id !== undefined ? Boolean(f.drive_file_id) : /^https:\/\//i.test(f.url ?? '')),
    );

  return {
    external_ref,
    external_source: str(raw.external_source, 40) || 'kriti',
    event_key,
    round,
    action,
    submitted_at: submitted.toISOString(),
    title: str(raw.title, 300),
    participant: { name, email, ...(str(participant.college, 200) ? { college: str(participant.college, 200) } : {}), ...(str(participant.ref, 40) ? { ref: str(participant.ref, 40) } : {}) },
    team,
    texts,
    files,
  };
}

/** Whether a payload carries any Drive-hosted file (those must be stored on the Node A account that holds them). */
export const usesKritiDrive = (payload: Pick<IngestPayload, 'files'>): boolean =>
  (payload.files ?? []).some((f) => Boolean(f.drive_file_id));

/**
 * The checks for a Drive video before it is copied, from Drive's own metadata (there are no bytes to read):
 * - it must sit in a KRITI upload folder, i.e. its folder's parent is KRITI_DRIVE_FOLDER_ID. Node A also holds this
 *   project's stored submissions, so an id alone must never be enough to copy one of those;
 * - not trashed, within the event's video limit, the same size KRITI recorded, and a video format the event accepts.
 * Returns the canonical mime; throws a KritiHttpError otherwise.
 */
export function checkKritiDriveSource(input: {
  file: Pick<IngestFile, 'filename' | 'mime' | 'bytes'>;
  meta: { id: string; mimeType: string; size: number; parents: string[]; trashed: boolean };
  parentParents: string[];
  ancestorIds?: string[];
  kritiRootFolderId: string;
  acceptedExtensions: string[];
  maxBytes: number;
}): { mimeType: string } {
  const { file, meta, parentParents, ancestorIds, kritiRootFolderId, acceptedExtensions, maxBytes } = input;
  if (!kritiRootFolderId) {
    throw new KritiHttpError('Drive files are not enabled on this dashboard yet', 503, 'DRIVE_NOT_CONFIGURED');
  }
  const hasRootInChain =
    Array.isArray(ancestorIds) && ancestorIds.length > 0
      ? ancestorIds.includes(kritiRootFolderId) || (parentParents ?? []).includes(kritiRootFolderId)
      : (parentParents ?? []).includes(kritiRootFolderId);
  if (!hasRootInChain) {
    throw new KritiHttpError(`${file.filename} is not in a KRITI upload folder`, 400, 'DRIVE_SOURCE_REFUSED');
  }
  if (meta.trashed) throw new KritiHttpError(`${file.filename} is no longer available`, 400, 'FILE_UNAVAILABLE');
  if (meta.size > maxBytes) {
    throw new KritiHttpError(`${file.filename} exceeds this event's file size limit`, 400, 'FILE_TOO_LARGE');
  }
  if (file.bytes && meta.size !== file.bytes) {
    throw new KritiHttpError(`${file.filename} changed after it was sent`, 400, 'CHECKSUM_MISMATCH');
  }
  try {
    return { mimeType: resolveDriveItemSpec(file.filename, meta.mimeType, acceptedExtensions).mimeType };
  } catch (err) {
    throw new KritiHttpError(err instanceof Error ? err.message : 'File format not accepted', 400, 'FILE_TYPE_REFUSED');
  }
}

const PRIMARY_DELIVERABLE_KEYS = new Set([
  'primary',
  'main',
  'abstract',
  'paper',
  'poster',
  'infographic',
  'presentation',
  'slides',
  'video',
  'debate_video',
  'manuscript',
  'submission',
  'file',
]);

const SECONDARY_SUPPORT_PATTERN =
  /(\battestation\b|\bconsent\b|\bdeclaration\b|\bnoc\b|\bbonafide\b|\bid[_ -]?card\b|\bidentity\b|\breceipt\b|\bpayment\b|\bcertificate\b|\bundertaking\b|\baffidavit\b|\bextra\b|\badditional\b|\bsupporting\b|\bannexure\b|\bappendix\b)/i;

/** Pick primary deliverable over attestation/supporting docs and generate unique extra slot IDs. */
export function splitKritiFiles(files: IngestFile[]): {
  primary: IngestFile | null;
  extras: Array<{ file: IngestFile; slotId: string; heading: string }>;
} {
  if (!files || files.length === 0) return { primary: null, extras: [] };

  let bestIndex = 0;
  let bestScore = 99;

  files.forEach((f, idx) => {
    const key = normalizeExtraSlotId(f.item_key);
    const spaced = key.replace(/[_-]+/g, ' ');
    let score = 1;
    if (PRIMARY_DELIVERABLE_KEYS.has(key)) score = 0;
    else if (SECONDARY_SUPPORT_PATTERN.test(spaced)) score = 2;
    if (score < bestScore) {
      bestScore = score;
      bestIndex = idx;
    }
  });

  const primary = files[bestIndex];
  const usedSlotIds = new Map<string, number>();
  const extras: Array<{ file: IngestFile; slotId: string; heading: string }> = [];

  files.forEach((file, idx) => {
    if (idx === bestIndex) return;
    const baseKey = normalizeExtraSlotId(file.item_key);
    const prevCount = usedSlotIds.get(baseKey) ?? 0;
    usedSlotIds.set(baseKey, prevCount + 1);
    const slotId = prevCount === 0 ? baseKey : `${baseKey}_${prevCount + 1}`;
    const baseHeading = humanizeExtraSlotHeading(file.item_key);
    const heading = prevCount === 0 ? baseHeading : `${baseHeading} (${prevCount + 1})`;
    extras.push({ file, slotId, heading });
  });

  return { primary, extras };
}

/** Resolve round-aware extensions and byte limits cleanly for Prelims vs Finals and Video events. */
export function resolveKritiRoundLimits(
  event: Record<string, unknown>,
  round: 'prelims' | 'finals',
): {
  submissionType: string;
  acceptedExtensions: string[];
  maxFileBytes: number;
  videoAcceptedExtensions: string[];
  maxVideoBytes: number;
} {
  const isFinals = round === 'finals';
  const submissionType = String(
    (isFinals && event.finals_submission_type ? event.finals_submission_type : event.submission_type) ??
      'document_upload',
  );
  const isVideoType = submissionType === 'video_file' || submissionType === 'video_link';
  const rawExts = isFinals
    ? Array.isArray(event.finals_accepted_extensions) && event.finals_accepted_extensions.length > 0
      ? event.finals_accepted_extensions
      : isVideoType
        ? DEFAULT_VIDEO_EXTENSIONS
        : Array.isArray(event.accepted_extensions)
          ? event.accepted_extensions
          : []
    : Array.isArray(event.accepted_extensions)
      ? event.accepted_extensions
      : [];
  const cleanedExts = rawExts.map((e) => String(e).trim().toLowerCase()).filter(Boolean);
  const fallbackExts = isVideoType ? [...DEFAULT_VIDEO_EXTENSIONS] : ['.pdf', '.doc', '.docx', '.ppt', '.pptx', '.jpg', '.jpeg', '.png'];

  const acceptedExtensions = cleanedExts.length > 0 ? cleanedExts : fallbackExts;
  const maxFileBytes = Number(
    (isFinals && event.finals_max_file_size_bytes
      ? event.finals_max_file_size_bytes
      : event.max_file_size_bytes) ?? 10 * 1024 * 1024,
  );
  const videoAcceptedExtensions = cleanedExts.length > 0 ? cleanedExts : [...DEFAULT_VIDEO_EXTENSIONS];
  const maxVideoBytes = Number(
    (isFinals && event.finals_video_max_file_size_bytes
      ? event.finals_video_max_file_size_bytes
      : event.video_max_file_size_bytes) ?? 100 * 1024 * 1024,
  );

  return {
    submissionType,
    acceptedExtensions,
    maxFileBytes,
    videoAcceptedExtensions,
    maxVideoBytes,
  };
}

/** The reader's paragraph blocks: the label, then the answer split on blank lines. */
export function structuredContentFor(texts: IngestText[]): { blocks: { type: 'paragraph'; index: number; text: string }[] } {
  const blocks: { type: 'paragraph'; index: number; text: string }[] = [];
  for (const t of texts ?? []) {
    if (t.label) blocks.push({ type: 'paragraph', index: blocks.length, text: t.label });
    for (const para of String(t.text ?? '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)) {
      blocks.push({ type: 'paragraph', index: blocks.length, text: para });
    }
  }
  return { blocks };
}

/** The submission's title, falling back to the blind code (never a blank title). */
export function titleFor(payload: Pick<IngestPayload, 'title'>, blindCode = ''): string {
  const t = String(payload.title ?? '').trim();
  if (t) return t.slice(0, 300);
  return blindCode ? `Submission ${blindCode}` : 'Untitled submission';
}

/** Whether a resend may replace an existing submission's files: only before judging starts, or after an archive. */
export const canReplaceSubmission = (status: string): boolean => status === 'final' || status === 'archived';

/** Shortlist truth: is_finalist && finalist_published. evaluation_completed alone never means shortlisted. */
export function exportStatusFor(input: {
  isFinalist: boolean;
  publishedAt: string | null;
  submissionStatus: string;
  round: string;
}): 'shortlisted' | 'not_selected' | 'under_review' {
  if (!input.publishedAt) return 'under_review';
  if (input.isFinalist) return 'shortlisted';
  if (input.round === 'prelims' && ['final', 'under_evaluation', 'evaluation_completed'].includes(input.submissionStatus)) {
    return 'not_selected';
  }
  return 'under_review';
}
