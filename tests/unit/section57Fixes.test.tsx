import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SubmissionManagement } from '../../src/components/admin/SubmissionManagement';
import { ScreeningWorkspace } from '../../src/components/screening/ScreeningWorkspace';
import { syncDriveFolderPermissions } from '../../supabase/functions/_shared/drive/DriveFolderPermissions';
import { GoogleDriveClient } from '../../supabase/functions/_shared/drive/GoogleDriveClient';
import { buildSubmissionFilename } from '../../supabase/functions/_shared/filename';
import { archiveSupersededSubmissionFiles } from '../../supabase/functions/_shared/archiveOldVersions';
import {
  localSandbox,
  resetLocalSandbox,
  setLocalTestPersona,
} from '../../src/testing/localSandbox';

const { MOCK_AUTH } = vi.hoisted(() => ({
  MOCK_AUTH: {
    profile: {
      id: 'prof-admin',
      full_name: 'Dr. Admin Coordinator',
      email: 'admin@kriti2027.local',
      is_platform_admin: true,
      is_chronicles_team: false,
    },
    roles: new Set<string>(['admin']),
  },
}));

vi.mock('../../src/testing/localSandbox', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/testing/localSandbox')>();
  return {
    ...actual,
    isLocalSandboxActive: () => true,
  };
});

vi.mock('../../src/hooks/useAuth', () => ({
  useAuth: () => ({
    profile: MOCK_AUTH.profile,
    eventRoles: [],
    registrations: [],
    hasRoleForEvent: (_eventId: string, role: string) => MOCK_AUTH.roles.has(role),
    signOut: vi.fn(),
    revalidate: vi.fn(async () => {}),
  }),
}));

vi.mock('../../src/hooks/useEventContext', () => ({
  useEventContext: () => {
    const events = localSandbox.fetchAccessibleEvents();
    return {
      events,
      selectedEventId: events[0]?.id ?? 'ev-kriti',
      selectedEvent: events[0] ?? null,
      selectedRound: 'prelims' as const,
      setSelectedEventId: vi.fn(),
      setSelectedRound: vi.fn(),
      refreshEvents: vi.fn(async () => {}),
    };
  },
}));

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Section 57 — Drive Access, Archive Subfolders, Delegate-College Naming & Reconcile UI', () => {
  beforeEach(() => {
    resetLocalSandbox();
    setLocalTestPersona('admin');
    MOCK_AUTH.profile = {
      id: 'prof-admin',
      full_name: 'Dr. Admin Coordinator',
      email: 'admin@kriti2027.local',
      is_platform_admin: true,
      is_chronicles_team: false,
    };
    MOCK_AUTH.roles = new Set(['admin']);
  });

  it('builds Delegate Name - College Name filenames with collision blind code & _v2 suffixes', () => {
    expect(
      buildSubmissionFilename({
        title: 'Submission A7K2P',
        delegateName: 'Asha Rao',
        college: 'GMC X',
        version: 1,
        extension: '.pdf',
        blindCode: 'A7K2P',
        existingTitles: [],
      }),
    ).toBe('Asha Rao - GMC X.pdf');

    expect(
      buildSubmissionFilename({
        title: 'Submission A7K2P',
        delegateName: 'Asha Rao',
        college: '',
        version: 2,
        extension: 'pdf',
        blindCode: 'A7K2P',
        existingTitles: [],
      }),
    ).toBe('Asha Rao_v2.pdf');

    expect(
      buildSubmissionFilename({
        title: 'Submission M4X9B',
        delegateName: 'Asha Rao',
        college: 'GMC X',
        version: 1,
        extension: '.pdf',
        blindCode: 'M4X9B',
        existingTitles: ['Asha Rao - GMC X'],
      }),
    ).toBe('Asha Rao - GMC X (M4X9B).pdf');
  });

  it('retries permission sharing with sendNotificationEmail=true on 400 and provisions event folders proactively for Team Heads', async () => {
    const client = new GoogleDriveClient('refresh-token');
    const calls: string[] = [];

    const retryFetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      calls.push(`${init?.method ?? 'GET'} ${u}`);
      if ((init?.method ?? 'GET') === 'GET') {
        return jsonResp({ permissions: [] });
      }
      if (u.includes('sendNotificationEmail=false')) {
        return jsonResp({ error: { message: 'Notification required' } }, 400);
      }
      return jsonResp({ id: 'perm-ok' });
    });

    const permRes = await client.syncUserReaderPermissions(
      'EVENT_FOLDER_1',
      new Set(['head@college.edu']),
      new Set(['head@college.edu']),
      { accessToken: 'tok', fetchFn: retryFetch as unknown as typeof fetch },
    );
    expect(permRes.granted).toEqual(['head@college.edu']);
    expect(permRes.warnings).toEqual([]);
    expect(calls.some((c) => c.includes('sendNotificationEmail=true'))).toBe(true);

    // Proactive event provisioning even with zero submission_files yet
    const grantsByFolder = new Map<string, string[]>();
    const provisionFetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && u.includes('/files?q=')) {
        const decoded = decodeURIComponent(u);
        if (decoded.includes("name='Prelims'")) return jsonResp({ files: [{ id: 'PRELIMS_DIR' }] });
        if (decoded.includes("name='Finals'")) return jsonResp({ files: [{ id: 'FINALS_DIR' }] });
        if (decoded.includes('KRITI_2027_NAME') && decoded.includes("'PRELIMS_DIR' in parents")) {
          return jsonResp({ files: [{ id: 'EV_PRELIMS_DIR' }] });
        }
        return jsonResp({ files: [{ id: 'EV_FINALS_DIR' }] });
      }
      if (method === 'GET' && u.includes('/permissions')) {
        return jsonResp({ permissions: [] });
      }
      if (method === 'POST' && u.includes('/permissions')) {
        const folderId = u.match(/\/files\/([^/]+)\/permissions/)?.[1] ?? '';
        const body = JSON.parse(String(init?.body)) as { emailAddress: string };
        grantsByFolder.set(folderId, [...(grantsByFolder.get(folderId) ?? []), body.emailAddress]);
        return jsonResp({ id: 'perm' });
      }
      return jsonResp({ id: 'created-folder' });
    });

    const tables: Record<string, Array<Record<string, unknown>>> = {
      profiles: [
        { id: 'p-adm', email: 'admin@kriti.org', is_platform_admin: true, is_active: true },
        { id: 'p-th', email: 'th@kriti.org', is_platform_admin: false, is_active: true },
      ],
      event_roles: [{ event_id: 'ev-1', profile_id: 'p-th', role: 'team_head', is_active: true }],
      storage_nodes: [
        {
          id: 'node-a',
          node_key: 'node_a',
          node_name: 'Node A',
          provider_type: 'google_drive',
          bucket_or_folder_id: 'ROOT_DIR',
          is_active: true,
        },
      ],
      events: [
        { id: 'ev-1', name: 'KRITI_2027_NAME', slug: 'kriti-2027', round_mode: 'prelims_and_finals', is_active: true },
      ],
      submissions: [],
      submission_files: [],
    };

    const fakeClient = {
      from: (table: string) => ({
        select: async () => ({ data: tables[table] ?? [], error: null }),
      }),
    };

    const syncOut = await syncDriveFolderPermissions(fakeClient, {
      accessTokenOverride: 'tok',
      envGet: (k) => (k === 'STORAGE_NODE_A_DRIVE_FOLDER_ID' ? 'ROOT_DIR' : undefined),
      fetchFn: provisionFetch as unknown as typeof fetch,
    });

    expect(syncOut.success).toBe(true);
    expect(grantsByFolder.get('ROOT_DIR')).toEqual(['admin@kriti.org']);
    expect(grantsByFolder.get('EV_PRELIMS_DIR')).toEqual(['th@kriti.org']);
    expect(grantsByFolder.get('EV_FINALS_DIR')).toEqual(['th@kriti.org']);
  });

  it('moves superseded Drive files into event archive subfolder without deleting or breaking current versions', async () => {
    const patchCalls: Array<{ url: string }> = [];
    const client = new GoogleDriveClient('rt');
    const mockFetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'PATCH') {
        patchCalls.push({ url: String(url) });
        return jsonResp({ id: 'OLD_DRIVE_FILE_1', parents: ['ARCHIVE_FOLDER_ID'] });
      }
      return jsonResp({ error: 'unexpected' }, 500);
    });

    const moveRes = await client.moveFileToFolder(
      'OLD_DRIVE_FILE_1',
      'ARCHIVE_FOLDER_ID',
      ['MAIN_EVENT_FOLDER'],
      { accessToken: 'tok', fetchFn: mockFetch as unknown as typeof fetch },
    );
    expect(moveRes.parents).toEqual(['ARCHIVE_FOLDER_ID']);
    expect(patchCalls[0].url).toContain('addParents=ARCHIVE_FOLDER_ID');
    expect(patchCalls[0].url).toContain('removeParents=MAIN_EVENT_FOLDER');

    const updatedUpdates: Array<{ bucket_or_folder_id: string }> = [];
    const fakeAdmin = {
      from: (table: string) => {
        if (table === 'submission_files') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  eq: async () => ({
                    data: [
                      {
                        id: 'sf-old-1',
                        submission_id: 'sub-1',
                        storage_node_id: 'node-a',
                        storage_provider: 'google_drive',
                        object_path_or_file_id: 'OLD_DRIVE_FILE_1',
                        bucket_or_folder_id: 'MAIN_EVENT_FOLDER',
                      },
                    ],
                    error: null,
                  }),
                }),
              }),
            }),
            update: (patch: { bucket_or_folder_id: string }) => ({
              eq: async () => {
                updatedUpdates.push(patch);
                return { error: null };
              },
            }),
          };
        }
        return {};
      },
    };

    const summary = await archiveSupersededSubmissionFiles({
      adminClient: fakeAdmin as unknown as Parameters<typeof archiveSupersededSubmissionFiles>[0]['adminClient'],
      submissionId: 'sub-1',
      event: { slug: 'ug-poster', name: 'UG Poster' },
      submissionRound: 'prelims',
      providerOverride: {
        uploadBlindDocument: vi.fn(),
        deleteObject: vi.fn(),
        checkHealthAndUsage: vi.fn(),
        archiveFileObject: vi.fn(async () => ({ archiveFolderId: 'ARCHIVE_FOLDER_ID' })),
      },
    });

    expect(summary.archivedCount).toBe(1);
    expect(updatedUpdates).toEqual([{ bucket_or_folder_id: 'ARCHIVE_FOLDER_ID' }]);
  });

  it('renders SubmissionManagement event counts, clickable attachments, archive organize button, and KRITI Bridge Diagnostics drawer', async () => {
    render(<SubmissionManagement />);

    await screen.findByText(/Submissions & Resubmission Control/i);
    expect(screen.getByRole('button', { name: /Organize Archive Folders/i })).toBeTruthy();

    const bridgeToggle = screen.getByRole('button', { name: /KRITI Bridge & Reconcile/i });
    fireEvent.click(bridgeToggle);

    await screen.findByText(/KRITI Bridge Diagnostics & Reconciliation/i);
    fireEvent.click(screen.getByRole('button', { name: /Scan Drive Inbox/i }));
    await screen.findByText(/KRITI Drive Inbox Scan/i);

    fireEvent.change(screen.getByLabelText(/Paste KRITI submission JSON or CSV export/i), {
      target: {
        value: JSON.stringify([
          {
            external_ref: 'SUB-999',
            event_key: 'kriti-2027',
            round: 'prelims',
            participant: { name: 'Dr. Kavya', email: 'kavya@example.com' },
            texts: [{ key: 'abstract', label: 'Abstract', text: 'Case summary' }],
          },
        ]),
      },
    });
    fireEvent.click(screen.getByRole('button', { name: /Preview Diff/i }));
    await screen.findByText(/Synced:/i);

    // Team Head default Drive Bar renders cleanly even on Screen Workspace mount
    setLocalTestPersona('team_head');
    MOCK_AUTH.profile = {
      id: 'prof-th',
      full_name: 'Dr. Team Head',
      email: 'teamhead@kriti2027.local',
      is_platform_admin: false,
      is_chronicles_team: false,
    };
    MOCK_AUTH.roles = new Set(['team_head']);

    render(
      <MemoryRouter>
        <ScreeningWorkspace />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText(/Google Drive Folders/i)).toBeTruthy();
    });
  });
});

