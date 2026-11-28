import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { EventManager } from '../../src/components/admin/EventManager';
import { FinalSubmissionWizard } from '../../src/components/participant/FinalSubmissionWizard';
import { ScreeningWorkspace } from '../../src/components/screening/ScreeningWorkspace';
import { EventRecord, JudgeSubmissionItem } from '../../src/types/domain';

const { MOCK_UPSERT_EVENT, MOCK_SUBMIT_ABSTRACT } = vi.hoisted(() => ({
  MOCK_UPSERT_EVENT: vi.fn(async (payload: Record<string, unknown>) => ({
    id: 'ev-new',
    ...payload,
  })),
  MOCK_SUBMIT_ABSTRACT: vi.fn(async () => ({
    submission: { id: 'sub-new' },
    blind_code: 'AB12C',
  })),
}));

vi.mock('../../src/services/eventService', () => ({
  fetchActiveRubric: vi.fn(async () => null),
  publishNewRubricVersion: vi.fn(),
  upsertEvent: MOCK_UPSERT_EVENT,
}));

vi.mock('../../src/services/submissionService', () => ({
  submitFinalAbstract: MOCK_SUBMIT_ABSTRACT,
  submitDebateVideo: vi.fn(),
  fetchMySubmissions: vi.fn(async () => []),
  reopenFinalSubmission: vi.fn(),
}));

const MOCK_JUDGE_ITEMS: JudgeSubmissionItem[] = [
  {
    submission_id: 'sub-extra-1',
    event_id: 'ev-extra',
    submission_round: 'prelims',
    blind_code: 'XK91M',
    title: 'Dual Upload Clinical Poster',
    department: 'General Medicine',
    status: 'final',
    submission_type: 'document',
    preview_mode: 'drive_preview',
    drive_file_id: 'PRIMARY_FILE_ID',
    drive_preview_url: 'https://drive.google.com/file/d/PRIMARY_FILE_ID/preview',
    drive_url: 'https://drive.google.com/file/d/PRIMARY_FILE_ID/preview',
    submitted_at: new Date().toISOString(),
    structured_content: null,
    extracted_media: null,
    structured_status: 'not_applicable',
    extra_file_heading: 'Presentation Slides',
    extra_drive_file_id: 'EXTRA_SLIDES_ID',
    extra_drive_preview_url: 'https://drive.google.com/file/d/EXTRA_SLIDES_ID/preview',
    extra_original_filename: 'slides.pptx',
    my_evaluation_id: null,
    my_total_weighted_score: null,
    my_overall_comment: null,
    my_evaluated_at: null,
    my_scores: [],
  },
];

vi.mock('../../src/services/evaluationService', () => ({
  triggerChroniclesEventBackfill: vi.fn(async () => ({
    processedCount: 0,
    extractedCount: 0,
    remainingCount: 0,
  })),
  fetchJudgeQueue: vi.fn(async () => MOCK_JUDGE_ITEMS),
  fetchTeamHeadQueue: vi.fn(async () => []),
  fetchTeamHeadDriveFolders: vi.fn(async () => []),
  submitJudgeEvaluation: vi.fn(),
}));

const MOCK_EVENT_WITH_EXTRA: EventRecord = {
  id: 'ev-extra',
  slug: 'poster-symposium',
  name: 'Poster Symposium 2027',
  description: 'Abstract + Presentation Slides',
  round_mode: 'single_round',
  submission_type: 'document',
  preview_mode: 'drive_preview',
  expose_in_chronicles: false,
  requires_abstract_title: true,
  requires_department: true,
  accepted_extensions: ['.doc', '.docx', '.pdf'],
  max_file_size_bytes: 5 * 1024 * 1024,
  submission_deadline: new Date(Date.now() + 86_400_000).toISOString(),
  finals_submission_open: false,
  finals_submission_type: 'document',
  finals_accepted_extensions: ['.doc', '.docx'],
  finals_max_file_size_bytes: 5 * 1024 * 1024,
  finals_deadline: null,
  extra_upload_enabled: true,
  extra_upload_required: true,
  extra_upload_heading: 'Presentation Slides',
  extra_upload_description: 'Upload your final blind PPTX or PDF slide deck.',
  extra_upload_accepted_extensions: ['.ppt', '.pptx', '.pdf'],
  extra_upload_max_file_size_bytes: 10 * 1024 * 1024,
  status: 'active',
  allow_reevaluation: true,
  allow_cross_judge_scores: false,
  created_at: new Date().toISOString(),
};

vi.mock('../../src/hooks/useAuth', () => ({
  useAuth: () => ({
    profile: {
      id: 'prof-1',
      full_name: 'Dr. Evaluator',
      email: 'judge@kriti2027.local',
      is_platform_admin: false,
      is_active: true,
    },
    hasRoleForEvent: (_evId: string, role: string) => role === 'judge',
    registrations: [],
    eventRoles: [],
    signOut: vi.fn(),
  }),
}));

vi.mock('../../src/hooks/useEventContext', () => ({
  useEventContext: () => ({
    events: [MOCK_EVENT_WITH_EXTRA],
    selectedEventId: MOCK_EVENT_WITH_EXTRA.id,
    selectedEvent: MOCK_EVENT_WITH_EXTRA,
    selectedRound: 'prelims' as const,
    setSelectedEventId: vi.fn(),
    setSelectedRound: vi.fn(),
    refreshEvents: vi.fn(async () => undefined),
  }),
}));

describe('EventManager Extended Formats & Extra Upload Config', () => {
  it('saves extended primary formats and additional upload heading, description, and required status', async () => {
    MOCK_UPSERT_EVENT.mockClear();
    const { container } = render(<EventManager />);

    const nameInput = container.querySelector('form input.input') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Poster Contest' } });

    const deadlineInput = container.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    fireEvent.change(deadlineInput, { target: { value: '2027-03-01T10:00' } });

    // Select PDF and PNG formats on primary event formats
    const pdfCheckboxes = screen.getAllByLabelText(/PDF Document \(\.pdf\)/i);
    fireEvent.click(pdfCheckboxes[0]);
    const pngCheckboxes = screen.getAllByLabelText(/PNG Image \(\.png\)/i);
    fireEvent.click(pngCheckboxes[0]);

    // Turn ON Additional File Upload
    fireEvent.click(screen.getByLabelText(/Enable Additional File Upload Option/i));
    fireEvent.change(screen.getByLabelText(/Additional Upload Heading/i), {
      target: { value: 'Presentation Slides' },
    });
    fireEvent.change(screen.getByLabelText(/Additional Upload Description/i), {
      target: { value: 'Attach blind slides without author names.' },
    });
    fireEvent.click(screen.getByLabelText(/Required for submission/i));

    fireEvent.submit(container.querySelector('form')!);

    await waitFor(() => expect(MOCK_UPSERT_EVENT).toHaveBeenCalledTimes(1));
    const payload = MOCK_UPSERT_EVENT.mock.calls[0][0];
    expect(payload.accepted_extensions).toContain('.pdf');
    expect(payload.accepted_extensions).toContain('.png');
    expect(payload.extra_upload_enabled).toBe(true);
    expect(payload.extra_upload_required).toBe(true);
    expect(payload.extra_upload_heading).toBe('Presentation Slides');
    expect(payload.extra_upload_description).toBe('Attach blind slides without author names.');
  });
});

describe('FinalSubmissionWizard Additional Upload Enforcement', () => {
  it('renders custom heading & description and enforces required additional upload before enabling submit', () => {
    render(
      <FinalSubmissionWizard
        event={MOCK_EVENT_WITH_EXTRA}
        submissionRound="prelims"
        onSuccess={vi.fn()}
      />,
    );

    expect(screen.getByText('Presentation Slides')).toBeInTheDocument();
    expect(
      screen.getByText('Upload your final blind PPTX or PDF slide deck.'),
    ).toBeInTheDocument();

    const submitBtn = screen.getByRole('button', { name: /Submit Final Abstract/i });
    fireEvent.change(screen.getByLabelText(/Abstract Title/i), {
      target: { value: 'Clinical Outcome Study' },
    });
    fireEvent.change(screen.getByLabelText(/Medical College \/ Hospital Department/i), {
      target: { value: 'General Medicine' },
    });
    fireEvent.change(screen.getByLabelText(/Upload Final Document/i), {
      target: {
        files: [new File(['%PDF-1.4'], 'abstract.pdf', { type: 'application/pdf' })],
      },
    });
    fireEvent.click(screen.getByRole('checkbox'));

    // Still disabled because Presentation Slides is required
    expect(submitBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Presentation Slides/i), {
      target: {
        files: [
          new File(['pptx'], 'slides.pptx', {
            type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          }),
        ],
      },
    });
    expect(submitBtn).toBeEnabled();
  });
});

describe('ScreeningWorkspace Extra File Switcher', () => {
  it('allows switching between Primary Submission and heading-named extra file preview', async () => {
    render(
      <MemoryRouter>
        <ScreeningWorkspace />
      </MemoryRouter>,
    );

    const primaryTab = await screen.findByRole('tab', { name: /Primary Submission/i });
    const extraTab = screen.getByRole('tab', { name: /Presentation Slides/i });
    expect(primaryTab).toHaveAttribute('aria-selected', 'true');

    const iframe = document.querySelector('.preview-frame-stage iframe') as HTMLIFrameElement;
    expect(iframe.src).toContain('PRIMARY_FILE_ID');

    fireEvent.click(extraTab);
    expect(extraTab).toHaveAttribute('aria-selected', 'true');
    expect((document.querySelector('.preview-frame-stage iframe') as HTMLIFrameElement).src).toContain(
      'EXTRA_SLIDES_ID',
    );
  });
});

