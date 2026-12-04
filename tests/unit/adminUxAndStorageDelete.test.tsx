import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminDashboard } from '../../src/components/admin/AdminDashboard';
import { AdminScoreEditor } from '../../src/components/admin/AdminScoreEditor';
import { EventManager } from '../../src/components/admin/EventManager';
import { ParticipantImport } from '../../src/components/admin/ParticipantImport';
import { RankingDashboard } from '../../src/components/admin/RankingDashboard';
import { RoleManager } from '../../src/components/admin/RoleManager';
import { StorageManagement } from '../../src/components/admin/StorageManagement';
import { SubmissionManagement } from '../../src/components/admin/SubmissionManagement';
import { TopNav } from '../../src/components/common/TopNav';
import { ParticipantDashboard } from '../../src/components/participant/ParticipantDashboard';
import { SubmissionReceiptCard } from '../../src/components/participant/SubmissionReceiptCard';
import { ViewScoresTable } from '../../src/components/scores/ViewScoresTable';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { useBodyScrollLock, resetBodyScrollLockForTest } from '../../src/hooks/useBodyScrollLock';
import * as exportCsvMod from '../../src/utils/exportCsv';
import {
  localSandbox,
  resetLocalSandbox,
  setLocalTestPersona,
} from '../../src/testing/localSandbox';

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
      is_chronicles_team: true,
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

describe('Section 50 — Admin Panel Optimization, Breeze Dark/Light Theme & Remove Storage Node', () => {
  beforeEach(() => {
    resetLocalSandbox();
    setLocalTestPersona('admin');
    window.localStorage.removeItem('kriti_theme');
    document.documentElement.removeAttribute('data-theme');
  });

  it('toggles KDE Plasma Breeze Light & Dark mode from TopNav and persists to data-theme', () => {
    render(
      <ThemeProvider>
        <MemoryRouter>
          <TopNav />
        </MemoryRouter>
      </ThemeProvider>,
    );

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    const toggleBtn = screen.getByRole('button', { name: /Switch to Breeze Dark mode/i });
    fireEvent.click(toggleBtn);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.localStorage.getItem('kriti_theme')).toBe('dark');

    const backLightBtn = screen.getByRole('button', { name: /Switch to Breeze Light mode/i });
    fireEvent.click(backLightBtn);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('renders separated Delegates & Import and Submissions tabs in AdminDashboard and switches cleanly', async () => {
    render(
      <MemoryRouter initialEntries={['/admin?tab=events']}>
        <AdminDashboard />
      </MemoryRouter>,
    );

    const tablist = screen.getByRole('tablist', { name: 'Admin Management Sections' });
    expect(within(tablist).getByRole('tab', { name: /Delegates & Import/i })).toBeInTheDocument();
    const submissionsTab = within(tablist).getByRole('tab', { name: /^Submissions$/i });
    expect(submissionsTab).toBeInTheDocument();

    fireEvent.click(submissionsTab);
    await waitFor(() => expect(submissionsTab).toHaveAttribute('aria-selected', 'true'));
    expect(
      await screen.findByText(/Submissions & Resubmission Control/i),
    ).toBeInTheDocument();
  });

  it('filters submissions cleanly and opens Allow Resubmit confirmation modal in SubmissionManagement', async () => {
    render(<SubmissionManagement />);

    expect(await screen.findByText(/Submissions & Resubmission Control/i)).toBeInTheDocument();
    const allowBtns = await screen.findAllByRole('button', { name: /Allow Resubmit/i });
    expect(allowBtns.length).toBeGreaterThanOrEqual(1);

    fireEvent.click(allowBtns[0]);
    expect(await screen.findByText(/Allow Resubmission \(Audited Reopen\)/i)).toBeInTheDocument();

    const reasonInput = screen.getByLabelText(/Mandatory Administrative Reason/i);
    fireEvent.change(reasonInput, { target: { value: 'Wrong PDF uploaded by delegate' } });
    fireEvent.click(screen.getByRole('button', { name: /Unlock for Resubmission/i }));

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(/reopened for delegate resubmission/i),
    );
  });

  it('requires ConfirmModal before archiving an event and exposes per-row Rubric jump in EventManager', async () => {
    render(<EventManager />);

    // Both Event Form and Rubric Builder stay collapsed until triggered by buttons
    expect(screen.queryByText(/Combined Weight:/i)).toBeNull();
    expect(screen.queryByRole('heading', { name: /Create New Event/i })).toBeNull();

    const rubricBtns = await screen.findAllByRole('button', { name: /^Rubric$/i });
    expect(rubricBtns.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(rubricBtns[0]);
    expect(await screen.findByText(/Combined Weight:/i)).toBeInTheDocument();

    const archiveBtns = screen.getAllByRole('button', { name: /^Archive$/i });
    fireEvent.click(archiveBtns[0]);
    expect(await screen.findByRole('heading', { name: /Archive Event/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Archive Event/i }));
    await waitFor(() =>
      expect(screen.getByText(/Archived event/i)).toBeInTheDocument(),
    );
  });

  it('keeps RoleManager and ParticipantImport setup forms collapsed by default behind toggle buttons', async () => {
    const { unmount } = render(<RoleManager />);
    await screen.findByText('Dr. Admin Coordinator');
    expect(screen.queryByPlaceholderText('member@example.com')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Allocate Roles/i }));
    expect(screen.getByPlaceholderText('member@example.com')).toBeInTheDocument();
    unmount();

    render(<ParticipantImport />);
    expect(await screen.findByText(/Registered Delegates \(/i)).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Delegate Name/i)).toBeNull();
    expect(screen.queryByText(/Connect Existing Supabase Delegate Table/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Import CSV \/ Excel/i }));
    expect(screen.getByPlaceholderText(/Delegate Name/i)).toBeInTheDocument();
  });

  it('redacts blind_code completely from participant submission views and receipts', () => {
    const secretCode = 'A7K2P';
    const ev = localSandbox.fetchAccessibleEvents()[0];
    const receiptView = (
      <SubmissionReceiptCard
        event={ev}
        submission={{
          id: 'sub-99998888',
          event_id: ev.id,
          submission_round: 'prelims',
          title: 'Blind Privacy Audit Study',
          department: 'General Medicine',
          blind_code: secretCode,
          status: 'final',
          submission_version: 1,
          is_locked: true,
          drive_file_id: 'f1',
          drive_url: 'about:blank',
          submitted_at: new Date().toISOString(),
          reopen_reason: null,
        }}
        onOpenViewer={vi.fn()}
      />
    );
    const { container } = render(receiptView);
    expect(container.textContent).not.toContain(secretCode);
    expect(container.textContent).toContain('REC-SUB-9999');

    // Sandbox participant queries/submits also must not return blind_code
    setLocalTestPersona('participant');
    const subs = localSandbox.fetchMySubmissions();
    for (const s of subs) {
      expect(s.blind_code).toBeUndefined();
    }
    const created = localSandbox.submitFinalAbstract({
      eventId: ev.id,
      submissionRound: 'prelims',
      abstractTitle: 'Zero Blind Leak Entry',
      department: 'General Medicine',
      file: new File(['%PDF-1.4'], 'entry.pdf', { type: 'application/pdf' }),
    });
    expect((created as { blind_code?: string }).blind_code).toBeUndefined();
    expect(created.submission.blind_code).toBeUndefined();
    expect(typeof ParticipantDashboard).toBe('function');
  });

  it('applies compact .col-score, .col-title and .title-clamp-3 classes in ViewScoresTable and compensates scrollbar in useBodyScrollLock', async () => {
    const { container } = render(
      <MemoryRouter>
        <ViewScoresTable />
      </MemoryRouter>,
    );
    await waitFor(() => expect(container.querySelector('th.col-score')).not.toBeNull());
    expect(container.querySelector('th.col-title')).not.toBeNull();
    expect(container.querySelector('.title-clamp-3')).not.toBeNull();

    // Test scrollbar width compensation
    resetBodyScrollLockForTest();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 1265 });
    function ModalHarness({ locked }: { locked: boolean }) {
      useBodyScrollLock(locked);
      return null;
    }
    const { rerender } = render(<ModalHarness locked={true} />);
    expect(document.body.style.paddingRight).toBe('15px');
    rerender(<ModalHarness locked={false} />);
    expect(document.body.style.paddingRight).toBe('');
  });

  it('filters evaluations by judge and search text in AdminScoreEditor', async () => {
    render(<AdminScoreEditor />);

    expect(await screen.findByText(/Edit Scores \(Administrator Audited Override\)/i)).toBeInTheDocument();
    const searchInput = screen.getByLabelText(
      /Search evaluations by blind code, participant, title, or judge/i,
    );
    fireEvent.change(searchInput, { target: { value: 'NO_SUCH_CODE_999' } });
    expect(await screen.findByText(/No evaluations match the selected judge or search query/i)).toBeInTheDocument();
  });

  it('disables Remove on active nodes or nodes with stored files, and removes empty standby nodes with ConfirmModal', async () => {
    render(<StorageManagement />);

    // Seeded Node A is active & has stored files -> Remove button is disabled
    const removeNodeABtn = await screen.findByRole('button', {
      name: /Remove Google Drive Node A/i,
    });
    expect(removeNodeABtn).toBeDisabled();

    // Seeded Node B is standby (inactive) and has 0 files -> Remove button is enabled
    const removeNodeBBtn = screen.getByRole('button', {
      name: /Remove Google Drive Node B/i,
    });
    expect(removeNodeBBtn).not.toBeDisabled();

    fireEvent.click(removeNodeBBtn);
    expect(await screen.findByRole('heading', { name: /Remove Storage Node/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Remove Node$/i }));
    await waitFor(() =>
      expect(screen.getByText(/Removed storage node "Google Drive Node B/i)).toBeInTheDocument(),
    );
    expect(screen.queryByRole('button', { name: /Remove Google Drive Node B/i })).toBeNull();
  });

  it('allows Admins to edit delegate details, department, event enrollments, and rejects duplicate emails', async () => {
    render(<ParticipantImport />);

    const editBtn = await screen.findByRole('button', {
      name: /Edit delegate delegate@kriti2027\.local/i,
    });
    fireEvent.click(editBtn);

    expect(
      await screen.findByRole('heading', { name: /Edit Delegate Details — Adithya Delegate/i }),
    ).toBeInTheDocument();

    // Duplicate email belonging to another profile must fail cleanly
    fireEvent.change(screen.getByLabelText(/Google Email \*/i), {
      target: { value: 'sneha@example.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Delegate Details/i }));
    expect(await screen.findByText(/Another profile already uses/i)).toBeInTheDocument();

    // Valid edit of name, email, phone, college, department & team name
    fireEvent.change(screen.getByLabelText(/Full Name \*/i), {
      target: { value: 'Dr. Adithya Varma' },
    });
    fireEvent.change(screen.getByLabelText(/Google Email \*/i), {
      target: { value: 'adithya.updated@kriti2027.local' },
    });
    fireEvent.change(screen.getByLabelText(/^Phone$/i), {
      target: { value: '+919988776655' },
    });
    fireEvent.change(screen.getByLabelText(/College \/ Institution/i), {
      target: { value: 'Kakatiya Medical College' },
    });
    fireEvent.change(screen.getByLabelText(/^Department$/i), {
      target: { value: 'General Surgery' },
    });
    fireEvent.change(screen.getByLabelText(/KRITI 2027 Team Name/i), {
      target: { value: 'MedInnovators' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Save Delegate Details/i }));

    await waitFor(() =>
      expect(
        screen.getByText(/Updated delegate details for Dr\. Adithya Varma/i),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText('Dr. Adithya Varma')).toBeInTheDocument();
    expect(screen.getByText('adithya.updated@kriti2027.local')).toBeInTheDocument();
    expect(screen.getByText(/General Surgery/i)).toBeInTheDocument();
    expect(screen.getByText(/Team MedInnovators/i)).toBeInTheDocument();
  });

  it('de-clutters RankingDashboard, fixes non-finalist status, filters finalists, and exports Finalists CSV', async () => {
    const downloadSpy = vi.spyOn(exportCsvMod, 'downloadCsv').mockImplementation(() => {});
    try {
      render(<RankingDashboard />);

      expect(await screen.findByText('Rahul Sharma')).toBeInTheDocument();
      expect(screen.getByText('Adithya Delegate')).toBeInTheDocument();
      expect(screen.getByText('Sneha Reddy')).toBeInTheDocument();

      // Secondary Judge Coverage & Rank Range Shortlist drawers start collapsed
      expect(
        screen.queryByText(/Judge Scoring Coverage & Ranking Inclusion/i),
      ).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/Rank From/i)).not.toBeInTheDocument();

      // Non-shortlisted rows must show neutral "Not Shortlisted" instead of "NOT SUBMITTED"
      expect(screen.getAllByText('Not Shortlisted')).toHaveLength(2);
      expect(screen.queryByText(/NOT SUBMITTED/i)).not.toBeInTheDocument();

      // Humanized selection method label for shortlisted entry
      expect(screen.getByText(/via Rank Range/i)).toBeInTheDocument();

      // Toggle Judge Coverage & Rank Range Shortlist drawers on demand
      fireEvent.click(screen.getByRole('button', { name: /Judge Coverage/i }));
      expect(
        screen.getByText(/Judge Scoring Coverage & Ranking Inclusion/i),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /Rank Range Shortlist/i }));
      expect(screen.getByLabelText(/Rank From/i)).toBeInTheDocument();

      // Filter pill "Finalists Only" hides non-shortlisted delegates
      fireEvent.click(screen.getByRole('button', { name: /Finalists Only/i }));
      expect(screen.queryByText('Rahul Sharma')).not.toBeInTheDocument();
      expect(screen.queryByText('Sneha Reddy')).not.toBeInTheDocument();
      expect(screen.getByText('Adithya Delegate')).toBeInTheDocument();

      // Dedicated Finalists CSV export sends only shortlisted rows
      fireEvent.click(screen.getByRole('button', { name: /Export Finalists CSV/i }));
      expect(downloadSpy).toHaveBeenCalledTimes(1);
      const [filename, headers, rows] = downloadSpy.mock.calls[0] as [
        string,
        string[],
        unknown[][],
      ];
      expect(filename).toBe('kriti-2027_prelims_finalists.csv');
      expect(headers).toContain('Team Name');
      expect(headers).toContain('Publication Status');
      expect(rows).toHaveLength(1);
      const firstRow = rows[0] as unknown[];
      expect(firstRow[2]).toBe('A7K2P');
      expect(firstRow[3]).toBe('Adithya Delegate');
      const joinedRows = rows.map((r) => r.join('|')).join('\n');
      expect(joinedRows).toContain('NeuroVanguard');
      expect(joinedRows).toContain('Adithya Delegate; Sneha Reddy');
      expect(joinedRows).not.toContain('Rahul Sharma');
      expect(joinedRows).not.toContain('sneha@example.com');
    } finally {
      downloadSpy.mockRestore();
    }
  });
});

