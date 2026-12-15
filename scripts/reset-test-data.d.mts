export interface CleanupProfileRow {
  id: string;
  auth_user_id?: string | null;
  email: string;
  full_name?: string;
  is_platform_admin?: boolean;
  is_chronicles_team?: boolean;
}

export interface CleanupRoleRow {
  id?: string;
  event_id?: string;
  profile_id: string;
  role: string;
}

export function partitionProfilesForCleanup(
  profiles: CleanupProfileRow[],
  remainingRoles: CleanupRoleRow[],
): {
  preserved: CleanupProfileRow[];
  removable: CleanupProfileRow[];
};

