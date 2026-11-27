import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ParticipantDashboard } from '../../src/components/participant/ParticipantDashboard';
import { SubmissionReceiptCard } from '../../src/components/participant/SubmissionReceiptCard';
import { SUBMISSION_STATUS_LABELS, toParticipantFacingStatus } from '../../src/config/constants';
import { localSandbox, resetLocalSandbox, setLocalTestPersona } from '../../src/testing/localSandbox';
import { EventRecord, EventRegistration } from '../../src/types/domain';
import { ParticipantSubmissionView } from '../../src/services/submissionService';

const { MOCK_EVENT, MOCK_SUBMISSIONS_REF, MOCK_REGISTRATIONS_REF } = vi.hoisted(() => ({
  MOCK_EVENT: {
    id: 'ev-kriti',
    slug: 'kriti-2027',
    name: 'KRITI 2027',
    description: 'Annual Research Competition',
    round_mode: 'prelims_and_finals' as const,
    submission_type: 'document' as const,
    preview_mode: 'drive_preview' as const,
    expose_in_chronicles: true,
    requires_abstract_title: true,
    requires_department: true,
    accepted_extensions: ['.doc', '.docx'],
    max_file_size_bytes: 5 * 1024 * 1024,
    submission_deadline: new Date(Date.now() + 86_400_000).toISOString(),
    finals_submission_open: false,
    finals_submission_type: 'document' as const,
    finals_accepted_extensions: ['.doc', '.docx'],
    finals_max_file_size_bytes: 5 * 1024 * 1024,
    finals_deadline: null,
    status: 'active' as const,
    allow_reevaluation: true,
    allow_cross_judge_scores: false,
    created_at: new Date().toISOString(),
  } satisfies EventRecord,
  MOCK_SUBMISSIONS_REF: { current: [] as ParticipantSubmissionView[] },
  MOCK_REGISTRATIONS_REF: { current: [] as EventRegistration[] },
}));

vi.mock('../../src/hooks/useAuth', () => ({
  useAuth: () => ({
    profile: {
      id: 'prof-delegate',
      full_name: 'Adithya Delegate',
      email: 'delegate@kriti2027.local',
      department: 'Psychiatry',
      is_platform_admin: false,
      is_chronicles_team: false,
    },
    registrations: MOCK_REGISTRATIONS_REF.current,
    eventRoles: [],
    signOut: vi.fn(),
    hasRoleForEvent: () => false,
  }),
}));

vi.mock('../../src/hooks/useEventContext', () => ({
  useEventContext: () => ({
    events: [MOCK_EVENT],
    selectedEventId: MOCK_EVENT.id,
    selectedEvent: MOCK_EVENT,
    selectedRound: 'prelims' as const,
    setSelectedEventId: vi.fn(),
    setSelectedRound: vi.fn(),
    refreshEvents: vi.fn(),
  }),
}));

vi.mock('../../src/services/submissionService', () => ({
  fetchMySubmissions: vi.fn(async () => MOCK_SUBMISSIONS_REF.current),
}));

describe('Publishable Evaluation Completed Status & Shortlist Coupling', () => {
  beforeEach(() => {
    resetLocalSandbox();
  });

  it('toParticipantFacingStatus clamps internal evaluation states unless shortlist is published', () => {
    expect(toParticipantFacingStatus('under_evaluation', false)).toBe('final');
    expect(toParticipantFacingStatus('evaluation_completed', false)).toBe('final');
    expect(toParticipantFacingStatus('evaluation_completed', true)).toBe('evaluation_completed');
    expect(toParticipantFacingStatus('under_evaluation', true)).toBe('final');
    expect(toParticipantFacingStatus('administratively_reopened', false)).toBe(
      'administratively_reopened',
    );
    expect(toParticipantFacingStatus('not_submitted', false)).toBe('not_submitted');
  });

  it('never auto-updates submissions.status when a judge scores, and publishes evaluation_completed ONLY for shortlisted finalists', () => {
    // Sign in as judge and submit an evaluation on sub-k2 (Community Screening, non-shortlisted participant prof-p2)
    setLocalTestPersona('judge');
    const queueBefore = localSandbox.fetchJudgeQueue('ev-kriti', 'prelims');
    const targetSub = queueBefore.find((q) => q.blind_code === 'M4X9B');
    expect(targetSub).toBeDefined();

    localSandbox.submitJudgeEvaluation({
      submissionId: targetSub!.submission_id,
      drafts: {
        'crit-k1': { score_numeric: 8 },
        'crit-k2': { score_numeric: 8 },
        'crit-k3': { score_numeric: 8 },
        'crit-k4': { score_numeric: 8 },
      },
      isReevaluation: false,
    });

    // Delegate views before shortlist publish must remain on 'final' ('Final submission received')
    setLocalTestPersona('participant');
    const delegateSubsBefore = localSandbox.fetchMySubmissions();
    const kritiDelegateSubBefore = delegateSubsBefore.find((s) => s.event_id === 'ev-kriti');
    expect(kritiDelegateSubBefore?.status).toBe('final');

    // Admin analytics must still count active judge evaluations without relying on submission.status
    setLocalTestPersona('admin');
    const analytics = localSandbox.fetchEventAnalytics('ev-kriti', 'prelims');
    expect(analytics.completed_evaluations).toBeGreaterThan(0);

    // Admin publishes shortlist: reg-1 (prof-delegate) is_finalist=true; reg-4 (prof-p2) & reg-5 (prof-p3) are false
    const pub = localSandbox.publishShortlistNotifications('ev-kriti');
    expect(pub.publishedCount).toBe(1);

    // Shortlisted delegate now has status 'evaluation_completed' + finalist_published=true
    setLocalTestPersona('participant');
    const shortlistedAfter = localSandbox
      .fetchMySubmissions()
      .find((s) => s.event_id === 'ev-kriti');
    expect(shortlistedAfter?.status).toBe('evaluation_completed');

    // Non-shortlisted participants' submissions remain untouched ('final')
    setLocalTestPersona('admin');
    const rankingsAfter = localSandbox.fetchEventRankings('ev-kriti', 'prelims');
    const nonFinalistRow = rankingsAfter.find((r) => !r.is_finalist);
    expect(nonFinalistRow?.submission_status).toBe('final');
    const finalistRow = rankingsAfter.find((r) => r.is_finalist);
    expect(finalistRow?.submission_status).toBe('evaluation_completed');
    expect(finalistRow?.finalist_published).toBe(true);

    // Revoking published shortlist reverts finalist submission back to 'final'
    const revoked = localSandbox.revokeAllPublishedFinalists('ev-kriti');
    expect(revoked.revokedCount).toBe(1);
    const rankingsRevoked = localSandbox.fetchEventRankings('ev-kriti', 'prelims');
    const finalistAfterRevoke = rankingsRevoked.find((r) => r.is_finalist);
    expect(finalistAfterRevoke?.finalist_published).toBe(false);
    expect(finalistAfterRevoke?.submission_status).toBe('final');
  });

  it('SubmissionReceiptCard and ParticipantDashboard hide Evaluation Completed for non-shortlisted or unpublished delegates', async () => {
    const baseSub: ParticipantSubmissionView = {
      id: 'sub-1',
      event_id: MOCK_EVENT.id,
      submission_round: 'prelims',
      title: 'Emotional Attachment Study',
      department: 'Psychiatry',
      blind_code: 'A7K2P',
      status: 'evaluation_completed',
      submission_version: 1,
      is_locked: true,
      drive_file_id: 'file-1',
      drive_url: 'about:blank',
      submitted_at: new Date().toISOString(),
      reopen_reason: null,
    };

    const { rerender, unmount: unmountReceipt } = render(
      <SubmissionReceiptCard
        event={MOCK_EVENT}
        submission={baseSub}
        isShortlistPublished={false}
        onOpenViewer={vi.fn()}
      />,
    );

    expect(screen.getByText(SUBMISSION_STATUS_LABELS.final)).toBeInTheDocument();
    expect(screen.queryByText(SUBMISSION_STATUS_LABELS.evaluation_completed)).toBeNull();

    rerender(
      <SubmissionReceiptCard
        event={MOCK_EVENT}
        submission={baseSub}
        isShortlistPublished={true}
        onOpenViewer={vi.fn()}
      />,
    );
    expect(screen.getByText(SUBMISSION_STATUS_LABELS.evaluation_completed)).toBeInTheDocument();
    unmountReceipt();

    // Non-shortlisted delegate in ParticipantDashboard
    MOCK_SUBMISSIONS_REF.current = [baseSub];
    MOCK_REGISTRATIONS_REF.current = [
      {
        id: 'reg-non-shortlist',
        event_id: MOCK_EVENT.id,
        profile_id: 'prof-delegate',
        registration_source: 'import',
        status: 'active',
        is_finalist: false,
        finalist_published: false,
        finalist_selected_at: null,
        finalist_selection_method: null,
        finalist_note: null,
        events: MOCK_EVENT,
      },
    ];

    const dash = render(<ParticipantDashboard />);
    const finalBadges = await dash.findAllByText(SUBMISSION_STATUS_LABELS.final);
    expect(finalBadges.length).toBeGreaterThanOrEqual(2);
    expect(dash.queryByText(SUBMISSION_STATUS_LABELS.evaluation_completed)).toBeNull();
    expect(dash.queryByText(/Shortlisted Finalist/i)).toBeNull();
    dash.unmount();

    // Published shortlisted finalist in ParticipantDashboard sees Evaluation completed + Shortlisted Finalist
    MOCK_REGISTRATIONS_REF.current = [
      {
        id: 'reg-shortlisted',
        event_id: MOCK_EVENT.id,
        profile_id: 'prof-delegate',
        registration_source: 'import',
        status: 'active',
        is_finalist: true,
        finalist_published: true,
        finalist_selected_at: new Date().toISOString(),
        finalist_selection_method: 'group_range',
        finalist_note: null,
        events: MOCK_EVENT,
      },
    ];
    const dashPublished = render(<ParticipantDashboard />);
    const evalBadges = await dashPublished.findAllByText(SUBMISSION_STATUS_LABELS.evaluation_completed);
    expect(evalBadges.length).toBe(2);
    expect(dashPublished.getByText(/Shortlisted Finalist/i)).toBeInTheDocument();
  });
});
