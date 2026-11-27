import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmModal } from '../../src/components/common/ConfirmModal';
import { TopNav } from '../../src/components/common/TopNav';
import { DriveEmbedViewer } from '../../src/components/screening/DriveEmbedViewer';
import { RankingDashboard } from '../../src/components/admin/RankingDashboard';
import { ViewScoresTable } from '../../src/components/scores/ViewScoresTable';
import { resetBodyScrollLockForTest } from '../../src/hooks/useBodyScrollLock';
import {
  localSandbox,
  resetLocalSandbox,
  setLocalTestPersona,
} from '../../src/testing/localSandbox';

const { MOCK_EVENT_DEBATE, MOCK_MULTI_EVENT_JUDGE_AUTH } = vi.hoisted(() => ({
  MOCK_EVENT_DEBATE: {
    id: 'ev-debate',
    slug: 'medical-debate',
    name: 'Medical Debate 2027',
    description: null,
    round_mode: 'single_round' as const,
    submission_type: 'video_link' as const,
    preview_mode: 'drive_preview' as const,
    expose_in_chronicles: false,
    requires_abstract_title: true,
    requires_department: true,
    accepted_extensions: [],
    max_file_size_bytes: 5 * 1024 * 1024,
    submission_deadline: new Date(Date.now() + 86_400_000).toISOString(),
    finals_submission_open: false,
    finals_submission_type: 'video_link' as const,
    finals_accepted_extensions: [],
    finals_max_file_size_bytes: 5 * 1024 * 1024,
    finals_deadline: null,
    status: 'active' as const,
    allow_reevaluation: true,
    allow_cross_judge_scores: false,
    created_at: new Date().toISOString(),
  },
  MOCK_MULTI_EVENT_JUDGE_AUTH: {
    profile: {
      id: 'prof-judge',
      full_name: 'Dr. Multi Event',
      email: 'multi@kriti2027.local',
      is_platform_admin: false,
      is_chronicles_team: false,
    },
    eventRoles: [
      {
        id: 'role-kriti',
        event_id: 'ev-kriti',
        profile_id: 'prof-judge',
        role: 'judge' as const,
        is_active: true,
      },
    ],
    registrations: [],
    signOut: vi.fn(),
    hasRoleForEvent: (eventId: string, role: string) => eventId === 'ev-kriti' && role === 'judge',
  },
}));

vi.mock('../../src/hooks/useAuth', () => ({
  useAuth: () => MOCK_MULTI_EVENT_JUDGE_AUTH,
}));

vi.mock('../../src/hooks/useEventContext', () => ({
  useEventContext: () => ({
    events: [MOCK_EVENT_DEBATE],
    selectedEventId: MOCK_EVENT_DEBATE.id,
    selectedEvent: MOCK_EVENT_DEBATE,
    selectedRound: 'prelims' as const,
    setSelectedEventId: vi.fn(),
    setSelectedRound: vi.fn(),
    refreshEvents: vi.fn(),
  }),
}));

vi.mock('../../src/services/rankingService', () => ({
  fetchEventRankings: vi.fn(() => {
    throw new Error('Should not call fetchEventRankings when user lacks Team Head role on selected event');
  }),
  fetchRankingJudgeStats: vi.fn(() => {
    throw new Error('Should not call fetchRankingJudgeStats when user lacks Team Head role on selected event');
  }),
  bulkExcludeIncompleteJudges: vi.fn(),
  publishShortlistNotifications: vi.fn(),
  revokeAllPublishedFinalists: vi.fn(),
  revokeIndividualFinalist: vi.fn(),
  setRankingJudgeExclusion: vi.fn(),
  toggleIndividualFinalist: vi.fn(),
  updateFinalistsBatchRange: vi.fn(),
}));

describe('Section 18 & 19: RBAC Boundaries & Modal Scroll Isolation', () => {
  beforeEach(() => {
    resetLocalSandbox();
    resetBodyScrollLockForTest();
  });

  afterEach(() => {
    resetBodyScrollLockForTest();
  });

  it('scopes accessible events by role/registration/chronicles and enforces sandbox server-style guards', () => {
    setLocalTestPersona('team_head');
    const teamHeadEvents = localSandbox.fetchAccessibleEvents().map((e) => e.id);
    expect(teamHeadEvents).toEqual(expect.arrayContaining(['ev-kriti', 'ev-workshop']));
    expect(teamHeadEvents).not.toContain('ev-debate');
    expect(() => localSandbox.fetchTeamHeadQueue('ev-debate', 'prelims')).toThrow(/Forbidden/i);
    expect(() => localSandbox.fetchChroniclesSubmissions('ev-kriti', 'prelims')).toThrow(/Forbidden/i);

    setLocalTestPersona('chronicles_team');
    const chroniclesEvents = localSandbox.fetchAccessibleEvents().map((e) => e.id);
    expect(chroniclesEvents).toEqual(expect.arrayContaining(['ev-kriti', 'ev-workshop']));
    expect(chroniclesEvents).not.toContain('ev-debate');
    expect(() => localSandbox.fetchEventRankings('ev-kriti', 'prelims')).toThrow(/Forbidden/i);

    setLocalTestPersona('judge');
    expect(() =>
      localSandbox.setRankingJudgeExclusion({
        eventId: 'ev-kriti',
        round: 'prelims',
        judgeProfileId: 'prof-judge',
        excluded: true,
      }),
    ).toThrow(/Forbidden/i);
  });

  it('rejects whitelisted accounts whose active roles and registrations have all been revoked', () => {
    setLocalTestPersona('team_head');
    const headRoles = localSandbox.fetchEventRoles('ev-kriti').filter((r) => r.profile_id === 'prof-head');
    const workshopRoles = localSandbox
      .fetchEventRoles('ev-workshop')
      .filter((r) => r.profile_id === 'prof-head');

    setLocalTestPersona('admin');
    for (const r of [...headRoles, ...workshopRoles]) {
      localSandbox.revokeEventRole(r.id);
    }

    setLocalTestPersona('team_head');
    expect(() => localSandbox.verifyAccess()).toThrow(/no active event registrations or staff roles/i);
  });

  it('hides dead Dashboard nav link for non-delegate staff and blocks unauthorized event views without RPC errors', () => {
    render(
      <MemoryRouter>
        <TopNav />
        <ViewScoresTable />
        <RankingDashboard />
      </MemoryRouter>,
    );

    expect(screen.queryByRole('link', { name: 'Dashboard' })).not.toBeInTheDocument();
    expect(
      screen.getByText(/You do not hold a Judge or Team Head assignment for/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Team Head or Administrator permission is required to view rankings for/i),
    ).toBeInTheDocument();
  });

  it('locks body scroll safely even across nested overlays (modal + fullscreen preview)', () => {
    const { rerender, unmount } = render(
      <>
        <ConfirmModal
          open={true}
          title="Confirm Action"
          description="Verify lock"
          onConfirm={vi.fn()}
          onCancel={vi.fn()}
        />
        <DriveEmbedViewer
          previewUrl="https://drive.google.com/file/d/SAMPLE/preview"
          fileId="SAMPLE"
          title="Doc"
        />
      </>,
    );

    expect(document.body.classList.contains('modal-scroll-locked')).toBe(true);
    expect(document.documentElement.classList.contains('modal-scroll-locked')).toBe(true);

    // Enter nested fullscreen inside DriveEmbedViewer
    fireEvent.click(screen.getByRole('button', { name: /Enter Fullscreen/i }));
    expect(document.body.classList.contains('modal-scroll-locked')).toBe(true);

    // Close ConfirmModal while fullscreen remains open -> scroll MUST remain locked
    rerender(
      <>
        <ConfirmModal
          open={false}
          title="Confirm Action"
          description="Verify lock"
          onConfirm={vi.fn()}
          onCancel={vi.fn()}
        />
        <DriveEmbedViewer
          previewUrl="https://drive.google.com/file/d/SAMPLE/preview"
          fileId="SAMPLE"
          title="Doc"
        />
      </>,
    );
    expect(document.body.classList.contains('modal-scroll-locked')).toBe(true);

    // Exit fullscreen -> last lock releases cleanly
    fireEvent.click(screen.getByRole('button', { name: /Exit Fullscreen/i }));
    expect(document.body.classList.contains('modal-scroll-locked')).toBe(false);
    expect(document.documentElement.classList.contains('modal-scroll-locked')).toBe(false);
    unmount();
  });
});

