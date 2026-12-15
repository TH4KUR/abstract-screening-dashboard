import { HttpError } from './auth.ts';
import {
  resolveServerExtraUploadSlots,
  ServerExtraUploadSlotConfig,
} from './extraSlotConfig.ts';
import { ValidatedDocumentInfo, validateDocumentBytes } from './fileMagic.ts';
import { buildSubmissionFilename } from './filename.ts';
import { StorageProvider, UploadedObjectResult } from './storage/StorageProvider.ts';

export {
  humanizeExtraSlotHeading,
  isSensitiveComplianceSlot,
  mergeKritiExtraSlotsIntoEventConfig,
  normalizeExtraSlotId,
  resolveServerExtraUploadSlots,
  type ServerExtraUploadSlotConfig,
} from './extraSlotConfig.ts';

export interface ValidatedExtraUploadItem {
  slot: ServerExtraUploadSlotConfig;
  file: File;
  bytes: Uint8Array;
  validated: ValidatedDocumentInfo;
}

export async function extractAndValidateExtraUploads(
  formData: FormData | null,
  event: Record<string, unknown>,
  options: { enforceRequired?: boolean; submissionRound?: 'prelims' | 'finals' } = {},
): Promise<ValidatedExtraUploadItem[]> {
  const enforceRequired = options.enforceRequired !== false;
  const slots = resolveServerExtraUploadSlots(event, options.submissionRound);
  const fileBySlotKey = new Map<string, File>();

  if (formData) {
    const rawMeta = formData.get('extra_files_meta');
    if (typeof rawMeta === 'string' && rawMeta.trim().length > 0) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawMeta);
      } catch {
        throw new HttpError('Invalid extra_files_meta payload', 400, 'INVALID_INPUT');
      }
      if (!Array.isArray(parsed)) {
        throw new HttpError('extra_files_meta must be an array', 400, 'INVALID_INPUT');
      }
      for (const entry of parsed) {
        const rec = entry as { slot_key?: string; field_name?: string };
        const slotKey = String(rec.slot_key ?? '').trim();
        const fieldName = String(rec.field_name ?? '').trim();
        const maybeFile = fieldName ? formData.get(fieldName) : null;
        if (slotKey && maybeFile instanceof File) {
          fileBySlotKey.set(slotKey, maybeFile);
        }
      }
    }

    const legacyFile = formData.get('extra_file');
    if (legacyFile instanceof File && !fileBySlotKey.has('slot-1')) {
      const targetKey = slots[0]?.id ?? 'slot-1';
      fileBySlotKey.set(targetKey, legacyFile);
    }
  }

  if (slots.length === 0) {
    if (fileBySlotKey.size > 0) {
      throw new HttpError(
        'Additional file upload is not enabled for this event.',
        400,
        'EXTRA_UPLOAD_DISABLED',
      );
    }
    return [];
  }

  const slotMap = new Map(slots.map((s) => [s.id, s]));
  for (const submittedKey of fileBySlotKey.keys()) {
    if (!slotMap.has(submittedKey)) {
      throw new HttpError(
        `Unknown additional upload slot "${submittedKey}" for this event.`,
        400,
        'UNKNOWN_EXTRA_SLOT',
      );
    }
  }

  const validatedItems: ValidatedExtraUploadItem[] = [];
  for (const slot of slots) {
    const file = fileBySlotKey.get(slot.id);
    if (!file) {
      if (enforceRequired && slot.required) {
        throw new HttpError(
          `"${slot.heading}" file upload is required for this event.`,
          400,
          'EXTRA_FILE_REQUIRED',
        );
      }
      continue;
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const validated = await validateDocumentBytes(
      bytes,
      file.name,
      file.type,
      slot.accepted_extensions,
      slot.max_file_size_bytes,
    );
    validatedItems.push({ slot, file, bytes, validated });
  }

  return validatedItems;
}

export async function uploadValidatedExtraFiles(params: {
  provider: StorageProvider;
  eventSlug: string;
  eventFolderName: string;
  submissionRound: string;
  abstractTitle: string;
  delegateName?: string | null;
  college?: string | null;
  nextVersion: number;
  blindCode: string;
  existingTitles: string[];
  items: ValidatedExtraUploadItem[];
  onUploadedObjectId?: (objectId: string) => void;
}): Promise<
  Array<{
    item: ValidatedExtraUploadItem;
    uploaded: UploadedObjectResult;
  }>
> {
  const results: Array<{
    item: ValidatedExtraUploadItem;
    uploaded: UploadedObjectResult;
  }> = [];

  for (const item of params.items) {
    const filename = buildSubmissionFilename({
      title: params.abstractTitle,
      delegateName: params.delegateName,
      college: params.college,
      version: params.nextVersion,
      extension: item.validated.extension,
      blindCode: params.blindCode,
      existingTitles: params.existingTitles,
    });

    const uploaded = await params.provider.uploadBlindDocument({
      eventSlug: params.eventSlug,
      eventFolderName: params.eventFolderName,
      submissionRound: params.submissionRound,
      subfolderName: item.slot.heading,
      blindFilename: filename,
      mimeType: item.validated.mimeType,
      bytes: item.bytes,
    });
    params.onUploadedObjectId?.(uploaded.objectPathOrFileId);
    results.push({ item, uploaded });
  }

  return results;
}

