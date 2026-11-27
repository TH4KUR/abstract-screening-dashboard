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

export function buildSubmissionFilename(params: {
  title: string;
  version: number;
  extension: string;
  blindCode: string;
  existingTitles?: string[];
}): string {
  const ext = params.extension.startsWith('.') ? params.extension : `.${params.extension}`;
  const baseStem = sanitizeStorageSegment(params.title, `Submission ${params.blindCode}`);
  const normalizedTarget = baseStem.toLowerCase();
  const hasDuplicateTitle = (params.existingTitles ?? []).some(
    (other) => sanitizeStorageSegment(other, '').toLowerCase() === normalizedTarget,
  );

  const titlePart =
    hasDuplicateTitle || !params.title.trim() ? `${baseStem} (${params.blindCode})` : baseStem;
  const versionSuffix = params.version > 1 ? `_v${params.version}` : '';
  return `${titlePart}${versionSuffix}${ext}`;
}

