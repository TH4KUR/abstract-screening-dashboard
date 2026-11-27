export interface VerifiedDriveVideo {
  fileId: string;
  name: string;
  mimeType: string;
  sizeBytes: number | null;
  previewUrl: string;
  canonicalUrl: string;
  videoMetadata?: Record<string, unknown>;
}

export class DriveVerificationError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 400, code = 'VIDEO_ERROR') {
    super(message);
    this.name = 'DriveVerificationError';
    this.status = status;
    this.code = code;
  }
}

export interface VerifyDriveOptions {
  envGet?: (key: string) => string | undefined;
  fetchFn?: typeof fetch;
  getOAuthToken?: () => Promise<string | null>;
}

const PLACEHOLDER_API_KEYS = new Set([
  'optional-api-key-or-omit',
  'your-drive-api-key',
  'your_real_aiza_api_key',
  'paste-api-key-here',
]);

const API_KEY_ERROR_REASONS = new Set([
  'API_KEY_INVALID',
  'API_KEY_SERVICE_BLOCKED',
  'API_KEY_HTTP_REFERRER_BLOCKED',
  'API_KEY_IP_ADDRESS_BLOCKED',
  'accessNotConfigured',
  'ipRefererBlocked',
  'keyInvalid',
]);

const PRIVATE_ACCESS_MESSAGE =
  'Access verification failed: File is private or does not have "Anyone with the link – Viewer" sharing enabled.';

const CONFIG_ERROR_MESSAGE =
  'Server configuration error: Google Drive verification credentials are invalid or missing. Please contact an administrator.';

function defaultEnvGet(key: string): string | undefined {
  const denoEnv = (
    globalThis as { Deno?: { env?: { get?: (k: string) => string | undefined } } }
  ).Deno?.env;
  return denoEnv?.get?.(key);
}

function isUsableApiKey(raw: string | undefined): raw is string {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return false;
  return !PLACEHOLDER_API_KEYS.has(trimmed.toLowerCase());
}

function isApiKeyConfigError(status: number, rawBody: string): boolean {
  if (status === 401) return true;

  try {
    const parsed = JSON.parse(rawBody) as {
      error?: {
        message?: string;
        errors?: Array<{ reason?: string }>;
        details?: Array<{ reason?: string }>;
      };
    };
    const reasons = [
      ...(parsed.error?.errors ?? []).map((e) => e.reason ?? ''),
      ...(parsed.error?.details ?? []).map((d) => d.reason ?? ''),
    ];
    if (reasons.some((reason) => API_KEY_ERROR_REASONS.has(reason))) {
      return true;
    }
    if (status === 400 && /api key/i.test(parsed.error?.message ?? '')) {
      return true;
    }
  } catch {
    if (status === 400 && /api key/i.test(rawBody)) {
      return true;
    }
  }

  return false;
}

const oauthTokenCache = new Map<string, { token: string; expiresAt: number }>();

async function resolveDefaultOAuthToken(
  envGet: (key: string) => string | undefined,
  fetchFn: typeof fetch,
): Promise<string | null> {
  const clientId = envGet('GOOGLE_OAUTH_CLIENT_ID')?.trim();
  const clientSecret = envGet('GOOGLE_OAUTH_CLIENT_SECRET')?.trim();
  const refreshToken =
    envGet('STORAGE_NODE_A_DRIVE_REFRESH_TOKEN')?.trim() ||
    envGet('STORAGE_NODE_B_DRIVE_REFRESH_TOKEN')?.trim();

  if (!clientId || !clientSecret || !refreshToken) {
    return null;
  }

  const cached = oauthTokenCache.get(refreshToken);
  if (cached && Date.now() < cached.expiresAt - 60_000) {
    return cached.token;
  }

  try {
    const resp = await fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
    });
    if (!resp.ok) {
      console.error('[drive-verifier] OAuth fallback token refresh failed:', resp.status, await resp.text());
      return null;
    }
    const json = (await resp.json()) as { access_token?: string; expires_in?: number };
    const token = String(json.access_token ?? '').trim();
    if (!token) return null;

    oauthTokenCache.set(refreshToken, {
      token,
      expiresAt: Date.now() + Number(json.expires_in ?? 3500) * 1000,
    });
    return token;
  } catch (err) {
    console.error('[drive-verifier] OAuth fallback token refresh error:', err);
    return null;
  }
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
 * Verifies a Google Drive video link using Google Drive API v3:
 * - Prefers GOOGLE_DRIVE_API_KEY (unprivileged public lookup that only succeeds for "Anyone with the link" files).
 * - Automatically falls back to configured Node A/B OAuth credentials if GOOGLE_DRIVE_API_KEY is omitted,
 *   set to a placeholder, or rejected by Google (`API_KEY_*`), while enforcing `anyone` visibility when
 *   permission metadata is returned.
 * - Verifies file exists, is not trashed, and has a video/* MIME type.
 */
export async function verifyPublicDriveVideoLink(
  rawUrl: string,
  options: VerifyDriveOptions = {},
): Promise<VerifiedDriveVideo> {
  const fileId = extractDriveFileId(rawUrl);
  if (!fileId) {
    throw new DriveVerificationError(
      'Invalid Google Drive URL. Please paste a valid drive.google.com/file/d/... link.',
      400,
      'INVALID_DRIVE_URL',
    );
  }

  const envGet = options.envGet ?? defaultEnvGet;
  const fetchFn = options.fetchFn ?? fetch;
  const rawApiKey = envGet('GOOGLE_DRIVE_API_KEY');
  const usableApiKey = isUsableApiKey(rawApiKey) ? rawApiKey.trim() : null;

  let meta: Record<string, unknown> | null = null;

  if (usableApiKey) {
    const fields = encodeURIComponent('id,name,mimeType,size,trashed,videoMediaMetadata');
    const endpoint = `https://www.googleapis.com/drive/v3/files/${fileId}?fields=${fields}&supportsAllDrives=true&key=${encodeURIComponent(usableApiKey)}`;
    const resp = await fetchFn(endpoint);

    if (resp.ok) {
      meta = (await resp.json()) as Record<string, unknown>;
    } else {
      const errorText = await resp.text();
      if (isApiKeyConfigError(resp.status, errorText)) {
        console.error(`[drive-verifier] GOOGLE_DRIVE_API_KEY rejected (${resp.status}):`, errorText);
      } else if (resp.status === 404 || resp.status === 403) {
        throw new DriveVerificationError(PRIVATE_ACCESS_MESSAGE, 400, 'PRIVATE_OR_INACCESSIBLE_FILE');
      } else {
        console.error(`[drive-verifier] Drive API upstream error (${resp.status}):`, errorText);
        throw new DriveVerificationError(
          `Google Drive verification failed (HTTP ${resp.status}). Please retry or verify link sharing.`,
          502,
          'DRIVE_UPSTREAM_ERROR',
        );
      }
    }
  } else if (rawApiKey?.trim()) {
    console.warn('[drive-verifier] Ignoring placeholder GOOGLE_DRIVE_API_KEY secret value');
  }

  if (!meta) {
    const token = options.getOAuthToken
      ? await options.getOAuthToken()
      : await resolveDefaultOAuthToken(envGet, fetchFn);

    if (!token) {
      throw new DriveVerificationError(CONFIG_ERROR_MESSAGE, 502, 'DRIVE_VERIFICATION_CONFIG_ERROR');
    }

    const fields = encodeURIComponent(
      'id,name,mimeType,size,trashed,videoMediaMetadata,permissions(id,type,role)',
    );
    const endpoint = `https://www.googleapis.com/drive/v3/files/${fileId}?fields=${fields}&supportsAllDrives=true`;
    const resp = await fetchFn(endpoint, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (resp.status === 404 || resp.status === 403) {
      throw new DriveVerificationError(PRIVATE_ACCESS_MESSAGE, 400, 'PRIVATE_OR_INACCESSIBLE_FILE');
    }

    if (!resp.ok) {
      const errorText = await resp.text();
      console.error(`[drive-verifier] OAuth fallback Drive API error (${resp.status}):`, errorText);
      throw new DriveVerificationError(
        resp.status === 401
          ? CONFIG_ERROR_MESSAGE
          : `Google Drive verification failed (HTTP ${resp.status}). Please retry shortly.`,
        502,
        resp.status === 401 ? 'DRIVE_VERIFICATION_CONFIG_ERROR' : 'DRIVE_UPSTREAM_ERROR',
      );
    }

    meta = (await resp.json()) as Record<string, unknown>;

    // When the authenticated Storage Gmail owns or was privately shared the file, Drive returns
    // permissions[]; verify "anyone" access is actually enabled so private owner files fail closed.
    const permissions = meta.permissions;
    if (Array.isArray(permissions) && permissions.length > 0) {
      const hasAnyonePermission = permissions.some(
        (perm) => typeof perm === 'object' && perm !== null && (perm as { type?: string }).type === 'anyone',
      );
      if (!hasAnyonePermission) {
        throw new DriveVerificationError(PRIVATE_ACCESS_MESSAGE, 400, 'PRIVATE_OR_INACCESSIBLE_FILE');
      }
    }
  }

  if (meta.trashed) {
    throw new DriveVerificationError('This Google Drive file is in the Trash.', 400, 'FILE_TRASHED');
  }

  const mimeType = String(meta.mimeType ?? '');
  if (!mimeType.startsWith('video/')) {
    throw new DriveVerificationError(
      `Unsupported file type (${mimeType || 'unknown'}). Debate submissions must be a Google Drive video file.`,
      400,
      'UNSUPPORTED_MIME_TYPE',
    );
  }

  const verifiedId = String(meta.id ?? fileId);
  return {
    fileId: verifiedId,
    name: String(meta.name ?? 'Debate Video'),
    mimeType,
    sizeBytes: meta.size ? Number(meta.size) : null,
    previewUrl: `https://drive.google.com/file/d/${verifiedId}/preview`,
    canonicalUrl: `https://drive.google.com/file/d/${verifiedId}/view`,
    videoMetadata: (meta.videoMediaMetadata as Record<string, unknown> | undefined) ?? undefined,
  };
}

