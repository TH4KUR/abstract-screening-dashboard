import { describe, expect, it, vi } from 'vitest';
import {
  DriveVerificationError,
  extractDriveFileId,
  verifyPublicDriveVideoLink,
} from '../../supabase/functions/_shared/drive/GoogleDriveVerifier';

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('GoogleDriveVerifier resilience & sharing checks', () => {
  it('extracts Drive file IDs from supported URL formats and rejects folders/non-Drive URLs', () => {
    expect(
      extractDriveFileId('https://drive.google.com/file/d/1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt/view?usp=drive_link'),
    ).toBe('1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt');
    expect(
      extractDriveFileId('https://drive.google.com/file/u/0/d/1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt/preview'),
    ).toBe('1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt');
    expect(
      extractDriveFileId('https://drive.google.com/open?id=1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt'),
    ).toBe('1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt');
    expect(extractDriveFileId('https://drive.google.com/drive/folders/1lqVH83sQG8tuArz0')).toBeNull();
    expect(extractDriveFileId('https://example.com/file/d/1lqVH83sQG8tuArz0/view')).toBeNull();
  });

  it('verifies a public video link using a valid GOOGLE_DRIVE_API_KEY without touching OAuth', async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      expect(String(url)).toContain('key=AIzaValidTestKey123');
      return jsonResp({
        id: '1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt',
        name: 'Debate_Round1.mp4',
        mimeType: 'video/mp4',
        size: '4096000',
        trashed: false,
      });
    });
    const oauthMock = vi.fn(async () => 'oauth-token-unused');

    const result = await verifyPublicDriveVideoLink(
      'https://drive.google.com/file/d/1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt/view',
      {
        envGet: (k) => (k === 'GOOGLE_DRIVE_API_KEY' ? ' AIzaValidTestKey123 ' : undefined),
        fetchFn: fetchMock as unknown as typeof fetch,
        getOAuthToken: oauthMock,
      },
    );

    expect(oauthMock).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      fileId: '1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt',
      name: 'Debate_Round1.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 4096000,
      previewUrl: 'https://drive.google.com/file/d/1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt/preview',
    });
  });

  it('skips placeholder GOOGLE_DRIVE_API_KEY values and verifies via OAuth fallback', async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.headers).toEqual({ Authorization: 'Bearer oauth-fallback-token' });
      return jsonResp({
        id: '1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt',
        name: 'Debate.mp4',
        mimeType: 'video/mp4',
        trashed: false,
        permissions: [{ id: 'anyoneWithLink', type: 'anyone', role: 'reader' }],
      });
    });

    const result = await verifyPublicDriveVideoLink(
      'https://drive.google.com/file/d/1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt/view',
      {
        envGet: (k) => (k === 'GOOGLE_DRIVE_API_KEY' ? 'optional-api-key-or-omit' : undefined),
        fetchFn: fetchMock as unknown as typeof fetch,
        getOAuthToken: async () => 'oauth-fallback-token',
      },
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.fileId).toBe('1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt');
  });

  it('falls back cleanly to OAuth on Google 400 API_KEY_INVALID and enforces anyone permission', async () => {
    const fetchMock = vi
      .fn()
      // 1st call: API key rejected as invalid
      .mockResolvedValueOnce(
        jsonResp(
          {
            error: {
              code: 400,
              message: 'API key not valid. Please pass a valid API key.',
              details: [{ reason: 'API_KEY_INVALID' }],
            },
          },
          400,
        ),
      )
      // 2nd call: OAuth succeeds, but owner forgot to enable "Anyone with the link"
      .mockResolvedValueOnce(
        jsonResp({
          id: '1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt',
          name: 'PrivateOwnerVideo.mp4',
          mimeType: 'video/mp4',
          trashed: false,
          permissions: [{ id: 'owner1', type: 'user', role: 'owner' }],
        }),
      );

    await expect(
      verifyPublicDriveVideoLink(
        'https://drive.google.com/file/d/1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt/view',
        {
          envGet: (k) => (k === 'GOOGLE_DRIVE_API_KEY' ? 'AIzaBrokenKey' : undefined),
          fetchFn: fetchMock as unknown as typeof fetch,
          getOAuthToken: async () => 'oauth-fallback-token',
        },
      ),
    ).rejects.toThrowError(/Anyone with the link/i);
  });

  it('fails closed on private files (404 from API key) without falling back to OAuth', async () => {
    const fetchMock = vi.fn(async () => jsonResp({ error: { code: 404, message: 'File not found' } }, 404));
    const oauthMock = vi.fn(async () => 'oauth-fallback-token');

    await expect(
      verifyPublicDriveVideoLink(
        'https://drive.google.com/file/d/1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt/view',
        {
          envGet: (k) => (k === 'GOOGLE_DRIVE_API_KEY' ? 'AIzaValidKey' : undefined),
          fetchFn: fetchMock as unknown as typeof fetch,
          getOAuthToken: oauthMock,
        },
      ),
    ).rejects.toThrowError(/Anyone with the link/i);

    expect(oauthMock).not.toHaveBeenCalled();
  });

  it('throws a sanitized DriveVerificationError without raw Google RPC JSON when both API key and OAuth fail', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResp(
        {
          error: {
            code: 400,
            message: 'API key not valid. Please pass a valid API key.',
            details: [{ reason: 'API_KEY_INVALID' }],
          },
        },
        400,
      ),
    );

    try {
      await verifyPublicDriveVideoLink(
        'https://drive.google.com/file/d/1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt/view',
        {
          envGet: (k) => (k === 'GOOGLE_DRIVE_API_KEY' ? 'AIzaBrokenKey' : undefined),
          fetchFn: fetchMock as unknown as typeof fetch,
          getOAuthToken: async () => null,
        },
      );
      expect.unreachable('Expected verification to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(DriveVerificationError);
      expect((err as DriveVerificationError).status).toBe(502);
      expect((err as DriveVerificationError).code).toBe('DRIVE_VERIFICATION_CONFIG_ERROR');
      expect((err as DriveVerificationError).message).not.toContain('googleapis.com');
      expect((err as DriveVerificationError).message).not.toContain('API_KEY_INVALID');
    }
  });

  it('exchanges Node A refresh token via oauth2.googleapis.com when GOOGLE_DRIVE_API_KEY is omitted', async () => {
    const env: Record<string, string> = {
      GOOGLE_OAUTH_CLIENT_ID: 'client-id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret',
      STORAGE_NODE_A_DRIVE_REFRESH_TOKEN: '1//nodeA-refresh-token',
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResp({ access_token: 'fresh-oauth-token', expires_in: 3600 }))
      .mockResolvedValueOnce(
        jsonResp({
          id: '1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt',
          name: 'Debate_From_Env_OAuth.mp4',
          mimeType: 'video/mp4',
          trashed: false,
        }),
      );

    const result = await verifyPublicDriveVideoLink(
      'https://drive.google.com/file/d/1lqVH83sQG8tuArz0prkIQLe6VmzKxVwt/view',
      {
        envGet: (k) => env[k],
        fetchFn: fetchMock as unknown as typeof fetch,
      },
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://oauth2.googleapis.com/token');
    expect(result.name).toBe('Debate_From_Env_OAuth.mp4');
  });
});
