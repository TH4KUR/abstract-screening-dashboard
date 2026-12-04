import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ParticipantImport } from '../../src/components/admin/ParticipantImport';
import { KakatiyaChroniclesPage } from '../../src/components/chronicles/KakatiyaChroniclesPage';
import { ScreeningWorkspace } from '../../src/components/screening/ScreeningWorkspace';
import * as evaluationService from '../../src/services/evaluationService';
import {
  localSandbox,
  resetLocalSandbox,
  setLocalTestPersona,
} from '../../src/testing/localSandbox';
import * as clipboardUtils from '../../src/utils/clipboard';
import { parseDelegatePasteInput } from '../../src/utils/importParser';

const MOCK_AUTH = {
  persona: 'admin' as 'admin' | 'judge' | 'team_head',
  roles: new Set<string>(['judge', 'team_head']),
};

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
      id:
        MOCK_AUTH.persona === 'judge'
          ? 'prof-judge'
          : MOCK_AUTH.persona === 'team_head'
            ? 'prof-head'
            : 'prof-admin',
      full_name: 'Dr. Reviewer',
      email: `${MOCK_AUTH.persona}@kriti2027.local`,
      is_platform_admin: MOCK_AUTH.persona === 'admin',
      is_chronicles_team: true,
    },
    hasRoleForEvent: (_evId: string, role: string) => MOCK_AUTH.roles.has(role),
    revalidate: vi.fn(async () => {}),
  }),
}));

vi.mock('../../src/hooks/useEventContext', () => ({
  useEventContext: () => ({
    events: localSandbox.fetchAccessibleEvents(),
    selectedEventId: 'ev-kriti',
    selectedEvent: localSandbox.fetchAccessibleEvents()[0],
    selectedRound: 'prelims' as const,
    setSelectedEventId: vi.fn(),
    setSelectedRound: vi.fn(),
    refreshEvents: vi.fn(async () => {}),
  }),
}));

describe('Section 32: Extraction Auto-Upgrade, Metadata Copy Blocks & Team Formation Display', () => {
  beforeEach(() => {
    resetLocalSandbox();
    setLocalTestPersona('admin');
    MOCK_AUTH.persona = 'admin';
    MOCK_AUTH.roles = new Set(['judge', 'team_head']);
    vi.restoreAllMocks();
  });

  it('auto-upgrades legacy v1 extracted entries and provides individual Copy blocks for Title, Authors, Team, College & Dept', async () => {
    const copyPlainSpy = vi.spyOn(clipboardUtils, 'copyPlainText').mockResolvedValue(undefined);
    const extractSpy = vi
      .spyOn(evaluationService, 'triggerChroniclesExtraction')
      .mockResolvedValue(undefined);

    vi.spyOn(evaluationService, 'fetchChroniclesSubmissions').mockResolvedValue([
      {
        submission_id: 'sub-legacy-v1',
        event_id: 'ev-workshop',
        event_name: 'Case Writing Workshop',
        submission_round: 'prelims',
        participant_name: 'Adithya Delegate',
        participant_email: 'delegate@kriti2027.local',
        college: 'Kakatiya Medical College',
        department: 'Psychiatry',
        team_id: 'TEAM-01',
        team_name: 'NeuroVanguard',
        team_members: [
          {
            full_name: 'Adithya Delegate',
            email: 'delegate@kriti2027.local',
            college: 'Kakatiya Medical College',
          },
          {
            full_name: 'Sneha Reddy',
            email: 'sneha.reddy@medical.edu',
            college: 'Osmania Medical College',
          },
        ],
        blind_code: 'A7K2P',
        title: 'Community Mental Health Synthesis',
        submitted_at: '2026-11-27T18:00:00Z',
        drive_file_id: '1SampleChroniclesId',
        drive_preview_url: 'https://drive.google.com/file/d/1SampleChroniclesId/preview',
        structured_status: 'ready',
        extraction_version: 1, // Legacy v1 row should trigger automatic upgrade
        structured_error: null,
        extracted_media: null,
        structured_content: [{ type: 'paragraph', index: 0, text: 'Body paragraph.' }],
      },
    ]);

    render(<KakatiyaChroniclesPage />);

    // Auto-upgrade triggered once because extraction_version === 1 (< 2)
    await waitFor(() => {
      expect(extractSpy).toHaveBeenCalledWith('sub-legacy-v1', false);
    });

    // Dedicated copyable metadata blocks render cleanly
    expect(screen.getByLabelText(/Submission metadata copy blocks/i)).toBeInTheDocument();
    expect(screen.getByText('Abstract Title')).toBeInTheDocument();
    expect(screen.getByText('Author Name(s)')).toBeInTheDocument();
    expect(screen.getByText('NeuroVanguard')).toBeInTheDocument();
    expect(screen.getByText('Adithya Delegate, Sneha Reddy')).toBeInTheDocument();
    expect(screen.getByText('Kakatiya Medical College, Osmania Medical College')).toBeInTheDocument();
    expect(screen.getByText('Psychiatry')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Copy Author Name(s)' }));
    await waitFor(() => {
      expect(copyPlainSpy).toHaveBeenCalledWith('Adithya Delegate, Sneha Reddy');
    });

    fireEvent.click(screen.getByRole('button', { name: /Copy All Metadata/i }));
    await waitFor(() => {
      expect(copyPlainSpy).toHaveBeenCalledWith(
        expect.stringContaining('Team: NeuroVanguard'),
      );
    });
  });

  it('displays Team Name & members in Team Head Oversight and keeps Judges strictly blinded', async () => {
    setLocalTestPersona('team_head');
    MOCK_AUTH.persona = 'team_head';
    MOCK_AUTH.roles = new Set(['team_head']);

    const { unmount } = render(
      <MemoryRouter>
        <ScreeningWorkspace />
      </MemoryRouter>,
    );

    await screen.findByText(/NeuroVanguard \(Adithya Delegate, Sneha Reddy\)/i);
    unmount();

    // Switch to Judge perspective -> zero team name / teammate PII leaked
    setLocalTestPersona('judge');
    MOCK_AUTH.persona = 'judge';
    MOCK_AUTH.roles = new Set(['judge']);

    render(
      <MemoryRouter>
        <ScreeningWorkspace />
      </MemoryRouter>,
    );

    await screen.findByText(/Progress:/i);
    expect(screen.queryByText(/NeuroVanguard/i)).toBeNull();
    expect(screen.queryByText(/Adithya Delegate/i)).toBeNull();
  });

  it('parses Team columns in Excel/CSV paste and renders team previews in External DB Connector', async () => {
    const events = localSandbox.fetchAccessibleEvents();
    const parsed = parseDelegatePasteInput(
      `Delegate Name\tEmail\tEvents\tTeam Name\tTeam ID\tTeam Role\tTeam Members\nAnanya Rao\tananya@college.edu\tKRITI 2027\tMedTech Alpha\tTM-99\tLeader\tAnanya Rao, Vikram Seth`,
      events,
    );
    expect(parsed.validRows).toHaveLength(1);
    expect(parsed.validRows[0].teamName).toBe('MedTech Alpha');
    expect(parsed.validRows[0].teamId).toBe('TM-99');
    expect(parsed.validRows[0].teamRole).toBe('Leader');
    expect(parsed.validRows[0].teamMembers).toEqual([
      { full_name: 'Ananya Rao', email: '' },
      { full_name: 'Vikram Seth', email: '' },
    ]);

    render(<ParticipantImport />);
    fireEvent.click(screen.getByRole('button', { name: /External DB Connectors/i }));
    await screen.findByText('Kriti Registration Portal (Demo)');
    fireEvent.click(screen.getByRole('button', { name: /Preview Rows/i }));

    const teamMatches = await screen.findAllByText('Pulse Innovators');
    expect(teamMatches).toHaveLength(2);
    expect(screen.getAllByText(/Dr\. Kavya Nair, Rohan Deshmukh/i).length).toBeGreaterThanOrEqual(1);
  });
});
