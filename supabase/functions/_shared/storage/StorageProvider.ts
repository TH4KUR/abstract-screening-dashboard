export interface StorageNodeRecord {
  id: string;
  node_key: string;
  provider_type: 'google_drive' | 'supabase';
  node_name: string;
  project_identifier: string;
  bucket_or_folder_id: string;
  status: 'active' | 'standby' | 'full' | 'unavailable' | 'retired';
  priority: number;
  capacity_limit_bytes: number;
  used_storage_bytes: number;
  is_active: boolean;
}

export interface UploadedObjectResult {
  objectPathOrFileId: string;
  bucketOrFolderId: string;
  previewUrl: string | null;
  sizeBytes: number;
}

export interface StorageProvider {
  uploadBlindDocument(params: {
    eventSlug: string;
    eventFolderName?: string;
    submissionRound: string;
    subfolderName?: string;
    blindFilename: string;
    mimeType: string;
    bytes: Uint8Array;
  }): Promise<UploadedObjectResult>;

  prepareAssetFolder?(params: {
    eventSlug: string;
    eventFolderName?: string;
    submissionRound: string;
    assetFolderName: string;
  }): Promise<string>;

  uploadSupportingAsset?(params: {
    eventSlug: string;
    eventFolderName?: string;
    submissionRound: string;
    assetFolderName: string;
    preparedFolderId?: string;
    filename: string;
    mimeType: string;
    bytes: Uint8Array;
  }): Promise<{ fileId: string; viewUrl: string }>;

  deleteObject(objectPathOrFileId: string): Promise<void>;

  initResumableBlindUpload?(params: {
    eventSlug: string;
    eventFolderName?: string;
    submissionRound: string;
    blindFilename: string;
    mimeType: string;
    originHeader?: string | null;
  }): Promise<{ sessionUrl: string; bucketOrFolderId: string }>;

  finalizeResumableBlindUpload?(fileId: string): Promise<{
    objectPathOrFileId: string;
    mimeType: string;
    sizeBytes: number;
    parents: string[];
    trashed: boolean;
    previewUrl: string;
  }>;

  convertLegacyDocToDocx?(bytes: Uint8Array, tempName: string): Promise<Uint8Array>;

  checkHealthAndUsage(): Promise<{ healthy: boolean; reportedUsedBytes?: number; error?: string }>;
}

