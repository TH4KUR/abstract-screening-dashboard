import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TopNav } from '../../src/components/common/TopNav';
import { DriveEmbedViewer } from '../../src/components/screening/DriveEmbedViewer';
import { TeamHeadSidebar } from '../../src/components/screening/TeamHeadSidebar';

vi.mock('../../src/hooks/useAuth', () => ({
  useAuth: () => ({
    profile: {
      id: 'prof-admin',
      full_name: 'Dr. Admin Coordinator',
      email: 'admin@kriti2027.local',
      is_platform_admin: true,
      is_chronicles_team: true,
    },
    eventRoles: [],
    registrations: [],
    signOut: vi.fn(),
  }),
}));

const { MOCK_SET_ROUND, MOCK_SET_EVENT, MOCK_CTX_REF } = vi.hoisted(() => ({
  MOCK_SET_ROUND: vi.fn(),
  MOCK_SET_EVENT: vi.fn(),
  MOCK_CTX_REF: {
    current: {
      events: [
        {
          id: 'ev-kriti',
          slug: 'kriti-2027',
          name: 'KRITI 2027',
          round_mode: 'prelims_and_finals',
          status: 'active',
        },
        {
          id: 'ev-single',
          slug: 'clinical-case-series',
          name: 'Clinical Case Series 2027',
          round_mode: 'single_round',
          status: 'active',
        },
      ],
      selectedEventId: 'ev-kriti',
      selectedEvent: {
        id: 'ev-kriti',
        slug: 'kriti-2027',
        name: 'KRITI 2027',
        round_mode: 'prelims_and_finals',
        status: 'active',
      },
      selectedRound: 'prelims' as 'prelims' | 'finals',
    },
  },
}));

vi.mock('../../src/hooks/useEventContext', () => ({
  useEventContext: () => ({
    ...MOCK_CTX_REF.current,
    setSelectedEventId: MOCK_SET_EVENT,
    setSelectedRound: MOCK_SET_ROUND,
  }),
}));

describe('Mobile & Responsive UI Behaviour', () => {
  const originalInnerWidth = window.innerWidth;

  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    });
  });

  it('renders persistent 2-tier option bars across viewports with no hamburger menu hiding nav options for admins, team heads, or judges', () => {
    MOCK_SET_ROUND.mockClear();
    MOCK_CTX_REF.current.selectedEventId = 'ev-kriti';
    MOCK_CTX_REF.current.selectedEvent = MOCK_CTX_REF.current.events[0];

    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 375,
    });

    const { rerender } = render(
      <MemoryRouter>
        <TopNav />
      </MemoryRouter>,
    );

    // No hamburger button hides Tier 1 context or Tier 2 workspace options
    expect(screen.queryByRole('button', { name: /Open navigation menu/i })).toBeNull();
    expect(screen.getByLabelText('Active Event')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Active Round' })).toBeInTheDocument();

    const prelimsBtn = screen.getByRole('button', { name: 'Prelims' });
    const finalsBtn = screen.getByRole('button', { name: 'Finals' });
    expect(prelimsBtn).toHaveAttribute('aria-pressed', 'true');
    expect(finalsBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(finalsBtn);
    expect(MOCK_SET_ROUND).toHaveBeenCalledWith('finals');

    const nav = screen.getByRole('navigation', { name: 'Primary Workspace Navigation' });
    expect(nav).toHaveTextContent('Screening');
    expect(nav).toHaveTextContent('View Scores');
    expect(nav).toHaveTextContent('Rankings & Finalists');
    expect(nav).toHaveTextContent('Admin');

    // Single-round events render Single Round pill in fixed slot
    MOCK_CTX_REF.current.selectedEventId = 'ev-single';
    MOCK_CTX_REF.current.selectedEvent = MOCK_CTX_REF.current.events[1];
    rerender(
      <MemoryRouter>
        <TopNav />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText('Active Round')).toHaveTextContent('Single Round');
  });

  it('opens TeamHeadSidebar as a floating portaled drawer on mobile without replacing trigger button, and closes on select or Escape', () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 375,
    });
    const onSelect = vi.fn();

    render(
      <TeamHeadSidebar
        submissions={[
          {
            submission_id: 'sub-1',
            event_id: 'ev-kriti',
            submission_round: 'prelims',
            participant_id: 'p1',
            participant_name: 'Adithya Delegate',
            participant_email: 'delegate@example.com',
            phone: null,
            college: 'OMC',
            department: 'General Medicine',
            blind_code: 'A7K2P',
            title: 'Long Study Title For Mobile Truncation Testing',
            status: 'final',
            is_locked: true,
            is_finalist: false,
            submission_version: 1,
            submission_type: 'document',
            preview_mode: 'drive_preview',
            drive_file_id: null,
            drive_preview_url: null,
            drive_url: null,
            submitted_at: new Date().toISOString(),
            reopen_reason: null,
            structured_content: null,
            extracted_media: null,
            structured_status: 'not_applicable',
            evaluations: [],
          },
        ]}
        selectedSubmissionId="sub-1"
        onSelectSubmission={onSelect}
      />,
    );

    const expandBtn = screen.getByRole('button', { name: /Explore Participants \(1\)/i });
    expect(expandBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('team-head-drawer-backdrop')).toBeNull();

    fireEvent.click(expandBtn);
    // Trigger remains in-flow (0px shift) while floating drawer portals into document.body
    expect(screen.getByRole('button', { name: /Explore Participants \(1\)/i })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByTestId('team-head-drawer-backdrop')).toBeInTheDocument();
    expect(
      screen.getByRole('dialog', { name: /Explore Participants Drawer/i }),
    ).toBeInTheDocument();

    // Selecting a participant fires callback and closes floating drawer automatically
    fireEvent.click(screen.getByText('Adithya Delegate'));
    expect(onSelect).toHaveBeenCalledWith('sub-1');
    expect(screen.queryByTestId('team-head-drawer-backdrop')).toBeNull();

    // Reopen and close with Escape
    fireEvent.click(screen.getByRole('button', { name: /Explore Participants \(1\)/i }));
    expect(screen.getByTestId('team-head-drawer-backdrop')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('team-head-drawer-backdrop')).toBeNull();
  });

  it('portals DriveEmbedViewer fullscreen to document.body and closes via button or Escape with non-overlapping toolbar', () => {
    const { container } = render(
      <DriveEmbedViewer
        previewUrl="https://drive.google.com/file/d/SAMPLE/preview"
        fileId="SAMPLE"
        title="Sample Video Preview"
        isVideo
      />,
    );

    const frameBox = container.querySelector('.preview-frame-box.is-video');
    const toolbar = container.querySelector('.preview-frame-toolbar');
    const stage = container.querySelector('.preview-frame-stage');
    expect(frameBox).not.toBeNull();
    expect(toolbar).not.toBeNull();
    expect(stage).not.toBeNull();
    expect(stage?.contains(toolbar as Node)).toBe(false);
    expect(screen.queryByText(/Google Drive Video Preview/i)).toBeNull();

    const enterBtn = screen.getByRole('button', { name: /Enter Fullscreen/i });
    fireEvent.click(enterBtn);

    const exitBtn = screen.getByRole('button', { name: /Exit Fullscreen/i });
    expect(exitBtn).toHaveTextContent('Exit Fullscreen');
    expect(document.body.querySelector('.preview-frame-box.fullscreen')).not.toBeNull();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(document.body.querySelector('.preview-frame-box.fullscreen')).toBeNull();
  });
});

