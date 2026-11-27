import { describe, expect, it, vi } from 'vitest';
import { GoogleDriveClient } from '../../supabase/functions/_shared/drive/GoogleDriveClient';
import { syncDriveFolderPermissions } from '../../supabase/functions/_shared/drive/DriveFolderPermissions';

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Google Drive folder view-only access for Admins and Team Heads', () => {
  it('syncUserReaderPermissions grants missing reader emails, revokes removed managed emails, and spares owner/external shares', async () => {
    const client = new GoogleDriveClient('refresh-token');
    const calls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];

    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      const urlStr = String(url);
      const parsedBody =
        typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
      calls.push({ method, url: urlStr, body: parsedBody });

      if (method === 'GET' && urlStr.includes('/permissions')) {
        return jsonResp({
          permissions: [
            { id: 'perm-owner', type: 'user', role: 'owner', emailAddress: 'storage@gmail.com' },
            { id: 'perm-keep', type: 'user', role: 'reader', emailAddress: 'KeepMe@gmail.com' },
            { id: 'perm-stale', type: 'user', role: 'reader', emailAddress: 'revoked@gmail.com' },
            { id: 'perm-ext', type: 'user', role: 'reader', emailAddress: 'external@other.org' },
          ],
        });
      }

      if (method === 'POST' && parsedBody?.emailAddress === 'bad-email@invalid') {
        return jsonResp({ error: { message: 'Invalid Google account' } }, 400);
      }

      return jsonResp({ id: 'perm-new' });
    });

    const res = await client.syncUserReaderPermissions(
      'folder-event-1',
      new Set(['keepme@gmail.com', 'newhead@gmail.com', 'bad-email@invalid']),
      new Set(['keepme@gmail.com', 'newhead@gmail.com', 'revoked@gmail.com', 'bad-email@invalid']),
      { accessToken: 'test-token', fetchFn: fetchMock as unknown as typeof fetch },
    );

    expect(res.granted).toEqual(['newhead@gmail.com']);
    expect(res.revoked).toEqual(['revoked@gmail.com']);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toContain('bad-email@invalid');

    const postCall = calls.find(
      (c) => c.method === 'POST' && c.body?.emailAddress === 'newhead@gmail.com',
    );
    expect(postCall?.url).toContain('sendNotificationEmail=false');
    expect(postCall?.body).toEqual({
      role: 'reader',
      type: 'user',
      emailAddress: 'newhead@gmail.com',
    });

    const deleteCalls = calls.filter((c) => c.method === 'DELETE');
    expect(deleteCalls).toHaveLength(1);
    expect(deleteCalls[0].url).toContain('/permissions/perm-stale');
  });

  it('grants root folder view access to active Admins only and event folder access to matching Team Heads only', async () => {
    const tables: Record<string, Array<Record<string, unknown>>> = {
      profiles: [
        { id: 'p-admin', email: 'admin@gmail.com', is_platform_admin: true, is_active: true },
        { id: 'p-th-a', email: 'head.a@gmail.com', is_platform_admin: false, is_active: true },
        { id: 'p-th-b', email: 'head.b@gmail.com', is_platform_admin: false, is_active: true },
        { id: 'p-judge', email: 'judge@gmail.com', is_platform_admin: false, is_active: true },
      ],
      event_roles: [
        { event_id: 'ev-a', profile_id: 'p-th-a', role: 'team_head', is_active: true },
        { event_id: 'ev-b', profile_id: 'p-th-b', role: 'team_head', is_active: true },
        { event_id: 'ev-a', profile_id: 'p-judge', role: 'judge', is_active: true },
      ],
      storage_nodes: [
        {
          id: 'node-a',
          node_key: 'node_a',
          node_name: 'Node A',
          provider_type: 'google_drive',
          bucket_or_folder_id: 'ROOT_FOLDER_ID_12345',
          is_active: true,
        },
      ],
      submissions: [
        { id: 'sub-a', event_id: 'ev-a', status: 'final' },
        { id: 'sub-b', event_id: 'ev-b', status: 'final' },
      ],
      submission_files: [
        {
          storage_node_id: 'node-a',
          submission_id: 'sub-a',
          bucket_or_folder_id: 'EVENT_A_FOLDER_12345',
          is_current: true,
        },
        {
          storage_node_id: 'node-a',
          submission_id: 'sub-b',
          bucket_or_folder_id: 'EVENT_B_FOLDER_12345',
          is_current: true,
        },
      ],
    };

    const fakeAdminClient = {
      from: (table: string) => ({
        select: async () => ({ data: tables[table] ?? [], error: null }),
      }),
    };

    const grantsByFolder = new Map<string, string[]>();
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(url);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET') {
        return jsonResp({ permissions: [] });
      }
      if (method === 'POST') {
        const match = urlStr.match(/\/files\/([^/]+)\/permissions/);
        const folderId = match?.[1] ?? 'unknown';
        const body = JSON.parse(String(init?.body)) as { role: string; emailAddress: string };
        expect(body.role).toBe('reader');
        const list = grantsByFolder.get(folderId) ?? [];
        list.push(body.emailAddress);
        grantsByFolder.set(folderId, list);
      }
      return jsonResp({ id: 'created' });
    });

    const summary = await syncDriveFolderPermissions(fakeAdminClient, {
      accessTokenOverride: 'override-token',
      envGet: (k) => (k === 'STORAGE_NODE_A_DRIVE_FOLDER_ID' ? 'ROOT_FOLDER_ID_12345' : undefined),
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    expect(summary).toEqual({
      success: true,
      rootFoldersSynced: 1,
      eventFoldersSynced: 2,
      grantedCount: 3,
      revokedCount: 0,
      warnings: [],
    });

    expect(grantsByFolder.get('ROOT_FOLDER_ID_12345')).toEqual(['admin@gmail.com']);
    expect(grantsByFolder.get('EVENT_A_FOLDER_12345')).toEqual(['head.a@gmail.com']);
    expect(grantsByFolder.get('EVENT_B_FOLDER_12345')).toEqual(['head.b@gmail.com']);
  });
});

