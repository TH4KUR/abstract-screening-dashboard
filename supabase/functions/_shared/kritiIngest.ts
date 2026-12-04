// The KRITI bridge payload, validated and turned into the shapes this project stores. Deno-free so Vitest covers it;
// the Edge Functions are thin around these pure functions.
//
// The contract lives in docs/kriti-integration.md and is pinned by tests on both sides.

export class KritiHttpError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 400, code = 'BAD_PAYLOAD') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface IngestFile {
  item_key: string;
  filename: string;
  mime: string;
  bytes: number;
  sha256: string;
  url: string;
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
const str = (v: unknown, max = 300): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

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

  const files = list(raw.files)
    .filter(isObj)
    .map((f) => ({
      item_key: str(f.item_key, 40),
      filename: str(f.filename, 200),
      mime: str(f.mime, 120),
      bytes: Number(f.bytes),
      sha256: str(f.sha256, 64).toLowerCase(),
      url: str(f.url, 2000),
    }))
    .filter((f) => f.item_key && f.filename && Number.isFinite(f.bytes) && f.bytes > 0 && /^https:\/\//i.test(f.url));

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
