import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventManager } from '../../src/components/admin/EventManager';
import { KakatiyaChroniclesPage } from '../../src/components/chronicles/KakatiyaChroniclesPage';
import { FinalSubmissionWizard } from '../../src/components/participant/FinalSubmissionWizard';
import { ParticipantDashboard } from '../../src/components/participant/ParticipantDashboard';
import { SubmissionReceiptCard } from '../../src/components/participant/SubmissionReceiptCard';
import { resolveEventExtraUploadSlots } from '../../src/config/fileTypes';
import {
  localSandbox,
  resetLocalSandbox,
  setLocalTestPersona,
} from '../../src/testing/localSandbox';
import { EventRecord } from '../../src/types/domain';
import * as clipboardUtils from '../../src/utils/clipboard';

const TEST_STATE = {
  persona: 'admin' as 'admin' | 'participant',
};

vi.mock('../../src/testing/localSandbox', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/testing/localSandbox')>();
  return {
    ...actual,
    isLocalSandboxActive: () => true,
  };
});

vi.mock('../../src/hooks/useAuth', () => ({
  useAuth: () => {
    const isAdmin = TEST_STATE.persona === 'admin';
    return {
      profile: isAdmin
        ? {
            id: 'prof-admin',
            full_name: 'Dr. Admin Coordinator',
            email: 'admin@kriti2027.local',
            is_platform_admin: true,
            is_chronicles_team: true,
          }
        : {
            id: 'prof-delegate',
            full_name: 'Adithya Delegate',
            email: 'delegate@kriti2027.local',
            department: 'Psychiatry',
            is_platform_admin: false,
            is_chronicles_team: false,
          },
      registrations: isAdmin ? [] : localSandbox.verifyAccess().registrations,
      hasRoleForEvent: () => false,
      revalidate: vi.fn(async () => {}),
    };
  },
}));

vi.mock('../../src/hooks/useEventContext', () => ({
  useEventContext: () => {
    const events = localSandbox.fetchAccessibleEvents();
    return {
      events,
      selectedEventId: events[0]?.id ?? '',
      selectedEvent: events[0] ?? null,
      selectedRound: 'prelims' as const,
      setSelectedEventId: vi.fn(),
      setSelectedRound: vi.fn(),
      refreshEvents: vi.fn(async () => {}),
    };
  },
}));

describe('Section 54 — Finals Non-PII Copy, Extra Upload Round Checkboxes, Alternating Shade, Dark Mode & Chronicles Image/Round Toggles', () => {
  beforeEach(() => {
    resetLocalSandbox();
    TEST_STATE.persona = 'admin';
    setLocalTestPersona('admin');
  });

  it('omits PII/blinding warnings on Finals Round Submission while keeping final lock notice', () => {
    TEST_STATE.persona = 'participant';
    setLocalTestPersona('participant');
    const ev = localSandbox.fetchAccessibleEvents()[0];

    render(
      <FinalSubmissionWizard
        event={ev}
        submissionRound="finals"
        defaultDepartment="Psychiatry"
        onSuccess={vi.fn()}
      />,
    );

    expect(
      screen.getByText(/IMPORTANT: This is your final submission for the Finals round/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /I confirm that this is my final submission and I understand that it cannot be edited/i,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/personally identifying information/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/personal details remain blinded/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/avoid including your name, email/i)).not.toBeInTheDocument();
  });

  it('filters additional upload slots by Prelims and Finals flags across client, server helper, and sandbox', async () => {
    setLocalTestPersona('admin');
    const baseEvent = localSandbox.fetchAccessibleEvents()[0];
    const configuredEvent: EventRecord = {
      ...baseEvent,
      extra_upload_slots: [
        {
          id: 'slot-prelims-only',
          heading: 'Blind Ethics Exemption',
          description: null,
          required: true,
          judges_can_view: true,
          include_in_prelims: true,
          include_in_finals: false,
          accepted_extensions: ['.pdf'],
          max_file_size_bytes: 5 * 1024 * 1024,
        },
        {
          id: 'slot-finals-only',
          heading: 'Final Stage Poster Deck',
          description: null,
          required: true,
          judges_can_view: true,
          include_in_prelims: false,
          include_in_finals: true,
          accepted_extensions: ['.pdf'],
          max_file_size_bytes: 5 * 1024 * 1024,
        },
        {
          id: 'slot-both',
          heading: 'Declaration Form',
          description: null,
          required: false,
          judges_can_view: false,
          include_in_prelims: true,
          include_in_finals: true,
          accepted_extensions: ['.pdf'],
          max_file_size_bytes: 5 * 1024 * 1024,
        },
      ],
    };

    localSandbox.upsertEvent({
      id: configuredEvent.id,
      extra_upload_slots: configuredEvent.extra_upload_slots,
    });

    // Helper checks (client + Deno shared validator)
    expect(resolveEventExtraUploadSlots(configuredEvent, 'prelims').map((s) => s.id)).toEqual([
      'slot-prelims-only',
      'slot-both',
    ]);
    expect(resolveEventExtraUploadSlots(configuredEvent, 'finals').map((s) => s.id)).toEqual([
      'slot-finals-only',
      'slot-both',
    ]);

    // Finals UI only shows Finals-only + Both (never Prelims-only)
    const { unmount } = render(
      <FinalSubmissionWizard
        event={configuredEvent}
        submissionRound="finals"
        defaultDepartment="Psychiatry"
        onSuccess={vi.fn()}
      />,
    );
    expect(screen.queryByText('Blind Ethics Exemption')).not.toBeInTheDocument();
    expect(screen.getByText('Final Stage Poster Deck')).toBeInTheDocument();
    expect(screen.getByText('Declaration Form')).toBeInTheDocument();
    unmount();

    // Receipt card for prelims excludes Finals-only slots
    TEST_STATE.persona = 'participant';
    setLocalTestPersona('participant');
    const prelimSub = localSandbox.fetchMySubmissions()[0];
    render(
      <SubmissionReceiptCard
        event={configuredEvent}
        submission={{ ...prelimSub, submission_round: 'prelims', submission_files: [] }}
        onOpenViewer={vi.fn()}
      />,
    );
    expect(screen.getByText('Blind Ethics Exemption')).toBeInTheDocument();
    expect(screen.queryByText('Final Stage Poster Deck')).not.toBeInTheDocument();

    // Sandbox Finals submit succeeds without Prelims-only required slot when Finals-only required slot is attached
    const pdfFile = new File([new Uint8Array([37, 80, 68, 70])], 'final.pdf', {
      type: 'application/pdf',
    });
    const extraFinalsFile = new File([new Uint8Array([37, 80, 68, 70])], 'deck.pdf', {
      type: 'application/pdf',
    });
    const submitted = localSandbox.submitFinalAbstract({
      eventId: configuredEvent.id,
      submissionRound: 'finals',
      abstractTitle: 'Finals Entry With Round Slot',
      department: 'Psychiatry',
      file: pdfFile,
      extraFiles: [{ slotKey: 'slot-finals-only', file: extraFinalsFile }],
    });
    expect(submitted.submission.submission_round).toBe('finals');
  });

  it('shows Prelims and Finals round checkboxes per Additional File slot inside EventManager', async () => {
    render(<EventManager />);
    fireEvent.click(screen.getByRole('button', { name: /Create New Event/i }));
    fireEvent.change(screen.getByLabelText(/Round Mode/i), {
      target: { value: 'prelims_and_finals' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add Additional File Upload/i }));

    expect(screen.getByText(/Include in Rounds \(#1\):/i)).toBeInTheDocument();
    const prelimCheckbox = screen.getByLabelText(/^Prelims$/i) as HTMLInputElement;
    const finalsCheckbox = screen.getByLabelText(/^Finals$/i) as HTMLInputElement;
    expect(prelimCheckbox.checked).toBe(true);
    expect(finalsCheckbox.checked).toBe(true);

    // Unchecking Prelims leaves Finals-only checked cleanly
    fireEvent.click(prelimCheckbox);
    expect(prelimCheckbox.checked).toBe(false);
    expect(finalsCheckbox.checked).toBe(true);
  });

  it('alternates delegate event card shading and removes hardcoded white light background on receipts', async () => {
    TEST_STATE.persona = 'participant';
    setLocalTestPersona('participant');

    render(
      <MemoryRouter>
        <ParticipantDashboard />
      </MemoryRouter>,
    );

    expect(await screen.findByText('KRITI 2027')).toBeInTheDocument();
    const cards = Array.from(document.querySelectorAll('.participant-event-card'));
    expect(cards.length).toBeGreaterThanOrEqual(2);
    expect(cards[0].classList.contains('is-alt')).toBe(false);
    expect(cards[1].classList.contains('is-alt')).toBe(true);

    // Ensure receipt card no longer uses hardcoded #f7fbf9
    const receiptCard = Array.from(document.querySelectorAll('div')).find((el) =>
      el.textContent?.includes('FINAL SUBMISSION RECEIVED'),
    );
    expect(receiptCard).toBeDefined();
    expect(receiptCard?.getAttribute('style') || '').not.toContain('#f7fbf9');
  });

  it('toggles Kakatiya Chronicles Image Display Mode and Prelims/Finals round and renders high-res copyable PNG cards', async () => {
    const copyBlobSpy = vi
      .spyOn(clipboardUtils, 'copyPngBlobToClipboard')
      .mockResolvedValue(undefined);

    try {
      const { unmount } = render(<EventManager />);

      // Toggle Mode: Image and Finals round directly on KRITI 2027 in Events table
      const modeBtn = await screen.findByRole('button', {
        name: /Chronicles display mode for KRITI 2027/i,
      });
      fireEvent.click(modeBtn);
      await waitFor(() => {
        expect(localSandbox.fetchAccessibleEvents()[0].chronicles_display_mode).toBe('image');
      });

      const roundGroup = screen.getByRole('group', { name: /Chronicles round for KRITI 2027/i });
      const finalsBtn = Array.from(roundGroup.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Finals',
      )!;
      fireEvent.click(finalsBtn);
      await waitFor(() => {
        expect(localSandbox.fetchAccessibleEvents()[0].chronicles_round).toBe('finals');
      });

      // Switch back to Prelims (where sub-k1 is seeded) for Image Display verification
      const prelimsBtn = Array.from(roundGroup.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Prelims',
      )!;
      fireEvent.click(prelimsBtn);
      await waitFor(() => {
        expect(localSandbox.fetchAccessibleEvents()[0].chronicles_round).toBe('prelims');
      });
      unmount();

      render(<KakatiyaChroniclesPage />);

      // Verify Admin sees active High-Res Image button + Prelims/Finals toggle on Kakatiya Chronicles
      expect(await screen.findByText(/Copy High-Res Image/i)).toBeInTheDocument();
      expect(screen.getByRole('group', { name: /Chronicles Round Toggle/i })).toBeInTheDocument();
      expect(screen.getByText(/1600 × 2260 px/i)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Download PNG/i })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Copy High-Res Image/i }));
      await waitFor(() => {
        expect(copyBlobSpy).toHaveBeenCalledTimes(1);
      });
    } finally {
      copyBlobSpy.mockRestore();
    }
  });
});
