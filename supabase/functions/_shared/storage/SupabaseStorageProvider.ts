import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2.49.1';
import { formatRoundMasterFolder, sanitizeStorageSegment } from '../filename.ts';
import { StorageNodeRecord, StorageProvider, UploadedObjectResult } from './StorageProvider.ts';

export class SupabaseStorageProvider implements StorageProvider {
  private node: StorageNodeRecord;
  private client: SupabaseClient;

  constructor(node: StorageNodeRecord) {
    const keyUpper = node.node_key.toUpperCase();
    const url = Deno.env.get(`STORAGE_${keyUpper}_URL`);
    const serviceKey = Deno.env.get(`STORAGE_${keyUpper}_SERVICE_ROLE_KEY`);

    if (!url || !serviceKey) {
      throw new Error(`Missing Supabase storage secrets for ${node.node_key}`);
    }

    this.node = node;
    this.client = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }

  async uploadBlindDocument(params: {
    eventSlug: string;
    eventFolderName?: string;
    submissionRound: string;
    subfolderName?: string;
    blindFilename: string;
    mimeType: string;
    bytes: Uint8Array;
  }): Promise<UploadedObjectResult> {
    const roundFolder = formatRoundMasterFolder(params.submissionRound);
    const eventFolder = sanitizeStorageSegment(
      params.eventFolderName ?? params.eventSlug,
      params.eventSlug,
    );
    const extraFolder = params.subfolderName?.trim()
      ? `/${sanitizeStorageSegment(params.subfolderName, 'Additional Files')}`
      : '';
    const path = `${roundFolder}/${eventFolder}${extraFolder}/${params.blindFilename}`;
    const { error } = await this.client.storage
      .from(this.node.bucket_or_folder_id)
      .upload(path, params.bytes, { contentType: params.mimeType, upsert: false });

    if (error) {
      throw new Error(`Supabase storage upload failed: ${error.message}`);
    }

    return {
      objectPathOrFileId: path,
      bucketOrFolderId: this.node.bucket_or_folder_id,
      previewUrl: null,
      sizeBytes: params.bytes.length,
    };
  }

  async deleteObject(objectPathOrFileId: string): Promise<void> {
    await this.client.storage.from(this.node.bucket_or_folder_id).remove([objectPathOrFileId]);
  }

  async checkHealthAndUsage(): Promise<{ healthy: boolean; reportedUsedBytes?: number; error?: string }> {
    try {
      const { error } = await this.client.storage.getBucket(this.node.bucket_or_folder_id);
      if (error) return { healthy: false, error: error.message };
      return { healthy: true };
    } catch (err) {
      return {
        healthy: false,
        error: err instanceof Error ? err.message : 'Supabase node health check failed',
      };
    }
  }
}

