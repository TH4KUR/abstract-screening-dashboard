import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ParticipantImport } from '../../src/components/admin/ParticipantImport';
import {
  localSandbox,
  resetLocalSandbox,
  setLocalTestPersona,
} from '../../src/testing/localSandbox';
import { parseDelegatePasteInput } from '../../src/utils/importParser';

const MOCK_REVALIDATE = vi.fn(async () => {});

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
    revalidate: MOCK_REVALIDATE,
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

describe('Participant Import in Local Sandbox & UI Roster', () => {
  beforeEach(() => {
    resetLocalSandbox();
    setLocalTestPersona('admin');
    MOCK_REVALIDATE.mockClear();
  });

  it('updates existing profiles, sync-removes omitted registrations, and blocks non-admins', () => {
    const events = localSandbox.fetchAccessibleEvents();
    const parsed = parseDelegatePasteInput(
      'Updated Adithya, delegate@kriti2027.local, KRITI 2027',
      events,
    );
    expect(parsed.validRows).toHaveLength(1);

    const syncRes = localSandbox.runParticipantImport({
      mode: 'synchronise',
      syncEventIds: ['ev-kriti'],
      rows: parsed.validRows,
    });
    expect(syncRes.profilesUpserted).toBe(1);
    expect(syncRes.registrationsActivated).toBe(1);
    // reg-4 (prof-p2) and reg-5 (prof-p3) on ev-kriti should be marked removed
    expect(syncRes.registrationsRemoved).toBe(2);

    const remainingKritiRegs = localSandbox.fetchRegistrationsWithProfiles('ev-kriti');
    expect(remainingKritiRegs).toHaveLength(1);
    expect(remainingKritiRegs[0].profiles?.full_name).toBe('Updated Adithya');

    setLocalTestPersona('judge');
    expect(() =>
      localSandbox.runParticipantImport({ mode: 'append_update', rows: parsed.validRows }),
    ).toThrow(/Forbidden/i);
  });

  it('groups multi-event delegates into 1 row with event chips, supports filters, and updates immediately on import', async () => {
    render(<ParticipantImport />);

    // Adithya Delegate is registered in 3 events, grouped into 1 row with 3 event chips
    const adithyaNodes = await screen.findAllByText('Adithya Delegate');
    // Only 1 row in Registered Delegates (note Adithya also appears in Submissions table below)
    const rosterHeader = screen.getByText(/Registered Delegates \(/i).closest('.card')!;
    const adithyaInRoster = rosterHeader.querySelectorAll('tbody tr');
    // Seeded active registrations cover 3 unique delegates: Adithya Delegate, Sneha Reddy, Rahul Sharma
    expect(adithyaInRoster.length).toBe(3);
    expect(adithyaNodes.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('3 Events')).toBeInTheDocument();

    // Filter by Finalist status
    fireEvent.change(screen.getByLabelText('Filter Roster by Finalist Status'), {
      target: { value: 'finalist' },
    });
    expect(screen.getByText('Registered Delegates (2)')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filter Roster by Finalist Status'), {
      target: { value: 'all' },
    });

    // Open button-triggered Import CSV / Excel panel
    fireEvent.click(screen.getByRole('button', { name: /Import CSV \/ Excel/i }));

    const textarea = screen.getByPlaceholderText(/Delegate Name/i);
    fireEvent.change(textarea, {
      target: { value: 'azure, deekshith@admin.in , Clinical Case Series 2027' },
    });

    const previewImportBtn = screen.getByRole('button', {
      name: /Preview & Import \(1 Valid Rows\)/i,
    });
    fireEvent.click(previewImportBtn);

    const confirmBtn = await screen.findByRole('button', { name: /Run Import/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByText(/Import complete \(append_update\)/i)).toBeInTheDocument();
    });
    expect(screen.getByText('azure')).toBeInTheDocument();
    expect(screen.getByText('deekshith@admin.in')).toBeInTheDocument();
    expect(screen.getByText('Registered Delegates (4)')).toBeInTheDocument();
    expect((textarea as HTMLTextAreaElement).value).toBe('');
    expect(MOCK_REVALIDATE).toHaveBeenCalled();
  });
});

