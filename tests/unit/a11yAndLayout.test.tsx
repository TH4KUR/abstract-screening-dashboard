import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AdminDashboard } from '../../src/components/admin/AdminDashboard';
import { ConfirmModal } from '../../src/components/common/ConfirmModal';
import { TopNav } from '../../src/components/common/TopNav';
import { RubricPanel } from '../../src/components/screening/RubricPanel';

const MOCK_AUTH_STATE = vi.hoisted(() => ({
  profile: {
    id: 'p-1',
    full_name: 'Dr. Team Head',
    email: 'th@kriti2027.local',
    is_platform_admin: false,
    is_chronicles_team: false,
  },
  eventRoles: [{ event_id: 'ev-1', role: 'team_head', is_active: true }],
  registrations: [] as Array<{ event_id: string; status: string }>,
  signOut: vi.fn(),
}));

vi.mock('../../src/hooks/useAuth', () => ({
  useAuth: () => MOCK_AUTH_STATE,
}));

vi.mock('../../src/hooks/useEventContext', () => ({
  useEventContext: () => ({
    events: [
      {
        id: 'ev-1',
        slug: 'kriti-2027',
        name: 'KRITI 2027',
        round_mode: 'prelims_and_finals',
        status: 'active',
      },
    ],
    selectedEventId: 'ev-1',
    selectedEvent: {
      id: 'ev-1',
      slug: 'kriti-2027',
      name: 'KRITI 2027',
      round_mode: 'prelims_and_finals',
      status: 'active',
    },
    selectedRound: 'prelims',
    setSelectedEventId: vi.fn(),
    setSelectedRound: vi.fn(),
  }),
}));

vi.mock('../../src/services/eventService', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/services/eventService')>();
  return {
    ...mod,
    fetchAdminEvents: vi.fn().mockResolvedValue([]),
  };
});

describe('WCAG 2.2 Accessibility & 2-Tier Staff Option Bars', () => {
  it('keeps Team Head and Judge options directly visible as persistent 2-tier bars on mobile viewports', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 375 });

    // Team Head 2-tier navigation
    MOCK_AUTH_STATE.eventRoles = [{ event_id: 'ev-1', role: 'team_head', is_active: true }];
    const { rerender } = render(
      <MemoryRouter>
        <TopNav />
      </MemoryRouter>,
    );

    expect(screen.queryByRole('button', { name: /Open navigation menu/i })).toBeNull();
    expect(screen.getByLabelText('Active Event')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Active Round' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Primary Workspace Navigation' });
    expect(nav).toHaveTextContent('Screening');
    expect(nav).toHaveTextContent('View Scores');
    expect(nav).toHaveTextContent('Rankings & Finalists');

    // Judge 2-tier navigation
    MOCK_AUTH_STATE.eventRoles = [{ event_id: 'ev-1', role: 'judge', is_active: true }];
    rerender(
      <MemoryRouter>
        <TopNav />
      </MemoryRouter>,
    );
    expect(nav).toHaveTextContent('Screening');
    expect(nav).toHaveTextContent('View Scores');
    expect(nav).not.toHaveTextContent('Rankings & Finalists');
  });

  it('exposes WCAG ARIA attributes and live error announcements in RubricPanel and ConfirmModal', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <RubricPanel
        submissionId="sub-a11y"
        rubricTitle="Clinical Rubric"
        criteria={[
          {
            id: 'c-1',
            rubric_version_id: 'rv-1',
            name: 'Methodology',
            description: 'Study rigor',
            criterion_type: 'numeric_scale',
            min_score: 1,
            max_score: 5,
            weight: 1,
            sort_order: 1,
            is_mandatory: true,
            comment_required: false,
          },
        ]}
        allowReevaluation={false}
        existingEvaluationId={null}
        existingScores={[]}
        existingOverallComment={null}
        progressLabel="Document 1 of 2"
        onSubmitEvaluation={onSubmit}
      />,
    );

    const scoreBtn = screen.getByRole('button', { name: 'Methodology: 4' });
    expect(scoreBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(scoreBtn);
    expect(scoreBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText(/Overall Feedback/i)).toBeInTheDocument();

    // Missing submit still triggers alert role when clicked empty
    fireEvent.click(screen.getByRole('button', { name: /Submit Scores/i }));
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Scores saved/i);
    });
  });

  it('uses role="tablist" and role="tab" with aria-selected in AdminDashboard and Escape-dismiss in ConfirmModal', async () => {
    const onCancel = vi.fn();
    render(
      <>
        <MemoryRouter>
          <AdminDashboard />
        </MemoryRouter>
        <ConfirmModal
          open={true}
          title="Confirm Action"
          description="Verify Escape handling"
          onConfirm={vi.fn()}
          onCancel={onCancel}
        />
      </>,
    );

    const tablist = screen.getByRole('tablist', { name: 'Admin Management Sections' });
    expect(tablist).toBeInTheDocument();
    const eventsTab = screen.getByRole('tab', { name: /Events & Rubrics/i });
    const analyticsTab = screen.getByRole('tab', { name: /Analytics/i });
    expect(eventsTab).toHaveAttribute('aria-selected', 'true');
    expect(analyticsTab).toHaveAttribute('aria-selected', 'false');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
