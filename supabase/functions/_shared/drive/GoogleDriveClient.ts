export interface DriveFileResult {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  webViewLink?: string;
}

const DRIVE_ID_REGEX = /^[a-zA-Z0-9_-]{5,128}$/;
const isolateTokenCache = new Map<string, { token: string; expiresAt: number }>();

function assertSafeDriveId(id: string, label: string): string {
  const trimmed = id.trim();
  if (!DRIVE_ID_REGEX.test(trimmed)) {
    throw new Error(`Invalid Google Drive ${label}`);
  }
  return trimmed;
}

export class GoogleDriveClient {
  private refreshToken: string;

  constructor(refreshToken: string) {
    this.refreshToken = refreshToken;
  }

  async getAccessToken(): Promise<string> {
    const cached = isolateTokenCache.get(this.refreshToken);
    if (cached && Date.now() < cached.expiresAt - 60_000) {
      return cached.token;
    }

    const clientId = Deno.env.get('GOOGLE_OAUTH_CLIENT_ID');
    const clientSecret = Deno.env.get('GOOGLE_OAUTH_CLIENT_SECRET');
    if (!clientId || !clientSecret) {
      throw new Error('Missing Google Drive OAuth client configuration');
    }

    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: this.refreshToken,
      grant_type: 'refresh_token',
    });

    const resp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    if (!resp.ok) {
      console.error('[drive] OAuth refresh failed:', resp.status, await resp.text());
      throw new Error(`Google OAuth token refresh failed (${resp.status})`);
    }

    const json = await resp.json();
    const accessToken = String(json.access_token ?? '');
    if (!accessToken) {
      throw new Error('Google OAuth token refresh returned an empty access token');
    }
    isolateTokenCache.set(this.refreshToken, {
      token: accessToken,
      expiresAt: Date.now() + (Number(json.expires_in ?? 3500)) * 1000,
    });
    return accessToken;
  }

  async ensureSubfolder(parentId: string, folderName: string): Promise<string> {
    const safeParentId = assertSafeDriveId(parentId, 'parent folder ID');
    const token = await this.getAccessToken();
    const safeName = folderName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const q = encodeURIComponent(
      `'${safeParentId}' in parents and name='${safeName}' and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    );

    const searchResp = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=1`,
      { headers: { Authorization: `Bearer ${token}` } },
    );

    if (searchResp.ok) {
      const searchJson = await searchResp.json();
      if (searchJson.files && searchJson.files.length > 0) {
        return searchJson.files[0].id;
      }
    }

    const createResp = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [safeParentId],
      }),
    });

    if (!createResp.ok) {
      console.error('[drive] ensureSubfolder failed:', createResp.status, await createResp.text());
      throw new Error(`Failed to initialize Drive folder (${createResp.status})`);
    }

    const created = await createResp.json();
    return created.id;
  }

  async uploadFile(
    parentFolderId: string,
    filename: string,
    mimeType: string,
    bytes: Uint8Array,
    targetGoogleMimeType?: string,
  ): Promise<DriveFileResult> {
    const safeParentId = assertSafeDriveId(parentFolderId, 'parent folder ID');
    const token = await this.getAccessToken();
    const boundary = `----boundary_${crypto.randomUUID().replace(/-/g, '')}`;

    const metadata = JSON.stringify({
      name: filename,
      parents: [safeParentId],
      ...(targetGoogleMimeType ? { mimeType: targetGoogleMimeType } : {}),
    });

    const enc = new TextEncoder();
    const part1 = enc.encode(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
    );
    const part3 = enc.encode(`\r\n--${boundary}--`);

    const combined = new Uint8Array(part1.length + bytes.length + part3.length);
    combined.set(part1, 0);
    combined.set(bytes, part1.length);
    combined.set(part3, part1.length + bytes.length);

    const uploadResp = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: combined,
      },
    );

    if (!uploadResp.ok) {
      console.error('[drive] uploadFile failed:', uploadResp.status, await uploadResp.text());
      throw new Error(`Drive upload failed (${uploadResp.status})`);
    }

    const fileJson = await uploadResp.json();
    return {
      id: fileJson.id,
      name: fileJson.name,
      mimeType: fileJson.mimeType,
      size: Number(fileJson.size ?? bytes.length),
      webViewLink: fileJson.webViewLink,
    };
  }

  async setAnyoneReaderPermission(fileId: string): Promise<void> {
    const safeId = assertSafeDriveId(fileId, 'file ID');
    const token = await this.getAccessToken();
    const resp = await fetch(
      `https://www.googleapis.com/drive/v3/files/${safeId}/permissions?sendNotificationEmail=false`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          role: 'reader',
          type: 'anyone',
          allowFileDiscovery: false,
        }),
      },
    );

    if (!resp.ok) {
      console.error('[drive] permission update failed:', resp.status, await resp.text());
      throw new Error(`Failed to set view-only permission (${resp.status})`);
    }
  }

  async deleteFile(fileId: string): Promise<void> {
    const safeId = assertSafeDriveId(fileId, 'file ID');
    const token = await this.getAccessToken();
    const resp = await fetch(`https://www.googleapis.com/drive/v3/files/${safeId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok && resp.status !== 404) {
      console.error('[drive] deleteFile failed:', resp.status, await resp.text());
      throw new Error(`Failed to delete Drive file (${resp.status})`);
    }
  }

  async convertLegacyDocToDocxBytes(
    parentFolderId: string,
    tempName: string,
    docBytes: Uint8Array,
  ): Promise<Uint8Array> {
    const imported = await this.uploadFile(
      parentFolderId,
      `${tempName}_tmp_import`,
      'application/msword',
      docBytes,
      'application/vnd.google-apps.document',
    );

    try {
      const token = await this.getAccessToken();
      const exportMime = encodeURIComponent(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      );
      const exportResp = await fetch(
        `https://www.googleapis.com/drive/v3/files/${imported.id}/export?mimeType=${exportMime}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );

      if (!exportResp.ok) {
        throw new Error(`Drive .doc -> .docx export failed (${exportResp.status}): ${await exportResp.text()}`);
      }

      return new Uint8Array(await exportResp.arrayBuffer());
    } finally {
      await this.deleteFile(imported.id).catch(() => undefined);
    }
  }

  async getAboutQuota(): Promise<{ limit: number; usage: number; usageInDrive: number }> {
    const token = await this.getAccessToken();
    const resp = await fetch('https://www.googleapis.com/drive/v3/about?fields=storageQuota', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) {
      throw new Error(`Drive storageQuota lookup failed (${resp.status}): ${await resp.text()}`);
    }
    const json = await resp.json();
    const q = json.storageQuota ?? {};
    return {
      limit: Number(q.limit ?? 0),
      usage: Number(q.usage ?? 0),
      usageInDrive: Number(q.usageInDrive ?? 0),
    };
  }
}

