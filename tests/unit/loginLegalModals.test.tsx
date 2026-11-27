import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AccessDeniedPage } from '../../src/components/auth/AccessDeniedPage';
import { LoginPage } from '../../src/components/auth/LoginPage';
import { TopNav } from '../../src/components/common/TopNav';
import { ParticipantDashboard } from '../../src/components/participant/ParticipantDashboard';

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
      id: 'prof-delegate',
      full_name: 'Adithya Delegate',
      email: 'delegate@kriti2027.local',
      is_platform_admin: false,
      is_chronicles_team: false,
    },
    eventRoles: [],
    registrations: [],
    authError: null,
    signOut: vi.fn(),
  }),
}));

vi.mock('../../src/hooks/useEventContext', () => ({
  useEventContext: () => ({
    events: [],
    selectedEventId: '',
    selectedEvent: null,
    selectedRound: 'prelims' as const,
    setSelectedEventId: vi.fn(),
    setSelectedRound: vi.fn(),
  }),
}));

describe('MIT License, Copyright LinkedIn Link & Login-Only Privacy / Disclosure Modals', () => {
  it('renders copyright linked to LinkedIn plus Privacy Policy and Disclosure modals directly below sign-in on LoginPage', () => {
    render(<LoginPage />);

    const signInBtn = screen.getByRole('button', { name: /Simulated Google Sign-In/i });
    const authorLink = screen.getByRole('link', { name: 'Deekshith Vodela' });
    expect(authorLink).toHaveAttribute('href', 'https://www.linkedin.com/in/deekshithvodela/');
    expect(authorLink).toHaveAttribute('target', '_blank');
    expect(authorLink).toHaveAttribute('rel', 'noopener noreferrer');

    // Confirm footer appears below the Sign in button in DOM order
    expect(
      Boolean(signInBtn.compareDocumentPosition(authorLink) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    // Open Privacy Policy modal
    const privacyBtn = screen.getByRole('button', { name: 'Privacy Policy' });
    expect(privacyBtn).toHaveStyle({ minHeight: '36px' });
    fireEvent.click(privacyBtn);
    const privacyDialog = screen.getByRole('dialog', { name: /Privacy Policy/i });
    expect(privacyDialog).toBeInTheDocument();
    expect(screen.getByText(/Strictly Blinded Judging/i)).toBeInTheDocument();
    expect(privacyDialog.querySelectorAll('code').length).toBeGreaterThanOrEqual(2);

    // Close via Close button
    fireEvent.click(screen.getByRole('button', { name: /Close Privacy Policy dialog/i }));
    expect(screen.queryByRole('dialog')).toBeNull();

    // Open Disclosure modal and close via Escape
    const disclosureBtn = screen.getByRole('button', { name: 'Disclosure' });
    fireEvent.click(disclosureBtn);
    expect(screen.getByRole('dialog', { name: /Platform & Legal Disclosure/i })).toBeInTheDocument();
    expect(screen.getByText(/Permanent Lock & Audit Logging/i)).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not render copyright, Privacy Policy, or Disclosure links anywhere outside the login screen', () => {
    render(
      <MemoryRouter>
        <TopNav />
        <ParticipantDashboard />
        <AccessDeniedPage />
      </MemoryRouter>,
    );

    expect(screen.queryByText(/Deekshith Vodela/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Privacy Policy' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Disclosure' })).toBeNull();
  });
});

