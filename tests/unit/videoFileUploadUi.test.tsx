import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { EventManager } from '../../src/components/admin/EventManager';
import { FinalSubmissionWizard } from '../../src/components/participant/FinalSubmissionWizard';
import { ScreeningWorkspace } from '../../src/components/screening/ScreeningWorkspace';
import { DEFAULT_VIDEO_EXTENSIONS } from '../../src/config/fileTypes';
import { EventRecord, JudgeSubmissionItem } from '../../src/types/domain';

const { MOCK_UPSERT_EVENT, MOCK_SUBMIT_VIDEO_FILE, MOCK_SUBMIT_DEBATE_VIDEO } = vi.hoisted(() => ({
  MOCK_UPSERT_EVENT: vi.fn(async (payload: Partial<EventRecord>) => ({
    id: 'ev-video-new',
    ...payload,
  })),
  MOCK_SUBMIT_VIDEO_FILE: vi.fn(
    async (params: { onProgress?: (pct: number) => void }) => {
      params.onProgress?.(45);
      params.onProgress?.(100);
      return {
        submission: { id: 'sub-video-file-1' },
        blind_code: 'VF99Z',
      };
    },
  ),
  MOCK_SUBMIT_DEBATE_VIDEO: vi.fn(async () => ({
    submission: { id: 'sub-video-link-1' },
    blind_code: 'VL11A',
  })),
}));

vi.mock('../../src/services/eventService', () => ({
  fetchActiveRubric: vi.fn(async () => null),
  publishNewRubricVersion: vi.fn(),
  upsertEvent: MOCK_UPSERT_EVENT,
}));

vi.mock('../../src/services/submissionService', () => ({
  submitFinalAbstract: vi.fn(),
  submitDebateVideo: MOCK_SUBMIT_DEBATE_VIDEO,
  submitDirectVideoFile: MOCK_SUBMIT_VIDEO_FILE,
  uploadLateExtraFiles: vi.fn(),
  fetchMySubmissions: vi.fn(async () => []),
  reopenFinalSubmission: vi.fn(),
}));

vi.mock('../../src/hooks/useEventContext', () => ({
  useEventContext: () => ({
    events: [BASE_VIDEO_FILE_EVENT],
    selectedEventId: BASE_VIDEO_FILE_EVENT.id,
    selectedEvent: BASE_VIDEO_FILE_EVENT,
    selectedRound: 'prelims' as const,
    setSelectedEventId: vi.fn(),
    setSelectedRound: vi.fn(),
    refreshEvents: vi.fn(async () => undefined),
  }),
}));

vi.mock('../../src/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'user-1', email: 'user@example.com' },
    profile: {
      id: 'user-1',
      email: 'user@example.com',
      full_name: 'Dr. Test User',
      role: 'judge',
      is_admin: true,
      is_platform_admin: true,
      is_active: true,
      is_chronicles_team: false,
    },
    hasRoleForEvent: (_evId: string, role: string) => role === 'judge',
    roles: [{ id: 'r1', profile_id: 'user-1', event_id: 'ev-video-1', role: 'judge', is_active: true }],
    eventRoles: [{ id: 'r1', profile_id: 'user-1', event_id: 'ev-video-1', role: 'judge', is_active: true }],
    registrations: [],
    signOut: vi.fn(),
  }),
}));

vi.mock('../../src/services/evaluationService', () => ({
  fetchJudgeQueue: vi.fn(async (): Promise<JudgeSubmissionItem[]> => [
    {
      submission_id: 'sub-vf-1',
      event_id: 'ev-video-1',
      submission_round: 'prelims',
      blind_code: 'VF99Z',
      title: 'Laparoscopic Suturing Demo',
      department: 'General Surgery',
      status: 'final',
      submission_type: 'video_file',
      preview_mode: 'drive_preview',
      drive_file_id: 'VIDEO_FILE_DRIVE_ID',
      drive_preview_url: 'https://drive.google.com/file/d/VIDEO_FILE_DRIVE_ID/preview',
      drive_url: 'https://drive.google.com/file/d/VIDEO_FILE_DRIVE_ID/view',
      submitted_at: new Date().toISOString(),
      structured_content: null,
      extracted_media: null,
      structured_status: 'not_applicable',
      extra_files: [
        {
          slot_key: 'slot-1',
          heading: 'Consent Form',
          drive_file_id: 'EXTRA_DOC_ID',
          drive_preview_url: 'https://drive.google.com/file/d/EXTRA_DOC_ID/preview',
          original_filename: 'consent.pdf',
        },
      ],
      my_evaluation_id: null,
      my_total_weighted_score: null,
      my_overall_comment: null,
      my_evaluated_at: null,
      my_scores: [],
    },
  ]),
  fetchTeamHeadQueue: vi.fn(async () => []),
  fetchTeamHeadDriveFolders: vi.fn(async () => []),
  submitJudgeEvaluation: vi.fn(),
  triggerChroniclesEventBackfill: vi.fn(async () => ({ extractedCount: 0, remainingCount: 0, processedCount: 0 })),
}));

const BASE_VIDEO_FILE_EVENT: EventRecord = {
  id: 'ev-video-1',
  slug: 'surgical-video',
  name: 'Surgical Video Showcase',
  description: null,
  round_mode: 'single_round',
  submission_type: 'video_file',
  preview_mode: 'drive_preview',
  expose_in_chronicles: false,
  requires_abstract_title: true,
  requires_department: true,
  accepted_extensions: DEFAULT_VIDEO_EXTENSIONS,
  max_file_size_bytes: 5 * 1024 * 1024,
  video_max_file_size_bytes: 25 * 1024 * 1024,
  submission_deadline: new Date(Date.now() + 86400000).toISOString(),
  finals_submission_open: false,
  finals_submission_type: 'document',
  finals_accepted_extensions: ['.doc', '.docx'],
  finals_max_file_size_bytes: 5 * 1024 * 1024,
  finals_video_max_file_size_bytes: 100 * 1024 * 1024,
  finals_deadline: null,
  status: 'active',
  allow_reevaluation: true,
  allow_cross_judge_scores: false,
  created_at: new Date().toISOString(),
};

describe('Direct Video File Upload (video_file) & Preserved Drive Link (video_link)', () => {
  it('shows dedicated Max Video File Size selector ONLY when video_file is selected in EventManager', async () => {
    const { container } = render(<EventManager />);

    // Create Event form is closed by default until "+ Create New Event" is clicked
    expect(container.querySelector('form')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Create New Event/i }));

    // Default is 'document' -> video size selector must not exist, document size input exists
    expect(screen.queryByText(/Max Video File Size \(Prelims \/ Main\)/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Max File Size \(MB\)/i)).toBeInTheDocument();

    const selects = container.querySelectorAll('select');
    const subTypeSelect = Array.from(selects).find((s) =>
      Array.from(s.options).some((o) => o.value === 'video_file'),
    )!;

    // Switch to video_link -> neither document size nor video size selector should be shown
    fireEvent.change(subTypeSelect, { target: { value: 'video_link' } });
    expect(screen.queryByText(/Max Video File Size \(Prelims \/ Main\)/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Max File Size \(MB\)$/i)).not.toBeInTheDocument();

    // Switch to video_file -> dedicated video max size selector appears with 25..500 MB presets
    fireEvent.change(subTypeSelect, { target: { value: 'video_file' } });
    expect(screen.getByText(/Max Video File Size \(Prelims \/ Main\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Accepted Video Formats \(Prelims \/ Main Round\)/i)).toBeInTheDocument();

    const videoSizeSelect = Array.from(container.querySelectorAll('select')).find((s) =>
      Array.from(s.options).some((o) => o.textContent === '200 MB'),
    )!;
    fireEvent.change(videoSizeSelect, { target: { value: '200' } });

    const nameInput = container.querySelector('input[required]') as HTMLInputElement;
    const deadlineInput = container.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Video Event Test' } });
    fireEvent.change(deadlineInput, { target: { value: '2027-02-01T12:00' } });

    fireEvent.click(screen.getByRole('button', { name: /Create Event/i }));

    await waitFor(() => expect(MOCK_UPSERT_EVENT).toHaveBeenCalled());
    const savedPayload = MOCK_UPSERT_EVENT.mock.calls.at(-1)?.[0] as Partial<EventRecord>;
    expect(savedPayload.submission_type).toBe('video_file');
    expect(savedPayload.video_max_file_size_bytes).toBe(200 * 1024 * 1024);
    expect(savedPayload.accepted_extensions).toEqual(DEFAULT_VIDEO_EXTENSIONS);
  });

  it('validates video_max_file_size_bytes and submits via submitDirectVideoFile with progress', async () => {
    const onSuccess = vi.fn();
    render(
      <FinalSubmissionWizard
        event={BASE_VIDEO_FILE_EVENT}
        submissionRound="prelims"
        onSuccess={onSuccess}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Submission Title/i), {
      target: { value: 'Robotic Cholecystectomy' },
    });
    fireEvent.change(screen.getByLabelText(/Department/i), {
      target: { value: 'General Surgery' },
    });

    const fileInput = screen.getByLabelText(/Upload Video File/i) as HTMLInputElement;

    // Oversized file (> 25 MB) should show error and keep submit disabled
    const oversized = new File([new Uint8Array(10)], 'huge.mp4', { type: 'video/mp4' });
    Object.defineProperty(oversized, 'size', { value: 30 * 1024 * 1024 });
    fireEvent.change(fileInput, { target: { files: [oversized] } });
    expect(screen.getByRole('alert')).toHaveTextContent(/exceeds/i);

    // Valid .mp4 file within 25 MB
    const validVideo = new File([new Uint8Array(64)], 'surgery.mp4', { type: 'video/mp4' });
    fireEvent.change(fileInput, { target: { files: [validVideo] } });

    const ack = screen.getByRole('checkbox');
    fireEvent.click(ack);

    const submitBtn = screen.getByRole('button', { name: /Upload & Submit Final Video/i });
    expect(submitBtn).not.toBeDisabled();
    fireEvent.click(submitBtn);

    const confirmBtn = await screen.findByRole('button', { name: /Yes, Submit Final Entry/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => expect(MOCK_SUBMIT_VIDEO_FILE).toHaveBeenCalledTimes(1));
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('preserves Google Drive Video Link flow for video_link events', async () => {
    const linkEvent: EventRecord = {
      ...BASE_VIDEO_FILE_EVENT,
      id: 'ev-link-1',
      submission_type: 'video_link',
      accepted_extensions: [],
    };
    const onSuccess = vi.fn();
    render(
      <FinalSubmissionWizard
        event={linkEvent}
        submissionRound="prelims"
        onSuccess={onSuccess}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Submission Title/i), {
      target: { value: 'Medical Ethics Debate' },
    });
    fireEvent.change(screen.getByLabelText(/Department/i), {
      target: { value: 'General Medicine' },
    });
    fireEvent.change(screen.getByLabelText(/Google Drive Video Link/i), {
      target: { value: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view' },
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Verify & Submit Final Video/i }));
    const confirmBtn = await screen.findByRole('button', { name: /Yes, Submit Final Entry/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => expect(MOCK_SUBMIT_DEBATE_VIDEO).toHaveBeenCalledTimes(1));
  });

  it('treats video_file submissions as video in ScreeningWorkspace', async () => {
    render(
      <MemoryRouter>
        <ScreeningWorkspace />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByRole('tab', { name: /Primary Video/i })).toBeInTheDocument());
  });
});
