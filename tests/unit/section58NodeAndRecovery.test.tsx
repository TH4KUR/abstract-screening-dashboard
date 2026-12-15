import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SubmissionManagement } from '../../src/components/admin/SubmissionManagement';
import {
  localSandbox,
  resetLocalSandbox,
  setLocalTestPersona,
} from '../../src/testing/localSandbox';
import { GoogleDriveStorageProvider } from '../../supabase/functions/_shared/storage/GoogleDriveStorageProvider';
import {
  resolveDriveNodeFolderId,
  StorageNodeRecord,
} from '../../supabase/functions/_shared/storage/StorageProvider';

vi.mock('../../src/testing/localSandbox', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/testing/localSandbox')>();
  return {
    ...actual,
    isLocalSandboxActive: () => true,
  };
});

vi.mock('../../src/hooks/useAuth', () => ({
  useAuth: () => ({
    profile: {
      id: 'prof-admin',
      full_name: 'Dr. Admin Coordinator',
      email: 'admin@kriti2027.local',
      is_platform_admin: true,
      is_chronicles_team: false,
    },
    eventRoles: [],
    registrations: [],
    hasRoleForEvent: () => false,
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

describe('Section 58 — DB-First Drive Folder Resolution & Zero-Key KRITI Recovery', () => {
  beforeEach(() => {
    resetLocalSandbox();
    setLocalTestPersona('admin');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('prefers UI-edited DB bucket_or_folder_id over stale env folder secrets and flags mismatches', () => {
    expect(resolveDriveNodeFolderId('NEW_NODE_C_FOLDER_ID', 'OLD_ENV_FOLDER_ID')).toEqual({
      folderId: 'NEW_NODE_C_FOLDER_ID',
      hasEnvMismatch: true,
    });

    expect(resolveDriveNodeFolderId('CONFIGURE_NODE_C_DRIVE_FOLDER_ID', 'ENV_FALLBACK_ID')).toEqual({
      folderId: 'ENV_FALLBACK_ID',
      hasEnvMismatch: false,
    });

    expect(resolveDriveNodeFolderId('SAME_ID', 'SAME_ID')).toEqual({
      folderId: 'SAME_ID',
      hasEnvMismatch: false,
    });
  });

  it('routes GoogleDriveStorageProvider uploads to the edited DB folder on Node C despite stale STORAGE_NODE_C_DRIVE_FOLDER_ID env', async () => {
    vi.stubGlobal('Deno', {
      env: {
        get: (k: string) => {
          if (k === 'STORAGE_NODE_C_DRIVE_REFRESH_TOKEN') return 'rt-node-c';
          if (k === 'STORAGE_NODE_C_DRIVE_FOLDER_ID') return 'OLD_ENV_NODE_C_FOLDER';
          if (k === 'GOOGLE_OAUTH_CLIENT_ID') return 'cid';
          if (k === 'GOOGLE_OAUTH_CLIENT_SECRET') return 'csec';
          return undefined;
        },
      },
    });

    const searchedParents: string[] = [];
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.startsWith('https://oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'at', expires_in: 3600 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if ((init?.method ?? 'GET') === 'GET' && u.includes('/files?q=')) {
        searchedParents.push(decodeURIComponent(u));
        return new Response(JSON.stringify({ files: [{ id: 'SUBFOLDER_ID' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes('/upload/drive/v3/files')) {
        return new Response(JSON.stringify({ id: 'UPLOADED_ON_NODE_C', size: '100' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes('/permissions')) {
        return new Response(JSON.stringify({ id: 'perm' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch);

    const nodeC = {
      id: 'node-c',
      node_key: 'node_c',
      provider_type: 'google_drive',
      node_name: 'Google Drive Node C',
      project_identifier: 'drive-c',
      bucket_or_folder_id: 'EDITED_UI_NODE_C_FOLDER',
      status: 'active',
      priority: 1,
      capacity_limit_bytes: 10_000_000_000,
      used_storage_bytes: 0,
      is_active: true,
    } as StorageNodeRecord;

    const provider = new GoogleDriveStorageProvider(nodeC);
    const out = await provider.uploadBlindDocument({
      eventSlug: 'kriti-2027',
      eventFolderName: 'KRITI 2027',
      submissionRound: 'prelims',
      blindFilename: 'Asha Rao - GMC X.pdf',
      mimeType: 'application/pdf',
      bytes: new Uint8Array([37, 80, 68, 70]),
    });

    expect(out.objectPathOrFileId).toBe('UPLOADED_ON_NODE_C');
    expect(searchedParents[0]).toContain("'EDITED_UI_NODE_C_FOLDER' in parents");
    expect(searchedParents[0]).not.toContain('OLD_ENV_NODE_C_FOLDER');
  });

  it('lists Registered Delegates Missing Submissions without KRITI DB keys and completes 1-Click Recovery Upload', async () => {
    render(<SubmissionManagement />);

    fireEvent.click(await screen.findByRole('button', { name: /KRITI Bridge & Reconcile/i }));
    await screen.findByText(/Registered Delegates Missing Submissions/i);

    const recoverBtns = screen.getAllByRole('button', { name: /Recover/i });
    fireEvent.click(recoverBtns[0]);

    const emailInput = screen.getByPlaceholderText('Delegate Email *') as HTMLInputElement;
    expect(emailInput.value.length).toBeGreaterThan(0);

    const primaryInput = screen.getByLabelText('Primary recovery file') as HTMLInputElement;
    const dummyPdf = new File(['%PDF-1.4\n'], 'poster.pdf', { type: 'application/pdf' });
    fireEvent.change(primaryInput, { target: { files: [dummyPdf] } });

    const submitRecoveryBtn = screen.getByRole('button', { name: /Upload & Recover Submission/i });
    fireEvent.click(submitRecoveryBtn);

    await waitFor(() => {
      expect(screen.getByText(/Recovered submission uploaded to node_c/i)).toBeTruthy();
    });
  });
});

