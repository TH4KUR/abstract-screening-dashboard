export function formatRoundMasterFolder(round: string): 'Prelims' | 'Finals' {
  return round === 'finals' ? 'Finals' : 'Prelims';
}

export function sanitizeStorageSegment(raw: string, fallback = 'Untitled'): string {
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\/\\:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .trim();

  if (!cleaned) return fallback;
  return cleaned.length > 140 ? cleaned.slice(0, 140).trim() : cleaned;
}

export function formatDelegateCollegeStem(
  delegateName?: string | null,
  college?: string | null,
): string {
  const cleanName = (delegateName ?? '').trim();
  if (!cleanName) return '';
  const cleanCollege = (college ?? '').trim();
  return cleanCollege ? `${cleanName} - ${cleanCollege}` : cleanName;
}

export function buildSubmissionFilename(params: {
  title: string;
  delegateName?: string | null;
  college?: string | null;
  version: number;
  extension: string;
  blindCode: string;
  existingTitles?: string[];
}): string {
  const ext = params.extension.startsWith('.') ? params.extension : `.${params.extension}`;
  const delegateStem = formatDelegateCollegeStem(params.delegateName, params.college);
  const preferredRaw = delegateStem || params.title;
  const baseStem = sanitizeStorageSegment(preferredRaw, `Submission ${params.blindCode}`);
  const normalizedTarget = baseStem.toLowerCase();
  const hasDuplicateName = (params.existingTitles ?? []).some(
    (other) => sanitizeStorageSegment(other, '').toLowerCase() === normalizedTarget,
  );

  const namePart =
    hasDuplicateName || !preferredRaw.trim() ? `${baseStem} (${params.blindCode})` : baseStem;
  const versionSuffix = params.version > 1 ? `_v${params.version}` : '';
  return `${namePart}${versionSuffix}${ext}`;
}

