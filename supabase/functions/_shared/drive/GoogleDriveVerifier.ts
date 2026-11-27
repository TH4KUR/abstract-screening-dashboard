export interface VerifiedDriveVideo {
  fileId: string;
  name: string;
  mimeType: string;
  sizeBytes: number | null;
  previewUrl: string;
  canonicalUrl: string;
  videoMetadata?: Record<string, unknown>;
}

export function extractDriveFileId(rawUrl: string): string | null {
  const url = rawUrl.trim();
  if (!url) return null;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'drive.google.com' && host !== 'docs.google.com') {
    return null;
  }

  if (parsed.pathname.includes('/folders/')) {
    return null;
  }

  const fileMatch = parsed.pathname.match(/\/file\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{10,})/);
  if (fileMatch) return fileMatch[1];

  const idParam = parsed.searchParams.get('id');
  if (idParam && /^[a-zA-Z0-9_-]{10,}$/.test(idParam)) {
    return idParam;
  }

  return null;
}

/**
 * Verifies a Google Drive video link using Google Drive API v3 with an unprivileged API key:
 * - Only files shared "Anyone with the link - Viewer" (or public) return metadata to an API-key query.
 * - Verifies file exists, is not trashed, and has a video/* MIME type.
 */
export async function verifyPublicDriveVideoLink(rawUrl: string): Promise<VerifiedDriveVideo> {
  const fileId = extractDriveFileId(rawUrl);
  if (!fileId) {
    throw new Error(
      'Invalid Google Drive URL. Please paste a valid drive.google.com/file/d/... link.',
    );
  }

  const apiKey = Deno.env.get('GOOGLE_DRIVE_API_KEY');
  if (!apiKey) {
    throw new Error('Server configuration error: GOOGLE_DRIVE_API_KEY is not configured');
  }

  const fields = encodeURIComponent('id,name,mimeType,size,trashed,videoMediaMetadata');
  const endpoint = `https://www.googleapis.com/drive/v3/files/${fileId}?fields=${fields}&supportsAllDrives=true&key=${encodeURIComponent(apiKey)}`;

  const resp = await fetch(endpoint);
  if (resp.status === 404 || resp.status === 403) {
    throw new Error(
      'Access verification failed: File is private or does not have "Anyone with the link – Viewer" sharing enabled.',
    );
  }

  if (!resp.ok) {
    throw new Error(`Google Drive verification error (${resp.status}): ${await resp.text()}`);
  }

  const meta = await resp.json();
  if (meta.trashed) {
    throw new Error('This Google Drive file is in the Trash.');
  }

  const mimeType = String(meta.mimeType ?? '');
  if (!mimeType.startsWith('video/')) {
    throw new Error(
      `Unsupported file type (${mimeType || 'unknown'}). Debate submissions must be a Google Drive video file.`,
    );
  }

  return {
    fileId: meta.id,
    name: String(meta.name ?? 'Debate Video'),
    mimeType,
    sizeBytes: meta.size ? Number(meta.size) : null,
    previewUrl: `https://drive.google.com/file/d/${meta.id}/preview`,
    canonicalUrl: `https://drive.google.com/file/d/${meta.id}/view`,
    videoMetadata: meta.videoMediaMetadata ?? undefined,
  };
}

