import {
  EventRegistration,
  EventRoleAssignment,
  ExternalDelegateSource,
  Profile,
  StorageAlert,
  StorageConfig,
  StorageNode,
} from './domain';

export interface VerifyAccessResponse {
  authorised: boolean;
  profile: Profile;
  eventRoles: EventRoleAssignment[];
  registrations: EventRegistration[];
}

export interface ImportParticipantsResponse {
  success: boolean;
  mode: 'append_update' | 'synchronise';
  profilesUpserted: number;
  registrationsActivated: number;
  registrationsRemoved: number;
  invalidRows: Array<{ rowNumber: number; email: string; reason: string }>;
}

export interface StorageOverviewResponse {
  nodes: StorageNode[];
  config: StorageConfig;
  alerts: StorageAlert[];
  logs: Array<{
    id: string;
    storage_node_id: string | null;
    submission_id: string | null;
    action: string;
    bytes_delta: number;
    utilization_pct: number | null;
    details: Record<string, unknown> | null;
    created_at: string;
  }>;
  files: Array<{
    id: string;
    storage_node_id: string;
    original_filename: string;
    file_size_bytes: number;
    uploaded_at: string;
    submission_id: string;
  }>;
  secretReadiness?: Record<
    string,
    {
      oauthClientConfigured: boolean;
      refreshTokenConfigured: boolean;
      folderEnvConfigured: boolean;
      supabaseUrlConfigured: boolean;
      supabaseKeyConfigured: boolean;
    }
  >;
}

export interface ExternalSourcesListResponse {
  sources: ExternalDelegateSource[];
  secretReadiness: Record<string, boolean>;
}

export interface ExternalSourcePreviewResponse {
  success: boolean;
  rawCount: number;
  sampleRows: Array<{
    fullName: string;
    email: string;
    matchedEventNames: string[];
    phone?: string;
    college?: string;
    department?: string;
    teamId?: string;
    teamName?: string;
    teamRole?: string;
    teamMembersSummary?: string;
  }>;
  unknownEventNames: string[];
  invalidRows: Array<{ rowNumber: number; email: string; reason: string }>;
}

export interface ExternalSourceSyncResponse extends ImportParticipantsResponse {
  sourceName: string;
  rawCount: number;
  unknownEventNames: string[];
}

export interface DriveFolderPermissionSyncResponse {
  success: boolean;
  rootFoldersSynced: number;
  eventFoldersSynced: number;
  grantedCount: number;
  revokedCount: number;
  warnings: string[];
}


