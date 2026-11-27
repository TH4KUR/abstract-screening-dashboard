import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '../../src/hooks/useAuth';
import { EdgeFunctionError } from '../../src/services/supabaseClient';

type AuthCallback = (event: string, session: { user: { id: string } } | null) => void;

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  authCallback: null as AuthCallback | null,
  verifyAuthorisedAccess: vi.fn(),
  signOutUser: vi.fn(),
}));

vi.mock('../../src/testing/localSandbox', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/testing/localSandbox')>();
  return {
    ...actual,
    isLocalSandboxActive: () => false,
  };
});

vi.mock('../../src/config/env', () => ({
  isSupabaseConfigured: () => true,
  ENV: {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key',
    LOCAL_TEST_BYPASS: false,
  },
}));

vi.mock('../../src/services/authService', () => ({
  isLocalTestSignedOut: () => false,
  setLocalTestSignedOut: vi.fn(),
  signOutUser: mocks.signOutUser,
  verifyAuthorisedAccess: mocks.verifyAuthorisedAccess,
}));

vi.mock('../../src/services/supabaseClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/supabaseClient')>();
  return {
    ...actual,
    getSupabaseClient: () => ({
      auth: {
        getSession: mocks.getSession,
        onAuthStateChange: (cb: AuthCallback) => {
          mocks.authCallback = cb;
          return {
            data: {
              subscription: {
                unsubscribe: vi.fn(),
              },
            },
          };
        },
      },
    }),
  };
});

function TestWorkspace() {
  const { loading, authenticated, authorised, profile, revalidate } = useAuth();
  const [draftLink, setDraftLink] = useState('');

  if (loading) {
    return <div>Verifying account permissions...</div>;
  }

  if (!authenticated) {
    return <div>Login Page</div>;
  }

  if (!authorised || !profile) {
    return <div>Access Denied</div>;
  }

  return (
    <div>
      <div data-testid="user-email">{profile.email}</div>
      <input
        aria-label="Draft video link"
        value={draftLink}
        onChange={(e) => setDraftLink(e.target.value)}
      />
      <button type="button" onClick={() => void revalidate()}>
        Revalidate
      </button>
    </div>
  );
}

describe('AuthProvider tab-switch session stability', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authCallback = null;
  });

  it('does not set loading=true or unmount child form state on same-user SIGNED_IN / TOKEN_REFRESHED events', async () => {
    const sameSession = { user: { id: 'user-123' } };
    mocks.getSession.mockResolvedValue({ data: { session: sameSession } });
    mocks.verifyAuthorisedAccess.mockResolvedValue({
      authorised: true,
      profile: {
        id: 'prof-1',
        auth_user_id: 'user-123',
        email: 'delegate@example.com',
        full_name: 'Delegate One',
        phone: null,
        college: null,
        department: null,
        is_platform_admin: false,
        is_chronicles_team: false,
        is_active: true,
      },
      eventRoles: [],
      registrations: [],
    });

    render(
      <AuthProvider>
        <TestWorkspace />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('user-email')).toHaveTextContent('delegate@example.com');
    });

    // User types a draft video link in an active form before switching tabs
    const input = screen.getByLabelText('Draft video link') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'https://drive.google.com/file/d/abc123456789/view' } });
    expect(input.value).toBe('https://drive.google.com/file/d/abc123456789/view');

    // Simulate INITIAL_SESSION, TOKEN_REFRESHED, and tab-focus SIGNED_IN for the exact same user
    act(() => {
      mocks.authCallback?.('INITIAL_SESSION', sameSession);
      mocks.authCallback?.('TOKEN_REFRESHED', sameSession);
      mocks.authCallback?.('SIGNED_IN', sameSession);
    });

    expect(screen.queryByText('Verifying account permissions...')).toBeNull();
    expect((screen.getByLabelText('Draft video link') as HTMLInputElement).value).toBe(
      'https://drive.google.com/file/d/abc123456789/view',
    );
    expect(mocks.verifyAuthorisedAccess).toHaveBeenCalledTimes(1);
  });

  it('re-verifies on account switch or explicit 403 revocation, while ignoring transient background errors', async () => {
    const userASession = { user: { id: 'user-A' } };
    const userBSession = { user: { id: 'user-B' } };
    mocks.getSession.mockResolvedValue({ data: { session: userASession } });
    mocks.verifyAuthorisedAccess.mockResolvedValue({
      authorised: true,
      profile: {
        id: 'prof-A',
        auth_user_id: 'user-A',
        email: 'usera@example.com',
        full_name: 'User A',
        phone: null,
        college: null,
        department: null,
        is_platform_admin: false,
        is_chronicles_team: false,
        is_active: true,
      },
      eventRoles: [],
      registrations: [],
    });

    render(
      <AuthProvider>
        <TestWorkspace />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('user-email')).toHaveTextContent('usera@example.com');
    });

    // Transient network error during silent revalidation must keep User A mounted
    mocks.verifyAuthorisedAccess.mockRejectedValueOnce(new Error('Network offline'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Revalidate' }));
    });
    expect(screen.getByTestId('user-email')).toHaveTextContent('usera@example.com');

    // Explicit 403 revocation drops access immediately
    mocks.verifyAuthorisedAccess.mockRejectedValueOnce(
      new EdgeFunctionError('Access denied', 403, 'NOT_AUTHORISED'),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Revalidate' }));
    });
    expect(screen.getByText('Access Denied')).toBeInTheDocument();

    // Switching to User B re-verifies cleanly
    mocks.getSession.mockResolvedValue({ data: { session: userBSession } });
    mocks.verifyAuthorisedAccess.mockResolvedValueOnce({
      authorised: true,
      profile: {
        id: 'prof-B',
        auth_user_id: 'user-B',
        email: 'userb@example.com',
        full_name: 'User B',
        phone: null,
        college: null,
        department: null,
        is_platform_admin: true,
        is_chronicles_team: false,
        is_active: true,
      },
      eventRoles: [],
      registrations: [],
    });

    act(() => {
      mocks.authCallback?.('SIGNED_IN', userBSession);
    });

    await waitFor(() => {
      expect(screen.getByTestId('user-email')).toHaveTextContent('userb@example.com');
    });

    // Explicit sign-out resets back to Login Page
    act(() => {
      mocks.authCallback?.('SIGNED_OUT', null);
    });
    expect(screen.getByText('Login Page')).toBeInTheDocument();
  });
});

