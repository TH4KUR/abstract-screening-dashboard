import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RoleManager } from '../../src/components/admin/RoleManager';
import {
  localSandbox,
  resetLocalSandbox,
  setLocalTestPersona,
} from '../../src/testing/localSandbox';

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
  }),
}));

describe('Staff-Only RoleManager Dropdown Builder & Multi-Role Allocation', () => {
  beforeEach(() => {
    resetLocalSandbox();
    setLocalTestPersona('admin');
    MOCK_REVALIDATE.mockClear();
  });

  it('excludes pure delegates & delegate chips, and allocates Admin + Chronicles + multiple event/role rows via + Add More Role', async () => {
    render(<RoleManager />);

    // Staff/Admin/Chronicles members appear
    expect(await screen.findByText('Dr. Reviewer Judge')).toBeInTheDocument();
    expect(screen.getByText('Kavya Chronicles Editor')).toBeInTheDocument();
    // Pure delegates and Delegate: badges must NOT appear in Roles & Judges
    expect(screen.queryByText('Adithya Delegate')).toBeNull();
    expect(screen.queryByText(/Delegate:/i)).toBeNull();

    // Open button-triggered Allocate Roles panel
    fireEvent.click(screen.getByRole('button', { name: /Allocate Roles/i }));

    // Allocate a new member using Role + Event dropdowns and "+ Add More Role"
    fireEvent.change(screen.getByPlaceholderText('member@example.com'), {
      target: { value: 'multi.staff@kriti2027.local' },
    });
    fireEvent.change(screen.getByPlaceholderText('Dr. Full Name'), {
      target: { value: 'Dr. Multi Lead' },
    });

    // Row 1: KRITI 2027 Judge (default role='judge', event='ev-kriti')
    fireEvent.change(screen.getByLabelText('Role Row 1'), { target: { value: 'judge' } });
    fireEvent.change(screen.getByLabelText('Event Row 1'), { target: { value: 'ev-kriti' } });

    // Row 2: KRITI 2027 Team Head
    fireEvent.click(screen.getByRole('button', { name: /Add More Role/i }));
    fireEvent.change(screen.getByLabelText('Role Row 2'), { target: { value: 'team_head' } });
    fireEvent.change(screen.getByLabelText('Event Row 2'), { target: { value: 'ev-kriti' } });

    // Row 3: Clinical Case Series 2027 Judge
    fireEvent.click(screen.getByRole('button', { name: /Add More Role/i }));
    fireEvent.change(screen.getByLabelText('Role Row 3'), { target: { value: 'judge' } });
    fireEvent.change(screen.getByLabelText('Event Row 3'), { target: { value: 'ev-workshop' } });

    // Row 4: Platform Administrator (Global - Event dropdown disables cleanly)
    fireEvent.click(screen.getByRole('button', { name: /Add More Role/i }));
    fireEvent.change(screen.getByLabelText('Role Row 4'), {
      target: { value: 'platform_admin' },
    });
    expect(screen.getByLabelText('Event Row 4')).toBeDisabled();

    // Row 5: Kakatiya Chronicles Team (Global)
    fireEvent.click(screen.getByRole('button', { name: /Add More Role/i }));
    fireEvent.change(screen.getByLabelText('Role Row 5'), {
      target: { value: 'chronicles_team' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Save & Allocate Roles/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Allocated roles for multi\.staff@kriti2027\.local cleanly\./i),
      ).toBeInTheDocument();
    });

    const multiRow = screen.getByText('Dr. Multi Lead').closest('tr')!;
    expect(within(multiRow).getByText('Platform Admin')).toBeInTheDocument();
    expect(within(multiRow).getByText('Chronicles Team')).toBeInTheDocument();
    expect(within(multiRow).getByText('KRITI 2027 · Judge')).toBeInTheDocument();
    expect(within(multiRow).getByText('KRITI 2027 · Team Head')).toBeInTheDocument();
    expect(within(multiRow).getByText('Clinical Case Series 2027 · Judge')).toBeInTheDocument();

    // Re-open Allocate Roles for additive check: adding Medical Debate Judge to Dr. Reviewer Judge preserves KRITI Judge
    fireEvent.click(screen.getByRole('button', { name: /Allocate Roles/i }));
    fireEvent.change(screen.getByPlaceholderText('member@example.com'), {
      target: { value: 'judge@kriti2027.local' },
    });
    fireEvent.change(screen.getByLabelText('Role Row 1'), { target: { value: 'judge' } });
    fireEvent.change(screen.getByLabelText('Event Row 1'), { target: { value: 'ev-debate' } });
    fireEvent.click(screen.getByRole('button', { name: /Save & Allocate Roles/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Allocated roles for judge@kriti2027\.local cleanly\./i),
      ).toBeInTheDocument();
    });
    const revRow = screen.getByText('Dr. Reviewer Judge').closest('tr')!;
    expect(within(revRow).getByText('KRITI 2027 · Judge')).toBeInTheDocument();
    expect(within(revRow).getByText('Medical Debate 2027 · Judge')).toBeInTheDocument();

    // Edit via Manage modal also works cleanly
    fireEvent.click(within(revRow).getByRole('button', { name: /Manage/i }));
    const dialog = await screen.findByRole('dialog', {
      name: /Allocate roles for Dr\. Reviewer Judge/i,
    });
    expect(dialog).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Modal Medical Debate 2027 Team Head'));
    fireEvent.click(screen.getByRole('button', { name: /Save Member Roles/i }));
    await waitFor(() => {
      expect(
        screen.getByText(/Updated role allocations for judge@kriti2027\.local\./i),
      ).toBeInTheDocument();
    });
    const revRowAfter = screen.getByText('Dr. Reviewer Judge').closest('tr')!;
    expect(within(revRowAfter).getByText('Medical Debate 2027 · Team Head')).toBeInTheDocument();
  });

  it('prevents self-demotion from Platform Admin at both UI and sandbox service layers', async () => {
    expect(() =>
      localSandbox.saveMemberRoleAllocations({
        email: 'admin@kriti2027.local',
        isPlatformAdmin: false,
        isChroniclesTeam: true,
        eventRoleSelections: [],
      }),
    ).toThrow(/cannot revoke your own Platform Administrator/i);

    render(<RoleManager />);
    await screen.findByText('Dr. Admin Coordinator');
    const selfRow = screen.getByText('Dr. Admin Coordinator').closest('tr')!;
    fireEvent.click(within(selfRow).getByRole('button', { name: /Manage/i }));

    const modalAdminCheckbox = await screen.findByLabelText(
      /Platform Administrator \(Full Access across all events\)/i,
    );
    expect(modalAdminCheckbox).toBeDisabled();
  });
});
