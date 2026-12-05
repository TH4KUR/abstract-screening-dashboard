import { HttpError } from './auth.ts';
import { ValidatedDocumentInfo, validateDocumentBytes } from './fileMagic.ts';
import { buildSubmissionFilename } from './filename.ts';
import { StorageProvider, UploadedObjectResult } from './storage/StorageProvider.ts';

export interface ServerExtraUploadSlotConfig {
  id: string;
  heading: string;
  required: boolean;
  judges_can_view: boolean;
  include_in_prelims: boolean;
  include_in_finals: boolean;
  accepted_extensions: string[];
  max_file_size_bytes: number;
}

export interface ValidatedExtraUploadItem {
  slot: ServerExtraUploadSlotConfig;
  file: File;
  bytes: Uint8Array;
  validated: ValidatedDocumentInfo;
}

const DEFAULT_EXTRA_EXTENSIONS = [
  '.doc',
  '.docx',
  '.ppt',
  '.pptx',
  '.pdf',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
];

export function resolveServerExtraUploadSlots(
  event: Record<string, unknown>,
  round?: 'prelims' | 'finals',
): ServerExtraUploadSlotConfig[] {
  const rawSlots = event.extra_upload_slots;
  const normalizedSlots: ServerExtraUploadSlotConfig[] =
    Array.isArray(rawSlots) && rawSlots.length > 0
      ? rawSlots.map((raw, idx) => {
          const slot = raw as Record<string, unknown>;
          const exts =
            Array.isArray(slot.accepted_extensions) && slot.accepted_extensions.length > 0
              ? slot.accepted_extensions.map((e) => String(e))
              : DEFAULT_EXTRA_EXTENSIONS;
          return {
            id: String(slot.id ?? `slot-${idx + 1}`).trim() || `slot-${idx + 1}`,
            heading: String(slot.heading ?? '').trim() || `Additional File ${idx + 1}`,
            required: Boolean(slot.required),
            judges_can_view: slot.judges_can_view !== false,
            include_in_prelims: slot.include_in_prelims !== false,
            include_in_finals: slot.include_in_finals !== false,
            accepted_extensions: exts,
            max_file_size_bytes: Number(slot.max_file_size_bytes || 10 * 1024 * 1024),
          };
        })
      : event.extra_upload_enabled
        ? [
            {
              id: 'slot-1',
              heading: String(event.extra_upload_heading ?? '').trim() || 'Additional Files',
              required: Boolean(event.extra_upload_required),
              judges_can_view: true,
              include_in_prelims: true,
              include_in_finals: true,
              accepted_extensions:
                Array.isArray(event.extra_upload_accepted_extensions) &&
                event.extra_upload_accepted_extensions.length > 0
                  ? event.extra_upload_accepted_extensions.map((e) => String(e))
                  : DEFAULT_EXTRA_EXTENSIONS,
              max_file_size_bytes: Number(
                event.extra_upload_max_file_size_bytes || 10 * 1024 * 1024,
              ),
            },
          ]
        : [];

  if (!round) return normalizedSlots;
  return normalizedSlots.filter((slot) =>
    round === 'finals' ? slot.include_in_finals : slot.include_in_prelims,
  );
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

