export interface NormalizedKritiFile {
  item_key: string;
  filename: string;
  mime: string;
  bytes: number;
  sha256: string;
  url?: string;
  drive_file_id?: string;
}

export interface NormalizedKritiStorageRef {
  item_key: string;
  filename: string;
  mime: string;
  bytes: number;
  sha256: string;
  bucket: string;
  storage_path: string;
}

export interface NormalizedKritiCandidate {
  externalRef: string;
  eventKey: string;
  round: 'prelims' | 'finals';
  action: 'submitted' | 'withdrawn';
  submittedAt: string;
  title: string;
  participant: {
    name: string;
    email: string;
    college?: string;
  };
  team: {
    ref: string;
    name: string;
    role: 'captain' | 'member';
    members: Array<{ name: string; email: string }>;
  } | null;
  texts: Array<{ key: string; label: string; text: string }>;
  files: NormalizedKritiFile[];
  storageObjectRefs: NormalizedKritiStorageRef[];
  isValidCandidate: boolean;
}

export type ReconciliationDiffStatus =
  | 'synced'
  | 'missing'
  | 'partial_missing_extras'
  | 'stuck_uploading'
  | 'event_unmatched'
  | 'invalid_source_row';

export interface ReconciliationDiffItem {
  candidate: NormalizedKritiCandidate;
  matchedEvent: { id: string; name: string; slug: string } | null;
  matchedSubmission: {
    id: string;
    status: string;
    blind_code: string | null;
    current_file_count: number;
  } | null;
  status: ReconciliationDiffStatus;
}

export function normalizeSlugToken(raw: string): string;
export function pickField(row: Record<string, unknown> | null | undefined, candidates: string[]): string;
export function normalizeKritiCandidateRow(
  raw: Record<string, unknown>,
  options?: { defaultBucket?: string },
): NormalizedKritiCandidate;
export function diffKritiSubmissionsAgainstCentral(
  kritiRows: NormalizedKritiCandidate[],
  centralSubmissions: Array<Record<string, unknown>>,
  events: Array<{ id: string; name: string; slug: string }>,
): ReconciliationDiffItem[];
export function filterUntrackedDriveFiles<T extends { id: string }>(
  scannedFiles: T[],
  trackedObjectIds: Iterable<string>,
): T[];

