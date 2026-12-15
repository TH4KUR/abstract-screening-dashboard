import { describe, expect, it } from 'vitest';
import { partitionProfilesForCleanup } from '../../scripts/reset-test-data.mjs';

describe('scripts/reset-test-data.mjs — partitionProfilesForCleanup', () => {
  it('preserves platform admins, chronicles team, and team heads while removing delegates and former judges', () => {
    const profiles = [
      {
        id: 'p-admin',
        email: 'admin@kriti2027.local',
        is_platform_admin: true,
        is_chronicles_team: false,
      },
      {
        id: 'p-chronicles',
        email: 'chronicles@kriti2027.local',
        is_platform_admin: false,
        is_chronicles_team: true,
      },
      {
        id: 'p-teamhead',
        email: 'teamhead@kriti2027.local',
        is_platform_admin: false,
        is_chronicles_team: false,
      },
      {
        id: 'p-judge',
        email: 'judge@kriti2027.local',
        is_platform_admin: false,
        is_chronicles_team: false,
      },
      {
        id: 'p-delegate',
        email: 'delegate@kriti2027.local',
        is_platform_admin: false,
        is_chronicles_team: false,
      },
    ];

    // Judge roles are filtered out before partitioning; only non-judge roles (e.g. team_head) remain
    const remainingRoles = [
      { id: 'r-head', event_id: 'ev-1', profile_id: 'p-teamhead', role: 'team_head' },
    ];

    const { preserved, removable } = partitionProfilesForCleanup(profiles, remainingRoles);

    expect(preserved.map((p) => p.id)).toEqual(['p-admin', 'p-chronicles', 'p-teamhead']);
    expect(removable.map((p) => p.id)).toEqual(['p-judge', 'p-delegate']);
  });
});

